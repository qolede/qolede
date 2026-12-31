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
//   起こして索引を写す (500 万点どうしの C2C で 1.5 → 0.93 秒)。部品は索引と一緒に捨てる。
// 【変更 0.11971】比べる点・回す順・結果は、計算の間 (DiffRun) 索引の部品に置いたままにする (0.11951 までは組ごとに JS で集めて写した)。
// =================================================================================================

import { POINT_HEIGHT_GRID_CELLS, POINT_TIN_INDEX_CELLS } from '../../../common/limits';
import { csvGuard } from '../../../common/text/csv';   // 【追加 0.1281】
import { unpackRgb } from './point-style';   // 【追加 0.11971】
import { openKernels, takeF64, takeResult, withKernels } from '../../../common/wasm/kernels';   // 【追加 0.1596】(【変更 0.11251】withKernels・takeF64・takeResult)
import type { KernelsExports } from '../../../common/wasm/kernels';

/*
 * 【追加 0.1596】索引の並びを、索引ごとに起こした計算の芯 (rust/kernels) のメモリーに写す。部品は索引と一緒に捨てる
 * (JS のごみ集めでメモリーも放される)。返すのは置いた場所
 */
function upload(k: KernelsExports, a: ArrayBufferView): number {
  const b = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
  const p = k.alloc8(b.length) >>> 0;
  new Uint8Array(k.memory.buffer, p, b.length).set(b);
  return p;
}
/* 比べる相手 (面・升の高さ・点群の索引) */
interface DiffRef { kernel(): KernelsExports; dropKernel(): void }
/* 差の計算の種類 (rust/kernels の cmp_step の kind) */
const DIFF_SURFACE = 0, DIFF_SURFACE_FLIP = 1, DIFF_NEAREST = 2, DIFF_GRID = 3;
/*
 * 【追加 0.11971】点ごとの差の計算 1 回分。点の位置・回す順・結果を相手の索引の部品に置き、少しずつ進め (step)、終わりに結果を写す (finish)。
 * order (cellOrder の並び) を渡すと、step の i0 〜 i1 − 1 は order の位置になる。部品の中で止まったら (trap) 索引の部品を捨てる (次は写し直す)
 */
export class DiffRun {
  private ref: DiffRef; private kind: number; private out: Float32Array;
  private k: KernelsExports | null;
  private held: [number, number][] = [];
  private op: number;
  constructor(ref: DiffRef, kind: number, pos: Float32Array, org: number[], out: Float32Array, order?: Uint32Array, maxDist = 0) {
    this.ref = ref; this.kind = kind; this.out = out;
    const k = this.k = ref.kernel();
    const place = (a: ArrayBufferView) => { const p = upload(k, a); this.held.push([p, a.byteLength]); return p; };   // 終わるまで置く
    k.heap_reserve(out.length * 20 + (1 << 20));
    const pp = place(padF32(pos, out.length * 3)), sp = order ? place(order) : 0;
    this.op = place(out);
    k.cmp_begin(pp, this.op, sp, org[0], org[1], org[2], maxDist);
  }
  step(i0: number, i1: number) {   // i0 から i1 の前までの点を計算する (部品が止まったら、相手の側の部品も捨てる)
    if (!this.k || i1 <= i0) return;
    try { this.k.cmp_step(this.kind, i0, i1); } catch (e) { this.k = null; this.ref.dropKernel(); throw e; }
  }
  /* 置いた並びを放す (途中でやめるとき) */
  close() { const k = this.k; if (k) for (const [p, n] of this.held) k.free8(p, n); this.k = null; }
  /* 結果を out に写して放す */
  finish() { if (this.k) this.out.set(new Float32Array(this.k.memory.buffer, this.op, this.out.length)); this.close(); }
}
/* 面との差・相手の升の高さとの差・最も近い点との距離の計算を始める */
export const surfaceDiffRun = (pos: Float32Array, org: number[], idx: TinIndex, flip: boolean, out: Float32Array, order?: Uint32Array) => new DiffRun(idx, flip ? DIFF_SURFACE_FLIP : DIFF_SURFACE, pos, org, out, order);
export const cloudDiffRun = (pos: Float32Array, org: number[], ref: HeightGrid, out: Float32Array) => new DiffRun(ref, DIFF_GRID, pos, org, out);   // 点と升の高さとの差の計算を始める
export const c2cRun = (pos: Float32Array, org: number[], ref: NearIndex, maxDist: number, out: Float32Array, order?: Uint32Array) => new DiffRun(ref, DIFF_NEAREST, pos, org, out, order, maxDist);   // 最も近い点との距離の計算を始める (maxDist まで)

