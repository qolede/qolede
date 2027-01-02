// 【追加 0.516】上限の台帳。壊れたファイル・悪意のあるファイルでメモリや時間を使い切らないための上限を、ここに集める。
// 値はそれぞれの場所に書いてあったものと同じ (0.516 では 1 つも変えていない)。なぜその値かは、使う場所の注釈に書いてある。
// 新しい上限はここに足す。src のあちこちにリテラルで書くと tests/unit/limits.test.ts が止める。
// ほかの分野を import しない (Worker のバンドルからも読むので、定数と小さなヘルパーだけを置く)。
const MB = 1024 * 1024;
/* 【追加 0.817】n MB。副作用の無い関数として印を付け、組み立てで使われない上限の式が残らないようにする (F1) */
/* #__NO_SIDE_EFFECTS__ */
function mb(n: number) { return n * MB; }

// ---- Office・一太郎 ----
export const OFFICE_FILE_BYTES = mb(300);           // 開くファイルの大きさ。【変更 0.2871】これを超える文書は「開く」を押してから読む (shell/big-file)
export const OFFICE_FILE_MAX_BYTES = mb(1024);      // 【追加 0.2871】「開く」を押したときに読む文書の大きさの上限 (写真 180 枚・620 MB の docx が約 3 秒、メモリー +2 GB)
export const OFFICE_PART_BYTES = mb(256);           // ZIP の中の 1 部品を展開した大きさ
export const OFFICE_MEDIA_TOTAL_BYTES = mb(1024);   // 1 文書から取り出す画像の合計。【変更 0.2871】512 MB → 1 GB (文書の上限 OFFICE_FILE_MAX_BYTES と同じに。写真の多い大きな文書の後ろの写真が出なくなるため)
export const OFFICE_THUMB_FILE_BYTES = mb(80);      // 縮小画像を作るファイルの大きさ
export const OFFICE_THUMB_XML_BYTES = mb(8);        // 【追加 0.5321】内蔵の読み取りで縮小画像を作る OpenDocument の本文 (content.xml を展開した大きさ・1 つの XML の .fods など)。これを超えるとアイコンにする (丸ごと DOMParser に渡すので、45 MB の ods で一覧が 5 秒止まった)
export const ODF_KEY_ITERATIONS = 100_000_000;       // 【追加 0.7551】合言葉つきの OpenDocument の鍵を作る回数 (PBKDF2・Argon2 の繰り返し)。LibreOffice は 10 万回・Argon2 は 3 回。これを超えるものは壊れとみて断る
export const ODF_ARGON2_WORK_KIB = 16 * 1024 * 1024;  // 【追加 0.7551】Argon2 の回数 × メモリー (KiB) の上限 (16 GiB 分、約 30 秒)。LibreOffice は 3 回 × 64 MiB (約 0.3 秒)。メモリーそのものは kernels の側で 1 GiB まで
// 【追加 0.1140】EPUB (formats/ebook)
export const EPUB_FILE_BYTES = mb(2048);            // 開く EPUB の大きさ (目次と使う部品だけを読むので、全体は読まない)。【変更 0.2871】500 MB → 2 GB (中身は章ごとに取り出すので、全体の大きさではメモリーが増えない)
export const EPUB_PART_BYTES = mb(64);              // 中の 1 部品 (本文の XHTML・CSS・画像・書体) を展開した大きさ
export const EPUB_CHAPTER_BYTES = mb(256);          // 1 つの章で取り出す部品 (本文・CSS・画像・書体) の合計
export const EPUB_CHAPTER_PARTS = 2000;              // 1 つの章で取り出す部品 (画像・CSS・書体) の数
export const EPUB_CSS_IMPORT_DEPTH = 8;              // CSS の @import をたどる深さ
export const EPUB_TOC_ENTRIES = 5000;                // 目次の項目の数
export const EPUB_TOC_DEPTH = 32;                    // 目次の入れ子の深さ
export const COMIC_PAGES = 5000;                     // 【追加 0.12391】漫画の書庫 (CBZ など) で並べるページの数
export const AOZORA_TEXT_BYTES = mb(16);             // 【追加 0.12391】本の形にする青空文庫のテキストの大きさ (いちばん長い作品で 3 MB ほど)
export const AOZORA_HEAD_BYTES = 65536;               // 【追加 0.12391】青空文庫の書式かを見分けるのに読む頭の大きさ
export const AOZORA_IMAGE_PARTS = 5000;              // 【追加 0.12391】青空文庫のテキストの挿絵の数
export const MOBI_FILE_BYTES = mb(1024);              // 【追加 0.12391】開く Kindle・Mobipocket の本の大きさ
export const EPUB_VIEWPORT_PX = 100000;              // 固定レイアウトの本文の viewport の幅・高さ (これ以上は無いものとみなす)
// 【追加 0.3501】Access (.mdb・.accdb。office-core/mdb)
export const MDB_ATTACHMENT_BYTES = mb(64);         // 添付ファイル 1 つを展開した大きさ (名前と大きさを出すだけ)
export const MDB_TABLE_CELLS = 3000000;              // 1 つのテーブルを表にするセルの数 (CSV と同じ)
export const MDB_TABLES = 2000;                      // 一覧に並べるテーブルの数
export const VISIO_PAGES = 500;                      // 【追加 0.3502】Visio の図面で描くページの数
export const VISIO_MASTERS = 2000;                   // 【追加 0.3502】Visio の図面で読むマスターの数
export const VISIO_SHAPES = 200000;                  // 【追加 0.3502】Visio の図面で読む図形の数 (ページ・マスターの合計)
export const VISIO_ITEMS = 100000;                   // 【追加 0.3502】Visio の 1 ページで描く線・面・文字の数
export const VISIO_THUMB_SIDE_PX = 20000;            // 【追加 0.3502】.vsd などの縮小画像の幅・高さ (これを超える値は壊れとみて既定の大きさ)
export const VISIO_VSD_STREAMS = 200000;            // 【追加 0.3503】.vsd の中のストリームの数
export const VISIO_VSD_BYTES = mb(512);              // 【追加 0.3503】.vsd のストリームをほどいた大きさの合計
export const VISIO_VSD_CHUNKS = 2000000;            // 【追加 0.3503】.vsd の 1 つのストリームの中のチャンクの数
export const VISIO_VSD_POINTS = 200000;            // 【追加 0.3503】.vsd の折れ線・NURBS の式 1 つの点の数
export const MPP_TASKS = 50000;                    // 【追加 0.3504】MS Project の計画で表に出す作業の数
export const MPP_MEMO_CHARS = 20000;                // 計画のメモ (RTF) から取り出す字の数
export const MPP_GANTT_ROWS = 40;                   // 【追加 0.3504】ガントチャートの 1 ページの行の数
export const MPP_GANTT_PX = 16000;                 // 【追加 0.8451】ガントチャートの日付の欄の幅の上限 (期間が 175 年を超える計画は 1 日の幅を詰める)
export const MPP_LINKS = 20000;                    // 【追加 0.3504】ガントチャートに描く先行の線の数
export const WORD_NEST_DEPTH = 64;                  // 【追加 0.5381】【変更 0.11031】rust/kernels/src/office/ooxml/docx.rs の WORD_NEST_DEPTH も同じ値に。内蔵の表示で Word の表の中の表・ハイパーリンクとフィールドの入れ子を描く深さ。これより内側の表は省いて知らせる (1,000 段の表の入れ子で呼び出しが深すぎて開けなかった)。sdt・ins などの入れ物は深さによらずほどく
export const DOCX_LIB_MAIN_BYTES = mb(1);           // 表示用ライブラリに任せる docx の本文の大きさ
export const DOCX_LIB_PARA_FREE = 2000;              // 【追加 0.12081】この字の数までの段落は、表示用ライブラリの重さに数えない
export const DOCX_LIB_PARA_LOAD = 36_000_000;        // 【追加 0.12081】表示用ライブラリに任せる docx・odt の段落の重さ (FREE を超えた字の数の 2 乗の合計) の上限。8,000 字の段落 1 つ、5,000 字の段落 4 つで届く
export const DOCX_THUMB_LIB_MAIN_BYTES = 128 * 1024;  // 【追加 0.5641】縮小画像を表示用ライブラリで作る docx の本文 (word/document.xml を展開した大きさ) の上限。超えると内蔵の読み取りで作る (ライブラリは文書を丸ごと組み版し、本文 1 KB あたり約 5 ms 画面が止まる)
export const JTDC_EXPANDED_BYTES = mb(256);         // 圧縮した一太郎文書を展開した大きさ
export const OLD_TARO_ATR = 4 * 1024 * 1024;           // 【追加 0.12121】一太郎 Ver.2・3 の飾りのファイル (.atr) から読むバイト数 (実物は 20 KB まで)
export const LOTUS_FM3_BYTES = mb(4);                 // 1-2-3 の .wk3 の書式のファイル (.fm3) から読むバイト数
export const LOTUS_CELLS = 1_000_000;                 // 【追加 0.11921】Lotus 1-2-3 のファイル 1 つから読むセルの数 (リリース 2 のシートの全部は 256 × 8192 = 約 200 万だが、値の入ったものはまず無い)
export const JSD_CELLS = 1_000_000;                   // 【追加 0.11991】三四郎のブック 1 つから読むセルの数 (罫線だけのセルも数える)
export const JSD_PRESS_SIDE_PX = 16384;              // 【追加 0.18001】三四郎の貼り付けた物の控えの画像の 1 辺
export const CSV_CELLS = 3000000;                    // CSV・TSV を表にするセルの数
export const CSV_BUILD_SLICE_MS = 30;               // 【追加 0.9561】CSV の表の行を作るとき、画面に手を離すまでの時間
export const FOLDER_INFO_ROWS = 5000;                 // 【追加 0.3851】フォルダ情報・全体情報の欄に出す項目の行の数 (残りは数だけ)
export const CFB_TREE_DEPTH = 64;                    // 複合文書の目次をたどる深さ
export const CFB_DIFAT_SECTORS = 100000;             // 複合文書の DIFAT をたどる回数
export const OOXML_LIB_SHEET_CELLS = 250_000;        // 【追加 0.5181】表示用ライブラリ (@silurus/ooxml) が 1 枚のシートで読むセルの上限 (ライブラリの worksheet.maxCells と同じ値)。最初に出すシートの値のあるセルがこれを超える xlsx は、初めから内蔵の読み取りで開く
export const OOXML_LIB_PRECOUNT_BYTES = 3_750_000;   // 【追加 0.5181】その数えをするシートの XML の大きさ (展開した大きさ、バイト)。値のあるセルは 15 バイト (<c><v>1</v></c>) より小さくならないので、これより小さいシートは数えない
export const OOXML_LIB_IMPORT_DEPTH = 64;            // 表示用ライブラリの部品の参照の深さ
export const SHEET_COLS = 16384;                     // シートの列の数 (Excel の最大)
export const SHEET_ROWS = 1048576;                   // シートの行の数 (Excel の最大)
export const XLSX_SHEET_SPLIT_BYTES = 4_000_000;     // 【追加 0.904】xlsx のシートの XML (展開した大きさ) がこれより大きいときは、行の並びを塊に分けて解析する (バイト)
export const XLSX_SHEET_PIECE_CHARS = 1_000_000;     // 【追加 0.904】その 1 つの塊の大きさ (文字数。行の区切りまで少し伸びる)
// 【追加 0.965】工事写真台帳の印刷
export const ALBUM_PART_PHOTOS = 200;                 // この枚数を超えたら部に分けて印刷する (作者の決定 2026-12-04)
export const ALBUM_PREP_PARALLEL = 2;                 // 写真を縮める処理を同時に動かす数 (6,000×4,000 画素は解くと 1 枚約 96 MB)
export const ALBUM_PHOTO_BYTES = mb(256);             // 縮めて載せる写真 1 枚の大きさ (これより大きいものは「表示できません」の枠にする)
export const SPEC_XML_BYTES = mb(64);                // 【追加 0.963】簡易整合確認で読む管理ファイル・DTD の大きさの上限 (これより大きいものは読まない)。【変更 0.967】20 → 64 MB (MGMT_XML_BYTES と同じ)
export const SPEC_PDF_BYTES = mb(200);               // 【追加 0.1061】簡易整合確認で PDFium に開かせて確かめる PDF の大きさの上限 (これより大きいものは開かない。一覧に知らせる)
export const SPEC_PDF_FILES = 2000;                  // 【追加 0.1061】簡易整合確認で確かめる PDF の数の上限 (残りは確かめない。一覧に知らせる)
export const DMAP_PHOTOS = 5000;                     // 【追加 0.1066】成果品の地図で撮影位置 (GPS) を読む写真の数の上限 (残りは読まない。地図の上の文に出す)
// 【追加 0.1069】本文で探す (delivery/fulltext-search): 読むファイルの数・1 つの大きさ・PDF のページ数、覚えておく文字の合計、一覧に出すファイルの数
export const FULLTEXT_FILES = 5000;
export const FULLTEXT_FILE_BYTES = mb(200);
export const FULLTEXT_PDF_PAGES = 3000;
export const FULLTEXT_CACHE_CHARS = 40_000_000;
export const FULLTEXT_SHOW_FILES = 300;
export const FULLTEXT_OFFICE_ENTRY_BYTES = mb(64);    // 【追加 0.1069】本文で探すとき Office の中の 1 つの XML (本文・シート・スライド) の大きさの上限 (展開後)
export const CHALKBOARD_HEAD_BYTES = mb(1);            // 【追加 0.1070】小黒板の記入内容を探すとき写真 (JPEG) の頭を読む長さ (XMP などの区画は画像の前にある)
export const SECOND_WINDOW_PX = 4096;                // 【追加 0.1068】別の窓に出す写真の長い辺の画素の上限 (写し取る大きさ)
export const PHOTO_PAIR_PX = 4096;                   // 【追加 0.1065】写真を 2 枚並べるとき、左に残す写真の長い辺の画素の上限 (写し取る大きさ)
export const SIDE_PIN_PX = 4096;                     // 【追加 0.3344】左に残す (書類と図面を並べて見る) とき、PDF のページを描き直す長い辺の画素・写真を写し取る長い辺の画素の上限
export const CAD_SNAP_POINTS = 2000000;              // 【追加 0.1064】図面で測るときに吸い付く点を集める数の上限 (超えたら途中まで。欄に知らせる)。【変更 0.1354】40 万 → 200 万 (格子の索引で引くようにしたので、点が多くても動かすたびに全部は調べない)
export const CAD_PICK_PIECES = 2000000;              // 【追加 0.1351】図面で測るときに控える線の形 (線分・円弧) の数の上限。交点に吸い付く・図形を押して調べるのに使う (超えたら途中まで。欄に知らせる)
export const CAD_FIND_TEXTS = 200000;                // 【追加 0.1064】図面の中の文字を探すときに集める文字の数の上限
export const SXF_CHECK_ENTITIES = 3000000;           // 【追加 0.1096】AP202 の P21 の図面確認で、配置をほどいて確かめる図形の数の上限 (残りは確かめない)
export const SPEC_PHOTO_FILES = 30000;               // 【追加 0.1062】簡易整合確認で中身 (Exif の撮影日時・画素数) を確かめる写真の数の上限 (残りは確かめない。一覧に知らせる)
export const SPEC_PHOTO_HEAD = 131072;               // 【追加 0.1062】写真の頭を読む長さ (Exif と SOF がここに無ければ 1 MB まで読み直す)
// 【追加 0.962】大きな表の行の仮想化 (0.877 のレビューの P7)
export const SHEET_VIRTUAL_CELLS = 60000;            // 見える行 × 列がこれより多い表は、見ている所の行だけを作る (少ない表は今までどおり、下へ足していく)
export const SHEET_WINDOW_CELLS = 6000;              // 仮想化した表で一度に作るセルの数のめやす (見ている所の上下の余白を含む)。【変更 0.4861】30000 → 6000 (作り直すたびに 30 万行の CSV で 1.1〜1.3 秒止まった。6000 で 0.2 秒ほど)
export const SHEET_MERGE_PULL_ROWS = 300;            // 作る範囲の上端にかかる結合は、ここまでなら結合の始まりの行から作る (それより高い結合は上端で切る)
export const SHEET_PRINT_CELLS = 300000;             // 仮想化した表を印刷するときに作るセルの数の上限 (先頭から)
export const SHEET_LINKS = 200000;                   // シートのリンクの数
export const BIFF5_DRAWINGS = 2000;                   // BIFF5 のシートの図形の数
export const SHEET_MERGE_ROWS = 100000;              // 1 つの結合の行の数
export const SHEET_MERGE_COLS = 2000;                // 1 つの結合の列の数
// 【追加 0.900】結合に隠れるセルの持ち方 (0.877 のレビュー R4)
export const SHEET_MERGE_SET_CELLS = 10000;          // 隠れるセルがこれより多い結合は、矩形のまま持つ (1 つずつ並べない)
export const SHEET_COVERED_CELLS = 2000000;          // 1 つずつ並べる「隠れるセル」の合計
export const SHEET_BIG_MERGES = 256;                 // 矩形のまま持つ結合の数
// 【追加 0.614】OpenDocument の表計算 (ods)。LibreOffice は空白の行を 100 万行・列を 1 万 6 千列の「繰り返し」で書く
export const ODS_MATERIAL_REPEAT = 1024;             // 繰り返しのセル・行を 1 つずつ並べる数 (表の描画は 1,024 列まで)
export const ODS_CELLS = 3000000;                    // 1 枚のシートで並べるセルの数
export const XMLSS_CELLS = 3000000;                  // 【追加 0.1137】XML スプレッドシート 2003 の 1 枚のシートで読むセルの数 (超えた分の行は読まない)
export const ODS_FRAMES = 1000;                      // 1 枚のシートで描く画像の枠の数
export const ODS_LIB_NUMFMT_BYTES = mb(64);           // 【追加 0.3491】表示用ライブラリへ渡す前に表示形式を直す content.xml の大きさの上限 (超えたら元のまま渡す)
export const DOCX_LIB_FIX_BYTES = mb(32);             // 【追加 0.14181】表示用ライブラリへ渡す前に docx を直す部品 (document.xml など) の大きさの上限 (超えたら元のまま渡す)
export const XLSX_LIB_FIX_BYTES = mb(32);             // 【追加 0.18401】表示用ライブラリへ渡す前に xlsx を直すときの、中身の合計の上限 (超えたら元のまま渡す)
export const XLSX_LIB_FIX_CF_CELLS = 5000;            // 【追加 0.18401】重複・一意の条件を式に直す範囲のセル数の上限 (式はセルごとに範囲を数える)
// 【追加 0.684】OpenDocument の文書 (odt)
export const ODT_BLOCKS = 200000;                    // 段落と表の行の数
export const ODT_SPAN = 1024;                        // 【追加 0.784】表のセルの結合 (number-columns-spanned・number-rows-spanned) の数
export const ODT_DEPTH = 64;                         // 入れ子 (リスト・表・文字の書式) をたどる深さ
export const ODP_SHAPES = 20000;                     // 【追加 0.824】プレゼンテーションの図形の数 (全部のスライドで)
// 【追加 0.824】odt の表 (細工した文書の結合・繰り返しの大きな数で固まらないように。N1)
export const ODT_TABLE_COLS = 1024;                  // 1 つの表の列の数 (列の繰り返しと横の結合はここまで)
export const ODT_ROW_REPEAT = 100;                   // 行の繰り返しを並べる数
export const ODT_TABLE_CELLS = 3000000;              // 1 つの表のセルの数
export const ODT_NEST_TEXT = 16 * 1024 * 1024;       // 【追加 0.9912】入れ子の表を段落に並べ直した文字の数 (文書全体で。超えた分は切る)
// 【追加 0.854】OpenDocument のグラフ
export const CHART_ROWS = 10000;                     // グラフの控えの表の行の数
export const CHART_VALUES = 10000;                   // 1 つの範囲から読む値の数
export const CHART_SERIES = 256;                     // 【追加 0.900】グラフ 1 つの系列の数 (超えた系列は読まない)
export const CHART_POINTS = 200000;                  // 【追加 0.900】グラフ 1 つの値の合計 (これに届いたら、後ろの系列は読まない)
export const CHART_DRAW_POINTS = 20000;              // 【追加 0.900】グラフ 1 つで描く点の合計 (超えるグラフは項目を間引く)
export const MATH_FIND_NODES = 10000;                // 【追加 0.855】数式の部品の中で math を探して見る要素の数
export const MFENCED_CHARS = 8;                      // 【追加 0.900】数式の mfenced の open・close・separators から使う文字の数
export const JTD_LAYOUT_BOXES = 100000;              // 一太郎の図の枠の数
export const JTD_IMAGE_PIXELS = 40000000;            // 一太郎の図の中の画像の画素数
export const JTD_SNAPSHOT_RECORDS = 200000;          // 一太郎の図 (JSSnapShot) のレコードの数
export const JTD_DRAW_SIDE = 100000;                 // 一太郎の図の幅・高さ
export const RTF_GROUP_DEPTH = 10000;                // RTF の「{」の入れ子の深さ (0.857)
// 【追加 0.900】掛け算で増える所の上限 (0.877 のレビュー R1・R2・R4・R5)
export const RTF_ROW_CELLS = 256;                    // RTF の表の 1 行のセルの定義 (\cellx) の数 (Word の表は 63 列まで)
export const DOC_TABLE_CELLS = 200000;               // .doc・RTF の 1 文書で作る表のセル (行の書式) の合計 (空のセル 50 万個の表は、描く所でタブが落ちた)
export const JTD_FRAMES = 10000;                     // 一太郎の図の枠の表の件数
// 【追加 0.1023】一太郎の図形 (/FigureData の FDMVector)。ezpzfile-jtd 0.5.14 の figure.rs と同じ値
export const JTD_FIGURES = 4096;                     // 1 つの FDMVector から読む図形の数
export const JTD_FIGURE_CMDS = 200000;               // 図形 1 つの描画の点・命令の数
export const JTD_FIGURE_SVG_CHARS = 8000000;         // 図形 1 つの SVG の文字数
export const JTD_FIGURE_DEPTH = 16;                  // 図形の組の入れ子の深さ
export const JTD_FIGURE_SIDE = 4000000;              // 図形の外形の幅・高さ (1/40 mm。100 m)
export const JTD_TEXTURE_PIXELS = 4000000;           // 図形のテクスチャ (FDMBitmap) の画素数
// 【追加 0.11981】花子の図面 (.jhd)
export const JHD_FIGURES = 200000;                   // 図面 1 つから読む図形の数 (組は 1 つと数える)。文字の枠の数も同じ
export const JHD_CMDS = 5000000;                     // 図面 1 つの描画の点・命令の数
export const JHD_PICTURE_PIXELS = 16000000;          // 花子の図面に貼った絵 (FDMBitmap) 1 枚の画素の数
export const JHD_MESH_SPAN = 20000;                  // 網掛けの斜めの線を引く、枠の幅と高さの和 (1/40 mm)
// 【追加 0.964】一太郎の段落の頭のレコードで、章番号・箇条の印 (0xA3・0x50) を探す長さ (単位)。長い頭のレコードを 0x1F のたびに全部見直さない (0.963 のレビュー F-13)
export const PARA_HEAD_SCAN = 1024;
export const METAFILE_EMF_WRAP_BYTES = mb(64);      // METAFILE に包んだ EMF の大きさ (【変更 0.12471】4 MB から。写真の入った控えは 4 MB を超える)
export const METAFILE_WMF_WRAP_BYTES = mb(64);      // METAFILE に包んだ WMF の大きさ
export const EMF_RECORDS_JTD = 10000;                // 一太郎の EMF のレコードの数
export const EMF_RECORDS_RTF = 200000;               // RTF の EMF のレコードの数
export const OFFICE_TIFF_PIXELS = 16_000_000;        // 【追加 0.3482】Office の簡易表示で TIFF の図を展開する画素の数 (超えれば間引く)
export const EMF_POLY_ITEMS = 10000;                 // EMF の 1 つの図形の点・折れ線・文字の数
export const EMF_POLY_POINTS = 100000;               // EMF の折れ線の点の合計
export const EMF_FONT_HEIGHT = 100000;               // EMF の文字の高さ
export const WMF_EXTENT = 300000;                    // WMF の範囲の幅・高さ
export const WMF_DIB_BYTES = mb(24);                // WMF の中の DIB の大きさ
export const WMF_RECORDS = 2000000;                  // WMF のレコードの数
export const WMF_SVG_PARTS = 200000;                 // WMF から作る SVG の部品の数

