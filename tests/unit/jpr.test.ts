// 【追加 0.484】平面直角座標と緯度経度の変換 (src/app/formats/geo/plane-coords.ts) の単体試験。
import { describe, expect, test } from 'vitest';
import { PlaneCoords } from '../../src/app/formats/geo/plane-coords';

describe('平面直角座標', () => {
  test('原点の緯度経度は (0, 0) になり、逆も同じ (第 IX 系: 北緯 36 度・東経 139 度 50 分)', () => {
    const [x, y] = PlaneCoords.fromLatLon(9, 36, 139 + 50 / 60);
    expect(Math.abs(x)).toBeLessThan(1e-6);
    expect(Math.abs(y)).toBeLessThan(1e-6);
    const [lat, lon] = PlaneCoords.toLatLon(9, 0, 0);
    expect(lat).toBeCloseTo(36, 9);
    expect(lon).toBeCloseTo(139 + 50 / 60, 9);
  });
  test('19 の系すべてで、往復して元に戻る (1 mm より小さい差)', () => {
    for (let z = 1; z <= 19; z++) {
      const [lat0, lon0] = PlaneCoords.ORIGIN[z - 1];
      for (const [dx, dy] of [[0.3, -0.2], [-0.5, 0.4], [0.9, 0.9], [-0.9, -0.9]]) {
        const lat = lat0 + dx, lon = lon0 + dy;
        const [x, y] = PlaneCoords.fromLatLon(z, lat, lon);
        const [la, lo] = PlaneCoords.toLatLon(z, x, y);
        // 緯度・経度 1e-9 度は約 0.1 mm
        expect(Math.abs(la - lat)).toBeLessThan(1e-9);
        expect(Math.abs(lo - lon)).toBeLessThan(1e-9);
      }
    }
  });
  test('〇〇〇 (第 IX 系) は、原点から南へ約 35 km・西へ約 6 km', () => {
    const [x, y] = PlaneCoords.fromLatLon(9, 35.681236, 139.767125);
    expect(x).toBeGreaterThan(-35400);
    expect(x).toBeLessThan(-35100);
    expect(y).toBeGreaterThan(-6200);
    expect(y).toBeLessThan(-5800);
  });
  test('実データの座標 (第 VII 系, X -71259, Y -8980) は、岐阜・愛知のあたりに入る', () => {
    const [lat, lon] = PlaneCoords.toLatLon(7, -71258.964, -8980.18);
    expect(lat).toBeGreaterThan(35.2);
    expect(lat).toBeLessThan(35.5);
    expect(lon).toBeGreaterThan(136.9);
    expect(lon).toBeLessThan(137.2);
  });
});

describe('座標系の見つけ方', () => {
  test('EPSG・英語の名前・第 n 系・n(X,Y) のどれからでも系を決める', () => {
    expect(PlaneCoords.info({ epsgCode: '6676' }).zone).toBe(8);
    expect(PlaneCoords.info({ epsgCode: 'EPSG:2451' }).zone).toBe(9);
    expect(PlaneCoords.info({ name: 'JGD2011 / Japan Plane Rectangular CS VII' }).zone).toBe(7);
    expect(PlaneCoords.info({ name: 'x', desc: '第 7 系' }).zone).toBe(7);
    expect(PlaneCoords.info({ name: 'y', horizontalCoordinateSystemName: '9(X,Y)' }).zone).toBe(9);
    expect(PlaneCoords.info({ name: '平面直角座標系 VIII 系' }).zone).toBe(8);
    expect(PlaneCoords.info({ name: '見つからない' }).zone).toBeNull();
    expect(PlaneCoords.info({ name: 'JGD2011 / Japan Plane Rectangular CS XX' }).zone).toBeNull();
  });
  test('旧日本測地系 (Tokyo Datum) は区別する', () => {
    expect(PlaneCoords.info({ epsgCode: '30169' }).datum).toBe('tokyo');
    expect(PlaneCoords.info({ name: 'a', horizontalDatum: 'TD' }).datum).toBe('tokyo');
    expect(PlaneCoords.info({ name: 'a', horizontalDatum: 'JGD2011' }).datum).toBe('jgd');
    expect(PlaneCoords.info({ name: 'a' }).datum).toBe('jgd');
  });
});
