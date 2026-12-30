// 【追加 0.10985】0.10984 までの src/office-core/visio/vsd.ts を凍結した写し (試験 wasm-kernels-10985 が今の readVsd と比べる)。import の道だけ変えた
// =================================================================================================
// 【追加 0.3503】Visio 2000〜2010 の .vsd・.vss・.vst (版 6 と 11) を、.vsdx と同じ模型 (model.ts の VDoc) にする。
//
// ・ストリームの木とチャンクの分け方は vsd-stream.ts。チャンクの中の値の位置は libvisio (MPL-2.0) の VSDParser・VSD6Parser を
//   手がかりにした (コードは写していない)。値は 1 バイトの単位 + 8 バイトの数 (double、インチ・ラジアン) の形が多い。
// ・チャンクの並びは「段 (level)」で親子が決まる: 図形 (0x47 グループ・0x48 図形・0x4E 貼った物) の後に、段の深いチャンクとして
//   置き方 (0x9B)・線 (0x85)・塗り (0x86)・文字の枠 (0x87・0x9C)・形の一覧 (0x6C、中に MoveTo などの行)・文字 (0x0E)・
//   文字の書式 (0x94)・段落の書式 (0x95) が続く。グループの中の図形は、図形のチャンクの「親」の番号で分かる。
// ・ページは 0x27 の一覧の中の 0x15、マスターは 0x1D の一覧の中の 0x1E (図形はストリーム 1 つずつ)、スタイルは 0x1A の中の 0x4A。
// ・.vsdx と違い、図形が自分の形の一覧を持てばマスターの形は使わない (libvisio と同じ。geomOwn)。
// ・版 5 (Visio 5) は読まない (呼ぶ側が縮小画像にする)。
// =================================================================================================
import type { VDoc, VMaster, VPage, VRow, VSection, VShape, VStyle, VTextRun } from '../../../../src/office-core/visio/model';
import { DEFAULT_COLORS } from '../visio-10988/model';   // 【変更 0.10988】model.ts から消えたので凍結したものから
import { VsdReader, vsdTree } from './vsd-stream';
import type { VsdChunk, VsdStream } from './vsd-stream';
import { VISIO_MASTERS, VISIO_PAGES, VISIO_SHAPES, VISIO_VSD_BYTES, VISIO_VSD_CHUNKS, VISIO_VSD_POINTS, VISIO_VSD_STREAMS } from '../../../../src/common/limits';
import { sniffImage } from '../../../../src/office-core/common/prelude';

export interface VsdResult { doc: VDoc; notes: string[]; cut: boolean; version: number; }

const NONE = 0xffffffff;
const hex2 = (n: number) => n.toString(16).padStart(2, '0').toUpperCase();
const rgb = (c: number[]) => '#' + hex2(c[0]) + hex2(c[1]) + hex2(c[2]);
const fmt = (v: number) => (Number.isFinite(v) ? String(+v.toPrecision(12)) : '0');
const ROW_T: Record<number, string> = {
  0x8a: 'MoveTo', 0x8b: 'LineTo', 0x8c: 'ArcTo', 0x8d: 'InfiniteLine', 0x8f: 'Ellipse', 0x90: 'EllipticalArcTo',
  0xa5: 'SplineStart', 0xa6: 'SplineKnot', 0xc1: 'PolylineTo', 0xc3: 'NURBSTo',
};
const SHAPE_T: Record<number, string> = { 0x47: 'Group', 0x48: 'Shape', 0x4e: 'Foreign', 0x4d: 'Guide' };

// チャンクとその子 (段が 1 つ深いもの)
interface Node { c: VsdChunk; kids: Node[]; }
/** チャンクの並びを段で木にする */
function chunkTree(chunks: VsdChunk[]): Node[] {
  const roots: Node[] = [];
  const stack: Node[] = [];
  for (const c of chunks) {
    const n: Node = { c, kids: [] };
    while (stack.length && stack[stack.length - 1].c.level >= c.level) stack.pop();
    if (stack.length) stack[stack.length - 1].kids.push(n); else roots.push(n);
    stack.push(n);
  }
  return roots;
}

/** 文字の並び (UTF-16LE、または版 6 の ANSI。日本語の書体なら Shift_JIS) */
function decodeText(b: Uint8Array, utf16: boolean, sjis: boolean) {
  let s: string;
  if (utf16) s = new TextDecoder('utf-16le').decode(b.subarray(0, b.length & ~1));
  else { try { s = new TextDecoder(sjis ? 'shift_jis' : 'windows-1252').decode(b); } catch { s = new TextDecoder('windows-1252').decode(b); } }
  const z = s.indexOf('\u0000');
  return z >= 0 ? s.slice(0, z) : s;
}

interface Ctx {
  version: number; colors: string[]; fonts: Map<number, { name: string; sjis: boolean }>;
  count: { n: number }; notes: string[];
}
const sec = (shape: { sections: Map<string, VSection> }, n: string, ix: string): VSection => {
  const k = n + ':' + ix;
  let s = shape.sections.get(k);
  if (!s) { s = { n, ix, del: false, cells: new Map(), rows: new Map() }; shape.sections.set(k, s); }
  return s;
};
const row = (s: VSection, key: string, t = ''): VRow => {
  let r = s.rows.get(key);
  if (!r) { r = { t, del: false, cells: new Map() }; s.rows.set(key, r); }
  return r;
};

/** 色の番号か RGBA (8 バイトとも 0 なら番号を使う) */
function colourPair(r: VsdReader, ctx: Ctx): [string, number, string, number] {
  const i1 = r.u8at(), c1 = r.rgba(), i2 = r.u8at(), c2 = r.rgba();
  const zero = [...c1, ...c2].every(v => v === 0);
  const a = zero ? (ctx.colors[i1] || '#000000') : rgb(c1);
  const b = zero ? (ctx.colors[i2] || '#FFFFFF') : rgb(c2);
  return [a, zero ? 0 : c1[3] / 255, b, zero ? 0 : c2[3] / 255];
}

