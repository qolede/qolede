// =================================================================================================
// =================================================================================================
/**
 * SXF のハッチング(塗りつぶし)フィーチャー専用パーサー。
 *
 * 【v0.90】旧 P21FeatureParser を廃止した。0.89 までは SFC 用の SxfFeatureParser と
 * P21 用の P21FeatureParser という 2 つのフィーチャーパーサーが並存し、対応フィーチャーや
 * レイヤ名解決の挙動が形式ごとに食い違う原因になっていた。0.89 で SxfFeatureParser に
 * 一本化した際、互換のため旧実装を convertLegacy として残していたが、どこからも
 * 呼ばれていないため削除する。ハッチ処理(境界解決に entityMap を必要とするため
 * 他と実装形が異なる)だけをこのクラスに残す。
 */
/** SXF の番号から名前・色を引く表 (Map か、番号をキーにしたオブジェクト)。【追加 0.310】型 */
export type SxfLookup = Map<number | string, string> | Record<string, string>;

/** 【追加 0.974】パターンハッチングで並べるシンボルの数・線分の数の上限 (細かすぎる格子で止まらないように) */
export const SXF_TILE_MAX = 200000, SXF_TILE_SEGS = 400000;   // 【変更 0.10971】export (SFC の塗りの部品 sxf_feat.rs に渡す)
// 【削除 0.10973】SxfHatchParser (パターンの格子 tileSegments・TILE_SYMBOLS・既定義ハッチングの角度 resolvePredefHatchAngle) は部品 (rust/kernels の sxf_feat.rs) に。
//   0.10972 までの TS は tests/unit/ref/sxf-10971/sxf-hatch.ts
