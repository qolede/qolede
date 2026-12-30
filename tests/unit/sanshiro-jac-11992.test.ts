// @vitest-environment happy-dom
// 【追加 0.11992】古い三四郎のワークシート (.jac) の読み取りの試験。見本は使わず、docs/formats/sanshiro-jac.md の決まりどおりに作ったバイト列で確かめる
import { describe, expect, test } from 'vitest';
import { FormatId } from '../../src/app/delivery/format-id';
import { FileTypeConfig, Icons } from '../../src/app/delivery/file-kinds';
import { foreignFormatMessage } from '../../src/common/foreign-formats';
import { OfficeCore } from '../../src/office-core/office-open';
import { isJac, readJac } from '../../src/office-core/old/old-docs';

const w = (...v: number[]) => v.flatMap(x => [x & 255, (x >> 8) & 255]);
const d = (...v: number[]) => v.flatMap(x => [x & 255, (x >>> 8) & 255, (x >>> 16) & 255, (x >>> 24) & 255]);
const f64 = (v: number) => [...new Uint8Array(new Float64Array([v]).buffer)];
const A = [0x82, 0xA0];   // Shift_JIS の「あ」
const read = async (b: Uint8Array) => {
  const { wb, cut } = readJac(b);
  const s = await wb.sheets[0]!.load!();
  const at = (r: number, c: number) => s.rows.get(r)?.cells.get(c);
  return { wb, cut, s, at, xf: (r: number, c: number) => wb.xfs[at(r, c)!.s]! };
};

// ---- 「DOC\0」の形: 目録 0x600、区画は 1 つ (種類 2)、ブロックは 0x800 から 512 バイトずつ ----
const rec = (t: number, body: number[]) => [...w(t, body.length + 4), ...body];
const cell = (kind: number, c: number, r: number, value: number[], ...sub: number[][]) => rec(kind, [0, c, ...w(r, 0), ...value, ...sub.flat()]);
const fmt = (digits: number, form: number, align: number) => rec(3, [0, 0, 0, 0, digits, form, 0x80, align]);
function doc(body: number[]): Uint8Array {
  const unit = 512, base = 0x800, blocks = Math.max(1, Math.ceil(body.length / unit));
  const b = new Uint8Array(base + blocks * unit);
  b.set([0x44, 0x4F, 0x43, 0]); b.set([...'SNS.JEX'].map(c => c.charCodeAt(0)), 128);
  b.set(w(2), 0x12); b.set(w(0x600, 8, base, unit), 0xE2);
  b.set(w(1, blocks, 0), 0x100);
  for (let i = 1; i <= blocks; i++) b.set(w(i === blocks ? 0 : i + 1), HEAD_AT + (i - 1) * 2);
  b.fill(0xFF, 0x600, 0x800);
  b.set([...w(0, 2, 0, 0, 1, 0), ...d(body.length)], 0x600);
  b.set(body, base);
  return b;
}
const HEAD_AT = 0x110;

// ---- Multiplan の形 ----
const page = (no: number, kind: number, body: number[]) => [no, kind, ...w(body.length), ...body];   // 使った大きさは見出しの 4 バイトを含み、頁はそれより 4 バイト長い
/** cells: [行, 列ごとの [セルの頁の頭からの位置, 頁の番号, 下上, 右左]] */
function mp(rows: [number, [number, number, number, number][]][], cells: number[], widths: number[] = [], tail: number[] = []): Uint8Array {
  const r = page(1, 4, [12, 0, ...rows.flatMap(([n, cs]) => [...w(cs.length, n, 365), ...cs.flatMap(([o, p, a, z]) => [...w(o && o + 4), p, a, z])]), 0, 0, 0, 0]);
  const c = page(0, 8, cells);
  const b = new Uint8Array(0x300 + r.length + c.length + tail.length);
  b.set([0x0C, 0xEF, 0x4D, 0x50]);
  b.fill(0xFF, 0x15C, 0x25C); b.set(widths, 0x15C);
  b.set(d(0x2B2, 0x300, 0x300 + r.length, 0x300 + r.length + c.length), 0x286);
  b.set([...r, ...c, ...tail], 0x300);
  return b;
}

