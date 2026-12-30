// 【追加 0.9827】Excel 97-2003・5.0/95 のブックの全体部 (書体・表示形式・書式・色・シートの一覧・共有文字列ほか) を読む所を
// rust/kernels/src/office/excel/book.rs にした src/office-core/excel/reader.ts の readXls が、0.9821 までの TypeScript (tests/unit/ref/xls-ts.ts に凍結) と
// 同じブック (と全シート) を返すかを比べる。乱数で組んだ全体部 (レコードの並び・CONTINUE の切れ目・2 バイトの文字の途中の切れ目・
// 短い・壊れたレコード・途中で切れたもの) と、見本 (QD_XLS_SAMPLES = Apache POI の test-data/spreadsheet など。リポジトリには入れない)
// とそれを壊したもの。回数は KERNELS_FUZZ (既定 1500)。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import type { Cfb } from '../../src/office-core/common/cfb';
import { readCfb } from '../../src/office-core/common/cfb';
import { readXls } from '../../src/office-core/excel/reader';
import * as Ref from './ref/xls-ts';

const N = Number(process.env.KERNELS_FUZZ || 1500);
let seed = 9827;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % n; };
const randBytes = (n: number) => { const b = new Uint8Array(n); for (let i = 0; i < n; i++) b[i] = rnd(256); return b; };
const cat = (...p: Uint8Array[]) => { const o = new Uint8Array(p.reduce((a, b) => a + b.length, 0)); let q = 0; for (const x of p) { o.set(x, q); q += x.length; } return o; };
const le16 = (v: number) => Uint8Array.of(v & 255, (v >> 8) & 255);
const le32 = (v: number) => Uint8Array.of(v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255);
const rec = (type: number, body: Uint8Array) => cat(le16(type), le16(body.length & 0xFFFF), body);
const randText = () => { let s = ''; const n = rnd(14); for (let i = 0; i < n; i++) { const k = rnd(10); s += String.fromCharCode(k < 5 ? 0x41 + rnd(26) : k < 8 ? 0x3042 + rnd(60) : k < 9 ? 0xD800 + rnd(0x800) : 0x80 + rnd(0x80)); } return s; };
const wide = (s: string) => new Uint8Array(new Uint16Array(Array.from(s, c => c.charCodeAt(0))).buffer);
const narrow = (s: string) => Uint8Array.from(s, c => c.charCodeAt(0) & 255);
/** XLUnicodeString (幅は文字で決める。乱数で 2 バイトにも) */
const xlStr = (s: string, short: boolean) => { const w = rnd(3) === 0 || /[^\x00-\xff]/.test(s); return cat(short ? Uint8Array.of(s.length & 255) : le16(s.length), Uint8Array.of(w ? 1 : 0), w ? wide(s) : narrow(s)); };
/** 中身を CONTINUE で分ける (分けた後ろの頭に、文字の幅の印を入れることも入れないことも) */
function split(type: number, body: Uint8Array): Uint8Array {
  if (body.length < 6 || rnd(3) === 0) return rec(type, body);
  const parts: Uint8Array[] = [];
  let p = 0, first = true;
  while (p < body.length) {
    const n = Math.max(1, rnd(Math.max(2, (body.length - p) >> (rnd(2) + 1))));
    const chunk = body.subarray(p, p + n);
    parts.push(first ? rec(type, chunk) : rec(0x003C, rnd(2) ? cat(Uint8Array.of(rnd(2)), chunk) : chunk));
    first = false;
    p += n;
  }
  return cat(...parts);
}

