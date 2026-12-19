import { EMF_RECORDS_JTD, PARA_HEAD_SCAN } from '../common/limits';   // 【変更 0.516】上限は台帳から (【変更 0.9891】画像・図の上限は jtd-kernels.ts から部品へ。0.10611 枠の数の上限も)
import { jtdFragments, jtdGci, jtdLayoutBoxes, jtdLinks, jtdParagraphs, jtdParse, jtdPic } from './jtd-kernels';   // 【追加 0.9371】rust/kernels に移した所 (0.10611 jtdParagraphs・jtdLayoutBoxes)
import { emfSvgK, pressSvgK, wmfSvgK } from '../common/metafile-kernels';   // 【追加 0.9771】EMF・WMF の図は rust/kernels (metafile.rs)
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

// 【変更 0.10611】space・blank は jtd-read.ts の空の枠・文字の確かめにも使う (同じ決まりを rust/kernels/src/jtd_blocks.rs の space・blank にも写してある)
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
//   表 = { rows: [[セル = 段落の配列, …], …] } (【追加 0.249】セルの印で始まり、制御コード 0x0E で行が終わる)、画像の参照の組 = { anchors: [字句, …] }
// 【変更 0.10611】組み立ては rust/kernels (jtd_blocks.rs の jtd_paragraphs。jtd-kernels.ts の jtdParagraphs) に移した
// (作者の方針 2026-12-18「WebAssembly で処理できない処理を除き、なるべく Rust/WebAssembly で。直すときに両方を触らずに済むように」)。
// 表・ルビ・画像の参照の組・文字の無い表を落とす所 (0.251)・本文の後ろの書式領域のかけらを落とす所の説明も jtd_blocks.rs に移した。
// 結果は 0.10610 までと同じ (画像の参照の組は渡した字句の物を指す)。0.10610 までの TypeScript は tests/unit/ref/jtd-ts.ts に凍結してある
function paragraphs(tokens: JtdToken[]): JtdBlock[] {
  return jtdParagraphs(tokens);
}
// 【追加 0.249】枠 (レイアウト枠) の中の文字 (LayoutBoxText)。TextV.01 の区間ごとに 1 つの枠として読む。
// 【変更 0.10611】区間の分け方と段落の組み立ては rust/kernels (jtd_blocks.rs の jtd_layout_boxes)。結果は 0.10610 までと同じ
function layoutBoxes(data: Uint8Array): JtdBox[] {
  return jtdLayoutBoxes(data);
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
// 【変更 0.9891】埋め込みの画像 (0.252 embeddedJpeg・0.254 embeddedImage・0.262 embeddedDib)、JSSnapShot32 の画像と文字 (0.268 snapshot32)、
// その線・図形・文字の SVG (0.270 gciSvg)、/EmbeddingInfo と /Frame の組 (0.254 linkAnchors のバイトを読む所) は rust/kernels (jtd_pic.rs) に移した
// (作者の方針 2026-12-18「WebAssembly で処理できない処理を除き、なるべく Rust/WebAssembly で。直すときに両方を触らずに済むように」)。
// 読み方 (形・印・上限・SVG の文字) の説明も jtd_pic.rs に移した。結果は 0.9861 までと同じ。0.9861 までの TypeScript は tests/unit/ref/jtd-ts.ts に凍結してある。
// ここでは結果のバイト列を画像・図の物にするだけ
const utf8 = new TextDecoder('utf-8');
/** 埋め込み (/EmbedItems/Embedding N/Contents) の JPEG。合わなければ null */
function embeddedJpeg(b: Uint8Array): JtdImage | null {
  const r = b ? jtdPic(1, b) : null;
  if (!r) return null;
  const w = new Uint32Array(r.buffer, 0, 4);
  return { width: w[0], height: w[1], data: b.slice(w[2], w[3]) };
}
/** 埋め込みの JPEG・PNG・GIF と EMF の絵 (EMF は SVG にする)。返り値に mime を足す。合わなければ null */
function embeddedImage(b: Uint8Array): JtdImage | null {
  const r = b ? jtdPic(2, b) : null;
  if (!r) return null;
  const [kind, width, height, start, end] = new Uint32Array(r.buffer, 0, 5);
  if (kind === 1) return { width, height, data: b.slice(start, end), mime: 'image/jpeg' };
  if (kind === 4) {   // EMF の絵 (start から end バイト)
    const e = emfSvg(b, start, end, EMF_RECORDS_JTD, true);
    if (!e || e.width <= 0 || e.height <= 0) return null;
    return { width: Math.round(e.width), height: Math.round(e.height), mime: 'image/svg+xml', data: new Uint8Array(0), svg: e.svg };
  }
  return { width, height, mime: kind === 2 ? 'image/png' : 'image/gif', data: b.slice(start, end) };
}
/** 先頭が「DIB\0」の埋め込みのビットマップを BMP にする。形が合わないか大きすぎれば null */
function embeddedDib(b: Uint8Array): JtdImage | null {
  const r = b ? jtdPic(3, b) : null;
  if (!r) return null;
  const w = new Uint32Array(r.buffer, 0, 2);
  return { width: w[0], height: w[1], data: r.slice(8), mime: 'image/bmp' };
}
/** \x03EmbeddedPress の JSSnapShot32 (GCI) の画像 (BMP) と文字 (同じ Y の字をつないだ行と書体名)。形が合わなければ null */
function snapshot32(b: Uint8Array): { images: JtdImage[]; texts: { s: string; font: string | null }[] } | null {
  const r = b ? jtdPic(4, b) : null;
  if (!r) return null;
  const jl = new DataView(r.buffer).getUint32(r.length - 4, true);
  const j = JSON.parse(utf8.decode(r.subarray(0, jl))) as { i: [number, number, number, number][]; t: [string, string | null][] };
  const images: JtdImage[] = j.i.map(([width, height, o, n]) => ({ width, height, data: r.slice(jl + o, jl + o + n), mime: 'image/bmp' }));
  return { images, texts: j.t.map(([s, font]) => ({ s, font })) };
}
/** JSSnapShot32 (GCI) の線・図形・文字を SVG にする。描けるものが無ければ null (snapshot32 が通ったものだけに使う) */
function gciSvg(b: Uint8Array): JtdVector | null {
  return jtdGci(b) as JtdVector | null;
}
// 【追加 0.254】画像と本文の参照を結び付ける (jtd.js の linkImageAnchors を移した。OpenJTD の rjtd-model の
// EmbeddingInfo・Frame の観察の控えめな部分)。寸法が一致し、画像・枠・参照が 1 対 1 のものだけ placement を付ける
// 【変更 0.255】図形の項目 (クラス名の長さ 0) も読み進める。vectors (文字枠・図形) には placement ではなく geometry (寸法の控え) を付ける
// 【変更 0.9891】/EmbeddingInfo と /Frame から埋め込みと枠の組を作る所は rust/kernels (jtd_pic.rs の jtd_links)。ここは本文の目印と結ぶだけ
function linkAnchors(info: Uint8Array | null, frame: Uint8Array | null, images: JtdImage[], tokens: JtdToken[], vectors: JtdVector[] | null) {
  if (!info || !frame) return;
  const found = jtdLinks(info, frame);
  if (!found) return;
  const links = found.map(([index, frameRef, x, y, width, height, vector]) => ({ index, frameRef, x, y, width, height, vector }));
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
// 【変更 0.9771】文字枠・図形 (/EmbedItems/Embedding N/\x03EmbeddedPress の METAFILE > WMF > WMFC > EMF、ENHMETA の包み) と EMF・WMF を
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
