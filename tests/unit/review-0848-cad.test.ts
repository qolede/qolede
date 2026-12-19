// 0.848 のレビュー (担当 C) の直し (0.872) の試験。SFC・P21 (AP202)・DXF・JWW の読み取りを、小さく合成した入力で確かめる。
// 実物 (公開の道路台帳の SFC) で見つけた形を、同じ並びで合成している。見本がある環境では、見本でも確かめる (末尾)。
import fs from 'node:fs';
import path from 'node:path';
import { JwwBinaryReader, JwwReader as JwwRef } from './ref/jww-9851-ts'
import { describe, expect, test } from 'vitest';
import { CadHatch, CadInsert, CadLine, CadPoint, CadPolyline, CadText, DocumentPostProcessor, DxfReader, JwwReader, P21Reader, SfcReader, SxfConstants } from '../../src/cad-engine/index';

const enc = (s: string) => { const u = new TextEncoder().encode(s); return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer; };
const F = (n: number, s: string) => `/*SXF\n#${n} = ${s}\nSXF*/\n`;
const sfc = (body: string) => SfcReader.parse(enc("\uFEFFISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('SCADEC level2 feature_mode'),'2;1');\nENDSEC;\nDATA;\n" + body + "\nENDSEC;\nEND-ISO-10303-21;\n"), 'x.sfc');
const SHEET = (n: number) => F(n, "drawing_sheet_feature(\\'s\\','3','1','420','297')") + F(n + 10, "layer_feature(\\'L\\','1')");
const r3 = (v: number) => Math.round(v * 1000) / 1000;
// 配置 (入れ子も) を全部展開して並べる
const flat = (doc: any): any[] => {
  const out: any[] = [];
  const walk = (es: any[], d: number) => { for (const e of es) { if (e instanceof CadInsert) { const b = doc.blocks()[e.blockName()]; if (b && d < 8) walk(DocumentPostProcessor.transformInsertEntities(e, b, doc.blocks(), 0), d + 1); } else out.push(e); } };
  walk(doc.entities(), 0);
  return out;
};
const rgb = (e: any) => { const c = e.properties().color; return [c.r, c.g, c.b].join(','); };

