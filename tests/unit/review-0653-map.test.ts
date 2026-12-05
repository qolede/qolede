// @vitest-environment happy-dom
// 【追加 0.691】0.653 のレビューの X29・X32・X43 と、0.680 のレビューの地図の可視性と外周・KML ポリゴンの塗り・GeoJSON 形式判定・GML 座標の組。地図。
// 入力はレビューの台本 (reports/review-0653-geo-curve-srs-check.cjs・gml-surface-patches-check.cjs・review-0680-map-*・geojson-detection-check.cjs・gml-coordinate-tuples-check.cjs) と同じ形。
import { describe, expect, test } from 'vitest';
import { GeoMap } from '../../src/app/formats/geo/geo-map';

const G = 'xmlns:gml="http://www.opengis.net/gml/3.2"';
const K = 'xmlns="http://www.opengis.net/kml/2.2"';
const geoms = (text: string, ext: string) => GeoMap.clean(GeoMap.convert(text, ext)).map(f => f.geometry as unknown as { type: string; coordinates?: unknown; geometries?: unknown[] });

describe('X29 GML Curve の区間をつなぐ', () => {
  test('2 つの LineStringSegment を 1 本の線にする (つなぎ目の同じ点は 1 つ)', () => {
    const g = geoms('<root ' + G + '><gml:Curve srsName="urn:ogc:def:crs:OGC:1.3:CRS84"><gml:segments><gml:LineStringSegment><gml:posList>139 35 140 36</gml:posList></gml:LineStringSegment>' +
      '<gml:LineStringSegment><gml:posList>140 36 141 37</gml:posList></gml:LineStringSegment></gml:segments></gml:Curve></root>', 'gml');
    expect(g[0].coordinates).toEqual([[139, 35], [140, 36], [141, 37]]);
  });
});

describe('X32 単独の GeometryCollection', () => {
  test('地物として描く (Feature で包んだものと同じ)', () => {
    const coll = { type: 'GeometryCollection', geometries: [{ type: 'Point', coordinates: [139, 35] }] };
    expect(geoms(JSON.stringify(coll), 'geojson').map(x => x.type)).toEqual(['GeometryCollection']);
    expect(geoms(JSON.stringify({ type: 'Feature', properties: {}, geometry: coll }), 'geojson').map(x => x.type)).toEqual(['GeometryCollection']);
  });
});

describe('X43 GML Surface の複数のパッチ', () => {
  const ring = (c: string) => '<gml:exterior><gml:LinearRing><gml:posList>' + c + '</gml:posList></gml:LinearRing></gml:exterior>';
  test('パッチごとの面 (MultiPolygon) にする。1 つなら Polygon。穴は内周として後ろに', () => {
    const two = geoms('<root ' + G + '><gml:Surface srsName="CRS84"><gml:patches><gml:PolygonPatch>' + ring('139 35 140 35 140 36 139 35') + '</gml:PolygonPatch><gml:PolygonPatch>' + ring('140 35 141 35 141 36 140 35') + '</gml:PolygonPatch></gml:patches></gml:Surface></root>', 'gml');
    expect(two[0].type).toBe('MultiPolygon');
    expect((two[0].coordinates as unknown[]).length).toBe(2);
    const hole = geoms('<root ' + G + '><gml:Polygon srsName="CRS84"><gml:interior><gml:LinearRing><gml:posList>139.4 35.4 139.6 35.4 139.6 35.6 139.4 35.4</gml:posList></gml:LinearRing></gml:interior>' + ring('139 35 140 35 140 36 139 35') + '</gml:Polygon></root>', 'gml');
    expect(hole[0].type).toBe('Polygon');
    expect((hole[0].coordinates as number[][][])[0][1]).toEqual([140, 35]);   // 外周が先
  });
});

