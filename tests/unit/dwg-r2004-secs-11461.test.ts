// 【追加 0.11461】DWG の R2004 形式の区画をページから組み立てる読み (区画の表・暗号の印・ページの表で位置を引く・2 度目のページを飛ばす・
//   LZ77 の展開と大きさの確かめ・図形の区画の壊れたページを 0 で埋める・大きさの上限・ページを置く) を rust/kernels の dwg_r2004.rs に移した
//   答え合わせ。凍結した前の TypeScript (tests/unit/ref/dwg-r2004-secs-ts.ts) と乱数のファイル・表 (圧縮したページ・写す元が先頭より前・
//   途中で切れた圧縮・大きすぎる展開後の大きさ・表に無いページ・同じページ・同じ番号のページ・同じ名前の区画・暗号・切れた表) で、
//   区画の中身・投げる誤り・知らせ (ParseWarn) が同じか比べる。KERNELS_FUZZ で回数、KERNELS_SEED で種
import { describe, expect, test } from 'vitest';
import { DwgHelpers } from '../../src/cad-engine/dwg/helpers';
import { ParseWarn } from '../../src/cad-engine/common/model';
import { takeResult, withKernels } from '../../src/common/wasm/kernels';
import { readR2004DataSectionsTs } from './ref/dwg-r2004-secs-ts';

const N = Number(process.env.KERNELS_FUZZ || 1500);
let seed = Number(process.env.KERNELS_SEED || 11461) >>> 0;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed >>> 8; };
const pick = <T,>(a: readonly T[]): T => a[rnd() % a.length];
const NAMES = ['AcDb:Header', 'AcDb:AcDbObjects', 'AcDb:Handles', 'AcDb:Classes', 'AcDb:SummaryInfo', '', 'AcDb:Héader'];
const I32 = [0, -1, 1, 7, 0x100, 0x7400, 0x100000, 0x100001, 0x7fffffff, -0x80000000];

/** R2004 の LZ77 で data になる流れ (字そのまま・写す元が先頭より前を指す命令を含むもの) か、切れた流れか、でたらめ */
function comp(data: Uint8Array): Uint8Array {
  const r = rnd() % 6;
  if (r === 0) return Uint8Array.from({ length: rnd() % 40 }, () => rnd() & 255);
  const n = Math.max(1, Math.min(data.length, 18));
  const lit = [n - 3 >= 1 ? n - 3 : 1, ...data.subarray(0, Math.max(n, 4))];
  while (lit.length < 5) lit.push(0);
  const s = r === 1 ? [...lit, 0x52, 0xFF, 1, 2, 0x52, 0xF0, 3, 4, 0x11] : [...lit, 0x11];
  return Uint8Array.from(r === 2 ? s.slice(0, rnd() % s.length) : s);
}
function run(f: () => Map<string, Uint8Array>) {
  ParseWarn.reset();
  let v: string;
  try { v = [...f()].map(([k, d]) => k + '=' + d.length + ':' + [...d].join(',')).join('|'); } catch (e) { v = (e as Error).constructor.name + ':' + (e as Error).message; }
  return v + ' #' + ParseWarn.count + ' ' + ParseWarn.samples.join(' / ');
}

