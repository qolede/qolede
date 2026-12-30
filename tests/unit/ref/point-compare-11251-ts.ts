// 【追加 0.11251】0.12301 までの point-compare.ts の TinIndex の升分け・surfaceMesh・diffStats・cellOrder を凍結したもの
// (rust/kernels/src/points/cmp.rs の tin_build・surface_mesh・diff_stats・cell_order と wasm-kernels-11251 が比べる)。
import { POINT_HEIGHT_GRID_CELLS, POINT_TIN_INDEX_CELLS } from '../../../src/common/limits';

export const NO_DIFF = 3e38;
export const isNoDiff = (d: number) => d > 1e37;

export class RefTin {
  x0: number; y0: number; cell: number; nx: number; ny: number;
  start: Uint32Array; items: Uint32Array;
  /** pts は (x, y, z) の 3 つ組、tri は三角形の点の番号の 3 つ組。x・y はこの面の座標 (呼ぶ側で東・北を入れ替えてよい) */
  pts: Float64Array;
  tri: Uint32Array;   // 【変更 0.3751】constructor の引数のプロパティをやめた (erasableSyntaxOnly、K6)
  constructor(pts: Float64Array, tri: Uint32Array, maxCells = POINT_TIN_INDEX_CELLS) { this.pts = pts; this.tri = tri;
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
    if (a >= n || b >= n || c >= n || !Number.isFinite(v[a * 3 + 2]) || !Number.isFinite(v[b * 3 + 2]) || !Number.isFinite(v[c * 3 + 2])) continue;
    ix[m++] = a; ix[m++] = b; ix[m++] = c;
  }
  return { v, i: ix.slice(0, m) };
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
      // 【変更 0.1714】升の X の番号に掛ける数を 2^22 → 2^26 に。Y の番号が ±2^21 (0.1 m の升で約 210 km) を超えると隣の列の升と鍵が重なった
      // (12 回目のレビューの X4。27 回目のレビューの見直しで採用、R7)。2^26 なら ±3,300 km まで重ならず、鍵は 2^53 の内に収まる
      const key = Math.floor(pos[i * 3] / cell) * 67108864 + Math.floor(pos[i * 3 + 1] / cell);
      const v = sum.get(key);
      if (v) { v[0] += d; v[1]++; } else sum.set(key, [d, 1]);
    }
    let cw = 0, cs = 0, cmx = -Infinity, cmn = Infinity;
    for (const [d, c] of sum.values()) { const m = d / c; cs += m; if (Math.abs(m) <= tol) cw++; if (m > cmx) cmx = m; if (m < cmn) cmn = m; }
    cells = { size: cell, n: sum.size, within: cw, mean: sum.size ? cs / sum.size : NaN, max: cmx, min: cmn };
  }
  return { n: cnt, outside: out, mean, sd, min: cnt ? mn : NaN, max: cnt ? mx : NaN, within: win, tol, cells, hist: { lo, hi, bins: hb } };
}


export function cellOrder(pos: Float32Array, n: number, cell: number, swap = false, maxCells = POINT_HEIGHT_GRID_CELLS): Uint32Array {
  const ord = new Uint32Array(n);
  const ax = swap ? 1 : 0, ay = swap ? 0 : 1;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < n; i++) {
    const x = pos[i * 3 + ax], y = pos[i * 3 + ay];
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  if (!(x1 >= x0 && y1 >= y0) || !(cell > 0) || !Number.isFinite(x1 - x0) || !Number.isFinite(y1 - y0)) { for (let i = 0; i < n; i++) ord[i] = i; return ord; }
  let c = cell, nx = 0, ny = 0;
  for (;;) {
    nx = Math.floor((x1 - x0) / c) + 1; ny = Math.floor((y1 - y0) / c) + 1;
    if (nx * ny <= maxCells) break;
    c *= 2;
  }
  const cnt = new Uint32Array(nx * ny + 1), at = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    const x = pos[i * 3 + ax], y = pos[i * 3 + ay];
    // 有限でない座標の点は最初の升に (どこで計算しても結果は同じ)
    const gi = Math.floor((x - x0) / c), gj = Math.floor((y - y0) / c);
    const k = gi >= 0 && gi < nx && gj >= 0 && gj < ny ? gj * nx + gi : 0;
    at[i] = k; cnt[k + 1]++;
  }
  for (let k = 0; k < nx * ny; k++) cnt[k + 1] += cnt[k];
  for (let i = 0; i < n; i++) ord[cnt[at[i]]++] = i;
  return ord;
}

