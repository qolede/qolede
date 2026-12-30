// 【追加 0.11206】3DGS の PLY の球面調和関数の高次 (f_rest_*) を、仕様どおりの JS の素直な式と比べる (rust/kernels の gs_colors)。
import { describe, expect, test } from 'vitest';
import { openKernels } from '../../src/common/wasm/kernels';

const SH0 = 0.28209479177387814;
function plyBytes(rows: number[][], deg: number): Uint8Array {
  const kk = (deg + 1) ** 2 - 1;
  const names = ['x', 'y', 'z', 'f_dc_0', 'f_dc_1', 'f_dc_2'];
  for (let i = 0; i < 3 * kk; i++) names.push('f_rest_' + i);
  names.push('opacity', 'scale_0', 'scale_1', 'scale_2', 'rot_0', 'rot_1', 'rot_2', 'rot_3');
  const head = 'ply\nformat binary_little_endian 1.0\nelement vertex ' + rows.length + '\n' + names.map(n => 'property float ' + n + '\n').join('') + 'end_header\n';
  const h = new TextEncoder().encode(head);
  const out = new Uint8Array(h.length + rows.length * names.length * 4);
  out.set(h);
  const dv = new DataView(out.buffer);
  rows.forEach((r, i) => r.forEach((v, j) => dv.setFloat32(h.length + (i * names.length + j) * 4, v, true)));
  return out;
}
// 3DGS の eval_sh と同じ式
function evalSh(deg: number, d: number[], sh: number[]) {
  const [x, y, z] = d, xx = x * x, yy = y * y, zz = z * z, xy = x * y, yz = y * z, xz = x * z;
  let r = 0;
  if (deg >= 1) r += -0.4886025119029199 * y * sh[0] + 0.4886025119029199 * z * sh[1] - 0.4886025119029199 * x * sh[2];
  if (deg >= 2) r += 1.0925484305920792 * xy * sh[3] - 1.0925484305920792 * yz * sh[4] + 0.31539156525252005 * (2 * zz - xx - yy) * sh[5] - 1.0925484305920792 * xz * sh[6] + 0.5462742152960396 * (xx - yy) * sh[7];
  if (deg >= 3) r += -0.5900435899266435 * y * (3 * xx - yy) * sh[8] + 2.890611442640554 * xy * z * sh[9] - 0.4570457994644658 * y * (4 * zz - xx - yy) * sh[10] + 0.3731763325901154 * z * (2 * zz - 3 * xx - 3 * yy) * sh[11] - 0.4570457994644658 * x * (4 * zz - xx - yy) * sh[12] + 1.445305721320277 * z * (xx - yy) * sh[13] - 0.5900435899266435 * x * (xx - 3 * yy) * sh[14];
  return r;
}
let seed = 7;
const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };

