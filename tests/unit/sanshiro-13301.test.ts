// 【追加 0.13301】三四郎のブックの結合したセル (0x4E) と直線 (0x33)。入力はこの中で組み立てる
import { describe, expect, test } from 'vitest';
import type { Cfb } from '../../src/office-core/common/cfb';
import { readSanshiro } from '../../src/office-core/old/old-docs';

const w = (...v: number[]) => v.flatMap(x => [x & 255, (x >> 8) & 255]);
const u = (s: string, n = 0) => { const b = [...s].flatMap(c => w(c.charCodeAt(0))); while (b.length < n) b.push(0); return b; };
const rec = (t: number, body: number[]) => [...w(t, body.length + 4), ...body];
const cell = (c: number, r: number, v: number) => rec(0x1000, w(2, 0, c, r, v));
const BOOK = [...rec(0xFFFF, w(1)), ...rec(0x0A, [...w(0, 1), 0, 0, 0, 0, ...u('表', 64)])];
const read = async (sheet: number[]) => {
  const cfb = { has: () => true, stream: (n: string) => new Uint8Array(n === 'Book' ? BOOK : sheet), sub: () => ['Book', 'WorkSheet1'] } as unknown as Cfb;
  return readSanshiro(cfb).wb.sheets[0]!.load!();
};

describe('三四郎のブック (0.13301)', () => {
  test('結合したセル (列が先、行が後。どれも含む)', async () => {
    const s = await read([...cell(1, 2, 7), ...rec(0x4E, w(1, 2, 3, 2)), ...rec(0x4E, w(5, 5, 4, 4))]);   // 2 つ目は逆向きなので読まない
    expect(s.merges).toEqual([{ r1: 3, c1: 2, r2: 3, c2: 4 }]);
  });
  test('セルのコメント。値の無いセルにも付く', async () => {
    const s = await read([...cell(0, 0, 1), ...rec(0x38, [...w(2, 5, 0, 10), ...u('あ\r\nい'), 0, 0])]);
    expect(s.notes!.get('6,3')).toEqual({ author: '', text: 'あ\nい' });
    expect(s.rows.get(6)!.cells.has(3)).toBe(true);
  });
  test('コメントだけのセルは、書式なしの番号を使う (0.13321)', async () => {
    const cfb = { has: () => true, stream: (n: string) => new Uint8Array(n === 'Book' ? BOOK : [...cell(0, 0, 1), ...rec(0x38, [...w(2, 5, 0, 10), ...u('あ'), 0, 0])]), sub: () => ['Book', 'WorkSheet1'] } as unknown as Cfb;
    const wb = readSanshiro(cfb).wb, s = await wb.sheets[0]!.load!();
    expect(wb.xfs[s.rows.get(6)!.cells.get(3)!.s!]).toMatchObject({ fill: null, border: null });
  });
  test('直線 (色・種類・半分の印)。始めの列が後ろでも、囲む範囲は小さい方から', async () => {
    const s = await read([...cell(0, 0, 1), ...rec(0x33, [...w(5, 4, 2, 8), 0x12, 0x34, 0x56, 0, 4, 0, 1, 0, 0, 1, ...new Array(10).fill(0)])]);
    expect(s.drawings).toEqual([{ kind: 'line', from: { c: 2, cOff: 0, r: 4, rOff: 0 }, to: { c: 5, cOff: 0, r: 8, rOff: 0 }, ext: null, pos: null,
      line: { a: [5, 4, true, false], b: [2, 8, false, true], style: 4, color: '#123456' } }]);
  });
});
