// 【追加 0.9191】凍結: 点群の画面の操作を rust/kernels (pts_view.rs) に移す前の TypeScript (0.8521 のまま)。
//   point-crop.ts (切り出しと書き出し)・point-grid.ts (格子)・point-profile.ts の extractBand と bandCsv (断面の帯) はそのまま、
//   point-view.ts の shownTest・pick の回り・countKept・applyCrop は PointView の欄を引数にした関数にして写した (中身は同じ)。
// 試験 wasm-kernels-9191 が今の関数と結果を比べる。直さない。
import { POINT_RASTER_CELLS } from '../../../src/common/limits';
import type { GridCrs, GridData } from '../../../src/app/formats/geo/grid-read';
import type { PointSet } from '../../../src/app/formats/points/point-read';

// ---- point-crop.ts ----
const CSV_PART_ROWS = 1e5;   // CSV を 10 万行ずつ文字にする

/** 点 (x, y) が多角形 (x0, y0, x1, y1, …) の内か (偶奇の規則) */
export function insidePolygon(x: number, y: number, poly: ArrayLike<number>): boolean {
  let inside = false;
  const n = poly.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = poly[i * 2], yi = poly[i * 2 + 1], xj = poly[j * 2], yj = poly[j * 2 + 1];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * 画面の多角形 poly (画面の左上からの画素。x0, y0, x1, y1, …) の内に写る点を 1、外を 0 にする。
 * vp は描いたときの行列 (列優先)、W・H は画面の大きさ、swap は X↔Y。カメラの後ろの点は外
 */
export function polygonMask(pos: Float32Array, n: number, vp: ArrayLike<number>, swap: boolean, W: number, H: number, poly: ArrayLike<number>): Uint8Array {
  const out = new Uint8Array(n);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let k = 0; k < poly.length; k += 2) { x0 = Math.min(x0, poly[k]); x1 = Math.max(x1, poly[k]); y0 = Math.min(y0, poly[k + 1]); y1 = Math.max(y1, poly[k + 1]); }
  if (poly.length < 6) return out;
  for (let i = 0; i < n; i++) {
    let x = pos[i * 3], y = pos[i * 3 + 1];
    const z = pos[i * 3 + 2];
    if (swap) { const t = x; x = y; y = t; }
    const w = vp[3] * x + vp[7] * y + vp[11] * z + vp[15];
    if (w <= 0) continue;
    const sx = ((vp[0] * x + vp[4] * y + vp[8] * z + vp[12]) / w * 0.5 + 0.5) * W;
    const sy = (0.5 - (vp[1] * x + vp[5] * y + vp[9] * z + vp[13]) / w * 0.5) * H;
    if (sx < x0 || sx > x1 || sy < y0 || sy > y1) continue;
    if (insidePolygon(sx, sy, poly)) out[i] = 1;
  }
  return out;
}

/** EPSG の番号 ('EPSG:6677' か WKT の一番外の識別子)。無ければ 0 */
export function epsgOf(cs: string | undefined, wktRoot: (w: string) => string): number {
  if (!cs) return 0;
  const m = /^EPSG:(\d{4,5})$/i.exec(cs.trim());
  if (m) return Number(m[1]);
  const r = wktRoot(cs);
  return r ? Number(r) : 0;
}

/**
 * 点を LAS 1.2 に書く。use(i) が true の点だけ。色があれば点形式 2 (RGB)、無ければ 0。
 * 座標は 1 mm 刻み (尺度 0.001)、ずらしは点群の原点。epsg があれば GeoKeyDirectory の VLR に投影座標系の番号を入れる
 */
