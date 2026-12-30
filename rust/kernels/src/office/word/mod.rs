//! Word (バイナリ) と RTF

pub(crate) mod text;    // 【追加 0.9826】Word 97-2003・6.0/95 の本文の並び (ピース表) と書式の表 (FKP)
pub(crate) mod sprm;   // 【追加 0.9828】Word の書式の指定 (sprm) を値を取り出した指図に
pub(crate) mod tables;   // 【追加 0.9830】Word の書体・スタイル・箇条書きの表
pub(crate) mod art;   // 【追加 0.9834】Word の図と浮動する図形 (OfficeArt・PICF・zlib・DIB)
pub(crate) mod fmt;   // 【追加 0.9835】Word の書式を当てる所 (スタイルの継承・直接の書式・セクション)
pub(crate) mod eq;   // 【追加 0.9837】Word の欄の命令 (EQ のルビ・囲い文字、PAGE)
pub(crate) mod rtf;   // 【追加 0.9838】RTF の読み
