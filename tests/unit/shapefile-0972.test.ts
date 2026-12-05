// @vitest-environment happy-dom
// 【追加 0.972】Shapefile の 0.969 で見送った 5 件: 索引 (.shx)・記録の番号・日本語でない言語ドライバ ID・.prj の投影の数値・Z と M
import { describe, expect, test } from 'vitest';
import { ParseWarn, ShpReader, shxOffsets } from '../../src/cad-engine/index';
import { Prj, ShpEncoding, ShpView } from '../../src/app/formats/geo/shapefile-view';
import { makeShp } from './shp-make';

const buf = (u8: Uint8Array) => u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) as ArrayBuffer;
/** 本体を頭から順にたどって索引 (.shx) を作る */
function makeShx(shp: Uint8Array, offsets?: number[]): Uint8Array {
  const dv = new DataView(shp.buffer, shp.byteOffset, shp.byteLength);
  const offs = offsets || [];
  if (!offsets) for (let o = 100; o + 8 <= shp.length;) { offs.push(o); o += 8 + dv.getInt32(o + 4, false) * 2; }
  const out = new Uint8Array(100 + 8 * offs.length), x = new DataView(out.buffer);
  out.set(shp.subarray(0, 100));
  x.setInt32(24, out.length / 2, false);
  offs.forEach((o, i) => { x.setInt32(100 + 8 * i, o / 2, false); x.setInt32(104 + 8 * i, dv.getInt32(o + 4, false), false); });
  return out;
}
/** 1 番目の記録の後ろに、使われていない 16 バイトをはさむ (索引だけが正しい位置を知っている) */
function withGap(shp: Uint8Array): { shp: Uint8Array; offs: number[] } {
  const dv = new DataView(shp.buffer);
  const first = 108 + dv.getInt32(104, false) * 2;
  const out = new Uint8Array(shp.length + 16);
  out.set(shp.subarray(0, first)); out.set(shp.subarray(first), first + 16);
  new DataView(out.buffer).setInt32(24, out.length / 2, false);
  const offs = [100];
  for (let o = first + 16; o + 8 <= out.length;) { offs.push(o); o += 8 + new DataView(out.buffer).getInt32(o + 4, false) * 2; }
  return { shp: out, offs };
}

describe('索引 (.shx)', () => {
  test('索引があれば記録の位置をそこから取る (本体にすき間があっても全部読める)', () => {
    const g = withGap(makeShp(1, [[1, 2], [3, 4], [5, 6]]));
    ParseWarn.reset();
    const noIx = ShpReader.parse(buf(g.shp), 'g.shp');
    expect(noIx._shp!.records).toBe(1);   // 頭から順に読むと、すき間で止まる
    const d = ShpReader.parse(buf(g.shp), 'g.shp', buf(makeShx(g.shp, g.offs)));
    expect(d.entities()).toHaveLength(3);
    expect(d._shp).toMatchObject({ records: 3, index: 'shx', indexNote: '' });
    expect(d._shp!.offsets).toEqual(g.offs);
  });
  test('索引が本体と合わなければ使わず、頭から順に読む', () => {
    const shp = makeShp(1, [[1, 2], [3, 4]]);
    const shx = makeShx(shp);
    new DataView(shx.buffer).setInt32(108, 7, false);   // 2 番目の位置をずらす
    const d = ShpReader.parse(buf(shp), 's.shp', buf(shx));
    expect(d.entities()).toHaveLength(2);
    expect(d._shp!.index).toBe('shx-bad');
    expect(d._shp!.indexNote).toMatch(/2 番目/);
    expect('bad' in shxOffsets(new DataView(buf(shp)), new ArrayBuffer(10))).toBe(true);
  });
  test('索引が無ければ今までどおり', () => {
    const d = ShpReader.parse(buf(makeShp(1, [[1, 2]])), 's.shp');
    expect(d._shp).toMatchObject({ index: '', offsets: [100], recNos: null });
  });
});

describe('記録の番号', () => {
  test('番号が順番と合わない記録があれば、番号を持つ (属性は順番で引く)', () => {
    const shp = makeShp(1, [[1, 2], [3, 4]]);
    new DataView(shp.buffer).setInt32(128, 9, false);   // 2 番目の記録の番号を 9 に
    const d = ShpReader.parse(buf(shp), 'n.shp');
    expect(d._shp!.recNos).toEqual([1, 9]);
    expect(d._shp!.numberGaps).toBe(1);
  });
});

