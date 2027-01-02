// =================================================================================================
// 【追加 0.11921】古い一太郎 (Ver.2〜6) の文書、Lotus 1-2-3 のワークシート、三四郎の表 (.jsd・.jst・.jac、0.11991〜) を開く口。作者の依頼 (2026-12-24)。
// 読むのは rust/kernels (taro_old.rs・lotus.rs・jsd.rs・jac.rs。形式の説明・出どころもそちら)。ここは結果 (JSON) を、一太郎文書の模型 (JtdModel) と
// ブックの模型 (XlWorkbook) の物にするだけ。描くのは今の一太郎 (jtd-layout) と表 (sheet-view)。
// 一太郎 7 (.jfw・.jvw) は一太郎 8 以降と同じ複合文書なので、ここは通らず jtd-read で読む。
// =================================================================================================
import type { OdfChart } from '../odf/chart';
import { takeResult, withKernels } from '../../common/wasm/kernels';
import { JSD_CELLS, LOTUS_CELLS } from '../../common/limits';
import { OfficeError, mediaFromBytes, type OfficeMediaRef, type OfficeUrls } from '../common/prelude';
import type { Cfb } from '../common/cfb';
import { jsdTextBox } from './jsd-textbox';
import { jsdChart } from './jsd-chart';
import { jsdPress } from './jsd-press';   // 【追加 0.18001】貼り付けた物の控えの絵
import type { JtdModel } from '../jtd/layout';
import type { JtdVector } from '../jtd/entry';
import type { JtdxBlock, JtdxCharStyle, JtdxFeed, JtdxPageSetup, JtdxPara, JtdxRow, JtdxRun, JtdxTable } from '../jtd/jtdx';
import { maxDigitWidth } from '../common/sheet-view';
import type { XlAlign, XlBorder, XlBorderSide, XlCell, XlFont, XlRow, XlRun, XlSheet, XlWorkbook, XlDrawing } from '../ooxml/xlsx';

const utf8 = new TextDecoder('utf-8');
const TABLE_ROWS = 60;   // 1 つの表にまとめる行の数の上限 (列の境目を全部の行で集めるので、長い表は分けて組む。見た目は変わらない)
/* 文字。見た目の違う所があれば、続きごとに [文字, 大きさ pt (0 は標準), 1 半角・2 横倍・4 下付き・8 上付き・32 縦倍, 下線の線種 (0 は無し), ゴシック (, 【追加 0.12151】飾り 1 太字・2 斜体・4 取消線・8 囲み・16 縦書き用の字形, 色, 網掛け)] */
type RawText = string | RawRun[];
type RawRun = [string, number, number, number, number, number?, number?, number?];   // 見た目の同じ文字の続き (並びは上の RawText の説明)
/* 【追加 0.12121】行の書式。f: 行送り [種類, 値 (, 折り返しの種類, 値)] (JtdxFeed)、i: 字下げ [1 行目, 2 行目から, 右] (半角の桁)、c: 1 なら中央揃え */
interface RawForm { f?: number[]; i?: number[]; c?: number; }
/* 罫線のある行 (b: 改ページの後、cells: [左, 右, 文字]、v・m: 縦線・横線、u: 行の下の横線、w: 幅。位置は jtd-layout の格子) */
interface RawLine extends RawForm { b: number; t?: undefined; cells: [number, number, RawText][]; v: [number, boolean, boolean, number, number, number?, number?][]; m: [number, number, number, number?][]; u: [number, number, number, number?][]; w: number; }   // 【変更 0.12151】終わりに色の番号
interface RawTaro { ver: number; title: string; salvaged: boolean; page: number[] | null; pics: [number, number, number, number, number, number, string, string, number][]; rows: boolean; start: number; heads: [number, number, number, string][]; paras: (RawText | ({ b: number; t: RawText } & RawForm) | RawLine)[]; }   // 部品の返す、古い一太郎の文書
interface RawLotus {   // 部品の返す、Lotus 1-2-3 のブック
  ja: boolean; cut: boolean; xfs: [string, number, number[] | 0, number, number, number?, number?, [number, number, number, number, number, number, number[]]?][]; fonts: [string, number, number, number][];
  sheets: { name: string; defpt?: number; defw: number; cols: [number, number][]; wide?: [number, number][]; hidden: number[]; heights: [number, number][]; cells: [number, number, number, number | string | boolean | null][]; defh?: number; shapes?: RawLotusShape[]; lines?: [number, number, number, number][] }[];
  charts?: RawLotusChart[];
}
type RawLotusShape = [number, number, number, number, number, number, number, number, number, number, number, number, number, string, number?, number[]?];   // [形, 行, 列, x, y, 行, 列, x, y, 線の色, 線の種類, 太さ, 面の色 (-1 は塗らない), 字, 直線の両端と矢印 (-1 は分からない)。折れ線は矢印の旗, 折れ線の点 (x, y の割合の並び)。図は、絵の位置と長さ・図の幅と高さ]
interface RawLotusChart {   // 【追加 0.13311】.wk4 のグラフ
  name: string; type: number; title: string; subtitle: string; x: string; y: string; y2: string; categories: string[];
  series: { name: string; axis2: boolean; draw: number; values: (number | null)[] }[];
  yMin?: number; yMax?: number; y2Min?: number; y2Max?: number;   // 目盛りの手指定
}

/* 一太郎 Ver.4〜6 (先頭が「DOC\0」) と Ver.2・3 (.jxw) の文書を読む。ctl は Ver.2・3 の用紙の設定のファイル (同じ名前の .ctl。無ければ、いちばん長い行に合わせた A4)、atr は飾りのファイル (.atr)。
 *  古い拡張子なのにどの形でもなければ、文字として続いている所を拾う (salvaged。順番や余分な文字を確かめられないので、呼ぶ側が知らせを添える) */
