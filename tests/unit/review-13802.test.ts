// 速さと安定性のレビュー (2 セット目) で直した所の試験
import { describe, expect, test } from 'vitest';
import { kernelXmlTree } from '../../src/app/formats/ebook/epub-xml';

describe('EPUB の XML の名前空間', () => {
  const ns = (u: string) => kernelXmlTree(`<a xmlns="${u}"/>`);
  test('URI の形でない名前空間は部品では読まず、DOMParser の道に任せる', () => {
    for (const u of ['http://www.w3.org/1999/x html', 'urn:a　b', 'http://www.wp://www.w3.org/', 'http://a.example:b/', 'u%zz', 'a#b#c', 'x&lt;y']) expect(ns(u), u).toBeNull();
  });
  test('ふつうの名前空間は部品で読む', () => {
    for (const u of ['http://www.w3.org/1999/xhtml', 'urn:oasis:names:tc:opendocument:xmlns:container', 'http://purl.org/dc/elements/1.1/', 'http://user@host:80/a%20b#c', '']) expect(ns(u), u).not.toBeNull();
  });
});
