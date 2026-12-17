// @vitest-environment happy-dom
// 【追加 0.575】平面直角の GML・SAF・SXF のラスタ・3D PDF の単体試験。見本は tests/fixtures/fmt (node tests/fixtures/fmt-make.mjs)
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { GeoMap, planeOfSrs } from '../../src/app/formats/geo/geo-map';
import { PlaneCoords } from '../../src/app/formats/geo/plane-coords';
import { Pdf3d } from '../../src/app/formats/pdf/pdf-3d';
import { SxfSaf } from '../../src/app/formats/cad/sxf-saf';
import { P21Reader } from '../../src/cad-engine/sxf-p21';
import { SfcReader, SxfFeatureParser } from '../../src/cad-engine/sxf-sfc';
import { TiffDecoder } from '../../src/tiff/tiff-decoder';
import { SxfRasterView } from '../../src/app/formats/cad/sxf-raster';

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
  const [lat, lon] = PlaneCoords.toLatLon(9, -35000, -6000);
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
    const [la2, lo2] = PlaneCoords.toLatLon(9, -6000, -35000);
    expect(g.coordinates[0]).toBeCloseTo(lo2, 9);
    expect(g.coordinates[1]).toBeCloseTo(la2, 9);
  });
  test('日本の外になる座標は落として知らせる', () => {
    const c = GeoMap.convert(text('plane-epsg.gml').replaceAll('-35000', '9000000'), 'gml');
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

describe('ラスタの本体 (0.576)', () => {
  test('G4 の TIFF を復号できる。黒は四角の中だけ', async () => {
    const r = await TiffDecoder.decode(buf('R0001.TIF'), 0);
    expect([r.width, r.height, r.info.bitsPerSample]).toEqual([16, 16, 1]);
    const black = (x: number, y: number) => r.rgba[(y * 16 + x) * 4] < 128;
    expect(black(4, 4)).toBe(true);
    expect(black(11, 11)).toBe(true);
    expect(black(3, 4)).toBe(false);
    expect(black(12, 4)).toBe(false);
    expect(black(4, 3)).toBe(false);
    expect(black(4, 12)).toBe(false);
  });
  test('モノクロの型: 黒は不透明、白は透明、灰は半透明', () => {
    const d = new Uint8ClampedArray([0, 0, 0, 255, 255, 255, 255, 255, 128, 128, 128, 255]);
    SxfRasterView.maskFrom(d);
    expect([d[3], d[7]]).toEqual([255, 0]);
    expect(d[11]).toBeGreaterThan(100);
    expect(d[11]).toBeLessThan(140);
  });
  test('形式は頭のバイトで見分ける', () => {
    expect(SxfRasterView.kindOf(new Uint8Array([0x49, 0x49, 0x2A, 0]))).toBe('tiff');
    expect(SxfRasterView.kindOf(new Uint8Array([0x4D, 0x4D, 0, 0x2A]))).toBe('tiff');
    expect(SxfRasterView.kindOf(new Uint8Array([0xFF, 0xD8, 0xFF, 0xE0]))).toBe('jpeg');
    expect(SxfRasterView.kindOf(new Uint8Array([0x89, 0x50, 0x4E, 0x47]))).toBe('png');   // 【変更 0.1031】JWW の画像のため PNG も読む
    expect(SxfRasterView.kindOf(new Uint8Array([0x52, 0x49, 0x46, 0x46]))).toBe('');
  });
  test('ファイル名は変えず、パスだけ外して探す', () => {
    expect(SxfRasterView.baseName('sub\\R0001.TIF')).toBe('R0001.TIF');
    expect(SxfRasterView.baseName('R0001.TIF')).toBe('R0001.TIF');
  });
  test('属性の欄の文: 枚数と理由', () => {
    expect(SxfRasterView.summary(2, 2, [])).toBe('2 枚を表示');
    const s = SxfRasterView.summary(1, 2, [{ file: 'R0002.TIF', reason: '同じフォルダに見つかりません' }]);
    expect(s).toContain('2 枚中 1 枚を表示');
    expect(s).toContain('R0002.TIF (同じフォルダに見つかりません)');
  });
  test('枠を青くしても元の色を覚える', async () => {
    const doc = await P21Reader.parse(buf('raster.p21'), 'raster.p21');
    const f: any = Object.values(doc.blocks()).flatMap(b => b.entities()).find(e => e.properties().rasterIdx === 0);
    expect(f.properties().rasterColor).toBeTruthy();
    expect(f.properties().rasterColor.r === 0 && f.properties().rasterColor.b === 255).toBe(false);
  });
});

describe('0.579', () => {
  test('拡大は補間なし、縮小は滑らか', () => {
    expect(SxfRasterView.smoothFor(320, 16)).toBe(false);
    expect(SxfRasterView.smoothFor(320, 4096)).toBe(true);
    expect(SxfRasterView.smoothFor(16, 16)).toBe(true);
  });
  test('添付名の欄', () => {
    expect(SxfFeatureParser.parseAttrName('$$ATRF$$100$$b.saf')).toMatchObject({ kind: 'ATRF', figId: '100', saf: 'b.saf' });
    expect(SxfFeatureParser.parseAttrName('$$ATRF$$100')).toMatchObject({ saf: '' });
    expect(SxfFeatureParser.parseAttrName('$$ATRF$$100$$a$$b')).toBeNull();
    expect(SxfFeatureParser.parseAttrName('$$ATRU$$1$$図$$高さ$$12.5$$LEN$$m')).toMatchObject({ name: '図', attr: '高さ', value: '12.5', type: 'LEN', unit: 'm' });
    expect(SxfFeatureParser.parseAttrName('$$ATRU$$1')).toMatchObject({ figId: '1', attr: '' });
    expect(SxfFeatureParser.parseAttrName('$$ATRU$$1$$$$高さ')).toBeNull();
    expect(SxfFeatureParser.parseAttrName('$$ATRU$$1$$a$$b$$c$$d$$e$$f')).toBeNull();
    expect(SxfFeatureParser.parseAttrName('$$ATRS$$9$$表題_事業名$$STR')).toMatchObject({ kind: 'ATRS', attr: '表題_事業名', type: 'STR' });
    expect(SxfFeatureParser.parseAttrName('$$ATRS$$9')).toBeNull();
  });
  test('SAF: Ver.3.0 の直に書いた AttributeSet、AttrGroup の中、ファイル名', () => {
    const s = SxfSaf.parse('<SxfAttributeXML version="3.0" date="d" sxfFile="x.sfc" application="a">' +
      '<Figure id="1" name="a"><AttributeSet name="旧" version="0" designedBy="SCADEC"><Attr name="画像">x.tif</Attr></AttributeSet></Figure>' +
      '<Figure id="2" name="b"><AttributeSet name="旧" version="0" designedBy="SCADEC"><AttrGroup name="g"><Attr name="ファイル名">note.txt</Attr></AttrGroup></AttributeSet></Figure>' +
      '</SxfAttributeXML>');
    expect(s.sets.map(x => [x.name, x.figures])).toEqual([['旧', 2]]);
    expect(s.images.get('1')).toBe('x.tif');
    expect(s.files).toEqual(['note.txt']);
    expect(SxfSaf.rowsFor(s, '', 0)).toContain('添付の参照');
    expect(SxfSaf.rowsFor(s, '', 0)).toContain('note.txt');
  });
  test('SAF の文字コード: UTF-8 (BOM 付き) と Shift_JIS', () => {
    const body = '<SxfAttributeXML version="3.1"><AttributeSet name="画" version="1" designedBy="x">1</AttributeSet></SxfAttributeXML>';
    const bom = new Uint8Array([0xEF, 0xBB, 0xBF, ...new TextEncoder().encode(body)]);
    expect(SxfSaf.parse(SxfSaf.decode(bom)).sets[0].name).toBe('画');
    const [pre, post] = body.split('画'), asc = (t: string) => [...t].map(c => c.charCodeAt(0));
    const sj = new Uint8Array([...asc(pre), 0x89, 0xE6, ...asc(post)]);
    expect(SxfSaf.parse(SxfSaf.decode(sj)).sets[0].name).toBe('画');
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
