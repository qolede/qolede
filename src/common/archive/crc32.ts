// 【追加 0.1514】CRC-32 (ZIP・gzip・PNG と同じ多項式 0xEDB88320)。ほかの分野を import しない。
// 0.1513 までは common/archive/zip (crc32)・common/zip-crypto (ZipCrypto の鍵の更新) が同じ表をそれぞれ作り、office-core/jtd/entry は PNG の
// チャンクの確かめで表を使わずに 1 ビットずつ計算していた。
// 【変更 0.1594】計算は rust/kernels (WebAssembly) の crc32_update で行う。値は同じ。 【変更 0.9952】中は OSS の crc32fast。
//   1 MB ずつ部品に写して続きを計算する (大きな中身でも部品のメモリーを大きくしない)。
//   0.1593 までの TypeScript は tests/unit/ref/crc32-ts.ts (試験 wasm-kernels-1594 が比べる)。
import { withKernels } from '../wasm/kernels';

const CHUNK = 1 << 20;

/* u8 の CRC-32 */
export function crc32(u8: Uint8Array): number {
  return crc32Next(0, u8);
}

/* 【追加 0.3471】続きの CRC-32 (prev はここまでの値。0 から始めて、前の結果を渡していく)。大きなファイルを少しずつ読むとき (common/zip-write) */
export function crc32Next(prev: number, u8: Uint8Array): number {
  return withKernels(k => {
    const n = Math.min(u8.length, CHUNK);
    const p = k.alloc(n) >>> 0;
    try {
      let c = prev >>> 0;
      for (let off = 0; off < u8.length; off += CHUNK) {
        const part = u8.subarray(off, off + CHUNK);
        new Uint8Array(k.memory.buffer, p, part.length).set(part);
        c = k.crc32_update(c, p, part.length) >>> 0;
      }
      return c;
    } finally { k.free(p, n); }
  });
}
