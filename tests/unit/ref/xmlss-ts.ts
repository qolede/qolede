// 【追加 0.9839】0.9838 の src/office-core/xmlss.ts を凍結したもの (XML スプレッドシート 2003 の読みを rust/kernels/src/xmlss.rs に移した版と突き合わせる)
// =================================================================================================
// 【追加 0.1137】Excel 2002・2003 の「XML スプレッドシート 2003」(SpreadsheetML 2003。拡張子 .xml) を読む
//
// 根は <Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet">。先頭に <?mso-application progid="Excel.Sheet"?> が付く。
// 書式は <Styles> の <Style ss:ID> (ss:Parent で親を受け継ぐ)、シートは <Worksheet ss:Name> の <Table> の <Column>・<Row>・<Cell>。
// セルの位置は ss:Index (1 始まり) が無ければ前のセルの次 (横の結合 ss:MergeAcross の分を飛ばす)。値は <Data ss:Type>
// (Number・String・DateTime・Boolean・Error)。書式付きの文字は <ss:Data> の中の HTML 風の要素 (<B>・<I>・<U>・<S>・<Sup>・
// <Sub>・<Font html:Color>)。幅・高さは pt。数式は R1C1 の形 (見せるときは A1 の形に直す)。
// 画像・グラフ・条件付き書式・コメントはこの形式に入らない (グラフは保存のときに落ちる)。
// 0.1136 までは、ただの XML として木で出していた (内蔵の読み取りは「対応していません」と断った)。
// =================================================================================================
import { ODS_MATERIAL_REPEAT, SHEET_COLS, SHEET_LINKS, SHEET_ROWS, XMLSS_CELLS } from '../../../src/common/limits';
import { OfficeError, cleanFont, hex6, ooxmlNum, parseXml, propDate, safeUrl } from '../../../src/office-core/common/prelude';
import { maxDigitWidth } from '../../../src/office-core/common/sheet-view';
import type { DocProps } from '../../../src/office-core/common/cfb';
import type { XlAlign, XlBorder, XlBorderSide, XlCell, XlCol, XlFont, XlRow, XlRun, XlSheet, XlSheetEntry, XlWorkbook, XlXf } from '../../../src/office-core/ooxml/xlsx';

const SS = 'urn:schemas-microsoft-com:office:spreadsheet';

/** 先頭の文字 (数 KB) が XML スプレッドシート 2003 か */
export function isSpreadsheetMl(head: string): boolean {
  const h = head.replace(/^﻿/, '');
  return /<(?:[\w.-]+:)?Workbook\b[^>]*xmlns(?::[\w.-]+)?="urn:schemas-microsoft-com:office:spreadsheet"/.test(h);
}

const local = (e: Element) => e.localName || e.nodeName.replace(/^.*:/, '');
const kids = (e: Element | null | undefined, name?: string) => {
  const out: Element[] = [];
  if (!e) return out;
  for (let n = e.firstElementChild; n; n = n.nextElementSibling) if (!name || local(n) === name) out.push(n);
  return out;
};
const kid = (e: Element | null | undefined, name: string) => kids(e, name)[0] || null;
/** ss: の属性 (名前空間の付かない同じ名前も見る) */
const sa = (e: Element | null | undefined, name: string): string | null => {
  if (!e) return null;
  const v = e.getAttributeNS(SS, name);
  if (v !== null && v !== '') return v;
  return e.getAttribute('ss:' + name) ?? e.getAttribute(name);
};
const on = (v: string | null) => v === '1' || v === 'true' || v === 'True';

// ---- 書式 ---------------------------------------------------------------------------------------
/** 名前付きの表示形式 (Excel が「General Number」などの名前で書くもの) */
const NAMED_FMT: Record<string, string> = {
  'General': 'General', 'General Number': 'General', 'General Date': 'yyyy/m/d h:mm', 'Long Date': 'yyyy"年"m"月"d"日"',
  'Medium Date': 'dd-mmm-yy', 'Short Date': 'yyyy/m/d', 'Long Time': 'h:mm:ss', 'Medium Time': 'h:mm AM/PM', 'Short Time': 'h:mm',
  'Currency': '"¥"#,##0;[Red]"¥"\\-#,##0', 'Euro Currency': '"€"#,##0.00', 'Fixed': '0.00', 'Standard': '#,##0.00', 'Percent': '0.00%',
  'Scientific': '0.00E+00', 'Yes/No': '"Yes";"Yes";"No"', 'True/False': '"True";"True";"False"', 'On/Off': '"On";"On";"Off"'
};
const H_ALIGN: Record<string, string> = { Left: 'left', Center: 'center', Right: 'right', Fill: 'fill', Justify: 'justify',
  CenterAcrossSelection: 'centerContinuous', Distributed: 'distributed', JustifyDistributed: 'distributed' };
