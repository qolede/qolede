// 【追加 0.1761】DynaCAD の図面 (.dcz・.pzd) の先頭近くにある縮小画像 (8 ビットの DIB) を取り出す。
//   50 MB を超える図面は一覧で本体を読まない (shell/thumbnails) ので、その縮小画像にこれを使う。DynaCAD が保存のときに作った絵で、
//   手元の見本 189 個すべてで見つかった (幅 192 画素ほど)。DczReader を読まずに使えるよう、ほかに何も読まない小さなファイルにした
/** 先頭近くの縮小画像 (8 ビットの DIB。BITMAPINFOHEADER 40 バイト・色の表・下から上の行) を RGBA にする。
 *  大きな図面 (50 MB 超) の一覧の縮小画像に使う (本体を読まずに済む)。見つからなければ null */
export function dczThumbnail(u8: Uint8Array): { width: number; height: number; rgba: Uint8ClampedArray<ArrayBuffer> } | null {
  const lim = Math.min(u8.length, 1 << 18);
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  for (let i = 16; i + 40 <= lim; i++) {
    if (u8[i] !== 40 || u8[i + 1] || u8[i + 2] || u8[i + 3]) continue;
    const w = dv.getInt32(i + 4, true), h0 = dv.getInt32(i + 8, true);
    if (dv.getUint16(i + 12, true) !== 1 || dv.getUint16(i + 14, true) !== 8 || dv.getUint32(i + 16, true) !== 0) continue;
    const h = Math.abs(h0);
    if (w < 1 || w > 2048 || h < 1 || h > 2048) continue;
    const used = dv.getUint32(i + 32, true), nCol = used > 0 && used <= 256 ? used : 256;
    const pal = i + 40, pix = pal + nCol * 4, stride = (w + 3) & ~3;
    if (pix + stride * h > u8.length) continue;
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      const src = pix + (h0 > 0 ? h - 1 - y : y) * stride;
      for (let x = 0; x < w; x++) {
        const c = Math.min(u8[src + x], nCol - 1), p = pal + c * 4, o = (y * w + x) * 4;
        rgba[o] = u8[p + 2]; rgba[o + 1] = u8[p + 1]; rgba[o + 2] = u8[p]; rgba[o + 3] = 255;
      }
    }
    return { width: w, height: h, rgba };
  }
  return null;
}
