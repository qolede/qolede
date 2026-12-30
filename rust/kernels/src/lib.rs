// 【追加 0.1591】計算の芯を集めた WebAssembly (作者の基準「TypeScript と速さが同程度以上なら WebAssembly にする」、
// reports/WASM化の再検討2_1541.md)。【変更 0.9951】crate は原則使わず、公開の仕様で広く使われる処理だけ成熟した OSS の crate を使う (rust/kernels/Cargo.toml)。TypeScript の版をそのまま写し、出力・壊れの見分けを同じにした。
// JS との受け渡し: alloc(n) で受け皿をもらってデータを置き、計算の関数を呼ぶ。出力は result_ptr()・result_len() から写して
// result_clear() で放す。受け皿は free(p, n) で放す。状態の値: 0 = できた、1 = 壊れている、2 = 上限を超えた。
// 呼ぶ所は src/common/kernels.ts。
use std::vec::Vec;

mod inflate;   // 【変更 0.9951】Deflate・Deflate64 の展開は zlib-rs と deflate64 (0.1591〜0.9943 の自前の inflate_raw・inflate64・zip_inflate は消した)
mod lzh;   // LZH の展開
mod zip_crypto;   // 暗号化した ZIP の復号
mod crc32;   // CRC-32
mod e57;   // E57 の読み
mod compare;   // 比べ合わせの計算
mod textpts;   // 文字の点群の行の読み
mod tiff;   // TIFF の展開の部品
mod jpeg;   // JPEG の予備の復号
mod jwc;   // JWC の展開の部品
mod jwc_doc;   // 【追加 0.9942】JWC・JWK を図形の並びに (jww.rs の JwcOut)
mod sha256;   // 【追加 0.1631】0.1630 までは別の部品 rust/sha256
mod dwg;   // 【追加 0.6341】DWG の区画のページの展開
mod dwg_bits;   // 【追加 0.9851】DWG のオブジェクトのビット読み (DwgBitReader と同じ振る舞い)
mod dwg_obj;   // 【追加 0.9851】DWG のオブジェクトを開く所・図形の共通の見出しと共通のハンドル
mod dwg_ent;   // 【追加 0.9871】DWG の図形ごとの本体の読み (段 2 から 1〜2 種ずつ)
mod dwg_tbl;   // 【追加 0.10892】DWG の表のオブジェクト (画層など) の読み
mod adpcm;   // 【追加 0.6343】ADPCM の音
mod dcz;   // 【追加 0.6344】DynaCAD の図形の本体を戻す
mod dxf;   // 【追加 0.6346】テキストの DXF の行分け
mod dxf_enc;   // 【追加 0.10051】DXF の文字コードの決め方
mod dxf_tables;   // 【追加 0.10621】DXF の HEADER と表 (LAYER・LTYPE・STYLE・BLOCK_RECORD) の読み
mod dxf_doc;   // 【追加 0.10052】DXF の字句・節の切り分け (群コードの並びを部品の中に持つ)
mod cad_geom;   // 【追加 0.11002】CAD の共通の後始末のうち形の計算 (ハッチングの境界の辺を点に)
mod cad_dim;   // 【追加 0.11054】寸法のブロックの無い寸法の組み立て (dim-build.ts の計算)
mod cad_mline;   // 【追加 0.11055】多重線の組み立て (mline.ts の計算)
mod cad_build;   // 【追加 0.11056】注釈の図形の組み立て (annot.ts の build* の計算)
mod cad_spline;   // 【追加 0.11111】通過点のスプラインの制御点とノット (transform.ts の fromFitPoints の計算)
mod cad_mtext;   // 【追加 0.11114】図面の文字の書き方の印 (decodeCadTextCodes)。MTEXT の書式の読みと組み版もここへ
mod cad_annot;   // 【追加 0.10855】DXF と DWG で分け合う注記の読み (MTEXT の段組み)
mod dxf_objects;   // 【追加 0.10860】DXF の OBJECTS の残り (描く順・切り抜き・地理的位置・図面のプロパティ) と ACDSDATA の読み
mod geom_thumb;   // 【追加 0.10871】3D の形と点群の一覧の縮小画像 (z バッファーの小さな描き手)
mod tiff_page;   // 【追加 0.6931】TIFF の 1 ページの復号 (JPEG のほか全部)
mod tiff_codec;   // 【追加 0.12651】TIFF の ZSTD・LZMA・PixarLog・SGILog と複素数の値
mod tiff_lerc;   // 【追加 0.12651】TIFF の LERC
mod jbig;   // 【追加 0.12361】JBIG・JBIG2 の入口 (TIFF のブロック・単体のファイルを TIFF に包む)
mod jbig1;   // 【追加 0.12361】JBIG (T.82) の復号
mod jbig2;   // 【追加 0.12361】JBIG2 (T.88) の復号
mod dcz_doc;   // 【追加 0.6941】DynaCAD の読み取り (本体の直し・表・画像・縮小画像との見比べ)
mod dcz_layout;   // 【追加 0.10941】DynaCAD の部品・まとまり・部分図・画像の名前の振り分け
mod dcz_emit;   // 【追加 0.10942】DynaCAD の図形を出す所 (dczEmitter)
mod sxf_text;   // 【追加 0.6951】SXF (P21・SFC) の文字をインスタンス・フィーチャに切り分ける
mod sxf_ap202;   // 【追加 0.6952】SXF (P21 AP202) のインスタンスを蓄えて表を作る (第 2 段)
mod sxf_feat;   // 【追加 0.10971】SXF のフィーチャの形 (SFC・P21) の図面の組み立て
mod sxf_sfc;   // 【追加 0.9691】SFC の第 2 段 (形の図形の引数の数を読む)
mod jww;   // 【追加 0.6961】Jw_cad の JWW・JWS のバイトをなめる所 (読んだ値のテープ)
mod jww_image;   // 【追加 0.10021】Jw_cad の画像を置く文字を枠に・埋め込み文字の見分け
mod jww_pages;   // 【追加 0.9943】Jw_cad の図面を用紙に並べる
mod jww_text;   // 【追加 0.9941】Jw_cad の文字の形 (特殊文字・字送り・縦字)
mod argon2;   // 【追加 0.7551】Argon2id (合言葉つきの OpenDocument の鍵)
mod epub;   // 【追加 0.9031】EPUB の XML の読み (目録・目次の木と本文で探す文字)
mod jtd;   // 【追加 0.9371】一太郎の読み取りのうち、バイトをなめる所
mod cfb;   // 【追加 0.9371】複合文書のセクタの鎖
mod demux;   // 【追加 0.9381】MPEG のプログラムストリーム・MPEG-TS を映像と音に分ける (DVD の .vob など)、AC-3・ADTS の区切り、DVD の LPCM
mod avi;   // 【追加 0.9381】AVI の見出し (hdrl) とチャンクの位置の並び (idx1・movi)
mod disc;   // 【追加 0.9381】CD・DVD・BD のイメージ (ISO 9660・UDF) の目次のバイトをなめる所
mod landxml;   // 【追加 0.9391】大きな LandXML の面 (Pnts・Faces) の点・三角形を読む
mod lx_align;   // 【追加 0.10943】LandXML の平面線形 (直線・円弧・クロソイド・交点) と測点の距離
mod lx_prof;   // 【追加 0.10944】LandXML の縦断・横断・測点の付け替え
mod geotech;   // 【追加 0.10945】地質・土質の XML で分け合う表 (測地系)
mod soil;   // 【追加 0.10945】土質試験結果一覧表・データシートの読み
mod boring;   // 【追加 0.10946】ボーリング交換用データ (柱状図) の読み
mod spec_tables;   // 【追加 0.11011】簡易整合確認と本体の表示が使う表 (住所コード・試験コード・図面のファイル名・JIS X 0208・DTD)
mod spec_xml;   // 【追加 0.11011】簡易整合確認の管理ファイルの中身
mod spec_names;   // 【追加 0.11012】簡易整合確認の根・名前と置き場所・フォルダの中身・要領の版・直し方の文
mod scan_meta;   // 【追加 0.11071】フォルダを開いたときの管理ファイルの 1 回目のなめ (根の名前・フォルダ名と日本語名・後で使うか)
mod geo_photo;   // 【追加 0.9411】写真地図の重ねの GeoTIFF の座標のタグとワールドファイル
mod plane;   // 【追加 0.9411】平面直角座標と緯度経度の変換 (三角関数は JS の Math を import)
mod dgn;   // 【追加 0.9421】DGN V7・V8 の読み取りのうちバイトをなめる所 (手順の並びを返す)
mod shp;   // 【追加 0.9431】ESRI Shapefile の図形 (.shp)・索引 (.shx) の読み取り
mod dbf;   // 【追加 0.9431】dBASE の表 (.dbf) のヘッダー・行の値・メモ
mod ifc;   // 【追加 0.9441】IFC (STEP の文字) の流し読み (文に切り、番号・種類・残す行を JS に渡す)
mod w2d;   // 【追加 0.9451】DWF の W2D の読み取り (dwf-w2d.ts の decodeW2d)
mod pdf_facts;   // 【追加 0.9461】PDF の簡易な確かめの文字探し
mod exif;   // 【追加 0.9471】写真の Exif の読み (属性の欄・信憑性・簡易整合確認・JPEG の予備の向き)
mod acis;   // 【追加 0.9481】DWG・DXF の ACIS (3D のソリッドの形) の読みと上から見た辺
mod proxy_gfx;   // 【追加 0.9481】DWG・DXF の代理図形 (proxy entity graphics)
mod grid;   // 【追加 0.9701】グリッドデータの数の読み・段彩・3D の網
mod shp_view;   // 【追加 0.9721】Shapefile の本体の側の座標系の定義 (.prj)・文字コードの決め方・地物の選び方
mod dwg_r12;   // 【追加 0.9731】R12 以前の DWG (AutoCAD 1.x〜R11/R12) の読み取り
mod cad_draw;   // 【追加 0.10741】図面の 1 コマの描く手順 (命令の束) を作る
mod cad_gl;     // 【追加 0.10742】図面の線・円・円弧・折れ線・塗りを GPU (WebGL2) に送る並び
mod jsutil;   // 【追加 0.9741】JS と同じ結果を出す道具 (Shift_JIS の字・空白・数の字・JSON)
mod textdec;   // 【追加 0.10041】バイトを文字にする所 (WHATWG Encoding、encoding_rs。JS の TextDecoder と同じ)
mod dm_codes;   // 【追加 0.9741】DM の分類コードの名前
mod dm;   // 【追加 0.9741】数値地形図データ (DM) の読み取り
mod sima;   // 【追加 0.9741】SIMA の読み取り
mod jtdx;   // 【追加 0.9861】一太郎 2004 以降の書式付きの本文 (段落・表・用紙・柱・枠・文字枠・脚注・背景・書体) を JSON に
mod jtd_pic;   // 【追加 0.9891】一太郎の埋め込みの画像 (JPEG・PNG・GIF・DIB)・JSSnapShot32 の画像と文字・図 (gciSvg)・埋め込みと枠の組
mod jtd_blocks;   // 【追加 0.10611】一太郎の本文の字句を段落・表・改ページ・画像の参照の組 (blocks) にする所と枠 (LayoutBoxText) の文字
mod jtd_fig;   // 【追加 0.10651】一太郎の図形 (/FigureData の FDMVector) を SVG にする所と /Frame の種類 4 の枠に結ぶ所
mod jtd_sheets;   // 【追加 0.10652】一太郎のシート (複数の文書) の並び (/ObjectSheets の SheetInfo・DocItemInfo・OleSheet/ItemInfo)
mod jtd_read;   // 【追加 0.10731】一太郎の文書 1 枚の読みの段取り (jtd-read.ts の readJtd。読む順・図の見分けの順・図形と画像の置き場・数え・注意書き)
mod metafile;   // 【追加 0.9771】EMF・WMF の図を SVG の文字にする (一太郎・RTF・Office・DynaCAD・SXF の図)
mod metafile_canvas;   // 【追加 0.12401】単体の EMF・WMF・EMF+ を描く紙 (SVG)
mod metafile_play;   // 【追加 0.12401】単体の EMF・WMF の命令 (GDI)
mod metafile_plus;   // 【追加 0.12401】EMF+ の命令 (GDI+)
mod pts;   // 【追加 0.9781】点群の読み取りの芯 (間引き・決まった長さの記録・PCD の LZF)
mod mesh;   // 【追加 0.9791】3D メッシュの組み立て (addMesh・倍率と範囲・目立つ辺・2 進の STL)
mod jsnum;   // 【追加 0.9801】JS の文字の扱い (空白・Number・parseInt) を UTF-8 のバイトで
mod obj;   // 【追加 0.9801】Wavefront OBJ の読みの芯
mod ply;   // 【追加 0.9801】PLY の面の読みの芯
mod tds;   // 【追加 0.9801】3DS の物ごとの法線と三角形
mod fbx;   // 【追加 0.9801】FBX の形の多角形を材質ごとの三角形に
mod gltf;   // 【追加 0.9801】glTF の accessor の読み・帯と扇・線
mod pts_view;   // 【追加 0.9811】点群の画面の操作 (描く点の選び・断面の帯・格子・切り出し・選ぶ点・LAS と CSV の書き出し)
mod mesh_cut;   // 【追加 0.10812】3D の形の断面 (切り口の線・ふた) と光線 (IFC・STEP・3D メッシュの画面)
mod office_crypt;   // 【追加 0.9821】Office の暗号 (MD5・SHA-1・RC4・XOR 難読化・Blowfish CFB)
mod xls;    // 【追加 0.9822】Excel 97-2003 のシートのセルの値を並べる
mod vsd;    // 【追加 0.9823】Visio (.vsd) の縮めたストリームをほどく・チャンクに分ける
mod mdb;    // 【追加 0.9824】Access のデータベースのページ・行・長い値 (mdb-reader の読み方を写した)
mod mpp;    // 【追加 0.9825】MS Project の計画 (.mpp) の作業・リソース・割り当て・関係 (mppwriter の読み方を写した)
mod doc;    // 【追加 0.9826】Word 97-2003・6.0/95 の本文の並び (ピース表) と書式の表 (FKP)
mod xls_book;   // 【追加 0.9827】Excel 97-2003・5.0/95 のブックの全体部 (書体・書式・共有文字列・シートの一覧)
mod doc_sprm;   // 【追加 0.9828】Word の書式の指定 (sprm) を値を取り出した指図に
mod doc_tables;   // 【追加 0.9830】Word の書体・スタイル・箇条書きの表
mod doc_art;   // 【追加 0.9834】Word の図と浮動する図形 (OfficeArt・PICF・zlib・DIB)
mod doc_fmt;   // 【追加 0.9835】Word の書式を当てる所 (スタイルの継承・直接の書式・セクション)
mod doc_eq;   // 【追加 0.9837】Word の欄の命令 (EQ のルビ・囲い文字、PAGE)
mod rtf;   // 【追加 0.9838】RTF の読み
mod xml;   // 【追加 0.9839】XML の読み手 (UTF-16)
mod xmlss;   // 【追加 0.9839】Excel の XML スプレッドシート 2003
mod wordml;   // 【追加 0.9840】Word 2003 の XML 文書を docx の部品に
mod ods;   // 【追加 0.9911】OpenDocument の表計算 (ods・fods)
mod odt;   // 【追加 0.9912】OpenDocument の文書 (odt・fodt)
mod odp;   // 【追加 0.9913】OpenDocument のプレゼンテーション・図形描画 (odp・odg・odi・fodp)
mod ooxml;   // 【追加 0.9914】Office Open XML の共通の読み (部品の関係・テーマ・Excel の色)
mod xlsx;   // 【追加 0.9914】Excel ブック (xlsx) の全体 (シートの一覧・書式・共有文字列)
mod xlsx_cf;   // 【追加 0.14011】Excel の条件付き書式
mod yaml;   // 【追加 0.9931】YAML の読み (saphyr-parser の出来事から js-yaml の Core Schema と同じ値に)
mod cad_thumb;   // 【追加 0.9961】DWG・DXF の埋め込み縮小画像の取り出しと一覧に置く RGBA
mod zip_toc;   // 【追加 0.9962】ZIP 書庫の目次 (終端レコード・ZIP64・中央ディレクトリ・頭からたどる)
mod archive_toc;   // 【追加 0.9963】LZH・tar・gz の目次 (LZH の頭・tar の見出し・pax の path・gzip の名前とメンバーの展開)
mod tiff_pdf;   // 【追加 0.9964】TIFF を圧縮したままのデータで PDF に包む所と RGBA を BMP にする所
mod dwf_image;   // 【追加 0.9967】DWF の W2D の画像の記録を PNG・TIFF にする所
mod jxl_jxr;   // 【追加 0.9968】JPEG XL・JPEG XR の先頭の欄と JPEG XR の画素を RGBA にする所
mod mime;   // 【追加 0.9969】MIME (メール・MHT) の読み取り (見出し・引数・multipart・base64・quoted-printable・format=flowed)
mod audio_tags;   // 【追加 0.9970】音声ファイルの方式と中の情報 (WAV・MP3・FLAC)
mod text_encoding;   // 【追加 0.9971】文字コードの見分け (BOM・XML と HTML の宣言・推し量り・短い文字列)
mod csv;   // 【追加 0.9973】CSV・TSV を表にする所 (区切り・引用・セルの見分け・列の幅)
mod svgz;   // 【追加 0.9974】SVG・SVGZ の文字を見る所 (SVG らしいか・長い値を空にした下見の文字)
mod cad_measure;   // 【追加 0.11257】図面で測る・文字を探す (cad-measure.ts)
mod jpeg_scan;   // 【追加 0.11256】JPEG の区画・DCPMI (photo-auth.ts)
mod photo_album;   // 【追加 0.11255】工事写真台帳の数の計算 (photo-album.ts)
mod chart_svg;   // グラフの SVG
mod boring_svg;   // 【追加 0.11259】ボーリング柱状図の SVG の文字列 (boring-draw.ts の buildSvg)
mod w2d_emit;   // 【追加 0.11260】DWF の形を図形の記録にする (dwf.ts の shapesToEntities の計算と shapesBounds)
mod dml_chart;   // 【追加 0.9991】Office のグラフ (DrawingML の c:chartSpace)
mod dml_geom;   // 【追加 0.9992】DrawingML の形の計算 (既定図形 187 種・自由曲線)
mod dml_sp;   // 【追加 0.10401】DrawingML の図形の性質 (xfrm・塗り・線)
mod box_grid;   // 【追加 0.10712】外接矩形の格子の索引 (描くときの CadGrid・測るときの BoxGrid)
mod office_diff;   // 【追加 0.10713】納品の比べ合わせの違いの文 (PDF・段落の並び・Excel のセル・管理ファイルの葉)
mod cad_pick;   // 【追加 0.10714】図面で測るときの線の形 (離れ・交点・近い形・押して調べる候補・折れ線の長さと面積)
mod cs_name;   // 【追加 0.10715】座標系の名前・番号から平面直角座標系の系と測地系を見分ける (PlaneCoords.info)
mod jpx;   // 【追加 0.10717】JPEG 2000 の頭の読み・PDF に包む・RGBA に (jpx.ts・jpx-reduce.ts)
mod numfmt;   // 【追加 0.10718】Excel の表示形式 (office-core/numfmt.ts)
mod zip_write;   // 【追加 0.10711】ZIP を書く所 (ローカルの見出し・中央の一覧・終わりの記録と DOS の日時)
mod omml;   // 【追加 0.11211】Word の数式 (OMML) を MathML の木に
mod omml_letters;   // 【追加 0.11211】JS の \p{L} と同じ字の範囲 (omml.rs)
mod odf_math_svg;   // 【追加 0.11213】MathML の木を文字・SVG に
mod odf_chart;   // 【追加 0.11321】OpenDocument のグラフの読み (控えの表・範囲・系列)
mod odf_math;   // 【追加 0.11212】OpenDocument の数式 (MathML) の作り直し
mod docx;   // 【追加 0.10781】Word (docx) の書式の要素 (段落・文字・罫線・網掛け)
mod tiff_ifd;   // 【追加 0.10974】TIFF の IFD とページの一覧 (tiff-decoder.ts の readIfd・readBigIfd・listPages)
mod pts_head;   // 【追加 0.10975】点群の LAS・LAZ の見出し (point-read.ts の lasHeader・lasCs・lasNotes・colScaleOf)
mod pts_text_head;   // 【追加 0.10976】点群の PLY・PCD の見出し (point-read.ts の readPly・readPcd・plyFaceCount)
mod mesh_stl;   // 【追加 0.10978】STL の見分け・2 進の見出しと色の組分け・文字の STL の行 (src/mesh/stl.ts)
mod tds_read;   // 【追加 0.10979】3DS の塊の木 (src/mesh/tds.ts の read3ds)
mod fbx_read;   // 【追加 0.10980】FBX の節の木・配列・属性・行列・材質 (src/mesh/fbx.ts の readFbx)
mod gltf_read;   // 【追加 0.10981】glTF の JSON・GLB・バッファー・accessor・材質・節の木・Draco の当てはめ (src/mesh/gltf.ts の readGltf)
mod mesh_tex;   // 【追加 0.10982】材質のファイル (.mtl) と TGA (src/mesh/obj.ts の parseMtl・parseMapArgs、mesh-texture.ts の decodeTga)
mod step_geom;   // 【追加 0.10983】STEP・IGES と 3D メッシュの三角形を表示の頂点の束に (src/occt/convert.ts の convertOcct)
mod vsd_doc;   // 【追加 0.10985】Visio (.vsd) の VisioDocument を模型の材料に (src/office-core/visio/vsd.ts の readVsd・vsd-stream.ts の vsdTree)
mod vsdx_doc;   // 【追加 0.10986】Visio (.vsdx・.vdx) の XML の部品を模型の材料に (src/office-core/visio/vsdx.ts の readVsdx)
mod vsd_layout;   // 【追加 0.10988】Visio のページを描く物 (線・面・文字・画像) に (src/office-core/visio/model.ts の layoutPage)
mod dwf_xml;   // 【追加 0.10989】DWF の manifest・説明・DWFx の XPS のページを Rust で
mod geo_map;   // 【追加 0.10990】地図の KML・GML・TopoJSON を GeoJSON の形に (src/app/formats/geo/geo-map.ts の fromKml・fromGml・fromTopoJson・planeOfSrs)
mod jww_25d;   // 【追加 0.10991】Jw_cad の 2.5D の立体の線 (src/cad-engine/jww-25d.ts から)
mod chalkboard;   // 【追加 0.10992】電子小黒板の記入内容 (src/common/chalkboard.ts から)
mod odf_manifest;   // 【追加 0.10993】OpenDocument の manifest の暗号の記録 (src/office-core/odf-crypt.ts から)
mod gs_sog;   // 【追加 0.11082】SOG (ZIP の WebP) の画素からガウスを作る
mod gs_ksplat;   // 【追加 0.11203】.ksplat から
mod gs_glb;   // 【追加 0.11202】glTF の KHR_gaussian_splatting から
mod gs_spz;   // 【追加 0.11201】SPZ (gzip の 1 つの流れ) からガウスを作る
mod gs_lod;   // 段階つき SOG を見ている場所に合わせて組み立てる
mod gs;   // 【追加 0.11081】3D Gaussian Splatting の読みと並べ替え・canvas 用の射影
mod wav_peak;   // 【追加 0.11253】WAV の縮小画像の波形 (見出しの読み・列ごとの高低)
mod pts_cmp;   // 【追加 0.11251】点群と面の比べの前処理 (TIN の升分け・面の描く形・差の集計・点を升の順に)
mod dwg_info;   // 【追加 0.11271】DWG のファイルの情報 (SummaryInfo・AppInfo。src/cad-engine/dwg-info.ts から)
mod dwg_maps;   // 【追加 0.11321】DWG の R2004 形式のページの表・区画の表、ページの置き方 (src/cad-engine/dwg-helpers.ts から)
mod dwg_acds;   // 【追加 0.11401】DWG の R2013 からの立体の保管庫 (AcDs。src/cad-engine/dwg-acds.ts から)
mod dwg_r2007;   // 【追加 0.11411】DWG R2007 のファイルの頭・システムのページ・データの区画 (src/cad-engine/dwg-2007.ts から)
mod dwg_r2004;   // 【追加 0.11461】DWG R2004 形式の区画をページから組み立てる (src/cad-engine/dwg-helpers.ts の readR2004DataSections から)
mod pts_e57;   // 【追加 0.11941】E57 の点の組 (パケット) を点にして間引きに足す (src/app/formats/points/point-read.ts の E57Stream と readE57 の emit から)
mod pts_lines;   // 【追加 0.11942】文字の PLY・PCD・OBJ・PTX の点の行を読んで間引きに足す (point-read.ts の plyLine・pcdLine・readObj・readPtx から)
mod pts_draw;   // 【追加 0.11971】点群の断面図と地図重ねの描き・色の段と範囲 (point-profile.ts・point-map.ts・point-style.ts から)
mod text_calc;   // 【追加 0.11973】文書・納品の小さな処理 (CSV・段落の文字・比べ合わせの組作り・分類の木など)
mod ifc_detail;   // 【追加 0.11973】IFC の属性の表と STEP の見出し
mod epub_book;   // 【追加 0.11973】EPUB の目録の組み立て
mod view_calc;   // 【追加 0.11972】画面に出す形・画素を作る小さな計算 (LandXML・Shapefile の 3D・DM と SXF の押して選ぶ・縮小画像など)
mod ifc_geom;   // IFC の形の計算
mod cad_flat;   // 【追加 0.11944】図形の並びから計算する小さな処理 (スプライン・線の形・地図の線・図枠・新旧の比べ)
mod p21_text;   // 【追加 0.11945】P21・SFC の値の文字の読み方 (符号・引用符・引数の並び)
mod json_check;   // 【追加 0.11946】JSON の確かめと字下げ (src/app/formats/data/data-read.ts から)
mod xlsx_text;   // 【追加 0.11946】検索・比べ合わせ用の xlsx の読み (src/common/office-diff.ts から)
mod point_measure;   // 【追加 0.11946】点群の測定の計算
mod ojpeg;   // 【追加 0.11946】旧方式の JPEG の TIFF の見出し作り
mod sniff;   // 【追加 0.11946】ファイルの中身から形式を見分ける所
mod photo_check;   // 【追加 0.11946】写真の確かめ
mod file_lists;   // 【追加 0.11946】成果品の目録・左ツリーの並べ替え
mod paper_pick;   // 【追加 0.11946】用紙・図枠の選び方、旧 Word の表の列そろえ
mod sxf_check;   // 【追加 0.11945】SXF の図面確認 (src/cad-engine/sxf-check.ts から)
mod file_head;   // 【追加 0.10994】ファイルの属性の欄の頭の読み (src/app/shell/file-info.ts から)
mod taro_fig;   // 【追加 0.12001】古い一太郎に貼った花子の図
mod taro_old;   // 【追加 0.11921】一太郎 Ver.4〜6 の文書の本文の文字と用紙
mod lotus;   // 【追加 0.11921】Lotus 1-2-3 のワークシート
mod hana_fill;   // 花子の塗りの模様
mod hanako_old;   // 花子 8 までの古い図面 (.jbh・.jah)
mod jhd;   // 【追加 0.11981】花子の図面 (.jhd)
mod jac;   // 【追加 0.11992】古い三四郎のワークシート (.jac)
mod jsd;   // 【追加 0.11991】三四郎のブック (.jsd・.jst)
mod mobi;   // 【追加 0.12391】Mobipocket・Kindle の本 (.mobi・.prc・.azw・.azw3)
mod aozora;   // 【追加 0.12391】青空文庫の書式のテキスト (ルビ・注記・外字) を章ごとの HTML に
mod aozora_ids;   // 【追加 0.12391】番号の無い漢字の外字を部品の表で字に
mod msg;   // 【追加 0.12101】Outlook のメール (.msg) を .eml に組み直す
mod djvu;   // 【追加 0.12341】DjVu の文書 (.djvu) の器・ページの重ね合わせ・文字の層
mod djvu_codec;   // 【追加 0.12341】DjVu の圧縮の復号 (ZP・BZZ・JB2・IW44)

