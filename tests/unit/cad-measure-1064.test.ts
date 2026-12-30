// 【追加 0.1064】図面で測る・図面の中の文字を探す (吸い付く点・文字・長さ・面積・書き方)
import { describe, expect, test } from 'vitest';
import { CadArc, CadCircle, CadLine, CadMtext, CadPolyline, CadText, EntityProperties, Point2D } from '../../src/cad-engine/index';
import { collectSnaps, collectTexts, findTexts, fmtArea, fmtLen, nearestSnap, plainMtext, polyArea, polyLength, scaleLabel } from '../../src/cad-engine/common/measure';

const P = () => new EntityProperties('0');
describe('D1 測る', () => {
  test('吸い付く点: 線の端点・中点、円の中心、円弧の中心と端点、折れ線の頂点', () => {
    const ents = [new CadLine(new Point2D(0, 0), new Point2D(10, 0), P()), new CadCircle(new Point2D(5, 5), 2, P()),
      new CadArc(new Point2D(0, 0), 1, 0, 90, P()),
      new CadPolyline([new CadPolyline.Vertex(new Point2D(0, 0), 0), new CadPolyline.Vertex(new Point2D(0, 4), 0), new CadPolyline.Vertex(new Point2D(4, 4), 0)], false, P())];
    const s = collectSnaps([{ ents, f: () => 2 }], 1000);
    expect(s.truncated).toBe(false);
    const ks = s.pts.map(p => p.k + ' ' + p.x.toFixed(1) + ',' + p.y.toFixed(1));
    expect(ks).toContain('end 10.0,0.0');
    expect(ks).toContain('mid 5.0,0.0');
    expect(ks).toContain('center 5.0,5.0');
    expect(ks).toContain('end 0.0,1.0');
    expect(ks).toContain('vertex 0.0,4.0');
    expect(s.pts.every(p => p.f === 2)).toBe(true);
    expect(collectSnaps([{ ents, f: () => 1 }], 3).truncated).toBe(true);
    const near = nearestSnap(s.pts, 10.4, 0.3, 1, (x, y, o) => { o[0] = x; o[1] = y; return o; });
    expect(near && near.k).toBe('end');
    expect(nearestSnap(s.pts, 20, 20, 1, (x, y, o) => { o[0] = x; o[1] = y; return o; })).toBeNull();
  });
  test('長さ・面積と書き方', () => {
    const sq = [{ x: 0, y: 0 }, { x: 3, y: 0 }, { x: 3, y: 4 }, { x: 0, y: 4 }];
    expect(polyLength(sq)).toBe(10);
    expect(polyArea(sq)).toBe(12);
    expect(polyArea(sq.slice(0, 2))).toBe(0);
    expect(fmtLen(50000)).toBe('50.000 m');
    expect(fmtLen(12.34)).toBe('12.3 mm');
    expect(fmtArea(6e8)).toBe('600.000 m² (181.50 坪)');   // 【変更 0.1233】坪を添える
    expect(fmtArea(3.3058e6)).toBe('3.306 m² (1.00 坪)');
    expect(fmtArea(500)).toBe('500 mm²');
    expect(scaleLabel(200, 1)).toBe('1:200');
    expect(scaleLabel(1, 1)).toBe('1:1');
  });
});
describe('D3 文字を探す', () => {
  test('TEXT と MTEXT (書式を外す) を集め、全角・半角・大文字小文字・空白を見ずに探す。上から順', () => {
    const ents = [new CadText(new Point2D(0, 0), 1, 'BP No.0', 0, 1, '', 0, 0, null, P()),
      new CadText(new Point2D(5, 9), 1, 'ＮＯ．３', 0, 1, '', 0, 0, null, P()),
      new CadMtext(new Point2D(1, 5), 1, '{\\fArial;擁壁工}\\PL=50m', 0, 0, 1, '', P())];
    const t = collectTexts([{ ents }], 100);
    expect(t.map(x => x.text)).toEqual(['BP No.0', 'ＮＯ．３', '擁壁工 L=50m']);
    expect(findTexts(t, 'no.').map(x => x.text)).toEqual(['ＮＯ．３', 'BP No.0']);
    expect(findTexts(t, '擁壁工L').length).toBe(1);
    expect(findTexts(t, ' ')).toEqual([]);
    expect(plainMtext('A\\PB\\~C')).toBe('A B C');
  });
});
