// @vitest-environment happy-dom
// 【追加 0.12921】一太郎の表の罫線 (字の書式の id 7・id 4)、段落の中の改行 (0x0010)、重なる枠の置き方。入力はこの中で組み立てる
import { describe, expect, test } from 'vitest';
import { JtdX } from '../../src/office-core/jtd/jtdx';
import { renderJtd } from '../../src/office-core/jtd/layout';

const u16 = (v: number) => [v >> 8 & 255, v & 255];
const u32 = (v: number) => [v >>> 24 & 255, v >>> 16 & 255, v >>> 8 & 255, v & 255];
const chars = (s: string) => [...s].map(c => c.charCodeAt(0));
function ssmg(data: number[]) {
  const bs = 256, blocks: number[][] = [];
  for (let o = 0; o < data.length; o += bs) { const b = data.slice(o, o + bs); while (b.length < bs) b.push(0); blocks.push(b); }
  const dir = [...u32(0), ...u32(0), ...u32(data.length), ...u32(blocks.length), ...u32(blocks.length), ...blocks.map((_, i) => i).flatMap(u32)];
  return new Uint8Array([...chars('SsmgV.01'), ...u32(1), ...u32(bs), ...u32(blocks.length), ...blocks.flat(), ...dir]);
}
const doc = (units: number[], style: number[] = []) => ssmg([...chars('TextV.01'), ...u32(units.length), ...units.flatMap(u16), ...style]);
// レコード (001C 種類 長さ 中身 長さ 0 種類 001F)
const rec = (cls: number, p: number[]) => [0x1c, cls, p.length + 7, ...p, p.length + 7, 0, cls, 0x1f];
// 位置 at の 1 字だけ、属性 id を 1 にする書式
const oneAt = (at: number, id: number) => [0, ...u32(at), 0xfe, id, 1, 1, 0xff, 0, 0, ...u32(1), 0xfe, id, 1, 0, 0xff, 0];

describe('表の罫線の字の書式 (0.12921)', () => {
  // 2 列の表。1 列目の罫線の項目の語 (左右の縦罫と下の横罫) は 9 番目の字
  const table = [...rec(0x10, [0, 0x8f, 11, 40, 0, 0, 0x1b, 10, 0, 1, 0x1b, 10, 0, 1]), ...rec(0x30, [0, 0, 12, 0]), 0x3042, 0x0a, ...rec(0x30, [0, 13, 25, 0]), 0x3044, 0x0a, 0x0e];
  const lines = (style: number[]) => (JtdX.parseBlocks(doc(table, style))!.find(b => b.type === 'table') as any).rows[0].lines;
  test('書式が無ければ縦も下も引く', () => {
    const l = lines([]);
    expect(l.verticals.length).toBeGreaterThan(0);
    expect(l.below.length).toBeGreaterThan(0);
    expect(l.verticals[0][3]).not.toBe(255);
    expect(l.below[0][2]).not.toBe(255);
  });
  test('id 7 が 1 なら下の横罫を引かない', () => {
    const l = lines(oneAt(9, 7));
    expect(l.below[0][2]).toBe(255);
    expect(l.verticals[0][3]).not.toBe(255);
  });
  test('id 4 が 1 なら縦罫を引かない', () => {
    const l = lines(oneAt(9, 4));
    expect([l.verticals[0][3], l.verticals[0][4]]).toEqual([255, 255]);
    expect(l.below[0][2]).not.toBe(255);
  });
});

const runsOf = (units: number[]) => (JtdX.parseBlocks(doc(units))!.filter(b => b.type === 'paragraph') as any[]).map(p => p.runs);
const page = { paperMm: [210, 297], marginsMm: [30, 30, 30, 30], charsPerLine: 40, linesPerPage: 40, fontPt: 10.5, columns: 1, colGapMm: 0, vertical: false, pageStart: 1, headers: [] };
const show = async (blocks: any, extra: Record<string, unknown> = {}) => {
  const model: any = { formatted: { page, blocks, fonts: new Map(), ...extra }, blocks: [], boxes: [], images: [], vectors: [], anchors: [], snapTexts: [], warnings: [], stats: {}, ...extra };
  const host = document.createElement('div');
  document.body.appendChild(host);
  await renderJtd(model, host, null, null, '');
  return host;
};

describe('段落の中の改行 0x0010 (0.12921)', () => {
  test('段落は分けずに行を改める', () => {
    const p = runsOf([...chars('前'), 0x10, ...chars('後'), 0x0a]);
    expect(p.length).toBe(1);
    expect(p[0].map((r: any) => r.hard ? '/' : r.text)).toEqual(['前', '/', '後']);
  });
  test('画面でも改行し、改行で終わる段落は空の行が増える', async () => {
    const host = await show(JtdX.parseBlocks(doc([...chars('前'), 0x10, ...chars('後'), 0x10, 0x0a]))!);
    const p = [...host.querySelectorAll('p')].find(e => e.textContent!.includes('前'))!;
    expect(p.querySelectorAll('br').length).toBe(2);
    expect(p.textContent).toBe('前後\u200b');
    host.remove();
  });
});

describe('続いた約物の詰め (0.12921)', () => {
  const view = (v: number) => new Uint8Array([0, 1, 0, 2, 0x10, 0, ...u32(6), ...u16(0x1007), ...u16(2), 0x04, v]);
  test('1007 の値のビット 1 が 0 なら詰めない指定になる', () => {
    expect(JtdX.pageSetup(view(4))!.noYk).toBe(true);
    expect(JtdX.pageSetup(view(5))!.noYk).toBe(true);
    expect(JtdX.pageSetup(view(7))!.noYk).toBeUndefined();
  });
  test('画面でも詰めない', async () => {
    const blocks = [{ type: 'paragraph', runs: [{ text: '承認した」）。', style: {} }] }];
    const on = await show(blocks), off = await show(blocks, { page: { ...page, noYk: true } });
    expect(on.querySelectorAll('.jtd-yk').length).toBeGreaterThan(0);
    expect(off.querySelectorAll('.jtd-yk').length).toBe(0);
    on.remove(); off.remove();
  });
});

describe('重なる枠 (0.12921)', () => {
  const box = (k: number) => ({ layout: k, frame: { id: k, kind: 2, x: k * 500, y: 0, w: 2000, h: 1000, wrap: 1, fixed: false }, pad: [0, 0, 0, 0], vertical: false, border: null, blocks: [{ type: 'paragraph', runs: [{ text: '枠', style: {} }] }] });
  const ids = [1, 2, 3, 4];
  const run = async (pageMark: number | undefined) => {
    const blocks = Object.assign([{ type: 'paragraph', runs: [{ text: '本文', style: {} }, ...ids.map((_, k) => ({ text: '', style: {}, anchor: k }))] }], { tabMm: null, pageMark });
    const model: any = { formatted: { page, blocks, fonts: new Map(), textBoxes: ids.map(box), fixedFrames: ids }, blocks: [], boxes: [], images: [], vectors: [], anchors: ids.map(k => ({ kind: 'imageAnchor', frameRef: k, byteStart: k * 2 })), snapTexts: [], warnings: [], stats: {} };
    const host = document.createElement('div');
    document.body.appendChild(host);
    await renderJtd(model, host, null, null, '');
    const n = host.querySelectorAll('.jtd-page > .jtd-tbox').length;
    host.remove();
    return n;
  };
  test('目印の用紙が分かる文書は、重なっていても用紙に置く', async () => {
    expect(await run(-1)).toBeGreaterThan(0);
  });
});