// ---- ZIP ----
export const ZIP_ENTRIES = 65535;                    // 目次の件数
export const ZIP_UNKNOWN_SIZE_BYTES = mb(512);      // 大きさの記録が無い中身を展開する上限
export const ZIP_EXPAND_BYTES = mb(1024);           // 中身を展開する上限
export const ZIP_FIRST_ALLOC_BYTES = mb(64);        // 展開の前に先に確保する上限
export const ZIP_OFF_MAIN_BYTES = mb(32);           // 【追加 0.12245】展開後がこれ以上の Deflate の中身は、本体の外 (Worker) で展開する
export const ZIP_OFF_MAIN_PACKED = mb(8);           // 【追加 0.12245】圧縮したままでこれ以上のものも同じ (大きさの記録が無いもの)
export const ZIP_DELIVERY_BYTES = mb(2048);         // 【追加 0.537】納品 ZIP を開くとき、中身を展開する合計の上限 (BIM/CIM 要領の圧縮前 4 GB の半分。ブラウザーのメモリのため)
export const ZIP_READ_WINDOW_BYTES = mb(8);       // 【追加 0.2101】納品 ZIP の小さな中身は、書庫の続きをこの大きさずつまとめて読んで取り出す (1 件ごとに読み直さない)
export const ZIP_CENTRAL_BYTES = mb(64);            // 【追加 0.537】ファイルから目次 (中央ディレクトリ) を読むときの大きさの上限
export const LZH_L3_HEADER_BYTES = mb(1);           // 【追加 0.1427】LZH のレベル 3 の頭 (拡張ヘッダーを含む) の大きさの上限 (lhasa の LEVEL_3_MAX_HEADER_LEN と同じ)
export const ARCHIVE_READ_BYTES = mb(1024);         // 【追加 0.959】フォルダの中の LZH・tar・gz を開くとき、書庫を丸ごと読む・gz を展開する大きさの上限
export const DISC_DIR_BYTES = mb(64);              // 【追加 0.4843】CD・DVD・BD のイメージの 1 つのフォルダの目次 (・UDF の VAT) を読む大きさの上限 (壊れたイメージの大きな数で読み過ぎない)
export const DISC_SUSP_BYTES = 65536;                // 【追加 0.4843】Rock Ridge の続き (CE) の 1 か所の大きさの上限
export const DISC_READ_CHUNK = 65536;                // 【追加 0.4941】CD・DVD・BD のイメージの目次を読むとき、小さな読みをまとめる塊の大きさ
export const DISC_READ_CHUNKS = 128;                 // 【追加 0.4941】覚えておく塊の数 (64 KB × 128 = 8 MB)
// 【追加 0.4941】書庫・イメージを成果品として開くとき、中身が書庫の一続きの範囲 (無圧縮) でも、小さなものは切り出し (Blob.slice) にせずバイト列を写して File にする。
// 利用者のファイルの切り出しから作った File は、Chrome では 1 つ 0.4 ms ほどブラウザー側の台帳に載せる手間がかかり (2 万件で 8 秒、最初の読みがその後ろで待つ)、
// バイト列からの File は 2 万件で 0.2 秒 (速さのレビュー 8 巡目 1 回目の R3)。写真のような大きなものは今までどおり切り出す (メモリーに抱えない)
export const ARCHIVE_COPY_BYTES = 262144;             // 写す 1 件の大きさの上限 (256 KB)
export const ARCHIVE_COPY_TOTAL = mb(256);           // 写す合計の上限
export const ARCHIVE_COPY_CHUNK = mb(1);             // 写すために書庫をまとめて読む塊の大きさ
export const ARCHIVE_YIELD_MS = 50;                  // 【追加 0.4961】書庫を成果品として開くとき、画面へ手を離す間隔 (ミリ秒)
export const ARCHIVE_OFF_MAIN_BYTES = mb(1);         // 【追加 0.12461】これ以上の 7z・RAR は、本体の外 (Worker) で展開する
export const ARCHIVE_WASM_KEEP_BYTES = mb(64);       // 【追加 0.4981】7z・RAR の部品のメモリーがこれより大きくなったら、使い終えたときに部品ごと放す
export const MD_WASM_KEEP_BYTES = mb(64);            // 【追加 0.10001】Markdown の整形部品 (rust/md) のメモリーがこれより大きくなったら、使い終えたときに部品ごと放す
export const ZIP_PATH_DEPTH = 128;                   // 【追加 0.704】納品 ZIP で開くパスの階層の数 (ツリーを作る再帰の深さ。Windows のパスの長さ 260 文字では 130 階層に届かない)

