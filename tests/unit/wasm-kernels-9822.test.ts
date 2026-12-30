// 【追加 0.9822】Excel 97-2003 (.xls) のシートのセルの値を読む所を rust/kernels/src/xls.rs にした src/office-core/xls.ts が、
// 0.9821 までの TypeScript の版 (tests/unit/ref/xls-ts.ts に凍結) と同じ結果を返すかを比べる。
// 作ったブック (BIFF8・BIFF5、共有文字列を CONTINUE で分ける、数・RK・MULRK・空・真偽・エラー・数式・文字・メモ・結合・行・列・
// 入れ子のグラフ) と、それを壊したもの (切る・バイトを変える・レコードの長さを変える) で、ブックと全シートの中身・例外の文を比べる。
// 回数は KERNELS_FUZZ (既定 1500)。見本 (QD_OSAMP のフォルダの .xls。リポジトリには入れない) があれば、それも比べる。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import type { Cfb } from '../../src/office-core/common/cfb';
import { readCfb } from '../../src/office-core/common/cfb';
import { readXls } from '../../src/office-core/excel/reader';
import * as Ref from './ref/xls-ts';

const N = Number(process.env.KERNELS_FUZZ || 1500);
let seed = 9822;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % n; };
const randBytes = (n: number) => { const b = new Uint8Array(n); for (let i = 0; i < n; i++) b[i] = rnd(256); return b; };
const cat = (...p: Uint8Array[]) => { const o = new Uint8Array(p.reduce((a, b) => a + b.length, 0)); let q = 0; for (const x of p) { o.set(x, q); q += x.length; } return o; };
const le16 = (v: number) => Uint8Array.of(v & 255, (v >> 8) & 255);
const le32 = (v: number) => Uint8Array.of(v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255);
const f64 = (v: number) => { const b = new Uint8Array(8); new DataView(b.buffer).setFloat64(0, v, true); return b; };
const rec = (type: number, body: Uint8Array) => cat(le16(type), le16(body.length & 0xFFFF), body);
const ascii = (s: string) => Uint8Array.from(s, c => c.charCodeAt(0) & 255);
const xlStr = (s: string, short: boolean, wide: boolean) => cat(short ? Uint8Array.of(s.length) : le16(s.length), Uint8Array.of(wide ? 1 : 0),
  wide ? new Uint8Array(new Uint16Array(Array.from(s, c => c.charCodeAt(0))).buffer) : ascii(s));
const randText = () => { let s = ''; const n = rnd(12); for (let i = 0; i < n; i++) s += String.fromCharCode(rnd(3) ? 0x41 + rnd(26) : 0x3042 + rnd(60)); return s; };
const rkOf = () => { const k = rnd(4); if (k === 0) return ((rnd(1 << 20) - (1 << 19)) << 2 | 2) >>> 0; if (k === 1) return ((rnd(1 << 20) << 2) | 3) >>> 0; return (rnd(0x100000000) & ~2) >>> 0; };
const numOf = () => [0, -0, 1.5, NaN, Infinity, -1e300, 5e-324, rnd(100000) / 7][rnd(8)];

