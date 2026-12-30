// 【追加 0.13931】三四郎の押しボタンと、字の横と縦の倍率。入力はこの中で組み立てる
import { expect, test } from 'vitest';
import type { Cfb } from '../../src/office-core/cfb';
import { readSanshiro } from '../../src/office-core/old-docs';

const w = (...v: number[]) => v.flatMap(x => [x & 255, (x >> 8) & 255]);
const d = (...v: number[]) => v.flatMap(x => [x & 255, (x >>> 8) & 255, (x >>> 16) & 255, (x >>> 24) & 255]);
const u = (s: string, n = 0) => { const b = [...s].flatMap(c => w(c.charCodeAt(0))); while (b.length < n) b.push(0); return b; };
const rec = (t: number, body: number[]) => [...w(t, body.length + 4), ...body];

test('値の無いセルの押しボタンと、横倍角の字', async () => {
  const look = new Array(24).fill(0);
  look.splice(0, 4, ...d(1)); look[14] = 200; look[15] = 100;
  const BOOK = [...rec(0xFFFF, w(1)), ...rec(0x0A, [...w(0, 1), 0, 0, 0, 0, ...u('表', 64)]), ...rec(0x14, look)];
  const label = [...u('印刷'), 0, 0];
  const button = rec(0x0D, [...w(2, label.length), ...label, ...w(0), 0, 0, 0, 0]);
  const sheet = [
    ...rec(0x1000, [...w(1, 0, 2, 3), ...button]),
    ...rec(0x1000, [...w(2, 0, 0, 0), ...w(7), ...rec(6, [...d(1), ...w(0, 0xFFFF)])])
  ];
  const cfb = { has: () => true, stream: (n: string) => new Uint8Array(n === 'Book' ? BOOK : sheet), sub: () => ['Book', 'WorkSheet1'] } as unknown as Cfb;
  const { wb } = readSanshiro(cfb);
  const s = await wb.sheets[0]!.load!();
  expect(s.drawings).toEqual([{ kind: 'twoCellAnchor', from: { c: 2, cOff: 0, r: 3, rOff: 0 }, to: { c: 3, cOff: 0, r: 4, rOff: 0 }, ext: null, pos: null, text: '印刷', button: true }]);
  expect(s.rows.get(4)!.cells.get(3)!.v).toBeNull();
  expect(wb.xfs[s.rows.get(1)!.cells.get(1)!.s]!.font!.xs).toBe(2);
});
