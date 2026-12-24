// 【追加 0.8371】速さのレビュー 16 巡目の 7 回目の試験。
//   R1 SplineEvaluator.deBoor の途中の点を使い回す数の並びに置く (標本ごとに配列を作らない)。結果は前の作り方と同じ
import { describe, expect, test } from 'vitest';
import { SplineEvaluator as OldSpline } from './ref/cad-13004/transform';   // 【変更 0.13004】1 点ずつの式は凍結した控えのもの
import { CadColor, CadSpline, EntityProperties, Point2D, SplineEvaluator } from '../../src/cad-engine/index';

// 0.8361 までの作り方 (比べる相手)
function deBoorOld(degree: number, knots: number[], cp: Point2D[], t: number) {
  const n = cp.length;
  let k = degree;
  let lo = degree, hi = n - 1;
  if (lo <= hi && t >= knots[lo]) {
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (knots[mid] <= t) lo = mid; else hi = mid - 1; }
    if (t < knots[lo + 1]) k = lo;
  }
  const d = Array.from({ length: degree + 1 }, () => [0, 0]);
  for (let j = 0; j <= degree; j++) { const idx = Math.max(0, Math.min(n - 1, k - degree + j)); d[j][0] = cp[idx].x; d[j][1] = cp[idx].y; }
  for (let r = 1; r <= degree; r++) for (let j = degree; j >= r; j--) {
    const idx = k - degree + j, denom = knots[idx + degree - r + 1] - knots[idx];
    if (Math.abs(denom) < 1e-12) continue;
    const a = (t - knots[idx]) / denom;
    d[j][0] = (1 - a) * d[j - 1][0] + a * d[j][0];
    d[j][1] = (1 - a) * d[j - 1][1] + a * d[j][1];
  }
  return new Point2D(d[degree][0], d[degree][1]);
}
let seed = 12345;
const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);

describe('R1 deBoor', () => {
  test('乱数のスプライン 500 本 (次数 1〜20、重なったノット) で前と同じ値', () => {
    for (let s = 0; s < 500; s++) {
      const degree = 1 + Math.floor(rnd() * 20), n = degree + 1 + Math.floor(rnd() * 30);
      const cp = Array.from({ length: n }, () => new Point2D(rnd() * 1000 - 500, rnd() * 1000 - 500));
      const knots: number[] = [];
      let v = 0;
      for (let i = 0; i < n + degree + 1; i++) { if (rnd() < 0.7) v += rnd(); knots.push(v); }
      for (let i = 0; i < 20; i++) {
        const t = knots[degree] + (knots[n] - knots[degree]) * rnd();
        const a = OldSpline.deBoor(degree, knots, cp, t), b = deBoorOld(degree, knots, cp, t);
        expect(Object.is(a.x, b.x) && Object.is(a.y, b.y)).toBe(true);
      }
    }
  });
  test('曲線の点の並びも前と同じ (有理スプラインも)', () => {
    const cp = [new Point2D(0, 0), new Point2D(1, 2), new Point2D(3, 3), new Point2D(4, 0), new Point2D(6, 1)];
    const knots = [0, 0, 0, 0, 0.5, 1, 1, 1, 1];
    const pr = new EntityProperties('1', '0', CadColor.byIndex(7), 'CONTINUOUS', 0.25);
    const sp = new CadSpline(3, 0, knots, cp, [], pr);
    const pts = SplineEvaluator._evaluateUncached(sp);
    expect(pts.length).toBe(65);
    pts.forEach((p, i) => { const t = Math.max(0, Math.min(1 - 1e-10, i / 64)); const q = deBoorOld(3, knots, cp, t); expect([p.x, p.y]).toEqual([q.x, q.y]); });
    sp.weights = [1, 2, 0.5, 1, 1];
    const rp = SplineEvaluator._evaluateUncached(sp);
    expect(rp.every(p => Number.isFinite(p.x) && Number.isFinite(p.y))).toBe(true);
    expect(rp[0].x).toBeCloseTo(0); expect(rp[64].x).toBeCloseTo(6);
  });
});