// ---- CAD ----
export const CAD_FILE_BYTES = mb(50);               // 解析するファイルの大きさ。【変更 0.1761】これを超える図面は「開く」を押してから読む (縮小画像は作らない。dcz は中の縮小画像を出す)
export const CAD_FILE_MAX_BYTES = mb(1024);         // 【追加 0.1761】「開く」を押したときに読む図面の大きさの上限 (作者の選択。300 MB の dcz が Chrome で約 8 秒)
export const CAD_BIG_MS_PER_MB = 300;               // 【追加 0.1761】大きな図面を読む時間切れを、50 MB を超えた 1 MB ごとにこれだけ延ばす (300 MB で +75 秒)
export const SAF_FILE_BYTES = mb(50);               // 【追加 0.705】図面に合わせて読む SXF の属性ファイル (SAF。XML) の大きさ
export const SHP_DBF_SAMPLE_BYTES = MB / 4;          // 【追加 0.947】Shapefile の .dbf の文字コードを推し量るために読む行の大きさ
export const SHP_SIDE_HEAD_BYTES = MB / 16;          // 【追加 0.947】.dbf のヘッダーと .prj (WKT) を最初に読む大きさ
export const SHP_DBF_TABLE_BYTES = mb(50);           // 【追加 0.947】.dbf を単独で開いて表にする大きさ (これを超えたら先頭の行だけ)
export const DBF_MEMO_BYTES = mb(50);                // 【追加 0.1711】.dbf のメモのファイル (.dbt・.fpt) を読む大きさ (これを超えたら先頭だけ)
export const GEO_OVERLAY_IMAGE_PX = 3072;            // 【追加 0.955】写真地図を地図に重ねるときの縮小画像の長い辺 (画素)
export const GEO_OVERLAY_AUTO_PHOTOS = 12;           // 【追加 0.955】同じフォルダの写真地図がこの枚数までなら、地図を開いたときに全部重ねる
export const GEO_OVERLAY_TIFF_SCAN = 200;            // 【追加 0.955】GeoTIFF のタグを読んで候補を探す TIFF の数 (同じフォルダ)
export const GEO_OVERLAY_SHP_BYTES = mb(200);        // 【追加 0.955】地図に重ねる .shp の大きさの上限
export const GEO_OVERLAY_CAD_POINTS = 400000;        // 【追加 0.1183】地図に重ねる図面 (地理的位置の付いた DWG・DXF) の線の点の数の上限。超えた分は描かない
export const CAD_EXPAND_DOC_ENTITIES = 2000000;      // 1 つの図面で部分図を展開して作る図形の合計
export const CAD_EXPAND_ONE_ENTITIES = 2000000;      // 部分図の展開 1 回で作る図形の数
export const CAD_EXPAND_CALLS = 100000;              // 部分図の展開を呼ぶ回数
export const SXF_CURVE_MEMBERS = 100000;              // SXF の複合曲線 1 つの構成要素の数 (0.858)
export const DXF_LTYPE_DASHES = 64;                  // DXF の線種 1 つの要素 (49) の数 (規格は 12 個まで。0.857)
export const CAD_EXPAND_DEPTH = 10;                  // 部分図の入れ子の深さ
export const DGN_INFINITE_LINE = 1000000;            // DGN V8 でこれより長い線は無限の補助線の候補にする (マスター単位)
export const W2D_EXPANDED_BYTES = mb(512);          // DWF の W2D を展開した後の大きさ
export const W2D_NEST = 16;                          // 【追加 0.604】W2D の圧縮の記録の中にまた圧縮の記録がある入れ子の回数
export const DCZ_DECLARED_BYTES = 0x7fffffe0;          // 【追加 0.1343】DynaCAD の本体の大きさとして書いてある値を信じる上限 (これを超える値は書いていないと見なす。読むのは DCZ_EXPANDED_BYTES まで)
export const DCZ_EXPANDED_BYTES = mb(2040);         // 【追加 0.1342】DynaCAD の図面 (.dcz) の図形の本体を、0 の省略から戻した後の大きさの上限 (超えたら途中まで)。【変更 0.1761】256 MB → 2040 MB (17_進捗図 は 300 MB のファイルが 410 MB に戻り、途中で切れて図形が 1 つも描けなかった)
export const DCZ_RECORD_ROWS = 200000;               // 【追加 0.1342】DynaCAD の図形 1 つの記録の行数 (これ以上は見出しの行と見なさない。見本の最大は数百)
export const DCZ_IMAGES = 64;                        // 【追加 0.1361】DynaCAD の図面の後ろから取り出す画像の数 (見本は 1 枚)
export const DCZ_LAYERS = 1024;                      // 【追加 0.1342】DynaCAD の図面のレイヤの表を読む数 (見本は 12〜36)
export const DCZ_LINE_TYPES = 64;                    // 【追加 0.1343】DynaCAD の線種の表の件数の上限 (見本は 8〜14 件)
export const DCZ_SANE_COORD = 1e7;                   // 【追加 0.1342】DynaCAD の本体の始まりを選ぶとき、まともな座標と見なす大きさ (用紙の mm)
export const W2D_ASCII_DEPTH = 256;                  // 【追加 0.604】W2D の拡張 ASCII の括弧の入れ子の深さ
export const DWF_IMAGE_BYTES = mb(64);              // 【追加 0.1091】DWF の中の画像 1 枚を描く形 (PNG・TIFF) にした後の大きさの上限
export const DWF_IMAGE_TOTAL_BYTES = mb(256);       // 【追加 0.1091】DWF 1 つの中の画像の合計の大きさの上限 (超えた分は描かずに数える)
export const JWW_PEN_WIDTH_MAX = 10000;              // 【追加 0.1034】JWW の見出しの線色の線幅 (1/100mm かドット) として受け取る上限 (これを超える値は並びのずれとみなし、既定の太さにする)
export const JWW_25D_MAX_MM = 1e6;                   // 【追加 0.4303】JWW の 2.5D の高さ・奥行の上限 (mm。1000 m 以上は特別な書き方らしいので描かない)
export const ELLIPSE_PARAM_MAX = 1e6;                // 【追加 0.4461】楕円弧の媒介変数 (ラジアン) の普通の範囲。超えたら 0〜2π に寄せる (CadEllipse)
export const JWW_IMAGE_ENTRIES = 10000;              // 【追加 0.1031】JWW (版 700) の同梱画像の個数 (これを超える個数は壊れているとみなす)
export const JWC_RECORDS = 4_000_000;                // 【追加 0.1481】DOS 版 Jw_cad の JWC の図形の件数の合計 (仮点を含む。ezjww 0.7.14 の JWC_MAX_ENTITIES と同じ。実物は 10 万件台まで)
export const JWC_TEXT_POOL_BYTES = mb(16);           // 【追加 0.1481】JWC の文字列の置き場の大きさ (ezjww の JWC_MAX_TEXT_POOL_BYTES と同じ。実物は 88 KB まで)
export const JWC_TEXT_BYTES = 4096;                  // 【追加 0.1481】JWC の文字 1 つのバイト数 (終わりの NUL を除く。ezjww の JWC_MAX_TEXT_BYTES と同じ)
export const DWG_LAYER_ENTRIES = 65536;              // DWG の表の件数
export const DWG_SECTION_BYTES = mb(256);           // 【追加 0.760】DWG の 1 つの節・ページを展開した後の大きさ (記録を信じて 2 GB 近く確保しないため)
export const DWG_INFO_CHARS = 4096;                // 【追加 0.1215】DWG のファイルの情報 (SummaryInfo・AppInfo) の 1 つの文字の長さ (字)
export const DWG_INFO_PROPS = 256;                 // 【追加 0.1215】DWG のファイルの情報のカスタムの数
export const DWG_POLY_POINTS = 2000000;              // DWG の LWPOLYLINE・SPLINE の点・ノットなどの数 (0.857)
export const DWG_ITEM_COUNT = 200000;                // DWG の 1 つの図形の中の件数 (ハッチの頂点・引出線の点など。0.580)
export const CAD_PROXY_GFX_BYTES = mb(16);          // 【追加 0.1086】図形 1 つの代理図形 (proxy graphics) を読む大きさの上限 (超えたら読まずに飛ばす)
export const CAD_PROXY_GFX_PRIMS = 200000;           // 【追加 0.1086】図形 1 つの代理図形から作る図形の数の上限 (Civil 3D の地形の面の辺など)
export const CAD_PROXY_GFX_DEPTH = 64;               // 【追加 0.1086】代理図形の変換 (PUSH_MODELXFORM) の入れ子の深さ
export const CAD_ACIS_BYTES = mb(64);                // 【追加 0.1089】立体 1 つの ACIS (SAT・SAB) を読む大きさの上限
export const CAD_ACIS_RECORDS = 2000000;             // 【追加 0.1089】立体 1 つの ACIS の記録の数の上限
export const CAD_ACIS_EDGES = 200000;                // 【追加 0.1089】立体 1 つから描く辺の数の上限
export const CAD_ACIS_SPLINE_KNOTS = 100000;          // 【追加 0.1089】ACIS の B スプライン 1 本の節点の数の上限
export const CAD_ACIS_SPLINE_CTRL = 1000000;          // 【追加 0.1089】ACIS の B スプライン 1 本の制御点の数の上限

