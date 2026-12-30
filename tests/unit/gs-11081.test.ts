// 【追加 0.11081】3D Gaussian Splatting の読み (rust/kernels の gs.rs) を、JS の素直な書き方 (この試験の中) と比べる。
// PLY・.splat の変換 (色・不透明度・大きさ・回転→共分散)・間引き・中心と広がり・奥から手前の並べ替え・壊れた入力の見分けを確かめる。
import { describe, expect, test } from 'vitest';
import { openKernels } from '../../src/common/wasm/kernels';
import { plyBytes, splatBytes, compressedPlyBytes, sceneGaussians } from '../regress/gs-samples.mjs';

const SH0 = 0.28209479177387814;
function put(k: ReturnType<typeof openKernels>, b: Uint8Array) {
  const p = k.alloc8(Math.max(1, b.length)) >>> 0;
  new Uint8Array(k.memory.buffer, p, b.length).set(b);
  return p;
}
function f64(k: ReturnType<typeof openKernels>, n: number) { return Array.from(new Float64Array(k.memory.buffer, k.f64_ptr() >>> 0, n)); }
function covOf(q: number[], s: number[]) {
  let [w, x, y, z] = q; const l = Math.hypot(w, x, y, z); w /= l; x /= l; y /= l; z /= l;
  const R = [[1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y)], [2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x)], [2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)]];
  const s2 = s.map(v => v * v);
  const c = (a: number, b: number) => R[a][0] * R[b][0] * s2[0] + R[a][1] * R[b][1] * s2[1] + R[a][2] * R[b][2] * s2[2];
  return [c(0, 0), c(0, 1), c(0, 2), c(1, 1), c(1, 2), c(2, 2)];
}
function readAll(bytes: Uint8Array, splat: boolean, max = 1 << 30) {
  const k = openKernels();
  let at = 0, rec = 32, total = 0;
  if (splat) { expect(k.gs_head_splat(bytes.length)).toBe(0); const h = f64(k, 3); total = h[0]; }
  else {
    const p = put(k, bytes.subarray(0, 1 << 16)); expect(k.gs_head(p, Math.min(bytes.length, 1 << 16))).toBe(0);
    const h = f64(k, 6); [total, at, rec] = h;
    if (h[3] === 2) { const tb = bytes.subarray(h[4], h[4] + h[5] * 72); expect(k.gs_set_chunks(put(k, tb), tb.length)).toBe(0); }
  }
  const step = k.gs_begin(total, max);
  const body = bytes.subarray(at);
  const per = 1000;
  for (let i = 0; i < total; i += per) {
    const m = Math.min(per, total - i);
    const chunk = body.subarray(i * rec, (i + m) * rec);
    const p = put(k, chunk);
    k.gs_chunk(p, chunk.length, i);
  }
  const n = k.gs_count();
  return { k, n, step, out: new Float32Array(k.memory.buffer, k.gs_ptr() >>> 0, n * 16).slice() };
}

