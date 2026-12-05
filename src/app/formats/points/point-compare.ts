// =================================================================================================
// 【追加 0.1074】点群と面・点群どうしを比べる計算 (作者の依頼「CloudCompare のような機能を」の 4 本目・5 本目)
//   ・TinIndex: 三角形の面 (LandXML の TIN) を平面の升に分けて持ち、(x, y) の真下 (真上) の面の高さを引く
//   ・surfaceDiff: 点ごとに「点の高さ − 面の高さ」(出来形 − 設計)。面の外の点は NaN
//   ・detectFlip: 点群の x・y と面の東・北の向きが合うか (測量の X=北・Y=東 の点群か) を、重なる点の数で決める
//   ・diffStats: 差の数・平均・標準偏差・最大・最小・規格値の内の割合、升 (1 m など) ごとの平均での集計、ヒストグラム
// 点群の点は「原点からの差」(PointSet.pos) で、org を足すと座標。画面の部品は読まない。
// =================================================================================================

import { POINT_TIN_INDEX_CELLS } from '../../../common/limits';

/** 面の外・比べられない点の差 (シェーダにも渡す。NaN を避けるための大きな数) */
export const NO_DIFF = 3e38;
/** 比べられない点か (Float32 に入れると 3e38 は少し変わるので、シェーダと同じく 1e37 より大きいかで見る) */
export const isNoDiff = (d: number) => d > 1e37;

/** 三角形の面を平面の升に分けて持つ (升ごとに、升に掛かる三角形の番号) */
export class TinIndex {
  x0: number; y0: number; cell: number; nx: number; ny: number;
  start: Uint32Array; items: Uint32Array;
  /** pts は (x, y, z) の 3 つ組、tri は三角形の点の番号の 3 つ組。x・y はこの面の座標 (呼ぶ側で東・北を入れ替えてよい) */
  constructor(public pts: Float64Array, public tri: Uint32Array, maxCells = POINT_TIN_INDEX_CELLS) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const nt = tri.length / 3;
    for (let k = 0; k < tri.length; k++) {
      const i = tri[k], x = pts[i * 3], y = pts[i * 3 + 1];
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    if (!(x1 >= x0)) { x0 = y0 = 0; x1 = y1 = 1; }
    const w = Math.max(x1 - x0, 1e-9), h = Math.max(y1 - y0, 1e-9);
    // 升の数は三角形の数ほど (多すぎないように上限)
    const cells = Math.max(1, Math.min(maxCells, nt));
    const cell = Math.max(Math.sqrt(w * h / cells), 1e-6);
    this.x0 = x0; this.y0 = y0; this.cell = cell;
    this.nx = Math.max(1, Math.ceil(w / cell)); this.ny = Math.max(1, Math.ceil(h / cell));
    const NC = this.nx * this.ny, cnt = new Uint32Array(NC + 1);
    const each = (fn: (c: number, t: number) => void) => {
      for (let t = 0; t < nt; t++) {
        const a = tri[t * 3], b = tri[t * 3 + 1], c = tri[t * 3 + 2];
        const xa = pts[a * 3], ya = pts[a * 3 + 1], xb = pts[b * 3], yb = pts[b * 3 + 1], xc = pts[c * 3], yc = pts[c * 3 + 1];
        const i0 = this.cx(Math.min(xa, xb, xc)), i1 = this.cx(Math.max(xa, xb, xc));
        const j0 = this.cy(Math.min(ya, yb, yc)), j1 = this.cy(Math.max(ya, yb, yc));
        for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) fn(j * this.nx + i, t);
      }
    };
    each(c => { cnt[c + 1]++; });
    for (let c = 0; c < NC; c++) cnt[c + 1] += cnt[c];
    this.start = cnt;
    this.items = new Uint32Array(cnt[NC]);
    const fill = cnt.slice(0, NC);
    each((c, t) => { this.items[fill[c]++] = t; });
  }
  private cx(x: number) { return Math.max(0, Math.min(this.nx - 1, Math.floor((x - this.x0) / this.cell))); }
  private cy(y: number) { return Math.max(0, Math.min(this.ny - 1, Math.floor((y - this.y0) / this.cell))); }
  /** (x, y) の面の高さ。面の外 (どの三角形にも入らない・高さの無い点の三角形) は NaN */
  zAt(x: number, y: number): number {
    const fi = (x - this.x0) / this.cell, fj = (y - this.y0) / this.cell;
    if (fi < 0 || fj < 0 || fi > this.nx || fj > this.ny) return NaN;
    const c = Math.min(this.ny - 1, Math.floor(fj)) * this.nx + Math.min(this.nx - 1, Math.floor(fi));
    const p = this.pts, tr = this.tri;
    for (let k = this.start[c]; k < this.start[c + 1]; k++) {
      const t = this.items[k], a = tr[t * 3] * 3, b = tr[t * 3 + 1] * 3, d = tr[t * 3 + 2] * 3;
      const x1 = p[a], y1 = p[a + 1], x2 = p[b], y2 = p[b + 1], x3 = p[d], y3 = p[d + 1];
      const det = (y2 - y3) * (x1 - x3) + (x3 - x2) * (y1 - y3);
      if (det === 0) continue;
      const l1 = ((y2 - y3) * (x - x3) + (x3 - x2) * (y - y3)) / det;
      const l2 = ((y3 - y1) * (x - x3) + (x1 - x3) * (y - y3)) / det;
      const l3 = 1 - l1 - l2;
      const e = -1e-9;
      if (l1 >= e && l2 >= e && l3 >= e) return l1 * p[a + 2] + l2 * p[b + 2] + l3 * p[d + 2];
    }
    return NaN;
  }
}

