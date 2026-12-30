// 【追加 0.11361】DWG の版ごとの頭の読み (R13〜R2000 の区画の位置の表、R2004 形式の文字コード・暗号の印・隠した頭・システムの区画の頭) を
//   rust/kernels の dwg_maps.rs に移した答え合わせ。凍結した前の TypeScript (tests/unit/ref/dwg-heads-ts.ts) と乱数のファイルの頭で、
//   区画を読む呼び出しの並び・文字コード・投げる誤りが同じか比べる (展開・ページの表の後ろは差し替えて記録だけ)。KERNELS_FUZZ で回数、KERNELS_SEED で種
import { describe, expect, test, vi } from 'vitest';
import { Dwg2000Parser } from '../../src/cad-engine/dwg/r2000';
import { Dwg2004Parser } from '../../src/cad-engine/dwg/r2004';
import { DwgDecompressor } from '../../src/cad-engine/dwg/bits';
import { DwgHelpers } from '../../src/cad-engine/dwg/helpers';
import { generateMagicSequence, r2000HeaderTs, r2004HeaderTs } from './ref/dwg-heads-ts';

const N = Number(process.env.KERNELS_FUZZ || 3000);
let seed = Number(process.env.KERNELS_SEED || 11851) >>> 0;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed >>> 8; };
const pick = <T,>(a: readonly T[]): T => a[rnd() % a.length];
const w32 = (u: Uint8Array, at: number, v: number) => { for (let i = 0; i < 4; i++) if (at + i < u.length) u[at + i] = (v >>> (8 * i)) & 255; };
const CPS = [0, 1, 2, 30, 36, 38, 39, 41, 44, 99, -1];
const err = (e: unknown) => (e as Error).constructor.name + ':' + (e as Error).message;

function r2000File() {
  const len = pick([0x30, 0x3F, 0x40, 0x60, 0xA9, 0x200, 0x1000]);
  const u = new Uint8Array(len).map(() => (rnd() % 3 ? 0 : rnd() & 255));
  if (len >= 0x15) { const cp = pick(CPS); u[0x13] = cp & 255; u[0x14] = (cp >> 8) & 255; }
  w32(u, 0x15, rnd() % 8 === 0 ? pick([-1, 0, 100, 0x7fffffff]) : 1 + rnd() % 5);
  for (let i = 0; i < 16; i++) {
    const p = 0x19 + i * 9;
    if (p + 9 > len) break;
    u[p] = rnd() % 6 === 0 ? rnd() & 255 : rnd() % 4;
    w32(u, p + 1, rnd() % 6 === 0 ? pick([0xffffffff, 0x80000000, len, len - 1]) : rnd() % len);
    w32(u, p + 5, rnd() % 6 === 0 ? pick([0xffffffff, 0, 1]) : rnd() % 0x400);
  }
  return u;
}
function run2000(u: Uint8Array, old: boolean) {
  const p = new Dwg2000Parser(u.slice().buffer);
  const log: unknown[] = [];
  (p as any).readClasses = (d: Uint8Array | null) => { log.push(['classes', d && [d.byteOffset, d.length]]); };
  (p as any).scanObjectTypes = () => { log.push(['scan']); };
  let out = 'ok';
  try { (old ? r2000HeaderTs : p.readFileHeader).call(p); } catch (e) { out = err(e); }
  return { out, log, enc: p.textDecoder?.encoding };
}

