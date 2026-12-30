// =================================================================================================
// 【追加 0.9711】同梱の部品を Brotli から広げる所。作者の決定 (2026-12-19、報告 wasm-encoding-9471/埋め込みの符号化の比較_9471.md):
// 同梱の部品の圧縮を gzip から Brotli に替える (窓が 16 MB と広く、よく似た Rust の wasm が並ぶ Office の部品などを畳める。
// HTML 43.3 → 32.7 MB)。Chrome・Edge の DecompressionStream は Brotli を広げられない (2026-12 時点、Firefox・Safari だけ) ので、
// rust/brotli (brotli-decompressor 6.4.2、BSD-3-Clause OR MIT) を WebAssembly にしたもので広げる。
// この部品自体は gzip + base64 (ブラウザ内蔵で広げる)。読み込まれたときに common/wasm/base64 の unpackGzipBase64 に渡す
// (本体の入口 src/entry/app-main.ts と試験の tests/unit/setup-kernels.ts が読む)。Worker では読まない (部品を置く HTML が無いため)。
// 部品 (インスタンス) は 1 回ごとに起こして捨てる (WebAssembly のメモリーは縮まないため。組み立て済みの Module は使い回す)。画面に触らない。
// =================================================================================================
import brotliWasmGz from '../../vendor/brotli/brotli.wasm.gz.b64.txt?pack';
import { setBrotliDecoder, unpackGzipBase64 } from './base64';

interface BrotliMod {   // Brotli の部品の口
  memory: WebAssembly.Memory;
  alloc(n: number): number;
  decode(n: number, size: number, crc: number): number;
  out_ptr(): number;
}

let modPromise: Promise<WebAssembly.Module> | null = null;
function brotliModule(): Promise<WebAssembly.Module> {   // Brotli の部品を組み立てたもの (1 度だけ。失敗したら次に組み立て直す)
  if (!modPromise) {
    modPromise = (async () => WebAssembly.compile(await unpackGzipBase64(await brotliWasmGz())))();
    modPromise.catch(() => { modPromise = null; });
  }
  return modPromise;
}

// decode の返す値 (rust/brotli/src/lib.rs)
const WHY: Record<number, string> = { 1: '壊れています', 2: '広げた大きさが合いません', 3: '広げるメモリーが足りません', 4: '中身の照合値 (CRC-32) が合いません' };

/* Brotli (頭を外したもの) を広げる。size・crc は広げた後の大きさと CRC-32。合わなければ失敗にする */
export async function brotliDecode(br: Uint8Array, size: number, crc: number): Promise<Uint8Array<ArrayBuffer>> {
  // 部品は小さい (約 0.2 MB) ので同期で起こす。ほかの部品の起こした回数 (WebAssembly.instantiate) に混ざらないように
  const k = new WebAssembly.Instance(await brotliModule()).exports as unknown as BrotliMod;
  const p = k.alloc(br.length) >>> 0;
  if (!p) throw new Error('同梱の部品 (Brotli) を広げるメモリーが足りません。');
  new Uint8Array(k.memory.buffer, p, br.length).set(br);
  let st: number;
  try {
    st = k.decode(br.length, size, crc | 0);
  } catch (e) {
    throw new Error('同梱の部品 (Brotli) を広げられませんでした。', { cause: e });   // 部品の中で止まった (trap)
  }
  if (st !== 0) throw new Error('同梱の部品 (Brotli) を広げられませんでした (' + (WHY[st] || st) + ')。');
  return new Uint8Array(k.memory.buffer, k.out_ptr() >>> 0, size).slice();
}

setBrotliDecoder(brotliDecode);