/* 【追加 0.11251】型付き配列のバイト (部品に置く) */
const rawBytes = (a: ArrayBufferView) => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
/* 【追加 0.11251】部品の結果 (RESULT) の off バイト目から n 個の u32 を、整列した配列に写す */
const u32At = (b: Uint8Array, off: number, n: number) => new Uint32Array(b.buffer.slice(b.byteOffset + off, b.byteOffset + off + n * 4));
/* 【追加 0.11252】見せる印の関数を、点ごとに 1 度だけ呼んで 1 バイトの並びにする */
const maskOf = (shown: (i: number) => boolean, n: number) => { const m = new Uint8Array(n); for (let i = 0; i < n; i++) m[i] = shown(i) ? 1 : 0; return m; };
/* 【追加 0.11251】a が n 個に足りなければ NaN で埋めた配列にする (JS の範囲外の読み = undefined → NaN と同じにするため) */
const padF32 = (a: Float32Array, n: number) => { if (a.length >= n) return a; const o = new Float32Array(n).fill(NaN); o.set(a); return o; };

/* 面の外・比べられない点の差 (シェーダにも渡す。NaN を避けるための大きな数) */
export const NO_DIFF = 3e38;
/* 比べられない点か (Float32 に入れると 3e38 は少し変わるので、シェーダと同じく 1e37 より大きいかで見る) */
export const isNoDiff = (d: number) => d > 1e37;
/* 【追加 0.14371】差の表示の絞り込み (1: 比べられない点を隠す、2: 規格値の内も隠す) で画面に出ない点を 0 にする (シェーダと同じ条件)。base は分類などで残す点 (null は全部) */
export function diffShownMask(diff: Float32Array, show: number, tol: number, base: Uint8Array | null): Uint8Array {
  const out = new Uint8Array(diff.length), t = Math.fround(Math.max(1e-6, tol));
  for (let i = 0; i < diff.length; i++) {
    const d = diff[i];
    out[i] = (!base || base[i]) && !isNoDiff(d) && !(show === 2 && Math.abs(d) <= t) ? 1 : 0;
  }
  return out;
}

/* 三角形の面を平面の升に分けて持つ (升ごとに、升に掛かる三角形の番号) */
export class TinIndex {
  x0: number; y0: number; cell: number; nx: number; ny: number;
  start: Uint32Array; items: Uint32Array;
  /* pts は (x, y, z) の 3 つ組、tri は三角形の点の番号の 3 つ組。x・y はこの面の座標 (呼ぶ側で東・北を入れ替えてよい) */
  pts: Float64Array;
  tri: Uint32Array;   // 【変更 0.3751】constructor の引数のプロパティをやめた (erasableSyntaxOnly、K6)
  constructor(pts: Float64Array, tri: Uint32Array, maxCells = POINT_TIN_INDEX_CELLS) { this.pts = pts; this.tri = tri;
    // 【変更 0.11251】升分け (範囲・升の大きさ・升ごとの三角形の表) は rust/kernels の tin_build (0.11242 までの TypeScript は tests/unit/ref/point-compare-11251-ts.ts)
    const { h, b } = withKernels((k, put) => {
      const p = put(rawBytes(pts)), t = put(rawBytes(tri));
      const st = k.tin_build(p.ptr, pts.length, t.ptr, tri.length, maxCells);
      if (st) throw new RangeError('面の升が多すぎます');
      return { h: takeF64(k), b: takeResult(k) };
    });
    this.x0 = h[0]; this.y0 = h[1]; this.cell = h[2]; this.nx = h[3]; this.ny = h[4];
    this.start = u32At(b, 0, h[5]);
    this.items = u32At(b, h[5] * 4, h[6]);
  }
  /* 【追加 0.1596】この索引を写した計算の芯 (面との差を計算するとき初めて作る) */
  private k: KernelsExports | null = null;
  kernel(): KernelsExports {   // 計算の芯 (初めて使うときに索引を写す)
    if (!this.k) {
      const k = openKernels();
      k.tin_init(upload(k, this.pts), upload(k, this.tri), upload(k, this.start), upload(k, this.items), this.nx, this.ny, this.x0, this.y0, this.cell);
      this.k = k;
    }
    return this.k;
  }
  /* 【追加 0.1596】部品の中で止まったときに捨てる */
  dropKernel() { this.k = null; }
  /*
   * (x, y) の面の高さ。面の外 (どの三角形にも入らない・高さの無い点の三角形) は NaN。
   * 【変更 0.11971】計算は rust/kernels の tin_z (面との差と同じもの。0.11951 までの TypeScript は tests/unit/ref/points-11971/)
   */
  zAt(x: number, y: number): number { return this.kernel().tin_z(x, y); }
}

