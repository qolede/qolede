// 【追加 0.10716】0.10715 までの CadGeo の座標系の見分け・GeoRSS・接平面・transform (src/app/formats/geo/cad-geo.ts) を凍結した
// (rust/kernels/src/geo/cs_name.rs の cad_geo_cs・cad_geo_rss・cad_geo_offset・cad_geo_pt に移した前の版)。import の位置だけ直した。直さない。
import { GEOGRAPHIC_EPSG, PlaneCoords, zoneOfEpsg } from '../../../src/app/formats/geo/plane-coords';
import { Prj } from '../../../src/app/formats/geo/shapefile-view';
import type { CadGeoCs, CadGeoXf } from '../../../src/app/formats/geo/cad-geo';
import type { CadGeoData } from '../../../src/cad-engine/index';

const TOKYO_WHY = '旧日本測地系 (Tokyo Datum) は数百 m ずれるので重ねません';
const RAD = Math.PI / 180;
// ZEN は平面直角座標系の名前。tag は XML の字から、要素 name の中の字を 1 つ取り出す (無ければ '')
const ZEN = (z: number) => '平面直角座標系 第 ' + z + ' 系';
const tag = (xml: string, name: string) => { const m = new RegExp('<' + name + '(?:\\s[^>]*)?>([^<]*)</' + name + '>', 'i').exec(xml); return m ? m[1].trim() : ''; };