/** 線・塗り・文字の枠など、図形・スタイル・ページで同じ形のチャンクをセルにする。読めなかったら false */
function propChunk(c: VsdChunk, cells: Map<string, string>, ctx: Ctx): boolean {
  const r = new VsdReader(c.data);
  // セル n に値を入れる (数は有効数字 12 桁の字にする)
  const set = (n: string, v: number | string) => cells.set(n, typeof v === 'number' ? fmt(v) : v);
  try {
    switch (c.type) {
      case 0x9b: {   // 置き方
        for (const n of ['PinX', 'PinY', 'Width', 'Height', 'LocPinX', 'LocPinY', 'Angle']) set(n, r.num());
        set('FlipX', r.u8at() ? 1 : 0); set('FlipY', r.u8at() ? 1 : 0);
        return true;
      }
      case 0x9d: { for (const n of ['BeginX', 'BeginY', 'EndX', 'EndY']) set(n, r.num()); return true; }
      case 0x9c: { for (const n of ['TxtPinX', 'TxtPinY', 'TxtWidth', 'TxtHeight', 'TxtLocPinX', 'TxtLocPinY', 'TxtAngle']) set(n, r.num()); return true; }
      case 0x85: {   // 線
        set('LineWeight', r.num());
        r.skip(1);
        const col = r.rgba();
        set('LineColor', rgb(col)); set('LineColorTrans', col[3] / 255);
        set('LinePattern', r.u8at());
        set('Rounding', r.num());
        r.skip(1);
        set('BeginArrow', r.u8at()); set('EndArrow', r.u8at()); set('LineCap', r.u8at());
        return true;
      }
      case 0x86: {   // 塗り・影
        const [fg, fgt, bg, bgt] = colourPair(r, ctx);
        set('FillForegnd', fg); set('FillForegndTrans', fgt); set('FillBkgnd', bg); set('FillBkgndTrans', bgt);
        set('FillPattern', r.u8at());
        return true;
      }
      case 0x87: {   // 文字の枠
        for (const n of ['LeftMargin', 'RightMargin', 'TopMargin', 'BottomMargin']) set(n, r.num());
        set('VerticalAlign', r.u8at());
        const bi = r.u8at();
        const col = r.rgba();
        set('TextBkgnd', bi === 0 || bi === 0xff ? 0 : (ctx.colors[bi - 1] || rgb(col)));
        return true;
      }
      case 0x92: {   // ページの大きさ・縮尺
        set('PageWidth', Math.max(0, r.num())); set('PageHeight', Math.max(0, r.num()));
        r.num(); r.num();
        set('PageScale', r.num());
        r.skip(1);
        const ds = r.f64();
        set('DrawingScale', ds || 1);
        return true;
      }
      case 0xa4: {   // その他 (文字を隠す)
        set('HideText', (r.u8at() & 0x20) ? 1 : 0);
        return true;
      }
      case 0x98: {   // 貼った物の置き方
        for (const n of ['ImgOffsetX', 'ImgOffsetY', 'ImgWidth', 'ImgHeight']) set(n, r.num());
        let type = r.u16();
        const mapMode = r.u16();
        if (mapMode === 8) type = 4;
        r.skip(9);
        const format = r.u32();
        set('_ForeignType', type); set('_ForeignFormat', format);
        return true;
      }
      case 0xa7: {   // 属するレイヤー
        r.skip(13);
        const n = r.u8at();
        const b = r.bytes(Math.min(r.left, ctx.version >= 11 ? n * 2 : n));
        set('LayerMember', decodeText(b, ctx.version >= 11, false));
        return true;
      }
      default: return false;
    }
  } catch (e) {
    if (e instanceof RangeError) return true;   // 短いチャンクは読めた所まで
    throw e;
  }
}

/** 文字の書式・段落の書式の行 */
function charRow(c: VsdChunk, s: VSection, key: string, ctx: Ctx): number {
  const r = new VsdReader(c.data);
  try {
    const count = r.u32(), font = r.u16();
    r.skip(1);
    const col = r.rgba();
    const m1 = r.u8at();
    r.skip(2);
    r.u16(); r.skip(2);
    const size = r.f64();
    const rw = row(s, key);
    rw.cells.set('Font', String(font));
    rw.cells.set('Color', rgb(col));
    rw.cells.set('Style', String((m1 & 1) | (m1 & 2) | (m1 & 4)));
    rw.cells.set('Size', fmt(size));
    void ctx;
    return count;
  } catch (e) { if (e instanceof RangeError) return 0; throw e; }
}
// 段落の書式の行 (字下げ・行間・前後の空き・揃え) を読んでセクションの行に入れる
function paraRow(c: VsdChunk, s: VSection, key: string): number {
  const r = new VsdReader(c.data);
  try {
    const count = r.u32();
    const rw = row(s, key);
    for (const n of ['IndFirst', 'IndLeft', 'IndRight', 'SpLine', 'SpBefore', 'SpAfter']) rw.cells.set(n, fmt(r.num()));
    rw.cells.set('HorzAlign', String(r.u8at()));
    return count;
  } catch (e) { if (e instanceof RangeError) return 0; throw e; }
}

