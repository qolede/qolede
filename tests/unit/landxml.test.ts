// @vitest-environment happy-dom
// 【追加 0.479】LandXML の概要と日本語の名前 (src/app/formats/data/data-tree.ts の LandXml) の単体試験。見た目は回帰試験で見る。
import { describe, expect, test } from 'vitest';
import { DataTree } from '../../src/app/formats/data/data-tree';
import { LandXml } from '../../src/app/formats/landxml/landxml-summary';

const X = '<LandXML xmlns="http://www.landxml.org/schema/LandXML-1.2" version="1.2">' +
  '<Units><Metric linearUnit="meter" angularUnit="decimal degrees"/></Units>' +
  '<CoordinateSystem name="平面直角座標系 VIII 系" horizontalDatum="JGD2011"/>' +
  '<Project name="見本"><Feature><Property label="applicationCriterion" value="MlitLandXmlVer.1.8"/></Feature></Project>' +
  '<Alignments><Alignment name="本線"><Profile><ProfAlign/></Profile><CrossSects><CrossSect/><CrossSect/></CrossSects></Alignment></Alignments>' +
  '<Surfaces><Surface name="地盤"><Definition><Pnts><P id="1">1 2 3</P><P id="2">4 5 6</P><P id="3">7 8 9</P></Pnts><Faces><F>1 2 3</F></Faces></Definition></Surface></Surfaces>' +
  '</LandXML>';

describe('LandXML', () => {
  test('概要: 規格・適用基準・単位・座標系・中身の数', () => {
    const p = DataTree.parse(X, 'xml');
    const m = new Map(p.landxml || []);
    expect(m.get('規格')).toBe('LandXML 1.2');
    expect(m.get('適用基準')).toBe('J-LandXML Ver.1.8');
    expect(m.get('単位')).toBe('meter ・ decimal degrees');
    expect(m.get('座標系')).toBe('平面直角座標系 VIII 系 ・ JGD2011');
    expect(m.get('中身')).toBe('線形 1 ・ 縦断線形 1 ・ 横断 2 ・ 面 1');
    expect(m.get('面の点と三角形')).toBe('点 3 ・ 三角形 1');
  });
  test('LandXML でない XML には概要を付けない', () => {
    expect(DataTree.parse('<constdata><a>1</a></constdata>', 'xml').landxml).toBeNull();
  });
  test('要素の名前に日本語の名前を添え、日本語の名前でも探せる', () => {
    expect(LandXml.NAMES.Alignment).toBe('線形');
    const el = new DOMParser().parseFromString('<Surface name="1-1" desc="FinishedGrade"/>', 'application/xml').documentElement;
    expect(LandXml.hint(el)).toBe('面 (仕上げ面)');
    const host = document.createElement('div');
    document.body.appendChild(host);
    DataTree.show(host, DataTree.parse(X, 'xml'), 'x.xml');
    expect(host.querySelector('.dt-lx')).not.toBeNull();
    DataTree.search('縦断線形');
    expect(DataTree.hits.length).toBe(1);
    DataTree.dispose();
    host.remove();
  });
});
