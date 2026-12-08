// =================================================================================================
// 【追加 0.1591】計算の芯 (rust/kernels を WebAssembly にしたもの) を呼ぶ所。作者の基準「TypeScript と速さが同程度以上なら
// WebAssembly にする」(2026-12-08、reports/WASM化の再検討2_1541.md)。
// 呼ぶ側 (展開・照合値など) が同期なので、gzip にせず base64 のまま埋め込み、new WebAssembly.Module で同期に組み立てる
// (Chrome は 8 MB まで主の流れでも同期に組み立てられる。この部品は数十 KB)。
// 受け渡し: alloc でもらった受け皿に入力を置き、計算の関数を呼び、結果は result_ptr・result_len から写して result_clear で放す。
// 部品の中で止まったら (panic・メモリー不足の trap) 次は起こし直す。メモリーが 32 MB を超えて膨らんだ部品も使い終わったら捨てる
// (WebAssembly のメモリーは縮まないため)。画面に触らない。
// =================================================================================================
import kernelsWasm from '../vendor/kernels/kernels.wasm.b64.txt?raw';
import { base64ToBytes } from './base64';

export interface KernelsExports {
  memory: WebAssembly.Memory;
  alloc(n: number): number;
  free(p: number, n: number): void;
  result_ptr(): number;
  result_len(): number;
  result_clear(): void;
  consumed(): number;
  inflate_raw(input: number, inputLen: number, start: number, prefix: number, prefixLen: number, limit: number): number;
  inflate64(src: number, len: number, cap: number, deflate64: number): number;
  lh5_decode(data: number, len: number, size: number, np: number, pbit: number): number;   // 【追加 0.1592】
  lh1_decode(data: number, len: number, size: number): number;
  crc16(data: number, len: number): number;
  zipcrypto_decrypt(data: number, len: number, pw: number, pwLen: number, check0: number, check1: number): number;   // 【追加 0.1593】
  winzip_aes_ctr(key: number, keyLen: number, data: number, len: number): number;
  crc32_update(crc: number, data: number, len: number): number;   // 【追加 0.1594】
  e57_unpack(data: number, len: number, bits: number, a0: number, a1: number, nb: number): number;   // 【追加 0.1595】
  e57_acc(i: number): number;
  e57_nb(): number;
  alloc8(n: number): number;   // 【追加 0.1596】8 バイト境界の受け皿
  free8(p: number, n: number): void;
  near_init(start: number, xyz: number, empty: number, nx: number, ny: number, i0: number, j0: number, cell: number, ox: number, oy: number, oz: number): void;
  c2c(q: number, n: number, ox: number, oy: number, oz: number, maxDist: number, out: number): void;
  tin_init(pts: number, tri: number, start: number, items: number, nx: number, ny: number, x0: number, y0: number, cell: number): void;
  surface_diff(q: number, n: number, ox: number, oy: number, oz: number, flip: number, out: number): void;
  near_one(x: number, y: number, z: number, maxDist: number): number;
  tin_z(x: number, y: number): number;
  text_points(buf: number, len: number, a: number, nl: number, delim: number, cols: number, skip: number, lineNo: number, k: number, last: number, max: number): number;   // 【追加 0.1597】
  text_state(i: number): number;
  ccitt(data: number, len: number, width: number, height: number, mode: number, t4options: number, byteAlign: number): number;   // 【追加 0.1598】
  lzw(data: number, len: number, expected: number, compat: number, guard: number): void;
  jpeg_decode(data: number, len: number, maxPixels: number): number;   // 【追加 0.1599】
  jwc_read(data: number, len: number, stage: number, poolMax: number, recordsMax: number, textBytes: number): number;   // 【追加 0.1600】
}

let mod: WebAssembly.Module | null = null;
let inst: KernelsExports | null = null;

/** 【追加 0.1596】部品を新しく起こす (メモリーは別。呼んだ側が持ち、要らなくなれば捨てる = JS のごみ集めで放される) */
export function openKernels(): KernelsExports {
  mod ??= new WebAssembly.Module(base64ToBytes(kernelsWasm.trim()) as Uint8Array<ArrayBuffer>);
  return new WebAssembly.Instance(mod, {}).exports as unknown as KernelsExports;
}
function kernels(): KernelsExports {
  inst ??= openKernels();
  return inst;
}
// WebAssembly のメモリーは縮まないので、大きな中身を扱って膨らんだ部品は使い終わったら捨てる (次は起こし直す。組み立て済みなので速い)
const KEEP_BYTES = 32 << 20;

/** 受け皿に置いた入力 (ptr・len) */
export interface Placed { ptr: number; len: number }

/**
 * 部品を借りて f を呼ぶ。put(bytes) で入力を受け皿に置ける (f が終われば放す)。
 * 部品の中で止まった (trap) ときは部品を捨て、次は起こし直す。例外はそのまま呼んだ側へ。
 */
export function withKernels<T>(f: (k: KernelsExports, put: (b: Uint8Array) => Placed) => T): T {
  const k = kernels();
  const placed: Placed[] = [];
  const put = (b: Uint8Array): Placed => {
    const ptr = k.alloc8(b.length) >>> 0;   // 【変更 0.1597】8 バイト境界 (数の並びも置けるように)
    new Uint8Array(k.memory.buffer, ptr, b.length).set(b);
    const p = { ptr, len: b.length };
    placed.push(p);
    return p;
  };
  try {
    return f(k, put);
  } catch (e) {
    if (e instanceof WebAssembly.RuntimeError || e instanceof RangeError) { inst = null; placed.length = 0; }
    throw e;
  } finally {
    if (inst === k) {
      for (const p of placed) k.free8(p.ptr, p.len);
      if (k.memory.buffer.byteLength > KEEP_BYTES) inst = null;
    }
  }
}

/** 結果を JS の配列に写して、部品の側は放す */
export function takeResult(k: KernelsExports): Uint8Array {
  const p = k.result_ptr() >>> 0, n = k.result_len() >>> 0;
  const out = new Uint8Array(n);
  out.set(new Uint8Array(k.memory.buffer, p, n));
  k.result_clear();
  return out;
}
