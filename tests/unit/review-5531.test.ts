// 誤り・安定のレビュー 13 巡目 2 回目 (0.5531): 3D の形の数でない位置・向き (mesh/common の GeomBuilder.addMesh)
import { describe, expect, test } from 'vitest';
import { readMesh } from '../../src/mesh/index';

const obj = (s: string) => new TextEncoder().encode(s);
const allFinite = (a: ArrayLike<number>) => { for (let i = 0; i < a.length; i++) if (!Number.isFinite(a[i])) return false; return true; };
const tris = (g: any) => g.buckets.reduce((n: number, b: any) => n + b.indices.length / 3, 0);

describe('S1 数でない向き・位置の頂点', () => {
  test('長さが無限大の向き (vn 0 0 1e309) は上向きにする (NaN にしない)', async () => {
    const r = await readMesh(obj('v 0 0 0\nv 1 0 0\nv 0 1 0\nvn 0 0 1e309\nf 1//1 2//1 3//1\n'));
    const g = r.geometry;
    expect(tris(g)).toBe(1);
    for (const b of g.buckets) expect(allFinite(b.normals)).toBe(true);
  });
  test('単精度に入らない位置 (1e39) の頂点を使う三角形は描かず、原点へ伸ばさない (向きのある形)', async () => {
    const r = await readMesh(obj('v 0 0 0\nv 1 0 0\nv 0 1 0\nv 1e39 1 0\nvn 0 0 1\nf 1//1 2//1 3//1\nf 2//1 4//1 3//1\n'));
    const g = r.geometry;
    expect(tris(g)).toBe(1);
    for (const b of g.buckets) expect(allFinite(b.positions)).toBe(true);
    expect(g.bbox.max[0]).toBeLessThanOrEqual(1);
  });
  test('向きの無い形 (平らな陰) でも同じ', async () => {
    const r = await readMesh(obj('v 0 0 0\nv 1 0 0\nv 0 1 0\nv 1e39 1 0\nf 1 2 3\nf 2 4 3\n'));
    const g = r.geometry;
    expect(tris(g)).toBe(1);
    for (const b of g.buckets) { expect(allFinite(b.positions)).toBe(true); expect(allFinite(b.normals)).toBe(true); }
  });
  test('OBJ の線 (l) の端が無限大 (-1e309) なら、その線分を入れない', async () => {
    const r = await readMesh(obj('v -1e309 0 0\nv 1 0 0\nv 1 1 0\nv 0 1 0\nf 2 3 4\nl 1 2\nl 2 3\n'));
    const g: any = r.geometry;
    const segs = (g.edges || []).reduce((n: number, e: any) => { expect(allFinite(e.positions)).toBe(true); return n + e.positions.length / 6; }, 0);
    expect(segs).toBeGreaterThan(0);
  });
});
