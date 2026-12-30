import { describe, expect, test } from 'vitest';
import { NumFmt } from '../../src/office-core/common/numfmt';

const f = (v: number, code: string) => NumFmt.format(v, code).text;
// 2025/12/25 13:05
const D = 46016 + (13 * 60 + 5) / 1440;

describe('[DBNum1]〜[DBNum3] (Excel の見え方。例は Excel の資料の 123456)', () => {
  test('G/標準 は位取り', () => {
    expect(f(123456, '[$-ja-JP][DBNum1]G/標準')).toBe('十二万三千四百五十六');
    expect(f(123456, '[$-ja-JP][DBNum2]G/標準')).toBe('壱拾弐萬参阡四百伍拾六');
    expect(f(123456, '[$-ja-JP][DBNum3]G/標準')).toBe('十２万３千４百５十６');
    expect(f(123456, '[$-ja-JP][DBNum2]"金"G/標準"円也"')).toBe('金壱拾弐萬参阡四百伍拾六円也');
    expect(f(1234, '[DBNum1]General')).toBe('千二百三十四');
    expect(f(10000, '[DBNum1]General')).toBe('一万');
    expect(f(105, '[DBNum1]General')).toBe('百五');
    expect(f(100000000, '[DBNum1]General')).toBe('一億');
    expect(f(0, '[DBNum1]General')).toBe('〇');
    expect(f(-37, '[DBNum1]General')).toBe('-三十七');
    expect(f(1.5, '[DBNum1]General')).toBe('一.五');
  });
  test('数字の置き場は 1 字ずつ、書式の文字はそのまま', () => {
    expect(f(123456, '[$-ja-JP][DBNum1]"金"#,##0"円也"')).toBe('金一二三,四五六円也');
    expect(f(123456, '[$-ja-JP][DBNum2]"金"#,##0"円也"')).toBe('金壱弐参,四伍六円也');
    expect(f(123456, '[$-ja-JP][DBNum3]"金"#,##0"円也"')).toBe('金１２３,４５６円也');
    expect(f(1.5, '[DBNum1]0.00')).toBe('一.五〇');
    expect(f(5, '[DBNum1]"第1号"0')).toBe('第1号五');
  });
  test('日付: 年は 1 字ずつ、月・日・時・分と元号の年は位取り', () => {
    expect(f(D, '[DBNum1][$-411]ggge"年"m"月"d"日"')).toBe('令和七年十二月二十五日');
    expect(f(D, '[DBNum2][$-411]ggge"年"m"月"d"日"')).toBe('令和七年壱拾弐月弐拾伍日');
    expect(f(D, '[DBNum1]yyyy"年"m"月"d"日"')).toBe('二〇二五年十二月二十五日');
    expect(f(D, '[DBNum3]yyyy"年"m"月"d"日"')).toBe('２０２５年１２月２５日');   // 【変更 0.1391】Excel 16 は [DBNum3] の日付を 1 字ずつ
    expect(f(D, '[DBNum1]h"時"mm"分"')).toBe('十三時五分');
  });
  test('DBNum の無い書式は今までどおり', () => {
    expect(f(1234, '#,##0')).toBe('1,234');
    expect(f(D, '[$-411]ggge"年"m"月"d"日"')).toBe('令和7年12月25日');
  });
});
