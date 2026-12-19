// @vitest-environment happy-dom
// 【追加 0.5221】誤り・安定のレビュー 11 巡目 1 回目 (101 回目) の直しを確かめる。
//   S1 大きな xlsx の行を文字のまま読む scanSheetRows (0.5181) は、DOMParser が誤りにする形 (同じ名前の属性が 2 つ・本文の ]]>・
//      そのままの制御文字) を読まずに null を返す (呼ぶ側が今までどおり DOMParser で読む)
//   S2 MTEXT の背景の枠の幅 (mtextBackground) で、行が十数万あっても RangeError にならない
import { describe, expect, test } from 'vitest';
import { scanSheetRows } from './ref/xlsx-ts';   // 【変更 0.9915】0.9914 までのもの (部品 [xlsx.rs] は XML の読み手で読む)
import { CadMtext, EntityProperties, Point2D, mtextBackground } from '../../src/cad-engine/index';

describe('S1 scanSheetRows は DOMParser が誤りにする形を読まない', () => {
  const ok = '<row r="1"><c r="A1" t="n"><v>1</v></c><c r="B1" t="inlineStr"><is><t>a]]b</t></is></c></row>';
  test('ふつうの形は読む (]] だけは誤りでない)', () => {
    const r = scanSheetRows(ok)!;
    expect(r[0].cells.map(c => [c.v, c.is])).toEqual([['1', null], [null, 'a]]b']]);
  });
  test.each([
    ['同じ名前の属性 (行)', '<row r="1" r="2"><c r="A1"><v>1</v></c></row>'],
    ['同じ名前の属性 (セル)', '<row r="1"><c r="A1" t="n" t="s"><v>1</v></c></row>'],
    ['値の ]]>', '<row r="1"><c r="A1"><v>1]]>2</v></c></row>'],
    ['文字の ]]>', '<row r="1"><c r="A1" t="inlineStr"><is><t>a]]>b</t></is></c></row>'],
    ['値の制御文字', '<row r="1"><c r="A1"><v>1\u00012</v></c></row>'],
    ['文字の制御文字', '<row r="1"><c r="A1" t="inlineStr"><is><t>a\u000Bb</t></is></c></row>'],
    ['属性の制御文字', '<row r="1"><c r="A\u00011"><v>1</v></c></row>'],
    ['値の FFFE', '<row r="1"><c r="A1"><v>1￾</v></c></row>'],
  ])('%s', (_, body) => { expect(scanSheetRows(body)).toBeNull(); });
  test('属性の値の ]]> は XML として正しいので読む', () => {
    expect(scanSheetRows('<row r="1" x="]]>"><c r="A1"><v>1</v></c></row>')![0].a).toEqual([['r', '1'], ['x', ']]>']]);
  });
});

describe('S2 MTEXT の背景の枠', () => {
  const P = () => EntityProperties.of('0', null as any, '', -1);
  test('行が 20 万あっても投げない。幅はいちばん長い行の字数 × 高さ × 0.8', () => {
    const text = Array.from({ length: 200_000 }, (_, i) => i === 7 ? 'ABCDEFGHIJ' : 'A').join('\\P');
    const mt = new CadMtext(new Point2D(0, 0), 2, text, 0, 0, 1, '', P());
    const out = mtextBackground(mt, 1, 1.5, null, P())!;
    expect(out.length).toBeGreaterThan(1);
  });
  test('短い MTEXT の枠は今までと同じ幅', () => {
    const mt = new CadMtext(new Point2D(0, 0), 2, 'AB\\PABCD', 0, 0, 1, '', P());
    const a = mtextBackground(mt, 1, 1, null, P())!;
    const b = (a[0] as any).bounds();
    expect(b.maxX - b.minX).toBeCloseTo(4 * 2 * 0.8, 6);
  });
});
