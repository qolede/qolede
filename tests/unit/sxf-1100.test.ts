// @vitest-environment happy-dom
// 【追加 0.1100】図形を押して SXF の属性 (SAF・$$ATRU$$) を出す: 属性のグループを集める・押した所から探す・文にする
import { describe, expect, test } from 'vitest';
import { CadBlock, CadInsert, CadLine, CadPolyline, EntityProperties, P21Reader, Point2D } from '../../src/cad-engine/index';
import { SxfAttrPick } from '../../src/cad-engine/sxf/attr-pick';
import { SxfSaf } from '../../src/app/formats/cad/sxf-saf';

const enc = (s: string) => { const u = new TextEncoder().encode(s); return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer; };
const p21 = (body: string) => P21Reader.parse(enc(`ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('SCADEC level2 AP202_mode'),'2;1');\nFILE_NAME('a.p21','t',(''),(''),'SCADEC_API_Ver3.30$$3.1','t','');\nFILE_SCHEMA(('ASSOCIATIVE_DRAUGHTING'));\nENDSEC;\nDATA;\n${body}\nENDSEC;\nEND-ISO-10303-21;\n`), 'a.p21');
const NUL = "#90=PRESENTATION_STYLE_ASSIGNMENT((NULL_STYLE(.NULL.)));\n";
const P = () => EntityProperties.of('0', '#000000', 'CONTINUOUS', 0.25);
const SAF = '<SxfAttributeXML version="3.1"><AttributeSet id="s1" name="写真" version="1" designedBy="x"/>' +
  '<Figure id="1" name="ラスタ"><AttrSetRef id="s1"/><AttributeSet name="写真" version="1" designedBy="x"><AttrGroup name="撮影"><Attr name="撮影日" type="date">2026-12-01</Attr><Attr name="高さ" unit="m">1.5</Attr></AttrGroup><Attr name="画像">a.jpg</Attr></AttributeSet></Figure></SxfAttributeXML>';

describe('P21 の属性のグループを押す', () => {
  test('$$ATRF$$ の作図グループ: 枠の中を押すと拾い、外は拾わない。SAF の属性を出す', async () => {
    const doc: any = await p21(NUL +
      "#1=CARTESIAN_POINT('',(10.,10.));\n#2=CARTESIAN_POINT('',(50.,10.));\n#3=CARTESIAN_POINT('',(50.,40.));\n#4=CARTESIAN_POINT('',(10.,40.));\n" +
      "#5=POLYLINE('',(#1,#2,#3,#4,#1));\n#6=(ANNOTATION_CURVE_OCCURRENCE()ANNOTATION_OCCURRENCE()STYLED_ITEM((#90),#5));\n" +
      "#7=CARTESIAN_POINT('',(0.,0.));\n#8=AXIS2_PLACEMENT_2D('',#7,$);\n#9=DRAUGHTING_SUBFIGURE_REPRESENTATION('$$SXF_G_$$ATRF$$1$$zu.saf',(#6,#8),#99);\n#10=SYMBOL_REPRESENTATION_MAP(#8,#9);\n" +
      "#11=SYMBOL_TARGET('',#8,1.,1.);\n#12=(ANNOTATION_SYMBOL()MAPPED_ITEM(#10,#11)REPRESENTATION_ITEM(''));\n#13=(ANNOTATION_OCCURRENCE()ANNOTATION_SUBFIGURE_OCCURRENCE()STYLED_ITEM((#90),#12));\n");
    const groups = SxfAttrPick.collect(doc);
    expect(groups.length).toBe(1);
    expect(groups[0].attr.kind).toBe('ATRF');
    expect(groups[0].attr.figId).toBe('1');
    const box = groups[0].box!;
    expect([box.minX, box.minY, box.maxX, box.maxY]).toEqual([10, 10, 50, 40]);
    expect(SxfAttrPick.pick(groups, 50.5, 20, 1)).toBe(groups[0]);      // 線の近く
    expect(SxfAttrPick.pick(groups, 70, 20, 1)).toBeNull();             // 外
    const lines = SxfSaf.describe(SxfAttrPick.pick(groups, 50, 20, 1), SxfSaf.parse(SAF));
    expect(lines[0]).toBe('図形識別番号 1 「ラスタ」 ・ 属性 3 件');
    expect(lines).toContain('［写真］');
    expect(lines).toContain('  撮影 / 撮影日: 2026-12-01');
    expect(lines).toContain('  撮影 / 高さ: 1.5 m');
    expect(lines).toContain('  画像: a.jpg');
    expect(SxfSaf.describe(groups[0], null)[0]).toContain('属性ファイル (SAF) が見つからない');
    expect(SxfSaf.describe(groups[0], SxfSaf.parse('<SxfAttributeXML version="3.1"><Figure id="9"/></SxfAttributeXML>'))[0]).toContain('SAF にこの図形識別番号がありません');
  });
});

