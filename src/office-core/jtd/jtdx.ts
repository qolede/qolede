// -------------------------------------------------------------------------------------------------
// 【追加 0.260】一太郎文書の書式 (一太郎文書ファイル解析フォルダの jtd_ezpz.js を移した)
//
/*! 一太郎文書の書式の読み方の移植元: ezpzfile/ezpzfile-jtd (https://github.com/ezpzfile/ezpzfile-jtd) の
 *  engine/crates/ezpzjtd-core/src/{ssmg,text,style,doc,page}.rs と形式資料 docs/spec/JTD-FORMAT.md。
 *  Copyright (c) 2026 EZPZ File (https://ezpzfile.com) — MIT License (許諾の全文は HTML の終わりの使用許諾の注釈 = src/html/30-licenses-end.html)。 */
// 読むもの:
//   1. /DocumentText のブロック格納庫 (SsmgV.01) を、末尾のディレクトリにしたがって正しい順に組み立て直す
//      (大きい文書の QLSTV.01 のピース分割も)。normalize は Jtd.parse にそのまま渡せる一続きの形を返す
//   2. 文字の書式 (本文の後ろの書式イベント列): 太字・斜体・大きさ・下線・色・傍点
//   3. 段落の書式 (行ヘッダ 0x0010 の TLV): 揃え・字下げ、罫線の行 (0x8F) とセル (0x0030) から表の列の位置
//   4. 用紙・余白・字数・行数 (/DocumentViewStyles)
// 書き方は jtd_ezpz.js と比べやすいように、なるべくそのまま写した (フォント表と HTML の出力は使わないので外した)。
// 【変更 0.9861】読み方は全部 rust/kernels/src/jtdx.rs に移した (作者の方針 2026-12-18「WebAssembly で処理できない処理を除き、なるべく
//   Rust/WebAssembly で。直すときに TypeScript と Rust の両方を触らずに済むように」)。ここに残るのは型と、Rust が返す JSON を物にする所
//   (表の行と段落のつながり rule・paragraphs を作り直し、Map と Uint8Array にする) だけ。読み方を直すときは jtdx.rs だけを直す。
//   0.9780 までの TypeScript は tests/unit/ref/jtdx-ts.ts (0.9370 までの版。0.9371〜0.9780 も読み方は同じ) に凍結し、
//   tests/unit/wasm-kernels-9861.test.ts と tests/unit/jtd-compare.ts が同じ結果か (段落と行のつながりまで) を比べる。
//   各所の読み方の説明 (どの文書で確かめたかなど) は jtdx.rs と ref/jtdx-ts.ts に残した
// -------------------------------------------------------------------------------------------------
// 【追加 0.313】型
import { jtdxJson, jtdxNormalize } from './wasm';   // 【変更 0.9861】読みは全部 rust/kernels (jtdx.rs)
/* 文字の書式の生の値 (書式の番号 → 値) */
export type JtdxRawStyle = Map<number, number>;
/* 文字の書式の見た目 */
export interface JtdxCharStyle { cst?: number; bold?: boolean; italic?: boolean; sizePt?: number; font?: number; underline?: number; ulColor?: string; color?: string; reverse?: boolean /* 【追加 0.18161】反転 (白抜き) */; boxed?: number /* 【追加 0.18161】字の囲み線の種類 */; shade?: string /* 【追加 0.18161】字の網かけの色 */; back?: string /* 【追加 0.18161】段落の背景の色 */; baseline?: number; emphasis?: 'over' | 'under'; scaleX?: number; scaleY?: number; spacing?: number /* 【追加 0.12631】字間 (1/100 mm) */; spacingRel?: number /* 【追加 0.12681】字間 (字の大きさの 1/1024) */; shiftPct?: number; shiftMm?: number /* 【追加 0.12681】上下の位置 (字の大きさの %・1/100 mm。正が下) */; strike?: number /* 【追加 0.12751】取り消し線の種類 (1 実線、2・3 太線、7 二重線) */; old?: { strike: boolean; box: boolean; upright: boolean; tone: number }; }   // 【変更 0.12151】old: 古い一太郎だけの飾り (取消線・囲み・縦書き用の字形・網掛けの模様)   // 【変更 0.401】scaleX・scaleY: 横・縦の倍率 (%)
/* 段落の中の 1 続き (同じ見た目の文字)。anchor は図・枠の目印の通し番号 */
export interface JtdxRun { text: string; style: JtdxCharStyle; ruby: string | null; inline: boolean; anchor?: number; lineBreak?: boolean; hard?: boolean; fit?: number; note?: boolean; tcy?: boolean; leader?: number; page?: number; sq?: number; tail?: boolean; }   // 【追加 0.12421】sq: 行に入れるために詰める幅 (字の大きさに対する割合。負なら前を詰める)   // 【追加 0.12201】page: ここから次の用紙 (/PageMark。行の区切りに付く。段落・表の行の page も同じで、2 以上なら間に空の用紙がある)   // 【変更 0.3141】tcy: 縦中横 (縦書きで 2 字までを横に並べて 1 字の場所に)   // 【変更 0.3142】leader: 目次のリーダー (100「…」、101「‥」、1 実線。後ろの字はページ番号で、行の右端へ)   // 【変更 0.1025】note: 脚注の番号 (本文の「*1」など)   // 【変更 0.1021】fit: 均等割付の幅 (1/120 インチ = 0.6 pt)   // 【変更 0.351】lineBreak: LineMark の行の切れ目
export interface JtdxIndent { mm: boolean; left: number; right: number; firstLeft: number; firstRight: number; emPt?: number; }   // 段落の字下げ
export interface JtdxFeed { kind: number; value: number; raw?: number[]; wrap?: { kind: number; value: number } | null; }   // 【変更 0.524】wrap: 前の組 (段落の中の折返しの行送り。null は標準)   // 【変更 0.496】raw: TLV の 4 つの値のすべて (表示に使った組の他の組も追えるように)
export interface JtdxRule { style: number; a: number; b: number; dist: number; }   // 罫線 1 本
export interface JtdxRuleKind { up: number; down: number; mid: number; below: number; nextMid: number; nextBelow: number; bUp: number; bDown: number;   // 段落の罫線の種類
  cUp?: string | null; cDown?: string | null; cMid?: string | null; cBelow?: string | null; cNextMid?: string | null; cNextBelow?: string | null; cBUp?: string | null; cBDown?: string | null; }   // 【変更 0.1021】c…: 罫線の色 (#rrggbb、null は自動 = 黒)
