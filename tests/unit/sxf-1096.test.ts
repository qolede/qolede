// 0.1096 SXF の図面確認を CAD 製図基準 R7.12・SXF 表示機能及び確認機能要件書 (案) R7.12 に合わせた所の試験。
// レイヤ名 (1-5-7・要件書 5-2 (1))、正位の文 (1-4-2)、輪郭線と余白 (表 1-2・要件書 5-2 (7)(8))、AP202 の P21 の図面確認
import { describe, expect, test } from 'vitest';
import { CadInsert, CadLine, CadPolyline, CadText, DocumentPostProcessor, P21Reader, Point2D, SxfCheck } from '../../src/cad-engine/index';

const enc = (s: string) => { const u = new TextEncoder().encode(s); return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer; };
const P = (l: string, w = 1.4, lt = 'CONTINUOUS') => ({ layerName: l, color: { r: 0, g: 0, b: 0 }, lineTypeName: lt, lineWeightMm: w }) as any;
const rect = (x0: number, y0: number, x1: number, y1: number, p: any) => new CadPolyline([x0, y0, x1, y0, x1, y1, x0, y1].reduce((a: any[], _v, i, arr) => (i % 2 ? a : [...a, new CadPolyline.Vertex(new Point2D(arr[i], arr[i + 1]))]), []), true, p);
const facts = (layers: string[], w = 841, h = 594) => ({ sheetSeen: true, sheetType: 1, orient: 1, sheetW: w, sheetH: h, layers, userColors: 0, userFonts: [], userWidths: [], usedWidths: [0.35], vertHoriz: 0, nonJis: 0, version: '3.1' });

// 【変更 0.13005】名前 1 つ・輪郭線だけの確かめは部品 (sxf_check.rs) の中になったので、図面確認の文から取り出して見る
const nameProblem = (n: string) => { const t = SxfCheck.atParse(facts([n])).find(x => x.item === 'レイヤ名')?.text; return t === undefined ? '' : t.slice(t.indexOf(n) + n.length); };
const outline = (ents: any[], w: number, h: number) => SxfCheck.afterLayout(ents, w, h).filter(n => n.item === '輪郭線' || n.item === '余白');

describe('レイヤ名 (CAD 製図基準 R7.12 の 1-5-7)', () => {
  test('R7.12 の形は合格: 日本語のユーザ定義領域・省略・旧形式の作図要素・電気の 4 字', () => {
    for (const n of ['D-STR-A1橋台', 'D-STR', 'C-ORD-指示事項', 'D-BGD-HICN', 'D-STR-STR1-床版', 'D-ELEC-CABL', 'M-TTL', 'S-SUV-基準点'])
      expect([n, nameProblem(n)]).toEqual([n, '']);
  });
  test('合わない名前には理由', () => {
    expect(nameProblem('壁')).toMatch(/ハイフン/);
    expect(nameProblem('X-STR')).toMatch(/責任主体/);
    expect(nameProblem('D-st')).toMatch(/図面オブジェクト/);
    expect(nameProblem('D-STR-abc')).toMatch(/半角英数大文字/);
    expect(nameProblem('D-STR-ｶﾅ')).toMatch(/半角英数大文字/);
    expect(nameProblem('D-STR-')).toMatch(/空/);
    expect(nameProblem('D-STR-' + 'あ'.repeat(125))).toBe('');
    expect(nameProblem('D-STR-' + 'あ'.repeat(126))).toMatch(/250/);
  });
  test('atParse: 新しい形には警告を出さず、SUV のレイヤは対象外', () => {
    const ok = SxfCheck.atParse(facts(['D-STR-A1橋台', 'D-TTL', 'D-SUV-xyz']));
    expect(ok.some(n => n.item === 'レイヤ名')).toBe(false);
    const ng = SxfCheck.atParse(facts(['D-STR-a']));
    expect(ng.find(n => n.item === 'レイヤ名')!.text).toContain('D-STR-a (');
  });
  test('縦長は協議で認められる旨を添える', () => {
    const f = SxfCheck.atParse(facts(['D-STR'], 594, 841));
    expect(f.find(n => n.item === '図面の正位')!.text).toMatch(/協議/);
  });
});

