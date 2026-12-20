// @vitest-environment happy-dom
// 【追加 0.1183】地理的位置 (GEODATA): DXF・DWG から読む (【変更 0.11004】rust/kernels の cad_geom.rs など。0.11003 までは cad-engine/geodata.ts) と、図面の座標を緯度経度に直す (app/formats/geo/cad-geo.ts)。
// 見本は QD_GEO_SAMPLES (「,」区切りのフォルダ。acad-ts 3.10 の DwgWriter・DxfWriter で作った geo9_AC10xx.dwg・.dxf と、
// acad-ts の samples/geolocation の geoloc.dwg・.dxf (ランベルト)、LibreDWG の test-data/2010/gh209_1.dwg・.dxf (座標系の定義なし)。
// リポジトリには入れない) を渡したときだけ試す。
// geo9_*: JGD2011 平面直角座標系 第 9 系 (EPSG:6677)、mm の図面、図面の (0,0) = 座標系の (東 -6000, 北 -35000)、北は図面の上で 30° 左
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { DwgReader, DxfReader } from '../../src/cad-engine/index';
import { CadBlock, CadInsert, CadLayer, CadLine, CadColor, CadDocument, EntityProperties, Point2D } from '../../src/cad-engine/model';
import { CadGeo } from '../../src/app/formats/geo/cad-geo';
import { PlaneCoords } from '../../src/app/formats/geo/plane-coords';
/** 【追加 0.10860】OBJECTS などの読み (dxf_objects.rs) を、節 sec の群コードだけの図面で受け取る */
const objectsOf = (codes: { code: number; value: string }[], sec = 'OBJECTS') => (DxfReader.splitCodes([{ code: 0, value: 'SECTION' }, { code: 2, value: sec }, ...codes, { code: 0, value: 'ENDSEC' }, { code: 0, value: 'EOF' }]) as any).objects;

const XML9 = (opts: { alias?: boolean; datum?: string; lon?: string } = {}) => `<?xml version="1.0" encoding="UTF-16" standalone="no" ?>
<Dictionary version="1.0" xmlns="http://www.osgeo.org/mapguide/coordinatesystem">
  <ProjectedCoordinateSystem id="X1"><Name>X1</Name><DatumId>${opts.datum || 'JGD2011'}</DatumId>
    <Conversion><Projection><OperationMethodId>Transverse Mercator</OperationMethodId>
      <ParameterValue><OperationParameterId>Latitude of natural origin</OperationParameterId><Value uom="degree">36</Value></ParameterValue>
      <ParameterValue><OperationParameterId>Longitude of natural origin</OperationParameterId><Value uom="degree">${opts.lon || '139.833333333333'}</Value></ParameterValue>
      <ParameterValue><OperationParameterId>Scale factor at natural origin</OperationParameterId><Value uom="unity">0.9999</Value></ParameterValue>
      <ParameterValue><OperationParameterId>False easting</OperationParameterId><Value uom="METER">0</Value></ParameterValue>
      <ParameterValue><OperationParameterId>False northing</OperationParameterId><Value uom="METER">0</Value></ParameterValue>
    </Projection></Conversion>
  </ProjectedCoordinateSystem>
  ${opts.alias ? '<Alias id="6677" type="CoordinateSystem"><ObjectId>X1</ObjectId><Namespace>EPSG Code</Namespace></Alias>' : ''}
</Dictionary>`;
const enc = (lines: (string | number)[]) => new TextEncoder().encode(lines.join('\n') + '\n').buffer;
const S = Math.sin(Math.PI / 6), C = Math.cos(Math.PI / 6);
// XML を 1 行ずつ 303 に分け、最後を 301 にする (改行は ^J)
const csCodes = (xml: string) => { const ls = xml.split('\n'); const out: (string | number)[] = []; ls.forEach((l, k) => out.push(k === ls.length - 1 ? 301 : 303, l + (k === ls.length - 1 ? '' : '^J'))); return out; };
const dxf = (geo: (string | number)[]) => enc([0, 'SECTION', 2, 'ENTITIES', 0, 'LINE', 8, '0', 10, 0, 20, 0, 11, 1000, 21, 0, 0, 'ENDSEC',
  0, 'SECTION', 2, 'OBJECTS', 0, 'DICTIONARY', 5, 'C', 100, 'AcDbDictionary', 0, 'GEODATA', 5, '1F0', 330, '1F', 100, 'AcDbGeoData', ...geo, 0, 'ENDSEC', 0, 'EOF']);
