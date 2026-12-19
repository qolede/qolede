// 【追加 0.9965】0.9964 までの src/app/formats/media/mpeg2.ts の onFrame の中の画素の写し (飛び越し走査の混ぜ・色差の間引き) を、
// 関数にして凍結した (rust/mpeg2 の v_i420 と比べる答え)。中の式は前のまま。直さない。
/** 1 コマの見せ方のうち、画素の写しに使うもの */
export interface SeqPlanes { h: number; stride: number; cw: number; ch: number; codedH: number }
export function frameI420(mem: Uint8Array, Y: number, Cb: number, Cr: number, sq: SeqPlanes, w: number, h: number, interlaced: boolean, img: Uint8Array): void {
  if (interlaced) {
    // 上下の行を 1:2:1 で混ぜる (2 つの場の時刻のずれが横縞に見えるのを和らげる)
    for (let y = 0; y < h; y++) {
      const a = Y + Math.max(0, y - 1) * sq.stride, b = Y + y * sq.stride, c = Y + Math.min(sq.h - 1, y + 1) * sq.stride, o = y * w;
      for (let x = 0; x < w; x++) img[o + x] = (mem[a + x] + 2 * mem[b + x] + mem[c + x] + 2) >> 2;
    }
  } else for (let y = 0; y < h; y++) img.set(mem.subarray(Y + y * sq.stride, Y + y * sq.stride + w), y * w);
  // 色差: 4:2:0 はそのまま、4:2:2・4:4:4 は間引いて 4:2:0 に
  const cw = w >> 1, ch = h >> 1, o1 = w * h, o2 = o1 + cw * ch;
  const sy = Math.max(1, Math.round(sq.ch * 2 / sq.codedH)), sx = Math.max(1, Math.round(sq.cw * 2 / sq.stride));
  for (let y = 0; y < ch; y++) {
    const r = y * sy * sq.cw;
    if (sx === 1) {
      img.set(mem.subarray(Cb + r, Cb + r + cw), o1 + y * cw);
      img.set(mem.subarray(Cr + r, Cr + r + cw), o2 + y * cw);
    } else for (let x = 0; x < cw; x++) { img[o1 + y * cw + x] = mem[Cb + r + x * sx]; img[o2 + y * cw + x] = mem[Cr + r + x * sx]; }
  }
}
