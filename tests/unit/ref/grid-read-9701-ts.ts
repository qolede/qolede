// 【追加 0.9702】0.9701 の TypeScript の JPGIS・ESRI ASCII グリッドの読み (XML の形・見出し・向きのそろえ・見分け) を凍結したもの。0.9701 は 0.9692 (ref/grid-read-ts.ts) と
// 読み方が同じで、違いは格子の大きさの確かめ (checkSize: 列・行の数は整数だけ) だけなので、ref/grid-read-ts.ts にその直しを入れて写した。wasm-kernels-9702.test.ts が比べる。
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
// =================================================================================================
import { numberAt } from '../../../src/common/num-text';   // 【追加 0.986】
import { FormatError } from '../../../src/common/errors';
import { GRID_CELLS, GRID_TEXT_POINTS } from '../../../src/common/limits';
import type { Affine } from '../../../src/app/formats/geo/geo-overlay';
import { planeOfSrs } from '../../../src/app/formats/geo/geo-map';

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

const NODATA_JPGIS = -9999;
const XYZ_NODATA = -9999;   // 【追加 0.5561】X・Y・Z の格子の値なしの印 (ESRI ASCII グリッドの既定と同じ)
const isNumTok = (s: string) => /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(s);

/** 値の範囲と数を数える。【修正 0.5561】32 ビットに収まらず無限大になった値 (1e39 など) は値なしにする。0.5551 までは値と数え、
 *  高さの範囲が無限大になって段彩が一色・3D の面が描けなかった */
