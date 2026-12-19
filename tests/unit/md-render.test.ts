// @vitest-environment happy-dom
// 【追加 0.443】Markdown を HTML にする部品 (app/formats/text/md-render.ts。0.442 までは 03-thumbnails の中) の試験
import { beforeAll, expect, test } from 'vitest';
import { MdRender } from '../../src/app/formats/text/md-render';

beforeAll(async () => { await MdRender.ready(); });   // 【追加 0.10001】整形の部品 (rust/md) を読む

test('見出し・表・リンク (http だけ新しいタブ)・画像は代わりの文字・HTML は文字のまま', () => {
  const html = MdRender.render('# 見出し\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n[外](https://example.jp/) [危](javascript:alert(1))\n\n' +
    '![絵](https://example.jp/a.png) <b>x</b>');
  expect(html).toContain('<h1>見出し</h1>');
  expect(html).toContain('<div class="md-table"><table>');
  expect(html).toContain('<a href="https://example.jp/" target="_blank" rel="noopener noreferrer"');
  expect(html).not.toContain('href="javascript');   // 行き先の無いリンクは文字のまま
  expect(html).toContain('<span class="md-img" title="画像は表示しません: https://example.jp/a.png">🖼 絵</span>');
  expect(html).toContain('&lt;b&gt;x&lt;/b&gt;');
});
test('先頭の --- で囲んだ設定はコードの塊、コメントは出さない', () => {
  const html = MdRender.render('---\ntitle: a\n---\n本文<!-- 消す -->です');
  expect(html).toContain('<pre class="md-code md-front"><code>title: a</code></pre>');
  expect(html).toContain('本文です');
});
