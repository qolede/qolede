// 【追加】JWW の部分図の中の画像の大きさと向き (仕様書 8A.1)
import { describe, expect, test } from 'vitest';
import { DocumentPostProcessor } from '../../src/cad-engine/common/post-process';
import { CadBlock, CadColor, CadInsert, CadPolyline, EntityProperties, Point2D } from '../../src/cad-engine/common/model';

const p = () => EntityProperties.of('0', CadColor.fromHex('#000000', CadColor.RGB), '', 0.18);
const frame = () => { const f = new CadPolyline([[1, 0], [1, 2], [5, 2], [5, 0]].map(([x, y]) => new CadPolyline.Vertex(new Point2D(x!, y!), 0)), true, p()); f.jwwImage = true; return f; };
const place = (sx: number, sy: number, rot = 0) => {
  const was = DocumentPostProcessor._textUnmirrored;
  DocumentPostProcessor._textUnmirrored = true;
  try {
    const b = new CadBlock('B', new Point2D(0, 0), [frame()]);
    const ins = new CadInsert('B', new Point2D(0, 0), sx, sy, rot, p());
    const [r] = DocumentPostProcessor.transformInsertEntities(ins, b, { B: b }, 0) as CadPolyline[];
    return r!.verticesArr.map((v: { point: Point2D }) => [+v.point.x.toFixed(6) + 0, +v.point.y.toFixed(6) + 0]);
  } finally { DocumentPostProcessor._textUnmirrored = was; }
};

describe('部分図の中の画像', () => {
  test('X と Y の倍率の大きいほうを両方に掛ける', () => {
    expect(place(2, 1)).toEqual([[2, 0], [2, 4], [10, 4], [10, 0]]);
  });
  test('X が負: 裏返さず、鏡像の枠の左下から。大きさは大きいほうの 1 倍', () => {
    expect(place(-2, 1)).toEqual([[-10, 0], [-10, 2], [-6, 2], [-6, 0]]);
  });
  test('Y だけ負: 移した基準点から上向き', () => {
    expect(place(1, -1)).toEqual([[1, 0], [1, 2], [5, 2], [5, 0]]);
  });
  test('両方負: 大きさは変えず、左下から上向き', () => {
    expect(place(-1, -1)).toEqual([[-5, 0], [-5, 2], [-1, 2], [-1, 0]]);
  });
  test('回転は画像の角度に足す', () => {
    expect(place(1, 1, 90)).toEqual([[0, 1], [-2, 1], [-2, 5], [0, 5]]);
  });
});
