// 【凍結 0.9914】0.9913 の src/office-core/xlsx.ts (ブックの全体の読みは rust/kernels/src/xlsx.rs に移した)。wasm-kernels-9914 の突き合わせに使う。直さない
import { OOXML_LIB_PRECOUNT_BYTES, SHEET_COLS, SHEET_LINKS, SHEET_ROWS, XLSX_SHEET_PIECE_CHARS, XLSX_SHEET_SPLIT_BYTES } from '../../../src/common/limits';   // 【変更 0.516】上限は台帳から
import { OfficeError, ooxmlAll, ooxmlAttr, hex6, ooxmlChild, ooxmlChildren, makeMedia, mixHex, ooxmlNum, onOff, parseXml, ooxmlPath, ooxmlRelId, safeUrl, ooxmlText } from '../../../src/office-core/common/prelude';
import { parseTheme, readRels, relOfType, xlColor } from './ooxml-prelude-ts';
import { unescapeX } from '../../../src/common/text/ooxml-escape';   // 【変更 0.3481】prelude から移した
import { NumFmt } from '../../../src/office-core/common/numfmt';
import type { OfficeMedia, OfficeMediaRef, OfficeTheme, OfficeUrls, OfficeZip } from '../../../src/office-core/common/prelude';
import type { DmlCtx } from '../../../src/office-core/dml/render';
import type { OdfChart } from '../../../src/office-core/odf/chart';
import { chartPartOfDrawing, readDmlChart } from './dml-chart-ts';   // 【変更 0.9991】グラフの読みの凍結
import { xmlParserError } from '../../../src/common/text/xml-error';   // 【追加 0.1931】parsererror の見分けを 1 つに (36 回目のレビュー RF1)
import { yieldToMain } from '../../../src/common/yield-main';   // 【追加 0.3756】K9
// 【追加 0.185】書式の処理で例外が出ても、そのセルを書式なしで出して表の描画を続ける
export function safeFormat(v: unknown, fmt: string, o?: { width?: number; date1904?: boolean }) {
  try { return NumFmt.format(v, fmt, o); } catch {
    try { return { text: typeof v === 'number' ? NumFmt.general(v, o?.width) : String(v), color: null }; } catch { return { text: String(v), color: null }; }
  }
}
/** 【追加 0.3483】ブックの中へのリンクの場所 ("'シート 1'!B3"・"Sheet2!A1:C4"・"Sheet2") を、シートの名前とセル (行・列。無ければ null) にする */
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
export interface XlFont { name: string | null; nameEa?: string | null; sz: number | null; b: boolean; i: boolean; u: string | null; strike: boolean; color: string | null; va: string | null; }
export interface XlBorderSide { style: string; color: string; }
/** 【変更 0.3483】up: 左下から右上への斜線、down: 左上から右下への斜線 (無ければ省く。OOXML を OSS と比べた結果_20261212 の I5) */
export interface XlBorder { l: XlBorderSide | null; r: XlBorderSide | null; t: XlBorderSide | null; b: XlBorderSide | null; up?: XlBorderSide | null; down?: XlBorderSide | null; }
export interface XlAlign { h: string | null; v: string | null; wrap: boolean; indent: number; rot: number; shrink: boolean; }
/** セルの書式 (fill は塗りの色) */
export interface XlXf { font: XlFont | null; fill: string | null; border: XlBorder | null; align: XlAlign | null; fmt: string; }
/** 書式付き文字の 1 区切り */
export interface XlRun { text: string; font: XlFont | null; fontEl?: Element | null; }
/** セル。t: s 文字 / n 数 / b 真偽 / e エラー。s は wb.xfs の番号 */
export interface XlCell { v: string | number | boolean | null; t: string; s: number; rich: XlRun[] | null; f?: string; }   // 【変更 0.614】f: 数式の文字 (ods。セルの上に置くと出る)
export interface XlRow { ht: number | null; hidden: boolean; s: number | null; cells: Map<number, XlCell>; }
export interface XlCol { min: number; max: number; width: number | null; hidden: boolean; s: number; }
/** 範囲 (1 始まりの行・列) */
export interface XlRange { r1: number; c1: number; r2: number; c2: number; }
interface XlAnchorPos { c: number; cOff: number; r: number; rOff: number; }
/** シートの図 (位置はセルの番地 + EMU のずれ。node は描く要素、ctx は Dml.render に渡すもの) */
export interface XlDrawing {
  kind: string; from: XlAnchorPos | null; to: XlAnchorPos | null;
  ext: { cx: number; cy: number } | null; pos: { x: number; y: number } | null; node: Element; ctx: DmlCtx;
  pic?: OfficeMediaRef;   // 【追加 0.614】画像そのもの (ods の draw:image)。あれば Dml を通さずに箱いっぱいに置く
}
export interface XlSheet {
  rows: Map<number, XlRow>; cols: XlCol[]; merges: XlRange[]; links: Map<string, string>; drawings: XlDrawing[];
  freeze: { rows: number; cols: number } | null; showGrid: boolean; showZeros: boolean;
  defRowHt: number | null; defColW: number | null; baseColW: number; zeroHeight: boolean;
  /** 【追加 0.781】広い範囲のリンク (セルごとに並べない。表が描くときに範囲で引く) */
  linkRanges?: { r1: number; c1: number; r2: number; c2: number; url: string }[];
  /** 【追加 0.3534】セルのメモ (コメント)。鍵は「行,列」(1 始まり) */
  notes?: Map<string, { author: string; text: string }>;
  /** 【追加 0.818】行を 1 行ずつ持たない、高さ・非表示だけの続いた行 (r1〜r2)。rows に無い行に使う (ods の大きな繰り返し) */
  rowRuns?: { r1: number; r2: number; ht: number | null; hidden: boolean }[];
}
export interface XlSheetEntry { name: string; state: string; kind: string; load: (() => Promise<XlSheet>) | null; chart?: (() => Promise<OdfChart | null>) | null; }   // 【変更 0.961】chart: グラフシートのグラフ
export interface XlWorkbook {
  format: string; date1904: boolean; sheets: XlSheetEntry[]; active: number; xfs: XlXf[];
  /** 【追加 0.1081】既定のパスワードで暗号化を解いて読んだ (xls) */
  decrypted?: boolean;
  biff5?: boolean;   // 【追加 0.1083】Excel 5.0 / 95 のブック
  defaultFont: { name: string; sz: number }; theme?: OfficeTheme;
}
/** 共有文字列 1 つ (書式付きなら runs に分けて持つ) */
export interface XlRichText { text: string; runs?: XlRun[]; }
/** 書式の表 (readXlsxStyles の結果。indexed はブックの色番号表) */
export interface XlStyles { xfs: XlXf[]; defaultFont: { name: string; sz: number }; indexed: (string | null)[] | null; }
// セルの番地 (A1・$B$2) を 0 から数える行と列にする
function decodeRef(ref: string) {
  let i = 0, c = 0;
  const s = String(ref).toUpperCase();
  while (i < s.length) {
    const ch = s.charCodeAt(i);
    if (ch === 36) { i++; continue; }            // $
    if (ch < 65 || ch > 90) break;
    c = c * 26 + (ch - 64);
    i++;
  }
  const r = parseInt(s.slice(i).replaceAll('$', ''), 10);
  return { r: Number.isFinite(r) ? r : 0, c };
}
// 【追加 0.651】XML Schema の boolean ("1"・"true" が真、"0"・"false" が偽、前後の空白は外す)。無い・ほかの値は既定の値 (0.630 の広範囲詳細レビューの W03)
export function xsdBool(v: string | null | undefined, def: boolean): boolean {
  const t = (v ?? '').trim();
  return t === '1' || t === 'true' ? true : t === '0' || t === 'false' ? false : def;
}
function decodeRange(ref: string): XlRange {
  const [a, b] = String(ref).split(':');
  const p = decodeRef(a), q = decodeRef(b || a);
  return { r1: Math.min(p.r, q.r), c1: Math.min(p.c, q.c), r2: Math.max(p.r, q.r), c2: Math.max(p.c, q.c) };
}
export function colName(c: number) {
  let s = '';
  while (c > 0) { const m = (c - 1) % 26; s = String.fromCharCode(65 + m) + s; c = Math.floor((c - 1) / 26); }
  return s;
}

