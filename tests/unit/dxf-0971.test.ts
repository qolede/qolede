// 【追加 0.971】DXF の仕様書 (AutoCAD 2012 DXF Reference・R12 DXF Reference・2018 のオンラインの DXF Reference) と突き合わせた直しと、
//   0.970 まで描かなかった図形の試験
import { describe, expect, test } from 'vitest';
import { CadArc, CadCircle, CadEllipse, CadHatch, CadInsert, CadLine, CadMtext, CadPolyline, CadSolid, CadSpline, CadText, CadWipeout, CadXline, DxfReader, Point2D } from '../../src/cad-engine/index';
import { DwgHelpers } from '../../src/cad-engine/dwg/helpers';
import { annotArrow, annotRawColor, buildTolerance } from '../../src/cad-engine/common/annot';

const ascii = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer;
const sec = (name: string, body: string[]) => ['0', 'SECTION', '2', name, ...body, '0', 'ENDSEC'];
const file = (ents: string[], header: string[] = []) =>
  ascii([...(header.length ? sec('HEADER', header) : []), ...sec('ENTITIES', ents), '0', 'EOF', ''].join('\n'));
const parse = (ents: string[], header: string[] = []) => DxfReader.parse(file(ents, header), 'a.dxf');
const ents = async (e: string[], header: string[] = []) => (await parse(e, header)).entities();
const P = (x: number, y: number) => new Point2D(x, y);

describe('ファイルの形 (仕様書「Binary DXF Files」「ASCII Control Characters in DXF Files」)', () => {
  test('R14 より前のバイナリ DXF (群コードが 1 バイト) を読む', async () => {
    const out: number[] = [];
    const str = (s: string) => { for (const c of s) out.push(c.charCodeAt(0)); out.push(0); };
    const dbl = (v: number) => out.push(...new Uint8Array(new Float64Array([v]).buffer));
    const g = (c: number) => out.push(c);
    str('AutoCAD Binary DXF\r\n\x1a'.slice(0, 21));   // 21 文字 + NUL = 22 バイトの見出し
    g(0); str('SECTION'); g(2); str('ENTITIES');
    g(0); str('LINE'); g(8); str('0'); g(10); dbl(1); g(20); dbl(2); g(11); dbl(3); g(21); dbl(4);
    g(0); str('ENDSEC'); g(0); str('EOF');
    const doc = await DxfReader.parse(new Uint8Array(out).buffer, 'a.dxf');
    const l = doc.entities().find(e => e instanceof CadLine) as CadLine;
    expect(l).toBeTruthy();
    expect([l.startPt.x, l.startPt.y, l.endPt.x, l.endPt.y]).toEqual([1, 2, 3, 4]);
  });
  test('999 の注釈を読み飛ばし、文字の ^J は改行、"^ " は ^ にする', async () => {
    const e = await ents(['999', 'comment', '0', 'TEXT', '8', '0', '10', '0', '20', '0', '40', '1', '1', 'A^JB^ C']);
    const t = e.find(x => x instanceof CadText) as CadText;
    expect(t.txt).toBe('A\nB^C');
  });
  test('102 の組 ({ACAD_REACTORS など) の中の群コードは図形の値にしない', async () => {
    const e = await ents(['0', 'CIRCLE', '102', '{ACAD_XDICTIONARY', '10', '99', '102', '}', '8', '0', '10', '5', '20', '6', '40', '2']);
    const c = e.find(x => x instanceof CadCircle) as CadCircle;
    expect([c.centerPt.x, c.centerPt.y]).toEqual([5, 6]);
  });
});

