// 【追加 0.13311】.wk4 のグラフ (定義 0x11・文字 0x12・範囲 0x0A)。入力はこの中で組み立てる
import { describe, expect, test } from 'vitest';
import { readLotus } from '../../src/office-core/old/old-docs';

const w = (...v: number[]) => v.flatMap(x => [x & 255, (x >> 8) & 255]);
const z = (s: string, n = s.length + 1) => { const b = [...s].map(c => c.charCodeAt(0)); while (b.length < n) b.push(0); return b; };
const rec = (t: number, body: number[]) => [...w(t, body.length), ...body];
const num = (r: number, c: number, v: number) => rec(0x27, [...w(r), 0, c, ...new Uint8Array(Float64Array.of(v).buffer)]);
const str = (r: number, c: number, s: string) => rec(0x16, [...w(r), 0, c, ...z(s)]);
const range = (chart: number, suffix: number, r1: number, c1: number, r2: number, c2: number) =>
  rec(0x0A, [...w(0), 0x19, chart, 71, suffix, ...new Array(12).fill(0), ...w(r1), 0, c1, ...w(r2), 0, c2]);
const def = (chart: number, type: number) => { const b = new Array(178).fill(0); b[0] = chart; b.splice(1, 3, ...z('g1')); b[44] = type; b[60] = 1; b[61] = 2; b[46] = 0xFF; b.splice(128, 10, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0); b.splice(158, 10, 0, 0, 0, 0, 0, 0, 0, 0xC8, 0x05, 0x40); return rec(0x11, b); };
const text = (chart: number, item: number, s: string) => rec(0x12, [chart, item, ...z(s)]);
const book = (...recs: number[][]) => readLotus(new Uint8Array([...rec(0, [...w(0x1002), ...w(4), ...new Array(22).fill(0)]), ...recs.flat(), ...rec(1, [])]));

describe('.wk4 のグラフ', () => {
  test('シートの後ろに、グラフのシートを足す', async () => {
    const { wb } = book(str(0, 0, 'a'), str(1, 0, 'b'), num(0, 1, 10), num(1, 1, 20), num(0, 2, 3),
      def(1, 1), text(1, 0, 'x'), text(1, 12, 'T'), range(1, 0x3F, 0, 0, 1, 0), range(1, 0x39, 0, 1, 1, 1), range(1, 0x3A, 0, 2, 1, 2));
    expect(wb.sheets.map(s => [s.kind, s.name])).toEqual([['sheet', 'A'], ['chart', 'g1']]);
    const c = (await wb.sheets[1]!.chart!())!;
    expect([c.kind, c.title, c.categories]).toEqual(['bar', 'T', ['a', 'b']]);
    expect(c.series.map(s => [s.name, s.values, s.axis2])).toEqual([['x', [10, 20], false], ['系列 2', [3, null], true]]);
    expect([c.yMin, c.yMax, c.y2Min]).toEqual([0, 100, undefined]);
  });
  test('軸の見出しは項目 9〜11 に単位 (6〜8) を付け、凡例はセル (0x46〜) からも読む (0.13601)', async () => {
    const { wb } = book(str(0, 0, 'a'), num(0, 1, 10), num(0, 2, 3), str(1, 0, 'sales'), str(1, 1, 'profit'),
      def(1, 7), text(1, 9, 'month'), text(1, 10, 'amount'), text(1, 7, '(x1000)'), text(1, 8, '(%)'),
      range(1, 0x39, 0, 1, 0, 1), range(1, 0x3A, 0, 2, 0, 2), range(1, 0x46, 1, 0, 1, 0), range(1, 0x47, 1, 1, 1, 1));
    const c = (await wb.sheets[1]!.chart!())!;
    expect([c.xTitle, c.yTitle, c.y2Title]).toEqual(['month', 'amount (x1000)', '(%)']);
    expect(c.series.map(s => [s.name, s.kind, s.line])).toEqual([['sales', null, undefined], ['profit', 'line', true]]);
  });
  test('散布の描き方 1 は線で結び、印を出さない (0.13601)', async () => {
    const d = def(1, 2); d[4 + 67] = 1;
    const { wb } = book(num(0, 0, 1), num(0, 1, 10), num(0, 2, 3), d, range(1, 0x3F, 0, 0, 0, 0), range(1, 0x39, 0, 1, 0, 1), range(1, 0x3A, 0, 2, 0, 2));
    const c = (await wb.sheets[1]!.chart!())!;
    expect(c.series.map(s => [s.line, s.marks])).toEqual([[undefined, undefined], [true, false]]);
  });
  test('見出しのセルは、文字のセル 1 つのときだけ使う (0.13601)', async () => {
    const title = async (...r: number[][]) => (await book(str(0, 0, 'a'), str(1, 0, 'unit'), num(0, 1, 10), num(1, 1, 0.5),
      def(1, 1), range(1, 0x39, 0, 1, 1, 1), ...r).wb.sheets[1]!.chart!())!.xTitle;
    expect(await title(range(1, 0x4F, 1, 0, 1, 0))).toBe('unit');
    expect(await title(range(1, 0x4F, 0, 0, 1, 0))).toBe('');
    expect(await title(range(1, 0x4F, 1, 1, 1, 1))).toBe('');
  });
  test('値の範囲が無いグラフは出さない', () => {
    expect(book(num(0, 0, 1), def(1, 0)).wb.sheets.length).toBe(1);
  });
});
