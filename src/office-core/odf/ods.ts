// =================================================================================================
// 【追加 0.614】OpenDocument の表計算 (.ods・.ots・.fods) を読む
//
// LibreOffice などが書く ODF の表計算を、xlsx・xls と同じブックの模型 (XlWorkbook) にして、
// 表の描画は SheetView に任せる。同梱のライブラリは増やさない (ZIP は common/archive/zip.ts、展開は DecompressionStream)。
//   .ods・.ots: ZIP の中の content.xml (シートと自動の書式)・styles.xml (名前の付いた書式と表示形式)・
//               settings.xml (開いていたシート・固定した行と列・枠線)・meta.xml (文書のプロパティ)。
//   .fods     : 同じものが 1 つの XML (office:document) に入っている。画像は base64 で中に入る。
// 読むもの: シート (table:table)、行と列の繰り返し (上限あり)、セルの値の型、表示の文字 (text:p)、数式の文字列、
//   結合 (横と縦)、列の幅・行の高さ、セルの書式 (書体・太字・斜体・下線・取り消し線・色・塗り・罫線・揃え・
//   折り返し・字下げ・文字の向き)、表示形式 (number:*-style を numfmt の書式記号に直す。直せないものは
//   ファイルに書かれた表示の文字をそのまま出す)、非表示のシート・行・列、画像 (draw:frame の draw:image)。
// 数式は再計算しない (xlsx と同じく、保存されている計算結果を出す)。
// 参考にしたもの (コードは写していない): Spuds0588/OpenDocument-Engine-Suite の ods-engine (MIT)、
//   odf-kit (GitHubNewbie0/odf-kit、Apache-2.0) の読みの部分。
// 名前空間の接頭辞は書き手で変わりうるので、要素も属性も局所名で見る。試験用の DOM (happy-dom) は属性の
// localName に接頭辞を付けたまま返すので、属性は接頭辞を落として比べる (odfAttr)。
// 【変更 0.9911】XML の読み・書式・表示形式・セル・行と列・設定・文書の情報は rust/kernels/src/ods.rs (ods_read) に移した
// (0.9840 までの TypeScript は tests/unit/ref/ods-ts.ts)。ここは部品の結果 (JSON) を Map にし、画像・グラフの枠を置くだけ。
// 枠 (draw:frame) は、部品が返す元の文字の範囲と名前空間の宣言から、その小片だけを DOMParser で読む (グラフの読みを移すまでの橋)。
// =================================================================================================
import { ODS_FRAMES, ODS_MATERIAL_REPEAT, SHEET_COLS, SHEET_LINKS, SHEET_ROWS, ODS_CELLS } from '../../common/limits';
import { ignored } from '../../common/ignore';
import { base64ToBytes } from '../../common/wasm/base64';   // 【追加 0.1821】
import { takeResult, withKernels, utf16Bytes } from '../../common/wasm/kernels';   // 【追加 0.9911】
import { EMU_PER_PX, OfficeError, XML_BROKEN_NOTE, makeMedia, mediaFromBytes, parseXml, propDate } from '../common/prelude';
import { maxDigitWidth } from '../common/sheet-view';
import type { OfficeMedia, OfficeMediaRef, OfficeUrls, OfficeZip } from '../common/prelude';
import type { DocProps } from '../common/cfb';
import type { XlCell, XlCol, XlDrawing, XlRow, XlSheet, XlSheetEntry, XlWorkbook, XlXf } from '../ooxml/xlsx';
import { odfAttr, odfLenPx, odfChild, odfChildren } from './xml';
import { embeddedImage } from './math';   // 【変更 0.855】グラフと数式

