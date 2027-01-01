import { OOXML_LIB_PRECOUNT_BYTES, SHEET_COLS, SHEET_LINKS, SHEET_ROWS, XLSX_SHEET_PIECE_CHARS, XLSX_SHEET_SPLIT_BYTES } from '../../common/limits';   // 【変更 0.516】上限は台帳から
import { OfficeError, ooxmlAll, ooxmlAttr, makeMedia, ooxmlNum, readRels, relOfType, relsFromText, relsPathFor, ooxmlRelId } from '../common/prelude';
import type { XlCfRaw } from './xlsx-cf';
import { kernelsText, takeF64, takeResult, utf16Bytes, withKernels } from '../../common/wasm/kernels';   // 【追加 0.9914】
import { xmlHeadEncoding } from '../../common/text/encoding';   // 【追加 0.12244】
import { NumFmt } from '../common/numfmt';
import type { OfficeMedia, OfficeMediaRef, OfficeRel, OfficeTheme, OfficeUrls, OfficeZip } from '../common/prelude';
import type { DmlCtx } from '../dml/render';
import type { OdfChart } from '../odf/chart';
import { chartRelId, readDmlChart } from '../dml/chart';
// 【追加 0.185】書式の処理で例外が出ても、そのセルを書式なしで出して表の描画を続ける
export function safeFormat(v: unknown, fmt: string, o?: { width?: number; date1904?: boolean }) {
  try { return NumFmt.format(v, fmt, o); } catch {
    try { return { text: typeof v === 'number' ? NumFmt.general(v, o?.width) : String(v), color: null }; } catch { return { text: String(v), color: null }; }
  }
}
/* 【追加 0.3483】ブックの中へのリンクの場所 ("'シート 1'!B3"・"Sheet2!A1:C4"・"Sheet2") を、シートの名前とセル (行・列。無ければ null) にする */
export function sheetLinkTarget(loc: string): { sheet: string | null; r: number; c: number } | null {
  const t = loc.trim();
  if (!t) return null;
  const bang = t.lastIndexOf('!');
  let sheet: string | null = null, cell = t;
  if (bang >= 0) {
    sheet = t.slice(0, bang); cell = t.slice(bang + 1);
    if (/^'.*'$/.test(sheet)) sheet = sheet.slice(1, -1).replaceAll('\'\'', "'");
  }
  const m = /^\$?([A-Za-z]{1,3})\$?(\d+)(?::|$)/.exec(cell);
  if (!m) return bang >= 0 ? { sheet, r: 0, c: 0 } : { sheet: t.replace(/^'(.*)'$/, '$1').replaceAll('\'\'', "'"), r: 0, c: 0 };   // シートの名前だけ (名前の付いた範囲もここ)
  let c = 0;
  for (const ch of m[1].toUpperCase()) c = c * 26 + ch.charCodeAt(0) - 64;
  return { sheet, r: Number(m[2]), c };
}
// 【追加 0.3481】本文で探す・比べ合わせ (common/office-text の xlsxBook) が、数値のセルを表示と同じ文字にするのに使う (OOXML を OSS と比べた結果_20261212 の I3)
export function cellNumberText(v: number, numFmtId: number, custom: Map<number, string>, date1904: boolean): string | null {
  const t = safeFormat(v, NumFmt.codeFor(numFmtId, custom), { date1904 }).text;
  return t === '' ? null : t;
}
// -------------------------------------------------------------------------------------------------
// Excel ブック (xlsx / xlsm / xltx) を読む
//
// 読み取った結果は .xls (BIFF8) と同じ形 (ブックの模型) にそろえ、表の
// 描画 (SheetView) は形式を問わず 1 つで済ませる。
//   wb.sheets[i] = { name, state, kind, load() → シートの模型 }
//   wb.xfs[i]    = { font, fill, border, align, fmt }  (セルの s が指す書式)
// -------------------------------------------------------------------------------------------------
// 【追加 0.320】ブックの模型の型 (.xlsx・.xls・CSV のどれを読んでもこの形にそろえる。SheetView が描く)
export interface XlFont { name: string | null; nameEa?: string | null; sz: number | null; b: boolean; i: boolean; u: string | null; strike: boolean; color: string | null; va: string | null; xs?: number; }   // 【追加 0.18001】xs: 字の横の伸び (縦に対する比。無ければ 1)

