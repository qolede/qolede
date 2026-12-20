// @vitest-environment happy-dom
// 【追加 0.11520】地図の KML・GML・TopoJSON の読みと座標系の名前の見分け・地図の画像の 4 隅を部品 (rust/kernels の geo_map.rs) に移した道が、
// 0.11519 の道 (tests/unit/ref/geo-11520/geo-map.ts、XML は DOMParser) と同じ地物・知らせを作るかを比べる。
// 乱数の KML (描き方・表示しない指定・入れ子・軌跡・地図の画像)・GML (座標系・次元・区切り・面・曲線・集まり)・TopoJSON (弧・変換・属性・壊れた番号) を作って両方で読む。
// 回数は KERNELS_FUZZ (既定 1500)。KERNELS_BENCH=1 で時間も出す
import { describe, expect, test } from 'vitest';
import { GeoMap, overlayCorners, planeOfSrs } from '../../src/app/formats/geo/geo-map';
import { GeoMap as RefMap, overlayCorners as refCorners, planeOfSrs as refPlane } from './ref/geo-11520/geo-map';

const N = Number(process.env.KERNELS_FUZZ || 1500);
let seed = Number(process.env.KERNELS_SEED || 11520);
const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
const pick = <T>(a: readonly T[]): T => a[Math.floor(rnd() * a.length)];
const int = (n: number) => Math.floor(rnd() * n);
const many = (n: number, f: () => string) => Array.from({ length: int(n + 1) }, f).join('');
const sp = () => pick(['', ' ', '\n', '  ', '\t']);

// 数の値は -0・NaN・±Infinity も見分けて比べる
const fp = (v: unknown) => JSON.stringify(v, (_k, x) => typeof x === 'number' ? (Object.is(x, -0) ? '-0' : Number.isFinite(x) ? x : String(x)) : x);
function run<T>(f: () => T): string {
  try { return fp(f()); } catch (e) { return 'ERR ' + (e as Error).message; }
}
const conv = (c: { features: unknown; notes: unknown; plane?: unknown; overlays?: unknown }) => ({ features: c.features, notes: c.notes, plane: c.plane, overlays: c.overlays });

