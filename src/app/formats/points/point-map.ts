// =================================================================================================
// 【追加 0.521】点群を国土地理院の地図に重ねる (PointMap。PointView の「地図」から使う)
//   ・平面直角座標 (JGD2011 の第 I〜XIX 系) の点を、緯度経度に直して地理院タイルの上に点で描く (formats/geo/plane-coords.ts の変換)。
//   ・点は多くて 30 万点に間引いて描く (範囲の格子 (1 km 刻み、各辺 17〜257 点) だけを正確に変換し、あいだは補間する。数 km の範囲で誤差は 1 mm より小さい)。
//   ・インターネットに繋がっているときだけ背景の地図が出る (点は繋がっていなくても描ける)。ネットへ出るのは地図の画像の取得だけ。
//   ・色は PointView の色の付け方 (RGB・高さ・強度・分類) に合わせる。図は textContent と属性で作る。
// =================================================================================================
import { POINT_MAP_GRID_CELL, POINT_MAP_GRID_MAX, POINT_MAP_POINTS } from '../../../common/limits';   // 【変更 0.522】上限は台帳から
import * as L from 'leaflet';
import { TILES, ATTR, ensureLeafletCss, leafletCredit } from '../geo/geo-map';   // 【変更 0.1675】leafletCredit
import { takeF64 } from '../../../common/wasm/kernels';
import { checkZone } from '../geo/plane-coords';
import { canvasPixels, withPts } from './point-wasm';
import type { PointSet } from './point-read';

export type PointColor = 'rgb' | 'height' | 'inten' | 'class';   // 点の色の付け方
const CLASS_RGB: Record<number, number[]> = { 1: [191, 191, 191], 2: [166, 128, 77], 3: [140, 204, 102], 4: [77, 179, 77], 5: [26, 128, 51], 6: [230, 89, 77], 7: [242, 77, 204], 9: [64, 128, 242], 10: [128, 128, 153], 11: [102, 102, 102], 17: [242, 204, 51] };
/* 地図の分類の色の表 (256 × RGBA。A は使わない) */
const classTable = () => { const t = new Uint8Array(1024); for (let k = 0; k < 256; k++) t.set(CLASS_RGB[k] || [153, 153, 179], k * 4); return t; };
const MODES: Record<PointColor, number> = { rgb: 0, height: 1, inten: 2, class: 3 };   // 色の付け方の番号 (rust/kernels の pts_map_color)

