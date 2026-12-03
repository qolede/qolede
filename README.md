# Qolédé - Digital Deliverables Viewer

## 概要 overview

国土交通省などの電子納品要領・基準・ガイドラインなどに基づく電子成果品(電子納品物)を、円滑・迅速に簡易閲覧するビューワ。単一HTMLファイル、インストール不要、オフライン動作可能。PDF・CAD(SXF/DXF/DWG/JWW)・TIFF・Office・LandXML・IFC などに対応。

A single-file, offline, no-install viewer for Japanese public-works electronic deliverables (MLIT standards). Opens PDF, CAD, TIFF, Office, LandXML, IFC and more in the browser.

## 特徴 Features

- 単一HTMLファイル
- インストール不要
- オフライン動作可能(オンラインの場合：PDF再現性が向上する場合がある。地図表示可能。)
- 円滑・迅速な閲覧(ファイルの種類や情報量によっては、遅くなる場合がある。)
- 簡易表示・完全でない表示

## 動作環境 Requirements

- Modern Web Browser ( Microsoft Edge, Google Chrome, etc. )
- Modern JavaScript
- WebAssembly

## 対応ファイル形式 Supported Formats

- [docs/format-catalog.md](docs/format-catalog.md)
- 形式によっては、簡易対応、不完全な対応

## 免責事項 Disclaimer

本ソフトウェアは「現状のまま(現状有姿)」提供され、明示または黙示を問わず、商品性、特定の目的への適合性、および権利非侵害の保証を含むがこれらに限定されない、いかなる種類の保証もありません。本ソフトウェアの使用またはその他の扱いによって生じたあらゆる申し立て、損害、その他の責任に対して、作者または著作権保持者は一切の責任を負いません。利用はすべて自己責任で行ってください。

## 著作権と使用許諾 License

Copyright (c) 2026 Osamu Sato

ソースコードと配布物 (Releases) は https://github.com/qolede/qolede に置く。

