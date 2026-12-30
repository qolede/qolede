// 【追加 0.9711】同梱の部品 (src/vendor の *.b64.txt・src/vendor/packs の *.b64) を作る・読む所を 1 つにまとめた。
// 作者の決定 (2026-12-19、報告 wasm-encoding-9471/埋め込みの符号化の比較_9471.md): 本体の画面で広げる部品は gzip から Brotli に替える。
//   ・encodePack(bytes): Brotli (品質 11・窓 16 MB) で縮め、頭 "QDBR" + 広げた後の大きさ + 広げた後の CRC-32 (数は 4 バイト LE) を付けて base64 にする (末尾に改行)。
//     広げるのは src/common/wasm/base64.ts の unpackGzipBase64 (頭で見分け、src/common/wasm/brotli.ts の WebAssembly で広げる)。
//   ・encodeGzipPack(bytes): gzip -9 + base64 (末尾に改行)。Worker の中で広げる部品 (occt の接続部・Draco) と Brotli の部品そのもの。
//   ・decodePack(text): どちらの形でも広げる (部品を作り直す道具が、前の中身を読むとき)。
//   node tools/pack-codec.mjs decode <部品> <出力>   /   node tools/pack-codec.mjs encode <入力> <部品>   (tools/jpfont-pack.py が使う)
// Brotli の出力は Node の zlib (Brotli 1.x) の版で変わりうるので、作り直したら npm run release の HTML の sha256 も変わる。
import fs from 'node:fs';
import zlib from 'node:zlib';
import { pathToFileURL } from 'node:url';

export const BROTLI_MAGIC = Buffer.from('QDBR', 'latin1');
const C = zlib.constants;

/** Brotli + 頭 + base64 */
export function encodePack(bytes) {
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const br = zlib.brotliCompressSync(buf, { params: { [C.BROTLI_PARAM_QUALITY]: 11, [C.BROTLI_PARAM_LGWIN]: 24, [C.BROTLI_PARAM_SIZE_HINT]: buf.length } });
  const head = Buffer.alloc(12);
  BROTLI_MAGIC.copy(head, 0);
  head.writeUInt32LE(buf.length, 4);
  head.writeUInt32LE(zlib.crc32(buf), 8);   // Brotli は中身の照合値を持たないので足す (gzip は持っている)
  const packed = Buffer.concat([head, br]);
  // 作ったものを広げ直して確かめる
  if (Buffer.compare(decodePackBytes(packed), buf) !== 0) throw new Error('pack-codec: Brotli で縮めたものが元に戻りません');
  return packed.toString('base64') + '\n';
}
/** gzip -9 + base64 */
export function encodeGzipPack(bytes) {
  return zlib.gzipSync(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength), { level: 9 }).toString('base64') + '\n';
}
/** 部品のバイト列 (base64 を解いたもの) を広げる */
export function decodePackBytes(packed) {
  if (packed.length >= 12 && packed.subarray(0, 4).equals(BROTLI_MAGIC)) {
    const out = zlib.brotliDecompressSync(packed.subarray(12));
    if (out.length !== packed.readUInt32LE(4)) throw new Error('pack-codec: 広げた大きさが頭と合いません');
    if (zlib.crc32(out) !== packed.readUInt32LE(8)) throw new Error('pack-codec: 広げた中身の CRC-32 が頭と合いません');
    return out;
  }
  if (packed[0] === 0x1f && packed[1] === 0x8b) return zlib.gunzipSync(packed);
  throw new Error('pack-codec: gzip でも Brotli でもありません');
}
/** 部品の文字 (base64) を広げる */
export function decodePack(text) {
  return decodePackBytes(Buffer.from(String(text).replace(/\s+/g, ''), 'base64'));
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const [cmd, from, to] = process.argv.slice(2);
  if (cmd === 'decode' && from && to) fs.writeFileSync(to, decodePack(fs.readFileSync(from, 'utf8')));
  else if (cmd === 'encode' && from && to) fs.writeFileSync(to, encodePack(fs.readFileSync(from)));
  else { console.error('使い方: node tools/pack-codec.mjs decode <部品> <出力> | encode <入力> <部品>'); process.exit(1); }
}
