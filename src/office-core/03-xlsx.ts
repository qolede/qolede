import { SHEET_COLS, SHEET_LINKS, SHEET_ROWS, XLSX_SHEET_PIECE_CHARS, XLSX_SHEET_SPLIT_BYTES } from '../common/limits';   // 【変更 0.516】上限は台帳から
import { OfficeError, all, at, hex6, kid, kids, makeMedia, mixHex, num, onOff, parseTheme, parseXml, path, readRels, relOfType, rid, safeUrl, text, unescapeX, xlColor } from './00-prelude';
import { NumFmt } from './02-numfmt';
import type { OfficeMedia, OfficeMediaRef, OfficeTheme, OfficeUrls, OfficeZip } from './00-prelude';
import type { DmlCtx } from './05-dml';
import type { OdfChart } from './23-chart';
import { chartPartOfDrawing, readDmlChart } from './25-dml-chart';
// 【追加 0.185】書式の処理で例外が出ても、そのセルを書式なしで出して表の描画を続ける
export function safeFormat(v: unknown, fmt: string, o?: { width?: number; date1904?: boolean }) {
  try { return NumFmt.format(v, fmt, o); } catch (e) {
    try { return { text: typeof v === 'number' ? NumFmt.general(v, o && o.width) : String(v), color: null }; } catch (x) { return { text: String(v), color: null }; }
  }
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
export interface XlFont { name: string | null; sz: number | null; b: boolean; i: boolean; u: string | null; strike: boolean; color: string | null; va: string | null; }
export interface XlBorderSide { style: string; color: string; }
export interface XlBorder { l: XlBorderSide | null; r: XlBorderSide | null; t: XlBorderSide | null; b: XlBorderSide | null; }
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
export interface XlAnchorPos { c: number; cOff: number; r: number; rOff: number; }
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
  /** 【追加 0.818】行を 1 行ずつ持たない、高さ・非表示だけの続いた行 (r1〜r2)。rows に無い行に使う (ods の大きな繰り返し) */
  rowRuns?: { r1: number; r2: number; ht: number | null; hidden: boolean }[];
}
export interface XlSheetEntry { name: string; state: string; kind: string; load: (() => Promise<XlSheet>) | null; chart?: (() => Promise<OdfChart | null>) | null; }   // 【変更 0.961】chart: グラフシートのグラフ
export interface XlWorkbook {
  format: string; date1904: boolean; sheets: XlSheetEntry[]; active: number; xfs: XlXf[];
  defaultFont: { name: string; sz: number }; theme?: OfficeTheme;
}
/** 共有文字列 1 つ (書式付きなら runs に分けて持つ) */
export interface XlRichText { text: string; runs?: XlRun[]; }
/** 書式の表 (readXlsxStyles の結果。indexed はブックの色番号表) */
export interface XlStyles { xfs: XlXf[]; defaultFont: { name: string; sz: number }; indexed: (string | null)[] | null; }
export function decodeRef(ref: string) {
  let i = 0, c = 0;
  const s = String(ref).toUpperCase();
  while (i < s.length) {
    const ch = s.charCodeAt(i);
    if (ch === 36) { i++; continue; }            // $
    if (ch < 65 || ch > 90) break;
    c = c * 26 + (ch - 64);
    i++;
  }
  const r = parseInt(s.slice(i).replace(/\$/g, ''), 10);
  return { r: isFinite(r) ? r : 0, c };
}
// 【追加 0.651】XML Schema の boolean ("1"・"true" が真、"0"・"false" が偽、前後の空白は外す)。無い・ほかの値は既定の値 (0.630 の広範囲詳細レビューの W03)
export function xsdBool(v: string | null | undefined, def: boolean): boolean {
  const t = (v ?? '').trim();
  return t === '1' || t === 'true' ? true : t === '0' || t === 'false' ? false : def;
}
export function decodeRange(ref: string): XlRange {
  const [a, b] = String(ref).split(':');
  const p = decodeRef(a), q = decodeRef(b || a);
  return { r1: Math.min(p.r, q.r), c1: Math.min(p.c, q.c), r2: Math.max(p.r, q.r), c2: Math.max(p.c, q.c) };
}
export function colName(c: number) {
  let s = '';
  while (c > 0) { const m = (c - 1) % 26; s = String.fromCharCode(65 + m) + s; c = Math.floor((c - 1) / 26); }
  return s;
}

