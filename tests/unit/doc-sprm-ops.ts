// 【追加 0.9835】試験用: Word の書式の指定 (sprm) の並び (buf の s〜e) を rust/kernels の doc_sprm_ops で指図 (4 個ずつ: 種類, a, b, c) にする。
// 0.9834 まで src/office-core/word/reader.ts にあった docSprmReader と同じ (本体は書式を当てる所ごと rust/kernels/src/office/word/fmt.rs に移った)
import { withKernels } from '../../src/common/wasm/kernels';

export function docSprmReader(mode: 0 | 1 | 3) {
  return (buf: Uint8Array, s: number, e: number): Float64Array => {
    const lo = Math.max(0, Math.min(buf.length, s)), hi = Math.max(lo, Math.min(buf.length, e));
    return withKernels((k, put) => {
      const p = put(buf.subarray(lo, hi));
      k.doc_sprm_ops(p.ptr, p.len, mode, lo);
      const out = new Float64Array(k.memory.buffer, k.f64_ptr() >>> 0, k.f64_len() >>> 0).slice(1);
      k.f64_free();
      return out;
    });
  };
}
