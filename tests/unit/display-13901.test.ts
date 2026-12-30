// 【追加 0.13901】表示の設定と引出線の色・下敷きの表示の印 (DXF Reference の $FILLMODE・$PSLTSCALE・DIMSTYLE の 176・UNDERLAY の 280)
import { describe, expect, it } from 'vitest';
import { DxfReader } from '../../src/cad-engine/dxf';
import { CadHatch, CadPolyline, CadSolid } from '../../src/cad-engine/common/model';
const dxfText = (p: Array<[number, string | number]>) => new TextEncoder().encode(p.map(([c, v]) => c + '\n' + v).join('\n') + '\n').buffer as ArrayBuffer;
const solid: Array<[number, string | number]> = [[0, 'SOLID'], [8, '0'], [10, 0], [20, 0], [11, 1], [21, 0], [12, 0], [22, 1], [13, 1], [23, 1]];
const hatch: Array<[number, string | number]> = [[0, 'HATCH'], [8, '0'], [2, 'SOLID'], [70, 1], [91, 1], [92, 3], [72, 0], [73, 1], [93, 3], [10, 0], [20, 0], [10, 1], [20, 0], [10, 1], [20, 1], [97, 0], [75, 0], [76, 1], [98, 0]];
const file = (fill: number) => dxfText([[0, 'SECTION'], [2, 'HEADER'], [9, '$FILLMODE'], [70, fill], [0, 'ENDSEC'], [0, 'SECTION'], [2, 'ENTITIES'], ...solid, ...hatch, [0, 'ENDSEC'], [0, 'EOF']]);

describe('$FILLMODE', () => {
  it('1 なら SOLID とハッチングを塗る', async () => {
    const es = (await DxfReader.parse(file(1))).entities();
    expect(es.some(e => e instanceof CadSolid)).toBe(true);
    expect(es.some(e => e instanceof CadHatch)).toBe(true);
  });
  it('0 なら SOLID は輪郭だけ、ハッチングは出さない', async () => {
    const es = (await DxfReader.parse(file(0))).entities();
    expect(es.length).toBe(1);
    expect(es[0]).toBeInstanceOf(CadPolyline);
    expect((es[0] as CadPolyline).vertices().map(v => [v.point.x, v.point.y])).toEqual([[0, 0], [1, 0], [1, 1], [0, 1]]);
  });
});
