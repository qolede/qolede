// 【追加 0.18141】2 点を結ぶ線の矢印の道
import { expect, test } from 'vitest';
import { arrowPath } from '../../src/office-core/jtd/layout';
test('先端から、線のもう一方の端の側へ 30 度ずつ開く', () => {
  expect(arrowPath(100, 0, 0, 0, 10)).toBe('M91.34 -5.00L100.00 0.00L91.34 5.00');
});
