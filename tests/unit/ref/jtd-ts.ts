// 【追加 0.9371】0.8970 までの TypeScript の src/office-core/jtd.ts を凍結したもの (wasm-kernels-9371.test.ts が rust/kernels に移した新しい版と比べる)。import の置き場以外そのまま。
import { EMF_FONT_HEIGHT, EMF_POLY_ITEMS, EMF_POLY_POINTS, EMF_RECORDS_JTD, JTD_DRAW_SIDE, JTD_FRAMES, JTD_IMAGE_PIXELS, JTD_LAYOUT_BOXES, JTD_SNAPSHOT_RECORDS, PARA_HEAD_SCAN, METAFILE_EMF_WRAP_BYTES, METAFILE_WMF_WRAP_BYTES, WMF_DIB_BYTES, WMF_EXTENT, WMF_RECORDS, WMF_SVG_PARTS } from '../../../src/common/limits';   // 【変更 0.516】上限は台帳から
import { crc32 } from '../../../src/common/archive/crc32';   // 【追加 0.1514】PNG のチャンクの確かめ
import { colorrefHex } from '../../../src/common/color';   // 【追加 0.1951】
import { splitWmfc } from '../../../src/common/wmfc';   // 【追加 0.6521】分けて入っている EMF をつなぐ
// -------------------------------------------------------------------------------------------------
// 入口: ファイルの中身 (拡張子ではなく先頭のバイト) で形式を見分けて開く
// -------------------------------------------------------------------------------------------------
// -------------------------------------------------------------------------------------------------
// 【追加 0.247】一太郎文書 (.jtd / .jtt) の本文
//
// 一太郎 8 以降の文書は Word 97-2003 と同じ OLE 複合文書で、本文は DocumentText という流れに
// UTF-16 (ビッグエンディアン) で入っている。文字の間に制御コード (0x1C〜0x1F のレコード・
// インライン区間、0x0C の改ページなど) が挟まる。読み方は一太郎文書ファイル解析フォルダの
// jtd.js (OpenJTD/rjtd・Tika JTD+ の観察を移した試験的な抽出器。実文書 31 件で本文を確かめた) を
// そのまま移した。書式・表・図の構造は公開資料でも解明されていないので、本文の文字・ルビ・改ページ
// だけを A4 縦の用紙に仮に組む。原本の行送り・ページ割りとは一致しない。
// 移植元の資料: OpenJTD rjtd・形式資料 (https://github.com/OpenJTD/rjtd、Apache-2.0)、tika-jtd
// (https://github.com/KHiyowa/tika-jtd)。フッターの Attribution にも載せた (0.251、コードレビュー_0250 の R4)。
// 【変更 0.249】jtd.js の更新に合わせ、表のセルの区切り (セルの印と 0x0E の行区切り) を表として組み、
// 枠 (LayoutBoxText) の中の文字を本文の後ろにまとめて出す。
// -------------------------------------------------------------------------------------------------
// 【追加 0.312】型。本文の字句 (parse の結果)。kind ごとに使う値が違う
export interface JtdToken {
  kind: 'text' | 'inline' | 'skipped' | 'ctrl' | 'cell' | 'imageAnchor';
  text?: string; selector?: number; code?: number; frameRef?: number; byteStart?: number;
}
/** 段落の中の 1 つ (文字、またはルビ付きの文字) */
interface JtdItem { text?: string; base?: string; rt?: string; }
/** 本文の並びの 1 つ: 段落 (items)・改ページ (page)・表 (rows: 行 → セル → 段落の並び)・画像の参照の組 (anchors) */
export interface JtdBlock { items?: JtdItem[]; page?: boolean; rows?: JtdBlock[][][]; anchors?: JtdToken[]; }
/** 枠 (LayoutBoxText) の 1 つ */
export interface JtdBox { index: number; truncated: boolean; blocks: JtdBlock[]; }
/** 埋め込みの画像。n は埋め込みの番号、placement は本文の位置に結べたときの控え */
export interface JtdImage { width: number; height: number; data: Uint8Array; mime?: string; n?: number; placement?: any; svg?: string; }   // 【変更 0.6521】svg: EMF の絵を SVG にしたもの
/** 図形を SVG にしたもの (EMF・WMF・GCI)。geometry は寸法の控え */
export interface JtdVector { format: string; width: number; height: number; svg: string; texts: string[]; unsupportedRecords: (number | string)[];
  approximate: boolean; n?: number; geometry?: any; frame?: number[]; byteStart?: number; byteEnd?: number; truncated?: boolean; frameId?: number; }   // 【変更 0.1023】frameId: 図形の枠の番号
/** 段落の頭の自動番号を数える状態 */
interface JtdNumbering { chapter: number; section: number; subsection: number; listStyle: number | null; listCounter: number; c1: number; c2: number; }

const MAGIC = 'SsmgV.01', SEGMENT = 'TextV.01';
const match = (b: Uint8Array, p: number, s: string) => p >= 0 && p + s.length <= b.length && [...s].every((c, i) => b[p + i] === c.charCodeAt(0));
const control = (c: number) => (c < 32 && ![9, 10, 13].includes(c)) || (c >= 127 && c <= 159);
const invalid = (c: number) => (c >= 0xd800 && c <= 0xdfff) || c === 0xffff;
const rule = (c: number) => c >= 0xfe00 && c <= 0xfe0f;
const visible = (c: number) => ((c >= 0x3000 && c <= 0x9fff) || (c >= 0xff01 && c <= 0xff5e) || (c >= 32 && c <= 126)) && !rule(c);
const equal = (u: ArrayLike<number>, i: number, a: number[]) => i >= 0 && a.every((v, k) => u[i + k] === v);
const CELL_CLASS = 0x0030;   // 【追加 0.249】表のセル区切りのレコード。行の区切りは制御コード 0x000E
const space = (c: number) => (c >= 9 && c <= 13) || (c >= 0x1c && c <= 0x20) || c === 0x1680 || (c >= 0x2000 && c <= 0x2006) ||
  (c >= 0x2008 && c <= 0x200a) || [0x2028, 0x2029, 0x205f, 0x3000].includes(c);
