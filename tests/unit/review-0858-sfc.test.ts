// 【追加 0.858】SFC の複合曲線と塗り・ハッチング (0.802 のレビューの C1)。入力は実物 (見本の mensekihyo.sfc・〇〇〇〇〇〇〇〇〇.sfc) と同じ書き方。
import { describe, expect, test } from 'vitest';
import { SfcReader } from '../../src/cad-engine/index';
import { CadHatch, CadInsert, CadLine, CadPolyline } from '../../src/cad-engine/common/model';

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
  // 【変更 0.10971】塗り・ハッチングと曲線のつなぎは部品 (rust/kernels/src/sxf_feat.rs) に移したので、図面にして確かめる
  test('ユーザ定義・既定義のハッチングは、終わりの 3 つから外形を読む (仕様の並び)', async () => {
    const SQ = ["polyline_feature('1','1','1','1','5','(0,10,10,0,0)','(0,0,10,10,0)')", "composite_curve_org_feature('1','1','1','0')"];
    const hs = async (l: string) => all(await sfc([...TABLES, ...SQ, l])).filter((e: unknown) => e instanceof CadHatch) as any[];
    const u = await hs("fill_area_style_hatching_feature('1','2','(1,1,1,0,0,2.5,45)','(1,1,1,0,0,2.5,135)','1','0','()')");
    expect(u[0].hType).toBe(CadHatch.HatchType.LINE_PATTERN);
    expect(u[0].ang).toBe(45); expect(u[0].scl).toBe(2.5);
    expect(u.map((h: any) => h.ang)).toEqual([45, 135]);
    const p = await hs("externally_defined_hatch_feature('1',\\'sxf_hatch_style_2\\','1','0','()')");
    expect(p[0].pattern).toBe('sxf_hatch_style_2'); expect(p[0].ang).toBe(135);
    expect(await hs("fill_area_style_colour_feature('1','1','9','0','()')")).toEqual([]);   // 無い番号
  });
  test('曲線をつなぐ: 向きがそろわない要素は裏返して足す', async () => {
    const outline = async (ls: string[]) => all(await sfc([...TABLES, ...ls, "composite_curve_org_feature('1','1','1','1')"])).find((e: unknown) => e instanceof CadPolyline) as any;
    const L = (a: number, b: number) => `line_feature('1','1','1','1','${a}','0','${b}','0')`;
    const j = await outline([L(0, 1), L(2, 1), L(2, 0)]);
    expect(j.vertices().map((v: any) => v.point.x)).toEqual([0, 1, 2, 0]);
    const k = await outline([L(1, 0), L(1, 2)]);   // 1 本目が逆向き
    expect(k.vertices().map((v: any) => v.point.x)).toEqual([0, 1, 2]);
  });
});
