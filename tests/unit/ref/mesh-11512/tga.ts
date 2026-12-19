// 【追加 0.11512】0.11511 までの src/app/formats/step/mesh-texture.ts の tgaPixels・decodeTga・rgbaOf を凍結した写し (試験 wasm-kernels-11512 が今の読みと比べる)。import の道だけ変えた
import { MESH_TEXTURE_PIXELS } from '../../../../src/common/limits';

/**
 * 【追加 0.2063】TGA (Truevision TGA) を RGBA の画素にする。型 1・2・3 (色の表・フルカラー・白黒) と RLE の 9・10・11、
 * 画素の深さ 8・15・16・24・32、原点 (左下が既定。記述子の bit 4 が右から、bit 5 が上から)。読めなければ null
 */
/** 【追加 0.2281】TGA の見出しの幅 × 高さ (画素数)。見出しが短ければ 0 */
export function tgaPixels(b: Uint8Array): number {
  return b.length < 18 ? 0 : (b[12] | b[13] << 8) * (b[14] | b[15] << 8);
}
// TGA を RGBA にする (色の表・RLE・上下の向きに対応)。読めなければ null
export function decodeTga(b: Uint8Array): { width: number; height: number; data: Uint8ClampedArray } | null {
  if (b.length < 18) return null;
  const idLen = b[0], cmType = b[1], type = b[2];
  const cmFirst = b[3] | b[4] << 8, cmLen = b[5] | b[6] << 8, cmDepth = b[7];
  const w = b[12] | b[13] << 8, h = b[14] | b[15] << 8, depth = b[16], desc = b[17];
  const base = type & ~8, rle = (type & 8) !== 0;
  if (![1, 2, 3].includes(base) || !w || !h || w * h > MESH_TEXTURE_PIXELS) return null;
  if (base === 1 && (cmType !== 1 || (depth !== 8 && depth !== 16))) return null;
  if (base === 2 && ![15, 16, 24, 32].includes(depth)) return null;
  if (base === 3 && depth !== 8 && depth !== 16) return null;
  const alphaBits = desc & 15;
  let p = 18 + idLen;
  // 色の表 (型 1)
  let pal: Uint8Array | null = null;
  if (cmType === 1) {
    const cb = Math.ceil(cmDepth / 8);
    if (![2, 3, 4].includes(cb) || p + cmLen * cb > b.length) return null;
    if (base === 1) {
      pal = new Uint8Array(cmLen * 4);
      for (let i = 0; i < cmLen; i++) {
        const o = p + i * cb;
        rgbaOf(b, o, cb === 2 ? 16 : cb * 8, pal, i * 4, alphaBits);
      }
    }
    p += cmLen * cb;
  }
  const pb = base === 3 && depth === 16 ? 2 : Math.ceil(depth / 8);   // 1 画素のバイト数
  const n = w * h, px = new Uint8Array(n * pb);
  if (!rle) {
    if (p + n * pb > b.length) return null;
    px.set(b.subarray(p, p + n * pb));
  } else {
    let k = 0;
    while (k < n) {
      if (p >= b.length) return null;
      const c = b[p++], cnt = (c & 127) + 1;
      if (k + cnt > n) return null;
      if (c & 128) {
        if (p + pb > b.length) return null;
        for (let i = 0; i < cnt; i++) px.set(b.subarray(p, p + pb), (k + i) * pb);
        p += pb;
      } else {
        if (p + cnt * pb > b.length) return null;
        px.set(b.subarray(p, p + cnt * pb), k * pb);
        p += cnt * pb;
      }
      k += cnt;
    }
  }
  const out = new Uint8ClampedArray(n * 4), tmp = new Uint8Array(4);
  const right = (desc & 16) !== 0, top = (desc & 32) !== 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const s = (y * w + x) * pb;
    if (base === 1) {
      const idx = (pb === 2 ? px[s] | px[s + 1] << 8 : px[s]) - cmFirst;
      if (pal && idx >= 0 && idx < cmLen) { tmp[0] = pal[idx * 4]; tmp[1] = pal[idx * 4 + 1]; tmp[2] = pal[idx * 4 + 2]; tmp[3] = pal[idx * 4 + 3]; } else tmp.fill(0);
    } else if (base === 3) { tmp[0] = tmp[1] = tmp[2] = px[s]; tmp[3] = pb === 2 && alphaBits ? px[s + 1] : 255; }
    else rgbaOf(px, s, depth, tmp, 0, alphaBits);
    const dx = right ? w - 1 - x : x, dy = top ? y : h - 1 - y;
    out.set(tmp, (dy * w + dx) * 4);
  }
  return { width: w, height: h, data: out };
}
/** 色の 1 つ (BGR の順。15・16 ビットは 5 ビットずつ、32 ビットは 4 つ目が α) を RGBA にする。α のビットが記述子に無ければ不透明 */
function rgbaOf(src: Uint8Array, o: number, bits: number, dst: Uint8Array, d: number, alphaBits: number) {
  if (bits === 15 || bits === 16) {
    const v = src[o] | src[o + 1] << 8;
    dst[d] = (v >> 10 & 31) * 255 / 31 | 0; dst[d + 1] = (v >> 5 & 31) * 255 / 31 | 0; dst[d + 2] = (v & 31) * 255 / 31 | 0;
    dst[d + 3] = bits === 16 && alphaBits ? (v & 0x8000 ? 255 : 0) : 255;
  } else {
    dst[d] = src[o + 2]; dst[d + 1] = src[o + 1]; dst[d + 2] = src[o];
    dst[d + 3] = bits === 32 && alphaBits ? src[o + 3] : 255;
  }
}