describe('SFC の複合図形 (C1・C2・C11)', () => {
  test('C1: 配置の回転角は度 (90 度なら (100,0) は (0,100) へ)', async () => {
    const doc = await sfc(F(10, "line_feature('1','1','1','1','0.000000','0.000000','100.000000','0.000000')") + F(20, "sfig_org_feature(\\'A\\','1')") +
      F(30, "sfig_locate_feature('1',\\'A\\','0.000000','0.000000','90.0000000000000','1.00000000000000','1.00000000000000')") + SHEET(40));
    expect((doc.entities()[0] as CadInsert).rotation()).toBe(90);
    const l = flat(doc)[0];
    expect([r3(l.end().x), r3(l.end().y)]).toEqual([0, 100]);
  });
  test('C2: 部分図の中の作図グループの配置は、部分図に入って尺度を受ける', async () => {
    const doc = await sfc(F(10, "line_feature('1','1','1','1','0.000000','0.000000','10000.000000','0.000000')") + F(20, "sfig_org_feature(\\'G\\','3')") +
      F(30, "sfig_locate_feature('1',\\'G\\','0.000000','0.000000','0.00000000000000','1.00000000000000','1.00000000000000')") + F(40, "sfig_org_feature(\\'P\\','1')") +   // 【変更 0.1098】種別 2 は測地座標系の部分図 (X と Y を入れ替える)。数学座標系の 1 にした
      F(50, "sfig_locate_feature('1',\\'P\\','5.000000','0.000000','0.00000000000000','0.01000000000000','0.01000000000000')") + SHEET(60));
    expect(doc.entities().length).toBe(1);   // 直下は部分図の配置だけ
    expect((doc.blocks()['P'].entities()[0] as CadInsert).blockName()).toBe('G');
    const ls = flat(doc).filter(e => e instanceof CadLine);
    expect(ls.map(l => r3(l.end().x))).toEqual([105]);
  });
  test('C2: 中身の無い複合図形の配置は、直下に足さない (今までどおり)', async () => {
    const doc = await sfc(F(10, "sfig_org_feature(\\'E\\','3')") + F(20, "sfig_locate_feature('1',\\'E\\','0.000000','0.000000','0.00000000000000','1.00000000000000','1.00000000000000')") +
      F(30, "sfig_locate_feature('1',\\'無い\\','0.000000','0.000000','0.00000000000000','1.00000000000000','1.00000000000000')") + SHEET(40));
    expect(doc.entities().length).toBe(0);
  });
  test('C2: 部分図の中の引出線の文字は、部分図に入って尺度を受ける', async () => {
    const tail = "'1','1',\\'T\\','5000.000000','5000.000000','300.000000','300.000000','0.000000','0.00000000000000','0.00000000000000','1','1'";
    const doc = await sfc(F(10, "label_feature('1','1','1','1','2','(0.000000,5000.000000)','(0.000000,5000.000000)','1','100.000000'," + tail + ")") + F(20, "sfig_org_feature(\\'P\\','1')") +
      F(30, "sfig_locate_feature('1',\\'P\\','0.000000','0.000000','0.00000000000000','0.01000000000000','0.01000000000000')") + SHEET(40));
    const t = flat(doc).find(e => e instanceof CadText);
    expect([r3(t.pos.x), r3(t.pos.y), r3(t.h)]).toEqual([50, 50, 3]);
  });
  test('C11: 複合曲線の構成要素は、前の定義の後ろから全部 (極く短い折線が混ざっても塗りができ、構成要素は線として残らない)', async () => {
    // 座標が 2 億ほどの図面。3 本目は長さ 0.0002 の折線 (つなぎ目)。定義は先頭にあり、塗りは後ろの部分図の中
    const X = 200000000;
    const pl = (n: number, xs: number[], ys: number[]) => F(n, `polyline_feature('0','0','0','0','${xs.length}','(${xs.map(v => (X + v).toFixed(6)).join(',')})','(${ys.map(v => v.toFixed(6)).join(',')})')`);
    const doc = await sfc(pl(10, [0, 1000, 1000], [0, 0, 1000]) + pl(20, [1000, 0], [1000, 1000]) + pl(30, [0, 0.0002], [1000, 1000]) + pl(40, [0.0002, 0], [1000, 0]) +
      F(50, "composite_curve_org_feature('2','1','1','1')") +
      F(60, "line_feature('1','1','1','1','0.000000','0.000000','10.000000','0.000000')") + F(70, "sfig_org_feature(\\'前\\','3')") +
      F(80, "fill_area_style_colour_feature('1','2','1','0','()')") + F(90, "sfig_org_feature(\\'P\\','1')") +
      F(100, "sfig_locate_feature('1',\\'前\\','0.000000','0.000000','0.00000000000000','1.00000000000000','1.00000000000000')") +
      F(110, `sfig_locate_feature('1',\\'P\\','${(-X * 0.001).toFixed(6)}','0.000000','0.00000000000000','0.00100000000000','0.00100000000000')`) + SHEET(120));
    // 構成要素 4 本は、次の複合図形「前」に線として入らない。表示する外形は、塗りと同じ部分図 P に入る
    expect(doc.blocks()['前'].entities().map(e => e.constructor.name)).toEqual(['CadLine']);
    expect(doc.blocks()['P'].entities().map(e => e.constructor.name).sort()).toEqual(['CadHatch', 'CadPolyline']);
    const h = flat(doc).find(e => e instanceof CadHatch);
    const b = h.bounds();
    expect([r3(b.minX), r3(b.minY), r3(b.maxX), r3(b.maxY)]).toEqual([0, 0, 1, 1]);
  });
});