const geo3 = (xml: string) => [90, 3, 330, '1F', 70, 2, 10, 0, 20, 0, 30, 0, 11, -6000, 21, -35000, 31, 0, 40, 0.001, 91, 4, 41, 0.001, 92, 4,
  210, 0, 220, 0, 230, 1, 12, -S, 22, C, 95, 1, 141, 1, 294, 0, 142, 0, 143, 0, ...csCodes(xml), 302, '', 305, '', 306, '', 307, '', 93, 0, 96, 0];
const near = (a: [number, number] | null, b: [number, number], tol = 1e-7) => { expect(a).not.toBeNull(); expect(Math.abs(a![0] - b[0])).toBeLessThan(tol); expect(Math.abs(a![1] - b[1])).toBeLessThan(tol); };

describe('DXF の GEODATA', () => {
  test('版 3: 図面の点・座標系での位置・尺度・北・座標系の定義 (303 と 301、^J は改行)', async () => {
    const d: any = await DxfReader.parse(dxf(geo3(XML9({ alias: true }))), 'g.dxf');
    const g = d._geo;
    expect(g.ver).toBe(3);
    expect(g.design).toEqual([0, 0]);
    expect(g.ref).toEqual([-6000, -35000]);
    expect(g.hScale).toBe(0.001);
    expect(g.north[0]).toBeCloseTo(-S, 12); expect(g.north[1]).toBeCloseTo(C, 12);
    expect(g.cs).toMatch(/^<\?xml[^\n]*\n<Dictionary/);
    expect(g.cs).toMatch(/<\/Dictionary>$/);
  });
  test('版 1 (AutoCAD 2009): 40/41 が位置の y/x、46 が尺度、52 が北の角度 (度。正は時計回り)', () => {
    const codes = [90, 1, 70, 2, 10, 5, 20, 6, 40, -35000, 41, -6000, 46, 0.001, 52, -30].map(String);
    const list: { code: number; value: string }[] = [{ code: 0, value: 'GEODATA' }, { code: 100, value: 'AcDbGeoData' }];
    for (let k = 0; k < codes.length; k += 2) list.push({ code: Number(codes[k]), value: codes[k + 1] });
    const g = DxfReader.geoDataOf(objectsOf(list))!;
    expect(g.ref).toEqual([-6000, -35000]);
    expect(g.design).toEqual([5, 6]);
    expect(g.hScale).toBe(0.001);
    expect(g.north[0]).toBeCloseTo(-S, 9); expect(g.north[1]).toBeCloseTo(C, 9);
  });
  test('尺度が無ければ単位から (91 = 6 は m)。北の向きが 0 なら真上。位置が数でなければ読まない', () => {
    const mk = (extra: (string | number)[]) => { const l: { code: number; value: string }[] = [{ code: 0, value: 'GEODATA' }, { code: 100, value: 'AcDbGeoData' }]; for (let k = 0; k < extra.length; k += 2) l.push({ code: Number(extra[k]), value: String(extra[k + 1]) }); return DxfReader.geoDataOf(objectsOf(l)); };
    const g = mk([90, 3, 10, 0, 20, 0, 11, 1, 21, 2, 40, 0, 91, 6, 12, 0, 22, 0])!;
    expect(g.hScale).toBe(1);
    expect(g.north).toEqual([0, 1]);
    expect(mk([90, 3, 10, 'x', 20, 0, 11, 1, 21, 2, 40, 1])).toBeNull();
    expect(mk([90, 3, 10, 0, 20, 0, 11, 1, 21, 2, 40, 0, 91, 0])).toBeNull();
  });
  test('GEODATA が無ければ _geo は無い', async () => {
    const d: any = await DxfReader.parse(enc([0, 'SECTION', 2, 'ENTITIES', 0, 'LINE', 8, '0', 10, 0, 20, 0, 11, 1, 21, 0, 0, 'ENDSEC', 0, 'EOF']), 'n.dxf');
    expect(d._geo).toBeUndefined();
  });
});

