//! 一太郎

pub(crate) mod scan;   // 【追加 0.9371】一太郎の読み取りのうち、バイトをなめる所
pub(crate) mod jtdx;   // 【追加 0.9861】一太郎 2004 以降の書式付きの本文 (段落・表・用紙・柱・枠・文字枠・脚注・背景・書体) を JSON に
pub(crate) mod pic;   // 【追加 0.9891】一太郎の埋め込みの画像 (JPEG・PNG・GIF・DIB)・JSSnapShot32 の画像と文字・図 (gciSvg)・埋め込みと枠の組
pub(crate) mod blocks;   // 【追加 0.10611】一太郎の本文の字句を段落・表・改ページ・画像の参照の組 (blocks) にする所と枠 (LayoutBoxText) の文字
pub(crate) mod fig;   // 【追加 0.10651】一太郎の図形 (/FigureData の FDMVector) を SVG にする所と /Frame の種類 4 の枠に結ぶ所
pub(crate) mod sheets;   // 【追加 0.10652】一太郎のシート (複数の文書) の並び (/ObjectSheets の SheetInfo・DocItemInfo・OleSheet/ItemInfo)
pub(crate) mod read;   // 【追加 0.10731】一太郎の文書 1 枚の読みの段取り (jtd-read.ts の readJtd。読む順・図の見分けの順・図形と画像の置き場・数え・注意書き)
pub(crate) mod taro_fig;   // 【追加 0.12001】古い一太郎に貼った花子の図
pub(crate) mod taro_old;   // 【追加 0.11921】一太郎 Ver.4〜6 の文書の本文の文字と用紙
