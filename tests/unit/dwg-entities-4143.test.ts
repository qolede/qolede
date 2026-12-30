// 【追加 0.4143】DWG の円弧に沿う文字 (ARCALIGNEDTEXT) を DXF と同じく描く
import { describe, test, expect } from 'vitest';
import { BaseDwgParser } from '../../src/cad-engine/dwg/base';
import { DwgPos } from '../../src/cad-engine/dwg/kernel';   // 【変更 0.11001】DwgBitReader は本体から外した
import { DwgBitReader as RefBits } from './ref/dwg-ts/dwg-bits';   // 【追加 0.11001】読み切った所の後ろを読むのは凍結した写しで (本体から DwgBitReader は外した)
import { CadText } from '../../src/cad-engine/index';
import { buildArcText } from '../../src/cad-engine/common/annot';
import { DwgBitWriter } from './dwg-bitwriter';

/** LibreDWG の dwg2.spec の DWG の並び (R2000〜R2004 は文字をデータの流れに TV で持つ) */
const body = () => new DwgBitWriter()
  .TV('5').TV('1').TV('0').TV('Standard').TV('txt').TV('').TV('ABC')
  .TV('0.5').TV('0').TV('0')
  .BD3([10, 20, 0]).BD(30).BD(Math.PI / 6).BD(Math.PI * 5 / 6).BD3([0, 0, 1]).BL(256)
  .BS(0).BS(0).BS(1).BS(0).BS(0).BS(0)
  .BS(4).BS(0).BS(0).BS(1).BS(2)
  .BD(77.25).bytes();

describe('0.4143 DWG の円弧に沿う文字', () => {
  test('クラス 1014 は描く型', () => { expect(BaseDwgParser.DRAWN.has(1014)).toBe(true); });
  test('並びどおりに読み、DXF と同じ 1 文字ずつの文字になる (角度は弧度 → 度)', () => {
    const p: any = Object.create(BaseDwgParser.prototype);
    p.ver = 15;
    const r = new DwgPos(body());
    const out = p.parseEntityBody({ r, type: 1014, sr: null }) as CadText[];
    expect(Array.isArray(out)).toBe(true);
    expect(out.map(t => t.txt).join('')).toBe('ABC');
    expect(new RefBits(r.data, r.position(), r.endBit).readBD()).toBe(77.25);   // ちょうど読み切る
    const want = buildArcText({ text: 'ABC', center: { x: 10, y: 20 } as any, radius: 30, startDeg: 30, endDeg: 150, height: 5, wf: 1, charSp: 0,
      offArc: 0.5, offRight: 0, offLeft: 0, reverse: false, direction: 2, align: 4, position: 1, style: 'Standard' }, out[0].properties());
    const xy = (a: CadText[]) => a.map(t => [Math.round(t.pos.x * 1e6), Math.round(t.pos.y * 1e6), Math.round(t.rot * 1e6), t.h]);
    expect(xy(out)).toEqual(xy(want));
  });
});
