// @vitest-environment happy-dom
// 【追加 0.476】GeoJSON・KML・GML の地図 (src/app/formats/geo/geo-map.ts) の読み取りの単体試験。地図そのものは画面で見る。
import { describe, expect, test } from 'vitest';
import { GeoMap } from '../../src/app/formats/geo/geo-map';

describe('地図にできるか', () => {
  test('拡張子と、.json は中身の頭で決める', () => {
    expect(['geojson', 'kml', 'gml'].map(e => GeoMap.isGeo(e))).toEqual([true, true, true]);
    expect(GeoMap.isGeo('json', '{"type":"FeatureCollection","features":[]}')).toBe(true);
    expect(GeoMap.isGeo('json', '{"a":1}')).toBe(false);
    expect(GeoMap.isGeo('xml', '<a/>')).toBe(false);
  });
});

describe('読み取り', () => {
  test('KML は Placemark ごとに経度・緯度で読み、名前と Data を属性にする', () => {
    const c = GeoMap.convert('<kml xmlns="http://www.opengis.net/kml/2.2"><Document>' +
      '<Placemark><name>起点</name><ExtendedData><Data name="測点"><value>No.0</value></Data></ExtendedData><Point><coordinates>135.12,35.12,0</coordinates></Point></Placemark>' +
      '<Placemark><LineString><coordinates>135.12,35.12 135.13,35.13</coordinates></LineString></Placemark></Document></kml>', 'kml');
    expect(c.features.length).toBe(2);
    expect(c.features[0].properties).toEqual({ '名前': '起点', '測点': 'No.0' });
    expect(c.features[0].geometry).toEqual({ type: 'Point', coordinates: [135.12, 35.12] });
    expect(c.features[1].geometry).toEqual({ type: 'LineString', coordinates: [[135.12, 35.12], [135.13, 35.13]] });
  });
  test('GML は緯度・経度の順の座標系を経度・緯度に直し、持ち主の要素の値を属性にする', () => {
    const c = GeoMap.convert('<gml:FeatureCollection xmlns:gml="http://www.opengis.net/gml/3.2" xmlns:f="urn:f">' +
      '<gml:featureMember><f:GCP><f:name>〇〇</f:name><f:pos><gml:Point srsName="fguid:jgd2011.bl"><gml:pos>35.123 135.123</gml:pos></gml:Point></f:pos></f:GCP></gml:featureMember>' +
      '<gml:featureMember><f:Rd><f:loc><gml:Curve srsName="EPSG:6668"><gml:segments><gml:LineStringSegment><gml:posList>37.1 138.1 37.2 138.2</gml:posList></gml:LineStringSegment></gml:segments></gml:Curve></f:loc></f:Rd></gml:featureMember>' +
      '</gml:FeatureCollection>', 'gml');
    expect(c.features.length).toBe(2);
    expect(c.features[0].properties).toMatchObject({ '種類': 'GCP', name: '〇〇' });
    expect(c.features[0].geometry).toEqual({ type: 'Point', coordinates: [135.123, 35.123] });
    expect(c.features[1].geometry).toEqual({ type: 'LineString', coordinates: [[138.1, 37.1], [138.2, 37.2]] });
  });
  test('平面直角座標の GML は、系が分かれば緯度経度に直す (0.575。0.574 までは描かなかった)', () => {
    const c = GeoMap.convert('<gml:Point xmlns:gml="http://www.opengis.net/gml/3.2" srsName="EPSG:6676"><gml:pos>-12345.6 6789.0</gml:pos></gml:Point>', 'gml');
    expect(GeoMap.clean(c).length).toBe(1);
    expect(c.plane).toMatchObject({ auto: 8, need: false });
  });
  test('経緯度の範囲に入らない座標は落とす', () => {
    const c = GeoMap.convert(JSON.stringify({ type: 'FeatureCollection', features: [
      { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [500000, 4000000] } },
      { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [139.7, 35.6] } }] }), 'geojson');
    expect(GeoMap.clean(c).length).toBe(1);
    expect(c.notes.join()).toContain('1 点');
  });
});

