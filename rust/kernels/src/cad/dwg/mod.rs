//! DWG

pub(crate) mod pages;   // 【追加 0.6341】DWG の区画のページの展開
pub(crate) mod bits;   // 【追加 0.9851】DWG のオブジェクトのビット読み (DwgBitReader と同じ振る舞い)
pub(crate) mod obj;   // 【追加 0.9851】DWG のオブジェクトを開く所・図形の共通の見出しと共通のハンドル
pub(crate) mod ent;   // 【追加 0.9871】DWG の図形ごとの本体の読み (段 2 から 1〜2 種ずつ)
pub(crate) mod tbl;   // 【追加 0.10892】DWG の表のオブジェクト (画層など) の読み
pub(crate) mod r12;   // 【追加 0.9731】R12 以前の DWG (AutoCAD 1.x〜R11/R12) の読み取り
pub(crate) mod info;   // 【追加 0.11271】DWG のファイルの情報 (SummaryInfo・AppInfo。src/cad-engine/dwg/info.ts から)
pub(crate) mod maps;   // 【追加 0.11321】DWG の R2004 形式のページの表・区画の表、ページの置き方 (src/cad-engine/dwg/helpers.ts から)
pub(crate) mod acds;   // 【追加 0.11401】DWG の R2013 からの立体の保管庫 (AcDs。src/cad-engine/dwg/acds.ts から)
pub(crate) mod r2007;   // 【追加 0.11411】DWG R2007 のファイルの頭・システムのページ・データの区画 (src/cad-engine/dwg/r2007.ts から)
pub(crate) mod r2004;   // 【追加 0.11461】DWG R2004 形式の区画をページから組み立てる (src/cad-engine/dwg/helpers.ts の readR2004DataSections から)