function globals(b5: boolean): Uint8Array[] {
  const out: Uint8Array[] = [];
  const n = 5 + rnd(30);
  for (let i = 0; i < n; i++) {
    switch (rnd(16)) {
      case 0: out.push(rec(0x0042, le16([1252, 932, 1200, 1251, 65001, 99][rnd(6)]))); break;
      case 1: out.push(rec(0x0022, rnd(5) ? le16(rnd(2)) : randBytes(rnd(3)))); break;
      case 2: out.push(rec(0x003D, rnd(5) ? cat(randBytes(10), le16(rnd(4))) : randBytes(rnd(12)))); break;
      case 3: case 4: {
        const name = b5 ? cat(Uint8Array.of(6), narrow('Ｆont1'.slice(0, 6))) : xlStr(randText(), true);
        out.push(rec(0x0031, rnd(8) ? cat(le16(rnd(500)), le16(rnd(16)), le16(rnd(80)), le16([400, 700, 699, 1000][rnd(4)]), le16(rnd(4)), Uint8Array.of([0, 1, 2, 0x21, 0x22][rnd(5)], 0, 0, 0), name) : randBytes(rnd(14)))); break;
      }
      case 5: out.push(split(0x041E, cat(le16(rnd(300)), b5 ? cat(Uint8Array.of(5), narrow('0.00%')) : xlStr(rnd(2) ? '#,##0.00' : randText(), false)))); break;
      case 6: case 7: out.push(rec(0x00E0, randBytes(rnd(6) ? (b5 ? 16 : 20) : rnd(24)))); break;
      case 8: { const m = rnd(60); out.push(rec(0x0092, cat(le16(rnd(6) ? m : rnd(70)), randBytes(m * 4 - (rnd(4) ? 0 : rnd(4)))))); break; }
      case 9: {
        const strs: Uint8Array[] = [];
        const k = rnd(30);
        for (let j = 0; j < k; j++) {
          const t = randText(), w = rnd(2) === 1 || /[^\x00-\xff]/.test(t), runs = rnd(4) === 0 ? 1 + rnd(3) : 0, ext = rnd(6) === 0 ? rnd(10) : 0;
          strs.push(cat(le16(t.length), Uint8Array.of((w ? 1 : 0) | (runs ? 8 : 0) | (ext ? 4 : 0)), runs ? le16(runs) : new Uint8Array(0), ext ? le32(ext) : new Uint8Array(0),
            w ? wide(t) : narrow(t), ...Array.from({ length: runs }, () => cat(le16(rnd(20)), le16(rnd(8)))), randBytes(ext)));
        }
        out.push(split(0x00FC, cat(le32(k + rnd(3)), le32(rnd(8) ? k : k + rnd(5)), ...strs)));
        break;
      }
      case 10: out.push(rec(0x003C, randBytes(rnd(10)))); break;
      case 11: out.push(rec(rnd(0x300), randBytes(rnd(20)))); break;
      case 12: out.push(rec([0x0031, 0x041E, 0x00FC, 0x0085, 0x0092][rnd(5)], randBytes(rnd(12)))); break;
      case 13: if (!rnd(20)) out.push(rec(0x002F, randBytes(6))); break;
      default: out.push(rec(0x00E0, randBytes(b5 ? 16 : 20)));
    }
  }
  return out;
}
function workbook(): Uint8Array {
  const b5 = rnd(4) === 0;
  const bof = rec(0x0809, cat(le16(rnd(30) ? (b5 ? 0x0500 : 0x0600) : rnd(0x800)), le16(5), randBytes(12)));
  const glob = cat(...(rnd(30) ? [bof] : [rec(rnd(0x900), randBytes(8))]), ...globals(b5));
  const sheet = cat(rec(0x0809, cat(le16(b5 ? 0x0500 : 0x0600), le16(0x10), randBytes(12))), rec(0x00FD, cat(le16(0), le16(0), le16(0), le32(rnd(12)))),
    rec(0x0204, cat(le16(1), le16(0), le16(0), b5 ? cat(le16(3), narrow('abc')) : xlStr(randText(), false))), rec(0x000A, new Uint8Array(0)));
  const bs = (pos: number, i: number) => rec(0x0085, rnd(10) ? cat(le32(pos), Uint8Array.of(rnd(5) ? 0 : rnd(4), rnd(6) ? 0 : rnd(3)), b5 ? cat(Uint8Array.of(2), narrow('S' + i)) : xlStr(rnd(2) ? 'S' + i : randText(), true)) : randBytes(rnd(7)));
  const nb = rnd(4);
  const head = (pos: number) => cat(glob, ...Array.from({ length: nb }, (_, i) => bs(pos, i)), rec(0x000A, new Uint8Array(0)));
  const p0 = head(0).length;
  let wb = cat(head(p0), sheet);
  const m = rnd(6);
  if (m === 0) wb = wb.slice(0, rnd(wb.length + 1));
  else if (m === 1) { wb = wb.slice(); for (let k = rnd(4) + 1; k > 0; k--) wb[rnd(wb.length)] = rnd(256); }
  return wb;
}

