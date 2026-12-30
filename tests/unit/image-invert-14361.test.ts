// 反転した切り抜き (DXF の IMAGE の 290 = 1) は、輪の内側を抜いて外を見せる
import { describe, expect, it } from 'vitest';
import { DxfReader } from '../../src/cad-engine/dxf';
import { CadPolyline } from '../../src/cad-engine/common/model';
const file = (inv: number) => new TextEncoder().encode(([[0, 'SECTION'], [2, 'ENTITIES'], [0, 'IMAGE'], [8, '0'], [10, 0], [20, 0], [11, 1], [21, 0], [12, 0], [22, 1], [13, 100], [23, 50], [340, 'A1'], [70, 7], [280, 1],
  [71, 1], [91, 2], [14, 9.5], [24, 9.5], [14, 89.5], [24, 39.5], [290, inv], [0, 'ENDSEC'], [0, 'SECTION'], [2, 'OBJECTS'], [0, 'IMAGEDEF'], [5, 'A1'], [1, 'a.png'], [0, 'ENDSEC'], [0, 'EOF']] as Array<[number, string | number]>).map(([c, v]) => c + '\n' + v).join('\n') + '\n').buffer as ArrayBuffer;
const raster = async (inv: number) => (await DxfReader.parse(file(inv)))._sxfRasters![0];
describe('画像の反転した切り抜き', () => {
  it('0 は切り抜きの中だけ', async () => {
    const r = await raster(0);
    expect(r.hole).toBeUndefined();
    expect(r.crop!.left).toBeCloseTo(0.1);
  });
  it('抜く輪の線は画像を置く枠にしない', async () => {
    const frames = (await DxfReader.parse(file(1))).entities().filter(e => e instanceof CadPolyline && e.vertices().length === 4 && e.properties().rasterIdx !== undefined);
    expect(frames.length).toBe(1);
  });
  it('1 は全体を置いて輪の中を抜く', async () => {
    const r = await raster(1);
    expect(r.crop).toBeUndefined();
    expect(r.hole).toEqual([[0.1, 0.2], [0.9, 0.2], [0.9, 0.8], [0.1, 0.8]]);
  });
});
