// $PSLTSCALE の用紙の破線の直し (0.13901) は、ビューポートに写した図形だけに掛け、モデルの図形 (ブロックの中も) は変えない
import { describe, expect, it } from 'vitest';
import { CadRenderer } from '../../src/app/formats/cad/cad-renderer';
import { CoordinateTransform } from '../../src/cad-engine/common/transform';
import { CadBlock, CadInsert, CadLine, EntityProperties, Point2D } from '../../src/cad-engine/common/model';

describe('$PSLTSCALE の線種の尺度', () => {
  it('ビューポートに写した図形だけを変え、モデルの図形は変えない', () => {
    const props = () => EntityProperties.of('1', '0', '#000000', 'DASHED', 0.25);
    const line = () => new CadLine(new Point2D(0, 0), new Point2D(10, 0), props());
    const top = line(), inner = line();
    const blocks = { B: new CadBlock('B', new Point2D(0, 0), [inner]) };
    const model = [top, new CadInsert('B', new Point2D(0, 0), 1, 1, 0, props())];
    const xf = new CoordinateTransform(0, 0, 0, 0.25);
    const moved = CadRenderer.composeModelEntities(model, xf, blocks);
    CadRenderer.paperDashScale(moved, xf.scale, new Map(), new Set(model));
    expect(moved.map(e => e.properties().ltScale)).toEqual([4, 4]);
    expect([top, inner].map(e => e.properties().ltScale)).toEqual([undefined, undefined]);
  });
});
