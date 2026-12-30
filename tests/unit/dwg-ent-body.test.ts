// 【追加 DWG を Rust へ 段 2 (0.9871)】図形ごとの本体の読みを計算の部品 (rust/kernels の dwg_ent.rs) に移した答え合わせ。
// 凍結した TypeScript (tests/unit/ref/dwg-ts/、0.9840 と同じ中身) の _entLine などと、乱数のバイト列の上の乱数の位置・終わりで、
// 作った図形・読み手の位置・止まったときの文が同じかを版ごとに比べる (R13・R14・R2000・R2004・R2007・R2010・R2013・R2018)。
// 段ごとに、移した種類を dwg-ent-body-lib.ts の KINDS に足す。このファイルは時間がかかるので、並びの比べは -hatch・-note・-etc・-tblhead に分けた。実物での比べは dwg-ref-compare.test.ts (環境変数 QD_DWG_SAMPLES)。
import { describe, expect, test } from 'vitest';
import { Dwg2000Parser } from '../../src/cad-engine/dwg/r2000';
import { Dwg2004Parser } from '../../src/cad-engine/dwg/r2004';
import { Dwg2007Parser } from '../../src/cad-engine/dwg/r2007';
import { Dwg2010Parser } from '../../src/cad-engine/dwg/r2010';
import { DwgPos } from '../../src/cad-engine/dwg/kernel';   // 【変更 0.11001】DwgBitReader は本体から外した
import { has, pick, N, ONLY, KINDS, rng, show, make, run, W, splineBits, hatchBits, hatchEdgeBits } from './dwg-ent-body-lib';

describe.skipIf(!has)('DWG の図形ごとの本体を Rust に (0.9871〜)', () => {
  for (const ver of [12, 14, 15, 18, 21, 24, 27, 32]) {
    test('版 ' + ver, async () => {
      const M = { ...(await import('./ref/dwg-ts/dwg-2000')), ...(await import('./ref/dwg-ts/dwg-2004')), ...(await import('./ref/dwg-ts/dwg-2007')), ...(await import('./ref/dwg-ts/dwg-2010')) };
      const { DwgBitReader: RefReader } = await import('./ref/dwg-ts/dwg-bits');
      const Ref = pick(M, ver), Now = pick({ Dwg2000Parser, Dwg2004Parser, Dwg2007Parser, Dwg2010Parser }, ver);
      let same = 0;
      for (const [type, method] of KINDS) {
        if (ONLY && !ONLY.has(type)) continue;
        for (let seed = 1; seed <= 4; seed++) {
          const r = rng(ver * 7919 + type * 31 + seed);
          const n = 256 << seed;
          const data = new Uint8Array(n);
          // 種 1: 乱数、2: 0 が多い、3: 0xFF が多い (NaN・無限大)、4: 短い区画で終わりを越える
          for (let i = 0; i < n; i++) data[i] = seed === 2 && (r() & 1) ? 0 : seed === 3 && (r() & 1) ? 0xFF : r() & 0xFF;
          const at: [number, number][] = [];
          for (let k = 0; k < N; k++) {
            const pos = r() % (n * 8);
            const end = seed === 4 ? pos + (r() % 300) : (r() & 7) === 0 ? pos + (r() % 200) : n * 8;
            at.push([pos, end]);
          }
          at.push([n * 8, n * 8], [n * 8 - 1, n * 8], [0, 0]);
          const a = run(make(Ref, ver, data), RefReader, ver, method, type, data, at);
          const b = run(make(Now, ver, data), DwgPos, ver, method, type, data, at);
          for (let i = 0; i < a.length; i++) { expect(b[i], method + ' 種 ' + seed + ' 位置 ' + at[i]).toBe(a[i]); same++; }
        }
      }
      expect(same).toBeGreaterThan((ONLY ? KINDS.filter(k => ONLY.has(k[0])).length : KINDS.length) * 4 * N);
    });
  }
});

describe.skipIf(!has)('SPLINE の場合 1・2 (0.10642)', () => {
  for (const ver of [14, 15, 24, 27, 32]) {
    test('版 ' + ver, async () => {
      const M = { ...(await import('./ref/dwg-ts/dwg-2000')), ...(await import('./ref/dwg-ts/dwg-2004')), ...(await import('./ref/dwg-ts/dwg-2007')), ...(await import('./ref/dwg-ts/dwg-2010')) };
      const { DwgBitReader: RefReader } = await import('./ref/dwg-ts/dwg-bits');
      const Ref = pick(M, ver), Now = pick({ Dwg2000Parser, Dwg2004Parser, Dwg2007Parser, Dwg2010Parser }, ver);
      let full = 0;
      for (const [sc, fl, kp] of [[1, 0, 0], [2, 0, 0], [2, 5, 1], [1, 0, 15], [2, 4, 2]]) {
        const { u, n } = splineBits(ver, sc, fl, kp);
        const one = (P: any, Rd: any, end: number) => {
          const p = make(P, ver, u);
          const r = new Rd(u, 0, end);
          r.preR2000 = ver <= 14;
          let ent: unknown;
          try { ent = p._entSpline({ r, type: 36, info: {} }); } catch (e) { ent = 'E:' + (e as Error).name + ':' + (e as Error).message; }
          return show([ent, r.position()]);
        };
        for (let end = 0; end <= n + 8; end++) {
          const a = one(Ref, RefReader, end), b = one(Now, DwgPos, end);
          expect(b, '場合 ' + sc + ' 旗 ' + fl + ' 終わり ' + end).toBe(a);
          if (end >= n && !a.startsWith('"E:')) full++;
        }
      }
      expect(full).toBeGreaterThan(0);
    });
  }
});

