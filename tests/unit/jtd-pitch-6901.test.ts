// @vitest-environment happy-dom
// 【追加 0.6901】字送り: (本文の幅 ÷ 1 行の字数) を 0.1% だけ詰める (0.6550 までは 1%)。
// 一太郎が折り返した行 (LineMark の行で、段落の最後の行でないもの) は両端揃えにする
import { describe, expect, test } from 'vitest';
import { renderJtd } from '../../src/office-core/jtd-layout';

const page = { paperMm: [210, 297], marginsMm: [30, 30, 20, 20], charsPerLine: 40, linesPerPage: 40, fontPt: 10.5, columns: 1,
  colGapMm: 0, colGapRawMm: 0, vertical: false, pageStart: 1, headers: [] };
const render = async (runs: object[], lineMark: boolean) => {
  const blocks = Object.assign([{ type: 'paragraph', runs }], { tabMm: null }, lineMark ? { lineMark: true } : {});
  const model: any = { formatted: { page, blocks, fonts: new Map() }, blocks: [], boxes: [], images: [], vectors: [], anchors: [], snapTexts: [], warnings: [], stats: {} };
  const host = document.createElement('div');
  document.body.appendChild(host);
  await renderJtd(model, host, null, null, '');
  const pg = host.querySelector<HTMLElement>('.jtd-page')!;
  const ps = [...pg.querySelectorAll<HTMLElement>('p.jtd-fp')];
  host.remove();
  return { pg, ps };
};

describe('一太郎の字送り', () => {
  test('字間 = 170 mm ÷ 40 字 × 0.999 − 文字の大きさ (em)', async () => {
    const { pg } = await render([{ text: 'あいう', style: {} }], false);
    const size = 10.5 * 25.4 / 72;
    expect(parseFloat(pg.style.getPropertyValue('--jtd-ls'))).toBeCloseTo((170 / 40 * 0.999 - size) / size, 4);
  });
  test('LineMark で分けた行は、最後の行の他は両端揃え', async () => {
    const { ps } = await render([{ text: 'あいう', style: {} }, { lineBreak: true, text: '', style: {} }, { text: 'えお', style: {} }, { lineBreak: true, text: '', style: {} }, { text: 'か', style: {} }], true);
    expect(ps.length).toBe(3);
    expect(ps.map(p => p.style.textAlign)).toEqual(['justify', 'justify', '']);
    expect(ps[0].style.textAlignLast).toBe('justify');
  });
});
