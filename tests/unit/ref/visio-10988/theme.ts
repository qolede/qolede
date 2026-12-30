// =================================================================================================
// 【追加 0.3502】Visio 2013 以降のテーマ (visio/theme/theme1.xml)。セルの値が "Themed" (テーマに従う) のとき、
// 図形の QuickStyle… のセル (色の番号・塗りと線の型の番号) とページの VariationColorIndex・VariationStyleIndex から
// 色と線の太さを決める ([MS-VSDX] 2.4.4.x の QuickStyle、libvisio (MPL-2.0) の VSDXTheme・VSDStyles と同じ引き方)。
// ・色の番号 0〜8: dk1・lt1・accent1〜6・背景 (vt:bkgnd)。100〜106 (200〜206): 変化 (vt:variationClrScheme) の色 1〜7。
// ・塗り・線の型: 1〜 はテーマの fillStyleLst・lnStyleLst の順番。100〜103 は変化の型 (vt:varStyle の fillIdx・lineIdx)。
//   型の色が phClr (置き場所) なら、図形の色の番号で決めた色を使う。グラデーションは最初の色だけ。tint・shade だけを掛ける。
//
// 【変更 0.10987】テーマの XML の読み (readTheme) は計算の部品 (rust/kernels の vsdx_doc.rs の vsdx_part の 4) に移した。
//   XML は DOMParser が読んだ木を elTree の字にして渡す。0.10986 までの TypeScript は tests/unit/ref/visio-10987/theme.ts。
//   【直し】色の名前が Object の名前 (constructor など) のとき、前は Object.prototype の値を色にしていた。今は無い名前と同じ。
// =================================================================================================
import { elTree } from '../../../../src/office-core/common/prelude';
import { takeResult, withKernels } from '../../../../src/common/wasm/kernels';

interface ThemeFill { color: string | null; ph: boolean; tint: number; shade: number; }
export interface VTheme {
  colors: (string | null)[];          // 0〜8
  variations: string[][];             // 変化ごとの 7 色
  fills: ThemeFill[]; lines: (ThemeFill & { w: number })[];
  varStyles: { fill: number; line: number }[][];
}
// テーマ (theme1.xml) の色の組・書体・線と塗りの既定を読む
export function readTheme(doc: Document | null): VTheme | null {
  if (!doc) return null;
  const t = elTree(doc.documentElement).join('');
  return withKernels((k, put) => {
    const u = new Uint16Array(t.length);
    for (let i = 0; i < t.length; i++) u[i] = t.charCodeAt(i);
    const p = put(new Uint8Array(u.buffer));
    k.vsdx_part(p.ptr, t.length, 4, 0, 0);
    return JSON.parse(new TextDecoder().decode(takeResult(k))) as VTheme | null;
  });
}
// 色に明るく (tint)・暗く (shade) を当てる (【変更】線形の RGB で掛ける)
function adjust(hex: string, tint: number, shade: number): string {
  if (tint === 1 && shade === 1) return hex;
  const n = parseInt(hex.slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(c => {
    const s = c / 255;
    let l = s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    l = Math.max(0, Math.min(1, 1 - (1 - l * shade) * tint));
    const v = l <= 0.0031308 ? l * 12.92 : 1.055 * l ** (1 / 2.4) - 0.055;
    return Math.max(0, Math.min(255, Math.round(v * 255)));
  });
  return '#' + ch.map(c => c.toString(16).padStart(2, '0')).join('').toUpperCase();
}
/** テーマの色の番号 → 色 */
export function themeColor(t: VTheme, idx: number, variation: number): string | null {
  if (idx >= 0 && idx < 100) return t.colors[idx] ?? null;
  const v = t.variations[variation] || t.variations[0];
  if (!v) return t.colors[2] ?? null;
  const k = idx >= 200 ? idx - 200 : idx - 100;
  return v[k] ?? null;
}
/** 塗り・線の型の番号で色 (と線なら太さ) を決める。base は図形の色の番号で決めた色 */
export function themeStyle(t: VTheme, kind: 'fill' | 'line', matrix: number, base: string | null, varStyle: number): { color: string | null; w: number | null } {
  let idx = matrix;
  if (matrix >= 100) {
    const vs = t.varStyles[varStyle] || t.varStyles[0];
    const e = vs ? vs[matrix - 100] : null;
    idx = e ? (kind === 'fill' ? e.fill : e.line) : 0;
  }
  const list = kind === 'fill' ? t.fills : t.lines;
  const e = idx >= 1 ? list[idx - 1] : null;
  if (!e) return { color: base, w: null };
  const c = e.ph ? base : (e.color || base);
  return { color: c ? adjust(c, e.tint, e.shade) : null, w: kind === 'line' ? (e as ThemeFill & { w: number }).w : null };
}