const fakeCfb = (wb: Uint8Array): Cfb => ({ has: n => n === 'Workbook', names: () => ['Workbook'], sub: () => [], at: () => null, stream: n => (n === 'Workbook' ? wb : null) });
const canon = (v: unknown): unknown => {
  if (typeof v === 'number') return Number.isNaN(v) ? 'NaN' : Object.is(v, -0) ? '-0' : v === Infinity ? 'Inf' : v === -Infinity ? '-Inf' : v;
  if (v instanceof Map) return [...v.entries()].map(([k, x]) => [canon(k), canon(x)]);
  if (Array.isArray(v)) return v.map(canon);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).filter(([, x]) => typeof x !== 'function').map(([k, x]) => [k, canon(x)]));
  return v;
};
async function observe(read: (c: Cfb) => any, cfb: Cfb): Promise<string> {
  try {
    const book = read(cfb);
    const sheets: unknown[] = [];
    for (const s of book.sheets) {
      if (!s.load) { sheets.push(null); continue; }
      try { sheets.push(canon(await s.load())); } catch (e) { sheets.push('例外: ' + String(e)); }
    }
    return JSON.stringify([canon(book), sheets]);
  } catch (e) { return '例外: ' + (e as Error).constructor.name + ' ' + String(e); }
}

describe('xls のブックの全体部を Rust で読む版が凍結した TypeScript と同じ', () => {
  test('乱数で組んだ全体部と壊したもの', async () => {
    let ok = 0;
    for (let i = 0; i < N; i++) {
      const wb = workbook();
      const got = await observe(readXls, fakeCfb(wb));
      if (!got.startsWith('例外')) ok++;
      expect(got, '乱数 ' + i).toBe(await observe(Ref.readXls, fakeCfb(wb)));
    }
    expect(ok).toBeGreaterThan(N / 4);
  });
  const dir = process.env.QD_XLS_SAMPLES;
  test.skipIf(!dir)('見本の .xls と壊したもの', async () => {
    const books: Uint8Array[] = [];
    for (const f of fs.readdirSync(dir!).filter(n => /\.xls$/i.test(n)).sort()) {
      const b = fs.readFileSync(path.join(dir!, f));
      let c; try { c = readCfb(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer); } catch { continue; }
      const wb = c.stream('Workbook') || c.stream('Book');
      if (!wb) continue;
      expect(await observe(readXls, fakeCfb(wb)), f).toBe(await observe(Ref.readXls, fakeCfb(wb)));
      books.push(wb);
    }
    expect(books.length).toBeGreaterThan(0);
    for (let i = 0; i < Math.min(N, 3000); i++) {
      const src = books[rnd(books.length)];
      // 全体部 (頭の 1/3 ほど) を壊す
      const w = src.slice(0, rnd(5) ? src.length : rnd(src.length + 1));
      const zone = Math.max(1, Math.min(w.length, rnd(3) ? 4096 : w.length));
      for (let k = 1 + rnd(6); k > 0 && w.length; k--) w[rnd(zone)] = rnd(256);
      expect(await observe(readXls, fakeCfb(w)), '壊した見本 ' + i).toBe(await observe(Ref.readXls, fakeCfb(w)));
    }
  }, 600000);
});
