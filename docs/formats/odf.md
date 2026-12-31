# OpenDocument (.odt・.ods・.odp・.odg など)

**まだ分かっていないこと・実装していないこと**は 7 章 にまとめています。手がかりや見本をお持ちの方の参考になれば幸いです。

OpenDocument は OASIS が仕様書を公開している形式です。この文書は仕様書を写さず、**仕様書だけでは読み手を作りにくい所・書き手の癖・Qolédé の扱い**だけをまとめます。

- OpenDocument 1.4: https://docs.oasis-open.org/office/OpenDocument/v1.4/ (Part 2 パッケージ、Part 3 スキーマ、Part 4 数式)
- Qolédé の読み取り: `rust/kernels/src/office/odf/`、`src/office-core/odf/`、`src/app/formats/office/office-view.ts`

## 確かさと出典

| 確かさ | 意味 |
|---|---|
| **確か** | 仕様書にあり、試しの文書か見本でも成り立った |
| **ほぼ確か** | LibreOffice の書き方・描き方に合わせた |
| Qolédé の扱い | 形式の決まりではなく、Qolédé がそうしているという意味 |

ODF 1.4 との突き合わせ (0.13951〜0.14161) は、小さな試しの文書で行いました。章の全部の項目を確かめたわけではありません。

---

## 1. 表示の経路 (Qolédé の扱い)

- odt・ods・odp は、まず表示用の部品 (@silurus/ooxml-opendocument) で開き、開けないときに内蔵の読み取り (簡易表示) にします。部品が引き受けるのは ZIP の形だけです。
- **1 つの XML の形** (.fodt・.fods・.fodp・.fodg・.fodm) は、部品を取り出して ZIP に組み直してから渡します。content.xml・styles.xml・meta.xml・settings.xml・manifest に分け、先頭に圧縮しない `mimetype` を置きます。`office:binary-data` の画像は Pictures/ のファイルに、埋め込みの `office:document` は `Object N/` にします。部品の XML は元の文字を切り出して使います (読み直して書き出すと名前空間の宣言が変わるため)。
- **部品が引き受けない種類**は、引き受ける種類に見せます。odg は本文の `office:drawing` を `office:presentation` に替えて odp に、odm はそのまま odt にします (odm のリンクの節は、書き手が保存した写しを持ちます)。
- 画像文書 (.odi)・グラフ (.odc)・数式 (.odf) は内蔵の読み取りです。データベース (.odb) と Web 用のひな形 (.oth) は開きません。数式のひな形の拡張子 .otf は書体と同じなので扱いません。

## 2. パッケージと暗号

- 種類は `mimetype` の中身で見分けます (Part 2 の 3.3)。壊れた ZIP は直せる所まで直して開きます。
- 画像などの参照は、先頭の `./` を繰り返し外し、見つからなければ IRI の `%xx` を戻した名前でも探します (Part 2 の 3.7)。
- 合言葉つきの文書は、manifest の `manifest:encryption-data` で 3 つの形を読みます (確か)。
  - 部品ごと (ODF 1.2〜1.3、LibreOffice 3.4〜24.2 の既定): 部品ごとに Deflate で縮めてから AES-256-CBC。鍵は PBKDF2-HMAC-SHA1、はじめの鍵は合言葉の SHA-256。詰め物は W3C XML Encryption の形 (最後のバイトが長さ、ほかは乱数) なので、PKCS#7 の確かめを通りません。
  - 部品ごとの古い形 (ODF 1.1 の形): Blowfish CFB。はじめの鍵は合言葉の SHA-1。
  - 丸ごと (LibreOffice 24.2 から): ZIP 全体を `encrypted-package` 1 つにして AES-256-GCM、鍵は Argon2id。解いた中身がそのまま ZIP の OpenDocument です。データは「初期化ベクトル 12 バイト + 暗号 + 札 16 バイト」です。
- OpenPGP で鍵を包む形と三重 DES は扱いません。電子署名は表示も検証もしません。

## 3. 部品へ渡す前に直すもの (Qolédé の扱い)

表示用の部品 (0.91.2) が仕様どおりに扱わない所は、渡す前に XML を直します。内蔵の読み取りは自分で同じに扱います。

| 対象 | 直し |
|---|---|
| 全部 | `text:hidden-text`・`text:hidden-paragraph` で `text:is-hidden="true"` のものを除く。埋め込まれたスクリプトの中身 (`text:script`) を除く (0.14391) |
| ods・odp | 文字の書式が `text:display="none"` の区切りを除く |
| ods | セルの中の `text:list` の段落を、セルの直下に移す (そのままだと中身が空になる) |
| odt | `table:visibility` が `collapse`・`filter` の行を除く |
| odp・odg | `draw:layer` の `draw:display` が `none`・`printer` の層の図形を除く |

**表示形式 (ods)** は、部品が Excel の書式記号に直すときに落とすものがあります。漢数字 (`number:transliteration-*`)、元号の略記 (長さの指定の無い `number:era`。LibreOffice は「R」)、日本語の午前・午後です。該当する形式は内蔵の読み取りが作った書式記号を印つきの文字として渡し、内蔵の計算で出します。

## 4. 内蔵の読み取りの扱い

