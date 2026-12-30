// 【凍結 0.10781】0.10672 までの src/office-core/docx.ts の書式の要素の読み (readPPr・readRPr・readBorder・shdFill・ilvlOf)。
// 試験で rust/kernels/src/office/ooxml/docx.rs と比べる。直さない
import { ooxmlAttr, hex6, mixHex, ooxmlChild, ooxmlChildren, ooxmlNum, onOff } from '../../../src/office-core/common/prelude';
import type { WBorder, WPPr, WRPr } from '../../../src/office-core/ooxml/docx';
interface WTab { pos: number; val: string | null; leader: string | null; }
const HIGHLIGHT: Record<string, string> = { yellow: '#FFFF00', green: '#00FF00', cyan: '#00FFFF', magenta: '#FF00FF', blue: '#0000FF', red: '#FF0000',
  darkBlue: '#000080', darkCyan: '#008080', darkGreen: '#008000', darkMagenta: '#800080', darkRed: '#800000',
  darkYellow: '#808000', darkGray: '#808080', lightGray: '#C0C0C0', black: '#000000', white: '#FFFFFF' };
export function ilvlOf(v: string | null | undefined): number {
  const n = Math.trunc(ooxmlNum(v, 0));
  return n >= 0 && n <= 8 ? n : n > 8 ? 8 : 0;
}
export function shdFill(c: Element): string | null {
  const fl = ooxmlAttr(c, 'fill'), val = ooxmlAttr(c, 'val') || '', col = ooxmlAttr(c, 'color');
  const fill = fl && fl !== 'auto' ? hex6(fl) : null;
  const fore = col && col !== 'auto' ? hex6(col) : null;
  if (val === 'solid') return fore || '#000000';
  const m = /^pct(\d{1,3})$/.exec(val);
  if (m && Number(m[1]) > 0 && Number(m[1]) <= 100) return mixHex(fill || '#FFFFFF', fore || '#000000', Number(m[1]) / 100);
  return fill;
}
export function readPPr(el: Element | null, P0: WPPr): WPPr {
  if (!el) return P0;
  const P: WPPr = { ...P0 };
  for (const c of ooxmlChildren(el)) {
    switch (c.localName) {
      case 'jc': P.jc = ooxmlAttr(c, 'val'); break;
      case 'ind': {
        const l = ooxmlAttr(c, 'left') ?? ooxmlAttr(c, 'start'); if (l !== null) P.indL = ooxmlNum(l, 0);
        const r = ooxmlAttr(c, 'right') ?? ooxmlAttr(c, 'end'); if (r !== null) P.indR = ooxmlNum(r, 0);
        const hg = ooxmlAttr(c, 'hanging'), fl = ooxmlAttr(c, 'firstLine');
        if (hg !== null) P.indF = -ooxmlNum(hg, 0); else if (fl !== null) P.indF = ooxmlNum(fl, 0);
        const lc = ooxmlAttr(c, 'leftChars') ?? ooxmlAttr(c, 'startChars'); if (lc !== null) P.indLC = ooxmlNum(lc, 0);
        const hc = ooxmlAttr(c, 'hangingChars'), fc = ooxmlAttr(c, 'firstLineChars');
        if (hc !== null) P.indFC = -ooxmlNum(hc, 0); else if (fc !== null) P.indFC = ooxmlNum(fc, 0);
        const rc = ooxmlAttr(c, 'rightChars') ?? ooxmlAttr(c, 'endChars'); if (rc !== null) P.indRC = ooxmlNum(rc, 0);
        break;
      }
      case 'spacing': {
        const g = (n: string) => ooxmlAttr(c, n);
        if (g('before') !== null) P.spB = ooxmlNum(g('before'), 0);
        if (g('after') !== null) P.spA = ooxmlNum(g('after'), 0);
        if (g('beforeLines') !== null) P.spBL = ooxmlNum(g('beforeLines'), 0);
        if (g('afterLines') !== null) P.spAL = ooxmlNum(g('afterLines'), 0);
        if (g('line') !== null) { P.line = ooxmlNum(g('line'), 240); P.lineRule = g('lineRule') || 'auto'; }
        if (g('beforeAutospacing') !== null) P.autoB = g('beforeAutospacing') === '1' || g('beforeAutospacing') === 'true';
        if (g('afterAutospacing') !== null) P.autoA = g('afterAutospacing') === '1' || g('afterAutospacing') === 'true';
        break;
      }
      case 'numPr': {
        const il = ooxmlChild(c, 'ilvl'), ni = ooxmlChild(c, 'numId');
        if (ni) P.numId = ooxmlAttr(ni, 'val');
        if (il) P.ilvl = ilvlOf(ooxmlAttr(il, 'val'));   // 【変更 0.857】0〜8 に収める
        break;
      }
      case 'pageBreakBefore': P.pbb = onOff(c); break;
      case 'contextualSpacing': P.ctxSp = onOff(c); break;
      case 'snapToGrid': P.snap = onOff(c); break;
      case 'shd': P.shd = shdFill(c); break;
      case 'pBdr': {
        const b: Record<string, WBorder> = { ...P.bdr };
        for (const k of ooxmlChildren(c)) b[k.localName] = readBorder(k);
        P.bdr = b;
        break;
      }
      case 'tabs': {
        const t = new Map<number, WTab>(P.tabs || []);
        for (const tb of ooxmlChildren(c, 'tab')) {
          const pos = ooxmlNum(ooxmlAttr(tb, 'pos'), 0), v = ooxmlAttr(tb, 'val');
          if (v === 'clear') t.delete(pos); else t.set(pos, { pos, val: v, leader: ooxmlAttr(tb, 'leader') });
        }
        P.tabs = t;
        break;
      }
      case 'outlineLvl': P.outline = ooxmlNum(ooxmlAttr(c, 'val'), null); break;
      case 'textDirection': P.textDir = ooxmlAttr(c, 'val'); break;
    }
  }
  return P;
}
// 罫線の指定 (w:val・sz・color・space) を読む。none・nil は「線なし」
export function readBorder(el: Element): WBorder;
export function readBorder(el: Element | null): WBorder | null;
export function readBorder(el: Element | null): WBorder | null {
  if (!el) return null;
  const v = ooxmlAttr(el, 'val');
  if (!v || v === 'nil' || v === 'none') return { none: true };
  return { val: v, sz: ooxmlNum(ooxmlAttr(el, 'sz'), 4), color: hex6(ooxmlAttr(el, 'color')) || '#000000', space: ooxmlNum(ooxmlAttr(el, 'space'), 0) };
}
// XML スキーマの真偽の値 (1・true・on) が真か
const xsdOn = (v: string | null) => v === '1' || v === 'true' || v === 'on';
// 文字の書式 (w:rPr) を読み、受け継いだ書式 R0 に重ねる
export function readRPr(el: Element | null, R0: WRPr): WRPr {
  if (!el) return R0;
  const R: WRPr = { ...R0 };
  for (const c of ooxmlChildren(el)) {
    switch (c.localName) {
      case 'rFonts': {
        const g = (n: string) => ooxmlAttr(c, n);
        if (g('ascii')) { R.fA = g('ascii'); R.fAT = null; }
        if (g('hAnsi')) { R.fH = g('hAnsi'); R.fHT = null; }
        if (g('eastAsia')) { R.fE = g('eastAsia'); R.fET = null; }
        if (g('asciiTheme')) R.fAT = g('asciiTheme');
        if (g('hAnsiTheme')) R.fHT = g('hAnsiTheme');
        if (g('eastAsiaTheme')) R.fET = g('eastAsiaTheme');
        if (g('hint')) R.hintEa = g('hint') === 'eastAsia';   // 【追加 0.3485】
        break;
      }
      // 【追加 0.3485】文字の幅を合わせる・縦中横・割注 (I6)
      case 'fitText': { const v = ooxmlNum(ooxmlAttr(c, 'val'), 0); R.fitW = v > 0 ? v : 0; R.fitId = ooxmlAttr(c, 'id'); break; }
      case 'eastAsianLayout': {
        const on = (n: string) => xsdOn(ooxmlAttr(c, n));
        R.eaVert = on('vert');
        R.eaCombine = on('combine') ? (ooxmlAttr(c, 'combineBrackets') || 'none') : null;
        break;
      }
      case 'b': R.b = onOff(c); break;
      case 'i': R.i = onOff(c); break;
      case 'caps': R.caps = onOff(c); break;
      case 'smallCaps': R.smallCaps = onOff(c); break;
      case 'strike': R.strike = onOff(c); break;
      case 'dstrike': R.dstrike = onOff(c); break;
      case 'vanish': R.vanish = onOff(c); break;
      case 'color': { const v = ooxmlAttr(c, 'val'); R.color = v && v !== 'auto' ? hex6(v) : null; break; }
      case 'sz': R.sz = ooxmlNum(ooxmlAttr(c, 'val'), R.sz); break;
      case 'highlight': R.hl = HIGHLIGHT[ooxmlAttr(c, 'val')!] || null; break;
      case 'u': { const v = ooxmlAttr(c, 'val'); R.u = v && v !== 'none' ? v : null; R.uColor = hex6(ooxmlAttr(c, 'color')); break; }
      case 'shd': R.shd = shdFill(c); break;
      case 'vertAlign': { const v = ooxmlAttr(c, 'val'); R.va = v === 'superscript' || v === 'subscript' ? v : null; break; }
      case 'em': { const v = ooxmlAttr(c, 'val'); R.em = v && v !== 'none' ? v : null; break; }
      case 'spacing': R.spacing = ooxmlNum(ooxmlAttr(c, 'val'), 0); break;
      case 'position': R.pos = ooxmlNum(ooxmlAttr(c, 'val'), 0); break;
      case 'bdr': R.bdr = readBorder(c); break;
      case 'w': R.w = ooxmlNum(ooxmlAttr(c, 'val'), 100); break;
    }
  }
  return R;
}

