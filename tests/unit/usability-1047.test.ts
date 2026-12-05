// 【追加 0.1047】図面で距離・面積を測る (使う人の目で通しで使った確認_1011 の #10)
import { expect, test } from 'vitest';
import { measureText, polyArea, polyLength } from '../../src/common/measure';

test('長さと面積', () => {
  const sq: [number, number][] = [[0, 0], [10, 0], [10, 10], [0, 10]];
  expect(polyLength(sq)).toBe(30);
  expect(polyLength(sq, true)).toBe(40);
  expect(polyArea(sq)).toBe(100);
});
test('縮尺で実長・実面積にする', () => {
  expect(measureText([[0, 0]], 0, true)).toEqual(['次の点を押してください']);
  expect(measureText([[0, 0], [30, 40]], 0, true)).toEqual(['距離 (最後の 2 点): 50 mm (用紙の上)']);
  expect(measureText([[0, 0], [30, 40]], 500, true)).toEqual(['距離 (最後の 2 点): 25 m']);
  const t = measureText([[0, 0], [10, 0], [10, 10]], 1000, false);
  expect(t).toContain('面積 (3 点で囲んだ所): 50 m²・周の長さ 34.142 m');
  expect(t[t.length - 1]).toBe('※ 縮尺は、図面の単位が mm のときの実長です');
});