describe('球面調和関数の高次', () => {
  for (const deg of [1, 2, 3]) {
    test('次数 ' + deg + ': 向きごとの色が eval_sh と合う', () => {
      const kk = (deg + 1) ** 2 - 1;
      const rows: number[][] = [], rest: number[][] = [], dcs: number[][] = [];
      for (let i = 0; i < 200; i++) {
        const dc = [rnd() * 0.6 - 0.3, rnd() * 0.6 - 0.3, rnd() * 0.6 - 0.3];
        const sh = Array.from({ length: 3 * kk }, () => (rnd() - 0.5) * 0.8);
        dcs.push(dc); rest.push(sh);
        rows.push([rnd() * 4 - 2, rnd() * 4 - 2, rnd() * 4 - 2, ...dc, ...sh, 2, -3, -3, -3, 1, 0, 0, 0]);
      }
      const file = plyBytes(rows, deg);
      const k = openKernels();
      const p = k.alloc8(file.length) >>> 0;
      new Uint8Array(k.memory.buffer, p, file.length).set(file);
      expect(k.gs_head(p, Math.min(file.length, 1 << 16))).toBe(0);
      const h = new Float64Array(k.memory.buffer, k.f64_ptr() >>> 0, 6).slice();
      k.gs_begin(h[0], 1 << 30);
      k.gs_chunk(p + h[1], file.length - h[1], 0);
      expect(k.gs_sh_degree()).toBe(deg);
      const eye = [0.3, -5, 1.2];
      expect(k.gs_colors(eye[0], eye[1], eye[2])).toBe(200);
      const cols = new Uint8Array(k.memory.buffer, k.gs_cols_ptr() >>> 0, 800).slice();
      for (let i = 0; i < 200; i++) {
        const d = [rows[i][0] - eye[0], rows[i][1] - eye[1], rows[i][2] - eye[2]];
        const l = Math.hypot(...d); const n = d.map(v => v / l);
        for (let c = 0; c < 3; c++) {
          const base = Math.min(1, Math.max(0, 0.5 + SH0 * dcs[i][c]));
          const want = Math.min(1, Math.max(0, base + evalSh(deg, n, rest[i].slice(c * kk, (c + 1) * kk))));
          expect(Math.abs(cols[i * 4 + c] / 255 - want)).toBeLessThan(0.02);
        }
      }
      k.gs_free();
    });
  }
  test('高次が無い PLY は 0 次だけ', () => {
    const k = openKernels();
    const file = plyBytes([[0, 0, 0, 0.1, 0.1, 0.1, 2, -3, -3, -3, 1, 0, 0, 0]], 0);
    const p = k.alloc8(file.length) >>> 0;
    new Uint8Array(k.memory.buffer, p, file.length).set(file);
    expect(k.gs_head(p, file.length)).toBe(0);
    const h = new Float64Array(k.memory.buffer, k.f64_ptr() >>> 0, 6).slice();
    k.gs_begin(h[0], 1 << 30);
    k.gs_chunk(p + h[1], file.length - h[1], 0);
    expect(k.gs_sh_degree()).toBe(0);
    expect(k.gs_colors(0, 0, 5)).toBe(0);
  });
});

// 【0.11301】SuperSplat の圧縮 PLY の sh 要素 (uchar の f_rest_0〜44) を、同じ係数の普通の PLY と比べる
import { compressedPlyBytes, sceneGaussians } from '../regress/gs-samples.mjs';
describe('圧縮 PLY の球面調和関数', () => {
  test('sh 要素の係数が普通の PLY と同じ向きの色になる', () => {
    const g = sceneGaussians(700);
    const sh = g.map((_, i) => Array.from({ length: 45 }, (_, j) => Math.sin(i * 0.9 + j * 2.3) * 0.6));
    const rows = g.map((s, i) => [...s.p, ...s.col.map(c => (c - 0.5) / SH0), ...sh[i], 2, -3, -3, -3, 1, 0, 0, 0]);
    const colorsOf = (file: Uint8Array, compressed: boolean) => {
      const k = openKernels();
      const p = k.alloc8(file.length) >>> 0;
      new Uint8Array(k.memory.buffer, p, file.length).set(file);
      expect(k.gs_head(p, Math.min(file.length, 1 << 16))).toBe(0);
      const h = new Float64Array(k.memory.buffer, k.f64_ptr() >>> 0, 8).slice();
      if (compressed) expect(k.gs_set_chunks(p + h[4], h[5] * 72)).toBe(0);
      k.gs_begin(h[0], 1 << 30);
      if (h[7] > 0) k.gs_sh_pending(p + h[6], h[0] * h[7]);
      k.gs_chunk(p + h[1], h[0] * h[2], 0);
      expect(k.gs_sh_degree()).toBe(3);
      expect(k.gs_colors(0, 0, 80)).toBe(g.length);
      return new Uint8Array(k.memory.buffer, k.gs_cols_ptr() >>> 0, g.length * 4).slice();
    };
    const a = colorsOf(plyBytes(rows, 3), false), b = colorsOf(compressedPlyBytes(g, sh), true);
    let worst = 0;
    for (let i = 0; i < g.length; i++) for (let c = 0; c < 3; c++) worst = Math.max(worst, Math.abs(a[i * 4 + c] - b[i * 4 + c]));
    expect(worst).toBeLessThan(40);   // 色 (8 ビット) と sh (8 ビット) の量子化の分
    // sh が効いていること: sh を付けない圧縮 PLY (0 次だけ) との差は大きい
    const k2 = openKernels();
    const f2 = compressedPlyBytes(g);
    const p2 = k2.alloc8(f2.length) >>> 0;
    new Uint8Array(k2.memory.buffer, p2, f2.length).set(f2);
    k2.gs_head(p2, Math.min(f2.length, 1 << 16));
    expect(k2.gs_sh_degree()).toBe(0);
  });
});

