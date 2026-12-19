// =================================================================================================
// 【追加 0.684】OpenDocument の文書 (.odt・.ott・.fodt) を読む
//
// LibreOffice などが書く ODF の文書を、doc・RTF と同じ文書の模型 (word-model の DocModel) にして、描くのは
// doc の renderDoc に任せる (用紙・改ページ・表・罫線・図・脚注の描き方は doc・RTF と同じになる)。
// 同梱のライブラリは増やさない (ZIP は common/zip.ts、展開は DecompressionStream)。.fodt (1 つの XML) も同じ読み。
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
import { ODT_BLOCKS, ODT_DEPTH, ODT_ROW_REPEAT, ODT_SPAN, ODT_TABLE_CELLS, ODT_NEST_TEXT, ODT_TABLE_COLS } from '../common/limits';
import { ignored } from '../common/ignore';
import { base64ToBytes } from '../common/base64';   // 【追加 0.1821】
import { takeResult, withKernels } from '../common/kernels';   // 【追加 0.9912】
import { OfficeError, XML_BROKEN_NOTE, cleanFont, hex6, makeMedia, mediaFromBytes, ooxmlNum, parseXml } from './prelude';
import { metaProps, odfKindOfMime, odfUnsupported } from './ods';
import { odfLocalName, odfAttr, odfLenPx, odfChild, odfChildren, odfPath } from './odf-xml';   // 【変更 0.1012】0.1011 までは ods が中継して出していた
import { embeddedImage } from './odf-math';   // 【変更 0.855】グラフと数式
import type { OfficeMedia, OfficeMediaRef, OfficeUrls, OfficeZip } from './prelude';
import type { DocProps } from './cfb';
import type { DocChp, DocImg, DocItem, DocModel, DocPap, DocPara, DocSect, DocTapCell } from './word-model';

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

