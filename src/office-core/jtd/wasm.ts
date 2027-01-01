// =================================================================================================
// 【追加 0.9371】一太郎の読み取りのうち、rust/kernels (WebAssembly) に移した所を呼ぶ口 (rust/kernels/src/jtd.rs)。
// 作者の方針「速さが同等なら Rust/WebAssembly にする」(2026-12-18、スレッド「一太郎の処理を Rust/WASM に移す」)。
// 0.9371 で移したのはバイトをなめる所だけ。【変更 0.9861】一太郎 2004 以降の書式付きの本文 (jtdx.ts) は読みを全部 Rust に移し、JS は JSON を物にするだけ。
// 画面の物を作るのはこれまでどおり TypeScript (office-core/jtd/layout.ts)。
// 移す前の TypeScript は tests/unit/ref/jtd-ts.ts・jtdx-ts.ts に凍結し、tests/unit/wasm-kernels-9371.test.ts が同じ結果かを比べる。
//   0.9371 jtdB64: 図 (WMF) の DIB・図形のテクスチャを BMP の data: URL にする base64 (0.8970 までは String.fromCharCode + btoa)
//   0.9371 jtdxNormalize: 本文のブロック格納庫 (jtdx.ts の normalize)
//   0.9861 jtdxJson: 一太郎 2004 以降の書式付きの本文の読み全部 (段落・表・用紙・柱・枠・文字枠・脚注・背景・書体。jtdx.rs)。0.9371 の
//     jtdxSubs・jtdxDoc・jtdxSpans・jtdxTokens (書式の範囲・字句の区切りを JS に渡す口) はこの中に入れて消した
//   0.9371 jtdParse・jtdFragments: 本文の流れの字句 (office-core/jtd/entry.ts の parse・fragments)
//   0.9891 jtdPic・jtdGci・jtdLinks (0.10731 jtdLinkMatch): 埋め込みの画像 (JPEG・PNG・GIF・DIB)・JSSnapShot32 の画像と文字・図の SVG・埋め込みと枠の組 (jtd/pic.rs)
//   0.10731 jtdRead: 文書 1 枚の読みの段取り (office-core/jtd/read.ts の readJtd の読む順・図の見分けの順・図形と画像の置き場・数え・注意書き。jtd/read.rs)
//   0.10652 jtdSheets: シート (複数の文書) の並び (office-core/jtd/read.ts の readJtdSheets・sheetsByInfo。jtd/sheets.rs)
//   0.10651 jtdFigures・jtdFrameFigures: 図形 (/FigureData の FDMVector) の SVG と枠に結ぶ所 (office-core/jtd/figure.ts の figures・frameFigures。jtd/fig.rs)
//   0.10611 jtdParagraphs・jtdLayoutBoxes: 字句を段落・表・改ページ・画像の参照の組 (blocks) にする所と枠の文字 (office-core/jtd/entry.ts の paragraphs・layoutBoxes。jtd/blocks.rs)
// 画面に触らない。
// =================================================================================================
import { openKernels, takeResult, withKernels, type KernelsExports } from '../../common/wasm/kernels';
import { metaLimits, metaVectorOf } from '../../common/wasm/metafile-wasm';   // 【追加 0.10731】
import { JTD_DRAW_SIDE, JTD_FIGURES, JTD_FIGURE_CMDS, JTD_FIGURE_DEPTH, JTD_FIGURE_SIDE, JTD_FIGURE_SVG_CHARS, JTD_FRAMES, JTD_IMAGE_PIXELS, JTD_LAYOUT_BOXES, JTD_SNAPSHOT_RECORDS, JTD_TEXTURE_PIXELS, PARA_HEAD_SCAN } from '../../common/limits';   // 【追加 0.9891】(0.10611 JTD_LAYOUT_BOXES・PARA_HEAD_SCAN、0.10651 図形の上限)
import type { JtdBlock, JtdBox, JtdImage, JtdToken, JtdVector } from './entry';

const ascii = new TextDecoder('latin1');   // base64 の文字は ASCII だけ (windows-1252 でも同じ)
// 【追加 0.9371】字句の字 (UTF-16)。Rust の側で使えない符号は U+FFFD にしてあるので、整った UTF-16 だけが来る。先頭の U+FEFF も字として残す
const utf16 = new TextDecoder('utf-16le', { ignoreBOM: true });

