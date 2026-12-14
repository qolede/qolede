// @vitest-environment happy-dom
// 0.4641 (75 回目のコード全体レビュー、速さ 1/2) の試験
import { describe, expect, test } from 'vitest';
import { Bounds2D, CadBlock, CadColor, CadDimension, CadInsert, CadLine, CadPolyline, CadSpline, CadText, CadXline, CoordinateTransform, EntityProperties, Point2D } from '../../src/cad-engine/index';
import { CadRenderer } from '../../src/app/formats/cad/cad-renderer';

const P = () => EntityProperties.of('1', '0', CadColor.byIndex(7), 'CONTINUOUS', 0.25);
const line = (x0: number, y0: number, x1: number, y1: number) => new CadLine(new Point2D(x0, y0), new Point2D(x1, y1), P());

describe('R1 ビューポートの窓に掛からない図形を写さない', () => {
  test('窓は composeModelEntities の写しの逆', () => {
    const xf = new CoordinateTransform(-100, -200, 0, 0.5);   // 用紙 = (モデル + offset) × scale
    const w = CadRenderer.viewportWindow(new Bounds2D(0, 0, 10, 20), xf)!;
    // モデルの 100〜120 × 200〜240 に 2 % の余白
    expect(w.minX).toBeCloseTo(100 - 0.4); expect(w.maxX).toBeCloseTo(120 + 0.4);
    expect(w.minY).toBeCloseTo(200 - 0.8); expect(w.maxY).toBeCloseTo(240 + 0.8);
    expect(CadRenderer.viewportWindow(new Bounds2D(0, 0, 10, 20), new CoordinateTransform(0, 0, 0, 0))).toBeNull();
    expect(CadRenderer.viewportWindow(null, xf)).toBeNull();
  });
  test('窓の外の線は省き、掛かる・中の線と範囲を決められない図形は残す', () => {
    const keep = CadRenderer.viewportKeep(new Bounds2D(0, 0, 10, 10), {});
    expect(keep(line(1, 1, 2, 2))).toBe(true);
    expect(keep(line(-5, 5, 15, 5))).toBe(true);   // 横切る
    expect(keep(line(20, 20, 30, 30))).toBe(false);
    expect(keep(new CadXline(new Point2D(100, 100), new Point2D(1, 0), false, P()))).toBe(true);   // 無限の線
    expect(keep(new CadSpline(3, 0, [], [], [new Point2D(50, 50), new Point2D(60, 60)], P()))).toBe(true);   // フィット点だけ
    expect(keep(new CadSpline(3, 0, [0, 0, 0, 0, 1, 1, 1, 1], [new Point2D(50, 50), new Point2D(51, 51), new Point2D(52, 50), new Point2D(53, 51)], [], P()))).toBe(false);
    expect(keep(new CadText(new Point2D(11, 5), 1, 'ABCDEFG', 0, 1, '', 0, 0, null, false, P()))).toBe(true);
    // 文字は 4 画素より小さく描かないので、縮めると遠くの文字も窓まで伸びる (Little Square.dwg の NATURAL GRASS)。いつも残す
    expect(keep(new CadText(new Point2D(500, 500), 0.1, 'AB', 0, 1, '', 0, 0, null, false, P()))).toBe(true);
  });
  test('破線の線は窓の外でも残す (次の図形へ破線の続きを渡す)。画層の線種が実線の BYLAYER は省く', () => {
    const lt = (ln: string) => ln === 'D' ? 'DASHED' : 'CONTINUOUS';
    const keep = CadRenderer.viewportKeep(new Bounds2D(0, 0, 10, 10), {}, lt);
    const L = (layer: string, t: string) => new CadLine(new Point2D(20, 20), new Point2D(30, 30), EntityProperties.of('1', layer, CadColor.byIndex(7), t, 0.25));
    expect(keep(L('0', 'DASHED'))).toBe(true);
    expect(keep(L('D', 'BYLAYER'))).toBe(true);
    expect(keep(L('S', 'BYLAYER'))).toBe(false);
    expect(keep(L('S', ''))).toBe(false);
  });
  test('レイヤを、ブロックの中まで、最初に出た順に並べる (画層 0 は挿入の画層を受け継ぐ)', () => {
    const E = (layer: string) => new CadLine(new Point2D(0, 0), new Point2D(1, 1), EntityProperties.of('1', layer, CadColor.byIndex(7), '', 0.25));
    const blocks: Record<string, CadBlock> = { B: new CadBlock('B', new Point2D(0, 0), [E('0'), E('X'), E('0')]) };
    const walk = CadRenderer.layerWalker(blocks);
    expect(walk(new CadInsert('B', new Point2D(0, 0), 1, 1, 0, EntityProperties.of('1', 'IN', CadColor.byIndex(7), '', 0.25)))).toEqual(['IN', 'X']);
    expect(walk(new CadInsert('NONE', new Point2D(0, 0), 1, 1, 0, P()))).toEqual([]);
    expect(walk(E('Q'))).toEqual(['Q']);
  });
  test('ふくらみのあるポリラインは円弧の出っ張りを見込む。半円を超えるふくらみは残す', () => {
    const keep = CadRenderer.viewportKeep(new Bounds2D(0, 0, 10, 10), {});
    const V = CadPolyline.Vertex;
    // (0,12)→(10,12) の弦の下へ 5 出る半円 (ふくらみ 1、時計回り): 7 まで下りて窓に入る
    expect(keep(new CadPolyline([new V(new Point2D(0, 12), -1), new V(new Point2D(10, 12), 0)], false, P()))).toBe(true);
    expect(keep(new CadPolyline([new V(new Point2D(0, 30), 0), new V(new Point2D(10, 30), 0)], false, P()))).toBe(false);
    expect(keep(new CadPolyline([new V(new Point2D(0, 30), 3), new V(new Point2D(10, 30), 0)], false, P()))).toBe(true);
  });
  test('ブロックは入れ子をたどった範囲で見る。中身に範囲の決まらない図形があれば残す', () => {
    const blocks: Record<string, CadBlock> = {
      IN: new CadBlock('IN', new Point2D(0, 0), [line(0, 0, 1, 1)]),
      OUT: new CadBlock('OUT', new Point2D(0, 0), [new CadInsert('IN', new Point2D(0, 0), 2, 2, 0, P())]),
      DIM: new CadBlock('DIM', new Point2D(0, 0), [line(0, 0, 1, 1), new CadDimension('*D1', new Point2D(0, 0), null, null, null, 0, '', 0, 0, P())]),
      SELF: new CadBlock('SELF', new Point2D(0, 0), []),
    };
    blocks.SELF.entities().push(new CadInsert('SELF', new Point2D(0, 0), 1, 1, 0, P()));
    const keep = CadRenderer.viewportKeep(new Bounds2D(0, 0, 10, 10), blocks);
    expect(keep(new CadInsert('OUT', new Point2D(5, 5), 1, 1, 0, P()))).toBe(true);
    expect(keep(new CadInsert('OUT', new Point2D(50, 50), 1, 1, 0, P()))).toBe(false);
    expect(keep(new CadInsert('OUT', new Point2D(9, 9), 1, 1, 0, P()))).toBe(true);   // 2 倍で 9〜11: 掛かる
    expect(keep(new CadInsert('OUT', new Point2D(-1, -1), 1, 1, 90, P()))).toBe(false);   // 回すと x が負の側へ
    expect(keep(new CadInsert('DIM', new Point2D(50, 50), 1, 1, 0, P()))).toBe(true);
    expect(keep(new CadInsert('SELF', new Point2D(50, 50), 1, 1, 0, P()))).toBe(true);
    expect(keep(new CadInsert('NONE', new Point2D(50, 50), 1, 1, 0, P()))).toBe(true);
    expect(CadRenderer.viewportKeep(null, blocks)(line(50, 50, 60, 60))).toBe(true);
  });
});
