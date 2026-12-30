// =================================================================================================
// 【追加 0.3502】Visio 2013 以降のテーマ (visio/theme/theme1.xml)。セルの値が "Themed" (テーマに従う) のとき、
// 図形の QuickStyle… のセル (色の番号・塗りと線の型の番号) とページの VariationColorIndex・VariationStyleIndex から
// 色と線の太さを決める ([MS-VSDX] 2.4.4.x の QuickStyle、libvisio (MPL-2.0) の VSDXTheme・VSDStyles と同じ引き方)。
// ・色の番号 0〜8: dk1・lt1・accent1〜6・背景 (vt:bkgnd)。100〜106 (200〜206): 変化 (vt:variationClrScheme) の色 1〜7。
// ・塗り・線の型: 1〜 はテーマの fillStyleLst・lnStyleLst の順番。100〜103 は変化の型 (vt:varStyle の fillIdx・lineIdx)。
//   型の色が phClr (置き場所) なら、図形の色の番号で決めた色を使う。グラデーションは最初の色だけ。tint・shade だけを掛ける。
// =================================================================================================
import { ooxmlAttr } from '../../../../src/office-core/common/prelude';

interface ThemeFill { color: string | null; ph: boolean; tint: number; shade: number; }
export interface VTheme {
  colors: (string | null)[];          // 0〜8
  variations: string[][];             // 変化ごとの 7 色
  fills: ThemeFill[]; lines: (ThemeFill & { w: number })[];
  varStyles: { fill: number; line: number }[][];
}
function* all(el: Element | Document, name: string) {
  const l = el.getElementsByTagNameNS('*', name);
  for (let i = 0; i < l.length; i++) yield l[i];
}
const first = (el: Element | Document, name: string) => el.getElementsByTagNameNS('*', name)[0] || null;
function child(el: Element, ...names: string[]): Element | null {
  for (let c = el.firstElementChild; c; c = c.nextElementSibling) if (names.includes(c.localName)) return c;
  return null;
}
/** srgbClr・sysClr・schemeClr を読む (schemeClr は名前を返し、後で表から引く) */
function readClr(el: Element | null): ThemeFill & { scheme: string | null } {
  const out = { color: null as string | null, ph: false, tint: 1, shade: 1, scheme: null as string | null };
  if (!el) return out;
  const c = child(el, 'srgbClr', 'sysClr', 'schemeClr', 'prstClr');
  if (!c) return out;
  if (c.localName === 'srgbClr') out.color = '#' + (ooxmlAttr(c, 'val') || '000000').toUpperCase();
  else if (c.localName === 'sysClr') out.color = '#' + (ooxmlAttr(c, 'lastClr') || '000000').toUpperCase();
  else if (c.localName === 'schemeClr') { const v = ooxmlAttr(c, 'val') || ''; if (v === 'phClr') out.ph = true; else out.scheme = v; }
  for (let m = c.firstElementChild; m; m = m.nextElementSibling) {
    const v = Number(ooxmlAttr(m, 'val')) / 100000;
    if (!Number.isFinite(v)) continue;
    if (m.localName === 'tint') out.tint = v;
    else if (m.localName === 'shade') out.shade = v;
  }
  return out;
}
// テーマ (theme1.xml) の色の組・書体・線と塗りの既定を読む
export function readTheme(doc: Document | null): VTheme | null {
  if (!doc) return null;
  const cs = first(doc, 'clrScheme');
  if (!cs) return null;
  const sch: Record<string, string> = {};
  for (const n of ['dk1', 'lt1', 'dk2', 'lt2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink']) {
    const e = child(cs, n);
    const c = readClr(e);
    if (c.color) sch[n] = c.color;
  }
  const bk = first(cs, 'bkgnd');
  const bkc = readClr(bk);
  const resolve = (f: ThemeFill & { scheme: string | null }): ThemeFill => {
    let color = f.color;
    if (!color && f.scheme) color = sch[f.scheme] || sch[{ tx1: 'dk1', bg1: 'lt1', tx2: 'dk2', bg2: 'lt2' }[f.scheme] || ''] || null;
    return { color, ph: f.ph, tint: f.tint, shade: f.shade };
  };
  const theme: VTheme = {
    colors: [sch.dk1, sch.lt1, sch.accent1, sch.accent2, sch.accent3, sch.accent4, sch.accent5, sch.accent6, bkc.color || '#FFFFFF'].map(x => x || null),
    variations: [], fills: [], lines: [], varStyles: [],
  };
  for (const v of all(cs, 'variationClrScheme')) {
    const row: string[] = [];
    for (let i = 1; i <= 7; i++) { const e = child(v, 'varColor' + i); row.push(resolve(readClr(e)).color || '#000000'); }
    theme.variations.push(row);
  }
  const fl = first(doc, 'fillStyleLst');
  if (fl) for (let f = fl.firstElementChild; f; f = f.nextElementSibling) {
    if (f.localName === 'solidFill') theme.fills.push(resolve(readClr(f)));
    else if (f.localName === 'gradFill') { const gs = first(f, 'gs'); theme.fills.push(resolve(readClr(gs))); }
    else theme.fills.push({ color: null, ph: true, tint: 1, shade: 1 });
  }
  const ll = first(doc, 'lnStyleLst');
  if (ll) for (const ln of all(ll, 'ln')) {
    const sf = child(ln, 'solidFill');
    theme.lines.push({ ...resolve(readClr(sf)), w: Number(ooxmlAttr(ln, 'w')) || 9525 });
  }
  for (const s of all(doc, 'variationStyleScheme')) {
    const row = [];
    for (const v of all(s, 'varStyle')) row.push({ fill: Number(ooxmlAttr(v, 'fillIdx')) || 0, line: Number(ooxmlAttr(v, 'lineIdx')) || 0 });
    theme.varStyles.push(row);
  }
  return theme;
}
// 色に明るく (tint)・暗く (shade) を当てる
function adjust(hex: string, tint: number, shade: number): string {
  if (tint === 1 && shade === 1) return hex;
  const n = parseInt(hex.slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(c => {
    let x = c * shade;
    x = 255 - (255 - x) * tint;
    return Math.max(0, Math.min(255, Math.round(x)));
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