export function readOldTaro(bytes: Uint8Array, name = '', ctl: Uint8Array | null = null, atr: Uint8Array | null = null): { model: JtdModel; title: string; salvaged: boolean } {
  const run = (mode: number) => withKernels((k, put) => {   // 部品で読む (mode 0 = 先頭が「DOC」の文書 (Ver.4〜6)、1 = それ以外 (Ver.2・3))
    const d = put(bytes), c = put(ctl || new Uint8Array(0)), a = put(atr || new Uint8Array(0)), f = put(new TextEncoder().encode(name)), rc = k.taro_old(d.ptr, d.len, c.ptr, c.len, a.ptr, a.len, f.ptr, f.len, mode);
    return { rc, r: rc === 0 ? JSON.parse(utf8.decode(takeResult(k))) as RawTaro : null };
  });
  let { rc, r } = run(0);
  if (rc === 1 && /\.(jxw|jsw|jaw|jtw|jbw|juw)$/i.test(name)) ({ rc, r } = run(1));
  if (rc === 2) throw new OfficeError('一太郎 Ver.4 の文書です。かき混ぜて保存された本文を元に戻せませんでした (合言葉がかかっているか、まだ分かっていない保存のしかたです)。一太郎・一太郎ビューアで開いてください。');
  if (!r) throw new OfficeError('古い一太郎の文書として読めませんでした (本文が見つかりません)。一太郎・一太郎ビューアで開いてください。');
  // 【変更 0.11961】罫線のある行は、今の一太郎の表と同じ物 (JtdxTable) にして、罫線を jtd-layout の drawRules で引く。続く行は 1 つの表にする
  const blocks: JtdxBlock[] = [], plain: string[] = [];
  let table: JtdxTable | null = null;
  for (const x of r.paras) {
    if (typeof x !== 'string' && !Array.isArray(x) && x.t === undefined) {
      const row: JtdxRow = {
        cells: x.cells.map(([left, right, t]) => ({ left, right, paragraphs: [para(t)] })), x0: 0, rules: [], width: x.w, feed: feedOf(x), ruled: false,
        lines: {   // 【変更 0.12151】色の番号を色に
          verticals: x.v.map(([g, up, down, ku, kd, cu, cd]) => (cu || cd ? [g, up, down, ku, kd, inkOf(cu), inkOf(cd)] : [g, up, down, ku, kd])),
          below: x.u.map(tinted), middle: x.m.map(tinted), join: true
        }
      };
      if (!table || x.b || table.rows.length >= TABLE_ROWS) blocks.push(table = { type: 'table', width: 0, rows: [], pageBreakBefore: !!x.b });
      table.rows.push(row);
      table.width = Math.max(table.width, x.w);
      plain.push(x.cells.map(c => textOf(c[2])).join(' '));
      continue;
    }
    table = null;
    const [t, b, form] = typeof x === 'string' || Array.isArray(x) ? [x, false, {}] : [x.t, !!x.b, x];
    blocks.push(para(t, b, r.rows ? Infinity : r.page ? r.page[6] : 80, form));   // 【変更 0.12121】行の表のある文書は、一太郎の折り返しがすべて分かる
    plain.push(textOf(t).replaceAll('\n', ''));
  }
  const p = r.page;
  // 用紙: 幅・高さ・左・右・上・下 (mm)、半角の字数、行数、文字の大きさ (pt)。余白は jtd と同じ 上・下・左・右 の順に並べる
  const page: JtdxPageSetup | null = p ? {
    paperMm: [p[0], p[1]], marginsMm: [p[4], p[5], p[2], p[3]], charsPerLine: Math.max(1, Math.round(p[6] / 2)), linesPerPage: p[7], fontPt: p[8],
    columns: p.length > 9 ? 2 : 1, colGapMm: p[9] || 0, vertical: false, pageStart: r.start,
    headers: r.heads.map(([place, align, distMm, text]) => ({ place, align, distMm, blocks: [para(text)] }))   // 【追加 0.12121】柱とページ番号
  } : null;
  // 【追加 0.12001】貼った花子の図。本文の目印 (U+F0000 + 番号) のある行の上端から、左・右・中央に置く。左右の図は文字をよけさせる。
  // 目印の無い図 (置き場所の表に無いもの) は、jtd-layout が本文の後ろに並べる
  const vectors: JtdVector[] = [], anchors: JtdModel['anchors'] = [], right: number[] = [], wrap: number[] = [];
  const found = new Set((JSON.stringify(r.paras).match(PIN) || []).map(pinOf));
  for (const [at, side, w, h, fw, fh, svg, text, x] of r.pics) {
    const v: JtdVector = { format: 'hanako', width: fw * 96 / 25.4, height: fh * 96 / 25.4, svg, texts: text ? [text] : [], unsupportedRecords: [], approximate: false };
    const room = p ? p[0] - p[2] - p[3] : w;
    if (at >= 0 && found.has(at)) {
      v.geometry = { x: side === 2 ? Math.max(0, room - w) * 50 : Math.round(x * 100), y: 0, width: w * 100, height: h * 100, anchorByte: at };   // 0.01 mm
      anchors.push({ byteStart: at, frameRef: at } as JtdModel['anchors'][number]);
      if (side === 1) right.push(at);
      if (side < 2) wrap.push(at);   // 【変更 0.12151】3 (Ver.4。x に置く) は、本文が図の場所を空白で空けてある
    }
    vectors.push(v);
  }
  const chars = plain.reduce((n, t) => n + t.replace(/\s/g, '').length, 0);
  const model: JtdModel = {
    blocks: plain.map(text => ({ items: text ? [{ text }] : [] })) as JtdModel['blocks'], boxes: [], images: [], vectors, anchors, warnings: [],
    formatted: { blocks: Object.assign(blocks, { lineMark: true }), page, fonts: new Map([[GOTHIC, 'ＭＳ ゴシック']]), rightFrames: right, wrapFrames: wrap, oldFigs: true, oldRows: r.rows },   // 用紙が読めなければ page は null (jtd-layout の既定の用紙)
    stats: { chars, ruby: 0, tables: 0, pageBreaks: 0, boxes: 0, images: 0, unsupported: 0 }
  };
  return { model, title: r.title, salvaged: r.salvaged };
}

