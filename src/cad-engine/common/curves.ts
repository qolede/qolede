// 【移動 0.1010】CAD の曲線と楕円を図形にする小道具。0.1009 までは cad-engine/dgn-v7.ts にあった (中身は同じ)。
// 【変更 0.11944】点と図形の種類の計算は rust/kernels の common/flat.rs (cad_curve_pts・cad_ellipse_pts・cad_ellipse_ent)。ここは答えから図形の物を作るだけ。
// DGN V7・V8 と DWF が使う (どれかの形式の読み取りに置くと、ほかの形式がその読み取りを丸ごと読むことになるため分けた)。
import { takeF64, withKernels, f64Bytes } from '../../common/wasm/kernels';
import { CadArc, CadCircle, CadEllipse, CadEntity, CadPolyline, EntityProperties, Point2D } from './model';

type Xy = [number, number];   // 点 [x, y]
const TAU = Math.PI * 2;

/* 【変更 0.592】型 11 の曲線。頂点の最初の 2 個と最後の 2 個は端の向きを決める控え。残りの点を通る滑らかな線にする (カトマル・ロムで近似) */
export function cadCurvePoints(p: Xy[]): Xy[] {
  if (p.length < 6) return p;
  return pairs(withKernels((k, put) => { k.cad_curve_pts(put(f64Bytes(p.flat())).ptr, p.length); return takeF64(k); }));
}
// 数の並び (x, y…) を組にする
function pairs(o: Float64Array): Xy[] { const out: Xy[] = []; for (let i = 0; i < o.length; i += 2) out.push([o[i], o[i + 1]]); return out; }

/* 【追加 0.586】中心 c、t=0 の方向 u、t=90° の方向 v の楕円 (start・sweep は度の媒介変数) を図形にする。DWF も使う */
export interface CadEllipseGeom { c: Xy; ux: number; uy: number; vx: number; vy: number; start: number; sweep: number; }
const geomBytes = (g: CadEllipseGeom) => f64Bytes([g.c[0], g.c[1], g.ux, g.uy, g.vx, g.vy, g.start, g.sweep]);
// 楕円を点の並びにする。全周を 128 等分する細かさで、開きの角に比べた数 (最少 4) の区間に分ける
export function cadEllipsePoints(g: CadEllipseGeom) {
  return pairs(withKernels((k, put) => { k.cad_ellipse_pts(put(geomBytes(g)).ptr); return takeF64(k); }));
}
// 楕円の形を図形にする: 2 つの軸が直交して長さが等しければ円・円弧、直交する全周なら楕円、それ以外 (楕円弧・斜めに潰れた楕円) は折れ線
export function cadEllipseEntity(g: CadEllipseGeom, props: EntityProperties): CadEntity | null {
  const [kind, o] = withKernels((k, put) => { const r = k.cad_ellipse_ent(put(geomBytes(g)).ptr); return [r, r ? takeF64(k) : null] as const; });
  if (!o) return null;
  const center = new Point2D(g.c[0], g.c[1]);
  if (kind === 1) return new CadCircle(center, o[0], props);
  if (kind === 2) return new CadArc(center, o[0], o[1], o[2], props);
  if (kind === 3) return new CadEllipse(center, new Point2D(o[0], o[1]), o[2], 0, TAU, props);
  const vs: CadPolyline['verticesArr'] = [];
  for (let i = 1; i < o.length; i += 2) vs.push(new CadPolyline.Vertex(new Point2D(o[i], o[i + 1])));
  return new CadPolyline(vs, o[0] === 1, props);
}