/** 形の行 (MoveTo など) */
function geomRow(c: VsdChunk, s: VSection, data: Map<number, { kind: 'nurbs' | 'poly'; f: string }>) {
  const r = new VsdReader(c.data);
  const key = String(c.id);
  try {
    if (c.type === 0x89) {
      const f = r.u8at();
      s.cells.set('NoFill', f & 1 ? '1' : '0'); s.cells.set('NoLine', f & 2 ? '1' : '0'); s.cells.set('NoShow', f & 4 ? '1' : '0');
      return;
    }
    const t = ROW_T[c.type];
    if (!t) return;
    const rw = row(s, key, t);
    // 行のセル n に数を入れる
    const put = (n: string, v: number) => rw.cells.set(n, fmt(v));
    switch (c.type) {
      case 0x8a: case 0x8b: put('X', r.num()); put('Y', r.num()); break;
      case 0x8c: put('X', r.num()); put('Y', r.num()); put('A', r.num()); break;
      case 0x8d: put('X', r.num()); put('Y', r.num()); put('A', r.num()); put('B', r.num()); break;
      case 0x8f: case 0x90: for (const n of ['X', 'Y', 'A', 'B', 'C', 'D']) put(n, r.num()); break;
      case 0xa5: { put('X', r.num()); put('Y', r.num()); put('A', r.f64()); put('B', r.f64()); put('C', r.f64()); put('D', r.u8at()); break; }
      case 0xa6: { put('X', r.num()); put('Y', r.num()); put('A', r.f64()); break; }
      case 0xc1: {   // 折れ線: 式 POLYLINE(xt, yt, x1, y1, …) を作る
        put('X', r.num()); put('Y', r.num());
        r.skip(1);
        if (r.u8at() === 0x8b) { r.skip(3); const id = r.u32(); rw.cells.set('_Data', String(id)); data.has(id) && rw.cells.set('A', data.get(id)!.f); break; }
        const f = polyFormula(c.data);
        if (f) rw.cells.set('A', f); else rw.t = 'LineTo';
        break;
      }
      case 0xc3: {   // NURBS: 式 NURBS(lastKnot, degree, xt, yt, x, y, knot, weight, …)
        put('X', r.num()); put('Y', r.num());
        put('A', r.f64()); put('B', r.f64()); put('C', r.f64()); put('D', r.f64());
        r.skip(1);
        if (r.u8at() === 0x8a) { r.skip(3); const id = r.u32(); rw.cells.set('_Data', String(id)); data.has(id) && rw.cells.set('E', data.get(id)!.f); break; }
        const f = nurbsFormula(c.data);
        if (f) rw.cells.set('E', f); else rw.t = 'LineTo';
        break;
      }
    }
  } catch (e) { if (!(e instanceof RangeError)) throw e; }
}
/** 行の後ろの「式のかたまり」から、番号 cellIx のものを探す (start: かたまりが始まる位置) */
function findBlock(d: Uint8Array, start: number, cellIx: number): { r: VsdReader; end: number } | null {
  const r = new VsdReader(d, start);
  try {
    while (r.left > 4) {
      const at = r.pos;
      const len = r.u32();
      if (!len || len < 6) return null;
      r.skip(1);
      const ix = r.u8at();
      if (ix === cellIx) return { r, end: Math.min(d.length, at + len) };
      if (ix > cellIx) return null;
      r.pos = at + len;
    }
  } catch (e) { if (!(e instanceof RangeError)) throw e; }
  return null;
}
const typedNum = (r: VsdReader, t: number) => (t === 0x20 ? r.f64() : r.u16());
// 折れ線 (PolylineTo) の点の式 (POLYLINE(xType, yType, x1, y1, …)) をチャンクから作る
function polyFormula(d: Uint8Array): string | null {
  const b = findBlock(d, 0x30 - 19, 2);   // 式のかたまりはチャンクの頭から 0x30 (中身の 29) から
  if (!b) return null;
  const r = b.r;
  try {
    r.skip(1); const xt = r.u16(); r.skip(1); const yt = r.u16();
    const vals: number[] = [xt, yt];
    let flag = r.u8at();
    while (flag !== 0x81 && r.pos < b.end && vals.length < 2 * VISIO_VSD_POINTS) {
      const x = typedNum(r, flag); const y = typedNum(r, r.u8at());
      vals.push(x, y);
      flag = r.u8at();
    }
    return 'POLYLINE(' + vals.map(fmt).join(', ') + ')';
  } catch (e) { if (e instanceof RangeError) return null; throw e; }
}
// NURBS (NURBSTo) の式 (最後のノット・次数・重み・点の並び) をチャンクから作る
function nurbsFormula(d: Uint8Array): string | null {
  const b = findBlock(d, 0x50 - 19, 6);   // NURBS は 0x50 から、セル E (6)
  if (!b) return null;
  const r = b.r;
  try {
    const pt = r.u8at();
    let lastKnot: number, degree: number, xt: number, yt: number, reps = -1;
    if (pt === 0x8a) { lastKnot = r.f64(); degree = r.u16(); xt = r.u8at(); yt = r.u8at(); reps = r.u32(); }
    else { lastKnot = typedNum(r, pt); r.skip(1); degree = r.u16(); r.skip(1); xt = r.u16(); r.skip(1); yt = r.u16(); }
    const vals = [lastKnot, degree, xt, yt];
    let flag = pt === 0x8a ? 0 : r.u8at();
    while ((pt === 0x8a ? reps > 0 : flag !== 0x81) && r.pos < b.end && vals.length < 4 * VISIO_VSD_POINTS) {
      if (pt === 0x8a) { vals.push(r.f64(), r.f64(), r.f64(), r.f64()); reps--; }
      else {
        const x = typedNum(r, flag), y = typedNum(r, r.u8at());
        const kt = r.u8at(); const k = kt === 0x20 ? r.f64() : kt === 0x62 ? r.u16() : 0;
        const wt = r.u8at(); const w = wt === 0x20 ? r.f64() : wt === 0x62 ? r.u16() : 0;
        vals.push(x, y, k, w);
        flag = r.u8at();
      }
    }
    return 'NURBS(' + vals.map(fmt).join(', ') + ')';
  } catch (e) { if (e instanceof RangeError) return null; throw e; }
}
/** 形の行が別のかたまり (0xD1) に点を置く形 */
function shapeData(c: VsdChunk): { kind: 'nurbs' | 'poly'; f: string } | null {
  const r = new VsdReader(c.data);
  try {
    const t = r.u8at();
    r.skip(15);
    if (t === 0x80) {
      const xt = r.u8at(), yt = r.u8at(); const n = Math.min(r.u32(), Math.floor(r.left / 16));
      const v = [xt, yt]; for (let i = 0; i < n; i++) v.push(r.f64(), r.f64());
      return { kind: 'poly', f: 'POLYLINE(' + v.map(fmt).join(', ') + ')' };
    }
    if (t === 0x82) {
      const lk = r.f64(), deg = r.u16(), xt = r.u8at(), yt = r.u8at(); const n = Math.min(r.u32(), Math.floor(r.left / 32));
      const v = [lk, deg, xt, yt]; for (let i = 0; i < n; i++) v.push(r.f64(), r.f64(), r.f64(), r.f64());
      return { kind: 'nurbs', f: 'NURBS(' + v.map(fmt).join(', ') + ')' };
    }
  } catch (e) { if (!(e instanceof RangeError)) throw e; }
  return null;
}