const blank = (s: string) => [...s].every(ch => space(ch.codePointAt(0) ?? 0));
// UTF-16 の i 番目の字 (サロゲートの組なら 2 単位) と、その単位の数。使えない符号は「�」
function charAt(u: ArrayLike<number>, i: number): [string, number] {
  const c = u[i], n = u[i + 1];
  if (c >= 0xd800 && c <= 0xdbff && n >= 0xdc00 && n <= 0xdfff) return [String.fromCharCode(c, n), 2];
  return [invalid(c) ? '�' : String.fromCharCode(c), 1];
}
// 1〜20 は丸付き数字 (①〜⑳)、それより大きい数は (21) のように括弧で囲む
const circled = (n: number) => n >= 1 && n <= 20 ? String.fromCharCode(0x245f + n) : '(' + n + ')';
// 段落の頭のレコードから、章番号・箇条の番号を補う (一太郎の自動番号の一部)
function paragraphPrefix(u: Uint16Array, i: number, st: JtdNumbering) {
  if (i < 3 || u[i - 2] !== 0 || u[i - 1] !== 16) return '';
  const total = u[i - 3], start = i + 1 - total;
  if (total < 4 || start < 0 || !equal(u, start, [28, 16, total])) return '';
  // 【変更 0.964】見るのは頭の PARA_HEAD_SCAN 単位まで (写さずに直接読む)。0.963 は 0x1F のたびにレコード全体 (65,535 単位まで) を写して
  // 見直し、入れ子のレコードの多い文書で 1 MB あたり 9 秒ほどかかった (0.963 のレビュー F-13)。ふつうの段落の頭は数十単位
  const end = Math.min(i + 1, start + PARA_HEAD_SCAN);
  let style: number | null = null, level: number | null = null;
  for (let w = start; w < end - 2; w++) {
    if (style === null && u[w] === 0xa3 && u[w + 1] === 2) style = u[w + 2];
    if (level === null && u[w] === 0x50 && u[w + 1] === 2) level = u[w + 2];
  }
  if (style === null) { st.listStyle = null; st.listCounter = 0; return ''; }
  if (style === 1 && level !== null) {
    st.listStyle = null; st.listCounter = 0;
    if (level === 1) { st.chapter++; st.section = st.subsection = 0; return '第' + st.chapter + '章 '; }
    if (level === 2) { st.section++; st.subsection = 0; return st.chapter + '.' + st.section + ' '; }
    if (level === 3) { st.subsection++; return st.chapter + '.' + st.section + '.' + st.subsection + ' '; }
  }
  if (style === 8) {
    if ((level || 1) === 1) { st.c1++; st.c2 = 0; return circled(st.c1) + ' '; }
    return circled(st.c1) + '-' + (++st.c2) + ' ';
  }
  if ([2, 3, 4].includes(style)) {
    let restart = false;
    for (let w = start; w < end && !restart; w++) restart = equal(u, w, [0xa3, 2, style, 0x7fff]);
    st.listCounter = st.listStyle !== style || restart ? 1 : st.listCounter + 1;
    st.listStyle = style;
    const n = st.listCounter;
    return style === 2 ? '(' + n + ') ' : style === 3 ? '(' + (n <= 26 ? String.fromCharCode(96 + n) : n) + ') ' : n + '. ';
  }
  return '';
}
function footer(u: Uint16Array, i: number) {
  if (i < 4 || u[i - 2] !== 0 || ![0, 16, 32, 48].includes(u[i - 1])) return false;
  const n = u[i - 3];
  return n >= 4 && n <= i + 1 && equal(u, i + 1 - n, [28, u[i - 1], n]);
}
function runStart(u: Uint16Array, i: number, has: boolean) {
  return !has || footer(u, i) || [29, 30].includes(u[i - 1]) || u[i - 4] === 30 ||
    u.slice(Math.max(0, i - 12), i).includes(28) || (i <= 16 && !u.slice(0, i).some(c => c === 28 || c === 31));
}
// 【変更 0.439】max まで探す (既定は末尾まで)
function readInline(u: Uint16Array, i: number, max = u.length): [string, number, boolean] {
  const out: string[] = [];
  let j = i + 1;
  while (j < max) {
    if (u[j] === 30) return [out.join(''), j + 1, true];
    if (!control(u[j])) { const [s, n] = charAt(u, j); out.push(s); j += n; } else j++;
  }
  return [out.join(''), j, false];
}
// 本文の流れ (または本文の断片) を、文字・インライン区間・制御コードの並び (tokens) にする
function parse(data: Uint8Array): JtdToken[] {
  const units = new Uint16Array(Math.floor(data.length / 2));
  for (let i = 0; i < units.length; i++) units[i] = data[i * 2] * 256 + data[i * 2 + 1];
  const header = data.length >= 32 && match(data, 0, MAGIC) && match(data, 20, SEGMENT);
  const length = header ? new DataView(data.buffer, data.byteOffset, data.length).getUint32(28, false) : units.length;
  const u = units.subarray(0, header ? Math.min(16 + length, units.length) : units.length);
  const markerless = header && !u.subarray(16).some(c => [28, 29, 31].includes(c));
  const tokens: JtdToken[] = [], run: string[] = [];
  let reading = header, has = false;
  let ruleMiss = 0;   // 【追加 0.251】ここより前には「見える文字が 2 つ続く所」が無いと分かっている (R6)
  const num: JtdNumbering = { chapter: 0, section: 0, subsection: 0, listStyle: null, listCounter: 0, c1: 0, c2: 0 };
  // 溜めた本文の文字 (run) を 1 つの text の字句にして出す
  const flush = () => { if (run.length) { tokens.push({ kind: 'text', text: run.join('') }); run.length = 0; } };
  for (let i = header ? 16 : 0; i < u.length;) {
    const c = u[i];
    // 【追加 0.254】画像の参照 (Codex の観察。クラス 0x0507/0x0012 のレコードと、0x0002 のインラインの置き場所)。
    // 並びがそろっているときだけ印を置き、そのあとは今までどおり読む (本文の文字は変わらない)。frameRef は /Frame の番号
    if (c === 28 && equal(u, i, [28, 0, 14, 0, 48, 65535, 0x507, 0x12]) &&
      equal(u, i + 9, [0, 14, 0, 0, 31, 28, 1, 7, 0, 0, 1, 29, 2, 30, 5, 0, 1, 31])) {
      flush();
      tokens.push({ kind: 'imageAnchor', frameRef: u[i + 8], byteStart: i * 2 });
    }
    if (c === 31) {
      if (runStart(u, i, has)) {
        flush();
        // 【追加 0.249】表のセル区切り (クラス 0x0030 のレコード)。手前の本文の末尾の改行を 1 つ外して印を置く
        if (footer(u, i) && u[i - 1] === CELL_CLASS) {
          let j = tokens.length - 1;
          while (j >= 0 && tokens[j].kind === 'ctrl' && tokens[j].code === 28) j--;
          const jt = j >= 0 && tokens[j].kind === 'text' ? tokens[j].text || '' : '';
          if (jt.endsWith('\n')) tokens[j] = { kind: 'text', text: jt.slice(0, -1) };
          tokens.push({ kind: 'cell' });
        }
        const p = paragraphPrefix(u, i, num);
        if (p) run.push(p);
        reading = has = true;
      }
      i++;
      continue;
    }
    if (c === 29) {
      flush();
      reading = false;
      const sel = equal(u, i - 6, [28, 1, 7, 0, 0]) && [1, 3, 19].includes(u[i - 1]) ? u[i - 1] : null;
      const skip = u[i - 1] === 28 || equal(u, i - 6, [28, 1, 7, 0, 1]);
      if (sel !== null || skip) {
        // 【修正 0.439】読み飛ばす区間 (sel が無いとき) は、閉じが 257 単位の内にあるときしか使わないので、そこまでしか
        // 探さない (結果は 0.418 と同じ)。0.418 までは末尾まで探し、閉じていない 0x1D が多い本文で 2 乗に遅くなった
        // (細工した 320 KB で 33 秒)。sel があるときは、閉じていなければ末尾まで進むので 2 乗にはならない。
        const [s, j, closed] = readInline(u, i, sel !== null ? u.length : Math.min(u.length, i + 258));
        if (sel !== null) { if (s) tokens.push({ kind: 'inline', selector: sel, text: s }); has = true; i = j; continue; }
        if (closed && j - i <= 257) { tokens.push({ kind: 'skipped', selector: u[i - 1], text: s }); i = j; continue; }
      }
      tokens.push({ kind: 'ctrl', code: c });
      i++;
      continue;
    }
    if (reading) {
      // 印の無いメールの本文などでは、区切りに縦タブが入る (改行として扱う)
      if (markerless && c === 11) { run.push('\n'); i++; continue; }
      if (rule(c)) {
        // 【変更 0.251】前に探して見つからなかった所の続きから探す (結果は 0.250 と同じ)。0.250 までは罫線の
        // 文字が続くと 1 文字ごとに 32768 文字先まで探し直し、細工した文書で長く止まった (コードレビュー_0250 の R6)
        let k = Math.max(i + 1, ruleMiss);
        const end = Math.min(i + 32768, u.length);
        while (k + 2 <= end && !(visible(u[k]) && visible(u[k + 1]))) k++;
        if (k + 2 <= end) { i = k; continue; }
        ruleMiss = k;
      }
      if (control(c) || c === 0xffff) { flush(); tokens.push({ kind: 'ctrl', code: c }); reading = [14, 12, 16].includes(c); }
      else { const [s, n] = charAt(u, i); run.push(s); has = true; i += n; continue; }
    }
    i++;
  }
  flush();
  return tokens;
}
// OLE 複合文書でない一太郎文書: ファイルの中の本文の断片 (SsmgV.01 + TextV.01) を拾い集める
function fragments(data: Uint8Array): Uint8Array[] {
  const out: Uint8Array[] = [];
  let p = 0;
  while (p + 32 <= data.length) {
    if (data[p] === 0x53 && match(data, p, MAGIC) && match(data, p + 20, SEGMENT)) {
      const len = new DataView(data.buffer, data.byteOffset + p + 28, 4).getUint32(0, false);
      const end = Math.min(data.length, p + 32 + len * 2);
      out.push(data.subarray(p, end));
      p = end;
    } else p++;
  }
  return out;
}
// tokens を本文の並び (blocks) にする。
//   段落 = { items: [{ text } | { base, rt }] }、改ページ = { page: true }、
//   表 = { rows: [[セル = 段落の配列, …], …] } (【追加 0.249】セルの印で始まり、制御コード 0x0E で行が終わる)
function paragraphs(tokens: JtdToken[]): JtdBlock[] {
  const out: JtdBlock[] = [];
  let cur: JtdItem[] = [], table: JtdBlock | null = null, row: JtdBlock[][] | null = null, cell: JtdBlock[] | null = null;
  // 段落・セル・行の終わりの始末。target は今の段落の行き先 (セルの中ならセル、外なら本文 out)。
  // end は段落を 1 つ閉じ、endCell・endRow はセル・行を閉じて表に足す
  const target = () => cell || out;
  const end = () => { target().push({ items: cur }); cur = []; };
  const endCell = () => { if (cell) { if (cur.length || !cell.length) end(); cell = null; } };
  const endRow = () => { endCell(); if (row) { if (table) (table.rows || (table.rows = [])).push(row); row = null; } };
  // 【変更 0.251】文字の無い表 (図や飾りをセルで作った所) は組まない (コードレビュー_0250 の R9)
  const endTable = () => { endRow(); if (table) { if (table.rows?.length && !blank(textOf([table]))) out.push(table); table = null; } };
  for (let k = 0; k < tokens.length; k++) {
    const t = tokens[k];
    if (t.kind === 'cell') {
      if (!table) { if (cur.length) end(); table = { rows: [] }; }
      endCell();
      if (!row) row = [];
      cell = [];
      row.push(cell);
    } else if (t.kind === 'ctrl' && t.code === 14) {
      if (table) endRow();
      else if (cur.length && !cur.every(x => x.text !== undefined && blank(x.text))) end();
    } else if (t.kind === 'text') {
      // 表の行が終わった後に文字が来たら、表はそこまで
      const tx = t.text || '';
      if (table && !row) { if (blank(tx)) continue; endTable(); }
      tx.replace(/\r\n?/g, '\n').split(/[\n\v]/).forEach((s, i) => { if (i) end(); if (s) cur.push({ text: s }); });
    } else if (t.kind === 'inline') {
      if (table && !row) endTable();
      const n = tokens[k + 1];
      if (t.selector === 3 && n && n.kind === 'skipped' && n.selector === 0x82) { cur.push({ base: t.text, rt: n.text }); k++; }
      else cur.push({ text: t.text });
    } else if (t.kind === 'ctrl' && t.code === 12) {
      endTable();
      if (cur.length) end();
      out.push({ page: true });
    } else if (t.kind === 'imageAnchor') {
      // 【追加 0.254】画像の参照。間に文字の無い参照は 1 つの組 (横に並べる) にまとめる
      const list = target();
      if (cur.length) end();
      const last = list[list.length - 1];
      if (last?.anchors) last.anchors.push(t);
      else list.push({ anchors: [t] });
    }
  }
  endTable();
  if (cur.length) end();
  // 本文の後ろに付く書式領域のかけら (Ѐ Ґ ︔ など) と空の段落は落とす
  const junk = /^[\sЀҐ︔​]*$/;
  while (out.length) {
    const p = out[out.length - 1];
    if (p.page || (p.items?.every(x => x.text !== undefined && junk.test(x.text)))) out.pop();
    else break;
  }
  return out;
}
// 【追加 0.249】枠 (レイアウト枠) の中の文字 (LayoutBoxText)。TextV.01 の区間ごとに 1 つの枠として読む。
// 区間の境目は OpenJTD の資料 (RFC 0003) と実データで確かめたもの。枠の位置 (用紙の座標) はまだ読めない。
function layoutBoxes(data: Uint8Array): JtdBox[] {
  const boxes: JtdBox[] = [];
  for (let p = 0; p + 12 <= data.length;) {
    if (!match(data, p, SEGMENT)) { p++; continue; }
    const count = new DataView(data.buffer, data.byteOffset + p + 8, 4).getUint32(0, false);
    const start = p + 12, declaredEnd = start + count * 2;
    let end = Math.min(data.length, declaredEnd);
    for (let q = start; q + 8 <= end; q++) if (match(data, q, SEGMENT)) { end = q; break; }
    end = start + Math.floor((end - start) / 2) * 2;
    const wrapped = new Uint8Array(32 + end - start);
    for (let i = 0; i < MAGIC.length; i++) wrapped[i] = MAGIC.charCodeAt(i);
    for (let i = 0; i < SEGMENT.length; i++) wrapped[20 + i] = SEGMENT.charCodeAt(i);
    new DataView(wrapped.buffer).setUint32(28, (end - start) / 2, false);
    wrapped.set(data.subarray(start, end), 32);
    const blocks = paragraphs(parse(wrapped));
    boxes.push({ index: boxes.length, truncated: end < declaredEnd, blocks });
    p = Math.max(end, p + 12);
    if (boxes.length > JTD_LAYOUT_BOXES) break;
  }
  return boxes;
}
// 段落・表から見えている文字だけを取り出す (空の枠を除く・文字数を数えるため)
function textOf(blocks: JtdBlock[]): string {
  let s = '';
  for (const b of blocks) {
    if (b.items) for (const x of b.items) s += x.base !== undefined ? x.base : x.text;
    else if (b.rows) for (const r of b.rows) for (const c of r) s += textOf(c);
  }
  return s;
}
// 【追加 0.252】埋め込み (/EmbedItems/Embedding N/Contents) の JPEG。解析メモ (analysis_result/images/解析メモ.md) で
// 観察した形: 先頭 4 バイトが 09 00 01 00、16 バイト目 = 元の画像の場所 (パス) のバイト数 L、JPEG は 42+L から、
// その直前 4 バイト (リトルエンディアン) が JPEG の長さ。元の場所は読みに行かない。合わなければ null
// 【追加 0.6521】画像の中身の始まり。先頭は xx 00 01 00 (xx は見本で 04・07・08・09。0.6520 までは 09 だけで、04・07・08 の
// 写真は「対応していない形式」になっていた)。元の場所 (パス) の後ろの u32 (パスの終わりの 0 の 2 バイト後ろ) が 0 でないときは、
// 中身の前に 24 バイトの欄がその数だけ多く入る (見本は 2 = 48 バイト。PNG・EMF の写真で、0.6520 までは読めていなかった)
// 見本 19,450 文書の埋め込み 3,400 個ほどで確かめた。合わなければ -1
function pictureStart(b: Uint8Array): number {
  if (!b || b.length < 42 || b[0] < 4 || b[0] > 9 || b[1] !== 0 || b[2] !== 1 || b[3] !== 0) return -1;
  const n = b.length >= 23 + b[16] ? new DataView(b.buffer, b.byteOffset + 19 + b[16], 4).getUint32(0, true) : 0;
  if (n > 4) return -1;
  const start = 42 + b[16] + 24 * n;
  return start > b.length ? -1 : start;
}
function embeddedJpeg(b: Uint8Array): JtdImage | null {
  const start = pictureStart(b);
  if (start < 0) return null;
  const length = new DataView(b.buffer, b.byteOffset + start - 4, 4).getUint32(0, true);
  const end = start + length;
  // 【変更 0.6521】終わりの印 (FF D9) が最後に無い JPEG も読む (カメラの写真の後ろに余りがある・印が無いもの。ブラウザーは描ける。
  // 0.6520 までは「対応していない形式」にしていた)。始まりの印と、走査の前までの形は今までどおり確かめる
  if (length < 4 || end > b.length || b[start] !== 255 || b[start + 1] !== 216) return null;
  let width = 0, height = 0, p = start + 2, sawScan = false;
  while (p < end - 2) {
    if (b[p++] !== 255) return null;
    while (p < end && b[p] === 255) p++;
    const marker = b[p++];
    if (marker === 0xda) {
      if (p + 2 > end) return null;
      const size = b[p] * 256 + b[p + 1];
      if (size < 6 || p + size > end - 2) return null;
      sawScan = true;
      break;
    }
    if (marker === 0 || marker === 0xd8 || marker === 0xd9) return null;
    if (marker === 1 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (p + 2 > end) return null;
    const size = b[p] * 256 + b[p + 1];
    if (size < 2 || p + size > end) return null;
    if ([0xc0, 0xc1, 0xc2].includes(marker)) {
      if (size < 8) return null;
      height = b[p + 3] * 256 + b[p + 4];
      width = b[p + 5] * 256 + b[p + 6];
    }
    p += size;
  }
  if (!sawScan || !width || !height || width * height > JTD_IMAGE_PIXELS) return null;
  return { width, height, data: b.slice(start, end) };
}
// 【追加 0.262】\x03EmbeddedPress に直接入っているビットマップ (DIB)。一太郎文書ファイル解析フォルダの
// analysis_result/z_drive/findings.md の「発見5」: 先頭 "DIB\0"、32 バイト目から BITMAPINFOHEADER (40 バイト)、
// そのあとにパレット (8 ビット以下) か 3 色のマスク (BI_BITFIELDS)、続いて画素。Z ドライブの 13 個の 1・16・24 ビットで
// 画素の範囲が流れの中に収まることを確かめ、1・16・24 ビットの 1 つずつを画像にして正しく見えることを確かめた。
// 前に 14 バイトの BITMAPFILEHEADER を付けて BMP にし、ブラウザに描かせる。合わなければ null
// 【追加 0.268】\x03EmbeddedPress の JSSnapShot32 (GCI) から、画像 (レコード 199) と文字 (レコード 200) を取り出す。
// 一太郎文書ファイル解析フォルダの analysis_result/z_drive/round2/追加知見.md の 2・5 と round3/解析知見.md:
//   先頭 12 バイト "JSSnapShot32"、44 バイト目 "GCI\0"、u32(36) = 全長 − 32、u32(60) = 全長 − 128、u32(56) = レコード数、
//   128 バイト目から「u32 長さ / u32 種類 / 中身」の並び (長さは 8 以上・4 の倍数で、ちょうど末尾で終わる)。
//   199 (画像): レコードの 28 バイト目から画像の領域。その +16 幅、+20 高さ、+24 1 行のバイト数、+32 ビット数、+44 パレットの位置、
//     +48 画素の位置 (どちらも画像の領域の先頭から)。画素の位置 + 1 行のバイト数 × 高さ = 領域の長さ (レコードの +24)。
//     Z ドライブの 8 ビット (600×606) と 24 ビット (800×600) の例を画像にして、行は上から下へ、色は B・G・R の順、
//     パレットは 4 バイトずつ (B・G・R・0) であることを確かめた (下から上として読むと上下が逆になった)。
//   200 (文字): +24 文字のバイト数、+28 文字数、+32 字送りの配列の長さ、+44 から UTF-16LE の文字。
// 線・図形 (76/77・193 など) は座標の意味が確かめきれていないので、まだ描かない。形が合わなければ null
function snapshot32(b: Uint8Array): { images: JtdImage[]; texts: { s: string; font: string | null }[] } | null {
  if (!b || b.length < 136 || String.fromCharCode(...b.subarray(0, 12)) !== 'JSSnapShot32' || !equal(b, 44, [0x47, 0x43, 0x49, 0])) return null;
  const v = new DataView(b.buffer, b.byteOffset, b.length), u = (p: number) => v.getUint32(p, true);
  if (u(36) !== b.length - 32 || u(60) !== b.length - 128) return null;
  const images: JtdImage[] = [], texts: { s: string; x: number; y: number; font: string | null }[] = [];
  let p = 128, count = 0;
  // 【追加 0.269】書体の名前。round4・round5 の解析知見.md: 種別 155 は +12 から LOGFONTW に似た領域で、+12+28 に書体名
  // (UTF-16LE、最大 32 字、NUL まで)。種別 148 は +28 の値が 0 でないとき、レコード先頭 + 16 + その値 の領域の +28 に書体名。
  // 文字 (200) には、その前に最後に出てきた書体名を付ける (出現順の対応で、選択・保存・復元の意味は未確定)。
  // 大きさ (159 の +8)・倍率・回転は単位や向きが確かめられていないので使わない
  let font: string | null = null;
  const nameAt = (at: number, end: number) => {
    let s = '';
    for (let i = 0; i < 32 && at + i * 2 + 2 <= end; i++) { const c = v.getUint16(at + i * 2, true); if (!c) break; s += String.fromCharCode(c); }
    return /^[^\x00-\x1f<>"]{1,32}$/.test(s) ? s : null;
  };
  while (p + 8 <= b.length) {
    const size = u(p), type = u(p + 4);
    if (size < 8 || size % 4 || p + size > b.length || ++count > JTD_SNAPSHOT_RECORDS) return null;
    if (type === 155 && size >= 12 + 28 + 2) font = nameAt(p + 40, p + size) || font;
    else if (type === 148 && size >= 32 && u(p + 28)) {
      const at = p + 16 + u(p + 28) + 28;
      if (at + 2 <= p + size) font = nameAt(at, p + size) || font;
    }
    if (type === 199 && size >= 92) {
      const q = p + 28, data = u(p + 24);
      const w = v.getInt32(q + 16, true), h = v.getInt32(q + 20, true), stride = u(q + 24), bits = u(q + 32), po = u(q + 44), px = u(q + 48);
      if (w > 0 && h > 0 && w * h <= JTD_IMAGE_PIXELS && (bits === 8 || bits === 24 || bits === 32) && 28 + data === size && px + stride * h === data &&
          stride >= Math.ceil(w * bits / 8) && (bits !== 8 || (po + 1024 <= px))) {
        // BMP にする (高さを負にして「上から下」、1 行は 4 バイトの倍数にそろえる)
        const row = Math.ceil(w * bits / 32) * 4, pal = bits === 8 ? 1024 : 0;
        const out = new Uint8Array(54 + pal + row * h), dv = new DataView(out.buffer);
        out[0] = 0x42; out[1] = 0x4d;
        dv.setUint32(2, out.length, true); dv.setUint32(10, 54 + pal, true);
        dv.setUint32(14, 40, true); dv.setInt32(18, w, true); dv.setInt32(22, -h, true);
        dv.setUint16(26, 1, true); dv.setUint16(28, bits, true); dv.setUint32(34, row * h, true);
        if (pal) { dv.setUint32(46, 256, true); out.set(b.subarray(q + po, q + po + 1024), 54); for (let i = 0; i < 256; i++) out[54 + i * 4 + 3] = 0; }
        const n = Math.min(row, stride);
        for (let y = 0; y < h; y++) out.set(b.subarray(q + px + y * stride, q + px + y * stride + n), 54 + pal + y * row);
        images.push({ width: w, height: h, data: out, mime: 'image/bmp' });
      }
    } else if (type === 200 && size >= 44) {
      const bytes = u(p + 24), n = u(p + 28), adv = u(p + 32);
      if (n > 0 && bytes >= n * 2 && 44 + bytes + adv === size) {
        let s = '';
        for (let i = 0; i < n; i++) { const c = v.getUint16(p + 44 + i * 2, true); if (c >= 0x20) s += String.fromCharCode(c); }
        // +8・+12 は X・Y の候補 (変換は未確定)。同じ Y の文字をつないで 1 行にするためだけに使う
        if (s) texts.push({ s, x: v.getInt32(p + 8, true), y: v.getInt32(p + 12, true), font });   // 【変更 0.269】font
      }
    }
    p += size;
  }
  if (p !== b.length || count !== u(56)) return null;
  // 1 字ずつのレコードが多い (「ｸ」「ﾞ」「ﾗ」「ﾝ」など) ので、同じ Y のものを X の順につないで 1 行にする。行の順は最初に出てきた順
  const lines = new Map<number, { s: string; x: number; y: number; font: string | null }[]>();
  for (const t of texts) { let ln = lines.get(t.y); if (!ln) lines.set(t.y, ln = []); ln.push(t); }
  // 【変更 0.269】行ごとに { s: 文字, font: 書体名 (行の最初の文字のもの。無ければ null) }
  const joined = [...lines.values()].map(l => { l.sort((a, c) => a.x - c.x); return { s: l.map(t => t.s).join(''), font: l[0].font }; }).filter(t => t.s.trim());
  return { images, texts: joined };
}
// 【変更 0.1635】文書の文字列を文字としてだけ SVG に入れる。0.1634 までは gciSvg の中と parseEmbeddedPress の前に同じものが 2 つあった
const esc = (t: unknown) => String(t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } as Record<string, string>)[c]);
// 【追加 0.270】JSSnapShot32 (GCI) の線・図形・文字を SVG にする。snapshot32 が通った (レコードの区切りが正しい) ものだけに使う。
// 一太郎文書ファイル解析フォルダの analysis_result/z_drive/round3〜9 の解析知見.md と、文書E.jtd の図 7 (電機子反作用) を
// 一太郎の PDF と見比べて決めた読み方 (どれも推測。合わないレコードは描かない):
//   36 原点 (+8 X, +12 Y)。40 倍率 (+8/+12 横、+16/+20 縦。続けて出てきたら掛け合わせる)。座標 = (生の値 − 原点) × 倍率
//   163 ペン (+16 色、+20 太さ)。165 ブラシ (+16 色)。色は Windows の色 (0x00BBGGRR)。ペンの 0xFFFFFF は黒として描く
//     (図 7 で一太郎が黒で描いている線・円が、どれも 0xFFFFFF だった)。117 の +12 が 1 なら破線
//   194 線分 (+8,+12 → +16,+20)。195 点列 (+8 個数、+20 から X,Y)。最初と最後の点が同じなら閉じた形で、ブラシで塗る。
//     76〜77 の間 (パス) の点列は塗りだけ (矢じり)
//   197 楕円・弧: +8,+12 が外接枠の角、+16,+20 が縦の角、+24,+28 が横の角。+32〜+44 が全部 0 なら楕円 (ブラシで塗る)、
//     そうでなければ中心からの始点 (+32,+36) と終点 (+40,+44) の向きの弧で、画面で時計回りに描く (図 7 の磁極の弧と一致)
//   200 文字 (+8 X, +12 Y は文字の中央付近。round9)。書体は 155、大きさは 159 の +8 × 倍率、回転は 159 の +28 (0.1 度単位)。
//     同じ埋め込みの FDMText の大きさ (+52・+110 など) は混ぜない (round10: GCI と食い違う例があり、GCI の座標と書式を一組で使う)。
//     round11 の「GCI の y = FDMText の枠の上 + H − ceil(S / 2)」は、大きさ S の字の上下の中央が y という今の描き方と食い違わない
//     SVG では rotate(+角度) が一太郎の向き (図 7 の N・S が外向きに並ぶ向き) と合った
// まだ描かないもの: クリップ (104/105/48)、点 (193)、ほかの未解明のレコード
function gciSvg(b: Uint8Array): JtdVector | null {
  const v = new DataView(b.buffer, b.byteOffset, b.length), u = (p: number) => v.getUint32(p, true), I = (p: number) => v.getInt32(p, true);
  const W = u(72), H = u(76);
  // 【変更 0.290】上限を 20000 から 100000 にした (見本の文書A.jtd の図は幅 30203 で、描かずに文字の一覧になっていた。round28)
  if (!(W > 0 && H > 0 && W <= JTD_DRAW_SIDE && H <= JTD_DRAW_SIDE)) return null;
  const hex = colorrefHex;   // 【変更 0.1951】common/color の colorrefHex (37 回目のレビュー RF2)
  // ペンの色。白 (0xFFFFFF) は白い紙で見えなくなるので黒にする
  const penHex = (c: number) => ((c & 0xffffff) === 0xffffff ? '#000000' : hex(c));
  let ox = 0, oy = 0, sx = 1, sy = 1, penC = '#000000', penW = 1, dash = false, brush = '#ffffff', textC = '#000000';
  let font: string | null = null, size: number | null = null, angle = 0, inPath = false, markR = 18;
  // 【追加 0.290】書体の物 (種類 148) と選択 (96)・削除 (101)。148 は +12 が番号、+28 が書体の領域 (+16 からの相対。+28 に書体名)、
  // +36 が書式の領域 (+16 からの相対。+8 が大きさ、+28 が回転 0.1 度) を指す。96 で選んだ書体の物の書体・大きさを文字に使い、
  // 155・159 はその物を書き換える (round28 の gci-text-state.js と同じ追い方)。0.289 までは 155・159 だけを見ていたので、
  // 148 で書体と大きさを決めて 96 で選ぶ図 (見本の文書A.jtd) では、字が既定の大きさ 10 (図の幅 30203 に対して点) になっていた
  type FontObj = { font: string | null; size: number | null; angle: number };
  const fobjs = new Map<number, FontObj>();
  let fsel: FontObj | null = null;
  // nameAt16 は書体の物の +28 からの書体名 (UTF-16、32 字まで。制御文字があれば null)。X・Y は原点 (ox, oy) と倍率で図の座標に直す。
  // ok は描ける大きさの数か、st は今のペンの線の属性 (色・太さ・破線)
  const nameAt16 = (q: number, end: number) => { let t = ''; for (let i = 0; i < 32 && q + 28 + i * 2 + 2 <= end; i++) { const c = v.getUint16(q + 28 + i * 2, true); if (!c) break; t += String.fromCharCode(c); } return t && !/[\x00-\x1f]/.test(t) ? t : null; };
  const X = (x: number) => +((x - ox) * sx).toFixed(2), Y = (y: number) => +((y - oy) * sy).toFixed(2);
  const ok = (n: number) => Number.isFinite(n) && Math.abs(n) < 1e6;
  const st = () => ` stroke="${penC}" stroke-width="${penW.toFixed(2)}"${dash ? ' stroke-dasharray="3 2"' : ''}`;
  const parts: string[] = [], texts: string[] = [];
  for (let p = 128; p + 8 <= b.length;) {
    const n = u(p), t = u(p + 4);
    if (t === 36 && n >= 16) { ox = I(p + 8); oy = I(p + 12); }
    else if (t === 40 && n >= 24 && I(p + 12) && I(p + 20)) { sx *= I(p + 8) / I(p + 12); sy *= I(p + 16) / I(p + 20); }
    else if (t === 163 && n >= 24) { penC = penHex(u(p + 16)); penW = Math.max(0.6, I(p + 20) * sx); }
    else if (t === 165 && n >= 20) brush = hex(u(p + 16));
    else if (t === 113 && n >= 12) textC = penHex(u(p + 8));
    else if (t === 117 && n >= 16) dash = I(p + 12) === 1;
    else if (t === 76) inPath = true;
    else if (t === 77) inPath = false;
    else if (t === 79 && n >= 16) markR = I(p + 12);
    else if (t === 193 && n >= 24) {
      // 点 (接続部の ● など)。+8 個数、+16 から x,y。直前の 79 の +12 を半径として、ペンの色で塗る
      const cnt = u(p + 8), r = Math.max(0.8, markR * sx);
      for (let i = 0; i < cnt && 24 + i * 8 <= n; i++) {
        const x = X(I(p + 16 + i * 8)), y = Y(I(p + 20 + i * 8));
        if (ok(x) && ok(y)) parts.push(`<circle cx="${x}" cy="${y}" r="${r.toFixed(2)}" fill="${penC}"/>`);
      }
    }
    else if (t === 148 && n >= 40) {
      const o: FontObj = { font: null, size: null, angle: 0 }, fp = u(p + 28), mp = u(p + 36);
      if (fp >= 24 && p + 16 + fp + 92 <= p + n) o.font = nameAt16(p + 16 + fp, p + n);
      if (mp >= 24 && p + 16 + mp + 56 <= p + n) { o.size = I(p + 16 + mp + 8); o.angle = I(p + 16 + mp + 28) / 10; }
      fobjs.set(u(p + 12), o);
    }
    else if (t === 96 && n >= 12) {
      const o = fobjs.get(u(p + 8));
      if (o) { fsel = o; if (o.font) font = o.font; if (o.size !== null) { size = o.size; angle = o.angle; } }
    }
    else if (t === 101 && n >= 12) { const o = fobjs.get(u(p + 8)); fobjs.delete(u(p + 8)); if (o && o === fsel) fsel = null; }
    else if (t === 155 && n >= 44) {
      let s = '';
      for (let i = 0; i < 32 && p + 40 + i * 2 + 2 <= p + n; i++) { const c = v.getUint16(p + 40 + i * 2, true); if (!c) break; s += String.fromCharCode(c); }
      if (s && !/[\x00-\x1f]/.test(s)) { font = s; if (fsel) fsel.font = s; }
    }
    else if (t === 159 && n >= 44) { size = I(p + 20); angle = I(p + 40) / 10; if (fsel) { fsel.size = size; fsel.angle = angle; } }
    else if (t === 194 && n >= 24) {
      const c = [X(I(p + 8)), Y(I(p + 12)), X(I(p + 16)), Y(I(p + 20))];
      if (c.every(ok)) parts.push(`<line x1="${c[0]}" y1="${c[1]}" x2="${c[2]}" y2="${c[3]}"${st()}/>`);
    } else if (t === 195 && n >= 20) {
      const cnt = u(p + 8), pts: number[][] = [];
      if (cnt >= 2 && 20 + cnt * 8 <= n) {
        for (let i = 0; i < cnt; i++) pts.push([X(I(p + 20 + i * 8)), Y(I(p + 24 + i * 8))]);
        if (pts.flat().every(ok)) {
          const closed = cnt > 2 && pts[0][0] === pts[cnt - 1][0] && pts[0][1] === pts[cnt - 1][1];
          parts.push(`<polyline points="${pts.map(q => q.join(',')).join(' ')}" fill="${inPath || closed ? brush : 'none'}"${inPath ? ' stroke="none"' : st()}/>`);
        }
      }
    } else if (t === 197 && n >= 48) {
      const x0 = X(I(p + 8)), y0 = Y(I(p + 12)), y1 = Y(I(p + 20)), x1 = X(I(p + 24));
      const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, rx = Math.abs(x1 - x0) / 2, ry = Math.abs(y1 - y0) / 2;
      const a1 = I(p + 32), b1 = I(p + 36), a2 = I(p + 40), b2 = I(p + 44);
      if ([cx, cy, rx, ry].every(ok) && rx > 0 && ry > 0) {
        if (!a1 && !b1 && !a2 && !b2) parts.push(`<ellipse cx="${cx.toFixed(2)}" cy="${cy.toFixed(2)}" rx="${rx.toFixed(2)}" ry="${ry.toFixed(2)}" fill="${brush}"${st()}/>`);
        else {
          const s0 = Math.atan2(b1, a1), e0 = Math.atan2(b2, a2);
          let d = e0 - s0; while (d <= 0) d += 2 * Math.PI;
          const P = (a: number) => `${(cx + rx * Math.cos(a)).toFixed(2)},${(cy + ry * Math.sin(a)).toFixed(2)}`;
          parts.push(`<path d="M${P(s0)} A${rx.toFixed(2)},${ry.toFixed(2)} 0 ${d > Math.PI ? 1 : 0} 1 ${P(e0)}" fill="none"${st()}/>`);
        }
      }
    } else if (t === 200 && n >= 44) {
      const cnt = u(p + 28);
      if (cnt > 0 && 44 + cnt * 2 <= n) {
        // 【追加 0.290】字送りの配列 (round27・28)。+24 が文字の領域の長さ (2 × 字数を 4 バイトに切り上げ)、+32 が字送りの領域の長さで、
        // 字数 × 4 なら文字の後ろに 1 字ずつの字送り (符号付き 32 ビット、図の座標の単位) が並ぶ。Z ドライブの 2,162 件はすべてこの長さの関係
        const tb = u(p + 24), db = u(p + 32);
        const adv: number[] | null = tb === Math.ceil(cnt * 2 / 4) * 4 && db === cnt * 4 && 44 + tb + db <= n ? [] : null;
        if (adv) for (let i = 0; i < cnt; i++) adv.push(I(p + 44 + tb + i * 4));
        let s = '';
        const keep: number[] = [];   // 描く文字の、レコードの中の番号 (制御文字は描かない)
        for (let i = 0; i < cnt; i++) { const c = v.getUint16(p + 44 + i * 2, true); if (c >= 0x20) { s += String.fromCharCode(c); keep.push(i); } }
        const x = X(I(p + 8)), y = Y(I(p + 12)), fs = size !== null && size > 0 ? size * sx : 10;
        if (s.trim() && ok(x) && ok(y) && ok(fs)) {
          texts.push(s);
          // 【変更 0.274】x は 1 文字目の横の中央 (round13: 字の枠の左 + 大きさの 1/2 が 29/36 例、残り 7 例は 1/4 = 半角の字の中央と
          // 考えられる)。2 文字以上のレコードは、0.273 までは文字列全体の中央を x にしていたので、1 文字目の左端 (x − 1 文字目の幅の半分)
          // から書き始める。1 文字のレコードはこれまでどおり中央揃え
          // 【変更 0.290】字送りの配列があれば、1 字ずつ記録どおりの位置に置く。i 字目の左端 = 1 文字目の左端 + 字送りの和、
          // 中央 = 左端 + その字の字送りの半分 (x が 1 文字目の中央なので、1 文字目の左端は x − 字送り[0] ÷ 2)。
          // 書体の字幅に任せないので、英字 (Times New Roman など) で始まるレコードがずれる心配も無くなる。サロゲートのある文字列は 0.274 のまま
          const one = [...s].length === 1;
          let xs: number[] | null = null;
          if (!one && adv && s.length === [...s].length) {
            const rx = I(p + 8);
            let left = rx - adv[0] / 2;
            const cx: number[] = [];
            for (let i = 0; i < cnt; i++) { cx.push(X(left + adv[i] / 2)); left += adv[i]; }
            xs = keep.map(i => cx[i]);
            if (!xs.every(ok)) xs = null;
          }
          const tx = one ? x : x - (/^[ -~｡-ﾟ]/.test(s) ? fs / 4 : fs / 2);
          const xAttr = one ? x : xs ? xs.join(' ') : tx.toFixed(2);
          parts.push(`<text x="${xAttr}" y="${y}" font-size="${fs.toFixed(2)}"${font ? ` font-family="${esc(font)}"` : ''} fill="${textC}" text-anchor="${one || xs ? 'middle' : 'start'}" dominant-baseline="central"${angle ? ` transform="rotate(${angle} ${x} ${y})"` : ''}>${esc(s)}</text>`);
        }
      }
    }
    p += n;
  }
  if (!parts.length) return null;
  return { format: 'gci', width: W, height: H, texts, unsupportedRecords: [], approximate: true,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">${parts.join('')}</svg>` };
}
// 一太郎の文書に埋め込んだ DIB (先頭が「DIB\0」) を画像にする。形が合わないか大きすぎれば null
function embeddedDib(b: Uint8Array): JtdImage | null {
  if (!b || b.length < 72 || !equal(b, 0, [0x44, 0x49, 0x42, 0])) return null;
  const v = new DataView(b.buffer, b.byteOffset, b.length);
  const hs = v.getUint32(32, true), w = v.getInt32(36, true), hh = v.getInt32(40, true);
  const planes = v.getUint16(44, true), bits = v.getUint16(46, true), comp = v.getUint32(48, true), used = v.getUint32(64, true);
  const h = Math.abs(hh);
  if (hs !== 40 || planes !== 1 || w <= 0 || !h || w * h > JTD_IMAGE_PIXELS) return null;
  if (![1, 4, 8, 16, 24, 32].includes(bits) || !(comp === 0 || (comp === 3 && (bits === 16 || bits === 32)))) return null;
  const colors = bits <= 8 ? (used && used <= 1 << bits ? used : 1 << bits) : 0;
  const start = 72 + (comp === 3 ? 12 : 0) + colors * 4;
  const end = start + Math.ceil(w * bits / 32) * 4 * h;
  if (end > b.length) return null;
  const data = new Uint8Array(14 + end - 32);
  const dv = new DataView(data.buffer);
  data[0] = 0x42; data[1] = 0x4d;   // "BM"
  dv.setUint32(2, data.length, true);
  dv.setUint32(10, 14 + start - 32, true);   // 画素の位置
  data.set(b.subarray(32, end), 14);
  return { width: w, height: h, data, mime: 'image/bmp' };
}
// 【追加 0.254】JPEG・PNG・GIF (jtd.js の parseEmbeddedImage を移した)。返り値に mime を足す。合わなければ null
function embeddedImage(b: Uint8Array): JtdImage | null {
  const jpeg = embeddedJpeg(b);
  if (jpeg) return Object.assign(jpeg, { mime: 'image/jpeg' });
  let start = pictureStart(b);   // 【変更 0.6521】頭の形は pictureStart で (0.6520 までは 09 00 01 00 で 42 + L からだけ)
  if (start < 0) return null;
  const v = new DataView(b.buffer, b.byteOffset, b.length);
  let length = v.getUint32(start - 4, true);
  if (length === 0) { if (start + 4 > b.length) return null; length = v.getUint32(start, true); start += 4; }
  const end = start + length;
  if (length < 13 || end > b.length) return null;
  // 【追加 0.6521】EMF の絵 (元のファイルが .emf)。SVG にして画像と同じ所に置く (0.6520 までは「対応していない形式」)
  if (length >= 108 && v.getUint32(start, true) === 1 && match(b, start + 40, ' EMF')) {
    const e = emfSvg(b, start, length, EMF_RECORDS_JTD, true);
    if (!e || e.width <= 0 || e.height <= 0) return null;
    return { width: Math.round(e.width), height: Math.round(e.height), mime: 'image/svg+xml', data: new Uint8Array(0), svg: e.svg };
  }
  let width = 0, height = 0, mime: string;
  if (equal(b, start, [137, 80, 78, 71, 13, 10, 26, 10])) {
    let p = start + 8, head = false, pixels = false, ended = false;
    while (p + 12 <= end) {
      const n = v.getUint32(p, false), next = p + 12 + n;
      if (next > end) return null;
      // チャンクの種類と中身の CRC。【変更 0.1514】common/crc32 の表で (0.1513 までは 1 ビットずつ計算していた。値は同じ)
      if (crc32(b.subarray(p + 4, p + 8 + n)) !== v.getUint32(p + 8 + n, false)) return null;
      if (!head) {
        if (!match(b, p + 4, 'IHDR') || n !== 13) return null;
        width = v.getUint32(p + 8, false);
        height = v.getUint32(p + 12, false);
        head = true;
      } else if (match(b, p + 4, 'IHDR')) return null;
      if (match(b, p + 4, 'IDAT')) pixels = true;
      if (match(b, p + 4, 'IEND')) { if (n !== 0 || next !== end) return null; ended = true; break; }
      p = next;
    }
    if (!ended || !pixels) return null;
    mime = 'image/png';
  } else if (match(b, start, 'GIF87a') || match(b, start, 'GIF89a')) {
    width = v.getUint16(start + 6, true);
    height = v.getUint16(start + 8, true);
    let p = start + 13, frames = 0, total = 0, ended = false;
    if (b[start + 10] & 128) p += 3 * (2 ** ((b[start + 10] & 7) + 1));
    const skipBlocks = () => { while (p < end) { const n = b[p++]; if (n === 0) return true; if (p + n > end) return false; p += n; } return false; };
    while (p < end) {
      const tag = b[p++];
      if (tag === 0x3b) { ended = p === end; break; }
      if (tag === 0x21) { if (p >= end) return null; p++; if (!skipBlocks()) return null; }
      else if (tag === 0x2c) {
        if (p + 9 > end) return null;
        const w = v.getUint16(p + 4, true), hh = v.getUint16(p + 6, true);
        if (!w || !hh || v.getUint16(p, true) + w > width || v.getUint16(p + 2, true) + hh > height) return null;
        total += w * hh;
        if (total > JTD_IMAGE_PIXELS) return null;
        const packed = b[p + 8];
        p += 9;
        if (packed & 128) p += 3 * (2 ** ((packed & 7) + 1));
        if (p >= end || b[p] < 2 || b[p] > 8) return null;
        p++;
        if (!skipBlocks()) return null;
        frames++;
      } else return null;
    }
    if (!ended || !frames) return null;
    mime = 'image/gif';
  } else return null;
  if (!width || !height || width * height > JTD_IMAGE_PIXELS) return null;
  return { width, height, mime, data: b.slice(start, end) };
}
// 【追加 0.254】画像と本文の参照を結び付ける (jtd.js の linkImageAnchors を移した。OpenJTD の rjtd-model の
// EmbeddingInfo・Frame の観察の控えめな部分)。寸法が一致し、画像・枠・参照が 1 対 1 のものだけ placement を付ける
// 【変更 0.255】図形の項目 (クラス名の長さ 0) も読み進める。/Frame の番号は欠番があるので、レコードの中の番号で探す。
// vectors (文字枠・図形) には placement ではなく geometry (寸法の控え) を付ける
function linkAnchors(info: Uint8Array | null, frame: Uint8Array | null, images: JtdImage[], tokens: JtdToken[], vectors: JtdVector[] | null) {
  if (!info || !frame || info.length < 16 || frame.length < 16) return;
  const iv = new DataView(info.buffer, info.byteOffset, info.length), fv = new DataView(frame.buffer, frame.byteOffset, frame.length);
  const count = iv.getUint32(0, true), frames = fv.getUint16(14, false);
  if (count > JTD_FRAMES || frame.length !== 16 + frames * 60) return;
  const frameRecords: { r: number; ref: number }[] = [];
  for (let i = 0; i < frames; i++) {
    const r = 16 + i * 60;
    if (fv.getUint16(r, false) !== 0x102 || fv.getUint16(r + 2, false) !== 56) return;
    frameRecords.push({ r, ref: fv.getUint16(r + 6, false) });
  }
  const links: { index: number; frameRef: number; x: number; y: number; width: number; height: number; vector: boolean | null }[] = [];
  const near = (a: number, b: number) => Math.abs(a - b) <= Math.max(10, Math.max(a, b) * 0.15);
  let p = 16;
  for (let i = 0; i < count; i++) {
    if (p + 46 > info.length) return;
    const n = iv.getUint32(p + 42, true), tail = p + 46 + n, end = tail + 80;
    if (n % 2 || end > info.length) return;
    const name = new TextDecoder('utf-16le').decode(info.subarray(p + 46, tail)).replace(/\0+$/, '');
    const index = iv.getUint32(p + 8, true), ref = iv.getUint32(tail, true);
    const cands = frameRecords.filter(f => f.ref === ref);
    // 【変更 0.270】花子の図 (HANAKO.Document.N) も図形として結ぶ (中身は JSSnapShot32。文書E.jtd の図 1・図 7)
    const hanako = /^HANAKO\.Document/.test(name);
    // 【変更 0.6903】ほかのアプリケーションの埋め込み (Excel.Sheet.8・Paint.Picture など。中身は表示用の図) も結ぶ。
    // 図形として読めたか画像として読めたかは埋め込みの中身で決まるので、どちらとも結べるようにしておく (vector: null)
    const pic = name === 'JS.PictureCtrl.1';
    if (cands.length === 1) {   // 枠番号 0 も有効 (除くと最初の写真が消える)
      const r = cands[0].r;
      // 【変更 0.260】Frame の座標: +26 i32 x、+30 i32 y、+34 u32 幅、+38 u32 高さ (0.01mm。jtd.js の更新に合わせた)。
      // x が負の枠がある (文書C) ので符号付きで読む。幅・高さは Frame と EmbeddingInfo で 0.01〜0.04mm ずれる文書が
      // ある (文書C、文書B) ので、0.1mm までは同じとみなす。0.259 は 16 ビットで読み、ぴったり同じものだけを結んでいた
      // 【変更 0.6903】枠が中身より少し大きい (小さい) 文書が多い (500 件の見本の 26 件。0.9mm〜12mm、大きさの 15% 以内) ので、
      // 枠の番号で 1 対 1 に決まるときは 15% まで同じとみなす。描く大きさは枠の寸法
      const width = fv.getUint32(r + 34, false), height = fv.getUint32(r + 38, false);
      if (fv.getUint16(r, false) === 0x102 && fv.getUint16(r + 2, false) === 56 && fv.getUint16(r + 6, false) === ref &&
        width > 0 && height > 0 && near(width, iv.getUint32(tail + 4, true)) && near(height, iv.getUint32(tail + 8, true)))
        links.push({ index, frameRef: ref, x: fv.getInt32(r + 26, false), y: fv.getInt32(r + 30, false), width, height, vector: pic ? false : n === 0 || hanako ? true : null });
    }
    p = end;
  }
  if (p !== info.length) return;
  const objs: [JtdImage | JtdVector, boolean][] = (images.map(im => [im, false]) as [JtdImage | JtdVector, boolean][]).concat((vectors || []).map(v => [v, true] as [JtdVector, boolean]));
  const used = new Set<object>();
  for (const [im, vec] of objs) {
    const m = links.filter(l => l.index === im.n && (l.vector === vec || l.vector === null));
    if (m.length !== 1 || used.has(m[0])) continue;   // 【変更 0.6903】同じ埋め込みから画像と図形の両方が読めたときは、先の 1 つだけ (二重に描かない)
    const link = m[0], anchors = tokens.filter(t => t.kind === 'imageAnchor' && t.frameRef === link.frameRef);
    if (anchors.length !== 1 || links.filter(l => l.frameRef === link.frameRef).length !== 1) continue;
    const g = { ...link, vector: vec, anchorByte: anchors[0].byteStart };   // 寸法の単位は 0.01mm
    used.add(link);
    if (vec) (im as JtdVector).geometry = g;   // 図形は寸法の控えだけ (重ね合わせの位置はまだ分からない)
    else (im as JtdImage).placement = g;
  }
}
// 【追加 0.255】文字枠・図形 (/EmbedItems/Embedding N/\x03EmbeddedPress の METAFILE > WMF > WMFC > EMF) を SVG にする。
// 一太郎文書ファイル解析フォルダの jtd.js の parseEmbeddedPress を、書き方も変えずに写した (jtd.js と比べやすいように)。
// 文書の文字列は esc で文字としてだけ SVG に入れる。合わないものは null
// 【変更 0.1635】esc は gciSvg の前 (一太郎の図を SVG にする所が 2 つとも使う) に移した
const bytes = (x: Uint8Array | ArrayBuffer) => x instanceof Uint8Array ? x : new Uint8Array(x);
// 一太郎の文書に埋め込んだ「METAFILE」の包みの中の WMF を取り出し、図にする。形が合わなければ null
function parseEmbeddedPress(input: Uint8Array | ArrayBuffer): JtdVector | null {
  const b=bytes(input);
  // 【追加 0.6521】"ENHMETA" の包み (32 バイト) の後ろに EMF がそのまま入っている図。0.6520 までは「対応していない形か壊れている」
  if(b.length>=140 && b.length<=METAFILE_EMF_WRAP_BYTES && match(b,0,'ENHMETA\0') && match(b,72,' EMF'))return emfSvg(b,32,b.length-32,EMF_RECORDS_JTD,true);
  if(b.length<218 || b.length>METAFILE_EMF_WRAP_BYTES || !match(b,0,'METAFILE'))return null;
  const v=new DataView(b.buffer,b.byteOffset,b.length),u=(p: number)=>v.getUint32(p,true);
  if(v.getUint16(48,true)!==1 || v.getUint16(50,true)!==9 || v.getUint16(70,true)!==0x626 ||
     v.getUint16(72,true)!==15 || !match(b,76,'WMFC') || u(80)!==1 || u(84)!==0x10000)return null;
  // 【追加 0.6521】EMF が 2 つ以上の注釈 (WMFC) に分けて入っているもの (+94 = 注釈の数、+102 = 残りのバイト数)。注釈をつないで描く。
  // 見本では大きめの図 (8 KB を超える EMF) がこの形で、0.6520 までは「対応していない形か壊れている」として出していなかった
  if(u(94)!==1 || u(102)!==0){
    if(u(94)<2)return null;
    const split=splitWmfc(b.subarray(48));
    return split.emf && split.emf.length===u(106) ? emfSvg(split.emf,0,split.emf.length,EMF_RECORDS_JTD,true) : null;
  }
  const start=110,length=u(106),end=start+length;
  if(length<108 || end>b.length || u(98)!==length || 66+u(66)*2!==end)return null;
  return emfSvg(b,start,length,EMF_RECORDS_JTD,false);
}
// 【追加 0.405】EMF そのもの (b の start から length バイト) を SVG にする。0.404 までは parseEmbeddedPress の中にあったものを、
// 書き方を変えずに切り出した (RTF の \emfblip の図にも使う)。maxRecords: 命令の数の上限。
// more: 一太郎の図形では使わない命令も描く (RTF の図。Word・GDI+ の EMF に多いベジエ・折れ線・複数の多角形・四角・楕円・線・
// ペン (CreatePen)・揃えや型の違う文字)。一太郎の図形 (more なし) の結果は 0.404 までと同じ
function emfSvg(b: Uint8Array,start: number,length: number,maxRecords: number,more: boolean): JtdVector | null {
  const end=start+length;
  if(length<108 || start<0 || end>b.length)return null;
  const ev=new DataView(b.buffer,b.byteOffset+start,length),I=(p: number)=>ev.getInt32(p,true),U=(p: number)=>ev.getUint32(p,true);
  if(U(0)!==1 || !match(b,start+40,' EMF') || U(48)!==length)return null;
  const headerSize=U(4),recordCount=U(52);
  if(headerSize<88 || headerSize>length || recordCount<2 || recordCount>maxRecords)return null;
  const bounds=[I(8),I(12),I(16),I(20)],width=bounds[2]-bounds[0]+1,height=bounds[3]-bounds[1]+1;
  // 【変更 0.6521】大きさは図の幅・高さの上限で見る (絵ではなく SVG にするので画素の上限は当てない。印刷機の解像度の座標で
  // 8,000 × 8,000 を超える EMF が見本にあり、0.6520 までは画素数の上限 (4,000 万) で描けなかった)
  if(width<=0 || height<=0 || width>JTD_DRAW_SIDE || height>JTD_DRAW_SIDE)return null;
  const frame=[I(24),I(28),I(32),I(36)],objects=new Map<number, any>(),stack: any[]=[],parts: string[]=[],texts: string[]=[],unsupported=new Set<number>();
  const identity=()=>[1,0,0,1,0,0];
  const mul=(a: number[],c: number[])=>[a[0]*c[0]+a[2]*c[1],a[1]*c[0]+a[3]*c[1],a[0]*c[2]+a[2]*c[3],a[1]*c[2]+a[3]*c[3],a[0]*c[4]+a[2]*c[5]+a[4],a[1]*c[4]+a[3]*c[5]+a[5]];
  const color=(n: number)=>'#'+[n&255,(n>>>8)&255,(n>>>16)&255].map(n=>n.toString(16).padStart(2,'0')).join('');
  let state: { matrix: number[]; brush: string; pen: string; penWidth: number; font: any; textColor: string; align: number; fillRule: string; arcCw: boolean }={matrix:identity(),brush:'#ffffff',pen:'#000000',penWidth:1,font:null,textColor:'#000000',align:0,fillRule:'evenodd',arcCw:false},p=0,count=0,eof=false;   // 【変更 0.1714】arcCw: 弧の向き (既定は左回り)
  const transform=()=>`transform="matrix(${state.matrix.join(' ')})"`;
  let pos=[0,0];   // 【追加 0.405】今の位置 (more のときだけ使う)
  const sw=()=>state.penWidth>0?`stroke-width="${state.penWidth}"`:'stroke-width="1" vector-effect="non-scaling-stroke"';   // 【追加 0.405】幅 0 のペンは画面の 1 画素
  const stock=(id: number)=>{
    if(id===0)state.brush='#ffffff';else if(id===4)state.brush='#000000';else if(id===5)state.brush='none';
    else if(id===6){state.pen='#ffffff';state.penWidth=1;}else if(id===7){state.pen='#000000';state.penWidth=1;}else if(id===8)state.pen='none';
    else if(id===14)state.font=null;else unsupported.add(37);
  };
  while(p+8<=length){
    const type=U(p),size=U(p+4);if(size<8 || size%4 || p+size>length || ++count>recordCount)return null;
    const need=(n: number)=>size>=n;
    if(type===1){if(p!==0 || size!==headerSize)return null;}
    else if(type===14){if(size<20 || p+size!==length)return null;eof=true;}
    else if(type===33){if(stack.length>=64)return null;stack.push({...state,matrix:state.matrix.slice()});}
    else if(type===34){if(!need(12)||I(p+8)!==-1||!stack.length)return null;state=stack.pop();}
    else if(type===35 || type===36){
      if(!need(type===35?32:36))return null;
      const m=Array.from({length:6},(_,i)=>ev.getFloat32(p+8+i*4,true));if(m.some(n=>!Number.isFinite(n)||Math.abs(n)>1e7))return null;
      const mode=type===35?4:U(p+32);
      if(mode===1)state.matrix=identity();else if(mode===2)state.matrix=mul(state.matrix,m);else if(mode===3)state.matrix=mul(m,state.matrix);else if(mode===4)state.matrix=m;else return null;
      if(state.matrix.some(n=>!Number.isFinite(n)||Math.abs(n)>1e8))return null;
    }else if(type===39){
      if(!need(24))return null;if(U(p+12)!==0 && U(p+12)!==1)unsupported.add(type);
      objects.set(U(p+8),{kind:'brush',color:U(p+12)===1?'none':color(U(p+16))});
    }else if(type===95){
      if(!need(52))return null;
      if((U(p+28)&15)!==0 || U(p+36)!==0)unsupported.add(type);
      objects.set(U(p+8),{kind:'pen',color:color(U(p+40)),width:U(p+32)});
    }else if(type===93 || type===94){
      // 【追加 0.6521】模様のブラシ (CreateMonoBrush・CreateDIBPatternBrushPt)。模様は描かず灰色で塗る (WMF の模様のブラシと同じ近似)。
      // 0.6520 までは作らなかったので、このブラシを選ぶ命令で図全体を「対応していない形か壊れている」にしていた
      if(!need(12))return null;unsupported.add(type);
      objects.set(U(p+8),{kind:'brush',color:'#999999'});
    }else if(type===82){
      if(!need(104))return null;
      const name=new TextDecoder('utf-16le').decode(b.subarray(start+p+40,start+p+104)).split('\0')[0];
      if(I(p+20)!==0||I(p+24)!==0)unsupported.add(type);
      objects.set(U(p+8),{kind:'font',name,height:Math.abs(I(p+12)),weight:I(p+28),italic:b[start+p+32]!==0});
    }else if(type===37){
      if(!need(12))return null;const id=U(p+8);
      if(id>=0x80000000)stock(id-0x80000000);
      else {const o=objects.get(id);if(!o)return null;if(o.kind==='brush')state.brush=o.color;else if(o.kind==='pen'){state.pen=o.color;state.penWidth=o.width;}else state.font=o;}
    }else if(type===40){if(!need(12))return null;objects.delete(U(p+8));}
    else if(type===19){if(!need(12))return null;state.fillRule=U(p+8)===1?'evenodd':'nonzero';}
    else if(type===22){if(!need(12))return null;state.align=U(p+8);}
    else if(type===24){if(!need(12))return null;state.textColor=color(U(p+8));}
    else if(type===86){
      if(!need(28))return null;const n=U(p+24);if(n<2||n>EMF_POLY_ITEMS||28+n*4>size)return null;
      const points=Array.from({length:n},(_,i)=>`${ev.getInt16(p+28+i*4,true)},${ev.getInt16(p+30+i*4,true)}`).join(' ');
      parts.push(`<polygon points="${points}" ${transform()} fill="${state.brush}" fill-rule="${state.fillRule}" stroke="${state.pen}" stroke-width="${state.penWidth}" stroke-linejoin="round"/>`);
    }else if(more && (type===84) && need(76) && !(U(p+52)&16) && state.font && U(p+44)>0 && U(p+44)<=EMF_POLY_ITEMS && U(p+48)>=76 && U(p+48)+U(p+44)*2<=size){
      // 【追加 0.405】RTF の EMF の文字: 揃え (左・中・右、上・基準線) は TextAlign のとおり。字間 (dx) は使わない
      const n=U(p+44),offset=U(p+48),text=new TextDecoder('utf-16le').decode(b.subarray(start+p+offset,start+p+offset+n*2));texts.push(text);
      const font=state.font,al=state.align,anchor=(al&6)===6?'middle':((al&6)===2?'end':'start'),base=(al&24)===24?'alphabetic':((al&8)?'text-after-edge':'text-before-edge');
      const fh=font.height>0&&font.height<=EMF_FONT_HEIGHT?font.height:12;
      parts.push(`<text ${transform()} x="${I(p+36)}" y="${I(p+40)}" text-anchor="${anchor}" dominant-baseline="${base}" font-family="${esc(font.name)}, sans-serif" font-size="${fh}" font-weight="${Math.max(100,Math.min(900,font.weight||400))}" font-style="${font.italic?'italic':'normal'}" fill="${state.textColor}" xml:space="preserve">${esc(text)}</text>`);
    }else if(more && [85,87,88,89,91,90].includes(type) && need(28)){
      // 【追加 0.405】RTF の EMF: ベジエ (85・88)・折れ線 (87・89)・複数の多角形 (91)・複数の折れ線 (90)。座標は 16 ビット
      const poly=type===91||type===90,np=poly?U(p+24):1,n=U(p+(poly?28:24)),q0=p+(poly?32+np*4:28);
      if(n>0&&n<=EMF_POLY_POINTS&&np>0&&np<=EMF_POLY_ITEMS&&q0-p+n*4<=size){
        const pt=(i: number)=>`${ev.getInt16(q0+i*4,true)},${ev.getInt16(q0+i*4+2,true)}`;
        let d='';
        if(type===85||type===88){
          const s0=type===88?`M${pos[0]},${pos[1]} C`:`M${pt(0)} C`;d=s0;
          for(let i=type===88?0:1;i<n;i++)d+=' '+pt(i);
          if(type===88&&n>=1)pos=[ev.getInt16(q0+(n-1)*4,true),ev.getInt16(q0+(n-1)*4+2,true)];
        }else if(type===87||type===89){
          d=(type===89?`M${pos[0]},${pos[1]} L`:'M')+Array.from({length:n},(_,i)=>pt(i)).join(' L');
          if(type===89)pos=[ev.getInt16(q0+(n-1)*4,true),ev.getInt16(q0+(n-1)*4+2,true)];
        }else{
          let k=0;
          for(let j=0;j<np;j++){const c=U(p+32+j*4);if(c<1||k+c>n)break;d+='M'+Array.from({length:c},(_,i)=>pt(k+i)).join(' L')+(type===91?' Z':'');k+=c;}
        }
        const fill=type===91?state.brush:'none';
        parts.push(`<path d="${d}" ${transform()} fill="${fill}" fill-rule="${state.fillRule}" stroke="${state.pen}" ${sw()} stroke-linejoin="round"/>`);
      }else unsupported.add(type);
    }else if(more && (type===42||type===43) && need(24)){
      // 【追加 0.405】楕円 (42)・四角 (43)
      const x0=I(p+8),y0=I(p+12),x1=I(p+16),y1=I(p+20);
      parts.push(type===42?`<ellipse cx="${(x0+x1)/2}" cy="${(y0+y1)/2}" rx="${Math.abs(x1-x0)/2}" ry="${Math.abs(y1-y0)/2}" ${transform()} fill="${state.brush}" stroke="${state.pen}" ${sw()}/>`
        :`<rect x="${Math.min(x0,x1)}" y="${Math.min(y0,y1)}" width="${Math.abs(x1-x0)}" height="${Math.abs(y1-y0)}" ${transform()} fill="${state.brush}" stroke="${state.pen}" ${sw()}/>`);
    }else if(more && (type===45||type===46||type===47) && need(40)){
      // 【追加 0.1714】RTF の EMF: 弧 (45 EMR_ARC)・弦 (46 EMR_CHORD)・扇形 (47 EMR_PIE)。囲む四角と、始まり・終わりの向きを示す点 (MS-EMF 2.3.5)。
      // 向きは EMR_SETARCDIRECTION (57。既定は左回り)。始まりと終わりが同じ向きなら楕円の全周 (GDI と同じ。WMF の 0.1651 と同じく半周 2 つ)。
      // 0.1713 までは描かずに「描けなかった命令」に数えていた (25 回目のレビューで見送り、27 回目のレビューの R6 で採用)
      const le=I(p+8),to=I(p+12),ri=I(p+16),bo=I(p+20),cx=(le+ri)/2,cy=(to+bo)/2,rx=Math.abs(ri-le)/2,ry=Math.abs(bo-to)/2;
      if(rx>0&&ry>0){
        const f2=(v: number)=>String(Math.round(v*100)/100),P=(a: number)=>f2(cx+rx*Math.cos(a))+','+f2(cy+ry*Math.sin(a));
        const a0=Math.atan2((I(p+28)-cy)/ry,(I(p+24)-cx)/rx),a1=Math.atan2((I(p+36)-cy)/ry,(I(p+32)-cx)/rx);
        let d=state.arcCw?a1-a0:a0-a1;while(d<=0)d+=2*Math.PI;   // 図の座標は下向きが正なので、左回りは角度の減る向き
        const sweep=state.arcCw?1:0,half=state.arcCw?a0+Math.PI:a0-Math.PI,R=f2(rx)+','+f2(ry);
        let path=P(a0)===P(a1)?`M${P(a0)} A${R} 0 0 ${sweep} ${P(half)} A${R} 0 0 ${sweep} ${P(a0)}`:`M${P(a0)} A${R} 0 ${d>Math.PI?1:0} ${sweep} ${P(a1)}`;
        if(type===47)path+=` L${f2(cx)},${f2(cy)} Z`;else if(type===46)path+=' Z';
        parts.push(`<path d="${path}" ${transform()} fill="${type===45?'none':state.brush}" stroke="${state.pen}" ${sw()}/>`);
      }
    }else if(more && type===57 && need(12)){state.arcCw=U(p+8)===2;}   // 【追加 0.1714】EMR_SETARCDIRECTION (1 左回り・2 右回り)
    else if(more && type===27 && need(16)){pos=[I(p+8),I(p+12)];}
    else if(more && type===54 && need(16)){
      const x=I(p+8),y=I(p+12);
      parts.push(`<line x1="${pos[0]}" y1="${pos[1]}" x2="${x}" y2="${y}" ${transform()} stroke="${state.pen}" ${sw()}/>`);pos=[x,y];
    }else if(more && type===38 && need(28)){
      // 【追加 0.405】CreatePen (形 PS_NULL = 5 は線なし)
      objects.set(U(p+8),{kind:'pen',color:(U(p+12)&15)===5?'none':color(U(p+24)),width:I(p+16)});
    }else if(type===84){
      if(!need(76))return null;const n=U(p+44),offset=U(p+48),flags=U(p+52),dx=U(p+72);
      if(n>EMF_POLY_ITEMS||offset<76||offset+n*2>size || (dx && (dx<76||dx+n*4>size)))return null;
      // 字形の番号 (glyph index) は Unicode ではない。読める文字を作り出さない。
      if(flags&16){unsupported.add(type);p+=size;continue;}
      const text=new TextDecoder('utf-16le').decode(b.subarray(start+p+offset,start+p+offset+n*2));texts.push(text);
      if(flags!==0 || state.align!==24 || !state.font || U(p+24)!==2){unsupported.add(type);p+=size;continue;}
      let x=I(p+36);const xs: number[]=[];for(let i=0;i<n;i++){xs.push(x);if(dx)x+=I(p+dx+i*4);}
      const font=state.font;if(font.height<=0||font.height>EMF_FONT_HEIGHT)return null;
      parts.push(`<text ${transform()} x="${dx?xs.join(' '):I(p+36)}" y="${I(p+40)}" font-family="${esc(font.name)}, sans-serif" font-size="${font.height}" font-weight="${Math.max(100,Math.min(900,font.weight))}" font-style="${font.italic?'italic':'normal'}" fill="${state.textColor}" xml:space="preserve">${esc(text)}</text>`);
    }else if(type===76){
      // DSTCOPY は画素に触らない。EMF+ の予備の描画が範囲を示すのに使う。
      if(!need(100))return null;if(U(p+40)!==0x00aa0029)unsupported.add(type);
    }else if(type===10 || type===12){if(!need(16))return null;if(I(p+8)!==0||I(p+12)!==0)unsupported.add(type);}
    else if(type===18){if(!need(12))return null;if(U(p+8)!==1)unsupported.add(type);}
    else if(!(more?[28,58,70,98,59,60,61,62,65,75,48,30,67,68]:[28,58,70,98]).includes(type))unsupported.add(type);
    p+=size;
  }
  if(!eof||p!==length||count!==recordCount||stack.length)return null;
  const svg=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${bounds[0]} ${bounds[1]} ${width} ${height}" width="${width}" height="${height}">${parts.join('')}</svg>`;
  return {format:'emf',byteStart:start,byteEnd:end,width,height,frame,texts,svg,unsupportedRecords:[...unsupported],approximate:true};
}
// 【追加 0.275】\x03EmbeddedPress の "METAFILE" の包装 (48 バイト) の後ろに、WMF の描画命令がそのまま入っている図
// (一太郎文書ファイル解析フォルダの analysis_result/z_drive/findings.md の発見 1)。包装の +32 は写像モード、+36・+40 は図の幅・高さ
// (1/100 mm。METAFILEPICT と同じ並び)。WMF の命令は Microsoft の WMF 仕様 (MS-WMF) のとおりに読む。
// 描くもの: 線・折れ線・多角形・複数の多角形・四角・角の丸い四角・楕円・弧・扇形・点 (SetPixel)・文字 (TextOut・ExtTextOut。
// 文字は Shift_JIS)・ビットマップ (DibStretchBlt・StretchDIB・DibBitBlt)。ペン・ブラシ・書体の作成と選択・削除、SaveDC/RestoreDC、
// 窓の原点と大きさ、文字の揃え・色、塗りの規則を追う。クリップ・ラスター演算・模様のブラシは近似 (模様は薄い灰色)。
// 読めない命令は描かずに数える。WMFC (EMF を包んだもの) は parseEmbeddedPress が読むので、ここでは null
function wmfSvg(input: Uint8Array | ArrayBuffer): JtdVector | null {
  const b = bytes(input);
  if (b.length < 72 || b.length > METAFILE_WMF_WRAP_BYTES || !match(b, 0, 'METAFILE')) return null;
  const v = new DataView(b.buffer, b.byteOffset, b.length);
  const u16 = (p: number) => v.getUint16(p, true), i16 = (p: number) => v.getInt16(p, true), u32 = (p: number) => v.getUint32(p, true);
  if (u16(48) !== 1 || u16(50) !== 9) return null;
  if (u16(70) === 0x626 && match(b, 76, 'WMFC')) return null;
  const extW = u32(36), extH = u32(40);
  if (!(extW > 0 && extH > 0 && extW <= WMF_EXTENT && extH <= WMF_EXTENT)) return null;
  const end = Math.min(b.length, 48 + u32(54) * 2);
  const parts: string[] = [], texts: string[] = [], unsupported = new Set<number>();
  const objs: any[] = [];   // WMF の物の表 (作ると空いているいちばん小さい番号に入る)
  // 【変更 0.276】空き番号は消したときに覚えておき (いちばん小さい番号を取り出せる山)、表は 65535 個まで (番号は u16)。
  // 0.275 は作るたびに表を先頭から探していたので、消さずに作り続ける WMF で時間が件数の 2 乗で増えた (コードレビュー_0275 の 1)。
  // 頭の +58 の物の数は、手元の WMF で 0 のものが多いので使わない
  const free: number[] = [];
  const freePush = (k: number) => { let i = free.push(k) - 1; while (i) { const j = (i - 1) >> 1; if (free[j] <= free[i]) break; [free[i], free[j]] = [free[j], free[i]]; i = j; } };
  const freePop = () => {
    const top = free[0], last = free.pop();
    if (free.length && last !== undefined) { free[0] = last; let i = 0; for (;;) { const l = i * 2 + 1, r = l + 1; let m = i; if (l < free.length && free[l] < free[m]) m = l; if (r < free.length && free[r] < free[m]) m = r; if (m === i) break; [free[i], free[m]] = [free[m], free[i]]; i = m; } }
    return top;
  };
  let full = false;
  const put = (o: any) => {
    const k = free.length ? freePop() : objs.length;
    if (k >= 65535) { full = true; return; }
    objs[k] = o;
  };
  const color = (p: number) => '#' + [b[p], b[p + 1], b[p + 2]].map(n => n.toString(16).padStart(2, '0')).join('');
  // 描画の状態 (窓・ビューポートの原点と大きさ、ペン・ブラシ・書体、文字の揃えと色、塗りの規則、今の位置)
  type WmfState = { org: number[]; ext: number[] | null; vorg: number[]; vext: number[] | null; pen: any; brush: any; font: any; align: number; text: string; fill: string; pos: number[] };
  let st: WmfState = { org: [0, 0], ext: null, vorg: [0, 0], vext: null, pen: { c: '#000000', w: 0, s: 0 }, brush: { c: '#ffffff', s: 0 }, font: null, align: 0, text: '#000000', fill: 'evenodd', pos: [0, 0] };
  const stack: WmfState[] = [];
  // 論理座標 → 図の座標 (1/100 mm)。窓の大きさが分かる前の描画は描かない
  // 【変更 0.277】ビューポート (SetViewportOrg・SetViewportExt) も入れる。窓 → ビューポートは GDI の式 (論理 − 窓の原点) × ビューポートの大きさ
  // ÷ 窓の大きさ + ビューポートの原点。最初に指定されたビューポートの大きさを図の全体とみなす (推測。手元の WMF はビューポートを使わない)。
  // ビューポートの大きさが無いときは 0.276 までと同じ (窓が図の全体。ビューポートの原点は論理の単位でずらす)
  let vref: number[] | null = null;
  // 【変更 0.383】窓・ビューポートの大きさが分かる前に呼ばれたときは 1 として計る (呼ぶ側は、窓の大きさが分かってから描く)
  const E = () => st.ext || [1, 1], VR = () => vref || [1, 1];
  const kx = () => st.vext ? st.vext[0] / E()[0] * extW / VR()[0] : extW / E()[0], ky = () => st.vext ? st.vext[1] / E()[1] * extH / VR()[1] : extH / E()[1];
  const X = (x: number) => st.vext ? ((x - st.org[0]) * st.vext[0] / E()[0] + st.vorg[0]) * extW / VR()[0] : (x - st.org[0] + st.vorg[0]) * extW / E()[0];
  const Y = (y: number) => st.vext ? ((y - st.org[1]) * st.vext[1] / E()[1] + st.vorg[1]) * extH / VR()[1] : (y - st.org[1] + st.vorg[1]) * extH / E()[1];
  const sx = () => Math.abs(kx()), sy = () => Math.abs(ky());
  const f2 = (n: number) => (Math.round(n * 100) / 100).toString();
  const strokeAttr = () => {
    const pn = st.pen;
    if (pn.s === 5) return ' stroke="none"';
    const w = Math.max(pn.w * sx(), 15);   // 太さ 0 は 1 画素 (0.15 mm にする)
    const dash = ({ 1: [6, 3], 2: [1.5, 3], 3: [6, 3, 1.5, 3], 4: [6, 3, 1.5, 3, 1.5, 3] } as Record<number, number[]>)[pn.s];
    return ` stroke="${pn.c}" stroke-width="${f2(w)}"${dash ? ` stroke-dasharray="${dash.map(d => f2(d * w)).join(' ')}"` : ''} stroke-linejoin="round" stroke-linecap="round"`;
  };
  const fillAttr = () => {
    const br = st.brush;
    if (br.s === 1) return ' fill="none"';
    if (br.s === 2) return ` fill="${br.c}" fill-opacity="0.35"`;   // 斜線などの模様は薄い塗りで近似
    if (br.s === 3) return ' fill="#999999" fill-opacity="0.3"';   // 模様のブラシ (ビットマップ) は近似
    return ` fill="${br.c}"`;
  };
  // DIB (BITMAPINFOHEADER から) → BMP の data: URL
  const dibUrl = (o: number, lim: number) => {
    if (o + 40 > lim) return null;
    const hs = u32(o), w = v.getInt32(o + 4, true), hh = v.getInt32(o + 8, true), bits = u16(o + 14), comp = u32(o + 16), sizeImage = u32(o + 20), used = u32(o + 32);
    const h = Math.abs(hh);
    if (hs < 40 || hs > 124 || w <= 0 || !h || w * h > JTD_IMAGE_PIXELS || ![1, 4, 8, 16, 24, 32].includes(bits) || comp > 3) return null;
    const colors = bits <= 8 ? (used && used <= 1 << bits ? used : 1 << bits) : 0;
    const head = hs + (comp === 3 && hs === 40 ? 12 : 0) + colors * 4;
    const len = comp === 1 || comp === 2 ? sizeImage : Math.ceil(w * bits / 32) * 4 * h;
    if (!len || o + head + len > lim || head + len > WMF_DIB_BYTES) return null;
    const data = new Uint8Array(14 + head + len), dv = new DataView(data.buffer);
    data[0] = 0x42; data[1] = 0x4d;
    dv.setUint32(2, data.length, true);
    dv.setUint32(10, 14 + head, true);
    data.set(b.subarray(o, o + head + len), 14);
    let s = '';
    for (let i = 0; i < data.length; i += 0x8000) s += String.fromCharCode.apply(null, data.subarray(i, i + 0x8000) as unknown as number[]);
    return { url: 'data:image/bmp;base64,' + btoa(s), w, h, up: hh > 0 };   // 【変更 0.277】画像の大きさと下から上の並びか (切り出しに使う)
  };
  // 【変更 0.277】src: 画像の中の元の四角 { x, y, w, h, bottom } (画素)。画像の一部なら、その四角だけを描く (0.276 までは画像の全体)。
  // StretchDIB は下から上の並びの DIB の原点が左下 (bottom)、DibStretchBlt・DibBitBlt は左上 (GDI の StretchDIBits・StretchBlt と同じ)。
  // 裏返し (幅・高さが負) や画像からはみ出す四角は切り出さない
  const blit = (im: { url: string; w: number; h: number; up: boolean } | null, x: number, y: number, w: number, h: number, src: { x: number; y: number; w: number; h: number; bottom?: boolean }) => {
    if (!im || !st.ext) return;
    const x0 = X(x), y0 = Y(y), x1 = X(x + w), y1 = Y(y + h);
    const box = `x="${f2(Math.min(x0, x1))}" y="${f2(Math.min(y0, y1))}" width="${f2(Math.abs(x1 - x0))}" height="${f2(Math.abs(y1 - y0))}" preserveAspectRatio="none"`;
    let cut: number[] | null = null;
    if (src && src.w > 0 && src.h > 0 && src.x >= 0 && src.y >= 0 && src.x + src.w <= im.w && src.y + src.h <= im.h && (src.x || src.y || src.w !== im.w || src.h !== im.h)) {
      cut = [src.x, src.bottom && im.up ? im.h - src.y - src.h : src.y, src.w, src.h];
    }
    if (!cut) parts.push(`<image ${box} href="${im.url}"/>`);
    else parts.push(`<svg ${box} viewBox="${cut.join(' ')}" overflow="hidden"><image width="${im.w}" height="${im.h}" preserveAspectRatio="none" href="${im.url}"/></svg>`);
  };
  const sjis = new TextDecoder('shift_jis'), latin = new TextDecoder('windows-1252');
  // 【変更 0.964】字体の文字セットが SHIFTJIS (128) のほか、DEFAULT_CHARSET (1) と字体を選んでいないとき (システムの字体) も、日本語の
  // Windows では Shift_JIS。0.963 は windows-1252 で読み、「日本」が「“ú–{」になった (0.963 のレビュー F-12)。ANSI (0) は、
  // 0x80 以上のバイトが Shift_JIS として正しく読めるときだけ Shift_JIS にする
  const sjisFatal = new TextDecoder('shift_jis', { fatal: true });
  const isSjis = (a?: Uint8Array) => {
    const cs = st.font ? st.font.cs : 1;
    if (cs === 128 || cs === 1) return true;
    if (cs !== 0 || !a || !a.some(x => x >= 0x80)) return false;
    try { sjisFatal.decode(a); return true; } catch { return false; }
  };
  // 文字列は Shift_JIS として読めれば Shift_JIS、読めなければ Latin-1 で読む。lead は Shift_JIS の 2 バイト文字の 1 バイト目か
  // (文字ごとの送り dx を 2 バイトで 1 字ぶんに数えるため)
  const decode = (a: Uint8Array) => (isSjis(a) ? sjis : latin).decode(a);
  let leadSjis = false;   // drawText の中で、その文字列を Shift_JIS で読んだか
  const lead = (c: number) => leadSjis && ((c >= 0x81 && c <= 0x9f) || (c >= 0xe0 && c <= 0xfc));
  // 【追加 0.276】XML で使えない制御文字 (タブ・改行以外の U+0000〜U+001F と U+007F)。図の SVG は <img> が XML として読むので、
  // 1 字でも入ると図全体が出なかった (コードレビュー_0275 の 2)
  const CTRL = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g;
  // TextOut・ExtTextOut の文字を SVG の <text> にする。位置は文字の揃え (align)、大きさ・傾きは今の書体 (st.font) から
  const drawText = (x: number, y: number, raw: Uint8Array, dx: number[] | null) => {
    if (!st.ext || !raw.length) return;
    leadSjis = isSjis(raw);
    let s = decode(raw).replace(CTRL, '');
    if (!s.trim()) return;
    const fnt = st.font || { h: 12, w: 400, it: false, esc: 0, name: '' };
    const fs = Math.max(1, Math.abs(fnt.h) * sy() * (fnt.h > 0 ? 0.85 : 1));   // 正の高さは行の高さ (字の大きさはその 8〜9 割ほど)
    const ha = st.align & 6, va = st.align & 24;
    const anchor = ha === 6 ? 'middle' : ha === 2 ? 'end' : 'start';
    const base = va === 24 ? '' : va === 8 ? ' dominant-baseline="text-after-edge"' : ' dominant-baseline="text-before-edge"';
    let xs = f2(X(x));
    if (dx && anchor === 'start') {
      // 1 字ずつの送り (Shift_JIS の 2 バイトの字は 2 つの送りの和)。【変更 0.276】制御文字は位置ごと除く
      const pos: string[] = [], chs: string[] = []; let cx = x;
      for (let i = 0; i < raw.length; i++) {
        const two = lead(raw[i]) && i + 1 < raw.length;
        const ch = decode(raw.subarray(i, i + (two ? 2 : 1)));
        if (ch.replace(CTRL, '')) { pos.push(f2(X(cx))); chs.push(ch); }
        cx += dx[i] + (two ? dx[i + 1] : 0); if (two) i++;
      }
      if (pos.length === [...chs.join('')].length) { xs = pos.join(' '); s = chs.join(''); }
    }
    texts.push(s);
    // 文字の傾き (escapement) は、GDI の互換モードでは画面の上で左回り (写像の向きによらない)。0.275 のレビューの 7 で「上下が反転した
    // 写像では向きが逆」としたのは誤りで、このままでよい (0.277 で確かめた)
    const rot = fnt.esc ? ` transform="rotate(${f2(-fnt.esc / 10)} ${f2(X(x))} ${f2(Y(y))})"` : '';
    parts.push(`<text x="${xs}" y="${f2(Y(y))}" font-size="${f2(fs)}"${fnt.name ? ` font-family="${esc(fnt.name)}, serif"` : ''} font-weight="${fnt.w >= 600 ? 'bold' : 'normal'}"${fnt.it ? ' font-style="italic"' : ''} fill="${st.text}" text-anchor="${anchor}"${base}${rot} xml:space="preserve">${esc(s)}</text>`);
  };
  const pts = (p: number, n: number) => { const a: string[] = []; for (let i = 0; i < n; i++) a.push(f2(X(i16(p + i * 4))) + ',' + f2(Y(i16(p + i * 4 + 2)))); return a.join(' '); };
  const ellipseArc = (p: number, kind: 'arc' | 'pie' | 'chord') => {   // Arc (0x817)・Pie (0x81A)・Chord (0x830): yEnd xEnd yStart xStart bottom right top left
    const ye = i16(p + 6), xe = i16(p + 8), ys = i16(p + 10), xs = i16(p + 12), bo = i16(p + 14), ri = i16(p + 16), to = i16(p + 18), le = i16(p + 20);
    const cx = (X(le) + X(ri)) / 2, cy = (Y(to) + Y(bo)) / 2, rx = Math.abs(X(ri) - X(le)) / 2, ry = Math.abs(Y(bo) - Y(to)) / 2;
    if (!(rx > 0 && ry > 0)) return;
    const a0 = Math.atan2((Y(ys) - cy) / ry, (X(xs) - cx) / rx), a1 = Math.atan2((Y(ye) - cy) / ry, (X(xe) - cx) / rx);
    const flip = kx() * ky() < 0;   // 【変更 0.277】ビューポートも入れる   // 左回り (WMF の既定) は、上下が反転していなければ画面でも左回り
    let d = flip ? a1 - a0 : a0 - a1; while (d <= 0) d += 2 * Math.PI;
    // 楕円の上の角度 a の点を "x,y" の文字列にする
    const P = (a: number) => f2(cx + rx * Math.cos(a)) + ',' + f2(cy + ry * Math.sin(a));
    // 【修正 0.1651】始まりと終わりの向きが同じ (図の座標で同じ点になる) ときは、GDI と同じく楕円の全周を描く。0.1650 までは
    // 同じ点から同じ点への 1 本の弧にし、SVG の決まり (両端が同じ弧は描かない) で何も出なかった (Pie は中心への線だけ、Chord は何も)。
    // 全周は半周 2 つに分けて描く (25 回目のレビューの R1)
    const sweep = flip ? 1 : 0, half = flip ? a0 + Math.PI : a0 - Math.PI;
    let path = P(a0) === P(a1) ? `M${P(a0)} A${f2(rx)},${f2(ry)} 0 0 ${sweep} ${P(half)} A${f2(rx)},${f2(ry)} 0 0 ${sweep} ${P(a0)}`
      : `M${P(a0)} A${f2(rx)},${f2(ry)} 0 ${d > Math.PI ? 1 : 0} ${sweep} ${P(a1)}`;
    if (kind === 'pie') path += ` L${f2(cx)},${f2(cy)} Z`; else if (kind === 'chord') path += ' Z';
    parts.push(`<path d="${path}"${kind === 'arc' ? ' fill="none"' : fillAttr()}${strokeAttr()}/>`);
  };
  let p = 66, count = 0, eof = false, truncated = false;
  while (p + 6 <= end) {
    const size = u32(p) * 2, fn = u16(p + 4);
    if (size < 6 || p + size > end || ++count > WMF_RECORDS) return null;
    // 【追加 0.276】描く物は 20 万個まで。超えたらそこまでを出す (手元の WMF は多くて 1 万 7 千命令。コードレビュー_0275 の 3)
    if (parts.length >= WMF_SVG_PARTS) { truncated = true; break; }
    const q = p + 6;   // 引数の先頭 (WMF の引数は多くが後ろから並ぶ)
    // 記録の頭 6 バイトの後に、引数が n バイトあるか (足りない記録は読まずに飛ばす)
    const need = (n: number) => size >= 6 + n;
    if (fn === 0) { eof = true; break; }
    const drawable = !!st.ext;
    switch (fn) {
      case 0x020b: if (need(4)) st.org = [i16(q + 2), i16(q)]; break;   // SetWindowOrg (y, x)
      case 0x020c: if (need(4) && i16(q) && i16(q + 2)) st.ext = [i16(q + 2), i16(q)]; break;   // SetWindowExt
      case 0x020d: if (need(4)) st.vorg = [i16(q + 2), i16(q)]; break;   // 【追加 0.277】SetViewportOrg (y, x)
      case 0x020e: if (need(4) && i16(q) && i16(q + 2)) { st.vext = [i16(q + 2), i16(q)]; if (!vref) vref = st.vext.map(Math.abs); } break;   // 【追加 0.277】SetViewportExt
      case 0x0103: case 0x0104: case 0x0107: case 0x0201: case 0x0102: case 0x0234: case 0x0035: case 0x0626: break;   // 写像モード・ROP2・伸縮の仕方・背景色・背景の塗り・パレット・Escape
      // 【修正 0.964】CreatePalette は物の表の欄を 1 つ使う (MS-WMF)。0.963 は何もしないとし、後の SelectObject の番号がずれて違うペン・
      // 塗り・字体を選んだ (0.963 のレビュー F-11)
      case 0x00f7: put({ t: 'other' }); break;
      case 0x0106: if (need(2)) st.fill = u16(q) === 2 ? 'nonzero' : 'evenodd'; break;
      case 0x012e: if (need(2)) st.align = u16(q); break;
      case 0x0209: if (need(4)) st.text = color(q); break;
      case 0x001e: if (stack.length < 1000) stack.push(JSON.parse(JSON.stringify(st))); break;   // SaveDC (【変更 0.276】1000 段まで。手元の WMF は 2 段まで)
      case 0x0127: if (need(2)) { let k = i16(q); if (k < 0) { while (k++ < 0 && stack.length) st = stack.pop() || st; } else if (k > 0 && k <= stack.length) { st = stack[k - 1]; stack.length = k - 1; } } break;   // RestoreDC (負は相対、【追加 0.277】正は何段目か)
      case 0x02fa: if (need(10)) put({ t: 'pen', s: u16(q) & 15, w: Math.abs(i16(q + 2)), c: color(q + 6) }); break;
      case 0x02fc: if (need(8)) put({ t: 'brush', s: u16(q), c: color(q + 2) }); break;
      case 0x0142: case 0x01f9: put({ t: 'brush', s: 3, c: '#999999' }); unsupported.add(fn); break;   // 模様のブラシ
      case 0x02fb: if (need(18)) {   // CreateFontIndirect
        let n = 0; while (n < 32 && q + 18 + n < p + size && b[q + 18 + n]) n++;
        const raw = b.subarray(q + 18, q + 18 + n);
        put({ t: 'font', h: i16(q), esc: i16(q + 4), w: i16(q + 8), it: !!b[q + 10], cs: b[q + 13], name: (b[q + 13] === 128 || b[q + 13] === 1 ? sjis : latin).decode(raw).replace(CTRL, '') });   // 【変更 0.276】制御文字を除く
      } break;
      case 0x06ff: case 0x00f8: put({ t: 'other' }); break;   // 領域など (表の番号を埋めるだけ)
      case 0x012d: if (need(2)) { const o = objs[u16(q)]; if (o) { if (o.t === 'pen') st.pen = o; else if (o.t === 'brush') st.brush = o; else if (o.t === 'font') st.font = o; } } break;
      case 0x01f0: if (need(2) && objs[u16(q)]) { objs[u16(q)] = null; freePush(u16(q)); } break;   // DeleteObject (【変更 0.276】空き番号を覚える)
      case 0x0214: if (need(4)) st.pos = [i16(q + 2), i16(q)]; break;   // MoveTo
      case 0x0213: if (need(4) && drawable) { const x = i16(q + 2), y = i16(q); parts.push(`<line x1="${f2(X(st.pos[0]))}" y1="${f2(Y(st.pos[1]))}" x2="${f2(X(x))}" y2="${f2(Y(y))}"${strokeAttr()}/>`); st.pos = [x, y]; } break;
      case 0x0324: case 0x0325: if (need(2) && drawable) {   // Polygon・Polyline
        const n = i16(q); if (n >= 2 && need(2 + n * 4)) parts.push(fn === 0x0324 ? `<polygon points="${pts(q + 2, n)}"${fillAttr()} fill-rule="${st.fill}"${strokeAttr()}/>` : `<polyline points="${pts(q + 2, n)}" fill="none"${strokeAttr()}/>`);
      } break;
      case 0x0538: if (need(2) && drawable) {   // PolyPolygon
        const k = u16(q); if (!need(2 + k * 2)) break;
        let o = q + 2 + k * 2, d = '';
        for (let i = 0; i < k; i++) { const n = i16(q + 2 + i * 2); if (n < 2 || !need(o - q + n * 4)) { d = ''; break; } d += 'M' + pts(o, n).replaceAll(' ', ' L') + 'Z'; o += n * 4; }
        if (d) parts.push(`<path d="${d}"${fillAttr()} fill-rule="${st.fill}"${strokeAttr()}/>`);
      } break;
      case 0x041b: case 0x0418: case 0x061c: if (need(fn === 0x061c ? 12 : 8) && drawable) {   // Rectangle・Ellipse・RoundRect (bottom right top left)。【変更 0.276】RoundRect は角の高さ・幅の分も確かめる
        const o = fn === 0x061c ? 4 : 0, bo = Y(i16(q + o)), ri = X(i16(q + o + 2)), to = Y(i16(q + o + 4)), le = X(i16(q + o + 6));
        const x = Math.min(le, ri), y = Math.min(to, bo), w = Math.abs(ri - le), h = Math.abs(bo - to);
        if (fn === 0x0418) parts.push(`<ellipse cx="${f2(x + w / 2)}" cy="${f2(y + h / 2)}" rx="${f2(w / 2)}" ry="${f2(h / 2)}"${fillAttr()}${strokeAttr()}/>`);
        else parts.push(`<rect x="${f2(x)}" y="${f2(y)}" width="${f2(w)}" height="${f2(h)}"${fn === 0x061c ? ` rx="${f2(Math.abs(i16(q + 2) * sx()) / 2)}" ry="${f2(Math.abs(i16(q) * sy()) / 2)}"` : ''}${fillAttr()}${strokeAttr()}/>`);
      } break;
      case 0x0817: if (need(16) && drawable) ellipseArc(q - 6, 'arc'); break;
      case 0x081a: if (need(16) && drawable) ellipseArc(q - 6, 'pie'); break;
      case 0x0830: if (need(16) && drawable) ellipseArc(q - 6, 'chord'); break;
      case 0x041f: if (need(8) && drawable) {   // SetPixel: 色、y、x。1 論理単位の四角
        const y = i16(q + 4), x = i16(q + 6);
        parts.push(`<rect x="${f2(Math.min(X(x), X(x + 1)))}" y="${f2(Math.min(Y(y), Y(y + 1)))}" width="${f2(sx())}" height="${f2(sy())}" fill="${color(q)}"/>`);
      } break;
      case 0x0521: if (need(2) && drawable) {   // TextOut: 字数、文字列 (偶数に詰める)、y、x
        const n = i16(q), o = q + 2 + ((n + 1) & ~1);
        if (n > 0 && need(2 + ((n + 1) & ~1) + 4)) drawText(i16(o + 2), i16(o), b.subarray(q + 2, q + 2 + n), null);
      } break;
      case 0x0a32: if (need(8) && drawable) {   // ExtTextOut: y、x、字数、選択肢、(四角)、文字列、(送り)
        const y = i16(q), x = i16(q + 2), n = i16(q + 4), opt = u16(q + 6);
        let o = q + 8 + (opt & 6 ? 8 : 0);
        if (n <= 0 || o + n > p + size) break;
        const raw = b.subarray(o, o + n);
        o += (n + 1) & ~1;
        let dx: number[] | null = null;
        if (o + n * 2 <= p + size) { dx = []; for (let i = 0; i < n; i++) dx.push(i16(o + i * 2)); }
        drawText(x, y, raw, dx);
      } break;
      case 0x0b41: if (drawable && size > 26 + 40) {   // DibStretchBlt (ビットマップ付き)
        blit(dibUrl(q + 20, p + size), i16(q + 18), i16(q + 16), i16(q + 14), i16(q + 12), { x: i16(q + 10), y: i16(q + 8), w: i16(q + 6), h: i16(q + 4) });
      } break;
      case 0x0f43: if (drawable && size > 28 + 40) {   // StretchDIB
        blit(dibUrl(q + 22, p + size), i16(q + 20), i16(q + 18), i16(q + 16), i16(q + 14), { x: i16(q + 12), y: i16(q + 10), w: i16(q + 8), h: i16(q + 6), bottom: true });
      } break;
      case 0x0940: if (drawable && size > 22 + 40) {   // DibBitBlt (ビットマップ付き)
        blit(dibUrl(q + 16, p + size), i16(q + 14), i16(q + 12), i16(q + 10), i16(q + 8), { x: i16(q + 6), y: i16(q + 4), w: i16(q + 10), h: i16(q + 8) });
      } break;
      case 0x0416: case 0x0415: case 0x0220: case 0x012c: unsupported.add(fn); break;   // クリップは描き方に入れない (近似)
      default: unsupported.add(fn);
    }
    p += size;
  }
  if ((!eof && !truncated) || !parts.length) return null;
  const wPx = extW / 100 * 96 / 25.4, hPx = extH / 100 * 96 / 25.4;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${extW} ${extH}" width="${f2(wPx)}" height="${f2(hPx)}" preserveAspectRatio="none" overflow="hidden">${parts.join('')}</svg>`;
  return { format: 'wmf', width: wPx, height: hPx, texts, svg, unsupportedRecords: [...unsupported].map(n => '0x' + n.toString(16)), approximate: true, truncated: truncated || full };   // 【変更 0.276】truncated
}
// 【変更 0.1734】即時関数 (export const Jtd = (() => { … return { … }; })()) をやめ、中の関数をモジュールの直下に置いた (中身はそのまま、字下げだけ)
export const Jtd = { parse, fragments, paragraphs, layoutBoxes, textOf, blank, embeddedJpeg, embeddedImage, embeddedDib, snapshot32, gciSvg, linkAnchors, parseEmbeddedPress, wmfSvg, emfSvg };   // 【変更 0.262】embeddedDib (0.268 snapshot32、0.270 gciSvg、0.275 wmfSvg、0.405 emfSvg)
