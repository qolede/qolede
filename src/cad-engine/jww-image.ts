// 【追加 0.3404】Jw_cad の画像 (^@BM) のトリミング。読み取り (jww.ts) と画像を描く側 (app の sxf-raster.ts) の両方が使う

/** 【追加 0.3404】画像のトリミングの値 (^@BM の 4〜6 番目 = 左・下・幅。画像の幅に対する割合で、Jw_cad はトリミングした部分を元の位置に置き、
 *  文字の始点をその左下に移す)。トリミングしていない (0,0,1・値が無い) なら null。値の意味は cad-viewer-plus (MIT) の jwwImage.ts による */
export function jwwImageTrim(ref: { width: number; height: number; extra: string[] }): { left: number; bottom: number; width: number; aspect: number } | null {
  const [left, bottom, width] = ref.extra.slice(0, 3).map(v => v === '' ? NaN : Number(v));
  if (!(width > 0) || !Number.isFinite(width)) return null;
  const l = Number.isFinite(left) ? left : 0, b = Number.isFinite(bottom) ? bottom : 0;
  if (width === 1 && l === 0 && b === 0) return null;
  return { left: l, bottom: b, width, aspect: Math.abs(ref.height / ref.width) };
}
/** 【追加 0.3404】トリミングで描く画像の画素の範囲 (y は上の行から)。幅・高さが 0 になるなら null */
export function jwwTrimPixelRect(crop: { left: number; bottom: number; width: number; aspect: number }, iw: number, ih: number): { x: number; y: number; w: number; h: number } | null {
  const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);
  const left = clamp(Math.round(crop.left * iw), 0, iw), right = clamp(Math.round((crop.left + crop.width) * iw), left, iw);
  const bottom = clamp(Math.round(crop.bottom * iw), 0, ih), top = clamp(Math.round((crop.bottom + crop.aspect * crop.width) * iw), bottom, ih);
  if (right === left || top === bottom) return null;
  return { x: left, y: ih - top, w: right - left, h: top - bottom };
}
