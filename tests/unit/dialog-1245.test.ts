// 【追加 0.1245】全面の窓を <dialog> に (H2)、本体画面に意味のある要素 (H4)。押して確かめるのは tests/regress/dialog-1245.mjs
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';

const read = (f: string) => fs.readFileSync(path.resolve(__dirname, '../..', f), 'utf8');

describe('H2 全面の窓は <dialog>', () => {
  const html = read('src/html/04-app-screen.html');
  test.each(['overlay-help', 'overlay-auth', 'overlay-dmap', 'overlay-fts', 'overlay-inspect'])('%s', (id) => {
    expect(html).toMatch(new RegExp('<dialog id="' + id + '"'));
    expect(html).not.toMatch(new RegExp('<div id="' + id + '"'));
  });
  test('作って足す窓 (読み取り結果・納品の比べ合わせ) も <dialog>', () => {
    expect(read('src/app/shell/read-log-view.ts')).toMatch(/document\.createElement\('dialog'\);[^\n]*\n\s*el\.id = 'overlay-readlog';/);
    expect(read('src/app/delivery/delivery-compare.ts')).toMatch(/document\.createElement\('dialog'\);[^\n]*\n\s*el\.id = 'overlay-compare';/);
  });
  test('7 つとも initModal・modalShow・modalHide を使う', () => {
    for (const f of ['src/app/shell/toolbar.ts', 'src/app/delivery/auth-list.ts', 'src/app/delivery/delivery-map.ts', 'src/app/delivery/fulltext-search.ts',
      'src/app/delivery/inspect-panel.ts', 'src/app/shell/read-log-view.ts', 'src/app/delivery/delivery-compare.ts']) {
      const s = read(f);
      expect(s, f).toMatch(/initModal\(/);
      expect(s, f).toMatch(/modalShow\(/);
      expect(s, f).toMatch(/modalHide\(/);
    }
  });
  test('ブラウザの既定の見た目を戻すのは 7 つの id だけ (パスワードの窓の <dialog> は前のまま)', () => {
    const css = read('src/styles/00-base-toolbar.css');
    expect(css).toMatch(/:where\(#overlay-help, #overlay-auth, #overlay-inspect, #overlay-dmap, #overlay-fts, #overlay-readlog, #overlay-compare\) \{/);
    expect(css).not.toMatch(/:where\(dialog\)/);
  });
});

describe('H4 本体画面の意味のある要素', () => {
  const html = read('src/html/04-app-screen.html');
  test.each([['header', 'toolbar'], ['aside', 'sidebar'], ['main', 'content-pane'], ['footer', 'statusbar']])('<%s id="%s">', (tag, id) => {
    expect(html).toMatch(new RegExp('<' + tag + ' id="' + id + '"'));
  });
});