/*
 * 点群の x・y が、面の (東, 北) と同じ向きか、入れ替わっている (測量の X=北・Y=東) かを、点の一部が面に入る数で決める。
 * hits は面に入った点の数 (どちらも 0 なら重ならない)
 */
export function detectFlip(pos: Float32Array, n: number, org: number[], idx: TinIndex, sample = 4000): { flip: boolean; hits: number; tried: number } {
  const step = Math.max(1, Math.floor(n / sample));
  // 【変更 0.11971】選んだ点 (数千個) の x・y だけを写し、rust/kernels の tin_flip で数える
  const tried = Math.max(0, Math.ceil(n / step)), xy = new Float32Array(tried * 2);
  for (let q = 0, i = 0; q < tried; q++, i += step) { xy[q * 2] = pos[i * 3]; xy[q * 2 + 1] = pos[i * 3 + 1]; }
  const k = idx.kernel(), p = upload(k, xy);
  k.tin_flip(p, tried, org[0], org[1]);
  k.free8(p, xy.byteLength);
  const [a, b] = takeF64(k);
  return b > a ? { flip: true, hits: b, tried } : { flip: false, hits: a, tried };
}

/* 点ごとの「点の高さ − 面の高さ」。面の外は NO_DIFF。flip なら点の x を北、y を東として面を引く */
export function surfaceDiff(pos: Float32Array, n: number, org: number[], idx: TinIndex, flip: boolean, alive?: () => boolean): Float32Array | null {
  const out = new Float32Array(n), run = surfaceDiffRun(pos, org, idx, flip, out, cellOrder(pos, n, idx.cell, flip));   // 【変更 0.1501】升の順に回す
  for (let i = 0; i < n; i += 1 << 20) {
    if (alive && i && !alive()) { run.close(); return null; }
    run.step(i, Math.min(n, i + (1 << 20)));
  }
  run.finish();
  return out;
}
/* surfaceDiff の i0 〜 i1 − 1 の点だけ (少しずつ計算して画面を止めないため) */
/* 【変更 0.1501】order (cellOrder の並び) を渡すと、i0 〜 i1 − 1 は order の位置で、order[q] 番の点を計算する (500 万点で 4.5 → 0.34 秒) */
export function surfaceDiffRange(pos: Float32Array, org: number[], idx: TinIndex, flip: boolean, out: Float32Array, i0: number, i1: number, order?: Uint32Array) {
  const run = surfaceDiffRun(pos, org, idx, flip, out, order);
  run.step(i0, i1); run.finish();
}
/*
 * 面の三角形を点群と同じ「原点からの差」の座標にする (描くため)。flip なら (北, 東) を点群の (x, y) に。
 * 高さの無い点を使う三角形は除く。返り値は点 (x, y, z) と三角形の番号
 */
