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
import { FormatError, failReason } from '../../../common/errors';   // 【追加 0.846】
import * as L from 'leaflet';
import leafletCss from 'leaflet/dist/leaflet.css?inline';
import { checkZone } from './plane-coords';
import { noticeBox } from '../../base/prelude';   // 【追加 0.1635】
import { OVERLAY_CANVAS_PX } from '../../../common/limits';   // 【追加 0.1116】
import { htmlButton, htmlEl } from '../../../common/text/html';   // 【追加 0.1733】htmlEl は 0.1931
import { f64Bytes, type KernelsExports, takeF64, takeResult, utf16Bytes, withKernels } from '../../../common/wasm/kernels';   // 【追加 0.10990】

type Pos = [number, number];   // [経度, 緯度]
type Geom =   // GeoJSON の図形
  | { type: 'Point'; coordinates: Pos }
  | { type: 'LineString'; coordinates: Pos[] }
  | { type: 'Polygon'; coordinates: Pos[][] }
  | { type: 'GeometryCollection'; geometries: Geom[] };
// 【変更 0.691】style: KML の描き方 (塗り・輪郭・色)。無ければ決まった色で描く
interface FeatStyle { fill?: boolean; stroke?: boolean; color?: string; fillColor?: string; opacity?: number; fillOpacity?: number; weight?: number }
interface Feat { type: 'Feature'; properties: Record<string, unknown>; geometry: Geom | null; style?: FeatStyle }   // GeoJSON の地物 1 つ
// plane: 平面直角座標があったとき。auto は座標系の名前から決めた系 (1 つに決まらなければ null)、need は系を選ばないと描けない図形があること
interface Conv { features: Feat[]; notes: string[]; plane?: { auto: number | null; need: boolean; outside: number }; overlays?: GroundOverlay[] }
/* 【追加 0.1116】KML の GroundOverlay (地図に貼る画像)。corners は 左下・右下・右上・左上 の [経度, 緯度] */
export interface GroundOverlay { href: string; corners: Pos[]; opacity: number; name: string; quad: boolean; order: number }
/* 【追加 0.1116】KMZ の中の画像を取り出す (href は KML に書かれたまま)。読めなければ null */
export type OverlayRes = (href: string) => Promise<Blob | null>;
export interface PlaneOpts { zone?: number | null; swap?: boolean }   // 平面直角座標として読むときの指定 (系の番号・X と Y を入れ替えるか)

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
// 【追加 0.575】座標系の名前 (srsName) が平面直角か。系が読めれば番号、読めなければ zone は null。経緯度なら null を返す
//   EPSG:6669〜6687・2443〜2461、fguid:jgd2011.pr.7、JGD2011 / Japan Plane Rectangular CS VII、JGD2000 / 9 (X, Y)、平面直角座標系第 9 系 など
// 【変更 0.10990】見分けは計算の部品 (rust/kernels の geo_map.rs の plane_of_srs) に移した。0.10989 までの TS は tests/unit/ref/geo-10990/geo-map.ts
export function planeOfSrs(srs: string): { zone: number | null; tokyo: boolean } | null {
  const [plane, zone, tokyo] = srsKind(srs);
  return plane ? { zone: Number.isNaN(zone) ? null : zone, tokyo: tokyo === 1 } : null;
}
/* 【追加 0.10990】座標系の名前の見分け (部品の geo_srs_kind): [平面直角か, 系 (NaN は不明), 旧日本測地系か, 知っている経緯度か] */
function srsKind(srs: string): Float64Array {
  return withKernels((k, put) => {
    const p = put(utf16Bytes(srs));
    k.geo_srs_kind(p.ptr, srs.length);
    return takeF64(k);
  });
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
function someCoord(g: unknown, f: (a: GeoPt) => boolean, depth = 0): boolean {   // 図形の座標のうち、f が真になるものが 1 つでもあるか
  if (!g || typeof g !== 'object' || depth > GC_DEPTH) return false;
  const o = g as { type?: unknown; coordinates?: unknown; geometries?: unknown };
  if (o.type === 'GeometryCollection') return Array.isArray(o.geometries) && o.geometries.some(x => someCoord(x, f, depth + 1));
  const walk = (x: unknown, d: number): boolean => isPt(x) ? f(x) : Array.isArray(x) && d < 4 && x.some(y => walk(y, d + 1));   // 座標の入れ子をたどり、f が真になる点があるか
  return walk(o.coordinates, 0);
}
function mapCoords(g: Geom | null, f: (a: GeoPt) => GeoPt | null, depth = 0): Geom | null {   // 図形の座標を 1 つずつ f に通した写しを返す (f が null を返した座標は落とす)
  if (!g || typeof g !== 'object' || depth > GC_DEPTH) return g;
  const o = g as unknown as { type?: unknown; coordinates?: unknown; geometries?: unknown };
  if (o.type === 'GeometryCollection') return Array.isArray(o.geometries) ? { ...(g as object), geometries: o.geometries.map(x => mapCoords(x as Geom, f, depth + 1)) } as unknown as Geom : g;
  const walk = (x: unknown, d: number): unknown => {   // 座標の入れ子をたどり、点を f で変えた写しを作る
    if (isPt(x)) return f(x);
    if (!Array.isArray(x) || d >= 4) return x;
    return x.map(y => walk(y, d + 1)).filter(y => y !== null);
  };
  const c = walk(o.coordinates, 0);
  return c === null ? null : { ...(g as object), coordinates: c } as unknown as Geom;   // 点 1 つが外なら図形ごと落とす (外の数は呼び手が数えた)
}

// 【追加 0.1116】LatLonBox の 4 隅 (左下・右下・右上・左上、[経度, 緯度])。rotation は箱の中心まわりの反時計回りの角度 (度)。
// 回すときは東西の度を cos(緯度) で縮めた平らな面で回す (箱の形が地図の上で崩れないように)
// 【変更 0.10990】計算は部品 (geo_map.rs の overlay_corners、三角関数は JS の Math)
export function overlayCorners(n: number, s: number, e: number, w: number, rot: number): Pos[] {
  const c = withKernels(k => { k.geo_overlay_corners(n, s, e, w, rot); return takeF64(k); });
  return [0, 2, 4, 6].map(i => [c[i], c[i + 1]] as Pos);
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

// href が KMZ の中を指せる名前か (外の場所・絶対の道は偽。中に項目があるかまでは見ない)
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
export function leafletCredit(map: L.Map) {   // 地図の左下に Leaflet の名前とリンクを出す
  L.control.attribution({ position: 'bottomleft', prefix: '<a href="https://leafletjs.com" target="_blank" rel="noopener noreferrer">Leaflet</a>' }).addTo(map);
}
export function ensureLeafletCss() {   // Leaflet の CSS をページに 1 度だけ入れる
  if (!document.getElementById('qd-leaflet-css')) {
    const st = document.createElement('style');
    st.id = 'qd-leaflet-css';
    st.textContent = '@layer qd-vendor {\n' + leafletCss + '\n}';   // 【変更 0.1243】本体の CSS の層 (qd-base など) より弱い層に入れる (docs/css.md)
    document.head.appendChild(st);
  }
}

/* 【追加 0.1931】地図の吹き出しの表 (見出し・値の 2 列、文字は textContent で入れる)。add で行を足す。0.1911 までは地図 (GeoMap.popup) と
 *  重ね地図 (GeoOverlay の地番・DM・CAD・グリッド・Shapefile の 5 か所) が、同じ表と行の作り方をそれぞれ書いていた (36 回目のレビュー RF2) */
export function popTable(rows: Iterable<readonly [string, string]> = []) {
  const t = htmlEl('table', 'gm-pop');
  // 吹き出しの表に 1 行 (名前・値) 足す
  const add = (a: string, b: string) => { const tr = htmlEl('tr'); tr.append(htmlEl('th', null, a), htmlEl('td', null, b)); t.appendChild(tr); };
  for (const [a, b] of rows) add(a, b);
  return { t, add };
}
/* 【追加 0.10990】部品で KML・GML・TopoJSON を読み、JSON の結果を Conv にする。座標の NaN は JSON で null と書かれるので、印があれば座標の所だけ NaN に戻す */
function geoConv(text: string, run: (k: KernelsExports, p: number) => void): Conv {
  const [c, nan] = withKernels((k, put) => {
    const p = put(utf16Bytes(text));
    run(k, p.ptr);
    return [JSON.parse(new TextDecoder().decode(takeResult(k))) as Conv & { err?: string }, takeF64(k)[0] === 1] as const;
  });
  if (c.err === 'JSON') JSON.parse(text);   // 部品が JSON として読めなかった: JSON.parse と同じ例外を出す
  if (c.err) throw new FormatError(c.err);
  if (nan) {
    const fix = (x: unknown): void => { if (Array.isArray(x)) x.forEach((y, i) => { if (y === null) x[i] = NaN; else fix(y); }); };   // JSON で null になった数を NaN に戻す
    const geom = (g: { coordinates?: unknown; geometries?: unknown } | null): void => {
      if (!g) return;
      fix(g.coordinates);
      if (Array.isArray(g.geometries)) g.geometries.forEach(geom);
    };
    for (const f of c.features) geom(f.geometry as never);
    for (const o of c.overlays || []) fix(o.corners);
  }
  return c;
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
    if (v && v.type === 'Topology') return GeoMap.fromTopoJson(text);   // 【追加 0.1116】【変更 0.10990】文字のまま部品へ
    const notes: string[] = [];
    const crs = geoJsonCrsName(v && v.crs);   // 【変更 0.2061】name のほか EPSG (code)・OGC (urn) の書き方も (GDAL の GeoJSON の読み取りと同じ)
    const plane0 = crs ? planeOfSrs(crs) : null;
    if (crs && !plane0 && srsKind(crs)[3] !== 1) notes.push('座標系 ' + crs + ' は経緯度でないかもしれません');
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
    // 座標を集めて 1 度に直し (【変更 0.11972】rust/kernels の view_calc.rs の geo_ll_many)、同じ順にたどって入れ替える
    // GeoJSON は 東 (Y)・北 (X) の順。X↔Y を選んだら 北・東 の順とみる
    checkZone(zone);
    const xy: number[] = [];
    for (const f of feats) someCoord(f.geometry, a => { xy.push(a[0], a[1]); return false; });
    const { outside, ll } = withKernels((k, put) => {
      const p = put(f64Bytes(xy)), n = k.geo_ll_many(zone, opts.swap ? 1 : 0, p.ptr, xy.length / 2) >>> 0;
      return { outside: n, ll: new Float64Array(k.memory.buffer, p.ptr, xy.length).slice() };
    });
    let at = 0;
    const toLL = (a: number[]): number[] | null => {   // 日本の外の点 (NaN) は落とす
      const lon = ll[at], lat = ll[at + 1];
      at += 2;
      return Number.isNaN(lon) ? null : a.length > 2 ? [lon, lat, ...a.slice(2)] : [lon, lat];
    };
    const out = feats.map(f => ({ ...f, geometry: mapCoords(f.geometry, toLL) }));
    if (outside) notes.push('日本の外になる座標 ' + outside.toLocaleString('ja-JP') + ' 点は描いていません (系か X↔Y を確かめてください)');
    return { features: out, notes, plane: { auto: plane0?.zone ?? null, need: false, outside } };
  },
  // 【変更 0.10990】TopoJSON・KML・GML の読みは計算の部品 (rust/kernels の geo_map.rs の geo_topo・geo_kml・geo_gml) に移した。XML は部品の xml.rs で読み
  //   (DOMParser を使わない)、結果は GeoJSON の形の JSON。0.10989 までの TS (fromTopoJson・xml・fromKml・fromGml) は tests/unit/ref/geo-10990/geo-map.ts
  // TopoJSON (topojson-specification 1.0): 線は共有の弧 (arcs) の番号の並びで、~i (負) は i 番の弧を逆向きに使う。objects のそれぞれを地物の集まりにする
  fromTopoJson(text: string): Conv {
    return geoConv(text, (k, p) => k.geo_topo(p, text.length));
  },
  // KML: Placemark ごとに 1 つ。描き方 (Style・StyleMap)・表示しない指定 (visibility)・地図の画像 (GroundOverlay) も
  fromKml(text: string): Conv {
    return geoConv(text, (k, p) => k.geo_kml(p, text.length));
  },
  // GML: 図形を探し、その持ち主の要素を地物とする。座標の順は座標系の名前と値で決め、平面直角座標は系が分かれば緯度経度に直す
  fromGml(text: string, opts: PlaneOpts = {}): Conv {
    return geoConv(text, (k, p) => k.geo_gml(p, text.length, opts.zone || 0, opts.swap ? 1 : 0));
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
  popup(pr: Record<string, unknown>) {   // 図形の属性の吹き出しの表 (60 項目まで)
    const { t, add } = popTable();
    for (const k of Object.keys(pr).slice(0, 60)) { const v = pr[k]; add(k, v !== null && typeof v === 'object' ? JSON.stringify(v) : String(v)); }
    return t;
  },
  fit() {   // 全体が入る大きさに地図を合わせる
    const map = GeoMap.map, b = GeoMap.bounds;
    if (!map || !b || !b.isValid()) return;
    map.fitBounds(b, { padding: [24, 24], maxZoom: 17 });
  },
  zoomBy(f: number) { if (GeoMap.map) { if (f > 1) GeoMap.map.zoomIn(); else GeoMap.map.zoomOut(); } },   // 地図を 1 段拡大・縮小する
  dispose() {   // 地図と読んだ図形を片付ける
    GeoMap.tearDown();
    GeoMap.res = null;
    GeoMap.planeText = null;
    GeoMap.zone = null;
    GeoMap.swap = false;
  },
  tearDown() {   // 地図を片付ける
    if (GeoMap.ro) { GeoMap.ro.disconnect(); GeoMap.ro = null; }
    if (GeoMap.map) { try { GeoMap.map.remove(); } catch {} GeoMap.map = null; }
    for (const u of GeoMap.urls.splice(0)) URL.revokeObjectURL(u);   // 【追加 0.1116】
    if (GeoMap.host) GeoMap.host.classList.remove('md-map');
    GeoMap.host = null;
    GeoMap.bounds = null;
    GeoMap.count = 0;
  }
};
