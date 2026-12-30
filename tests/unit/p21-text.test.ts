// 【追加 0.446】P21 (STEP) の値の文字の読み方 (cad-engine/p21-text.ts。0.445 までは P21Reader の中) の試験
import { expect, test } from 'vitest';
import { p21DecodeStepString, p21StripQuotes, p21Unquote } from '../../src/cad-engine/sxf/p21-text';
import { p21RefList } from './ref/cad-11944/p21-text';
import { P21Reader } from '../../src/cad-engine/sxf/p21';
// 【変更 0.10972】AP202 の読みは Rust に移した。前の書き方の関数は凍結した控えで確かめる
import { P21Ap202Parser } from './ref/sxf-10972/sxf-p21';

const B = '\\';   // バックスラッシュ 1 文字
test('引用符を外し、X2・X の符号と 2 つ重ねの引用符を戻す', () => {
  expect(p21StripQuotes(" 'abc' ")).toBe('abc');
  expect(p21Unquote("'" + B + 'X2' + B + '56F397625C64' + B + 'X0' + B + "'")).toBe('図面層');
  expect(p21DecodeStepString("It''s " + B + 'X' + B + '41')).toBe("It's A");
  expect(p21DecodeStepString(B + 'X2' + B + 'ZZZZ' + B + 'X0' + B)).toBe('ZZZZ');   // 16 進でない値は文字のまま
});
test('参照の並びを数にする', () => {
  expect(p21RefList('(#1, #22,#x, 3)')).toEqual([1, 22, 3]);
});
test('P21Reader・P21Ap202Parser の渡す口は同じ結果', () => {
  expect(P21Reader.unquote("'" + B + 'X2' + B + '56F3' + B + 'X0' + B + "'")).toBe('図');
  expect(P21Ap202Parser.parseRefList('(#5)')).toEqual([5]);
});
