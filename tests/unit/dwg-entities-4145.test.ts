// 【追加 0.4145】R13・R14 の OLE (OLEFRAME, 型 43) の枠。データの頭が OLE2FRAME と同じ長方形の角のときだけ描く
import { describe, test, expect } from 'vitest';
import { BaseDwgParser } from '../../src/cad-engine/dwg-base';
import { DwgPos } from '../../src/cad-engine/dwg-kernel';   // 【変更 0.11001】DwgBitReader は本体から外した
import { CadPolyline } from '../../src/cad-engine/index';
import { DwgBitWriter } from './dwg-bitwriter';

const body = (corners: number[][], ver: number) => {
  const w = new DwgBitWriter().BS(1);
  if (ver >= 15) w.BS(0);
  w.BL(200).RS(0);
  for (const q of corners) w.RD(q[0]).RD(q[1]).RD(q[2]);
  return w.bytes();
};
const read = (corners: number[][], ver = 14) => {
  const p: any = Object.create(BaseDwgParser.prototype);
  p.ver = ver;
  return p.parseEntityBody({ r: new DwgPos(body(corners, ver)), type: 43, sr: null });
};

describe('0.4145 R13・R14 の OLE の枠', () => {
  test('型 43 は描く型', () => { expect(BaseDwgParser.DRAWN.has(43)).toBe(true); });
  test('4 つの角が長方形なら枠と [OLE] の名前', () => {
    const out = read([[0, 10, 0], [20, 10, 0], [20, 0, 0], [0, 0, 0]]);
    expect(out).not.toBeNull();
    const f = out[0] as CadPolyline;
    expect(f.verticesArr.map((v: any) => [v.point.x, v.point.y])).toEqual([[0, 10], [20, 10], [20, 0], [0, 0]]);
    expect(out[1].txt).toBe('[OLE] OLE');
  });
  test('長方形でない頭 (別の形のデータ) は何も出さない', () => {
    expect(read([[0, 10, 0], [20, 11, 0], [20, 0, 0], [0, 0, 0]])).toBeNull();
    expect(read([[NaN, 10, 0], [20, 10, 0], [20, 0, 0], [0, 0, 0]])).toBeNull();
  });
});
