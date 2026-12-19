// 【追加 0.10871】0.10863 までの src/common/geom-thumb.ts の控え (中身はそのまま)。今の描き手は rust/kernels の geom_thumb.rs
// =================================================================================================
// 【追加 0.2241】3D の形 (STEP・IGES・BREP・3D メッシュ) と点群を、一覧の縮小画像の画素に描く (z バッファーの小さな描き手)。
//   ・WebGL を使わない。一覧のタイルは数が多く、タイルごとに WebGL の文脈を作るとブラウザーの上限 (16 ほど) にすぐ届き、
//     描き終えた後も GPU の仕事を待って止まるため (0.2181 の縮小画像の canvas を CPU にしたのと同じ理由)。
//   ・画面の部品を読まない。STEP・3D メッシュの Worker (occt/worker・mesh/worker) の中で動き、形を本体へ戻さずに画素だけを返す
//     (形を本体へ戻すと、数百 MB の頂点を受け渡し、本体で捨てる手間がかかる)。点群は本体で描く (読み取りが本体にあるため)。
//   ・向き: 高さが z。右手前の上から見下ろす (方位 45 度・仰角 30 度) 平行投影。点群は真上から (平面図)。
//   ・頂点の形は occt/convert の StepBatch (1 つ 32 バイト: 位置 3f・法線 3f・色 4ub・部品の番号 1f)。面の明るさは三角形の向きで決める
//     (法線は使わない。裏返った面も同じ明るさにするため、向きの正負は見ない)。
// =================================================================================================

export interface ThumbPixels { w: number; h: number; rgba: Uint8ClampedArray }
export interface GeomBatchLike { data: ArrayBuffer; nV: number; idx: Uint32Array }

const VB = 32;   // 頂点 1 つのバイト数 (occt/convert の STEP_VERTEX_BYTES と同じ。試験で揃えを確かめる)
const AZ = Math.PI / 4, EL = Math.PI / 6;
const CA = Math.cos(AZ), SA = Math.sin(AZ), CE = Math.cos(EL), SE = Math.sin(EL);
// 光は見る人の左上の後ろから (画面の左上が明るい)。見る向きの座標 (右・上・奥) で
const L = (() => { const v = [-0.45, 0.75, -0.5], n = Math.hypot(v[0], v[1], v[2]); return [v[0] / n, v[1] / n, v[2] / n]; })();

/** (x, y, z) を見る向きの座標 (右 sx・上 sy・奥 d) に */
function view(x: number, y: number, z: number, out: Float64Array, o: number) {
  const xr = x * CA - y * SA, yr = x * SA + y * CA;
  out[o] = xr;
  out[o + 1] = yr * SE + z * CE;
  out[o + 2] = yr * CE - z * SE;
}