/** 図形のチャンクの頭 (親・マスター・スタイルの番号) */
function shapeHead(c: VsdChunk) {
  const r = new VsdReader(c.data);
  const o = { parent: 0, masterPage: NONE, masterShape: NONE, fill: NONE, line: NONE, text: NONE };
  try {
    r.skip(10); o.parent = r.u32(); r.skip(4); o.masterPage = r.u32(); r.skip(4); o.masterShape = r.u32();
    r.skip(4); o.fill = r.u32(); r.skip(4); o.line = r.u32(); r.skip(4); o.text = r.u32();
  } catch (e) { if (!(e instanceof RangeError)) throw e; }
  return o;
}
// 「無し」の印 (NONE) なら null
const idOrNull = (v: number) => (v === NONE ? null : v);

/** 図形 1 つ (図形のチャンクと、その下のチャンク) */
function readShape(n: Node, id: number, ctx: Ctx): { shape: VShape; parent: number } | null {
  if (++ctx.count.n > VISIO_SHAPES) return null;
  const h = shapeHead(n.c);
  const s: VShape & { geomOwn?: boolean } = {
    id, type: SHAPE_T[n.c.type] || 'Shape', master: idOrNull(h.masterPage), masterShape: idOrNull(h.masterShape),
    lineStyle: idOrNull(h.line), fillStyle: idOrNull(h.fill), textStyle: idOrNull(h.text),
    cells: new Map(), sections: new Map(), text: null, children: [], foreign: null,
  };
  const charCounts: [string, number][] = [], paraCounts: [string, number][] = [];
  let gi = 0;
  const data = new Map<number, { kind: 'nurbs' | 'poly'; f: string }>();
  // 点を別のかたまりに置く行のため、先に 0xD1 を集める
  const walkData = (k: Node) => { if (k.c.type === 0xd1) { const d = shapeData(k.c); if (d) data.set(k.c.id, d); } k.kids.forEach(walkData); };
  n.kids.forEach(walkData);
  let foreignBytes: Uint8Array | null = null;
  let textBytes: Uint8Array | null = null;
  const shapeNames = new Map<number, string>();
  const fieldNodes: Node[] = [];
  const visit = (k: Node) => {
    const c = k.c;
    if (propChunk(c, s.cells, ctx)) return;
    switch (c.type) {
      case 0x68: case 0x70: case 0x64: k.kids.forEach(visit); return;   // 値の一覧 (中を見る)
      case 0x6c: {   // 形の一覧
        const g = sec(s, 'Geometry', String(gi++));
        for (const rr of k.kids) geomRow(rr.c, g, data);
        if (!g.rows.size && !g.cells.size) s.sections.delete('Geometry:' + g.ix);
        return;
      }
      case 0x0e: {   // 文字
        textBytes = c.data.subarray(Math.min(8, c.data.length), c.data.length - c.trailer);
        return;
      }
      case 0x69: { const cs = sec(s, 'Character', ''); k.kids.forEach((rr, i) => { if (rr.c.type === 0x94) charCounts.push([String(i), charRow(rr.c, cs, String(i), ctx)]); }); return; }
      case 0x6a: { const ps = sec(s, 'Paragraph', ''); k.kids.forEach((rr, i) => { if (rr.c.type === 0x95) paraCounts.push([String(i), paraRow(rr.c, ps, String(i))]); }); return; }
      case 0x0c: foreignBytes = c.data.subarray(0, c.data.length - c.trailer); return;
      case 0x2c: for (const rr of k.kids) if (rr.c.type === 0x2d) shapeNames.set(rr.c.id, decodeText(rr.c.data.subarray(0, rr.c.data.length - rr.c.trailer), ctx.version >= 11, false)); return;
      case 0x66: fieldNodes.push(...listOrder(k).filter(rr => rr.c.type === 0xa1)); return;
      default: return;
    }
  };
  n.kids.forEach(visit);
  if (s.sections.size && [...s.sections.values()].some(x => x.n === 'Geometry')) s.geomOwn = true;
  // 文字を書式の文字数で分ける
  const tb = textBytes as Uint8Array | null;
  if (tb) {
    const firstFont = s.sections.get('Character:')?.rows.get('0')?.cells.get('Font');
    const sjis = ctx.version < 11 && !!(firstFont && ctx.fonts.get(+firstFont)?.sjis);
    const str = decodeText(tb, ctx.version >= 11, sjis);
    s.text = splitRuns(str, charCounts, paraCounts);
  }
  // 差し込みの値 (文字の U+FFFC の所に順に入れる。文字がマスターにあっても、値は図形のものを使う。model.ts)
  if (fieldNodes.length) rawFields.set(s, fieldNodes.map(f => fieldRaw(f.c, shapeNames)));
  const fb = foreignBytes as Uint8Array | null;
  if (fb) s.foreign = foreignOf(fb, s.cells);
  s.cells.delete('_ForeignType'); s.cells.delete('_ForeignFormat');
  return { shape: s, parent: h.parent };
}
/** 一覧の子を、添え物の並び (要素の番号の順) に並べる */
function listOrder(n: Node): Node[] {
  const r = new VsdReader(n.c.data);
  const order: number[] = [];
  try {
    if (n.c.trailer) { const sub = r.u32(), len = r.u32(); r.skip(sub); for (let i = 0; i < Math.floor(Math.min(len, r.left) / 4); i++) order.push(r.u32()); }
  } catch (e) { if (!(e instanceof RangeError)) throw e; }
  if (!order.length) return n.kids;
  const pos = new Map(order.map((id, i) => [id, i] as const));
  return [...n.kids].sort((a, b) => (pos.get(a.c.id) ?? Infinity) - (pos.get(b.c.id) ?? Infinity) || 0);
}
/** 差し込み (テキストのフィールド) の値を文字にする。書式の細かい指定は見ず、単位を付けた数・日付・文字 */
const UNIT: Record<number, [number, string]> = {
  33: [100, '%'], 50: [72, ' pt'], 51: [6, ' pc'], 65: [1, ' in'], 66: [1 / 12, ' ft'], 69: [2.54, ' cm'], 70: [25.4, ' mm'], 71: [0.0254, ' m'],
  72: [0.0000254, ' km'], 75: [1 / 36, ' yd'], 68: [1 / 63360, ' mi'], 81: [180 / Math.PI, '°'], 83: [1, ' rad'], 43: [1 / 7, ' ew.'], 44: [1, ' ed.'],
  45: [24, ' eh.'], 46: [1440, ' em.'], 47: [86400, ' es.'],
};
interface FieldRaw { str: string | null; ct: number; v: number; fmt: number; fmtName: string | null; }
// フィールド (日付・数・図形の値など) の生の値と表示形式を読む
function fieldRaw(c: VsdChunk, names: Map<number, string>): FieldRaw {
  const r = new VsdReader(c.data);
  const o: FieldRaw = { str: '', ct: 0, v: 0, fmt: -1, fmtName: null };
  try {
    r.skip(7);
    o.ct = r.u8at();
    if (o.ct === 232) { o.str = names.get(r.i32()) ?? ''; return o; }
    o.str = null;
    o.v = r.f64();
    r.skip(2);
    o.fmtName = names.get(r.i32()) ?? null;
    o.fmt = fieldFormat(c.data);
  } catch (e) { if (!(e instanceof RangeError)) throw e; }
  return o;
}
/** 差し込みの値を文字に。書式の番号が無ければマスターの同じ位置の書式、さらに書式の名前 ({{M/d/yyyy}} など) を見る。
 *  どれも無く日付でもない数は出さない (libvisio と同じ) */