/* 罫線の行が引く線 (格子の単位)。【追加 0.11961】join: 縦線を次の行まで 1 px 長く引く (古い一太郎の、1 行ずつの罫線の字。行の高さの端数で切れて見えるのを防ぐ) */
export interface JtdxRowLines { verticals: [number, boolean, boolean, number, number, (string | null)?, (string | null)?][]; below: [number, number, number, (string | null)?][]; middle: [number, number, number, (string | null)?][]; join?: boolean; }   // 【変更 0.1021】終わりに色
export interface JtdxCell { left: number; right: number; paragraphs: JtdxPara[]; shade?: string | null; align?: string | null; up?: boolean; rows?: number; }   // 【変更 0.1026】up: 上の行のセルの続き (縦の結合)、rows: 結合した物理行の数 (先頭のセルだけ、2 以上)   // 【変更 0.1021】shade: 網掛けの色、align: セルの文字揃え (段落の揃えより先)
export interface JtdxRow { cells: JtdxCell[]; x0: number; rules: JtdxRule[]; width?: number; feed: JtdxFeed | null; ruled: boolean; lines: JtdxRowLines | null; pst?: number; tight?: boolean; page?: number; brPt?: number; grid?: number; }   // 表の行 1 つ (brPt: 行の終わりの印の字の大きさ)   // 【追加 0.12111】pst: 段落スタイルの番号、tight: 行送りを段落スタイルから取った
/* 本文の並びの 1 つ。type が 'paragraph' なら段落 (runs など)、'table' なら表 (width・rows)。【変更 0.383】2 通りの型に分けた */
// 【変更 0.393】pageBreaks: 前にある改ページ (000C) の数 (続けて 2 つ以上あるときだけ)。段組の文書では 1 つで 1 段送る
interface JtdxBlockBase { align?: string; indent?: JtdxIndent | null; feed?: JtdxFeed | null; pageBreakBefore?: boolean; pageBreaks?: number; boxed?: boolean; rule?: JtdxRow | null; inCell?: boolean /* 【追加 0.13211】表の欄の段落 (組むときに付ける) */; }
export interface JtdxPara extends JtdxBlockBase { type: 'paragraph'; grid?: [number, number]; runs: JtdxRun[]; free?: boolean; pst?: number; look?: JtdxStyle; wrap?: boolean; page?: number; brPt?: number; sp?: [number, number]; tabs?: number[] /* 【追加 0.14351】行のタブ位置 (1/100 mm、左の余白から) */; }   // 【追加 0.12201】sp: 段落の前と後のあき (1/100 mm)、brPt: 段落の終わりの改行の印の字の大きさ (字のある段落で指定が無ければ 0 = 標準)。【変更 0.393】free: LineMark の行が届かない段落 (Qolédé が折り返す)
/* 【追加 0.12111】段落スタイル 1 つ (/TextLayoutStyle)。pitch: 字の幅に対する字間の割合 (0.15 = 15%) */
export interface JtdxStyle { n: number; sizePt?: number; font?: number; pitch?: number; align?: string; feed?: JtdxFeed; indent?: JtdxIndent; hAlign?: string; sp?: [number, number, number, number]; color?: string; bg?: string; }   // 【追加 0.12441】sp = 段落の前の空きの [単位, 値]、後ろの [単位, 値] (単位 0 = 1/1024 字、1 = 1/100 mm)   // 【追加 0.12431】indent・hAlign (字下げの記録の中の揃え)
export interface JtdxTable extends JtdxBlockBase { type: 'table'; width: number; rows: JtdxRow[]; }   // 表 1 つ
export type JtdxBlock = JtdxPara | JtdxTable;   // 本文の並びの 1 つ (段落か表)
/* buildBlocks の結果 (tabMm: タブの間隔 mm) */
export type JtdxBlocks = JtdxBlock[] & { tabMm?: number | null; lineMark?: boolean; pageMark?: number; pitches?: [number, number, number?][]; colsMark?: number; secCols?: [number, number][]; pageStyles?: number[]; pageSegs?: number[]; tailKeep?: boolean };   // 【追加 0.12251】pageSegs: 段組の文書の段の替わり目ごとに、同じ用紙の次の段なら 1、次の用紙なら 0   // 【追加 0.12211】pageStyles: 用紙ごとのスタイルの番号 (0 は文書の設定)   // 【追加 0.12201】pageMark: /PageMark の用紙の替わり目を付けた (-1 は最後の行まで、0 以上は分かっている替わり目の数)、pitches: 標準の改行幅の行の [字の高さ, 行送り] (1/100 mm、多い順)   // 【変更 0.1201】colsMark: 本文の先頭の 0020 レコードの段数   // 【変更 0.351】lineMark: LineMark の行で改行した
/* 用紙の設定 (pageSetup の結果) */
export interface JtdxPageSetup {
  paperMm: number[]; marginsMm: number[]; charsPerLine: number; linesPerPage: number; fontPt: number; columns: number; colGapMm: number; vertical: boolean;
  colGapRawMm?: number;   // 【追加 0.1201】1002 の 3 つ目のマスクのビット 6 の段の間 (mm。無ければ 0)。縦書きの段組で使う
  // 【変更 0.1019】0.267〜0.1018 の pageNumber (下の中央のページ番号だけ) を、柱 (ヘッダー・フッター) の一覧 headers と開始ページ番号 pageStart に替えた
  headers: JtdxHeader[]; pageStart: number;
  justify?: number;   // 【追加 0.12141】折り返した行の右端をそろえるか (無ければ本文も表のセルも、1 本文だけ、0 そろえない)
  noYk?: boolean;   // 【追加 0.12921】続いた約物を半角に詰めない (1007 の指定)
  mirror?: boolean;   // 【追加 0.13211】偶数ページで左右の余白を入れ替える
  fontAlt?: number;   // 【追加 0.12881】先頭の印が違う形の字の大きさ (1/100 mm)
  lineStep?: number;   // 【追加 0.12251】行送り (1/100 mm) = 字の大きさ + 行間。行間で決めた文書だけにある
  byCount?: boolean;   // 【追加 0.13151】字送りを 1 行の字数で決める
  lineGrid?: boolean;   // 【追加 0.12311】行の高さを標準の行送りの整数倍にする (行取り)
  charPitch?: number;   // 【追加 0.12111】標準の字間 (字の幅に対する割合)。字送りを 1 行の字数から決める文書には無い
  defaultFont?: number;   // 【追加 0.7372】文書の既定の書体 (1006 のビット 1 の書体の番号。/Font の番号)。書体を指していない字はこの書体で書く
  noHead?: string; noTail?: string;   // 【追加 0.12601】行頭・行末の禁則文字 (1008・1009)。標準のままの文書には無い
  westFont?: number; digitFont?: number;   // 【追加 0.12221】英字と数字の書体 (1006 の印 8・10。/Font の番号)。漢字の書体と同じなら無い
}
/* 【追加 0.1019】柱 (ヘッダー・フッター) 1 つ。place: 場所 1〜9 (2・3 は上、ほかは下。2 と 3・6 と 7 がそろうと奇数ページと偶数ページ)、
 *  align: 0 左・1 中央・2 右、distMm: 用紙の端から文字の端まで (mm)、blocks: /Header の place − 1 番の中身 (headerTexts が入れる。"?" がページ番号) */
