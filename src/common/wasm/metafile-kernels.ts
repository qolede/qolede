// =================================================================================================
// 【追加 0.9771】EMF・WMF の図を SVG にする所を呼ぶ口 (rust/kernels/src/metafile.rs。一太郎・RTF・Office・DynaCAD・SXF の図が使う)。
// 作者の方針 (2026-12-18): WebAssembly で処理できない処理を除き、なるべく Rust/WebAssembly で処理する。直すときに TypeScript と
// Rust の両方を触らずに済むようにする。0.9371 までは jtd.ts の emfSvg・wmfSvg・parseEmbeddedPress と common/wmfc.ts の splitWmfc
// (TypeScript) で、読み方・SVG の文字はそのまま Rust に移した。ここは受け渡しだけで、図の読み方は持たない。
// 上限は src/common/limits.ts の台帳の値を毎回渡す (台帳は 1 か所のまま)。
// 前の TypeScript は tests/unit/ref/jtd-ts.ts・wmfc-ts.ts に凍結し、tests/unit/wasm-kernels-9771.test.ts が同じ結果かを比べる。
// 画面に触らない。
// =================================================================================================
import { JTD_PLAY_SVG_BYTES, EMF_FONT_HEIGHT, EMF_POLY_ITEMS, EMF_POLY_POINTS, EMF_RECORDS_JTD, JTD_DRAW_SIDE, JTD_IMAGE_PIXELS, METAFILE_EMF_WRAP_BYTES, METAFILE_PLAY_PARTS, METAFILE_PLAY_PIXELS, METAFILE_PLAY_RECORDS,
  METAFILE_SVG_BYTES, METAFILE_WMF_WRAP_BYTES, WMF_DIB_BYTES, WMF_EXTENT, WMF_RECORDS, WMF_SVG_PARTS } from '../limits';
import { takeResult, withKernels, type KernelsExports } from './kernels';

/* 図を SVG にしたもの (office-core/jtd/entry の MetaVector と同じ形。EMF は byteStart・byteEnd・frame も、WMF は truncated も持つ) */
export interface MetaVector { format: string; width: number; height: number; svg: string; texts: string[]; unsupportedRecords: (number | string)[];
  approximate: boolean; frame?: number[]; byteStart?: number; byteEnd?: number; truncated?: boolean; }

const utf8 = new TextDecoder();
/* 【変更 0.10731】部品に上限を渡す (一太郎の読みの部品 (jtd-kernels.ts の jtdRead) も使う) */
export const metaLimits = (k: KernelsExports) => k.meta_limits(EMF_FONT_HEIGHT, EMF_POLY_ITEMS, EMF_POLY_POINTS, JTD_DRAW_SIDE, JTD_IMAGE_PIXELS, METAFILE_EMF_WRAP_BYTES,
  METAFILE_WMF_WRAP_BYTES, WMF_DIB_BYTES, WMF_EXTENT, WMF_RECORDS, WMF_SVG_PARTS, EMF_RECORDS_JTD,
  METAFILE_PLAY_RECORDS, METAFILE_PLAY_PARTS, METAFILE_PLAY_PIXELS, JTD_PLAY_SVG_BYTES);   // 【変更 0.12471】後ろの 4 つを足した

/*
 * 部品の答え (0 = 描けない、1 = 描けた、2 = 0.9371 までの TypeScript では範囲の外の読みで例外になった入力) を図の値にする。
 * wants (1 = WMF、2 = 一太郎の埋め込みの図) なら、中身を写す前に先頭と長さだけで読む見込みを部品に聞く (合わない大きな流れを写さない)。
 * 結果の置き場は [SVG][JSON][JSON の長さ]。SVG は部品のメモリーから直に文字にする (大きな画像の入った図で写しを減らす)
 */
