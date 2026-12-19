// 【追加 0.10871】3D の形と点群の一覧の縮小画像 (rust/kernels の geom_thumb.rs) が、凍結した TypeScript (ref/geom-thumb-ts.ts) と
// 1 画素も違わないこと。乱数の形 (数でない座標・大きな数・同じ点・1 画素より小さい三角形・番号の外・暗い色) と、
// 立方体・波打つ面のような形を、いろいろな大きさで描いて比べる。KERNELS_FUZZ・KERNELS_SEED で数と種を変えられる
import crypto from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { renderGeomThumb, renderPointsThumb } from '../../src/common/geom-thumb';
import type { GeomBatchLike, ThumbPixels } from '../../src/common/geom-thumb';
import * as Ref from './ref/geom-thumb-ts';

const N = Number(process.env.KERNELS_FUZZ || 300);
let seed = Number(process.env.KERNELS_SEED || 10871) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };
const pick = <T>(a: T[]): T => a[rnd(a.length)];
const key = (p: ThumbPixels | null) => p ? p.w + 'x' + p.h + ':' + crypto.createHash('sha256').update(new Uint8Array(p.rgba.buffer, p.rgba.byteOffset, p.rgba.byteLength)).digest('hex') : 'null';
const SIZES = [8, 16, 33, 50, 64, 64.5, 0, 3, 7.5, 96, 120];

/** 座標 1 つ */
function coord(scale: number): number {
  const r = rnd(40);
  if (r === 0) return pick([NaN, Infinity, -Infinity, 1e30, -1e30, 3.4e38, 1e-30, -0]);
  return (rnd(2001) - 1000) / 1000 * scale;
}
/** 形の束 1 つ */
function batch(): GeomBatchLike {
  const nV = rnd(5) === 0 ? rnd(4) : 3 + rnd(60);
  const data = new ArrayBuffer(nV * 32), f = new Float32Array(data), u = new Uint8Array(data);
  const scale = pick([1, 10, 1000, 0.001, 1e6]), flat = rnd(6) === 0;
  for (let i = 0; i < nV; i++) {
    f[i * 8] = coord(scale); f[i * 8 + 1] = coord(scale); f[i * 8 + 2] = flat ? 0 : coord(scale);
    if (rnd(8) === 0 && i) { f[i * 8] = f[(i - 1) * 8]; f[i * 8 + 1] = f[(i - 1) * 8 + 1]; f[i * 8 + 2] = f[(i - 1) * 8 + 2] + (rnd(2) ? 1e-6 : 0); }
    const dark = rnd(3) === 0;
    for (let c = 0; c < 4; c++) u[i * 32 + 24 + c] = dark ? rnd(90) : rnd(256);
  }
  const m = rnd(4) === 0 ? rnd(8) : 3 * (1 + rnd(40)) + rnd(3);
  const idx = new Uint32Array(m);
  for (let t = 0; t < m; t++) idx[t] = rnd(30) === 0 ? pick([nV, nV + 5, 0xffffffff]) : rnd(Math.max(1, nV));
  return { data, nV, idx };
}
/** 波打つ面 (格子) か立方体 */
function shape(): GeomBatchLike {
  const g = 3 + rnd(25), nV = g * g, data = new ArrayBuffer(nV * 32), f = new Float32Array(data), u = new Uint8Array(data);
  const a = rnd(5) / 2, col = [rnd(256), rnd(256), rnd(256)];
  for (let y = 0; y < g; y++) for (let x = 0; x < g; x++) {
    const i = y * g + x;
    f[i * 8] = x; f[i * 8 + 1] = y; f[i * 8 + 2] = a * Math.sin(x / 2) * Math.cos(y / 3) * (rnd(2) ? 1 : 3);
    u.set(col, i * 32 + 24);
  }
  const idx: number[] = [];
  for (let y = 0; y + 1 < g; y++) for (let x = 0; x + 1 < g; x++) { const i = y * g + x; idx.push(i, i + 1, i + g, i + 1, i + g + 1, i + g); }
  return { data, nV, idx: new Uint32Array(idx) };
}

describe('形の縮小画像 (geom_thumb.rs) が前の TypeScript と同じ', () => {
  test(`乱数の形 ${N} 個`, () => {
    for (let i = 0; i < N; i++) {
      const bs: GeomBatchLike[] = [];
      for (let k = rnd(4); k >= 0; k--) bs.push(rnd(3) === 0 ? shape() : batch());
      if (rnd(10) === 0) bs.length = 0;
      const size = pick(SIZES);
      expect(key(renderGeomThumb(bs, size)), 'geom #' + i).toBe(key(Ref.renderGeomThumb(bs, size)));
    }
  });
  test('同じ深さの三角形 (色違いの重なり) と、高さが整数の点群 (色が x.5 になる所)', () => {
    for (let i = 0; i < 40; i++) {
      const a = shape(), b = { data: a.data.slice(0), nV: a.nV, idx: a.idx.slice() };   // 同じ三角形を違う色で (同じ深さ)
      new Uint8Array(b.data).forEach((_, k, u) => { if (k % 32 >= 24) u[k] = 255 - u[k]; });
      const size = i & 1 ? 8 : pick(SIZES);   // 8 なら格子の三角形は 1 画素より小さい
      expect(key(renderGeomThumb([a, b], size)), 'tie #' + i).toBe(key(Ref.renderGeomThumb([a, b], size)));
      const n = 17 * 17, pos = new Float32Array(n * 3);
      for (let k = 0; k < n; k++) { pos[k * 3] = k % 17; pos[k * 3 + 1] = Math.floor(k / 17); pos[k * 3 + 2] = rnd(17); }
      expect(key(renderPointsThumb(pos, n, null, size)), 'zint #' + i).toBe(key(Ref.renderPointsThumb(pos, n, null, size)));
    }
  });
  test(`乱数の点群 ${N} 個`, () => {
    for (let i = 0; i < N; i++) {
      const n = rnd(6) === 0 ? rnd(3) : rnd(rnd(3) === 0 ? 3000 : 120);
      const pos = new Float32Array(Math.max(0, n * 3 - (rnd(10) === 0 ? rnd(3) : 0) + (rnd(10) === 0 ? 3 : 0)));
      const scale = pick([1, 100, 1e5, 0.01]), flatZ = rnd(5) === 0;
      for (let k = 0; k < pos.length; k++) pos[k] = flatZ && k % 3 === 2 ? 5 : coord(scale);
      let col: Uint8Array | null = null;
      if (rnd(2)) { col = new Uint8Array(rnd(8) === 0 ? Math.max(0, n * 3 - rnd(6)) : n * 3); for (let k = 0; k < col.length; k++) col[k] = rnd(256); }
      const size = pick(SIZES), nn = rnd(10) === 0 ? n + rnd(5) : n;
      expect(key(renderPointsThumb(pos, nn, col, size)), 'points #' + i).toBe(key(Ref.renderPointsThumb(pos, nn, col, size)));
    }
  });
});
