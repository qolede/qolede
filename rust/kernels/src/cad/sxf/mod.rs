//! SXF (P21・SFC)

pub(crate) mod text;   // 【追加 0.6951】SXF (P21・SFC) の文字をインスタンス・フィーチャに切り分ける
pub(crate) mod ap202;   // 【追加 0.6952】SXF (P21 AP202) のインスタンスを蓄えて表を作る (第 2 段)
pub(crate) mod feat;   // 【追加 0.10971】SXF のフィーチャの形 (SFC・P21) の図面の組み立て
pub(crate) mod sfc;   // 【追加 0.9691】SFC の第 2 段 (形の図形の引数の数を読む)
pub(crate) mod p21_text;   // 【追加 0.11945】P21・SFC の値の文字の読み方 (符号・引用符・引数の並び)
pub(crate) mod check;   // 【追加 0.11945】SXF の図面確認 (src/cad-engine/sxf-check.ts から)
