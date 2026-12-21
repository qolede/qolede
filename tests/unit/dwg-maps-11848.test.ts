// 【追加 0.11281】DWG の R2004 形式のページの表・区画の表の読みと、ページを区画に置くときの見分けを rust/kernels の dwg_maps.rs に移した答え合わせ。
//   凍結した前の TypeScript (tests/unit/ref/dwg-maps-ts.ts) と乱数の表で、返すもの・投げる誤りが同じか比べる。KERNELS_FUZZ で回数、KERNELS_SEED で種
import { describe, expect, test } from 'vitest';
import { DwgHelpers } from '../../src/cad-engine/dwg-helpers';
import { DWG_SECTION_BYTES } from '../../src/common/limits';
import { DwgMapsTs } from './ref/dwg-maps-ts';
import { assembleVia } from './dwg-r2004-secs-make';   // 【変更 0.11461】ページを開いて置くのも部品 (dwg_r2004.rs)

const N = Number(process.env.KERNELS_FUZZ || 3000);
let seed = Number(process.env.KERNELS_SEED || 11848) >>> 0;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed >>> 8; };
const pick = <T,>(a: readonly T[]): T => a[rnd() % a.length];
function w32(o: number[], v: number) { o.push(v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255); }
function w64(o: number[], v: bigint) { for (let i = 0n; i < 8n; i++) o.push(Number((v >> (8n * i)) & 255n)); }
const I32 = [0, 1, -1, 2, 7, 0x80, 0x100, 0x7400, -0x400, 0x7fffffff, -0x80000000, 0x10000];
const NAMES = ['AcDb:Header', 'AcDb:AcDbObjects', 'AcDb:Handles', 'AcDb:Classes', 'AcDb:SummaryInfo', 'AcDb:AppInfo', 'AcDb:Preview', '', 'AcDb:Héader', 'x'.repeat(64)];
function run<T>(f: () => T): unknown {
  try { return { ok: f() }; } catch (e) { return { err: (e as Error).constructor.name + ':' + (e as Error).message }; }
}
function pageMap(n: number) {
  const o: number[] = [];
  for (let i = 0; i < n; i++) {
    const id = rnd() % 4 === 0 ? pick(I32) : 1 + rnd() % 12;
    w32(o, id); w32(o, rnd() % 5 === 0 ? pick(I32) : 0x20 + rnd() % 0x400);
    if (id <= 0) for (let k = 0; k < 16; k++) o.push(rnd() & 255);
  }
  if (rnd() % 4 === 0) o.length = Math.max(0, o.length - rnd() % 12);
  return Uint8Array.from(o);
}
function secMap(ids: number[]) {
  const o: number[] = [];
  const nd = rnd() % 6;
  w32(o, rnd() % 8 === 0 ? pick(I32) : nd);
  for (let k = 0; k < 16; k++) o.push(rnd() & 255);
  for (let d = 0; d < nd; d++) {
    const pc = rnd() % 10 === 0 ? pick(I32) : rnd() % 4;
    w64(o, rnd() % 6 === 0 ? BigInt(rnd()) * BigInt(rnd()) * BigInt(rnd() | 1) : BigInt(rnd() % 0x300));
    w32(o, pc); w32(o, rnd() % 3 === 0 ? pick(I32) : 0x100 + rnd() % 0x200); w32(o, rnd()); w32(o, pick([0, 0, 2, 1, 3]));
    w32(o, rnd()); w32(o, rnd() % 8 === 0 ? 1 : 0); w32(o, rnd());
    const nm = rnd() % 10 === 0 ? Array.from({ length: 64 }, () => rnd() & 255) : [...Uint8Array.from(pick(NAMES), c => c.charCodeAt(0) & 255)];
    const nb = new Array(64).fill(0);
    nm.slice(0, 64).forEach((b, i) => { nb[i] = b; });
    if (rnd() % 5 === 0) nb[nm.length + 1 < 64 ? nm.length + 1 : 63] = 0x41;   // NUL の後ろのごみ
    o.push(...nb);
    for (let p = 0; p < Math.max(0, Math.min(pc, 6)); p++) {
      w32(o, rnd() % 6 === 0 ? 99 : pick(ids)); w32(o, rnd() % 5 === 0 ? pick(I32) : rnd() % 0x80);
      w64(o, rnd() % 6 === 0 ? (1n << 63n) + BigInt(rnd()) : BigInt(rnd() % 4 === 0 ? rnd() : (rnd() % 8) * 0x40));
    }
  }
  if (rnd() % 4 === 0) o.length = Math.max(0, o.length - rnd() % 40);
  return Uint8Array.from(o);
}

