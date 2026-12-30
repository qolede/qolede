// @vitest-environment happy-dom
// 【追加 0.1141】EPUB の表紙 (一覧の縮小画像) と章ごとの本文 (本文で探す)。見本の本は tests/fixtures/epub-make.mjs がその場で作る
import { describe, expect, test } from 'vitest';
import { EpubBook } from '../../src/app/formats/ebook/epub-read';
import { findAll } from '../../src/common/delivery/fulltext';
// @ts-expect-error 試験用の .mjs (型なし)
import { epub2, fixed, vertical } from '../fixtures/epub-make.mjs';

const open = (b: Uint8Array) => EpubBook.open(new Blob([b as BlobPart]));

describe('表紙', () => {
  test('目録の cover-image', async () => {
    const c = await (await open(vertical())).cover();
    expect(c && c.type).toBe('image/png');
    expect(c && c.size).toBeGreaterThan(50);
  });
  test('cover-image が無ければ最初の章の最初の画像', async () => {
    const c = await (await open(fixed())).cover();
    expect(c && c.type).toBe('image/png');
  });
  test('画像が無ければ null', async () => {
    expect(await (await open(epub2())).cover()).toBeNull();
  });
});

describe('章ごとの本文', () => {
  test('ルビの読みは除き、親字で探せる。章の番号が付く', async () => {
    const t = await (await open(vertical())).texts(1e6);
    expect(t.map(x => x.index)).toEqual([0, 1]);
    expect(t[0].text).toContain('これは試験のための文です。');
    expect(t[0].text).not.toContain('しけん');
    expect(t[0].text).not.toContain('__epubXss');
    expect(findAll(t[1].text, '二節の文').length).toBe(1);
  });
  test('上限の字数で止める', async () => {
    const t = await (await open(vertical())).texts(10);
    expect(t.length).toBe(1);
  });
});