describe('SFC の色・線種・線幅・レイヤ (C7・C8・C9・C12・C14)', () => {
  const line = (n: number, color: number, type: number, width: number) => F(n, `line_feature('1','${color}','${type}','${width}','0.000000','0.000000','10.000000','0.000000')`);
  test('C8: ユーザ定義色は 17 から定義の順', async () => {
    const doc = await sfc(F(10, "pre_defined_colour_feature(\\'red\\')") + F(20, "user_defined_colour_feature('0','255','128')") + F(30, "user_defined_colour_feature('255','128','255')") +
      line(40, 17, 1, 1) + line(50, 18, 1, 1) + line(60, 19, 1, 1) + SHEET(70));
    expect(doc.entities().map(rgb)).toEqual(['0,255,128', '255,128,255', '0,0,0']);
  });
  test('C12: 既定義色 9〜16 の値', () => {
    expect([9, 10, 11, 12, 13, 14, 15, 16].map(i => SxfConstants.colorByIndex(i))).toEqual(['#c00080', '#c08040', '#ff8000', '#80c080', '#0080ff', '#8040ff', '#c0c0c0', '#808080']);
  });
  test('C7: 既定義線種はコードで決まる (定義の順ではない)。7 は点線、8 は一点鎖線、10 は一点短鎖線', async () => {
    // 定義は chain が先 (実物の jw_cad の書き方も順不同)
    const doc = await sfc(F(10, "pre_defined_font_feature(\\'chain\\')") + F(20, "pre_defined_font_feature(\\'continuous\\')") +
      line(30, 1, 1, 1) + line(40, 1, 2, 1) + line(50, 1, 7, 1) + line(60, 1, 8, 1) + line(70, 1, 9, 1) + line(80, 1, 10, 1) + line(90, 1, 16, 1) + SHEET(100));
    expect(doc.entities().map(e => e.properties().lineTypeName)).toEqual(['CONTINUOUS', 'DASHED', 'DOT', 'CENTER', 'PHANTOM', 'SXF_DASHED_DOTTED', '']);
    expect(doc.lineTypes()['SXF_DASHED_DOTTED']).toEqual([6, -1.5, 0.25, -1.5]);   // 【変更 0.974】共通既定義要素編 1-2 の参考値
    expect(SxfConstants.SXF_FONTS.map(f => f[0])).toEqual(['continuous', 'dashed', 'dashed spaced', 'long dashed dotted', 'long dashed double-dotted', 'long dashed triplicate-dotted', 'dotted', 'chain',
      'chain double dash', 'dashed dotted', 'double-dashed dotted', 'dashed double-dotted', 'double-dashed double-dotted', 'dashed triplicate-dotted', 'double-dashed triplicate-dotted']);
  });
  test('C7・C14: ユーザ定義線種は 17 から、ユーザ定義線幅は 11 から', async () => {
    const doc = await sfc(F(10, "user_defined_font_feature(\\'dot9\\','4','(0.124000,0.876000,0.124000,0.876000)')") + F(20, "user_defined_font_feature(\\'破線A\\','2','(1.500000,1.000000)')") +
      F(30, "width_feature('0.130000')") + F(40, "width_feature('0.500000')") + F(50, "width_feature('0.084667')") +
      line(60, 1, 17, 11) + line(70, 1, 18, 5) + line(80, 1, 19, 12) + SHEET(90));
    const ps = doc.entities().map(e => e.properties());
    expect(ps.map(p => p.lineTypeName)).toEqual(['SXF_USER_17', 'SXF_USER_18', '']);
    expect(ps.map(p => p.lineWeightMm)).toEqual([0.084667, 0.5, 0.25]);
    expect(doc.lineTypes()['SXF_USER_17']).toEqual([0.124, -0.876, 0.124, -0.876]);
    expect(doc.lineTypes()['SXF_USER_18']).toEqual([1.5, -1]);
    // 次の図面には持ち越さない
    const doc2 = await sfc(line(10, 1, 17, 11) + SHEET(20));
    expect([doc2.entities()[0].properties().lineTypeName, doc2.entities()[0].properties().lineWeightMm, doc2.lineTypes()['SXF_USER_17']]).toEqual(['', 0.25, undefined]);
  });
  test('C9: layer_feature の表示 0 は非表示のレイヤ', async () => {
    const doc = await sfc(line(10, 1, 1, 1) + F(20, "drawing_sheet_feature(\\'s\\','3','1','420','297')") + F(30, "layer_feature(\\'本体\\','1')") + F(40, "layer_feature(\\'補助線\\','0')"));
    expect([doc.layers()['本体'].visible, doc.layers()['補助線'].visible]).toEqual([true, false]);
  });
  test('C9: レイヤコードは定義の順に 1 から (2 番目のレイヤの図形は 2 番目の名前)', async () => {
    const on = (n: number, layer: number) => F(n, `line_feature('${layer}','1','1','1','0.000000','0.000000','10.000000','0.000000')`);
    const doc = await sfc(on(10, 1) + on(11, 2) + F(20, "drawing_sheet_feature(\\'s\\','3','1','420','297')") + F(30, "layer_feature(\\'本体\\','1')") + F(40, "layer_feature(\\'補助線\\','0')"));
    expect(doc.entities().map(e => e.properties().layerName)).toEqual(['本体', '補助線']);
  });
});