export interface XlBorderSide { style: string; color: string; }   // 罫線の 1 辺
/* 【変更 0.3483】up: 左下から右上への斜線、down: 左上から右下への斜線 (無ければ省く。OOXML を OSS と比べた結果_20261212 の I5) */
export interface XlBorder { l: XlBorderSide | null; r: XlBorderSide | null; t: XlBorderSide | null; b: XlBorderSide | null; up?: XlBorderSide | null; down?: XlBorderSide | null; }
export interface XlAlign { h: string | null; v: string | null; wrap: boolean; indent: number; rot: number; shrink: boolean; across?: boolean; span?: number; lh?: number; padL?: number; padT?: number; }   // セルの文字の配置
/* セルの書式 (fill は塗りの色) */
export interface XlXf { font: XlFont | null; fill: string | null; border: XlBorder | null; align: XlAlign | null; fmt: string; }
/* 書式付き文字の 1 区切り */
export interface XlRun { text: string; font: XlFont | null; fontEl?: Element | null; }
/* セル。t: s 文字 / n 数 / b 真偽 / e エラー。s は wb.xfs の番号 */
export interface XlCell { v: string | number | boolean | null; t: string; s: number; rich: XlRun[] | null; f?: string; }   // 【変更 0.614】f: 数式の文字 (ods。セルの上に置くと出る)
export interface XlRow { ht: number | null; hidden: boolean; s: number | null; cells: Map<number, XlCell>; }   // 行 1 つ
export interface XlCol { min: number; max: number; width: number | null; hidden: boolean; s: number; }   // 列の設定 1 つ (min〜max の列)
/* 範囲 (1 始まりの行・列) */
export interface XlRange { r1: number; c1: number; r2: number; c2: number; }
interface XlAnchorPos { c: number; cOff: number; r: number; rOff: number; cFrac?: number; rFrac?: number; }   // cFrac・rFrac: ずれを列の幅・行の高さに対する割合で持つ (BIFF5 の図形)   // 図を留める位置 (列・行と、そこからのずれ)
/* シートの図 (位置はセルの番地 + EMU のずれ。tree は描く図の要素の木の字 [prelude.ts の elTree と同じ形]、ctx は Dml.renderTree に渡すもの) */
export interface XlDrawing {
  kind: string; from: XlAnchorPos | null; to: XlAnchorPos | null;
  ext: { cx: number; cy: number } | null; pos: { x: number; y: number } | null; tree?: string; ctx?: DmlCtx;   // 【変更 0.10672】0.10671 までは node (要素)
  pic?: OfficeMediaRef;   // 【追加 0.614】画像そのもの (ods の draw:image)。あれば Dml を通さずに箱いっぱいに置く
  chart?: OdfChart;       // グラフ (1-2-3)。箱の大きさで描く
  button?: boolean;       // 【追加 0.18001】text を押しボタンの見た目で出す (三四郎。押せない)
  text?: string;          // 【追加 0.13541】文字の枠 (三四郎の貼り付けた文字の枠、出せない物の名前)
  behind?: boolean;   // 【追加 0.13541】セルの後ろに置く
  box?: XlTextBox;   // 【追加 0.13541】文字の枠の書式 (あれば白地と枠線を付けない)
  line?: XlLine;   // 【追加 0.13301】表の上の 2 点を結ぶ直線 (三四郎)。from・to は 2 点を囲む範囲
  diag?: { style: number; color: string; up?: boolean; ends?: [number, number, number, number]; pts?: [number, number][]; arrow?: number };   // pts: 折れ線の点 (箱の中の割合)   // up: 左下から右上へ。ends: 始点と終点が箱のどの角か (x0, y0, x1, y1 が 0 か 1)。arrow: 矢印 (1 始点、2 終点)   // from から to への直線 (1-2-3 の図形)
}
export interface XlTextStyle { sz?: number; b?: boolean; i?: boolean; font?: string; color?: string; }   // 文字の枠の中の字の見た目
export interface XlTextBox extends XlTextStyle { fill?: string;
  runs?: (XlTextStyle & { text: string })[];   // 【追加 0.14351】途中で見た目の変わる文字
  line?: string | { add: number };   // 【追加 0.14351】行の送り。文字列は CSS の line-height、add は「字の大きさ + add px」
  pad?: [number, number, number, number];
  border?: string; radius?: string; center?: boolean;
  oneLine?: boolean; }   // 1 行分の高さしか無い枠は折り返さない (1-2-3 の図形)   // 枠線 (CSS)・角の丸み・字を中央に (1-2-3 の図形)   // 【追加 0.13871】内側の余白 (上・下・左・右、0.01 mm)
