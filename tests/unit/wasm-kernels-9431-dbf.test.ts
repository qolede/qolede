// @vitest-environment happy-dom
// 【追加 0.9431】dBASE の表 (.dbf) の読み取りを rust/kernels (dbf.rs) に移したもの (head・textBytes・values・toCsv とメモのファイル) が、
// 0.9430 までの TypeScript (tests/unit/ref/dbf-ts.ts に凍結) と同じ結果を返すかを比べる。
// 回数は KERNELS_FUZZ (既定 1500)、種は KERNELS_SEED。KERNELS_DBF=フォルダー (; 区切り) で実物の .dbf も比べる (見本はリポジトリに入れない)。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { Dbf, ShpEncoding } from '../../src/app/formats/geo/shapefile-view';
import type { DbfHead, DbfMemo } from '../../src/app/formats/geo/shapefile-view';
import * as Ref from './ref/dbf-ts';

const N = Number(process.env.KERNELS_FUZZ || 1500);
let seed = Number(process.env.KERNELS_SEED || 9432) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };
const pick = <T>(a: T[]): T => a[rnd(a.length)];

const TYPES = ['C', 'C', 'C', 'V', 'N', 'N', 'F', 'D', 'D', 'L', 'I', 'O', 'T', 'Y', 'B', 'M', 'G', 'P', '0', 'Q', 'X', 'c', 'n', 'd', 'l', '\xB5', '\xFF', '@', '+'];
const VERSIONS = [0x03, 0x03, 0x30, 0x31, 0x32, 0x83, 0x8B, 0xF5, 0x04];
const ENCS = ['utf-8', 'shift_jis', 'euc-jp', 'windows-1252', 'utf-16le', 'iso-2022-jp', 'gbk'];
/** 値のバイト (型に合わせたり、でたらめにしたり) */
function cell(type: string, len: number): number[] {
  const out: number[] = [];
  // メモの番号 (メモのファイルの中を指すように)
  if ('MGPBmgpb'.includes(type) && rnd(2)) {
    if (len === 4) return [rnd(10), rnd(8) === 0 ? rnd(256) : 0, 0, rnd(16) === 0 ? 0x80 : 0];
    const t = pick([String(rnd(12)), String(rnd(12)).padStart(len, '0'), '99999999999999999999999999999999999', '0', ' ' + rnd(9) + ' ', '1\x002', '\xA0' + rnd(9)]);
    const b = Array.from(t, c => c.charCodeAt(0) & 255).slice(0, len);
    while (b.length < len) b.unshift(0x20);
    return b;
  }
  const kind = rnd(10);
  for (let i = 0; i < len; i++) {
    if (kind === 0) out.push(rnd(256));
    else if (kind === 1) out.push(pick([0, 0x20, 0x20, 0x2A, 0x30, 0x31, 0x39, 0x2D, 0x2E, 0x09, 0xA0, 0x0D]));
    else if (kind === 2 && i + 1 < len) { out.push(pick([0x82, 0x88, 0xE3, 0x93, 0xA4]), pick([0xA0, 0x9F, 0x81, 0xA2, 0x40])); i++; }
    else if (kind === 3) out.push(pick([0x1B, 0x24, 0x42, 0x41, 0x20]));
    else if (type === 'D' && len === 8) out.push(kind === 4 ? 0x30 : 0x30 + rnd(10));
    else if (type === 'L') out.push(pick([0x54, 0x74, 0x59, 0x46, 0x6E, 0x3F, 0x20, 0x00]));
    else out.push(pick([0x41, 0x61, 0x20, 0x31, 0x2E, 0x00, 0x7E, 0x2D]));
  }
  if (rnd(3) === 0) for (let i = len - 1 - rnd(len + 1); i >= 0 && i < len; i++) out[i] = pick([0x20, 0x00]);   // 後ろの空白・NUL
  return out;
}
function dbfSample(): Uint8Array {
  const version = pick(VERSIONS);
  const nf = 1 + rnd(8);
  const fields = Array.from({ length: nf }, () => {
    const type = pick(TYPES);
    const len = rnd(4) === 0 ? pick([4, 8, 8, 1, 10]) : rnd(14);
    return { type, len, dec: rnd(5) === 0 ? rnd(4) : 0, flags: rnd(3) === 0 ? rnd(8) : 0 };
  });
  const headerLen = 32 + 32 * nf + 1;
  const sumLen = fields.reduce((n, f) => n + f.len, 0);
  const recordLen = rnd(6) === 0 ? 1 + rnd(40) : 1 + sumLen;
  const rows = rnd(7);
  const out: number[] = [version, rnd(130), 1 + rnd(12), 1 + rnd(28), rows, 0, 0, 0, headerLen & 255, headerLen >> 8, recordLen & 255, recordLen >> 8];
  while (out.length < 32) out.push(0);
  out[29] = pick([0, 0x13, 0x7B, 0x03, 0x57, 0x4D]);
  fields.forEach((f, i) => {
    const name = Array.from('F' + i + (rnd(4) === 0 ? 'ＡＢ' : ''), c => c.charCodeAt(0) & 255).slice(0, 11);
    const d = new Array(32).fill(0);
    name.forEach((c, k) => { d[k] = c; });
    d[11] = f.type.charCodeAt(0); d[16] = f.len; d[17] = f.dec; d[18] = f.flags;
    out.push(...d);
  });
  out.push(0x0D);
  for (let r = 0; r < rows; r++) {
    out.push(pick([0x20, 0x20, 0x2A, 0x00]));
    for (const f of fields) out.push(...cell(f.type, f.len));
    for (let k = 1 + sumLen; k < recordLen; k++) out.push(rnd(256));
  }
  let u8 = Uint8Array.from(out);
  const r = rnd(12);
  if (r === 0) u8 = u8.slice(0, rnd(u8.length + 1));
  else if (r <= 2) for (let k = rnd(5); k >= 0; k--) u8[rnd(u8.length)] = rnd(256);
  return u8;
}
/** 乱数のメモのファイル (.fpt か .dbt)。読み方は version (表の版) で変わる */
function memoOf(version: number): { a: DbfMemo; b: Ref.DbfMemo } | null {
  if (rnd(3) === 0) return null;
  const kind = rnd(2) ? 'fpt' : 'dbt';
  const bs = pick([0, 8, 16, 64, 512, 4096]), step = bs || 512;
  const u8 = new Uint8Array(step * (1 + rnd(12)) + rnd(40));
  for (let i = 0; i < u8.length; i++) u8[i] = rnd(4) ? pick([0x41, 0x61, 0x82, 0xA0, 0x20, 0x00, 0x1A, 0x1F, 0xE3, 0x81]) : rnd(256);
  const dv = new DataView(u8.buffer);
  for (let at = step; at + 8 <= u8.length; at += step) {
    if (kind === 'fpt') dv.setUint32(at + 4, rnd(5) === 0 ? rnd(0xFFFFFFFF) : rnd(2) ? rnd(step * 3) : rnd(step + 8), false);
    else if (rnd(2)) { dv.setUint32(at, 0x0008FFFF, true); dv.setUint32(at + 4, rnd(5) === 0 ? rnd(0xFFFFFFFF) : rnd(step + 16), true); }
  }
  if (kind === 'fpt' && u8.length >= 8) dv.setUint16(6, bs, false);
  if (kind === 'dbt' && u8.length >= 22) dv.setUint16(20, bs, true);
  const m = rnd(8) === 0 ? u8.slice(0, rnd(30)) : u8;
  return { a: Dbf.memoReader(m, kind, version), b: Ref.Dbf.memoReader(m, kind, version) };
}

