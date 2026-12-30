// 【追加 0.11202】KHR_gaussian_splatting の GLB (rust/kernels の gs_glb.rs) の値の取り出し・変換 (LUF → RDF、snorm16 の回転、unorm8 の不透明度) を、
// 見本を作る側が持つ元の値と比べる。壊れた表 (型・成分の数・範囲外・個数の食い違い) も見分ける。
import { describe, expect, test } from 'vitest';
import { openKernels } from '../../src/common/wasm/kernels';
import { glbBytes, glbParts, sceneGaussians } from '../regress/gs-samples.mjs';

function put(k: ReturnType<typeof openKernels>, b: Uint8Array | Uint32Array) {
  const u = new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
  const p = k.alloc8(Math.max(1, u.length)) >>> 0;
  new Uint8Array(k.memory.buffer, p, u.length).set(u);
  return p;
}
function covOf(q: number[], s: number[]) {
  let [w, x, y, z] = q; const l = Math.hypot(w, x, y, z); w /= l; x /= l; y /= l; z /= l;
  const R = [[1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y)], [2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x)], [2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)]];
  const s2 = s.map(v => v * v);
  const c = (a: number, b: number) => R[a][0] * R[b][0] * s2[0] + R[a][1] * R[b][1] * s2[1] + R[a][2] * R[b][2] * s2[2];
  return [c(0, 0), c(0, 1), c(0, 2), c(1, 1), c(1, 2), c(2, 2)];
}
const g = sceneGaussians(500);

describe('KHR_gaussian_splatting の GLB', () => {
  test('位置・色・不透明度・共分散', () => {
    const k = openKernels();
    const { bin, desc } = glbParts(g);
    expect(k.gs_glb_build(put(k, bin), bin.length, put(k, desc), 1 << 30, 0, 0)).toBe(0);
    const n = k.gs_count(); expect(n).toBe(g.length);
    const o = new Float32Array(k.memory.buffer, k.gs_ptr() >>> 0, n * 16).slice();
    g.forEach((s, i) => {
      for (let a = 0; a < 3; a++) {
        expect(o[i * 16 + a]).toBeCloseTo(s.p[a], 5);
        expect(o[i * 16 + 4 + a]).toBeCloseTo(Math.min(1, Math.max(0, s.col[a])), 4);
      }
      expect(Math.abs(o[i * 16 + 3] - s.op)).toBeLessThan(0.003);
      covOf(s.q, s.sc).forEach((v, j) => expect(o[i * 16 + 7 + j]).toBeCloseTo(v, 4));
    });
  });
  test('GLB の見出し: JSON の塊に KHR_gaussian_splatting があり、BIN が後に続く', () => {
    const b = glbBytes(g); const dv = new DataView(b.buffer);
    expect(dv.getUint32(0, true)).toBe(0x46546c67);
    expect(dv.getUint32(16, true)).toBe(0x4e4f534a);
    const jl = dv.getUint32(12, true);
    expect(new TextDecoder().decode(b.subarray(20, 20 + jl))).toContain('KHR_gaussian_splatting');
    expect(dv.getUint32(24 + jl, true)).toBe(0x004e4942);
  });
  test('壊れた表の見分け', () => {
    const k = openKernels();
    const { bin, desc } = glbParts(g);
    const bp = put(k, bin);
    const run = (d: Uint32Array) => k.gs_glb_build(bp, bin.length, put(k, d), 1000, 0, 0);
    const bad1 = desc.slice(); bad1[3] = 5125; expect(run(bad1)).toBe(1);             // 位置が uint32
    const bad2 = desc.slice(); bad2[5] = 4; expect(run(bad2)).toBe(1);                // 成分の数
    const bad3 = desc.slice(); bad3[6 * 4] = bin.length - 4; expect(run(bad3)).toBe(2);   // SH0 が BIN の外へはみ出す
    const bad4 = desc.slice(); bad4[6 * 3 + 2] = g.length - 1; expect(run(bad4)).toBe(3);  // 不透明度の個数が違う
    const bad5 = desc.slice(); bad5[1] = 4; expect(run(bad5)).toBe(1);                // 間隔が 1 要素より小さい
  });
  test('間引き', () => {
    const k = openKernels();
    const { bin, desc } = glbParts(g);
    expect(k.gs_glb_build(put(k, bin), bin.length, put(k, desc), 100, 0, 0)).toBe(0);
    expect(k.gs_count()).toBeLessThanOrEqual(100);
  });
});
