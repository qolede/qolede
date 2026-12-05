// @vitest-environment happy-dom
// 【追加 0.955】写真地図 (ワールドファイル・GeoTIFF) とシェープファイルを地図に重ねる (GeoOverlay)
import { describe, expect, test } from 'vitest';
import { GeoCrs, GeoOverlay, GeoTiff, WorldFile, affineAt, toLatLng } from '../../src/app/formats/geo/geo-overlay';
import { AppState } from '../../src/app/base/app-state';
import { PlaneCoords } from '../../src/app/formats/geo/plane-coords';

// 小さな GeoTIFF (リトルエンディアン、IFD 1 つ)。値はすべて IFD の後ろに置く
function makeGeoTiff(w: number, h: number, scale: number[], tie: number[], keys: number[], dbl: number[] = []): Uint8Array {
  type Ent = { tag: number; type: number; vals: number[] };
  const ents: Ent[] = [
    { tag: 256, type: 3, vals: [w] }, { tag: 257, type: 3, vals: [h] },
    { tag: 33550, type: 12, vals: scale }, { tag: 33922, type: 12, vals: tie }, { tag: 34735, type: 3, vals: keys }
  ];
  if (dbl.length) ents.push({ tag: 34736, type: 12, vals: dbl });
  const size = (t: number) => (t === 3 ? 2 : 8);
  const ifd = 8, n = ents.length, dataAt = ifd + 2 + n * 12 + 4;
  let total = dataAt;
  for (const e of ents) if (e.vals.length * size(e.type) > 4) total += e.vals.length * size(e.type);
  const u8 = new Uint8Array(total), dv = new DataView(u8.buffer);
  u8[0] = 0x49; u8[1] = 0x49; dv.setUint16(2, 42, true); dv.setUint32(4, ifd, true);
  dv.setUint16(ifd, n, true);
  let at = dataAt;
  ents.forEach((e, i) => {
    const p = ifd + 2 + i * 12;
    dv.setUint16(p, e.tag, true); dv.setUint16(p + 2, e.type, true); dv.setUint32(p + 4, e.vals.length, true);
    const bytes = e.vals.length * size(e.type);
    const put = (o: number) => e.vals.forEach((v, k) => (e.type === 3 ? dv.setUint16(o + k * 2, v, true) : dv.setFloat64(o + k * 8, v, true)));
    if (bytes <= 4) put(p + 8); else { dv.setUint32(p + 8, at, true); put(at); at += bytes; }
  });
  return u8;
}

describe('WorldFile (ワールドファイル)', () => {
  test('6 行を読み、左上の画素の中心を縁に直す', () => {
    const t = WorldFile.parse('0.5\n0.0\n0.0\n-0.5\n-12000.25\n35000.25\n')!;
    expect(t).not.toBeNull();
    expect(affineAt(t, 0, 0)).toEqual([-12000.5, 35000.5]);   // 左上の画素の左上の角
    expect(affineAt(t, 0.5, 0.5)).toEqual([-12000.25, 35000.25]);   // 左上の画素の中心
    expect(affineAt(t, 200, 100)).toEqual([-11900.5, 34950.5]);
  });
  test('回転の項も使う・指数の D も読む・足りなければ null', () => {
    const t = WorldFile.parse('1D0 0.1 0.2 -1 100 200')!;
    expect(affineAt(t, 0.5, 0.5)).toEqual([100, 200]);
    expect(t.b).toBe(0.2);
    expect(t.d).toBe(0.1);
    expect(WorldFile.parse('1\n0\n0\n-1\n100')).toBeNull();
    expect(WorldFile.parse('0\n0\n0\n0\n1\n1')).toBeNull();   // 大きさが 0
    expect(WorldFile.parse('a\nb\nc\nd\ne\nf')).toBeNull();
  });
  test('画像の拡張子からワールドファイルの拡張子の候補', () => {
    expect(WorldFile.exts('tif')).toEqual(['tfw', 'tifw', 'tiffw', 'wld']);
    expect(WorldFile.exts('jpg')).toEqual(['jgw', 'jpgw', 'jpegw', 'wld']);
    expect(WorldFile.exts('png')).toEqual(['pgw', 'pngw', 'wld']);
  });
});

