// 【追加 0.11823】拡張データ (EED) の中身の読み (rust/kernels の dwg_obj.rs の read_eed・eed_decode) の答え合わせ。
// 凍結した TypeScript (tests/unit/ref/dwg-ts/) の DwgHelpers.readEed・decodeEed と、群コードと値の並びが同じかを比べる。
// 塊の中身を正しく書いたもの・縮めたもの・反転したもの・乱数のものを、図形の共通の見出し (dwg_ent_head) 経由と塊 1 つ (dwg_eed_decode) で試す
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { DwgKernel } from '../../src/cad-engine/dwg-kernel';

const REF = path.resolve(__dirname, 'ref/dwg-ts/dwg-helpers.ts');
const has = fs.existsSync(REF);
const N = Number(process.env.KERNELS_FUZZ || 400);
function rng(seed: number) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s; }; }
type Item = { code: number; value: string };

/** 塊の中身 (種類 RC と値) を書く */
function chunk(rnd: () => number, ver: number, items: number): number[] {
  const b: number[] = [];
  const f64 = (x: number) => b.push(...new Uint8Array(new Float64Array([x]).buffer));
  const nums = [0, -0, 1.5, -2.25e10, 1e-300, NaN, Infinity, 12345.678];
  for (let i = 0; i < items; i++) {
    switch (rnd() % 10) {
      case 0: {
        const s = ['ACAD', 'ACAD_MTEXT_COLUMN_INFO_BEGIN', '', 'あいう', 'x\0y'][rnd() % 5];
        if (ver >= 21) { b.push(0, s.length & 255, s.length >> 8); for (const c of s) b.push(c.charCodeAt(0) & 255, c.charCodeAt(0) >> 8); }
        else { b.push(0, s.length, 0x1E, 0x03); for (const c of s) b.push(c.charCodeAt(0) & 255); }
        break;
      }
      case 1: b.push(2, rnd() % 3 === 0 ? 0 : 1); break;
      case 2: b.push(rnd() % 2 ? 3 : 5); for (let k = 0; k < 8; k++) b.push(rnd() % 3 === 0 ? 0 : rnd() & 255); break;
      case 3: { const n = rnd() % 6; b.push(4, n); for (let k = 0; k < n; k++) b.push(rnd() & 255); break; }
      case 4: b.push(10 + (rnd() % 4)); for (let k = 0; k < 3; k++) f64(nums[rnd() % nums.length]); break;
      case 5: b.push(40 + (rnd() % 3)); f64(nums[rnd() % nums.length]); break;
      case 6: b.push(70, rnd() & 255, rnd() & 255); break;
      case 7: b.push(71, rnd() & 255, rnd() & 255, rnd() & 255, rnd() & 255); break;
      case 8: b.push(70, 1, 0); break;
      default: if (rnd() % 4 === 0) b.push(rnd() & 255); else b.push(70, 2, 0);
    }
  }
  return b;
}
/** 縮める・反転する・乱数にする */
function spoil(rnd: () => number, b: number[]): number[] {
  const m = rnd() % 4;
  if (m === 0 || b.length === 0) return b;
  if (m === 1) return b.slice(0, rnd() % b.length);
  if (m === 2) { const c = b.slice(); for (let k = 0, n = 1 + (rnd() % 3); k < n; k++) c[rnd() % c.length] ^= 1 << (rnd() % 8); return c; }
  return Array.from({ length: rnd() % 40 }, () => rnd() & 255);
}
class W {
  bits: number[] = [];
  n(v: number, c: number) { for (let i = c - 1; i >= 0; i--) this.bits.push((v >> i) & 1); return this; }
  rc(v: number) { return this.n(v & 255, 8); }
  bs(v: number) { if (v === 0) return this.n(2, 2); if (v < 256) return this.n(1, 2).rc(v); return this.n(0, 2).rc(v).rc(v >> 8); }
  h() { return this.n(5, 4).n(1, 4).rc(9); }
  bytes() { const o = new Uint8Array(Math.ceil(this.bits.length / 8) + 64); this.bits.forEach((x, i) => { if (x) o[i >> 3] |= 0x80 >> (i & 7); }); return o; }
}

