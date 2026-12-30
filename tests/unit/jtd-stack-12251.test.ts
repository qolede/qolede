// @vitest-environment happy-dom
// 【追加 0.12251】一太郎の段組: /PageMark の 2 段目の記録、上下 2 段の用紙、100B の行間
import { describe, expect, test } from 'vitest';
import { JtdX } from '../../src/office-core/jtd/jtdx';
import { renderJtd } from '../../src/office-core/jtd/layout';

const u16 = (v: number) => [v >> 8 & 255, v & 255];
const u32 = (v: number) => [v >>> 24 & 255, v >>> 16 & 255, v >>> 8 & 255, v & 255];
const chars = (s: string) => [...s].map(c => c.charCodeAt(0));
function docText(units: number[]) {
  const data = [...chars('TextV.01'), ...u32(units.length), ...units.flatMap(u16)];
  const bs = 256, blocks: number[][] = [];
  for (let o = 0; o < data.length; o += bs) { const b = data.slice(o, o + bs); while (b.length < bs) b.push(0); blocks.push(b); }
  const dir = [...u32(0), ...u32(0), ...u32(data.length), ...u32(blocks.length), ...u32(blocks.length), ...blocks.map((_, i) => i).flatMap(u32)];
  return new Uint8Array([...chars('SsmgV.01'), ...u32(1), ...u32(bs), ...u32(blocks.length), ...blocks.flat(), ...dir]);
}
// 行の印: 頭 18 バイト (版、1、行の数の上限、0、組み終えた最後の行) と、行ごとの増分・印
const lineMark = (done: number, ...d: number[]) => new Uint8Array([...u16(0x0909), ...u32(1), ...u32(done + 3), ...u32(0), ...u32(done), ...d.flatMap(v => [...u16(v & 65535), ...u16(2)])]);
const pageRec = (i: number, kind: number, first: number, last: number) => [...u32(i), ...u16(kind), ...u16(0), ...u32(first), ...u32(last)];
const pageMark = (...r: number[][]) => new Uint8Array([...Array(12).fill(0), ...r.flat()]);
const lines = [...'甲乙丙丁'].flatMap(c => [...chars(c + '字'), 0x0a]);   // 4 行 (1 行 3 単位)
const viewStyles = (recs: [number, number[]][]) => {
  const body = recs.flatMap(([t, p]) => [...u16(t), ...u16(p.length), ...p]);
  return new Uint8Array([0, 1, 0, 2, 0x10, 0, ...u32(body.length), ...body]);
};

describe('一太郎の段組', () => {
  test('同じ番号の記録 (種類 3) を、同じ用紙の次の段として読む', () => {
    const bl = JtdX.parseBlocks(docText(lines), lineMark(3, 3, 3, 3, 4), pageMark(pageRec(0, 1, 0, 0), pageRec(0, 3, 1, 1), pageRec(1, 1, 2, 2), pageRec(1, 3, 3, 3)));
    expect(bl?.map(b => b.page || 0)).toEqual([0, 1, 1, 1]);
    expect(bl?.pageSegs).toEqual([0, 1, 0, 1]);
    expect(bl?.pageMark).toBe(-1);
  });
  test('段組でない文書には付けない', () => {
    expect(JtdX.parseBlocks(docText(lines), lineMark(3, 3, 3, 3, 4), pageMark(pageRec(0, 1, 0, 1), pageRec(1, 1, 2, 3)))?.pageSegs).toBeUndefined();
  });
  test('途中までしか組んでいない文書の、最後の 1 行だけの 2 段目は使わない', () => {
    const bl = JtdX.parseBlocks(docText(lines), lineMark(3, 3, 3, 3, 4), pageMark(pageRec(0, 1, 0, 1), pageRec(0, 3, 2, 2)));
    expect(bl?.map(b => b.page || 0)).toEqual([0, 0, 0, 0]);
  });
  const draw = async (columns: number, pageSegs?: number[]) => {
    const page = { paperMm: [297, 420], marginsMm: [20, 20, 20, 20], charsPerLine: 40, linesPerPage: 40, fontPt: 10.5, columns, colGapMm: 10, vertical: false };
    const blocks = Object.assign(['甲', '乙', '丙'].map((text, k) => ({ type: 'paragraph', align: 'left', runs: [{ text, style: {} }], ...(k ? { page: 1 } : {}) })), { tabMm: null, lineMark: true, pageMark: -1, pageSegs });
    const model: any = { formatted: { page, blocks, fonts: new Map() }, blocks: [], boxes: [], images: [], vectors: [], anchors: [], warnings: [], stats: {} };
    const host = document.createElement('div');
    document.body.appendChild(host);
    await renderJtd(model, host, null, null, '');
    host.remove();
    return [...host.querySelectorAll('.jtd-page')].map(p => (p.querySelector('.jtd-stack') ? '上下' : '左右') + [...p.querySelectorAll('.jtd-col')].map(c => c.textContent).join('|'));
  };
  test('段の値 2 で 2 段の記録のある横書きは、上下 2 段', async () => {
    expect(await draw(3, [0, 1, 0])).toEqual(['上下甲|乙', '上下丙|']);
  });
  test('段の値 1 は左右 2 段', async () => {
    expect(await draw(2, [0, 1, 0])).toEqual(['左右甲|乙', '左右丙|']);
  });
  test('段の値 2 は、記録が無くても上下 2 段。1 枚に 3 段の記録があれば左右 3 段', async () => {
    expect((await draw(3))[0]).toMatch(/^上下/);
    expect((await draw(3, [0, 1, 1]))[0]).toBe('左右甲|乙|丙');
  });
});

test('割合の行送りは標準の行送りだけに掛け、大きい字の差はそのまま足す。行送り 0 は大きい字でも 0', async () => {
  const page = { paperMm: [210, 297], marginsMm: [30, 30, 30, 30], charsPerLine: 40, linesPerPage: 40, fontPt: 12, columns: 1, colGapMm: 0, vertical: false };
  const p = (style: object, kind: number) => ({ type: 'paragraph', align: 'left', runs: [{ text: '字', style }], feed: { kind, value: 0 } });
  const blocks = Object.assign([p({ sizePt: 24 }, 4), p({ sizePt: 24 }, 8)], { tabMm: null, lineMark: true, pitches: [[423, 800]] });
  const model: any = { formatted: { page, blocks, fonts: new Map() }, blocks: [], boxes: [], images: [], vectors: [], anchors: [], warnings: [], stats: {} };
  const host = document.createElement('div');
  document.body.appendChild(host);
  await renderJtd(model, host, null, null, '');
  host.remove();
  const mm = [...host.querySelectorAll<HTMLElement>('.jtd-fp')].map(e => parseFloat(e.style.lineHeight));
  expect(mm[0]).toBeCloseTo(8 / 4 + 12 * 25.4 / 72, 1);
  expect(mm[1]).toBe(0);
});

test('100B の初めの値が 1 なら、次の値は行間 (1/100 mm)', () => {
  const step = (b: number[]) => JtdX.pageSetup(viewStyles([[0x1006, [1, ...u32(369)]], [0x100b, b]]))!.lineStep;
  expect(step([0x83, 1, ...u16(110), ...u16(148)])).toBe(479);
  expect(step([0x82, ...u16(110), ...u16(148)])).toBeUndefined();
});
