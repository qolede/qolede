// 【追加 0.1761】DynaCAD の図面 (.dcz・.pzd) の先頭近くにある縮小画像 (8 ビットの DIB) を取り出す。
//   50 MB を超える図面は一覧で本体を読まない (shell/thumbnails) ので、その縮小画像にこれを使う。DynaCAD が保存のときに作った絵で、
//   手元の見本 189 個すべてで見つかった (幅 192 画素ほど)。DczReader を読まずに使えるよう、ほかに何も読まない小さなファイルにした
//   (【変更 0.6941】探す所と RGBA にする所は rust/kernels。common/kernels だけを読む)
import { takeResult, withKernels } from '../../common/wasm/kernels';
/* 【追加 0.1781】先頭近くの縮小画像 (8 ビットの DIB) の位置。BITMAPINFOHEADER 40 バイト・色の表 nCol 色・画素 (行は 4 バイトに揃える) の並び。
 *  end は DIB の直後 (用紙の大きさの記録が続く)。見つからなければ null */
// 【変更 0.6941】探すのは rust/kernels (dcz_doc.rs の dcz_dib。0.6940 までの TypeScript をそのまま写した)
function findDib(u8: Uint8Array): { at: number; w: number; h0: number; nCol: number; pix: number; stride: number; end: number } | null {
  const head = u8.subarray(0, Math.min(u8.length, 1 << 18));
  // 画素の並びは先頭の 256 KB を越えることがあるので、画素が収まるか (pix + stride × h ≦ ファイルの長さ) には全体の長さを使う
  const r = withKernels((k, put) => {
    const d = put(head);
    const found = k.dcz_dib(d.ptr, d.len, u8.length);
    const b = takeResult(k);
    return found ? new Uint32Array(b.buffer, b.byteOffset, 7) : null;
  });
  return r ? { at: r[0], w: r[1], h0: r[2] | 0, nCol: r[3], pix: r[4], stride: r[5], end: r[6] } : null;
}

/* 先頭近くの縮小画像 (8 ビットの DIB。BITMAPINFOHEADER 40 バイト・色の表・下から上の行) を RGBA にする。
 *  大きな図面 (50 MB 超) の一覧の縮小画像に使う (本体を読まずに済む)。見つからなければ null */
export function dczThumbnail(u8: Uint8Array): { width: number; height: number; rgba: Uint8ClampedArray<ArrayBuffer> } | null {
  // 【変更 0.1781】DIB を探す所を findDib に分けた (用紙の大きさの記録が DIB の直後にあるので dczPaper も使う)
  const d = findDib(u8);
  if (!d) return null;
  // 【変更 0.6941】色の表を引いて RGBA にするのは rust/kernels (dcz_thumb)
  const { w, h0, nCol, pix, stride } = d, h = Math.abs(h0);
  const rgba = withKernels((k, put) => {
    const src = put(u8.subarray(0, d.end));
    k.dcz_thumb(src.ptr, src.len, d.at, w, h0, nCol, pix, stride);
    const b = takeResult(k);
    return new Uint8ClampedArray(b.buffer as ArrayBuffer, b.byteOffset, b.byteLength);
  });
  return { width: w, height: h, rgba };
}

/* 【追加 0.1781】用紙の大きさ (mm)。縮小画像の DIB の直後の u32 の下位 16 ビットが用紙 (0〜4 = A0〜A4、5 = A5、14 = 自由で
 *  幅・高さの double 2 つが続く)、上位 16 ビットが 1 なら縦置き。DynaCAD の縮小画像はこの用紙の範囲を描いたもの。
 *  クラウドの見本 72 個では 0〜4・14 だけが出た (縦置きは 2 個)。分からなければ null */
const PAPER_MM: [number, number][] = [[1189, 841], [841, 594], [594, 420], [420, 297], [297, 210], [210, 148]];
// DynaCAD の図面の中の縮小画像の後ろに書かれた用紙の大きさ (mm、縦置きなら幅と高さを入れ替える)。読み方は 1 つ上の注釈
export function dczPaper(u8: Uint8Array): { width: number; height: number } | null {
  const d = findDib(u8);
  if (!d || d.end + 20 > u8.length) return null;
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const kind = dv.getUint16(d.end, true), portrait = dv.getUint16(d.end + 2, true) === 1;
  let w: number, h: number;
  if (kind === 14) { w = dv.getFloat64(d.end + 4, true); h = dv.getFloat64(d.end + 12, true); }
  else if (kind < PAPER_MM.length) [w, h] = PAPER_MM[kind];
  else return null;
  if (!(w >= 10 && w <= 20000 && h >= 10 && h <= 20000)) return null;
  if (portrait && w > h) [w, h] = [h, w];
  return { width: w, height: h };
}
