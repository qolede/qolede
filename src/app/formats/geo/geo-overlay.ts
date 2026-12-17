// =================================================================================================
// 【追加 0.955】写真地図 (ワールドファイル付きの画像・GeoTIFF) とシェープファイルを、国土地理院の地図に重ねる (GeoOverlay)。
//   ・入口は右下の操作盤の「地図」。今のファイルが写真地図・.shp・ワールドファイルのときに出す。
//   ・同じフォルダの写真地図と .shp を一覧にし、チェックで重ねる・外す。写真は透明度を変えられる。
//   ・位置: ワールドファイル (.tfw・.jgw・.pgw・.wld など 6 行) か、GeoTIFF の座標のタグ (ModelPixelScale・ModelTiepoint・
//     ModelTransformation と GeoKey)。座標系は同じ名前の .prj (WKT)・GeoTIFF の EPSG 番号から決め、平面直角 (JGD2000・JGD2011)
//     は formats/geo/plane-coords.ts で緯度経度に直す。決まらなければ系を選んでもらう (決まった系があれば、それを候補にする)。
//     旧日本測地系 (数百 m ずれる)・UTM などは重ねない (理由を出す)。
//   ・写真は長い辺 GEO_OVERLAY_IMAGE_PX まで縮めて、3 隅の位置から CSS の変形 (アフィン) で置く。平面直角から緯度経度への変換は
//     写真 1 枚の範囲 (数 km) ではほぼ平行四辺形なので、3 隅で決める誤差は小さい。
//   ・.shp の図形は本体で読み (cad-engine の ShpReader)、緯度経度に直して描く。地物を押すと .dbf のその行を吹き出しに出す。
//   ・【追加 0.956】SIMA (.sim) の座標点・画地・路線も重ねる。SIMA には座標系の定義が無いので、系は選んでもらう (ほかのファイルの系があればそれ)。
//   ・【追加 0.957】DM (.dm) の要素 (面・線・円・点・方向) と図郭の枠も重ねる。系はインデックスの座標系か国土基本図の図郭番号から。注記は描かない。
//   ・【追加 0.958】グリッドデータ (JPGIS の格子・ESRI ASCII グリッド・格子に並んだ X Y Z) を段彩の画像にして重ねる (formats/geo/grid-view)。押すとその升の高さ。
//   ・【追加 0.1183】地理的位置 (GEODATA) の付いた DWG・DXF は、開いている図面のモデル空間の線を重ねる (formats/geo/cad-geo で緯度経度に)。
//   ・背景の地図の画像だけをインターネットから読む (formats/geo/geo-map と同じ)。写真・図形・属性はどこへも送らない。
//     繋がっていなくても写真と図形は重ねて描く (背景が出ないだけ)。
// =================================================================================================
import * as L from 'leaflet';
import { GEO_OVERLAY_AUTO_PHOTOS, GEO_OVERLAY_CAD_POINTS, GEO_OVERLAY_IMAGE_PX, GEO_OVERLAY_SHP_BYTES, GEO_OVERLAY_TIFF_SCAN, SHP_SIDE_HEAD_BYTES } from '../../../common/limits';
import { failReason } from '../../../common/errors';
import { devLog, ignored } from '../../../common/ignore';
import { AppState, revokePreviewUrl } from '../../base/app-state';
import type { FileRec } from '../../base/file-rec';
import { decodeTiffPage } from '../image/tiff-queue';
import { sniffTextEncoding } from '../../../common/text-encoding';
import { ATTR, TILES, baseButtons, ensureLeafletCss, leafletCredit, popTable } from './geo-map';   // 【変更 0.1675】baseButtons・leafletCredit、【変更 0.1931】popTable
import { htmlButton } from '../../../common/html';   // 【変更 0.1733】0.1732 までは geo-map の mapButton
import { GEOGRAPHIC_EPSG, PlaneCoords } from './plane-coords';
import { Dbf, Prj, ShpView, windingOf } from './shapefile-view';
import { CadArc, CadCircle, CadLine, CadPoint, CadPolyline, DmReader, ParseWarn, ShpReader, SimaReader, looksLikeDm, shpBaseType, shxMaxBytes, simaDecode } from '../../../cad-engine/index';
import { DmView } from './dm-view';   // 【追加 0.957】
import { CadGeo, SxfGeo } from './cad-geo';   // 【追加 0.1183】【変更 0.7471】SxfGeo
import { IndexBoxes } from '../../../common/delivery-geo';   // 【追加 0.7471】管理ファイルの境界座標の枠 (SXF の系を決める)
import type { CadDocument } from '../../../cad-engine/index';
import { GridView, gridShade, gridSample, readGridFile, sniffGridFile } from './grid-view';   // 【追加 0.958】
import type { GridData, GridKind } from './grid-read';
import { mbText } from '../../../common/size-text';   // 【追加 0.1991】

// -------------------------------------------------------------------------------------------------
// 画素 → 座標 (アフィン)。u は左端から右へ、v は上端から下への画素の位置 (画素の縁で数える。中心は +0.5)
//   x = a*u + b*v + c、y = d*u + e*v + f
export interface Affine { a: number; b: number; c: number; d: number; e: number; f: number }
export const affineAt = (t: Affine, u: number, v: number): [number, number] => [t.a * u + t.b * v + t.c, t.d * u + t.e * v + t.f];

/** ワールドファイル (6 行: A・D・B・E・C・F。C・F は左上の画素の中心)。読めなければ null */
export const WorldFile = {
  /** 画像の拡張子から、ワールドファイルの拡張子の候補 (tif → tfw・tifw・tiffw、jpg → jgw・jpgw、どれも wld も) */
  exts(imgExt: string): string[] {
    const e = imgExt.toLowerCase();
    const out = [e[0] + e[e.length - 1] + 'w', e + 'w'];
    if (e === 'tif') out.push('tiffw');
    if (e === 'tiff') out.push('tifw');
    if (e === 'jpg') out.push('jpegw');
    if (e === 'jpeg') out.push('jpgw', 'jgw');
    out.push('wld');
    return Array.from(new Set(out));
  },
  parse(text: string): Affine | null {
    const v = String(text || '').replace(/^﻿/, '').trim().split(/\s+/).slice(0, 6).map(s => Number(s.replace(/[dD]/, 'e')));
    if (v.length < 6 || !v.every(Number.isFinite)) return null;
    const [A, D, B, E, C, F] = v;
    if (A * E - B * D === 0) return null;
    // 中心で数えた式を、縁で数える式に直す (u = 列 + 0.5)
    return { a: A, b: B, c: C - (A + B) / 2, d: D, e: E, f: F - (D + E) / 2 };
  }
};

// -------------------------------------------------------------------------------------------------
// GeoTIFF の座標のタグ (先頭のページだけ)。ファイル全体は読まない (ヘッダー・IFD・タグの値だけを切り出して読む)
export interface GeoTiffInfo { affine: Affine; epsg: number; geographic: boolean; pixelIsPoint: boolean; citation: string }
export const GeoTiff = {
  async read(blob: Blob): Promise<GeoTiffInfo | null> {
    const t = await GeoTiff.tags(blob);
    return t ? GeoTiff.fromTags(t) : null;
  },
  /** 先頭のページの画素の幅・高さ (タグ 256・257)。読めなければ null */
  async size(blob: Blob): Promise<[number, number] | null> {
    const t = await GeoTiff.tags(blob);
    const w = t && Array.isArray(t[256]) ? (t[256] as number[])[0] : 0, h = t && Array.isArray(t[257]) ? (t[257] as number[])[0] : 0;
    return w > 0 && h > 0 ? [w, h] : null;
  },
  /** 先頭の IFD から、幅・高さと座標のタグだけを読む */
  async tags(blob: Blob): Promise<Record<number, number[] | string> | null> {
    // ファイルの off から len バイトを読む
    const get = async (off: number, len: number) => new DataView(await blob.slice(off, off + len).arrayBuffer());
    const h = await get(0, 16);
    if (h.byteLength < 8) return null;
    const le = h.getUint8(0) === 0x49 && h.getUint8(1) === 0x49;
    if (!le && !(h.getUint8(0) === 0x4D && h.getUint8(1) === 0x4D)) return null;
    const magic = h.getUint16(2, le);
    const big = magic === 43;
    if (magic !== 42 && !big) return null;
    const ifdOff = big ? Number(h.getBigUint64(8, le)) : h.getUint32(4, le);
    if (!(ifdOff > 0 && ifdOff < blob.size)) return null;
    const cntDv = await get(ifdOff, 8);
    const n = big ? Number(cntDv.getBigUint64(0, le)) : cntDv.getUint16(0, le);
    if (!(n > 0 && n < 4096)) return null;
    const entSize = big ? 20 : 12, head = big ? 8 : 2;
    const ents = await get(ifdOff + head, n * entSize);
    const SIZE: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 16: 8, 17: 8, 18: 8 };
    const want = new Set([256, 257, 33550, 33922, 34264, 34735, 34736, 34737]);
    const tags: Record<number, number[] | string> = {};
    for (let i = 0; i < n && (i + 1) * entSize <= ents.byteLength; i++) {
      const p = i * entSize;
      const tag = ents.getUint16(p, le);
      if (!want.has(tag)) continue;
      const type = ents.getUint16(p + 2, le);
      const count = big ? Number(ents.getBigUint64(p + 4, le)) : ents.getUint32(p + 4, le);
      const sz = SIZE[type];
      if (!sz || count <= 0 || count > 1 << 16) continue;
      const bytes = sz * count;
      const inline = bytes <= (big ? 8 : 4);
      const at = inline ? 0 : big ? Number(ents.getBigUint64(p + 12, le)) : ents.getUint32(p + 8, le);
      const dv = inline ? new DataView(ents.buffer, ents.byteOffset + p + (big ? 12 : 8), bytes) : await get(at, bytes);
      if (dv.byteLength < bytes) continue;
      if (type === 2) { let s = ''; for (let k = 0; k < count; k++) { const c = dv.getUint8(k); if (c) s += String.fromCharCode(c); } tags[tag] = s; continue; }
      const out: number[] = [];
      for (let k = 0; k < count; k++) {
        const o = k * sz;
        out.push(type === 3 ? dv.getUint16(o, le) : type === 4 ? dv.getUint32(o, le) : type === 8 ? dv.getInt16(o, le) : type === 9 ? dv.getInt32(o, le) :
          type === 11 ? dv.getFloat32(o, le) : type === 12 ? dv.getFloat64(o, le) : type === 16 ? Number(dv.getBigUint64(o, le)) : type === 5 ? dv.getUint32(o, le) / (dv.getUint32(o + 4, le) || 1) : dv.getUint8(o));
      }
      tags[tag] = out;
    }
    return tags;
  },
  /** タグ (番号 → 値) から位置と座標系を決める。座標のタグが無ければ null */
  fromTags(tags: Record<number, number[] | string>): GeoTiffInfo | null {
    const num = (t: number) => (Array.isArray(tags[t]) ? tags[t] as number[] : null);
    // GeoKey の表: 見出し 4 つ (版・改訂・小改訂・キーの数) と、キーごとに 4 つ (番号・場所・数・値)
    const keys = new Map<number, number | string>();
    const dir = num(34735), dbl = num(34736), asc = typeof tags[34737] === 'string' ? tags[34737] as string : '';
    if (dir && dir.length >= 4) {
      for (let i = 0; i < dir[3] && 4 + i * 4 + 3 < dir.length; i++) {
        const [id, loc, cnt, val] = dir.slice(4 + i * 4, 8 + i * 4);
        if (loc === 0) keys.set(id, val);
        else if (loc === 34736 && dbl) keys.set(id, dbl[val]);
        else if (loc === 34737) keys.set(id, asc.slice(val, val + cnt).replace(/\|$/, ''));
      }
    }
    const pixelIsPoint = keys.get(1025) === 2;
    const sh = pixelIsPoint ? 0.5 : 0;   // 点で数える画像は、ラスターの座標 (0, 0) が左上の画素の中心
    let affine: Affine | null = null;
    const mt = num(34264), scale = num(33550), tie = num(33922);
    if (mt && mt.length >= 8) {
      affine = { a: mt[0], b: mt[1], c: mt[3] - (mt[0] + mt[1]) * sh, d: mt[4], e: mt[5], f: mt[7] - (mt[4] + mt[5]) * sh };
    } else if (scale && scale.length >= 2 && tie && tie.length >= 6) {
      const [i, j, , X, Y] = tie;
      affine = { a: scale[0], b: 0, c: X - (i + sh) * scale[0], d: 0, e: -scale[1], f: Y + (j + sh) * scale[1] };
    }
    if (!affine || ![affine.a, affine.b, affine.c, affine.d, affine.e, affine.f].every(Number.isFinite) || affine.a * affine.e - affine.b * affine.d === 0) return null;
    const model = keys.get(1024);
    const pcs = Number(keys.get(3072)) || 0, gcs = Number(keys.get(2048)) || 0;
    const geographic = model === 2 || (!pcs && !!gcs);
    const citation = [keys.get(1026), keys.get(3073), keys.get(2049)].filter(x => typeof x === 'string' && x).join(' ・ ');
    return { affine, epsg: geographic ? gcs : pcs, geographic, pixelIsPoint, citation };
  }
};

