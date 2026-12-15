// 0.4821 測地座標系の部分図 (SFC の sfig_org_feature の種別 2、P21 の $$SXF_FG_) の X と Y を入れ替えない。
// SXF_LIB330 も ezsxf も入れ替えない。実物 (A-NOTE の SFC) は種別 2 の部分図を数学座標系と同じ並びで書いており、
// 0.1098〜0.4801 は入れ替えたために図が用紙の外へ出て、枠だけ・文字だけが残った
import { describe, expect, test } from 'vitest';
import { CadInsert, DocumentPostProcessor, P21Reader, SfcReader } from '../../src/cad-engine/index';

const enc = (s: string) => { const u = new TextEncoder().encode(s); return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer; };
const HEAD = (kind: string) => `ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('SCADEC level2 ${kind}'),'2;1');\nFILE_NAME('a','2026-12-15T0:0:0',(''),(''),'SCADEC_API_Ver3.01','t','');\nFILE_SCHEMA(('ASSOCIATIVE_DRAUGHTING'));\nENDSEC;\nDATA;\n`;
const TAIL = '\nENDSEC;\nEND-ISO-10303-21;\n';
const F = (n: number, s: string) => `/*SXF\n#${n} = ${s}\nSXF*/\n`;
const flat = (doc: any): any[] => { const out: any[] = []; const walk = (es: any[], d: number) => { for (const e of es) { if (e instanceof CadInsert) { const b = doc.blocks()[e.blockName()]; if (b && d < 8) walk(DocumentPostProcessor.transformInsertEntities(e, b, doc.blocks(), d), d + 1); } else out.push(e); } }; walk(doc.entities(), 0); return out; };
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const box = (es: any[]) => { const b = es.map(e => e.bounds()); return [Math.min(...b.map(q => q.minX)), Math.min(...b.map(q => q.minY)), Math.max(...b.map(q => q.maxX)), Math.max(...b.map(q => q.maxY))].map(r3); };

describe('測地座標系の部分図は数学座標系と同じに置く', () => {
  test('SFC: A-NOTE の形 (種別 2 の部分図の中に作図グループを置き、部分図を 1/50 で用紙に置く)', async () => {
    const body = F(1, "layer_feature(\\'L\\','1')")
      + F(10, "line_feature('1','1','1','1','23406.0','34084.6','27406.0','34084.6')")
      + F(20, "sfig_org_feature(\\'PARTS-1\\','3')")
      + F(30, "line_feature('1','1','1','1','20000.0','20000.0','20000.0','25000.0')")
      + F(40, "sfig_locate_feature('1',\\'PARTS-1\\','0.000000','0.000000','0.0','1.0','1.0')")
      + F(50, "sfig_org_feature(\\'DWG\\','2')")
      + F(60, "sfig_locate_feature('1',\\'DWG\\','-70.0','-187.0','0.0','0.02','0.02')")
      + F(70, "drawing_sheet_feature(\\'s\\','1','1','841','594')");
    const doc: any = await SfcReader.parse(enc(HEAD('feature_mode') + body + TAIL), 'a.sfc');
    const es = flat(doc);
    expect(es.length).toBe(2);
    const h = es.find(e => r3(e.bounds().minY) === r3(e.bounds().maxY)), v = es.find(e => e !== h);
    expect(box([h])).toEqual([398.12, 494.692, 478.12, 494.692]);   // 横の線は横のまま、用紙の中
    expect(box([v])).toEqual([330, 213, 330, 313]);                 // 縦の線は縦のまま
  });
  test('P21: $$SXF_FG_ の部分図も入れ替えない (X が右)', async () => {
    const NUL = "#90=PRESENTATION_STYLE_ASSIGNMENT((NULL_STYLE(.NULL.)));\n";
    const doc: any = await P21Reader.parse(enc(HEAD('AP202_mode') + NUL +
      "#1=CARTESIAN_POINT('',(0.,0.));\n#2=CARTESIAN_POINT('',(1000.,0.));\n#3=POLYLINE('',(#1,#2));\n#4=(ANNOTATION_CURVE_OCCURRENCE()ANNOTATION_OCCURRENCE()STYLED_ITEM((#90),#3));\n" +
      "#5=AXIS2_PLACEMENT_2D('',#1,$);\n#6=DRAUGHTING_SUBFIGURE_REPRESENTATION('$$SXF_FG_f',(#4,#5),#99);\n#7=SYMBOL_REPRESENTATION_MAP(#5,#6);\n" +
      "#18=CARTESIAN_POINT('',(100.,100.));\n#19=AXIS2_PLACEMENT_2D('',#18,$);\n#20=SYMBOL_TARGET('',#19,0.01,0.01);\n#21=(ANNOTATION_SYMBOL()MAPPED_ITEM(#7,#20)REPRESENTATION_ITEM(''));\n#22=(ANNOTATION_OCCURRENCE()ANNOTATION_SUBFIGURE_OCCURRENCE()STYLED_ITEM((#90),#21));\n" + TAIL), 'a.p21');
    expect(box(flat(doc))).toEqual([100, 100, 110, 100]);
  });
});
