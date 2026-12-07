// 【追加 0.1422】glTF の圧縮 (meshopt・Draco)。同じ形 (球 2 つ、赤と青) を圧縮なしと圧縮ありで書き出した見本
// (tests/fixtures/gltf-compress-make.mjs が作る) を読み、三角形の数・範囲・色が圧縮なしと同じになることを確かめる
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { readMesh } from '../../src/mesh/index';
import { setDracoFactoryForTest } from '../../src/mesh/draco';

const load = (n: string) => new Uint8Array(fs.readFileSync(new URL('../fixtures/mesh/sphere2-' + n + '.glb', import.meta.url)));
const sum = async (n: string) => {
  const r = await readMesh(load(n));
  if (r.kind !== '3d') throw new Error('3d でない');
  const g = r.geometry;
  return { tris: g.stats.triangles, min: g.bbox.min.map(v => +v.toFixed(3)), max: g.bbox.max.map(v => +v.toFixed(3)), colors: g.buckets.map(b => b.color.map(c => +c.toFixed(2))), warnings: g.warnings };
};

// 【変更 0.1461】見本はリポジトリに入れない決まり (.gitignore の tests/fixtures/**) なので、無ければ飛ばす。0.1460 までは無いと失敗した (22 回目のレビューの R4)
const has = ['plain', 'meshopt', 'draco'].every(n => fs.existsSync(new URL('../fixtures/mesh/sphere2-' + n + '.glb', import.meta.url)));
describe.skipIf(!has)('glTF の圧縮', () => {
  it('meshopt (EXT_meshopt_compression、量子化と OCTAHEDRAL の filter 付き) を圧縮なしと同じに読む', async () => {
    const a = await sum('plain'), b = await sum('meshopt');
    expect(a.tris).toBe(1536);
    expect(b.tris).toBe(a.tris);
    expect(b.min).toEqual(a.min);
    expect(b.max).toEqual(a.max);
    expect(b.colors).toEqual(a.colors);
    expect(b.warnings).toEqual([]);
  });
  it('Draco (KHR_draco_mesh_compression) を圧縮なしと同じに読む (0.1423)', async () => {
    // 接続部は Node の中では require を使うので、試験では npm の draco3dgltf の口を渡す (Worker の中では同梱の部品を使う)
    const draco = createRequire(import.meta.url)('draco3dgltf');
    setDracoFactoryForTest(() => draco.createDecoderModule({}));
    try {
      const a = await sum('plain'), b = await sum('draco');
      // Draco の書き出しは極の潰れた三角形 (面積 0) を落とすので少し減る (1536 → 1490)
      expect(b.tris).toBeGreaterThan(a.tris * 0.95);
      expect(b.tris).toBeLessThanOrEqual(a.tris);
      for (let k = 0; k < 3; k++) { expect(b.min[k]).toBeCloseTo(a.min[k], 2); expect(b.max[k]).toBeCloseTo(a.max[k], 2); }
      expect(b.colors).toEqual(a.colors);
      expect(b.warnings).toEqual([]);
    } finally { setDracoFactoryForTest(null); }
  });
});
