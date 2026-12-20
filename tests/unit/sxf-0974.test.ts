// 0.974 SXF を SXF Ver.3.1 仕様書 (フィーチャ仕様編・共通既定義要素編・SFC 編・実装規約) と要件書 (R7.12) に照らして直した所の試験。
// 小さく合成した SFC で確かめる。見本 (国土交通省の SXF 見本 20 図面の SFC と P21) がある環境 (QD_SXF_SAMPLES) では、SFC と P21 が同じ図形になることも確かめる
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
// 【変更 0.10972】端末記号・点マーカの表は Rust (sxf_ap202/doc.rs) に移した。前の書き方は凍結した控えで確かめる
import { P21Ap202Parser } from './ref/sxf-10972/sxf-p21';
import { CadArc, CadCircle, CadHatch, CadInsert, CadLine, CadPoint, CadPolyline, CadSolid, CadText, DocumentPostProcessor, P21Reader, SfcReader, SxfCheck, SxfFeatureParser } from '../../src/cad-engine/index';
// 【変更 0.10973】矢印・点マーカ・パターンの格子は部品 (sxf_feat.rs)。前の TS は凍結した控えで確かめる
import { SxfAnnot } from './ref/sxf-10971/sxf-annot';
import { SxfHatchParser } from './ref/sxf-10971/sxf-hatch';

const enc = (s: string) => { const u = new TextEncoder().encode(s); return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer; };
const F = (n: number, s: string) => `/*SXF\n#${n} = ${s}\nSXF*/\n`;
const HEAD = "\uFEFFISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('SCADEC level2 feature_mode'),'2;1');\nFILE_NAME('a.sfc','2026-12-4T0:0:0',(''),(''),'SCADEC_API_Ver3.30$$3.1','t','');\nFILE_SCHEMA(('ASSOCIATIVE_DRAUGHTING'));\nENDSEC;\nDATA;\n";
const sfc = (body: string): Promise<any> => SfcReader.parse(enc(HEAD + body + "\nENDSEC;\nEND-ISO-10303-21;\n"), 'a.sfc');
const SHEET = (n: number) => F(n, "drawing_sheet_feature(\\'s\\','3','1','420','297')") + F(n + 10, "layer_feature(\\'D-STR\\','1')");
const q = (v: number | string) => `'${v}'`;
const r3 = (v: number) => Math.round(v * 1000) / 1000;
// 配置 (入れ子も) を全部展開して並べる
const flat = (doc: any): any[] => {
  const out: any[] = [];
  const walk = (es: any[], d: number) => { for (const e of es) { if (e instanceof CadInsert) { const b = doc.blocks()[e.blockName()]; if (b && d < 8) walk(DocumentPostProcessor.transformInsertEntities(e, b, doc.blocks(), 0), d + 1); } else out.push(e); } };
  walk(doc.entities(), 0);
  return out;
};
const len = (a: any, b: any) => Math.hypot(b.x - a.x, b.y - a.y);
const TAIL = (txt: string, x: number, y: number, bp = 2) => ["'1'", "'1'", `\\'${txt}\\'`, q(x), q(y), q(3.5), q(7), q(0), q(0), q(0), q(bp), q(1)];

describe('線種・用紙 (共通既定義要素編 1-2・フィーチャ仕様編 用紙)', () => {
  test('既定義線種の線と空きの長さは仕様の参考値', async () => {
    const doc = await sfc(SHEET(10));
    expect(doc.lineTypes()['DASHED']).toEqual([6, -1.5]);
    expect(doc.lineTypes()['SXF_DASHED_SPACED']).toEqual([6, -6]);
    expect(doc.lineTypes()['CENTER']).toEqual([12, -1.5, 3.5, -1.5]);
    expect(doc.lineTypes()['DOT']).toEqual([0.25, -1.5]);
  });
  test('用紙の大きさは種類と縦横で決まる (A 判は幅・高さの値を使わない。自由は値を使う)', async () => {
    // 【変更 0.10971】sheetSize は部品 (rust/kernels/src/sxf_feat.rs) に移したので、図面の用紙で確かめる
    const paper = async (s: string) => { const pl = (await sfc(F(10, `drawing_sheet_feature(\\'s\\',${s})`))).paperLayouts()[0]; return [pl.paperW, pl.paperH]; };
    expect(await paper("'3','1','0','0'")).toEqual([420, 297]);
    expect(await paper("'1','0','0','0'")).toEqual([594, 841]);
    expect(await paper("'9','1','1000','500'")).toEqual([1000, 500]);
  });
  test('A 判で幅・高さが 0 のファイルも用紙がある', async () => {
    const doc = await sfc(F(10, "drawing_sheet_feature(\\'s\\','2','1','0','0')"));
    expect([doc.paperLayouts()[0].paperW, doc.paperLayouts()[0].paperH]).toEqual([594, 420]);
  });
});

