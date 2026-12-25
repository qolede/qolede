// 【追加 0.11251】点群と面の比べの前処理 (TIN の升分け・面の描く形・差の集計・点を升の順に) を rust/kernels/src/pts_cmp.rs にした。
// 0.11242 の TypeScript (tests/unit/ref/point-compare-11251-ts.ts に凍結) と、乱数の面・点 (NaN・無限大・範囲外の番号・小数の長さを含む) で比べる
import { describe, expect, test } from 'vitest';
import { TinIndex, cellOrder, diffStats, surfaceMesh } from '../../src/app/formats/points/point-compare';
import { RefTin, cellOrder as refOrder, diffStats as refStats, surfaceMesh as refMesh } from './ref/point-compare-11251-ts';

let seed = Number(process.env.KERNELS_SEED || 20261220);
const r = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
const ri = (n: number) => Math.floor(r() * n);
const N = Number(process.env.KERNELS_FUZZ || 300);
const odd = [NaN, Infinity, -Infinity, 1e300, -0, 0];
const num = (scale: number) => (r() < 0.02 ? odd[ri(odd.length)] : (r() - 0.5) * scale);

function mkMesh() {
  const np = ri(40) + (r() < 0.1 ? 0 : 3), scale = [1, 100, 1e5][ri(3)];
  const pts = new Float64Array(np * 3 + (r() < 0.1 ? ri(3) : 0));
  for (let i = 0; i < pts.length; i++) pts[i] = num(scale) + (i % 3 === 0 ? 1000 : 0);
  const nt = ri(30) * 3 + (r() < 0.15 ? ri(3) : 0);
  const tri = new Uint32Array(nt);
  for (let i = 0; i < nt; i++) tri[i] = r() < 0.03 ? np + ri(5) : ri(Math.max(1, np));
  return { pts, tri };
}
const same = (a: ArrayLike<number>, b: ArrayLike<number>, what: string, info: unknown) => expect(Array.from(a), what + ' ' + JSON.stringify(info)).toEqual(Array.from(b));

describe('点群と面の比べの前処理を rust/kernels に (0.11251)', () => {
  test('TIN の升分けが同じ', () => {
    for (let i = 0; i < N; i++) {
      const { pts, tri } = mkMesh(), mc = [4000000, 1, 3, 50][ri(4)];
      const info = { pts: Array.from(pts), tri: Array.from(tri), mc };
      let a: RefTin;
      try { a = new RefTin(pts, tri, mc); } catch (e) {   // 升の数が桁違いに多いときは、前も今も RangeError
        if (!(e instanceof RangeError)) throw e;
        expect(() => new TinIndex(pts, tri, mc), JSON.stringify(info)).toThrow(RangeError);
        continue;
      }
      const b = new TinIndex(pts, tri, mc);
      expect([b.x0, b.y0, b.cell, b.nx, b.ny].map(String), JSON.stringify(info)).toEqual([a.x0, a.y0, a.cell, a.nx, a.ny].map(String));
      same(b.start, a.start, 'start', info); same(b.items, a.items, 'items', info);
    }
  });
  test('面の描く形が同じ', () => {
    for (let i = 0; i < N; i++) {
      const { pts, tri } = mkMesh(), org = [num(1000), num(1000), num(100)], flip = r() < 0.5;
      const a = refMesh(pts, tri, org, flip), b = surfaceMesh(pts, tri, org, flip);
      const info = { pts: Array.from(pts), tri: Array.from(tri), org, flip };
      same(b.v.map(Math.fround), a.v, 'v', info); same(b.i, a.i, 'i', info);
    }
  });
  test('差の集計が同じ', () => {
    for (let i = 0; i < N; i++) {
      const n = ri(60), diff = new Float32Array(n), pos = new Float32Array(n * 3);
      for (let k = 0; k < n; k++) diff[k] = r() < 0.15 ? 3e38 : r() < 0.03 ? NaN : (r() - 0.5) * 0.3;
      for (let k = 0; k < n * 3; k++) pos[k] = r() < 0.02 ? [NaN, Infinity][ri(2)] : (r() - 0.5) * 50;
      const tol = [0.05, 0, -1, 0.5, NaN][ri(5)], cell = [0, 1, 0.5, 10, -1][ri(5)];
      const hid = r() < 0.5 ? null : new Set<number>(Array.from({ length: ri(10) }, () => ri(Math.max(1, n))));
      const shown = hid ? (k: number) => !hid.has(k) : null;
      const withPos = r() < 0.85 ? pos : undefined;
      const a = refStats(diff, n, tol, cell, withPos, shown), b = diffStats(diff, n, tol, cell, withPos, shown);
      const info = { n, tol, cell, hid: hid && [...hid] };
      expect(JSON.parse(JSON.stringify({ ...b, hist: { ...b.hist, bins: Array.from(b.hist.bins) } })), JSON.stringify(info))
        .toEqual(JSON.parse(JSON.stringify({ ...a, hist: { ...a.hist, bins: Array.from(a.hist.bins) } })));
      // NaN は JSON で null になるので、NaN かどうかも別に見る
      for (const key of ['mean', 'sd', 'min', 'max'] as const) expect(Number.isNaN(b[key]), key + JSON.stringify(info)).toBe(Number.isNaN(a[key]));
      if (a.cells) for (const key of ['mean', 'max', 'min'] as const) expect(Object.is(b.cells![key], a.cells[key]), 'cells.' + key + JSON.stringify(info)).toBe(true);
    }
  });
  test('点を升の順に回す並びが同じ', () => {
    for (let i = 0; i < N; i++) {
      const n = ri(80), pos = new Float32Array(n * 3);
      for (let k = 0; k < n * 3; k++) pos[k] = r() < 0.02 ? [NaN, Infinity, -Infinity][ri(3)] : (r() - 0.5) * [1, 100, 1e6][ri(3)];
      const cell = [1, 0.1, 0, -1, NaN, 1e-9][ri(6)], swap = r() < 0.5, mc = [16000000, 4, 100][ri(3)];
      same(cellOrder(pos, n, cell, swap, mc), refOrder(pos, n, cell, swap, mc), 'order', { n, cell, swap, mc });
    }
  });
});
