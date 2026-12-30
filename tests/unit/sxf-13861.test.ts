// 0.13861 SXF を仕様書と照合して直した: 45度重ねあじろの寸法、矢印 4、数字だけのレイヤ名、属性値 "$$$"
import { describe, expect, test } from 'vitest';
import { CadLine, SfcReader } from '../../src/cad-engine/index';
import { SxfFeatureParser } from '../../src/cad-engine/sxf-sfc';

const sfc = (rows: string[]) => new TextEncoder().encode('ISO-10303-21;\nHEADER;\nENDSEC;\nDATA;\n' +
  rows.map((r, i) => `/*SXF\n#${i + 1} = ${r}\nSXF*/\n`).join('') + 'ENDSEC;\nEND-ISO-10303-21;\n').buffer as ArrayBuffer;

describe('レイヤ (SFC 編 1-2-3: 名前, 表示フラグ)', () => {
  test('名前が数字だけでも名前として読み、表示フラグを使う', async () => {
    const d = await SfcReader.parse(sfc(["layer_feature('5','1')", "layer_feature('2','0')", "line_feature('1','1','1','1','0','0','10','10')", "line_feature('2','1','1','1','0','5','10','5')"]), 'a.sfc');
    expect(d.entities().map(e => e.properties().layerName)).toEqual(['5', '2']);
    expect(Object.values(d.layers()).filter(l => ['5', '2'].includes(l.name)).map(l => [l.name, l.visible]).sort().reverse()).toEqual([['5', true], ['2', false]]);
  });
});
describe('属性値 "$$$" (附属書 属性付加機構編 2-4)', () => {
  test('区切りと続いていても欄に分かれる', () => {
    const a = SxfFeatureParser.parseAttrName('$$ATRU$$1$$図形$$掘削$$$$$$$ARE$$m2');
    expect([a?.attr, a?.value, a?.type, a?.unit]).toEqual(['掘削', '$$$', 'ARE', 'm2']);
    expect(SxfFeatureParser.parseAttrName('$$ATRU$$1$$図形$$掘削$$$$$')?.value).toBe('$$$');
  });
});
describe('45度重ねあじろ (共通既定義要素編 1-5)', () => {
  test('図の寸法の 7 本を並べる (u 0〜400、v -200〜100 の範囲)', async () => {
    const d = await SfcReader.parse(sfc([
      "polyline_feature('1','1','1','1','5','(-1000,1000,1000,-1000,-1000)','(-1000,-1000,1000,1000,-1000)')",
      "composite_curve_org_feature('1','1','1','0')",
      "fill_area_style_tiles_feature('1',\\'sxf_hatch_style_8_symbol\\','1','0','0','5000','0','5000','90','1','1','0','1','0','()')"]), 'a.sfc');
    // 線分を (u, v) に戻して比べる (u: 45° の向き、v: 135° の向き)
    const r = Math.SQRT1_2, uv = (p: { x: number; y: number }) => [Math.round((p.x + p.y) * r), Math.round((p.y - p.x) * r)];
    const got = (d.entities().filter(e => e instanceof CadLine) as CadLine[]).map(l => [uv(l.startPt), uv(l.endPt)].sort().join(' ')).sort();
    const want = [[[0, 0], [100, 0]], [[100, 100], [100, -100]], [[200, 100], [200, -200]], [[100, 100], [300, 100]], [[300, 100], [300, 0]], [[300, 0], [400, 0]], [[300, -100], [200, -100]]]
      .map(l => [...l].sort().join(' ')).sort();
    expect(got).toEqual(want);
  });
});
