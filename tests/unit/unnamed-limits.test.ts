// 【追加 0.849】組み立てた HTML の名前の無い上限の式を見つける (tools/unnamed-limits.mjs) の試験。リファクタリング提案 N2。
import { describe, expect, test } from 'vitest';
import { unnamedLimits } from '../../tools/unnamed-limits.mjs';

describe('名前の無い上限の式', () => {
  test('文として残った「N * MB;」「mb(N);」を拾う。組み立てが付け直した名前 (MB$1) も', () => {
    const html = 'var A = 300 * MB$1; var B = 256 * MB$1; 512 * MB$1; var C = 1e3; 4 * MB;\n  64 * MB$1;\nvar D = mb(2); mb(64); mb$1(1.5);';
    expect(unnamedLimits(html).map((h: { expr: string }) => h.expr)).toEqual(['512 * MB$1', '4 * MB', '64 * MB$1', 'mb(64)', 'mb$1(1.5)']);
  });
  test('名前の付いた宣言・式の途中・ほかの名前は拾わない', () => {
    const html = 'var A = 300 * MB; const B = mb(64); f(4 * MB); x = y + 2 * MB; 16 * KB; 3 * MBX; return 8 * MB;';
    expect(unnamedLimits(html)).toEqual([]);
  });
  test('行の番号を返す', () => {
    expect(unnamedLimits('a;\nb;\n7 * MB;')[0].line).toBe(3);
  });
});