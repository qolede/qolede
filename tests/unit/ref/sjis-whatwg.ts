// 【追加 0.9411】試験用: ブラウザ (WHATWG Encoding) と同じ Shift_JIS の字への変換。凍結した dm-ts.ts・sima-ts.ts が TextDecoder('shift_jis') の代わりに使う。
//   Node の TextDecoder('shift_jis') は ICU の表で、1 バイトの 0x1A・0x1C・0x7F・0x80 がブラウザと違う (0x1A → U+001C など)。
//   アプリが動くのはブラウザなので、比べる相手もブラウザと同じ字にする。2 バイトの字の表 (rust/kernels/src/sjis_jis0208.bin) は
//   wasm-kernels-9411.test.ts が Node の ICU と全部の組で同じかを、tests/regress/sjis-compare.mjs が Chrome と同じかを確かめる。
import fs from 'node:fs';
import path from 'node:path';

const raw = fs.readFileSync(path.join(__dirname, '../../../rust/kernels/src/sjis_jis0208.bin'));
export const JIS0208 = new Uint16Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));

/** WHATWG の shift_jis decoder (壊れた所は U+FFFD。ASCII の 2 バイト目は字として読み直す) */
export function sjisDecode(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length;) {
    const c = b[i++];
    if (c <= 0x80) { s += String.fromCharCode(c); continue; }
    if (c >= 0xA1 && c <= 0xDF) { s += String.fromCharCode(0xFF61 - 0xA1 + c); continue; }
    if (!((c >= 0x81 && c <= 0x9F) || (c >= 0xE0 && c <= 0xFC))) { s += '\uFFFD'; continue; }
    if (i >= b.length) { s += '\uFFFD'; break; }
    const t = b[i];
    let cp = 0;
    if ((t >= 0x40 && t <= 0x7E) || (t >= 0x80 && t <= 0xFC)) {
      const p = (c - (c < 0xA0 ? 0x81 : 0xC1)) * 188 + t - (t < 0x7F ? 0x40 : 0x41);
      cp = p >= 8836 && p <= 10715 ? 0xE000 - 8836 + p : JIS0208[p];
    }
    if (cp) { s += String.fromCharCode(cp); i++; continue; }
    s += '\uFFFD';
    if (t >= 0x80) i++;
  }
  return s;
}
/** TextDecoder('shift_jis') の代わり (decode だけ)。速さを比べるときは QD_SJIS_NATIVE=1 で Node の TextDecoder (前の TS と同じ速さ) */
const NATIVE = process.env.QD_SJIS_NATIVE ? new TextDecoder('shift_jis') : null;
export const SJIS_WHATWG = { decode: (b?: Uint8Array) => (NATIVE ? NATIVE.decode(b) : sjisDecode(b ?? new Uint8Array(0))) };
