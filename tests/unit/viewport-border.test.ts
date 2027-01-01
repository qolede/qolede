// ビューポートの枠線: 用紙そのものの窓と切り抜いた窓には作らず、表示を切った窓にも作る (枠はビューポートの画層・色)
import { describe, expect, test } from 'vitest';
import { DxfReader } from '../../src/cad-engine/dxf';
import { CadPolyline } from '../../src/cad-engine/common/model';

const g = (...a: (string | number)[]) => a.join('\n');
const vp = (id: number, x: number, flags: number, ...more: (string | number)[]) =>
  g(0, 'VIEWPORT', 8, 'VP', 62, 1, 67, 1, 10, x, 20, 50, 40, 40, 41, 30, 68, id === 1 ? 1 : 2, 69, id, 90, flags, 12, 0, 22, 0, 45, 100, ...more);

describe('ビューポートの枠線', () => {
  test('2 つ目からの窓に枠を作る。表示を切った窓も。切り抜いた窓は作らない', async () => {
    const text = g(0, 'SECTION', 2, 'ENTITIES', vp(1, 0, 0), vp(2, 100, 0), vp(3, 200, 131072), vp(4, 300, 65536, 340, '1F'), 0, 'ENDSEC', 0, 'EOF') + '\n';
    const doc = await DxfReader.parse(new TextEncoder().encode(text).buffer as ArrayBuffer, 'x.dxf');
    const borders = doc.paperLayouts()[0].entities().filter((e): e is CadPolyline => e instanceof CadPolyline);
    expect(borders.map(b => [b.bounds().minX, b.bounds().maxX, b.properties().layerName])).toEqual([[80, 120, 'VP'], [180, 220, 'VP']]);
  });
});
