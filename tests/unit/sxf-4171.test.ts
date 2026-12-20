// 0.4171 SXF の読めていなかった要素の試験。
// E1 P21 のスプライン (BEZIER_CURVE・B_SPLINE_CURVE)、E2 P21 のクロソイド、E3 P21 の既定義シンボル (EXTERNALLY_DEFINED_SYMBOL)、
// E4 P21 のパターンのハッチング (FILL_AREA_STYLE_TILES)、E5 SFC の別の名前、E6 SFC の文字の引数を省いた寸法・引出線
import { describe, expect, test } from 'vitest';
import { CadLine, CadPoint, CadPolyline, CadSpline, CadText, P21Reader, SfcReader, SxfFeatureParser } from '../../src/cad-engine/index';

const enc = (s: string) => { const u = new TextEncoder().encode(s); return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer; };
const HEAD = (kind: string) => `ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('SCADEC level2 ${kind}'),'2;1');\nFILE_NAME('a','2026-12-13T0:0:0',(''),(''),'SCADEC_API_Ver3.30$$3.1','t','');\nFILE_SCHEMA(('ASSOCIATIVE_DRAUGHTING'));\nENDSEC;\nDATA;\n`;
const TAIL = '\nENDSEC;\nEND-ISO-10303-21;\n';
const OCC = (id: number, style: number, item: number, extra = 'ANNOTATION_CURVE_OCCURRENCE()') =>
  `#${id}=(${extra} ANNOTATION_OCCURRENCE() DRAUGHTING_ANNOTATION_OCCURRENCE() GEOMETRIC_REPRESENTATION_ITEM() REPRESENTATION_ITEM(' ') STYLED_ITEM((#${style}),#${item}));\n`;
// 色・線種・太さと曲線の様式 (#31)
const STYLE = `#5=(LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.));\n#10=DRAUGHTING_PRE_DEFINED_COLOUR('red');\n#11=DRAUGHTING_PRE_DEFINED_COLOUR('blue');\n`
  + `#20=DRAUGHTING_PRE_DEFINED_CURVE_FONT('continuous');\n#21=LENGTH_MEASURE_WITH_UNIT(POSITIVE_LENGTH_MEASURE(0.250000),#5);\n#30=CURVE_STYLE(' ',#20,#21,#10);\n#31=PRESENTATION_STYLE_ASSIGNMENT((#30));\n`
  + `#40=CARTESIAN_POINT(' ',(0.0,0.0));\n#42=DIRECTION(' ',(1.0,0.0));\n`;
const p21 = async (body: string): Promise<any[]> => (await P21Reader.parse(enc(HEAD('AP202_mode') + STYLE + body + TAIL), 'a.p21')).entities();
const F = (n: number, s: string) => `/*SXF\n#${n} = ${s}\nSXF*/\n`;
const sfc = async (body: string): Promise<any[]> => (await SfcReader.parse(enc(HEAD('feature_mode') + F(1, "layer_feature(\\'L\\','1')") + F(2, "drawing_sheet_feature(\\'s\\','3','1','420','297')") + body + TAIL), 'a.sfc')).entities();
const ends = (e: any) => { const v = e.vertices().map((q: any) => q.point); return [v[0], v[v.length - 1]]; };

describe('E1 P21 のスプライン', () => {
  test('BEZIER_CURVE は SFC の spline_feature と同じ 3 次ベジェ (ノットつき)', async () => {
    const body = `#100=CARTESIAN_POINT(' ',(0.0,0.0));\n#101=CARTESIAN_POINT(' ',(10.0,20.0));\n#102=CARTESIAN_POINT(' ',(20.0,-10.0));\n#103=CARTESIAN_POINT(' ',(30.0,10.0));\n`
      + `#104=BEZIER_CURVE(' ',3,(#100,#101,#102,#103),.UNSPECIFIED.,.F.,.U.);\n` + OCC(105, 31, 104)
      + `#106=B_SPLINE_CURVE(' ',3,(#100,#101,#102,#103),.UNSPECIFIED.,.F.,.U.);\n` + OCC(107, 31, 106);
    const sp = (await p21(body)).filter(e => e instanceof CadSpline);
    expect(sp.length).toBe(2);
    expect(sp[0].knots()).toEqual([0, 0, 0, 0, 1, 1, 1, 1]);
    expect(sp[0].controlPoints().map((p: any) => [p.x, p.y])).toEqual([[0, 0], [10, 20], [20, -10], [30, 10]]);
  });
  test('複合曲線の中のスプラインは折れ線の点にする', () => {
    const pts = SxfFeatureParser.bezierPoints([{ x: 0, y: 0 }, { x: 0, y: 10 }, { x: 10, y: 10 }, { x: 10, y: 0 }] as any);
    expect(pts.length).toBe(17);
    expect(pts[8].x).toBeCloseTo(5); expect(pts[8].y).toBeCloseTo(7.5);
  });
});

