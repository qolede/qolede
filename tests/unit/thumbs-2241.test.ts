// 【追加 0.2241】縮小画像の無かった形式の縮小画像 (common/geom-thumb ほか)
import { describe, it, expect } from 'vitest';
import { readMesh } from '../../src/mesh/index';
import { meshToStepGeom } from '../../src/mesh/convert';
import { renderGeomThumb, renderPointsThumb } from '../../src/common/geom-thumb';
import { heightColor } from './ref/geom-thumb-ts';   // 【変更 0.11311】色の決め方は rust/kernels の geom_thumb.rs (前の TypeScript の控え)
import { STEP_VERTEX_BYTES } from '../../src/occt/convert';

const enc = (s: string) => new TextEncoder().encode(s);
function cubeStl(): Uint8Array {
  const q = (a: number[], b: number[], c: number[], d: number[]) => [[a, b, c], [a, c, d]];
  const v = (x: number, y: number, z: number) => [x, y, z];
  const tris = [
    ...q(v(0, 0, 0), v(1, 0, 0), v(1, 1, 0), v(0, 1, 0)), ...q(v(0, 0, 1), v(1, 0, 1), v(1, 1, 1), v(0, 1, 1)),
    ...q(v(0, 0, 0), v(1, 0, 0), v(1, 0, 1), v(0, 0, 1)), ...q(v(0, 1, 0), v(1, 1, 0), v(1, 1, 1), v(0, 1, 1)),
    ...q(v(0, 0, 0), v(0, 1, 0), v(0, 1, 1), v(0, 0, 1)), ...q(v(1, 0, 0), v(1, 1, 0), v(1, 1, 1), v(1, 0, 1)),
  ];
  return enc('solid cube\n' + tris.map(t => 'facet normal 0 0 0\nouter loop\n' + t.map(p => 'vertex ' + p.join(' ')).join('\n') + '\nendloop\nendfacet').join('\n') + '\nendsolid cube\n');
}
const at = (p: { w: number; rgba: Uint8ClampedArray }, x: number, y: number) => Array.from(p.rgba.subarray((y * p.w + x) * 4, (y * p.w + x) * 4 + 3));

describe('3D の形の縮小画像 (0.2241)', () => {
  it('頂点の形は occt/convert と同じ 32 バイト', () => { expect(STEP_VERTEX_BYTES).toBe(32); });
  it('立方体を右手前の上から描く: 真ん中は形の色、角は白、上・左・右の面で明るさが違う', async () => {
    const r = await readMesh(cubeStl());
    const g = meshToStepGeom(r.geometry);
    const px = renderGeomThumb(g.batches, 120)!;
    expect(px.w).toBe(120);
    expect(at(px, 2, 2)).toEqual([255, 255, 255]);
    const mid = at(px, 60, 60);
    expect(mid).not.toEqual([255, 255, 255]);
    // 上の面 (画面の上の方)・左の面・右の面
    const top = at(px, 60, 30), left = at(px, 35, 75), right = at(px, 85, 75);
    expect(new Set([top[0], left[0], right[0]]).size).toBe(3);
  });
  it('形が無ければ null、壊れた番号は飛ばす', () => {
    expect(renderGeomThumb([], 64)).toBeNull();
    const data = new ArrayBuffer(3 * 32), f = new Float32Array(data);
    f.set([0, 0, 0], 0); f.set([1, 0, 0], 8); f.set([0, 1, 0], 16);
    expect(renderGeomThumb([{ data, nV: 3, idx: new Uint32Array([0, 1, 9]) }], 64)).toBeNull();
    f[0] = NaN;
    expect(renderGeomThumb([{ data, nV: 3, idx: new Uint32Array([0, 1, 2]) }], 64)).toBeNull();
  });
});

describe('点群の縮小画像 (0.2241)', () => {
  it('真上から、高い点を上に重ねる。色が無ければ高さの色', () => {
    const pos = new Float32Array([0, 0, 0, 10, 10, 5, 0, 0, 3]);
    const px = renderPointsThumb(pos, 3, null, 50)!;
    let hi = 0;
    for (let q = 0; q < 50 * 50; q++) if (px.rgba[q * 4] === Math.round(heightColor(1)[0]) && px.rgba[q * 4 + 1] === Math.round(heightColor(1)[1])) hi++;
    expect(hi).toBeGreaterThan(0);
    // (0,0) の所には高さ 3 の点 (0 の点の上に)
    const lo = heightColor(0);
    let low = 0;
    for (let q = 0; q < 50 * 50; q++) if (px.rgba[q * 4 + 2] === Math.round(lo[2]) && px.rgba[q * 4] === Math.round(lo[0])) low++;
    expect(low).toBe(0);
  });
  it('点が無ければ null', () => { expect(renderPointsThumb(new Float32Array([NaN, 0, 0]), 1, null, 32)).toBeNull(); });
});
