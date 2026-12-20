# 組み立て Build

Qolédé のソースから配布の HTML (`Qolede0NNN.html`) を組み立てる手順と、ソースの見取り図・試験の走らせ方。使い方・使用許諾は [README.md](README.md)。

## 用意 (最初に 1 回)

Node.js (LTS、22.13 以降。0.3757 から起動画面のスクリプトの型を Node の stripTypeScriptTypes で消す) が入っていること。このフォルダで:

```
npm install
```

PowerShell で `node` が見つからないときは、新しい PowerShell を開き直す。

## 版を出す手順

```
npm run bump                 # 版を 1 つ上げる (両フォルダの最大の版 + 1)。割り当ての版があれば npm run bump -- 0290
                             #   src/scripts/landing.ts の APP_VERSION・APP_UPDATED が変わり、
                             #   docs/changes/0NNN.md に変更点の欄ができる
(src/ を直す。変更点の欄に、何をなぜ変えたかを書く)
npm run verify -- --base tests/regress/out/<前の版>   # 確かめをまとめて走らせる (0.447 から。下の「まとめて確かめる」)
npm run release              # Vite で組み立てて、リポジトリの 1 つ上のフォルダーに Qolede0NNN.html を出す (既にある版は上書きしない。0.944 までの名前は Qolédé0NNN.html)
npm run regress -- ../Qolede0NNN.html tests/regress/out/0NNN     # 回帰試験 (画面を撮る)
npm run compare -- tests/regress/out/<前の版> tests/regress/out/0NNN   # 前の版と画素で比べる
git add -A
git commit -m "Qolédé 0.NNN: 何を変えたか"
```

- JS の注釈や文字に `<script` と書かない (`script#…` などにする)。スクリプトの中に `<!--` があると、その後の `<script` のせいで HTML の読み方が変わり、スクリプトが閉じなくなる。`release` がこれを見つけて止める。
- `release` は、変更点の欄が書かれていないとき・`docs/changes/0NNN.md` が無いか版が APP_VERSION と合わないとき・同じ版の HTML が既にあるときは止まる。
- `release` は `../Qolede0NNN.html.sha256` (sha256sum の書式) と `docs/releases.txt` (版・ハッシュ・バイト数・日付) も出す (0.565 から)。`docs/releases.txt` も一緒にコミットする。
- `npm run change-ids`: 手元のレビューの報告 (リポジトリには入れていない。1 つ上のフォルダーの `reports` に `コードレビュー_Qolédé0NNN_…` の名前で置いたとき) の ID と `docs/changes` を照合し、取りかかったレビューで変更点に出ていない ID を出す (0.847 から。`release` も最後に警告として走らせる。`-- --strict` で 1 で終わる。`-- --list` で全部)。
- `npm run unnamed-limits -- ../Qolede0NNN.html`: 組み立てた HTML に名前の無い上限の式 (`512 * MB;`・`mb(64);`) が残っていないかを見る (0.849 から。`release` も HTML を書く前に確かめ、あれば止める)。
- `npm run repro`: 2 回組み立ててバイト単位で同じか、版の HTML とも同じかを確かめる。作業ツリーがきれいなときだけ走る (`-- --dirty` で途中でも)。
- 回帰試験の基準が無いときは、前の版で先に `npm run regress -- ../Qolede<前の版>.html tests/regress/out/<前の版>` を走らせる (0.944 までの版は `Qolédé<前の版>.html`。配る HTML は GitHub の Releases から入手できる)。
- 比べて違いが出たら `tests/regress/out/0NNN/diff-<名前>.png` に赤く出る。直した所だけが違うことを確かめる。起動画面は版番号の欄の幅の分だけ必ず違う。
- 改行は LF (`.gitattributes` で決めてある)。

## どこを直すか

