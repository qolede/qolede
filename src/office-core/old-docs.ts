// =================================================================================================
// 【追加 0.11921】古い一太郎 (Ver.2〜6) の文書と Lotus 1-2-3 のワークシートを開く口。作者の依頼 (2026-12-24)。
// 読むのは rust/kernels (taro_old.rs・lotus.rs。形式の説明・出どころもそちら)。ここは結果 (JSON) を、一太郎文書の模型 (JtdModel) と
// ブックの模型 (XlWorkbook) の物にするだけ。描くのは今の一太郎 (jtd-layout) と表 (sheet-view)。
// 一太郎 7 (.jfw・.jvw) は一太郎 8 以降と同じ複合文書なので、ここは通らず jtd-read で読む。
// =================================================================================================
import { takeResult, withKernels } from '../common/kernels';
import { LOTUS_CELLS } from '../common/limits';
import { OfficeError } from './prelude';
import type { JtdModel } from './jtd-layout';
import type { JtdxBlocks, JtdxPageSetup, JtdxPara } from './jtdx';
import type { XlAlign, XlCell, XlRow, XlSheet, XlWorkbook } from './xlsx';

const utf8 = new TextDecoder('utf-8');
interface RawTaro { ver: number; title: string; page: number[] | null; paras: string[]; }
interface RawLotus { ja: boolean; cut: boolean; xfs: [string, number][]; sheets: { name: string; defw: number; cols: [number, number][]; hidden: number[]; cells: [number, number, number, number | string | null][] }[]; }

/** 一太郎 Ver.4〜6 (先頭が「DOC\0」) の文書を読む。name の拡張子が .jxw などの古いもので、この形でなければ、文字として続いている所を拾う
 *  (salvaged。順番や余分な文字を確かめられないので、呼ぶ側が知らせを添える) */
export function readOldTaro(bytes: Uint8Array, name = ''): { model: JtdModel; title: string; salvaged: boolean } {
  const run = (mode: number) => withKernels((k, put) => {
    const d = put(bytes), rc = k.taro_old(d.ptr, d.len, mode);
    return { rc, r: rc === 0 ? JSON.parse(utf8.decode(takeResult(k))) as RawTaro : null };
  });
  let { rc, r } = run(0);
  let salvaged = false;
  if (rc === 1 && /\.(jxw|jsw|jaw|jtw|jbw|juw)$/i.test(name)) { ({ rc, r } = run(1)); salvaged = true; }
  if (rc === 2) throw new OfficeError('一太郎 Ver.4 の文書です。かき混ぜて保存された本文を元に戻せませんでした (合言葉がかかっているか、まだ分かっていない保存のしかたです)。一太郎・一太郎ビューアで開いてください。');
  if (!r) throw new OfficeError('古い一太郎の文書として読めませんでした (本文が見つかりません)。一太郎・一太郎ビューアで開いてください。');
  const paras: JtdxPara[] = r.paras.map(text => ({ type: 'paragraph', align: 'left', indent: null, feed: null, pageBreakBefore: false, runs: text ? [{ text, style: {}, ruby: null, inline: false }] : [] }));
  const p = r.page;
  // 用紙: 幅・高さ・左・右・上・下 (mm)、半角の字数、行数、文字の大きさ (pt)。余白は jtd と同じ 上・下・左・右 の順に並べる
  const page: JtdxPageSetup | null = p ? {
    paperMm: [p[0], p[1]], marginsMm: [p[4], p[5], p[2], p[3]], charsPerLine: Math.max(1, Math.round(p[6] / 2)), linesPerPage: p[7], fontPt: p[8],
    columns: 1, colGapMm: 0, vertical: false, headers: [], pageStart: 1
  } : null;
  const chars = r.paras.reduce((n, t) => n + t.replace(/\s/g, '').length, 0);
  const model: JtdModel = {
    blocks: r.paras.map(text => ({ items: text ? [{ text }] : [] })) as JtdModel['blocks'], boxes: [], images: [], vectors: [], anchors: [], warnings: [],
    formatted: { blocks: paras as unknown as JtdxBlocks, page, fonts: new Map() },   // 用紙が読めなければ page は null (jtd-layout の既定の用紙)
    stats: { chars, ruby: 0, tables: 0, pageBreaks: 0, boxes: 0, images: 0, unsupported: 0 }
  };
  return { model, title: r.title, salvaged };
}

/** Lotus 1-2-3 のファイルか (先頭の記録の長さと版だけを見る) */
export function isLotus(b: Uint8Array): boolean {
  if (b.length < 8 || b[0] || b[1] || b[3]) return false;
  const v = b[4] | (b[5] << 8);
  return b[2] === 2 ? v >= 0x0404 && v <= 0x0407 : b[2] === 26 && v >= 0x1000 && v <= 0x1005;
}
/** Lotus 1-2-3 のワークシートを読む。式は計算し直さず、保存されている結果を出す */
export function readLotus(bytes: Uint8Array): { wb: XlWorkbook; cut: boolean } {
  const { rc, r } = withKernels((k, put) => {
    const d = put(bytes), rc = k.lotus_book(d.ptr, d.len, LOTUS_CELLS);
    return { rc, r: rc === 0 ? JSON.parse(utf8.decode(takeResult(k))) as RawLotus : null };
  });
  if (rc === 2) throw new OfficeError('Lotus 1-2-3 の、パスワードで保護されたファイルなので表示できません。');
  if (!r) throw new OfficeError('Lotus 1-2-3 のワークシートとして読めませんでした。');
  const align = (n: number): XlAlign | null => n ? { h: n === 2 ? 'right' : n === 3 ? 'center' : 'left', v: null, wrap: false, indent: 0, rot: 0, shrink: false } : null;
  const wb: XlWorkbook = {
    format: 'lotus', date1904: false, active: 0, defaultFont: { name: 'ＭＳ ゴシック', sz: 11 },
    xfs: r.xfs.map(([fmt, a]) => ({ font: null, fill: null, border: null, align: align(a), fmt })),
    sheets: r.sheets.map((s, i) => {
      let built: XlSheet | null = null;   // 開いたときに 1 度だけ作る
      return { name: s.name || String.fromCharCode(...(i < 26 ? [65 + i] : [64 + Math.floor(i / 26), 65 + i % 26])), state: 'visible', kind: 'sheet', load: async () => built ??= sheetOf(s) };
    })
  };
  return { wb, cut: r.cut };
}
// シート 1 枚の物を作る (番号は 0 始まりから 1 始まりに)
function sheetOf(s: RawLotus['sheets'][number]): XlSheet {
  const rows = new Map<number, XlRow>();
  for (const [r, c, x, v] of s.cells) {
    let row = rows.get(r + 1);
    if (!row) rows.set(r + 1, row = { ht: null, hidden: false, s: null, cells: new Map() });
    const cell: XlCell = v === null ? { v: 'ERR', t: 'e', s: x, rich: null } : { v, t: typeof v === 'number' ? 'n' : 's', s: x, rich: null };
    row.cells.set(c + 1, cell);
  }
  const defw = s.defw || 9;
  const widths = new Map<number, number>(s.cols), hidden = new Set(s.hidden);
  for (const c of hidden) if (!widths.has(c)) widths.set(c, defw);
  const cols = [...widths].sort((a, b) => a[0] - b[0]).map(([c, w]) => ({ min: c + 1, max: c + 1, width: w, hidden: w === 0 || hidden.has(c), s: 0 }));
  return { rows, cols, merges: [], links: new Map(), drawings: [], freeze: null, showGrid: true, showZeros: true, defRowHt: null, defColW: defw, baseColW: defw, zeroHeight: false };
}