/** 部品の版 (a) と前の TypeScript の版 (b) で f を呼び、結果と例外を並べる */
function both<T>(f: (kernel: boolean) => T) {
  const run = (kernel: boolean) => {
    let r: T | null = null, err = '';
    try { r = f(kernel); } catch (e) { err = (e as Error).name + ': ' + (e as Error).message; }
    return { r, err };
  };
  return { a: run(true), b: run(false) };
}
function compareDbf(u8: Uint8Array, enc: string, memo: { a: DbfMemo; b: Ref.DbfMemo } | null) {
  const h = both(kernel => kernel ? Dbf.head(u8) : Ref.Dbf.head(u8));
  expect(h.a.err).toBe(h.b.err);
  expect(h.a.r).toEqual(h.b.r);
  const c = both(kernel => kernel ? Dbf.toCsv(u8, enc, memo?.a) : Ref.Dbf.toCsv(u8, enc, memo?.b));
  expect(c.a.err).toBe(c.b.err);
  if (c.a.r && c.b.r) {
    // 大きな表の食い違いを丸ごと並べると遅いので、最初に違う所の前後だけを出す
    const x = c.a.r.csv, y = c.b.r.csv;
    let i = 0;
    while (i < x.length && x[i] === y[i]) i++;
    expect(i === x.length && x.length === y.length ? '' : JSON.stringify(x.slice(Math.max(0, i - 40), i + 40)) + ' / ' + JSON.stringify(y.slice(Math.max(0, i - 40), i + 40))).toBe('');
    expect({ ...c.a.r, csv: '' }).toEqual({ ...c.b.r, csv: '' });
  } else expect(c.a.r).toEqual(c.b.r);
  if (h.a.r && h.b.r) {
    const ha = h.a.r as DbfHead, hb = h.b.r as Ref.DbfHead;
    const rows = u8.subarray(Math.min(u8.length, ha.headerLen));
    const t = both(kernel => kernel ? Dbf.textBytes(ha, rows) : Ref.Dbf.textBytes(hb, rows));
    expect(t.a.r).toEqual(t.b.r);
    expect(t.a.r === rows).toBe(t.b.r === rows);
    const dec = new TextDecoder(enc);
    for (let i = 0; i < Math.min(ha.records, 8); i++) {
      const at = ha.headerLen + i * ha.recordLen;
      const rec = u8.subarray(Math.min(u8.length, at), Math.min(u8.length, at + ha.recordLen - (rnd(5) === 0 ? rnd(4) : 0)));   // 1 行ずつ (たまに短い)
      const v = both(kernel => kernel ? Dbf.values(ha, rec, dec, memo?.a) : Ref.Dbf.values(hb, rec, dec, memo?.b));
      expect(v.a.r).toEqual(v.b.r);
    }
  }
}

