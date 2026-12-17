// @vitest-environment happy-dom
// 【追加 0.6902】表のある縦書きの文書も縦に組む。表は縦書きの本文 (.jtd-vbody) の中に置き、格子の大きさ・位置・行の大きさ・
// 均等割付の幅を行の向き (縦) で決める。罫線は x と y を入れ替えて引く (格子の位置 = 本文の上端から)
import { describe, expect, test } from 'vitest';
import { renderJtd } from '../../src/office-core/jtd-layout';

const page = (vertical: boolean) => ({ paperMm: [210, 297], marginsMm: [30, 30, 20, 20], charsPerLine: 40, linesPerPage: 40, fontPt: 10.5, columns: 1,
  colGapMm: 0, colGapRawMm: 0, vertical, pageStart: 1, headers: [] });
const para = (s: string, extra: object = {}) => ({ type: 'paragraph', align: 'left', runs: [Object.assign({ text: s, style: {} }, extra)] });
const lines = { verticals: [[0, true, true, 0, 0, null, null], [20, true, true, 0, 0, null, null]], below: [], middle: [] };
const render = async (vertical: boolean) => {
  const blocks = Object.assign([
    para('題', { fit: 200 }),
    { type: 'table', width: 40, rows: [{ x0: 0, rules: [], width: 40, feed: null, ruled: true, lines, cells: [{ left: 4, right: 24, paragraphs: [para('席')] }] }] },
  ], { tabMm: null });
  const model: any = { formatted: { page: page(vertical), blocks, fonts: new Map() }, blocks: [], boxes: [], images: [], vectors: [], anchors: [], snapTexts: [], warnings: [], stats: {} };
  const host = document.createElement('div');
  document.body.appendChild(host);
  await renderJtd(model, host, null, null, '');
  return host;
};
// path の d ("Mx1 y1Lx2 y2") の 4 つの数
const ends = (p: Element) => (p.getAttribute('d') || '').match(/-?[\d.]+/g)!.map(Number);

describe('縦書きの文書の表', () => {
  test('表は縦書きの本文の中に置き、格子の大きさは高さ、行の大きさは幅', async () => {
    const host = await render(true);
    const tb = host.querySelector<HTMLElement>('.jtd-vbody .jtd-ftbl')!;
    expect(tb).not.toBeNull();
    const unit = (297 - 60) * 96 / 25.4 / 40 / 4;   // 1 字 = 本文の高さ ÷ 字数、格子 = 1/4 字
    expect(parseFloat(tb.style.height)).toBeCloseTo(20 * unit, 0);
    expect(parseFloat(tb.style.marginTop)).toBeCloseTo(4 * unit, 0);
    expect(tb.style.width).toBe('auto');
    const tr = tb.querySelector<HTMLElement>('tr')!;
    expect(tr.style.width).toMatch(/mm$/);
    expect(tr.style.height).toBe('');
    expect(host.querySelector<HTMLElement>('.jtd-fit')!.style.height).toBe((200 * 0.6 * 25.4 / 72).toFixed(2) + 'mm');
    host.remove();
  });
  test('罫線: 格子の線は横の線 (両端の y が同じ) で、格子の位置の差だけ上下に離れる', async () => {
    const host = await render(true);
    const ps = [...host.querySelectorAll('.jtd-rules path')].map(ends);
    expect(ps.length).toBe(2);
    for (const [, y1, , y2] of ps) expect(y1).toBeCloseTo(y2, 2);
    const unit = (297 - 60) * 96 / 25.4 / 40 / 4;
    expect(ps[1][1] - ps[0][1]).toBeCloseTo(20 * unit, 0);
    host.remove();
  });
  test('横書きの文書は今までどおり (縦の線、幅・左の位置)', async () => {
    const host = await render(false);
    const tb = host.querySelector<HTMLElement>('.jtd-ftbl')!;
    expect(host.querySelector('.jtd-vbody')).toBeNull();
    expect(tb.style.width).toMatch(/px$/);
    expect(tb.style.height).toBe('');
    for (const [x1, , x2] of [...host.querySelectorAll('.jtd-rules path')].map(ends)) expect(x1).toBeCloseTo(x2, 2);
    host.remove();
  });
});