export interface JtdxHeader { place: number; align: number; distMm: number; belowMm?: number; blocks?: JtdxBlocks | null; }
/* 【追加 0.1020】/Frame の枠 1 つ。kind: 1 画像、2 文字枠、4 図形。x・y・w・h は 1/100 mm。fixed: 用紙の左上から測る (語 6 = 2)。
 *  onText: 本文の領域から測る (語 5 = 1)。wrap: 語 25 (回り込みの印) */
export interface JtdxFrame { id: number; kind: number; item: number; x: number; y: number; w: number; h: number; fixed: boolean; onText: boolean; wrap: number; hAlign?: number; }   // 【変更 0.3145】hAlign: 語 9 (2 = 右寄せ)
/* 【追加 0.1020】文字枠の線・塗り・影。fill: [位置 0〜1, 色] (1 つなら単色、2 つ以上なら angle 度のグラデーション)。shadow: [右 mm, 下 mm, 色] */
export interface JtdxBoxBorder { color: string; widthMm: number; radiusMm: number; dotted: boolean; double: boolean; line: boolean; fill: [number, string][]; angle: number; square?: boolean; shadow: [number, number, string] | null; }
/* 【追加 0.1020】文字枠 1 つ。pad: 左・右・上・下の余白 (1/100 mm)。lineGap: 行間 (1/100 mm)。halfChars: 1 行の字数 (半角で数える) */
export interface JtdxTextBox { layout: number; blocks: JtdxBlocks; pad: number[]; vertical: boolean; sizePt: number | null; lineGap: number | null; halfChars: number | null; textColor: string | null; border: JtdxBoxBorder | null; frame: JtdxFrame | null; anchors?: number[]; next?: number /* 【追加 0.18231】つながった次の枠の番号 */; whole?: JtdxBlocks /* 【追加 0.18231】流す前の文章 (先頭の枠だけ) */; chain?: number[] /* 【追加 0.18231】流れた先の枠の番号 (先頭の枠だけ) */; }   // 【変更 0.1023】anchors: 文字の中の目印の枠の番号 (目印の順)