/** 3D の形を size × size の画素に描く。形が無ければ null。背景は白、形の外も白 */
export function renderGeomThumb(batches: GeomBatchLike[], size: number): ThumbPixels | null {
  // 1. 頂点を見る向きに直し、範囲を測る
  let lo0 = Infinity, lo1 = Infinity, hi0 = -Infinity, hi1 = -Infinity, any = false;
  const views: Float64Array[] = [];
  for (const b of batches) {
    const f = new Float32Array(b.data, 0, b.nV * (VB / 4));
    const v = new Float64Array(b.nV * 3);
    for (let i = 0; i < b.nV; i++) {
      const p = i * (VB / 4);
      const x = f[p], y = f[p + 1], z = f[p + 2];
      if (!(Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z))) { v[i * 3] = NaN; continue; }
      view(x, y, z, v, i * 3);
      const a = v[i * 3], c = v[i * 3 + 1];
      if (a < lo0) lo0 = a; if (a > hi0) hi0 = a;
      if (c < lo1) lo1 = c; if (c > hi1) hi1 = c;
      any = true;
    }
    views.push(v);
  }
  if (!any) return null;
  const S = Math.max(8, Math.round(size));
  const span = Math.max(hi0 - lo0, hi1 - lo1) || 1;
  const k = S * 0.9 / span;
  const ox = S / 2 - (lo0 + hi0) / 2 * k, oy = S / 2 + (lo1 + hi1) / 2 * k;
  const zb = new Float32Array(S * S).fill(Infinity);
  const rgba = new Uint8ClampedArray(S * S * 4).fill(255);
  let drew = 0;
  // 2. 三角形を z バッファーで塗る
  for (let bi = 0; bi < batches.length; bi++) {
    const b = batches[bi], v = views[bi], col = new Uint8Array(b.data), idx = b.idx;
    for (let t = 0; t + 2 < idx.length; t += 3) {
      const i0 = idx[t], i1 = idx[t + 1], i2 = idx[t + 2];
      if (i0 >= b.nV || i1 >= b.nV || i2 >= b.nV) continue;
      const ax = v[i0 * 3], ay = v[i0 * 3 + 1], az = v[i0 * 3 + 2];
      const bx = v[i1 * 3], by = v[i1 * 3 + 1], bz = v[i1 * 3 + 2];
      const cx = v[i2 * 3], cy = v[i2 * 3 + 1], cz = v[i2 * 3 + 2];
      if (ax !== ax || bx !== bx || cx !== cx) continue;
      // 面の向き (見る向きの座標で) と明るさ
      const ux = bx - ax, uy = by - ay, uz = bz - az, wx = cx - ax, wy = cy - ay, wz = cz - az;
      let nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
      const nl = Math.hypot(nx, ny, nz);
      let lum = 0.6;
      if (nl > 0) { nx /= nl; ny /= nl; nz /= nl; lum = 0.38 + 0.62 * Math.abs(nx * L[0] + ny * L[1] + nz * L[2]); }
      const c0 = i0 * VB + 24;
      // 暗い色 (多くの CAD の既定の黒を少し持ち上げたもの) は、陰が見えず黒い塊になるので、縮小画像では既定の灰色で塗る
      const dark = Math.max(col[c0], col[c0 + 1], col[c0 + 2]) < 90;
      const r = (dark ? 184 : col[c0]) * lum, g = (dark ? 189 : col[c0 + 1]) * lum, bl = (dark ? 199 : col[c0 + 2]) * lum;
      // 画面の座標 (y は下向き)
      const px0 = ox + ax * k, py0 = oy - ay * k, px1 = ox + bx * k, py1 = oy - by * k, px2 = ox + cx * k, py2 = oy - cy * k;
      const area = (px1 - px0) * (py2 - py0) - (px2 - px0) * (py1 - py0);
      let x0 = Math.max(0, Math.floor(Math.min(px0, px1, px2))), x1 = Math.min(S - 1, Math.ceil(Math.max(px0, px1, px2)));
      let y0 = Math.max(0, Math.floor(Math.min(py0, py1, py2))), y1 = Math.min(S - 1, Math.ceil(Math.max(py0, py1, py2)));
      if (x0 > x1 || y0 > y1) continue;
      if (Math.abs(area) < 0.5) {
        // 1 画素より小さい三角形 (細かい形・横から見た面): 重心の 1 画素だけ塗る (塗らないと細い部品が消える)
        const qx = Math.round((px0 + px1 + px2) / 3 - 0.5), qy = Math.round((py0 + py1 + py2) / 3 - 0.5);
        if (qx < 0 || qy < 0 || qx >= S || qy >= S) continue;
        const d = (az + bz + cz) / 3, q = qy * S + qx;
        if (d < zb[q]) { zb[q] = d; rgba[q * 4] = r; rgba[q * 4 + 1] = g; rgba[q * 4 + 2] = bl; drew++; }
        continue;
      }
      const inv = 1 / area;
      for (let y = y0; y <= y1; y++) {
        const sy = y + 0.5;
        for (let x = x0; x <= x1; x++) {
          const sx = x + 0.5;
          const w0 = ((px1 - sx) * (py2 - sy) - (px2 - sx) * (py1 - sy)) * inv;
          const w1 = ((px2 - sx) * (py0 - sy) - (px0 - sx) * (py2 - sy)) * inv;
          const w2 = 1 - w0 - w1;
          if (w0 < -1e-6 || w1 < -1e-6 || w2 < -1e-6) continue;
          const d = w0 * az + w1 * bz + w2 * cz, q = y * S + x;
          if (d >= zb[q]) continue;
          zb[q] = d;
          rgba[q * 4] = r; rgba[q * 4 + 1] = g; rgba[q * 4 + 2] = bl;
          drew++;
        }
      }
    }
  }
  if (!drew) return null;
  // 3. 形の縁に細い線 (奥行きの飛ぶ所と、形と背景の境)。白い背景の上で、明るい色の形が溶けないように
  const out = rgba.slice();
  const dk = span * k * 0.02;   // 奥行きの飛びとみなす差 (画面の大きさの 2 %)
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const q = y * S + x, d = zb[q];
    let edge = false;
    for (const [dx, dy] of [[1, 0], [0, 1], [-1, 0], [0, -1]] as const) {
      const xx = x + dx, yy = y + dy;
      if (xx < 0 || yy < 0 || xx >= S || yy >= S) continue;
      const e = zb[yy * S + xx];
      if (d === Infinity ? e !== Infinity : (e === Infinity ? false : Math.abs(e - d) * k > dk && e < d)) { edge = true; break; }
    }
    if (edge) { out[q * 4] = 70; out[q * 4 + 1] = 76; out[q * 4 + 2] = 86; }
  }
  return { w: S, h: S, rgba: out };
}

