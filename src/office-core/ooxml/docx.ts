import { OfficeError, elTree, parseXml, ooxmlAll, ooxmlAttr, fontStack, ooxmlChild, ooxmlChildren, makeMedia, ooxmlNum, onOff, parseTheme, readRels, relOfType } from '../common/prelude';
import { RE_EMPTY_FIELDS, fillEmptyFields } from './docx-fields';
import type { OfficeMedia, OfficeRel, OfficeTheme, OfficeUrls, OfficeZip } from '../common/prelude';
import { TWIPS_PER_PT } from '../common/units';
import { takeResult, utf16Bytes, withKernels, u16String } from '../../common/wasm/kernels';
/* 【追加 0.857】番号の階層 (w:ilvl) は 0〜8 の整数にする (今は部品の docx.rs で丸める)。0.802 までは範囲を見なかったので、w:ilvl="-1000000000000" の docx を内蔵の表示で開くと、
 * nextNumber の「これより深い階層を戻す」輪が 10^12 回まわり、画面が止まったままになった (0.802 のレビューの D2) */
// 【変更 0.10781】書式の要素 (w:pPr・w:rPr・罫線・w:shd) の読みは rust/kernels/src/office/ooxml/docx.rs の docx_prop。ここは部品が返す「重ね方の並び」を
//   受け継いだ書式に順に当てるだけ (同じ要素は 1 度だけ部品に渡す)。0.10672 までの readPPr・readRPr・readBorder・shdFill は tests/unit/ref/docx-props-ts.ts
type PropOp = [string, unknown];
/* 部品が読んだ書式の重ね方の並び */
export type PropOps = PropOp[];
type PropKind = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15;   // 部品に頼む読みの種類の番号 (propOf に渡す)
const propCache: WeakMap<Element, unknown>[] = Array.from({ length: 16 }, () => new WeakMap());
/* 【追加 0.10881】部品が JSON に文字で書いた NaN・無限大を数に戻す (XML の文字に U+0000 は無いので取り違えない) */
const numReviver = (_k: string, v: unknown) => v === '\u0000NaN' ? NaN : v === '\u0000Infinity' ? Infinity : v === '\u0000-Infinity' ? -Infinity : v;
function propOf(el: Element, kind: PropKind): unknown {   // 要素 el の kind 番目の読み (Rust の部品が返す JSON) を要素ごとに覚えて返す
  const cache = propCache[kind];
  if (cache.has(el)) return cache.get(el);
  const text = elTree(el).join('');
  const v = withKernels((k, put) => {
    const t = put(utf16Bytes(text));
    k.docx_prop(t.ptr, text.length, kind);
    return JSON.parse(new TextDecoder().decode(takeResult(k)), numReviver);
  });
  cache.set(el, v);
  return v;
}
/* 部品 1 つの書式の要素を、部品にまとめて読ませておく (text は doc を読んだ元の文字)。要素の順は DOM の順 (ブラウザーが足す parsererror は飛ばす)。
 *  部品と数が合わなければ何もしない (そのときは要素ごとに読む) */
export function docxPropsOf(doc: Document, text: string) {
  const r = withKernels((k, put) => {
    const t = put(utf16Bytes(text));
    k.docx_props(t.ptr, text.length);
    return JSON.parse(new TextDecoder().decode(takeResult(k)), numReviver) as { n: number; e: [number, PropKind, unknown][] };
  });
  const els: Element[] = [];
  const skip = (e: Element) => e.localName === 'parsererror' && e.namespaceURI === 'http://www.w3.org/1999/xhtml';
  let e: Element | null = doc.documentElement;
  while (e) {
    if (!skip(e)) els.push(e);
    let nx: Element | null = skip(e) ? null : e.firstElementChild;
    for (let x: Element | null = e; !nx && x; x = x.parentElement) nx = x.nextElementSibling;
    e = nx;
  }
  if (els.length !== r.n) return;
  // 【変更 0.11161】kind 14・15 (入れ物の中の段落と表の並び) は部品の何番目かの並びで来るので、要素にして控える
  for (const [i, kind, v] of r.e) propCache[kind].set(els[i], kind >= 14 ? (v as number[]).map(o => els[o]) : v);
}
// ---- 【追加 0.10784】表・行・セル・セクションの設定の要素 (読みは rust/kernels/src/office/ooxml/docx.rs の tblpr_json・tcpr_json・trpr_json・sect_json。
//      0.10783 までの page-flow.ts の読みは tests/unit/ref/docx-table-ts.ts) ----
/* 表の見た目の選び (w:tblLook) */
export interface TblLook { firstRow: boolean; lastRow: boolean; firstCol: boolean; lastCol: boolean; noH: boolean; noV: boolean; }
/* 表の設定 (w:tblPr) を読んだもの。? の付くものは要素があったときだけ */
export interface TblProps {
  sid: string | null; bdr: [string, WBorder][]; mar: [string, number][]; jc?: string | null; ind?: number;
  w?: { w: number; type: string | null; pct?: number }; rowBand?: number; colBand?: number; layout?: string | null; look: TblLook;
}
/* セルの設定 (w:tcPr) を読んだもの */
export interface TcProps { bdr: [string, WBorder][]; shd?: string | null; va?: string | null; dir?: string | null; mar: [string, number][]; span: number; vm: 'restart' | 'cont' | null; }
/* 行の設定 (w:trPr) を読んだもの (h は [高さ, 高さちょうど]) */
export interface TrProps { del: boolean; before: number; after: number; h: [number, boolean] | null; }
/* 表を描くときに表の設定を重ねる先 */
export interface TblState { borders: Record<string, WBorder | null>; mar: Record<string, number>; jc: string | null; ind: number; w: { w: number; type: string | null; pct?: number } | null; layout: string | null; rowBand: number; colBand: number; }
/* セルを描くときにセルの設定を重ねる先 */
export interface TcState { tb: Record<string, WBorder | null>; shd: string | null; va: string | null; dirV: string | null; mar: Record<string, number>; }
const TBL_LOOK0: TblLook = { firstRow: true, lastRow: false, firstCol: true, lastCol: false, noH: false, noV: true };
/* 【追加 0.11161】入れ物 (本文・セル・テキストボックス・ヘッダー・脚注) の中の段落 (w:p) と表 (w:tbl) の並び。sdt・customXml・ins・AlternateContent の中は開く。
 *  flat = true は本文用 (moveTo も開く)。rust/kernels/src/office/ooxml/docx.rs の blocks_json (0.11131 までは page-flow.ts の flatten・renderBlocks。tests/unit/ref/docx-blocks-ts.ts) */
