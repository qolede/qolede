// 【追加 0.4146】地理位置の印 (GEOPOSITIONMARKER、クラスの名前は POSITIONMARKER) を描く
import { describe, test, expect } from 'vitest';
import { BaseDwgParser } from '../../src/cad-engine/dwg-base';
import { DwgPos } from '../../src/cad-engine/dwg-kernel';   // 【変更 0.11001】DwgBitReader は本体から外した
import { DwgBitReader as RefBits } from './ref/dwg-ts/dwg-bits';   // 【追加 0.11001】読み切った所の後ろを読むのは凍結した写しで (本体から DwgBitReader は外した)
import { CadCircle, CadLine, CadMtext, CadPoint } from '../../src/cad-engine/index';
import { DwgBitWriter } from './dwg-bitwriter';

const body = (rad: number, notes: string, visible: boolean) =>
  new DwgBitWriter().BL(0).BD3([100, 200, 0]).BD(rad).TV(notes).BD(0.5).B(visible).RC(0).B(0).BD(123.5).bytes();
const read = (rad: number, notes: string, visible = true) => {
  const p: any = Object.create(BaseDwgParser.prototype);
  p.ver = 18;   // R2004 の並び (文字列は本体の TV。R2007 からは文字列のストリーム)
  const r = new DwgPos(body(rad, notes, visible));
  const out = p.parseEntityBody({ r, type: 1015, sr: null });
  return { out, tail: new RefBits(r.data, r.position(), r.endBit).readBD() };
};

describe('0.4146 地理位置の印', () => {
  test('型 1015 は描く型', () => { expect(BaseDwgParser.DRAWN.has(1015)).toBe(true); });
  test('点・円・引出しの線・メモの文字を出し、欄を過不足なく読む', () => {
    const { out, tail } = read(5, 'BM1');
    expect(tail).toBe(123.5);
    expect(out[0]).toBeInstanceOf(CadPoint);
    expect([out[0].pos.x, out[0].pos.y]).toEqual([100, 200]);
    expect(out[1]).toBeInstanceOf(CadCircle);
    expect(out[1].rad ?? out[1].r ?? out[1].radius).toBe(5);
    expect(out[2]).toBeInstanceOf(CadLine);
    const t = out[3] as CadMtext;
    expect(t).toBeInstanceOf(CadMtext);
    expect(t.txt).toBe('BM1');
    expect([t.pos.x, t.pos.y]).toEqual([105, 205]);
  });
  test('文字を見せない印は点と円だけ', () => {
    const { out, tail } = read(5, 'BM1', false);
    expect(tail).toBe(123.5);
    expect(out.length).toBe(2);
  });
});
