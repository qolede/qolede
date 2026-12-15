      // =================================================================================================
      // 【追加 0.840】起動画面の対応形式の詳しい表 (作者の依頼)。正本は docs/format-catalog.md。
      // 下のデータは tools/format-catalog.mjs が作る。「拡張子と詳しい説明」(details.qd-fmt-more) を開いたときに
      // data-qd-cat の区分の行だけを表にして差し込む (開くまでは作らない)。印刷の前には全部作る。
      // 参考の欄は外のページへのリンク。押したときだけ外に出る (rel="noopener noreferrer")。説明の文はネットに繋がずに読める。
      // =================================================================================================
      // ==== データ (tools/format-catalog.mjs が作る。ここは直接直さない) ====
      const QD_FORMATS = [{"id":"doc","name":"文書","note":"PDF は WEBブラウザの PDF 表示 (標準PDF) か、同梱の部品 (PDFium) で表示する。","rows":[{"ext":["pdf"],"name":"PDF（Portable Document Format）","desc":"Adobe が開発したページ記述文書形式。フォントや画像を埋め込み、どの環境でも同じ見た目で表示・印刷できるため、電子納品の成果文書の中心形式。","spec":"ISO 32000-1/-2。長期保存用は PDF/A（ISO 19005）","url":"https://ja.wikipedia.org/wiki/Portable_Document_Format"}]},
 {"id":"image","name":"画像","note":"画像として表示。TIFF・JPEG 2000・JPEG XL・JPEG XR は同梱の部品でも表示できる。DocuWorks の文書は同梱の部品で 1 ページずつ絵にして表示する。HEIC・HEIF は WEBブラウザに任せるので、Safari など対応するものでだけ表示 (Edge・Chrome では表示できない)。","rows":[{"ext":["tif","tiff"],"name":"TIFF（Tagged Image File Format）","desc":"タグで画像の性質を記述する汎用ラスター形式。無圧縮から可逆・非可逆圧縮まで対応し、スキャン図面や写真の保存に広く使われる。","spec":"TIFF 6.0 仕様、JIS X 9205（派生の TIFF/IT は ISO 12639）","url":"https://ja.wikipedia.org/wiki/Tagged_Image_File_Format"},
  {"ext":["jpg","jpeg","jpe","jfif","jif","pjpeg","pjp"],"name":"JPEG","desc":"写真向けの非可逆圧縮の画像形式。ファイルの形は JFIF、デジタルカメラの写真は撮影情報を持つ Exif の形が多い。","spec":"ISO/IEC 10918-1 = ITU-T T.81 = JIS X 4301。ファイル形式は ISO/IEC 10918-5 = ITU-T T.871（JFIF）","url":"https://ja.wikipedia.org/wiki/JPEG"},
  {"ext":["webp"],"name":"WebP","desc":"Google が開発した画像形式。非可逆・可逆圧縮と透過・アニメーションに対応し、JPEG/PNG より小さいファイルサイズを狙う。","spec":"RFC 9649（IETF）","url":"https://ja.wikipedia.org/wiki/WebP"},
  {"ext":["gif"],"name":"GIF（Graphics Interchange Format）","desc":"256色までのパレット画像形式。簡易アニメーション（アニメーションGIF）に対応し、Web で長く使われてきた。","spec":"CompuServe GIF89a 仕様","url":"https://ja.wikipedia.org/wiki/Graphics_Interchange_Format"},
  {"ext":["png"],"name":"PNG（Portable Network Graphics）","desc":"可逆圧縮のラスター画像形式。透過（アルファチャンネル）に対応し、Web 画像の標準形式のひとつ。","spec":"ISO/IEC 15948、W3C 勧告（第3版 2025 で APNG・HDR が正式化）","url":"https://ja.wikipedia.org/wiki/Portable_Network_Graphics"},
  {"ext":["apng"],"name":"APNG（Animated PNG）","desc":"PNG をアニメーション対応に拡張した形式。PNG の1フレーム目だけ読めるソフトでは静止画として表示される後方互換性を持つ。","spec":"PNG の拡張として策定され、PNG 第3版に取り込まれた","url":"https://ja.wikipedia.org/wiki/APNG"},
  {"ext":["svg","svgz"],"name":"SVG（Scalable Vector Graphics）","desc":"XML で図形を記述するベクター画像形式。拡大しても劣化しない。svgz は SVG を gzip 圧縮したもの。","spec":"W3C 勧告 SVG 1.1（SVG 2 は勧告候補）、JIS X 4197","url":"https://ja.wikipedia.org/wiki/Scalable_Vector_Graphics"},
  {"ext":["bmp"],"name":"BMP（Windows bitmap）","desc":"Windows の標準ラスター画像形式。基本的に無圧縮でファイルサイズが大きい。","spec":"Microsoft（仕様は限定的に公開）","url":"https://ja.wikipedia.org/wiki/Windows_bitmap"},
  {"ext":["ico","cur"],"name":"ICO / CUR","desc":"Windows のアイコン（ico）とマウスカーソル（cur）の形式。中身はほぼ同構造で、複数サイズの画像を格納できる。","spec":"Microsoft（仕様は限定的に公開）","url":"https://ja.wikipedia.org/wiki/ICO_(ファイルフォーマット)"},
  {"ext":["jxl"],"name":"JPEG XL","desc":"JPEG の後継を狙う次世代画像形式。可逆・非可逆圧縮、HDR、広色域に対応し、既存 JPEG からの可逆移行も可能。","spec":"ISO/IEC 18181","url":"https://ja.wikipedia.org/wiki/JPEG_XL"},
  {"ext":["heic","heif","heifs","heics","avci","avcs","hif"],"name":"HEIF（High Efficiency Image File Format）","desc":"画像を HEVC 等で符号化して格納するコンテナ形式。スマートフォンの写真の保存形式として普及している。heic は HEVC 符号化、avci・avcs は AVC 符号化、hif はデジタルカメラが使う 10 ビットの HEIF の拡張子。","spec":"ISO/IEC 23008-12。符号化は HEVC（ISO/IEC 23008-2 = ITU-T H.265）、AVC（ISO/IEC 14496-10 = ITU-T H.264）など","url":"https://ja.wikipedia.org/wiki/High_Efficiency_Image_File_Format"},
  {"ext":["avif"],"name":"AVIF（AV1 Image File Format）","desc":"動画符号化 AV1 で静止画を符号化し HEIF コンテナに格納する形式。高圧縮と HDR 対応が特徴。","spec":"AOMedia の AVIF 仕様（コンテナは ISO/IEC 23008-12 ベース）","url":"https://ja.wikipedia.org/wiki/AVIF"},
  {"ext":["jp2","j2k","j2c","jpx","jpf","jpc"],"name":"JPEG 2000","desc":"ウェーブレット変換を使う JPEG の後継形式。可逆圧縮や段階的表示に対応する。jp2 が基本のファイル形式、jpx は Part 2 拡張、j2k/j2c/jpc は裸のコードストリーム。","spec":"ISO/IEC 15444-1 = ITU-T T.800","url":"https://ja.wikipedia.org/wiki/JPEG_2000"},
  {"ext":["jxr","hdp","wdp"],"name":"JPEG XR","desc":"Microsoft の HD Photo を基に標準化された画像形式。可逆・非可逆圧縮と高ビット深度・HDR に対応する。hdp・wdp は前身の HD Photo / Windows Media Photo の拡張子。","spec":"ISO/IEC 29199-2 = ITU-T T.832","url":"https://ja.wikipedia.org/wiki/JPEG_XR"},
  {"ext":["xdw","xbd"],"name":"DocuWorks 文書・バインダー","desc":"富士フイルムビジネスイノベーション（旧富士ゼロックス）の文書管理ソフト DocuWorks の文書（xdw）と、文書を束ねたバインダー（xbd）。スキャンした書類や、ほかのソフトから印刷して作った文書が入り、官公庁の配布資料や工事の書類で使われることがある。Qolédé では 1 ページずつ絵にして画像と同じく表示する（読み取りは EZPZ File XDW の部品、MIT）。合言葉・電子証明書で保護された文書は開けない。","spec":"非公開（EZPZ File XDW が公開の見本から調べた仕様書 docs/spec/XDW-FORMAT.md）","url":"https://ja.wikipedia.org/wiki/DocuWorks"}]},
 {"id":"cad","name":"CAD図面","note":"CAD 図面として表示。sfz は SFC の ZIP 圧縮、p2z は P21 の ZIP 圧縮。shp は GIS の図形で、属性（.dbf）・座標系（.prj）は同じフォルダから読む。sim は SIMA（測量の座標・画地・縦断・横断）を図にする。dm は数値地形図データ（DM）を図にする。dcz は DynaCAD の図面を参考として描く（形式は非公開）。","rows":[{"ext":["p21"],"name":"SXF P21形式（STEP物理ファイル）","desc":"国土交通省の CAD データ交換仕様 SXF の国際標準準拠形。STEP のテキスト表現で図面を記述し、電子納品の標準形式。","spec":"ISO 10303-21（STEP Part 21）。SXF Ver.3.1 仕様に基づく","url":"https://ja.wikipedia.org/wiki/SXF https://en.wikipedia.org/wiki/STEP-file"},
  {"ext":["sfc","sxf"],"name":"SXF SFC形式（フィーチャコメント形式）","desc":"SXF の国内専用の形式。独自に定めたテキストの物理ファイル（フィーチャコメントファイル）で、P21 より小さく扱いやすいが、国際標準ではない。拡張子は SXF Ver.1.0 では .sxf、Ver.2.0（2001 年）から .sfc。","spec":"SXF Ver.3.1 仕様書 附属書 SFC 編（国内専用のテキスト形式）。拡張子の変更は SXF Ver.2.0 の改定","url":"https://ja.wikipedia.org/wiki/SXF"},
  {"ext":["p2z"],"name":"SXF P2Z形式","desc":"P21 図面ファイル（属性ファイル SAF やラスタを含む）を ZIP で圧縮したもの。電子納品では P21 の代わりに出せる。","spec":"CAD 製図基準（SXF(P21) 形式を ZIP で圧縮、拡張子 P2Z）","url":"https://ja.wikipedia.org/wiki/SXF https://en.wikipedia.org/wiki/STEP-file"},
  {"ext":["sfz"],"name":"SXF SFZ形式","desc":"SFC 図面ファイル（属性ファイルやラスタを含む）を ZIP で圧縮したもの。","spec":"国土交通省 CAD データ交換仕様 SXF Ver.3.1","url":"https://ja.wikipedia.org/wiki/SXF"},
  {"ext":["dwg"],"name":"DWG","desc":"AutoCAD のネイティブ図面形式。CAD 図面の事実上の標準だが、仕様は非公開。","spec":"仕様非公開（ODA の資料はリバースエンジニアリングに基づく）","url":"https://ja.wikipedia.org/wiki/DWG"},
  {"ext":["dxf"],"name":"DXF（Drawing Exchange Format）","desc":"Autodesk が公開する CAD データ交換形式。テキスト（またはバイナリ）で図面を記述し、多くの CAD が読み書きできる。","spec":"Autodesk が公開する DXF Reference","url":"https://ja.wikipedia.org/wiki/DXF"},
  {"ext":["jww","jwc","jws","jwk"],"name":"Jw_cad 形式（JWW / JWC / JWS / JWK）","desc":"フリーの汎用 CAD「Jw_cad」の図面形式。jww が現行形式、jwc が旧（DOS版）形式、jws は図形登録（部品）のファイル、jwk は旧（DOS版）の図形（部品）のファイル。","spec":"作者がデータ形式の説明（jwdatafmt.txt）を公開（JWW・JWS のみ。JWC・JWK は非公開）","url":"https://ja.wikipedia.org/wiki/Jw_cad https://www.jwcad.net/jwdatafmt.txt"},
  {"ext":["dgn"],"name":"DGN（MicroStation 形式）","desc":"Bentley Systems の MicroStation の図面形式。プラント・インフラ分野で使われる。","spec":"V7 は ISFF として公開、V8 は Bentley 非公開","url":"https://en.wikipedia.org/wiki/DGN"},
  {"ext":["dwf"],"name":"DWF（Design Web Format）","desc":"Autodesk の配布用図面形式。DWG より軽く、閲覧・印刷向けに図面を公開するために使われる。","spec":"Autodesk の Design Web Format（DWF Toolkit で仕様公開）","url":"https://en.wikipedia.org/wiki/Design_Web_Format"},
  {"ext":["dwfx"],"name":"DWFx","desc":"DWF の後継で、XPS（XML Paper Specification）ベースの配布用図面形式。","spec":"Autodesk の Design Web Format（XPS ベース）","url":"https://en.wikipedia.org/wiki/Design_Web_Format"},
  {"ext":["w2d"],"name":"W2D","desc":"DWF に含まれる 2D ベクター画像ストリームの形式。単独ファイルとして現れることもある。","spec":"Autodesk の Design Web Format の一部","url":"https://en.wikipedia.org/wiki/Design_Web_Format"},
  {"ext":["shp"],"name":"Shapefile（シェープファイル）","desc":"Esri が仕様を公開した GIS のベクター形式。点・線・面の図形（.shp）に、索引（.shx）・属性の表（.dbf）・座標系（.prj）・文字コード（.cpg）の同じ名前のファイルが付く。測量成果の水部・低密度ポリゴンなどで使われる。Qolédé では図形を CAD 図面と同じ画面に描き、同じフォルダの .dbf・.prj・.cpg を読む。図形を押すとその地物の属性を出す。","spec":"Esri Shapefile Technical Description（1998）","url":"https://ja.wikipedia.org/wiki/シェープファイル"},
  {"ext":["sim","sima"],"name":"SIMA（測量データ共通フォーマット）","desc":"日本測量システム工業会（JSIMA）が定めた、測量の成果を測量機・測量の CAD の間で受け渡す文字の形式。1 行が 1 つの記録（A01 座標、D00〜D99 画地、H01 縦断、I01・I02 横断など）で、文字コードは多くが Shift_JIS。Qolédé では座標の点と点名、画地（面積は座標法）、路線、縦断（高さを拡大）、横断を図にし、点や画地を押すと中身を出す。座標系は書かれていないので、地図に重ねるときは平面直角座標系の系を選ぶ。","spec":"測量データ共通フォーマット（SIMA）。JSIMA の仕様書","url":"https://www.jsima.or.jp/sima/index.html"},
  {"ext":["dm"],"name":"DM（数値地形図データ・拡張 DM）","desc":"公共測量の数値地形図（国土基本図・都市計画図など）のデータファイル。1 レコード 84 バイトの固定長の文字（多くは Shift_JIS）で、図郭（M）・レイヤー（H）・要素（E1 面・E2 線・E3 円・E4 円弧・E5 点・E6 方向・E7 注記・E8 属性）のレコードと座標のレコードが並ぶ。地物は 4 桁の分類コード（取得分類基準）で分ける。Qolédé では図郭と要素を図にし（レイヤーは分類コードごと）、要素を押すと分類コード・要素識別番号・属性数値などを出す。座標系はインデックスの座標系か国土基本図の図郭番号から決め、地図に重ねられる。","spec":"作業規程の準則 付録 7 公共測量標準図式「数値地形図データファイル仕様」","url":"https://www.gsi.go.jp/common/000258819.pdf"},
  {"ext":["dcz","bcz","pzd"],"name":"DynaCAD 図面","desc":"CAD「DynaCAD」の図面ファイル（DynaCAD 7 以降）。bcz は同じ形の控え、pzd は部品 1 つのファイル。営繕工事の電子納品では、オリジナル形式として ORG フォルダに入ることがある。形式は公開されていない。Qolédé では見本を読んで確かめた読み方で、線・折れ線・円・円弧・楕円・楕円弧・傾いた長方形・文字・矢印・点の印・部品の配置を描く（色は図面の中の 256 色の表、レイヤーは図面のレイヤー）。寸法・ハッチング（塗りつぶしと模様の線）も描く。表示の枠での切り取り・複数の用紙は扱わない参考表示。","spec":"非公開（作者の手元の見本 DynaCAD7・9・12・16・21 で確かめた）","url":"https://dynacad.jp/products/dynacad/"}]},
 {"id":"office","name":"オフィス文書","note":"閲覧のみ (簡易表示)。この欄の拡張子どうしで取り違えていても (中身が docx なのに .xlsx など)、中身から形式を見分けて開く。この欄に無い拡張子 (.dat など) のファイルは、中身が Office 文書でも開かない (中身がテキストならテキストとして表示する)。","rows":[{"ext":["xlsx","xlsm","xltx","xltm"],"name":"Excel ブック（OOXML）","desc":"Microsoft Excel の現行表計算形式。XML を ZIP にまとめた構造。xlsm はマクロ有効ブック、xltx/xltm はテンプレート。","spec":"ISO/IEC 29500、ECMA-376（Office Open XML）","url":"https://ja.wikipedia.org/wiki/Office_Open_XML"},
  {"ext":["docx","docm","dotx","dotm"],"name":"Word 文書（OOXML）","desc":"Microsoft Word の現行文書形式。XML を ZIP にまとめた構造。docm はマクロ有効文書、dotx/dotm はテンプレート。","spec":"ISO/IEC 29500、ECMA-376（Office Open XML）","url":"https://ja.wikipedia.org/wiki/Office_Open_XML"},
  {"ext":["pptx","pptm","potx","potm","ppsx","ppsm"],"name":"PowerPoint プレゼンテーション（OOXML）","desc":"Microsoft PowerPoint の現行形式。XML を ZIP にまとめた構造。potx/potm はテンプレート、ppsx/ppsm はスライドショー形式。","spec":"ISO/IEC 29500、ECMA-376（Office Open XML）","url":"https://ja.wikipedia.org/wiki/Office_Open_XML"},
  {"ext":["xls","xlt"],"name":"Excel 97-2003 ブック（旧バイナリ）","desc":"Office 2003 以前の Excel のバイナリ形式。xlt はテンプレート。","spec":"Microsoft Open Specification [MS-XLS]","url":"https://learn.microsoft.com/en-us/openspecs/office_file_formats/ms-offfflp/6ae2fd93-51fc-4e75-a54a-1b175c627b51"},
  {"ext":["doc","dot"],"name":"Word 97-2003 文書（旧バイナリ）","desc":"Office 2003 以前の Word のバイナリ形式。dot はテンプレート。","spec":"Microsoft Open Specification [MS-DOC]","url":"https://learn.microsoft.com/en-us/openspecs/office_file_formats/ms-offfflp/6ae2fd93-51fc-4e75-a54a-1b175c627b51"},
  {"ext":["ppt","pps","pot"],"name":"PowerPoint 97-2003（旧バイナリ）","desc":"Office 2003 以前の PowerPoint のバイナリ形式。pps はスライドショー、pot はテンプレート。","spec":"Microsoft Open Specification [MS-PPT]","url":"https://learn.microsoft.com/en-us/openspecs/office_file_formats/ms-offfflp/6ae2fd93-51fc-4e75-a54a-1b175c627b51"},
  {"ext":["jtd","jtt","jttc","jtdc"],"name":"一太郎文書","desc":"ジャストシステムのワープロ「一太郎」の文書形式。jtt はテンプレート、jtdc/jttc は圧縮形式。","spec":"仕様非公開（ジャストシステム）","url":"https://ja.wikipedia.org/wiki/%E4%B8%80%E5%A4%AA%E9%83%8E"},
  {"ext":["rtf"],"name":"RTF（Rich Text Format）","desc":"Microsoft が策定した書式付きテキスト形式。ワープロ間で書式を保って文書を交換するために使われる。","spec":"Microsoft が公開する RTF 1.9.1 仕様","url":"https://ja.wikipedia.org/wiki/Rich_Text_Format"},
  {"ext":["ods","ots","fods"],"name":"OpenDocument スプレッドシート","desc":"LibreOffice Calc 等の表計算形式。XML を ZIP にまとめた構造で、fods は ZIP でない単一 XML（フラット形式）。ots はテンプレート。","spec":"ISO/IEC 26300、OASIS OpenDocument","url":"https://ja.wikipedia.org/wiki/OpenDocument"},
  {"ext":["odt","ott","fodt"],"name":"OpenDocument テキスト","desc":"LibreOffice Writer 等のワープロ形式。XML を ZIP にまとめた構造で、fodt は ZIP でない単一 XML（フラット形式）。ott はテンプレート。","spec":"ISO/IEC 26300、OASIS OpenDocument","url":"https://ja.wikipedia.org/wiki/OpenDocument"},
  {"ext":["odp","otp","fodp"],"name":"OpenDocument プレゼンテーション","desc":"LibreOffice Impress 等のプレゼンテーション形式。XML を ZIP にまとめた構造で、fodp は ZIP でない単一 XML（フラット形式）。otp はテンプレート。","spec":"ISO/IEC 26300、OASIS OpenDocument","url":"https://ja.wikipedia.org/wiki/OpenDocument"},
  {"ext":["odg","otg","fodg"],"name":"OpenDocument 図形描画","desc":"LibreOffice Draw 等の図形描画形式。XML を ZIP にまとめた構造で、fodg は ZIP でない単一 XML（フラット形式）。otg はテンプレート。","spec":"ISO/IEC 26300、OASIS OpenDocument","url":"https://ja.wikipedia.org/wiki/OpenDocument"},
  {"ext":["odi","oti","fodi"],"name":"OpenDocument 画像","desc":"OpenDocument の画像文書形式。1 枚の画像を枠に入れて持つ。fodi は ZIP でない単一 XML（フラット形式）、oti はテンプレート。","spec":"ISO/IEC 26300、OASIS OpenDocument","url":"https://ja.wikipedia.org/wiki/OpenDocument"},
  {"ext":["odc","otc","fodc"],"name":"OpenDocument グラフ","desc":"LibreOffice 等のグラフ文書形式。グラフ 1 つとその元の数値を持つ。fodc は ZIP でない単一 XML（フラット形式）、otc はテンプレート。","spec":"ISO/IEC 26300、OASIS OpenDocument","url":"https://ja.wikipedia.org/wiki/OpenDocument"},
  {"ext":["odf","fodf"],"name":"OpenDocument 数式","desc":"LibreOffice Math 等の数式文書形式。数式を MathML で持つ。fodf は ZIP でない単一 XML（フラット形式）。","spec":"ISO/IEC 26300、OASIS OpenDocument","url":"https://ja.wikipedia.org/wiki/OpenDocument"},
  {"ext":["odm","otm"],"name":"OpenDocument マスター文書","desc":"複数の文書をまとめる LibreOffice Writer のマスター文書形式。otm はテンプレート。","spec":"ISO/IEC 26300、OASIS OpenDocument","url":"https://ja.wikipedia.org/wiki/OpenDocument"},
  {"ext":["mdb","accdb","mde","accde","accdr"],"name":"Access データベース","desc":"Microsoft Access のデータベース。テーブルの一覧と中身を表で見る (Access 97〜2019 以降)。フォーム・レポート・クエリの結果は出さない。パスワードで暗号化した accdb は開けない。","spec":"非公開（Jet・ACE の内部形式。読み取りは mdb-reader による）","url":"https://ja.wikipedia.org/wiki/Microsoft_Access"},
  {"ext":["vsdx","vsdm","vssx","vssm","vstx","vstm"],"name":"Visio 図面 (2013 以降)","desc":"Microsoft Visio の図面・ステンシル・テンプレート。ページごとに図形・線・文字・画像・テーマの色を描く。影・グラデーション・3D の効果は描かない。","spec":"[MS-VSDX] Visio Graphics Service VSDX File Format（Microsoft Open Specifications）","url":"https://learn.microsoft.com/en-us/openspecs/sharepoint_protocols/ms-vsdx/"},
  {"ext":["vsd","vss","vst"],"name":"Visio 図面 (2000〜2010)","desc":"Microsoft Visio の古い形式の図面・ステンシル・テンプレート (OLE の入れ物)。Visio 2000〜2010 の図面はページごとに図形・線・文字・画像を描く。Visio 5 以前は中の縮小画像を出す。","spec":"非公開（OLE の中の Visio の内部形式。読み方は libvisio を参考にした）","url":"https://ja.wikipedia.org/wiki/Microsoft_Visio"},
  {"ext":["mpp","mpt"],"name":"MS Project の計画","desc":"Microsoft Project の計画・テンプレート。作業の表 (ID・作業名・期間・開始日・終了日・先行作業・リソース名) とガントチャート、リソースの一覧を出す。Project 2010 以降の形式を読む。Project 98〜2007 の形式は開けない (版の名前を出す)。XML (MSPDI) で保存したものも同じく見る。","spec":"非公開（OLE の中の Project の内部形式。読み取りは mppwriter による）。XML は Microsoft Project XML Schema (MSPDI)","url":"https://learn.microsoft.com/en-us/office-project/xml-data-interchange/project-xml-data-interchange-schema-reference"}]},
 {"id":"ebook","name":"電子書籍","note":"本文を読む順 (spine) の章ごとに表示し、下端の帯で章を送り、上の「目次」から飛ぶ。縦書き・ルビ・縦中横・本文の画像に対応。固定レイアウトの本はページを画面に合わせて縮める。著作権保護 (DRM) のかかったものは開けない。本の中のスクリプトは動かさず、外へは読みに行かない。","rows":[{"ext":["epub"],"name":"EPUB","desc":"電子書籍の形式。XHTML の本文・CSS・画像と、目録（OPF）・目次を ZIP にまとめたもの。文字の大きさに合わせて流し直すリフロー型と、ページの見た目を固定した固定レイアウト型がある。日本語の縦書き・ルビに対応する。","spec":"EPUB 3.3（W3C 勧告 2023）、ISO/IEC 23736。旧版は IDPF の EPUB 2.0.1","url":"https://ja.wikipedia.org/wiki/EPUB"}]},
 {"id":"points","name":"3D点群・3D形状","note":"3D 点群・3D 形状として回転して表示。csv・txt の点の並びも、表示の「点群」で見られる。","rows":[{"ext":["las"],"name":"LAS","desc":"LiDAR（レーザ測量）の点群交換用バイナリ形式。座標のほか反射強度・分類・色などを持てる点群の業界標準。","spec":"ASPRS LAS 1.4 仕様","url":"https://en.wikipedia.org/wiki/LAS_file_format"},
  {"ext":["laz"],"name":"LAZ","desc":"LAS を LASzip で可逆圧縮した形式。中身は LAS と等価で、ファイルサイズが大幅に小さい。","spec":"LASzip による可逆圧縮（LAS 1.4 ベース）","url":"https://en.wikipedia.org/wiki/LAS_file_format"},
  {"ext":["ply"],"name":"PLY（Polygon File Format）","desc":"研究用に作られた 3D 形状形式。頂点・面に色や法線などの属性を持て、ASCII とバイナリの両形式がある。点群の格納にも使われる。","spec":"公開されている形式（Polygon File Format。正式な規格なし）","url":"https://ja.wikipedia.org/wiki/PLY_(%E3%83%95%E3%82%A1%E3%82%A4%E3%83%AB%E5%BD%A2%E5%BC%8F)"},
  {"ext":["pcd"],"name":"PCD（Point Cloud Data）","desc":"Point Cloud Library（PCL）の点群形式。テキストヘッダで各点のフィールドを宣言し、ASCII／バイナリで点列を格納する。","spec":"Point Cloud Library（PCL）の形式仕様","url":"https://en.wikipedia.org/wiki/Point_Cloud_Library"},
  {"ext":["ptx"],"name":"PTX","desc":"Leica Geosystems の ASCII 点群形式。スキャンごとにスキャナ位置や変換行列のヘッダを持ち、格子状に並んだ点を記録する。","spec":"Leica Geosystems の形式（Cyclone の ASCII 交換形式）","url":"https://en.wikipedia.org/wiki/Point_cloud"},
  {"ext":["e57"],"name":"E57","desc":"3D スキャナの点群交換用標準形式。バイナリ部と XML 部からなり、点群とスキャン画像・姿勢情報をベンダ中立に格納できる。","spec":"ASTM E2807","url":"http://www.libe57.org/"},
  {"ext":["xyz"],"name":"XYZ（点群テキスト）","desc":"1行に1点の X Y Z 座標（＋色など）を空白区切りで並べただけの単純なテキスト点群。決まった規格はなく、列の意味は出力ソフト依存。","spec":"慣行形式（正式な規格なし）","url":"https://en.wikipedia.org/wiki/Point_cloud"},
  {"ext":["pts"],"name":"PTS","desc":"Leica Geosystems の ASCII 点群形式。先頭行に点数を置き、各行に X Y Z・反射強度・RGB を並べる。","spec":"Leica Geosystems の形式（Cyclone の ASCII 交換形式）","url":"https://en.wikipedia.org/wiki/Point_cloud"}]},
 {"id":"text","name":"テキスト・データ","note":"文字コードは中身から判定。ワールドファイル・prj も中身はテキスト。ここに無い拡張子でも、中身がテキストならテキストとして表示する。kmz は中の KML を出す。saf は SXF の属性ファイル（起動画面では CAD 図面の欄に出す）。ifc・stp・igs・brep は 3D でも表示する。gltf・glb・obj・stl・fbx・3ds は 3D（面の形）で表示する（obj は点群でも見られる）。グリッドデータ（JPGIS の格子の xml・gml、ESRI の asc、格子に並んだ X Y Z の txt・csv）は高さの段彩の図・3D で表示する。xsl・xslt・xsd はツリーと一覧には出さない。","rows":[{"ext":["txt","text","log"],"name":"プレーンテキスト","desc":"装飾情報を持たない文字だけのファイル。log はプログラムや機器の記録を時系列に書き出したもの。文字コードはファイルごとに様々。","spec":"形式としての規格なし（文字コードは UTF-8、Shift_JIS 等）","url":"https://ja.wikipedia.org/wiki/%E3%83%97%E3%83%AC%E3%83%BC%E3%83%B3%E3%83%86%E3%82%AD%E3%82%B9%E3%83%88"},
  {"ext":["csv"],"name":"CSV（Comma-Separated Values）","desc":"表データをカンマ区切り・1行1レコードで表すテキスト形式。表計算ソフトやデータベースとの受け渡しに広く使われる。","spec":"RFC 4180","url":"https://ja.wikipedia.org/wiki/Comma-Separated_Values"},
  {"ext":["tsv","tab"],"name":"TSV（Tab-Separated Values）","desc":"CSV の区切り文字をタブに変えたもの。値にカンマを含む表データで扱いやすい。","spec":"CSV（RFC 4180）のタブ区切り版（慣行形式）","url":"https://ja.wikipedia.org/wiki/Comma-Separated_Values"},
  {"ext":["md","markdown"],"name":"Markdown","desc":"プレーンテキストに簡単な記号で見出しや強調を付ける軽量マークアップ記法。README やドキュメントに広く使われる。","spec":"CommonMark 仕様が事実上の標準","url":"https://ja.wikipedia.org/wiki/Markdown"},
  {"ext":["eml"],"name":"メール（EML）","desc":"電子メール 1 通をそのまま保存したファイル。件名・差出人・宛先・日付・本文と添付ファイルを含む。打合せの記録として納めることがある。","spec":"RFC 5322・MIME (RFC 2045〜2047)","url":"https://ja.wikipedia.org/wiki/MIME"},
  {"ext":["mht","mhtml"],"name":"Web ページ（MHTML）","desc":"Web ページを画像ごと 1 つのファイルに保存したもの (ブラウザーの「名前を付けて保存」の「Web ページ、単一ファイル」)。","spec":"RFC 2557","url":"https://ja.wikipedia.org/wiki/MHTML"},
  {"ext":["html","htm","xhtml","xht"],"name":"HTML（Web ページ）","desc":"Web ページの記述言語。古い成果品の報告書・閲覧用の目次のページなどに使われる。Qolédé では「ページ」でスクリプトを動かさずに表示し（成果品の中の画像・CSS だけを使い、外へは読みに行かない）、「文字」でソースを見る。フレームのページは中のページへのリンクの一覧にする。","spec":"WHATWG HTML Living Standard","url":"https://html.spec.whatwg.org/"},
  {"ext":["json"],"name":"JSON（JavaScript Object Notation）","desc":"名前と値の組と配列でデータを表すテキスト形式。Web API や設定ファイルの標準的なデータ交換形式。","spec":"RFC 8259、ECMA-404、ISO/IEC 21778","url":"https://en.wikipedia.org/wiki/JSON"},
  {"ext":["yaml","yml"],"name":"YAML","desc":"インデントで構造を表す、人間に読みやすいデータ記述形式。設定ファイルによく使われる。","spec":"YAML 1.2 仕様","url":"https://ja.wikipedia.org/wiki/YAML"},
  {"ext":["prj"],"name":"PRJ（座標系定義ファイル）","desc":"シェープファイル等に付随し、座標系・投影法を WKT（Well-Known Text）で記述したテキストファイル。","spec":"ESRI の WKT 表記（シェープファイル付随ファイル）","url":"https://en.wikipedia.org/wiki/Well-known_text_representation_of_coordinate_reference_systems"},
  {"ext":["dbf"],"name":"DBF（dBASE の表）","desc":"dBASE のデータベースの表の形式。シェープファイルの属性（地物ごとの 1 行）を持つ。Qolédé では CSV と同じ表にして表示する。文字コードは .cpg、無ければ言語ドライバ ID、それも無ければ中身から推定（UTF-8 か Shift_JIS）。","spec":"dBASE III+ のファイル構造（シェープファイルの属性は Esri Shapefile Technical Description）","url":"https://en.wikipedia.org/wiki/.dbf"},
  {"ext":["cpg"],"name":"CPG（文字コードの指定）","desc":"シェープファイルの .dbf の文字コード（UTF-8・SJIS・932 など）を 1 行で書いたテキストファイル。","spec":"Esri の慣習（シェープファイル付随ファイル）","url":"https://ja.wikipedia.org/wiki/シェープファイル"},
  {"ext":["tfw","tifw","tiffw","jgw","jpgw","pgw","pngw","gfw","bpw","wld"],"name":"ワールドファイル","desc":"画像（TIFF/JPEG/PNG/GIF/BMP）に地理座標を与えるためのテキストファイル。アフィン変換の6係数を1行ずつ書く。拡張子は対象画像の形式ごとに決まる。wld は形式を問わない汎用名。","spec":"ESRI の慣行形式","url":"https://en.wikipedia.org/wiki/World_file"},
  {"ext":["geojson"],"name":"GeoJSON","desc":"JSON で点・線・面などの地理情報を表す形式。Web 地図でのデータ交換に広く使われる。","spec":"RFC 7946","url":"https://ja.wikipedia.org/wiki/GeoJSON"},
  {"ext":["jsonld"],"name":"JSON-LD","desc":"JSON で Linked Data（意味づけされたデータ）を表す形式。Web ページの構造化データなどに使われる。","spec":"W3C 勧告（JSON-LD 1.1）","url":"https://ja.wikipedia.org/wiki/JSON-LD"},
  {"ext":["topojson"],"name":"TopoJSON","desc":"GeoJSON の拡張。隣接する図形の共有境界を「弧（arc）」として1回だけ記録し、ファイルサイズを大幅に減らす。","spec":"GeoJSON の拡張（TopoJSON の公開仕様）","url":"https://raw.githubusercontent.com/topojson/topojson-specification/master/README.md"},
  {"ext":["ndjson","jsonl"],"name":"NDJSON / JSON Lines","desc":"1行に1つの JSON を書く形式。ログや大量データの逐次処理に向く。ndjson と jsonl はほぼ同義。","spec":"1行1 JSON の慣行（ndjson.org の仕様文書）","url":"https://github.com/ndjson/ndjson-spec"},
  {"ext":["xml"],"name":"XML（Extensible Markup Language）","desc":"タグで構造を記述する汎用マークアップ言語。電子納品の管理ファイル（INDEX_C.XML 等）の基礎形式でもある。","spec":"W3C XML 1.0","url":"https://ja.wikipedia.org/wiki/XML"},
  {"ext":["xsl","xslt"],"name":"XSLT","desc":"XML 文書を別の XML や HTML・テキストに変換するルールを書く言語。xsl はそのスタイルシートの拡張子。","spec":"W3C XSLT（XSL の一部）","url":"https://ja.wikipedia.org/wiki/XSL_Transformations"},
  {"ext":["xsd"],"name":"XML Schema（XSD）","desc":"XML 文書の要素・属性・データ型の構造定義を XML 自身で書くスキーマ言語。","spec":"W3C XML Schema","url":"https://ja.wikipedia.org/wiki/XML_Schema"},
  {"ext":["kml"],"name":"KML（Keyhole Markup Language）","desc":"Google Earth 系の地理情報 XML 形式。地点・線・面や説明を記述し、地図上に表示する。","spec":"OGC KML 2.2 / 2.3","url":"https://ja.wikipedia.org/wiki/Keyhole_Markup_Language"},
  {"ext":["gml"],"name":"GML（Geography Markup Language）","desc":"地理情報を表す XML 文法の国際標準。基盤地図情報など公的地理データでも使われる。数値標高モデル・測量のグリッドデータ（gml:GridCoverage・RectifiedGridCoverage）は、高さの段彩の図・3D で表示し、地図に重ねられる。","spec":"ISO 19136、OGC Geography Markup Language","url":"https://ja.wikipedia.org/wiki/Geography_Markup_Language"},
  {"ext":["asc"],"name":"ESRI ASCII グリッド","desc":"格子の列・行の数、左下の座標、升の大きさ、値なしの値（ncols・nrows・xllcorner・yllcorner・cellsize・NODATA_value）の見出しに続けて、北の行から高さの値を並べた文字の形式。数値標高モデルの受け渡しに広く使われる。Qolédé では高さの段彩の図・3D で表示し、地図に重ねられる（座標系は同じ名前の .prj か、選んだ系）。","spec":"Esri ASCII raster format","url":"https://desktop.arcgis.com/en/arcmap/latest/manage-data/raster-and-images/esri-ascii-raster-format.htm"},
  {"ext":["kmz"],"name":"KMZ","desc":"KML ファイル（と参照画像など）を ZIP で1つにまとめた形式。Qolédé では中の KML を取り出して表示する。","spec":"KML（OGC KML 2.2 / 2.3）の ZIP 形","url":"https://en.wikipedia.org/wiki/KML"},
  {"ext":["saf"],"name":"SAF（SXF 属性ファイル）","desc":"SXF Ver.3.0 以降で図形に付けた属性を格納するファイル。図面ファイルと同じ名前で拡張子だけが SAF、中身は XML。","spec":"SXF Ver.3.1 仕様書 附属書 属性付加機構編","url":"https://ja.wikipedia.org/wiki/SXF"},
  {"ext":["ifc"],"name":"IFC（Industry Foundation Classes）","desc":"BIM/CIM のモデル交換用データ形式。建物・土木構造物の形状と属性をベンダ中立に記述する。Qolédé では専用ビューで表示する。","spec":"ISO 16739-1（buildingSMART）","url":"https://ja.wikipedia.org/wiki/Industry_Foundation_Classes"},
  {"ext":["stp","step"],"name":"STEP（3D の製品モデル）","desc":"製品の 3D 形状と組立て構成を交換する国際標準形式。中身は STEP のテキスト表現で、AP203・AP214・AP242 などの応用プロトコルがある。Qolédé では 3D で表示する。","spec":"ISO 10303（ファイルの書き方は ISO 10303-21）","url":"https://en.wikipedia.org/wiki/ISO_10303-21"},
  {"ext":["igs","iges"],"name":"IGES（Initial Graphics Exchange Specification）","desc":"CAD 間で 3D・2D の形状を交換する古典的なテキスト形式。80 桁の固定長の行で書く。Qolédé では 3D で表示する。","spec":"ANSI の IGES 5.3（US PRO/IPO-100）","url":"https://ja.wikipedia.org/wiki/IGES"},
  {"ext":["brep","brp"],"name":"BREP（Open CASCADE の形状形式）","desc":"Open CASCADE Technology の境界表現（B-rep）の形状をテキストで書き出した形式。Qolédé では 3D で表示する。","spec":"Open CASCADE Technology の BRep Format","url":"https://dev.opencascade.org/doc/overview/html/specification__brep_format.html"},
  {"ext":["gltf","glb"],"name":"glTF（GL Transmission Format）","desc":"3D の形と材質を軽く受け渡すための形式。gltf は JSON と別ファイルの .bin・画像、glb はそれらを 1 つにまとめたバイナリ。Qolédé では 3D で表示する（同じフォルダの .bin も読む）。","spec":"Khronos Group の glTF 2.0（ISO/IEC 12113）","url":"https://ja.wikipedia.org/wiki/GlTF"},
  {"ext":["obj"],"name":"Wavefront OBJ","desc":"Wavefront が公開した 3D 形状のテキスト形式。頂点・法線・テクスチャ座標と面を記述し、3DCG ソフト間の交換に広く使われる。Qolédé では 3D で表示し（同じフォルダの .mtl の色も使う）、点群としても見られる。","spec":"Wavefront の公開形式","url":"https://ja.wikipedia.org/wiki/Wavefront_.objファイル"},
  {"ext":["stl"],"name":"STL（3D の三角形の面）","desc":"3D プリンタや CAD で使われる、形を三角形の面だけで表す形式。ASCII とバイナリがあり、単位や色の決まりは無い。Qolédé では 3D で表示する（単位は大きさから見立てる）。","spec":"3D Systems が定めた形式（事実上の標準）","url":"https://ja.wikipedia.org/wiki/Standard_Triangulated_Language"},
  {"ext":["fbx"],"name":"FBX","desc":"3DCG ソフト間で形・材質・階層を受け渡す形式。バイナリと ASCII がある。Qolédé では 3D で形と色を表示する（アニメーションやテクスチャは描かない）。","spec":"Autodesk の形式（仕様は非公開）","url":"https://ja.wikipedia.org/wiki/FBX"},
  {"ext":["3ds"],"name":"3DS（3D Studio）","desc":"古い 3D Studio のバイナリ形式。形・材質・物の階層を塊（チャンク）で持つ。Qolédé では 3D で表示する。","spec":"Autodesk 3D Studio の形式（仕様は非公開）","url":"https://en.wikipedia.org/wiki/.3ds"}]},
 {"id":"video","name":"動画","note":"再生できるかは中身の符号化と WEBブラウザで決まる。再生できないときは理由を案内する。","rows":[{"ext":["mp4","m4v"],"name":"MP4（MPEG-4 Part 14）","desc":"映像・音声・字幕を格納するコンテナ形式の代表格。m4v は同じ形式の別の拡張子。","spec":"ISO/IEC 14496-14","url":"https://ja.wikipedia.org/wiki/MP4"},
  {"ext":["mov"],"name":"QuickTime ムービー","desc":"Apple の QuickTime のコンテナ形式。MP4 の基礎になった形式で、映像編集の現場でも使われる。","spec":"Apple QuickTime File Format","url":"https://en.wikipedia.org/wiki/.mov"},
  {"ext":["webm"],"name":"WebM","desc":"Google が推進する Web 向けコンテナ形式。Matroska のサブセットで、VP8/VP9/AV1 映像と Vorbis/Opus 音声を格納する。","spec":"Google の WebM 仕様（Matroska のサブセット）","url":"https://ja.wikipedia.org/wiki/WebM"},
  {"ext":["ogv"],"name":"Ogg Video（Theora）","desc":"Xiph.Org の Ogg コンテナに Theora 映像を格納した形式。オープンでライセンスフリーな動画形式として策定された。","spec":"Xiph.Org の Ogg コンテナ＋Theora 符号化","url":"https://ja.wikipedia.org/wiki/Theora"},
  {"ext":["mkv"],"name":"Matroska Video","desc":"映像・音声・字幕・チャプターを自由に格納できるオープンコンテナ形式。ほぼ全ての符号化を内包できる。","spec":"Matroska（RFC 9559）","url":"https://ja.wikipedia.org/wiki/Matroska"},
  {"ext":["3gp"],"name":"3GP","desc":"第3世代携帯電話向けに策定された小型コンテナ形式。MP4 を簡略化し、低帯域・低性能端末向けに設計された。","spec":"3GPP TS 26.244","url":"https://en.wikipedia.org/wiki/3GP"},
  {"ext":["avi"],"name":"AVI（Audio Video Interleave）","desc":"Microsoft の古典的コンテナ形式。RIFF ベースで映像と音声を交互に格納する。中の符号化は多種多様。","spec":"Microsoft RIFF ベースの公開仕様","url":"https://ja.wikipedia.org/wiki/AVI"},
  {"ext":["wmv","asf"],"name":"ASF / WMV","desc":"Microsoft のストリーミング向けコンテナ ASF と、その中の映像符号化 WMV。wmv ファイルの中身は通常 ASF コンテナ。","spec":"Microsoft Advanced Systems Format 仕様","url":"https://ja.wikipedia.org/wiki/Advanced_Systems_Format"},
  {"ext":["mpg","mpeg","vob","m2v"],"name":"MPEG-1 / MPEG-2 プログラムストリーム","desc":"DVD などで使われた MPEG のファイル形 (vob は DVD ビデオの中のもの、m2v は映像だけのもの)。映像は MPEG-1 または MPEG-2（H.262）。デジタル放送のトランスポートストリーム（TS）とは別の形。Qolédé では 1 コマずつ復号して MP4 に作り直してから再生する。","spec":"MPEG-1（ISO/IEC 11172-1）、MPEG-2（ISO/IEC 13818-1、映像は ITU-T H.262）","url":"https://en.wikipedia.org/wiki/MPEG_program_stream"},
  {"ext":["mts","m2ts"],"name":"MPEG-2 TS（AVCHD / BDAV）","desc":"ビデオカメラの AVCHD（mts）と Blu-ray の BDAV（m2ts）で使われるトランスポートストリーム。映像は主に H.264。","spec":"MPEG-2 TS（ISO/IEC 13818-1 = ITU-T H.222.0）を AVCHD / BDAV で使うもの","url":"https://en.wikipedia.org/wiki/MPEG_transport_stream"}]},
 {"id":"audio","name":"音声","note":"再生できるかは中身の符号化と WEBブラウザで決まる。拡張子で断らずに再生を試す。","rows":[{"ext":["wav","wave"],"name":"WAVE（WAV）","desc":"Microsoft と IBM が策定した RIFF ベースの音声形式。ふつうは無圧縮のリニア PCM を格納する。","spec":"Microsoft / IBM の RIFF WAVE 仕様","url":"https://ja.wikipedia.org/wiki/WAV"},
  {"ext":["mp3"],"name":"MP3（MPEG-1 Audio Layer III）","desc":"非可逆圧縮の音声形式の代表格。音楽や録音の配布に広く使われる。","spec":"ISO/IEC 11172-3、ISO/IEC 13818-3","url":"https://ja.wikipedia.org/wiki/MP3"},
  {"ext":["m4a","aac"],"name":"AAC（Advanced Audio Coding）","desc":"MP3 の後継の非可逆圧縮の音声符号化。m4a は AAC などの音声を MP4 コンテナに入れたもの、aac は裸のストリーム（ADTS）。","spec":"ISO/IEC 13818-7、ISO/IEC 14496-3","url":"https://ja.wikipedia.org/wiki/AAC"},
  {"ext":["flac"],"name":"FLAC（Free Lossless Audio Codec）","desc":"可逆圧縮の音声形式。元の音を損なわずに小さくできる。","spec":"RFC 9639（Xiph.Org）","url":"https://ja.wikipedia.org/wiki/FLAC"},
  {"ext":["ogg","oga"],"name":"Ogg 音声（Vorbis など）","desc":"Xiph.Org の Ogg コンテナに Vorbis などの音声を格納した形式。oga は音声だけの Ogg の拡張子。","spec":"Xiph.Org の Ogg（RFC 3533）＋Vorbis 符号化","url":"https://ja.wikipedia.org/wiki/Ogg"},
  {"ext":["opus"],"name":"Opus","desc":"低遅延で音声通話から音楽まで扱える非可逆圧縮の音声符号化。ふつうは Ogg コンテナに入れる。","spec":"RFC 6716（IETF）","url":"https://en.wikipedia.org/wiki/Opus_(audio_format)"},
  {"ext":["weba"],"name":"WebM 音声","desc":"WebM コンテナに Vorbis / Opus の音声だけを格納したもの。","spec":"Google の WebM 仕様（Matroska のサブセット）","url":"https://ja.wikipedia.org/wiki/WebM"}]},
 {"id":"archive","name":"書庫","note":"成果品のフォルダの中の ZIP・LZH・tar・gz・tar.gz・7z・RAR・ifcZIP と CD・DVD・BD のイメージ（ISO・UDF）は、選ぶと目次（中のファイルの名前と大きさ）を出し、「中のファイルをツリーに広げる」でその下に中のフォルダ・ファイルを並べて、ほかのファイルと同じように開ける。中の管理ファイルの属性は付かない。中身が電子成果品の書庫なら「電子成果品として開き直す」で開き直せる。ZIP・LZH・tar・tar.gz・7z・RAR に圧縮した成果品と、成果品を書いたディスクのイメージは、起動画面の「圧縮ファイルを開く」かドラッグ＆ドロップで開く（包んだフォルダの 1 段・PRODUCT の段は外す）。","rows":[{"ext":["zip"],"name":"ZIP","desc":"複数のファイルとフォルダを 1 つにまとめて圧縮する書庫の形式。オンライン電子納品の成果品や、打合せ簿・その他資料の添付をまとめるのに使われる。","spec":"PKWARE の APPNOTE（ZIP File Format Specification）、ISO/IEC 21320-1（文書の入れ物としての ZIP）","url":"https://ja.wikipedia.org/wiki/ZIP_(ファイルフォーマット)"},
  {"ext":["ifczip"],"name":"ifcZIP","desc":"IFC のファイルを ZIP で圧縮したもの。中身は ZIP で、IFC（.ifc）が入っている。広げた .ifc は IFC と同じに開く。","spec":"buildingSMART International（IFC の配布形式）","url":"https://technical.buildingsmart.org/standards/ifc/ifc-formats/"},
  {"ext":["lzh","lha"],"name":"LZH（LHA）","desc":"日本で広く使われた書庫の形式。平成 10 年代の成果品や添付に見られる。-lh0-（無圧縮）・-lh1-・-lh4-・-lh5-・-lh6-・-lh7- を展開する（-lh2-・-lh3- などのごく古い方式は取り出せない）。名前の文字コードは Shift_JIS が多い。","spec":"LHA の公開の仕様（ヘッダーのレベル 0・1・2・3）","url":"https://ja.wikipedia.org/wiki/LHA"},
  {"ext":["tar"],"name":"tar","desc":"複数のファイルとフォルダを圧縮せずに 1 つにまとめる書庫の形式。UNIX 系の環境で使われる。","spec":"POSIX.1（ustar・pax）","url":"https://ja.wikipedia.org/wiki/Tar_(ファイルフォーマット)"},
  {"ext":["gz"],"name":"gzip","desc":"1 つのファイルを圧縮する形式。中のファイルを 1 つ取り出す。","spec":"RFC 1952（IETF）","url":"https://ja.wikipedia.org/wiki/Gzip"},
  {"ext":["tgz"],"name":"tar.gz","desc":"tar の書庫を gzip で圧縮したもの（拡張子 .tar.gz・.tgz）。","spec":"POSIX.1（tar）＋RFC 1952（gzip）","url":"https://ja.wikipedia.org/wiki/Tar_(ファイルフォーマット)"},
  {"ext":["7z"],"name":"7z（7-Zip）","desc":"7-Zip の書庫の形式。圧縮率が高く、ソリッド（複数のファイルをまとめて圧縮）にできる。LZMA・LZMA2・PPMd・BZip2・Deflate と BCJ・BCJ2 などの前処理を展開する（暗号化したものは取り出せない）。","spec":"7-Zip の 7zFormat.txt（Igor Pavlov、公開）","url":"https://ja.wikipedia.org/wiki/7z"},
  {"ext":["rar"],"name":"RAR","desc":"RARLAB の WinRAR の書庫の形式。RAR 1.5〜4.x と RAR 5.0 を展開する（ソリッド書庫も。暗号化したもの・分割した書庫の 2 つ目以降は取り出せない）。展開は libarchive（BSD-2-Clause）の読み取りで、RARLAB の unrar は使わない。","spec":"RARLAB の RAR 5.0 archive format（公開）、RAR 4.x は公開の technote","url":"https://ja.wikipedia.org/wiki/RAR"},
  {"ext":["iso","udf"],"name":"CD・DVD・BD のイメージ","desc":"光ディスクの中身を 1 つのファイルに写したもの。電子納品の媒体の形式の ISO 9660（レベル 1）・Joliet（CD-R）、UDF Bridge（DVD-R）、UDF 2.6（BD-R）と Rock Ridge を読む（UDF 1.02〜2.60。追記のディスクの VAT・スペアリング・メタデータパーティションも）。中身はイメージのその範囲をそのまま使うので、展開せず、大きさの上限が無い。zisofs の圧縮・リンクは取り出せない。","spec":"ECMA-119（ISO 9660）、Joliet Specification、IEEE P1282（Rock Ridge）、ECMA-167・OSTA UDF 2.60","url":"https://ja.wikipedia.org/wiki/ISOイメージ"}]}];
      // ==== データここまで ====
      (function () {
        // カード → 一覧の群 (と拡張子の絞り込み)。【変更 0.1841】管理ファイルの欄 (mgmt) はテキストなどの欄にまとめた。saf は CAD の群 (0.922)
        const PICK: Record<string, (g: string, ext: string[]) => boolean> = {
          doc: (g) => g === 'doc' || g === 'office' || g === 'ebook',   // 【変更 0.1140】EPUB も
          cad: (g, ext) => g === 'cad' || g === 'points' || (g === 'text' && ext.includes('saf')),   // 【変更 0.922】SXF の属性ファイル (saf) は CAD 図面の欄に
          photo: (g) => g === 'image',   // 【変更 0.1841】動画・音声は別の欄に (0.875〜0.1840 は写真の欄に入れていた)
          text: (g, ext) => (g === 'text' && !ext.includes('saf')) || g === 'archive',   // 【変更 0.954】書庫 (ZIP) もテキスト・データの欄に。【変更 0.1841】管理ファイルの欄をまとめたので XML 系も
          audio: (g) => g === 'audio',   // 【追加 0.1841】
          video: (g) => g === 'video'   // 【追加 0.1841】
        };
        const el = (tag: string, cls?: string, text?: string) => {
          const e = document.createElement(tag);
          if (cls) e.className = cls;
          if (text !== undefined) e.textContent = text;
          return e;
        };
        const build = (d: HTMLDetailsElement) => {
          if (d.dataset.qdBuilt) return;
          const pick = PICK[d.dataset.qdCat || ''];
          if (!pick) return;
          d.dataset.qdBuilt = '1';
          const box = el('div', 'qd-fmt-cat');
          for (const g of QD_FORMATS) {
            const rows = g.rows.filter(r => pick(g.id, r.ext));
            if (!rows.length) continue;
            box.appendChild(el('p', 'qd-fmt-cat-h', g.name + (g.note ? ' ― ' + g.note : '')));
            // カードの幅が狭いので表にせず、1 形式を 1 まとまり (拡張子と形式名・説明・規格と参考) にして縦に並べる
            const list = el('ul', 'qd-fmt-list');
            for (const r of rows) {
              const li = el('li');
              li.title = r.name + ': ' + r.desc;   // マウスを載せると説明だけを出す
              const head = el('p', 'qd-fmt-row-h');
              head.append(el('span', 'qd-fmt-ext', r.ext.map(e => '.' + e).join(' ')), ' ', el('b', '', r.name));
              const spec = el('p', 'qd-fmt-row-spec', '規格・仕様: ' + r.spec);
              // 【変更 0.946】参考の URL は空白で区切って複数書ける (2 つ目からは「参考2」「参考3」…)
              const urls = r.url ? r.url.split(' ').filter(Boolean) : [];
              urls.forEach((u, k) => {
                const a = el('a', '', k ? '参考' + (k + 1) : '参考') as HTMLAnchorElement;
                a.href = u;
                a.target = '_blank';
                a.rel = 'noopener noreferrer';
                a.title = u + ' (外のページを開きます)';
                spec.append(' ・ ', a);
              });
              li.append(head, el('p', 'qd-fmt-row-desc', r.desc), spec);
              list.appendChild(li);
            }
            box.appendChild(list);
          }
          d.appendChild(box);
        };
        const all = () => Array.from(document.querySelectorAll<HTMLDetailsElement>('#start-screen details.qd-fmt-more[data-qd-cat]'));
        for (const d of all()) d.addEventListener('toggle', () => { if (d.open) build(d); });
        window.addEventListener('beforeprint', () => { all().forEach(build); });
      })();
