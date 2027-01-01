// 【追加】JWW の部分図の中の文字 (仕様書 版 18 の 8A.1): 読む向き・［文字も倍率］・大きさを変えない文字
import { describe, expect, test } from 'vitest';
import { DocumentPostProcessor } from '../../src/cad-engine/common/post-process';
import { CadBlock, CadColor, CadInsert, CadText, EntityProperties, Point2D } from '../../src/cad-engine/common/model';

const props = () => EntityProperties.of('0-0', CadColor.fromHex('#000000', CadColor.RGB), '', 0.18);
function place(sx: number, sy: number, rot: number, opt: { mirror?: boolean; keep?: boolean; textRot?: number } = {}): any {
  const t = new CadText(new Point2D(10, 0), 2, 'ABC', opt.textRot ?? 0, 1, 'MS Gothic', 0, 0, null, false, props());
  if (opt.keep) t.jwwKeepSize = true;
  const b = new CadBlock('B', new Point2D(0, 0), [t]);
  const ins = new CadInsert('B', new Point2D(0, 0), sx, sy, rot, props());
  if (opt.mirror) ins.jwwTextMirror = true;
  DocumentPostProcessor._textUnmirrored = true;
  try { return DocumentPostProcessor.transformInsertEntities(ins, b, { B: b }, 0)[0]; } finally { DocumentPostProcessor._textUnmirrored = false; }
}
const deg = (t: any) => ((Math.round(t.rot) % 360) + 360) % 360;

describe('JWW の部分図の中の文字 (8A.1)', () => {
  test('X の倍率が負なら移した終点から移した始点へ読む (向きが −90°〜90°の外でも入れ替えない)', () => {
    expect(deg(place(-1, 1, 0))).toBe(0);
    expect(deg(place(-1, 1, 180))).toBe(180);
    expect(deg(place(-1, 1, 100))).toBe(100);
    expect(deg(place(-1, 1, -90))).toBe(270);
    expect(deg(place(-1, 1, 90))).toBe(90);
    expect(deg(place(1, -1, 180))).toBe(180);
    expect(deg(place(-1, 1, 0, { textRot: 180 }))).toBe(180);
  });
  test('［文字も倍率］の旗は、倍率が負なら鏡文字', () => {
    const x = place(-1, 1, 0, { mirror: true });
    expect([deg(x), x.mirror]).toEqual([180, 4]);
    expect(x.pos.x).toBeCloseTo(-10);
    const both = place(-1, -1, 0, { mirror: true });
    expect([deg(both), both.mirror || 0]).toEqual([180, 0]);
    expect(place(2, 2, 0, { mirror: true }).mirror || 0).toBe(0);
  });
  test('大きさを変えない文字は、位置だけを移す', () => {
    const t = place(3, 3, 0, { keep: true });
    expect([t.h, t.pos.x]).toEqual([2, 30]);
  });
  test('大きさを変えない文字で［文字も倍率］もあれば、移した基準線の中点に中央を合わせる', () => {
    // 基準点 (10, 0)、字 3 つ・高さ 2 = 長さ 3 (半角を半分に数える)。倍率 3 で中点 11.5 → 34.5、始点は 33
    const t = place(3, 3, 0, { keep: true, mirror: true });
    expect(t.h).toBe(2);
    expect(t.pos.x).toBeCloseTo(33);
  });
});