export function blocksOf(el: Element, flat = false): Element[] {
  const kind: PropKind = flat ? 15 : 14;
  const cache = propCache[kind];
  const hit = cache.get(el) as Element[] | undefined;
  if (hit) return hit;
  const text = elTree(el).join('');
  const rel = withKernels((k, put) => {
    const t = put(utf16Bytes(text));
    k.docx_prop(t.ptr, text.length, kind);
    return JSON.parse(new TextDecoder().decode(takeResult(k))) as number[];
  });
  const ds = descendants(el);
  const v = rel.map(i => ds[i]);
  cache.set(el, v);
  return v;
}
export function readTblPr(el: Element | null): TblProps | null { return el ? propOf(el, 4) as TblProps : null; }   // 表の設定 (w:tblPr) を読む
export function readTcPr(el: Element | null): TcProps | null { return el ? propOf(el, 5) as TcProps : null; }   // セルの設定 (w:tcPr) を読む
export function readTrPr(el: Element | null): TrProps | null { return el ? propOf(el, 6) as TrProps : null; }   // 行の設定 (w:trPr) を読む
/* 表の見た目の選び (w:tblPr が無ければ既定 04A0) */
export function tblLookOf(P: TblProps | null): TblLook { return P ? P.look : { ...TBL_LOOK0 }; }
/* 表の設定を重ねる (前と同じ順: 罫線・余白・寄せ・字下げ・幅・縞の数・組み方) */
export function tblPrInto(tp: TblState, P: TblProps | null) {
  if (!P) return;
  for (const [k, b] of P.bdr) tp.borders[k] = { ...b };
  for (const [k, n] of P.mar) tp.mar[k] = n;
  if ('jc' in P) tp.jc = P.jc!;
  if (P.ind !== undefined) tp.ind = P.ind;
  if (P.w) tp.w = { ...P.w };
  if (P.rowBand !== undefined) tp.rowBand = P.rowBand;
  if (P.colBand !== undefined) tp.colBand = P.colBand;
  if ('layout' in P) tp.layout = P.layout!;
}
/* セルの設定を重ねる (罫線・塗り・縦位置・文字の向き・余白) */
export function tcPrInto(st: TcState, P: TcProps | null) {
  if (!P) return;
  for (const [k, b] of P.bdr) st.tb[k] = { ...b };
  if ('shd' in P) st.shd = P.shd!;
  if ('va' in P) st.va = P.va!;
  if ('dir' in P) st.dirV = P.dir!;
  for (const [k, n] of P.mar) st.mar[k] = n;
}
/* 【追加 0.14381】ページの罫線 (w:pgBorders)。from は用紙の端か本文の端、show は出すページ。space は pt */
export interface PageBorders { from: string; show: string; top?: WBorder; left?: WBorder; bottom?: WBorder; right?: WBorder; }
/* セクションの設定 (w:sectPr) を読んだもの (長さは twip、ヘッダーとフッターは [種類, 関係 Id] の並び) */
export interface SectProps {
  pgW: number; pgH: number; mT: number; mB: number; mL: number; mR: number; hdr: number; ftr: number; cols: number; colSp: number;
  type: string; titlePg: boolean; vertical: boolean; grid: { type: string; pitch: number } | null; pgFmt?: string;
  fnFmt?: string; fnStart?: number; enFmt?: string; enStart?: number;
  va?: 'center' | 'bottom'; pgb?: PageBorders;
  hdrs: [string, string | null][]; ftrs: [string, string | null][]; pgStart: number | null;
}
export function readSectPr(el: Element): SectProps { return propOf(el, 7) as SectProps; }   // 節の設定 (w:sectPr) を読む
/* 【追加 0.10831】ラン (w:r) の中身の並び (読みは rust/kernels/src/office/ooxml/docx.rs の run_items)。
 *  【変更 0.11032】頭は RunHead (w:rPr の重ね方の並びと rStyle)。図は d (DrawingML)・v (VML) とランの子孫の番号 [descendants]、
 *  n は脚注・文末脚注の参照 [種類, id]、ruby は RunRuby */
