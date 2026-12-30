// 【追加 0.13901】$XCLIPFRAME が 1 の図面は、ブロックの切り抜きの境界に印を付ける
import { describe, expect, it } from 'vitest';
import { DxfReader } from '../../src/cad-engine/dxf';
import { CadBlock, CadHeader, CadInsert, EntityProperties, Point2D } from '../../src/cad-engine/common/model';
const clipped = (v: string) => {
  const ins = new CadInsert('A', new Point2D(0, 0), 1, 1, 0, new EntityProperties());
  ins.clip = [new Point2D(0, 0), new Point2D(1, 0), new Point2D(1, 1)];
  DxfReader.applyPointDisplay(new CadHeader({ $XCLIPFRAME: v }), [ins], [], {} as Record<string, CadBlock>);
  return !!ins.clipFrame;
};
describe('$XCLIPFRAME', () => {
  it('1 なら境界を描く', () => expect(clipped('1')).toBe(true));
  it('0 と 2 は描かない', () => { expect(clipped('0')).toBe(false); expect(clipped('2')).toBe(false); });
});
