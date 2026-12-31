// .wk4 の文字の式の結果は、2 バイト文字の 1 バイト目だけで終わることがある。その 1 バイトでファイル全体をコードページ 850 にしない
import { describe, expect, test } from 'vitest';
import { readLotus } from '../../src/office-core/old/old-docs';

const u16 = (v: number) => [v & 255, (v >> 8) & 255];
const rec = (id: number, p: number[]) => [...u16(id), ...u16(p.length), ...p];
const label = (row: number, text: number[], id = 0x16) => rec(id, [...u16(row), 0, 0, ...text, 0]);
const file = (...body: number[][]) => new Uint8Array([...rec(0, [...u16(0x1002), ...new Array(24).fill(0)]), ...body.flat(), ...rec(1, [])]);
const texts = async (...body: number[][]) => {
  const sh = await readLotus(file(...body)).wb.sheets[0]!.load();
  return [...sh.rows.keys()].sort((a, b) => a - b).map((r) => sh.rows.get(r)!.cells.get(1)!.v);
};
const sjisNihon = [0x93, 0xfa, 0x96, 0x7b];   // 日本

describe('.wk4 の半端な 2 バイト文字', () => {
  test('日本語のファイルは日本語のまま。半端なバイトは出さない', async () => {
    const half = [0x8a, 0xc7, 0x97, 0x9d, 0x8a];
    expect(await texts(label(0, sjisNihon), label(1, half, 0x1a), label(2, half, 0x1a))).toEqual(['日本', '管理', '管理']);
  });
  test('コードページ 850 の文書は今までどおり (末尾の é も)', async () => {
    expect(await texts(label(0, [0x63, 0x61, 0x66, 0x82]), label(1, [0x4d, 0x81, 0x6c, 0x6c, 0x65, 0x72]), label(2, [0x82]))).toEqual(['café', 'Müller', 'é']);
  });
});