/* 【追加 0.13301】直線。点は [列の左の境目, 行の上の境目, 列の幅の半分だけ右へ, 行の高さの半分だけ下へ]。style: 線の種類 (1 細・2 中・3 太・4 破線・7 二重) */
export interface XlLine { a: [number, number, boolean, boolean]; b: [number, number, boolean, boolean]; style: number; color: string; }
export interface XlSheet {   // シート 1 枚
  rows: Map<number, XlRow>; cols: XlCol[]; merges: XlRange[]; links: Map<string, string>; drawings: XlDrawing[];
  freeze: { rows: number; cols: number } | null; showGrid: boolean; showZeros: boolean;
  defRowHt: number | null; defColW: number | null; baseColW: number; zeroHeight: boolean;
  /* 【追加 0.781】広い範囲のリンク (セルごとに並べない。表が描くときに範囲で引く) */
  linkRanges?: { r1: number; c1: number; r2: number; c2: number; url: string }[];
  /* 【追加 0.3534】セルのメモ (コメント)。鍵は「行,列」(1 始まり) */
  notes?: Map<string, { author: string; text: string }>;
  /* 【追加 0.818】行を 1 行ずつ持たない、高さ・非表示だけの続いた行 (r1〜r2)。rows に無い行に使う (ods の大きな繰り返し) */
  rowRuns?: { r1: number; r2: number; ht: number | null; hidden: boolean }[];
  condFmt?: XlCfRaw[];   // 【追加 0.14011】条件付き書式 (xlsx。判定は xlsx-cf.ts)
  paper?: XlPaper;   // 【追加 0.14351】ファイルに保存された用紙 (三四郎)。印刷に使う
}
export interface XlPaper { w: number; h: number; margin: [number, number, number, number] }   // 向きを当てた後の幅と高さ、余白 上・下・左・右 (mm)
export interface XlSheetEntry { name: string; state: string; kind: string; load: (() => Promise<XlSheet>) | null; chart?: (() => Promise<OdfChart | null>) | null; }   // 【変更 0.961】chart: グラフシートのグラフ
export interface XlWorkbook {   // ブックの全体
  format: string; date1904: boolean; sheets: XlSheetEntry[]; active: number; xfs: XlXf[];
  /* 【追加 0.1081】既定のパスワードで暗号化を解いて読んだ (xls) */
  decrypted?: boolean;
  fitGeneral?: boolean;   // 【追加 0.11991】書式の無い数を、列の幅に入るまで丸める (三四郎。【追加 0.12641】Lotus 1-2-3 も)
  biff5?: boolean;   // 【追加 0.1083】Excel 5.0 / 95 のブック
  defaultFont: { name: string; sz: number }; theme?: OfficeTheme;
}
/* 共有文字列 1 つ (書式付きなら runs に分けて持つ) */
export interface XlRichText { text: string; runs?: XlRun[]; }
/* 書式の表 (readXlsxStyles の結果。indexed はブックの色番号表) */
export interface XlStyles { xfs: XlXf[]; defaultFont: { name: string; sz: number }; indexed: (string | null)[] | null; }
export function colName(c: number) {   // 列の番号 (1 から) を列の名前 (A・B・…・AA) にする
  let s = '';
  while (c > 0) { const m = (c - 1) % 26; s = String.fromCharCode(65 + m) + s; c = Math.floor((c - 1) / 26); }
  return s;
}

