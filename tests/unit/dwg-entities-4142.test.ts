// 【追加 0.4142】DWG の折り曲げ半径寸法 (LARGE_RADIAL_DIMENSION) を読み、寸法のブロックで描く。DXF は前から描いていた
import { describe, test, expect } from 'vitest';
import { BaseDwgParser } from '../../src/cad-engine/dwg-base';
import { DwgPos } from '../../src/cad-engine/dwg-kernel';   // 【変更 0.11001】DwgBitReader は本体から外した
import { DwgBitReader as RefBits } from './ref/dwg-ts/dwg-bits';   // 【追加 0.11001】読み切った所の後ろを読むのは凍結した写しで (本体から DwgBitReader は外した)
import { CadDimension } from '../../src/cad-engine/index';
import { DwgBitWriter } from './dwg-bitwriter';

/** LibreDWG の COMMON_ENTITY_DIMENSION (R2000〜R2007) と、LARGE_RADIAL_DIMENSION の後ろの並び */
const body = (ver: number) => {
  const w = new DwgBitWriter();
  if (ver >= 24) w.RC(0);
  w.BD3([0, 0, 1]).RD2([25, 32]).BD(0).RC(0).TV('R<>').BD(0).BD(0).BD3([1, 1, 1]).BD(0);
  w.BS(0).BS(0).BD(1).BD(50);
  if (ver >= 21) w.B(0).B(0).B(0);
  w.RD2([0, 0]);
  w.BD3([100, 0, 0]).BD3([30, 40, 0]).BD(Math.PI / 4).BD3([10, 5, 0]).BD3([20, 25, 0]);
  w.BD(123.5);   // 後ろに読まない値を置き、読みすぎないことを確かめる
  return w.bytes();
};

describe('0.4142 DWG の折り曲げ半径寸法', () => {
  test('クラス 1013 は描く型で、寸法として読む', () => {
    expect(BaseDwgParser.DRAWN.has(1013)).toBe(true);
  });
  for (const ver of [15, 18]) {
    test('R20' + (ver === 15 ? '00' : '04') + ': 文字の位置・測った値・定義点を読み、後ろの並びをちょうど読み切る', () => {
      const p: any = Object.create(BaseDwgParser.prototype);
      p.ver = ver;
      const r = new DwgPos(body(ver));
      const d = p.parseEntityBody({ r, type: 1013, sr: null }) as CadDimension;
      expect(d).toBeInstanceOf(CadDimension);
      expect([d.txtPos?.x, d.txtPos?.y, d.meas, d.txt]).toEqual([25, 32, 50, 'R<>']);
      expect([d.defPt?.x, d.defPt?.y]).toEqual([100, 0]);
      expect(new RefBits(r.data, r.position(), r.endBit).readBD()).toBe(123.5);
    });
  }
});
