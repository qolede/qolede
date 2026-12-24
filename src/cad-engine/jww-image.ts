// 【追加 0.3404】Jw_cad の画像 (^@BM) のトリミング。画像を描く側 (app の sxf-raster.ts) が使う

// 【変更 0.10021】^@BM の値からトリミングを決める所 (jwwImageTrim) は部品 (rust/kernels の jww_image.rs の image_trim) に移した。前の TypeScript は tests/unit/ref/jww-image-ts.ts
/** 【追加 0.3404】トリミングで描く画像の画素の範囲 (y は上の行から)。幅・高さが 0 になるなら null */
export function jwwTrimPixelRect(crop: { left: number; bottom: number; width: number; aspect: number }, iw: number, ih: number): { x: number; y: number; w: number; h: number } | null {
  const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);   // v を lo 〜 hi に収める
  const left = clamp(Math.round(crop.left * iw), 0, iw), right = clamp(Math.round((crop.left + crop.width) * iw), left, iw);
  const bottom = clamp(Math.round(crop.bottom * iw), 0, ih), top = clamp(Math.round((crop.bottom + crop.aspect * crop.width) * iw), bottom, ih);
  if (right === left || top === bottom) return null;
  return { x: left, y: ih - top, w: right - left, h: top - bottom };
}