describe.skipIf(!has)('拡張データの中身 (0.11823)', async () => {
  const { DwgHelpers: Ref } = await import('./ref/dwg-ts/dwg-helpers');
  const { DwgBitReader } = await import('./ref/dwg-ts/dwg-bits');
  const refDecode = (b: Uint8Array, ver: number) => { const out: Item[] = []; Ref.decodeEed(b, ver, out); return out; };
  const kernDecode = (b: Uint8Array, ver: number) => {
    const K = new DwgKernel(b.length ? b : new Uint8Array(1));
    K.k.dwg_eed_decode(0, b.length, ver);
    const n = K.R()[8];
    return n > 0 ? DwgKernel.eedItems(K.takeBytes(), 0, n) : [];
  };
  /** 見出しの自己ハンドルの後に拡張データを書き、見出しの部品と凍結した readEed で読む */
  function viaHead(chunks: number[][], ver: number, cut: number) {
    const w = new W().h();
    for (const c of chunks) { w.bs(c.length); w.h(); for (const x of c) w.rc(x); }
    w.bs(0);
    let d = w.bytes();
    if (cut) d = d.slice(0, Math.max(1, d.length - 64 - cut));
    let ref: Item[] | string, got: Item[] | string;
    try { const r = new DwgBitReader(d, 0, d.length * 8); r.readHandle(); ref = Ref.readEed(r as any, ver, true)!; } catch { ref = 'error'; }
    const K = new DwgKernel(d);
    try {
      const R = K.head(0, d.length * 8, ver, 1 | 4, 1e6);
      got = R[8] > 0 ? DwgKernel.eedItems(K.takeBytes(), 0, R[8]) : [];
    } catch { got = 'error'; }
    // 凍結した readEed は拡張データの所だけ読むので、見出しの続きが足りずに止まったときは比べない
    if (got === 'error' && ref !== 'error') return null;
    return { ref, got };
  }
  test('塊 1 つ: 正しい・縮めた・反転・乱数の中身で同じ', () => {
    const rnd = rng(11823);
    let full = 0;
    for (let i = 0; i < N; i++) {
      const ver = [15, 18, 21, 24][i % 4];
      const good = chunk(rnd, ver, 1 + (rnd() % 8));
      const b = new Uint8Array(spoil(rnd, good));
      const ref = refDecode(b, ver);
      expect(kernDecode(b, ver), `${i} ver ${ver} [${[...b]}]`).toEqual(ref);
      if (ref.length > 3) full++;
    }
    expect(full).toBeGreaterThan(N / 8);
  });
  test('見出しから: 塊がいくつあっても同じ。足りない所では同じく止まる', () => {
    const rnd = rng(711823);
    let cmp = 0;
    for (let i = 0; i < N; i++) {
      const ver = [15, 18, 21, 24][i % 4];
      const chunks = Array.from({ length: rnd() % 4 }, () => spoil(rnd, chunk(rnd, ver, 1 + (rnd() % 6))));
      const r = viaHead(chunks, ver, rnd() % 3 === 0 ? 1 + (rnd() % 40) : 0);
      if (!r) continue;
      cmp++;
      expect(r.got, `${i}`).toEqual(r.ref);
    }
    expect(cmp).toBeGreaterThan(N / 2);
  });
  test('項目は塊をまたいで 4096 個まで', () => {
    const big: number[] = [];
    for (let i = 0; i < 1500; i++) big.push(70, i & 255, i >> 8);
    const r = viaHead([big, big, big, big.slice(0, 30)], 24, 0)!;
    expect((r.ref as Item[]).length).toBe(4096);
    expect(r.got).toEqual(r.ref);
    // 10〜13 は 3 つ続けて足すので、4096 を越えた所で止まる (凍結した TypeScript と同じ)
    const t: number[] = [];
    for (let i = 0; i < 1365; i++) t.push(70, 1, 0);
    for (let i = 0; i < 3; i++) { t.push(10); for (let k = 0; k < 24; k++) t.push(0); }
    const r2 = viaHead([t], 21, 0)!;
    expect(r2.got).toEqual(r2.ref);
  });
  test('拡張データの無い・控えない見出し', () => {
    const d = new W().h().bs(0).bytes();
    expect(new DwgKernel(d).head(0, d.length * 8, 24, 1 | 4, 1e6)[8]).toBe(0);
    const w = new W().h(); w.bs(3); w.h(); w.rc(70).rc(1).rc(0); w.bs(0);
    const d2 = w.bytes();
    expect(new DwgKernel(d2).head(0, d2.length * 8, 24, 1, 1e6)[8]).toBe(-1);
  });
});