// AP202 の小さな図面。部分図 (1/100) に、線 2 本・文字 2 つ・塗り 1 つ。塗りの外形の複合曲線 (#200) は、部分図の一覧にもレイヤにも載せない (実物と同じ)
const AP202 = `ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('SCADEC level2 AP202_mode'),'2;1');
FILE_NAME('x.p21','2026-01-01T00:00:00',(''),(''),'SCADEC_API_Ver3.30','test','');
FILE_SCHEMA(('ASSOCIATIVE_DRAUGHTING'));
ENDSEC;
DATA;
#10=(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT(.MILLI.,.METRE.));
#20=DRAUGHTING_PRE_DEFINED_COLOUR('black');
#30=DRAUGHTING_PRE_DEFINED_COLOUR('cyan');
#40=COLOUR_RGB('$$SXF_lightgray',0.752941,0.752941,0.752941);
#50=DRAUGHTING_PRE_DEFINED_CURVE_FONT('continuous');
#60=DRAUGHTING_PRE_DEFINED_CURVE_FONT('dashed dotted');
#70=CURVE_STYLE_FONT_PATTERN(0.124000,0.876000);
#80=CURVE_STYLE_FONT_PATTERN(0.124000,0.876000);
#90=CURVE_STYLE_FONT('dot9',(#70,#80));
#100=LENGTH_MEASURE_WITH_UNIT(POSITIVE_LENGTH_MEASURE(0.180000),#10);
#110=EXTERNAL_SOURCE(IDENTIFIER('scadec'));
#120=EXTERNALLY_DEFINED_TEXT_FONT(IDENTIFIER('MS'),#110);
#130=CARTESIAN_POINT(' ',(0.000000,0.000000));
#140=CARTESIAN_POINT(' ',(1000.000000,0.000000));
#150=CARTESIAN_POINT(' ',(1000.000000,1000.000000));
#160=CARTESIAN_POINT(' ',(0.000000,1000.000000));
#170=CARTESIAN_POINT(' ',(0.000000,0.000000));
#180=POLYLINE(' ',(#130,#140,#150,#160,#170));
#190=COMPOSITE_CURVE_SEGMENT(.CONTINUOUS.,.T.,#180);
#200=COMPOSITE_CURVE(' ',(#190),.T.);
#210=CURVE_STYLE(' ',#50,#100,#40);
#220=PRESENTATION_STYLE_ASSIGNMENT((#210));
#230=(
ANNOTATION_CURVE_OCCURRENCE()
ANNOTATION_OCCURRENCE()
DRAUGHTING_ANNOTATION_OCCURRENCE()
GEOMETRIC_REPRESENTATION_ITEM()
REPRESENTATION_ITEM(' ')
STYLED_ITEM((#220),#200)
);
#300=CARTESIAN_POINT(' ',(0.000000,2000.000000));
#310=CARTESIAN_POINT(' ',(1000.000000,2000.000000));
#320=DIRECTION(' ',(1000.000000,0.000000));
#330=VECTOR(' ',#320,1.000000);
#340=LINE(' ',#300,#330);
#350=TRIMMED_CURVE(' ',#340,(#300),(#310),.T.,.CARTESIAN.);
#360=CURVE_STYLE(' ',#60,#100,#30);
#370=PRESENTATION_STYLE_ASSIGNMENT((#360));
#380=(
ANNOTATION_CURVE_OCCURRENCE()
ANNOTATION_OCCURRENCE()
DRAUGHTING_ANNOTATION_OCCURRENCE()
GEOMETRIC_REPRESENTATION_ITEM()
REPRESENTATION_ITEM(' ')
STYLED_ITEM((#370),#350)
);
#400=CARTESIAN_POINT(' ',(0.000000,3000.000000));
#410=CARTESIAN_POINT(' ',(1000.000000,3000.000000));
#420=DIRECTION(' ',(1000.000000,0.000000));
#430=VECTOR(' ',#420,1.000000);
#440=LINE(' ',#400,#430);
#450=TRIMMED_CURVE(' ',#440,(#400),(#410),.T.,.CARTESIAN.);
#460=CURVE_STYLE(' ',#90,#100,#20);
#470=PRESENTATION_STYLE_ASSIGNMENT((#460));
#480=(
ANNOTATION_CURVE_OCCURRENCE()
ANNOTATION_OCCURRENCE()
DRAUGHTING_ANNOTATION_OCCURRENCE()
GEOMETRIC_REPRESENTATION_ITEM()
REPRESENTATION_ITEM(' ')
STYLED_ITEM((#470),#450)
);
#500=PLANAR_EXTENT(' ',1000.000000,300.000000);
#510=DIRECTION(' ',(1.00000000000000,0.00000000000000));
#520=CARTESIAN_POINT(' ',(2000.000000,650.000000));
#530=AXIS2_PLACEMENT_2D(' ',#520,#510);
#540=TEXT_LITERAL_WITH_EXTENT('$$SXF_baseline left','ABC',#530,'baseline left',.RIGHT.,#120,#500);
#550=TEXT_STYLE_FOR_DEFINED_FONT(#30);
#560=(
TEXT_STYLE(' ',#550)
TEXT_STYLE_WITH_BOX_CHARACTERISTICS((BOX_HEIGHT(300.000000),BOX_WIDTH(240.000000),BOX_SLANT_ANGLE(0.00000000000000),BOX_ROTATE_ANGLE(0.00000000000000)))
TEXT_STYLE_WITH_SPACING(LENGTH_MEASURE(50.000000))
);
#570=PRESENTATION_STYLE_ASSIGNMENT((#560));
#580=(
ANNOTATION_OCCURRENCE()
ANNOTATION_TEXT_OCCURRENCE()
DRAUGHTING_ANNOTATION_OCCURRENCE()
GEOMETRIC_REPRESENTATION_ITEM()
REPRESENTATION_ITEM(' ')
STYLED_ITEM((#570),#540)
);
#600=PLANAR_EXTENT(' ',1000.000000,300.000000);
#610=DIRECTION(' ',(0.00000000000000,1.00000000000000));
#620=CARTESIAN_POINT(' ',(4000.000000,500.000000));
#630=AXIS2_PLACEMENT_2D(' ',#620,#610);
#640=TEXT_LITERAL_WITH_EXTENT('$$SXF_baseline left','DEF',#630,'baseline left',.RIGHT.,#120,#600);
#650=TEXT_STYLE_FOR_DEFINED_FONT(#20);
#660=(
TEXT_STYLE(' ',#650)
TEXT_STYLE_WITH_BOX_CHARACTERISTICS((BOX_HEIGHT(300.000000),BOX_WIDTH(240.000000),BOX_SLANT_ANGLE(0.00000000000000),BOX_ROTATE_ANGLE(0.00000000000000)))
TEXT_STYLE_WITH_SPACING(LENGTH_MEASURE(50.000000))
);
#670=PRESENTATION_STYLE_ASSIGNMENT((#660));
#680=(
ANNOTATION_OCCURRENCE()
ANNOTATION_TEXT_OCCURRENCE()
DRAUGHTING_ANNOTATION_OCCURRENCE()
GEOMETRIC_REPRESENTATION_ITEM()
REPRESENTATION_ITEM(' ')
STYLED_ITEM((#670),#640)
);
#700=CARTESIAN_POINT(' ',(500.000000,500.000000));
#710=ANNOTATION_FILL_AREA(' ',(#200));
#720=FILL_AREA_STYLE_COLOUR(' ',#40);
#730=FILL_AREA_STYLE(' ',(#720));
#740=PRESENTATION_STYLE_ASSIGNMENT((#730));
#750=(
ANNOTATION_FILL_AREA_OCCURRENCE(#700)
ANNOTATION_OCCURRENCE()
DRAUGHTING_ANNOTATION_OCCURRENCE()
GEOMETRIC_REPRESENTATION_ITEM()
REPRESENTATION_ITEM(' ')
STYLED_ITEM((#740),#710)
);
#800=DIRECTION(' ',(1.00000000000000,0.00000000000000));
#810=CARTESIAN_POINT(' ',(0.000000,0.000000));
#820=AXIS2_PLACEMENT_2D(' ',#810,#800);
#830=DRAUGHTING_SUBFIGURE_REPRESENTATION('$$SXF_FM_A',(#380,#480,#580,#680,#750),#990);
#840=SYMBOL_REPRESENTATION_MAP(#820,#830);
#850=DIRECTION(' ',(1.00000000000000,0.00000000000000));
#860=CARTESIAN_POINT(' ',(10.000000,20.000000));
#870=AXIS2_PLACEMENT_2D(' ',#860,#850);
#880=SYMBOL_TARGET(' ',#870,0.01000000000000,0.01000000000000);
#890=(
ANNOTATION_SYMBOL()
GEOMETRIC_REPRESENTATION_ITEM()
MAPPED_ITEM(#840,#880)
REPRESENTATION_ITEM(' ')
);
#900=PRESENTATION_STYLE_ASSIGNMENT((NULL_STYLE(.NULL.)));
#910=(
ANNOTATION_OCCURRENCE()
ANNOTATION_SUBFIGURE_OCCURRENCE()
ANNOTATION_SYMBOL_OCCURRENCE()
DRAUGHTING_ANNOTATION_OCCURRENCE()
GEOMETRIC_REPRESENTATION_ITEM()
REPRESENTATION_ITEM('$$SXF_FM_A')
STYLED_ITEM((#900),#890)
);
#920=DIRECTION(' ',(1.000000,0.000000));
#930=CARTESIAN_POINT(' ',(0.000000,0.000000));
#940=AXIS2_PLACEMENT_2D(' ',#930,#920);
#950=PLANAR_BOX(' ',420.000000,297.000000,#940);
#960=PRESENTATION_LAYER_ASSIGNMENT('$$SXF_dummy_layer_for_subfigure',' ',(#910));
#970=PRESENTATION_LAYER_ASSIGNMENT('MAIN',' ',(#380,#580,#680,#750));
#980=PRESENTATION_LAYER_ASSIGNMENT('AUX',' ',(#480));
#990=INVISIBILITY((#980));
ENDSEC;
END-ISO-10303-21;
`;
describe('P21 (AP202) (C4・C5・C6・C9・C13・C14)', () => {
  const read = async () => { const doc = await P21Reader.parse(enc(AP202), 'x.p21'); return { doc, es: flat(doc) }; };
  test('C13: 塗りの外形の複合曲線は、塗りと同じ部分図・同じレイヤに入る', async () => {
    const { doc, es } = await read();
    expect(doc.entities().map(e => e.constructor.name)).toEqual(['CadInsert']);   // 直下に折線が残らない
    const pl = es.find(e => e instanceof CadPolyline);
    const b = pl.bounds();
    expect([r3(b.minX), r3(b.minY), r3(b.maxX), r3(b.maxY)]).toEqual([10, 20, 20, 30]);
    expect(pl.properties().layerName).toBe('MAIN');
  });
  test('C5: 塗りの色は FILL_AREA_STYLE_COLOUR の色', async () => {
    const { es } = await read();
    expect(rgb(es.find(e => e instanceof CadHatch))).toBe('192,192,192');
  });
  test('C6: 文字の色は TEXT_STYLE → TEXT_STYLE_FOR_DEFINED_FONT の色', async () => {
    const { es } = await read();
    expect(es.filter(e => e instanceof CadText).map(t => t.text() + ' ' + rgb(t))).toEqual(['ABC 0,255,255', 'DEF 0,0,0']);
  });
  test('C4: 横書きの文字の点は左の辺の中点。左・下の点に直して持つ (回した文字はその向きに)', async () => {
    const { es } = await read();
    const ts = es.filter(e => e instanceof CadText);
    // ABC: (2000, 650) 高さ 300 → 左下は (2000, 500) → 1/100 で (30, 25)。DEF は 90 度: (4000, 500) → 左下は (4150, 500) → (51.5, 25)
    expect(ts.map(t => [r3(t.pos.x), r3(t.pos.y), t.ha, t.va, r3(t.h), r3(t.rot)])).toEqual([[30, 25, 0, 1, 3, 0], [51.5, 25, 0, 1, 3, 90]]);
    expect(ts.map(t => [r3(t.effectivePosition().x), r3(t.effectivePosition().y)])).toEqual([[30, 25], [51.5, 25]]);
  });
  test('C14: 線種は SXF の名前の表で引く。ユーザ定義線種 (CURVE_STYLE_FONT) も読む', async () => {
    const { doc, es } = await read();
    expect(es.filter(e => e instanceof CadLine).map(l => l.properties().lineTypeName)).toEqual(['SXF_DASHED_DOTTED', 'SXF_USER_17']);
    expect(doc.lineTypes()['SXF_USER_17']).toEqual([0.124, -0.876, 0.124, -0.876]);
    expect(['chain', 'chain double dash', 'dashed', 'dotted', 'Dashed Dotted', '?'].map(n => SxfConstants.lineTypeBySxfName(n))).toEqual(['CENTER', 'PHANTOM', 'DASHED', 'DOT', 'SXF_DASHED_DOTTED', 'CONTINUOUS']);
  });
  test('C9: INVISIBILITY に並ぶレイヤは非表示', async () => {
    const { doc } = await read();
    expect([doc.layers()['MAIN'].visible, doc.layers()['AUX'].visible]).toEqual([true, false]);
  });
});