describe('座標系の見分け', () => {
  test('XML: EPSG の別名・横メルカトルの数値 (別名なし) から平面直角の系', () => {
    expect(CadGeo.cs(XML9({ alias: true }))).toMatchObject({ kind: 'plane', zone: 9 });
    const p = CadGeo.cs(XML9());
    expect(p).toMatchObject({ kind: 'plane', zone: 9 });
    expect(p.label).toMatch(/投影の数値から/);
    expect(CadGeo.cs(XML9({ lon: '139.5' }))).toMatchObject({ kind: 'other' });
  });
  test('旧日本測地系 (Tokyo) は重ねない', () => {
    expect(CadGeo.cs(XML9({ datum: 'Tokyo' }))).toMatchObject({ kind: 'no' });
    expect(CadGeo.cs('PROJCS["Tokyo / Japan Plane Rectangular CS IX",GEOGCS["Tokyo",DATUM["Tokyo"]],AUTHORITY["EPSG","30169"]]')).toMatchObject({ kind: 'no' });
  });
  test('WKT (AutoCAD 2009) と名前だけ、経緯度の XML', () => {
    expect(CadGeo.cs('PROJCS["JGD2011 / Japan Plane Rectangular CS IX",GEOGCS["JGD2011",DATUM["Japanese_Geodetic_Datum_2011"]],AUTHORITY["EPSG","6677"]]')).toMatchObject({ kind: 'plane', zone: 9 });
    expect(CadGeo.cs('JGD2011 Japan Plane Rectangular CS IX')).toMatchObject({ kind: 'plane', zone: 9 });
    expect(CadGeo.cs('<Dictionary><GeographicCoordinateSystem id="LL84"><Name>LL84</Name><DatumId>WGS84</DatumId></GeographicCoordinateSystem></Dictionary>')).toMatchObject({ kind: 'geo' });
    expect(CadGeo.cs('')).toMatchObject({ kind: 'other' });
  });
});

describe('緯度経度に直す', () => {
  const base = { ver: 3, type: 2, design: [0, 0] as [number, number], ref: [-6000, -35000] as [number, number], hScale: 0.001, hUnits: 4, north: [-S, C] as [number, number], cs: XML9({ alias: true }), rss: '' };
  test('平面直角: 図面の点は基準の位置、図面の北の向きに 50 m は真北に 50 m', () => {
    const xf = CadGeo.transform({ ...base });
    expect(xf.ok).toBe(true);
    if (!xf.ok) return;
    expect(xf.approx).toBe(false);
    near(xf.conv(0, 0), PlaneCoords.toLatLon(9, -35000, -6000));
    near(xf.conv(-S * 50000, C * 50000), PlaneCoords.toLatLon(9, -35000 + 50, -6000));
    near(xf.conv(C * 20000, S * 20000), PlaneCoords.toLatLon(9, -35000, -6000 + 20));   // 図面で北から右へ 90° は東
  });
  test('経緯度の座標系: 基準の位置 (経度, 緯度) から接平面で', () => {
    const xf = CadGeo.transform({ ...base, north: [0, 1], hScale: 1, ref: [139.7, 35.6], cs: '<Dictionary><GeographicCoordinateSystem id="JGD2011.LL"><Name>JGD2011.LL</Name><DatumId>JGD2011</DatumId></GeographicCoordinateSystem></Dictionary>' });
    if (!xf.ok) throw new Error(xf.why);
    near(xf.conv(0, 0), [35.6, 139.7]);
    const p = xf.conv(0, 1000)!;   // 北へ 1 km は緯度で約 0.009°
    expect(p[0] - 35.6).toBeCloseTo(0.00902, 4);
    expect(p[1]).toBeCloseTo(139.7, 9);
  });
  test('ほかの投影は GeoRSS の地点から近似。地点も無ければ重ねない。旧日本測地系も重ねない', () => {
    const lcc = '<Dictionary><ProjectedCoordinateSystem id="WORLD-LM-CONIC"><Name>WORLD-LM-CONIC</Name><DatumId>WGS84</DatumId></ProjectedCoordinateSystem></Dictionary>';
    const xf = CadGeo.transform({ ...base, cs: lcc, rss: '<georss:point>55.8440 -4.2310</georss:point>' });
    if (!xf.ok) throw new Error(xf.why);
    expect(xf.approx).toBe(true);
    near(xf.conv(0, 0), [55.844, -4.231]);
    expect(CadGeo.transform({ ...base, cs: lcc }).ok).toBe(false);
    expect(CadGeo.transform({ ...base, cs: XML9({ datum: 'Tokyo' }) }).ok).toBe(false);
  });
});