describe('E2 P21 のクロソイド', () => {
  // SFC: clothoid_feature(レイヤ,色,線種,線幅, 基点 X,Y, パラメータ, 向き, 角度, 始め, 終わり)
  const sfcClo = (dir: string) => sfc(F(10, `clothoid_feature('1','1','1','1','345.000000','195.000000','30.000000','${dir}','10.000000','0.000000','45.000000')`));
  const p21Clo = (name: string, trimName: string, sense: string) => p21(`#100=CARTESIAN_POINT(' ',(345.0,195.0));\n#101=DIRECTION(' ',(0.98480775301221,0.17364817766693));\n#102=AXIS2_PLACEMENT_2D(' ',#100,#101);\n`
    + `#103=CLOTHOID('${name}',#102,30.000000);\n#104=TRIMMED_CURVE('${trimName}',#103,(PARAMETER_VALUE(0.000000)),(PARAMETER_VALUE(45.000000)),${sense},.PARAMETER.);\n` + OCC(105, 31, 104));
  test('名前の向き・曲線長で SFC と同じ形', async () => {
    for (const [dir, sense] of [['0', '.T.'], ['1', '.F.']]) {
      const a = (await sfcClo(dir)).find(e => e instanceof CadPolyline), b = (await p21Clo(dir, '0.000000,45.000000', sense)).find(e => e instanceof CadPolyline);
      expect(b).toBeTruthy();
      const [a0, a1] = ends(a), [b0, b1] = ends(b);
      expect(b0.x).toBeCloseTo(a0.x, 6); expect(b0.y).toBeCloseTo(a0.y, 6);
      expect(b1.x).toBeCloseTo(a1.x, 6); expect(b1.y).toBeCloseTo(a1.y, 6);
    }
  });
  test('名前に向きが無ければ sense_agreement (.F. は時計廻り)、曲線長は PARAMETER_VALUE', async () => {
    const a = (await sfcClo('1')).find(e => e instanceof CadPolyline), b = (await p21Clo(' ', ' ', '.F.')).find(e => e instanceof CadPolyline);
    expect(ends(b)[1].y).toBeCloseTo(ends(a)[1].y, 6);
  });
});

describe('E3 P21 の既定義シンボル', () => {
  test('EXTERNALLY_DEFINED_SYMBOL は点マーカでなく名前の文字', async () => {
    const body = `#100=CARTESIAN_POINT(' ',(1.3,1.4));\n#101=AXIS2_PLACEMENT_2D(' ',#100,#42);\n#102=SYMBOL_TARGET(' ',#101,1.0,1.0);\n`
      + `#103=EXTERNAL_SOURCE(IDENTIFIER('SCADEC'));\n#104=EXTERNALLY_DEFINED_SYMBOL(IDENTIFIER('40201050100000&&a0010010'),#103);\n#105=DEFINED_SYMBOL(' ',#104,#102);\n`
      + `#106=SYMBOL_COLOUR(#11);\n#107=SYMBOL_STYLE(' ',#106);\n#108=PRESENTATION_STYLE_ASSIGNMENT((#107));\n` + OCC(109, 108, 105, 'ANNOTATION_SYMBOL_OCCURRENCE()');
    const es = await p21(body);
    expect(es.filter(e => e instanceof CadPoint).length).toBe(0);
    const t = es.find(e => e instanceof CadText);
    expect(t.txt).toBe('40201050100000&&a0010010');
    expect(t.position().x).toBeCloseTo(1.3);
  });
});

