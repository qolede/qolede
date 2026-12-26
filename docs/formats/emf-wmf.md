# Windows のメタファイル (.emf・.wmf・.emz・.wmz)

仕様書は Microsoft が公開しています: [[MS-EMF]](https://learn.microsoft.com/en-us/openspecs/windows_protocols/ms-emf/91c257d7-c39d-4a36-9b1f-63e3f73d30ca)・[[MS-WMF]](https://learn.microsoft.com/en-us/openspecs/windows_protocols/ms-wmf/4813e7fd-52d0-4f42-965f-228c8b7488d2)・[[MS-EMFPLUS]](https://learn.microsoft.com/en-us/openspecs/windows_protocols/ms-emfplus/5f92c789-64f2-46b5-9ed4-15a9bb0946c6)。ここには、実物で確かめたことと Qolédé の扱いだけを書きます (0.12401)。

確かさ: **確か** = 見本か複数の実装で確かめた、**ほぼ確か** = 仕様書と見本 1 つで合う、**推測** = 見本が足りない。

## 1. 見分けと入れ物

| 中身 | 印 | 確かさ |
|---|---|---|
| EMF | 先頭が `01 00 00 00`、40 バイト目に ` EMF` | 確か |
| 置ける頭のある WMF | 先頭が `D7 CD C6 9A` (22 バイトの頭の後に WMF の本体) | 確か |
| 頭の無い WMF | 先頭が `01 00 09 00 00 03` | 確か |
| .emz・.wmz | 上のものを gzip で圧縮したもの | 確か |

- WMF の注釈 (`META_ESCAPE` の `WMFC`) に EMF が丸ごと分けて入っていることがあり、あれば EMF の方を描く。確か。
- EMF の注釈 (`EMR_COMMENT` の `EMF+`) に GDI+ の命令が入る。見出しの命令の印の 0 ビット目が 1 なら EMF の命令も同じ絵を持つ (Dual)。Qolédé は EMF+ を描き、読めない命令があるときは EMF の方を描く。確か。

## 2. 大きさと座標

- EMF の図の大きさは `Frame` (0.01 mm)。`Frame` が空なら `Bounds` を使う。1 mm の画素数は見出しの `Device` ÷ `Millimeters`。確か。
- WMF は、窓 (`SetWindowOrg`・`SetWindowExt`) の全体を図の全体に合わせる。窓の命令が無ければ置ける頭の範囲、それも無ければ描いた範囲。大きさは置ける頭の「1 インチの目盛」から決め、無ければ長い辺を 800 画素までにする (目盛が無いので本来の大きさは決まらない)。ほぼ確か。
- EMF+ の文字の大きさ (単位が画素のもの) にも、紙の倍率 (`SetPageTransform` の `PageScale`) がかかる。同じ図の EMF の側の文字の大きさと合う。ほぼ確か。

## 3. 文字

- EMF の `ETO_NO_RECT` (0x100) が付いた文字は、`ETO_OPAQUE` があっても四角を塗らない。確か。
- 字の番号 (`ETO_GLYPH_INDEX`) で書かれた文字は、書体が無いと字が分からない。欧文の TrueType によくある並び (番号 + 29 = ASCII) に収まるときだけ描く。推測。
- WMF の文字は書体の文字の種類 (`CharSet`) の文字コードで読む。書体の名前が日本語なら、種類が 0 でも Shift_JIS とする。推測。
- 名前が `@` で始まる書体は縦書き用で、全角の字だけ左へ 90 度倒す。確か。

## 4. 簡単にしている所

- 重ね方 (ROP) は、SVG の混ぜ方 (乗算・スクリーン・差の絶対値) に置き換える。白・黒だけの絵なら同じ結果になる。
- 三角形の色の移り変わり (`GradientFill`) は細かい三角形に割って塗る。EMF+ の経路の移り変わりは、縁の辺ごとの三角形に割る (縁の頂点ごとに色が違うときは、辺ごとの平均の色)。
- EMF+ の 53 種のハッチは、線の向きの近い 6 種と、点の割合の 12 種 (混ぜた色) にまとめる。
- 描かないもの: 塗りつぶし (`ExtFloodFill`)、画像の色の直し (`ImageAttributes`)、経路に取り込んだ文字。描けない命令の番号は属性の欄に出す。
- 一太郎・Office・Visio・DynaCAD に貼った図は、この部品でなく前からの描き方 (`metafile.rs`) のまま。