describe('寸法・引出線・バルーン (フィーチャ仕様編・図 19・実装規約 1-6)', () => {
  // 直線寸法: 寸法線 (100,50)-(200,50)、補助線は基点 (100,40)・始点 (100,48)・終点 (100,52)、矢印は 9 (open arrow)・外向き・倍率 0.2
  const LIN = (n: number, arrIo = 1) => F(n, 'linear_dim_feature(' + ["'1'", "'2'", "'2'", "'1'", q(100), q(50), q(200), q(50),
    "'1'", q(100), q(40), q(100), q(48), q(100), q(52), "'1'", q(200), q(40), q(200), q(48), q(200), q(52),
    "'9'", q(arrIo), q(100), q(50), q(0.2), "'9'", q(arrIo), q(200), q(50), q(0.2), ...TAIL('100', 150, 51)].join(',') + ')');
  test('直線寸法: 寸法線・補助線 (始点から終点)・矢印・文字', async () => {
    const doc = await sfc(LIN(10) + SHEET(20));
    const es = flat(doc);
    const lines = es.filter(e => e instanceof CadLine).map(l => [l.startPt.x, l.startPt.y, l.endPt.x, l.endPt.y].map(r3));
    expect(lines).toContainEqual([100, 50, 200, 50]);
    expect(lines).toContainEqual([100, 48, 100, 52]);
    expect(lines).toContainEqual([200, 48, 200, 52]);
    // 矢印は 2 つ。開いた矢じり (折線 3 点)、長さ 7.5 × 0.2 = 1.5、先は外向き (左の矢印の羽根は先より右)
    const arrows = es.filter(e => e instanceof CadPolyline && e.properties().fixAt);
    expect(arrows.length).toBe(2);
    const left = arrows.find(a => a.properties().fixAt.x === 100)!;
    const v = left.verticesArr.map((x: any) => x.point);
    expect([r3(v[1].x), r3(v[1].y)]).toEqual([100, 50]);
    expect(r3(v[0].x)).toBe(101.5);
    expect(r3(Math.abs(v[0].y - v[2].y))).toBe(0.5);   // 幅 2.5 × 0.2
    expect(left.properties().lineTypeName).toBe('CONTINUOUS');   // 寸法の線種 (破線) によらず実線
    const t = es.find(e => e instanceof CadText);
    expect([t.txt, t.ha, t.va]).toEqual(['100', 1, 1]);   // 配置基点 2 = 中下
  });
  test('内向き (2) の矢印は線の内へ向く。内外が 0 なら矢印なし', async () => {
    const d2 = await sfc(LIN(10, 2) + SHEET(20));
    const left = flat(d2).find(e => e instanceof CadPolyline && e.properties().fixAt && e.properties().fixAt.x === 100);
    expect(r3(left.verticesArr[0].point.x)).toBe(98.5);
    const d0 = await sfc(LIN(10, 0) + SHEET(20));
    expect(flat(d0).filter(e => e.properties().fixAt).length).toBe(0);
  });
  test('部分図 (1/100・30°) の中の寸法: 矢印の大きさは用紙のまま、向きは部分図の回転を受ける', async () => {
    const doc = await sfc(LIN(10) + F(20, "sfig_org_feature(\\'P\\','1')") +
      F(30, "sfig_locate_feature('1',\\'P\\','0.000000','0.000000','30.0000000000000','0.01000000000000','0.01000000000000')") + SHEET(40));
    const es = flat(doc);
    const c = Math.cos(Math.PI / 6), sn = Math.sin(Math.PI / 6);   // (100,50) は 1/100・30° で (cos30 − 0.5 sin30, sin30 + 0.5 cos30)
    const a = es.find(e => e instanceof CadPolyline && e.properties().fixAt && Math.abs(e.properties().fixAt.x - (c - 0.5 * sn)) < 1e-6)!;
    const v = a.verticesArr.map((x: any) => x.point);
    expect(r3(len(v[0], v[1]))).toBeCloseTo(r3(Math.hypot(1.5, 0.25)), 3);   // 縮尺 1/100 を受けない
    const ang = Math.atan2(v[0].y - v[1].y, v[0].x - v[1].x) * 180 / Math.PI;   // 羽根の向き: 寸法線の向き (30°) の近く
    expect(Math.abs(ang - 30)).toBeLessThan(10);
    const dl = es.find(e => e instanceof CadLine && !e.properties().fixAt && r3(len(e.startPt, e.endPt)) === 1);
    expect(dl).toBeTruthy();   // 寸法線 (長さ 100) は 1/100 で 1
  });
  test('角度寸法: 中心・半径・始角・終角は 5〜9 番目。矢印は円弧の端で接線の外向き', async () => {
    const ps = ["'1'", "'1'", "'1'", "'1'", q(0), q(0), q(10), q(0), q(90), "'0'", ...Array(6).fill(q(0)), "'0'", ...Array(6).fill(q(0)),
      "'6'", "'1'", q(10), q(0), q(0.2), "'6'", "'1'", q(0), q(10), q(0.2), ...TAIL('90', 7, 7)];
    const doc = await sfc(F(10, 'angular_dim_feature(' + ps.join(',') + ')') + SHEET(20));
    const es = flat(doc);
    const arc = es.find(e => e instanceof CadArc);
    expect([arc.centerPt.x, arc.centerPt.y, arc.r, arc.sa, arc.ea]).toEqual([0, 0, 10, 0, 90]);
    const s = es.filter(e => e instanceof CadSolid);
    expect(s.length).toBe(2);   // 6 = 塗った三角
    const at0 = s.find(x => x.properties().fixAt.x === 10)!;   // (10,0) の矢印は下 (角度の小さいほう) へ向く。羽根は上
    expect(at0.p2.y).toBeGreaterThan(0);
  });
  test('半径寸法: 寸法線は 5〜8 番目、矢印はその端', async () => {
    const ps = ["'1'", "'1'", "'1'", "'1'", q(0), q(0), q(30), q(40), "'9'", "'1'", q(30), q(40), q(0.2), ...TAIL('R=50', 15, 20)];
    const doc = await sfc(F(10, 'radius_dim_feature(' + ps.join(',') + ')') + SHEET(20));
    const es = flat(doc);
    expect(es.filter(e => e instanceof CadLine).map(l => [l.startPt.x, l.startPt.y, l.endPt.x, l.endPt.y])).toEqual([[0, 0, 30, 40]]);
    const a = es.find(e => e instanceof CadPolyline)!;
    expect([a.verticesArr[1].point.x, a.verticesArr[1].point.y]).toEqual([30, 40]);
    expect(es.find(e => e instanceof CadText).txt).toBe('R=50');
  });
  test('引出線・バルーン: 矢印は始めの頂点、文字は配置基点どおり、バルーンの円', async () => {
    const lab = ["'1'", "'1'", "'1'", "'1'", "'2'", "'(0,10)'", "'(0,0)'", "'6'", q(0.2), "'1'", "'1'", "\\'D13\\'", q(12), q(0), q(3.5), q(10.5), q(0), q(0), q(0), q(4), q(1)];
    const bal = ["'1'", "'1'", "'1'", "'1'", "'2'", "'(50,60)'", "'(0,0)'", q(65), q(0), q(5), "'6'", q(0.2), "'1'", "'1'", "\\'1\\'", q(65), q(0), q(3.5), q(1.75), q(0), q(0), q(0), q(5), q(1)];
    const doc = await sfc(F(10, 'label_feature(' + lab.join(',') + ')') + F(20, 'balloon_feature(' + bal.join(',') + ')') + SHEET(30));
    const es = flat(doc);
    const sol = es.filter(e => e instanceof CadSolid).map(s => [s.p1.x, s.p1.y]);
    expect(sol).toEqual([[0, 0], [50, 0]]);
    const ts = es.filter(e => e instanceof CadText);
    expect(ts.map(t => [t.txt, t.ha, t.va])).toEqual([['D13', 0, 2], ['1', 1, 2]]);
    expect(es.filter(e => e instanceof CadCircle).map(c => [c.centerPt.x, c.r])).toEqual([[65, 5]]);
  });
});

