// =================================================================================================
// 【追加 0.958】グリッドデータ (数値標高モデルなど、等間隔の格子に高さの値が並ぶもの) の読み取り (GridRead)
//
// 読む形式 (どれも公開の仕様から。見本は試験の中で作る):
//   ・JPGIS (GML) の格子: gml:GridCoverage (基盤地図情報の数値標高モデルの形。範囲 gml:Envelope と升の数 gml:GridEnvelope、
//     値の並び gml:tupleList、並べ方 gml:sequenceRule・始まり gml:startPoint) と gml:RectifiedGridCoverage (gml:origin と
//     gml:offsetVector)。測量成果のグリッドデータ (JPGIS に準拠した XML) もこの形で書かれる。
//     値は「種別,値」の組 (地表面,12.34) でも値だけでもよい。-9999 以下・「データなし」は値なし。
//   ・ESRI の ASCII グリッド (.asc。ncols・nrows・xllcorner・yllcorner・cellsize・NODATA_value の見出しと値)。
//   ・X・Y・Z の文字 (.txt・.csv・.xyz など。1 行に 1 点)。点が等間隔の格子に乗っているときだけ格子にする。
// 座標系: JPGIS は srsName から (経緯度 .bl・平面直角 .pr.N・EPSG 番号)。JPGIS の座標の順は 緯度・経度、X (北)・Y (東)。
// 格子の値は、北の行から南へ、各行は西から東へ (row 0 が北の端) にそろえて持つ。升の位置は Affine (formats/geo/geo-overlay と同じ形。
// u・v は升の縁で数える。x は東、y は北)。値の無い升は NaN。
// 読んだ中身は DOM に触れない (単体試験は Node の上で動かす)。
// 【変更 0.9151】数の読み (ESRI ASCII の値・JPGIS の値の並び・X Y Z の行と、頭が X Y Z の格子かの見分け) と X Y Z の格子づくり・値の範囲は
// rust/kernels の grid.rs (作者の依頼 2026-12-18)。作者の方針「直すときに TS と Rust の両方を触らなくて済むように」で、TS の読み方は残さない
// (数の読みを直すのは grid.rs だけ)。ここに残るのは XML・見出しの形を見る所と、知らせ・属性の文を作る所。
// 0.9150 までの TypeScript は tests/unit/ref/grid-read-ts.ts に凍結し、wasm-kernels-9151.test.ts が同じ結果かを比べる。
// =================================================================================================
import { FormatError } from '../../../common/errors';
import { GRID_CELLS, GRID_TEXT_POINTS } from '../../../common/limits';
import type { Affine } from './geo-overlay';
import { planeOfSrs } from './geo-map';
import { openKernels, withKernels } from '../../../common/kernels';   // 【追加 0.9151】
import type { KernelsExports } from '../../../common/kernels';

export type GridCrs =
  | { kind: 'geo'; label: string }                                 // 経緯度 (度)
  | { kind: 'plane'; zone: number | null; label: string }          // 平面直角 (系が分からなければ null)
  | { kind: 'tokyo'; label: string }                               // 旧日本測地系 (地図に重ねない)
  | { kind: 'unknown'; label: string };                            // 書かれていない (値の大きさで見る)
export interface GridData {
  nx: number; ny: number;           // 列 (東へ)・行 (北から南へ)
  z: Float32Array;                  // nx × ny。row 0 が北。値なしは NaN
  aff: Affine;                      // 升の縁 (u 列, v 行) → (x 東, y 北)
  crs: GridCrs;
  zmin: number; zmax: number;       // 値の範囲 (値が 1 つも無ければ NaN)
  valid: number;                    // 値のある升の数
  format: string;                   // 'JPGIS (GML) の格子' など
  notes: string[];                  // 帯に出す知らせ
  meta: [string, string][];         // 属性の欄に出すもの
}
export type GridKind = 'jpgis' | 'asc' | 'xyz';


// ---- 【追加 0.9151】部品 (rust/kernels の grid.rs) に文字を渡す ----
const CHUNK_CHARS = 4 << 20;   // 1 回に渡す文字の数 (区切りの字の所まで延ばす)
/** text の p から CHUNK_CHARS ほど先の、区切りの字 (isSep) の位置 (無ければ終わり) */
function cutAt(text: string, p: number, isSep: (c: number) => boolean): number {
  let e = Math.min(text.length, p + CHUNK_CHARS);
  while (e < text.length && !isSep(text.charCodeAt(e))) e++;
  return e;
}
/** s を UTF-8 にして部品の受け皿に置き、バイト数を返す (対になっていないサロゲートは U+FFFD になる。TextDecoder で読んだ文字には無い) */
function placeText(k: KernelsExports, s: string): number {
  const cap = s.length * 3;
  const ptr = k.grid_in(cap) >>> 0;
  return new TextEncoder().encodeInto(s, new Uint8Array(k.memory.buffer, ptr, cap)).written;
}
/** 部品の格子の値を写して返し、値の範囲と数も返す。【修正 0.5561】32 ビットに収まらず無限大になった値 (1e39 など) は値なしにする
 *  (0.5551 までは値と数え、高さの範囲が無限大になって段彩が一色・3D の面が描けなかった) */
