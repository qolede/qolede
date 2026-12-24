// 【追加 0.13201】古い一太郎 (Ver.4〜6) と Lotus 1-2-3 の読み取りの試験。見本は使わず、形式の決まりどおりに作ったバイト列で確かめる
import { describe, expect, test } from 'vitest';
import { isLotus, readLotus, readOldTaro } from '../../src/office-core/old-docs';
import { FormatId } from '../../src/app/delivery/format-id';
import { foreignFormatMessage } from '../../src/common/foreign-formats';

// 「テスト」「日本」などを Shift_JIS にした定数 (Node には Shift_JIS を書く道具が無い)
const TEST = [0x83, 0x65, 0x83, 0x58, 0x83, 0x67], NIPPON = [0x93, 0xFA, 0x96, 0x7B];
const asc = (s: string) => [...s].map(c => c.charCodeAt(0));
const u16 = (v: number) => [v & 255, (v >> 8) & 255];
const u32 = (v: number) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
const f64 = (v: number) => [...new Uint8Array(new Float64Array([v]).buffer)];
const put = (b: Uint8Array, at: number, x: number[]) => b.set(x, at);

// ---- 一太郎
/** かき混ぜ (Ver.4)。1 KB ごとに同じ鍵の列と XOR する */
function mix(b: Uint8Array, k: number): Uint8Array {
  const out = b.slice();
  for (let at = 0; at < b.length; at += 1024) {
    let x = 0x3627;
    for (let i = at; i < Math.min(b.length, at + 1024); i += 2) { out[i] ^= x >> 8; out[i + 1] ^= x & 255; x = (((x << 1) | (x >> 15)) & 0xFFFF) ^ (x & 0x80 ? k : 0); }
  }
  return out;
}
const BODY = [...TEST, 0xFE, 0x41, ...asc('abc 12'), 0x1F, 0x00, ...u16(8), 1, 2, 3, 4, ...NIPPON, 0xB1, 0x85, 0x60, 0xFE, 0x41, 0xFE, 0x41, 0x1E, 0x80, ...new Array(10).fill(0x41), ...TEST, 0xFE, 0x41];
const LINES = ['テスト', 'abc 12日本ｱA', '', 'テスト'];
/** Ver.4〜6 の文書を作る (ver: 1 = Ver.4、2 = 5、3 = 6) */
function taro(ver: number, body = BODY, keys = [0xF462, 0xC1AE]): Uint8Array {
  const v4 = ver === 1, unit = v4 ? 0x400 : 0x200, dir = v4 ? 0x400 : 0x600;
  const text = v4 ? body : [...u32(body.length + 4), ...body];
  const blocks = Math.ceil((text.length + 40) / unit);
  let fmt: number[];
  if (v4) {
    const f = new Uint8Array(0x1a0);
    put(f, 0x2a, [11880, 8400, 1, 1, 999, 1000, 1000, 1080, 1280, 72, 30].flatMap(u16)); put(f, 0x18c, u16(142));
    fmt = [...f];
  } else {
    const rec = (tag: number, c: number[]) => [...u16(tag), ...u16(c.length + 4), ...c];
    const r = [...rec(0x3001, u32(1)), ...rec(0x3061, [0, 0, 11880, 8400, 1000, 1000, 1080, 1280].flatMap(u16)), ...rec(0x3062, [0, 72, 88, 34, 88, 22, 87, 30, 317, 0, 142].flatMap(u16))];
    fmt = [...u32(r.length + 4), ...r];
  }
  const b = new Uint8Array(0x800 + (blocks + 1) * unit);
  put(b, 0, asc('DOC')); put(b, 0x12, u16(ver)); put(b, 0x40, TEST); put(b, 0x80, asc('JXW.JEX'));
  if (v4) put(b, 0x90, asc('JDASH.JEX'));
  put(b, 0xe2, [dir, 4, 0x800, unit].flatMap(u16));
  const entry = (i: number, kind: number, n: number, len: number) => { put(b, dir + i * 64, [...u16(1), ...u16(kind), ...u32(0), ...u32(n)]); put(b, dir + i * 64 + (ver === 3 ? 0x10 : 0x0c), u32(len)); };
  entry(0, 2, 1, text.length); entry(1, 0, blocks + 1, fmt.length); b.fill(255, dir + 128, dir + 192);
  const sec = (at: number, x: number[], size: number, k: number) => { const s = new Uint8Array(size); s.set(x); b.set(v4 ? mix(s, k) : s, at); };
  sec(0x800, text, blocks * unit, keys[0]); sec(0x800 + blocks * unit, fmt, unit, keys[1]);
  return b;
}
const textOf = (r: ReturnType<typeof readOldTaro>) => (r.model.formatted!.blocks as unknown as { runs: { text: string }[] }[]).map(p => p.runs.map(x => x.text).join(''));

