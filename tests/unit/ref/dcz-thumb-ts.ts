// 【追加 0.6611】0.6610 までの TypeScript の DynaCAD の読み取りを凍結したもの (wasm-kernels-6611.test.ts が新しい版と比べる)。字下げ以外そのまま。
// 【追加 0.1761】DynaCAD の図面 (.dcz・.pzd) の先頭近くにある縮小画像 (8 ビットの DIB) を取り出す。
//   50 MB を超える図面は一覧で本体を読まない (shell/thumbnails) ので、その縮小画像にこれを使う。DynaCAD が保存のときに作った絵で、
//   手元の見本 189 個すべてで見つかった (幅 192 画素ほど)。DczReader を読まずに使えるよう、ほかに何も読まない小さなファイルにした
/** 【追加 0.1781】先頭近くの縮小画像 (8 ビットの DIB) の位置。BITMAPINFOHEADER 40 バイト・色の表 nCol 色・画素 (行は 4 バイトに揃える) の並び。
 *  end は DIB の直後 (用紙の大きさの記録が続く)。見つからなければ null */
function findDib(u8: Uint8Array): { at: number; w: number; h0: number; nCol: number; pix: number; stride: number; end: number } | null {
  const lim = Math.min(u8.length, 1 << 18);
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  for (let i = 16; i + 40 <= lim; i++) {
    if (u8[i] !== 40 || u8[i + 1] || u8[i + 2] || u8[i + 3]) continue;
    const w = dv.getInt32(i + 4, true), h0 = dv.getInt32(i + 8, true);
    if (dv.getUint16(i + 12, true) !== 1 || dv.getUint16(i + 14, true) !== 8 || dv.getUint32(i + 16, true) !== 0) continue;
    const h = Math.abs(h0);
    if (w < 1 || w > 2048 || h < 1 || h > 2048) continue;
    const used = dv.getUint32(i + 32, true), nCol = used > 0 && used <= 256 ? used : 256;
    const pix = i + 40 + nCol * 4, stride = (w + 3) & ~3;
    if (pix + stride * h > u8.length) continue;
    return { at: i, w, h0, nCol, pix, stride, end: pix + stride * h };
  }
  return null;
}

/** 先頭近くの縮小画像 (8 ビットの DIB。BITMAPINFOHEADER 40 バイト・色の表・下から上の行) を RGBA にする。
 *  大きな図面 (50 MB 超) の一覧の縮小画像に使う (本体を読まずに済む)。見つからなければ null */
export function dczThumbnail(u8: Uint8Array): { width: number; height: number; rgba: Uint8ClampedArray<ArrayBuffer> } | null {
  // 【変更 0.1781】DIB を探す所を findDib に分けた (用紙の大きさの記録が DIB の直後にあるので dczPaper も使う)
  const d = findDib(u8);
  if (!d) return null;
  const { w, h0, nCol, pix, stride } = d, pal = d.at + 40, h = Math.abs(h0);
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

/** 【追加 0.1781】用紙の大きさ (mm)。縮小画像の DIB の直後の u32 の下位 16 ビットが用紙 (0〜4 = A0〜A4、5 = A5、14 = 自由で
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