| 直したいもの | ファイル |
|---|---|
| 版番号・更新日 | `src/scripts/landing.ts` の `APP_VERSION`・`APP_UPDATED` と `src/html/00-head-changelog.html` の `<title>` (どれも `npm run bump` が書き換える) |
| 変更履歴 | `docs/changes/0NNN.md` (版ごとに 1 ファイル。0.564 から。0.945 から HTML の冒頭には入れず、冒頭の注釈は版・著作権・使用許諾・ソースの置き場の数行だけ (`tools/assemble.mjs` の `headerLines`))。 |
| `<head>` の meta・CSP | `src/html/00-head-changelog.html` の後半 |
| 見た目 (CSS) | `src/styles/*.css` (画面の部分ごとに 8 つ。docs/css.md) |
| 起動画面の HTML | `src/html/02-start-screen.html` |
| 起動画面の版番号の表示と小さな仕掛け | `src/scripts/landing.ts` |
| 本体画面の HTML (ツールバー・ツリー・表示欄など) | `src/html/04-app-screen.html` |
| ファイル・関数・クラスの名前の付け方 | `docs/naming.md` (0.997 から。0.998 からファイル名の番号を外し、`src/app` を区分けのフォルダーに移していく。古い名前は `docs/renames.tsv` で引く) |
| 本体の動き | `src/app/` の分野ごとのファイル (下の表)。0.300 から TypeScript。ファイルごとに import / export を持つ。`index.ts` がまとめて読み、最後の `shell/start.ts` が起動時の処理を動かす。入口は `src/entry/app-main.ts`。別のファイルの部品を新しく使うときは、そのファイルの先頭の import に足す |
| CAD の読み取り | `src/cad-engine/` (0.294 から TypeScript。ファイルごとに import / export を持つ。`index.ts` がまとめて出す。model 図形のモデル・post-process・sxf-sfc SFC・sxf-constants SXF の線種・色の決まり・sxf-p21・p21-text P21 の値の文字の読み方・sxf-hatch・dxf・dwg・dwg-r12 R12 以前 (AutoCAD 1.x〜R11/R12。DXF の群コードに直して dxf で読む。【変更 0.9731】バイトを読む所は rust/kernels の dwg_r12.rs、TypeScript は文字にする所だけ)・dwg-2000 R13〜R2000・dwg-hatch HATCH の境界・proxy-graphics 代理図形・acis 3D のソリッドの形 (ACIS の SAT・SAB) から辺・dwg-acds R2013 以降の DWG のデータの保管庫から立体の形・dwf-image DWF の中の画像を描ける形 (PNG・TIFF) に・dwg-info DWG の図面のプロパティ (SummaryInfo)・保存したアプリ (AppInfo)・sxf-zip・jww・jww-25d Jw_cad の 2.5D の高さ・奥行の文字から立体の線・transform)。CAD 解析の Worker は `worker.ts`。DOS 版 Jw_cad の JWC は `jwc.ts` (0.1481 から。ezjww の JWC の部分を移したもの。0.1480 までは ezjww の WASM と接続部 `ezjww-glue.js`。0.1600 から見出しと記録の読み取りは rust/kernels)。本体側の入口は `src/entry/cad-main.ts` (Worker の作り手を window に載せる。0.1510 までは読み取りの部品もすべて載せていた)。型は `tsconfig.json` で検査する |
| Office・一太郎の読み取りと表示 | `src/office-core/` (0.297 から TypeScript。ファイルごとに import / export を持つ。`index.ts` がまとめて出し、本体が使う `OfficeCore` は `office-open.ts` が作る。prelude 共通・cfb・numfmt 数値の書式・xlsx・xls・dml 図形・sheet-view 表の表示・docx・page-flow ページ割り・doc・jtd・jtdx・jtd-read・jtd-layout・office-open 入口・rtf・rtf-shape RTF の図形・units 長さの換算・word-model DOC と RTF が分け合う型・dib DIB を BMP に)。本体はファイルごとに import して使う (0.1510 までは入口 `src/entry/office-main.ts` が window.OfficeCore を作っていた)。別のファイルの部品を新しく使うときは、そのファイルの先頭の import に足す |
| TIFF の復号 | `src/tiff/` (0.295 から TypeScript。Vite が組み立てる Worker。`tiff-decoder.ts` が復号 (【0.1598 から】CCITT・LZW の展開、【0.6342 から】PackBits と横の差分、【0.6345 から】RGB・灰色の RGBA への変換、【0.6931 から】JPEG・WebP のほかのページの復号全部 (ブロックの展開・差分・値の読み取り・間引き・CCITT の行・YCbCr・パレット・インク・CIELab・浮動小数点・向き) は rust/kernels の tiff_page。Deflate の展開はブラウザ、JPEG・WebP はブラウザの画像の復号。【0.7972 から】ブラウザが読めない JPEG (12 ビット・可逆・印の無い CMYK・算術符号) は `src/common/jpeg-decode.ts` (rust/kernels の jpeg_decode)、【0.8521 から】JPEG XL 圧縮 (50002・52546) はブロックごとに `src/common/jxl-core.ts` (rust/jxl の jxl-oxide を色を変えない decode_raw で。部品は本体の `formats/image/tiff-queue` が JPEG XL のページのときだけ Worker に渡す))、【0.7971 から】縮小版 (概観。GDAL・COG の overview と SubIFDs) をページに付け (`TiffPage.ovr`・`masks`)、縮小画像と間引きは `pickOverview` が選んだ縮小版を読む)、`check-memory.ts` が展開前のメモリの判定、`worker.ts` が Worker の本体)。本体側の入口は `src/entry/tiff-main.ts`。【0.685 から】`tiff-pdf.ts` が TIFF を 1 ページの PDF に包み (【0.7971 から】ストリップ・タイルが複数の JPEG も。JPEGTables は各ブロックの前に置く)、本体の `formats/image/tiff-queue` が PDFium で描く (縮小画像とカラーの主表示)。試験は `tests/unit/tiff-pdf.test.ts` と、Edge で画素を比べる `tests/regress/tiff-pdf-smoke.mjs` (verify に入っている) |
| PDF の表示の起動役 | `src/pdfium/loader.ts` (0.302 からモジュール。本体の入口が先に読む) |
| ZIP 書庫の読み取り | `src/common/zip.ts` (0.441 から。Office の器と SFZ・P2Z が使う。ほかの分野を import しない) |
| 上限の値 (ファイルの大きさ・展開後の大きさ・点数・階層など) | `src/common/limits.ts` の台帳 (0.516 から)。新しい上限もここに足す。`tests/unit/limits.test.ts` が src に残ったリテラルを見張る |
| 同梱ライブラリの文字列の書き換え | `src/common/lib-patches.mjs` の台帳 (0.529 から)。実行時の書き換えはここだけ。`tools/ooxml-pack.mjs` も宣言を読む。`tests/unit/lib-patches.test.ts` が数を確かめる |
| サニタイザ | `src/common/sanitize.ts` (0.302 からモジュール。本体の入口が先に読む) |
| 同梱の外部部品 | `src/vendor/` (DOMPurify。YAML は 0.9931 から rust/kernels の saphyr-parser で読み、js-yaml は試験で前と比べるだけ。Markdown は 0.10001 から下の rust/md (comrak) で、markdown-it と追加部品は試験で前と比べるだけ)、`src/vendor/packs/` (PDFium・ooxml などの Brotli + base64、0.9711 までは gzip + base64。ezjww は 0.1481 から同梱しない)。中身は直さない。【0.1811 から】本体の画面で使う `src/vendor/<名前>/*.br.b64.txt` (0.9711 までは `*.gz.b64.txt`) は `?pack` で読む (`import x from '…?pack'` の x は文字を返す関数 `() => Promise<string>`)。組み立てでは本体のスクリプトの外の `<script type="application/octet-stream" id="qd-pack-<名前>">` に置かれ、`src/common/packs.ts` が読む (`tools/pack-plugin.mjs`。単体試験では文字をそのまま入れる)。本体のスクリプトを小さくして、起動画面のボタンが早く使えるようにするため。Worker の中で読むもの (occt の接続部・Draco) は `?raw` のまま。【0.9711 から】部品の圧縮は gzip か Brotli で、`src/common/base64.ts` の `unpackGzipBase64` が頭で見分ける。Brotli の部品は頭 `QDBR`・広げた後の大きさ・CRC-32 (`tools/pack-codec.mjs` の `encodePack` が作る) で、本体の画面で `src/common/brotli.ts` (`rust/brotli`、brotli-decompressor の WebAssembly) が広げる (Chrome・Edge の DecompressionStream は Brotli を広げられないため)。Worker の中で読むものと `rust/brotli` 自体は gzip のまま (`encodeGzipPack`)。【0.9712 から】本体の画面で読む部品 (`?pack` の 31 個と qd-ooxml-pack・qd-pdfium-pack) を Brotli にした (名前は `*.br.b64.txt`。部品を作る道具はみな `tools/pack-codec.mjs` を使う。試験 `tests/unit/brotli-pack-9712.test.ts`) |
| Rust で書いた部品 (WebAssembly) | `rust/<名前>/` (【変更 0.1631】0.898〜0.1630 の sha256 (SHA-256 の流し読み、crate を使わない) は下の kernels に入れた。DWF・DGN の展開 (inflate) は 0.1491〜0.1590 は TypeScript、0.1591 から下の kernels。0.1018 からの jxl は jxl-oxide・moxcms などを使い、版は `rust/Cargo.lock`、使用許諾は `rust/jxl/LICENSES.txt` (`node tools/jxl-licenses.mjs` で書く))。作り直すのは `npm run wasm` (`-- --check` で pack と同じか確かめる。`-- --only jxl` で 1 つだけ。Rust の版が違うとバイトも変わる)。jxl の pack は `src/vendor/jxl/` に置く。【0.10001 から】md (Markdown の整形) は comrak 1.4.0 (BSD-2-Clause) を `rust/patches/comrak` に写して markdown-it と同じ読みに直したもの (直した所は `README_qolede.txt`) と、markdown-it の HTML の書き方を写した描き手 `rust/md/src` を組む。pack は `src/vendor/md/` (Brotli、Markdown を開くときに初めて展開)、使用許諾は `rust/md/LICENSES.txt` と `src/html/23-md-note.html` (`node tools/jxl-licenses.mjs md` で書く)。比べる試験は `tests/unit/wasm-md-10001.test.ts`。0.1193 からの sevenz (7z) は zesven などを使い、pack は `src/vendor/sevenz/`、使用許諾は `rust/sevenz/LICENSES.txt` と `src/html/23-sevenz-note.html` (`node tools/jxl-licenses.mjs sevenz` で書く)。【0.1713 から】mpeg1 (MPEG-1 の動画の復号) は pl_mpeg (MIT、C の 1 ファイル `rust/mpeg1/c/pl_mpeg.h`) を `rust/mpeg1/build.rs` が clang (wasm32 を組めるもの。作ったのは clang 18。名前は環境変数 QD_CLANG で替えられる) で組んで繋ぐ (crate は使わない)。pack は `src/vendor/mpeg1/`、使用許諾は `rust/mpeg1/LICENSE-pl_mpeg.txt` と `src/html/23-mpeg1-note.html`。【0.3461 から】mpeg2 (MPEG-2 の動画の復号) は libmpeg2 0.5.1 (GPL-2.0 以降) の中心の 8 本 `rust/mpeg2/c/libmpeg2` と受け渡しの `rust/mpeg2/c/glue.c`、MP2 の音の `rust/mpeg1/c/plm.c` を `rust/mpeg2/build.rs` が clang で組んで繋ぐ。pack は `src/vendor/mpeg2/`、使用許諾は `rust/mpeg2/LICENSE-libmpeg2.txt` と `src/html/23-mpeg2-note.html`。プログラムストリームの分け方は【変更 0.9381】rust/kernels の demux.rs (呼ぶ所は `src/app/formats/media/mpeg-ps.ts`。0.9380 までは TypeScript)。【追加 0.9965】復号した 1 コマを I420 にする所 (飛び越し走査の上下の行の混ぜ・4:2:2 と 4:4:4 の色差の間引き) は mpeg2 の `rust/mpeg2/src/lib.rs` の v_i420 (0.9964 までは mpeg2.ts の TypeScript。控えは `tests/unit/ref/mpeg2-frame-ts.ts`)。【0.4842 から】rar (RAR 書庫の展開) は Rust を使わず、libarchive 3.8.11 (BSD-2-Clause) の RAR・RAR5 の読み取りに要る 19 本 `rust/rar/c/libarchive` と受け渡しの `rust/rar/c/glue.c` を、wasi-sdk 30 の clang で wasm32-wasip1 の reactor に組む (`tools/wasm-build.mjs` の buildC。wasi-sdk の置き場は環境変数 QD_WASI_SDK、無ければ 1 つ上のフォルダーの `wasi-sdk`。Cargo の workspace には入れない)。pack は `src/vendor/rar/`、使用許諾は `rust/rar/LICENSES.txt`・`rust/rar/LICENSE-libarchive.txt` と `src/html/23-rar-note.html`。【0.10771 から】ffmpeg (AVCHD・BD の MPEG-TS を MP4 に詰め替える。分け方・音の復号・MP4 へのまとめ) は Rust を使わず、FFmpeg 9.1 (LGPL-2.1 以降) の要る所だけ `rust/ffmpeg/c/ffmpeg` (書き換えていない。configure の引数は `rust/ffmpeg/configure-args.txt`、写し方は `node tools/ffmpeg-vendor.mjs`、組む .c の一覧は `rust/ffmpeg/c/sources.txt`) と受け渡しの `rust/ffmpeg/c/glue.c` を、rar と同じく wasi-sdk 30 の clang で組む (FFmpeg の make と同じ -Oz など。300 本を CPU の数だけ並べて組む)。符号化 (encoder) は入れず、音の符号化はブラウザーの AudioEncoder。pack は `src/vendor/ffmpeg/`、使用許諾は `rust/ffmpeg/LICENSES.txt`・`rust/ffmpeg/README_qolede.txt` と `src/html/23-ffmpeg-note.html`。Chrome での確かめは `tests/regress/ts-remux-smoke.mjs`。できた pack は `src/vendor/packs/` にコミットする。大きさとハッシュは `docs/wasm.txt`。出力の試験は `tests/unit/wasm-compare-*.test.ts`。0.594 から。【0.9951 から】`rust/kernels` は公開の仕様で広く使われる処理には成熟した OSS の crate を使う (Deflate・Deflate64 の展開は zlib-rs・deflate64、`rust/kernels/src/inflate.rs`。【0.9952 から】SHA-256・CRC-32・MD5・SHA-1・Blowfish CFB・Argon2id は RustCrypto の sha2・md-5・sha1・blowfish・cfb-mode・argon2 と crc32fast。RC4 と Excel の XOR は自前のまま。【0.10041 から】文字コードの読み (Shift_JIS・EUC-JP・ISO-2022-JP・UTF-16 ほか) は encoding_rs (`rust/kernels/src/textdec.rs`。部品は JS の TextDecoder を呼ばない。ブラウザの TextDecoder と同じ字かは `tests/regress/textdec-compare.mjs`)。使用許諾は `rust/kernels/LICENSES.txt` と `src/html/23-kernels-crates-note.html` で、`node tools/jxl-licenses.mjs kernels` が書く。スタックは `rust/kernels/build.rs` で 1 MB)。【0.1591 から】`rust/kernels` は計算の芯 (inflate・Deflate64・LZH・ZIP の暗号・CRC-32・E57 の整数・点群の C2C と面との差・文字の点群の数の読み・TIFF の CCITT と LZW・JPEG の予備・JWC の読み取り・【追加 0.1631】大きなファイルの SHA-256 の流し読み・【追加 0.6341】DWG の区画のページの展開 (R2004 以降の LZ77、R2007 の Reed-Solomon の並べ替えと LZ77)・【追加 0.6342】TIFF の PackBits と横の差分 (Predictor 2)・【追加 0.6343】WAV・AVI の IMA ADPCM と Microsoft ADPCM の展開・【追加 0.6344】DynaCAD の図形の本体の戻し (8 MB ずつ区切って呼ぶ)・【追加 0.6345】TIFF の RGB・灰色の標本を RGBA にする所 (画素の範囲を区切って呼ぶ)・【追加 0.6346】テキストの DXF の行分け (【変更 0.10052】dxf_doc.rs に替えた)・【追加 0.10051】DXF の文字コードの決め方 (dxf_enc.rs の dxf_enc。バイナリの見分け・HEADER の $ACADVER と $DWGCODEPAGE・UTF-8 としての正しさ・$DWGCODEPAGE の行・ASCII でない字と置換文字の数・コードページの名前の表 (DwgHelpers.dxfCharset も dxf_charset_name で呼ぶ)。字を読む TextDecoder と、Shift_JIS として日本語らしいか・置換文字が出ないかの確かめは JS (`src/cad-engine/dxf.ts` の DxfReader.parse)。DXF の読み全体を段ごとに Rust に移す (計画の段 D1)。0.9952 の TypeScript は `tests/unit/ref/dxf-ts/` に凍結し、`tests/unit/wasm-kernels-dxf.test.ts` が乱数の図面 (`tests/unit/dxf-make.ts`) と実物 (KERNELS_DXF) で比べる)・【追加 0.10052】DXF の字句と節の切り分け (dxf_doc.rs。テキストの DXF は JS が読んだ文字を UTF-8 で部品に置き (正しい UTF-8 のファイルはそのバイト)、部品が行に分けて群コードと値の組にし、^ の戻しまでする。バイナリの DXF と R12 の DWG は群コードの列の値を UTF-8 でつないで置く。部品は図面ごとに起こし (openKernels)、節の範囲と知らせを返し、JS は値を文字列の位置で切り出す。呼ぶ所は `src/cad-engine/dxf.ts` の DxfReader.textDoc・splitCodes・splitDoc。【追加 0.10053】ENTITIES とブロックの中身を図形ごとに分ける所 (102 の群・67・POLYLINE と VERTEX・SEQEND) と BLOCKS をブロックに分ける所も dxf_doc_ents・dxf_doc_blocks の計画で返し、JS (parseEntitiesSplit・parseBlocks) は組を切り出して図形を作るだけ。【追加 0.10621】HEADER の変数と表 (画層・線種・文字スタイル・BLOCK_RECORD・画層のハンドル) の読みは dxf_tables.rs の dxf_doc_tables (節の範囲を受け取り JSON で返す。JS は headerOf・layersOf・lineTypesOf・blockRecordsOf・textFontsOf で物を作るだけ)。【追加 0.10622】ヘッダーの寸法の変数の既定と DIMSTYLE の表、OBJECTS の WIPEOUTVARIABLES・IMAGEDEF・下敷きの定義・MLINESTYLE も dxf_doc_tables が読む (多重線スタイルの色を作るのは JS の mlineStylesOf)。【追加 0.10681】図形の共通の値 (5・8・6・62・420・370・48・440・60 と押し出し 210〜230・高さ 38・30) は dxf_doc.rs の put_props が計画の記録に入れ、JS (propsOf・flipByCodes) はその値で属性を作る。【追加 0.10682】LINE・CIRCLE・ARC・POINT・SOLID・TRACE・3DFACE・XLINE・RAY・ELLIPSE・INSERT の値も put_geom が記録に入れ、JS (handleEntity0) は値で図形を作るだけ。【追加 0.10683】LWPOLYLINE・SPLINE・HELIX の前半と POLYLINE の VERTEX の値も (lwpolyline・spline・put_vertex)。【追加 0.10684】TEXT・ATTRIB・ATTDEF の値と INSERT の配列の数・間隔も (text_vals)。比べるのは `tests/unit/wasm-kernels-6346.test.ts` (字句) と `tests/unit/wasm-kernels-dxf.test.ts`)・【追加 0.6931】TIFF のページの復号 (tiff_page.rs。ブロックごとに呼び、受け持つ長方形の値を返す)・【追加 0.6941】DynaCAD の読み取りのうちバイトと行をなめる所 (dcz_doc.rs。図面ごとに起こした部品 (openKernels) にファイルと戻した本体を置いたまま、候補・本体の戻し・壊れの直し・レイヤの区分とまとまりの表・記録の並び・画像探しを行い、JS は本体を写さずに読んで図形にする。縮小画像の DIB と用紙の見比べ (thumb_*) も)・【追加 0.6951】SXF の文字の切り分け (sxf_text.rs。P21 の AP202 の形・フィーチャの形と SFC の文字を、番号・型の名前・引数の文字の位置と、複合インスタンスの中身 (型・吹き出しの参照・写像・文字の様式・STYLED_ITEM の引数) にする。JS が UTF-8 にして置き、位置は JS の文字列の UTF-16 で返す。p21-text.ts の sxfCut)・【追加 0.6952】SXF の P21 (AP202 の形) の番号の解決と表 (sxf_ap202.rs。切り分けたインスタンスを部品に蓄え、指される側が先の順に並べ直し、点・置き方・色・線種・様式・線・円・楕円・折れ線・複合曲線・切った曲線・記号・文字の置き場の表を作る。三角関数は JS の Math を import して呼び、値を前と同じにする。JS は表と JS が回す種類のインスタンスだけを受け取り、ほかは番号で引いたときに作る。sxf-p21.ts の _ap202FromKernels。部品が読みきれない形は前の道で読む)・【追加 0.9691】【変更 0.9692】SFC と P21 のフィーチャの形の引数の数 (sxf_sfc.rs。sxf_text.rs の切り分けの mode 4 (SFC)・5 (P21 のフィーチャの形) が一緒に、どの引数も JS の parseInt・parseFloat・trim と同じ決まりで読み、記録 8 と値の置き場 (sxf_vals_ptr・sxf_vals_len) で渡す。JS は p21-text.ts の SxfFeat (SxfArgs の I・D・DL・IL・S) から図形を作るだけで、数を読まない。0.9691 の JS の読みは `tests/unit/ref/sxf-sfc-ts.ts`)・【追加 0.11501】SFC と P21 のフィーチャの形の図面の組み立て (sxf_feat.rs。切り分けの mode 6 (SFC)・7 (P21 のフィーチャの形) がフィーチャを部品に蓄え、sxf_feat_convert が定義の表・形の図形・文字・寸法・引出線・バルーン・点マーカ・矢印・クロソイド・既定義シンボル・複合曲線・塗り・ハッチング・パターン・部分図・図面の直下の並び・図面確認の値を作り、点・輪・属性・図形の並び (OUT_F64) と文字 (RESULT、UTF-16LE) で返す。同じ点・属性・輪の配列を前の JS と同じ所で共有する。三角関数と hypot は JS の Math を import。JS (`src/cad-engine/sxf-sfc.ts` の sxfFeatDoc) は並びから物を作り、孤立ブロック・寸法の後始末・図面確認の文を足すだけ。0.10815 の TypeScript は `tests/unit/ref/sxf-11501/`、比べるのは `tests/unit/wasm-kernels-11501.test.ts` (乱数の図面は `tests/unit/sxf-make.ts`))・【追加 0.11502】P21 の AP202 の形の図面の組み立て (`rust/kernels/src/sxf_ap202/doc.rs` の sxf_ap202_doc。切り分けの mode 3 と sxf_ap202_finish が作った表から、色・線種・記号・文字・矢印・点マーカ・塗り・ハッチング・パターン・複合曲線・楕円・ベジェ・部分図 (*SXF_MAPn)・配置・名前つきの部分図・地理の部分図・表題・図面確認の値・ユーザ定義フォントまでを作り、sxf_feat.rs と同じ形 (put_ents・finish) で返す。JS (`src/cad-engine/sxf-p21.ts` の P21Ap202Parser.parse) は sxfFeatOut で物を作り、レイヤ・ブロック・後始末・図面確認の文を足すだけ。0.11501 の TypeScript は `tests/unit/ref/sxf-11502/`、比べるのは `tests/unit/wasm-kernels-11502.test.ts` (乱数の図面は `tests/unit/ap202-make.ts`))・【追加 0.11503】Jw_cad の点の矢印・点マーカーの形 (sxf_feat.rs の sxf_mark。SXF の矢印・点マーカと同じ関数、結果は sxfFeatOut の並び。`src/cad-engine/sxf-annot.ts` と SxfHatchParser は消した。前の TS は `tests/unit/ref/sxf-11501/`、比べるのは `tests/unit/wasm-kernels-11503.test.ts`)・【追加 0.11504】TIFF の IFD とページの一覧 (`rust/kernels/src/tiff_ifd.rs` の tiff_pages。普通の TIFF・BigTIFF、値の数の予算、縮小版・マスクの付け方。結果は [ページの数, ページ…] の並びと文字のバイト。JS の `src/tiff/tiff-decoder.ts` の listPages は物を作るだけ) と JPEG 圧縮の YCbCr の変換 (tiff_page.rs の tiff_ycc_rgba・tiff_ycc_row)。0.11503 の TypeScript は `tests/unit/ref/tiff-11504/`、比べるのは `tests/unit/wasm-kernels-11504.test.ts`・【追加 0.11505】点群の LAS・LAZ の見出し (`rust/kernels/src/pts_head.rs` の las_head・las_cs・las_evlr・las_evlr_cs・las_col_scale・las_notes。座標系・LAS 1.5 の日時・色の枠も。ファイルの切り出しは JS)。0.11504 の TypeScript は `tests/unit/ref/points-11505/`、比べるのは `tests/unit/wasm-kernels-11505.test.ts`・【追加 0.11506】点群の PLY・PCD の見出し (`rust/kernels/src/pts_text_head.rs` の ply_head・ply_face_count・pcd_head。見出しの行・要素と項目・型・色の型・2 進の記録の並び・頂点より前の要素の長さ、PCD の DATA の行・鍵・点の数・欄の位置。結果は JSON、数は文字。リストの数を読んで飛ばす所と本体は JS)。0.11505 の TypeScript は `tests/unit/ref/points-11506/`、比べるのは `tests/unit/wasm-kernels-11506.test.ts`・【追加 0.11507】E57 の XML の見出し (`rust/kernels/src/e57.rs` の e57_xml。XML は xml.rs で読み DOMParser を使わない。走査ごとの点の区画・数・項目・位置と向き・色の範囲、写真の一覧を JSON で。整数の幅の log2 は JS の Math.log2 (env の js_log2))。0.11506 の TypeScript は `tests/unit/ref/points-11507/`、比べるのは `tests/unit/wasm-kernels-11507.test.ts`・【追加 0.11508】STL の見分け・2 進の見出し (三角形の数の食い違い・見出しの文字・UNITS=・COLOR=)・面の色の組分けと、文字の STL の solid・vertex・endloop の行の読み (`rust/kernels/src/mesh_stl.rs` の stl_sniff・stl_plan・stl_ascii。文字にするのは JS の decodeText、形を作るのは GeomBuilder)。0.11507 の TypeScript は `tests/unit/ref/mesh-11508/`、比べるのは `tests/unit/wasm-kernels-11508.test.ts`・【追加 0.11509】3D Studio (.3ds) の塊の木 (`rust/kernels/src/tds_read.rs` の tds_sniff・tds_read・tds_use・tds_emit_group。材質・物・頂点・面・組・スムージンググループ・テクスチャーの座標・行列・キーフレームの親子と、物ごとの面の組分け。物は部品の中に置き、tds.rs の芯で三角形にする。形を作るのは JS)。0.11508 の TypeScript は `tests/unit/ref/mesh-11509/`、比べるのは `tests/unit/wasm-kernels-11509.test.ts`・【追加 0.11510】FBX の読み全部 (`rust/kernels/src/fbx_read.rs` の fbx_sniff・fbx_open・fbx_model・fbx_tex・fbx_end。2 進・文字の節の木、配列の展開 (DecompressionStream と同じく 16 KB ずつ、要る大きさで止める。inflate.rs の zlib_stream)、属性と雛形、軸と単位、変換の連なりと親子 (三角関数は JS の Math)、物とつながり、材質と貼る画像、モデルごとの形の組分けは 0.9801 からの fbx.rs。ファイルは部品の中に置いたまま読み、JS は返った手順で形を作るだけ)。0.11509 の TypeScript は `tests/unit/ref/mesh-11510/`、比べるのは `tests/unit/wasm-kernels-11510.test.ts` (試験の FBX は `tests/unit/fbx-make.ts`)・【追加 0.11511】glTF の読み (`rust/kernels/src/gltf_read.rs` の gltf_sniff・gltf_open・gltf_mats・gltf_draco_next・gltf_draco_end・gltf_walk・gltf_end。JSON は JSON.parse と同じ決まりで読み、値は JS の決まり (?.・??・真偽・String()・Number()・a[b]・for…of・SameValueZero) を写して扱う。GLB の入れ物・バッファー・bufferView・accessor (数の芯は 0.9801 からの gltf.rs)・材質と画像・場面と節の木・GPU の並べ・Draco で戻した値の当てはめ。meshopt の復号は JS の meshoptimizer を env の js_gltf_meshopt で同期に呼び、Draco の復号は JS の draco.ts。前の TypeScript が TypeError で止まった所は MeshError (corrupt)。JS は返った手順で形を作るだけ)。0.11510 の TypeScript は `tests/unit/ref/mesh-11511/`、比べるのは `tests/unit/wasm-kernels-11511.test.ts`・【追加 0.11512】OBJ の材質のファイル (.mtl) の読みと貼る画像の TGA の読み (`rust/kernels/src/mesh_tex.rs` の obj_mtl_read・tga_pixels・tga_decode。.mtl は JS の文字 (UTF-16) で受け取り、結果は JSON。TGA の画素は RGBA で返す。JS の parseMtl・decodeTga は物を作る・呼ぶだけ)。0.11511 の TypeScript は `tests/unit/ref/mesh-11512/`、比べるのは `tests/unit/wasm-kernels-11512.test.ts`・【追加 0.11513】STEP・IGES と 3D メッシュの三角形を表示の頂点の束にする所 (`rust/kernels/src/step_geom.rs` の sg_begin・sg_mesh・sg_end・sg_free。32 バイトの頂点・面と部品の色・貼る画像ごとの束・束の頂点と三角形の上限・部品の箱。頂点の番号は JS の数の決まり (比べ方・Map の鍵・型付き配列の添字と ToUint32) を写した。Float32Array・Uint32Array はそのまま受け取る。JS の convertOcct は並びを置いて束を写し、木を作るだけ)。0.11512 の TypeScript は `tests/unit/ref/occt-11513/`、比べるのは `tests/unit/wasm-kernels-11513.test.ts`・【追加 0.11514】3D メッシュの読み取り結果 (入れ物と要素) から部品を作る所 (step_geom.rs の sg_bucket・sg_els・sg_els_out。要素ごとの三角形の集め・頂点の番号の付け替え・m から mm・面の色と画像の番号。続けて同じ芯で頂点の束にする。JS の meshToStepGeom は入れ物を置いて名前と木を作るだけ)。0.11513 の TypeScript は `tests/unit/ref/mesh-11514/`、比べるのは `tests/unit/wasm-kernels-11514.test.ts`・【追加 0.11515】Visio 2000〜2010 の .vsd の読み (`rust/kernels/src/vsd_doc.rs` の vsd_doc・vsd_doc_bytes。ストリームとチャンクの木 (ほどく所とチャンクの分けは vsd.rs)・セル・形の行と式・文字と書式・差し込みの値・貼った画像・図形の木と順・スタイル・マスター・ページを読み、JSON と画像のバイトで返す。JS の readVsd は模型の物を作るだけ)。0.11514 の TypeScript は `tests/unit/ref/visio-11515/`、比べるのは `tests/unit/wasm-kernels-11515.test.ts`・【追加 0.11516】Visio 2013 以降の .vsdx の XML の部品の読み (`rust/kernels/src/vsdx_doc.rs` の vsdx_part・vsdx_bytes。DOMParser の木を elTree の字で受け取り (dml_sp.rs の tree_doc)、文書・マスターの一覧・図形の部品・ページの一覧を JSON で返す。ZIP と関係と貼った画像の読みは JS)。0.11515 の TypeScript は `tests/unit/ref/visio-11516/`、比べるのは `tests/unit/wasm-kernels-11516.test.ts`・【追加 0.11517】Visio のテーマの読み (vsdx_doc.rs の vsdx_part の 4。色の組・変化の色・塗りと線の型・変化の型の番号。JS の readTheme は呼ぶだけ)。0.11516 の TypeScript は `tests/unit/ref/visio-11517/`、比べるのは `tests/unit/wasm-kernels-11517.test.ts`・【追加 0.11518】Visio のページを描く物にする計算 (`rust/kernels/src/vsd_layout.rs` の vsd_layout。セルの継承 (マスター・スタイル)・形の行を点に (円弧・楕円・NURBS・ポリライン・ベジェ)・置き方とグループ・色と線の模様・テーマの色・文字の枠と段落・矢印・レイヤー・背景のページ。三角関数と hypot は JS の Math。JS の packDoc が図面を数の並びと文字に詰め (描くページが引く図形と、計算に使うセルだけ)、layoutPage は返った並びから描く物を作るだけ)。0.11517 の TypeScript は `tests/unit/ref/visio-11518/`、比べるのは `tests/unit/wasm-kernels-11518.test.ts`・【追加 0.11519】DWF・DWFx の XML の読み (`rust/kernels/src/dwf_xml.rs` の dwf_xml・dwfx_page。前の JS の正規表現と同じ所で切る小さな XML の読み手、DWF 6 の目録とシートの説明・DWFx のページの並びを JSON で、DWFx のページ (XPS の FixedPage: Path・Glyphs・Canvas・資源の辞書・形の略記・線分・色・変換・画像の塗り) を描く手順の並び (OUT_F64) と文字 (RESULT、UTF-16LE) で返す。三角関数・累乗・hypot は JS の Math。書庫・W2D の図形作りと画像の中身は JS)。0.11518 の TypeScript は `tests/unit/ref/dwf-11519/`、比べるのは `tests/unit/wasm-kernels-11519.test.ts`・【追加 0.11520】地図の KML・GML・TopoJSON を GeoJSON の形にする所 (`rust/kernels/src/geo_map.rs` の geo_kml・geo_gml・geo_topo・geo_srs_kind・geo_overlay_corners。XML は xml.rs で読み DOMParser を使わない。TopoJSON は gltf_read.rs の JS の値の世界で JSON.parse と同じに読む。結果は JSON で、座標の NaN は null と書いて印を立て、JS が NaN に戻す。三角関数は JS の Math。平面直角から緯度経度へは plane.rs。JS の GeoMap は呼んで地図に置くだけ)。0.11519 の TypeScript は `tests/unit/ref/geo-11520/`、比べるのは `tests/unit/wasm-kernels-11520.test.ts`・【追加 0.11521】Jw_cad の 2.5D の立体の線 (`rust/kernels/src/jww_25d.rs` の jww_25d・jww_25d_values。図形は 13 個ずつの数、文字は 4 個ずつの数と UTF-16 の中身で受け取り、結果は OUT_F64 の並び。三角関数と hypot は JS の Math。JS の Jww25dBuilder.build は詰めて物を作るだけ)。0.11520 の TypeScript は `tests/unit/ref/jww25d-11521/`、比べるのは `tests/unit/wasm-kernels-11521.test.ts`・【追加 0.11522】電子小黒板の記入内容 (`rust/kernels/src/chalkboard.rs` の chalk_board (mode 0 JPEG の頭・1 区画の並び)・chalk_xmp・chalk_vendor。前の正規表現と同じ所で切るよう UTF-16 のまま読み、結果は Board の JSON (terms は組の並び)。施工管理値の文と見比べは JS)。0.11521 の TypeScript は `tests/unit/ref/chalk-11522/`、比べるのは `tests/unit/wasm-kernels-11522.test.ts`・【追加 0.11523】OpenDocument の manifest の暗号の記録 (`rust/kernels/src/odf_manifest.rs` の odf_manifest・odf_manifest_strip。XML は xml.rs、base64 は atob と同じ決まり。暗号を解くのは JS の odf-crypt.ts)。0.11522 の TypeScript は `tests/unit/ref/odf-11523/`、比べるのは `tests/unit/wasm-kernels-11523.test.ts`・【追加 0.11524】ファイルの属性の欄の頭の読み (`rust/kernels/src/file_head.rs` の file_head。DXF・DWG・DWF・DynaCAD・DGN・SXF の HEADER・Jw_cad・PDF の版と画素の大きさ。行と HTML は JS の file-info.ts)。0.11523 の TypeScript は `tests/unit/ref/file-info-11524/`、比べるのは `tests/unit/wasm-kernels-11524.test.ts`・【追加 0.6961】【変更 0.9901】Jw_cad の JWW・JWS の読み取り全部 (jww.rs の jww_read。見出し (色・線幅・印刷・描く順・線種・ランダム線・保存時の表示)・レイヤの状態・図形の一覧・部分図・同梱画像の一覧・MFC のクラスの印・CP932 と UTF-8 の見分けと読み直し・知らせと例外の文まで Rust で読み、図形の手順を f64 の並び (OUT_F64)、文字を UTF-16 の置き場 (OUT_TEXT)、見出し・属性の表を JSON で返す。TypeScript (`src/cad-engine/jww.ts`) は並びから図形と色・文字の形を作るだけで、バイトを読まない。【変更 0.9902】円・円弧・楕円・円のソリッドの塗りの点・点の印の向き・文字の大きさと裏返し・縦字・均等割付・設定の文字を除く所も jww.rs が決め、TS は値で物を作るだけ。読み方を直すときは jww.rs だけ。【追加 0.9941】文字の整え方 (特殊文字・字間・縦字) は jww_text.rs (JWC も jww_texts で使う)。TS は返った設定の並びを順に書くだけ。前の TypeScript は `tests/unit/ref/jww-special-ts.ts`・`jwc-9902-ts.ts`。【追加 0.9942】DOS 版の JWC・JWK を図形にする所 (JWK のバイトの読みも) は jwc_doc.rs の jwc_doc で、JWW と同じ図形の並び・属性の表を返す (jww.rs の JwcOut)。`src/cad-engine/jwc.ts`・`jwk.ts` は JwwReader.buildList で図形を作るだけ。0.9941 の TypeScript は `tests/unit/ref/jwc-9902-ts.ts`・`jwk-9911-ts.ts`。【追加 0.9943】用紙への並べ方 (仕切り線・枠線・升目・はみ出した図形) は jww_pages.rs の jww_pages (図形の範囲と線の端を受け取り、用紙の枠と図形の番号を返す)。【追加 0.10021】画像を置く文字 (^@BM のファイル・大きさ・トリミング・同梱画像の結び付け・ラスタの番号の順) と埋め込み文字の記号の見分けは jww_image.rs (読み終えた並びを 1 回なめて文字を OP_IMAGE の枠に替える。JWC も)。前の TypeScript は `tests/unit/ref/jww-9851-ts.ts`・`jww-image-ts.ts`。【追加 0.10022】文字の高さの直し (そろった部分図の倍率を見分ける) と保存時の表示・範囲記憶・マークジャンプの範囲も jww_image.rs (倍率は並びの頭、範囲は JSON の marks)。同じ位置の違う文字の数え方は jww_image.rs の jww_overlaps (部分図を展開した後の文字を TS が渡す)。0.9851 の TypeScript は `tests/unit/ref/jww-9851-ts.ts`、比べるのは `tests/unit/wasm-kernels-9901.test.ts`)・【追加 0.6991】バイナリ DXF の群コードと値の組 (dxf.rs の dxf_binary。群コードの幅・値の型・長さつきのバイト列・途中で切れた所を決め、値の種類と数か位置を f64 の置き場 (f64_ptr・f64_len) に並べる。文字列を作るのは JS) と DWG のオブジェクトの表 AcDb:Handles (dwg.rs の dwg_handles。ハンドルと位置の差分を積み上げる。BigInt にして表に入れるのは JS)・【追加 0.7551】合言葉つきの OpenDocument の鍵を作る Argon2id (argon2.rs。【変更 0.9952】argon2 crate。0.9951 までは BLAKE2b も中に書いていた。呼ぶ所は `src/common/argon2.ts`、TypeScript の控えは `tests/unit/ref/argon2-ts.ts`)・【追加 0.9731】R12 以前の DWG の読み取り (dwg_r12.rs。頭・表・記録の列・図形・拡張データ・REPEAT・AutoCAD 1.x の列を DXF の群コードの並びにし、値は「種類と数 2 つ」で返す。文字にするのは `src/cad-engine/dwg-r12.ts`、TypeScript の控えは `tests/unit/ref/dwg-r12-ts.ts`)・【追加 0.9961】DWG・DXF に保存したアプリが入れた縮小画像 (cad_thumb.rs。DWG の置き場の位置と並びから使う画像を選ぶ所・PNG の頭の確かめ・DXF の THUMBNAILIMAGE の節の 16 進と 2 進・DIB を RGBA に・一覧の白い地に合わせる所。JS はファイルから範囲を読む所と PNG を画素にする所 (ブラウザ) だけ。呼ぶ所は `src/cad-engine/cad-thumb.ts`、TypeScript の控えは `tests/unit/ref/cad-thumb-ts.ts`、突き合わせは `tests/unit/wasm-kernels-9961.test.ts`)・【追加 0.9962】ZIP 書庫の目次 (zip_toc.rs。終端レコード・ZIP64・中央ディレクトリの項目・Unicode Path・日時・AES の拡張欄・件数の上限、目次が読めないときに頭からたどる所、Blob の後ろだけ読む道の確かめ。名前を文字にする所と DOS の日時を Date にする所は JS。呼ぶ所は `src/common/zip.ts`、TypeScript の控えは `tests/unit/ref/zip-toc-ts.ts`、突き合わせは `tests/unit/wasm-kernels-9962.test.ts`)・【追加 0.9963】LZH・tar・gz の目次 (archive_toc.rs。LZH の頭 (レベル 0〜3・拡張ヘッダー・自己解凍の頭探し) と目次の並び、tar の見出し (確かめの値・8 進と base-256 の数・次の位置) と pax の path 探し、gzip の頭の名前とメンバーが 2 つ以上の gzip の展開。名前を文字にする所・DOS の日時を Date にする所・ファイルから読む所は JS。呼ぶ所は `src/common/archive.ts`、TypeScript の控えは `tests/unit/ref/archive-toc-ts.ts`、突き合わせは `tests/unit/wasm-kernels-9963.test.ts`)・【追加 0.9964】TIFF を圧縮したままのデータで PDF に包む所と RGBA を BMP にする所 (tiff_pdf.rs。タグから包めるかを決める所・JPEG の頭と表・PackBits の写し・16 ビットのバイト順・向き・ICC・マスク・PDF の書き出し、BMP の見出し・パレット・行の並べ替え (4 MB ずつ)。ページの一覧とタグを読むのは前と同じ tiff-decoder。呼ぶ所は `src/tiff/tiff-pdf.ts`・`src/tiff/bmp.ts`、TypeScript の控えは `tests/unit/ref/tiff-pdf-ts.ts`・`tests/unit/ref/bmp-ts.ts`、突き合わせは `tests/unit/wasm-kernels-9964.test.ts`)・【追加 0.9966】AVI の idx1 の位置の起点、前の 2 つの音を取る所、MP4・3GP の一番上の箱と標本の記述 (stsd) の方式の名前 (avi.rs の avi_idx1_first・avi_idx1_rel・pcm_downmix・mp4_box・mp4_stsd。ファイルを読むのは JS で、部品が次に読む所を返す。呼ぶ所は `src/app/formats/media/avi.ts`、TypeScript の控えは `tests/unit/ref/avi-9965-ts.ts`、突き合わせは `tests/unit/wasm-kernels-9966.test.ts`)・【追加 0.9967】DWF の W2D の画像の記録を描ける形にする所 (dwf_image.rs。生の画素 (rgb・rgba・色表・1 ビット) を無圧縮の PNG に、T.6 の流れを 1 ビットの TIFF に包み、TIFF の色の決まりを色表で書き換える。形の名前を整えるのと誤りの文は JS。呼ぶ所は `src/cad-engine/dwf-image.ts`、TypeScript の控えは `tests/unit/ref/dwf-image-ts.ts`、突き合わせは `tests/unit/wasm-kernels-9967.test.ts`)・【追加 0.9968】JPEG XL・JPEG XR の先頭の欄と JPEG XR の画素を 8 ビットの RGBA にする所 (jxl_jxr.rs。JPEG XL の SizeHeader と箱 (jxlc・jxlp) のたどり方、JPEG XR の頭とコードストリームの大きさ、画素の形式ごとの変換と sRGB の曲線 (累乗は JS の Math.pow)。ファイルの切れ端を読むのと誤りの文は JS で、部品が次に読む所を返す。呼ぶ所は `src/app/formats/image/jxl-jxr.ts`、TypeScript の控えは `tests/unit/ref/jxl-jxr-ts.ts`、突き合わせは `tests/unit/wasm-kernels-9968.test.ts`)・【追加 0.9969】メール・MHT の MIME の読み取り (mime.rs。見出しの行・RFC 2047 の符号語・RFC 2231 の引数・multipart の切り分けと入れ子・base64・quoted-printable・format=flowed・文字コードの名前の読み替えと推し量りの順。バイトを文字にする所は【変更 0.10041】encoding_rs (textdec.rs。0.10031 までは部品が JS の TextDecoder を呼んだ)。呼ぶ所は `src/common/mime.ts`、TypeScript の控えは `tests/unit/ref/mime-ts.ts`、突き合わせは `tests/unit/wasm-kernels-9969.test.ts`)・【追加 0.9970】音声ファイルの方式と中の情報 (audio_tags.rs。WAV の fmt・LIST INFO・bext、MP3 の ID3v2・ID3v1・MPEG の区切り、FLAC の STREAMINFO・VORBIS_COMMENT、WAV の方式の名前の表 (wavCodecName も)。ファイルを読むのは JS で、読んだ切れ端を audio_feed で積むと audio_run が頭から読み直し、次に読む所を返す。読みごとに自分だけの部品 (openKernels) を使う。呼ぶ所は `src/app/formats/media/audio-tags.ts`、TypeScript の控えは `tests/unit/ref/audio-tags-ts.ts`、突き合わせは `tests/unit/wasm-kernels-9970.test.ts`)・【追加 0.9971】文字コードの見分け (text_encoding.rs。BOM・BOM 無しの UTF-16 の XML・XML の宣言と HTML の meta charset・文字コードの名前の言い換え・推し量りの本体 (見る範囲は部品が JS に頼む)・短い文字列を UTF-8 か Shift_JIS で読む所・Shift_JIS として日本語らしいか。Shift_JIS・EUC-JP などを字にする所と名前の確かめは【変更 0.10041】encoding_rs (textdec.rs。0.10031 までは部品が JS の TextDecoder を呼んだ)。自分だけの部品 (openKernels) を使い回す。W2D の文字も部品の中で同じ見方で読む。呼ぶ所は `src/common/text-encoding.ts`、TypeScript の控えは `tests/unit/ref/text-encoding-ts.ts`、突き合わせは `tests/unit/wasm-kernels-9971.test.ts`)・【追加 0.9972】書庫の中の名前の文字コード (text_encoding.rs の te_names。ZIP の UTF-8 の印・Unicode Path・CP437 と、LZH・tar・ISO・RAR の書庫ごとの決め方。呼ぶ所は `src/common/text-encoding.ts` の archiveNames・archiveNameText・cp437、TypeScript の控えは `tests/unit/ref/archive-names-ts.ts`、突き合わせは `tests/unit/wasm-kernels-9972.test.ts`)・【追加 0.9973】CSV・TSV を表にする所 (csv.rs の csv_parse。区切り・引用・セルの数の上限・区切りの当て方・数に見えるか・欄の中の改行・列の幅。JS は TextEncoder.encodeInto で UTF-8 にして置き、欄ごとの UTF-16 の位置と見分けを受け取って切り出すだけ。呼ぶ所は `src/office-core/office-open.ts` の parseDelimited・textTable、TypeScript の控えは `tests/unit/ref/csv-ts.ts`、突き合わせは `tests/unit/wasm-kernels-9973.test.ts`)・【追加 0.9974】SVG の文書らしいかの見分けと下見の文字 (svgz.rs の svg_looks・svg_skim。字にするのは【変更 0.10041】encoding_rs (0.10031 までは JS の TextDecoder)。skimText は UTF-8 にして置き、空にする値の UTF-16 の位置を受け取る。呼ぶ所は `src/app/formats/image/svgz.ts` の Svgz.looksSvg・SvgParse.skimText、TypeScript の控えは `tests/unit/ref/svgz-ts.ts`、突き合わせは `tests/unit/wasm-kernels-9974.test.ts`)・【追加 0.9031】EPUB の XML の読み (epub.rs。目録・目次・表紙を探す章を要素の木の JSON に、本文で探す章の文字を DOM を作らずに。DOMParser と確かに同じに読める整形式の XML だけを読み、ほかは前の DOMParser の道。呼ぶ所は `src/app/formats/ebook/epub-xml.ts`、TypeScript の控えは `tests/unit/ref/epub-read-ts.ts`、Chrome の DOMParser との突き合わせは `tests/regress/epub-wasm-compare.mjs`)・【追加 0.9741】数値地形図データ (DM) と SIMA の読み取り (dm.rs・dm_codes.rs・sima.rs。レコードの分け・見分け・図郭・要素・注記・属性・系の決め方・分類コードの名前、SIMA の文字コードの見分け・記録・面積・縦断の倍率・図の並べ方まで全部。結果は JSON と図形の並び (f64) で返し、TypeScript (`src/cad-engine/dm.ts`・`sima.ts`) は図形と画層を作るだけ。JS と同じ結果にする道具 (Shift_JIS の字・空白・Number・String(数)・toFixed・JSON) は jsutil.rs、Shift_JIS の字は【変更 0.10041】encoding_rs (0.10031 までは自前の表 sjis_jis0208.bin。表は試験だけのものとして `tests/unit/ref/` に移した)。控えは `tests/unit/ref/dm-ts.ts`・`sima-ts.ts`、比べるのは `tests/unit/wasm-kernels-9741.test.ts`)・【追加 0.9401】ZIP の Deflate の展開 (zip_inflate.rs。libdeflate と同じ作り、壊れの見分けは zlib と同じ。呼ぶ所は `src/common/zip.ts` の `_inflateKernels` だけで、前の DecompressionStream の道は消した。控えは `tests/unit/ref/zip-inflate-ts.ts`、Chrome での突き合わせは `tests/regress/zip-wasm-compare.mjs`)・【追加 0.9371】一太郎の読み取りのうちバイトをなめる所 (jtd.rs。図の DIB を BMP にした base64、一太郎 2004 以降の本文 (DocumentText) のブロック格納庫・書式の範囲・字句の区切り・正規化、古い本文の流れの字句と断片。文字列・DOM を作るのは TypeScript。呼ぶ所は `src/office-core/jtd-kernels.ts`) と複合文書のセクタの鎖 (cfb.rs。FAT・ミニ FAT の表は部品の中に置き、鎖を連続した区間にして返す。呼ぶ所は `src/office-core/cfb.ts`)。TypeScript の控えは `tests/unit/ref/jtd-ts.ts`・`jtdx-ts.ts`・`cfb-ts.ts`・【追加 0.9381】MPEG のプログラムストリーム (DVD の .vob など)・MPEG-TS を映像と音に分ける所と AC-3・ADTS の区切り・DVD の LPCM (demux.rs。呼ぶ所は `src/app/formats/media/mpeg-ps.ts`。区切りの途中で切れた所の持ち越しと形の見分けは JS。状態は呼ぶたびに渡して書き戻す)、AVI の見出し (hdrl) とチャンクの位置の並び (idx1・movi を 64 KB の窓で) (avi.rs。呼ぶ所は `src/app/formats/media/avi.ts`)、CD・DVD・BD のイメージの目次のバイトをなめる所 (disc.rs。【変更 0.9752】目次を読む所は全部 disc.rs に移した: 見出しの見分け・ISO 9660 と UDF のたどり方・Rock Ridge・パーティションの対応 (スペアリング・VAT・メタデータ)・名前の文字・知らせの文。部品は discList ごとに起こし (openKernels)、読みたい位置と長さを返して止まり、JS (`src/common/disc-image.ts`) が Blob.slice で読んで渡すと一歩の頭から読み直す)。TypeScript の控えは `tests/unit/ref/mpeg-ps-ts.ts`・`avi-ts.ts`・`disc-image-ts.ts`、比べるのは `tests/unit/wasm-kernels-9381-*.test.ts`・【追加 0.9751】MPEG の形の見分け (demux.rs の mpeg_video_kind・ts_packet_size・ts_probe・mpeg_ps_start。呼ぶ所は `src/app/formats/media/mpeg-kind.ts`) と AVI の一番上のたどり (avi.rs の avi_top。64 KB の窓で)・Motion JPEG の標準のハフマン表 (mjpeg_huffman)・PCM の音 (pcm_s16) (TypeScript の控えは `tests/unit/ref/mpeg-kind-ts.ts`・`avi-ts.ts`、比べるのは `tests/unit/wasm-kernels-9751-mpeg-avi.test.ts`)・【追加 0.9391】大きな LandXML の面 (Pnts・Faces) の点・三角形の読み (landxml.rs。流し読み 1 回ごとに起こした部品に番号の表と範囲を持ち、JS が面の中の片を UTF-8 にして置き、読んだ点と三角形を片ごとに受け取る。面の外・線形・縦断・横断は JS の DOMParser のまま。TypeScript の控えは `tests/unit/ref/landxml-scan-ts.ts`)・【追加 0.9411】写真地図の重ねの GeoTIFF の座標のタグから幅・高さと位置・座標系、ワールドファイル (geo_photo.rs。geo_tiff_read は JS が渡したファイルの切れ端だけを読み、足りなければ次に読む位置と長さを返す。呼ぶ所は `src/app/formats/geo/geo-overlay.ts`、TypeScript の控えは `tests/unit/ref/geo-overlay-ts.ts`) と平面直角座標と緯度経度の変換 (plane.rs。三角関数・双曲線関数と累乗は JS の Math を import して前と同じ値に。呼ぶ所は `src/app/formats/geo/plane-coords.ts`、TypeScript の控えは `tests/unit/ref/plane-coords-ts.ts`))・【追加 0.9421】DGN V7・V8 の読み取り (dgn.rs の dgn7_read・dgn8_read。V7 の記録・VAX の実数・色の表・セル・共有セル・複合の形・B スプライン、V8 の複合文書・頁の展開・オブジェクト・レベル・共有セルの定義と配置の変換・寸法・タグ・メッシュ・モデルの見出しと目次までを Rust で読み、図形を作る手順の並び (f64_ptr・f64_len) と文字のバイト列 (result_ptr・result_len) にして返す。JS (`src/cad-engine/dgn-v7.ts` の DgnReplay) は並びを順に図形にし、文字の復号・知らせ・曲線の点だけを受け持つ。三角関数と hypot は JS の Math を import して値を前と同じにする。V8 の名前は js_dgn_name で JS が文字にして番号を返す。複合文書は DGN の前の読み方 (誤りの文・上限) のまま dgn.rs の中に持つ。TypeScript の控えは `tests/unit/ref/dgn-v7-ts.ts`・`dgn-v8-ts.ts`)・【追加 0.9431】ESRI Shapefile の読み取り (shp.rs。ヘッダー・索引 .shx の確かめ・記録・3D の点・押した地物の Z と M、知らせと例外の文まで。JS は返った並びから図形を作るだけ。呼ぶ所は `src/cad-engine/shapefile.ts`) と dBASE の表 (dbf.rs。ヘッダー・文字コードの見本の切り出し・行の値 (日付・数・VFP の日時と通貨・メモのファイル .dbt・.fpt の中身) の書き方まで。JS は文字コードで字にする所と CSV の引用だけ。呼ぶ所は `src/app/formats/geo/shapefile-view.ts` の Dbf。移した所の TypeScript は残さない。文の結果は UTF-16 の置き場 (text_ptr・text_len、JS は `kernelsText`)。TypeScript の控えは `tests/unit/ref/shp-ts.ts`・`dbf-ts.ts`・【追加 0.9451】DWF の W2D の読み取り全部 (w2d.rs。命令・拡張 ASCII・拡張の記録・圧縮の展開。形と書式を f64 の並びにして 2 MB ずつ返し、`src/cad-engine/dwf-w2d.ts` の W2dOutReader が形にする。ASCII でない文字は部品が JS の decodeShortText を呼んで読む (kernels.ts の js_text_decode・js_text_take)。前の TypeScript は予備に残さず、`tests/unit/ref/dwf-w2d-ts.ts`・`tests/unit/ref/w2d-inflate-ts.ts` に凍結)・【追加 0.9461】PDF の簡易な確かめの文字探し (pdf_facts.rs。PDF/A の申告・版・暗号化・フォントの埋め込み・動作などを、バイトのまま / の所ごとに見分けて 1 回なめて拾う。名前の # 書きの戻しも。【追加 0.9462】標準PDFの「全体」に使う 1 ページ目の大きさ (pdf_page_size) も。呼ぶ所は `src/app/formats/pdf/pdf-facts-scan.ts`、TypeScript の控えは `tests/unit/ref/pdf-facts-scan-ts.ts`・`tests/unit/ref/pdf-page-size-ts.ts`、比べる試験は `tests/unit/wasm-kernels-9461.test.ts`)・【追加 0.9471】写真の Exif の読み (exif.rs。JPEG の印をたどって APP1 の Exif を探し、IFD0・Exif・GPS の IFD の項目の名前と表示の文字 (JS の数の文字・丸めを写した) まで作る exif_read・exif_finish、信憑性の確かめの exif_raw、簡易整合確認の撮影日の exif_date、JPEG の予備の向きの exif_orient。JS は ASCII の外の文字の欄の復号 (decodeShortText) だけ。Exif を直すときは exif.rs だけ。呼ぶ所は `src/common/exif-kernels.ts`、TypeScript の控えは `tests/unit/ref/exif-ts.ts`、突き合わせは `tests/unit/wasm-kernels-9471.test.ts`)・【追加 0.9481】DWG・DXF の ACIS (SAT・SAB) の読みと線の組み立て (acis.rs の acis_wire。記録を読み、辺を線・円・円弧・折れ線の数の並びにして返す。CadLine などを作るのは acis.ts) と代理図形 (proxy_gfx.rs の proxy_gfx。項目を読み、行列をかけた線・円・弧・折れ線・塗り・文字の置き方・色・線の太さを命令の並びにして返す。ビットで書いた LWPOLYLINE も自前で読み、DwgBitReader に頼らない。文字の復号と図形を作るのは proxy-graphics.ts)・【追加 0.9701】グリッドデータの数の読みと段彩・3D の網 (grid.rs。ESRI ASCII の値・JPGIS の gml:tupleList・X Y Z の文字の行 (頭が格子に並んだ X Y Z かの見分けも) を JS の Number と同じ値で読み、X Y Z は点を溜めて升の幅を決め格子にし、段彩の画像 (色の帯・陰影・等高線) と 3D の網を作る。TS の読み方は残さない (直すのは grid.rs だけ)。呼ぶ所は `src/app/formats/geo/grid-read.ts`・`grid-view.ts`、移す前の TypeScript は `tests/unit/ref/grid-read-ts.ts`・`grid-view-ts.ts`。【追加 0.9702】JPGIS の XML の形・ESRI ASCII の見出し・格子の向きのそろえ・形の見分けも grid.rs の grid_parse (UTF-8 のファイルは文字にせずバイトのまま渡す)。0.9701 の TypeScript は `tests/unit/ref/grid-read-9701-ts.ts`)・【追加 0.9721】Shapefile の本体の側の座標系の定義 (.prj の WKT から名前・測地系・EPSG の番号・平面直角座標系の系・投影の数値) の読みとラベルの文、文字コードの決め方 (.cpg の名前・.dbf の言語ドライバ ID の表・決める順と理由の文。TextDecoder が名前を知っているか・Shift_JIS として正しく読めるか・中身から推し量るのは JS が答える)、地物の選び方 (近さ・巻き数・面積。図面ごとに起こした部品に図形を数の並びで置く) (shp_view.rs) と EPSG の番号から系 (plane.rs の zone_of_epsg)。呼ぶ所は `src/app/formats/geo/shapefile-view.ts` の ShpEncoding・Prj・windingOf・ShpView.pick と `plane-coords.ts` の zoneOfEpsg。TypeScript の控えは `tests/unit/ref/shp-view-ts.ts`・【追加 0.9771】EMF・WMF の図を SVG の文字にする所 (metafile.rs。一太郎の埋め込みの図・RTF・Word・Excel・PowerPoint・.doc・DynaCAD の貼った表・SXF の図が使う。WMFC の取り出しも。Shift_JIS の読みと数の文字 (JS の toString と同じ形) は jsutil.rs を使い、三角関数は JS の Math。【変更 0.9771】jsutil.rs の String(数) を、桁の数が同じときに値にいちばん近い桁を選ぶ形に直した (DM・SIMA も)。呼ぶ所は `src/common/metafile-kernels.ts`、TypeScript の控えは `tests/unit/ref/jtd-ts.ts`・`wmfc-ts.ts`)・【追加 0.9861】一太郎 2004 以降の書式付きの本文の読み全部 (jtdx.rs の jtdx_json。段落・表・罫線の行・セルの縦の結合・文字の書式・行の印・用紙・柱・枠・文字枠・脚注・背景・書体を JSON にして返す。JS の `src/office-core/jtdx.ts` は JSON を物にし、段落と表の行のつながりを作り直すだけ。呼ぶ所は `src/office-core/jtd-kernels.ts` の jtdxJson。TypeScript の控えは `tests/unit/ref/jtdx-ts.ts`、比べるのは `tests/unit/wasm-kernels-9861.test.ts`)・【追加 0.9891】一太郎の埋め込みの画像と図 (jtd_pic.rs。埋め込みの JPEG・PNG・GIF の見分けと EMF の位置、DIB を BMP に、JSSnapShot32 の画像 (BMP) と文字、その線・図形・文字の SVG (gciSvg)、/EmbeddingInfo と /Frame の組。呼ぶ所は `src/office-core/jtd-kernels.ts` の jtdPic・jtdGci・jtdLinks。TypeScript の控えは `tests/unit/ref/jtd-ts.ts`、比べるのは `tests/unit/wasm-kernels-9891.test.ts`)・【追加 0.10611】一太郎の本文の字句を段落・表・改ページ・画像の参照の組 (blocks) にする所と枠 (LayoutBoxText) の文字 (jtd_blocks.rs の jtd_paragraphs・jtd_layout_boxes。段落は u32 の並びで返し、JS (`src/office-core/jtd-kernels.ts` の jtdParagraphs) が字句の文字から切り出して物にする。枠の文字は JSON。TypeScript の控えは `tests/unit/ref/jtd-ts.ts`、比べるのは `tests/unit/wasm-kernels-10611.test.ts`)・【追加 0.10651】一太郎の図形 (jtd_fig.rs の jtd_figures・jtd_frame_figures。/FigureData の FDMVector の形・線・模様・曲線・テクスチャ (FDMBitmap) を SVG にし、外形を測り、/Frame の種類 4 の枠に大きさと順で結ぶ。JS (`src/office-core/jtd-figure.ts`) は結果を物にするだけ。TypeScript の控えは `tests/unit/ref/jtd-figure-ts.ts`、比べるのは `tests/unit/wasm-kernels-10651.test.ts`)・【追加 0.10652】一太郎のシート (複数の文書) の並び (jtd_sheets.rs の jtd_sheets。/ObjectSheets の SheetInfo・DocItemInfo・OleSheet/ItemInfo と格納庫の名前から、名前・格納庫・開くシートを決める。JS (`src/office-core/jtd-read.ts` の readJtdSheets) は格納庫の名前と中身を入れるだけ。TypeScript の控えは `tests/unit/ref/jtd-read-ts.ts`、比べるのは `tests/unit/wasm-kernels-10652.test.ts`)・【追加 0.10731】一太郎の文書 1 枚の読みの段取り (jtd_read.rs の jtd_read_begin・embed・press・figs・end。読む順・本文の格納庫・書式付きの本文 (用紙・柱・書体・文字枠・背景・脚注・枠の番号)・枠の文字の空の見分け・埋め込みの画像・図を EMF → WMF → DIB → JSSnapShot32 の順に試す所・図形を本文の位置と文字枠に置く所・画像と図を本文の目印に結ぶ所 (link_match。Jtd.linkAnchors も)・数えと注意書き。1 枚ごとに起こした部品 (openKernels) に途中の状態を置く。JS (`src/office-core/jtd-read.ts` の readJtd) は流れを渡して物を作るだけ。TypeScript の控えは `tests/unit/ref/jtd-read-ts.ts`、比べるのは `tests/unit/wasm-kernels-10731.test.ts` と見本 (`tests/unit/jtd-compare.ts` の compareReadJtd))・【追加 0.9781】点群の読み取りの芯 (pts.rs。間引き (取る点の選び・乱数の入れ替え・範囲・原点)、LAS・LAZ・COPC の点の記録と PLY・PCD の 2 進の記録を欄の型・位置の表 (desc) どおりに数にする所、PCD の LZF の展開。点群を 1 つ読むごとに openKernels した部品に取った点を置き、読み終わりに JS が写す。point-read.ts の Sampler)・【追加 0.9791】3D メッシュの組み立て (mesh.rs。GeomBuilder.addMesh の本体 (行列・法線・裏返し・壊れた頂点と添字・uv)、finish の倍率と範囲、目立つ辺 (featureEdges)、2 進の STL の三角形の読み。GeomBuilder ごとに openKernels した部品で、入れ物・要素・範囲・知らせは JS が持つ。3D メッシュの Worker にも本体が組み立てた部品を渡す。Math.hypot は V8 と同じ手順で計算する)・【追加 0.9801】3D メッシュの形式ごとの読み (obj.rs・ply.rs・tds.rs・fbx.rs・gltf.rs と JS の数の読みの jsnum.rs。OBJ の行と数・PLY の記録・3DS の法線と三角形・FBX の多角形・glTF の accessor と帯・扇。ファイルごとに openKernels した部品で、節の木・JSON・材質・知らせは JS が持つ。大きな物の前に reserve_heap でメモリーを先に伸ばす)・【追加 0.9811】点群の画面の操作 (pts_view.rs。描く点の印・断面の帯・格子・多角形の切り出し・選ぶ点・LAS と CSV と ASCII グリッドの書き出し。開いている点群の並びは `src/app/formats/points/point-kernels.ts` の withPts が部品に置いたまま使い回す。JS の String・toFixed(3) の文字は jsnum.rs)・【追加 0.9851】DWG のオブジェクトの読みの第 1 段 (dwg_bits.rs が DwgBitReader と同じ決まりのビット読み、dwg_obj.rs がオブジェクトの始まり (型・大きさ・文字の流れ・ハンドルの流れ・自分のハンドル・EED)・図形の共通の見出し・共通のハンドルを読む。呼ぶ所は `src/cad-engine/dwg-kernel.ts`。前の TypeScript は tests/unit/ref/dwg-ts/ に凍結)・【追加 0.9871】DWG の図形ごとの本体の読み (dwg_ent.rs。dwg_ent_body に図形の型を渡し、読んだ数を返す。段ごとに 1〜2 種ずつ足す。0.9871 は LINE・POINT、0.9872 は CIRCLE・ARC、0.9873 は SOLID・TRACE・ELLIPSE、0.9921 は LWPOLYLINE、0.9922 は POLYLINE_2D・3D と頂点、0.9923 は PFACE・MESH・3DFACE、0.9924 は TEXT・ATTRIB・ATTDEF (文字の流れも使う dwg_ent_body_s。文字にするのは JS)、0.9925 は INSERT・MINSERT・表の先頭、0.9981 は VIEWPORT、0.10601 は MTEXT、0.10641 は RAY・XLINE・TOLERANCE、0.10642 は SPLINE・HELIX、0.10661 は DIMENSION、0.10662 は LEADER・MLINE、0.10721 は MULTILEADER、0.10722 は HATCH、0.10723 は MPOLYGON、0.10761 は IMAGE・WIPEOUT・下敷き、0.10762 は MESH・SHAPE、0.10763 は OLE の枠、0.10801 は円弧に沿う文字、0.10802 は地理位置の印)) を集めたもの (crate を使わない)。【追加 0.10741】図面の 1 コマの描く手順 (画面の外を省き、線の太さ・破線・色・形を画面の座標の命令の束にする) は `cad_draw.rs`、命令を canvas に流すのは `src/app/formats/cad/cad-draw-kernel.ts`。【変更 0.10791】縮小画像と印刷 (SVG に書く) も同じ命令の束で描く (印刷の「すべて細線」は cad_draw_begin の 17 番目の値)。【追加 0.10742】線・円・円弧・折れ線・塗りを GPU (WebGL2) に送るかけらの並びは `cad_gl.rs`、GPU で描く再生器 (シェーダー) は `src/app/formats/cad/cad-gl.ts` (設定「図面の描き方」で canvas にもできる)。【追加 0.10743】WebGPU の再生器は `src/app/formats/cad/cad-gpu.ts` (同じかけらの並びを同じ式の WGSL で描く。線の太さ・破線の式を直すときは cad-gl.ts と両方)。呼ぶ所は `src/common/kernels.ts` (`withKernels`)。pack は gzip にせず base64 だけで `src/vendor/kernels/` に置き、HTML に 1 回だけ埋め込む (`id="qd-kernels-pack"`、0.1601 から)。CAD・TIFF の Worker には本体が組み立てた部品を仕事の知らせと一緒に渡す。単体試験は `tests/unit/setup-kernels.ts` が渡す。移す前の TypeScript は `tests/unit/ref/` に凍結し、`tests/unit/wasm-kernels-*.test.ts` が同じ結果かを比べる |

### `src/app/` の中身

0.999 から区分けのフォルダーに置く (docs/naming.md)。`base/` 土台 (状態・設定・ファイルの記録)、`shell/` 画面の枠と操作、`delivery/` 成果品として扱う所、`formats/<形式>/` 形式ごとの表示。読み込みの順は `index.ts` の export の順。0.997 までの番号付きの名前は `docs/renames.tsv` で引く。

| ファイル | 中身 |
|---|---|
| base/prelude | ページの部品を引く (pageEl・must)、トースト、文字の置き換え。画面の部品を import しない |
| base/view-prefs | 表示の色 (ViewTheme)、ホイールの向き、ツールバーの大きさ、JWW の線の色 (JwwColor。0.758 から。⚙ の「JWW の線の色」で印刷向けと jw_cad の画面の色を切り替える)。0.444 から (0.443 までは 00-prelude) |
| base/view-turn | 表示の欄ごと 90 度ずつ回す (ViewTurn)。写真・図面・PDF (PDFium) 以外の 2D の表示 (Word・Excel・文字・EPUB・動画・標準PDF・LandXML の図など) を CSS で回し、指・マウスの位置を回す前の向きに直す (local・vec)。0.2221 から |
| formats/cad/cad-renderer | CAD の描画 (CadRenderer)、CAD 解析の Worker |
| formats/cad/cad-grid | 図形の格子の索引 (CadGrid)。拡大したとき画面にかかる図形だけを調べる。0.1169 から |
| formats/cad/cad-frames | 図面に並んだ図枠を見つける (findFrames。ezpzfile-cad の frames.ts の書き直し)。操作盤の「図枠」と印刷の「図枠ごと」。0.1170 から |
| base/file-rec | 読み込んだファイルの一覧の型 (FileRec・ScanFile・ThumbTask)、fileOf。0.408 から |
| base/app-state | 状態 (AppState)、Blob URL の記録。ほかの部品は読まない (0.408 から) |
| shell/thumbnails | サムネイル (TIFF・テキスト・Markdown・Office) |
| shell/thumb-extra | 【0.2241 から】縮小画像の無かった形式の縮小画像 (3D の形・点群・音声・書庫・dbf・地図の図形・グリッド)。3D の形は STEP・3D メッシュの Worker の中で `src/common/geom-thumb` が画素に描く。重いものは thumbnails の `ThumbSideLane` (別の列) で作る |
| formats/text/mail-view | メール (.eml)・保存した Web ページ (.mht) の整形表示 (MailView)。読み取りは common/mime。0.2951 から |
| formats/text/md-render | Markdown を HTML にする (MdRender)。主表示と縮小画像が使う。0.443 から |
| delivery/record-table | 管理項目一覧表、フォルダの一覧の HTML |
| formats/pdf/pdf-view | PDF の表示 (PdfPane・PdfDisplay) |
| shell/preview-strategies | 表示の振り分け (PreviewStrategies) |
| shell/unsupported | 「表示できません」の案内 (showUnsupported)。0.445 から (0.444 までは 06-preview) |
| shell/archive-view | 書庫 (フォルダの中の ZIP) の目次を出す差し込み口 (ArchiveView)。delivery/zip-in-folder が中身を入れる。0.1011 で shell/unsupported から分けた |
| formats/cad/cad-empty | 図形の無い図面の案内 (CadEmpty)。0.1011 で shell/unsupported から分けた |
| formats/cad/cad-big | 50 MB を超える図面の案内と「開く」(BigCad)。押したら 1 GB まで読む。0.1761 から。0.2871 から中身は shell/big-file |
| shell/password-prompt | 【0.7551 から】合言葉を聞く画面 (promptPassword)。合言葉つきの ZIP (delivery/zip-password) と OpenDocument (formats/office/office-view) で使う |
| shell/big-file | 大きなファイルの案内と「開く」(BigFile)。図面 (50 MB)・TIFF (100 MB)・Office (300 MB) を超えるものは押してから読む (上限 1 GB)。押したファイルの中身は limitOf で深い所 (TIFF の復号の入口) も上限を引く。0.2871 から |
| base/big-limit | 「開く」を押したかで変わる上限 (bigLimitOf)。押したファイルの中身を覚える所。TIFF の判定・復号の入口が画面の部品を読まずに引く。0.2871 から |
| formats/cad/cad-loading | 図面を読んでいる間の待ちの表示 (CadLoading。段階・割合・中止)。0.1762 から |
| formats/office/ooxml-lib | Office の外部ライブラリの読み込み役 (OoxmlLib)。0.409 から |
| formats/office/office-view | Office・一太郎の表示 (OfficeView)、シートの切り替え。0.409 から |
| formats/text/html-page | HTML をページの形で安全に見る (HtmlPage。EPUB の本文の組み立てを使う)。0.3391 から |
| formats/text/text-view | テキストの表示 (TextView)。0.409 から |
| delivery/ref-strip | 関連の帯 (写真と参考図)。写真・参考図は RefStrip.open (shell/start が showPreview を渡す) で開く |
| delivery/ref-index | 参考図の対応づけ (逆引きの索引・鍵・成果品の根)。0.1008 で shell/navigation から移した |
| shell/show-preview | プレビューの入口 (showPreview)。0.410 から |
| delivery/folder-scan | フォルダの読み込み、管理 XML の読み取り |
| delivery/class-tree | 分類表示のツリー |
| formats/image/tiff-queue | TIFF の Worker と復号の呼び出し |
| delivery/file-kinds | 拡張子の分類 (FileTypeConfig)、文字コードを見分けて読む (見分けは common/text-encoding)、管理 XML の記録から項目を拾う |
| shell/navigation | ← → の移動先 (ファイル送りの範囲・押しっぱなしの送り方) |
| shell/tree-view | 左のツリー (TreeView) |
| formats/pdf/pdf-meta | 標準 PDF の窓口 (NativePdf)、PDF の属性 (PdfMetadata)。0.450 から (0.449 までは 14-pdf-meta-auth) |
| delivery/photo-auth | 写真 1 枚の信憑性確認・改ざん検知 (PhotoAuth)。0.450 から |
| delivery/auth-list | 信憑性確認の一覧 (AuthList)。0.450 から |
| delivery/tree-auth | ツリーの信憑性確認の印 (TreeAuth)。0.450 から |
| shell/file-info | 属性の表示 (FileInfo) |
| formats/image/exif・svgz・svg-layers | EXIF・SVGZ の展開・SVG のレイヤ。0.450 から (0.449 までは 15-file-info)。【0.9471 から】EXIF の読み・名前・表示の文字は rust/kernels の exif.rs (common/exif-kernels)。ここはファイルから読む所だけ |
| shell/layer-page-bars | レイヤの欄、ページ送り (PageBar・TIFF・CAD のシート) |
| shell/gallery | 画像の拡大縮小 (ImageView)、一覧 (Gallery) |
| shell/history-nav | 移動のボタンの状態、履歴の ← → のボタン、表示の操作 (ViewCmd) |
| shell/status-bar | 下の状態表示 (StatusBar)。0.451 から (0.450 までは 18-nav-status) |
| shell/toolbar | ツールバーの配線、ツールチップ、ヘルプの表示 |
| shell/touch-ui | 初期化、タッチ操作の画面 (TouchUi) |
| shell/print | 印刷 (PrintUi・CadPrint) |
| shell/dynamic-clicks | クリックのまとめ受け |
| shell/start | 起動時に動かす文 (init の呼び出し・イベントの登録・EDelivViewer の公開)。0.298 で各ファイルから集めた。起動時の処理はここに足す |
| formats/data/data-tree | JSON・YAML・XML の木の表示 (DataTree。TextView の「整形」)、XML をツリーに出す設定 (XmlInTree)。0.390 から。YAML の読み取りは formats/data/yaml-kernels (rust/kernels の yaml.rs、saphyr-parser。0.9931 から。0.9925 までは js-yaml) |
| shell/dir-picker | フォルダを選ぶ画面 (showDirectoryPicker) が管理者の設定などで止められているかを覚え、その後は input で選ばせる (DirPicker)。0.1014 から |
| shell/gl-note | WebGL2 (画面の描画部品) が使えないとき・描いている途中で止まったときの知らせと「読み直す」を、点群・LandXML・グリッド・Shapefile・IFC・STEP でそろえる (GlNote)。0.1017 から |
| shell/dataset-reset | 別のフォルダを読み込む前の後片付け (resetAppState)。0.408 で 02-app-state から移した。画面の部品を片付けるので 0.1012 で base/ から shell/ へ |
| formats/geo/plane-coords | 平面直角座標 (JGD2011 の第 I〜XIX 系) ⇄ 緯度経度の変換 (PlaneCoords)。LandXML の図を地図に重ねるために使う。0.484 から |
| formats/landxml/landxml-gl | LandXML の面を WebGL2 で描く部品 (TinGl・Gl3d の 3D の回転表示・MapOverlay の地図への重ね描き)。0.484 から |
| delivery/zip-open | ZIP の納品物を開く (ZipOpen)。目次を読んで 1 件ずつ展開し、フォルダと同じ形で読み込みへ渡す。0.537 から |
| formats/ifc/ifc-read・formats/ifc/ifc-view | IFC の読み取り (流し読み。形状の行は持たない) と、階層の木・属性・3D の並び (IfcView。TextView の「3D・階層」)。0.543 から |
| formats/ifc/ifc-geom・formats/ifc/ifc-gl | IFC の形状の取り出し (web-ifc の wasm。IFC を開いたときに初めて起こす) と、その 3D (IfcGl。Gl3d を継ぐ。選択の光り・クリックで選ぶ)。同梱の作り方は `tools/webifc-pack.mjs`。煙試験は `tests/regress/ifc-geom-smoke.mjs`。0.590 から |
| formats/ifc/ifc-geom-run・formats/ifc/ifc-geom-worker | IFC の形状の取り出しを Worker で回す本体側 (同梱の部品の展開・Worker との受け渡し・使えないときは本体で) と、その Worker。0.3981 から |
| formats/ifc/mesh-tools・formats/ifc/mesh-tools-worker・formats/ifc/gl-lines | 3D の切り口 (線・ふた)・押した面を Rust (rust/kernels/src/mesh_cut.rs) で求める本体側と Worker、太い線を画面の四角で描く部品 (GlLines)。IfcGl が使う。煙試験は `tests/regress/ifc-cap-smoke.mjs`。0.10812 から |
| formats/geotech/soil-table | 土質試験結果一覧表データ (SOILTESTLIST)・データシート交換用データの表 (SoilTable。TextView の「表」)。0.543 から |
| formats/geotech/boring-draw | ボーリング交換用データ (BEDnnnn.XML) の柱状図 (BoringDraw。TextView の「柱状図」)。深度を縦軸に地層・N値・観察記事などを SVG で描く。0.526 から |
| formats/landxml/landxml-draw | LandXML の図 (LandXmlDraw。TextView の「図」)。平面・縦断・横断を SVG で描く。ネットに繋がず部品も増やさない。数百 MB の LandXML は流し読みして WebGL2 で面を描く (0.482)。0.480 から |
| formats/media/video-view | 動画の再生 (VideoView)、一覧の縮小画像。ブラウザー標準の video 要素。0.525 から |
| formats/pdf/pdf-3d | 3D PDF の案内 (Pdf3d)。0.575 から |
| formats/cad/sxf-raster | SXF のラスタの本体 (SxfRasterView)。探す・復号する・縮めて持つ。描くのは formats/cad/cad-renderer の _drawRasters。0.576 から。0.1031 から JWW の画像 (^@BM・同梱画像) も |
| formats/cad/jww-info | JWW の読み取りで分かったこと (文字コードなど) を属性の欄に出す (JwwInfo)。0.1032 から |
| formats/cad/jww-25d-view | Jw_cad の 2.5D の立体の線を見る (操作盤の「立体」、Jww25dView・Jww25dGl。#view-shp3d を借りる)。0.4303 から |
| formats/cad/dwg-info | DWG の図面のプロパティ・保存したアプリ・単位を属性の欄に出す (DwgInfo)。0.1215 から |
| formats/cad/sxf-saf | SXF の属性ファイル SAF (SxfSaf)。属性の欄の行と、SAF に書かれたラスタの結び付け。0.575 から |
| formats/image/jxl-jxr | JPEG XL・JPEG XR の表示 (JxlJxr)。中身の先頭で見分け (TIFF より先)、同梱の wasm (rust/jxl の jxl-oxide・@kreijstal/jxrlib-wasm) で復号して BMP か PNG にする。部品の作り方は `tools/jxl-jxr-pack.mjs`、試験は `tests/unit/jxl-jxr.test.ts` (見本は `tests/fixtures/jxl-jxr-make.py`)。0.736 から |
| formats/image/jxl-worker | JPEG XL を復号する Worker (入口 `src/entry/tiff-main.ts` が window.QdJxlWorker に載せ、jxl-jxr が使う)。0.2161 から。0.2141 までは本体のスレッドで復号していた |
| shell/tree-sort | 左ツリーのファイルの並べ替えの部品 (画面を触らない)。管理 XML の種類の見分け (XML_PROFILES: 写真・打合せ簿・図面・その他資料・施工計画書)、記載の位置・管理番号・日付の取り出し、同じフォルダの直下のファイルだけを並べた表示の木 (sortFolderFileChildren)。試験は `tests/unit/tree-sort.test.ts`。0.768 から |
| shell/file-order | 左ツリーの「ファイルの順序」(FileOrder)。選択欄・開いたときの並べ方 (管理番号があれば管理番号順、無ければ実ファイル名順。0.950 から保存しない。0.951 で表題（図面名）順を追加)・使えない並べ方の扱い・写真の EXIF の撮影時刻。ツリーの組み直しは delivery/class-tree の TreeMode.reorder。試験は `tests/unit/tree-sort-state.test.ts`。0.768 から |
| formats/geo/geo-map | GeoJSON・KML・GML を地図に描く (GeoMap。TextView の「地図」)。インターネットに繋がっているときだけ。地図の部品は同梱の Leaflet、背景は国土地理院の地理院タイル。0.476 から |
| base/busy | 長い処理の待ちの表示を 1 つの型にそろえる (Busy)。0.864 から |
| base/read-log | 読み取り結果の記録 (ReadLog。表示の欄の注記・読み飛ばし・読めなかったファイル)。画面の部品を読まない。0.861 から |
| base/view-mode | 操作のモード (図面・写真か文書か) の判定 (ViewMode)。0.514 から |
| shell/read-log-view | 読み取り結果の一覧 (下の状態表示の「読み取り結果 n」から開く重ね窓)。0.861 から |
| shell/image-hold | 次の写真を描けるまで前の写真を残す (ImageHold)。0.461 から |
| shell/photo-ahead | ← → で写真を送るとき、隣の写真を先に展開しておく (PhotoAhead。隣は shell/navigation の peekNeighborIndex)。0.2101 から |
| shell/panel-place | 操作盤・属性・レイヤ・3D 点群の操作を、ドラッグで 6 か所に動かす (PanelPlace)。0.926 から |
| shell/recent-open | 起動画面の「最近開いた成果品」(RecentOpen。記録は common/recent-store)。0.929 から |
| delivery/xml-in-tree | XML をツリーに出す設定 (XmlInTree) と、ツリーで隠す管理ファイルの判定 (isTreeManagementXml)。0.558 から |
| delivery/zip-in-folder・delivery/zip-children | フォルダの中の書庫 (ZIP・LZH・tar・gz) を開く (ZipInFolder) と、そのうち画面に触らない部分 (広げた中身から記録とツリーの行を作る)。0.954 から |
| delivery/file-hash | ファイルの SHA-256 (属性の「サイズ」の下に、裏で計算して出す)。0.841 から。512 MB を超えるものは流し読み (common/sha256-wasm。【変更 0.1631】計算の芯 rust/kernels の sha256_*) |
| delivery/format-id・delivery/format-summary | 形式の判定 (中身の先頭から) と、成果品を開いた後のフォルダの形式の集計。0.842・0.867 から |
| delivery/spec-check-view | 簡易整合確認の画面 (判定は common/spec-check)。0.963 から |
| delivery/photo-album-print | 工事写真台帳の印刷 (組み方は common/photo-album)。0.965 から |
| delivery/extract-files | 検査用の書類を抜き出す (検査の印の一覧・本文で探した結果のファイルを、フォルダの形のまま ZIP に。名前と一覧は common/extract-pack、ZIP は common/zip-write)。0.3471 から |
| delivery/delivery-compare | 2 つの納品の比べ合わせ (違いの求め方は common/delivery-diff)。0.993 から |
| formats/cad/cad-worker-pool | 図面の解析の Worker の起こし方・使い回し・取り消しと、届いた図面の復元。0.379 から |
| formats/data/data-read・data-state・data-rows・data-open・data-search・data-show | JSON・YAML・XML の木の読み取り (画面を作らない)・状態・行・枝の開閉・検索・画面の組み立て (窓口は formats/data/data-tree)。0.559〜0.561 から |
| formats/landxml/landxml-summary | LandXML の要約 (LandXml)。ほかのファイルを読まない。0.558 から |
| formats/geo/shapefile-view | ESRI Shapefile の表示 (ShpView・Dbf・Prj・ShpEncoding。読み取りは cad-engine/shapefile)。0.947 から |
| formats/geo/geo-overlay | 写真地図 (ワールドファイル・GeoTIFF) とシェープファイルなどを国土地理院の地図に重ねる (GeoOverlay)。0.955 から |
| formats/geo/sima-view | SIMA の表示 (SimaView。読み取りは cad-engine/sima)。0.956 から |
| formats/geo/dm-view | 数値地形図データ (DM) の表示 (DmView。読み取りは cad-engine/dm)。0.957 から |
| formats/geo/geo-pick | 地図の図形 (DM・Shapefile・SIMA) を押して選ぶときの小道具 (押したことを拾う・レイヤの表示・選んだ印の描き方)。0.1733 から |
| formats/geo/cad-geo | 地理的位置 (GEODATA) の付いた DWG・DXF の座標を緯度経度に直す (CadGeo。座標系の定義の見分け・図面の線を集める)。地図に重ねるのは geo-overlay。読み取りは cad-engine/geodata。0.1183 から |
| formats/geo/grid-read・formats/geo/grid-view | グリッドデータの読み取り (GridRead) と、段彩の図・3D (GridView)。0.958 から |
| formats/image/image-entry | 画像を表示する一か所の入口 (ImageEntry)。0.802 から |
| formats/image/native-img・native-img-samples | ブラウザが表示できる画像形式はブラウザに任せ、できない形式は自前で出す振り分け (NativeImg) と、その確かめの見本。0.802 から |
| formats/image/jpx | JPEG 2000 の表示 (Jpx。PDFium に包んで描く)。0.606 から |
| formats/image/tiff-pager | TIFF の多ページのページ送り (TiffPager・TiffPageSource)。0.1007 で shell/layer-page-bars から移した |
| formats/media/audio-view | 音声の再生 (AudioView)。0.740 から |
| formats/media/audio-tags | 音声の方式 (周波数・チャンネル・ビット) と中に書かれた題名・録音の日時など (WAV の LIST INFO・bext、MP3 の ID3v2・ID3v1、FLAC の Vorbis コメント) を読む所 (AudioTags。「ファイルの情報」に出す)。0.6072 から |
| formats/media/wav-adpcm | ADPCM の WAV (IMA ADPCM・Microsoft ADPCM) を 16 ビットの PCM に直して再生する所。IMA ADPCM の 1 塊は AVI と共通。0.3111 から |
| formats/pdf/pdf-facts | PDF の簡易な確かめ (PDF/A の申告・版・暗号化・フォントの埋め込み・外を参照する動作)。0.843 から (0.9462 から 1 ページ目の大きさは rust/kernels の pdf_page_size) |
| formats/pdf/pdf-facts-scan | PDF の簡易な確かめの、ファイルを読んで文字を探す所 (画面の部品を使わない。本体と Worker の両方から)。0.3781 から (0.9461 から文字探しは rust/kernels の pdf_facts) |
| formats/pdf/pdf-facts-worker | PDF の簡易な確かめを本体の外で行う Worker。0.3781 から (0.9461 から本体が組み立てた計算の部品を受け取る) |
| formats/points/point-read・point-view・point-map | 3D 点群の読み取り (LAS・LAZ・XYZ・PLY・PCD)、WebGL2 の表示、国土地理院の地図への重ね。0.503・0.521 から |
| formats/step/step-read・formats/step/step-view | STEP・IGES・BREP の読み取りの本体側 (形にするのは src/occt/worker.ts の occt-import-js) と、3D・部品の木 (StepView)。0.756 から。0.1168 から 3D メッシュ (glTF・OBJ・STL・FBX・3DS。読み取りは src/mesh、ezpzfile-cad の写し) も。0.6073 から面のある PLY も (src/mesh/ply は自前。拡張子の振り分けは点群のままで、点群の画面の「面 (3D)」から開き「点群に戻る」で戻る。煙試験は `tests/regress/ply-mesh-smoke.mjs`) |
| formats/step/mesh-side | 3D メッシュの関係ファイル (OBJ の .mtl・glTF の .bin) を同じフォルダから探して読む。0.1168 から。0.2062 から貼る画像も名前で探す (meshTextureFile) |
| formats/step/mesh-texture | 3D メッシュ (glTF・GLB・OBJ) に貼る画像 (テクスチャー) を読み、縮めて IfcGl に渡す。0.2062 から |
| delivery/inspect-store・delivery/inspect-panel | 検査の印とひとこと: 印の置き場とツリーの印 (InspectStore) と、その画面 (InspectPanel。CSV の書き出し・読み戻し・印刷)。印の CSV の形は common/inspect-marks。0.1063 から |
| delivery/zip-password | 暗号化した ZIP を開くときに合言葉を聞く (解くのは common/zip-crypto)。0.1118 から |
| delivery/chalkboard-view | 写真の小黒板の記入内容を属性パネルに出す (読み取りは common/chalkboard)。0.1070 から |
| delivery/fulltext-search | 本文で探す (FullText。PDF・Word・Excel・PowerPoint・文字・EPUB。文字の拾い方は common/fulltext・common/office-diff)。0.1069 から |
| delivery/catalog-print | 成果品の目録 (総括表) の印刷 (組み方は common/delivery-catalog)。0.1067 から |
| delivery/delivery-map | 成果品の地図 (管理ファイルの境界座標と写真の GPS。求め方は common/delivery-geo)。0.1066 から |
| shell/second-window | 別の窓に写真・PDF を出す (SecondWindow)。0.1068 から |
| formats/office/doc-fallback・formats/office/ppt-fallback | .doc の 3 番目の予備 (@file-viewer/doc) と .ppt の予備 (0.10758 から自前の rust/ppt だけ。0.10757 までは @file-viewer/ppt・@web-ppt/core)。0.1082・0.1085 から |
| formats/office/ppt-wasm | .ppt の予備の読み取りの自前の Rust/WebAssembly (rust/ppt) を呼ぶ所。0.10751 から段を踏んで作り、0.10758 で 2 つの予備 (@file-viewer/ppt・@web-ppt/core) と置き換えた。物差しは tools/ppt-yardstick.mjs |
| formats/media/ffmpeg・ffmpeg-remux・ffmpeg-worker | 【追加 0.10771】FFmpeg の部品 (rust/ffmpeg、FFmpeg 9.1 の一部を wasi-sdk で WebAssembly にしたもの) を使う所。ffmpeg は部品の組み立てと Worker の起こし方・再生できる音の調べ、ffmpeg-remux は MPEG-TS・MP4 を MP4 に詰め替える芯 (映像は写し、再生できない音は FFmpeg が PCM にしてブラウザーの AudioEncoder で AAC・Opus にする。画面に触らない)、ffmpeg-worker はその Worker (FileReaderSync で読む) |
| formats/media/ts-remux・formats/media/avi | AVCHD (.mts・.m2ts) を MP4 に詰め替える所 (【変更 0.10771】FFmpeg の部品で。0.10770 までは mediabunny) と、AVI (Motion JPEG) を MP4 に作り直す所 (【変更 0.10772】映像・音はブラウザーの符号化、まとめは formats/media/mp4-writer。0.10771 までは mediabunny)、再生できない動画の中の方式の名前 (0.3112 から MP4・3GP の標本の記述も読む)。0.1117・0.1121 から |
| formats/media/mp4-writer | 【追加 0.10772】作り直した動画を MP4 にまとめる所 (VideoEncoder・AudioEncoder の出力を FFmpeg の部品で MP4 に書く。音は FFmpeg の swresample で 48 kHz に)。AVI・MPEG-1・MPEG-2 が使う。0.10771 までは mediabunny |
| formats/media/mpeg-kind・formats/media/mpeg1 | MPEG のプログラムストリームと MPEG-1・MPEG-2 の見分け、MPEG-1 (.mpg) を pl_mpeg (WebAssembly) で読んで MP4 に作り直す所。0.1713 から |
| formats/media/mpeg-ps・formats/media/mpeg2 | MPEG のプログラムストリームを映像と音 (MP2・AC-3・LPCM) に分ける所、MPEG-2 (.mpg・.vob・.m2v) を libmpeg2 (WebAssembly) で読んで MP4 に作り直す所。0.3461 から。0.3931 から映像が MPEG-2 の MPEG-TS (.mts・.m2ts。音は MP2・AC-3・AAC) と頭が切れたプログラムストリームも (TS の番組の表は mpeg-kind)。【変更 0.9381】分ける所は rust/kernels の demux.rs (mpeg-ps は持ち越しと sink への受け渡し) |
| formats/image/jpeg-fallback・formats/image/jpx-reduce | ブラウザが描けない JPEG の予備 (libjpeg-turbo の復号を写した jpeg-decode。0.1503 から TypeScript、0.1599 から rust/kernels の Rust) と、大きな JPEG 2000 を縮めて復号する所 (OpenJPEG)。0.1122・0.1123 から |
| formats/image/photo-pair | 写真を 2 枚並べて比べる・明るさとコントラスト (PhotoPair)。0.1065 から |
| shell/side-pin | 今の表示 (図面・PDF・写真) を左に残し、書類と図面を並べて見る (SidePin)。0.3344 から |
| formats/pdf/pdf-attach | PDF に添付されたファイルの一覧と取り出し (PdfAttach)。0.3341 から |
| formats/cad/cad-style-filter | 図面を色・線種で絞って表示する (CadStyleFilter)。0.3343 から |
| formats/cad/cad-diff | 図面の新旧を重ねて比べる: 図形の鍵と差 (diffEntities)。0.3345 から |
| formats/cad/cad-diff-view | 重ね比べの操作盤のボタンと帯 (CadDiffView)。0.3345 から |
| formats/points/point-style・point-measure・point-profile・point-compare・point-compare-panel・point-crop・point-grid | 点群の見やすさ・測定・断面図・面や点群どうしの比べ合わせと土量 (計算と欄)・切り出しと書き出し・格子にする所。0.1071〜0.1077・0.1142 から |
| formats/cad/sxf-archive | SFZ・P2Z の中の属性ファイル (SAF)・ラスタを探して取り出す。0.1097 から |
| formats/cad/cad-tools | 図面で測る・図面の中の文字を探す・SXF の属性を押して出す (計算は cad-engine/cad-measure・cad-engine/sxf-attr-pick)。0.1064 から |
| formats/ifc/ifc-reserve | web-ifc で形が取れなかった IFC の物を IfcOpenShell で取り直す本体側 (Worker は src/ios)。0.1128 から |
| formats/ebook/epub-read・formats/ebook/epub-view | EPUB の読み取り (EpubBook) と表示 (EpubView。本文は影の木の中)。0.1140 から |
| formats/xdw/xdw-read・formats/xdw/xdw-paint・formats/xdw/xdw-view | DocuWorks の文書・バインダーの読み取り (rust/xdw の wasm、EZPZ File XDW の ezpzxdw-core)、ページの絵を canvas に描く所 (EZPZ File XDW のエディタから写した)、1 ページずつ絵にして画像と同じく出すページ送り (XdwPager)。0.2662 から |
| formats/pdf/pdf-outline・formats/pdf/pdf-find | PDF のしおり (目次) と、本文で探したときに見つけた文字の印。0.1061・0.1069 から |

`src/manifest.json` は、つなぐ順番。ファイルを足すときはここにも足す。

### 0.1013 から足した読み取りの部品 (`src/cad-engine/`・`src/office-core/`・`src/common/`)

【追加 0.1151】上の「どこを直すか」の表の括弧の中に無いもの。

| ファイル | 中身 |
|---|---|
| cad-engine/cad-measure・cad-engine/sxf-attr-pick | 図面で測る・文字を探す計算と、SXF の属性の付いた図形を押した所から探す所。0.1064・0.1100 から |
| cad-engine/sxf-geodetic | SXF の測地座標系の部分図。0.1098 から |
| office-core/ansi-codepage | Windows のコードページの番号から文字の読み方を決める。0.1083 から |
| office-core/xls-crypt | .xls の暗号化 (XOR・RC4・RC4 CryptoAPI) を既定のパスワードで解く。0.1081 から |
| office-core/flat-opc・office-core/wordml・office-core/xmlss | Office の XML 形式 (フラット XML・Word 2003 の XML 文書・XML スプレッドシート 2003) を読む。0.1136〜0.1138 から |
| office-core/flat-odf | 1 つの XML の OpenDocument (.fodt・.fods・.fodp) を ZIP の OpenDocument に組み直して表示用ライブラリへ渡す。0.3381 から。odg・odm を odp・odt の形にするのは 0.3382 から |
| office-core/odf-lib-numfmt | 表示用ライブラリで開く ODS の表示形式 (漢数字・元号の略記・日本語の午前/午後) を内蔵の読み取りの書式記号の印にして渡し、描き手の書式の計算の口 (lib-patches の ooxml-numfmt-hook) で内蔵の計算で出す。0.3491 から |
| office-core/omml | Word の数式 (OMML) を MathML にする。0.1120 から |
| office-core/jtd-figure | 一太郎の図形を SVG にする。0.1023 から |
| common/zip-crypto・common/inflate64 | 暗号化した ZIP (ZipCrypto・WinZip の AES) を解く所と、Deflate64 の展開。0.1118 から (0.1591・0.1593 から計算は rust/kernels) |
| common/fulltext・common/office-diff | 本文で探すときの文字の拾い方・比べ方と、2 つの納品の PDF・Word・Excel の違いを文にする所。0.1069・0.1046 から |
| common/jxl-core | JPEG XL の部品 (rust/jxl) で 1 枚を復号する所 (本体の jxl-jxr・JPEG XL の Worker・TIFF の Worker が分け合う。DOM を使わない)。0.2161 から (0.8521 で src/app/formats/image から移した) |
| common/gl-common | WebGL2 の小物 (シェーダを組む compileGlProgram・4×4 の行列・色の文字の読み rgba)。3D (landxml-gl・ifc-gl) と 2D の図面の GPU の描き方 (cad-gl) が共に使う。0.10814 から |
| common/inspect-marks | 検査の印の形・CSV の書き出しと読み戻し。0.1063 から |
| common/csv | 書き出す CSV のセル (csvCell・csvGuard・csvUnguard)。Excel が式として動かさないよう、半角・全角の = + - などで始まる値の頭に ' を付ける。0.1281 から |
| common/photo-check・common/chalkboard | 写真の確かめ (Exif の撮影日・画素数・同じ中身) と、小黒板の記入内容 (XMP) の読み取り。0.1062・0.1070 から |
| common/delivery-catalog・common/delivery-geo・common/lg-codes | 成果品の目録・地図 (境界座標・GPS) の画面に触らない部分と、地方公共団体コードの表。0.1066・0.1067 から |

## まとめて確かめる (npm run verify)

```
npm run verify                                    # 型の検査・import の向き・単体試験・組み立て・回帰試験・煙試験
npm run verify -- --base tests/regress/out/0NNN   # 回帰試験の画面を前の版の結果と比べる (起動画面 start だけの違いは通す)
npm run verify -- --quick                         # ブラウザを使わないものだけ (回帰試験と煙試験を飛ばす)
```

- ブラウザを使う試験は Microsoft Edge で走る。Edge の無い所 (Linux など) では、環境変数 `QD_BROWSER` に Chromium の実行ファイルの場所を書く (0.1012 から `tests/regress` の台本はすべてこれを見る)。
- どれかが通らなければ、最後の「まとめ」に NG と出て 1 で終わる。通ってから `npm run release` で版の HTML を出す。
- 回帰試験の画面は `tests/regress/out/verify/` に撮る。版を出した後は、いつもどおり版の HTML でも `npm run regress` を走らせて基準を残す。

## そのほかの道具

```
node tests/regress/smoke.mjs <HTML>  # 操作の煙試験 (ボタン・キーを一通り押して、ページのエラーが出ないか)
node tests/regress/styles-compare.mjs <前の HTML> <新しい HTML>  # 13 の場面の全要素の計算後のスタイルを比べる (CSS を直したとき)
node tools/css-dedupe.mjs src/styles/<ファイル>.css [--dry]  # 同じセレクタの重複を、見た目を変えずにまとめる
npm run deps             # import の向きを確かめる (tools/deps-check.mjs。0.440 から)。決まりに反するもの・新しい回り込みがあれば止まる
                         #   回り込みを減らしたら node tools/deps-check.mjs --update で基準 (tools/deps-baseline.json) を減らす
npm run typecheck        # TypeScript で型を検査する (コードは変えない。--list で全件を src/ の行で出す)
                         #   つないで使う所 (app・office-core など) と、tsconfig.json のモジュール (cad-engine など) の両方
npm run check:vite       # Vite の出力が src/ をつないだものとバイト単位で同じか確かめる
npm run build            # Vite を通さずに src/ をつないで dist/Qolede.html を作る
node tools/rename-apply.mjs 0NNN [--dry]   # 名前の整理: docs/renames.tsv の 0.NNN のファイルの行を当てる (0.997 から。決まりと手順は docs/naming.md)
node tools/rename-check.mjs <前の版の参照> # 名前の整理: 前の版の出力を対応表で置き換えると、今の出力とバイト単位で同じか
TS_API=<typescript 5> node tools/rename-ids.mjs 0NNN   # 名前の整理: 対応表の 0.NNN の識別子の行を TypeScript の名前の変更で当てる (0.1002 から)
npm run check -- <HTML>  # src/ をつないだものが、ある版の HTML とバイト単位で同じか確かめる
npm run dev              # 開発サーバ (http://localhost:5173 をブラウザで開く)。下の「画面を見ながら直す」
npm run split -- <HTML>  # 版の HTML を src/ に切り分け直す。誰かが HTML を直接直してしまったときの取り込み用
                         #   (CSS は 1 つの app.css に戻るので、docs/css.md の区切りで分け直す)
```

## 画面を見ながら直す (開発サーバー)

```
npm run dev              # 開発サーバーを起こし、ブラウザで http://localhost:5173/ を開く (止めるのは Ctrl+C)
```

- `src/` の中のファイルを保存すると、開いているページが自動で読み込み直される (TypeScript・CSS・HTML の断片のどれでも)。
- 見本のフォルダは、ページの「フォルダを開く」で選ぶ (file:// のときと同じ)。
- 開発サーバーは http で開くので、file:// で開く配布の HTML とは少しだけ違う (外への通信の止め方・Worker の起こし方)。
  直し終えたら、いつものとおり版の HTML を作って file:// で確かめる (`node tools/release.mjs` と回帰試験・煙試験)。
- 開発サーバーの煙試験: `node tests/regress/smoke.mjs http://localhost:5173/` (別の窓で `npm run dev` を起こしておく)。
  この PC の通信フィルタ (AdGuard) が http のページに差し込むものの知らせは数えない。

## 単体試験 (Vitest)

```
npm test                 # tests/unit/ の試験 (CAD の読み取り 33 件・一太郎 59 件・doc 3 件、欠けた入力 6 件、画面の側の部品 13 件、JSON・YAML・XML の木 7 件)
npx vitest run -u        # 読み取りを直して結果が変わったとき、意図どおりなら記録 (__snapshots__) を更新する
```

- 見本の図面・文書を読み、図形の種類ごとの数・範囲・本文の文字数などを記録と比べる。表示は試さない (回帰試験で見る)。
- 見本の図面・文書はリポジトリに入れていない (作者の手元の見本のフォルダーがあれば使い、無いものは飛ばす)。
- 【0.1012 から】`npm run fixtures` で `tests/fixtures/` の見本をまとめて作る (Node.js の台本すべてと、Python と部品 numpy・pillow・tifffile・imagecodecs があれば TIFF・JPEG XL/XR の見本も)。0.910 から見本はリポジトリに入れていないので、取り出したばかりの作業ツリーでは先に走らせる。走らせないと約 100 件の試験が飛ぶ。
- 【0.448 から】repo の中の小さな見本 (`tests/fixtures/`。`node tests/fixtures/make.mjs` で作る): DXF・SFC・SFZ・RTF・docx・xlsx・管理ファイル (PHOTO.XML)。
  試験は `tests/unit/fixtures.test.ts`。外の見本と違い、無ければ飛ばさずに失敗する (どの PC でも必ず走る)。
- 外の見本をいくつ試したかは、試験の名前「外の見本 (CAD): 33 件中 33 件を試した」などに出る (`npm run verify` のまとめにも出る)。
  `QD_REQUIRE_SAMPLES=1` を付けて走らせると、外の見本が欠けていれば失敗にする。
- xlsx・docx は試験用の DOM (happy-dom) では正しく読めないので含めていない。

## 回帰試験

見本 17 件 (起動画面・写真の一覧・JPG・TIFF・DXF・SFC・P21・JWW・JWC・DWG・PDF・xlsx・docx・doc・一太郎・Markdown・テキスト) を Edge で開いて画面を撮る。見本は `tests/regress/cases.json` (電子成果品ビューワーのフォルダからの位置)。

- 同じ版を 2 回走らせると全件「同じ」になることを確かめてある (0286)。0281 と比べると、起動画面 (版番号) と一太郎 (0282 の空白と字間の変更) だけが違うと出る。
- OneDrive でクラウドにしか無いファイルは読むと止まるので、20 秒で読めない見本は飛ばして結果に書く。

## Vite について

- `index.html` は入れ物で、`vite.config.js` の `qolede-assemble` が `src/manifest.json` の順につないだ HTML に差し替える。出力は `vite-plugin-singlefile` で 1 ファイルになる (縮小なし)。
- モジュールにした所 (src/cad-engine・src/tiff・src/office-core) は、Vite が束ねるときに注釈を落とす。注釈はソース (git) で読む。
- ES モジュールの入口は、HTML の断片の中の `<script type="module" src="/src/entry/…">` (0.288 から `cad-main.js`)。Vite が束ねて、その場所にインラインで入れる。
- `check:vite` (src/ をつないだものと Vite の出力のバイト比較) は、モジュールが入った 0.288 からは「違う」になる。確かめは回帰試験で行う。
- `QD_PROBE=1 npm run build:vite` で `src/entry/probe.ts` (TypeScript のモジュールから Blob の Worker を起こす下調べ) を差し込める。file:// で開いて CSP の下で動くことを確かめた (`node tests/regress/probe.mjs dist/index.html`)。
- markdown-it の中の制御文字について parse5 が「Unable to parse HTML」と警告するが、出力には影響しない。