export type RunHead = ['R', PropOps | null, string | null];
export type RunRuby = ['ruby', PropOps | null, string | null, string, string];   // ルビ
export type RunItem = ['f', string | null] | ['i' | 't' | 'x', string] | ['tab' | 'cr' | 'lrpb' | 'nr' | 'pg' | 'sep'] | ['br', boolean | 'column'] | ['d' | 'v', number] | ['n', 'fn' | 'en', string | null] | RunRuby;   // ランの中身の 1 つ
export function runItems(r: Element): [RunHead, ...RunItem[]] { return propOf(r, 8) as [RunHead, ...RunItem[]]; }   // ラン (w:r) の中身の並びを読む
/* 【追加 0.10832】図の置き方 (wp:inline・wp:anchor。読みは rust/kernels/src/office/ooxml/docx.rs の anchor_json。w・h は px、f は anchor の浮動の置き方) */
export interface AnchorProps {
  w: number; h: number;
  f?: { rH: string; offH: number | null; alH: string | null; rV: string; offV: number | null; alV: string | null; wrap: string; behind: boolean; dist: { l: number; r: number; t: number; b: number } };
}
export function readAnchor(el: Element): AnchorProps { return propOf(el, 9) as AnchorProps; }   // 図の置き方 (wp:inline・wp:anchor) を読む
/* 【追加 0.11034】図 (w:drawing) の読み (rust/kernels/src/office/ooxml/docx.rs の drawing_json)。a は置き方 (wp:inline・wp:anchor が無ければ null)、i は inline なら 1、
 *  n は図の中身 (graphicData の最初の子) の図の子孫の番号 [descendants、無ければ -1]、c は種類 (chart・dgm [w:relIds]・o)、r は関係 Id、m は図表の dm の関係 Id */
export interface DrawingProps { a: AnchorProps | null; i: 0 | 1; n: number; c: 'chart' | 'dgm' | 'o'; r: string | null; m: string | null; }
export function readDrawing(dr: Element): DrawingProps { return propOf(dr, 12) as DrawingProps; }   // 図 (w:drawing) を読む
/* 【追加 0.11035】表 (w:tbl) の読み (rust/kernels/src/office/ooxml/docx.rs の tbl_json)。t は表の設定、g は列の幅、r は行の並び (k は w:tr の表の子孫の番号 [descendants]、
 *  p は行の設定、c は [w:tc の番号, セルの設定] の並び。sdt・customXml の中の行・セルもほどいてある) */
// 【変更 0.11101】行の開始列 b・a・e と、セルの開始列 g・列の数 span・縦に結合した行数 rs・結合で隠れる印 hidden (0/1) も Rust が出す。ge は列の数
export interface TblRow { k: number; p: TrProps | null; b: number; a: number; e: number; c: [number, TcProps | null, number, number, number, number][]; }
export interface TblRead { t: TblProps | null; g: number[]; ge: number; r: TblRow[]; }   // 部品が読んだ表 1 つ
export function readTbl(tbl: Element): TblRead { return propOf(tbl, 13) as TblRead; }   // 表 (w:tbl) 全体 (設定・列の幅・行・セル) を読む
/* 【追加 0.10881】VML の図形の節 (読みは rust/kernels/src/office/ooxml/docx.rs の vml_json。p は親の節の番号 [-1 は上]、k は親の要素の子の番号、
 *  pos はグループの中の位置 px、line は線 [x1, y1, x2, y2, 色, 太さ]、g は描く形 [ellipse, cx, cy, rx, ry] か [rect, x, y, 幅, 高さ, rx]、
 *  img は画像の関係 Id、tbx は文字の枠の余白 [上, 右, 下, 左] と縦書き) */