// ---- ブック -------------------------------------------------------------------------------------
interface OdsSources {   // 読む材料 (XML と画像の置き場)
  content: string; styles: string | null; settings: string | null; meta: string | null;   // 【変更 0.9911】XML の文字 (fods は content だけ)
  flat: boolean;                 // 1 つの XML (fods)
  media: OfficeMedia | null;     // ZIP の中の画像 (fods は null。base64 を読む)
  urls: OfficeUrls; format: string;
  z?: OfficeZip | null;          // 【追加 0.854】埋め込みのグラフ (Object N/content.xml) を読むための器
  notes?: string[];              // 途中で壊れた XML の知らせ (fods)
}
/* 部品の返すシート (幅は px。セルの行は builts の何番目か (-1 は空の行) と、写しを作るか) */
interface RawSheet {
  rangeError?: true;
  showGrid: boolean; showZeros: boolean; freeze: { rows: number; cols: number } | null;
  cols: { min: number; max: number; widthPx: number | null; hidden: boolean; s: number }[];
  merges: [number, number, number, number][]; links: [number, number, string][]; builts: [number, XlCell][][];
  rows: [number, number | null, boolean, number, 0 | 1][];
  anchors: [number, number, number][];   // [枠の番号, 行, 列]
  shapes: number[];                      // シートに付いた枠の番号
  frames: [number, number | null, string][];   // [元の文字の始め, 終わり (閉じていなければ null), 名前空間の宣言]
  rowRuns?: { r1: number; r2: number; ht: number | null; hidden: boolean }[];
}
interface RawBook {   // 部品の返すブック
  date1904: boolean; active: number; sheets: { name: string; state: 'visible' | 'hidden' }[];
  defaultFont: { name: string; sz: number }; meta: Record<string, string>; xfs: XlXf[];
}

