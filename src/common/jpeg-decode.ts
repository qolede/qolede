// =================================================================================================
// 【追加 0.1503】JPEG の復号。ブラウザが描けない JPEG の予備 (jpeg-fallback.ts) が使う。
//
// 0.1122〜0.1502 は libjpeg-turbo 3 を WebAssembly にした部品 (@cornerstonejs/codec-libjpeg-turbo-8bit、8 ビットだけ) で読んでいた。
// 0.1503 で libjpeg-turbo 3.1 の C の計算 (jdhuff・jdphuff・jdarith・jdlhuff・jdlossls・jidctint の islow・jdsample の
// fancy upsampling・jdcolor) をそのまま TypeScript に写し、同じ画素になるようにした。
// 【変更 0.1599】その TypeScript をそのまま Rust に写し、rust/kernels (WebAssembly) の jpeg_decode で行う (作者の方針「速さが同程度
//   なら WebAssembly」)。画素・知らせ・断る理由は 0.1598 までと同じ (試験 tests/unit/wasm-kernels-1599.test.ts が
//   tests/unit/ref/jpeg-decode-ts.ts と比べる)。
//   ・読めるもの: ハフマン (SOF0・1・2)・算術符号 (SOF9・10)・可逆 (SOF3、予測 1〜7・点変換)。8 ビットと 12 ビット、可逆は 2〜16 ビット。
//     1 成分 (白黒)・3 成分 (YCbCr・RGB)・4 成分 (CMYK・YCCK)。間引き (2×1・1×2・2×2 などの整数倍)、リスタート、DQT の途中の差し替え。
//   ・読まないもの: 算術符号の可逆 (SOF11。libjpeg-turbo も読まない)、階層 (SOF5〜7・13〜15)、2 成分。
//   ・色空間の決め方は libjpeg と同じ (JFIF → YCbCr、Adobe の transform、成分の番号)。可逆は色を変えない。
//   ・プログレッシブで係数が最後まで来ていないときの「ぼかし」(block smoothing) はしない (正しく終わる画像では libjpeg と同じ)。
// 壊れた入力では例外 (FormatError) か、途中までの絵を返す。データが足りないときは libjpeg と同じく 0 を補って読み進める。
// =================================================================================================
import { FormatError } from './errors';
import { takeF64, takeResult, withKernels } from './wasm/kernels';

/* 復号した絵。data は width × height × components の並び (8 ビット以下は Uint8Array、それより上は Uint16Array) */
export interface JpegImage {
  width: number; height: number; components: number; precision: number; maxval: number;
  data: Uint8Array | Uint16Array;
  colorSpace: 'gray' | 'rgb' | 'cmyk';
  /* 読み取りで気付いたこと (データが足りない など)。絵は出す */
  warnings: string[];
}

const jpegError = (why: Uint8Array) => new FormatError('JPEG を読めませんでした (' + new TextDecoder().decode(why) + ')。');   // 読めない理由 (部品の UTF-8)
const SPACES = ['gray', 'rgb', 'cmyk'] as const;

/* JPEG を復号する。maxPixels を越える大きさは読まない */
export function decodeJpeg(d: Uint8Array, maxPixels = Infinity): JpegImage {
  const [st, r] = withKernels((k, put) => { const p = put(d); const s = k.jpeg_decode(p.ptr, p.len, maxPixels); return [s, takeResult(k)] as const; });
  if (st !== 0) throw jpegError(r);
  // 見出し (u32 の LE ×8): 幅・高さ・成分の数・精度・最大値・色・知らせのバイト数・画素のバイト数
  const h = new DataView(r.buffer, r.byteOffset, 32), u = (i: number) => h.getUint32(i * 4, true);
  const precision = u(3), wl = u(6), pl = u(7), w0 = 32 + wl;
  const warn = wl ? new TextDecoder().decode(r.subarray(32, w0)).split('\n') : [];
  // 画素: 8 ビット以下はそのまま、それより上は u16 の LE (ブラウザはどれも LE なので、そろえた写しをそのまま見る)
  const data = precision > 8 ? new Uint16Array(r.slice(w0, w0 + pl).buffer) : r.subarray(w0, w0 + pl);
  return { width: u(0), height: u(1), components: u(2), precision, maxval: u(4), data, colorSpace: SPACES[u(5)] ?? 'gray', warnings: warn };
}

/*
 * 【追加 0.11971】JPEG を復号して 8 ビットの RGBA にする (部品の中で色まで換え、画素を往復させない)。8 ビットでない絵は最大値で 0〜255 に縮める。
 * 4 成分は、ふつうは Adobe の反転 CMYK として合わせた値で RGB に。ink なら (TIFF の中の JPEG) 復号の結果が CMYK か cmyk のとき、インクの量のままの CMYK として RGB に
 */
export function decodeJpegRgba(d: Uint8Array, maxPixels: number, o: { ink?: boolean; cmyk?: boolean } = {}): { width: number; height: number; data: Uint8Array<ArrayBuffer> } {
  return withKernels((k, put) => {
    const p = put(d), st = k.jpeg_rgba(p.ptr, p.len, maxPixels, o.ink ? 1 : 0, o.cmyk ? 1 : 0), data = takeResult(k) as Uint8Array<ArrayBuffer>;
    if (st !== 0) throw jpegError(data);
    const [width, height] = takeF64(k);
    return { width, height, data };
  });
}
