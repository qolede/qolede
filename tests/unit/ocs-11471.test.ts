// 【追加 0.11471】押し出しの向き (OCS) で図形を写す計算 (applyOcs・ocsApply・flipOcs・ocsMatrix・ellipseParams) を rust/kernels の cad_geom.rs
//   (cad_ocs) に移した答え合わせ。凍結した前の TypeScript (tests/unit/ref/ocs-ts.ts) と乱数の図形 (線・円弧・円・折れ線 (ふくらみ)・SOLID・挿入・
//   文字 (合わせ点・鏡像)・ハッチング (グラデーション・模様の線の組・用紙の破線)) と押し出し (真上・真下・傾き・0・NaN・大きな値) で、
//   答えの図形 (種類と値、-0 と NaN も) が同じか比べる。KERNELS_FUZZ で回数、KERNELS_SEED で種
import { describe, expect, test } from 'vitest';
import { DwgHelpers } from '../../src/cad-engine/dwg-helpers';
import { CadArc, CadCircle, CadEntity, CadHatch, CadInsert, CadLine, CadMtext, CadPolyline, CadSolid, CadText, EntityProperties, Point2D } from '../../src/cad-engine/model';
import { applyOcsTs, ellipseParamsTs, flipOcsTs, ocsApplyTs, ocsMatrixTs } from './ref/ocs-ts';

const N = Number(process.env.KERNELS_FUZZ || 1500);
let seed = Number(process.env.KERNELS_SEED || 11471) >>> 0;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed >>> 8; };
const pick = <T,>(a: readonly T[]): T => a[rnd() % a.length];
const fr = () => rnd() / 2 ** 24;
const ODD = [0, -0, NaN, Infinity, -Infinity, 1e300, -1e-300, 1e20, -1e20];
const num = (s = 100) => (rnd() % 20 === 0 ? pick(ODD) : (fr() - 0.5) * 2 * s);
const props = EntityProperties.of('0', '0', '#000000', 'CONTINUOUS', 0.25);

