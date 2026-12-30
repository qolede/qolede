// @vitest-environment happy-dom
// 【追加 0.14101】座標が数に収まらない行 (1e999) があっても、読み取りが止まらずに返る
import { describe, expect, test } from 'vitest';
import { GridRead } from '../../src/app/formats/geo/grid-read';

describe('XYZ の格子', () => {
  test('無限大になる座標は大きすぎる格子として断る', () => {
    const rows: string[] = [];
    for (let j = 0; j < 5; j++) for (let i = 0; i < 5; i++) rows.push(`${i * 5} ${j * 5} ${i + j}`);
    rows.push('1e999 0 1');
    expect(() => GridRead.parse(rows.join('\n'), 'xyz')).toThrow(/格子が大きすぎます/);
  });
});
