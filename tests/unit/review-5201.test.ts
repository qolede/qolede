// @vitest-environment happy-dom
// 【追加 0.5201】速さのレビュー 11 巡目 2 回目 (100 回目) の直しを確かめる。
//   R1 最初に出すシートの値のあるセルが表示用ライブラリの上限を超える xlsx は、ライブラリに渡さない (xlsxFirstSheetValues・OoxmlLib.limitBefore)
//   R2 行を文字のまま読む所 (scanSheetRows) の属性と参照の読み方を手書きにした (結果は 0.5181 と同じ。乱数のシートの比べは review-5181)
import { describe, expect, test } from 'vitest';
import { OOXML_LIB_SHEET_CELLS } from '../../src/common/limits';
import { OoxmlLib } from '../../src/app/formats/office/ooxml-lib';
import { countValueCells } from '../../src/office-core/ooxml/xlsx';
import { scanSheetRows } from './ref/xlsx-ts';   // 【変更 0.9915】0.9914 までのもの (部品 [xlsx.rs] は XML の読み手で読む)

const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const sheetWith = (values: number, pad = 0) => {
  let s = '<worksheet xmlns="' + NS + '"><sheetData>';
  for (let i = 0; i < values; i++) s += i % 3 === 0 ? '<c t="inlineStr"><is><t>a</t></is></c>' : '<c><v>' + i + '</v></c>';
  return s + '<c s="1"/>'.repeat(pad) + '</sheetData></worksheet>';
};

describe('R1 表示用ライブラリの上限を先に見る', () => {
  // 最初に出すシートの選び (xlsxFirstSheetValues) は XML の名前空間を使うので、happy-dom では試せない (Chrome で 80 万セルの xlsx を開いて確かめた)
  test('値のあるセル (<v> と <is>) を数える。値の無いセル・<v/>・<vm> などは数えない', () => {
    const enc = (s: string) => new TextEncoder().encode(s);
    expect(countValueCells(enc(sheetWith(1000, 50)))).toBe(1000);
    expect(countValueCells(enc('<c><v/></c><c><vm>1</vm></c><c><is2>x</is2></c><c r="A1"><v>1</v></c><is>'))).toBe(2);
    expect(countValueCells(enc('<v'))).toBe(0);
    expect(countValueCells(enc(''))).toBe(0);
  });
  test('上限を超えるときだけ、ライブラリが断ったときと同じ例外 (isLimit が真)', () => {
    const e = OoxmlLib.limitBefore({ kind: 'xlsx', firstSheetValues: OOXML_LIB_SHEET_CELLS + 1 });
    expect(e && OoxmlLib.isLimit(e)).toBe(true);
    expect(OoxmlLib.limitBefore({ kind: 'xlsx', firstSheetValues: OOXML_LIB_SHEET_CELLS })).toBeNull();
    expect(OoxmlLib.limitBefore({ kind: 'docx', firstSheetValues: 10 ** 7 })).toBeNull();
    expect(OoxmlLib.limitBefore({ kind: 'xlsx' })).toBeNull();
    expect(OoxmlLib.limitBefore(null)).toBeNull();
  });
});

describe('R2 属性と参照の手書きの読み方', () => {
  test('属性: 引用符 2 種・= の前後の空白・改行とタブは空白に・参照を戻す・名前空間の宣言は null', () => {
    expect(scanSheetRows('<row r = \'1\'  a="x&amp;y" b="1\t2\r\n3" x14ac:dyDescent="0.25"/>')![0].a).toEqual([['r', '1'], ['a', 'x&y'], ['b', '1 2 3'], ['x14ac:dyDescent', '0.25']]);
    expect(scanSheetRows('<row xmlns:x="urn:a" r="1"/>')).toBeNull();
    expect(scanSheetRows('<row r="&bad;"/>')).toBeNull();
  });
  test('参照: 長い 0 の詰め・大きな文字参照・;の無い & は null', () => {
    expect(scanSheetRows('<row><c t="str"><v>&#00065;&#x1F600;&#x3042;</v></c></row>')![0].cells[0].v).toBe('A😀あ');
    expect(scanSheetRows('<row><c><v>&#x;</v></c></row>')).toBeNull();
    expect(scanSheetRows('<row><c><v>&#xD800;</v></c></row>')).toBeNull();
    expect(scanSheetRows('<row><c><v>&amp</v></c></row>')).toBeNull();
    expect(scanSheetRows('<row><c><v>&#1a;</v></c></row>')).toBeNull();
  });
});
