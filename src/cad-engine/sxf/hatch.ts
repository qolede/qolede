// =================================================================================================
// =================================================================================================
/*
 * SXF のハッチングの敷き詰めの上限と、番号から名前・色を引く表の型。
 * ハッチングの読み取りそのもの (SxfHatchParser) は部品 (rust/kernels の cad/sxf/feat.rs) に移した (0.10973)。
 */
/* SXF の番号から名前・色を引く表 (Map か、番号をキーにしたオブジェクト)。【追加 0.310】型 */
export type SxfLookup = Map<number | string, string> | Record<string, string>;

/* 【追加 0.974】パターンハッチングで並べるシンボルの数・線分の数の上限 (細かすぎる格子で止まらないように) */
export const SXF_TILE_MAX = 200000, SXF_TILE_SEGS = 400000;   // 【変更 0.10971】export (SFC の塗りの部品 sxf_feat.rs に渡す)
// 【削除 0.10973】SxfHatchParser (パターンの格子 tileSegments・TILE_SYMBOLS・既定義ハッチングの角度 resolvePredefHatchAngle) は部品 (rust/kernels の sxf_feat.rs) に。
//   0.10972 までの TS は tests/unit/ref/sxf-10971/sxf-hatch.ts