export function xlFont(el: Element | null, theme: OfficeTheme | null, indexed: (string | null)[] | null) {
  const f: XlFont = { name: null, sz: null, b: false, i: false, u: null, strike: false, color: null, va: null };
  if (!el) return f;
  for (const c of kids(el)) {
    switch (c.localName) {
      case 'name': case 'rFont': f.name = at(c, 'val'); break;
      case 'sz': f.sz = num(at(c, 'val'), null); break;
      case 'b': f.b = onOff(c); break;
      case 'i': f.i = onOff(c); break;
      case 'strike': f.strike = onOff(c); break;
      case 'u': f.u = at(c, 'val') || 'single'; if (f.u === 'none') f.u = null; break;
      case 'color': f.color = xlColor(c, theme, indexed); break;
      case 'vertAlign': { const v = at(c, 'val'); f.va = (v === 'superscript' || v === 'subscript') ? v : null; break; }
    }
  }
  return f;
}

export async function readXlsx(z: OfficeZip, info: { urls: OfficeUrls }): Promise<XlWorkbook> {
  const rootRels = await readRels(z, '');
  const off = relOfType(rootRels, 'officeDocument');
  const wbPart = off ? off.target : 'xl/workbook.xml';
  const wbDoc = await z.xml(wbPart);
  if (!wbDoc) throw new OfficeError('ブックの本体 (workbook.xml) が見つかりませんでした。');
  const wbRels = await readRels(z, wbPart);
  const themeRel = relOfType(wbRels, 'theme');
  const theme = parseTheme(themeRel ? await z.xml(themeRel.target) : null);
  const wbPr = all(wbDoc, 'workbookPr')[0];
  const date1904 = at(wbPr, 'date1904') === '1' || at(wbPr, 'date1904') === 'true';
  // 共有文字列
  const sstRel = relOfType(wbRels, 'sharedStrings');
  const sst: XlRichText[] = [];
  if (sstRel) {
    const sd = await z.xml(sstRel.target);
    if (sd) for (const si of kids(sd.documentElement, 'si')) sst.push(readRichText(si, theme, null));
  }
  // 書式
  const stRel = relOfType(wbRels, 'styles');
  const styles = await readXlsxStyles(stRel ? await z.xml(stRel.target) : null, theme);
  // 共有文字列の書式付き文字の色は、ブックの色番号表で読み直す
  if (styles.indexed) for (const s of sst) if (s.runs) s.runs.forEach(r => { if (r.fontEl) r.font = xlFont(r.fontEl, theme, styles.indexed); });
  const media = makeMedia(z, info.urls);
  const sheets: XlSheetEntry[] = [];
  const view = all(wbDoc, 'workbookView')[0];
  for (const sh of all(wbDoc, 'sheet')) {
    const id = rid(sh);
    const r = id ? wbRels.get(id) : undefined;
    const kind = !r ? 'other' : (r.type === 'worksheet' ? 'sheet' : (r.type === 'chartsheet' ? 'chart' : 'other'));
    const part = r ? r.target : null;
    sheets.push({
      name: at(sh, 'name') || '',
      state: at(sh, 'state') || 'visible',
      kind,
      load: kind === 'sheet' && part ? () => readXlsxSheet(z, part, sst, theme, styles, media, date1904) : null,
      chart: kind === 'chart' && part ? () => readChartSheet(z, part, theme, date1904) : null
    });
  }
  if (!sheets.length) throw new OfficeError('シートが 1 枚もありませんでした。');
  let active = num(at(view, 'activeTab'), 0);
  if (!sheets[active] || sheets[active].state !== 'visible') active = Math.max(0, sheets.findIndex(s => s.state === 'visible'));
  return { format: 'xlsx', date1904, sheets, active, xfs: styles.xfs, defaultFont: styles.defaultFont, theme };
}

// 文字列 (si / is)。書式付きなら runs に分けて持つ。ふりがな (rPh) は本文に入れない。
export function readRichText(si: Element, theme: OfficeTheme | null, indexed: (string | null)[] | null): XlRichText {
  const rs = kids(si, 'r');
  if (!rs.length) {
    const t = kid(si, 't');
    return { text: t ? unescapeX(t.textContent) : '' };
  }
  const runs: XlRun[] = [];
  let whole = '';
  const t0 = kid(si, 't');
  if (t0) { const s = unescapeX(t0.textContent); runs.push({ text: s, font: null }); whole += s; }
  for (const r of rs) {
    const t = kid(r, 't');
    const s = t ? unescapeX(t.textContent) : '';
    const fe = kid(r, 'rPr');
    runs.push({ text: s, font: fe ? xlFont(fe, theme, indexed) : null, fontEl: fe });
    whole += s;
  }
  return { text: whole, runs };
}

