// 【試験のため 0.11944】0.11943 の src/app/formats/geo/cad-geo.ts を凍結したもの (読み込みの道だけ直した)。計算は rust/kernels の cad_flat.rs に移した
// =================================================================================================
// 【追加 0.1183】DWG・DXF の地理的位置 (GEODATA。読みと値を整える所は rust/kernels の dwg_tbl.rs・dxf_objects.rs・cad_geom.rs) から、図面の座標を緯度経度に直す。
//   ・座標系の定義は CS-MAP の XML (AutoCAD 2010 以降) か WKT (2009)。平面直角座標系 (JGD2000・JGD2011・JGD2024) は
//     EPSG の別名 (Alias の CoordinateSystem)・名前・横メルカトルの数値 (原点・縮尺係数 0.9999・偽の東距と北距 0) から系を決め、
//     plane-coords で正しく直す。旧日本測地系 (Tokyo) は数百 m ずれるので重ねない。経緯度の座標系はその点の接平面で直す。
//   ・ほかの投影 (UTM・ランベルトなど) は式を持たないので、GeoRSS の地点 (図面の点 design の緯度経度) を中心に接平面で近似する
//     (図面の北は座標系の格子の北なので、子午線収差のぶん回る。現場の大きさなら数 m〜十数 m)。
//   ・図面の点 P → 北と東の m: d = (P − design) × hScale、北 = d・north、東 = d・east (east は north を時計回りに 90°)。
// =================================================================================================
import { CadArc, CadCircle, CadEllipse, CadInsert, CadLine, CadPoint, CadPolyline, CadSpline, DocumentPostProcessor } from '../../../../src/cad-engine/index';
import type { CadDocument, CadEntity, CadGeoData } from '../../../../src/cad-engine/index';
import { PlaneCoords } from '../../../../src/app/formats/geo/plane-coords';
import { kernelsF64, kernelsTextExact, utf16Bytes, withKernels } from '../../../../src/common/wasm/kernels';
import type { GeoBox } from '../../../../src/common/delivery/geo';   // 【追加 0.7901】

export type CadGeoCs =
  | { kind: 'plane'; zone: number; label: string }
  | { kind: 'geo'; label: string }
  | { kind: 'no'; label: string; why: string }
  | { kind: 'other'; label: string };

/** 図面の座標 → [緯度, 経度]。重ねられなければ why */
export type CadGeoXf = { ok: true; label: string; approx: boolean; conv: (x: number, y: number) => [number, number] | null } | { ok: false; label: string; why: string };

const RAD = Math.PI / 180;
/** 【追加 0.10716】部品の答え [種類, 系, ラベルの位置, 長さ, 訳の位置, 長さ] を CadGeoCs に */
const CS_KIND = ['plane', 'geo', 'no', 'other'] as const;

// 【変更 0.10716】座標系の見分け (WKT・CS-MAP の XML・名前)・GeoRSS の地点・接平面・図面の点 → 緯度経度の計算は
//   rust/kernels (cs_name.rs の cad_geo_cs・cad_geo_rss・cad_geo_offset・cad_geo_pt) に移した。csXml・zoneFromXmlParams は部品の中だけ。
//   0.10715 までの TypeScript は tests/unit/ref/cad-geo-ts.ts。図面の図形を線にする所 (lines) は図形の物を見るので TypeScript のまま
export const CadGeo = {
  /** 座標系の定義 (XML・WKT・名前) を見分ける */
  cs(def: string): CadGeoCs {
    return withKernels((k, put) => {
      const t = put(utf16Bytes(String(def || '')));
      k.cad_geo_cs(t.ptr, t.len / 2);
      const v = kernelsF64(k), text = kernelsTextExact(k);
      const kind = CS_KIND[v[0]!]!, label = text(v[2]!, v[3]!), why = text(v[4]!, v[5]!), zone = v[1]!;
      k.f64_free();
      k.text_free();
      return kind === 'plane' ? { kind, zone, label } : kind === 'no' ? { kind, label, why } : { kind, label };
    });
  },
  /** GeoRSS の地点 (<georss:point>緯度 経度</georss:point>)。無ければ null */
  rssPoint(rss: string): [number, number] | null {
    return withKernels((k, put) => {
      const t = put(utf16Bytes(String(rss || '')));
      const lat = k.cad_geo_rss(t.ptr, t.len / 2);
      return Number.isNaN(lat) ? null : [lat, k.cad_geo_out1()];
    });
  },
  /** 緯度 lat0・経度 lon0 の点から北へ n m、東へ e m の点 (GRS80 の接平面。現場の大きさ用) */
  offset(lat0: number, lon0: number, n: number, e: number): [number, number] {
    return withKernels(k => { const lat = k.cad_geo_offset(lat0, lon0, n, e); return [lat, k.cad_geo_out1()]; });
  },
  /** 図面の座標を緯度経度に直す式を作る */
  transform(g: CadGeoData): CadGeoXf {
    const cs = CadGeo.cs(g.cs);
    const [nx, ny] = g.north, k = g.hScale, [dx0, dy0] = g.design;
    // mode 1 平面直角 (r0 = 原点の Y 東、r1 = X 北)、2 接平面 (r0 = 緯度、r1 = 経度)
    const conv = (mode: number, zone: number, r0: number, r1: number) => (x: number, y: number): [number, number] | null =>
      withKernels(w => { const lat = w.cad_geo_pt(mode, zone, r0, r1, nx, ny, k, dx0, dy0, x, y); return Number.isNaN(lat) ? null : [lat, w.cad_geo_out1()]; });
    if (cs.kind === 'no') return { ok: false, label: cs.label, why: cs.why };
    if (cs.kind === 'plane') {
      return { ok: true, label: cs.label, approx: false, conv: conv(1, cs.zone, g.ref[0], g.ref[1]) };
    }
    if (cs.kind === 'geo') {
      const [lon0, lat0] = g.ref;
      if (!(Number.isFinite(lat0) && Number.isFinite(lon0) && Math.abs(lat0) <= 90 && Math.abs(lon0) <= 180)) return { ok: false, label: cs.label, why: '基準の点の経緯度が範囲の外です' };
      return { ok: true, label: cs.label, approx: false, conv: conv(2, 0, lat0, lon0) };
    }
    const rp = CadGeo.rssPoint(g.rss);
    if (!rp) return { ok: false, label: cs.label, why: '平面直角座標系・経緯度でない座標系 (' + cs.label + ') で、地点の緯度経度 (GeoRSS) も無いので重ねられません' };
    return { ok: true, label: cs.label + ' (地点の緯度経度から近似)', approx: true, conv: conv(2, 0, rp[0], rp[1]) };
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
