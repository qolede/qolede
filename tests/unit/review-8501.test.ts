// @vitest-environment happy-dom
// 【追加 0.8501】誤り・安定のレビュー 16 巡目の 10 回目 (154 回目)
//   S1 LandXML の壊れた桁の座標・高さ (9e12・1e15 など) の点 1 つで、平面の範囲がその点まで伸びて図が白くなり、面の色分けが 1 色になった
import { describe, expect, test } from 'vitest';
import { LandXmlDraw } from '../../src/app/formats/landxml/landxml-draw';

const parse = (xml: string) => new DOMParser().parseFromString('<LandXML xmlns="http://www.landxml.org/schema/LandXML-1.2" version="1.2">' + xml + '</LandXML>', 'application/xml');
const tin = (pts: string[]) => '<Surfaces><Surface name="s"><Definition surfType="TIN"><Pnts>' + pts.map((p, i) => '<P id="' + (i + 1) + '">' + p + '</P>').join('') +
  '</Pnts><Faces><F>1 2 3</F><F>2 4 3</F></Faces></Definition></Surface></Surfaces>';
const cgs = (pts: string[]) => '<CgPoints>' + pts.map((p, i) => '<CgPoint name="c' + i + '">' + p + '</CgPoint>').join('') + '</CgPoints>';

describe('S1 壊れた桁の座標・高さ', () => {
  test('桁の外れた座標点は読めない点とし、平面の範囲に入れない', () => {
    const m = LandXmlDraw.read(parse(cgs(['100 200 5', '9e12 200 5', '110 210 6'])));
    expect(m.cg.length).toBe(2);
    expect(m.planBox).toEqual({ x0: 200, y0: 100, x1: 210, y1: 110 });
  });
  test('面の桁の外れた高さは高さの無い点と同じ (最低の高さ)', () => {
    const m = LandXmlDraw.read(parse(tin(['0 0 100', '0 10 1e15', '10 0 101', '10 10 102'])));
    expect(m.zBase).toBe(100);
    expect(m.glZ).toEqual([0, 2]);
  });
  test('普通の大きさの座標 (平面直角・フィート) は前と同じ', () => {
    const m = LandXmlDraw.read(parse(cgs(['-145678.123 23456.789 12.3', '5375759.875 3932131.534 950.4'])));
    expect(m.cg.length).toBe(2);
  });
});
