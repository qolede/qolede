// 【追加 0.816】0.740 のレビューの SXF ベジェ曲線の折線化。spline_feature の 3n+1 個の制御点を 3 次ベジェ曲線として描く。
// レビューの台本は 0.762 からの組み立てでは中を取り出せないので、同じ入力 (制御点 (0,0),(0,10),(10,10),(10,0) など) をここで作る
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { SfcReader } from '../../src/cad-engine/index';
import { SplineEvaluator } from '../../src/cad-engine/common/transform';

const base = fs.readFileSync(path.resolve(__dirname, '../fixtures/min.sfc'), 'latin1');
async function spline(xs: number[], ys: number[]) {
  const f = (v: number[]) => '(' + v.map(x => x.toFixed(6)).join(',') + ')';
  const feat = `/*SXF\n#90 = spline_feature('1','1','1','1','0','${xs.length}',${f(xs)},${f(ys)})\nSXF*/\n`;
  const i = base.lastIndexOf('ENDSEC;');
  const text = base.slice(0, i) + feat + base.slice(i);
  const doc: any = await SfcReader.parse(new TextEncoder().encode(text).buffer, 't.sfc');
  const sp = doc.entities().find((e: any) => e.constructor.name === 'CadSpline');
  expect(sp).toBeTruthy();
  return SplineEvaluator.evaluate(sp);
}
const near = (pts: { x: number; y: number }[], x: number) => pts.reduce((a, b) => Math.abs(b.x - x) < Math.abs(a.x - x) ? b : a);

describe('SXF の 3 次ベジェ曲線', () => {
  test('4 個の制御点: 中点は (5, 7.5)、制御点 (0,10) は通らない', async () => {
    const p = await spline([0, 0, 10, 10], [0, 10, 10, 0]);
    expect(p[0]).toMatchObject({ x: 0, y: 0 });
    expect(p[p.length - 1].x).toBeCloseTo(10, 6);
    expect(p[p.length - 1].y).toBeCloseTo(0, 6);
    const mid = near(p, 5);
    expect(mid.y).toBeCloseTo(7.5, 1);
    expect(Math.max(...p.map(q => q.y))).toBeLessThan(7.6);
  });
  test('7 個の制御点は 2 つの曲線をつなぐ (中点 (5,7.5) と (15,-7.5))', async () => {
    const p = await spline([0, 0, 10, 10, 10, 20, 20], [0, 10, 10, 0, -10, -10, 0]);
    expect(near(p, 5).y).toBeCloseTo(7.5, 1);
    expect(near(p, 15).y).toBeCloseTo(-7.5, 1);
    expect(p.some(q => Math.abs(q.x - 10) < 1e-6 && Math.abs(q.y) < 1e-6)).toBe(true);   // つなぎ目を通る
  });
  test('3n+1 個でないものは今までどおり制御点を結ぶ', async () => {
    const p = await spline([0, 5, 10], [0, 5, 0]);
    expect(p.map(q => [q.x, q.y])).toEqual([[0, 0], [5, 5], [10, 0]]);
  });
});