function takeGrid(k: KernelsExports, n: number): { z: Float32Array; zmin: number; zmax: number; valid: number } {
  k.grid_stats();
  const z = new Float32Array(k.memory.buffer, k.grid_z_ptr() >>> 0, n).slice();
  const valid = k.grid_out(2);
  return { z, zmin: k.grid_out(0), zmax: k.grid_out(1), valid };
}
function checkSize(nx: number, ny: number) {
  // 【修正 0.9151】列・行の数は整数だけ (0.9150 までは「2.5」も通り、値の置き場の大きさが整数にならず例外 (RangeError) になるか、升に入らない値が出た)
  if (!(nx >= 1 && ny >= 1) || !Number.isSafeInteger(nx) || !Number.isSafeInteger(ny)) throw new FormatError('格子の大きさ (列・行の数) を読めません');
  if (nx * ny > GRID_CELLS) throw new FormatError('格子が大きすぎます (' + nx.toLocaleString('ja-JP') + ' 列 × ' + ny.toLocaleString('ja-JP') + ' 行。' + GRID_CELLS.toLocaleString('ja-JP') + ' 升まで)');
}
/** 行の並びを南北で入れ替え、列を東西で入れ替えて、row 0 を北・col 0 を西にそろえる (升の向きが東・北の軸にそろっているとき) */
function normalize(g: GridData): GridData {
  const { nx, ny, z, aff } = g;
  if (aff.b !== 0 || aff.d !== 0) return g;   // 回転のある格子はそのまま (地図には正しく置く。図は回転を無視する)
  if (aff.e > 0) {   // v が北へ増える → 行を上下に入れ替える
    const row = new Float32Array(nx);
    for (let v = 0; v < ny >> 1; v++) {
      const a = v * nx, b = (ny - 1 - v) * nx;
      row.set(z.subarray(a, a + nx)); z.copyWithin(a, b, b + nx); z.set(row, b);
    }
    g.aff = { ...aff, e: -aff.e, f: aff.f + aff.e * ny };
  }
  if (g.aff.a < 0) {
    for (let v = 0; v < ny; v++) z.subarray(v * nx, v * nx + nx).reverse();
    g.aff = { ...g.aff, a: -g.aff.a, c: g.aff.c + g.aff.a * nx };
  }
  return g;
}

/** srsName から座標系 */
export function gridCrsOfSrs(srs: string): GridCrs {
  const s = (srs || '').normalize('NFKC');
  if (!s.trim()) return { kind: 'unknown', label: '座標系の記述なし' };
  if (/tokyo|旧日本測地系|EPSG\D{0,12}(4301|30161|30162|30163|30164|30165|30166|30167|30168|30169|30170|30171|30172|30173|30174|30175|30176|30177|30178|30179)\b/i.test(s)) return { kind: 'tokyo', label: s };
  const pl = planeOfSrs(s);
  if (pl) {
    if (pl.tokyo) return { kind: 'tokyo', label: s };
    return { kind: 'plane', zone: pl.zone, label: pl.zone ? '平面直角座標系 第 ' + pl.zone + ' 系 (' + s + ')' : s };
  }
  if (/\.bl\b|EPSG\D{0,12}(4612|6668|4326|6667|4019|6697)\b|経緯度|緯度|JGD20(00|11|24)\s*$/i.test(s)) return { kind: 'geo', label: '経緯度 (' + s + ')' };
  return { kind: 'unknown', label: s };
}

