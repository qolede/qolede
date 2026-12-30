// @vitest-environment happy-dom
// LandXML 1.2 の仕様との突き合わせで直した所: 非対称の縦断曲線・減る向きの測点の付け替え・pntRef の線形・4 点の面・斜距離の横断
import { describe, expect, test } from 'vitest';
import { LandXmlDraw, displaySta } from '../../src/app/formats/landxml/landxml-draw';

const read = (body: string) => LandXmlDraw.read(new DOMParser().parseFromString('<LandXML xmlns="http://www.landxml.org/schema/LandXML-1.2" version="1.2">' + body + '</LandXML>', 'application/xml'));
const align = (body: string) => '<Alignments><Alignment name="a" staStart="0">' + body + '</Alignment></Alignments>';

describe('LandXML 1.2 の仕様どおり', () => {
  test('UnsymParaCurve は 2 つの放物線 (変化点の高さは勾配差 × L1 × L2 / (2 (L1 + L2)) だけ下がる)', () => {
    const m = read(align('<Profile><ProfAlign name="p"><PVI>0 7</PVI><UnsymParaCurve lengthIn="50" lengthOut="100">100 10</UnsymParaCurve><PVI>200 7</PVI></ProfAlign></Profile>'));
    const at = (s: number) => m.aligns[0].profs[0].pts.find(p => Math.abs(p[0] - s) < 1e-9)![1];
    expect(at(100)).toBeCloseTo(9, 9);      // 勾配 +3% → -3%、e = -0.06 × 50 × 100 / 300 = -1
    expect(at(50)).toBeCloseTo(8.5, 9);     // 曲線の始まりは手前の接線の上
    expect(at(200)).toBeCloseTo(7, 9);
    expect(at(75)).toBeCloseTo(9.25 - 0.25, 9);
  });
  test('StaEquation の staIncrement="decreasing" の後は測点が減る。staBack が無ければ手前の表示の測点', () => {
    const m = read(align('<StaEquation staInternal="100" staAhead="500"/><StaEquation staInternal="150" staAhead="300" staIncrement="decreasing"/>'));
    const eqs = m.aligns[0].eqs;
    expect(eqs.map(e => e.back)).toEqual([100, 550]);
    expect(displaySta(eqs, 120)).toBe(520);
    expect(displaySta(eqs, 170)).toBe(280);
  });
  test('線形の点を pntRef で指す', () => {
    const m = read('<CgPoints><CgPoint name="A">0 0</CgPoint><CgPoint name="B">0 30</CgPoint></CgPoints>' + align('<CoordGeom><Line><Start pntRef="A"/><End pntRef="B"/></Line></CoordGeom>'));
    expect(m.aligns[0].plan).toEqual([[0, 0], [30, 0]]);
  });
  test('格子の面 (F が 4 点) は 2 つの三角形', () => {
    const m = read('<Surfaces><Surface name="s"><Definition surfType="grid"><Pnts><P id="1">0 0 1</P><P id="2">0 1 1</P><P id="3">1 1 1</P><P id="4">1 0 1</P></Pnts><Faces><F>1 2 3 4</F></Faces></Definition></Surface></Surfaces>');
    expect(m.tinFaces).toBe(2);
  });
  test('横断の斜距離の点は離れと高さとして描かず、知らせる', () => {
    const m = read(align('<CrossSects><CrossSect sta="0"><DesignCrossSectSurf name="d"><CrossSectPnt>0 1</CrossSectPnt><CrossSectPnt dataFormat="Slope Distance">2 5</CrossSectPnt><CrossSectPnt>3 1</CrossSectPnt></DesignCrossSectSurf></CrossSect></CrossSects>'));
    expect(m.aligns[0].sects[0].surfs[0].pts).toEqual([[0, 1], [3, 1]]);
    expect(m.notes.join('')).toContain('斜距離');
  });
});
