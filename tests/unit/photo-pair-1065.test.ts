// @vitest-environment happy-dom
// 【追加 0.1065】写真の明るさ・コントラスト (見るときだけ) と、2 枚並べたときの表示のそろえ方
import { describe, expect, test } from 'vitest';
import { PhotoPair } from '../../src/app/formats/image/photo-pair';

function page() {
  document.body.innerHTML = '<div id="content-pane"><button id="tb-photo-tone"></button>' +
    '<div id="photo-pair" hidden><div id="pp-left"><img></div><div id="pp-right"><img></div></div>' +
    '<div id="photo-tone" hidden><input id="pt-bright" type="range" min="30" max="250" value="100"><output id="pt-bright-v"></output>' +
    '<input id="pt-contrast" type="range" min="30" max="250" value="100"><output id="pt-contrast-v"></output></div></div>';
  PhotoPair.el = document.getElementById('photo-pair');
  PhotoPair.tone = document.getElementById('photo-tone');
}
describe('A6 明るさ・コントラスト', () => {
  test('つまみを動かすと表示の場所に filter の値を置き、100% に戻すと外す', () => {
    page();
    (document.getElementById('pt-bright') as HTMLInputElement).value = '150';
    (document.getElementById('pt-contrast') as HTMLInputElement).value = '80';
    PhotoPair.applyTone();
    const pane = document.getElementById('content-pane')!;
    expect(pane.style.getPropertyValue('--photo-tone')).toBe('brightness(1.5) contrast(0.8)');
    expect(document.getElementById('pt-bright-v')!.textContent).toBe('150%');
    expect(document.getElementById('tb-photo-tone')!.classList.contains('tone-on')).toBe(true);
    PhotoPair.resetTone();
    expect(pane.style.getPropertyValue('--photo-tone')).toBe('');
    expect(document.getElementById('tb-photo-tone')!.classList.contains('tone-on')).toBe(false);
  });
});
describe('A2 2 枚並べる', () => {
  test('拡大・移動をそろえるとき、写真の幅をそろえて同じ所を同じ位置に出す (大きさの違う写真でも)', () => {
    page();
    const r = PhotoPair.imgOf('R');
    Object.defineProperty(r, 'naturalWidth', { value: 4000 });
    Object.defineProperty(r, 'naturalHeight', { value: 3000 });
    PhotoPair.st.L = { s: 0.5, x: -10, y: 20, w: 1280, h: 960 };
    PhotoPair.copyView('L', 'R');
    expect(PhotoPair.st.R.s).toBeCloseTo(0.5 * 1280 / 4000, 10);
    expect(PhotoPair.st.R.x).toBe(-10);
    expect(r.style.transform).toBe('translate(-10px,20px) scale(' + PhotoPair.st.R.s + ')');
  });
});
