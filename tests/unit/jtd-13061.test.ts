// @vitest-environment happy-dom
// 【追加 0.13061】表の欄の中央寄せ・右寄せの位置と、組み終えた所より後ろの用紙のスタイルの切り替え。入力はこの中で組み立てる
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
const page = { paperMm: [210, 297], marginsMm: [30, 30, 30, 30], charsPerLine: 40, linesPerPage: 40, fontPt: 10.5, columns: 1, colGapMm: 0, vertical: false, pageStart: 1, headers: [] };
const table = [...rec(0x10, [0, 0x8f, 11, 40, 0, 0, 0x1b, 10, 0, 1, 0x1b, 10, 0, 1]), ...rec(0x30, [0, 0, 12, 0]), 0x3042, 0x0a, ...rec(0x30, [0, 13, 25, 0]), 0x3044, 0x0a, 0x0e];
const two = [...rec(0x10, [0, 0x8f, 11, 40, 0, 0, 0x1b, 10, 0, 1, 0x1b, 10, 0, 1]), ...rec(0x30, [0, 0, 12, 0]), 0x3042, 0x0a, ...rec(0x30, [0, 14, 25, 0]), 0x3044, 0x0a, 0x0e];
const shifts = async (align: string) => {
  const blocks: any[] = JtdX.parseBlocks(doc(two))!;
  for (const c of blocks.find(b => b.type === 'table').rows[0].cells) c.align = align;
  const model: any = { formatted: { page, blocks, fonts: new Map() }, blocks: [], boxes: [], images: [], vectors: [], anchors: [], snapTexts: [], warnings: [], stats: {} };
  const host = document.createElement('div');
  document.body.appendChild(host);
  await renderJtd(model, host, null, null, '');
  const out = [...host.querySelectorAll('td:not(.gap)')].map(td => 0 - parseFloat((td.firstElementChild as HTMLElement).style.translate || '0'));
  host.remove();
  return out;
};

describe('行の書式の 1 行の字数がある表の行', () => {
  test('格子を本文の幅 ÷ (2 × 字数) にする', async () => {
    const units = [...rec(0x10, [0, 0x8f, 11, 40, 0, 0, 0x1b, 10, 0, 1, 0x1b, 10, 0, 1, 0x02, 3, 0, 40, 0]), ...rec(0x30, [0, 0, 12, 0]), 0x3042, 0x0a, ...rec(0x30, [0, 13, 40, 0]), 0x3044, 0x0a, 0x0e];
    const blocks: any[] = JtdX.parseBlocks(doc(units))!;
    expect(blocks.find(b => b.type === 'table').rows[0].grid).toBe(40);
    const model: any = { formatted: { page, blocks, fonts: new Map() }, blocks: [], boxes: [], images: [], vectors: [], anchors: [], snapTexts: [], warnings: [], stats: {} };
    const host = document.createElement('div');
    document.body.appendChild(host);
    await renderJtd(model, host, null, null, '');
    const w = parseFloat(host.querySelector<HTMLElement>('table.jtd-ftbl')!.style.width);
    host.remove();
    expect(w).toBeCloseTo((210 - 60) * 96 / 25.4 / 2, -0.5);   // 40 目盛り = 本文の幅の半分
  });
});

describe('用紙のスタイルの大きい字の行の高さ', () => {
  test('文書だけが字数で決めるとき、行送りの 1.02 倍までの字の行は 1 行ぶん', async () => {
    const height = async (docByCount: boolean, byCount: boolean) => {
      const blocks: any = JtdX.parseBlocks(doc([...chars('甲'), 0x0a]))!;
      blocks[0].runs[0].style = { sizePt: 16 };
      const model: any = { formatted: { page: { ...page, byCount }, docByCount, blocks, fonts: new Map() }, blocks: [], boxes: [], images: [], vectors: [], anchors: [], snapTexts: [], warnings: [], stats: {} };
      const host = document.createElement('div');
      document.body.appendChild(host);
      await renderJtd(model, host, null, null, '');
      const out = host.querySelector<HTMLElement>('p.ofd-p span')!.style.lineHeight;
      host.remove();
      return out;
    };
    expect(await height(true, false)).toBe('');   // 行の高さを足さない
    expect(await height(true, true)).toContain('+ 1.9');
  });
});