describe('図面の線を集める', () => {
  test('配置 (INSERT) を展開し、見えない画層は描かず、点の数の上限で止める', () => {
    const P = (l: string) => EntityProperties.of('0', l, '#000000', 'CONTINUOUS', 0.25);
    const blk = new CadBlock('B', new Point2D(0, 0), [new CadLine(new Point2D(0, 0), new Point2D(1, 0), P('0'))]);
    const layers: Record<string, CadLayer> = { '0': new CadLayer('0', CadColor.byIndex(7)), OFF: new CadLayer('OFF', CadColor.byIndex(1), false) };
    const ents = [new CadLine(new Point2D(0, 0), new Point2D(0, 1), P('0')), new CadLine(new Point2D(0, 0), new Point2D(5, 5), P('OFF')), new CadInsert('B', new Point2D(10, 0), 2, 2, 0, P('A'))];
    const doc = new CadDocument({}, layers, { B: blk }, ents, [], {});
    const conv = (x: number, y: number): [number, number] => [y, x];
    const r = CadGeo.lines(doc, conv, 1000);
    expect(r.points).toBe(4);
    expect([...r.byLayer.values()].flat()).toEqual([[[0, 0], [1, 0]], [[0, 10], [0, 12]]]);
    expect(CadGeo.lines(doc, conv, 3).cut).toBe(true);
  });
});

const dirs = (process.env.QD_GEO_SAMPLES || '').split(',').filter(Boolean);
describe.skipIf(!dirs.length)('見本 (QD_GEO_SAMPLES)', () => {
  const files = dirs.flatMap(d => fs.readdirSync(d).filter(n => /\.(dwg|dxf)$/i.test(n)).map(n => path.join(d, n)));
  test.each(files)('%s', async f => {
    const b = fs.readFileSync(f), ab = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
    const d: any = /\.dwg$/i.test(f) ? await DwgReader.parse(ab, path.basename(f)) : await DxfReader.parse(ab, path.basename(f));
    expect(d._geo).toBeTruthy();
    const xf = CadGeo.transform(d._geo);
    if (!xf.ok) throw new Error(xf.why);
    if (/geo9_/.test(f)) {
      expect(xf.approx).toBe(false);
      near(xf.conv(0, 0), PlaneCoords.toLatLon(9, -35000, -6000));
      near(xf.conv(-S * 50000, C * 50000), PlaneCoords.toLatLon(9, -34950, -6000), 1e-6);
    } else {
      expect(xf.approx).toBe(true);   // 座標系の式を持たない (ランベルト・定義なし) ので GeoRSS の地点から
      near(xf.conv(d._geo.design[0], d._geo.design[1]), CadGeo.rssPoint(d._geo.rss)!);
    }
  });
});