// ---- ブックの全体 (【変更 0.9914】rust/kernels/src/xlsx.rs の xlsx_book に移した) ------------------------------------------
// workbook.xml (シートの一覧・日付の基準・開くシート)・書式 (書体・塗り・罫線・揃え・表示形式)・共有文字列 (書式付き文字)・テーマは部品が読み、
// JSON で返す。ここは ZIP から部品の文字を出し、JSON を物にするだけ (組み込みの表示形式の文字は NumFmt.codeFor)。0.9913 までの TypeScript は
// tests/unit/ref/xlsx-ts.ts。部品の文字を先にまとめて出すので、壊れた XML と大きすぎる・暗号化された部品が重なったときに先に出る知らせだけが
// 0.9913 までと違うことがある (どちらも OfficeError)
type RawXf = [number | null, string | null, number | null, XlAlign | null, string | number] | null;
interface RawBook {   // 部品の返すブック
  date1904: boolean; active: number; sheets: [string, string, string, string | null][]; theme: OfficeTheme;
  fonts: XlFont[]; indexed: (string | null)[] | null; defaultFont: { name: string; sz: number }; borders: XlBorder[]; xfs: RawXf[];
  sst: [string, [string, number | null][]?][];
}
interface BookSrc { wb: string; part: string; rels: string | null; relsName: string; theme: [string, string | null] | null; sst: [string, string | null] | null; styles: [string, string | null] | null }   // 部品に渡すブックの XML
function readBook(src: BookSrc): RawBook {   // ブックの XML (workbook・関係・テーマ・共有文字列・書式) を部品 (xlsx_book) で読む。壊れていればその部品の名前を出して失敗にする
  return withKernels((k, put) => {
    const at = (t: string | null | undefined) => t ? put(utf16Bytes(t)).ptr : 0;   // 文字を UTF-16 で部品のメモリーに置く (無ければ 0)
    const len = (t: string | null | undefined) => t ? t.length : 0;   // 文字の長さ (無ければ 0)
    const th = src.theme?.[1], ss = src.sst?.[1], sy = src.styles?.[1];
    const has = (th != null ? 1 : 0) | (ss != null ? 2 : 0) | (sy != null ? 4 : 0) | (src.rels !== null ? 8 : 0);
    const rc = k.xlsx_book(at(src.wb), len(src.wb), at(src.rels), len(src.rels), at(src.part), len(src.part), at(th), len(th), at(ss), len(ss), at(sy), len(sy), has);
    const name = rc === -1 ? src.part : rc === -2 ? src.relsName : rc === -3 ? src.theme?.[0] : rc === -4 ? src.sst?.[0] : src.styles?.[0];
    if (rc < 0) throw new OfficeError(name + ' を読めませんでした (XML として壊れています)。');
    return JSON.parse(new TextDecoder().decode(takeResult(k))) as RawBook;
  });
}
/* 部品の返した書式を物にする (書体・罫線は同じ番号のものを同じ物で持つ) */
function stylesOf(raw: RawBook): XlStyles {
  const xfs = raw.xfs.map((x): XlXf => x ? {
    font: x[0] === null ? null : raw.fonts[x[0]], fill: x[1], border: x[2] === null ? null : raw.borders[x[2]], align: x[3],
    fmt: typeof x[4] === 'number' ? NumFmt.codeFor(x[4], null) : x[4]
  } : defaultXf());
  return { xfs, defaultFont: raw.defaultFont, indexed: raw.indexed };
}
// Excel のブック (xlsx・xlsm) を読む。workbook.xml・書式・共有文字列・テーマを読み、シートの一覧を作る (シートの中身は readXlsxSheet)
export async function readXlsx(z: OfficeZip, info: { urls: OfficeUrls }): Promise<XlWorkbook> {
  const rootRels = await readRels(z, '');
  const off = relOfType(rootRels, 'officeDocument');
  const wbPart = off ? off.target : 'xl/workbook.xml';
  const wb = await z.text(wbPart);
  if (wb === null) throw new OfficeError('ブックの本体 (workbook.xml) が見つかりませんでした。');
  const relsName = relsPathFor(wbPart);
  const rels = await z.text(relsName);
  // 関係が壊れていれば、部品は出さずにブックの読みに任せる (workbook.xml が壊れていればそちらを知らせる。0.9913 までと同じ順)
  let wbRels = new Map<string, OfficeRel>();
  if (rels !== null) { try { wbRels = relsFromText(rels, wbPart, relsName); } catch (e) { if (!(e instanceof OfficeError)) throw e; } }
  const part = async (type: string): Promise<[string, string | null] | null> => {   // 関係の種類から部品の場所と中身を読む
    const r = relOfType(wbRels, type);
    return r ? [r.target, await z.text(r.target)] : null;
  };
  const stylesPart = await part('styles');
  const raw = readBook({ wb, part: wbPart, rels, relsName, theme: await part('theme'), sst: await part('sharedStrings'), styles: stylesPart });
  const theme = raw.theme, date1904 = raw.date1904;
  const styles = stylesOf(raw);
  const sst: XlRichText[] = raw.sst.map(([text, runs]) => runs ? { text, runs: runs.map(([t, f]) => ({ text: t, font: f === null ? null : raw.fonts[f] })) } : { text });
  const media = makeMedia(z, info.urls);
  const sheets: XlSheetEntry[] = raw.sheets.map(([name, state, kind, part]) => ({
    name, state, kind,
    load: kind === 'sheet' && part ? async () => {
      const bytes = await z.bytes(part);   // 【変更 0.14101】展開は 1 回だけ (行の読みと条件付き書式で使う)
      const sh = await readXlsxSheet(z, part, sst, theme, styles, media, date1904, bytes);
      const cf = await readCondFormat(z, part, stylesPart, theme, styles, bytes);
      if (cf.length) sh.condFmt = cf;
      return sh;
    } : null,
    chart: kind === 'chart' && part ? () => readChartSheet(z, part, theme, date1904) : null
  }));
  if (!sheets.length) throw new OfficeError('シートが 1 枚もありませんでした。');
  return { format: 'xlsx', date1904, sheets, active: raw.active, xfs: styles.xfs, defaultFont: styles.defaultFont, theme };
}