/* 【追加 0.9371】data を base64 にする。bmp なら前に BMP の頭 (14 バイト、中身の位置は 14 + head) を付ける */
export function jtdB64(data: Uint8Array, bmp = false, head = 0): string {
  return withKernels((k, put) => {
    const d = put(data);
    const n = k.b64(d.ptr, d.len, bmp ? 1 : 0, head) >>> 0;
    const s = ascii.decode(new Uint8Array(k.memory.buffer, k.result_ptr() >>> 0, n));
    k.result_clear();
    return s;
  });
}

/* 【追加 0.9371】normalize: Jtd.parse にそのまま渡せる一続きの DocumentText。ブロック格納庫として読めなければ b をそのまま返す */
export function jtdxNormalize(b: Uint8Array): Uint8Array {
  return withKernels((k, put) => { const d = put(b); return k.jtdx_normalize(d.ptr, d.len) === 0 ? takeResult(k) : null; }) ?? b;
}

const utf8 = new TextDecoder('utf-8');
/* 【追加 0.9861】一太郎 2004 以降の書式付きの本文を rust/kernels (jtdx.rs の jtdx_json) で読み、JSON の物を返す。読めなければ null。
 *  kind: 1 parseBlocks (a 本文・b LineMark)、2 pageSetup、3 headerTexts、4 frames、5 footnotes、6 background、7 textBoxes (a 文字・b 見た目・c 枠)、8 fonts。
 *  null・undefined は空のバイト列として渡す (どの読み方も空と同じに扱う) */
export function jtdxJson(kind: number, a: Uint8Array | null | undefined, b?: Uint8Array | null, c?: Uint8Array | null): unknown {
  const e = new Uint8Array(0);
  const r = withKernels((k, put) => {
    const x = put(a ?? e), y = put(b ?? e), z = put(c ?? e);
    return k.jtdx_json(kind, x.ptr, x.len, y.ptr, y.len, z.ptr, z.len) === 1 ? takeResult(k) : null;
  });
  return r ? JSON.parse(utf8.decode(r)) : null;
}

/* 【追加 0.9371】Jtd.parse の字句。kind ごとの値は jtd.ts の JtdToken と同じ */
export function jtdParse(data: Uint8Array, scan: number): JtdToken[] {
  return tokensOf(withKernels((k, put) => { const d = put(data); k.jtd_parse(d.ptr, d.len, scan); return takeResult(k); }));
}
/* 【変更 0.10731】jtd_parse の結果の形 (字句の数 n、字の数 m、字句ごとに u32 の 4 つ組、字 (u16 LE) × m) を字句にする (jtdRead も使う) */
function tokensOf(r: Uint8Array): JtdToken[] {
  const w = new Uint32Array(r.buffer, r.byteOffset, r.byteLength >> 2);
  const n = w[0], t = w[1], base = 8 + n * 16;
  const all = utf16.decode(r.subarray(base, base + t * 2));
  const out: JtdToken[] = [];
  for (let i = 0; i < n; i++) {
    const q = 2 + i * 4, kind = w[q], a = w[q + 1], b = w[q + 2], c = w[q + 3];
    if (kind === 0) out.push({ kind: 'text', text: all.substring(a, a + b) });
    else if (kind === 1) out.push({ kind: 'inline', selector: a, text: all.substring(b, b + c) });
    else if (kind === 2) out.push({ kind: 'skipped', selector: a, text: all.substring(b, b + c) });
    else if (kind === 3) out.push({ kind: 'ctrl', code: a });
    else if (kind === 4) out.push({ kind: 'cell' });
    else out.push({ kind: 'imageAnchor', frameRef: a, byteStart: b });
  }
  return out;
}

/* 【追加 0.9371】OLE 複合文書でない一太郎文書の本文の断片 (jtd.ts の fragments) */
export function jtdFragments(data: Uint8Array): Uint8Array[] {
  const r = withKernels((k, put) => { const d = put(data); k.jtd_fragments(d.ptr, d.len); return takeResult(k); });
  const v = new DataView(r.buffer, r.byteOffset, r.byteLength), out: Uint8Array[] = [];
  for (let o = 0; o + 16 <= r.length; o += 16) out.push(data.subarray(v.getFloat64(o, true), v.getFloat64(o + 8, true)));
  return out;
}