// ---- 乱数の文書 ----
const coordNum = () => pick([String(130 + rnd() * 15), String(30 + rnd() * 10), String(Math.round(rnd() * 3600) / 10 - 180), '0', '-0', '', 'x', 'NaN', '1e400', ' 35 ', '.5', '1e2', String(int(300000) - 150000)]);
const lonlat = () => rnd() < 0.85 ? (130 + Math.round(rnd() * 1500) / 100) + ',' + (30 + Math.round(rnd() * 1000) / 100) + (rnd() < 0.3 ? ',' + int(100) : '') : coordNum() + pick([',', ' , ', ', ']) + coordNum();
const kcoords = () => `<coordinates>${sp()}${Array.from({ length: 1 + int(5) }, lonlat).join(pick([' ', '\n', '  ', ' \t']))}${sp()}</coordinates>`;
const bool01 = () => pick(['0', '1', 'false', 'true', 'FALSE', ' 0 ', '', '2']);
const kcolor = () => pick(['ff0000ff', '7f00ff00', 'FFAABBCC', '80123456', 'zz000000', '12345', ' ff0000ff ', '']);
function kgeom(d: number): string {
  const r = rnd();
  if (r < 0.25) return `<Point>${kcoords()}</Point>`;
  if (r < 0.4) return `<LineString>${kcoords()}</LineString>`;
  if (r < 0.45) return `<LinearRing>${kcoords()}</LinearRing>`;
  if (r < 0.65) return `<Polygon>${many(2, () => `<outerBoundaryIs><LinearRing>${kcoords()}</LinearRing></outerBoundaryIs>`)}${many(2, () => `<innerBoundaryIs><LinearRing>${kcoords()}</LinearRing></innerBoundaryIs>`)}</Polygon>`;
  if (r < 0.75 && d < 3) return `<MultiGeometry>${many(3, () => kgeom(d + 1))}</MultiGeometry>`;
  if (r < 0.85) return `<${pick(['gx:Track', 'Track', 'gx:Track'])}>${many(2, () => `<when>2020</when>`)}${many(4, () => `<gx:coord>${coordNum()} ${coordNum()}${pick(['', ' 10'])}</gx:coord>`)}</${'x'}>`.replace(/<\/x>$/, '') + '';
  if (r < 0.9 && d < 3) return `<gx:MultiTrack>${many(2, () => kgeom(d + 1))}</gx:MultiTrack>`;
  return pick(['<Model/>', '<foo>1</foo>', '']);
}
function kgeomOk(d = 0): string {
  const g = kgeom(d);
  // kgeom の Track は閉じタグを付けていないので付ける
  return g.replace(/<(gx:Track|Track)>((?:<when>2020<\/when>|<gx:coord>[^<]*<\/gx:coord>)*)/g, (_m, t, body) => `<${t}>${body}</${t}>`);
}
function kstyle(id = ''): string {
  return `<Style${id ? ` id="${id}"` : ''}>${rnd() < 0.7 ? `<PolyStyle>${rnd() < 0.6 ? `<fill>${bool01()}</fill>` : ''}${rnd() < 0.5 ? `<outline>${bool01()}</outline>` : ''}${rnd() < 0.6 ? `<color>${kcolor()}</color>` : ''}</PolyStyle>` : ''}${rnd() < 0.6 ? `<LineStyle>${rnd() < 0.6 ? `<color>${kcolor()}</color>` : ''}${rnd() < 0.6 ? `<width>${pick(['1', '2.5', '0', '-1', 'x', ''])}</width>` : ''}</LineStyle>` : ''}</Style>`;
}
const ids = ['a', 'b', 'c', 'm'];
function placemark(): string {
  const props = (rnd() < 0.7 ? `<name>${pick(['P', ' 名 ', '', 'a&amp;b', '__proto__'])}</name>` : '') + (rnd() < 0.4 ? `<description>${pick(['d', '<![CDATA[x]]>'.replace(/.*/, 'x y'), ''])}</description>` : '')
    + (rnd() < 0.4 ? `<ExtendedData>${many(3, () => `<Data${rnd() < 0.8 ? ` name="${pick(['k', '名前', 'v', '__proto__', ''])}"` : ''}><value>${pick(['1', ' 2 ', ''])}</value></Data>`)}${rnd() < 0.5 ? `<SchemaData>${many(2, () => `<SimpleData name="${pick(['s', 'k', '説明'])}">${pick(['x', '3'])}</SimpleData>`)}</SchemaData>` : ''}</ExtendedData>` : '');
  const st = rnd() < 0.2 ? kstyle() : rnd() < 0.6 ? `<styleUrl>${pick(['#a', '#b', '#m', '#zz', ' #c ', 'a'])}</styleUrl>` : '';
  const vis = rnd() < 0.2 ? `<visibility>${bool01()}</visibility>` : '';
  return `<Placemark>${vis}${props}${st}${many(2, () => kgeomOk())}</Placemark>`;
}
function overlay(): string {
  const box = rnd() < 0.5
    ? `<LatLonBox>${['north', 'south', 'east', 'west'].map(n => `<${n}>${pick([String(30 + rnd() * 10), String(130 + rnd() * 10), '35', '35.5', '139', '139.5', 'x', '', '91', '-179', '179'])}</${n}>`).join('')}${rnd() < 0.5 ? `<rotation>${pick(['0', '45', '-30', 'x', '90'])}</rotation>` : ''}</LatLonBox>`
    : `<${pick(['gx:LatLonQuad', 'LatLonQuad'])}>${kcoords()}</${'Q'}>`;
  const b = box.replace(/<(gx:LatLonQuad|LatLonQuad)>(.*)<\/Q>/s, (_m, t, body) => `<${t}>${body}</${t}>`);
  return `<GroundOverlay>${rnd() < 0.2 ? `<visibility>${bool01()}</visibility>` : ''}${rnd() < 0.6 ? `<name>${pick(['o', ''])}</name>` : ''}${rnd() < 0.5 ? `<color>${kcolor()}</color>` : ''}${rnd() < 0.5 ? `<drawOrder>${pick(['1', '3', '-2', 'x', ''])}</drawOrder>` : ''}${rnd() < 0.9 ? `<Icon><href>${pick(['a.png', ' b.jpg ', '', 'files/c.png'])}</href></Icon>` : ''}${b}</GroundOverlay>`;
}
function folder(d: number): string {
  const vis = rnd() < 0.25 ? `<visibility>${bool01()}</visibility>` : '';
  return `<Folder>${vis}${many(4, () => rnd() < 0.8 ? placemark() : overlay())}${d < 2 && rnd() < 0.3 ? folder(d + 1) : ''}</Folder>`;
}
function makeKml(): string {
  const styles = many(3, () => kstyle(pick(ids))) + (rnd() < 0.4 ? `<StyleMap id="m">${many(2, () => `<Pair><key>${pick(['normal', ' normal ', 'highlight'])}</key><styleUrl>${pick(['#a', '#b', '#m', ''])}</styleUrl></Pair>`)}</StyleMap>` : '');
  const body = styles + many(5, () => rnd() < 0.3 ? folder(0) : rnd() < 0.85 ? placemark() : overlay());
  let s = `<?xml version="1.0" encoding="UTF-8"?>${sp()}<kml xmlns="http://www.opengis.net/kml/2.2" xmlns:gx="http://www.google.com/kml/ext/2.2"><Document>${rnd() < 0.1 ? `<visibility>${bool01()}</visibility>` : ''}${body}</Document></kml>`;
  if (rnd() < 0.04) s = s.replace('</Document>', '');   // 壊れた XML
  // 「<」が生の文字の XML はブラウザの DOMParser では壊れ (部品も壊れとみる) だが、happy-dom は読むので比べない
  return s;
}

