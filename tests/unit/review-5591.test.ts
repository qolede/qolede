// @vitest-environment happy-dom
// 【追加 0.5591】誤り・安定のレビュー 13 巡目の 8 回目 (124 回目)
//   S1 小さな LandXML の面 (TIN) で高さの無い点を 0 m にしていた (3D で 0 m まで落ちる尖り・高さの色が 1 色)
import { describe, expect, test } from 'vitest';
import { LandXmlDraw } from '../../src/app/formats/landxml/landxml-draw';

const parse = (xml: string) => new DOMParser().parseFromString('<LandXML xmlns="http://www.landxml.org/schema/LandXML-1.2" version="1.2">' + xml + '</LandXML>', 'application/xml');
const tin = (pts: string[]) => '<Surfaces><Surface name="s"><Definition surfType="TIN"><Pnts>' + pts.map((p, i) => '<P id="' + (i + 1) + '">' + p + '</P>').join('') +
  '</Pnts><Faces><F>1 2 3</F><F>2 4 3</F></Faces></Definition></Surface></Surfaces>';

describe('S1 面の高さの無い点', () => {
  test('高さの無い点は面の最低の高さにし、0 m にしない', () => {
    const m = LandXmlDraw.read(parse(tin(['0 0 100', '0 10 101', '10 0', '10 10 102'])));
    expect(m.zBase).toBe(100);
    expect(m.glZ).toEqual([0, 2]);
    const z = Array.from(m.gl[0].pos.filter((_, i) => i % 3 === 2));
    expect(z).toEqual([0, 1, 0, 2]);
  });
  test('高さの読めない点 (文字) も同じ', () => {
    const m = LandXmlDraw.read(parse(tin(['0 0 100', '0 10 101', '10 0 abc', '10 10 102'])));
    expect(m.zBase).toBe(100);
  });
  test('高さの無い面 (2 次元の TIN) は今までどおり高さ 0', () => {
    const m = LandXmlDraw.read(parse(tin(['0 0', '0 10', '10 0', '10 10'])));
    expect(m.zBase).toBe(0);
    expect(Array.from(m.gl[0].pos.filter((_, i) => i % 3 === 2))).toEqual([0, 0, 0, 0]);
    expect(m.glZ[1]).toBeGreaterThan(0);
  });
  test('高さのそろった面は変わらない', () => {
    const m = LandXmlDraw.read(parse(tin(['0 0 5', '0 10 6', '10 0 7', '10 10 8'])));
    expect(m.zBase).toBe(5);
    expect(Array.from(m.gl[0].pos.filter((_, i) => i % 3 === 2))).toEqual([0, 1, 2, 3]);
  });
});
