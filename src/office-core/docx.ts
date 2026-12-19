import { OfficeError, ooxmlAll, ooxmlAttr, fontStack, hex6, mixHex, ooxmlChild, ooxmlChildren, makeMedia, ooxmlNum, onOff, parseTheme, ooxmlPath, ptToPx, readRels, relOfType } from './prelude';
import type { OfficeMedia, OfficeRel, OfficeTheme, OfficeUrls, OfficeZip } from './prelude';
import { TWIPS_PER_PT } from './units';
/** 【追加 0.857】番号の階層 (w:ilvl) を 0〜8 の整数にして返す。0.802 までは範囲を見なかったので、w:ilvl="-1000000000000" の docx を内蔵の表示で開くと、
 * nextNumber の「これより深い階層を戻す」輪が 10^12 回まわり、画面が止まったままになった (0.802 のレビューの D2) */
function ilvlOf(v: string | null | undefined): number {
  const n = Math.trunc(ooxmlNum(v, 0));
  return n >= 0 && n <= 8 ? n : n > 8 ? 8 : 0;
}   // 【変更 0.442】0.441 まではここで決めていた
/** 【追加 0.953】w:shd (網掛け) の塗りの色。w:val が solid なら w:color (auto は黒) で塗り、pctNN なら w:fill に w:color を NN % 混ぜる。
 * そのほかは w:fill。0.952 までは w:fill だけを見たので、solid の黒地に白い字の見出しが白地に白い字になった (0.952 のレビュー F-6) */
export function shdFill(c: Element): string | null {
  const fl = ooxmlAttr(c, 'fill'), val = ooxmlAttr(c, 'val') || '', col = ooxmlAttr(c, 'color');
  const fill = fl && fl !== 'auto' ? hex6(fl) : null;
  const fore = col && col !== 'auto' ? hex6(col) : null;
  if (val === 'solid') return fore || '#000000';
  const m = /^pct(\d{1,3})$/.exec(val);
  if (m && Number(m[1]) > 0 && Number(m[1]) <= 100) return mixHex(fill || '#FFFFFF', fore || '#000000', Number(m[1]) / 100);
  return fill;
}
// 【追加 0.324】型。罫線 1 本 (none は「線なし」の指定。sz は 1/8 pt)
export interface WBorder { none?: boolean; val?: string; sz?: number; color?: string; space?: number; }   // none でなければ val・sz・color・space がそろう
interface WTab { pos: number; val: string | null; leader: string | null; }
/** 段落の書式 (w:pPr を読んだもの。長さは twip) */
export interface WPPr {
  jc?: string | null; indL?: number; indR?: number; indF?: number; indLC?: number; indFC?: number; indRC?: number;
  spB?: number; spA?: number; spBL?: number; spAL?: number; line?: number; lineRule?: string; autoB?: boolean; autoA?: boolean;
  numId?: string | null; ilvl?: number; pbb?: boolean; ctxSp?: boolean; snap?: boolean; shd?: string | null;
  bdr?: Record<string, WBorder>; tabs?: Map<number, WTab>; outline?: number | null; textDir?: string | null;
}
/** 文字の書式 (w:rPr を読んだもの。f* は書体、f*T はテーマの書体、sz は半ポイント。_css は作った CSS の控え) */
export interface WRPr {
  fA?: string | null; fAT?: string | null; fH?: string | null; fHT?: string | null; fE?: string | null; fET?: string | null;
  b?: boolean; i?: boolean; caps?: boolean; smallCaps?: boolean; strike?: boolean; dstrike?: boolean; vanish?: boolean;
  color?: string | null; sz?: number; hl?: string | null; u?: string | null; uColor?: string | null; shd?: string | null;
  va?: string | null; em?: string | null; spacing?: number; pos?: number; bdr?: WBorder | null; w?: number; _css?: string;
  /** 【追加 0.3485】fitW・fitId: 文字の幅を合わせる (w:fitText。twip と組の番号)、eaVert: 縦中横、eaCombine: 割注 (かっこの種類か '')、
   *  hintEa: 東アジアの書体を先に (rFonts の hint="eastAsia")。OOXML を OSS と比べた結果_20261212 の I6 */
  fitW?: number; fitId?: string | null; eaVert?: boolean; eaCombine?: string | null; hintEa?: boolean; _ea?: WRPr;
}
/** スタイル 1 つ (cond は表の条件付き書式: 見出し行・縞模様など) */
export interface WStyle {
  type: string | null; basedOn: string | null; pPr: Element | null; rPr: Element | null; tblPr: Element | null; tcPr: Element | null;
  cond: Map<string, { pPr: Element | null; rPr: Element | null; tblPr: Element | null; tcPr: Element | null; trPr: Element | null }>; name: string;
}
/** 表のスタイルを継承の順に重ねたもの */
export interface WTableStyle {
  tblPr: Element[]; tcPr: Element[]; pPr: WPPr; rPr: WRPr;
  cond: Map<string, { pPr: WPPr; rPr: WRPr; tblPr: Element[]; tcPr: Element[] }>;
}
/** 箇条書きの 1 段 */
export interface WLvl {
  start: number; fmt: string; text: string; suff: string; restart: number | null; isLgl: boolean; jc: string | null;
  pPr: Element | null; rPr: Element | null;
}
interface WNum { abs: string | null; ov: Map<number, { start: number | null; lvl: WLvl | null }>; }
/** 行の高さを決めるのに使うセクションの値 (文書グリッド) */
interface WSectGrid { grid?: { pitch?: number; type?: string } | null; }
/** 中身を流し込む先 (表のセルの中など、改ページしない流れ) */
export interface WFlow { cur: { notes: any[] } | null; append(el: Node, keep?: boolean): void; breakPage(): void; }
// -------------------------------------------------------------------------------------------------
// Word 文書 (docx / docm / dotx) を読んで描く
//
// ページの区切り: Word のような正確な割り付けはしない。次の位置でだけ
// 用紙を改める。
//   ・改ページ (w:br type="page")・段落前で改ページ・セクション区切り
//   ・Word が最後に保存したときの改ページ位置 (w:lastRenderedPageBreak)
// Word で保存した文書には最後の印が入っているので、だいたい Word と同じ
// 位置で用紙が分かれる。用紙からあふれる分は、用紙を縦に伸ばして見せる。
// -------------------------------------------------------------------------------------------------
const HIGHLIGHT: Record<string, string> = { yellow: '#FFFF00', green: '#00FF00', cyan: '#00FFFF', magenta: '#FF00FF', blue: '#0000FF', red: '#FF0000',
  darkBlue: '#000080', darkCyan: '#008080', darkGreen: '#008000', darkMagenta: '#800080', darkRed: '#800000',
  darkYellow: '#808000', darkGray: '#808080', lightGray: '#C0C0C0', black: '#000000', white: '#FFFFFF' };
