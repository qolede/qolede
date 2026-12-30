// 【追加 0.9371】一太郎の読み取りのうち rust/kernels に移した所 (図の base64・複合文書の鎖・本文の格納庫・書式・字句) を、0.8970 までの
// TypeScript (tests/unit/ref/jtd-ts.ts・jtdx-ts.ts・cfb-ts.ts に凍結) と 1 つのファイルで比べる道具。
// wasm-kernels-9371.test.ts が使う。見本 (作者の一太郎の文書) はリポジトリに入れないので、ここには形の作りも中身も置かない。
// compareJtdFile(bytes) は食い違った所の説明の並びを返す (空なら同じ)。
import crypto from 'node:crypto';
import { readCfb } from '../../src/office-core/common/cfb';
import type { Cfb } from '../../src/office-core/common/cfb';
import { Jtd } from '../../src/office-core/jtd/entry';
import { JtdX } from '../../src/office-core/jtd/jtdx';
import { unwrapJtdc } from '../../src/office-core/jtd/lh5';
import * as RefCfb from './ref/cfb-ts';
import * as RefJtd from './ref/jtd-ts';
import * as RefJtdx from './ref/jtdx-ts';
import * as RefFig from './ref/jtd-figure-ts';   // 【追加 0.10651】
import { JtdFig } from '../../src/office-core/jtd/figure';   // 【追加 0.10651】
import type { JtdxFrame } from '../../src/office-core/jtd/jtdx';
import { readJtd, readJtdSheets } from '../../src/office-core/jtd/read';   // 【追加 0.10652】(0.10731 readJtd)
import { JTD_FRAMES, OFFICE_MEDIA_TOTAL_BYTES } from '../../src/common/limits';   // 【追加 0.10731】
import * as RefRead from './ref/jtd-read-ts';   // 【追加 0.10652】

const sha = (b: Uint8Array) => crypto.createHash('sha256').update(b).digest('hex');
/** 物の指紋 (Map・型付き配列・-0・NaN・undefined も区別する)。【変更 0.9861】JSON.stringify をやめ、鍵の順・配列に足した鍵 (tabMm など)・
 *  同じ物を指し合う所 (段落の rule と行のセル) も比べる。2 度目に出会った物は最初に出会った道で表す (小さな値の物は除く) */
export function fp(v: unknown): string {
  return crypto.createHash('sha256').update(canon(v).join('\n')).digest('hex');
}
/** 小さな値の物 (入れ子が 2 段まで: 字の書式・字下げ・行送りなど)。前の TS は 1 つを幾つもの段落で使い回すことがあるが、
 *  読む側は中身しか見ないので、同じ物かどうかは比べず中身を比べる */
function isSmall(x: object, depth = 0): boolean {
  if (depth > 1 || ArrayBuffer.isView(x) || x instanceof Map || x instanceof Set) return false;
  return Object.values(x).every(v => v === null || typeof v !== 'object' || isSmall(v, depth + 1));
}
/** 物を「道 = 値」の行の並びに (鍵は作った順のまま) */
export function canon(v: unknown): string[] {
  const out: string[] = [];
  const seen = new Map<object, string>();
  const walk = (x: unknown, p: string) => {
    if (typeof x === 'number') { out.push(p + ' = ' + (Object.is(x, -0) ? '-0' : String(x))); return; }
    if (x === null || typeof x !== 'object') { out.push(p + ' = ' + (x === undefined ? 'undefined' : typeof x + ':' + JSON.stringify(x))); return; }
    const small = isSmall(x);
    if (!small && seen.has(x)) { out.push(p + ' -> ' + seen.get(x)); return; }
    if (!small) seen.set(x, p);
    if (ArrayBuffer.isView(x)) { out.push(p + ' = ' + x.constructor.name + ':' + sha(new Uint8Array(x.buffer, x.byteOffset, x.byteLength))); return; }
    if (x instanceof Map) { out.push(p + ' : Map ' + x.size); let i = 0; for (const [k, w] of x) { walk(k, p + '<k' + i + '>'); walk(w, p + '<v' + i + '>'); i++; } return; }
    if (x instanceof Set) { out.push(p + ' : Set ' + x.size); let i = 0; for (const w of x) walk(w, p + '{' + i++ + '}'); return; }
    if (Array.isArray(x)) {
      out.push(p + ' : [' + x.length + ']');
      for (let i = 0; i < x.length; i++) walk(x[i], p + '[' + i + ']');
      for (const k of Object.keys(x)) if (!/^\d+$/.test(k)) walk((x as unknown as Record<string, unknown>)[k], p + '.' + k);
      return;
    }
    out.push(p + ' : ' + (Object.getPrototypeOf(x)?.constructor?.name ?? 'null'));
    for (const k of Object.keys(x)) walk((x as Record<string, unknown>)[k], p + '.' + k);
  };
  walk(v, '$');
  return out;
}
/** f を呼んだ結果の指紋か、例外の名前と文 */
export function run(f: () => unknown): string {
  try { return 'ok ' + fp(f()); } catch (e) { return 'err ' + (e as Error)?.constructor?.name + ': ' + (e as Error)?.message; }
}