describe('寸法の文字の重複除去 (C3)', () => {
  const T = (s: string, x: number, y: number) => `0\nTEXT\n8\n0\n10\n${x}\n20\n${y}\n40\n2.5\n1\n${s}\n`;
  test('図面の直下の、近くにある同じ文字・近い数は消さない', async () => {
    const dxf = '0\nSECTION\n2\nENTITIES\n' + T('12.345', 0, 0) + T('12.401', 5, 0) + T('12.345', 10, 0) + T('D13', 0, 20) + T('D13', 0, 25) + T('〃', 0, 40) + T('〃', 0, 44) + '0\nENDSEC\n0\nEOF\n';
    const doc = await DxfReader.parse(enc(dxf), 'x.dxf');
    expect(doc.entities().filter(e => e instanceof CadText).map(e => (e as CadText).text())).toEqual(['12.345', '12.401', '12.345', 'D13', 'D13', '〃', '〃']);
  });
  test('どこからも参照されない寸法ブロックを展開して足した文字は、今までどおり、近くの同じ文字・近い数なら消す', async () => {
    const blk = (name: string, body: string) => `0\nBLOCK\n8\n0\n2\n${name}\n70\n1\n10\n0\n20\n0\n${body}0\nENDBLK\n8\n0\n`;
    const dxf = '0\nSECTION\n2\nBLOCKS\n' + blk('*D1', T('100', 1, 0)) + blk('*D2', T('100.5', 0, 1)) + blk('*D3', T('250', 100, 100)) + '0\nENDSEC\n' +
      '0\nSECTION\n2\nENTITIES\n' + T('100', 0, 0) + T('100', 3, 0) + '0\nENDSEC\n0\nEOF\n';
    const doc = await DxfReader.parse(enc(dxf), 'x.dxf');
    // 直下の 2 つは残り、*D1 の「100」と *D2 の「100.5」(1% 未満) は消え、離れた *D3 の「250」は残る
    expect(doc.entities().filter(e => e instanceof CadText).map(e => (e as CadText).text())).toEqual(['100', '100', '250']);
  });
  test('deduplicateDimensionTexts: 足した所より前の文字は消さない', () => {
    const P = (x: number) => new CadText({ x, y: 0 } as any, 2.5, 'A', 0, 1, '', 0, 0, null, undefined as any);
    const es = [P(0), P(1), P(2)];
    DocumentPostProcessor.deduplicateDimensionTexts(es, 3);
    expect(es.length).toBe(3);
    DocumentPostProcessor.deduplicateDimensionTexts(es, 2);
    expect(es.length).toBe(2);
  });
});

