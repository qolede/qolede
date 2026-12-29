// 【追加 0.13351】三四郎の縦書きと縦の寄せ (Book の 0x13 の +4・+6)。入力はこの中で組み立てる
import { expect, test } from 'vitest';
import type { Cfb } from '../../src/office-core/cfb';
import { readSanshiro } from '../../src/office-core/old-docs';

const w = (...v: number[]) => v.flatMap(x => [x & 255, (x >> 8) & 255]);
const u = (s: string, n = 0) => { const b = [...s].flatMap(c => w(c.charCodeAt(0))); while (b.length < n) b.push(0); return b; };
const rec = (t: number, body: number[]) => [...w(t, body.length + 4), ...body];

test('縦書きと縦の寄せ', async () => {
  const deco = (id: number, vert: number, v: number) => { const b = new Array(48).fill(0); b.splice(0, 4, id, 0, 0, 0); b[4] = vert; b[6] = v; return rec(0x13, b); };
  const BOOK = [...rec(0xFFFF, w(1)), ...rec(0x0A, [...w(0, 1), 0, 0, 0, 0, ...u('表', 64)]), ...deco(1, 1, 4), ...deco(2, 0, 1)];
  const cell = (r: number, id: number) => rec(0x1000, [...w(2, 0, 0, r, 7), ...rec(8, [id, 0, 0, 0])]);
  const cfb = { has: () => true, stream: (n: string) => new Uint8Array(n === 'Book' ? BOOK : [...cell(0, 1), ...cell(1, 2)]), sub: () => ['Book', 'WorkSheet1'] } as unknown as Cfb;
  const { wb } = readSanshiro(cfb), s = await wb.sheets[0]!.load!();
  const al = (r: number) => wb.xfs[s.rows.get(r)!.cells.get(1)!.s!]!.align!;
  expect([al(1).rot, al(1).v, al(2).rot, al(2).v]).toEqual([255, 'distributed', 0, 'top']);
});