describe('地図の可視性と外周', () => {
  test('KML の visibility が 0・false の地物と、その指定のフォルダーの中の地物は描かない', () => {
    const pm = (name: string, vis = '') => '<Placemark><name>' + name + '</name>' + vis + '<Point><coordinates>139,35</coordinates></Point></Placemark>';
    const c = GeoMap.convert('<kml ' + K + '><Document>' + pm('見える') + pm('隠す', '<visibility>0</visibility>') +
      '<Folder><visibility>false</visibility>' + pm('フォルダーごと隠す', '<visibility>1</visibility>') + '</Folder></Document></kml>', 'kml');
    expect(c.features.map(f => f.properties['名前'])).toEqual(['見える']);
    expect(c.notes.join('/')).toMatch(/visibility\) の地物 2 件/);
  });
  test('GeoJSON の外周が描けなければ、穴を外周にせず、その面を描かない', () => {
    const poly = (outer: number[][]) => JSON.stringify({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [outer, [[139.4, 35.4], [139.6, 35.4], [139.6, 35.6], [139.4, 35.4]]] } });
    expect(geoms(poly([[139, 35], [140, 35], [140, 36], [139, 35]]), 'geojson')[0].coordinates).toHaveLength(2);
    expect(geoms(poly([[139, 35], [140, 95], [140, 96], [139, 97], [139, 98]]), 'geojson')).toEqual([]);
  });
});

describe('KML ポリゴンの塗り', () => {
  test('PolyStyle の fill・outline と色 (aabbggrr) を地物に持つ。共有の Style・StyleMap も引く', () => {
    const c = GeoMap.convert('<kml ' + K + '><Document><Style id="s"><PolyStyle><fill>0</fill><outline>1</outline><color>800000ff</color></PolyStyle><LineStyle><color>ff00ff00</color><width>2</width></LineStyle></Style>' +
      '<StyleMap id="m"><Pair><key>normal</key><styleUrl>#s</styleUrl></Pair></StyleMap>' +
      '<Placemark><styleUrl>#m</styleUrl><Polygon><outerBoundaryIs><LinearRing><coordinates>139,35 140,35 140,36 139,35</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>' +
      '<Placemark><Polygon><outerBoundaryIs><LinearRing><coordinates>139,35 140,35 140,36 139,35</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark></Document></kml>', 'kml');
    expect(c.features[0].style).toEqual({ fill: false, stroke: true, fillColor: '#ff0000', fillOpacity: 128 / 255, color: '#00ff00', opacity: 1, weight: 2 });
    expect(c.features[1].style).toBeUndefined();
  });
});

describe('GeoJSON 形式判定', () => {
  test('.json は一番外の type で見分ける (属性が長く type が後ろでも)', () => {
    const late = JSON.stringify({ properties: { 注記: 'あ'.repeat(5000) }, geometry: { type: 'Point', coordinates: [139, 35] }, type: 'Feature' });
    expect(GeoMap.isGeo('json', late)).toBe(true);
    expect(GeoMap.isGeo('json', JSON.stringify({ type: 'GeometryCollection', geometries: [] }))).toBe(true);
    expect(GeoMap.isGeo('json', JSON.stringify({ type: 'Point', coordinates: [139, 35] }))).toBe(true);
    expect(GeoMap.isGeo('json', JSON.stringify({ type: 'other', a: 1 }))).toBe(false);
    expect(GeoMap.isGeo('json', '{"type":"FeatureCollection","features":[{"type":"Feature"')).toBe(true);   // 途中で切れたもの
  });
});

describe('GML 座標の組', () => {
  const line = (attrs: string, c: string, srs = 'EPSG:4326') => geoms('<root ' + G + '><gml:LineString srsName="' + srs + '"><gml:coordinates' + attrs + '>' + c + '</gml:coordinates></gml:LineString></root>', 'gml')[0]?.coordinates;
  test('点ごとに組み、高さは落とす。ts・cs・decimal を使う', () => {
    expect(line('', '35.1,139.1 35.2,139.2')).toEqual([[139.1, 35.1], [139.2, 35.2]]);
    expect(line('', '35.1,139.1,25 35.2,139.2,30', 'EPSG:4979')).toEqual([[139.1, 35.1], [139.2, 35.2]]);
    expect(line(' decimal="," cs=";" ts="|"', '35,1;139,1|35,2;139,2')).toEqual([[139.1, 35.1], [139.2, 35.2]]);
  });
});
