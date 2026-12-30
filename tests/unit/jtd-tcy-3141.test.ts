// @vitest-environment happy-dom
// 【追加 0.3141】一太郎の縦中横。レコードの形は見本の文書 (背表紙.jtd) と同じものを小さく作って確かめる
import { describe, expect, test } from 'vitest';
import { JtdX } from '../../src/office-core/jtd/jtdx';

const u16 = (v: number) => [v >> 8 & 255, v & 255];
const u32 = (v: number) => [v >>> 24 & 255, v >>> 16 & 255, v >>> 8 & 255, v & 255];
const chars = (s: string) => [...s].map(c => c.charCodeAt(0));
const inline = (a: number, b: number, s: number[]) => [0x1c, 1, 7, 0, a, b, 0x1d, ...s, 0x1e, 5, 0, 1, 0x1f];
const tcyRec = [0x1c, 0, 12, 0, 0x47, 0, 5, 0x0210, 12, 0, 0, 0x1f];
function docText(units: number[]) {
  const data = [...chars('TextV.01'), ...u32(units.length), ...units.flatMap(u16)];
  const bs = 256, blocks: number[][] = [];
  for (let o = 0; o < data.length; o += bs) { const b = data.slice(o, o + bs); while (b.length < bs) b.push(0); blocks.push(b); }
  const dir = [...u32(0), ...u32(0), ...u32(data.length), ...u32(blocks.length), ...u32(blocks.length), ...blocks.map((_, i) => i).flatMap(u32)];
  return new Uint8Array([...chars('SsmgV.01'), ...u32(1), ...u32(bs), ...u32(blocks.length), ...blocks.flat(), ...dir]);
}
const runsOf = (units: number[]) => {
  const bl = JtdX.parseBlocks(docText(units))!;
  return bl.flatMap(b => b.type === 'paragraph' ? b.runs : []);
};

describe('一太郎の縦中横', () => {
  test('縦中横のレコードの後の選び 0101 のインラインに印。前の 0, 1 のインライン (0006) は字にしない', () => {
    const rs = runsOf([...chars('平成'), ...tcyRec, ...inline(0, 1, [6]), ...inline(1, 0x101, chars('19')), ...chars('年度'), 0x0a]);
    expect(rs.map(r => r.text).join('')).toBe('平成19年度');
    const r = rs.find(x => x.text === '19')!;
    expect(r.tcy).toBe(true);
    expect(r.note).toBeUndefined();
  });
  test('レコードの無い 0101 のインラインには印を付けない', () => {
    const rs = runsOf([...chars('第'), ...inline(1, 0x101, chars('12')), 0x0a]);
    expect(rs.find(x => x.text === '12')!.tcy).toBeUndefined();
  });
});