const SRS = ['EPSG:6668', 'EPSG:4326', 'EPSG:6677', 'urn:ogc:def:crs:EPSG::6669', 'urn:ogc:def:crs:EPSG:6.18.3:6677', 'fguid:jgd2011.bl', 'fguid:jgd2011.pr.9', 'fguid:jgd2011.pr',
  'EPSG:3857', 'CRS84', 'urn:ogc:def:crs:OGC:1.3:CRS84', 'EPSG:30169', 'JGD2011 / 9 (X, Y)', 'JGD2000 / IX (Y, X)', '平面直角座標系第９系', 'Japan Plane Rectangular CS VII', '6668', ' 4326 ',
  'http://www.opengis.net/def/crs/EPSG/0/4326', 'http://www.opengis.net/def/crs/EPSG/0/11327', 'JGD2024', 'Tokyo / 平面直角 第 9 系', 'ＥＰＳＧ：６６７７', 'x'];
const gnum = (plane: boolean) => rnd() < 0.9 ? (plane ? String(Math.round((rnd() - 0.5) * 2e5) / 10) : String(pick([35, 139, 34.5, 135.2, 40, 141, 200, -100]) + Math.round(rnd() * 100) / 100)) : pick(['x', '', 'NaN', '1e400', '-0']);
const gpts = (plane: boolean, dim: number) => Array.from({ length: (1 + int(5)) * dim + (rnd() < 0.1 ? 1 : 0) }, () => gnum(plane)).join(pick([' ', '  ', '\n', ' ,']));
const srsAttr = () => rnd() < 0.5 ? ` srsName="${pick(SRS)}"` : '';
const dimAttr = () => rnd() < 0.3 ? ` srsDimension="${pick(['2', '3', '-1', 'x', '4', '5', '2.5'])}"` : '';
function gcoordEl(): string {
  const plane = rnd() < 0.3, dim = pick([2, 2, 3]);
  const r = rnd();
  if (r < 0.45) return `<gml:posList${dimAttr()}${srsAttr()}>${gpts(plane, dim)}</gml:posList>`;
  if (r < 0.75) return many(4, () => `<gml:pos${dimAttr()}${srsAttr()}>${gpts(plane, 1).split(/\s+/).slice(0, dim).join(' ') || gnum(plane) + ' ' + gnum(plane)}</gml:pos>`) || `<gml:pos>${gnum(plane)} ${gnum(plane)}</gml:pos>`;
  const ts = pick([undefined, ' ', ';']), cs = pick([undefined, ',', ' ']), dec = pick([undefined, '.', ',']);
  const tup = () => Array.from({ length: pick([2, 2, 3, 1]) }, () => gnum(plane).replace('.', dec === ',' && cs !== ',' ? ',' : '.')).join(cs ?? ',');
  return `<gml:coordinates${ts !== undefined ? ` ts="${ts}"` : ''}${cs !== undefined ? ` cs="${cs}"` : ''}${dec !== undefined ? ` decimal="${dec}"` : ''}>${Array.from({ length: 1 + int(4) }, tup).join(ts ?? ' ')}</gml:coordinates>`;
}
const ring = () => `<gml:LinearRing>${gcoordEl()}</gml:LinearRing>`;
function ggeom(d: number): string {
  const r = rnd(), a = srsAttr() + dimAttr();
  if (r < 0.2) return `<gml:Point${a}>${gcoordEl()}</gml:Point>`;
  if (r < 0.35) return `<gml:LineString${a}>${gcoordEl()}</gml:LineString>`;
  if (r < 0.45) return `<gml:Curve${a}>${rnd() < 0.8 ? `<gml:segments>${many(3, () => `<gml:LineStringSegment>${gcoordEl()}</gml:LineStringSegment>`)}</gml:segments>` : gcoordEl()}</gml:Curve>`;
  if (r < 0.6) return `<gml:Polygon${a}>${rnd() < 0.8 ? `<gml:exterior>${ring()}</gml:exterior>${many(2, () => `<gml:interior>${ring()}</gml:interior>`)}` : rnd() < 0.5 ? ring() : gcoordEl()}</gml:Polygon>`;
  if (r < 0.7) return `<gml:Surface${a}><gml:patches>${many(3, () => `<gml:PolygonPatch><gml:exterior>${ring()}</gml:exterior>${many(1, () => `<gml:interior>${ring()}</gml:interior>`)}</gml:PolygonPatch>`)}</gml:patches></gml:Surface>`;
  if (r < 0.75) return `<gml:LinearRing${a}>${gcoordEl()}</gml:LinearRing>`;
  if (d < 2) {
    const k = pick(['MultiPoint', 'MultiCurve', 'MultiSurface', 'MultiLineString', 'MultiPolygon']);
    const mem = () => { const m = pick(['pointMember', 'curveMember', 'surfaceMember', 'member']); return `<gml:${m}>${ggeom(d + 1)}</gml:${m}>`; };
    return `<gml:${k}${a}>${many(3, mem)}</gml:${k}>`;
  }
  return `<gml:Point>${gcoordEl()}</gml:Point>`;
}
function makeGml(): string {
  const ns = pick(['http://www.opengis.net/gml/3.2', 'http://www.opengis.net/gml']);
  const feat = () => {
    const nm = pick(['F', 'fg:道路', 'Road', 'gml:F']);
    const id = rnd() < 0.5 ? (rnd() < 0.7 ? ` gml:id="${pick(['f1', 'id_2', ''])}"` : ` id="x"`) : '';
    const props = many(3, () => { const k = pick(['name', 'type', 'fg:kind', 'empty']); return `<${k}>${pick(['v', ' 1 ', '', '道'])}</${k}>`; });
    return `<${nm}${id}${srsAttr()}>${props}<${pick(['geom', 'fg:pos', 'loc'])}>${ggeom(0)}</${'G'}>${rnd() < 0.2 ? '<nested><a>1</a></nested>' : ''}</${nm}>`;
  };
  const fix = (s: string) => s.replace(/<(geom|fg:pos|loc)>(.*?)<\/G>/gs, (_m, t, b) => `<${t}>${b}</${t}>`);
  let s = `<?xml version="1.0"?>${sp()}<gml:FeatureCollection xmlns:gml="${ns}" xmlns:fg="http://fgd.gsi.go.jp/spec/2008/FGD_GMLSchema"${srsAttr()}${dimAttr()}>${many(5, () => `<gml:featureMember>${fix(feat())}</gml:featureMember>`)}${rnd() < 0.1 ? fix(`<geom>${ggeom(0)}</G>`) : ''}</gml:FeatureCollection>`;
  if (rnd() < 0.05) s = rnd() < 0.5 ? `<gml:Point xmlns:gml="${ns}"${srsAttr()}>${gcoordEl()}</gml:Point>` : s.replace('</gml:FeatureCollection>', '');
  return s;
}

