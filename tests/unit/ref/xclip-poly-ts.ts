// 【凍結 0.11004】0.11003 (32a3f0d) の src/cad-engine/xclip.ts の xclipPolygon の写し (import の置き場以外そのまま)。本体からは使わず、直さない。
// 本体は rust/kernels の cad_geom.rs の xclip_polygon。
import { Point2D } from '../../../src/cad-engine/common/model';

/** 境界の点 (切り抜いたときの図面の座標) と、図面 → ブロックの座標の 4×3 の行列 (行ごと) から、ブロックの座標の多角形を作る */
export function xclipPolygon(pts: Array<[number, number]>, inv: number[]): Point2D[] | null {
  if (pts.length < 2 || inv.length < 12 || !inv.every(Number.isFinite) || !pts.every(p => Number.isFinite(p[0]) && Number.isFinite(p[1]))) return null;
  const ring = pts.length === 2 ? [pts[0], [pts[1][0], pts[0][1]], pts[1], [pts[0][0], pts[1][1]]] as Array<[number, number]> : pts.slice();
  const out = ring.map(([x, y]) => new Point2D(inv[0] * x + inv[1] * y + inv[3], inv[4] * x + inv[5] * y + inv[7]));
  if (out.length > 3 && out[0].x === out[out.length - 1].x && out[0].y === out[out.length - 1].y) out.pop();
  return out.length >= 3 ? out : null;
}
