// =================================================================================================
// 【追加 0.9371】一太郎の読み取りのうち、rust/kernels (WebAssembly) に移した所を呼ぶ口 (rust/kernels/src/jtd.rs)。
// 作者の方針「速さが同等なら Rust/WebAssembly にする」(2026-12-18、スレッド「一太郎の処理を Rust/WASM に移す」)。
// 0.9371 で移したのはバイトをなめる所だけ。【変更 0.9861】一太郎 2004 以降の書式付きの本文 (jtdx.ts) は読みを全部 Rust に移し、JS は JSON を物にするだけ。
// 画面の物を作るのはこれまでどおり TypeScript (jtd-layout.ts)。
// 移す前の TypeScript は tests/unit/ref/jtd-ts.ts・jtdx-ts.ts に凍結し、tests/unit/wasm-kernels-9371.test.ts が同じ結果かを比べる。
//   0.9371 jtdB64: 図 (WMF) の DIB・図形のテクスチャを BMP の data: URL にする base64 (0.8970 までは String.fromCharCode + btoa)
//   0.9371 jtdxNormalize: 本文のブロック格納庫 (jtdx.ts の normalize)
//   0.9861 jtdxJson: 一太郎 2004 以降の書式付きの本文の読み全部 (段落・表・用紙・柱・枠・文字枠・脚注・背景・書体。jtdx.rs)。0.9371 の
//     jtdxSubs・jtdxDoc・jtdxSpans・jtdxTokens (書式の範囲・字句の区切りを JS に渡す口) はこの中に入れて消した
//   0.9371 jtdParse・jtdFragments: 本文の流れの字句 (jtd.ts の parse・fragments)
//   0.9891 jtdPic・jtdGci・jtdLinks: 埋め込みの画像 (JPEG・PNG・GIF・DIB)・JSSnapShot32 の画像と文字・図の SVG・埋め込みと枠の組 (jtd_pic.rs)
// 画面に触らない。
// =================================================================================================
import { takeResult, withKernels } from '../common/kernels';
import { JTD_DRAW_SIDE, JTD_FRAMES, JTD_IMAGE_PIXELS, JTD_SNAPSHOT_RECORDS } from '../common/limits';   // 【追加 0.9891】
import type { JtdToken } from './jtd';

const ascii = new TextDecoder('latin1');   // base64 の文字は ASCII だけ (windows-1252 でも同じ)
// 【追加 0.9371】字句の字 (UTF-16)。Rust の側で使えない符号は U+FFFD にしてあるので、整った UTF-16 だけが来る。先頭の U+FEFF も字として残す
const utf16 = new TextDecoder('utf-16le', { ignoreBOM: true });

/** 【追加 0.9371】data を base64 にする。bmp なら前に BMP の頭 (14 バイト、中身の位置は 14 + head) を付ける */
export function jtdB64(data: Uint8Array, bmp = false, head = 0): string {
  return withKernels((k, put) => {
    const d = put(data);
    const n = k.b64(d.ptr, d.len, bmp ? 1 : 0, head) >>> 0;
    const s = ascii.decode(new Uint8Array(k.memory.buffer, k.result_ptr() >>> 0, n));
    k.result_clear();
    return s;
  });
}

/** 【追加 0.9371】normalize: Jtd.parse にそのまま渡せる一続きの DocumentText。ブロック格納庫として読めなければ b をそのまま返す */
export function jtdxNormalize(b: Uint8Array): Uint8Array {
  return withKernels((k, put) => { const d = put(b); return k.jtdx_normalize(d.ptr, d.len) === 0 ? takeResult(k) : null; }) ?? b;
}

const utf8 = new TextDecoder('utf-8');
/** 【追加 0.9861】一太郎 2004 以降の書式付きの本文を rust/kernels (jtdx.rs の jtdx_json) で読み、JSON の物を返す。読めなければ null。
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

/** 【追加 0.9371】Jtd.parse の字句。kind ごとの値は jtd.ts の JtdToken と同じ */
export function jtdParse(data: Uint8Array, scan: number): JtdToken[] {
  const r = withKernels((k, put) => { const d = put(data); k.jtd_parse(d.ptr, d.len, scan); return takeResult(k); });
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

/** 【追加 0.9371】OLE 複合文書でない一太郎文書の本文の断片 (jtd.ts の fragments) */
export function jtdFragments(data: Uint8Array): Uint8Array[] {
  const r = withKernels((k, put) => { const d = put(data); k.jtd_fragments(d.ptr, d.len); return takeResult(k); });
  const v = new DataView(r.buffer, r.byteOffset, r.byteLength), out: Uint8Array[] = [];
  for (let o = 0; o + 16 <= r.length; o += 16) out.push(data.subarray(v.getFloat64(o, true), v.getFloat64(o + 8, true)));
  return out;
}

/** 【追加 0.9891】埋め込みの画像・JSSnapShot32 (jtd_pic.rs の jtd_pic)。kind 1 JPEG・2 画像・3 DIB・4 JSSnapShot32。読めなければ null、読めれば結果のバイト列 */
export function jtdPic(kind: number, data: Uint8Array): Uint8Array | null {
  return withKernels((k, put) => { const d = put(data); return k.jtd_pic(kind, d.ptr, d.len, JTD_IMAGE_PIXELS, JTD_SNAPSHOT_RECORDS) === 1 ? takeResult(k) : null; });
}
/** 【追加 0.9891】JSSnapShot32 の線・図形・文字の SVG (jtd_pic.rs の jtd_gci)。描けなければ null。0.9861 までの TypeScript で範囲の外の読みの例外になった入力は同じ例外 */
export function jtdGci(data: Uint8Array): unknown {
  const [s, r] = withKernels((k, put) => { const d = put(data); const s = k.jtd_gci(d.ptr, d.len, JTD_DRAW_SIDE); return [s, s === 1 ? takeResult(k) : null] as const; });
  if (s === 2) throw new RangeError('Offset is outside the bounds of the DataView');
  return r ? JSON.parse(utf8.decode(r)) : null;
}
/** 【追加 0.9891】/EmbeddingInfo と /Frame から埋め込みと枠の組 (jtd_pic.rs の jtd_links)。[埋め込みの番号, 枠の番号, x, y, 幅, 高さ, 図形か] の並び。読めなければ null */
export function jtdLinks(info: Uint8Array, frame: Uint8Array): [number, number, number, number, number, number, boolean | null][] | null {
  const r = withKernels((k, put) => { const a = put(info), b = put(frame); return k.jtd_links(a.ptr, a.len, b.ptr, b.len, JTD_FRAMES) === 1 ? takeResult(k) : null; });
  return r ? JSON.parse(utf8.decode(r)) : null;
}
