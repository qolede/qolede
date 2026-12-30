//! Office の文書・表・図

pub(crate) mod excel;   // Excel (バイナリ) と Lotus 1-2-3
pub(crate) mod visio;   // Visio
pub(crate) mod mdb;    // 【追加 0.9824】Access のデータベースのページ・行・長い値 (mdb-reader の読み方を写した)
pub(crate) mod mpp;    // 【追加 0.9825】MS Project の計画 (.mpp) の作業・リソース・割り当て・関係 (mppwriter の読み方を写した)
pub(crate) mod word;   // Word (バイナリ) と RTF
pub(crate) mod ooxml;   // Office Open XML と 2003 の XML
pub(crate) mod odf;   // OpenDocument
pub(crate) mod common;   // 図形・グラフ・数式・表示形式・比べ合わせ
