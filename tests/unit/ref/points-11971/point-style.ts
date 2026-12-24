// 【試験のため 0.11971】0.11951 の src/app/formats/points/point-style.ts の写し (rust/kernels に移す前の版。試験 wasm-kernels-11971 が今のものと比べる)
// =================================================================================================
// 【追加 0.1071】点群の見やすさの部品 (作者の依頼「CloudCompare のような機能を 1〜7 の順に」の 1 本目)
//   ・分類の名前と色 (ASPRS の LAS 1.4 の表)、分類ごとの点の数
//   ・高さ・強度の色の範囲 (外れを除いた範囲を、ヒストグラムで求める)
//   ・分類の色と表示の入り切りを 1 枚の表 (256 × 1 の画像) にしたもの (点のシェーダが引く)
//   ・色の段の凡例 (Canvas 2D)
//   ・陰影 (Eye-Dome Lighting) のシェーダ: 奥行きの差で点の縁を暗くし、形を読みやすくする (Potree・CloudCompare と同じ考え方を自前で書いた)
// 画面の部品は読まない (formats/points/point-view が使う)。
// =================================================================================================

/** ASPRS の分類の名前 (LAS 1.4 R15 の表 17)。無い番号は「分類 N」 */
const CLASS_NAMES: Record<number, string> = {
  0: '未分類 (作ったまま)', 1: '未分類', 2: '地表', 3: '低い植生', 4: '中位の植生', 5: '高い植生', 6: '建物', 7: 'ノイズ (低い)',
  8: '予約 (キーポイント)', 9: '水面', 10: '鉄道', 11: '道路面', 12: '予約 (重なり)', 13: '電線の防護線', 14: '電線',
  15: '送電塔', 16: '電線の接続部', 17: '橋の床版', 18: 'ノイズ (高い)'
};
export const className = (k: number) => CLASS_NAMES[k] || '分類 ' + k;   // 分類の番号の名前

/** 分類の色 (0〜255)。0.1070 までのシェーダの色をそのまま移し、無かった番号に色を足した */
const CLASS_RGB: Record<number, [number, number, number]> = {
  0: [153, 153, 179], 1: [191, 191, 191], 2: [166, 128, 77], 3: [140, 204, 102], 4: [77, 179, 77], 5: [26, 128, 51], 6: [230, 89, 77],
  7: [242, 77, 204], 8: [255, 140, 0], 9: [64, 128, 242], 10: [128, 128, 153], 11: [102, 102, 102], 12: [180, 180, 120],
  13: [120, 200, 230], 14: [255, 255, 120], 15: [200, 120, 60], 16: [170, 90, 220], 17: [242, 204, 51], 18: [255, 40, 40]
};
export const classColor = (k: number): [number, number, number] => CLASS_RGB[k] || [153, 153, 179];   // 分類の番号の色 (決まっていなければ灰)

/** 分類ごとの点の数 (256 個) */
export function classCounts(cls: Uint8Array | null, n: number): Uint32Array {
  const c = new Uint32Array(256);
  if (!cls) { c[0] = n; return c; }
  for (let i = 0; i < n; i++) c[cls[i]]++;
  return c;
}

/** 分類の色と表示の入り切りの表 (256 × RGBA)。A が 0 の分類は描かない */
export function classTable(hidden: ReadonlySet<number>): Uint8Array {
  const t = new Uint8Array(256 * 4);
  for (let k = 0; k < 256; k++) {
    const c = classColor(k);
    t[k * 4] = c[0]; t[k * 4 + 1] = c[1]; t[k * 4 + 2] = c[2]; t[k * 4 + 3] = hidden.has(k) ? 0 : 255;
  }
  return t;
}

/**
 * 値の並び (stride ごとに off の位置) の、下から lo・上から hi の割合を除いた範囲。値の範囲 [min, max] を 4096 に分けて数えるので、
 * 返す値は升の幅 (範囲の 1/4096) の粗さ。値が無ければ null
 */
export function percentileRange(v: ArrayLike<number>, n: number, stride: number, off: number, min: number, max: number, lo: number, hi: number): [number, number] | null {
  if (!(n > 0) || !(max >= min)) return null;
  if (max === min) return [min, max];
  const B = 4096, h = new Uint32Array(B), k = B / (max - min);
  let cnt = 0;
  for (let i = 0; i < n; i++) {
    const x = v[i * stride + off];
    if (!(x === x)) continue;
    let b = Math.floor((x - min) * k);
    if (b < 0) b = 0; else if (b >= B) b = B - 1;
    h[b]++; cnt++;
  }
  if (!cnt) return null;
  const want = (f: number) => {   // 下から割合 f の点が入る区間を探す
    const target = cnt * f;
    let s = 0;
    for (let b = 0; b < B; b++) { s += h[b]; if (s > target) return b; }
    return B - 1;
  };
  const a = want(lo), b = want(1 - hi);
  return [min + a / k, min + (b + 1) / k];
}

