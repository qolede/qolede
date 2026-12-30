// 【追加 0.1262】四捨五入して 0 になる負の数の符号 (0.966 のレビューの N-1、作者の決定で Excel に合わせた)
// 【変更 0.1391】0.1262 の前提 (Excel は -0.00 と出す) が誤りだった。作者の PC の Excel 16 で 31 の書式 × 5 つの値を確かめると、
// 数の書式ではどれも符号が無い (21 回目のレビューの R2)。整数部のある分数 (# ?/?) だけは「-0」と符号を付ける
import { describe, expect, test } from 'vitest';
import { NumFmt } from '../../src/office-core/common/numfmt';

const f = (v: number, code: string) => NumFmt.format(v, code).text;

describe('0 に丸まる負の数', () => {
  test('1 つの区分の書式では Excel と同じく「-」を付けない', () => {
    expect(f(-0.001, '0.00')).toBe('0.00');
    expect(f(-0.4, '0')).toBe('0');
    expect(f(-0.4, '#,##0')).toBe('0');
    expect(f(-0.0004, '0.0%')).toBe('0.0%');
    expect(f(-100, '0,')).toBe('0');
    expect(f(-0.4, '"第"0"回"')).toBe('第0回');
    expect(f(-0.004, '[DBNum1]0')).toBe('〇');
    expect(f(-0.001, '#')).toBe('');
  });
  test('分数: 整数部のある書式は「-0」、無い書式は符号なし (Excel 16 と同じ)', () => {
    expect(f(-0.001, '# ?/?')).toBe('-0    ');
    expect(f(-0.001, '?/?')).toBe('0/1');
    expect(f(-0.04, '??/??')).toBe('- 1/25');
  });
  test('負の区分がある書式はその区分で出す (符号は付けない)', () => {
    expect(f(-0.001, '0.00;(0.00)')).toBe('(0.00)');
    expect(f(-0.4, '#,##0;"▲"#,##0')).toBe('▲0');
  });
  test('0 と -0 は符号なし。0 にならない負の数は今までどおり', () => {
    expect(f(0, '0.00')).toBe('0.00');
    expect(f(-0, '0.00')).toBe('0.00');
    expect(f(-0.005, '0.00')).toBe('-0.01');
    expect(f(-1234.5, '#,##0.0')).toBe('-1,234.5');
  });
});
