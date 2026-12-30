// 【追加 0.3503】Visio 2000〜2010 の .vsd の「VisioDocument」ストリームを、ストリームの木とチャンクの並びに分ける。
// 形式は公開されていないので、libvisio (MPL-2.0) の読み方を手がかりに、同じ値を読むよう自前で書いた (コードは写していない)。
//   ・先頭 0x1A の 1 バイトが版 (6 = Visio 2000/2002、11 = 2003〜2010)。0x24 に「後書き (trailer)」ストリームへの指し。
//   ・指し (pointer) は 型 u32・(4 バイト飛ばす)・位置 u32・長さ u32・書式 u16。書式の 2 の bit が立てば中身が LZ77 風に縮めてある。
//   ・書式の上位 4 bit が 4・5・0 ならひとかたまり (blob、5 は中にさらに指しの一覧)、8・c・d ならチャンクの並び。
//   ・チャンクの頭は 型 u32・番号 u32・リスト u32・長さ u32・段 u16・不明 u8 の 19 バイト。型によって後ろに 4〜12 バイトの添え物が付く。
import { takeResult, withKernels } from '../../common/wasm/kernels';   // 【追加 0.9823】

export interface VsdChunk { type: number; id: number; level: number; data: Uint8Array; trailer: number; list: number; }   // .vsd の記録 1 つ

/*
 * 縮めたストリームをほどく (4096 バイトの輪の窓、1 バイトの印で 8 つの「そのまま / 写し」)。
 * 【変更 0.9823】rust/kernels の vsd_inflate (0.9822 までの TypeScript は tests/unit/ref/vsd-stream-ts.ts)。上限 (limit と 64 の大きい方) を超えたら RangeError
 */
export function vsdInflate(src: Uint8Array, limit: number): Uint8Array {
  return withKernels((k, put) => {
    const s = put(src);
    if (k.vsd_inflate(s.ptr, s.len, Math.min(limit, 0xFFFFFFFF) >>> 0) === 1) throw new RangeError('ほどいた大きさが上限を超えました');
    return takeResult(k);
  });
}

/* チャンクの並びを分ける (版 6・11)。【変更 0.9823】頭を読んで添え物の長さを決めるのは rust/kernels の vsd_chunks */
export function vsdChunks(u8: Uint8Array, version: number, maxChunks: number): VsdChunk[] {
  return withKernels((k, put) => {
    const s = put(u8);
    const n = k.vsd_chunks(s.ptr, s.len, version >>> 0, Math.min(maxChunks, 0xFFFFFFFF) >>> 0) >>> 0;
    const v = new Float64Array(k.memory.buffer, k.f64_ptr() >>> 0, n * 7);   // 写さずに読む (この後は部品を呼ばない)
    const out: VsdChunk[] = [];
    for (let i = 0; i < n * 7; i += 7) out.push({ type: v[i], id: v[i + 1], level: v[i + 3], list: v[i + 2], trailer: v[i + 4], data: u8.subarray(v[i + 5], v[i + 6]) });
    k.f64_free();
    return out;
  });
}

// 【削除 0.10985】VsdReader・vsdTree (ストリームの木) は rust/kernels の vsd_doc.rs に移した (0.10984 までは tests/unit/ref/visio-10985/vsd-stream.ts)