/** 色の段 (高さ) の色 (0〜1 → RGB 0〜255)。シェーダの ramp と同じ 5 色 */
const RAMP: [number, number, number][] = [[0.17, 0.25, 0.75], [0.10, 0.70, 0.75], [0.45, 0.85, 0.30], [0.98, 0.85, 0.20], [0.90, 0.20, 0.15]];
export function rampRgb(t: number): [number, number, number] {   // 0〜1 の値を色の帯の色 [R, G, B] にする
  const x = Math.max(0, Math.min(1, t)) * 4, i = Math.min(3, Math.floor(x)), f = x - i, a = RAMP[i], b = RAMP[i + 1];
  return [Math.round((a[0] + (b[0] - a[0]) * f) * 255), Math.round((a[1] + (b[1] - a[1]) * f) * 255), Math.round((a[2] + (b[2] - a[2]) * f) * 255)];
}

/** 目盛りに使う切りのよい間隔 (範囲を 4〜8 に分ける) */
export function niceTick(range: number): number {
  if (!(range > 0)) return 1;
  const raw = range / 5, p = 10 ** Math.floor(Math.log10(raw)), m = raw / p;
  return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * p;
}

/**
 * 縦の凡例を canvas に描く (上が hi)。color は 0〜1 の位置の色。fmt は目盛りの文字、ink は文字と枠の色
 */
export function drawLegend(cv: HTMLCanvasElement, lo: number, hi: number, color: (t: number) => [number, number, number], fmt: (v: number) => string, title: string, ink: string) {
  const dpr = window.devicePixelRatio || 1, W = 92, H = 190;
  cv.width = W * dpr; cv.height = H * dpr; cv.style.width = W + 'px'; cv.style.height = H + 'px';
  const c = cv.getContext('2d');
  if (!c) return;
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.clearRect(0, 0, W, H);
  const x0 = 8, y0 = 22, bw = 14, bh = H - 34;
  c.font = '11px sans-serif';
  c.fillStyle = ink;
  c.textBaseline = 'alphabetic';
  c.fillText(title, 4, 13);
  for (let y = 0; y < bh; y++) { const [r, g, b] = color(1 - y / Math.max(1, bh - 1)); c.fillStyle = 'rgb(' + r + ',' + g + ',' + b + ')'; c.fillRect(x0, y0 + y, bw, 1); }
  c.strokeStyle = ink;
  c.strokeRect(x0 + 0.5, y0 + 0.5, bw - 1, bh - 1);
  c.fillStyle = ink;
  c.textBaseline = 'middle';
  const span = hi - lo;
  if (!(span > 0)) { c.fillText(fmt(lo), x0 + bw + 5, y0 + bh / 2); return; }
  const step = niceTick(span);
  // 【修正 0.4361】目盛りは 100 本まで。値がとても大きく幅がとても小さい (GPS 時刻 1e9 秒で幅 1e-7 秒など) と、step が値の刻み (1 ulp) より
  //   小さくなり、v += step で v が変わらず、凡例を描くのが終わらなかった
  for (let v = Math.ceil(lo / step) * step, n = 0; v <= hi + step * 1e-9 && n < 100; v += step, n++) {
    const y = y0 + (1 - (v - lo) / span) * (bh - 1);
    c.fillRect(x0 + bw, Math.round(y), 4, 1);
    c.fillText(fmt(Math.abs(v) < step * 1e-9 ? 0 : v), x0 + bw + 6, y);
  }
}

/** 陰影 (EDL) の全画面の三角形 (頂点の配列を使わない) */
export const EDL_VS = `#version 300 es
out vec2 vUv;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  vUv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;
/**
 * 陰影 (EDL)。奥行きの画像から、見る人からの距離の対数を取り、周りの 8 画素より奥にある画素ほど暗くする。
 * 背景 (奥行き 1) の画素はそのまま。uStr は強さ、uRad は周りを見る半径 (画素)
 */
export const EDL_FS = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uCol;
uniform sampler2D uDep;
uniform vec2 uPx;
uniform float uNear;
uniform float uFar;
uniform float uStr;
uniform float uRad;
out vec4 o;
float lz(float d) { return log2(uNear * uFar / (uFar - d * (uFar - uNear))); }
void main() {
  vec4 c = texture(uCol, vUv);
  float d = texture(uDep, vUv).r;
  if (d >= 1.0) { o = c; return; }
  float l = lz(d), s = 0.0;
  for (int k = 0; k < 8; k++) {
    float a = float(k) * 0.78539816;
    vec2 q = vUv + vec2(cos(a), sin(a)) * uRad * uPx;
    float dn = texture(uDep, q).r;
    if (dn < 1.0) s += max(0.0, l - lz(dn));
  }
  float shade = exp(-s / 8.0 * 300.0 * uStr);
  o = vec4(c.rgb * shade, 1.0);
}`;
