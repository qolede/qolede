// 【追加 0.8401】速さのレビュー 16 巡目の 10 回目の試験。
//   R1 DxfReader.parseEntitiesSplit を添え字でたどる (読んだ図形は前と同じ)
import { expect, test } from 'vitest';
import { DxfReader } from '../../src/cad-engine/dxf';

const dxf = (body: string[]) => new TextEncoder().encode(['0', 'SECTION', '2', 'ENTITIES', ...body, '0', 'ENDSEC', '0', 'EOF', ''].join('\n')).buffer;

test('R1 線・102 の組・POLYLINE の頂点を前と同じに読む', async () => {
  const doc: any = await DxfReader.parse(dxf([
    '0', 'LINE', '8', 'A', '102', '{ACAD_REACTORS', '330', '1F', '102', '}', '10', '0', '20', '0', '11', '5', '21', '6',
    '0', 'POLYLINE', '8', 'B', '66', '1', '70', '1',
    '0', 'VERTEX', '8', 'B', '10', '1', '20', '2', '0', 'VERTEX', '8', 'B', '10', '3', '20', '4', '0', 'VERTEX', '8', 'B', '10', '5', '20', '0',
    '0', 'SEQEND', '0', 'CIRCLE', '8', 'C', '10', '1', '20', '1', '40', '2',
  ]), 'a.dxf');
  const es = doc.entities();
  expect(es.map((e: any) => e.constructor.name)).toEqual(['CadLine', 'CadPolyline', 'CadCircle']);
  expect(es[0].properties().layerName).toBe('A');
  expect(es[1].vertices().map((v: any) => [v.point.x, v.point.y])).toEqual([[1, 2], [3, 4], [5, 0]]);
  expect(es[1].closed()).toBe(true);
  expect(es[2].r).toBe(2);
});
