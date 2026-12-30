// 【追加 0.11205】SPZ version 4 (NGSP。流れごとの ZSTD。rust/kernels の gs_spz.rs と ruzstd) を、version 3 の同じ内容と比べる。壊れた入力も見分ける。
import { describe, expect, test } from 'vitest';
import { openKernels } from '../../src/common/wasm/kernels';
import { sceneGaussians, spzRawBytes, spzV4Bytes } from '../regress/gs-samples.mjs';

function put(k: ReturnType<typeof openKernels>, b: Uint8Array) {
  const p = k.alloc8(Math.max(1, b.length)) >>> 0;
  new Uint8Array(k.memory.buffer, p, b.length).set(b);
  return p;
}
const g = sceneGaussians(600);
function build(b: Uint8Array, max = 1 << 30) {
  const k = openKernels();
  const r = k.gs_spz_build(put(k, b), b.length, max);
  return { r, out: r === 0 ? new Float32Array(k.memory.buffer, k.gs_ptr() >>> 0, k.gs_count() * 16).slice() : new Float32Array(0) };
}

describe('SPZ version 4', () => {
  test('version 3 と同じ内容なら同じガウスになる', () => {
    const a = build(spzRawBytes(g, 3)), b = build(spzV4Bytes(g));
    expect(a.r).toBe(0); expect(b.r).toBe(0);
    expect(b.out.length).toBe(g.length * 16);
    expect(Array.from(b.out)).toEqual(Array.from(a.out));
  });
  test('間引き', () => { const b = build(spzV4Bytes(g), 100); expect(b.r).toBe(0); expect(b.out.length / 16).toBeLessThanOrEqual(100); });
  test('壊れた入力の見分け', () => {
    const v4 = spzV4Bytes(g);
    expect(build(v4.subarray(0, 20)).r).toBe(3);                               // 目次の前で切れる
    expect(build(v4.subarray(0, v4.length - 30)).r).toBe(3);                   // 流れが切れる
    const bad = v4.slice(); bad[bad.length - 5] ^= 0xff; bad[bad.length - 6] ^= 0xff;   // ZSTD の中身が壊れる
    expect([0, 3]).toContain(build(bad).r);
    const ns = v4.slice(); ns[15] = 9; expect(build(ns).r).toBe(4);            // 流れの数が合わない
    const sz = v4.slice(); new DataView(sz.buffer).setBigUint64(32 + 8, 5n, true); expect(build(sz).r).toBe(4);   // 展開後の大きさが合わない
    const ver = v4.slice(); ver[4] = 9; expect(build(ver).r).toBe(2);
  });
});