export function lasBytes(ps: PointSet, use: (i: number) => boolean, epsg = 0): Uint8Array<ArrayBuffer> {
  let cnt = 0;
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  const pos = ps.pos, org = ps.org;
  for (let i = 0; i < ps.n; i++) {
    if (!use(i)) continue;
    cnt++;
    for (let a = 0; a < 3; a++) { const v = pos[i * 3 + a] + org[a]; if (v < mn[a]) mn[a] = v; if (v > mx[a]) mx[a] = v; }
  }
  if (!cnt) for (let a = 0; a < 3; a++) { mn[a] = mx[a] = org[a]; }
  const fmt = ps.col ? 2 : 0, rec = fmt === 2 ? 26 : 20;
  const vlrLen = epsg ? 8 * 2 * 2 : 0, vlr = epsg ? 54 + vlrLen : 0;
  const off = 227 + vlr;
  const buf = new ArrayBuffer(off + cnt * rec), dv = new DataView(buf), u8 = new Uint8Array(buf);
  const str = (at: number, s: string, len: number) => { for (let i = 0; i < len; i++) u8[at + i] = i < s.length ? s.charCodeAt(i) & 0x7f : 0; };
  str(0, 'LASF', 4);
  u8[24] = 1; u8[25] = 2;
  str(26, 'Qolede', 32); str(58, 'Qolede point cloud export', 32);
  const now = new Date(), doy = Math.floor((Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - Date.UTC(now.getUTCFullYear(), 0, 1)) / 86400000) + 1;
  dv.setUint16(90, doy, true); dv.setUint16(92, now.getUTCFullYear(), true);
  dv.setUint16(94, 227, true); dv.setUint32(96, off, true); dv.setUint32(100, epsg ? 1 : 0, true);
  u8[104] = fmt; dv.setUint16(105, rec, true); dv.setUint32(107, cnt, true); dv.setUint32(111, cnt, true);
  const scale = 0.001;
  for (let a = 0; a < 3; a++) { dv.setFloat64(131 + a * 8, scale, true); dv.setFloat64(155 + a * 8, org[a], true); }
  dv.setFloat64(179, mx[0], true); dv.setFloat64(187, mn[0], true); dv.setFloat64(195, mx[1], true);
  dv.setFloat64(203, mn[1], true); dv.setFloat64(211, mx[2], true); dv.setFloat64(219, mn[2], true);
  if (epsg) {
    str(229, 'LASF_Projection', 16); dv.setUint16(245, 34735, true); dv.setUint16(247, vlrLen, true); str(249, 'GeoKeyDirectoryTag', 32);
    // 見出し (版 1・1・0・鍵の数 1) と ProjectedCSTypeGeoKey (3072)
    [1, 1, 0, 1, 3072, 0, 1, epsg].forEach((k, i) => dv.setUint16(281 + i * 2, k, true));
  }
  const col = ps.col, inten = ps.inten, cls = ps.cls;
  let o = off;
  for (let i = 0; i < ps.n; i++) {
    if (!use(i)) continue;
    // 原点からの差を 1 mm 刻みの整数に (ずらしは原点なので、そのまま割る)
    for (let a = 0; a < 3; a++) dv.setInt32(o + a * 4, Math.round(pos[i * 3 + a] / scale), true);
    dv.setUint16(o + 12, inten ? Math.round(Math.max(0, Math.min(1, inten[i])) * 65535) : 0, true);
    u8[o + 14] = 0x09;   // 1 回目の反射・反射は 1 回
    u8[o + 15] = cls ? (cls[i] > 31 ? 1 : cls[i]) : 1;   // 点形式 0〜5 の分類は 5 ビット (32 以上は「未分類」の 1 に)
    if (fmt === 2 && col) { dv.setUint16(o + 20, col[i * 3] * 257, true); dv.setUint16(o + 22, col[i * 3 + 1] * 257, true); dv.setUint16(o + 24, col[i * 3 + 2] * 257, true); }
    o += rec;
  }
  return u8;
}

/**
 * 点を CSV に (見出しの行つき、改行は CRLF)。diff があれば「差」の列 (比べられない点は空)。
 * 数百万行になるので、10 万行ずつの文字の並び (Blob にそのまま渡す) で返す
 */
export function pointsCsv(ps: PointSet, use: (i: number) => boolean, unit: string, diff?: Float32Array | null, noDiff?: (d: number) => boolean): string[] {
  const head = ['x (' + unit + ')', 'y (' + unit + ')', 'z (' + unit + ')'];
  if (ps.inten) head.push('強度 (0〜1)');
  if (ps.cls) head.push('分類');
  if (ps.col) head.push('R', 'G', 'B');
  if (diff) head.push('差 (' + unit + ')');
  const parts: string[] = [];
  let rows: string[] = [head.join(',')];
  const f3 = (v: number) => (Math.round(v * 1000) / 1000).toFixed(3);
  for (let i = 0; i < ps.n; i++) {
    if (!use(i)) continue;
    const r = [f3(ps.pos[i * 3] + ps.org[0]), f3(ps.pos[i * 3 + 1] + ps.org[1]), f3(ps.pos[i * 3 + 2] + ps.org[2])];
    if (ps.inten) r.push(String(Math.round(ps.inten[i] * 10000) / 10000));
    if (ps.cls) r.push(String(ps.cls[i]));
    if (ps.col) r.push(String(ps.col[i * 3]), String(ps.col[i * 3 + 1]), String(ps.col[i * 3 + 2]));
    if (diff) r.push(noDiff && noDiff(diff[i]) ? '' : f3(diff[i]));
    rows.push(r.join(','));
    if (rows.length >= CSV_PART_ROWS) { parts.push(rows.join('\r\n') + '\r\n'); rows = []; }
  }
  if (rows.length) parts.push(rows.join('\r\n') + '\r\n');
  return parts;
}

