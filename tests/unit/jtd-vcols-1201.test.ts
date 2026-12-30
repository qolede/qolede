// @vitest-environment happy-dom
// 【追加 0.1201】一太郎の縦書きの段組。段の間 (1002 の 3 つ目のマスクのビット 6) を読み、縦書きの用紙に段を上から下へ積む。
// 段数が 1002 に無い文書は、本文の先頭の 0020 レコードの段数を使う (jtdx の parseBlocks の colsMark)
import { describe, expect, test } from 'vitest';
import { JtdX } from '../../src/office-core/jtd/jtdx';
import { renderJtd } from '../../src/office-core/jtd/layout';

const u16 = (v: number) => [v >> 8 & 255, v & 255];
const u32 = (v: number) => [v >>> 24 & 255, v >>> 16 & 255, v >>> 8 & 255, v & 255];
function viewStyles(recs: [number, number[]][]) {
  const body = recs.flatMap(([t, p]) => [...u16(t), ...u16(p.length), ...p]);
  return new Uint8Array([0, 1, 0, 2, 0x10, 0, ...u32(body.length), ...body]);
}

describe('一太郎の縦書きの段組', () => {
  test('1002: 余白、縦書き (ビット 4)、段の間 (ビット 6、1/100 mm) を読む', () => {
    const ps = JtdX.pageSetup(viewStyles([
      [0x1002, [0, 0x78, ...u16(1500), ...u16(1500), ...u16(1300), ...u16(1500), 0x50, 1, ...u16(800)]],
    ]))!;
    expect(ps.vertical).toBe(true);
    expect(ps.marginsMm).toEqual([15, 15, 13, 15]);
    expect(ps.colGapRawMm).toBe(8);
    expect(ps.columns).toBe(1);
  });
  test('段の間はビット 5 が立つと読まない', () => {
    const ps = JtdX.pageSetup(viewStyles([[0x1002, [0, 0x78, ...u16(1500), ...u16(1500), ...u16(1300), ...u16(1500), 0x70, 1, 9, ...u16(800)]]]))!;
    expect(ps.colGapRawMm).toBe(0);
  });
  const page = (over: object = {}) => Object.assign({ paperMm: [210, 297], marginsMm: [15, 15, 13, 15], charsPerLine: 75, linesPerPage: 28, fontPt: 10.5, columns: 1,
    colGapMm: 0, colGapRawMm: 8, vertical: true, pageStart: 1, headers: [] }, over);
  const render = async (pg: object, colsMark?: number) => {
    const blocks = Object.assign([{ type: 'paragraph', runs: [{ text: '科学者と芸術家'.repeat(40), style: {} }] }], { tabMm: null }, colsMark ? { colsMark } : {});
    const model: any = { formatted: { page: pg, blocks, fonts: new Map() }, blocks: [], boxes: [], images: [], vectors: [], anchors: [], snapTexts: [], warnings: [], stats: {} };
    const host = document.createElement('div');
    document.body.appendChild(host);
    await renderJtd(model, host, null, null, '');
    const out = [...host.querySelectorAll<HTMLElement>('.jtd-page')].map(pg => [...pg.querySelectorAll<HTMLElement>('.jtd-vcol')]);
    host.remove();
    return out;
  };
  test('0020 の段数 3: 段の長さ = (本文の高さ − 段の間 × 2) ÷ 3 の箱を 3 つ積む', async () => {
    const pages = await render(page(), 3);
    const cols = pages[0];
    expect(cols.length).toBe(3);
    const h = (297 - 30 - 16) / 3 * 96 / 25.4;
    expect(parseFloat(cols[0].style.height)).toBeCloseTo(h, 0);
    expect(parseFloat(cols[0].style.marginBottom)).toBeCloseTo(8 * 96 / 25.4, 0);
    expect(cols[2].style.marginBottom).toBe('');
    expect(cols.every(c => c.classList.contains('jtd-vbody'))).toBe(true);
  });
  test('段数の印が無ければ 1 段 (今までどおり本文そのものが縦書きの箱)', async () => {
    const pages = await render(page());
    expect(pages[0].length).toBe(0);
  });
  test('横書きの文書は 0020 の段数を使わない', async () => {
    const pages = await render(page({ vertical: false }), 3);
    expect(pages[0].length).toBe(0);
  });
});
