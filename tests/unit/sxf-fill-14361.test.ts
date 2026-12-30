// @vitest-environment happy-dom
// 【追加 0.14361】SXF の塗りは指定の色で濃く塗る (薄い塗りにしない)。塗りは線と字より先に描く
import { describe, expect, test } from 'vitest';
import { CadHatch, P21Reader, SfcReader } from '../../src/cad-engine/index';
import { CadRenderer } from '../../src/app/formats/cad/cad-renderer';

const enc = (s: string) => { const u = new TextEncoder().encode(s); return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer; };
const wrap = (mode: string, body: string) => `ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('SCADEC level2 ${mode}'),'2;1');\nFILE_SCHEMA(('ASSOCIATIVE_DRAUGHTING'));\nENDSEC;\nDATA;\n${body}\nENDSEC;\nEND-ISO-10303-21;\n`;
const F = (n: number, s: string) => `/*SXF\n#${n} = ${s}\nSXF*/\n`;

describe('SXF の塗り', () => {
  test('SFC の塗りと塗った丸の矢印は濃く塗る。ハッチングはそのまま', async () => {
    const doc: any = await SfcReader.parse(enc(wrap('feature_mode',
      F(10, "circle_feature('1','1','1','1','0','0','10')") + F(20, "composite_curve_org_feature('1','1','1','0')") +
      F(30, "fill_area_style_colour_feature('1','2','1','0','()')") +
      F(40, "fill_area_style_hatching_feature('1','1','(2,1,1,0,0,3,45)','1','0','()')") +
      F(50, "label_feature('1','1','1','1','2','(30,20)','(20,20)','7','3','1','1',\\'x\\','32','20','3.5','3.5','0','0','0','1','1')"))), 'a.sfc');
    const hs = doc.entities().filter((e: unknown) => e instanceof CadHatch) as CadHatch[];
    expect(hs.map(h => [h.hType === CadHatch.HatchType.SOLID, !!h.opaque])).toEqual([[true, true], [false, false], [true, true]]);
    expect(doc._sxfOrder).toBe(true);
    expect(doc._fillsUnder).toBe(true);
    // 描く順: 塗りが先、ほかは後。どちらも元の順
    const seq = CadRenderer.fillsUnder(doc.entities());
    expect(seq.slice(0, 2)).toEqual([hs[0], hs[2]]);
    expect(seq.slice(2)).toEqual(doc.entities().filter((e: unknown) => e !== hs[0] && e !== hs[2]));
  });
  test('P21 の塗りのある図面は塗りを先に描く。塗りが無ければ今までどおり', async () => {
    const pts = "#1=CARTESIAN_POINT('',(0.,0.));\n#2=CARTESIAN_POINT('',(10.,0.));\n#3=CARTESIAN_POINT('',(10.,10.));\n#4=POLYLINE('',(#1,#2,#3,#1));\n";
    const fill = "#5=FILL_AREA_STYLE_COLOUR('',#99);\n#6=FILL_AREA_STYLE('',(#5));\n#7=PRESENTATION_STYLE_ASSIGNMENT((#6));\n#8=ANNOTATION_FILL_AREA('',(#4));\n#9=(ANNOTATION_FILL_AREA_OCCURRENCE(#1)ANNOTATION_OCCURRENCE()STYLED_ITEM((#7),#8));\n";
    const a: any = await P21Reader.parse(enc(wrap('AP202_mode', pts + fill)), 'a.p21');
    const h = a.entities().find((e: unknown) => e instanceof CadHatch) as CadHatch;
    expect(h.opaque).toBe(true);
    expect(a._drawOrder).toBe(true);
    expect(a._fillsUnder).toBe(true);
    const b: any = await P21Reader.parse(enc(wrap('AP202_mode', pts)), 'b.p21');
    expect(b._drawOrder).toBeFalsy();
  });
});
