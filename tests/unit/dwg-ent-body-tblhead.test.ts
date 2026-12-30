// dwg-ent-body.test.ts を、並べて走らせるために分けたもの。説明はそちらの先頭。
import { describe, expect, test } from 'vitest';
import { Dwg2000Parser } from '../../src/cad-engine/dwg/r2000';
import { Dwg2004Parser } from '../../src/cad-engine/dwg/r2004';
import { Dwg2007Parser } from '../../src/cad-engine/dwg/r2007';
import { Dwg2010Parser } from '../../src/cad-engine/dwg/r2010';
import { DwgPos } from '../../src/cad-engine/dwg/kernel';   // 【変更 0.11001】DwgBitReader は本体から外した
import { has, pick, N, rng, show, make } from './dwg-ent-body-lib';

// 【追加 0.10891】表のオブジェクトの共通の見出し (_objHead) を、乱数の位置・読み済みの印の組み合わせごとに凍結した TypeScript と比べる
describe.skipIf(!has)('表のオブジェクトの見出し (0.10891)', () => {
  for (const ver of [14, 15, 18, 21, 24, 27, 32]) {
    test('版 ' + ver, async () => {
      const M = { ...(await import('./ref/dwg-ts/dwg-2000')), ...(await import('./ref/dwg-ts/dwg-2004')), ...(await import('./ref/dwg-ts/dwg-2007')), ...(await import('./ref/dwg-ts/dwg-2010')) };
      const { DwgBitReader: RefReader } = await import('./ref/dwg-ts/dwg-bits');
      const Ref = pick(M, ver), Now = pick({ Dwg2000Parser, Dwg2004Parser, Dwg2007Parser, Dwg2010Parser }, ver);
      let same = 0;
      for (let seed = 1; seed <= 4; seed++) {
        const rnd = rng(ver * 131 + seed);
        const n = 512 << seed, data = new Uint8Array(n);
        // 種 2・3 は 0 が多い (拡張データの数が小さく、続きまで読める)
        for (let i = 0; i < n; i++) data[i] = (seed === 2 || seed === 3) && (rnd() % 4) ? 0 : rnd() & 0xFF;
        for (let k = 0; k < N; k++) {
          const pos = rnd() % (n * 8), end = (rnd() & 3) === 0 ? pos + (rnd() % 200) : n * 8, flags = rnd() & 3;
          const one = (P: any, Rd: any) => {
            const p = make(P, ver, data), r = new Rd(data, 0, end);
            r.positionSet(pos);
            const info: any = { reader: r, dsAlreadyConsumed: !!(flags & 1), selfHandleAndEedConsumed: !!(flags & 2), ds: 7 };
            let out: unknown;
            try { out = p._objHead(info); } catch (e) { out = 'E:' + (e as Error).name + ':' + (e as Error).message; }
            return show([out, info.ds, r.position()]);
          };
          expect(one(Now, DwgPos), '種 ' + seed + ' 位置 ' + pos + ' 旗 ' + flags).toBe(one(Ref, RefReader));
          same++;
        }
      }
      expect(same).toBe(4 * N);
    });
  }
});
