// @vitest-environment happy-dom
// 【追加 0.8781】表示用ライブラリが文書の作りを断った英語の文は、壊れたファイルの知らせ (FormatError) にする (「ビューワの不具合」と出さない)
import { describe, expect, test } from 'vitest';
import { libFormatError } from '../../src/app/formats/office/office-view';
import { FormatError, failText } from '../../src/common/errors';

describe('libFormatError', () => {
  test('部品の一覧の無い pptx', () => {
    const e = new Error('This file is not an Office Open XML document: the ZIP archive is not an OPC package (missing [Content_Types].xml)');
    const f = libFormatError(e);
    expect(f).toBeInstanceOf(FormatError);
    const t = failText('この PowerPoint のファイル', f);
    expect(t).toContain('部品の一覧 ([Content_Types].xml) がありません');
    expect(t).toContain('ファイルが壊れているか、形式が違うようです');
    expect(t).not.toContain('不具合');
  });
  test.each([
    ['This file is not an Office Open XML document: the OPC package has no main document part (ppt/presentation.xml)', '本文の部品がありません'],
    ["header inconsistency detected: data descriptor flag mismatch for 'ppt/slides/slide1.xml'", 'ZIP の見出しが食い違っています'],
    ['This file is not an Office Open XML document: the input is not a readable ZIP package: (zip container): OPC ZIP item names must contain only ASCII bytes', 'ZIP の中の部品を読めません (名前や見出しが壊れています)'],
    ['This file is not an Office Open XML document: something else', 'Office Open XML の文書の作りになっていません'],
  ])('%s', (en, ja) => {
    expect(libFormatError(new Error(en))?.message).toBe(ja);
  });
  test('ほかの失敗 (ライブラリの中の誤りなど) は今までどおり', () => {
    expect(libFormatError(new Error('Image effect preparation or evaluation failed'))).toBeNull();
    expect(libFormatError('x')).toBeNull();
  });
});
