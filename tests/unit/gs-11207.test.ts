// 【追加 0.11207】3DGS の切り出し (gs_extent・gs_crop と、切り出し後の gs_sort) を素直な書き方と比べる。
import { describe, expect, test } from 'vitest';
import { openKernels } from '../../src/common/wasm/kernels';
import { plyBytes, sceneGaussians } from '../regress/gs-samples.mjs';

function open() {
  const g = sceneGaussians(3000);
  const file = plyBytes(g);
  const k = openKernels();
  const p = k.alloc8(file.length) >>> 0;
  new Uint8Array(k.memory.buffer, p, file.length).set(file);
  expect(k.gs_head(p, Math.min(file.length, 1 << 16))).toBe(0);
  const h = new Float64Array(k.memory.buffer, k.f64_ptr() >>> 0, 6).slice();
  k.gs_begin(h[0], 1 << 30);
  k.gs_chunk(p + h[1], file.length - h[1], 0);
  return { k, g };
}

describe('3DGS の切り出し', () => {
  test('分位は昇順で両端が最小・最大', () => {
    const { k } = open();
    k.gs_extent();
    const e = new Float64Array(k.memory.buffer, k.f64_ptr() >>> 0, 303).slice();
    const o = new Float32Array(k.memory.buffer, k.gs_ptr() >>> 0, k.gs_count() * 16);
    for (let a = 0; a < 3; a++) {
      const xs = Array.from({ length: k.gs_count() }, (_, i) => o[i * 16 + a]);
      expect(e[a * 101]).toBeCloseTo(Math.min(...xs), 5);
      expect(e[a * 101 + 100]).toBeCloseTo(Math.max(...xs), 5);
      for (let q = 0; q < 100; q++) expect(e[a * 101 + q]).toBeLessThanOrEqual(e[a * 101 + q + 1]);
    }
  });
  test('箱と不透明度で絞り、並びは残った物だけ', () => {
    const { k } = open();
    const n = k.gs_count();
    const o = new Float32Array(k.memory.buffer, k.gs_ptr() >>> 0, n * 16).slice();
    let want = 0;
    for (let i = 0; i < n; i++) if (o[i * 16] >= -1 && o[i * 16] <= 1 && o[i * 16 + 2] >= -0.5 && o[i * 16 + 3] >= 0.3) want++;
    expect(want).toBeGreaterThan(0); expect(want).toBeLessThan(n);
    expect(k.gs_crop(-1, 1, -Infinity, Infinity, -0.5, Infinity, 0.3)).toBe(want);
    expect(k.gs_sort(0, 0, 1)).toBe(want);
    const idx = new Uint32Array(k.memory.buffer, k.gs_idx_ptr() >>> 0, want).slice();
    const set = new Set(idx);
    expect(set.size).toBe(want);
    for (const i of idx) { expect(o[i * 16]).toBeGreaterThanOrEqual(-1); expect(o[i * 16 + 3]).toBeGreaterThanOrEqual(0.3); }
    // 奥 (z が大きい) から手前の順 (16 ビットの丸めの分だけ許す)
    const zr = (Math.max(...Array.from(idx, i => o[i * 16 + 2])) - Math.min(...Array.from(idx, i => o[i * 16 + 2]))) / 65535 + 1e-6;
    for (let j = 1; j < idx.length; j++) expect(o[idx[j] * 16 + 2]).toBeLessThanOrEqual(o[idx[j - 1] * 16 + 2] + zr * 2);
    // 全部が入る箱なら印を持たず全部を並べる
    expect(k.gs_crop(-1e9, 1e9, -1e9, 1e9, -1e9, 1e9, 0)).toBe(n);
    expect(k.gs_sort(0, 0, 1)).toBe(n);
  });
});