/* 【追加 0.9891】埋め込みの画像・JSSnapShot32 (jtd_pic.rs の jtd_pic)。kind 1 JPEG・2 画像・3 DIB・4 JSSnapShot32。読めなければ null、読めれば結果のバイト列 */
export function jtdPic(kind: number, data: Uint8Array): Uint8Array | null {
  return withKernels((k, put) => { const d = put(data); return k.jtd_pic(kind, d.ptr, d.len, JTD_IMAGE_PIXELS, JTD_SNAPSHOT_RECORDS) === 1 ? takeResult(k) : null; });
}
/* 【追加 0.9891】JSSnapShot32 の線・図形・文字の SVG (jtd_pic.rs の jtd_gci)。描けなければ null。0.9861 までの TypeScript で範囲の外の読みの例外になった入力は同じ例外 */
export function jtdGci(data: Uint8Array): unknown {
  const [s, r] = withKernels((k, put) => { const d = put(data); const s = k.jtd_gci(d.ptr, d.len, JTD_DRAW_SIDE); return [s, s === 1 ? takeResult(k) : null] as const; });
  if (s === 2) throw new RangeError('Offset is outside the bounds of the DataView');
  return r ? JSON.parse(utf8.decode(r)) : null;
}
/* 【変更 0.10731】/EmbeddingInfo と /Frame の組と本文の目印を結ぶ (jtd_read.rs の jtd_link_match。0.9891〜0.10652 の jtdLinks は組を返すだけだった)。
 *  images・vectors は埋め込みの番号 (無ければ undefined)、anchors は本文の目印の [frameRef, byteStart]。
 *  結果は [0 画像・1 図, 何番目, index, frameRef, x, y, width, height, anchorByte] の並び。組が読めなければ null */
export function jtdLinkMatch(info: Uint8Array, frame: Uint8Array, images: (number | undefined)[], vectors: (number | undefined)[], anchors: [number, number][]): number[][] | null {
  const nums = [images.length, ...images.map(n => n ?? NaN), vectors.length, ...vectors.map(n => n ?? NaN), anchors.length, ...anchors.flat()];
  const r = withKernels((k, put) => { const a = put(info), b = put(frame), c = put(new Uint8Array(new Float64Array(nums).buffer)); return k.jtd_link_match(a.ptr, a.len, b.ptr, b.len, JTD_FRAMES, c.ptr, c.len) === 1 ? takeResult(k) : null; });
  return r ? JSON.parse(utf8.decode(r)) : null;
}

/* 【追加 0.10611】字句を本文の並び (blocks) にする (jtd_blocks.rs の jtd_paragraphs)。字句は jtd_parse の結果と同じ形にして渡す。
 *  文字は渡した字句の文字から切り出し、画像の参照の組 (anchors) は渡した字句の物を指す (本文の参照の一覧と同じ物) */
