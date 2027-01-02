// ビューポートの枠線: 用紙そのものの窓と切り抜いた窓には作らず、表示を切った窓にも作る (枠はビューポートの画層・色)
import { describe, expect, test } from 'vitest';
import { DxfReader } from '../../src/cad-engine/dxf';
import { CadPolyline } from '../../src/cad-engine/common/model';
import { CadRenderer } from '../../src/app/formats/cad/cad-renderer';
import { rehydrateEntity } from '../../src/app/formats/cad/cad-worker-pool';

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

describe('枠線だけの用紙 (0.14601 で図面が何も出なくなった)', () => {
  const line = g(0, 'LINE', 8, '0', 10, 0, 20, 0, 11, 100, 21, 50);
  const parse = async (...e: string[]) => DxfReader.parse(new TextEncoder().encode(g(0, 'SECTION', 2, 'ENTITIES', ...e, 0, 'ENDSEC', 0, 'EOF') + '\n').buffer as ArrayBuffer, 'x.dxf');
  test('表示を切った窓の枠しか無い用紙は作らない', async () => {
    const doc = await parse(line, vp(1, 0, 0), vp(2, 100, 131072));
    expect(doc.entities().length).toBe(1);
    expect(doc.paperLayouts().length).toBe(0);
  });
  test('枠線は、描く中身に数えない (モデル空間の表示へ切り替える)', async () => {
    const doc = await parse(line, vp(1, 0, 0), vp(2, 100, 0));
    const border = doc.paperLayouts()[0].entities()[0] as CadPolyline;
    expect(border.vpBorder).toBe(true);
    const has = (list: unknown[]) => CadRenderer.prototype._hasVisibleContent.call({ _byLayerCache: { VP: list }, _viewportClips: [] } as unknown as CadRenderer);
    expect(has([border])).toBe(false);
    expect(has([border, doc.entities()[0]])).toBe(true);
    const revived = rehydrateEntity(structuredClone(border)) as CadPolyline;
    expect(revived.vpBorder).toBe(true);
  });
});
