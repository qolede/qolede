// @vitest-environment happy-dom
// 0.5851 誤り・安定のレビュー 15 巡目 2/2
//   S1 知らない種類の図形が 1 つでもある GeoJSON で、Leaflet が投げて地図全体が出なかった
import { describe, expect, test } from 'vitest';
import * as L from 'leaflet';
import { GeoMap } from '../../src/app/formats/geo/geo-map';

const PT = { type: 'Point', coordinates: [139.7, 35.6] };
const fc = (...geoms: unknown[]) => JSON.stringify({ type: 'FeatureCollection', features: geoms.map(g => ({ type: 'Feature', properties: {}, geometry: g })) });
const run = (t: string) => { const c = GeoMap.convert(t, 'geojson'); const f = GeoMap.clean(c); L.geoJSON(f as any); return { f, notes: c.notes }; };

describe('S1 知らない種類の図形', () => {
  test.each([
    ['Circle', { type: 'Circle', coordinates: [139, 35], radius: 10 }],
    ['種類なし', { coordinates: [139, 35] }],
    ['図形の所に Feature', { type: 'Feature', geometry: PT }],
    ['集まりの中', { type: 'GeometryCollection', geometries: [{ type: 'Foo' }, PT] }],
  ])('%s: 描かずに数え、ほかの地物は描く', (_n, g) => {
    const { f, notes } = run(fc(g, PT));
    expect(f.length).toBeGreaterThanOrEqual(1);
    expect(notes.join()).toContain('知らない種類の図形 1 個は描いていません');
  });
  test('知っている種類だけなら知らせない', () => {
    const { f, notes } = run(fc(PT, { type: 'MultiPolygon', coordinates: [[[[139, 35], [140, 35], [140, 36], [139, 35]]]] }));
    expect(f).toHaveLength(2);
    expect(notes).toEqual([]);
  });
  test('属性が入れ物でなければ空の属性にする', () => {
    const t = JSON.stringify({ type: 'FeatureCollection', features: [{ type: 'Feature', properties: 'abc', geometry: PT }, { type: 'Feature', properties: [1, 2], geometry: PT }] });
    const { f } = run(t);
    expect(f.map(x => x.properties)).toEqual([{}, {}]);
  });
});