// 書体の要素 (font・rPr) を読む
function xlFont(el: Element | null, theme: OfficeTheme | null, indexed: (string | null)[] | null) {
  const f: XlFont = { name: null, sz: null, b: false, i: false, u: null, strike: false, color: null, va: null };
  if (!el) return f;
  for (const c of ooxmlChildren(el)) {
    switch (c.localName) {
      case 'name': case 'rFont': f.name = ooxmlAttr(c, 'val'); break;
      case 'sz': f.sz = ooxmlNum(ooxmlAttr(c, 'val'), null); break;
      case 'b': f.b = onOff(c); break;
      case 'i': f.i = onOff(c); break;
      case 'strike': f.strike = onOff(c); break;
      case 'u': f.u = ooxmlAttr(c, 'val') || 'single'; if (f.u === 'none') f.u = null; break;
      case 'color': f.color = xlColor(c, theme, indexed); break;
      case 'vertAlign': { const v = ooxmlAttr(c, 'val'); f.va = (v === 'superscript' || v === 'subscript') ? v : null; break; }
    }
  }
  return f;
}

// Excel のブック (xlsx・xlsm) を読む。workbook.xml・書式・共有文字列・テーマを読み、シートの一覧を作る (シートの中身は readXlsxSheet)
export async function readXlsx(z: OfficeZip, info: { urls: OfficeUrls }): Promise<XlWorkbook> {
  const rootRels = await readRels(z, '');
  const off = relOfType(rootRels, 'officeDocument');
  const wbPart = off ? off.target : 'xl/workbook.xml';
  const wbDoc = await z.xml(wbPart);
  if (!wbDoc) throw new OfficeError('ブックの本体 (workbook.xml) が見つかりませんでした。');
  const wbRels = await readRels(z, wbPart);
  const themeRel = relOfType(wbRels, 'theme');
  const theme = parseTheme(themeRel ? await z.xml(themeRel.target) : null);
  const wbPr = ooxmlAll(wbDoc, 'workbookPr')[0];
  const date1904 = ooxmlAttr(wbPr, 'date1904') === '1' || ooxmlAttr(wbPr, 'date1904') === 'true';
  // 共有文字列
  const sstRel = relOfType(wbRels, 'sharedStrings');
  const sst: XlRichText[] = [];
  if (sstRel) {
    const sd = await z.xml(sstRel.target);
    if (sd) for (const si of ooxmlChildren(sd.documentElement, 'si')) sst.push(readRichText(si, theme, null));
  }
  // 書式
  const stRel = relOfType(wbRels, 'styles');
  const styles = await readXlsxStyles(stRel ? await z.xml(stRel.target) : null, theme);
  // 共有文字列の書式付き文字の色は、ブックの色番号表で読み直す
  if (styles.indexed) for (const s of sst) if (s.runs) s.runs.forEach(r => { if (r.fontEl) r.font = xlFont(r.fontEl, theme, styles.indexed); });
  const media = makeMedia(z, info.urls);
  const sheets: XlSheetEntry[] = [];
  const view = ooxmlAll(wbDoc, 'workbookView')[0];
  for (const sh of ooxmlAll(wbDoc, 'sheet')) {
    const id = ooxmlRelId(sh);
    const r = id ? wbRels.get(id) : undefined;
    const kind = !r ? 'other' : (r.type === 'worksheet' ? 'sheet' : (r.type === 'chartsheet' ? 'chart' : 'other'));
    const part = r ? r.target : null;
    sheets.push({
      name: ooxmlAttr(sh, 'name') || '',
      state: ooxmlAttr(sh, 'state') || 'visible',
      kind,
      load: kind === 'sheet' && part ? () => readXlsxSheet(z, part, sst, theme, styles, media, date1904) : null,
      chart: kind === 'chart' && part ? () => readChartSheet(z, part, theme, date1904) : null
    });
  }
  if (!sheets.length) throw new OfficeError('シートが 1 枚もありませんでした。');
  let active = ooxmlNum(ooxmlAttr(view, 'activeTab'), 0);
  if (!sheets[active] || sheets[active].state !== 'visible') active = Math.max(0, sheets.findIndex(s => s.state === 'visible'));
  return { format: 'xlsx', date1904, sheets, active, xfs: styles.xfs, defaultFont: styles.defaultFont, theme };
}

