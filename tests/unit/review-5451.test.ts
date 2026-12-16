// @vitest-environment happy-dom
// 【追加 0.5451】速さのレビュー 13 巡目 4 回目。R1 Word の用紙に合わせる倍率を並べる前に見込んで付ける (prefit)、当たれば fit は付け直さない。
// R2 一覧が隠れている間は一覧の列数 (文書の根の --gallery-cols) を変えない
import { describe, expect, test } from 'vitest';
import { OfficeView } from '../../src/app/formats/office/office-view';

/** 右ペイン 900×700 に、style の幅 w px の用紙 1 枚 (高さ h) を置く */
function place(w: number, h: number) {
  document.body.innerHTML = '<div id="view-office"></div>';
  const el = document.getElementById('view-office')!;
  Object.defineProperty(el, 'clientWidth', { value: 900, configurable: true });
  Object.defineProperty(el, 'clientHeight', { value: 700, configurable: true });
  const box = document.createElement('div');
  box.className = 'ofd-doc';
  const page = document.createElement('section');
  page.className = 'ofd-page';
  page.style.width = w + 'px';
  Object.defineProperty(page, 'offsetWidth', { value: Math.round(w), configurable: true });
  Object.defineProperty(page, 'offsetHeight', { value: h, configurable: true });
  Object.defineProperty(box, 'scrollWidth', { value: w + 36, configurable: true });
  Object.defineProperty(box, 'scrollHeight', { value: h + 36, configurable: true });
  box.appendChild(page);
  el.appendChild(box);
  OfficeView.lib = null;
  OfficeView.content = box;
  OfficeView.zoom = 1;
  return box;
}

describe('R1 prefit', () => {
  test('長い文書は prefit の倍率が fit と同じになり、fit は倍率を付け直さない (幅・全体・高さ)', () => {
    for (const mode of ['width', 'both', 'height']) {
      const box = place(816, 352792);
      OfficeView.prefit(mode, 900, 700);
      const z = OfficeView.zoom;
      expect(z).not.toBe(1);
      expect(box.style.zoom).toBe(String(z));
      let called = 0;
      const orig = OfficeView.setZoom;
      OfficeView.setZoom = (v: number) => { called++; orig(v); };
      try { OfficeView.fit(mode); } finally { OfficeView.setZoom = orig; }
      expect(called).toBe(0);
      expect(OfficeView.zoom).toBe(z);
    }
  });
  test('見込みが外れた (短い文書) ときは fit が今までどおり付け直す', () => {
    place(794, 1123);
    OfficeView.prefit('both', 900, 700);
    OfficeView.fit('both');
    expect(OfficeView.zoom).toBeCloseTo((700 - 4) / (1123 + 32), 5);
  });
  test('縦書き・幅の無い用紙は見込まない', () => {
    const box = place(816, 5000);
    box.querySelector('.ofd-page')!.classList.add('ofd-vert');
    OfficeView.prefit('width', 900, 700);
    expect(OfficeView.zoom).toBe(1);
    const box2 = place(816, 5000);
    (box2.querySelector('.ofd-page') as HTMLElement).style.width = '';
    OfficeView.prefit('width', 900, 700);
    expect(OfficeView.zoom).toBe(1);
  });
});

describe('R2 一覧が隠れている間は列数を変えない', () => {
  test('view-folder の幅が 0 なら reflow は何もしない。出ていれば幅で詰める', async () => {
    const { Gallery } = await import('../../src/app/shell/gallery');
    document.body.innerHTML = '<div id="view-folder"></div>';
    const host = document.getElementById('view-folder')!;
    let cw = 1400;
    Object.defineProperty(host, 'clientWidth', { get: () => cw, configurable: true });
    Gallery.want = 12;
    Gallery.apply();
    const wide = Gallery.cols;
    expect(document.documentElement.style.getPropertyValue('--gallery-cols')).toBe(String(wide));
    cw = 0;
    Gallery.reflow();
    expect(Gallery.cols).toBe(wide);
    expect(document.documentElement.style.getPropertyValue('--gallery-cols')).toBe(String(wide));
    cw = 500;
    Gallery.reflow();
    expect(Gallery.cols).toBeLessThan(wide);
  });
});
