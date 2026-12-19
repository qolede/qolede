// 【追加 0.11513】STEP・IGES と 3D メッシュの三角形を表示の頂点の束にする所 (src/occt/convert.ts の convertOcct) を rust/kernels (step_geom.rs) に
// 移したものが、0.11512 までの TypeScript (tests/unit/ref/occt-11513/ に凍結) と同じ部品・木・束 (頂点のバイト・番号・uv・画像の番号)・
// 三角形の数・残りの数を返すかを比べる。乱数で作った読み取り結果 (配列と型付き配列・範囲の外や半端や負や -0 や NaN の番号・短い法線と uv・
// 型の違う色・面の範囲・画像の番号) を両方に渡す。束の頂点の上限と三角形の上限は小さくして、束の切り替えと打ち切りも通す。
// 回数は KERNELS_FUZZ (既定 2000)、種は KERNELS_SEED。
import { describe, expect, test, vi } from 'vitest';
import crypto from 'node:crypto';

vi.mock('../../src/common/limits', async (orig) => ({ ...(await orig() as object), IFC_GEOM_BATCH_VERTS: 40, STEP_TRIS: 120, STEP_TREE_NODES: 30 }));
const { convertOcct } = await import('../../src/occt/convert');
const Ref = await import('./ref/occt-11513/convert');

/* eslint-disable @typescript-eslint/no-explicit-any */
const N = Number(process.env.KERNELS_FUZZ || 2000);
let seed = Number(process.env.KERNELS_SEED || 11513) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };
const pick = <T>(a: T[]): T => a[rnd(a.length)];
const chance = (n: number) => rnd(n) === 0;
const hex = (a: ArrayBuffer | ArrayBufferView) => { const u = a instanceof ArrayBuffer ? new Uint8Array(a) : new Uint8Array(a.buffer, a.byteOffset, a.byteLength); return crypto.createHash('sha256').update(u).digest('hex') + ':' + u.length; };
function fp(g: any): string {
  const walk = (v: unknown): unknown => {
    if (v instanceof ArrayBuffer || ArrayBuffer.isView(v)) return [v.constructor.name, hex(v as ArrayBuffer)];
    if (typeof v === 'number') return Object.is(v, -0) ? '-0' : Number.isFinite(v) ? v : String(v);
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  return JSON.stringify(walk(g));
}
const weirdIdx = () => pick([-1, -0, 0.5, 1 / 3, NaN, 1e9, 2.5, -3, Infinity]);
const val = () => (chance(15) ? pick([NaN, -0, Infinity, 1e40, -1e-50]) : (rnd(2000) - 1000) / 7);
function arr(n: number, f: () => number, typed: 0 | 1 | 2 | 3): ArrayLike<number> {
  const a = Array.from({ length: n }, f);
  return typed === 1 ? Float32Array.from(a) : typed === 2 ? Float64Array.from(a) : typed === 3 ? Uint32Array.from(a.map(x => (Number.isFinite(x) ? Math.abs(x) : 0))) : a;
}
const color = () => (chance(6) ? pick([null, undefined, 'red', [1, 2], [0, 'x', 1], { 0: 1, 1: 1, 2: 1, length: 3 }, [NaN, 0, 0]]) : [rnd(120) / 100 - 0.1, chance(8) ? -0 : rnd(100) / 100, rnd(100) / 100, ...(chance(3) ? [1] : [])]);
function mesh(): any {
  const nv = chance(12) ? rnd(3) : 1 + rnd(30);
  const nt = chance(12) ? 0 : 1 + rnd(25);
  const typed = pick([0, 1, 2] as const);
  const ixVals = () => (chance(20) ? weirdIdx() : rnd(nv + (chance(10) ? 2 : 0)));
  const ix = chance(3) ? arr(nt * 3 + (chance(5) ? rnd(3) : 0), ixVals, 0) : Uint32Array.from(Array.from({ length: nt * 3 }, () => rnd(nv + (chance(10) ? 2 : 0))));
  const m: any = { attributes: {} };
  if (!chance(15)) m.attributes.position = { array: arr(nv * 3 + (chance(6) ? rnd(3) : 0), val, typed) };
  if (!chance(4)) m.attributes.normal = { array: arr(nv * 3 - (chance(5) ? 1 : 0), val, typed) };
  if (chance(2)) m.attributes.uv = { array: arr(nv * 2 - (chance(6) ? 1 : 0), val, typed) };
  if (!chance(15)) m.index = { array: ix };
  if (chance(4)) m.name = pick(['a', '', '部品']);
  if (!chance(3)) m.color = color();
  if (!chance(3)) {
    const nf = 1 + rnd(4);
    m.brep_faces = Array.from({ length: nf }, () => ({
      first: chance(10) ? pick([-2, 1.7, '1', NaN, undefined, 1e12]) : rnd(nt + 1),
      last: chance(10) ? pick([-1, 2.2, '3', NaN, undefined, 1e12]) : rnd(nt + 2),
      color: color(),
      ...(chance(3) ? {} : { tex: chance(8) ? pick([-1, -0, NaN, 1.5, '2', null, 3]) : rnd(3) }),
    }));
  }
  return m;
}
function tree(nm: number, depth = 0): any {
  return { name: chance(3) ? undefined : 'n' + rnd(9), meshes: chance(3) ? undefined : Array.from({ length: rnd(4) }, () => (chance(10) ? pick(['1', -1, 99]) : rnd(nm + 1))), ...(depth < 3 && !chance(2) ? { children: Array.from({ length: rnd(4) }, () => tree(nm, depth + 1)) } : {}) };
}

describe('STEP・メッシュの頂点の束を部品で作る (0.11513)', () => {
  test('乱数の読み取り結果で前の TypeScript と同じ', () => {
    let batches = 0, uv = 0, rest = 0;
    for (let i = 0; i < N; i++) {
      const meshes = Array.from({ length: rnd(12) }, mesh);
      const res: any = { success: true, meshes: chance(20) ? undefined : meshes, ...(chance(3) ? {} : { root: tree(meshes.length) }) };
      const a = convertOcct(res), r = Ref.convertOcct(res);
      expect(fp(a), String(i)).toBe(fp(r));
      batches += r.batches.length; uv += r.batches.filter(b => b.uv).length; if (r.rest) rest++;
    }
    expect(batches).toBeGreaterThan(N);
    expect(uv).toBeGreaterThan(N / 10);
    expect(rest).toBeGreaterThan(N / 50);
  });
});