export const CadGeo = {
  /** 座標系の定義 (XML・WKT・名前) を見分ける */
  cs(def: string): CadGeoCs {
    const t = String(def || '').replace(/^﻿/, '').trim();
    if (!t) return { kind: 'other', label: '座標系の定義なし' };
    if (/^(PROJCS|PROJCRS|GEOGCS|GEOGCRS|GEODCRS|COMPD_CS|COMPOUNDCRS)\s*\[/i.test(t)) {
      const d = Prj.describe(t);
      if (d.label.includes('(旧)')) return { kind: 'no', label: d.label, why: TOKYO_WHY };
      if (d.zone) return { kind: 'plane', zone: d.zone, label: d.label };
      if (d.geographic) return { kind: 'geo', label: d.label };
      return { kind: 'other', label: d.label };
    }
    if (t[0] === '<') return CadGeo.csXml(t);
    const inf = PlaneCoords.info({ name: t });
    if (inf.zone) return inf.datum === 'tokyo' ? { kind: 'no', label: '旧日本測地系 ' + ZEN(inf.zone) + ' (' + t + ')', why: TOKYO_WHY } : { kind: 'plane', zone: inf.zone, label: ZEN(inf.zone) + ' (' + t + ')' };
    return { kind: 'other', label: t };
  },
  /** CS-MAP (MapGuide) の XML。最初の ProjectedCoordinateSystem か GeographicCoordinateSystem を見る */
  csXml(xml: string): CadGeoCs {
    const pm = /<(Projected|Geographic)CoordinateSystem\b[^>]*?(?:\bid="([^"]*)")?[^>]*>([\s\S]*?)<\/\1CoordinateSystem>/i.exec(xml);
    const geographic = !!pm && pm[1].toLowerCase() === 'geographic';
    const body = pm ? pm[3] : xml;
    const id = (pm && pm[2]) || tag(body, 'Name');
    const name = tag(body, 'Name') || id, desc = tag(body, 'Description'), datumId = tag(body, 'DatumId');
    const label0 = name || desc || '名前の分からない座標系';
    // EPSG の別名 (座標系のもの)
    let epsg = 0;
    for (const m of xml.matchAll(/<Alias\s+id="(\d+)"\s+type="CoordinateSystem"\s*>([\s\S]*?)<\/Alias>/gi)) if (/EPSG/i.test(m[2])) { epsg = Number(m[1]); break; }
    const tokyo = /tokyo/i.test(datumId) || (/tokyo/i.test(name) && !/jgd/i.test(name));
    const label = label0 + (epsg ? '、EPSG:' + epsg : '');
    if (geographic || (epsg && GEOGRAPHIC_EPSG.includes(epsg))) return tokyo || epsg === 4301 ? { kind: 'no', label: '経緯度 (' + label + ')', why: TOKYO_WHY } : { kind: 'geo', label: '経緯度 (' + label + ')' };
    let zone = 0;
    const ez = epsg ? zoneOfEpsg(epsg) : null;
    if (ez) zone = ez.zone;
    if (!zone) { const inf = PlaneCoords.info({ name, desc }); if (inf.zone) zone = inf.zone; }
    if (!zone) { const m = /japan[-_ ]?(?:zone[-_ ]?)?(\d{1,2}|[IVX]+)\b/i.exec(name + ' ' + id); if (m) zone = /^\d+$/.test(m[1]) ? Number(m[1]) : ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII', 'XIII', 'XIV', 'XV', 'XVI', 'XVII', 'XVIII', 'XIX'].indexOf(m[1].toUpperCase()) + 1; }
    let fromParams = false;
    if (!zone) { zone = CadGeo.zoneFromXmlParams(body); fromParams = zone > 0; }
    if (zone < 1 || zone > 19) zone = 0;
    if (zone) {
      const zl = ZEN(zone) + ' (' + label + (fromParams ? '、投影の数値から' : '') + ')';
      return tokyo || (ez?.tokyo) ? { kind: 'no', label: '旧日本測地系 ' + zl, why: TOKYO_WHY } : { kind: 'plane', zone, label: zl };
    }
    return { kind: 'other', label };
  },
  /** XML の投影の数値 (横メルカトル・縮尺係数 0.9999・偽の東距と北距 0・原点の緯度経度) が平面直角座標系のどの系の原点か。無ければ 0 */
  zoneFromXmlParams(body: string): number {
    if (!/Transverse\s*Mercator/i.test(tag(body, 'OperationMethodId'))) return 0;
    const ps = new Map<string, number>();
    for (const m of body.matchAll(/<ParameterValue>\s*<OperationParameterId>([^<]+)<\/OperationParameterId>\s*<Value[^>]*>([^<]+)<\/Value>/gi)) ps.set(m[1].toLowerCase().replace(/\s+/g, ''), Number(m[2]));
    // パラメーターの名前の候補を順に引く (どれも無ければ NaN)
    const get = (...ns: string[]) => { for (const n of ns) if (ps.has(n)) return ps.get(n) as number; return NaN; };
    const lat = get('latitudeofnaturalorigin', 'latitudeoforigin'), lon = get('longitudeofnaturalorigin', 'centralmeridian', 'longitudeoforigin');
    const k = get('scalefactoratnaturalorigin', 'scalefactor'), fe = get('falseeasting'), fn = get('falsenorthing');
    if (!(Math.abs(k - 0.9999) < 1e-9) || (Number.isFinite(fe) && fe !== 0) || (Number.isFinite(fn) && fn !== 0)) return 0;
    return PlaneCoords.ORIGIN.findIndex(o => Math.abs(o[0] - lat) < 1e-6 && Math.abs(o[1] - lon) < 1e-6) + 1;
  },
  /** GeoRSS の地点 (<georss:point>緯度 経度</georss:point>)。無ければ null */
  rssPoint(rss: string): [number, number] | null {
    const m = /<georss:point>\s*(-?[\d.]+(?:e[-+]?\d+)?)[\s,]+(-?[\d.]+(?:e[-+]?\d+)?)\s*<\/georss:point>/i.exec(rss || '');
    if (!m) return null;
    const lat = Number(m[1]), lon = Number(m[2]);
    return Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? [lat, lon] : null;
  },
  /** 緯度 lat0・経度 lon0 の点から北へ n m、東へ e m の点 (GRS80 の接平面。現場の大きさ用) */
  offset(lat0: number, lon0: number, n: number, e: number): [number, number] {
    const a = 6378137, e2 = 0.00669438002290, s = Math.sin(lat0 * RAD), w = Math.sqrt(1 - e2 * s * s);
    const M = a * (1 - e2) / (w * w * w), N = a / w;
    return [lat0 + n / M / RAD, lon0 + e / (N * Math.cos(lat0 * RAD)) / RAD];
  },
  /** 図面の座標を緯度経度に直す式を作る */
  transform(g: CadGeoData): CadGeoXf {
    const cs = CadGeo.cs(g.cs);
    const [nx, ny] = g.north, k = g.hScale, [dx0, dy0] = g.design;
    const ne = (x: number, y: number): [number, number] => { const dx = (x - dx0) * k, dy = (y - dy0) * k; return [dx * nx + dy * ny, dx * ny - dy * nx]; };   // [北, 東] (m)
    const ok = (p: [number, number]) => Number.isFinite(p[0]) && Number.isFinite(p[1]) && Math.abs(p[0]) <= 90 && Math.abs(p[1]) <= 180;
    if (cs.kind === 'no') return { ok: false, label: cs.label, why: cs.why };
    if (cs.kind === 'plane') {
      const zone = cs.zone, [ex, ny0] = g.ref;
      return { ok: true, label: cs.label, approx: false, conv: (x, y) => { const [n, e] = ne(x, y); const p = PlaneCoords.toLatLon(zone, ny0 + n, ex + e); return ok(p) ? p : null; } };
    }
    if (cs.kind === 'geo') {
      const [lon0, lat0] = g.ref;
      if (!ok([lat0, lon0])) return { ok: false, label: cs.label, why: '基準の点の経緯度が範囲の外です' };
      return { ok: true, label: cs.label, approx: false, conv: (x, y) => { const [n, e] = ne(x, y); const p = CadGeo.offset(lat0, lon0, n, e); return ok(p) ? p : null; } };
    }
    const rp = CadGeo.rssPoint(g.rss);
    if (!rp) return { ok: false, label: cs.label, why: '平面直角座標系・経緯度でない座標系 (' + cs.label + ') で、地点の緯度経度 (GeoRSS) も無いので重ねられません' };
    return { ok: true, label: cs.label + ' (地点の緯度経度から近似)', approx: true, conv: (x, y) => { const [n, e] = ne(x, y); const p = CadGeo.offset(rp[0], rp[1], n, e); return ok(p) ? p : null; } };
  },
};