const columnsOf = (s: string) => { let n = 0; for (const c of s) n += /[ -~｡-ﾟ]/.test(c) ? 1 : 2; return n; };   // 文字の幅 (半角の桁)
/* 段落 1 つ。\n は一太郎が折り返した所。1 行の字数 (chars 桁) に入らない行のある段落 (折り返しの印を持たない文書がある) は、印を使わず Qolédé が折り返す */
function para(t: RawText, pageBreakBefore = false, chars = Infinity, form: RawForm = {}): JtdxPara {
  const free = textOf(t).split('\n').some(x => columnsOf(x.trimEnd()) > chars + 4);   // 4 桁までは行の終わりの句読点のはみ出し
  const runs = (typeof t === 'string' ? [[t, 0, 0, 0, 0] as RawRun] : t).flatMap(([text, sizePt, flags, line, gothic, marks = 0, ink = 0, tone = 0]) => {   // 見た目つきの文字を、段落の文字の並びに
    const style: JtdxCharStyle = {};
    if (sizePt) style.sizePt = sizePt;
    if (flags & 3 && !(flags & 12)) style.scaleX = flags & 1 ? 50 : 200;
    if (flags & 32) style.scaleY = 200;
    if (flags & 12) style.baseline = flags & 8 ? 1 : -1;   // 【追加 0.12121】1/4 の字 (上付き・下付き)。jtd-layout が半分の大きさにする
    if (line) style.underline = line;   // 【変更 0.12121】線種
    if (gothic) style.font = GOTHIC;
    // 【追加 0.12151】太字・斜体・色と、ほかの一太郎には無い飾り (取消線・囲み・縦書き用の字形・網掛け)
    if (marks & 1) style.bold = true;
    if (marks & 2) style.italic = true;
    const color = inkOf(ink);
    if (color) style.color = color;
    if (marks & 28 || tone) style.old = { strike: !!(marks & 4), box: !!(marks & 8), upright: !!(marks & 16), tone };
    return text.split('\n').flatMap((s, i): JtdxRun[] => {
      const run: JtdxRun = { text: s, style, ruby: null, inline: false };
      const parts = s.split(/([\u{F0000}-\u{F0FFF}])/u).filter(Boolean).map(q => PIN_ONE.test(q) ? { ...run, text: '', anchor: pinOf(q) } : { ...run, text: q });   // 【変更 0.12001】図の目印
      return [...(i && !free ? [{ ...run, text: '', lineBreak: true }] : []), ...parts];
    });
  });
  const [firstLeft, left, right] = form.i || [0, 0, 0];
  return { type: 'paragraph', align: form.c ? 'center' : 'left', indent: form.i ? { mm: false, left, right, firstLeft, firstRight: right } : null, feed: feedOf(form), pageBreakBefore, runs, ...(free ? { free } : {}) };
}
/* 【追加 0.12151】文字と罫線の色 (ビット 1 黄・2 水色・4 赤紫 の重ね合わせ)。0 と 7 は黒。3〜6 は一太郎ビューアの表示で確かめ、1・2 は並びからの推測 */
const inkOf = (n = 0) => ['', '#ffff00', '#00ffff', '#00ff00', '#ff00ff', '#ff0000', '#0000ff'][n] || null;
const tinted = ([a, b, kind, ink]: [number, number, number, number?]): [number, number, number, string?] => { const c = inkOf(ink); return c ? [a, b, kind, c] : [a, b, kind]; };   // 横線の色の番号を色に
const GOTHIC = 1;   // 【追加 0.12121】ゴシックの書体の番号 (formatted.fonts の鍵)
/* 【追加 0.12121】行送りの指定を jtd-layout の形に */
function feedOf({ f }: RawForm): JtdxFeed | null {
  return f ? { kind: f[0], value: f[1], ...(f.length > 2 ? { wrap: f[2] ? { kind: f[2], value: f[3] } : null } : {}) } : null;
}
const PIN = /[\u{F0000}-\u{F0FFF}]/gu, PIN_ONE = /^[\u{F0000}-\u{F0FFF}]$/u;   // 【追加 0.12001】図の目印 (taro_old.rs が本文に入れる)
const pinOf = (s: string) => (s.codePointAt(0) || 0) - 0xF0000;   // 目印の文字から図の番号
const textOf = (t: RawText) => (typeof t === 'string' ? t : t.map(x => x[0]).join('')).replace(PIN, '');   // 見た目を除いた文字