describe('古い一太郎', () => {
  for (const ver of [1, 2, 3]) test('Ver.' + (ver + 3) + ' の本文と用紙', () => {
    const r = readOldTaro(taro(ver));
    expect(textOf(r)).toEqual(LINES);
    expect(r.title).toBe('テスト');
    expect(r.salvaged).toBe(false);
    expect(r.model.formatted!.page).toMatchObject({ paperMm: [210, 297], marginsMm: [27, 32, 25, 25], charsPerLine: 36, linesPerPage: 30, fontPt: 10 });
  });
  test('Ver.4: 2 ブロックに渡る本文、余りの無い区画、違う鍵', () => {
    const long: number[] = [];
    while (long.length < 1500) long.push(...TEST, ...NIPPON, 0xFE, 0x41);
    expect(textOf(readOldTaro(taro(1, long, [0xBE01, 0x9432]))).every(t => t === 'テスト日本')).toBe(true);
    // 余りの無い区画: ちょうど 1 KB の本文だけが並ぶ
    const b = taro(1, long.slice(0, 1020)), full = new Uint8Array(1024);
    full.set(long.slice(0, 1024));
    b.set(mix(full, 0x5A17), 0x800); put(b, 0x40c, u32(1024));
    expect(textOf(readOldTaro(b)).slice(0, 80).every(t => t === 'テスト日本')).toBe(true);
  });
  test('元に戻せない Ver.4・知らない形は断り、.jxw は文字を拾う', () => {
    const b = taro(1);
    let x = 1;
    for (let i = 0x800; i < 0xc00; i++) { x = (x * 1103515245 + 12345) & 0x7fffffff; b[i] = x >> 16; }
    expect(() => readOldTaro(b)).toThrow(/元に戻せません/);
    expect(() => readOldTaro(new Uint8Array(4000), 'a.jbw')).toThrow(/読めませんでした/);
    const jxw = new Uint8Array(600); put(jxw, 300, [...TEST, 0x0D, 0x0A, ...NIPPON, ...NIPPON, 0x0D, 0x0A]);
    const r = readOldTaro(jxw, 'a.JXW');
    expect(r.salvaged).toBe(true);
    expect(textOf(r)).toEqual(['テスト', '日本日本']);
  });
  test('切れたファイル・壊れたファイルで止まらない', () => {
    for (const ver of [1, 2, 3]) {
      const b = taro(ver);
      for (let n = 0; n < b.length; n += 97) { try { readOldTaro(b.slice(0, n)); } catch (e) { expect((e as Error).name).not.toBe('RuntimeError'); } }
      let x = ver;
      for (let t = 0; t < 40; t++) {
        const c = b.slice();
        for (let i = 0; i < 12; i++) { x = (x * 1103515245 + 12345) & 0x7fffffff; c[(x >> 8) % (t % 2 ? 0x700 : c.length)] = x >> 16; }
        try { readOldTaro(c); } catch (e) { expect((e as Error).name).not.toBe('RuntimeError'); }
      }
    }
  });
});