/* OpenDocument の表計算 (ods・fods) を読み、Excel と同じ形の帳簿 (XlWorkbook) と文書のプロパティにする */
export function readOds(src: OdsSources): { wb: XlWorkbook; props: DocProps } {
  const { broken, book, sheets: raws } = withKernels((k, put) => {
    const part = (t: string | null) => t ? { ptr: put(utf16Bytes(t)).ptr, len: t.length } : { ptr: 0, len: 0 };   // 文字を UTF-16 で部品のメモリーに置く (無ければ 0)
    const c = part(src.content), s = part(src.styles), g = part(src.settings), m = part(src.meta);
    const lim = put(new Uint8Array(new Float64Array([SHEET_ROWS, SHEET_COLS, ODS_CELLS, SHEET_LINKS, ODS_MATERIAL_REPEAT]).buffer));
    const rc = k.ods_read(c.ptr, c.len, s.ptr, s.len, g.ptr, g.len, m.ptr, m.len, src.flat ? 1 : 0, lim.ptr);
    if (rc === -1) throw new OfficeError(src.flat ? 'fods を読めませんでした (XML として壊れています)。' : 'content.xml を読めませんでした (XML として壊れています)。');
    if (rc === -4) throw new OfficeError('OpenDocument のフラット XML として読めませんでした。');
    if (rc === -6) throw new OfficeError(odfUnsupported(new TextDecoder().decode(takeResult(k))));
    if (rc === -2) throw new OfficeError('OpenDocument の表計算として読めませんでした (シートの本体がありません)。');
    if (rc === -3) throw new OfficeError('シートが 1 枚もありませんでした。');
    const v = new Float64Array(k.memory.buffer, k.f64_ptr() >>> 0, k.f64_len() >>> 0).slice();
    k.f64_free();
    const blob = takeResult(k), dec = new TextDecoder();
    const json = (o: number, n: number) => dec.decode(blob.subarray(o, o + n));   // 範囲の JSON の文字
    const sheets: string[] = [];
    for (let i = 0; i < v[3]; i++) sheets.push(json(v[4 + 2 * i], v[5 + 2 * i]));
    return { broken: v[0] === 1, book: JSON.parse(json(v[1], v[2])) as RawBook, sheets };
  });
  if (broken && src.flat && src.notes && !src.notes.includes(XML_BROKEN_NOTE)) src.notes.push(XML_BROKEN_NOTE);
  const { defaultFont, xfs } = book;
  const mdw = maxDigitWidth(defaultFont.name, defaultFont.sz);
  const sheets: XlSheetEntry[] = book.sheets.map((e, i) => ({ name: e.name, state: e.state, kind: 'sheet',
    load: async () => toSheet(JSON.parse(raws[i]) as RawSheet, mdw, src) }));
  return { wb: { format: src.format, date1904: book.date1904, sheets, active: book.active, xfs, defaultFont }, props: metaProps(book.meta) };
}
/* 文書のプロパティ (meta.xml、fods は office:meta。部品が返す文字の項目)。【変更 0.9912】odt も使う */
export function metaProps(m: Record<string, string>): DocProps {
  const out: DocProps = {};
  if (m.title) out.title = m.title;
  if (m.subject) out.subject = m.subject;
  if (m['initial-creator']) out.creator = m['initial-creator'];
  if (m.creator) out.lastModifiedBy = m.creator;
  if (!out.creator && out.lastModifiedBy) out.creator = out.lastModifiedBy;
  // 【変更 0.2261】日付だけ (2026-12-11) は、その日の PC の時刻の 0 時に。読み方は prelude の propDate
  const created = propDate(m['creation-date'] || ''), modified = propDate(m.date || '');
  if (created) out.created = created;
  if (modified) out.modified = modified;
  if (m.generator) out.application = m.generator;
  addOdfMeta(out, m.keywords || '', m.description || '', m['print-date'] || '', m['editing-cycles'] || '', m['editing-duration'] || '',
    (m['user-defined'] || '').split('\n').filter(Boolean).map(l => { const i = l.indexOf('\t'); return [l.slice(0, i), l.slice(i + 1)] as [string, string]; }));
  return out;
}
/* キーワード・説明・最終印刷・改訂の回数・編集の時間・利用者の項目を足す (内蔵の読み取りと、meta.xml を直に読む所で分け合う) */
function addOdfMeta(out: DocProps, keywords: string, description: string, printed: string, cycles: string, duration: string, custom: [string, string][]) {
  if (keywords) out.keywords = keywords;
  if (description) out.description = description;
  const lastPrinted = propDate(printed);
  if (lastPrinted) out.lastPrinted = lastPrinted;
  if (cycles) out.revision = cycles;
  const t = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:\d+(?:\.\d+)?S)?)?$/.exec(duration);   // ISO 8601 の期間
  const minutes = t ? Number(t[1] || 0) * 1440 + Number(t[2] || 0) * 60 + Number(t[3] || 0) : 0;
  if (minutes) out.totalTime = minutes;
  if (custom.length) out.custom = custom;
}
// 部品の返すシートを帳簿の形に
function toSheet(r: RawSheet, mdw: number, src: OdsSources): Promise<XlSheet> {
  // 0.9840 までと同じく、セルの文字の空白の数 (text:s の text:c) が負なら RangeError
  if (r.rangeError) throw new RangeError('Invalid count value');
  const sh: XlSheet = {
    rows: new Map(), cols: r.cols.map((c): XlCol => ({ min: c.min, max: c.max, width: c.widthPx !== null ? c.widthPx / mdw : null, hidden: c.hidden, s: c.s })),
    merges: r.merges.map(([r1, c1, r2, c2]) => ({ r1, c1, r2, c2 })), links: new Map(r.links.map(([row, col, href]) => [row + ',' + col, href])),
    drawings: [], freeze: r.freeze, showGrid: r.showGrid, showZeros: r.showZeros, defRowHt: null, defColW: null, baseColW: 8, zeroHeight: false
  };
  const builts = r.builts.map(b => new Map<number, XlCell>(b.map(([c, cell]) => { if (cell.f === undefined) delete cell.f; return [c, cell]; })));
  for (const [row, ht, hidden, bi, copy] of r.rows) sh.rows.set(row, { ht, hidden, s: null, cells: bi < 0 ? new Map() : (copy ? new Map(builts[bi]) : builts[bi]) } as XlRow);
  if (r.rowRuns) sh.rowRuns = r.rowRuns;
  return placeFrames(sh, r, src);
}

