// @vitest-environment happy-dom
import { describe, expect, test } from 'vitest';
import { p21Duplicates, sfcDuplicates } from '../../src/cad-engine/sxf/dup';
import { SfcReader } from '../../src/cad-engine/sxf/sfc';
import { SxfSaf } from '../../src/app/formats/cad/sxf-saf';

let n = 0;
const f = (s: string) => `/*SXF\r\n#${++n * 10} = ${s}\r\nSXF*/\r\n`;
const line = (layer: string, x: string) => f(`line_feature('${layer}','1','1','1','${x}','0','${x}','100')`);
// レイヤの表は図形より後ろに書かれる
const tail = f("layer_feature(\\'D-STR\\','1')") + f("layer_feature(\\'S-SUV-BMK\\','1')") + f("drawing_sheet_feature(\\'a\\','1','1','841','594')");
const dim = (y: string) => f(`linear_dim_feature('1','1','1','1','0','${y}','50','${y}','1','0','0','0','0','0','1','0','0','0','0','0','0','0','0','0','0')`);

describe('SXF の重複図形 (要素ごと)', () => {
  test('SFC: 同じ要素だけを数える。定義の中と用紙は別、対象外のレイヤと複合曲線の構成要素は除く', () => {
    expect(sfcDuplicates(line('1', '10') + line('1', '10') + line('1', '20') + tail)).toBe(1);
    expect(sfcDuplicates(line('1', '10') + f("sfig_org_feature(\\'b\\','3')") + line('1', '10') + tail)).toBe(0);
    expect(sfcDuplicates(line('2', '10') + line('2', '10') + tail)).toBe(0);
    expect(sfcDuplicates(line('1', '10') + f("composite_curve_org_feature('1','1','1','1')") + line('1', '10') + tail)).toBe(0);
    // 補助線が重なる別の寸法は、重複ではない
    expect(sfcDuplicates(dim('10') + dim('20') + tail)).toBe(0);
    expect(sfcDuplicates(dim('10') + dim('10') + tail)).toBe(1);
  });
  test('P21: 参照の番号が違っても中身とレイヤが同じなら重複', () => {
    const circle = (i: number, r: string) => `#${i}=CARTESIAN_POINT(' ',(1.0,2.0));\n#${i + 1}=CIRCLE(' ',#${i},${r});\n#${i + 2}=(ANNOTATION_CURVE_OCCURRENCE()STYLED_ITEM((),#${i + 1}));\n`;
    const doc = (layer: string, r: string) => circle(10, '3.0') + circle(20, r) + `#30=DRAUGHTING_SUBFIGURE_REPRESENTATION('a',(#12,#22),#1);\n#31=PRESENTATION_LAYER_ASSIGNMENT('${layer}',' ',(#12,#22));\n`;
    expect(p21Duplicates(doc('D-STR', '3.0'))).toBe(1);
    expect(p21Duplicates(doc('D-STR', '4.0'))).toBe(0);
    expect(p21Duplicates(doc('S-SUV-BMK', '3.0'))).toBe(0);
  });
  test('読み取りから図面確認の行まで', async () => {
    const text = 'DATA;\r\n' + line('1', '10') + line('1', '10') + tail + 'ENDSEC;\r\n';
    const doc = await SfcReader.parse(new TextEncoder().encode(text).buffer as ArrayBuffer, 'a.sfc');
    expect(doc._sxfDup).toBe(1);
    expect(SxfSaf.checkRows(doc, null)).toContain('同じ位置・同じ属性の図形が 1 個あります');
    doc._sxfDup = 0;
    expect(SxfSaf.checkRows(doc, null)).not.toContain('重複図形');
  });
});