const V_ALIGN: Record<string, string> = { Top: 'top', Center: 'center', Bottom: 'bottom', Justify: 'justify', Distributed: 'distributed', JustifyDistributed: 'distributed' };

/** 罫線 1 辺 (ss:LineStyle と ss:Weight 0〜3) を xlsx の線の名前に */
export function xmlssBorder(lineStyle: string | null, weight: string | null, color: string | null): XlBorderSide | null {
  if (!lineStyle || lineStyle === 'None') return null;
  const w = ooxmlNum(weight, 0);
  const thick = w >= 2;
  let style: string;
  switch (lineStyle) {
    case 'Double': style = 'double'; break;
    case 'Dot': style = 'dotted'; break;
    case 'Dash': style = thick ? 'mediumDashed' : 'dashed'; break;
    case 'DashDot': style = thick ? 'mediumDashDot' : 'dashDot'; break;
    case 'DashDotDot': style = thick ? 'mediumDashDotDot' : 'dashDotDot'; break;
    case 'SlantDashDot': style = 'slantDashDot'; break;
    default: style = w >= 3 ? 'thick' : (w === 2 ? 'medium' : (w <= 0 ? 'hair' : 'thin'));
  }
  return { style, color: hex6(color) || '#000000' };
}

interface StyleProps { font: Record<string, string>; align: Record<string, string>; border: Record<string, XlBorderSide | null>; fill: string | null | undefined; fmt: string | null; }
// Excel 2003 XML のスタイル要素 1 つの性質 (書体・揃え・枠線・塗り・表示形式) を読む
function ownProps(st: Element): Partial<StyleProps> {
  const p: Partial<StyleProps> = {};
  const f = kid(st, 'Font');
  if (f) {
    p.font = {};
    for (const k of ['FontName', 'Size', 'Color', 'Bold', 'Italic', 'Underline', 'StrikeThrough', 'VerticalAlign']) { const v = sa(f, k); if (v !== null) p.font[k] = v; }
  }
  const a = kid(st, 'Alignment');
  if (a) {
    p.align = {};
    for (const k of ['Horizontal', 'Vertical', 'WrapText', 'Indent', 'Rotate', 'ShrinkToFit', 'VerticalText']) { const v = sa(a, k); if (v !== null) p.align[k] = v; }
  }
  const b = kid(st, 'Borders');
  if (b) {
    p.border = {};
    for (const e of kids(b, 'Border')) {
      const pos = sa(e, 'Position');
      if (pos === 'Left' || pos === 'Right' || pos === 'Top' || pos === 'Bottom' || pos === 'DiagonalLeft' || pos === 'DiagonalRight') p.border[pos] = xmlssBorder(sa(e, 'LineStyle'), sa(e, 'Weight'), sa(e, 'Color'));
    }
  }
  const i = kid(st, 'Interior');
  if (i) {
    const pat = sa(i, 'Pattern');
    // 模様 (Gray50 など) は塗りの色だけを使う (模様の色 ss:PatternColor は描かない)
    p.fill = pat === 'None' ? null : (hex6(sa(i, 'Color')) || (pat && pat !== 'Solid' ? hex6(sa(i, 'PatternColor')) : null));
  }
  const n = kid(st, 'NumberFormat');
  if (n) { const f2 = sa(n, 'Format'); p.fmt = f2 === null ? 'General' : (NAMED_FMT[f2] || f2); }
  return p;
}
// 書体の性質を書体 (XlFont) にする。無いものはブックの既定
function fontOf(t: Record<string, string>, base: { name: string; sz: number }): XlFont {
  const u = t['Underline'];
  const va = t['VerticalAlign'];
  return {
    name: cleanFont(t['FontName'] || base.name), sz: t['Size'] ? ooxmlNum(t['Size'], base.sz) : base.sz,
    b: on(t['Bold'] ?? null), i: on(t['Italic'] ?? null),
    u: u && u !== 'None' ? (/^Double/.test(u) ? 'double' : 'single') : null,
    strike: on(t['StrikeThrough'] ?? null), color: hex6(t['Color']) || null,
    va: va === 'Superscript' ? 'superscript' : (va === 'Subscript' ? 'subscript' : null)
  };
}
// スタイルの性質をセルの書式 (XlXf) にする
function xfOf(p: StyleProps, base: { name: string; sz: number }): XlXf {
  const a = p.align;
  const h = a['Horizontal'] ? (H_ALIGN[a['Horizontal']] || null) : null;
  const v = a['Vertical'] ? (V_ALIGN[a['Vertical']] || null) : null;
  const wrap = on(a['WrapText'] ?? null), shrink = on(a['ShrinkToFit'] ?? null);
  const deg = Math.max(-90, Math.min(90, Math.round(ooxmlNum(a['Rotate'], 0))));
  const rot = on(a['VerticalText'] ?? null) ? 255 : (deg >= 0 ? deg : 90 - deg);
  const indent = Math.max(0, Math.round(ooxmlNum(a['Indent'], 0)));
  const align: XlAlign | null = (h || v || wrap || shrink || rot || indent) ? { h, v, wrap, indent, rot, shrink } : null;
  const bd = p.border;
  const border: XlBorder = { l: bd['Left'] || null, r: bd['Right'] || null, t: bd['Top'] || null, b: bd['Bottom'] || null };
  // 【追加 0.3483】斜線 (DiagonalRight = 左下から右上、DiagonalLeft = 左上から右下)
  if (bd['DiagonalRight']) border.up = bd['DiagonalRight'];
  if (bd['DiagonalLeft']) border.down = bd['DiagonalLeft'];
  const hasBorder = !!(border.l || border.r || border.t || border.b || border.up || border.down);
  return { font: fontOf(p.font, base), fill: p.fill || null, border: hasBorder ? border : null, align, fmt: p.fmt || 'General' };
}

