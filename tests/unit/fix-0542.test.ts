// @vitest-environment happy-dom
// 【追加 0.542】危なそうな出口 3 つの直しの単体試験。#view-doc の種類の固定、Markdown の消毒、レイヤの色。
// 試験用の DOM では DOMPurify が正しく動かないので、ここでは内蔵の予備で見る。本物の DOMPurify は tests/regress/sanitize-browser.mjs が Edge で見る。
import { beforeAll, describe, expect, test } from 'vitest';
import '../../src/common/wasm/vendor';   // DOMPurify を置く
import '../../src/common/text/sanitize';
import { safeCssColor } from '../../src/app/base/prelude';
import { MdRender } from '../../src/app/formats/text/md-render';

beforeAll(async () => { await MdRender.ready(); });   // 【追加 0.10001】整形の部品 (rust/md) を読む
import { PdfDisplay } from '../../src/app/formats/pdf/pdf-view';

delete (window as any).EDelivViewer.DOMPurify;
const San = () => (window as any).EDelivViewer.HtmlSanitizer as { sanitizeMarkdown(h: string): string; engine(): string };
const dom = (h: string) => { const d = document.createElement('div'); d.innerHTML = h; return d; };

describe('#view-doc の PDF', () => {
  test('種類は元のファイルによらず application/pdf に固定する', () => {
    for (const type of ['', 'text/html', 'application/pdf']) {
      const b = PdfDisplay.pdfBlob(new File(['<script>1</script>'], 'a.pdf', { type }));
      expect(b.type).toBe('application/pdf');
      expect(b.size).toBe(18);
    }
  });
  test('先頭 1024 バイトの中に %PDF- があれば PDF と見る', async () => {
    expect(await PdfDisplay.looksPdf(new Blob(['%PDF-1.7\n']))).toBe(true);
    expect(await PdfDisplay.looksPdf(new Blob(['\n\n junk %PDF-1.4']))).toBe(true);
  });
  test('無ければ PDF と見ない', async () => {
    expect(await PdfDisplay.looksPdf(new Blob(['<html><script>alert(1)</script></html>']))).toBe(false);
    expect(await PdfDisplay.looksPdf(new Blob(['']))).toBe(false);
    expect(await PdfDisplay.looksPdf(new Blob(['x'.repeat(1024) + '%PDF-1.7']))).toBe(false);
  });
});

describe('Markdown の消毒', () => {
  const RICH = [
    '# 見出し', '', '[外](https://example.jp/a) [メール](mailto:a@example.jp) <https://example.jp/b>', '',
    '- [x] 済み', '- [ ] まだ', '', '本文[^1]', '', '[^1]: 脚注', '',
    '| 左 | 中 | 右 |', '|:---|:--:|--:|', '| a | b | c |', '',
    '3. 三', '4. 四', '', '```js', 'const a = 1;', '```', '', '> 引用 **太** *斜* ~~消~~ `符`', '', '---', '', '![図](https://example.jp/x.png)',
  ].join('\n');

  test('今の表示 (リンク・チェックボックス・脚注・表の寄せ・番号) は変わらない', () => {
    const html = MdRender.render(RICH);
    const after = San().sanitizeMarkdown(html);
    expect(dom(after).innerHTML).toBe(dom(html).innerHTML);
    const d = dom(after);
    expect(d.querySelector('a[href="https://example.jp/a"]')).not.toBeNull();
    expect(d.querySelector('a[href^="mailto:"]')).not.toBeNull();
    expect(d.querySelectorAll('input[type="checkbox"]').length).toBe(2);
    expect(d.querySelector('section.footnotes')).not.toBeNull();
    expect(d.querySelector('th[style*="text-align"]')).not.toBeNull();
    expect(d.querySelector('ol[start="3"]')).not.toBeNull();
  });
  test('悪意のある HTML は落とす', () => {
    const d = dom(San().sanitizeMarkdown('<a href="javascript:alert(1)">x</a><img src=x onerror=a><script>a()</script>' +
      '<svg onload=a></svg><iframe></iframe><input type="text" onfocus=a><form action=x></form>' +
      '<p style="background:url(https://e.jp/x)" onclick=a>y</p><a href="//evil.example/x">z</a><td style="text-align:left;color:red">w</td>'));
    expect(d.querySelector('img,script,svg,iframe,form')).toBeNull();
    expect(d.querySelector('input')).toBeNull();
    expect(d.querySelector('[onclick],[onerror],[onload],[onfocus]')).toBeNull();
    expect(d.querySelector('[style]')).toBeNull();
    for (const a of d.querySelectorAll('a')) expect(a.getAttribute('href')).toBeNull();
  });
  test('属性パネル用の sanitize の許可は広がっていない', () => {
    const s = (window as any).EDelivViewer.sanitize as (h: string) => string;
    const d = dom(s('<a href="https://e.jp/">x</a><input type="checkbox"><section>y</section><p style="text-align:left">z</p>'));
    expect(d.querySelector('a')?.getAttribute('href') ?? null).toBeNull();
    expect(d.querySelector('input,section,[style]')).toBeNull();
  });
});

describe('レイヤの色', () => {
  test('今使う形は通す', () => {
    for (const v of ['#fff', '#FFFF', '#ff0000', '#ff000080', 'rgb(1,2,3)', 'rgba(1, 2, 3, 0.5)', 'hsl(120, 50%, 50%)', 'hsla(120,50%,50%,0.5)']) {
      expect(safeCssColor(v, '#ffffff')).toBe(v);
    }
  });
  test('ほかは既定の色にする', () => {
    for (const v of ['red;background:url(https://e.jp/x)', '" onclick="a', 'url(x)', '#ggg', '#12345', 'expression(a)', 'rgb(1,2)', 'rgb(1,2,3);x:y', '', null, undefined, 3]) {
      expect(safeCssColor(v, '#ffffff')).toBe('#ffffff');
    }
  });
});