describe('古い三四郎のワークシート (DOC の形)', () => {
  test('値の形ごとに読む。見た目だけのセルは持たない', async () => {
    const { wb, cut, at, s } = await read(doc([
      ...rec(0x8019, [8, 8]), ...rec(0x8020, [4, 0, 12]),
      ...cell(2, 0, 0, w(-5 & 0xFFFF)), ...cell(3, 1, 0, d(100000)), ...cell(0x14, 2, 0, f64(1.25), rec(2, [1, 2, 3])), ...cell(5, 0, 1, [], rec(1, [0x27, ...A, 0])),
      ...cell(0x17, 1, 1, w(1)), ...cell(1, 5, 5, [], fmt(2, 0x40, 0x10))
    ]));
    expect(cut).toBe(false);
    expect(wb.format).toBe('jac');
    expect([at(1, 1)!.v, at(1, 2)!.v, at(1, 3)!.v, at(2, 1)!.v, at(2, 2)!.t]).toEqual([-5, 100000, 1.25, 'あ', 'e']);
    expect(at(6, 6)).toBeUndefined();
    expect(s.defColW).toBe(8);
    expect(s.cols.map(c => [c.min, c.width])).toEqual([[1, 4], [3, 12]]);
  });
  test('小数の桁・日付・そろえ', async () => {
    const { xf } = await read(doc([
      ...cell(4, 0, 0, f64(1.5), fmt(0x82, 0x40, 0x10)), ...cell(2, 1, 0, w(92), fmt(8, 0xAA, 8)), ...cell(4, 2, 0, f64(1), fmt(0, 0x10, 0x10)), ...cell(2, 3, 0, w(1), fmt(0, 0x40, 1)),
      ...cell(5, 4, 0, [], fmt(0, 0, 8), rec(1, [0x22, ...A])), ...cell(5, 5, 0, [], rec(1, [0x5E, ...A]))
    ]));
    expect([1, 2, 3, 4].map(c => [xf(1, c).fmt, xf(1, c).align?.h])).toEqual([['0.00', 'right'], ['mm/dd', 'center'], ['General', 'right'], ['0', 'left']]);
    expect([xf(1, 5).align!.h, xf(1, 6).align!.h]).toEqual(['right', 'center']);
  });
  test('罫線は境目の手前のセルに付く (0 番だけは後ろのセル)。種類は点線・細線・太線', async () => {
    const { xf, at } = await read(doc([...cell(2, 0, 0, w(1)), ...rec(0x8030, w(1, 0, 1, 0x1212)), ...rec(0x8030, w(0, 0, 0, 0x13)), ...rec(0x8031, w(1, 0, 0, 0x11))]));
    expect(xf(1, 1).border).toMatchObject({ l: null, r: { style: 'dotted' }, t: { style: 'medium' }, b: { style: 'thin' } });
    expect(at(1, 2)!.v).toBeNull();
  });
  test('ブロックをまたぐ本体を続けて読む', async () => {
    const { at, cut } = await read(doc(Array.from({ length: 200 }, (_, r) => cell(2, 0, r, w(r))).flat()));
    expect([cut, at(200, 1)!.v]).toEqual([false, 199]);
  });
});