function topoVal(d: number): unknown {
  const r = rnd();
  if (r < 0.3) return pick(['a', '名', '', '__proto__', 'x"y']);
  if (r < 0.55) return pick([0, -0, 1.5, 1e21, 123456789012, -3]);
  if (r < 0.65) return pick([null, true, false]);
  if (r < 0.8 && d < 3) return Array.from({ length: int(3) }, () => topoVal(d + 1));
  if (d < 3) return Object.fromEntries(Array.from({ length: int(3) }, () => [pick(['k', 'b', '2', '1', 'z']), topoVal(d + 1)]));
  return 'z';
}
function arcIds(n: number): unknown {
  if (rnd() < 0.05) return pick([null, 'x', 3, {}]);
  return Array.from({ length: 1 + int(4) }, () => rnd() < 0.9 ? (rnd() < 0.3 ? ~int(n + 1) : int(n + 1)) : pick([1.5, '1', null, -0, 1e10, -1e10, NaN]));
}
function tgeom(n: number, d: number): unknown {
  const t = pick(['Point', 'MultiPoint', 'LineString', 'MultiLineString', 'Polygon', 'MultiPolygon', 'GeometryCollection', 'Null', null, 'Other']);
  const g: Record<string, unknown> = { type: t };
  const pt = () => rnd() < 0.9 ? [int(1000), int(1000)] : pick([[1], ['1', 2], null, [1, 2, 3]]);
  if (t === 'Point') g.coordinates = pt();
  if (t === 'MultiPoint') g.coordinates = rnd() < 0.9 ? Array.from({ length: int(4) }, pt) : 'x';
  if (t === 'LineString') g.arcs = arcIds(n);
  if (t === 'MultiLineString' || t === 'Polygon') g.arcs = rnd() < 0.9 ? Array.from({ length: int(3) }, () => arcIds(n)) : 5;
  if (t === 'MultiPolygon') g.arcs = Array.from({ length: int(3) }, () => rnd() < 0.9 ? Array.from({ length: int(3) }, () => arcIds(n)) : 'x');
  if (t === 'GeometryCollection') g.geometries = d < 3 ? Array.from({ length: int(3) }, () => tgeom(n, d + 1)) : [];
  if (rnd() < 0.4) g.properties = rnd() < 0.9 ? topoVal(0) : pick([null, 'x', [1, 2]]);
  if (rnd() < 0.3) g.id = topoVal(2);
  return g;
}
function makeTopo(): string {
  const n = int(6);
  const tf = rnd() < 0.5;
  const arcs = Array.from({ length: n }, () => rnd() < 0.95 ? Array.from({ length: 1 + int(5) }, () => rnd() < 0.95 ? [int(200) - (tf ? 100 : 0), int(200) - (tf ? 100 : 0)] : pick([null, [1], ['a', 1]])) : 'bad');
  const objs: Record<string, unknown> = {};
  for (let i = int(3); i >= 0; i--) objs[pick(['a', 'b', '道', '1', 'c'])] = rnd() < 0.6 ? { type: 'GeometryCollection', geometries: Array.from({ length: int(4) }, () => tgeom(n, 0)) } : tgeom(n, 0);
  const t: Record<string, unknown> = { type: 'Topology', arcs, objects: rnd() < 0.95 ? objs : pick([null, 'x', []]) };
  if (tf) t.transform = rnd() < 0.9 ? { scale: [0.001 * (1 + int(9)), pick([0.001, '0.002', 'x'])], translate: [pick([130, 139.5]), pick([30, '35'])] } : { scale: 1 };
  let s = JSON.stringify(t, null, rnd() < 0.3 ? 1 : undefined);
  if (rnd() < 0.1) s = s.replace('"properties":{', '"properties":{"__proto__":1,"k":2,"k":3,');
  if (rnd() < 0.05) s = s.replace(/\b1000?\b/, '1e400');
  return s;
}