function fieldText(f: FieldRaw, base: FieldRaw | undefined): string {
  if (f.str !== null) return f.str;
  const v = f.v;
  if (!Number.isFinite(v)) return '';
  let fmtNo = f.fmt >= 0 ? f.fmt : base && base.str === null && base.fmt >= 0 ? base.fmt : -1;
  const name = f.fmtName ?? base?.fmtName ?? null;
  let isDate = false, isTime = false;
  if (fmtNo < 0 && name) {
    const n = name.replace(/"[^"]*"/g, '');
    if (/[yd]/i.test(n) && /M/.test(n)) isDate = true; else if (/[hH]/.test(n)) isTime = true; else fmtNo = 0;
  }
  if (fmtNo < 0 && f.ct === 40) isDate = true;
  if (fmtNo < 0 && !isDate && !isTime) return '';
  isDate ||= (fmtNo >= 20 && fmtNo <= 29) || fmtNo === 44 || fmtNo === 45 || (fmtNo >= 50 && fmtNo <= 65) || (fmtNo >= 76 && fmtNo <= 79) || (fmtNo >= 200 && fmtNo <= 205);
  isTime ||= (fmtNo >= 30 && fmtNo <= 36) || fmtNo === 46 || (fmtNo >= 66 && fmtNo <= 75) || fmtNo === 80 || fmtNo === 81;
  if (isTime && !isDate) {
    const t = Math.round((((v % 1) + 1) % 1) * 1440);
    return Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0');
  }
  if (isDate) {   // 1899-12-30 からの日数
    const d = new Date(Math.round((v - 25569) * 86400000));
    if (Number.isNaN(d.getTime())) return '';
    const p2 = (n: number) => String(n).padStart(2, '0');
    const day = d.getUTCFullYear() + '/' + p2(d.getUTCMonth() + 1) + '/' + p2(d.getUTCDate());
    return isTime ? day + ' ' + p2(d.getUTCHours()) + ':' + p2(d.getUTCMinutes()) : day;
  }
  const [k, u] = UNIT[f.ct] || [1, ''];
  const x = Math.abs(v * k) < 1e-4 ? 0 : v * k;
  // 小数の桁 (2〜9: 0〜3 桁、奇数は単位つき)。0・1 は一般 (4 桁まで)
  if (fmtNo >= 2 && fmtNo <= 9) return x.toFixed((fmtNo - 2) >> 1) + (fmtNo & 1 ? u : '');
  return String(+x.toFixed(4)) + (fmtNo === 0 ? '' : u);
}
const rawFields = new WeakMap<VShape, FieldRaw[]>();
/** 差し込みの書式の番号 (無ければ -1)。値の後ろ 0x36 からのかたまりのうち、番号 2 で 0x80・0xC2 が続くもの */
function fieldFormat(d: Uint8Array): number {
  const r = new VsdReader(d, 0x36);
  try {
    while (r.left > 6) {
      const at = r.pos, len = r.u32();
      if (len < 6) return -1;
      r.skip(1);
      if (r.u8at() === 2) { r.skip(1); const f = r.u16(); if (r.u8at() === 0x80 && r.u8at() === 0xc2) return f; }
      r.pos = at + len;
    }
  } catch (e) { if (!(e instanceof RangeError)) throw e; }
  return -1;
}
/** 文字を、文字の書式・段落の書式の文字数で区切る */
function splitRuns(str: string, cc: [string, number][], pc: [string, number][]): VTextRun[] {
  const chars = [...str];
  const bounds = new Set<number>([0, chars.length]);
  const marks = (list: [string, number][]) => { const out: [number, string][] = []; let at = 0; for (const [k, n] of list) { out.push([at, k]); at += n; if (n > 0) bounds.add(Math.min(at, chars.length)); } return out; };
  const cm = marks(cc), pm = marks(pc);
  const keyAt = (m: [number, string][], i: number) => { let k = m.length ? m[0][1] : '0'; for (const [a, kk] of m) if (a <= i) k = kk; return k; };
  const bs = [...bounds].sort((a, b) => a - b);
  const out: VTextRun[] = [];
  for (let i = 0; i + 1 < bs.length; i++) {
    const t = chars.slice(bs[i], bs[i + 1]).join('');
    if (t) out.push({ text: t, cp: keyAt(cm, bs[i]), pp: keyAt(pm, bs[i]) });
  }
  return out;
}
// 図形に貼った画像 (Foreign) のバイト列と種類を返す。DIB には BMP の頭を付ける
function foreignOf(b: Uint8Array, cells: Map<string, string>): { bytes: Uint8Array; kind: string } | null {
  const type = +(cells.get('_ForeignType') ?? -1), format = +(cells.get('_ForeignFormat') ?? 0);
  if (type === 1) {
    if (format === 0 || format === 255) {
      // DIB に BMP の頭 (14 バイト) を付ける
      const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
      if (b.length < 40) return null;
      const hs = dv.getUint32(0, true), bits = dv.getUint16(14, true), used = b.length >= 36 ? dv.getUint32(32, true) : 0;
      const comp = dv.getUint32(16, true);
      const pal = bits <= 8 ? (used || 1 << bits) * 4 : (comp === 3 && hs === 40 ? 12 : 0);
      const out = new Uint8Array(14 + b.length);
      const o = new DataView(out.buffer);
      out[0] = 0x42; out[1] = 0x4d; o.setUint32(2, out.length, true); o.setUint32(10, 14 + hs + pal, true);
      out.set(b, 14);
      return { bytes: out, kind: 'bmp' };
    }
    const k = sniffImage(b);
    return k ? { bytes: b, kind: k } : null;
  }
  if (type === 0 || type === 4) {
    const emf = b.length > 0x2b && b[0x28] === 0x20 && b[0x29] === 0x45 && b[0x2a] === 0x4d && b[0x2b] === 0x46;
    return { bytes: b, kind: emf ? 'emf' : 'wmf' };
  }
  return null;   // OLE の埋め込み (2) は描かない
}

