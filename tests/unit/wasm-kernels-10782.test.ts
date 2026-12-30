// 【追加 0.10782】番号の書式 (fmtListNum)・ローマ数字 (roman)・記号の書体の文字 (mapSymbol) を rust/kernels/src/docx.rs の docx_numfmt にした。
// 0.10781 の TypeScript (tests/unit/ref/docx-numfmt-ts.ts に凍結) と、すべての書式・壊れた数 (負・小数・大きな数・NaN)・すべての文字の番号で比べる
import { describe, expect, test } from 'vitest';
import { fmtListNum, mapSymbol, roman } from '../../src/office-core/ooxml/docx';
import * as Ref from './ref/docx-numfmt-ts';

const FMTS = ['decimal', 'decimalZero', 'upperRoman', 'lowerRoman', 'upperLetter', 'lowerLetter', 'ordinal', 'decimalFullWidth', 'decimalFullWidth2',
  'decimalEnclosedCircle', 'decimalEnclosedCircleChinese', 'decimalEnclosedFullstop', 'decimalEnclosedParen', 'aiueo', 'aiueoFullWidth', 'iroha',
  'irohaFullWidth', 'ideographTraditional', 'ideographZodiac', 'ideographZodiacTraditional', 'japaneseCounting', 'chineseCounting',
  'chineseCountingThousand', 'taiwaneseCounting', 'taiwaneseCountingThousand', 'ideographEnclosedCircle', 'japaneseDigitalTenThousand',
  'japaneseLegal', 'chineseLegalSimplified', 'ideographDigital', 'taiwaneseDigital', 'none', 'bullet', '', 'DECIMAL', 'constructor'];
const NUMS: number[] = [];
for (let n = -30; n <= 1200; n++) NUMS.push(n);
NUMS.push(-0, 0.5, 1.5, 26.5, 46.9, 3999, 4000, 9999, 10000, 10001, 12345, 99999, 100000, 1234567, 1e9 + 7, 2 ** 53, 1e21, 1.5e22, 123456789012, -1e21, NaN, 0.1, 9.99, 20.5, 50.5);
describe('番号の書式と記号の書体の文字を rust/kernels に (0.10782)', () => {
  test('すべての書式で 0.10781 の TypeScript と同じ', () => {
    const ex: string[] = [];
    for (const f of FMTS) for (const n of NUMS) {
      let a: string; try { a = Ref.fmtListNum(n, f); } catch (e) { a = 'E' + e; }
      const b = fmtListNum(n, f);
      if (a !== b && ex.length < 5) ex.push(f + ' ' + n + ': ' + JSON.stringify(a) + ' ≠ ' + JSON.stringify(b));
    }
    for (const n of NUMS) { const a = Ref.roman(n), b = roman(n); if (a !== b && ex.length < 10) ex.push('roman ' + n + ': ' + a + ' ≠ ' + b); }
    expect(ex).toEqual([]);
  });
  test('記号の書体の文字が 0.10781 の TypeScript と同じ', () => {
    const ex: string[] = [];
    const codes: number[] = [];
    for (let c = 0; c < 0x300; c++) codes.push(c);
    for (let c = 0xF000; c <= 0xF100; c++) codes.push(c);
    codes.push(NaN, -5, 70000, 0x1F44D, 0xFFFF, 0x10000, 2 ** 40, 0xEFFF);
    for (const font of ['Symbol', 'Wingdings', 'WINGDINGS 2', 'Wingdings 3', 'Arial', '', null, 'MT Extra Symbol', 'İSymbol', 'symbolx']) {
      for (const c of codes) {
        let a: string; try { a = Ref.mapSymbol(font, c); } catch (e) { a = 'E' + e; }
        if (a === undefined) continue;   // Symbol の小数の番号 (呼ぶ所からは来ない)
        const b = mapSymbol(font, c);
        if (a !== b && ex.length < 5) ex.push(font + ' ' + c + ': ' + JSON.stringify(a) + ' ≠ ' + JSON.stringify(b));
      }
    }
    expect(ex).toEqual([]);
  });
});
