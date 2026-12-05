// @vitest-environment happy-dom
// 【追加 0.1107】JGD2024 (測地成果2024) の見分け。「日本測地系2024」・全角の数字を旧日本測地系と取り違えない。EPSG の複合の座標系の番号から系を読む
import { describe, expect, test } from 'vitest';
import { GEOGRAPHIC_EPSG, PlaneCoords, zoneOfEpsg } from '../../src/app/formats/geo/plane-coords';
import { Prj } from '../../src/app/formats/geo/shapefile-view';
import { gridCrsOfSrs } from '../../src/app/formats/geo/grid-read';
import { planeOfSrs } from '../../src/app/formats/geo/geo-map';
import { codeMeaning } from '../../src/app/delivery/file-kinds';

describe('測地系の名前', () => {
  test('日本測地系2024・測地成果2024・全角の数字は世界測地系 (JGD)', () => {
    for (const d of ['日本測地系2024', '日本測地系 2024', '日本測地系２０２４', '日本測地系２０１１', '日本測地系(2011)', 'JGD2024', '測地成果2024'])
      expect(PlaneCoords.info({ horizontalDatum: d }).datum, d).toBe('jgd');
    expect(PlaneCoords.info({ name: '日本測地系２０２４ 平面直角座標系第９系' })).toMatchObject({ datum: 'jgd', zone: 9 });
  });
  test('旧日本測地系は今までどおり', () => {
    for (const d of ['旧日本測地系', '日本測地系', 'Tokyo', 'TD']) expect(PlaneCoords.info({ horizontalDatum: d }).datum, d).toBe('tokyo');
    expect(PlaneCoords.info({ name: '日本測地系 第 7 系' }).datum).toBe('tokyo');
  });
});

describe('EPSG の番号', () => {
  test('今までの番号', () => {
    expect(zoneOfEpsg(6669)).toEqual({ zone: 1, tokyo: false });
    expect(zoneOfEpsg(6687)).toEqual({ zone: 19, tokyo: false });
    expect(zoneOfEpsg(2451)).toEqual({ zone: 9, tokyo: false });
    expect(zoneOfEpsg(30169)).toEqual({ zone: 9, tokyo: true });
    expect(zoneOfEpsg(6668)).toBeNull();
  });
  test('JGD2024 の平面直角 + 標高の複合の座標系', () => {
    expect(zoneOfEpsg(10162)).toEqual({ zone: 1, tokyo: false });
    expect(zoneOfEpsg(10174)).toEqual({ zone: 13, tokyo: false });
    expect(zoneOfEpsg(11319)).toEqual({ zone: 1, tokyo: false });
    expect(zoneOfEpsg(11327)).toEqual({ zone: 9, tokyo: false });
    expect(zoneOfEpsg(11330)).toEqual({ zone: 12, tokyo: false });
    expect(zoneOfEpsg(11333)).toEqual({ zone: 13, tokyo: false });
    expect(zoneOfEpsg(11336)).toEqual({ zone: 14, tokyo: false });
    for (const e of [10161, 10175, 11318, 11331, 11332, 11334, 11335, 11337]) expect(zoneOfEpsg(e), String(e)).toBeNull();
    expect(PlaneCoords.info({ epsgCode: 'EPSG:11327' })).toMatchObject({ zone: 9, datum: 'jgd' });
    expect(PlaneCoords.info({ epsgCode: '１０１６８' })).toMatchObject({ zone: 7 });
    expect(planeOfSrs('http://www.opengis.net/def/crs/EPSG/0/11327')).toEqual({ zone: 9, tokyo: false });
    expect(GEOGRAPHIC_EPSG).toContain(6697);
  });
  test('Shapefile の .prj (WKT2 の複合の座標系)', () => {
    const wkt = 'COMPOUNDCRS["JGD2024 / Japan Plane Rectangular CS IX + JGD2024 (vertical) height",PROJCRS["JGD2024 / Japan Plane Rectangular CS IX",BASEGEOGCRS["JGD2024",DATUM["Japanese Geodetic Datum 2024",ELLIPSOID["GRS 1980",6378137,298.257222101]]]],VERTCRS["JGD2024 (vertical) height"],ID["EPSG",11327]]';
    const d = Prj.describe(wkt);
    expect(d.zone).toBe(9);
    expect(d.label).toContain('JGD2024');
    const noName = 'COMPOUNDCRS["x",PROJCRS["y"],VERTCRS["z"],ID["EPSG",10168]]';
    expect(Prj.describe(noName).zone).toBe(7);
  });
  test('グリッドの座標系の名前', () => {
    expect(gridCrsOfSrs('EPSG:6697').kind).toBe('geo');
    expect(gridCrsOfSrs('JGD2024').kind).toBe('geo');
    expect(gridCrsOfSrs('EPSG:11327')).toMatchObject({ kind: 'plane', zone: 9 });
  });
});

describe('管理ファイルの測地系のコード', () => {
  test('R8.2 の要領の 03 (JGD2024) と 99 (対象施設なし)', () => {
    expect(codeMeaning('測地系', '03')).toBe('世界測地系 JGD2024');
    expect(codeMeaning('測地系', '99')).toBe('対象施設なし');
    expect(codeMeaning('測地系', '02')).toBe('世界測地系 JGD2011');
  });
});