describe('輪郭線と余白 (要件書 5-2 (7)(8))', () => {
  test('A1: 1.4 mm の実線・余白 20 mm なら合格 (info)', () => {
    const g = outline([rect(20, 20, 821, 574, P('D-TTL'))], 841, 594);
    expect(g.map(n => [n.item, n.level])).toEqual([['輪郭線', 'info'], ['余白', 'info']]);
  });
  test('A1: 太さが違う・余白が狭いと警告。4 本の線分でもよい', () => {
    const L = (x1: number, y1: number, x2: number, y2: number) => new CadLine(new Point2D(x1, y1), new Point2D(x2, y2), P('D-TTL', 0.7));
    const g = outline([L(10, 10, 831, 10), L(831, 10, 831, 584), L(831, 584, 10, 584), L(10, 584, 10, 10)], 841, 594);
    expect(g.find(n => n.item === '輪郭線')!.level).toBe('warn');
    expect(g.find(n => n.item === '輪郭線')!.text).toContain('1.4 mm');
    expect(g.find(n => n.item === '余白')!.level).toBe('warn');
  });
  test('A1 以外は太さと余白を判定しない。実線でなければ警告', () => {
    const g = outline([rect(5, 5, 415, 292, P('D-TTL', 0.25))], 420, 297);
    expect(g.map(n => n.level)).toEqual(['info', 'info']);
    const d = outline([rect(10, 10, 410, 287, P('D-TTL', 0.7, 'DASHED'))], 420, 297);
    expect(d[0].level).toBe('warn');
  });
  test('TTL レイヤが無い・長方形が無いと警告。内側の小さな枠は輪郭線にしない', () => {
    expect(outline([rect(20, 20, 821, 574, P('D-STR'))], 841, 594)[0].text).toMatch(/TTL レイヤがありません/);
    expect(outline([rect(600, 20, 821, 100, P('D-TTL'))], 841, 594)[0].text).toMatch(/見つかりません/);
    const g = outline([rect(20, 20, 821, 574, P('D-TTL')), rect(600, 20, 821, 100, P('D-TTL'))], 841, 594);
    expect(g[0].level).toBe('info');
  });
});

describe('AP202 の P21 の図面確認', () => {
  const p21 = (body: string) => P21Reader.parse(enc(`ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('SCADEC level2 AP202_mode'),'2;1');\nFILE_NAME('a.p21','t',(''),(''),'SCADEC_API_Ver3.30$$3.1','t','');\nFILE_SCHEMA(('ASSOCIATIVE_DRAUGHTING'));\nENDSEC;\nDATA;\n${body}\nENDSEC;\nEND-ISO-10303-21;\n`), 'a.p21');
  test('用紙・レイヤ名・版・ユーザ定義色を確かめる', async () => {
    const doc: any = await p21("#1=CARTESIAN_POINT('',(0.,0.));\n#2=CARTESIAN_POINT('',(10.,0.));\n#3=POLYLINE('',(#1,#2));\n#4=PRESENTATION_LAYER_ASSIGNMENT('dimen','',(#3));\n" +
      "#5=COLOUR_RGB('$$SXF_red',1.,0.,0.);\n#6=COLOUR_RGB('mine',0.5,0.5,0.5);\n#7=PLANAR_BOX('',420.,297.,#8);\n#8=AXIS2_PLACEMENT_2D('',#1,$);\n");
    const items = doc._sxfCheck.map((n: any) => n.item);
    expect(items).toEqual(expect.arrayContaining(['図面の大きさ', 'レイヤ名', '色', 'SXF の版']));
    expect(doc._sxfCheck.find((n: any) => n.item === '図面の大きさ').text).toMatch(/^A3/);
    expect(doc._sxfCheck.find((n: any) => n.item === '色').text).toContain('1 個');
  });
});