function stats(z: Float32Array): { zmin: number; zmax: number; valid: number } {
  let lo = Infinity, hi = -Infinity, n = 0;
  for (let i = 0; i < z.length; i++) {
    const v = z[i];
    if (v === Infinity || v === -Infinity) { z[i] = NaN; continue; }
    if (v === v) { n++; if (v < lo) lo = v; if (v > hi) hi = v; }
  }
  return n ? { zmin: lo, zmax: hi, valid: n } : { zmin: NaN, zmax: NaN, valid: 0 };
}
function checkSize(nx: number, ny: number) {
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
  /** X・Y・Z の並びが等間隔の格子に乗っているか (頭の 300 行で、隣の点との差が片方の軸だけ・いつも同じ幅か) */
  looksGridXyz(head: string): boolean {
    const lines = head.split(/\r?\n/).slice(0, 301);
    lines.pop();   // 途中で切れた最後の行
    const pts: number[][] = [];
    for (const l of lines) { const p = xyzOfLine(l, null); if (p) pts.push(p); }
    if (pts.length < 8) return false;
    let same = 0, n = 0;
    const steps = new Map<string, number>();
    for (let i = 1; i < pts.length; i++) {
      const dx = pts[i][0] - pts[i - 1][0], dy = pts[i][1] - pts[i - 1][1];
      n++;
      const ax = Math.abs(dx) < 1e-9, ay = Math.abs(dy) < 1e-9;
      if (ax === ay) continue;   // 両方動いた (行の変わり目) か、同じ点
      const k = (ax ? 'y' : 'x') + Math.abs(ax ? dy : dx).toPrecision(6);
      steps.set(k, (steps.get(k) || 0) + 1);
      same++;
    }
    const top = Math.max(0, ...steps.values());
    return n > 0 && same >= n * 0.8 && top >= same * 0.8;
  },

  /** 【追加 0.964】頭の点が X・Y の両方の向きに並んでいるか (格子の 2 行目まで見えているか)。片方の向きだけなら、時刻・番号と値の
   *  表 (0,1,3.00 / 10,1,3.01 …) と見分けられないので、段彩から始めない (0.963 のレビュー G-11) */
  xyzTwoAxes(head: string): boolean {
    const xs = new Set<number>(), ys = new Set<number>();
    for (const l of head.split(/\r?\n/).slice(0, 300)) {
      const p = xyzOfLine(l, null);
      if (p) { xs.add(p[0]); ys.add(p[1]); }
      if (xs.size > 1 && ys.size > 1) return true;
    }
    return false;
  },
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
    const z = new Float32Array(nCell).fill(NaN);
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
    const kinds = new Map<string, number>();
    let k = 0, extra = 0;
    // 並べ方の何番目 k → 格子 (i, j)。始まりの升 (startPoint) は並べ方の始まりから数える (基盤地図情報の数値標高モデルの決まり: "13 0" は最初の行の 14 升目)
    const startK = inner1 === 'x' ? start[1] * n1 + start[0] : start[0] * n1 + start[1];
    const put = (val: number) => {
      const kk = startK + k++;
      if (kk >= nCell) { extra++; return; }
      const q1 = kk % n1, q2 = (kk - q1) / n1;
      const a1 = s1 === '+' ? q1 : n1 - 1 - q1, a2 = s2 === '+' ? q2 : n2 - 1 - q2;
      const i = inner1 === 'x' ? a1 : a2, j = inner1 === 'x' ? a2 : a1;
      z[j * nx + i] = val;
    };
    const body = blk.body;
    // 大きな値の並びでも配列を作り過ぎないよう、区切りを順に探す
    const len = body.length;
    let p = 0;
    const isSep = ts ? (c: string) => ts.includes(c) || c <= ' ' : (c: string) => c <= ' ';
    while (p < len) {
      while (p < len && isSep(body[p])) p++;
      if (p >= len) break;
      let q = p;
      while (q < len && !isSep(body[q])) q++;
      const tup = body.slice(p, q);
      p = q;
      const c = tup.lastIndexOf(cs);
      const label = c >= 0 ? tup.slice(0, tup.indexOf(cs)) : '';
      let v = Number(c >= 0 ? tup.slice(c + cs.length) : tup);
      if (label) kinds.set(label, (kinds.get(label) || 0) + 1);
      if (!Number.isFinite(v) || v <= NODATA_JPGIS || /データなし|nodata|missing/i.test(label)) v = NaN;
      put(v);
    }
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
    const g: GridData = { nx, ny, z, aff, crs, ...stats(z), format: rectified ? 'JPGIS (GML) の格子 (RectifiedGridCoverage)' : 'JPGIS (GML) の格子 (GridCoverage)', notes, meta };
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
    const z = new Float32Array(nx * ny).fill(NaN);
    let k = 0;
    const len = text.length;
    while (p < len && k < z.length) {
      let c = text.charCodeAt(p);
      while (p < len && (c <= 32 || c === 44)) c = text.charCodeAt(++p);
      if (p >= len) break;
      let q = p;
      while (q < len && (c = text.charCodeAt(q)) > 32 && c !== 44) q++;
      const v = numberAt(text, p, q);   // 【変更 0.986】部分文字列を作らずに読む (値は Number(text.slice(p, q)) と同じ。common/num-text)
      z[k++] = Number.isFinite(v) && Math.fround(v) !== nod ? v : NaN;
      p = q;
    }
    const notes: string[] = [];
    if (k < z.length) notes.push('値の数が升の数より ' + (z.length - k).toLocaleString('ja-JP') + ' 少ないため、残りは値なしにしました');
    const crs: GridCrs = (x0 >= 122 && x0 <= 154 && y0 >= 20 && y0 <= 46) ? { kind: 'geo', label: '経緯度 (値の大きさから推定)' } : { kind: 'unknown', label: '座標系の記述なし (.prj があればそれを使います)' };
    const meta: [string, string][] = Object.entries(head).map(([a, b]) => [a, String(b)]);
    return { nx, ny, z, aff: { a: dx, b: 0, c: x0, d: 0, e: -dy, f: y0 + dy * ny }, crs, ...stats(z), format: 'ESRI ASCII グリッド', notes, meta };
  },
};

// -------------------------------------------------------------------------------------------------
// X・Y・Z の文字 → 格子。1 行に 1 点 (区切りは空白・カンマ・タブ・セミコロン)。先頭が通し番号の列なら飛ばす
// -------------------------------------------------------------------------------------------------
/** 行から [x, y, z]。idCol: 先頭の列を飛ばすか (null は数で決める: 数が 4 つ以上あり 1 つ目が整数なら飛ばす) */
function xyzOfLine(line: string, idCol: boolean | null): number[] | null {
  const t = line.trim();
  if (!t || t[0] === '#') return null;
  const tok = t.split(/[\s,;]+/);
  const n: number[] = [];
  let lead = 0;
  for (const s of tok) { if (isNumTok(s)) n.push(Number(s)); else if (!n.length) lead++; else break; }
  if (n.length < 3) return null;
  const skip = idCol === null ? (n.length === 4 && lead === 0 && /^\d+$/.test(tok[0]) && tok.slice(1, 4).some(x => x.includes('.'))) : idCol;
  return skip && n.length >= 4 ? [n[1], n[2], n[3]] : [n[0], n[1], n[2]];
}

