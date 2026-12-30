// 【追加 0.1371】20 回目のコード全体レビュー: 文字の枠 (cad-engine/cad-measure の textFrame) を描く側と同じ基点・揃え・縦書き・字の幅で見積もる
import { describe, expect, test } from 'vitest';
import { CadMtext, CadText, EntityProperties, Point2D } from '../../src/cad-engine/index';
import { collectSnaps, collectTexts, textFrame } from '../../src/cad-engine/common/measure';
import { addEntityPieces, pickEntity, pieceGrid, PieceSet } from '../../src/cad-engine/common/pick';

const pr = () => new EntityProperties('1', '文字', null as any, '', EntityProperties.LW_BY_LAYER);
const T = (x: number, y: number, h: number, s: string, ha = 0, va = 0, rot = 0, vert = false) => new CadText(new Point2D(x, y), h, s, rot, 1, '', ha, va, new Point2D(x, y), vert, pr());
const box = (e: CadText | CadMtext) => {
  const b = textFrame(e)!;
  return { minX: Math.min(...b.map(p => p.x)), maxX: Math.max(...b.map(p => p.x)), minY: Math.min(...b.map(p => p.y)), maxY: Math.max(...b.map(p => p.y)) };
};

describe('textFrame', () => {
  test('SXF の中央・中 (ha 1、va 2) は基点を真ん中に、全角は高さ、半角は高さの半分の幅', () => {
    const b = box(T(100, 50, 2, '測点No1', 1, 2));   // 全角 2 字 + 半角 3 字 = 3.5 字分 = 7
    expect(b.minX).toBeCloseTo(96.5); expect(b.maxX).toBeCloseTo(103.5);
    expect(b.minY).toBeCloseTo(49); expect(b.maxY).toBeCloseTo(51);
  });
  test('右・上 (ha 2、va 3) は基点の左下へ', () => {
    const b = box(T(0, 0, 2, '橋台', 2, 3));
    expect(b.maxX).toBeCloseTo(0); expect(b.minX).toBeCloseTo(-4);
    expect(b.maxY).toBeCloseTo(0); expect(b.minY).toBeCloseTo(-2);
  });
  test('縦書き (左・上) は基点から下へ 1 字の幅の柱', () => {
    const b = box(T(0, 0, 2, '主要地方道', 0, 3, 0, true));
    expect(b.minX).toBeCloseTo(0); expect(b.maxX).toBeCloseTo(2);
    expect(b.maxY).toBeCloseTo(0); expect(b.minY).toBeCloseTo(-10);
  });
  test('等幅の幅 (fitW) と回転', () => {
    const t = T(0, 0, 2, 'ABC', 0, 1, 90);
    t.fitW = 12;
    const b = box(t);
    expect(b.minY).toBeCloseTo(0); expect(b.maxY).toBeCloseTo(12);
    expect(b.minX).toBeCloseTo(-2); expect(b.maxX).toBeCloseTo(0);
  });
  test('両端揃え (ha 3) は点 10 から点 11 まで', () => {
    const t = new CadText(new Point2D(0, 0), 1, 'ABCDEFGH', 0, 1, '', 3, 0, new Point2D(20, 0), false, pr());
    const b = box(t);
    expect(b.minX).toBeCloseTo(0); expect(b.maxX).toBeCloseTo(20);
  });
});

describe('調べる・文字を探す・吸い付く点', () => {
  const t = T(100, 50, 2, '測点No1', 1, 2);
  test('中央揃えの文字の左半分を押しても当たる (0.1370 までは基点から右だけ)', () => {
    const ps = new PieceSet(100);
    addEntityPieces(ps, t, 1);
    expect(pickEntity(ps, pieceGrid(ps), 97.5, 50, 0.2)?.e).toBe(t);
  });
  test('探した文字の枠と、文字の基点', () => {
    const hits = collectTexts([{ ents: [t] }], 10);
    const cx = hits[0].box.reduce((a, p) => a + p.x, 0) / 4;
    expect(cx).toBeCloseTo(100);
    const m = new CadText(new Point2D(0, 0), 2, 'X', 0, 1, '', 1, 0, new Point2D(30, 40), false, pr());   // DXF の中央揃え (点 10 と点 11 が違う)
    const s = collectSnaps([{ ents: [m], f: () => 1 }], 10).pts.find(p => p.k === 'base')!;
    expect([s.x, s.y]).toEqual([30, 40]);
  });
});