/*
 * 【追加 0.5181】開いて最初に出すシート (readXlsx と同じ選び方: activeTab、見えていなければ最初の見えるシート) の、値のあるセル
 * (<v> と <is>) の数。シートの XML が OOXML_LIB_PRECOUNT_BYTES より小さければ数えずに 0。表示用ライブラリの上限を超えるかを、ライブラリに
 * 渡す前に見るため (超える xlsx はライブラリが 80 万セルで 4 秒ほど読んでから断っていた)。値のあるセルの数は、ライブラリが数えるセルの数より
 * 多くならない (下から見積もる) ので、これが上限を超えればライブラリは必ず断る
 */
export async function xlsxFirstSheetValues(z: OfficeZip, wbPart: string, wbDoc: Document): Promise<number> {
  const rels = await readRels(z, wbPart);
  const list = ooxmlAll(wbDoc, 'sheet').map(sh => { const id = ooxmlRelId(sh); return { state: ooxmlAttr(sh, 'state') || 'visible', rel: id ? rels.get(id) : undefined }; });
  let active = ooxmlNum(ooxmlAttr(ooxmlAll(wbDoc, 'workbookView')[0], 'activeTab'), 0);
  if (!list[active] || list[active].state !== 'visible') active = Math.max(0, list.findIndex(s => s.state === 'visible'));
  const r = list[active]?.rel;
  if (!r || r.external || r.type !== 'worksheet' || z.size(r.target) < OOXML_LIB_PRECOUNT_BYTES) return 0;
  const u8 = await z.bytes(r.target);
  return u8 ? countValueCells(u8) : 0;
}
/* 【追加 0.5181】シートの XML (バイト列) の '<v>' と '<is>' の数 (値のあるセルの数) */
export function countValueCells(u8: Uint8Array): number {
  let n = 0;
  // 【変更 0.12244】「<」は続けてなめて探す (結果は同じ)。0.12243 までは「<」ごとに indexOf を呼び直していて、6,000 万バイトのシートで約 0.3 秒かかった
  for (let i = 0, e = u8.length - 3; i < e; i++) {
    if (u8[i] !== 0x3C) continue;
    const a = u8[i + 1], b = u8[i + 2];
    if ((a === 0x76 && b === 0x3E) || (a === 0x69 && b === 0x73 && u8[i + 3] === 0x3E)) n++;
  }
  return n;
}
// 【変更 0.9914】試験のため export。書式の XML (styles.xml の文字。null なら無い) を部品 (xlsx.rs) で読む。theme はテーマの XML の文字
export function readXlsxStyles(text: string | null, theme: string | null = null): XlStyles {
  return stylesOf(readBook({ wb: '<workbook/>', part: 'xl/workbook.xml', rels: null, relsName: '', theme: theme === null ? null : ['theme', theme], sst: null, styles: text === null ? null : ['styles', text] }));
}
export function defaultXf(): XlXf {   // 書式の指定が無いセルの書式 (表示形式は General)
  return { font: null, fill: null, border: null, align: null, fmt: 'General' };
}

