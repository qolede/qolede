# Qolédé のソース

`../Qolédé0NNN.html` (単一ファイル・インストール不要・オフライン) を作るためのソース。
進め方は `../reports/リファクタリングの検討_0281.md` の 7 節 (TypeScript と Vite に移る道筋)。

**0.286 から、直すのはこの `src/` だけ。版の HTML を直接直さない。** 版の HTML は下の手順で組み立てて出す。

## 用意 (最初に 1 回)

Node.js (LTS) が入っていること。このフォルダで:

```
npm install
```

PowerShell で `node` が見つからないときは、新しい PowerShell を開き直す。

## 版を出す手順

```
npm run bump                 # 版を 1 つ上げる (両フォルダの最大の版 + 1)。割り当ての版があれば npm run bump -- 0290
                             #   src/scripts/landing.js の APP_VERSION・APP_UPDATED が変わり、
                             #   src/html/00-head-changelog.html の先頭に変更点の欄ができる
(src/ を直す。変更点の欄に、何をなぜ変えたかを書く)
npm run release              # Vite で組み立てて ../Qolédé0NNN.html を出す (既にある版は上書きしない)
npm run regress -- ../Qolédé0NNN.html tests/regress/out/0NNN     # 回帰試験 (画面を撮る)
npm run compare -- tests/regress/out/<前の版> tests/regress/out/0NNN   # 前の版と画素で比べる
git add -A
git commit -m "Qolédé 0.NNN: 何を変えたか"
```

- `release` は、変更点の欄が書かれていないとき・変更履歴の一番上の版と APP_VERSION が合わないとき・同じ版の HTML が既にあるときは止まる。
- 回帰試験の基準が無いときは、前の版で先に `npm run regress -- ../Qolédé<前の版>.html tests/regress/out/<前の版>` を走らせる。
- 比べて違いが出たら `tests/regress/out/0NNN/diff-<名前>.png` に赤く出る。直した所だけが違うことを確かめる。起動画面は版番号の欄の幅の分だけ必ず違う。
- 改行は LF (`.gitattributes` で決めてある)。

## どこを直すか

| 直したいもの | ファイル |
|---|---|
| 版番号・更新日 | `src/scripts/landing.js` の `APP_VERSION`・`APP_UPDATED` (`npm run bump` が書き換える) |
| 変更履歴 | `src/html/00-head-changelog.html` (0.280 までは `../改訂履歴_Qolédé.txt`) |
| `<head>` の meta・CSP | `src/html/00-head-changelog.html` の後半 |
| 見た目 (CSS) | `src/styles/app.css` |
| 起動画面の HTML | `src/html/02-start-screen.html` |
| 起動画面の背景・版番号の表示 | `src/scripts/landing.js` |
| 本体画面の HTML (ツールバー・ツリー・表示欄など) | `src/html/04-app-screen.html` |
| 本体の動き (フォルダの読み込み・ツリー・プレビュー・印刷・タッチ操作・信憑性確認・CAD の描画など) | `src/scripts/app.js` |
| CAD の読み取り (DXF・DWG・SXF・P21・JWW) | `src/scripts/cad-engine-core.js` |
| Office・一太郎の読み取りと表示 | `src/scripts/office-core.js` |
| TIFF の復号 | `src/scripts/tiff-decoder-core.js` |
| PDF の表示の起動役 | `src/scripts/qd-pdfium-loader.js` |
| JWC の読み取りの接続部 | `src/scripts/qd-ezjww-glue.js` |
| サニタイザ | `src/scripts/sanitize.js` |
| 同梱の外部部品 | `src/vendor/` (DOMPurify・markdown-it)、`src/vendor/packs/` (PDFium・ooxml・ezjww の gzip + base64)。中身は直さない |
| 使用許諾の注釈 | `src/html/26-ooxml-license.html`・`28-pdfium-license.html`・`30-licenses-end.html` など |

`src/manifest.json` は、つなぐ順番。ファイルを足すときはここにも足す。

## そのほかの道具

```
npm run check:vite       # Vite の出力が src/ をつないだものとバイト単位で同じか確かめる
npm run build            # Vite を通さずに src/ をつないで dist/Qolédé.html を作る
npm run check -- <HTML>  # src/ をつないだものが、ある版の HTML とバイト単位で同じか確かめる
npm run dev              # 開発サーバ (http://localhost)。確認は必ず組み立てた HTML を file:// で開いて行う
npm run split -- <HTML>  # 版の HTML を src/ に切り分け直す。誰かが HTML を直接直してしまったときの取り込み用
```

## 回帰試験

見本 17 件 (起動画面・写真の一覧・JPG・TIFF・DXF・SFC・P21・JWW・JWC・DWG・PDF・xlsx・docx・doc・一太郎・Markdown・テキスト) を Edge で開いて画面を撮る。見本は `tests/regress/cases.json` (電子成果品ビューワーのフォルダからの位置)。

- 同じ版を 2 回走らせると全件「同じ」になることを確かめてある (0286)。0281 と比べると、起動画面 (版番号) と一太郎 (0282 の空白と字間の変更) だけが違うと出る。
- OneDrive でクラウドにしか無いファイルは読むと止まるので、20 秒で読めない見本は飛ばして結果に書く。

## Vite について

- `index.html` は入れ物で、`vite.config.js` の `qolede-assemble` が `src/manifest.json` の順につないだ HTML に差し替える。出力は `vite-plugin-singlefile` で 1 ファイルになる (縮小なし)。
- まだ ES モジュールの入口が無いので、Vite の出力は src/ をつないだものと同じ。
- `QD_PROBE=1 npm run build:vite` で `src/entry/probe.ts` (TypeScript のモジュールから Blob の Worker を起こす下調べ) を差し込める。file:// で開いて CSP の下で動くことを確かめた (`node tests/regress/probe.mjs dist/index.html`)。
- markdown-it の中の制御文字について parse5 が「Unable to parse HTML」と警告するが、出力には影響しない。
