// 【追加 0.10781】Word の書式の要素 (w:pPr・w:rPr・罫線・w:shd) を乱数で作る (wasm-kernels-10781 と Chromium での突き合わせ tests/unit/zz の道具が使う)
export const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
export function propsGen(seed: number): { xml: string; kinds: string[] } {
  let s = (seed * 2654435761 + 10681) >>> 0;
  const r = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  const ri = (n: number) => Math.floor(r() * n);
  const pick = <T>(a: T[]): T => a[ri(a.length)];
  const num = () => pick(['0', '-0', '12', '-240', '1.5', 'x', '', ' 7 ', '1e3', 'Infinity', '0x10', '360', '-0.5', '8.9', '9', '100']);
  const color = () => pick(['FF0000', 'ff00aa', 'auto', '', '#123456', '80FF0000', 'zz', ' 00FF00 ', '12345']);
  const bool = () => pick(['0', '1', 'true', 'false', 'off', 'on', 'none', '', 'x']);
  const esc = (v: string) => v.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
  const at = (pairs: [string, () => string][], p = 0.6) => pairs.filter(() => r() < p).map(([k, f]) => ' ' + (r() < 0.9 ? 'w:' : '') + k + '="' + esc(f()) + '"').join('');
  const el = (n: string, a: string, kids = '') => '<w:' + n + a + (kids ? '>' + kids + '</w:' + n + '>' : '/>');
  const border = (n: string) => el(n, at([['val', () => pick(['single', 'double', 'nil', 'none', '', 'dotted', 'thick', 'dashSmallGap'])], ['sz', num], ['color', color], ['space', num]], 0.7));
  const shd = () => el('shd', at([['val', () => pick(['solid', 'clear', 'pct25', 'pct0', 'pct100', 'pct101', 'pct5', 'pct', 'pct1234', 'nil', '', 'pct05'])], ['fill', color], ['color', color]], 0.7));
  const pKid = (): string => {
    switch (ri(17)) {
      case 0: return el('jc', at([['val', () => pick(['left', 'center', 'both', ''])]]));
      case 1: return el('ind', at([['left', num], ['start', num], ['right', num], ['end', num], ['hanging', num], ['firstLine', num], ['leftChars', num], ['startChars', num], ['hangingChars', num], ['firstLineChars', num], ['rightChars', num], ['endChars', num]], 0.3));
      case 2: return el('spacing', at([['before', num], ['after', num], ['beforeLines', num], ['afterLines', num], ['line', num], ['lineRule', () => pick(['auto', 'exact', 'atLeast', ''])], ['beforeAutospacing', bool], ['afterAutospacing', bool]], 0.4));
      case 3: return el('numPr', '', (r() < 0.7 ? el('ilvl', at([['val', num]], 0.9)) : '') + (r() < 0.7 ? el('numId', at([['val', () => pick(['1', '0', '', '12'])]], 0.9)) : '') + (r() < 0.3 ? el('ilvl', at([['val', num]])) : ''));
      case 4: return el(pick(['pageBreakBefore', 'contextualSpacing', 'snapToGrid']), at([['val', bool]], 0.5));
      case 5: return shd();
      case 6: return el('pBdr', '', Array.from({ length: ri(5) }, () => border(pick(['top', 'left', 'bottom', 'right', 'between', 'bar', 'top']))).join(''));
      case 7: return el('tabs', '', Array.from({ length: ri(5) }, () => r() < 0.9 ? el('tab', at([['val', () => pick(['left', 'clear', 'right', 'decimal', ''])], ['pos', () => pick(['720', '1440', '720', '-0', '0', 'x'])], ['leader', () => pick(['dot', 'none'])]], 0.8)) : el('foo', '')).join(''));
      case 8: return el('outlineLvl', at([['val', num]], 0.8));
      case 9: return el('textDirection', at([['val', () => pick(['tbRl', 'lrTb'])]], 0.8));
      case 10: return el('rPr', '', rKid());
      default: return pick([el('keepNext', ''), el('widowControl', at([['val', bool]]))]);
    }
  };
  const rKid = (): string => {
    switch (ri(22)) {
      case 0: return el('rFonts', at([['ascii', () => pick(['Arial', ''])], ['hAnsi', () => pick(['Times', ''])], ['eastAsia', () => pick(['ＭＳ 明朝', ''])], ['asciiTheme', () => pick(['minorHAnsi', ''])], ['hAnsiTheme', () => pick(['majorHAnsi', ''])], ['eastAsiaTheme', () => pick(['minorEastAsia', ''])], ['hint', () => pick(['eastAsia', 'default', ''])]], 0.4));
      case 1: return el('fitText', at([['val', num], ['id', () => pick(['1', ''])]]));
      case 2: return el('eastAsianLayout', at([['vert', bool], ['combine', bool], ['combineBrackets', () => pick(['round', 'square', ''])]]));
      case 3: return el(pick(['b', 'i', 'caps', 'smallCaps', 'strike', 'dstrike', 'vanish']), at([['val', bool]], 0.5));
      case 4: return el('color', at([['val', color]], 0.8));
      case 5: return el('sz', at([['val', num]], 0.85));
      case 6: return el('highlight', at([['val', () => pick(['yellow', 'darkBlue', 'none', '', 'lightGray', 'Yellow', 'white'])]], 0.85));
      case 7: return el('u', at([['val', () => pick(['single', 'none', '', 'double', 'wave'])], ['color', color]]));
      case 8: return shd();
      case 9: return el('vertAlign', at([['val', () => pick(['superscript', 'subscript', 'baseline', ''])]], 0.85));
      case 10: return el('em', at([['val', () => pick(['dot', 'none', '', 'comma'])]], 0.85));
      case 11: return el('spacing', at([['val', num]], 0.85));
      case 12: return el('position', at([['val', num]], 0.85));
      case 13: return border('bdr');
      case 14: return el('w', at([['val', num]], 0.85));
      default: return pick([el('kern', at([['val', num]])), el('lang', ''), el('szCs', at([['val', num]]))]);
    }
  };
  const kinds: string[] = [];
  let body = '';
  for (let i = 0, n = 1 + ri(4); i < n; i++) {
    const k = pick(['pPr', 'pPr', 'rPr', 'rPr', 'bdr', 'shd']);
    kinds.push(k);
    if (k === 'pPr') body += el('pPr', '', Array.from({ length: ri(7) }, pKid).join(''));
    else if (k === 'rPr') body += el('rPr', '', Array.from({ length: ri(8) }, rKid).join(''));
    else if (k === 'bdr') body += border(pick(['top', 'insideH', 'bottom']));
    else body += shd();
  }
  return { xml: '<w:root xmlns:w="' + W_NS + '">' + body + '</w:root>', kinds };
}
