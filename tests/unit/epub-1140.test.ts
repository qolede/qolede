// @vitest-environment happy-dom
// 【追加 0.1140】EPUB の読み取り (formats/ebook/epub-read)。見本の本は tests/fixtures/epub-make.mjs がその場で作る。
// 表示 (影の木・消毒・CSS・縦書き) は Chrome の煙試験 tests/regress/epub-smoke.mjs で確かめる
import { describe, expect, test } from 'vitest';
import { EpubBook, renameEpubProps, resolvePath, scopeSelector, splitImports } from '../../src/app/formats/ebook/epub-read';
import { decodeXmlBytes } from '../../src/common/text-encoding';   // 【変更 0.1563】0.1562 までは epub-read の別名 decodeXml
// @ts-expect-error 試験用の .mjs (型なし)
import { drm, epub2, obfuscatedFont, vertical, fixed } from '../fixtures/epub-make.mjs';

const blob = (b: Uint8Array) => new Blob([b as BlobPart]);

describe('パスの解決', () => {
  test('相対・上・# の後ろ・%xx', () => {
    expect(resolvePath('OEBPS/text/ch1.xhtml', '../images/a.png')).toEqual({ path: 'OEBPS/images/a.png', frag: '' });
    expect(resolvePath('OEBPS/text/ch1.xhtml', 'ch2.xhtml#s%E4%BA%8C')).toEqual({ path: 'OEBPS/text/ch2.xhtml', frag: 's二' });
    expect(resolvePath('OEBPS/text/ch1.xhtml', '#x')).toEqual({ path: 'OEBPS/text/ch1.xhtml', frag: 'x' });
    expect(resolvePath('a/b.xhtml', 'two%20b.html')).toEqual({ path: 'a/two b.html', frag: '' });
    expect(resolvePath('a/b.xhtml', '/root.css')).toEqual({ path: 'root.css', frag: '' });
  });
  test('外・根より上・空は null', () => {
    for (const r of ['https://example.invalid/x', 'javascript:alert(1)', 'data:image/png;base64,AA', '//host/x', '\\\\host\\x', '../../x', '', 'java\tscript:x'])
      expect(resolvePath('OEBPS/a.xhtml', r), r).toBeNull();
  });
});

describe('文字と CSS の下ごしらえ', () => {
  test('XML の宣言の文字コード', () => {
    const sj = new Uint8Array([...new TextEncoder().encode('<?xml version="1.0" encoding="Shift_JIS"?><a>'), 0x93, 0xfa, ...new TextEncoder().encode('</a>')]);
    expect(decodeXmlBytes(sj)).toContain('<a>日</a>');
    expect(decodeXmlBytes(new Uint8Array([0xEF, 0xBB, 0xBF, 0x41]))).toBe('A');
  });
  test('-epub- 付きの性質を今の名前に', () => {
    expect(renameEpubProps('html{-epub-writing-mode: vertical-rl}')).toBe('html{writing-mode: vertical-rl}');
    expect(renameEpubProps('.t{-epub-text-combine: horizontal}')).toBe('.t{text-combine-upright: all}');
    expect(renameEpubProps('a{-webkit-text-emphasis-style: sesame}')).toBe('a{text-emphasis-style: sesame}');
    expect(renameEpubProps('a{-epub-text-orientation: sideways-right}')).toBe('a{text-orientation: sideways}');
  });
  test('@import を取り出す', () => {
    expect(splitImports('@import url("a.css");\n@import \'b.css\' screen;\np{}')).toEqual({ css: '\n\np{}', imports: ['a.css', 'b.css'] });
  });
  test('html・body・:root を入れ物に向け直す (クラス名の html は変えない)', () => {
    expect(scopeSelector('html')).toBe('.epub-html');
    expect(scopeSelector('html.vrtl body > p, :root')).toBe('.epub-html.vrtl .epub-body > p, .epub-html');
    expect(scopeSelector('.html p.body')).toBe('.html p.body');
  });
});

describe('本を開く', () => {
  test('EPUB 3: 目録・読む順・目次 (nav)・表紙・右開き', async () => {
    const b = await EpubBook.open(blob(vertical()));
    expect(b.pkg.meta.title).toBe('縦書きの試験本');
    expect(b.pkg.meta.creators).toEqual(['作者']);
    expect(b.pkg.meta.language).toBe('ja');
    expect(b.pkg.meta.version).toBe('3.0');
    expect(b.pkg.spine.map(s => s.path)).toEqual(['OEBPS/text/ch1.xhtml', 'OEBPS/text/ch2.xhtml']);
    expect(b.pkg.rtl).toBe(true);
    expect(b.pkg.fixed).toBe(false);
    expect(b.pkg.coverPath).toBe('OEBPS/images/red.png');
    expect(b.toc.map(t => [t.label, t.path, t.frag, t.depth])).toEqual([
      ['第一章　はじまり', 'OEBPS/text/ch1.xhtml', '', 0], ['第二章', 'OEBPS/text/ch2.xhtml', '', 0], ['二節', 'OEBPS/text/ch2.xhtml', 's2', 1]]);
    expect(b.typeOf('OEBPS/images/red.png')).toBe('image/png');
    expect(b.spineIndexOf('OEBPS/text/ch2.xhtml')).toBe(1);
    expect(new TextDecoder().decode(await b.bytes('OEBPS/style/book.css'))).toContain('@import');
  });
  test('EPUB 2: NCX の目次・%20 の名前・linear="no"・作者 2 人', async () => {
    const b = await EpubBook.open(blob(epub2()));
    expect(b.pkg.meta.creators).toEqual(['A', 'B']);
    expect(b.pkg.spine.map(s => [s.path, s.linear])).toEqual([['one.html', true], ['two b.html', false]]);
    expect(b.toc.map(t => [t.label, t.path, t.frag, t.depth])).toEqual([['Chapter One', 'one.html', '', 0], ['Part A', 'one.html', 'a', 1], ['Chapter Two', 'two b.html', '', 0]]);
    expect(b.has('two b.html')).toBe(true);
  });
  test('著作権保護 (DRM) は開かずに理由を出す', async () => {
    await expect(EpubBook.open(blob(drm()))).rejects.toThrow(/著作権保護 \(DRM\)/);
  });
  test('書体の難読化だけなら開き、その書体は使わない', async () => {
    const b = await EpubBook.open(blob(obfuscatedFont()));
    expect(b.obfuscated.has('OEBPS/f.otf')).toBe(true);
    expect(b.notes.join('')).toContain('難読化');
  });
  test('固定レイアウト', async () => {
    const b = await EpubBook.open(blob(fixed()));
    expect(b.pkg.fixed).toBe(true);
    expect(b.pkg.spine.every(s => s.fixed)).toBe(true);
    expect(b.pkg.opfPath).toBe('item/standard.opf');
  });
  test('EPUB でない ZIP', async () => {
    // @ts-expect-error 試験用の .mjs
    const { buildZip } = await import('../fixtures/zip-make.mjs');
    await expect(EpubBook.open(blob(buildZip([{ name: 'a.txt', data: Buffer.from('x') }])))).rejects.toThrow(/目録 \(OPF\) が見つかりません/);
  });
});