// ---- TIFF ----
export const TIFF_FILE_BYTES = mb(100);             // 開くファイルの大きさ。【変更 0.2871】これを超える TIFF は「開く」を押してから読む (shell/big-file。一覧の縮小画像は作らない)
export const TIFF_FILE_MAX_BYTES = mb(1024);        // 【追加 0.2871】「開く」を押したときに読む TIFF の大きさの上限 (非圧縮カラー 725 MB が約 2 秒、メモリー +1.6 GB)
export const TIFF_REDUCE_PIXELS = 1e9;                 // 間引いて縮めて出すときの、元の 1 ページの画素数 (0.871。PDFium で描けない大きなもの)
export const TIFF_PIXELS = 120e6;                    // 1 ページの画素数
export const TIFF_DECODE_BYTES = mb(500);           // 展開するデータの大きさ
export const TIFF_THUMB_MEMORY_BYTES = mb(384);     // 縮小画像を作るときの概算メモリ
export const TIFF_THUMB_MEMORY_BYTES_PER_GB = mb(128);   // PC のメモリー 1 GB あたりの、自前で縮小画像を作る概算メモリ (0.870)
export const TIFF_THUMB_MEMORY_MAX_BYTES = mb(1536);     // 自前で縮小画像を作る概算メモリの上限 (0.870)
export const TIFF_MEMORY_BYTES_PER_GB = mb(256);    // PC のメモリ 1 GB あたりの主表示の概算メモリ
export const TIFF_TAG_VALUE_BUDGET = 8000000;        // 1 ファイルで読むタグの値の合計
export const TIFF_TAG_VALUES = 200000;               // 1 つのタグで読む値の数 (【変更 0.975】16 ビットのパレットの色の表 3 × 65536 個が入るように。0.974 までは 10 万)
export const TIFF_ICC_BYTES = mb(16);               // 【追加 0.1124】PDF に包むときに使う埋め込みの ICC (34675) の大きさの上限
export const TIFF_IFD_PAGES = 4096;                  // たどる IFD の数
export const TIFF_LZW_CODES = 1 << 26;               // LZW の 1 ブロックで読む符号の数
export const TIFF_PDF_MAIN_PIXELS = 30e6;            // PDFium で原寸に描く主表示の画素数 (これより大きいものは自前で展開する。0.685)
export const TIFF_PDF_BLOCKS = 65536;                // PDF に包むストリップ・タイルの数 (これより多いものは自前で展開する)
export const TIFF_PDF_PANE_BYTES = TIFF_FILE_MAX_BYTES + mb(64);   // 主表示を PDFium で窓だけ描く、包んだ PDF の大きさ (これより大きいものは今までの作り。0.687。0.688 で 64 MB から TIFF_FILE_BYTES と同じに)。
                                                     // 【変更 0.2871】100 MB → 「開く」の上限 + 包む分の余裕 (大きな TIFF も窓で描く。原寸の絵を作るより軽い)
export const TIFF_OVERVIEW_PIXELS = 8e6;             // TIFF を窓で描くときの全体像 (概観) の画素数
export const TIFF_OVERVIEW_BAND_PIXELS = 4e6;        // 全体像 (概観) を描くときの帯 1 本の画素数 (一度に持つ大きさ)
export const TIFF_OVERVIEW_WORK_PIXELS = 200e6;      // 全体像 (概観) のために細かく描く画素数の合計 (これを超えるときは細かくせずに描く)
export const TIFF_PANE_STRIPS = 400;                 // 窓で描く白黒の、ストリップの数 (これより多く、自前で開ける大きさなら今までの作りの方が速い)
export const TIFF_PANE_COLOR_MIN_PIXELS = 30e6;      // カラーを窓で描くのは、これより大きいものだけ (小さいものは原寸の絵の方が軽い。0.688)
export const TIFF_PANE_COLOR_PIXELS = 400e6;         // カラーを窓で描くときの画素数の上限 (PC のメモリーでさらに下げる。TiffPane.colorLimit)
export const TIFF_PANE_COLOR_BYTES_PER_PX = 32;      // カラーの上限を PC のメモリーから決める割合 (PC のメモリー ÷ これ = 画素数。8 GB で 2.7 億画素)
export const TIFF_PANE_BLOCK_PIXELS = 16e6;          // カラーを窓で描くときのストリップ・タイル 1 つの画素数 (大きいと、拡大して少し動かすたびに全部を復号し直す)
export const TIFF_PANE_PIXELS = 1e9;                 // 白黒の CCITT を窓で描く (原寸の絵を作らない) ときの 1 ページの画素数 (A0・600 dpi で約 5.6 億)

