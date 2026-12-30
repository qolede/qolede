//! 書庫・ディスクイメージ・複合文書の器

pub(crate) mod cfb;   // 【追加 0.9371】複合文書のセクタの鎖
pub(crate) mod disc;   // 【追加 0.9381】CD・DVD・BD のイメージ (ISO 9660・UDF) の目次のバイトをなめる所
pub(crate) mod zip_toc;   // 【追加 0.9962】ZIP 書庫の目次 (終端レコード・ZIP64・中央ディレクトリ・頭からたどる)
pub(crate) mod toc;   // 【追加 0.9963】LZH・tar・gz の目次 (LZH の頭・tar の見出し・pax の path・gzip の名前とメンバーの展開)
pub(crate) mod zip_write;   // 【追加 0.10711】ZIP を書く所 (ローカルの見出し・中央の一覧・終わりの記録と DOS の日時)
