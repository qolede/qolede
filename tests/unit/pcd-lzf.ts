// 【追加 0.11971】試験のため: PCD の LZF を部品 (rust/kernels の pts_lzf) で展開する (壊れていれば null)
import { takeResult, withKernels } from '../../src/common/wasm/kernels';
export const pcdLzf = (src: Uint8Array, outLen: number): Uint8Array | null => withKernels((k, put) => { const p = put(src); return k.pts_lzf(p.ptr, p.len, outLen) ? null : takeResult(k); });
