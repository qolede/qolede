//! Excel (バイナリ) と Lotus 1-2-3

pub(crate) mod cells;    // 【追加 0.9822】Excel 97-2003 のシートのセルの値を並べる
pub(crate) mod book;   // 【追加 0.9827】Excel 97-2003・5.0/95 のブックの全体部 (書体・書式・共有文字列・シートの一覧)
pub(crate) mod lotus;   // 【追加 0.11921】Lotus 1-2-3 のワークシート