// -------------------------------------------------------------------------------------------------
// 座標系
export type Crs =
  | { kind: 'plane'; zone: number | null; label: string }   // 平面直角 (zone が null なら系が分からない)
  | { kind: 'geo'; label: string }                          // 経緯度 (度)
  | { kind: 'no'; label: string; why: string };              // 重ねない (旧日本測地系・UTM など)
export const GeoCrs = {
  fromEpsg(epsg: number, geographic: boolean, citation = ''): Crs {
    const label = 'EPSG:' + epsg + (citation ? ' (' + citation + ')' : '');
    if (epsg === 4301) return { kind: 'no', label, why: '旧日本測地系 (Tokyo Datum) の経緯度は数百 m ずれるので重ねません' };
    if (geographic || GEOGRAPHIC_EPSG.includes(epsg)) {   // 【変更 0.1107】JGD2024 + 標高の複合 6697 も
      return { kind: 'geo', label: '経緯度 (' + label + ')' };
    }
    const inf = PlaneCoords.info({ epsgCode: String(epsg) }), z = inf.zone;
    if (z && inf.datum === 'tokyo') return { kind: 'no', label: '旧日本測地系 平面直角座標系 第 ' + z + ' 系 (' + label + ')', why: '旧日本測地系 (Tokyo Datum) は数百 m ずれるので重ねません' };
    if (z) return { kind: 'plane', zone: z, label: '平面直角座標系 第 ' + z + ' 系 (' + label + ')' };
    if (epsg) return { kind: 'no', label, why: '平面直角座標系・経緯度でない座標系 (' + label + ') は重ねられません' };
    return { kind: 'plane', zone: null, label: citation || '座標系の番号なし' };
  },
  fromPrj(wkt: string): Crs {
    const d = Prj.describe(wkt);
    if (d.label.includes('(旧)')) {
      return { kind: 'no', label: d.label, why: '旧日本測地系 (Tokyo Datum) は数百 m ずれるので重ねません' };
    }
    if (d.zone) return { kind: 'plane', zone: d.zone, label: d.label };
    if (d.geographic) return { kind: 'geo', label: d.label };
    return { kind: 'no', label: d.label, why: '平面直角座標系・経緯度でない座標系 (' + d.label + ') は重ねられません' };
  },
  /** 座標系の手がかりが無いとき、値の大きさで見る (日本の経緯度に入れば経緯度、ほかは系の分からない平面直角) */
  guess(xs: number[], ys: number[]): Crs {
    const inJapan = xs.every(x => x >= 122 && x <= 154) && ys.every(y => y >= 20 && y <= 46);
    return inJapan ? { kind: 'geo', label: '経緯度 (値の大きさから推定)' } : { kind: 'plane', zone: null, label: '座標系の定義なし' };
  }
};

/** 【追加 0.969】Leaflet の面の「押した所が内側か」を巻き数で決める (Leaflet は偶奇で決めるので、塗り (nonzero) と合わせる)。
 *  _parts は画面の画素の輪 (切り抜き後)。縁の近くは今までどおり線として拾う */
function shpNonzeroHit(ly: L.Polygon) {
  const any = ly as any;
  any._containsPoint = function (this: any, p: L.Point) {
    if (!this._pxBounds || !this._pxBounds.contains(p)) return false;
    let w = 0;
    for (const part of this._parts as L.Point[][]) w += windingOf(part, p.x, p.y);
    return w !== 0 || (L.Polyline.prototype as any)._containsPoint.call(this, p, true);
  };
}

/** 座標 (x 東, y 北) を [緯度, 経度] にする。平面直角は zone が要る */
export function toLatLng(crs: Crs, zone: number | null, x: number, y: number): [number, number] | null {
  if (crs.kind === 'geo') return [y, x];
  if (crs.kind !== 'plane' || !zone) return null;
  const r = PlaneCoords.toLatLon(zone, y, x);   // 引数は (X 北, Y 東)
  return Number.isFinite(r[0]) && Number.isFinite(r[1]) && r[0] >= 20 && r[0] <= 46 && r[1] >= 122 && r[1] <= 154 ? r : null;
}

// -------------------------------------------------------------------------------------------------
// 写真を 3 隅で置く層 (Leaflet の ImageOverlay は東西・南北にそろった四角しか置けないので、CSS の変形で傾ける)
class AffineImage extends L.Layer {
  img: HTMLImageElement;
  pts: L.LatLng[];   // 左上・右上・左下 (画像の縁)
  w: number; h: number;
  constructor(img: HTMLImageElement, pts: L.LatLng[], opacity: number) {
    super();
    this.img = img; this.pts = pts;
    this.w = img.naturalWidth || 1; this.h = img.naturalHeight || 1;
    img.className = 'leaflet-image-layer leaflet-zoom-animated go-photo';
    img.style.position = 'absolute'; img.style.left = '0'; img.style.top = '0';
    img.style.transformOrigin = '0 0';
    img.style.opacity = String(opacity);
    img.draggable = false;
  }
  override onAdd(map: L.Map) { (map.getPane('goPhoto') || map.getPane('overlayPane'))!.appendChild(this.img); this.reset(); return this; }
  override onRemove() { this.img.remove(); return this; }
  override getEvents() { return { zoom: this.reset, viewreset: this.reset, zoomanim: this.anim } as any; }
  place(p: L.Point[]) {
    const [p0, p1, p2] = p;
    const a = (p1.x - p0.x) / this.w, b = (p1.y - p0.y) / this.w, c = (p2.x - p0.x) / this.h, d = (p2.y - p0.y) / this.h;
    this.img.style.transform = 'matrix(' + [a, b, c, d, p0.x, p0.y].join(',') + ')';
  }
  reset() { const m = (this as any)._map as L.Map; if (m) this.place(this.pts.map(q => m.latLngToLayerPoint(q))); }
  anim(e: L.ZoomAnimEvent) { const m = (this as any)._map; if (m) this.place(this.pts.map(q => m._latLngToNewLayerPoint(q, e.zoom, e.center))); }
  setOpacity(o: number) { this.img.style.opacity = String(o); }
  bounds() { return L.latLngBounds([this.pts[0], this.pts[1], this.pts[2], L.latLng(this.pts[1].lat + this.pts[2].lat - this.pts[0].lat, this.pts[1].lng + this.pts[2].lng - this.pts[0].lng)]); }
}

