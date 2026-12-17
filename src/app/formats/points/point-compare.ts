// =================================================================================================
// 【追加 0.1074】点群と面・点群どうしを比べる計算 (作者の依頼「CloudCompare のような機能を」の 4 本目・5 本目)
//   ・TinIndex: 三角形の面 (LandXML の TIN) を平面の升に分けて持ち、(x, y) の真下 (真上) の面の高さを引く
//   ・surfaceDiff: 点ごとに「点の高さ − 面の高さ」(出来形 − 設計)。面の外の点は NaN
//   ・detectFlip: 点群の x・y と面の東・北の向きが合うか (測量の X=北・Y=東 の点群か) を、重なる点の数で決める
//   ・diffStats: 差の数・平均・標準偏差・最大・最小・規格値の内の割合、升 (1 m など) ごとの平均での集計、ヒストグラム
//   ・【追加 0.1075】HeightGrid: 点群を平面の升に分けた高さの平均 (点群どうしの差・土量に使う)
//   ・【追加 0.1075】cloudDiffRange: 点ごとに「点の高さ − 相手の点群の升の高さ」(高さの差、2.5D)
//   ・【追加 0.1075】volumeBetween: 升ごとに点の差を平均し、盛土・切土の量
// 点群の点は「原点からの差」(PointSet.pos) で、org を足すと座標。画面の部品は読まない。
// 【変更 0.1596】C2C (NearIndex.nearest・c2cRange) と面との差 (surfaceDiffRange) の計算は rust/kernels (WebAssembly)。索引ごとに部品を
//   起こして索引を写し、比べる点は組ごとに写す (500 万点どうしの C2C で 1.5 → 0.93 秒)。部品は索引と一緒に捨てる。
// =================================================================================================

import { POINT_HEIGHT_GRID_CELLS, POINT_TIN_INDEX_CELLS } from '../../../common/limits';
import { csvGuard } from '../../../common/csv';   // 【追加 0.1281】
import { openKernels } from '../../../common/kernels';   // 【追加 0.1596】
import type { KernelsExports } from '../../../common/kernels';

/**
 * 【追加 0.1596】索引の並びを、索引ごとに起こした計算の芯 (rust/kernels) のメモリーに写す。部品は索引と一緒に捨てる
 * (JS のごみ集めでメモリーも放される)。返すのは置いた場所
 */
function upload(k: KernelsExports, a: ArrayBufferView): number {
  const b = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
  const p = k.alloc8(b.length) >>> 0;
  new Uint8Array(k.memory.buffer, p, b.length).set(b);
  return p;
}
/**
 * 【追加 0.1596】order (cellOrder の並び) の i0 〜 i1 − 1 の点を部品に写して run を呼び、結果 (f32) を out の点の番号の所に書く。
 * 部品の中で止まったら (trap) 索引の部品を捨てる (次は写し直す)
 */
function runChunk(k: KernelsExports, pos: Float32Array, out: Float32Array, i0: number, i1: number, order: Uint32Array | undefined, run: (qp: number, n: number, op: number) => void) {
  const n = Math.max(0, i1 - i0), q = new Float32Array(n * 3);
  for (let r = 0; r < n; r++) { const i = (order ? order[i0 + r] : i0 + r) * 3; q[r * 3] = pos[i]; q[r * 3 + 1] = pos[i + 1]; q[r * 3 + 2] = pos[i + 2]; }
  const qp = upload(k, q), op = k.alloc8(n * 4) >>> 0;
  try {
    run(qp, n, op);
    const res = new Float32Array(k.memory.buffer, op, n);
    for (let r = 0; r < n; r++) out[order ? order[i0 + r] : i0 + r] = res[r];
  } finally { k.free8(qp, n * 12); k.free8(op, n * 4); }
}