// ---- 本文 (【変更 0.9912】rust/kernels/src/odt.rs の odt_read に移した) -------------------------------------------
// スタイルの継承・文字と段落の書式・箇条書きと章番号・表・用紙・脚注・テキストボックスの文字は部品が読み、doc・RTF と同じ文書の模型の形の
// JSON を返す。ここは、その JSON を模型 (DocModel) にし、画像・グラフ・数式の枠 (draw:frame) を取り出すだけ (ZIP の中の画像・グラフを描くのは JS)。
// 0.9911 までの TypeScript は tests/unit/ref/odt-ts.ts。上の applyText・papOf・listLevel・odfNumber などは、プレゼンテーション (odp.ts) が
// まだ使うので残す (odp を移す段で消す)。
interface OdtSrc {
  content: string; styles: string | null; meta: string | null;   // XML の文字 (fodt は content だけ)
  flat: boolean; media: OfficeMedia | null; urls: OfficeUrls;
  z?: OfficeZip | null;   // 埋め込みのグラフ (Object N/content.xml) を読む器
  notes?: string[];       // 途中で壊れた XML の知らせ (fodt)
}
/** 部品の返す枠の手がかり: 大きさ (px)、draw:object の元の文字の範囲と名前空間の宣言、OLE か、画像ごとの [参照, base64 の文字] */
interface RawFrame { w: number; h: number; ole: boolean; obj: [number, number | null, string] | null; imgs: [string | null, string | null][] }
type RawItem = { text: string; R: number } | { br: true } | { note: number; R: number } | { img: number };
interface RawDoc {
  broken: boolean; err?: { count?: number; len?: number };
  chps: DocChp[]; paras: { P: DocPap & { line?: number | string }; items: RawItem[] }[];
  blocks: ({ p: number; cpEnd: number } | { row: number[][]; left: number; rowH: number; cells: DocTapCell[] })[];
  sects: (Omit<DocSect, 'cpEnd'> & { cpEnd: number | null })[]; notes: string[]; txbx: string[]; frames: RawFrame[];
  stats: Record<string, number>; meta: Record<string, string>;
}
const u16Of = (s: string) => { const u = new Uint16Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return new Uint8Array(u.buffer); };
/** OpenDocument の文書 (odt・fodt) を読み、Word と同じ形の文書 (DocModel) と文書の情報にする */
export async function readOdt(src: OdtSrc): Promise<OdtDoc> {
  const raw = withKernels((k, put) => {
    const part = (t: string | null) => t ? { ptr: put(u16Of(t)).ptr, len: t.length } : { ptr: 0, len: 0 };
    const c = part(src.content), s = part(src.styles), m = part(src.meta);
    const lim = put(new Uint8Array(new Float64Array([ODT_BLOCKS, ODT_SPAN, ODT_DEPTH, ODT_TABLE_COLS, ODT_ROW_REPEAT, ODT_TABLE_CELLS, ODT_NEST_TEXT]).buffer));
    const rc = k.odt_read(c.ptr, c.len, s.ptr, s.len, m.ptr, m.len, src.flat ? 1 : 0, lim.ptr);
    if (rc === -1) throw new OfficeError(src.flat ? 'fodt を読めませんでした (XML として壊れています)。' : 'content.xml を読めませんでした (XML として壊れています)。');
    if (rc === -4) throw new OfficeError('OpenDocument のフラット XML として読めませんでした。');
    if (rc === -6) throw new OfficeError(odfUnsupported(new TextDecoder().decode(takeResult(k))));
    if (rc === -2) throw new OfficeError('OpenDocument の文書として読めませんでした (本文がありません)。');
    return JSON.parse(new TextDecoder().decode(takeResult(k))) as RawDoc;
  });
  if (raw.broken && src.flat && src.notes && !src.notes.includes(XML_BROKEN_NOTE)) src.notes.push(XML_BROKEN_NOTE);
  // 0.9911 までと同じく、空白の数 (text:s の text:c) が負・番号の段が小数のときは RangeError (同じ操作をしてブラウザーのものを投げる)
  if (raw.err) {
    if (raw.err.count !== undefined) ' '.repeat(raw.err.count);
    if (raw.err.len !== undefined) [].length = raw.err.len;
    throw new RangeError('Invalid count value');
  }
  // 枠を順に取り出す (0.9911 までと同じ順に、1 つずつ)
  let images = 0;
  const imgs: (DocImg | null)[] = [];
  for (const f of raw.frames) imgs.push(await frameImg(f));
  async function frameImg(f: RawFrame): Promise<DocImg | null> {
    // 埋め込みのグラフ・数式は SVG の絵にする (代わりの画像 [ObjectReplacements の SVM] は表示できないので、こちらを先に)
    if (f.obj) {
      const el = fragment(f.obj);
      const m = el ? await embeddedImage(el, src.z || null, f.w, f.h, src.urls) : null;
      if (m) { images++; return { url: m.url, kind: m.kind, w: f.w || 480, h: f.h || 320 }; }
    }
    if (!f.imgs.length) return { url: null, kind: 'unknown', w: f.w || 160, h: f.h || 80 };
    // 1 つの枠に画像が 2 つ以上あるとき (1 つ目が SVG・2 つ目がその PNG など) は、出せる最初のもの
    let m: OfficeMediaRef | null = null;
    for (const [href, bin] of f.imgs) {
      m = await oneImage(href, bin);
      if (m && m.url) break;
    }
    images++;
    return { url: m ? m.url : null, kind: m ? m.kind : 'unknown', w: f.w, h: f.h };
  }
  async function oneImage(href: string | null, bin: string | null): Promise<OfficeMediaRef | null> {
    // パッケージの中の参照は、先頭の ./ を繰り返し外し、IRI の %xx を戻した名前でも探す (ODF 1.3 Part 2 の 3.7)
    if (href && src.media && !/^[a-z][a-z0-9+.-]*:/i.test(href)) {
      const rel = href.replace(/^(?:\.\/)+/, '');
      let m = await src.media.get(rel);
      if (!m) { let dec = rel; try { dec = decodeURIComponent(rel); } catch { dec = rel; } if (dec !== rel) m = await src.media.get(dec); }
      return m;
    }
    if (!bin) return null;
    try { return mediaFromBytes(base64ToBytes(bin), src.urls, null); } catch (e) { ignored('壊れた base64 の画像は代わりの枠にする', e); return null; }
  }
  // draw:object の要素は、元の文字のその範囲を、効いている名前空間の宣言を付けた包みの中で読む (グラフ・数式の読みを移すまでの橋)
  function fragment([a, b, decls]: [number, number | null, string]): Element | null {
    try {
      const doc = parseXml('<qd-frame' + decls + '>' + src.content.slice(a, b ?? src.content.length) + '</qd-frame>', 'odt の枠');
      return Array.from(doc.documentElement?.children ?? []).find(e => e.localName !== 'parsererror') ?? null;
    } catch (e) { ignored('odt の枠の小片を読めない', e); return null; }
  }
  const chps = raw.chps;
  const paras: DocPara[] = raw.paras.map(p => {
    if (typeof p.P.line === 'string') p.P.line = Number(p.P.line);   // NaN (割合の行間が数でないもの)
    const items: DocItem[] = [];
    for (const it of p.items) {
      if ('img' in it) items.push({ img: imgs[it.img] as DocImg });
      else if ('note' in it) items.push({ note: it.note, R: chps[it.R] });
      else if ('br' in it) items.push({ br: true });
      else items.push({ text: it.text, R: chps[it.R] });
    }
    return { P: p.P as DocPap, items };
  });
  const blocks: DocModel['blocks'] = raw.blocks.map(b => 'p' in b ? { para: paras[b.p], cpEnd: b.cpEnd }
    : { row: true, cells: b.row.map(c => c.map(i => paras[i])), tap: { left: b.left, cells: b.cells, rowH: b.rowH } });
  const sects: DocSect[] = raw.sects.map(x => ({ ...x, cpEnd: x.cpEnd ?? Infinity }));
  const stats: Record<string, number> = raw.stats;
  return { blocks, sects, notes: raw.notes, txbx: raw.txbx, data: null, mainLen: stats.chars, stats: {
    chars: stats.chars, paragraphs: stats.paragraphs, rows: stats.rows, tables: stats.tables, images, notes: stats.notes, sections: stats.sections, subDocs: stats.subDocs
  }, info: metaProps(raw.meta) };
}