function vector(run: (k: KernelsExports, ptr: number, len: number) => number, b: Uint8Array, wants = 0): MetaVector | null {
  const r = withKernels((k, put) => {
    metaLimits(k);
    if (wants) { const h = put(b.subarray(0, 80)); if (!k.meta_wants(wants, h.ptr, h.len, b.length)) return 0; }
    const d = put(b);
    const s = run(k, d.ptr, d.len);
    if (s !== 1) return s;
    const p = k.result_ptr() >>> 0, n = k.result_len() >>> 0;
    const v = metaVectorOf(new Uint8Array(k.memory.buffer, p, n));
    k.result_clear();
    return v;
  });
  if (r === 0) return null;
  if (r === 2) throw new RangeError('Offset is outside the bounds of the DataView');   // 0.9371 までと同じ (呼ぶ側の try が受ける)
  return r as MetaVector;
}
/* 【変更 0.10731】結果の置き場 [SVG][JSON][JSON の長さ] を図の値にする (一太郎の読みの部品 (jtd-kernels.ts の jtdRead) も使う) */
export function metaVectorOf(mem: Uint8Array): MetaVector {
  const n = mem.length, jn = new DataView(mem.buffer, mem.byteOffset + n - 4, 4).getUint32(0, true);
  const head = JSON.parse(utf8.decode(mem.subarray(n - 4 - jn, n - 4))) as Record<string, unknown>, svg = utf8.decode(mem.subarray(0, n - 4 - jn));
  const out: Record<string, unknown> = {};   // 値の並びは 0.9371 までと同じ (svg は texts の後)
  for (const key of Object.keys(head)) { out[key] = head[key]; if (key === 'texts') out.svg = svg; }
  return out as unknown as MetaVector;
}

/* EMF そのもの (b の start から length バイト) を SVG にする。maxRecords: 命令の数の上限。more: 一太郎の図形では使わない命令も描く */
export function emfSvgK(b: Uint8Array, start: number, length: number, maxRecords: number, more: boolean): MetaVector | null {
  return vector((k, p, n) => k.meta_emf(p, n, start, length, maxRecords, more ? 1 : 0), b);
}
/* "METAFILE" の包装 (48 バイト) に入った WMF を SVG にする */
export function wmfSvgK(b: Uint8Array): MetaVector | null { return vector((k, p, n) => k.meta_wmf(p, n), b, 1); }
/* 一太郎の \x03EmbeddedPress (METAFILE > WMF > WMFC > EMF、ENHMETA の包み) を SVG にする */
export function pressSvgK(b: Uint8Array): MetaVector | null { return vector((k, p, n) => k.meta_press(p, n), b, 2); }

/* WMF (頭 18 バイト + 命令) から EMF を包んだ注釈 (WMFC) を取り出す。emf は注釈をつないだ EMF、wmf は注釈を外した WMF */
export function splitWmfcK(b: Uint8Array): { emf: Uint8Array | null; wmf: Uint8Array } {
  const [changed, r] = withKernels((k, put) => { const d = put(b); const c = k.wmfc_split(d.ptr, d.len); return [c, takeResult(k)] as const; });
  const n = new DataView(r.buffer, r.byteOffset, 4).getUint32(0, true);
  const emf = n === 0xffffffff ? null : r.subarray(4, 4 + n);
  return { emf, wmf: changed ? r.subarray(n === 0xffffffff ? 4 : 4 + n) : b };
}

/* 【追加 0.12401】単体の EMF・WMF のファイルを SVG にした結果。svg は UTF-8 のバイト (Blob にするだけなので文字にしない) */
export interface MetaPlayed { svg: Uint8Array; kind: string; width: number; height: number; desc: string; records: number; parts: number; cut: boolean; glyphs: boolean; skipped: number[]; }
/* 単体の EMF・WMF・EMF+ を SVG にする (rust/kernels/src/image/metafile_play.rs)。EMF・WMF でない・描く物が無いときは null */
export function playMetafile(b: Uint8Array): MetaPlayed | null {
  return withKernels((k, put) => {
    const d = put(b);
    if (!k.meta_play(d.ptr, d.len, METAFILE_PLAY_RECORDS, METAFILE_PLAY_PARTS, METAFILE_PLAY_PIXELS, METAFILE_SVG_BYTES)) return null;
    const r = takeResult(k), n = r.length, jn = new DataView(r.buffer, r.byteOffset + n - 4, 4).getUint32(0, true);
    return { ...JSON.parse(utf8.decode(r.subarray(n - 4 - jn, n - 4))) as Omit<MetaPlayed, 'svg'>, svg: r.subarray(0, n - 4 - jn) };
  });
}