// ---- シートの中身 (【変更 0.9915】rust/kernels/src/xlsx.rs の xlsx_sheet に移した) --------------------------------------------
// 行・セル・列・結合・リンク・表示・セルの中の書式付き文字は部品が読み、行とセルは数の並び (OUT_F64)、文字は OUT_TEXT、ほかは JSON で返す。
// ここは、それを模型 (Map) にし、共有文字列を引き、日付のセル (t="d") を JS の Date.parse で通し番号にし (日付の書き方と PC の時刻に
// よるので JS)、図 (readSheetDrawing) を読むだけ。大きなシート (XLSX_SHEET_SPLIT_BYTES 超) は、0.9914 までと同じく行の並びを塊に分けて
// 読む (壊れたシートで読める範囲を同じにするため)。0.9914 までの TypeScript (splitSheetData・scanSheetRows など) は tests/unit/ref/xlsx-ts.ts
interface RawSheet {
  showGrid: boolean; showZeros: boolean; freeze: { rows: number; cols: number } | null; defRowHt: number | null; defColW: number | null; baseColW: number; zeroHeight: boolean;
  cols: XlCol[]; merges: [number, number, number, number][]; urls: string[]; links: number[]; linkRanges: [number, number, number, number, string][] | null;
  drawing: string | null; fonts: XlFont[];
}
const THEME_KEYS = ['lt1', 'dk1', 'lt2', 'dk2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink'];
// シート 1 枚 (part) を読んで XlSheet にする。行・セル・列・結合・リンク・図・枠固定を読み、大きなシートは分けて読む
export async function readXlsxSheet(z: OfficeZip, part: string, sst: XlRichText[], theme: OfficeTheme, styles: XlStyles, media: OfficeMedia, date1904: boolean, pre?: Uint8Array | null): Promise<XlSheet> {   // pre = 展開済みの部品 (呼ぶ側も使うとき)
  const big = z.size(part) > XLSX_SHEET_SPLIT_BYTES;
  // 【変更 0.12244】UTF-8 のシート (ふつうはこれ) はバイトのまま部品に渡し、部品が文字にする (xlsx_sheet8)。0.12243 までは z.text で文字にしてから
  //   1 字ずつ UTF-16 に写していて、20 万行のシートで約 0.9 秒かかった。UTF-16 など別の文字コードの宣言・BOM のあるシートは今までどおり
  //   (バイトを返さない書庫の口 = 試験用の代わりの物 では、今までどおり文字で読む)
  const bytes = pre !== undefined ? pre : await z.bytes(part);
  const enc = bytes ? xmlHeadEncoding(bytes) : null;
  const text = !bytes ? await z.text(part) : enc === null || enc === 'utf-8' ? null : new TextDecoder(enc).decode(bytes);
  if (!bytes && text === null) throw new OfficeError('シートの中身が見つかりませんでした。');
  const relsName = relsPathFor(part);
  const rels = await z.text(relsName);
  const ctx = THEME_KEYS.map(k => theme.colors[k] ?? '').join(',') + '\n' + (styles.indexed ? styles.indexed.map(c => c ?? '').join(',') : '-');
  const sh: XlSheet = {
    rows: new Map(), cols: [], merges: [], links: new Map(), drawings: [], freeze: null,
    showGrid: true, showZeros: true, defRowHt: null, defColW: null, baseColW: 8, zeroHeight: false
  };
  let drawing: string | null = null;
  withKernels((k, put) => {
    const at = (t: string | null) => t ? put(utf16Bytes(t)).ptr : 0;   // 文字を UTF-16 で部品のメモリーに置く (無ければ 0)
    const lim = put(new Uint8Array(new Float64Array([XLSX_SHEET_PIECE_CHARS, SHEET_COLS, SHEET_ROWS, SHEET_LINKS]).buffer));
    const rest = [big ? 1 : 0, at(rels), rels ? rels.length : 0, rels === null ? 0 : 1, at(part), part.length, at(ctx), ctx.length, lim.ptr] as const;
    const rc = text === null ? k.xlsx_sheet8(put(bytes!).ptr, bytes!.length, ...rest) : k.xlsx_sheet(at(text), text.length, ...rest);
    if (rc === -1) throw new OfficeError(part + ' を読めませんでした (XML として壊れています)。');
    if (rc === -2) throw new OfficeError(relsName + ' を読めませんでした (XML として壊れています)。');
    const raw = JSON.parse(new TextDecoder().decode(takeResult(k))) as RawSheet;
    const txt = kernelsText(k), f = takeF64(k);
    sh.showGrid = raw.showGrid; sh.showZeros = raw.showZeros; sh.freeze = raw.freeze; sh.defRowHt = raw.defRowHt; sh.defColW = raw.defColW;
    sh.baseColW = raw.baseColW; sh.zeroHeight = raw.zeroHeight; sh.cols = raw.cols;
    for (const [r1, c1, r2, c2] of raw.merges) sh.merges.push({ r1, c1, r2, c2 });
    const fonts = raw.fonts;
    for (let i = 0; i < f.length;) {
      const r = f[i], rec: XlRow = { ht: Number.isNaN(f[i + 1]) ? null : f[i + 1], hidden: f[i + 2] === 1, s: Number.isNaN(f[i + 3]) ? null : f[i + 3], cells: new Map() };
      const n = f[i + 4];
      i += 5;
      for (let c = 0; c < n; c++, i += 6) {
        const col = f[i], kind = f[i + 1], s = f[i + 2], a = f[i + 3], b = f[i + 4], nr = f[i + 5];
        let v: string | number | boolean | null = null, rich: XlRun[] | null = null, t = 'n';
        if (kind === 0) v = Number.isNaN(a) ? null : a;
        else if (kind === 1) { const e = sst[a]; if (e) { v = e.text; rich = e.runs || null; } t = 's'; }
        else if (kind === 2) {
          v = txt(a, b); t = 's';
          if (nr >= 0) { rich = []; for (let j = 0; j < nr; j++) rich.push({ text: txt(f[i + 6 + j * 3], f[i + 7 + j * 3]), font: f[i + 8 + j * 3] < 0 ? null : fonts[f[i + 8 + j * 3]] }); i += nr * 3; }
        }
        else if (kind === 3) { v = Number.isNaN(a) ? null : a === 1; t = 'b'; }
        else if (kind === 4) { v = a < 0 ? null : txt(a, b); t = 'e'; }
        else if (kind === 5) {
          // ISO 形式の日付 → 通し番号 (ブックの日付の基準 [1900 年 / 1904 年] に合わせる。1900 年基準の 1900-03-01 より前は 1900-02-29 [Excel にだけある日] の扱いに合わせる)
          const vText = a < 0 ? null : txt(a, b);
          const ms = vText !== null ? Date.parse(vText.trim() + (/(?:[zZ]|[+-]\d\d:?\d\d)$/.test(vText.trim()) || !/T/.test(vText) ? '' : 'Z')) : NaN;
          v = !Number.isFinite(ms) ? null : date1904 ? (ms - Date.UTC(1904, 0, 1)) / 86400000
            : (ms - (ms < Date.UTC(1900, 2, 1) ? Date.UTC(1899, 11, 31) : Date.UTC(1899, 11, 30))) / 86400000;
        }
        else t = 's';   // <is> の無い inlineStr
        if (v === null && !s) continue;
        rec.cells.set(col, { v, t, s, rich });
      }
      sh.rows.set(r, rec);
    }
    for (let j = 0; j < raw.links.length; j += 3) sh.links.set(raw.links[j] + ',' + raw.links[j + 1], raw.urls[raw.links[j + 2]]);
    if (raw.linkRanges) sh.linkRanges = raw.linkRanges.map(([r1, c1, r2, c2, url]) => ({ r1, c1, r2, c2, url }));
    drawing = raw.drawing;
  });
  if (drawing !== null) sh.drawings = await readSheetDrawing(z, drawing, theme, media, date1904);   // 【変更 0.964】グラフの日付の項目に 1904 年基準を渡す (0.963 のレビュー F-9)
  return sh;
}

