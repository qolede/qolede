// 【追加 0.6342】0.6341 までの TypeScript の PackBits と Predictor 2 (src/tiff/tiff-decoder.ts の decodePackBits・applyPredictor) を凍結したもの。
// rust/kernels の packbits・predictor2 と同じ結果かを wasm-kernels-6342.test.ts が比べる。
export function decodePackBits(u8: Uint8Array, expected: number) {
  const out = new Uint8Array(expected);
  let o = 0, i = 0;
  while (i < u8.length && o < expected) {
    const n = u8[i++];
    if (n < 128) {
      const c = n + 1;
      for (let k = 0; k < c && o < expected && i < u8.length; k++) out[o++] = u8[i++];
    } else if (n > 128) {
      const c2 = 257 - n;
      const v = u8[i++];
      for (let k2 = 0; k2 < c2 && o < expected; k2++) out[o++] = v;
    } // n === 128 は no-op
  }
  return out;
}
export function applyPredictor(bytes: Uint8Array, predictor: number, width: number, spp: number, bps: number, le: boolean) {
  if (predictor !== 2) return bytes;
  if (bps === 8) {
    for (let y = 0, rowLen = width * spp; y * rowLen < bytes.length; y++) {
      const base = y * rowLen;
      for (let x = spp; x < rowLen; x++) {
        if (base + x >= bytes.length) break;
        bytes[base + x] = (bytes[base + x] + bytes[base + x - spp]) & 0xff;
      }
    }
  } else if (bps === 16 || bps === 32 || bps === 64) {   // 【変更 0.766】64 ビット (浮動小数点の Predictor 2) も
    const nb = bps / 8;
    const rowSamples = width * spp;
    const rowBytes = rowSamples * nb;
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let y2 = 0; y2 * rowBytes < bytes.length; y2++) {
      const base2 = y2 * rowBytes;
      for (let x2 = spp; x2 < rowSamples; x2++) {
        const at = base2 + x2 * nb;
        if (at + nb > bytes.length) break;
        const prev = at - spp * nb;
        if (nb === 2) dv.setUint16(at, (dv.getUint16(at, le) + dv.getUint16(prev, le)) & 0xffff, le);
        else if (nb === 4) dv.setUint32(at, (dv.getUint32(at, le) + dv.getUint32(prev, le)) >>> 0, le);
        else dv.setBigUint64(at, BigInt.asUintN(64, dv.getBigUint64(at, le) + dv.getBigUint64(prev, le)), le);
      }
    }
  }
  return bytes;
}