// ---- 値 -----------------------------------------------------------------------------------------
/** 「2024-04-01T09:30:00.000」を Excel の日付の通し番号 (1900 年の方式。1904 年の方式なら shift を引く) に */
export function xmlssDateSerial(s: string | null, date1904 = false): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?)?/.exec((s || '').trim());
  if (!m) return null;
  const t = Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0), m[7] ? Math.round(+('0.' + m[7]) * 1000) : 0);
  let d = (t - Date.UTC(1899, 11, 30)) / 86400000;
  // 1900 年 3 月 1 日より前は、Excel の 1900 年 2 月 29 日 (無い日) の分だけずれる。時刻だけ (1899-12-31) は 0 日目の時刻
  if (d < 61 && d >= 1) d -= 1;
  else if (d < 1 && d >= 0) d = d % 1;
  if (date1904) d -= 1462;
  return Math.round(d * 864e5) / 864e5;
}
const colName = (c: number) => { let s = ''; for (let n = c; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; };
/** R1C1 の数式 (=R[-1]C+RC[2]、=SUM(R2C3:R5C3)) を、見せるための A1 の形に (r・c はそのセルの行・列) */
export function xmlssFormulaText(f: string, r: number, c: number): string {
  return f.split(/("(?:[^"]|"")*"?)/).map((part, i) => i % 2 ? part : part.replace(/(^|[^A-Za-z0-9_.])R(\[-?\d+\]|\d+)?C(\[-?\d+\]|\d+)?(?![A-Za-z0-9_(])/g,
    (all, pre: string, rr?: string, cc?: string) => {
      const pick = (x: string | undefined, here: number) => !x ? { n: here, abs: false } : (x[0] === '[' ? { n: here + parseInt(x.slice(1), 10), abs: false } : { n: parseInt(x, 10), abs: true });
      const R = pick(rr, r), C = pick(cc, c);
      if (R.n < 1 || C.n < 1 || R.n > SHEET_ROWS || C.n > SHEET_COLS) return all;
      return pre + (C.abs ? '$' : '') + colName(C.n) + (R.abs ? '$' : '') + R.n;
    })).join('');
}
/** <Data> の中の書式付きの文字 (<B>・<Font html:Color> など)。書式が無ければ runs は null */
function richOf(data: Element, cellFont: XlFont | null, base: { name: string; sz: number }): { text: string; runs: XlRun[] | null } {
  const runs: XlRun[] = [];
  let styled = false;
  const f0: XlFont = cellFont || fontOf({}, base);
  const push = (s: string, f: XlFont) => {
    if (!s) return;
    const last = runs[runs.length - 1];
    if (last && last.font === f) last.text += s; else runs.push({ text: s, font: f });
  };
  const walk = (el: Element, f: XlFont, depth: number) => {
    if (depth > 20) return;
    for (let n = el.firstChild; n; n = n.nextSibling) {
      if (n.nodeType === 3 || n.nodeType === 4) { push(n.nodeValue || '', f); continue; }
      if (n.nodeType !== 1) continue;
      const e = n as Element, k = local(e).toUpperCase();
      let g: XlFont = f;
      if (k === 'B') g = { ...f, b: true };
      else if (k === 'I') g = { ...f, i: true };
      else if (k === 'U') g = { ...f, u: 'single' };
      else if (k === 'S') g = { ...f, strike: true };
      else if (k === 'SUP') g = { ...f, va: 'superscript' };
      else if (k === 'SUB') g = { ...f, va: 'subscript' };
      else if (k === 'FONT') {
        const at = (nm: string) => e.getAttribute('html:' + nm) ?? e.getAttribute(nm) ?? e.getAttributeNS('http://www.w3.org/TR/REC-html40', nm);
        const sz = at('Size');
        g = { ...f, name: cleanFont(at('Face')) || f.name, color: hex6(at('Color')) || f.color, sz: sz ? ooxmlNum(sz, f.sz || base.sz) : f.sz };
      } else if (k === 'BR') { push('\n', f); continue; }
      if (g !== f) styled = true;
      walk(e, g, depth + 1);
    }
  };
  walk(data, f0, 0);
  const text = runs.map(x => x.text).join('');
  return { text, runs: styled ? runs : null };
}