export function jtdParagraphs(tokens: JtdToken[]): JtdBlock[] {
  let m = 0;
  for (const t of tokens) if (t.kind === 'text' || t.kind === 'inline' || t.kind === 'skipped') m += (t.text || '').length;
  const buf = new ArrayBuffer(8 + tokens.length * 16 + m * 2), w = new Uint32Array(buf, 0, 2 + tokens.length * 4), u = new Uint16Array(buf, 8 + tokens.length * 16, m);
  w[0] = tokens.length; w[1] = m;
  let p = 0;
  const put = (s: string | undefined) => { const at = p; s = s || ''; for (let i = 0; i < s.length; i++) u[p++] = s.charCodeAt(i); return [at, s.length]; };   // 文字を置いて、位置と長さを返す
  tokens.forEach((t, i) => {
    const q = 2 + i * 4;
    if (t.kind === 'text') { const [a, n] = put(t.text); w[q + 1] = a; w[q + 2] = n; }
    else if (t.kind === 'inline' || t.kind === 'skipped') { w[q] = t.kind === 'inline' ? 1 : 2; w[q + 1] = t.selector ?? 0; const [a, n] = put(t.text); w[q + 2] = a; w[q + 3] = n; }
    else if (t.kind === 'ctrl') { w[q] = 3; w[q + 1] = t.code ?? 0; }
    else if (t.kind === 'cell') w[q] = 4;
    else { w[q] = 5; w[q + 1] = t.frameRef ?? 0; w[q + 2] = t.byteStart ?? 0; }
  });
  const r = withKernels((k, put2) => { const d = put2(new Uint8Array(buf)); return k.jtd_paragraphs(d.ptr, d.len) === 1 ? takeResult(k) : null; });
  return r ? blocksOf(r, tokens) : [];
}
/* 【変更 0.10731】jtd_blocks.rs の put_blocks の並びを物にする。文字は字句の文字から切り出し、画像の参照は字句の物を指す (jtdRead も使う) */
function blocksOf(r: Uint8Array, tokens: JtdToken[]): JtdBlock[] {
  const v = new Uint32Array(r.buffer, r.byteOffset, r.byteLength >> 2);
  let at = 0;
  const blocks = (): JtdBlock[] => {   // 並びからブロックを組み立てる
    const out: JtdBlock[] = [];
    for (let n = v[at++]; n > 0; n--) {
      const kind = v[at++];
      if (kind === 0) {
        const items: { text?: string; base?: string; rt?: string }[] = [];
        for (let m = v[at++]; m > 0; m--) {
          const ik = v[at++], ti = v[at++], t = tokens[ti];
          if (ik === 0) { const s0 = v[at++], l = v[at++]; items.push({ text: (t.text || '').substring(s0, s0 + l) }); }
          else if (ik === 1) items.push({ text: t.text });
          else items.push({ base: t.text, rt: tokens[ti + 1].text });
        }
        out.push({ items });
      } else if (kind === 1) out.push({ page: true });
      else if (kind === 2) {
        const rows: JtdBlock[][][] = [];
        for (let rn = v[at++]; rn > 0; rn--) { const row: JtdBlock[][] = []; for (let cn = v[at++]; cn > 0; cn--) row.push(blocks()); rows.push(row); }
        out.push({ rows });
      } else {
        const anchors: JtdToken[] = [];
        for (let m = v[at++]; m > 0; m--) anchors.push(tokens[v[at++]]);
        out.push({ anchors });
      }
    }
    return out;
  };
  return blocks();
}
/* 【追加 0.10611】枠 (LayoutBoxText) の中の文字 (jtd_blocks.rs の jtd_layout_boxes)。画像の参照は字句の物 ({ kind, frameRef, byteStart }) */
export function jtdLayoutBoxes(data: Uint8Array): JtdBox[] {
  const r = withKernels((k, put) => { const d = put(data); return k.jtd_layout_boxes(d.ptr, d.len, PARA_HEAD_SCAN, JTD_LAYOUT_BOXES) === 1 ? takeResult(k) : null; });
  return r ? JSON.parse(utf8.decode(r)) : [];
}

// 【追加 0.12581】図形の格納庫 1 つ: [layout_data の番号 (main_data は null), FDMVector, FDMBitmap, FDMIndex (頁ごとの図形の数と位置。無いこともある)]
export type JtdFigStore = [number | null, Uint8Array, Uint8Array | null, (Uint8Array | null)?];
// 【追加 0.10651】図形の上限 (jtd_fig.rs の Lim の順)
const FIG_LIMITS = new Uint8Array(new Uint32Array([JTD_FIGURES, JTD_FIGURE_CMDS, JTD_FIGURE_DEPTH, JTD_FIGURE_SIDE, JTD_FIGURE_SVG_CHARS, JTD_TEXTURE_PIXELS]).buffer);
/* 【追加 0.10651】FDMVector の図形を並びの順に SVG にする (jtd_fig.rs の jtd_figures)。bm: 同じ格納庫の FDMBitmap (テクスチャ) */
export function jtdFigures(data: Uint8Array, bm: Uint8Array | null | undefined): { w: number; h: number; svg: string; alt: [number, number, string] | null }[] {
  const r = withKernels((k, put) => { const d = put(data), b = put(bm || new Uint8Array(0)), l = put(FIG_LIMITS); k.jtd_figures(d.ptr, d.len, b.ptr, b.len, l.ptr); return takeResult(k); });
  return JSON.parse(utf8.decode(r));
}
/* 【追加 0.18201】/FigureData/ExpandData の図形を用紙ごとの SVG の中身にする (jtd_fig.rs の jtd_expand_figures)。[用紙 (0 始まり), 中身] の並び */
export function jtdExpandFigures(data: Uint8Array, index: Uint8Array, main: Uint8Array | null): [number, string][] {
  const r = withKernels((k, put) => { const d = put(data), i = put(index), m = put(main || new Uint8Array(0)), l = put(FIG_LIMITS); k.jtd_expand_figures(d.ptr, d.len, i.ptr, i.len, m.ptr, m.len, l.ptr); return takeResult(k); });
  return JSON.parse(utf8.decode(r));
}
/* 【追加 0.10651】種類 4 の枠に図形を結ぶ (jtd_fig.rs の jtd_frame_figures)。frames は枠ごとに [kind, item, id, w, h]、
 *  stores は FDMVector ごとに [layout_data の番号 (main_data は null), FDMVector, FDMBitmap]、boxAnchors は文字枠ごとに [文字枠の番号, 目印の枠の番号]。
 *  結果は [枠の番号 (frames の何番目), svg, layout] の並び */