/** 面の外・比べられない点の差 (シェーダにも渡す。NaN を避けるための大きな数) */
export const NO_DIFF = 3e38;
/** 比べられない点か (Float32 に入れると 3e38 は少し変わるので、シェーダと同じく 1e37 より大きいかで見る) */
export const isNoDiff = (d: number) => d > 1e37;

/** 三角形の面を平面の升に分けて持つ (升ごとに、升に掛かる三角形の番号) */
export class TinIndex {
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
  /** 【追加 0.1596】この索引を写した計算の芯 (面との差を計算するとき初めて作る) */
  private k: KernelsExports | null = null;
  kernel(): KernelsExports {
    if (!this.k) {
      const k = openKernels();
      k.tin_init(upload(k, this.pts), upload(k, this.tri), upload(k, this.start), upload(k, this.items), this.nx, this.ny, this.x0, this.y0, this.cell);
      this.k = k;
    }
    return this.k;
  }
  /** 【追加 0.1596】部品の中で止まったときに捨てる */
  dropKernel() { this.k = null; }
  private cx(x: number) { return Math.max(0, Math.min(this.nx - 1, Math.floor((x - this.x0) / this.cell))); }
  private cy(y: number) { return Math.max(0, Math.min(this.ny - 1, Math.floor((y - this.y0) / this.cell))); }
  /**
   * (x, y) の面の高さ。面の外 (どの三角形にも入らない・高さの無い点の三角形) は NaN。
   * 【変更 0.1596】点群ごとの差 (surfaceDiffRange) は rust/kernels の surface_diff が同じ計算をする。ここは向きの見分け (detectFlip) の
   * 数千点だけに使う (試験 wasm-kernels-1596 が両方を比べる)
   */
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
    if (Number.isFinite(idx.zAt(x, y))) a++;
    if (Number.isFinite(idx.zAt(y, x))) b++;
  }
  return b > a ? { flip: true, hits: b, tried } : { flip: false, hits: a, tried };
}

