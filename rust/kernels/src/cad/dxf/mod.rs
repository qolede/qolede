//! DXF

pub(crate) mod lines;   // 【追加 0.6346】バイナリの DXF の群コードと値の組 (テキストの DXF は doc.rs で分ける)
pub(crate) mod enc;   // 【追加 0.10051】DXF の文字コードの決め方
pub(crate) mod tables;   // 【追加 0.10621】DXF の HEADER と表 (LAYER・LTYPE・STYLE・BLOCK_RECORD) の読み
pub(crate) mod doc;   // 【追加 0.10052】DXF の字句・節の切り分け (群コードの並びを部品の中に持つ)
pub(crate) mod objects;   // 【追加 0.10860】DXF の OBJECTS の残り (描く順・切り抜き・地理的位置・図面のプロパティ) と ACDSDATA の読み
