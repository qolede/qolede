//! 図形・グラフ・数式・表示形式・比べ合わせ

pub(crate) mod chart_svg;   // グラフの SVG
pub(crate) mod dml_chart;   // 【追加 0.9991】Office のグラフ (DrawingML の c:chartSpace)
pub(crate) mod dml_geom;   // 【追加 0.9992】DrawingML の形の計算 (既定図形 187 種・自由曲線)
pub(crate) mod dml_sp;   // 【追加 0.10401】DrawingML の図形の性質 (xfrm・塗り・線)
pub(crate) mod office_diff;   // 【追加 0.10713】納品の比べ合わせの違いの文 (PDF・段落の並び・Excel のセル・管理ファイルの葉)
pub(crate) mod numfmt;   // 【追加 0.10718】Excel の表示形式 (office-core/numfmt.ts)
pub(crate) mod omml;   // 【追加 0.11211】Word の数式 (OMML) を MathML の木に
pub(crate) mod omml_letters;   // 【追加 0.11211】JS の \p{L} と同じ字の範囲 (omml.rs)