/** 図形のチャンクの並び → 図形の木 (親の番号で組む) */
function shapesOf(nodes: Node[], ctx: Ctx, idOf: (n: Node) => number, listNodes: Node[] = nodes): { top: VShape[]; all: VShape[] } {
  const all: VShape[] = [];
  const byId = new Map<number, VShape>();
  const parents: [VShape, number][] = [];
  for (const n of nodes) {
    if (!SHAPE_T[n.c.type]) continue;
    const r = readShape(n, idOf(n), ctx);
    if (!r) break;
    all.push(r.shape);
    if (!byId.has(r.shape.id)) byId.set(r.shape.id, r.shape);
    parents.push([r.shape, r.parent]);
  }
  const top: VShape[] = [];
  for (const [s, p] of parents) {
    const ps = p && p !== NONE ? byId.get(p) : null;
    if (ps && ps !== s && !isAncestor(s, ps)) ps.children.push(s); else top.push(s);
  }
  // 重なりの順は図形の一覧 (0x65 の中の 0x83) の順。グループの中は、そのグループのチャンクの下の一覧
  sortBy(top, shapeOrder(listNodes));
  for (const n of nodes) {
    const sh = SHAPE_T[n.c.type] ? byId.get(idOf(n)) : null;
    if (sh && sh.children.length > 1) sortBy(sh.children, shapeOrder(n.kids));
  }
  return { top, all };
}
/** 図形の一覧の順 (図形の番号 → 何番目) */
function shapeOrder(nodes: Node[]): Map<number, number> {
  const out = new Map<number, number>();
  const list = nodes.find(n => n.c.type === 0x65);
  if (!list) return out;
  const idOfChunk = new Map<number, number>();
  for (const k of list.kids) if (k.c.type === 0x83 && k.c.data.length >= 4) idOfChunk.set(k.c.id, new DataView(k.c.data.buffer, k.c.data.byteOffset).getUint32(0, true));
  let order: number[] = [];
  const r = new VsdReader(list.c.data);
  try {
    if (list.c.trailer) {
      const sub = r.u32(), len = r.u32();
      r.skip(sub);
      for (let i = 0; i < Math.floor(Math.min(len, r.left) / 4); i++) order.push(r.u32());
    }
  } catch (e) { if (!(e instanceof RangeError)) throw e; }
  if (!order.length) order = [...idOfChunk.keys()];
  order.forEach((cid, i) => { const sid = idOfChunk.get(cid); if (sid !== undefined && !out.has(sid)) out.set(sid, i); });
  return out;
}
// 図形を、ページの描く順の一覧 (ord) に合わせて並べ替える
function sortBy(list: VShape[], ord: Map<number, number>) {
  if (!ord.size) return;
  // 一覧に無い図形は後ろに、もとの順のまま
  const pos = new Map(list.map((s, i) => [s, i] as const));
  const key = (s: VShape) => ord.get(s.id) ?? ord.size + pos.get(s)!;
  list.sort((a, b) => key(a) - key(b));
}
function isAncestor(a: VShape, b: VShape): boolean {
  const st = [...a.children];
  let n = 0;
  while (st.length && n++ <= VISIO_SHAPES) { const x = st.pop()!; if (x === b) return true; for (const c of x.children) st.push(c); }   // 【修正 0.5361】push(...children) は子が 12 万を超えるグループで RangeError
  return false;
}

