// @vitest-environment happy-dom
// 【追加 0.1099】zumen の SXF の解説 (docs/formats/sxf.md) と読み比べて足したもの: P21 の字間・斜体、Ver.2.0 の $$RASTER$$、SAF と図面の図形識別番号の照らし合わせ
import { describe, expect, test } from 'vitest';
import { CadBlock, CadPolyline, CadText, EntityProperties, P21Reader, Point2D } from '../../src/cad-engine/index';
import { SxfFeatureParser } from '../../src/cad-engine/sxf-sfc';
import { SxfSaf } from '../../src/app/formats/cad/sxf-saf';

const enc = (s: string) => { const u = new TextEncoder().encode(s); return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer; };
const p21 = (body: string) => P21Reader.parse(enc(`ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('SCADEC level2 AP202_mode'),'2;1');\nFILE_NAME('a.p21','t',(''),(''),'SCADEC_API_Ver3.30$$3.1','t','');\nFILE_SCHEMA(('ASSOCIATIVE_DRAUGHTING'));\nENDSEC;\nDATA;\n${body}\nENDSEC;\nEND-ISO-10303-21;\n`), 'a.p21');
const P = () => EntityProperties.of('0', '#000000', 'CONTINUOUS', 0.25);

describe('P21 の文字の字間と斜体', () => {
  test('TEXT_STYLE_WITH_SPACING と BOX_SLANT_ANGLE を読む (SFC の文字間隔・スラント角と同じ)', async () => {
    const doc: any = await p21("#10=CARTESIAN_POINT('',(100.,50.));\n#11=DIRECTION('',(1.,0.));\n#12=AXIS2_PLACEMENT_2D('',#10,#11);\n#13=PLANAR_EXTENT('',40.,5.);\n" +
      "#14=TEXT_LITERAL_WITH_EXTENT('$$SXF_baseline left','AB',#12,'baseline left',.RIGHT.,#15,#13);\n#16=TEXT_STYLE_FOR_DEFINED_FONT(#70);\n" +
      "#17=(TEXT_STYLE(' ',#16)TEXT_STYLE_WITH_BOX_CHARACTERISTICS((BOX_HEIGHT(5.),BOX_WIDTH(4.),BOX_SLANT_ANGLE(0.26179938779915),BOX_ROTATE_ANGLE(0.)))TEXT_STYLE_WITH_SPACING(LENGTH_MEASURE(35.)));\n" +
      "#18=PRESENTATION_STYLE_ASSIGNMENT((#17));\n#20=(ANNOTATION_OCCURRENCE()ANNOTATION_TEXT_OCCURRENCE()STYLED_ITEM((#18),#14));\n");
    const t = doc.entities().find((e: any) => e instanceof CadText);
    expect(t.fitSp).toBe(35);
    expect(t.oblique).toBeCloseTo(15, 9);
    expect(t.fitW).toBe(40);
  });
  test('字間 0・斜体 0 は付けない', async () => {
    const doc: any = await p21("#10=CARTESIAN_POINT('',(1.,1.));\n#12=AXIS2_PLACEMENT_2D('',#10,$);\n#13=PLANAR_EXTENT('',4.,2.);\n#14=TEXT_LITERAL_WITH_EXTENT('$$SXF_baseline left','A',#12,'baseline left',.RIGHT.,#15,#13);\n" +
      "#17=(TEXT_STYLE(' ',#16)TEXT_STYLE_WITH_BOX_CHARACTERISTICS((BOX_HEIGHT(2.),BOX_WIDTH(2.),BOX_SLANT_ANGLE(0.),BOX_ROTATE_ANGLE(0.)))TEXT_STYLE_WITH_SPACING(LENGTH_MEASURE(0.)));\n" +
      "#18=PRESENTATION_STYLE_ASSIGNMENT((#17));\n#20=(ANNOTATION_OCCURRENCE()ANNOTATION_TEXT_OCCURRENCE()STYLED_ITEM((#18),#14));\n");
    const t = doc.entities().find((e: any) => e instanceof CadText);
    expect(t.fitSp).toBeUndefined();
    expect(t.oblique).toBeUndefined();
  });
});

describe('Ver.2.0 の画像の作図グループ $$RASTER$$ファイル名', () => {
  test('折線を存在範囲にし、ファイル名を持つ (ATRU の画像・ATRF も今までどおり)', () => {
    const frame = () => new CadPolyline([0, 1, 2, 3].map(i => new CadPolyline.Vertex(new Point2D(i & 1 ? 10 : 0, i & 2 ? 10 : 0))), true, P());
    const blocks: Record<string, CadBlock> = {
      '$$RASTER$$GENKYOU.TIF': new CadBlock('a', new Point2D(0, 0), [frame()]),
      '$$ATRU$$2$$写真$$画像$$p.jpg': new CadBlock('b', new Point2D(0, 0), [frame()]),
      '$$ATRF$$3': new CadBlock('c', new Point2D(0, 0), [frame()]),
      '$$ATRU$$4$$x$$色$$1': new CadBlock('d', new Point2D(0, 0), [frame()])
    };
    const rs = SxfFeatureParser.tagRasters(blocks);
    expect(rs.map(r => [r.figId, r.file])).toEqual([['', 'GENKYOU.TIF'], ['2', 'p.jpg'], ['3', null]]);
    expect(blocks['$$RASTER$$GENKYOU.TIF'].entities()[0].properties().rasterIdx).toBe(0);
  });
});

describe('SAF と図面の図形識別番号', () => {
  test('合う・片方にしか無いものを出す', () => {
    expect(SxfSaf.matchText(['1', '2'], ['2', '1'])).toBe('図面の図形 2 件・SAF の図形 2 件。図形識別番号はすべて合います');
    const t = SxfSaf.matchText(['1', '2', '5'], ['1', '2', '9']);
    expect(t).toContain('SAF に無い図形識別番号: 5');
    expect(t).toContain('図面に無い図形識別番号: 9');
  });
  test('SAF の Figure の id を拾い、属性の欄に対応の行を出す', () => {
    const s = SxfSaf.parse('<SxfAttributeXML version="3.1"><AttributeSet name="a" version="1" designedBy="x">1</AttributeSet><Figure id="7" name="r"><AttrSetRef id="1"/></Figure></SxfAttributeXML>');
    expect(s.figIds).toEqual(['7']);
    expect(SxfSaf.rowsFor(s, '', 0, undefined, [], '', ['7'])).toContain('SXF 属性の対応');
    expect(SxfSaf.rowsFor(s, '', 0, undefined, [], '', [])).not.toContain('SXF 属性の対応');
  });
});

describe('G5: 管理ファイルの測地系 03', () => {
  test('03 は JGD2024 (CAD 製図基準・電子納品等要領 R7.12)', async () => {
    const { codeMeaning } = await import('../../src/app/delivery/file-kinds');
    expect(codeMeaning('測地系', '03')).toBe('世界測地系 JGD2024');
    expect(codeMeaning('測地系', '02')).toBe('世界測地系 JGD2011');
  });
});
