// @vitest-environment happy-dom
// GML 3.2 の参照 (xlink:href) と、曲線をつないだ輪 (gml:Ring・curveMember・OrientableCurve)、項目が図形を指す形 (国土数値情報) の読み
import { describe, expect, test } from 'vitest';
import { GeoMap } from '../../src/app/formats/geo/geo-map';

const doc = (body: string) => `<?xml version="1.0"?><ksj:Dataset xmlns:ksj="urn:ksj" xmlns:gml="http://www.opengis.net/gml/3.2" xmlns:xlink="http://www.w3.org/1999/xlink">${body}</ksj:Dataset>`;
const curve = (id: string, pos: string) => `<gml:Curve gml:id="${id}"><gml:segments><gml:LineStringSegment><gml:posList>${pos}</gml:posList></gml:LineStringSegment></gml:segments></gml:Curve>`;
const surface = (id: string, ext: string, int = '') => `<gml:Surface gml:id="${id}"><gml:patches><gml:PolygonPatch><gml:exterior><gml:Ring>${ext}</gml:Ring></gml:exterior>${int}</gml:PolygonPatch></gml:patches></gml:Surface>`;
const cm = (href: string) => `<gml:curveMember xlink:href="#${href}"/>`;
const read = (body: string) => (GeoMap.fromGml(doc(body), {}) as unknown as { features: { properties: Record<string, string>; geometry: { type: string; coordinates: unknown } }[] }).features;

describe('GML の参照', () => {
  test('輪を 2 本の曲線でつなぎ、向きが逆の曲線は OrientableCurve で返す。穴も参照で組む', () => {
    const f = read(curve('a', '35 134 35 135 36 135') + curve('b', '35 134 36 134 36 135') + curve('h', '35.2 134.2 35.2 134.4 35.4 134.4 35.2 134.2')
      + surface('s', cm('a') + `<gml:curveMember><gml:OrientableCurve orientation="-"><gml:baseCurve xlink:href="#b"/></gml:OrientableCurve></gml:curveMember>`,
        `<gml:interior><gml:Ring>${cm('h')}</gml:Ring></gml:interior>`)
      + `<ksj:Area gml:id="id1"><ksj:bounds xlink:href="#s"/><ksj:name>甲</ksj:name></ksj:Area>`);
    expect(f).toHaveLength(1);
    expect(f[0].properties).toEqual({ 種類: 'Area', name: '甲', 'gml:id': 'id1' });
    expect(f[0].geometry).toEqual({ type: 'Polygon', coordinates: [
      [[134, 35], [135, 35], [135, 36], [134, 36], [134, 35]],
      [[134.2, 35.2], [134.4, 35.2], [134.4, 35.4], [134.2, 35.2]],
    ] });
  });
  test('点を指す項目には、その地物の属性が付く。指されていない点はそのまま', () => {
    const f = read(`<ksj:H><ksj:position xlink:href="#p1"/><ksj:name>乙</ksj:name></ksj:H><ksj:H><ksj:position xlink:href="#p1"/><ksj:name>丙</ksj:name></ksj:H>`
      + `<gml:Point gml:id="p1"><gml:pos>35 134</gml:pos></gml:Point><gml:Point gml:id="p2"><gml:pos>36 135</gml:pos></gml:Point>`);
    expect(f.map(x => x.properties.name)).toEqual(['乙', '丙', undefined]);
    expect(f.map(x => x.geometry.coordinates)).toEqual([[134, 35], [134, 35], [135, 36]]);
  });
  test('#_cv0 の形で cv0 を指すデータと、互いに指し合う壊れたデータ', () => {
    const f = read(curve('cv0', '35 134 35 135 36 135 35 134') + surface('s', cm('_cv0')));
    expect(f.map(x => x.geometry.type)).toEqual(['Polygon']);
    expect((f[0].geometry.coordinates as number[][][])[0]).toHaveLength(4);
    expect(() => read(`<gml:CompositeCurve gml:id="a">${cm('b')}</gml:CompositeCurve><gml:CompositeCurve gml:id="b">${cm('a')}</gml:CompositeCurve><ksj:H><ksj:g xlink:href="#a"/></ksj:H>`)).not.toThrow();
  });
});

describe('GML の参照の上限', () => {
  test('長い曲線を何度も指すデータは、写す点の数を上限で打ち切る', () => {
    const pos = Array.from({ length: 5000 }, (_, i) => `35.${1000 + i} 134.${1000 + i}`).join(' ');
    const f = read(curve('a', pos) + `<gml:CompositeCurve gml:id="c">${cm('a').repeat(5000)}</gml:CompositeCurve><ksj:H><ksj:g xlink:href="#c"/></ksj:H>`);
    const total = f.reduce((n, x) => n + (x.geometry.coordinates as unknown[]).length, 0);
    expect(total).toBeGreaterThan(0);
    expect(total).toBeLessThan(500_000);   // 打ち切らないと 2,500 万点になる
  });
});