export function jtdFrameFigures(frames: [number, number, number, number, number][], stores: [number | null, Uint8Array, Uint8Array | null][], boxAnchors: [number, number[]][]): [number, string, number | null][] {
  const nums: number[] = [frames.length, ...frames.flat(), stores.length];
  let size = 0;
  for (const [layout, vec, bm] of stores) { nums.push(layout === null ? 0 : 1, layout ?? 0, vec.length, bm ? bm.length : 0); size += vec.length + (bm ? bm.length : 0); }
  nums.push(boxAnchors.length);
  for (const [layout, ids] of boxAnchors) nums.push(layout, ids.length, ...ids);
  const data = new Uint8Array(size);
  let p = 0;
  for (const [, vec, bm] of stores) { data.set(vec, p); p += vec.length; if (bm) { data.set(bm, p); p += bm.length; } }
  const r = withKernels((k, put) => { const n = put(new Uint8Array(new Float64Array(nums).buffer)), d = put(data), l = put(FIG_LIMITS); k.jtd_frame_figures(n.ptr, n.len, d.ptr, d.len, l.ptr); return takeResult(k); });
  return JSON.parse(utf8.decode(r));
}

/* 【追加 0.10652】シートの並び (jtd_sheets.rs の jtd_sheets)。dirs は /ObjectSheets/DocSheet の子の名前と、その下に /DocumentText があるか。
 *  結果の dir は dirs の何番目か (名前は呼ぶ側が入れる)。シートが 1 枚・無ければ null */
export function jtdSheets(info: Uint8Array | null, items: Uint8Array | null, oi: Uint8Array | null, dirs: { name: string; doc: boolean }[]):
  { sheets: { name: string; dir?: number; bytes: null; root?: boolean; ole?: boolean; app?: string }[]; active: number } | null {
  let size = 4;
  for (const d of dirs) size += 8 + d.name.length * 2;
  const buf = new Uint8Array(size), v = new DataView(buf.buffer);
  v.setUint32(0, dirs.length, true);
  let p = 4;
  for (const d of dirs) {
    v.setUint32(p, d.doc ? 1 : 0, true); v.setUint32(p + 4, d.name.length, true); p += 8;
    for (let i = 0; i < d.name.length; i++, p += 2) v.setUint16(p, d.name.charCodeAt(i), true);
  }
  const e = new Uint8Array(0), has = (info ? 1 : 0) | (items ? 2 : 0) | (oi ? 4 : 0);
  const r = withKernels((k, put) => { const a = put(info ?? e), b = put(items ?? e), c = put(oi ?? e), d = put(buf); k.jtd_sheets(a.ptr, a.len, b.ptr, b.len, c.ptr, c.len, has, d.ptr, d.len); return takeResult(k); });
  return JSON.parse(utf8.decode(r));
}

/* 【変更 0.10731】JSSnapShot32 の結果 (jtd_pic の kind 4 の形) を画像 (BMP) と文字にする (jtd.ts の snapshot32 と jtdRead) */
export function snapOf(r: Uint8Array): { images: JtdImage[]; texts: { s: string; font: string | null }[] } {
  const jl = new DataView(r.buffer, r.byteOffset, r.byteLength).getUint32(r.length - 4, true);
  const j = JSON.parse(utf8.decode(r.subarray(0, jl))) as { i: [number, number, number, number][]; t: [string, string | null][] };
  const images: JtdImage[] = j.i.map(([width, height, o, n]) => ({ width, height, data: r.slice(jl + o, jl + o + n), mime: 'image/bmp' }));
  return { images, texts: j.t.map(([s, font]) => ({ s, font })) };
}

