# Qolédé のソース

`../Qolédé0NNN.html` (単一ファイル・インストール不要・オフライン) を作るためのソース。
進め方は `../reports/リファクタリングの検討_0281.md` の 7 節 (TypeScript と Vite に移る道筋)。

## 今の段階 (V1: 切り分けだけ)

- `src/` は、HTML の `<style>` と `<script>` の中身を、1 バイトも変えずにファイルへ切り分けたもの。
  `src/manifest.json` の順につなぐと元の HTML に戻る。
- 切り替えが済むまでは、版の HTML が正本。直した版ができたら取り込み直す:

```
node tools/split.mjs ../Qolédé0NNN.html     # src/ を作り直す
node tools/build.mjs --check ../Qolédé0NNN.html   # 組み立て直してバイト単位で同じか確かめる
```

- 組み立て: `node tools/build.mjs ../Qolédé0NNN.html` (既にあるファイルは上書きしない)。改行は LF。

## フォルダ

| 場所 | 中身 |
|---|---|
| `src/html/` | スクリプトと CSS の間の HTML (先頭の変更履歴・画面の要素・使用許諾の注釈) |
| `src/styles/app.css` | CSS |
| `src/scripts/` | 自前のスクリプト (`app.js` が本体、`cad-engine-core.js`・`office-core.js`・`tiff-decoder-core.js` など) |
| `src/vendor/` | 同梱の外部部品 (DOMPurify・markdown-it、`packs/` は gzip + base64 の PDFium・ooxml・ezjww) |
| `tools/` | 切り分け・組み立ての台本 |

## 回帰試験 (V0)

見本 17 件 (起動画面・写真の一覧・JPG・TIFF・DXF・SFC・P21・JWW・JWC・DWG・PDF・xlsx・docx・doc・一太郎・Markdown・テキスト) を開いて画面を撮り、前の版と画素で比べる。ブラウザはこの PC の Edge。見本は `tests/regress/cases.json` (電子成果品ビューワーのフォルダからの位置)。

```
node tests/regress/run.mjs ../Qolédé0286.html tests/regress/out/0286
node tests/regress/run.mjs ../Qolédé0287.html tests/regress/out/0287
node tests/regress/compare.mjs tests/regress/out/0286 tests/regress/out/0287
```

- 違いがあると `diff-<名前>.png` を書く。起動画面は版番号の表示の分 (数十画素) が違って当然。
- 同じ版を 2 回走らせて全件「同じ」になることを確かめてある (0286)。0281 と比べると、起動画面 (版番号) と一太郎 (0282 の空白と字間の変更) だけが違うと出る。
- OneDrive でクラウドにしか無いファイルは読むと止まるので、20 秒で読めない見本は飛ばして結果に書く。
