//! IFC

pub(crate) mod scan;   // 【追加 0.9441】IFC (STEP の文字) の流し読み (文に切り、番号・種類・残す行を JS に渡す)
pub(crate) mod detail;   // 【追加 0.11973】IFC の属性の表と STEP の見出し
pub(crate) mod geom;   // IFC の形の計算