describe('点マーカ・文字・クロソイド・既定義シンボル', () => {
  test('点マーカ: dot は点、plus は 2.5 × 倍率の十字。部分図の縮尺を受けない', async () => {
    const doc = await sfc(F(10, "point_marker_feature('1','1','100','100','3','0','1')") + F(20, "point_marker_feature('1','1','5000','5000','4','45','2')") +
      F(30, "sfig_org_feature(\\'P\\','1')") + F(40, "sfig_locate_feature('1',\\'P\\','0','0','0','0.01','0.01')") + SHEET(50));
    const es = flat(doc);
    expect(es.filter(e => e instanceof CadPoint).length).toBe(1);
    const ls = es.filter(e => e instanceof CadLine);
    expect(ls.length).toBe(2);
    for (const l of ls) expect(r3(len(l.startPt, l.endPt))).toBe(5);   // 2.5 × 2
    expect(r3(ls[0].startPt.x + ls[0].endPt.x) / 2).toBe(50);   // 置き場所は縮尺を受ける
  });
  test('点マーカの形 (1 asterisk は 3 本、2 circle は φ2.5、6 triangle は閉じた 3 点、7 X は 2 本)', () => {
    const P = { layerName: '0', color: null, lineTypeName: '', lineWeightMm: 0.25 } as any;
    expect(SxfAnnot.marker(1, 0, 0, 0, 1, P).length).toBe(3);
    expect((SxfAnnot.marker(2, 0, 0, 0, 1, P)[0] as any).r).toBe(1.25);
    expect((SxfAnnot.marker(6, 0, 0, 0, 1, P)[0] as any).verticesArr.length).toBe(3);
    expect(SxfAnnot.marker(7, 0, 0, 0, 1, P).length).toBe(2);
  });
  test('文字: スラント角は斜体、フォントは定義の順の名前', async () => {
    const doc = await sfc(F(10, "text_font_feature(\\'ＭＳ ゴシック\\')") + F(20, "text_font_feature(\\'@ＭＳ 明朝\\')") +
      F(30, "text_string_feature('1','1','2',\\'あ\\','10','10','5','5','0','0','15','1','1')") + SHEET(40));
    const t = flat(doc).find(e => e instanceof CadText);
    expect([t.oblique, t.style]).toEqual([15, '@ＭＳ 明朝']);
    expect(doc._sxfCheck.some((n: any) => n.item === '文字配置')).toBe(true);   // 縦書きフォントで横書き
  });
  test('クロソイド: A = 100・L = 0〜100 の終わりは (97.53, 16.37)。時計廻りは右へ', async () => {
    const doc = await sfc(F(10, "clothoid_feature('1','1','1','1','0','0','100','0','0','0','100')") + F(20, "clothoid_feature('1','1','1','1','0','0','100','1','90','0','100')") + SHEET(30));
    const [a, b] = flat(doc).filter(e => e instanceof CadPolyline);
    const ea = a.verticesArr[a.verticesArr.length - 1].point;
    expect(ea.x).toBeCloseTo(97.53, 1); expect(ea.y).toBeCloseTo(16.37, 1);   // x = L − L⁵/40A⁴…、y = L³/6A² − L⁷/336A⁶…
    const eb = b.verticesArr[b.verticesArr.length - 1].point;   // 90° 向き・時計廻り: 上へ進み右へ曲がる
    expect(eb.y).toBeCloseTo(97.53, 1); expect(eb.x).toBeCloseTo(16.37, 1);
  });
  test('既定義シンボル: 形を描けないので、名前を配置点の中央に小さな文字で置く (実装規約 1-10)', async () => {
    const doc = await sfc(F(10, "externally_defined_symbol_feature('1','1','2',\\'発電所\\','30','40','0','1')") + SHEET(20));
    const t = flat(doc).find(e => e instanceof CadText);
    expect([t.txt, t.pos.x, t.pos.y, t.ha, t.va]).toEqual(['発電所', 30, 40, 1, 2]);
  });
});