export interface VmlNode {
  p: number; k: number; ln: string; w: number; h: number; pos?: [number, number]; rot?: number; grp?: true;
  line?: [number, number, number, number, string, number]; img?: string | null;
  g?: ['ellipse', number, number, number, number] | ['rect', number, number, number, number, number]; fc?: string | null; sc?: string | null; sw?: number; op?: number;
  tbx?: [number | null, number | null, number | null, number | null, boolean];
}
/* w:pict・w:object の中の上の図形 (k は子の番号、f は浮動の置き方 [null なら文字の中]、n は節の並び [文書の順]) */
export interface VmlTop { k: number; n: VmlNode[]; f: { rH: string; offH: number | null; alH: string | null; rV: string; offV: number | null; alV: string | null; wrap: string; behind: boolean; dist: { l: number; r: number; t: number; b: number } } | null; }
export function readVml(el: Element): VmlTop[] { return propOf(el, 10) as VmlTop[]; }   // VML の図形の節を読む
/* 【追加 0.11031】段落 (w:p) の中の並び (読みは rust/kernels/src/office/ooxml/docx.rs の para_items。番号は段落の子孫の文書の順 [descendants]。
 *  r はラン、h はハイパーリンク [関係 Id, anchor, 中の数]、f は fldSimple [種類, w:rPr の番号 (-1 は無し), rStyle, 中の数]、b はしおり、m は数式 [番号, 1 なら oMathPara]。
 *  「中の数」は続く並びのうち入れ物の中のものの数。入れ物 (ins・sdt・AlternateContent など) はほどいてある) */
export type ParaItem = ['r', number] | ['h', string | null, string | null, number] | ['f', string, number, string | null, number, string?] | ['b', string] | ['m', number, 0 | 1];
/* 【追加 0.11033】並びの頭: 段落スタイル (w:pStyle の val)、w:pPr の重ね方、段落記号の w:rPr の重ね方、w:pPr の w:sectPr の設定 (無ければ null) */
export type ParaHead = ['P', string | null, PropOps | null, PropOps | null, SectProps | null];
export function paraItems(p: Element): [ParaHead, ...ParaItem[]] { return propOf(p, 11) as [ParaHead, ...ParaItem[]]; }   // 段落 (w:p) の中の並び (ラン・ハイパーリンク・しおりなど) を読む
/* 子孫の要素を文書の順に (para_items の番号と同じ順。getElementsByTagName('*') と同じだが、呼び出しを重ねずにたどる) */
export function descendants(p: Element): Element[] {
  const out: Element[] = [];
  let e: Element | null = p.firstElementChild;
  while (e) {
    out.push(e);
    let nx: Element | null = e.firstElementChild;
    for (let x: Element | null = e; !nx && x && x !== p; x = x.parentElement) nx = x.nextElementSibling;
    e = nx;
  }
  return out;
}
/* 【追加 0.13901】切り替えの性質 (ECMA-376 17.7.3)。表・段落・文字のスタイルの段をまたぐときは、上書きではなく排他的論理和にする
 *  (段落スタイルが太字で文字スタイルも太字なら、太字でなくなる)。文書の既定 (docDefaults) が入なら常に入。直接の書式は後で重ねるので、そのまま勝つ。
 *  out に重ね、upper の指定が無い性質は触らない */
