// @vitest-environment happy-dom
// 【追加 0.4021】61 回目のコード全体レビュー (誤り・安定 1/2)。R1 改ページの無い長い 1 ページの文書を全体・高さに合わせると 25 % の細い帯になる
import { describe, expect, test } from 'vitest';
import { OfficeView } from '../../src/app/formats/office/office-view';

/** 右ペイン (#view-office 900×700) に、幅 794 px・高さ h の用紙 1 枚の文書を置く */
function place(h: number, vert = false) {
  document.body.innerHTML = '<div id="view-office"></div>';
  const el = document.getElementById('view-office')!;
  Object.defineProperty(el, 'clientWidth', { value: 900, configurable: true });
  Object.defineProperty(el, 'clientHeight', { value: 700, configurable: true });
  const box = document.createElement('div');
  box.className = 'ofd-doc';
  const page = document.createElement('div');
  page.className = 'ofd-page' + (vert ? ' ofd-vert' : '');
  Object.defineProperty(page, 'offsetWidth', { value: 794, configurable: true });
  Object.defineProperty(page, 'offsetHeight', { value: h, configurable: true });
  Object.defineProperty(box, 'scrollWidth', { value: 826, configurable: true });
  Object.defineProperty(box, 'scrollHeight', { value: h + 32, configurable: true });
  box.appendChild(page);
  el.appendChild(box);
  OfficeView.lib = null;
  OfficeView.content = box;
  OfficeView.zoom = 1;
  return box;
}
const a4 = 794 * 297 / 210 + 32;

describe('R1 長い 1 ページの文書を全体・高さに合わせる', () => {
  test('43 万 px の 1 ページは A4 の比の高さに合わせる (0.4001 までは下限の 25 %)', () => {
    place(431852);
    OfficeView.fit('both');
    expect(OfficeView.zoom).toBeCloseTo((700 - 4) / a4, 5);
    OfficeView.fit('height');
    expect(OfficeView.zoom).toBeCloseTo((700 - 4) / a4, 5);
  });
  test('ふつうの A4 の用紙・A4 の比の 2 倍までは今までどおり用紙の高さで', () => {
    place(1123);
    OfficeView.fit('both');
    expect(OfficeView.zoom).toBeCloseTo((700 - 4) / (1123 + 32), 5);
    place(2200);
    OfficeView.fit('height');
    expect(OfficeView.zoom).toBeCloseTo((700 - 4) / (2200 + 32), 5);   // 2 倍 (2,246 px) より短い
  });
  test('幅に合わせる・縦書きの用紙は変えない', () => {
    place(431852);
    OfficeView.fit('width');
    expect(OfficeView.zoom).toBeCloseTo((900 - 4) / (794 + 32), 5);
    place(431852, true);
    OfficeView.fit('both');
    expect(OfficeView.zoom).toBe(0.25);
  });
});
