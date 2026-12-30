// @vitest-environment happy-dom
// 【追加 0.12311】一太郎の行取り: 行の高さが、標準の行送りの 1 倍・2 倍になる文書
import { expect, test } from 'vitest';
import { JtdX } from '../../src/office-core/jtd/jtdx';
import { renderJtd } from '../../src/office-core/jtd/layout';

const u16 = (v: number) => [v >> 8 & 255, v & 255];
const u32 = (v: number) => [v >>> 24 & 255, v >>> 16 & 255, v >>> 8 & 255, v & 255];
const viewStyles = (recs: [number, number[]][]) => {
  const body = recs.flatMap(([t, p]) => [...u16(t), ...u16(p.length), ...p]);
  return new Uint8Array([0, 1, 0, 2, 0x10, 0, ...u32(body.length), ...body]);
};
const FIXED = [0xc3, 1, ...u16(167), 1, ...u16(87)];   // 字数と行数の両方を決める (ビット 0 と 6 の値が 1)

test('1007 の 2 つ目の印のビット 1 の値が奇数で、100B の値がどちらも 1 の文書だけを行取りとして読む', () => {
  const grid = (m: number[], b: number[]) => JtdX.pageSetup(viewStyles([[0x1006, [1, ...u32(388)]], [0x1007, m], [0x100b, b]]))!.lineGrid;
  expect(grid([0x84, 7, 0, 0, 0x86, 7, 10, 7], FIXED)).toBe(true);
  expect(grid([0x80, 0, 0, 0x86, 9, 10, 7], FIXED)).toBe(true);
  expect(grid([0x84, 7, 0, 0, 0x84, 10, 7], FIXED)).toBeUndefined();   // ビット 1 の値が無い
  expect(grid([0x84, 5, 0, 0, 0x07, 0, 14, 8], FIXED)).toBeUndefined();   // 偶数
  expect(grid([0x84, 7, 0, 0, 0x86, 7, 8, 7], [0x82, ...u16(621), ...u16(86)])).toBeUndefined();   // 字数と行数を決めていない
});

const heights = async (lineGrid: boolean, pts: number[]) => {
  const page = { paperMm: [210, 297], marginsMm: [30, 30, 30, 30], charsPerLine: 40, linesPerPage: 40, fontPt: 11, columns: 1, colGapMm: 0, vertical: false, lineGrid };
  const blocks = Object.assign(pts.map(sizePt => ({ type: 'paragraph', align: 'left', runs: [{ text: '字', style: { sizePt } }] })), { tabMm: null, lineMark: true, pitches: [[388, 555]] });
  const model: any = { formatted: { page, blocks, fonts: new Map() }, blocks: [], boxes: [], images: [], vectors: [], anchors: [], warnings: [], stats: {} };
  const host = document.createElement('div');
  document.body.appendChild(host);
  await renderJtd(model, host, null, null, '');
  host.remove();
  return [...host.querySelectorAll<HTMLElement>('.jtd-page p, .jtd-page .ofd-p')].map(e => parseFloat(e.style.lineHeight));
};

test('行取りの行の高さは、字が 1 行に入れば標準の行送り、入らなければ 2 行ぶん', async () => {
  const on = await heights(true, [12, 13]), off = await heights(false, [12, 13]);
  expect(on[0]).toBeCloseTo(5.55, 1);
  expect(on[1]).toBeCloseTo(11.1, 1);
  expect(off[0]).toBeCloseTo(5.55 + 25.4 / 72, 1);
  expect(off[1]).toBeCloseTo(5.55 + 2 * 25.4 / 72, 1);
});
