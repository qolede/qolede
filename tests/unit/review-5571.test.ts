// @vitest-environment happy-dom
// 【追加 0.5571】誤り・安定のレビュー 13 巡目の 6 回目 (122 回目)
//   S1 納品の比べ合わせの管理ファイルの項目の違いで、片方で 1 つ・相手で 2 つの要素の 1 つ目が全部違って見えた
import { describe, expect, test } from 'vitest';
import { shortPath, xmlDiff, xmlLeaves } from '../../src/common/delivery-diff';

const draw = (...names: string[]) => '<?xml version="1.0" encoding="UTF-8"?><drawingdata><基礎情報><適用要領基準>土木202303-01</適用要領基準></基礎情報>' +
  names.map(n => '<図面情報><図面ファイル名>' + n + '</図面ファイル名><図面名>平面図</図面名></図面情報>').join('') + '</drawingdata>';

describe('S1 1 つと 2 つの要素の道筋をそろえる', () => {
  test('図面情報を 1 枚足した訂正は、足した 1 枚の項目だけが違う', () => {
    const d = xmlDiff(draw('D0PL001Z.P21'), draw('D0PL001Z.P21', 'D0PL002Z.P21'))!;
    expect(d.lines).toEqual([
      { path: 'drawingdata/図面情報[2]/図面ファイル名', a: null, b: 'D0PL002Z.P21' },
      { path: 'drawingdata/図面情報[2]/図面名', a: null, b: '平面図' },
    ]);
  });
  test('逆向き (2 つから 1 つ) も同じ', () => {
    const d = xmlDiff(draw('A.P21', 'B.P21'), draw('A.P21'))!;
    expect(d.lines.map(l => l.path)).toEqual(['drawingdata/図面情報[2]/図面ファイル名', 'drawingdata/図面情報[2]/図面名']);
  });
  test('どちらも 1 つの要素は [1] を付けずに見せる', () => {
    const d = xmlDiff(draw('A.P21'), draw('B.P21'))!;
    expect(d.lines).toEqual([{ path: 'drawingdata/図面情報/図面ファイル名', a: 'A.P21', b: 'B.P21' }]);
    expect(shortPath(d.lines[0].path)).toBe('図面情報/図面ファイル名');
  });
  test('2 つ目のある要素の 1 つ目は [1] を付けて見せる', () => {
    const d = xmlDiff(draw('A.P21', 'B.P21'), draw('X.P21', 'B.P21'))!;
    expect(d.lines).toEqual([{ path: 'drawingdata/図面情報[1]/図面ファイル名', a: 'A.P21', b: 'X.P21' }]);
  });
  test('xmlLeaves の道筋は今までどおり (兄弟が 1 つなら番号なし)', () => {
    expect([...xmlLeaves(draw('A'))!.keys()]).toEqual(['drawingdata/基礎情報/適用要領基準', 'drawingdata/図面情報/図面ファイル名', 'drawingdata/図面情報/図面名']);
  });
});
