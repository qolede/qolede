// 【追加 0.13901】周期のスプラインを通過点から作るときは、継ぎ目も 2 階微分までつなぐ
import { describe, expect, it } from 'vitest';
import { SplineEvaluator } from '../../src/cad-engine/common/transform';
import { Point2D } from '../../src/cad-engine/common/model';
describe('周期のスプライン', () => {
  it('正方形の 4 点を通る曲線は、回しても同じ形になる', () => {
    const pts = [new Point2D(1, 0), new Point2D(0, 1), new Point2D(-1, 0), new Point2D(0, -1), new Point2D(1, 0)];
    const c = SplineEvaluator.fromFitPoints(pts, null, null, true, { periodic: true })!.ctrl;
    const n = c.length;
    // 頭の接線は縦 (x は 1 のまま) で、尻の接線と同じ長さ
    expect(c[1].x).toBeCloseTo(1);
    expect(c[n - 2].x).toBeCloseTo(1);
    expect(c[1].y).toBeCloseTo(-c[n - 2].y);
    expect(c[1].y).toBeCloseTo(0.5);
  });
});