/* 【追加 0.1024】ページの背景。color: '#rrggbb'、pic: 用紙いっぱいに伸ばす絵 */
export interface JtdxBackground { color: string | null; pic: { mime: string; data: Uint8Array } | null; }

// ---- Rust (jtdx.rs) の JSON を物にする
/* 組み立ての JSON: p 段落・r 表の行・t 表の並び、b ブロック (段落は番号 × 2、表は番号 × 2 + 1)、tab タブの間隔、lm LineMark、cols 段数の印 */
interface Graph { p: (Omit<JtdxPara, 'rule'> & { rule?: number | null })[]; r: (Omit<JtdxRow, 'cells'> & { cells: (Omit<JtdxCell, 'paragraphs'> & { paragraphs: number[] })[] })[];
  t: (Omit<JtdxTable, 'rows' | 'width'> & { rows: number[]; width: number | null })[]; b: number[]; tab: number | null; lm?: boolean; pm?: number; pit?: [number, number, number?][]; cols?: number; sc?: [number, number][]; pgs?: number[]; sgs?: number[]; tk?: number; }
// 段落の rule (罫線の行) と行のセルの paragraphs (段落) は同じ物を指し合うので、番号から物につなぎ直す。表の幅の null は NaN (値の無い 8F の行)
function blocksOf(g: Graph | null): JtdxBlocks {
  if (!g) return [] as unknown as JtdxBlocks;
  const paras = g.p as unknown as JtdxPara[], rows = g.r as unknown as JtdxRow[];
  for (const r of g.r) for (const c of r.cells) (c as unknown as JtdxCell).paragraphs = c.paragraphs.map(i => paras[i]);
  for (const p of g.p) if (typeof p.rule === 'number') (p as unknown as JtdxPara).rule = rows[p.rule];
  const tables = g.t.map(t => Object.assign(t, { rows: t.rows.map(i => rows[i]), width: t.width ?? NaN }) as unknown as JtdxTable);
  const out = g.b.map(v => (v & 1 ? tables[v >> 1] : paras[v >> 1])) as JtdxBlocks;
  if (g.cols !== undefined) out.colsMark = g.cols;   // 鍵の順は前の TS のとおり (段数は組み立ての途中で付く)
  out.tabMm = g.tab;
  if (g.lm) out.lineMark = true;
  if (g.pm !== undefined) out.pageMark = g.pm;
  if (g.pit) out.pitches = g.pit;
  if (g.pgs) out.pageStyles = g.pgs;
  if (g.sgs) out.pageSegs = g.sgs;
  if (g.tk) out.tailKeep = true;   // 【追加 0.13211】
  if (g.sc) out.secCols = g.sc;   // 【追加 0.12851】段組の区間の始まりと終わり [ブロックの番号, 段の数]
  return out;
}
/* 【追加 0.12801】2 点を結ぶ線 1 本: [始点のブロック, 行 (段落は -1), 終点のブロック, 行, 始点の高さ, 終点の高さ, 始点の横, 終点の横, 向き, 線の種類, 色]。
 *  高さは 1 = 行の中央・2 = 行の上端。横は罫線の格子の単位。型 1 (直線) の向きは 0・2 が左上から右下、1・3 が左下から右上。
 *  【追加 0.18121】型 2 (かぎ・中かっこ) は後ろに [形 (0 角の丸いかぎ・1 中かっこ・2 突き出し位置の指定), 突き出し位置] が付き、向きは 0「(」・2「)」・1 上向き・3 下向き */