// ---- point-grid.ts ----
export type GridStat = 'mean' | 'min' | 'max';
export const GRID_STAT_LABEL: Record<GridStat, string> = { mean: '平均', min: '最低 (地表に近い)', max: '最高 (上面)' };

// 【変更 0.1513】EPSG から系の番号を出す zoneOfEpsg は geo/plane-coords のものを使う。0.1512 まではここにも別の zoneOfEpsg があり、
// JGD2011・JGD2000 だけを見て、JGD2024 の複合の座標系 (0.1107 で plane-coords に足した) と旧日本測地系の番号を知らなかった

/**
 * 点群を格子にする。use(i) の点だけ。swap なら点の x を北・y を東として扱う (測量の X=北・Y=東)。
 * 升が多すぎるときは升を 2 倍ずつ大きくする (使った大きさは aff.a)
 */
export function cloudToGrid(ps: PointSet, cell: number, stat: GridStat, use: ((i: number) => boolean) | null, swap: boolean, crs: GridCrs, maxCells = POINT_RASTER_CELLS): GridData | null {
  const pos = ps.pos, n = ps.n, org = ps.org;
  const ex = swap ? 1 : 0, ny_ = swap ? 0 : 1;   // 東・北の成分
  let e0 = Infinity, n0 = Infinity, e1 = -Infinity, n1 = -Infinity, cnt = 0;
  for (let i = 0; i < n; i++) {
    if (use && !use(i)) continue;
    const e = pos[i * 3 + ex] + org[ex], no = pos[i * 3 + ny_] + org[ny_];
    if (e < e0) e0 = e; if (e > e1) e1 = e; if (no < n0) n0 = no; if (no > n1) n1 = no;
    cnt++;
  }
  if (!cnt) return null;
  let i0 = 0, j1 = 0, nx = 0, nyy = 0;
  for (;;) {
    i0 = Math.floor(e0 / cell); const i1 = Math.floor(e1 / cell);
    const j0 = Math.floor(n0 / cell); j1 = Math.floor(n1 / cell);
    nx = i1 - i0 + 1; nyy = j1 - j0 + 1;
    if (nx * nyy <= maxCells) break;
    cell *= 2;
  }
  const NC = nx * nyy, acc = new Float64Array(NC), num = new Uint32Array(NC);
  if (stat === 'min') acc.fill(Infinity); else if (stat === 'max') acc.fill(-Infinity);
  for (let i = 0; i < n; i++) {
    if (use && !use(i)) continue;
    const e = pos[i * 3 + ex] + org[ex], no = pos[i * 3 + ny_] + org[ny_], z = pos[i * 3 + 2] + org[2];
    const c = (j1 - Math.floor(no / cell)) * nx + (Math.floor(e / cell) - i0);   // 行 0 が北
    num[c]++;
    if (stat === 'mean') acc[c] += z; else if (stat === 'min') { if (z < acc[c]) acc[c] = z; } else if (z > acc[c]) acc[c] = z;
  }
  const z = new Float32Array(NC).fill(NaN);
  for (let c = 0; c < NC; c++) if (num[c]) z[c] = stat === 'mean' ? acc[c] / num[c] : acc[c];
  // 1 升の穴を周りで埋める
  let filled = 0;
  const z2 = z.slice();
  for (let r = 0; r < nyy; r++) for (let q = 0; q < nx; q++) {
    const c = r * nx + q;
    if (num[c]) continue;
    let s = 0, k = 0;
    for (let b = r - 1; b <= r + 1; b++) for (let a = q - 1; a <= q + 1; a++) {
      if (a < 0 || b < 0 || a >= nx || b >= nyy || (a === q && b === r)) continue;
      const v = z[b * nx + a];
      if (v === v) { s += v; k++; }
    }
    if (k >= 5) { z2[c] = s / k; filled++; }   // 周りの大半に値があるときだけ (縁の外へは広げない)
  }
  let lo = Infinity, hi = -Infinity, valid = 0;
  for (let c = 0; c < NC; c++) { const v = z2[c]; if (v === v) { valid++; if (v < lo) lo = v; if (v > hi) hi = v; } }
  const notes = ['点群 ' + cnt.toLocaleString('ja-JP') + ' 点から、' + cell + ' m の升ごとの' + GRID_STAT_LABEL[stat] + 'の高さで作った格子です' + (filled ? ' (点の無い升 ' + filled.toLocaleString('ja-JP') + ' 個は周りの升で埋めました)' : '')];
  return {
    nx, ny: nyy, z: z2, aff: { a: cell, b: 0, c: i0 * cell, d: 0, e: -cell, f: (j1 + 1) * cell }, crs,
    zmin: valid ? lo : NaN, zmax: valid ? hi : NaN, valid, format: '点群から作った格子 (' + GRID_STAT_LABEL[stat] + ')', notes,
    meta: [['升の大きさ', cell + ' m'], ['列 × 行', nx + ' × ' + nyy], ['もとの点', cnt.toLocaleString('ja-JP') + ' 点'], ['升の高さ', GRID_STAT_LABEL[stat]], ['埋めた升', filled.toLocaleString('ja-JP')]]
  };
}