// -------------------------------------------------------------------------------------------------
// JPGIS (GML) の格子
// -------------------------------------------------------------------------------------------------
/** 要素 (接頭辞は問わない) の中身の文字を返す。from から探す */
function inner(text: string, name: string, from = 0): { attrs: string; body: string; end: number } | null {
  const re = new RegExp('<(?:[\\w.-]+:)?' + name + '(\\s[^>]*)?>', 'g');
  re.lastIndex = from;
  const m = re.exec(text);
  if (!m) return null;
  if (m[0].endsWith('/>')) return { attrs: m[1] || '', body: '', end: m.index + m[0].length };
  const close = new RegExp('</(?:[\\w.-]+:)?' + name + '\\s*>', 'g');
  close.lastIndex = m.index + m[0].length;
  const c = close.exec(text);
  if (!c) return null;
  return { attrs: m[1] || '', body: text.slice(m.index + m[0].length, c.index), end: c.index + c[0].length };
}
// attrOf は属性の並びの字から属性 name の値 (接頭辞は問わない)。nums は空白・カンマ区切りの数の並び。plain は要素の印を除いた字
const attrOf = (attrs: string, name: string) => { const m = new RegExp('(?:^|\\s)(?:[\\w.-]+:)?' + name + '\\s*=\\s*["\']([^"\']*)["\']').exec(attrs); return m ? m[1] : ''; };
const nums = (s: string) => s.trim().split(/[\s,]+/).filter(Boolean).map(Number);
const plain = (s: string) => s.replace(/<[^>]*>/g, '').trim();

// -------------------------------------------------------------------------------------------------
// 【追加 0.9151】JPGIS の値の並び (gml:tupleList) を部品 (grid.rs の grid_tuples) で格子に入れる。0.9150 までの読み方は ref/grid-read-ts.ts
// 組 (「種別,値」か値だけ) を区切り (ts の字か 32 以下の字) で分け、種別は最初の cs の前、値は最後の cs の後。-9999 以下・「データなし」は値なし
// -------------------------------------------------------------------------------------------------
interface TupleParams { nx: number; n1: number; n2: number; inner1: string; s1: string; s2: string; startK: number; cs: string; ts: string }
interface TupleResult { z: Float32Array; kinds: Map<string, number>; k: number; extra: number; zmin: number; zmax: number; valid: number }
const tupleSep = (ts: string) => (c: number) => c <= 32 || ts.includes(String.fromCharCode(c));
function readTuples(body: string, o: TupleParams): TupleResult {
  const k = openKernels();
  k.grid_z_new(o.n1 * o.n2);
  const head = new TextEncoder().encode(o.cs + o.ts), csLen = new TextEncoder().encode(o.cs).length;
  const hp = k.grid_in(head.length) >>> 0;   // 受け皿を先にもらう (メモリーが増えると前の buffer は使えなくなる)
  new Uint8Array(k.memory.buffer, hp, head.length).set(head);
  k.grid_tuples_begin(o.startK, o.n1, o.n2, o.inner1 === 'x' ? 1 : 0, o.s1 === '+' ? 1 : 0, o.s2 === '+' ? 1 : 0, o.nx, csLen, head.length - csLen);
  const isSep = tupleSep(o.ts);
  for (let p = 0; p < body.length;) {
    let e = cutAt(body, p, isSep);
    const c = body.charCodeAt(e - 1);
    if (e < body.length && c >= 0xD800 && c <= 0xDBFF) e--;   // サロゲートの対の間では切らない (ts が対の後ろ半分のときだけ起きうる)
    k.grid_tuples(placeText(k, body.slice(p, e)));
    p = e;
  }
  k.grid_tuples_end();
  const extra = k.grid_out(0), nl = k.grid_out(1);
  const kinds = new Map<string, number>();
  const dec = new TextDecoder();
  for (let i = 0; i < nl; i++) kinds.set(dec.decode(new Uint8Array(k.memory.buffer, k.grid_label_ptr(i) >>> 0, k.grid_label_len(i))), k.grid_label_count(i));
  const kk = k.grid_k();
  return { ...takeGrid(k, o.n1 * o.n2), kinds, k: kk, extra };
}

// 【追加 0.9151】ESRI ASCII グリッドの値 (text の p から n 個) を部品 (grid.rs の grid_asc) で格子にする。区切りは 32 以下の字とカンマ。
// 値なしの印 nod (32 ビットに丸めた値) と同じか、有限でない値は値なし。0.9150 までの読み方は ref/grid-read-ts.ts
const ascSep = (c: number) => c <= 32 || c === 44;
function readAscValues(text: string, p: number, n: number, nod: number): { z: Float32Array; k: number; zmin: number; zmax: number; valid: number } {
  const k = openKernels();
  k.grid_z_new(n);
  while (p < text.length && k.grid_k() < n) {
    const e = cutAt(text, p, ascSep);
    k.grid_asc(placeText(k, text.slice(p, e)), nod);
    p = e;
  }
  return { ...takeGrid(k, n), k: k.grid_k() };
}

