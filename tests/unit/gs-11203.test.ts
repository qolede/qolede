// 【追加 0.11203】.ksplat (rust/kernels の gs_ksplat.rs) の復号を、見本を作る側が持つ元の値と比べる (圧縮の段 0・1。桶の端数もある 600 点)。
import { describe, expect, test } from 'vitest';
import { openKernels } from '../../src/common/wasm/kernels';
import { ksplatBytes, sceneGaussians } from '../regress/gs-samples.mjs';

function put(k: ReturnType<typeof openKernels>, b: Uint8Array) {
  const p = k.alloc8(Math.max(1, b.length)) >>> 0;
  new Uint8Array(k.memory.buffer, p, b.length).set(b);
  return p;
}
function covOf(q: number[], s: number[]) {
  let [w, x, y, z] = q; const l = Math.hypot(w, x, y, z); w /= l; x /= l; y /= l; z /= l;
  const R = [[1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y)], [2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x)], [2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)]];
  const s2 = s.map(v => v * v);
  const c = (a: number, b: number) => R[a][0] * R[b][0] * s2[0] + R[a][1] * R[b][1] * s2[1] + R[a][2] * R[b][2] * s2[2];
  return [c(0, 0), c(0, 1), c(0, 2), c(1, 1), c(1, 2), c(2, 2)];
}
const g = sceneGaussians(600);   // 256 点の桶 2 つ + 88 点の桶

describe('.ksplat の復号', () => {
  for (const level of [0, 1]) {
    test('圧縮の段 ' + level + ': 位置・色・不透明度・共分散', () => {
      const k = openKernels();
      const raw = ksplatBytes(g, level);
      expect(k.gs_ksplat_build(put(k, raw), raw.length, 1 << 30)).toBe(0);
      const n = k.gs_count(); expect(n).toBe(g.length);
      const o = new Float32Array(k.memory.buffer, k.gs_ptr() >>> 0, n * 16).slice();
      g.forEach((s, i) => {
        for (let a = 0; a < 3; a++) {
          expect(Math.abs(o[i * 16 + a] - s.p[a])).toBeLessThan(level ? 0.002 : 1e-5);
          expect(Math.abs(o[i * 16 + 4 + a] - Math.min(1, Math.max(0, s.col[a])))).toBeLessThan(0.004);
        }
        expect(Math.abs(o[i * 16 + 3] - s.op)).toBeLessThan(0.003);
        const want = covOf(s.q, s.sc), m = Math.max(...want.map(Math.abs));
        want.forEach((v, j) => expect(Math.abs(o[i * 16 + 7 + j] - v)).toBeLessThan(m * (level ? 0.01 : 1e-4) + 1e-8));
      });
    });
  }
  test('間引き', () => {
    const k = openKernels();
    const raw = ksplatBytes(g, 1);
    expect(k.gs_ksplat_build(put(k, raw), raw.length, 100)).toBe(0);
    expect(k.gs_count()).toBeLessThanOrEqual(100);
  });
  test('壊れた入力の見分け', () => {
    const k = openKernels();
    const run = (b: Uint8Array) => k.gs_ksplat_build(put(k, b), b.length, 1000);
    const raw = ksplatBytes(g, 1);
    expect(run(new Uint8Array(100))).toBe(1);
    const v = raw.slice(); v[1] = 0; expect(run(v)).toBe(2);
    const lv = raw.slice(); lv[20] = 5; expect(run(lv)).toBe(3);
    expect(run(raw.subarray(0, raw.length - 20))).toBe(4);
    const sec = raw.slice(); new DataView(sec.buffer).setUint32(4, 0, true); expect(run(sec)).toBe(4);
    const empty = raw.slice(); const dv = new DataView(empty.buffer); dv.setUint32(4096, 0, true); dv.setUint32(4096 + 4, 0, true); expect(run(empty)).toBe(5);
  });
});
