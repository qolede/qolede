// @vitest-environment happy-dom
// 【追加 0.1711】.dbf の Visual FoxPro の型 (T 日時・Y 通貨・B 実数)・隠しの項目 (_NullFlags)・メモのファイル (.fpt・.dbt)。
// 決まりは dbfread (MIT) の field_parser.py・memo.py と同じ。見本は決まりどおりにこの場で作る。
import { describe, expect, test } from 'vitest';
import { Dbf } from '../../src/app/formats/geo/shapefile-view';

type F = { name: string; type: string; len: number; dec?: number; flags?: number };
/** 決まりどおりの .dbf を作る (cells は項目ごとの生のバイト) */
function makeTable(version: number, fields: F[], rows: Uint8Array[][], backlink = 0): Uint8Array {
  const headerLen = 32 + 32 * fields.length + 1 + backlink;
  const recordLen = 1 + fields.reduce((s, f) => s + f.len, 0);
  const out = new Uint8Array(headerLen + recordLen * rows.length + 1);
  const dv = new DataView(out.buffer);
  out[0] = version; out[1] = 124; out[2] = 1; out[3] = 2;
  dv.setUint32(4, rows.length, true); dv.setUint16(8, headerLen, true); dv.setUint16(10, recordLen, true);
  out[29] = 0x13;   // 932
  let off = 1;
  fields.forEach((f, i) => {
    const p = 32 + 32 * i;
    out.set(new TextEncoder().encode(f.name).subarray(0, 10), p);
    out[p + 11] = f.type.charCodeAt(0);
    dv.setUint32(p + 12, off, true);
    out[p + 16] = f.len; out[p + 17] = f.dec || 0; out[p + 18] = f.flags || 0;
    off += f.len;
  });
  out[32 + 32 * fields.length] = 0x0D;
  rows.forEach((r, i) => {
    let p = headerLen + i * recordLen;
    out[p++] = 0x20;
    fields.forEach((f, j) => { const c = new Uint8Array(f.len); c.set(r[j].subarray(0, f.len)); out.set(c, p); p += f.len; });
  });
  out[out.length - 1] = 0x1A;
  return out;
}
const le = (n: number, bytes: number, fn: (dv: DataView) => void) => { const u = new Uint8Array(bytes); fn(new DataView(u.buffer)); void n; return u; };
const txt = (s: string, len: number) => { const u = new Uint8Array(len).fill(0x20); u.set(new TextEncoder().encode(s).subarray(0, len)); return u; };
/** ユリウス日 (VFP の T の前半) */
const julian = (y: number, m: number, d: number) => Math.round(Date.UTC(y, m - 1, d) / 86400000) + 2440588;

/** VFP の .fpt: 見出し 512 バイト (区画の大きさ 64)、区画ごとに 種類・長さ (大きい方が先) */
function makeFpt(memos: Uint8Array[]): { bytes: Uint8Array; index: number[] } {
  const bs = 64, parts: Uint8Array[] = [];
  const head = new Uint8Array(512), hv = new DataView(head.buffer);
  hv.setUint16(6, bs, false);
  parts.push(head);
  let block = 512 / bs;
  const index: number[] = [];
  for (const m of memos) {
    index.push(block);
    const n = Math.ceil((8 + m.length) / bs) * bs;
    const b = new Uint8Array(n), dv = new DataView(b.buffer);
    dv.setUint32(0, 1, false); dv.setUint32(4, m.length, false); b.set(m, 8);
    parts.push(b); block += n / bs;
  }
  hv.setUint32(0, block, false);
  const all = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let p = 0; for (const x of parts) { all.set(x, p); p += x.length; }
  return { bytes: all, index };
}