// 【追加 0.11222】模様の線の間隔・角度 (度)・使えるかの見分けを dwg_ent.rs の hatch_pattern に移した答え合わせ。乱数の模様の定義
// (角度・尺度 0 と非数・ずれ・破線・無限・非数、線の組 0〜4) で、凍結した TypeScript と同じハッチングになるか。KERNELS_FUZZ で回数
describe.skipIf(!has)('HATCH の模様の間隔と角度 (0.11222)', () => {
  test('乱数の模様の定義', async () => {
    const M = { ...(await import('./ref/dwg-ts/dwg-2000')), ...(await import('./ref/dwg-ts/dwg-2004')) };
    const { DwgBitReader: RefReader } = await import('./ref/dwg-ts/dwg-bits');
    let seed = Number(process.env.KERNELS_SEED || 11844) >>> 0;
    const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed >>> 8; };
    const VAL = [0, -0, 1, -1, 0.5, 2, 1e-300, 1e300, Math.PI / 2, Math.PI, -Math.PI / 4, 1e16, NaN, Infinity, -Infinity, 3.175, 1 / 3];
    const val = () => (rnd() % 3 === 0 ? VAL[rnd() % VAL.length] : (rnd() / 2 ** 24 - 0.5) * 20);
    const N = Number(process.env.KERNELS_FUZZ || 400);
    let lines = 0, spaced = 0;
    for (let i = 0; i < N; i++) {
      const ver = rnd() % 2 ? 15 : 18;
      const nl = rnd() % 5, ds: number[][] = [];
      const patW = (w: W) => {
        w.bd(val()).bd(rnd() % 4 === 0 ? VAL[rnd() % 2 ? 0 : 12] : val()).b(rnd() % 2).bs(nl);
        for (let k = 0; k < nl; k++) {
          w.bd(val()).bd(val()).bd(val()).bd(val()).bd(val());
          const nd = rnd() % 4; w.bs(nd);
          for (let j = 0; j < nd; j++) w.bd(val());
          ds.push([nd]);
        }
      };
      const { u, n, sAt, sN } = hatchBits(ver, false, rnd() % 3, patW);
      const one = (P: any, Rd: any) => {
        const p = make(P, ver, u);
        const r = new Rd(u, 0, n), sr = new Rd(u, 0, sAt + sN);
        sr.positionSet(sAt);
        let ent: any;
        try { ent = p._entHatch({ r, type: 78, sr, info: {} }); } catch (e) { ent = 'E:' + (e as Error).name + ':' + (e as Error).message; }
        return { ent, s: show([ent, r.position(), sr.position()]) };
      };
      const Ref = ver === 15 ? M.Dwg2000Parser : M.Dwg2004Parser, Now = ver === 15 ? Dwg2000Parser : Dwg2004Parser;
      const a = one(Ref, RefReader), b = one(Now, DwgPos);
      expect(b.s, '#' + i).toBe(a.s);
      const h = a.ent && (a.ent.entity || a.ent);
      if (h && h.patLines) lines += h.patLines.length;
      if (h && h.patternSpacing && Number.isFinite(h.patternSpacing)) spaced++;
    }
    expect(lines).toBeGreaterThan(N / 2);
  });
});

describe.skipIf(!has)('ハッチングの境界の辺を点に (0.11002)', () => {
  for (const ver of [15, 18, 24]) {
    test('版 ' + ver, async () => {
      const M = { ...(await import('./ref/dwg-ts/dwg-2000')), ...(await import('./ref/dwg-ts/dwg-2004')), ...(await import('./ref/dwg-ts/dwg-2007')), ...(await import('./ref/dwg-ts/dwg-2010')) };
      const { DwgBitReader: RefReader } = await import('./ref/dwg-ts/dwg-bits');
      const Ref = pick(M, ver), Now = pick({ Dwg2000Parser, Dwg2004Parser, Dwg2007Parser, Dwg2010Parser }, ver);
      const rnd = rng(11825 + ver);
      let pts = 0;
      for (let i = 0; i < 300; i++) {
        const { u, n, sAt, sN } = hatchEdgeBits(ver, rnd);
        const one = (P: any, Rd: any) => {
          const p = make(P, ver, u);
          const r = new Rd(u, 0, n + 64), sr = new Rd(u, 0, sAt + sN);
          sr.positionSet(sAt);
          let ent: any;
          try { ent = p._entHatch({ r, type: 78, sr, info: {} }); } catch (e) { ent = 'E:' + (e as Error).name + ':' + (e as Error).message; }
          return { s: show([ent, r.position(), sr.position()]), k: ent && ent.boundaries ? ent.boundaries().reduce((a: number, l: unknown[]) => a + l.length, 0) : 0 };
        };
        const a = one(Ref, RefReader), b = one(Now, DwgPos);
        expect(b.s, '回 ' + i).toBe(a.s);
        pts += a.k;
      }
      expect(pts).toBeGreaterThan(3000);
    });
  }
});
