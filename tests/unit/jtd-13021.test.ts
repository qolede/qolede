// @vitest-environment happy-dom
// 【追加 0.13021】行の書式 0x20 が種類 9 の表の行の高さ。入力はこの中で組み立てる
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
const height = async (kind: number, sizePt?: number) => {
  const blocks: any[] = JtdX.parseBlocks(doc(table))!;
  const row = blocks.find(b => b.type === 'table').rows[0];
  row.feed = { kind, value: kind === 9 ? 1000 : 0 };
  row.brPt = 14;   // 大きさの指定の無い印が、ページの字より大きい
  if (sizePt) for (const c of row.cells) for (const p of c.paragraphs) for (const r of p.runs) r.style = { ...r.style, sizePt };
  const model: any = { formatted: { page, blocks, fonts: new Map() }, blocks: [], boxes: [], images: [], vectors: [], anchors: [], snapTexts: [], warnings: [], stats: {} };
  const host = document.createElement('div');
  document.body.appendChild(host);
  await renderJtd(model, host, null, null, '');
  return parseFloat((host.querySelector('tr') as HTMLElement).style.height);
};

describe('表の行の送り (行の書式の種類 9)', () => {
  test('指定の無い印の分は足さず、指定した大きい字の分だけ足す', async () => {
    const base = await height(9);
    const big = await height(9, 14);
    expect(base).toBeGreaterThan(0);
    expect(big - base).toBeCloseTo((14 - 10.5) * 25.4 / 72, 1);
  });
});
