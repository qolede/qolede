// 【凍結 0.10402】0.10401 までの src/office-core/prelude.ts の DrawingML の色 (dmlColor と色相・彩度・明るさの計算)。
// 凍結した TypeScript (dml-chart-ts・dml-sp-ts・dml-text-ts) が使う。直さない
import { hex6, mixHex, ooxmlAttr, ooxmlChildren, ooxmlNum, toHex } from '../../../src/office-core/common/prelude';
import type { OfficeTheme } from '../../../src/office-core/common/prelude';
function rgbOf(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
// 色 (0〜255) を色相・彩度・明るさ (0〜1) にする
function rgbToHsl(r: number, g: number, b: number) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
  let hh = 0, s = 0;
  const l = (mx + mn) / 2;
  if (mx !== mn) {
    const d = mx - mn;
    s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
    if (mx === r) hh = (g - b) / d + (g < b ? 6 : 0);
    else if (mx === g) hh = (b - r) / d + 2;
    else hh = (r - g) / d + 4;
    hh /= 6;
  }
  return [hh, s, l];
}
// 色相・彩度・明るさ (0〜1) を色 (0〜255) に戻す
function hslToRgb(hh: number, s: number, l: number) {
  if (s === 0) return [l * 255, l * 255, l * 255];
  const f = (p: number, q: number, t: number) => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [f(p, q, hh + 1 / 3) * 255, f(p, q, hh) * 255, f(p, q, hh - 1 / 3) * 255];
}
const clamp01 = (x: number) => Math.max(0, Math.min(1, Number.isFinite(x) ? x : 0));
/** 【追加 0.3484】線形の値 (0〜1) を sRGB の値 (0〜1) に */
function linearToSrgb(x: number) { x = clamp01(x); return x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055; }
/** 【追加 0.3484】HSL の 1 つ (0 色相・1 彩度・2 明度) を変える。色相は 1 周を 1 とし回す、ほかは 0〜1 に収める */
function hslMod(hex: string, k: 0 | 1 | 2, fn: (x: number) => number) {
  const [r, g, b] = rgbOf(hex);
  const hsl = rgbToHsl(r, g, b);
  const x = fn(hsl[k]);
  hsl[k] = k === 0 ? ((x % 1) + 1) % 1 : clamp01(x);
  return toHex(...(hslToRgb(hsl[0], hsl[1], hsl[2]) as [number, number, number]));
}
// DrawingML の lumMod / lumOff (10 万分率)
export function lumModOff(hex: string, mod: number, off: number) {
  const [r, g, b] = rgbOf(hex);
  let [hh, s, l] = rgbToHsl(r, g, b);
  l = Math.max(0, Math.min(1, l * mod + off));
  return toHex(...(hslToRgb(hh, s, l) as [number, number, number]));
}
// DrawingML の色 (srgbClr / schemeClr / sysClr / prstClr と、その修飾)
const PRST_CLR: Record<string, string> = { black: '#000000', white: '#FFFFFF', red: '#FF0000', green: '#008000', blue: '#0000FF', yellow: '#FFFF00',
  gray: '#808080', grey: '#808080', orange: '#FFA500', lightGray: '#D3D3D3', darkGray: '#A9A9A9', navy: '#000080', cyan: '#00FFFF', magenta: '#FF00FF' };
// DrawingML の色 (srgbClr・schemeClr・sysClr・prstClr・scrgbClr・hslClr と明るさなどの手直し) を #RRGGBB と不透明度にする
export function dmlColor(el: Element | null, theme: OfficeTheme | null, phClr?: string | null): { color: string; alpha: number } | null {
  // el は solidFill などの親。子の色要素を探す。
  if (!el) return null;
  let c = null, node = null;
  for (const k of ooxmlChildren(el)) {
    const n = k.localName;
    if (n === 'srgbClr') { c = hex6(ooxmlAttr(k, 'val')); node = k; break; }
    // 【変更 0.3484】scrgbClr は線形の RGB (ECMA-376 20.1.2.3.30) なので sRGB の曲線に直す。0.3483 までは線形のまま 255 倍し、中間の色が暗かった (E11)
    if (n === 'scrgbClr') { const g = (k2: string) => linearToSrgb(ooxmlNum(ooxmlAttr(k, k2), 0) / 100000) * 255; c = toHex(g('r'), g('g'), g('b')); node = k; break; }
    // 【追加 0.3484】hslClr (色相は 60000 分の 1 度、彩度・明度は 10 万分率)。0.3483 までは読まずに色が無かった (E11)
    if (n === 'hslClr') {
      const [r, g, b] = hslToRgb(((ooxmlNum(ooxmlAttr(k, 'hue'), 0) / 60000 / 360) % 1 + 1) % 1, clamp01(ooxmlNum(ooxmlAttr(k, 'sat'), 0) / 100000), clamp01(ooxmlNum(ooxmlAttr(k, 'lum'), 0) / 100000));
      c = toHex(r, g, b); node = k; break;
    }
    if (n === 'sysClr') { c = hex6(ooxmlAttr(k, 'lastClr')) || (ooxmlAttr(k, 'val') === 'window' ? '#FFFFFF' : '#000000'); node = k; break; }
    if (n === 'prstClr') { c = PRST_CLR[ooxmlAttr(k, 'val')!] || '#000000'; node = k; break; }
    if (n === 'schemeClr') {
      let v = ooxmlAttr(k, 'val') || '';
      v = ({ tx1: 'dk1', bg1: 'lt1', tx2: 'dk2', bg2: 'lt2' } as Record<string, string>)[v] || v;
      c = v === 'phClr' ? (phClr || null) : ((theme && theme.colors[v]) || null);
      node = k;
      break;
    }
  }
  if (!c || !node) return c ? { color: c, alpha: 1 } : null;
  // 【変更 0.3484】色の変え方は書いた順に当てる (ECMA-376 20.1.2.3)。彩度・色相・補色・反転・灰色・透明度の加減も読む。
  //   0.3483 までは lumMod・lumOff・tint・shade・alpha だけで、lumMod・lumOff は最後にまとめて当てた (I8)
  let alpha = 1;
  for (const m of ooxmlChildren(node)) {
    const raw = ooxmlNum(ooxmlAttr(m, 'val'), 100000), v = raw / 100000;
    switch (m.localName) {
      case 'lumMod': c = hslMod(c, 2, l => l * v); break;
      case 'lumOff': c = hslMod(c, 2, l => l + v); break;
      case 'satMod': c = hslMod(c, 1, x => x * v); break;
      case 'satOff': c = hslMod(c, 1, x => x + v); break;
      case 'hueMod': c = hslMod(c, 0, x => x * v); break;
      case 'hueOff': c = hslMod(c, 0, x => x + raw / 60000 / 360); break;   // 60000 分の 1 度
      case 'comp': c = hslMod(c, 0, x => x + 0.5); break;
      case 'inv': { const [r, g, b] = rgbOf(c); c = toHex(255 - r, 255 - g, 255 - b); break; }
      case 'gray': { const [r, g, b] = rgbOf(c); const y = 0.299 * r + 0.587 * g + 0.114 * b; c = toHex(y, y, y); break; }
      case 'tint': c = mixHex(c, '#FFFFFF', 1 - v); break;
      case 'shade': c = mixHex(c, '#000000', 1 - v); break;
      case 'alpha': alpha = clamp01(v); break;
      case 'alphaMod': alpha = clamp01(alpha * v); break;
      case 'alphaOff': alpha = clamp01(alpha + v); break;
    }
  }
  return { color: c, alpha };
}
