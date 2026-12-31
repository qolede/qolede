// 【追加 0.18111】三四郎のセルの行間と内側の余白。入力はこの中で組み立てる
import { expect, test } from 'vitest';
import type { Cfb } from '../../src/office-core/common/cfb';
import { readSanshiro } from '../../src/office-core/old/old-docs';

const w = (...v: number[]) => v.flatMap(x => [x & 255, (x >> 8) & 255]);
const d = (...v: number[]) => v.flatMap(x => [x & 255, (x >>> 8) & 255, (x >>> 16) & 255, (x >>> 24) & 255]);
const u = (s: string, n = 0) => { const b = [...s].flatMap(c => w(c.charCodeAt(0))); while (b.length < n) b.push(0); return b; };
const rec = (t: number, body: number[]) => [...w(t, body.length + 4), ...body];

test('行間と左・上の余白', async () => {
  const deco = (id: number, set: (b: number[]) => void) => { const b = new Array(48).fill(0); b.splice(0, 4, ...d(id)); set(b); return rec(0x13, b); };
  const BOOK = [...rec(0xFFFF, w(1)), ...rec(0x0A, [...w(0, 1), 0, 0, 0, 0, ...u('表', 64)]),
    ...deco(1, b => { b[9] = 1; b.splice(10, 2, ...w(50)); b[17] = 2; b.splice(18, 2, ...w(400)); b[22] = 2; b.splice(23, 2, ...w(200)); }),
    ...deco(2, b => { b[17] = 1; b.splice(18, 2, ...w(30)); })];
  const cell = (col: number, s: number) => rec(0x1000, [...w(5, 0, col, 0), ...rec(1, u("'文")), ...rec(8, d(s))]);
  const sheet = [...cell(0, 1), ...cell(1, 2)];
  const cfb = { has: () => true, stream: (n: string) => new Uint8Array(n === 'Book' ? BOOK : sheet), sub: () => ['Book', 'WorkSheet1'] } as unknown as Cfb;
  const { wb } = readSanshiro(cfb);
  const s = await wb.sheets[0]!.load!();
  const al = (c: number) => wb.xfs[s.rows.get(1)!.cells.get(c)!.s]!.align;
  expect(al(1)).toMatchObject({ lh: 50, padL: 400, padT: 200 });
  expect(al(2)?.padL).toBeUndefined();   // +17 が 2 でなければ何もしない
});
