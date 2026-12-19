// 【追加 0.11102】rust/kernels の mesh_cut (断面の線・ふた・光線) の試験
import { describe, expect, test } from 'vitest';
import { openKernels } from '../../src/common/kernels';

/** 箱 (6 面 12 三角形) を 32 バイトの頂点の並びにする */
function box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, ord: number) {
  const P = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]];
  const T = [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7];
  const buf = new ArrayBuffer(8 * 32), f = new Float32Array(buf), u = new Uint8Array(buf);
  P.forEach((p, i) => { f.set(p, i * 8); u.set([200, 100, 50, 255], i * 32 + 24); f[i * 8 + 7] = ord; });
  return { data: new Uint8Array(buf), idx: new Uint32Array(T) };
}
function put(k: ReturnType<typeof openKernels>, b: ArrayBufferView) {
  const p = k.alloc8(Math.max(8, b.byteLength)) >>> 0;
  new Uint8Array(k.memory.buffer, p, b.byteLength).set(new Uint8Array(b.buffer, b.byteOffset, b.byteLength));
  return p;
}
describe('mesh_cut', () => {
  const k = openKernels();
  k.mc_reset();
  for (const [i, b] of [box(0, 0, 0, 1, 1, 1, 0), box(2, 0, 0, 3, 1, 2, 1)].entries()) {
    const pd = put(k, b.data), pi = put(k, b.idx);
    expect(k.mc_add(pd, 8, pi, 36)).toBe(12);
    void i;
  }
  test('光線が近い方の箱の面に当たる', () => {
    const fl = new Uint8Array(4), pf = put(k, fl);
    expect(k.mc_ray(-5, 0.5, 0.5, 1, 0, 0, 0, 0, pf, 4)).toBe(1);
    expect(k.mc_stat(0)).toBeCloseTo(5);
    expect([k.mc_stat(4), k.mc_stat(5), k.mc_stat(6)]).toEqual([-1, 0, 0]);
    expect(k.mc_stat(7)).toBe(0);
  });
  test('隠した物は飛ばす・面の外は当たらない', () => {
    const fl = new Uint8Array([2, 0]), pf = put(k, fl);
    expect(k.mc_ray(-5, 0.5, 0.5, 1, 0, 0, 0, 0, pf, 2)).toBe(1);
    expect(k.mc_stat(7)).toBe(1);
    expect(k.mc_ray(-5, 0.5, 5, 1, 0, 0, 0, 0, pf, 2)).toBe(0);
  });
  test('高さで切ると切り口の線とふた', () => {
    const pl = put(k, new Float64Array([0, 0, 1, 0.5])), pf = put(k, new Uint8Array(2));
    k.mc_section(pl, 1, pf, 2, 1);
    const lines = k.mc_len(0) / 5 / 2, caps = k.mc_len(1) / 5 / 3;   // 数の個数 (頂点は 5 つの数)
    expect(lines).toBe(16);   // 箱 2 つ × 側面 4 つ × 三角形 2 つ
    const c = new Float32Array(k.memory.buffer, k.mc_ptr(1) >>> 0, k.mc_len(1));
    let area = 0;   // ふたの面積の和 = 1 × 1 の四角 2 つ
    for (let t = 0; t < caps; t++) {
      const a = t * 15, b = a + 5, d = a + 10;
      area += Math.abs((c[b] - c[a]) * (c[d + 1] - c[a + 1]) - (c[d] - c[a]) * (c[b + 1] - c[a + 1])) / 2;
      expect([c[a + 2], c[b + 2], c[d + 2]]).toEqual([0.5, 0.5, 0.5]);
    }
    expect(area).toBeCloseTo(2, 5);
    expect(k.mc_len(2)).toBe(caps * 3 * 4);   // ふたの頂点ごとの色
    k.mc_free();
  });
});
