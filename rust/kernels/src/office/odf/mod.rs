//! OpenDocument

pub(crate) mod ods;   // 【追加 0.9911】OpenDocument の表計算 (ods・fods)
pub(crate) mod odt;   // 【追加 0.9912】OpenDocument の文書 (odt・fodt)
pub(crate) mod odp;   // 【追加 0.9913】OpenDocument のプレゼンテーション・図形描画 (odp・odg・odi・fodp)
pub(crate) mod math_svg;   // 【追加 0.11213】MathML の木を文字・SVG に
pub(crate) mod chart;   // 【追加 0.11321】OpenDocument のグラフの読み (控えの表・範囲・系列)
pub(crate) mod math;   // 【追加 0.11212】OpenDocument の数式 (MathML) の作り直し
pub(crate) mod manifest;   // 【追加 0.10993】OpenDocument の manifest の暗号の記録 (src/office-core/odf/crypt.ts から)
