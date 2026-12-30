// 【試験のため 0.11944】0.11943 の src/cad-engine/cad-curves.ts を凍結したもの (読み込みの道だけ直した)。計算は rust/kernels の cad_flat.rs に移した
// 【移動 0.1010】CAD の曲線と楕円を図形にする小道具。0.1009 までは cad-engine/dgn-v7.ts にあった (中身は同じ)。
// DGN V7・V8 と DWF が使う (どれかの形式の読み取りに置くと、ほかの形式がその読み取りを丸ごと読むことになるため分けた)。
import { CadArc, CadCircle, CadEllipse, CadEntity, CadPolyline, EntityProperties, Point2D } from '../../../../src/cad-engine/common/model';

type Xy = [number, number];
const TAU = Math.PI * 2;

/** 【変更 0.592】型 11 の曲線。頂点の最初の 2 個と最後の 2 個は端の向きを決める控え。残りの点を通る滑らかな線にする (カトマル・ロムで近似) */
export function cadCurvePoints(p: Xy[]): Xy[] {
  if (p.length < 6) return p;
  const out: Xy[] = [p[2]];
  for (let i = 2; i < p.length - 3; i++) {
    const p0 = p[i - 1], p1 = p[i], p2 = p[i + 1], p3 = p[i + 2];
    for (let k = 1; k <= 8; k++) {
      const t = k / 8, t2 = t * t, t3 = t2 * t;
      const f = (c: 0 | 1) => 0.5 * (2 * p1[c] + (p2[c] - p0[c]) * t + (2 * p0[c] - 5 * p1[c] + 4 * p2[c] - p3[c]) * t2 + (3 * p1[c] - p0[c] - 3 * p2[c] + p3[c]) * t3);
      out.push([f(0), f(1)]);
    }
  }
  return out;
}

/** 【追加 0.586】中心 c、t=0 の方向 u、t=90° の方向 v の楕円 (start・sweep は度の媒介変数) を図形にする。DWF も使う */
export interface CadEllipseGeom { c: Xy; ux: number; uy: number; vx: number; vy: number; start: number; sweep: number; }
// 楕円を点の並びにする。全周を 128 等分する細かさで、開きの角に比べた数 (最少 4) の区間に分ける
export function cadEllipsePoints(g: CadEllipseGeom) {
  const n = Math.max(4, Math.ceil(Math.abs(g.sweep) / 360 * 128)), pts: Xy[] = [];
  for (let i = 0; i <= n; i++) {
    const t = (g.start + g.sweep * i / n) * Math.PI / 180, cs = Math.cos(t), sn = Math.sin(t);
    pts.push([g.c[0] + g.ux * cs + g.vx * sn, g.c[1] + g.uy * cs + g.vy * sn]);
  }
  return pts;
}
// 楕円の形を図形にする: 2 つの軸が直交して長さが等しければ円・円弧、直交する全周なら楕円、それ以外 (楕円弧・斜めに潰れた楕円) は折れ線
export function cadEllipseEntity(g: CadEllipseGeom, props: EntityProperties): CadEntity | null {
  const lu = Math.hypot(g.ux, g.uy), lv = Math.hypot(g.vx, g.vy), dot = g.ux * g.vx + g.uy * g.vy, det = g.ux * g.vy - g.uy * g.vx;
  const big = Math.max(lu, lv), full = Math.abs(g.sweep) >= 360 - 1e-9;
  const perp = Math.abs(dot) <= big * big * 1e-9;
  const center = new Point2D(g.c[0], g.c[1]);
  if (perp && big > 0 && Math.abs(lu - lv) <= big * 1e-9) {
    // 円・円弧。Y が反転していれば角度の向きも逆になる
    if (full) return new CadCircle(center, lu, props);
    const rot = Math.atan2(g.uy, g.ux) * 180 / Math.PI, sgn = det >= 0 ? 1 : -1;
    const a0 = rot + sgn * g.start, a1 = a0 + sgn * g.sweep;
    return a1 >= a0 ? new CadArc(center, lu, a0, a1, props) : new CadArc(center, lu, a1, a0, props);
  }
  if (perp && big > 0 && full) {
    const major = lu >= lv ? new Point2D(g.ux, g.uy) : new Point2D(g.vx, g.vy);
    return new CadEllipse(center, major, Math.min(lu, lv) / big, 0, TAU, props);
  }
  // 楕円弧と、斜めに潰れた楕円は折線で描く
  // 【変更 0.9531】点は cadEllipsePoints と同じ式で、座標の組の並びを作らずに頂点にする (0.9521 までは並び・選り分けの写し・頂点と 3 回作った)
  const n = Math.max(4, Math.ceil(Math.abs(g.sweep) / 360 * 128)), vs: CadPolyline['verticesArr'] = [];
  for (let i = 0; i <= n; i++) {
    const t = (g.start + g.sweep * i / n) * Math.PI / 180, cs = Math.cos(t), sn = Math.sin(t);
    const x = g.c[0] + g.ux * cs + g.vx * sn, y = g.c[1] + g.uy * cs + g.vy * sn;
    if (Number.isFinite(x) && Number.isFinite(y)) vs.push(new CadPolyline.Vertex(new Point2D(x, y)));
  }
  return vs.length < 2 ? null : new CadPolyline(vs, full, props);
}