describe('P21 の部分図の中のグループ', () => {
  test('$$SXF_FM_ の部分図の中の $$ATRF$$ のグループを、部分図の配置の先で拾う', async () => {
    const doc: any = await p21(NUL +
      "#1=CARTESIAN_POINT('',(0.,0.));\n#2=CARTESIAN_POINT('',(10.,0.));\n#3=POLYLINE('',(#1,#2));\n#4=(ANNOTATION_CURVE_OCCURRENCE()ANNOTATION_OCCURRENCE()STYLED_ITEM((#90),#3));\n" +
      "#5=AXIS2_PLACEMENT_2D('',#1,$);\n#6=DRAUGHTING_SUBFIGURE_REPRESENTATION('$$SXF_G_$$ATRF$$3',(#4,#5),#99);\n#7=SYMBOL_REPRESENTATION_MAP(#5,#6);\n" +
      "#8=SYMBOL_TARGET('',#5,1.,1.);\n#9=(ANNOTATION_SYMBOL()MAPPED_ITEM(#7,#8)REPRESENTATION_ITEM(''));\n#10=(ANNOTATION_OCCURRENCE()ANNOTATION_SUBFIGURE_OCCURRENCE()STYLED_ITEM((#90),#9));\n" +
      "#11=DRAUGHTING_SUBFIGURE_REPRESENTATION('$$SXF_FM_f',(#10,#5),#99);\n#12=SYMBOL_REPRESENTATION_MAP(#5,#11);\n" +
      "#18=CARTESIAN_POINT('',(100.,50.));\n#19=AXIS2_PLACEMENT_2D('',#18,$);\n#20=SYMBOL_TARGET('',#19,2.,2.);\n#21=(ANNOTATION_SYMBOL()MAPPED_ITEM(#12,#20)REPRESENTATION_ITEM(''));\n#22=(ANNOTATION_OCCURRENCE()ANNOTATION_SUBFIGURE_OCCURRENCE()STYLED_ITEM((#90),#21));\n");
    const groups = SxfAttrPick.collect(doc);
    expect(groups.map(g => g.attr.figId)).toEqual(['3']);
    const b = groups[0].box!;
    expect([b.minX, b.minY, b.maxX, b.maxY]).toEqual([100, 50, 120, 50]);
    expect(SxfAttrPick.pick(groups, 110, 50.3, 0.5)).toBe(groups[0]);
  });
});

describe('入れ子と $$ATRU$$', () => {
  const blocks = (): Record<string, CadBlock> => ({
    '$$ATRU$$5$$橋$$構造形式$$PC$$文字列': new CadBlock('$$ATRU$$5$$橋$$構造形式$$PC$$文字列', new Point2D(0, 0), [
      new CadLine(new Point2D(0, 0), new Point2D(100, 0), P()),
      new CadInsert('$$ATRU$$6$$支承$$高さ$$1.2$$実数$$m', new Point2D(10, 10), 1, 1, 0, P())]),
    '$$ATRU$$6$$支承$$高さ$$1.2$$実数$$m': new CadBlock('$$ATRU$$6$$支承$$高さ$$1.2$$実数$$m', new Point2D(0, 0), [
      new CadPolyline([new CadPolyline.Vertex(new Point2D(0, 0)), new CadPolyline.Vertex(new Point2D(5, 0)), new CadPolyline.Vertex(new Point2D(5, 5)), new CadPolyline.Vertex(new Point2D(0, 5))], true, P())])
  });
  const docOf = (b: Record<string, CadBlock>, ents: any[], names?: Record<string, string>): any => ({ blocks: () => b, entities: () => ents, _sxfGroupNames: names });
  test('入れ子: 内側のグループの親は外側。外側の箱は内側を含み、押すと内側を先に出す', () => {
    const doc = docOf(blocks(), [new CadInsert('$$ATRU$$5$$橋$$構造形式$$PC$$文字列', new Point2D(0, 0), 1, 1, 0, P())]);
    const groups = SxfAttrPick.collect(doc);
    expect(groups.map(g => g.attr.figId)).toEqual(['5', '6']);
    expect(groups[1].parent).toBe(groups[0]);
    expect(groups[0].box!.maxY).toBe(15);
    const g = SxfAttrPick.pick(groups, 12, 12, 0.5);   // 閉じた枠の中
    expect(g!.attr.figId).toBe('6');
    expect(SxfSaf.describe(g, null)).toEqual(['図形識別番号 6 「支承」 ・ 高さ: 1.2 m (実数)', '図形識別番号 5 「橋」 ・ 構造形式: PC (文字列)']);
    expect(SxfAttrPick.pick(groups, 50, 0.2, 0.5)!.attr.figId).toBe('5');
  });
  test('同じグループを 2 か所に置けば、別のグループ', () => {
    const b = blocks();
    const doc = docOf(b, [new CadInsert('$$ATRU$$6$$支承$$高さ$$1.2$$実数$$m', new Point2D(0, 0), 1, 1, 0, P()), new CadInsert('$$ATRU$$6$$支承$$高さ$$1.2$$実数$$m', new Point2D(100, 0), 1, 1, 0, P())]);
    const groups = SxfAttrPick.collect(doc);
    expect(groups.length).toBe(2);
    expect(groups.map(g => g.box!.minX)).toEqual([0, 100]);
    expect(SxfAttrPick.pick(groups, 102, 2, 0.5)).toBe(groups[1]);
  });
  test('P21 の配置名 (doc._sxfGroupNames) と測地の写し (\\0測地) を元の名前に戻す', () => {
    const b = blocks();
    const nb: Record<string, CadBlock> = { '*SXF_MAP 1\u0000測地': b['$$ATRU$$6$$支承$$高さ$$1.2$$実数$$m'] };
    const doc = docOf(nb, [new CadInsert('*SXF_MAP 1\u0000測地', new Point2D(0, 0), 1, 1, 0, P())], { '*SXF_MAP 1': '$$ATRU$$6$$支承$$高さ$$1.2$$実数$$m' });
    expect(SxfAttrPick.attrOf(doc, '*SXF_MAP 1\u0000測地')!.figId).toBe('6');
    expect(SxfAttrPick.collect(doc).length).toBe(1);
    expect(SxfAttrPick.attrOf(doc, '$$ATRS$$1$$a')!.kind).toBe('ATRS');   // 【変更 0.14151】文字の属性も出す (附属書 2-4-3)
  });
});