// 【追加 0.14011】条件付き書式 (18.3.1.18)。conditionalFormatting は行の並び (sheetData) の後ろにあるので、根の開きの札と後ろの部分だけを
// 文字にして抜き出し、部品 (xlsx_cf) に渡す (大きなシートをもう 1 度まるごと読まない)。無ければ空
async function readCondFormat(z: OfficeZip, part: string, styles: [string, string | null] | null, theme: OfficeTheme, book: XlStyles, bytes: Uint8Array | null): Promise<XlCfRaw[]> {
  let head: string, tail: string;
  if (bytes) {
    const enc = xmlHeadEncoding(bytes) || 'utf-8';
    const dec = new TextDecoder(enc);
    // UTF-16 は文字にしてから探す。ほかは終わりから「sheetData>」を探し、その後ろだけを文字にする
    if (enc.startsWith('utf-16')) head = tail = dec.decode(bytes);
    else {
      const mark = new TextEncoder().encode('sheetData>');
      let at = bytes.length - mark.length;
      while (at >= 0 && !mark.every((b, i) => bytes[at + i] === b)) at = at > 0 ? bytes.lastIndexOf(mark[0]!, at - 1) : -1;
      head = dec.decode(bytes.subarray(0, 4096));
      tail = dec.decode(bytes.subarray(Math.max(0, at)));
    }
  } else head = tail = (await z.text(part)) || '';
  // 【追加 0.14101】最後の閉じの札の後ろは見ない (閉じの無い開きの札を並べた壊れたファイルで、札ごとに終わりまで探して固まらないように)
  const end = tail.lastIndexOf('conditionalFormatting>');
  if (end < 0) return [];
  tail = tail.slice(0, end + 'conditionalFormatting>'.length);
  const found = tail.match(/<((?:[\w.-]+:)?)conditionalFormatting\b(?:[^>]*?\/>|[\s\S]*?<\/\1conditionalFormatting>)/g);
  const root = /<((?:[\w.-]+:)?worksheet)\b[^>]*>/.exec(head);
  if (!found || !root) return [];
  const xml = root[0] + found.join('') + '</' + root[1] + '>';
  const sy = styles?.[1] || '';
  const ctx = THEME_KEYS.map(k => theme.colors[k] ?? '').join(',') + '\n' + (book.indexed ? book.indexed.map(c => c ?? '').join(',') : '-');
  return withKernels((k, put) => {
    const at = (t: string) => t ? put(utf16Bytes(t)).ptr : 0;
    if (k.xlsx_cf(at(xml), xml.length, at(sy), sy.length, at(ctx), ctx.length) < 0) return [];
    return JSON.parse(new TextDecoder().decode(takeResult(k))) as XlCfRaw[];
  });
}

