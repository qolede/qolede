// 【追加 0.12621】非表示の段落: 行ヘッダ (001C 0010) の TLV 2D が 1 の段落は、字も行も出さない。効くのはその 1 段落だけ。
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
const header = (tlv: number[]) => { const p = [0, ...tlv, 0xffff, 0], len = p.length + 7; return [0x1c, 0x10, len, ...p, len, 0, 0x10, 0x1f]; };
const body = (hide: number) => {
  const u = [...header([0x24, 1, 1]), ...chars('前'), 0x0a, ...header([0x2d, 1, hide]), ...chars('隠し'), 0x0a, ...chars('後'), 0x0a];
  return ssmg([...chars('TextV.01'), ...be32(u.length), ...u.flatMap(be16)]);
};
const texts = (hide: number) => (JtdX.parseBlocks(body(hide)) ?? []).map(b => b.type === 'paragraph' ? b.runs.map(r => r.text).join('') : b.type);

describe('非表示の段落', () => {
  test('TLV 2D が 1 の段落は出さず、次の段落は出す', () => {
    expect(texts(1)).toEqual(['前', '後']);
  });
  test('TLV 2D が 1 でなければ出す', () => {
    expect(texts(0)).toEqual(['前', '隠し', '後']);
  });
});
