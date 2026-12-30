// 【追加 0.1241】base64 とバイト列の行き来、同梱部品 (gzip か Brotli + base64) の展開をまとめた所。
// 0.1240 までは 15 か所が Uint8Array.from(atob(s), c => c.charCodeAt(0)) で解いていた。1 文字ごとに関数を呼ぶので遅く、
// OCCT (4.2 MB) で約 0.36 秒かかっていた (atob + ループで約 0.02 秒、ブラウザ内蔵の Uint8Array.fromBase64 で約 0.003 秒。
// Node 22 で測定)。Uint8Array.fromBase64・toBase64 は Chrome・Edge 140 から。無いブラウザでは atob・btoa に落とす。
// 空白 (改行など) は読み飛ばす。base64 でない文字があれば、どちらの道でも例外になる。
// 【追加 0.1821】0.1241 で漏れていた 6 か所 (WordML・フラット XML の Office・OpenDocument の 3 つ・glTF の data URI) もここを使う (31 回目のレビュー F1)。

type B64Ctor = { fromBase64?: (s: string) => Uint8Array<ArrayBuffer> };   // ブラウザーの Uint8Array.fromBase64 (無ければ undefined)
type B64Proto = { toBase64?: () => string };   // ブラウザーの toBase64 (無ければ undefined)

/* base64 の文字列をバイト列にする (空白は読み飛ばす) */
export function base64ToBytes(s: string): Uint8Array<ArrayBuffer> {
  const clean = s.replace(/\s+/g, '');
  const native = (Uint8Array as unknown as B64Ctor).fromBase64;
  if (native) return native.call(Uint8Array, clean);
  const bin = atob(clean);
  const u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return u8;
}

/* バイト列を base64 の文字列にする */
export function bytesToBase64(b: Uint8Array): string {
  const native = (b as unknown as B64Proto).toBase64;
  if (native) return native.call(b);
  let out = '';
  for (let i = 0; i < b.length; i += 0x8000) out += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000) as unknown as number[]);
  return btoa(out);
}

/* 【追加 0.9711】Brotli の部品の頭 ("QDBR"・広げた後の大きさ・広げた後の CRC-32。数は 4 バイト LE で、頭は 12 バイト)。tools/pack-codec.mjs が付ける */
export const BROTLI_PACK_MAGIC = [0x51, 0x44, 0x42, 0x52];
/* 【追加 0.9711】Brotli を広げる関数 (入力は頭を外した Brotli、size・crc は広げた後の大きさと CRC-32)。本体の画面だけが src/common/wasm/brotli.ts で渡す */
type BrotliDecoder = (br: Uint8Array<ArrayBuffer>, size: number, crc: number) => Promise<Uint8Array<ArrayBuffer>>;
let brotliDecoder: BrotliDecoder | null = null;
/* 【追加 0.9711】Brotli を広げる関数を渡す (src/common/wasm/brotli.ts が読み込まれたときに呼ぶ)。
 * ここから直に import しないのは、Worker (occt・3D メッシュ) もこのファイルを使い、Worker には部品を置く HTML が無いため */
export function setBrotliDecoder(f: BrotliDecoder): void { brotliDecoder = f; }

/*
 * 【追加 0.1562】同梱部品の束 (src/vendor/packs など) を解いてバイト列にする。
 * 0.1561 までは 15 か所 (PDFium・ooxml・OCCT・web-ifc・laz-perf・JPEG XL・Draco・7z など) が同じ 1 行をそれぞれ書いていた。
 * 【変更 0.9711】名前は 0.1562 からのままだが、中身は gzip か Brotli を頭で見分ける。
 *   ・gzip (1f 8b): ブラウザ内蔵の DecompressionStream。Worker の中で読む部品 (occt の接続部・Draco) は gzip のまま。
 *   ・Brotli ("QDBR" + 大きさ + CRC-32): 本体の画面の部品。Chrome・Edge の DecompressionStream は Brotli を広げられないので、
 *     rust/brotli (brotli-decompressor) の WebAssembly で広げる (src/common/wasm/brotli.ts)。gzip より 3 割ほど小さい (HTML 約 −10 MB)。
 */
export async function unpackGzipBase64(b64: string): Promise<Uint8Array<ArrayBuffer>> {
  const packed = base64ToBytes(b64);
  if (packed.length >= 12 && BROTLI_PACK_MAGIC.every((c, i) => packed[i] === c)) {
    if (!brotliDecoder) throw new Error('Brotli の部品を広げる所が読み込まれていません (Worker の中では広げられません)。');
    const u32 = (at: number) => (packed[at] | (packed[at + 1] << 8) | (packed[at + 2] << 16) | (packed[at + 3] << 24)) >>> 0;   // at の位置の 4 バイトの整数
    return brotliDecoder(packed.subarray(12), u32(4), u32(8));
  }
  return new Uint8Array(await new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
}