export function surfaceMesh(pts: Float64Array, tri: Uint32Array, org: number[], flip: boolean): { v: Float32Array; i: Uint32Array } {
  // 【変更 0.11251】計算は rust/kernels の surface_mesh (0.11242 までの TypeScript は tests/unit/ref/point-compare-11251-ts.ts)
  return withKernels((k, put) => {
    const p = put(rawBytes(pts)), t = put(rawBytes(tri));
    k.surface_mesh(p.ptr, pts.length, t.ptr, tri.length, org[0], org[1], org[2], flip ? 1 : 0);
    const m = takeF64(k)[0], b = takeResult(k);
    const nv = pts.length;
    return { v: new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + nv * 4)), i: u32At(b, nv * 4, m) };
  });
}
/* 差の集計を CSV に (項目, 値)。単位は m など */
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

export interface DiffStats {   // 面との差の集計
  n: number;             // 比べた点 (面の上)
  outside: number;       // 面の外の点
  mean: number; sd: number; min: number; max: number;
  within: number;        // |差| ≦ 規格値の点の数
  tol: number;
  cells: { size: number; n: number; within: number; mean: number; max: number; min: number } | null;   // 升ごとの平均での集計
  hist: { lo: number; hi: number; bins: Uint32Array };   // −2 × 規格値 〜 +2 × 規格値 を 40 に分けた数 (外は端に)
}

/*
 * 差の集計。tol は規格値 (± の幅)。cell > 0 なら、平面の cell × cell の升ごとに差を平均し、その平均で数える
 * (flip は升を切るときの向き。どちらでも升の数は同じ)
 */
export function diffStats(diff: Float32Array, n: number, tol: number, cell = 0, pos?: Float32Array, shown?: ((i: number) => boolean) | null): DiffStats {
  // 【変更 0.11251】集計は rust/kernels の diff_stats (升の平均は初めて出た順に足す。0.11242 までの TypeScript は tests/unit/ref/point-compare-11251-ts.ts)。
  //   見せる印 shown は点ごとに 1 度だけ呼んで 1 バイトの並びにする
  const mask = shown ? maskOf(shown, n) : null;
  const useCells = cell > 0 && !!pos;
  const r = withKernels((k, put) => {
    const d = put(rawBytes(padF32(diff, n))), m = mask ? put(mask) : null, q = useCells ? put(rawBytes(padF32(pos!, n * 3))) : null;
    k.diff_stats(d.ptr, n, tol, cell, q ? q.ptr : 0, m ? m.ptr : 0);
    return takeF64(k);
  });
  const bins = new Uint32Array(40);
  for (let b = 0; b < 40; b++) bins[b] = r[14 + b];
  const cells: DiffStats['cells'] = r[7] ? { size: cell, n: r[8], within: r[9], mean: r[10], max: r[11], min: r[12] } : null;
  return { n: r[0], outside: r[1], mean: r[2], sd: r[3], min: r[4], max: r[5], within: r[6], tol, cells, hist: { lo: -2 * tol, hi: 2 * tol, bins } };
}

/* 差の色 (−規格値 → 青、0 → 緑、+規格値 → 赤。規格値の外は、下が紺・上が赤紫)。シェーダの dcol と同じ */
export const diffRgb = (d: number, tol: number): [number, number, number] => unpackRgb(withKernels(k => k.pts_draw_diff_rgb(d, tol)));   // 【変更 0.11971】rust/kernels (断面図の点の色と同じもの)

// ---- 【追加 0.1075】点群どうしの差と土量 ----

