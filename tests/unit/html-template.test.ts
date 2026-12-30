// @vitest-environment happy-dom
// 【追加 0.547】html テンプレート (src/common/html.ts) の単体試験。
import { describe, expect, test } from 'vitest';
import { SafeHtml, escapeHtml, html, raw, setHtml } from '../../src/common/text/html';
import { escapeHtml as fromPrelude } from '../../src/app/base/prelude';

describe('値のエスケープ', () => {
  test('script・img onerror は文字になる', () => {
    expect(html`<p>${'<script>a()</script>'}</p>`.value).toBe('<p>&lt;script&gt;a()&lt;/script&gt;</p>');
    expect(html`<p>${'<img src=x onerror=a>'}</p>`.value).toBe('<p>&lt;img src=x onerror=a&gt;</p>');
  });
  test('属性の引用符を抜けられない', () => {
    for (const q of ['" onclick="a', "' onclick='a"]) {
      const d = document.createElement('div');
      setHtml(d, html`<i title="${q}" lang='${q}'></i>`);
      const i = d.querySelector('i');
      expect(i?.getAttribute('title')).toBe(q);
      expect(i?.getAttribute('onclick')).toBeNull();
    }
    expect(html`${`"'`}`.value).toBe('&quot;&#39;');
  });
  test('アンパサンド・比較の記号', () => {
    expect(html`${'a&b<c>d'}`.value).toBe('a&amp;b&lt;c&gt;d');
    expect(html`${'&amp;'}`.value).toBe('&amp;amp;');
  });
  test('テンプレートの文字はそのまま', () => { expect(html`<b class="x">&nbsp;</b>`.value).toBe('<b class="x">&nbsp;</b>'); });
});

describe('値の種類', () => {
  test('null・undefined は空、数は文字', () => {
    expect(html`[${null}${undefined}]`.value).toBe('[]');
    expect(html`${0} ${1.5} ${-2}`.value).toBe('0 1.5 -2');
  });
  test('配列は各要素を同じ規則でつなぐ', () => {
    expect(html`${['<a>', 1, null, html`<b>`, ['&']]}`.value).toBe('&lt;a&gt;1<b>&amp;');
    expect(html`${[]}`.value).toBe('');
  });
  test('入れ子の html は二重にエスケープしない', () => {
    expect(html`<u>${html`<i>${'<'}</i>`}</u>`.value).toBe('<u><i>&lt;</i></u>');
  });
  test('raw だけが HTML のまま入る', () => {
    expect(html`${raw('<i>&</i>')}`.value).toBe('<i>&</i>');
    expect(html`${'<i>'}`.value).not.toContain('<i>');
  });
  test('結果は SafeHtml で、文字にもできる', () => {
    const h = html`<i>${'a'}</i>`;
    expect(h).toBeInstanceOf(SafeHtml);
    expect(String(h)).toBe('<i>a</i>');
  });
});

test('setHtml は innerHTML に入れる', () => {
  const d = document.createElement('div');
  setHtml(d, html`<b>${'<i>'}</b>`);
  expect(d.querySelector('b')?.textContent).toBe('<i>');
  expect(d.querySelector('i')).toBeNull();
});
test('escapeHtml は本体の入口からも同じもの。文字列でない値は空', () => {
  expect(fromPrelude).toBe(escapeHtml);
  expect(escapeHtml(3)).toBe('');
  expect(escapeHtml(null)).toBe('');
});