export function readXlsxStyles(doc: Document | null, theme: OfficeTheme) {
  const st: XlStyles = { xfs: [], defaultFont: { name: 'ＭＳ Ｐゴシック', sz: 11 }, indexed: null };
  if (!doc) { st.xfs.push(defaultXf()); return st; }
  const root = doc.documentElement;
  const ic = path(root, 'colors', 'indexedColors');
  if (ic) st.indexed = kids(ic, 'rgbColor').map(c => hex6(at(c, 'rgb')));
  const fmts = new Map();
  for (const nf of kids(kid(root, 'numFmts'), 'numFmt')) fmts.set(num(at(nf, 'numFmtId'), 0), at(nf, 'formatCode') || 'General');
  const fonts = kids(kid(root, 'fonts'), 'font').map(f => xlFont(f, theme, st.indexed));
  if (fonts[0]) st.defaultFont = { name: fonts[0].name || 'ＭＳ Ｐゴシック', sz: fonts[0].sz || 11 };
  const fills = kids(kid(root, 'fills'), 'fill').map(f => {
    const pf = kid(f, 'patternFill');
    if (pf) {
      const pt = at(pf, 'patternType');
      if (!pt || pt === 'none') return null;
      const fg = xlColor(kid(pf, 'fgColor'), theme, st.indexed);
      const bg = xlColor(kid(pf, 'bgColor'), theme, st.indexed);
      if (pt === 'solid') return fg || bg || null;
      // 網掛けの模様は再現しない。前景と背景の中間の色で塗る。
      const ratio = ({ gray125: 0.125, gray0625: 0.0625, lightGray: 0.25, mediumGray: 0.5, darkGray: 0.75 } as Record<string, number>)[pt] || 0.5;
      return mixHex(bg || '#FFFFFF', fg || '#000000', ratio);
    }
    const gf = kid(f, 'gradientFill');
    if (gf) {
      const stop = kids(gf, 'stop')[0];
      return stop ? xlColor(kid(stop, 'color'), theme, st.indexed) : null;
    }
    return null;
  });
  const borders = kids(kid(root, 'borders'), 'border').map(b => {
    const side = (n: string): XlBorderSide | null => {
      const e = kid(b, n);
      const s = at(e, 'style');
      if (!e || !s || s === 'none') return null;
      return { style: s, color: xlColor(kid(e, 'color'), theme, st.indexed) || '#000000' };
    };
    return { l: side('left') || side('start'), r: side('right') || side('end'), t: side('top'), b: side('bottom') };
  });
  for (const xf of kids(kid(root, 'cellXfs'), 'xf')) {
    const al = kid(xf, 'alignment');
    const id = num(at(xf, 'numFmtId'), 0);
    st.xfs.push({
      font: fonts[num(at(xf, 'fontId'), 0)] || fonts[0] || null,
      fill: fills[num(at(xf, 'fillId'), 0)] || null,
      border: borders[num(at(xf, 'borderId'), 0)] || null,
      align: al ? {
        h: at(al, 'horizontal'), v: at(al, 'vertical'), wrap: at(al, 'wrapText') === '1' || at(al, 'wrapText') === 'true',
        indent: num(at(al, 'indent'), 0), rot: num(at(al, 'textRotation'), 0),
        shrink: at(al, 'shrinkToFit') === '1'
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
export function splitSheetData(text: string, pieceChars: number): { shell: string; count: number; piece(k: number): string } | null {
  const rootM = /^\uFEFF?\s*(?:<\?[^>]*\?>\s*)?<([A-Za-z_][\w.-]*)((?:\s+[\w:.-]+\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*>/.exec(text.slice(0, 65536));
  if (!rootM) return null;
  const open = /<sheetData\s*>/.exec(text);
  if (!open) return null;
  const bodyStart = open.index + open[0].length;
  const bodyEnd = text.indexOf('</sheetData>', bodyStart);
  if (bodyEnd < 0 || text.indexOf('<sheetData', bodyStart) >= 0) return null;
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
    piece: (k: number) => head + body.slice(cuts[k], cuts[k + 1]) + tail
  };
}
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
    if (split && !kid(doc.documentElement, 'sheetData')) { split = null; doc = parseXml(xmlText, part); }
  } else {
    doc = await z.xml(part);
    if (!doc) throw new OfficeError('シートの中身が見つかりませんでした。');
  }
  const ws = doc.documentElement;
  const sh: XlSheet = {
    rows: new Map(), cols: [], merges: [], links: new Map(), drawings: [], freeze: null,
    showGrid: true, showZeros: true, defRowHt: null, defColW: null, baseColW: 8, zeroHeight: false
  };
  const sv = path(ws, 'sheetViews', 'sheetView');
  if (sv) {
    if (at(sv, 'showGridLines') === '0' || at(sv, 'showGridLines') === 'false') sh.showGrid = false;
    if (at(sv, 'showZeros') === '0' || at(sv, 'showZeros') === 'false') sh.showZeros = false;
    const pane = kid(sv, 'pane');
    if (pane && /frozen/.test(at(pane, 'state') || '')) {
      sh.freeze = { rows: num(at(pane, 'ySplit'), 0), cols: num(at(pane, 'xSplit'), 0) };
    }
  }
  const fp = kid(ws, 'sheetFormatPr');
  if (fp) {
    sh.defRowHt = num(at(fp, 'defaultRowHeight'), null);
    sh.defColW = num(at(fp, 'defaultColWidth'), null);
    sh.baseColW = num(at(fp, 'baseColWidth'), 8);
    sh.zeroHeight = xsdBool(at(fp, 'zeroHeight'), false);   // 【変更 0.651】"true" も真 (W03)
  }
  for (const c of kids(kid(ws, 'cols'), 'col')) {
    sh.cols.push({
      min: num(at(c, 'min'), 1), max: Math.min(SHEET_COLS, num(at(c, 'max'), 1)),
      width: num(at(c, 'width'), null), hidden: xsdBool(at(c, 'hidden'), false),
      s: num(at(c, 's') || at(c, 'style'), 0)
    });
  }
  let rAuto = 0;
  // 【変更 0.904】行を読む所を関数にした (塊ごとに呼ぶ。中身は変えていない)
  const readRows = (data: Element | null) => {
  for (const row of kids(data, 'row')) {
    const r = num(at(row, 'r'), rAuto + 1);
    rAuto = r;
    const rec: XlRow = {
      ht: num(at(row, 'ht'), null),
      hidden: xsdBool(at(row, 'hidden'), false),
      s: xsdBool(at(row, 'customFormat'), false) ? num(at(row, 's'), 0) : null,   // 【変更 0.651】"true" も真 (W03)
      cells: new Map()
    };
    let cAuto = 0;
    for (let ce = row.firstElementChild; ce; ce = ce.nextElementSibling) {
      if (ce.localName !== 'c') continue;
      const ref = ce.getAttribute('r');
      const col = ref ? decodeRef(ref).c : cAuto + 1;
      cAuto = col;
      const t = ce.getAttribute('t') || 'n';
      const s = num(ce.getAttribute('s'), 0);
      let v = null, rich = null, kind = t;
      const ve = kid(ce, 'v');
      if (t === 's') {
        const e = sst[num(ve ? ve.textContent : null, -1)];
        if (e) { v = e.text; rich = e.runs || null; }
        kind = 's';
      } else if (t === 'inlineStr') {
        const is = kid(ce, 'is');
        if (is) { const e = readRichText(is, theme, styles.indexed); v = e.text; rich = e.runs || null; }
        kind = 's';
      } else if (t === 'str') { v = ve ? unescapeX(ve.textContent) : ''; kind = 's'; }
      else if (t === 'b') { v = ve ? ve.textContent.trim() === '1' : null; }
      else if (t === 'e') { v = ve ? ve.textContent : null; }
      else if (t === 'd') {
        // ISO 形式の日付 → 通し番号
        const ms = ve ? Date.parse(ve.textContent.trim() + (/(?:[zZ]|[+-]\d\d:?\d\d)$/.test(ve.textContent.trim()) || !/T/.test(ve.textContent) ? '' : 'Z')) : NaN;
        // 【変更 0.200】ブックの日付の基準 (1900 年 / 1904 年) に合わせる (コードレビュー_0184・0193・0199)。
        // 0.199 までは常に 1900 年基準で数えていたので、1904 年基準のブックでは表示が 1462 日先にずれた。
        // 1900 年基準の 1900-03-01 より前は、表示側 parts() の 1900-02-29 (Excel にだけある日) の扱いに合わせる。
        v = !isFinite(ms) ? null : date1904 ? (ms - Date.UTC(1904, 0, 1)) / 86400000
          : (ms - (ms < Date.UTC(1900, 2, 1) ? Date.UTC(1899, 11, 31) : Date.UTC(1899, 11, 30))) / 86400000;
        kind = 'n';
      } else {
        v = ve ? num(ve.textContent, null) : null;
        kind = 'n';
      }
      if (v === null && !s) continue;
      rec.cells.set(col, { v, t: kind, s, rich });
    }
    sh.rows.set(r, rec);
  }
  };
  let pieceOk = !!split;
  if (split) {
    for (let k = 0; k < split.count; k++) {
      let pd: Document | null = null;
      try { pd = parseXml(split.piece(k), part); } catch (e) { pd = null; }
      const data = pd && !pd.getElementsByTagName('parsererror').length ? kid(pd.documentElement, 'sheetData') : null;
      if (!data) { pieceOk = false; break; }
      readRows(data);
      await new Promise<void>(resolve => setTimeout(resolve, 0));   // 塊の間で画面に手を離す
    }
  }
  if (!pieceOk) {
    // 丸ごと解析する (小さなシート・分けられなかったシート)。分けて読みかけた行は捨てて、読み直す
    if (split) { sh.rows.clear(); rAuto = 0; }
    readRows(kid(split && xmlText !== null ? parseXml(xmlText, part).documentElement : ws, 'sheetData'));
  }
  for (const m of kids(kid(ws, 'mergeCells'), 'mergeCell')) {
    const ref = at(m, 'ref');
    if (!ref) continue;   // 【修正 0.374】範囲の無い結合は飛ばす (0.373 までは "null" を範囲として読んでいた)
    const g = decodeRange(ref);
    if (g.r1 > 0 && g.c1 > 0) sh.merges.push(g);
  }
  const rels = await readRels(z, part);
  for (const hl of kids(kid(ws, 'hyperlinks'), 'hyperlink')) {
    const id = rid(hl), ref = at(hl, 'ref');
    const rr = id ? rels.get(id) : null;
    const url = rr && rr.external ? safeUrl(rr.target) : null;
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
  const dr = kid(ws, 'drawing');
  if (dr) {
    const id = rid(dr);
    const r = id ? rels.get(id) : null;
    if (r && !r.external) sh.drawings = await readSheetDrawing(z, r.target, theme, media, date1904);   // 【変更 0.964】グラフの日付の項目に 1904 年基準を渡す (0.963 のレビュー F-9)
  }
  return sh;
}

// シートの図 (画像・図形・グラフ)。位置はセルの番地 + EMU のずれで持つ。
export async function readSheetDrawing(z: OfficeZip, part: string, theme: OfficeTheme, media: OfficeMedia, date1904 = false): Promise<XlDrawing[]> {
  const doc = await z.xml(part);
  if (!doc) return [];
  const rels = await readRels(z, part);
  const out: XlDrawing[] = [];
  const anchorPos = (e: Element | null): XlAnchorPos | null => e ? {
    c: num(text(kid(e, 'col')), 0), cOff: num(text(kid(e, 'colOff')), 0),
    r: num(text(kid(e, 'row')), 0), rOff: num(text(kid(e, 'rowOff')), 0)
  } : null;
  for (const a of kids(doc.documentElement)) {
    const ln = a.localName;
    if (ln !== 'twoCellAnchor' && ln !== 'oneCellAnchor' && ln !== 'absoluteAnchor') continue;
    const ext = kid(a, 'ext'), pos = kid(a, 'pos');
    const node = kids(a).find(k => ['sp', 'pic', 'grpSp', 'cxnSp', 'graphicFrame', 'AlternateContent'].includes(k.localName));
    if (!node) continue;
    out.push({
      kind: ln, from: anchorPos(kid(a, 'from')), to: anchorPos(kid(a, 'to')),
      ext: ext ? { cx: num(at(ext, 'cx'), 0), cy: num(at(ext, 'cy'), 0) } : null,
      pos: pos ? { x: num(at(pos, 'x'), 0), y: num(at(pos, 'y'), 0) } : null,
      node, ctx: { z, part, rels, theme, media, date1904 }
    });
  }
  return out;
}

// 【追加 0.961】グラフシート (xl/chartsheets/sheetN.xml): 描画の部品 (drawing) の中のグラフ 1 つを読む。読めなければ null
export async function readChartSheet(z: OfficeZip, part: string, theme: OfficeTheme, date1904: boolean): Promise<OdfChart | null> {
  const rels = await readRels(z, part);
  const ws = await z.xml(part);
  const dr = kid(ws ? ws.documentElement : null, 'drawing');
  const id = rid(dr);
  const drRel = id ? rels.get(id) : null;
  if (!drRel || drRel.external) return null;
  const chartEl = chartPartOfDrawing(await z.xml(drRel.target));
  const cid = rid(chartEl);
  const cRel = cid ? (await readRels(z, drRel.target)).get(cid) : null;
  if (!cRel || cRel.external) return null;
  return readDmlChart(await z.xml(cRel.target), theme, date1904);
}