/* 【追加 0.10731】jtdRead の流れ (readJtd の引数)。無いものは null・undefined */
export interface JtdReadInput {
  body: Uint8Array | null; fragments: boolean; boxText?: Uint8Array | null; info?: Uint8Array | null; frame?: Uint8Array | null; box?: Uint8Array | null;
  bg?: Uint8Array | null; note?: Uint8Array | null; view?: Uint8Array | null; font?: Uint8Array | null; header?: Uint8Array | null; lineMark?: Uint8Array | null; pageMark?: Uint8Array | null;   // 【追加 0.12201】pageMark: 用紙ごとの行の番号
  embeds: number[]; presses: number[];   // 埋め込みと図の番号 (渡した順)
}
/* 図 1 つの結果 (jtd_read_press) */
export type JtdPressResult = { vector: JtdVector } | { image: JtdImage } | { snap: { images: JtdImage[] | null; vector: JtdVector | null; texts: { s: string; font: string | null }[] | null } } | null;
/* 図形 1 つ (jtd_read_figs): [svg, 枠の番号, x, y, w, h, fixed, 幅, 高さ, 置き方 (1 本文の位置・2 文字枠の中・0 末尾の一覧), 目印の位置] */
export type JtdFigRow = [string, number, number, number, number, number, boolean, number, number, number, number];
/* 段取りの終わり (jtd_read_end) */
export interface JtdReadEnd { boxed: number[][]; place: number[][]; warnings: string[]; stats: Record<string, number>; anchors: number[] }

/*
 * 【追加 0.10731】一太郎の文書 1 枚の読みの段取りを rust/kernels (jtd_read.rs) で行う。部品は 1 枚ごとに借りる (読みの途中の状態を部品の中に置く。終わったら小さいものは次に使い回す)。
 * begin の後に、返った順で埋め込み (embed)・図 (press) を 1 つずつ渡し、図形 (figs)、終わり (end) を呼ぶ。本文が無ければ { error }
 */
