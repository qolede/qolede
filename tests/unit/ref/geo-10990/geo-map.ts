// 【凍結 0.10990】0.10989 の src/app/formats/geo/geo-map.ts (KML・GML・TopoJSON の読みが TS だった版)。wasm-kernels-10990 で今の GeoMap と比べる
// =================================================================================================
// 【追加 0.476】GeoJSON・KML・GML を地図に描く (GeoMap)。インターネットに繋がっているときだけ (作者の指示)
//
// TextView の「地図」で使う。地図の部品は同梱の Leaflet 1.9.4 (BSD-2-Clause)、背景は国土地理院の地理院タイル。
//   ・背景の地図の画像だけを cyberjapandata.gsi.go.jp から読む (CSP の img-src で、ここだけ許している)。
//     中身 (座標や属性) はどこへも送らない。地図の画像を読むときに、見ている場所の範囲は地理院に伝わる。
//   ・繋がっていない (navigator.onLine が false・地図の画像が 1 枚も読めない) ときは「表示できません」と出す。
//   ・座標は経緯度 (GeoJSON・KML は経度,緯度、GML は座標系の名前から緯度・経度の順を決める)。
//     【変更 0.575】GML の平面直角座標は、系を座標系の名前から決め (決まらなければ利用者が選ぶ)、formats/geo/plane-coords.ts で緯度経度に直して描く。
//   ・属性の吹き出しは textContent で作る (中身を HTML として読まない)。
// =================================================================================================
import { FormatError, failReason } from '../../../../src/common/errors';   // 【追加 0.846】
import * as L from 'leaflet';
import leafletCss from 'leaflet/dist/leaflet.css?inline';
import { PlaneCoords } from '../../../../src/app/formats/geo/plane-coords';
import { noticeBox } from '../../../../src/app/base/prelude';   // 【追加 0.1635】
import { OVERLAY_CANVAS_PX } from '../../../../src/common/limits';   // 【追加 0.1116】
import { htmlButton, htmlEl } from '../../../../src/common/text/html';   // 【追加 0.1733】htmlEl は 0.1931
import { xmlParserError } from '../../../../src/common/text/xml-error';   // 【追加 0.1931】parsererror の見分けを 1 つに (36 回目のレビュー RF1)

type Pos = [number, number];   // [経度, 緯度]
type Geom =
  | { type: 'Point'; coordinates: Pos }
  | { type: 'LineString'; coordinates: Pos[] }
  | { type: 'Polygon'; coordinates: Pos[][] }
  | { type: 'GeometryCollection'; geometries: Geom[] };
// 【変更 0.691】style: KML の描き方 (塗り・輪郭・色)。無ければ決まった色で描く
interface FeatStyle { fill?: boolean; stroke?: boolean; color?: string; fillColor?: string; opacity?: number; fillOpacity?: number; weight?: number }
interface Feat { type: 'Feature'; properties: Record<string, unknown>; geometry: Geom | null; style?: FeatStyle }
// plane: 平面直角座標があったとき。auto は座標系の名前から決めた系 (1 つに決まらなければ null)、need は系を選ばないと描けない図形があること
interface Conv { features: Feat[]; notes: string[]; plane?: { auto: number | null; need: boolean; outside: number }; overlays?: GroundOverlay[] }
/** 【追加 0.1116】KML の GroundOverlay (地図に貼る画像)。corners は 左下・右下・右上・左上 の [経度, 緯度] */
export interface GroundOverlay { href: string; corners: Pos[]; opacity: number; name: string; quad: boolean; order: number }
/** 【追加 0.1116】KMZ の中の画像を取り出す (href は KML に書かれたまま)。読めなければ null */
export type OverlayRes = (href: string) => Promise<Blob | null>;
export interface PlaneOpts { zone?: number | null; swap?: boolean }

const GEO_EXT = ['geojson', 'kml', 'gml', 'topojson'];   // 【変更 0.1116】topojson
const GEOJSON_TYPES = ['Topology', 'FeatureCollection', 'Feature', 'Point', 'LineString', 'Polygon', 'MultiPoint', 'MultiLineString', 'MultiPolygon', 'GeometryCollection'];   // 【追加 0.691】
export const TILES = {
  std: { url: 'https://cyberjapandata.gsi.go.jp/xyz/std/{z}/{x}/{y}.png', max: 18, label: '標準地図' },
  photo: { url: 'https://cyberjapandata.gsi.go.jp/xyz/seamlessphoto/{z}/{x}/{y}.jpg', max: 18, label: '写真' }
};
export const ATTR = '<a href="https://maps.gsi.go.jp/development/ichiran.html" target="_blank" rel="noopener noreferrer">国土地理院</a>';

// 【変更 0.652】点が配列で、先頭の 2 つが数かも確かめる。null の点 1 つで地図の前処理全体が例外で止まっていた (0.642 の詳細広範囲追加レビューの X05)
const okLonLat = (p: unknown): p is Pos => Array.isArray(p) && p.length >= 2 && typeof p[0] === 'number' && typeof p[1] === 'number' &&
  Number.isFinite(p[0]) && Number.isFinite(p[1]) && Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90;
const localOf = (n: Node) => (n as Element).localName || n.nodeName;
const kidsByName = (el: Element, name: string) => Array.from(el.children).filter(c => localOf(c) === name);
// 名前空間の接頭辞 (gml: など) によらず、要素の名前 (localName) で子孫を探す
const allIn = (el: Element | Document) => Array.from(el.getElementsByTagName('*'));
const byLocal = (el: Element | Document, name: string) => allIn(el).filter(e => localOf(e) === name);
const firstDeep = (el: Element, name: string) => byLocal(el, name)[0] || null;
const textOf = (el: Element | null) => (el && el.textContent || '').trim();
// 【追加 0.575】座標系の名前 (srsName) が平面直角か。系が読めれば番号、読めなければ zone は null。経緯度なら null を返す
//   EPSG:6669〜6687・2443〜2461、fguid:jgd2011.pr.7、JGD2011 / Japan Plane Rectangular CS VII、JGD2000 / 9 (X, Y)、平面直角座標系第 9 系 など
export function planeOfSrs(srs: string): { zone: number | null; tokyo: boolean } | null {
  const s = srs.normalize('NFKC');
  const m = /EPSG(?:\/\d+\/|:[\d.]+:|[^0-9]{0,12})(\d{4,5})\b/i.exec(s)   // 【変更 0.2061】版つきの URN (urn:ogc:def:crs:EPSG:6.18.3:6677) も
    || /^\s*(\d{4,5})\s*$/.exec(s);
  if (m) {
    const inf = PlaneCoords.info({ epsgCode: m[1] });
    return inf.zone === null ? null : { zone: inf.zone, tokyo: inf.datum === 'tokyo' };
  }
  const pr = /\.pr(?:\.|\b)\s*(\d{1,2})?/i.exec(s);
  if (pr) { const z = Number(pr[1]); return { zone: z >= 1 && z <= 19 ? z : null, tokyo: false }; }
  const xy = /(?:^|[\s/])(\d{1,2}|[IVX]+)\s*\(\s*[XY]\s*,\s*[XY]\s*\)/i.exec(s);
  if (xy) return { zone: PlaneCoords.info({ horizontalCoordinateSystemName: xy[1] }).zone, tokyo: false };
  if (/Plane Rectangular|平面直角|第\s*(\d+|[IVX]+)\s*(座標)?系/i.test(s)) return { zone: PlaneCoords.info({ name: s }).zone, tokyo: /tokyo|旧日本測地系/i.test(s) };
  return null;
}

// 【追加 0.2061】GeoJSON (2008 年の版) の crs の名前。type が name なら properties.name、EPSG なら properties.code、OGC なら properties.urn
// (GDAL の OGRGeoJSONReadSpatialReference と同じ 3 つ)。link・url (外のファイル) は読まない。無ければ ''
export function geoJsonCrsName(c: unknown): string {
  if (!c || typeof c !== 'object') return '';
  const o = c as { type?: unknown; properties?: Record<string, unknown> };
  const t = String(o.type || '').toLowerCase(), p = o.properties && typeof o.properties === 'object' ? o.properties : {};
  if (t === 'name' && (typeof p.name === 'string' || typeof p.name === 'number')) return String(p.name).trim();
  if (t === 'epsg' && (typeof p.code === 'number' || typeof p.code === 'string') && /^\d{4,5}$/.test(String(p.code).trim())) return 'EPSG:' + String(p.code).trim();
  if (t === 'ogc' && typeof p.urn === 'string') return p.urn.trim();
  return '';
}
// 【追加 0.2061】GeoJSON の図形の座標 (数の配列) のどれかが条件に合うか・座標を置き換えた図形 (null を返した点は落とす)
type GeoPt = number[];
const isPt = (x: unknown): x is GeoPt => Array.isArray(x) && x.length >= 2 && typeof x[0] === 'number' && typeof x[1] === 'number';
// 【追加 0.5611】図形の集まり (GeometryCollection・KML の MultiGeometry) の入れ子をたどる深さ。someCoord・mapCoords の 32 と同じ
const GC_DEPTH = 32;
function someCoord(g: unknown, f: (a: GeoPt) => boolean, depth = 0): boolean {
  if (!g || typeof g !== 'object' || depth > GC_DEPTH) return false;
  const o = g as { type?: unknown; coordinates?: unknown; geometries?: unknown };
  if (o.type === 'GeometryCollection') return Array.isArray(o.geometries) && o.geometries.some(x => someCoord(x, f, depth + 1));
  const walk = (x: unknown, d: number): boolean => isPt(x) ? f(x) : Array.isArray(x) && d < 4 && x.some(y => walk(y, d + 1));
  return walk(o.coordinates, 0);
}
function mapCoords(g: Geom | null, f: (a: GeoPt) => GeoPt | null, depth = 0): Geom | null {
  if (!g || typeof g !== 'object' || depth > GC_DEPTH) return g;
  const o = g as unknown as { type?: unknown; coordinates?: unknown; geometries?: unknown };
  if (o.type === 'GeometryCollection') return Array.isArray(o.geometries) ? { ...(g as object), geometries: o.geometries.map(x => mapCoords(x as Geom, f, depth + 1)) } as unknown as Geom : g;
  const walk = (x: unknown, d: number): unknown => {
    if (isPt(x)) return f(x);
    if (!Array.isArray(x) || d >= 4) return x;
    return x.map(y => walk(y, d + 1)).filter(y => y !== null);
  };
  const c = walk(o.coordinates, 0);
  return c === null ? null : { ...(g as object), coordinates: c } as unknown as Geom;   // 点 1 つが外なら図形ごと落とす (外の数は呼び手が数えた)
}