describe('ハッチング (フィーチャ仕様編・共通既定義要素編 1-5・1-6・実装規約 1-7)', () => {
  // 【変更 0.10971】塗り・ハッチングの組み立ては部品 (rust/kernels/src/sxf_feat.rs) に移したので、外形 (複合曲線 1 番) と一緒に図面にして確かめる
  const SQ = [[0, 0, 100, 0], [100, 0, 100, 100], [100, 100, 0, 100], [0, 100, 0, 0]].map((v, i) => F(10 + i * 10, `line_feature('1','1','1','1',${v.map(q).join(',')})`)).join('')
    + F(50, "composite_curve_org_feature('1','1','1','0')");
  const hatch = async (s: string) => (await sfc(SQ + F(60, s))).entities();
  test('ユーザ定義: 線の組ごとに色・線種・通過点・間隔・角度', async () => {
    const es = (await hatch("fill_area_style_hatching_feature('6','2','(2,2,5,10,20,3.000000,45)','(9,1,1,0,0,5,90)','1','0','()')")).filter((e: unknown) => e instanceof CadHatch) as CadHatch[];
    expect(es.length).toBe(2);
    expect(es[0].patLines![0]).toMatchObject({ a: 45, x: 10, y: 20, dash: [6, -1.5] });
    expect(r3(Math.hypot(es[0].patLines![0].dx, es[0].patLines![0].dy))).toBe(3);
    expect(es[0].patPaper).toBe(true);
    expect(es[1].properties().color.r).toBe(192);   // 9 = 牡丹 (192,0,128)
  });
  test('Area_control は描かない', async () => {
    expect(await hatch("externally_defined_hatch_feature('1',\\'Area_control\\','1','0','()')")).toEqual([]);
  });
  test('パターン (馬踏み): シンボルを並べ、外形の中だけ線分を残す', async () => {
    const es = await hatch("fill_area_style_tiles_feature('1',\\'sxf_hatch_style_7_symbol\\','1','0','0','50','0','50','90','0.25','0.25','0','1','0','()')");
    expect(es.length).toBeGreaterThan(10);
    for (const l of es as CadLine[]) for (const p of [l.startPt, l.endPt]) { expect(p.x).toBeGreaterThanOrEqual(-1e-9); expect(p.x).toBeLessThanOrEqual(100 + 1e-9); }
    // 名前の分からないシンボルは外形だけ
    const u = await hatch("fill_area_style_tiles_feature('1',\\'abc\\','1','0','0','10','0','10','90','1','1','0','1','0','()')");
    expect(u.length).toBe(1); expect(u[0]).toBeInstanceOf(CadPolyline);
  });
});

