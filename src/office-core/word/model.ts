// 【追加 0.442】Word 文書の模型の型。DOC (doc) が作り、RTF (rtf) も同じ形で作る。描くのは doc の renderDoc。
// 0.441 までは 09-doc.ts の中にあり、RTF は型のために DOC の読み取りを import していた。型の中身は変えずに移した。
import type { DocShape } from './rtf-shape';
/* 文字の書式 (u は下線の種類、va は上付き 1・下付き 2、pic は図の位置、istdC は文字スタイル) */
export interface DocChp {
  b: boolean; i: boolean; u: number; strike: boolean; sz: number; color: string | null; hl: string | null; va: number; vanish: boolean;
  fA: string | null; fE: string | null; spec: boolean; pic: number | null; istdC: number;
  /* 【追加 0.3524】記号 (sprmCSymbol): 書体の名前と文字の番号 (Symbol・Wingdings は私用領域 F0xx) */
  symF?: string | null; sym?: number;
  /* 【追加 0.3527】変更履歴で削除した文字 (sprmCFRMarkDel)。訂正後の本文を出すので描かない */
  del?: boolean;
  /* 【追加 0.13011】浮き出し・浮き彫り、影付き、中抜き、小型英大文字、すべて大文字 */
  emboss?: boolean; shadow?: boolean; outline?: boolean; smallCaps?: boolean; caps?: boolean;
  /* 【追加 0.3532】傍点 (sprmCKcd。1 点・2 ゴマ・3 丸・4 下の点)、文字の幅の倍率 (%)、文字間隔 (twip)、二重取り消し線、囲み線、網掛けの色、
   * 縦中横 (tny)・割注 (warichu。bracket は括弧の種類 1 () 2 [] 3 <> 4 {}) */
  kcd?: number; scale?: number; spc?: number; dstrike?: boolean; cbrc?: DocBrc | null; cshd?: string | null;
  tny?: boolean; warichu?: boolean; bracket?: number;
}
/* 段落の書式 (長さは twip。tdef・shd80・shd は行の書式の位置 [始め, 終わり]) */
export interface DocPap {
  istd: number; jc?: number; indL?: number; indR?: number; indF?: number; spB?: number; spA?: number; line?: number; mult?: boolean;
  inTable?: boolean; ttp?: boolean; itap?: number; innerCell?: boolean; innerTtp?: boolean; pbb?: boolean;
  tdef?: number[]; rowH?: number; shd80?: number[]; shd?: number[]; pshd?: string | null;
  /* 【追加 0.3526】表全体の罫線 (sprmTTableBorders・80)・セルの範囲の罫線 (sprmTSetBrc・80。[始め, 終わり, 8 は Brc・4 は Brc80])・表の揃え */
  tbrc?: number[]; tbrc80?: number[]; tsetbrc?: number[][]; tjc?: number;
  /* 【追加 0.3529】箇条書き・段落番号 (sprmPIlfo: 1 からの LFO の番号、sprmPIlvl: 段) */
  ilfo?: number; ilvl?: number;
  /* 【追加】Word 6.0 / 95 の自動の番号 (sprm 12 の ANLD の範囲、sprm 13 の段) */
  anld?: number[]; nlvl?: number;
  /* 【追加】タブ位置の変更 (スタイルから順に。d 消す位置、a [位置 twip, TBD])。w6tb: Word 6.0 / 95 の表の罫線の指定がある */
  tabs?: { d: number[]; a: [number, number][] }[]; w6tb?: boolean;
}
/* セクション (用紙。cpEnd は終わりの文字の位置、pitch は行送り pt) */
export interface DocSect {
  cpEnd: number; pgW: number; pgH: number; mT: number; mB: number; mL: number; mR: number; cols: number; pitch: number | null;
  vertical?: boolean; pitchRaw?: number; clm?: number;
  /* 【追加 0.3531】ヘッダー・フッター (奇数ページ = 普通の、先頭ページ)、先頭ページを別にする印、用紙の端からの位置 (twip) */
  hdr?: DocPara[] | null; ftr?: DocPara[] | null; hdrFirst?: DocPara[] | null; ftrFirst?: DocPara[] | null;
  titlePg?: boolean; hdrTop?: number; ftrBottom?: number;
  /* 【追加】始め方 (sprmSBkc。0 = 改ページしない) */
  bkc?: number;
}
/* 【追加 0.405】読み終えた図 (RTF。url が無ければ表示できない形式。w・h は px) */
export interface DocImg { url: string | null; kind: string; w: number; h: number;
  /* 【追加 0.803】切り抜き (px。w・h は切り抜く前の大きさ。正は内へ切る、負は外に余白) */
  crop?: { l: number; t: number; r: number; b: number }; }
/* 段落の中身 1 つ (文字・図・脚注の参照・改ページ・改行のどれか) 【変更 0.405】img (RTF の図) */
export interface DocItem { lw?: [number, number]; cmt?: number; pageNo?: boolean; text?: string; R?: DocChp; ruby?: string; encl?: string; pic?: number; img?: DocImg; shapes?: DocShape[]; note?: number; page?: boolean; br?: boolean; col?: boolean; }   // 【追加 0.3534】cmt: コメントの番号 (1 始まり)   // 【追加】lw: 番号の箱の幅と本文との間 (twip)   // 【追加 0.3531】pageNo: ページ番号 (PAGE の欄)   // 【追加 0.3525】ruby: ルビ、encl: 囲い文字の囲み (EQ の欄)   // 【追加 0.803】col: 段区切り (次の段へ)   // 【変更 0.417】shapes (RTF の図形)
export interface DocPara { P: DocPap; items: DocItem[]; }   // 段落 1 つ
/* 罫線 (w は 1/8 pt、type 0 は無し・3 は二重、ico は色の番号。【追加 0.405】color は RTF の色) */
export interface DocBrc { w: number; type: number; ico: number; color?: string | null; }
export interface DocTapCell {   // 表のセル 1 つの設定
  w: number; merged: boolean; first: boolean; vmerge: boolean; vrestart: boolean; valign: number; vertical: boolean;
  btlr?: boolean;   // 【追加 0.1119】下から上へ読む縦書き (ODF 1.4 の writing-mode="bt-lr"、Word の btLr)
  brc: { t: DocBrc; l: DocBrc; b: DocBrc; r: DocBrc } | null; shd?: string;
}
/* 表の行の書式 */
export interface DocTap { left?: number; cells?: DocTapCell[]; rowH: number; tb?: DocTableBrc | null; jc?: number; bare?: boolean; }   // 【追加 0.3526】tb・jc
/* 【追加 0.3526】表全体の罫線: 外の上・左・下・右と、内の横・縦 (セルが罫線を持たないときに使う) */
export interface DocTableBrc { t: DocBrc | null; l: DocBrc | null; b: DocBrc | null; r: DocBrc | null; h: DocBrc | null; v: DocBrc | null; }
/* 本文の並び (段落か、表の行) */
export interface DocBlock { para?: DocPara; cpEnd?: number; row?: boolean; cells?: DocPara[][]; tap?: DocTap | null; }
/* readDoc の結果 */
export interface DocModel { comments?: { author: string; initials: string; text: string }[]; blocks: DocBlock[]; sects: DocSect[]; notes: string[]; txbx: string[]; data: Uint8Array | null; mainLen: number; word6?: boolean; }   // 【変更 0.1084】word6: Word 6.0 / 95 の文書
