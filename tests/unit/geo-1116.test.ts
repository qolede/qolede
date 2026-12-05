// @vitest-environment happy-dom
// 【追加 0.1116】TopoJSON を地図に描く・KML の地図の画像 (GroundOverlay) の位置と KMZ の中の画像の名前
import fs from 'node:fs';
import { describe, expect, test } from 'vitest';
import { GeoMap, kmzEntryOf, overlayCorners } from '../../src/app/formats/geo/geo-map';

const close = (a: number[], b: number[]) => { expect(a[0]).toBeCloseTo(b[0], 9); expect(a[1]).toBeCloseTo(b[1], 9); };
// 2 つの四角が辺 (弧 1) を分け合う。弧は前の点からの差、点の図形はそのままの整数。scale 0.001・translate (139.7, 35.6)
const TOPO = {
  type: 'Topology', transform: { scale: [0.001, 0.001], translate: [139.70, 35.60] },
  objects: {
    区画: { type: 'GeometryCollection', geometries: [
      { type: 'Polygon', arcs: [[0, 1]], properties: { 名前: '西' }, id: 'W' },
      { type: 'Polygon', arcs: [[-2, 2]], properties: { 名前: '東' }, id: 'E' }] },
    点: { type: 'GeometryCollection', geometries: [{ type: 'Point', coordinates: [15, 15], properties: { 名前: '中' } }] },
    道: { type: 'LineString', arcs: [3] },
    空: { type: 'GeometryCollection', geometries: [{ type: null }] }
  },
  arcs: [[[10, 20], [-10, 0], [0, -10], [10, 0]], [[10, 10], [0, 10]], [[10, 10], [10, 0], [0, 10], [-10, 0]], [[0, 5], [30, 0], [0, 5]]]
};
const X = (i: number) => 139.70 + i * 0.001, Y = (i: number) => 35.60 + i * 0.001;

describe('TopoJSON', () => {
  test('拡張子 .topojson と、.json の type: Topology を地図にできる', () => {
    expect(GeoMap.isGeo('topojson')).toBe(true);
    expect(GeoMap.isGeo('json', JSON.stringify(TOPO))).toBe(true);
    expect(GeoMap.isGeo('json', '{"type":"Topology","objects":{"a":{"type":"Point","coordinates":[1,2]}}' + ' '.repeat(10))).toBe(true);
  });
  test('弧をつなぎ (~i は逆向き)、差を足し、scale・translate を当てる。objects が 2 つ以上なら「オブジェクト」を付ける', () => {
    const c = GeoMap.convert(JSON.stringify(TOPO), 'topojson');
    expect(c.features.length).toBe(5);
    const [w, e, p, l, n] = c.features;
    const wr = (w.geometry as any).coordinates[0];
    expect(wr.length).toBe(5);
    [[10, 20], [0, 20], [0, 10], [10, 10], [10, 20]].forEach((q, i) => close(wr[i], [X(q[0]), Y(q[1])]));
    const er = (e.geometry as any).coordinates[0];
    [[10, 20], [10, 10], [20, 10], [20, 20], [10, 20]].forEach((q, i) => close(er[i], [X(q[0]), Y(q[1])]));
    expect(w.properties).toEqual({ 名前: '西', id: 'W', オブジェクト: '区画' });
    close((p.geometry as any).coordinates, [X(15), Y(15)]);
    expect((l.geometry as any).type).toBe('LineString');
    [[0, 5], [30, 5], [30, 10]].forEach((q, i) => close((l.geometry as any).coordinates[i], [X(q[0]), Y(q[1])]));
    expect(n.geometry).toBeNull();
    expect(GeoMap.clean(c).length).toBe(4);
  });
  test('transform の無い TopoJSON は座標をそのまま使う。読めない弧の番号は数を知らせる', () => {
    const t = { type: 'Topology', objects: { a: { type: 'LineString', arcs: [0, 7] } }, arcs: [[[139, 35], [140, 36]]] };
    const c = GeoMap.convert(JSON.stringify(t), 'json');
    expect((c.features[0].geometry as any).coordinates).toEqual([[139, 35], [140, 36]]);
    expect(c.notes.join()).toMatch(/読めない弧の番号・点 1 個/);
  });
});

