// 【追加 0.11252】点群どうしの比べ (HeightGrid の升分け・高さを引く・点ごとの差・NearIndex の升分け・空の升の距離・土量) を rust/kernels/src/pts_cmp.rs にした。
// 0.11281 の TypeScript (tests/unit/ref/point-compare-11252-ts.ts に凍結) と、乱数の点群・升の大きさ・見せる印で比べる。
// 数でない座標 (NaN) は HeightGrid と土量で入れて比べる。無限大の座標は、前の TypeScript が終わらなかった (升を広げ続ける・周りの升を数え続ける) ので入れない
import { describe, expect, test } from 'vitest';
import { HeightGrid, NearIndex, cloudDiffRange, emptyDistance, volumeBetween } from '../../src/app/formats/points/point-compare';
import * as R from './ref/point-compare-11252-ts';

let seed = Number(process.env.KERNELS_SEED || 20261221);
const r = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
const ri = (n: number) => Math.floor(r() * n);
const N = Number(process.env.KERNELS_FUZZ || 300);
const same = (a: ArrayLike<number>, b: ArrayLike<number>, what: string, info: unknown) => expect(Array.from(a), what + ' ' + JSON.stringify(info)).toEqual(Array.from(b));
const sameNum = (a: number, b: number, what: string, info: unknown) => expect(Object.is(a, b) || (a === b), what + ' ' + a + ' vs ' + b + ' ' + JSON.stringify(info)).toBe(true);

function cloud(nan: boolean, anyCell = true) {
  const n = ri(80) + (r() < 0.1 ? 0 : 1), span = [3, 50, 2000][ri(3)], pos = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    pos[i * 3] = (r() - 0.5) * span; pos[i * 3 + 1] = (r() - 0.5) * span; pos[i * 3 + 2] = (r() - 0.5) * 10;
    if (nan && r() < 0.03) pos[i * 3 + ri(3)] = NaN;
  }
  const org = [1000 + ri(5000), 2000 + ri(5000), r() * 100], cell = (anyCell ? [0.5, 1, 0.1, 5, 0, -1, 1e-4] : [0.5, 1, 0.1, 5, 1e-4])[ri(anyCell ? 7 : 5)];
  const hid = r() < 0.5 ? null : new Set<number>(Array.from({ length: ri(30) }, () => ri(Math.max(1, n))));
  return { n, pos, org, cell, shown: hid ? (k: number) => !hid.has(k) : null, mc: [200000, 20, 5000][ri(3)] };
}

describe('点群どうしの比べを rust/kernels に (0.11252)', () => {
  test('HeightGrid の升分け・高さを引く・点ごとの差が同じ', () => {
    for (let t = 0; t < N; t++) {
      const c = cloud(true);
      const a = new R.HeightGrid(c.pos, c.n, c.org, c.cell, c.shown, c.mc), b = new HeightGrid(c.pos, c.n, c.org, c.cell, c.shown, c.mc);
      const info = { n: c.n, org: c.org, cell: c.cell, mc: c.mc, pos: Array.from(c.pos) };
      expect([b.i0, b.j0, b.nx, b.ny, b.cell], JSON.stringify(info)).toEqual([a.i0, a.j0, a.nx, a.ny, a.cell]);
      same(b.sum, a.sum, 'sum', info); same(b.cnt, a.cnt, 'cnt', info);
      for (let q = 0; q < (c.cell === 0 ? 0 : 40); q++) {   // 升の大きさ 0 の升で周りを数える前の TypeScript は終わらなかった
        const x = c.org[0] + (r() - 0.5) * 100, y = c.org[1] + (r() - 0.5) * 100;
        const xq = r() < 0.05 ? NaN : x, yq = r() < 0.05 ? NaN : y;
        sameNum(b.zAt(xq, yq), a.zAt(xq, yq), 'zAt', { xq, yq, ...info });
        sameNum(b.zNear(xq, yq), a.zNear(xq, yq), 'zNear', { xq, yq, ...info });
        sameNum(b.zSmooth(xq, yq), a.zSmooth(xq, yq), 'zSmooth', { xq, yq, ...info });
      }
      if (c.cell === 0) continue;
      const m = ri(60) + 1, qp = new Float32Array(m * 3);
      for (let i = 0; i < qp.length; i++) qp[i] = (r() - 0.5) * 60;
      const oa = new Float32Array(m), ob = new Float32Array(m);
      R.cloudDiffRange(qp, c.org, a, oa, 0, m); cloudDiffRange(qp, c.org, b, ob, 0, m);
      same(ob, oa, 'diff', info);
    }
  });
  test('NearIndex の升分け・空の升の距離が同じ', () => {
    for (let t = 0; t < N; t++) {
      const c = cloud(false, false);   // 升の大きさが 0 以下なのは、前の TypeScript が終わらなかった
      const a = new R.NearIndex(c.pos, c.n, c.org, c.cell, c.shown, c.mc), b = new NearIndex(c.pos, c.n, c.org, c.cell, c.shown, c.mc);
      const info = { n: c.n, org: c.org, cell: c.cell, mc: c.mc, pos: Array.from(c.pos) };
      expect([b.i0, b.j0, b.nx, b.ny, b.cell], JSON.stringify(info)).toEqual([a.i0, a.j0, a.nx, a.ny, a.cell]);
      same(b.start, a.start, 'start', info); same(b.items, a.items, 'items', info); same(b.xyz, a.xyz, 'xyz', info); same(b.empty, a.empty, 'empty', info);
      // 近い点の探し方 (部品) も同じ
      for (let q = 0; q < 10; q++) {
        const X = c.org[0] + (r() - 0.5) * 40, Y = c.org[1] + (r() - 0.5) * 40, Z = c.org[2] + (r() - 0.5) * 10;
        sameNum(b.nearest(X, Y, Z, 3), a.nearest(X, Y, Z, 3), 'nearest', info);
      }
    }
    for (let t = 0; t < N; t++) {
      const nx = ri(9) + 1, ny = ri(9) + 1, st = new Uint32Array(nx * ny + 1);
      for (let k = 0; k < nx * ny; k++) st[k + 1] = st[k] + (r() < 0.2 ? 1 + ri(3) : 0);
      same(emptyDistance(st, nx, ny), R.emptyDistance(st, nx, ny), 'emptyDistance', { nx, ny });
    }
  });
  test('土量が同じ', () => {
    for (let t = 0; t < N; t++) {
      const c = cloud(true), diff = new Float32Array(c.n);
      for (let i = 0; i < c.n; i++) diff[i] = r() < 0.2 ? 3e38 : r() < 0.02 ? NaN : (r() - 0.5) * 0.5;
      const cell = c.cell > 0 ? c.cell : 1;
      const info = { n: c.n, org: c.org, cell, mc: c.mc, pos: Array.from(c.pos), diff: Array.from(diff) };
      let a: ReturnType<typeof R.volumeBetween>;
      try { a = R.volumeBetween(c.pos, c.n, c.org, cell, c.shown, diff, c.mc); } catch (e) { console.log('ref threw', String(e), JSON.stringify({ n: c.n, cell, mc: c.mc, org: c.org })); continue; }
      const b = volumeBetween(c.pos, c.n, c.org, cell, c.shown, diff, c.mc);
      for (const key of Object.keys(a) as (keyof typeof a)[]) sameNum(b[key], a[key], String(key), info);
    }
  });
});
