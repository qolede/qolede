// 【凍結 0.11051】0.11004 (5adf7c0) の src/cad-engine/post-process.ts の DocumentPostProcessor.textAffine・linearEllipse・bulgePoints の写し
// (static を外して export にした以外そのまま)。本体からは使わず、直さない。本体は rust/kernels の cad_geom.rs (src/cad-engine/common/geom.ts)。
import { Point2D } from '../../../src/cad-engine/common/model';

export const Ref = {
  textAffine(rotDeg: number, a: number, b: number, c: number, d: number) {
    const t = rotDeg * Math.PI / 180, ct = Math.cos(t), st = Math.sin(t);
    const Ux = a * ct + b * st, Uy = c * ct + d * st;
    const uk = Math.hypot(Ux, Uy) || 1e-300, det = Math.abs(a * d - b * c);
    const hk = det / uk;
    return { rot: Math.atan2(Uy, Ux) * 180 / Math.PI, hk, wk: hk > 0 ? uk / hk : 1, uk };
  },
  linearEllipse(ux: number, uy: number, vx: number, vy: number, sp: number, ep: number, a: number, b: number, c: number, d: number) {
    const Ux = a * ux + b * uy, Uy = c * ux + d * uy, Vx = a * vx + b * vy, Vy = c * vx + d * vy;
    const t0 = 0.5 * Math.atan2(2 * (Ux * Vx + Uy * Vy), (Ux * Ux + Uy * Uy) - (Vx * Vx + Vy * Vy));
    const c0 = Math.cos(t0), s0 = Math.sin(t0);
    let px = Ux * c0 + Vx * s0, py = Uy * c0 + Vy * s0, qx = -Ux * s0 + Vx * c0, qy = -Uy * s0 + Vy * c0;
    let a0 = sp - t0, a1 = ep - t0;
    if (Math.hypot(qx, qy) > Math.hypot(px, py)) {   // 短い方が先に来たら、長い方を長軸にして π/2 ずらす
      const tx = px, ty = py; px = qx; py = qy; qx = -tx; qy = -ty;
      a0 -= Math.PI / 2; a1 -= Math.PI / 2;
    }
    const len = Math.hypot(px, py), ratio = len > 0 ? Math.hypot(qx, qy) / len : 1;
    if (px * qy - py * qx < 0) { const t = a0; a0 = -a1; a1 = -t; }   // 裏返し
    return { mx: px, my: py, ratio, sp: a0, ep: a1 };
  },
  bulgePoints(vs: Array<{ point: Point2D; bulge: number }>, closed: boolean): Point2D[] {
    const out: Point2D[] = [];
    const n = vs.length;
    for (let i = 0; i < n; i++) {
      const a = vs[i].point;
      out.push(a);
      if (i === n - 1 && !closed) break;
      const b = vs[(i + 1) % n].point, bu = vs[i].bulge;
      if (!bu) continue;
      const th = 4 * Math.atan(bu), dx = b.x - a.x, dy = b.y - a.y, ch = Math.hypot(dx, dy);
      if (!(ch > 0)) continue;
      const r = ch / (2 * Math.sin(Math.abs(th) / 2)), hmid = r * Math.cos(Math.abs(th) / 2) * Math.sign(bu);
      const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, cx = mx - dy / ch * hmid, cy = my + dx / ch * hmid;
      const st = Math.atan2(a.y - cy, a.x - cx), k = Math.max(2, Math.ceil(Math.abs(th) / (5 * Math.PI / 180)));
      for (let j = 1; j < k; j++) { const t = st + th * j / k; out.push(new Point2D(cx + r * Math.cos(t), cy + r * Math.sin(t))); }
    }
    if (closed && n > 0) out.push(vs[0].point);
    return out;
  },
};
