// 【追加 0.1501】C2C (NearIndex.nearest) と面との差を速くした直しが、0.1500 と 1 ビットも違わないことの試験。
// old は 0.1500 の NearIndex.nearest をそのまま写したもの (升の索引 start・items は今と同じ作り)
import { describe, expect, test } from 'vitest';
import { NO_DIFF, NearIndex, TinIndex, c2cRange, cellOrder, emptyDistance, surfaceDiffRange } from '../../src/app/formats/points/point-compare';

function old(ix: NearIndex, X: number, Y: number, Z: number, maxDist: number): number {
  const c = ix.cell, ci = Math.floor(X / c) - ix.i0, cj = Math.floor(Y / c) - ix.j0;
  const R = Math.ceil(maxDist / c);
  let best = maxDist * maxDist, dz = 0, found = false;
  const p = ix.pos, o = ix.org;
  for (let r = 0; r <= R; r++) {
    if (found && (r - 1) * c >= Math.sqrt(best)) break;
    for (let j = cj - r; j <= cj + r; j++) {
      if (j < 0 || j >= ix.ny) continue;
      const edge = j === cj - r || j === cj + r;
      for (let i = ci - r; i <= ci + r; i += edge ? 1 : 2 * r || 1) {
        if (i < 0 || i >= ix.nx) continue;
        const k = j * ix.nx + i;
        for (let q = ix.start[k]; q < ix.start[k + 1]; q++) {
          const t = ix.items[q] * 3;
          const ex = p[t] + o[0] - X, ey = p[t + 1] + o[1] - Y, ez = p[t + 2] + o[2] - Z;
          const d2 = ex * ex + ey * ey + ez * ez;
          if (d2 <= best) { best = d2; dz = -ez; found = true; }
        }
      }
    }
  }
  if (!found) return NaN;
  const d = Math.sqrt(best);
  return dz < 0 ? -d : d;
}
const rng = (seed: number) => () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const surf = (x: number, y: number) => Math.sin(x / 7) * 2 + Math.cos(y / 9);

/** 相手 (ref) と自分 (pos) の点群。kind: same 同じ面 / fill 一部を盛る / half 相手は半分の範囲 / grid 格子の上 (同じ距離が多い) / sparse まばら */
function clouds(kind: string, n: number, seed: number) {
  const r = rng(seed), W = 120, H = 80;
  const A = new Float32Array(n * 3), B = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    let x = r() * W, y = r() * H;
    if (kind === 'half') x /= 2;
    if (kind === 'grid') { x = Math.floor(r() * W); y = Math.floor(r() * H); }
    if (kind === 'sparse') { x = r() * W * 10; y = r() * H * 10; }
    A[i * 3] = x; A[i * 3 + 1] = y; A[i * 3 + 2] = kind === 'grid' ? 0 : surf(x, y);
    let x2 = r() * W * 1.2 - 10, y2 = r() * H * 1.2 - 8;   // 相手の範囲の外にも少し出す
    if (kind === 'grid') { x2 = Math.floor(r() * W) + 0.5; y2 = Math.floor(r() * H); }
    B[i * 3] = x2; B[i * 3 + 1] = y2;
    B[i * 3 + 2] = kind === 'grid' ? (r() < 0.5 ? 0.25 : -0.25) : surf(x2, y2) + 0.05 + (kind === 'fill' && x2 > 30 && x2 < 60 ? 2 : 0);
  }
  return { A, B };
}