// シートの図 (画像・図形・グラフ)。位置はセルの番地 + EMU のずれで持つ。
// 【変更 0.10672】部品の読みは rust/kernels/src/office/common/dml_sp.rs の xlsx_drawing (DOM を作らない)。図は要素の木の字 (tree) で持ち、置く箱が決まってから
//   Dml.renderTree が部品の dml_node に渡す。0.10671 までの TypeScript は tests/unit/ref/xlsx-drawing-ts.ts
/* 図の部品の文字を読む (ctx は付けない。根から壊れていれば OfficeError) */
export function sheetDrawingOf(text: string, part: string): XlDrawing[] {
  return withKernels((k, put) => {
    const t = put(utf16Bytes(text));
    if (k.xlsx_drawing(t.ptr, text.length) < 0) throw new OfficeError(part + ' を読めませんでした (XML として壊れています)。');
    return JSON.parse(new TextDecoder().decode(takeResult(k))) as XlDrawing[];
  });
}
async function readSheetDrawing(z: OfficeZip, part: string, theme: OfficeTheme, media: OfficeMedia, date1904 = false): Promise<XlDrawing[]> {   // シートの描画の部品 (drawing) を読み、図形の一覧にする (部品が無ければ空)
  const text = await z.text(part);
  if (text === null) return [];
  const list = sheetDrawingOf(text, part);
  const rels = await readRels(z, part);
  const ctx: DmlCtx = { z, part, rels, theme, media, date1904 };
  for (const d of list) d.ctx = ctx;
  return list;
}

// 【追加 0.961】グラフシート (xl/chartsheets/sheetN.xml): 描画の部品 (drawing) の中のグラフ 1 つを読む。読めなければ null
async function readChartSheet(z: OfficeZip, part: string, theme: OfficeTheme, date1904: boolean): Promise<OdfChart | null> {
  const rels = await readRels(z, part);
  // 【変更 0.9991】関係 Id を探すのとグラフの読みは rust/kernels/src/office/common/dml_chart.rs (ooxml_chart_ref・dml_chart)
  const ws = await z.text(part);
  const id = ws === null ? null : chartRelId(ws, 0, part);
  const drRel = id ? rels.get(id) : null;
  if (!drRel || drRel.external) return null;
  const dw = await z.text(drRel.target);
  const cid = dw === null ? null : chartRelId(dw, 1, drRel.target);
  const cRel = cid ? (await readRels(z, drRel.target)).get(cid) : null;
  if (!cRel || cRel.external) return null;
  return readDmlChart(await z.text(cRel.target), theme, date1904);
}