const TOGGLES = ['b', 'i', 'caps', 'smallCaps', 'strike', 'vanish'] as const;
export function toggleInto(out: WRPr, def: WRPr, lower: WRPr, upper: WRPr) {
  for (const k of TOGGLES) if (upper[k] !== undefined) out[k] = def[k] ? true : !!lower[k] !== !!upper[k];
}
/* 【追加 0.10783】重ね方の並びを当てる (並びが無ければ X0 のまま) */
export function applyProps<T extends Record<string, any>>(X0: T, ops: PropOps | null | undefined): T { return ops ? applyOps(X0, ops) : X0; }
/* 重ね方の並びを当てる (["k", 値] は置く、["=", k] は受け継いだ値のまま [無ければ null]、tabs はタブ位置の表、bdr は段落の罫線) */
function applyOps<T extends Record<string, any>>(X0: T, ops: PropOp[]): T {
  const X: Record<string, any> = { ...X0 };
  for (const [k, v] of ops) {
    if (k === '=') X[v as string] = X[v as string] === undefined ? null : X[v as string];   // ooxmlNum(読めない値, R.sz) の既定 (undefined は null)
    else if (k === 'tabs') {
      const t = new Map<number, WTab>(X.tabs || []);
      for (const e of v as (number | string | null)[][]) { if (e.length === 1) t.delete(e[0] as number); else t.set(e[0] as number, { pos: e[0] as number, val: e[1] as string | null, leader: e[2] as string | null }); }
      X.tabs = t;
    } else if (k === 'bdr' && Array.isArray(v)) {
      const b: Record<string, WBorder> = { ...X.bdr };
      for (const [side, x] of v as [string, WBorder][]) b[side] = { ...x };   // 呼ぶたびに別の物 (0.10672 までと同じ)
      X.bdr = b;
    } else X[k] = v && typeof v === 'object' ? { ...v } : v;
  }
  return X as T;
}
/* w:shd (網掛け) の塗りの色 */
export function shdFill(c: Element): string | null {
  return propOf(c, 3) as string | null;
}
// 【追加 0.324】型。罫線 1 本 (none は「線なし」の指定。sz は 1/8 pt)
export interface WBorder { none?: boolean; val?: string; sz?: number; color?: string; space?: number; }   // none でなければ val・sz・color・space がそろう
interface WTab { pos: number; val: string | null; leader: string | null; }   // タブの位置 1 つ
/* 段落の書式 (w:pPr を読んだもの。長さは twip) */
export interface WPPr {
  jc?: string | null; indL?: number; indR?: number; indF?: number; indLC?: number; indFC?: number; indRC?: number;
  spB?: number; spA?: number; spBL?: number; spAL?: number; line?: number; lineRule?: string; autoB?: boolean; autoA?: boolean;
  numId?: string | null; ilvl?: number; pbb?: boolean; ctxSp?: boolean; snap?: boolean; shd?: string | null;
  bdr?: Record<string, WBorder>; tabs?: Map<number, WTab>; outline?: number | null; textDir?: string | null;
}
/* 文字の書式 (w:rPr を読んだもの。f* は書体、f*T はテーマの書体、sz は半ポイント。作った CSS は cssOf が控える) */
export interface WRPr {
  fA?: string | null; fAT?: string | null; fH?: string | null; fHT?: string | null; fE?: string | null; fET?: string | null;
  b?: boolean; i?: boolean; caps?: boolean; smallCaps?: boolean; strike?: boolean; dstrike?: boolean; vanish?: boolean;
  color?: string | null; sz?: number; hl?: string | null; u?: string | null; uColor?: string | null; shd?: string | null;
  va?: string | null; em?: string | null; spacing?: number; pos?: number; bdr?: WBorder | null; w?: number;
  /* 【追加 0.3485】fitW・fitId: 文字の幅を合わせる (w:fitText。twip と組の番号)、eaVert: 縦中横、eaCombine: 割注 (かっこの種類か '')、
   *  hintEa: 東アジアの書体を先に (rFonts の hint="eastAsia")。OOXML を OSS と比べた結果_20261212 の I6 */
  fitW?: number; fitId?: string | null; eaVert?: boolean; eaCombine?: string | null; hintEa?: boolean;
}
/* スタイル 1 つ (cond は表の条件付き書式: 見出し行・縞模様など) */
/* 【変更 0.10783】pPr・rPr は部品 (rust/kernels/src/office/ooxml/docx.rs) が読んだ重ね方の並び (無ければ null)。tblPr・tcPr は表を描く所が読む要素 */
export interface WStyle {
  type: string | null; basedOn: string | null; pPr: PropOps | null; rPr: PropOps | null; tblPr: TblProps | null; tcPr: TcProps | null;
  cond: Map<string, { pPr: PropOps | null; rPr: PropOps | null; tblPr: TblProps | null; tcPr: TcProps | null }>; name: string;
}
/* 表のスタイルを継承の順に重ねたもの */
export interface WTableStyle {
  tblPr: TblProps[]; tcPr: TcProps[]; pPr: WPPr; rPr: WRPr;
  cond: Map<string, { pPr: WPPr; rPr: WRPr; tblPr: TblProps[]; tcPr: TcProps[] }>;
}
/* 箇条書きの 1 段 */
export interface WLvl {
  start: number; fmt: string; text: string; suff: string; restart: number | null; isLgl: boolean; jc: string | null;
  pPr: PropOps | null; rPr: PropOps | null;   // 【変更 0.10783】重ね方の並び (applyProps で当てる)
}
interface WNum { abs: string | null; ov: Map<number, { start: number | null; lvl: WLvl | null }>; }   // 番号の付け方 1 つ (abs は元の定義、ov は段ごとの上書き)
/* 行の高さを決めるのに使うセクションの値 (文書グリッド) */
interface WSectGrid { grid?: { pitch?: number; type?: string } | null; }
/* 中身を流し込む先 (表のセルの中など、改ページしない流れ) */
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
// 【変更 0.10782】番号の書式 (fmtListNum)・ローマ数字 (roman)・記号の書体の文字 (mapSymbol) は rust/kernels/src/office/ooxml/docx.rs の docx_numfmt
//   (.doc の箇条書きでも使う)。0.10781 までの TypeScript は tests/unit/ref/docx-numfmt-ts.ts
function numfmt(kind: 0 | 1 | 2, n: number, t: string): string {
  return withKernels((k, put) => {
    const p = put(utf16Bytes(t));
    k.docx_numfmt(kind, n, p.ptr, t.length);
    const b = takeResult(k);
    return u16String(new Uint16Array(b.buffer, b.byteOffset, b.length >> 1));   // 【修正 0.13851】長い書式 (十数万字) で呼び出しの上限を超えないように分けて作る
  });
}
/* 記号の書体 (Wingdings・Symbol) の文字の番号を、普通の文字に置き換える */
export function mapSymbol(font: string | null, code: number) { return numfmt(1, code, font || ''); }
/* 数をローマ数字にする (1〜3999。外ならそのままの数) */
export function roman(n: number) { return numfmt(2, n, ''); }
/* 番号の書式 (w:numFmt) で数を字にする */
export function fmtListNum(n: number, fmt: string) { return numfmt(0, n, fmt); }   // 【変更 0.3528】.doc の箇条書きでも使う

