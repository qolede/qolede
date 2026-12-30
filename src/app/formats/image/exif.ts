// 【追加 0.450】写真の EXIF を読む (Exif)。
// 0.449 までは 15-file-info.ts にあった (中身は変えずに、機能ごとのファイルに分けた)。
// =================================================================================================
// 最小構成の EXIF リーダ(外部ライブラリ不要)
//  ・JPEG の APP1(Exif) と TIFF の IFD を読む
//  ・IFD0 / ExifIFD / GPSIFD の主要タグのみを人間可読な形にして返す
// 【変更 0.9471】読み方・項目の名前・表示の文字 (F 値・mm・露出時間・向き・GPS の度と高さ) はすべて計算の芯
// (rust/kernels の exif.rs。受け渡しは common/wasm/exif-kernels)。0.9462 までここにあった TAGS・_readTiff・_readIfd・_value・_pretty・
// _exposure・_formatGps (TypeScript) は exif.rs に移した (控えは tests/unit/ref/exif-ts.ts)。直すときは exif.rs だけを直す。
// ここに残したのは、ファイルから読む所 (headOf) だけ。
// =================================================================================================
import { EXIF_HEAD_BYTES, EXIF_TIFF_WHOLE_BYTES } from '../../../common/limits';   // 【追加 0.948】
import { exifFields } from '../../../common/wasm/exif-kernels';   // 【追加 0.9471】
export const Exif = {
  // JPEG の APP1 から Exif の項目 (撮影日時・機種・GPS など) を読む (名前 → 表示の値)。Exif が無ければ null
  fromJpeg(buf: ArrayBuffer): Record<string, any> | null {
    return exifFields(new Uint8Array(buf), false);
  },
  // 先頭が TIFF の頭のもの (TIFF の写真) の Exif の項目
  fromTiff(buf: ArrayBuffer): Record<string, any> | null {
    return exifFields(new Uint8Array(buf), true);
  },
  // 【追加 0.948】EXIF を読むための先頭部分。JPEG は先頭 256 KB。TIFF は IFD (タグの表) がファイルの後ろにあることが多い
  // (libtiff や多くのスキャナーは絵の後ろに書く) ので、先頭の IFD が 256 KB より後ろなら、32 MB までのファイルは全部を読む。
  // 0.946 までは 256 KB だけを読み、そうした TIFF の EXIF の欄と撮影日が黙って出なかった
  async headOf(file: Blob, isTiff: boolean): Promise<ArrayBuffer> {
    const HEAD = EXIF_HEAD_BYTES, WHOLE = EXIF_TIFF_WHOLE_BYTES;
    const buf = await file.slice(0, HEAD).arrayBuffer();
    if (!isTiff || file.size <= HEAD || file.size > WHOLE || buf.byteLength < 8) return buf;
    const dv = new DataView(buf), b0 = dv.getUint8(0);
    if (b0 !== 0x49 && b0 !== 0x4D) return buf;
    const ifd0 = dv.getUint32(4, b0 === 0x49);
    return ifd0 + 2 + 12 * 64 <= HEAD ? buf : file.arrayBuffer();
  },
};
