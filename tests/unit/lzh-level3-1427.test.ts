// 【追加 0.1427】LZH の頭のレベル 3 (長さの欄が 32 ビット)。並びは lhasa (ISC) の decode_level3_header と同じ。
// 実物 (lhasa の試験の OS/2 版 LHA 2.08 の h3_*.lzh 4 件) でも、名前・大きさ・CRC が合うことを確かめた (試験には入れない)
import { describe, expect, it } from 'vitest';
import { lzhEntries } from '../../src/common/archive/archive';
import { buildLzh } from '../fixtures/lzh-make.mjs';

const B = (s: string) => new TextEncoder().encode(s);
const ascii = (s: string) => Array.from(s, c => c.charCodeAt(0));

describe('LZH のレベル 3 (0.1427)', () => {
  const a = B('あいうえお'.repeat(2000)), c = B('stored');
  const lzh = buildLzh([
    { name: ascii('a.txt'), dir: ascii('sub/deep'), data: a, method: 'lh5', level: 3 },
    { name: ascii('c.txt'), data: c, method: 'lh0', level: 3 },
    { name: ascii('x.txt'), data: c, method: 'lh0', level: 2 }
  ]);
  it('名前・フォルダー・大きさ・時刻を読み、中身を戻す (CRC も合う)', async () => {
    const e = lzhEntries(lzh);
    expect(e.broken).toBeUndefined();
    expect(e.map(x => x.name)).toEqual(['sub/deep/a.txt', 'c.txt', 'x.txt']);
    expect(e.map(x => x.uSize)).toEqual([a.length, c.length, c.length]);
    expect(e[0].mtime).toBe(1700000000 * 1000);
    expect(Buffer.from(await e[0].data!()).equals(Buffer.from(a))).toBe(true);
    expect(Buffer.from(await e[1].data!()).equals(Buffer.from(c))).toBe(true);
  });
  it('語の大きさが 4 でなければ壊れているとする', () => {
    const bad = lzh.slice(); bad[0] = 2;
    const e = lzhEntries(bad);
    expect(e.length).toBe(0);
    expect(e.broken).toBe(1);
  });
});
