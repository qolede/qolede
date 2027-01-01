// @vitest-environment happy-dom
// RTF の欄で結果が空のもの: EQ のルビは命令から親文字とふりがなを、ボタンの欄は表示の文字を出す
import { describe, expect, test } from 'vitest';
import { readRtf } from '../../src/office-core/word/rtf';

const items = (s: string) => {
  const m = readRtf(new TextEncoder().encode(s), [] as never);
  return m.blocks.flatMap(b => ('para' in b && b.para ? b.para.items : [])).map(x => [x.text, x.ruby].filter(v => v !== undefined).join('/'));
};

describe('RTF の欄で結果が空のもの', () => {
  test('EQ のルビ', () => {
    expect(items('{\\rtf1 a{\\field{\\*\\fldinst EQ \\\\* jc2 \\\\* "Font:x" \\\\* hps10 \\\\o\\\\ad(\\\\s\\\\up 9(kimon),base)}{\\fldrslt }}b\\par}'))
      .toEqual(['a', 'base/kimon', 'b']);
  });
  test('ボタンの欄は表示の文字', () => {
    expect(items('{\\rtf1 {\\field{\\*\\fldinst MACROBUTTON none Click here}{\\fldrslt }}\\par}')).toEqual(['Click here']);
  });
  test('命令の中の欄の結果が、表示の文字になる', () => {
    expect(items('{\\rtf1 a{\\field{\\*\\fldinst GOTOBUTTON _Toc1\n{\\field{\\*\\fldinst PAGEREF _Toc1 }{\\fldrslt 3 }}}}b\\par}')).toEqual(['a', '3', 'b']);
  });
  test('結果がある欄は、結果だけを出す', () => {
    expect(items('{\\rtf1 {\\field{\\*\\fldinst MACROBUTTON none Name}{\\fldrslt Shown}}\\par}')).toEqual(['Shown']);
  });
  test('ほかの欄の命令は出さない', () => {
    expect(items('{\\rtf1 a{\\field{\\*\\fldinst XE "word"}{\\fldrslt }}b\\par}').join('')).toBe('ab');
  });
});