describe('E4 P21 のパターンのハッチング', () => {
  // 外形 0〜1000 の正方形に、馬踏み (sxf_hatch_style_7_symbol) をベクトル (200, 0°)・(200, 90°) で並べる
  const body = (sym: string) => `#100=CARTESIAN_POINT(' ',(1000.0,0.0));\n#101=CARTESIAN_POINT(' ',(1000.0,1000.0));\n#102=CARTESIAN_POINT(' ',(0.0,1000.0));\n`
    + `#103=POLYLINE(' ',(#40,#100,#101,#102,#40));\n#104=COMPOSITE_CURVE_SEGMENT(.CONTINUOUS.,.T.,#103);\n#105=COMPOSITE_CURVE(' ',(#104),.F.);\n#106=ANNOTATION_FILL_AREA(' ',(#105));\n`
    + `#110=DIRECTION(' ',(0.0,1.0));\n#111=VECTOR(' ',#42,200.0);\n#112=VECTOR(' ',#110,200.0);\n#113=(ONE_DIRECTION_REPEAT_FACTOR(#111) TWO_DIRECTION_REPEAT_FACTOR(#112) GEOMETRIC_REPRESENTATION_ITEM() REPRESENTATION_ITEM(' '));\n`
    + `#120=AXIS2_PLACEMENT_2D(' ',#40,#42);\n#121=SYMBOL_TARGET(' ',#120,1.0,1.0);\n#122=EXTERNAL_SOURCE(IDENTIFIER('SCADEC'));\n#123=EXTERNALLY_DEFINED_SYMBOL(IDENTIFIER('${sym}'),#122);\n`
    + `#124=DEFINED_SYMBOL(' ',#123,#121);\n#125=SYMBOL_COLOUR(#11);\n#126=SYMBOL_STYLE(' ',#125);\n#127=PRESENTATION_STYLE_ASSIGNMENT((#126));\n` + OCC(128, 127, 124, 'ANNOTATION_SYMBOL_OCCURRENCE()')
    + `#129=FILL_AREA_STYLE_TILE_SYMBOL_WITH_STYLE(' ',#128);\n#130=FILL_AREA_STYLE_TILES(' ',#113,(#129),1.0);\n#131=FILL_AREA_STYLE(' ',(#130));\n#132=PRESENTATION_STYLE_ASSIGNMENT((#131));\n`
    + OCC(133, 132, 106, 'ANNOTATION_FILL_AREA_OCCURRENCE(#40)');
  test('既定義のパターンは SFC と同じ模様の線 (記号の色)、記号そのものは置かない', async () => {
    const es = await p21(body('sxf_hatch_style_7_symbol'));
    const ls = es.filter(e => e instanceof CadLine);
    expect(ls.length).toBeGreaterThan(20);
    expect(es.filter(e => e instanceof CadText).length).toBe(0);
    expect(JSON.stringify(ls[0].properties().color)).toContain('255');   // 青 (#11)
    expect(ls.every((l: any) => l.start().x >= -1e-6 && l.end().x <= 1000 + 1e-6)).toBe(true);
  });
  test('知らないシンボルは今までどおり外形だけ', async () => {
    const es = await p21(body('unknown_symbol'));
    expect(es.filter(e => e instanceof CadLine).length).toBe(0);
    expect(es.filter(e => e instanceof CadPolyline && e.closed()).length).toBe(1);
  });
});

describe('E5 SFC の別の名前', () => {
  test('symbol_externally_defined_feature・composite_curve_feature・fill_area_style_tiles_hatching_feature を読む', async () => {
    const es = await sfc(F(10, "symbol_externally_defined_feature('1','1','2',\\'abc\\','1.300000','1.400000','0.0','1.0')")
      + F(20, "polyline_feature('1','1','1','1','5','(0,1000,1000,0,0)','(0,0,1000,1000,0)')") + F(21, "composite_curve_feature('1','1','1','0')")
      + F(30, "fill_area_style_tiles_hatching_feature('1',\\'sxf_hatch_style_7_symbol\\','2','0','0','200','0','200','90','1','1','0','1','0','()')"));
    expect(es.some(e => e instanceof CadText && e.txt === 'abc')).toBe(true);
    expect(es.filter(e => e instanceof CadLine).length).toBeGreaterThan(20);
  });
});

describe('E6 SFC の文字の引数を省いた寸法・引出線', () => {
  // 【変更 0.9692】引数の数は部品が読む (SxfArgs)。【変更 0.10971】表記要素の組み立ても部品 (rust/kernels/src/sxf_feat.rs) なので、図面にして確かめる
  const ann = async (n: string, s: string) => (await SfcReader.parse(enc(HEAD('feature_mode') + '/*SXF\n#1 = ' + n + '(' + s + ')\nSXF*/\n' + TAIL), 'a.sfc')).entities() as any[];
  test('直径寸法・引出線で矢印の数を文字にしない', async () => {
    const d = await ann('diameter_dim_feature', "'2','6','1','1','270','120','290','120','11','1','270','120','1.0','2','2','290','120','1.0','0'");
    const l = await ann('label_feature', "'2','2','1','1','2','(50,60)','(90,100)','0','1.0','0'");
    expect([...d, ...l].filter(e => e instanceof CadText).length).toBe(0);
  });
  test('ふつうの並びの寸法値は今までどおり', async () => {
    const d = await ann('diameter_dim_feature', "'4','8','1','1','370','22','385','37','6','1','370','22','1.0','6','1','385','37','1.0','1','1',\\'20\\','374','32','3','3','0','45','0','1','1'");
    expect(d.filter(e => e instanceof CadText).map((t: any) => t.txt)).toEqual(['20']);
  });
});
