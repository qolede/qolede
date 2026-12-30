// 段階つき SOG を見ている所に合わせる組み立て (gs_lod.rs・gs-lod.ts)。
import { describe, expect, test } from 'vitest';
import { openKernels } from '../../src/common/wasm/kernels';
import { createLodView, type LodLeaf } from '../../src/app/formats/points/gs-lod';

// 点 i の x が (組の番号 * 1000 + i) の、位置だけ違う組を読んだことにする部品
function unit(file: number, n: number) {
  const k = openKernels();
  k.gs_begin(n, n);
  const bytes = new Uint8Array(n * 32);   // .splat の 1 点 32 バイト
  const dv = new DataView(bytes.buffer);
  for (let i = 0; i < n; i++) {
    dv.setFloat32(i * 32, file * 1000 + i, true);
    for (let a = 0; a < 3; a++) dv.setFloat32(i * 32 + 12 + a * 4, 0.1, true);
    bytes.set([255, 255, 255, 255, 255, 128, 128, 128], i * 32 + 24);
  }
  k.gs_head_splat(bytes.length);
  k.gs_begin(n, n);
  const p = k.alloc8(bytes.length) >>> 0;
  new Uint8Array(k.memory.buffer, p, bytes.length).set(bytes);
  k.gs_chunk(p, bytes.length, 0);
  k.free8(p, bytes.length);
  return k;
}

// x 方向に 3 節。段階 0 は節ごとに 4 点 (組 0)、段階 1 は 2 点 (組 1)
const leaves: LodLeaf[] = [0, 1, 2].map(i => ({ min: [i * 10, 0, 0], max: [i * 10 + 10, 1, 1], refs: [[0, i * 4, 4], [1, i * 2, 2]] }));

function view() {
  const k = openKernels(), reads: number[] = [];
  const v = createLodView(k, leaves, 2, 2, async f => { reads.push(f); return unit(f, f === 0 ? 12 : 6); });
  const xs = () => { const o = new Float32Array(k.memory.buffer, k.gs_ptr() >>> 0, k.gs_count() * 16); return Array.from({ length: k.gs_count() }, (_, i) => o[i * 16]).sort((a, b) => a - b); };
  const at = (x: number, budget: number) => v.refine([x, 0, 0], budget, () => true, () => { /* 進み具合は見ない */ });
  return { reads, xs, at };
}

describe('段階つき SOG を見ている所に合わせる', () => {
  test('予算が粗い段階の分なら、全部を粗い段階にして粗い組だけ読む', async () => {
    const { reads, xs, at } = view();
    expect(await at(0, 6)).toBe(6);
    expect(reads).toEqual([1]);
    expect(xs()).toEqual([1000, 1001, 1002, 1003, 1004, 1005]);
  });
  test('余った予算は目に近い節から細かくする', async () => {
    const { reads, xs, at } = view();
    expect(await at(0, 8)).toBe(8);
    expect(xs()).toEqual([0, 1, 2, 3, 1002, 1003, 1004, 1005]);
    expect(await at(30, 8)).toBe(8);
    expect(xs()).toEqual([8, 9, 10, 11, 1000, 1001, 1002, 1003]);
    expect(reads.sort()).toEqual([0, 1]);   // 読んだ組は控えを使う
  });
  test('選びが変わらなければ組み立て直さない', async () => {
    const { at } = view();
    expect(await at(0, 8)).toBe(8);
    expect(await at(1, 8)).toBe(0);
  });
  test('予算が足りれば全部を一番細かくし、細かい組だけ読む', async () => {
    const { reads, xs, at } = view();
    expect(await at(0, 100)).toBe(12);
    expect(reads).toEqual([0]);
    expect(xs()[11]).toBe(11);
  });
  test('同じ範囲を何度も指す目録は組まない', async () => {
    const k = openKernels();
    const same: LodLeaf[] = [0, 1, 2, 3].map(i => ({ min: [i, 0, 0], max: [i + 1, 1, 1], refs: [[0, 0, 4], [1, 0, 2]] }));
    const v = createLodView(k, same, 2, 2, async f => unit(f, f === 0 ? 4 : 2));
    await expect(v.refine([0, 0, 0], 100, () => true, () => { /* */ })).rejects.toThrow('目録と合いません');
  });
  test('組の中身が目録より少ないときは断る', async () => {
    const k = openKernels();
    const v = createLodView(k, leaves, 2, 2, async () => unit(0, 3));
    await expect(v.refine([0, 0, 0], 6, () => true, () => { /* */ })).rejects.toThrow('目録と合いません');
  });
});