const magic = generateMagicSequence(0x6C);
function r2004File() {
  const len = pick([0x10, 0x15, 0x1B, 0x1C, 0x90, 0xEB, 0xEC, 0x200, 0x2000]);
  const u = new Uint8Array(len).map(() => rnd() & 255);
  if (len >= 0x15) { const cp = pick(CPS); u[0x13] = cp & 255; u[0x14] = (cp >> 8) & 255; }
  if (len >= 0x1C) w32(u, 0x18, rnd() % 6 === 0 ? 1 : rnd() % 2 === 0 ? 0 : 2);
  const h = new Uint8Array(0x6C);
  const map = len > 0x400 && rnd() % 3 ? pick([0x300, 0x400, rnd() % (len - 0x100)]) : pick([0, 0x40, len, -0x100, 2 ** 40, len - 0x103, len - 0x10B, len - 0x108, len - 0x10C]);
  const hv = new DataView(h.buffer);
  hv.setBigInt64(0x54, BigInt(map), true);
  hv.setInt32(0x5C, rnd() % 6 === 0 ? -5 : 1 + rnd() % 4, true);
  for (let i = 0; i < 0x6C && 0x80 + i < len; i++) u[0x80 + i] = h[i] ^ magic[i];
  for (const [at, ty] of [[map + 0x100, 0x41630E3B], [0x100, 0x4163003B], [0x200, 0x4163003B], [0x300, 0x4163003B]]) {   // システムの区画の頭 (種類・展開後・圧縮後)
    if (at >= 0 && at + 4 <= len && rnd() % 5) { w32(u, at, rnd() % 6 ? ty : pick([7, 0x41630E3B, 0x4163003B])); w32(u, at + 4, rnd() % 0x100); w32(u, at + 8, rnd() % 0x80); }
  }
  return u;
}
function run2004(u: Uint8Array, old: boolean) {
  const p = new Dwg2004Parser(u.slice().buffer);
  const log: unknown[] = [];
  let calls = 0;
  const dec = vi.spyOn(DwgDecompressor, 'decompress').mockImplementation(((c: Uint8Array, n: number) => {
    log.push(['dec', c.byteOffset, c.length, n]);
    if (calls++ === 0) { const m = new Uint8Array(24); const v = new DataView(m.buffer); v.setInt32(0, 1, true); v.setInt32(4, 0x100, true); v.setInt32(8, 2, true); v.setInt32(12, 0x100, true); v.setInt32(16, 3, true); v.setInt32(20, 0x100, true); return m; }
    return new Uint8Array([9]);
  }) as any);
  (p as any).readDataSectionMap = (m: Uint8Array) => { log.push(['map', [...m]]); };
  let out = 'ok';
  try { (old ? r2004HeaderTs : p.readFileHeader).call(p); } catch (e) { out = err(e); } finally { dec.mockRestore(); }
  return { out, log, cs: p.textCharset, enc: p.textDecoder?.encoding };
}

describe('DWG の版ごとの頭 (0.11361)', () => {
  test('R13〜R2000 の区画の位置の表', () => {
    const spies = [vi.spyOn(DwgHelpers, 'parseHandlesSection').mockImplementation(((d: Uint8Array, m: Map<bigint, number>) => { m.set(BigInt(d.byteOffset), d.length); }) as any), vi.spyOn(DwgHelpers, 'readHeaderVars').mockImplementation(((d: Uint8Array | null) => ({ d: d && [d.byteOffset, d.length] })) as any)];
    let ok = 0;
    try {
      for (let i = 0; i < N; i++) {
        const u = r2000File();
        const a = run2000(u, true), b = run2000(u, false);
        expect(b, String(i)).toEqual(a);
        if (a.out === 'ok') ok++;
      }
    } finally { for (const s of spies) s.mockRestore(); }
    expect(ok).toBeGreaterThan(N / 10);
  });
  test('R2004 形式の頭とシステムの区画の頭', () => {
    let ok = 0, sys = 0;
    for (let i = 0; i < N; i++) {
      const u = r2004File();
      const a = run2004(u, true), b = run2004(u, false);
      expect(b, String(i)).toEqual(a);
      if (a.out === 'ok') ok++;
      if (a.log.length) sys++;
    }
    expect(ok).toBeGreaterThan(N / 50);
    expect(sys).toBeGreaterThan(N / 10);
  });
});
