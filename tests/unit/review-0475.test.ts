// 【追加 0.475】全体のコードレビュー (reports/コードレビュー_全体_0418_Claude.md) の、見本で確かめてから直した CAD の件の試験。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
// 【変更 0.10972】compositePoints は Rust (sxf_ap202/doc.rs) に移した。前の書き方は凍結した控えで確かめる
import { P21Ap202Parser } from './ref/sxf-10972/sxf-p21';
import { CadLine, CadText, EntityProperties, JwwReader, P21Reader, Point2D, SxfFeatureParser } from '../../src/cad-engine/index';

const props = () => EntityProperties.of('0', '0', '#000000', 'CONTINUOUS', 0.25);
const CAD = process.env.QD_CAD_SAMPLES || path.resolve(__dirname, '../../../電子成果品CADsample');

describe('P21 の複合曲線 (C5)', () => {
  const P = (x: number, y: number) => new Point2D(x, y);
  test('円弧の区間を点にし、逆向きの区間は反対からたどる', () => {
    const segs = new Map<number, any>([
      [1, { ref: 11, same: true }],    // 線 (0,0)-(10,0)
      [2, { ref: 12, same: true }],    // 半円 中心 (10,5) 半径 5、-90°→90° (反時計回り)
      [3, { ref: 13, same: false }],   // 線 (0,10)-(10,10) を逆に
    ]);
    const tc = new Map<number, any>([
      [11, [P(0, 0), P(10, 0)]],
      [12, Object.assign([10, 5, 5, -90, 90], { rev: false })],
      [13, [P(0, 10), P(10, 10)]],
    ]);
    const pts = P21Ap202Parser.compositePoints([1, 2, 3], segs, new Map(), tc);
    const r = (v: number) => Math.round(v * 1000) / 1000;
    expect([r(pts[0].x), r(pts[0].y)]).toEqual([0, 0]);
    expect(pts.some(p => r(p.x) === 15 && r(p.y) === 5)).toBe(true);   // 半円の右端を通る
    const last = pts[pts.length - 1];
    expect([r(last.x), r(last.y)]).toEqual([0, 10]);                     // 逆向きの線の終わり
    // 前の区間の終わりと同じ点は重ねない
    for (let i = 1; i < pts.length; i++) expect(pts[i].x === pts[i - 1].x && pts[i].y === pts[i - 1].y).toBe(false);
  });
  test('sense_agreement が .F. の円の区間は、時計回りにたどる', () => {
    const segs = new Map<number, any>([[1, { ref: 12, same: true }]]);
    // 0.474 までの読み取りは .F. のとき開始と終了を入れ替えて持つ (反時計回りに 90°→180°)。曲線の向きは 180°→90°
    const tc = new Map<number, any>([[12, Object.assign([0, 0, 1, 90, 180], { rev: true })]]);
    const pts = P21Ap202Parser.compositePoints([1], segs, new Map(), tc);
    expect(Math.round(pts[0].x)).toBe(-1);
    expect(Math.round(pts[pts.length - 1].y)).toBe(1);
  });
  const MENSEKI = path.join(CAD, 'mensekihyo.p21');
  test.skipIf(!fs.existsSync(MENSEKI))('見本 mensekihyo.p21 の円弧を含む複合曲線が描かれる (0.474 は折れ線 7 本)', async () => {
    let buf: Buffer;
    try { buf = fs.readFileSync(MENSEKI); } catch { return; }   // OneDrive のクラウドだけにあるとき
    const doc: any = await P21Reader.parse(new Uint8Array(buf).buffer);
    // 【変更 0.872】塗りの外形の折線は、それを使う塗りと同じ部分図に入る (0.848 のレビュー C13)。図面の直下と部分図の中を合わせて数える
    const blocks: any = doc._blocks;
    const inBlocks = Array.from((blocks instanceof Map ? blocks.values() : Object.values(blocks)) as Iterable<any>)
      .flatMap((b: any) => typeof b.entities === 'function' ? b.entities() : (b.entities || []));
    expect(doc.entities().concat(inBlocks).filter((e: any) => e.constructor.name === 'CadPolyline').length).toBe(14);
  });
});

