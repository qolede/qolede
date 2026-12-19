// @vitest-environment happy-dom
// 【追加 0.803】0.680 のレビューの Markdown 画像代替文字。レビューの台本は 0.762 からの組み立てでは中を取り出せないので、同じ入力をここで試す
import { beforeAll, expect, test } from 'vitest';
import { MdRender } from '../../src/app/formats/text/md-render';

beforeAll(async () => { await MdRender.ready(); });   // 【追加 0.10001】整形の部品 (rust/md) を読む

const alt = (md: string) => {
  const d = document.createElement('div');
  d.innerHTML = MdRender.render(md);
  return (d.querySelector('.md-img')?.textContent || '').replace(/^🖼 /, '');
};

test('画像の代わりの文字に、文字参照・インラインのコード・強調を残す', () => {
  expect(alt('![A & B](https://example.jp/x.png)')).toBe('A & B');
  expect(alt('![A &amp; B](https://example.jp/x.png)')).toBe('A & B');
  expect(alt('![寸法 `A-1` mm](https://example.jp/x.png)')).toBe('寸法 A-1 mm');
  expect(alt('![勾配 &#x31; / 100](https://example.jp/x.png)')).toBe('勾配 1 / 100');
  expect(alt('![**太字**と*斜体*](https://example.jp/x.png)')).toBe('太字と斜体');
});
test('危ない文字は文字として出す (HTML にしない)', () => {
  const d = document.createElement('div');
  d.innerHTML = MdRender.render('![`<img src=x onerror=alert(1)>`](https://example.jp/x.png)');
  expect(d.querySelector('.md-img img')).toBeNull();
  expect(d.querySelector('.md-img')?.textContent).toContain('<img src=x onerror=alert(1)>');
});