export type JtdxLine = [number, number, number, number, number, number, number, number, number, number, string | null, number?, number?];
/* /DocumentText と /DocumentTextPositionTables → 2 点を結ぶ線の一覧 */
function lines(dt: Uint8Array, tables: Uint8Array): JtdxLine[] {
  return (jtdxJson(11, dt, tables) as JtdxLine[] | null) ?? [];
}
// Jtd.parse にそのまま渡せる一続きの DocumentText。ブロック格納庫として読めないときは元のバイト列を返す
const normalize = jtdxNormalize;
/* /DocumentText (と /LineMark・/PageMark) → ブロック列。ブロック格納庫として読めなければ null */
function parseBlocks(dt: Uint8Array, lineMark?: Uint8Array | null, pageMark?: Uint8Array | null): JtdxBlocks | null {
  const g = jtdxJson(1, dt, lineMark, pageMark) as Graph | null;
  return g ? blocksOf(g) : null;
}
/* /DocumentViewStyles → 用紙・余白・字数・行数・段組・柱。読めなければ null */
function pageSetup(b: Uint8Array | null): JtdxPageSetup | null {
  return b ? jtdxJson(2, b) as JtdxPageSetup | null : null;
}
/* 【追加 0.12211】/PageLayoutStyle → 用紙のスタイルの表 (番号 → 用紙の設定)。view: /DocumentViewStyles、header: /PageLayoutStyleHeader */
function pageStyles(view: Uint8Array | null | undefined, b: Uint8Array | null | undefined, header: Uint8Array | null | undefined): Map<number, JtdxPageSetup> {
  const list = (jtdxJson(10, view, b, header) as [number, JtdxPageSetup][] | null) ?? [];
  for (const [, s] of list) for (const h of s.headers) if (h.blocks) h.blocks = blocksOf(h.blocks as unknown as Graph);
  return new Map(list);
}
/* /Header → 柱の中身 (サブの番号 → ブロック列) */
function headerTexts(b: Uint8Array | null | undefined): Map<number, JtdxBlocks> {
  return new Map(((jtdxJson(3, b) as [number, Graph][] | null) ?? []).map(([id, g]) => [id, blocksOf(g)]));
}
/* /Frame → 枠の並び */
function frames(b: Uint8Array | null | undefined): JtdxFrame[] {
  return (jtdxJson(4, b) as JtdxFrame[] | null) ?? [];
}
/* /Footnote → 脚注ごとに { marker: 番号, blocks: 番号を除いた段落 } */
function footnotes(b: Uint8Array | null | undefined): { marker: string; blocks: JtdxBlocks }[] {
  return ((jtdxJson(5, b) as [string, Graph][] | null) ?? []).map(([marker, g]) => ({ marker, blocks: blocksOf(g) }));
}
/* /HtmlAdditionalData → ページの背景 (色か、用紙いっぱいの絵)。無ければ null */
function background(b: Uint8Array | null | undefined): JtdxBackground | null {
  const r = jtdxJson(6, b) as { color: string | null; pic: { mime: string; at: number; len: number } | null } | null;
  if (!r || !b) return null;
  return { color: r.color, pic: r.pic ? { mime: r.pic.mime, data: b.slice(r.pic.at, r.pic.at + r.pic.len) } : null };
}
/* /LayoutBoxText・/LayoutBox・/Frame → 文字枠の並び */
function textBoxes(text: Uint8Array | null | undefined, style: Uint8Array | null | undefined, frameBytes: Uint8Array | null | undefined): JtdxTextBox[] {
  return ((jtdxJson(7, text, style, frameBytes) as (Omit<JtdxTextBox, 'blocks'> & { blocks: Graph | null })[] | null) ?? []).map(x => Object.assign(x, { blocks: blocksOf(x.blocks) }));
}
/* /Font → 書体の表 (番号 → 書体名) */
function fonts(b: Uint8Array | null | undefined): Map<number, string> {
  return new Map((jtdxJson(8, b) as [number, string][] | null) ?? []);
}
/* 【追加 0.12111】/TextLayoutStyle → 段落スタイルの表 (番号 → スタイル) */
function styles(b: Uint8Array | null | undefined): Map<number, JtdxStyle> {
  return new Map(((jtdxJson(9, b) as JtdxStyle[] | null) ?? []).map(s => [s.n, s]));
}
// 【変更 0.1734】即時関数 (export const JtdX = (() => { … return { … }; })()) をやめ、中の関数をモジュールの直下に置いた
// 【変更 0.9861】mergeCells (セルの縦の結合) は jtdx.rs の中だけで使うので外した (試験は tests/unit/ref/jtdx-ts.ts の mergeCells で確かめる)
/* 【追加 0.10731】readJtd の書式付きの本文 (jtd_read.rs が 1 つの JSON にしたもの) の組み立てを物にする。bg: /HtmlAdditionalData (背景の絵を写す元)。
 *  鍵の並びは 0.10652 までの readJtd と同じ (blocks・page・fonts・textBoxes・background・footnotes・枠の番号) */
