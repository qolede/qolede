// 【追加 0.10952】図形の中の形 (ACIS) の読み (rust/kernels の dwg_tbl.rs の dwg_acis) の答え合わせ。凍結した TypeScript (tests/unit/ref/dwg-ts/) の
// _inlineAcis と、ACIS の読み手 (parseAcis・parseSab) に渡すもの・止まったときの文・読み手の位置が同じかを比べる。
// 読み手は差し替えて渡されたものを文字にし、上限 (CAD_ACIS_BYTES) は小さくして、上限を越える所も確かめる
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test, vi } from 'vitest';

vi.mock('../../src/cad-engine/common/acis', async (orig) => ({
  ...(await orig<object>()),
  parseAcis: (s: string) => 'SAT:' + s.length + ':' + s,
  parseSab: (u: Uint8Array) => 'SAB:' + u.length + ':' + Array.from(u).join(','),
}));
vi.mock('../../src/common/limits', async (orig) => ({ ...(await orig<object>()), CAD_ACIS_BYTES: 300 }));

const REF = path.resolve(__dirname, 'ref/dwg-ts/dwg-base.ts');
const has = fs.existsSync(REF);
function rng(seed: number) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s; }; }

class W {
  bits: number[] = [];
  n(v: number, k: number) { for (let i = k - 1; i >= 0; i--) this.bits.push((v >>> i) & 1); return this; }
  b(v: number) { return this.n(v, 1); }
  rc(v: number) { return this.n(v & 0xFF, 8); }
  bs(v: number) { return this.n(0, 2).rc(v & 0xFF).rc((v >> 8) & 0xFF); }
  bl(v: number) { if (v === 0) return this.n(2, 2); if (v > 0 && v < 256) return this.n(1, 2).rc(v); this.n(0, 2); for (let i = 0; i < 4; i++) this.rc((v >>> (8 * i)) & 0xFF); return this; }
  bytes() { const u = new Uint8Array(Math.ceil(this.bits.length / 8) + 4); this.bits.forEach((x, i) => { if (x) u[i >> 3] |= 0x80 >> (i & 7); }); return u; }
}

describe.skipIf(!has)('図形の中の ACIS (0.10952)', () => {
  test('並びどおり・1 ビットずつ縮める・乱数', async () => {
    const { Dwg2010Parser: Ref } = await import('./ref/dwg-ts/dwg-2010');
    const { DwgBitReader: RefReader } = await import('./ref/dwg-ts/dwg-bits');
    const { Dwg2010Parser: Now } = await import('../../src/cad-engine/dwg/r2010');
    const { DwgPos: DwgBitReader } = await import('../../src/cad-engine/dwg/kernel');   // 【変更 0.11001】DwgBitReader は本体から外した
    const cache = new Map<any, WeakMap<Uint8Array, any>>();
    const one = (P: any, Rd: any, u: Uint8Array, pos: number, end: number, start: number, ds: number) => {
      // 部品 (wasm) はバイト列ごとに 1 つ (読み手ごとに起こすと重い)
      const m = (cache.get(P) || cache.set(P, new WeakMap()).get(P))!;
      let p = m.get(u);
      if (!p) { p = Object.create(P.prototype); Object.assign(p, { ver: 24, objectsData: u }); m.set(u, p); }
      const r = new Rd(u, 0, end); r.positionSet(pos);
      let out: string;
      try { out = String(p._inlineAcis({ r, info: { start, ds } })); } catch (e) { out = 'E:' + (e as Error).constructor.name + ':' + (e as Error).message; }
      return out + '@' + r.position();
    };
    const cmp = (u: Uint8Array, pos: number, end: number, start: number, ds: number) => {
      const a = one(Ref, RefReader, u, pos, end, start, ds), b = one(Now, DwgBitReader, u, pos, end, start, ds);
      expect(b, `${pos} ${end} ${start} ${ds}`).toBe(a);
      return a;
    };
    const rnd = rng(11819);
    const seen = new Set<string>();
    for (let t = 0; t < 60; t++) {
      const w = new W(), shift = rnd() % 8;
      w.n(0, shift);
      const ver = [1, 2, 3][t % 3], empty = t % 7 === 0;
      w.b(empty ? 1 : 0).b(rnd() & 1).bs(ver);
      if (ver === 1) { const big = t % 5 === 0, k = big ? 3 : 1 + (rnd() % 4); for (let i = 0; i < k; i++) { const len = big ? 150 + (rnd() % 100) : 1 + (rnd() % 40); w.bl(len); for (let j = 0; j < len; j++) w.rc(j === 0 ? [9, 0x21, 0x7e, 0x20, 0x7f][i % 5] : rnd() & 0xFF); } w.bl(0); }
      if (ver === 2) for (let j = 0, m = rnd() % 60; j < m; j++) w.rc(rnd() & 0xFF);
      const u = w.bytes(), n = w.bits.length;
      for (const [start, ds] of [[0, 0], [shift, n - shift - 8 * (rnd() % 5)], [shift, -1], [shift, NaN]] as [number, number][]) {
        for (let end = n + 8; end >= shift; end--) {
          const a = cmp(u, shift, end, start, ds);
          seen.add(a.slice(0, 4));
        }
      }
    }
    for (let t = 0; t < 4000; t++) {
      const u = new Uint8Array(64 + (rnd() % 400)); for (let i = 0; i < u.length; i++) u[i] = rnd() & 0xFF;
      if (t % 2 === 0) u[0] &= 0x7F;   // 空でない印を多めに
      const end = 1 + (rnd() % (u.length * 8 + 16)), pos = t % 3 === 0 ? 0 : rnd() % end;
      cmp(u, pos, end, rnd() % 64, t % 4 === 0 ? 0 : rnd() % (u.length * 8));
    }
    expect([...seen].sort()).toEqual(['E:Fo', 'E:Ra', 'SAB:', 'SAT:', 'null'].sort());
  }, 600000);
});
