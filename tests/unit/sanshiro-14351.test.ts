// 【追加 0.14351】三四郎の均等割付・列をまたぐ指定・文字の枠の段と行間・グラフ・用紙の設定。入力はこの中で組み立てる
import { expect, test } from 'vitest';
import type { Cfb } from '../../src/office-core/common/cfb';
import { jsdChart, jsdChartModel } from '../../src/office-core/old/jsd-chart';
import { jsdTextBox } from '../../src/office-core/old/jsd-textbox';
import { readSanshiro } from '../../src/office-core/old/old-docs';

const w = (...v: number[]) => v.flatMap(x => [x & 255, (x >> 8) & 255]);
const d = (...v: number[]) => v.flatMap(x => [x & 255, (x >>> 8) & 255, (x >>> 16) & 255, (x >>> 24) & 255]);
const u = (s: string, n = 0) => { const b = [...s].flatMap(c => w(c.charCodeAt(0))); while (b.length < n) b.push(0); return b; };
const rec = (t: number, body: number[]) => [...w(t, body.length + 4), ...body];

test('均等割付と、列をまたぐ指定の幅と寄せ、用紙の設定', async () => {
  const deco = (id: number, align: number, over: number, span: number) => {
    const b = new Array(48).fill(0);
    b.splice(0, 4, ...d(id)); b[5] = align; b[7] = over; b[15] = span;
    return rec(0x13, b);
  };
  const BOOK = [...rec(0xFFFF, w(1)), ...rec(0x0A, [...w(0, 1), 0, 0, 0, 0, ...u('表', 64)]), ...deco(1, 4, 0, 0), ...deco(2, 1, 1, 5), ...deco(3, 2, 0, 9)];
  const cell = (col: number, s: number) => rec(0x1000, [...w(5, 0, col, 0), ...rec(1, u("'題")), ...rec(8, d(s))]);
  const page = new Array(460).fill(0);
  page.splice(118, 2, ...w(1)); page.splice(124, 8, ...d(21000, 29700)); page.splice(264, 16, ...d(1000, 1100, 1200, 1300));
  const sheet = [...rec(0x10, page), ...cell(0, 1), ...cell(1, 2), ...cell(2, 3)];
  const cfb = { has: () => true, stream: (n: string) => new Uint8Array(n === 'Book' ? BOOK : sheet), sub: () => ['Book', 'WorkSheet1'] } as unknown as Cfb;
  const { wb } = readSanshiro(cfb);
  const s = await wb.sheets[0]!.load!();
  const al = (c: number) => wb.xfs[s.rows.get(1)!.cells.get(c)!.s]!.align!;
  expect(al(1)).toMatchObject({ h: 'distributed' });
  expect(al(2)).toMatchObject({ h: 'left', span: 5 });
  expect(al(3).span).toBeUndefined();   // +7 が無ければ、またぐ数は使わない
  expect(s.paper).toEqual({ w: 297, h: 210, margin: [10, 11, 12, 13] });
});

test('文字の枠: 段 1 の大きさと太字は指定の位置から。行間', () => {
  const field = (tag: number, body: number[]) => [...w(tag, body.length), ...body];
  const face = (no: number, weight: number) => { const b = new Array(64).fill(0); b.splice(0, 2, ...w(no)); b.splice(18, 4, ...d(weight)); b.splice(30, 8, ...u('ゴシック')); return field(3, b); };
  const text = u('出席簿です');
  const got = jsdTextBox(new Uint8Array([0, 0, 2, 0, 1, 0, 1, 0, ...w(text.length), ...text,
    ...field(0x1000, [1]), ...field(0x8000, w(353)), ...field(0x8003, w(1)), ...field(0x1001, []),
    ...field(0x2000, [1]), ...field(0x8000, w(494)), ...field(0x8003, w(2)), ...field(0x2001, []),
    ...field(2, d(3, 1)), ...field(0x4002, [0, ...w(20)]), ...face(1, 400), ...face(2, 700), ...w(0xFFFF, 0)]));
  expect(got.text).toBe('出席簿です');
  expect(got.box.line).toBe('1.2');
  expect(got.box.runs!.map(r => [r.text, r.b, Math.round(r.sz!)])).toEqual([['出席簿', false, 10], ['です', true, 14]]);
});