function formattedOf(f: Record<string, unknown> & { blocks: Graph }, bg: Uint8Array | null | undefined): unknown {
  const x = f as Record<string, any>;   // JSON の形はこの関数の中だけ
  x.blocks = blocksOf(f.blocks);
  if (x.page) for (const hd of x.page.headers) if ('blocks' in hd) hd.blocks = blocksOf(hd.blocks);
  x.fonts = new Map(x.fonts);
  if (x.textBoxes) for (const b of x.textBoxes) b.blocks = blocksOf(b.blocks);
  if ('background' in x) { const r = x.background; x.background = r && bg ? { color: r.color, pic: r.pic ? { mime: r.pic.mime, data: bg.slice(r.pic.at, r.pic.at + r.pic.len) } : null } : null; }
  if (x.footnotes) x.footnotes = x.footnotes.map(([marker, g]: [string, Graph]) => ({ marker, blocks: blocksOf(g) }));
  return x;
}
export const JtdX = { lines, normalize, parseBlocks, pageSetup, pageStyles, fonts, styles, headerTexts, frames, textBoxes, background, footnotes, formattedOf };   // 【変更 0.10731】formattedOf   // 【変更 0.1024】background (0.1025 footnotes、0.1026 mergeCells)   // 【変更 0.267】pageNumberFormat (0.1019 headerTexts に替えた)