// 【追加 0.11131】表のセルの条件付き書式の当たり (rust/kernels/src/docx.rs の docx_tbl_conds。0.11101 までは page-flow.ts の renderTable が調べていた)
export const TBL_COND_NAMES = ['band1Vert', 'band2Vert', 'band1Horz', 'band2Horz', 'firstCol', 'lastCol', 'firstRow', 'lastRow', 'nwCell', 'neCell', 'swCell', 'seCell'];
/* cells = [行の番号, 開始列, 列の数, 結合した行数] の並び → セルごとの印 (bit 0〜11 は TBL_COND_NAMES の順、12 上端・13 下端・14 左端・15 右端) */
export function tblConds(cells: Float64Array, look: TblLook, rowBand: number, colBand: number, gEnd: number, nRows: number): Uint16Array {
  const n = cells.length >> 2;
  const lk = (look.firstRow ? 1 : 0) | (look.lastRow ? 2 : 0) | (look.firstCol ? 4 : 0) | (look.lastCol ? 8 : 0) | (look.noH ? 16 : 0) | (look.noV ? 32 : 0);
  return withKernels((k, put) => {
    const p = put(new Uint8Array(cells.buffer, cells.byteOffset, cells.byteLength));
    k.docx_tbl_conds(p.ptr, n, lk, rowBand, colBand, gEnd, nRows);
    const b = takeResult(k);
    return new Uint16Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
  });
}

