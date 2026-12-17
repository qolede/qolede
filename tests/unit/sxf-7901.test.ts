// @vitest-environment happy-dom
// 0.7901 SXF の測地座標系の部分図 (SFC の種別 2・P21 の $$SXF_FG_) を地図に重ねる。
// 部分図の中は平面直角座標 (mm、X 東・Y 北)。系は管理ファイルの境界座標の枠から 1 つに決まるときだけ決める。
import { describe, expect, test } from 'vitest';
import { P21Reader, SfcReader } from '../../src/cad-engine/index';
import { SxfGeo } from '../../src/app/formats/geo/cad-geo';
import { PlaneCoords } from '../../src/app/formats/geo/plane-coords';

const enc = (s: string) => { const u = new TextEncoder().encode(s); return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer; };
const HEAD = (kind: string) => `ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('SCADEC level2 ${kind}'),'2;1');\nFILE_NAME('a','2026-12-17T0:0:0',(''),(''),'SCADEC_API_Ver3.01','t','');\nFILE_SCHEMA(('ASSOCIATIVE_DRAUGHTING'));\nENDSEC;\nDATA;\n`;
const TAIL = '\nENDSEC;\nEND-ISO-10303-21;\n';
const F = (n: number, s: string) => `/*SXF\n#${n} = ${s}\nSXF*/\n`;
// 第 II 系の小倉の辺り (公開の道路台帳の SFC と同じ桁)。X 東 −2,584,462 mm・Y 北 106,066,869 mm
const X = -2584462, Y = 106066869;

describe('測地座標系の部分図を地図に重ねる', () => {
  test('SFC: 種別 2 の部分図の名前を _sxfGeo に持つ (種別 1 は持たない)', async () => {
    const body = F(1, "layer_feature(\\'L\\','1')")
      + F(10, `line_feature('1','1','1','1','${X}','${Y}','${X + 50000}','${Y + 20000}')`)
      + F(20, "sfig_org_feature(\\'GEO\\','2')")
      + F(30, "line_feature('1','1','1','1','0','0','10','10')")
      + F(40, "sfig_org_feature(\\'MATH\\','1')")
      + F(50, "sfig_locate_feature('1',\\'GEO\\','100','100','0.0','0.002','0.002')")
      + F(60, "sfig_locate_feature('1',\\'MATH\\','0','0','0.0','1','1')")
      + F(70, "drawing_sheet_feature(\\'s\\','1','1','841','594')");
    const doc: any = await SfcReader.parse(enc(HEAD('feature_mode') + body + TAIL), 'a.sfc');
    expect(doc._sxfGeo?.blocks.length).toBe(1);
    const v = SxfGeo.view(doc)!;
    expect(v.entities().length).toBe(1);
    const mid = SxfGeo.middle(v)!;
    expect(Math.abs(mid[0] - X) <= 50000 && Math.abs(mid[1] - Y) <= 20000).toBe(true);
  });
  test('P21: $$SXF_FG_ の部分図を _sxfGeo に持つ', async () => {
    const NUL = "#90=PRESENTATION_STYLE_ASSIGNMENT((NULL_STYLE(.NULL.)));\n";
    const doc: any = await P21Reader.parse(enc(HEAD('AP202_mode') + NUL +
      `#1=CARTESIAN_POINT('',(${X}.,${Y}.));\n#2=CARTESIAN_POINT('',(${X + 1000}.,${Y}.));\n#3=POLYLINE('',(#1,#2));\n#4=(ANNOTATION_CURVE_OCCURRENCE()ANNOTATION_OCCURRENCE()STYLED_ITEM((#90),#3));\n` +
      "#8=CARTESIAN_POINT('',(0.,0.));\n#5=AXIS2_PLACEMENT_2D('',#8,$);\n#6=DRAUGHTING_SUBFIGURE_REPRESENTATION('$$SXF_FG_f',(#4,#5),#99);\n#7=SYMBOL_REPRESENTATION_MAP(#5,#6);\n" +
      "#18=CARTESIAN_POINT('',(100.,100.));\n#19=AXIS2_PLACEMENT_2D('',#18,$);\n#20=SYMBOL_TARGET('',#19,0.001,0.001);\n#21=(ANNOTATION_SYMBOL()MAPPED_ITEM(#7,#20)REPRESENTATION_ITEM(''));\n#22=(ANNOTATION_OCCURRENCE()ANNOTATION_SUBFIGURE_OCCURRENCE()STYLED_ITEM((#90),#21));\n" + TAIL), 'a.p21');
    expect(doc._sxfGeo?.blocks.length).toBe(1);
    expect(SxfGeo.view(doc)).not.toBeNull();
  });
  test('部分図の無い SFC は _sxfGeo を持たない', async () => {
    const doc: any = await SfcReader.parse(enc(HEAD('feature_mode') + F(1, "layer_feature(\\'L\\','1')") + F(10, "line_feature('1','1','1','1','0','0','10','10')") + TAIL), 'a.sfc');
    expect(doc._sxfGeo).toBeUndefined();
  });
  test('座標は X 東・Y 北として第 II 系で小倉の辺り。境界座標の枠から系が 1 つに決まる', () => {
    const p = SxfGeo.conv(2)(X, Y)!;
    expect(p[0]).toBeGreaterThan(33.8); expect(p[0]).toBeLessThan(34.0);     // 緯度
    expect(p[1]).toBeGreaterThan(130.8); expect(p[1]).toBeLessThan(131.0);   // 経度
    const box = { west: p[1] - 0.02, east: p[1] + 0.02, south: p[0] - 0.02, north: p[0] + 0.02, label: '' };
    expect(SxfGeo.zoneFromBoxes([X, Y], [box])).toBe(2);
    expect(SxfGeo.zoneFromBoxes([X, Y], [])).toBeNull();
    // 往復
    const back = PlaneCoords.fromLatLon(2, p[0], p[1]);
    expect(Math.abs(back[0] * 1000 - Y) < 1 && Math.abs(back[1] * 1000 - X) < 1).toBe(true);
  });
});
