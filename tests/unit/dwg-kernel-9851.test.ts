// 【追加 0.9851】DWG のオブジェクトを開く所・図形の共通の見出し・共通のハンドルを計算の部品 (rust/kernels の dwg_obj.rs) に移した答え合わせ。
// 凍結した 0.9811 の TypeScript (tests/unit/ref/dwg-ts/) と、乱数で作ったバイト列の上の乱数の位置で、読んだ値・読み手の位置・止まったときの文・
// 控え (所有者・前後のリンク) が同じかを版ごとに比べる (R13・R14・R2000・R2004・R2007・R2010・R2013・R2018)。見本のファイルは要らない。
// 実物での比べは dwg-ref-compare.test.ts (環境変数 QD_DWG_SAMPLES)。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { Dwg2000Parser } from '../../src/cad-engine/dwg/r2000';
import { Dwg2004Parser } from '../../src/cad-engine/dwg/r2004';
import { Dwg2007Parser } from '../../src/cad-engine/dwg/r2007';
import { Dwg2010Parser } from '../../src/cad-engine/dwg/r2010';

const REF = path.resolve(__dirname, 'ref/dwg-ts/dwg-2000.ts');
// 版の数 → 読み手 (dwg.ts と同じ分け方)
const pick = (m: any, v: number) => v <= 15 ? m.Dwg2000Parser : v === 18 ? m.Dwg2004Parser : v === 21 ? m.Dwg2007Parser : m.Dwg2010Parser;
const has = fs.existsSync(REF);

// 小さな決まった乱数 (xorshift32)
function rng(seed: number) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s; }; }

const show = (x: unknown) => JSON.stringify(x, (_k, v) => typeof v === 'bigint' ? 'h' + v.toString(16) : v instanceof Uint8Array ? 'u8:' + Array.from(v).join(',') : v);
// 読み手は位置と終わりだけを見る (【変更 0.11001】本体の読み手は DwgPos になったので position() で見る)
const rd = (r: { position(): number; endBit: number } | null | undefined) => r ? [r.position(), r.endBit] : null;

function run(P: any, ver: number, data: Uint8Array, offs: number[], classMap?: Map<number, number>) {
  const p = Object.create(P.prototype);
  Object.assign(p, { ver, objectsData: data, data, objectMap: new Map(), textDecoder: null, classMap, _prev: 0n, _next: 0n });
  const out: string[] = [];
  for (const off of offs) {
    const row: unknown[] = [];
    try {
      const i = p.getObjectReaderAndType(off);
      row.push(i.type, rd(i.reader), rd(i.stringReader), rd(i.handleReader), i.start, i.ds, i.selfH, i.eed, i.dsAlreadyConsumed, i.selfHandleAndEedConsumed);
    } catch (e) { row.push('E1:' + (e as Error).message); }
    try {
      const o = p._openEntity(off);
      const { info: _i, r, sr, ...head } = o;
      row.push(head, rd(r), rd(sr), o.info.ds, o.info.eed);
      p._next = 7n; p._prev = 9n;
      try { const c = p._commonHandles(o); row.push(c.layerName, c.lineTypeName, rd(c.hr)); } catch (e) { row.push('E3:' + (e as Error).message, rd(o.info.handleReader)); }
      row.push(o.owner, o.rgb, p._next, p._prev, rd(r));
    } catch (e) { row.push('E2:' + (e as Error).message); }
    out.push(show(row));
  }
  return out;
}

describe.skipIf(!has)('DWG の共通の見出しを Rust に (0.9851)', () => {
  for (const ver of [12, 14, 15, 18, 21, 24, 27, 32]) {
    test('版 ' + ver, async () => {
      const R = { ...(await import('./ref/dwg-ts/dwg-2000')), ...(await import('./ref/dwg-ts/dwg-2004')), ...(await import('./ref/dwg-ts/dwg-2007')), ...(await import('./ref/dwg-ts/dwg-2010')) };
      const Ref = pick(R, ver), Now = pick({ Dwg2000Parser, Dwg2004Parser, Dwg2007Parser, Dwg2010Parser }, ver);
      let same = 0;
      for (let seed = 1; seed <= 6; seed++) {
        const r = rng(ver * 1000 + seed);
        const n = 1 << (10 + (seed % 4));   // 1〜8 KB
        const data = new Uint8Array(n);
        // 小さなオブジェクトが並ぶように、大きさ (MS) の語を時々置く。ほかは乱数 (0 の多い所も作る)
        for (let i = 0; i < n; i++) data[i] = seed % 3 === 0 && (r() & 3) === 0 ? 0 : r() & 0xFF;
        const offs: number[] = [];
        for (let k = 0; k < 2000; k++) {
          const o = r() % (n + 8);
          if (k % 3 === 0 && o + 2 < n) { const sz = 4 + (r() % 60); data[o] = sz & 0xFF; data[o + 1] = (sz >> 8) & 0x7F; }
          offs.push(o);
        }
        offs.push(-1, 1.5, n, n - 1, NaN as unknown as number);
        const cm = seed % 2 ? new Map([[500, 44], [501, 1], [502, 44]]) : undefined;
        const a = run(Ref, ver, data, offs, cm), b = run(Now, ver, data, offs, cm);
        for (let i = 0; i < a.length; i++) {
          expect(b[i], 'seed ' + seed + ' 位置 ' + offs[i]).toBe(a[i]);
          same++;
        }
      }
      expect(same).toBeGreaterThan(12000);
    });
  }
});
