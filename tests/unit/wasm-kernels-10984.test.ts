// 【追加 0.10984】3D メッシュの読み取り結果 (入れ物と要素) を STEP の表示の形にする所 (src/mesh/convert.ts の meshToStepGeom) を rust/kernels
// (step_geom.rs の step_geom_bucket・step_geom_els) に移したものが、0.10983 までの TypeScript (tests/unit/ref/mesh-10984/ に凍結。convertOcct も 0.10982 の
// TypeScript) と同じ部品・木・束・三角形の数・残りの数を返すかを比べる。乱数で作った入れ物 (範囲の外の番号・短い法線と uv・NaN と -0 の値・
// 範囲が番号の外まで・同じ要素がいくつもの入れ物に・画像の有り無し) と要素 (同じ id・範囲の無い要素) を両方に渡す。
// 束の頂点の上限と三角形の上限は小さくする。回数は KERNELS_FUZZ (既定 2000)、種は KERNELS_SEED。
import { describe, expect, test, vi } from 'vitest';
import crypto from 'node:crypto';

vi.mock('../../src/common/limits', async (orig) => ({ ...(await orig() as object), IFC_GEOM_BATCH_VERTS: 40, STEP_TRIS: 40, STEP_TREE_NODES: 30 }));
const { meshToStepGeom } = await import('../../src/mesh/convert');
const Ref = await import('./ref/mesh-10984/convert');

/* eslint-disable @typescript-eslint/no-explicit-any */
const N = Number(process.env.KERNELS_FUZZ || 2000);
let seed = Number(process.env.KERNELS_SEED || 10984) >>> 0;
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
const val = () => (chance(15) ? pick([NaN, -0, 0, Infinity, 1e30]) : (rnd(2000) - 1000) / 7);
const f32 = (n: number) => Float32Array.from({ length: Math.max(0, n) }, val);
function geom(): any {
  const ids = Array.from({ length: 1 + rnd(8) }, () => (chance(10) ? pick([-0, 0.5, NaN, 1e9]) : rnd(10)));
  const buckets = Array.from({ length: rnd(6) }, () => {
    const nv = rnd(25);
    const ni = rnd(40) * (chance(4) ? 1 : 3);
    const indices = Uint32Array.from({ length: ni }, () => rnd(nv + (chance(8) ? 3 : 0)));
    const ranges = Array.from({ length: rnd(4) }, () => {
      const start = rnd(ni + 1);
      return { elementId: chance(6) ? rnd(12) : pick(ids), start, count: chance(8) ? rnd(10) : rnd(ni - start + 1) };
    });
    const b: any = {
      category: null, categoryName: null, color: chance(10) ? [-0, 1.5, NaN] : [rnd(100) / 100, rnd(100) / 100, rnd(100) / 100],
      positions: f32(nv * 3 + (chance(8) ? rnd(3) - 1 : 0)), normals: f32(chance(5) ? nv * 3 - rnd(4) : nv * 3), indices, ranges,
    };
    if (chance(2)) b.uvs = f32(chance(6) ? nv * 2 - rnd(3) : nv * 2);
    if (chance(2)) b.texture = chance(6) ? pick([null, -1, 1.5]) : rnd(3);
    return b;
  });
  const elements = ids.map((id, i) => ({ id, category: null, categoryName: chance(2) ? 'c' + i : null, className: 'X', name: chance(2) ? 'e' + i : null, typeName: chance(3) ? 't' : null, familyName: null, levelId: null, levelName: null, bbox: null }));
  return { units: 'm', up: 'z', bbox: null, buckets, elements, ...(chance(3) ? { textures: [{ name: 'a.png' }] } : {}), stats: {}, warnings: [] };
}

describe('3D メッシュの部品分けを部品で行う (0.10984)', () => {
  test('乱数の読み取り結果で前の TypeScript と同じ', () => {
    let batches = 0, uv = 0, rest = 0;
    for (let i = 0; i < N; i++) {
      const g = geom();
      const a = meshToStepGeom(g), r = Ref.meshToStepGeom(g);
      expect(fp(a), String(i)).toBe(fp(r));
      batches += r.batches.length; uv += r.batches.filter(b => b.uv).length; if (r.rest) rest++;
    }
    expect(batches).toBeGreaterThan(N / 2);
    expect(uv).toBeGreaterThan(N / 10);
    expect(rest).toBeGreaterThan(N / 100);
  });
});
