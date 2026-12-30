// 【凍結 0.9912】0.9911 の src/office-core/odt.ts (読みは rust/kernels/src/odt.rs に移した)。wasm-kernels-9912 の突き合わせに使う。直さない
// =================================================================================================
// 【追加 0.684】OpenDocument の文書 (.odt・.ott・.fodt) を読む
//
// LibreOffice などが書く ODF の文書を、doc・RTF と同じ文書の模型 (word-model の DocModel) にして、描くのは
// doc の renderDoc に任せる (用紙・改ページ・表・罫線・図・脚注の描き方は doc・RTF と同じになる)。
// 同梱のライブラリは増やさない (ZIP は common/archive/zip.ts、展開は DecompressionStream)。.fodt (1 つの XML) も同じ読み。
// 読むもの: 段落と見出し (text:p・text:h)、文字の書式 (書体 [半角・全角]・大きさ・太字・斜体・下線・取り消し線・色・
//   蛍光ペン・上付き・下付き)、段落の書式 (揃え・字下げ・前後の間隔・行間・改ページ)、スタイルの継承
//   (既定 → 親 → 子、文字は段落 → 文字のスタイル)、箇条書きと番号 (記号・番号の形式・字下げ)、表 (列の幅・セルの
//   罫線・塗り・縦の揃え・結合 [横・縦]・行の高さ)、画像 (draw:frame の draw:image)、脚注・文末脚注、
//   用紙と余白・段数・行送り (マスターページとページのレイアウト)、文書のプロパティ (meta.xml)。
// 出さないもの: ヘッダー・フッター、注釈 (コメント)、変更履歴、目次の自動の更新 (書かれている文字は出す)、
//   図形 (draw:custom-shape など。テキストボックスの文字は末尾にまとめる)、グラフ・OLE。
// 参考にしたもの (コードは写していない): Spuds0588/OpenDocument-Engine-Suite の odt-engine (MIT)、
//   odf-kit (GitHubNewbie0/odf-kit、Apache-2.0) の読みの部分。
// 長さの単位: 模型は twip (1/20 pt)。ODF の長さは odfLenPx で px (96 dpi) にしてから 15 倍する。
// =================================================================================================
import { ODT_BLOCKS, ODT_DEPTH, ODT_ROW_REPEAT, ODT_SPAN, ODT_TABLE_CELLS, ODT_TABLE_COLS } from '../../../src/common/limits';
import { ignored } from '../../../src/common/ignore';
import { base64ToBytes } from '../../../src/common/wasm/base64';   // 【追加 0.1821】
import { OfficeError, cleanFont, hex6, makeMedia, mediaFromBytes, ooxmlNum, parseXml } from '../../../src/office-core/common/prelude';
import { odfKindOfMime, odfUnsupported, readOdfMeta } from '../../../src/office-core/odf/ods';
import { odfLocalName, odfAttr, odfDescendants, odfLenPx, odfChild, odfChildren, odfPath } from '../../../src/office-core/odf/xml';   // 【変更 0.1012】0.1011 までは ods が中継して出していた
import { embeddedImage } from '../../../src/office-core/odf/math';   // 【変更 0.855】グラフと数式
import type { OfficeMedia, OfficeMediaRef, OfficeUrls, OfficeZip } from '../../../src/office-core/common/prelude';
import type { DocProps } from '../../../src/office-core/common/cfb';
import type { DocBrc, DocChp, DocImg, DocItem, DocModel, DocPap, DocPara, DocSect, DocTapCell } from '../../../src/office-core/word/model';

const pxTw = (px: number) => Math.round(px * 15);
const lenTw = (s: string | null | undefined) => { const px = odfLenPx(s); return px === null ? null : pxTw(px); };