/* Lotus 1-2-3 のファイルか (先頭の記録の長さと版だけを見る) */
export function isLotus(b: Uint8Array): boolean {
  return withKernels((k, put) => { const d = put(b.subarray(0, 8)); return k.lotus_is(d.ptr, d.len) === 1; });   // 【変更 0.11946】判定は lotus.rs に 1 つ
}
/* Lotus 1-2-3 のワークシートを読む。式は計算し直さず、保存されている結果を出す */
export function readLotus(bytes: Uint8Array, fm3?: Uint8Array | null, urls: OfficeUrls = []): { wb: XlWorkbook; cut: boolean } {   // fm3: .wk3 と同じ名前の書式のファイル
  const { rc, r } = withKernels((k, put) => {
    const d = put(bytes), f = put(fm3 || new Uint8Array(0)), rc = k.lotus_book(d.ptr, d.len, f.ptr, f.len, LOTUS_CELLS);
    return { rc, r: rc === 0 ? JSON.parse(utf8.decode(takeResult(k))) as RawLotus : null };
  });
  if (rc === 2) throw new OfficeError('Lotus 1-2-3 の、パスワードで保護されたファイルなので表示できません。');
  if (!r) throw new OfficeError('Lotus 1-2-3 のワークシートとして読めませんでした。');
  // 図の絵は WMF (置ける形の頭は無い)。シートを開いたときに作る
  return bookOf(r, { format: 'lotus', fitGeneral: true, defaultFont: { name: 'ＭＳ ゴシック', sz: 11 } }, (at, len) => mediaFromBytes(bytes.slice(at, at + len), urls, 'a.wmf'));
}
/* 【追加 0.11992】古い三四郎のワークシート (.jac) か */
export function isJac(b: Uint8Array): boolean {
  return withKernels((k, put) => { const d = put(b.subarray(0, 256)); return k.jac_kind(d.ptr, d.len) !== 0; });
}
/* 【追加 0.11992】古い三四郎のワークシート (.jac) を読む。読むのは rust/kernels/src/sanshiro/jac.rs (並びの説明は docs/formats/sanshiro-jac.md)。結果の形は Lotus 1-2-3 と同じ */
export function readJac(bytes: Uint8Array): { wb: XlWorkbook; cut: boolean } {
  const r = withKernels((k, put) => {
    const d = put(bytes);
    return k.jac_book(d.ptr, d.len, JSD_CELLS) === 0 ? JSON.parse(utf8.decode(takeResult(k))) as RawLotus : null;
  });
  if (!r) throw new OfficeError('三四郎のワークシートとして読めませんでした (壊れているようです)。');
  return bookOf(r, { format: 'jac', fitGeneral: true, defaultFont: { name: 'ＭＳ 明朝', sz: 10.5 } });
}
// 読んだ結果をブックの物にする (Lotus 1-2-3 と古い三四郎)
function bookOf(r: RawLotus, about: Pick<XlWorkbook, 'format' | 'fitGeneral' | 'defaultFont'>, pic?: (at: number, len: number) => OfficeMediaRef): { wb: XlWorkbook; cut: boolean } {
  const wb: XlWorkbook = {
    ...about, date1904: false, active: 0,
    xfs: r.xfs.map(([fmt, a, line, f, u, bold, big, more]) => {
      const face = r.fonts[f];
      // 【追加 0.12641】日本語版の倍角: 縦横は 2 倍、片方だけは 1.5 倍の大きさで出す (縦か横だけを伸ばす字は作れない)
      const sz = big ? (face ? face[1] : about.defaultFont!.sz!) * (big === 2 ? 2 : 1.5) : face ? face[1] : null;
      // 【追加 0.12931】.123 の書式: [地の色, 字の色, 大きさ, 縦の位置, 折り返し, 両端, 罫線の色]
      const [fill, color, size, va, wrap, justify, ink] = more || [-1, -1, 0, 0, 0, 0, undefined];
      const font: XlFont | null = face || u || bold || big || color >= 0 || size ? { name: face ? face[0] : null, sz: size || sz, b: !!face?.[2] || !!bold, i: !!face?.[3], u: u ? 'single' : null, strike: false, color: color >= 0 ? rgbHex(color) : null, va: null } : null;
      const al = lotusAlign(a), v = va === 1 ? 'top' : va === 2 ? 'center' : null;
      return { font, fill: fill >= 0 ? rgbHex(fill) : null, border: line ? borderOf(line, ink) : null, align: al || v || wrap || justify ? { h: justify ? 'justify' : al?.h ?? null, v, wrap: !!wrap, indent: 0, rot: 0, shrink: false, ...(al?.across ? { across: true } : {}) } : null, fmt };
    }),
    sheets: r.sheets.map((s, i) => {
      let built: XlSheet | null = null;   // 開いたときに 1 度だけ作る
      return { name: s.name || String.fromCharCode(...(i < 26 ? [65 + i] : [64 + Math.floor(i / 26), 65 + i % 26])), state: 'visible', kind: 'sheet', load: async () => built ??= sheetOf(s, pic, chartOf) };
    })
  };
  function chartOf(name: string): OdfChart | null {
    const c = (r.charts || []).find(c => c.name === name);
    return c ? lotusChart(c) : null;
  }
  // 【追加 0.13311】.wk4 のグラフは、シートの後ろに 1 つずつグラフのシートにする (紙の上の置き場所は分かっていない)
  (r.charts || []).forEach((c, i) => {
    const chart = lotusChart(c);
    wb.sheets.push({ name: c.name || 'グラフ ' + (i + 1), state: 'visible', kind: 'chart', load: null, chart: async () => chart });
  });
  return { wb, cut: r.cut };
}
/* 【追加 0.13311】種類は 0 折れ線、1 棒、2 散布、3 積み上げ棒、4 円、5 高低、6 レーダー、7 混合。高低とレーダーは折れ線、混合とほかの値は棒で描く。色は既定 */
function lotusChart(c: RawLotusChart): OdfChart {
  const kind = c.type === 4 ? 'circle' : c.type === 2 ? 'scatter' : c.type === 0 || c.type === 5 || c.type === 6 ? 'line' : 'bar';
  const n = Math.max(c.categories.length, ...c.series.map(s => s.values.length));
  const categories = Array.from({ length: n }, (_, i) => c.categories[i] ?? String(i + 1));
  const xs = kind === 'scatter' && c.categories.length && c.categories.every(t => t !== '' && Number.isFinite(Number(t))) ? c.categories.map(Number) : null;
  return {
    kind, horizontal: false, stacked: c.type === 3, percent: false, lines: kind === 'line', symbols: kind === 'line' || kind === 'scatter',
    title: c.title, subtitle: c.subtitle, xTitle: c.x, yTitle: c.y, y2Title: c.y2,
    yMin: c.yMin, yMax: c.yMax, y2Min: c.y2Min, y2Max: c.y2Max,
    legend: kind === 'circle' || c.series.some(s => s.name) || c.series.length > 1 ? 'end' : null,
    categories, w: 0, h: 0,
    series: c.series.map((s, i) => ({ name: s.name || '系列 ' + (i + 1), values: s.values, xs, color: null, axis2: s.axis2,
      // 【追加 0.13601】混合 (種類 7) の第 2 軸の系列は折れ線。散布の描き方 1 は線 (どちらも推測)
      ...(c.type === 7 && s.axis2 ? { kind: 'line', line: true } : { kind: null }),
      ...(kind === 'scatter' && s.draw === 1 ? { line: true, marks: false } : {}) }))
  };
}
const align = (n: number): XlAlign | null => n ? { h: n === 2 ? 'right' : n === 3 ? 'center' : 'left', v: null, wrap: false, indent: 0, rot: 0, shrink: false } : null;   // セルの横のそろえ (0 は指定なし)
// Lotus 1-2-3 のそろえ。8 は「右に続く同じ指定の空のセルにまたがって寄せる」
const lotusAlign = (n: number): XlAlign | null => n & 8 ? { ...(align(n & 7) || { h: null, v: null, wrap: false, indent: 0, rot: 0, shrink: false }), across: true } : align(n);
/* .wk4・.wt4 の図形。形は 1 直線、6・7・8 四角・角丸・楕円、13 ボタン、14 文字の箱、16 セルの枠飾り。2 は折れ線。ほかの形 (曲線・弧・グラフ・まとまり) は描かない。
   ボタンは見た目だけで、押しても何も起きない。横の位置は 1/100 文字 (1 字は列の幅と同じ px)、縦は pt */
