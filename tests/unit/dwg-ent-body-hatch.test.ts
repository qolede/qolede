// dwg-ent-body.test.ts を、並べて走らせるために分けたもの。説明はそちらの先頭。
import { describe, expect, test } from 'vitest';
import { Dwg2000Parser } from '../../src/cad-engine/dwg/r2000';
import { Dwg2004Parser } from '../../src/cad-engine/dwg/r2004';
import { Dwg2007Parser } from '../../src/cad-engine/dwg/r2007';
import { Dwg2010Parser } from '../../src/cad-engine/dwg/r2010';
import { DwgPos } from '../../src/cad-engine/dwg/kernel';   // 【変更 0.11001】DwgBitReader は本体から外した
import { has, pick, show, make, hatchBits, mpolygonBits } from './dwg-ent-body-lib';

describe.skipIf(!has)('HATCH の並び (0.10722)', () => {
  for (const ver of [15, 18, 21, 24, 32]) {
    test('版 ' + ver, async () => {
      const M = { ...(await import('./ref/dwg-ts/dwg-2000')), ...(await import('./ref/dwg-ts/dwg-2004')), ...(await import('./ref/dwg-ts/dwg-2007')), ...(await import('./ref/dwg-ts/dwg-2010')) };
      const { DwgBitReader: RefReader } = await import('./ref/dwg-ts/dwg-bits');
      const Ref = pick(M, ver), Now = pick({ Dwg2000Parser, Dwg2004Parser, Dwg2007Parser, Dwg2010Parser }, ver);
      let full = 0;
      for (const [solid, hs] of [[false, 0], [true, 0], [false, 1]] as [boolean, number][]) {
        const { u, n, sAt, sN } = hatchBits(ver, solid, hs);
        const one = (P: any, Rd: any, end: number, send: number) => {
          const p = make(P, ver, u);
          const r = new Rd(u, 0, end), sr = new Rd(u, 0, send);
          sr.positionSet(sAt);
          let ent: unknown;
          try { ent = p._entHatch({ r, type: 78, sr, info: {} }); } catch (e) { ent = 'E:' + (e as Error).name + ':' + (e as Error).message; }
          return show([ent, r.position(), sr.position()]);
        };
        for (let end = 0; end <= n + 8; end++) {
          const send = end >= n ? sAt + sN : sAt + Math.min(sN, end);
          const a = one(Ref, RefReader, end, send), b = one(Now, DwgPos, end, send);
          expect(b, (solid ? '塗り' : '模様') + ' 方式 ' + hs + ' 終わり ' + end).toBe(a);
          if (end >= n && !a.startsWith('"E:')) full++;
        }
      }
      expect(full).toBeGreaterThan(2);
    }, 300000);   // 【変更 0.12471】1 つ 20〜30 秒かかり、全試験の中では 60 秒を超えて時間切れになることがあった
  }
});

describe.skipIf(!has)('MPOLYGON の並び (0.10723)', () => {
  for (const ver of [15, 18, 21, 24]) {
    test('版 ' + ver, async () => {
      const M = { ...(await import('./ref/dwg-ts/dwg-2000')), ...(await import('./ref/dwg-ts/dwg-2004')), ...(await import('./ref/dwg-ts/dwg-2007')), ...(await import('./ref/dwg-ts/dwg-2010')) };
      const { DwgBitReader: RefReader } = await import('./ref/dwg-ts/dwg-bits');
      const Ref = pick(M, ver), Now = pick({ Dwg2000Parser, Dwg2004Parser, Dwg2007Parser, Dwg2010Parser }, ver);
      let full = 0;
      for (const solid of [false, true]) {
        const { u, n, sAt, sN } = mpolygonBits(ver, solid);
        const one = (P: any, Rd: any, end: number, send: number) => {
          const p = make(P, ver, u);
          const r = new Rd(u, 0, end), sr = new Rd(u, 0, send);
          sr.positionSet(sAt);
          p._pend = null;
          let ent: unknown;
          try { ent = p._entMPolygon({ r, type: 1006, sr, info: {} }); } catch (e) { ent = 'E:' + (e as Error).name + ':' + (e as Error).message; }
          return show([ent, p._pend, r.position(), sr.position()]);
        };
        for (let end = 0; end <= n + 8; end++) {
          const send = end >= n ? sAt + sN : sAt + Math.min(sN, end);
          const a = one(Ref, RefReader, end, send), b = one(Now, DwgPos, end, send);
          expect(b, (solid ? '塗り' : '模様') + ' 終わり ' + end).toBe(a);
          if (end >= n && !a.startsWith('"E:')) full++;
        }
      }
      expect(full).toBeGreaterThan(1);
    });
  }
});