/** 格子を ESRI ASCII グリッドに (値なしは −9999)。行ごとの文字の並びで返す (Blob にそのまま渡す) */
export function gridAsc(g: GridData): string[] {
  const cell = g.aff.a, xll = g.aff.c, yll = g.aff.f - g.ny * cell;
  const f = (v: number) => String(Math.round(v * 1000) / 1000);
  const out = ['ncols ' + g.nx + '\r\nnrows ' + g.ny + '\r\nxllcorner ' + f(xll) + '\r\nyllcorner ' + f(yll) + '\r\ncellsize ' + f(cell) + '\r\nNODATA_value -9999\r\n'];
  for (let r = 0; r < g.ny; r++) {
    const row: string[] = [];
    for (let q = 0; q < g.nx; q++) { const v = g.z[r * g.nx + q]; row.push(v === v ? f(v) : '-9999'); }
    out.push(row.join(' ') + '\r\n');
  }
  return out;
}

// ---- point-profile.ts ----
export interface Band {
  n: number;
  t: Float32Array;        // A からの距離 (線に沿って、水平)
  z: Float32Array;        // 高さ (原点からの差)
  off: Float32Array;      // 線からの横のずれ (左が正)
  idx: Uint32Array;       // 点の番号
}

/**
 * 線 a → b (原点からの差の x, y) に沿った、幅 width (線から左右に width / 2 ずつ) の帯の点を取り出す。
 * 線の両端より外の点は入れない。shown が false を返す点 (隠した分類など) は入れない
 */
export function extractBand(pos: Float32Array, n: number, a: number[], b: number[], width: number, shown?: ((i: number) => boolean) | null): Band {
  const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy);
  const empty: Band = { n: 0, t: new Float32Array(0), z: new Float32Array(0), off: new Float32Array(0), idx: new Uint32Array(0) };
  if (!(L > 0) || !(width > 0)) return empty;
  const ux = dx / L, uy = dy / L, hw = width / 2;
  // 先に数えてから入れる (配列を伸ばさない)
  let cnt = 0;
  for (let i = 0; i < n; i++) {
    const rx = pos[i * 3] - a[0], ry = pos[i * 3 + 1] - a[1];
    const t = rx * ux + ry * uy;
    if (t < 0 || t > L) continue;
    const o = -rx * uy + ry * ux;
    if (o < -hw || o > hw) continue;
    if (shown && !shown(i)) continue;
    cnt++;
  }
  const out: Band = { n: cnt, t: new Float32Array(cnt), z: new Float32Array(cnt), off: new Float32Array(cnt), idx: new Uint32Array(cnt) };
  let k = 0;
  for (let i = 0; i < n && k < cnt; i++) {
    const rx = pos[i * 3] - a[0], ry = pos[i * 3 + 1] - a[1];
    const t = rx * ux + ry * uy;
    if (t < 0 || t > L) continue;
    const o = -rx * uy + ry * ux;
    if (o < -hw || o > hw) continue;
    if (shown && !shown(i)) continue;
    out.t[k] = t; out.z[k] = pos[i * 3 + 2]; out.off[k] = o; out.idx[k] = i; k++;
  }
  return out;
}