// ---- テキスト・データ ----
export const TEXT_FILE_BYTES = mb(256);             // テキストとして読む大きさ (超えたら先頭だけ)。【変更 0.2871】50 → 256 MB (200 MB のログが約 3 秒、メモリー +0.8 GB。
                                                     // 文字にした大きさが Chrome の文字列の上限 (約 5 億字) を超えないように)
// 【変更 0.12463】20 万 → 2 万字。ブラウザーが 1 つの段落を折り返す時間は、日本語の文では字数の 2 乗に近く伸びる (20 万字の 1 行で 0.4〜1.1 秒、
// 2 万字なら 0.01 秒)。塊が画面に入るたびに止まっていた
export const TEXT_CHUNK_CHARS = 20_000;            // 【追加 0.2871】文字の表示で、改行の無い長い行を区切る字数 (1 つの塊が長すぎると画面が固まる)
export const TEXT_SNIFF_BYTES = mb(4);               // 【追加 0.2501】文字コードを推し量るのに見る長さ (common/text-encoding。0.2500 までは TextView.detect の 4 MB の式)
export const MARKDOWN_BYTES = mb(5);                // Markdown を整形する大きさ (文字の数。これより大きいものは「整形」を押しても文字のまま)
// 【追加 0.4921】開いたときに自動で整形する Markdown の大きさ (文字の数・行の数)。これを超えると文字のまま出し、「整形」を押したときだけ整形する。
//   整形の時間は作る要素の数でほぼ決まり、0.4901 までは 5 MB まで自動で整形したので、20 万行の箇条書き (450 万字) で 10.6 秒、
//   10 万行の表 (160 万字) で 5.7 秒、1 行 190 字の段落 2 万 5 千 (490 万字) で 5.6 秒固まった (86 回目のコード全体レビュー、誤り・安定 2/2)
export const MARKDOWN_AUTO_CHARS = 1_000_000;
export const MARKDOWN_AUTO_LINES = 20_000;
export const HTML_PAGE_CHARS = mb(16);              // 【追加 0.3391】HTML をページの形にする大きさ (文字の数。formats/text/html-page。大きいものは文字のまま)
export const XML_META_BYTES = mb(16);               // 管理ファイルとして読む XML の大きさ
export const MGMT_XML_BYTES = mb(64);               // 【追加 0.967】名前が管理ファイルの形 (INDEX_C.XML・PHOTO/PHOTO.XML など) の XML を管理ファイルとして読む大きさ (写真 3 万枚の PHOTO.XML は約 22 MB)
export const XML_META_SKIM_CHARS = 262_144;          // 【追加 0.5491】これより長い管理ファイルでない XML は、後で使わないと文字だけで分かれば DOM にしない (delivery/folder-scan の xmlSkimUnused)
export const DATA_TREE_BYTES = mb(20);              // JSON・NDJSON・XML を木にする大きさ。【変更 0.2871】JSON・NDJSON は下の DATA_TREE_JSON_BYTES (XML は DOM が重く、
                                                     // 大きな LandXML を図の流し読みに回す境目でもあるので変えない)
export const DATA_TREE_JSON_BYTES = mb(64);         // 【追加 0.2871】JSON・NDJSON を木にする大きさ (0.2870 までは 20 MB。53 MB・360 万行の JSON を木にできた)
export const DATA_TREE_YAML_BYTES = mb(5);          // YAML を木にする大きさ
export const DATA_TREE_OPEN_ALL_ROWS = 20000;        // 「すべて開く」で作る行の数
// 【追加 0.4901】木の枝を開く深さの上限 (段の数)。1 段で要素が 2 つ入れ子になるので、Chrome は 800 段ほど (要素の入れ子 1,600) を描くと
//   タブごと落ちた (「すべて開く」で 850 段の JSON。85 回目のコード全体レビュー、誤り・安定 1/2)。ふつうの JSON・XML・YAML は数十段まで
export const DATA_TREE_OPEN_DEPTH = 256;
export const DATA_TREE_OPEN_FIRST_ROWS = 2000;       // 最初に上の段の枝を開くときに作る行の数
export const DATA_TREE_WALK_NODES = 300000;          // 検索で辿る節の数
export const DATA_TREE_HITS = 5000;                  // 検索で拾う件数
export const DATA_TREE_VALUE_CHARS = 20000;          // 1 つの値を出す文字数
export const RECORD_BIG = 200;                       // 管理ファイルの「大きな記録」と見る要素の数 (0.859)
export const RECORD_WORK = 50000;                    // 大きな記録から属性を作る手間 (記録の要素の数の合計) の、管理ファイル 1 つの上限 (0.859)
export const RECORD_TABLE_ROWS = 500;                // 管理項目一覧表の行の数

// ---- 画像・SVG・写真 ----
export const SVGZ_EXPANDED_BYTES = mb(200);         // SVGZ を展開した大きさ
export const METAFILE_FILE_BYTES = mb(200);         // 【追加 0.12401】単体で開く EMF・WMF の大きさ (.emz・.wmz は展開後)
export const METAFILE_PLAY_RECORDS = 5000000;       // 【追加 0.12401】単体の EMF・WMF の命令の数
export const METAFILE_PLAY_PARTS = 300000;          // 【追加 0.12401】単体の EMF・WMF から作る SVG の部品の数
export const METAFILE_PLAY_PIXELS = 100000000;      // 【追加 0.12401】単体の EMF・WMF の中の画像の画素数の合計
export const METAFILE_SVG_BYTES = mb(256);          // 【追加 0.12401】単体の EMF・WMF から作る SVG の大きさ
export const JTD_PLAY_SVG_BYTES = mb(48);            // 【追加 0.12471】一太郎・花子に貼った図の控えを、単体の EMF の読みで描いた SVG の大きさ
export const SVG_LAYERS_BYTES = mb(256);            // レイヤの表示で読む SVG の大きさ
export const SVG_SKIM_VALUE_CHARS = 64;              // 【追加 0.8331】レイヤの有無を下見するとき、この字数以上の値を空にして解析する
export const SVG_LINKED_IMAGE_BYTES = mb(64);       // SVG が指す画像 1 つの大きさ
export const SVG_LINKED_TOTAL_BYTES = mb(256);      // SVG が指す画像の合計
export const PHOTO_AUTH_BYTES = mb(200);            // 信憑性確認で読む写真の大きさ
export const PDF_FACTS_SCAN_BYTES = mb(32);         // 【追加 0.843】PDF/A の申告などを探すときに読む大きさ (超えたら先頭と末尾を半分ずつ)
export const PDF_PAGE_HEAD_BYTES = mb(2);            // 【追加 0.921】標準PDFを全体で開くとき、1 ページ目の大きさ (/MediaBox) を探す先頭の大きさ
export const PDF_PAGE_TAIL_BYTES = mb(1);            // 【追加 0.924】同じく、ページの木の根 (trailer の /Root・追記された /Pages) を探す末尾の大きさ
export const FORMAT_SNIFF_BYTES = 64 * 1024;          // 【追加 0.842】形式を判定するときに読む先頭の大きさ (ZIP の中の名前も見る)
export const FORMAT_HEAD_BYTES = 4 * 1024;            // 【追加 0.3831】形式の判定で先に読む大きさ。先頭の数バイトで決まる形式 (JPEG・PNG・PDF など) はここまでで済ませる
export const EXIF_HEAD_BYTES = 256 * 1024;            // 【追加 0.948】属性の EXIF の欄・ステータスバーの撮影日で読む先頭の大きさ (0.946 までは 15-file-info・18-status-bar に直書き)
export const EXIF_TIFF_WHOLE_BYTES = mb(32);         // 【追加 0.948】TIFF の先頭の IFD が先頭の外にあるとき、ファイル全部を読んで EXIF を探す大きさの上限
export const FILE_ORDER_EXIF_HEAD_BYTES = 128 * 1024;  // ファイルの順序 (日付順) で撮影時刻を探す JPEG の先頭の大きさ (APP1 は 64 KB まで。0.768)
export const PRINT_IMAGE_SIDE_PX = 16384;            // 印刷用に作る画像の 1 辺
export const PPTX_PRINT_SLIDES = 500;                 // 【追加 0.3342】PowerPoint の「全スライド」を印刷するスライドの数の上限 (1 枚を A4 200dpi の PNG にして持つ。残りは印刷しない)
export const PRINT_IMAGE_PIXELS = 24e6;              // 印刷用に作る画像の画素数
export const JPX_PIXELS = 120e6;                     // JPEG 2000 を復号する画素数 (これより大きいものは断る。0.606)
export const JPX_FILE_BYTES = mb(256);               // 【追加 0.952】JPEG 2000 を読むファイルの大きさ (画素数は先頭 JPX_HEAD_BYTES で先に確かめる)
export const JPX_HEAD_BYTES = mb(1);                 // 【追加 0.952】画像の大きさの欄 (SIZ) を探す先頭の大きさ
export const JPX_VIEW_PIXELS = 60e6;                 // JPEG 2000 を表示するときの画素数 (これより大きければ縮めて描く)
// ---- JPEG XL・JPEG XR (0.736。src/app/formats/image/jxl-jxr.ts) ----
export const JXL_JXR_FILE_BYTES = mb(256);          // 開くファイルの大きさ。【変更 0.2871】100 → 256 MB (0.2870 までは TIFF_FILE_BYTES と同じ。画素数の上限 JXL_PIXELS・JXR_PIXELS は
                                                     // 先頭を読んで先に確かめるので、上限の内の画素で大きなファイル (可逆・16 ビットなど) も開けるように)