describe('DWG の R2004 形式の表 (0.11281)', () => {
  test('ページの表', () => {
    for (let i = 0; i < N; i++) {
      const m = pageMap(rnd() % 10), fl = pick([0, 0x100, 0x101, 0x500, 0x10000, rnd()]);
      expect(DwgHelpers.readPageMap(m, fl), String(i)).toEqual(DwgMapsTs.readPageMap(m, fl));
    }
  });
  test('区画の表とページの組み立て', () => {
    let ok = 0, errs = 0;
    for (let i = 0; i < N; i++) {
      const data = Uint8Array.from({ length: 0x300 + rnd() % 0x400 }, () => (rnd() % 3 ? 0 : rnd() & 255));
      const pages = new Map<number, { addr: number }>();
      for (let k = 1; k <= 6; k++) pages.set(k, { addr: pick([0, 0x40, 0x100, 0x200, data.length - 40]) });
      const ids = [...pages.keys(), 0, -1];
      const m = secMap(ids);
      const names = rnd() % 4 === 0 ? [pick(NAMES)] : NAMES.slice(0, 1 + rnd() % NAMES.length);
      const a = run(() => [...DwgHelpers.readR2004DataSections(data, m, [...pages].map(([id, p]) => ({ id, addr: p.addr })), names)]);
      const b = run(() => [...DwgMapsTs.readR2004DataSections(data, m, id => pages.get(id), names)]);
      expect(a, String(i)).toEqual(b);
      if ((b as { ok?: unknown[] }).ok?.length) ok++; else if ((b as { err?: string }).err) errs++;
    }
    expect(ok).toBeGreaterThan(N / 40);
    expect(errs).toBeGreaterThan(N / 20);
  });
  test('ページの置き方', () => {
    const near = [0, 1, 0x100000, DWG_SECTION_BYTES, DWG_SECTION_BYTES - 16, 2 ** 53 - 1, 2 ** 53, NaN, -1, 0.5, Infinity];
    let placed = 0;
    for (let i = 0; i < N; i++) {
      const n = rnd() % 5;
      const pages = Array.from({ length: n }, (_, k) => ({ data: Uint8Array.from({ length: rnd() % 40 }, () => rnd() & 255), start: rnd() % 8 === 0 ? pick(near) : k * 32 + (rnd() % 3) * 16 }));
      const size = pick([0, -5, 0.5, NaN, 16, 40, 64, 100, 1000, 2 ** 60, rnd() % 200]);
      // 【変更 0.11461】区画の表に書ける値 (0 以上の整数) だけを、表とページを作って部品で組み立てる
      if (!pages.every(p => Number.isSafeInteger(p.start) && p.start >= 0) || !(Number.isInteger(size) && size >= 0 && size < 2 ** 64)) continue;
      const a = assembleVia(pages, size), b = DwgMapsTs.assemblePages(pages, size);
      expect([...a], String(i)).toEqual([...b]);
      if (n > 1 && pages.every(p => p.start % 16 === 0)) placed++;
    }
    expect(placed).toBeGreaterThan(N / 10);
    // 0 の所が多すぎる・全体が大きすぎるときは並んだ順につなぐ
    const big = [{ data: new Uint8Array(16).fill(1), start: 0 }, { data: new Uint8Array(16).fill(2), start: 0x200000 }];
    expect(assembleVia(big, 0).length).toBe(32);
    const ok = [{ data: new Uint8Array(16).fill(1), start: 0 }, { data: new Uint8Array(16).fill(2), start: 0x100000 }];
    expect(assembleVia(ok, 0).length).toBe(0x100010);
    // 0 の所が中身の 15 倍の境目 (中身 128 KiB)
    for (const gap of [0x1E0000 - 1, 0x1E0000, 0x1E0000 + 1, 0x1F0000]) {
      const pg = [{ data: new Uint8Array(0x10000).fill(1), start: 0 }, { data: new Uint8Array(0x10000).fill(2), start: gap + 0x10000 }];
      const a = assembleVia(pg, 0), b = DwgMapsTs.assemblePages(pg, 0);
      expect(a.length, String(gap)).toBe(b.length);
    }
  });
});
