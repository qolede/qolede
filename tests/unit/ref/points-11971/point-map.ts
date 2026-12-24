// 【試験のため 0.11971】0.11951 の src/app/formats/points/point-map.ts の写し (rust/kernels に移す前の版。試験 wasm-kernels-11971 が今のものと比べる)
// =================================================================================================
// 【追加 0.521】点群を国土地理院の地図に重ねる (PointMap。PointView の「地図」から使う)
//   ・平面直角座標 (JGD2011 の第 I〜XIX 系) の点を、緯度経度に直して地理院タイルの上に点で描く (formats/geo/plane-coords.ts の変換)。
//   ・点は多くて 30 万点に間引いて描く (範囲の格子 17×17 だけを正確に変換し、あいだは補間する。数 km の範囲で誤差は 1 mm より小さい)。
//   ・インターネットに繋がっているときだけ背景の地図が出る (点は繋がっていなくても描ける)。ネットへ出るのは地図の画像の取得だけ。
//   ・色は PointView の色の付け方 (RGB・高さ・強度・分類) に合わせる。図は textContent と属性で作る。
// =================================================================================================
import { POINT_MAP_GRID_CELL, POINT_MAP_GRID_MAX, POINT_MAP_POINTS } from '../../../../src/common/limits';   // 【変更 0.522】上限は台帳から
import * as L from 'leaflet';
import { TILES, ATTR, ensureLeafletCss, leafletCredit } from '../../../../src/app/formats/geo/geo-map';   // 【変更 0.1675】leafletCredit
import { PlaneCoords } from '../../../../src/app/formats/geo/plane-coords';
import type { PointSet } from './point-read';

export type PointColor = 'rgb' | 'height' | 'inten' | 'class';
const R = 6378137;
const mercX = (lon: number) => R * lon * Math.PI / 180;   // 経度からメルカトル図法の x (m)
const mercY = (lat: number) => R * Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360));   // 緯度からメルカトル図法の y (m)
const MAP_MAX_POINTS = POINT_MAP_POINTS;

