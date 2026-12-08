// 【追加 0.1596】rust/kernels (WebAssembly) の C2C (最も近い点との距離) と面 (TIN) との差が、0.1595 までの TypeScript
// (tests/unit/ref/point-compare-ts.ts に凍結) と 1 ビットも違わないことを、でたらめな点群・面で確かめる (数でない座標も混ぜる)。
import { describe, expect, test } from 'vitest';
import { NearIndex, TinIndex, c2cRange, cellOrder, surfaceDiffRange } from '../../src/app/formats/points/point-compare';
import * as T from './ref/point-compare-ts';

let seed = 1596;
const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
const cloud = (n: number, w: number, bad = false) => {
  const p = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { p[i * 3] = rnd() * w; p[i * 3 + 1] = rnd() * w * 0.7; p[i * 3 + 2] = Math.sin(i) * 3 + rnd(); }
  if (bad) { p[3] = NaN; p[7] = Infinity; p[11] = NaN; p[15] = -Infinity; p[18] = 1e30; }
  return p;
};
const same = (a: Float32Array, b: Float32Array) => Buffer.from(a.buffer).equals(Buffer.from(b.buffer));

describe('kernels の C2C', () => {
  test('でたらめな点群どうし (升の大きさ・最大距離・隠した点・升の順を変えて)', () => {
    for (let round = 0; round < 12; round++) {
      const ref = cloud(3000 + round * 500, 40), my = cloud(4000, 46, round % 2 === 1);
      const org = [1000 + round, 2000, 50], myOrg = [1000 + round * 0.37, 2000.5, 49];
      const cell = [0.5, 1, 2.5, 7][round % 4], use = round % 3 === 0 ? (i: number) => i % 5 !== 0 : null;
      const a = new NearIndex(ref, ref.length / 3, org, cell, use), b = new T.NearIndex(ref, ref.length / 3, org, cell, use);
      for (const maxDist of [1, cell * 10, 30]) {
        const order = round % 2 ? cellOrder(my, my.length / 3, a.cell) : undefined;
        const oa = new Float32Array(my.length / 3), ob = new Float32Array(my.length / 3);
        for (let i = 0; i < oa.length; i += 1000) {
          c2cRange(my, myOrg, a, maxDist, oa, i, Math.min(oa.length, i + 1000), order);
          T.c2cRange(my, myOrg, b, maxDist, ob, i, Math.min(ob.length, i + 1000), order);
        }
        expect(same(oa, ob), `round ${round} maxDist ${maxDist}`).toBe(true);
      }
      for (let t = 0; t < 200; t++) {
        const X = 1000 + rnd() * 50 - 5, Y = 2000 + rnd() * 40 - 5, Z = 50 + rnd() * 6 - 3;
        expect(Object.is(a.nearest(X, Y, Z, 5), b.nearest(X, Y, Z, 5))).toBe(true);
      }
      expect(Object.is(a.nearest(NaN, 1, 1, 5), b.nearest(NaN, 1, 1, 5))).toBe(true);
    }
  });
  test('点の無い索引', () => {
    const e = new NearIndex(new Float32Array(0), 0, [0, 0, 0], 1), out = new Float32Array(2);
    c2cRange(new Float32Array(6), [0, 0, 0], e, 5, out, 0, 2);
    expect(Array.from(out)).toEqual([3e38, 3e38].map(v => Math.fround(v)));
  });
});

describe('kernels の面 (TIN) との差', () => {
  // 格子の点を三角形にした面 (ところどころ高さの無い点・つぶれた三角形も)
  const tin = (nx: number, ny: number, s: number) => {
    const pts = new Float64Array((nx + 1) * (ny + 1) * 3), tri: number[] = [];
    for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) { const k = (j * (nx + 1) + i) * 3; pts[k] = 5000 + i * s + rnd() * s * 0.3; pts[k + 1] = 8000 + j * s; pts[k + 2] = 10 + Math.cos(i) + rnd(); }
    pts[5] = NaN;
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const a = j * (nx + 1) + i, b = a + 1, c = a + nx + 1, d = c + 1; tri.push(a, b, d, a, d, c); }
    tri.push(0, 0, 1);
    return { pts, tri: Uint32Array.from(tri) };
  };
  test('でたらめな点で、向きの入れ替え・升の順も', () => {
    for (let round = 0; round < 8; round++) {
      const { pts, tri } = tin(30 + round * 7, 25, 2 + round * 0.3);
      const a = new TinIndex(pts, tri), b = new T.TinIndex(pts, tri);
      const my = cloud(20000, 90, round % 2 === 0), org = round % 2 ? [8000, 5000, 9] : [5000, 8000, 9], flip = round % 2 === 1;
      const order = round % 3 ? cellOrder(my, my.length / 3, a.cell, flip) : undefined;
      const oa = new Float32Array(my.length / 3), ob = new Float32Array(my.length / 3);
      for (let i = 0; i < oa.length; i += 7000) {
        surfaceDiffRange(my, org, a, flip, oa, i, Math.min(oa.length, i + 7000), order);
        T.surfaceDiffRange(my, org, b, flip, ob, i, Math.min(ob.length, i + 7000), order);
      }
      expect(same(oa, ob), 'round ' + round).toBe(true);
      // 向きの見分けに残した TypeScript の zAt と、部品の tin_z も同じ
      const k = a.kernel();
      for (let t = 0; t < 500; t++) { const x = 4990 + rnd() * 120, y = 7990 + rnd() * 80; expect(Object.is(k.tin_z(x, y), b.zAt(x, y))).toBe(true); }
    }
  });
});