/** 名前の一覧 (0x32 の中の 0x33) と、一覧ごとの索引 (0xC9: 要素の番号 → 名前の番号) */
function namesOf(list: VsdStream | undefined, version: number): Map<number, string> {
  const m = new Map<number, string>();
  if (!list) return m;
  for (const s of list.children) {
    if (s.ptr.type !== 0x33 || !s.blob) continue;
    const b = s.blob.subarray(4);
    if (version >= 11) {
      let e = 0; while (e + 1 < b.length && (b[e] || b[e + 1])) e += 2;
      m.set(s.idx, decodeText(b.subarray(0, e), true, false));
    } else {
      let e = 0; while (e < b.length && b[e]) e++;
      m.set(s.idx, decodeText(b.subarray(0, e), false, false));
    }
  }
  return m;
}
// 名前の一覧 (0xc9) から、番号 → 名前の表を作る
function nameIndex(list: VsdStream, names: Map<number, string>): Map<number, string> {
  const out = new Map<number, string>();
  const ix = list.children.find(s => s.ptr.type === 0xc9 && s.blob);
  if (!ix?.blob) return out;
  const r = new VsdReader(ix.blob);
  try {
    const n = Math.min(r.u32(), Math.floor(r.left / 13));
    for (let i = 0; i < n; i++) { const nid = r.u32(); r.u32(); const el = r.u32(); r.skip(1); const nm = names.get(nid); if (nm) out.set(el, nm); }
  } catch (e) { if (!(e instanceof RangeError)) throw e; }
  return out;
}

