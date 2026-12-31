// 【追加 0.9531】速さ 17 巡目の 5 回目の試験。DGN の図形の範囲を 1 度だけ求めて、補助線の除き・円弧の直し・用紙の範囲で使い回しても、
//   0.9521 まで (tests/unit/ref/dgn-bounds-9521.ts に控えた実装と CadDocument.bounds) と同じ図形・同じ範囲になる
import { rehydrateEntity } from '../../src/app/formats/cad/cad-worker-pool';
import { describe, expect, test } from 'vitest';
import { DGN_INFINITE_LINE } from '../../src/common/limits';
import { dgnBoxes, dgnBoxesUnion, tightenDgnArcs } from '../../src/cad-engine/dgn/v7';
import { dropInfiniteLines } from '../../src/cad-engine/dgn/v8';
import { CadArc, CadCircle, CadDocument, CadEntity, CadLine, CadPoint, CadPolyline, CadXline, CadText, EntityProperties, ParseWarn, Point2D } from '../../src/cad-engine/common/model';
import * as Old from './ref/dgn-bounds-9521';

const props = () => EntityProperties.of('0', '#000000', '', 0.25);
let seed = 11;
const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const P = (x: number, y: number) => new Point2D(x, y);
function drawing(): CadEntity[] {
  const es: CadEntity[] = [], n = 5 + Math.floor(rnd() * 60), span = 10 ** (rnd() * 4);
  for (let i = 0; i < n; i++) {
    const x = (rnd() - 0.5) * span, y = (rnd() - 0.5) * span, r = rnd();
    if (r < 0.3) es.push(new CadLine(P(x, y), P(x + rnd() * span / 5, y - rnd() * span / 5), props()));
    else if (r < 0.55) { const a = rnd() * 360; es.push(new CadArc(P(x, y), rnd() * span * (rnd() < 0.15 ? 20 : 0.2), a, a + rnd() * 300, props())); }
    else if (r < 0.7) es.push(new CadCircle(P(x, y), rnd() * span / 10, props()));
    else if (r < 0.8) es.push(new CadPolyline([new CadPolyline.Vertex(P(x, y), rnd() < 0.5 ? 0.4 : 0), new CadPolyline.Vertex(P(x + 3, y + 1)), new CadPolyline.Vertex(P(x - 1, y + 4))], rnd() < 0.5, props()));
    else if (r < 0.9) es.push(new CadText(P(x, y), 2.5, 'ABC', 0, 1, 'S', 0, 0, null, false, props()));
    else es.push(new CadPoint(P(x, y), props()));
  }
  const k = rnd();
  if (k < 0.4) es.splice(Math.floor(rnd() * es.length), 0, new CadLine(P(-DGN_INFINITE_LINE * (1 + rnd()), 0), P(DGN_INFINITE_LINE * (1 + rnd()), 1), props()));
  if (k < 0.1) es.push(new CadLine(P(0, 0), P(DGN_INFINITE_LINE * 0.6, 0), props()));
  if (rnd() < 0.1) es.push(new CadPoint(P(NaN, 1), props()));
  if (rnd() < 0.05) es.push(new CadLine(P(0, -0), P(-0, 0), props()));
  if (rnd() < 0.1) { const a = new CadArc(P(1, 2), 5, 0, 90, props()); a.r = rnd() < 0.5 ? NaN : Infinity; es.push(a); }   // 範囲が数でない円弧は折線に直る
  return es;
}
const desc = (e: CadEntity) => e instanceof CadPolyline ? ['pl', e.verticesArr.map(v => [v.point.x, v.point.y])] : e;
const box = (b: { minX: number; minY: number; maxX: number; maxY: number }) => [b.minX, b.minY, b.maxX, b.maxY].map(v => Object.is(v, -0) ? '-0' : v);