pub(crate) static mut RESULT: Vec<u8> = Vec::new();   // 計算の結果を JS に渡す置き場。result_ptr・result_len で読み、result_clear で放す (呼ぶのは 1 つずつなので 1 つで足りる)
pub(crate) static mut CONSUMED: usize = 0;   // 展開で使った入力のバイト数 (inflate.rs の展開が置き、consumed() で読む)

pub(crate) fn set_result(v: Vec<u8>) { unsafe { RESULT = v; } }   // 結果を置き場に入れる (前の結果は放す)
/// 【追加 0.6991】f64 の結果の置き場。JS は写さずに f64_ptr・f64_len から Float64Array で読む (RESULT は u8 で 8 バイトの区切りに並ばない)。
/// 続けて呼ぶ間は器を使い回し、終わったら f64_free で放す
pub(crate) static mut OUT_F64: Vec<f64> = Vec::new();
#[unsafe(no_mangle)]
pub unsafe extern "C" fn f64_ptr() -> *const f64 { unsafe { (*(&raw const OUT_F64)).as_ptr() }}   // 数の出力 (OUT_F64) の先頭の位置
#[unsafe(no_mangle)]
pub unsafe extern "C" fn f64_len() -> usize { unsafe { (*(&raw const OUT_F64)).len() }}   // 数の出力の個数
#[unsafe(no_mangle)]
pub unsafe extern "C" fn f64_free() { unsafe { OUT_F64 = Vec::new(); }}   // 数の並びの置き場を放す
/// 【追加 0.9431】文の結果の置き場 (UTF-16)。知らせ・値の文字を Rust で作って JS に渡す (JS は text_ptr・text_len から kernelsText で読む)。
/// 呼ぶたびに空にするのは呼ぶ側 (text_clear)。text_push は足した所の (位置, 長さ) を返す
pub(crate) static mut OUT_TEXT: Vec<u16> = Vec::new();
pub(crate) fn text_clear() { unsafe { OUT_TEXT = Vec::new(); } }   // 文字の出力を空にする
pub(crate) fn text_push(s: &str) -> (f64, f64) {   // 文字を出力に足して (位置, 長さ) を返す
    unsafe {
        let t = &mut *(&raw mut OUT_TEXT);
        let at = t.len();
        t.extend(s.encode_utf16());
        (at as f64, (t.len() - at) as f64)
    }
}
/// 【追加 0.9721】UTF-16 の単位のまま足す (JS の文字列から切り出した所をそのまま返すとき)
pub(crate) fn text_push_u16(u: &[u16]) -> (f64, f64) {
    unsafe {
        let t = &mut *(&raw mut OUT_TEXT);
        let at = t.len();
        t.extend_from_slice(u);
        (at as f64, (t.len() - at) as f64)
    }
}
/// 【追加 0.9431】1 バイト 1 文字 (JS の String.fromCharCode と同じ) で足す
pub(crate) fn text_push_latin1(b: &[u8]) -> (f64, f64) {
    unsafe {
        let t = &mut *(&raw mut OUT_TEXT);
        let at = t.len();
        t.extend(b.iter().map(|&c| c as u16));
        (at as f64, (t.len() - at) as f64)
    }
}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn text_ptr() -> *const u16 { unsafe { (*(&raw const OUT_TEXT)).as_ptr() }}   // 文字の出力の先頭の位置
#[unsafe(no_mangle)]
pub unsafe extern "C" fn text_len() -> usize { unsafe { (*(&raw const OUT_TEXT)).len() }}   // 文字の出力の長さ (UTF-16 の単位)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn text_free() { unsafe { OUT_TEXT = Vec::new(); }}   // 文字の置き場を放す
/// 【追加 0.9431】整数を 3 桁ごとに「,」で区切る (JS の toLocaleString('ja-JP') と同じ)
pub(crate) fn group3(n: u64) -> String {
    let s = n.to_string();
    let mut out = String::new();
    for (i, c) in s.chars().enumerate() {
        if i > 0 && (s.len() - i).is_multiple_of(3) { out.push(','); }
        out.push(c);
    }
    out
}
/// 【追加 0.9431】i32 の結果の置き場 (dBASE の行の値の種類と位置)。JS は写さずに i32_ptr・i32_len から Int32Array で読む
pub(crate) static mut OUT_I32: Vec<i32> = Vec::new();
#[unsafe(no_mangle)]
pub unsafe extern "C" fn i32_ptr() -> *const i32 { unsafe { (*(&raw const OUT_I32)).as_ptr() }}   // 整数の出力 (OUT_I32) の先頭の位置
#[unsafe(no_mangle)]
pub unsafe extern "C" fn i32_len() -> usize { unsafe { (*(&raw const OUT_I32)).len() }}   // 整数の出力の個数
#[unsafe(no_mangle)]
pub unsafe extern "C" fn i32_free() { unsafe { OUT_I32 = Vec::new(); }}   // 整数の出力を空にする

