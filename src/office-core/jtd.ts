import { EMF_RECORDS_JTD, JTD_DRAW_SIDE, JTD_FRAMES, JTD_IMAGE_PIXELS, JTD_LAYOUT_BOXES, JTD_SNAPSHOT_RECORDS, PARA_HEAD_SCAN } from '../common/limits';   // 【変更 0.516】上限は台帳から
import { crc32 } from '../common/crc32';   // 【追加 0.1514】PNG のチャンクの確かめ
import { colorrefHex } from '../common/color';   // 【追加 0.1951】
import { jtdFragments, jtdParse } from './jtd-kernels';   // 【追加 0.9371】rust/kernels に移した所
import { emfSvgK, pressSvgK, wmfSvgK } from '../common/metafile-kernels';   // 【追加 0.9381】EMF・WMF の図は rust/kernels (metafile.rs)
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

const MAGIC = 'SsmgV.01', SEGMENT = 'TextV.01';
const match = (b: Uint8Array, p: number, s: string) => p >= 0 && p + s.length <= b.length && [...s].every((c, i) => b[p + i] === c.charCodeAt(0));
const equal = (u: ArrayLike<number>, i: number, a: number[]) => i >= 0 && a.every((v, k) => u[i + k] === v);
const space = (c: number) => (c >= 9 && c <= 13) || (c >= 0x1c && c <= 0x20) || c === 0x1680 || (c >= 0x2000 && c <= 0x2006) ||
  (c >= 0x2008 && c <= 0x200a) || [0x2028, 0x2029, 0x205f, 0x3000].includes(c);
const blank = (s: string) => [...s].every(ch => space(ch.codePointAt(0) ?? 0));
// 本文の流れ (または本文の断片) を、文字・インライン区間・制御コードの並び (tokens) にする。
// 【変更 0.9371】字句に分けるのは rust/kernels (jtd.rs の jtd_parse。jtd-kernels.ts の jtdParse)。0.9371 までの TypeScript
//   (段落の頭の自動番号 paragraphPrefix・段落の始まり runStart・セルの印・インライン区間 readInline・罫線の字の読み飛ばしを含む) を
//   そのまま写した。0.9371 までの版は tests/unit/ref/jtd-ts.ts に凍結し、tests/unit/wasm-kernels-9371.test.ts が同じ字句かを比べる
function parse(data: Uint8Array): JtdToken[] {
  return jtdParse(data, PARA_HEAD_SCAN);
}
// OLE 複合文書でない一太郎文書: ファイルの中の本文の断片 (SsmgV.01 + TextV.01) を拾い集める
// 【変更 0.9371】探すのは rust/kernels (jtd.rs の jtd_fragments)。0.9371 までの TypeScript と同じ並び
function fragments(data: Uint8Array): Uint8Array[] {
  return jtdFragments(data);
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
// 【変更 0.9381】文字枠・図形 (/EmbedItems/Embedding N/\x03EmbeddedPress の METAFILE > WMF > WMFC > EMF、ENHMETA の包み) と EMF・WMF を
// SVG にする所 (0.255 の parseEmbeddedPress、0.405 の emfSvg、0.275 の wmfSvg) は rust/kernels (metafile.rs) に移した
// (作者の方針 2026-12-18「WebAssembly で処理できない処理を除き、なるべく Rust/WebAssembly で。直すときに両方を触らずに済むように」)。
// 読み方・SVG の文字は 0.9371 までと同じ。0.9371 までの TypeScript は tests/unit/ref/jtd-ts.ts に凍結してある。
// 呼び方 (引数と返り値) は前と同じ。範囲の外を読む壊れた図は前と同じく例外 (RangeError) になる
const bytes = (x: Uint8Array | ArrayBuffer) => x instanceof Uint8Array ? x : new Uint8Array(x);
/** 一太郎の文書に埋め込んだ「METAFILE」の包みの中の図 (WMFC の EMF・ENHMETA の EMF) を SVG にする。形が合わなければ null */
const parseEmbeddedPress = (input: Uint8Array | ArrayBuffer): JtdVector | null => pressSvgK(bytes(input));
/** EMF そのもの (b の start から length バイト) を SVG にする。maxRecords: 命令の数の上限。more: 一太郎の図形では使わない命令も描く (RTF などの図) */
const emfSvg = (b: Uint8Array, start: number, length: number, maxRecords: number, more: boolean): JtdVector | null => emfSvgK(b, start, length, maxRecords, more);
/** "METAFILE" の包装 (48 バイト。+36・+40 が 0.01 mm の幅・高さ) の後ろの WMF の命令を SVG にする。WMFC (EMF を包んだもの) は null */
const wmfSvg = (input: Uint8Array | ArrayBuffer): JtdVector | null => wmfSvgK(bytes(input));
// 【変更 0.1734】即時関数 (export const Jtd = (() => { … return { … }; })()) をやめ、中の関数をモジュールの直下に置いた (中身はそのまま、字下げだけ)
export const Jtd = { parse, fragments, paragraphs, layoutBoxes, textOf, blank, embeddedJpeg, embeddedImage, embeddedDib, snapshot32, gciSvg, linkAnchors, parseEmbeddedPress, wmfSvg, emfSvg };   // 【変更 0.262】embeddedDib (0.268 snapshot32、0.270 gciSvg、0.275 wmfSvg、0.405 emfSvg)
