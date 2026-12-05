// @vitest-environment happy-dom
// 【追加 0.796】0.680・0.720・0.723 のレビューと仕様照合の LandXML (大きいファイルの注釈・名前空間・文字参照、横断の地形線と相対高さ、縦断の地盤線の空き、pntRef・フィート)。
// レビューの台本は 0.762 からの組み立て (//#region の印が無い) では中を取り出せないので、同じ入力をここで試す
import { describe, expect, test } from 'vitest';
import { LandXmlDraw } from '../../src/app/formats/landxml/landxml-draw';

const fake = (text: string, step: number) => {
  const bytes = new TextEncoder().encode(text);
  return { size: bytes.length, stream: () => new ReadableStream<Uint8Array>({ start(c) { for (let i = 0; i < bytes.length; i += step) c.enqueue(bytes.slice(i, i + step)); c.close(); } }) } as unknown as File;
};
const scan = (text: string, step = 5) => LandXmlDraw.scan(fake(text, step), () => true, () => {});
const NS = 'http://www.landxml.org/schema/LandXML-1.2';
const parse = (xml: string) => new DOMParser().parseFromString('<LandXML xmlns="' + NS + '" version="1.2">' + xml + '</LandXML>', 'application/xml');
const read = (xml: string) => LandXmlDraw.read(parse(xml)) as any;

describe('大きいファイルの流し読み', () => {
  test.each([1, 7, 100000])('注釈の中の点は読まない (区切り %i バイト)', async step => {
    const r = await scan('<LandXML><Pnts><P id="1">0 0 1</P><P id="2">0 1 1</P><!-- <P id="2">99 99 1</P> --><P id="3">1 0 1</P></Pnts><Faces><F>1 2 3</F></Faces></LandXML>', step);
    expect(r && r.tins[0].n).toBe(3);
    expect(r && r.box).toEqual({ x0: 0, y0: 0, x1: 1, y1: 1 });
  });
  test('接頭辞のある Pnts・P でも面が残る', async () => {
    const r = await scan('<LandXML xmlns="' + NS + '" xmlns:q="' + NS + '"><q:Pnts><q:P id="1">0 0 1</q:P><q:P id="2">0 1 1</q:P><q:P id="3">1 0 1</q:P></q:Pnts><Faces><F>1 2 3</F></Faces></LandXML>');
    expect(r && r.tins[0].faces.n).toBe(3);
    expect(r && r.rest).toContain('<q:Pnts/>');
  });
  test('id の文字参照を戻して面と結ぶ', async () => {
    const r = await scan('<LandXML><Pnts><P id="&#49;">0 0 1</P><P id="2">0 1 1</P><P id="3">1 0 1</P></Pnts><Faces><F>1 2 3</F></Faces></LandXML>');
    expect(r && [r.tins[0].faces.n, r.tins[0].skipped]).toEqual([3, 0]);
  });
});

const AL = (cs: string, prof = '') => '<Alignments><Alignment name="A" length="100" staStart="0"><CoordGeom><Line><Start>0 0</Start><End>0 100</End></Line></CoordGeom>' +
  '<Profile>' + prof + '</Profile><CrossSects>' + cs + '</CrossSects></Alignment></Alignments>';
describe('縦断と横断', () => {
  test('縦断の地盤線の点列が 2 つなら 2 本', () => {
    const m = read(AL('', '<ProfSurf name="地盤"><PntList2D>0 10 10 10</PntList2D><PntList2D>90 20 100 20</PntList2D></ProfSurf>'));
    expect(m.aligns[0].profs.filter((p: any) => p.ground).map((p: any) => p.pts.length)).toEqual([2, 2]);
  });
  test('横断の現況地形 (CrossSectSurf の PntList2D) を読む', () => {
    const m = read(AL('<CrossSect sta="20"><CrossSectSurf name="Existing"><PntList2D>-8 9 0 9.5 8 9</PntList2D></CrossSectSurf>' +
      '<DesignCrossSectSurf name="Carriageway"><CrossSectPnt>-3 10</CrossSectPnt><CrossSectPnt>3 10</CrossSectPnt></DesignCrossSectSurf></CrossSect>'));
    const surfs = m.aligns[0].sects[0].surfs;
    expect(surfs.map((f: any) => [f.name, f.design, f.pts.length])).toEqual([['Existing', false, 3], ['Carriageway', true, 2]]);
  });
  test('heightType = fhOffset は計画高を足して標高にする。計画高が無ければ描かない', () => {
    const prof = '<ProfAlign name="計画"><PVI>0 100</PVI><PVI>100 100</PVI></ProfAlign>';
    const cs = '<CrossSect sta="20"><DesignCrossSectSurf name="D"><Feature><Property label="heightType" value="fhOffset"/></Feature>' +
      '<CrossSectPnt>0 0</CrossSectPnt><CrossSectPnt>3 -0.1</CrossSectPnt></DesignCrossSectSurf></CrossSect>';
    const m = read(AL(cs, prof));
    expect(m.aligns[0].sects[0].surfs[0].pts).toEqual([[0, 100], [3, 99.9]]);
    const m2 = read(AL(cs));
    expect(m2.aligns[0].sects[0].surfs).toEqual([]);
  });
});

describe('仕様照合', () => {
  test('pntRef の点は指された点の座標', () => {
    const m = read('<CgPoints><CgPoint name="P1">10 20 3</CgPoint><CgPoint name="R" pntRef="P1"/></CgPoints>');
    expect(m.cg.map((c: any) => c.p)).toEqual([[20, 10], [20, 10]]);
  });
  test('フィートの LandXML は知らせる', () => {
    const m = read('<Units><Imperial linearUnit="USSurveyFoot" areaUnit="squareFoot" volumeUnit="cubicFeet" temperatureUnit="fahrenheit" pressureUnit="inchHG"/></Units><CgPoints><CgPoint name="P1">10 20 3</CgPoint></CgPoints>');
    expect(m.notes.join(' ')).toContain('フィート');
  });
});
