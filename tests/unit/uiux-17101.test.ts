// @vitest-environment happy-dom
// 【追加 0.17101】Markdown の注意書きの枠・狭い幅の状態表示・スマホの幅の「左に残す」の試験
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, expect, test } from 'vitest';
import { MdRender } from '../../src/app/formats/text/md-render';

const read = (p: string) => fs.readFileSync(path.resolve(__dirname, '../../src', p), 'utf8');
beforeAll(async () => { await MdRender.ready(); });

test('引用の頭の [!NOTE] などは注意書きの枠になる (種類ごとの見出し)', () => {
  const kinds: [string, string, string][] = [['NOTE', 'note', '補足'], ['TIP', 'tip', 'ヒント'], ['IMPORTANT', 'important', '重要'], ['WARNING', 'warning', '警告'], ['CAUTION', 'caution', '注意']];
  for (const [k, cls, name] of kinds) {
    const html = MdRender.render('> [!' + k + ']\n> 本文 **太字**');
    expect(html).toContain('<blockquote class="md-alert md-alert-' + cls + '">\n<p class="md-alert-title">' + name + '</p>');
    expect(html).toContain('<p>本文 <strong>太字</strong></p>');
    expect(html).not.toContain('[!' + k + ']');
  }
});

test('ふつうの引用・知らない種類・文の途中の [!NOTE] は今までどおり', () => {
  expect(MdRender.render('> ふつうの引用')).toBe('<blockquote>\n<p>ふつうの引用</p>\n</blockquote>\n');
  expect(MdRender.render('> [!HOGE]\n> 本文')).toContain('<blockquote>\n<p>[!HOGE]');
  expect(MdRender.render('本文 [!NOTE] です')).toBe('<p>本文 [!NOTE] です</p>\n');
});

test('注意書きの中の HTML は文字のまま', () => {
  const html = MdRender.render('> [!WARNING]\n> <script>alert(1)</script>');
  expect(html).not.toContain('<script>');
  expect(html).toContain('&lt;script&gt;');
});

test('枠の色は白・黒の両方にあり、黒の表示で黒の方を使う', () => {
  const css = read('styles/70-polish.css');
  for (const k of ['tip', 'important', 'warning', 'caution']) expect(css).toMatch(new RegExp('\\.md-alert-' + k + ' \\{ --a: light-dark\\('));
  expect(read('styles/00-base-toolbar.css')).toMatch(/\.md-alert\) \{ color-scheme: dark; \}/);
});

test('狭い幅の状態表示は、決めた順に隠す', async () => {
  const { TouchUi } = await import('../../src/app/shell/touch-ui');
  expect(TouchUi.SB_DROP).toEqual(['sb-thumbs', 'sb-formats', 'sb-mode', 'sb-spec']);
  expect(read('styles/70-polish.css')).toContain('#statusbar .sb-drop { display: none; }');
});

test('「左に残す」は「…その他」にも入口があり、移す順 (FOLDED) には入れない', async () => {
  const { TouchUi } = await import('../../src/app/shell/touch-ui');
  expect(TouchUi.FOLDED).not.toContain('tb-side-pin');
  expect(read('app/shell/touch-ui.ts')).toContain("['tb-side-pin', '左に残す', 'toggle']");
});