describe('文字 (C6・C8)', () => {
  test('SXF・JWW の文字は { } や \\P を書式として消さない', () => {
    const t = new CadText(new Point2D(0, 0), 1, '位置は{1}のように{番号}、C:\\Plan', 0, 1, '', 0, 0, null, props());
    expect(t.plainText()).toBe('位置は1のように番号、C:\nlan');   // DXF の文字は今までどおり除く
    t.literal = true;
    expect(t.plainText()).toBe('位置は{1}のように{番号}、C:\\Plan');
    t.txt = '90%%d';
    expect(t.plainText()).toBe('90°');   // %%d などの置き換えは SXF・JWW でも今までどおり
  });
  test('SFC の文字の \\X2\\ の中が 16 進でなくても、例外にせず文字として残す (P21 と同じ)', () => {
    expect(SxfFeatureParser.decodeStepString('A\\X2\\ZZZZ\\X0\\B')).toBe('AZZZZB');
    expect(SxfFeatureParser.decodeStepString('\\X2\\30A2\\X0\\')).toBe('ア');
  });
});

describe('JWW の用紙の割り付け (C4)', () => {
  test('升目が多すぎるときは割り付けない (呼び出し側がモデル空間に残す)', () => {
    const ents = [new CadLine(new Point2D(0, 0), new Point2D(100, 100), props()), new CadLine(new Point2D(1e6, 1e6), new Point2D(1e6 + 1, 1e6), props())];
    const t = performance.now();
    expect(JwwReader.createPageLayouts(ents, 420, 297)).toEqual([]);
    expect(performance.now() - t).toBeLessThan(1000);
  });
});

// 【追加 0.680】P21 の円の置き方の向き (C7) と、SXF・JWW の文字の先頭の空白 (C8 の続き)
describe('0.680', () => {
  const P21 = (dir: string) => `ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('SCADEC level2 AP202_mode'),'2;1');
FILE_NAME('t.p21','2026-1-1T0:0:0',(''),(''),'x','x','');
FILE_SCHEMA(('ASSOCIATIVE_DRAUGHTING'));
ENDSEC;
DATA;
#10=CARTESIAN_POINT(' ',(0.,0.));
#20=DIRECTION(' ',(${dir}));
#30=AXIS2_PLACEMENT_2D(' ',#10,#20);
#40=CIRCLE(' ',#30,10.);
#50=TRIMMED_CURVE(' ',#40,(PARAMETER_VALUE(0.)),(PARAMETER_VALUE(1.5707963267949)),.T.,.PARAMETER.);
#60=STYLED_ITEM((),#50);
ENDSEC;
END-ISO-10303-21;
`;
  const arcOf = async (dir: string) => {
    const doc: any = await P21Reader.parse(new TextEncoder().encode(P21(dir)).buffer);
    return doc.entities().find((e: any) => e.constructor.name === 'CadArc');
  };
  test('C7 円の向きが (1, 0) なら 0°→90°、(0, 1) なら 90°→180° の円弧', async () => {
    const a0: any = await arcOf('1.,0.');
    expect([Math.round(a0.startAngle()), Math.round(a0.endAngle())]).toEqual([0, 90]);
    const a1: any = await arcOf('0.,1.');
    expect([Math.round(a1.startAngle()), Math.round(a1.endAngle())]).toEqual([90, 180]);
  });
  test('C8 SXF・JWW の文字の先頭の空白 (桁揃え・字下げ) を消さない', () => {
    const t = new CadText(new Point2D(0, 0), 1, '　　小  計 =\r\n', 0, 1, '', 0, 0, null, props());
    t.literal = true;
    expect(t.plainText()).toBe('　　小  計 =');
    t.literal = false;
    expect(t.plainText()).toBe('小  計 =');   // DXF の文字は今までどおり前後を落とす
  });
});
