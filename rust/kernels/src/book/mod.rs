//! 電子書籍・DjVu・PDF

pub(crate) mod epub_xml;   // 【追加 0.9031】EPUB の XML の読み (目録・目次の木と本文で探す文字)
pub(crate) mod pdf_facts;   // 【追加 0.9461】PDF の簡易な確かめの文字探し
pub(crate) mod epub_book;   // 【追加 0.11973】EPUB の目録の組み立て
pub(crate) mod mobi;   // 【追加 0.12391】Mobipocket・Kindle の本 (.mobi・.prc・.azw・.azw3)
pub(crate) mod aozora;   // 【追加 0.12391】青空文庫の書式のテキスト (ルビ・注記・外字) を章ごとの HTML に
pub(crate) mod aozora_ids;   // 【追加 0.12391】番号の無い漢字の外字を部品の表で字に
pub(crate) mod djvu;   // 【追加 0.12341】DjVu の文書 (.djvu) の器・ページの重ね合わせ・文字の層
pub(crate) mod djvu_codec;   // 【追加 0.12341】DjVu の圧縮の復号 (ZP・BZZ・JB2・IW44)
