// 【追加 0.1351】交点に吸い付く (cad-engine/cad-pick。dxf-viewer の案 1)
import { describe, expect, test } from 'vitest';
import { CadArc, CadCircle, CadLine, CadPolyline, CadText, EntityProperties, Point2D } from '../../src/cad-engine/index';
import { addEntityPieces, arcArc, inSweep, nearestIntersection, pieceGrid, PieceSet, piecesNear, segArc, segSeg } from '../../src/cad-engine/common/pick';

const P = () => new EntityProperties('0');
const L = (a: number, b: number, c: number, d: number) => new CadLine(new Point2D(a, b), new Point2D(c, d), P());
const near = (o: number[], x: number, y: number) => { for (let i = 0; i < o.length; i += 2) if (Math.hypot(o[i] - x, o[i + 1] - y) < 1e-9) return true; return false; };

describe('交点の計算', () => {
  test('線分どうし・平行・外れ', () => {
    const o: number[] = [];
    segSeg(0, 0, 10, 10, 0, 10, 10, 0, o); expect(near(o, 5, 5)).toBe(true);
    o.length = 0; segSeg(0, 0, 10, 0, 0, 1, 10, 1, o); expect(o.length).toBe(0);
    o.length = 0; segSeg(0, 0, 1, 0, 5, -1, 5, 1, o); expect(o.length).toBe(0);
    o.length = 0; segSeg(0, 0, 10, 0, 10, -5, 10, 5, o); expect(near(o, 10, 0)).toBe(true);   // 端で触れる
  });
  test('線分と円弧 (円弧の範囲の外は出さない)', () => {
    const o: number[] = [];
    segArc(-10, 0, 10, 0, 0, 0, 5, 0, Math.PI * 2, o); expect(near(o, 5, 0) && near(o, -5, 0)).toBe(true);
    o.length = 0; segArc(-10, 0, 10, 0, 0, 0, 5, -Math.PI / 4, Math.PI / 2, o); expect(o.length).toBe(2); expect(near(o, 5, 0)).toBe(true);
    o.length = 0; segArc(-10, 5, 10, 5, 0, 0, 5, 0, Math.PI * 2, o); expect(near(o, 0, 5)).toBe(true);   // 接線
  });
  test('円どうし・同じ円', () => {
    const o: number[] = [];
    arcArc(0, 0, 5, 0, Math.PI * 2, 8, 0, 5, 0, Math.PI * 2, o); expect(near(o, 4, 3) && near(o, 4, -3)).toBe(true);
    o.length = 0; arcArc(0, 0, 5, 0, Math.PI * 2, 0, 0, 5, 0, Math.PI * 2, o); expect(o.length).toBe(0);
    o.length = 0; arcArc(0, 0, 5, 0, Math.PI, 8, 0, 5, 0, Math.PI * 2, o); expect(o.length).toBe(2); expect(near(o, 4, 3)).toBe(true);   // 上半分だけ
  });
  test('回る向きの範囲', () => {
    expect(inSweep(0.1, 0, 0.5)).toBe(true);
    expect(inSweep(-0.1, 0, 0.5)).toBe(false);
    expect(inSweep(-0.1, 0, -0.5)).toBe(true);
    expect(inSweep(Math.PI * 2 - 0.05, -0.1, 0.5)).toBe(true);
  });
});

describe('図形から形を作り、近くの交点を引く', () => {
  test('線と円・円弧・ふくらみのある折れ線', () => {
    const ps = new PieceSet(1000);
    addEntityPieces(ps, L(-10, 0, 50, 0), 1);
    addEntityPieces(ps, new CadCircle(new Point2D(0, 0), 5, P()), 2);
    addEntityPieces(ps, new CadArc(new Point2D(20, 0), 5, 90, 270, P()), 1);
    // 半円 (ふくらみ 1、(30,0)→(40,0) を反時計回りに: 下側を通る)
    addEntityPieces(ps, new CadPolyline([new CadPolyline.Vertex(new Point2D(30, 0), 1), new CadPolyline.Vertex(new Point2D(40, 0), 0)], false, P()), 1);
    addEntityPieces(ps, L(35, -10, 35, 10), 1);
    addEntityPieces(ps, new CadText(new Point2D(0, 0), 2, 'ABC', 0, 1, '', 0, 0, null, P()), 1);
    expect(ps.n).toBe(5 + 4 + 2);   // 文字は枠の 4 辺と、枠の中を引くための対角線 2 本 (0.1352)
    const g = pieceGrid(ps);
    const c = nearestIntersection(ps, g, 5.2, 0.3, 1)!;
    expect(c.x).toBeCloseTo(5, 9); expect(c.y).toBeCloseTo(0, 9);
    expect([1, 2]).toContain(c.f);
    // 円弧 (90°〜270°、左半分) と線の交点は (15,0)
    const a = nearestIntersection(ps, g, 15.3, 0.2, 1)!;
    expect(a.x).toBeCloseTo(15, 9);
    expect(nearestIntersection(ps, g, 25, 0, 1)).toBeNull();   // 右半分は無い
    // ふくらみの半円は下側: (35,-5) で縦線と交わる
    const b = nearestIntersection(ps, g, 35.2, -4.8, 1)!;
    expect(b.x).toBeCloseTo(35, 9); expect(b.y).toBeCloseTo(-5, 9);
    // 文字の枠とは交点を作らない (枠の下辺 y=-0.4 と線の交点はあるはずだが出さない)
    expect(nearestIntersection(ps, g, 0.5, -0.4, 0.3)).toBeNull();
    // 押して調べるときは文字の枠も拾う
    expect(piecesNear(ps, g, 1, 2.3, 0.5, 5).some(i => ps.ents[i] instanceof CadText)).toBe(true);
  });
  test('上限を超えたら途中まで', () => {
    const ps = new PieceSet(3);
    for (let i = 0; i < 5; i++) addEntityPieces(ps, L(i, 0, i, 1), 1);
    expect(ps.n).toBe(3);
    expect(ps.truncated).toBe(true);
  });
  test('格子の索引: 多くの線でも近くだけを引く', () => {
    const ps = new PieceSet(100000);
    for (let i = 0; i < 300; i++) { addEntityPieces(ps, L(i, 0, i, 300), 1); addEntityPieces(ps, L(0, i, 300, i), 1); }
    const g = pieceGrid(ps);
    const c = nearestIntersection(ps, g, 120.3, 77.2, 0.6)!;
    expect(c.x).toBeCloseTo(120, 9); expect(c.y).toBeCloseTo(77, 9);
  });
});