// 【追加 0.9771】Node の TextDecoder('shift_jis') は、2 バイト目が ASCII の読めない組で ASCII の字を捨てる (WHATWG Encoding と Chrome・Edge は
// 捨てずに読み直す)。部品 (rust/kernels の metafile.rs) は WHATWG のとおりなので、比べる間だけ前の TypeScript の側の Shift_JIS を
// WHATWG のとおりにする (2 バイトの字の表は Node のものを使う。Node と Chrome の表は同じ)。返り値は元に戻す関数
class WhatwgSjis {
  private one = new Native!('shift_jis');
  constructor(private fatal: boolean) {}
  decode(input?: ArrayBufferView | ArrayBuffer): string {
    const a = input instanceof ArrayBuffer ? new Uint8Array(input) : input ? new Uint8Array(input.buffer, input.byteOffset, input.byteLength) : new Uint8Array(0);
    let out = '';
    const err = () => { if (this.fatal) throw new TypeError('The encoded data was not valid for encoding shift_jis'); out += '\uFFFD'; };
    for (let i = 0; i < a.length;) {
      const c = a[i];
      if (c <= 0x80) { out += String.fromCharCode(c); i++; continue; }
      if (c >= 0xa1 && c <= 0xdf) { out += String.fromCharCode(0xff61 - 0xa1 + c); i++; continue; }
      if ((c >= 0x81 && c <= 0x9f) || (c >= 0xe0 && c <= 0xfc)) {
        if (i + 1 >= a.length) { err(); i++; continue; }
        const t = a[i + 1];
        const s = this.one.decode(new Uint8Array([c, t]));
        if (s.length === 1 && s !== '\uFFFD') { out += s; i += 2; continue; }
        err(); i += t < 0x80 ? 1 : 2; continue;
      }
      err(); i++;
    }
    return out;
  }
}
let Native: typeof TextDecoder | null = null;
export function whatwgSjis(): () => void {
  const orig = globalThis.TextDecoder;
  Native = orig;
  globalThis.TextDecoder = function (label?: string, opts?: TextDecoderOptions) {
    if (/^(shift_jis|sjis|shift-jis)$/i.test(label || '')) return new WhatwgSjis(!!opts?.fatal);
    return new orig(label, opts);
  } as unknown as typeof TextDecoder;
  return () => { globalThis.TextDecoder = orig; };
}

interface Found { path: string[]; bytes: Uint8Array }
const LIMIT_ENTRIES = 20000;
/** 複合文書の中を全部たどって、新旧の目次・中身・切れた知らせを比べる。流れの一覧 (新しい版で読んだもの) を返す */
function walkCfb(a: Cfb, b: Cfb, bad: string[]): Found[] {
  const found: Found[] = [];
  const same = (tag: string, x: unknown, y: unknown) => { const p = fp(x), q = fp(y); if (p !== q) bad.push('cfb ' + tag); return p === q; };
  same('names', a.names(), b.names());
  for (const n of a.names()) { const x = a.stream(n), y = b.stream(n); same('stream ' + n, x, y); }
  const queue: string[][] = [[]];
  let count = 0;
  while (queue.length && count < LIMIT_ENTRIES) {
    const path = queue.shift()!;
    const sa = a.sub(...path), sb = b.sub(...path);
    if (!same('sub /' + path.join('/'), sa, sb)) continue;
    for (const n of sa) {
      if (++count > LIMIT_ENTRIES) break;
      const p = [...path, n];
      const x = a.at(...p), y = b.at(...p);
      same('at /' + p.join('/'), x, y);
      if (x) found.push({ path: p, bytes: x });
      else if (path.length < 8) queue.push(p);
    }
  }
  same('short', a.short?.(), b.short?.());
  return found;
}

