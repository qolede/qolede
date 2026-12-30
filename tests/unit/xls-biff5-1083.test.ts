// 【追加 0.1083】Excel 5.0 / 95 (BIFF5) のブックを読む (src/office-core/xls.ts の biff5Reader・biff5Xf・readXls)。
// 日本語のブックは見本が無いので、ここで組み立てる (CODEPAGE 932 の Shift_JIS)。Apache POI (Apache-2.0) の見本は
// tests/fixtures/poi-old-fetch.mjs が取ってくる (無ければその試験は飛ばす)。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { readCfb } from '../../src/office-core/common/cfb';
import type { Cfb } from '../../src/office-core/common/cfb';
import { readXls } from '../../src/office-core/excel/reader';
import { XL_INDEXED } from '../../src/office-core/common/prelude';
import { codepageLabel } from '../../src/office-core/common/ansi-codepage';
import { decryptXlsWorkbook, XLS_DEFAULT_PASSWORD } from '../../src/office-core/excel/crypt';
import { xorVerifier } from './ref/small-11946/xls-crypt';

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
function biff5Book(filePass: number[] = [], xf0?: number[]) {
  const font = [...u16(220), 0, 0, ...u16(8), ...u16(400), ...u16(0), 0, 0, 0, 0, 4, ...Buffer.from('Font', 'latin1')];
  // XF: 書体 0、書式 0、中央揃え・折り返し、上と下に細線 (色 8)、塗り 1 (色 10)
  const xf = xf0 || [...u16(0), ...u16(0), ...u16(0), 0x0A, 0, ...u32(10 | (1 << 16) | (1 << 22) | (8 << 25)), ...u32(1 | (8 << 9))];
  const name = sjis('シート');
  const head = [
    ...rec(0x0809, [...u16(0x0500), ...u16(5), 0, 0, 0, 0]),
    ...(filePass.length ? rec(0x002F, filePass) : []),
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
  // 【変更 0.9827】写すのは rust/kernels/src/xls_book.rs になったので、読んだブックの書式で確かめる
  it('XF (16 バイト) を BIFF8 の並びに写す', () => {
    const wb = readXls(fakeCfb('Book', biff5Book([], [1, 0, 0xA4, 0, 0, 0, 0x0A, 2,
      ...u32(10 | (12 << 7) | (1 << 16) | (2 << 22) | (8 << 25)), ...u32(1 | (5 << 3) | (7 << 6) | (9 << 9) | (11 << 16) | (13 << 23))])));
    const x = wb.xfs[0];
    expect(x.font?.name).toBe('Font');
    expect(x.align.h).toBe('center');
    expect(x.align.wrap).toBe(true);
    expect(x.align.rot).toBe(90);
    expect([x.border.l?.style, x.border.r?.style, x.border.t?.style, x.border.b?.style]).toEqual(['thick', 'hair', 'thin', 'medium']);   // 左・右・上・下
    expect([x.border.l?.color, x.border.r?.color, x.border.t?.color, x.border.b?.color]).toEqual([XL_INDEXED[11], XL_INDEXED[13], XL_INDEXED[9], XL_INDEXED[8]]);
    expect(x.fill).toBe(XL_INDEXED[10]);   // 塗りの模様 1 は前景の色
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
  // 【追加 0.3521】既定のパスワードで XOR 難読化した BIFF5 (FILEPASS は鍵・確かめの値の 4 バイト)。暗号化は解く操作の逆
  // (平文を 5 ビット左に回して並びと XOR)。並びは、中身を 0 にした流れを解いた結果 (= 並びを 5 ビット右に回したもの) から得る
  it('既定のパスワードで暗号化した日本語の BIFF5 を解いて読む', async () => {
    const plain = biff5Book([...u16(0), ...u16(xorVerifier(XLS_DEFAULT_PASSWORD))]);
    const rol5 = (n: number) => ((n << 5) | (n >>> 3)) & 255;
    const enc = (zeroed: Uint8Array) => decryptXlsWorkbook(zeroed)!;
    // 解く所 (レコードの中身。BOF・FILEPASS は除く、BOUNDSHEET は始めの 4 バイトを除く) を印す
    const mark = new Uint8Array(plain.length);
    for (let p = 0; p + 4 <= plain.length;) {
      const type = plain[p] | (plain[p + 1] << 8), len = plain[p + 2] | (plain[p + 3] << 8);
      if (type !== 0x0809 && type !== 0x002F) mark.fill(1, p + 4 + (type === 0x0085 ? 4 : 0), p + 4 + len);
      p += 4 + len;
    }
    const zeroed = plain.map((b, i) => (mark[i] ? 0 : b));
    const ks = enc(zeroed);
    const cipher = plain.map((b, i) => (mark[i] ? rol5(b) ^ rol5(ks[i]) : b));
    const wb = readXls(fakeCfb('Book', cipher));
    expect(wb.biff5).toBe(true);
    expect(wb.decrypted).toBe(true);
    expect(wb.sheets.map(s => s.name)).toEqual(['シート']);
    const sh = await wb.sheets[0].load!();
    expect(sh.rows.get(1)!.cells.get(1)!.v).toBe('日本語の表');
    expect(sh.rows.get(2)!.cells.get(2)!.v).toBe(3.5);
    cipher[4 + 8 + 4 + 2] ^= 1;                // 確かめの値が合わない = 既定でないパスワード
    expect(() => readXls(fakeCfb('Book', cipher))).toThrow('パスワード');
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
  // 【追加 0.3523】FORMULA を Excel 4.0 の番号 (0x0406) で書いたブック。値は xlrd と同じ (0.3522 までは 4 行目の計算の結果が空)
  it.skipIf(!fs.existsSync(path.join(FX, 'WrongFormulaRecordType.xls')))('0x0406 の FORMULA の値を読む', async () => {
    const wb = readXls(readCfb(ab(fs.readFileSync(path.join(FX, 'WrongFormulaRecordType.xls')))));
    const sh = await wb.sheets[0].load!();
    expect([2, 3, 4].map(r => [1, 2, 3].map(c => sh.rows.get(r)!.cells.get(c)!.v))).toEqual([[1, 1, 38352], [2, 2, 38353], [3, 2, 38353]]);
  });
  // 【変更 0.3521】既定のパスワード (VelvetSweatshop) で XOR 難読化した BIFF5 は解いて読む (0.3520 までは断っていた)。値は LibreOffice と同じ
  it('既定のパスワードで暗号化した BIFF5 を解いて読む', async () => {
    const wb = readXls(readCfb(ab(fs.readFileSync(path.join(FX, '60284.xls')))));
    expect(wb.biff5).toBe(true);
    expect(wb.decrypted).toBe(true);
    expect(wb.sheets.map(s => s.name).slice(0, 2)).toEqual(['Pipad', 'Tpad']);
    const sh = await wb.sheets[0].load!();
    expect(sh.rows.get(3)!.cells.get(2)!.v).toBe('PI PAD Attenuator (ver 3.2)');
    expect(sh.rows.get(9)!.cells.get(1)!.v).toBe('Attenuation(dB)');
    expect(sh.rows.get(9)!.cells.get(2)!.v).toBeCloseTo(20.668475109739, 9);
    expect(sh.rows.get(11)!.cells.get(8)!.v).toBe(' Power Thru');
  });
  it('既定でないパスワードの BIFF5 は、これまでどおり断る', () => {
    const cfb = readCfb(ab(fs.readFileSync(path.join(FX, '60284.xls'))));
    const book = cfb.stream('Book')!.slice();
    const p = 4 + 8 + 4;                       // BOF の次の FILEPASS の中身 (鍵 2・確かめの値 2)
    expect(book[p - 4] | (book[p - 3] << 8)).toBe(0x002F);
    book[p + 2] ^= 1;                          // 確かめの値を変える = 別のパスワード
    expect(() => readXls(fakeCfb('Book', book))).toThrow('パスワード');
  });
});
