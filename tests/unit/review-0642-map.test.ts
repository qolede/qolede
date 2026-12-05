// @vitest-environment happy-dom
// 【追加 0.652】0.642 の詳細広範囲追加レビュー (reports/コードレビュー_Qolédé0642_詳細広範囲追加_20261107.md) の X04・X05。地図 (GML・GeoJSON)。
// 入力はレビューの台本 (reports/review-0642-expanded-check.cjs) と同じ形。
import { describe, expect, test } from 'vitest';
import { GeoMap } from '../../src/app/formats/geo/geo-map';

const G = 'xmlns:gml="http://www.opengis.net/gml/3.2"';
const coords = (text: string, ext = 'gml') => GeoMap.clean(GeoMap.convert(text, ext)).map(f => (f.geometry as { coordinates: unknown }).coordinates);

describe('X04 GML の次元は、数の並びを持つ要素自身からも読む', () => {
  test('posList 自身の srsDimension="3" で、高さを落として 2 点にする', () => {
    const c = coords('<gml:LineString ' + G + ' srsName="http://www.opengis.net/def/crs/OGC/0/CRS84h"><gml:posList srsDimension="3">139 35 10 140 36 20</gml:posList></gml:LineString>');
    expect(c).toEqual([[[139, 35], [140, 36]]]);
  });
  test('外側に書いた次元は今までどおり', () => {
    const c = coords('<gml:LineString ' + G + ' srsName="http://www.opengis.net/def/crs/OGC/0/CRS84h" srsDimension="3"><gml:posList>139 35 10 140 36 20</gml:posList></gml:LineString>');
    expect(c).toEqual([[[139, 35], [140, 36]]]);
  });
  test('pos が 1 点ずつ 3 次元・4 次元でも、2 次元でも読む', () => {
    const c = coords('<gml:LineString ' + G + ' srsName="CRS84"><gml:pos srsDimension="3">139 35 10</gml:pos><gml:pos srsDimension="4">140 36 20 0</gml:pos><gml:pos>141 37</gml:pos></gml:LineString>');
    expect(c).toEqual([[[139, 35], [140, 36], [141, 37]]]);
  });
  test('posList 自身の srsName も見る。数が次元で割り切れなければ知らせる', () => {
    const conv = GeoMap.convert('<gml:LineString ' + G + '><gml:posList srsName="CRS84" srsDimension="3">139 35 10 140 36 20 141</gml:posList></gml:LineString>', 'gml');
    expect(GeoMap.clean(conv).map(f => (f.geometry as { coordinates: unknown }).coordinates)).toEqual([[[139, 35], [140, 36]]]);
    expect(conv.notes.join('/')).toMatch(/割り切れない並び 1 個/);
  });
});

describe('X05 GeoJSON の壊れた座標は、その部分だけ飛ばす', () => {
  const fc = (geoms: unknown[]) => JSON.stringify({ type: 'FeatureCollection', features: geoms.map(g => ({ type: 'Feature', properties: {}, geometry: g })) });
  test('null の点を含む線と正しい点: 例外にならず、正しい点と線の残りを描き、数を知らせる', () => {
    const conv = GeoMap.convert(fc([{ type: 'Point', coordinates: [139, 35] }, { type: 'LineString', coordinates: [[139, 35], null, [140, 36]] }]), 'geojson');
    const f = GeoMap.clean(conv);
    expect(f.map(x => (x.geometry as { coordinates: unknown }).coordinates)).toEqual([[139, 35], [[139, 35], [140, 36]]]);
    expect(conv.notes.join('/')).toMatch(/1 点は描いていません/);
  });
  test('null の輪・文字・オブジェクト・欠けた座標も飛ばす。Multi… も同じに確かめる', () => {
    const conv = GeoMap.convert(fc([
      { type: 'Polygon', coordinates: [null, [[139, 35], [140, 35], [140, 36], [139, 35]]] },
      { type: 'Point', coordinates: 'x' },
      { type: 'Point', coordinates: { a: 1 } },
      { type: 'LineString' },
      { type: 'MultiPoint', coordinates: [[139, 35], null, ['a', 1]] },
      { type: 'MultiLineString', coordinates: [null, [[139, 35], [140, 36]]] },
      { type: 'MultiPolygon', coordinates: [[null], [[[139, 35], [140, 35], [140, 36], [139, 35]]]] },
      { type: 'GeometryCollection', geometries: [{ type: 'Point', coordinates: null }, { type: 'Point', coordinates: [139, 35] }] },
    ]), 'geojson');
    const f = GeoMap.clean(conv);
    // 【変更 0.691】外周 (先頭の輪) が null の Polygon は描かない (穴を外周にしない。0.680 のレビューの地図の外周)
    expect(f.map(x => x.geometry && x.geometry.type)).toEqual(['MultiPoint', 'MultiLineString', 'MultiPolygon', 'GeometryCollection']);
    expect((f[0].geometry as unknown as { coordinates: unknown }).coordinates).toEqual([[139, 35]]);
  });
  test('地図の表示 (show) でも例外にならない (オフラインの案内まで進む)', () => {
    const host = document.createElement('div');
    expect(() => GeoMap.show(host, fc([{ type: 'LineString', coordinates: [[139, 35], null] }]), 'geojson')).not.toThrow();
  });
});