/**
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
/** 【追加 0.5181】シートの XML (バイト列) の '<v>' と '<is>' の数 (値のあるセルの数) */
export function countValueCells(u8: Uint8Array): number {
  let n = 0;
  for (let i = u8.indexOf(0x3C); i >= 0 && i + 3 < u8.length; i = u8.indexOf(0x3C, i + 1)) {
    const a = u8[i + 1], b = u8[i + 2];
    if ((a === 0x76 && b === 0x3E) || (a === 0x69 && b === 0x73 && u8[i + 3] === 0x3E)) n++;
  }
  return n;
}
// 文字列 (si / is)。書式付きなら runs に分けて持つ。ふりがな (rPh) は本文に入れない。
function readRichText(si: Element, theme: OfficeTheme | null, indexed: (string | null)[] | null): XlRichText {
  const rs = ooxmlChildren(si, 'r');
  if (!rs.length) {
    const t = ooxmlChild(si, 't');
    return { text: t ? unescapeX(t.textContent) : '' };
  }
  const runs: XlRun[] = [];
  let whole = '';
  const t0 = ooxmlChild(si, 't');
  if (t0) { const s = unescapeX(t0.textContent); runs.push({ text: s, font: null }); whole += s; }
  for (const r of rs) {
    const t = ooxmlChild(r, 't');
    const s = t ? unescapeX(t.textContent) : '';
    const fe = ooxmlChild(r, 'rPr');
    runs.push({ text: s, font: fe ? xlFont(fe, theme, indexed) : null, fontEl: fe });
    whole += s;
  }
  return { text: whole, runs };
}

// 【変更 0.3483】試験のため export
export function readXlsxStyles(doc: Document | null, theme: OfficeTheme) {
  const st: XlStyles = { xfs: [], defaultFont: { name: 'ＭＳ Ｐゴシック', sz: 11 }, indexed: null };
  if (!doc) { st.xfs.push(defaultXf()); return st; }
  const root = doc.documentElement;
  const ic = ooxmlPath(root, 'colors', 'indexedColors');
  if (ic) st.indexed = ooxmlChildren(ic, 'rgbColor').map(c => hex6(ooxmlAttr(c, 'rgb')));
  const fmts = new Map();
  for (const nf of ooxmlChildren(ooxmlChild(root, 'numFmts'), 'numFmt')) fmts.set(ooxmlNum(ooxmlAttr(nf, 'numFmtId'), 0), ooxmlAttr(nf, 'formatCode') || 'General');
  const fonts = ooxmlChildren(ooxmlChild(root, 'fonts'), 'font').map(f => xlFont(f, theme, st.indexed));
  if (fonts[0]) st.defaultFont = { name: fonts[0].name || 'ＭＳ Ｐゴシック', sz: fonts[0].sz || 11 };
  const fills = ooxmlChildren(ooxmlChild(root, 'fills'), 'fill').map(f => {
    const pf = ooxmlChild(f, 'patternFill');
    if (pf) {
      const pt = ooxmlAttr(pf, 'patternType');
      if (!pt || pt === 'none') return null;
      const fg = xlColor(ooxmlChild(pf, 'fgColor'), theme, st.indexed);
      const bg = xlColor(ooxmlChild(pf, 'bgColor'), theme, st.indexed);
      if (pt === 'solid') return fg || bg || null;
      // 網掛けの模様は再現しない。前景と背景の中間の色で塗る。
      const ratio = ({ gray125: 0.125, gray0625: 0.0625, lightGray: 0.25, mediumGray: 0.5, darkGray: 0.75 } as Record<string, number>)[pt] || 0.5;
      return mixHex(bg || '#FFFFFF', fg || '#000000', ratio);
    }
    const gf = ooxmlChild(f, 'gradientFill');
    if (gf) {
      const stop = ooxmlChildren(gf, 'stop')[0];
      return stop ? xlColor(ooxmlChild(stop, 'color'), theme, st.indexed) : null;
    }
    return null;
  });
  const borders = ooxmlChildren(ooxmlChild(root, 'borders'), 'border').map(b => {
    const side = (n: string): XlBorderSide | null => {
      const e = ooxmlChild(b, n);
      const s = ooxmlAttr(e, 'style');
      if (!e || !s || s === 'none') return null;
      return { style: s, color: xlColor(ooxmlChild(e, 'color'), theme, st.indexed) || '#000000' };
    };
    // 【追加 0.3483】斜線 (diagonal の線を diagonalUp・diagonalDown の向きに引く)
    const dg = side('diagonal'), on = (n: string) => xsdBool(ooxmlAttr(b, n), false);
    return { l: side('left') || side('start'), r: side('right') || side('end'), t: side('top'), b: side('bottom'),
      ...(dg && on('diagonalUp') ? { up: dg } : {}), ...(dg && on('diagonalDown') ? { down: dg } : {}) };
  });
  for (const xf of ooxmlChildren(ooxmlChild(root, 'cellXfs'), 'xf')) {
    const al = ooxmlChild(xf, 'alignment');
    const id = ooxmlNum(ooxmlAttr(xf, 'numFmtId'), 0);
    st.xfs.push({
      font: fonts[ooxmlNum(ooxmlAttr(xf, 'fontId'), 0)] || fonts[0] || null,
      fill: fills[ooxmlNum(ooxmlAttr(xf, 'fillId'), 0)] || null,
      border: borders[ooxmlNum(ooxmlAttr(xf, 'borderId'), 0)] || null,
      align: al ? {
        h: ooxmlAttr(al, 'horizontal'), v: ooxmlAttr(al, 'vertical'), wrap: ooxmlAttr(al, 'wrapText') === '1' || ooxmlAttr(al, 'wrapText') === 'true',
        indent: ooxmlNum(ooxmlAttr(al, 'indent'), 0), rot: ooxmlNum(ooxmlAttr(al, 'textRotation'), 0),
        shrink: xsdBool(ooxmlAttr(al, 'shrinkToFit'), false)   // 【変更 0.3483】true も (E7)
      } : null,
      fmt: NumFmt.codeFor(id, fmts)
    });
  }
  if (!st.xfs.length) st.xfs.push(defaultXf());
  return st;
}
export function defaultXf(): XlXf {
  return { font: null, fill: null, border: null, align: null, fmt: 'General' };
}