/// n バイトの受け皿 (JS が書き込む)
#[unsafe(no_mangle)]
pub extern "C" fn alloc(n: usize) -> *mut u8 {
    let mut v: Vec<u8> = Vec::with_capacity(n.max(1));
    let p = v.as_mut_ptr();
    std::mem::forget(v);
    p
}
/// 【追加 0.1596】8 バイト境界の受け皿 (f32・f64・u32 の並びを置く)。free8 で放す
#[unsafe(no_mangle)]
pub extern "C" fn alloc8(n: usize) -> *mut u8 {
    let mut v: Vec<u64> = Vec::with_capacity(n.div_ceil(8).max(1));
    let p = v.as_mut_ptr().cast::<u8>();
    std::mem::forget(v);
    p
}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn free8(p: *mut u8, n: usize) { unsafe { drop(Vec::from_raw_parts(p.cast::<u64>(), 0, n.div_ceil(8).max(1))); }}   // alloc8 でもらった受け皿を放す (n は alloc8 に渡したのと同じバイト数)
/// alloc でもらった受け皿を放す
#[unsafe(no_mangle)]
pub unsafe extern "C" fn free(p: *mut u8, n: usize) { unsafe { drop(Vec::from_raw_parts(p, 0, n.max(1))); }}

#[unsafe(no_mangle)]
pub extern "C" fn result_ptr() -> *const u8 { unsafe { (*(&raw const RESULT)).as_ptr() } }   // 結果の先頭の位置
#[unsafe(no_mangle)]
pub extern "C" fn result_len() -> usize { unsafe { (*(&raw const RESULT)).len() } }   // 結果のバイト数
#[unsafe(no_mangle)]
pub extern "C" fn result_clear() { unsafe { RESULT = Vec::new(); } }   // 結果を放す (JS が写し終えたら呼ぶ)
#[unsafe(no_mangle)]
pub extern "C" fn consumed() -> usize { unsafe { CONSUMED } }   // 展開で使った入力のバイト数を返す

/// 【追加 0.9801】部品のメモリーを先に n バイト伸ばしておく (取って放すと、dlmalloc が空きとして持ち、後の確保で memory.grow を呼ばない)。
/// V8 は memory.grow のたびにごみ集めをすることがあり、伸びる並びを少しずつ伸ばすと遅かった (OBJ の 46 MB で 3 秒あまり)
pub(crate) fn reserve_heap(n: usize) { let v: Vec<u8> = Vec::with_capacity(n); drop(std::hint::black_box(v)); }   // black_box: 使わない確保を消されないように
pub(crate) unsafe fn bytes<'a>(p: *const u8, n: usize) -> &'a [u8] { unsafe { if n == 0 { &[] } else { std::slice::from_raw_parts(p, n) } }}   // JS から渡された位置と長さを Rust の切れ端にする (長さ 0 は位置が何でも空)