describe('Visual FoxPro の型と隠しの項目', () => {
  const sj = new TextDecoder('shift_jis');
  const fpt = makeFpt([new TextEncoder().encode('長いメモの文章です。'.repeat(20)), new Uint8Array([0x89, 0x50, 0x4E, 0x47])]);
  const fields: F[] = [
    { name: 'NAME', type: 'C', len: 6 }, { name: 'WHEN', type: 'T', len: 8 }, { name: 'PRICE', type: 'Y', len: 8, dec: 4 },
    { name: 'RATIO', type: 'B', len: 8, dec: 2 }, { name: 'NOTE', type: 'M', len: 4 }, { name: 'PIC', type: 'G', len: 4 },
    { name: '_NullFlags', type: '0', len: 1, flags: 0x05 }
  ];
  const row = (name: string, day: number, ms: number, cur: bigint, ratio: number, memo: number, pic: number) => [
    txt(name, 6), le(0, 8, d => { d.setUint32(0, day, true); d.setUint32(4, ms, true); }), le(0, 8, d => d.setBigInt64(0, cur, true)),
    le(0, 8, d => d.setFloat64(0, ratio, true)), le(0, 4, d => d.setUint32(0, memo, true)), le(0, 4, d => d.setUint32(0, pic, true)), new Uint8Array([2])
  ];
  const t = makeTable(0x30, fields, [
    row('A1', julian(2024, 3, 5), ((13 * 60 + 45) * 60 + 10) * 1000, 12345678n, 0.125, fpt.index[0], fpt.index[1]),
    row('B', 0, 0, -25000n, -1e10, 0, 0),
    row('C', julian(1999, 12, 31), 0, 3n, 0, 0, 0)
  ], 263);   // VFP は見出しの後ろに 263 バイトの逆参照がある

  test('見出し: VFP と分かり、隠しの項目は列に出さない (行の中の場所は取る)', () => {
    const h = Dbf.head(t);
    expect(h.vfp).toBe(true);
    expect(h.hidden).toBe(1);
    expect(h.memo).toBe(true);
    expect(h.fields.map(f => f.type)).toEqual(['C', 'T', 'Y', 'B', 'M', 'G']);
  });
  test('メモのファイルがあれば中身を出す。日時・通貨・実数を読む', () => {
    const h = Dbf.head(t); Dbf.decodeNames(h, sj);
    const memo = Dbf.memoReader(fpt.bytes, 'fpt', h.version);
    const at = (i: number) => t.subarray(h.headerLen + i * h.recordLen, h.headerLen + (i + 1) * h.recordLen);
    expect(Dbf.values(h, at(0), new TextDecoder('utf-8'), memo).vals).toEqual(['A1', '2024-03-05 13:45:10', '1234.5678', '0.125', '長いメモの文章です。'.repeat(20), '(OLE の物 4 バイト)']);
    expect(Dbf.values(h, at(1), sj, memo).vals).toEqual(['B', '', '-2.5', '-10000000000', '', '']);
    expect(Dbf.values(h, at(2), sj, memo).vals).toEqual(['C', '1999-12-31', '0.0003', '0', '', '']);
  });
  test('メモのファイルが無ければ番号 (4 バイトの整数) を出す', () => {
    const h = Dbf.head(t);
    const v = Dbf.values(h, t.subarray(h.headerLen, h.headerLen + h.recordLen), sj).vals;
    expect(v[4]).toBe('(メモ ' + fpt.index[0] + ')');
  });
  test('【追加 0.17581】1 つの項目だけを読んでも、行ごとに読んだ値と同じ', () => {
    const h = Dbf.head(t); Dbf.decodeNames(h, sj);
    const rows = t.subarray(h.headerLen, h.headerLen + 3 * h.recordLen);
    const all = [0, 1, 2].map(i => Dbf.values(h, rows.subarray(i * h.recordLen, (i + 1) * h.recordLen), sj).vals);
    h.fields.forEach((_, f) => expect(Dbf.column(h, rows, f, sj)).toEqual(all.map(v => v[f]!.trim())));
  });
  test('CSV にしても列の数がそろう (隠しの項目を除く)', () => {
    const r = Dbf.toCsv(t, 'utf-8', Dbf.memoReader(fpt.bytes, 'fpt', 0x30));
    const lines = r.csv.trim().split('\r\n');
    expect(lines[0]).toBe('NAME,WHEN,PRICE,RATIO,NOTE,PIC');
    expect(r.rows).toBe(3);
  });
});

describe('dBASE の .dbt', () => {
  test('dBASE III (0x83): 512 バイトの区画で 0x1A まで', () => {
    const dbt = new Uint8Array(512 * 3);
    dbt.set(new TextEncoder().encode('first memo\x1a\x1a'), 512);
    dbt.set(new TextEncoder().encode('second\x1a'), 1024);
    const t = makeTable(0x83, [{ name: 'NOTE', type: 'M', len: 10 }], [[txt('         1', 10)], [txt('         2', 10)], [txt('          ', 10)]]);
    const h = Dbf.head(t);
    expect(h.vfp).toBe(false);
    const m = Dbf.memoReader(dbt, 'dbt', h.version);
    expect(Dbf.toCsv(t, 'utf-8', m).csv).toBe('NOTE\r\nfirst memo\r\nsecond\r\n\r\n');
  });
  test('dBASE IV (0x8B): 区画の先頭 FF FF 08 00 と長さ (見出しを含む)', () => {
    const dbt = new Uint8Array(512 * 2), dv = new DataView(dbt.buffer);
    dv.setUint16(20, 512, true);
    dv.setUint32(512, 0x0008FFFF, true); dv.setUint32(516, 8 + 5, true);
    dbt.set(new TextEncoder().encode('hello'), 520);
    const t = makeTable(0x8B, [{ name: 'NOTE', type: 'M', len: 10 }], [[txt('         1', 10)]]);
    expect(Dbf.toCsv(t, 'utf-8', Dbf.memoReader(dbt, 'dbt', 0x8B)).csv).toBe('NOTE\r\nhello\r\n');
  });
  test('dBASE の B はメモの番号 (VFP の実数ではない)', () => {
    const t = makeTable(0x83, [{ name: 'BIN', type: 'B', len: 10 }], [[txt('         7', 10)]]);
    const h = Dbf.head(t);
    expect(Dbf.values(h, t.subarray(h.headerLen, h.headerLen + h.recordLen), new TextDecoder()).vals).toEqual(['(メモ 7)']);
  });
});
