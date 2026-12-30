// 【追加 0.1354】吸い付く点を増やし、格子の索引で引く (dxf-viewer の案 4)
import { describe, expect, test } from 'vitest';
import { CadArc, CadCircle, CadDimension, CadEllipse, CadHatch, CadLine, CadSolid, CadText, EntityProperties, Point2D } from '../../src/cad-engine/index';
import { collectSnaps, nearestSnap, nearestSnapIn, snapGrid, SNAP_LABEL } from '../../src/cad-engine/common/measure';

const P = () => new EntityProperties('0');
const r2 = (v: number) => (Math.round(v * 100) / 100).toFixed(2);
const keys = (ents: any[]) => collectSnaps([{ ents, f: () => 1 }], 1e6).pts.map(p => p.k + ' ' + r2(p.x) + ',' + r2(p.y));

describe('増やした吸い付く点', () => {
  test('円の四分点、円弧の中点と範囲にかかる四分点 (時計回りも)', () => {
    expect(keys([new CadCircle(new Point2D(0, 0), 2, P())])).toEqual(expect.arrayContaining(['quad 2.00,0.00', 'quad 0.00,2.00', 'quad -2.00,0.00', 'quad 0.00,-2.00']));
    const a = keys([new CadArc(new Point2D(0, 0), 1, 45, 180, P())]);
    expect(a).toContain('quad 0.00,1.00');
    expect(a).not.toContain('quad 1.00,0.00');
    expect(a).not.toContain('quad -1.00,0.00');   // 端は端点
    expect(a).toContain('mid ' + r2(Math.cos(112.5 * Math.PI / 180)) + ',' + r2(Math.sin(112.5 * Math.PI / 180)));
    const cw = keys([new CadArc(new Point2D(0, 0), 1, 45, 180, P(), true)]);   // 45° から時計回りに 180° まで (下側)
    expect(cw).toContain('quad 1.00,0.00');
    expect(cw).toContain('quad 0.00,-1.00');
    expect(cw).not.toContain('quad 0.00,1.00');
  });
  test('楕円・SOLID・ハッチング・文字・寸法', () => {
    const el = keys([new CadEllipse(new Point2D(0, 0), new Point2D(4, 0), 0.5, 0, Math.PI, P())]);
    expect(el).toEqual(expect.arrayContaining(['center 0.00,0.00', 'quad 0.00,2.00', 'end 4.00,0.00', 'end -4.00,0.00']));
    expect(el).not.toContain('quad 0.00,-2.00');
    expect(keys([new CadSolid(new Point2D(0, 0), new Point2D(1, 0), new Point2D(0, 1), new Point2D(1, 1), P())])).toContain('vertex 1.00,1.00');
    expect(keys([new CadHatch([[new Point2D(5, 5), new Point2D(6, 5), new Point2D(6, 6)]], 0, 'SOLID', 0, 1, P())])).toContain('vertex 6.00,6.00');
    expect(keys([new CadText(new Point2D(3, 4), 2, 'A', 0, 1, '', 0, 0, null, P())])).toEqual(['base 3.00,4.00']);
    const dim = new CadDimension('', new Point2D(0, 5), null, new Point2D(0, 0), new Point2D(10, 0), 0, '', 10, 0, P());
    expect(keys([dim])).toEqual(expect.arrayContaining(['dim 0.00,0.00', 'dim 10.00,0.00', 'dim 0.00,5.00']));
    expect(SNAP_LABEL.quad).toBe('四分点');
    expect(SNAP_LABEL.ins).toBe('挿入点');
  });
});

describe('格子の索引で引く', () => {
  test('全部を調べたときと同じ点を返す', () => {
    const ents: CadLine[] = [];
    for (let i = 0; i < 2000; i++) ents.push(new CadLine(new Point2D((i * 37) % 997, (i * 53) % 991), new Point2D((i * 37) % 997 + 3, (i * 53) % 991 + 1), P()));
    const { pts } = collectSnaps([{ ents, f: () => 1 }], 1e6);
    const g = snapGrid(pts);
    const id = (x: number, y: number, o: number[]) => { o[0] = x; o[1] = y; return o; };
    for (let k = 0; k < 300; k++) {
      const x = (k * 71.3) % 1000, y = (k * 29.7) % 1000;
      const a = nearestSnap(pts, x, y, 6, id), b = nearestSnapIn(pts, g, x, y, 6);
      expect(b ? Math.hypot(b.x - x, b.y - y) : -1).toBeCloseTo(a ? Math.hypot(a.x - x, a.y - y) : -1, 12);
    }
  });
});
