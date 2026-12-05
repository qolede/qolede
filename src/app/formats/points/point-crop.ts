// =================================================================================================
// 【追加 0.1076】点群の切り出しと書き出し (作者の依頼「CloudCompare のような機能を」の 6 本目)
//   ・polygonMask: 画面に描いた多角形 (画面の座標) の内側に写る点を選ぶ (今の見る向きで。どの向きからでも切れる)
//   ・lasBytes: 点を LAS 1.2 (点形式 0 か、色があれば 2) に書く。座標は 1 mm 刻み、原点は点群の原点
//   ・pointsCsv: 点を CSV (x, y, z、あれば強度・分類・色・比べた差) に書く
// 点の位置は PointSet と同じ「原点からの差」。画面の部品は読まない。
// =================================================================================================
import type { PointSet } from './point-read';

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
