// 【追加 0.1262】四捨五入して 0 になる負の数の符号 (0.966 のレビューの N-1、作者の決定で Excel に合わせた)
import { describe, expect, test } from 'vitest';
import { NumFmt } from '../../src/office-core/numfmt';

const f = (v: number, code: string) => NumFmt.format(v, code).text;

describe('0 に丸まる負の数', () => {
  test('1 つの区分の書式では Excel と同じく「-」を付ける', () => {
    expect(f(-0.001, '0.00')).toBe('-0.00');
    expect(f(-0.4, '0')).toBe('-0');
    expect(f(-0.4, '#,##0')).toBe('-0');
    expect(f(-0.0004, '0.0%')).toBe('-0.0%');
    expect(f(-100, '0,')).toBe('-0');
  });
  test('負の区分がある書式はその区分で出す (符号は付けない)', () => {
    expect(f(-0.001, '0.00;(0.00)')).toBe('(0.00)');
    expect(f(-0.4, '#,##0;"▲"#,##0')).toBe('▲0');
  });
  test('0 と -0 は今までどおり符号なし。0 にならない負の数も今までどおり', () => {
    expect(f(0, '0.00')).toBe('0.00');
    expect(f(-0, '0.00')).toBe('0.00');
    expect(f(-0.005, '0.00')).toBe('-0.01');
    expect(f(-1234.5, '#,##0.0')).toBe('-1,234.5');
  });
});
