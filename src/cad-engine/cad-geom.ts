// =================================================================================================
// 【追加 0.11051】CAD の共通の後始末の形の計算 (rust/kernels/src/cad_geom.rs) を呼ぶ所。直すのは cad_geom.rs だけ。
//   bulgePoints・linearEllipse・textAffine は 0.11004 までの post-process.ts の DocumentPostProcessor の同じ名前の関数
//   (凍結した写しは tests/unit/ref/post-geom-ts.ts)。部品は自分だけのもの (openKernels) を使い回す。
// =================================================================================================
import { kernelsF64, openKernels } from '../common/kernels';
import type { KernelsExports } from '../common/kernels';
import { Point2D } from './model';

let K: KernelsExports | null = null;
function k(): KernelsExports {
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
