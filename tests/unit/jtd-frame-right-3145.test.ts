// 【追加 0.3145】一太郎の /Frame の語 9 (2 = 右寄せ)。形は 第１～３種電気主任技術者免状 の割印の絵の枠と同じ
import { describe, expect, test } from 'vitest';
import { JtdX } from '../../src/office-core/jtd/jtdx';

const be16 = (v: number) => [v >> 8 & 255, v & 255];
const be32 = (v: number) => [v >>> 24 & 255, v >>> 16 & 255, v >>> 8 & 255, v & 255];
const rec = (id: number, align: number) => {
  const w = [0, id, 1, 0, 1, 0, 1, 0, 0, align, 0];
  const body = [...w.flatMap(be16), ...be32(56), ...be32(447), ...be32(5361), ...be32(3355)];
  while (body.length < 56) body.push(0);
  return [...be16(0x0102), ...be16(body.length), ...body];
};
describe('一太郎の枠の右寄せ', () => {
  test('語 9 を hAlign に読む', () => {
    const fr = JtdX.frames(new Uint8Array([...new Array(8).fill(0), ...rec(3, 2), ...rec(4, 0)]));
    expect(fr.map(f => [f.id, f.hAlign, f.x, f.w])).toEqual([[3, 2, 56, 5361], [4, 0, 56, 5361]]);
  });
});
