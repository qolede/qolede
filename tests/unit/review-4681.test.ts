// @vitest-environment happy-dom
// 0.4681 (77 回目のコード全体レビュー、誤り・安定 1/2) の試験
import { describe, expect, test } from 'vitest';
import { CadBlock, CadColor, CadInsert, CadLine, CadViewport, DocumentPostProcessor, EntityProperties, Point2D } from '../../src/cad-engine/index';
import { DwgHelpers } from '../../src/cad-engine/dwg-helpers';
import { CadRenderer } from '../../src/app/formats/cad/cad-renderer';

const P = (layer = '0') => EntityProperties.of('1', layer, CadColor.byIndex(7), 'CONTINUOUS', 0.25);
const line = (x0: number, y0: number, x1: number, y1: number, layer = '0') => new CadLine(new Point2D(x0, y0), new Point2D(x1, y1), P(layer));
const vp = () => new CadViewport(0, new Point2D(5, 5), 10, 10, new Point2D(0, 0), 10);

describe('R1 用紙のビューポート (CadViewport、図形でない) がモデルやブロックの中身に混じっても止まらない', () => {
  test('finishDocument はモデルの並びから図形でないものを除く', () => {
    const doc = DwgHelpers.finishDocument([line(0, 0, 1, 1), vp() as never, line(1, 1, 2, 2)], {}, new Map(), {});
    expect(doc.entities().length).toBe(2);
    expect(doc.entities().every(e => typeof e.properties === 'function')).toBe(true);
  });
  test('ブロックの中の CadViewport は写さない (transformInsertEntities)・レイヤを並べるときも飛ばす (layerWalker)', () => {
    const blocks: Record<string, CadBlock> = { '*PAPER_SPACE': new CadBlock('*PAPER_SPACE', new Point2D(0, 0), [vp() as never, line(0, 0, 1, 1, 'A')]) };
    const ins = new CadInsert('*PAPER_SPACE', new Point2D(10, 0), 1, 1, 0, P('IN'));
    const out = DocumentPostProcessor.transformInsertEntities(ins, blocks['*PAPER_SPACE'], blocks, 0);
    expect(out.length).toBe(1);
    expect(out[0]).toBeInstanceOf(CadLine);
    expect(CadRenderer.layerWalker(blocks)(ins)).toEqual(['A']);
  });
});
// R2 (DynaCAD の壊れた所を戻す手間) は結果が同じ直し: tests/unit/dcz-repair-3441.test.ts がそのまま通ることで確かめる