describe('地図の KML・GML・TopoJSON を部品で読む (0.11520)', () => {
  test('座標系の名前の見分け (planeOfSrs) と経緯度の見分けは前の TS と同じ', () => {
    const extra = Array.from({ length: 300 }, () => pick(SRS) + pick(['', ' ', '/9', ':1', 'X']) + pick(['', '(X,Y)', ' 第 3 系', ' tokyo']));
    for (const s of [...SRS, ...extra, '', 'EPSG', 'EPSG:', '2443', '2461', '6669', '6687', '30161', 'fguid:jgd2011.pr.0', 'fguid:jgd2011.pr.20', '19 (X, Y)', 'XX (Y,X)', 'Plane Rectangular']) {
      expect(fp(planeOfSrs(s)), s).toBe(fp(refPlane(s)));
      const gj = JSON.stringify({ type: 'FeatureCollection', crs: { type: 'name', properties: { name: s } }, features: [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [139, 35] } }] });
      expect(run(() => conv(GeoMap.fromGeoJson(gj))), s).toBe(run(() => conv(RefMap.fromGeoJson(gj))));
    }
  });
  test('地図の画像の 4 隅 (overlayCorners) は前の TS と同じ', () => {
    for (let i = 0; i < 500; i++) {
      const a = [35 + rnd(), 34 + rnd(), 139 + rnd(), 138 + rnd(), pick([0, 30, -45, 90, 180, rnd() * 360, NaN])] as const;
      expect(fp(overlayCorners(...a))).toBe(fp(refCorners(...a)));
    }
  });
  test('乱数の KML・GML・TopoJSON で前の TS と同じ地物と知らせ', () => {
    let tNew = 0, tRef = 0, diff = 0;
    const kinds: Record<string, number> = {};
    for (let i = 0; i < N; i++) {
      const k = pick(['kml', 'gml', 'topo'] as const);
      const text = k === 'kml' ? makeKml() : k === 'gml' ? makeGml() : makeTopo();
      const opts = k === 'gml' ? pick([{}, { zone: 9 }, { zone: 9, swap: true }, { zone: 0 }, { zone: 13 }]) : {};
      const ext = k === 'kml' ? 'kml' : k === 'gml' ? 'gml' : 'topojson';
      let t0 = performance.now();
      const a = run(() => { const c = GeoMap.convert(text, ext, opts); return [conv(c), GeoMap.clean(c)]; });
      tNew += performance.now() - t0;
      t0 = performance.now();
      const b = run(() => { const c = RefMap.convert(text, ext, opts); return [conv(c), RefMap.clean(c)]; });
      tRef += performance.now() - t0;
      if (b.startsWith('ERR') && process.env.KERNELS_BENCH) kinds[b.slice(0, 40)] = (kinds[b.slice(0, 40)] || 0) + 1;
      kinds[k + (b.startsWith('ERR') ? '-err' : '')] = (kinds[k + (b.startsWith('ERR') ? '-err' : '')] || 0) + 1;
      if (process.env.KERNELS_DUMP && b.startsWith('ERR') && k === process.env.KERNELS_DUMP && diff >= 0) { console.log(text); diff = -1000; }
      if (a !== b && diff++ < 3) { console.log(k, JSON.stringify(opts), text, '\nNEW', a, '\nREF', b); }
    }
    if (process.env.KERNELS_BENCH) console.log('kinds', kinds, 'new', tNew.toFixed(0), 'ms ref', tRef.toFixed(0), 'ms');
    expect(diff).toBe(0);
  });
});
