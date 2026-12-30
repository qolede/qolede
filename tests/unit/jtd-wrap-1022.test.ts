// @vitest-environment happy-dom
// 【追加 0.1022】一太郎の回り込み。/Frame の語 25 に 0x80・0x100・0x200 のどれかがあり 4 が無い枠は、目印の前に枠の大きさの浮き
// (.jtd-wrap、CSS の float) を入れて文字をよけさせる。狭い文字枠はよけない。読み方は ezpzfile-jtd 0.5.14 の frames.rs
import { describe, expect, test } from 'vitest';
import { JtdX } from '../../src/office-core/jtd/jtdx';
import { renderJtd } from '../../src/office-core/jtd/layout';

const page = { paperMm: [210, 297], marginsMm: [30, 30, 30, 30], charsPerLine: 40, linesPerPage: 40, fontPt: 10.5, columns: 1, colGapMm: 0, vertical: false, pageStart: 1, headers: [] };
const box = (id: number, x: number, y: number, w: number, hh: number) => ({ layout: id, blocks: [{ type: 'paragraph', runs: [{ text: '枠' + id, style: {} }] }],
  pad: [0, 0, 0, 0], vertical: false, sizePt: null, lineGap: null, halfChars: null, textColor: null, border: null, frame: { id, kind: 2, item: 0, x, y, w, h: hh, fixed: false, onText: false, wrap: 0x380 } });
async function render(textBoxes: any[], wrapFrames: number[]) {
  const anchors = textBoxes.map((b, k) => ({ kind: 'imageAnchor', frameRef: b.frame.id, byteStart: k * 2 }));
  const blocks = Object.assign([{ type: 'paragraph', runs: [...anchors.map((_, k) => ({ text: '', style: {}, anchor: k })), { text: '本文', style: {} }] }], { tabMm: null });
  const model: any = { formatted: { page, blocks, fonts: new Map(), textBoxes, fixedFrames: [], wrapFrames }, blocks: [], boxes: [], images: [], vectors: [], anchors, snapTexts: [], warnings: [], stats: {} };
  const host = document.createElement('div');
  document.body.appendChild(host);
  await renderJtd(model, host, null, null, '');
  return host;
}
describe('一太郎の回り込み', () => {
  test('/Frame の語 25 を読む', () => {
    const words = new Array(26).fill(0);
    words[1] = 9; words[2] = 4; words[25] = 0x300;
    const p = words.flatMap(v => [v >> 8 & 255, v & 255]);
    const rec = [0x01, 0x02, 0, p.length, ...p];
    expect(JtdX.frames(new Uint8Array([0, 1, 0, 4, 0, 2, 0, 1, ...rec]))[0].wrap).toBe(0x300);
  });
  test('段の幅いっぱいの文字枠は、文字を枠の下へ送る浮きを入れる', async () => {
    const host = await render([box(3, 0, 4000, 15000, 2000)], [3]);
    const sp = host.querySelector<HTMLElement>('.jtd-wrap')!;
    expect(sp).not.toBeNull();
    expect(sp.style.float).toBe('left');
    expect(sp.nextElementSibling!.classList.contains('jtd-anchor')).toBe(true);
    host.remove();
  });
  test('狭い文字枠・回り込みでない枠はよけない', async () => {
    const host = await render([box(3, 0, 4000, 3000, 2000), box(4, 5000, 8000, 15000, 2000)], [3]);
    expect(host.querySelectorAll('.jtd-wrap').length).toBe(0);
    host.remove();
  });
});
