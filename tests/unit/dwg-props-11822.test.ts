// 【追加 0.10961】図面のプロパティの XRECORD (DWGPROPS COOKIE) の読み (rust/kernels の dwg_tbl.rs の dwg_xrec) の答え合わせ。凍結した TypeScript
// (tests/unit/ref/dwg-ts/) の _readDwgProps と、applyDwgProps に渡る群コードと値の並び・選ばれる XRECORD が同じかを比べる。
// オブジェクトを開く所と共通の見出しは差し替え、XRECORD の中身 (数 BL と 群コード・値) だけを並びどおりに書いて縮める・反転する・乱数にする
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test, vi } from 'vitest';

const REF = path.resolve(__dirname, 'ref/dwg-ts/dwg-base.ts');
const has = fs.existsSync(REF);
function rng(seed: number) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s; }; }
class W {
  bits: number[] = [];
  n(v: number, c: number) { for (let i = c - 1; i >= 0; i--) this.bits.push((v >> i) & 1); return this; }
  rc(v: number) { return this.n(v & 255, 8); }
  rs(v: number) { return this.rc(v).rc(v >> 8); }
  rl(v: number) { return this.rs(v).rs(v >>> 16); }
  bl(v: number) { this.n(0, 2); for (let i = 0; i < 4; i++) this.rc((v >>> (8 * i)) & 255); return this; }
  rd(v: number) { const u = new Uint8Array(new Float64Array([v]).buffer); for (const x of u) this.rc(x); return this; }
  str(code: number, s: string, uni: boolean) {
    this.rs(code).rs(s.length);
    if (uni) for (const c of s) this.rs(c.charCodeAt(0)); else { this.rc(30); for (const c of s) this.rc(c.charCodeAt(0)); }
    return this;
  }
}
/** XRECORD の中身。cookie が偽なら 1 つ目は別の文字 */
function xrec(uni: boolean, cookie: boolean, rnd: () => number) {
  const body = new W();
  body.str(1, cookie ? 'DWGPROPS COOKIE' : 'OTHER', uni);
  const items: (() => void)[] = [
    () => body.str(2, 'Title  ', uni), () => body.str(4, 'Author\0\0', uni), () => body.str(300, 'Key=Val', uni),
    () => body.rs(10).rd(1).rd(2).rd(3), () => body.rs(40).rd(0.25), () => body.rs(41).rd(2460000.5), () => body.rs(70).rs(5),
    () => body.rs(90).rl(77), () => body.rs(280).rc(1), () => body.rs(1000 + (rnd() % 10)).rs(1).n(0, uni ? 16 : 16),
  ];
  for (let i = 0, k = 3 + (rnd() % 8); i < k; i++) items[rnd() % items.length]();
  if (rnd() % 3 === 0) body.rs(500).rs(0);   // 知らない群コード
  body.n(0, 8 * (rnd() % 3));
  const w = new W();
  w.n(0, rnd() % 8);
  const start = w.bits.length;
  w.bl(Math.ceil(body.bits.length / 8) + (rnd() % 4 === 0 ? -(rnd() % 6) : 0));
  w.bits.push(...body.bits);
  const u = new Uint8Array(Math.ceil(w.bits.length / 8) + 2);
  w.bits.forEach((x, i) => { if (x) u[i >> 3] |= 0x80 >> (i & 7); });
  return { u, start, n: w.bits.length };
}

describe.skipIf(!has)('図面のプロパティの XRECORD (0.10961)', () => {
  test('並びどおり・縮める・反転・乱数', async () => {
    const M = { ...(await import('./ref/dwg-ts/dwg-2000')), ...(await import('./ref/dwg-ts/dwg-2010')) };
    const RB = (await import('./ref/dwg-ts/dwg-base')).BaseDwgParser;
    const { DwgBitReader: RefReader } = await import('./ref/dwg-ts/dwg-bits');
    const N = { ...(await import('../../src/cad-engine/dwg/r2000')), ...(await import('../../src/cad-engine/dwg/r2010')) };
    const NB = (await import('../../src/cad-engine/dwg/base')).BaseDwgParser;
    const { DwgPos: DwgBitReader } = await import('../../src/cad-engine/dwg/kernel');   // 【変更 0.11001】DwgBitReader は本体から外した
    let seen: string[] = [];
    const s1 = vi.spyOn(RB, 'applyDwgProps').mockImplementation(((items: unknown) => { seen.push(JSON.stringify(items)); }) as any);
    const s2 = vi.spyOn(NB, 'applyDwgProps').mockImplementation(((items: unknown) => { seen.push(JSON.stringify(items)); }) as any);
    const parsers = new Map<any, any>();
    // 2 つの XRECORD (1 つ目は u1、2 つ目は u2) を順に見る。部品 (wasm) はバイト列ごとに 1 つ
    const one = (P: any, Rd: any, ver: number, objs: { u: Uint8Array; start: number; end: number }[], all: Uint8Array) => {
      let p = parsers.get(P);
      if (!p || p.objectsData !== all) { p = Object.create(P.prototype); p.objectsData = all; parsers.set(P, p); }
      Object.assign(p, { ver, textDecoder: null, xrecordHandles: objs.map((_, i) => BigInt(i + 1)), objectMap: new Map(objs.map((_, i) => [BigInt(i + 1), i])) });
      p.getObjectReaderAndType = (off: number) => { const o = objs[off]; const r = new Rd(all, 0, o.end); r.positionSet(o.start); return { type: 79, reader: r }; };
      p._objHead = () => {};
      seen = [];
      p._readDwgProps({});
      return JSON.stringify(seen);
    };
    const rnd = rng(11822);
    let used = 0;
    for (const ver of [15, 24]) {
      const P0 = ver <= 15 ? M.Dwg2000Parser : M.Dwg2010Parser, P1 = ver <= 15 ? N.Dwg2000Parser : N.Dwg2010Parser;
      for (let t = 0; t < 60; t++) {
        const a = xrec(ver >= 21, t % 4 !== 1, rnd), b = xrec(ver >= 21, true, rnd);
        // 2 つを 1 つのバイト列に並べる
        const all = new Uint8Array(a.u.length + b.u.length);
        all.set(a.u, 0); all.set(b.u, a.u.length);
        const bOff = a.u.length * 8;
        const cmp = (ea: number, eb: number, x: Uint8Array) => {
          const objs = [{ u: a.u, start: a.start, end: ea }, { u: b.u, start: bOff + b.start, end: bOff + eb }];
          const r0 = one(P0, RefReader, ver, objs, x), r1 = one(P1, DwgBitReader, ver, objs, x);
          expect(r1, `${ver} ${t} ${ea} ${eb}`).toBe(r0);
          if (r0 !== '[]') used++;
        };
        for (let e = a.n; e >= a.start; e -= 1 + (e % 5)) cmp(e, b.n, all);
        for (let e = b.n; e >= b.start; e -= 3) cmp(0, e, all);
        for (let k = 0; k < 30; k++) { const x = all.slice(), i = rnd() % (x.length * 8); x[i >> 3] ^= 0x80 >> (i & 7); cmp(a.n, b.n, x); }
        for (let k = 0; k < 10; k++) { const x = all.slice(), from = rnd() % x.length; for (let i = from; i < x.length; i++) x[i] = rnd() & 255; cmp(a.n, b.n, x); }
      }
    }
    s1.mockRestore(); s2.mockRestore();
    expect(used).toBeGreaterThan(500);
  }, 600000);
});
