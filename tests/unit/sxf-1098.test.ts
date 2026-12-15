// 【追加 0.1098】AP202 の P21 のラスタ (属性付加機構の作図グループ) と。測地座標系の部分図の X・Y の入れ替えは 0.4821 でやめた (sxf-4821.test.ts)
import { describe, expect, test } from 'vitest';
import { CadInsert, CadPolyline, DocumentPostProcessor, P21Reader } from '../../src/cad-engine/index';

const enc = (s: string) => { const u = new TextEncoder().encode(s); return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer; };
const p21 = (body: string) => P21Reader.parse(enc(`ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('SCADEC level2 AP202_mode'),'2;1');\nFILE_NAME('a.p21','t',(''),(''),'SCADEC_API_Ver3.30$$3.1','t','');\nFILE_SCHEMA(('ASSOCIATIVE_DRAUGHTING'));\nENDSEC;\nDATA;\n${body}\nENDSEC;\nEND-ISO-10303-21;\n`), 'a.p21');
const flat = (doc: any): any[] => { const out: any[] = []; const walk = (es: any[], d: number) => { for (const e of es) { if (e instanceof CadInsert) { const b = doc.blocks()[e.blockName()]; if (b && d < 8) walk(DocumentPostProcessor.transformInsertEntities(e, b, doc.blocks(), d), d + 1); } else out.push(e); } }; walk(doc.entities(), 0); return out; };
const NUL = "#90=PRESENTATION_STYLE_ASSIGNMENT((NULL_STYLE(.NULL.)));\n";

describe('AP202 の P21 のラスタと SAF の名前', () => {
  test('$$ATRF$$ の作図グループの折線をラスタの存在範囲にし、SAF の名前を拾う', async () => {
    const doc: any = await p21(NUL +
      "#1=CARTESIAN_POINT('',(10.,10.));\n#2=CARTESIAN_POINT('',(50.,10.));\n#3=CARTESIAN_POINT('',(50.,40.));\n#4=CARTESIAN_POINT('',(10.,40.));\n" +
      "#5=POLYLINE('',(#1,#2,#3,#4,#1));\n#6=(ANNOTATION_CURVE_OCCURRENCE()ANNOTATION_OCCURRENCE()STYLED_ITEM((#90),#5));\n" +
      "#7=CARTESIAN_POINT('',(0.,0.));\n#8=AXIS2_PLACEMENT_2D('',#7,$);\n#9=DRAUGHTING_SUBFIGURE_REPRESENTATION('$$SXF_G_$$ATRF$$1$$zu.saf',(#6,#8),#99);\n#10=SYMBOL_REPRESENTATION_MAP(#8,#9);\n" +
      "#11=SYMBOL_TARGET('',#8,1.,1.);\n#12=(ANNOTATION_SYMBOL()MAPPED_ITEM(#10,#11)REPRESENTATION_ITEM(''));\n#13=(ANNOTATION_OCCURRENCE()ANNOTATION_SUBFIGURE_OCCURRENCE()STYLED_ITEM((#90),#12));\n");
    expect(doc._sxfRasters).toEqual([{ figId: '1', name: '', file: null }]);
    expect(doc._sxfSafName).toBe('zu.saf');
    const fr = flat(doc).find((e: any) => e instanceof CadPolyline);
    expect(fr.properties().rasterIdx).toBe(0);
  });
});