describe('GeoTiff (座標のタグ)', () => {
  test('ModelPixelScale・ModelTiepoint・ProjectedCSTypeGeoKey (EPSG:6677 = 第 IX 系) を読む', async () => {
    const keys = [1, 1, 0, 3, 1024, 0, 1, 1, 1025, 0, 1, 1, 3072, 0, 1, 6677];
    const u8 = makeGeoTiff(400, 300, [0.25, 0.25, 0], [0, 0, 0, -8000, -30000, 0], keys);
    const g = (await GeoTiff.read(new Blob([u8])))!;
    expect(g).not.toBeNull();
    expect(g.epsg).toBe(6677);
    expect(g.geographic).toBe(false);
    expect(affineAt(g.affine, 0, 0)).toEqual([-8000, -30000]);
    expect(affineAt(g.affine, 400, 300)).toEqual([-7900, -30075]);
    expect(await GeoTiff.size(new Blob([u8]))).toEqual([400, 300]);
    const crs = GeoCrs.fromEpsg(g.epsg, g.geographic);
    expect(crs).toMatchObject({ kind: 'plane', zone: 9 });
  });
  test('PixelIsPoint は、ラスターの (0,0) を左上の画素の中心として読む', async () => {
    const keys = [1, 1, 0, 2, 1025, 0, 1, 2, 3072, 0, 1, 6677];
    const g = (await GeoTiff.read(new Blob([makeGeoTiff(10, 10, [1, 1, 0], [0, 0, 0, 100, 200, 0], keys)])))!;
    expect(g.pixelIsPoint).toBe(true);
    expect(affineAt(g.affine, 0.5, 0.5)).toEqual([100, 200]);
  });
  test('座標のタグが無い TIFF・TIFF でないものは null', async () => {
    const u8 = makeGeoTiff(10, 10, [1, 1, 0], [0, 0, 0, 0, 0, 0], [1, 1, 0, 0]);
    // 33550・33922 を別のタグ番号に書き換える
    const dv = new DataView(u8.buffer);
    for (let i = 0; i < dv.getUint16(8, true); i++) { const p = 10 + i * 12; if (dv.getUint16(p, true) > 30000) dv.setUint16(p, 40000 + i, true); }
    expect(await GeoTiff.read(new Blob([u8]))).toBeNull();
    expect(await GeoTiff.read(new Blob([new Uint8Array([0xFF, 0xD8, 0xFF, 0xE0, 0, 0, 0, 0])]))).toBeNull();
  });
  test('経緯度 (GTModelType 2・GeographicTypeGeoKey 6668)', async () => {
    const keys = [1, 1, 0, 2, 1024, 0, 1, 2, 2048, 0, 1, 6668];
    const g = (await GeoTiff.read(new Blob([makeGeoTiff(100, 100, [0.0001, 0.0001, 0], [0, 0, 0, 139.7, 35.7, 0], keys)])))!;
    expect(g.geographic).toBe(true);
    expect(GeoCrs.fromEpsg(g.epsg, g.geographic).kind).toBe('geo');
  });
});