describe('座標系 (仕様書「Object Coordinate Systems (OCS)」「Arbitrary Axis Algorithm」)', () => {
  test('任意軸のアルゴリズムの X・Y 軸 (参照の実装の値)', () => {
    const m = DxfReader.ocsMatrix(0.6, 0, 0.8);
    expect(m.a).toBeCloseTo(0, 12); expect(m.c).toBeCloseTo(1, 12);                       // Ax = (0, 1, 0)
    expect(m.b).toBeCloseTo(-0.8, 9); expect(m.d).toBeCloseTo(0, 9);   // Ay = (-0.8, 0, 0.6)
    const n = Math.sqrt(3), q = DxfReader.ocsMatrix(1 / n, 1 / n, 1 / n);
    expect(q.a).toBeCloseTo(-0.707107, 5); expect(q.c).toBeCloseTo(0.707107, 5);
    expect(q.b).toBeCloseTo(-0.408248, 5); expect(q.d).toBeCloseTo(-0.408248, 5);
    const z = DxfReader.ocsMatrix(0.01, 0.005, 1);             // Z に近いときは Wy × N
    expect(z.a).toBeCloseTo(0.99995, 5); expect(z.d).toBeCloseTo(0.999988, 5);
  });
  test('傾いた押し出しの円は、図面の XY に投影した楕円になる (標高 30 も足す)', async () => {
    const e = await ents(['0', 'CIRCLE', '8', '0', '10', '2', '20', '3', '30', '5', '40', '1', '210', '0.6', '220', '0', '230', '0.8']);
    const el = e.find(x => x instanceof CadEllipse) as CadEllipse;
    expect(el).toBeTruthy();
    expect(el.centerPt.x).toBeCloseTo(0.6, 9); expect(el.centerPt.y).toBeCloseTo(2, 9);
    expect(Math.hypot(el.majorEnd.x, el.majorEnd.y)).toBeCloseTo(1, 9);
    expect(el.ratioVal).toBeCloseTo(0.8, 9);
  });
  test('(0,0,-1) の円弧は今までどおり左右の鏡像', async () => {
    const e = await ents(['0', 'ARC', '8', '0', '10', '2', '20', '3', '40', '1', '50', '0', '51', '90', '230', '-1']);
    const a = e.find(x => x instanceof CadArc) as CadArc;
    expect([a.centerPt.x, a.centerPt.y, a.sa, a.ea]).toEqual([-2, 3, 90, 180]);
  });
  test('LEADER の頂点は WCS なので、押し出しが (0,0,-1) でも裏返さない', async () => {
    const e = await ents(['0', 'LEADER', '8', '0', '71', '0', '76', '2', '10', '1', '20', '1', '10', '5', '20', '3', '230', '-1']);
    const l = e.find(x => x instanceof CadPolyline) as CadPolyline;
    expect(l.verticesArr[0].point.x).toBe(1);
  });
  test('SOLID の 4 点目 (13) が無いときは 3 点目と同じ', async () => {
    const e = await ents(['0', 'SOLID', '8', '0', '10', '0', '20', '0', '11', '1', '21', '0', '12', '0', '22', '1']);
    const s = e.find(x => x instanceof CadSolid) as CadSolid;
    expect([s.p4.x, s.p4.y]).toEqual([0, 1]);
  });
});

describe('文字', () => {
  test('MTEXT の向きは 50 と 11/21 の後に書かれた方', async () => {
    const e = await ents(['0', 'MTEXT', '8', '0', '10', '0', '20', '0', '40', '1', '1', 'A', '50', '0.5', '11', '0', '21', '1']);
    const m = e.find(x => x instanceof CadMtext) as any;
    expect(m.rot ?? m.rotation()).toBeCloseTo(90, 6);
  });
  test('TEXT の斜体の角度 (51) を持つ', async () => {
    const e = await ents(['0', 'TEXT', '8', '0', '10', '0', '20', '0', '40', '1', '1', 'A', '51', '15']);
    expect((e.find(x => x instanceof CadText) as CadText).oblique).toBe(15);
  });
  test('$ATTMODE が 0 なら属性を描かない', async () => {
    const a = ['0', 'ATTRIB', '8', '0', '10', '0', '20', '0', '40', '1', '1', 'V', '2', 'TAG', '70', '0'];
    expect((await ents(a)).some(x => x instanceof CadText)).toBe(true);
    expect((await ents(a, ['9', '$ATTMODE', '70', '0'])).some(x => x instanceof CadText)).toBe(false);
  });
  test('ブロックの外の ATTDEF は名札を出す', async () => {
    const e = await ents(['0', 'ATTDEF', '8', '0', '10', '0', '20', '0', '40', '1', '1', 'DEF', '3', 'Prompt', '2', 'TAG', '70', '0']);
    expect((e.find(x => x instanceof CadText) as CadText).txt).toBe('TAG');
  });
  test('MTEXT の背景の塗り (90 の 1) は色の塗りつぶしを文字の下に足す', async () => {
    const e = await ents(['0', 'MTEXT', '8', '0', '10', '0', '20', '0', '40', '1', '41', '10', '71', '1', '1', 'A', '90', '1', '63', '3', '45', '1.5']);
    const i = e.findIndex(x => x instanceof CadHatch), j = e.findIndex(x => x instanceof CadMtext);
    expect(i).toBeGreaterThanOrEqual(0);
    expect(i).toBeLessThan(j);
  });
});