// ---- 書式の読み取り ------------------------------------------------------------------------------
/* 段落の書式 (w:pPr) を読み、受け継いだ書式 P0 に重ねる */
export function readPPr(el: Element | null, P0: WPPr): WPPr {
  if (!el) return P0;
  return applyOps(P0, propOf(el, 0) as PropOp[]);
}
// 罫線の指定 (w:val・sz・color・space) を読む。none・nil は「線なし」
export function readBorder(el: Element): WBorder;
export function readBorder(el: Element | null): WBorder | null;
export function readBorder(el: Element | null): WBorder | null {
  if (!el) return null;
  return { ...(propOf(el, 2) as WBorder) };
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
// 文字の書式 (w:rPr) を読み、受け継いだ書式 R0 に重ねる
export function readRPr(el: Element | null, R0: WRPr): WRPr {
  if (!el) return R0;
  return applyOps(R0, propOf(el, 1) as PropOp[]);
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
  declare notePr: { fnFmt?: string; fnStart?: number; enFmt?: string; enStart?: number };   // 【追加 0.13901】settings.xml の脚注・文末脚注の番号の指定
  declare mathLim: { int: string; nary: string };   // 【追加 0.3485】数式の大型演算子の上下の位置の既定 (m:mathPr の intLim・naryLim)
  declare notes: { fn: Map<string, Element>; en: Map<string, Element>; fnRels: Map<string, OfficeRel> | null; enRels: Map<string, OfficeRel> | null; };
  declare media: OfficeMedia;
  declare defP: WPPr;
  declare defR: WRPr;
  declare styles: Map<string, WStyle>;
  declare chains: Map<string, WStyle[]>;   // 【追加 0.10783】styleId ごとの継承の並び (部品が決めたもの)
  declare defParaStyle: string | null;
  declare defTableStyle: string | null;
  declare cacheP: Map<string, WPPr>;
  declare cacheR: Map<string, WRPr>;
  declare cacheT: Map<string, WTableStyle>;
  declare cssCache: WeakMap<WRPr, [WPPr | null, WSectGrid | null | undefined, string]>;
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
  /* 【追加 0.10781】部品の XML を読み、中の書式の要素を部品 (rust/kernels/src/office/ooxml/docx.rs) にまとめて読ませておく */
  async xml(name: string): Promise<Document | null> {
    const t = await this.z.text(name);
    if (t === null) return null;
    const doc = parseXml(t, name);
    // 【追加 0.14481】結果の字を持たない欄 (MACROBUTTON・チェック欄・選択欄など) に字を足す
    if (RE_EMPTY_FIELDS.test(t)) fillEmptyFields(doc, true);
    docxPropsOf(doc, t);
    return doc;
  }
  // 文書の部品を読む: 本体 (document.xml) の場所を関係から引き、スタイル・番号・テーマ・脚注・節の設定などを読み込む
  async load() {
    const z = this.z;
    const rootRels = await readRels(z, '');
    const off = relOfType(rootRels, 'officeDocument');
    this.part = off ? off.target : 'word/document.xml';
    const doc = await this.xml(this.part);
    if (!doc) throw new OfficeError('文書の本体 (document.xml) が見つかりませんでした。');
    this.doc = doc;
    this.rels = await readRels(z, this.part);
    const rel = (t: string) => relOfType(this.rels, t);   // 関係の種類から部品を引く
    const thr = rel('theme');
    this.theme = parseTheme(thr ? await z.text(thr.target) : null, thr?.target);   // 【変更 0.9914】テーマの読みは部品 (ooxml/package.rs)
    // 【変更 0.10783】スタイルと番号の定義の読みは rust/kernels/src/office/ooxml/docx.rs の docx_defs (numbering.xml は DOM にしない)
    const st = rel('styles');
    // 【変更 0.10784】styles.xml も DOM にしない (表のスタイルの tblPr・tcPr も部品が読む)
    const sx = st ? await this.z.text(st.target) : null;
    const nu = rel('numbering');
    const nt = nu ? await this.z.text(nu.target) : null;
    this.parseDefs(sx, st ? st.target : '', nt, nu ? nu.target : '');
    const se = rel('settings');
    const sd = se ? await z.xml(se.target) : null;
    this.defTab = 720;
    this.evenOdd = false;
    this.notePr = {};
    if (sd) {
      for (const [tag, k] of [['footnotePr', 'fn'], ['endnotePr', 'en']] as const) {
        const pr = ooxmlAll(sd, tag)[0];
        if (!pr) continue;
        const fmt = ooxmlAttr(ooxmlChild(pr, 'numFmt'), 'val'), start = ooxmlNum(ooxmlAttr(ooxmlChild(pr, 'numStart'), 'val'), 0);
        if (fmt) this.notePr[(k + 'Fmt') as 'fnFmt' | 'enFmt'] = fmt;
        if (start) this.notePr[(k + 'Start') as 'fnStart' | 'enStart'] = start;
      }
      const dt = ooxmlAll(sd, 'defaultTabStop')[0];
      // 【変更 0.13911】値は単位付き (36pt など。ST_TwipsMeasure) でもよい
      if (dt) {
        const m = /^\s*([\d.]+)\s*(mm|cm|in|pt|pc|pi)?\s*$/.exec(ooxmlAttr(dt, 'val') || '');
        const unit: Record<string, number> = { mm: 1440 / 25.4, cm: 1440 / 2.54, in: 1440, pt: 20, pc: 240, pi: 240 };
        this.defTab = (m ? Math.round(Number(m[1]) * (m[2] ? unit[m[2]]! : 1)) : 0) || 720;
      }
      this.evenOdd = !!onOff(ooxmlAll(sd, 'evenAndOddHeaders')[0]);
    }
    // 【追加 0.3485】数式の既定 (m:mathPr。積分は intLim、ほかの大型演算子は naryLim。無ければ積分は右肩、ほかは上下 (ECMA-376 22.1.2.48・70)
    const mp = sd ? ooxmlAll(sd, 'mathPr')[0] : null;
    const lim = (n: string, d: string) => ooxmlAttr(ooxmlChild(mp, n), 'val') || d;   // 数式の既定の値 (無ければ決まった値)
    this.mathLim = { int: lim('intLim', 'subSup'), nary: lim('naryLim', 'undOvr') };
    this.notes = { fn: new Map(), en: new Map(), fnRels: null, enRels: null };
    for (const [k, type] of [['fn', 'footnotes'], ['en', 'endnotes']] as ['fn' | 'en', string][]) {
      const r = rel(type);
      if (!r) continue;
      const nd = await this.xml(r.target);
      if (!nd) continue;
      for (const n of ooxmlChildren(nd.documentElement)) { const id = ooxmlAttr(n, 'id'); if (id) this.notes[k].set(id, n); }
      this.notes[(k + 'Rels') as 'fnRels' | 'enRels'] = await readRels(z, r.target);
    }
    this.media = makeMedia(z, this.urls);
  }

  // ---- スタイル --------------------------------------------------------------------------------
  /* 【変更 0.10783】スタイル (styles.xml の文字と DOM) と番号の定義 (numbering.xml の文字) を部品に読ませる。0.10782 までの parseStyles・chain・
   *  parseNumbering は tests/unit/ref/docx-defs-ts.ts。表のスタイルの tblPr・tcPr は表を描く所が要素で読むので、style の何番目かから要素を引く */
  parseDefs(sx: string | null, sName: string, nt: string | null, nName: string) {
    this.defP = {};
    this.defR = { sz: 21 };
    this.styles = new Map();
    this.chains = new Map();
    this.defParaStyle = null;
    this.defTableStyle = null;
    this.cacheP = new Map();
    this.cacheR = new Map();
    this.cacheT = new Map();
    this.cssCache = new WeakMap();
    this.abs = new Map();
    this.nums = new Map();
    this.counters = new Map();
    this.numStarted = new Set();
    const r = withKernels((k, put) => {
      const st = sx ?? '', nn = nt ?? '';
      const a = put(utf16Bytes(st)), b = put(utf16Bytes(nn));
      const rc = k.docx_defs(a.ptr, st.length, sx === null ? 0 : 1, b.ptr, nn.length, nt === null ? 0 : 1);
      if (rc === -3) throw new OfficeError(sName + ' を読めませんでした (XML として壊れています)。');
      if (rc === -2) throw new OfficeError(nName + ' を読めませんでした (XML として壊れています)。');
      return JSON.parse(new TextDecoder().decode(takeResult(k))) as {
        dd?: boolean; defR?: PropOps | null; defP?: PropOps | null;
        styles?: [string, string | null, string | null, string, number, PropOps | null, PropOps | null, TblProps | null, TcProps | null, [string, number, PropOps | null, PropOps | null, TblProps | null, TcProps | null][]][];
        chains?: Record<string, number[]>; defPara?: string | null; defTable?: string | null;
        abs: [string, string | null, [number, WLvl][]][]; nums: [string, string | null, [number, number | null, WLvl | null][]][];
      };
    });
    if (sx !== null && r.styles) {
      this.defR = { sz: 20 };
      if (r.dd) { this.defR = applyProps(this.defR, r.defR); this.defP = applyProps(this.defP, r.defP); }
      const list: WStyle[] = [];
      for (const [id, type, basedOn, name, , pPr, rPr, tblPr, tcPr, conds] of r.styles) {
        const cond: WStyle['cond'] = new Map();
        for (const [t, , cp, cr, ctp, ccp] of conds) cond.set(t, { pPr: cp, rPr: cr, tblPr: ctp, tcPr: ccp });
        const ws: WStyle = { type, basedOn, pPr, rPr, tblPr, tcPr, cond, name };
        list.push(ws);
        this.styles.set(id, ws);
      }
      for (const [id, ks] of Object.entries(r.chains || {})) this.chains.set(id, ks.map(k => list[k]));
      this.defParaStyle = r.defPara ?? null;
      this.defTableStyle = r.defTable ?? null;
    }
    for (const [aid, link, lvls] of r.abs) this.abs.set(aid, { lvls: new Map(lvls), link });
    for (const [nid, abs, ovs] of r.nums) this.nums.set(nid, { abs, ov: new Map(ovs.map(([il, start, lvl]) => [il, { start, lvl }])) });
  }
  /* スタイルの継承 (basedOn) の並び (いちばん元から。循環と 32 段を超えるものは部品が止めた) */
  chain(id: string | null): WStyle[] {
    return (id && this.chains.get(id)) || [];
  }
  // スタイルの段落の書式 (継承を重ねたもの)。作ったものは覚えて使い回す
  styleP(id: string | null): WPPr {
    if (!id) return {};
    let P = this.cacheP.get(id);
    if (!P) {
      P = {};
      for (const s of this.chain(id)) P = applyProps(P, s.pPr);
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
      for (const s of this.chain(id)) R = applyProps(R, s.rPr);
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
      T.pPr = applyProps(T.pPr, s.pPr);
      T.rPr = applyProps(T.rPr, s.rPr);
      for (const [k, v] of s.cond) {
        const cur = T.cond.get(k) || { pPr: {}, rPr: {}, tblPr: [], tcPr: [] };
        cur.pPr = applyProps(cur.pPr, v.pPr);
        cur.rPr = applyProps(cur.rPr, v.rPr);
        if (v.tblPr) cur.tblPr.push(v.tblPr);
        if (v.tcPr) cur.tcPr.push(v.tcPr);
        T.cond.set(k, cur);
      }
    }
    this.cacheT.set(id, T);
    return T;
  }

  // ---- 箇条書きの番号 -------------------------------------------------------------------------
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
    const startOf = (k: number) => {   // 段 k の始まりの番号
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
      const R = applyProps({} as WRPr, lvl.rPr);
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
  fontsOf(R: WRPr) {   // 文字の [欧文, 和文] の書体
    const a = (R.fAT ? this.themeFont(R.fAT) : null) || R.fA || R.fH || (R.fHT ? this.themeFont(R.fHT) : null);
    const e = (R.fET ? this.themeFont(R.fET) : null) || R.fE;
    return [a, e];
  }
  // 文字の大きさ (ポイント。指定が無ければ 10)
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
    function gridLh(mult: number) {   // 文書グリッドに合わせた行の高さ (グリッドが無ければ自然な高さ) の mult 倍
      const g = sect && sect.grid;
      if (g?.pitch && P.snap !== false && (g.type === 'lines' || g.type === 'linesAndChars' || g.type === 'snapToChars')) {
        const need = Math.max(1, Math.ceil(szPt * 1.25 / g.pitch - 0.01));
        return g.pitch * need * mult;
      }
      return nat * mult;
    }
  }
  // 文字の CSS
  /* 【変更 0.18001】作った CSS の控え。0.18000 までは書式の物の中 (_css) に置いたので、書式を写して重ねる (文字スタイル・直接の指定・注の番号) と
   *  控えも写り、重ねた指定が画面に出なかった。行の高さは段落と区切りで変わるので、同じ段落・区切りの時だけ使い回す */
  cssOf(R: WRPr, P: WPPr | null, ctx: { sect?: WSectGrid | null }): string {
    const c = (this.cssCache ??= new WeakMap()).get(R);
    if (c && c[0] === P && c[1] === ctx.sect) return c[2];
    const css = this.runCss(R, P, ctx);
    this.cssCache.set(R, [P, ctx.sect, css]);
    return css;
  }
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
export function simpleFlow(host: HTMLElement): WFlow {   // ページを分けず host に順に足していくだけの流れ
  return { cur: null, append(el) { host.appendChild(el); }, breakPage() {} };
}

