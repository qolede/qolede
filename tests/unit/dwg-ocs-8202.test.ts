// 【追加 0.8202】DWG の傾いた押し出し (OCS)。DXF (0.971) と同じ任意軸のアルゴリズムで XY に写す
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { CadCircle, CadEllipse, CadText, DwgReader, DxfReader, Point2D, EntityProperties } from '../../src/cad-engine/index';
import { DwgHelpers } from '../../src/cad-engine/dwg-helpers';

const OMD = process.env.QD_OMD_SAMPLES || '';
const omd = (f: string) => path.join(OMD, f);
const has = (...fs0: string[]) => !!OMD && fs0.every(f => fs.existsSync(omd(f)));
const load = async (f: string) => (/\.dwg$/.test(f) ? DwgReader : DxfReader).parse(fs.readFileSync(omd(f)).buffer.slice(0) as ArrayBuffer, f);
const c30 = Math.cos(Math.PI / 6), s30 = Math.sin(Math.PI / 6);

describe('0.8202 DwgHelpers.applyOcs', () => {
  test('上向きはそのまま、真下向きは今までどおり左右に返す', () => {
    const c = new CadCircle(new Point2D(3, 4), 1, new EntityProperties());
    expect(DwgHelpers.applyOcs(c, [0, 0, 1])).toBe(c);
    const d = DwgHelpers.applyOcs(new CadCircle(new Point2D(3, 4), 1, new EntityProperties()), [0, 0, -1]) as CadCircle;
    expect([d.centerPt.x, d.centerPt.y]).toEqual([-3, 4]);
  });
  test('X 軸のまわりに 30° 傾けた円は楕円になり、高さの分だけずれる', () => {
    const e = DwgHelpers.applyOcs(new CadCircle(new Point2D(0, 100), 10, new EntityProperties()), [0, -s30, c30], 20);
    expect(e).toBeInstanceOf(CadEllipse);
    const el = e as CadEllipse;
    expect(el.ratioVal).toBeCloseTo(c30, 6);
    expect(el.centerPt.y).toBeCloseTo(100 * c30 + 20 * -s30, 6);
  });
  test('傾けた文字は高さが縮み、幅係数で横の長さを保つ', () => {
    const t = DwgHelpers.applyOcs(new CadText(new Point2D(0, 0), 10, 'A', 0, 1, '', 0, 0, null, new EntityProperties()), [0, -s30, c30]) as CadText;
    expect(t.h).toBeCloseTo(10 * c30, 6);
    expect(t.wf).toBeCloseTo(1 / c30, 6);
  });
});

describe('0.8202 AutoCAD の見本 (omd-test-drawings)', () => {
  for (const b of ['normals-2018', 'normals-2010', 'textplace-2018']) {
    test.skipIf(!has(b + '.dwg', b + '.dxf'))(`${b}: 文字・円・楕円・挿入の位置が DWG と DXF で同じ (0.8201 までは DWG では傾けなかった)`, async () => {
      const sig = async (f: string) => (await load(f)).entities().filter(e => e instanceof CadText || e instanceof CadCircle || e instanceof CadEllipse)
        .map(e => e.constructor.name + ':' + [((e as any).pos || (e as any).centerPt).x, ((e as any).pos || (e as any).centerPt).y].map(v => Math.round(v)).join(',')).sort();
      expect(await sig(b + '.dwg')).toEqual(await sig(b + '.dxf'));
    });
  }
});