export const JXL_JXR_HEAD_BYTES = 64 * 1024;         // 幅と高さを読むために先頭から読む長さ (JPEG XR の IFD)
export const JXL_PIXELS = 60e6;                      // JPEG XL を復号する画素数 (部品が中で 1 画素あたり 30 バイトほど使うので、TIFF より小さい)
export const TIFF_DECODE_WAIT_MS = 20000;              // 【追加 0.8521】TIFF の Worker の復号を待つ時間 (0.8501 までは formats/image/tiff-queue の 20000 の書き込み)
export const TIFF_JXL_MS_PER_PIXEL = 0.001;           // 【追加 0.8521】JPEG XL 圧縮の TIFF の復号を待つ時間 (1 画素あたりのミリ秒 = 100 万画素あたり 1 秒。部品は 1 スレッドで 100 万画素に 0.3〜0.4 秒。TIFF_DECODE_WAIT_MS より短くはしない)
export const JXL_WORK_BYTES = mb(3000);              // 【追加 0.1018】JPEG XL の部品 (jxl-rs) が作業用の面に使ってよい大きさ (部品はこの 1/4 を画素の数の上限にする)。WASM の 4 GB より下に抑え、超えたら断る
export const JXR_PIXELS = 120e6;                     // JPEG XR を復号する画素数 (TIFF_PIXELS と同じ)
export const JXR_DECODE_BYTES = mb(500);            // JPEG XR の復号した画素の大きさ (TIFF_DECODE_BYTES と同じ。単精度の RGBA は 1 画素 16 バイト)
export const JXL_JXR_THUMB_PIXELS = 30e6;            // 縮小画像を作る画素数 (これより大きいものは縮小画像を省く)
// ---- ブラウザに任せる画像 (0.802。src/app/formats/image/native-img.ts) ----
export const NATIVE_IMG_PIXELS = 120e6;              // ブラウザに任せる画素数 (これより大きいものは自前の道。TIFF_PIXELS と同じ)
export const NATIVE_SNIFF_BYTES = 4 * 1024;           // 【追加 0.886】形式を中身で見分けるときに読む先頭の長さ (ISOBMFF の ftyp の互換の銘柄まで)
export const NATIVE_IMG_PROBE_MS = 5000;             // 見本を読ませる判定の待ち時間 (これを過ぎたら「表示できない」)
export const PHOTO_AHEAD_BYTES = mb(64);             // 【追加 0.2101】← → で送るとき先に展開しておく隣の写真のファイルの大きさの上限 (shell/photo-ahead。展開した絵は 1 枚だけ持つ)
export const PHOTO_AHEAD_WAIT_MS = 150;              // 【追加 0.2101】写真を出し終えてから、隣を先に展開し始めるまでの待ち (押しっぱなしで送っている間は始めない)

// ---- LandXML ----
export const LANDXML_TIN_EDGE_POINTS = 300000;       // 面の三角形の辺を描く点の数
export const LANDXML_TIN_EDGES = 120000;             // 面の三角形の辺を描く本数
export const LANDXML_LARGE_REST_CHARS = mb(128);     // 大きな LandXML の、面 (Pnts・Faces) 以外の部分の文字数 (これを DOM にする。0.857)
export const LANDXML_LARGE_PENDING_CHARS = mb(16);  // 大きな LandXML の面の中で、区切りが来ないままためる文字数 (0.857)
export const LANDXML_COORD_ABS = 1e8;                // 【追加 0.8501】LandXML の座標・高さとして読む値の大きさの上限 (m・ft。地球の大きさを十分に超える。これより大きい値の点は読めない点とする)
export const LANDXML_GRID_LINES = 300;               // 目盛りの線の数
export const LANDXML_MAP_POINTS = 20000;             // 地図に載せる座標点の数
export const LANDXML_THUMB_BYTES = mb(8);           // 一覧の縮小画像に図を描くファイルの大きさ (0.681。これより大きいものは文字の縮小画像)
export const RTF_THUMB_BYTES = mb(2);                // 【追加 0.4341】RTF の縮小画像はこれより後ろを読まない (1 ページ目には足りる。頭に図 (\pict) があるときは全部読む)
export const LANDXML_THUMB_FACES = 60000;            // 縮小画像に描く面の三角形の数 (0.681。超えた面は点だけ)
export const LANDXML_THUMB_POINTS = 60000;           // 縮小画像に描く面の点・座標点の数 (0.681。超えた分は間引く)

// ---- 点群 ----
export const POINT_CLOUD_POINTS = 5_000_000;         // 間引いて持つ点の数
export const POINT_REC_BATCH_BYTES = mb(4);            // 【追加 0.9781】点群の 2 進の記録を部品 (rust/kernels の points/thin.rs) に 1 度に渡す大きさ (LAZ・COPC・LAS の縮小画像。部品のメモリーを小さく保つ)
// 【追加 0.958】グリッドデータ (数値標高モデル。formats/geo/grid-read・formats/geo/grid-view)
export const GRID_CELLS = 25_000_000;                // 格子の升の数 (列 × 行。Float32 で 100 MB)
export const GRID_FILE_BYTES = mb(600);              // 丸ごと文字にして読むグリッドのファイルの大きさ (JPGIS の XML・ESRI ASCII)
export const GRID_TEXT_POINTS = 25_000_000;          // X・Y・Z の文字のグリッドで読む点の数
export const GRID_3D_CELLS = 2_000_000;              // 3D に描く升の数 (超えたら間引く)
export const GRID_VIEW_PX = 4096;                    // 段彩の図の画像の長い辺 (画素。超えたら間引く)
export const BORING_DEPTH_M = 5000;                  // 【追加 0.769】柱状図に描く深さ (m)。これより深い値は壊れているとみて描かない
export const LAZ_FILE_BYTES = 1_500_000_000;         // 展開して読む LAZ の大きさ (【変更 0.10011】塊の表の無い LAZ だけ。塊の表があれば塊ごとに読むので上限なし)
export const LAZ_TABLE_BYTES = mb(64);               // 【追加 0.10011】LAZ の塊の表 (chunk table) を読む大きさ
export const LAS_BLOCK_BYTES = 1_000_000_000;        // COPC・LAZ の点のレコードを置く大きさ (点数 × レコード長)
export const LAS_HEAD_BYTES = mb(16);                 // 【追加 0.689】LAS・LAZ の見出しと VLR を読む大きさ (点のデータの先頭まで)
export const LAS_COLOR_PROBE_POINTS = 20000;         // 色の枠を見分けるために先に見る点の数
export const COPC_NODES = 1000000;                   // 【追加 0.825】COPC の点の入った節の数
export const COPC_HIERARCHY_PAGES = 100000;          // COPC の階層のページの数
export const PCD_UNPACKED_BYTES = 1_000_000_000;     // 圧縮した PCD を展開した大きさ
export const PCD_COMPRESSED_BYTES = 1_000_000_000;   // 圧縮した PCD の本体の大きさ
export const PCD_LZF_RATIO = 88;                     // LZF で理屈の上ありえる展開の倍率
export const E57_XML_BYTES = mb(64);                // E57 の XML の大きさ
export const E57_IMAGE_BYTES = mb(256);             // 【追加 0.1426】E57 の写真 1 枚の大きさ
export const IFC_TYPE_COUNTS = 10000;                // 【追加 0.825】IFC の種類ごとの件数で数える種類の数 (残りは「(ほかの種類)」)
export const IFC_ENTITIES = 5_000_000;                // IFC で持つ行の数 (形状の行は数えるだけなので含まない)。0.543 から
export const IFC_YIELD_BYTES = mb(4);                // IFC を流し読みするとき、画面に手を離す間隔。【変更 0.3981】16 → 4 MB (16 MB では 1 回の解析が 0.2〜0.5 秒続き、画面が止まった)
export const IFC_TREE_PAGE = 500;                    // IFC の木に一度に出す子の数
export const IFC_SEARCH_HITS = 10000;                // IFC の検索で覚えておく当たりの数
export const IFC_DETAIL_SECTIONS = 2000;             // 【追加 0.875】IFC の物 1 つの属性の欄に出す節 (プロパティセット・数量の集まり) の数
export const IFC_DETAIL_ROWS = 50000;                // 【追加 0.875】同じく行の合計 (超えた節で止める。1 つの節は 5000 行まで)
export const IFC_GEOM_FILE_BYTES = mb(1024);        // IFC の形状を読むファイルの大きさ (全体をメモリと WASM に置く)。0.590 から
export const IFC_GEOM_AUTO_BYTES = mb(200);         // これより大きい IFC は、ボタンを押してから形状を読む (WASM のメモリーを多く使う。【変更 0.3981】0.3961 までの理由「WASM の中の解析は途中で手を離せない」は Worker にしたので当たらない)
export const IFC_RESERVE_FILE_BYTES = mb(200);      // 【追加 0.1128】web-ifc で形が取れなかった物を IfcOpenShell で取り直すファイルの大きさ (もう一度全体を解析する)
export const IFC_GEOM_TRIS = 30_000_000;             // IFC の形状で持つ三角形の数
export const IFC_GEOM_BATCH_VERTS = 1_000_000;       // 1 つの頂点バッファの頂点の数
export const MESH_CUT_TRIS = 12_000_000;            // 【追加 0.10812】断面のふた・切り口の線・押した所の光線のために計算の部品に写して持つ三角形の数 (超えた分は切り口を作らない)
export const MESH_EDGE_SEGS = 3_000_000;             // 【追加 0.10813】3D の物の縁の線の線分の数 (GPU に 1 本 40 バイト)
export const IFC_GLASS_SORT_PIECES = 4096;            // 【追加 0.787】半透明の面を奥から描くために物ごとに分ける数 (超えたらバッチごとに並べる。1 回の描画の呼び出しの数)
export const IFC_GEOM_SLICE_MS = 30;                 // IFC の形状を取り出すとき、画面に手を離すまでの時間
// 【追加 0.756】STEP・IGES・BREP (occt-import-js。Worker の中の WASM が全体を一度に読む。途中で止めるには Worker ごと捨てる)
export const STEP_FILE_BYTES = mb(256);             // 形状を読むファイルの大きさ (全体を WASM のメモリに置き、解析の途中の形はその何倍にもなる)
export const STEP_AUTO_BYTES = mb(64);              // これより大きいファイルは、ボタンを押してから読む
export const STEP_TRIS = 30_000_000;                 // 持つ三角形の数 (IFC と同じ)
export const STEP_HEAD_BYTES = 256 * 1024;           // 見出し (HEADER) を探す先頭の範囲
export const STEP_HEAD_MAX_BYTES = mb(4);           // 【追加 0.769】見出しが長いとき、ENDSEC; を探して読み直す上限
export const LAS_EVLR_SCAN = 64;                     // 【追加 0.769】LAS 1.4 の座標系を探す EVLR の数
export const JSON_PRETTY_GROWTH = 4;                 // 【追加 0.769】1 行の JSON を字下げするとき、元の大きさの何倍 (+JSON_PRETTY_EXTRA_BYTES) まで増やすか
export const JSON_PRETTY_EXTRA_BYTES = mb(1);       // 【追加 0.769】同じく、倍率に足す余裕
export const DATA_COPY_VALUES = 1_000_000;            // 【追加 0.1931】データツリーの「値をコピー」で文字にする値 (要素・項目・葉) の数の上限。YAML の別名で同じ値を何度も指す値は、
                                                     // 写すと指した回数だけ広がる (別名 7 段で 6 秒・12 段で止まる)
