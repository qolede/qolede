// 【追加 0.1069】本文で探す (A5・E2): 比べ方・見つけた所・抜き出し・PowerPoint の本文
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { findAll, normQuery, normWithMap, pptxSlideNames, pptxSlideText, snippet } from '../../src/common/delivery/fulltext';

test('全角・半角、大文字・小文字、空白・改行の違いを見ない', () => {
  expect(normQuery(' ＡＢＣ　ｄ e\n')).toBe('abcde');
  const t = '工事名：ＡＢＣ 橋梁\n補修工事';
  expect(findAll(t, 'abc橋梁補修')).toEqual([[4, 9]]);
  expect(t.slice(4, 13)).toBe('ＡＢＣ 橋梁\n補修');
  expect(findAll(t, '  ')).toEqual([]);
  expect(findAll('', 'a')).toEqual([]);
});

test('見つけた所は元の本文の位置。重ならずに全部、max 件まで', () => {
  expect(findAll('aaaa', 'aa')).toEqual([[0, 2], [2, 2]]);
  expect(findAll('x 1 x 1 x 1', 'X1', 2)).toEqual([[0, 3], [4, 3]]);
  // 半角カナ・合成される文字 (ｶﾞ は NFKC で ガ 1 文字)
  expect(findAll('型式ｶﾞｲﾄﾞ', 'ガイド')).toEqual([[2, 5]]);
  // サロゲートの組 (𠮷) の後ろも位置がずれない
  expect(findAll('𠮷野家の天井', '天井')).toEqual([[5, 2]]);
  expect(findAll('ｶ\u3099ｲﾄﾞ', 'ガイド')).toEqual([[0, 5]]);
  const m = normWithMap('A B');
  expect(m.s).toBe('ab'); expect(m.map).toEqual([0, 2]); expect(m.end).toEqual([1, 3]);
});

test('抜き出しは前後を添え、改行は空白に、切った側に …', () => {
  const t = '0123456789\n見つける所\nabcdefghij';
  const [[a, n]] = findAll(t, '見つける');
  expect(snippet(t, a, n, 4)).toEqual({ before: '…789 ', hit: '見つける', after: '所 ab…' });
  expect(snippet('ab', 0, 2)).toEqual({ before: '', hit: 'ab', after: '' });
});

test('PowerPoint のスライドの本文と、スライドの順', () => {
  const xml = '<p:sld><a:p><a:r><a:t>出来形</a:t></a:r><a:r><a:t>管理 &amp; 写真</a:t></a:r></a:p><a:p><a:r><a:t>  </a:t></a:r></a:p><a:p><a:r><a:t>&#x9AD8;さ&lt;1m</a:t></a:r></a:p></p:sld>';
  expect(pptxSlideText(xml)).toBe('出来形管理 & 写真\n高さ<1m');
  expect(pptxSlideNames(['ppt/slides/slide10.xml', 'ppt/slides/_rels/slide1.xml.rels', 'ppt/slides/slide2.xml', 'ppt/slides/slide1.xml', 'ppt/slideLayouts/slideLayout1.xml']))
    .toEqual(['ppt/slides/slide1.xml', 'ppt/slides/slide2.xml', 'ppt/slides/slide10.xml']);
});

test('画面: 窓・ボタン・S キー・Esc・裏の操作を止める・成果品を替えたら忘れる', () => {
  const html = readFileSync('src/html/04-app-screen.html', 'utf8');
  for (const id of ['overlay-fts', 'fts-q', 'fts-go', 'fts-close', 'fts-scope', 'fts-k-pdf', 'fts-k-office', 'fts-k-text', 'fts-summary', 'fts-list', 'tb-fts']) expect(html).toContain('id="' + id + '"');
  const start = readFileSync('src/app/shell/start.ts', 'utf8');
  expect(start).toMatch(/case 's':[\s\S]{0,80}FullText\.open\(\)/);
  expect(start).toMatch(/FullText\.isOpen\(\)[\s\S]{0,200}FullText\.close\(\)/);
  expect(readFileSync('src/app/base/prelude.ts', 'utf8')).toContain("shown('overlay-fts')");
  expect(readFileSync('src/app/shell/dataset-reset.ts', 'utf8')).toContain('FullText.reset()');
  // PDF の本文と印の矩形は PDFium の窓口 (worker) から
  expect(readFileSync('src/pdfium/worker-glue.ts', 'utf8')).toMatch(/FPDFText_GetText[\s\S]*FPDFText_GetRect/);
});
