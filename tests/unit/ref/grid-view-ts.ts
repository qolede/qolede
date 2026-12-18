// 【追加 0.9701】0.9692 までの TypeScript の段彩 (gridShade) と 3D の網 (gridMesh) (src/app/formats/geo/grid-view.ts) を凍結したもの。
// wasm-kernels-9701.test.ts が新しい版 (rust/kernels の grid.rs) と比べる。import の置き場以外そのまま。
import type { GlTin } from '../../../src/app/formats/landxml/landxml-gl';
import type { GridData } from './grid-read-ts';

// ---- 色・陰影 (DOM に触れない。試験から呼ぶ) ----
const STOPS: [number, number, number, number][] = [
  [0.00, 46, 120, 70], [0.20, 110, 170, 85], [0.40, 200, 210, 120], [0.60, 225, 190, 110], [0.80, 170, 120, 80], [1.00, 245, 242, 238]
];
function rampColor(t: number): [number, number, number] {
  if (!(t > 0)) t = 0; else if (t > 1) t = 1;
  for (let i = 1; i < STOPS.length; i++) {
    const b = STOPS[i];
    if (t <= b[0]) {
      const a = STOPS[i - 1], k = (t - a[0]) / (b[0] - a[0]);
      return [a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k, a[3] + (b[3] - a[3]) * k];
    }
  }
  const l = STOPS[STOPS.length - 1];
  return [l[1], l[2], l[3]];
}
/** 升の東西・南北の長さ (m)。経緯度は格子の真ん中の緯度で見積もる */
export function cellMeters(g: GridData): [number, number] {
  const ax = Math.hypot(g.aff.a, g.aff.d), ay = Math.hypot(g.aff.b, g.aff.e);
  if (g.crs.kind !== 'geo') return [ax, ay];
  const lat = (g.aff.f + g.aff.e * g.ny / 2) * Math.PI / 180;
  return [ax * 111320 * Math.cos(lat), ay * 110574];
}
/** 等高線の間隔のきりのよい値 (範囲を 15〜40 ほどに分ける) */
export function niceStep(range: number): number {
  if (!(range > 0)) return 1;
  const raw = range / 25, p = 10 ** Math.floor(Math.log10(raw)), m = raw / p;
  return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * p;
}
export interface ShadeOpts { lo: number; hi: number; shade: boolean; contour: number; stride: number }
/** 段彩の画像 (RGBA)。stride 升に 1 画素。値なしは透明 */
export function gridShade(g: GridData, o: ShadeOpts): { w: number; h: number; rgba: Uint8ClampedArray } {
  const s = Math.max(1, Math.floor(o.stride));
  const w = Math.ceil(g.nx / s), h = Math.ceil(g.ny / s);
  const rgba = new Uint8ClampedArray(w * h * 4);
  const { nx, z } = g;
  // 間引いた格子 (s 個に 1 つ) の (u, v) の高さ (端は最後の格子)
  const at = (u: number, v: number) => z[Math.min(g.ny - 1, v * s) * nx + Math.min(nx - 1, u * s)];
  const span = o.hi - o.lo || 1;
  const [mx, my] = cellMeters(g);
  const ex = 2 * mx * s, ey = 2 * my * s;
  // 光: 北西から、高さ 45°
  const lx = -Math.SQRT1_2 * Math.SQRT1_2, ly = Math.SQRT1_2 * Math.SQRT1_2, lz = Math.SQRT1_2;
  for (let v = 0; v < h; v++) {
    for (let u = 0; u < w; u++) {
      const c = at(u, v), p = (v * w + u) * 4;
      if (c !== c) continue;
      let [r, gg, b] = rampColor((c - o.lo) / span);
      if (o.shade) {
        let zl = at(Math.max(0, u - 1), v), zr = at(Math.min(w - 1, u + 1), v), zu = at(u, Math.max(0, v - 1)), zd = at(u, Math.min(h - 1, v + 1));
        if (zl !== zl) zl = c; if (zr !== zr) zr = c; if (zu !== zu) zu = c; if (zd !== zd) zd = c;
        // 法線 (東 x・北 y・上 z)。v は南へ増える
        const nxv = -(zr - zl) / ex, nyv = (zd - zu) / ey;   // 画面の y は南向き。北 (zu) が高いと北向きの面 (光の当たらない側)
        const k = (nxv * lx + nyv * ly + lz) / Math.sqrt(nxv * nxv + nyv * nyv + 1);
        const f = 0.45 + 0.65 * Math.max(0, k);
        r *= f; gg *= f; b *= f;
      }
      if (o.contour > 0) {
        const band = Math.floor(c / o.contour);
        const cr = u + 1 < w ? at(u + 1, v) : c, cd = v + 1 < h ? at(u, v + 1) : c;
        if ((cr === cr && Math.floor(cr / o.contour) !== band) || (cd === cd && Math.floor(cd / o.contour) !== band)) { r *= 0.45; gg *= 0.4; b *= 0.35; }
      }
      rgba[p] = r; rgba[p + 1] = gg; rgba[p + 2] = b; rgba[p + 3] = 255;
    }
  }
  return { w, h, rgba };
}
/** 座標 (x 東, y 北) の升の値 (外・値なしは null。回転の無い格子) */
export function gridSample(g: GridData, x: number, y: number): number | null {
  const u = Math.floor((x - g.aff.c) / g.aff.a), v = Math.floor((y - g.aff.f) / g.aff.e);
  if (!(u >= 0 && v >= 0 && u < g.nx && v < g.ny)) return null;
  const c = g.z[v * g.nx + u];
  return c === c ? c : null;
}
/** 3D の面 (升の中心を頂点に、4 隅の値がそろう升を 2 つの三角形に)。頂点は (東 m, -(北 m), 高さ - 最低) */
export function gridMesh(g: GridData, stride: number): { tin: GlTin; w: number; h: number } {
  const s = Math.max(1, Math.floor(stride));
  const w = Math.ceil(g.nx / s), h = Math.ceil(g.ny / s);
  const [mx, my] = cellMeters(g);
  const pos = new Float32Array(w * h * 3);
  const zb = g.zmin === g.zmin ? g.zmin : 0;
  const val = (u: number, v: number) => g.z[Math.min(g.ny - 1, v * s) * g.nx + Math.min(g.nx - 1, u * s)];
  for (let v = 0; v < h; v++) for (let u = 0; u < w; u++) {
    const p = (v * w + u) * 3, c = val(u, v);
    pos[p] = (u * s + 0.5) * mx; pos[p + 1] = (v * s + 0.5) * my; pos[p + 2] = c === c ? c - zb : 0;
  }
  const idx: number[] = [];
  let tris = 0;
  const ok = (u: number, v: number) => { const c = val(u, v); return c === c; };
  const out = new Uint32Array(Math.max(0, (w - 1) * (h - 1) * 6));
  for (let v = 0; v + 1 < h; v++) for (let u = 0; u + 1 < w; u++) {
    const a = v * w + u, b = a + 1, c = a + w, d = c + 1;
    const oa = ok(u, v), ob = ok(u + 1, v), oc = ok(u, v + 1), od = ok(u + 1, v + 1);
    if (oa && ob && oc) { out[tris * 3] = a; out[tris * 3 + 1] = b; out[tris * 3 + 2] = c; tris++; }
    if (ob && od && oc) { out[tris * 3] = b; out[tris * 3 + 1] = d; out[tris * 3 + 2] = c; tris++; }
  }
  void idx;
  const zr = g.zmax === g.zmax ? Math.max(g.zmax - zb, 1e-6) : 1;
  return { tin: { pos, idx: out.subarray(0, tris * 3), zmin: 0, zmax: zr, nPts: w * h, nTri: tris }, w, h };
}

