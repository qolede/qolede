// 【追加 0.12501】行の書式の TLV 01 (行の字の大きさ) と TLV 02 (1 行の字数) の読み。
import { describe, expect, test } from 'vitest';
import { JtdX } from '../../src/office-core/jtd/jtdx';
import { applyStyles } from '../../src/office-core/jtd/read';

const be16 = (v: number) => [v >> 8 & 255, v & 255];
const be32 = (v: number) => [v >>> 24 & 255, v >>> 16 & 255, v >>> 8 & 255, v & 255];
const chars = (s: string) => [...s].map(c => c.charCodeAt(0));
function ssmg(data: number[]) {
  const bs = 256, blocks: number[][] = [];
  for (let o = 0; o < data.length; o += bs) { const b = data.slice(o, o + bs); while (b.length < bs) b.push(0); blocks.push(b); }
  return new Uint8Array([...chars('SsmgV.01'), ...be32(1), ...be32(bs), ...be32(blocks.length), ...blocks.flat(), ...be32(0), ...be32(0), ...be32(data.length), ...be32(blocks.length), ...be32(blocks.length), ...blocks.flatMap((_, i) => be32(i))]);
}
const text = (tlv: number[], s: string) => {
  const p = [0, ...tlv, 0xffff, 0], len = p.length + 7;
  const u = [0x1c, 0x10, len, ...p, len, 0, 0x10, 0x1f, ...chars(s), 0x0a];
  return ssmg([...chars('TextV.01'), ...be32(u.length), ...u.flatMap(be16)]);
};
const para = (tlv: number[]) => {
  const blocks = JtdX.parseBlocks(text(tlv, 'あ')) ?? [];
  applyStyles(blocks, new Map());
  const b = blocks[0];
  return b.type === 'paragraph' ? { grid: b.grid, size: b.runs[0]?.style.sizePt } : {};
};

describe('行の字の大きさと 1 行の字数', () => {
  test('TLV 01 と 02 を段落に付け、字の大きさを字に当てる', () => {
    expect(para([1, 1, 423, 2, 3, 0, 78, 0])).toEqual({ grid: [12, 78], size: 12 });
  });
  test('02 だけなら字の大きさは変えない', () => {
    expect(para([2, 3, 0, 144, 0])).toEqual({ grid: [0, 144], size: undefined });
  });
  test('どちらも無ければ付けない', () => {
    expect(para([0x24, 1, 1])).toEqual({ grid: undefined, size: undefined });
  });
});
