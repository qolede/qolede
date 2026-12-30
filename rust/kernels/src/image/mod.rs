//! 画像 (TIFF・JPEG・JBIG・メタファイル など)

pub(crate) mod tiff_unpack;   // TIFF の展開の部品
pub(crate) mod jpeg;   // JPEG の予備の復号
pub(crate) mod tiff_page;   // 【追加 0.6931】TIFF の 1 ページの復号 (JPEG のほか全部)
pub(crate) mod tiff_codec;   // 【追加 0.12651】TIFF の ZSTD・LZMA・PixarLog・SGILog と複素数の値
pub(crate) mod tiff_lerc;   // 【追加 0.12651】TIFF の LERC
pub(crate) mod jbig;   // 【追加 0.12361】JBIG・JBIG2 の入口 (TIFF のブロック・単体のファイルを TIFF に包む)
pub(crate) mod jbig1;   // 【追加 0.12361】JBIG (T.82) の復号
pub(crate) mod jbig2;   // 【追加 0.12361】JBIG2 (T.88) の復号
pub(crate) mod exif;   // 【追加 0.9471】写真の Exif の読み (属性の欄・信憑性・簡易整合確認・JPEG の予備の向き)
pub(crate) mod metafile;   // 【追加 0.9771】EMF・WMF の図を SVG の文字にする (一太郎・RTF・Office・DynaCAD・SXF の図)
pub(crate) mod metafile_canvas;   // 【追加 0.12401】単体の EMF・WMF・EMF+ を描く紙 (SVG)
pub(crate) mod metafile_play;   // 【追加 0.12401】単体の EMF・WMF の命令 (GDI)
pub(crate) mod metafile_plus;   // 【追加 0.12401】EMF+ の命令 (GDI+)
pub(crate) mod tiff_pdf;   // 【追加 0.9964】TIFF を圧縮したままのデータで PDF に包む所と RGBA を BMP にする所
pub(crate) mod jxl_jxr;   // 【追加 0.9968】JPEG XL・JPEG XR の先頭の欄と JPEG XR の画素を RGBA にする所
pub(crate) mod svgz;   // 【追加 0.9974】SVG・SVGZ の文字を見る所 (SVG らしいか・長い値を空にした下見の文字)
pub(crate) mod jpeg_scan;   // 【追加 0.11256】JPEG の区画・DCPMI (photo-auth.ts)
pub(crate) mod jpx;   // 【追加 0.10717】JPEG 2000 の頭の読み・PDF に包む・RGBA に (jpx.ts・jpx-reduce.ts)
pub(crate) mod tiff_ifd;   // 【追加 0.10974】TIFF の IFD とページの一覧 (tiff-decoder.ts の readIfd・readBigIfd・listPages)
pub(crate) mod ojpeg;   // 【追加 0.11946】旧方式の JPEG の TIFF の見出し作り