// Symbol / Wingdings の私用領域の文字 → 見た目の近い Unicode
const SYM_MAP: Record<string, Record<number, string>> = {
  symbol: { 0xB7: '•', 0xA7: '♣', 0xA8: '♦', 0xA9: '♥', 0xAA: '♠', 0xAE: '→', 0xAC: '←', 0xAD: '↑', 0xAF: '↓', 0xB0: '°', 0xB1: '±',
    0xB4: '×', 0xB8: '÷', 0xD7: '⋅', 0xE0: '◊', 0xA3: '≤', 0xB3: '≥', 0xB9: '≠', 0xBA: '≡', 0xBB: '≈', 0xA5: '∞', 0xD6: '√',
    0xE5: '∑', 0xF2: '∫', 0xB6: '∂', 0xC6: '∅', 0xCE: '∈', 0xDE: '⇒', 0xDB: '⇔', 0xB2: '″', 0xA2: '′', 0x2D: '−', 0x2A: '∗',
    // 【追加 0.3524】Symbol の残り (Adobe の Symbol の符号表による。0.3523 までは「•」にしていた)
    0x22: '∀', 0x24: '∃', 0x27: '∋', 0x40: '≅', 0x5C: '∴', 0x5E: '⊥', 0x7E: '∼', 0x6A: 'ϕ', 0x76: 'ϖ', 0x4A: 'ϑ', 0x56: 'ς',
    0xA1: 'ϒ', 0xA4: '⁄', 0xA6: 'ƒ', 0xAB: '↔', 0xB5: '∝', 0xBC: '…', 0xBD: '⏐', 0xBE: '⎯', 0xBF: '↵', 0xC0: 'ℵ', 0xC1: 'ℑ',
    0xC2: 'ℜ', 0xC3: '℘', 0xC4: '⊗', 0xC5: '⊕', 0xC7: '∩', 0xC8: '∪', 0xC9: '⊃', 0xCA: '⊇', 0xCB: '⊄', 0xCC: '⊂', 0xCD: '⊆',
    0xCF: '∉', 0xD0: '∠', 0xD1: '∇', 0xD2: '®', 0xD3: '©', 0xD4: '™', 0xD5: '∏', 0xD8: '¬', 0xD9: '∧', 0xDA: '∨', 0xDC: '⇐',
    0xDD: '⇑', 0xDF: '⇓', 0xE1: '〈', 0xE2: '®', 0xE3: '©', 0xE4: '™', 0xE6: '⎛', 0xE7: '⎜', 0xE8: '⎝', 0xE9: '⎡', 0xEA: '⎢',
    0xEB: '⎣', 0xEC: '⎧', 0xED: '⎨', 0xEE: '⎩', 0xEF: '⎪', 0xF1: '〉', 0xF3: '⌠', 0xF4: '⎮', 0xF5: '⌡', 0xF6: '⎞', 0xF7: '⎟',
    0xF8: '⎠', 0xF9: '⎤', 0xFA: '⎥', 0xFB: '⎦', 0xFC: '⎫', 0xFD: '⎬', 0xFE: '⎭' },
  wingdings: { 0x9F: '•', 0xA7: '▪', 0x6C: '●', 0x6D: '❍', 0x6E: '■', 0x6F: '□', 0x70: '◻', 0x71: '❑', 0x72: '❒', 0x75: '◆', 0x76: '❖',
    0x77: '◆', 0xA1: '○', 0xA4: '◉', 0xA8: '◻', 0xAB: '★', 0xD8: '➢', 0xE0: '➔', 0xE8: '➔', 0xF0: '⇨', 0xFB: '✗', 0xFC: '✓',
    0xFD: '☒', 0xFE: '☑', 0x4A: '☺', 0x4C: '☹', 0x46: '☞', 0x2A: '✉', 0x28: '☎', 0x3F: '✍', 0x41: '✌', 0x43: '👍' }
};
const GREEK = 'ΑΒΧΔΕΦΓΗΙϑΚΛΜΝΟΠΘΡΣΤΥςΩΞΨΖ';
// 記号の書体 (Wingdings・Symbol) の文字の番号を、普通の文字に置き換える
export function mapSymbol(font: string | null, code: number) {
  const fn = (font || '').toLowerCase();
  let c = code >= 0xF000 && code <= 0xF0FF ? code - 0xF000 : code;
  if (/wingdings/.test(fn)) return SYM_MAP.wingdings[c] || '•';
  if (/symbol/.test(fn)) {
    if (SYM_MAP.symbol[c]) return SYM_MAP.symbol[c];
    if (c >= 0x41 && c <= 0x5A) return GREEK[c - 0x41];
    if (c >= 0x61 && c <= 0x7A) return GREEK[c - 0x61].toLowerCase();
    return c >= 0x20 && c < 0x7F ? String.fromCharCode(c) : '•';
  }
  return code >= 0xF000 && code <= 0xF0FF ? '•' : String.fromCharCode(code);
}

