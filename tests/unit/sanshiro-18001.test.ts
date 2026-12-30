// 【追加 0.18001】三四郎の押しボタンと、字の横と縦の倍率。入力はこの中で組み立てる
import { expect, test } from 'vitest';
import type { Cfb } from '../../src/office-core/cfb';
import { NumFmt } from '../../src/office-core/numfmt';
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

test('[V;3] は上の桁の無い単位を出さず、[S;p;"am";"pm"] は h の前に am を出す', async () => {
  const fmt = (id: number, s: string) => rec(0x11, [...d(id), ...w(0), ...u(s), 0, 0]);
  const BOOK = [...rec(0xFFFF, w(1)), ...rec(0x0A, [...w(0, 1), 0, 0, 0, 0, ...u('表', 64)]),
    ...fmt(5, '[V;3]#"垓"####"京"####"兆"####"億"####"万"####'), ...fmt(6, '[S;p;"am";"pm"]h:n')];
  const num = (col: number, v: number, f: number) => rec(0x1000, [...w(4, 0, col, 0), ...new Uint8Array(new Float64Array([v]).buffer), ...rec(2, d(f))]);
  const sheet = [...num(0, 137951270000, 5), ...num(1, 25000000, 5), ...num(2, 10.5 / 24 - 0.0000001, 6)];
  const cfb = { has: () => true, stream: (n: string) => new Uint8Array(n === 'Book' ? BOOK : sheet), sub: () => ['Book', 'WorkSheet1'] } as unknown as Cfb;
  const { wb } = readSanshiro(cfb);
  const s = await wb.sheets[0]!.load!();
  const code = (c: number) => wb.xfs[s.rows.get(1)!.cells.get(c)!.s]!.fmt;
  const shown = (c: number, v: number) => NumFmt.format(v, code(c)).text;
  expect(shown(1, 137951270000)).toBe('1379億5127万0000');
  expect(shown(2, 25000000)).toBe('2500万0000');
  expect(shown(3, 10.5 / 24 - 0.0000001)).toBe('am 10:29');
});
