// =================================================================================================
// 【追加 0.11051】CAD の共通の後始末の形の計算 (rust/kernels/src/cad_geom.rs) を呼ぶ所。直すのは cad_geom.rs だけ。
//   bulgePoints・linearEllipse・textAffine は 0.11004 までの post-process.ts の DocumentPostProcessor の同じ名前の関数
//   (凍結した写しは tests/unit/ref/post-geom-ts.ts)。部品は自分だけのもの (openKernels) を使い回す。
// =================================================================================================
import { kernelsF64, openKernels } from '../common/kernels';
import type { KernelsExports } from '../common/kernels';
import { Point2D } from './model';

let K: KernelsExports | null = null;
function k(): KernelsExports {   // この場で使い続ける部品 (初めてのときに起こす)
  K ??= openKernels();
  return K;
}
/** 結果 (f64_ptr) を読んで部品の側を放す。大きくなった部品は捨てる */
function done<T>(kk: KernelsExports, f: (F: Float64Array) => T): T {
  const r = f(kernelsF64(kk));
  kk.f64_free();
  if (kk.memory.buffer.byteLength > 32 << 20) K = null;
  return r;
}

/** ふくらみ (bulge) のある折れ線を、円弧の区間を 5 度ごとの点に分けた点列にする */
export function bulgePoints(vs: ArrayLike<{ point: Point2D; bulge: number }>, closed: boolean): Point2D[] {
  const n = vs.length, kk = k();
  const bytes = n * 24, p = kk.alloc8(bytes) >>> 0;
  try {
    const a = new Float64Array(kk.memory.buffer, p, 3 * n);
    for (let i = 0; i < n; i++) { const v = vs[i]; a[3 * i] = v.point.x; a[3 * i + 1] = v.point.y; a[3 * i + 2] = v.bulge; }
    kk.cad_bulge_points(p, n, closed ? 1 : 0);
  } finally { kk.free8(p, bytes); }
  return done(kk, F => { const out: Point2D[] = []; for (let i = 0; i + 1 < F.length; i += 2) out.push(new Point2D(F[i], F[i + 1])); return out; });
}
/** 縦横の尺度が違う置き方の線形の部分 (a b; c d) で、向き rotDeg (度) の文字を写したときの向き (度)・高さの倍率 hk・幅係数の倍率 wk・基線の伸び uk */
export function textAffine(rotDeg: number, a: number, b: number, c: number, d: number) {
  const kk = k();
  kk.cad_text_affine(rotDeg, a, b, c, d);
  return done(kk, F => ({ rot: F[0], hk: F[1], wk: F[2], uk: F[3] }));
}
/** 楕円 (中心 + u cos t + v sin t) に線形の変換 (a b; c d) を掛けた楕円を、CadEllipse の形 (長軸の端・短軸の比・媒介変数の範囲) で */
export function linearEllipse(ux: number, uy: number, vx: number, vy: number, sp: number, ep: number, a: number, b: number, c: number, d: number) {
  const kk = k();
  kk.cad_linear_ellipse(ux, uy, vx, vy, sp, ep, a, b, c, d);
  return done(kk, F => ({ mx: F[0], my: F[1], ratio: F[2], sp: F[3], ep: F[4] }));
}

/**
 * 【追加 0.11052】ブロックの展開で図形 1 つの形を置く先へ (rust/kernels の cad_geom.rs の cad_place)。pl は置き方 [基点 x, y, 倍率 x, y,
 * 挿入点 x, y, 回転 (度)]、data は種類ごとの数 (並びは cad_place の説明)。答えは写した配列
 */
