// 【追加 0.11051】ブロックの展開の座標の変換の式 (rust/kernels の cad_geom.rs。呼ぶのは src/cad-engine/cad-geom.ts) の答え合わせ。
// 0.11004 までの post-process.ts の DocumentPostProcessor.bulgePoints・linearEllipse・textAffine (tests/unit/ref/post-geom-ts.ts に凍結) と、
// 乱数の入力 (NaN・無限大・-0・とても大きい値・小さい値を混ぜる) で、数がビットまで同じかを比べる。回数は KERNELS_FUZZ、種は KERNELS_SEED
import { describe, expect, test } from 'vitest';
import { bulgePoints, linearEllipse, textAffine } from '../../src/cad-engine/common/geom';
import { DocumentPostProcessor } from '../../src/cad-engine/common/post-process';
import { Point2D } from '../../src/cad-engine/common/model';
import { Ref } from './ref/post-geom-ts';

const N = Number(process.env.KERNELS_FUZZ || 3000);
const SEED = Number(process.env.KERNELS_SEED || 11828);
function rng(seed: number) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s; }; }
const show = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === 'number' ? (Object.is(x, -0) ? '-0' : String(x)) : x));
const SPECIAL = [0, -0, NaN, Infinity, -Infinity, 1, -1, 0.5, 1e-300, -1e-300, 1e300, -1e300, Math.PI, -Math.PI / 2, 90, 180, 1e-12, 2 ** 53];

describe('ブロックの展開の座標の変換の式 (0.11051)', () => {
  const rnd = rng(SEED);
  const num = () => { const r = rnd() % 10; return r < 3 ? SPECIAL[rnd() % SPECIAL.length] : r < 6 ? (rnd() % 2001 - 1000) / 8 : (rnd() / 2 ** 32 - 0.5) * 10 ** (rnd() % 12 - 4); };
  const pts = (p: Point2D[]) => p.map(q => [q.x, q.y]);
  test('textAffine', () => {
    for (let i = 0; i < N; i++) {
      const a = [num(), num(), num(), num(), num()] as const;
      expect(show(textAffine(...a)), show(a)).toBe(show(Ref.textAffine(...a)));
    }
  });
  test('linearEllipse', () => {
    for (let i = 0; i < N; i++) {
      const a = [num(), num(), num(), num(), num(), num(), num(), num(), num(), num()] as const;
      expect(show(linearEllipse(...a)), show(a)).toBe(show(Ref.linearEllipse(...a)));
    }
  });
  test('bulgePoints', () => {
    let arcs = 0;
    for (let i = 0; i < N; i++) {
      const n = rnd() % 7, closed = !!(rnd() & 1);
      const vs = Array.from({ length: n }, () => ({ point: new Point2D(num(), num()), bulge: rnd() % 3 ? num() : 0 }));
      const a = pts(bulgePoints(vs, closed)), b = pts(Ref.bulgePoints(vs, closed));
      if (a.length > n + 1) arcs++;
      expect(show(a), show([vs.map(v => [v.point.x, v.point.y, v.bulge]), closed])).toBe(show(b));
    }
    expect(arcs).toBeGreaterThan(N / 10);
  });
  test('DocumentPostProcessor からも同じ関数を呼ぶ', () => {
    expect(DocumentPostProcessor.bulgePoints).toBe(bulgePoints);
    expect(DocumentPostProcessor.linearEllipse).toBe(linearEllipse);
    expect(DocumentPostProcessor.textAffine).toBe(textAffine);
  });
});