/** VisioDocument ストリームを読む */
export function readVsd(bytes: Uint8Array): VsdResult {
  const tree = vsdTree(bytes, { streams: VISIO_VSD_STREAMS, bytes: VISIO_VSD_BYTES, chunks: VISIO_VSD_CHUNKS });
  const version = tree.version;
  const notes: string[] = [];
  const ctx: Ctx = { version, colors: DEFAULT_COLORS.slice(), fonts: new Map(), count: { n: 0 }, notes };
  const doc: VDoc = { pages: [], masters: new Map(), styles: new Map(), colors: ctx.colors, fonts: new Map(), theme: null };
  const top = tree.root.children;
  const find = (t: number) => top.find(s => s.ptr.type === t);
  // 色
  const col = find(0x16);
  if (col?.blob) {
    const r = new VsdReader(col.blob);
    try { r.skip(2); const n = r.u8at(); r.skip(1); for (let i = 0; i < n; i++) ctx.colors[i] = rgb(r.rgba()); } catch (e) { if (!(e instanceof RangeError)) throw e; }
  }
  // 書体 (版 11 は 0xD8 の中の 0xD7、版 6 は 0x18 の中の 0x19 のチャンク)
  for (const s of top) {
    if (s.ptr.type === 0xd8) for (const f of s.children) {
      if (f.ptr.type !== 0xd7 || !f.blob) continue;
      const b = f.blob.subarray(4, 68);
      let e = 0; while (e + 1 < b.length && (b[e] || b[e + 1])) e += 2;
      ctx.fonts.set(f.idx, { name: decodeText(b.subarray(0, e), true, false), sjis: false });
    }
    const fontChunks = (ss: VsdStream) => (ss.chunks || []).filter(c => c.type === 0x19);
    if (s.ptr.type === 0x18) {
      for (const f of [...fontChunks(s), ...s.children.flatMap(fontChunks)]) {
        const r = new VsdReader(f.data);
        try {
          r.skip(2); const cp = r.u32() & 0xff;
          let e = r.pos; while (e < f.data.length - f.trailer && f.data[e]) e++;
          ctx.fonts.set(f.id, { name: decodeText(f.data.subarray(r.pos, e), false, cp === 0x80), sjis: cp === 0x80 });
        } catch (e) { if (!(e instanceof RangeError)) throw e; }
      }
    }
  }
  for (const [k, v] of ctx.fonts) doc.fonts.set(k, v.name);
  // スタイル
  const styles = find(0x1a);
  for (const n of styles?.chunks ? chunkTree(styles.chunks).flatMap(x => x.kids) : []) {
    if (n.c.type !== 0x4a) continue;
    const r = new VsdReader(n.c.data);
    let ls = NONE, fs = NONE, ts = NONE;
    try { r.skip(0x22); ls = r.u32(); r.skip(4); fs = r.u32(); r.skip(4); ts = r.u32(); } catch (e) { if (!(e instanceof RangeError)) throw e; }
    const st: VStyle = { id: n.c.id, lineStyle: idOrNull(ls), fillStyle: idOrNull(fs), textStyle: idOrNull(ts), cells: new Map(), sections: new Map() };
    const visit = (k: Node) => {
      if (propChunk(k.c, st.cells, ctx)) return;
      if (k.c.type === 0x68) k.kids.forEach(visit);
      else if (k.c.type === 0x69) { const cs = sec(st, 'Character', ''); k.kids.forEach((rr, i) => rr.c.type === 0x94 && charRow(rr.c, cs, String(i), ctx)); }
      else if (k.c.type === 0x6a) { const ps = sec(st, 'Paragraph', ''); k.kids.forEach((rr, i) => rr.c.type === 0x95 && paraRow(rr.c, ps, String(i))); }
    };
    n.kids.forEach(visit);
    doc.styles.set(st.id, st);
  }
  const names = namesOf(find(0x32), version);
  // マスター
  const stencils = find(0x1d);
  if (stencils) {
    const mnames = nameIndex(stencils, names);
    let k = 0;
    for (const sp of stencils.children) {
      if (sp.ptr.type !== 0x1e) continue;
      if (++k > VISIO_MASTERS) { notes.push('マスターが多いため、' + VISIO_MASTERS + ' 個までを読みました。'); break; }
      const nodes: Node[] = [];
      const ids = new Map<Node, number>();
      for (const ss of sp.children) {
        if (!SHAPE_T[ss.ptr.type] || !ss.chunks) continue;
        for (const root of chunkTree(ss.chunks)) if (SHAPE_T[root.c.type]) { nodes.push(root); ids.set(root, ss.idx); }
      }
      const { top: shapes, all } = shapesOf(nodes, ctx, nn => ids.get(nn) ?? nn.c.id);
      const vm: VMaster = { id: sp.idx, name: mnames.get(sp.idx) || '', shapes, byId: new Map() };
      for (const s of all) if (!vm.byId.has(s.id)) vm.byId.set(s.id, s);
      doc.masters.set(vm.id, vm);
    }
  }
  // ページ
  const pages = find(0x27);
  if (!pages) throw new Error('ページの一覧がありません。');
  const pnames = nameIndex(pages, names);
  let pn = 0;
  for (const ps of pages.children) {
    if (ps.ptr.type !== 0x15 || !ps.chunks) continue;
    if (++pn > VISIO_PAGES) { notes.push('ページが多いため、' + VISIO_PAGES + ' 枚までを表示しています。'); break; }
    const roots = chunkTree(ps.chunks);
    const root = roots.find(r => r.c.type === 0x15);
    const page: VPage = {
      id: ps.idx, name: pnames.get(ps.idx) || ('ページ ' + pn), background: !(ps.ptr.format & 1), backPage: null,
      cells: new Map(), sections: new Map(), shapes: [],
    };
    if (root) {
      const r = new VsdReader(root.c.data);
      try { r.skip(8); const bp = r.u32(); page.backPage = bp === NONE ? null : bp; } catch (e) { if (!(e instanceof RangeError)) throw e; }
      if (page.backPage === ps.idx) page.backPage = null;
      const kids = root.kids;
      const sheet = kids.find(k => k.c.type === 0x46);
      if (sheet) {
        const visit = (k: Node) => {
          if (propChunk(k.c, page.cells, ctx)) return;
          if (k.c.type === 0x68) k.kids.forEach(visit);
          else if (k.c.type === 0x6f) {   // レイヤー
            const ls = sec(page, 'Layer', '');
            k.kids.forEach(rr => {
              if (rr.c.type !== 0xa8) return;
              const rd = new VsdReader(rr.c.data);
              try { rd.skip(8); const ci = rd.u8at(); rd.skip(4); void ci; rd.skip(1); const vis = rd.u8at(); row(ls, String(rr.c.id)).cells.set('Visible', vis ? '1' : '0'); } catch (e) { if (!(e instanceof RangeError)) throw e; }
            });
          }
        };
        sheet.kids.forEach(visit);
      }
      // ページの図形の一覧 (重なりの順) はページの値 (0x46) の下にある
      page.shapes = shapesOf(kids, ctx, nn => nn.c.id, [...kids, ...(sheet?.kids || [])]).top;
    }
    doc.pages.push(page);
  }
  // 差し込みの値を文字に (書式はマスターの同じ位置のものも見る)
  const baseOf = (sh: VShape): VShape | null => {
    if (sh.master === null) return null;
    const m = doc.masters.get(sh.master);
    if (!m) return null;
    return sh.masterShape !== null ? m.byId.get(sh.masterShape) || null : m.shapes.length === 1 ? m.shapes[0] : null;
  };
  const fill = (sh: VShape, mo: number | null, depth: number) => {
    if (depth > 64) return;
    const raw = rawFields.get(sh);
    if (raw) {
      const b = baseOf(mo !== null && sh.master === null ? { ...sh, master: mo } : sh);
      const br = b ? rawFields.get(b) : undefined;
      sh.fields = raw.map((f, i) => fieldText(f, br?.[i]));
    }
    for (const c of sh.children) fill(c, sh.master ?? mo, depth + 1);
  };
  for (const m of doc.masters.values()) for (const sh of m.shapes) fill(sh, null, 0);
  for (const p of doc.pages) for (const sh of p.shapes) fill(sh, null, 0);
  // 背景のページの番号が無いページを指すなら外す
  for (const p of doc.pages) if (p.backPage !== null && !doc.pages.some(q => q.id === p.backPage)) p.backPage = null;
  const cut = ctx.count.n > VISIO_SHAPES;
  if (cut) notes.push('図形が多いため、' + VISIO_SHAPES.toLocaleString('ja-JP') + ' 個までを読みました。');
  return { doc, notes, cut, version };
}
