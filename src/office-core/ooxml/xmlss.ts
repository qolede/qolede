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
// 【変更 0.9839】読み (XML・書式・セル・数式の A1 の形・日付の通し番号) は rust/kernels/src/xmlss.rs (と XML の読み手 xml.rs) に移した。
// ここは部品の返す JSON を物 (Map) にし、幅を pt から文字の数に直す (書体の数字の幅は画面で測る) だけ。0.9838 までの TS は tests/unit/ref/xmlss-ts.ts。
// =================================================================================================
import { ODS_MATERIAL_REPEAT, SHEET_COLS, SHEET_LINKS, SHEET_ROWS, XMLSS_CELLS } from '../../common/limits';
import { takeResult, withKernels } from '../../common/wasm/kernels';
import { OfficeError, XML_BROKEN_NOTE, propDate } from '../common/prelude';
import { maxDigitWidth } from '../common/sheet-view';
import type { DocProps } from '../common/cfb';
import type { XlCell, XlCol, XlRow, XlSheet, XlSheetEntry, XlWorkbook, XlXf } from './xlsx';

/* 先頭の文字 (数 KB) が XML スプレッドシート 2003 か */
export function isSpreadsheetMl(head: string): boolean {
  const h = head.replace(/^\uFEFF/, '');
  return /<(?:[\w.-]+:)?Workbook\b[^>]*xmlns(?::[\w.-]+)?="urn:schemas-microsoft-com:office:spreadsheet"/.test(h);
}

/* 部品の返すシート (幅は pt。セルの行は builts の何番目かと、写しを作るか) */
interface RawSheet {
  showGrid: boolean; showZeros: boolean; defRowHt: number | null; defColWPt: number | null; freeze: { rows: number; cols: number } | null;
  cols: { min: number; max: number; widthPt: number | null; hidden: boolean; s: number }[];
  merges: [number, number, number, number][]; links: [number, number, string][]; builts: [number, XlCell][][];
  rows: [number, number | null, boolean, number | null, number, 0 | 1][];
  rowRuns?: { r1: number; r2: number; ht: number | null; hidden: boolean }[];
}
interface RawBook {   // 部品の返すブック
  props: Record<string, string>; date1904: boolean; active: number; sheets: { name: string; state: 'visible' | 'hidden' | 'veryHidden' }[];
  defaultFont: { name: string; sz: number }; xfs: XlXf[];
}

/* XML スプレッドシート 2003 の文字を読む */
export function readSpreadsheetMl(text: string, notes?: string[]): { wb: XlWorkbook; props: DocProps } {
  const { broken, book, sheets: raws } = withKernels((k, put) => {
    const u16 = new Uint16Array(text.length);
    for (let i = 0; i < text.length; i++) u16[i] = text.charCodeAt(i);
    const w = put(new Uint8Array(u16.buffer));
    const lim = put(new Uint8Array(new Float64Array([SHEET_ROWS, SHEET_COLS, XMLSS_CELLS, SHEET_LINKS, ODS_MATERIAL_REPEAT]).buffer));
    const rc = k.xmlss_read(w.ptr, text.length, lim.ptr);
    if (rc === -1) throw new OfficeError('XML スプレッドシート を読めませんでした (XML として壊れています)。');
    if (rc === -2) throw new OfficeError('Excel の XML スプレッドシートとして読めませんでした。');
    if (rc === -3) throw new OfficeError('シートが 1 枚もありませんでした。');
    const v = new Float64Array(k.memory.buffer, k.f64_ptr() >>> 0, k.f64_len() >>> 0).slice();
    k.f64_free();
    const blob = takeResult(k), dec = new TextDecoder();
    const json = (o: number, n: number) => dec.decode(blob.subarray(o, o + n));   // 範囲の JSON の文字
    const sheets: string[] = [];
    for (let i = 0; i < v[3]; i++) sheets.push(json(v[4 + 2 * i], v[5 + 2 * i]));
    return { broken: v[0] === 1, book: JSON.parse(json(v[1], v[2])) as RawBook, sheets };
  });
  if (broken && notes && !notes.includes(XML_BROKEN_NOTE)) notes.push(XML_BROKEN_NOTE);
  const p = book.props;
  const props: DocProps = { title: p.title, subject: p.subject, creator: p.creator, lastModifiedBy: p.lastModifiedBy,
    created: propDate(p.created), modified: propDate(p.modified), application: 'Microsoft Excel (XML スプレッドシート 2003)' };
  for (const key of Object.keys(props) as (keyof DocProps)[]) if (props[key] === undefined) delete props[key];
  const { defaultFont, xfs } = book;
  const mdw = maxDigitWidth(defaultFont.name, defaultFont.sz);
  const ptToCh = (pt: number) => (pt * 96 / 72) / mdw;   // pt を列幅の字数に
  const sheets: XlSheetEntry[] = book.sheets.map((e, i) => ({ name: e.name, state: e.state, kind: 'sheet', load: async () => toSheet(JSON.parse(raws[i]) as RawSheet, ptToCh) }));
  return { wb: { format: 'xmlss', date1904: book.date1904, sheets, active: book.active, xfs, defaultFont }, props };
}

// 部品の返すシートを XlSheet (行・セルは Map) に
function toSheet(r: RawSheet, ptToCh: (pt: number) => number): XlSheet {
  const sh: XlSheet = {
    rows: new Map(), cols: r.cols.map((c): XlCol => ({ min: c.min, max: c.max, width: c.widthPt === null ? null : ptToCh(c.widthPt), hidden: c.hidden, s: c.s })),
    merges: r.merges.map(([r1, c1, r2, c2]) => ({ r1, c1, r2, c2 })), links: new Map(r.links.map(([row, col, href]) => [row + ',' + col, href])),
    drawings: [], freeze: r.freeze, showGrid: r.showGrid, showZeros: r.showZeros, defRowHt: r.defRowHt,
    defColW: r.defColWPt === null ? null : ptToCh(r.defColWPt), baseColW: 8, zeroHeight: false
  };
  const builts = r.builts.map(b => new Map<number, XlCell>(b));
  for (const [row, ht, hidden, s, bi, copy] of r.rows) sh.rows.set(row, { ht, hidden, s, cells: copy ? new Map(builts[bi]) : builts[bi] } as XlRow);
  if (r.rowRuns) sh.rowRuns = r.rowRuns;
  return sh;
}