test('グラフ: 見出しの列と系列を分け、種類と色を読む', () => {
  const str = (s: string) => [...w(0x4001, s.length * 2 + 2), ...u(s), 0, 0];
  const num = (v: number) => [...w(0x3000), ...new Uint8Array(new Float64Array([v]).buffer)];
  const range = (at: string, ...vals: number[][]) => [...w(0x4003, at.length * 2 + 2), ...u(at), 0, 0, ...w(0x1004, vals.length), ...vals.flat(), ...w(2)];
  const cel = new Uint8Array([2, 2, 2, 0, ...range('C2:C3', str('東'), str('西')), ...range('D1', str('売上')), ...range('D2:D3', num(120), num(80))]);
  const form = new Uint8Array([2, 2, 1, 1, ...new Array(20).fill(0), ...w(0x1035, 2), ...w(0x1033, 3), 0x30, 0x46, 0x10, ...w(0), 0x04, 0x20, 255, 0, 0, 0]);
  const c = jsdChartModel(cel, form)!;
  expect(c.kind).toBe('line');
  expect(c.categories).toEqual(['東', '西']);
  expect(c.series).toMatchObject([{ name: '売上', values: [120, 80], color: '#FF0000' }]);
  const box = { kind: 'twoCellAnchor', from: null, to: null, ext: null, pos: null } as Parameters<typeof jsdChart>[0];
  jsdChart(box, [], cel, form, 5000, 3000);
  expect(box.pic).toBeDefined();
  expect(jsdChartModel(cel, new Uint8Array([...new Array(24).fill(0), ...w(0x1035, 12)]))).toBeNull();
  // 散布図は、数の範囲 2 つで 1 本の系列 (名前は縦軸の側)
  const two = new Uint8Array([2, 2, 2, 0, ...range('B1', str('時')), ...range('B2:B3', num(1), num(2)), ...range('C1', str('甲')), ...range('C2:C3', num(10), num(20)),
    ...range('D1', str('時')), ...range('D2:D3', num(3), num(4)), ...range('E1', str('乙')), ...range('E2:E3', num(30), num(40))]);
  const xy = jsdChartModel(two, new Uint8Array([...new Array(24).fill(0), ...w(0x1035, 10)]))!;
  expect(xy.series).toMatchObject([{ name: '甲', xs: [1, 2], values: [10, 20] }, { name: '乙', xs: [3, 4], values: [30, 40] }]);
  // 線は線の色 (0x2004) と線の形 (0x1005) を使い、塗りの色は使わない。点の印は付けない
  const styled = jsdChartModel(two, new Uint8Array([...new Array(24).fill(0), ...w(0x1035, 10), 0x30, 0x46, 0x10, ...w(0), 0x05, 0x20, 0, 0, 255, 0, 0x04, 0x20, 255, 0, 0, 0, 0x05, 0x10, ...w(3)]))!;
  expect(styled.series[0]).toMatchObject({ color: '#FF0000', dash: 3, marks: false });
});

test('グラフ: シート名の付く番地と、番地の無い形を読む。印 0x1002 の後が系列', () => {
  const num = (v: number) => [...w(0x3000), ...new Uint8Array(new Float64Array([v]).buffer)];
  const str = (s: string) => [...w(0x4001, s.length * 2 + 2), ...u(s), 0, 0];
  const list = (tag: number, ...vals: number[][]) => [...w(tag, vals.length), ...vals.flat(), ...w(2)];
  const at = (a: string) => [...w(0x4003, a.length * 2 + 2), ...u(a), 0, 0];
  const form = new Uint8Array([...new Array(24).fill(0), ...w(0x1035, 2)]);
  const named = new Uint8Array([2, 2, 2, 0, ...w(0x1001, 1), ...at('"表 1"!A2:A3'), ...list(0x1006, num(1), num(2)), ...w(0x1002, 1),
    ...at('"表 1"!B1'), ...list(0x1004, str('甲')), ...at('"表 1"!B2:B3'), ...list(0x1006, num(10), num(20))]);
  expect(jsdChartModel(named, form)).toMatchObject({ categories: ['1', '2'], series: [{ name: '甲', values: [10, 20] }] });
  const bare = new Uint8Array([2, 2, 2, 0, ...w(0x1001, 1), ...list(0x1006, str('月'), str('火')), ...w(0x1002, 2), ...list(0x1006, num(3), num(4)), ...list(0x1006, num(5), num(6))]);
  expect(jsdChartModel(bare, form)).toMatchObject({ categories: ['月', '火'], series: [{ values: [3, 4] }, { values: [5, 6] }] });
});

test('グラフ: 値の後ろの印 0x100F は読み飛ばし、株価は積み上げない', () => {
  const num = (v: number) => [...w(0x3000), ...new Uint8Array(new Float64Array([v]).buffer), ...w(0x100F), ...w(2), ...w(3)];
  const cel = new Uint8Array([2, 2, 2, 0, ...w(0x1001, 1), ...w(0x1006, 2), ...num(1), ...num(2), ...w(2), ...w(0x1002, 1), ...w(0x1006, 2), ...num(10), ...num(20), ...w(2)]);
  const c = jsdChartModel(cel, new Uint8Array([...new Array(24).fill(0), ...w(0x1035, 5), ...w(0x1033, 4)]))!;
  expect(c.series).toMatchObject([{ values: [10, 20] }]);
  expect(c.stacked).toBe(false);
});