describe('DWG の R2004 形式の区画 (0.11461)', () => {
  test('乱数のファイルと表', () => {
    let ok = 0, zero = 0, warn = 0;
    for (let i = 0; i < N; i++) {
      // ページの表 (同じ番号は後ろが勝つ) とファイル
      const flen = 0x280 + rnd() % 0x600;
      const file = Uint8Array.from({ length: flen }, () => (rnd() % 3 ? 0 : rnd() & 255));
      const table: { id: number; addr: number }[] = [];
      for (let k = 1; k <= 6; k++) if (rnd() % 10) table.push({ id: k, addr: (k - 1) * 0x60 });
      for (let k = 0, n = rnd() % 3; k < n; k++) table.push({ id: rnd() % 4 === 0 ? pick([0, -1, 99]) : 1 + rnd() % 6, addr: rnd() % 4 === 0 ? pick([-40, flen, flen - 10, 2 ** 40]) : (rnd() % 16) * 0x40 });
      // 区画の表
      const o: number[] = [];
      const w32 = (v: number) => o.push(v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255);
      const w64 = (v: bigint) => { for (let k = 0n; k < 8n; k++) o.push(Number((v >> (8n * k)) & 255n)); };
      const nd = rnd() % 4;
      w32(rnd() % 10 === 0 ? pick(I32) : nd);
      for (let k = 0; k < 16; k++) o.push(rnd() & 255);
      for (let d = 0; d < nd; d++) {
        const pc = rnd() % 12 === 0 ? pick(I32) : rnd() % 4;
        w64(rnd() % 6 === 0 ? BigInt(rnd() % 0x20000) : BigInt(rnd() % 0x200));
        w32(pc);
        const maxDec = rnd() % 4 === 0 ? pick(I32) : 4 + rnd() % 60;
        w32(maxDec); w32(rnd()); w32(rnd() % 4 ? 2 : pick([0, 1, 3])); w32(rnd()); w32(rnd() % 12 === 0 ? 1 : 0);
        const nm = pick(NAMES), nb = new Array(64).fill(0);
        for (let k = 0; k < nm.length; k++) nb[k] = nm.charCodeAt(k) & 255;
        o.push(...nb);
        for (let p = 0; p < Math.max(0, Math.min(pc, 6)); p++) {
          const id = rnd() % 16 === 0 ? pick([0, 99, -1]) : 1 + rnd() % 6;
          const data = Uint8Array.from({ length: Math.max(1, Math.min(maxDec, 1 + rnd() % 20)) }, () => rnd() & 255), c = comp(data);
          const pg = table.findLast(t => t.id === id);
          if (pg && Number.isInteger(pg.addr) && pg.addr >= 0 && pg.addr + 32 < flen) file.set(c.subarray(0, flen - pg.addr - 32), pg.addr + 32);
          w32(id); w32(rnd() % 12 === 0 ? pick(I32) : c.length);
          w64(rnd() % 8 === 0 ? BigInt(pick([0, 3, 2 ** 40, 0x300000])) : BigInt(p * 0x40 + (rnd() % 2) * 0x10));
        }
      }
      if (rnd() % 5 === 0) o.length = Math.max(0, o.length - rnd() % 60);
      const map = Uint8Array.from(o);
      const names = rnd() % 4 === 0 ? [pick(NAMES)] : rnd() % 8 === 0 ? [] : NAMES.slice(0, 1 + rnd() % NAMES.length);
      const index = new Map<number, { addr: number }>();
      for (const t of table) index.set(t.id, t);
      const a = run(() => readR2004DataSectionsTs(file, map, id => index.get(id), names));
      const b = run(() => DwgHelpers.readR2004DataSections(file, map, table, names));
      expect(b, String(i)).toBe(a);
      if (!a.includes('Error:') && a.includes('=')) ok++;
      if (a.includes('図形の区画のページ')) zero++;
      if (a.includes('写す元')) warn++;
    }
    expect(ok).toBeGreaterThan(N / 8);
    expect(zero).toBeGreaterThan(N / 200);
    expect(warn).toBeGreaterThan(N / 100);
  });
  test('境目 (展開後の大きさの上限・区画の大きさの上限)', () => {
    /** 区画 AcDb:Header 1 つ (圧縮 2、展開後 dec) と、ページ (番号 1, 2, … をファイルの 0x40 ごとに置き、中身 c) */
    const secs = (cs: number[][], dec: number) => {
      const file = new Uint8Array(0x40 * cs.length);
      cs.forEach((c, i) => file.set(c, 0x40 * i + 32));
      const m = new Uint8Array(20 + 96 + 16 * cs.length), dv = new DataView(m.buffer);
      dv.setInt32(0, 1, true); dv.setBigUint64(20, 0n, true); dv.setInt32(28, cs.length, true); dv.setInt32(32, dec, true); dv.setInt32(40, 2, true);
      const nm = 'AcDb:Header'; for (let k = 0; k < nm.length; k++) m[52 + k] = nm.charCodeAt(k);
      cs.forEach((c, i) => { dv.setInt32(116 + 16 * i, i + 1, true); dv.setInt32(120 + 16 * i, c.length, true); dv.setBigUint64(124 + 16 * i, BigInt(dec * i), true); });
      return { file, m, pages: cs.map((_, i) => ({ id: i + 1, addr: 0x40 * i })) };
    };
    const call = (s: ReturnType<typeof secs>, max: number) => withKernels((k, put) => {
      const P = new Float64Array(s.pages.flatMap(p => [p.id, p.addr]));
      const d = put(s.file), mp = put(s.m), pg = put(new Uint8Array(P.buffer)), w = put(new Uint8Array(Uint16Array.from('AcDb:Header\0', c => c.charCodeAt(0)).buffer));
      const st = k.dwg_r2004_secs(d.ptr, d.len, mp.ptr, mp.len, pg.ptr, s.pages.length, w.ptr, 12, max);
      k.f64_free(); takeResult(k);
      return st;
    });
    const lit4 = [1, 1, 2, 3, 4, 0x11];   // 字そのまま 4 バイト
    // 展開後の大きさがちょうど上限なら展開する
    expect(call(secs([lit4], 4), 4)).toBe(0);
    expect(call(secs([lit4], 4), 3)).toBe(5);
    // 区画の大きさ (展開したページの合計) がちょうど上限なら組み立てる
    expect(call(secs([lit4, lit4], 4), 8)).toBe(0);
    expect(call(secs([lit4, lit4], 4), 7)).toBe(7);
    // 圧縮後 0 バイトで言えるのは 65536 バイトまで (越えると大きさの記録の誤り、越えなければ途中で終わっている)
    for (const [dec, msg] of [[65536, '途中で終わっています'], [65537, '展開後の大きさ']] as const) {
      const s = secs([[]], dec);
      expect(run(() => DwgHelpers.readR2004DataSections(s.file, s.m, s.pages, ['AcDb:Header']))).toContain(msg);
    }
  });
});
