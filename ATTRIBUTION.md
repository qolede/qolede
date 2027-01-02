# 出典と謝辞 Attribution & References

Qolédé をつくるときに使わせてもらった、または参考にした仕様書・ライブラリ・コード・データの一覧。

This document lists the specifications, libraries, code and data that Qolédé uses or referred to during development.

- 配布の HTML に同梱している部品の使用許諾の全文とソースの入手先は、HTML の中の注釈 (`src/html/*-license*.html`・`*-note.html`) にある。起動画面下部の「ライセンス License」の表も同じ内容。
- 各ソフトウェア、書体およびデータの権利は、それぞれの権利者に帰属する。
- Qolédé 自身の使用許諾は [GPLv3](LICENSE)。

## 1. 仕様書・規格 Specifications

形式の読み取りは、主に次の仕様書・規格に基づいて Qolédé 用に書いた。

| 出典 | 使い方 | 備考 |
|---|---|---|
| [電子納品に関する要領・基準 (国土交通省)](https://www.cals-ed.go.jp/) | 管理ファイル (INDEX_C・INDEX_D など) の読み取り、簡易整合確認 (フォルダ構成・必須項目の確かめ) | 版ごとのフォルダ構成・DTD の違いを含む |
| [SXF Ver.3.1 仕様書・SXF 表示確認要件書・CAD 製図基準](https://www.cals-ed.go.jp/cri_point/) | SXF (SFC・P21) の読み取りと描画 | 既定義の色・線種・文字の配置などを照合 |
| [DXF Reference (Autodesk)](https://help.autodesk.com/view/OARX/2024/ENU/?guid=GUID-235B22E0-A567-4CF6-92D3-38A2306D73F3) | DXF の読み取り | R12・2012・2018 の版と照合 |
| [Open Design Specification for .dwg files (ODA)](https://www.opendesign.com/files/guestdownloads/OpenDesign_Specification_for_.dwg_files.pdf) | DWG の読み取り (ビット符号・入れ物・図形) | 5.4.1 と照合 |
| [JWW データ形式 (jwdatafmt.txt)](https://www.jwcad.net/jwdatafmt.txt) | Jw_cad の JWW の読み取り | |
| [ESRI Shapefile Technical Description (1998)](https://www.esri.com/content/dam/esrisites/sitecore-archive/Files/Pdfs/library/whitepapers/pdfs/shapefile.pdf) | Shapefile (.shp・.shx・.dbf) の読み取り | |
| [Esri ASCII raster format](https://desktop.arcgis.com/en/arcmap/latest/manage-data/raster-and-images/esri-ascii-raster-format.htm) | グリッドデータ (.asc) の読み取り | |
| [TIFF Revision 6.0](https://www.itu.int/itudoc/itu-t/com16/tiff-fx/docs/tiff6.pdf)、Adobe TIFF Technical Note 2、[BigTIFF](https://libtiff.gitlab.io/libtiff/specification/bigtiff.html)、[GeoTIFF (OGC 19-008r4)](https://docs.ogc.org/is/19-008r4/19-008r4.html) | TIFF の復号 (自前のデコーダー) | 読み方が規格で決まらない所は [LibTIFF](https://libtiff.gitlab.io/libtiff/) の振る舞いに合わせた |
| [ITU-T T.82](https://www.itu.int/rec/T-REC-T.82)・[T.85](https://www.itu.int/rec/T-REC-T.85)・[T.88](https://www.itu.int/rec/T-REC-T.88) | JBIG・JBIG2 の復号 (自前。`rust/kernels/src/image/jbig1.rs`・`jbig2.rs`、0.12361 から) | 下の JBIG-KIT・jbig2dec と答えを照らした |
| 作業規程の準則 付録 7 公共測量標準図式 (国土地理院) | 数値地形図データ (DM・拡張 DM) の読み取り、取得分類コード | |
| [SIMA (日本測量システム工業会)](https://www.jsima.or.jp/sima/index.html) | SIMA (.sim) の読み取り | |
| [LandXML 1.2](http://www.landxml.org/)・J-LandXML | LandXML (3 次元設計データ) の表示 | |
| [IFC (buildingSMART、ISO 16739)](https://technical.buildingsmart.org/standards/ifc/ifc-formats/) | IFC の属性と階層の読み取り | 形状は web-ifc |
| [ISO 10303-21](https://www.iso.org/standard/63141.html) | P21 (SXF)・STEP の読み取り | |
| [OCCT BRep Format](https://dev.opencascade.org/doc/overview/html/specification__brep_format.html) | BREP の見分け | 形状は occt-import-js |
| ASPRS LAS Specification、[COPC](https://copc.io/)、[E57 (ASTM E2807)](http://www.libe57.org/)、[PCD](https://pointclouds.org/documentation/tutorials/pcd_file_format.html) | 点群の読み取り | LAZ の展開は laz-rs |
| [ECMA-376 (Office Open XML)](https://ecma-international.org/publications-and-standards/standards/ecma-376/)、[Microsoft Office File Formats ([MS-DOC] など)](https://learn.microsoft.com/en-us/openspecs/office_file_formats/) | Word・Excel・PowerPoint の表示の補い | 表示の本体は @silurus/ooxml |
| [OpenDocument 1.4 (OASIS)](https://docs.oasis-open.org/office/OpenDocument/v1.4/OpenDocument-v1.4.html) | ods・odt・odp の読み取り | |
| [RFC 9106 Argon2](https://www.rfc-editor.org/rfc/rfc9106)・[RFC 7693 BLAKE2](https://www.rfc-editor.org/rfc/rfc7693)・[XML Encryption 1.1 (W3C)](https://www.w3.org/TR/xmlenc-core1/) | 合言葉つきの OpenDocument の暗号を解く (Argon2id の鍵・AES-256-GCM・AES-256-CBC の W3C の詰め物) | RFC 9106 の試験値と照合。0.7551 から |
| [WHATWG Encoding Standard](https://encoding.spec.whatwg.org/) | 文字コードの変換 (encoding_rs の表と読み方のもと。下の 2.) | 表は WHATWG の index (CC BY 4.0)。部品の文字の読みがブラウザの TextDecoder と同じことを tests/regress/textdec-compare.mjs で確かめている。試験の Shift_JIS の表 (tests/unit/ref/sjis_jis0208.bin) は配布の HTML に入らない |
| 総務省 [全国地方公共団体コード](https://www.soumu.go.jp/denshijiti/code.html) (令和 6 年 1 月 1 日現在、政令指定都市の区を含む) | 管理ファイルの住所コードを市区町村名に引く (rust/kernels/src/delivery/lg_codes.txt。0.11342 までは src/common/lg-codes.ts) | 加工して同梱。政府標準利用規約 (第 2.0 版) に従う |

## 2. 同梱しているライブラリ・書体 Bundled Libraries and Fonts

配布の HTML の中に入っているもの。

| 名前 | ライセンス | 出典 | 使い方 |
|---|---|---|---|
| Math À CAD | GPLv3 | [github.com/yumioka/mathacad](https://github.com/yumioka/mathacad) | CAD (DXF・DWG・SXF・JWW) の読み込みと描画の元のコード |
| GNU LibreDWG (DWG 2007 形式の展開) | GPLv3 またはそれ以降 | [gnu.org/software/libredwg](https://www.gnu.org/software/libredwg/) | DWG 2007 (AC1021) の入れ物の展開を移植 (下の 4.) |
| PDFium | BSD-3-Clause, Apache-2.0 | [pdfium.googlesource.com/pdfium](https://pdfium.googlesource.com/pdfium/) | PDF の描画 |
| @embedpdf/engine-runtime-wasm32 | Apache-2.0 | [github.com/embedpdf/embed-pdf-viewer](https://github.com/embedpdf/embed-pdf-viewer) | PDFium の WebAssembly 版 (0.1129 までは @embedpdf/pdfium、MIT) |
| Emscripten (@embedpdf/engine-runtime-wasm32 の中) | MIT | [github.com/emscripten-core/emscripten](https://github.com/emscripten-core/emscripten) | PDFium の WebAssembly 化 |
| FreeType (PDFium の中) | FreeType License | [freetype.org](https://freetype.org/) | PDF の文字の描画 |
| Little CMS (PDFium の中) | MIT | [littlecms.com](https://www.littlecms.com/) | PDF の色の管理 |
| OpenJPEG (PDFium の中) | BSD-2-Clause | [github.com/uclouvain/openjpeg](https://github.com/uclouvain/openjpeg) | PDF の中の JPEG 2000 |
| libpng (PDFium の中) | PNG Reference Library License | [libpng.org/pub/png/libpng.html](https://www.libpng.org/pub/png/libpng.html) | PDF の中の画像 |
| zlib (PDFium の中) | zlib License | [zlib.net](https://zlib.net/) | PDF の中の圧縮 |
| libjpeg-turbo (PDFium の中、0.1130 から) | IJG, BSD-3-Clause, zlib | [libjpeg-turbo.org](https://libjpeg-turbo.org/) | PDF の中の JPEG |
| Abseil (PDFium の中、0.1130 から) | Apache-2.0 | [abseil.io](https://abseil.io/) | PDFium の部品 |
| ICU (PDFium の中、0.1130 から) | Unicode License v3 | [icu.unicode.org](https://icu.unicode.org/) | 文字の正規化・左右の向き (双方向) の判定 |
| HarfBuzz (PDFium の中、0.1130 から) | Old MIT | [github.com/harfbuzz/harfbuzz](https://github.com/harfbuzz/harfbuzz) | 文字の並べ方 (シェーピング) |
| Skia の一部 (PDFium の中、0.1130 から) | BSD-3-Clause | [skia.org](https://skia.org/) | 図形の重なりの計算 (path ops) |
| BIZ UDゴシック (一部の文字) | SIL OFL 1.1 | [github.com/googlefonts/morisawa-biz-ud-gothic](https://github.com/googlefonts/morisawa-biz-ud-gothic) | PDF の日本語 (埋め込まれていないゴシック) の表示を補う書体 (0.1129 から。0.1128 までは Noto Sans JP、Apache-2.0) |
| BIZ UD明朝 (一部の文字) | SIL OFL 1.1 | [github.com/googlefonts/morisawa-biz-ud-mincho](https://github.com/googlefonts/morisawa-biz-ud-mincho) | PDF の日本語 (埋め込まれていない明朝) の表示を補う書体 (0.1126 から。0.1125 までは Noto Serif JP) |
| @silurus/ooxml (Office Open XML Viewer) | MIT | [github.com/yukiyokotani/office-open-xml-viewer](https://github.com/yukiyokotani/office-open-xml-viewer) | Word・Excel・PowerPoint の表示 |
| @silurus/ooxml-legacy-office | MIT | [github.com/yukiyokotani/office-open-xml-viewer](https://github.com/yukiyokotani/office-open-xml-viewer) | 古い doc・xls・ppt の読み取り |
| @file-viewer/ppt・@web-ppt/core | Apache-2.0・MIT | [github.com/flyfish-dev/pptjs](https://github.com/flyfish-dev/pptjs)・[github.com/unStone/web-ppt](https://github.com/unStone/web-ppt) | 古い ppt の予備の読み取り (0.1082〜0.10757 に同梱。0.10758 で外し、自前の `rust/ppt` に替えた。今は開発のときの見比べ (tools/ppt-yardstick.mjs) にだけ使う) |
| @file-viewer/doc | MIT | [github.com/flyfish-dev/file-viewer](https://github.com/flyfish-dev/file-viewer) | 古い doc の 3 番目の予備の読み取り (0.1085 から) |
| mdb-reader | MIT | [github.com/andipaetzold/mdb-reader](https://github.com/andipaetzold/mdb-reader) | Access のデータベース (.mdb・.accdb) の読み取り (0.3501 から。展開・暗号・文字コードの部品は自前の物に差し替え) |
| buffer, base64-js | MIT | [github.com/feross/buffer](https://github.com/feross/buffer)、[github.com/beatgammit/base64-js](https://github.com/beatgammit/base64-js) | mdb-reader が使う Node の Buffer の代わり (0.3501 から) |
| mppwriter | MIT | [github.com/kevinmcaleer/pymppwriter](https://github.com/kevinmcaleer/pymppwriter) | MS Project の計画 (.mpp、2010 以降の形式) の読み取り (0.3504 から。0.9825 で読み方を `rust/kernels` に写した) |
| ieee754 (buffer の中) | BSD-3-Clause | [github.com/feross/ieee754](https://github.com/feross/ieee754) | 浮動小数点の読み書き (0.3501 から) |
| @silurus/ooxml-opendocument | MIT | [github.com/yukiyokotani/office-open-xml-viewer](https://github.com/yukiyokotani/office-open-xml-viewer) | OpenDocument (odt・ods・odp) の読み取り |
| MathJax, STIX Two Math (@silurus/ooxml の中) | Apache-2.0 | [github.com/mathjax/MathJax-src](https://github.com/mathjax/MathJax-src) | Office の数式 |
| Unicode Character Database 由来のデータ (@silurus/ooxml の中) | Unicode License v3 | [unicode.org/ucd](https://www.unicode.org/ucd/) | 文字の性質の表 |
| Adobe Symbol Encoding to Unicode の対応表 (@silurus/ooxml の中) | Unicode, Inc. の許諾 | [unicode.org](https://www.unicode.org/Public/MAPPINGS/VENDORS/ADOBE/symbol.txt) | Symbol 等の記号フォントの文字の変換 |
| Natural Earth の地図データ (@silurus/ooxml の中) | パブリックドメイン | [naturalearthdata.com](https://www.naturalearthdata.com/) | Excel の地図グラフ |
| Rust の部品 (@silurus/ooxml の中) | MIT, Apache-2.0 ほか | [crates.io](https://crates.io/) | WebAssembly の部品 |
| ezjww | MIT | [github.com/monozukuri-ai/ezjww](https://github.com/monozukuri-ai/ezjww) | DOS 版 Jw_cad の JWC の読み込み (0.1481 から、JWC の部分を TypeScript に移したもの。0.1600 から、その TypeScript を Qolédé 自身の Rust (rust/kernels) に写した。ezjww の WASM は同梱しない) |
| cad-viewer-plus | MIT | [github.com/cool0707/cad-viewer-plus](https://github.com/cool0707/cad-viewer-plus) | Jw_cad の特殊文字 (上付き・下付き・重ね文字) の大きさと位置 (0.3401 から、jwwSpecialText.ts の値に合わせた) |
| EZPZ File JTD (ezpzfile-jtd) | MIT | [github.com/ezpzfile/ezpzfile-jtd](https://github.com/ezpzfile/ezpzfile-jtd) | 一太郎文書の書式・用紙・表の読み取り (コードと形式資料) |
| EZPZ File CAD (ezpzfile-cad) | MIT | [github.com/ezpzfile/ezpzfile-cad](https://github.com/ezpzfile/ezpzfile-cad) | R9 以前の DWG の読み取り (0.1167 から)・3D メッシュ (glTF・OBJ・STL・FBX・3DS) の読み取り (0.1168 から、コードを写した) |
| comrak 1.5.0 (と caseless・finl_unicode・unicode-normalization・phf など) | BSD-2-Clause (使う crate は MIT・Unicode License) | [github.com/kivikakk/comrak](https://github.com/kivikakk/comrak) | Markdown の読み取り (`rust/md`。直した所は `rust/patches/comrak/README_qolede.txt`、全文は `rust/md/LICENSES.txt`。0.10001 から。0.9992 までは markdown-it) |
| markdown-it, linkify-it, mdurl, uc.micro, markdown-it-footnote | MIT | [github.com/markdown-it](https://github.com/markdown-it) | Markdown の HTML の書き方 (0.10001 から、規則を `rust/md` に写した) |
| punycode.js | MIT | [github.com/mathiasbynens/punycode.js](https://github.com/mathiasbynens/punycode.js) | Markdown のリンク (0.10001 から `rust/md/src/url.rs` に写した) |
| markdown-it-task-lists | ISC | [github.com/revin/markdown-it-task-lists](https://github.com/revin/markdown-it-task-lists) | Markdown のチェックリスト (0.10001 から、書き方を `rust/md` に写した) |
| saphyr-parser 0.5.0 (と arraydeque・thiserror) | MIT (MIT と Apache-2.0 から選択) | [github.com/saphyr-rs/saphyr](https://github.com/saphyr-rs/saphyr) | YAML の読み取り (`rust/kernels` に組み込む。全文は `rust/kernels/LICENSES.txt`。0.9931 から。0.9925 までは js-yaml) |
| DOMPurify | Apache-2.0 (MPL-2.0 との選択式) | [github.com/cure53/DOMPurify](https://github.com/cure53/DOMPurify) | HTML の安全な表示 |
| regenerator-runtime (DOMPurify の中) | MIT | [github.com/facebook/regenerator](https://github.com/facebook/regenerator) | |
| web-ifc | MPL-2.0 | [github.com/ThatOpen/engine_web-ifc](https://github.com/ThatOpen/engine_web-ifc) | IFC の形状の取り出し (書き換えずに使用)。中の予備の形の計算部品 geokernel も使う (0.1112 から) |
| IfcOpenShell (@ifcopenshell/wasm 0.9.0) | LGPL-3.0-or-later (中の Manifold は Apache-2.0、Eigen は MPL-2.0、Boost は BSL-1.0) | [github.com/IfcOpenShell/IfcOpenShell](https://github.com/IfcOpenShell/IfcOpenShell)、[github.com/elalish/manifold](https://github.com/elalish/manifold) | web-ifc で形が取れなかった IFC の物の取り直し (0.1128 から)。部品は書き換えず、接続部の new Function の 2 か所だけ読み込むときに置き換える |
| libjpeg-turbo (JPEG の予備) | IJG・BSD-3-Clause・zlib | [libjpeg-turbo.org](https://libjpeg-turbo.org/) | ブラウザで描けない JPEG (算術符号・可逆・12 ビット) の予備の復号 (0.1122 から。0.1503 から C の復号を TypeScript に移したもの、0.1599 からはそれを Qolédé 自身の Rust (rust/kernels) に写したもの。0.1502 までは @cornerstonejs/codec-libjpeg-turbo-8bit の WASM)。この部品は一部に Independent JPEG Group のソフトウェアを使っています |
| rusty_jpx 0.1.3 | Apache-2.0 | [github.com/Remade-With-Rust/remade_ffmpeg_rs](https://github.com/Remade-With-Rust/remade_ffmpeg_rs) | 大きな JPEG 2000 を縮めた解像度で復号 (`rust/jpx` で WebAssembly に組む。0.12071 から。0.14600 までは @cornerstonejs/codec-openjpeg) |
| math-core 0.9.1 (と math-core-renderer-internal・stable-arena・phf・memchr・rustc-hash など) | MIT (使う crate は MIT か、MIT との選択) | [github.com/tmke8/math-core](https://github.com/tmke8/math-core) | LaTeX の文書の数式を MathML にする (`rust/tex` で WebAssembly に組む。0.12371 から。全文は `rust/tex/LICENSES.txt`) |
| AMSFonts 3.04 (Computer Modern・Euler・MSAM・MSBM など 62 書体、Type 1) | SIL OFL 1.1 | [ctan.org/pkg/amsfonts](https://ctan.org/pkg/amsfonts) | DVI の欧文と数式の字体 (0.12371 から。American Mathematical Society。字の形は変えていない。まとめ方は `tools/tex-fonts.mjs`、全文は `rust/tex/OFL.txt`) |
| FFmpeg 9.1 (libavformat・libavcodec・libavutil・libswresample の一部) | LGPL-2.1 以降 (一部のファイルは MIT 型) | [ffmpeg.org](https://ffmpeg.org/) | AVCHD・BD の .mts・.m2ts (MPEG-TS) を MP4 に詰め替え、音 (AC-3・E-AC-3・BD の LPCM) を読む (`rust/ffmpeg` で WebAssembly に組む。0.10771 から。0.10770 までは mediabunny と @mediabunny/ac3 の中の FFmpeg)。符号化はブラウザーの AudioEncoder |
| @sunbox/occt-import-js (occt-import-js のフォーク、Open CASCADE Technology 8.0) | LGPL-2.1 (OCCT は LGPL-2.1 と Open CASCADE の例外) | [github.com/SunboX/occt-import-js](https://github.com/SunboX/occt-import-js)、[github.com/kovacsv/occt-import-js](https://github.com/kovacsv/occt-import-js)、[github.com/Open-Cascade-SAS/OCCT](https://github.com/Open-Cascade-SAS/OCCT) | STEP・IGES・BREP の形状の取り出し (0.1127 から OCCT 8.0 のフォーク。接続部の読み込み方だけ直す) |
| laz-rs (laz 0.14、依存の byteorder・num-traits) | Apache-2.0 (依存は MIT を選択) | [github.com/tmontaigu/laz-rs](https://github.com/tmontaigu/laz-rs) | LAZ の点群の展開 (`rust/laszip` で WebAssembly に組む。0.10011 から。0.10010 までは laz-perf) |
| jxl-oxide | MIT (MIT と Apache-2.0 から選択) | [github.com/tirr-c/jxl-oxide](https://github.com/tirr-c/jxl-oxide) | JPEG XL の復号 (`rust/jxl` で WebAssembly に組む) |
| moxcms・pxfm (jxl-oxide の中) | BSD-3-Clause (BSD-3-Clause と Apache-2.0 から選択) | [github.com/awxkee/moxcms](https://github.com/awxkee/moxcms) | JPEG XL の色の変換 |
| そのほか jxl-oxide が使う Rust の crate (brotli-decompressor・bytemuck・num-traits・tracing など 9 個と Rust の標準ライブラリ) | MIT・BSD-3-Clause | [crates.io](https://crates.io/) | |
| meshoptimizer (復号の部分) | MIT | [github.com/zeux/meshoptimizer](https://github.com/zeux/meshoptimizer) | glTF の meshopt 圧縮 (EXT_meshopt_compression) を戻す (0.1422 から) |
| draco-core 2.8 (Google の Draco 1.5.9 を Rust に写したもの、依存の bytemuck) | Apache-2.0 (Draco も Apache-2.0。bytemuck は MIT を選択) | [github.com/Filyus/draco-rust](https://github.com/Filyus/draco-rust)、[github.com/google/draco](https://github.com/google/draco) | glTF の Draco 圧縮 (KHR_draco_mesh_compression) を戻す (0.1423 から。0.10012 から `rust/draco` で WebAssembly に組む。0.10011 までは draco3dgltf) |
| sevenz-rust2 0.30.0 | Apache-2.0 | [github.com/hasenbanck/sevenz-rust2](https://github.com/hasenbanck/sevenz-rust2) | 7z 書庫の展開 (`rust/sevenz` で WebAssembly に組む。0.1193 からの zesven を換えた。写し `rust/patches/sevenz-rust2`) |
| そのほか sevenz-rust2 が使う Rust の crate (lzma-rust2・ppmd-rust・libbz2-rs-sys・flate2・zlib-rs など 19 個) | Apache-2.0・MIT・MIT-0・Zlib・bzip2-1.0.6 | [crates.io](https://crates.io/) | 7z の LZMA・PPMd・BZip2・Deflate (全文は `rust/sevenz/LICENSES.txt`)。0.12102 から ZIP の BZip2・LZMA・XZ・PPMd にも使い、ZIP の Zstandard には ruzstd (MIT) を同じ部品に組む。TIFF の LZMA (Compression 34925、0.12651 から) は別の版の lzma-rust2 を `rust/kernels` に組む (`rust/patches/lzma-rust2` の写し。全文は `rust/kernels/LICENSES.txt`) |
| zlib-rs | Zlib | [github.com/trifectatechfoundation/zlib-rs](https://github.com/trifectatechfoundation/zlib-rs) | Deflate の展開 (ZIP・gzip・DWF・DGN・Office の中身。`rust/kernels` に組む。0.9951 から。【追加 0.10758】.ppt の読み取り `rust/ppt` にも組む (0.10753 から)。全文は `rust/kernels/LICENSES.txt`・`rust/ppt/LICENSES.txt`) |
| deflate64 | MIT | [github.com/anatawa12/deflate64-rs](https://github.com/anatawa12/deflate64-rs) | ZIP の Deflate64 (方式 9) の展開 (`rust/kernels` に組む。0.9951 から) |
| RustCrypto の crate (sha2・md-5・sha1・blowfish・cfb-mode・argon2・blake2 とその土台の digest・cipher など) | MIT OR Apache-2.0 (MIT を選ぶ) | [github.com/RustCrypto](https://github.com/RustCrypto) | SHA-256・MD5・SHA-1・Blowfish CFB・Argon2id (ファイルの値・Office と OpenDocument の暗号。`rust/kernels` に組む。0.9952 から。全文は `rust/kernels/LICENSES.txt`) |
| crc32fast | MIT OR Apache-2.0 (MIT を選ぶ) | [github.com/srijs/rust-crc32fast](https://github.com/srijs/rust-crc32fast) | CRC-32 (ZIP・gzip・PNG。`rust/kernels` に組む。0.9952 から) |
| encoding_rs | (Apache-2.0 OR MIT) AND BSD-3-Clause (MIT を選ぶ。中の WHATWG Encoding Standard の表は BSD-3-Clause) | [github.com/hsivonen/encoding_rs](https://github.com/hsivonen/encoding_rs) | 文字コードの読み (Shift_JIS・EUC-JP・ISO-2022-JP・UTF-16 ほか。書庫の名前・メール・CSV・DM・SIMA・一太郎の図など。`rust/kernels` に組む。0.10041 から。全文は `rust/kernels/LICENSES.txt`) |
| unicode-normalization 0.1.26 | MIT OR Apache-2.0 (MIT を選ぶ。中の Unicode の表は Unicode License) | [github.com/unicode-rs/unicode-normalization](https://github.com/unicode-rs/unicode-normalization) | 座標系の名前の NFKC (`rust/kernels` に組む。0.10715 から。全文は `rust/kernels/LICENSES.txt`) |
| earcut 0.4.13 | MIT OR Apache-2.0 (MIT を選ぶ) | [github.com/georust/earcut](https://github.com/georust/earcut) | 3D の切り口のふた (閉じた輪) を三角形に分ける (`rust/kernels` に組む。0.10812 から。全文は `rust/kernels/LICENSES.txt`) |
| image-webp 0.2.5 | MIT OR Apache-2.0 (MIT を選ぶ) | [github.com/image-rs/image-webp](https://github.com/image-rs/image-webp) | 3DGS の SOG の無劣化 WebP の復号 (`rust/kernels` に組む。0.11082 から。全文は `rust/kernels/LICENSES.txt`) |
| cfb 0.12.1 (と uuid・fnv) | MIT (uuid・fnv は MIT OR Apache-2.0、MIT を選ぶ) | [github.com/mdsteele/rust-cfb](https://github.com/mdsteele/rust-cfb) | Outlook のメール (.msg) の器 (複合文書) の読み取り (`rust/kernels` に組む。0.12101 から。全文は `rust/kernels/LICENSES.txt`) |
| compressed-rtf 1.0.1 | MIT (Microsoft) | [github.com/microsoft/outlook-pst-rs](https://github.com/microsoft/outlook-pst-rs) | Outlook のメール (.msg) の圧縮した RTF の本文の展開 (同上) |
| libarchive 3.8.12 (RAR・RAR5 の読み取りだけ) | BSD-2-Clause (BLAKE2 は CC0 1.0 を選択、PPMd はパブリックドメイン) | [github.com/libarchive/libarchive](https://github.com/libarchive/libarchive) | RAR 書庫の展開 (`rust/rar` で C を WebAssembly に組む。0.4842 から。RARLAB の unrar は使わない) |
| wasi-libc (wasi-sdk 30) | MIT (Apache-2.0 WITH LLVM-exception・Apache-2.0・MIT から選択。中の musl は MIT、cloudlibc は BSD-2-Clause、dlmalloc は CC0) | [github.com/WebAssembly/wasi-libc](https://github.com/WebAssembly/wasi-libc) | RAR の部品の標準ライブラリ (全文は `rust/rar/LICENSES.txt`) |
| pl_mpeg | MIT | [github.com/phoboslab/pl_mpeg](https://github.com/phoboslab/pl_mpeg) | MPEG-1 の動画 (.mpg) の映像・MP2 の音の復号 (`rust/mpeg1` で WebAssembly に組む。0.1713 から。全文は `rust/mpeg1/LICENSE-pl_mpeg.txt`) |
| libmpeg2 (mpeg2dec) 0.5.1 | GPL-2.0 以降 | [libmpeg2.sourceforge.io](https://libmpeg2.sourceforge.io/) | MPEG-2 の動画 (.mpg・.vob・.m2v) の映像の復号 (中心の 8 本を `rust/mpeg2` で WebAssembly に組む。音の MP2 は pl_mpeg。0.3461 から。全文は `rust/mpeg2/LICENSE-libmpeg2.txt`) |
| EZPZ File XDW (ezpzxdw-core 0.4.0、コミット dfd9896) | MIT | [github.com/ezpzfile/ezpzfile-xdw](https://github.com/ezpzfile/ezpzfile-xdw) | DocuWorks の文書 (.xdw)・バインダー (.xbd) の読み取り (`rust/xdw/ezpzxdw-core` に写し、`rust/xdw` で WebAssembly に組む)。ページを canvas に描く所 (`src/app/formats/xdw/xdw-paint.ts`) は同じ作者のエディタから写した。0.2662 から |
| DjVuLibre 3.5.28 | GPL-2.0-or-later | [djvu.sourceforge.net](https://djvu.sourceforge.net/) | DjVu (.djvu・.djv) の読み取り (`rust/kernels/src/book/djvu.rs`・`djvu_codec.rs`) の参考。DjVu 3 仕様書に沿って Rust で書き、符号の表と、仕様書だけでは決まらない細部 (層の拡大縮小・丸め方) を DjVuLibre に合わせた。答え合わせにも使った。DjVuLibre のプログラムそのものは同梱しない。0.12341 から |
| そのほか ezpzxdw-core が使う Rust の crate (serde・serde_json・encoding_rs など) | MIT (MIT と Apache-2.0 から選択)・BSD-3-Clause (encoding_rs の中の WHATWG の表) | [crates.io](https://crates.io/) | 全文は `rust/xdw/LICENSES.txt` |
| brotli-decompressor 6.4.2 (と alloc-no-stdlib・alloc-stdlib) | BSD-3-Clause (BSD-3-Clause と MIT から選択) | [github.com/dropbox/rust-brotli-decompressor](https://github.com/dropbox/rust-brotli-decompressor) | 同梱の部品を Brotli から広げる (`rust/brotli` で WebAssembly に組む。全文は `rust/brotli/LICENSES.txt`。0.9711 から) |
| jxrlib (@kreijstal/jxrlib-wasm) | BSD-2-Clause | [github.com/4creators/jxrlib](https://github.com/4creators/jxrlib) | JPEG XR (HD Photo) の復号 |
| Leaflet | BSD-2-Clause | [github.com/Leaflet/Leaflet](https://github.com/Leaflet/Leaflet) | GeoJSON・KML・GML・Shapefile などの地図 |
| Animated Glowing Gradient Border | MIT | [codepen.io/StarKnightt/pen/qBvXKwx](https://codepen.io/StarKnightt/pen/qBvXKwx) | 起動画面のボタンの光る縁 |

## 3. 外から読むデータ Online Data

| 名前 | 使用条件 | 出典 | 使い方 |
|---|---|---|---|
| 地理院タイル (標準地図・写真) | 国土地理院コンテンツ利用規約 (出典の明示) | [maps.gsi.go.jp/development/ichiran.html](https://maps.gsi.go.jp/development/ichiran.html) | 地図の背景。オンラインのときだけ読む (同梱しない) |
| BIZ UDゴシック・BIZ UD明朝の太字 | SIL OFL 1.1 | jsDelivr | オンラインのときだけ読む (同梱しない) |

## 4. 移植・参考にしたコード Code References

| 出典 | ライセンス | 何を参照したか | どう使ったか |
|---|---|---|---|
| [Math À CAD](https://github.com/yumioka/mathacad) | GPLv3 | DXF・DWG (R2004・R2007・R2010)・SXF・JWW の読み取りと描画 | Java のコードを TypeScript に移植して CAD の読み込みの元にした (`src/cad-engine`)。その後、仕様書と照らして直し・足している |
| [LibreDWG](https://www.gnu.org/software/libredwg/) の [decode_r2007.c](https://github.com/LibreDWG/libredwg/blob/master/src/decode_r2007.c) | GPLv3+ | R2007 の入れ物 (RS の並べ替え、LZ77 の展開、ページ・セクションの表) | Math À CAD 経由で移植 (`src/cad-engine/dwg/r2007.ts`)。図形の読み取りは ODA の仕様書に基づく |
| [LibreDWG](https://www.gnu.org/software/libredwg/) の [dwg.spec](https://github.com/LibreDWG/libredwg/blob/master/src/dwg.spec)・[header_variables.spec](https://github.com/LibreDWG/libredwg/blob/master/src/header_variables.spec) など (Copyright (C) Free Software Foundation, Inc.) | GPLv3+ | DWG の図形・表・ヘッダーの版ごとの並び (0.1211〜) | 並びを照らして TypeScript で書いた (`src/cad-engine/dwg/base.ts`・`dwg-annot.ts`・`dwg-helpers.ts`)。答え合わせに test-data の見本を使った (見本は同梱していない) |
| [EZPZ File JTD](https://github.com/ezpzfile/ezpzfile-jtd) | MIT | 一太郎 (jtd・jtdx) の書式・用紙・表 | コードと形式資料を移植 (`src/office-core/jtd/jtdx.ts` など) |
| [EZPZ File CAD](https://github.com/ezpzfile/ezpzfile-cad) | MIT | R9 以前の DWG (AutoCAD 1.x〜R9) の並び (`src/cad/dwg/old.ts`) | 並びの解析結果に従って自前の R12 の読み取りを広げた (`src/cad-engine/dwg/r12.ts`)。見本は LibreDWG の test-data で確かめた。0.1168 から 3D メッシュの読み取り (`src/cad/mesh`) のコードを写した (`src/mesh/`)。0.1169 の描き方 (`src/cad/draw2d.ts` の格子の索引・時間で区切る描き方) は考え方だけ、0.1170 の図枠の見つけ方 (`src/cad/frames.ts`) は書き直して使った (`src/app/formats/cad/cad-frames.ts`) |
| [LibreCAD の libdxfrw](https://github.com/LibreCAD/LibreCAD) の DRW_MPolygon と LibreDWG の dwg.spec | GPL-2.0+・GPLv3+ | DWG・DXF の MPOLYGON の並び | 情報だけ使って自前で書いた (0.1171、`src/cad-engine/dwg/hatch.ts` の readDwgMPolygon。コードは写していない)。見本は LibreCAD の試験用の DWG で確かめた (同梱していない) |
| [dxf-viewer](https://github.com/yamagame/dxf-viewer) | MIT | 図面で測るときの交点に吸い付く操作・線を押して画層を出す操作・符号つきの ΔX・ΔY と続けて測る操作 | 操作の考え方だけを参考にして自前で書いた (`src/cad-engine/common/pick.ts`・`src/app/formats/cad/cad-tools.ts`。コードは写していない。0.1351 から) |
| [OpenJTD rjtd と形式資料](https://github.com/OpenJTD/rjtd) | Apache-2.0 | 一太郎文書の構造 | 読み取りの移植元の資料 (`src/office-core/jtd/entry.ts`) |
| [tika-jtd](https://github.com/KHiyowa/tika-jtd) | Apache-2.0 | 一太郎文書の本文の取り出し | 参考 |
| [OpenJTD corpus](https://github.com/OpenJTD/corpus) | Apache-2.0 | 一太郎 2026 で作ったルビの見本 (rb15) とその PDF | 読みが親文字より長いときの親文字の揃えを確かめた (0.7131、`src/styles/30-viewers.css`。見本は同梱していない) |
| [JBIG-KIT](https://www.cl.cam.ac.uk/~mgk25/jbigkit/) 2.1 (Markus Kuhn) | GPL-2.0+ | JBIG の復号の手順と、決定的予測の表 | 手本にして自前で書いた (0.12361、`rust/kernels/src/image/jbig1.rs`)。表の値は規格と同じ |
| [jbig2dec](https://jbig2dec.com/) (Artifex Software) | AGPL-3.0+ | JBIG2 の復号の答え合わせ | 結果と規格の表の値を突き合わせただけで、コードは写していない (0.12361、`rust/kernels/src/image/jbig2.rs`) |
| [Namazu](http://www.namazu.org/) 2.0.21 の filter/taro56.pl | GPL-2.0+ | 一太郎 Ver.5・6 の本文の位置と制御の並びの長さ | 決まりを移して自前で書いた (0.11921、`rust/kernels/src/jtd/taro_old.rs`)。同じ配布物の試験用の文書を見て Ver.4 の形も確かめた (見本は同梱していない) |
| [libwps](https://libwps.sourceforge.net/) 0.4.14 | MPL-2.0・LGPL-2.1+ | Lotus 1-2-3 (WK1・WK3・WK4・123) の記録の並び | 形式の説明として読み、自前で書いた (0.11921、`rust/kernels/src/office/excel/lotus.rs`。コードは同梱していない) |
| [Gnumeric](https://gitlab.gnome.org/GNOME/gnumeric) の plugins/lotus-123/lotus.c (The Gnumeric の作者たち) | GPL-2.0 または GPL-3.0 (どちらかを選ぶ) | 1-2-3 の 240 色の表 (lotus_color_table) | 表の値を移した (0.12931、`rust/kernels/src/office/excel/lotus.rs`。ほかのコードは写していない) |
| [MPXJ](https://github.com/joniles/mpxj) 15.0.0 (Jon Iles) | LGPL-2.1+ | MS Project の .mpp の版ごと (2000〜2003・2007・2010 以降) の並び、消した記録・空の行・手動の作業・合言葉の印の見分け | 読み方を参考にして自前で書き、試験データで答え合わせをした (0.12321、`rust/kernels/src/office/mpp.rs`。コードと見本は同梱していない) |
| [msg-extractor](https://github.com/TeamMsgExtractor/msg-extractor) | GPL-3.0 | Outlook の .msg の署名つきメール (smime.p7m) の扱い | 情報だけ使って自前で書いた (0.12322、`rust/kernels/src/base/msg.rs`・`mime.rs`。コードと見本は同梱していない) |
| [libvisio](https://github.com/LibreOffice/libvisio) の VSDContentCollector.cpp | MPL-2.0 | Visio の塗りの模様・グラデーションの番号と向きの対応、FillGradientDir の中心 | 対応だけ参考にして自前で書いた (0.12324、`rust/kernels/src/office/visio/layout.rs`。コードは写していない) |
| [ezdgn](https://github.com/monozukuri-ai/ezdgn) | MIT | MicroStation DGN の形式の決まり | 文書とソースで確かめて自前で書いた (コードは同梱していない) |
| [ezdwf](https://github.com/monozukuri-ai/ezdwf) | MIT | DWF・DWFx の形式の決まり | ソースで確かめて自前で書いた (コードは同梱していない) |
| [ezsxf](https://github.com/monozukuri-ai/ezsxf) | MIT | SXF の表題欄の属性・注記の項目の並び | 文書とソースで確かめて自前で書いた (コードは転載していない) |
| [document-svg](https://github.com/ryusui-hiro/document-svg) の SXF_FIDELITY.md | MIT OR Apache-2.0 | 寸法の数字と描いた長さを照らす考え | 考え方だけを参考に自前で書いた (0.7902、`src/cad-engine/sxf/check.ts` の dimNote。コードは写していない) |
| [morivis](https://github.com/forestacdev/morivis) | CC BY-NC-SA 4.0 | SXF の座標を平面直角座標として地図に置く考え方 | 考え方だけを参考にした (0.7901、`src/app/formats/geo/cad-geo.ts` の SxfGeo。コードは写していない) |
| 北九州市 道路台帳数値基図 (BODIK オープンデータ) | CC BY 4.0 | 測地座標系の部分図を持つ実物の SFC | X・Y の並びと平面直角座標の系を確かめた (0.7901。データは同梱していない) |
| [calibre](https://github.com/kovidgoyal/calibre) の ebooks/mobi/reader・huffcdic (Copyright Kovid Goyal) | GPL-3.0 | Mobipocket・Kindle (KF8) の見出し・索引・圧縮・行き先の読み方 | 読み方を参考に自前で書いた (0.12391、`rust/kernels/src/book/mobi.rs`)。答え合わせの見本を作るのにも使った (同梱していない) |
| [foliate-js](https://github.com/johnfactotum/foliate-js) の mobi.js (Copyright (c) 2022 John Factotum) | MIT | 同上 (HUFF/CDIC の展開、INDX・NCX の読み方) | 読み方を参考に自前で書いた (0.12391、`rust/kernels/src/book/mobi.rs`) |
| [青空文庫](https://www.aozora.gr.jp/) の注記一覧 | 公開の資料 | 青空文庫の書式の注記・ルビ・外字の書き方 | 自前で書いた (0.12391、`rust/kernels/src/book/aozora.rs`)。外字注記辞書は答え合わせだけに使った (同梱していない) |
| [aozorahack/specs](https://github.com/aozorahack/specs) の aozora-text.md | 公開の資料 | 青空文庫の書式の字の種類 | 突き合わせに使った (0.12391。写していない) |
| [x0213.org](https://x0213.org/codetable/) の JIS X 0213:2004 の対応表 | 自由に使える | 面区点と Unicode の対応 | 答え合わせだけに使った (0.12391。同梱していない) |
| [CJKVI Database の IDS](https://github.com/cjkvi/cjkvi-ids) の ids.txt (Copyright (c) 2014-2017 CJKVI Database、[CHISE IDS Database](https://www.chise.org/) をもとにしたもの) | GPL-2.0 以降 | 漢字の部品の表 | 使う範囲の字を詰めて同梱した (0.12391、`rust/kernels/src/book/ids.bin`、作るのは `tools/ids-pack.mjs`)。番号の無い外字の説明を字にするのに使う |
| [OpenDocument-Engine-Suite](https://github.com/Spuds0588/OpenDocument-Engine-Suite) | MIT | ods・odt・odp の読み取り | 参考にして自前で書いた (コードは写していない) |
| [odf-kit](https://github.com/GitHubNewbie0/odf-kit) | Apache-2.0 | ods・odt の読み取り | 参考にして自前で書いた (コードは写していない) |
| [OpenDocument.core](https://github.com/opendocument-app/OpenDocument.core) | MPL-2.0 | 合言葉つきの OpenDocument の 3 つの暗号の形 (部品ごとの AES-256-CBC・Blowfish CFB、丸ごとの AES-256-GCM + Argon2id) と manifest の読み方 | 読み方だけを参考にして自前で書いた (`src/office-core/odf/crypt.ts`・`src/common/blowfish.ts`・`rust/kernels/src/codec/argon2.rs`。コードは写していない。0.7551 から) |
| [ezdxf](https://github.com/mozman/ezdxf) | MIT | ビューポートの変換、画像の置き方の式、既定の色の表 | 式・表を照合し、読み取りの答え合わせに使った (コードは写していない) |
| [acadrust](https://github.com/hakanaktt/acadrust) | MPL-2.0 | DWG の LEADER の引っかけ線を付ける決まり (derived_hookline_enabled)、R2018 の MTEXT の段組みの並び (read_mtext) | 情報だけ使って自前で書いた (0.8204・0.8205、`src/cad-engine/dwg/base.ts`。コードは写していない) |
| [cadkit](https://github.com/TNYCL/cadkit) の docs/dgn/FORMAT_NOTES.md | MIT OR Apache-2.0 | DGN V8 の隠した要素・穴・レベルの表示の印、塗りの属性、タグ (型 37) の並び | 文書で確かめて自前で書いた (`src/cad-engine/dgn/v8.ts`、コードは写していない) |
| [lhasa](https://github.com/fragglet/lhasa) | ISC | LZH の -lh1- (LHarc 1.x) の符号の表と辞書の初めの中身 | 説明で確かめて自前で書いた (`src/common/archive/lh5.ts`、コードは写していない)。試験用の実物の書庫で答え合わせ (リポジトリには入れていない) |

## 5. 開発・試験だけに使う道具 Development Tools

配布の HTML には入らない。

| 名前 | ライセンス | 出典 | 使い方 |
|---|---|---|---|
| Vite | MIT | [github.com/vitejs/vite](https://github.com/vitejs/vite) | 組み立て |
| vite-plugin-singlefile | MIT | [github.com/richardtallent/vite-plugin-singlefile](https://github.com/richardtallent/vite-plugin-singlefile) | 1 つの HTML にまとめる |
| TypeScript | Apache-2.0 | [github.com/microsoft/TypeScript](https://github.com/microsoft/TypeScript) | 型検査 |
| Vitest | MIT | [github.com/vitest-dev/vitest](https://github.com/vitest-dev/vitest) | 単体試験 |
| happy-dom | MIT | [github.com/capricorn86/happy-dom](https://github.com/capricorn86/happy-dom) | 単体試験の DOM |
| Playwright | Apache-2.0 | [github.com/microsoft/playwright](https://github.com/microsoft/playwright) | 回帰試験の画面撮り |
| pixelmatch | ISC | [github.com/mapbox/pixelmatch](https://github.com/mapbox/pixelmatch) | 画面の比較 |
| pngjs | MIT | [github.com/pngjs/pngjs](https://github.com/pngjs/pngjs) | 画面の比較 |
| PostCSS | MIT | [github.com/postcss/postcss](https://github.com/postcss/postcss) | CSS の確かめ |
| cad-geometry-test-suite | MIT | [github.com/Coreyk888/cad-geometry-test-suite](https://github.com/Coreyk888/cad-geometry-test-suite) | CAD の試験の見本集。試験のときに取ってくる (同梱しない、`tests/fixtures/cgts-fetch.mjs`) |
| omd-test-drawings | CC0-1.0 | [github.com/005SNN/omd-test-drawings](https://github.com/005SNN/omd-test-drawings) | AutoCAD LT 2027 で作った DWG と DXF の対・印刷した PDF の見本集。DWG と DXF の読み取りを比べる試験に使う (同梱しない、`QD_OMD_SAMPLES`。0.8201〜) |
| @cornerstonejs/codec-libjpeg-turbo-8bit | MIT・ISC (libjpeg-turbo は IJG・BSD-3-Clause・zlib) | [github.com/cornerstonejs/codecs](https://github.com/cornerstonejs/codecs) | JPEG の予備の復号 (0.1503〜0.1598 は TypeScript、0.1599 から Rust) の答え合わせ (`tests/unit/jpeg-decode-1503.test.ts`)。0.1502 までは同梱していた |
| tifffile・Pillow・NumPy・imagecodecs・laspy・lazrs (Python) | BSD-3-Clause・BSD-2-Clause・MIT-CMU・Apache-2.0 ほか | [pypi.org](https://pypi.org/) | 試験の見本の作成と答え合わせ (`tests/fixtures/*.py`) |

## 6. 注記 Notes

- 0.1128 までの Noto Sans JP は、同梱の書体 (Noto Sans Japanese 1.000、取り寄せ元 @embedpdf/fonts-jp) の記録のとおり Apache-2.0 とした。0.207 までは SIL OFL 1.1 と書いていたが誤りで、0.208 で直した。BIZ UD明朝 (0.1126 から。取り寄せ元 @expo-google-fonts/biz-udmincho) は SIL OFL 1.1 (0.1125 までの Noto Serif JP も同じ)。BIZ UDゴシック (0.1129 から。取り寄せ元 @expo-google-fonts/biz-udgothic) も SIL OFL 1.1。
- Portions of this software are copyright © 1996-2026 The FreeType Project ([www.freetype.org](https://freetype.org/)). All rights reserved.
- TIFF の PixarLog・SGILog の展開 (`rust/kernels/src/image/tiff_codec.rs`) は LibTIFF の tif_pixarlog.c・tif_luv.c・uvcode.h を、LERC の展開 (`tiff_lerc.rs`) は [Esri の Lerc](https://github.com/Esri/lerc) (Apache-2.0、Copyright Esri) の Lerc2・BitStuffer2・Huffman・fpl と LibTIFF の tif_lerc.c を写した (Rust に書き直した)。LibTIFF: Copyright (c) 1988-1997 Sam Leffler、(c) 1991-1997 Silicon Graphics, Inc. (libtiff の許諾)。
- TIFF・CAD などで、規格だけでは見え方が決まらない所は、上の参考の実装や LibTIFF の振る舞いと答えを照らして決めた。照らすのに使った実装のコードは取り込んでいない。

## 謝辞 Acknowledgments

AIのナビゲーションのもと、オープンソースの広大な智慧によって命を吹き込まれました。AIの手を借りて開発された本ソフトウェアですが、その土台はすべて先人たちの偉大な成果の上に成り立っています。この挑戦を可能にしてくれたすべての作者、貢献者、そしてデータ提供者の皆様に心より感謝申し上げます。

Brought to life with AI, grounded in open-source wisdom. While AI guided our hands, this software stands entirely on the shoulders of giants. Our heartfelt gratitude goes out to the creators, contributors, and data providers whose open-source work made this entire journey possible.