/** 【追加 0.3811】s の [a, b) が isNumTok と同じ形の数か (正規表現を使わずに見る) */
function numTokAt(s: string, a: number, b: number): boolean {
  let i = a, c = s.charCodeAt(i);
  if (c === 43 || c === 45) i++;
  let d1 = 0, d2 = 0;
  while (i < b && (c = s.charCodeAt(i)) >= 48 && c <= 57) { i++; d1++; }
  if (i < b && s.charCodeAt(i) === 46) { i++; while (i < b && (c = s.charCodeAt(i)) >= 48 && c <= 57) { i++; d2++; } }
  if (d1 === 0 && d2 === 0) return false;
  if (i < b && ((c = s.charCodeAt(i)) === 101 || c === 69)) {
    i++;
    if (i < b && ((c = s.charCodeAt(i)) === 43 || c === 45)) i++;
    let d3 = 0;
    while (i < b && (c = s.charCodeAt(i)) >= 48 && c <= 57) { i++; d3++; }
    if (d3 === 0) return false;
  }
  return i === b;
}
/** 【追加 0.3811】xyzOfLine (idCol が決まっているとき) の速い道。行が数字・符号・小数点・e・区切り (空白・タブ・CR・カンマ・セミコロン) だけなら、
 *  split と正規表現をせずに読み、out に x・y・z を入れて 1 を返す。点にならない行は 0。それ以外の文字 (# など) があれば -1 (今までの読み方に回す)。
 *  値・取る列は xyzOfLine と同じ (55 回目のレビュー、速さ。100 万点の文字の格子で 0.76 → 0.48 秒) */
function xyzFast(l: string, skip: boolean, out: Float64Array): number {
  const n = l.length;
  let cnt = 0, i = 0, v0 = 0, v1 = 0, v2 = 0, v3 = 0;
  // 4 つ目の数までの文字だけを見る (その後ろは値に関わらない)
  while (i < n && cnt < 4) {
    let c = l.charCodeAt(i);
    while (c === 32 || c === 44 || c === 9 || c === 13 || c === 59) { if (++i >= n) break; c = l.charCodeAt(i); }
    if (i >= n) break;
    const a = i;
    for (; i < n; i++) {
      c = l.charCodeAt(i);
      if (c === 32 || c === 44 || c === 9 || c === 13 || c === 59) break;
      if (!((c >= 48 && c <= 57) || c === 46 || c === 45 || c === 43 || c === 101 || c === 69)) return -1;
    }
    if (numTokAt(l, a, i)) {
      const x = numberAt(l, a, i);
      if (cnt === 0) v0 = x; else if (cnt === 1) v1 = x; else if (cnt === 2) v2 = x; else v3 = x;
      cnt++;
    } else if (cnt) break;
  }
  if (cnt < 3) {
    // 点にならない行。後ろに読めない文字 (# の見出しなど) があれば今までの読み方に任せる
    for (; i < n; i++) { const c = l.charCodeAt(i); if (!((c >= 48 && c <= 57) || c === 32 || c === 44 || c === 46 || c === 45 || c === 43 || c === 9 || c === 13 || c === 59 || c === 101 || c === 69)) return -1; }
    return 0;
  }
  if (skip && cnt >= 4) { out[0] = v1; out[1] = v2; out[2] = v3; } else { out[0] = v0; out[1] = v1; out[2] = v2; }
  return 1;
}

