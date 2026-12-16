// @vitest-environment happy-dom
// 【追加 0.5611】誤り・安定のレビュー 13 巡目の 10 回目 (126 回目)
//   S1 図形の集まり (GeoJSON・TopoJSON の GeometryCollection、KML の MultiGeometry) を深く入れ子にすると RangeError で地図が出なかった
import { describe, expect, test } from 'vitest';
import { GeoMap } from '../../src/app/formats/geo/geo-map';
import { drawFeatures } from '../../src/app/shell/thumb-extra';

(globalThis as unknown as { window: unknown }).window ??= globalThis;
const fakeCtx = () => new Proxy({}, { get: (_t, k: string) => (k === 'canvas' ? { width: 150, height: 150 } : () => {}), set: () => true }) as unknown as CanvasRenderingContext2D;

const nest = (depth: number, inner: string) => '{"type":"GeometryCollection","geometries":['.repeat(depth) + inner + ']}'.repeat(depth);
const PT = '{"type":"Point","coordinates":[139.7,35.6]}';
const fc = (geom: string) => '{"type":"FeatureCollection","features":[{"type":"Feature","properties":{},"geometry":' + geom + '}]}';

describe('S1 深い入れ子の図形の集まり', () => {
  test('GeoJSON: 5 千段でも例外にせず、深い所は知らせて描かない。ほかの地物は描く', () => {
    const t = '{"type":"FeatureCollection","features":[{"type":"Feature","properties":{},"geometry":' + nest(5000, PT) + '},{"type":"Feature","properties":{},"geometry":' + PT + '}]}';
    const c = GeoMap.convert(t, 'geojson');
    const out = GeoMap.clean(c);
    expect(out).toHaveLength(1);
    expect(c.notes.join()).toContain('32 段より深い');
  });
  test('GeoJSON: 32 段までは今までどおり描く', () => {
    const c = GeoMap.convert(fc(nest(32, PT)), 'geojson');
    expect(GeoMap.clean(c)).toHaveLength(1);
    expect(c.notes).toEqual([]);
  });
  test('TopoJSON: 5 千段でも例外にしない', () => {
    const t = '{"type":"Topology","arcs":[],"objects":{"a":{"type":"GeometryCollection","geometries":[' + nest(5000, PT) + ',' + PT + ']}}}';
    const c = GeoMap.convert(t, 'topojson');
    expect(GeoMap.clean(c)).toHaveLength(1);
    expect(c.notes.join()).toContain('32 段より深い');
  });
  const kml = (body: string) => '<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2" xmlns:gx="http://www.google.com/kml/ext/2.2"><Document>' + body + '</Document></kml>';
  test('KML: MultiGeometry の深い入れ子は知らせて描かない', () => {
    const deep = '<MultiGeometry>'.repeat(40) + '<Point><coordinates>139.7,35.6</coordinates></Point>' + '</MultiGeometry>'.repeat(40);
    const c = GeoMap.convert(kml('<Placemark>' + deep + '</Placemark><Placemark><Point><coordinates>139.7,35.6</coordinates></Point></Placemark>'), 'kml');
    expect(GeoMap.clean(c)).toHaveLength(1);
    expect(c.notes.join()).toContain('32 段より深い');
  });
  test('KML: 子の多い MultiGeometry・gx:MultiTrack は全部描く (子の番号を深さにしない)', () => {
    const pts = Array.from({ length: 50 }, (_, i) => '<Point><coordinates>139.' + i + ',35.6</coordinates></Point>').join('');
    const trk = Array.from({ length: 40 }, (_, i) => '<gx:Track><gx:coord>139.' + i + ' 35.6 0</gx:coord><gx:coord>139.' + i + ' 35.7 0</gx:coord></gx:Track>').join('');
    const c = GeoMap.convert(kml('<Placemark><MultiGeometry>' + pts + '</MultiGeometry></Placemark><Placemark><gx:MultiTrack>' + trk + '</gx:MultiTrack></Placemark>'), 'kml');
    const out = GeoMap.clean(c) as any[];
    expect(out).toHaveLength(2);
    expect(out[0].geometry.geometries).toHaveLength(50);
    expect(out[1].geometry.geometries).toHaveLength(40);
    expect(c.notes.join()).not.toContain('段より深い');
  });
  test('一覧の縮小画像: 5 千段でも例外にせず、ほかの図形で描く', () => {
    const geom = JSON.parse(nest(5000, PT));
    expect(drawFeatures(fakeCtx(), 150, [{ geometry: geom }, { geometry: JSON.parse(PT) }])).toBe(true);
    expect(() => drawFeatures(fakeCtx(), 150, [{ geometry: geom }])).not.toThrow();
  });
});
