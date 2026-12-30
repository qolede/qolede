// 【追加 0.9651】XML の読み取りの誤りの理由 (ブラウザーの英語) に日本語を添える
import { describe, expect, test } from 'vitest';
import { xmlReasonJa } from '../../src/common/text/xml-error';

describe('xmlReasonJa', () => {
  test.each([
    // Chromium 158 の読み取り (2026-12 に Chrome で確かめた文)
    ['Unexpected end of stream: still inside the root element', 'ファイルが途中で終わっています (要素が閉じていません'],
    ['Unexpected end of stream: no root element found', '要素がありません'],
    ['Unexpected end of stream', 'ファイルが途中で終わっています ('],
    ['Unexpected closing tag: c != b', '開きタグと閉じタグが合いません'],
    ['Unexpected entity: foo', '定義されていない実体参照'],
    ["Attribute 'x' is redefined", '同じ属性が 2 度'],
    ['Invalid character U+0001', 'XML で使えない文字'],
    ['Unexpected characters outside the root element: t', '根の要素の外に'],
    ['Element a:b prefix is unbound', '名前空間の接頭辞'],
    ['Entity too big', '実体の展開が大きすぎます'],
    // libxml2 (それより前の Chromium)
    ['Premature end of data in tag a line 1', 'ファイルが途中で終わっています ('],
    ['Opening and ending tag mismatch: b line 1 and c', '開きタグと閉じタグが合いません'],
    ['Extra content at the end of the document', '根の要素の外に'],
    ["Entity 'foo' not defined", '定義されていない実体参照'],
    ['Document is empty', '要素がありません'],
    // 【追加 0.9671】
    ['Unexpected token: <', '書き方の誤りです'],
    ['Unexpected token inside qualified name: 1', '書き方の誤りです'],
    ["Unexpected token '--' before ' '", '書き方の誤りです'],
    ['StartTag: invalid element name', '書き方の誤りです'],
  ])('%s', (en, ja) => {
    const t = xmlReasonJa(en);
    expect(t.startsWith(ja)).toBe(true);
    expect(t.endsWith('(' + en + ')')).toBe(true);   // 原文は括弧の中に残す
  });
  test('知らない理由はそのまま', () => {
    expect(xmlReasonJa('x')).toBe('x');
  });
});
