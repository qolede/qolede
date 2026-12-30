// 【追加 0.12711】Ver.2・3 (.jxw) の 0E〜0F (横倍) の試験。見本は使わず、形式の決まりどおりに作ったバイト列で確かめる
import { expect, test } from 'vitest';
import { readOldTaro } from '../../src/office-core/old/old-docs';

const NICHI = [0x93, 0xFA], CRLF = [0x0D, 0x0A];
const runs = (body: number[]) => {
  const p = readOldTaro(new Uint8Array([...body, 0x1A]), 'a.jxw').model.formatted!.blocks[0] as unknown as { runs: { text: string; style: object }[] };
  return p.runs.map(r => [r.text, r.style]);
};

test('0E と 0F の間の字は横倍', () => {
  expect(runs([...NICHI, 0x0E, ...NICHI, 0x0F, ...NICHI, ...CRLF])).toEqual([['日', {}], ['日', { scaleX: 200 }], ['日', {}]]);
});

test('0F が無くても、次の行へは続かない', () => {
  const b = readOldTaro(new Uint8Array([0x0E, ...NICHI, ...CRLF, ...NICHI, ...CRLF, 0x1A]), 'a.jxw').model.formatted!.blocks;
  expect(b.map(p => (p as unknown as { runs: { style: object }[] }).runs[0].style)).toEqual([{ scaleX: 200 }, {}]);
});