/**
 * 【追加 0.2261】Worker の中で、形を縮小画像の画素に描いて本体へ返す ({ok: true, thumb}。形が無ければ thumb: null)。
 * STEP の Worker (occt/worker) と 3D メッシュの Worker (mesh/worker) が分け合う (0.2241 は同じ 3 行が両方にあった)
 */
export function postGeomThumb(batches: GeomBatchLike[], size: number) {
  const px = renderGeomThumb(batches, size);
  (self as unknown as Worker).postMessage({ ok: true, thumb: px }, px ? [px.rgba.buffer as ArrayBuffer] : []);
}

/** 高さを色にする (低い青 → 緑 → 黄 → 高い赤)。t は 0〜1 */
export function heightColor(t: number): [number, number, number] {
  const s = Math.max(0, Math.min(1, t)) * 4;
  const i = Math.min(3, Math.floor(s)), f = s - i;
  const C: [number, number, number][] = [[40, 80, 200], [30, 170, 200], [70, 180, 70], [230, 200, 40], [210, 60, 40]];
  const a = C[i], b = C[i + 1];
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
}

/**
 * 点群を真上から見た size × size の画素に描く (平面図)。pos は 3n (東・北・高さ)、col は 3n の RGB か null (null なら高さで色を付ける)。
 * 高い点を上に重ねる。点は 1 画素 (点が少ないときは 6 画素まで大きく)。点が無ければ null
 */
export function renderPointsThumb(pos: Float32Array, n: number, col: Uint8Array | null, size: number): ThumbPixels | null {
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity, m = 0;
  for (let i = 0; i < n; i++) {
    const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
    if (!(Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z))) continue;
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z;
    m++;
  }
  if (!m) return null;
  const S = Math.max(8, Math.round(size));
  const span = Math.max(x1 - x0, y1 - y0) || 1;
  const k = S * 0.92 / span;
  const ox = S / 2 - (x0 + x1) / 2 * k, oy = S / 2 + (y0 + y1) / 2 * k;
  const zr = z1 - z0 || 1;
  const top = new Float32Array(S * S).fill(-Infinity);
  const rgba = new Uint8ClampedArray(S * S * 4).fill(255);
  const dot = Math.max(1, Math.min(6, Math.round(S / Math.sqrt(m) * 0.5)));   // 点が少ないほど大きく (格子に並んだ点が粒にならないよう)
  for (let i = 0; i < n; i++) {
    const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
    if (!(Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z))) continue;
    const px = Math.floor(ox + x * k), py = Math.floor(oy - y * k);
    let r: number, g: number, b: number;
    if (col) { r = col[i * 3]; g = col[i * 3 + 1]; b = col[i * 3 + 2]; }
    else [r, g, b] = heightColor((z - z0) / zr);
    for (let dy = 0; dy < dot; dy++) for (let dx = 0; dx < dot; dx++) {
      const xx = px + dx, yy = py + dy;
      if (xx < 0 || yy < 0 || xx >= S || yy >= S) continue;
      const q = yy * S + xx;
      if (z < top[q]) continue;
      top[q] = z;
      rgba[q * 4] = r; rgba[q * 4 + 1] = g; rgba[q * 4 + 2] = b;
    }
  }
  return { w: S, h: S, rgba };
}