export const DATA_COPY_CHARS = mb(64);               // 【追加 0.1931】同じく、写す文字の長さの上限 (字下げを除く文字列の合計)
export const LAS_EVLR_CS_BYTES = 64 * 1024;          // 【追加 0.769】EVLR の座標系 (WKT・GeoKey) として読む 1 つの大きさ
export const STEP_TREE_NODES = 200_000;              // 部品の木に出す行の数
// 【追加 0.1169】図面の描き方 (formats/cad/cad-grid・cad-renderer)。考え方は ezpzfile-cad の src/cad/draw2d.ts
export const CAD_GRID_MIN_ENTS = 2000;               // 図形がこれより少なければ格子の索引を作らない (全部と比べても速い)
export const CAD_GRID_PER_CELL = 8;                  // 升 1 つに入る図形の平均
export const CAD_GRID_MAX_SIDE = 512;                // 升の並びの長い方の数
export const CAD_GRID_BIG_CELLS = 64;                // これより多くの升にまたがる図形は、升に入れず毎回比べる
export const CAD_GRID_GAP_SCAN = 64;                 // 飛ばした図形に描くはずのものがあったか (破線の続きを切るか) を調べる数。超えたら切る
export const CAD_SLICE_CHECK = 255;                  // 区切って描くとき、時刻を見る間隔 (図形の数 - 1。2 のべき - 1)
export const CAD_SLICE_MS = 12;                      // 区切って描くとき、1 コマに描く時間
export const CAD_PROGRESSIVE_MS = 60;                // 描くのにこれより長くかかった図面は、動かす間は前の絵をずらして見せ、裏で区切って描く
export const CAD_FIRST_SLICE_ENTS = 30000;           // 【追加 0.2081】描く図形がこれより多い図面は、開いて最初の絵から区切って描く (画面を止めない)。
                                                     // 【変更 0.4321】10 万 → 3 万 (約 0.1 秒かかる重さ)。折れ線の頂点も CAD_VERTEX_WEIGHT 個で 1 つと数える
export const CAD_VERTEX_WEIGHT = 16;                // 【追加 0.4321】折れ線の頂点いくつで図形 1 つ分の重さとみるか
export const CAD_FIRST_SLICE_MS = 40;                // 【追加 0.2081】そのとき 1 コマに描く時間 (動かす間の CAD_SLICE_MS より長め。描き終えるまでの時間をほとんど延ばさない)
// 【追加 0.1170】図枠を見つける (formats/cad/cad-frames。ezpzfile-cad の src/cad/frames.ts)
export const CAD_FRAME_PAIRS = 4_000_000;            // 横線の組を調べる数 (横線の数の 2 乗)。超えたら別々の 4 本の四角は探さない
export const CAD_FRAMES_MAX = 300;                   // 図枠の数
export const CAD_FRAME_ENTS = 2_000_000;             // 図枠を探す図形の数。超えたら探さない (操作盤の「図枠」を出さない)
// 【追加 0.1168】3D メッシュ (glTF・OBJ・STL・FBX・3DS。src/mesh)。ファイルの大きさは STEP と同じ STEP_FILE_BYTES・STEP_AUTO_BYTES
export const MESH_TRIS = 20_000_000;                 // 持つ三角形の数 (これより多い分は読まない)
export const MESH_DEDUP_TRIS = 4_000_000;            // 頂点を重ねてまとめるのは、この数までの三角形のとき (多いと遅い)
export const MESH_KERNEL_TRIS = 262_144;             // 【追加 0.9791】添字の無い平らなメッシュ・2 進の STL を部品 (rust/kernels の mesh/build.rs) に 1 度に渡す三角形の数 (部品のメモリーを小さく保つ)
export const MESH_KERNEL_FLOATS = 4_194_304;         // 【追加 0.9791】finish で位置に倍率を掛け範囲を求めるのに 1 度に渡す数の数 (輪郭線を作らないとき)
export const MESH_FBX_NODES = 100_000_000;           // FBX の節の木をたどる数の上限 (壊れたファイルで止まらないように)
export const MESH_FBX_DEPTH = 256;                   // 【追加 0.1281】FBX の節の入れ子の深さ (ふつうは 10 段に満たない)
export const MESH_FBX_ARRAY_BYTES = mb(1024);        // 【追加 0.1281】FBX の配列 1 つを展開した大きさ (頂点 2,000 万 × 3 × 8 バイトで約 460 MB)
// 【変更 0.10980】上の FBX の 3 つは rust/kernels/src/fbx_read.rs (NODES_MAX・DEPTH_MAX・ARRAY_BYTES) が使う。変えるときは両方を (ここは凍結した前の TS の試験が使う)
export const MESH_MESHOPT_BYTES = mb(1024);         // 【追加 0.1422】glTF の meshopt の bufferView 1 つを戻した大きさ (count × byteStride)。【変更 0.10981】rust/kernels の gltf_read.rs にも同じ値 (MESH_TRIS も)
export const MESH_SIDE_BYTES = mb(64);              // 同じフォルダの関係ファイル (OBJ の .mtl・glTF の .bin) を読む大きさ (1 つあたり)
export const MESH_SIDE_HEAD_BYTES = mb(1);          // OBJ の mtllib を探す先頭の範囲
export const MESH_TEXTURE_BYTES = mb(64);           // 【追加 0.2062】3D メッシュに貼る画像 1 つのファイルの大きさ
export const MESH_TEXTURES = 64;                     // 【追加 0.2062】3D メッシュに貼る画像の数 (多い分は貼らない)
export const MESH_TEXTURE_SIDE = 4096;               // 【追加 0.2062】貼る画像の一辺の画素 (大きい画像は縮めて渡す。GPU の上限が小さければそちら)
export const MESH_TEXTURE_PIXELS = 64_000_000;       // 【追加 0.2062】貼る画像の画素の合計 (超える分は縮める。段々の縮小を含めて GPU に約 340 MB)
export const PDF_3D_SCAN_BYTES = mb(4);             // 【追加 0.575】3D PDF の印を探す範囲 (頭と末尾のそれぞれ)
export const SXF_RASTER_HOLD_PX = 4096;              // 【追加 0.576】図面の中のラスタ 1 枚を持つ長辺の上限 (画素)
export const SXF_RASTER_FILE_BYTES = mb(200);       // 【追加 0.576】図面の中のラスタ 1 枚のファイルの大きさ
export const SXF_RASTER_TOTAL_BYTES = mb(256);      // 【追加 0.576】1 つの図面で持つラスタの合計 (縮めた後の画素)
export const POINT_MAP_POINTS = 300000;   // 点群を地図に載せるときに描く点の数の上限 (formats/points/point-map)
export const POINT_MAP_GRID_CELL = 1000;   // 【追加 0.814】点群を地図に載せるとき、正確に変換する格子の 1 マスの大きさ (m)
export const POINT_MAP_GRID_MAX = 257;     // 【追加 0.814】その格子の 1 辺の点の数の上限
export const POINT_TIN_INDEX_CELLS = 4_000_000;   // 【追加 0.1074】点群と比べる面 (TIN) を分ける平面の升の数の上限 (升ごとの三角形の表の大きさ)
export const POINT_HEIGHT_GRID_CELLS = 16_000_000;   // 【追加 0.1075】点群どうしの差・土量の升の数の上限 (超えるときは升を大きくする)
export const POINT_RASTER_CELLS = 4_000_000;   // 【追加 0.1077】点群から作る格子 (段彩・ASC) の升の数の上限 (超えるときは升を大きくする)
export const GEOJSON_SNIFF_BYTES = mb(4);           // 【追加 0.691】.json が GeoJSON かを見るときに読む先頭の大きさ
export const OVERLAY_CANVAS_PX = 4096;               // 【追加 0.1116】KML の地図の画像 (GroundOverlay) を回して描き直すときの長い辺の上限 (画素)
export const MSG_FILE_BYTES = mb(128);             // 【追加 0.12101】Outlook のメール (.msg) を読み替える大きさの上限
export const KMZ_IMAGE_BYTES = mb(64);              // 【追加 0.1116】KMZ の中の地図の画像 1 枚の上限
export const JPEG_SNIFF_BYTES = mb(1);              // 【追加 0.1122】JPEG の作り (SOF) を見るために読む先頭 (EXIF・ICC の後ろに SOF が来る)
export const JPEG_FALLBACK_PIXELS = 10000 * 10000;  // 【追加 0.1122】予備の部品で描く JPEG の画素の上限 (RGBA で 400 MB)
export const AVI_FRAMES = 2000000;                   // 【追加 0.1121】AVI の 1 本のストリームのチャンクの数の上限 (30 コマで約 18 時間)
export const AVI_HEADER_BYTES = mb(4);              // 【追加 0.1121】AVI の見出し (hdrl) の大きさの上限
export const TS_REMUX_BYTES = 4 * 2 ** 30;          // 【追加 0.1117】MP4 に詰め替える .mts・.m2ts の上限 (4 GB。AVCHD は 2 GB 前後で分かれる)
export const WAV_ADPCM_BYTES = mb(512);           // 【追加 0.3111】16 ビットの PCM に直して再生する ADPCM の WAV の上限 (直すと約 4 倍の 2 GB。直した音は読んだ分ごとに Blob にまとめる)
export const MPEG1_PROBE_BYTES = MB / 4;             // 【追加 0.1713】.mpg の頭を読んで MPEG-1 か MPEG-2 かを見分ける大きさ (系列の見出しはふつう先頭の数 KB)