// ---- スタイル ------------------------------------------------------------------------------------
export interface OdtStyles {
  byFamily: Map<string, Map<string, Element>>;   // family → 名前 → style:style
  defaults: Map<string, Element>;                 // family → style:default-style
  lists: Map<string, Element>;                    // text:list-style
  layouts: Map<string, Element>;                  // style:page-layout
  masters: Map<string, Element>;                  // style:master-page
  fonts: Map<string, string>;                     // style:font-face の名前 → 書体名
  firstMaster: string | null;
}
// styles.xml・content.xml のスタイル (書体・段落・文字・表・リスト・ページの割り付け) を集めて st に入れる
export function collectOdtStyles(st: OdtStyles, root: Element | null | undefined) {
  if (!root) return;
  for (const sec of odfChildren(root)) {
    const n = odfLocalName(sec);
    if (n === 'font-face-decls') {
      for (const f of odfChildren(sec, 'font-face')) {
        const nm = odfAttr(f, 'name');
        if (nm) st.fonts.set(nm, (odfAttr(f, 'font-family') || nm).replace(/^['"]|['"]$/g, ''));
      }
    } else if (n === 'styles' || n === 'automatic-styles') {
      for (const s of odfChildren(sec)) {
        const sn = odfLocalName(s), name = odfAttr(s, 'name');
        if (sn === 'default-style') { const fam = odfAttr(s, 'family'); if (fam) st.defaults.set(fam, s); continue; }
        // 【追加 0.3383】章番号 (text:outline-style。見出しの「第1章」「1.1」など)。名前は無いこともある (ODF 1.1)
        if (sn === 'outline-style') { st.lists.set(OUTLINE_STYLE, s); continue; }
        if (!name) continue;
        if (sn === 'list-style') st.lists.set(name, s);
        else if (sn === 'page-layout') st.layouts.set(name, s);
        else if (sn === 'style') {
          const fam = odfAttr(s, 'family') || '';
          let m = st.byFamily.get(fam);
          if (!m) { m = new Map(); st.byFamily.set(fam, m); }
          m.set(name, s);
        }
      }
    } else if (n === 'master-styles') {
      for (const m of odfChildren(sec, 'master-page')) {
        const name = odfAttr(m, 'name');
        if (!name) continue;
        st.masters.set(name, m);
        if (!st.firstMaster) st.firstMaster = name;
      }
    }
  }
}
// スタイルの性質を種類ごと (段落・文字・セル・表・列・行・図形・スタイル自身) に分けて持つ
export interface OdtProps { para: Record<string, string>; text: Record<string, string>; cell: Record<string, string>; table: Record<string, string>; col: Record<string, string>; row: Record<string, string>; graphic: Record<string, string>; style: Record<string, string>; }
export function newProps(): OdtProps { return { para: {}, text: {}, cell: {}, table: {}, col: {}, row: {}, graphic: {}, style: {} }; }
/** スタイルの継承をたどって、性質を既定 → 親 → 子の順に重ねる */
function propsOf(st: OdtStyles, family: string, name: string | null, withDefault = true): OdtProps {
  const p = newProps();
  const fam = st.byFamily.get(family);
  const chain: Element[] = [];
  const seen = new Set<string>();
  let cur = name;
  while (cur && fam && !seen.has(cur) && chain.length < 16) {
    seen.add(cur);
    const s = fam.get(cur);
    if (!s) break;
    chain.unshift(s);
    cur = odfAttr(s, 'parent-style-name');
  }
  const def = withDefault ? st.defaults.get(family) : undefined;
  for (const s of def ? [def, ...chain] : chain) addProps(p, s);
  // 自分のスタイルの属性 (master-page-name・list-style-name は継承しない)
  const own = name && fam ? fam.get(name) : undefined;
  if (own) attrsOf(own, p.style);
  return p;
}
// スタイル要素の各性質 (段落・文字・セル・表・列・行・図形) を p に重ねる
export function addProps(p: OdtProps, s: Element) {
  attrsOf(odfChild(s, 'paragraph-properties'), p.para);
  attrsOf(odfChild(s, 'text-properties'), p.text);
  attrsOf(odfChild(s, 'table-cell-properties'), p.cell);
  attrsOf(odfChild(s, 'table-properties'), p.table);
  attrsOf(odfChild(s, 'table-column-properties'), p.col);
  attrsOf(odfChild(s, 'table-row-properties'), p.row);
  attrsOf(odfChild(s, 'graphic-properties'), p.graphic);
}

// ---- 文字の書式 ----------------------------------------------------------------------------------
const fontName = (st: OdtStyles, ref: string | undefined, fam: string | undefined) => {
  const n = ref ? (st.fonts.get(ref) || ref) : (fam ? fam.replace(/^['"]|['"]$/g, '') : null);
  return cleanFont(n);
};
// 長さ (cm・mm・in・pt・px) か割合 (%) を pt にする。割合は base に対する割合
const ptOf = (s: string | undefined, base: number): number | null => {
  if (!s) return null;
  const pc = /^\s*([\d.]+)%\s*$/.exec(s);
  if (pc) return base * Number(pc[1]) / 100;
  const px = odfLenPx(s);
  return px === null ? null : px * 0.75;
};
/** text-properties を DocChp に重ねる (無い性質は R のまま) */
export function applyText(st: OdtStyles, R: DocChp, t: Record<string, string>) {
  const fA = fontName(st, t['font-name'], t['font-family']);
  const fE = fontName(st, t['font-name-asian'], t['font-family-asian']);
  if (fA) R.fA = fA;
  if (fE) R.fE = fE;
  // 大きさは全角の大きさを先に見る (日本語の文書の本文の大きさ)
  const sz = ptOf(t['font-size-asian'], R.sz / 2) ?? ptOf(t['font-size'], R.sz / 2);
  if (sz !== null && sz > 0) R.sz = Math.round(sz * 2);
  const w = t['font-weight-asian'] || t['font-weight'];
  if (w) R.b = w === 'bold' || ooxmlNum(w, 400) >= 600;
  const it = t['font-style-asian'] || t['font-style'];
  if (it) R.i = it === 'italic' || it === 'oblique';
  const ul = t['text-underline-style'];
  if (ul) R.u = ul === 'none' ? 0 : (t['text-underline-type'] === 'double' ? 3 : 1);
  const lt = t['text-line-through-style'];
  if (lt) R.strike = lt !== 'none';
  // 色: 書かれた色を使う (既定のスタイルの「自動の色」(use-window-font-color) は、子のスタイルの色で上書きされる)
  if (t['color']) R.color = hex6(t['color']);
  else if (t['use-window-font-color'] === 'true') R.color = null;
  const bg = t['background-color'];
  if (bg) R.hl = bg === 'transparent' ? null : hex6(bg);
  const pos = t['text-position'];
  if (pos) R.va = /^super/.test(pos) ? 1 : (/^sub/.test(pos) ? 2 : Math.sign(parseFloat(pos) || 0) > 0 ? 1 : (Math.sign(parseFloat(pos) || 0) < 0 ? 2 : 0));
  if (t['display'] === 'none') R.vanish = true;
}
export const baseOdtRun = (): DocChp => ({ b: false, i: false, u: 0, strike: false, sz: 24, color: null, hl: null, va: 0, vanish: false, fA: null, fE: null, spec: false, pic: null, istdC: 0 });

// ---- 段落の書式 ----------------------------------------------------------------------------------
const JC: Record<string, number> = { start: 0, left: 0, center: 1, end: 2, right: 2, justify: 3 };
// 段落の性質 (揃え・字下げ・前後の空き・行の高さ・枠線) を Word と同じ形 (DocPap) にする
export function papOf(p: Record<string, string>): DocPap {
  const P: DocPap = { istd: 0 };
  if (p['text-align'] && JC[p['text-align']] !== undefined) P.jc = JC[p['text-align']];
  if (P.jc === 3 && p['text-align-last'] === 'justify') P.jc = 4;
  const indL = lenTw(p['margin-left']), indR = lenTw(p['margin-right']), indF = lenTw(p['text-indent']);
  if (indL) P.indL = indL;
  if (indR) P.indR = indR;
  if (indF) P.indF = indF;
  const spB = lenTw(p['margin-top']), spA = lenTw(p['margin-bottom']);
  if (spB) P.spB = spB;
  if (spA) P.spA = spA;
  const lh = p['line-height'];
  const pc = lh ? /^\s*([\d.]+)%\s*$/.exec(lh) : null;
  if (pc) { P.line = Math.round(240 * Number(pc[1]) / 100); P.mult = true; }
  else if (lh && lh !== 'normal') { const t = lenTw(lh); if (t) { P.line = -t; P.mult = false; } }   // 固定の行間 (負の数)
  else if (p['line-height-at-least']) { const t = lenTw(p['line-height-at-least']); if (t) { P.line = t; P.mult = false; } }
  if (p['break-before'] === 'page') P.pbb = true;
  return P;
}

// ---- 箇条書き -----------------------------------------------------------------------------------
/** 【追加 0.3383】章番号のスタイルを lists に入れるときの名前 (文書のリストのスタイルの名前と重ならないもの) */
export const OUTLINE_STYLE = '\u0000outline';
export interface ListLevel { kind: 'bullet' | 'number' | 'none'; bullet: string; fmt: string; prefix: string; suffix: string; start: number; indL: number | null; indF: number | null; display: number; }
// リストのスタイルの、その段の見出しの形 (記号・番号の書き方・前後の字・始まりの数・字下げ) を返す
export function listLevel(st: OdtStyles, styleName: string | null, level: number): ListLevel | null {
  const ls = styleName ? st.lists.get(styleName) : undefined;
  if (!ls) return null;
  let e: Element | null = null;
  for (const k of odfChildren(ls)) if (ooxmlNum(odfAttr(k, 'level'), 1) === level) { e = k; break; }
  if (!e) return null;
  const n = odfLocalName(e);
  const al = odfPath(e, 'list-level-properties', 'list-level-label-alignment');
  const lp = odfChild(e, 'list-level-properties');
  // 字下げ: 新しい書き方 (label-alignment) は margin-left・text-indent、古い書き方は space-before + min-label-width
  let indL = lenTw(odfAttr(al, 'margin-left')), indF = lenTw(odfAttr(al, 'text-indent'));
  if (indL === null && lp) {
    const sb = lenTw(odfAttr(lp, 'space-before')) || 0, mw = lenTw(odfAttr(lp, 'min-label-width')) || 0;
    if (sb || mw) { indL = sb + mw; indF = -mw; }
  }
  let bullet = odfAttr(e, 'bullet-char') || '•';
  // Symbol・Wingdings の私用領域の記号 (Word から来た文書) は、見える記号に直す
  const cp = bullet.codePointAt(0) || 0;
  if (cp >= 0xF000 && cp <= 0xF0FF) bullet = ({ 0xF0B7: '•', 0xF0A7: '▪', 0xF0D8: '➢', 0xF0FC: '✓', 0xF06F: '○', 0xF0A8: '◆', 0xF076: '❖', 0xF0E8: '➔' } as Record<number, string>)[cp] || '•';
  return {
    kind: n === 'list-level-style-bullet' ? 'bullet' : (n === 'list-level-style-number' ? 'number'
      // 【追加 0.3383】章番号の段。形式が空で前後の文字も無い段 (LibreOffice の既定の 3 段目から) は番号なし
      : n === 'outline-level-style' && (odfAttr(e, 'num-format') || odfAttr(e, 'num-prefix') || odfAttr(e, 'num-suffix')) ? 'number' : 'none'),
    bullet, fmt: odfAttr(e, 'num-format') ?? '1', prefix: odfAttr(e, 'num-prefix') || '', suffix: odfAttr(e, 'num-suffix') || '',
    start: ooxmlNum(odfAttr(e, 'start-value'), 1), indL, indF, display: Math.max(1, ooxmlNum(odfAttr(e, 'display-levels'), 1))
  };
}
const ROMAN: [number, string][] = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']];
const IROHA = 'イロハニホヘトチリヌルヲワカヨタレソツネナラムウヰノオクヤマケフコエテアサキユメミシヱヒモセス';
const AIUEO = 'アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワヲン';
// 【追加 0.3383】半角のア・イ (LibreOffice の「ｱ, ｲ, ｳ, ...」「ｲ, ﾛ, ﾊ, ...」)。ヰ・ヱは半角が無いので全角のまま。イロハは 48 番目がン
const AIUEO_H = 'ｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾛﾜｦﾝ';
const IROHA_H = 'ｲﾛﾊﾆﾎﾍﾄﾁﾘﾇﾙｦﾜｶﾖﾀﾚｿﾂﾈﾅﾗﾑｳヰﾉｵｸﾔﾏｹﾌｺｴﾃｱｻｷﾕﾒﾐｼヱﾋﾓｾｽﾝ';
const FULL = '０１２３４５６７８９';
/** 中国語の漢数字 (位取り。LibreOffice の NatNum7・NatNum5)。間の 0 は零を 1 つ。lead10: 頭の 10〜19 は「十…」 */
function zhNumber(n: number, digits: string, mult: string, man: string, lead10: boolean): string {
  if (!(n >= 1 && n < 1e8) || n !== Math.floor(n)) return String(n);
  const under = (x: number, lead: boolean) => {
    let out = '', zero = false;
    for (let i = 3; i >= 0; i--) {
      const d = Math.floor(x / 10 ** i) % 10;
      if (!d) { if (out) zero = true; continue; }
      if (zero) { out += digits[0]; zero = false; }
      out += (d === 1 && i === 1 && lead && lead10 && out === '' ? '' : digits[d]) + (i ? mult[i - 1] : '');
    }
    return out;
  };
  const hi = Math.floor(n / 10000), lo = n % 10000;
  return (hi ? under(hi, true) + man : '') + (lo ? (hi && lo < 1000 ? digits[0] : '') + under(lo, !hi) : '');
}
/** 番号を形式どおりの文字にする。
 *  【変更 0.3383】LibreOffice は日本語などの形式を「①, ②, ③, ...」「ア, イ, ウ, ...」のような書き方で保存する (OpenDocument を読む
 *  オープンソースとの突き合わせ E3)。0.3382 までは「一, 二, 三, ...」しか分からず、ほかは 1・2・3 になった。どの番号を何と出すかは
 *  LibreOffice 24.2 で 1〜12345 を出して合わせた (①は 50 まで、甲は 10・子は 12 まで、その先は算用数字。壱は 1 桁ずつの書き方) */
export function odfNumber(n: number, fmt: string): string {
  if (!fmt) return '';
  // 「X, Y, Z, ...」の書き方は 1 つ目の字で見分ける
  const m = /^(\S+?), \S+?, \S+?, \.\.\.$/.exec(fmt);
  // 番号 n を印の書き方 (fmt) の字にする小さな道具。alpha は A〜Z・AA…、roman はローマ数字、
  // cyc は字の並びを繰り返し、upto は並びを超えたら算用数字に
  const alpha = (up: boolean) => { let s = '', x = n; while (x > 0) { const r = (x - 1) % 26; s = String.fromCharCode((up ? 65 : 97) + r) + s; x = Math.floor((x - 1) / 26); } return s; };
  // 【修正 0.760】1〜3999 の外は算用数字。start-value が巨大 (9e18 以上は x -= 1000 が値を変えず無限ループ) な細工で固まった
  const roman = () => { if (!(n >= 1 && n <= 3999)) return String(n); let s = '', x = n; for (const [v, r] of ROMAN) while (x >= v) { s += r; x -= v; } return s; };
  const cyc = (t: string) => { const a = Array.from(t); return n >= 1 ? a[(n - 1) % a.length] : String(n); };
  const upto = (t: string) => { const a = Array.from(t); return n >= 1 && n <= a.length ? a[n - 1] : String(n); };
  const digitwise = (x: number, d: string) => String(x).replace(/\d/g, c => d[+c]);
  const circled = () => n >= 1 && n <= 20 ? String.fromCharCode(0x2460 + n - 1) : n >= 21 && n <= 35 ? String.fromCharCode(0x3251 + n - 21) : n >= 36 && n <= 50 ? String.fromCharCode(0x32B1 + n - 36) : String(n);
  if (m) {
    switch (m[1] === '壹' && /^壹, 貳/.test(fmt) ? '壹, 貳' : m[1]) {
      case '①': return circled();
      case '一': return zhNumber(n, '零一二三四五六七八九', '十百千', '万', true);
      case '壹': return zhNumber(n, '零壹贰叁肆伍陆柒捌玖', '拾佰仟', '万', false);
      case '壹, 貳': return zhNumber(n, '零壹貳參肆伍陸柒捌玖', '拾佰仟', '萬', false);
      case '壱': {   // 日本語の大字。1 万未満は 1 桁ずつ (10 は壱零)、1 万からは萬で区切る
        if (!(n >= 1 && n < 1e8) || n !== Math.floor(n)) return String(n);
        const D = '零壱弐参四伍六七八九', hi = Math.floor(n / 10000), lo = n % 10000;
        return (hi ? digitwise(hi, D) + '萬' : '') + (lo ? digitwise(lo, D) : '');
      }
      case 'ア': return cyc(AIUEO);
      case 'ｱ': return cyc(AIUEO_H);
      case 'イ': return cyc(IROHA + 'ン');
      case 'ｲ': return cyc(IROHA_H);
      case '甲': return upto('甲乙丙丁戊己庚辛壬癸');
      case '子': return upto('子丑寅卯辰巳午未申酉戌亥');
      case 'ㄱ': return cyc('ㄱㄴㄷㄹㅁㅂㅅㅇㅈㅊㅋㅌㅍㅎ');
      case '가': return cyc('가나다라마바사아자차카타파하');
      default: return String(n);
    }
  }
  switch (fmt) {
    case 'a': return alpha(false);
    case 'A': return alpha(true);
    case 'i': return roman();
    case 'I': return roman().toUpperCase();
    // 1 字だけの書き方は LibreOffice は読まない (算用数字にする) が、ほかのソフトの文書のために今までどおり読む
    case '①': return circled();
    case '１': return digitwise(n, FULL);
    case '一': return digitwise(n, '〇一二三四五六七八九');
    case 'ア': case 'ｱ': return AIUEO[(n - 1) % AIUEO.length] || String(n);
    case 'イ': case 'ｲ': return IROHA[(n - 1) % IROHA.length] || String(n);
    default: return String(n);
  }
}

/** URL の % の書き方を戻す (壊れた書き方ならそのまま) */
const safeDecode = (s: string) => { try { return decodeURIComponent(s); } catch (e) { ignored('壊れた % の書き方はそのまま出す', e); return s; } };

// ---- 用紙 ---------------------------------------------------------------------------------------
function sectOf(st: OdtStyles, masterName: string | null): DocSect {
  const s: DocSect = { cpEnd: Infinity, pgW: 11906, pgH: 16838, mT: 1440, mB: 1440, mL: 1440, mR: 1440, cols: 1, pitch: null };
  const mp = st.masters.get(masterName || st.firstMaster || 'Standard') || (st.firstMaster ? st.masters.get(st.firstMaster) : undefined);
  const lay = mp ? st.layouts.get(odfAttr(mp, 'page-layout-name') || '') : undefined;
  const pp = odfChild(lay, 'page-layout-properties');
  if (!pp) return s;
  const v = (k: string) => lenTw(odfAttr(pp, k));
  s.pgW = v('page-width') || s.pgW;
  s.pgH = v('page-height') || s.pgH;
  const m = v('margin');
  s.mT = v('margin-top') ?? m ?? s.mT;
  s.mB = v('margin-bottom') ?? m ?? s.mB;
  s.mL = v('margin-left') ?? m ?? s.mL;
  s.mR = v('margin-right') ?? m ?? s.mR;
  // ヘッダー・フッターは描かないが、その分だけ本文が下がる (ODF の余白はヘッダーの外側)
  const hdr = mp && odfChild(mp, 'header') ? odfPath(lay, 'header-style', 'header-footer-properties') : null;
  if (hdr) s.mT += (lenTw(odfAttr(hdr, 'min-height')) || 0) + (lenTw(odfAttr(hdr, 'margin-bottom')) || 0);
  const ftr = mp && odfChild(mp, 'footer') ? odfPath(lay, 'footer-style', 'header-footer-properties') : null;
  if (ftr) s.mB += (lenTw(odfAttr(ftr, 'min-height')) || 0) + (lenTw(odfAttr(ftr, 'margin-top')) || 0);
  const cols = ooxmlNum(odfAttr(odfChild(pp, 'columns'), 'column-count'), 1);
  if (cols > 1) s.cols = cols;
  if (/^tb/.test(odfAttr(pp, 'writing-mode') || '')) s.vertical = true;
  const grid = odfAttr(pp, 'layout-grid-mode');
  if (grid === 'line' || grid === 'both') {
    const h = odfLenPx(odfAttr(pp, 'layout-grid-base-height')), rb = odfLenPx(odfAttr(pp, 'layout-grid-ruby-height'));
    if (h) s.pitch = (h + (rb || 0)) * 0.75;
  }
  return s;
}

// ---- 本文 ---------------------------------------------------------------------------------------
interface OdtSrc { content: Document; styles: Document | null; media: OfficeMedia | null; urls: OfficeUrls; z?: OfficeZip | null; }   // 【変更 0.854】z: 埋め込みのグラフを読む器
// OpenDocument の文書 (odt・fodt) を読み、Word と同じ形の文書 (DocModel) にする。本文の段落・表・図・脚注・ヘッダーとフッター
export async function readOdt(src: OdtSrc): Promise<DocModel & { stats: Record<string, number> }> {
  const st: OdtStyles = { byFamily: new Map(), defaults: new Map(), lists: new Map(), layouts: new Map(), masters: new Map(), fonts: new Map(), firstMaster: null };
  const sroot = src.styles ? src.styles.documentElement : null, croot = src.content.documentElement;
  if (sroot && sroot !== croot) collectOdtStyles(st, sroot);
  collectOdtStyles(st, croot);
  const textEl = odfPath(croot, 'body', 'text');
  if (!textEl) throw new OfficeError('OpenDocument の文書として読めませんでした (本文がありません)。');
  const blocks: DocModel['blocks'] = [];
  const sects: DocSect[] = [];
  const notes: string[] = [];
  const txbx: string[] = [];
  let paraCount = 0, chars = 0, rows = 0, images = 0, tables = 0, subDocs = 0;   // 【変更 0.856】subDocs: マスター文書のサブ文書の節
  let cellWork = 0;   // 【追加 0.760】表のセルの中で作った段落の延べ数 (繰り返しも数える。上限は ODT_BLOCKS)
  // 段落のスタイル → 文字の書式・段落の書式 (覚えておく)
  const paraCache = new Map<string, { R: DocChp; P: DocPap; master: string | null; list: string | null }>();
  const paraStyle = (name: string | null) => {
    const key = name || '';
    const hit = paraCache.get(key);
    if (hit) return hit;
    const p = propsOf(st, 'paragraph', name || 'Standard');
    const R = baseOdtRun();
    applyText(st, R, p.text);
    const P = papOf(p.para);
    // マスターページ (このスタイルの段落から用紙が変わる) とリストのスタイル。どちらも自分のスタイルに書かれたものだけ
    const r = { R, P, master: p.style['master-page-name'] || null, list: p.style['list-style-name'] || null };
    paraCache.set(key, r);
    return r;
  };
  const textCache = new Map<string, Record<string, string>>();
  const textProps = (name: string): Record<string, string> => {
    const hit = textCache.get(name);
    if (hit) return hit;
    const p = propsOf(st, 'text', name, false).text;
    textCache.set(name, p);
    return p;
  };
  // 用紙: 最初の段落のスタイルのマスターページ (無ければ最初のマスターページ)
  let curSect = sectOf(st, null);
  let firstSeen = false;
  const media = async (fr: Element): Promise<DocImg | null> => {
    const img = odfChild(fr, 'image');
    const w = odfLenPx(odfAttr(fr, 'width')) || 0, hh = odfLenPx(odfAttr(fr, 'height')) || 0;
    // 【追加 0.854】埋め込みのグラフは SVG の絵にする (代わりの画像 [ObjectReplacements の SVM] は表示できないので、こちらを先に)
    const obj = odfChild(fr, 'object');
    if (obj) {
      const m = await embeddedImage(obj, src.z || null, w, hh, src.urls);   // 【変更 0.855】数式も
      if (m) { images++; return { url: m.url, kind: m.kind, w: w || 480, h: hh || 320 }; }
    }
    if (!img) return odfChild(fr, 'object') || odfChild(fr, 'object-ole') ? { url: null, kind: 'unknown', w: w || 160, h: hh || 80 } : null;
    // 【追加 0.3384】1 つの枠に画像が 2 つ以上あるとき (1 つ目が SVG・2 つ目がその PNG など。ODF 1.3 の 10.4.2) は、出せる最初のものを使う。
    // 0.3383 までは 1 つ目だけを見て、出せない形式 (SVM など) なら枠だけにした (OpenDocument を読むオープンソースとの突き合わせ E8)
    let m: OfficeMediaRef | null = null;
    for (const im of odfChildren(fr, 'image')) {
      m = await oneImage(im);
      if (m && m.url) break;
    }
    images++;
    return { url: m ? m.url : null, kind: m ? m.kind : 'unknown', w, h: hh };
  };
  const oneImage = async (img: Element): Promise<OfficeMediaRef | null> => {
    let m: OfficeMediaRef | null = null;
    const href = odfAttr(img, 'href');
    // 【変更 0.784】パッケージの中の参照は、先頭の ./ を繰り返し外し、IRI の %xx を戻した名前でも探す (ODF 1.3 Part 2 の 3.7)。
    // 0.762 までは ./ を 1 度だけ外した文字のまま探し、%20 などで書かれた画像を「不明な形式」にした (0.740 のレビューの ODT の画像の IRI)
    if (href && src.media && !/^[a-z][a-z0-9+.-]*:/i.test(href)) {
      const rel = href.replace(/^(?:\.\/)+/, '');
      m = await src.media.get(rel);
      if (!m) { let dec = rel; try { dec = decodeURIComponent(rel); } catch { dec = rel; } if (dec !== rel) m = await src.media.get(dec); }
    }
    else {
      const bin = odfChild(img, 'binary-data');
      if (bin?.textContent) {
        try {
          m = mediaFromBytes(base64ToBytes(bin.textContent), src.urls, null);   // 【変更 0.1821】common/base64 (F1)
        } catch (e) { ignored('壊れた base64 の画像は代わりの枠にする', e); m = null; }
      }
    }
    return m;
  };
  // 脚注の中・テキストボックスの中の文字 (平たい文字にする)
  const flatText = (el: Element, depth = 0): string => {
    if (depth > ODT_DEPTH) return '';
    let s = '';
    for (let n = el.firstChild; n; n = n.nextSibling) {
      if (n.nodeType === 3) { s += (n.nodeValue || '').replace(/[ \t\r\n]+/g, ' '); continue; }
      if (n.nodeType !== 1) continue;
      const e = n as Element, k = odfLocalName(e);
      if (k === 's') s += ' '.repeat(Math.min(1000, ooxmlNum(odfAttr(e, 'c'), 1)));
      else if (k === 'tab') s += '\t';
      else if (k === 'line-break') s += '\n';
      else if (k === 'p' || k === 'h') s += (s && !s.endsWith('\n') ? '\n' : '') + flatText(e, depth + 1);
      else if (k === 'note-citation' || k === 'annotation' || k === 'tracked-changes' || k === 'ruby-text') continue;
      else s += flatText(e, depth + 1);
    }
    return s;
  };
  /** 段落 1 つ (text:p・text:h) を DocPara にする。label は箇条書きの記号・番号 */
  const paragraph = async (el: Element, label: string | null, lv: ListLevel | null): Promise<DocPara> => {
    const ps = paraStyle(odfAttr(el, 'style-name'));
    const P: DocPap = { ...ps.P };
    if (lv) {
      // 箇条書きの字下げ (段落のスタイルに字下げが書いてあっても、リストの字下げが優先される)
      if (lv.indL !== null) P.indL = lv.indL;
      if (lv.indF !== null) P.indF = lv.indF;
    }
    const items: DocItem[] = [];
    let lastR: DocChp | null = null;
    const push = (s: string, R: DocChp) => {
      if (!s || R.vanish) return;
      chars += s.length;
      const last = items[items.length - 1];
      if (lastR === R && last && last.text !== undefined) last.text += s;
      else { items.push({ text: s, R }); lastR = R; }
    };
    if (label) push(label + ' ', ps.R);
    // 段落の中身 (文字・空白・タブ・改行・書式・リンク・注など) を順に読む
    const walk = async (e: Element, R: DocChp, depth: number) => {
      if (depth > ODT_DEPTH) return;
      for (let n = e.firstChild; n; n = n.nextSibling) {
        if (n.nodeType === 3) { push((n.nodeValue || '').replace(/[ \t\r\n]+/g, ' '), R); continue; }
        if (n.nodeType !== 1) continue;
        const c = n as Element, k = odfLocalName(c);
        switch (k) {
          case 's': push(' '.repeat(Math.min(1000, ooxmlNum(odfAttr(c, 'c'), 1))), R); break;
          case 'tab': push('\t', R); break;
          case 'line-break': items.push({ br: true }); lastR = null; break;
          case 'span': {
            const sn = odfAttr(c, 'style-name');
            let R2 = R;
            if (sn) { R2 = { ...R }; applyText(st, R2, textProps(sn)); }
            await walk(c, R2, depth + 1);
            break;
          }
          case 'a': case 'meta': case 'ruby': case 'ruby-base': case 'span-text': await walk(c, R, depth + 1); break;
          case 'ruby-text': break;   // ふりがなは本文に入れない
          case 'note': {
            const body = odfChild(c, 'note-body');
            notes.push(body ? flatText(body).trim() : '');
            items.push({ note: notes.length, R }); lastR = null;
            break;
          }
          case 'frame': {
            const img = await media(c);
            if (img) { items.push({ img }); lastR = null; }
            const tb = odfChild(c, 'text-box');
            if (tb) {
              // 【追加 0.953】テキストボックスの中の絵 (図の説明を付けた絵は、枠 → テキストボックス → 段落 → 絵の枠の形で入る) も出す。
              // 0.952 までは中の文字だけを拾い、絵が消えた (0.952 のレビュー F-2)
              for (const inner of odfDescendants(tb, 'frame')) {
                const im2 = await media(inner);
                if (im2) { items.push({ img: im2 }); lastR = null; }
              }
              const t = flatText(tb).trim(); if (t) txbx.push(t);
            }
            break;
          }
          case 'a-frame': break;
          case 'annotation': case 'annotation-end': case 'bookmark': case 'bookmark-start': case 'bookmark-end':
          case 'reference-mark': case 'reference-mark-start': case 'reference-mark-end': case 'soft-page-break':
          case 'change': case 'change-start': case 'change-end': case 'toc-mark': case 'alphabetical-index-mark':
          case 'custom-shape': case 'rect': case 'ellipse': case 'line': case 'g': case 'polygon': case 'polyline': case 'path': case 'connector': {
            // 図形の文字はテキストボックスと同じく末尾に
            if (/^(custom-shape|rect|ellipse|g|polygon|path)$/.test(k)) { const t = flatText(c).trim(); if (t) txbx.push(t); }
            break;
          }
          default: await walk(c, R, depth + 1);   // フィールド (ページ番号・日付など) は書かれた文字を出す
        }
      }
    };
    await walk(el, ps.R, 0);
    return { P, items };
  };
  // リストの番号 (リストのスタイルと深さごと)
  const counters = new Map<string, number[]>();
  const listIds = new Map<string, number[]>();   // 【追加 0.784】xml:id → そのリストを終えたときの番号
  // 番号を 1 つ進めて、表に出す文字 (前後の文字と上の段の番号を付けたもの) を返す
  const numberLabel = (key: string, level: number, lv: ListLevel) => {
    const c = countOnly(key, level, lv.start);
    const parts: string[] = [];
    for (let d = Math.max(1, level - lv.display + 1); d <= level; d++) {
      const l2 = d === level ? lv : listLevel(st, key, d);
      parts.push(odfNumber(c[d - 1] ?? 1, l2 ? l2.fmt : '1'));   // 【変更 0.825】0 番も 0 と出す
    }
    return lv.prefix + parts.join('.') + lv.suffix;
  };
  // 番号を 1 つ進める (番号を出さない段も、深い段を 1 からにするために数える)
  const countOnly = (key: string, level: number, start = 1) => {
    const c = counters.get(key) || [];
    // 【修正 0.825】0 も数として扱う (start-value="1" で 0 にした「やり直し」が、|| で lv.start - 1 に置き換わっていた)
    c[level - 1] = (c[level - 1] ?? (start - 1)) + 1;
    c.length = level;   // 深いものは次に 1 から
    counters.set(key, c);
    return c;
  };
  const pushPara = (para: DocPara) => {
    if (blocks.length > ODT_BLOCKS) return;
    blocks.push({ para, cpEnd: paraCount });
    paraCount++;
  };
  // マスターページが変わる段落で、セクションを分ける
  const masterAt = (el: Element) => {
    const ps = paraStyle(odfAttr(el, 'style-name'));
    if (!ps.master) return;
    if (!firstSeen) { curSect = sectOf(st, ps.master); return; }
    curSect.cpEnd = paraCount;
    sects.push(curSect);
    curSect = sectOf(st, ps.master);
  };
  // 本文の段落・見出し・箇条書き・表・節などの塊を 1 つ読む (list は箇条書きの中のときのスタイルと段)
  const block = async (el: Element, depth: number, list: { style: string | null; level: number; cont?: boolean } | null): Promise<void> => {
    if (depth > ODT_DEPTH || blocks.length > ODT_BLOCKS) return;
    const k = odfLocalName(el);
    if (k === 'p' || k === 'h') {
      masterAt(el);
      firstSeen = true;
      let label: string | null = null, lv: ListLevel | null = null;
      if (list) {
        const ownList = paraStyle(odfAttr(el, 'style-name')).list;
        lv = listLevel(st, list.style || ownList, list.level);
        // 【追加 0.953】項目の 2 つ目からの段落は、記号も番号も付けず、リストの左の字下げだけにする (番号も進めない)。0.952 までは
        // リストの字下げごと外れ、項目の外 (左端) に出た (0.952 のレビュー F-7)
        if (list.cont) lv = lv ? { ...lv, indF: lv.indF !== null ? 0 : null } : null;
        else if (lv && lv.kind === 'bullet') label = lv.bullet;
        else if (lv && lv.kind === 'number') label = numberLabel(list.style || ownList || '', list.level, lv);
      } else if (k === 'h' && odfAttr(el, 'is-list-header') !== 'true' && !paraStyle(odfAttr(el, 'style-name')).list) {
        // 【追加 0.3383】見出しの章番号 (text:outline-style)。0.3382 までは読まず、「第1章」「1.1」などが出なかった
        // (OpenDocument を読むオープンソースとの突き合わせ E2。LibreOffice・@silurus/ooxml-opendocument は出す)
        const level = Math.max(1, Math.min(10, ooxmlNum(odfAttr(el, 'outline-level'), 1)));
        const olv = listLevel(st, OUTLINE_STYLE, level);
        if (olv && olv.kind === 'number') {
          if (odfAttr(el, 'restart-numbering') === 'true') {
            const c = counters.get(OUTLINE_STYLE) || [];
            c[level - 1] = ooxmlNum(odfAttr(el, 'start-value'), olv.start) - 1;
            counters.set(OUTLINE_STYLE, c);
          }
          label = numberLabel(OUTLINE_STYLE, level, olv);
          lv = { ...olv, indL: null, indF: null };   // 字下げは見出しのスタイルのまま
        } else if (olv) countOnly(OUTLINE_STYLE, level);
      }
      pushPara(await paragraph(el, label, lv));
      return;
    }
    // 【追加 0.784】番号付きの段落 (text:numbered-paragraph。番号のリストの別の書き方)。0.762 までは読まず、段落の本文ごと落とした
    // (0.723 のレビューの ODT の番号付きの段落。ODF 1.3 の 5.3.6)
    if (k === 'numbered-paragraph') {
      const style = odfAttr(el, 'style-name');
      const level = Math.max(1, Math.min(10, ooxmlNum(odfAttr(el, 'level'), 1)));
      const sv = odfAttr(el, 'start-value');
      if (sv && style) { const c = counters.get(style) || []; c[level - 1] = ooxmlNum(sv, 1) - 1; counters.set(style, c); }
      for (const c of odfChildren(el)) await block(c, depth + 1, { style, level });
      return;
    }
    if (k === 'list') {
      const style = odfAttr(el, 'style-name') || (list ? list.style : null);
      const level = list ? list.level + 1 : 1;
      // 【変更 0.784】text:continue-list は、その xml:id のリストの番号から続ける (ODF 1.3 の 19.785)。0.762 までは同じ書式の直前のリストから
      // 続けたので、別のリストの番号を引き継いだ (0.720 のレビューの ODT の番号の継続元)
      const cont = odfAttr(el, 'continue-list');
      if (!list && cont && style && listIds.has(cont)) counters.set(style, (listIds.get(cont) as number[]).slice());
      if (!list && odfAttr(el, 'continue-numbering') !== 'true' && !cont && style) counters.delete(style);
      for (const item of odfChildren(el)) {
        const ik = odfLocalName(item);
        if (ik !== 'list-item' && ik !== 'list-header') continue;
        const sv = odfAttr(item, 'start-value');
        if (sv && style) { const c = counters.get(style) || []; c[level - 1] = ooxmlNum(sv, 1) - 1; counters.set(style, c); }
        let first = true;
        for (const c of odfChildren(item)) {
          // 2 つ目からの段落 (と list-header) は記号を付けずに字下げだけ
          if (odfLocalName(c) === 'list') await block(c, depth + 1, { style, level });
          else if (first && ik === 'list-item') { await block(c, depth + 1, { style, level }); first = false; }
          else await block(c, depth + 1, odfLocalName(c) === 'p' || odfLocalName(c) === 'h' ? { style, level, cont: true } : null);
        }
      }
      const xid = odfAttr(el, 'id');   // xml:id
      if (!list && xid && style) listIds.set(xid, (counters.get(style) || []).slice());
      return;
    }
    if (k === 'table') { await table(el, depth); return; }
    if (k === 'section' || k === 'index-body' || k === 'table-of-content' || k === 'illustration-index' || k === 'table-index' ||
      k === 'object-index' || k === 'user-index' || k === 'alphabetical-index' || k === 'bibliography' || k === 'change-start' || k === 'deletion') {
      if (k === 'deletion') return;
      // 【追加 0.856】マスター文書 (odm) のサブ文書へのリンク (text:section-source)。LibreOffice はふつう中身の控えも書くので、
      // 控えがあればそれを出し、控えの無い (リンクだけの) 節は、どのファイルを読み込む節かを 1 行で出す
      const srcEl = k === 'section' ? odfChild(el, 'section-source') : null;
      const content = odfChildren(el).filter(c => odfLocalName(c) !== 'index-title-template' && !/-source$/.test(odfLocalName(c)));
      // LibreOffice はリンクを更新しないで保存すると、控えの代わりに空の見出し (text:h) だけを書く。文字・表・枠の無い節もリンクだけとみなす
      const hasBody = content.some(c => (c.textContent || '').trim() !== '' || odfLocalName(c) === 'table' || odfDescendants(c, 'frame').length > 0);
      if (srcEl && !hasBody) {
        const href = (odfAttr(srcEl, 'href') || '').replace(/^\.\.\//, '');
        const R = baseOdtRun();
        R.color = '#666666';
        pushPara({ P: { istd: 0 }, items: [{ text: '[サブ文書: ' + (safeDecode(href) || odfAttr(el, 'name') || '名前なし') + ' (中身はこのファイルに無いため表示できません)]', R }] });
        subDocs++;
        return;
      }
      if (srcEl) subDocs++;
      for (const c of content) await block(c, depth + 1, null);
      return;
    }
    if (k === 'index-title') { for (const c of odfChildren(el)) await block(c, depth + 1, null); return; }
    if (k === 'frame') {   // 段落の外の枠 (ページに付いた画像)
      const img = await media(el);
      if (img) pushPara({ P: { istd: 0 }, items: [{ img }] });
      return;
    }
  };
  // 表
  const table = async (el: Element, depth: number) => {
    tables++;
    const tp = propsOf(st, 'table', odfAttr(el, 'style-name'));
    const left = lenTw(tp.table['margin-left']) || 0;
    // 列の幅 (twip)
    const widths: number[] = [];
    const readCols = (p: Element) => {
      for (const c of odfChildren(p)) {
        const k = odfLocalName(c);
        if (k === 'table-columns' || k === 'table-header-columns' || k === 'table-column-group') { readCols(c); continue; }
        if (k !== 'table-column') continue;
        const rep = Math.max(1, Math.min(ODT_TABLE_COLS, ooxmlNum(odfAttr(c, 'number-columns-repeated'), 1)));
        const cp = propsOf(st, 'table-column', odfAttr(c, 'style-name'));
        const w = lenTw(cp.col['column-width']) || 0;
        for (let i = 0; i < rep && widths.length < ODT_TABLE_COLS; i++) widths.push(w);
      }
    };
    readCols(el);
    // 行を集める (見出しの行・行のグループも)
    const rowEls: Element[] = [];
    const readRows = (p: Element) => {
      for (const c of odfChildren(p)) {
        const k = odfLocalName(c);
        if (k === 'table-rows' || k === 'table-header-rows' || k === 'table-row-group') readRows(c);
        else if (k === 'table-row') { const rep = Math.max(1, Math.min(ODT_ROW_REPEAT, ooxmlNum(odfAttr(c, 'number-rows-repeated'), 1))); for (let i = 0; i < rep; i++) rowEls.push(c); }
      }
    };
    readRows(el);
    const nCols = Math.max(widths.length, 1);
    if (!widths.length || widths.every(w => !w)) {
      const total = lenTw(tp.table['width']) || 9000;
      for (let i = 0; i < nCols; i++) widths[i] = Math.round(total / nCols);
    }
    // 縦の結合で覆われるところ: 列 → 残りの行数と、結合の左端の列か (左端でなければ横の結合の続きでもある)
    const vCover = new Map<number, { left: number; head: boolean }>();
    let cellCount = 0;   // 【追加 0.824】1 つの表のセルの数 (ODT_TABLE_CELLS まで)
    for (const row of rowEls) {
      if (blocks.length > ODT_BLOCKS || cellWork > ODT_BLOCKS || cellCount > ODT_TABLE_CELLS) return;   // 【変更 0.760】セルの中の段落の延べ数も見る。【変更 0.824】1 つの表のセルの数も
      const rp = propsOf(st, 'table-row', odfAttr(row, 'style-name'));
      const rowH = lenTw(rp.row['row-height']) || lenTw(rp.row['min-row-height']) || 0;
      const cells: DocTapCell[] = [];
      const paras: DocPara[][] = [];
      const nextV: [number, { left: number; head: boolean }][] = [];
      let col = 0;
      for (const ce of odfChildren(row)) {
        const k = odfLocalName(ce);
        if (k !== 'table-cell' && k !== 'covered-table-cell') continue;
        const rep = Math.max(1, Math.min(ODT_TABLE_COLS, ooxmlNum(odfAttr(ce, 'number-columns-repeated'), 1)));
        // 【追加 0.760】繰り返しのセルの中身は 1 回だけ作って使い回す。0.755 までは繰り返しのたびに作り直し、段落は blocks に入れてすぐ取り除くので
        // blocks.length の上限をすり抜け、「行 ×100・セル ×1024」の繰り返しで数 KB の文書が数百万〜数千万段落を作った
        let repCps: DocPara[] | null = null;
        for (let r = 0; r < rep && col < ODT_TABLE_COLS && cellWork <= ODT_BLOCKS; r++) {
          const w = widths[col] || widths[widths.length - 1] || 1440;
          if (k === 'covered-table-cell') {
            const vc = vCover.get(col);
            const vm = !!vc && vc.left > 0;
            if (vc && vm) vc.left--;
            // 縦に覆われたセルは縦の結合の続き。結合の左端でない列と、横だけに覆われたセルは横の結合の続き (merged)
            const prev = cells[cells.length - 1];
            const horiz = vm ? !vc?.head : !!(prev && (prev.first || prev.merged));
            cells.push({ w, merged: horiz, first: false, vmerge: vm && !!vc?.head, vrestart: false, valign: 0, vertical: false, brc: null });
            paras.push([]);
            col++;
            continue;
          }
          const cp = propsOf(st, 'table-cell', odfAttr(ce, 'style-name'));
          // 【変更 0.784】結合の数は ODT_SPAN (1,024) までにする。0.762 までは上限が無く、縦の結合の予約を巨大な数だけ積んで固まった
          // (0.721 のレビューの N1。ODS の読み取りは結合の数を切っていた)。【変更 0.824】横の結合は、表の残りの列の数でも切る
          const cs = Math.max(1, Math.min(ODT_SPAN, ODT_TABLE_COLS - col, ooxmlNum(odfAttr(ce, 'number-columns-spanned'), 1)));
          const rs = Math.max(1, Math.min(ODT_SPAN, ooxmlNum(odfAttr(ce, 'number-rows-spanned'), 1)));
          if (rs > 1) for (let j = 0; j < cs; j++) nextV.push([col + j, { left: rs - 1, head: j === 0 }]);   // 次の行から
          const all4 = cp.cell['border'];
          const side = (s: string) => docBorder(cp.cell['border-' + s] ?? all4);
          const bg = cp.cell['background-color'];
          const va = cp.cell['vertical-align'];
          const cell: DocTapCell = {
            w, merged: false, first: cs > 1, vmerge: rs > 1, vrestart: rs > 1,
            valign: va === 'middle' ? 1 : (va === 'bottom' ? 2 : 0),
            // 【変更 0.1119】ODF 1.4 の下から上へ読む縦書き (bt-lr) も縦にする
            vertical: /^(tb|bt)/.test(cp.para['writing-mode'] || cp.cell['writing-mode'] || ''),
            btlr: (cp.para['writing-mode'] || cp.cell['writing-mode']) === 'bt-lr',
            brc: { t: side('top'), l: side('left'), b: side('bottom'), r: side('right') }
          };
          if (bg && bg !== 'transparent') { const c = hex6(bg); if (c) cell.shd = c; }
          cells.push(cell);
          // セルの中身 (段落・リスト。入れ子の表は段落に並べ直す)
          const cps: DocPara[] = [];
          const save = blocks.length;
          if (repCps) {
            for (const p of repCps) cps.push(p);
            cellWork += cps.length + 1;
            paras.push(cps);
            col++;
            continue;
          }
          for (const c of odfChildren(ce)) {
            if (odfLocalName(c) === 'table') {
              await table(c, depth + 1);
              // 入れ子の表は、行ごとにセルの文字をタブでつないだ段落にする
              const inner = blocks.splice(save);
              for (const b of inner) {
                if (b.para) cps.push(b.para);
                else if (b.cells) cps.push({ P: { istd: 0 }, items: [{ text: b.cells.map(cc => cc.map(p => p.items.map(it => it.text || '').join('')).join(' ')).join('\t'), R: baseOdtRun() }] });
              }
              continue;
            }
            const before = blocks.length;
            await block(c, depth + 1, null);
            for (const b of blocks.splice(before)) if (b.para) { cps.push(b.para); paraCount--; }
          }
          paras.push(cps);
          if (rep > 1) repCps = cps;
          cellWork += cps.length + 1;
          col++;
        }
      }
      for (const [c, v] of nextV) vCover.set(c, v);
      cellCount += cells.length;
      blocks.push({ row: true, cells: paras, tap: { left, cells, rowH } });
      rows++;
    }
  };
  for (const c of odfChildren(textEl)) {
    const k = odfLocalName(c);
    if (k === 'sequence-decls' || k === 'variable-decls' || k === 'user-field-decls' || k === 'tracked-changes' || k === 'forms') continue;
    await block(c, 0, null);
  }
  curSect.cpEnd = Infinity;
  sects.push(curSect);
  return { blocks, sects, notes, txbx, data: null, mainLen: chars, stats: { chars, paragraphs: paraCount, rows, tables, images, notes: notes.length, sections: sects.length, subDocs } };
}
/** セルの罫線 ("0.5pt solid #000000") → DocBrc (w は 1/8 pt) */
export function docBorder(s: string | undefined): DocBrc {
  if (!s || /^\s*(none|hidden)\s*$/i.test(s)) return { w: 0, type: 0, ico: 0 };
  let w = 0.5, type = 1, color: string | null = '#000000';
  for (const x of s.trim().split(/\s+/)) {
    if (/^#/.test(x)) { color = hex6(x) || color; continue; }
    if (x === 'double') { type = 3; continue; }
    const px = odfLenPx(x);
    if (px !== null && /\d/.test(x)) w = px * 0.75;
  }
  if (w <= 0) return { w: 0, type: 0, ico: 0 };
  return { w: Math.max(1, Math.round(w * 8)), type, ico: 0, color };
}

// ---- 入口 ---------------------------------------------------------------------------------------
export type OdtDoc = DocModel & { stats: Record<string, number>; info: DocProps };
// odt の書庫を開いて content.xml・styles.xml・meta.xml を読み、文書と文書の情報を返す
export async function readOdtZip(z: OfficeZip, urls: OfficeUrls): Promise<OdtDoc> {
  const content = await z.xml('content.xml');
  if (!content) throw new OfficeError('OpenDocument の文書として読めませんでした (content.xml がありません)。');
  const optional = (n: string) => z.xml(n).catch((e: unknown) => { ignored('odt の ' + n + ' は無くても本文を出せる', e); return null; });
  const styles = await optional('styles.xml');
  const meta = await optional('meta.xml');
  const m = await readOdt({ content, styles, media: makeMedia(z, urls), urls, z });
  return Object.assign(m, { info: readOdfMeta(meta) });
}
/** 1 つの XML の OpenDocument (.fods・.fodt) の種類 (office:mimetype)。先頭の 8 KB から見る */
export function flatOdfKind(head: string): string | null {
  // 【修正 0.769】接頭辞・一重引用符・= の前後の空白によらず読む。0.766 までは office:mimetype="…" の形だけを見て、
  // 正しい fodt を表計算として読み、文書全体を開けなかった (0.720 のレビューの FODT 種類判定)
  const m = /<[A-Za-z_][\w.-]*:document[\s\S]*?\s[A-Za-z_][\w.-]*:mimetype\s*=\s*(["'])([^"']+)\1/.exec(head);
  return m ? odfKindOfMime(m[2]) : null;
}
export async function readFlatOdt(text: string, urls: OfficeUrls, notes?: string[]): Promise<OdtDoc> {   // 【変更 0.900】notes: 途中で壊れた XML の知らせを受ける (R6)
  const doc = parseXml(text, 'fodt', notes);
  const root = doc.documentElement;
  if (odfLocalName(root) !== 'document') throw new OfficeError('OpenDocument のフラット XML として読めませんでした。');
  const kind = odfKindOfMime(odfAttr(root, 'mimetype'));
  if (kind && kind !== 'odt' && kind !== 'odm') throw new OfficeError(odfUnsupported(kind));   // 【変更 0.856】マスター文書も
  const m = await readOdt({ content: doc, styles: doc, media: null, urls });
  return Object.assign(m, { info: readOdfMeta(doc) });
}

// 【変更 0.9911】ods.ts から移した (ODS の書式の重ね合わせは rust/kernels/src/ods.rs に移り、使うのは odt だけになった)
// 要素の属性を、名前空間を外した名前 → 値で into に重ねる
function attrsOf(el: Element | null, into: Record<string, string>) {
  if (!el || !el.attributes) return;
  for (let i = 0; i < el.attributes.length; i++) {
    let n = el.attributes[i].localName || el.attributes[i].name;
    const k = n.indexOf(':');
    if (k >= 0) n = n.slice(k + 1);
    // 4 辺まとめての罫線 (fo:border) は、親の書式の辺ごとの罫線を上書きする
    if (n === 'border') for (const side of ['border-left', 'border-right', 'border-top', 'border-bottom']) delete into[side];
    into[n] = el.attributes[i].value;
  }
}
