// 【追加 0.12911】三四郎のブックの塗り・文字の色・8 と 9 バイトの罫線・表示形式の !・折り返しと列をまたぐ中央。入力はこの中で組み立てる
import { describe, expect, test } from 'vitest';
import type { Cfb } from '../../src/office-core/common/cfb';
import { NumFmt } from '../../src/office-core/common/numfmt';
import { readSanshiro } from '../../src/office-core/old/old-docs';

const w = (...v: number[]) => v.flatMap(x => [x & 255, (x >> 8) & 255]);
const d = (...v: number[]) => v.flatMap(x => [x & 255, (x >>> 8) & 255, (x >>> 16) & 255, (x >>> 24) & 255]);
const u = (s: string, n = 0) => { const b = [...s].flatMap(c => w(c.charCodeAt(0))); while (b.length < n) b.push(0); return b; };
const rec = (t: number, body: number[]) => [...w(t, body.length + 4), ...body];
const cell = (kind: number, c: number, r: number, value: number[], ...sub: number[][]) => rec(0x1000, [...w(kind, 0, c, r), ...value, ...sub.flat()]);
/** 0x13 (48 バイト) */
const deco = (id: number, o: { align?: number; across?: number; wrap?: number; pct?: number; over?: number[]; base?: number[] }) => {
  const b = new Array(48).fill(0);
  b.splice(0, 4, ...d(id));
  b[5] = o.align ?? 0; b[7] = o.across ?? 0; b[8] = o.wrap ?? 0; b[30] = o.pct ?? 0;
  b.splice(35, 3, ...(o.over ?? [0, 0, 0])); b.splice(39, 3, ...(o.base ?? [0, 0, 0]));
  return rec(0x13, b);
};
const look = (id: number, rgb: number[]) => rec(0x14, [...d(id), ...new Array(16).fill(0), ...rgb, 0]);
const BOOK = [
  ...rec(0xFFFF, w(1)), ...rec(0x0A, [...w(0, 1), 0, 0, 0, 0, ...u('表', 64)]),
  ...rec(0x11, [...d(1), ...w(10), ...u('0!年')]),
  ...deco(1, { base: [0xCC, 0xFF, 0x99] }), ...deco(2, { pct: 10 }), ...deco(3, { across: 1, align: 2 }), ...deco(4, { wrap: 1 }),
  ...look(1, [255, 0, 0])
];
const read = async (sheet: number[]) => {
  const cfb = { has: () => true, stream: (n: string) => new Uint8Array(n === 'Book' ? BOOK : sheet), sub: () => ['Book', 'WorkSheet1'] } as unknown as Cfb;
  const { wb } = readSanshiro(cfb);
  const s = await wb.sheets[0]!.load!();
  const at = (r: number, c: number) => s.rows.get(r)?.cells.get(c);
  return { at, xf: (r: number, c: number) => wb.xfs[at(r, c)!.s]! };
};

describe('三四郎のブック (0.12911)', () => {
  test('塗り (地の色と網の濃さ)。値の無いセルも塗る', async () => {
    const { xf } = await read([...cell(1, 0, 0, [], rec(8, d(1))), ...cell(2, 1, 0, w(1), rec(8, d(2)))]);
    expect([xf(1, 1).fill, xf(1, 2).fill]).toEqual(['#CCFF99', '#E5E5E5']);
  });
  test('文字の色と表示形式の !', async () => {
    const { xf, at } = await read([...cell(2, 0, 0, w(5), rec(2, d(1)), rec(6, [...d(1), ...w(0, 0xFFFF)]))]);
    expect(xf(1, 1).font!.color).toBe('#FF0000');
    expect(NumFmt.format(at(1, 1)!.v as number, xf(1, 1).fmt, { date1904: false }).text).toBe('5年');
  });
  test('列をまたいで中央と折り返し', async () => {
    const { xf } = await read([...cell(2, 0, 0, w(1), rec(8, d(3))), ...cell(1, 1, 0, [], rec(8, d(3))), ...cell(2, 2, 0, w(1), rec(8, d(4)))]);
    expect([xf(1, 1).align!.h, xf(1, 2).align!.h, xf(1, 3).align!.wrap]).toEqual(['centerContinuous', 'centerContinuous', true]);
  });
  test('罫線の 8 バイトと 9 バイトの形・12 バイトの形の色', async () => {
    const { xf } = await read([
      ...cell(2, 0, 0, w(1)),
      ...rec(0x30, [0, 0, ...w(1, 0), 2, 4]),          // 下: 中くらい・番号 4 (緑)
      ...rec(0x31, [...w(0, 0), 1, ...w(0), 7, 16 + 5]),   // 右: 二重・番号 21 (赤 FF)
      ...rec(0x30, [...w(0, 0, 0), 4, 0, 0x12, 0x34, 0x56, 0])   // 上: 破線・RGB
    ]);
    expect(xf(1, 1).border).toMatchObject({ b: { style: 'medium', color: '#00FF00' }, r: { style: 'double', color: '#FF0000' }, t: { style: 'dashed', color: '#123456' } });
  });
  test('【追加 0.13871】8・9 バイトの形の、続けて引く本数', async () => {
    const { xf, at } = await read([
      ...cell(2, 0, 0, w(1)),
      ...rec(0x30, [0, 1, ...w(1, 2), 1, 0]),                 // 行の境目 1〜3、A〜B 列
      ...rec(0x31, [...w(0, 0), 2, ...w(1), 2, 1])            // 列の境目 2〜3、1 行目
    ]);
    expect([1, 2, 3].map(r => [xf(r, 1).border!.b?.style, xf(r, 2).border!.b?.style])).toEqual([['thin', 'thin'], ['thin', 'thin'], ['thin', 'thin']]);
    expect(at(4, 1)).toBeUndefined();
    expect([xf(1, 2).border!.r?.color, xf(1, 3).border!.r?.color]).toEqual(['#0000FF', '#0000FF']);
  });
});
