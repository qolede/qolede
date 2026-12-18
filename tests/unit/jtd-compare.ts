// 【追加 0.9371】一太郎の読み取りのうち rust/kernels に移した所 (図の base64・複合文書の鎖・本文の格納庫・書式・字句) を、0.8970 までの
// TypeScript (tests/unit/ref/jtd-ts.ts・jtdx-ts.ts・cfb-ts.ts に凍結) と 1 つのファイルで比べる道具。
// wasm-kernels-9371.test.ts が使う。見本 (作者の一太郎の文書) はリポジトリに入れないので、ここには形の作りも中身も置かない。
// compareJtdFile(bytes) は食い違った所の説明の並びを返す (空なら同じ)。
import crypto from 'node:crypto';
import { readCfb } from '../../src/office-core/cfb';
import type { Cfb } from '../../src/office-core/cfb';
import { Jtd } from '../../src/office-core/jtd';
import { JtdX } from '../../src/office-core/jtdx';
import { unwrapJtdc } from '../../src/office-core/jtd-lh5';
import * as RefCfb from './ref/cfb-ts';
import * as RefJtd from './ref/jtd-ts';
import * as RefJtdx from './ref/jtdx-ts';

const sha = (b: Uint8Array) => crypto.createHash('sha256').update(b).digest('hex');
/** 物の指紋 (Map・型付き配列・-0・NaN も区別する) */
export function fp(v: unknown): string {
  const rep = (_k: string, x: unknown) => {
    if (typeof x === 'number') return Object.is(x, -0) ? '-0' : Number.isNaN(x) ? 'NaN' : x;
    if (x instanceof Uint8Array) return 'u8:' + sha(x);
    if (x instanceof Uint16Array || x instanceof Uint32Array) return x.constructor.name + ':' + sha(new Uint8Array(x.buffer, x.byteOffset, x.byteLength));
    if (x instanceof Map) return { map: [...x] };
    if (x instanceof Set) return { set: [...x] };
    return x;
  };
  return crypto.createHash('sha256').update(JSON.stringify(v, rep) ?? 'undefined').digest('hex');
}
/** f を呼んだ結果の指紋か、例外の名前と文 */
export function run(f: () => unknown): string {
  try { return 'ok ' + fp(f()); } catch (e) { return 'err ' + (e as Error)?.constructor?.name + ': ' + (e as Error)?.message; }
}

// 【追加 0.9431】Node の TextDecoder('shift_jis') は、2 バイト目が ASCII の読めない組で ASCII の字を捨てる (WHATWG Encoding と Chrome・Edge は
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
      const lm = sib(f, 'LineMark');
      cmp('parseBlocks ' + at, () => JtdX.parseBlocks(d, lm), () => RefJtdx.JtdX.parseBlocks(d, lm));
    } else if (/^Header$/i.test(name)) cmp('headerTexts ' + at, () => JtdX.headerTexts(d), () => RefJtdx.JtdX.headerTexts(d));
    else if (/^Footnote$/i.test(name)) cmp('footnotes ' + at, () => JtdX.footnotes(d), () => RefJtdx.JtdX.footnotes(d));
    else if (/^LayoutBoxText$/i.test(name)) {
      const box = sib(f, 'LayoutBox'), frame = sib(f, 'Frame');
      cmp('textBoxes ' + at, () => JtdX.textBoxes(d, box, frame), () => RefJtdx.JtdX.textBoxes(d, box, frame));
      cmp('layoutBoxes ' + at, () => Jtd.layoutBoxes(d), () => RefJtd.Jtd.layoutBoxes(d));
    } else if (name === '\u0003EmbeddedPress') {
      cmp('wmfSvg ' + at, () => Jtd.wmfSvg(d), () => RefJtd.Jtd.wmfSvg(d));
      cmp('parseEmbeddedPress ' + at, () => Jtd.parseEmbeddedPress(d), () => RefJtd.Jtd.parseEmbeddedPress(d));   // 【追加 0.9431】
      cmp('gciSvg ' + at, () => Jtd.gciSvg(d), () => RefJtd.Jtd.gciSvg(d));
    }
    if (/embed/i.test(at)) cmp('embeddedImage ' + at, () => Jtd.embeddedImage(d), () => RefJtd.Jtd.embeddedImage(d));   // 【追加 0.9431】EMF の絵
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
    return { bad, streams: fr.length };
  }
  const open = (f: (buf: ArrayBuffer) => Cfb): Cfb | string => { try { return f(bytes.slice().buffer); } catch (e) { return 'err ' + (e as Error)?.message; } };
  const a = open(readCfb), b = open(RefCfb.readCfb);
  if (typeof a === 'string' || typeof b === 'string') { if (a !== b) bad.push('readCfb ' + (typeof a === 'string' ? a : 'ok') + ' / ' + (typeof b === 'string' ? b : 'ok')); return { bad, streams: 0 }; }
  found = walkCfb(a, b, bad);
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
