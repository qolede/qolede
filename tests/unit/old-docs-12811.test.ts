// 【追加 0.12811】Lotus 1-2-3 (.wk3・.wk4) のセルの書式の中央寄せの試験。見本は使わず、形式の決まりどおりに作ったバイト列で確かめる
import { expect, test } from 'vitest';
import { readLotus } from '../../src/office-core/old/old-docs';

const u16 = (v: number) => [v & 255, (v >> 8) & 255];
const rec = (id: number, body: number[]) => [...u16(id), ...u16(body.length), ...body];
const BOF = rec(0, [...u16(0x1002), ...new Array(24).fill(0)]);
// 書式の表: 見出し 12 バイト + 15 バイトの項目 (番号 1、+6 に横の位置)
const styles = (h: number) => rec(0x1b, [...u16(0x0fe6), ...new Array(10).fill(0), 1, 0, 0, 0, 0, 0, h << 2, ...new Array(8).fill(0)]);
const ROW = rec(0x13, [0, 0, ...u16(0), 0x71, ...u16(1 << 6), 0x40]);   // 1 行目の A 列は書式 1
const NUM = rec(0x18, [...u16(0), 0, 0, ...u16(5 << 1)]);   // A1 に 5

const align = async (h: number) => {
  const { wb } = readLotus(new Uint8Array([...BOF, ...styles(h), ...ROW, ...NUM, ...rec(1, [])])), sheet = await wb.sheets[0]!.load!();
  return wb.xfs[sheet.rows.get(1)!.cells.get(1)!.s]!.align?.h ?? null;
};

test('書式が中央寄せ (3) の数は中央に出す', async () => {
  expect(await align(3)).toBe('center');
  expect(await align(0)).toBe(null);
});
