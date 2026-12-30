// 【追加 0.9973】0.9972 までの CSV・TSV を表にする所を凍結した (rust/kernels/src/csv.rs の csv_parse に移した前の版)。
// src/office-core/office-open.ts の parseDelimited・guessDelimiter・textTable をそのまま写した。import の位置だけ直した。直さない。
import { CSV_BUILD_SLICE_MS, CSV_CELLS } from '../../../src/common/limits';
import { yieldToMain } from '../../../src/common/yield-main';
// sheetDoc は office-open の中だけの関数なので、試験で比べる所 (sheets・active) だけを持つ代わりを置いた
function sheetDoc(format: string, wb: XlWorkbook, _p: object, _d: () => void) { return { kind: 'sheet', format, sheets: wb.sheets, active: wb.active, wb }; }
import type { XlAlign, XlCell, XlSheet, XlWorkbook, XlXf } from '../../../src/office-core/ooxml/xlsx';
// RFC 4180 の CSV: 「"」で囲んだ欄の中の区切り文字・改行・「""」(引用符そのもの) を扱う
// 【変更 0.651】セルの数の上限は、セルを足すたびに確かめる。上限を超える行は入れずに止め、cut を立てる (0.630 の広範囲詳細レビューの W02)。
// 0.640 までは行の終わりでしか数えず、1 行の中・最後の行では上限が効かなかった (カンマ 300 万個の 1 行で 300 万 1 セル、cut は false)
export function parseDelimited(text: string, delim: string, maxCells: number) {
  const rows: string[][] = [];
  const n = text.length;
  let row: string[] = [], i = 0, cells = 0;
  let unclosed = 0;   // 【追加 0.769】閉じ引用符が無いまま終わった欄の行 (1 始まり。0 なら無い)
  // add は欄を今の行に足す (欄の数の上限を超えるなら false)。fieldEnd は区切り・改行の手前まで進める
  const add = (v: string) => { if (cells + row.length >= maxCells) return false; row.push(v); return true; };
  // 【変更 0.5631】区切り・改行は文字の番号で見る (速さのレビュー 1/2 の R2)。0.5621 までは text[e] で 1 字ずつ文字を取り出して比べ、
  //   25 MB・40 万行の CSV で区切りを探すだけで 0.25 秒ほどかかった。区切りが 2 字以上のときは今までどおりどこでも区切らない (-1)
  const dc = delim.length === 1 ? delim.charCodeAt(0) : -1;
  const fieldEnd = (e: number) => { let c; while (e < n && (c = text.charCodeAt(e)) !== dc && c !== 10 && c !== 13) e++; return e; };
  while (i < n) {
    let v;
    if (text.charCodeAt(i) === 34) {                 // " で始まる欄
      let j = i + 1, s = '';
      for (;;) {
        const k = text.indexOf('"', j);
        if (k < 0) { s += text.slice(j); j = n; unclosed = rows.length + 1; break; }
        s += text.slice(j, k);
        if (text.charCodeAt(k + 1) === 34) { s += '"'; j = k + 2; continue; }
        j = k + 1;
        break;
      }
      // 閉じた引用符の後ろに残った文字 (崩れた CSV) は、そのまま足す
      const e = fieldEnd(j);
      v = s + text.slice(j, e);
      i = e;
    } else {
      const e = fieldEnd(i);
      v = text.slice(i, e);
      i = e;
    }
    if (!add(v)) return { rows, cut: true, unclosed: unclosed || undefined };
    if (i >= n) break;
    const c = text.charCodeAt(i);
    if (c === dc) { i++; if (i >= n && !add('')) return { rows, cut: true, unclosed: unclosed || undefined }; continue; }
    // 行の終わり (\r\n・\n・\r)
    if (c === 13 && text.charCodeAt(i + 1) === 10) i++;
    i++;
    rows.push(row);
    cells += row.length;
    row = [];
  }
  if (row.length) rows.push(row);
  return { rows, cut: false, unclosed: unclosed || undefined };
}
// 先頭 30 行のタブ・カンマ・セミコロンの数で区切り文字を当てる
function guessDelimiter(text: string) {
  const head = text.slice(0, 20000).split(/\r\n|\n|\r/).slice(0, 30).join('\n');
  const count = (ch: string) => head.split(ch).length - 1;
  const t = count('\t'), c = count(','), s = count(';');
  if (t > c && t >= s) return '\t';
  if (s > c * 2) return ';';
  return ',';
}
// CSV・TSV の文字を 1 枚のシートにする (区切りが無ければ当てる。先頭の BOM は外す)
export function textTable(text: string, opts?: { delimiter?: string | null; name?: string }) {
  const o = opts || {};
  const delim = o.delimiter || guessDelimiter(text);
  const { rows, cut, unclosed } = parseDelimited(text.charCodeAt(0) === 0xFEFF ? text.slice(1) : text, delim, CSV_CELLS);
  const sh: XlSheet = {
    rows: new Map(), cols: [], merges: [], links: new Map(), drawings: [], freeze: null,
    showGrid: true, showZeros: true, defRowHt: null, defColW: null, baseColW: 8, zeroHeight: false
  };
  const NUM = /^\s*[-+]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?:[eE][-+]?\d+)?%?\s*$/;
  // 【変更 0.9551】数の形の正規表現は、最初の字が数字・符号・空白 (正規表現の \s) のときだけ試す (ほかの字で始まる欄は数でない)。
  //   欄の中の改行は「"」で囲んだ欄にしか無いので、文書に「"」が 1 つも無ければ調べない。30 万行の CSV で欄ごとに 2 回の正規表現だった
  const maybeNum = (c: number) => (c >= 48 && c <= 57) || c === 43 || c === 45 || c <= 32 || c === 0xA0 || c === 0x1680 || (c >= 0x2000 && c <= 0x200A) ||
    c === 0x2028 || c === 0x2029 || c === 0x202F || c === 0x205F || c === 0x3000 || c === 0xFEFF;
  const quoted = text.indexOf('"') >= 0;
  const widths: number[] = [];
  // 【変更 0.9561】欄の物と行の表は、シートを開くとき (load) に作り、CSV_BUILD_SLICE_MS ごとに画面へ手を離す。0.9551 までは表にする所で
  //   いちどに作り、30 万行の CSV で本体が 1 回 1.3〜1.7 秒止まった (その間は進み具合も押した操作も通らなかった)。中身は同じ
  const one = (r: string[], ri: number) => {
    const cells = new Map<number, XlCell>();
    let lines = 1;
    for (let ci = 0; ci < r.length; ci++) {
      let v = r[ci];
      if (v === '') continue;
      // 欄の中の改行は、折り返し・上揃えにして、行をその行数分の高さにする
      let s = maybeNum(v.charCodeAt(0)) && NUM.test(v) ? 1 : 0;
      if (quoted && /[\r\n]/.test(v)) {
        v = v.replace(/\r\n?/g, '\n');
        // 【変更 0.781】行の高さは 200 行ぶんまで取る。0.760 までは 10 行で止め、30 行の欄の後ろが隠れた (0.680 のレビューの CSV の複数行のセル)
        lines = Math.max(lines, Math.min(200, v.split('\n').length));
        s = 2;
      }
      cells.set(ci + 1, { v, t: 's', s, rich: null });
      if (ri < 2000) {
        let w = 0;
        for (let k = 0; k < v.length && w < 80; k++) w += v.charCodeAt(k) > 0xFF ? 2 : 1;
        if (!(widths[ci] >= w)) widths[ci] = w;
      }
    }
    sh.rows.set(ri + 1, { ht: lines > 1 ? lines * 13.5 : null, hidden: false, s: null, cells });
  };
  let pending: string[][] | null = rows, built: Promise<XlSheet> | null = null;
  const build = async () => {
    const rs = pending!;
    pending = null;
    let since = performance.now();
    for (let ri = 0; ri < rs.length; ri++) {
      one(rs[ri], ri);
      if ((ri & 1023) === 1023 && performance.now() - since > CSV_BUILD_SLICE_MS) { await yieldToMain(); since = performance.now(); }
    }
    widths.forEach((w, ci) => {
      if (w) sh.cols.push({ min: ci + 1, max: ci + 1, width: Math.min(60, Math.max(8.43, w * 0.95 + 1.2)), hidden: false, s: 0 });
    });
    return sh;
  };
  const xf = (h: string | null, wrap?: boolean): XlXf => ({ font: null, fill: null, border: null, align: h || wrap ? { h, wrap, v: wrap ? 'top' : undefined } as XlAlign : null, fmt: '@' });   // 字下げ・回転は持たない
  const wb: XlWorkbook = {
    format: 'csv', date1904: false, active: 0, defaultFont: { name: 'ＭＳ Ｐゴシック', sz: 11 },
    xfs: [xf(null), xf('right'), xf(null, true)],
    sheets: [{ name: o.name || 'CSV', state: 'visible', kind: 'sheet', load: () => (built ??= build()) }]
  };
  const doc: ReturnType<typeof sheetDoc> & { rowCount?: number; cut?: boolean; delimiter?: string; unclosed?: number } = sheetDoc('csv', wb, {}, () => {});
  doc.rowCount = rows.length;
  doc.cut = cut;
  doc.unclosed = unclosed;
  doc.delimiter = delim;
  return doc;
}
