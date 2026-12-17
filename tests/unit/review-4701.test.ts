// @vitest-environment happy-dom
// 0.4701 (78 回目のコード全体レビュー、誤り・安定 2/2) の試験。0.4641〜0.4681 で足した窓の外の省き (viewportKeep・drawWeigher・layerWalker) が
// 壊れた図面 (自分を挿入するブロック・空のブロック・数でない座標・深い入れ子) で止まらず、迷ったら省かないことを確かめる
import { describe, expect, test } from 'vitest';
import { Bounds2D, CadBlock, CadColor, CadInsert, CadLine, CadPolyline, EntityProperties, Point2D } from '../../src/cad-engine/index';
import { CadRenderer } from '../../src/app/formats/cad/cad-renderer';

const P = () => EntityProperties.of('1', '0', CadColor.byIndex(7), 'CONTINUOUS', 0.25);
const line = (x0: number, y0: number, x1: number, y1: number) => new CadLine(new Point2D(x0, y0), new Point2D(x1, y1), P());
const ins = (n: string, x = 0, y = 0) => new CadInsert(n, new Point2D(x, y), 1, 1, 0, P());
const W = new Bounds2D(0, 0, 10, 10);

describe('壊れた図面でも窓の外の省きが止まらない', () => {
  test('自分を挿入するブロック・互いに挿入するブロックは範囲を決められないので残す', () => {
    const blocks: Record<string, CadBlock> = {
      S: new CadBlock('S', new Point2D(0, 0), [line(50, 50, 60, 60), ins('S')]),
      A: new CadBlock('A', new Point2D(0, 0), [line(50, 50, 60, 60), ins('B')]),
      B: new CadBlock('B', new Point2D(0, 0), [line(50, 50, 60, 60), ins('A')]),
    };
    const keep = CadRenderer.viewportKeep(W, blocks);
    expect(keep(ins('S', 100, 100))).toBe(true);
    expect(keep(ins('A', 100, 100))).toBe(true);
    const weigh = CadRenderer.drawWeigher(blocks);
    expect(Number.isFinite(weigh(ins('S')))).toBe(true);
    expect(Number.isFinite(weigh(ins('A')))).toBe(true);
    const walk = CadRenderer.layerWalker(blocks);
    expect(() => walk(ins('S'))).not.toThrow();
  });
  test('空のブロック・無いブロックは残す、窓の外の中身だけのブロックは省く', () => {
    const blocks: Record<string, CadBlock> = {
      E: new CadBlock('E', new Point2D(0, 0), []),
      F: new CadBlock('F', new Point2D(0, 0), [line(0, 0, 1, 1)]),
    };
    const keep = CadRenderer.viewportKeep(W, blocks);
    expect(keep(ins('E', 100, 100))).toBe(true);
    expect(keep(ins('NONE', 100, 100))).toBe(true);
    expect(keep(ins('F', 100, 100))).toBe(false);
    expect(keep(ins('F', 5, 5))).toBe(true);
  });
  test('入れ子が深すぎるブロックは残す', () => {
    const blocks: Record<string, CadBlock> = { L0: new CadBlock('L0', new Point2D(0, 0), [line(0, 0, 1, 1)]) };
    for (let i = 1; i <= 40; i++) blocks['L' + i] = new CadBlock('L' + i, new Point2D(0, 0), [ins('L' + (i - 1))]);
    const keep = CadRenderer.viewportKeep(W, blocks);
    expect(keep(ins('L40', 100, 100))).toBe(true);
    expect(keep(ins('L3', 100, 100))).toBe(false);
  });
  test('数でない座標・倍率の挿入、ふくらみの大きいポリラインは残す', () => {
    const blocks: Record<string, CadBlock> = { F: new CadBlock('F', new Point2D(0, 0), [line(0, 0, 1, 1)]) };
    const keep = CadRenderer.viewportKeep(W, blocks);
    expect(keep(ins('F', NaN, 100))).toBe(true);
    // 【変更 0.5651】作るときの数でない倍率は 1 になる (CadInsert)。後の写し (座標系の変換など) で無限大になったものを、ここでも残す
    const inf = new CadInsert('F', new Point2D(100, 100), 1, 1, 0, P());
    inf.sx = Infinity;
    expect(keep(inf)).toBe(true);
    expect(keep(line(NaN, 0, 100, 100))).toBe(true);
    const pl = new CadPolyline([{ point: new Point2D(100, 100), bulge: 5 }, { point: new Point2D(101, 100), bulge: 0 }] as never, false, P());
    expect(keep(pl)).toBe(true);
  });
});
