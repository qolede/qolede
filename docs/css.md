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

## 使われていないかもしれない指定 (0.378 の洗い出し)

src の HTML・スクリプトに名前が出てこないもの。消すと表示が変わりうるので、まだ消していない。

| 名前 | 見立て |
| --- | --- |
| .qd-bubble-splash | 起動画面のシャボン玉のはじけ (0.286 で WebGL の背景に替えたときに使われなくなったらしい) |
| .qd-todo | 起動画面の仮の表記の印 |
| .dock-last | 操作盤の最後のまとまりの印 (今は :last-of-type で足りている) |
| .md-task | Markdown のチェックボックスの行 (今は markdown-it-task-lists の .task-list-item を使う) |
| .oc-bar | Office の表示の帯 (同梱のライブラリが作る名前かもしれない) |

次のものは、名前をつないで作っているので使われている: .qi-* (ファイルの種類のアイコン)、.ofd-hdr・.ofd-ftr (Word のヘッダー・フッター)、
.footnote-ref・.task-list-item (Markdown のプラグイン)。