// ---- ブック -------------------------------------------------------------------------------------
/** XML スプレッドシート 2003 の文字を読む */
export function readSpreadsheetMl(text: string, notes?: string[]): { wb: XlWorkbook; props: DocProps } {
  const doc = parseXml(text, 'XML スプレッドシート', notes);
  const root = doc.documentElement;
  if (!root || local(root) !== 'Workbook') throw new OfficeError('Excel の XML スプレッドシートとして読めませんでした。');
  // 文書のプロパティ
  const dp = kid(root, 'DocumentProperties');
  // 文書の情報の項目 n の字 (空なら undefined)
  const txt = (n: string) => { const e = kid(dp, n); const s = e?.textContent ? e.textContent.trim() : ''; return s || undefined; };
  const date = (n: string) => propDate(txt(n));   // 【変更 0.2281】日付だけ・無い日は prelude の propDate で (48 回目のレビュー R2)
  const props: DocProps = { title: txt('Title'), subject: txt('Subject'), creator: txt('Author'), lastModifiedBy: txt('LastAuthor'),
    created: date('Created'), modified: date('LastSaved'), application: 'Microsoft Excel (XML スプレッドシート 2003)' };
  for (const k of Object.keys(props) as (keyof DocProps)[]) if (props[k] === undefined) delete props[k];
  const ewb = kid(root, 'ExcelWorkbook');
  const date1904 = !!kid(ewb, 'Date1904');
  // 書式 (ss:Parent をたどって重ねる。Default が既定)
  const styleEls = new Map<string, Element>();
  for (const st of kids(kid(root, 'Styles'), 'Style')) { const id = sa(st, 'ID'); if (id) styleEls.set(id, st); }
  const merged = new Map<string, StyleProps>();
  const propsOf = (id: string, seen: Set<string> = new Set()): StyleProps => {
    const hit = merged.get(id);
    if (hit) return hit;
    const st = styleEls.get(id);
    const out: StyleProps = { font: {}, align: {}, border: {}, fill: undefined, fmt: null };
    if (st && !seen.has(id)) {
      seen.add(id);
      const parent = sa(st, 'Parent') || (id !== 'Default' ? 'Default' : null);
      if (parent && styleEls.has(parent)) {
        const pp = propsOf(parent, seen);
        Object.assign(out.font, pp.font); Object.assign(out.align, pp.align); Object.assign(out.border, pp.border);
        out.fill = pp.fill; out.fmt = pp.fmt;
      }
      const own = ownProps(st);
      if (own.font) Object.assign(out.font, own.font);
      if (own.align) Object.assign(out.align, own.align);
      if (own.border) out.border = own.border;   // 罫線は <Borders> ごと置き換わる (Excel が書き出す形は 4 辺を全部書く)
      if (own.fill !== undefined) out.fill = own.fill;
      if (own.fmt) out.fmt = own.fmt;
    }
    merged.set(id, out);
    return out;
  };
  const dft = propsOf('Default');
  const defaultFont = { name: cleanFont(dft.font['FontName']) || 'ＭＳ Ｐゴシック', sz: ooxmlNum(dft.font['Size'], 11) };
  const xfs: XlXf[] = [xfOf(dft, defaultFont)];
  const xfIdx = new Map<string, number>([['Default', 0]]);
  const xfFor = (id: string | null): number => {
    if (!id) return 0;
    const hit = xfIdx.get(id);
    if (hit !== undefined) return hit;
    if (!styleEls.has(id)) { xfIdx.set(id, 0); return 0; }
    xfs.push(xfOf(propsOf(id), defaultFont));
    xfIdx.set(id, xfs.length - 1);
    return xfs.length - 1;
  };
  const mdw = maxDigitWidth(defaultFont.name, defaultFont.sz);
  const ptToCh = (pt: number) => (pt * 96 / 72) / mdw;
  // シート
  const sheets: XlSheetEntry[] = [];
  let active = Math.max(0, ooxmlNum(kid(ewb, 'ActiveSheet')?.textContent, 0));
  const wsEls = kids(root, 'Worksheet');
  wsEls.forEach((ws, i) => {
    const opt = kid(ws, 'WorksheetOptions');
    const vis = kid(opt, 'Visible')?.textContent?.trim() || '';
    if (!kid(ewb, 'ActiveSheet') && kid(opt, 'Selected')) active = i;
    sheets.push({ name: sa(ws, 'Name') || ('Sheet' + (i + 1)), state: vis === 'SheetHidden' ? 'hidden' : (vis === 'SheetVeryHidden' ? 'veryHidden' : 'visible'),
      kind: 'sheet', load: async () => readTable(ws, opt, xfFor, xfs, defaultFont, ptToCh, date1904) });
  });
  if (!sheets.length) throw new OfficeError('シートが 1 枚もありませんでした。');
  if (!sheets[active] || sheets[active].state !== 'visible') active = Math.max(0, sheets.findIndex(s => s.state === 'visible'));
  return { wb: { format: 'xmlss', date1904, sheets, active, xfs, defaultFont }, props };
}

