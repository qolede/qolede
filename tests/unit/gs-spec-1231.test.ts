// 3DGS の仕様との突き合わせで直した所: 行列で動かす (glTF の節・SPZ の座標系)、線形の色、次数の違う塊、GLB の節の変換。
import { describe, expect, test } from 'vitest';
import { openKernels, type KernelsExports } from '../../src/common/wasm/kernels';
import { GsView } from '../../src/app/formats/points/gs-view';
import { GS_CORE } from '../../src/app/formats/points/gs-render';

// SPZ version 2 の 1 点 (位置 1 2 3・SH の次数 deg)。ext = 座標系の拡張の番号
function spz(deg: number, ext?: number): Uint8Array {
  const sh = [0, 3, 8, 15][deg] * 3, tail = ext === undefined ? 0 : 12;
  const b = new Uint8Array(16 + 9 + 1 + 3 + 3 + 3 + sh + tail), v = new DataView(b.buffer);
  v.setUint32(0, 0x5053474e, true); v.setUint32(4, 2, true); v.setUint32(8, 1, true);
  b[12] = deg; b[13] = 0; b[14] = ext === undefined ? 0 : 2;
  [1, 2, 3].forEach((p, a) => { b[16 + a * 3] = p; });
  b[25] = 255; b.set([128, 128, 128], 26); b.set([180, 150, 130], 29); b.set([128, 128, 128], 32);
  for (let i = 0; i < sh; i++) b[35 + i] = 128 + ((i * 37) % 61) - 30;
  if (ext !== undefined) { const at = 35 + sh; v.setUint32(at, 0xadbe0003, true); v.setUint32(at + 4, 4, true); v.setUint32(at + 8, ext, true); }
  return b;
}
function build(k: KernelsExports, b: Uint8Array): void {
  const p = k.alloc8(b.length) >>> 0;
  new Uint8Array(k.memory.buffer, p, b.length).set(b);
  expect(k.gs_spz_build(p, b.length, 10)).toBe(0);
  k.free8(p, b.length);
}
const one = (k: KernelsExports) => Array.from(new Float32Array(k.memory.buffer, k.gs_ptr() >>> 0, 16));
const color = (k: KernelsExports, eye: number[]) => { k.gs_colors(eye[0], eye[1], eye[2]); return Array.from(new Uint8Array(k.memory.buffer, k.gs_cols_ptr() >>> 0, 3)); };
function transform(k: KernelsExports, a: number[][], t = [0, 0, 0]): void {
  const p = k.alloc8(48) >>> 0;
  new Float32Array(k.memory.buffer, p, 12).set([...a.flat(), ...t]);
  k.gs_transform(p);
  k.free8(p, 48);
}

describe('ガウスを行列で動かす', () => {
  const s = Math.sin(0.7), c = Math.cos(0.7), s2 = Math.sin(1.1), c2 = Math.cos(1.1);
  const rz = [[c, -s, 0], [s, c, 0], [0, 0, 1]], rx = [[1, 0, 0], [0, c2, -s2], [0, s2, c2]];
  const mul = (x: number[][], y: number[][]) => x.map(r => [0, 1, 2].map(j => r[0] * y[0][j] + r[1] * y[1][j] + r[2] * y[2][j]));
  const at = (m: number[][], p: number[], t: number[]) => m.map((r, i) => r[0] * p[0] + r[1] * p[1] + r[2] * p[2] + t[i]);
  for (const [name, m] of [['回転', mul(rz, rx)], ['回転と鏡映', mul(mul(rz, rx), [[-1, 0, 0], [0, 1, 0], [0, 0, 1]])]] as const) {
    test(name + ': 同じだけ動かした目からは同じ色に見える (高次の SH も回る)', () => {
      const k = openKernels();
      build(k, spz(3));
      const eyes = [[5, -1, 0], [0, 4, 9], [-3, -3, -3]], before = eyes.map(e => color(k, e)), p0 = one(k);
      const t = [2, -1, 0.5];
      transform(k, m, t);
      const p1 = one(k);
      at(m, p0.slice(0, 3), t).forEach((v, i) => expect(p1[i]).toBeCloseTo(v, 4));
      eyes.forEach((e, i) => color(k, at(m, e, t)).forEach((v, ch) => expect(Math.abs(v - before[i][ch])).toBeLessThanOrEqual(4)));
      expect(new Set(before.map(String)).size).toBeGreaterThan(1);   // 向きで色が変わる見本であること
    });
  }
  test('拡大は共分散に 2 乗で掛かる', () => {
    const k = openKernels();
    build(k, spz(0));
    const p0 = one(k);
    transform(k, [[2, 0, 0], [0, 2, 0], [0, 0, 2]]);
    const p1 = one(k);
    for (const i of [7, 10, 12]) expect(p1[i]).toBeCloseTo(p0[i] * 4, 5);
  });
});