/* 点群を平面の升 (世界座標で cell の倍数に合わせる) に分け、升ごとの高さの平均を持つ */
export class HeightGrid {
  i0 = 0; j0 = 0; nx = 0; ny = 0;
  sum: Float64Array; cnt: Uint32Array;
  /* cell は升の大きさ。升が多すぎるときは大きくする (cell を見て確かめる) */
  cell: number;   // 【変更 0.3751】constructor の引数のプロパティをやめた (erasableSyntaxOnly、K6)
  constructor(pos: Float32Array, n: number, org: number[], cell: number, shown?: ((i: number) => boolean) | null, maxCells = POINT_HEIGHT_GRID_CELLS) { this.cell = cell;
    // 【変更 0.11252】升分け (範囲・升の大きさ・升ごとの和と数) は rust/kernels の pts_cmp_hg_build (0.11251 までの TypeScript は tests/unit/ref/point-compare-11252-ts.ts)。
    //   座標・升の大きさが有限でなければ空 (升は 0)
    const mask = shown ? maskOf(shown, n) : null;
    const { h, b } = withKernels((k, put) => {
      const p = put(rawBytes(padF32(pos, n * 3))), m = mask ? put(mask) : null;
      k.pts_cmp_hg_build(p.ptr, n, org[0], org[1], org[2], cell, m ? m.ptr : 0, maxCells);
      return { h: takeF64(k), b: takeResult(k) };
    });
    this.i0 = h[1]; this.j0 = h[2]; this.nx = h[3]; this.ny = h[4]; this.cell = h[5];
    const nc = this.nx * this.ny;
    this.sum = new Float64Array(b.buffer.slice(b.byteOffset, b.byteOffset + nc * 8));
    this.cnt = u32At(b, nc * 8, nc);
  }
  /* 【追加 0.11252】この升の表を写した計算の芯 (高さを引くとき初めて作る) */
  private k: KernelsExports | null = null;
  kernel(): KernelsExports {   // 計算の芯 (初めて使うときに格子を写す)
    if (!this.k) {
      const k = openKernels();
      k.pts_cmp_hg_init(upload(k, this.sum), upload(k, this.cnt), this.nx, this.ny, this.i0, this.j0, this.cell);
      this.k = k;
    }
    return this.k;
  }
  dropKernel() { this.k = null; }   // 部品の中で止まったときに捨てる
  private z(x: number, y: number, mode: number): number {   // (x, y) の面の高さ
    const k = this.kernel();
    try { return k.pts_cmp_hg_z(x, y, mode); } catch (e) { this.dropKernel(); throw e; }
  }
  /* 世界座標 (x, y) の升の番号 (外は −1) */
  index(x: number, y: number): number {
    const i = Math.floor(x / this.cell) - this.i0, j = Math.floor(y / this.cell) - this.j0;
    return i < 0 || j < 0 || i >= this.nx || j >= this.ny ? -1 : j * this.nx + i;
  }
  /* 升の高さの平均 (点が無ければ NaN)。【変更 0.11252】引く計算は rust/kernels の pts_cmp_hg_z (zNear・zSmooth も) */
  zAt(x: number, y: number): number { return this.z(x, y, 0); }
  /* 升に点が無ければ、周りの 8 升の平均 (小さな穴を埋める) */
  zNear(x: number, y: number): number { return this.z(x, y, 1); }
  /* 升の中心の高さを 4 つ使って滑らかに (双一次) 引く。4 つ揃わなければ zNear */
  zSmooth(x: number, y: number): number { return this.z(x, y, 2); }
  /* 点の入った升の数 */
  filled(): number { let k = 0; for (let c = 0; c < this.cnt.length; c++) if (this.cnt[c]) k++; return k; }
}

/* 点の間隔の目安 (広がりの面積 ÷ 点の数 の平方根) から、相手の点群の升の大きさ (0.1〜5 m) */
export function autoCell(min: number[], max: number[], n: number): number {
  const a = Math.max(1e-6, (max[0] - min[0]) * (max[1] - min[1]));
  const s = 2 * Math.sqrt(a / Math.max(1, n));
  const nice = [0.1, 0.2, 0.25, 0.5, 1, 2, 2.5, 5];
  for (const v of nice) if (s <= v) return v;
  return 5;
}

/* 点ごとの「点の高さ − 相手の升の高さ (升の中心から双一次で引く)」(i0 〜 i1 − 1)。相手の点の無い所は NO_DIFF */
export function cloudDiffRange(pos: Float32Array, org: number[], ref: HeightGrid, out: Float32Array, i0: number, i1: number) {
  const run = cloudDiffRun(pos, org, ref, out);
  run.step(i0, i1); run.finish();
}

