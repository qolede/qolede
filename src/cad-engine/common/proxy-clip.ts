// 【追加 0.14321】代理図形の切り抜き (仕様書 29 章の型 27・28)。境界の多角形の内側に残る部分だけを作る。
// 線・円弧・折れ線は折れ線にして線分ごとに切る。文字は置く点が内側なら残す。塗りは頂点がすべて内側なら残し、そうでなければ輪郭を切って線で描く。
import { CadArc, CadCircle, CadHatch, CadLine, CadPolyline, CadText, CadXline, Point2D } from './model';
import type { CadEntity, EntityProperties } from './model';

export function insidePoly(x: number, y: number, poly: Point2D[]): boolean {   // 点が多角形の内側か (偶奇の規則)
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a.y > y) !== (b.y > y) && x < (b.x - a.x) * (y - a.y) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
}

/* 線分 a-b の多角形の内側の部分 (0〜1 の範囲の組) */
function inside(a: Point2D, b: Point2D, poly: Point2D[]): [number, number][] {
  const dx = b.x - a.x, dy = b.y - a.y, t = [0, 1];
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const p = poly[j], ex = poly[i].x - p.x, ey = poly[i].y - p.y, d = dx * ey - dy * ex;
    if (!d) continue;
    const s = ((p.x - a.x) * ey - (p.y - a.y) * ex) / d, u = ((p.x - a.x) * dy - (p.y - a.y) * dx) / d;
    if (s > 0 && s < 1 && u >= 0 && u <= 1) t.push(s);
  }
  t.sort((m, n) => m - n);
  const out: [number, number][] = [];
  for (let i = 0; i + 1 < t.length; i++) {
    const m = (t[i] + t[i + 1]) / 2;
    if (t[i + 1] - t[i] > 1e-12 && insidePoly(a.x + dx * m, a.y + dy * m, poly)) out.push([t[i], t[i + 1]]);
  }
  return out;
}

/* 折れ線の点の列を、すべての境界の内側に残る線の列に切る */
function clipPath(path: Point2D[], clips: Point2D[][]): Point2D[][] {
  let paths = [path];
  for (const poly of clips) {
    const next: Point2D[][] = [];
    for (const p of paths) {
      let cur: Point2D[] | null = null;
      for (let i = 0; i + 1 < p.length; i++) {
        const a = p[i], b = p[i + 1];
        const at = (s: number) => (s === 0 ? a : s === 1 ? b : new Point2D(a.x + (b.x - a.x) * s, a.y + (b.y - a.y) * s));
        const parts = inside(a, b, poly);
        if (!parts.length) cur = null;
        for (const [s, e] of parts) {
          if (cur && s === 0) cur.push(at(e));
          else { cur = [at(s), at(e)]; next.push(cur); }
          if (e !== 1) cur = null;
        }
      }
    }
    paths = next;
  }
  return paths;
}

function arcPath(c: Point2D, r: number, a0: number, a1: number): Point2D[] {   // 円弧 (度、反時計回り) を点の列に
  let sweep = (a1 - a0) % 360;
  if (sweep <= 0) sweep += 360;
  const n = Math.max(2, Math.ceil(sweep / 4)), out: Point2D[] = [];
  for (let i = 0; i <= n; i++) {
    const a = (a0 + sweep * i / n) * Math.PI / 180;
    out.push(new Point2D(c.x + r * Math.cos(a), c.y + r * Math.sin(a)));
  }
  return out;
}

/* 膨らみつきの折れ線を点の列に (膨らみ = 弧の中心角の 4 分の 1 の正接) */
function polyPath(e: CadPolyline): Point2D[] {
  const v = e.vertices(), n = v.length, out: Point2D[] = [];
  const m = e.closed() ? n : n - 1;
  for (let i = 0; i < m; i++) {
    const a = v[i].point, b = v[(i + 1) % n].point, k = v[i].bulge;
    if (!out.length) out.push(a);
    const dx = b.x - a.x, dy = b.y - a.y;
    if (k && (dx || dy)) {
      const th = 4 * Math.atan(k), h = (1 - k * k) / (4 * k);
      const cx = (a.x + b.x) / 2 - dy * h, cy = (a.y + b.y) / 2 + dx * h;
      const r = Math.hypot(a.x - cx, a.y - cy), s = Math.atan2(a.y - cy, a.x - cx), steps = Math.max(2, Math.ceil(Math.abs(th) / (Math.PI / 45)));
      for (let j = 1; j < steps; j++) out.push(new Point2D(cx + r * Math.cos(s + th * j / steps), cy + r * Math.sin(s + th * j / steps)));
    }
    out.push(b);
  }
  return out;
}

export function clipProxyEntity(e: CadEntity, clips: Point2D[][]): CadEntity[] {
  const props = e.properties() as EntityProperties;
  const lines = (path: Point2D[]) => clipPath(path, clips).map(p => (p.length === 2
    ? new CadLine(p[0], p[1], props) as CadEntity
    : new CadPolyline(p.map(q => new CadPolyline.Vertex(q, 0)), false, props)));
  const keep = (p: Point2D) => clips.every(c => insidePoly(p.x, p.y, c));
  if (e instanceof CadText) return keep(e.position()) ? [e] : [];
  let path: Point2D[];
  if (e instanceof CadLine) path = [e.start(), e.end()];
  else if (e instanceof CadCircle) path = arcPath(e.center(), e.radius(), 0, 360);
  else if (e instanceof CadArc) path = arcPath(e.center(), e.radius(), e.startAngle(), e.endAngle());
  else if (e instanceof CadPolyline) path = polyPath(e);
  else if (e instanceof CadXline) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;   // 【変更 0.14371】頂点が多い切り抜きで Math.min(...) があふれないように
    for (const p of clips[0]) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
    const b = e.base, d = e.dir, len = Math.hypot(d.x, d.y) || 1;
    const far = Math.hypot(b.x - x0, b.y - y0) + Math.hypot(x1 - x0, y1 - y0);
    const at = (s: number) => new Point2D(b.x + d.x / len * s, b.y + d.y / len * s);
    path = [e.ray ? b : at(-far), at(far)];
  } else if (e instanceof CadHatch) {
    const loop = e.boundariesArr[0] as Point2D[];
    if (loop.every(keep)) return [e];
    path = [...loop, loop[0]];
  } else return [e];
  return lines(path);
}