describe('0.970 まで描かなかった図形', () => {
  test('XLINE・RAY', async () => {
    const e = await ents(['0', 'XLINE', '8', '0', '10', '1', '20', '2', '11', '1', '21', '0', '0', 'RAY', '8', '0', '10', '0', '20', '0', '11', '0', '21', '1']);
    const x = e.filter(v => v instanceof CadXline) as CadXline[];
    expect(x.map(v => v.ray)).toEqual([false, true]);
    expect([x[0].base.x, x[0].base.y, x[0].dir.x]).toEqual([1, 2, 1]);
  });
  test('WIPEOUT は切り抜きの形 (U・V と 14 の点) で覆う', async () => {
    const e = await ents(['0', 'WIPEOUT', '8', '0', '10', '-0.5', '20', '-0.5', '11', '10', '21', '0', '12', '0', '22', '10', '13', '1', '23', '1',
      '70', '7', '280', '1', '71', '1', '91', '2', '14', '-0.5', '24', '-0.5', '14', '0.5', '24', '0.5']);
    const w = e.find(v => v instanceof CadWipeout) as CadWipeout;
    expect(w).toBeTruthy();
    const xs = w.boundary.map(q => q.x), ys = w.boundary.map(q => q.y);
    expect(Math.min(...xs)).toBeCloseTo(-0.5, 6); expect(Math.max(...xs)).toBeCloseTo(9.5, 6);
    expect(Math.min(...ys)).toBeCloseTo(-0.5, 6); expect(Math.max(...ys)).toBeCloseTo(9.5, 6);
  });
  test('TOLERANCE は枠と文字 (%%v で枠を分け、{\\Fgdt;j} は記号)', () => {
    const out = buildTolerance('{\\Fgdt;j}%%v0.1%%vA', P(0, 0), P(1, 0), 2.5, 0.625, {} as any);
    const texts = out.filter(v => v instanceof CadText) as CadText[];
    expect(texts.length).toBe(3);
    expect(texts[0].txt).toBe('⌖');
    expect(texts.map(t => t.txt).slice(1)).toEqual(['0.1', 'A']);
    expect(out.some(v => v instanceof CadPolyline)).toBe(true);
  });
  test('HELIX はスプラインの部分 (AcDbSpline) を描く', async () => {
    const e = await ents(['0', 'HELIX', '8', '0', '100', 'AcDbSpline', '70', '8', '71', '3', '72', '8', '73', '4', '74', '0',
      '40', '0', '40', '0', '40', '0', '40', '0', '40', '1', '40', '1', '40', '1', '40', '1',
      '10', '0', '20', '0', '30', '0', '10', '1', '20', '1', '30', '0', '10', '2', '20', '0', '30', '0', '10', '3', '20', '1', '30', '0',
      '100', 'AcDbHelix', '90', '29', '91', '63', '10', '0', '20', '0', '30', '0', '11', '1', '21', '0', '31', '0', '40', '1', '41', '1', '42', '1', '290', '1', '280', '1']);
    expect(e.some(v => v instanceof CadSpline)).toBe(true);
  });
  test('ACAD_TABLE は表のブロック (2) を 10 に平行移動して置く', async () => {
    const e = await ents(['0', 'ACAD_TABLE', '8', '0', '2', '*T1', '10', '3', '20', '4', '11', '1', '21', '0']);
    const i = e.find(v => v instanceof CadInsert) as CadInsert;
    expect(i.blockName()).toBe('*T1');
    expect([i.pos.x, i.pos.y, i.sx, i.sy, i.rot]).toEqual([3, 4, 1, 1, 0]);
  });
  test('LEADER の 72 = 1 はスプライン、71 = 1 は矢印を足す', async () => {
    const e = await ents(['0', 'LEADER', '8', '0', '71', '1', '72', '1', '76', '3', '10', '0', '20', '0', '10', '5', '20', '5', '10', '10', '20', '0']);
    expect(e.some(v => v instanceof CadSpline)).toBe(true);
    expect(e.some(v => v instanceof CadSolid)).toBe(true);
  });
  test('HATCH のグラデーション (450 = 1) は最初の色 (421) で塗る', async () => {
    const e = await ents(['0', 'HATCH', '8', '0', '2', 'SOLID', '70', '1', '71', '0', '91', '1', '92', '1', '93', '3',
      '72', '1', '10', '0', '20', '0', '11', '1', '21', '0', '72', '1', '10', '1', '20', '0', '11', '0', '21', '1', '72', '1', '10', '0', '20', '1', '11', '0', '21', '0',
      '97', '0', '75', '0', '76', '1', '98', '0', '450', '1', '451', '0', '452', '0', '453', '2', '460', '0', '461', '0', '462', '0', '463', '0', '63', '5', '421', '16711680', '463', '1', '63', '2', '421', '65280', '470', 'LINEAR']);
    const h = e.find(v => v instanceof CadHatch) as CadHatch;
    const c: any = h._props.color;
    expect(c && (c.rgb ?? c.trueColor ?? c.r)).toBeDefined();
  });
});