describe('表示の順・配置のレイヤ (実装規約 2-1・要件書 1-3)', () => {
  test('SFC は定義の順に描く印を持つ', async () => {
    expect((await sfc(SHEET(10)))._sxfOrder).toBe(true);
  });
  test('入れ子の配置で展開した図形に、配置のレイヤを控える', async () => {
    const doc = await sfc(F(1, "layer_feature(\\'A\\','1')") + F(2, "layer_feature(\\'B\\','1')") +
      F(10, "line_feature('1','1','1','1','0','0','10','0')") + F(20, "sfig_org_feature(\\'G\\','3')") +
      F(30, "sfig_locate_feature('2',\\'G\\','0','0','0','1','1')") + F(40, "sfig_org_feature(\\'P\\','1')") +
      F(50, "sfig_locate_feature('1',\\'P\\','0','0','0','1','1')") + F(60, "drawing_sheet_feature(\\'s\\','3','1','420','297')"));
    const own = new WeakMap<any, string[]>();
    DocumentPostProcessor.owners = own;
    let out: any[];
    try { const top = doc.entities()[0]; out = DocumentPostProcessor.transformInsertEntities(top, doc.blocks()[top.blockName()], doc.blocks(), 0); } finally { DocumentPostProcessor.owners = null; }
    expect(own.get(out[0])).toEqual(['B']);   // 内側の配置のレイヤ (外側は描く側が足す)
  });
});