// Worksheet の Table (列・行・セル・結合・リンク) を読んでシートにする
function readTable(ws: Element, opt: Element | null, xfFor: (id: string | null) => number, xfs: XlXf[], base: { name: string; sz: number },
  ptToCh: (pt: number) => number, date1904: boolean): XlSheet {
  const tb = kid(ws, 'Table');
  const num = (e: Element | null, n: string) => { const v = kid(e, n); return v?.textContent ? ooxmlNum(v.textContent.trim(), 0) : 0; };
  const sh: XlSheet = {
    rows: new Map(), cols: [], merges: [], links: new Map(), drawings: [], freeze: null,
    showGrid: !kid(opt, 'DoNotDisplayGridlines'), showZeros: !kid(opt, 'DoNotDisplayZeros'),
    defRowHt: sa(tb, 'DefaultRowHeight') ? ooxmlNum(sa(tb, 'DefaultRowHeight'), 13.5) : null,
    defColW: sa(tb, 'DefaultColumnWidth') ? ptToCh(ooxmlNum(sa(tb, 'DefaultColumnWidth'), 48)) : null,
    baseColW: 8, zeroHeight: false
  };
  if (kid(opt, 'FreezePanes')) {
    const rows = num(opt, 'SplitHorizontal'), cols = num(opt, 'SplitVertical');
    if (rows > 0 || cols > 0) sh.freeze = { rows, cols };
  }
  if (!tb) return sh;
  const tableStyle = sa(tb, 'StyleID');
  // 列
  let c0 = 0;
  const colStyle: (string | null)[] = [];
  for (const e of kids(tb, 'Column')) {
    const at = ooxmlNum(sa(e, 'Index'), 0);
    const min = at > 0 ? at : c0 + 1;
    const max = Math.min(SHEET_COLS, min + Math.max(0, ooxmlNum(sa(e, 'Span'), 0)));
    if (min > SHEET_COLS) break;
    const w = sa(e, 'Width');
    const st = sa(e, 'StyleID');
    const col: XlCol = { min, max, width: w !== null ? ptToCh(ooxmlNum(w, 0)) : null, hidden: on(sa(e, 'Hidden')), s: st ? xfFor(st) : 0 };
    sh.cols.push(col);
    if (st) for (let c = min; c <= Math.min(max, 1024); c++) colStyle[c] = st;
    c0 = max;
  }
  // 【変更 0.1139】「選択範囲内で中央」の空のセルも残す (左のセルの文字をまたいで置く幅になる)
  const visibleXf = (s: number) => { const x = xfs[s]; return !!x && !!(x.fill || x.border || (x.align && x.align.h === 'centerContinuous')); };
  // 行
  let r0 = 0, cells = 0;
  for (const row of kids(tb, 'Row')) {
    const at = ooxmlNum(sa(row, 'Index'), 0);
    const r = at > 0 ? at : r0 + 1;
    if (r > SHEET_ROWS || cells > XMLSS_CELLS) break;
    const span = Math.max(0, Math.min(SHEET_ROWS - r, ooxmlNum(sa(row, 'Span'), 0)));
    const ht = sa(row, 'Height') !== null ? ooxmlNum(sa(row, 'Height'), 0) : null;
    const hidden = on(sa(row, 'Hidden'));
    const rowStyle = sa(row, 'StyleID');
    const built = new Map<number, XlCell>();
    let cc = 0;
    for (const ce of kids(row, 'Cell')) {
      const ci = ooxmlNum(sa(ce, 'Index'), 0);
      const c = ci > 0 ? ci : cc + 1;
      if (c > SHEET_COLS) break;
      const across = Math.max(0, ooxmlNum(sa(ce, 'MergeAcross'), 0)), down = Math.max(0, ooxmlNum(sa(ce, 'MergeDown'), 0));
      cc = c + across;
      const styleId = sa(ce, 'StyleID') || rowStyle || colStyle[c] || tableStyle;
      const s = xfFor(styleId);
      const data = kid(ce, 'Data');
      const type = sa(data, 'Type');
      let v: XlCell['v'] = null, t = 'n';
      let rich: XlRun[] | null = null;
      if (data) {
        const raw = data.textContent || '';
        switch (type) {
          case 'Number': { const n = Number(raw.trim()); v = raw.trim() !== '' && Number.isFinite(n) ? n : raw; if (typeof v === 'string') t = 's'; break; }
          case 'DateTime': { const d = xmlssDateSerial(raw, date1904); v = d === null ? raw : d; if (d === null) t = 's'; break; }
          case 'Boolean': v = raw.trim() === '1' || /^true$/i.test(raw.trim()); t = 'b'; break;
          case 'Error': v = raw.trim() || '#N/A'; t = 'e'; break;
          default: {
            const x = data.firstElementChild ? richOf(data, xfs[s] ? xfs[s].font : null, base) : { text: raw, runs: null };
            v = x.text; t = 's'; rich = x.runs;
          }
        }
      }
      const any = v !== null && v !== '';
      if (any || across || down || visibleXf(s)) {
        const cell: XlCell = { v, t, s, rich };
        const f = sa(ce, 'Formula');
        if (f) cell.f = xmlssFormulaText(f, r, c);
        built.set(c, cell);
        cells++;
      }
      // 【修正 0.5551】結合の範囲はシートの端で抑えるだけにする (大きすぎる結合は xlsx と同じく表 sheet-view が使わない)。0.5541 までは
      // 10 万行・2,000 列に縮めて残したので、列全体を結合した (ss:MergeDown="1048575") シートに空の行が 10 万行並んだ
      if (across || down) sh.merges.push({ r1: r, c1: c, r2: Math.min(SHEET_ROWS, r + down), c2: Math.min(SHEET_COLS, c + across) });
      const href = safeUrl(sa(ce, 'HRef'));
      if (href && sh.links.size < SHEET_LINKS) sh.links.set(r + ',' + c, href);
    }
    // 【修正 0.5551】セルの無い行の繰り返し (ss:Span) は ODS と同じく 1,024 行まで並べ、残りは 1 つの続いた行 (rowRuns) にする。
    // 0.5541 までは高さだけの行を Span の数だけ 1 行ずつ作り、ss:Span="1048575" の 1 行で 100 万行・数百 MB になった
    const custom = ht !== null || hidden;
    for (let i = 0; i <= span; i++) {
      if (built.size || (custom && i < ODS_MATERIAL_REPEAT)) sh.rows.set(r + i, { ht, hidden, s: rowStyle ? xfFor(rowStyle) : null, cells: i === 0 ? built : new Map(built) } as XlRow);
      else {
        if (custom) (sh.rowRuns || (sh.rowRuns = [])).push({ r1: r + i, r2: r + span, ht, hidden });
        break;
      }
      if (i > 0) cells += built.size;
      if (cells > XMLSS_CELLS) break;
    }
    r0 = r + span;
  }
  return sh;
}
