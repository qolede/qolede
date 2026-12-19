// 【追加 0.9964】0.9963 までの src/tiff/bmp.ts をそのまま凍結した (rust/kernels の tiff_pdf.rs の BMP と突き合わせる試験 tests/unit/wasm-kernels-9964.test.ts が使う)。直さない。
// =================================================================================================
// 【追加 0.686】展開した RGBA を、無圧縮の BMP (1・8・24 ビット) にする
//
// 主表示の TIFF は、展開した画素を PNG にして <img> へ渡していた。PNG にするのは圧縮の分だけ重く、
// A1 の G4 (9933×7016) で 1.5 秒かかっていた (展開そのものは 0.8 秒)。BMP は画素を並べ直すだけなので、
// 白黒を 1 ビットの BMP にすると 0.16 秒 (8 MB) で済む。<img> のまま出せるので、拡大率・印刷・回転・
// 画素数の表示 (naturalWidth) など、<img> を前提にした所は変えなくてよい。
//   ・1 ビット: 白黒 (BitsPerSample 1 の灰色)。値が 128 以上を白とする (自前の展開は 0 か 255)。
//   ・8 ビット: 灰色 (R = G = B)。パレットは 256 階調の灰色。
//   ・24 ビット: それ以外 (RGB・パレット・CMYK・YCbCr)。透明 (アルファ) は持てないので、アルファの
//     ありうるものは呼ぶ側が PNG のままにする (bmpBitsFor が 0 を返す)。
// TIFF の Worker の中で使う (画面を読まない)。
// =================================================================================================

/** 自前のデコーダーの諸元 (pageInfo) から、BMP の色の深さを決める。0 は「BMP にしない (PNG のまま)」 */
export function bmpBitsFor(info: { bitsPerSample?: number; samplesPerPixel?: number; photometric?: string } | null | undefined): 0 | 1 | 8 | 24 {
  if (!info) return 0;
  const spp = info.samplesPerPixel || 1, bps = info.bitsPerSample || 1, ph = info.photometric || '';
  const gray = ph === 'WhiteIsZero' || ph === 'BlackIsZero';
  if (spp === 1 && gray) return bps === 1 ? 1 : 8;
  if (spp === 1 && ph === 'パレット') return 24;
  if (spp === 3 && (ph === 'RGB' || ph === 'YCbCr')) return 24;
  if (spp === 4 && ph === 'CMYK') return 24;
  return 0;   // 灰色 + アルファ (2 サンプル)・RGBA など
}

/** RGBA (w×h×4) を BMP のバイト列にする。行は下から上へ、4 バイト境界にそろえる (BMP の決まり) */
export function rgbaToBmp(rgba: Uint8Array | Uint8ClampedArray, w: number, h: number, bits: 1 | 8 | 24): Uint8Array<ArrayBuffer> {
  const row = Math.ceil(w * bits / 32) * 4;
  const colors = bits <= 8 ? 1 << bits : 0;
  const off = 14 + 40 + colors * 4, size = off + row * h;
  const u8 = new Uint8Array(size), dv = new DataView(u8.buffer);
  u8[0] = 0x42; u8[1] = 0x4D;                     // 'BM'
  dv.setUint32(2, size, true); dv.setUint32(10, off, true);
  dv.setUint32(14, 40, true);                     // BITMAPINFOHEADER
  dv.setInt32(18, w, true); dv.setInt32(22, h, true);
  dv.setUint16(26, 1, true); dv.setUint16(28, bits, true);
  dv.setUint32(34, row * h, true);
  dv.setInt32(38, 2835, true); dv.setInt32(42, 2835, true);   // 72 dpi (表示には使われない)
  dv.setUint32(46, colors, true);
  if (bits === 1) u8.set([0, 0, 0, 0, 255, 255, 255, 0], 54);
  else if (bits === 8) for (let i = 0; i < 256; i++) { const p = 54 + i * 4; u8[p] = u8[p + 1] = u8[p + 2] = i; }
  for (let y = 0; y < h; y++) {
    const d = off + (h - 1 - y) * row, s = y * w * 4;
    if (bits === 24) {
      for (let x = 0, i = s, j = d; x < w; x++, i += 4, j += 3) { u8[j] = rgba[i + 2]; u8[j + 1] = rgba[i + 1]; u8[j + 2] = rgba[i]; }
    } else if (bits === 8) {
      for (let x = 0, i = s; x < w; x++, i += 4) u8[d + x] = rgba[i];
    } else {
      let x = 0, j = d;
      for (; x + 8 <= w; x += 8, j++) {
        const i = s + x * 4;
        u8[j] = (rgba[i] & 128) | ((rgba[i + 4] & 128) >> 1) | ((rgba[i + 8] & 128) >> 2) | ((rgba[i + 12] & 128) >> 3) |
          ((rgba[i + 16] & 128) >> 4) | ((rgba[i + 20] & 128) >> 5) | ((rgba[i + 24] & 128) >> 6) | ((rgba[i + 28] & 128) >> 7);
      }
      if (x < w) {
        let v = 0;
        for (let k = 0; x + k < w; k++) if (rgba[s + (x + k) * 4] & 128) v |= 128 >> k;
        u8[j] = v;
      }
    }
  }
  return u8;
}