/**
 * 点群の x・y が、面の (東, 北) と同じ向きか、入れ替わっている (測量の X=北・Y=東) かを、点の一部が面に入る数で決める。
 * hits は面に入った点の数 (どちらも 0 なら重ならない)
 */
export function detectFlip(pos: Float32Array, n: number, org: number[], idx: TinIndex, sample = 4000): { flip: boolean; hits: number; tried: number } {
  const step = Math.max(1, Math.floor(n / sample));
  let a = 0, b = 0, tried = 0;
  for (let i = 0; i < n; i += step) {
    const x = pos[i * 3] + org[0], y = pos[i * 3 + 1] + org[1];
    tried++;
    if (isFinite(idx.zAt(x, y))) a++;
    if (isFinite(idx.zAt(y, x))) b++;
  }
  return b > a ? { flip: true, hits: b, tried } : { flip: false, hits: a, tried };
}

/** 点ごとの「点の高さ − 面の高さ」。面の外は NO_DIFF。flip なら点の x を北、y を東として面を引く */
export function surfaceDiff(pos: Float32Array, n: number, org: number[], idx: TinIndex, flip: boolean, alive?: () => boolean): Float32Array | null {
  const out = new Float32Array(n);
  for (let i = 0; i < n; i += 1 << 20) {
    if (alive && i && !alive()) return null;
    surfaceDiffRange(pos, org, idx, flip, out, i, Math.min(n, i + (1 << 20)));
  }
  return out;
}
/** surfaceDiff の i0 〜 i1 − 1 の点だけ (少しずつ計算して画面を止めないため) */
export function surfaceDiffRange(pos: Float32Array, org: number[], idx: TinIndex, flip: boolean, out: Float32Array, i0: number, i1: number) {
  for (let i = i0; i < i1; i++) {
    const x = pos[i * 3] + org[0], y = pos[i * 3 + 1] + org[1];
    const z = flip ? idx.zAt(y, x) : idx.zAt(x, y);
    out[i] = isFinite(z) ? pos[i * 3 + 2] + org[2] - z : NO_DIFF;
  }
}
/**
 * 面の三角形を点群と同じ「原点からの差」の座標にする (描くため)。flip なら (北, 東) を点群の (x, y) に。
 * 高さの無い点を使う三角形は除く。返り値は点 (x, y, z) と三角形の番号
 */
