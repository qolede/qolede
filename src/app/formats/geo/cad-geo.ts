// =================================================================================================
// 【追加 0.1183】DWG・DXF の地理的位置 (GEODATA。読みと値を整える所は rust/kernels の dwg/tbl.rs・dxf/objects.rs・common/geom.rs) から、図面の座標を緯度経度に直す。
//   ・座標系の定義は CS-MAP の XML (AutoCAD 2010 以降) か WKT (2009)。平面直角座標系 (JGD2000・JGD2011・JGD2024) は
//     EPSG の別名 (Alias の CoordinateSystem)・名前・横メルカトルの数値 (原点・縮尺係数 0.9999・偽の東距と北距 0) から系を決め、
//     plane-coords で正しく直す。旧日本測地系 (Tokyo) は数百 m ずれるので重ねない。経緯度の座標系はその点の接平面で直す。
//   ・ほかの投影 (UTM・ランベルトなど) は式を持たないので、GeoRSS の地点 (図面の点 design の緯度経度) を中心に接平面で近似する
//     (図面の北は座標系の格子の北なので、子午線収差のぶん回る。現場の大きさなら数 m〜十数 m)。
//   ・図面の点 P → 北と東の m: d = (P − design) × hScale、北 = d・north、東 = d・east (east は north を時計回りに 90°)。
// =================================================================================================
import { ownEntry } from '../../../cad-engine/common/model';
import { CadArc, CadCircle, CadEllipse, CadInsert, CadLine, CadPoint, CadPolyline, CadSpline, DocumentPostProcessor } from '../../../cad-engine/index';
import type { CadDocument, CadEntity, CadGeoData } from '../../../cad-engine/index';
import { PlaneCoords } from './plane-coords';
import { FlatBuf } from '../../../cad-engine/common/flat';   // 【追加 0.11944】
import { f64Bytes, kernelsF64, kernelsTextExact, takeF64, utf16Bytes, withKernels } from '../../../common/wasm/kernels';
import type { GeoBox } from '../../../common/delivery/geo';   // 【追加 0.7901】

export type CadGeoCs =   // 図面の座標系の見分けの結果
  | { kind: 'plane'; zone: number; label: string }
  | { kind: 'geo'; label: string }
  | { kind: 'no'; label: string; why: string }
  | { kind: 'other'; label: string };