// 【追加 0.904】シートの XML を「sheetData を空にした外側 (shell)」と「行の塊 (piece)」に分ける (P6)。塊は </row> の後ろで切り、
// 元のルート要素の開始タグ (名前空間の宣言ごと) と <sheetData> で包むので、1 つずつ XML として解析できる。
// 文字として安全に切れる形だけを扱う。次のときは null (呼ぶ側が丸ごと解析する):
//   ルート要素・sheetData に接頭辞が付いている、sheetData が無い・空、行の並びの中に CDATA・コメント・処理命令がある (切る位置が中に入るおそれ)
export function splitSheetData(text: string, pieceChars: number): { shell: string; count: number; piece(k: number): string; body(k: number): string; rest(k: number): string } | null {
  const rootM = /^\uFEFF?\s*(?:<\?[^>]*\?>\s*)?<([A-Za-z_][\w.-]*)((?:\s+[\w:.-]+\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*>/.exec(text.slice(0, 65536));
  if (!rootM) return null;
  const open = /<sheetData\s*>/.exec(text);
  if (!open) return null;
  const bodyStart = open.index + open[0].length;
  const bodyEnd = text.indexOf('</sheetData>', bodyStart);
  if (bodyEnd < 0 || text.includes('<sheetData', bodyStart)) return null;
  const body = text.slice(bodyStart, bodyEnd);
  if (body.includes('<!') || body.includes('<?')) return null;
  const head = '<' + rootM[1] + rootM[2] + '><sheetData>', tail = '</sheetData></' + rootM[1] + '>';
  const cuts: number[] = [0];
  for (let pos = 0; pos < body.length;) {
    let cut = body.indexOf('</row>', pos + Math.max(1, pieceChars));
    cut = cut < 0 ? body.length : cut + 6;
    cuts.push(cut);
    pos = cut;
  }
  return {
    shell: text.slice(0, open.index) + '<sheetData/>' + text.slice(bodyEnd + 12),
    count: cuts.length - 1,
    piece: (k: number) => head + body.slice(cuts[k], cuts[k + 1]) + tail,
    body: (k: number) => body.slice(cuts[k], cuts[k + 1]),   // 【追加 0.5181】包まない行の並び (scanSheetRows に渡す)
    rest: (k: number) => head + body.slice(cuts[k]) + tail   // 【追加 0.5491】k 番目の塊から終わりまで (壊れた塊からの読み直しに使う)
  };
}
// 【追加 0.5181】行の塊を DOMParser を通さずに読む (速さのレビュー 11 巡目)。80 万セルの xlsx (シートの XML 46 MB、表示用ライブラリの上限を超えて
//   内蔵の読み取りに来るもの) で、塊ごとの DOMParser が 5.6 秒、読み取り全体で止まりが合計 7〜9 秒あった。行・セル・値の形はほぼ決まっているので、
//   決まった形 (<row>・<c>・<f>・<v>・<is><t> だけ、接頭辞・名前空間の宣言・CDATA なし、実体参照は XML の 5 つと文字参照だけ) のときだけ
//   文字のまま読み、それ以外の形が 1 つでもあれば null を返す (呼ぶ側が今までどおり DOMParser で読む)。
//   XML の決まりどおり、本文の改行 (\r\n・\r) は \n に、属性の値の改行・タブは空白にしてから参照を戻す
export interface XlScanCell { a: [string, string][]; v: string | null; is: string | null }
export interface XlScanRow { a: [string, string][]; cells: XlScanCell[] }
const XML_ENT: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
// 【追加 0.5221】XML に書けない字 (制御文字・FFFE・FFFF) がそのまま入っていれば DOMParser が誤りにするので、文字のまま読まない
// (0.5181・0.5201 は読んで値にした。対になっていないサロゲートは TextDecoder で読んだ文字には現れないので見ない)
const XML_BAD_CHAR = /[\x00-\x08\x0B\x0C\x0E-\x1F\uFFFE\uFFFF]/;
// XML の文字の逃がし表記 (&amp; など・&#…;) を戻す。XML に使えない字があれば null
function xmlUnescape(raw: string): string | null {
  if (XML_BAD_CHAR.test(raw)) return null;
  const t = raw.includes('\r') ? raw.replace(/\r\n?/g, '\n') : raw;
  let amp = t.indexOf('&');
  if (amp < 0) return t;
  let out = '', last = 0;
  for (; amp >= 0; amp = t.indexOf('&', last)) {
    const semi = t.indexOf(';', amp + 1);
    if (semi < 0) return null;
    const e = t.slice(amp + 1, semi);
    let c: string | undefined;
    if (e.charCodeAt(0) === 35) {   // #
      const hex = e.charCodeAt(1) === 120;   // x
      const digits = e.slice(hex ? 2 : 1);
      if (!digits || !(hex ? /^[0-9A-Fa-f]+$/ : /^[0-9]+$/).test(digits)) return null;
      const n = parseInt(digits, hex ? 16 : 10);
      // XML 1.0 の文字だけ (\t・\n・\r・0x20 以上、サロゲート・FFFE・FFFF を除く)。それ以外は DOMParser が誤りにする
      if (!(n === 9 || n === 10 || n === 13 || (n >= 0x20 && n <= 0xD7FF) || (n >= 0xE000 && n <= 0xFFFD) || (n >= 0x10000 && n <= 0x10FFFF))) return null;
      c = String.fromCodePoint(n);
    } else c = XML_ENT[e];
    if (c === undefined) return null;
    out += t.slice(last, amp) + c;
    last = semi + 1;
  }
  return out + t.slice(last);
}
const SCAN_TAG = /<(\/?)([A-Za-z_][\w.-]*)((?:\s+[A-Za-z_][\w.:-]*\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*(\/?)>/y;
const SCAN_WS = /^[ \t\r\n]*$/;
/** 試験で DOMParser の読み方と比べるための切り替え (いつもは true) */
export const XlsxScan = { on: true };
// シートの行の並び (sheetData) を、DOM にせず文字のまま読む速い道。形が思ったものでなければ null (DOM で読む)
export function scanSheetRows(body: string): XlScanRow[] | null {
  const rows: XlScanRow[] = [];
  let pos = 0, depth = 0;   // 0: 行の外、1: 行、2: セル、3: <is>
  let row: XlScanRow | null = null, cell: XlScanCell | null = null, tSeen = false;
  // 属性の並び (SCAN_TAG が形を確かめた後の文字。名前 = "値" か '値' が空白で並ぶ)
  const attrs = (src: string): [string, string][] | null => {
    const out: [string, string][] = [];
    for (let i = 0, n = src.length; i < n;) {
      let c = src.charCodeAt(i);
      if (c === 32 || c === 9 || c === 10 || c === 13) { i++; continue; }
      const eq = src.indexOf('=', i);
      if (eq < 0) return null;
      const name = src.slice(i, eq).trimEnd();
      if (name.startsWith('xmlns')) return null;   // 名前空間を宣言し直すものは DOMParser に任せる
      i = eq + 1;
      while ((c = src.charCodeAt(i)) === 32 || c === 9 || c === 10 || c === 13) i++;
      const end = src.indexOf(c === 34 ? '"' : "'", i + 1);
      if ((c !== 34 && c !== 39) || end < 0) return null;
      const raw = src.slice(i + 1, end);
      i = end + 1;
      const v = xmlUnescape(raw.includes('\t') || raw.includes('\n') || raw.includes('\r') ? raw.replace(/\r\n?/g, '\n').replace(/[\t\n]/g, ' ') : raw);
      if (v === null) return null;
      // 【追加 0.5221】同じ名前の属性が 2 つあれば DOMParser は誤りにする (0.5181・0.5201 は先の値で読んだ)
      for (const o of out) if (o[0] === name) return null;
      out.push([name, v]);
    }
    return out;
  };
  // 次のタグまでの文字 (行・セルの間は空白だけ)
  const textTo = (): string | null => {
    const lt = body.indexOf('<', pos);
    const raw = body.slice(pos, lt < 0 ? body.length : lt);
    pos = lt < 0 ? body.length : lt;
    return raw;
  };
  while (pos < body.length) {
    const raw = textTo();
    if (raw === null) return null;
    if (raw && !SCAN_WS.test(raw)) return null;
    if (pos >= body.length) break;
    SCAN_TAG.lastIndex = pos;
    const m = SCAN_TAG.exec(body);
    if (!m) return null;
    pos = SCAN_TAG.lastIndex;
    const close = m[1] === '/', name = m[2], empty = m[4] === '/';
    if (close && (m[3] || empty)) return null;
    if (depth === 0) {
      if (name !== 'row' || close) return null;
      const a = attrs(m[3]);
      if (!a) return null;
      row = { a, cells: [] };
      rows.push(row);
      if (!empty) depth = 1;
    } else if (depth === 1) {
      if (close) { if (name !== 'row') return null; depth = 0; row = null; continue; }
      if (name !== 'c') return null;
      const a = attrs(m[3]);
      if (!a) return null;
      cell = { a, v: null, is: null };
      row!.cells.push(cell);
      if (!empty) depth = 2;
    } else if (depth === 2) {
      if (close) { if (name !== 'c') return null; depth = 1; cell = null; continue; }
      if (name === 'is') { if (cell!.is !== null || m[3]) return null; cell!.is = ''; tSeen = false; if (!empty) depth = 3; continue; }
      if (name !== 'v' && name !== 'f') return null;
      if (name === 'v' && (cell!.v !== null || m[3])) return null;   // <v> が 2 つ・属性つきは珍しいので DOMParser に任せる
      let text = '';
      if (!empty) {
        const t = textTo();
        SCAN_TAG.lastIndex = pos;
        const e = SCAN_TAG.exec(body);
        if (t === null || !e || e[1] !== '/' || e[2] !== name || e[3] || e[4]) return null;
        pos = SCAN_TAG.lastIndex;
        const u = t.includes(']]>') ? null : xmlUnescape(t);   // 【追加 0.5221】本文の ]]> は XML の誤り
        if (u === null) return null;
        text = u;
      } else if (m[3] && !attrs(m[3])) return null;
      if (name === 'v') cell!.v = text;
    } else {
      // <is> の中は <t> 1 つだけ (書式の付いた <r>・ふりがなの <rPh> などは DOMParser に任せる)
      if (close) { if (name !== 'is') return null; depth = 2; continue; }
      if (name !== 't' || tSeen || (m[3] && !attrs(m[3]))) return null;
      tSeen = true;
      let text = '';
      if (!empty) {
        const t = textTo();
        SCAN_TAG.lastIndex = pos;
        const e = SCAN_TAG.exec(body);
        if (t === null || !e || e[1] !== '/' || e[2] !== 't' || e[3] || e[4]) return null;
        pos = SCAN_TAG.lastIndex;
        const u = t.includes(']]>') ? null : xmlUnescape(t);   // 【追加 0.5221】本文の ]]> は XML の誤り
        if (u === null) return null;
        text = u;
      }
      cell!.is = text;
    }
  }
  return depth === 0 ? rows : null;
}
// シート 1 枚 (worksheet) を読む。大きなシートは行の並びを塊に分けて読み、列の幅・結合・リンク・図・条件付き書式も集める
export async function readXlsxSheet(z: OfficeZip, part: string, sst: XlRichText[], theme: OfficeTheme, styles: XlStyles, media: OfficeMedia, date1904: boolean): Promise<XlSheet> {
  // 【変更 0.904】大きなシートは、行の並び (sheetData) を塊に分けて解析する (0.877 のレビューの P6)。0.902 まではシートの XML を丸ごと 1 回で
  // DOM にしたので、100 万セル (XML 約 45 MB) で画面が 10 秒固まり、メモリーが約 760 MB 増えた。塊ごとに解析 → 行を読む → 手を離す、を
  // 繰り返すので、1 回の固まりが短くなり、DOM も塊ごとに捨てられる。sheetData の外 (列の幅・結合・リンクなど) は今までどおり 1 回で読む。
  // 分けられない形 (splitSheetData が null)・塊が XML として読めなかったときは、今までどおり丸ごと解析する。
  // 小さなシート (展開した大きさが XLSX_SHEET_SPLIT_BYTES 以下・大きさが分からない) は、0.902 までと同じ読み方 (z.xml) のまま
  let xmlText: string | null = null;
  let split: ReturnType<typeof splitSheetData> = null;
  let doc: Document | null;
  if (z.size(part) > XLSX_SHEET_SPLIT_BYTES) {
    xmlText = await z.text(part);
    if (xmlText === null) throw new OfficeError('シートの中身が見つかりませんでした。');
    split = splitSheetData(xmlText, XLSX_SHEET_PIECE_CHARS);
    doc = parseXml(split ? split.shell : xmlText, part);
    if (split && !ooxmlChild(doc.documentElement, 'sheetData')) { split = null; doc = parseXml(xmlText, part); }
  } else {
    doc = await z.xml(part);
    if (!doc) throw new OfficeError('シートの中身が見つかりませんでした。');
  }
  const ws = doc.documentElement;
  const sh: XlSheet = {
    rows: new Map(), cols: [], merges: [], links: new Map(), drawings: [], freeze: null,
    showGrid: true, showZeros: true, defRowHt: null, defColW: null, baseColW: 8, zeroHeight: false
  };
  const sv = ooxmlPath(ws, 'sheetViews', 'sheetView');
  if (sv) {
    if (ooxmlAttr(sv, 'showGridLines') === '0' || ooxmlAttr(sv, 'showGridLines') === 'false') sh.showGrid = false;
    if (ooxmlAttr(sv, 'showZeros') === '0' || ooxmlAttr(sv, 'showZeros') === 'false') sh.showZeros = false;
    const pane = ooxmlChild(sv, 'pane');
    if (pane && /frozen/.test(ooxmlAttr(pane, 'state') || '')) {
      sh.freeze = { rows: ooxmlNum(ooxmlAttr(pane, 'ySplit'), 0), cols: ooxmlNum(ooxmlAttr(pane, 'xSplit'), 0) };
    }
  }
  const fp = ooxmlChild(ws, 'sheetFormatPr');
  if (fp) {
    sh.defRowHt = ooxmlNum(ooxmlAttr(fp, 'defaultRowHeight'), null);
    sh.defColW = ooxmlNum(ooxmlAttr(fp, 'defaultColWidth'), null);
    sh.baseColW = ooxmlNum(ooxmlAttr(fp, 'baseColWidth'), 8);
    sh.zeroHeight = xsdBool(ooxmlAttr(fp, 'zeroHeight'), false);   // 【変更 0.651】"true" も真 (W03)
  }
  for (const c of ooxmlChildren(ooxmlChild(ws, 'cols'), 'col')) {
    sh.cols.push({
      min: ooxmlNum(ooxmlAttr(c, 'min'), 1), max: Math.min(SHEET_COLS, ooxmlNum(ooxmlAttr(c, 'max'), 1)),
      width: ooxmlNum(ooxmlAttr(c, 'width'), null), hidden: xsdBool(ooxmlAttr(c, 'hidden'), false),
      s: ooxmlNum(ooxmlAttr(c, 's') || ooxmlAttr(c, 'style'), 0)
    });
  }
  let rAuto = 0;
  // 【変更 0.5181】セル 1 つの値を決める所を分けた (DOMParser で読んだ行と、文字のまま読んだ行 (scanSheetRows) で同じものを使う。中身は変えていない)。
  //   vText: <v> の文字 (<v> が無ければ null)、inline: <is> の読み方 (無ければ null)
  const putCell = (rec: XlRow, col: number, t: string, s: number, vText: string | null, inline: (() => XlRichText) | null) => {
      let v = null, rich = null, kind = t;
      if (t === 's') {
        const e = sst[ooxmlNum(vText, -1)];
        if (e) { v = e.text; rich = e.runs || null; }
        kind = 's';
      } else if (t === 'inlineStr') {
        if (inline) { const e = inline(); v = e.text; rich = e.runs || null; }
        kind = 's';
      } else if (t === 'str') { v = vText !== null ? unescapeX(vText) : ''; kind = 's'; }
      else if (t === 'b') { v = vText !== null ? vText.trim() === '1' || vText.trim() === 'true' : null; }
      else if (t === 'e') { v = vText; }
      else if (t === 'd') {
        // ISO 形式の日付 → 通し番号
        const ms = vText !== null ? Date.parse(vText.trim() + (/(?:[zZ]|[+-]\d\d:?\d\d)$/.test(vText.trim()) || !/T/.test(vText) ? '' : 'Z')) : NaN;
        // 【変更 0.200】ブックの日付の基準 (1900 年 / 1904 年) に合わせる (コードレビュー_0184・0193・0199)。
        // 0.199 までは常に 1900 年基準で数えていたので、1904 年基準のブックでは表示が 1462 日先にずれた。
        // 1900 年基準の 1900-03-01 より前は、表示側 parts() の 1900-02-29 (Excel にだけある日) の扱いに合わせる。
        v = !Number.isFinite(ms) ? null : date1904 ? (ms - Date.UTC(1904, 0, 1)) / 86400000
          : (ms - (ms < Date.UTC(1900, 2, 1) ? Date.UTC(1899, 11, 31) : Date.UTC(1899, 11, 30))) / 86400000;
        kind = 'n';
      } else {
        v = vText !== null ? ooxmlNum(vText, null) : null;
        kind = 'n';
      }
      if (v === null && !s) return;
      rec.cells.set(col, { v, t: kind, s, rich });
  };
  // 【変更 0.904】行を読む所を関数にした (塊ごとに呼ぶ。中身は変えていない)
  const readRows = (data: Element | null) => {
  for (const row of ooxmlChildren(data, 'row')) {
    const r = ooxmlNum(ooxmlAttr(row, 'r'), rAuto + 1);
    rAuto = r;
    const rec: XlRow = {
      ht: ooxmlNum(ooxmlAttr(row, 'ht'), null),
      hidden: xsdBool(ooxmlAttr(row, 'hidden'), false),
      s: xsdBool(ooxmlAttr(row, 'customFormat'), false) ? ooxmlNum(ooxmlAttr(row, 's'), 0) : null,   // 【変更 0.651】"true" も真 (W03)
      cells: new Map()
    };
    let cAuto = 0;
    for (let ce = row.firstElementChild; ce; ce = ce.nextElementSibling) {
      if (ce.localName !== 'c') continue;
      const ref = ce.getAttribute('r');
      const col = ref ? decodeRef(ref).c : cAuto + 1;
      cAuto = col;
      const ve = ooxmlChild(ce, 'v'), is = ooxmlChild(ce, 'is');
      putCell(rec, col, ce.getAttribute('t') || 'n', ooxmlNum(ce.getAttribute('s'), 0), ve ? ve.textContent : null,
        is ? () => readRichText(is, theme, styles.indexed) : null);
    }
    sh.rows.set(r, rec);
  }
  };
  // 【追加 0.5181】文字のまま読んだ行 (scanSheetRows) を読む。属性の引き方は上と同じ (行は名前の後ろ側・セルは名前そのもの)
  const attrOf = (a: [string, string][], name: string, local: boolean) => {
    for (const [k, v] of a) if (k === name || (local && k.endsWith(':' + name))) return v;
    return null;
  };
  const readScanned = (rows: XlScanRow[]) => {
    for (const row of rows) {
      const r = ooxmlNum(attrOf(row.a, 'r', true), rAuto + 1);
      rAuto = r;
      const rec: XlRow = {
        ht: ooxmlNum(attrOf(row.a, 'ht', true), null),
        hidden: xsdBool(attrOf(row.a, 'hidden', true), false),
        s: xsdBool(attrOf(row.a, 'customFormat', true), false) ? ooxmlNum(attrOf(row.a, 's', true), 0) : null,
        cells: new Map()
      };
      let cAuto = 0;
      for (const c of row.cells) {
        const ref = attrOf(c.a, 'r', false);
        const col = ref ? decodeRef(ref).c : cAuto + 1;
        cAuto = col;
        const is = c.is;
        putCell(rec, col, attrOf(c.a, 't', false) || 'n', ooxmlNum(attrOf(c.a, 's', false), 0), c.v, is !== null ? () => ({ text: unescapeX(is) }) : null);
      }
      sh.rows.set(r, rec);
    }
  };
  let pieceOk = !!split, failedAt = -1;
  if (split) {
    for (let k = 0; k < split.count; k++) {
      // 【追加 0.5181】決まった形の塊は DOMParser を通さずに読む (scanSheetRows)。読めない形のときは今までどおり
      const scanned = XlsxScan.on ? scanSheetRows(split.body(k)) : null;
      if (scanned) { readScanned(scanned); await yieldToMain(); continue; }
      let pd: Document | null = null;
      try { pd = parseXml(split.piece(k), part); } catch { pd = null; }
      const data = pd && !xmlParserError(pd) ? ooxmlChild(pd.documentElement, 'sheetData') : null;
      if (!data) { pieceOk = false; failedAt = k; break; }
      readRows(data);
      await yieldToMain();   // 塊の間で画面に手を離す
    }
  }
  if (!pieceOk && split && failedAt >= 0) {
    // 【変更 0.5491】塊が XML として読めなかったときは、その塊から終わりまでを 1 回で解析し、前の塊で読んだ行はそのまま使う (速さ 8 回目)。
    //   塊の切れ目は </row> の後ろ (注釈・CDATA・処理命令の無い本文だけ分ける) なので、塊が読めないのは中身が壊れているときだけで、
    //   丸ごと解析しても同じ所で止まり、前の塊の行は同じに読める。0.5481 までは行を捨ててシートの XML を丸ごと解析し直したので、
    //   78 万セルの真ん中が壊れた xlsx で 1 回 5.6 秒固まった (0.904 からの見送り)
    readRows(ooxmlChild(parseXml(split.rest(failedAt), part).documentElement, 'sheetData'));
  } else if (!pieceOk) {
    // 丸ごと解析する (小さなシート・分けられなかったシート)。分けて読みかけた行は捨てて、読み直す
    if (split) { sh.rows.clear(); rAuto = 0; }
    readRows(ooxmlChild(split && xmlText !== null ? parseXml(xmlText, part).documentElement : ws, 'sheetData'));
  }
  for (const m of ooxmlChildren(ooxmlChild(ws, 'mergeCells'), 'mergeCell')) {
    const ref = ooxmlAttr(m, 'ref');
    if (!ref) continue;   // 【修正 0.374】範囲の無い結合は飛ばす (0.373 までは "null" を範囲として読んでいた)
    const g = decodeRange(ref);
    if (g.r1 > 0 && g.c1 > 0) sh.merges.push(g);
  }
  const rels = await readRels(z, part);
  for (const hl of ooxmlChildren(ooxmlChild(ws, 'hyperlinks'), 'hyperlink')) {
    const id = ooxmlRelId(hl), ref = ooxmlAttr(hl, 'ref');
    const rr = id ? rels.get(id) : null;
    // 【変更 0.3483】ブックの中へのリンク (location="シート!A1" だけ・関係 ID 無し) は "#" + 場所 として持ち、描く所でシートを切り替える。
    //   外へのリンクに location があれば URL の # に付ける。0.3482 までは関係 ID の無いリンクを捨てた (OOXML を OSS と比べた結果_20261212 の I4)
    const loc = ooxmlAttr(hl, 'location');
    const ext = rr?.external ? safeUrl(rr.target) : null;
    const url = ext ? (loc && !ext.includes('#') ? ext + '#' + loc : ext) : (!id && loc ? '#' + loc : null);
    if (!url || !ref) continue;   // 【修正 0.374】関係 ID・範囲の無いリンクは飛ばす
    const g = decodeRange(ref);
    if (sh.links.size > SHEET_LINKS) break;   // 【追加 0.185】リンクの数の上限 (広い範囲のリンクが何千もあると固まった)
    // 【変更 0.651】範囲がシートの中 (行 1〜1,048,576・列 1〜16,384 の整数) でなければ、そのリンクだけ飛ばす。
    // 0.640 までは確かめず、行が 2^53 だと r + 1 が r のままでループが終わらなかった (0.630 の広範囲詳細レビューの W01)。数える変数も別に持つ
    const inSheet = (r: number, c: number) => Number.isInteger(r) && Number.isInteger(c) && r >= 1 && c >= 1 && r <= SHEET_ROWS && c <= SHEET_COLS;
    if (!inSheet(g.r1, g.c1)) continue;
    const r2 = Math.min(g.r2, SHEET_ROWS), c2 = Math.min(g.c2, SHEET_COLS);
    // 【変更 0.781】小さい範囲はセルごとに並べ、広い範囲は範囲のまま持つ。0.760 までは 1,001 行・101 列で打ち切り、その先のセルのリンクが消えた
    // (0.701 のレビューの XLSX の広いリンクの範囲)
    if ((r2 - g.r1 + 1) * (c2 - g.c1 + 1) > 1024) { (sh.linkRanges || (sh.linkRanges = [])).push({ r1: g.r1, c1: g.c1, r2, c2, url }); sh.links.set(g.r1 + ',' + g.c1, url); continue; }
    for (let rr2 = g.r1; rr2 <= r2; rr2++) for (let cc2 = g.c1; cc2 <= c2; cc2++) sh.links.set(rr2 + ',' + cc2, url);
  }
  const dr = ooxmlChild(ws, 'drawing');
  if (dr) {
    const id = ooxmlRelId(dr);
    const r = id ? rels.get(id) : null;
    if (r && !r.external) sh.drawings = await readSheetDrawing(z, r.target, theme, media, date1904);   // 【変更 0.964】グラフの日付の項目に 1904 年基準を渡す (0.963 のレビュー F-9)
  }
  return sh;
}

// シートの図 (画像・図形・グラフ)。位置はセルの番地 + EMU のずれで持つ。
async function readSheetDrawing(z: OfficeZip, part: string, theme: OfficeTheme, media: OfficeMedia, date1904 = false): Promise<XlDrawing[]> {
  const doc = await z.xml(part);
  if (!doc) return [];
  const rels = await readRels(z, part);
  const out: XlDrawing[] = [];
  const anchorPos = (e: Element | null): XlAnchorPos | null => e ? {
    c: ooxmlNum(ooxmlText(ooxmlChild(e, 'col')), 0), cOff: ooxmlNum(ooxmlText(ooxmlChild(e, 'colOff')), 0),
    r: ooxmlNum(ooxmlText(ooxmlChild(e, 'row')), 0), rOff: ooxmlNum(ooxmlText(ooxmlChild(e, 'rowOff')), 0)
  } : null;
  for (const a of ooxmlChildren(doc.documentElement)) {
    const ln = a.localName;
    if (ln !== 'twoCellAnchor' && ln !== 'oneCellAnchor' && ln !== 'absoluteAnchor') continue;
    const ext = ooxmlChild(a, 'ext'), pos = ooxmlChild(a, 'pos');
    const node = ooxmlChildren(a).find(k => ['sp', 'pic', 'grpSp', 'cxnSp', 'graphicFrame', 'AlternateContent'].includes(k.localName));
    if (!node) continue;
    out.push({
      kind: ln, from: anchorPos(ooxmlChild(a, 'from')), to: anchorPos(ooxmlChild(a, 'to')),
      ext: ext ? { cx: ooxmlNum(ooxmlAttr(ext, 'cx'), 0), cy: ooxmlNum(ooxmlAttr(ext, 'cy'), 0) } : null,
      pos: pos ? { x: ooxmlNum(ooxmlAttr(pos, 'x'), 0), y: ooxmlNum(ooxmlAttr(pos, 'y'), 0) } : null,
      node, ctx: { z, part, rels, theme, media, date1904 }
    });
  }
  return out;
}

// 【追加 0.961】グラフシート (xl/chartsheets/sheetN.xml): 描画の部品 (drawing) の中のグラフ 1 つを読む。読めなければ null
async function readChartSheet(z: OfficeZip, part: string, theme: OfficeTheme, date1904: boolean): Promise<OdfChart | null> {
  const rels = await readRels(z, part);
  const ws = await z.xml(part);
  const dr = ooxmlChild(ws ? ws.documentElement : null, 'drawing');
  const id = ooxmlRelId(dr);
  const drRel = id ? rels.get(id) : null;
  if (!drRel || drRel.external) return null;
  const chartEl = chartPartOfDrawing(await z.xml(drRel.target));
  const cid = ooxmlRelId(chartEl);
  const cRel = cid ? (await readRels(z, drRel.target)).get(cid) : null;
  if (!cRel || cRel.external) return null;
  return readDmlChart(await z.xml(cRel.target), theme, date1904);
}