/** 点ごとの「点の高さ − 面の高さ」。面の外は NO_DIFF。flip なら点の x を北、y を東として面を引く */
export function surfaceDiff(pos: Float32Array, n: number, org: number[], idx: TinIndex, flip: boolean, alive?: () => boolean): Float32Array | null {
  const out = new Float32Array(n), order = cellOrder(pos, n, idx.cell, flip);   // 【変更 0.1501】升の順に回す
  for (let i = 0; i < n; i += 1 << 20) {
    if (alive && i && !alive()) return null;
    surfaceDiffRange(pos, org, idx, flip, out, i, Math.min(n, i + (1 << 20)), order);
  }
  return out;
}
/** surfaceDiff の i0 〜 i1 − 1 の点だけ (少しずつ計算して画面を止めないため) */
/** 【変更 0.1501】order (cellOrder の並び) を渡すと、i0 〜 i1 − 1 は order の位置で、order[q] 番の点を計算する (500 万点で 4.5 → 0.34 秒) */
export function surfaceDiffRange(pos: Float32Array, org: number[], idx: TinIndex, flip: boolean, out: Float32Array, i0: number, i1: number, order?: Uint32Array) {
  // 【変更 0.1596】計算は rust/kernels の surface_diff (0.1595 までの TypeScript を写した。結果は同じ。500 万点で 1.09 → 0.58 秒)
  const k = idx.kernel();
  try { runChunk(k, pos, out, i0, i1, order, (qp, n, op) => k.surface_diff(qp, n, org[0], org[1], org[2], flip ? 1 : 0, op)); } catch (e) { idx.dropKernel(); throw e; }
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
    if (a >= n || b >= n || c >= n || !Number.isFinite(v[a * 3 + 2]) || !Number.isFinite(v[b * 3 + 2]) || !Number.isFinite(v[c * 3 + 2])) continue;
    ix[m++] = a; ix[m++] = b; ix[m++] = c;
  }
  return { v, i: ix.slice(0, m) };
}
/** 差の集計を CSV に (項目, 値)。単位は m など */
export function diffStatsCsv(st: DiffStats, unit: string, title: string, vol?: Volume | null): string {
  // 小数 4 桁まで (数でなければ空)
  const f = (v: number) => Number.isFinite(v) ? String(Math.round(v * 10000) / 10000) : '';
  const rows: [string, string][] = [
    // 【修正 0.1151】比べた相手 (ファイル名) を Excel が式として動かさないように (【変更 0.1281】common/csv の csvGuard、全角も)
    ['比べた相手', csvGuard(title)], ['規格値 (±)', f(st.tol) + ' ' + unit], ['比べた点', String(st.n)], ['面の外の点', String(st.outside)],
    ['平均', f(st.mean)], ['標準偏差', f(st.sd)], ['最小', f(st.min)], ['最大', f(st.max)],
    ['規格値の内の点', String(st.within)], ['規格値の内の割合 (%)', st.n ? f(st.within / st.n * 100) : '']
  ];
  if (st.cells) rows.push(['升の大きさ', f(st.cells.size) + ' ' + unit], ['升の数', String(st.cells.n)], ['升の平均の平均', f(st.cells.mean)], ['升の平均の最小', f(st.cells.min)], ['升の平均の最大', f(st.cells.max)], ['規格値の内の升', String(st.cells.within)], ['規格値の内の升の割合 (%)', st.cells.n ? f(st.cells.within / st.cells.n * 100) : '']);
  if (vol) rows.push(['土量の升の大きさ', f(vol.cell) + ' ' + unit], ['土量を比べた面積', f(vol.area)], ['盛土 (相手より高い分) の体積', f(vol.fill)], ['盛土の面積', f(vol.fillArea)], ['切土 (相手より低い分) の体積', f(vol.cut)], ['切土の面積', f(vol.cutArea)], ['差し引き (盛土 − 切土)', f(vol.fill - vol.cut)]);
  rows.push(['', ''], ['差の区間の下 (' + unit + ')', '点の数']);
  const B = st.hist.bins.length, w = (st.hist.hi - st.hist.lo) / B;
  for (let k = 0; k < B; k++) rows.push([f(st.hist.lo + k * w), String(st.hist.bins[k])]);
  // CSV の欄を、" ・カンマ・改行を含むときだけ " で囲む
  const q = (x: string) => /[",\n]/.test(x) ? '"' + x.replaceAll('"', '""') + '"' : x;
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

/** 差の色 (−規格値 → 青、0 → 緑、+規格値 → 赤。規格値の外は、下が紺・上が赤紫)。シェーダの dcol と同じ */
export function diffRgb(d: number, tol: number): [number, number, number] {
  if (isNoDiff(d)) return [115, 115, 115];
  if (d > tol) return [217, 26, 153];
  if (d < -tol) return [26, 26, 115];
  const t = (d / tol + 1) / 2, RAMP = [[0.17, 0.25, 0.75], [0.10, 0.70, 0.75], [0.45, 0.85, 0.30], [0.98, 0.85, 0.20], [0.90, 0.20, 0.15]];
  const x = Math.max(0, Math.min(1, t)) * 4, i = Math.min(3, Math.floor(x)), f = x - i, a = RAMP[i], b = RAMP[i + 1];
  return [Math.round((a[0] + (b[0] - a[0]) * f) * 255), Math.round((a[1] + (b[1] - a[1]) * f) * 255), Math.round((a[2] + (b[2] - a[2]) * f) * 255)];
}

// ---- 【追加 0.1075】点群どうしの差と土量 ----

/** 点群を平面の升 (世界座標で cell の倍数に合わせる) に分け、升ごとの高さの平均を持つ */
export class HeightGrid {
  i0 = 0; j0 = 0; nx = 0; ny = 0;
  sum: Float64Array; cnt: Uint32Array;
  /** cell は升の大きさ。升が多すぎるときは大きくする (cell を見て確かめる) */
  cell: number;   // 【変更 0.3751】constructor の引数のプロパティをやめた (erasableSyntaxOnly、K6)
  constructor(pos: Float32Array, n: number, org: number[], cell: number, shown?: ((i: number) => boolean) | null, maxCells = POINT_HEIGHT_GRID_CELLS) { this.cell = cell;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < n; i++) {
      if (shown && !shown(i)) continue;
      const x = pos[i * 3], y = pos[i * 3 + 1];
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    // 【修正 0.1151】座標・升の大きさが有限でなければ空 (0.1150 までは下の升を広げる繰り返しが終わらなかった)
    if (!(x1 >= x0) || !Number.isFinite(x1 - x0) || !Number.isFinite(y1 - y0) || !(this.cell > 0 && Number.isFinite(this.cell))) { this.sum = new Float64Array(0); this.cnt = new Uint32Array(0); return; }
    for (;;) {
      this.i0 = Math.floor((x0 + org[0]) / this.cell); this.j0 = Math.floor((y0 + org[1]) / this.cell);
      this.nx = Math.floor((x1 + org[0]) / this.cell) - this.i0 + 1; this.ny = Math.floor((y1 + org[1]) / this.cell) - this.j0 + 1;
      if (this.nx * this.ny <= maxCells) break;
      this.cell *= 2;
    }
    const NC = this.nx * this.ny;
    this.sum = new Float64Array(NC); this.cnt = new Uint32Array(NC);
    for (let i = 0; i < n; i++) {
      if (shown && !shown(i)) continue;
      const c = this.index(pos[i * 3] + org[0], pos[i * 3 + 1] + org[1]);
      if (c < 0) continue;
      this.sum[c] += pos[i * 3 + 2] + org[2]; this.cnt[c]++;
    }
  }
  /** 世界座標 (x, y) の升の番号 (外は −1) */
  index(x: number, y: number): number {
    const i = Math.floor(x / this.cell) - this.i0, j = Math.floor(y / this.cell) - this.j0;
    return i < 0 || j < 0 || i >= this.nx || j >= this.ny ? -1 : j * this.nx + i;
  }
  /** 升の高さの平均 (点が無ければ NaN) */
  zAt(x: number, y: number): number {
    const c = this.index(x, y);
    return c >= 0 && this.cnt[c] ? this.sum[c] / this.cnt[c] : NaN;
  }
  /** 升に点が無ければ、周りの 8 升の平均 (小さな穴を埋める) */
  zNear(x: number, y: number): number {
    const z = this.zAt(x, y);
    if (Number.isFinite(z)) return z;
    const i = Math.floor(x / this.cell) - this.i0, j = Math.floor(y / this.cell) - this.j0;
    let s = 0, k = 0;
    for (let b = j - 1; b <= j + 1; b++) for (let a = i - 1; a <= i + 1; a++) {
      if (a < 0 || b < 0 || a >= this.nx || b >= this.ny) continue;
      const c = b * this.nx + a;
      if (this.cnt[c]) { s += this.sum[c] / this.cnt[c]; k++; }
    }
    return k ? s / k : NaN;
  }
  /** 升の中心の高さを 4 つ使って滑らかに (双一次) 引く。4 つ揃わなければ zNear */
  zSmooth(x: number, y: number): number {
    const fx = x / this.cell - this.i0 - 0.5, fy = y / this.cell - this.j0 - 0.5;
    const i = Math.floor(fx), j = Math.floor(fy), t = fx - i, u = fy - j;
    if (i >= 0 && j >= 0 && i + 1 < this.nx && j + 1 < this.ny) {
      const c = j * this.nx + i, n = this.cnt, s = this.sum, W = this.nx;
      if (n[c] && n[c + 1] && n[c + W] && n[c + W + 1]) {
        const a = s[c] / n[c], b = s[c + 1] / n[c + 1], d = s[c + W] / n[c + W], e = s[c + W + 1] / n[c + W + 1];
        return (a * (1 - t) + b * t) * (1 - u) + (d * (1 - t) + e * t) * u;
      }
    }
    return this.zNear(x, y);
  }
  /** 点の入った升の数 */
  filled(): number { let k = 0; for (let c = 0; c < this.cnt.length; c++) if (this.cnt[c]) k++; return k; }
}

/** 点の間隔の目安 (広がりの面積 ÷ 点の数 の平方根) から、相手の点群の升の大きさ (0.1〜5 m) */
export function autoCell(min: number[], max: number[], n: number): number {
  const a = Math.max(1e-6, (max[0] - min[0]) * (max[1] - min[1]));
  const s = 2 * Math.sqrt(a / Math.max(1, n));
  const nice = [0.1, 0.2, 0.25, 0.5, 1, 2, 2.5, 5];
  for (const v of nice) if (s <= v) return v;
  return 5;
}

/** 点ごとの「点の高さ − 相手の升の高さ (升の中心から双一次で引く)」(i0 〜 i1 − 1)。相手の点の無い所は NO_DIFF */
export function cloudDiffRange(pos: Float32Array, org: number[], ref: HeightGrid, out: Float32Array, i0: number, i1: number) {
  for (let i = i0; i < i1; i++) {
    const z = ref.zSmooth(pos[i * 3] + org[0], pos[i * 3 + 1] + org[1]);
    out[i] = Number.isFinite(z) ? pos[i * 3 + 2] + org[2] - z : NO_DIFF;
  }
}

export interface Volume {
  cell: number;       // 使った升の大きさ (多すぎて大きくしたときは選んだものより大きい)
  cells: number;      // 比べた升の数
  area: number;       // その面積
  fill: number;       // 盛土 (今の点群が相手より高い分) の体積
  cut: number;        // 切土 (低い分) の体積
  fillArea: number; cutArea: number;
}
/**
 * 土量: 点ごとの差 (diff。今の点の高さ − その位置の相手の高さ) を平面の升 (世界座標で cell の倍数に合わせる) ごとに平均し、
 * 升の面積を掛けて足す。升の中心でなく点の位置で相手を引くので、斜面でも点の位置の偏りで量がずれない。
 * 差の無い点 (相手の外) だけの升は数えない。升が多すぎるときは升を大きくする
 */
export function volumeBetween(pos: Float32Array, n: number, org: number[], cell: number, shown: ((i: number) => boolean) | null, diff: Float32Array, maxCells = POINT_HEIGHT_GRID_CELLS): Volume {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const use = (i: number) => !isNoDiff(diff[i]) && (!shown || shown(i));
  for (let i = 0; i < n; i++) {
    if (!use(i)) continue;
    const x = pos[i * 3], y = pos[i * 3 + 1];
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  const empty = { cell, cells: 0, area: 0, fill: 0, cut: 0, fillArea: 0, cutArea: 0 };
  if (!(x1 >= x0)) return empty;
  let i0 = 0, j0 = 0, nx = 0, ny = 0;
  for (;;) {
    i0 = Math.floor((x0 + org[0]) / cell); j0 = Math.floor((y0 + org[1]) / cell);
    nx = Math.floor((x1 + org[0]) / cell) - i0 + 1; ny = Math.floor((y1 + org[1]) / cell) - j0 + 1;
    if (nx * ny <= maxCells) break;
    cell *= 2;
  }
  const sum = new Float64Array(nx * ny), cnt = new Uint32Array(nx * ny);
  for (let i = 0; i < n; i++) {
    if (!use(i)) continue;
    const c = (Math.floor((pos[i * 3 + 1] + org[1]) / cell) - j0) * nx + Math.floor((pos[i * 3] + org[0]) / cell) - i0;
    sum[c] += diff[i]; cnt[c]++;
  }
  const A = cell * cell;
  let cells = 0, fill = 0, cut = 0, fa = 0, ca = 0;
  for (let c = 0; c < cnt.length; c++) {
    if (!cnt[c]) continue;
    const d = sum[c] / cnt[c];
    cells++;
    if (d > 0) { fill += d * A; fa += A; } else if (d < 0) { cut -= d * A; ca += A; }
  }
  return { cell, cells, area: cells * A, fill, cut, fillArea: fa, cutArea: ca };
}

// ---- 【追加 0.1142】最も近い点との距離 (C2C、3D) ----

/** 点群を平面の升に分けて持つ (升ごとの点の番号)。最も近い点を、近い升から順に探す */
export class NearIndex {
  i0 = 0; j0 = 0; nx = 0; ny = 0;
  start: Uint32Array; items: Uint32Array;
  pos: Float32Array;
  org: number[];
  cell: number;   // 【変更 0.3751】constructor の引数のプロパティをやめた (erasableSyntaxOnly、K6)
  constructor(pos: Float32Array, n: number, org: number[], cell: number, use?: ((i: number) => boolean) | null, maxCells = POINT_HEIGHT_GRID_CELLS) { this.pos = pos; this.org = org; this.cell = cell;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < n; i++) {
      if (use && !use(i)) continue;
      const x = pos[i * 3], y = pos[i * 3 + 1];
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    if (!(x1 >= x0)) { this.start = new Uint32Array(1); this.items = new Uint32Array(0); return; }
    for (;;) {
      this.i0 = Math.floor((x0 + org[0]) / this.cell); this.j0 = Math.floor((y0 + org[1]) / this.cell);
      this.nx = Math.floor((x1 + org[0]) / this.cell) - this.i0 + 1; this.ny = Math.floor((y1 + org[1]) / this.cell) - this.j0 + 1;
      if (this.nx * this.ny <= maxCells) break;
      this.cell *= 2;
    }
    const NC = this.nx * this.ny, cnt = new Uint32Array(NC + 1), at = new Int32Array(n).fill(-1);
    for (let i = 0; i < n; i++) {
      if (use && !use(i)) continue;
      const c = (Math.floor((pos[i * 3 + 1] + org[1]) / this.cell) - this.j0) * this.nx + Math.floor((pos[i * 3] + org[0]) / this.cell) - this.i0;
      at[i] = c; cnt[c + 1]++;
    }
    for (let c = 0; c < NC; c++) cnt[c + 1] += cnt[c];
    this.start = cnt;
    this.items = new Uint32Array(cnt[NC]);
    const fill = cnt.slice(0, NC);
    for (let i = 0; i < n; i++) if (at[i] >= 0) this.items[fill[at[i]]++] = i;
    // 【追加 0.1501】点の座標を升の順に写して持つ (升の中の順は items と同じ)。0.1500 までは items から pos のばらばらな所を引き、
    // メモリーの読みがキャッシュに乗らず遅かった (500 万点どうしで 15〜22 秒。reports/WASM化の再検討_1461.md)
    const m = this.items.length, xyz = new Float32Array(m * 3);
    for (let q = 0; q < m; q++) { const t = this.items[q] * 3; xyz[q * 3] = pos[t]; xyz[q * 3 + 1] = pos[t + 1]; xyz[q * 3 + 2] = pos[t + 2]; }
    this.xyz = xyz;
    this.empty = emptyDistance(cnt, this.nx, this.ny);
  }
  /** 【追加 0.1501】升の順に並べた点の座標 (原点からの差) */
  xyz: Float32Array = new Float32Array(0);
  /** 【追加 0.1501】升ごとの、点のある一番近い升までの距離 (升の数、縦横斜めの大きい方。255 で頭打ち) */
  empty: Uint8Array = new Uint8Array(0);
  /** 【追加 0.1596】この索引を写した計算の芯 (C2C を計算するとき初めて作る) */
  private k: KernelsExports | null = null;
  kernel(): KernelsExports {
    if (!this.k) {
      const k = openKernels(), o = this.org;
      k.near_init(upload(k, this.start), upload(k, this.xyz), upload(k, this.empty), this.nx, this.ny, this.i0, this.j0, this.cell, o[0], o[1], o[2]);
      this.k = k;
    }
    return this.k;
  }
  /** 【追加 0.1596】部品の中で止まったときに捨てる */
  dropKernel() { this.k = null; }
  /**
   * 世界座標 (X, Y, Z) の点ごとに最も近い点との距離。上 (Z が近い点より高い) を正にする。maxDist より遠ければ NaN。
   * 近い升の輪から順に見て、見つけた距離より輪が遠くなったら止める
   * 【変更 0.1501】結果は 0.1500 と 1 ビットも違わないまま、(1) 点のある升まで空の輪を飛ばし、(2) 今の最短より確かに遠い升を飛ばし、
   * (3) 升の順に写した座標を読む。升を見る順と升の中の点の順は変えないので、同じ距離が 2 つあるときに取る点も同じ
   * 【変更 0.1596】計算は rust/kernels の near_one・c2c (0.1595 までの TypeScript の nearest を写した。結果は同じ)
   */
  nearest(X: number, Y: number, Z: number, maxDist: number): number {
    const k = this.kernel();
    try { return k.near_one(X, Y, Z, maxDist); } catch (e) { this.dropKernel(); throw e; }
  }
}

/**
 * 【追加 0.1501】升ごとの、点のある一番近い升までの距離 (升の数。縦横斜めの大きい方 = チェビシェフ距離。255 で頭打ち)。
 * start は升ごとの点の始まり (升の数 + 1)。前と後ろから 1 回ずつなぞる
 */
export function emptyDistance(start: Uint32Array, nx: number, ny: number): Uint8Array {
  const d = new Uint8Array(nx * ny);
  for (let k = 0; k < nx * ny; k++) d[k] = start[k + 1] > start[k] ? 0 : 255;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const k = j * nx + i;
    let v = d[k];
    if (!v) continue;
    if (i > 0) v = Math.min(v, d[k - 1] + 1);
    if (j > 0) { v = Math.min(v, d[k - nx] + 1); if (i > 0) v = Math.min(v, d[k - nx - 1] + 1); if (i < nx - 1) v = Math.min(v, d[k - nx + 1] + 1); }
    d[k] = v;
  }
  for (let j = ny - 1; j >= 0; j--) for (let i = nx - 1; i >= 0; i--) {
    const k = j * nx + i;
    let v = d[k];
    if (!v) continue;
    if (i < nx - 1) v = Math.min(v, d[k + 1] + 1);
    if (j < ny - 1) { v = Math.min(v, d[k + nx] + 1); if (i < nx - 1) v = Math.min(v, d[k + nx + 1] + 1); if (i > 0) v = Math.min(v, d[k + nx - 1] + 1); }
    d[k] = v;
  }
  return d;
}

/**
 * 【追加 0.1501】点を平面の升 (cell) の順に回すための点の番号の並び。近い点を続けて計算すると、相手 (升の索引・面) の
 * 同じ所を続けて読むのでキャッシュに乗る (面との差で 13 倍、C2C で 3〜6 倍速くなった)。結果は回す順によらない。
 * swap なら点の y を東・x を北として升を決める (面の向きに合わせる)。升が多すぎれば大きくする
 */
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

/** 点ごとの最も近い相手の点との距離 (上が正、i0 〜 i1 − 1)。maxDist より遠い点は NO_DIFF */
/** 【変更 0.1501】order (cellOrder の並び) を渡すと、i0 〜 i1 − 1 は order の位置で、order[q] 番の点を計算する */
export function c2cRange(pos: Float32Array, org: number[], ref: NearIndex, maxDist: number, out: Float32Array, i0: number, i1: number, order?: Uint32Array) {
  const k = ref.kernel();
  try { runChunk(k, pos, out, i0, i1, order, (qp, n, op) => k.c2c(qp, n, org[0], org[1], org[2], maxDist, op)); } catch (e) { ref.dropKernel(); throw e; }
}