describe('SPZ の座標系の拡張', () => {
  const pos = (ext?: number) => { const k = openKernels(); build(k, spz(1, ext)); return one(k).slice(0, 3); };
  test('無い・RUB (4) は今までどおり (y z を反転)', () => { expect(pos()).toEqual([1, -2, -3]); expect(pos(4)).toEqual([1, -2, -3]); });
  test('RDF (6) はそのまま、LUF (7) は x y を反転、RFU (12) は軸を入れ替える', () => {
    expect(pos(6)).toEqual([1, 2, 3]);
    expect(pos(7)).toEqual([-1, -2, 3]);
    expect(pos(12)).toEqual([1, -3, 2]);
  });
});

test('線形の色は sRGB に直す', () => {
  const k = openKernels();
  build(k, spz(0));
  const before = one(k).slice(4, 7);
  k.gs_linear_colors();
  one(k).slice(4, 7).forEach((v, i) => expect(v).toBeCloseTo(1.055 * before[i] ** (1 / 2.4) - 0.055, 4));
});

test('次数の違う塊をつなぐと、多い方の次数になる', () => {
  const k = openKernels();
  k.gs_accum_begin();
  build(k, spz(0)); k.gs_accum_push();
  build(k, spz(2)); k.gs_accum_push();
  expect(k.gs_accum_end()).toBe(2);
  expect(k.gs_sh_degree()).toBe(2);
});

test('GLB の節の変換を、このビューアーの座標に直して返す', () => {
  const prim = { extensions: { KHR_gaussian_splatting: {} } };
  const got = GsView.glbPlacements({ meshes: [{ primitives: [prim] }], nodes: [{ translation: [10, 0, 0], children: [1] }, { mesh: 0, translation: [1, 2, 3], scale: [2, 2, 2] }], scenes: [{ nodes: [0] }] });
  expect(got.length).toBe(1);
  expect(Array.from(got[0].m).map(v => v + 0)).toEqual([2, 0, 0, 0, 2, 0, 0, 0, 2, -11, -2, 3]);
});

test('1 を超える不透明度: 中心の塗りつぶしを広げた形は、描く量が不透明度の倍になる', () => {
  const c = 3, f = Math.exp(-c * c / 2), n = 4000;
  const mass = (A: number) => {
    const u = Math.sqrt(GS_CORE.r0 ** 2 + GS_CORE.q * (A - 1)) - GS_CORE.r0;
    let s = 0;
    for (let i = 0; i < n; i++) { const x = (i + 0.5) / n, r = Math.max(0, x - u) * c / (1 - u); s += (Math.exp(-r * r / 2) - f) * x / n; }
    return s;
  };
  for (const A of [1.25, 1.5625]) expect(mass(A) / mass(1)).toBeCloseTo(A, 4);
});

