// 【追加 0.11411】DWG R2007 のファイルの頭・システムのページ・データの区画の読みを rust/kernels の dwg_r2007.rs に移した答え合わせ。
//   凍結した前の TypeScript (tests/unit/ref/dwg-2007-pages-ts.ts) と乱数のファイル・大きさ・位置 (負・小数・NaN・大きすぎる値・
//   ファイルの外・同じページ・表に無いページ・符号なしの区画) で、中身 (システムのページは塊の残りも) と投げる誤りが同じか比べる。
//   KERNELS_FUZZ で回数、KERNELS_SEED で種
import { describe, expect, test } from 'vitest';
import { Dwg2007Parser } from '../../src/cad-engine/dwg/r2007';
import { kernelsF64, openKernels, withKernels } from '../../src/common/wasm/kernels';
import { fileHeadTs, readDataSectionTs, readSystemPageTs } from './ref/dwg-2007-pages-ts';

const N = Number(process.env.KERNELS_FUZZ || 1500);
let seed = Number(process.env.KERNELS_SEED || 11411) >>> 0;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed >>> 8; };
const pick = <T,>(a: readonly T[]): T => a[rnd() % a.length];
const show = (f: () => Uint8Array) => {
  try { const v = f(); return [v.length, [...v].join(','), [...new Uint8Array(v.buffer, v.byteOffset)].join(',')].join('|'); } catch (e) { return (e as Error).constructor.name + ':' + (e as Error).message; }
};
/** dst[i * size + j] = src[i + j * blocks] の逆 (RS の並べ替えで d が出てくるように置く) */
function rsPut(u: Uint8Array, at: number, d: Uint8Array, blocks: number, size: number) {
  if (!(blocks > 0 && blocks <= 64)) return;   // 大きすぎる記録はファイルに置かない (読む側が断る)
  for (let i = 0; i < blocks; i++) for (let j = 0; j < size; j++) { const p = at + i + j * blocks; if (p < u.length && i * size + j < d.length) u[p] = d[i * size + j]; }
}
/** R2007 の LZ77 で「そのまま写す」だけの流れ (展開すると data になる) か、でたらめ */
function comp(data: Uint8Array) {
  if (rnd() % 3 === 0) return Uint8Array.from({ length: 1 + rnd() % 60 }, () => rnd() & 255);
  const n = Math.min(data.length, 0x0F + 3);
  return Uint8Array.from([0x20 | 0, n - 3, ...data.subarray(0, n), 0x11]);
}
// 部品は 1 つを使い回す (図面ごとに起こすと、乱数の回数だけ WebAssembly のメモリーを取って遅くなる)
const K = openKernels();
function parser(u: Uint8Array) {
  const p = new Dwg2007Parser(u.slice().buffer), ptr = K.alloc8(Math.max(8, u.length)) >>> 0;
  new Uint8Array(K.memory.buffer, ptr, u.length).set(u);
  p.r7 = { k: K, ptr, len: u.length };
  return { p, done: () => K.free8(ptr, Math.max(8, u.length)) };
}
function file(len: number) { const u = new Uint8Array(len); for (let i = 0; i < len; i++) u[i] = rnd() % 4 ? 0 : rnd() & 255; return u; }
const NUM = (big: number) => rnd() % 8 === 0 ? pick([-1, -8, 0, 0.5, 7.9, NaN, Infinity, 2 ** 31, 2 ** 32 + 5, 2 ** 40, 1e300, -(2 ** 33)]) : rnd() % big;

