# 画面の書式 (src/styles)

0.378 で app.css (164 KB・3,955 行) を、画面の部分ごとに 8 つに分けた。src/manifest.json の順につなぐと
0.377 までの app.css と 1 バイトも違わない (後のファイルの指定が前のファイルの指定に勝つ順も同じ)。

| ファイル | 中身 |
| --- | --- |
| 00-base-toolbar.css | 全体の配置・テーマの色の変数・上のツールバー |
| 10-start-screen.css | 起動画面 |
| 20-statusbar-sidebar-tree.css | ステータスバー・左のサイドバー・ツリー・仕切り |
| 30-viewers.css | 右の表示 (画像・文字・Markdown・Office・一太郎)・ページ送り・属性の欄 |
| 40-layers-ref-strip.css | レイヤーの欄・行き来のボタン・ヘルプ・関連の帯・信憑性確認の一覧 |
| 50-folder-records-gallery.css | フォルダの中身・管理項目一覧表・ギャラリー |
| 60-touch-ui.css | 指の操作・狭い画面の配置・設定・印刷 |
| 70-polish.css | 見た目の洗練 (0.210〜) と、起動画面の手直し (0.214・0.229) |

指定を足すときは、その画面の部分のファイルの終わりに足す。後から上書きする指定 (70-polish) より前のファイルに
足すと、効かないことがあるので、回帰試験で確かめる。

## カスケードレイヤー (0.1243)

0.1243 から、各ファイルの中身を `@layer` (カスケードレイヤー) に入れた。順は 00-base-toolbar.css の先頭の 1 行で決める。

```css
@layer qd-vendor, qd-base, qd-start, qd-chrome, qd-viewers, qd-panels, qd-folder, qd-touch, qd-polish;
```

| 層 | 中身 |
| --- | --- |
| qd-vendor | 同梱のライブラリの CSS (Leaflet。geo-map.ts が入れる)。いちばん弱い |
| qd-base 〜 qd-polish | 00 〜 70 の 8 ファイル (1 ファイル 1 層、表の順) |

- 後ろの層の指定は、セレクタが弱くても前の層の指定に勝つ。同じ層の中は今までどおり (セレクタの強さ、同じなら後に書いた方)。
- `!important` は逆で、前の層の方が強い。
- 層に入っていない指定 (要素の style 属性、JavaScript が足す style) は、どの層よりも強い。
- 0.1242 までは「前のファイルの強いセレクタが後ろのファイルの弱いセレクタに勝つ」組み合わせが 25 個あった。見え方を変えないため、
  その 25 個は勝つ側の層 (多くは qd-polish) に移し、「【0.1243】」の注釈を付けた。
- 指定を足すときは、その画面の部分の層 (ファイル) に足せば、表の後ろの層の指定に負け、前の層の指定に勝つ。
  前の層の指定を上書きするのに、セレクタを強くする必要は無い。
- 黒の表示の色は、light-dark(白の色, 黒の色) で書ける。使う要素は 00-base-toolbar.css の
  `body[data-theme="black"] :is(…) { color-scheme: dark; }` に足す (body 全体に付けるとボタンなどの色が変わるため)。
  テーマの色の変数 (--view-panel など) は JavaScript が読むので、light-dark() にしない。
- 左右は論理プロパティ (margin-inline-start・inset-inline-end など) で書く。
- 【0.1250】同じ #id で始まる指定が続くときは、CSS の入れ子にまとめてよい (`#settings-pop { .set-note { … } &[hidden] { … } }`)。
  外側は #id 1 つ、1 段だけにする。外側をセレクタの並び (`#a, #b { … }`) にすると、中の指定は `:is(#a, #b)` 扱いになり、
  強さが変わって勝ち負けが変わることがある。試験の CSS の文字の見比べは tests/unit/css-flat.ts でほどいてから行う。
- 確かめ方: `node tests/regress/styles-compare.mjs <前の版> <新しい版>` (全要素の計算後のスタイルを 19 場面で比べる。白・黒・指の操作)。

## 使われていないかもしれない指定 (0.378 の洗い出し)

0.378 で、src の HTML・スクリプトに名前が出てこないものとして次の 4 つを挙げ、消すと表示が変わりうるので残していた。
0.1991 で、ほかの 3 つ (.pv-bar・.ofd-hdr・.ofd-ftr) とともに指定を外した (どこからも付けていないことを確かめた。
試験 tests/unit/review-1991.test.ts が残っていないかを見る)。

| 名前 | 見立て (0.378) |
| --- | --- |
| .qd-todo | 起動画面の仮の表記の印 |
| .dock-last | 操作盤の最後のまとまりの印 (:last-of-type で足りている) |
| .md-task | Markdown のチェックボックスの行 (markdown-it-task-lists の .task-list-item を使う) |
| .oc-bar | Office の表示の帯 (同梱のライブラリが作る名前かもしれない) |

次のものは、名前をつないで作っているか、同梱の部品が付けるので使われている: .qi-* (ファイルの種類のアイコン)、
.footnote-ref・.task-list-item (Markdown のプラグイン)。