// ---- 一覧の描き直しの間隔 ----
export const AUTH_LIST_REFRESH_MS = 500;             // 【追加 0.904】信憑性確認の一覧: 調べている間、結果の出た行と件数を書き換える間隔 (前の分が画面に出てから)
export const TOOLBAR_STATUS_FIT_MS = 400;           // 【追加 0.12246】下の状態表示が変わってから、ツールバーの「…」の中身を合わせ直すまでの間 (ミリ秒。続く変化はまとめる)
export const READLOG_REFRESH_MS = 300;               // 【追加 0.904】読み取り結果: 記録が続けて変わる間、ボタンの件数を直す間隔
export const READLOG_OPEN_REFRESH_MS = 1000;         // 【追加 0.904】同じく、一覧を開いている間 (全部の行を作り直すので長めにする)
export const THUMB_RENDER_MARGIN_PX = 600;            // 【追加 0.904】一覧の縮小画像: 予約を作るのは、タイルが表示範囲 ± これの中にあるときだけ (画素)
export const CAD_THUMB_PARALLEL = 3;                  // 【追加 0.2081】一覧の図面の縮小画像: 図形の読み取り (Worker) を同時に走らせる数の上限 (PC の論理コアの数 - 1 とどちらか小さい方)
export const SCAN_OPEN_PARALLEL = 8;                  // 【追加 0.2161】成果品フォルダの読み込み: ファイルを開く (getFile) のを同時に待つ数 (順は保つ。PC の OneDrive で 1,247 件 0.3 → 0.07 秒)
export const XML_READ_AHEAD = 4;                      // 【追加 0.5021】成果品の読み込み: 管理ファイルを解析している間に先に読んでおく XML の数 (小さな XML 2,000 個で 2.1 → 秒)
export const XML_READ_AHEAD_BYTES = mb(1);           // 【追加 0.5021】先に読むのはこの大きさまでの XML (大きなものは順番が来てから読む)
export const FULLTEXT_READ_AHEAD = 8;                 // 【追加 0.5041】本文で探す: 調べている間に先に読んでおく文字のファイルの数 (2 万件の成果品の 5,000 件で 6.7 → 1.8 秒)
export const FULLTEXT_PARSE_AHEAD = 4;                 // 【追加 0.12134】同じく、本文の取り出しを先に始めておく Office の文書の数 (FULLTEXT_READ_AHEAD_BYTES まで)
export const FULLTEXT_READ_AHEAD_BYTES = mb(1);      // 【追加 0.5041】同じく、先に読むのはこの大きさまでの文字のファイル
export const CAD_THUMB_AHEAD_BYTES = mb(24);         // 【追加 0.2081】同じく、同時に読み取る図面のファイルの大きさの合計の上限 (先に読むのは、これに収まる分だけ。大きな図面は 1 枚ずつ)
export const THUMB_RELEASE_MARGIN_PX = 1200;          // 【追加 0.904】一覧の縮小画像: 表示範囲からこれより離れたタイルの画像を放す (画素)
// 【追加 0.2241】縮小画像の無かった形式の縮小画像 (shell/thumb-extra)。一覧を遅くしないよう、読む大きさ・数を絞る
export const GEOM_THUMB_MESH_BYTES = mb(64);         // 3D メッシュ (glTF・OBJ・STL・FBX・3DS) の縮小画像を作るファイルの大きさ (Worker で読んで描く)
export const GEOM_THUMB_STEP_BYTES = mb(16);         // STEP・IGES・BREP の縮小画像を作るファイルの大きさ (OCCT の読み取りは重いので小さめ)
export const GEOM_THUMB_MS = 20000;                  // 3D の形・点群・音声の縮小画像の時間の上限 (超えたら Worker を止めて絵の印)
export const POINT_THUMB_POINTS = 60000;             // 点群の縮小画像に描く点の数
export const POINT_THUMB_LAS_BLOCKS = 64;            // LAS の縮小画像: ファイルの中から点を拾う所の数 (全体を読まずに、散らばった所を少しずつ読む)
export const POINT_THUMB_BYTES = mb(48);             // LAS 以外の点群 (全体を読む) の縮小画像を作るファイルの大きさ
export const POINT_THUMB_LAZ_BYTES = mb(12);         // LAZ (展開が重い) の縮小画像を作るファイルの大きさ
export const AUDIO_THUMB_BYTES = mb(24);             // 音声 (WAV 以外。全体を展開する) の波形を描くファイルの大きさ
export const AUDIO_THUMB_WAV_BLOCKS = 512;           // WAV の波形: ファイルの中から読む所の数 (全体は読まない)
export const AUDIO_THUMB_WAV_WHOLE_BYTES = mb(16);   // 【追加 0.4561】WAV の波形: 音のデータがこれ以下なら 512 か所を別々に読まず、1 回で読んで拾う
export const AUDIO_THUMB_RATE = 8000;               // 【追加 0.2261】音声 (WAV 以外) の波形を描くとき展開するサンプリング周波数 (Hz。展開した音は全部をこの速さでメモリーに置く)
export const ARCHIVE_THUMB_BYTES = mb(16);           // 目次に全体を読む書庫 (tar.gz・RAR) の縮小画像を作るファイルの大きさ (ZIP・tar・LZH は大きさを問わない。7z は目次の場所が読めないときだけ。【変更 0.5621】)
export const ARCHIVE_HEAD_BYTES = mb(16);            // 【追加 0.5621】縮小画像で 7z の目次 (詰めたものと詰めていないもの) だけを読むときの大きさの上限
export const GEO_THUMB_BYTES = mb(8);                // GeoJSON・TopoJSON・KML・KMZ・GML の図形の縮小画像を描くファイルの大きさ
export const GRID_THUMB_BYTES = mb(8);               // グリッドデータ (ESRI ASCII・JPGIS の格子) の段彩の縮小画像を描くファイルの大きさ
export const GML_SNIFF_BYTES = 256 * 1024;           // 【追加 0.2261】縮小画像で .xml・.gml が GML かを先に見る頭の大きさ (文字の先頭 65536 字を必ず含む: UTF-8 は 1 字 4 バイトまで)

// ---- PDF ----
export const COMPARE_OFFICE_BYTES = mb(32);         // 【追加 0.1046】納品の比べ合わせで、PDF・Word・Excel・CSV の中身の違いを見るときに読む大きさ (書庫の 1 つの中身も)
export const COMPARE_CHUNK_BYTES = mb(4);           // 【追加 0.993】納品の比べ合わせで、大きさの同じファイルの中身を比べるときの 1 回に読む大きさ
export const COMPARE_AHEAD = 4;                     // 【追加 0.5831】納品の比べ合わせで、中身を比べる組を先に読み始めておく数 (1 組は最大で COMPARE_CHUNK_BYTES の 2 つ分を持つ)
export const HASH_MAX_BYTES = mb(512);              // 【追加 0.841】SHA-256 を計算するファイルの大きさ (丸ごと読むので)。【変更 0.898】これを超えるものは WASM の流し読み
export const HASH_PROGRESS_BYTES = mb(32);          // 【追加 0.841】これより大きいファイルは SHA-256 の読み込みの割合を出す
export const PDFIUM_IDLE_BYTES = mb(128);           // 使っていないときに Worker を止める WASM のメモリの大きさ
export const PDF_ATTACH_BYTES = mb(256);            // 【追加 0.3341】PDF の添付ファイルを取り出す大きさの上限 (PDF そのものと同じ WASM のメモリーに読むため)

/* 掛け算の結果が limit を超えるなら (数でないときも) RangeError を投げ、超えなければ結果を返す。確保の前に大きさを確かめる */
export function checkedMul(a: number, b: number, limit: number): number {
  const n = a * b;
  if (!(n <= limit)) throw new RangeError('大きすぎます (' + a + ' × ' + b + '、上限 ' + limit + ')');
  return n;
}
/* n バイトの配列を確保する。n が 0 以上の整数で limit 以下でなければ、確保せずに RangeError を投げる */
export function checkedAlloc(n: number, limit: number): Uint8Array {
  if (!Number.isInteger(n) || n < 0 || n > limit) throw new RangeError('確保する大きさが範囲の外です (' + n + '、上限 ' + limit + ')');
  return new Uint8Array(n);
}
// 【追加 0.2662】DocuWorks (.xdw・.xbd)。文書は丸ごと読む (公開の見本で大きいもの 24 MB)。ページは 250 dpi で描き、画素の数は上限まで縮める
export const XDW_FILE_BYTES = mb(512);               // 開く文書の大きさ
export const XDW_THUMB_FILE_BYTES = mb(80);          // 縮小画像を作る文書の大きさ
export const XDW_PAGE_DPI = 250;                     // ページを描く細かさ (1 インチの画素)
export const XDW_PAGE_PIXELS = 16_000_000;           // 1 ページの絵の画素の上限
export const XDW_MEASURE_CACHE = 20_000;             // 字の幅を覚えておく数 (超えたら忘れる)
// 【追加 0.12341】DjVu (.djvu・.djv)。文書は丸ごと部品の記憶に置く。ページは元の画素で描き、上限を超えたら縮める (A4・600 dpi は 3,500 万画素)
export const DJVU_FILE_BYTES = mb(512);              // 開く文書の大きさ
export const DJVU_THUMB_FILE_BYTES = mb(80);         // 縮小画像を作る文書の大きさ
export const DJVU_PAGE_PIXELS = 16_000_000;          // 1 ページの絵の画素の上限
// 【追加 0.11081】3D Gaussian Splatting (formats/points/gs-view)
export const GS_MAX_SPLATS = 4_000_000;             // 残すガウスの数 (これより多ければ間引く。WebGL2 の表 4096 × 16384 と GPU のメモリー 64 バイト / 個から)
export const GS_LOD_META_BYTES = mb(64);            // 【追加 0.11371】lod-meta.json の大きさの上限 (木の表は数 MB)
export const GS_LOD_BUDGET = 2_000_000;             // 【追加 0.11371】段階つき SOG で、このガウス数以下の一番細かい段階を開く (全部が超えるなら一番粗い段階)
export const GS_CHUNK_BYTES = mb(8);                // 1 回に部品へ渡す読みの塊
export const GS_HEAD_BYTES = 64 * 1024;             // PLY の見出しを読む頭の大きさ
export const GS_SPZ_BYTES = mb(600);                // SPZ を gzip から展開した後の大きさの上限 (展開した全体を部品の記憶に置くため。点 2000 万個ほど)
export const GS_GLB_BYTES = mb(600);                // .glb の BIN の塊の大きさの上限 (全体を部品の記憶に置くため)
export const GS_KSPLAT_BYTES = mb(600);             // .ksplat の大きさの上限 (全体を部品の記憶に置くため)
export const GS_LCC_BATCH = 500_000;             // LCC (data.bin) を 1 回に部品へ渡すガウスの数の目安
export const GS_LCC2_NODES = 1_000_000;          // .lcc2 の木をたどる節の数の上限 (壊れたデータで止まらないように)
export const GS_CANVAS_SPLATS = 40000;              // canvas の描き手が 1 コマに描く楕円の数 (これより多ければ間引く)
export const GS_WORKGROUPS = 65_535;               // 【追加 0.12021】WebGPU の計算の段を 1 回に走らせる組の数の上限 (仕様の最小の保証。1 組 256 個)
// 【追加 0.12371】TeX・LaTeX・DVI (formats/tex)
export const DVI_FILE_BYTES = mb(128);              // PDF に組み直す DVI の大きさ
export const DVI_THUMB_FILE_BYTES = mb(16);         // 縮小画像を作る DVI の大きさ
export const DVI_IMAGES = 400;                      // DVI に貼る画像の数
export const DVI_IMAGE_BYTES = mb(40);              // DVI に貼る画像 1 枚の大きさ
export const DVI_IMAGES_BYTES = mb(300);            // DVI に貼る画像の合計 (PDF の中に入るため)
export const DVI_IMAGE_PIXELS = 40_000_000;         // JPEG に直す画像の画素の数
export const TEX_INPUT_FILES = 200;                 // LaTeX の文書が読み込むファイルの数
export const TEX_INPUT_BYTES = mb(16);              // LaTeX の文書が読み込むファイルの大きさの合計