### 4.1 文字と段落

- 空白は Part 3 の 6.1.2 のとおりに数えます。ふりがな (`text:ruby-text`) は本文に混ぜません。
- 変更の記録で消した文字は出しません。注釈 (コメント) は簡易表示では出しません。ヘッダー・フッターは、文章の文書では出しません (発表は 4.3)。埋め込まれたスクリプトの中身 (`text:script`) は本文に出しません (0.14391)。
- 目次・索引は、保存された本文を出します (作り直しません)。条件 (`text:condition`) は計算し直さず、保存された文字を出します。
- `fo:text-transform` (大文字・小文字・単語の頭を大文字) と、`style:num-letter-sync="true"` の番号 (27 番目から aa・bb) を扱います。
- 文字の大きさは日本語用の指定 (`style:font-size-asian`) をすべての字に使います (文字ごとに書体の大きさを 2 つ持てないため)。

### 4.2 表と表計算

- 式は計算し直さず、保存された値を出します。式の区切り `;`、参照の和 `~`、配列の行 `|`、交わり `!`、参照の `[ ]` (Part 4 の 5) を読みます。
- 条件つきの書式はセルのスタイルの `style:map` (値の比べと範囲) を扱います。式の条件は扱いません。
- 表示形式の `style:map` は、初めの 2 つまでを Excel の区画にします。漢数字は `[DBNum]` にします。
- 畳んだ行は出しません。行と列のまとまりの中も読みます。

### 4.3 図形 (odp・odg)

- `draw:transform` は**書いた順に**掛けます。`rotate` と `skewX`・`skewY` の角はラジアンで、画面の座標とは逆向きです (LibreOffice の描き方で確かめた)。`translate` と `matrix` の移動の値には単位が付きます。
- グラデーションの角度に単位が無いとき、文書の `office:version` が 1.3 より前なら 1/10 度、1.3 以上なら度として読みます (ほぼ確か)。
- 発表のページ番号の欄 (`text:page-number`。`style:num-format` の書き方、`text:page-adjust` を足す) はそのスライドの番号を出し、`presentation:footer`・`header`・`date-time` の欄は、スライドの `presentation:use-footer-name`・`use-header-name`・`use-date-time-name` が指す宣言 (`presentation:footer-decl` など) の文字を出します。マスターページの `presentation:class` が footer・header・date-time・page-number の枠は、スライドの drawing-page のスタイルで `presentation:display-footer`・`display-header`・`display-date-time`・`display-page-number` が true のものだけ出します (0.14391)。
- 出さない層の図形は描きません。発表の注記 (`presentation:notes`)、アニメーション、フォームは出しません。
- 透明度 (`draw:opacity` と線の透明度) は色に不透明度を足して描きます。
- 自由な図形 (`draw:custom-shape` の `draw:enhanced-geometry`) は、型の名前から近い図形にします。吹き出しの引き出し線は一部だけです。
- 頁ごとに用紙の大きさが違う図面は、最初の頁の大きさで出します。

### 4.4 数式とグラフ

- 数式は MathML を許した要素と属性だけで作り直します。`maction` は選ばれている子 (`selection`、既定は 1 番目) を出し、`semantics` の注記 (StarMath の元の式) は描きません。`mglyph` の画像の文字と `mstack` の筆算は出しません。
- グラフは棒・折れ線・面・円・ドーナツ・散布図と、レーダー (線・塗り。1.4 Part 3 の 19.15.1 のとおり 12 時から反時計回り。0.14491)・株価 (高値と安値の線、始値と終値の印か箱)・バブル・ガント (開始から終了の棒) を描きます (後の 4 つは 0.14481)。3D の見た目は平らに、等高線は折れ線で近く描き、近似曲線・誤差範囲・軸の対数目盛りは描きません。大きさは行 10,000・系列 256・点 200,000 で打ち切ります。

## 5. 読み込みの上限 (Qolédé の扱い)

壊れた・細工した文書で止まらないように、入れ子の深さ、繰り返しの行と列、表のセル、図形の数に上限を置き、超えたら打ち切って知らせます。

## 6. 文書の情報

`meta.xml` (1 つの XML の形は `office:meta`) の題名・作成者などに加え、キーワード、説明、最終印刷、改訂の回数、編集時間、利用者の定めた項目をファイルの情報に出します (Part 3 の 4)。

## 7. まだ分からないこと・実装していないこと

分からないこと:

1. 表示用の部品が、4 章の項目を内蔵の読み取りと同じに扱うかの全体。
2. 表示用の部品の側の埋め込みのグラフの扱い。

実装していないこと:

1. 簡易表示の文章の文書のヘッダー・フッター、注釈・フォーム・アニメーション。
2. 式の再計算、式の条件つき書式。
3. 電子署名、OpenPGP の暗号。
4. 等高線と 3D のグラフの本来の形、近似曲線、誤差範囲、軸の対数目盛り。
5. 自由な図形の厳密な形。
6. データベース (.odb)、Web 用のひな形 (.oth)。
7. 簡易表示の図形の線の矢印 (`draw:marker-start`・`draw:marker-end`) と網掛けの塗り (`draw:fill="hatch"`)。