const RAMP: number[][] = [[43, 64, 191], [26, 179, 191], [115, 217, 77], [250, 217, 51], [230, 51, 38]];
const CLASS_RGB: Record<number, number[]> = { 1: [191, 191, 191], 2: [166, 128, 77], 3: [140, 204, 102], 4: [77, 179, 77], 5: [26, 128, 51], 6: [230, 89, 77], 7: [242, 77, 204], 9: [64, 128, 242], 10: [128, 128, 153], 11: [102, 102, 102], 17: [242, 204, 51] };
const rampRgb = (t: number): number[] => {   // 0〜1 の値を色の帯の色にする
  const x = Math.min(0.9999, Math.max(0, t)) * (RAMP.length - 1), i = Math.floor(x), f = x - i;
  return [0, 1, 2].map(k => RAMP[i][k] + (RAMP[i + 1][k] - RAMP[i][k]) * f);
};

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
  /** 【追加 0.769】断面 (3D と同じ板)。axis が負なら全部。lo・hi は ps.pos (原点からの相対) の値 */
  clip: { axis: number; lo: number; hi: number } | null = null;
  base: keyof typeof TILES = 'std';
  private host: HTMLElement;
  private ps: PointSet;   // 【変更 0.3751】constructor の引数のプロパティをやめた (erasableSyntaxOnly、K6)
  constructor(host: HTMLElement, ps: PointSet, zone: number, swap: boolean, mode: PointColor) { this.host = host; this.ps = ps;
    ensureLeafletCss();
    // 間引く
    const stride = Math.max(1, Math.ceil(ps.n / MAP_MAX_POINTS));
    const m = Math.ceil(ps.n / stride);
    this.idx = new Uint32Array(m);
    // 【変更 0.769】区切りごとに、その中の位置を散らして選ぶ (決まった数の繰り返しにしない)。0.766 までは i × stride の固定の周期で、
    // 分類が点の順に周期で並ぶと、ある分類が地図から全部消えた (0.701 のレビューの点群地図間引き周期)
    for (let i = 0; i < m; i++) {
      const off = stride > 1 ? Math.imul(i + 1, 2654435761) >>> 0 : 0;
      this.idx[i] = Math.min(ps.n - 1, i * stride + (stride > 1 ? off % stride : 0));
    }
    // 範囲の格子 (ファイルの全体の範囲) だけを正確に変換する
    const [x0, y0] = [ps.min[0], ps.min[1]], w = ps.max[0] - ps.min[0], h = ps.max[1] - ps.min[1];
    // 【変更 0.814】格子の点の数を、縦と横で別に、範囲の長さに合わせる (1 マスは 1 km まで、1 辺 17〜257 点)。0.766 までは 17×17 の
    // 決まった格子で、南北 200 km・東西 2 km のような細長い範囲では補間で数 m ずれた (0.720 のレビューの点群地図補間精度)
    const gN = (len: number) => Math.min(POINT_MAP_GRID_MAX, Math.max(17, Math.ceil(len / POINT_MAP_GRID_CELL) + 1));
    const GX = gN(w), GY = gN(h);
    const gx = new Float64Array(GX * GY), gy = new Float64Array(GX * GY);
    let lat0 = 90, lat1 = -90, lon0 = 180, lon1 = -180;
    for (let j = 0; j < GY; j++) for (let i = 0; i < GX; i++) {
      const ex = x0 + w * i / (GX - 1), ey = y0 + h * j / (GY - 1);
      const [lat, lon] = swap ? PlaneCoords.toLatLon(zone, ex, ey) : PlaneCoords.toLatLon(zone, ey, ex);   // 引数は (X 北, Y 東)
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) throw new Error('緯度経度に直せない座標です (系の選び方を確かめてください)');
      gx[j * GX + i] = mercX(lon); gy[j * GX + i] = mercY(lat);
      lat0 = Math.min(lat0, lat); lat1 = Math.max(lat1, lat); lon0 = Math.min(lon0, lon); lon1 = Math.max(lon1, lon);
    }
    if (lat0 < 20 || lat1 > 46 || lon0 < 122 || lon1 > 154) throw new Error('日本の外になります (第 ' + zone + ' 系では、この座標は地図に載りません。系か X↔Y を確かめてください)');
    this.mx = new Float64Array(m); this.my = new Float64Array(m);
    for (let q = 0; q < m; q++) {
      const k = this.idx[q];
      const ex = ps.pos[k * 3] + ps.org[0], ey = ps.pos[k * 3 + 1] + ps.org[1];
      const u = Math.min(GX - 1.000001, Math.max(0, (ex - x0) / (w || 1) * (GX - 1))), v = Math.min(GY - 1.000001, Math.max(0, (ey - y0) / (h || 1) * (GY - 1)));
      const i = Math.floor(u), j = Math.floor(v), fu = u - i, fv = v - j, a = j * GX + i;
      this.mx[q] = gx[a] * (1 - fu) * (1 - fv) + gx[a + 1] * fu * (1 - fv) + gx[a + GX] * (1 - fu) * fv + gx[a + GX + 1] * fu * fv;
      this.my[q] = gy[a] * (1 - fu) * (1 - fv) + gy[a + 1] * fu * (1 - fv) + gy[a + GX] * (1 - fu) * fv + gy[a + GX + 1] * fu * fv;
    }
    this.rgb = new Uint8Array(m * 3);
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
    const ps = this.ps, rgb = this.rgb;
    const z0 = ps.min[2] - ps.org[2], z1 = ps.max[2] - ps.org[2];
    for (let q = 0; q < this.idx.length; q++) {
      const k = this.idx[q];
      let c: number[];
      if (mode === 'rgb' && ps.col) c = [ps.col[k * 3], ps.col[k * 3 + 1], ps.col[k * 3 + 2]];
      else if (mode === 'inten' && ps.inten) { const v = Math.round(255 * (0.1 + 0.9 * ps.inten[k])); c = [v, v, v]; }
      else if (mode === 'class' && ps.cls) c = CLASS_RGB[ps.cls[k]] || [153, 153, 179];
      else c = rampRgb((ps.pos[k * 3 + 2] - z0) / Math.max(z1 - z0, 1e-6));
      rgb[q * 3] = c[0]; rgb[q * 3 + 1] = c[1]; rgb[q * 3 + 2] = c[2];
    }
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
    const img = c.createImageData(W, H), d = img.data;
    const scale = 256 * 2 ** map.getZoom(), E = Math.PI * R;
    const o = map.getPixelBounds().min;
    if (!o) return;
    const r = this.size, mx = this.mx, my = this.my, rgb = this.rgb;
    // 【追加 0.769】断面の外の点は描かない (3D と同じ点)。0.766 までは断面を見ず、板の外の点まで地図に出した (0.680 のレビューの点群地図の断面表示)
    const cl = this.clip && this.clip.axis >= 0 ? this.clip : null, pos = this.ps.pos, idx = this.idx;
    for (let q = 0; q < mx.length; q++) {
      if (cl) { const v = pos[idx[q] * 3 + cl.axis]; if (v < cl.lo || v > cl.hi) continue; }
      const px = Math.round((mx[q] + E) / (2 * E) * scale - o.x), py = Math.round((E - my[q]) / (2 * E) * scale - o.y);
      if (px < 0 || py < 0 || px + r > W || py + r > H) continue;
      for (let dy = 0; dy < r; dy++) for (let dx = 0; dx < r; dx++) {
        const a = ((py + dy) * W + px + dx) * 4;
        d[a] = rgb[q * 3]; d[a + 1] = rgb[q * 3 + 1]; d[a + 2] = rgb[q * 3 + 2]; d[a + 3] = 255;
      }
    }
    c.putImageData(img, 0, 0);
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
