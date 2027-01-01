//! Office Open XML と 2003 の XML

pub(crate) mod xmlss;   // 【追加 0.9839】Excel の XML スプレッドシート 2003
pub(crate) mod wordml;   // 【追加 0.9840】Word 2003 の XML 文書を docx の部品に
pub(crate) mod package;   // 【追加 0.9914】Office Open XML の共通の読み (部品の関係・テーマ・Excel の色)
pub(crate) mod xlsx;   // 【追加 0.9914】Excel ブック (xlsx) の全体 (シートの一覧・書式・共有文字列)
pub(crate) mod xlsx_cf;   // 【追加 0.14011】Excel の条件付き書式
pub(crate) mod docx;   // 【追加 0.10781】Word (docx) の書式の要素 (段落・文字・罫線・網掛け)
pub(crate) mod xlsx_text;   // 【追加 0.11946】検索・比べ合わせ用の xlsx の読み (src/common/delivery/office-diff.ts から)