/** 一太郎の本文・図の流れを新旧で比べる */
function compareStreams(found: Found[], bad: string[]) {
  const by = new Map<string, Uint8Array>();
  for (const f of found) by.set(f.path.join('/').toLowerCase(), f.bytes);
  const sib = (f: Found, name: string) => by.get([...f.path.slice(0, -1), name].join('/').toLowerCase()) ?? null;
  const cmp = (tag: string, x: () => unknown, y: () => unknown) => { if (run(x) !== run(y)) bad.push(tag); };
  for (const f of found) {
    const name = f.path[f.path.length - 1], at = f.path.join('/'), d = f.bytes;
    if (/^DocumentText$/i.test(name)) {
      cmp('parse ' + at, () => Jtd.parse(d), () => RefJtd.Jtd.parse(d));
      cmp('normalize ' + at, () => JtdX.normalize(d), () => RefJtdx.JtdX.normalize(d));
      cmp('parse(normalize) ' + at, () => Jtd.parse(JtdX.normalize(d)), () => RefJtd.Jtd.parse(RefJtdx.JtdX.normalize(d)));
      cmp('paragraphs ' + at, () => Jtd.paragraphs(Jtd.parse(JtdX.normalize(d))), () => RefJtd.Jtd.paragraphs(RefJtd.Jtd.parse(RefJtdx.JtdX.normalize(d))));   // 【追加 0.10611】
      const lm = sib(f, 'LineMark');
      cmp('parseBlocks ' + at, () => JtdX.parseBlocks(d, lm), () => RefJtdx.JtdX.parseBlocks(d, lm));
    } else if (/^Header$/i.test(name)) cmp('headerTexts ' + at, () => JtdX.headerTexts(d), () => RefJtdx.JtdX.headerTexts(d));
    else if (/^Footnote$/i.test(name)) cmp('footnotes ' + at, () => JtdX.footnotes(d), () => RefJtdx.JtdX.footnotes(d));
    else if (/^DocumentViewStyles$/i.test(name)) cmp('pageSetup ' + at, () => JtdX.pageSetup(d), () => RefJtdx.JtdX.pageSetup(d));   // 【追加 0.9861】
    else if (/^Frame$/i.test(name)) cmp('frames ' + at, () => JtdX.frames(d), () => RefJtdx.JtdX.frames(d));   // 【追加 0.9861】
    else if (/^HtmlAdditionalData$/i.test(name)) cmp('background ' + at, () => JtdX.background(d), () => RefJtdx.JtdX.background(d));   // 【追加 0.9861】
    else if (/^Font$/i.test(name)) cmp('fonts ' + at, () => JtdX.fonts(d), () => RefJtdx.JtdX.fonts(d));   // 【追加 0.9861】
    else if (/^LayoutBoxText$/i.test(name)) {
      const box = sib(f, 'LayoutBox'), frame = sib(f, 'Frame');
      cmp('textBoxes ' + at, () => JtdX.textBoxes(d, box, frame), () => RefJtdx.JtdX.textBoxes(d, box, frame));
      cmp('layoutBoxes ' + at, () => Jtd.layoutBoxes(d), () => RefJtd.Jtd.layoutBoxes(d));
    } else if (name === '\u0003EmbeddedPress') {
      cmp('wmfSvg ' + at, () => Jtd.wmfSvg(d), () => RefJtd.Jtd.wmfSvg(d));
      cmp('parseEmbeddedPress ' + at, () => Jtd.parseEmbeddedPress(d), () => RefJtd.Jtd.parseEmbeddedPress(d));   // 【追加 0.9771】
      cmp('gciSvg ' + at, () => Jtd.gciSvg(d), () => RefJtd.Jtd.gciSvg(d));
      cmp('embeddedDib ' + at, () => Jtd.embeddedDib(d), () => RefJtd.Jtd.embeddedDib(d));   // 【追加 0.9891】
      cmp('snapshot32 ' + at, () => Jtd.snapshot32(d), () => RefJtd.Jtd.snapshot32(d));   // 【追加 0.9891】
    }
    if (/^EmbeddingInfo$/i.test(name) && f.path.length >= 2) {   // 【追加 0.9891】埋め込みと枠の組 (番号 0〜63 の画像・図形と、枠ごとに 1 つの目印で)
      const frame = by.get([...f.path.slice(0, -2), 'Frame'].join('/').toLowerCase()) ?? null;
      const mk = () => ({ ims: Array.from({ length: 64 }, (_, n) => ({ width: 1, height: 1, data: new Uint8Array(0), n, placement: null })),
        vecs: Array.from({ length: 64 }, (_, n) => ({ format: 'emf', width: 1, height: 1, svg: '', texts: [], unsupportedRecords: [], n, geometry: null })),
        toks: Array.from({ length: 64 }, (_, i) => ({ kind: 'imageAnchor', frameRef: i, byteStart: i * 2 })) });
      cmp('linkAnchors ' + at, () => { const x = mk(); Jtd.linkAnchors(d, frame, x.ims as never, x.toks as never, x.vecs as never); return x; },
        () => { const x = mk(); RefJtd.Jtd.linkAnchors(d, frame, x.ims as never, x.toks as never, x.vecs as never); return x; });
    }
    // 【追加 0.10651】図形 (/FigureData の FDMVector) の SVG と、/Frame の種類 4 の枠に結ぶ所 (文字枠の目印も)
    if (/^FDMVector$/i.test(name)) { const bm = sib(f, 'FDMBitmap'); cmp('figures ' + at, () => JtdFig.figures(d, bm), () => RefFig.JtdFig.figures(d, bm)); }
    if (/^Frame$/i.test(name)) {
      const base = f.path.slice(0, -1).join('/').toLowerCase() + (f.path.length > 1 ? '/' : '');
      const stores: [number | null, Uint8Array, Uint8Array | null][] = [];
      for (const g of found) {
        const p = g.path.join('/').toLowerCase();
        if (!p.startsWith(base + 'figuredata/') || !/\/fdmvector$/.test(p) || g.path.length !== f.path.length + 2) continue;
        const nm = g.path[g.path.length - 2], m = /^layout_data (\d+)$/.exec(nm);
        if (!m && nm !== 'main_data') continue;
        stores.push([m ? +m[1] : null, g.bytes, by.get(p.replace(/fdmvector$/, 'fdmbitmap')) ?? null]);
      }
      if (stores.length) {
        let frames: JtdxFrame[] = [], anchors: [number, number[]][] = [];
        try { frames = JtdX.frames(d); } catch { frames = []; }
        const boxText = by.get(base + 'layoutboxtext');
        if (boxText) { try { anchors = JtdX.textBoxes(boxText, by.get(base + 'layoutbox') ?? null, d).flatMap(b => (b.anchors?.length ? [[b.layout, b.anchors] as [number, number[]]] : [])); } catch { anchors = []; } }
        cmp('frameFigures ' + at, () => JtdFig.frameFigures(frames, stores, anchors), () => RefFig.JtdFig.frameFigures(frames, stores, anchors));
      }
    }
    if (/embed/i.test(at)) cmp('embeddedImage ' + at, () => Jtd.embeddedImage(d), () => RefJtd.Jtd.embeddedImage(d));   // 【追加 0.9771】EMF の絵
  }
}