// ---- Lotus 1-2-3
const rec = (id: number, c: number[]) => [...u16(id), ...u16(c.length), ...c];
const EOF = rec(1, []);
const wk1 = (...r: number[][]) => new Uint8Array([...rec(0, u16(0x0406)), ...r.flat(), ...EOF]);
const c1 = (id: number, fmt: number, col: number, row: number, v: number[]) => rec(id, [fmt, ...u16(col), ...u16(row), ...v]);
const BOF3 = (ver: number) => rec(0, [...u16(ver), ...new Array(24).fill(0)]);
const c3 = (id: number, sheet: number, row: number, col: number, v: number[]) => rec(id, [...u16(row), sheet, col, ...v]);
/** 80 ビットの実数 (正の整数だけ) */
const f80 = (v: number) => { const e = Math.floor(Math.log2(v)), m = BigInt(v) << BigInt(63 - e); return [...Array.from({ length: 8 }, (_, i) => Number((m >> BigInt(i * 8)) & 255n)), ...u16(0x3FFF + e)]; };
async function table(b: Uint8Array, i = 0) {
  const { wb, cut } = readLotus(b), sh = await wb.sheets[i].load!();
  const at = (r: number, c: number) => { const x = sh.rows.get(r)?.cells.get(c); return x ? [x.v, wb.xfs[x.s].fmt, wb.xfs[x.s].align?.h ?? ''] : null; };
  return { wb, sh, at, cut };
}

