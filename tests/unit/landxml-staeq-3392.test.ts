// @vitest-environment happy-dom
// 【追加 0.3392】LandXML の測点の付け替え (StaEquation)。目盛り・縦断の軸・横断の測点は付け替えた後の値で出す
import { describe, expect, test } from 'vitest';
import { LandXmlDraw, displaySta, readStaEquations } from '../../src/app/formats/landxml/landxml-draw';

const parse = (xml: string) => new DOMParser().parseFromString('<LandXML xmlns="http://www.landxml.org/schema/LandXML-1.2" version="1.2">' + xml + '</LandXML>', 'application/xml');
const AL = '<Alignments><Alignment name="本線" length="200" staStart="0">' +
  '<CoordGeom><Line><Start>0 0</Start><End>200 0</End></Line></CoordGeom>' +
  '<StaEquation staInternal="150" staBack="150" staAhead="140" desc="短い測点"/>' +
  '<StaEquation staInternal="100" staBack="100" staAhead="120"/>' +
  '<StaEquation staBack="1"/>' +
  '<CrossSects><CrossSect sta="160" name="No.7"><CrossSectSurf name="地盤"><PntList2D>-5 10 5 10</PntList2D></CrossSectSurf></CrossSect></CrossSects>' +
  '</Alignment></Alignments>';

describe('測点の付け替え', () => {
  test('読み: 内部の測点の順、値の足りないものは使わない', () => {
    const al = parse(AL).getElementsByTagName('Alignment')[0];
    expect(readStaEquations(al)).toEqual([{ internal: 100, back: 100, ahead: 120 }, { internal: 150, back: 150, ahead: 140 }]);
  });
  test('表示の測点: 付け替えの所から後ろは ahead からの距離', () => {
    const eqs = [{ internal: 100, back: 100, ahead: 120 }, { internal: 150, back: 170, ahead: 140 }];
    expect(displaySta(eqs, 50)).toBe(50);
    expect(displaySta(eqs, 100)).toBe(120);
    expect(displaySta(eqs, 149)).toBe(169);
    expect(displaySta(eqs, 160)).toBe(150);
    expect(displaySta([], 160)).toBe(160);
  });
  test('図の読みに付け替えを持ち、注記で知らせる', () => {
    const m = LandXmlDraw.read(parse(AL));
    expect(m.aligns[0].eqs.length).toBe(2);
    expect(m.notes.join('')).toContain('測点の付け替え (StaEquation) が 2 か所');
    expect(m.aligns[0].sects[0].sta).toBe(160);
  });
});
