// 【凍結 0.9914】0.9913 の src/office-core/prelude.ts の部品の関係 (readRels)・テーマ (parseTheme)・Excel の色 (xlColor) の読み (rust/kernels/src/ooxml.rs に移した)。wasm-kernels-9914 の突き合わせに使う。直さない
import { ooxmlAll, ooxmlAttr, ooxmlChild, ooxmlChildren, ooxmlNum, hex6, mixHex, toHex, XL_INDEXED } from '../../../src/office-core/common/prelude';
import type { OfficeRel, OfficeTheme, OfficeZip } from '../../../src/office-core/common/prelude';
function relsPathFor(part: string) {
  const i = part.lastIndexOf('/');
  return part.slice(0, i + 1) + '_rels/' + part.slice(i + 1) + '.rels';
}
// 関係 (rels) の Target を、元の部品の場所から見た書庫の中の名前にする (../ と / 始まりを解く)
function resolvePart(base: string, target: string) {
  let t = target;
  try { t = decodeURIComponent(t); } catch {}
  t = t.replaceAll('\\', '/');
  if (t.startsWith('/')) return t.slice(1);
  const parts = base.split('/');
  parts.pop();
  for (const seg of t.split('/')) {
    if (seg === '..') parts.pop();
    else if (seg !== '.' && seg !== '') parts.push(seg);
  }
  return parts.join('/');
}
// 部品の関係 (rels) を読む。Map: id → { type (末尾の語), target, external }
export async function readRels(z: OfficeZip, part: string) {
  const m = new Map<string, OfficeRel>();
  const doc = await z.xml(relsPathFor(part));
  if (!doc) return m;
  for (const r of ooxmlAll(doc, 'Relationship')) {
    const type = r.getAttribute('Type') || '';
    const target = r.getAttribute('Target') || '';
    const ext = (r.getAttribute('TargetMode') || '') === 'External';
    const id = r.getAttribute('Id');
    if (!id) continue;   // 【修正 0.374】Id の無い関係は引けないので入れない (0.373 までは null のキーで入れていた)
    m.set(id, {
      type: type.slice(type.lastIndexOf('/') + 1),
      target: ext ? target : resolvePart(part, target),
      external: ext
    });
  }
  return m;
}
export function relOfType(rels: Map<string, OfficeRel>, type: string) {
  for (const r of rels.values()) if (r.type === type) return r;
  return null;
}
// 外へのリンクは http / https / mailto だけを生かす (javascript: などは捨てる)
function rgbOf(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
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
// Excel の tint (−1〜1)。明るさだけを動かす。
function applyTint(hex: string, tint: number) {
  if (!hex || !tint) return hex;
  const [r, g, b] = rgbOf(hex);
  let [hh, s, l] = rgbToHsl(r, g, b);
  l = tint < 0 ? l * (1 + tint) : l * (1 - tint) + tint;
  return toHex(...(hslToRgb(hh, s, l) as [number, number, number]));
}
// テーマ (色・書体・線の太さ)
export function parseTheme(doc: Document | null): OfficeTheme {
  const th: OfficeTheme = {
    colors: { dk1: '#000000', lt1: '#FFFFFF', dk2: '#44546A', lt2: '#E7E6E6', accent1: '#4472C4', accent2: '#ED7D31',
      accent3: '#A5A5A5', accent4: '#FFC000', accent5: '#5B9BD5', accent6: '#70AD47', hlink: '#0563C1', folHlink: '#954F72' },
    fonts: { majorLatin: null, majorEa: null, minorLatin: null, minorEa: null },
    lineW: [9525, 19050, 28575]
  };
  if (!doc) return th;
  const cs = ooxmlAll(doc, 'clrScheme')[0];
  for (const c of ooxmlChildren(cs)) {
    const v = ooxmlChild(c, 'srgbClr'), sys = ooxmlChild(c, 'sysClr');
    const hex = v ? hex6(ooxmlAttr(v, 'val')) : (sys ? hex6(ooxmlAttr(sys, 'lastClr')) : null);
    if (hex) th.colors[c.localName] = hex;
  }
  const fs = ooxmlAll(doc, 'fontScheme')[0];
  const pick = (f: Element | null): [string | null, string | null] => {
    if (!f) return [null, null];
    const lat = ooxmlAttr(ooxmlChild(f, 'latin'), 'typeface') || null;
    let ea = ooxmlAttr(ooxmlChild(f, 'ea'), 'typeface') || null;
    if (!ea) for (const x of ooxmlChildren(f, 'font')) if (ooxmlAttr(x, 'script') === 'Jpan') ea = ooxmlAttr(x, 'typeface');
    return [lat, ea];
  };
  [th.fonts.majorLatin, th.fonts.majorEa] = pick(ooxmlChild(fs, 'majorFont'));
  [th.fonts.minorLatin, th.fonts.minorEa] = pick(ooxmlChild(fs, 'minorFont'));
  const ls = ooxmlAll(doc, 'lnStyleLst')[0];
  const ws = ooxmlChildren(ls, 'ln').map(l => ooxmlNum(ooxmlAttr(l, 'w'), 9525));
  if (ws.length) th.lineW = ws;
  return th;
}
// Excel の色指定 (<color rgb|theme|indexed tint>) → #RRGGBB
export function xlColor(el: Element | null, theme: OfficeTheme | null, indexed: (string | null)[] | null): string | null {
  if (!el) return null;
  if (ooxmlAttr(el, 'auto') === '1' || ooxmlAttr(el, 'auto') === 'true') return null;
  let c = null;
  const rgb = ooxmlAttr(el, 'rgb');
  if (rgb) c = hex6(rgb);
  else if (ooxmlAttr(el, 'theme') !== null) {
    const i = ooxmlNum(ooxmlAttr(el, 'theme'), 0);
    const k = ['lt1', 'dk1', 'lt2', 'dk2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink'][i];
    c = k && theme ? theme.colors[k] : null;
  } else if (ooxmlAttr(el, 'indexed') !== null) {
    const i = ooxmlNum(ooxmlAttr(el, 'indexed'), 64);
    if (i === 64 || i === 65) return null;
    c = (indexed && indexed[i]) || XL_INDEXED[i] || null;
  }
  const tint = ooxmlNum(ooxmlAttr(el, 'tint'), 0);
  return c && tint ? applyTint(c, tint) : c;
}
// DrawingML の色 (srgbClr / schemeClr / sysClr / prstClr と、その修飾)
