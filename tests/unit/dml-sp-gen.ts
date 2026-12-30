// 【追加 0.10401】DrawingML の図形の spPr・style とテーマを乱数で作る (wasm-kernels-10401 と、Chromium での突き合わせ tests/unit/zz の道具が使う)。
// Object.prototype の名前 (constructor など) は色の名前・線の端の値に入れない (0.10400 までの TypeScript は物の性質として読む。違いを認めた所)
import type { OfficeTheme } from '../../src/office-core/common/prelude';

export const DML_A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
export function spGen(seed: number): { xml: string; theme: OfficeTheme } {
  let s = (seed * 2654435761 + 10401) >>> 0;
  const r = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  const ri = (n: number) => Math.floor(r() * n);
  const pick = <T>(a: T[]): T => a[ri(a.length)];
  const esc = (t: string) => t.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
  const at = (k: string, v: () => string, q = 0.8) => r() < q ? ' ' + k + '="' + esc(v()) + '"' : '';
  const num = () => pick(['0', '1', '-1', '100000', '50000', '25000', '12700', '9525', '38100', '5400000', '-5400000', '1.5', '1e3', '0x10', 'Infinity', 'NaN', '-0', '', ' 3 ', 'x', '2', '3', '4']);
  const schemes = ['accent1', 'accent2', 'tx1', 'bg1', 'tx2', 'bg2', 'dk1', 'lt1', 'phClr', 'hlink', 'foo', ''];
  const mods = ['lumMod', 'lumOff', 'satMod', 'tint', 'shade', 'alpha', 'alphaMod', 'alphaOff', 'comp', 'inv', 'gray', 'hueOff', 'foo'];
  const clr = () => {
    const k = pick(['srgbClr', 'schemeClr', 'sysClr', 'prstClr', 'scrgbClr', 'hslClr', 'srgbClr', 'schemeClr', 'fooClr']);
    let o = '<a:' + k;
    if (k === 'srgbClr') o += at('val', () => pick(['FF0000', '00ff00', '123456', 'XYZ', '', 'FFF', '1234567']), 0.95);
    else if (k === 'schemeClr') o += at('val', () => pick(schemes), 0.95);
    else if (k === 'sysClr') o += at('val', () => pick(['window', 'windowText']), 0.9) + at('lastClr', () => pick(['FFFFFF', '000000', 'zz']), 0.6);
    else if (k === 'prstClr') o += at('val', () => pick(['red', 'blue', 'navy', 'nosuch', '']), 0.9);
    else if (k === 'scrgbClr') o += at('r', num) + at('g', num) + at('b', num);
    else if (k === 'hslClr') o += at('hue', num) + at('sat', num) + at('lum', num);
    o += '>';
    for (let i = r() < 0.5 ? ri(4) : 0; i > 0; i--) o += '<a:' + pick(mods) + at('val', num) + '/>';
    return o + '</a:' + k + '>';
  };
  const clrs = () => r() < 0.9 ? clr() : (r() < 0.5 ? '' : clr() + clr());
  const grad = () => '<a:gradFill>' + (r() < 0.9 ? '<a:gsLst>' + Array.from({ length: ri(4) }, () => '<a:gs' + at('pos', num) + '>' + clrs() + '</a:gs>').join('') + '</a:gsLst>' : '')
    + (r() < 0.6 ? '<a:lin' + at('ang', num) + '/>' : '') + '</a:gradFill>';
  const fill = () => {
    switch (ri(8)) {
      case 0: return '<a:noFill/>';
      case 1: case 2: return '<a:solidFill>' + clrs() + '</a:solidFill>';
      case 3: return '<a:pattFill' + at('prst', () => 'pct50') + '>' + (r() < 0.7 ? '<a:fgClr>' + clrs() + '</a:fgClr>' : '') + (r() < 0.7 ? '<a:bgClr>' + clrs() + '</a:bgClr>' : '') + '</a:pattFill>';
      case 4: return grad();
      case 5: return '<a:grpFill/>';
      case 6: return '<a:blipFill><a:blip/></a:blipFill>';
      default: return '';
    }
  };
  const xfrm = () => '<a:xfrm' + at('rot', num, 0.4) + at('flipH', () => pick(['1', '0', 'true', '']), 0.3) + at('flipV', () => pick(['1', '0', 'true']), 0.3) + '>'
    + (r() < 0.9 ? '<a:off' + at('x', num) + at('y', num) + '/>' : '') + (r() < 0.9 ? '<a:ext' + at('cx', num) + at('cy', num) + '/>' : '')
    + (r() < 0.4 ? '<a:chOff' + at('x', num) + at('y', num) + '/>' : '') + (r() < 0.4 ? '<a:chExt' + at('cx', num) + at('cy', num) + '/>' : '') + '</a:xfrm>';
  const end = (n: string) => '<a:' + n + at('type', () => pick(['triangle', 'arrow', 'oval', 'none', '', 'diamond', 'stealth'])) + at('w', () => pick(['sm', 'med', 'lg', '']), 0.5) + at('len', () => pick(['sm', 'lg', '']), 0.5) + '/>';
  const ln = () => {
    let o = '<a:ln' + at('w', num, 0.6) + at('cap', () => pick(['rnd', 'sq', 'flat', 'x', '']), 0.3) + '>';
    const parts: string[] = [];
    if (r() < 0.15) parts.push('<a:noFill/>');
    if (r() < 0.6) parts.push('<a:solidFill>' + clrs() + '</a:solidFill>');
    if (r() < 0.15) parts.push(grad());
    if (r() < 0.4) parts.push('<a:prstDash' + at('val', () => pick(['dash', 'dot', 'sysDash', 'lgDashDotDot', 'solid', '']), 0.9) + '/>');
    if (r() < 0.2) parts.push('<a:custDash>' + Array.from({ length: ri(4) }, () => '<a:ds' + at('d', num) + at('sp', num) + '/>').join('') + '</a:custDash>');
    if (r() < 0.3) parts.push(end('headEnd'));
    if (r() < 0.3) parts.push(end('tailEnd'));
    for (let i = parts.length - 1; i > 0; i--) { const j = ri(i + 1); [parts[i], parts[j]] = [parts[j], parts[i]]; }
    return o + parts.join('') + '</a:ln>';
  };
  const kids: string[] = [];
  if (r() < 0.8) kids.push(xfrm());
  if (r() < 0.5) kids.push('<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>');
  for (let i = ri(3); i > 0; i--) kids.push(fill());
  if (r() < 0.7) kids.push(ln());
  if (r() < 0.1) kids.push(ln());
  const ref = (n: string) => '<a:' + n + at('idx', () => pick(['0', '1', '2', '3', '4', '1.5', '0.5', '-1', '1000', 'major', 'minor', '']), 0.95) + '>' + (r() < 0.8 ? clrs() : '') + '</a:' + n + '>';
  const style = r() < 0.6 ? '<a:style>' + ref('lnRef') + ref('fillRef') + ref('effectRef') + '<a:fontRef idx="minor"/></a:style>' : '';
  const xml = '<a:wrap xmlns:a="' + DML_A + '"><a:spPr' + at('bwMode', () => 'auto', 0.3) + '>' + kids.join('') + '</a:spPr>' + style + '</a:wrap>';
  const lw = pick([[9525, 19050, 28575], [], [0, 12700], [6350], [9525, 25400, 38100, 50800]]);
  const colors: Record<string, string> = { dk1: '#000000', lt1: '#FFFFFF', dk2: '#44546A', lt2: '#E7E6E6', accent1: pick(['#4472C4', '#FF0000']), accent2: '#ED7D31', hlink: '#0563C1' };
  if (r() < 0.2) delete colors.accent1;
  return { xml, theme: { colors, fonts: { majorLatin: null, majorEa: null, minorLatin: null, minorEa: null }, lineW: lw } as unknown as OfficeTheme };
}
