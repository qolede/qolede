// dwg-ent-body.test.ts を、並べて走らせるために分けたもの。説明はそちらの先頭。
import { describe, expect, test } from 'vitest';
import { Dwg2000Parser } from '../../src/cad-engine/dwg/r2000';
import { Dwg2004Parser } from '../../src/cad-engine/dwg/r2004';
import { Dwg2007Parser } from '../../src/cad-engine/dwg/r2007';
import { Dwg2010Parser } from '../../src/cad-engine/dwg/r2010';
import { DwgPos } from '../../src/cad-engine/dwg/kernel';   // 【変更 0.11001】DwgBitReader は本体から外した
import { has, pick, show, make, mtextBits, leaderBits, mlineBits, mleaderBits } from './dwg-ent-body-lib';

describe.skipIf(!has)('MTEXT の後ろの欄 (0.10601)', () => {
  for (const ver of [15, 18, 21, 24, 32]) {
    test('版 ' + ver, async () => {
      const M = { ...(await import('./ref/dwg-ts/dwg-2000')), ...(await import('./ref/dwg-ts/dwg-2004')), ...(await import('./ref/dwg-ts/dwg-2007')), ...(await import('./ref/dwg-ts/dwg-2010')) };
      const { DwgBitReader: RefReader } = await import('./ref/dwg-ts/dwg-bits');
      const Ref = pick(M, ver), Now = pick({ Dwg2000Parser, Dwg2004Parser, Dwg2007Parser, Dwg2010Parser }, ver);
      let full = 0;
      for (const cm of [0, 3]) {
        const { u, n, sAt, sN } = mtextBits(ver, cm);
        const one = (P: any, Rd: any, end: number, send: number) => {
          const p = make(P, ver, u);
          const r = new Rd(u, 0, end), sr = new Rd(u, 0, send);
          sr.positionSet(sAt);
          p._pend = null;
          let ent: unknown;
          try { ent = p._entMtext({ r, type: 44, sr, info: {} }); } catch (e) { ent = 'E:' + (e as Error).message; }
          return show([ent, p._pend, r.position(), sr.position()]);
        };
        for (let end = 0; end <= n + 8; end++) {
          const send = end >= n ? sAt + sN : sAt + Math.min(sN, end);
          const a = one(Ref, RefReader, end, send), b = one(Now, DwgPos, end, send);
          expect(b, 'cm ' + cm + ' 終わり ' + end).toBe(a);
          if (end >= n && a.includes('"cols"')) full++;
        }
      }
      if (ver >= 32) expect(full).toBeGreaterThan(0);   // 段組みまで読めた場合を通した
    });
  }
});

describe.skipIf(!has)('LEADER・MLINE の並び (0.10662)', () => {
  for (const ver of [14, 15, 21, 24]) {
    test('版 ' + ver, async () => {
      const M = { ...(await import('./ref/dwg-ts/dwg-2000')), ...(await import('./ref/dwg-ts/dwg-2004')), ...(await import('./ref/dwg-ts/dwg-2007')), ...(await import('./ref/dwg-ts/dwg-2010')) };
      const { DwgBitReader: RefReader } = await import('./ref/dwg-ts/dwg-bits');
      const Ref = pick(M, ver), Now = pick({ Dwg2000Parser, Dwg2004Parser, Dwg2007Parser, Dwg2010Parser }, ver);
      let full = 0;
      const cases: [string, number, { u: Uint8Array; n: number }, boolean?][] = [['_entLeader', 45, leaderBits(ver, 0)], ['_entLeader', 45, leaderBits(ver, 8)], ['_entMline', 47, mlineBits()]];
      // 【追加 0.11541】引っかけ線: スプライン・注記の種類 1・2・向きの印 0・X の向きが Y だけ・最後の区間が X と平行・鈍角・長さ 0
      for (const at of [0, 8]) {
        for (const o of [{ path: 1 }, { ann: 1 }, { ann: 2 }, { ann: 3 }, { same: 0 }, { xd: [0, 1] }, { xd: [0, -2], last: [5, 9] }, { last: [9, 5] }, { last: [1, 4] }, { last: [5, 5] }, { xd: [0, 0] }, { last: [5 + Math.cos(Math.PI / 12), 5 + Math.sin(Math.PI / 12)], xd: [1, 0] }]) {
          cases.push(['_entLeader', 45, leaderBits(ver, at, o), true]);   // 終わりは読み切る所の前後だけ (全部縮めると時間がかかる)
        }
      }
      for (const [method, type, { u, n }, tail] of cases) {
        const one = (P: any, Rd: any, end: number) => {
          const p = make(P, ver, u);
          const r = new Rd(u, 0, end);
          r.preR2000 = ver <= 14;
          p._pend = null;
          let ent: unknown;
          try { ent = p[method]({ r, type, info: {} }); } catch (e) { ent = 'E:' + (e as Error).name + ':' + (e as Error).message; }
          return show([ent, p._pend, r.position()]);
        };
        for (let end = tail ? n - 8 : 0; end <= n + 8; end++) {
          const a = one(Ref, RefReader, end), b = one(Now, DwgPos, end);
          expect(b, method + ' 終わり ' + end).toBe(a);
          if (end >= n && a.includes('"kind"')) full++;
        }
      }
      expect(full).toBeGreaterThan(0);
    });
  }
});

describe.skipIf(!has)('MULTILEADER の並び (0.10721)', () => {
  for (const ver of [15, 18, 21, 24, 32]) {
    test('版 ' + ver, async () => {
      const M = { ...(await import('./ref/dwg-ts/dwg-2000')), ...(await import('./ref/dwg-ts/dwg-2004')), ...(await import('./ref/dwg-ts/dwg-2007')), ...(await import('./ref/dwg-ts/dwg-2010')) };
      const { DwgBitReader: RefReader } = await import('./ref/dwg-ts/dwg-bits');
      const Ref = pick(M, ver), Now = pick({ Dwg2000Parser, Dwg2004Parser, Dwg2007Parser, Dwg2010Parser }, ver);
      let full = 0;
      for (const block of [false, true]) {
        const { u, n, sAt, sN } = mleaderBits(ver, block);
        const one = (P: any, Rd: any, end: number, send: number) => {
          const p = make(P, ver, u);
          const r = new Rd(u, 0, end), sr = new Rd(u, 0, send);
          sr.positionSet(sAt);
          p._pend = null;
          let ent: unknown;
          try { ent = p._entMultiLeader({ r, type: 1004, sr, info: {} }); } catch (e) { ent = 'E:' + (e as Error).name + ':' + (e as Error).message; }
          return show([ent, p._pend, r.position(), sr.position()]);
        };
        for (let end = 0; end <= n + 8; end++) {
          const send = end >= n ? sAt + sN : sAt + Math.min(sN, end);
          const a = one(Ref, RefReader, end, send), b = one(Now, DwgPos, end, send);
          expect(b, (block ? 'ブロック' : '文字') + ' 終わり ' + end).toBe(a);
          if (end >= n && a.includes('"mleader"')) full++;
        }
      }
      expect(full).toBeGreaterThan(1);
    });
  }
});
