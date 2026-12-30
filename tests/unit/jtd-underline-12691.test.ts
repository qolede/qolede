// 【追加 0.12691】下線 (文字の書式の id 13) は、下の 1 バイトが 0 の値 (0x100・0x700・0x1000) には線が無い。
import { describe, expect, test } from 'vitest';
import { JtdX } from '../../src/office-core/jtd/jtdx';

const be16 = (v: number) => [v >> 8 & 255, v & 255];
const be32 = (v: number) => [v >>> 24 & 255, v >>> 16 & 255, v >>> 8 & 255, v & 255];
const chars = (s: string) => [...s].map(c => c.charCodeAt(0));
function ssmg(data: number[]) {
  const bs = 256, blocks: number[][] = [];
  for (let o = 0; o < data.length; o += bs) { const b = data.slice(o, o + bs); while (b.length < bs) b.push(0); blocks.push(b); }
  return new Uint8Array([...chars('SsmgV.01'), ...be32(1), ...be32(bs), ...be32(blocks.length), ...blocks.flat(), ...be32(0), ...be32(0), ...be32(data.length), ...be32(blocks.length), ...be32(blocks.length), ...blocks.flatMap((_, i) => be32(i))]);
}
/* 「あいう」の「い」だけに下線の値 v を付ける (id 20 は有効の印と下線の印) */
const underline = (v: number) => {
  const u = [...chars('あいう'), 0x0a];
  const table = [0, ...be32(1), 0xfe, 13, 2, ...be16(v), 20, 4, 0x80, 0, 0, 0x10, 0xff, 0, 0xfe, 13, 2, 0, 0, 0xff, 0, 0, ...be32(2)];
  const blocks = JtdX.parseBlocks(ssmg([...chars('TextV.01'), ...be32(u.length), ...u.flatMap(be16), ...table])) ?? [];
  const b = blocks[0];
  return b.type === 'paragraph' ? b.runs.map(r => [r.text, r.style.underline]) : [];
};

describe('下線の値', () => {
  test('下の 1 バイトが 0 でない値は下線', () => {
    for (const v of [1, 2, 0x101]) expect(underline(v)).toEqual([['あ', undefined], ['い', v], ['う', undefined]]);
  });
  test('下の 1 バイトが 0 の値は下線にしない', () => {
    for (const v of [0x100, 0x700, 0x1000]) expect(underline(v)).toEqual([['あいう', undefined]]);
  });
});