function lotusShape([kind, r1, c1, x1, y1, r2, c2, x2, y2, ink, style, width, fill, text, ends = -1, pts = []]: RawLotusShape, pic?: (at: number, len: number) => OfficeMediaRef, chartOf?: (name: string) => OdfChart | null): XlDrawing[] {
  if (![1, 2, 6, 7, 8, 9, 13, 14, 16, 17].includes(kind)) return [];
  const at = (r: number, c: number, x: number, y: number) => ({ r, c, rOff: y * 12700, cOff: Math.round(x / 100 * maxDigitWidth('ＭＳ ゴシック', 11) * 9525) });
  const d: XlDrawing = { kind: 'twoCellAnchor', from: at(r1, c1, x1, y1), to: at(r2, c2, x2, y2), ext: null, pos: null };
  if (kind === 9) {   // グラフ: 名前の合うグラフを元の場所にも出す (グラフのシートも残す)
    const chart = text ? chartOf?.(text) : null;
    return chart ? [{ ...d, chart }] : [];
  }
  if (kind === 17) {
    const [from, len, w, h] = pts;
    if (!pic || !len) return [];
    // 右下のセルが 0 の図は、左上のセルから幅・高さ (pt) で置く
    const place: XlDrawing = r2 || c2 ? d : { ...d, kind: 'oneCellAnchor', to: null, ext: { cx: w! * 12700, cy: h! * 12700 } };
    return [{ ...place, pic: pic(from!, len) }];
  }
  const color = rgbHex(ink), px = Math.min(width, 4);
  const line = style > 1 ? 4 : px > 2 ? 3 : px > 1 ? 2 : 1;
  if (kind === 2) {
    const points = Array.from({ length: pts.length >> 1 }, (_, i): [number, number] => [pts[2 * i]!, pts[2 * i + 1]!]);
    return style && points.length > 1 ? [{ ...d, diag: { style: line, color, pts: points, arrow: ends & 3 } }] : [];
  }
  if (kind === 1) {
    // 両端は四角のどの角か (ビット 2・3 が始点の右・下、4・5 が終点の右・下)。分からなければ左上から右下へ
    const bit = (n: number) => ends >> n & 1;
    const to = ends < 0 ? undefined : { ends: [bit(2), bit(3), bit(4), bit(5)] as [number, number, number, number], arrow: ends & 3 };
    return style ? [{ ...d, diag: { style: line, color, ...to } }] : [];
  }
  const border = style || kind === 16 ? px + 'px ' + (style > 1 ? 'dashed ' : 'solid ') + color : '';
  if (kind === 13) return [{ ...d, text, box: { fill: '#D4D0C8', border: '2px outset #D4D0C8', center: true, oneLine: true } }];
  return [{ ...d, text, behind: kind !== 14 && fill >= 0, box: { fill: fill >= 0 && kind !== 16 ? rgbHex(fill) : undefined, border, radius: kind === 8 ? '50%' : kind === 7 ? '8px' : undefined, center: kind === 14, oneLine: true } }];
}
/* .123 の直線。両端は A1 の左上からの pt なので、列の幅と行の高さ (pt) を足してセルの中の位置に直す。色・太さ・線種は分かっていないので黒の細線 */
function lotusLines(s: RawLotus['sheets'][number]): XlDrawing[] {
  if (!s.lines?.length) return [];
  const axis = (sizes: Map<number, number>, def: number, max: number) => {
    // 【変更 0.14411】指定のある番号ごとの始まりと終わりの位置を先に足し、二分して引く (直線と行の多い表で、直線ごとに先頭から足し直さない)
    let next = 0, end = 0;
    const list = [...sizes].sort((a, b) => a[0] - b[0]).map(([i, size]) => {
      const gap = { no: next, at: end }, at = end + (i - next) * def;
      next = i + 1; end = at + size;
      return { i, gap, at, end };
    });
    return (pos: number): [number, number] => {   // 位置 (pt) の番号と、その中の位置
      let lo = 0, hi = list.length;
      while (lo < hi) { const m = (lo + hi) >> 1; if (pos < list[m]!.end) hi = m; else lo = m + 1; }
      const hit = list[lo];
      if (hit && pos >= hit.at) return [hit.i, pos - hit.at];
      const from = hit ? hit.gap : { no: next, at: end };
      const k = Math.min(max - from.no, Math.max(0, Math.floor((pos - from.at) / def)));
      return [from.no + k, Math.max(0, pos - from.at - k * def)];
    };
  };
  const col = axis(new Map(s.wide || []), s.defpt || 60, 255), row = axis(new Map(s.heights), s.defh || 15, 8191);
  const at = (x: number, y: number) => { const [c, cx] = col(x), [r, ry] = row(y); return { r, c, rOff: Math.round(ry * 12700), cOff: Math.round(cx * 12700) }; };
  return s.lines.map(([x1, y1, x2, y2]) => ({ kind: 'twoCellAnchor', from: at(Math.min(x1, x2), Math.min(y1, y2)), to: at(Math.max(x1, x2), Math.max(y1, y2)), ext: null, pos: null,
    diag: { style: 1, color: '#000000', up: (x2 - x1) * (y2 - y1) < 0 } }));
}
// 【追加 0.11961】セルの罫線。線の番号は 1 細線、2 二重線、3 太線、4・5 点線、6〜 破線・鎖線
function borderOf([l, r, t, b]: number[], ink?: number[]): XlBorder {
  const side = (n: number, k: number): XlBorderSide | null => n ? { style: ['thin', 'double', 'medium', 'dotted', 'dotted'][n - 1] || 'dashed', color: ink ? rgbHex(ink[k]!) : '#000000' } : null;   // 線の種類の番号を罫線に (0 = 線なし)
  return { l: side(l, 0), r: side(r, 1), t: side(t, 2), b: side(b, 3) };
}
// シート 1 枚の物を作る (番号は 0 始まりから 1 始まりに)
function sheetOf(s: RawLotus['sheets'][number], pic?: (at: number, len: number) => OfficeMediaRef, chartOf?: (name: string) => OdfChart | null): XlSheet {
  const rows = new Map<number, XlRow>();
  const rowOf = (r: number) => {   // r 行目 (無ければ作る)
    let row = rows.get(r + 1);
    if (!row) rows.set(r + 1, row = { ht: null, hidden: false, s: null, cells: new Map() });
    return row;
  };
  for (const [r, c, x, v] of s.cells) {
    const row = rowOf(r);
    const cell: XlCell = v === false ? { v: null, t: 'n', s: x, rich: null } : v === null || v === true ? { v: v ? 'NA' : 'ERR', t: 'e', s: x, rich: null } : { v, t: typeof v === 'number' ? 'n' : 's', s: x, rich: null };
    row.cells.set(c + 1, cell);
  }
  for (const [r, h] of s.heights) rowOf(r).ht = h;
  const drawings = (s.shapes || []).flatMap(o => lotusShape(o, pic, chartOf));
  const chars = (pt: number) => Math.round(pt * 96 / 72 / 7.33 * 100) / 100;   // 【追加 0.12931】.123 の列の幅は pt (字の数に直す)
  const defw = s.defpt ? chars(s.defpt) : s.defw || 9;
  const widths = new Map<number, number>(s.cols), hidden = new Set(s.hidden);
  for (const [c, pt] of s.wide || []) widths.set(c, chars(pt));
  for (const c of hidden) if (!widths.has(c)) widths.set(c, defw);
  for (const d of lotusLines(s)) drawings.push(d);   // 直線がとても多いと push(...) は例外になる
  const cols = [...widths].sort((a, b) => a[0] - b[0]).map(([c, w]) => ({ min: c + 1, max: c + 1, width: w, hidden: w === 0 || hidden.has(c), s: 0 }));
  return { rows, cols, merges: [], links: new Map(), drawings, freeze: null, showGrid: true, showZeros: true, defRowHt: s.defh || null, defColW: defw, baseColW: defw, zeroHeight: false };
}