export const GridRead = {
  /** 中身の頭を見て、グリッドデータの形か。xml・gml は JPGIS の格子、asc は ESRI の見出し、文字は X・Y・Z が格子に並んでいるか */
  sniff(ext: string, head: string): GridKind | null {
    const e = ext.toLowerCase();
    if (e === 'xml' || e === 'gml') {
      return /<(?:[\w.-]+:)?(?:GridCoverage|RectifiedGridCoverage|gridDomain|RectifiedGrid)[\s>]/.test(head) ? 'jpgis' : null;
    }
    if (e === 'asc' || e === 'grd') return GridRead.looksAsc(head) ? 'asc' : null;
    if (['txt', 'csv', 'tsv', 'tab', 'xyz', 'dat'].includes(e)) return GridRead.looksGridXyz(head) ? 'xyz' : null;
    return null;
  },
  looksAsc(head: string) {
    const h = head.slice(0, 2048).toLowerCase();
    return /^\s*ncols\s+\d+/m.test(h) && /^\s*nrows\s+\d+/m.test(h) && /^\s*(xllcorner|xllcenter)\s/m.test(h);
  },
  /** X・Y・Z の並びが等間隔の格子に乗っているか (頭の 300 行で、隣の点との差が片方の軸だけ・いつも同じ幅か)。【変更 0.9151】部品の grid_xyz_sniff */
  looksGridXyz(head: string): boolean { return xyzSniff(head, 0); },

  /** 【追加 0.964】頭の点が X・Y の両方の向きに並んでいるか (格子の 2 行目まで見えているか)。片方の向きだけなら、時刻・番号と値の
   *  表 (0,1,3.00 / 10,1,3.01 …) と見分けられないので、段彩から始めない (0.963 のレビュー G-11)。【変更 0.9151】部品の grid_xyz_sniff */
  xyzTwoAxes(head: string): boolean { return xyzSniff(head, 1); },
  /** 文字全体から読む (kind は sniff の結果) */
  parse(text: string, kind: GridKind): GridData {
    if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
    if (kind === 'jpgis') return GridRead.parseJpgis(text);
    if (kind === 'asc') return GridRead.parseAsc(text);
    const c = new XyzGrid();
    c.push(text);
    const g = c.finish();
    if (!g) throw new FormatError(c.why || '点が等間隔の格子に並んでいません');
    return g;
  },

  // JPGIS (GML) の格子 (基盤地図情報の数値標高モデルなど) を読む。範囲・格子の数・始まりの位置・値の並びを取る
  parseJpgis(text: string): GridData {
    const covRe = /<(?:[\w.-]+:)?(GridCoverage|RectifiedGridCoverage|coverage)[\s>]/g;
    // 格子の要素 (gml:Grid・gml:RectifiedGrid) の位置から読む。覆い (coverage) は基盤地図情報では接頭辞なしの coverage
    const gridAt = /<(?:[\w.-]+:)?(Grid|RectifiedGrid)[\s>]/.exec(text);
    if (!gridAt) throw new FormatError('格子 (gml:Grid・gml:RectifiedGrid) がありません');
    const rectified = gridAt[1] === 'RectifiedGrid';
    // 覆いの数 (2 つ目からは読まない)
    let covers = 0;
    for (let m; (m = covRe.exec(text));) if (m[1] !== 'coverage' || /gridDomain|rangeSet/.test(text.slice(m.index, m.index + 4000))) covers++;
    const lim = inner(text, 'GridEnvelope', gridAt.index);
    if (!lim) throw new FormatError('格子の範囲 (gml:GridEnvelope) がありません');
    const lo = nums(plain(inner(lim.body, 'low')?.body || '')), hi = nums(plain(inner(lim.body, 'high')?.body || ''));
    if (lo.length < 2 || hi.length < 2 || lo.concat(hi).some(v => !Number.isFinite(v))) throw new FormatError('格子の範囲 (gml:low・gml:high) を読めません');
    const nx = hi[0] - lo[0] + 1, ny = hi[1] - lo[1] + 1;
    checkSize(nx, ny);
    // 並べ方 (既定 +x+y。基盤地図情報は +x-y: 北の行から)・始まりの升
    const fn = inner(text, 'GridFunction', gridAt.index) || inner(text, 'GridFunction');
    let order = '+x+y', start = [0, 0];
    if (fn) {
      const sr = inner(fn.body, 'sequenceRule');
      if (sr) { const o = attrOf(sr.attrs, 'order') || attrOf(sr.attrs, 'axisOrder'); if (o) order = o.replace(/\s+/g, ''); }
      const sp = inner(fn.body, 'startPoint');
      if (sp) { const v = nums(plain(sp.body)); if (v.length >= 2 && v.every(Number.isFinite)) start = [v[0] - lo[0], v[1] - lo[1]]; }
    }
    const om = /^([+-])([xy])([+-])([xy])$/i.exec(order);
    if (!om || om[2].toLowerCase() === om[4].toLowerCase()) throw new FormatError('値の並べ方 (sequenceRule の order="' + order + '") に対応していません');
    // 座標系と位置
    let srs = '';
    let p0: number[] = [], p1: number[] = [], vecs: number[][] = [];
    if (rectified) {
      const rg = inner(text, 'RectifiedGrid', gridAt.index);
      if (!rg) throw new FormatError('gml:RectifiedGrid を読めません');
      srs = attrOf(rg.attrs, 'srsName');
      const og = inner(rg.body, 'origin');
      if (!og) throw new FormatError('格子の原点 (gml:origin) がありません');
      const pt = inner(og.body, 'Point');
      if (!srs && pt) srs = attrOf(pt.attrs, 'srsName');
      p0 = nums(plain(og.body));
      for (let at = 0, v; (v = inner(rg.body, 'offsetVector', at)); at = v.end) {
        vecs.push(nums(plain(v.body)));
        if (!srs) srs = attrOf(v.attrs, 'srsName');
      }
      if (p0.length < 2 || vecs.length < 2 || vecs.some(v => v.length < 2) || p0.concat(...vecs).some(v => !Number.isFinite(v))) throw new FormatError('格子の原点・升の向き (gml:origin・gml:offsetVector) を読めません');
    } else {
      const env = inner(text, 'Envelope');
      if (!env) throw new FormatError('格子の範囲の座標 (gml:Envelope) がありません');
      srs = attrOf(env.attrs, 'srsName');
      p0 = nums(plain(inner(env.body, 'lowerCorner')?.body || ''));
      p1 = nums(plain(inner(env.body, 'upperCorner')?.body || ''));
      if (p0.length < 2 || p1.length < 2 || p0.concat(p1).some(v => !Number.isFinite(v))) throw new FormatError('格子の範囲の座標 (gml:lowerCorner・gml:upperCorner) を読めません');
    }
    if (!srs) { const m = /srsName\s*=\s*["']([^"']+)["']/.exec(text.slice(0, gridAt.index + 4000)); if (m) srs = m[1]; }
    let crs = gridCrsOfSrs(srs);
    // JPGIS の座標の順: 経緯度は 緯度・経度、平面直角は X (北)・Y (東)。どちらも 1 つ目が北
    const notes: string[] = [];
    if (crs.kind === 'unknown') {
      const inJp = p0[0] >= 20 && p0[0] <= 46 && p0[1] >= 122 && p0[1] <= 154;
      crs = inJp ? { kind: 'geo', label: '経緯度 (値の大きさから推定)' } : { kind: 'plane', zone: null, label: srs ? '座標系 (' + srs + ') の系が分かりません' : '座標系の記述なし' };
      if (!inJp) notes.push('座標は X (北)・Y (東) の順と見なしました (JPGIS の順)');
    }
    // (1 つ目, 2 つ目) → (東, 北)
    const en = (p: number[]) => [p[1], p[0]];
    let aff: Affine;
    const nCell = nx * ny;
    // 値の並び (tuple の何番目か k) → 格子の位置 (i 列, j 行。格子の番号で)
    const inner1 = om[2].toLowerCase(), s1 = om[1], s2 = om[3];
    const n1 = inner1 === 'x' ? nx : ny, n2 = inner1 === 'x' ? ny : nx;
    if (rectified) {
      // 升の中心 = origin + i*v1 + j*v2。縁は半升ずらす
      const O = en(p0), v1 = en(vecs[0]), v2 = en(vecs[1]);
      aff = { a: v1[0], b: v2[0], c: O[0] - (v1[0] + v2[0]) / 2, d: v1[1], e: v2[1], f: O[1] - (v1[1] + v2[1]) / 2 };
    } else {
      // 範囲を升の数で割る (升は面。基盤地図情報の数値標高モデルの決まり)。格子の y の番号は南から (並べ方 -y なら北の行から並ぶ)
      const [w, s] = en(p0), [e, n] = en(p1);
      const dx = (e - w) / nx, dy = (n - s) / ny;
      if (!(dx > 0 && dy > 0)) throw new FormatError('格子の範囲の座標 (lowerCorner・upperCorner) の大小が合いません');
      aff = { a: dx, b: 0, c: w, d: 0, e: dy, f: s };
    }
    if (inner1 === 'y') notes.push('値は列ごと (南北の向き) に並んでいます');
    // 値の並び
    const blk = inner(text, 'tupleList') || inner(text, 'doubleOrNilReasonTupleList') || inner(text, 'QuantityList');
    if (!blk) throw new FormatError('値の並び (gml:tupleList) がありません');
    const cs = attrOf(blk.attrs, 'cs') || ',';
    const ts = attrOf(blk.attrs, 'ts');
    // 並べ方の何番目 k → 格子 (i, j)。始まりの升 (startPoint) は並べ方の始まりから数える (基盤地図情報の数値標高モデルの決まり: "13 0" は最初の行の 14 升目)
    const startK = inner1 === 'x' ? start[1] * n1 + start[0] : start[0] * n1 + start[1];
    const vp = { nx, n1, n2, inner1, s1, s2, startK, cs, ts };
    // 【変更 0.9151】値の並びは部品で読む (grid.rs)
    const r = readTuples(blk.body, vp);
    const { z, kinds, k, extra } = r;
    if (k === 0) throw new FormatError('値の並び (gml:tupleList) に値がありません');
    const filled = startK + k;
    if (startK > 0) notes.push('値は ' + (startK + 1).toLocaleString('ja-JP') + ' 升目から始まります (gml:startPoint。前の升は値なし)');
    if (filled < nCell) notes.push('値の数が升の数より ' + (nCell - filled).toLocaleString('ja-JP') + ' 少ないため、残りは値なしにしました');
    if (extra) notes.push('値の数が升の数より ' + extra.toLocaleString('ja-JP') + ' 多いため、余りは使いませんでした');
    if (covers > 1) notes.push('格子が ' + covers + ' 個あります。1 つ目だけを描いています');
    const meta: [string, string][] = [];
    const typ = /<(?:[\w.-]+:)?type>([^<]{1,80})<\/(?:[\w.-]+:)?type>/.exec(text.slice(0, gridAt.index));
    if (typ) meta.push(['種類', typ[1].trim()]);
    const mesh = /<(?:[\w.-]+:)?mesh>([^<]{1,20})<\/(?:[\w.-]+:)?mesh>/.exec(text.slice(0, gridAt.index));
    if (mesh) meta.push(['メッシュ番号', mesh[1].trim()]);
    if (kinds.size) meta.push(['値の種別', [...kinds].sort((a, b) => b[1] - a[1]).map(([a, b]) => a + ' ' + b.toLocaleString('ja-JP')).join('、')]);
    meta.push(['並べ方', order + (startK ? ' (始まり ' + start.join(' ') + ')' : '')]);
    if (srs) meta.push(['srsName', srs]);
    const g: GridData = { nx, ny, z, aff, crs, zmin: r.zmin, zmax: r.zmax, valid: r.valid, format: rectified ? 'JPGIS (GML) の格子 (RectifiedGridCoverage)' : 'JPGIS (GML) の格子 (GridCoverage)', notes, meta };
    return normalize(g);
  },

  // ESRI の ASCII グリッド (.asc) を読む。見出し (ncols・nrows・xllcorner・cellsize・NODATA_value) の後に値が並ぶ
  parseAsc(text: string): GridData {
    const head: Record<string, number> = {};
    let p = 0;
    // 見出しは「名前 値」の行が続く (値の行が始まるまで)
    for (;;) {
      const e = text.indexOf('\n', p);
      const line = text.slice(p, e < 0 ? text.length : e).trim();
      // 【修正 0.5561】値の nan・inf も見出しとして読む (GDAL は値なしが NaN の格子を「NODATA_value nan」と書く)。0.5551 までは
      // この行を値の始まりと読み、「NODATA_value」「nan」の 2 つを値として数えたので、全部の値が 2 升ずれた
      const m = /^([A-Za-z_]+)\s+([-+0-9.eE]+|[-+]?(?:nan|inf(?:inity)?))$/i.exec(line);
      if (!m) break;
      const t = m[2];
      head[m[1].toLowerCase()] = /^[-+]?nan$/i.test(t) ? NaN : /^[-+]?inf/i.test(t) ? (t[0] === '-' ? -Infinity : Infinity) : Number(t);
      p = e < 0 ? text.length : e + 1;
    }
    const nx = head.ncols, ny = head.nrows;
    const cs = head.cellsize, dx = head.dx || cs, dy = head.dy || cs;
    if (!(nx > 0 && ny > 0 && dx > 0 && dy > 0)) throw new FormatError('ESRI ASCII グリッドの見出し (ncols・nrows・cellsize) を読めません');
    checkSize(nx, ny);
    const center = head.xllcenter !== undefined;
    const x0 = (center ? head.xllcenter - dx / 2 : head.xllcorner), y0 = (center ? head.yllcenter - dy / 2 : head.yllcorner);
    if (!Number.isFinite(x0) || !Number.isFinite(y0)) throw new FormatError('ESRI ASCII グリッドの左下の座標 (xllcorner・yllcorner) を読めません');
    // 【修正 0.964】NODATA_value の行は省けて、省いたときは -9999 (0.963 のレビュー G-12)
    // 【修正 0.5561】値なしの印は、値をしまう 32 ビットの浮動小数に丸めて比べる。0.5551 までは書かれた桁のまま比べたので、
    // 見出しが「-3.402823466e+38」で値が「-3.4028234663852886e+38」(どちらも 32 ビットの最小) のように桁数が違うと値なしにならず、
    // 高さの範囲が -3.4×10^38 m からになって段彩・3D が潰れた
    const nod = Math.fround(head.nodata_value ?? -9999);
    // 【変更 0.9151】値は部品で読む (grid.rs)
    const r = readAscValues(text, p, nx * ny, nod);
    const { z, k } = r;
    const notes: string[] = [];
    if (k < z.length) notes.push('値の数が升の数より ' + (z.length - k).toLocaleString('ja-JP') + ' 少ないため、残りは値なしにしました');
    const crs: GridCrs = (x0 >= 122 && x0 <= 154 && y0 >= 20 && y0 <= 46) ? { kind: 'geo', label: '経緯度 (値の大きさから推定)' } : { kind: 'unknown', label: '座標系の記述なし (.prj があればそれを使います)' };
    const meta: [string, string][] = Object.entries(head).map(([a, b]) => [a, String(b)]);
    return { nx, ny, z, aff: { a: dx, b: 0, c: x0, d: 0, e: -dy, f: y0 + dy * ny }, crs, zmin: r.zmin, zmax: r.zmax, valid: r.valid, format: 'ESRI ASCII グリッド', notes, meta };
  },
};

