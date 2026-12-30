//! 図面 (形式ごとのフォルダーと、分け合う common)

pub(crate) mod jww;   // Jw_cad (JWW・JWS・JWC・JWK)
pub(crate) mod dwg;   // DWG
pub(crate) mod dcz;   // DynaCAD
pub(crate) mod dxf;   // DXF
pub(crate) mod common;   // 図面の形式で分け合う所 (形・寸法・注記・描く・測る)
pub(crate) mod sxf;   // SXF (P21・SFC)
pub(crate) mod dgn;   // 【追加 0.9421】DGN V7・V8 の読み取りのうちバイトをなめる所 (手順の並びを返す)
pub(crate) mod dwf;   // DWF
