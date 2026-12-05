// 【追加 0.1071】点群の見やすさの部品 (formats/points/point-style) の試験
import { describe, expect, test } from 'vitest';
import { classCounts, className, classTable, niceTick, percentileRange, rampRgb } from '../../src/app/formats/points/point-style';

describe('分類', () => {
  test('名前は ASPRS の表。無い番号は「分類 N」', () => {
    expect(className(2)).toBe('地表');
    expect(className(18)).toBe('ノイズ (高い)');
    expect(className(64)).toBe('分類 64');
  });
  test('数える。分類の無い点群は全部 0 番', () => {
    const c = classCounts(new Uint8Array([2, 2, 6, 255]), 4);
    expect([c[2], c[6], c[255], c[0]]).toEqual([2, 1, 1, 0]);
    expect(classCounts(null, 9)[0]).toBe(9);
  });
  test('隠した分類は A が 0', () => {
    const t = classTable(new Set([6]));
    expect(t.length).toBe(1024);
    expect(t[6 * 4 + 3]).toBe(0);
    expect(t[2 * 4 + 3]).toBe(255);
    expect(Array.from(t.subarray(8, 11))).toEqual([166, 128, 77]);
  });
});

describe('色の範囲', () => {
  test('外れを除いた範囲 (2% ずつ)', () => {
    const v = new Float32Array(1000);
    for (let i = 0; i < 1000; i++) v[i] = i;
    v[999] = 100000;   // 飛び値
    const r = percentileRange(v, 1000, 1, 0, 0, 100000, 0.02, 0.02);
    expect(r).not.toBeNull();
    const [lo, hi] = r as [number, number];
    expect(lo).toBeGreaterThanOrEqual(0);
    expect(hi).toBeLessThan(1100);   // 飛び値は入らない (升の幅 100000/4096 ≒ 24 の粗さ)
  });
  test('stride と off で 3 つ組の高さを見る。NaN は数えない', () => {
    const v = new Float32Array([0, 0, 1, 0, 0, NaN, 0, 0, 3]);
    expect(percentileRange(v, 3, 3, 2, 1, 3, 0, 0)).toEqual([1, 3]);
  });
  test('値が 1 つも無い・範囲が逆なら null、幅 0 はそのまま', () => {
    expect(percentileRange(new Float32Array([NaN]), 1, 1, 0, 0, 1, 0, 0)).toBeNull();
    expect(percentileRange(new Float32Array([1]), 1, 1, 0, 2, 1, 0, 0)).toBeNull();
    expect(percentileRange(new Float32Array([5]), 1, 1, 0, 5, 5, 0, 0)).toEqual([5, 5]);
  });
});

describe('凡例の部品', () => {
  test('色の段の端はシェーダの ramp と同じ', () => {
    expect(rampRgb(0)).toEqual([43, 64, 191]);
    expect(rampRgb(1)).toEqual([230, 51, 38]);
    expect(rampRgb(2)).toEqual([230, 51, 38]);
  });
  test('目盛りの間隔は 1・2・5 の 10 のべき', () => {
    expect(niceTick(10)).toBe(2);
    expect(niceTick(37)).toBe(5);
    expect(niceTick(60)).toBe(10);
    expect(niceTick(0.3)).toBeCloseTo(0.05);
    expect(niceTick(0)).toBe(1);
  });
});
