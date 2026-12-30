// 【追加 0.1391】21 回目のコード全体レビュー: Excel の表示形式を、作者の PC の Excel 16 (日本語) と 13,416 通り突き合わせた結果の直し。
// 期待値はすべて Excel 16 のセルの見え方 (.Text) をそのまま写したもの (書式は xlsx に書いて開いた。tools は枝 review-1391-excel)
import { describe, expect, test } from 'vitest';
import { NumFmt } from '../../src/office-core/common/numfmt';

const f = (v: unknown, code: string, width?: number) => NumFmt.format(v, code, width ? { width } : {}).text;

describe('R1 整数部に置き場の無い書式 (.0・.00)', () => {
  test('整数の数字も出す', () => {
    expect(f(1, '.0')).toBe('1.0');
    expect(f(-1.23456, '.0')).toBe('-1.2');
    expect(f(1.23456, '.00')).toBe('1.23');
    expect(f(0.5, '.0')).toBe('.5');
  });
});
describe('R3 条件の付いた書式の残りの区分', () => {
  test('負の数に「-」を付ける', () => {
    expect(f(-1, '[>=1000]#,##0;0.00')).toBe('-1.00');
    expect(f(-3.75, '[>100][Red]0;[<-100][Blue]0;0.0')).toBe('-3.8');
    expect(f(-0.001, '[<1]0.00;0.0')).toBe('0.00');
  });
});
describe('R4 文字の区分だけの書式', () => {
  test('数は書式を当てずに出す', () => {
    expect(f(1, '@" 様"')).toBe('1');
    expect(f(-0.5, '@" 様"')).toBe('-0.5');
    expect(f('山田', '@" 様"')).toBe('山田 様');
  });
  test('日付;@ の負の数は日付の区分 (#)', () => {
    expect(f(-1, 'yyyy/m/d;@', 8)).toBe('########');
    expect(f(45000, 'yyyy/m/d;@')).toBe('2023/3/15');
  });
});
describe('R5 [DBNum3] の日付', () => {
  test('月・日も 1 字ずつ', () => {
    expect(f(12.345, '[DBNum3]yyyy"年"m"月"d"日"')).toBe('１９００年１月１２日');
    expect(f(0, '[DBNum3][$-411]ggge"年"m"月"d"日"')).toBe('明治３３年１月０日');
  });
});
describe('R6 Windows の長い日付・時刻', () => {
  test('[$-F800]・[$-x-sysdate] は 年月日曜日、[$-F400]・[$-x-systime] は h:mm:ss', () => {
    expect(f(1, '[$-F800]dddd, mmmm dd, yyyy')).toBe('1900年1月1日日曜日');
    expect(f(0, '[$-x-sysdate]dddd, mmmm dd, yyyy')).toBe('1900年1月0日土曜日');
    expect(f(0.5, '[$-F400]h:mm:ss AM/PM')).toBe('12:00:00');
    expect(f(1, '[$-x-systime]h:mm:ss AM/PM')).toBe('0:00:00');
  });
});
describe('R7 分数', () => {
  test('置き場の幅の空白', () => {
    expect(f(0, '# ?/?')).toBe('0    ');
    expect(f(0.5, '# ??/??')).toBe('  1/2 ');
    expect(f(0, '??/??')).toBe(' 0/1 ');
    expect(f(-1, '??/??')).toBe('- 1/1 ');
    expect(f(0.5, '# ???/???')).toBe('   1/2  ');
    expect(f(0, '# ??/100')).toBe('0       ');
    expect(f(0.5, '# ?/8')).toBe(' 4/8');
    expect(f(25.75, '??/??')).toBe('103/4 ');
  });
  test('連分数の近似分数', () => {
    expect(f(1.23456, '?/?')).toBe('5/4');
    expect(f(1.23456, '0 ?/?')).toBe('1 1/4');
    expect(f(123.456, '?/?')).toBe('247/2');
    expect(f(1.23456, '# ??/??')).toBe('1 19/81');
    expect(f(2.718281828, '??/??')).toBe('193/71');
    expect(f(0.142857, '# ??/??')).toBe('  1/7 ');
    expect(f(1234567.891, '??/??')).toBe('67901234/55');
  });
  test('0 に丸まる負の数と固定の分母の丸め', () => {
    expect(f(-0.001, '# ?/?')).toBe('-0    ');
    expect(f(-0.001, '?/?')).toBe('0/1');
    expect(f(2.675, '# ??/100')).toBe('2 68/100');
  });
});
describe('R8 数字の置き場より前のカンマ', () => {
  test('「,」のまま出す', () => {
    expect(f(0, '\\#,##0')).toBe('#,0');
    expect(f(-1, '\\#,##0')).toBe('-#,1');
  });
});
describe('R9 日付の範囲の外', () => {
  test('負の数・9999/12/31 の後は # で埋める', () => {
    expect(f(-1, 'yyyy/m/d', 10)).toBe('##########');
    expect(f(-0.5, 'h:mm', 4)).toBe('####');
    expect(f(-1, '[h]:mm', 6)).toBe('######');
    expect(f(2958465.9999, 'yyyy/m/d')).toBe('9999/12/31');
  });
  test('経過時間 1 つだけの書式は負の値も出す', () => {
    expect(f(-1, '[h]')).toBe('-24');
    expect(f(-1.23456, '[ss]')).toBe('-106666');
    expect(f(-1234.5678, '[ss]')).toBe('-106666658');
    expect(f(123456789012, '[h]')).toBe('2962962936288');
  });
});
describe('R10 指数の繰り上がり', () => {
  test('0.95 を 0E+0 で 1E+0', () => {
    expect(f(0.95, '0E+0')).toBe('1E+0');
  });
});
