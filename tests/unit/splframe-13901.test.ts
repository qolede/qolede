// 【追加 0.13901】$SPLFRAME が 1 の図面は、3D 面の隠した辺と、当てはめたポリラインの枠を出す
import { describe, expect, it } from 'vitest';
import { DxfReader } from '../../src/cad-engine/dxf';
import { CadPolyline } from '../../src/cad-engine/common/model';
const dxfText = (p: Array<[number, string | number]>) => new TextEncoder().encode(p.map(([c, v]) => c + '\n' + v).join('\n') + '\n').buffer as ArrayBuffer;
const face: Array<[number, string | number]> = [[0, '3DFACE'], [8, '0'], [10, 0], [20, 0], [11, 1], [21, 0], [12, 1], [22, 1], [13, 0], [23, 1], [70, 15]];
const vtx = (x: number, y: number, f: number): Array<[number, string | number]> => [[0, 'VERTEX'], [8, '0'], [10, x], [20, y], [70, f]];
const pline: Array<[number, string | number]> = [[0, 'POLYLINE'], [8, '0'], [66, 1], [70, 4], ...vtx(0, 0, 16), ...vtx(1, 2, 16), ...vtx(2, 0, 16), ...vtx(0, 0, 8), ...vtx(1, 1, 8), ...vtx(2, 0, 8), [0, 'SEQEND']];
const file = (spl: number) => dxfText([[0, 'SECTION'], [2, 'HEADER'], [9, '$SPLFRAME'], [70, spl], [0, 'ENDSEC'], [0, 'SECTION'], [2, 'ENTITIES'], ...face, ...pline, [0, 'ENDSEC'], [0, 'EOF']]);
const lines = async (spl: number) => (await DxfReader.parse(file(spl))).entities().filter(e => e instanceof CadPolyline).map(e => (e as CadPolyline).vertices().map(v => [v.point.x, v.point.y]));

describe('$SPLFRAME', () => {
  it('0 なら隠した辺と枠を出さない', async () => {
    expect(await lines(0)).toEqual([[[0, 0], [1, 1], [2, 0]]]);
  });
  it('1 なら隠した辺と枠を出す', async () => {
    const got = await lines(1);
    expect(got).toContainEqual([[0, 0], [1, 2], [2, 0]]);
    expect(got.length).toBeGreaterThan(2);
  });
});
