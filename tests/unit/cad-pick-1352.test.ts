// 【追加 0.1352】図形を押して調べる (cad-engine/cad-pick の pickEntity・describeEntity。dxf-viewer の案 2)
import { describe, expect, test } from 'vitest';
import { CadArc, CadCircle, CadColor, CadHatch, CadLayer, CadLine, CadMtext, CadPolyline, CadText, EntityProperties, Point2D } from '../../src/cad-engine/index';
import { addEntityPieces, colorText, describeEntity, pickEntity, pieceGrid, PieceSet, polylineMeasure } from '../../src/cad-engine/common/pick';

const P = (layer = '0', color: CadColor = CadColor.byLayer(), lt = '', lw = EntityProperties.LW_BY_LAYER) => new EntityProperties('2A', layer, color, lt, lw);
const V = (x: number, y: number, b = 0) => new CadPolyline.Vertex(new Point2D(x, y), b);

describe('押した所の図形', () => {
  const ln = new CadLine(new Point2D(0, 0), new Point2D(10, 0), P('外形線'));
  const tx = new CadText(new Point2D(20, 0), 2, '測点 No.1', 0, 1, '', 0, 0, null, P('文字'));
  const ht = new CadHatch([[new Point2D(0, 0), new Point2D(10, 0), new Point2D(10, 5), new Point2D(0, 5)]], 0, 'SOLID', 0, 1, P('塗り'));
  const ps = new PieceSet(1000);
  for (const e of [ht, ln, tx]) addEntityPieces(ps, e, 1);
  const g = pieceGrid(ps);
  test('線の近く・文字の枠の中・遠い所', () => {
    expect(pickEntity(ps, g, 5, 0.3, 0.5)!.e).toBe(ln);   // ハッチングの境界と重なっても線を先に
    const t = pickEntity(ps, g, 22, 1, 0.5)!;
    expect(t.e).toBe(tx);
    expect(t.idx.length).toBe(4);
    expect(pickEntity(ps, g, 5, 2.5, 0.5)).toBeNull();
    expect(pickEntity(ps, g, 5, 4.8, 0.5)!.e).toBe(ht);
  });
});

describe('説明', () => {
  test('線: 画層・色 (ByLayer は画層の色)・線種・線幅・ブロック・長さと向き', () => {
    const layer = new CadLayer('外形線', CadColor.byIndex(1), true, true, 'DASHED', 0.35);
    const s = describeEntity(new CadLine(new Point2D(0, 0), new Point2D(3000, 4000), P('外形線')), { layer, block: '橋脚', f: 1 });
    expect(s).toContain('種類 線');
    expect(s).toContain('画層 外形線');
    expect(s).toContain('色 画層の色 (ByLayer) = 色番号 1 #ff0000');
    expect(s).toContain('線種 画層の線種 (ByLayer) = DASHED');
    expect(s).toContain('線幅 画層の線幅 (ByLayer) = 0.35 mm');
    expect(s).toContain('ブロック 橋脚');
    expect(s).toContain('長さ 5.000 m ・ 向き 53.13°');
    expect(s).toContain('ハンドル 2A');
  });
  test('円・円弧 (時計回りも)・文字・ハッチング', () => {
    expect(describeEntity(new CadCircle(new Point2D(0, 0), 500, P()), { layer: null, block: '', f: 1 })).toContain('半径 500.0 mm ・ 直径 1.000 m ・ 周 3.142 m');
    expect(describeEntity(new CadArc(new Point2D(0, 0), 1000, 0, 90, P()), { layer: null, block: '', f: 1 }).join()).toContain('中心角 90°');
    expect(describeEntity(new CadArc(new Point2D(0, 0), 1000, 0, 90, P(), true), { layer: null, block: '', f: 1 }).join()).toContain('中心角 270°');
    const mt = new CadMtext(new Point2D(0, 0), 2.5, '{\\fMS Gothic;一行目}\\P二行目', 0, 0, 1, '', P());
    expect(describeEntity(mt, { layer: null, block: '', f: 1 })).toContain('文字「一行目 二行目」');
    expect(describeEntity(new CadHatch([], 1, 'ANSI31', 0, 1, P()), { layer: null, block: '', f: 1 })).toContain('模様 ANSI31');
    expect(describeEntity(new CadLine(new Point2D(0, 0), new Point2D(1, 0), P('0', CadColor.fromHex('#123456'), 'Continuous', 0.5)), { layer: null, block: '', f: 1 }))
      .toEqual(expect.arrayContaining(['色 #123456', '線種 Continuous (実線)', '線幅 0.50 mm']));
    expect(colorText(CadColor.byBlock(), null)).toBe('ブロックの色 (ByBlock)');
  });
  test('折れ線: ふくらみの長さと面積', () => {
    const circle = new CadPolyline([V(0, 0, 1), V(2, 0, 1)], true, P());
    const m = polylineMeasure(circle);
    expect(m.len).toBeCloseTo(Math.PI * 2, 9);
    expect(m.area!).toBeCloseTo(Math.PI, 9);
    const sq = new CadPolyline([V(0, 0), V(1000, 0), V(1000, 1000), V(0, 1000)], true, P());
    expect(describeEntity(sq, { layer: null, block: '', f: 1 })).toContain('頂点 4 ・ 長さ 4.000 m ・ 面積 1.000 m² (0.30 坪)');
    expect(describeEntity(sq, { layer: null, block: '', f: 1 })[0]).toBe('種類 折れ線 (閉じた)');
  });
});
