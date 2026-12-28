// 【追加 0.3404】Jw_cad の画像 (^@BM) のトリミング。画像を描く側 (app の sxf-raster.ts) が使う

// 【変更 0.10021】^@BM の値からトリミングを決める所 (jwwImageTrim) は部品 (rust/kernels の jww_image.rs の image_trim) に移した。前の TypeScript は tests/unit/ref/jww-image-ts.ts
/* 【追加 0.3404】トリミングで描く画像の画素の範囲 (y は上の行から)。【変更 0.12951】枠の大きさは変えない (仕様書 7): cw・ch は枠にあたる画素、
   sx・sy・sw・sh はそのうち画像のある所 (枠の左上にそろえ、右と下の余りは何も描かない)。左端が負なら 0、上へはみ出せば上端を 0 にして高さはそのまま。
   画像のある所が無ければ null */
export function jwwTrimPixelRect(crop: { left: number; bottom: number; width: number; aspect: number }, iw: number, ih: number): { x: number; y: number; w: number; h: number; cw: number; ch: number } | null {
  const cw = Math.round(crop.width * iw), ch = Math.round(crop.width * iw * crop.aspect);
  if (!(cw > 0) || !(ch > 0)) return null;
  const x = Math.max(0, Math.round(crop.left * iw)), top = Math.round(crop.bottom * iw) + ch;   // top は画像の下端からの切り抜きの上の端
  const y = Math.max(0, ih - top);
  const w = Math.min(cw, iw - x), h = Math.min(ch, ih - y);
  if (!(w > 0) || !(h > 0)) return null;
  return { x, y, w, h, cw, ch };
}