let idle: KernelsExports | null = null;   // 使い終えた部品 (小さいものだけ次の 1 枚に使い回す。起こすのに約 1 ms かかるので)
const release = (k: KernelsExports) => { if (k.memory.buffer.byteLength <= 32 << 20) idle = k; };   // 使い終えた部品を次に回す (32 MB までのとき)
export function jtdRead(x: JtdReadInput) {   // 一太郎の文書 1 枚の読みを始める
  const k = idle ?? openKernels();
  idle = null;
  metaLimits(k);
  const put = (b: Uint8Array) => { const ptr = k.alloc8(b.length) >>> 0; new Uint8Array(k.memory.buffer, ptr, b.length).set(b); return { ptr, len: b.length }; };   // バイト列を部品のメモリーに置く
  const call = <T>(ins: Uint8Array[], f: (p: { ptr: number; len: number }[]) => T): T => {
    const ps = ins.map(put);
    try { return f(ps); } finally { for (const p of ps) k.free8(p.ptr, p.len); }
  };
  const streams = [x.body, x.boxText, x.info, x.frame, x.box, x.bg, x.note, x.view, x.font, x.header, x.lineMark, x.pageMark];
  const cfg = [x.fragments ? 1 : 0, PARA_HEAD_SCAN, JTD_LAYOUT_BOXES, JTD_IMAGE_PIXELS, JTD_SNAPSHOT_RECORDS, JTD_DRAW_SIDE, JTD_FRAMES,
    ...streams.map(b => (b ? b.length : -1)), x.embeds.length, ...x.embeds, x.presses.length, ...x.presses];
  let size = 0;
  for (const b of streams) if (b) size += b.length;
  const data = new Uint8Array(size);
  let p = 0;
  for (const b of streams) if (b) { data.set(b, p); p += b.length; }
  const [code, r] = call([new Uint8Array(new Float64Array(cfg).buffer), data], ([c, d]) => { const code = k.jtd_read_begin(c.ptr, c.len, d.ptr, d.len); return [code, takeResult(k)] as const; });
  if (code === 1) { release(k); return { error: utf8.decode(r) }; }
  const w = new DataView(r.buffer, r.byteOffset, r.byteLength);
  let at = 0;
  const u32 = () => { const v = w.getUint32(at, true); at += 4; return v; };   // 次の 4 バイトの整数
  const list = () => { const out: number[] = []; for (let n = u32(); n > 0; n--) out.push(u32()); return out; };   // 数の並びを取り出す (頭に数)
  const embedOrder = list(), pressOrder = list();
  const tl = u32(), tokens = tokensOf(r.slice(at, at + tl)); at += tl;
  const bl = u32(), blocks = blocksOf(r.slice(at, at + bl), tokens); at += bl;
  const j = JSON.parse(utf8.decode(r.subarray(at))) as { formatted: unknown; boxes: JtdBox[] };
  const words = (b: Uint8Array, n: number) => { const d = new DataView(b.buffer, b.byteOffset, b.byteLength); return Array.from({ length: n }, (_, i) => d.getUint32(i * 4, true)); };   // バイト列を n 個の 4 バイトの整数に
  return {
    embedOrder, pressOrder, tokens, blocks, formatted: j.formatted, boxes: j.boxes,
    /* 埋め込みの Contents (b の中の画像は b から写す)。読めなければ null */
    embed(n: number, b: Uint8Array): JtdImage | null {
      const q = call([b], ([d]) => { k.jtd_read_embed(n, d.ptr, d.len); return takeResult(k); });
      const t = words(q, 1)[0];
      if (t === 2) { const v = new DataView(q.buffer, q.byteOffset); return { width: v.getFloat64(4, true), height: v.getFloat64(12, true), mime: 'image/svg+xml', data: new Uint8Array(0), svg: utf8.decode(q.subarray(20)) }; }
      if (t !== 1) return null;
      const [, kind, width, height, start, end, turn] = words(q, 7);
      const im: JtdImage = kind === 1 ? { width, height, data: b.slice(start, end), mime: 'image/jpeg' } : { width, height, mime: kind === 2 ? 'image/png' : kind === 5 ? 'image/bmp' : 'image/gif', data: b.slice(start, end) };
      if (turn) im.turn = turn;   // 【追加 0.12381】向き (右回りの角度 + 上下の裏返しなら 0x10000)
      return im;
    },
    /* 図 (\x03EmbeddedPress) */
    press(n: number, b: Uint8Array): JtdPressResult {
      const q = call([b], ([d]) => { k.jtd_read_press(n, d.ptr, d.len); return takeResult(k); });
      const t = words(q, 1)[0];
      if (t === 1) return { vector: metaVectorOf(q.subarray(4)) as JtdVector };
      if (t === 2) { const [, width, height] = words(q, 3); return { image: { width, height, data: q.slice(12), mime: 'image/bmp' } }; }
      if (t !== 3) return null;
      const [, add, kind, sl] = words(q, 4);
      const sn = snapOf(q.subarray(16, 16 + sl));
      return { snap: { images: add ? sn.images : null, vector: kind === 1 ? JSON.parse(utf8.decode(q.subarray(16 + sl))) as JtdVector : null, texts: kind === 2 ? sn.texts : null } };
    },
    /* 【追加 0.12002】埋め込み n を花子の元データから描けた。bad: press で「描けない」と数えていた */
    drawn(n: number, bad: boolean): void { k.jtd_read_drawn(n, bad ? 1 : 0); },
    /* 図形 (/FigureData の格納庫ごとに JtdFigStore)。/Frame が無ければ null */
    figs(stores: JtdFigStore[]): JtdFigRow[] | null {
      const nums: number[] = [stores.length];
      let size = 0;
      // 【変更 0.12581】格納庫ごとに FDMIndex の長さも渡す (図形を位置で結ぶ。無ければ 0)
      for (const [layout, vec, bm, ix] of stores) { nums.push(layout === null ? 0 : 1, layout ?? 0, vec.length, bm ? bm.length : 0, ix ? ix.length : 0); size += vec.length + (bm ? bm.length : 0) + (ix ? ix.length : 0); }
      const d = new Uint8Array(size);
      let o = 0;
      for (const [, vec, bm, ix] of stores) { d.set(vec, o); o += vec.length; if (bm) { d.set(bm, o); o += bm.length; } if (ix) { d.set(ix, o); o += ix.length; } }
      const q = call([new Uint8Array(new Float64Array(nums).buffer), d, FIG_LIMITS], ([a, c, l]) => { k.jtd_read_figs(a.ptr, a.len, c.ptr, c.len, l.ptr); return takeResult(k); });
      return JSON.parse(utf8.decode(q)) as JtdFigRow[] | null;
    },
    /* 終わり: 画像・図と本文の目印の結び付け・注意書き・数え */
    end(): JtdReadEnd { k.jtd_read_end(); const e = JSON.parse(utf8.decode(takeResult(k))) as JtdReadEnd; release(k); return e; },
  };
}
