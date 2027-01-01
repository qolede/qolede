//! 文字・文字コード・XML・JSON・ファイルの見分けなど、どの形式でも使う道具

pub(crate) mod jsutil;   // 【追加 0.9741】JS と同じ結果を出す道具 (Shift_JIS の字・空白・数の字・JSON)
pub(crate) mod textdec;   // 【追加 0.10041】バイトを文字にする所 (WHATWG Encoding、encoding_rs。JS の TextDecoder と同じ)
pub(crate) mod jsnum;   // 【追加 0.9801】JS の文字の扱い (空白・Number・parseInt) を UTF-8 のバイトで
pub(crate) mod xml;   // 【追加 0.9839】XML の読み手 (UTF-16)
pub(crate) mod yaml;   // 【追加 0.9931】YAML の読み (saphyr-parser の出来事から js-yaml の Core Schema と同じ値に)
pub(crate) mod mime;   // 【追加 0.9969】MIME (メール・MHT) の読み取り (見出し・引数・multipart・base64・quoted-printable・format=flowed)
pub(crate) mod text_encoding;   // 【追加 0.9971】文字コードの見分け (BOM・XML と HTML の宣言・推し量り・短い文字列)
pub(crate) mod csv;   // 【追加 0.9973】CSV・TSV を表にする所 (区切り・引用・セルの見分け・列の幅)
pub(crate) mod text_calc;   // 【追加 0.11973】文書・納品の小さな処理 (CSV・段落の文字・比べ合わせの組作り・分類の木など)
pub(crate) mod view_calc;   // 【追加 0.11972】画面に出す形・画素を作る小さな計算 (LandXML・Shapefile の 3D・DM と SXF の押して選ぶ・縮小画像など)
pub(crate) mod json_check;   // 【追加 0.11946】JSON の確かめと字下げ (src/app/formats/data/data-read.ts から)
pub(crate) mod sniff;   // 【追加 0.11946】ファイルの中身から形式を見分ける所
pub(crate) mod paper_pick;   // 【追加 0.11946】用紙・図枠の選び方、旧 Word の表の列そろえ
pub(crate) mod file_head;   // 【追加 0.10994】ファイルの属性の欄の頭の読み (src/app/shell/file-info.ts から)
pub(crate) mod msg;   // 【追加 0.12101】Outlook のメール (.msg) を .eml に組み直す
mod rtf_html;   // RTF に包まれた元の HTML・文字の本文を取り出す ([MS-OXRTFEX])
