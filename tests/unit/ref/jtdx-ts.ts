// 【追加 0.9371】0.8970 までの TypeScript の src/office-core/jtdx.ts を凍結したもの (wasm-kernels-9371.test.ts が rust/kernels に移した新しい版と比べる)。import の置き場以外そのまま。
// -------------------------------------------------------------------------------------------------
// 【追加 0.260】一太郎文書の書式 (一太郎文書ファイル解析フォルダの jtd_ezpz.js を移した)
//
// 移植元: ezpzfile/ezpzfile-jtd (https://github.com/ezpzfile/ezpzfile-jtd) の
//   engine/crates/ezpzjtd-core/src/{ssmg,text,style,doc,page}.rs と形式資料 docs/spec/JTD-FORMAT.md。
//   Copyright (c) 2026 EZPZ File (https://ezpzfile.com) — MIT License (許諾の全文はファイルの末尾の注釈)。
// 読むもの:
//   1. /DocumentText のブロック格納庫 (SsmgV.01) を、末尾のディレクトリにしたがって正しい順に組み立て直す
//      (大きい文書の QLSTV.01 のピース分割も)。normalize は Jtd.parse にそのまま渡せる一続きの形を返す
//   2. 文字の書式 (本文の後ろの書式イベント列): 太字・斜体・大きさ・下線・色・傍点
//   3. 段落の書式 (行ヘッダ 0x0010 の TLV): 揃え・字下げ、罫線の行 (0x8F) とセル (0x0030) から表の列の位置
//   4. 用紙・余白・字数・行数 (/DocumentViewStyles)
// 書き方は jtd_ezpz.js と比べやすいように、なるべくそのまま写した (フォント表と HTML の出力は使わないので外した)。
// -------------------------------------------------------------------------------------------------
// 【追加 0.313】型
// 【変更 0.9861】JtdFig.anchorIds は src から外したので、0.9851 までの jtd-figure.ts の anchorIds をここに写した (中身は同じ)
const JtdFig = { anchorIds(u: Uint16Array): number[] {
  const out: number[] = [];
  for (let i = 0; i + 8 < u.length; i++) if (u[i] === 28 && u[i + 4] === 0x30 && u[i + 6] === 0x507) out.push(u[i + 8]);
  return out;
} };
import { colorrefHex } from '../../../src/common/color';   // 【追加 0.1951】
/** 文字の書式の生の値 (書式の番号 → 値) */
export type JtdxRawStyle = Map<number, number>;
/** 文字の書式の見た目 */
export interface JtdxCharStyle { bold?: boolean; italic?: boolean; sizePt?: number; font?: number; underline?: number; color?: string; baseline?: number; emphasis?: 'over' | 'under'; scaleX?: number; scaleY?: number; }   // 【変更 0.401】scaleX・scaleY: 横・縦の倍率 (%)
/** 段落の中の 1 続き (同じ見た目の文字)。anchor は図・枠の目印の通し番号 */
export interface JtdxRun { text: string; style: JtdxCharStyle; ruby: string | null; inline: boolean; anchor?: number; lineBreak?: boolean; fit?: number; note?: boolean; tcy?: boolean; leader?: number; }   // 【変更 0.3141】tcy: 縦中横 (縦書きで 2 字までを横に並べて 1 字の場所に)   // 【変更 0.3142】leader: 目次のリーダー (100「…」、101「‥」、1 実線。後ろの字はページ番号で、行の右端へ)   // 【変更 0.1025】note: 脚注の番号 (本文の「*1」など)   // 【変更 0.1021】fit: 均等割付の幅 (1/120 インチ = 0.6 pt)   // 【変更 0.351】lineBreak: LineMark の行の切れ目
export interface JtdxIndent { mm: boolean; left: number; right: number; firstLeft: number; firstRight: number; }
export interface JtdxFeed { kind: number; value: number; raw?: number[]; wrap?: { kind: number; value: number } | null; }   // 【変更 0.524】wrap: 前の組 (段落の中の折返しの行送り。null は標準)   // 【変更 0.496】raw: TLV の 4 つの値のすべて (表示に使った組の他の組も追えるように)
export interface JtdxRule { style: number; a: number; b: number; dist: number; }
export interface JtdxRuleKind { up: number; down: number; mid: number; below: number; nextMid: number; nextBelow: number; bUp: number; bDown: number;
  cUp?: string | null; cDown?: string | null; cMid?: string | null; cBelow?: string | null; cNextMid?: string | null; cNextBelow?: string | null; cBUp?: string | null; cBDown?: string | null; }   // 【変更 0.1021】c…: 罫線の色 (#rrggbb、null は自動 = 黒)
/** 罫線の行が引く線 (格子の単位) */
export interface JtdxRowLines { verticals: [number, boolean, boolean, number, number, (string | null)?, (string | null)?][]; below: [number, number, number, (string | null)?][]; middle: [number, number, number, (string | null)?][]; }   // 【変更 0.1021】終わりに色
export interface JtdxCell { left: number; right: number; paragraphs: JtdxPara[]; shade?: string | null; align?: string | null; up?: boolean; rows?: number; }   // 【変更 0.1026】up: 上の行のセルの続き (縦の結合)、rows: 結合した物理行の数 (先頭のセルだけ、2 以上)   // 【変更 0.1021】shade: 網掛けの色、align: セルの文字揃え (段落の揃えより先)
export interface JtdxRow { cells: JtdxCell[]; x0: number; rules: JtdxRule[]; width?: number; feed: JtdxFeed | null; ruled: boolean; lines: JtdxRowLines | null; pst?: number; brPt?: number; }
/** 本文の並びの 1 つ。type が 'paragraph' なら段落 (runs など)、'table' なら表 (width・rows)。【変更 0.383】2 通りの型に分けた */
// 【変更 0.393】pageBreaks: 前にある改ページ (000C) の数 (続けて 2 つ以上あるときだけ)。段組の文書では 1 つで 1 段送る
interface JtdxBlockBase { align?: string; indent?: JtdxIndent | null; feed?: JtdxFeed | null; pageBreakBefore?: boolean; pageBreaks?: number; boxed?: boolean; rule?: JtdxRow | null; }
export interface JtdxPara extends JtdxBlockBase { type: 'paragraph'; runs: JtdxRun[]; free?: boolean; pst?: number; wrap?: boolean; brPt?: number; sp?: [number, number]; }   // 【変更 0.393】free: LineMark の行が届かない段落 (Qolédé が折り返す)
export interface JtdxTable extends JtdxBlockBase { type: 'table'; width: number; rows: JtdxRow[]; }
export type JtdxBlock = JtdxPara | JtdxTable;
/** buildBlocks の結果 (tabMm: タブの間隔 mm) */
export type JtdxBlocks = JtdxBlock[] & { tabMm?: number | null; lineMark?: boolean; colsMark?: number };   // 【変更 0.1201】colsMark: 本文の先頭の 0020 レコードの段数   // 【変更 0.351】lineMark: LineMark の行で改行した
/** 字句 (tokenize の結果) */
interface JtdxToken { kind: 'inline' | 'record' | 'ctrl' | 'text'; start: number; end?: number; textStart?: number; a?: number; b?: number; text?: string; cls?: number; payload?: Uint16Array; code?: number; }
/** 用紙の設定 (pageSetup の結果) */
export interface JtdxPageSetup {
  paperMm: number[]; marginsMm: number[]; charsPerLine: number; linesPerPage: number; fontPt: number; columns: number; colGapMm: number; vertical: boolean;
  colGapRawMm?: number;   // 【追加 0.1201】1002 の 3 つ目のマスクのビット 6 の段の間 (mm。無ければ 0)。縦書きの段組で使う
  // 【変更 0.1019】0.267〜0.1018 の pageNumber (下の中央のページ番号だけ) を、柱 (ヘッダー・フッター) の一覧 headers と開始ページ番号 pageStart に替えた
  headers: JtdxHeader[]; pageStart: number;
  defaultFont?: number;   // 【追加 0.7372】文書の既定の書体 (1006 のビット 1 の書体の番号。/Font の番号)。書体を指していない字はこの書体で書く
}
/** 【追加 0.1019】柱 (ヘッダー・フッター) 1 つ。place: 場所 1〜9 (2・3 は上、ほかは下。2 と 3・6 と 7 がそろうと奇数ページと偶数ページ)、
 *  align: 0 左・1 中央・2 右、distMm: 用紙の端から文字の端まで (mm)、blocks: /Header の place − 1 番の中身 (headerTexts が入れる。"?" がページ番号) */
export interface JtdxHeader { place: number; align: number; distMm: number; blocks?: JtdxBlocks | null; }
/** 【追加 0.1020】/Frame の枠 1 つ。kind: 1 画像、2 文字枠、4 図形。x・y・w・h は 1/100 mm。fixed: 用紙の左上から測る (語 6 = 2)。
 *  onText: 本文の領域から測る (語 5 = 1)。wrap: 語 25 (回り込みの印) */
export interface JtdxFrame { id: number; kind: number; item: number; x: number; y: number; w: number; h: number; fixed: boolean; onText: boolean; wrap: number; hAlign?: number; }   // 【変更 0.3145】hAlign: 語 9 (2 = 右寄せ)
/** 【追加 0.1020】文字枠の線・塗り・影。fill: [位置 0〜1, 色] (1 つなら単色、2 つ以上なら angle 度のグラデーション)。shadow: [右 mm, 下 mm, 色] */
export interface JtdxBoxBorder { color: string; widthMm: number; radiusMm: number; dotted: boolean; double: boolean; line: boolean; fill: [number, string][]; angle: number; shadow: [number, number, string] | null; }
/** 【追加 0.1020】文字枠 1 つ。pad: 左・右・上・下の余白 (1/100 mm)。lineGap: 行間 (1/100 mm)。halfChars: 1 行の字数 (半角で数える) */
export interface JtdxTextBox { layout: number; blocks: JtdxBlocks; pad: number[]; vertical: boolean; sizePt: number | null; lineGap: number | null; halfChars: number | null; textColor: string | null; border: JtdxBoxBorder | null; frame: JtdxFrame | null; anchors?: number[]; }   // 【変更 0.1023】anchors: 文字の中の目印の枠の番号 (目印の順)

/** 【追加 0.1024】ページの背景。color: '#rrggbb'、pic: 用紙いっぱいに伸ばす絵 */
export interface JtdxBackground { color: string | null; pic: { mime: string; data: Uint8Array } | null; }