export function surfaceMesh(pts: Float64Array, tri: Uint32Array, org: number[], flip: boolean): { v: Float32Array; i: Uint32Array } {
  const n = pts.length / 3, v = new Float32Array(n * 3);
  for (let k = 0; k < n; k++) {
    const e = pts[k * 3], no = pts[k * 3 + 1];
    v[k * 3] = (flip ? no : e) - org[0]; v[k * 3 + 1] = (flip ? e : no) - org[1]; v[k * 3 + 2] = pts[k * 3 + 2] - org[2];
  }
  let m = 0;
  const ix = new Uint32Array(tri.length);
  for (let t = 0; t + 2 < tri.length; t += 3) {
    const a = tri[t], b = tri[t + 1], c = tri[t + 2];
    if (a >= n || b >= n || c >= n || !isFinite(v[a * 3 + 2]) || !isFinite(v[b * 3 + 2]) || !isFinite(v[c * 3 + 2])) continue;
    ix[m++] = a; ix[m++] = b; ix[m++] = c;
  }
  return { v, i: ix.slice(0, m) };
}
/** 差の集計を CSV に (項目, 値)。単位は m など */
export function diffStatsCsv(st: DiffStats, unit: string, title: string): string {
  const f = (v: number) => isFinite(v) ? String(Math.round(v * 10000) / 10000) : '';
  const rows: [string, string][] = [
    ['比べた相手', title], ['規格値 (±)', f(st.tol) + ' ' + unit], ['比べた点', String(st.n)], ['面の外の点', String(st.outside)],
    ['平均', f(st.mean)], ['標準偏差', f(st.sd)], ['最小', f(st.min)], ['最大', f(st.max)],
    ['規格値の内の点', String(st.within)], ['規格値の内の割合 (%)', st.n ? f(st.within / st.n * 100) : '']
  ];
  if (st.cells) rows.push(['升の大きさ', f(st.cells.size) + ' ' + unit], ['升の数', String(st.cells.n)], ['升の平均の平均', f(st.cells.mean)], ['升の平均の最小', f(st.cells.min)], ['升の平均の最大', f(st.cells.max)], ['規格値の内の升', String(st.cells.within)], ['規格値の内の升の割合 (%)', st.cells.n ? f(st.cells.within / st.cells.n * 100) : '']);
  rows.push(['', ''], ['差の区間の下 (' + unit + ')', '点の数']);
  const B = st.hist.bins.length, w = (st.hist.hi - st.hist.lo) / B;
  for (let k = 0; k < B; k++) rows.push([f(st.hist.lo + k * w), String(st.hist.bins[k])]);
  const q = (x: string) => /[",\n]/.test(x) ? '"' + x.replace(/"/g, '""') + '"' : x;
  return '項目,値\r\n' + rows.map(r => q(r[0]) + ',' + q(r[1])).join('\r\n') + '\r\n';
}

export interface DiffStats {
  n: number;             // 比べた点 (面の上)
  outside: number;       // 面の外の点
  mean: number; sd: number; min: number; max: number;
  within: number;        // |差| ≦ 規格値の点の数
  tol: number;
  cells: { size: number; n: number; within: number; mean: number; max: number; min: number } | null;   // 升ごとの平均での集計
  hist: { lo: number; hi: number; bins: Uint32Array };   // −2 × 規格値 〜 +2 × 規格値 を 40 に分けた数 (外は端に)
}

/**
 * 差の集計。tol は規格値 (± の幅)。cell > 0 なら、平面の cell × cell の升ごとに差を平均し、その平均で数える
 * (flip は升を切るときの向き。どちらでも升の数は同じ)
 */
export function diffStats(diff: Float32Array, n: number, tol: number, cell = 0, pos?: Float32Array, shown?: ((i: number) => boolean) | null): DiffStats {
  let cnt = 0, out = 0, s = 0, s2 = 0, mn = Infinity, mx = -Infinity, win = 0;
  const B = 40, hb = new Uint32Array(B), lo = -2 * tol, hi = 2 * tol;
  for (let i = 0; i < n; i++) {
    if (shown && !shown(i)) continue;
    const d = diff[i];
    if (isNoDiff(d)) { out++; continue; }
    cnt++; s += d; s2 += d * d;
    if (d < mn) mn = d; if (d > mx) mx = d;
    if (Math.abs(d) <= tol) win++;
    let b = Math.floor((d - lo) / (hi - lo) * B);
    if (b < 0) b = 0; else if (b >= B) b = B - 1;
    hb[b]++;
  }
  const mean = cnt ? s / cnt : NaN;
  const sd = cnt ? Math.sqrt(Math.max(0, s2 / cnt - mean * mean)) : NaN;
  let cells: DiffStats['cells'] = null;
  if (cell > 0 && pos && cnt) {
    const sum = new Map<number, [number, number]>();
    for (let i = 0; i < n; i++) {
      if (shown && !shown(i)) continue;
      const d = diff[i];
      if (isNoDiff(d)) continue;
      const key = Math.floor(pos[i * 3] / cell) * 4194304 + Math.floor(pos[i * 3 + 1] / cell);
      const v = sum.get(key);
      if (v) { v[0] += d; v[1]++; } else sum.set(key, [d, 1]);
    }
    let cw = 0, cs = 0, cmx = -Infinity, cmn = Infinity;
    for (const [d, c] of sum.values()) { const m = d / c; cs += m; if (Math.abs(m) <= tol) cw++; if (m > cmx) cmx = m; if (m < cmn) cmn = m; }
    cells = { size: cell, n: sum.size, within: cw, mean: sum.size ? cs / sum.size : NaN, max: cmx, min: cmn };
  }
  return { n: cnt, outside: out, mean, sd, min: cnt ? mn : NaN, max: cnt ? mx : NaN, within: win, tol, cells, hist: { lo, hi, bins: hb } };
}

/** 差の色 (−規格値 → 青、0 → 緑、+規格値 → 赤。規格値の外は、下が紺・上が赤紫)。シェーダの dcol と同じ */
export function diffRgb(d: number, tol: number): [number, number, number] {
  if (isNoDiff(d)) return [115, 115, 115];
  if (d > tol) return [217, 26, 153];
  if (d < -tol) return [26, 26, 115];
  const t = (d / tol + 1) / 2, RAMP = [[0.17, 0.25, 0.75], [0.10, 0.70, 0.75], [0.45, 0.85, 0.30], [0.98, 0.85, 0.20], [0.90, 0.20, 0.15]];
  const x = Math.max(0, Math.min(1, t)) * 4, i = Math.min(3, Math.floor(x)), f = x - i, a = RAMP[i], b = RAMP[i + 1];
  return [Math.round((a[0] + (b[0] - a[0]) * f) * 255), Math.round((a[1] + (b[1] - a[1]) * f) * 255), Math.round((a[2] + (b[2] - a[2]) * f) * 255)];
}