/** 【追加 0.10731】readJtd を新旧で比べる。引数は office-open.ts の partsOf と同じ集め方 (埋め込みの数・大きさの上限は文書 1 つで数える) */
function compareReadJtd(cfb: Cfb, bad: string[]) {
  let embedCount = 0, embedBytes = 0;
  const figsOf = (...base: string[]) => {
    const out: [number | null, Uint8Array, Uint8Array | null][] = [];
    for (const nm of cfb.sub(...base, 'FigureData')) {
      const m = /^layout_data (\d+)$/.exec(nm);
      if (!m && nm !== 'main_data') continue;
      if (embedBytes > OFFICE_MEDIA_TOTAL_BYTES || out.length >= JTD_FRAMES) break;
      const vec = cfb.at(...base, 'FigureData', nm, 'FDMVector');
      if (!vec) continue;
      const bm = cfb.at(...base, 'FigureData', nm, 'FDMBitmap');
      embedBytes += vec.length + (bm ? bm.length : 0);
      out.push([m ? +m[1] : null, vec, bm]);
    }
    return out;
  };
  const partsOf = (...base: string[]) => {
    const embeds = [], presses = [];
    for (const nm of cfb.sub(...base, 'EmbedItems')) {
      const m = /^Embedding (\d+)$/.exec(nm);
      if (!m) continue;
      if (++embedCount > JTD_FRAMES || embedBytes > OFFICE_MEDIA_TOTAL_BYTES) break;
      const bytes = cfb.at(...base, 'EmbedItems', nm, 'Contents');
      if (bytes) { embeds.push({ n: +m[1], bytes }); embedBytes += bytes.length; }
      const press = cfb.at(...base, 'EmbedItems', nm, '\u0003EmbeddedPress');
      if (press) { presses.push({ n: +m[1], bytes: press }); embedBytes += press.length; }
    }
    return { embeds, presses, boxes: cfb.at(...base, 'LayoutBoxText'), view: cfb.at(...base, 'DocumentViewStyles'), font: cfb.at(...base, 'Font'), header: cfb.at(...base, 'Header'),
      lineMark: cfb.at(...base, 'LineMark'),
      link: { info: cfb.at(...base, 'EmbedItems', 'EmbeddingInfo'), frame: cfb.at(...base, 'Frame'), box: cfb.at(...base, 'LayoutBox'), figs: figsOf(...base), bg: cfb.at(...base, 'HtmlAdditionalData'), note: cfb.at(...base, 'Footnote') } };
  };
  const one = (name: string, text: Uint8Array | null, q: ReturnType<typeof partsOf>, font: Uint8Array | null, header: Uint8Array | null) => {
    const args = [text, false, q.boxes, q.embeds, q.link, q.presses, q.view, font, header, q.lineMark] as const;
    if (run(() => readJtd(...args)) !== run(() => RefRead.readJtd(...args))) bad.push('readJtd ' + name);
  };
  const rp = partsOf();
  const root = cfb.at('DocumentText');
  if (root) one('root', root, rp, rp.font, rp.header);
  for (const d of cfb.sub('ObjectSheets', 'DocSheet')) {
    const text = cfb.at('ObjectSheets', 'DocSheet', d, 'DocumentText');
    if (!text) continue;
    const q = partsOf('ObjectSheets', 'DocSheet', d);
    one('sheet ' + d, text, q, q.font || rp.font, q.header || rp.header);
  }
}