describe('dBASE の部品 (0.9431)', () => {
  test('VFP の日時・通貨・実数の書き方が前と同じ', () => {
    // 1 項目ずつの表を作って比べる (日時はユリウス日とミリ秒、通貨は 8 バイトの整数、実数は 8 バイト)
    const one = (type: string, b: Uint8Array) => {
      const headerLen = 32 + 32 + 1, recordLen = 1 + b.length;
      const u8 = new Uint8Array(headerLen + recordLen);
      u8[0] = 0x30; u8[4] = 1; u8[8] = headerLen; u8[10] = recordLen;
      u8[32] = 0x41; u8[43] = type.charCodeAt(0); u8[48] = b.length; u8[headerLen - 1] = 0x0D;
      u8.set(b, headerLen + 1);
      expect(Dbf.toCsv(u8, 'utf-8').csv).toBe(Ref.Dbf.toCsv(u8, 'utf-8').csv);
    };
    const f8 = (v: number) => new Uint8Array(Float64Array.of(v).buffer);
    const nums = [0, -0, 1, -1, 0.1, 1 / 3, 1e21, 1e-7, 1.5e-7, 123456789012345680000, 9.007199254740993e15, 5e-324, 1.7976931348623157e308, NaN, Infinity, -Infinity, 1e20, 0.000001, 2 ** 70, -1.25e-10];
    for (const v of nums) { one('O', f8(v)); one('B', f8(v)); }
    for (let i = 0; i < 20000; i++) {
      const b = new Uint8Array(8);
      for (let k = 0; k < 8; k++) b[k] = rnd(256);
      one('O', b); one('Y', b); one('T', b);
      const dv = new DataView(b.buffer);
      dv.setUint32(0, rnd(2) ? 2440588 + rnd(200000) - 100000 : rnd(6000000), true);
      dv.setUint32(4, pick([0, rnd(86400000), rnd(0xFFFFFFFF)]), true);
      one('T', b);
      one('O', f8((rnd(2000001) - 1000000) / pick([1, 7, 1000, 3e10, 1e-20])));
    }
  });
  test('乱数の .dbf で TypeScript の版と同じ', () => {
    for (let i = 0; i < N; i++) { const u8 = dbfSample(); compareDbf(u8, pick(ENCS), memoOf(u8.length ? u8[0] : 0)); }
  });
  test('大きな表 (区切って部品を呼ぶ所)', () => {
    // 項目 3 つ × 30 万行
    const nf = 3, rows = 300000, recordLen = 1 + 10 + 8 + 4, headerLen = 32 + 32 * nf + 1;
    const u8 = new Uint8Array(headerLen + rows * recordLen);
    const dv = new DataView(u8.buffer);
    u8[0] = 3; dv.setUint32(4, rows, true); dv.setUint16(8, headerLen, true); dv.setUint16(10, recordLen, true);
    [['NAME', 'C', 10], ['DAY', 'D', 8], ['NO', 'I', 4]].forEach(([n, t, l], i) => {
      const p = 32 + 32 * i;
      Array.from(n as string).forEach((c, k) => { u8[p + k] = c.charCodeAt(0); });
      u8[p + 11] = (t as string).charCodeAt(0); u8[p + 16] = l as number;
    });
    u8[headerLen - 1] = 0x0D;
    for (let r = 0; r < rows; r++) {
      const at = headerLen + r * recordLen;
      u8[at] = r % 97 === 0 ? 0x2A : 0x20;
      const s = 'ab' + r;
      for (let k = 0; k < 10; k++) u8[at + 1 + k] = k < s.length ? s.charCodeAt(k) : 0x20;
      const d = '2026' + String(1 + r % 12).padStart(2, '0') + '18';
      for (let k = 0; k < 8; k++) u8[at + 11 + k] = d.charCodeAt(k);
      dv.setInt32(at + 19, r * 7 - 5000, true);
    }
    compareDbf(u8, 'shift_jis', null);
  });
  const dirs = (process.env.KERNELS_DBF || '').split(';').filter(Boolean);
  test.skipIf(!dirs.length)('実物の .dbf (KERNELS_DBF)', () => {
    const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : /\.dbf$/i.test(e.name) ? [path.join(d, e.name)] : []);
    for (const f of dirs.flatMap(walk)) {
      const u8 = new Uint8Array(fs.readFileSync(f));
      const h = Dbf.head(u8);
      const enc = ShpEncoding.resolve(null, h.ldid, Dbf.textBytes(h, u8.subarray(h.headerLen))).enc;
      for (const e of [enc, 'utf-8', 'shift_jis']) compareDbf(u8, e, null);
    }
  });
});
