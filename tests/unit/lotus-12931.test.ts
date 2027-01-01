// 【追加 0.12931】.123 の範囲の書式 (罫線・列の幅・行の高さ・塗り・字の色と大きさ・寄せ・番号の使い回し)。形式の決まりどおりに作ったバイト列で確かめる
import { describe, expect, test } from 'vitest';
import { readLotus } from '../../src/office-core/old/old-docs';

const u16 = (v: number) => [v & 255, (v >> 8) & 255];
const u32 = (v: number) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
const f64 = (v: number) => [...new Uint8Array(new Float64Array([v]).buffer)];
const rec = (id: number, p: number[]) => [...u16(id), ...u16(p.length), ...p];
const cell = (row: number, col: number, v: number) => rec(0x27, [...u16(row), 0, col, ...f64(v)]);
const open = rec(0x0106, []), close = rec(0x0107, []);
const n = (k: number) => rec(0x0800, u16(k)), item = (p: number[]) => rec(0x0801, p), def = (id: number) => rec(0x0802, u16(id)), use = (id: number) => rec(0x0803, u16(id));
const sect = (...p: number[]) => rec(0x0804, p);
// 書式の番号 1: 字 (大きさ 318 → 12 pt、色 129)、太字、下線、中央・上、地の色 68 (ベタ)
const style = (num: number, set: (d: number[]) => void) => { const d = new Array(33).fill(0); d[0] = num; d[8] = 0xff; d[9] = 0xff; d[10] = 0xff; d[11] = 0xff; d[19] = 0x80; d[24] = 0xff; d[25] = 0xff; set(d); return rec(0x1b, [0xd2, 0x0f, ...d]); };
const file = (...body: number[][]) => new Uint8Array([...rec(0, [...u16(0x1003), ...new Array(24).fill(0)]), ...body.flat(), ...rec(1, [])]);

const sheetDefault = [...sect(3, 0, 1, 0, 0, 1), ...open, ...n(1), ...item([0, 0, 0, 0, 2, 0x50, ...new Array(24).fill(0)]), ...n(255), ...close];
// 列 A の幅 36 pt、行 1 の高さ 19 pt
const widths = [...sect(3, 0, 2, 0, 1, 1, 1, 1), ...open, ...n(1), ...open, ...n(1), ...item([0, 0, 1, 0, ...u16(36 * 256), 0, 0, 0, 0, 0, 0]), ...n(256), ...close, ...n(256), ...close];
const heights = [...sect(3, 0, 2, 0, 1, 0x20, 1, 1), ...open, ...n(1), ...open, ...n(1), ...item([0, 0, 1, 1, ...u16(19 * 256), 0, 0, 0, 0, 0, 0]), ...n(8192), ...close, ...n(256), ...close];
// 列 A・B の行 1〜2: 番号 1 の書式と表示形式 (小数 2 桁)。列 B は番号 9 の段を使い回す
const formats = (len: 2 | 4, data: number[]) => [...sect(3, 0, 3, 0, 0, 0x20, 0, 1, 0, 1), ...open, ...n(1), ...open, ...n(1), ...def(9), ...open, ...n(2), ...item(data), ...n(8190), ...close, ...n(1), ...use(9), ...n(254), ...close, ...n(255), ...close];
// 罫線: 行 1 の上の線 (色 152・細線) と列 A の左の線 (太線)、行 3 の上の線 (下の端)
const lines = [...sect(3, 0, 3, 0, 1, 0x20, 1, 1, 0, 1), ...open, ...n(1), ...open, ...n(1), ...open, ...n(1), ...item([152, 1, 239, 3, 0, 0, 0, 0]), ...n(1), ...n(1), ...item([0, 1, 0, 0, 0, 0, 0, 0]), ...close, ...n(256), ...close, ...n(256), ...close];

describe('.123 の範囲の書式', () => {
  const b = file(cell(0, 0, 1), cell(1, 1, 2),
    style(1, d => { d[8] = 318 & 255; d[9] = 318 >> 8; d[10] = 129; d[11] = 0; d[14] = 5; d[18] = 3; d[19] = 0x81; d[24] = 68; d[25] = 0; d[26] = 255; }),
    style(2, d => { d[18] = 2; d[24] = 244; d[25] = 0; d[26] = 255; }),
    sheetDefault, widths, heights, formats(2, [1, 0x50]), formats(4, [0x82, 0, 0, 0]), lines);
  const { wb } = readLotus(b);
  const load = async () => { const sh = await wb.sheets[0]!.load(); return { sh, at: (r: number, c: number) => wb.xfs[sh.rows.get(r)!.cells.get(c)!.s]! }; };
  test('塗り・字・寄せ・表示形式。番号を使い回した列にも付く', async () => {
    const { at } = await load();
    for (const c of [1, 2]) {
      const x = at(1, c);
      expect(x.fill).toBe('#00FF00');
      expect(x.font).toMatchObject({ sz: 12, b: true, u: 'single', color: '#FF0000' });
      expect(x.align).toMatchObject({ h: 'center', v: 'top' });
      expect(x.fmt).toBe('0.00');
    }
    expect(at(2, 2).fill).toBe('#00FF00');
  });
  test('シートの既定の地の色 244 は塗らず、横の寄せは使う', async () => {
    const d = file(cell(5, 5, 1), style(2, d => { d[18] = 2; d[24] = 244; d[25] = 0; d[26] = 255; }), sheetDefault);
    const w = readLotus(d).wb, sh = await w.sheets[0]!.load(), x = w.xfs[sh.rows.get(6)!.cells.get(6)!.s]!;
    expect(x.fill).toBeNull();
    expect(x.align!.h).toBe('right');
  });
  test('罫線と列の幅・行の高さ', async () => {
    const { sh, at } = await load();
    expect(at(1, 1).border!.t).toEqual({ style: 'thin', color: '#0000FF' });
    expect(at(1, 1).border!.l).toEqual({ style: 'medium', color: '#000000' });
    expect(sh.rows.get(1)!.ht).toBe(19);
    expect(sh.cols.find(c => c.min === 1)!.width).toBeCloseTo(36 * 96 / 72 / 7.33, 1);
  });
});