// 【追加 0.1116】LatLonBox の 4 隅 (左下・右下・右上・左上、[経度, 緯度])。rotation は箱の中心まわりの反時計回りの角度 (度)。
// 回すときは東西の度を cos(緯度) で縮めた平らな面で回す (箱の形が地図の上で崩れないように)
export function overlayCorners(n: number, s: number, e: number, w: number, rot: number): Pos[] {
  const cx = (e + w) / 2, cy = (n + s) / 2, k = Math.max(Math.cos(cy * Math.PI / 180), 0.01);
  const hx = (e - w) / 2 * k, hy = (n - s) / 2;
  const a = rot * Math.PI / 180, c = Math.cos(a), sn = Math.sin(a);
  return ([[-hx, -hy], [hx, -hy], [hx, hy], [-hx, hy]] as Pos[]).map(([x, y]) => [cx + (x * c - y * sn) / k, cy + x * sn + y * c] as Pos);
}
// 【追加 0.1116】KMZ の中の画像の名前を、KML の場所から決める (相対の名前・./・../ と %xx)。外 (http・file・絶対の道) は null
export function kmzEntryOf(href: string, kmlPath: string): string | null {
  let h = href.trim();
  if (!h || /^[a-z][a-z0-9+.-]*:/i.test(h) || h.startsWith('/') || h.startsWith('\\')) return null;
  try { h = decodeURIComponent(h); } catch { /* そのまま */ }
  h = h.replaceAll('\\', '/').split(/[?#]/)[0];
  const parts = kmlPath.replaceAll('\\', '/').split('/').slice(0, -1);
  for (const p of h.split('/')) {
    if (p === '' || p === '.') continue;
    if (p === '..') { if (!parts.length) return null; parts.pop(); } else parts.push(p);
  }
  return parts.join('/');
}

// KMZ の中に href の名前の項目があるか
const kmzEntryOfAny = (href: string) => kmzEntryOf(href, '') !== null;
// 緯度をメルカトル図法の縦の位置にする (±85 度で止める)
const mercY = (lat: number) => Math.log(Math.tan(Math.PI / 4 + Math.max(-85, Math.min(85, lat)) * Math.PI / 360));
// 【追加 0.1116】地図の画像を、Leaflet の画像の層 (北が上の箱) に貼れる形にする。返すのは画像の URL と箱 ([[南, 西], [北, 東]])
async function overlayImage(o: GroundOverlay, img: ImageBitmap, blob: Blob): Promise<{ url: string; bounds: L.LatLngBoundsExpression }> {
  const [ll, lr, ur, ul] = o.corners;
  const lons = o.corners.map(p => p[0]), lats = o.corners.map(p => p[1]);
  const W0 = Math.min(...lons), E0 = Math.max(...lons), S0 = Math.min(...lats), N0 = Math.max(...lats);
  const eps = 1e-12 + (E0 - W0 + N0 - S0) * 1e-9;
  const upright = Math.abs(ll[1] - lr[1]) < eps && Math.abs(ul[1] - ur[1]) < eps && Math.abs(ll[0] - ul[0]) < eps && Math.abs(lr[0] - ur[0]) < eps && ul[1] > ll[1] && lr[0] > ll[0];
  const bounds: L.LatLngBoundsExpression = [[S0, W0], [N0, E0]];
  if (upright) return { url: URL.createObjectURL(blob), bounds };
  // 描き直す画像の大きさ: 元の画像の画素の細かさを保ち、長い辺は OVERLAY_CANVAS_PX まで
  const yN = mercY(N0), yS = mercY(S0);
  const wDeg = E0 - W0, hMerc = (yN - yS) * 180 / Math.PI;
  const side = Math.hypot(lr[0] - ll[0], (mercY(lr[1]) - mercY(ll[1])) * 180 / Math.PI) || wDeg;
  const per = img.width / side;   // 1 度あたりの画素
  let cw = Math.max(1, Math.round(wDeg * per)), ch = Math.max(1, Math.round(hMerc * per));
  const f = Math.min(1, OVERLAY_CANVAS_PX / Math.max(cw, ch));
  cw = Math.max(1, Math.round(cw * f)); ch = Math.max(1, Math.round(ch * f));
  // 経緯度の点を、切り出す絵 (横 cw・縦 ch 画素、縦はメルカトル) の上の位置に
  const toC = (p: Pos): [number, number] => [(p[0] - W0) / (wDeg || 1) * cw, (yN - mercY(p[1])) / ((yN - yS) || 1) * ch];
  const cv = document.createElement('canvas');
  cv.width = cw; cv.height = ch;
  const g = cv.getContext('2d');
  if (!g) throw new Error('画像を描く場所を作れません');
  const iw = img.width, ih = img.height;
  // 画像の左上・右上・左下・右下 → 地図の左上・右上・左下・右下。三角形 (左上・右上・左下) と (右上・右下・左下)
  const tri = (s0: [number, number], s1: [number, number], s2: [number, number], d0: Pos, d1: Pos, d2: Pos) => {
    const [x0, y0] = toC(d0), [x1, y1] = toC(d1), [x2, y2] = toC(d2);
    const [u0, v0] = s0, [u1, v1] = s1, [u2, v2] = s2;
    const den = (u1 - u0) * (v2 - v0) - (u2 - u0) * (v1 - v0);
    if (!den) return;
    const a = ((x1 - x0) * (v2 - v0) - (x2 - x0) * (v1 - v0)) / den, c = ((x2 - x0) * (u1 - u0) - (x1 - x0) * (u2 - u0)) / den;
    const b = ((y1 - y0) * (v2 - v0) - (y2 - y0) * (v1 - v0)) / den, d = ((y2 - y0) * (u1 - u0) - (y1 - y0) * (u2 - u0)) / den;
    g.save();
    // 切り抜きは重心から 0.75 画素だけ外へ広げる (2 つの三角形の継ぎ目に、ぼかしの薄い線が出ないように)
    const mx = (x0 + x1 + x2) / 3, my = (y0 + y1 + y2) / 3;
    // 頂点を重心から 0.75 画素だけ外へ出す
    const out = (x: number, y: number): [number, number] => { const d = Math.hypot(x - mx, y - my) || 1; return [x + (x - mx) / d * 0.75, y + (y - my) / d * 0.75]; };
    const [p0, p1, p2] = [out(x0, y0), out(x1, y1), out(x2, y2)];
    g.beginPath(); g.moveTo(p0[0], p0[1]); g.lineTo(p1[0], p1[1]); g.lineTo(p2[0], p2[1]); g.closePath();
    g.clip();
    g.setTransform(a, b, c, d, x0 - a * u0 - c * v0, y0 - b * u0 - d * v0);
    g.drawImage(img, 0, 0);
    g.restore();
  };
  tri([0, 0], [iw, 0], [0, ih], ul, ur, ll);
  tri([iw, 0], [iw, ih], [0, ih], ur, lr, ll);
  const out = await new Promise<Blob | null>(r => cv.toBlob(r, 'image/png'));
  cv.width = 0; cv.height = 0;
  if (!out) throw new Error('画像を作れません');
  return { url: URL.createObjectURL(out), bounds };
}

// Leaflet の CSS は、地図を出すときに 1 度だけ入れる (【追加 0.484】LandXML の地図とそろえて使う)
// 【追加 0.1675】地図の道具の帯のボタンと、背景の地図 (TILES) を選ぶボタンの並び (押されている印は data-base で見分ける)、
//   左下の出典 (Leaflet。国土地理院は背景の地図の attribution)。0.1674 までは地図 (GeoMap)・重ねる地図 (GeoOverlay)・
//   成果品の地図・LandXML の地図・点群の地図に同じ行の写しがあった
export function baseButtons(pick: (k: keyof typeof TILES) => void): HTMLButtonElement[] {
  return (Object.keys(TILES) as (keyof typeof TILES)[]).map(k => {
    const b = htmlButton(TILES[k].label, '背景を国土地理院の' + TILES[k].label + 'にする', () => pick(k));
    b.dataset.base = k;
    return b;
  });
}
export function leafletCredit(map: L.Map) {
  L.control.attribution({ position: 'bottomleft', prefix: '<a href="https://leafletjs.com" target="_blank" rel="noopener noreferrer">Leaflet</a>' }).addTo(map);
}
export function ensureLeafletCss() {
  if (!document.getElementById('qd-leaflet-css')) {
    const st = document.createElement('style');
    st.id = 'qd-leaflet-css';
    st.textContent = '@layer qd-vendor {\n' + leafletCss + '\n}';   // 【変更 0.1243】本体の CSS の層 (qd-base など) より弱い層に入れる (docs/css.md)
    document.head.appendChild(st);
  }
}

/** 【追加 0.814】KML の Google の拡張の名前空間 */
const GX_NS = 'http://www.google.com/kml/ext/2.2';
/** 【追加 0.814】GML で経緯度として読める座標系の名前 (平面直角は planeOfSrs で先に見分ける) */
const GEO_SRS = /CRS:?84|EPSG(?:\/\d+\/|:[\d.]+:|[^0-9]{0,12})(4326|4979|4258|4612|6667|6668|6697)\b|^\s*(4326|4979|4258|4612|6667|6668|6697)\s*$|JGD\s*20(00|11|24)|fguid/i;
/** 【追加 0.1931】地図の吹き出しの表 (見出し・値の 2 列、文字は textContent で入れる)。add で行を足す。0.1911 までは地図 (GeoMap.popup) と
 *  重ね地図 (GeoOverlay の地番・DM・CAD・グリッド・Shapefile の 5 か所) が、同じ表と行の作り方をそれぞれ書いていた (36 回目のレビュー RF2) */
export function popTable(rows: Iterable<readonly [string, string]> = []) {
  const t = htmlEl('table', 'gm-pop');
  // 吹き出しの表に 1 行 (名前・値) 足す
  const add = (a: string, b: string) => { const tr = htmlEl('tr'); tr.append(htmlEl('th', null, a), htmlEl('td', null, b)); t.appendChild(tr); };
  for (const [a, b] of rows) add(a, b);
  return { t, add };
}
export const GeoMap = {
  map: null as L.Map | null,
  host: null as HTMLElement | null,
  ro: null as ResizeObserver | null,
  bounds: null as L.LatLngBounds | null,
  count: 0,
  base: 'std' as keyof typeof TILES,
  // 【追加 0.1116】KMZ の中の画像を読む口 (KMZ を見ているときだけ) と、貼った画像の URL (片付けで返す)
  res: null as OverlayRes | null,
  urls: [] as string[],
  // 【追加 0.575】平面直角の GML で利用者が選んだ系と X↔Y (同じ文書を見ている間だけ覚える)
  planeText: null as string | null,
  planeExt: '',
  zone: null as number | null,
  swap: false,
  // ---- どのファイルを地図にできるか ----
  // .json は中身の頭が GeoJSON らしいときだけ
  isGeo(ext: string, text?: string) {
    if (GEO_EXT.includes(ext)) return true;
    // 【変更 0.691】.json は JSON として読めれば一番外の type で見分ける (Feature・FeatureCollection・単独の図形)。読めなければ (大きくて途中まで) 文字で探す。
    // 0.680 までは先頭 4 KB の中に type が無いと地図にできず、属性が長く type が後ろにある GeoJSON で「地図」が出なかった (0.680 のレビューの GeoJSON 形式判定)
    if (ext === 'json' && text) {
      try { const v = JSON.parse(text); return !!v && typeof v === 'object' && GEOJSON_TYPES.includes(v.type); } catch { /* 途中まで: 文字で探す */ }
      return /"type"\s*:\s*"(FeatureCollection|Feature|Topology)"/.test(text);   // 【変更 0.1116】TopoJSON (Topology)
    }
    if (ext === 'xml' && text) return GeoMap.looksGml(text);   // 【追加 0.575】
    return false;
  },
  // 【追加 0.575】拡張子が .xml でも中身が GML か (gml の名前空間があり、座標の要素を持つ)。JPGIS 準拠の成果はこの形
  looksGml(text: string) {
    return /xmlns(?::\w+)?\s*=\s*["'][^"']*(?:opengis\.net\/gml|isotc211\.org\/\d+\/gml)/i.test(text) &&
      /<(?:[\w.-]+:)?(?:pos|posList|coordinates)[\s>]/.test(text);
  },
  // ---- 読み取り (どれも GeoJSON の形にそろえる) ----
  convert(text: string, ext: string, opts: PlaneOpts = {}): Conv {
    if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
    if (ext === 'kml') return GeoMap.fromKml(text);
    if (ext === 'gml' || ext === 'xml') return GeoMap.fromGml(text, opts);
    return GeoMap.fromGeoJson(text, opts);
  },
  // GeoJSON (TopoJSON も) を地図に置く形にする。座標系が平面直角座標なら緯度経度にする
  fromGeoJson(text: string, opts: PlaneOpts = {}): Conv {
    const v = JSON.parse(text);
    if (v && v.type === 'Topology') return GeoMap.fromTopoJson(v);   // 【追加 0.1116】
    const notes: string[] = [];
    const crs = geoJsonCrsName(v && v.crs);   // 【変更 0.2061】name のほか EPSG (code)・OGC (urn) の書き方も (GDAL の GeoJSON の読み取りと同じ)
    const plane0 = crs ? planeOfSrs(crs) : null;
    if (crs && !plane0 && !GEO_SRS.test(crs.normalize('NFKC'))) notes.push('座標系 ' + crs + ' は経緯度でないかもしれません');
    let feats: Feat[] = [];
    if (v && v.type === 'FeatureCollection' && Array.isArray(v.features)) feats = v.features;
    else if (v && v.type === 'Feature') feats = [v];
    else if (v && typeof v.type === 'string' && v.coordinates) feats = [{ type: 'Feature', properties: {}, geometry: v }];
    // 【追加 0.691】単独の GeometryCollection (RFC 7946 の 3.1.8) も地物にする。0.680 までは座標が無いとして空にしていた (0.653 のレビューの X32)
    else if (v && v.type === 'GeometryCollection' && Array.isArray(v.geometries)) feats = [{ type: 'Feature', properties: {}, geometry: v }];
    feats = feats.filter(f => f && typeof f === 'object');
    // 【追加 0.2061】平面直角座標の GeoJSON (2008 年の GeoJSON の crs が EPSG:6669〜6687・2443〜2461 など。GDAL・QGIS が書く)。
    // GDAL の読み取り (ogrgeojsongeometry.cpp の OGRGeoJSONReadSpatialReference) と同じく、座標は x・y の順 (東・北。軸の決まりより
    // GeoJSON の決まりを先にする) とみて、緯度経度に直す。crs が無くても、どの点も経緯度の範囲を超えていれば平面直角とみる (系は選んでもらう)。
    // 0.2060 までは「経緯度でないかもしれません」と出したまま経緯度として描き、地物は 1 つも地図に載らなかった
    // crs が無いときは GeoJSON の決まり (RFC 7946) どおり経緯度が先。平面直角とみるのは、経緯度の範囲に入る点が 1 つも無いときだけ
    const big = !crs && feats.some(f => someCoord(f.geometry, a => Math.abs(a[0]) > 180 || Math.abs(a[1]) > 180)) &&
      !feats.some(f => someCoord(f.geometry, a => Math.abs(a[0]) <= 180 && Math.abs(a[1]) <= 90));
    if (!plane0 && !big) return { features: feats, notes };
    if (plane0?.tokyo) { notes.push('旧日本測地系 (Tokyo Datum) の図形は数百 m ずれるので描いていません'); return { features: [], notes }; }
    const zone = opts.zone || plane0?.zone || null;
    if (!zone) return { features: [], notes, plane: { auto: null, need: true, outside: 0 } };
    let outside = 0;
    const toLL = (a: number[]): number[] | null => {
      // GeoJSON は 東 (Y)・北 (X) の順。X↔Y を選んだら 北・東 の順とみる
      const [lat, lon] = opts.swap ? PlaneCoords.toLatLon(zone, a[0], a[1]) : PlaneCoords.toLatLon(zone, a[1], a[0]);
      if (Number.isFinite(lat) && Number.isFinite(lon) && lat >= 20 && lat <= 46 && lon >= 122 && lon <= 154) return a.length > 2 ? [lon, lat, ...a.slice(2)] : [lon, lat];
      outside++;
      return null;
    };
    const out = feats.map(f => ({ ...f, geometry: mapCoords(f.geometry, toLL) }));
    if (outside) notes.push('日本の外になる座標 ' + outside.toLocaleString('ja-JP') + ' 点は描いていません (系か X↔Y を確かめてください)');
    return { features: out, notes, plane: { auto: plane0?.zone ?? null, need: false, outside } };
  },
  // 【追加 0.1116】TopoJSON (topojson-specification 1.0): 線は共有の弧 (arcs) の番号の並びで、~i (負) は i 番の弧を逆向きに使う。
  // transform (scale・translate) があれば、弧の点は前の点からの差 (整数) で、点の図形の座標はそのまま整数 (どちらも x × scale + translate)。
  // objects のそれぞれを地物の集まりとして GeoJSON の形に直す (objects が 2 つ以上なら、どれから来たかを属性「オブジェクト」に入れる)
  fromTopoJson(t: any): Conv {
    const notes: string[] = [];
    const tf = t.transform && Array.isArray(t.transform.scale) && Array.isArray(t.transform.translate) ? t.transform : null;
    const sx = tf ? Number(tf.scale[0]) : 1, sy = tf ? Number(tf.scale[1]) : 1, tx = tf ? Number(tf.translate[0]) : 0, ty = tf ? Number(tf.translate[1]) : 0;
    const arcsIn: unknown[] = Array.isArray(t.arcs) ? t.arcs : [];
    let badArc = 0;
    const arcs: Pos[][] = arcsIn.map(a => {
      if (!Array.isArray(a)) { badArc++; return []; }
      let x = 0, y = 0;
      const out: Pos[] = [];
      for (const p of a) {
        if (!Array.isArray(p) || typeof p[0] !== 'number' || typeof p[1] !== 'number') { badArc++; continue; }
        if (tf) { x += p[0]; y += p[1]; out.push([x * sx + tx, y * sy + ty]); } else out.push([p[0], p[1]]);
      }
      return out;
    });
    const pt = (p: unknown): Pos | null => Array.isArray(p) && typeof p[0] === 'number' && typeof p[1] === 'number' ? (tf ? [p[0] * sx + tx, p[1] * sy + ty] : [p[0], p[1]]) : null;
    const line = (ids: unknown): Pos[] => {
      const out: Pos[] = [];
      if (!Array.isArray(ids)) return out;
      for (const i of ids) {
        if (typeof i !== 'number' || !Number.isInteger(i)) { badArc++; continue; }
        const a = arcs[i < 0 ? ~i : i];
        if (!a) { badArc++; continue; }
        const seq = i < 0 ? a.toReversed() : a;
        // 続く弧の最初の点は前の弧の最後の点と同じなので省く
        seq.forEach((q, k) => { if (k > 0 || !out.length) out.push(q); });
      }
      return out;
    };
    // 【変更 0.5611】集まりの入れ子は GC_DEPTH 段まで。0.5601 までは限りなくたどり、5 千段ほどで RangeError (英語の理由) になり地図が出なかった
    let deep = 0;
    const geom = (g: any, depth = 0): Geom | null => {
      if (!g || typeof g !== 'object') return null;
      if (depth > GC_DEPTH) { deep++; return null; }
      switch (g.type) {
        case 'Point': { const p = pt(g.coordinates); return p ? { type: 'Point', coordinates: p } : null; }
        case 'MultiPoint': return ({ type: 'MultiPoint', coordinates: Array.isArray(g.coordinates) ? g.coordinates.map(pt).filter(Boolean) : [] } as unknown as Geom);
        case 'LineString': return { type: 'LineString', coordinates: line(g.arcs) };
        case 'MultiLineString': return ({ type: 'MultiLineString', coordinates: Array.isArray(g.arcs) ? g.arcs.map(line) : [] } as unknown as Geom);
        case 'Polygon': return { type: 'Polygon', coordinates: Array.isArray(g.arcs) ? g.arcs.map(line) : [] };
        case 'MultiPolygon': return ({ type: 'MultiPolygon', coordinates: Array.isArray(g.arcs) ? g.arcs.map((p: unknown) => Array.isArray(p) ? p.map(line) : []) : [] } as unknown as Geom);
        case 'GeometryCollection': return { type: 'GeometryCollection', geometries: Array.isArray(g.geometries) ? g.geometries.map((x: unknown) => geom(x, depth + 1)).filter((x: Geom | null): x is Geom => !!x) : [] };
        default: return null;   // 型の無いもの (null 図形) は描かない
      }
    };
    const features: Feat[] = [];
    const objs = t.objects && typeof t.objects === 'object' ? Object.entries(t.objects as Record<string, any>) : [];
    for (const [name, o] of objs) {
      const list = o && o.type === 'GeometryCollection' && Array.isArray(o.geometries) ? o.geometries : [o];
      for (const g of list) {
        const props: Record<string, unknown> = { ...(g && g.properties && typeof g.properties === 'object' ? g.properties : {}) };
        if (g && g.id !== undefined) props.id = g.id;
        if (objs.length > 1) props['オブジェクト'] = name;
        features.push({ type: 'Feature', properties: props, geometry: geom(g) });
      }
    }
    if (badArc) notes.push('読めない弧の番号・点 ' + badArc.toLocaleString('ja-JP') + ' 個は省いています');
    if (deep) notes.push('図形の集まりの入れ子が ' + GC_DEPTH + ' 段より深い所の図形 ' + deep.toLocaleString('ja-JP') + ' 個は描いていません');
    if (!objs.length) notes.push('TopoJSON の objects がありません');
    return { features, notes };
  },
  xml(text: string) {
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    if (xmlParserError(doc)) throw new FormatError('XML として読み取れません');
    return doc;
  },
  // KML: Placemark ごとに 1 つ。座標は「経度,緯度[,高さ]」を空白で区切って並べたもの
  fromKml(text: string): Conv {
    const doc = GeoMap.xml(text);
    let tracks = 0;   // 【追加 0.814】
    let deep = 0;   // 【追加 0.5611】入れ子が深すぎて描かない図形
    let badOverlay = 0;   // 【追加 0.1116】
    // 【修正 0.825】コンマの前後の空白 (手書きの「135.1, 35.1, 0」) は詰めてから区切る。0.824 までは空白で 3 つに割れ、「135.1,」の
    // 空の緯度が Number('') = 0 になって、緯度 0° (アフリカの沖) に点が出た。空の成分は 0 にせず、その組を捨てる
    const coords = (el: Element | null): Pos[] => textOf(el).replace(/\s*,\s*/g, ',').split(/\s+/).filter(Boolean)
      .map(t => t.split(',')).filter(a => a.length >= 2 && a[0] !== '' && a[1] !== '').map(a => [Number(a[0]), Number(a[1])] as Pos);
    const geom = (g: Element, depth = 0): Geom | null => {
      if (depth > GC_DEPTH) { deep++; return null; }   // 【追加 0.5611】
      switch (localOf(g)) {
        case 'Point': { const c = coords(firstDeep(g, 'coordinates'))[0]; return c ? { type: 'Point', coordinates: c } : null; }
        case 'LineString': case 'LinearRing': return { type: 'LineString', coordinates: coords(firstDeep(g, 'coordinates')) };
        case 'Polygon': {
          const rings = [...kidsByName(g, 'outerBoundaryIs'), ...kidsByName(g, 'innerBoundaryIs')].map(b => coords(firstDeep(b, 'coordinates')));
          return { type: 'Polygon', coordinates: rings };
        }
        case 'MultiGeometry': return { type: 'GeometryCollection', geometries: Array.from(g.children).map(c => geom(c, depth + 1)).filter((x): x is Geom => !!x) };
        // 【追加 0.814】Google の拡張の軌跡 (gx:Track・gx:MultiTrack)。gx:coord の「経度 緯度 高さ」(空白区切り) を線にする (時刻は使わない)。
        // 0.766 までは知らない図形として黙って省き、地点と混ざると全部を描いたように見えた (0.701 のレビューの KML 軌跡省略)
        case 'Track': {
          if (g.namespaceURI !== GX_NS) return null;
          const c = kidsByName(g, 'coord').map(e => textOf(e).split(/\s+/).map(Number)).filter(a => a.length >= 2 && Number.isFinite(a[0]) && Number.isFinite(a[1])).map(a => [a[0], a[1]] as Pos);
          tracks++;
          return c.length === 1 ? { type: 'Point', coordinates: c[0] } : { type: 'LineString', coordinates: c };
        }
        case 'MultiTrack':
          if (g.namespaceURI !== GX_NS) return null;
          return { type: 'GeometryCollection', geometries: Array.from(g.children).map(c => geom(c, depth + 1)).filter((x): x is Geom => !!x) };
        default: return null;
      }
    };
    // 【追加 0.691】表示の指定 (visibility): 地物か、その上のフォルダー・文書のどれかが 0 (false) なら描かない (OGC KML 2.2。0.680 のレビューの地図の可視性)
    // 【修正 0.760】visibility 要素を 1 回だけ集め、0 (false) を持つ要素を Set にする (各要素の最初の visibility だけ。0.755 までと同じ決まり)。
    // 0.755 までは地物ごとに先祖の子を全部並べ直したので、Document 直下に N 件あると 2 乗の時間 (8000 件で 3〜6 秒) だった
    const hiddenSet = new Set<Element>();
    {
      const seen = new Set<Element>();
      for (const v of byLocal(doc, 'visibility')) {
        const p = v.parentElement;
        if (!p || seen.has(p)) continue;
        seen.add(p);
        if (/^(0|false)$/i.test(textOf(v).trim())) hiddenSet.add(p);
      }
    }
    const hidden = (el: Element) => {
      for (let e: Element | null = el; e; e = e.parentElement) if (hiddenSet.has(e)) return true;
      return false;
    };
    // 【追加 0.691】描き方 (Style・styleUrl・StyleMap の normal) の PolyStyle の fill・outline と色。0.680 までは塗りなしの面も塗っていた (0.680 のレビューの KML ポリゴンの塗り)
    const styles = new Map<string, Element>();
    for (const st of byLocal(doc, 'Style')) { const id = st.getAttribute('id'); if (id) styles.set(id, st); }
    const normalPair = (sm: Element) => kidsByName(sm, 'Pair').find(pr => textOf(kidsByName(pr, 'key')[0] || null).trim() === 'normal');
    const maps = new Map<string, Element>();
    for (const sm of byLocal(doc, 'StyleMap')) {
      const id = sm.getAttribute('id'), pr = normalPair(sm);
      if (id && pr) maps.set(id, pr);
    }
    const urlOf = (el: Element) => textOf(kidsByName(el, 'styleUrl')[0] || null).trim();
    const follow = (u: string, v: Element[]) => {
      for (let i = 0; i < 3 && u.startsWith('#'); i++) {
        const id = u.slice(1);
        const st = styles.get(id);
        if (st) { v.push(st); break; }
        const pr = maps.get(id);
        if (!pr) break;
        const inner = kidsByName(pr, 'Style')[0];
        if (inner) v.push(inner);
        u = urlOf(pr);
      }
    };
    const stylesOf = (pm: Element): Element[] => {
      const v: Element[] = [];
      const inline = kidsByName(pm, 'Style')[0];
      if (inline) v.push(inline);
      const sm = kidsByName(pm, 'StyleMap')[0];
      const pr = sm ? normalPair(sm) : undefined;
      if (pr) {
        const inner = kidsByName(pr, 'Style')[0];
        if (inner) v.push(inner);
        follow(urlOf(pr), v);
      }
      follow(urlOf(pm), v);
      return v;
    };
    const kmlColor = (el: Element | undefined) => {   // aabbggrr
      const t = el ? textOf(el).trim() : '';
      if (!/^[0-9a-f]{8}$/i.test(t)) return null;
      return { css: '#' + t.slice(6, 8) + t.slice(4, 6) + t.slice(2, 4), a: parseInt(t.slice(0, 2), 16) / 255 };
    };
    const featStyle = (pm: Element): FeatStyle | undefined => {
      const sts = stylesOf(pm);
      if (!sts.length) return undefined;
      const item = (group: string, name: string): Element | undefined => {
        for (const st of sts) {
          const g = kidsByName(st, group)[0];
          const e = g ? kidsByName(g, name)[0] : undefined;
          if (e) return e;
        }
        return undefined;
      };
      const out: FeatStyle = {};
      const f = item('PolyStyle', 'fill'), o = item('PolyStyle', 'outline');
      if (f) out.fill = !/^(0|false)$/i.test(textOf(f).trim());
      if (o) out.stroke = !/^(0|false)$/i.test(textOf(o).trim());
      const pc = kmlColor(item('PolyStyle', 'color'));
      if (pc) { out.fillColor = pc.css; out.fillOpacity = pc.a; }
      const lc = kmlColor(item('LineStyle', 'color'));
      if (lc) { out.color = lc.css; out.opacity = lc.a; }
      const w = Number(textOf(item('LineStyle', 'width') || null));
      if (w > 0) out.weight = w;
      return Object.keys(out).length ? out : undefined;
    };
    const features: Feat[] = [];
    let hiddenN = 0;
    for (const pm of byLocal(doc, 'Placemark')) {
      if (hidden(pm)) { hiddenN++; continue; }
      const props: Record<string, unknown> = {};
      const nm = kidsByName(pm, 'name')[0], ds = kidsByName(pm, 'description')[0];
      if (nm) props['名前'] = textOf(nm);
      if (ds) props['説明'] = textOf(ds);
      for (const d of byLocal(pm, 'Data')) props[d.getAttribute('name') || '?'] = textOf(firstDeep(d, 'value'));
      for (const d of byLocal(pm, 'SimpleData')) props[d.getAttribute('name') || '?'] = textOf(d);
      const g = Array.from(pm.children).map(c => geom(c)).find(x => x);
      features.push({ type: 'Feature', properties: props, geometry: g || null, style: featStyle(pm) });
    }
    // 【追加 0.1116】GroundOverlay (地図に貼る画像)。LatLonBox (北・南・東・西と、中心まわりの反時計回りの回転) か gx:LatLonQuad (4 隅) の位置に貼る。
    // 画像は KMZ の中のものだけ読む (インターネットや PC の別の場所からは読まない)。色の aa は不透明度
    const overlays: GroundOverlay[] = [];
    for (const go of byLocal(doc, 'GroundOverlay')) {
      if (hidden(go)) { hiddenN++; continue; }
      const icon = kidsByName(go, 'Icon')[0];
      const href = icon ? textOf(kidsByName(icon, 'href')[0] || null) : '';
      const nm = textOf(kidsByName(go, 'name')[0] || null);
      const col = kmlColor(kidsByName(go, 'color')[0]);
      const order = Number(textOf(kidsByName(go, 'drawOrder')[0] || null)) || 0;
      let corners: Pos[] | null = null, quad = false;
      const box = kidsByName(go, 'LatLonBox')[0];
      const q = byLocal(go, 'LatLonQuad').find(e => e.namespaceURI === GX_NS);
      if (q) {
        const c = coords(firstDeep(q, 'coordinates'));
        if (c.length === 4 && c.every(okLonLat)) { corners = c; quad = true; }
      } else if (box) {
        const num = (n: string) => Number(textOf(kidsByName(box, n)[0] || null));
        const n = num('north'), so = num('south'), e = num('east'), w = num('west'), rot = num('rotation') || 0;
        if ([n, so, e, w].every(isFinite) && n > so && Math.abs(n) <= 90 && Math.abs(so) <= 90) {
          const ee = e < w ? e + 360 : e;   // 日付変更線をまたぐ箱
          corners = overlayCorners(n, so, ee, w, rot);
        }
      }
      if (!href || !corners) { badOverlay++; continue; }
      overlays.push({ href, corners, opacity: col ? col.a : 1, name: nm, quad, order });
    }
    overlays.sort((a, b) => a.order - b.order);
    const notes = hiddenN ? ['表示しない指定 (visibility) の地物 ' + hiddenN.toLocaleString('ja-JP') + ' 件は描いていません'] : [];
    if (badOverlay) notes.push('位置か画像の指定が読めない地図の画像 (GroundOverlay) ' + badOverlay.toLocaleString('ja-JP') + ' 枚は貼っていません');
    if (tracks) notes.push('軌跡 (gx:Track) ' + tracks.toLocaleString('ja-JP') + ' 本は、時刻を使わずに線で描いています');   // 【追加 0.814】
    if (deep) notes.push('図形の集まり (MultiGeometry) の入れ子が ' + GC_DEPTH + ' 段より深い所の図形 ' + deep.toLocaleString('ja-JP') + ' 個は描いていません');   // 【追加 0.5611】
    return { features, notes, overlays };
  },
  // GML: 図形 (Point・LineString・Curve・Polygon・Surface・LinearRing) を探し、その持ち主の要素を地物とする。
  // 座標の順は座標系の名前で決める (EPSG:4326・6668 などは緯度・経度。名前の無いときは値の大きさで見る)
  fromGml(text: string, opts: PlaneOpts = {}): Conv {
    const doc = GeoMap.xml(text);
    const notes: string[] = [];
    // 【変更 0.575】平面直角座標は系が分かれば緯度経度に直す。0.574 までは描かずに理由を出していた
    const zones = new Set<number>();
    let need = false, tokyo = false, outside = 0, sawPlane = false, uneven = 0;
    const unknownSrs = new Set<string>();   // 【追加 0.814】
    const srsOf = (el: Element | null): string => {
      for (let e = el; e; e = e.parentElement) { const s = e.getAttribute('srsName'); if (s) return s; }
      return '';
    };
    const nums = (el: Element | null) => textOf(el).split(/[\s,]+/).filter(Boolean).map(Number);
    // 【変更 0.652】数の並びを持つ要素 (posList・pos・coordinates) を先に決め、その要素自身と祖先から次元・座標系を読む。
    // 0.640 までは外側の要素から次元を決めていて、posList 自身の srsDimension="3" を見ず、高さを次の経度として読んでいた (0.642 の詳細広範囲追加レビューの X04)
    const dimOf = (e: Element, dimHint?: number) => {
      const d0 = Number(e.getAttribute('srsDimension') || (e.closest('[srsDimension]') || e).getAttribute('srsDimension')) || dimHint || 2;
      return d0 >= 2 && d0 <= 4 && Number.isInteger(d0) ? d0 : 2;   // 【修正 0.506】負の値 (srsDimension="-1") で下のループが終わらなかった
    };
    // GML の座標の要素 (posList・pos・coordinates、または それらを中に持つ要素) を点の並び (経度・緯度の 2 つ) にする。
    // dimHint は座標の次元の指定が無いときの次元。旧日本測地系なら tokyo に印を付けて空を返す
    const pts = (el: Element, dimHint?: number): Pos[] => {
      const self = localOf(el) === 'posList' || localOf(el) === 'pos' || localOf(el) === 'coordinates' ? el : null;
      const list = self ? null : firstDeep(el, 'posList');
      const posEls = self || list ? [] : byLocal(el, 'pos');
      const coordEl = self || list || posEls.length ? null : firstDeep(el, 'coordinates');
      const src = self || list || posEls[0] || coordEl || el;
      const srs = srsOf(src);
      const pl0 = planeOfSrs(srs);
      if (pl0?.tokyo) { tokyo = true; return []; }
      const out: number[][] = [];
      const take = (raw: number[], dim: number) => {
        if (raw.length % dim) uneven++;   // 【追加 0.652】数の個数が次元で割り切れない
        for (let i = 0; i + 1 < raw.length; i += dim) out.push([raw[i], raw[i + 1]]);
      };
      // 【追加 0.691】coordinates は点の区切り (ts、既定は空白)・成分の区切り (cs、既定は ,)・小数点 (decimal) で読み、点ごとに先頭の 2 つを使う (GML の決まり)。
      // 0.680 までは空白と , で全部をばらして 2 つずつ組み、高さ付きの点や区切りを変えた coordinates を別の点として読んでいた (0.680 のレビューの GML 座標の組)
      const ce = self && localOf(self) === 'coordinates' ? self : (!self && !list && !posEls.length ? coordEl : null);
      if (ce) {
        const ts = ce.getAttribute('ts') || ' ', cs = ce.getAttribute('cs') || ',', dec = ce.getAttribute('decimal') || '.';
        const tuples = /^\s+$/.test(ts) ? textOf(ce).trim().split(/\s+/) : textOf(ce).trim().split(ts).map(t => t.trim());
        for (const tp of tuples) {
          if (!tp) continue;
          const c = tp.split(cs).map(x => Number(dec === '.' ? x.trim() : x.trim().split(dec).join('.')));
          if (c.length >= 2) out.push([c[0], c[1]]); else uneven++;
        }
      }
      else if (posEls.length) for (const p of posEls) take(nums(p), dimOf(p, dimHint));   // pos は 1 点ずつ、それぞれの次元で
      else if (self || list) take(nums(self || list), dimOf(src, dimHint));
      // 座標系の名前が無くても、値が経緯度の範囲を明らかに超えていれば平面直角とみる (系は選んでもらう)
      const plane = pl0 || (!srs && out.some(a => Math.abs(a[0]) > 180 || Math.abs(a[1]) > 180) ? { zone: null, tokyo: false } : null);
      if (plane) {
        sawPlane = true;
        if (plane.zone) zones.add(plane.zone);
        const zone = opts.zone || plane.zone;
        if (!zone) { need = true; return []; }
        const res: Pos[] = [];
        for (const a of out) {
          const [lat, lon] = opts.swap ? PlaneCoords.toLatLon(zone, a[1], a[0]) : PlaneCoords.toLatLon(zone, a[0], a[1]);   // 引数は (X 北, Y 東)
          if (Number.isFinite(lat) && Number.isFinite(lon) && lat >= 20 && lat <= 46 && lon >= 122 && lon <= 154) res.push([lon, lat]);
          else outside++;
        }
        return res;
      }
      // 【追加 0.814】座標系の名前があって、平面直角でも、知っている経緯度 (CRS84・EPSG の 4326・4979・4258・4612・6667・6668・6697、JGD2000・2011・2024 の名前) でもなければ描かない。
      // 0.766 までは経緯度とみなし、EPSG:3857 (m) の (139, 35) を経度 139°・緯度 35° に置いた (0.701 のレビューの GML 未対応投影座標)
      if (srs && !GEO_SRS.test(srs.normalize('NFKC'))) { unknownSrs.add(srs); return []; }
      // 緯度・経度の順か: 座標系の名前 (CRS84 は経度・緯度)、無ければ日本の範囲で見分ける
      // 【修正 0.875】名前が緯度・経度の順を示していても、先頭の点が明らかに経度・緯度 (1 つ目が 90 を超え 2 つ目が 90 以下、または 1 つ目が日本の経度・
      // 2 つ目が日本の緯度) なら経度が先とする。GML 2 (WFS 1.0・GDAL の GML2 出力) の srsName="EPSG:4326" などは経度,緯度で書く慣わしで、
      // 0.874 までは緯度と経度を取り違え、日本の座標がすべて範囲の外になって 1 つも描けなかった (0.848 のレビュー B2)。緯度が先の正しいデータは変わらない
      // 【変更 0.887】順の見分けは図形の全部の点で数え、多い方を採る。どの点でも決まらない図形は、同じ座標系の名前で先に決まった順に合わせる。
      // 0.886 までは図形ごとの先頭の点だけで決め、先頭が曖昧な図形は名前の既定に戻って、同じファイルの中で図形ごとに順が分かれ得た (0.875 のレビューの 875-I2)
      const lonClear = (a: number[]) => (Math.abs(a[0]) > 90 && Math.abs(a[1]) <= 90) || (a[0] >= 122 && a[0] <= 154 && a[1] >= 20 && a[1] <= 46);
      const latClear = (a: number[]) => (Math.abs(a[0]) <= 90 && Math.abs(a[1]) > 90) || (a[0] >= 20 && a[0] <= 46 && a[1] >= 122 && a[1] <= 154);
      let nLon = 0, nLat = 0;
      for (const a of out) { if (lonClear(a)) nLon++; else if (latClear(a)) nLat++; }
      const memoKey = srs || '';
      let latFirst: boolean;
      if (/CRS84/i.test(srs)) latFirst = false;
      else if (nLon !== nLat) { latFirst = nLat > nLon; orderMemo.set(memoKey, latFirst); }
      else if (orderMemo.has(memoKey)) latFirst = orderMemo.get(memoKey)!;
      else latFirst = /(4326|6668|4612|6697|JGD20|fguid)/i.test(srs);
      return out.map(a => (latFirst ? [a[1], a[0]] : [a[0], a[1]]) as Pos);
    };
    const orderMemo = new Map<string, boolean>();   // 【追加 0.887】座標系の名前ごとに、点で決まった緯度・経度の順 (true は緯度が先)
    const GEOMS = ['Point', 'LineString', 'Curve', 'Polygon', 'Surface', 'LinearRing', 'MultiPoint', 'MultiCurve', 'MultiSurface', 'MultiLineString', 'MultiPolygon'];
    // GML の図形の要素を GeoJSON の図形にする (知らない種類は null)
    const geom = (g: Element): Geom | null => {
      switch (localOf(g)) {
        case 'Point': { const p = pts(g)[0]; return p ? { type: 'Point', coordinates: p } : null; }
        case 'LineString': case 'LinearRing': return { type: 'LineString', coordinates: pts(g) };
        case 'Curve': {
          // 【変更 0.691】Curve の segments の区間を順につなぐ (つなぎ目の同じ点は 1 つに)。0.680 までは最初の区間だけを描いていた (0.653 のレビューの X29)
          const segs = byLocal(g, 'segments')[0];
          const parts = segs ? Array.from(segs.children).map(sg => pts(sg)) : [pts(g)];
          const line: Pos[] = [];
          for (const ps of parts) for (const q of ps) { const last = line[line.length - 1]; if (!last || last[0] !== q[0] || last[1] !== q[1]) line.push(q); }
          return { type: 'LineString', coordinates: line };
        }
        case 'Polygon': case 'Surface': {
          // 【変更 0.691】外周 (exterior) を先に、内周 (interior) を後に並べる。Surface のパッチが 2 つ以上なら MultiPolygon にする。
          // 0.680 までは全部の輪を 1 つの Polygon に並べ、2 つ目のパッチの外周を穴として描いていた (0.653 のレビューの X43)
          const ringsOf = (pg: Element): Pos[][] => {
            const ext = byLocal(pg, 'exterior').flatMap(e => byLocal(e, 'LinearRing')).map(r => pts(r));
            const int = byLocal(pg, 'interior').flatMap(e => byLocal(e, 'LinearRing')).map(r => pts(r));
            const any = ext.length ? ext.concat(int) : byLocal(pg, 'LinearRing').map(r => pts(r));
            return any.length ? any : [pts(pg)];
          };
          const patches = localOf(g) === 'Surface' ? allIn(g).filter(e => ['PolygonPatch', 'Polygon', 'Triangle', 'Rectangle'].includes(localOf(e))) : [];
          if (patches.length > 1) return ({ type: 'MultiPolygon', coordinates: patches.map(ringsOf) } as unknown as Geom);
          return { type: 'Polygon', coordinates: ringsOf(patches[0] || g) };
        }
        default: {   // Multi…: 中の図形をまとめる
          const inPoly = (c: Element) => { for (let p = c.parentElement; p && p !== g; p = p.parentElement) if (['Polygon', 'Surface'].includes(localOf(p))) return true; return false; };
          const inner = allIn(g).filter(c => ['Point', 'LineString', 'Curve', 'Polygon', 'Surface'].includes(localOf(c)) && !inPoly(c));
          return { type: 'GeometryCollection', geometries: inner.map(geom).filter((x): x is Geom => !!x) };
        }
      }
    };
    const features: Feat[] = [];
    const all = allIn(doc).filter(e => GEOMS.includes(localOf(e)));
    // 別の図形の中にある図形 (Polygon の中の LinearRing など) は外側の図形で描く
    const tops = all.filter(e => { for (let p = e.parentElement; p; p = p.parentElement) if (GEOMS.includes(localOf(p))) return false; return true; });
    for (const g of tops) {
      // 持ち主の地物: 図形を持つ属性の要素の、その上の要素
      const prop = g.parentElement, owner = prop && prop.parentElement;
      const props: Record<string, unknown> = {};
      if (owner && owner !== doc.documentElement) {
        props['種類'] = localOf(owner);
        for (const c of Array.from(owner.children)) {
          if (c === prop || c.children.length) continue;
          const t = textOf(c);
          if (t) props[localOf(c)] = t;
        }
        const id = owner.getAttributeNS('http://www.opengis.net/gml/3.2', 'id') || owner.getAttribute('gml:id');
        if (id) props['gml:id'] = id;
      }
      features.push({ type: 'Feature', properties: props, geometry: geom(g) });
    }
    if (tokyo) notes.push('旧日本測地系 (Tokyo Datum) の図形は数百 m ずれるので描いていません');
    if (unknownSrs.size) notes.push('対応していない座標系 (' + [...unknownSrs].slice(0, 3).join('、') + (unknownSrs.size > 3 ? ' ほか' : '') + ') の図形は描いていません');   // 【追加 0.814】
    if (outside) notes.push('日本の外になる座標 ' + outside.toLocaleString('ja-JP') + ' 点は描いていません (系か X↔Y を確かめてください)');
    if (uneven) notes.push('座標の数が次元 (srsDimension) で割り切れない並び ' + uneven.toLocaleString('ja-JP') + ' 個があります (余りは描いていません)');   // 【追加 0.652】
    return { features, notes, plane: sawPlane ? { auto: zones.size === 1 ? [...zones][0] : null, need, outside } : undefined };
  },
  // 経緯度でない点を落とす。描ける地物の数を返す
  clean(c: Conv) {
    let bad = 0;
    // 【変更 0.5611】集まりの入れ子は GC_DEPTH 段まで (深い所は描かずに数えて知らせる)。0.5601 までは限りなくたどり、GeoJSON の
    //   GeometryCollection を 5 千段ほど入れ子にすると RangeError (英語の理由) で地図が出なかった (誤り・安定のレビュー 13 巡目の 10 回目 S1)
    let deep = 0;
    // 図形から経緯度でない点を落とす (座標の無いもの・描ける点の無いもの・入れ子の深すぎるものは null)
    const fix = (g: Geom | null, depth = 0): Geom | null => {
      if (!g) return null;
      if (depth > GC_DEPTH) { deep++; return null; }
      // 【修正 0.506】座標の無い図形 (GeoJSON の書き誤り) を飛ばす。0.503 までは例外になり、地図も理由も出なかった
      if ((g.type === 'Point' || g.type === 'LineString' || g.type === 'Polygon') && !Array.isArray(g.coordinates)) { bad++; return null; }
      if (g.type === 'GeometryCollection' && !Array.isArray(g.geometries)) return null;
      if (g.type === 'Point') { if (okLonLat(g.coordinates)) return g; bad++; return null; }
      // 【変更 0.652】線・輪が配列でないもの (null など) も、その部分だけ数えて飛ばす (X05)
      const line = (x: unknown): Pos[] => { if (!Array.isArray(x)) { bad++; return []; } const p = x.filter(okLonLat); bad += x.length - p.length; return p; };
      // 【変更 0.691】外周 (先頭の輪) が描けなければ、その面は描かない (穴を外周にしない)。穴は描けるものだけ残す (0.680 のレビューの地図の外周)
      const rings = (x: unknown): Pos[][] => { if (!Array.isArray(x)) { bad++; return []; } const r = x.map(line); return r.length && r[0].length >= 3 ? [r[0], ...r.slice(1).filter(h => h.length >= 3)] : []; };
      if (g.type === 'LineString') { const p = line(g.coordinates); return p.length ? { type: 'LineString', coordinates: p } : null; }
      if (g.type === 'Polygon') { const r = rings(g.coordinates); return r.length ? { type: 'Polygon', coordinates: r } : null; }
      // 【追加 0.652】GeoJSON の Multi… も同じに確かめてから Leaflet に渡す
      const m = g as unknown as { type: string; coordinates: unknown };
      if (m.type === 'MultiPoint' || m.type === 'MultiLineString' || m.type === 'MultiPolygon') {
        if (!Array.isArray(m.coordinates)) { bad++; return null; }
        const k = m.type === 'MultiPoint' ? line(m.coordinates) : m.type === 'MultiLineString' ? m.coordinates.map(line).filter(x => x.length) : m.coordinates.map(rings).filter(x => x.length);
        return k.length ? ({ type: m.type, coordinates: k } as unknown as Geom) : null;
      }
      if (g.type === 'GeometryCollection') { const k = g.geometries.map(x => fix(x, depth + 1)).filter((x): x is Geom => !!x); return k.length ? { type: 'GeometryCollection', geometries: k } : null; }
      // 【修正 0.5851】知らない種類 (Circle・種類の無いもの・図形の所に Feature など) は描かずに数える。0.5841 までは Leaflet に渡し、
      //   1 つでもあると Leaflet が投げて (Invalid GeoJSON object.) 地図全体が「地図にできません」になった
      unknown++;
      return null;
    };
    let unknown = 0;
    // 【修正 0.5851】属性が入れ物でない (文字・配列など) ときは無いものとする (吹き出しに 1 字ずつの表が出た)
    const out = c.features.map(f => ({ ...f, properties: f.properties && typeof f.properties === 'object' && !Array.isArray(f.properties) ? f.properties : {}, geometry: fix(f.geometry) })).filter(f => f.geometry);
    if (unknown) c.notes.push('知らない種類の図形 ' + unknown.toLocaleString('ja-JP') + ' 個は描いていません');
    if (bad) c.notes.push('経緯度の範囲に入らない座標 ' + bad.toLocaleString('ja-JP') + ' 点は描いていません');
    if (deep) c.notes.push('図形の集まりの入れ子が ' + GC_DEPTH + ' 段より深い所の図形 ' + deep.toLocaleString('ja-JP') + ' 個は描いていません');   // 【追加 0.5611】
    return out;
  },
  // ---- 画面 ----
  online() { return navigator.onLine !== false; },
  message: noticeBox,   // 【変更 0.1635】中身は base/prelude の noticeBox (LandXML・柱状図と同じ)
  // host (#view-md) に地図を出す。返り値は帯に出す知らせ
  show(host: HTMLElement, text: string, ext: string, res?: OverlayRes | null): string[] {
    GeoMap.tearDown();
    if (res !== undefined) GeoMap.res = res;
    if (GeoMap.planeText !== text) { GeoMap.zone = null; GeoMap.swap = false; }   // 別の文書 (文字コードの選び直しを含む) なら選び直す
    GeoMap.planeText = text;
    GeoMap.planeExt = ext;
    GeoMap.host = host;
    host.textContent = '';
    host.classList.add('md-map');
    if (!GeoMap.online()) {
      GeoMap.message(host, 'オフラインのため、地図は表示できません',
        '地図はインターネットに繋がっているときだけ使えます (背景の地図を国土地理院から読むため)。「整形」(木の形) と「文字」はオフラインでも使えます。');
      return [];
    }
    let c: Conv;
    try { c = GeoMap.convert(text, ext, { zone: GeoMap.zone, swap: GeoMap.swap }); } catch (e) {
      GeoMap.message(host, '地図にできません', failReason(e) + '「文字」で中身を確かめてください。');
      return [];
    }
    let feats: Feat[];
    try { feats = GeoMap.clean(c); } catch (e) {   // 【追加 0.652】前処理の例外も「地図にできません」で知らせる (X05)
      GeoMap.message(host, '地図にできません', failReason(e) + '「文字」で中身を確かめてください。');
      return [];
    }
    GeoMap.count = feats.length;
    // 【追加 0.1116】地図に貼る画像 (KML の GroundOverlay)。KMZ の中の画像だけ読む
    const ovs = (c.overlays || []).filter(o => {
      if (GeoMap.res && kmzEntryOfAny(o.href)) return true;
      return false;
    });
    const skipped = (c.overlays || []).length - ovs.length;
    if (skipped) c.notes.push('KMZ の外の画像を使う地図の画像 (GroundOverlay) ' + skipped.toLocaleString('ja-JP') + ' 枚は貼っていません (インターネットや PC の別の場所からは読みません)');
    if (ovs.some(o => o.quad)) c.notes.push('4 隅で指定した地図の画像 (gx:LatLonQuad) は、2 つの三角形に分けて貼っています');
    if (!feats.length && !ovs.length) {
      if (c.plane) {   // 【追加 0.575】系を選べば描けるかもしれないので、選ぶ欄は残す
        const b0 = document.createElement('div');
        b0.className = 'gm-bar';
        b0.append(...GeoMap.planeTools(c));
        host.appendChild(b0);
      }
      const ask = !!(c.plane?.need && !GeoMap.zone);
      GeoMap.message(host, ask ? '平面直角座標系を選んでください' : '地図に描けるものがありません',
        ask ? '座標系の名前から系 (第 I〜XIX 系) を決められませんでした。上の欄で選ぶと地図に描きます。' :
          (c.notes.length ? c.notes.join('。') : '経緯度の点・線・面が見つかりませんでした。'));
      return [];
    }
    ensureLeafletCss();
    const bar = document.createElement('div');
    bar.className = 'gm-bar';
    const baseBtns = baseButtons(k => GeoMap.setBase(k));   // 【変更 0.1675】
    const info = document.createElement('span');
    info.className = 'gm-info';
    info.textContent = feats.length.toLocaleString('ja-JP') + ' 件の地物' + (ovs.length ? '・画像 ' + ovs.length.toLocaleString('ja-JP') + ' 枚' : '');
    bar.append(htmlButton('全体', '全体が入るように合わせる (0)', () => GeoMap.fit()), ...baseBtns, ...(c.plane ? GeoMap.planeTools(c) : []), info);
    const el = document.createElement('div');
    el.className = 'gm-map';
    host.append(bar, el);
    // 出典 (国土地理院) は左下に出す (右下は文字の表示の帯と重なるため)
    const map = L.map(el, { keyboard: false, zoomControl: true, attributionControl: false, preferCanvas: feats.length > 2000 });
    leafletCredit(map);   // 【変更 0.1675】
    GeoMap.map = map;
    GeoMap.setBase(GeoMap.base);
    // 面・線・点の順に重ねる (点が面の下に隠れて押せなくなるため)
    const rank = (f: Feat) => { const t = f.geometry ? f.geometry.type : ''; return t === 'Point' ? 2 : (t === 'LineString' ? 1 : 0); };
    feats.sort((a, b) => rank(a) - rank(b));
    // 【修正 0.506】Leaflet が断る図形 (知らない種類・Multi… の座標の誤り) でも、作りかけの地図を残さず理由を出す
    let layer: L.GeoJSON;
    try { layer = L.geoJSON(feats, {   // 【変更 0.1564】as any を外した
      // 【変更 0.691】KML の描き方があれば使う (塗りなし・輪郭なし・色)
      style: (f?: unknown) => {
        const st: FeatStyle = (f && (f as { style?: FeatStyle }).style) || {};
        // 【修正 0.1116】線 (LineString・MultiLineString) は塗らない。0.1115 までは Leaflet の線に塗りを渡し、折れ線の内側を面のように塗っていた
        const g: Geom | null = f ? (f as Feat).geometry : null;
        const lineOnly = !!g && (g.type === 'LineString' || (g.type as string) === 'MultiLineString');
        return { color: st.color || '#e8590c', weight: st.weight || 3, opacity: st.opacity ?? 0.9, fillColor: st.fillColor || st.color || '#e8590c',
          fill: st.fill !== false && !lineOnly, stroke: st.stroke !== false, fillOpacity: st.fill === false ? 0 : st.fillOpacity ?? 0.25 };
      },
      pointToLayer: (_f, ll) => L.circleMarker(ll, { radius: 7, color: '#7a2900', weight: 2, fillColor: '#ff7a1a', fillOpacity: 0.95 }),
      onEachFeature: (f, ly) => {
        const pr = (f && f.properties) || {};   // 【変更 0.1564】as any を外した
        const keys = Object.keys(pr);
        if (!keys.length) return;
        ly.bindPopup(() => GeoMap.popup(pr), { maxWidth: 360, maxHeight: 320 });
      }
    }).addTo(map); } catch (e) {
      try { map.remove(); } catch {}
      GeoMap.map = null;
      GeoMap.count = 0;
      host.textContent = '';
      GeoMap.message(host, '地図にできません', failReason(e) + '「文字」で中身を確かめてください。');
      return [];
    }
    GeoMap.bounds = layer.getBounds();
    for (const o of ovs) for (const p of o.corners) GeoMap.bounds.extend([p[1], p[0]]);
    GeoMap.fit();
    if (ovs.length) void GeoMap.addOverlays(map, ovs, info);
    GeoMap.ro = new ResizeObserver(() => { if (GeoMap.map) GeoMap.map.invalidateSize(); });
    GeoMap.ro.observe(el);
    return c.notes;
  },
  // 【追加 0.1116】地図の画像を貼る。北が上の箱 (回転なし) は画像をそのまま、回した箱と 4 隅の指定は、メルカトルの平面で 2 つの三角形を
  // それぞれの写し (アフィン) で描き直した画像を貼る (Leaflet の画像の層は北が上の箱しか貼れないため)
  async addOverlays(map: L.Map, ovs: GroundOverlay[], info: HTMLElement) {
    const res = GeoMap.res;
    let bad = 0;
    for (const o of ovs) {
      if (GeoMap.map !== map || !res) return;
      try {
        const blob = await res(o.href);
        if (GeoMap.map !== map) return;
        if (!blob) { bad++; continue; }
        const img = await createImageBitmap(blob);
        if (GeoMap.map !== map) { img.close(); return; }
        const w = await overlayImage(o, img, blob);
        img.close();
        if (GeoMap.map !== map) { URL.revokeObjectURL(w.url); return; }
        GeoMap.urls.push(w.url);
        const ly = L.imageOverlay(w.url, w.bounds, { opacity: o.opacity, interactive: false, alt: o.name || '地図の画像' }).addTo(map);
        ly.bringToBack();
      } catch (e) {
        bad++;
        console.warn('GroundOverlay:', o.href, e);
      }
    }
    if (bad && GeoMap.map === map) info.textContent += ' (読めない画像 ' + bad.toLocaleString('ja-JP') + ' 枚)';
  },
  // 【追加 0.575】平面直角の系を選ぶ欄と X↔Y (0.521 の点群の地図と同じ作り)
  planeTools(c: Conv): HTMLElement[] {
    // 選んだ平面直角座標系で地図を描き直す
    const redo = () => { const h = GeoMap.host; if (h && GeoMap.planeText !== null) GeoMap.show(h, GeoMap.planeText, GeoMap.planeExt); };
    const sel = document.createElement('select');
    sel.title = '平面直角座標系 (第 I〜XIX 系)';
    const none = document.createElement('option');
    none.value = '';
    none.textContent = c.plane?.auto ? '第 ' + c.plane.auto + ' 系 (座標系の名前から)' : '系を選ぶ';
    sel.appendChild(none);
    for (let z = 1; z <= 19; z++) { const o = document.createElement('option'); o.value = String(z); o.textContent = '第 ' + z + ' 系'; sel.appendChild(o); }
    sel.value = GeoMap.zone ? String(GeoMap.zone) : '';
    sel.addEventListener('change', () => { GeoMap.zone = sel.value ? Number(sel.value) : null; redo(); });
    const lb = document.createElement('label');
    lb.title = '座標の並びを入れ替える (X と Y、北と東)';
    const ck = document.createElement('input');
    ck.type = 'checkbox';
    ck.checked = GeoMap.swap;
    ck.addEventListener('change', () => { GeoMap.swap = ck.checked; redo(); });
    lb.append(ck, ' X↔Y');
    return [sel, lb];
  },
  // 地図の下絵 (地理院の標準・写真など) を替える。読めないタイルが多ければ知らせる
  setBase(k: keyof typeof TILES) {
    const map = GeoMap.map;
    if (!map) return;
    GeoMap.base = k;
    map.eachLayer(l => { if (l instanceof L.TileLayer) map.removeLayer(l); });
    let ok = 0, ng = 0, warned = false;
    const t = L.tileLayer(TILES[k].url, { maxZoom: 18, maxNativeZoom: TILES[k].max, attribution: ATTR, crossOrigin: false });
    t.on('tileload', () => { ok++; });
    t.on('tileerror', () => {
      ng++;
      if (!ok && ng >= 4 && !warned && GeoMap.host) {
        warned = true;
        const m = GeoMap.message(GeoMap.host, '地図の画像を読めません', 'インターネットに繋がっていないか、国土地理院のサーバに届きません。地物は描いていますが、背景の地図は出ません。');
        m.classList.add('gm-msg-over');
      }
    });
    t.addTo(map);
    t.bringToBack();
    if (GeoMap.host) GeoMap.host.querySelectorAll('.gm-bar [data-base]').forEach(b => b.setAttribute('aria-pressed', String((b as HTMLElement).dataset.base === k)));
  },
  popup(pr: Record<string, unknown>) {
    const { t, add } = popTable();
    for (const k of Object.keys(pr).slice(0, 60)) { const v = pr[k]; add(k, v !== null && typeof v === 'object' ? JSON.stringify(v) : String(v)); }
    return t;
  },
  fit() {
    const map = GeoMap.map, b = GeoMap.bounds;
    if (!map || !b || !b.isValid()) return;
    map.fitBounds(b, { padding: [24, 24], maxZoom: 17 });
  },
  zoomBy(f: number) { if (GeoMap.map) { if (f > 1) GeoMap.map.zoomIn(); else GeoMap.map.zoomOut(); } },
  dispose() {
    GeoMap.tearDown();
    GeoMap.res = null;
    GeoMap.planeText = null;
    GeoMap.zone = null;
    GeoMap.swap = false;
  },
  tearDown() {
    if (GeoMap.ro) { GeoMap.ro.disconnect(); GeoMap.ro = null; }
    if (GeoMap.map) { try { GeoMap.map.remove(); } catch {} GeoMap.map = null; }
    for (const u of GeoMap.urls.splice(0)) URL.revokeObjectURL(u);   // 【追加 0.1116】
    if (GeoMap.host) GeoMap.host.classList.remove('md-map');
    GeoMap.host = null;
    GeoMap.bounds = null;
    GeoMap.count = 0;
  }
};
