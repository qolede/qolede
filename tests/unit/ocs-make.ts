// 【追加 0.11531】押し出しの向き (OCS) の試験の道具 (乱数の図形と、値を並べた文字)。0.11481 の ocs-11481.test.ts から分けた (中身は同じ)。
//   種は ocsSeed で置く (ocs-11481・flip-codes-11531 が使う)
import { CadArc, CadCircle, CadEntity, CadHatch, CadInsert, CadLine, CadMtext, CadPolyline, CadSolid, CadText, EntityProperties, Point2D } from '../../src/cad-engine/common/model';

let seed = 0;
export function ocsSeed(s: number) { seed = s >>> 0; }
export const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed >>> 8; };
export const pick = <T,>(a: readonly T[]): T => a[rnd() % a.length];
export const fr = () => rnd() / 2 ** 24;
export const ODD = [0, -0, NaN, Infinity, -Infinity, 1e300, -1e-300, 1e20, -1e20];
export const num = (s = 100) => (rnd() % 20 === 0 ? pick(ODD) : (fr() - 0.5) * 2 * s);
export const props = EntityProperties.of('0', '0', '#000000', 'CONTINUOUS', 0.25);

/** 同じ乱数で 2 つ作れるよう、図形を作る手順を返す */
export function maker(): () => CadEntity {
  const k = rnd() % 10, P = () => new Point2D(num(), num());
  switch (k) {
    case 0: { const a = P(), b = P(); return () => new CadLine(new Point2D(a.x, a.y), new Point2D(b.x, b.y), props); }
    case 1: { const c = P(), r = Math.abs(num(50)), sa = num(400), ea = num(400), cw = rnd() % 2 === 0; return () => new CadArc(new Point2D(c.x, c.y), r, sa, ea, props, cw); }
    case 2: { const c = P(), r = num(50); return () => new CadCircle(new Point2D(c.x, c.y), r, props); }
    case 3: {
      const n = rnd() % 6, vs = Array.from({ length: n }, () => [num(), num(), rnd() % 3 === 0 ? 0 : rnd() % 5 === 0 ? pick([NaN, -0, 1e9, -1]) : (fr() - 0.5) * 3]);
      const closed = rnd() % 2 === 0, seg = rnd() % 3 === 0;
      return () => { const p = new CadPolyline(vs.map(v => new CadPolyline.Vertex(new Point2D(v[0], v[1]), v[2])), closed, props); if (seg) p.segDash = true; return p; };
    }
    case 4: { const q = [P(), P(), P(), P()]; return () => new CadSolid(new Point2D(q[0].x, q[0].y), new Point2D(q[1].x, q[1].y), new Point2D(q[2].x, q[2].y), new Point2D(q[3].x, q[3].y), props); }
    case 5: { const p = P(), sx = num(3), sy = num(3), rot = rnd() % 8 === 0 ? (undefined as unknown as number) : num(400); return () => new CadInsert('B', new Point2D(p.x, p.y), sx, sy, rot, props); }
    case 6: {
      const p = P(), al = rnd() % 2 ? P() : null, h = num(10), rot = rnd() % 8 === 0 ? 0 : num(400), wf = rnd() % 6 === 0 ? pick([0, NaN]) : num(2), mir = rnd() % 3 === 0 ? pick([2, 4, 6, 1.5, -3]) : undefined;
      return () => { const t = new CadText(new Point2D(p.x, p.y), h, 'A', rot, wf, '', 0, 0, al && new Point2D(al.x, al.y), props); if (mir !== undefined) t.mirror = mir; return t; };
    }
    case 7: {
      const loops = Array.from({ length: rnd() % 3 }, () => Array.from({ length: rnd() % 5 }, () => [num(), num()]));
      const ang = rnd() % 5 === 0 ? (undefined as unknown as number) : num(400), grad = rnd() % 3 === 0 ? num(400) : null, paper = rnd() % 2 === 0;
      const pl = rnd() % 3 === 0 ? null : Array.from({ length: rnd() % 3 }, () => ({ a: num(400), x: num(), y: num(), dx: num(5), dy: num(5), dash: Array.from({ length: rnd() % 4 }, () => num(3)) }));
      return () => {
        const h = new CadHatch(loops.map(l => l.map(q => new Point2D(q[0], q[1]))), 0, 'ANSI31', ang, 1, props);
        h.ang = ang;
        if (grad !== null) h.grad = { ang: grad } as never;
        if (paper) h.patPaper = true;
        if (pl) h.patLines = pl.map(l => ({ ...l, dash: l.dash.slice() }));
        return h;
      };
    }
    case 8: return () => new CadMtext(new Point2D(1, 2), 3, 'x', 0, 0, 0, 1, '', props);
    default: { const c = P(); return () => new CadCircle(new Point2D(c.x, c.y), 1, props); }
  }
}
/** 値を並べた文字 (-0 と NaN を区別する) */
export function ser(v: unknown, depth = 0): string {
  if (typeof v === 'number') return Object.is(v, -0) ? '-0' : String(v);
  if (v === null || v === undefined || typeof v !== 'object') return String(v);
  if (depth > 6) return '…';
  if (Array.isArray(v)) return '[' + v.map(x => ser(x, depth + 1)).join(',') + ']';
  const o = v as Record<string, unknown>;
  return (v.constructor?.name || '') + '{' + Object.keys(o).filter(k => k !== '_props').sort().map(k => k + ':' + ser(o[k], depth + 1)).join(',') + '}';
}
