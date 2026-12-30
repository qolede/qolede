// 【追加 0.10402】DrawingML の図形の文字 (txBody・style・bodyPr) とテーマを乱数で作る (wasm-kernels-10402 と、Chromium での突き合わせ
// tests/unit/zz の道具が使う)。Object.prototype の名前 (constructor など) は揃えの値に入れない (0.10401 までは物の性質として読んだ。違いを認めた所)
import type { OfficeTheme } from '../../src/office-core/common/prelude';
import { DML_A } from './dml-sp-gen';

export function textGen(seed: number): { xml: string; theme: OfficeTheme; defaultSz?: number; defaultFont?: string | null } {
  let s = (seed * 2654435761 + 10402) >>> 0;
  const r = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  const ri = (n: number) => Math.floor(r() * n);
  const pick = <T>(a: T[]): T => a[ri(a.length)];
  const esc = (t: string) => t.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
  const at = (k: string, v: () => string, q = 0.5) => r() < q ? ' ' + k + '="' + esc(v()) + '"' : '';
  const num = () => pick(['0', '1', '-1', '1100', '1800', '2400', '91440', '45720', '0x10', 'NaN', '', '-0', '30000', '-25000', '1e3', 'x', '12.5']);
  const clr = () => pick(['<a:srgbClr val="FF0000"/>', '<a:schemeClr val="accent1"><a:lumMod val="75000"/></a:schemeClr>', '<a:schemeClr val="tx1"/>', '<a:prstClr val="blue"/>', '<a:schemeClr val="nosuch"/>', '<a:srgbClr val="zz"/>', '']);
  const face = () => pick(['+mn-lt', '+mj-lt', '+mn-ea', '+mj-ea', 'ＭＳ ゴシック', 'Arial', '', 'Meiryo UI']);
  const rpr = (tag: string) => '<a:' + tag + at('sz', num) + at('b', () => pick(['1', '0', 'true']), 0.3) + at('i', () => pick(['1', '0']), 0.3) + at('u', () => pick(['sng', 'none', '', 'dbl']), 0.3)
    + at('strike', () => pick(['sngStrike', 'noStrike', '']), 0.3) + at('baseline', num, 0.2) + '>'
    + (r() < 0.4 ? '<a:solidFill>' + clr() + '</a:solidFill>' : '') + (r() < 0.4 ? '<a:latin' + at('typeface', face, 0.9) + '/>' : '') + (r() < 0.4 ? '<a:ea' + at('typeface', face, 0.9) + '/>' : '') + '</a:' + tag + '>';
  const txt = () => pick(['文字', 'abc', '', ' ', 'A&amp;B', '<![CDATA[x<y]]>', '1\n2', '  前後  ']);
  const run = () => {
    switch (ri(7)) {
      case 0: return '<a:br>' + (r() < 0.3 ? rpr('rPr') : '') + '</a:br>';
      case 1: return '<a:fld id="{1}" type="slidenum">' + (r() < 0.5 ? rpr('rPr') : '') + '<a:t>' + txt() + '</a:t></a:fld>';
      case 2: return '<a:r>' + (r() < 0.6 ? rpr('rPr') : '') + '</a:r>';
      case 3: return '<a:foo/>';
      default: return '<a:r>' + (r() < 0.6 ? rpr('rPr') : '') + '<a:t>' + txt() + '</a:t>' + (r() < 0.1 ? '<a:t>2</a:t>' : '') + '</a:r>';
    }
  };
  const para = () => '<a:p>' + (r() < 0.5 ? '<a:pPr' + at('algn', () => pick(['l', 'ctr', 'r', 'just', 'dist', 'x', ''])) + at('marL', num, 0.3) + at('indent', num, 0.3) + '/>' : '')
    + Array.from({ length: ri(4) }, run).join('') + (r() < 0.5 ? rpr('endParaRPr') : '') + '</a:p>';
  const bodyPr = () => '<a:bodyPr' + at('tIns', num, 0.3) + at('rIns', num, 0.3) + at('bIns', num, 0.3) + at('lIns', num, 0.3)
    + at('anchor', () => pick(['t', 'ctr', 'b', 'x', ''])) + at('vert', () => pick(['horz', 'vert', 'eaVert', 'vert270', 'wordArtVertRtl', 'mongolianVert', 'x']), 0.4) + at('wrap', () => pick(['none', 'square']), 0.3) + '/>';
  const where = ri(3);   // 0: txBody の中の bodyPr、1: 図形の直下 (Word の wsp)、2: なし
  const tb = r() < 0.9 ? '<a:txBody>' + (where === 0 ? bodyPr() : '') + (r() < 0.4 ? '<a:lstStyle><a:lvl1pPr>' + (r() < 0.8 ? rpr('defRPr') : '') + '</a:lvl1pPr></a:lstStyle>' : '')
    + Array.from({ length: ri(4) }, para).join('') + '</a:txBody>' : '';
  const style = r() < 0.6 ? '<a:style><a:lnRef idx="1"/><a:fillRef idx="1"/><a:effectRef idx="0"/><a:fontRef' + at('idx', () => pick(['minor', 'major', 'none', '']), 0.9) + '>' + clr() + '</a:fontRef></a:style>' : '';
  const xml = '<a:sp xmlns:a="' + DML_A + '"><a:spPr/>' + style + tb + (where === 1 ? bodyPr() : '') + '</a:sp>';
  const font = () => pick([null, 'Calibri', '游ゴシック', '', 'Yu Mincho']);
  const theme = { colors: { dk1: '#000000', lt1: '#FFFFFF', accent1: '#4472C4' }, fonts: { majorLatin: font(), majorEa: font(), minorLatin: font(), minorEa: font() }, lineW: [9525] } as OfficeTheme;
  return { xml, theme, defaultSz: pick([undefined, 10.5, 0, 9]), defaultFont: pick([undefined, null, 'ＭＳ 明朝', ''] as (string | null | undefined)[]) as string | null | undefined };
}