describe('KML の地図の画像 (GroundOverlay)', () => {
  test('回していない箱は 4 隅が北・南・東・西', () => {
    const c = overlayCorners(35.69, 35.68, 139.77, 139.755, 0);
    [[139.755, 35.68], [139.77, 35.68], [139.77, 35.69], [139.755, 35.69]].forEach((q, i) => close(c[i], q));
  });
  test('90 度は反時計回り: 左下の隅は右下へ (東西は cos(緯度) で縮めた面で回す)', () => {
    const k = Math.cos(35 * Math.PI / 180);
    const c = overlayCorners(35.01, 34.99, 139.01, 138.99, 90);
    // 中心 (139, 35)、半幅 0.01 度 × k (東西)、半高 0.01 度。左下 (-hx, -hy) → (hy, -hx)
    close(c[0], [139 + 0.01 / k, 35 - 0.01 * k]);
    close(c[2], [139 - 0.01 / k, 35 + 0.01 * k]);
  });
  test('KML から画像の場所・4 隅・不透明度・順を読む。表示しない指定と、位置の読めないものは貼らない', () => {
    const kml = `<kml xmlns="http://www.opengis.net/kml/2.2" xmlns:gx="http://www.google.com/kml/ext/2.2"><Document>
      <GroundOverlay><name>上</name><drawOrder>2</drawOrder><color>80ffffff</color><Icon><href>files/a.png</href></Icon>
        <LatLonBox><north>35.69</north><south>35.68</south><east>139.77</east><west>139.755</west></LatLonBox></GroundOverlay>
      <GroundOverlay><name>4 隅</name><drawOrder>1</drawOrder><Icon><href>c.png</href></Icon>
        <gx:LatLonQuad><coordinates>139.757,35.665 139.772,35.668 139.770,35.676 139.755,35.674</coordinates></gx:LatLonQuad></GroundOverlay>
      <GroundOverlay><visibility>0</visibility><Icon><href>h.png</href></Icon><LatLonBox><north>1</north><south>0</south><east>1</east><west>0</west></LatLonBox></GroundOverlay>
      <GroundOverlay><Icon><href>bad.png</href></Icon><LatLonBox><north>0</north><south>1</south><east>1</east><west>0</west></LatLonBox></GroundOverlay>
    </Document></kml>`;
    const c = GeoMap.convert(kml, 'kml');
    expect(c.overlays!.map(o => o.name)).toEqual(['4 隅', '上']);
    expect(c.overlays![0].quad).toBe(true);
    expect(c.overlays![0].corners[1]).toEqual([139.772, 35.668]);
    expect(c.overlays![1].opacity).toBeCloseTo(128 / 255, 5);
    expect(c.notes.join()).toMatch(/表示しない指定.*1 件/);
    expect(c.notes.join()).toMatch(/読めない地図の画像 \(GroundOverlay\) 1 枚/);
  });
  test('KMZ の中の画像の名前: KML の場所から相対で決め、外 (http・絶対の道・上に出る道) は読まない', () => {
    expect(kmzEntryOf('files/a.png', 'doc.kml')).toBe('files/a.png');
    expect(kmzEntryOf('./a%20b.png', 'sub/doc.kml')).toBe('sub/a b.png');
    expect(kmzEntryOf('../img/a.png', 'sub/doc.kml')).toBe('img/a.png');
    expect(kmzEntryOf('../../a.png', 'sub/doc.kml')).toBeNull();
    expect(kmzEntryOf('https://example.com/a.png', 'doc.kml')).toBeNull();
    expect(kmzEntryOf('file:///C:/a.png', 'doc.kml')).toBeNull();
    expect(kmzEntryOf('/a.png', 'doc.kml')).toBeNull();
    expect(kmzEntryOf('C:\\a.png', 'doc.kml')).toBeNull();
  });
  test('線は塗らない (0.1115 までは折れ線の内側を塗っていた)', () => {
    expect(fs.readFileSync('src/app/formats/geo/geo-map.ts', 'utf8')).toContain('fill: st.fill !== false && !lineOnly');
  });
});