// -------------------------------------------------------------------------------------------------
// 重ねる候補
export interface GeoItem {
  rec: FileRec;
  kind: 'photo' | 'shp' | 'sima' | 'dm' | 'grid' | 'cad';   // 【変更 0.956】sima を足した 【変更 0.957】dm を足した 【変更 0.958】grid を足した 【変更 0.1183】cad (地理的位置の付いた DWG・DXF) を足した
  gridKind?: GridKind;            // 【追加 0.958】グリッドデータの形
  world: FileRec | null;          // 写真のワールドファイル
  prj: FileRec | null;            // 同じ名前の .prj
  tiff: GeoTiffInfo | null;       // GeoTIFF のタグ (読んだとき)
  on: boolean;
  layer: L.Layer | null;
  bounds: L.LatLngBounds | null;
  state: string;                  // 一覧に出す状態 (空 = 描いた)
  warn: boolean;
  url: string | null;             // 写真の縮小画像の URL (片付けで解放する)
  crs: Crs | null;
  token?: number;                 // 【追加 0.964】drop のたびに増やす (描いている途中で外したものを、描き終えたときに外す)
  tried?: string;                 // 【追加 0.964】描けなかったときの系の選び方 (zoneKey)。変わるまで描き直さない
}
const PHOTO_EXT = ['tif', 'tiff', 'jpg', 'jpeg', 'png', 'gif', 'bmp'];
const SIMA_EXT = ['sim', 'sima'];   // 【追加 0.956】
const DM_EXT = ['dm'];   // 【追加 0.957】
const CAD_EXT = ['dwg', 'dxf', 'sfc', 'p21', 'sfz', 'p2z'];   // 【追加 0.1183】地理的位置 (GEODATA) を持てる図面。【変更 0.7471】測地座標系の部分図を持てる SXF
const GRID_SCAN_EXT = ['asc', 'xml', 'gml'];   // 【追加 0.958】同じフォルダから頭を読んで探すグリッドデータ (X Y Z の文字は開いたものだけ)
const WORLD_EXT = ['tfw', 'tifw', 'tiffw', 'jgw', 'jpgw', 'jpegw', 'pgw', 'pngw', 'gfw', 'bpw', 'wld'];
const extOf = (name: string) => (/\.([^.]+)$/.exec(name) || ['', ''])[1].toLowerCase();
const baseOf = (name: string) => name.replace(/\.[^.]*$/, '');
const dirOf = (r: FileRec) => r.id.slice(0, r.id.lastIndexOf('/') + 1);
const COLORS = ['#e8590c', '#1c7ed6', '#2f9e44', '#ae3ec9', '#f08c00', '#0c8599', '#e03131', '#5c940d'];

async function readText(r: FileRec | null, max = SHP_SIDE_HEAD_BYTES): Promise<string | null> {
  if (!r || !r.file) return null;
  const u8 = new Uint8Array(await r.file.slice(0, max).arrayBuffer());
  return new TextDecoder(sniffTextEncoding(u8)).decode(u8);
}

