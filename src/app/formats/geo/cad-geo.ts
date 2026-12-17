// =================================================================================================
// 【追加 0.1183】DWG・DXF の地理的位置 (GEODATA。cad-engine/geodata.ts が読む) から、図面の座標を緯度経度に直す。
//   ・座標系の定義は CS-MAP の XML (AutoCAD 2010 以降) か WKT (2009)。平面直角座標系 (JGD2000・JGD2011・JGD2024) は
//     EPSG の別名 (Alias の CoordinateSystem)・名前・横メルカトルの数値 (原点・縮尺係数 0.9999・偽の東距と北距 0) から系を決め、
//     plane-coords で正しく直す。旧日本測地系 (Tokyo) は数百 m ずれるので重ねない。経緯度の座標系はその点の接平面で直す。
//   ・ほかの投影 (UTM・ランベルトなど) は式を持たないので、GeoRSS の地点 (図面の点 design の緯度経度) を中心に接平面で近似する
//     (図面の北は座標系の格子の北なので、子午線収差のぶん回る。現場の大きさなら数 m〜十数 m)。
//   ・図面の点 P → 北と東の m: d = (P − design) × hScale、北 = d・north、東 = d・east (east は north を時計回りに 90°)。
// =================================================================================================
import { CadArc, CadCircle, CadEllipse, CadInsert, CadLine, CadPoint, CadPolyline, CadSpline, DocumentPostProcessor } from '../../../cad-engine/index';
import type { CadDocument, CadEntity, CadGeoData } from '../../../cad-engine/index';
import { GEOGRAPHIC_EPSG, PlaneCoords, zoneOfEpsg } from './plane-coords';
import { Prj } from './shapefile-view';
import type { GeoBox } from '../../../common/delivery-geo';   // 【追加 0.7901】

export type CadGeoCs =
  | { kind: 'plane'; zone: number; label: string }
  | { kind: 'geo'; label: string }
  | { kind: 'no'; label: string; why: string }
  | { kind: 'other'; label: string };

/** 図面の座標 → [緯度, 経度]。重ねられなければ why */
export type CadGeoXf = { ok: true; label: string; approx: boolean; conv: (x: number, y: number) => [number, number] | null } | { ok: false; label: string; why: string };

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
  /** モデル空間の線 (線・折れ線・円・円弧・楕円・スプライン・点) を画層ごとの [緯度, 経度] の列にする。配置 (INSERT) は展開する。
   *  見えない画層 (オフ・凍結) は描かない。文字・ハッチ・寸法の文字は描かない。点の数は max まで */
  lines(doc: CadDocument, conv: (x: number, y: number) => [number, number] | null, max: number) {
    const out = new Map<string, [number, number][][]>();
    let pts = 0, outside = 0, cut = false, skipped = 0;
    const layers = doc.layers();
    const hidden = (e: CadEntity) => { const l = layers[e.properties()?.layerName || '0']; return !!l && l.visible === false; };
    const push = (layer: string, xy: Array<{ x: number; y: number }>) => {
      if (cut) return;
      const ll: [number, number][] = [];
      for (const q of xy) { const p = conv(q.x, q.y); if (p) ll.push(p); else outside++; }
      if (ll.length < 1) return;
      if (pts + ll.length > max) { cut = true; return; }
      pts += ll.length;
      let a = out.get(layer);
      if (!a) out.set(layer, a = []);
      a.push(ll.length === 1 ? [ll[0], ll[0]] : ll);
    };
    const arc = (cx: number, cy: number, r: number, a0: number, a1: number) => {
      if (a1 <= a0) a1 += 360;
      const n = Math.max(8, Math.min(90, Math.ceil((a1 - a0) / 5)));
      const v: { x: number; y: number }[] = [];
      for (let q = 0; q <= n; q++) { const t = (a0 + (a1 - a0) * q / n) * RAD; v.push({ x: cx + r * Math.cos(t), y: cy + r * Math.sin(t) }); }
      return v;
    };
    const one = (e: CadEntity) => {
      if (hidden(e)) return;
      const ly = e.properties()?.layerName || '0';
      if (e instanceof CadLine) push(ly, [e.start(), e.end()]);
      else if (e instanceof CadPolyline) { const vs = e.vertices(); if (vs.length) push(ly, DocumentPostProcessor.bulgePoints(vs, e.closed())); }
      else if (e instanceof CadArc) push(ly, arc(e.center().x, e.center().y, e.radius(), e.startAngle(), e.endAngle()));
      else if (e instanceof CadCircle) push(ly, arc(e.center().x, e.center().y, e.radius(), 0, 360));
      else if (e instanceof CadEllipse) {
        const c = e.center(), m = e.majorAxisEndpoint(), k = e.minorRatio(), v: { x: number; y: number }[] = [];
        let t0 = e.startParam(), t1 = e.endParam();
        if (!Number.isFinite(t0) || !Number.isFinite(t1)) { t0 = 0; t1 = 2 * Math.PI; }
        if (t1 <= t0) t1 += 2 * Math.PI;
        if (t1 - t0 > 2 * Math.PI) t1 = t0 + 2 * Math.PI;   // 【追加 0.4461】1 周まで (壊れた幅で点を何兆も作って止まった。cad-pick と同じ)
        const n = Math.max(8, Math.ceil((t1 - t0) / (Math.PI / 36)));
        for (let q = 0; q <= n; q++) { const t = t0 + (t1 - t0) * q / n, a = Math.cos(t), b = Math.sin(t) * k; v.push({ x: c.x + m.x * a - m.y * b, y: c.y + m.y * a + m.x * b }); }
        push(ly, v);
      } else if (e instanceof CadSpline) { const fp = e.fitPoints && e.fitPoints(); push(ly, fp && fp.length >= 2 ? fp : e.controlPoints()); }
      else if (e instanceof CadPoint) push(ly, [e.pos]);
      else skipped++;
    };
    const expand = DocumentPostProcessor.expandBudget(() => { cut = true; });
    for (const e of doc.entities()) {
      if (cut) break;
      if (e instanceof CadInsert) {
        if (hidden(e)) continue;
        const b = doc.blocks()[e.blockName()];
        if (b) { for (const t of expand(e, b, doc.blocks())) { if (cut) break; one(t); } continue; }
      }
      one(e);
    }
    return { byLayer: out, points: pts, outside, cut, skipped };
  }
};

