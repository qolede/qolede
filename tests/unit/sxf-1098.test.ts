// 【追加 0.1098】AP202 の P21 のラスタ (属性付加機構の作図グループ) と、測地座標系の部分図 (フィーチャ仕様編 2-5: X が北、Y が東)
import { describe, expect, test } from 'vitest';
import { CadArc, CadBlock, CadInsert, CadLine, CadPolyline, CadText, DocumentPostProcessor, EntityProperties, P21Reader, Point2D } from '../../src/cad-engine/index';
import { SxfGeodetic } from '../../src/cad-engine/sxf-geodetic';

const enc = (s: string) => { const u = new TextEncoder().encode(s); return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer; };
const p21 = (body: string) => P21Reader.parse(enc(`ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('SCADEC level2 AP202_mode'),'2;1');\nFILE_NAME('a.p21','t',(''),(''),'SCADEC_API_Ver3.30$$3.1','t','');\nFILE_SCHEMA(('ASSOCIATIVE_DRAUGHTING'));\nENDSEC;\nDATA;\n${body}\nENDSEC;\nEND-ISO-10303-21;\n`), 'a.p21');
const flat = (doc: any): any[] => { const out: any[] = []; const walk = (es: any[], d: number) => { for (const e of es) { if (e instanceof CadInsert) { const b = doc.blocks()[e.blockName()]; if (b && d < 8) walk(DocumentPostProcessor.transformInsertEntities(e, b, doc.blocks(), d), d + 1); } else out.push(e); } }; walk(doc.entities(), 0); return out; };
const NUL = "#90=PRESENTATION_STYLE_ASSIGNMENT((NULL_STYLE(.NULL.)));\n";
const P = () => EntityProperties.of('0', '#000000', 'CONTINUOUS', 0.25);
const r3 = (v: number) => Math.round(v * 1000) / 1000;

describe('測地座標系の部分図 (X と Y を入れ替える)', () => {
  test('点だけを入れ替え、角度・属性はそのまま。元の図形は変えない', () => {
    const ln = new CadLine(new Point2D(1, 2), new Point2D(3, 4), P());
    const s = SxfGeodetic.swap(ln) as CadLine;
    expect([s.startPt.x, s.startPt.y, s.endPt.x, s.endPt.y]).toEqual([2, 1, 4, 3]);
    expect([ln.startPt.x, ln.startPt.y]).toEqual([1, 2]);
    expect(s.properties()).toBe(ln.properties());
    const pl = SxfGeodetic.swap(new CadPolyline([new CadPolyline.Vertex(new Point2D(5, 6)), new CadPolyline.Vertex(new Point2D(7, 8))], false, P())) as CadPolyline;
    expect(pl.verticesArr.map(v => [v.point.x, v.point.y])).toEqual([[6, 5], [8, 7]]);
    expect(pl).toBeInstanceOf(CadPolyline);
    const arc = SxfGeodetic.swap(new CadArc(new Point2D(10, 20), 5, 0, 90, P())) as CadArc;
    expect([arc.centerPt.x, arc.centerPt.y, arc.startAngle(), arc.endAngle()]).toEqual([20, 10, 0, 90]);
    const tx = SxfGeodetic.swap(new CadText(new Point2D(1, 9), 3, 'A', 30, 1, '', 0, 0, new Point2D(1, 9), false)) as CadText;
    expect([tx.pos.x, tx.pos.y, tx.alignPt!.x, tx.rot]).toEqual([9, 1, 9, 30]);
  });
  test('部分図 (測地) の中に置いたグループは、数学の側と別の写しにする', () => {
    const blocks: Record<string, CadBlock> = {
      G: new CadBlock('G', new Point2D(0, 0), [new CadLine(new Point2D(0, 0), new Point2D(10, 0), P())]),
      FG: new CadBlock('FG', new Point2D(0, 0), [new CadInsert('G', new Point2D(100, 0), 1, 1, 0, P())]),
      FM: new CadBlock('FM', new Point2D(0, 0), [new CadInsert('G', new Point2D(100, 0), 1, 1, 0, P())])
    };
    expect(SxfGeodetic.apply(blocks, new Map([['G', 3], ['FG', 2], ['FM', 1]]))).toBe(2);
    const ins = blocks.FG.entities()[0] as CadInsert;
    expect([ins.pos.x, ins.pos.y]).toEqual([0, 100]);
    expect(ins.blockName()).not.toBe('G');
    const geoLine = blocks[ins.blockName()].entities()[0] as CadLine;
    expect([geoLine.endPt.x, geoLine.endPt.y]).toEqual([0, 10]);
    expect((blocks.FM.entities()[0] as CadInsert).blockName()).toBe('G');
    expect((blocks.G.entities()[0] as CadLine).endPt.x).toBe(10);
  });
  test('P21 の $$SXF_FG_ の部分図: 北 (X) が上、東 (Y) が右', async () => {
    const doc: any = await p21(NUL +
      "#1=CARTESIAN_POINT('',(0.,0.));\n#2=CARTESIAN_POINT('',(1000.,0.));\n#3=POLYLINE('',(#1,#2));\n#4=(ANNOTATION_CURVE_OCCURRENCE()ANNOTATION_OCCURRENCE()STYLED_ITEM((#90),#3));\n" +
      "#5=AXIS2_PLACEMENT_2D('',#1,$);\n#6=DRAUGHTING_SUBFIGURE_REPRESENTATION('$$SXF_FG_f',(#4,#5),#99);\n#7=SYMBOL_REPRESENTATION_MAP(#5,#6);\n" +
      "#18=CARTESIAN_POINT('',(100.,100.));\n#19=AXIS2_PLACEMENT_2D('',#18,$);\n#20=SYMBOL_TARGET('',#19,0.01,0.01);\n#21=(ANNOTATION_SYMBOL()MAPPED_ITEM(#7,#20)REPRESENTATION_ITEM(''));\n#22=(ANNOTATION_OCCURRENCE()ANNOTATION_SUBFIGURE_OCCURRENCE()STYLED_ITEM((#90),#21));\n");
    const b = flat(doc)[0].bounds();
    expect([b.minX, b.minY, b.maxX, b.maxY].map(r3)).toEqual([100, 100, 100, 110]);   // X = 1000 (北) は用紙の上へ
  });
});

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