// 【追加 0.2061】平面直角座標の GeoJSON (2008 年の版の crs。GDAL・QGIS が書く形)。座標は 東・北 の順
describe('0.2061 GeoJSON の crs (平面直角座標)', () => {
  // 第 9 系の原点 (北緯 36°、東経 139°50′) から 北へ -10 km・東へ 5 km
  const fc = (crs: unknown, pts: number[][]) => JSON.stringify({ type: 'FeatureCollection', ...(crs ? { crs } : {}), features: pts.map(p => ({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: p } })) });
  test('name の EPSG:6677 (JGD2011 第 9 系) は緯度経度に直して描く', () => {
    const c = GeoMap.convert(fc({ type: 'name', properties: { name: 'urn:ogc:def:crs:EPSG::6677' } }, [[5000, -10000, 12.5]]), 'geojson');
    const f = GeoMap.clean(c);
    expect(f.length).toBe(1);
    const p = (f[0].geometry as { coordinates: number[] }).coordinates;
    expect(p[0]).toBeCloseTo(139.8890, 3);   // 東へ 5 km
    expect(p[1]).toBeCloseTo(35.9099, 3);    // 南へ 10 km
    expect(p[2]).toBe(12.5);                  // 高さはそのまま
    expect(c.plane).toMatchObject({ auto: 9, need: false });
    expect(c.notes.join()).not.toContain('経緯度でない');
  });
  test('type EPSG の code と、type OGC の urn も読む', () => {
    for (const crs of [{ type: 'EPSG', properties: { code: 6677 } }, { type: 'OGC', properties: { urn: 'urn:ogc:def:crs:EPSG:6.18.3:6677' } }]) {
      const c = GeoMap.convert(fc(crs, [[5000, -10000]]), 'geojson');
      expect(c.plane?.auto).toBe(9);
      expect(GeoMap.clean(c).length).toBe(1);
    }
  });
  test('X↔Y を選ぶと 北・東 の順とみる', () => {
    const c = GeoMap.convert(fc({ type: 'name', properties: { name: 'EPSG:6677' } }, [[-10000, 5000]]), 'geojson', { swap: true });
    const p = (GeoMap.clean(c)[0].geometry as { coordinates: number[] }).coordinates;
    expect(p[0]).toBeCloseTo(139.8890, 3);
  });
  test('crs が無く、どの点も経緯度の範囲を超えるときは系を選んでもらう', () => {
    const c = GeoMap.convert(fc(null, [[5000, -10000], [6000, -11000]]), 'geojson');
    expect(c.features.length).toBe(0);
    expect(c.plane).toMatchObject({ auto: null, need: true });
    const c2 = GeoMap.convert(fc(null, [[5000, -10000]]), 'geojson', { zone: 9 });
    expect(GeoMap.clean(c2).length).toBe(1);
  });
  test('旧日本測地系 (EPSG:30169) は描かない', () => {
    const c = GeoMap.convert(fc({ type: 'name', properties: { name: 'EPSG:30169' } }, [[5000, -10000]]), 'geojson');
    expect(c.features.length).toBe(0);
    expect(c.notes.join()).toContain('旧日本測地系');
  });
  test('経緯度の crs (JGD2011 の 6668・CRS84) は今までどおり', () => {
    for (const name of ['urn:ogc:def:crs:EPSG::6668', 'urn:ogc:def:crs:OGC:1.3:CRS84']) {
      const c = GeoMap.convert(fc({ type: 'name', properties: { name } }, [[139.7, 35.6]]), 'geojson');
      expect(c.plane).toBeUndefined();
      expect(c.notes.length).toBe(0);
      expect(GeoMap.clean(c).length).toBe(1);
    }
  });
});
