//! Visio

pub(crate) mod chunks;    // 【追加 0.9823】Visio (.vsd) の縮めたストリームをほどく・チャンクに分ける
pub(crate) mod doc;   // 【追加 0.10985】Visio (.vsd) の VisioDocument を模型の材料に (src/office-core/visio/vsd.ts の readVsd・vsd-stream.ts の vsdTree)
pub(crate) mod vsdx;   // 【追加 0.10986】Visio (.vsdx・.vdx) の XML の部品を模型の材料に (src/office-core/visio/vsdx.ts の readVsdx)
pub(crate) mod layout;   // 【追加 0.10988】Visio のページを描く物 (線・面・文字・画像) に (src/office-core/visio/model.ts の layoutPage)