// 1 点だけの PLY (欄は名前と値の組。表の要素が前に付くのが圧縮 PLY)
function ply(elements: Array<{ name: string; type: string; props: string[]; values: number[] }>): Uint8Array {
  const head = 'ply\nformat binary_little_endian 1.0\n' + elements.map(e => 'element ' + e.name + ' 1\n' + e.props.map(p => 'property ' + e.type + ' ' + p + '\n').join('')).join('') + 'end_header\n';
  const body = elements.flatMap(e => [...new Uint8Array((e.type === 'uint' ? Uint32Array : Float32Array).from(e.values).buffer)]);
  return new Uint8Array([...new TextEncoder().encode(head), ...body]);
}
function readPly(b: Uint8Array): { k: KernelsExports; h: number[] } {
  const k = openKernels();
  const put = (x: Uint8Array) => { const p = k.alloc8(x.length) >>> 0; new Uint8Array(k.memory.buffer, p, x.length).set(x); return p; };
  expect(k.gs_head(put(b), b.length)).toBe(0);
  const h = Array.from(new Float64Array(k.memory.buffer, k.f64_ptr() >>> 0, 9));
  if (h[3] === 2) { const tb = b.subarray(h[4], h[4] + h[5] * h[8]); expect(k.gs_set_chunks(put(tb), tb.length)).toBe(0); }
  k.gs_begin(1, 100);
  const body = b.subarray(h[1], h[1] + h[2]);
  expect(k.gs_chunk(put(body), body.length, 0)).toBe(1);
  return { k, h };
}
const BASE = ['x', 'y', 'z', 'f_dc_0', 'f_dc_1', 'f_dc_2', 'opacity', 'scale_0', 'scale_1', 'rot_0', 'rot_1', 'rot_2', 'rot_3'];

test('2DGS の PLY (大きさが 2 つ) は 3 つ目の大きさ 0 で読む', () => {
  const a = one(readPly(ply([{ name: 'vertex', type: 'float', props: BASE, values: [0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0] }])).k);
  expect([a[7], a[10], a[12]]).toEqual([1, 1, 0]);
});

test('opacity_linear があれば、1 を超える不透明度もそのまま読む', () => {
  const a = one(readPly(ply([{ name: 'vertex', type: 'float', props: [...BASE, 'scale_2', 'opacity_linear'], values: [0, 0, 0, 0, 0, 0, 30, 0, 0, 1, 0, 0, 0, 0, 1.5] }])).k);
  expect(a[3]).toBe(1.5);
});

test('色の範囲が無い (欄が 12 の) 圧縮 PLY も読む', () => {
  const chunk = ['min_x', 'min_y', 'min_z', 'max_x', 'max_y', 'max_z', 'min_scale_x', 'min_scale_y', 'min_scale_z', 'max_scale_x', 'max_scale_y', 'max_scale_z'];
  const r = readPly(ply([
    { name: 'chunk', type: 'float', props: chunk, values: [1, 2, 3, 1, 2, 3, 0, 0, 0, 0, 0, 0] },
    { name: 'vertex', type: 'uint', props: ['packed_position', 'packed_rotation', 'packed_scale', 'packed_color'], values: [0, 0, 0, 0xff3300ff] },
  ]));
  expect(r.h[8]).toBe(48);
  const a = one(r.k);
  expect(a.slice(0, 4)).toEqual([1, 2, 3, 1]);
  [1, 0.2, 0].forEach((v, i) => expect(a[4 + i]).toBeCloseTo(v, 5));
});

test('にじみ止め (mip) の印を PLY の注記と SPZ の見出しから読む', () => {
  const plain = ply([{ name: 'vertex', type: 'float', props: [...BASE, 'scale_2'], values: [0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0] }]);
  const withComment = (c: string) => new TextEncoder().encode(new TextDecoder('latin1').decode(plain).replace('element', 'comment ' + c + '\nelement'));
  expect(readPly(plain).k.gs_antialiased()).toBe(0);
  expect(readPly(withComment('SplatRenderMode: mip')).k.gs_antialiased()).toBe(1);
  expect(readPly(withComment('postshot.anti_aliasing=1')).k.gs_antialiased()).toBe(1);
  const b = spz(0), k = openKernels();
  b[14] = 1;
  build(k, b);
  expect(k.gs_antialiased()).toBe(1);
});

test('glTF の並べ替えは目から遠い順 (向きの順とは横に離れた点で違う)', () => {
  const k = openKernels();
  k.gs_accum_begin();
  for (const p of [[0, 0, 5], [20, 0, 1]]) { build(k, spz(0)); transform(k, [[1, 0, 0], [0, 1, 0], [0, 0, 1]], [p[0] - 1, p[1] + 2, p[2] + 3]); k.gs_accum_push(); }
  k.gs_accum_end();
  const order = () => Array.from(new Uint32Array(k.memory.buffer, k.gs_idx_ptr() >>> 0, 2));
  k.gs_sort(0, 0, 1); expect(order()).toEqual([0, 1]);
  k.gs_sort_eye(0, 0, 0); expect(order()).toEqual([1, 0]);
});
