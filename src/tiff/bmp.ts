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
// 【変更 0.9804】見出し・パレットと行の並べ替えは rust/kernels の tiff_pdf.rs (tiff_bmp_head・tiff_bmp_rows) に移した。行は 4 MB ずつ
//   部品に渡す。幅・高さが 0 以上の整数でないときは RangeError。前の TypeScript は tests/unit/ref/bmp-ts.ts に凍結。
// TIFF の Worker の中で使う (画面を読まない)。
// 【変更 0.9804】頭と行の並べ替えは rust/kernels (tiff_pdf.rs)。色の深さを決める所 (bmpBitsFor) はここ。
// =================================================================================================
import { kernelsF64, takeResult, withKernels } from '../common/kernels';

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

/** RGBA を部品に渡す 1 回の大きさ (行の帯。部品の受け皿を大きくしない) */
const BAND_BYTES = 4 << 20;
/** RGBA (w×h×4) を BMP のバイト列にする。行は下から上へ、4 バイト境界にそろえる (BMP の決まり)
 *  【変更 0.9804】頭と行の並べ替えは rust/kernels (tiff_pdf.rs の tiff_bmp_head・tiff_bmp_rows)。0.9803 までの TypeScript は tests/unit/ref/bmp-ts.ts。
 *  幅・高さが 0 以上の整数でなければ RangeError (0.9803 までは壊れた BMP を作ることがあった。呼ぶ所はどれも整数) */
export function rgbaToBmp(rgba: Uint8Array | Uint8ClampedArray, w: number, h: number, bits: 1 | 8 | 24): Uint8Array<ArrayBuffer> {
  if (!(Number.isInteger(w) && Number.isInteger(h) && w >= 0 && h >= 0 && w < 2 ** 31 && h < 2 ** 31)) throw new RangeError('BMP の幅・高さが正しくありません (' + w + '×' + h + ')。');
  const { head, off, row, size } = withKernels(k => {
    k.tiff_bmp_head(w, h, bits);
    const [off, row, size] = kernelsF64(k);
    k.f64_free();
    return { head: takeResult(k), off, row, size };
  });
  const u8 = new Uint8Array(size);
  u8.set(head);
  const band = Math.max(1, Math.floor(BAND_BYTES / Math.max(1, w * 4)));
  const src = rgba instanceof Uint8ClampedArray ? new Uint8Array(rgba.buffer, rgba.byteOffset, rgba.byteLength) : rgba;
  for (let y = 0; y < h; y += band) {
    const n = Math.min(band, h - y);
    withKernels((k, put) => {
      const p = put(src.subarray(y * w * 4, (y + n) * w * 4));
      k.tiff_bmp_rows(p.ptr, p.len, w, n, bits);
      const out = new Uint8Array(k.memory.buffer, k.result_ptr() >>> 0, k.result_len() >>> 0);
      for (let r = 0; r < n; r++) u8.set(out.subarray(r * row, (r + 1) * row), off + (h - 1 - (y + r)) * row);
      k.result_clear();
    });
  }
  return u8;
}