// =================================================================================================
// 【追加 0.7901】SXF (SFC・P21・SFZ・P2Z) の測地座標系の部分図 (SFC の sfig_org_feature の種別 2・P21 の $$SXF_FG_) を地図に重ねる。
//   ・部分図の中の座標は平面直角座標系の値 (mm)。並びは数学の座標と同じ X が東・Y が北 (公開の実物: 北九州市の道路台帳数値基図の SFC
//     (CC BY) の部分図は X −2,584,462・Y 106,066,869 mm の形で、第 II 系の小倉の辺りになる。作者の手元の A-NOTE の SFC も同じ並び。
//     0.4821 で X・Y の入れ替えをやめたのと同じ根拠)。morivis (CC BY-NC-SA、情報だけ) も SXF の座標をそのまま平面直角座標として地図に置く。
//   ・SXF には系の番号が無い。成果品の管理ファイル (INDEX_C・INDEX_D) の境界座標の枠に入る系が 1 つだけなら、その系にする。
//     決まらなければ地図の上の欄で選んでもらう (SIMA と同じ)。
// =================================================================================================
export const SxfGeo = {
  /** 測地座標系の部分図の中身だけを持つ、CadGeo.lines に渡す図面 (部分図の中の配置は、部分図の座標のままほどく) */
  view(doc: CadDocument): CadDocument | null {
    const names = doc._sxfGeo?.blocks || [];
    const bs = doc.blocks();
    const ents: CadEntity[] = [];
    for (const n of names) { const b = bs[n]; if (b) for (const e of b.entities()) ents.push(e); }
    if (!ents.length) return null;
    return { entities: () => ents, blocks: () => bs, layers: () => doc.layers() } as unknown as CadDocument;
  },
  /** 部分図の座標 (mm、X 東・Y 北) → [緯度, 経度]。系 zone (1〜19) */
  conv(zone: number) {
    return (x: number, y: number): [number, number] | null => {
      const p = PlaneCoords.toLatLon(zone, y / 1000, x / 1000);   // 引数は (X 北, Y 東) の m
      return Number.isFinite(p[0]) && Number.isFinite(p[1]) && Math.abs(p[0]) <= 90 && Math.abs(p[1]) <= 180 ? p : null;
    };
  },
  /** 部分図の中の点の真ん中 (座標の中央値、mm)。点が無ければ null */
  middle(v: CadDocument): [number, number] | null {
    const r = CadGeo.lines(v, (x, y) => [x, y], 4000);
    const xs: number[] = [], ys: number[] = [];
    for (const parts of r.byLayer.values()) for (const p of parts) for (const q of p) { xs.push(q[0]); ys.push(q[1]); }
    if (!xs.length) return null;
    const med = (a: number[]) => { a.sort((p, q) => p - q); return a[a.length >> 1]; };
    return [med(xs), med(ys)];
  },
  /** 境界座標の枠 (緯度経度) に入る系。ちょうど 1 つのときだけ。枠の外へ margin 度 (既定 0.05 度 = 5 km ほど) の余裕 */
  zoneFromBoxes(mid: [number, number], boxes: GeoBox[], margin = 0.05): number | null {
    if (!boxes.length) return null;
    const hit: number[] = [];
    for (let z = 1; z <= 19; z++) {
      const p = SxfGeo.conv(z)(mid[0], mid[1]);
      if (p && boxes.some(b => p[1] >= b.west - margin && p[1] <= b.east + margin && p[0] >= b.south - margin && p[0] <= b.north + margin)) hit.push(z);
    }
    return hit.length === 1 ? hit[0] : null;
  },
};