const be32 = (b: Uint8Array, o: number): number | null => (o + 4 <= b.length ? ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0 : null);
const be16 = (b: Uint8Array, o: number): number | null => (o + 2 <= b.length ? (b[o] << 8) | b[o + 1] : null);
const ascii = (b: Uint8Array, o: number, n: number) => String.fromCharCode(...b.subarray(o, o + n));
function toUnits(b: Uint8Array) {
  const n = b.length >> 1, u = new Uint16Array(n);
  for (let i = 0; i < n; i++) u[i] = (b[2 * i] << 8) | b[2 * i + 1];
  return u;
}
// バイト列の並びを 1 つにつなぐ
function concat(parts: Uint8Array[]) {
  let n = 0;
  for (const p of parts) n += p.length;
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
// ---- 1. SsmgV.01 (整数はビッグエンディアン)
//   "SsmgV.01" | u32 サブ数 | u32 ブロックサイズ(256) | u32 ブロック数 | ブロック…
//   ディレクトリ: サブごとに u32 番号 | u32 0 | u32 バイト長 | u32 n | u32 n | u32 ブロック番号×n。形が合わなければ null
function substreams(b: Uint8Array): Uint8Array[] | null {
  const subs = substreamsIndexed(b);
  return subs && subs.map(x => x.data);
}
// 【追加 0.1019】substreams の、ディレクトリの番号 (id) も返すもの。/Header は場所 k の柱が番号 k − 1 のサブ (ezpzfile-jtd 0.5.11)
function substreamsIndexed(b: Uint8Array): { id: number; data: Uint8Array }[] | null {
  if (b.length < 20 || ascii(b, 0, 8) !== 'SsmgV.01') return null;
  const subCount = be32(b, 8), blockSize = be32(b, 12), blockCount = be32(b, 16);
  if (!blockSize || !subCount || blockCount === null || subCount > 4096) return null;
  const dir = 20 + blockSize * blockCount;
  if (dir > b.length) return null;
  // 【変更 0.280】宣言の長さだけを先に確保して、要る分だけ写す (コードレビュー_0279 の Codex R1)。
  // 0.279 までは、指されたブロックを全部つないでから切っていたので、同じブロックを何度も指す細工した文書で、
  // 入力の何千倍もの大きさを確保しにいった。宣言の長さがブロックの合計を超える・範囲外のブロックを指す・
  // 足りない・全体で入力の 8 倍 (少なくとも 1 MB) を超えるものは、ブロック格納庫として読まない (null。
  // normalize は元のバイト列を返し、0.259 までと同じ読み方になる)
  const out: { id: number; data: Uint8Array }[] = [];
  const limit = Math.max(b.length * 8, 1 << 20);
  let total = 0;
  let o = dir;
  for (let s = 0; s < subCount; s++) {
    const len = be32(b, o + 8), n = be32(b, o + 12);
    if (len === null || n === null || o + 20 + n * 4 > b.length) return null;
    if (len > n * blockSize) return null;
    total += len;
    if (total > limit) return null;
    const buf = new Uint8Array(len);
    let w = 0;
    for (let k = 0; k < n && w < len; k++) {
      const id = be32(b, o + 20 + k * 4);
      if (id === null || id >= blockCount) return null;   // 【変更 0.382】読めない番号は範囲外と同じ
      const st = 20 + id * blockSize;
      const part = b.subarray(st, Math.min(st + blockSize, st + (len - w), b.length));
      buf.set(part, w);
      w += part.length;
    }
    if (w < len) return null;
    out.push({ id: be32(b, o) ?? s, data: buf });
    o += 20 + n * 4;
  }
  return out;
}
// 本文のピース [{ units, style }]。サブストリーム 0 が TextV.01 なら 1 ピース、QLSTV.01 ならピースの一覧
function pieces(b: Uint8Array): { units: Uint16Array; style: Uint8Array }[] | null {
  const subs = substreams(b);
  if (!subs || !subs.length) return null;
  const head = subs[0];
  const piece = (d: Uint8Array, n: number) => {
    const end = Math.min(n * 2, d.length & ~1);
    return { units: toUnits(d.subarray(0, end)), style: d.subarray(end) };
  };
  if (head.length >= 12 && ascii(head, 0, 8) === 'TextV.01') return [piece(head.subarray(12), be32(head, 8) ?? 0)];
  if (head.length >= 12 && ascii(head, 0, 8) === 'QLSTV.01') {
    const count = be32(head, 8), out: { units: Uint16Array; style: Uint8Array }[] = [];
    // 【追加 0.280】同じサブストリームを何度も指しても、本文の合計は入力の 8 倍 (少なくとも 1 MB) まで (Codex R1)
    const limit = Math.max(b.length * 8, 1 << 20);
    let total = 0;
    for (let k = 0; k < (count ?? 0); k++) {
      const n = be32(head, 12 + k * 8), si = be32(head, 16 + k * 8);
      if (n === null || si === null || !subs[si]) break;
      total += Math.min(n * 2, subs[si].length);
      if (total > limit) return null;
      out.push(piece(subs[si], n));
    }
    return out;
  }
  return null;
}
// 本文の字の並び (UTF-16 の単位) を、本文の断片の表の順につないで取り出す
function documentUnits(b: Uint8Array) {
  const ps = pieces(b);
  if (!ps) return null;
  let total = 0;
  for (const p of ps) total += p.units.length;
  const units = new Uint16Array(total);
  let o = 0;
  for (const p of ps) { units.set(p.units, o); o += p.units.length; }
  return { units, pieces: ps };
}
// Jtd.parse にそのまま渡せる一続きの DocumentText (ヘッダ 20 バイト + "TextV.01" + u32 字数 + 本文 + 書式列)。
// ブロック格納庫として読めないときは元のバイト列を返す (0.259 までと同じ読み方になる)
function normalize(b: Uint8Array): Uint8Array {
  const d = documentUnits(b);
  if (!d) return b;
  const n = d.units.length;
  const style = d.pieces.length === 1 ? d.pieces[0].style : new Uint8Array(0);
  const out = new Uint8Array(32 + n * 2);
  const blocks = Math.ceil((12 + n * 2 + style.length) / 256);
  out.set([0x53, 0x73, 0x6d, 0x67, 0x56, 0x2e, 0x30, 0x31, 0, 0, 0, 1, 0, 0, 1, 0], 0);
  out[16] = (blocks >>> 24) & 255; out[17] = (blocks >>> 16) & 255; out[18] = (blocks >>> 8) & 255; out[19] = blocks & 255;
  out.set([0x54, 0x65, 0x78, 0x74, 0x56, 0x2e, 0x30, 0x31], 20);
  out[28] = (n >>> 24) & 255; out[29] = (n >>> 16) & 255; out[30] = (n >>> 8) & 255; out[31] = n & 255;
  for (let i = 0; i < n; i++) { out[32 + 2 * i] = d.units[i] >> 8; out[33 + 2 * i] = d.units[i] & 255; }
  return style.length ? concat([out, style]) : out;
}
// ---- 2. 文字の書式。書式イベント列 (00 n = n 字そのまま、FE (id len 値)* FF 00 = 1 字分の変更) → [{ start, len, raw }]
const ATTR_ON = 0x80000000, ATTR_UNDERLINE = 0x10, ATTR_BASELINE = 0x1000;
// 書式の変化の並び (00 n = n 字そのまま、FE … FF 00 = 1 字分の変更) を読み、書式の同じ範囲 (始まり・長さ・書式) の並びにする
function styleSpans(b: Uint8Array, unitCount: number, offset: number) {
  const spans: { start: number; len: number; raw: JtdxRawStyle }[] = [];
  let state: JtdxRawStyle = new Map(), pos = 0;
  const push = (n: number) => {
    n = Math.min(n, unitCount - pos);   // 【変更 0.460】本文の字数を越えない (round62。8 文書で、本文の書式の後ろに残るバイトを繰り返しの命令と取り違え、次のピースに重なる長い範囲を作っていた。見た目は変わらない)
    if (n <= 0) return;
    const last = spans[spans.length - 1];
    if (last && last.raw === state && last.start + last.len === offset + pos) last.len += n;
    else spans.push({ start: offset + pos, len: n, raw: state });
    pos += n;
  };
  let i = 0;
  outer: while (i < b.length && pos < unitCount) {
    const c = b[i];
    if (c === 0x00) {
      const n = be32(b, i + 1);
      if (n === null) break;
      push(n);
      i += 5;
    } else if (c === 0xfe) {
      i++;
      const next = new Map(state);
      while (i + 1 < b.length && b[i] !== 0xff) {
        const id = b[i], len = b[i + 1];
        if (i + 2 + len > b.length) break outer;
        let v = 0;
        for (let k = 0; k < len; k++) v = ((v << 8) | b[i + 2 + k]) >>> 0;
        next.set(id, v);
        i += 2 + len;
      }
      if (b[i] !== 0xff || b[i + 1] !== 0x00) break;
      i += 2;
      state = next;
      push(1);
    } else break;
  }
  if (pos < unitCount) push(unitCount - pos);
  return spans;
}
// 字の位置からその字の書式を引く関数を返す (範囲の並びを二分探索する)
function styleMap(spans: { start: number; len: number; raw: JtdxRawStyle }[]) {
  return function at(unit: number): JtdxRawStyle | null {
    let lo = 0, hi = spans.length;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (spans[m].start + spans[m].len <= unit) lo = m + 1;
      else hi = m;
    }
    const s = spans[lo];
    return s && s.start <= unit ? s.raw : null;
  };
}
// 【追加 0.1021】00 BB GG RR → #rrggbb
const rgbOf = colorrefHex;   // 【変更 0.1951】common/color の colorrefHex (37 回目のレビュー RF2)
// 【追加 0.1021】セルの網掛け: id 20 の最上位ビットが立つとき、id 16 の色を id 12 の % (1〜100) で白と混ぜる (ezpzfile-jtd の cell_shade。
//   学校便りの土曜の行が 10%、週末の列が 50%、灰色の列が 100%)
function cellShade(m: JtdxRawStyle | null): string | null {
  if (!m || !(((m.get(20) ?? 0) >>> 0) & 0x80000000)) return null;
  const pct = m.get(12), c = m.get(16) ?? 0;   // 【変更 0.18091】部品に合わせる
  if (pct === undefined || pct <= 0 || pct > 100 || c < 0 || c > 0xffffff) return null;
  const mix = (v: number) => 255 - Math.floor(((255 - v) * pct + 50) / 100);
  return '#' + [c & 255, (c >>> 8) & 255, (c >>> 16) & 255].map(v => mix(v).toString(16).padStart(2, '0')).join('');
}
// 書式の旗の shift の所の 2 ビットが入か (1・2 は入、0・3 は切)。最上位の印 (ATTR_ON) が無ければ切
const flagOn = (flags: number, shift: number) => (flags & ATTR_ON) !== 0 && ((flags >>> shift) & 3) % 3 !== 0;
// 生の書式 → 見た目。id 20 の最上位ビットが立っていないと 2〜19 は無効。id 2 = 大きさ (1/100 mm)、13 = 下線、15 = 色 (BBGGRR)
function charStyle(raw: JtdxRawStyle | null): JtdxCharStyle {
  const s: JtdxCharStyle = {};
  if (!raw) return s;
  const flags = raw.get(20) || 0;
  const on = (flags & ATTR_ON) !== 0;
  const g = (k: number) => { const v = on ? raw.get(k) : undefined; return v === undefined ? null : v; };
  if (flagOn(flags, 26)) s.bold = true;
  if (flagOn(flags, 28)) s.italic = true;
  const size = g(2);
  if (size !== null && size > 0) s.sizePt = ptOf(size);
  const font = g(3);   // 【追加 0.261】書体の番号 (/Font の項目の番号)
  if (font !== null && font !== 0xffff) s.font = font;
  const ul = g(13);
  if (ul !== null && ul > 0 && ul !== 0xffff && flags & ATTR_UNDERLINE) s.underline = ul;
  const col = g(15);
  if (col !== null && col !== 0xffffffff) {   // 【変更 0.18091】部品に合わせる: 0 は黒
    s.color = colorrefHex(col);   // 【変更 0.1951】common/color の colorrefHex (37 回目のレビュー RF2)
  }
  const bl = g(19);
  if (bl !== null && flags & ATTR_BASELINE) {
    const v = bl & 0x8000 ? (bl & 0xffff) - 0x10000 : bl & 0xffff;
    if (v) s.baseline = v;
  }
  if (flags & ATTR_ON && ((flags >>> 24) & 3) >= 2) s.emphasis = 'over';   /* 【変更 0.12801】3 も字の上の点 (rust/kernels の jtdx.rs と同じ) */
  // 【追加 0.401】id 4 = 横の倍率 (%)、id 5 = 縦の倍率 (%)。0 は倍率の指定を外したもの (100 % と同じに扱う)。
  // 「全角の字を半分の幅で書く」は横 50・縦 100 (文書Gの「（平成１２年１２月現在）」は 04 01 32 05 01 64)。
  // 一太郎文書ファイル解析フォルダの analysis_result/z_drive/round45
  const sx = g(4), sy = g(5);
  if (sx !== null && sx > 0 && sx !== 100 && sx <= 400) s.scaleX = sx;
  if (sy !== null && sy > 0 && sy !== 100 && sy <= 400) s.scaleY = sy;
  const cst = g(1);   // 【追加 0.12491】文字スタイルの番号
  if (cst !== null && cst !== 0xffff) (s as JtdxCharStyle & { cst?: number }).cst = cst;
  // 【追加 0.12681】字間 (id 18) と上下の位置 (id 19)。単位は旗のビット 8〜9・12〜13 (rust/kernels の jtdx.rs と同じ)
  const x = s as JtdxCharStyle & { spacing?: number; spacingRel?: number; shiftPct?: number; shiftMm?: number };
  const s16 = (v: number) => v & 0x8000 ? (v & 0xffff) - 0x10000 : v & 0xffff;
  const cs = g(18);
  if (cs !== null && cs !== 0 && cs < 0xffff) { const v = s16(cs), u = (flags >>> 8) & 3; if (u === 2 && Math.abs(v) <= 2000) x.spacing = v; else if (u === 1 && Math.abs(v) <= 2048) x.spacingRel = v; }
  const sh = g(19);
  if (sh !== null && sh !== 0 && sh < 0xffff) { const v = Math.max(-200, Math.min(200, s16(sh))), u = (flags >>> 12) & 3; if (u === 1) x.shiftPct = v; else if (u === 2) x.shiftMm = v; }
  // 【追加 0.12751】取り消し線 (id 13 のビット 8〜11、旗の 0x40)
  const st = g(13);
  if (st !== null && st !== 0xffff && flags & 0x40 && (st >>> 8) & 15) (s as JtdxCharStyle & { strike?: number }).strike = (st >>> 8) & 15;
  const ulc = g(16);   // 【追加 0.12791】下線の色 (rust/kernels の jtdx.rs と同じ)
  if (ulc !== null && s.underline !== undefined && ulc !== 0xffffffff && ulc !== 0) (s as JtdxCharStyle & { ulColor?: string }).ulColor = colorrefHex(ulc);
  const shd = (flags & ATTR_ON) !== 0 ? cellShade(raw) : null;   // 【追加 0.18091】部品に合わせる: 字の網かけ
  if (shd) (s as JtdxCharStyle & { shade?: string }).shade = shd;
  return s;
}
const sameLook = (a: JtdxCharStyle, b: JtdxCharStyle) => a.bold === b.bold && a.italic === b.italic && a.sizePt === b.sizePt && a.underline === b.underline &&
  a.color === b.color && a.baseline === b.baseline && a.emphasis === b.emphasis && a.font === b.font &&   // 【変更 0.261】書体も
  a.scaleX === b.scaleX && a.scaleY === b.scaleY && (a as { cst?: number }).cst === (b as { cst?: number }).cst && ['spacing', 'spacingRel', 'shiftPct', 'shiftMm', 'strike', 'ulColor', 'shade'].every(k => (a as Record<string, unknown>)[k] === (b as Record<string, unknown>)[k]);   // 【変更 0.12681】字間・上下の位置も   // 【変更 0.401】倍率も (0.400 までは倍率の違う前後の字とつながり、倍率が消えた)