// ---- 画像 (draw:frame の draw:image) --------------------------------------------------------------
async function frameMedia(fr: Element, src: OdsSources): Promise<OfficeMediaRef | null> {
  // 【追加 0.854】埋め込みのグラフは SVG の絵にする (読めなければ、下の代わりの画像か枠)
  const obj = odfChild(fr, 'object');
  if (obj) {
    const m = await embeddedImage(obj, src.z || null, odfLenPx(odfAttr(fr, 'width')) || 0, odfLenPx(odfAttr(fr, 'height')) || 0, src.urls);   // 【変更 0.855】数式も
    if (m) return m;
  }
  // 【変更 0.3384】画像が 2 つ以上あるとき (1 つ目が SVG・2 つ目が PNG など) は、出せる最初のもの (突き合わせ E8)
  const imgs = odfChildren(fr, 'image');
  if (!imgs.length) return null;
  let last: OfficeMediaRef | null = null;
  for (const img of imgs) {
    last = await frameImage(img, src);
    if (last && last.url) return last;
  }
  return last;
}
// 画像の枠 (draw:image) の中身を引く: 包みの中のファイルか、埋め込んだ base64 か
async function frameImage(img: Element, src: OdsSources): Promise<OfficeMediaRef | null> {
  const href = odfAttr(img, 'href');
  if (href && src.media && !/^[a-z][a-z0-9+.-]*:/i.test(href)) {
    // 【変更】odt・odp と同じに、重ねた "./" を外し、無ければ %xx を戻して引く
    const rel = href.replace(/^(?:\.\/)+/, '');
    const m = await src.media.get(rel);
    if (m) return m;
    let dec = rel; try { dec = decodeURIComponent(rel); } catch { dec = rel; }
    return dec !== rel ? src.media.get(dec) : m;
  }
  const bin = odfChild(img, 'binary-data');
  if (bin?.textContent) {
    try {
      return mediaFromBytes(base64ToBytes(bin.textContent), src.urls, null);   // 【変更 0.1821】common/base64 (F1)
    } catch { return { url: null, kind: 'unknown' }; }
  }
  return { url: null, kind: 'unknown' };
}
/* "Sheet1.E10" / "'表 1'.E10" / "$Sheet1.$E$10" → { r, c } (1 始まり) */
export function odfCellAddress(s: string | null | undefined): { r: number; c: number } | null {
  if (!s) return null;
  const m = /\.?\$?([A-Za-z]{1,3})\$?(\d{1,7})\s*$/.exec(s);
  if (!m) return null;
  let c = 0;
  for (const ch of m[1].toUpperCase()) c = c * 26 + (ch.charCodeAt(0) - 64);
  return { r: +m[2], c };
}
// 図・グラフの枠 (draw:frame) を、つないだセルの位置からシートの図 (XlDrawing) にする
async function placeFrames(sh: XlSheet, r: RawSheet, src: OdsSources): Promise<XlSheet> {
  if (!r.anchors.length && !r.shapes.length) return sh;
  const emu = (px: number | null) => Math.round((px || 0) * EMU_PER_PX);
  // 【追加 0.9911】枠の要素は、元の文字のその範囲を、効いている名前空間の宣言を付けた包みの中で読む (枠ごとに 1 回)
  const els = new Map<number, Element | null>();
  const frameEl = (i: number): Element | null => {   // i 番目の枠の XML を要素にする (覚えておく)
    if (els.has(i)) return els.get(i)!;
    const [a, b, decls] = r.frames[i];
    let el: Element | null = null;
    try {
      const doc = parseXml('<qd-frame' + decls + '>' + src.content.slice(a, b ?? src.content.length) + '</qd-frame>', 'ods の枠');
      // 途中で壊れた枠 (閉じないまま終わった文書) は、ブラウザーが根の下に足す parsererror を飛ばし、読めた所までの枠を使う
      el = Array.from(doc.documentElement?.children ?? []).find(e => e.localName !== 'parsererror') ?? null;
    } catch (e) { ignored('ods の枠の小片を読めない', e); }
    els.set(i, el);
    return el;
  };
  // 【修正 0.860】同じ枠の画像は 1 回だけ取り出す (繰り返したセルの枠で、繰り返しの数だけ base64 を解かない)
  const medias = new Map<Element, Promise<OfficeMediaRef | null>>();
  const push = async (fr: Element, kind: string, from: XlDrawing['from'], to: XlDrawing['to'], pos: XlDrawing['pos']) => {   // 枠の画像やグラフを読んで、図の並びに足す
    let got = medias.get(fr);
    if (!got) medias.set(fr, got = frameMedia(fr, src));
    const pic = await got;
    if (!pic) return;   // 画像の無い枠 (文字の枠など) は描かない
    const w = odfLenPx(odfAttr(fr, 'width')), hh = odfLenPx(odfAttr(fr, 'height'));
    sh.drawings.push({ kind, from, to, ext: w !== null && hh !== null ? { cx: emu(w), cy: emu(hh) } : null, pos, pic });   // 【変更 0.10672】node・ctx は使わないので持たない
  };
  for (const [fi, row, col] of r.anchors.slice(0, ODS_FRAMES)) {
    const el = frameEl(fi);
    if (!el) continue;
    // セルに付いた枠。svg:x・svg:y はそのセルの中のずれ。終わりのセル (table:end-cell-address) があれば、そこまでの大きさにする
    const from = { c: col - 1, cOff: emu(odfLenPx(odfAttr(el, 'x'))), r: row - 1, rOff: emu(odfLenPx(odfAttr(el, 'y'))) };
    const end = odfCellAddress(odfAttr(el, 'end-cell-address'));
    if (end) await push(el, 'twoCellAnchor', from, { c: end.c - 1, cOff: emu(odfLenPx(odfAttr(el, 'end-x'))), r: end.r - 1, rOff: emu(odfLenPx(odfAttr(el, 'end-y'))) }, null);
    else await push(el, 'oneCellAnchor', from, null, null);
  }
  // シートに付いた枠 (table:shapes。位置はシートの左上から)
  for (const fi of r.shapes.slice(0, ODS_FRAMES)) {
    const fr = frameEl(fi);
    if (fr) await push(fr, 'absoluteAnchor', null, null, { x: emu(odfLenPx(odfAttr(fr, 'x'))), y: emu(odfLenPx(odfAttr(fr, 'y'))) });
  }
  return sh;
}