describe('図面確認 (要件書 表 2)', () => {
  test('用紙が無い・レイヤ名・版', async () => {
    const doc = await sfc(F(10, "layer_feature(\\'壁\\','1'))") + F(20, "line_feature('1','1','1','1','0','0','10','0')"));
    const items = doc._sxfCheck.map((n: any) => n.item);
    expect(items).toContain('用紙');
    expect(items).toContain('SXF の版');
    expect(doc._sxfCheck.find((n: any) => n.item === 'SXF の版').text).toBe('Ver.3.1');
  });
  test('A 判の判定・縦長・用紙外図形・文字の大きさ・重複', async () => {
    const f = SxfCheck.atParse({ sheetSeen: true, sheetType: 9, orient: 0, sheetW: 296, sheetH: 421, layers: ['D-STR', 'abc'], userColors: 0, userFonts: [], userWidths: [], usedWidths: [0.13, 0.25, 0.5], vertHoriz: 0, nonJis: 0, version: '3.1' });
    expect(f.find(n => n.item === '図面の大きさ')!.text).toMatch(/^A3/);
    expect(f.some(n => n.item === '図面の正位')).toBe(true);
    expect(f.find(n => n.item === 'レイヤ名')!.text).toContain('abc');
    const P = (l: string) => ({ layerName: l, color: { r: 0, g: 0, b: 0 }, lineTypeName: '', lineWeightMm: 0.25 }) as any;
    const L = (x: number) => new CadLine({ x, y: 0 } as any, { x: x + 10, y: 0 } as any, P('D-STR'));
    const t = new CadText({ x: 5, y: 5 } as any, 0.3, 'a', 0, 1, '', 0, 0, null, false, P('D-STR'));
    const g = SxfCheck.afterLayout([L(0), L(0), L(500), t], 420, 297);
    expect(g.map(n => n.item)).toEqual(['用紙外図形', '重複図形', '文字の大きさ', '輪郭線']);   // 0.1096 から輪郭線 (TTL レイヤが無い) も出る
  });
});

describe('P21 (AP202)', () => {
  test('端末記号・点マーカの名前は SFC の番号にあたる', () => {
    expect(P21Ap202Parser.TERMINATORS['open arrow']).toBe(9);
    expect(P21Ap202Parser.TERMINATORS['filled arrow']).toBe(6);
    expect(P21Ap202Parser.MARKERS['dot']).toBe(3);
  });
  // 国土交通省の SXF 見本 (同じ図面の SFC と P21 (AP202))。QD_SXF_SAMPLES に <名前>SFC・<名前>P21 のフォルダを置く
  const DIR = process.env.QD_SXF_SAMPLES || '';
  const names = DIR && fs.existsSync(DIR) ? fs.readdirSync(DIR).filter(d => /SFC$/.test(d)).map(d => d.slice(0, -3)).filter(n => fs.existsSync(path.join(DIR, n + 'P21'))) : [];
  test.skipIf(!names.length)('見本: SFC と P21 で図形の種類ごとの数と、用紙に固定した記号 (矢印・点マーカ) の数が同じ', async () => {
    const count = (doc: any) => { const c: Record<string, number> = {}; for (const e of flat(doc)) { const k = e.constructor.name + (e.properties().fixAt ? '*' : ''); c[k] = (c[k] || 0) + 1; } delete c.CadText; return c; };
    const rd = (p: string) => { const u = fs.readFileSync(p); return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer; };
    for (const n of names) {
      const s = await SfcReader.parse(rd(path.join(DIR, n + 'SFC', n + '.SFC')), n + '.SFC');
      const p = await P21Reader.parse(rd(path.join(DIR, n + 'P21', n + '.P21')), n + '.P21');
      expect([n, count(p)]).toEqual([n, count(s)]);
    }
  }, 300000);
});
