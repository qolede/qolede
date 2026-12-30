// 【追加 0.1514】CRC-32 (ZIP・gzip・PNG と同じ多項式 0xEDB88320)。ほかの分野を import しない。
// 0.1513 までは common/archive/zip (crc32)・common/zip-crypto (ZipCrypto の鍵の更新) が同じ表をそれぞれ作り、office-core/jtd/entry は PNG の
// チャンクの確かめで表を使わずに 1 ビットずつ計算していた。

let table: Uint32Array | null = null;
/** 1 バイトごとの値の表 (初めて使うときに作る) */
export function crc32Table(): Uint32Array {
  if (!table) {
    table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; table[n] = c >>> 0; }
  }
  return table;
}
/** u8 の CRC-32 */
export function crc32(u8: Uint8Array): number {
  const t = crc32Table();
  let c = 0xFFFFFFFF;
  for (let i = 0; i < u8.length; i++) c = t[(c ^ u8[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}