test('ERR と NA のセル、.123 の指定の無い列の幅は 60 pt', async () => {
  const na = [0, 0, 0, 0, 0, 0, 0, 0xd0, 0xff, 0x7f];
  const w = readLotus(file(rec(0x14, [...u16(0), 0, 0]), rec(0x15, [...u16(0), 0, 1]), rec(0x19, [...u16(0), 0, 2, ...na, 0, 0]))).wb, sh = await w.sheets[0]!.load(), r = sh.rows.get(1)!;
  expect([1, 2, 3].map(c => r.cells.get(c)!.v)).toEqual(['ERR', 'NA', 'NA']);
  expect(sh.defColW).toBeCloseTo(60 * 96 / 72 / 7.33, 1);
});

test('.wk4 の書式の塗りの色と書体の字の色。終わりの印の後ろが崩れていても途中で切れた扱いにしない', async () => {
  const bof = rec(0, [...u16(0x1002), ...new Array(24).fill(0)]);
  const face = [0xf0, 0x0f, 9, ...u16(12 * 256), ...new Array(16).fill(0), 0x6d, 0]; face[2 + 18] = 129;
  const fmt = (no: number, pat: number, c3: number, c4: number) => [no, 9, 0, c3, c4, pat, 0, 0, 0, ...u16(0), ...u16(0), ...u16(0)];
  const style = [...fmt(1, 1, 0, 68), ...fmt(2, 6, 68, 129), ...fmt(3, 1, 0, 15)];
  const b = new Uint8Array([...bof, ...rec(0x1b, face), ...rec(0x1b, [0xe6, 0x0f, ...new Array(8).fill(0), ...u16(0), ...style]), ...cell(0, 0, 1), ...cell(0, 1, 2), ...cell(0, 2, 3),
    ...rec(0x13, [0, 0, ...u16(0), 0xff, ...u16(1 << 6), 0x40, 0xff, ...u16(2 << 6), 0x40, 0xff, ...u16(3 << 6), 0x40]), ...rec(1, []), 9, 9, 0xff, 0xff, 1]);
  const r = readLotus(b), sh = await r.wb.sheets[0]!.load(), x = r.wb.xfs[sh.rows.get(1)!.cells.get(1)!.s]!;
  expect(x.fill).toBe('#00FF00');
  expect(x.font!.color).toBe('#FF0000');
  const at = (c: number) => r.wb.xfs[sh.rows.get(1)!.cells.get(c)!.s]!.fill;
  expect(at(2)).toBe('#00FF00');   // 模様 6 は位置 3 の色
  expect(at(3)).toBeFalsy();   // 白は塗らない
  expect(r.cut).toBe(false);
});

test('【追加 0.13871】後ろの、初めの名前 (Sheet + 番号) のままの空のシートは出さない。名前を付けたシートと、その前の空のシートは残す', () => {
  const name = (sheet: number, s: string) => rec(0x1b, [...u16(0x36b0), ...u16(sheet), ...[...s].map(c => c.charCodeAt(0)), 0]);
  const names = (...body: number[][]) => readLotus(file(cell(0, 0, 1), ...body)).wb.sheets.map(s => s.name);
  expect(names(name(1, 'Sheet2'), name(2, 'Sheet3'))).toHaveLength(1);
  expect(names(name(1, 'Sheet2'), name(2, 'memo'), name(3, 'Sheet4'))).toEqual([expect.any(String), 'Sheet2', 'memo']);
});

test('表示形式の飾り: 負の値の赤とかっこ、右の空のセルにまたがる寄せ', async () => {
  for (const [deco, fmt, across] of [[1, '0.00;[Red]-0.00', false], [2, '0.00;(0.00)', false], [3, '0.00;[Red](0.00)', false], [0x10, '0.00', true]] as const) {
    const { wb } = readLotus(file(cell(0, 0, -1), cell(1, 1, 2), sheetDefault, formats(4, [0x82, deco, 0, 0])));
    const sh = await wb.sheets[0]!.load(), x = wb.xfs[sh.rows.get(1)!.cells.get(1)!.s]!;
    expect(x.fmt).toBe(fmt);
    expect(!!x.align?.across).toBe(across);
  }
});