export function place(kind: number, pl: ArrayLike<number>, data: ArrayLike<number>): Float64Array {
  const kk = k(), n = 7 + data.length, bytes = n * 8, p = kk.alloc8(bytes) >>> 0;
  try {
    const a = new Float64Array(kk.memory.buffer, p, n);
    for (let i = 0; i < 7; i++) a[i] = pl[i];
    for (let i = 0; i < data.length; i++) a[7 + i] = data[i];
    kk.cad_place(kind, p, n);
  } finally { kk.free8(p, bytes); }
  return done(kk, F => F.slice());
}
/** 【追加 0.11052】点の列を置く先へ (place の種類 0) */
export function placePoints(pl: ArrayLike<number>, pts: readonly Point2D[]): Point2D[] {
  const d = new Float64Array(pts.length * 2);
  for (let i = 0; i < pts.length; i++) { d[2 * i] = pts[i].x; d[2 * i + 1] = pts[i].y; }
  const F = place(0, pl, d), out: Point2D[] = [];
  for (let i = 0; i + 1 < F.length; i += 2) out.push(new Point2D(F[i], F[i + 1]));
  return out;
}
/** 【追加 0.11113】ビューポートの切り抜きの形を点の列に (rust/kernels の cad_geom.rs の cad_vp_clip。並びはそちらの説明)。
 * src は種類 0 の入力の点 (答えに同じ物を使う)。3 点に足りなければ null */
export function vpClip(kind: number, data: ArrayLike<number>, src: readonly Point2D[] = []): Point2D[] | null {
  const kk = k(), n = data.length, bytes = Math.max(8, n * 8), p = kk.alloc8(bytes) >>> 0;
  try {
    const a = new Float64Array(kk.memory.buffer, p, n);
    for (let i = 0; i < n; i++) a[i] = data[i];
    kk.cad_vp_clip(kind, p, n);
  } finally { kk.free8(p, bytes); }
  return done(kk, F => {
    if (!F[0]) return null;
    const out: Point2D[] = [];
    for (let i = 0, j = 1; i < F[0]; i++, j += 3) out.push(F[j] ? src[F[j] - 1] : new Point2D(F[j + 1], F[j + 2]));
    return out;
  });
}
/** 【追加 0.11182】寸法のブロックを展開して足した文字の重なりの判定 (rust/kernels の cad_dim.rs の cad_dim_dedupe)。
 *  文字ごとに位置・高さ (0.001 以上にした値)・消してよいか・文を渡し、消す文字の番号を返す */
export function dimDedupe(px: Float64Array, py: Float64Array, hh: Float64Array, can: Uint8Array, str: string[]): number[] {
  const n = px.length, kk = k();
  let sl = 0;
  for (const s of str) sl += s.length;
  const nb = Math.max(8, n * 48), sb = Math.max(8, sl * 2), dp = kk.alloc8(nb) >>> 0, sp = kk.alloc8(sb) >>> 0;
  try {
    const D = new Float64Array(kk.memory.buffer, dp, n * 6), S = new Uint16Array(kk.memory.buffer, sp, sl);
    let q = 0;
    for (let i = 0; i < n; i++) {
      const s = str[i];
      D.set([px[i], py[i], hh[i], can[i], q, s.length], i * 6);
      for (let j = 0; j < s.length; j++) S[q + j] = s.charCodeAt(j);
      q += s.length;
    }
    kk.cad_dim_dedupe(dp, n, sp, sl);
  } finally { kk.free8(dp, nb); kk.free8(sp, sb); }
  return done(kk, F => Array.from(F));
}

/** 【追加 0.11221】寸法のブロックに入れる文 (rust/kernels の cad_dim.rs の cad_dim_fill)。定義点の初めの 2 つと寸法の文から、
 *  測った値 (整数か小数 4 桁) を入れた文を返す。何もしない寸法 (空白 1 つ) は null */
