// 【追加 0.12801】2 点を結ぶ線 (/DocumentTextPositionTables) と、傍点 3 の位置
import { describe, expect, test } from 'vitest';
import { JtdX } from '../../src/office-core/jtd/jtdx';

const enc = (s: string) => [...s].flatMap(c => [c.charCodeAt(0) >> 8, c.charCodeAt(0) & 255]);
const u32 = (n: number) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const u16 = (n: number) => [n >> 8, n & 255];
// 本文 1 つだけの DocumentText (SsmgV.01)。fmt: 書式の列
function body(text: string, fmt: number[]): Uint8Array {
  const data = [...[...'TextV.01'].map(c => c.charCodeAt(0)), ...u32(text.length), ...enc(text), ...fmt], block = 256, n = Math.ceil(data.length / block);
  const out = [...[...'SsmgV.01'].map(c => c.charCodeAt(0)), ...u32(1), ...u32(block), ...u32(n)];
  for (let i = 0; i < n * block; i++) out.push(data[i] ?? 0);
  out.push(...u32(0), ...u32(0), ...u32(data.length), ...u32(n), ...u32(n));
  for (let i = 0; i < n; i++) out.push(...u32(i));
  return new Uint8Array(out);
}
const record = (a: number, b: number, kind: number) => [...u32(a), ...u32(b), 2, 1, ...u16(4), ...u16(12), 1, 1, 0, 0, 0, 0, 0, 0, ...u16(kind), ...u32(0x0000ff), 0];
const tables = (...r: number[][]) => new Uint8Array([...[...'TCntV.01'].map(c => c.charCodeAt(0)), ...u16(1), ...u32(r.length), ...u16(0x24), ...r.flat()]);

describe('2 点を結ぶ線', () => {
  test('両端の段落・高さ・横の位置・線の種類と色を読む。線の種類 0 は除く', () => {
    const dt = body('あい\nうえ\n', []);
    expect(JtdX.lines(dt, tables(record(0, 4, 1), record(0, 3, 0)))).toEqual([[0, -1, 1, -1, 2, 1, 4, 12, 1, 1, '#ff0000']]);
  });
  test('記録が無ければ空', () => {
    expect(JtdX.lines(body('あ\n', []), new Uint8Array(20))).toEqual([]);
  });
});
describe('傍点', () => {
  test('旗のビット 24〜25 が 3 は字の上の点', () => {
    const blocks = JtdX.parseBlocks(body('字\n', [0xfe, 20, 4, 0x83, 0, 0, 0, 0xff, 0, 0, ...u32(1)]));
    const p = blocks?.[0];
    expect(p?.type === 'paragraph' ? p.runs[0].style.emphasis : null).toBe('over');
  });
});