// ---- 3. 本文の分解。制御コード 001F 開始 / 000A 段落 / 000E 罫線の行の終わり / 000C 改ページ
//   レコード: 001C class len … len 0000 class 001F (長さとクラスが末尾にもう一度ある)
const REC = 0x1c, TEXT_START = 0x1f, INLINE_TEXT = 0x1d, INLINE_END = 0x1e;
const PARA_END = 0x0a, PAGE_BREAK = 0x0c, ROW_END = 0x0e;
const isControl = (u: number) => u < 0x20 || (u >= 0x7f && u <= 0x9f);
const isTextControl = (u: number) => u === 0x09;
function utf16(u: Uint16Array, a: number, b: number) {
  let s = '';
  for (let i = a; i < b; i += 4096) s += String.fromCharCode.apply(null, u.subarray(i, Math.min(b, i + 4096)) as unknown as number[]);
  return s;
}
// 本文の字の並びを、制御コード (レコード・段落・改ページ・行の終わり) と字の区切りの並びにする
function tokenize(u: Uint16Array): JtdxToken[] {
  const out: JtdxToken[] = [];
  let i = 0;
  while (i < u.length) {
    const w = u[i];
    if (w === REC && i + 2 < u.length) {
      const cls = u[i + 1], len = u[i + 2];
      if (cls === 0x0001 && len >= 3 && i + len <= u.length && u[i + len - 1] === INLINE_TEXT) {
        const ts = i + len;
        let k = ts;
        while (k < u.length && u[k] !== INLINE_END && u[k] !== REC) k++;
        const tok: JtdxToken = { kind: 'inline', start: i, textStart: ts, a: u[i + 4] || 0, b: u[i + 5] || 0, text: utf16(u, ts, k) };
        if (k < u.length && u[k] === INLINE_END) {
          const flen = u[k + 1] || 0;
          i = flen >= 2 && k + flen <= u.length && u[k + flen - 1] === TEXT_START ? k + flen : k + 1;
        } else i = k;
        tok.end = i;
        out.push(tok);
        continue;
      }
      if (len >= 7 && i + len <= u.length && u[i + len - 1] === TEXT_START && u[i + len - 2] === cls && u[i + len - 4] === len) {
        out.push({ kind: 'record', start: i, end: i + len, cls, payload: u.subarray(i + 3, i + len - 4) });
        i += len;
        continue;
      }
      // 【追加 0.7371】末尾の印だけが壊れたレコード (長さと、末尾の「長さ・種類」は合うが、最後の 1 単位が 001F でない)。
      //   作者の見本の 15 文書・30 か所で、種類 0x30 (セルの始まり) の最後の 1 単位が 001F でなく 001C だった。
      //   001F が抜けて、その 001C が次のレコードの頭を兼ねている (次のレコードと 1 単位重なる)。0.7131 までは 001C を
      //   制御として飛ばした後、中身の語 (0x30 の「0」、0x000C の改ページなど) を本文として読み、余分な字と改ページを出していた。
      //   最後が 001C のときは、その 001C を次のレコードの頭として残し、ここまでを普通のレコード (セルの始まり) として読む。
      //   ほかの値 (ibisOffice の観察では 0x0020 の文書もある) で終わるものは、中身を使わずに丸ごと飛ばす
      //   (ibisOffice からは考え方だけを借り、コードは写していない)
      if (cls !== 0x0001 && len >= 7 && i + len <= u.length && u[i + len - 2] === cls && u[i + len - 4] === len) {
        if (u[i + len - 1] === REC) {
          out.push({ kind: 'record', start: i, end: i + len - 1, cls, payload: u.subarray(i + 3, i + len - 4) });
          i += len - 1;
        } else i += len;
        continue;
      }
    }
    if (isControl(w) && !isTextControl(w)) {
      if (w !== TEXT_START) out.push({ kind: 'ctrl', start: i, code: w });
      i++;
      continue;
    }
    const s = i;
    while (i < u.length && (!isControl(u[i]) || isTextControl(u[i]))) i++;
    out.push({ kind: 'text', start: s, text: utf16(u, s, i) });
  }
  return out;
}
// 行ヘッダ (class 0x0010) の TLV。0x24 揃え (0 左 / 1 中央 / 2 右)、0x26 字下げ、0x20 改行幅、0x8F 罫線
function paraTlv(p: Uint16Array) {
  const out: { tag: number; at: number; values: number[] }[] = [];
  let j = 1;
  while (j + 1 < p.length) {
    const tag = p[j];
    if (tag === 0xffff) break;
    const n = p[j + 1];
    out.push({ tag, at: j + 2, values: Array.from(p.subarray(j + 2, Math.min(j + 2 + n, p.length))) });   // 【変更 0.261】at: 値の位置 (行ヘッダの中身の中)
    j += 2 + n;
  }
  return out;
}
// インラインの種類: 001C 0001 0007 0000 a b 001D
const inlineKind = (a: number, b: number) => b === 0x82 ? 'ruby' : (a === 1 && b === 0) ? 'hidden' : 'visible';
const s16 = (v: number) => (v & 0x8000 ? v - 0x10000 : v);
function indentFromTlv(v: number[]): JtdxIndent | null {
  if (v.length < 5) return null;
  const i = { mm: v[0] === 1, left: s16(v[1]), right: s16(v[2]), firstLeft: s16(v[3]), firstRight: s16(v[4]) };
  return i;   // 【変更 0.12431】全部 0 でも返す (jtdx.rs と同じ)
}
// 罫線 TLV 0x8F: [幅, 0, x0] のあと 4 語 (style, a, b, dist)、最後だけ 2 語 (style, dist) のことがある
function parseRules(v: number[]) {
  const x0 = v[2] || 0, rules: JtdxRule[] = [];
  let i = 3;
  while (i + 1 < v.length) {
    if (i + 3 < v.length) { rules.push({ style: v[i], a: v[i + 1], b: v[i + 2], dist: v[i + 3] }); i += 4; }
    else { rules.push({ style: v[i], a: 0, b: 0, dist: v[i + 1] }); i += 2; }
  }
  return { x0, rules };
}
// 罫線を引く行か (種類 0x10 以上で、下 2 ビットが 0 でない罫線がある)
const ruled = (row: JtdxRow) => row.rules.some((r) => r.style >= 0x10 && r.style & 3);
// 【追加 0.261】改行幅 (行ヘッダの TLV 0x20): (種類, 値, …)。行から次の行までの距離。
//   1: 0、2: 1/2、3: 1/3、4: 1/4、5: 2/3、6: 3/4、7: ルビ (標準のまま)、8: 値 × 1/100 mm、9: 標準 × 値 / 1000
// 【変更 0.481】値は 2 組あり、表示に効くのは後ろの組。後ろが 0/0 なら文書の標準の行送り (前の組にも、直前の行の値にも戻らない)。
// 一太郎ビューア 2022 で、前の組・後ろの組だけを変えた写しを見比べて確かめた (一太郎文書ファイル解析フォルダの
// analysis_result/computer_use_probe/自然な非対称行送りの対照実験.md。[6,0,5,0]・[8,500,8,800]・[8,650,0,0] の 3 原本)。
// 【変更 0.496】後ろの組の種類が 0 または 255 のときも、標準の行送りにする。255/0 は 0/0 と見分けられず、前の組にも戻らない
// (sample/文書K.jtd の [9,900,255,0]。前の組を 900→1800 にしても、後ろを 0/0 にしても同じ配置で、1/0 や 8/1200 とは違った。
// analysis_result/computer_use_probe/行送り255と罫線行の対照実験.md)。種類 0 も標準に戻る候補 (直前の値を引き継がない)。
// 種類 7 (ルビ用かもしれないが、自然な例が無く、意味が分からない) は今までどおり標準 (feedMm の default)。
// 後ろの組の種類がそれ以外 (10〜254) のときと、値が 2 つしかないときは今までどおり前の組。
// どの場合も、4 つの値は raw に残す (表示に使う組を決めたあとも、解析で追えるように)
// 【変更 0.524】値が 4 つあるときは、前の組を「段落の中で折り返した行から次の行への送り」(wrap)、後ろの組を「段落の最後の行から次の段落への送り」とする。
// 自然に折り返す sample/文書R.jtd の前半・後半を 4/12・12/4・12/12 mm に変えた写しを一太郎ビューア 2022 で
// 見比べた。前だけ +8mm で 2 行目と次の段落が下がり、後ろだけ +8mm で 2 行目は動かず次の段落だけが下がり、両方で加算された
// (analysis_result/computer_use_probe/自然折返しの行送り対照_20261031.md)。1 行の段落では後ろの組だけが効くので、0.481 の観察と矛盾しない。
// 前の組が種類 1〜9 以外 (0・255 ほか) なら wrap は null (標準)。後ろの組が 10〜254 のときと、値が 2 つしかないときは、前の組を両方に使う (wrap は付けない)
const feedFromTlv = (v: number[]): JtdxFeed | null => {
  const pair = (k: number, x: number) => k >= 1 && k <= 9 ? { kind: k, value: x || 0 } : null;
  if (v.length >= 4) {
    const raw = v.slice(0, 4), first = pair(v[0], v[1]);
    if (!v[2] || v[2] === 255) return first ? { kind: 0, value: 0, raw, wrap: first } : null;
    if (v[2] >= 1 && v[2] <= 9) return { kind: v[2], value: v[3] || 0, raw, wrap: first };
  }
  return v[0] >= 1 && v[0] <= 9 ? { kind: v[0], value: v[1] || 0, raw: v.slice(0, 4) } : null;
};
// 【追加 0.261】罫線の線種 (仕様 §4.3)。罫線の項目の 1 語目 (style) と 3 語目 (b) の文字の書式に入っている:
//   id 1 縦罫の上半分、2 下半分、3 行の中央の横罫、8 行の下の横罫。2〜16 のほかは種類 1 (細線)。
//   v0 は TLV の値の先頭の本文の位置 (ezpzfile-jtd の doc.rs の rule_kinds)
function ruleKinds(at: (unit: number) => JtdxRawStyle | null, v0: number, n: number): JtdxRuleKind[] {
  const get = (u: number, id: number) => { const m = at(u), k = (m && m.get(id)) as number; return k >= 2 && k <= 16 ? k : 0; };
  // 【追加 0.1021】罫線の色: 線種 1・2・3・8 と同じ語の id 15・16・17・20 (00 BB GG RR。無ければ自動)。ezpzfile-jtd 0.5.12
  const col = (u: number, id: number) => { const m = at(u), v = m && m.get(id); return typeof v === 'number' && v >= 0 && v <= 0xffffff ? rgbOf(v) : null; };
  const out: JtdxRuleKind[] = [];
  for (let i = 3; i + 1 < n;) {
    const full = i + 3 < n, u = v0 + i;
    out.push({
      up: get(u, 1), down: get(u, 2), mid: get(u, 3), below: get(u, 8),
      nextMid: full ? get(u + 2, 3) : 0, nextBelow: full ? get(u + 2, 8) : 0, bUp: full ? get(u + 2, 1) : 0, bDown: full ? get(u + 2, 2) : 0,
      cUp: col(u, 15), cDown: col(u, 16), cMid: col(u, 17), cBelow: col(u, 20),
      cNextMid: full ? col(u + 2, 17) : null, cNextBelow: full ? col(u + 2, 20) : null, cBUp: full ? col(u + 2, 15) : null, cBDown: full ? col(u + 2, 16) : null
    });
    i += full ? 4 : 2;
  }
  return out;
}
// 【追加 0.261】罫線の行が引く線 (格子の単位。罫線の中心)。ezpzfile-jtd の doc.rs の Row::lines を移した。
//   項目の中心は x0 + 1 から始まり、次の項目は a + dist + 2 先。style の 0x10/0x20 は縦罫 (0x01 上半分、0x02 下半分)、
//   0x04 行の中央の横罫、0x08 行の下の横罫。a はこの項目から右へ a + 1 だけ引く横罫、b は次の項目までの横罫
//   (b に 0x10/0x20 があるときは、この項目の横罫の右端 (中心 + a + 1) の縦罫)。
//   返り値: { verticals: [[x, 上半分, 下半分, 上の線種, 下の線種]], below: [[x1, x2, 線種]], middle: [[x1, x2, 線種]] } か null
function rowLines(x0: number, rules: JtdxRule[], kinds: JtdxRuleKind[] | null): JtdxRowLines | null {
  const out: JtdxRowLines = { verticals: [], below: [], middle: [] };
  const none: JtdxRuleKind = { up: 0, down: 0, mid: 0, below: 0, nextMid: 0, nextBelow: 0, bUp: 0, bDown: 0 };
  let c = x0 + 1;
  rules.forEach((r, i) => {
    const k = (kinds && kinds[i]) || none;
    const next = c + r.a + r.dist + 2;
    const v = r.style >= 0x10 ? r.style & 3 : 0;
    if (v) out.verticals.push([c, !!(v & 1), !!(v & 2), k.up, k.down, k.cUp ?? null, k.cDown ?? null]);
    if (r.b >= 0x10 && r.b & 3) out.verticals.push([c + r.a + 1, !!(r.b & 1), !!(r.b & 2), k.bUp, k.bDown, k.cBUp ?? null, k.cBDown ?? null]);
    const own = r.style & 12, toNext = r.b & 12;
    const push = (bits: number, x1: number, x2: number, km: number, kb: number, cm: string | null | undefined, cb: string | null | undefined) => {
      if (x2 <= x1) return;
      if (bits & 8) out.below.push([x1, x2, kb, cb ?? null]);
      if (bits & 4) out.middle.push([x1, x2, km, cm ?? null]);
    };
    if (own && r.a > 0) push(own, c, c + r.a + 1, k.mid, k.below, k.cMid, k.cBelow);
    if (toNext) push(toNext, r.a > 0 ? c + r.a + 1 : c, next, k.nextMid, k.nextBelow, k.cNextMid, k.cNextBelow);
    else if (own && r.a === 0) push(own, c, next, k.mid, k.below, k.cMid, k.cBelow);
    c = next;
  });
  return out.verticals.length || out.below.length || out.middle.length ? out : null;
}
// 【追加 0.1026】セルの縦の結合 (jtdlib (Apache-2.0) の RFC 0010 の「論理セルの再構成」)。表の 1 行 (0x0010・0x0030) は画面の 1 行で、
//   何行にもわたるセルは行ごとの断片に分かれている。前の行に同じ左右の断片があり、その下に横罫が無ければ同じセルの続き。
//   0x0010 の無い行は前の行の罫線のまま (RFC 0010 の 4)。罫線の一つも無い表は結合しない (枠の無い表は行ごとに別と見る)。
//   幅が 2 (字の 1/2) 以下の断片は右罫線の位置を占めるだけ (RFC 0010) なので結合しない。下の横罫は断片の左端のすぐ内側を覆うものを見る
function mergeCells(t: JtdxTable): void {
  let lines: JtdxRowLines | null = null, prev: JtdxRow | null = null;
  const head = new Map<JtdxCell, JtdxCell>();
  for (const r of t.rows) {
    const above = lines;
    if (prev && above) {
      for (const c of r.cells) {
        if (c.right - c.left <= 2) continue;
        const q = prev.cells.find(x => x.left === c.left && x.right === c.right);
        if (!q) continue;
        const x = q.left + 1;
        if (above.below.some(s => s[0] <= x && x < s[1])) continue;
        const h = head.get(q) || q;
        c.up = true;
        h.rows = (h.rows || 1) + 1;
        head.set(c, h);
      }
    }
    lines = r.lines || lines;
    prev = r;
  }
}
// 【追加 0.351】/LineMark → 一太郎が折り返した各行の始まり (本文のコード単位の番号の昇順)。確かめられないときは null。
//   一太郎文書ファイル解析フォルダの analysis_result/z_drive/round33〜35 の解析知見.md (round35 の line-prefix.js の readBoundedLinePrefix)。
//   先頭の BE16 が形式 (ヘッダーの長さ 10・14・18 バイトを知っている形式だけ)。ヘッダーの後は 4 バイトずつ (BE16 符号付きの差分、BE16 属性)。
//   位置は 16 から始まり (正規化した DocumentText のバイト位置 ÷ 2。本文の 1 字目が 16)、正の差分を足すと各行の終わりになる。
//   本文の字数 N に対して、ちょうど N + 17 に届いたものだけを使う (1,454 文書のうち約 9 割)。途中で本文を越える・届かない・
//   0 以下の差分が出たものは使わない。ヘッダーの最後の 3 つの BE32 (A・B・C) の A − C が 3 の文書は、後半の本文の位置が
//   数十字ずれる例がある (round35) ので使わない
//   【変更 0.393】A − C は見ない。A − C が 3 でも、合計が N + 17 にちょうど届く文書は使う (round36 で「後半が −1 ずれる」とされた
//   文書Pは、round37 で表の行の終わり (000E) の数え漏れだったと取り消された)。
//   また、A より前で 0 以下の差分が出て止まったときは、そこまでの行 (A より前の行) だけを使う。A より前の行の位置のずれは、
//   round36・37 の 20 文書でどれも 0 だった。使った行より後ろの本文は、今までどおり Qolédé が折り返す (段落の free)。
//   返り値の end は、行の始まりを使える本文の範囲の終わり (本文のコード単位の番号)。
//   一太郎文書ファイル解析フォルダの analysis_result/z_drive/claude_repro/解析知見.md の 3
const LINEMARK_HEADERS: Record<number, number> = { 0x0802: 10, 0x0900: 14, 0x0901: 14, 0x0902: 14, 0x0903: 14, 0x0905: 18, 0x0906: 18, 0x0908: 18, 0x0909: 18, 0x090b: 18, 0x090d: 18, 0x090e: 18, 0x0912: 18, 0x0913: 18 };
// 行の始まりの位置の表 (行の印の見出しの後の 4 バイトの並び) を読む。形が合わなければ null
function lineStarts(b: Uint8Array | null | undefined, bodyUnits: number): { starts: number[]; end: number } | null {
  if (!b || b.length < 2) return null;
  const tag = be16(b, 0);
  if (tag === null) return null;
  const head = LINEMARK_HEADERS[tag];
  if (head === undefined || b.length < head || (b.length - head) % 4) return null;
  const a = head >= 14 ? be32(b, head - 12) : null;   // A (10 バイトの形式には無い)
  const done = head === 18 ? (be32(b, 14) ?? 0) + 2 : null;   // 【変更 0.12201】組み終えた最後の行の次まで (rust/kernels/src/jtdx.rs と同じ)
  const part = (at: number) => {
    starts.push(at - 16);
    if (done !== null && done >= 2 && done < starts.length) starts.length = done;
    else if (a === null || starts.length - 1 > a) return null;
    return starts.length < 2 ? null : { starts, end: starts[starts.length - 1] };
  };
  const limit = bodyUnits + 17, starts: number[] = [];
  let unit = 16;
  for (let at = head; at + 4 <= b.length && unit < limit; at += 4) {
    let d = be16(b, at) ?? 0;
    if (d & 0x8000) d -= 0x10000;
    if (unit + d > limit || d <= 0) return part(unit);
    starts.push(unit - 16);
    unit += d;
  }
  return unit === limit && starts.length ? { starts, end: unit - 16 } : null;
}
// ブロック: { type: 'paragraph', align, indent, pageBreakBefore, runs: [{ text, style, ruby, inline, anchor? }] }
//           { type: 'table', width, rows: [{ x0, rules, ruled, cells: [{ left, right, paragraphs }] }] }
// run の anchor は本文の U+0002 (図・枠の目印) の通し番号
function buildBlocks(units: Uint16Array, at: (unit: number) => JtdxRawStyle | null, lm?: { starts: number[]; end: number } | null): JtdxBlocks {
  const tokens = tokenize(units);
  // 【追加 0.351】LineMark の行の始まり。段落の途中に来たら、次の文字の前に改行の印 (lineBreak) を入れる
  // 【変更 0.393】lm.end より後ろの字がある段落は free (Qolédé が折り返す)。lastUnit: 今の段落の最後の字の位置
  const breaks = lm ? lm.starts : null;
  let bi = 0, breakPending = false, lastUnit = -1;
  const passBreaks = (u: number) => { if (!breaks) return; while (bi < breaks.length && breaks[bi] <= u) { breakPending = true; bi++; } };
  const blocks: JtdxBlocks = [];
  const newPara = (): JtdxPara => ({ type: 'paragraph', align: 'left', indent: null, feed: null, pageBreakBefore: false, runs: [] });   // 【変更 0.261】feed: 改行幅
  let para = newPara();
  let align = 'left', indent: JtdxIndent | null = null, feed: JtdxFeed | null = null, paraAlign: string | null = null, paraFmt: [JtdxIndent | null, JtdxFeed | null] | null = null;
  let table: JtdxTable | null = null, row: JtdxRow | null = null, pageBreak = 0, anchors = 0;   // 【変更 0.393】pageBreak: 続けて来た改ページの数
  // 【追加 0.262】タブの間隔 (mm)。行ヘッダの TLV 0x2A = [単位 (1 = 1/100 mm), 個数, (種類, 位置) × 個数]。
  // 位置は本文の左端から。文書F で一太郎の PDF と突き合わせ、0x2A の無い行も最初のタブ位置の倍数にそろっていたので、
  // 文書の中で最初に見つかった一覧の 1 つ目の位置を間隔として使う (一太郎文書ファイル解析フォルダの 解析_タブ位置.md)
  let tabMm: number | null = null;
  let grid: [number, number] = [0, 0], paraGrid: [number, number] | null = null;   // 【追加 0.12501】行の字の大きさと 1 行の字数
  let sp: [number, number] = [0, 0], paraSp: [number, number] | null = null;   // 【追加 0.12201】段落の前と後のあき
  let pst: number | undefined, paraPst: [number | undefined] | null = null;   // 【追加 0.12111】段落スタイルの番号
  const styleAt = (i: number) => charStyle(at(i));
  // 字の並びを、書式ごとの区切りを付けて今の段落に足す (改行・改ページの予約も出す)
  function pushText(start: number, s: string) {
    let k = 0;
    for (const ch of s) {
      passBreaks(start + k);
      lastUnit = start + k;
      if (breakPending) { breakPending = false; if (para.runs.length) para.runs.push({ text: '', style: {}, ruby: null, inline: false, lineBreak: true }); }
      const st = styleAt(start + k);
      const last = para.runs[para.runs.length - 1];
      if (last && !last.inline && !last.ruby && !last.lineBreak && sameLook(last.style, st)) last.text += ch;   // 【変更 0.351】改行の印にはつながない
      else para.runs.push({ text: ch, style: st, ruby: null, inline: false });
      k += ch.length;
    }
  }
  const resetLineState = () => { align = 'left'; indent = null; feed = null; pst = undefined; sp = [0, 0]; grid = [0, 0]; };
  // 【追加 0.280】表を作るときに、その前の明示改ページを表に持たせる (コードレビュー_0279 の Codex R3)。
  // 0.279 までは改ページを表の外の段落に付けるときにしか使わなかったので、表の直前の改ページが表の後の段落へ移っていた
  const newTable = () => {
    const t: JtdxTable = { type: 'table', width: 0, rows: [], pageBreakBefore: pageBreak > 0 };
    if (pageBreak > 1) t.pageBreaks = pageBreak;
    pageBreak = 0;
    return t;
  };
  // 読み終えた表を文書に足す。1 列だけの表は段落に戻し、空の表は改ページだけ
  function pushTable(t: JtdxTable) {
    if (!t.rows.length) { if (t.pageBreakBefore) pageBreak += t.pageBreaks || 1; return; }   // 【追加 0.280】空の表なら改ページを次へ
    // 1 列だけの「表」は罫線の枠の中の普通の行。段落に戻す
    // 【追加 0.18121】部品に合わせる: 字の無い、縦罫だけの 1 欄の行がある枠は表のまま
    const framed = t.rows.length > 1 && t.rows.some((r) => !!r.lines?.verticals.length && r.cells.length === 1 && r.cells[0]!.left > 0
      && r.cells[0]!.paragraphs.every((p) => p.runs.every((x) => !x.text && x.anchor === undefined)));
    if (!framed && t.rows.every((r) => r.cells.length <= 1)) {
      const from = blocks.length;
      for (const r of t.rows)
        for (const c of r.cells) {
          // 【変更 0.261】行の改行幅と罫線 (rule) を段落に移す。罫線は行の最初の段落に引く
          if (!c.paragraphs.length) blocks.push(Object.assign(newPara(), { boxed: r.ruled, feed: r.feed, rule: r }));
          c.paragraphs.forEach((p, k) => blocks.push(Object.assign(p, { boxed: r.ruled, feed: p.feed || r.feed, rule: k ? null : r })));
        }
      // 【追加 0.280】表の改ページは、戻した最初の段落に付ける
      if (t.pageBreakBefore) { if (blocks.length > from) Object.assign(blocks[from], { pageBreakBefore: true }, t.pageBreaks ? { pageBreaks: t.pageBreaks } : {}); else pageBreak += t.pageBreaks || 1; }
      return;
    }
    mergeCells(t);
    blocks.push(t);
  }
  // 読み途中の行と表を閉じて文書に足す
  function closeTable() {
    if (row) {
      if (row.cells.length) (table = table || newTable()).rows.push(row);
      row = null;
    }
    if (table) pushTable(table);
    table = null;
  }
  // 読み途中の段落を閉じて文書に足す (揃え・字下げ・行の印の外の段落の印を付ける)。force でなければ空の段落は足さない
  function brLast(p: JtdxPara) { const s = p.sp, v = p.brPt, g = (p as JtdxPara & { grid?: [number, number] }).grid; if (s) { delete p.sp; p.sp = s; } if (g) { delete (p as JtdxPara & { grid?: [number, number] }).grid; (p as JtdxPara & { grid?: [number, number] }).grid = g; } if (v !== undefined) { delete p.brPt; p.brPt = v; } }   // 鍵の順を Rust とそろえる
  function flushPara(force: boolean) {
    breakPending = false;   // 【追加 0.351】段落の始まりは行の始まり
    if (!force && !para.runs.length) return;
    const p = para;
    para = newPara();
    if (lm && lastUnit >= lm.end) p.free = true;   // 【追加 0.393】
    p.align = paraAlign !== null ? paraAlign : align;
    paraAlign = null;
    [p.indent, p.feed] = paraFmt || [indent, feed];   // 【変更 0.261】改行幅も
    paraFmt = null;
    const pn = paraPst ? paraPst[0] : pst;
    paraPst = null;
    if (pn !== undefined) p.pst = pn;
    const psp = paraSp || sp;
    paraSp = null;
    if (!row && (psp[0] || psp[1])) p.sp = psp;
    const pg = paraGrid || grid;
    paraGrid = null;
    if (pg[0] || pg[1]) (p as JtdxPara & { grid?: [number, number] }).grid = [pg[0] ? ptOf(pg[0]) : 0, pg[1]];
    if (row) {
      p.indent = p.feed = null;   // 行ヘッダはその行 (表の行) のもの
      const cell = row.cells[row.cells.length - 1];
      if (cell) { if (!force) p.wrap = true; brLast(p); cell.paragraphs.push(p); return; }   // 【追加 0.12141】wrap
    }
    if (table) closeTable();
    brLast(p);
    p.pageBreakBefore = pageBreak > 0;
    if (pageBreak > 1) p.pageBreaks = pageBreak;
    pageBreak = 0;
    blocks.push(p);
  }
  // 表の行を閉じる (今の段落を閉じてから、行を表に足す)
  function closeRow() {
    flushPara(false);
    if (row) {
      if (row.cells.length) (table = table || newTable()).rows.push(row);
      row = null;
    }
  }
  // 【変更 0.12201】0.477 の「改ページのすぐ後ろの改行は捨てる」をやめ、行の字の大きさ (brPt) と、段組の印だけの段落を捨てる動きを足した (rust/kernels/src/jtdx.rs と同じ)
  let sect = false;
  let fit: number | null = null;   // 【追加 0.1021】次の書式の区切りの均等割付の幅
  let prevCtx = false;   // 【追加 0.1025】直前の字句がクラス 0000 のレコード (脚注の番号の前の目印)
  let tcyPending = false;   // 【追加 0.3141】縦中横のレコードを見た (次の選び 0101 のインラインが縦中横の字)
  for (const t of tokens) {
    const afterCtx = prevCtx;
    prevCtx = t.kind === 'record' && t.cls === 0x0000;
    if (t.kind !== 'text') passBreaks(t.start);   // 【追加 0.351】
    if (t.kind === 'record' && t.cls === 0x0010) {
      let a = 'left', ind: JtdxIndent | null = null, fd: JtdxFeed | null = null, rowSpec: number | null = null, rr: ReturnType<typeof parseRules> | null = null, kinds: JtdxRuleKind[] | null = null;
      let ps0: number | undefined;
      const sp0: [number, number] = [0, 0], grid0: [number, number] = [0, 0];
      for (const { tag, at: va, values } of paraTlv(t.payload || new Uint16Array(0))) {
        if (tag === 0x00) { if (values.length === 1 && values[0] > 0) ps0 = values[0]; }
        else if (tag === 1 && values.length === 1 && values[0] >= 100 && values[0] <= 3600) grid0[0] = values[0];
        else if (tag === 2 && values.length === 3 && values[0] === 0 && values[1] >= 10 && values[1] <= 1000) grid0[1] = values[1];
        else if (tag === 0x50) { if (ps0 === undefined && values.length === 2 && values[1] >= 0xff00) ps0 = values[1]; }   // 【追加 0.12431】段階つきの段落のスタイル (jtdx.rs と同じ)
        else if ((tag === 0x22 || tag === 0x23) && values[0] === 0x8000 && values.length > 1 && values[1] < 10000) sp0[tag - 0x22] = values[1];
        else if (tag === 0x20) fd = feedFromTlv(values);   // 【追加 0.261】改行幅
        else if (tag === 0x26) ind = indentFromTlv(values);
        else if (tag === 0x24) a = ['left', 'center', 'right', 'distribute'][values[0] || 0] || 'other';   // 【変更 0.1021】3 は均等割付
        else if (tag === 0x8f) { rowSpec = values[0]; rr = parseRules(values); kinds = ruleKinds(at, t.start + 3 + va, values.length); }   // 【変更 0.261】線種も
        else if (tag === 0x2a && tabMm === null && values[0] === 1 && values[1] > 0 && values[3] > 0) tabMm = values[3] / 100;   // 【追加 0.262】タブ位置
      }
      if (rowSpec === null && !row && para.runs.length) {
        // 行の途中の行ヘッダ: 段落は続き、新しい状態は次の行から
        if (paraAlign === null) paraAlign = align;
        if (paraFmt === null) paraFmt = [indent, feed];
        align = a;
        indent = ind;
        feed = fd;
        if (paraPst === null) paraPst = [pst];
        pst = ps0;
        if (paraSp === null) paraSp = sp;
        sp = sp0;
        if (paraGrid === null) paraGrid = grid;
        grid = grid0;
        continue;
      }
      flushPara(false);
      if (rowSpec !== null && rr) {
        closeRow();
        table = table || newTable();
        table.width = Math.max(table.width, rowSpec);
        row = { cells: [], x0: rr.x0, rules: rr.rules, width: rowSpec, feed: fd, ruled: false, lines: null };   // 【変更 0.261】width・feed・lines
        row.ruled = ruled(row);
        row.lines = rowLines(rr.x0, rr.rules, kinds);
        if (ps0 !== undefined) row.pst = ps0;
      } else if (!row && table) closeTable();
      align = a;
      indent = ind;
      feed = fd;
      pst = ps0;
      sp = sp0;
      grid = grid0;
    } else if (t.kind === 'record' && t.cls === 0x0030) {
      flushPara(false);
      row = row || { cells: [], x0: 0, rules: [], ruled: false, feed: null, lines: null };
      // 【変更 0.1021】セルの網掛け (レコードの文字の書式の id 20 の最上位ビットが立つとき、id 16 の色を id 12 の % で白と混ぜる) と
      // 文字揃え (4 語目: 0 左、1 中央、2 右、3 均等割付、ほかは段落のまま)。ezpzfile-jtd 0.5.12 の doc.rs の cell_shade・Cell::align
      const ca = t.payload ? t.payload[3] : undefined;
      row.cells.push({ left: (t.payload?.[1]) || 0, right: (t.payload?.[2]) || 0, paragraphs: [], shade: cellShade(at(t.start)),
        align: ca !== undefined && ca <= 3 ? ['left', 'center', 'right', 'distribute'][ca] : null });
    } else if (t.kind === 'record' && t.cls === 0x0000) {
      // 【追加 0.1021】次の書式の区切りの均等割付の幅 (0000 のレコード 0, 7, 幅, …。幅は 1/120 インチ)
      const q = t.payload;
      fit = q && q.length >= 4 && q[1] === 7 && q[2] > 0 ? q[2] : null;
      // 【追加 0.3141】縦中横 (0000 のレコード 0, 47, 5, 0210, …、全 12 語)。続くインラインのうち 1, 0101 のもの (数字 1〜2 字) が縦中横の字。
      // 見本の 78 文書 (1,113 か所) にあり、背表紙.jtd の一太郎の PDF で数字が縦の行の中に横に並ぶのを確かめた
      if (q && q.length === 5 && q[1] === 0x47) tcyPending = true;
      // 【追加 0.3142】目次のリーダー (0000 のレコード 0, 15, …、全 18 語。6 番目の語が種類)。後ろの本文はページ番号。
      // 種類 100 は「…」(企業局人材育成プログラムの PDF)、101 は「‥」(H23検査結果の PDF)、1 は実線 (rjtd 0.0.2 の研究 0003)。
      // 【変更 0.3144】ほかの種類 (0・102・4、見本の 34 文書) も、ページ番号は行の右端へ寄せる (rjtd 0.0.2 と同じく、このレコードのある行は
      // 番号を本文の右端に置く)。線の形は一太郎の PDF が無く確かめられないので引かない (0 は「なし」の見込み。見本の A5TY_B04 は章の行が 0、
      // 節の行が 101)。0.3143 までは印を付けず、番号が見出しのすぐ後ろに来ていた
      if (q && q.length === 11 && q[1] === 0x15) para.runs.push({ text: '', style: {}, ruby: null, inline: true, leader: q[5] });
    } else if (t.kind === 'record' && t.cls === 0x0020) {
      closeRow();
      closeTable();
      sect = !para.runs.length;
      // 【追加 0.1201】本文の先頭 (最初の 8 つのブロック) の 0020 レコードの 3 語目 = 段数 − 1。段数が 1002 に無い文書 (縦書きの学校だよりなど)
      // は、ここにだけ段数がある (ezpzfile-jtd 0.5.7 の doc.rs の marker_cols・cols_mark)。ezpz は最初の段落が受け取った印を使うが、
      // 先頭に 2 つあるとき (0 字目に 3、13 字目に 2 など) は後ろの印が一太郎の PDF の段数に合う (N_A4TT3_23_28_10 は 3 段、N_B5YT2_24_43_9 は
      // 2 段)。名前に段数を書いた見本 (N_A4TT3 など) 216 文書でも後ろの印の方がよく合った。2 語目が 0 でない印 (免状の文書の 16 など) は段数ではない
      const q = t.payload;
      if (blocks.length < 8 && q && q.length > 2 && q[1] === 0) blocks.colsMark = Math.min(q[2], 9) + 1;
    } else if (t.kind === 'text') {
      tcyPending = false;
      pushText(t.start, t.text || '');
    } else if (t.kind === 'inline') {
      const kind = inlineKind(t.a ?? 0, t.b ?? 0);
      if (kind === 'visible') {
        // 【追加 0.11042】0.11041 までの凍結に、rust/kernels/src/jtdx.rs の同じ直しを足した (行の頭にある物の前で行を区切る。段落の頭なら区切らない)。
        // このファイルは「Rust と同じ結果か」を比べるための写しなので、意図した動きの変更は両方に入れる
        if (breakPending) { breakPending = false; if (para.runs.length) para.runs.push({ text: '', style: {}, ruby: null, inline: false, lineBreak: true }); }
        (t.text || '').split('\x02').forEach((part, j) => {
          if (j > 0) para.runs.push({ text: '', style: {}, ruby: null, inline: true, anchor: anchors++ });
          const text = part.replace(/[\x00-\x08\x0a-\x1f]/g, '');
          // 【変更 0.1025】クラス 0000 のレコードのすぐ後の、選び 0001 のインライン (自動の文字) は脚注の番号 (jtdlib の RFC 0010)
          const note = afterCtx && j === 0 && t.a === 0 && t.b === 1;
          const tcy = tcyPending && t.a === 1 && t.b === 0x101 && j === 0;
          if (tcy) tcyPending = false;
          if (text) { para.runs.push(Object.assign({ text, style: styleAt(t.textStart ?? t.start), ruby: null, inline: true }, fit !== null ? { fit } : {}, note ? { note: true } : {}, tcy ? { tcy: true } : {})); fit = null; }
        });
      } else if (kind === 'ruby') {
        const last = para.runs[para.runs.length - 1];
        if (last && last.anchor === undefined && !last.lineBreak) last.ruby = t.text || null;   // 【変更 0.351】改行の印にはルビを付けない
      }
    } else if (t.kind === 'ctrl') {
      if (t.code === PARA_END) {
        const pt = styleAt(t.start).sizePt;
        if (para.runs.length) para.brPt = pt || 0;
        else if (pt !== undefined) para.brPt = pt;
        const mark = sect && !row && !para.runs.length;
        sect = false;
        const hasCell = !mark && (row ? row.cells.length > 0 : true);
        const nextHasHeader = paraAlign !== null || paraFmt !== null;
        flushPara(hasCell);
        if (!hasCell) delete para.brPt;
        if (mark) { paraAlign = null; paraFmt = null; paraPst = null; paraSp = null; paraGrid = null; }
        if (!row && !nextHasHeader) resetLineState();   // 行ヘッダはその段落だけに効く
      } else if (t.code === ROW_END) {
        const pt = styleAt(t.start).sizePt;
        if (row && pt !== undefined) row.brPt = pt;
        closeRow();
        resetLineState();
      } else if (t.code === PAGE_BREAK) {
        if (row && row.cells.length > 0) { closeRow(); resetLineState(); } else flushPara(false);   // 【変更 0.12421】セルの中の改ページは行と表を閉じる (jtdx.rs と同じ)
        if (!row) { closeTable(); pageBreak++; }
      } else if (t.code === 0x0000) {
        closeRow();
        closeTable();
      }
    }
  }
  flushPara(false);
  closeRow();
  closeTable();
  const isEmpty = (p: JtdxPara) => p.runs.every((r) => !r.text && r.anchor === undefined);
  while (blocks.length > 1) { const lb = blocks[blocks.length - 1]; if (lb.type !== 'paragraph' || !isEmpty(lb)) break; blocks.pop(); }
  if (!blocks.length) blocks.push(newPara());
  blocks.tabMm = tabMm;   // 【追加 0.262】
  if (breaks) blocks.lineMark = true;   // 【追加 0.351】
  return blocks;
}
// /DocumentText → ブロック列。ブロック格納庫として読めなければ null
// 【変更 0.351】lineMark: /LineMark (あれば、確かめられた行の始まりで改行する)
function parseBlocks(dt: Uint8Array, lineMark?: Uint8Array | null): JtdxBlocks | null {
  const d = documentUnits(dt);
  if (!d) return null;
  const spans: { start: number; len: number; raw: JtdxRawStyle }[] = [];
  let off = 0;
  for (const p of d.pieces) {
    for (const s of styleSpans(p.style, p.units.length, off)) spans.push(s);
    off += p.units.length;
  }
  let breaks: { starts: number[]; end: number } | null = null;
  try { breaks = lineStarts(lineMark, d.units.length); } catch (e) { console.warn('一太郎の LineMark:', e); breaks = null; }
  return buildBlocks(d.units, styleMap(spans), breaks);
}
// ---- 4. 用紙。/DocumentViewStyles → { paperMm: [幅, 高さ], marginsMm: [上, 下, 左, 右], charsPerLine, linesPerPage, fontPt, vertical }
//   レコード 1001 用紙・1002 余白・100B 字数・100D 行数・1006 文字の大きさ。既定値と違う項目だけがマスク付きで入っている
function pageSetup(b: Uint8Array | null): JtdxPageSetup | null {
  if (!b || b.length < 10 || b[0] !== 0 || b[1] !== 1 || b[2] !== 0 || b[3] !== 2 || b[4] !== 0x10 || b[5] !== 0) return null;
  const end = Math.min(10 + (be32(b, 6) ?? 0), b.length);
  const recs: [number, Uint8Array][] = [];
  for (let i = 10; i + 4 <= end;) {
    const tag = be16(b, i) ?? 0, len = be16(b, i + 2) ?? 0;
    recs.push([tag, b.subarray(i + 4, Math.min(i + 4 + len, end))]);
    i += 4 + len;
  }
  if (!recs.length) return null;
  // マスク 1 バイト + 立っているビットの値 (ビット順)。大きさの分からないビットがあれば読むのをやめる
  const group = (p: Uint8Array, at: number, sizes: number[]) => {
    if (at >= p.length) return null;
    const mask = p[at];
    let i = at + 1;
    const f: number[] = [];
    for (let bit = 0; bit < 8; bit++) {
      if (!(mask & (1 << bit))) continue;
      const sz = sizes[bit];
      if (sz === 1) f[bit] = p[i];
      else if (sz === 2) f[bit] = be16(p, i) ?? 0;
      else if (sz === 4) f[bit] = be32(p, i) ?? 0;
      else return null;
      if (f[bit] === undefined || f[bit] === null) return null;
      i += sz;
    }
    return { f, next: i };
  };
  const s: { paper: number[]; margins: number[]; halfChars: number; lines: number; font: number; vertical: boolean; defaultFont?: number; pitch?: number; byCount?: boolean; justify?: number; colGap?: number; colGap3?: number; pageStart?: number; columns?: number } =
    { paper: [21000, 29700], margins: [3200, 3000, 3000, 2500], halfChars: 80, lines: 40, font: 370, vertical: false };
  const headers: JtdxHeader[] = [], headerAlign = new Map<number, number>();   // 【追加 0.1019】
  for (const [tag, p] of recs) {
    if (tag === 0x1001) {
      const g = group(p, 0, [0, 4, 4, 1, 0, 1, 1, 0]);
      // 【変更 0.273】幅 (ビット 1)・高さ (ビット 2) は、既定 (A4 縦 210 × 297 mm) と違う方だけが入っている。
      // A3 横 (420 × 297 mm) は幅だけ。0.272 までは両方そろっていないと A4 縦にしていた
      if (g) { if (g.f[1] != null) s.paper[0] = g.f[1]; if (g.f[2] != null) s.paper[1] = g.f[2]; }
    } else if (tag === 0x1002) {
      const g1 = group(p, 0, [0, 0, 0, 0, 2, 0, 0, 2]);
      // 【変更 0.396】2 つ目のマスクのビット 2 は 2 バイト (値は 500 だけ。意味は分からないので使わない)。0.395 までは幅が分からず、
      // ビット 2 の立つ文書 (Z の 1,511 文書のうち 83) は余白・段組を読まず 30 mm・1 段にしていた。analysis_result/z_drive/round42
      const g2 = g1 && group(p, g1.next, [1, 0, 2, 2, 2, 2, 2, 2]);
      if (g2) {
        for (let k = 0; k < 4; k++) if (g2.f[3 + k] != null) s.margins[k] = g2.f[3 + k];
        if (g2.f[7] != null) s.colGap = g2.f[7];   // 【追加 0.273】段の間 (1/100 mm)
        // 【変更 0.273】3 つ目のマスク: ビット 0 = 開始ページ番号 (符号付き 32 ビット)、ビット 1 = 段数 − 1、ビット 2 = 不明 (1 バイト)、
        // ビット 4 = 縦書き。一太郎文書ファイル解析フォルダの 解析_用紙と段組とページ番号の開始.md
        const m = p[g2.next];
        if (m !== undefined && !(m & 0x08)) {
          let i = g2.next + 1;
          if (m & 1) { const v = be32(p, i); if (v !== null) s.pageStart = v | 0; i += 4; }
          if (m & 2) { if (p[i] >= 1 && p[i] <= 3) s.columns = p[i] + 1; i += 1; }
          if (m & 4) i += 1;
          if (m & 0x10) { s.vertical = p[i] === 1; i += 1; }
          // 【追加 0.1201】ビット 6 = 段の間 (u16、1/100 mm。ビット 5 の大きさは分からないので、立っていれば読まない)。ezpzfile-jtd 0.5.6 の page.rs。
          // 縦書きの段組で使う (N_A4TT3_23_28_10 は 8 mm で、一太郎の PDF の段の間 7.5 mm に合う。2 つ目のマスクの 7 番 (colGap) は 30 mm だった)
          if (m & 0x40 && !(m & 0x20)) { const v = be16(p, i); if (v !== null) s.colGap3 = v; }
        }
      }
    } else if (tag === 0x100b) {
      s.byCount = p.length > 0 && (p[0] & 0x81) === 0x81;   // 【追加 0.12111】
      const g = group(p, 0, [1, 2, 1, 2, 1, 2, 1, 2]);
      if (g && g.f[7] > 0) s.halfChars = g.f[7];
      if (g) s.justify = g.next + 1 < p.length && (p[g.next] & 0x7f) === 0x40 && p[g.next + 1] === 0 ? 0 : g.f[6] === 1 ? 1 : 2;   // 【追加 0.12141】
    } else if (tag === 0x100d) {
      // 【変更 0.261】行数はビット 1 の u16。ビット 5 の後ろに可変長の一覧が続く文書がある (復命書 2 件: 22 00 38 08 …) ので、
      // ビット 0・1 だけを読む (jtd_ezpz.js の 0.260 の後の修正)。0.260 は読めずに既定の 40 行にしていた
      if (p.length && p[0] & 2) {
        const v = be16(p, p[0] & 1 ? 2 : 1);
        if (v !== null && v > 0) s.lines = v;
      }
    } else if (tag === 0x1006 && p.length) {
      if (p[0] & 1) { const v = be32(p, 1); if (v !== null && v > 0) s.font = v; } else s.font = 353;   // 【変更 0.12111】大きさが無ければ 10 pt
      // 【追加 0.7372】ビット 1・2 は u16 の書体の番号 2 つ (ibisOffice の観察。コードは写していない)。1 つ目を文書の既定の書体にする。
      //   作者の手元の見本で、一太郎から印刷した PDF のある 569 文書のうち、既定が ＭＳ 明朝 以外の文書 (HG教科書体・ＭＳ ゴシック・
      //   ＭＳ Ｐ明朝・HG創英角ﾎﾟｯﾌﾟ体 など 39) は、書体を指していない字がすべてその書体で印刷されていた (ｼｽﾃﾑ明朝 は ＭＳ 明朝 で印刷)
      if (p[0] & 2) { const v = be16(p, p[0] & 1 ? 5 : 1); if (v !== null) s.defaultFont = v; }
      // 【追加 0.12111】標準の字間
      const k = 3 + [4, 2, 2, 2, 2].reduce((a, n, i) => a + (p[0] & (1 << i) ? n : 0), 0) + (p[0] >> 5 & 1) + (p[0] >> 6 & 1) + (p[0] >> 7), pv = k < p.length && p[k] & 2 ? be16(p, k + 1 + (p[k] & 1)) : null;
      const sv = pv === null ? null : pv > 32767 ? pv - 65536 : pv;
      s.pitch = sv !== null && Math.abs(sv) <= 1024 ? sv : undefined;
    } else if ((tag & 0xf0ff) === 0x3006 && (tag >> 8 & 15) >= 1 && (tag >> 8 & 15) <= 9 && p.length >= 3 && p[0] === 3) {
      // 【変更 0.1019】柱 (ヘッダー・フッター) の場所 k (1〜9) の 3k06。03・マスク (中身なし)・マスク: bit0 u8 = 出す (1)、bit1 u8、
      // bit2 が立つものは出さない、bit3 u16 = 用紙の端からの距離 1/100 mm。ezpzfile-jtd 0.5.11 (page.rs) の読み方。0.267〜0.1018 は
      // 場所 1 (3106、下) のページ番号だけを読んでいた。一太郎文書ファイル解析の sample 1,137 件で柱のある 509 件を数え、
      // 一太郎の PDF 9 件で距離・揃えが 0.4 mm 以内で合うことを確かめた (作業_ezpz0514/形式資料12〜14章の確認_20261205.md)
      const k = tag >> 8 & 15, m = p[2];
      let j = 3, on = false, dist = 0, below: number | undefined;
      // 【変更 0.12741】柱を出す条件・下の柱の本文下端からの距離・同じ場所の記録 (rust/kernels の jtdx.rs と同じ。jtd-header-12741.test.ts で確かめる)
      if (m & 1) { const mode = p[j] ?? 0; on = k === 2 || k === 6 ? mode !== 0 : k === 3 || k === 7 ? mode === 3 : mode === 1; j += 1; }
      if (m & 2) j += 1;
      if (!(m & 4) && m & 8) { dist = be16(p, j) ?? 0; if (dist === 0 && m & 0x10 && k >= 4) { const v = be16(p, j + 2); if (v !== null && v > 0 && v < 10000) below = v / 100; } }
      for (let x = headers.length - 1; x >= 0; x--) if (headers[x].place === k) headers.splice(x, 1);
      if (on && !(m & 4)) headers.push({ place: k, align: headerAlign.get(k) ?? 0, distMm: dist / 100, ...(below !== undefined ? { belowMm: below } : {}) } as JtdxHeader);
    } else if ((tag & 0xf0ff) === 0x3007 && (tag >> 8 & 15) >= 1 && (tag >> 8 & 15) <= 9 && p.length >= 4 && p[1] & 0x20) {
      // 【追加 0.1019】3k07 の終わりから 2 つ目の u8 が揃え (0 左・1 中央・2 右)
      const k = tag >> 8 & 15, a = Math.min(p[p.length - 2], 2);
      headerAlign.set(k, a);
      for (const hd of headers) if (hd.place === k) hd.align = a;
    }
  }
  // 1/100 mm を mm に
  const mm = (v: number) => v / 100;
  let [w, h] = s.paper.map(mm);
  if (!(w >= 50 && w <= 1500 && h >= 50 && h <= 1500)) [w, h] = [210, 297];
  let [t, bo, l, r] = s.margins.map(mm);
  const ok = (a: number, z: number, total: number) => a >= 0 && z >= 0 && a + z < total * 0.9;
  if (!ok(t, bo, h)) [t, bo] = [30, 30];
  if (!ok(l, r, w)) [l, r] = [30, 30];
  const pt = ptOf(s.font);
  // 【追加 0.273】段組。段の幅 = (本文の幅 − 段の間 × (段数 − 1)) ÷ 段数。段の間の記録が無いときは 2 字分 (推測)。
  // 段の幅が 20 mm に満たないときは段組にしない
  const fontPt = pt >= 4 && pt <= 100 ? pt : 10.5;
  let columns = s.columns || 1, colGapMm = s.colGap != null ? s.colGap / 100 : fontPt * 25.4 / 72 * 2;
  if (columns > 1 && (w - l - r - colGapMm * (columns - 1)) / columns < 20) columns = 1;
  if (columns === 1) colGapMm = 0;
  // 【追加 0.273】開始ページ番号 (1002)。【変更 0.1019】柱の "?" に振る 1 枚目の番号として返す
  const pageStart = s.pageStart !== undefined && Math.abs(s.pageStart) < 100000 ? s.pageStart : 1;
  return {
    paperMm: [w, h], marginsMm: [t, bo, l, r],
    // 【変更 0.393】半角の字数 ÷ 2 を切り捨てない (103 半角 = 51.5 字)。round41 で、奇数の文書の PDF の字送りが半字を残した方に合った
    charsPerLine: Math.min(400, Math.max(4, s.halfChars / 2)),   // 段組のときは 1 段の字数
    linesPerPage: Math.min(400, Math.max(2, s.lines)),
    fontPt,
    columns, colGapMm,   // 【追加 0.273】
    colGapRawMm: s.colGap3 != null ? Math.min(s.colGap3, 10000) / 100 : 0,
    vertical: s.vertical,
    headers: headers.sort((a, b) => a.place - b.place), pageStart,   // 【変更 0.1019】0.267〜0.1018 は pageNumber
    ...(s.defaultFont !== undefined ? { defaultFont: s.defaultFont } : {}),   // 【追加 0.7372】
    ...(s.pitch !== undefined && !s.byCount ? { charPitch: s.pitch / 1024 } : {}),   // 【追加 0.12111】
    ...(s.justify !== undefined && s.justify < 2 ? { justify: s.justify } : {})   // 【追加 0.12141】
  };
}
// 【変更 0.1019】/Header → 柱の中身。本文と同じブロック格納庫で、サブの番号 k − 1 が場所 k の柱 (ezpzfile-jtd 0.5.11)。
// 各サブは TextV.01 (u32 字数・本文・書式列) で、本文と同じく段落・文字の書式に分ける。返り値: Map (サブの番号 → ブロック列)。
// 0.267〜0.1018 の pageNumberFormat は 0 番のサブの文字だけを読み、"?" を含むときだけページ番号の書式にしていた
function headerTexts(b: Uint8Array | null | undefined): Map<number, JtdxBlocks> {
  const out = new Map<number, JtdxBlocks>();
  const subs = b ? substreamsIndexed(b) : null;
  if (!subs) return out;
  for (const { id, data } of subs.slice(0, 16)) {
    if (data.length < 12 || ascii(data, 0, 8) !== 'TextV.01' || out.has(id)) continue;
    const n = Math.min(be32(data, 8) ?? 0, (data.length - 12) >> 1);
    const units = toUnits(data.subarray(12, 12 + n * 2));
    const blocks = buildBlocks(units, styleMap(styleSpans(data.subarray(12 + n * 2), n, 0)), null);
    if (blocks.some(bl => bl.type !== 'paragraph' || bl.runs.some(r => r.text.trim()))) out.set(id, blocks);
  }
  return out;
}
// 【追加 0.1020】/Frame: 8 バイトの頭のあと、u16 種類・u16 長さ・中身のレコード。種類 0102 (56 バイト) が枠 1 つで、語 [1] 枠の番号、
//   [2] 種類 (1 画像、2 文字枠、4 図形)、[4] 埋め込みの番号、[5] 1 なら本文の領域から、[6] 2 なら用紙の左上から測る、
//   レコードの +26 から i32 x・y、u32 幅・高さ (1/100 mm)、語 [25] 回り込みの印。ezpzfile-jtd 0.5.14 の frames.rs の読み方
//   (見本 8 文書の文字枠 188 個で、種類 2 の k 番目の枠と /LayoutBoxText の k 番目の数が合った)
function frames(b: Uint8Array | null | undefined): JtdxFrame[] {
  const out: JtdxFrame[] = [];
  if (!b) return out;
  let o = 8;
  while (o + 4 <= b.length && out.length < 4096) {
    const t = be16(b, o) ?? 0, l = be16(b, o + 2) ?? 0;
    if (!l) break;
    if (t === 0x0102 && l >= 38 && o + 42 <= b.length) {
      const w = (i: number) => be16(b, o + 4 + i * 2) ?? 0;
      const x = be32(b, o + 26) ?? 0, y = be32(b, o + 30) ?? 0;
      out.push({ id: w(1), kind: w(2), item: w(4), x: x | 0, y: y | 0, w: be32(b, o + 34) ?? 0, h: be32(b, o + 38) ?? 0,
        fixed: w(6) === 2, onText: w(5) === 1, wrap: o + 4 + 52 <= b.length ? w(25) : 0, hAlign: w(9) });
    }
    o += 4 + l;
  }
  // 【追加 0.7373】入れ物の枠。0 番の枠が文字枠 (種類 2) で、ほかの枠がすべてその幅・高さの中に収まるときは、ほかの枠の x・y は
  //   0 番の枠の左上から測っている (ibisOffice の観察。コードは写していない)。用紙・本文の領域から測った位置に直し、測る元も 0 番に合わせる。
  //   作者の手元の見本 19,450 文書のうち 6 文書。0.7372 までは、ほかの枠を用紙・本文の左上の近くに置いていた (一太郎の PDF の無い文書なので、
  //   中の枠が入れ物にちょうど収まる形からの判断)
  const f0 = out[0];
  if (out.length > 1 && f0.id === 0 && f0.kind === 2 && f0.w > 0 && f0.h > 0
    && out.slice(1).every(f => f.x >= 0 && f.y >= 0 && f.x + f.w <= f0.w && f.y + f.h <= f0.h)) {
    for (const f of out.slice(1)) { f.x += f0.x; f.y += f0.y; f.fixed = f0.fixed; f.onText = f0.onText; if (f.hAlign === 1) f.hAlign = 0; }   // 【変更 0.12421】入れ物の中の枠は中央そろえにしない
  }
  return out;
}
// 【追加 0.1025】/Footnote (脚注の文字)。jtdlib (Apache-2.0) の RFC 0010 と document.py の _extract_footnotes の読み方:
//   /LayoutBoxText と同じ SsmgV.01 の TextV.01 で、1 つの脚注は「クラス 0000 の目印 → 選び 0001 のインライン (番号。本文の番号と同じ
//   「*1」など) → 文字 → 000D」。000D は脚注の終わりで、本文には出てこない。終わりの 000D の無い「Note」は雛形の残りなので外す
//   (Qolédé の見本 420 文書の /Footnote はどれもこの雛形だけ)。返り値: 脚注ごとに { marker: 番号, blocks: 番号を除いた段落 }
function footnotes(b: Uint8Array | null | undefined): { marker: string; blocks: JtdxBlocks }[] {
  const subs = b ? substreamsIndexed(b) : null, out: { marker: string; blocks: JtdxBlocks }[] = [];
  if (!subs) return out;
  for (const { data } of subs.slice(0, 16)) {
    if (data.length < 12 || ascii(data, 0, 8) !== 'TextV.01') continue;
    const n = Math.min(be32(data, 8) ?? 0, (data.length - 12) >> 1), units = toUnits(data.subarray(12, 12 + n * 2));
    const at = styleMap(styleSpans(data.subarray(12 + n * 2), n, 0));
    let s0 = 0;
    for (const t of tokenize(units)) {
      if (t.kind !== 'ctrl' || t.code !== 0x0d || out.length >= 4096) continue;
      const blocks = buildBlocks(units.subarray(s0, t.start), u => at(u + s0), null);
      s0 = t.start + 1;
      let marker = '';
      const first = blocks.find((bl): bl is JtdxPara => bl.type === 'paragraph');
      if (first?.runs.length && first.runs[0].note) { marker = first.runs[0].text; first.runs = first.runs.slice(1); }
      out.push({ marker, blocks });
    }
  }
  return out;
}
// 【追加 0.1024】/HtmlAdditionalData: ページの背景 (ezpzfile-jtd 0.5.14 の frames.rs の background。MIT)。u32 種類、u32、道筋
//   (u16、u32 字数、UTF-16 の字。無ければ ffff)、ffff と u32 0 の後に、レコード u16 印、u32 長さ、中身 が印 fffe まで続く:
//   0c u32 (1 色、3 絵)、0d 絵のファイル (PNG・GIF・JPEG・BMP)、10 色 (00 BB GG RR)。ラベンダー色の学校便り、金の縁の JPEG を
//   用紙いっぱいに伸ばした A3 の卒業証書で見られたもの (Qolédé の見本 420 文書には無い)
function background(b: Uint8Array | null | undefined): JtdxBackground | null {
  if (!b || b.length < 14) return null;
  let o = 8;
  const t0 = be16(b, o);
  if (t0 === null) return null;
  if (t0 === 0xffff) o += 6;
  else { o += 6 + 2 * Math.min(be32(b, o + 2) ?? 0, 4096); if (be16(b, o) === 0xffff) o += 6; }
  let kind = 0, color: string | null = null, pic: JtdxBackground['pic'] = null;
  for (let guard = 0; guard < 64; guard++) {
    const t = be16(b, o), l = be32(b, o + 2);
    if (t === null || l === null || t === 0xfffe) break;
    const d0 = o + 6;
    if (d0 + l > b.length) break;
    const d = b.subarray(d0, d0 + l);
    if (t === 0x0c) kind = be32(b, d0) ?? 0;
    else if (t === 0x0d) {
      const sig = (s: number[]) => s.every((c, i) => d[i] === c);
      const mime = sig([0x89, 0x50, 0x4e, 0x47]) ? 'image/png' : sig([0x47, 0x49, 0x46, 0x38]) ? 'image/gif' : sig([0xff, 0xd8, 0xff]) ? 'image/jpeg' : sig([0x42, 0x4d]) ? 'image/bmp' : null;
      pic = mime ? { mime, data: d.slice() } : null;
    } else if (t === 0x10 && l >= 4) color = '#' + [d[3], d[2], d[1]].map(v => v.toString(16).padStart(2, '0')).join('');
    o = d0 + l;
  }
  return kind === 3 && pic ? { color: null, pic } : kind === 1 && color ? { color, pic: null } : null;
}
// 【追加 0.1020】/LayoutBox: 枠ごとに 0201 (8 バイト)、6668 + u16 0 + u16 長さの中に 60xx のレコード、0401 (線)、0403 (塗り)、0404 (グラデーション)。
//   ezpzfile-jtd 0.5.14 の frames.rs の box_styles・read_boxes を移した (一太郎ビューアで確かめた読み方)
//   6006: u8 マスク、(bit 0) u8 書き方向 (1 = 縦書き)、(bits 2〜5) u16 余白 4 つ。6009 の最後の u32 が 8 なら左・右・上・下、
//         ほかは上・下・左・右の順
//   6004: 03 u8 ff、u32 文字の大きさ (1/100 mm)、+48 文字の色 (00 BB GG RR、黒以外)
//   6009: ff、(01 u16) × 4 = 行間 (1/100 mm)、0、0、1 行の字数 (半角で数える)。最後の u32 が 8 の枠は使わない
//   6007: u8 マスク、(bit 0) u8、(bit 1) u16 線種 (古い文書)
//   0401: u32 × 7 = 種類、線の幅、角の丸み、影の右・下 (1/100 mm)、線の色、影の色。+48〜+87 は切り替え
//         (+23 点線、+24 角を丸める、+25 辺に線、+29 = 3 二重線、+31 影、+35 線を引く、+39 塗る)
//   0403: u32 塗りの種類 (0 なし、1 単色、2 グラデーション)、色。0404: +8 角度、+20 色の数、+24 から (u32 %, 色) の組
interface BoxStyle { pad: number[]; padBits: (number | null)[]; vertical: boolean; size: number | null; line: number | null; gap: number | null; halfChars: number | null;
  textColor: string | null; end6009: number | null; lineU8: boolean; kind: number; shape: [number, number, string, number, number, string] | null; tail: Uint8Array | null;
  fillType: number; fillColor: string; stops: [number, string][]; angle: number; }