describe('古い三四郎のワークシート (Multiplan の形)', () => {
  const CELLS = [0, 0x80, 8, 0x20, ...f64(2.5), 0x0C, 0x0D, 8, 0x20, 1, 2, 3, 4, ...f64(3.456), 0, 0, 2, 0x48, ...A, 0, 0, 0, 0xC0, 0, 0, 0, 0xA0];
  test('値・小数の桁・そろえ・罫線・列の幅', async () => {
    const { wb, at, xf, s, cut } = await read(mp([[3, [[4, 0, 0, 0], [16, 0, 0x21, 0], [32, 0, 0, 0x12]]], [0, [[38, 0, 0, 0], [42, 0, 0, 0], [0, 0, 0, 0x10]]]], CELLS, [4, 0xFF, 12]));
    expect([cut, wb.format, wb.fitGeneral]).toEqual([false, 'jac', true]);
    expect([at(4, 1)!.v, at(4, 2)!.v, at(4, 3)!.v]).toEqual([2.5, 3.456, 'あ']);
    expect([xf(4, 1).fmt, xf(4, 2).fmt]).toEqual(['General', '0.00']);
    expect([xf(4, 1).align!.h, xf(4, 3).align!.h]).toEqual(['right', 'center']);
    expect(xf(4, 2).border).toMatchObject({ t: { style: 'thin' }, b: { style: 'medium' }, l: null });
    expect(xf(4, 3).border).toMatchObject({ l: { style: 'medium' }, r: { style: 'thin' } });
    expect(at(1, 1)).toBeUndefined();
    expect(at(1, 2)!.t).toBe('e');
    expect([at(1, 3)!.v, xf(1, 3).border!.r!.style]).toEqual([null, 'thin']);
    expect(s.cols.map(c => [c.min, c.width])).toEqual([[1, 4], [3, 12]]);
  });
  test('0.12171 自作の表示形式の、小数の桁', async () => {
    // 番号 32・33 の定義。33 は小数の無い、読めない定義
    const own = [0, 0x1C, 0, 0, ...w(32, 74, 89), ...new Array(60).fill(0), 1, 15, 9, 9, 9, 1, 0, 0, 0, 8, 0x0B, 1, 0x0A, 0x0B, 1, 3, 9, 9];
    own.splice(2, 2, ...w(own.length - 4));
    const cells = [0, 0x80, 8, 0x20, ...f64(17.790000000000006), 0, 0x84, 8, 0x20, ...f64(2.5)];
    const name = [0, 0x0C, 4, 0, 0, 0, 0, 0];   // 前にある、ほかの種類の頁
    const { xf } = await read(mp([[0, [[4, 0, 0, 0], [16, 0, 0, 0]]]], cells, [], [...name, ...own]));
    expect([xf(1, 1).fmt, xf(1, 2).fmt]).toEqual(['0.0', 'General']);
  });
  test('無い頁・外を指す位置のセルは飛ばす', async () => {
    const { at } = await read(mp([[0, [[4, 9, 0, 0], [60000, 0, 0, 0], [4, 0, 0, 0]]]], CELLS));
    expect([at(1, 1), at(1, 2), at(1, 3)!.v]).toEqual([undefined, undefined, 2.5]);
  });
});

test('壊れたファイル: どこで切れていても止まらない', async () => {
  const good = [doc([...rec(0x8020, [4]), ...cell(4, 0, 0, f64(1), fmt(2, 0x40, 0x10)), ...rec(0x8030, w(0, 0, 0xFFFF, 1))]), mp([[0, [[4, 0, 0x11, 0x11]]]], [0, 0, 8, 0x20, ...f64(1)])];
  for (const b of good) for (let n = 136; n < b.length; n += 3) { try { await read(b.slice(0, n)); } catch (e) { expect((e as Error).message).toMatch(/三四郎/); } }
  const cutDoc = await read(doc([...cell(2, 0, 0, w(7)), ...w(2, 60000)]));
  expect([cutDoc.cut, cutDoc.at(1, 1)!.v]).toEqual([true, 7]);
});

test('見分け: 古い一太郎とは取り違えない。登録', async () => {
  const taro = doc([]); taro.set([...'JXW'].map(c => c.charCodeAt(0)), 128);
  expect([isJac(doc([])), isJac(mp([], [])), isJac(taro), isJac(new Uint8Array(3))]).toEqual([true, true, false, false]);
  expect(FormatId.sniff(mp([], []), 'jac')).toEqual({ key: 'jac' });
  expect(FormatId.sniff(doc([]), 'jac')).toEqual({ key: 'jac' });
  expect(FileTypeConfig.office.exts).toContain('jac');
  expect(Icons.kindOf('a.jac')).toBe(Icons.kindOf('a.xls'));
  expect(foreignFormatMessage('a.jac')).toBeFalsy();
  const f = new File([doc([...cell(2, 0, 0, w(7))])], 'a.jac');
  expect((await OfficeCore.open(f)).format).toBe('jac');
});