describe('DGN の範囲の使い回し (0.9531)', () => {
  test('無作為な 400 枚で、残す図形・円弧の直し・範囲が 0.9521 と同じ', () => {
    let dropped = 0, tightened = 0;
    for (let t = 0; t < 400; t++) {
      const es = drawing();
      ParseWarn.reset();
      const a = Old.tightenDgnArcs(Old.dropInfiniteLines(es));
      const d = dropInfiniteLines(es);
      // 0.9521 が捨てていた長い線は、今は限りの無い線 (範囲の並びは数でない値)
      const xl = d.ents.filter(e => e instanceof CadXline).length;
      const b = tightenDgnArcs(d.ents, d.bb).filter(e => !(e instanceof CadXline));
      const bb = Array.from(d.bb).filter((_, i) => !(d.ents[i >> 2] instanceof CadXline));
      expect(b.length).toBe(a.length);
      for (let i = 0; i < a.length; i++) {
        if (a[i] instanceof CadPolyline && !(es.includes(a[i]))) { tightened++; expect(desc(b[i])).toEqual(desc(a[i])); } else expect(b[i]).toBe(a[i]);
      }
      expect(a.length + xl).toBe(es.length);
      if (xl) dropped++;
      // 範囲の並びは直した後の図形の範囲、合わせたものは CadDocument.bounds と同じ
      expect(bb).toEqual(Array.from(dgnBoxes(b)));
      expect(box(dgnBoxesUnion(d.bb))).toEqual(box(new CadDocument({}, {}, {}, b, [], {}).bounds()));
    }
    expect(dropped).toBeGreaterThan(50);
    expect(tightened).toBeGreaterThan(10);
  });
  test('空・数でない範囲だけなら 0,0 の点', () => {
    expect(box(dgnBoxesUnion(new Float64Array(0)))).toEqual([0, 0, 0, 0]);
    expect(box(dgnBoxesUnion(dgnBoxes([new CadPoint(P(NaN, 0), props())])))).toEqual([0, 0, 0, 0]);
  });
});

describe('斜めの楕円の折線 (0.9531)', () => {
  test('頂点は cadEllipsePoints の点から数でないものを除いたものと同じ', async () => {
    const { cadEllipseEntity, cadEllipsePoints } = await import('../../src/cad-engine/common/curves');
    let n = 0;
    for (let t = 0; t < 300; t++) {
      const g = { c: [rnd() * 100, rnd() * 100] as [number, number], ux: rnd() * 10, uy: rnd() * 3, vx: rnd() * 2 - 1, vy: rnd() * 8, start: rnd() * 360, sweep: rnd() < 0.3 ? 360 : rnd() * 400 - 200 };
      if (t % 50 === 0) g.vx = NaN;
      const e = cadEllipseEntity(g, props());
      const want = cadEllipsePoints(g).filter(p => Number.isFinite(p[0]) && Number.isFinite(p[1]));
      if (want.length < 2) { expect(e).toBeNull(); continue; }
      if (!(e instanceof CadPolyline)) continue;
      n++;
      expect(e.verticesArr.map(v => [v.point.x, v.point.y, v.bulge])).toEqual(want.map(p => [p[0], p[1], 0]));
      expect(e.closedFlag).toBe(Math.abs(g.sweep) >= 360 - 1e-9);
    }
    expect(n).toBeGreaterThan(200);
  });
});

test('DGN から作った限りの無い線は、図面の範囲に入れない (DWG・DXF の XLINE は基点を入れる)', () => {
  const near = new CadLine(new Point2D(103.6, 110), new Point2D(107.8, 150), props());
  const long = new CadLine(new Point2D(208.3 - 1e9, 82.9), new Point2D(208.3 + 1e9, 82.9), props());
  const d = dropInfiniteLines([near, long]);
  expect(d.ents[1]).toBeInstanceOf(CadXline);
  expect(box(new CadDocument({}, {}, {}, d.ents, [], {}).bounds())).toEqual([103.6, 110, 107.8, 150]);
  // Worker から届いた写しを作り直しても、印は残る
  expect((rehydrateEntity(structuredClone(d.ents[1])) as CadXline).noExtent).toBe(true);
  const dxf = new CadXline(new Point2D(208.3, 82.9), new Point2D(1, 0), false, props());
  expect(box(new CadDocument({}, {}, {}, [near, dxf], [], {}).bounds())).toEqual([103.6, 82.9, 208.3, 150]);
});
