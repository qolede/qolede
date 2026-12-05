// @vitest-environment happy-dom
// 【追加 0.814】0.701 のレビューの KML 軌跡省略・GML 未対応投影座標、0.720 のレビューの点群地図補間精度。
// レビューの台本は 0.762 からの組み立てでは中を取り出せないので、同じ入力をここで試す
import { describe, expect, test } from 'vitest';
import { GeoMap } from '../../src/app/formats/geo/geo-map';

const kml = (body: string) => `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2" xmlns:gx="http://www.google.com/kml/ext/2.2"><Document>${body}</Document></kml>`;
const pt = '<Placemark><name>P</name><Point><coordinates>139.0,35.0</coordinates></Point></Placemark>';
const track = '<Placemark><name>T</name><gx:Track><when>2020-01-01T00:00:00Z</when><when>2020-01-01T00:01:00Z</when>'
  + '<gx:coord>139.0 35.0 10</gx:coord><gx:coord>139.1 35.1 12</gx:coord></gx:Track></Placemark>';

describe('KML の軌跡 (gx:Track)', () => {
  test('地点と混ざっていても、軌跡を線で描き、時刻を使わないことを知らせる', () => {
    const c = GeoMap.fromKml(kml(pt + track));
    expect(GeoMap.clean(c).length).toBe(2);
    expect(c.features[1].geometry).toEqual({ type: 'LineString', coordinates: [[139.0, 35.0], [139.1, 35.1]] });
    expect(c.notes.join()).toContain('軌跡 (gx:Track) 1 本');
  });
  test('gx:MultiTrack は中の軌跡をまとめる。拡張の名前空間でない Track は今までどおり描かない', () => {
    const c = GeoMap.fromKml(kml('<Placemark><gx:MultiTrack>' + track.replace(/<\/?Placemark>|<name>T<\/name>/g, '').repeat(2) + '</gx:MultiTrack></Placemark>'));
    expect((c.features[0].geometry as any).geometries.length).toBe(2);
    const o = GeoMap.fromKml(kml('<Placemark><Track xmlns="urn:other"><coord>139 35</coord></Track></Placemark>'));
    expect(o.features[0].geometry).toBeNull();
  });
});

describe('GML の座標系', () => {
  const gml = (srs: string, pos: string) => `<?xml version="1.0"?><gml:FeatureCollection xmlns:gml="http://www.opengis.net/gml/3.2"><gml:featureMember><F><geom><gml:Point srsName="${srs}"><gml:pos>${pos}</gml:pos></gml:Point></geom></F></gml:featureMember></gml:FeatureCollection>`;
  test('対応していない投影座標系 (EPSG:3857) は経緯度とみなさず、描かずに知らせる', () => {
    const c = GeoMap.fromGml(gml('EPSG:3857', '139 35'));
    expect(GeoMap.clean(c).length).toBe(0);
    expect(c.notes.join()).toContain('対応していない座標系 (EPSG:3857)');
  });
  test('経緯度の座標系と、名前の無いものは今までどおり', () => {
    for (const srs of ['EPSG:4326', 'urn:ogc:def:crs:EPSG::6668', 'http://www.opengis.net/def/crs/EPSG/0/4326']) {
      const c = GeoMap.fromGml(gml(srs, '35 139'));
      expect(c.features[0].geometry).toEqual({ type: 'Point', coordinates: [139, 35] });
      expect(c.notes).toEqual([]);
    }
    const c = GeoMap.fromGml(gml('', '35 139').replace(' srsName=""', ''));
    expect(c.features[0].geometry).toEqual({ type: 'Point', coordinates: [139, 35] });
  });
});
