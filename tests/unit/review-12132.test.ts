// @vitest-environment node
// 【追加 0.12132】速さと安定のレビュー: 押し出しが上向きの図形は部品 (cad_ocs) を呼ばずに返す。呼んだときと同じ結果 (変えない) であることと、
// 下向き・傾いた向きは今までどおり写すことを確かめる
import { expect, test } from 'vitest';
import { DwgHelpers } from '../../src/cad-engine/dwg/helpers';
import { CadCircle, CadColor, CadLine, EntityProperties, Point2D } from '../../src/cad-engine/common/model';

const line = () => new CadLine(new Point2D(1, 2), new Point2D(3, 4), EntityProperties.of('0', '0', CadColor.byIndex(7), '', 0));

test('上向きは部品を呼んでも変わらない (省いてよい)', () => {
  for (const nz of [1, 0.5, 1e-300, 1e300]) {
    const e = line();
    expect(DwgHelpers.ocsRun(e, 3, [0, 0, nz, 5, 0, 0])).toBe(e);   // DXF
    expect(DwgHelpers.ocsRun(e, 0, [0, 0, nz, 5, 0, 0])).toBe(e);   // DWG
    expect(DwgHelpers.applyOcs(e, [0, 0, nz], 5)).toBe(e);
    DwgHelpers.flipOcs(e, [0, 0, nz]);
    expect([e.startPt.x, e.startPt.y, e.endPt.x, e.endPt.y]).toEqual([1, 2, 3, 4]);
  }
});
test('下向きは裏返す', () => {
  const c = () => new CadCircle(new Point2D(1, 2), 3, EntityProperties.of('0', '0', CadColor.byIndex(7), '', 0));
  const a = c(), b = c();
  expect((DwgHelpers.applyOcs(a, [0, 0, -1]) as CadCircle).centerPt.x).toBe(-1);
  DwgHelpers.flipOcs(b, [0, 0, -1]);
  expect(b.centerPt.x).toBe(-1);
});