describe('GeoCrs と toLatLng', () => {
  test('平面直角 (x 東・y 北) を緯度経度に。系の原点は原点の緯度経度', () => {
    const crs = GeoCrs.fromEpsg(6677, false);
    const [lat, lon] = toLatLng(crs, 9, 0, 0)!;
    expect(lat).toBeCloseTo(36, 9);
    expect(lon).toBeCloseTo(139 + 50 / 60, 9);
    // x (東) を増やすと経度が増える
    const p = toLatLng(crs, 9, 1000, 0)!;
    expect(p[1]).toBeGreaterThan(lon);
    expect(PlaneCoords.fromLatLon(9, p[0], p[1])[1]).toBeCloseTo(1000, 3);
  });
  test('系が分からない・日本の外は null', () => {
    expect(toLatLng({ kind: 'plane', zone: null, label: '' }, null, 0, 0)).toBeNull();
    expect(toLatLng({ kind: 'plane', zone: 9, label: '' }, 9, 0, -5e6)).toBeNull();
  });
  test('旧日本測地系・UTM は重ねない。.prj の JGD2011 第 IX 系は重ねる', () => {
    expect(GeoCrs.fromEpsg(30169, false).kind).toBe('no');
    expect(GeoCrs.fromEpsg(4301, true).kind).toBe('no');
    expect(GeoCrs.fromEpsg(6691, false).kind).toBe('no');
    const wkt = 'PROJCS["JGD2011 / Japan Plane Rectangular CS IX",GEOGCS["JGD2011",DATUM["Japanese_Geodetic_Datum_2011",SPHEROID["GRS 1980",6378137,298.257222101]]],PROJECTION["Transverse_Mercator"],AUTHORITY["EPSG","6677"]]';
    expect(GeoCrs.fromPrj(wkt)).toMatchObject({ kind: 'plane', zone: 9 });
    const tokyo = 'PROJCS["Tokyo / Japan Plane Rectangular CS IX",GEOGCS["Tokyo",DATUM["Tokyo"]],AUTHORITY["EPSG","30169"]]';
    expect(GeoCrs.fromPrj(tokyo).kind).toBe('no');
    expect(GeoCrs.fromPrj('GEOGCS["JGD2011",DATUM["Japanese_Geodetic_Datum_2011"]]').kind).toBe('geo');
  });
  test('座標系の手がかりが無いときは値の大きさで見る', () => {
    expect(GeoCrs.guess([139.1, 139.2], [35.1, 35.2]).kind).toBe('geo');
    expect(GeoCrs.guess([-12000, -11000], [35000, 36000])).toMatchObject({ kind: 'plane', zone: null });
  });
});

describe('GeoOverlay (地図を開けるファイルと、同じフォルダの候補)', () => {
  const setFiles = (ids: string[]) => {
    AppState.files = ids.map(id => ({ id, name: id.split('/').pop(), type: /\.(shp|tfw|jgw|txt)$/i.test(id) ? 'cad' : 'image', file: new Blob(['x']) } as any));
    AppState.fileNameAll.clear();
    AppState.files.forEach((f, i) => { const k = f.name.toLowerCase(); AppState.fileNameAll.set(k, (AppState.fileNameAll.get(k) || []).concat([i])); });
  };
  test('ワールドファイル付きの写真・.shp・ワールドファイルから地図を開ける。ワールドファイルの無い JPEG・別のフォルダは開けない', async () => {
    setFiles(['r/A/p1.jpg', 'r/A/P1.JGW', 'r/A/p2.jpg', 'r/A/roads.shp', 'r/B/p3.jpg', 'r/A/p3.jgw']);
    const f = (id: string) => AppState.files.find(x => x.id === id)!;
    expect(await GeoOverlay.subjectOf(f('r/A/p1.jpg'))).toBe(f('r/A/p1.jpg'));
    expect(await GeoOverlay.subjectOf(f('r/A/P1.JGW'))).toBe(f('r/A/p1.jpg'));
    expect(await GeoOverlay.subjectOf(f('r/A/roads.shp'))).toBe(f('r/A/roads.shp'));
    expect(await GeoOverlay.subjectOf(f('r/A/p2.jpg'))).toBeNull();
    expect(await GeoOverlay.subjectOf(f('r/B/p3.jpg'))).toBeNull();   // ワールドファイルは別のフォルダ
    expect(await GeoOverlay.subjectOf(f('r/A/p3.jgw'))).toBeNull();   // 同じ名前の画像は別のフォルダ
  });
  test('候補は同じフォルダの写真地図と .shp。開いたものが先頭', async () => {
    setFiles(['r/A/p1.jpg', 'r/A/p1.jgw', 'r/A/p2.png', 'r/A/p2.pgw', 'r/A/roads.shp', 'r/A/x.jpg', 'r/B/q.shp']);
    const items = await GeoOverlay.collect(AppState.files[2]);
    expect(items.map(i => i.rec.name)).toEqual(['p2.png', 'p1.jpg', 'roads.shp']);
    expect(items.map(i => i.kind)).toEqual(['photo', 'photo', 'shp']);
    expect(items.every(i => i.on)).toBe(true);
    expect(items[0].world!.name).toBe('p2.pgw');
  });
});
