// 【追加 0.12751】取り消し線 (文字の書式の id 13 のビット 8〜11、旗の 0x40) と、下線の線の種類 (id 13 の下の 4 ビット)。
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
/* 「あいう」の「い」だけに id 13 の値 v と旗 (下の 1 バイト) を付ける */
const look = (v: number, flag: number) => {
  const u = [...chars('あいう'), 0x0a];
  const table = [0, ...be32(1), 0xfe, 13, 2, ...be16(v), 20, 4, 0x80, 0, 0, flag, 0xff, 0, 0xfe, 13, 2, 0, 0, 0xff, 0, 0, ...be32(2)];
  const blocks = JtdX.parseBlocks(ssmg([...chars('TextV.01'), ...be32(u.length), ...u.flatMap(be16), ...table])) ?? [];
  const b = blocks[0];
  return b.type === 'paragraph' ? b.runs.map(r => [r.text, r.style.underline, r.style.strike]) : [];
};

describe('取り消し線', () => {
  test('旗の 0x40 があれば、ビット 8〜11 が取り消し線の種類', () => {
    expect(look(0x700, 0x40)).toEqual([['あ', undefined, undefined], ['い', undefined, 7], ['う', undefined, undefined]]);
    expect(look(0x100, 0x40)).toEqual([['あ', undefined, undefined], ['い', undefined, 1], ['う', undefined, undefined]]);
  });
  test('下線と取り消し線を一緒に', () => {
    expect(look(0x70c, 0x50)).toEqual([['あ', undefined, undefined], ['い', 0x70c, 7], ['う', undefined, undefined]]);
  });
  test('旗の 0x40 が無ければ取り消し線にしない', () => {
    expect(look(0x700, 0x10)).toEqual([['あいう', undefined, undefined]]);
  });
});
