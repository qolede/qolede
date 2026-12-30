// @vitest-environment happy-dom
// 【追加 0.11991】三四郎のブック (.jsd・.jst) の読み取りの試験。見本は使わず、docs/formats/sanshiro-jsd.md の決まりどおりに作ったバイト列で確かめる
import { describe, expect, test } from 'vitest';
import { FormatId } from '../../src/app/delivery/format-id';
import { FileTypeConfig, Icons } from '../../src/app/delivery/file-kinds';
import { foreignFormatMessage } from '../../src/common/foreign-formats';
import type { Cfb } from '../../src/office-core/common/cfb';
import { fitNumber, NumFmt } from '../../src/office-core/common/numfmt';
import { isSanshiro, readSanshiro } from '../../src/office-core/old/old-docs';

const w = (...v: number[]) => v.flatMap(x => [x & 255, (x >> 8) & 255]);
const d = (...v: number[]) => v.flatMap(x => [x & 255, (x >>> 8) & 255, (x >>> 16) & 255, (x >>> 24) & 255]);
const f64 = (v: number) => [...new Uint8Array(new Float64Array([v]).buffer)];
const u = (s: string, n = 0) => { const b = [...s].flatMap(c => w(c.charCodeAt(0))); while (b.length < n) b.push(0); return b; };
const rec = (t: number, body: number[]) => [...w(t, body.length + 4), ...body];
const cell = (kind: number, c: number, r: number, value: number[], ...sub: number[][]) => rec(0x1000, [...w(kind, kind & 16 ? 8 : 0, c, r), ...value, ...sub.flat()]);
const str = (s: string, mark = "'") => rec(1, [...w(mark.charCodeAt(0)), ...u(s), 0, 0]);

const BOOK = [
  ...rec(0xFFFF, w(1)),
  ...rec(0x0A, [...w(0, 2), 0, 0, 0, 0, ...u('日報', 64)]), ...rec(0x0A, [...w(1, 1), 0, 0, 0, 0, ...u('月報', 64)]),
  ...rec(0x11, [...d(1), ...w(22), ...u('[L;General]')]), ...rec(0x11, [...d(2), ...w(10), ...u('#,##0')]), ...rec(0x11, [...d(3), ...w(16), ...u('jj/mm/dd')]),
  ...rec(0x12, [...d(1), ...new Array(16).fill(0), ...d(400), 0, 0, 0, 128, 3, 2, 1, 0x11, ...u('ＭＳ 明朝', 64)]),
  ...rec(0x12, [...d(2), ...new Array(16).fill(0), ...d(700), 1, 0, 0, 128, 3, 2, 1, 0x31, ...u('ＭＳ ゴシック', 64)]),
  ...rec(0x13, [...d(1), 0, 2, ...new Array(42).fill(0)]),
  ...rec(0x14, [...d(1), ...w(0, 0, 0, 0, 0), 100, 100]), ...rec(0x14, [...d(2), ...w(176, 2, 0, 0, 0), 100, 100])
];
const HEAD = [...rec(8, d(1120)), ...rec(9, d(140)), ...rec(0x0F, [...d(370), ...w(1, 0x8001, 0x8001, 0x8001)])];
const cfbOf = (streams: Record<string, number[]>): Cfb => ({
  has: (n: string) => n in streams, stream: (n: string) => n in streams ? new Uint8Array(streams[n]!) : null, sub: () => Object.keys(streams)
}) as unknown as Cfb;
const read = async (sheet: number[], book = BOOK) => {
  const { wb, cut } = readSanshiro(cfbOf({ Book: book, WorkSheet1: sheet, WorkSheet2: HEAD }));
  const s = await wb.sheets[0]!.load!();
  const at = (r: number, c: number) => s.rows.get(r)?.cells.get(c);
  return { wb, cut, s, at, xf: (r: number, c: number) => wb.xfs[at(r, c)!.s]! };
};