describe('DWG R2007 の入れ物 (0.11411)', () => {
  test('ファイルの頭', () => {
    for (let i = 0; i < N; i++) {
      const u = file(pick([0, 0x80, 0x100, 0x300, 0x457, 0x458, 0x480, 0x800]));
      const rs = new Uint8Array(717);
      for (let k = 32; k < 304; k++) rs[k] = rnd() % 3 ? 0 : rnd() & 255;
      const c = comp(rs.subarray(32, 304));
      const cl = pick([0, -1, c.length, c.length, 5, 1000, 0x7fffffff, -0x80000000]);
      new DataView(rs.buffer).setInt32(24, cl, true);
      if (cl > 0 && rnd() % 2) rs.set(c.subarray(0, Math.min(c.length, 717 - 32)), 32);
      rsPut(u, 0x80, rs, 3, 239);
      const a = (() => { try { const fh = fileHeadTs(u); return [...withKernels((k, put) => { const d = put(fh); k.dwg_r2007_fh(d.ptr, d.len); const F = kernelsF64(k).slice(); k.f64_free(); return F; })].join(','); } catch (e) { return (e as Error).constructor.name + ':' + (e as Error).message; } })();
      const P = parser(u), b = (() => { try { const R = P.p.r7k(); const st = R.k.dwg_r2007_head(R.ptr, R.len, 256 * 1048576); if (st) throw Dwg2007Parser.r7Error(st); const F = kernelsF64(R.k).slice(); R.k.f64_free(); return [...F].join(','); } catch (e) { return (e as Error).constructor.name + ':' + (e as Error).message; } })();
      P.done();
      expect(b, String(i)).toBe(a);
    }
  });
  test('システムのページ', () => {
    let ok = 0;
    for (let i = 0; i < N; i++) {
      const u = file(pick([0x480, 0x600, 0x1000, 0x2000]));
      const off = rnd() % 6 === 0 ? NUM(0x3000) : 0x480 + rnd() % (u.length - 0x480 + 64);
      const data = Uint8Array.from({ length: 10 + rnd() % 300 }, () => rnd() & 255), cd = comp(data);
      const zip = rnd() % 2 === 0;
      const c = rnd() % 6 === 0 ? NUM(5000) : zip ? cd.length : data.length, uu = rnd() % 6 === 0 ? NUM(5000) : data.length, rep = rnd() % 6 === 0 ? NUM(4) : 1 + rnd() % 2;
      const pe = new Uint8Array(4096); pe.set(zip ? cd : data);
      if (off >= 0x480 && off < u.length && Number.isInteger(off)) rsPut(u, off, pe, Math.max(1, Math.floor(((((c + 7) & ~7) * rep) + 238) / 239)), 239);
      const a = show(() => readSystemPageTs(u, c, uu, rep, off));
      const P = parser(u), b = show(() => P.p.readSystemPage(c, uu, rep, off));
      P.done();
      expect(b, String(i)).toBe(a);
      if (!a.includes(':')) ok++;
    }
    expect(ok).toBeGreaterThan(N / 4);
  });
  test('データの区画', () => {
    let ok = 0, built = 0;
    for (let i = 0; i < N; i++) {
      const u = file(pick([0x480, 0x1000, 0x2000, 0x4000]));
      const map = new Map<number, { off: number; s: number }>();
      const nP = rnd() % 6;
      for (let k = 0; k < nP; k++) map.set(rnd() % 8 === 0 ? pick([NaN, -0, 0.5]) : 1 + rnd() % 8, { off: rnd() % 8 === 0 ? NUM(0x5000) : 0x480 + rnd() % (u.length - 0x480 + 32), s: 0 });
      const pages: { pId: number; cSize: number; uSize: number; start?: number }[] = [];
      const raw = rnd() % 5 === 0;
      let at = 0;
      for (let k = 0, n = rnd() % 6; k < n; k++) {
        const pId = rnd() % 8 === 0 ? pick([NaN, 0, 99]) : 1 + rnd() % 8;
        const data = Uint8Array.from({ length: 4 + rnd() % 200 }, () => rnd() & 255), cd = comp(data), zip = rnd() % 2 === 0;
        const cS = rnd() % 8 === 0 ? NUM(3000) : zip ? cd.length : data.length, uS = rnd() % 8 === 0 ? NUM(3000) : data.length;
        const ph = map.get(pId);
        if (ph && Number.isInteger(ph.off) && ph.off >= 0x480) {
          const pe = new Uint8Array(2048); pe.set(zip ? cd : data);
          if (raw) { for (let q = 0; q < 2048 && ph.off + q < u.length; q++) u[ph.off + q] = pe[q]; }
          else rsPut(u, ph.off, pe, Math.max(1, Math.floor((((cS + 7) & ~7) + 250) / 251)), 251);
        }
        pages.push({ pId, cSize: cS, uSize: uS, start: rnd() % 8 === 0 ? undefined : rnd() % 6 === 0 ? pick([NaN, -1, 2 ** 60, 3]) : at });
        at += uS;
      }
      const sec = pick([0, at, at - 3, NaN, -5, 1e12]);
      const a = show(() => readDataSectionTs(u, map, pages, sec, raw));
      const P = parser(u);
      for (const [k, v] of map) P.p.pagesMap.set(k, v);
      const b = show(() => P.p.readDataSection(pages, sec, raw));
      P.done();
      expect(b, String(i)).toBe(a);
      if (!a.includes(':')) { ok++; if (!a.startsWith('0|')) built++; }
    }
    expect(ok).toBeGreaterThan(N / 4);
    expect(built).toBeGreaterThan(N / 8);
  });
  test('境目 (大きさの上限・展開の上限・負の大きさの切り上げ)', () => {
    const u = new Uint8Array(0x2000);
    const P = parser(u), R = P.p.r7!, k = R.k;
    const st = (s: number) => { k.f64_free(); return s; };
    // RS(3, 239) の 717 バイトがちょうど上限なら読める
    expect(st(k.dwg_r2007_head(R.ptr, R.len, 717))).toBe(0);
    expect(st(k.dwg_r2007_head(R.ptr, R.len, 716))).toBe(1);
    // 展開後の大きさがちょうど上限なら読める (RS は 1 塊 239 バイト)
    expect(st(k.dwg_r2007_sys(R.ptr, R.len, 8, 1000, 1, 0x480, 1000))).toBe(0);
    expect(st(k.dwg_r2007_sys(R.ptr, R.len, 8, 1000, 1, 0x480, 999))).toBe(2);
    // 圧縮後 0 バイトから展開できるのは 65536 バイトまで
    expect(st(k.dwg_r2007_sys(R.ptr, R.len, 0, 65536, 1, 0x480, 1e9))).toBe(0);
    expect(st(k.dwg_r2007_sys(R.ptr, R.len, 0, 65537, 1, 0x480, 1e9))).toBe(2);
    // データの区画: 展開後の合計がちょうど上限なら読める (符号なし)
    const pg = new Float64Array([1, 8, 100, 0]), ph = new Float64Array([1, 0x480]);
    const pp = k.alloc8(32) >>> 0, mp = k.alloc8(16) >>> 0;
    new Float64Array(k.memory.buffer, pp, 4).set(pg); new Float64Array(k.memory.buffer, mp, 2).set(ph);
    expect(k.dwg_r2007_data(R.ptr, R.len, pp, 1, mp, 1, 100, 1, 100)).toBe(0);
    expect(k.dwg_r2007_data(R.ptr, R.len, pp, 1, mp, 1, 100, 1, 99)).toBe(4);
    // ページがファイルの終わりにちょうど届くなら読める
    new Float64Array(k.memory.buffer, pp, 4).set([1, 8, 8, 0]); new Float64Array(k.memory.buffer, mp, 2).set([1, 0x2000 - 8]);
    expect(k.dwg_r2007_data(R.ptr, R.len, pp, 1, mp, 1, 8, 1, 1e9)).toBe(0);
    k.free8(pp, 32); k.free8(mp, 16);
    // 合計は展開した長さで数える (展開後 7.5 は 7 バイト)
    const pp2 = k.alloc8(64) >>> 0, mp2 = k.alloc8(32) >>> 0;
    new Float64Array(k.memory.buffer, pp2, 8).set([1, 0, 7.5, 0, 2, 0, 10, 7]); new Float64Array(k.memory.buffer, mp2, 4).set([1, 0x480, 2, 0x480]);
    expect(k.dwg_r2007_data(R.ptr, R.len, pp2, 2, mp2, 2, 17, 1, 17)).toBe(0);
    expect(k.dwg_r2007_data(R.ptr, R.len, pp2, 2, mp2, 2, 17, 1, 16)).toBe(4);
    k.free8(pp2, 64); k.free8(mp2, 32);
    // 負の圧縮後の大きさ × 大きな繰り返し (JS の (c + 7) & ~7 は負のまま)
    for (const c of [-16, -9, -(2 ** 33), -(2 ** 33) + 9]) for (const rep of [1, 1000, 2 ** 31]) for (const uu of [0, 100]) {
      expect(show(() => P.p.readSystemPage(c, uu, rep, 0x480)), `${c} ${rep} ${uu}`).toBe(show(() => readSystemPageTs(u, c, uu, rep, 0x480)));
    }
    P.done();
  });
});