// ---- 【追加 0.11991】三四郎のブック (.jsd・.jst)。読むのは rust/kernels/src/sanshiro/jsd.rs (並びの説明は docs/formats/sanshiro-jsd.md) ----
type JsdSpan = [number, number, number];   // (始め, 終わり, 列の幅か行の高さ)
interface RawJsd {   // 部品の返す、三四郎のブック
  cut: boolean; xfs: [string, number, number[] | 0, number, number, number, number, number, number, number][]; fonts: [string, number, number, number, number, number][];
  sheets: { no: number; name: string; pt: number; defw: number; defh: number; cols: JsdSpan[]; heights: JsdSpan[]; cells: [number, number, number, number | string | null | false, [string, number][]?][];
    merges: [number, number, number, number][]; lines: number[][]; notes: [number, number, string][]; buttons: [number, number, string][]; objs: number[][]; paper: number[] }[];
}
const rgbHex = (v: number): string => '#' + v.toString(16).padStart(6, '0').toUpperCase();   // 【追加 0.12911】0xRRGGBB の数を色の文字に
/* 【追加 0.12911】三四郎の罫線 [左, 右, 上, 下]。値は 線の種類 (1 細・2 中・3 太・4 破線・7 二重・13 波線・15 斜線の帯) × 2^24 + 色。0 は線なし */
function jsdBorder([l, r, t, b]: number[]): XlBorder {
  const side = (n: number): XlBorderSide | null => n ? { style: ({ 2: 'medium', 3: 'thick', 4: 'dashed', 7: 'double', 13: 'wavy', 15: 'hatched' } as Record<number, string>)[n >>> 24] || 'thin', color: rgbHex(n & 0xFFFFFF) } : null;
  return { l: side(l!), r: side(r!), t: side(t!), b: side(b!) };
}
/* 【追加 0.12911】三四郎のそろえ。flags: 1 折り返し、2 列をまたいで中央、4 縦書き、8 × 縦の寄せ (1 上・2 中央・3 下・4 均等) */
function jsdAlign(n: number, flags: number, span: number): XlAlign | null {
  const h = n === 4 ? 'distributed' : align(n)?.h ?? null;   // 【追加 0.14351】4 は均等割付
  if (!flags) return n === 4 ? { h, v: null, wrap: false, indent: 0, rot: 0, shrink: false } : align(n);
  const v = ([null, 'top', 'center', 'bottom', 'distributed'] as const)[flags >> 3] ?? null;   // 【追加 0.13351】縦書きと縦の寄せ
  // 【変更 0.14351】列をまたぐ指定 (flags の 2) は、中央に決めず、そろえの指定に従う。幅は span の列まで
  return { h, v, wrap: !!(flags & 1), indent: 0, rot: flags & 4 ? 255 : 0, shrink: false, ...(span ? { span } : {}) };
}
/* 【追加 0.14491】セルの行間 (字の大きさの %) と、内側の左・上の余白 (0.01 mm) */
function jsdSpace(al: XlAlign | null, lh: number, padL: number, padT: number): XlAlign | null {
  if (!lh && !padL && !padT) return al;
  return { ...(al ?? { h: null, v: null, wrap: false, indent: 0, rot: 0, shrink: false }), ...(lh ? { lh } : {}), ...(padL ? { padL } : {}), ...(padT ? { padT } : {}) };
}
const SHEET_STREAM = /^WorkSheet(\d{1,5})$/;

