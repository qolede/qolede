// 【追加 0.11521】列・行に並べる挿入 (DXF の配列の INSERT・DWG の MINSERT) の挿入点の計算を rust/kernels の cad_geom.rs (cad_minsert) に移した
//   答え合わせ。凍結した前の TypeScript (tests/unit/ref/minsert-ts.ts) と乱数の値 (列・行 0・1・1,024 を超える・NaN・無限大、向き・間隔の
//   -0・NaN・大きな値) で、挿入点が -0 と NaN まで同じか比べる。KERNELS_FUZZ で回数、KERNELS_SEED で種
import { describe, expect, test } from 'vitest';
import { minsertPoints } from '../../src/cad-engine/common/geom';
import { dwgMinsertTs, dxfArrayTs } from './ref/minsert-ts';

const N = Number(process.env.KERNELS_FUZZ || 1500);
let seed = Number(process.env.KERNELS_SEED || 11521) >>> 0;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed >>> 8; };
const pick = <T,>(a: readonly T[]): T => a[rnd() % a.length];
const fr = () => rnd() / 2 ** 24;
const ODD = [0, -0, NaN, Infinity, -Infinity, 1e300, -1e-300, 1e20];
const num = (s = 100) => (rnd() % 15 === 0 ? pick(ODD) : rnd() % 5 === 0 ? (rnd() % 9) - 4 : (fr() - 0.5) * 2 * s);
const cnt = () => rnd() % 12 === 0 ? pick([NaN, Infinity, -3, 0, 1025, 2000, 2.5]) : rnd() % 6;
const ser = (a: ArrayLike<number>[]) => a.map(p => Array.from(p, v => Object.is(v, -0) ? '-0' : String(v)).join(',')).join(';');
const pairs = (F: Float64Array) => { const o: number[][] = []; for (let i = 0; i < F.length; i += 2) o.push([F[i], F[i + 1]]); return o; };

describe('列・行に並べる挿入の挿入点 (0.11521)', () => {
  test('DXF の配列の INSERT・DWG の MINSERT', () => {
    for (let i = 0; i < N; i++) {
      const x = num(), y = num(), rot = rnd() % 6 === 0 ? pick([0, 90, 180, -0, NaN]) : num(400), dx = num(20), dy = num(20);
      const cols = cnt(), rows = cnt();
      if (cols * rows > 50000 && Number.isFinite(cols * rows)) continue;
      const g = [1, x, y, 1, 1, rot, -1, cols, rows, dx, dy];
      const got = ser(pairs(minsertPoints(x, y, rot, dx, dy, cols, rows)));
      expect(got, `${i}`).toBe(ser(dxfArrayTs(g)));
      const c2 = Math.max(1, cols || 0), r2 = Math.max(1, rows || 0);
      if (c2 * r2 > 50000) continue;
      expect(ser(pairs(minsertPoints(x, y, rot, dx, dy, c2, r2))), `${i}`).toBe(ser(dwgMinsertTs({ x, y }, rot, dx, dy, c2, r2)));
    }
  });
  test('1,024 で打ち切る', () => {
    expect(minsertPoints(0, 0, 30, 1, 1, 5000, 2).length).toBe(1024 * 2 * 2);
    expect(ser(pairs(minsertPoints(1, 2, 30, 3, 4, 1100, 3)))).toBe(ser(dxfArrayTs([1, 1, 2, 1, 1, 30, -1, 1100, 3, 3, 4])));
  });
});
