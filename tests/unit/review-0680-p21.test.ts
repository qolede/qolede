// 【追加 0.705】0.680 のレビューの P21 の楕円と楕円弧。入力はレビューの台本 (reports/review-0680-p21-ellipse-check.cjs) と同じ形。
// 見本の @2Dxf.p21 は、同じ図面の @2Dxf.sfc (SXF の別の読み取り。楕円をもとから読む) と楕円を照らし合わせる
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { P21Reader, SfcReader } from '../../src/cad-engine/index';

const fixture = (geometry: string, trim = '') => new TextEncoder().encode(`ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('SCADEC level2 AP202_mode'),'2;1');
FILE_NAME('t.p21','2026-11-08T00:00:00',(''),(''),'x','x','');
FILE_SCHEMA(('ASSOCIATIVE_DRAUGHTING'));
ENDSEC;
DATA;
#10=CARTESIAN_POINT(' ',(0.,0.));
#11=CARTESIAN_POINT(' ',(0.,-10.));
#20=DIRECTION(' ',(0.,1.));
#30=AXIS2_PLACEMENT_2D(' ',#10,#20);
#40=${geometry};
${trim ? '#50=TRIMMED_CURVE(\' \',#40,' + trim + ');' : ''}
#60=STYLED_ITEM((),#${trim ? 50 : 40});
ENDSEC;
END-ISO-10303-21;
`).buffer;
const one = async (g: string, trim = '') => {
  const doc: any = await P21Reader.parse(fixture(g, trim), 't.p21');
  const es = [...doc.entities()];
  expect(es.map((e: any) => e.constructor.name)).toEqual(['CadEllipse']);
  return es[0] as any;
};
/** 楕円の媒介変数 t の点 (CadEllipse の決まり: 中心 + 長軸 cos t + 長軸を 90° 回したもの × 比 × sin t) */
const at = (e: any, t: number) => ({
  x: e.centerPt.x + e.majorEnd.x * Math.cos(t) - e.majorEnd.y * e.ratioVal * Math.sin(t),
  y: e.centerPt.y + e.majorEnd.y * Math.cos(t) + e.majorEnd.x * e.ratioVal * Math.sin(t),
});
const close = (p: { x: number; y: number }, x: number, y: number) => { expect(p.x).toBeCloseTo(x, 9); expect(p.y).toBeCloseTo(y, 9); };

describe('AP202 の楕円', () => {
  test('全周: 長軸は置き方の向き (0, 1) に 10、比 0.5', async () => {
    const e = await one("ELLIPSE(' ',#30,10.,5.)");
    close(e.majorEnd, 0, 10);
    expect(e.ratioVal).toBe(0.5);
    expect([e.sp, e.ep]).toEqual([0, 2 * Math.PI]);
  });
  test('楕円弧 0〜π/2: 始まりは (0, 10)、終わりは (-5, 0)', async () => {
    const e = await one("ELLIPSE(' ',#30,10.,5.)", '(PARAMETER_VALUE(0.)),(PARAMETER_VALUE(1.5707963267949)),.T.,.PARAMETER.');
    close(at(e, e.sp), 0, 10);
    close(at(e, e.ep), -5, 0);
  });
  test('.F. は始まりと終わりを入れ替える (同じ弧の補角側にしない)', async () => {
    const e = await one("ELLIPSE(' ',#30,10.,5.)", '(PARAMETER_VALUE(0.)),(PARAMETER_VALUE(1.5707963267949)),.F.,.PARAMETER.');
    close(at(e, e.sp), -5, 0);
    close(at(e, e.ep), 0, 10);
  });
  test('semi_axis_2 の方が長ければ、それを長軸にして同じ点を通す', async () => {
    const e = await one("ELLIPSE(' ',#30,5.,10.)", '(PARAMETER_VALUE(0.)),(PARAMETER_VALUE(1.5707963267949)),.T.,.PARAMETER.');
    expect(e.ratioVal).toBe(0.5);
    close(e.majorEnd, -10, 0);
    close(at(e, e.sp), 0, 5);     // t = 0 は 置き方の向き × 5
    close(at(e, e.ep), -10, 0);   // t = π/2 は 左 × 10
  });
  test('端が楕円上の点 (CARTESIAN) でも媒介変数に直す', async () => {
    const e = await one("ELLIPSE(' ',#30,10.,5.)", '(#11),(PARAMETER_VALUE(1.5707963267949)),.T.,.CARTESIAN.');
    close(at(e, e.sp), 0, -10);   // (0, -10) は t = π
  });
});

const DIR = process.env.QD_CAD_SAMPLES || path.resolve(__dirname, '../../../電子成果品CADsample');
const have = fs.existsSync(path.join(DIR, '@2Dxf.p21')) && fs.existsSync(path.join(DIR, '@2Dxf.sfc'));
describe.skipIf(!have)('見本 @2Dxf: P21 の楕円が SFC の読み取りと同じ', () => {
  const ellipses = async (reader: any, name: string) => {
    const b = fs.readFileSync(path.join(DIR, name));
    const doc: any = await reader.parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), name);
    const all: any[] = [...doc.entities()];
    for (const blk of Object.values(doc.blocks() || {}) as any[]) all.push(...blk.entities());
    return all.filter(e => e.constructor.name === 'CadEllipse')
      .map(e => [e.centerPt.x, e.centerPt.y, e.majorEnd.x, e.majorEnd.y, e.ratioVal, e.sp, e.ep].map(v => Math.round(v * 1e6) / 1e6))
      .sort((a, b) => a.join().localeCompare(b.join()));
  };
  test('12 個の楕円・楕円弧の中心・長軸・比・始まり・終わり', async () => {
    const p21 = await ellipses(P21Reader, '@2Dxf.p21'), sfc = await ellipses(SfcReader, '@2Dxf.sfc');
    expect(p21.length).toBe(12);   // 0.701 までは 0
    expect(p21).toEqual(sfc);
  });
});
