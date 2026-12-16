// 【追加 0.5421】107 回目のコード全体レビュー (速さ 1/10、13 巡目) で直した所の試験。採否は docs/changes/5421.md
//   ・meshToStepGeom: 0.5411 までの書き方 (Map と number[]) と、乱数の入れ物 (範囲を飛び飛びに・テクスチャーあり/なし) で同じ結果か
//   ・OBJ の法線の無い面 (GrowF64): 面ごとに頂点の値がそのまま入るか (n 角形は扇に分ける)
import { describe, expect, test } from 'vitest';
import { meshToStepGeom } from '../../src/mesh/convert';
import { convertOcct, type OcctMesh, type OcctNode } from '../../src/occt/convert';
import { readObj } from '../../src/mesh/obj';
import type { RvtGeometry } from '../../src/mesh/types';

// 0.5411 までの meshToStepGeom
function oldMeshToStepGeom(g: RvtGeometry) {
  const byEl = new Map<number, { b: number; start: number; count: number }[]>();
  g.buckets.forEach((bk, b) => { for (const r of bk.ranges) { let a = byEl.get(r.elementId); if (!a) byEl.set(r.elementId, a = []); a.push({ b, start: r.start, count: r.count }); } });
  const meshes: OcctMesh[] = [], kids: OcctNode[] = [];
  for (const el of g.elements) {
    const rs = byEl.get(el.id);
    if (!rs) continue;
    let nv = 0, ni = 0;
    for (const r of rs) ni += r.count;
    const pos: number[] = [], nor: number[] = [], index = new Uint32Array(ni);
    const faces: { first: number; last: number; color: number[] | null; tex?: number }[] = [];
    const textured = rs.some(r => g.buckets[r.b].uvs);
    const uv: number[] = [];
    let k = 0;
    for (const r of rs) {
      const bk = g.buckets[r.b];
      const map = new Map<number, number>();
      const first = k / 3;
      for (let i = r.start; i < r.start + r.count; i++) {
        const v = bk.indices[i];
        let w = map.get(v);
        if (w === undefined) {
          w = nv++; map.set(v, w);
          pos.push(bk.positions[v * 3] * 1000, bk.positions[v * 3 + 1] * 1000, bk.positions[v * 3 + 2] * 1000);
          nor.push(bk.normals[v * 3] || 0, bk.normals[v * 3 + 1] || 0, bk.normals[v * 3 + 2] || 0);
          if (textured) uv.push(bk.uvs ? bk.uvs[v * 2] : 0, bk.uvs ? bk.uvs[v * 2 + 1] : 0);
        }
        index[k++] = w;
      }
      faces.push({ first, last: k / 3 - 1, color: [...bk.color], ...(bk.uvs && bk.texture !== undefined ? { tex: bk.texture } : {}) });
    }
    const name = el.name || el.typeName || el.categoryName || '';
    meshes.push({ name, color: faces.length === 1 ? faces[0].color : null, brep_faces: faces.length > 1 || textured ? faces : undefined,
      attributes: { position: { array: pos }, normal: { array: nor }, ...(textured ? { uv: { array: uv } } : {}) }, index: { array: index } });
    kids.push({ name, meshes: [meshes.length - 1] });
  }
  const out = convertOcct({ success: true, root: { name: '', meshes: [], children: kids }, meshes });
  if (g.textures?.length) out.textures = g.textures;
  return out;
}

let seed = 7;
const rnd = (k: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % k; };
function randomGeom(): RvtGeometry {
  const nEl = 1 + rnd(5), nB = 1 + rnd(4);
  const elements = Array.from({ length: nEl }, (_, i) => ({ id: i + 1, category: null, categoryName: rnd(2) ? 'c' : null, className: 'X', name: rnd(3) ? 'e' + i : null, typeName: null, familyName: null, levelId: null, levelName: null, bbox: null }));
  const buckets = Array.from({ length: nB }, (_, b) => {
    const nv = 3 + rnd(40);
    const positions = new Float32Array(nv * 3).map(() => (rnd(2000) - 1000) / 7);
    const normals = new Float32Array(nv * 3).map(() => rnd(5) ? (rnd(200) - 100) / 100 : NaN);
    const uvs = rnd(2) ? new Float32Array(nv * 2).map(() => rnd(100) / 100) : undefined;
    const ranges: { elementId: number; start: number; count: number }[] = [];
    const idx: number[] = [];
    for (let r = rnd(4); r >= 0; r--) {
      const start = idx.length, count = 3 * (1 + rnd(20));
      for (let i = 0; i < count; i++) idx.push(rnd(nv));
      ranges.push({ elementId: 1 + rnd(nEl), start, count });
    }
    return { materialId: b + 1, color: [rnd(256) / 255, rnd(256) / 255, rnd(256) / 255], positions, normals, indices: Uint32Array.from(idx), ranges, ...(uvs ? { uvs, texture: rnd(2) } : {}) };
  });
  return { units: 'm', up: 'z', bbox: { min: [0, 0, 0], max: [1, 1, 1] }, buckets, elements, materials: [], stats: { elements: nEl, triangles: 0, skippedFaces: 0, ms: 0 }, warnings: [] } as unknown as RvtGeometry;
}
const same = (a: unknown) => JSON.stringify(a, (_k, v) => v instanceof ArrayBuffer ? Array.from(new Uint8Array(v)) : ArrayBuffer.isView(v) ? Array.from(v as unknown as ArrayLike<number>) : v);

describe('0.5421 R1 meshToStepGeom を番号の表と Float64Array で', () => {
  test('乱数の入れ物 1,000 通りで 0.5411 までと同じ', () => {
    for (let n = 0; n < 1000; n++) {
      const g = randomGeom();
      expect(same(meshToStepGeom(g))).toBe(same(oldMeshToStepGeom(g)));
    }
  });
});

describe('0.5421 R2 OBJ の法線の無い面を倍精度の配列に', () => {
  test('三角形・四角形・五角形の値', async () => {
    const obj = 'v 0 0 0\nv 1 0 0\nv 1 1 0\nv 0 1 0\nv 0.5 2 0.25\nf 1 2 3\nf 1 2 3 4\nf 1 2 3 5 4\n';
    const r = await readObj(new TextEncoder().encode(obj));
    expect(r.geometry.stats.triangles).toBe(1 + 2 + 3);
    const g = meshToStepGeom(r.geometry);
    expect(g.tris).toBe(6);
    // Y が上 → Z が上 (x, -z, y)。単位は m (一番長い辺 2)
    const f = new Float32Array(g.batches[0].data);
    const xs: number[][] = [];
    for (let v = 0; v < g.batches[0].nV; v++) xs.push([f[v * 8], f[v * 8 + 1], f[v * 8 + 2]].map(x => Math.round(x * 1000) / 1000));
    expect(xs).toContainEqual([500, -250, 2000]);
    expect(xs).toContainEqual([1000, 0, 1000]);
  });
});
