// 【追加 0.1083】Excel 5.0 / 95 (BIFF5) のブックを読む (src/office-core/xls.ts の biff5Reader・biff5Xf・readXls)。
// 日本語のブックは見本が無いので、ここで組み立てる (CODEPAGE 932 の Shift_JIS)。Apache POI (Apache-2.0) の見本は
// tests/fixtures/poi-old-fetch.mjs が取ってくる (無ければその試験は飛ばす)。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { readCfb } from '../../src/office-core/cfb';
import type { Cfb } from '../../src/office-core/cfb';
import { biff5Xf, readXls } from '../../src/office-core/xls';
import { codepageLabel } from '../../src/office-core/ansi-codepage';

const FX = path.resolve(__dirname, '../fixtures/poi-old');
const has = fs.existsSync(path.join(FX, 'testEXCEL_95.xls'));
const ab = (b: Buffer) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
const fakeCfb = (name: string, wb: Uint8Array): Cfb => ({ has: n => n.toLowerCase() === name.toLowerCase(), names: () => [name], sub: () => [], at: () => null,
  stream: n => (n.toLowerCase() === name.toLowerCase() ? wb : null) });

const rec = (type: number, data: number[]) => [type & 255, type >> 8, data.length & 255, data.length >> 8, ...data];
const u16 = (v: number) => [v & 255, (v >> 8) & 255];
const u32 = (v: number) => [v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255];
const sjis = (s: string) => [...Buffer.from(s === '日本語の表' ? [0x93, 0xFA, 0x96, 0x7B, 0x8C, 0xEA, 0x82, 0xCC, 0x95, 0x5C] : s === 'シート' ? [0x83, 0x56, 0x81, 0x5B, 0x83, 0x67] : Buffer.from(s, 'latin1'))];
const f64 = (v: number) => { const b = Buffer.alloc(8); b.writeDoubleLE(v); return [...b]; };
// BIFF5 のブック: 全体部 (BOF・CODEPAGE・FONT・XF・BOUNDSHEET・EOF) とシート (BOF・LABEL・NUMBER・EOF)
function biff5Book() {
  const font = [...u16(220), 0, 0, ...u16(8), ...u16(400), ...u16(0), 0, 0, 0, 0, 4, ...Buffer.from('Font', 'latin1')];
  // XF: 書体 0、書式 0、中央揃え・折り返し、上と下に細線 (色 8)、塗り 1 (色 10)
  const xf = [...u16(0), ...u16(0), ...u16(0), 0x0A, 0, ...u32(10 | (1 << 16) | (1 << 22) | (8 << 25)), ...u32(1 | (8 << 9))];
  const name = sjis('シート');
  const head = [
    ...rec(0x0809, [...u16(0x0500), ...u16(5), 0, 0, 0, 0]),
    ...rec(0x0042, u16(932)),
    ...rec(0x0031, font),
    ...rec(0x00E0, xf),
  ];
  const bsLen = 4 + 6 + 1 + name.length;
  const eofLen = 4;
  const sheetPos = head.length + bsLen + eofLen;
  const text = sjis('日本語の表');
  return new Uint8Array([
    ...head,
    ...rec(0x0085, [...u32(sheetPos), 0, 0, name.length, ...name]),
    ...rec(0x000A, []),
    ...rec(0x0809, [...u16(0x0500), ...u16(0x10), 0, 0, 0, 0]),
    ...rec(0x0204, [...u16(0), ...u16(0), ...u16(0), ...u16(text.length), ...text]),
    ...rec(0x0203, [...u16(1), ...u16(1), ...u16(0), ...f64(3.5)]),
    ...rec(0x000A, []),
  ]);
}

