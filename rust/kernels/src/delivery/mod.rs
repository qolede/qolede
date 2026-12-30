//! 電子納品 (目録・簡易整合確認・写真)

pub(crate) mod spec_tables;   // 【追加 0.11011】簡易整合確認と本体の表示が使う表 (住所コード・試験コード・図面のファイル名・JIS X 0208・DTD)
pub(crate) mod spec_xml;   // 【追加 0.11011】簡易整合確認の管理ファイルの中身
pub(crate) mod spec_names;   // 【追加 0.11012】簡易整合確認の根・名前と置き場所・フォルダの中身・要領の版・直し方の文
pub(crate) mod scan_meta;   // 【追加 0.11071】フォルダを開いたときの管理ファイルの 1 回目のなめ (根の名前・フォルダ名と日本語名・後で使うか)
pub(crate) mod photo_album;   // 【追加 0.11255】工事写真台帳の数の計算 (photo-album.ts)
pub(crate) mod chalkboard;   // 【追加 0.10992】電子小黒板の記入内容 (src/common/delivery/chalkboard.ts から)
pub(crate) mod photo_check;   // 【追加 0.11946】写真の確かめ
pub(crate) mod file_lists;   // 【追加 0.11946】成果品の目録・左ツリーの並べ替え