export const GeoOverlay = {
  /** 操作盤の表示を合わせ直す (shell/touch-ui が入れる。読み合いを避けるため) */
  onChange: null as (() => void) | null,
  offered: false,
  subject: null as FileRec | null,   // 地図を開く元 (写真・.shp。ワールドファイルを開いているときはその写真)
  seq: 0,
  isOpen: false,
  items: [] as GeoItem[],
  map: null as L.Map | null,
  ro: null as ResizeObserver | null,
  base: 'photo' as keyof typeof TILES,
  zone: null as number | null,       // 利用者が選んだ系 (null は自動)
  opacity: 0.85,
  hidden: [] as [HTMLElement, string][],
  fitted: false,
  cadDoc: null as CadDocument | null,   // 【追加 0.1183】地図を開く元の DWG・DXF の図面 (開いている図面。地理的位置の付いたもの)

  // ---- 見つける ----
  sibling(r: FileRec, exts: string[]): FileRec | null {
    for (const x of exts) { const s = ShpView.findSibling(r, x); if (s) return s; }
    return null;
  },
  worldOf(r: FileRec) { return GeoOverlay.sibling(r, WorldFile.exts(extOf(r.name))); },
  /** ワールドファイルから、同じ名前の画像を探す */
  imageOfWorld(r: FileRec): FileRec | null {
    const dir = dirOf(r), base = baseOf(r.name).toLowerCase();
    for (const e of PHOTO_EXT) {
      for (const i of AppState.fileNameAll.get(base + '.' + e) || []) {
        const f = AppState.files[i];
        if (f?.file && dirOf(f) === dir && WorldFile.exts(e).includes(extOf(r.name))) return f;
      }
    }
    return null;
  },
  /** このファイルから地図を開けるか (GeoTIFF のタグは読んで確かめる) */
  async subjectOf(r: FileRec): Promise<FileRec | null> {
    if (!r.file) return null;
    const e = extOf(r.name);
    if (e === 'shp') return r;
    // 【追加 0.956】SIMA は座標の記録 (A01) があるものだけ (縦断・横断だけのものは地図に置けない)
    if (SIMA_EXT.includes(e)) return (await GeoOverlay.simaHasPoints(r)) ? r : null;
    if (DM_EXT.includes(e)) return (await GeoOverlay.dmLooks(r)) ? r : null;   // 【追加 0.957】
    // 【追加 0.1183】開いている DWG・DXF に地理的位置 (GEODATA) があるとき (図面は読み終えてから呼ばれる)
    if (CAD_EXT.includes(e)) {
      const doc: CadDocument | null = (window.currentCadRenderer as any)?.doc || null;
      GeoOverlay.cadDoc = doc?._geo || (doc?._sxfGeo && SxfGeo.view(doc)) ? doc : null;   // 【変更 0.7471】SXF の測地座標系の部分図も
      return GeoOverlay.cadDoc ? r : null;
    }
    // 【追加 0.958】グリッドデータ (頭を読んで見分ける)
    try { if (await sniffGridFile(r.file, r.name)) return r; } catch { /* 読めなければ候補にしない */ }
    if (WORLD_EXT.includes(e)) return GeoOverlay.imageOfWorld(r);
    if (!PHOTO_EXT.includes(e)) return null;
    if (GeoOverlay.worldOf(r)) return r;
    if (e === 'tif' || e === 'tiff') { try { return (await GeoTiff.read(r.file)) ? r : null; } catch { return null; } }
    return null;
  },
  /** ファイルを開いた後に呼ぶ (shell/show-preview)。地図を開けるなら操作盤に「地図」を出す */
  offer(r: FileRec, stale: () => boolean) {
    const seq = ++GeoOverlay.seq;
    void (async () => {   // 【変更 0.1247】.then を await に (J7)
      const s = await GeoOverlay.subjectOf(r);
      if (seq !== GeoOverlay.seq || stale()) return;
      GeoOverlay.subject = s;
      GeoOverlay.offered = !!s;
      GeoOverlay.syncButton();
      if (GeoOverlay.onChange) GeoOverlay.onChange();
    })();
  },
  syncButton() {
    const b = document.getElementById('tb-geo-map');
    if (!b) return;
    b.classList.toggle('active', GeoOverlay.isOpen);
    b.setAttribute('aria-pressed', String(GeoOverlay.isOpen));
    b.title = GeoOverlay.isOpen ? '地図を閉じて元の表示に戻る (G・Esc)' : '写真地図・シェープファイル・SIMA・DM・グリッドデータ・地理的位置の付いた図面を国土地理院の地図に重ねる (G)';
  },
  /** 同じフォルダの写真地図と .shp を集める (GeoTIFF のタグは GEO_OVERLAY_TIFF_SCAN 件まで読む) */
  async collect(subject: FileRec): Promise<GeoItem[]> {
    const dir = dirOf(subject);
    const out: GeoItem[] = [];
    const mk = (rec: FileRec, kind: GeoItem['kind'], world: FileRec | null): GeoItem =>
      ({ rec, kind, world, prj: ShpView.findSibling(rec, 'prj'), tiff: null, on: false, layer: null, bounds: null, state: '', warn: false, url: null, crs: null });
    let scanned = 0;
    for (const r of AppState.files) {
      if (!r || !r.file || r.type === 'folder' || dirOf(r) !== dir) continue;
      const e = extOf(r.name);
      if (e === 'shp') { out.push(mk(r, 'shp', null)); continue; }
      if (SIMA_EXT.includes(e)) { if (r === subject || await GeoOverlay.simaHasPoints(r)) out.push(mk(r, 'sima', null)); continue; }   // 【追加 0.956】
      if (DM_EXT.includes(e)) { if (r === subject || await GeoOverlay.dmLooks(r)) out.push(mk(r, 'dm', null)); continue; }   // 【追加 0.957】
      if (CAD_EXT.includes(e)) { if (r === subject && GeoOverlay.cadDoc) out.push(mk(r, 'cad', null)); continue; }   // 【追加 0.1183】開いている図面だけ (ほかの図面は読まない)
      // 【追加 0.958】グリッドデータ。asc・xml・gml は頭を読んで探す (数の上限は GeoTIFF と共通)。X Y Z の文字は開いたものだけ
      if (r === subject || (GRID_SCAN_EXT.includes(e) && scanned++ < GEO_OVERLAY_TIFF_SCAN)) {
        let gk: GridKind | null = null;
        try { gk = await sniffGridFile(r.file, r.name); } catch { /* 読めないものは候補にしない */ }
        if (gk) { const it = mk(r, 'grid', null); it.gridKind = gk; out.push(it); continue; }
      }
      if (!PHOTO_EXT.includes(e)) continue;
      const w = GeoOverlay.worldOf(r);
      if (w) { out.push(mk(r, 'photo', w)); continue; }
      if ((e === 'tif' || e === 'tiff') && (r === subject || scanned++ < GEO_OVERLAY_TIFF_SCAN)) {
        try { const t = await GeoTiff.read(r.file); if (t) { const it = mk(r, 'photo', null); it.tiff = t; out.push(it); } } catch { /* 読めない TIFF は候補にしない */ }
      }
    }
    // 開いたものを先頭に。写真が多すぎなければ全部重ね、多ければ開いたものと .shp だけ
    out.sort((a, b) => (a.rec === subject ? -1 : b.rec === subject ? 1 : 0));
    const photos = out.filter(i => i.kind === 'photo').length;
    const grids = out.filter(i => i.kind === 'grid').length;
    for (const i of out) i.on = i.rec === subject || (i.kind !== 'photo' && i.kind !== 'grid') || (i.kind === 'photo' ? photos : grids) <= GEO_OVERLAY_AUTO_PHOTOS;
    return out;
  },

  // ---- 開く・閉じる ----
  toggle() { if (GeoOverlay.isOpen) GeoOverlay.close(); else void GeoOverlay.open(); },
  // 地図の重ね表示を開く。成果品の中から位置の分かるもの (写真・図面・SHP) を集めて地図に重ねる
  async open() {
    const subject = GeoOverlay.subject;
    const host = document.getElementById('view-geo');
    if (!subject || !host || GeoOverlay.isOpen) return;
    ShpView.close3d();   // 【追加 0.977】Shapefile の 3D を開いていれば先に閉じる (隠した表示を互いに覚え合わない)
    GeoOverlay.isOpen = true;
    GeoOverlay.fitted = false;
    const seq = GeoOverlay.seq;
    // 【追加 0.964】開くごとの番号 (閉じる・別のファイルでも増やす)。探している間に閉じて開き直すと、前の open も続けて地図を 2 つ作り、
    // 1 つしか片付けなかった (0.963 のレビュー G-10)
    const my = ++GeoOverlay.openSeq;
    // 今の表示を隠して覚える (閉じたら戻す。図面・写真は作り直さない)
    GeoOverlay.hidden = [];
    document.querySelectorAll<HTMLElement>('.viewer-element').forEach(el => {
      if (el !== host && el.style.display && el.style.display !== 'none') { GeoOverlay.hidden.push([el, el.style.display]); el.style.display = 'none'; }
    });
    host.textContent = '';
    host.style.display = 'flex';
    GeoOverlay.syncButton();
    if (GeoOverlay.onChange) GeoOverlay.onChange();
    const wait = document.createElement('div');
    wait.className = 'gm-msg';
    wait.textContent = '同じフォルダの写真地図・シェープファイル・SIMA・DM・グリッドデータを探しています…';
    host.appendChild(wait);
    const items = await GeoOverlay.collect(subject);
    if (seq !== GeoOverlay.seq || my !== GeoOverlay.openSeq || !GeoOverlay.isOpen) return;
    GeoOverlay.items = items;
    host.textContent = '';
    GeoOverlay.build(host);
    await GeoOverlay.refresh();
  },
  close() {
    if (!GeoOverlay.isOpen) return;
    GeoOverlay.tearDown();
    const host = document.getElementById('view-geo');
    if (host) { host.style.display = 'none'; host.textContent = ''; }
    for (const [el, d] of GeoOverlay.hidden) el.style.display = d;
    GeoOverlay.hidden = [];
    const r: any = window.currentCadRenderer;
    if (r && typeof r._queueDraw === 'function') { try { r.resize?.(); } catch { /* 大きさの合わせ直しは無くてもよい */ } r._queueDraw(); }
    GeoOverlay.syncButton();
    if (GeoOverlay.onChange) GeoOverlay.onChange();
  },
  /** 別のファイルを開くとき (shell/show-preview の先頭) */
  dispose() {
    GeoOverlay.seq++;
    GeoOverlay.tearDown();
    const host = document.getElementById('view-geo');
    if (host) host.textContent = '';
    GeoOverlay.hidden = [];
    GeoOverlay.offered = false;
    GeoOverlay.subject = null;
    GeoOverlay.cadDoc = null;   // 【追加 0.1183】
    GeoOverlay.zone = null;
    GeoOverlay.syncButton();
  },
  tearDown() {
    GeoOverlay.isOpen = false;
    GeoOverlay.openSeq++;
    GeoOverlay.pending = null;
    if (GeoOverlay.ro) { GeoOverlay.ro.disconnect(); GeoOverlay.ro = null; }
    if (GeoOverlay.map) { try { GeoOverlay.map.remove(); } catch { /* 片付けの失敗は無視 */ } GeoOverlay.map = null; }
    for (const i of GeoOverlay.items) { if (i.url) revokePreviewUrl(i.url); i.url = null; i.layer = null; }
    GeoOverlay.items = [];
  },

  // ---- 画面 ----
  bar: null as HTMLElement | null,
  list: null as HTMLElement | null,
  info: null as HTMLElement | null,
  zoneSel: null as HTMLSelectElement | null,
  // 重ね表示の帯 (下絵・系の番号・一覧) を作る
  build(host: HTMLElement) {
    ensureLeafletCss();
    const bar = document.createElement('div');
    bar.className = 'gm-bar';
    const baseBtns = baseButtons(k => GeoOverlay.setBase(k));   // 【変更 0.1675】
    const sel = document.createElement('select');
    sel.title = '平面直角座標系 (第 I〜XIX 系)。.prj・GeoTIFF で決まらないものに使う';
    sel.addEventListener('change', () => { GeoOverlay.zone = sel.value ? Number(sel.value) : null; void GeoOverlay.refresh(true); });
    GeoOverlay.zoneSel = sel;
    const op = document.createElement('label');
    op.title = '写真・段彩の透明度';
    const rg = document.createElement('input');
    rg.type = 'range'; rg.min = '0.1'; rg.max = '1'; rg.step = '0.05'; rg.value = String(GeoOverlay.opacity);
    rg.addEventListener('input', () => {
      GeoOverlay.opacity = Number(rg.value);
      for (const i of GeoOverlay.items) if (i.layer instanceof AffineImage) i.layer.setOpacity(GeoOverlay.opacity);
      for (const i of GeoOverlay.items) if (i.layer && (i.layer as any)._gridImg instanceof AffineImage) (i.layer as any)._gridImg.setOpacity(GeoOverlay.opacity);
    });
    op.append('写真の濃さ ', rg);
    const info = document.createElement('span');
    info.className = 'gm-info';
    GeoOverlay.info = info;
    bar.append(htmlButton('全体', '重ねたもの全体が入るように合わせる', () => GeoOverlay.fit(true)), ...baseBtns, sel, op,
      htmlButton('閉じる', '地図を閉じて元の表示に戻る (G・Esc)', () => GeoOverlay.close()), info);
    const body = document.createElement('div');
    body.className = 'go-body';
    const list = document.createElement('div');
    list.className = 'go-list';
    list.setAttribute('aria-label', '重ねるもの');
    const el = document.createElement('div');
    el.className = 'gm-map';
    body.append(list, el);
    host.append(bar, body);
    GeoOverlay.bar = bar; GeoOverlay.list = list;
    const map = L.map(el, { keyboard: false, zoomControl: true, attributionControl: false, preferCanvas: true, maxZoom: 22 });
    leafletCredit(map);   // 【変更 0.1675】
    // 写真は図形 (overlayPane、400) の下、背景の地図 (200) の上
    map.createPane('goPhoto').style.zIndex = '350';
    map.setView([36, 138], 5);
    GeoOverlay.map = map;
    GeoOverlay.setBase(GeoOverlay.base);
    GeoOverlay.ro = new ResizeObserver(() => { if (GeoOverlay.map) GeoOverlay.map.invalidateSize(); });
    GeoOverlay.ro.observe(el);
  },
  setBase(k: keyof typeof TILES) {
    const map = GeoOverlay.map;
    if (!map) return;
    GeoOverlay.base = k;
    map.eachLayer(l => { if (l instanceof L.TileLayer) map.removeLayer(l); });
    if (navigator.onLine !== false) {
      const t = L.tileLayer(TILES[k].url, { maxZoom: 22, maxNativeZoom: TILES[k].max, attribution: ATTR, crossOrigin: false });
      t.addTo(map);
      t.bringToBack();
    }
    if (GeoOverlay.bar) GeoOverlay.bar.querySelectorAll('[data-base]').forEach(b => b.setAttribute('aria-pressed', String((b as HTMLElement).dataset.base === k)));
  },
  /** 一覧を作り直し、チェックの入ったものを描く (redo: 系を選び直したので描き直す) */
  // 【変更 0.964】描くのは 1 つずつ。描いている間に呼ばれたら、終わってからもう一度回す (pending)。0.963 は描いている途中にチェックを
  // 外すと同じものを 2 回描き、外せない写真と解放しない URL が残った (0.963 のレビュー G-3)。描けなかったもの (系が分からない・
  // 日本の外) は、系の選び方 (zoneKey) が変わるまで読み直さない (G-9)。ほかのファイルの .prj で系が決まったら、系の分からなかった
  // ものを描き直す (開いた SIMA などは先に描くので、0.963 では描かれないままだった。G-2)
  pending: null as { redo: boolean } | null,
  openSeq: 0,
  zoneKey(): string { return (GeoOverlay.zone || '') + '|' + (GeoOverlay.autoZone() || ''); },
  // 重ねるものを描き直す (系を替えたときなど)。描いている間に呼ばれたら、終わった後にもう一度
  async refresh(redo = false) {
    if (GeoOverlay.pending) { GeoOverlay.pending.redo = GeoOverlay.pending.redo || redo; return; }
    const map = GeoOverlay.map;
    if (!map) return;
    const seq = GeoOverlay.seq;
    GeoOverlay.pending = { redo };
    try {
      for (let round = 0; GeoOverlay.pending && round < 20; round++) {
        const again = GeoOverlay.pending.redo;
        GeoOverlay.pending.redo = false;
        if (again) for (const i of GeoOverlay.items) GeoOverlay.drop(i);
        GeoOverlay.renderList();
        let drew = false;
        for (const i of GeoOverlay.items) {
          if (!i.on || i.layer) continue;
          const key = GeoOverlay.zoneKey();
          if (i.tried === key) continue;
          const token = i.token || 0;
          i.state = '読み込み中…'; i.warn = false;
          GeoOverlay.renderList();
          try { await GeoOverlay.draw(i); } catch (e) { i.state = '読めませんでした (' + failReason(e).replace(/[。\s]+$/, '') + ')'; i.warn = true; }
          if (seq !== GeoOverlay.seq || GeoOverlay.map !== map) { GeoOverlay.release(i); return; }
          if (!i.on || (i.token || 0) !== token) GeoOverlay.drop(i);   // 描いている間に外した
          else if (!i.layer) { GeoOverlay.release(i); i.tried = key; }
          else drew = true;
          GeoOverlay.renderList();
        }
        // 系の決まり方が変わった (描いた .prj から系が決まった) ら、系が分からず描けなかったものをもう一度
        const key = GeoOverlay.zoneKey();
        const retry = drew && GeoOverlay.items.some(i => i.on && !i.layer && i.tried !== undefined && i.tried !== key);
        if (!GeoOverlay.pending.redo && !retry && !GeoOverlay.items.some(i => i.on && !i.layer && i.tried === undefined)) break;
      }
    } finally {
      if (GeoOverlay.map === map) GeoOverlay.pending = null;
    }
    GeoOverlay.renderZone();
    if (!GeoOverlay.fitted) GeoOverlay.fit(false);
    GeoOverlay.renderInfo();
  },
  /** 描けなかった・描くのをやめたものの縮小画像の URL を解放する */
  release(i: GeoItem) {
    if (i.url && !i.layer) { revokePreviewUrl(i.url); i.url = null; }
  },
  drop(i: GeoItem) {
    if (i.layer && GeoOverlay.map) GeoOverlay.map.removeLayer(i.layer);
    i.layer = null; i.bounds = null; i.state = ''; i.warn = false;
    i.token = (i.token || 0) + 1;
    i.tried = undefined;
    if (i.url) { revokePreviewUrl(i.url); i.url = null; }
  },
  // 重ねたものの一覧 (出す・隠す・合わせる) を書き直す
  renderList() {
    const list = GeoOverlay.list;
    if (!list) return;
    list.textContent = '';
    const h = document.createElement('div');
    h.className = 'go-head';
    h.textContent = '重ねるもの (同じフォルダ)';
    list.appendChild(h);
    GeoOverlay.items.forEach((i, n) => {
      const row = document.createElement('label');
      row.className = 'go-item' + (i.warn ? ' go-warn' : '');
      const ck = document.createElement('input');
      ck.type = 'checkbox'; ck.checked = i.on;
      ck.addEventListener('change', () => {
        i.on = ck.checked;
        if (!i.on) GeoOverlay.drop(i);
        void GeoOverlay.refresh();
      });
      const sw = document.createElement('span');
      sw.className = 'go-swatch go-' + i.kind;
      if (i.kind !== 'photo' && i.kind !== 'grid') sw.style.background = COLORS[n % COLORS.length];
      const nm = document.createElement('span');
      nm.className = 'go-name';
      nm.textContent = i.rec.name;
      row.title = (i.kind === 'photo' ? '写真地図' + (i.world ? ' (ワールドファイル ' + i.world.name + ')' : ' (GeoTIFF)') : i.kind === 'sima' ? 'SIMA (座標系の定義なし)' : i.kind === 'dm' ? 'DM (数値地形図データ)' : i.kind === 'grid' ? 'グリッドデータ (高さの段彩)' : i.kind === 'cad' ? (GeoOverlay.cadDoc?._geo ? '図面 (地理的位置 GEODATA の付いた DWG・DXF)' : '図面 (SXF の測地座標系の部分図。X を東・Y を北の平面直角座標 mm として置く)') : 'シェープファイル') + (i.crs ? '\n座標系: ' + i.crs.label : '');
      row.append(ck, sw, nm);
      if (i.state) { const st = document.createElement('span'); st.className = 'go-state'; st.textContent = i.state; row.appendChild(st); }
      if (i.bounds) {
        const z = document.createElement('button');
        z.type = 'button'; z.className = 'go-zoom'; z.textContent = '⌖'; z.title = 'これに合わせる';
        z.addEventListener('click', ev => { ev.preventDefault(); if (GeoOverlay.map && i.bounds) GeoOverlay.map.fitBounds(i.bounds, { padding: [24, 24] }); });
        row.appendChild(z);
      }
      list.appendChild(row);
    });
    if (!GeoOverlay.items.length) { const p = document.createElement('div'); p.className = 'go-state'; p.textContent = '重ねられるものが見つかりません'; list.appendChild(p); }
  },
  /** 系の選び欄。決まった系 (.prj・GeoTIFF) が 1 つならそれを「自動」の中身として見せる */
  autoZone(): number | null {
    const zs = new Set<number>();
    for (const i of GeoOverlay.items) if (i.crs && i.crs.kind === 'plane' && i.crs.zone) zs.add(i.crs.zone);
    return zs.size === 1 ? [...zs][0] : null;
  },
  renderZone() {
    const sel = GeoOverlay.zoneSel;
    if (!sel) return;
    const auto = GeoOverlay.autoZone();
    const need = GeoOverlay.items.some(i => i.crs && i.crs.kind === 'plane' && !i.crs.zone);
    sel.textContent = '';
    const o0 = document.createElement('option');
    o0.value = '';
    o0.textContent = auto ? '第 ' + auto + ' 系 (.prj などから)' : need ? '系を選ぶ' : '系 (自動)';
    sel.appendChild(o0);
    for (let z = 1; z <= 19; z++) { const o = document.createElement('option'); o.value = String(z); o.textContent = '第 ' + z + ' 系'; sel.appendChild(o); }
    sel.value = GeoOverlay.zone ? String(GeoOverlay.zone) : '';
    sel.classList.toggle('go-need', need && !auto && !GeoOverlay.zone);
  },
  renderInfo() {
    const info = GeoOverlay.info;
    if (!info) return;
    const drawn = GeoOverlay.items.filter(i => i.layer);
    const ph = drawn.filter(i => i.kind === 'photo').length, sh = drawn.filter(i => i.kind === 'shp').length, sm = drawn.filter(i => i.kind === 'sima').length, dm = drawn.filter(i => i.kind === 'dm').length, gr = drawn.filter(i => i.kind === 'grid').length, cd = drawn.filter(i => i.kind === 'cad').length;
    const t = ['写真 ' + ph + ' 枚・シェープファイル ' + sh + ' 個' + (sm ? '・SIMA ' + sm + ' 個' : '') + (dm ? '・DM ' + dm + ' 個' : '') + (gr ? '・グリッドデータ ' + gr + ' 個' : '') + (cd ? '・図面 ' + cd + ' 枚' : '') + 'を重ねています'];
    if (navigator.onLine === false) t.push('オフラインのため背景の地図は出ません');
    info.textContent = t.join('。');
  },
  fit(force: boolean) {
    const map = GeoOverlay.map;
    if (!map) return;
    const first = GeoOverlay.items.find(i => i.bounds && i.rec === GeoOverlay.subject);
    let b: L.LatLngBounds | null = null;
    if (!force && first && first.bounds) b = first.bounds;
    else for (const i of GeoOverlay.items) if (i.bounds) b = b ? b.extend(i.bounds) : L.latLngBounds(i.bounds.getSouthWest(), i.bounds.getNorthEast());
    if (!b || !b.isValid()) return;
    GeoOverlay.fitted = true;
    map.fitBounds(b, { padding: [24, 24], maxZoom: 19 });
  },

  // ---- 座標系を決める ----
  async crsOf(i: GeoItem, sample: { xs: number[]; ys: number[] }): Promise<Crs> {
    const wkt = await readText(i.prj);
    if (wkt !== null && wkt.trim()) return GeoCrs.fromPrj(wkt);
    if (i.tiff && (i.tiff.epsg || i.tiff.geographic)) return GeoCrs.fromEpsg(i.tiff.epsg, i.tiff.geographic, i.tiff.citation);
    return GeoCrs.guess(sample.xs, sample.ys);
  },
  zoneFor(crs: Crs): number | null {
    if (crs.kind !== 'plane') return null;
    // 【修正 0.964】ファイルに書かれた系 (.prj・GeoTIFF) を、上の欄で選んだ系より先に使う。欄は系の分からないものだけに使う
    // (欄の説明のとおり)。0.963 は欄で選ぶと、.prj のある図も選んだ系で置き直した (0.963 のレビュー G-5)
    return crs.zone || GeoOverlay.zone || GeoOverlay.autoZone();
  },
  /** 描けないときの理由を状態にして false を返す */
  check(i: GeoItem, crs: Crs): boolean {
    i.crs = crs;
    if (crs.kind === 'no') { i.state = crs.why; i.warn = true; return false; }
    if (crs.kind === 'plane' && !GeoOverlay.zoneFor(crs)) { i.state = '座標系が分かりません。上の欄で平面直角座標系の系を選んでください'; i.warn = true; return false; }
    return true;
  },

  // ---- 描く ----
  async draw(i: GeoItem) {
    if (i.kind === 'photo') await GeoOverlay.drawPhoto(i);
    else if (i.kind === 'sima') await GeoOverlay.drawSima(i);
    else if (i.kind === 'dm') await GeoOverlay.drawDm(i);   // 【追加 0.957】
    else if (i.kind === 'grid') await GeoOverlay.drawGrid(i);   // 【追加 0.958】
    else if (i.kind === 'cad' && !GeoOverlay.cadDoc?._geo) await GeoOverlay.drawSxf(i);   // 【追加 0.7471】
    else if (i.kind === 'cad') GeoOverlay.drawCad(i);   // 【追加 0.1183】
    else await GeoOverlay.drawShp(i);
  },
  // 写真 (ワールドファイルか撮った位置) を地図に重ねる
  async drawPhoto(i: GeoItem) {
    const map = GeoOverlay.map;
    const file = i.rec.file;
    if (!map || !file) return;
    let t: Affine | null = null;
    if (i.world) {
      t = WorldFile.parse((await readText(i.world, 4096)) || '');
      if (!t) { i.state = 'ワールドファイル (' + i.world.name + ') を読めません (6 行の数でありません)'; i.warn = true; return; }
    } else if (i.tiff) t = i.tiff.affine;
    if (!t) return;
    // 【追加 0.964】ワールドファイルのある GeoTIFF で .prj が無いときは、系をタグから読む (置き方はワールドファイル)。0.963 はタグを
    // 読まず、「座標系の定義なし」で描かなかった (0.963 のレビュー G-6)
    const ext0 = extOf(i.rec.name);
    if (i.world && !i.tiff && !i.prj && (ext0 === 'tif' || ext0 === 'tiff')) {
      try { i.tiff = await GeoTiff.read(file); } catch { /* タグの読めない TIFF は、値の大きさから系を推し量る */ }
    }
    // 画像を縮めて読む。TIFF は TIFF の部品で (原寸の大きさも返る)、ほかはブラウザーで
    const e = extOf(i.rec.name);
    let url: string, fullW: number, fullH: number;
    if (e === 'tif' || e === 'tiff') {
      // 原寸の幅・高さはヘッダーから (とても大きな TIFF は、展開の側が間引いた大きさを返すため)
      const sz = await GeoTiff.size(file);
      const r = await decodeTiffPage(file, 0, { thumbPx: GEO_OVERLAY_IMAGE_PX });
      url = r.url; fullW = sz ? sz[0] : r.width; fullH = sz ? sz[1] : r.height;
    } else {
      const bmp = await createImageBitmap(file);
      fullW = bmp.width; fullH = bmp.height;
      const k = Math.min(1, GEO_OVERLAY_IMAGE_PX / Math.max(fullW, fullH));
      const cv = document.createElement('canvas');
      cv.width = Math.max(1, Math.round(fullW * k)); cv.height = Math.max(1, Math.round(fullH * k));
      cv.getContext('2d')!.drawImage(bmp, 0, 0, cv.width, cv.height);
      bmp.close();
      const blob = await new Promise<Blob | null>(res => cv.toBlob(res, 'image/png'));
      if (!blob) throw new Error('縮小画像を作れませんでした');
      url = URL.createObjectURL(blob);
    }
    i.url = url;
    const img = new Image();
    img.decoding = 'async';
    await new Promise<void>((res, rej) => { img.onload = () => res(); img.onerror = () => rej(new Error('縮小画像を読めませんでした')); img.src = url; });
    if (!fullW || !fullH) { fullW = img.naturalWidth; fullH = img.naturalHeight; }
    const c4 = [affineAt(t, 0, 0), affineAt(t, fullW, 0), affineAt(t, 0, fullH), affineAt(t, fullW, fullH)];
    const crs = await GeoOverlay.crsOf(i, { xs: c4.map(p => p[0]), ys: c4.map(p => p[1]) });
    if (!GeoOverlay.check(i, crs)) return;
    const zone = GeoOverlay.zoneFor(crs);
    const ll = c4.slice(0, 3).map(p => toLatLng(crs, zone, p[0], p[1]));
    if (ll.some(p => !p)) { i.state = '日本の外になります (系の選び方を確かめてください)'; i.warn = true; return; }
    if (GeoOverlay.map !== map) return;
    const layer = new AffineImage(img, ll.map(p => L.latLng(p![0], p![1])), GeoOverlay.opacity);
    layer.addTo(map);
    i.layer = layer;
    i.bounds = layer.bounds();
    i.state = '';
  },
  // Shapefile を地図に重ねる (大きすぎれば重ねない)
  async drawShp(i: GeoItem) {
    const map = GeoOverlay.map;
    const file = i.rec.file;
    if (!map || !file) return;
    if (file.size > GEO_OVERLAY_SHP_BYTES) { i.state = '大きすぎるので重ねません (' + mbText(file.size) + ')'; i.warn = true; return; }
    ParseWarn.reset();
    const shxRec = ShpView.findSibling(i.rec, 'shx');   // 【追加 0.972】索引 (.shx) があれば位置をそこから取る
    // 【変更 0.977】本体から見て多すぎる分は読まない (shxOffsets が「大きすぎる」と知らせる)
    const shx = shxRec?.file ? await shxRec.file.slice(0, shxMaxBytes(file.size) + 8).arrayBuffer().catch((e: unknown) => { ignored('索引が読めなければ本体を頭から読む', e); return null; }) : null;
    const doc = ShpReader.parse(await file.arrayBuffer(), i.rec.name, shx);
    const meta = doc._shp;
    const bb = meta ? meta.bbox : [0, 0, 0, 0];
    const crs = await GeoOverlay.crsOf(i, { xs: [bb[0], bb[2]], ys: [bb[1], bb[3]] });
    if (!GeoOverlay.check(i, crs)) return;
    const zone = GeoOverlay.zoneFor(crs);
    // 記録ごとに 1 つの地物にまとめる (面は輪をまとめて 1 つの Polygon)。【変更 0.969】塗りと押した所の判定は巻き数
    // (nonzero) で、規格どおり輪の向きで内側を決める (穴は外の輪と逆向きなので抜ける)
    const base = meta ? shpBaseType(meta.shapeType) : 3;
    const byRec = new Map<number, { pts: [number, number][]; lines: [number, number][][]; rings: [number, number][][] }>();
    let outside = 0;
    const conv = (x: number, y: number): [number, number] | null => { const p = toLatLng(crs, zone, x, y); if (!p) { outside++; return null; } return [p[1], p[0]]; };
    for (const e of doc.entities()) {
      const k = Number(e.properties().handle);
      let g = byRec.get(k);
      if (!g) byRec.set(k, g = { pts: [], lines: [], rings: [] });
      if (e instanceof CadPoint) { const p = conv(e.pos.x, e.pos.y); if (p) g.pts.push(p); }
      else if (e instanceof CadPolyline) {
        const vs = e.vertices().map(v => conv(v.point.x, v.point.y)).filter((p): p is [number, number] => !!p);
        if (e.closed() && (base === 5 || base === 31)) { if (vs.length >= 3) g.rings.push(vs.concat([vs[0]])); }
        else if (vs.length >= 2) g.lines.push(e.closed() ? vs.concat([vs[0]]) : vs);
      }
    }
    const feats: any[] = [];
    for (const [k, g] of byRec) {
      const geoms: any[] = [];
      if (g.rings.length) geoms.push({ type: 'Polygon', coordinates: g.rings });
      if (g.lines.length) geoms.push({ type: 'MultiLineString', coordinates: g.lines });
      if (g.pts.length) geoms.push(g.pts.length === 1 ? { type: 'Point', coordinates: g.pts[0] } : { type: 'MultiPoint', coordinates: g.pts });
      if (!geoms.length) continue;
      feats.push({ type: 'Feature', properties: { rec: k }, geometry: geoms.length === 1 ? geoms[0] : { type: 'GeometryCollection', geometries: geoms } });
    }
    if (!feats.length) { i.state = outside ? '日本の外になります (系の選び方を確かめてください)' : '描ける図形がありません'; i.warn = true; return; }
    if (GeoOverlay.map !== map) return;
    const color = COLORS[GeoOverlay.items.indexOf(i) % COLORS.length];
    const layer = L.geoJSON(feats as any, {
      style: () => ({ color, weight: 2, opacity: 0.95, fillColor: color, fillOpacity: 0.2, fillRule: 'nonzero' as const }),
      pointToLayer: (_f, ll) => L.circleMarker(ll, { radius: 5, color: '#fff', weight: 1.5, fillColor: color, fillOpacity: 0.95 }),
      onEachFeature: (f, ly) => {
        const k = Number((f as any).properties.rec);
        if (ly instanceof L.Polygon) shpNonzeroHit(ly);
        // 吹き出しは押したときに作り、.dbf の行を読んでから中身を入れて大きさを合わせ直す
        ly.on('click', (ev: L.LeafletMouseEvent) => {
          const box = document.createElement('div');
          box.textContent = '読み込み中…';
          const pp = L.popup({ maxWidth: 360, maxHeight: 320 }).setLatLng(ev.latlng).setContent(box).openOn(map);
          void GeoOverlay.fillRow(i, k, box).then(() => { if (pp.isOpen()) pp.update(); });
        });
      }
    }).addTo(map);
    i.layer = layer;
    i.bounds = layer.getBounds();
    const skipped = ParseWarn.snapshot().count;
    i.state = [outside ? '日本の外の点 ' + outside.toLocaleString('ja-JP') + ' 個は省きました' : '', skipped ? '読めない記録 ' + skipped.toLocaleString('ja-JP') + ' 件' : ''].filter(Boolean).join('、');
    i.warn = !!i.state;
  },
  // 【追加 0.956】SIMA: 先頭の部分に座標の記録 (A01) があるか
  simaSeen: new WeakMap<Blob, Promise<boolean>>(),
  simaHasPoints(r: FileRec): Promise<boolean> {
    const f = r.file;
    if (!f) return Promise.resolve(false);
    let p = GeoOverlay.simaSeen.get(f);
    if (!p) {
      p = f.slice(0, SHP_SIDE_HEAD_BYTES).arrayBuffer().then(b => /^\s*A01\s*,/m.test(simaDecode(new Uint8Array(b)).text), () => false);
      GeoOverlay.simaSeen.set(f, p);
    }
    return p;
  },
  /** SIMA の座標点・画地・路線を描く。座標系は書かれていないので、平面直角の系を選んだものとして置く */
  async drawSima(i: GeoItem) {
    const map = GeoOverlay.map;
    const file = i.rec.file;
    if (!map || !file) return;
    if (file.size > GEO_OVERLAY_SHP_BYTES) { i.state = '大きすぎるので重ねません (' + mbText(file.size) + ')'; i.warn = true; return; }
    ParseWarn.reset();
    const d = simaDecode(new Uint8Array(await file.arrayBuffer()));
    const m = SimaReader.read(d.text, d.encoding);
    if (!m.points.length || !m.bbox) { i.state = '座標の記録 (A01) がありません'; i.warn = true; return; }
    const crs: Crs = { kind: 'plane', zone: null, label: '座標系の定義なし (SIMA)' };
    if (!GeoOverlay.check(i, crs)) return;
    const zone = GeoOverlay.zoneFor(crs);
    let outside = 0;
    const ll = m.points.map(p => { const q = toLatLng(crs, zone, p.y, p.x); if (!q) outside++; return q; });
    const color = COLORS[GeoOverlay.items.indexOf(i) % COLORS.length];
    const group = L.featureGroup();
    const pop = (ev: L.LeafletMouseEvent, rows: [string, string][]) => {
      const { t } = popTable(rows);   // 【変更 0.1931】RF2
      L.popup({ maxWidth: 360, maxHeight: 320 }).setLatLng(ev.latlng).setContent(t).openOn(map);
    };
    const f3 = (v: number) => v.toLocaleString('ja-JP', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
    const pts = (refs: number[]) => refs.map(k => ll[k]).filter((q): q is [number, number] => !!q).map(q => L.latLng(q[0], q[1]));
    m.parcels.forEach(pc => {
      const vs = pts(pc.refs);
      if (vs.length < 3) return;
      L.polygon(vs, { color, weight: 2, opacity: 0.95, fillColor: color, fillOpacity: 0.15 })
        .on('click', (ev: L.LeafletMouseEvent) => pop(ev, [['画地', pc.name || '(名前なし)'], ['面積 (座標法)', f3(pc.area) + ' m²'], ['構成点', pc.refs.length + ' 点'], ['ファイル', i.rec.name]]))
        .addTo(group);
    });
    m.routes.forEach(rt => { const vs = pts(rt.refs); if (vs.length >= 2) L.polyline(vs, { color, weight: 3, opacity: 0.95 }).addTo(group); });
    m.points.forEach((p, k) => {
      const q = ll[k];
      if (!q) return;
      L.circleMarker(L.latLng(q[0], q[1]), { radius: 4, color: '#fff', weight: 1.5, fillColor: color, fillOpacity: 0.95 })
        .on('click', (ev: L.LeafletMouseEvent) => pop(ev, [['点', (p.name || p.no) + (p.no ? ' (点番号 ' + p.no + ')' : '')], ['X (北)', f3(p.x)], ['Y (東)', f3(p.y)], ['H', p.h === null ? '(空欄)' : f3(p.h)], ['ファイル', i.rec.name]]))
        .addTo(group);
    });
    if (!group.getLayers().length) { i.state = '日本の外になります (系の選び方を確かめてください)'; i.warn = true; return; }
    if (GeoOverlay.map !== map) return;
    group.addTo(map);
    i.layer = group;
    i.bounds = group.getBounds();
    const [x0, y0, x1, y1] = m.bbox;
    // 原点の近くだけにある座標は、現場で決めた座標 (任意の座標) のことが多い
    const local = Math.max(Math.abs(x0), Math.abs(y0), Math.abs(x1), Math.abs(y1)) < 2000;
    const skipped = ParseWarn.snapshot().count;
    i.state = [local ? '座標が系の原点から 2 km 以内です。現場で決めた座標なら位置は合いません' : '',
      outside ? '日本の外の点 ' + outside.toLocaleString('ja-JP') + ' 個は省きました' : '', skipped ? '読めない行 ' + skipped.toLocaleString('ja-JP') + ' 行' : ''].filter(Boolean).join('、');
    i.warn = !!i.state;
  },
  // 【追加 0.957】DM: 先頭が図郭 (M) かインデックス (I) のレコードか
  dmSeen: new WeakMap<Blob, Promise<boolean>>(),
  dmLooks(r: FileRec): Promise<boolean> {
    const f = r.file;
    if (!f) return Promise.resolve(false);
    let p = GeoOverlay.dmSeen.get(f);
    if (!p) { p = f.slice(0, 2048).arrayBuffer().then(b => looksLikeDm(new Uint8Array(b)), () => false); GeoOverlay.dmSeen.set(f, p); }
    return p;
  },
  /** DM の要素 (面・線・円・点・方向) と図郭の枠を描く。注記は描かない (地図の上では読みにくく、数も多い) */
  async drawDm(i: GeoItem) {
    const map = GeoOverlay.map;
    const file = i.rec.file;
    if (!map || !file) return;
    if (file.size > GEO_OVERLAY_SHP_BYTES) { i.state = '大きすぎるので重ねません (' + mbText(file.size) + ')'; i.warn = true; return; }
    ParseWarn.reset();
    const { meta: m, ents } = DmReader.read(new Uint8Array(await file.arrayBuffer()));
    if (!m.sheets.length) { i.state = '図郭 (M) のレコードがありません'; i.warn = true; return; }
    await DmView.zoneFromDmi(i.rec, m);   // 【追加 0.1425】系が無ければ同じフォルダの .dmi から
    if (GeoOverlay.map !== map) return;
    const crs: Crs = m.geodetic === 0
      ? { kind: 'no', label: '旧日本測地系 平面直角座標系' + (m.zone ? ' 第 ' + m.zone + ' 系' : ''), why: '旧日本測地系 (日本測地系で作成。測地成果識別コード 0) は数百 m ずれるので重ねません' }
      : { kind: 'plane', zone: m.zone, label: m.zone ? '平面直角座標系 第 ' + m.zone + ' 系 (' + m.zoneWhy + ')' : '座標系の定義なし (DM)' };
    if (!GeoOverlay.check(i, crs)) return;
    const zone = GeoOverlay.zoneFor(crs);
    let outside = 0;
    // 【修正 0.964】図は x = 東、y = 北。toLatLng も (東, 北) で受けるので、そのまま渡す。0.963 は入れ替えて渡し、北と東を取り違えた
    // 所 (図郭 09LD123 で 28 km ほど離れた所) に重ねた (0.963 のレビュー G-1)。図郭の枠は [X 北, Y 東] を conv(Y, X) で渡す
    const conv = (x: number, y: number): [number, number] | null => { const p = toLatLng(crs, zone, x, y); if (!p) { outside++; return null; } return [p[1], p[0]]; };
    const byElem = new Map<number, any[]>();
    // 図形の番号 k ごとに、地図の部品を並べる
    const put = (k: number, g: any) => { let a = byElem.get(k); if (!a) byElem.set(k, a = []); a.push(g); };
    for (const e of ents) {
      const k = Number(e.properties().handle);
      if (!Number.isInteger(k) || k < 0) continue;
      if (e instanceof CadPolyline) {
        const vs = e.vertices().map(v => conv(v.point.x, v.point.y)).filter((p): p is [number, number] => !!p);
        if (vs.length < 2) continue;
        if (e.closed() && vs.length >= 3 && m.elems[k] && m.elems[k].t === 'E1') put(k, { type: 'Polygon', coordinates: [vs.concat([vs[0]])] });
        else put(k, { type: 'LineString', coordinates: e.closed() ? vs.concat([vs[0]]) : vs });
      } else if (e instanceof CadLine) {
        const a = conv(e.start().x, e.start().y), b = conv(e.end().x, e.end().y);
        if (a && b) put(k, { type: 'LineString', coordinates: [a, b] });
      } else if (e instanceof CadCircle || e instanceof CadArc) {
        const c = e.center(), rr = e.radius();
        const a0 = e instanceof CadArc ? e.startAngle() : 0;
        let a1 = e instanceof CadArc ? e.endAngle() : 360;
        if (a1 <= a0) a1 += 360;
        const n = Math.max(8, Math.min(64, Math.ceil((a1 - a0) / 10)));
        const vs: [number, number][] = [];
        for (let q = 0; q <= n; q++) { const t = (a0 + (a1 - a0) * q / n) * Math.PI / 180; const p = conv(c.x + rr * Math.cos(t), c.y + rr * Math.sin(t)); if (p) vs.push(p); }
        if (vs.length >= 2) put(k, { type: 'LineString', coordinates: vs });
      } else if (e instanceof CadPoint) {
        const p = conv(e.pos.x, e.pos.y);
        if (p) put(k, { type: 'Point', coordinates: p });
      }
    }
    const feats: any[] = [];
    for (const [k, gs] of byElem) feats.push({ type: 'Feature', properties: { k }, geometry: gs.length === 1 ? gs[0] : { type: 'GeometryCollection', geometries: gs } });
    // 図郭の枠
    for (const s of m.sheets) {
      const cs = [[s.ll[0], s.ll[1]], [s.ll[0], s.ur[1]], [s.ur[0], s.ur[1]], [s.ur[0], s.ll[1]], [s.ll[0], s.ll[1]]].map(([x, y]) => conv(y, x));
      if (cs.every(Boolean)) feats.push({ type: 'Feature', properties: { k: -1, sheet: s.id }, geometry: { type: 'LineString', coordinates: cs } });
    }
    if (!feats.length) { i.state = outside ? '日本の外になります (系の選び方を確かめてください)' : '描ける要素がありません'; i.warn = true; return; }
    if (GeoOverlay.map !== map) return;
    const color = COLORS[GeoOverlay.items.indexOf(i) % COLORS.length];
    const layer = L.geoJSON(feats as any, {
      style: (f: any) => f && f.properties.k < 0 ? { color, weight: 2, opacity: 0.9, dashArray: '6 4', fill: false } : { color, weight: 1.2, opacity: 0.95, fillColor: color, fillOpacity: 0.12 },
      pointToLayer: (_f, ll) => L.circleMarker(ll, { radius: 2.5, color, weight: 1, fillColor: color, fillOpacity: 0.9 }),
      onEachFeature: (f, ly) => {
        const k = Number((f as any).properties.k);
        ly.on('click', (ev: L.LeafletMouseEvent) => {
          const { t, add } = popTable();   // 【変更 0.1931】RF2
          if (k < 0) add('図郭', String((f as any).properties.sheet));
          else if (m.elems[k]) for (const [a, b] of DmView.elemRows(m, m.elems[k])) add(a, b);
          add('ファイル', i.rec.name);
          L.popup({ maxWidth: 360, maxHeight: 320 }).setLatLng(ev.latlng).setContent(t).openOn(map);
        });
      }
    }).addTo(map);
    i.layer = layer;
    i.bounds = layer.getBounds();
    const texts = m.counts.E7 || 0, skipped = ParseWarn.snapshot().count;
    i.state = [outside ? '日本の外の点 ' + outside.toLocaleString('ja-JP') + ' 個は省きました' : '', skipped ? '読めないレコード ' + skipped.toLocaleString('ja-JP') + ' 件' : '',
      texts ? '注記 ' + texts.toLocaleString('ja-JP') + ' 件は描きません' : ''].filter(Boolean).join('、');
    i.warn = !!(outside || skipped);
  },
  /** 【追加 0.1183】地理的位置 (GEODATA) の付いた図面のモデル空間の線を重ねる。座標系は図面の中の定義から (系の選び欄は使わない)。
   *  押すと画層の名前を出す */
  drawCad(i: GeoItem) {
    const map = GeoOverlay.map, doc = GeoOverlay.cadDoc;
    if (!map || !doc || !doc._geo) return;
    const xf = CadGeo.transform(doc._geo);
    if (!xf.ok) { i.crs = { kind: 'no', label: xf.label, why: xf.why }; i.state = xf.why; i.warn = true; return; }
    i.crs = { kind: 'geo', label: xf.label };
    const r = CadGeo.lines(doc, xf.conv, GEO_OVERLAY_CAD_POINTS);
    if (!r.points) { i.state = r.outside ? '地図の範囲の外になります' : '描ける線がありません'; i.warn = true; return; }
    const color = COLORS[GeoOverlay.items.indexOf(i) % COLORS.length];
    const group = L.featureGroup();
    for (const [ly, parts] of r.byLayer) {
      L.polyline(parts, { color, weight: 1.2, opacity: 0.95 })
        .on('click', (ev: L.LeafletMouseEvent) => {
          const { t, add } = popTable();   // 【変更 0.1931】RF2
          add('画層', ly); add('座標系', xf.label); add('ファイル', i.rec.name);
          L.popup({ maxWidth: 360 }).setLatLng(ev.latlng).setContent(t).openOn(map);
        }).addTo(group);
    }
    if (GeoOverlay.map !== map) return;
    group.addTo(map);
    i.layer = group;
    i.bounds = group.getBounds();
    i.state = [xf.approx ? '座標系の式を持たないので、地点の緯度経度 (GeoRSS) を中心に近似して置きました (離れた所ほどずれます)' : '',
      r.cut ? '線が多いので ' + GEO_OVERLAY_CAD_POINTS.toLocaleString('ja-JP') + ' 点までを描きました' : '',
      r.outside ? '範囲の外の点 ' + r.outside.toLocaleString('ja-JP') + ' 個は省きました' : ''].filter(Boolean).join('、');
    i.warn = !!(xf.approx || r.cut || r.outside);
  },
  /**
   * 【追加 0.7471】SXF の測地座標系の部分図の中身を重ねる。系は上の欄で選んだもの、無ければ管理ファイルの境界座標の枠に入る系 (1 つに決まるとき)、
   * 無ければほかの重ねるものの系。押すとレイヤの名前を出す
   */
  sxfZone: null as { doc: CadDocument; zone: number | null } | null,
  async drawSxf(i: GeoItem) {
    const map = GeoOverlay.map, doc = GeoOverlay.cadDoc;
    const v = doc ? SxfGeo.view(doc) : null;
    if (!map || !doc || !v) return;
    if (GeoOverlay.sxfZone?.doc !== doc) {
      const mid = SxfGeo.middle(v);
      let z: number | null = null;
      if (mid) { try { z = SxfGeo.zoneFromBoxes(mid, await (IndexBoxes.provider?.() ?? Promise.resolve([]))); } catch (e) { devLog('境界座標を読めなければ系を選んでもらう', e); } }
      GeoOverlay.sxfZone = { doc, zone: z };
    }
    const boxZone = GeoOverlay.sxfZone.zone;
    const zone = GeoOverlay.zone || boxZone || GeoOverlay.autoZone();
    const how = GeoOverlay.zone ? '上の欄で選んだ系' : boxZone ? '管理ファイルの境界座標の枠に入る系' : 'ほかのファイルの系';
    const crs: Crs = { kind: 'plane', zone, label: zone ? '平面直角座標系 第 ' + zone + ' 系 (' + how + ')' : 'SXF の測地座標系 (系の番号なし)' };
    i.crs = crs;
    if (!zone) { i.state = 'SXF には系の番号がありません。上の欄で平面直角座標系の系を選んでください'; i.warn = true; return; }
    const r = CadGeo.lines(v, SxfGeo.conv(zone), GEO_OVERLAY_CAD_POINTS);
    if (!r.points) { i.state = r.outside ? '地図の範囲の外になります' : '描ける線がありません'; i.warn = true; return; }
    const color = COLORS[GeoOverlay.items.indexOf(i) % COLORS.length];
    const group = L.featureGroup();
    for (const [ly, parts] of r.byLayer) {
      L.polyline(parts, { color, weight: 1.2, opacity: 0.95 })
        .on('click', (ev: L.LeafletMouseEvent) => {
          const { t, add } = popTable();
          add('レイヤ', ly); add('座標系', crs.label); add('ファイル', i.rec.name);
          L.popup({ maxWidth: 360 }).setLatLng(ev.latlng).setContent(t).openOn(map);
        }).addTo(group);
    }
    if (GeoOverlay.map !== map) return;
    group.addTo(map);
    i.layer = group;
    i.bounds = group.getBounds();
    i.state = ['測地座標系の部分図だけを置きました (用紙の枠・表題欄などは描きません)',
      r.cut ? '線が多いので ' + GEO_OVERLAY_CAD_POINTS.toLocaleString('ja-JP') + ' 点までを描きました' : '',
      r.outside ? '範囲の外の点 ' + r.outside.toLocaleString('ja-JP') + ' 個は省きました' : ''].filter(Boolean).join('、');
    i.warn = !!(r.cut || r.outside);
  },
  /** 【追加 0.958】グリッドデータを段彩の画像にして重ねる。押すとその升の高さ */
  async drawGrid(i: GeoItem) {
    const map = GeoOverlay.map;
    const file = i.rec.file;
    if (!map || !file || !i.gridKind) return;
    // 【修正 0.964】X Y Z の文字は、グリッドの表示で選んだ X↔Y のとおりに読む。0.963 は入れ替えずに読み、測量の X (北) Y (東) Z の
    // 並びを、表示で入れ替えていても地図では縦横を取り違えて置いた (0.963 のレビュー G-8)
    const g: GridData = await readGridFile(file, i.gridKind, { swap: i.gridKind === 'xyz' && GridView.swap });
    if (!g.valid) { i.state = '値のある升がありません'; i.warn = true; return; }
    const c4 = [affineAt(g.aff, 0, 0), affineAt(g.aff, g.nx, 0), affineAt(g.aff, 0, g.ny), affineAt(g.aff, g.nx, g.ny)];
    let crs: Crs;
    if (g.crs.kind === 'geo') crs = { kind: 'geo', label: g.crs.label };
    else if (g.crs.kind === 'tokyo') crs = { kind: 'no', label: g.crs.label, why: '旧日本測地系 (Tokyo Datum) は数百 m ずれるので重ねません' };
    else if (g.crs.kind === 'plane' && g.crs.zone) crs = { kind: 'plane', zone: g.crs.zone, label: g.crs.label };
    else crs = await GeoOverlay.crsOf(i, { xs: c4.map(p => p[0]), ys: c4.map(p => p[1]) });
    if (!GeoOverlay.check(i, crs)) return;
    const zone = GeoOverlay.zoneFor(crs);
    // 段彩の画像 (長い辺 GEO_OVERLAY_IMAGE_PX まで間引く)
    const stride = Math.max(1, Math.ceil(Math.max(g.nx, g.ny) / GEO_OVERLAY_IMAGE_PX));
    const im = gridShade(g, { lo: g.zmin, hi: g.zmax, shade: true, contour: 0, stride });
    const cv = document.createElement('canvas');
    cv.width = im.w; cv.height = im.h;
    cv.getContext('2d')!.putImageData(new ImageData(im.rgba as unknown as Uint8ClampedArray<ArrayBuffer>, im.w, im.h), 0, 0);
    const blob = await new Promise<Blob | null>(res => cv.toBlob(res, 'image/png'));
    if (!blob) throw new Error('段彩の画像を作れませんでした');
    const url = URL.createObjectURL(blob);
    i.url = url;
    const img = new Image();
    await new Promise<void>((res, rej) => { img.onload = () => res(); img.onerror = () => rej(new Error('段彩の画像を読めませんでした')); img.src = url; });
    // 画像の画素の縁 = stride 升ごと
    const cs = [affineAt(g.aff, 0, 0), affineAt(g.aff, im.w * stride, 0), affineAt(g.aff, 0, im.h * stride)];
    const ll = cs.map(p => toLatLng(crs, zone, p[0], p[1]));
    if (ll.some(p => !p)) { i.state = '日本の外になります (系の選び方を確かめてください)'; i.warn = true; return; }
    if (GeoOverlay.map !== map) return;
    const pic = new AffineImage(img, ll.map(p => L.latLng(p![0], p![1])), GeoOverlay.opacity);
    // 押した所の高さ (画像は押せないので、範囲の四角を透明にして受ける)
    const box = L.polygon([ll[0]!, ll[1]!, [ll[1]![0] + ll[2]![0] - ll[0]![0], ll[1]![1] + ll[2]![1] - ll[0]![1]] as [number, number], ll[2]!], { color: '#c92a2a', weight: 1, opacity: 0.6, fill: true, fillOpacity: 0 });
    box.on('click', (ev: L.LeafletMouseEvent) => {
      let x: number, y: number;
      if (crs.kind === 'geo') { x = ev.latlng.lng; y = ev.latlng.lat; } else { const q = PlaneCoords.fromLatLon(zone!, ev.latlng.lat, ev.latlng.lng); x = q[1]; y = q[0]; }
      const v = g.aff.b || g.aff.d ? null : gridSample(g, x, y);
      const { t, add } = popTable();   // 【変更 0.1931】RF2
      add('高さ', v === null ? '値なし' : v.toLocaleString('ja-JP', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' m');
      add(crs.kind === 'geo' ? '緯度・経度' : 'X (北)・Y (東)', crs.kind === 'geo' ? y.toFixed(6) + ', ' + x.toFixed(6) : y.toFixed(3) + ', ' + x.toFixed(3));
      add('ファイル', i.rec.name);
      L.popup({ maxWidth: 360 }).setLatLng(ev.latlng).setContent(t).openOn(map);
    });
    const group = L.featureGroup([pic as unknown as L.Layer, box]);
    (group as any)._gridImg = pic;
    group.addTo(map);
    i.layer = group;
    i.bounds = pic.bounds();
    i.state = '高さ ' + g.zmin.toFixed(1) + '〜' + g.zmax.toFixed(1) + ' m';
    i.warn = false;
  },
  /** 地物の .dbf の行を吹き出しに出す */
  dbfCache: new WeakMap<Blob, Promise<Awaited<ReturnType<typeof ShpView.openDbf>> | null>>(),
  // 押した地物の .dbf の行 (属性) を吹き出しの表に入れる
  async fillRow(i: GeoItem, k: number, box: HTMLElement) {
    const dbfRec = ShpView.findSibling(i.rec, 'dbf');
    const { t, add } = popTable();   // 【変更 0.1931】RF2
    add('地物', i.rec.name + ' の ' + (k + 1).toLocaleString('ja-JP') + ' 番');
    try {
      if (!dbfRec || !dbfRec.file) add('属性', '属性のファイル (.dbf) がありません');
      else {
        const f = dbfRec.file;
        let p = GeoOverlay.dbfCache.get(f);
        if (!p) { p = readText(ShpView.findSibling(i.rec, 'cpg'), 256).then(cpg => ShpView.openDbf(f, cpg)).catch(e => { devLog('GeoOverlay.dbf', e); return null; }); GeoOverlay.dbfCache.set(f, p); }
        const o = await p;
        if (!o) add('属性', '.dbf を読めませんでした');
        else if (k >= o.head.records) add('属性', '.dbf にこの番号の行がありません');
        else {
          const at = o.head.headerLen + k * o.head.recordLen;
          const rec = new Uint8Array(await f.slice(at, at + o.head.recordLen).arrayBuffer());
          const v = Dbf.values(o.head, rec, o.dec);
          if (v.deleted) add('⚠', 'この行には削除の印が付いています');
          o.head.fields.forEach((fl, n) => add(fl.name, v.vals[n]));
        }
      }
    } catch (e) { add('属性', '読めませんでした (' + failReason(e) + ')'); }
    box.textContent = '';
    box.appendChild(t);
  }
};
// 【追加 0.977】Shapefile の 3D を開くときは地図を閉じる (formats/geo/shapefile-view は地図を知らないので、ここで入れる)
ShpView.beforeOpen3d = () => GeoOverlay.close();