/* 図面の座標 → [緯度, 経度] の関数。【追加 0.11944】p は部品 (common/flat.rs の cad_geo_lines_begin) に渡す直し方 [やり方, 系, r0, r1, 北 x, y, 縮尺, 基準 x, y, 0] */
export type GeoConv = ((x: number, y: number) => [number, number] | null) & { p: number[] };
const geoConv = (f: (x: number, y: number) => [number, number] | null, p: number[]): GeoConv => Object.assign(f, { p });   // 直し方の関数に、部品へ渡す数 (p) を付ける
/* 直さずそのまま (x, y) を返す */
export const GEO_AS_IS = geoConv((x, y) => [x, y], [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
/* 図面の座標 → [緯度, 経度]。重ねられなければ why */
export type CadGeoXf = { ok: true; label: string; approx: boolean; conv: GeoConv } | { ok: false; label: string; why: string };

/* 【追加 0.10716】部品の答えの種類の番号 → CadGeoCs の kind。答えは [種類, 系, ラベルの位置, 長さ, 訳の位置, 長さ] */
const CS_KIND = ['plane', 'geo', 'no', 'other'] as const;

// 【変更 0.10716】座標系の見分け (WKT・CS-MAP の XML・名前)・GeoRSS の地点・接平面・図面の点 → 緯度経度の計算は
//   rust/kernels (cs_name.rs の cad_geo_cs・cad_geo_rss・cad_geo_offset・cad_geo_pt) に移した。csXml・zoneFromXmlParams は部品の中だけ。
//   0.10715 までの TypeScript は tests/unit/ref/cad-geo-ts.ts
export const CadGeo = {
  /* 座標系の定義 (XML・WKT・名前) を見分ける */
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
  /* GeoRSS の地点 (<georss:point>緯度 経度</georss:point>)。無ければ null */
  rssPoint(rss: string): [number, number] | null {
    return withKernels((k, put) => {
      const t = put(utf16Bytes(String(rss || '')));
      const lat = k.cad_geo_rss(t.ptr, t.len / 2);
      return Number.isNaN(lat) ? null : [lat, k.cad_geo_out1()];
    });
  },
  /* 緯度 lat0・経度 lon0 の点から北へ n m、東へ e m の点 (GRS80 の接平面。現場の大きさ用) */
  offset(lat0: number, lon0: number, n: number, e: number): [number, number] {
    return withKernels(k => { const lat = k.cad_geo_offset(lat0, lon0, n, e); return [lat, k.cad_geo_out1()]; });
  },
  /* 図面の座標を緯度経度に直す式を作る */
  transform(g: CadGeoData): CadGeoXf {
    const cs = CadGeo.cs(g.cs);
    const [nx, ny] = g.north, k = g.hScale, [dx0, dy0] = g.design;
    // mode 1 平面直角 (r0 = 原点の Y 東、r1 = X 北)、2 接平面 (r0 = 緯度、r1 = 経度)
    const conv = (mode: number, zone: number, r0: number, r1: number) => geoConv((x: number, y: number): [number, number] | null =>
      withKernels(w => { const lat = w.cad_geo_pt(mode, zone, r0, r1, nx, ny, k, dx0, dy0, x, y); return Number.isNaN(lat) ? null : [lat, w.cad_geo_out1()]; }), [mode, zone, r0, r1, nx, ny, k, dx0, dy0, 0]);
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
  /* モデル空間の線 (線・折れ線・円・円弧・楕円・スプライン・点) を画層ごとの [緯度, 経度] の列にする。配置 (INSERT) は展開する。
   *  見えない画層 (オフ・凍結) は描かない。文字・ハッチ・寸法の文字は描かない。点の数は max まで */
  lines(doc: CadDocument, conv: GeoConv, max: number) {
    // 【変更 0.11944】点を作る所・緯度経度への直し・上限は rust/kernels の common/flat.rs (cad_geo_lines_*)。ここは図形の数を拾って渡し、画層ごとに分けるだけ
    const layers = doc.layers();
    const names: string[] = [], ids = new Map<string, number>();
    const hidden = (e: CadEntity) => { const l = layers[e.properties()?.layerName || '0']; return !!l && l.visible === false; };   // レイヤが非表示の図形か
    const b = new FlatBuf();
    return withKernels((k, put) => {
      let full = false, cut = false;   // full = 部品が上限で切った、cut = 展開を省いた
      const send = () => { if (full) b.n = 0; else b.send(k, (p, n) => { full = k.cad_geo_lines_add(p, n) === 1; }); };   // 溜めた図形を部品に渡す (上限で切れた後は捨てる)
      const one = (e: CadEntity) => {   // 図形 1 つを、地図に重ねる線・点に直す
        if (hidden(e)) return;
        const ln = e.properties()?.layerName || '0';
        let ly = ids.get(ln);
        if (ly === undefined) { ids.set(ln, ly = names.length); names.push(ln); }
        const path = (pts: ArrayLike<{ x: number; y: number }>) => { b.push(0, ly, pts.length); b.points(pts); };
        if (e instanceof CadLine) path([e.start(), e.end()]);
        else if (e instanceof CadPolyline) { const vs = e.vertices(); if (vs.length) { b.push(1, ly, e.closed() ? 1 : 0, vs.length); b.vertices(vs); } }
        else if (e instanceof CadArc) b.push(2, ly, e.center().x, e.center().y, e.radius(), e.startAngle(), e.endAngle());
        else if (e instanceof CadCircle) b.push(2, ly, e.center().x, e.center().y, e.radius(), 0, 360);
        else if (e instanceof CadEllipse) { const c = e.center(), m = e.majorAxisEndpoint(); b.push(3, ly, c.x, c.y, m.x, m.y, e.minorRatio(), e.startParam(), e.endParam()); }
        else if (e instanceof CadSpline) { const fp = e.fitPoints && e.fitPoints(); path(fp && fp.length >= 2 ? fp : e.controlPoints()); }
        else if (e instanceof CadPoint) path([e.pos]);
        else b.push(4);
        if (b.n > 1 << 16) send();
      };
      k.cad_geo_lines_begin(put(f64Bytes(conv.p)).ptr, max);
      const expand = DocumentPostProcessor.expandBudget(() => { cut = true; });
      for (const e of doc.entities()) {
        if (full || cut) break;
        if (e instanceof CadInsert) {
          if (hidden(e)) continue;
          const bl = ownEntry(doc.blocks(), e.blockName());
          if (bl) { for (const t of expand(e, bl, doc.blocks())) { if (full || cut) break; one(t); } continue; }
        }
        one(e);
      }
      send();
      k.cad_geo_lines_end();
      const o = takeF64(k), out = new Map<string, [number, number][][]>();
      for (let i = 4; i < o.length;) {
        const ln = names[o[i]], n = o[i + 1], ll: [number, number][] = [];
        for (let q = 0; q < n; q++) ll.push([o[i + 2 + q * 2], o[i + 3 + q * 2]]);
        const a = out.get(ln);
        if (a) a.push(ll); else out.set(ln, [ll]);
        i += 2 + n * 2;
      }
      return { byLayer: out, points: o[0], outside: o[1], cut: cut || o[2] === 1, skipped: o[3] };
    });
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
  /* 測地座標系の部分図の中身だけを持つ、CadGeo.lines に渡す図面 (部分図の中の配置は、部分図の座標のままほどく) */
  view(doc: CadDocument): CadDocument | null {
    const names = doc._sxfGeo?.blocks || [];
    const bs = doc.blocks();
    const ents: CadEntity[] = [];
    for (const n of names) { const b = bs[n]; if (b) for (const e of b.entities()) ents.push(e); }
    if (!ents.length) return null;
    return { entities: () => ents, blocks: () => bs, layers: () => doc.layers() } as unknown as CadDocument;
  },
  /* 部分図の座標 (mm、X 東・Y 北) → [緯度, 経度]。系 zone (1〜19) */
  conv(zone: number): GeoConv {
    return geoConv((x: number, y: number): [number, number] | null => {
      const p = PlaneCoords.toLatLon(zone, y / 1000, x / 1000);   // 引数は (X 北, Y 東) の m
      return Number.isFinite(p[0]) && Number.isFinite(p[1]) && Math.abs(p[0]) <= 90 && Math.abs(p[1]) <= 180 ? p : null;
    }, [3, zone, 0, 0, 0, 0, 0, 0, 0, 0]);
  },
  /* 部分図の中の点の真ん中 (座標の中央値、mm)。点が無ければ null */
  middle(v: CadDocument): [number, number] | null {
    const r = CadGeo.lines(v, GEO_AS_IS, 4000);
    const xs: number[] = [], ys: number[] = [];
    for (const parts of r.byLayer.values()) for (const p of parts) for (const q of p) { xs.push(q[0]); ys.push(q[1]); }
    if (!xs.length) return null;
    const med = (a: number[]) => { a.sort((p, q) => p - q); return a[a.length >> 1]; };   // 中央の値 (並べ替えて真ん中を取る)
    return [med(xs), med(ys)];
  },
  /* 境界座標の枠 (緯度経度) に入る系。ちょうど 1 つのときだけ。枠の外へ margin 度 (既定 0.05 度 = 5 km ほど) の余裕 */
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
