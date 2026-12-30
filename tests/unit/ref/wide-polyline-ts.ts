// 【凍結 0.11261】0.11222 の src/cad-engine/wide-polyline.ts の写し (import の位置だけ直した)。本体からは使わず、直さない。計算は rust/kernels の cad_geom.rs (cad_wide_pl)
// 【追加 0.616】幅のある折れ線 (DXF の LWPOLYLINE の 40・41・43、POLYLINE の 40・41、DWG の LWPOLYLINE の幅) を塗りの帯にする。
// AutoCAD は頂点ごとの開始幅・終了幅の帯を塗りつぶして描く。0.615 までは幅を読み捨てて細い線で描いていた。
// 折れ線の幅は CadPolyline に持たせず、読むときに塗り (CadSolid) の並びへ展開する。ブロックの拡大・回転・印刷はそのまま効く。
// 決まり (幅 0 の頂点は線、先細り、曲がり角の接ぎ) は AutoCAD の見え方と cad-viewer 系の更新履歴の失敗の型を参考にした。コードは写していない。
import { CadPolyline, CadSolid, Point2D } from '../../../src/cad-engine/common/model';
import type { CadEntity, EntityProperties } from '../../../src/cad-engine/common/model';

/** 幅つきの頂点。sw は次の頂点へ向かう帯の始まりの幅、ew は終わりの幅 */
export interface WideVertex { x: number; y: number; bulge: number; sw: number; ew: number; }

interface Seg { ax: number; ay: number; bx: number; by: number; w0: number; w1: number; }

const ARC_STEP = Math.PI / 18;   // 円弧の区間は 10 度ごとに刻む
const MITRE_MIN = -0.82;       // 折れ曲がりが急すぎる (約 145 度を超える) ときは接がずに別々に立てる (法線の内積がこれ未満)

/** 幅が 1 つでも正なら true */
export function hasWidth(vs: WideVertex[]): boolean {
  for (const v of vs) if (v.sw > 0 || v.ew > 0) return true;
  return false;
}

/** 頂点の列を、始点・終点・両端の幅を持つ小さな直線の列にする (円弧は刻む) */
function toSegments(vs: WideVertex[], closed: boolean): Seg[] {
  const out: Seg[] = [];
  const n = vs.length;
  const last = closed ? n : n - 1;
  for (let i = 0; i < last; i++) {
    const a = vs[i], b = vs[(i + 1) % n];
    if (!(Number.isFinite(a.x) && Number.isFinite(a.y) && Number.isFinite(b.x) && Number.isFinite(b.y))) continue;
    const dx = b.x - a.x, dy = b.y - a.y;
    if (Math.hypot(dx, dy) < 1e-12) continue;
    let pts: number[][] = [[a.x, a.y], [b.x, b.y]];
    if (Math.abs(a.bulge) > 1e-10) {
      const theta = 4 * Math.atan(a.bulge);                       // 中心角 (符号つき)
      const d = Math.hypot(dx, dy);
      const r = d / (2 * Math.sin(Math.abs(theta) / 2));
      const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      const h = r * Math.cos(theta / 2);                           // 弦の中点から中心まで
      const sgn = a.bulge > 0 ? 1 : -1;
      const cx = mx - sgn * h * dy / d, cy = my + sgn * h * dx / d;
      const sa = Math.atan2(a.y - cy, a.x - cx);
      const steps = Math.max(2, Math.ceil(Math.abs(theta) / ARC_STEP));
      pts = [];
      for (let k = 0; k <= steps; k++) {
        if (k === 0) { pts.push([a.x, a.y]); continue; }
        if (k === steps) { pts.push([b.x, b.y]); continue; }
        const ang = sa + theta * k / steps;
        pts.push([cx + r * Math.cos(ang), cy + r * Math.sin(ang)]);
      }
    }
    const m = pts.length - 1;
    for (let k = 0; k < m; k++) {
      out.push({
        ax: pts[k][0], ay: pts[k][1], bx: pts[k + 1][0], by: pts[k + 1][1],
        w0: a.sw + (a.ew - a.sw) * k / m, w1: a.sw + (a.ew - a.sw) * (k + 1) / m
      });
    }
  }
  return out;
}

/** 幅のある折れ線を、塗りの帯 (幅の無い区間は 2 点の折れ線) の並びにする。幅が無ければ null */
export function expandWidePolyline(vs: WideVertex[], closed: boolean, props: EntityProperties): CadEntity[] | null {
  if (!hasWidth(vs)) return null;
  const segs = toSegments(vs, closed);
  if (!segs.length) return null;
  const n = segs.length;
  // 各区間の単位の左法線
  const nx: number[] = [], ny: number[] = [];
  for (const s of segs) {
    const l = Math.hypot(s.bx - s.ax, s.by - s.ay);
    nx.push(-(s.by - s.ay) / l); ny.push((s.bx - s.ax) / l);
  }
  // 区間 j の終わりの角 (次の区間との継ぎ目) で、左右の端をどこに置くか
  // 返すのは [左x, 左y, 右x, 右y]
  const joint = (j: number, k: number, atEnd: boolean): number[] => {
    // atEnd: 区間 j の終わり。次の区間 k の始まりと接ぐ。k < 0 は継ぎ目なし
    const s = segs[j];
    const px = atEnd ? s.bx : s.ax, py = atEnd ? s.by : s.ay;
    const h = (atEnd ? s.w1 : s.w0) / 2;
    if (k >= 0) {
      const t = segs[k];
      const h2 = (atEnd ? t.w0 : t.w1) / 2;
      const dot = nx[j] * nx[k] + ny[j] * ny[k];
      if (Math.abs(h - h2) < 1e-9 * (1 + Math.abs(h)) && dot >= MITRE_MIN) {
        let mx = nx[j] + nx[k], my = ny[j] + ny[k];
        const ml = Math.hypot(mx, my);
        mx /= ml; my /= ml;
        const md = mx * nx[j] + my * ny[j];
        const sc = h / md;
        return [px + mx * sc, py + my * sc, px - mx * sc, py - my * sc];
      }
    }
    return [px + nx[j] * h, py + ny[j] * h, px - nx[j] * h, py - ny[j] * h];
  };
  const out: CadEntity[] = [];
  for (let j = 0; j < n; j++) {
    const s = segs[j];
    if (!(s.w0 > 0 || s.w1 > 0)) {
      out.push(new CadPolyline([new CadPolyline.Vertex(new Point2D(s.ax, s.ay)), new CadPolyline.Vertex(new Point2D(s.bx, s.by))], false, props));
      continue;
    }
    const prev = j > 0 ? j - 1 : (closed ? n - 1 : -1);
    const next = j < n - 1 ? j + 1 : (closed ? 0 : -1);
    // 始まりは前の区間の終わりと同じ点にする (前の区間から見た「終わり」の接ぎ)
    let a: number[];
    if (prev >= 0) {
      const t = segs[prev];
      const h1 = t.w1 / 2, h2 = s.w0 / 2;
      const dot = nx[prev] * nx[j] + ny[prev] * ny[j];
      if (Math.abs(h1 - h2) < 1e-9 * (1 + Math.abs(h1)) && dot >= MITRE_MIN) a = joint(prev, j, true);
      else a = joint(j, -1, false);
    } else a = joint(j, -1, false);
    const b = joint(j, next, true);
    // CadSolid は p1,p2,p4,p3 の順に描く (SOLID の頂点順)
    out.push(new CadSolid(new Point2D(a[0], a[1]), new Point2D(a[2], a[3]), new Point2D(b[0], b[1]), new Point2D(b[2], b[3]), props));
  }
  return out;
}