export function dimFillText(x0: number, y0: number, x1: number, y1: number, text: string): string | null {
  const kk = k(), tb = Math.max(8, text.length * 2), tp = kk.alloc8(tb) >>> 0;
  let S = '';
  try {
    const T = new Uint16Array(kk.memory.buffer, tp, text.length);
    for (let i = 0; i < text.length; i++) T[i] = text.charCodeAt(i);
    kk.cad_dim_fill(x0, y0, x1, y1, tp, text.length);
    const rp = kk.result_ptr() >>> 0, rn = kk.result_len() >>> 0, R = new Uint8Array(kk.memory.buffer, rp, rn);
    for (let i = 0; i + 1 < rn; i += 2) S += String.fromCharCode(R[i] | (R[i + 1] << 8));
    kk.result_clear();
  } finally { kk.free8(tp, tb); }
  return done(kk, F => (F[0] === 1 ? S : null));
}
/** 【追加 0.11221】寸法の文字の高さの見積り (cad_dim.rs の cad_dim_text_h)。mh = MTEXT の高さの並び、ln = 線の始点と終点 (4 つずつ) */
export function dimTextHeight(mh: number[], ln: number[]): number {
  const n = 1 + mh.length + ln.length, kk = k(), nb = n * 8, dp = kk.alloc8(nb) >>> 0;
  try {
    const D = new Float64Array(kk.memory.buffer, dp, n);
    D[0] = mh.length; D.set(mh, 1); D.set(ln, 1 + mh.length);
    kk.cad_dim_text_h(dp, n);
  } finally { kk.free8(dp, nb); }
  return done(kk, F => F[0]);
}
/** 【追加 0.11481】押し出しの向き (OCS) の当てはめ (rust/kernels の cad_geom.rs の cad_ocs。並びはそちらの説明)。答えの頭は 0 変えない・1 裏返した・2 線形で写した */
export function cadOcs(kind: number, op: number, p: ArrayLike<number>, data: ArrayLike<number>): Float64Array {
  const kk = k(), n = 7 + data.length, bytes = n * 8, ptr = kk.alloc8(bytes) >>> 0;
  try {
    const a = new Float64Array(kk.memory.buffer, ptr, n);
    a[0] = op;
    for (let i = 0; i < 6; i++) a[1 + i] = p[i];
    for (let i = 0; i < data.length; i++) a[7 + i] = data[i];
    kk.cad_ocs(kind, ptr, n);
  } finally { kk.free8(ptr, bytes); }
  return done(kk, F => F.slice());
}
/** 【追加 0.11511】3DFACE の辺 (0)・3D メッシュ (1)・画像の枠 (2) (cad_mesh)。並びは cad_geom.rs の cad_mesh */
export function cadMesh(kind: number, data: ArrayLike<number>): Float64Array {
  const kk = k(), n = data.length, bytes = Math.max(8, n * 8), ptr = kk.alloc8(bytes) >>> 0;
  try {
    new Float64Array(kk.memory.buffer, ptr, n).set(data);
    kk.cad_mesh(kind, ptr, n);
  } finally { kk.free8(ptr, bytes); }
  return done(kk, F => F.slice());
}
/** 【追加 0.11521】列・行に並べる挿入 (DXF の配列の INSERT・DWG の MINSERT) の挿入点 [(x, y) …] (cad_minsert。列・行は 1,024 まで、行が外側) */
export function minsertPoints(x: number, y: number, rot: number, dx: number, dy: number, cols: number, rows: number): Float64Array {
  const kk = k();
  kk.cad_minsert(x, y, rot, dx, dy, cols, rows);
  return done(kk, F => F.slice());
}
/** 【追加 0.11481】任意軸のアルゴリズムの線形の部分 (a b; c d) (cad_ocs_matrix) */
export function ocsMatrix(nx: number, ny: number, nz: number) {
  const kk = k();
  kk.cad_ocs_matrix(nx, ny, nz);
  return done(kk, F => ({ a: F[0], b: F[1], c: F[2], d: F[3] }));
}
/** 【追加 0.11481】法線が下向きのだ円弧のパラメーター (cad_ellipse_params) */
export function ellipseParams(sp: number, ep: number, nz: number): [number, number] {
  const kk = k();
  kk.cad_ellipse_params(sp, ep, nz);
  return done(kk, F => [F[0], F[1]]);
}