/* 三四郎のブックか (Book と WorkSheet1 などの流れがあり、Book の先頭が三四郎の記録。Excel 5.0/95 のブックも Book という名前なので、先頭を見て分ける) */
export function isSanshiro(cfb: Cfb): boolean {
  const b = cfb.stream('Book');
  return !!b && b[0] === 0xFF && b[1] === 0xFF && b[2] === 6 && b[3] === 0 && cfb.sub().some(n => SHEET_STREAM.test(n));
}
/* 三四郎のブックを読む。cut: 全部は読めなかった (壊れているか、セルが多すぎる) */
export function readSanshiro(cfb: Cfb, urls: OfficeUrls = []): { wb: XlWorkbook; cut: boolean } {
  const parts: [number, Uint8Array][] = [[0, cfb.stream('Book') || new Uint8Array(0)]];
  for (const n of cfb.sub()) {
    const m = SHEET_STREAM.exec(n), d = m && cfb.stream(n);
    if (m && d) parts.push([Number(m[1]), d]);
  }
  const data = new Uint8Array(parts.reduce((n, p) => n + p[1].length, 0));
  let at = 0;
  for (const [, d] of parts) { data.set(d, at); at += d.length; }
  const nums = new Uint32Array(parts.flatMap(([no, d]) => [no, d.length]));
  const r = withKernels((k, put) => {
    const n = put(new Uint8Array(nums.buffer)), d = put(data);
    return k.jsd_book(n.ptr, parts.length, d.ptr, d.len, JSD_CELLS) === 0 ? JSON.parse(utf8.decode(takeResult(k))) as RawJsd : null;
  });
  if (!r || !r.sheets.length) throw new OfficeError('三四郎のブックとして読めませんでした (シートが見つかりません)。');
  const round = (v: number) => Math.round(v * 4) / 4;   // 字の大きさは 0.01 mm の単位なので、0.25 pt 刻みに直す (10.5 pt が 10.49 pt などになる)
  const fonts = r.fonts.map(([name, pt, b, i, color, xs]): XlFont => ({ name: name || null, sz: round(pt), b: !!b, i: !!i, u: null, strike: false, color: color ? rgbHex(color) : null, va: null,
    ...(xs !== 1 ? { xs } : {}) }));   // 【追加 0.18001】横倍角など
  const base = { name: r.fonts[r.xfs[r.sheets[0]!.cells[0]?.[2] ?? 0]![3]]![0] || 'ＭＳ 明朝', sz: round(r.sheets[0]!.pt) };
  const xfs = r.xfs.map(([fmt, a, line, f, fill, flags, span, lh, padL, padT]) => ({ font: fonts[f]!, fill: fill < 0 ? null : rgbHex(fill), border: line ? jsdBorder(line) : null, align: jsdSpace(jsdAlign(a, flags, span), lh, padL, padT), fmt }));
  xfs.push({ font: base, fill: null, border: null, align: null, fmt: 'General' } as (typeof xfs)[number]);   // 【追加 0.13321】書式の無いセル (コメントだけのセル) 用
  const order = parts.slice(1).map(p => p[0]).sort((a, z) => a - z), embeds = jsdEmbeds(cfb);
  const pics = new Map<number, OfficeMediaRef>();   // 【追加 0.13851】同じ埋め込みの画像は 1 度だけ作る
  const wb: XlWorkbook = {
    format: 'jsd', fitGeneral: true, date1904: false, active: 0, defaultFont: base,
    xfs,
    sheets: r.sheets.map((s, i) => {
      let built: XlSheet | null = null;   // 開いたときに 1 度だけ作る
      return { name: s.name || 'Sheet' + (i + 1), state: 'visible', kind: 'sheet', load: async () => built ??= jsdSheet(s, fonts, s.pt / r.sheets[0]!.pt, xfs.length - 1, cfb, urls, embeds, order.indexOf(s.no), pics) };
    })
  };
  return { wb, cut: r.cut };
}
// 昇順の並びで v 以上の最初の位置
function lowerBound(a: Int32Array, v: number): number { let l = 0, h = a.length; while (l < h) { const m = (l + h) >> 1; if (a[m]! < v) l = m + 1; else h = m; } return l; }
/* 【追加 0.13541】貼り付けた物の番号。EmbedItems/EmbeddingInfo の k 番目 (1 から) の項目が Embedding k。
   返すのは「シートの番号:物の番号」から k への対応 (シートの番号は WorkSheetN を番号の順に並べて 0 から) */
