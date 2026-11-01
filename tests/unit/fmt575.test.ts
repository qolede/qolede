// @vitest-environment happy-dom
// 【追加 0.575】平面直角の GML・SAF・SXF のラスタ・3D PDF の単体試験。見本は tests/fixtures/fmt (node tests/fixtures/fmt-make.mjs)
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { GeoMap, planeOfSrs } from '../../src/app/26-geo-map';
import { Jpr } from '../../src/app/28-jpr';
import { Pdf3d } from '../../src/app/05-pdf-3d';
import { SxfSaf } from '../../src/app/38-sxf-saf';
import { P21Reader } from '../../src/cad-engine/03-p21';
import { SfcReader, SxfFeatureParser } from '../../src/cad-engine/02-sxf';

const dir = join(__dirname, '../fixtures/fmt');
const text = (n: string) => readFileSync(join(dir, n), 'utf8');
const buf = (n: string) => { const b = readFileSync(join(dir, n)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer; };

describe('平面直角の系の名前', () => {
  test.each([
    ['EPSG:6677', 9], ['urn:ogc:def:crs:EPSG::6669', 1], ['http://www.opengis.net/def/crs/EPSG/0/2451', 9], ['fguid:jgd2011.pr.7', 7],
    ['JGD2011 / Japan Plane Rectangular CS VII', 7], ['JGD2000 / 9 (X, Y)', 9], ['平面直角座標系第9系', 9], ['平面直角座標系第Ⅸ系', 9]
  ])('%s は第 %i 系', (s, z) => { expect((planeOfSrs(s) || { zone: 0 }).zone).toBe(z); });
  test.each(['EPSG:6668', 'EPSG:4326', 'fguid:jgd2011.bl', 'CRS84', 'JGD2011 / (B, L)'])('%s は平面直角でない', (s) => { expect(planeOfSrs(s)).toBeNull(); });
  test('fguid:jgd2011.pr は平面直角だが系は分からない', () => { expect(planeOfSrs('fguid:jgd2011.pr')).toEqual({ zone: null, tokyo: false }); });
  test('旧日本測地系は印を付ける', () => { expect((planeOfSrs('EPSG:30169') || { tokyo: false }).tokyo).toBe(true); });
});

describe('GML を緯度経度に直す', () => {
  const [lat, lon] = Jpr.toLatLon(9, -35000, -6000);
  test('EPSG から系を決める。lon, lat の順', () => {
    const c = GeoMap.convert(text('plane-epsg.gml'), 'gml');
    expect(c.plane).toMatchObject({ auto: 9, need: false });
    const g: any = c.features[0].geometry;
    expect(g.coordinates[0]).toBeCloseTo(lon, 9);
    expect(g.coordinates[1]).toBeCloseTo(lat, 9);
    expect(GeoMap.clean(c).length).toBe(2);
  });
  test('系が決まらなければ描かずに選んでもらう。選べば描ける', () => {
    const c = GeoMap.convert(text('plane-nosrs.gml'), 'gml');
    expect(c.plane).toMatchObject({ auto: null, need: true });
    expect(GeoMap.clean(c).length).toBe(0);
    expect(GeoMap.clean(GeoMap.convert(text('plane-nosrs.gml'), 'gml', { zone: 9 })).length).toBe(2);
  });
  test('X↔Y を入れ替えられる', () => {
    const g: any = GeoMap.convert(text('plane-epsg.gml'), 'gml', { swap: true }).features[0].geometry;
    const [la2, lo2] = Jpr.toLatLon(9, -6000, -35000);
    expect(g.coordinates[0]).toBeCloseTo(lo2, 9);
    expect(g.coordinates[1]).toBeCloseTo(la2, 9);
  });
  test('日本の外になる座標は落として知らせる', () => {
    const c = GeoMap.convert(text('plane-epsg.gml').replace(/-35000/g, '9000000'), 'gml');
    expect(c.plane && c.plane.outside).toBeGreaterThan(0);
    expect(c.notes.join()).toContain('日本の外');
  });
  test('.xml でも GML なら地図にできる。ほかの XML はできない', () => {
    expect(GeoMap.isGeo('xml', text('CL01B3001.XML'))).toBe(true);
    expect(GeoMap.isGeo('xml', '<a xmlns:gml="http://www.opengis.net/gml"><b/></a>')).toBe(false);
    expect(GeoMap.isGeo('xml', '<a><pos>1 2</pos></a>')).toBe(false);
    expect(GeoMap.clean(GeoMap.convert(text('CL01B3001.XML'), 'xml')).length).toBe(2);
  });
});

describe('SAF', () => {
  test('属性セットの件数と名前、図形ごとの数、画像', () => {
    const s = SxfSaf.parse(text('raster.saf'));
    expect(s.sets.map(x => [x.name, x.figures])).toEqual([['フィーチャ定義属性セット', 1], ['計画設計', 1]]);
    expect(s.figures).toBe(2);
    expect(s.images.get('100')).toBe('R0002.TIF');
    expect(SxfSaf.rowsFor(s, '', 2)).toContain('属性セット 2 件');
    expect(SxfSaf.rowsFor(s, '', 2)).toContain('2 枚');
  });
  test('根の違う XML は断る', () => { expect(() => SxfSaf.parse('<a/>')).toThrow('SxfAttributeXML'); });
});

describe('SXF のラスタ', () => {
  test('名前を分ける', () => {
    expect(SxfFeatureParser.parseAttrName('$$ATRU$$50$$写し$$画像$$R.TIF$$STR')).toMatchObject({ kind: 'ATRU', figId: '50', attr: '画像', value: 'R.TIF' });
    expect(SxfFeatureParser.parseAttrName('$$ATRF$$100$$a.saf')).toMatchObject({ kind: 'ATRF', figId: '100' });
    expect(SxfFeatureParser.parseAttrName('普通の図')).toBeNull();
  });
  test.each([['raster.p21'], ['raster.sfc']])('%s: ATRU は青い枠、ATRF は SAF を読むと青い枠', async (n) => {
    const doc = n.endsWith('p21') ? await P21Reader.parse(buf(n), n) : await SfcReader.parse(buf(n), n);
    expect(doc._sxfRasters).toEqual([
      { figId: '50', name: '写し', file: 'R0001.TIF' },
      { figId: '100', name: '', file: null }
    ]);
    const frame = (i: number) => Object.values(doc.blocks()).flatMap(b => b.entities()).find(e => e.properties().rasterIdx === i);
    const hex = (i: number) => { const c: any = (frame(i) as any).properties().color; return [c.r, c.g, c.b]; };
    expect(hex(0)).toEqual([0, 0, 255]);
    expect(hex(1)).not.toEqual([0, 0, 255]);
    SxfSaf.applyImages(doc, SxfSaf.parse(text('raster.saf')));
    expect(doc._sxfRasters?.[1].file).toBe('R0002.TIF');
    expect(hex(1)).toEqual([0, 0, 255]);
  });
});

describe('3D PDF', () => {
  test('3D の印を見分ける', async () => {
    expect(Pdf3d.scan('<< /Subtype /3D >>')).toBe(true);
    expect(Pdf3d.scan('<</Subtype/RichMedia>>')).toBe(true);
    expect(Pdf3d.scan('<< /Subtype /U3D >>')).toBe(true);
    expect(Pdf3d.scan('<< /Subtype /PRC >>')).toBe(true);
    expect(Pdf3d.scan('<< /Subtype /Image /Name /3D >>')).toBe(false);
    expect(Pdf3d.scan('<< /Subtype /3Dx >>')).toBe(false);
    expect(await Pdf3d.detect(new Blob([buf('model3d.pdf')]))).toBe(true);
    expect(await Pdf3d.detect(new Blob([buf('plain.pdf')]))).toBe(false);
  });
});