describe('表の欄の中央寄せ・右寄せ', () => {
  test('次の欄との隙間の分だけ戻す。左寄せと最後の欄は動かさない', async () => {
    const center = await shifts('center'), right = await shifts('right');
    expect(center[0]).toBeGreaterThan(0);
    expect(right[0]).toBeCloseTo(center[0] * 2, 0);
    expect([center[1], right[1]]).toEqual([0, 0]);
    expect(await shifts('left')).toEqual([0, 0]);
  });
});

describe('組み終えた所より後ろの用紙のスタイル', () => {
  const u16s = [...'甲乙丙丁'];
  const line = (c: string) => [...chars(c + '字'), 0x0a];
  const change = rec(0x20, [0, 0x10, 5]);
  const text = [...u16s.slice(0, 2).flatMap(line), ...u16s.slice(2, 3).flatMap(line), ...change, ...line('丁')];
  const lineMark = (done: number, ...d: number[]) => new Uint8Array([...u16(0x0909), ...u32(1), ...u32(done + 3), ...u32(0), ...u32(done), ...d.flatMap(v => [...u16(v & 65535), ...u16(2)])]);
  const pageRec = (i: number, first: number, last: number) => [...u32(i), ...u16(1), ...u16(0), ...u32(first), ...u32(last)];
  const pageMark = new Uint8Array([...Array(12).fill(0), ...pageRec(0, 0, 1)]);
  test('途中までの文書は、記録の所で用紙を改めてスタイルの番号を足す', () => {
    const bl = JtdX.parseBlocks(doc(text), lineMark(1, 3, 3, 3, -20), pageMark)!;
    expect(bl.pageStyles).toEqual([0, 5]);
    expect(bl.map(b => b.page || 0)).toEqual([0, 0, 0, 1]);
  });

  test('切り替えの所の改ページで、本文の無い白い用紙を増やさない', async () => {
    const pages = async (body: number[]) => {
      const blocks: any = JtdX.parseBlocks(doc(body), lineMark(1, 3, 3, 3, -20), pageMark)!;
      const model: any = { formatted: { page, blocks, fonts: new Map() }, blocks: [], boxes: [], images: [], vectors: [], anchors: [], snapTexts: [], warnings: [], stats: {} };
      const host = document.createElement('div');
      document.body.appendChild(host);
      await renderJtd(model, host, null, null, '');
      const out = [...host.querySelectorAll('section.jtd-page')].map(p => p.textContent!.replace(/\s/g, ''));
      host.remove();
      return out.length;
    };
    const head = u16s.slice(0, 3).flatMap(line), tail = line('丁');
    const base = await pages([...head, ...change, ...tail]);
    for (const mid of [[...change, 0x0a, 0x0c], [0x0c, 0x0a, ...change], [...change, 0x0c], [0x0c, ...change], [...change, 0x0c, 0x20, 0x0a, 0x0c], [0x0c, 0x20, 0x0a, 0x0c, ...change], [...change, 0x0a, 0x0c, 0x0a, 0x0c, 0x0a]]) expect([mid.join(), await pages([...head, ...mid, ...tail])]).toEqual([mid.join(), base]);
  });

  test('後ろに残る空白だけの用紙を、文書の終わりでも出さない', async () => {
    const blocks: any = JtdX.parseBlocks(doc([...u16s.slice(0, 3).flatMap(line), ...change, ...line('丁'), 0x0c, 0x20, 0x0a]), lineMark(1, 3, 3, 3, -20), pageMark)!;
    const model: any = { formatted: { page, blocks, fonts: new Map() }, blocks: [], boxes: [], images: [], vectors: [], anchors: [], snapTexts: [], warnings: [], stats: {} };
    const host = document.createElement('div');
    document.body.appendChild(host);
    await renderJtd(model, host, null, null, '');
    expect([...host.querySelectorAll('section.jtd-page')].map(p => p.textContent!.replace(/[\s\u200b]/g, '') !== '')).toEqual([true, true]);
    host.remove();
  });
});
