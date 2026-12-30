// 【追加 0.9991】Office のグラフの部品 (DrawingML の c:chartSpace) の文字とテーマを乱数で作る (wasm-kernels-9991 と、Chromium での突き合わせ tests/unit/zz の道具が使う)。
// browser = true なら、happy-dom で読めない形 (壊れた XML・CDATA) も入れる。Object.prototype の名前 (constructor など) は入れない
// (0.9981 の TypeScript はそれを関数として読み、色などに関数が入る。部品ではただの知らない名前として扱う。違いを認めた所)
import type { OfficeTheme } from '../../src/office-core/common/prelude';

export function chartGen(seed: number, browser = false): { xml: string; theme: OfficeTheme | null } {
  let s = (seed * 2654435761 + 98765) >>> 0;
  const r = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  const ri = (n: number) => Math.floor(r() * n);
  const pick = <T>(a: T[]): T => a[ri(a.length)];
  const esc = (t: string) => t.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
  const p = browser && r() < 0.5 ? 'c:' : '';   // 要素の接頭辞 (c: と a: は宣言する)
  const a = browser && r() < 0.5 ? 'a:' : '';
  const C_NS = 'http://schemas.openxmlformats.org/drawingml/2006/chart';
  const A_NS = 'http://schemas.openxmlformats.org/drawingml/2006/main';
  const el = (n: string, attrs: string, body: string | null) => '<' + p + n + attrs + (body === null ? '/>' : '>' + body + '</' + p + n + '>');
  const ael = (n: string, attrs: string, body: string | null) => '<' + a + n + attrs + (body === null ? '/>' : '>' + body + '</' + a + n + '>');
  const v = (n: string, val: string | null) => el(n, val === null ? '' : ' val="' + esc(val) + '"', null);
  const maybe = (f: () => string, q = 0.5) => r() < q ? f() : '';
  const text = () => pick(['', 'A', '売上', 'A & B', ' sp ', '\u3042', '😀', '"q"', '系列', '<x>', browser ? 'tab\tx\ny' : 'tab']);
  const numS = () => pick(['1', '2.5', '-3', ' 4 ', '', 'abc', '1e3', '0x10', 'Infinity', '-0', '45383', '0', '100', '1e-7', '12345678901234567890']);
  const idx = () => pick(['0', '1', '2', '5', '6', '7', '12', '13', '18', '24', '-1', '-6', '1.5', '-0', '1e3', '', 'x', '3', '4']);
  const bool = () => pick([null, '1', '0', 'true', 'false', '', 'x']);
  const hex = () => pick(['FF0000', 'ff00ff00', '#123456', '00FF00', '12345', 'GG0000', ' 0000FF ', 'FFFFFFFF', 'abcdef']);
  const mods = () => {
    let o = '';
    for (let i = ri(4); i > 0; i--) o += ael(pick(['lumMod', 'lumOff', 'satMod', 'satOff', 'hueMod', 'hueOff', 'comp', 'inv', 'gray', 'tint', 'shade', 'alpha', 'alphaMod', 'alphaOff', 'gamma', 'red']),
      r() < 0.8 ? ' val="' + pick(['50000', '75000', '100000', '-20000', '250000', '0', 'x', '', '1.5', '60000', '5400000']) + '"' : '', null);
    return o;
  };
  const colorEl = () => {
    const k = ri(8);
    const m = r() < 0.5 ? mods() : '';
    const b = (n: string, at: string) => ael(n, at, m || null);
    if (k === 0) return b('srgbClr', ' val="' + hex() + '"');
    if (k === 1) return b('scrgbClr', ' r="' + pick(['0', '50000', '100000', '200000', '-1', 'x']) + '" g="' + pick(['0', '25000', '100000']) + '" b="' + pick(['3000', '75000', '100']) + '"');
    if (k === 2) return b('hslClr', ' hue="' + pick(['0', '5400000', '21600000', '-60000', 'x']) + '" sat="' + pick(['100000', '50000', '200000', '-1']) + '" lum="' + pick(['50000', '0', '100000', '25000']) + '"');
    if (k === 3) return b('sysClr', (r() < 0.6 ? ' val="' + pick(['window', 'windowText', 'x']) + '"' : '') + (r() < 0.5 ? ' lastClr="' + hex() + '"' : ''));
    if (k === 4) return b('prstClr', r() < 0.9 ? ' val="' + pick(['red', 'navy', 'grey', 'lightGray', 'foo', 'Red', '']) + '"' : '');
    if (k === 5) return b('schemeClr', r() < 0.9 ? ' val="' + pick(['accent1', 'accent2', 'tx1', 'bg1', 'tx2', 'bg2', 'dk1', 'phClr', 'foo', 'accent6', 'hlink', '']) + '"' : '');
    if (k === 6) return ael('foo', '', null);
    return '';
  };
  const fill = () => {
    const k = ri(4);
    if (k === 0) return ael('solidFill', '', colorEl() || null);
    if (k === 1) return ael('gradFill', '', ael('gsLst', '', ael('gs', ' pos="0"', colorEl() || null) + maybe(() => ael('gs', ' pos="100000"', colorEl() || null))));
    if (k === 2) return ael('noFill', '', null);
    return '';
  };
  const spPr = () => el('spPr', '', fill() + maybe(() => ael('ln', '', pick([ael('solidFill', '', colorEl() || null), ael('noFill', '', null), '']))));
  const cache = (numeric: boolean) => {
    const n = pick(['0', '1', '2', '3', '5', '1.5', '-3', 'x', '', '20000']);
    let pts = '';
    for (let i = ri(6); i > 0; i--) {
      const id = pick(['0', '1', '2', '3', '4', '1.5', '-1', '9999', '10000', 'x', '', '-0']);
      pts += el('pt', r() < 0.95 ? ' idx="' + id + '"' : '', r() < 0.9 ? el('v', '', esc(numeric ? numS() : r() < 0.3 ? numS() : text())) : null);
    }
    const fc = r() < 0.5 ? el('formatCode', '', esc(pick(['General', 'yyyy/m/d', '0.0', '', 'm"月"d"日"', '0%', '[h]:mm', 'aaa', '#,##0']))) : '';
    return fc + (r() < 0.9 ? v('ptCount', n) : '') + pts;
  };
  const ref = () => {
    const k = ri(7);
    if (k === 0) return el('strRef', '', el('f', '', 'Sheet1!$A$1') + maybe(() => el('strCache', '', cache(false)), 0.85));
    if (k === 1) return el('numRef', '', el('f', '', 'Sheet1!$B$1') + maybe(() => el('numCache', '', cache(true)), 0.85));
    if (k === 2) return el('multiLvlStrRef', '', el('multiLvlStrCache', '', v('ptCount', pick(['2', '3', '1.5'])) + el('lvl', '', cache(false)) + maybe(() => el('lvl', '', cache(false)))));
    if (k === 3) return el('strLit', '', cache(false));
    if (k === 4) return el('numLit', '', cache(true));
    if (k === 5) return el('numRef', '', el('f', '', 'x'));
    return '';
  };
  const richTx = () => {
    const k = ri(4);
    if (k === 0) { let ps = ''; for (let i = ri(3); i >= 0; i--) ps += ael('p', '', ael('r', '', ael('t', '', esc(text()))) + maybe(() => ael('r', '', ael('t', '', esc(text()))))); return el('tx', '', el('rich', '', ael('bodyPr', '', null) + ps)); }
    if (k === 1) return el('tx', '', ref() || el('strRef', '', el('strCache', '', cache(false))));
    if (k === 2) return el('tx', '', el('v', '', esc(text())));
    return '';
  };
  const dLbls = () => el('dLbls', '', (r() < 0.3 ? v('delete', bool()) : '') + ['showVal', 'showPercent', 'showCatName', 'showSerName'].map(n => maybe(() => v(n, bool()), 0.35)).join(''));
  const groups = ['barChart', 'bar3DChart', 'lineChart', 'line3DChart', 'stockChart', 'radarChart', 'surfaceChart', 'areaChart', 'pieChart', 'pie3DChart', 'ofPieChart', 'doughnutChart', 'scatterChart', 'bubbleChart', 'fooChart'];
  const axIds = ['1', '2', '3', '4', '5'];
  const ser = (g: string) => {
    const sc = g === 'scatterChart' || g === 'bubbleChart';
    let o = maybe(() => v('idx', idx()), 0.85) + maybe(() => v('order', '0'), 0.3) + maybe(richTx, 0.6) + maybe(spPr, 0.6)
      + maybe(() => el('marker', '', maybe(() => v('symbol', pick(['none', 'circle', '', 'square'])), 0.8)), 0.4) + maybe(dLbls, 0.25);
    for (let i = ri(3); i > 0; i--) o += el('dPt', '', v('idx', pick(['0', '1', '2', '1.5', '-1', '7'])) + maybe(spPr, 0.8));
    const swap = r() < 0.1;
    o += maybe(() => el((sc !== swap) ? 'xVal' : 'cat', '', ref()), 0.8);
    o += maybe(() => el((sc !== swap) ? 'yVal' : 'val', '', ref()), 0.9);
    return el('ser', '', o);
  };
  const group = () => {
    const g = pick(groups);
    let o = maybe(() => v('barDir', pick(['bar', 'col', null])), 0.5) + maybe(() => v('grouping', pick(['clustered', 'stacked', 'percentStacked', 'standard', 'Stacked', null])), 0.6)
      + maybe(() => v('varyColors', bool()), 0.4) + maybe(() => v('marker', pick(['0', '1', null])), 0.2) + maybe(() => v('scatterStyle', pick(['marker', 'none', 'lineMarker', null])), 0.3);
    for (let i = ri(4); i > 0; i--) o += ser(g);
    o += maybe(dLbls, 0.2);
    for (let i = ri(3); i > 0; i--) o += v('axId', r() < 0.95 ? pick(axIds) : null);
    return el(g, '', o);
  };
  const axis = () => {
    const n = pick(['catAx', 'valAx', 'valAx', 'dateAx', 'serAx', 'fooAx']);
    return el(n, '', maybe(() => v('axId', pick(axIds)), 0.95)
      + maybe(() => el('scaling', '', maybe(() => v('orientation', pick(['maxMin', 'minMax', null])), 0.7) + maybe(() => v('max', pick(['200', '1.5', '', 'x', null, '-5'])), 0.3) + maybe(() => v('min', pick(['0', '-1', '', 'x', null])), 0.3)), 0.7)
      + maybe(() => v('delete', bool()), 0.3) + maybe(() => v('axPos', pick(['b', 't', 'l', 'r', '', null])), 0.7)
      + maybe(() => el('title', '', richTx()), 0.4));
  };
  let plot = maybe(() => el('layout', '', null), 0.3);
  for (let i = ri(3) + (r() < 0.9 ? 1 : 0); i > 0; i--) plot += group();
  for (let i = ri(4); i > 0; i--) plot += axis();
  if (r() < 0.2) plot = axis() + plot;
  const chart = maybe(() => el('title', '', maybe(richTx, 0.7) + maybe(() => v('overlay', '0'), 0.3)), 0.5) + maybe(() => v('autoTitleDeleted', bool()), 0.4)
    + (r() < 0.95 ? el('plotArea', '', plot) : '') + maybe(() => el('legend', '', maybe(() => v('legendPos', pick(['l', 'r', 'tr', 't', 'b', 'x', '', null])), 0.8) + maybe(() => v('delete', bool()), 0.2)), 0.6)
    + maybe(() => v('dispBlanksAs', pick(['gap', 'zero', 'span', 'x', '', null])), 0.4);
  const decl = ' xmlns' + (p ? ':c' : '') + '="' + C_NS + '"' + (a ? ' xmlns:a="' + A_NS + '"' : ' xmlns:a="' + A_NS + '"');
  const rootK = ri(10);
  let xml = rootK < 8 ? '<' + p + 'chartSpace' + decl + '>' + el('chart', '', chart) + '</' + p + 'chartSpace>'
    : rootK === 8 ? '<' + p + 'chart' + decl + '>' + chart + '</' + p + 'chart>' : '<' + p + 'other' + decl + '>' + el('chart', '', chart) + '</' + p + 'other>';
  if (browser && r() < 0.1) xml = xml.slice(0, ri(xml.length));   // 途中で切れた XML
  if (browser && r() < 0.05) xml = xml.replace('<' + p + 'v>', '<' + p + 'v><![CDATA[7]]>');
  // テーマ (parseTheme の結果の形)。名前の無い accent や、ふつうでない名前も入れる
  let theme: OfficeTheme | null = null;
  if (r() < 0.7) {
    const colors: Record<string, string> = {};
    for (const k of ['dk1', 'lt1', 'dk2', 'lt2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink']) if (r() < 0.9) colors[k] = '#' + (ri(0x1000000)).toString(16).padStart(6, '0').toUpperCase();
    for (const k of ['accent0', 'accent-5', 'accent2.5', 'accent1001', 'foo', 'phClr']) if (r() < 0.15) colors[k] = '#' + (ri(0x1000000)).toString(16).padStart(6, '0').toUpperCase();
    theme = { colors, fonts: { majorLatin: null, majorEa: null, minorLatin: null, minorEa: null }, lineW: [9525] };
  }
  return { xml, theme };
}

/** キーを並べ替えて JSON にする (undefined の性質は落とす。並びの中の undefined は null) */
export function canon(x: unknown): string {
  return JSON.stringify(x, (_k, val) => val && typeof val === 'object' && !Array.isArray(val) ? Object.fromEntries(Object.entries(val).sort(([p], [q]) => p < q ? -1 : p > q ? 1 : 0)) : val);
}