[GNU General Public License v3.0 (GPLv3)](https://www.gnu.org/licenses/gpl-3.0.html)の下で提供する。全文はリポジトリーの [LICENSE](LICENSE)。同梱している部品の使用許諾は、起動画面下部の「ライセンス License」と `src/html/*-license*.html`・`*-note.html` にある。

## 謝辞 Attribution

AIのナビゲーションのもと、オープンソースの広大な智慧によって命を吹き込まれました。AIの手を借りて開発された本ソフトウェアですが、その土台はすべて先人たちの偉大な成果の上に成り立っています。この挑戦を可能にしてくれたすべての作者、貢献者、そしてデータ提供者の皆様に心より感謝申し上げます。

Brought to life with AI, grounded in open-source wisdom. While AI guided our hands, this software stands entirely on the shoulders of giants. Our heartfelt gratitude goes out to the creators, contributors, and data providers whose open-source work made this entire journey possible.

詳細は、起動画面下部「使用ソフトウェアと謝辞 Attribution」参照。

## Build

### 用意 (最初に 1 回)

Node.js (LTS) が入っていること。このフォルダで:

```
npm install
```

PowerShell で `node` が見つからないときは、新しい PowerShell を開き直す。

### 版を出す手順

```
npm run bump                 # 版を 1 つ上げる (両フォルダの最大の版 + 1)。割り当ての版があれば npm run bump -- 0290
                             #   src/scripts/landing.js の APP_VERSION・APP_UPDATED が変わり、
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

### どこを直すか

| 直したいもの | ファイル |
|---|---|
| 版番号・更新日 | `src/scripts/landing.js` の `APP_VERSION`・`APP_UPDATED` と `src/html/00-head-changelog.html` の `<title>` (どれも `npm run bump` が書き換える) |
| 変更履歴 | `docs/changes/0NNN.md` (版ごとに 1 ファイル。0.564 から。0.945 から HTML の冒頭には入れず、冒頭の注釈は版・著作権・使用許諾・ソースの置き場の数行だけ (`tools/assemble.mjs` の `headerLines`))。 |
| `<head>` の meta・CSP | `src/html/00-head-changelog.html` の後半 |
| 見た目 (CSS) | `src/styles/*.css` (画面の部分ごとに 8 つ。docs/css.md) |
| 起動画面の HTML | `src/html/02-start-screen.html` |
| 起動画面の版番号の表示と小さな仕掛け | `src/scripts/landing.js` |
| 本体画面の HTML (ツールバー・ツリー・表示欄など) | `src/html/04-app-screen.html` |
| 本体の動き | `src/app/` の分野ごとのファイル (下の表)。0.300 から TypeScript。ファイルごとに import / export を持つ。`index.ts` がまとめて読み、最後の `23-start.ts` が起動時の処理を動かす。入口は `src/entry/app-main.ts`。別のファイルの部品を新しく使うときは、そのファイルの先頭の import に足す |
| CAD の読み取り | `src/cad-engine/` (0.294 から TypeScript。ファイルごとに import / export を持つ。`index.ts` がまとめて出す。00-model 図形のモデル・01-post-process・02-sxf SFC・02-sxf-constants SXF の線種・色の決まり・03-p21・03-p21-text P21 の値の文字の読み方・04-sxf-hatch・05-dxf・06-dwg・06-dwg-2000 R13〜R2000・06-dwg-hatch HATCH の境界・07-sxf-zip・08-jww・09-transform)。CAD 解析の Worker は `worker.ts`、JWC の接続部は `ezjww-glue.js` (クラシックなスクリプトのまま)。本体側の入口は `src/entry/cad-main.ts` (部品を window に載せる)。型は `tsconfig.json` で検査する |
| Office・一太郎の読み取りと表示 | `src/office-core/` (0.297 から TypeScript。ファイルごとに import / export を持つ。`index.ts` がまとめて出し、本体が使う `OfficeCore` は `14-open.ts` が作る。00-prelude 共通・01-cfb・02-numfmt 数値の書式・03-xlsx・04-xls・05-dml 図形・06-sheet-view 表の表示・07-docx・08-page-flow ページ割り・09-doc・10-jtd・11-jtdx・12-jtd-read・13-jtd-layout・14-open 入口・15-rtf・16-rtf-shape RTF の図形・17-units 長さの換算・17-word-model DOC と RTF が分け合う型・19-dib DIB を BMP に)。本体側の入口は `src/entry/office-main.ts` (window.OfficeCore を作る)。別のファイルの部品を新しく使うときは、そのファイルの先頭の import に足す |
| TIFF の復号 | `src/tiff/` (0.295 から TypeScript。Vite が組み立てる Worker。`tiff-decoder.ts` が復号、`check-memory.ts` が展開前のメモリの判定、`worker.ts` が Worker の本体)。本体側の入口は `src/entry/tiff-main.ts`。【0.685 から】`tiff-pdf.ts` が TIFF を 1 ページの PDF に包み、本体の `10-tiff` が PDFium で描く (縮小画像とカラーの主表示)。試験は `tests/unit/tiff-pdf.test.ts` と、Edge で画素を比べる `tests/regress/tiff-pdf-smoke.mjs` (verify に入っている) |
| PDF の表示の起動役 | `src/pdfium/loader.ts` (0.302 からモジュール。本体の入口が先に読む) |
| ZIP 書庫の読み取り | `src/common/zip.ts` (0.441 から。Office の器と SFZ・P2Z が使う。ほかの分野を import しない) |
| 上限の値 (ファイルの大きさ・展開後の大きさ・点数・階層など) | `src/common/limits.ts` の台帳 (0.516 から)。新しい上限もここに足す。`tests/unit/limits.test.ts` が src に残ったリテラルを見張る |
| 同梱ライブラリの文字列の書き換え | `src/common/lib-patches.mjs` の台帳 (0.529 から)。実行時の書き換えはここだけ。`tools/ooxml-pack.mjs` も宣言を読む。`tests/unit/lib-patches.test.ts` が数を確かめる |
| サニタイザ | `src/common/sanitize.ts` (0.302 からモジュール。本体の入口が先に読む) |
| 同梱の外部部品 | `src/vendor/` (DOMPurify・markdown-it。js-yaml は 24-data-tree が npm から直に読む)、`src/vendor/packs/` (PDFium・ooxml・ezjww の gzip + base64)。中身は直さない |
| Rust で書いた部品 (WebAssembly) | `rust/<名前>/` (crate を使わない)。作り直すのは `npm run wasm` (`-- --check` で pack と同じか確かめる)。できた pack は `src/vendor/packs/` にコミットする。大きさとハッシュは `docs/wasm.txt`。出力の試験は `tests/unit/wasm-compare-*.test.ts` (inflate は 0.876 から TypeScript の版を消し、記録した台帳 `tests/fixtures/inflate-ledger.json` と比べる)。0.594 から |
| 使用許諾の注釈 | `src/html/26-ooxml-license.html`・`28-pdfium-license.html`・`30-licenses-end.html` など |

#### `src/app/` の中身

| ファイル | 中身 |
|---|---|
| 00-prelude | ページの部品を引く (pageEl・must)、トースト、文字の置き換え。画面の部品を import しない |
| 00-view-prefs | 表示の色 (ViewTheme)、ホイールの向き、ツールバーの大きさ、JWW の線の色 (JwwColor。0.758 から。⚙ の「JWW の線の色」で印刷向けと jw_cad の画面の色を切り替える)。0.444 から (0.443 までは 00-prelude) |
| 01-cad-renderer | CAD の描画 (CadRenderer)、CAD 解析の Worker |
| 02-file-rec | 読み込んだファイルの一覧の型 (FileRec・ScanFile・ThumbTask)、fileOf。0.408 から |
| 02-app-state | 状態 (AppState)、Blob URL の記録。ほかの部品は読まない (0.408 から) |
| 03-thumbnails | サムネイル (TIFF・テキスト・Markdown・Office) |
| 03-md-render | Markdown を HTML にする (MdRender)。主表示と縮小画像が使う。0.443 から |
| 04-record-table | 管理項目一覧表、フォルダの一覧の HTML |
| 05-pdf-view | PDF の表示 (PdfPane・PdfDisplay) |
| 06-preview | 表示の振り分け (PreviewStrategies) |
| 06-unsupported | 「表示できません」の案内 (showUnsupported)。0.445 から (0.444 までは 06-preview) |
| 06-ooxml-lib | Office の外部ライブラリの読み込み役 (OoxmlLib)。0.409 から |
| 06-office-view | Office・一太郎の表示 (OfficeView)、シートの切り替え。0.409 から |
| 06-text-view | テキストの表示 (TextView)。0.409 から |
| 07-ref-strip | 関連の帯 (写真と参考図)。写真・参考図は RefStrip.open (23-start が showPreview を渡す) で開く |
| 07-show-preview | プレビューの入口 (showPreview)。0.410 から |
| 08-folder-scan | フォルダの読み込み、管理 XML の読み取り |
| 09-class-tree | 分類表示のツリー |
| 10-tiff | TIFF の Worker と復号の呼び出し |
| 11-file-types-records | 文字コードの推定、拡張子の分類 (FileTypeConfig)、管理 XML の記録から項目を拾う |
| 12-navigation-refs | ← → の移動先、参考図の対応 |
| 13-tree-view | 左のツリー (TreeView) |
| 14-pdf-meta | 標準 PDF の窓口 (NativePdf)、PDF の属性 (PdfMetadata)。0.450 から (0.449 までは 14-pdf-meta-auth) |
| 14-photo-auth | 写真 1 枚の信憑性確認・改ざん検知 (PhotoAuth)。0.450 から |
| 14-auth-list | 信憑性確認の一覧 (AuthList)。0.450 から |
| 14-tree-auth | ツリーの信憑性確認の印 (TreeAuth)。0.450 から |
| 15-file-info | 属性の表示 (FileInfo) |
| 15-exif・15-svgz・15-svg-layers | EXIF・SVGZ の展開・SVG のレイヤ。0.450 から (0.449 までは 15-file-info) |
| 16-layers-pages | レイヤの欄、ページ送り (PageBar・TIFF・CAD のシート) |
| 17-image-gallery | 画像の拡大縮小 (ImageView)、一覧 (Gallery) |
| 18-nav-status | 移動のボタンの状態、履歴の ← → のボタン、表示の操作 (ViewCmd) |
| 18-status-bar | 下の状態表示 (StatusBar)。0.451 から (0.450 までは 18-nav-status) |
| 19-toolbar | ツールバーの配線、ツールチップ、ヘルプの表示 |
| 20-touch-ui | 初期化、タッチ操作の画面 (TouchUI) |
| 21-print | 印刷 (PrintUI・CadPrint) |
| 22-wiring | クリックのまとめ受け |
| 23-start | 起動時に動かす文 (init の呼び出し・イベントの登録・EDelivViewer の公開)。0.298 で各ファイルから集めた。起動時の処理はここに足す |
| 24-data-tree | JSON・YAML・XML の木の表示 (DataTree。TextView の「整形」)、XML をツリーに出す設定 (XmlInTree)。0.390 から。YAML の読み取りは同梱の js-yaml |
| 25-dataset-reset | 別のフォルダを読み込む前の後片付け (resetAppState)。0.408 で 02-app-state から移した |
| 28-jpr | 平面直角座標 (JGD2011 の第 I〜XIX 系) ⇄ 緯度経度の変換 (Jpr)。LandXML の図を地図に重ねるために使う。0.484 から |
| 29-landxml-gl | LandXML の面を WebGL2 で描く部品 (TinGl・Gl3d の 3D の回転表示・MapOverlay の地図への重ね描き)。0.484 から |
| 34-zip-open | ZIP の納品物を開く (ZipDelivery)。目次を読んで 1 件ずつ展開し、フォルダと同じ形で読み込みへ渡す。0.537 から |
| 35-ifc-read・36-ifc-view | IFC の読み取り (流し読み。形状の行は持たない) と、階層の木・属性・3D の並び (IfcView。TextView の「3D・階層」)。0.543 から |
| 40-ifc-geom・41-ifc-gl | IFC の形状の取り出し (web-ifc の wasm。IFC を開いたときに初めて起こす) と、その 3D (IfcGl。Gl3d を継ぐ。選択の光り・クリックで選ぶ)。同梱の作り方は `tools/webifc-pack.mjs`。煙試験は `tests/regress/ifc-geom-smoke.mjs`。0.590 から |
| 37-soil-table | 土質試験結果一覧表データ (SOILTESTLIST)・データシート交換用データの表 (SoilTable。TextView の「表」)。0.543 から |
| 33-boring-draw | ボーリング交換用データ (BEDnnnn.XML) の柱状図 (BoringDraw。TextView の「柱状図」)。深度を縦軸に地層・N値・観察記事などを SVG で描く。0.526 から |
| 27-landxml-draw | LandXML の図 (LandXmlDraw。TextView の「図」)。平面・縦断・横断を SVG で描く。ネットに繋がず部品も増やさない。数百 MB の LandXML は流し読みして WebGL2 で面を描く (0.482)。0.480 から |
| 32-video-view | 動画の再生 (VideoView)、一覧の縮小画像。ブラウザー標準の video 要素。0.525 から |
| 05-pdf-3d | 3D PDF の案内 (Pdf3d)。0.575 から |
| 39-sxf-raster | SXF のラスタの本体 (SxfRasterView)。探す・復号する・縮めて持つ。描くのは 01-cad-renderer の _drawRasters。0.576 から |
| 38-sxf-saf | SXF の属性ファイル SAF (SxfSaf)。属性の欄の行と、SAF に書かれたラスタの結び付け。0.575 から |
| 43-jxl-jxr | JPEG XL・JPEG XR の表示 (JxlJxr)。中身の先頭で見分け (TIFF より先)、同梱の wasm (@jsquash/jxl・@kreijstal/jxrlib-wasm) で復号して BMP か PNG にする。部品の作り方は `tools/jxl-jxr-pack.mjs`、試験は `tests/unit/jxl-jxr.test.ts` (見本は `tests/fixtures/jxl-jxr-make.py`)。0.736 から |
| 47-tree-sort | 左ツリーのファイルの並べ替えの部品 (画面を触らない)。管理 XML の種類の見分け (XML_PROFILES: 写真・打合せ簿・図面・その他資料・施工計画書)、記載の位置・管理番号・日付の取り出し、同じフォルダの直下のファイルだけを並べた表示の木 (sortFolderFileChildren)。試験は `tests/unit/tree-sort.test.ts`。0.768 から |
| 47-file-order | 左ツリーの「ファイルの順序」(FileOrder)。選択欄・開いたときの並べ方 (管理番号があれば管理番号順、無ければ実ファイル名順。0.950 から保存しない。0.951 で表題（図面名）順を追加)・使えない並べ方の扱い・写真の EXIF の撮影時刻。ツリーの組み直しは 09-class-tree の TreeMode.reorder。試験は `tests/unit/tree-sort-state.test.ts`。0.768 から |
| 26-geo-map | GeoJSON・KML・GML を地図に描く (GeoMap。TextView の「地図」)。インターネットに繋がっているときだけ。地図の部品は同梱の Leaflet、背景は国土地理院の地理院タイル。0.476 から |

`src/manifest.json` は、つなぐ順番。ファイルを足すときはここにも足す。

### まとめて確かめる (npm run verify)

```
npm run verify                                    # 型の検査・import の向き・単体試験・組み立て・回帰試験・煙試験
npm run verify -- --base tests/regress/out/0NNN   # 回帰試験の画面を前の版の結果と比べる (起動画面 start だけの違いは通す)
npm run verify -- --quick                         # ブラウザを使わないものだけ (回帰試験と煙試験を飛ばす)
```

- どれかが通らなければ、最後の「まとめ」に NG と出て 1 で終わる。通ってから `npm run release` で版の HTML を出す。
- 回帰試験の画面は `tests/regress/out/verify/` に撮る。版を出した後は、いつもどおり版の HTML でも `npm run regress` を走らせて基準を残す。

### そのほかの道具

```
node tests/regress/smoke.mjs <HTML>  # 操作の煙試験 (ボタン・キーを一通り押して、ページのエラーが出ないか)
node tests/regress/styles-compare.mjs <前の HTML> <新しい HTML>  # 13 の場面の全要素の計算後のスタイルを比べる (CSS を直したとき)
node tools/css-dedupe.mjs src/styles/<ファイル>.css [--dry]  # 同じセレクタの重複を、見た目を変えずにまとめる
node tools/strict-check.mjs [--all]  # null の検査 (strictNullChecks) が済んだファイル (strict-files.json) を見張る。--all は全ファイルの残り件数
npm run deps             # import の向きを確かめる (tools/deps-check.mjs。0.440 から)。決まりに反するもの・新しい回り込みがあれば止まる
                         #   回り込みを減らしたら node tools/deps-check.mjs --update で基準 (tools/deps-baseline.json) を減らす
npm run typecheck        # TypeScript で型を検査する (コードは変えない。--list で全件を src/ の行で出す)
                         #   つないで使う所 (app・office-core など) と、tsconfig.json のモジュール (cad-engine など) の両方
npm run check:vite       # Vite の出力が src/ をつないだものとバイト単位で同じか確かめる
npm run build            # Vite を通さずに src/ をつないで dist/Qolede.html を作る
npm run check -- <HTML>  # src/ をつないだものが、ある版の HTML とバイト単位で同じか確かめる
npm run dev              # 開発サーバ (http://localhost:5173 をブラウザで開く)。下の「画面を見ながら直す」
npm run split -- <HTML>  # 版の HTML を src/ に切り分け直す。誰かが HTML を直接直してしまったときの取り込み用
                         #   (CSS は 1 つの app.css に戻るので、docs/css.md の区切りで分け直す)
```

### 画面を見ながら直す (開発サーバー)

```
npm run dev              # 開発サーバーを起こし、ブラウザで http://localhost:5173/ を開く (止めるのは Ctrl+C)
```

- `src/` の中のファイルを保存すると、開いているページが自動で読み込み直される (TypeScript・CSS・HTML の断片のどれでも)。
- 見本のフォルダは、ページの「フォルダを開く」で選ぶ (file:// のときと同じ)。
- 開発サーバーは http で開くので、file:// で開く配布の HTML とは少しだけ違う (外への通信の止め方・Worker の起こし方)。
  直し終えたら、いつものとおり版の HTML を作って file:// で確かめる (`node tools/release.mjs` と回帰試験・煙試験)。
- 開発サーバーの煙試験: `node tests/regress/smoke.mjs http://localhost:5173/` (別の窓で `npm run dev` を起こしておく)。
  この PC の通信フィルタ (AdGuard) が http のページに差し込むものの知らせは数えない。

### 単体試験 (Vitest)

```
npm test                 # tests/unit/ の試験 (CAD の読み取り 33 件・一太郎 59 件・doc 3 件、欠けた入力 6 件、画面の側の部品 13 件、JSON・YAML・XML の木 7 件)
npx vitest run -u        # 読み取りを直して結果が変わったとき、意図どおりなら記録 (__snapshots__) を更新する
```

- 見本の図面・文書を読み、図形の種類ごとの数・範囲・本文の文字数などを記録と比べる。表示は試さない (回帰試験で見る)。
- 見本の図面・文書はリポジトリに入れていない (作者の手元の見本のフォルダーがあれば使い、無いものは飛ばす)。
- 【0.448 から】repo の中の小さな見本 (`tests/fixtures/`。`node tests/fixtures/make.mjs` で作る): DXF・SFC・SFZ・RTF・docx・xlsx・管理ファイル (PHOTO.XML)。
  試験は `tests/unit/fixtures.test.ts`。外の見本と違い、無ければ飛ばさずに失敗する (どの PC でも必ず走る)。
- 外の見本をいくつ試したかは、試験の名前「外の見本 (CAD): 33 件中 33 件を試した」などに出る (`npm run verify` のまとめにも出る)。
  `QD_REQUIRE_SAMPLES=1` を付けて走らせると、外の見本が欠けていれば失敗にする。
- xlsx・docx は試験用の DOM (happy-dom) では正しく読めないので含めていない。

### 回帰試験

見本 17 件 (起動画面・写真の一覧・JPG・TIFF・DXF・SFC・P21・JWW・JWC・DWG・PDF・xlsx・docx・doc・一太郎・Markdown・テキスト) を Edge で開いて画面を撮る。見本は `tests/regress/cases.json` (電子成果品ビューワーのフォルダからの位置)。

- 同じ版を 2 回走らせると全件「同じ」になることを確かめてある (0286)。0281 と比べると、起動画面 (版番号) と一太郎 (0282 の空白と字間の変更) だけが違うと出る。
- OneDrive でクラウドにしか無いファイルは読むと止まるので、20 秒で読めない見本は飛ばして結果に書く。

### Vite について

- `index.html` は入れ物で、`vite.config.js` の `qolede-assemble` が `src/manifest.json` の順につないだ HTML に差し替える。出力は `vite-plugin-singlefile` で 1 ファイルになる (縮小なし)。
- モジュールにした所 (src/cad-engine・src/tiff・src/office-core) は、Vite が束ねるときに注釈を落とす。注釈はソース (git) で読む。
- ES モジュールの入口は、HTML の断片の中の `<script type="module" src="/src/entry/…">` (0.288 から `cad-main.js`)。Vite が束ねて、その場所にインラインで入れる。
- `check:vite` (src/ をつないだものと Vite の出力のバイト比較) は、モジュールが入った 0.288 からは「違う」になる。確かめは回帰試験で行う。
- `QD_PROBE=1 npm run build:vite` で `src/entry/probe.ts` (TypeScript のモジュールから Blob の Worker を起こす下調べ) を差し込める。file:// で開いて CSP の下で動くことを確かめた (`node tests/regress/probe.mjs dist/index.html`)。
- markdown-it の中の制御文字について parse5 が「Unable to parse HTML」と警告するが、出力には影響しない。