const colorOf = rgbOf;
// 枠のスタイルの並び (タグ 0201 で始まる 1 つずつ。線・塗り・余白・縦書きなど、上の表のタグ) を読む
function boxStyles(b: Uint8Array): BoxStyle[] {
  const out: BoxStyle[] = [];
  let o = 8;
  while (o + 4 <= b.length && out.length < 4096) {
    const tag = be16(b, o) ?? 0, len = be16(b, o + 2) ?? 0;
    const st = out[out.length - 1];
    if (tag === 0x0201) {
      out.push({ pad: [0, 0, 0, 0], padBits: [null, null, null, null], vertical: false, size: null, line: null, gap: null, halfChars: null, textColor: null, end6009: null,
        lineU8: false, kind: 0, shape: null, tail: null, fillType: 0, fillColor: '#000000', stops: [], angle: 0 });
      o += 4 + len;
    } else if (tag === 0x6668 && o + 6 <= b.length) {
      const end = Math.min(o + 6 + (be16(b, o + 4) ?? 0), b.length);
      let q = o + 6;
      while (q + 4 <= end) {
        const t = be16(b, q) ?? 0, l = be16(b, q + 2) ?? 0;
        if (st && q + 4 + l <= end) {
          if (t === 0x6006 && l >= 1) {
            const f = b[q + 4];
            let p = q + 5;
            if (f & 1) { st.vertical = b[p] === 1; p++; }
            if (!(f & 2)) for (let k = 0; k < 4; k++) if (f & (4 << k) && p + 2 <= q + 4 + l) { st.padBits[k] = Math.min(be16(b, p) ?? 0, 3000); p += 2; }
          }
          if (t === 0x6004 && l >= 7 && b[q + 4] === 3) {
            const v = be32(b, q + 7) ?? 0;
            st.size = v >= 100 && v <= 10000 ? v : null;
            const k = l >= 60 ? q + 4 + l - 27 : 0;   // 【変更 0.18091】部品に合わせる
            if (k > 0 && k + 4 <= b.length && b[k] === 0 && (b[k + 1] || b[k + 2] || b[k + 3])) st.textColor = '#' + [b[k + 3], b[k + 2], b[k + 1]].map(c => c!.toString(16).padStart(2, '0')).join('');
          }
          const tail = l >= 4 ? be32(b, q + l) : null;
          if (t === 0x6009) {
            st.end6009 = tail;
            if (l >= 13 && b[q + 4] === 0xff && b[q + 5] === 1) {   // 【変更 0.12421】最後が 8 の枠も行間は使う (字数は使わない)
              const g = be16(b, q + 6) ?? 0;
              st.gap = g <= 3000 ? g : null;
              if (b[q + 14] === 1 && tail !== 8) { const hc = be16(b, q + 15) ?? 0; st.halfChars = hc >= 2 && hc <= 1000 ? hc : null; }
            }
          }
          if (t === 0x6007 && l >= 3) {
            const f = b[q + 4], at = q + 5 + (f & 1);
            st.lineU8 = !!(f & 1);
            if (f & 2 && at + 2 <= q + 4 + l) st.line = be16(b, at);
          }
        }
        q += 4 + l;
      }
      if (st) {
        const order = st.end6009 === 8 ? [0, 1, 2, 3] : [2, 3, 0, 1];
        for (let k = 0; k < 4; k++) { const v = st.padBits[k]; if (v !== null) st.pad[order[k]] = v; }
      }
      o = end;
    } else {
      if (st && tag === 0x0401 && len >= 28 && o + 32 <= b.length) {
        st.shape = [(be32(b, o + 12) ?? 0), (be32(b, o + 8) ?? 0), colorOf((be32(b, o + 24) ?? 0)), (be32(b, o + 16) ?? 0), (be32(b, o + 20) ?? 0), colorOf((be32(b, o + 28) ?? 0))];
        st.kind = be32(b, o + 4) ?? 0;
        if (len >= 84 && o + 88 <= b.length) st.tail = b.slice(o + 48, o + 88);
      }
      if (st && tag === 0x0403 && len >= 8 && o + 12 <= b.length) { st.fillType = (be32(b, o + 4) ?? 0); st.fillColor = colorOf((be32(b, o + 8) ?? 0)); }
      if (st && tag === 0x0404 && len >= 20 && o + 24 <= b.length) {
        st.angle = (be32(b, o + 8) ?? 0);
        const n = Math.min((be32(b, o + 20) ?? 0), 16);
        for (let k = 0; k < n; k++) {
          const p = be32(b, o + 24 + 8 * k), c = be32(b, o + 28 + 8 * k);
          if (p !== null && c !== null) st.stops.push([Math.max(0, Math.min(1, p / 100)), colorOf(c)]);
        }
      }
      o += 4 + len;
    }
  }
  return out;
}
const clamp = (v: number, a: number, z: number) => Math.max(a, Math.min(z, v));
// 枠のスタイルから、枠の線と塗り (色・太さ・角の丸み・点線・二重線・影・グラデーション) を決める。線も塗りも無ければ null
function boxBorder(s: BoxStyle): JtdxBoxBorder | null {
  const fill: [number, string][] = s.fillType === 1 ? [[0, s.fillColor]] : s.fillType === 2 && s.stops.length ? s.stops.slice() : [];
  if (!s.shape) return null;
  const [r, w, color, sx, sy, sc] = s.shape;
  if (s.tail && s.tail.length >= 40) {
    const t = s.tail;
    const line = t[35] !== 0 && t[25] !== 0;   // 幅 0 はいちばん細い線
    if (!line && !fill.length) return null;
    return { color, widthMm: clamp(w / 100, 0.1, 2), radiusMm: t[24] ? clamp(r / 100, 0, 30) : 0, dotted: line && t[23] !== 0, double: line && t[29] === 3, line, fill, angle: s.angle,
      shadow: t[31] ? [clamp(sx / 100, 0, 5), clamp(sy / 100, 0, 5), sc] : null };
  }
  // 切り替えの無い古い文書: 線種 1〜4 点線、5・8 実線、6 なし。4・5・8 は影付き
  let line = s.line !== null && ([1, 2, 3, 4, 5, 8, 18, 20].includes(s.line)) ? s.line : null;
  if (line !== null && !(fill.length || (!s.lineU8 && s.kind !== 1500))) line = null;
  if (line === null && !fill.length) return null;
  return { color, widthMm: clamp(w / 100, 0.1, 1), radiusMm: s.kind === 150 ? clamp(r / 100, 0, 20) : 0,
    dotted: line !== null && (s.lineU8 ? line === 2 : line <= 4 || line === 18 || line === 20), double: false, line: line !== null, fill, angle: s.angle,
    shadow: line !== null && [4, 5, 8].includes(line) ? [clamp(sx / 100, 0, 5), clamp(sy / 100, 0, 5), sc] : null };
}
// 【追加 0.1020】文字枠。/LayoutBoxText (SsmgV.01) のサブ k が k 番目の枠の文字 (TextV.01、書式付き)、/LayoutBox の k 番目が見た目、
//   /Frame の種類 2 の k 番目が位置と大きさ。本文の目印 (図・枠の印) は枠の中では使わない
function textBoxes(text: Uint8Array | null | undefined, style: Uint8Array | null | undefined, frameBytes: Uint8Array | null | undefined): JtdxTextBox[] {
  const subs = text ? substreamsIndexed(text) : null;
  if (!subs) return [];
  const styles = style ? boxStyles(style) : [];
  const fr = frames(frameBytes).filter(f => f.kind === 2);
  const out: JtdxTextBox[] = [];
  subs.slice(0, 2048).forEach(({ id, data }, i) => {
    let blocks = [] as unknown as JtdxBlocks, anchors: number[] = [];
    if (data.length >= 12 && ascii(data, 0, 8) === 'TextV.01') {
      const n = Math.min(be32(data, 8) ?? 0, (data.length - 12) >> 1), units = toUnits(data.subarray(12, 12 + n * 2));
      blocks = buildBlocks(units, styleMap(styleSpans(data.subarray(12 + n * 2), n, 0)), null);
      // 【変更 0.1023】枠の目印は残し、目印の枠の番号を anchors に (文字枠の中の図形を置く。0.1020〜0.1022 は目印を外していた)
      anchors = JtdFig.anchorIds(units);
    }
    const s = styles[i];
    out.push({ layout: id, blocks, pad: s ? s.pad.slice() : [200, 200, 100, 100], vertical: !!s && s.vertical,
      sizePt: s && s.size !== null ? ptOf(s.size) : null,
      lineGap: s ? s.gap : null, halfChars: s ? s.halfChars : null, textColor: s ? s.textColor : null, border: s ? boxBorder(s) : null, frame: fr[i] || null, anchors });
  });
  return out;
}
// 【追加 0.261】/Font: "FontV.01" | u16 数 | 項目ごとに u16 番号、28 バイト、書体名 (UTF-16BE、0 で終わる)、12 バイト、
//   スタイル名 (同じ形)。文字の書式の書体 (id 3) はこの番号を指す (並び順ではない。番号が飛ぶ文書がある)。
//   sample の文書で一太郎の PDF の書体の分かれ方と見比べて確かめた。返り値: Map (番号 → 書体名)
function fonts(b: Uint8Array | null | undefined): Map<number, string> {
  const out = new Map<number, string>();
  if (!b || b.length < 10 || ascii(b, 0, 8) !== 'FontV.01') return out;
  const count = be16(b, 8) ?? 0;
  let o = 10;
  const readZ = () => {
    let s = '';
    while (o + 1 < b.length) { const w = be16(b, o); o += 2; if (!w) break; s += String.fromCharCode(w); }
    return s;
  };
  for (let k = 0; k < Math.min(count, 256) && o + 30 <= b.length; k++) {
    const idx = be16(b, o) ?? 0;
    o += 30;
    const name = readZ();
    o += 12;
    readZ();
    if (name && !out.has(idx)) out.set(idx, name.slice(0, 64));
  }
  return out;
}
// 【変更 0.1734】即時関数 (export const JtdX = (() => { … return { … }; })()) をやめ、中の関数をモジュールの直下に置いた (中身はそのまま、字下げだけ)
export const JtdX = { normalize, parseBlocks, pageSetup, fonts, headerTexts, frames, textBoxes, background, footnotes, mergeCells };   // 【変更 0.1024】background (0.1025 footnotes、0.1026 mergeCells)   // 【変更 0.267】pageNumberFormat (0.1019 headerTexts に替えた)
// 【追加 0.12111】1/100 mm の字の大きさ → pt (jtdx.rs の pt_of)
function ptOf(v: number) { const pt = v / 35.2778, half = Math.round(pt * 2) / 2; return Math.abs(pt - half) <= 0.06 ? half : Math.round(pt * 100) / 100; }
