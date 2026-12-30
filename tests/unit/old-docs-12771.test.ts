// 【追加 0.12771】Lotus 1-2-3 (リリース 3 以降) の標準の列の幅 (記録 0x06) の試験。見本は使わず、形式の決まりどおりに作ったバイト列で確かめる
import { expect, test } from 'vitest';
import { readLotus } from '../../src/office-core/old/old-docs';

const u16 = (v: number) => [v & 255, (v >> 8) & 255];
const rec = (id: number, body: number[]) => [...u16(id), ...u16(body.length), ...body];
const BOF = rec(0, [...u16(0x1002), ...new Array(24).fill(0)]);
const CELL = rec(0x16, [...u16(0), 0, 2, 0x27, 0x61, 0]);   // C1 に文字

const widths = async (extra: number[]) => JSON.stringify((await readLotus(new Uint8Array([...BOF, ...extra, ...CELL, ...rec(1, [])])).wb.sheets[0].load!()).defColW);

test('標準の列の幅の記録があれば、幅の記録の無い列に使う', async () => {
  const [none, nine, twelve] = await Promise.all([widths([]), widths(rec(0x06, [0, 0, 0, 0, 9])), widths(rec(0x06, [0, 0, 0, 0, 12]))]);
  expect(nine).toBe(none);
  expect(twelve).not.toBe(nine);
});