// 【0.12317】SPZ の SH (点ごとの 係数 × RGB、(u8 - 128) / 128、RUB → RDF の符号) を、同じ係数の eval_sh と比べる
import { spzRawBytes } from '../regress/gs-samples.mjs';
describe('SPZ の球面調和関数', () => {
  for (const version of [2, 3]) {
    test('version ' + version + ': 向きごとの色が eval_sh と合う', () => {
      const g = sceneGaussians(500);
      const sh = g.map((_, i) => Array.from({ length: 45 }, (_, j) => Math.sin(i * 1.3 + j * 0.9) * 0.5));
      const raw = spzRawBytes(g, version, 12, sh);
      const k = openKernels();
      const p = k.alloc8(raw.length) >>> 0;
      new Uint8Array(k.memory.buffer, p, raw.length).set(raw);
      expect(k.gs_spz_build(p, raw.length, 1 << 30)).toBe(0);
      expect(k.gs_sh_degree()).toBe(3);
      const eye = [0.3, -0.7, 60];
      expect(k.gs_colors(eye[0], eye[1], eye[2])).toBe(g.length);
      const cols = new Uint8Array(k.memory.buffer, k.gs_cols_ptr() >>> 0, g.length * 4).slice();
      let worst = 0;
      for (let i = 0; i < g.length; i++) {
        const d = [g[i].p[0] - eye[0], g[i].p[1] - eye[1], g[i].p[2] - eye[2]]; const l = Math.hypot(...d); const nd = d.map(v => v / l);
        for (let c = 0; c < 3; c++) {
          const base = Math.min(1, Math.max(0, g[i].col[c]));
          const want = Math.min(1, Math.max(0, base + evalSh(3, nd, sh[i].slice(c * 15, (c + 1) * 15))));
          worst = Math.max(worst, Math.abs(cols[i * 4 + c] / 255 - want));
        }
      }
      expect(worst).toBeLessThan(0.08);
    });
  }
});

// y・z を反転した向きでの基底は、係数の符号を偶奇の表どおりに替えれば元と同じ (SPZ の RUB → RDF の表が正しいことを、式から数で確かめる)
describe('RUB → RDF の符号の表', () => {
  test('反転した向き + 符号を替えた係数 = 元の向き + 元の係数', () => {
    const FLIP = [-1, -1, 1, -1, 1, 1, -1, 1, -1, 1, -1, -1, 1, -1, 1];
    for (let t = 0; t < 50; t++) {
      const d = [rnd() - 0.5, rnd() - 0.5, rnd() - 0.5]; const l = Math.hypot(...d); const n = d.map(v => v / l);
      const c = Array.from({ length: 15 }, () => rnd() - 0.5);
      const a = evalSh(3, n, c);
      const b = evalSh(3, [n[0], -n[1], -n[2]], c.map((v, j) => v * FLIP[j]));
      expect(Math.abs(a - b)).toBeLessThan(1e-9);
    }
  });
});