describe('三四郎のブック', () => {
  test('値の形ごとに読む (i16・i32・f64・文字・エラー・式の結果)。見た目だけのセルは持たない', async () => {
    const { wb, cut, at, s } = await read([
      ...HEAD, ...cell(2, 0, 0, w(-5 & 0xFFFF)), ...cell(3, 1, 0, d(100000)), ...cell(0x14, 2, 0, f64(1.25), rec(4, [1, 2, 3])),
      ...cell(5, 0, 1, [], str('水位')), ...cell(0x17, 1, 1, w(1001)), ...cell(1, 5, 5, [], rec(2, d(2))), ...cell(4, 3, 0, f64(NaN))
    ]);
    expect(cut).toBe(false);
    expect(wb.format).toBe('jsd');
    expect([at(1, 1)!.v, at(1, 2)!.v, at(1, 3)!.v, at(2, 1)!.v]).toEqual([-5, 100000, 1.25, '水位']);
    expect([at(2, 2)!.t, at(1, 4)!.t]).toEqual(['e', 'e']);
    expect(at(6, 6)).toBeUndefined();
    expect(s.defRowHt).toBeCloseTo(14.7, 1);
  });
  test('シートは Book の順に並び、順の番号で流れと結ぶ (後ろの番号はシートの番号)', async () => {
    const { wb } = await read(HEAD);
    expect(wb.sheets.map(s => s.name)).toEqual(['日報', '月報']);
    expect(wb.defaultFont).toEqual({ name: 'ＭＳ 明朝', sz: 10.5 });
  });
  test('表示形式・そろえ (記録と、文字の先頭の印)', async () => {
    const { xf, at } = await read([
      ...HEAD, ...cell(3, 0, 0, d(1234567), rec(2, d(2)), rec(8, d(1))), ...cell(2, 1, 0, w(1), rec(2, d(1))),
      ...cell(4, 2, 0, f64(35886), rec(2, d(3))), ...cell(5, 0, 1, [], str('右', '"')), ...cell(5, 1, 1, [], str('中', '^'))
    ]);
    expect(xf(1, 1).fmt).toBe('#,##0');
    expect(xf(1, 1).align!.h).toBe('center');
    expect(xf(1, 2).fmt).toBe('General');
    expect(NumFmt.format(at(1, 3)!.v as number, xf(1, 3).fmt, { date1904: false }).text).toBe('10/04/01');
    expect([xf(2, 1).align!.h, xf(2, 2).align!.h]).toEqual(['right', 'center']);
  });
  test('罫線は境目の手前のセルに付く。0 番の境目だけは後ろのセルに付く', async () => {
    const { xf, at } = await read([...HEAD, ...cell(2, 0, 0, w(1)), ...rec(0x30, [...w(1, 0, 1), ...d(1), 0, 0]), ...rec(0x31, [...w(0, 0, 0), ...d(1), 0, 0]), ...rec(0x30, [...w(0, 0, 0), ...d(1), 0, 0])]);
    expect(xf(1, 1).border).toMatchObject({ l: { style: 'thin' }, r: null, t: { style: 'thin' }, b: { style: 'thin' } });
    expect(xf(1, 2).border).toMatchObject({ l: null, b: { style: 'thin' } });
    expect(at(1, 2)!.v).toBeNull();
    expect(at(1, 3)).toBeUndefined();
  });
  test('列の幅・行の高さ・書体・途中で変わる字 (0x2F の行は隠さない)', async () => {
    const { s, at, xf } = await read([
      ...HEAD, ...rec(0x20, [...w(0, 2), ...d(800)]), ...rec(0x28, [...w(1, 3), ...d(0x80000000 + 444), ...w(5, 5), ...d(200)]), ...rec(0x2F, w(2, 2)),
      ...cell(5, 0, 1, [], str('小さい'), rec(6, [...d(2), ...w(0, 0xFFFF)])), ...cell(5, 0, 2, [], str('m3/s'), rec(6, [...d(1), ...w(0, 1), ...d(2), ...w(2, 2), ...d(1), ...w(3, 0xFFFF)]))
    ]);
    expect(s.cols).toMatchObject([{ min: 1, max: 3, width: 8 }]);
    expect(s.rows.get(2)!.ht).toBeCloseTo(12.59, 1);
    expect(s.rowRuns!.find(r => r.r1 === 6)!.ht).toBeCloseTo(20.98, 1);
    expect([s.rows.get(2)!.hidden, s.rows.get(3)!.hidden]).toEqual([false, false]);
    expect(xf(2, 1).font).toMatchObject({ name: 'ＭＳ ゴシック', sz: 5, b: true, i: true });
    expect(at(3, 1)!.rich!.map(r => [r.text, r.font!.sz])).toEqual([['m', 10.5], ['3', 5], ['/s', 10.5]]);
  });
  test('壊れた長さ・途中で切れた記録でも止まらず、読めた所までを出して知らせる', async () => {
    const good = [...HEAD, ...cell(2, 0, 0, w(7))];
    const { cut, at } = await read([...good, ...w(0x1000, 2), 1, 2, 3]);
    expect([cut, at(1, 1)!.v]).toEqual([true, 7]);
    for (let n = 0; n < good.length; n++) await read(good.slice(0, n));
    expect(() => readSanshiro(cfbOf({ Book: rec(0xFFFF, w(1)), WorkSheet1: HEAD }))).toThrow(/三四郎/);
    expect((await read([...HEAD, ...rec(0x30, [...w(0xFFFF, 0, 0xFFFF), ...d(1), 0, 0])])).cut).toBe(false);
  });
  test('書式の無い数は、列の幅に入るまで小数を丸める。整数の部分が入らなければ変えない', () => {
    expect(fitNumber(-329.350957752, '-329.350957752', 8)).toBe('-329.351');
    expect(fitNumber(1.5, '1.5', 8)).toBe('1.5');
    expect(fitNumber(123456.789, '123456.789', 4)).toBe('123456.789');
    expect(fitNumber(123456789, '123456789', 4)).toBe('123456789');
    expect(fitNumber(0.000012345, '0.000012345', 8)).toBe('0.000012');
  });
  test('Excel 5.0/95 の Book とは取り違えない', () => {
    expect(isSanshiro(cfbOf({ Book: [9, 8, 8, 0, 0, 5], WorkSheet1: HEAD }))).toBe(false);
    expect(isSanshiro(cfbOf({ Book: BOOK, WorkSheet1: HEAD }))).toBe(true);
    expect(isSanshiro(cfbOf({ Book: BOOK }))).toBe(false);
  });
  test('拡張子の登録: 表として開き、残る古い形は案内のまま', () => {
    for (const e of ['jsd', 'jst']) {
      expect(FileTypeConfig.office.exts).toContain(e);
      expect(Icons.kindOf('a.' + e)).toBe(Icons.kindOf('a.xls'));
      expect(foreignFormatMessage('a.' + e)).toBeFalsy();
    }
    expect(FormatId.sniff(new Uint8Array([0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1, ...new Array(504).fill(0)]), 'jsd')).toEqual({ key: 'jsd' });
    expect(foreignFormatMessage('a.jsdc')).toMatch(/三四郎/);
  });
});