// 点の並び (X Y Z の文字) を少しずつ読んで溜め、後で格子にする
export class XyzGrid {
  private xs: Float64Array = new Float64Array(1 << 16);
  private ys: Float64Array = new Float64Array(1 << 16);
  private zs: Float32Array = new Float32Array(1 << 16);
  n = 0;
  lines = 0;
  skipped = 0;
  why = '';
  private rest = '';
  private idCol: boolean | null = null;
  private tmp = new Float64Array(3);
  swap = false;   // X・Y を入れ替える (測量の X 北・Y 東の順のとき)
  /** 文字の塊を足す (途中で切れた行は次の塊とつなぐ) */
  push(chunk: string, last = true) {
    const s = this.rest + chunk;
    let p = 0;
    for (;;) {
      const e = s.indexOf('\n', p);
      if (e < 0) break;
      this.line(s.slice(p, e));
      p = e + 1;
    }
    this.rest = s.slice(p);
    if (last && this.rest) { this.line(this.rest); this.rest = ''; }
  }
  // 1 行を読んで点を足す。最初の行で、先頭が通し番号の列かを決める
  private line(l: string) {
    this.lines++;
    if (this.idCol === null) {
      // 先頭が小数点の無い整数で、残り 3 つのどれかに小数点があれば、先頭は通し番号の列
      const t = l.trim().split(/[\s,;]+/).filter(isNumTok);
      if (t.length >= 4) this.idCol = t.length === 4 && /^\d+$/.test(t[0]) && t.slice(1).some(x => x.includes('.'));
      else if (t.length === 3) this.idCol = false;
    }
    const skip = this.idCol === null ? false : this.idCol;
    const T = this.tmp, r = xyzFast(l, skip, T);   // 【変更 0.3811】速い道で読めない行だけ xyzOfLine
    const p = r === 1 ? T : r === 0 ? null : xyzOfLine(l, skip);
    if (!p) { if (l.trim()) this.skipped++; return; }
    if (this.n >= GRID_TEXT_POINTS) { this.skipped++; return; }
    if (this.n === this.xs.length) {
      const m = Math.min(GRID_TEXT_POINTS, this.n * 2);
      const gx = new Float64Array(m); gx.set(this.xs); this.xs = gx;
      const gy = new Float64Array(m); gy.set(this.ys); this.ys = gy;
      const gz = new Float32Array(m); gz.set(this.zs); this.zs = gz;
    }
    this.xs[this.n] = p[0]; this.ys[this.n] = p[1]; this.zs[this.n] = p[2];
    this.n++;
  }
  /** 等間隔の格子にする。格子に乗っていなければ null (理由は why) */
  finish(): GridData | null {
    if (this.rest) { this.line(this.rest); this.rest = ''; }
    const n = this.n;
    if (n < 4) { this.why = '点が少なすぎます (' + n + ' 点)'; return null; }
    const X = this.swap ? this.ys : this.xs, Y = this.swap ? this.xs : this.ys;
    const step = (a: Float64Array) => {
      // 値を小さい順に並べ、隣との差のいちばん多いもの (0 を除く) を升の幅とする
      const u = Float64Array.from(a.subarray(0, n)).sort();
      const cnt = new Map<number, number>();
      for (let i = 1; i < n; i++) { const d = u[i] - u[i - 1]; if (d > 1e-9) { const r = Number(d.toPrecision(6)); cnt.set(r, (cnt.get(r) || 0) + 1); } }
      let best = 0, bc = 0;
      for (const [d, c] of cnt) if (c > bc || (c === bc && d < best)) { best = d; bc = c; }
      return { lo: u[0], hi: u[n - 1], d: best };
    };
    const sx = step(X), sy = step(Y);
    if (!(sx.d > 0 && sy.d > 0)) { this.why = '点が一直線に並んでいるため、格子になりません'; return null; }
    const nx = Math.round((sx.hi - sx.lo) / sx.d) + 1, ny = Math.round((sy.hi - sy.lo) / sy.d) + 1;
    if (nx * ny > GRID_CELLS) { this.why = '格子が大きすぎます (' + nx.toLocaleString('ja-JP') + ' 列 × ' + ny.toLocaleString('ja-JP') + ' 行。等間隔に並んでいない点かもしれません)'; return null; }
    if (n < nx * ny * 0.2) { this.why = '格子の升のうち点のあるものが少なすぎます (' + Math.round(n / (nx * ny) * 100) + ' %)。等間隔に並んでいない点かもしれません'; return null; }
    const z = new Float32Array(nx * ny).fill(NaN);
    let off = 0, dup = 0, nod = 0;
    for (let k = 0; k < n; k++) {
      const fi = (X[k] - sx.lo) / sx.d, fj = (sy.hi - Y[k]) / sy.d;
      const i = Math.round(fi), j = Math.round(fj);
      if (Math.abs(fi - i) > 0.05 || Math.abs(fj - j) > 0.05) { off++; continue; }
      const at = j * nx + i;
      if (z[at] === z[at]) dup++;
      // 【追加 0.5561】値なしの印 (-9999 と、32 ビットの浮動小数の最小 -3.4×10^38 ほど) は値なしにする。GDAL などで書き出した
      // X・Y・Z の格子は値なしの升もこの値で並ぶ。0.5551 までは高さと読み、高さの範囲が -9999 m からになって段彩が潰れた
      const v = this.zs[k];
      if (v === XYZ_NODATA || v < -1e38) { nod++; z[at] = NaN; continue; }
      z[at] = v;
    }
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
    const meta: [string, string][] = [['点の数', n.toLocaleString('ja-JP')], ['列 (' + (this.swap ? '2' : '1') + ' 列目を東)', this.idCol ? '先頭の通し番号の列を飛ばしました' : '']];
    return { nx, ny, z, aff: { a: sx.d, b: 0, c: x0, d: 0, e: -sy.d, f: y1 }, crs, ...stats(z), format: 'X・Y・Z の文字 (格子に並んだ点)', notes, meta: meta.filter(m => m[1]) };
  }
}
