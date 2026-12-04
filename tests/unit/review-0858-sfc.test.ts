// 【追加 0.858】SFC の複合曲線と塗り・ハッチング (0.802 のレビューの C1)。入力は実物 (見本の mensekihyo.sfc・〇〇〇〇〇〇〇〇〇.sfc) と同じ書き方。
import { describe, expect, test } from 'vitest';
import { SfcReader } from '../../src/cad-engine/index';
import { CadHatch, CadInsert, CadLine, CadPolyline } from '../../src/cad-engine/00-model';
import { SxfHatchParser } from '../../src/cad-engine/04-sxf-hatch';
import { SxfFeatureParser } from '../../src/cad-engine/02-sxf';

const sfc = (lines: string[]) => {
  const head = "ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('SCADEC level2 feature_mode'),'2;1');\nFILE_NAME('a.sfc','2026-11-17T0:0:0',(''),(''),'SCADEC_API_Ver3.30','t','');\nFILE_SCHEMA(('ASSOCIATIVE_DRAUGHTING'));\nENDSEC;\nDATA;\n";
  const body = lines.map((l, i) => `/*SXF\n#${(i + 1) * 10} = ${l}\nSXF*/\n`).join('');
  const b = new TextEncoder().encode(head + body + 'ENDSEC;\nEND-ISO-10303-21;\n');
  return SfcReader.parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer, 'a.sfc') as Promise<any>;
};
const TABLES = ["pre_defined_colour_feature(\\'red\\')", "pre_defined_font_feature(\\'continuous\\')", "width_feature('0.130000')", "layer_feature(\\'L1\\','1')"];
const all = (doc: any) => [...doc.entities(), ...Object.values(doc.blocks()).flatMap((b: any) => b.entities())];

describe('SFC の複合曲線と塗り', () => {
  test('構成要素は定義の前にある。塗りは複合曲線の番号 (出現順) で外形を指す', async () => {
    const doc = await sfc([...TABLES,
      "polyline_feature('1','1','1','1','5','(0,10,10,0,0)','(0,0,10,10,0)')",          // 1 つ目の外形 (閉じた折線)
      "composite_curve_org_feature('1','1','1','1')",
      "arc_feature('1','1','1','1','25.000000','5.000000','5.000000','1','0.00000000000000','180.000000000000')",   // 2 つ目: 半円の円弧と…
      "polyline_feature('1','1','1','1','2','(30,20)','(5,5)')",                          // …同じ端から始まる折線 (実物と同じく向きがそろわない)
      "composite_curve_org_feature('1','1','1','0')",                                    // 非表示の外形
      "line_feature('1','1','1','1','0','20','50','20')",                                 // ふつうの線 (どの複合曲線にも入らない)
      "fill_area_style_colour_feature('1','1','1','0','()')",
      "fill_area_style_colour_feature('1','1','2','0','()')",
    ]);
    const es = all(doc);
    const hatches = es.filter(e => e instanceof CadHatch) as CadHatch[];
    expect(hatches.length).toBe(2);   // 0.857 までは 0
    expect(hatches[0].boundariesArr[0].map(p => [p.x, p.y])).toEqual([[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]);
    const loop = hatches[1].boundariesArr[0];
    expect(loop.length).toBeGreaterThan(10);   // 円弧の点と折線がつながっている
    expect(Math.hypot(loop[0].x - loop[loop.length - 1].x, loop[0].y - loop[loop.length - 1].y)).toBeLessThan(1e-6);   // 閉じている
    expect(es.filter(e => e instanceof CadPolyline).length).toBe(1);   // 表示する外形だけ 1 本の折線に。非表示の外形と構成要素は描かない
    expect(es.filter(e => e instanceof CadLine).length).toBe(1);
    expect(Object.keys(doc.layers())).not.toContain('1.0');
  });
  test('中抜きの並びと、部分図の中の塗り (部分図のブロックに入り、配置の尺度が掛かる)', async () => {
    const doc = await sfc([...TABLES,
      "polyline_feature('1','1','1','1','5','(0,100,100,0,0)','(0,0,100,100,0)')",
      "composite_curve_org_feature('1','1','1','1')",
      "polyline_feature('1','1','1','1','5','(40,60,60,40,40)','(40,40,60,60,40)')",
      "composite_curve_org_feature('1','1','1','1')",
      "fill_area_style_colour_feature('1','1','1','1','(2)')",
      "sfig_org_feature(\\'S1\\','1')",
      "sfig_locate_feature('1',\\'S1\\','0.000000','0.000000','0.00000000000000','0.01000000000000','0.01000000000000')",
    ]);
    expect(doc.entities().filter((e: unknown) => e instanceof CadHatch).length).toBe(0);   // 図面の直下には無い
    expect(doc.entities().some((e: unknown) => e instanceof CadInsert)).toBe(true);
    const h = (Object.values(doc.blocks())[0] as any).entities().filter((e: unknown) => e instanceof CadHatch);
    expect(h.length).toBe(1);
    expect(h[0].boundariesArr.length).toBe(2);   // 外形と中抜き
  });
  test('ユーザ定義・既定義のハッチングは、終わりの 3 つから外形を読む (仕様の並び)', () => {
    const sq = [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]].map(([x, y]) => ({ x, y })) as any;
    const curves = new Map([[3, sq]]);
    // 【変更 0.974】ユーザ定義は線の組ごとに '(色,線種,線幅,通過点 X,通過点 Y,間隔,角度)' (実物の並び)。組ごとに 1 つのハッチング
    const f = { name: 'fill_area_style_hatching_feature', params: ["'1'", "'2'", "'(1,1,1,0,0,2.5,45)'", "'(1,1,1,0,0,2.5,135)'", "'3'", "'0'", "'()'"] };
    const u = SxfHatchParser.parseHatchFeature(f, curves, {}, {})!;
    expect(u.hType).toBe(CadHatch.HatchType.LINE_PATTERN);
    expect(u.ang).toBe(45); expect(u.scl).toBe(2.5);
    expect(SxfHatchParser.parseHatchEntities(f, curves, {}, {})!.map((h: any) => h.ang)).toEqual([45, 135]);
    const p = SxfHatchParser.parseHatchFeature({ name: 'externally_defined_hatch_feature', params: ["'1'", "\\'sxf_hatch_style_2\\'", "'3'", "'0'", "'()'"] }, curves, {}, {})!;
    expect(p.pattern).toBe('sxf_hatch_style_2'); expect(p.ang).toBe(135);
    expect(SxfHatchParser.parseHatchFeature({ name: 'fill_area_style_colour_feature', params: ["'1'", "'1'", "'9'", "'0'", "'()'"] }, curves, {}, {})).toBeNull();   // 無い番号
  });
  test('曲線をつなぐ: 向きがそろわない要素は裏返して足す', () => {
    const P = (x: number, y: number) => ({ x, y }) as any;
    const j = SxfFeatureParser.joinCurves([[P(0, 0), P(1, 0)], [P(2, 0), P(1, 0)], [P(2, 0), P(0, 0)]]);
    expect(j.map(p => p.x)).toEqual([0, 1, 2, 0]);
    const k = SxfFeatureParser.joinCurves([[P(1, 0), P(0, 0)], [P(1, 0), P(2, 0)]]);   // 1 本目が逆向き
    expect(k.map(p => p.x)).toEqual([0, 1, 2]);
  });
});