// ---- 番号の書式 ----------------------------------------------------------------------------------
const AIUEO = 'アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワヲン';
const AIUEO_H = 'ｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾛﾜｦﾝ';
const IROHA = 'イロハニホヘトチリヌルヲワカヨタレソツネナラムウヰノオクヤマケフコエテアサキユメミシヱヒモセス';
const IROHA_H = 'ｲﾛﾊﾆﾎﾍﾄﾁﾘﾇﾙｦﾜｶﾖﾀﾚｿﾂﾈﾅﾗﾑｳヰﾉｵｸﾔﾏｹﾌｺｴﾃｱｻｷﾕﾒﾐｼヱﾋﾓｾｽ';
// 数を漢数字にする (legal なら 壱・弐・参・拾 の大字)
function kanjiNum(n: number, legal: boolean): string {
  const D = legal ? ['〇', '壱', '弐', '参', '四', '伍', '六', '七', '八', '九'] : ['〇', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
  if (n <= 0) return D[0];
  const units: [number, string][] = [[10000, '万'], [1000, '千'], [100, '百'], [10, legal ? '拾' : '十']];
  let s = '';
  for (const [u, ch] of units) {
    const q = Math.floor(n / u);
    if (q) { s += (q === 1 && u !== 10000 ? '' : (u === 10000 ? kanjiNum(q, legal) : D[q])) + ch; n %= u; }
  }
  if (n) s += D[n];
  return s;
}
// 数をローマ数字にする (1〜3999。外ならそのままの数)
export function roman(n: number) {
  if (n <= 0 || n >= 4000) return String(n);
  const t: [number, string][] = [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
  let s = '';
  for (const [v, c] of t) while (n >= v) { s += c; n -= v; }
  return s;
}
function letters(n: number) {
  if (n <= 0) return '';
  n = Math.min(n, 780);   // 【修正 0.185】Word と同じく ZZ…(30 文字) まで。大きな開始番号で巨大な文字列を作っていた
  const ch = String.fromCharCode(65 + (n - 1) % 26);
  return ch.repeat(Math.floor((n - 1) / 26) + 1);
}
export function fmtListNum(n: number, fmt: string) {   // 【変更 0.3528】.doc の箇条書きでも使う
  switch (fmt) {
    case 'decimalZero': return n < 10 ? '0' + n : String(n);
    case 'upperRoman': return roman(n);
    case 'lowerRoman': return roman(n).toLowerCase();
    case 'upperLetter': return letters(n);
    case 'lowerLetter': return letters(n).toLowerCase();
    case 'ordinal': return n + (n % 10 === 1 && n % 100 !== 11 ? 'st' : n % 10 === 2 && n % 100 !== 12 ? 'nd' : n % 10 === 3 && n % 100 !== 13 ? 'rd' : 'th');
    case 'decimalFullWidth': case 'decimalFullWidth2': return String(n).replace(/\d/g, d => String.fromCharCode(0xFF10 + Number(d)));
    case 'decimalEnclosedCircle': case 'decimalEnclosedCircleChinese':
      if (n >= 1 && n <= 20) return String.fromCharCode(0x2460 + n - 1);
      if (n >= 21 && n <= 35) return String.fromCharCode(0x3251 + n - 21);
      if (n >= 36 && n <= 50) return String.fromCharCode(0x32B1 + n - 36);
      return String(n);
    case 'decimalEnclosedFullstop': return n >= 1 && n <= 20 ? String.fromCharCode(0x2488 + n - 1) : n + '.';
    case 'decimalEnclosedParen': return n >= 1 && n <= 20 ? String.fromCharCode(0x2474 + n - 1) : '(' + n + ')';
    case 'aiueo': return AIUEO_H[(n - 1) % 46] || '';
    case 'aiueoFullWidth': return AIUEO[(n - 1) % 46] || '';
    case 'iroha': return IROHA_H[(n - 1) % 47] || '';
    case 'irohaFullWidth': return IROHA[(n - 1) % 47] || '';
    case 'ideographTraditional': return '甲乙丙丁戊己庚辛壬癸'[(n - 1) % 10] || '';
    case 'ideographZodiac': case 'ideographZodiacTraditional': return '子丑寅卯辰巳午未申酉戌亥'[(n - 1) % 12] || '';
    case 'japaneseCounting': case 'chineseCounting': case 'chineseCountingThousand': case 'taiwaneseCounting':
    case 'taiwaneseCountingThousand': case 'ideographEnclosedCircle': case 'japaneseDigitalTenThousand': return kanjiNum(n, false);
    case 'japaneseLegal': case 'chineseLegalSimplified': return kanjiNum(n, true);
    case 'ideographDigital': case 'taiwaneseDigital': return String(n).replace(/\d/g, d => '〇一二三四五六七八九'[Number(d)]);
    case 'none': return '';
    default: return String(n);
  }
}

// ---- 書式の読み取り ------------------------------------------------------------------------------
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
// 罫線を CSS の border の値にする (太さは 1/8 pt、二重線などは double)
export function wBorderCss(b: WBorder | null | undefined) {
  if (!b || b.none) return 'none';
  let w = Math.max(0.5, (b.sz || 4) / 8);
  const val = b.val || 'single';
  let style = 'solid';
  if (/double|triple|thinThick|thickThin/.test(val)) { style = 'double'; w = Math.max(w, 2.25); }
  else if (/dotted/.test(val) && !/Dash/.test(val)) style = 'dotted';
  else if (/dash|Dash/.test(val)) style = 'dashed';
  else if (b.val === 'thick') w = Math.max(w, 1.5);
  return w + 'pt ' + style + ' ' + (b.color || '#000000');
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

// Word (docx) の文書: 部品 (document.xml・styles・numbering・図など) を読み、HTML にする
export class DocxDoc {
  // 【追加 0.294】TypeScript のための値の宣言 (JS から推し量った型)
  declare z: OfficeZip;
  declare info: { urls: OfficeUrls };
  declare urls: OfficeUrls;
  declare partCache: Map<string, { doc: Document; rels: Map<string, OfficeRel> } | null>;
  declare part: string;
  declare doc: Document;
  declare rels: Map<string, OfficeRel>;
  declare theme: OfficeTheme;
  declare defTab: number;
  declare evenOdd: boolean;
  declare mathLim: { int: string; nary: string };   // 【追加 0.3485】数式の大型演算子の上下の位置の既定 (m:mathPr の intLim・naryLim)
  declare notes: { fn: Map<string, Element>; en: Map<string, Element>; fnRels: Map<string, OfficeRel> | null; enRels: Map<string, OfficeRel> | null; };
  declare media: OfficeMedia;
  declare defP: WPPr;
  declare defR: WRPr;
  declare styles: Map<string, WStyle>;
  declare defParaStyle: string | null;
  declare defTableStyle: string | null;
  declare cacheP: Map<string, WPPr>;
  declare cacheR: Map<string, WRPr>;
  declare cacheT: Map<string, WTableStyle>;
  declare abs: Map<string, { lvls: Map<number, WLvl>; link: string | null }>;
  declare nums: Map<string, WNum>;
  declare counters: Map<string, (number | null)[]>;   // 段ごとの今の番号 (null はまだ数えていない)
  declare numStarted: Set<string>;
  // page-flow が prototype に足すもの (office-open が使う) 【追加 0.327】
  declare render: (host: HTMLElement, opts: { lrpb?: boolean; stale?: () => boolean }) => Promise<void>;
  declare pages: { el: HTMLElement }[] | undefined;
  constructor(z: OfficeZip, info: { urls: OfficeUrls }) {
    this.z = z;
    this.info = info;
    this.urls = info.urls;
    this.partCache = new Map();
  }
  // 文書の部品を読む: 本体 (document.xml) の場所を関係から引き、スタイル・番号・テーマ・脚注・節の設定などを読み込む
  async load() {
    const z = this.z;
    const rootRels = await readRels(z, '');
    const off = relOfType(rootRels, 'officeDocument');
    this.part = off ? off.target : 'word/document.xml';
    const doc = await z.xml(this.part);
    if (!doc) throw new OfficeError('文書の本体 (document.xml) が見つかりませんでした。');
    this.doc = doc;
    this.rels = await readRels(z, this.part);
    const rel = (t: string) => relOfType(this.rels, t);
    const thr = rel('theme');
    this.theme = parseTheme(thr ? await z.text(thr.target) : null, thr?.target);   // 【変更 0.9914】テーマの読みは部品 (ooxml.rs)
    const st = rel('styles');
    this.parseStyles(st ? await z.xml(st.target) : null);
    const nu = rel('numbering');
    this.parseNumbering(nu ? await z.xml(nu.target) : null);
    const se = rel('settings');
    const sd = se ? await z.xml(se.target) : null;
    this.defTab = 720;
    this.evenOdd = false;
    if (sd) {
      const dt = ooxmlAll(sd, 'defaultTabStop')[0];
      if (dt) this.defTab = ooxmlNum(ooxmlAttr(dt, 'val'), 720) || 720;
      this.evenOdd = !!onOff(ooxmlAll(sd, 'evenAndOddHeaders')[0]);
    }
    // 【追加 0.3485】数式の既定 (m:mathPr。積分は intLim、ほかの大型演算子は naryLim。無ければ積分は右肩、ほかは上下 (ECMA-376 22.1.2.48・70)
    const mp = sd ? ooxmlAll(sd, 'mathPr')[0] : null;
    const lim = (n: string, d: string) => ooxmlAttr(ooxmlChild(mp, n), 'val') || d;
    this.mathLim = { int: lim('intLim', 'subSup'), nary: lim('naryLim', 'undOvr') };
    this.notes = { fn: new Map(), en: new Map(), fnRels: null, enRels: null };
    for (const [k, type] of [['fn', 'footnotes'], ['en', 'endnotes']] as ['fn' | 'en', string][]) {
      const r = rel(type);
      if (!r) continue;
      const nd = await z.xml(r.target);
      if (!nd) continue;
      for (const n of ooxmlChildren(nd.documentElement)) { const id = ooxmlAttr(n, 'id'); if (id) this.notes[k].set(id, n); }
      this.notes[(k + 'Rels') as 'fnRels' | 'enRels'] = await readRels(z, r.target);
    }
    this.media = makeMedia(z, this.urls);
  }

  // ---- スタイル --------------------------------------------------------------------------------
  parseStyles(doc: Document | null) {
    this.defP = {};
    this.defR = { sz: 21 };
    this.styles = new Map();
    this.defParaStyle = null;
    this.defTableStyle = null;
    this.cacheP = new Map();
    this.cacheR = new Map();
    this.cacheT = new Map();
    if (!doc) return;
    const dd = ooxmlAll(doc, 'docDefaults')[0];
    if (dd) {
      this.defR = readRPr(ooxmlPath(dd, 'rPrDefault', 'rPr'), { sz: 20 });
      this.defP = readPPr(ooxmlPath(dd, 'pPrDefault', 'pPr'), {});
    } else this.defR = { sz: 20 };
    for (const s of ooxmlChildren(doc.documentElement, 'style')) {
      const id = ooxmlAttr(s, 'styleId');
      const type = ooxmlAttr(s, 'type');
      const cond: WStyle['cond'] = new Map();
      for (const c of ooxmlChildren(s, 'tblStylePr')) cond.set(ooxmlAttr(c, 'type') || '', { pPr: ooxmlChild(c, 'pPr'), rPr: ooxmlChild(c, 'rPr'), tblPr: ooxmlChild(c, 'tblPr'), tcPr: ooxmlChild(c, 'tcPr'), trPr: ooxmlChild(c, 'trPr') });
      if (!id) continue;   // 【変更 0.382】番号の無いスタイルは引けないので入れない
      this.styles.set(id, { type, basedOn: ooxmlAttr(ooxmlChild(s, 'basedOn'), 'val'), pPr: ooxmlChild(s, 'pPr'), rPr: ooxmlChild(s, 'rPr'), tblPr: ooxmlChild(s, 'tblPr'), tcPr: ooxmlChild(s, 'tcPr'), cond,
        name: ooxmlAttr(ooxmlChild(s, 'name'), 'val') || '' });
      const isDef = ooxmlAttr(s, 'default') === '1' || ooxmlAttr(s, 'default') === 'true';
      if (isDef && type === 'paragraph') this.defParaStyle = id;
      if (isDef && type === 'table') this.defTableStyle = id;
    }
  }
  // スタイルの継承 (basedOn) をたどり、いちばん元のスタイルから順の並びにする (循環と 32 段を超えるものは止める)
  chain(id: string | null) {
    const out: WStyle[] = [];
    const seen = new Set<string>();
    let s: WStyle | undefined;
    while (id && (s = this.styles.get(id)) && !seen.has(id) && out.length < 32) {
      seen.add(id);
      out.unshift(s);
      id = s.basedOn;
    }
    return out;
  }
  // スタイルの段落の書式 (継承を重ねたもの)。作ったものは覚えて使い回す
  styleP(id: string | null): WPPr {
    if (!id) return {};
    let P = this.cacheP.get(id);
    if (!P) {
      P = {};
      for (const s of this.chain(id)) P = readPPr(s.pPr, P);
      this.cacheP.set(id, P);
    }
    return P;
  }
  // スタイルの文字の書式 (継承を重ねたもの)。作ったものは覚えて使い回す
  styleR(id: string | null): WRPr {
    if (!id) return {};
    let R = this.cacheR.get(id);
    if (!R) {
      R = {};
      for (const s of this.chain(id)) R = readRPr(s.rPr, R);
      this.cacheR.set(id, R);
    }
    return R;
  }
  // 表のスタイル: 表全体の設定と、条件付きの書式 (見出し行・縞模様など)
  styleT(id: string | null): WTableStyle | null {
    if (!id) return null;
    let T = this.cacheT.get(id);
    if (T) return T;
    T = { tblPr: [], tcPr: [], pPr: {}, rPr: {}, cond: new Map() };
    for (const s of this.chain(id)) {
      if (s.tblPr) T.tblPr.push(s.tblPr);
      if (s.tcPr) T.tcPr.push(s.tcPr);
      T.pPr = readPPr(s.pPr, T.pPr);
      T.rPr = readRPr(s.rPr, T.rPr);
      for (const [k, v] of s.cond) {
        const cur = T.cond.get(k) || { pPr: {}, rPr: {}, tblPr: [], tcPr: [] };
        cur.pPr = readPPr(v.pPr, cur.pPr);
        cur.rPr = readRPr(v.rPr, cur.rPr);
        if (v.tblPr) cur.tblPr.push(v.tblPr);
        if (v.tcPr) cur.tcPr.push(v.tcPr);
        T.cond.set(k, cur);
      }
    }
    this.cacheT.set(id, T);
    return T;
  }

  // ---- 箇条書きの番号 -------------------------------------------------------------------------
  parseNumbering(doc: Document | null) {
    this.abs = new Map();
    this.nums = new Map();
    this.counters = new Map();
    this.numStarted = new Set();
    if (!doc) return;
    const readLvl = (l: Element): WLvl => ({
      start: ooxmlNum(ooxmlAttr(ooxmlChild(l, 'start'), 'val'), 1),
      fmt: ooxmlAttr(ooxmlChild(l, 'numFmt'), 'val') || 'decimal',
      text: ooxmlChild(l, 'lvlText') ? (ooxmlAttr(ooxmlChild(l, 'lvlText'), 'val') || '') : '',
      suff: ooxmlAttr(ooxmlChild(l, 'suff'), 'val') || 'tab',
      restart: ooxmlChild(l, 'lvlRestart') ? ooxmlNum(ooxmlAttr(ooxmlChild(l, 'lvlRestart'), 'val'), null) : null,
      isLgl: !!onOff(ooxmlChild(l, 'isLgl')),
      jc: ooxmlAttr(ooxmlChild(l, 'lvlJc'), 'val'),
      pPr: ooxmlChild(l, 'pPr'),
      rPr: ooxmlChild(l, 'rPr')
    });
    for (const a of ooxmlChildren(doc.documentElement, 'abstractNum')) {
      const lv = new Map<number, WLvl>();
      for (const l of ooxmlChildren(a, 'lvl')) lv.set(ilvlOf(ooxmlAttr(l, 'ilvl')), readLvl(l));
      const aid = ooxmlAttr(a, 'abstractNumId');
      if (aid) this.abs.set(aid, { lvls: lv, link: ooxmlAttr(ooxmlChild(a, 'numStyleLink'), 'val') });
    }
    for (const n of ooxmlChildren(doc.documentElement, 'num')) {
      const ov: WNum['ov'] = new Map();
      for (const o of ooxmlChildren(n, 'lvlOverride')) {
        const so = ooxmlChild(o, 'startOverride'), l = ooxmlChild(o, 'lvl');
        ov.set(ilvlOf(ooxmlAttr(o, 'ilvl')), { start: so ? ooxmlNum(ooxmlAttr(so, 'val'), null) : null, lvl: l ? readLvl(l) : null });
      }
      const nid = ooxmlAttr(n, 'numId');
      if (nid) this.nums.set(nid, { abs: ooxmlAttr(ooxmlChild(n, 'abstractNumId'), 'val'), ov });
    }
  }
  // 番号付けの定義 (numId) と段 (ilvl) から、その段の書式 (番号の形・字下げなど) を引く。スタイルにつないだ定義 (numStyleLink) もたどる
  lvlOf(numId: string, ilvl: number) {
    const n = this.nums.get(numId);
    if (!n) return null;
    let absId = n.abs;
    let a = absId ? this.abs.get(absId) : undefined;
    // numStyleLink: スタイル側の番号定義を使う
    for (let g = 0; a?.link && g < 4; g++) {
      const P = this.styleP(a.link);
      const n2 = P.numId ? this.nums.get(P.numId) : null;
      if (!n2) break;
      absId = n2.abs;
      a = absId ? this.abs.get(absId) : undefined;
    }
    if (!a) return null;
    const o = n.ov.get(ilvl);
    const lvl = o?.lvl || a.lvls.get(ilvl);
    return lvl ? { lvl, absId, a, ov: o, n } : null;
  }
  // 番号を 1 つ進めて文字を返す
  nextNumber(numId: string, ilvl: number) {
    const L = this.lvlOf(numId, ilvl);
    if (!L) return null;
    const { lvl, a } = L;
    const absId = L.absId || '';
    let cs = this.counters.get(absId);
    if (!cs) { cs = new Array<number | null>(9).fill(null); this.counters.set(absId, cs); }
    const key = numId + ':' + ilvl;
    if (L.ov && L.ov.start !== null && !this.numStarted.has(key)) { cs[ilvl] = null; this.numStarted.add(key); }
    const startOf = (k: number) => {
      const o = L.n.ov.get(k);
      if (o && o.start !== null) return o.start;
      const l = o?.lvl || a.lvls.get(k);
      return l ? l.start : 1;
    };
    cs[ilvl] = cs[ilvl] === null ? startOf(ilvl) : cs[ilvl] + 1;
    for (let k = ilvl + 1; k < 9; k++) {
      const l = a.lvls.get(k);
      if (!l || l.restart === null || l.restart === undefined || l.restart > ilvl) cs[k] = null;
    }
    let text = lvl.text;
    if (lvl.fmt === 'bullet') {
      const R = readRPr(lvl.rPr, {});
      const font = R.fA || R.fH || '';
      text = Array.from(text).map(ch => /symbol|wingdings/i.test(font) || ch.charCodeAt(0) >= 0xF000 ? mapSymbol(font, ch.charCodeAt(0)) : ch).join('');
    } else {
      text = text.replace(/%([1-9])/g, (_m: string, d: string) => {
        const k = Number(d) - 1;
        const v = cs[k] === null ? startOf(k) : cs[k];
        const ok = L.n.ov.get(k);
        const l = ok?.lvl || a.lvls.get(k) || lvl;
        // 【変更 0.3485】法令の番号 (isLgl) はその段の番号も算用数字にする (ECMA-376 17.9.4)。0.3484 までは上の段だけだった (E5)
        return fmtListNum(v, lvl.isLgl && k <= ilvl ? 'decimal' : l.fmt);
      });
    }
    return { text, lvl };
  }

  // ---- 書体・文字の大きさ ----------------------------------------------------------------------
  themeFont(t: string | null) {
    if (!t) return null;
    const f = this.theme.fonts;
    if (/^major/.test(t)) return /EastAsia/.test(t) ? f.majorEa : f.majorLatin;
    return /EastAsia/.test(t) ? f.minorEa : f.minorLatin;
  }
  fontsOf(R: WRPr) {
    const a = (R.fAT ? this.themeFont(R.fAT) : null) || R.fA || R.fH || (R.fHT ? this.themeFont(R.fHT) : null);
    const e = (R.fET ? this.themeFont(R.fET) : null) || R.fE;
    return [a, e];
  }
  szOf(R: WRPr) { return (R.sz || 20) / 2; }
  // 行の高さ (pt)。文書グリッド (行数の指定) があれば、その行送りに合わせる。
  lineHeight(szPt: number, P: WPPr, sect: WSectGrid | null | undefined, fonts: (string | null | undefined)[]) {
    const rule = P.lineRule || 'auto';
    const line = P.line;
    const nat = szPt * (/游|Yu /.test(fonts.join(' ')) ? 1.73 : (/メイリオ|Meiryo/.test(fonts.join(' ')) ? 1.55 : 1.3));
    if (line && rule === 'exact') return Math.abs(line) / TWIPS_PER_PT;
    if (line && rule === 'atLeast') return Math.max(line / TWIPS_PER_PT, gridLh(1));
    const m = (line || 240) / 240;
    return gridLh(m);
    function gridLh(mult: number) {
      const g = sect && sect.grid;
      if (g?.pitch && P.snap !== false && (g.type === 'lines' || g.type === 'linesAndChars' || g.type === 'snapToChars')) {
        const need = Math.max(1, Math.ceil(szPt * 1.25 / g.pitch - 0.01));
        return g.pitch * need * mult;
      }
      return nat * mult;
    }
  }
  // 文字の CSS
  runCss(R: WRPr, P: WPPr | null, ctx: { sect?: WSectGrid | null }) {
    const d: string[] = [];
    const fonts = this.fontsOf(R);
    const sz = this.szOf(R);
    const serif = !fonts[1] || /明朝|Mincho/.test(fonts[1] || '');
    d.push('font-family:' + fontStack([fonts[0], fonts[1]], serif && !fonts[0]));
    let fs = sz;
    if (R.va) fs = sz * 0.65;
    d.push('font-size:' + fs + 'pt');
    if (R.b) d.push('font-weight:bold');
    if (R.i) d.push('font-style:italic');
    const deco: string[] = [];
    if (R.u) deco.push('underline');
    if (R.strike || R.dstrike) deco.push('line-through');
    if (deco.length) {
      d.push('text-decoration-line:' + deco.join(' '));
      if (R.u === 'double' || R.dstrike) d.push('text-decoration-style:double');
      else if (R.u && /dot/i.test(R.u)) d.push('text-decoration-style:dotted');
      else if (R.u && /dash/i.test(R.u)) d.push('text-decoration-style:dashed');
      else if (R.u && /wav/i.test(R.u)) d.push('text-decoration-style:wavy');
      if (R.u && /thick|heavy/i.test(R.u)) d.push('text-decoration-thickness:2px');
      if (R.uColor) d.push('text-decoration-color:' + R.uColor);
    }
    d.push('color:' + (R.color || 'inherit'));
    if (R.hl) d.push('background-color:' + R.hl);
    else if (R.shd) d.push('background-color:' + R.shd);
    if (R.va) d.push('vertical-align:' + (R.va === 'superscript' ? 'super' : 'sub'));
    else if (R.pos) d.push('vertical-align:' + (R.pos / 2) + 'pt');
    if (R.caps) d.push('text-transform:uppercase');
    if (R.smallCaps) d.push('font-variant:small-caps');
    if (R.spacing) d.push('letter-spacing:' + (R.spacing / TWIPS_PER_PT) + 'pt');
    if (R.em) d.push('text-emphasis:' + (R.em === 'comma' ? 'filled sesame' : (R.em === 'circle' ? 'open circle' : 'filled dot')) +
      ';text-emphasis-position:' + (R.em === 'underDot' ? 'under right' : 'over right'));
    if (R.bdr && !R.bdr.none) d.push('border:' + wBorderCss(R.bdr));
    if (P) d.push('line-height:' + this.lineHeight(sz, P, ctx.sect, fonts).toFixed(2) + 'pt');
    return d.join(';');
  }
}
// ---- Word 文書の描画 ------------------------------------------------------------------------------
export function fieldKind(instr: string | null | undefined) {
  const m = /^\s*([A-Za-z]+)/.exec(instr || '');
  return m ? m[1].toUpperCase() : '';
}
// VML の長さ (pt・in・cm・mm・px・em・pc。単位が無ければ px) を px にする。読めなければ null
export function vmlLen(v: string | null | undefined) {
  const m = /^\s*(-?[\d.]+)\s*(pt|in|cm|mm|px|em|pc)?/i.exec(v || '');
  if (!m) return null;
  const n = Number(m[1]);
  switch ((m[2] || 'px').toLowerCase()) {
    case 'pt': return ptToPx(n);
    case 'in': return n * 96;
    case 'cm': return n * 96 / 2.54;
    case 'mm': return n * 96 / 25.4;
    case 'pc': return ptToPx(n * 12);
    case 'em': return n * 16;
  }
  return n;
}
// VML の style 属性 (「名前:値;」の並び) を、名前 (小文字) → 値の表にする
export function vmlStyle(s: string | null | undefined) {
  const o: Record<string, string> = {};
  for (const part of String(s || '').split(';')) {
    const i = part.indexOf(':');
    if (i > 0) o[part.slice(0, i).trim().toLowerCase()] = part.slice(i + 1).trim();
  }
  return o;
}
const VML_COLORS: Record<string, string> = { black: '#000000', white: '#FFFFFF', red: '#FF0000', green: '#008000', blue: '#0000FF', yellow: '#FFFF00',
  gray: '#808080', silver: '#C0C0C0', navy: '#000080', maroon: '#800000', lime: '#00FF00', aqua: '#00FFFF', teal: '#008080',
  fuchsia: '#FF00FF', purple: '#800080', olive: '#808000', window: '#FFFFFF', windowText: '#000000' };
// VML の色 (#rgb・#rrggbb・色の名前) を #RRGGBB にする。読めなければ null
export function vmlColor(v: string | null | undefined) {
  if (!v) return null;
  const s = String(v).split(/[\s\[]/)[0].trim();
  if (/^#[0-9a-f]{3}$/i.test(s)) return ('#' + s[1] + s[1] + s[2] + s[2] + s[3] + s[3]).toUpperCase();
  if (/^#[0-9a-f]{6}$/i.test(s)) return s.toUpperCase();
  return VML_COLORS[s] || VML_COLORS[s.toLowerCase()] || null;
}
export function simpleFlow(host: HTMLElement): WFlow {
  return { cur: null, append(el) { host.appendChild(el); }, breakPage() {} };
}