// -------------------------------------------------------------------------------------------------
// X・Y・Z の文字 → 格子。1 行に 1 点 (区切りは空白・カンマ・タブ・セミコロン)。先頭が通し番号の列なら飛ばす
// -------------------------------------------------------------------------------------------------
/** 【追加 0.9151】ファイルの頭 (文字) を部品で見る。mode 0 = looksGridXyz、1 = xyzTwoAxes */
function xyzSniff(head: string, mode: number): boolean {
  return withKernels(k => k.grid_xyz_sniff(placeText(k, head), mode) === 1);
}

// 点の並び (X Y Z の文字) を少しずつ読んで溜め、後で格子にする
// 【変更 0.9151】行を読み (区切りは空白・カンマ・タブ・セミコロン。先頭が通し番号の列なら飛ばす。# の行・読めない行は飛ばす)、点を溜め、
// 格子にするのは部品 (rust/kernels の grid.rs。1 つの XyzGrid に 1 つの部品)。ここは塊を渡し、知らせの文を作るだけ
export class XyzGrid {
  private k: KernelsExports = openKernels();
  why = '';
  private enc = new TextEncoder();
  swap = false;   // X・Y を入れ替える (測量の X 北・Y 東の順のとき)
  constructor() { this.k.grid_xyz_begin(GRID_TEXT_POINTS); }
  get n(): number { return this.k.grid_xyz_count(0); }
  get lines(): number { return this.k.grid_xyz_count(1); }
  get skipped(): number { return this.k.grid_xyz_count(2); }
  /** 文字の塊を足す (途中で切れた行は次の塊とつなぐ) */
  push(chunk: string, last = true) {
    for (let p = 0; p < chunk.length;) {
      let e = Math.min(chunk.length, p + CHUNK_CHARS);
      const c = chunk.charCodeAt(e - 1);
      if (e < chunk.length && c >= 0xD800 && c <= 0xDBFF) e--;   // サロゲートの対の間では切らない
      const cap = (e - p) * 3, ptr = this.k.grid_in(cap) >>> 0;
      const n = this.enc.encodeInto(chunk.slice(p, e), new Uint8Array(this.k.memory.buffer, ptr, cap)).written;
      this.k.grid_xyz_feed(n, 0);
      this.k.grid_xyz_scan(0);
      p = e;
    }
    if (last) this.k.grid_xyz_scan(1);
  }
  /** 【追加 0.9151】バイト (UTF-8) の塊を足す。最初の塊の頭の BOM は除く (TextDecoder と同じ) */
  pushBytes(chunk: Uint8Array, last = true) {
    for (let p = 0; p < chunk.length; p += 8 << 20) {
      const part = chunk.subarray(p, p + (8 << 20));
      const ptr = this.k.grid_in(part.length) >>> 0;   // 受け皿を先にもらう (メモリーが増えると前の buffer は使えなくなる)
      new Uint8Array(this.k.memory.buffer, ptr, part.length).set(part);
      this.k.grid_xyz_feed(part.length, 1);
      this.k.grid_xyz_scan(0);
    }
    if (last) this.k.grid_xyz_scan(1);
  }
  /** 等間隔の格子にする。格子に乗っていなければ null (理由は why) */
  finish(): GridData | null {
    const k = this.k;
    k.grid_xyz_scan(1);
    const n = this.n;
    if (n < 4) { this.why = '点が少なすぎます (' + n + ' 点)'; return null; }
    // 値を小さい順に並べ、隣との差のいちばん多いもの (0 を除く) を升の幅とする (部品の grid_xyz_steps)
    k.grid_xyz_steps(this.swap ? 1 : 0);
    const o = (i: number) => k.grid_out(i);
    const sx = { lo: o(0), hi: o(1), d: o(2) }, sy = { lo: o(3), hi: o(4), d: o(5) };
    if (!(sx.d > 0 && sy.d > 0)) { this.why = '点が一直線に並んでいるため、格子になりません'; return null; }
    const nx = Math.round((sx.hi - sx.lo) / sx.d) + 1, ny = Math.round((sy.hi - sy.lo) / sy.d) + 1;
    if (nx * ny > GRID_CELLS) { this.why = '格子が大きすぎます (' + nx.toLocaleString('ja-JP') + ' 列 × ' + ny.toLocaleString('ja-JP') + ' 行。等間隔に並んでいない点かもしれません)'; return null; }
    if (n < nx * ny * 0.2) { this.why = '格子の升のうち点のあるものが少なすぎます (' + Math.round(n / (nx * ny) * 100) + ' %)。等間隔に並んでいない点かもしれません'; return null; }
    // 点を升に入れる (部品の grid_xyz_fill)。値なしの印 (-9999 と、32 ビットの浮動小数の最小 -3.4×10^38 ほど) は値なし (【追加 0.5561】)
    k.grid_xyz_fill(nx, ny, this.swap ? 1 : 0, sx.lo, sx.d, sy.hi, sy.d);
    const off = o(0), dup = o(1), nod = o(2);
    if (off > n * 0.02) { this.why = '格子の点に乗らない点が ' + Math.round(off / n * 100) + ' % あります。等間隔に並んでいない点かもしれません'; return null; }
    const notes: string[] = [];
    if (off) notes.push('格子の点に乗らない点 ' + off.toLocaleString('ja-JP') + ' 点は使いませんでした');
    if (dup) notes.push('同じ升の点が ' + dup.toLocaleString('ja-JP') + ' 点あり、後の値を使いました');
    if (nod) notes.push('値なしの印 (-9999 など) の点 ' + nod.toLocaleString('ja-JP') + ' 点は値なしにしました');
    if (this.skipped) notes.push('読めない行 ' + this.skipped.toLocaleString('ja-JP') + ' 行は飛ばしました');
    if (this.n >= GRID_TEXT_POINTS) notes.push('点が多いため、先頭の ' + GRID_TEXT_POINTS.toLocaleString('ja-JP') + ' 点だけを読みました');
    const x0 = sx.lo - sx.d / 2, y1 = sy.hi + sy.d / 2;
    const inJp = sx.lo >= 122 && sx.hi <= 154 && sy.lo >= 20 && sy.hi <= 46;
    const crs: GridCrs = inJp ? { kind: 'geo', label: '経緯度 (値の大きさから推定)' } : { kind: 'unknown', label: '座標系の記述なし' };
    const meta: [string, string][] = [['点の数', n.toLocaleString('ja-JP')], ['列 (' + (this.swap ? '2' : '1') + ' 列目を東)', k.grid_xyz_idcol() === 1 ? '先頭の通し番号の列を飛ばしました' : '']];
    const st = takeGrid(k, nx * ny);
    k.grid_z_free();
    return { nx, ny, z: st.z, aff: { a: sx.d, b: 0, c: x0, d: 0, e: -sy.d, f: y1 }, crs, zmin: st.zmin, zmax: st.zmax, valid: st.valid, format: 'X・Y・Z の文字 (格子に並んだ点)', notes, meta: meta.filter(m => m[1]) };
  }
}
