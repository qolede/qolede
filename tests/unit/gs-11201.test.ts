// 【追加 0.11201】SPZ (rust/kernels の gs_spz.rs) の復号を、仕様どおりの JS の素直な書き方 (見本を作る側が元の値を持つ) と比べる。
// version 2 (回転 xyz 3 バイト)・version 3 (smallest-three) の位置 (RUB → RDF)・色・不透明度・共分散 (大きさと回転) を確かめ、壊れた入力を見分ける。
import { describe, expect, test } from 'vitest';
import { openKernels } from '../../src/common/wasm/kernels';
import { sceneGaussians, spzRawBytes } from '../regress/gs-samples.mjs';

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
const SH0 = 0.28209479177387814;
const g = sceneGaussians(600);

describe('SPZ の復号', () => {
  for (const version of [2, 3]) {
    test('version ' + version + ': 位置・色・不透明度・共分散', () => {
      const k = openKernels();
      const raw = spzRawBytes(g, version);
      expect(k.gs_spz_build(put(k, raw), raw.length, 1 << 30)).toBe(0);
      const n = k.gs_count(); expect(n).toBe(g.length);
      const o = new Float32Array(k.memory.buffer, k.gs_ptr() >>> 0, n * 16).slice();
      for (let i = 0; i < n; i++) {
        const s = g[i];
        for (let a = 0; a < 3; a++) {
          expect(Math.abs(o[i * 16 + a] - s.p[a])).toBeLessThan(1 / 4096);
          expect(Math.abs(o[i * 16 + 4 + a] - Math.min(1, Math.max(0, s.col[a])))).toBeLessThan(0.02);
        }
        expect(Math.abs(o[i * 16 + 3] - s.op)).toBeLessThan(0.003);
        const want = covOf(s.q, s.sc);
        const sc2 = Math.max(...want.map(Math.abs));
        // 大きさは 1/16 刻みの対数 (±4.4 %)、回転は 8 ビットの量子化があるので、共分散の最大値に対する誤差で比べる
        const tol = version >= 3 ? 0.12 : 0.2;
        want.forEach((v, j) => expect(Math.abs(o[i * 16 + 7 + j] - v)).toBeLessThan(sc2 * tol + 1e-7));
      }
    });
  }
  test('間引き', () => {
    const k = openKernels();
    const raw = spzRawBytes(g, 3);
    expect(k.gs_spz_build(put(k, raw), raw.length, 100)).toBe(0);
    expect(k.gs_count()).toBeLessThanOrEqual(100);
    expect(k.gs_count()).toBeGreaterThan(50);
  });
  test('壊れた入力の見分け', () => {
    const k = openKernels();
    const run = (b: Uint8Array) => k.gs_spz_build(put(k, b), b.length, 1000);
    const raw = spzRawBytes(g, 3);
    expect(run(new Uint8Array(8))).toBe(1);
    expect(run(Uint8Array.from(raw, (v, i) => (i === 0 ? 0 : v)))).toBe(1);
    expect(run(raw.subarray(0, raw.length - 10))).toBe(3);
    const v9 = raw.slice(); v9[4] = 9; expect(run(v9)).toBe(2);
    const v4 = raw.slice(); v4[4] = 4; expect(run(v4)).toBe(4);   // version 4 は ZSTD の NGSP。version 3 の並びを 4 と偽っても流れの数が合わない (0.11205 から読める)
    const deg = raw.slice(); deg[12] = 7; expect(run(deg)).toBe(4);
    const zero = raw.slice(); new DataView(zero.buffer).setUint32(8, 0, true); expect(run(zero)).toBe(4);
  });
});