describe('AP202 の P21 の置き方 (0.1096 の直し)', () => {
  const p21 = (body: string) => P21Reader.parse(enc(`ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('SCADEC level2 AP202_mode'),'2;1');\nFILE_NAME('a.p21','t',(''),(''),'SCADEC_API_Ver3.30$$3.1','t','');\nFILE_SCHEMA(('ASSOCIATIVE_DRAUGHTING'));\nENDSEC;\nDATA;\n${body}\nENDSEC;\nEND-ISO-10303-21;\n`), 'a.p21');
  const flat = (doc: any): any[] => { const out: any[] = []; const walk = (es: any[], d: number) => { for (const e of es) { if (e instanceof CadInsert) { const b = doc.blocks()[e.blockName()]; if (b && d < 8) walk(DocumentPostProcessor.transformInsertEntities(e, b, doc.blocks(), d), d + 1); } else out.push(e); } }; walk(doc.entities(), 0); return out; };
  const NUL = "#90=PRESENTATION_STYLE_ASSIGNMENT((NULL_STYLE(.NULL.)));\n";
  test('文字の配置基点を名前 $$SXF_<行> <列> から読み、書き手のずらしを戻す', async () => {
    const doc: any = await p21(NUL + "#10=CARTESIAN_POINT('',(100.,50.));\n#11=DIRECTION('',(1.,0.));\n#12=AXIS2_PLACEMENT_2D('',#10,#11);\n#13=PLANAR_EXTENT('',20.,4.);\n" +
      "#14=TEXT_LITERAL_WITH_EXTENT('$$SXF_topline centre','AB',#12,'baseline left',.RIGHT.,#15,#13);\n#20=(ANNOTATION_OCCURRENCE()ANNOTATION_TEXT_OCCURRENCE()STYLED_ITEM((#90),#14));\n" +
      "#24=TEXT_LITERAL_WITH_EXTENT('$$SXF_baseline left','CD',#12,'baseline left',.RIGHT.,#15,#13);\n#30=(ANNOTATION_OCCURRENCE()ANNOTATION_TEXT_OCCURRENCE()STYLED_ITEM((#90),#24));\n" +
      "#34=TEXT_LITERAL_WITH_EXTENT('$$SXF_middleline right','EF',#12,'baseline left',.RIGHT.,#15,#13);\n#40=(ANNOTATION_OCCURRENCE()ANNOTATION_TEXT_OCCURRENCE()STYLED_ITEM((#90),#34));\n");
    const t = (s: string) => flat(doc).find(e => e instanceof CadText && e.text() === s);
    expect([t('AB').alignPt.x, t('AB').alignPt.y, t('AB').ha, t('AB').va]).toEqual([100, 54, 1, 3]);   // 上・中央: 高さ 1 つ上
    expect([t('CD').alignPt.x, t('CD').alignPt.y, t('CD').ha, t('CD').va]).toEqual([100, 48, 0, 1]);   // 下・左: 高さの半分下 (0.872 と同じ)
    expect([t('EF').alignPt.y, t('EF').ha, t('EF').va]).toEqual([52, 2, 2]);                           // 中・右: 高さの半分上
  });
  test('引出線の端末記号は、置き方の向きの逆を向く (寸法の端末記号はそのまま)', async () => {
    const sym = (id: number, kind: string) => `#${id}=CARTESIAN_POINT('',(0.,0.));\n#${id + 1}=DIRECTION('',(0.,1.));\n#${id + 2}=AXIS2_PLACEMENT_2D('',#${id},#${id + 1});\n` +
      `#${id + 3}=SYMBOL_TARGET('',#${id + 2},0.26666666666666,0.26666666666666);\n#${id + 4}=PRE_DEFINED_TERMINATOR_SYMBOL('open arrow');\n#${id + 5}=DEFINED_SYMBOL('',#${id + 4},#${id + 3});\n` +
      `#${id + 6}=(ANNOTATION_OCCURRENCE()ANNOTATION_SYMBOL_OCCURRENCE()${kind}()STYLED_ITEM((#90),#${id + 5}));\n`;
    const lead: any = await p21(NUL + sym(10, 'LEADER_TERMINATOR'));
    const dim: any = await p21(NUL + sym(10, 'DIMENSION_CURVE_TERMINATOR'));
    const ext = (doc: any) => { let lo = Infinity, hi = -Infinity; for (const e of flat(doc)) { const b = e.bounds(); lo = Math.min(lo, b.minY); hi = Math.max(hi, b.maxY); } return [lo, hi]; };
    const [l0, l1] = ext(lead), [d0, d1] = ext(dim);
    expect(l1 - l0).toBeGreaterThan(1);
    expect(Math.sign(l0 + l1)).toBe(-Math.sign(d0 + d1));   // 逆の側に開く
  });
  test('部分図の中の作図グループは部分図の倍率で置き、同じグループの 2 か所目も描く', async () => {
    const doc: any = await p21(NUL +
      // グループ G (モデル座標の線 1 本)
      "#1=CARTESIAN_POINT('',(0.,0.));\n#2=CARTESIAN_POINT('',(1000.,0.));\n#3=POLYLINE('',(#1,#2));\n#4=(ANNOTATION_CURVE_OCCURRENCE()ANNOTATION_OCCURRENCE()STYLED_ITEM((#90),#3));\n" +
      "#5=AXIS2_PLACEMENT_2D('',#1,$);\n#6=DRAUGHTING_SUBFIGURE_REPRESENTATION('$$SXF_G_g',(#4,#5),#99);\n#7=SYMBOL_REPRESENTATION_MAP(#5,#6);\n" +
      // 部分図 F の中に G を 2 か所 (0,0)・(0,2000)
      "#8=SYMBOL_TARGET('',#5,1.,1.);\n#9=(ANNOTATION_SYMBOL()MAPPED_ITEM(#7,#8)REPRESENTATION_ITEM(''));\n#10=(ANNOTATION_OCCURRENCE()ANNOTATION_SUBFIGURE_OCCURRENCE()STYLED_ITEM((#90),#9));\n" +
      "#11=CARTESIAN_POINT('',(0.,2000.));\n#12=AXIS2_PLACEMENT_2D('',#11,$);\n#13=SYMBOL_TARGET('',#12,1.,1.);\n#14=(ANNOTATION_SYMBOL()MAPPED_ITEM(#7,#13)REPRESENTATION_ITEM(''));\n#15=(ANNOTATION_OCCURRENCE()ANNOTATION_SUBFIGURE_OCCURRENCE()STYLED_ITEM((#90),#14));\n" +
      "#16=DRAUGHTING_SUBFIGURE_REPRESENTATION('$$SXF_FM_f',(#10,#15,#5),#99);\n#17=SYMBOL_REPRESENTATION_MAP(#5,#16);\n" +
      // F を用紙の (100,100) に 1/100 で
      "#18=CARTESIAN_POINT('',(100.,100.));\n#19=AXIS2_PLACEMENT_2D('',#18,$);\n#20=SYMBOL_TARGET('',#19,0.01,0.01);\n#21=(ANNOTATION_SYMBOL()MAPPED_ITEM(#17,#20)REPRESENTATION_ITEM(''));\n#22=(ANNOTATION_OCCURRENCE()ANNOTATION_SUBFIGURE_OCCURRENCE()STYLED_ITEM((#90),#21));\n");
    const bs = flat(doc).map(e => e.bounds()).map((b: any) => [b.minX, b.minY, b.maxX, b.maxY].map(v => Math.round(v * 1000) / 1000));
    expect(bs.sort()).toEqual([[100, 100, 110, 100], [100, 120, 110, 120]]);
  });
});