// 【変更 0.11971】間引き・位置の計算・色・画素に描く所は rust/kernels の pts_draw.rs (pts_map_*)。0.11951 までの TypeScript は tests/unit/ref/points-11971/
// 点群を地図 (Leaflet) の上に canvas で重ねる (平面直角座標を緯度経度にして)
export class PointMap {
  map: L.Map | null = null;
  tile: L.TileLayer | null = null;
  cv: HTMLCanvasElement | null = null;
  mx: Float64Array; my: Float64Array;
  idx: Uint32Array;
  rgb: Uint8Array;
  raf = 0;
  size = 2;
  /* 【追加 0.769】断面 (3D と同じ板)。axis が負なら全部。lo・hi は ps.pos (原点からの相対) の値 */
  clip: { axis: number; lo: number; hi: number } | null = null;
  base: keyof typeof TILES = 'std';
  private host: HTMLElement;
  private ps: PointSet;   // 【変更 0.3751】constructor の引数のプロパティをやめた (erasableSyntaxOnly、K6)
  constructor(host: HTMLElement, ps: PointSet, zone: number, swap: boolean, mode: PointColor) { this.host = host; this.ps = ps;
    ensureLeafletCss();
    checkZone(zone);
    // 間引いて (区切りごとに位置を散らして選ぶ)、メルカトル図法の位置にする (範囲の格子だけを正確に変換し、あいだは補間する)
    const g = withPts(q => {
      const k = q.k;
      try {
        const st = k.pts_map_build(q.hold(ps.pos), ps.n, ps.org[0], ps.org[1], ps.min[0], ps.min[1], ps.max[0], ps.max[1], zone, swap ? 1 : 0, POINT_MAP_POINTS, POINT_MAP_GRID_CELL, POINT_MAP_GRID_MAX);
        if (st) return st;
        const n = k.pts_map_len(), f = (kind: number) => new Float64Array(k.memory.buffer, k.pts_map_ptr(kind) >>> 0, n).slice();   // 0 = 横・1 = 縦
        return { range: takeF64(k), mx: f(0), my: f(1), idx: new Uint32Array(k.memory.buffer, k.pts_map_ptr(2) >>> 0, n).slice() };
      } finally { k.pts_map_free(); }
    }, ps.pos);
    if (g === 1) throw new Error('緯度経度に直せない座標です (系の選び方を確かめてください)');
    if (typeof g === 'number') throw new Error('日本の外になります (第 ' + zone + ' 系では、この座標は地図に載りません。系か X↔Y を確かめてください)');
    const [lat0, lat1, lon0, lon1] = g.range;
    this.mx = g.mx; this.my = g.my; this.idx = g.idx;
    this.rgb = new Uint8Array(0);
    this.recolor(mode);
    // 地図
    const el = document.createElement('div');
    el.className = 'pv-map';
    host.appendChild(el);
    const map = L.map(el, { zoomControl: true, attributionControl: false, zoomAnimation: false, keyboard: false, zoomSnap: 0.25 });
    this.map = map;
    leafletCredit(map);   // 【変更 0.1675】geo-map の 1 つ
    this.setBase(this.base);
    const cv = document.createElement('canvas');
    cv.className = 'pv-map-pts';
    map.getContainer().appendChild(cv);
    this.cv = cv;
    map.fitBounds(L.latLngBounds([lat0, lon0], [lat1, lon1]), { padding: [30, 30] });
    map.on('move zoom resize', () => this.schedule());
    this.schedule();
  }
  setBase(k: keyof typeof TILES) {   // 背景の地図を替える
    this.base = k;
    if (!this.map) return;
    if (this.tile) this.tile.remove();
    this.tile = L.tileLayer(TILES[k].url, { maxZoom: 18, maxNativeZoom: TILES[k].max, attribution: ATTR, crossOrigin: false }).addTo(this.map);
  }
  // 色を付け直す (PointView の色の付け方と同じ)
  recolor(mode: PointColor) {
    const ps = this.ps, m = this.idx.length;
    // その色の並びが無ければ高さで付ける
    const by: PointColor = (mode === 'rgb' && ps.col) || (mode === 'inten' && ps.inten) || (mode === 'class' && ps.cls) ? mode : 'height';
    const data = by === 'rgb' ? ps.col : by === 'inten' ? ps.inten : by === 'class' ? ps.cls : ps.pos;
    this.rgb = withPts(q => {
      const out = q.put(new Uint8Array(m * 3));
      q.k.pts_map_color(q.slot('map.idx', this.idx), m, MODES[by], q.hold(data), ps.n, ps.min[2] - ps.org[2], ps.max[2] - ps.org[2], q.put(classTable()), out);
      return new Uint8Array(q.k.memory.buffer, out, m * 3).slice();
    }, ps.pos);
    this.schedule();
  }
  schedule() {   // 次のコマで 1 度だけ描く
    if (this.raf || !this.map) return;
    this.raf = requestAnimationFrame(() => { this.raf = 0; this.draw(); });
  }
  // 地図の今の範囲に合わせて点を canvas に描く
  draw() {
    const map = this.map, cv = this.cv;
    if (!map || !cv) return;
    const sz = map.getSize(), W = Math.max(1, Math.round(sz.x)), H = Math.max(1, Math.round(sz.y));
    // 【変更 0.953】キャンバスは地図の入れ物 (動かない) の左上に CSS で置いてあるので、動かさない。0.952 までは地図の中の層と同じ
    // つもりで、ずらした分だけ逆へ動かしていた。地図を引きずると点だけが画面に残り、引きずった分だけ違う所に出た (拡大縮小で直る)
    // (0.952 のレビュー T-1)
    if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; cv.style.width = W + 'px'; cv.style.height = H + 'px'; }
    const c = cv.getContext('2d');
    if (!c) return;
    const scale = 256 * 2 ** map.getZoom();
    const o = map.getPixelBounds().min;
    if (!o) return;
    // 【追加 0.769】断面の外の点は描かない (3D と同じ点)。0.766 までは断面を見ず、板の外の点まで地図に出した (0.680 のレビューの点群地図の断面表示)
    const cl = this.clip && this.clip.axis >= 0 ? this.clip : null, ps = this.ps;
    c.putImageData(withPts(q => {
      q.k.pts_map_draw(W, H, scale, o.x, o.y, this.size, q.slot('map.x', this.mx), q.slot('map.y', this.my), q.slot('map.rgb', this.rgb), q.slot('map.idx', this.idx), this.idx.length,
        cl ? q.hold(ps.pos) : 0, ps.n, cl ? cl.axis : -1, cl ? cl.lo : 0, cl ? cl.hi : 0);
      return canvasPixels(q.k, W, H);
    }, ps.pos), 0, 0);
  }
  dispose() {   // 地図と描画を片付ける
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    if (this.map) { this.map.remove(); this.map = null; }
    this.cv = null;
    const el = this.host.querySelector('.pv-map');
    if (el) el.remove();
  }
}
