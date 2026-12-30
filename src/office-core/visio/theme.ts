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
//   【変更 0.10988】テーマの色の引き方 (themeColor・themeStyle・adjust) も vsd_layout.rs に移した (前は tests/unit/ref/visio-10988/theme.ts)。
//   【直し】色の名前が Object の名前 (constructor など) のとき、前は Object.prototype の値を色にしていた。今は無い名前と同じ。
// =================================================================================================
import { elTree } from '../common/prelude';
import { takeResult, withKernels } from '../../common/wasm/kernels';

interface ThemeFill { color: string | null; ph: boolean; tint: number; shade: number; alpha?: number; }   // テーマの塗り 1 つ
export type ThemeLine = ThemeFill & { w: number; cap?: number };   // テーマの線 1 つ (cap は Visio の LineCap の番号、無ければ -1)
export type ThemeLineEx = number[];   // [線の模様, 角の丸み (inch), 始点の矢印, その大きさ, 終点の矢印, その大きさ] (無い値は -1)
/* テーマの塗りのグラデーション。向きは度 (右から時計回り)。stops は [位置, 色, 差し替えの色か (0・1), tint, shade, 濃さ] */
export type ThemeGrad = { ang: number; path: boolean; stops: [number, string | null, number, number, number, number][] };
export interface VTheme {   // テーマ
  colors: (string | null)[];          // 0〜8
  variations: string[][];             // 変化ごとの 7 色
  fills: ThemeFill[]; lines: ThemeLine[];
  varStyles: { fill: number; line: number; font?: number }[][];
  // コネクタの様式の組・線の追加の設定・文字の様式の色・塗りの模様 (Visio のテーマの拡張。無ければ空)
  connLines?: ThemeLine[]; lineEx?: ThemeLineEx[]; connLineEx?: ThemeLineEx[];
  fontStyles?: ThemeFill[]; connFontStyles?: ThemeFill[]; fillPatterns?: number[];
  fillGrads?: (ThemeGrad | null)[];   // fills と同じ並び (グラデーションでない項目は null)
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