describe('Z・M (recordZM・read3d)', () => {
  test('線 Z: Z と M の範囲。M の「値なし」は数えない', () => {
    const shp = makeShp(13, [[[[0, 0], [1, 1], [2, 0]]]]);
    const dv = new DataView(shp.buffer);
    const c = 108, at = 44 + 4 + 16 * 3;   // 部分 1 つ・頂点 3 個
    [10, 12.5, 11].forEach((z, i) => dv.setFloat64(c + at + 16 + 8 * i, z, true));
    const mAt = at + 16 + 24;
    [-1e39, 3, 7].forEach((m, i) => dv.setFloat64(c + mAt + 16 + 8 * i, m, true));
    expect(ShpReader.recordZM(dv, 100)).toEqual({ n: 3, z: [10, 12.5], m: [3, 7], mNoData: false });
    const d = ShpReader.read3d(buf(shp));
    expect(d!.lines).toEqual([[[0, 0, 10], [1, 1, 12.5], [2, 0, 11]]]);
  });
  test('点 M の M がすべて値なし、M の無い種類は null', () => {
    const p = makeShp(21, [[1, 2]]);
    new DataView(p.buffer).setFloat64(108 + 20, -1e39, true);
    expect(ShpReader.recordZM(new DataView(p.buffer), 100)).toEqual({ n: 1, z: null, m: null, mNoData: true });
    expect(ShpReader.recordZM(new DataView(makeShp(3, [[[[0, 0], [1, 1]]]]).buffer), 100)).toEqual({ n: 2, z: null, m: null, mNoData: false });
    expect(ShpReader.read3d(buf(makeShp(3, [[[[0, 0], [1, 1]]]])))).toBeNull();
  });
  test('マルチパッチの三角形の帯は面 (3 点ずつ) にする。場面の大きさ', () => {
    const shp = makeShp(31, [[[[0, 0], [10, 0], [0, 10], [10, 10]]]]);
    const dv = new DataView(shp.buffer);
    dv.setInt32(108 + 48, 0, true);   // 部分の種類を三角形の帯 (0) に
    const d = ShpReader.read3d(buf(shp))!;
    expect(d.tris).toHaveLength(6);
    const sc = ShpView.scene3d(d, false)!;
    expect(sc.tins[0].nTri).toBe(2);
    expect(sc.box).toMatchObject({ w: 10, h: 10 });
    const geo = ShpView.scene3d({ lines: [[[135, 35, 0], [135.001, 35.001, 5]]], tris: [], pts: [] }, true)!;
    expect(geo.box.w).toBeGreaterThan(80); expect(geo.box.w).toBeLessThan(100);   // 経度 0.001 度 ≒ 91 m (北緯 35 度)
    expect(geo.box.h).toBeCloseTo(110.574, 2);
  });
});

describe('日本語でない言語ドライバ ID', () => {
  const S = (...b: number[]) => new Uint8Array(b);
  test('Shift_JIS として読めない中身は ID のコードページ', () => {
    const cafe = S(0x43, 0x61, 0x66, 0xE9, 0x20);   // Café (windows-1252)
    expect(ShpEncoding.resolve(null, 0x03, cafe)).toMatchObject({ enc: 'windows-1252' });
    expect(ShpEncoding.resolve(null, 0x57, cafe).enc).toBe('shift_jis');   // 0x57 (その PC の ANSI) は分からない
  });
  test('Shift_JIS として読める中身は Shift_JIS を先にする (既定の 0x03 のまま日本語を書くソフト)', () => {
    const road = S(0x93, 0xB9, 0x98, 0x48);   // 「道路」
    const r = ShpEncoding.resolve(null, 0x03, road);
    expect(r.enc).toBe('shift_jis');
    expect(r.why).toMatch(/0x03/);
  });
  test('UTF-8 の中身は UTF-8', () => {
    expect(ShpEncoding.resolve(null, 0x4D, new TextEncoder().encode('道路')).enc).toBe('utf-8');
  });
});

describe('.prj の投影の数値から平面直角座標系の系', () => {
  const wkt = (lat: number, lon: number, k = 0.9999) => 'PROJCS["My_Local_CS",GEOGCS["GCS_JGD_2011",DATUM["D_JGD_2011",SPHEROID["GRS_1980",6378137.0,298.257222101]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],' +
    'PROJECTION["Transverse_Mercator"],PARAMETER["False_Easting",0.0],PARAMETER["False_Northing",0.0],PARAMETER["Central_Meridian",' + lon + '],PARAMETER["Scale_Factor",' + k + '],PARAMETER["Latitude_Of_Origin",' + lat + '],UNIT["Meter",1.0]]';
  test('第 IX 系の原点 (北緯 36 度・東経 139 度 50 分)', () => {
    expect(Prj.zoneFromParams(wkt(36, 139.833333333333))).toBe(9);
    const d = Prj.describe(wkt(36, 139.833333333333));
    expect(d.zone).toBe(9);
    expect(d.label).toMatch(/第IX系.*投影の数値から/);
  });
  test('縮尺係数・原点が違えば決めない', () => {
    expect(Prj.zoneFromParams(wkt(36, 139.833333333333, 1))).toBe(0);
    expect(Prj.zoneFromParams(wkt(35, 139))).toBe(0);
  });
  test('WKT 2 の名前', () => {
    const w2 = 'PROJCRS["x",BASEGEOGCRS["JGD2011",DATUM["Japanese Geodetic Datum 2011",ELLIPSOID["GRS 1980",6378137,298.257222101]]],CONVERSION["c",METHOD["Transverse Mercator"],' +
      'PARAMETER["Latitude of natural origin",33],PARAMETER["Longitude of natural origin",131],PARAMETER["Scale factor at natural origin",0.9999],PARAMETER["False easting",0],PARAMETER["False northing",0]]]';
    expect(Prj.zoneFromParams(w2)).toBe(2);
  });
});
