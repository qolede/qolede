// 点群の道具の煙試験 (point-tools-smoke) の見本をその場で作る (0.1071〜)。リポジトリには見本のファイルを入れない。
//   site.las: 第 9 系 (EPSG:6677) の 200 m × 150 m。地表 (2)・道路 (11)・建物 (6)・木 (5)・ノイズ (7)。色・強度つき (点形式 3)
const X0 = -12000, Y0 = -36000;   // 東 (LAS の x)・北 (LAS の y)

/** 決まった並びの疑似乱数 (毎回同じ見本にする) */
function rng(seed) { let x = seed >>> 0 || 1; return () => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; }; }

export const ground = (e, n) => 30 + (n - Y0) * 0.04 + 1.5 * Math.sin((e - X0) / 23) * Math.cos((n - Y0) / 17);

/** LAS 1.2 (点形式 3) を作る。pts は [x, y, z, 強度, 分類, r, g, b] */
export function lasBytes(pts, epsg = 6677) {
  const vlrLen = 8 * 2 * 2;   // GeoKey の見出し 4 つ + 鍵 1 つ (u16 × 8)
  const off = 227 + 54 + vlrLen, rec = 34, n = pts.length;
  const buf = new ArrayBuffer(off + n * rec), dv = new DataView(buf), u8 = new Uint8Array(buf);
  const str = (at, s, len) => { for (let i = 0; i < len; i++) u8[at + i] = i < s.length ? s.charCodeAt(i) : 0; };
  let mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (const p of pts) for (let a = 0; a < 3; a++) { mn[a] = Math.min(mn[a], p[a]); mx[a] = Math.max(mx[a], p[a]); }
  str(0, 'LASF', 4);
  u8[24] = 1; u8[25] = 2;
  str(26, 'QOLEDE TEST', 32); str(58, 'point-tools-samples', 32);
  dv.setUint16(94, 227, true); dv.setUint32(96, off, true); dv.setUint32(100, 1, true);
  u8[104] = 3; dv.setUint16(105, rec, true); dv.setUint32(107, n, true);
  dv.setUint32(111, n, true);
  const scale = 0.001, org = [Math.floor(mn[0]), Math.floor(mn[1]), 0];
  for (let a = 0; a < 3; a++) { dv.setFloat64(131 + a * 8, scale, true); dv.setFloat64(155 + a * 8, org[a], true); }
  dv.setFloat64(179, mx[0], true); dv.setFloat64(187, mn[0], true); dv.setFloat64(195, mx[1], true); dv.setFloat64(203, mn[1], true); dv.setFloat64(211, mx[2], true); dv.setFloat64(219, mn[2], true);
  // GeoKeyDirectory
  str(229, 'LASF_Projection', 16); dv.setUint16(245, 34735, true); dv.setUint16(247, vlrLen, true); str(249, 'GeoKeyDirectoryTag', 32);
  const keys = [1, 1, 0, 1, 3072, 0, 1, epsg];
  keys.forEach((k, i) => dv.setUint16(281 + i * 2, k, true));
  for (let i = 0; i < n; i++) {
    const p = pts[i], o = off + i * rec;
    for (let a = 0; a < 3; a++) dv.setInt32(o + a * 4, Math.round((p[a] - org[a]) / scale), true);
    dv.setUint16(o + 12, p[3], true); u8[o + 14] = 0x11; u8[o + 15] = p[4];
    dv.setUint16(o + 28, p[5] * 257, true); dv.setUint16(o + 30, p[6] * 257, true); dv.setUint16(o + 32, p[7] * 257, true);
  }
  return new Uint8Array(buf);
}

export function sitePoints(seed = 7) {
  const r = rng(seed), pts = [];
  // 地表 (0.5 m 間隔に少し揺らす)。道路は東西の帯
  for (let n = Y0; n < Y0 + 150; n += 0.5) for (let e = X0; e < X0 + 200; e += 0.5) {
    const x = e + (r() - 0.5) * 0.4, y = n + (r() - 0.5) * 0.4, z = ground(x, y) + (r() - 0.5) * 0.03;
    const road = Math.abs(y - (Y0 + 40)) < 4;
    const g = road ? 95 + r() * 20 : 110 + r() * 40;
    pts.push(road ? [x, y, z, 2400 + r() * 600, 11, g, g, g + 5] : [x, y, z, 900 + r() * 900, 2, g * 0.9, g, g * 0.6]);
  }
  // 建物 2 棟 (屋根と壁)
  for (const [e0, n0, w, d, h] of [[X0 + 60, Y0 + 80, 24, 16, 8], [X0 + 130, Y0 + 95, 18, 26, 12]]) {
    const base = ground(e0, n0);
    for (let x = e0; x <= e0 + w; x += 0.5) for (let y = n0; y <= n0 + d; y += 0.5) pts.push([x, y, base + h + (r() - 0.5) * 0.02, 1800, 6, 170, 80, 70]);
    for (let zz = 0; zz <= h; zz += 0.5) for (let t = 0; t <= 2 * (w + d); t += 0.5) {
      const [x, y] = t < w ? [e0 + t, n0] : t < w + d ? [e0 + w, n0 + t - w] : t < 2 * w + d ? [e0 + 2 * w + d - t, n0 + d] : [e0, n0 + 2 * (w + d) - t];
      pts.push([x, y, base + zz, 1500, 6, 200, 190, 180]);
    }
  }
  // 木 (円すい) 30 本
  for (let k = 0; k < 30; k++) {
    const e0 = X0 + 10 + r() * 180, n0 = Y0 + 55 + r() * 90, h = 6 + r() * 6, base = ground(e0, n0);
    for (let j = 0; j < 500; j++) {
      const t = r(), a = r() * Math.PI * 2, rad = (1 - t) * h * 0.3;
      pts.push([e0 + Math.cos(a) * rad, n0 + Math.sin(a) * rad, base + 2 + t * h, 600 + r() * 400, 5, 40, 110 + r() * 60, 40]);
    }
  }
  // ノイズ (空中の飛び点)
  for (let k = 0; k < 400; k++) pts.push([X0 + r() * 200, Y0 + r() * 150, 80 + r() * 40, 300, 7, 255, 0, 255]);
  return pts;
}

export function makeSamples() {
  return { 'site.las': lasBytes(sitePoints()) };
}