export interface Volume {   // 2 時期の差の土量
  cell: number;       // 使った升の大きさ (多すぎて大きくしたときは選んだものより大きい)
  cells: number;      // 比べた升の数
  area: number;       // その面積
  fill: number;       // 盛土 (今の点群が相手より高い分) の体積
  cut: number;        // 切土 (低い分) の体積
  fillArea: number; cutArea: number;
}
/*
 * 土量: 点ごとの差 (diff。今の点の高さ − その位置の相手の高さ) を平面の升 (世界座標で cell の倍数に合わせる) ごとに平均し、
 * 升の面積を掛けて足す。升の中心でなく点の位置で相手を引くので、斜面でも点の位置の偏りで量がずれない。
 * 差の無い点 (相手の外) だけの升は数えない。升が多すぎるときは升を大きくする
 */
export function volumeBetween(pos: Float32Array, n: number, org: number[], cell: number, shown: ((i: number) => boolean) | null, diff: Float32Array, maxCells = POINT_HEIGHT_GRID_CELLS): Volume {
  // 【変更 0.11252】計算は rust/kernels の volume_between (0.11251 までの TypeScript は tests/unit/ref/point-compare-11252-ts.ts)
  const mask = shown ? maskOf(shown, n) : null;
  const r = withKernels((k, put) => {
    const p = put(rawBytes(padF32(pos, n * 3))), m = mask ? put(mask) : null, d = put(rawBytes(padF32(diff, n)));
    k.volume_between(p.ptr, n, org[0], org[1], cell, m ? m.ptr : 0, d.ptr, maxCells);
    return takeF64(k);
  });
  return { cell: r[0], cells: r[1], area: r[2], fill: r[3], cut: r[4], fillArea: r[5], cutArea: r[6] };
}

// ---- 【追加 0.1142】最も近い点との距離 (C2C、3D) ----

/* 点群を平面の升に分けて持つ (升ごとの点の番号)。最も近い点を、近い升から順に探す */
export class NearIndex {
  i0 = 0; j0 = 0; nx = 0; ny = 0;
  start: Uint32Array; items: Uint32Array;
  pos: Float32Array;
  org: number[];
  cell: number;   // 【変更 0.3751】constructor の引数のプロパティをやめた (erasableSyntaxOnly、K6)
  constructor(pos: Float32Array, n: number, org: number[], cell: number, use?: ((i: number) => boolean) | null, maxCells = POINT_HEIGHT_GRID_CELLS) { this.pos = pos; this.org = org; this.cell = cell;
    // 【変更 0.11252】升分け (升ごとの点の番号・升の順の座標・空の升の距離) は rust/kernels の near_build (0.11251 までの TypeScript は tests/unit/ref/point-compare-11252-ts.ts)
    const mask = use ? maskOf(use, n) : null;
    const { h, b } = withKernels((k, put) => {
      const p = put(rawBytes(padF32(pos, n * 3))), m = mask ? put(mask) : null;
      k.near_build(p.ptr, n, org[0], org[1], cell, m ? m.ptr : 0, maxCells);
      return { h: takeF64(k), b: takeResult(k) };
    });
    if (!h[0]) { this.start = new Uint32Array(1); this.items = new Uint32Array(0); return; }
    this.i0 = h[1]; this.j0 = h[2]; this.nx = h[3]; this.ny = h[4]; this.cell = h[5];
    const nc = this.nx * this.ny, m = h[6];
    this.start = u32At(b, 0, nc + 1);
    this.items = u32At(b, (nc + 1) * 4, m);
    const o = (nc + 1 + m) * 4;
    this.xyz = new Float32Array(b.buffer.slice(b.byteOffset + o, b.byteOffset + o + m * 12));
    this.empty = new Uint8Array(b.buffer.slice(b.byteOffset + o + m * 12, b.byteOffset + o + m * 12 + nc));
  }
  /* 【追加 0.1501】升の順に並べた点の座標 (原点からの差) */
  xyz: Float32Array = new Float32Array(0);
  /* 【追加 0.1501】升ごとの、点のある一番近い升までの距離 (升の数、縦横斜めの大きい方。255 で頭打ち) */
  empty: Uint8Array = new Uint8Array(0);
  /* 【追加 0.1596】この索引を写した計算の芯 (C2C を計算するとき初めて作る) */
  private k: KernelsExports | null = null;
  kernel(): KernelsExports {   // 計算の芯 (初めて使うときに点群を写す)
    if (!this.k) {
      const k = openKernels(), o = this.org;
      k.near_init(upload(k, this.start), upload(k, this.xyz), upload(k, this.empty), this.nx, this.ny, this.i0, this.j0, this.cell, o[0], o[1], o[2]);
      this.k = k;
    }
    return this.k;
  }
  /* 【追加 0.1596】部品の中で止まったときに捨てる */
  dropKernel() { this.k = null; }
  /*
   * 世界座標 (X, Y, Z) の点ごとに最も近い点との距離。上 (Z が近い点より高い) を正にする。maxDist より遠ければ NaN。
   * 近い升の輪から順に見て、見つけた距離より輪が遠くなったら止める
   * 【変更 0.1501】結果は 0.1500 と 1 ビットも違わないまま、(1) 点のある升まで空の輪を飛ばし、(2) 今の最短より確かに遠い升を飛ばし、
   * (3) 升の順に写した座標を読む。升を見る順と升の中の点の順は変えないので、同じ距離が 2 つあるときに取る点も同じ
   * 【変更 0.1596】計算は rust/kernels の near_one・cmp_step (0.1595 までの TypeScript の nearest を写した。結果は同じ)
   */
  nearest(X: number, Y: number, Z: number, maxDist: number): number {
    const k = this.kernel();
    try { return k.near_one(X, Y, Z, maxDist); } catch (e) { this.dropKernel(); throw e; }
  }
}

