//! DWF

pub(crate) mod w2d;   // 【追加 0.9451】DWF の W2D の読み取り (dwf/w2d.ts の decodeW2d)
pub(crate) mod image;   // 【追加 0.9967】DWF の W2D の画像の記録を PNG・TIFF にする所
pub(crate) mod w2d_emit;   // 【追加 0.11260】DWF の形を図形の記録にする (dwf.ts の shapesToEntities の計算と shapesBounds)
pub(crate) mod xml;   // 【追加 0.10989】DWF の manifest・説明・DWFx の XPS のページを Rust で
