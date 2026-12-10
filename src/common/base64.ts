// 【追加 0.1241】base64 とバイト列の行き来、同梱部品 (gzip + base64) の展開をまとめた所。
// 0.1240 までは 15 か所が Uint8Array.from(atob(s), c => c.charCodeAt(0)) で解いていた。1 文字ごとに関数を呼ぶので遅く、
// OCCT (4.2 MB) で約 0.36 秒かかっていた (atob + ループで約 0.02 秒、ブラウザ内蔵の Uint8Array.fromBase64 で約 0.003 秒。
// Node 22 で測定)。Uint8Array.fromBase64・toBase64 は Chrome・Edge 140 から。無いブラウザでは atob・btoa に落とす。
// 空白 (改行など) は読み飛ばす。base64 でない文字があれば、どちらの道でも例外になる。
// 【追加 0.1821】0.1241 で漏れていた 6 か所 (WordML・フラット XML の Office・OpenDocument の 3 つ・glTF の data URI) もここを使う (31 回目のレビュー F1)。

type B64Ctor = { fromBase64?: (s: string) => Uint8Array<ArrayBuffer> };
type B64Proto = { toBase64?: () => string };

/** base64 の文字列をバイト列にする (空白は読み飛ばす) */
export function base64ToBytes(s: string): Uint8Array<ArrayBuffer> {
  const clean = s.replace(/\s+/g, '');
  const native = (Uint8Array as unknown as B64Ctor).fromBase64;
  if (native) return native.call(Uint8Array, clean);
  const bin = atob(clean);
  const u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return u8;
}

/** バイト列を base64 の文字列にする */
export function bytesToBase64(b: Uint8Array): string {
  const native = (b as unknown as B64Proto).toBase64;
  if (native) return native.call(b);
  let out = '';
  for (let i = 0; i < b.length; i += 0x8000) out += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000) as unknown as number[]);
  return btoa(out);
}

/**
 * 【追加 0.1562】同梱部品の束 (gzip + base64。src/vendor/packs など) を解いてバイト列にする。ブラウザ内蔵の DecompressionStream を使う。
 * 0.1561 までは 15 か所 (PDFium・ooxml・OCCT・web-ifc・laz-perf・JPEG XL・Draco・7z など) が同じ 1 行をそれぞれ書いていた
 */
export async function unpackGzipBase64(b64: string): Promise<Uint8Array<ArrayBuffer>> {
  const gz = base64ToBytes(b64);
  return new Uint8Array(await new Response(new Blob([gz]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
}
