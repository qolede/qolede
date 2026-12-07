// 【追加 0.1422】glTF の圧縮 (meshopt・Draco)。同じ形 (球 2 つ、赤と青) を圧縮なしと圧縮ありで書き出した見本
// (tests/fixtures/gltf-compress-make.mjs が作る) を読み、三角形の数・範囲・色が圧縮なしと同じになることを確かめる
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { readMesh } from '../../src/mesh/index';

const load = (n: string) => new Uint8Array(fs.readFileSync(new URL('../fixtures/mesh/sphere2-' + n + '.glb', import.meta.url)));
const sum = async (n: string) => {
  const r = await readMesh(load(n));
  if (r.kind !== '3d') throw new Error('3d でない');
  const g = r.geometry;
  return { tris: g.stats.triangles, min: g.bbox.min.map(v => +v.toFixed(3)), max: g.bbox.max.map(v => +v.toFixed(3)), colors: g.buckets.map(b => b.color.map(c => +c.toFixed(2))), warnings: g.warnings };
};

describe('glTF の圧縮', () => {
  it('meshopt (EXT_meshopt_compression、量子化と OCTAHEDRAL の filter 付き) を圧縮なしと同じに読む', async () => {
    const a = await sum('plain'), b = await sum('meshopt');
    expect(a.tris).toBe(1536);
    expect(b.tris).toBe(a.tris);
    expect(b.min).toEqual(a.min);
    expect(b.max).toEqual(a.max);
    expect(b.colors).toEqual(a.colors);
    expect(b.warnings).toEqual([]);
  });
});