describe('3D Gaussian Splatting の読み', () => {
  const g = sceneGaussians(3000);
  test('PLY: 色・不透明度・共分散が定義どおり', () => {
    const { n, out } = readAll(plyBytes(g), false);
    expect(n).toBe(3000);
    for (const i of [0, 1, 7, 1500, 2999]) {
      const s = g[i], o = out.subarray(i * 16, i * 16 + 16);
      s.p.forEach((v, a) => expect(o[a]).toBeCloseTo(v, 5));
      expect(o[3]).toBeCloseTo(s.op, 5);
      s.col.forEach((v, a) => expect(o[4 + a]).toBeCloseTo(Math.min(1, Math.max(0, v)), 5));
      covOf(s.q, s.sc).forEach((v, a) => expect(o[7 + a]).toBeCloseTo(v, 6));
    }
  });
  test('.splat は PLY と同じ場面 (u8 の丸めの範囲で)', () => {
    const a = readAll(plyBytes(g), false), b = readAll(splatBytes(g), true);
    expect(b.n).toBe(a.n);
    for (const i of [0, 3, 1000, 2999]) {
      for (let c = 0; c < 3; c++) expect(b.out[i * 16 + c]).toBeCloseTo(a.out[i * 16 + c], 5);
      for (let c = 4; c < 7; c++) expect(Math.abs(b.out[i * 16 + c] - a.out[i * 16 + c])).toBeLessThan(0.01);
      expect(Math.abs(b.out[i * 16 + 3] - a.out[i * 16 + 3])).toBeLessThan(0.01);
    }
  });
  test('SuperSplat の圧縮 PLY: 量子化の範囲で元と合う', () => {
    const { n, out } = readAll(compressedPlyBytes(g), false);
    expect(n).toBe(3000);
    for (const i of [0, 1, 255, 256, 1500, 2999]) {
      const s = g[i], o = out.subarray(i * 16, i * 16 + 16);
      s.p.forEach((v, a) => expect(Math.abs(o[a] - v)).toBeLessThan(0.01));
      expect(Math.abs(o[3] - s.op)).toBeLessThan(0.005);
      s.col.forEach((v, a) => expect(Math.abs(o[4 + a] - v)).toBeLessThan(0.01));
      // 共分散の対角 (大きさと回転の量子化の誤差を含む)
      const want = covOf(s.q, s.sc);
      [0, 3, 5].forEach(a => expect(Math.abs(o[7 + a] - want[a])).toBeLessThan(0.01));
    }
  });
  test('圧縮 PLY: 範囲の表の大きさが合わなければ断る', () => {
    const k = openKernels();
    expect(k.gs_set_chunks(put(k, new Uint8Array(100)), 100)).toBe(1);
  });
  test('間引き: step 個おき', () => {
    const { n, step } = readAll(plyBytes(g), false, 1000);
    expect(step).toBe(3);
    expect(n).toBe(1000);
  });
  test('並べ替え: 奥 (キーが大きい) から手前', () => {
    const { k, n, out } = readAll(plyBytes(g), false);
    const d = [0.3, -0.5, 0.8].map((v, _, a) => v / Math.hypot(...a));
    expect(k.gs_sort(d[0], d[1], d[2])).toBe(n);
    const idx = new Uint32Array(k.memory.buffer, k.gs_idx_ptr() >>> 0, n).slice();
    expect(new Set(idx).size).toBe(n);
    const key = (i: number) => out[i * 16] * d[0] + out[i * 16 + 1] * d[1] + out[i * 16 + 2] * d[2];
    const span = Math.max(...Array.from(idx, key)) - Math.min(...Array.from(idx, key));
    for (let i = 1; i < n; i++) expect(key(idx[i]) - key(idx[i - 1])).toBeLessThanOrEqual(span / 65535 + 1e-6);
  });
  test('中心と広がり (外れた点に引かれない)', () => {
    const { k } = readAll(plyBytes(g), false);
    k.gs_bounds();
    const [cx, cy, cz, r] = f64(k, 4);
    expect(Math.hypot(cx, cy - 0.2, cz)).toBeLessThan(0.7);
    expect(r).toBeGreaterThan(0.5);
    expect(r).toBeLessThan(3);
  });
  test('壊れた入力の見分け', () => {
    const k = openKernels();
    expect(k.gs_head_splat(33)).toBe(1);
    const t = (s: string) => { const b = new TextEncoder().encode(s); return k.gs_head(put(k, b), b.length); };
    expect(t('not a ply')).toBe(1);
    expect(t('ply\nformat binary_little_endian 1.0\nelement vertex 1\nproperty float x\nproperty float y\nproperty float z\nend_header\n')).toBe(2);
    const props = ['x', 'y', 'z', 'f_dc_0', 'f_dc_1', 'f_dc_2', 'opacity', 'scale_0', 'scale_1', 'scale_2', 'rot_0', 'rot_1', 'rot_2', 'rot_3'].map(p => 'property float ' + p + '\n').join('');
    expect(t('ply\nformat ascii 1.0\nelement vertex 1\n' + props + 'end_header\n')).toBe(3);
    expect(t('ply\nformat binary_little_endian 1.0\nelement vertex 1\n' + props)).toBe(4);
    expect(t('ply\nformat binary_little_endian 1.0\nelement vertex 1\n' + props + 'end_header\n')).toBe(0);
  });
  test('有限でない値の点は読み飛ばす', () => {
    const b = splatBytes(g.slice(0, 3));
    new DataView(b.buffer).setFloat32(32, NaN, true);   // 2 つ目の x
    expect(readAll(b, true).n).toBe(2);
  });
});