describe('共通の部品', () => {
  test('annotRawColor: 0xC2 は RGB、0xC3 は色番号、それ以外は無し', () => {
    expect(annotRawColor(0xC2FF0000)).toBeTruthy();
    expect(annotRawColor(0xC3000001)).toBeTruthy();
    expect(annotRawColor(0xC0000000)).toBeNull();
  });
  test('annotArrow: "_NONE" は矢印なし、既定は先端から線の向きへの三角', () => {
    expect(annotArrow(P(0, 0), P(10, 0), 1, '_NONE', {} as any)).toEqual([]);
    const s = annotArrow(P(0, 0), P(10, 0), 1, null, {} as any)[0] as CadSolid;
    expect(s).toBeInstanceOf(CadSolid);
    expect(s.p1.x).toBe(0);
    expect(Math.max(s.p2.x, s.p3.x)).toBeCloseTo(1, 9);
  });
  test('ポリフェースの面: 負の番号の辺は描かず、0 で面が終わる', () => {
    const v = (x: number, y: number) => ({ x, y, b: 0, flags: 64 | 128, idx: [] as number[] });
    const recs = [v(0, 0), v(1, 0), v(1, 1), v(0, 1), { x: 0, y: 0, b: 0, flags: 128, idx: [1, -2, 3, 0] }];
    const out = DwgHelpers.buildMeshEntities(recs, 64, 0, 0, {} as any) || [];
    const segs = out.filter((e: unknown) => e instanceof CadPolyline) as CadPolyline[];
    const n = segs.reduce((s, p) => s + p.verticesArr.length - 1 + (p.closedFlag ? 1 : 0), 0);
    expect(n).toBe(2);   // 3 角形の 3 辺のうち、2→3 の辺を隠す
  });
  test('DXF のコードページ: ISO 8859・Mac・DOS866・1361', () => {
    expect(DwgHelpers.dxfCharset('ISO8859-2')).toBe('iso-8859-2');
    expect(DwgHelpers.dxfCharset('MACINTOSH')).toBe('macintosh');
    expect(DwgHelpers.dxfCharset('DOS866')).toBe('ibm866');
  });
});

describe('VIEWPORT', () => {
  // 【0.10859】読みは Rust に移ったので、用紙空間の 2 つ目のビューポートとして図面ごと読ませる (1 つ目は用紙そのもの)
  const vp = async (extra: string[]) => {
    const doc = await parse(['0', 'VIEWPORT', '8', '0', '67', '1', '10', '0', '20', '0', '40', '297', '41', '210', '69', '1',
      '0', 'VIEWPORT', '8', '0', '67', '1', '10', '5', '20', '5', '40', '10', '41', '10', '69', '2', '12', '0', '22', '0', '45', '10', ...extra,
      '0', 'LINE', '8', '0', '67', '1', '10', '0', '20', '0', '11', '1', '21', '1']);
    return (doc.paperLayouts() as any[]).flatMap(l => l.viewportsArr)[0] ?? null;
  };
  test('68 = 0 (消えている) と 90 の 0x20000 (表示しない) は描かない', async () => {
    expect(await vp(['68', '1'])).toBeTruthy();
    expect(await vp(['68', '0'])).toBeNull();
    expect(await vp(['68', '1', '90', String(0x20000)])).toBeNull();
  });
});
