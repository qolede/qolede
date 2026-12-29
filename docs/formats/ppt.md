# PowerPoint 97-2003 (.ppt): 仕様だけでは表示が合わない所

**まだ分かっていないこと・実装していないこと**は 4 章 にまとめています。手がかりや見本をお持ちの方の参考になれば幸いです。

記録の形は公開の仕様 [MS-PPT](https://learn.microsoft.com/openspecs/office_file_formats/ms-ppt/)・[MS-ODRAW](https://learn.microsoft.com/openspecs/office_file_formats/ms-odraw/)・[MS-CFB](https://learn.microsoft.com/openspecs/windows_protocols/ms-cfb/)・[MS-OFFCRYPTO](https://learn.microsoft.com/openspecs/office_file_formats/ms-offcrypto/) にあります。ここは仕様を写さず、**読み取り・描画を作るときに仕様だけでは足りない所、実物で分かった癖**を書きます。PowerPoint 95 以前は対象外です。

## 確かさと出典

| 確かさ | 意味 |
|---|---|
| **確か** | 見本のデータで確かめた、または PowerPoint の出力と一致した |
| **ほぼ確か** | 少数の見本で合った |
| **推測** | 原因・名前・境目が推定 |
| **不明** | 分かっていない |

「比べ」は、PowerPoint が書き出した PDF との見比べです。ソースは rust/ppt/src/ (内蔵の読み取りと、表示ライブラリに渡す前の直し repair.rs)、src/app/formats/office/ppt-wasm.ts。Qolédé は、まず表示ライブラリ (@silurus/ooxml-legacy-office、MIT) に渡し、断られたら内蔵の読み取りを使います。数値はすべてリトルエンディアン。

単位: スライドの座標はマスター単位 (**576 で 1 インチ**)。文字の大きさはポイント (1 pt = 8 マスター単位)。図形の性質の長さは EMU (914400 で 1 インチ)。

---

## 1. 読み始め

流れ: "PowerPoint Document" (記録の本体)、"Current User"、"Pictures" (図)。

記録の見出しは 8 バイト (ビット 0〜3 recVer、4〜15 recInstance、u16 recType、u32 recLen)。recVer = 0xF は入れ物。

順路: Current User の CurrentUserAtom (中身の 8 バイト目 = offsetToCurrentEdit) → UserEditAtom の鎖 (中身の 8 offsetLastEdit、12 offsetPersistDirectory、16 docPersistIdRef、28 encryptSessionPersistIdRef) → PersistDirectoryAtom (u32 の下位 20 ビットが始めの番号、上位 12 ビットが数、後ろに位置の並び。**新しい編集の値が勝つ**) → DocumentContainer → SlideListWithText (instance 0 スライド、1 マスター、2 ノート)。

壊れたファイルを開くための次の手 (確か):

1. 鎖が使えなければ、流れの先頭から一番上の記録を順にたどり、最後の UserEditAtom から鎖をたどる。
2. それでも文書が引けなければ、すべての PersistDirectoryAtom を並びの順に読む (後のものが勝つ)。
3. スライドが 1 枚も引けなければ、流れの中の Slide の入れ物を並びの順に使う。タイトルのマスターも Slide の入れ物 (0x03EE) なので除く。
4. それも無ければ、SlideListWithText の文字だけでスライドを作る。
5. 鎖は輪を作ることがあるので、訪れた位置を覚えて打ち切る。

### 暗号化 (確か)

UserEditAtom の encryptSessionPersistIdRef が CryptSession10Container (0x2F14) を指します。RC4 CryptoAPI ([MS-OFFCRYPTO] 2.3.5) です。

- H0 = SHA-1(塩 + パスワードの UTF-16LE)、ブロック n の鍵 = SHA-1(H0 + u32 n) の先頭 keySize ビット (40 ビットは 5 バイトの後ろに 0 を足して 16 バイト)。
- パスワードを付けずに暗号化したファイルの既定のパスワードは `/01Hannes Ruescher/01` (公開の OSS の Apache POI にもある値)。
- "PowerPoint Document" は持続オブジェクトごとに、**その番号をブロックの番号にして**、記録の見出しから解きます。UserEditAtom・PersistDirectoryAtom・暗号の記録は暗号化されません。
- "Pictures" は記録ごとに、区切り (見出し 8、UID 16 ずつ、画像の 1 バイトの印、残りの中身。メタファイルは見出しの欄ごと、FBSE は欄ごと) のたびに**ブロック 0 の鍵を作り直して**解きます。
- Current User の headerToken (流れの 12 バイト目) が 0xF3D1C4DF なら暗号化されています。

## 2. スライドの組み立て (内蔵の読み取り)

仕様に項目はあるが、順序や組み合わせが分かりにくい所です (確か・ほぼ確か)。

| こと | 中身 |
|---|---|
| 図形の位置 | OfficeArtClientAnchor は 8 バイトなら i16 × 4、16 バイトなら i32 × 4 で、順はどちらも**上・左・右・下**。グループの中は ChildAnchor (左・上・右・下) を FSPGR の座標の範囲からグループの箱へ写す |
| 回転した図形の位置 | 回転角 (0x0004、16.16 の度) が 45〜135 度・225〜315 度のときは、記録の四角は**回した後の外の四角**。中心を保って幅と高さを入れ替えてから回す |
| 真偽の組の性質 | 下位 16 ビットが値、上位 16 ビットが「使う」印。印の無いビットは既定 |
| 性質の配列の長さ | 複合の性質の長さが、配列の頭 6 バイトを含まないことがある。要素の数 × 大きさ と長さが等しければ 6 を足して読む。要素の大きさ 0xFFF0 は 4 バイト (i16 2 つ) |
| 色 | OfficeArtCOLORREF は下位から R, G, B。上位の 0x08 は配色の番号、0x10 は系の色 (塗り・線の色を指し、明暗の変更を持つ) |
| 配色 | ColorSchemeAtom (instance 1、8 色: 背景・文字・影・題の文字・塗り・強調 3 つ)。SlideAtom の旗 0x02 が立てばマスターの配色 |
| SlideAtom の旗 | 0x01 マスターの図形を描く、0x02 マスターの配色、0x04 マスターの背景 |
| マスターの図形 | 場所取りのある図形は描かない。ただし日付 7・番号 8・フッター 9・ヘッダー 10 は、ヘッダー・フッターの印が立ち、スライドに同じ場所取りが無いときに描く |
| タイトルのマスター | Slide の入れ物。書式の元は、その masterIdRef が指す上のマスター |
| hspMaster (0x0301) | マスターの図形の番号。自分に無い性質はそちらから (真偽の組は、使う印の無いビットだけ) |
| 本文 | TextHeaderAtom + TextCharsAtom (UTF-16) か TextBytesAtom (下位 8 ビット) + StyleTextPropAtom。OutlineTextRefAtom があれば SlideListWithText の同じ番号の組 |
| StyleTextPropAtom | 段落の続き (字数・段・TextPFException) を**本文の長さ + 1 字**ぶん、続けて文字の続き (字数・TextCFException) を同じだけ |
| 区切り | 段落は \r、行は \v。欄 (番号・日付) は本文に 0x2A を置き、別の記録が位置と種類を示す |
| 書式の重なり | 文書の既定 (Environment の 0x0FA5・0x0FA4、前者は頭に 2 バイトの予備、と TxMasterStyleAtom) → マスターの本文の種類ごとの書式 (段 0 から順に重ねる) → 段落・文字の指定。本文の種類 5・7・8 は本文 (1)、6 は題 (0) を親にする。TxMasterStyleAtom の instance が 5 以上は、段ごとの頭に 2 バイトが余分にある |
| 行間・段落の前後 | 正の値は行の百分率、負の値はマスター単位 |
| 円弧 (形 19) | 図形の枠は**弧そのものを囲む**四角 (楕円全体ではない)。角度は 16.16 の度、画面で時計回り、既定は 270 → 0。塗りは中心までの扇 |

既定の形は、形の番号 (MSOSPT) を同じ名前の DrawingML の既定図形に写して描けます。名前が違う主なもの: 13 → rightArrow、21 → plaque、32 → straightConnector1、33〜36 → bentConnector2〜5、37〜40 → curvedConnector2〜5、109〜135 → flowChart の各形。調整値 (0x0147〜、形の座標 21600) は、値 / 21600 × 100000 で DrawingML の値にします。角度の形 (19・95・99・100・183) は度の 16.16 を 1/60000 度に直します。**台形は向きが逆**です (3.3)。

自由な形 (形の番号 0) は pVertices (0x0145)・pSegmentInfo (0x0146)・geoLeft〜geoBottom (0x0140〜0x0143、既定 0〜21600) から作ります。区切りの上位 3 ビット: 0 線、1 曲線、2 始め、3 閉じる、4 終わり、5 拡張 (3.6)。区切りが無ければ頂点を結んで閉じます。

### 図

文書の DrawingGroup の BStore (FBSE、1 からの番号 = pib 0x0104) → "Pictures" の foDelay の位置 (FBSE の後ろに埋め込みのこともある)。BLIP は、見出し、UID 16 バイト (**recInstance が基本の値 + 1 なら 2 つ**)、画像は 1 バイトの印の後に中身、EMF・WMF・PICT は 34 バイトの頭 (展開後の大きさ・範囲・大きさ (EMU)・縮めた大きさ・縮め方 0 Deflate / 0xFE なし) の後に中身。PICT をファイルとして扱うには 512 バイトの空の頭を足します。

## 3. PowerPoint と見え方が違いやすい所

### 3.1 図の中の WMF の文字 (確か)

WMF の文字は、選んだ書体 (LOGFONT) の文字セットで読みます: 0 → 1252、128 → 932、129 → 949、134 → 936、136 → 950、161 → 1253、162 → 1254、186 → 1257、204 → 1251、238 → 1250。文字セット 1 の扱いは不明です。Qolédé は文字セット 0 で高いバイトがどれも 0xC0 以上なら欧文、ほかは Shift_JIS と読みます (ほぼ確か。0.13271 の枝。この文書を書いた時点で main には未送)。

### 3.2 透過色 (確か。実装していない)

pictureTransparent (0x0107、[MS-ODRAW] 2.3.23.10) の色の画素を透明にします。値は下位から R, G, B (0x000000FF は赤)。上位バイトの旗の扱いは不明です。

### 3.3 台形 (形 8) (確か)

元の形は**上の辺が長い**台形です (上は幅いっぱい、下が両側から w × adj / 21600 ずつ内側)。そのあと上下反転 (FSP の 0x80) を当てます。adj (0x0147) は 2700・5400・10800 などで、10800 は三角形、指定なしの 5400 は推測。DrawingML の trapezoid (下が長い) に写すなら、上下反転を 1 つ足し、adj = (w × adj / 21600) / min(w, h) × 100000。直し (自由な形に変える) は 0.13271 の枝で、main には未送です。

### 3.4 透明の抜けない PNG (確か)

PNG の BLIP で recInstance = 0x6E1 (基本 0x6E0 + 1) は UID が 2 つあります。8 バイトの見出しの後、0x6E0 は 17 バイト、0x6E1 は 33 バイト飛ばすと PNG です。表示ライブラリは 2 つの形を読めないことがあり、UID を 1 つにして渡すと読めます (渡し方は 0.13271 の枝)。

### 3.5 グラデーション・矢印・影

| こと | 中身 | 確かさ |
|---|---|---|
| fillType (0x0180) = 7、fillAngle (0x018B) 指定なし、fillFocus (0x018C) = 100 | 上が fillColor、下が fillBackColor | ほぼ確か |
| lineStartArrowhead (0x01D0)・lineEndArrowhead (0x01D1) | 両端に付くことがある。種類 (三角・丸) も区別する | ほぼ確か |
| 図形の影 | PowerPoint は影を描く。内蔵の読み取りは実装していない。表示ライブラリの影はぼけ方が違う | ほぼ確か |
| 文字の影 | CFStyle の shadow (0x0010)。表示ライブラリは描かない | 確か |

内蔵の読み取りは、グラデーションの向きが PowerPoint と 90 度ずれ、矢印はどの種類も三角で描きます (直していない)。

### 3.6 自由な形の癖 (確か)

| こと | 中身 |
|---|---|
| 1 点 4 バイトの頂点 | pVertices の cbElem = 0xFFF0 で、性質の長さが n × 4 (頭の 6 バイトを含まない)。本当の長さは + 6 |
| 拡張の区切り | 上位バイトが 0xAA (塗らない)・0xAB (線を引かない)・0xAC (線の色は自動)・0xAD の命令があり、下位バイトは頂点の数 (実物は 0)。名前は推測。線の命令と読み違えると形が四角や別物になる |
| 弧を持つ自由な形 | 2 つの部分に分かれて保存される: 1 つ目は 0xAB00 (線なし) で扇の塗り、2 つ目は 0xAA00 (塗りなし) で弧の線。0x8000 (終わり) で区切り、部分ごとに当てる。例: `0x4000, 0xAB00, 弧, 線, 線, 閉じる, 0x8000, 0x4000, 0xAA00, 弧, 0x8000` |
| 閉じていない塗り | 始点と終点が同じ座標で塗りが有効 (0x01BF の fUsefFilled・fFilled) なのに閉じる命令が無いことがある。PowerPoint は塗る。描く側は閉じる (0x6001) を足す |

### 3.7 表示ライブラリが文書ごと断る形 (確か)

| 記録の形 | Qolédé が渡す前にする直し |
|---|---|
| 1 点 4 バイトの頂点 | 点を 8 バイト (i32 2 つ) に広げる。性質の長さ 6 + n × 8、cbElem 8 |
| 曲がった連結線 (形 33 bentConnector2) | 自由な形にする: geoRight = geoBottom = 21600、shapePath = 4、点 (0,0)(21600,0)(21600,21600)、区切り 0x4000, 0x0002, 0x8000。反転はそのまま効く。あわせて折り返しなし (WrapText 0x0085 = 2) を足す |
| 調整値のある矢印 (右 13・下 67 の 2 つ目、曲線連結線 34 の 1 つ目、直線連結線 32 の 3 つ) | 調整値を外す (見え方は近いが同じではない) |
| metroBlob (0x03A9) | 外す (確かさは「開くようになる」まで) |
| 塗り方 1 (模様)、7 で角度 −90・焦点 50 | 模様を単色にする直しは実装していない |
| 形の番号 100 | 直していない (何の要素かは不明) |

大きさが変わる直しでは、UserEditAtom の 2 つの位置、PersistDirectoryAtom の位置、CurrentUserAtom の位置、CFB の流れの大きさを書き直します。直すと見え方が悪くなる例が 4 つあったので、直しても開けなければ元のデータを内蔵の読み取りに渡します。暗号化されたファイルは直しません。

### 3.8 文字

| こと | 中身 | 確かさ |
|---|---|---|
| 両端揃え (TextPFException の align = 4) | PowerPoint は段落ごとに、余り = (内側の幅 − 文字の幅) / (字数 − 1) を字の間に足し、続く字の並びをまたいで足し続ける。欧文も字ごと。折り返しなしの枠はそろえない。表示ライブラリは、両端揃えの段落が 2 つ以上ある枠で字が重なる | 確か |
| 上付き・下付き | TextCFException の position (符号つき 2 バイト、百分率。30 や −25)。表示ライブラリは普通の字で出す (比べた 52 ファイル中 6 ファイルに指定) | 確か |
| 自動の番号 | StyleTextProp9Atom の TextPFException9 で、masks 0x02000000 (bulletHasScheme) と fBulletHasAutoNumber = 1 だけがあり、0x01000000 (bulletScheme) が無いときは、ANM_ArabicPeriod (3)、始まり 1。丸数字は ANM_CircleNumDBPlain (0x12)・WDBWhitePlain (0x13) | 確か |
| タブ | TextRulerAtom。単位は 576/インチ。指定したタブ位置を先に使い、それより後は既定の間隔 (defaultTabSize) で進む (例: 540 → 648 → 756) | ほぼ確か (原因は推測) |
| 箇条書きの Symbol・Wingdings | 私用領域の字は書体ごとの表で Unicode に写す | ほぼ確か |

自動の番号の形 (TextAutoNumberSchemeEnum) の書き方: 0 a. 1 A. 2 1) 3 1. 4 (i) 5 i) 6 i. 7 I. 8 (a) 9 a) 10 (A) 11 A) 12 (1) 13 1 14 (I) 15 I) 0x12・0x13 ① 0x14 ❶ 0x17 1- 0x18 - 1 - 0x1A・0x1C １ 0x1B・0x1D １． 。ほかは 1.。

---

## 4. まだ分からないこと・実装していないこと

1. 比べで残っている違いの原因: 帯のような弧の位置のずれ、行間が広い、PICT のグラフの軸の数字が消える、箇条書きの印が欠ける。
2. 内蔵の読み取り: 図形の影、ワードアートの曲げ、透過色、グラデーションの向き、矢印の種類。
3. 透過色の上位バイトの旗、WMF の文字セット 1。
4. 表示ライブラリの断る形のうち、形の番号 100。
5. PowerPoint 95 以前。
6. アニメーション・画面切り替え・音声は扱いません。