/*
 * 【追加 0.1501】升ごとの、点のある一番近い升までの距離 (升の数。縦横斜めの大きい方 = チェビシェフ距離。255 で頭打ち)。
 * start は升ごとの点の始まり (升の数 + 1)。前と後ろから 1 回ずつなぞる
 */
export function emptyDistance(start: Uint32Array, nx: number, ny: number): Uint8Array {
  // 【変更 0.11252】rust/kernels の empty_distance (0.11251 までの TypeScript は tests/unit/ref/point-compare-11252-ts.ts)
  return withKernels((k, put) => {
    const p = put(rawBytes(start));
    k.empty_distance(p.ptr, nx, ny);
    return takeResult(k);
  });
}

/*
 * 【追加 0.1501】点を平面の升 (cell) の順に回すための点の番号の並び。近い点を続けて計算すると、相手 (升の索引・面) の
 * 同じ所を続けて読むのでキャッシュに乗る (面との差で 13 倍、C2C で 3〜6 倍速くなった)。結果は回す順によらない。
 * swap なら点の y を東・x を北として升を決める (面の向きに合わせる)。升が多すぎれば大きくする
 */
export function cellOrder(pos: Float32Array, n: number, cell: number, swap = false, maxCells = POINT_HEIGHT_GRID_CELLS): Uint32Array {
  // 【変更 0.11251】並べ方は rust/kernels の cell_order (0.11242 までの TypeScript は tests/unit/ref/point-compare-11251-ts.ts)
  return withKernels((k, put) => {
    const p = put(rawBytes(padF32(pos, n * 3)));
    k.cell_order(p.ptr, n, cell, swap ? 1 : 0, maxCells);
    return u32At(takeResult(k), 0, n);
  });
}

/* 点ごとの最も近い相手の点との距離 (上が正、i0 〜 i1 − 1)。maxDist より遠い点は NO_DIFF */
/* 【変更 0.1501】order (cellOrder の並び) を渡すと、i0 〜 i1 − 1 は order の位置で、order[q] 番の点を計算する */
export function c2cRange(pos: Float32Array, org: number[], ref: NearIndex, maxDist: number, out: Float32Array, i0: number, i1: number, order?: Uint32Array) {
  const run = c2cRun(pos, org, ref, maxDist, out, order);
  run.step(i0, i1); run.finish();
}
