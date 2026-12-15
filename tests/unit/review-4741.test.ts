// @vitest-environment happy-dom
// 0.4741 (79 回目のコード全体レビュー、速さ 1/2) の試験。一覧のタイルの幅 (Gallery.tileCssPx) は同じ処理の続きの間は 1 回だけ測る
// (縮小画像の見張りが見えてきたタイルごとに測り、そのたびに一覧全体の配置をやり直していた)。列の数が変わったら・次の処理では測り直す
import { afterEach, describe, expect, test, vi } from 'vitest';

// shell/toolbar は読み込むときに #custom-tooltip を引くので、先に部品を置く
vi.hoisted(() => {
  document.body.innerHTML = ['attr-toggle-btn', 'overlay-attr', 'layer-toggle-btn', 'fullscreen-btn', 'tb-search-clear', 'nav-prev', 'nav-next', 'custom-tooltip', 'overlay-help']
    .map(id => '<div id="' + id + '"></div>').join('') + '<input id="tb-search">';
});
vi.mock('../../src/app/shell/unsupported', () => ({ showUnsupported: vi.fn(), Reopen: { run: null, button: () => document.createElement('button') },
  CadEmpty: { shown: false, onChange: null, isEmpty: () => false, sync: () => {} } }));

import { Gallery } from '../../src/app/shell/gallery';

function tile(width: number) {
  document.getElementById('gallery-container')?.remove();
  const c = document.createElement('div');
  c.id = 'gallery-container';
  const t = document.createElement('div');
  t.className = 'gallery-thumb';
  c.appendChild(t);
  document.body.appendChild(c);
  return vi.spyOn(t, 'getBoundingClientRect').mockImplementation(() => ({ width, height: width, top: 0, left: 0, right: width, bottom: width, x: 0, y: 0, toJSON() {} }) as DOMRect);
}
afterEach(() => { document.getElementById('gallery-container')?.remove(); Gallery._tileMemo = null; });

describe('一覧のタイルの幅を 1 回の処理で 1 回だけ測る', () => {
  test('続けて呼んでも測るのは 1 回。次の処理では測り直す', async () => {
    const spy = tile(150);
    for (let i = 0; i < 50; i++) expect(Gallery.tileCssPx()).toBe(150);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(Gallery.thumbPx()).toBe(Math.round(Math.max(96, Math.min(Gallery.MAX_THUMB_PX, 150 * (window.devicePixelRatio || 1) * Gallery.OVERSAMPLE))));
    expect(spy).toHaveBeenCalledTimes(1);
    await Promise.resolve();
    spy.mockImplementation(() => ({ width: 200, height: 200, top: 0, left: 0, right: 200, bottom: 200, x: 0, y: 0, toJSON() {} }) as DOMRect);
    expect(Gallery.tileCssPx()).toBe(200);
    expect(spy).toHaveBeenCalledTimes(2);
  });
  test('同じ処理の中でも列の数が変わったら測り直す', () => {
    const spy = tile(120);
    const cols = Gallery.cols;
    try {
      expect(Gallery.tileCssPx()).toBe(120);
      Gallery.cols = cols + 1;
      expect(Gallery.tileCssPx()).toBe(120);
      expect(spy).toHaveBeenCalledTimes(2);
    } finally { Gallery.cols = cols; }
  });
  test('タイルが無いときは欄の幅と列の数から求める (今までどおり)', () => {
    const w = Gallery.measureTileCssPx();
    expect(w).toBeGreaterThanOrEqual(40);
  });
});
