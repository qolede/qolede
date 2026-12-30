// 【追加 0.700】0.653 のレビューの X54 と「未確定の候補」(0,.0 の千の単位)。表計算の数の書式 (Excel の書式記号)。
// 入力はレビューの台本 (reports/review-0653-numfmt-fraction-scaling-check.cjs) と同じ。
import { describe, expect, test } from 'vitest';
import { NumFmt } from '../../src/office-core/common/numfmt';

const f = (v: number, code: string) => NumFmt.format(v, code).text;

describe('X54 整数部の無い分数の書式', () => {
  test('1・0.999 を ?/? で 1/1、?/8 で 8/8 (仮分数のまま)', () => {
    expect(f(1, '?/?')).toBe('1/1');
    expect(f(0.999, '?/?')).toBe('1/1');
    expect(f(1, '?/8')).toBe('8/8');
    expect(f(1.5, '?/?')).toBe('3/2');
  });
  test('整数部のある書式は今までどおり繰り上げる', () => {
    expect(f(1, '# ?/?')).toBe('1    ');   // 【変更 0.1391】分数の幅の空白 (Excel 16 と同じ)
    expect(f(0.999, '# ?/?')).toBe('1    ');
    expect(f(1.5, '# ?/?')).toBe('1 1/2');
    expect(f(0.25, '?/?')).toBe('1/4');
  });
});

describe('0,. の千の単位', () => {
  test('小数点のすぐ前のカンマも千で割る。後ろのカンマ・桁区切りは今までどおり', () => {
    expect(f(1234000, '0,.0')).toBe('1234.0');
    expect(f(1234000, '0.0,')).toBe('1234.0');
    expect(f(1234000, '0,,.0')).toBe('1.2');
    expect(f(1234000, '#,##0.0')).toBe('1,234,000.0');
    expect(f(12200000, '0.0,,"M"')).toBe('12.2M');
  });
});