// シート 1 枚のレコード
function sheetRecs(b5: boolean): Uint8Array[] {
  const rc = () => cat(le16(rnd(5) ? rnd(60) : rnd(65536)), le16(rnd(5) ? rnd(30) : rnd(300)), le16(rnd(20)));
  const out: Uint8Array[] = [rec(0x0809, cat(le16(b5 ? 0x0500 : 0x0600), le16(0x10), randBytes(12)))];
  const n = rnd(60);
  for (let i = 0; i < n; i++) {
    switch (rnd(22)) {
      case 0: out.push(rec(0x0203, cat(rc(), f64(numOf())))); break;
      case 1: out.push(rec(0x027E, cat(rc(), le32(rkOf())))); break;
      case 2: { const m = rnd(6); const parts = [le16(rnd(60)), le16(rnd(30))]; for (let k = 0; k < m; k++) parts.push(le16(rnd(20)), le32(rkOf())); parts.push(le16(rnd(40))); out.push(rec(0x00BD, cat(...parts))); break; }
      case 3: out.push(rec(0x0201, rc())); break;
      case 4: { const m = rnd(6); const parts = [le16(rnd(60)), le16(rnd(30))]; for (let k = 0; k < m; k++) parts.push(le16(rnd(20))); parts.push(le16(rnd(40))); out.push(rec(0x00BE, cat(...parts))); break; }
      case 5: out.push(rec(0x00FD, cat(rc(), le32(rnd(12))))); break;
      case 6: out.push(rec(0x0205, cat(rc(), Uint8Array.of(rnd(3) ? rnd(2) : [0, 7, 15, 23, 29, 36, 42, 43, 99][rnd(9)], rnd(2))))); break;
      case 7: { const k = rnd(5); const val = k < 4 ? Uint8Array.of(k, 0, rnd(50), 0, 0, 0, 0xFF, 0xFF) : f64(numOf());
        out.push(rec(rnd(5) ? 0x0006 : 0x0406, cat(rc(), val, randBytes(6))));
        if (k === 0 && rnd(3)) out.push(rec(0x0207, b5 ? cat(le16(3), ascii('abc')) : xlStr(randText(), false, rnd(2) === 1)));
        break; }
      case 8: out.push(rec(0x0204, cat(rc(), b5 ? cat(le16(4), ascii('wxyz')) : xlStr(randText(), false, rnd(2) === 1)))); break;
      case 9: out.push(rec(0x0208, cat(le16(rnd(60)), randBytes(14)))); break;
      case 10: out.push(rec(0x007D, randBytes(12))); break;
      case 11: out.push(rec(0x00E5, cat(le16(2), randBytes(16)))); break;
      case 12: out.push(rec(0x023E, randBytes(18))); break;
      case 13: out.push(rec(0x0041, randBytes(10))); break;
      case 14: { const id = rnd(4); out.push(rec(0x005D, cat(le16(0x15), le16(18), le16(0x19), le16(id), randBytes(14))));
        const t = randText(); out.push(rec(0x01B6, cat(randBytes(10), le16(t.length), randBytes(6))), rec(0x003C, cat(Uint8Array.of(0), ascii(t))), rec(0x003C, randBytes(16)));
        out.push(rec(0x001C, cat(le16(rnd(60)), le16(rnd(30)), le16(0), le16(id), b5 ? ascii('note') : xlStr('auth', false, false)))); break; }
      case 15: out.push(rec(0x0809, randBytes(16)), rec(0x0203, cat(rc(), f64(1))), rec(0x000A, new Uint8Array(0))); break;   // 入れ子のグラフ
      case 16: out.push(rec(0x003C, randBytes(rnd(20)))); break;
      case 17: out.push(rec(rnd(65536), randBytes(rnd(30)))); break;
      case 18: { const types = [0x0203, 0x027E, 0x00BD, 0x0201, 0x00BE, 0x00FD, 0x0205, 0x0006, 0x0204, 0x0208, 0x001C]; out.push(rec(types[rnd(types.length)], randBytes(rnd(16)))); break; }   // 短い・壊れたセル
      case 19: out.push(rec(0x0055, le16(rnd(20))), rec(0x0099, le16(rnd(5000))), rec(0x0225, randBytes(4))); break;
      case 20: out.push(rec(0x01B8, randBytes(40))); break;
      default: out.push(rec(0x0203, cat(rc(), f64(numOf()))));
    }
  }
  out.push(rec(0x000A, new Uint8Array(0)));
  return out;
}
function workbook(): Uint8Array {
  const b5 = rnd(5) === 0;
  const glob: Uint8Array[] = [rec(0x0809, cat(le16(b5 ? 0x0500 : 0x0600), le16(5), randBytes(12)))];
  if (b5) glob.push(rec(0x0042, le16([1252, 932, 1200][rnd(3)])));
  for (let i = 0; i < 3; i++) glob.push(rec(0x0031, cat(le16(200), le16(rnd(16)), le16(rnd(70)), le16(700), le16(rnd(3)), Uint8Array.of(rnd(3), 0, 0, 0), b5 ? cat(Uint8Array.of(5), ascii('Arial')) : xlStr('Arial', true, false))));
  glob.push(rec(0x00E0, randBytes(b5 ? 16 : 20)));
  if (!b5) {
    const strs: Uint8Array[] = [];
    for (let i = 0; i < 10; i++) { const t = randText(); const fr = rnd(3) === 0; strs.push(fr ? cat(le16(t.length), Uint8Array.of(8), le16(1), ascii(t), le16(1), le16(rnd(4))) : xlStr(t, false, false)); }
    const all = cat(le32(10), le32(10), ...strs);
    const cut = 8 + rnd(all.length - 8);   // CONTINUE で分ける (文字の途中なら頭に幅の印)
    glob.push(rec(0x00FC, all.subarray(0, cut)), rec(0x003C, cat(Uint8Array.of(0), all.subarray(cut))));
  }
  const sheets = [sheetRecs(b5), sheetRecs(b5)].map(r => cat(...r));
  const nameRec = (pos: number, i: number) => rec(0x0085, cat(le32(pos), Uint8Array.of(rnd(4) ? 0 : 1, rnd(6) ? 0 : 2), b5 ? cat(Uint8Array.of(2), ascii('S' + i)) : xlStr('S' + i, true, false)));
  const head = cat(...glob, nameRec(0, 0), nameRec(0, 1), rec(0x000A, new Uint8Array(0)));
  const p0 = head.length, p1 = p0 + sheets[0].length;
  const fixed = cat(...glob, nameRec(p0, 0), nameRec(p1, 1), rec(0x000A, new Uint8Array(0)));
  let wb = cat(fixed, ...sheets);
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
  } catch (e) { return '例外: ' + String(e); }
}

describe('xls のシートを Rust でなめた版が凍結した TypeScript と同じ', () => {
  test('作ったブックと壊したもの', async () => {
    let ok = 0;
    for (let i = 0; i < N; i++) {
      const wb = workbook();
      const got = await observe(readXls, fakeCfb(wb));
      if (got.includes("\"rows\":[[")) ok++;
      expect(got).toBe(await observe(Ref.readXls, fakeCfb(wb)));
    }
    expect(ok).toBeGreaterThan(N / 3);   // セルのあるシートを読めたブックが 3 分の 1 より多い
  });
  const dir = process.env.QD_OSAMP || '/tmp/osamp';
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => /\.xls$/i.test(f)) : [];
  test.skipIf(!files.length)('見本の .xls (6 割で切ったものも)', async () => {
    for (const f of files) {
      const b = fs.readFileSync(path.join(dir, f));
      const ab = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
      const wb = readCfb(ab).stream('Workbook')!;
      for (const w of [wb, wb.subarray(0, Math.floor(wb.length * 0.6))]) {
        const a = await observe(readXls, fakeCfb(w)), r = await observe(Ref.readXls, fakeCfb(w));
        expect(a.length > 100 || a.startsWith('例外')).toBe(true);
        expect(a).toBe(r);
      }
    }
  });
});