/** 同じ乱数で 2 つ作れるよう、図形を作る手順を返す */
function maker(): () => CadEntity {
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
function ser(v: unknown, depth = 0): string {
  if (typeof v === 'number') return Object.is(v, -0) ? '-0' : String(v);
  if (v === null || v === undefined || typeof v !== 'object') return String(v);
  if (depth > 6) return '…';
  if (Array.isArray(v)) return '[' + v.map(x => ser(x, depth + 1)).join(',') + ']';
  const o = v as Record<string, unknown>;
  return (v.constructor?.name || '') + '{' + Object.keys(o).filter(k => k !== '_props').sort().map(k => k + ':' + ser(o[k], depth + 1)).join(',') + '}';
}
function run(f: () => CadEntity) { try { return ser(f()); } catch (e) { return (e as Error).constructor.name + ':' + (e as Error).message; } }
const EX = () => rnd() % 4 === 0 ? [0, 0, pick([1, -1, -2, 0, NaN])] : rnd() % 6 === 0 ? [pick([1e-10, 1e-7, -1e-7, 0]), pick([0, -1e-10, 2e-6]), -1] : rnd() % 10 === 0 ? pick([[NaN, 0, 1], [Infinity, 0, 0], [1e300, 1e300, 1], [0, 0, 0]]) : [num(1), num(1), num(1)];

describe('押し出しの向き (OCS) の当てはめ (0.11471)', () => {
  test('applyOcs・ocsApply・flipOcs', () => {
    let changed = 0;
    for (let i = 0; i < N; i++) {
      const mk = maker(), op = rnd() % 3;
      let a: string, b: string;
      if (op === 0) {
        const ex = rnd() % 15 === 0 ? pick([null, [0, 0]]) : EX(), elev = rnd() % 6 === 0 ? pick([NaN, Infinity, undefined]) : num(20);
        a = run(() => applyOcsTs(mk(), ex as number[], elev as number));
        b = run(() => DwgHelpers.applyOcs(mk(), ex as number[], elev as number));
      } else if (op === 1) {
        const m = [num(2), num(2), num(2), num(2), num(), num()];
        a = run(() => ocsApplyTs(mk(), m[0], m[1], m[2], m[3], m[4], m[5]));
        b = run(() => DwgHelpers.ocsApply(mk(), m[0], m[1], m[2], m[3], m[4], m[5]));
      } else {
        const ex = rnd() % 15 === 0 ? pick([null, [0, 0], [0, 0, undefined]]) : EX();
        a = run(() => { const e = mk(); flipOcsTs(e, ex as number[]); return e; });
        b = run(() => { const e = mk(); DwgHelpers.flipOcs(e, ex as number[]); return e; });
      }
      expect(b, String(i)).toBe(a);
      if (a !== run(mk)) changed++;
    }
    expect(changed).toBeGreaterThan(N / 2);
  });
  test('ocsMatrix・ellipseParams', () => {
    for (let i = 0; i < N; i++) {
      const [x, y, z] = EX();
      expect(ser(DwgHelpers.ocsMatrix(x, y, z)), String(i)).toBe(ser(ocsMatrixTs(x, y, z)));
      const sp = rnd() % 5 === 0 ? pick([1e20, -1e20, NaN, Infinity, -400 * Math.PI, 0]) : num(10), ep = rnd() % 5 === 0 ? sp + pick([2 * Math.PI, 0, 1e-13, -2 * Math.PI]) : num(10), nz = pick([1, -1, -1e-9, NaN, 0]);
      expect(ser(DwgHelpers.ellipseParams(sp, ep, nz)), `${i} ${sp} ${ep} ${nz}`).toBe(ser(ellipseParamsTs(sp, ep, nz)));
    }
  });
  test('境目 (Z 軸に近いかの 1/64・1 周の幅・大きな値の寄せ方)', () => {
    for (const [x, y, z] of [[1 / 64, 0, 1], [0, 1 / 64, 1], [1 / 64, 1 / 64, -1], [1 / 64 - 1e-18, 0, 1], [-1 / 64, 0.001, 0.5]]) {
      expect(ser(DwgHelpers.ocsMatrix(x, y, z)), `${x} ${y} ${z}`).toBe(ser(ocsMatrixTs(x, y, z)));
    }
    for (let i = 0; i < 400; i++) {
      const sp = fr() * 6, w = pick([2 * Math.PI + 5e-9, 2 * Math.PI - 5e-9, 2 * Math.PI + 2e-10, 5e-12, 1e-11]);
      expect(ser(DwgHelpers.ellipseParams(sp, sp + w, -1)), `${sp} ${w}`).toBe(ser(ellipseParamsTs(sp, sp + w, -1)));
      const ep = (33 + fr() * 30) * 2 * Math.PI, sp2 = ep - fr() * 3;
      expect(ser(DwgHelpers.ellipseParams(sp2, ep, -1)), `${sp2} ${ep}`).toBe(ser(ellipseParamsTs(sp2, ep, -1)));
    }
  });
  test('境目 (裏返しの許し・始めと終わりが同じ円弧・NaN のふくらみ・つぶれた変換・0 と無限の点)', () => {
    const same = (mk: () => CadEntity, f: (e: CadEntity) => CadEntity, g: (e: CadEntity) => CadEntity, tag: string) => expect(run(() => g(mk())), tag).toBe(run(() => f(mk())));
    const flipT = (ex: number[]) => (e: CadEntity) => { flipOcsTs(e, ex); return e; }, flipN = (ex: number[]) => (e: CadEntity) => { DwgHelpers.flipOcs(e, ex); return e; };
    const hatch = (pts: number[][], paper = false) => () => {
      const h = new CadHatch([pts.map(q => new Point2D(q[0], q[1]))], 0, 'ANSI31', 30, 1, props);
      h.ang = 30; h.patLines = [{ a: 45, x: 0, y: 1, dx: 1, dy: 2, dash: [1, -0.5] }];
      if (paper) h.patPaper = true;
      return h;
    };
    // 押し出しの X・Y が 1e-6 を少し越える・越えない
    for (const ex of [[5e-6, 0, -1], [0, 5e-6, -1], [1e-6, 0, -1], [2e-6, 2e-6, -1]]) same(hatch([[1, 2], [3, 4]]), flipT(ex), flipN(ex), String(ex));
    // 始めと終わりが同じ円弧 (1 周)
    for (const sa of [0, 30, -90, 360]) same(() => new CadArc(new Point2D(1, 2), 3, sa, sa, props, sa > 0), e => ocsApplyTs(e, 0.5, 0.2, -0.1, 0.9, 1, 2), e => DwgHelpers.ocsApply(e, 0.5, 0.2, -0.1, 0.9, 1, 2), 'arc ' + sa);
    // ふくらみが NaN だけの折れ線 (点に分けない・線種の模様の印を写す)
    same(() => { const p = new CadPolyline([new CadPolyline.Vertex(new Point2D(0, 0), NaN), new CadPolyline.Vertex(new Point2D(1, 1), 0)], false, props); p.segDash = true; return p; }, e => ocsApplyTs(e, 1, 0, 0, 2, 0, 0), e => DwgHelpers.ocsApply(e, 1, 0, 0, 2, 0, 0), 'nan bulge');
    // 字の向きにほぼつぶれる変換 (高さの倍率がとても小さい)
    for (const t of [1e-7, 1e-8, 1e-10]) same(() => new CadText(new Point2D(1, 2), 2, 'A', 0, 1, '', 0, 0, null, props), e => ocsApplyTs(e, 1, 0, 0, t, 0, 0), e => DwgHelpers.ocsApply(e, 1, 0, 0, t, 0, 0), 'text ' + t);
    // 模様の向きがつぶれる変換 (伸びが 0 なら破線はそのまま)
    same(hatch([[1, 2]]), e => ocsApplyTs(e, 0, 0, 0, 0, 0, 0), e => DwgHelpers.ocsApply(e, 0, 0, 0, 0, 0, 0), 'zero');
    // 裏返す点に 0・無限
    for (const q of [[0, 5], [1, Infinity], [-0, NaN]]) same(hatch([q, [2, 3]]), flipT([0, 0, -1]), flipN([0, 0, -1]), 'pt ' + q);
  });
});