// ---- 入口 ---------------------------------------------------------------------------------------
/* ZIP の mimetype (無ければ manifest) から OpenDocument の種類を見る。ods・odt・odp・odg・odf・odc か null */
export async function odfKindOfZip(z: OfficeZip): Promise<string | null> {
  let mt: string | null = null;
  try { if (z.has('mimetype')) mt = ((await z.text('mimetype')) || '').trim(); } catch { mt = null; }
  if (!mt && z.has('content.xml') && z.has('META-INF/manifest.xml')) {
    try {
      const m = await z.text('META-INF/manifest.xml');
      const x = m ? /full-path="\/"[^>]*media-type="([^"]+)"|media-type="([^"]+)"[^>]*full-path="\/"/.exec(m) : null;
      mt = x ? (x[1] || x[2]) : null;
    } catch { mt = null; }
  }
  return odfKindOfMime(mt);
}
export function odfKindOfMime(mt: string | null | undefined): string | null {   // ODF の MIME の種類を ods・odt・odp などの短い名前にする (ODF でなければ null)
  const m = /^application\/vnd\.oasis\.opendocument\.([a-z]+(?:-master)?)(-template)?/.exec((mt || '').trim());
  if (!m) return null;
  return ({ spreadsheet: 'ods', text: 'odt', presentation: 'odp', graphics: 'odg', formula: 'odf', chart: 'odc', image: 'odi', 'text-master': 'odm', database: 'odb' } as Record<string, string>)[m[1]] || 'odf';   // 【変更 0.824】image・text-master・database
}
/* 文書のプロパティ (meta.xml、fods は office:meta) */
export function readOdfMeta(doc: Document | null): DocProps {
  const out: DocProps = {};
  if (!doc) return out;
  const root = doc.documentElement;
  const meta = odfChild(root, 'meta');
  if (!meta) return out;
  // tx は meta.xml の項目 n の字。dt はその日時
  const tx = (n: string) => { const e = odfChild(meta, n); return e?.textContent ? e.textContent.trim() : ''; };
  // 【変更 0.2261】日付だけ (2026-12-11) は、その日の PC の時刻の 0 時に (40 回目のレビューの見送りの見直し)。
  // 【変更 0.2281】読み方は prelude の propDate (OOXML の core.xml・XML スプレッドシート 2003 と分け合う。48 回目のレビュー R2)
  const dt = (n: string) => propDate(tx(n));
  if (tx('title')) out.title = tx('title');
  if (tx('subject')) out.subject = tx('subject');
  if (tx('initial-creator')) out.creator = tx('initial-creator');
  if (tx('creator')) out.lastModifiedBy = tx('creator');
  if (!out.creator && out.lastModifiedBy) out.creator = out.lastModifiedBy;
  out.created = dt('creation-date');
  out.modified = dt('date');
  if (!out.created) delete out.created;
  if (!out.modified) delete out.modified;
  if (tx('generator')) out.application = tx('generator');
  const many = (n: string) => Array.from(meta.children).filter(e => e.localName === n);
  const text = (e: Element) => (e.textContent || '').trim();
  addOdfMeta(out, many('keyword').map(text).filter(Boolean).join(', '), tx('description'), tx('print-date'), tx('editing-cycles'), tx('editing-duration'),
    many('user-defined').slice(0, 64).map(e => [odfAttr(e, 'name') || '', text(e)] as [string, string]));
  return out;
}
/* ZIP の ods を読む (open から呼ぶ) */
export async function readOdsZip(z: OfficeZip, urls: OfficeUrls, format: string) {
  const content = await z.text('content.xml');
  if (content === null) throw new OfficeError('OpenDocument の表計算として読めませんでした (content.xml がありません)。');
  // 書式・設定・プロパティは無くても (壊れていても) 表は出せる
  const optional = (n: string) => z.text(n).catch((e: unknown) => { ignored('ods の ' + n + ' は無くても表を出せる', e); return null; });
  const styles = await optional('styles.xml');
  const settings = await optional('settings.xml');
  const meta = await optional('meta.xml');
  return readOds({ content, styles, settings, meta, flat: false, media: makeMedia(z, urls), urls, format, z });
}
/* 1 つの XML の ods (.fods) を読む */
export async function readFlatOds(text: string, urls: OfficeUrls, notes?: string[]) {   // 【変更 0.900】notes: 途中で壊れた XML の知らせを受ける (R6)
  return readOds({ content: text, styles: null, settings: null, meta: null, flat: true, media: null, urls, format: 'fods', notes });
}
/* 1 つの XML が OpenDocument か (先頭の 1 KB を見る) */
export function looksFlatOdf(head: string) {
  return /<office:document[\s>]/.test(head) || /urn:oasis:names:tc:opendocument:xmlns:office/.test(head);
}
// 【変更 0.824】odt (0.684)・odp と odg (0.824) も読むので、残りの種類 (データベースの odb など) の案内だけ。【変更 0.856】マスター文書の odm も読む。【変更 0.854】グラフの odc、【変更 0.855】数式の odf も読む
export function odfUnsupported(kind: string) {
  return 'この種類の OpenDocument (' + kind + ') の表示には対応していません (表計算の ods・文書の odt・プレゼンテーションの odp・図形描画の odg・グラフの odc・数式の odf・マスター文書の odm は表示できます)。';
}