describe('BIFF5', () => {
  it('コードページの番号の読み方', () => {
    expect(codepageLabel(932)).toBe('shift_jis');
    expect(codepageLabel(1251)).toBe('windows-1251');
    expect(codepageLabel(32768)).toBe('macintosh');
    expect(codepageLabel(12345)).toBe('windows-1252');
  });
  it('XF (16 バイト) を BIFF8 の並びに写す', () => {
    const x = biff5Xf(new Uint8Array([1, 0, 0xA4, 0, 0, 0, 0x0A, 2,
      ...u32(10 | (12 << 7) | (1 << 16) | (2 << 22) | (8 << 25)), ...u32(1 | (5 << 3) | (7 << 6) | (9 << 9) | (11 << 16) | (13 << 23))]));
    const v = new DataView(x.buffer);
    expect(v.getUint16(0, true)).toBe(1);
    expect(v.getUint16(2, true)).toBe(0xA4);
    expect(x[6]).toBe(0x0A);
    expect(x[7]).toBe(90);
    const w10 = v.getUint32(10, true), w14 = v.getUint32(14, true), w18 = v.getUint16(18, true);
    expect([w10 & 15, (w10 >>> 4) & 15, (w10 >>> 8) & 15, (w10 >>> 12) & 15]).toEqual([5, 7, 1, 2]);   // 左・右・上・下
    expect([(w10 >>> 16) & 0x7F, (w10 >>> 23) & 0x7F, w14 & 0x7F, (w14 >>> 7) & 0x7F]).toEqual([11, 13, 9, 8]);
    expect((w14 >>> 26) & 0x3F).toBe(1);
    expect([w18 & 0x7F, (w18 >> 7) & 0x7F]).toEqual([10, 12]);
  });
  it('日本語 (CODEPAGE 932) のブックを読む: シートの名前・文字列・数・書式', async () => {
    const wb = readXls(fakeCfb('Book', biff5Book()));
    expect(wb.biff5).toBe(true);
    expect(wb.sheets.map(s => s.name)).toEqual(['シート']);
    expect(wb.defaultFont.name).toBe('Font');
    expect(wb.xfs[0].align.h).toBe('center');
    expect(wb.xfs[0].align.wrap).toBe(true);
    expect(wb.xfs[0].border.t?.style).toBe('thin');
    expect(wb.xfs[0].fill).toBeTruthy();
    const sh = await wb.sheets[0].load!();
    expect(sh.rows.get(1)!.cells.get(1)!.v).toBe('日本語の表');
    expect(sh.rows.get(2)!.cells.get(2)!.v).toBe(3.5);
  });
  it('BIFF4 以前は断る', () => {
    expect(() => readXls(fakeCfb('Book', new Uint8Array(rec(0x0409, [0, 0, 0x10, 0, 0, 0]))))).toThrow('Excel 4.0 以前');
  });
});

describe.skipIf(!has)('POI の見本', () => {
  it('testEXCEL_95.xls (Excel 95) の値', async () => {
    const wb = readXls(readCfb(ab(fs.readFileSync(path.join(FX, 'testEXCEL_95.xls')))));
    expect(wb.biff5).toBe(true);
    expect(wb.sheets.map(s => s.name)).toEqual(['Feuil1', 'Feuil2', 'Feuil3']);
    const sh = await wb.sheets[0].load!();
    expect(String(sh.rows.get(1)!.cells.get(1)!.v)).toMatch(/^Sample Excel Workshe/);
    expect(sh.rows.get(8)!.cells.get(3)!.v).toBe(9);
    expect(sh.rows.get(7)!.cells.get(5)!.v).toBe(1.55);
  });
  it('流れの名前が BOOK の BIFF8 のブックも読む', async () => {
    const wb = readXls(readCfb(ab(fs.readFileSync(path.join(FX, 'BOOK_in_capitals.xls')))));
    expect(wb.biff5).toBe(false);
    const sh = await wb.sheets[0].load!();
    expect(sh.rows.get(3)!.cells.get(1)!.v).toBe('Counterparty:');
  });
  it('暗号化した BIFF5 は、これまでどおり断る', () => {
    expect(() => readXls(readCfb(ab(fs.readFileSync(path.join(FX, '60284.xls')))))).toThrow('パスワード');
  });
});
