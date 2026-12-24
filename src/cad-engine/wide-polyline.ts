// 【追加 0.616】幅のある折れ線 (DXF の LWPOLYLINE の 40・41・43、POLYLINE の 40・41、DWG の LWPOLYLINE の幅) を塗りの帯にする。
// AutoCAD は頂点ごとの開始幅・終了幅の帯を塗りつぶして描く。0.615 までは幅を読み捨てて細い線で描いていた。
// 折れ線の幅は CadPolyline に持たせず、読むときに塗り (CadSolid) の並びへ展開する。ブロックの拡大・回転・印刷はそのまま効く。
// 決まり (幅 0 の頂点は線、先細り、曲がり角の接ぎ) は AutoCAD の見え方と cad-viewer 系の更新履歴の失敗の型を参考にした。コードは写していない。
// 【変更 0.11261】区間に分ける (円弧を刻む)・左右の端と曲がり角の接ぎの計算は rust/kernels の cad_geom.rs (cad_wide_pl) に移した。
//   ここは頂点を渡し、返った点から塗り (CadSolid) と線を作るだけ。0.11222 までの写しは tests/unit/ref/wide-polyline-ts.ts
import { kernelsF64, openKernels } from '../common/kernels';
import type { KernelsExports } from '../common/kernels';
import { CadPolyline, CadSolid, Point2D } from './model';
import type { CadEntity, EntityProperties } from './model';

/** 幅つきの頂点。sw は次の頂点へ向かう帯の始まりの幅、ew は終わりの幅 */
export interface WideVertex { x: number; y: number; bulge: number; sw: number; ew: number; }

/** 幅が 1 つでも正なら true */
export function hasWidth(vs: WideVertex[]): boolean {
  for (const v of vs) if (v.sw > 0 || v.ew > 0) return true;
  return false;
}

let K: KernelsExports | null = null;
/** 幅のある折れ線を、塗りの帯 (幅の無い区間は 2 点の折れ線) の並びにする。幅が無ければ null */
export function expandWidePolyline(vs: WideVertex[], closed: boolean, props: EntityProperties): CadEntity[] | null {
  if (!hasWidth(vs)) return null;
  const kk = (K ??= openKernels()), n = vs.length, nb = Math.max(8, n * 40), p = kk.alloc8(nb) >>> 0;
  let F: Float64Array;
  try {
    const D = new Float64Array(kk.memory.buffer, p, n * 5);
    for (let i = 0; i < n; i++) { const v = vs[i]; D[i * 5] = v.x; D[i * 5 + 1] = v.y; D[i * 5 + 2] = v.bulge; D[i * 5 + 3] = v.sw; D[i * 5 + 4] = v.ew; }
    kk.cad_wide_pl(p, n, closed ? 1 : 0);
    F = kernelsF64(kk).slice();
    kk.f64_free();
  } finally { kk.free8(p, nb); }
  if (kk.memory.buffer.byteLength > 32 << 20) K = null;
  if (F[0] !== 1) return null;
  const out: CadEntity[] = [];
  const P = (i: number) => new Point2D(F[i], F[i + 1]);   // 並びの i からの点
  for (let i = 1; i < F.length;) {
    if (F[i] === 0) { out.push(new CadPolyline([new CadPolyline.Vertex(P(i + 1)), new CadPolyline.Vertex(P(i + 3))], false, props)); i += 5; }
    else { out.push(new CadSolid(P(i + 1), P(i + 3), P(i + 5), P(i + 7), props)); i += 9; }   // CadSolid は p1,p2,p4,p3 の順に描く (SOLID の頂点順)
  }
  return out;
}
