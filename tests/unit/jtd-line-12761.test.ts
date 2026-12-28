// @vitest-environment happy-dom
// 【追加 0.12761】今の一太郎の下線の形 (id 13 の下 4 ビット) と取り消し線 (旗の 0x40)
import { describe, expect, test } from 'vitest';
import type { JtdxPageSetup } from '../../src/office-core/jtdx';
import { renderJtd } from '../../src/office-core/jtd-layout';

const setup: JtdxPageSetup = { paperMm: [210, 297], marginsMm: [30, 30, 30, 30], charsPerLine: 40, linesPerPage: 40, fontPt: 10.5, columns: 1, colGapMm: 0, vertical: false, headers: [], pageStart: 1 };
async function draw(style: object) {
  const blocks = Object.assign([{ type: 'paragraph', align: 'left', runs: [{ text: '字', style, ruby: null, inline: false }] }], { tabMm: null, lineMark: true });
  const model: any = { formatted: { page: setup, blocks, fonts: new Map() }, blocks: [], boxes: [], images: [], vectors: [], anchors: [], warnings: [], stats: {} };
  const host = document.createElement('div');
  document.body.appendChild(host);
  await renderJtd(model, host, null, null, '');
  host.remove();
  return host;
}

describe('下線と取り消し線', () => {
  test('下線の種類で、二重線・波線・太い線を描き分ける', async () => {
    const look = async (k: number) => { const s = (await draw({ underline: k })).querySelector<HTMLElement>('.jtd-ul')!.style; return [s.textDecorationStyle || '', s.textDecorationThickness || '']; };
    expect(await look(1)).toEqual(['', '']);
    expect(await look(2)).toEqual(['', '2px']);
    expect(await look(7)).toEqual(['double', '']);
    expect(await look(12)).toEqual(['wavy', '']);
    expect(await look(0x100 + 13)).toEqual(['wavy', '2px']);
  });
  test('取り消し線は下線とは別に引く', async () => {
    const h = await draw({ underline: 12, strike: 7 });
    const s = h.querySelector<HTMLElement>('.jtd-ul s.jtd-st')!;
    expect([s.textContent, s.style.textDecorationStyle]).toEqual(['字', 'double']);
  });
});