/** 1 つのファイル (一太郎・圧縮した一太郎・そのほかの複合文書) を新旧で比べ、食い違いの説明を返す */
export function compareJtdFile(bytes: Uint8Array): { bad: string[]; streams: number } {
  const bad: string[] = [];
  let found: Found[] = [];
  const isCfb = bytes.length >= 8 && bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0;
  if (!isCfb) {
    const x = run(() => Jtd.fragments(bytes)), y = run(() => RefJtd.Jtd.fragments(bytes));
    if (x !== y) bad.push('fragments');
    let fr: Uint8Array[] = [];
    try { fr = Jtd.fragments(bytes); } catch { fr = []; }
    fr.forEach((d, i) => { if (run(() => Jtd.parse(d)) !== run(() => RefJtd.Jtd.parse(d))) bad.push('parse fragment ' + i); });
    if (run(() => Jtd.paragraphs(fr.flatMap(d => Jtd.parse(d)))) !== run(() => RefJtd.Jtd.paragraphs(fr.flatMap(d => RefJtd.Jtd.parse(d))))) bad.push('paragraphs fragments');   // 【追加 0.10611】
    if (run(() => readJtd(bytes, true)) !== run(() => RefRead.readJtd(bytes, true))) bad.push('readJtd fragments');   // 【追加 0.10731】
    return { bad, streams: fr.length };
  }
  const open = (f: (buf: ArrayBuffer) => Cfb): Cfb | string => { try { return f(bytes.slice().buffer); } catch (e) { return 'err ' + (e as Error)?.message; } };
  const a = open(readCfb), b = open(RefCfb.readCfb);
  if (typeof a === 'string' || typeof b === 'string') { if (a !== b) bad.push('readCfb ' + (typeof a === 'string' ? a : 'ok') + ' / ' + (typeof b === 'string' ? b : 'ok')); return { bad, streams: 0 }; }
  found = walkCfb(a, b, bad);
  if (run(() => readJtdSheets(a)) !== run(() => RefRead.readJtdSheets(a))) bad.push('readJtdSheets');   // 【追加 0.10652】シートの並び
  compareReadJtd(a, bad);   // 【追加 0.10731】文書 1 枚の読みの段取り
  // 圧縮した一太郎文書は中の文書も
  const packed = found.find(f => f.path.length === 1 && /^JSCompDocument$/i.test(f.path[0]));
  if (packed) {
    let inner: Uint8Array | null = null;
    try { inner = unwrapJtdc(packed.bytes); } catch { inner = null; }
    if (inner) { const r = compareJtdFile(inner); bad.push(...r.bad.map(s => 'jtdc: ' + s)); return { bad, streams: found.length + r.streams }; }
  }
  compareStreams(found, bad);
  return { bad, streams: found.length };
}