describe('Lotus 1-2-3', () => {
  test('リリース 2 (wk1・wj2): 値・揃え・表示形式・列の幅', async () => {
    const b = wk1(rec(0x07, [0, 0, 0, 0, 0x71, 0, ...u16(10), ...new Array(23).fill(0)]), rec(0x08, [...u16(1), 20]), rec(0x64, [8, ...new Array(31).fill(0)]),
      c1(0x0f, 0xff, 0, 0, [0x27, ...NIPPON, 0]), c1(0x0f, 0xff, 1, 0, [0x5e, ...TEST, 0]), c1(0x0f, 0xff, 0, 1, [0x5c, 0x2d, 0]),
      c1(0x0d, 0xff, 1, 1, u16(-5 & 0xffff)), c1(0x0e, 0xc2, 0, 2, f64(1234.5)), c1(0x10, 0xf9, 1, 2, [...f64(33000), 0, 0]),
      c1(0x10, 0xb1, 0, 3, [...f64(NaN), 0, 0]), c1(0x10, 0xff, 1, 3, [...f64(NaN), 0, 0]), c1(0x33, 0xff, 1, 3, [...asc('ok'), 0]));
    const { wb, sh, at } = await table(b);
    expect(wb.sheets.map(s => s.name)).toEqual(['A']);
    expect(at(1, 1)).toEqual(['日本', 'General', 'left']);
    expect(at(1, 2)).toEqual(['テスト', 'General', 'center']);
    expect(at(2, 1)![0]).toBe('-'.repeat(10));
    expect(at(2, 2)).toEqual([-5, 'General', '']);
    expect(at(3, 1)).toEqual([1234.5, '#,##0.00', '']);
    expect(at(3, 2)).toEqual([33000, 'yy/mm/dd', '']);
    expect(at(4, 1)![0]).toBe('ERR');
    expect(at(4, 2)![0]).toBe('ok');
    expect(sh.cols.map(c => [c.min, c.width, c.hidden])).toEqual([[2, 20, false], [4, 10, true]]);
    expect(sh.defColW).toBe(10);
  });
  test('リリース 3 以降: 数の縮め方・シート・LMBCS・行の表示形式', async () => {
    const b = new Uint8Array([...BOF3(0x1002), ...rec(0x07, [0, 0, 0, 0, 1, 15]), ...rec(0x23, [...u16(14000), 1, 0, 0x10, ...NIPPON.slice(0, 2), 0x10, ...NIPPON.slice(2), 0]),
      ...c3(0x16, 0, 0, 0, [0x27, 0x10, 0x93, 0xFA, 0x10, 0x96, 0x7B, 0x14, 0x26, 0x03, 0]), ...c3(0x17, 0, 0, 1, f80(100000)), ...c3(0x18, 0, 1, 0, u16(-7 * 2 & 0xffff)), ...c3(0x18, 0, 1, 1, u16((25 << 4) | 5)),
      ...c3(0x25, 0, 2, 0, u32((12345 << 6) | 0x20 | 0x10 | 2)), ...c3(0x27, 0, 2, 1, f64(0.5)), ...c3(0x19, 0, 3, 0, [...new Array(8).fill(255), 0xff, 0x7f, 3]), ...c3(0x1a, 0, 3, 0, [0x22, ...asc('x'), 0]),
      ...c3(0x28, 1, 0, 0, [...f64(7), 3]), ...rec(0x13, [0, 0, ...u16(2), 0xff, 0, 0, 0, 0xb1, 0, 0, 2]), ...rec(0x13, [0, 2, ...u16(0), 0, 0, ...u16(2)]), ...EOF]);
    const { wb, at } = await table(b);
    expect(wb.sheets.map(s => s.name)).toEqual(['A', '日本']);
    expect(at(1, 1)![0]).toBe('日本☃'.replace('☃', '\u2603'));
    expect(at(1, 2)).toEqual([100000, '0.0%', 'right']);
    expect([at(2, 1)![0], at(2, 2)![0]]).toEqual([-7, 1.25]);
    expect(at(3, 1)![0]).toBeCloseTo(-123.45, 10);
    expect(at(3, 2)).toEqual([0.5, '0.0%', 'right']);
    expect(at(4, 1)).toEqual(['x', 'General', 'right']);
    expect((await table(b, 1)).at(1, 1)![0]).toBe(7);
  });
  test('97 以降の範囲の表示形式', async () => {
    const open = rec(0x0106, []), close = rec(0x0107, []), sel = (n: number) => rec(0x0800, u32(n));
    const b = new Uint8Array([...BOF3(0x1005), ...c3(0x27, 0, 4, 2, f64(1)), ...c3(0x27, 0, 5, 2, f64(1)), ...EOF, ...BOF3(0x8007).slice(0, 30),
      ...open, ...open, ...sel(1), ...open, ...sel(2), ...sel(1), ...open, ...sel(4), ...sel(1), ...rec(0x0801, [0xf9, 0, 0, 0]), ...close, ...close, ...close, ...close, ...EOF]);
    const { at } = await table(b);
    expect(at(5, 3)![1]).toBe('yy/mm/dd');
    expect(at(6, 3)![1]).toBe('General');
  });
  test('西洋の文字のファイルは Shift_JIS と取り違えない', async () => {
    const { at } = await table(wk1(c1(0x0f, 0xff, 0, 0, [0x27, ...asc('caf'), 0x82, 0]), c1(0x0e, 0xa0, 1, 0, f64(3))));
    expect(at(1, 1)![0]).toBe('café');
    expect(at(1, 2)![1]).toBe('"$"#,##0');
  });
  test('パスワード・知らない形・切れたファイル', () => {
    expect(() => readLotus(wk1(rec(0x4b, [1, 2])))).toThrow(/パスワード/);
    expect(() => readLotus(new Uint8Array([...BOF3(0x1003), ...rec(2, new Array(16).fill(1))]))).toThrow(/パスワード/);
    expect(isLotus(new Uint8Array([0, 0, 2, 0, 0x20, 0x51, 0, 0]))).toBe(false);
    const b = wk1(c1(0x0e, 0, 0, 0, f64(1)), c1(0x0f, 0, 0, 1, [0x27, ...NIPPON, 0]));
    for (let n = 8; n < b.length; n++) expect(readLotus(b.slice(0, n)).wb.sheets.length).toBe(1);
    expect(readLotus(b.slice(0, 30)).cut).toBe(true);
  });
});

test('形式の見分けと、表示しない形式の案内', () => {
  expect(FormatId.sniff(taro(3), 'jbw')).toEqual({ key: 'taro-old' });
  expect(FormatId.sniff(wk1(), 'wj2')).toEqual({ key: 'lotus' });
  expect(foreignFormatMessage('図面.JHD')).toMatch(/花子/);
  expect(foreignFormatMessage('表.jsd')).toMatch(/三四郎/);
  expect(foreignFormatMessage('a.atr')).toMatch(/\.jxw/);
});
