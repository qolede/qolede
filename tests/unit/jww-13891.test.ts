// 【追加 0.13891】Jw_cad の画面の円・円弧の点線の刻み: 模様は直線と同じ並びで、横と縦の動きの大きい方で数え、始角から通して続ける
import { describe, expect, test } from 'vitest';
import { CadRenderer } from '../../src/app/formats/cad/cad-renderer';

const circle = (r: number) => (t: number) => [r * Math.cos(t), -r * Math.sin(t)];
const cut = (r: number, pattern: number[]) => CadRenderer.jwwCurveDashes(circle(r), 0, 2 * Math.PI, pattern, r * 2 * Math.PI)!;

describe('円の点線の刻み', () => {
  test('4 画素の模様は、半径 31 の円に 44 個、92 の円に 130 個 (実際の長さで刻むより少ない)', () => {
    expect(cut(31, [2, 2]).length).toBe(44);
    expect(cut(92, [2, 2]).length).toBe(131);   // 130 個と、始点の半端の 1 個
  });
  test('始角から反時計回りに、模様の先頭 (線) から始める。右端の線は縦の動きで 13 画素', () => {
    const d = cut(200, [13, 2, 2, 2]);
    expect(d[0][0]).toBe(0);
    expect(200 * Math.sin(d[0][1])).toBeCloseTo(13, 0);
    expect(200 * Math.sin(d[1][0])).toBeCloseTo(15, 0);
  });
  test('ビット 0 が長い線の途中にある模様 (空き 0 で組にする) は、半分の線から描き始める', () => {
    const d = cut(200, [13, 2, 2, 2, 13, 0]);
    expect(200 * Math.sin(d[0][1])).toBeCloseTo(13, 0);
    expect(200 * Math.sin(d[1][0])).toBeCloseTo(15, 0);
  });
  test('奇数個の模様は canvas の破線と同じく 2 回並べる', () => {
    const d = cut(100, [3, 1, 1]);
    expect(100 * (Math.sin(d[1][1]) - Math.sin(d[1][0]))).toBeCloseTo(1, 1);
  });
  test('大きすぎる弧と、長さの無い模様は分けない', () => {
    expect(cut(1e7, [2, 2])).toBeNull();
    expect(cut(10, [0, 0])).toBeNull();
  });
});

describe('直線の点線の伸び縮み', () => {
  test('長さに模様が整数個 (切り捨て、最小 1) 入るように伸ばす', () => {
    const p = [13, 2, 2, 2, 13, 0];
    expect(CadRenderer.jwwScreenFit(p, 100)).toBeCloseTo(100 / 96);
    expect(CadRenderer.jwwScreenFit(p, 63)).toBeCloseTo(63 / 32);
    expect(CadRenderer.jwwScreenFit(p, 8)).toBeCloseTo(8 / 32);
    expect(CadRenderer.jwwScreenFit(p, 0)).toBe(1);
  });
});