function jsdEmbeds(cfb: Cfb): Map<string, number> {
  const b = cfb.at?.('EmbedItems', 'EmbeddingInfo'), map = new Map<string, number>();
  if (!b || b.length < 4) return map;
  const u16 = (p: number) => b[p]! | b[p + 1]! << 8, u32 = (p: number) => (u16(p) | u16(p + 2) << 16) >>> 0;
  const count = u32(0);
  for (let p = 4, k = 1; k <= count && p + 16 <= b.length; p++) {
    if (u32(p) !== 0xFFFFFFFF) continue;   // 項目の中の並び: FFFFFFFF・u32・名前のバイト数・名前・物の番号・u16・シートの番号
    const n = u32(p + 8), at = p + 12 + n;
    const named = n >= 2 && n <= 200 && n % 2 === 0 && at + 8 <= b.length && u16(at - 2) === 0 && u16(p + 12) >= 0x20 && u16(p + 12) <= 0x7E;
    if (named) map.set(u16(at + 6) + ':' + u32(at), k);
    // 【変更 0.14491】名前の無い項目 (旗が 0x20): 旗のすぐ後ろが物の番号・u16・シートの番号 (曲がった矢印など。控えの絵だけを持つ)。
    // 名前のある項目にも旗 0x20 があるので、先に名前を調べる
    else if (u32(p + 4) === 0x20) { map.set(u16(p + 14) + ':' + u32(p + 8), k); k++; p += 15; continue; }
    k++;   // 【変更 0.13541】名前の無い項目も数える (数えないと後ろの物がずれる)
    p = named ? at + 7 : p + 7;
  }
  return map;
}
/* 【追加 0.13541】貼り付けた物 1 つ。中身は EmbedItems/Embedding k/Contents。画像と文字の枠を出し、ほかは名前だけの枠にする */
function jsdObject(cfb: Cfb, urls: OfficeUrls, pics: Map<number, OfficeMediaRef>, k: number | undefined, [, c1, r1, c2, r2, x1, y1, x2, y2, behind, wide, high]: number[]): XlDrawing {
  const emu = (v: number) => v * 360;
  const d: XlDrawing = { kind: 'twoCellAnchor', from: { c: c1!, cOff: emu(x1!), r: r1!, rOff: emu(y1!) }, to: { c: c2!, cOff: emu(x2!), r: r2!, rOff: emu(y2!) }, ext: null, pos: null };
  if (behind === 1) d.behind = true;   // 【追加 0.13541】セルの文字の下に置く
  const made = k === undefined ? undefined : pics.get(k);
  if (made) { d.pic = made; return d; }   // 【追加 0.13851】同じ番号を指す物が多くても、画像の写しは 1 つ
  const dir = ['EmbedItems', 'Embedding ' + k];
  const b = k === undefined ? null : cfb.at?.(...dir, 'Contents');
  if (b && b.length >= 17 && b[0] === 9 && b[1] === 0 && b[2] === 1 && b[3] === 0) {   // 画像: +16 が元の場所の文字列の長さ、文字列の後ろ 21 バイトに u32 の大きさ、その後ろが画像そのもの
    const end = 17 + b[16]!, at = end + 25;
    const size = at <= b.length ? (b[end + 21]! | b[end + 22]! << 8 | b[end + 23]! << 16 | b[end + 24]! << 24) >>> 0 : 0;
    const img = b.subarray(at, at + size);
    // GIF・JPEG・PNG でないもの (中身が 0 だけなど) は名前だけの枠にする
    if ((img[0] === 0x47 && img[1] === 0x49 && img[2] === 0x46) || (img[0] === 0xFF && img[1] === 0xD8) || (img[0] === 0x89 && img[1] === 0x50)) { d.pic = mediaFromBytes(img.slice(), urls, null); pics.set(k!, d.pic); }
    else if (!jsdBackup(cfb, urls, pics, k!, d)) d.text = '(画像)';
  } else if (b && b.length >= 10 && [0, 0, 2, 0, 1, 0, 1, 0].every((v, i) => b[i] === v)) {   // 文字の枠
    Object.assign(d, jsdTextBox(b));
  } else if (k !== undefined && cfb.at?.(...dir, 'Cel')) jsdChart(d, urls, cfb.at(...dir, 'Cel')!, cfb.at(...dir, 'Form'), wide!, high!);
  else if (k === undefined || !jsdBackup(cfb, urls, pics, k, d)) d.text = '(貼り付けた物)';
  return d;
}
/* 【追加 0.18001】中身を描けない物は、控えの絵があればそれを出す (飾り文字・Word の図・中身が 0 だけの画像) */
function jsdBackup(cfb: Cfb, urls: OfficeUrls, pics: Map<number, OfficeMediaRef>, k: number, d: XlDrawing): boolean {
  const b = cfb.at?.('EmbedItems', 'Embedding ' + k, '\x03EmbeddedPress'), img = b && jsdPress(b);
  if (!img) return false;
  d.pic = mediaFromBytes(img, urls, null);
  pics.set(k, d.pic);
  return true;
}
// シート 1 枚の物を作る。列の幅はシートの標準の字の半角の数なので、ブックの標準の字 (1 枚目のシートの大きさ) の数に直す (k 倍)
function jsdSheet(s: RawJsd['sheets'][number], fonts: XlFont[], k: number, blank: number, cfb: Cfb, urls: OfficeUrls, embeds: Map<string, number>, index: number, pics: Map<number, OfficeMediaRef>): XlSheet {
  const sheet = sheetOf({ name: s.name, defw: s.defw * k, cols: [], hidden: [], heights: [], cells: s.cells.map(([r, c, x, v]) => [r, c, x, v]) });
  for (const [r, c, , , runs] of s.cells) if (runs) {
    const cell = sheet.rows.get(r + 1)?.cells.get(c + 1);
    if (cell) cell.rich = runs.map(([text, f]): XlRun => ({ text, font: fonts[f] ?? null }));
  }
  sheet.cols = s.cols.map(([a, z, w]) => ({ min: a + 1, max: z + 1, width: w * k, hidden: w === 0, s: 0 }));
  // 【追加 0.13301】結合と、表の上の点を結ぶ線
  sheet.merges = s.merges.map(([r1, c1, r2, c2]) => ({ r1: r1 + 1, c1: c1 + 1, r2: r2 + 1, c2: c2 + 1 }));
  sheet.drawings = s.lines.map(([c1, r1, c2, r2, hx1, hy1, hx2, hy2, style, color]): XlDrawing => {
    const at = (c: number, r: number) => ({ c, cOff: 0, r, rOff: 0 });
    return { kind: 'line', from: at(Math.min(c1!, c2!), Math.min(r1!, r2!)), to: at(Math.max(c1!, c2!), Math.max(r1!, r2!)), ext: null, pos: null,
      line: { a: [c1!, r1!, !!hx1, !!hy1], b: [c2!, r2!, !!hx2, !!hy2], style: style!, color: rgbHex(color!) } };
  });
  sheet.drawings.push(...s.objs.map(o => jsdObject(cfb, urls, pics, embeds.get(index + ':' + o[0]), o)));
  // 【追加 0.14351】保存された用紙 (幅と高さは縦向きの値なので、横向きなら入れ替える)
  const [pw, ph, land, top, bottom, left, right] = s.paper.map(v => v / 100);
  if (right !== undefined) sheet.paper = { w: land ? ph! : pw!, h: land ? pw! : ph!, margin: [top!, bottom!, left!, right] };
  // 【追加 0.13301】セルのコメント。値の無いセルに付くものは、表がそこまで広がるように空のセルを置く
  for (const [r, c, text] of s.notes) {
    (sheet.notes ??= new Map()).set((r + 1) + ',' + (c + 1), { author: '', text });
    let row = sheet.rows.get(r + 1);
    if (!row) sheet.rows.set(r + 1, row = { ht: null, hidden: false, s: null, cells: new Map() });
    if (!row.cells.has(c + 1)) row.cells.set(c + 1, { v: null, t: 'n', s: blank, rich: null });
  }
  // 【追加 0.18001】押しボタン: セル (結合していれば結合した範囲) いっぱいの、押せない見た目だけの箱
  for (const [r, c, label] of s.buttons) {
    const m = s.merges.find(([r1, c1, r2, c2]) => r >= r1 && r <= r2 && c >= c1 && c <= c2) ?? [r, c, r, c];
    sheet.drawings.push({ kind: 'twoCellAnchor', from: { c: m[1], cOff: 0, r: m[0], rOff: 0 }, to: { c: m[3] + 1, cOff: 0, r: m[2] + 1, rOff: 0 }, ext: null, pos: null, text: label, button: true });
    let row = sheet.rows.get(r + 1);
    if (!row) sheet.rows.set(r + 1, row = { ht: null, hidden: false, s: null, cells: new Map() });
    if (!row.cells.has(c + 1)) row.cells.set(c + 1, { v: null, t: 'n', s: blank, rich: null });
  }
  sheet.defRowHt = s.defh;
  // 高さは続いた範囲で書いてある。値のある行はその行に、ほかは範囲のまま (rowRuns) 渡す
  const runs: NonNullable<XlSheet['rowRuns']> = [];
  const used = Int32Array.from(sheet.rows.keys()).sort();   // 値のある行の番号 (範囲ごとに全部の行を見ると、範囲も行も多いブックで遅い)
  const apply = (a: number, z: number, ht: number) => {   // a〜z 行目 (0 始まり) の高さを、範囲と値のある行の両方に付ける
    runs.push({ r1: a + 1, r2: z + 1, ht, hidden: false });
    for (let i = lowerBound(used, a + 1); i < used.length && used[i]! <= z + 1; i++) {
      const row = sheet.rows.get(used[i]!)!;
      row.ht = ht;
    }
  };
  for (const [a, z, h] of s.heights) apply(a, z, h);
  sheet.rowRuns = runs;
  return sheet;
}