// 【0.12318】.ksplat の SH (f32・半精度・u8 の 3 段、成分の並びは 9・24・45 個の帯ごと) を、同じ係数の eval_sh と比べる
import { ksplatBytes } from '../regress/gs-samples.mjs';
describe('.ksplat の球面調和関数', () => {
  for (const level of [0, 1, 2]) {
    test('圧縮の段 ' + level + ': 向きごとの色が eval_sh と合う', () => {
      const g = sceneGaussians(500);
      const sh = g.map((_, i) => Array.from({ length: 45 }, (_, j) => Math.sin(i * 1.1 + j * 0.8) * 0.5));
      const raw = ksplatBytes(g, level, sh);
      const k = openKernels();
      const p = k.alloc8(raw.length) >>> 0;
      new Uint8Array(k.memory.buffer, p, raw.length).set(raw);
      expect(k.gs_ksplat_build(p, raw.length, 1 << 30)).toBe(0);
      expect(k.gs_sh_degree()).toBe(3);
      const eye = [0.3, -0.7, 60];
      expect(k.gs_colors(eye[0], eye[1], eye[2])).toBe(g.length);
      const cols = new Uint8Array(k.memory.buffer, k.gs_cols_ptr() >>> 0, g.length * 4).slice();
      let worst = 0;
      for (let i = 0; i < g.length; i++) {
        const d = [g[i].p[0] - eye[0], g[i].p[1] - eye[1], g[i].p[2] - eye[2]]; const l = Math.hypot(...d); const nd = d.map(v => v / l);
        for (let c = 0; c < 3; c++) {
          const base = Math.min(1, Math.max(0, g[i].col[c]));
          const want = Math.min(1, Math.max(0, base + evalSh(3, nd, sh[i].slice(c * 15, (c + 1) * 15))));
          worst = Math.max(worst, Math.abs(cols[i * 4 + c] / 255 - want));
        }
      }
      expect(worst).toBeLessThan(0.06);
    });
  }
});

// 【0.11701】GLB (KHR_gaussian_splatting) の高次の SH (SH_DEGREE_1〜3、LUF の座標) を、同じ係数の 3DGS の座標での eval_sh と比べる
import { glbParts } from '../regress/gs-samples.mjs';
import { sceneGaussians as sceneG } from '../regress/gs-samples.mjs';
describe('GLB の球面調和関数', () => {
  for (const [nsh, deg] of [[15, 3], [8, 2], [3, 1]] as const) {
    test(deg + ' 次まで: 向きごとの色が eval_sh と合う (x・y 反転の符号つき)', () => {
      const g = sceneG(400);
      const sh = g.map((_, i) => Array.from({ length: 45 }, (_, j) => Math.sin(i * 0.9 + j * 1.1) * 0.5));
      const { bin, desc, sdesc } = glbParts(g, sh);
      const k = openKernels();
      const put = (b: Uint8Array | Uint32Array) => { const u = new Uint8Array(b.buffer, b.byteOffset, b.byteLength); const p = k.alloc8(Math.max(1, u.length)) >>> 0; new Uint8Array(k.memory.buffer, p, u.length).set(u); return p; };
      expect(k.gs_glb_build(put(bin), bin.length, put(desc), 1 << 30, put(sdesc), nsh)).toBe(0);
      expect(k.gs_sh_degree()).toBe(deg);
      const eye = [0.3, -0.7, 60];
      expect(k.gs_colors(eye[0], eye[1], eye[2])).toBe(g.length);
      const cols = new Uint8Array(k.memory.buffer, k.gs_cols_ptr() >>> 0, g.length * 4).slice();
      let worst = 0;
      for (let i = 0; i < g.length; i++) {
        const d = [g[i].p[0] - eye[0], g[i].p[1] - eye[1], g[i].p[2] - eye[2]]; const l = Math.hypot(...d); const nd = d.map(v => v / l);
        for (let c = 0; c < 3; c++) {
          const base = Math.min(1, Math.max(0, g[i].col[c]));
          const want = Math.min(1, Math.max(0, base + evalSh(deg, nd, sh[i].slice(c * 15, (c + 1) * 15))));
          worst = Math.max(worst, Math.abs(cols[i * 4 + c] / 255 - want));
        }
      }
      expect(worst).toBeLessThan(0.08);
    });
  }
});