// ---- 入口 ---------------------------------------------------------------------------------------
export type OdtDoc = DocModel & { stats: Record<string, number>; info: DocProps };
// odt の書庫を開いて content.xml・styles.xml・meta.xml を読み、文書と文書の情報を返す
export async function readOdtZip(z: OfficeZip, urls: OfficeUrls): Promise<OdtDoc> {
  const content = await z.text('content.xml');
  if (content === null) throw new OfficeError('OpenDocument の文書として読めませんでした (content.xml がありません)。');
  const optional = (n: string) => z.text(n).catch((e: unknown) => { ignored('odt の ' + n + ' は無くても本文を出せる', e); return null; });
  const styles = await optional('styles.xml');
  const meta = await optional('meta.xml');
  return readOdt({ content, styles, meta, flat: false, media: makeMedia(z, urls), urls, z });
}
/** 1 つの XML の OpenDocument (.fods・.fodt) の種類 (office:mimetype)。先頭の 8 KB から見る */
export function flatOdfKind(head: string): string | null {
  // 【修正 0.769】接頭辞・一重引用符・= の前後の空白によらず読む。0.766 までは office:mimetype="…" の形だけを見て、
  // 正しい fodt を表計算として読み、文書全体を開けなかった (0.720 のレビューの FODT 種類判定)
  const m = /<[A-Za-z_][\w.-]*:document[\s\S]*?\s[A-Za-z_][\w.-]*:mimetype\s*=\s*(["'])([^"']+)\1/.exec(head);
  return m ? odfKindOfMime(m[2]) : null;
}
export async function readFlatOdt(text: string, urls: OfficeUrls, notes?: string[]): Promise<OdtDoc> {   // 【変更 0.900】notes: 途中で壊れた XML の知らせを受ける (R6)
  return readOdt({ content: text, styles: null, meta: null, flat: true, media: null, urls, notes });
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