describe('JWW の点 (C10)', () => {
  // 点データ 1 つ (版 6.00): 曲線属性 DWORD、線種 BYTE、線色 WORD、線色幅 WORD、レイヤ WORD、レイヤグループ WORD、属性 WORD、X・Y、仮点の印 DWORD
  const ten = (style: number, kariten: number) => {
    const dv = new DataView(new ArrayBuffer(15 + 16 + 4 + 20));
    dv.setUint8(4, style); dv.setUint16(5, 2, true);
    dv.setFloat64(15, 12.5, true); dv.setFloat64(23, -3, true); dv.setInt32(31, kariten, true);
    return new JwwBinaryReader(dv.buffer);
  };
  test('仮点でない点 (実点) は描く。仮点は描かない', () => {
    const real = (JwwRef as any).parseCDataTen(ten(1, 0), 600);
    expect(real instanceof CadPoint && [real.position().x, real.position().y]).toEqual([12.5, -3]);
    expect((JwwRef as any).parseCDataTen(ten(1, 1), 600)).toBe(null);
  });
  test('読む長さは今までと同じ (印つきの点は 20 バイト多い)', () => {
    const a = ten(1, 0); (JwwRef as any).parseCDataTen(a, 600); expect(a.position()).toBe(35);
    const b = ten(100, 0); expect((JwwRef as any).parseCDataTen(b, 600) instanceof CadPoint).toBe(true); expect(b.position()).toBe(55);
  });
});