describe('C2C の直しは 0.1500 と同じ', () => {
  const cases: [string, number[], number, number, number][] = [
    // kind, org, cell, maxDist, maxCells
    ['same', [0, 0, 0], 1, 10, 16e6],
    ['fill', [0, 0, 0], 0.5, 5, 16e6],
    ['half', [-35210.5, 81234.25, 12.5], 1, 10, 16e6],   // 平面直角座標らしい大きな原点
    ['grid', [1000, 2000, 50], 1, 3, 16e6],              // 同じ距離の点が多い
    ['sparse', [0, 0, 0], 0.25, 2.5, 16e6],             // 空の升が多い
    ['same', [0, 0, 0], 0.1, 1, 5000],                  // 升が多すぎて大きくする
  ];
  for (const [kind, org, cell, maxDist, maxCells] of cases) {
    test(`${kind} 升 ${cell} 距離 ${maxDist} 原点 ${org[0]}`, () => {
      const n = 20000;
      const { A, B } = clouds(kind, n, 11);
      const hide = (i: number) => i % 7 !== 3;   // 使わない点も混ぜる
      for (const use of [null, hide]) {
        const ix = new NearIndex(A, n, org, cell, use, maxCells);
        const out = new Float32Array(n), outOrd = new Float32Array(n), want = new Float32Array(n);
        c2cRange(B, org, ix, maxDist, out, 0, n);
        const order = cellOrder(B, n, ix.cell);
        for (let q = 0; q < n; q += 1000) c2cRange(B, org, ix, maxDist, outOrd, q, Math.min(n, q + 1000), order);
        for (let i = 0; i < n; i++) { const d = old(ix, B[i * 3] + org[0], B[i * 3 + 1] + org[1], B[i * 3 + 2] + org[2], maxDist); want[i] = isFinite(d) ? d : NO_DIFF; }
        let diff = 0, diffOrd = 0, hits = 0;
        for (let i = 0; i < n; i++) { if (!Object.is(out[i], want[i])) diff++; if (!Object.is(outOrd[i], want[i])) diffOrd++; if (want[i] < 1e37) hits++; }
        expect(diff).toBe(0);
        expect(diffOrd).toBe(0);
        expect(hits).toBeGreaterThan(n / 10);
      }
    });
  }
  test('空の相手・点 1 つ', () => {
    const e = new NearIndex(new Float32Array(0), 0, [0, 0, 0], 1);
    expect(e.nearest(0, 0, 0, 5)).toBeNaN();
    const one = new NearIndex(new Float32Array([1, 2, 3]), 1, [0, 0, 0], 1);
    expect(one.nearest(1, 2, 4, 5)).toBe(1);
    expect(one.nearest(1, 2, 2, 5)).toBe(-1);
    expect(one.nearest(1, 9, 3, 5)).toBeNaN();
    expect(one.nearest(-100, -100, 3, 5)).toBeNaN();
  });
});

describe('点のある升までの距離', () => {
  test('総当たりと同じ (縦横斜めの大きい方)', () => {
    const r = rng(5), nx = 37, ny = 23, start = new Uint32Array(nx * ny + 1);
    const has = new Uint8Array(nx * ny);
    for (let k = 0; k < 9; k++) has[Math.floor(r() * nx * ny)] = 1;
    for (let k = 0; k < nx * ny; k++) start[k + 1] = start[k] + has[k];
    const d = emptyDistance(start, nx, ny);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      let b = 255;
      for (let jj = 0; jj < ny; jj++) for (let ii = 0; ii < nx; ii++) if (has[jj * nx + ii]) b = Math.min(b, Math.max(Math.abs(ii - i), Math.abs(jj - j)));
      expect(d[j * nx + i]).toBe(b);
    }
  });
});

describe('面との差を升の順に回しても同じ', () => {
  test('TIN 3,200 面・点 2 万 (向きの入れ替えも)', () => {
    const G = 40, pts = new Float64Array((G + 1) * (G + 1) * 3);
    for (let j = 0; j <= G; j++) for (let i = 0; i <= G; i++) { const k = (j * (G + 1) + i) * 3; pts[k] = 5000 + i * 2; pts[k + 1] = 9000 + j * 1.5; pts[k + 2] = surf(i, j); }
    const tri: number[] = [];
    for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) { const a = j * (G + 1) + i; tri.push(a, a + 1, a + G + 1, a + 1, a + G + 2, a + G + 1); }
    const idx = new TinIndex(pts, new Uint32Array(tri));
    const r = rng(3), n = 20000, org = [5000, 9000, 0];
    for (const flip of [false, true]) {
      const pos = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) { const e = r() * 90 - 5, no = r() * 65 - 3; pos[i * 3] = flip ? no + 9000 - org[0] : e; pos[i * 3 + 1] = flip ? e + 5000 - org[1] : no; pos[i * 3 + 2] = r() * 4 - 2; }
      const a = new Float32Array(n), b = new Float32Array(n);
      surfaceDiffRange(pos, org, idx, flip, a, 0, n);
      const order = cellOrder(pos, n, idx.cell, flip);
      surfaceDiffRange(pos, org, idx, flip, b, 0, n, order);
      let diff = 0, hits = 0;
      for (let i = 0; i < n; i++) { if (!Object.is(a[i], b[i])) diff++; if (a[i] < 1e37) hits++; }
      expect(diff).toBe(0);
      expect(hits).toBeGreaterThan(n / 2);
      expect(new Set(order).size).toBe(n);
    }
  });
});