/** 帯の点の CSV (A からの距離・高さ・座標・線からのずれ)。org を足して座標にする */
export function bandCsv(band: Band, pos: Float32Array, org: number[], unit: string): string {
  const rows = ['A からの距離 (' + unit + '),高さ (' + unit + '),x,y,z,線からのずれ (' + unit + '、左が正)'];
  // 距離の順に並べる
  const order = Array.from({ length: band.n }, (_, k) => k).sort((p, q) => band.t[p] - band.t[q]);
  for (const k of order) {
    const i = band.idx[k];
    rows.push([band.t[k].toFixed(3), (band.z[k] + org[2]).toFixed(3), (pos[i * 3] + org[0]).toFixed(3), (pos[i * 3 + 1] + org[1]).toFixed(3), (pos[i * 3 + 2] + org[2]).toFixed(3), band.off[k].toFixed(3)].join(','));
  }
  return rows.join('\r\n') + '\r\n';
}


// ---- point-view.ts (PointView の欄を引数に) ----
/** shownTest: 描いている点か。隠した分類も範囲の外を隠すことも無ければ null */
export function shownTest(ps: PointSet, hid: Set<number>, byRange: boolean, lo: number, hi: number, height: boolean, keep: Uint8Array | null): ((i: number) => boolean) | null {
  const cls = ps.cls;
  if (!hid.size && !byRange && !keep) return null;
  const pos = ps.pos, inten = ps.inten, oz = ps.org[2];
  const c0 = hid.has(0);
  return (i: number) => {
    if (keep && !keep[i]) return false;
    if (hid.size && (cls ? hid.has(cls[i]) : c0)) return false;
    if (byRange) { const v = height ? pos[i * 3 + 2] + oz : inten ? inten[i] : 0.5; if (v < lo || v > hi) return false; }
    return true;
  };
}
/** pick の点を探す回り (vp・W・H・px・py・cl・ca・size・swap は PointView から) */
export function pickIndex(ps: PointSet, vp: ArrayLike<number>, W: number, H: number, px: number, py: number, cl: [number, number], ca: number, size: number, swap: boolean, shown: ((i: number) => boolean) | null): number {
  const R2 = 14 * 14;
  const hit = Math.max(1, size) / 2 + 1, H2 = hit * hit;
  let best = -1, bw = Infinity, bd = Infinity, under = false;
  const pos = ps.pos;
  for (let i = 0; i < ps.n; i++) {
    let x = pos[i * 3], y = pos[i * 3 + 1];
    const z = pos[i * 3 + 2];
    if (ca >= 0) { const v = ca === 0 ? x : ca === 1 ? y : z; if (v < cl[0] || v > cl[1]) continue; }
    if (shown && !shown(i)) continue;
    if (swap) { const t = x; x = y; y = t; }
    const w = vp[3] * x + vp[7] * y + vp[11] * z + vp[15];
    if (w <= 0) continue;
    const zc = vp[2] * x + vp[6] * y + vp[10] * z + vp[14];
    if (zc < -w || zc > w) continue;
    const sx = (vp[0] * x + vp[4] * y + vp[8] * z + vp[12]) / w, sy = (vp[1] * x + vp[5] * y + vp[9] * z + vp[13]) / w;
    const dx = (sx * 0.5 + 0.5) * W - px, dy = (0.5 - sy * 0.5) * H - py;
    const d2 = dx * dx + dy * dy;
    if (d2 > R2) continue;
    if (d2 <= H2) {
      if (!under || w < bw) { under = true; bw = w; best = i; }
    } else if (!under && (d2 < bd || (d2 === bd && w < bw))) { bd = d2; bw = w; best = i; }
  }
  return best;
}
export function countKept(n: number, keep: Uint8Array | null, use?: ((i: number) => boolean) | null): number {
  let k = 0;
  for (let i = 0; i < n; i++) if ((!keep || keep[i]) && (!use || use(i))) k++;
  return k;
}
export function applyCrop(ps: PointSet, vp: Float32Array, swap: boolean, W: number, H: number, poly: number[], keep0: Uint8Array | null, inside: boolean): Uint8Array {
  const m = polygonMask(ps.pos, ps.n, vp, swap, W, H, poly);
  const keep = keep0 || new Uint8Array(ps.n).fill(1);
  const want = inside ? 1 : 0;
  for (let i = 0; i < ps.n; i++) if (m[i] !== want) keep[i] = 0;
  return keep;
}