// 見本 (同じ図面の SFC・P21・JWW・DXF) での突き合わせ。見本が無ければ飛ばす
const DIR = process.env.QD_CAD_SAMPLES || path.resolve(__dirname, '../../../電子成果品CADsample');
const have = (f: string) => fs.existsSync(path.join(DIR, f));
const load = async (f: string) => {
  const u8 = fs.readFileSync(path.join(DIR, f));
  const R: any = { sfc: SfcReader, p21: P21Reader, jww: JwwReader, dxf: DxfReader }[f.split('.').pop()!];
  const doc = await R.parse(u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength), f);
  const es = flat(doc);
  for (const pl of doc.paperLayouts() || []) for (const e of pl.entitiesArr || []) es.push(e);   // JWW は図形が用紙に入っている
  return { doc, es };
};
const tally = (es: any[], key: (e: any) => string | null) => { const t: Record<string, number> = {}; for (const e of es) { const k = key(e); if (k !== null) t[k] = (t[k] || 0) + 1; } return Object.fromEntries(Object.entries(t).sort()); };
describe('見本での突き合わせ', () => {
  test.skipIf(!have('〇〇〇〇〇〇〇〇〇.sfc') || !have('〇〇〇〇〇〇〇〇〇.p21'))('〇〇〇〇〇〇〇〇〇: SFC と P21 で、色・線種・線幅・文字の位置・範囲が同じ', async () => {
    const a = await load('〇〇〇〇〇〇〇〇〇.sfc'), b = await load('〇〇〇〇〇〇〇〇〇.p21');
    const style = (e: any) => e instanceof CadPoint || (e instanceof CadPolyline && e.closed()) || e instanceof CadText ? null : e.constructor.name + ' ' + rgb(e) + ' ' + e.properties().lineTypeName + ' ' + e.properties().lineWeightMm;
    expect(tally(b.es.filter(e => !(e instanceof CadHatch)), style)).toEqual(tally(a.es.filter(e => !(e instanceof CadHatch)), style));
    expect(tally(a.es, e => e instanceof CadHatch ? rgb(e) : null)).toEqual({ '192,192,192': 79 });
    expect(tally(b.es, e => e instanceof CadHatch ? rgb(e) : null)).toEqual({ '192,192,192': 79 });
    const text = (e: any) => e instanceof CadText ? `${e.text()} ${r3(e.pos.x)},${r3(e.pos.y)} ${e.ha}${e.va} ${rgb(e)}` : null;
    expect(tally(b.es, text)).toEqual(tally(a.es, text));
    // 塗りの外形が部分図の外に残らない (全部の図形が用紙の中)
    for (const d of [a, b]) for (const e of d.es) { const bb = e.bounds(); expect(bb.maxX < 420 && bb.maxY < 297 && bb.minX > 0 && bb.minY > 0).toBe(true); }
    // 非表示の「補助線」レイヤ。15 本の線はユーザ定義線種
    expect([a.doc.layers()['補助線'].visible, b.doc.layers()['補助線'].visible]).toEqual([false, false]);
    expect(a.es.filter(e => e.properties().layerName === '補助線').length).toBe(15);
    expect(tally(a.es, e => e.properties().layerName === '補助線' ? e.properties().lineTypeName : null)).toEqual({ SXF_USER_17: 15 });
  });
  test.skipIf(!have('Test5.sfc') || !have('Test5.p21') || !have('Test5.dxf'))('Test5: 文字は SFC・P21・DXF とも 43 個。P21 の文字の色と位置は SFC と同じ', async () => {
    const a = await load('Test5.sfc'), b = await load('Test5.p21'), c = await load('Test5.dxf');
    const n = (d: any) => d.es.filter((e: any) => e instanceof CadText).length;
    expect([n(a), n(b), n(c)]).toEqual([43, 43, 43]);
    const text = (e: any) => e instanceof CadText ? `${e.text()} ${r3(e.pos.x)},${r3(e.pos.y)} ${e.ha}${e.va} ${rgb(e)}` : null;
    expect(tally(b.es, text)).toEqual(tally(a.es, text));
  });
  test.skipIf(!have('mensekihyo.sfc') || !have('mensekihyo.jww'))('mensekihyo: JWW の文字は SFC と同じ 48 個。SFC のユーザ定義色の塗り', async () => {
    const a = await load('mensekihyo.sfc'), b = await load('mensekihyo.jww');
    const texts = (d: any) => d.es.filter((e: any) => e instanceof CadText).map((e: any) => e.text()).sort();
    expect(texts(b).length).toBe(48);
    expect(texts(b)).toEqual(texts(a));
    expect(tally(a.es, e => e instanceof CadHatch ? rgb(e) : null)).toEqual({ '0,255,128': 2, '0,255,255': 6, '128,128,128': 2, '255,128,255': 4 });
  });
  test.skipIf(!have('〇〇〇〇〇〇〇〇〇.jww') || !have('〇〇〇〇〇〇〇〇〇.sfc'))('〇〇〇〇〇〇〇〇〇: JWW の実点 10 個は、SFC の点と同じ位置', async () => {
    const a = await load('〇〇〇〇〇〇〇〇〇.sfc'), b = await load('〇〇〇〇〇〇〇〇〇.jww');
    const pts = (d: any, dx: number, dy: number) => d.es.filter((e: any) => e instanceof CadPoint).map((e: any) => r3(e.position().x + dx) + ',' + r3(e.position().y + dy)).sort();
    expect(pts(b, 210, 148.5).length).toBe(10);
    expect(pts(b, 210, 148.5)).toEqual(pts(a, 0, 0));
  });
});
