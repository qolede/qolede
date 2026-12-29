# TIFF (.tif・.tiff) と GeoTIFF

**まだ分かっていないこと・実装していないこと**は 7 章 にまとめています。手がかりや見本をお持ちの方の参考になれば幸いです。

TIFF は仕様書が公開されている形式です (TIFF Revision 6.0、Technical Note 1・2、BigTIFF、libtiff の「TIFF File Format Specification」と対応表)。この文書は仕様書を写すものではなく、Qolédé の自前のデコーダー (`src/tiff/tiff-decoder.ts`) と PDF に包んで PDFium で描く経路 (`src/tiff/tiff-pdf.ts`) を作るときに分かった、**仕様書だけでは決まらない所・libtiff など実物の扱いに合わせた所・ブラウザーの癖**をまとめたものです (0.6171 時点)。

- TIFF 6.0: https://www.itu.int/itudoc/itu-t/com16/tiff-fx/docs/tiff6.pdf
- libtiff の仕様と対応表: https://libtiff.gitlab.io/libtiff/ (BigTIFF は https://libtiff.gitlab.io/libtiff/specification/bigtiff.html)
- GeoTIFF: OGC GeoTIFF 1.1 (https://www.ogc.org/standard/geotiff/)

## 確かさと出典

| 確かさ | 意味 |
|---|---|
| **確か** | 仕様書にあり、見本の画素が libtiff (Pillow)・tifffile と一致した |
| **ほぼ確か** | 仕様書に無く、libtiff の扱いに合わせ、見本で一致した |
| **推測** | 見本が無い |

見本は libtiff・Pillow・tifffile などの試験用の TIFF、作者の手元の見本 (約 110 件。公開していない)、作った JPEG・WebP の見本、計 約 120 件 (0.975)。

---

## 1. ファイルの形・IFD

| 項目 | 読み方 | 確かさ |
|---|---|---|
| 型 13 (IFD) | 4 バイト。SubIFDs などで使う (1 バイトと数えると IFD の値を読み違える) | 確か |
| BigTIFF の型 16・17・18 | 17 は符号つき 64 ビット | 確か |
| 縮小版 | NewSubfileType (254) のビット 0 と、**古い SubfileType (255) の 2** は縮小版。ページに数えない | 確か |
| 透明マスク (NewSubfileType のビット 2) | ページにしない (下の「内部の透明マスク」) | — |
| IFD の輪 | 輪になった IFD がある。止まらないよう、見た IFD を覚える | Qolédé の扱い |
| タグの値の上限 | 細工したファイルで止まらないよう、値の数に上限 (1 タグ 20 万、ファイル全体で 800 万) を置く。たどる IFD は 4096 まで | Qolédé の扱い |
| ページの数え方 | 幅・高さがあり、NewSubfileType の bit 0 (縮小版)・bit 2 (マスク) も SubfileType 2 も無い IFD がページ。それ以外の IFD は**直前のページに付ける** (bit 2 はマスク、ほかは縮小版。GDAL・libvips と同じ)。SubIFDs (330) が指す IFD (16 個まで) も同じページの縮小版・マスク。ページが 1 つも無いファイルは、全部の IFD を並べる | ほぼ確か |
| 縮小版を使う所 | 縮小画像には、表示の大きさを満たす最も小さい縮小版。大きすぎて間引くときは、上限に収まる最も大きい縮小版。色の持ち方 (262・277・258・339) が本体と違うものは使わない。向きは本体の値 | Qolédé の扱い |
| 内部の透明マスク (GDAL) | 読む絵と同じ大きさのマスク (NewSubfileType 4・5、Photometric 4、1 か 8 ビット。値が 1 の所が見える) があれば透明度にする | ほぼ確か |

## 2. 画素の並び

| 項目 | 読み方 | 確かさ |
|---|---|---|
| BitsPerSample | 仕様書は上限を決めていない。libtiff は 1〜32 と 64。Qolédé も全部読み、半端なビット数 (6・10・12・14・24 ビット) は行ごとに広げる | ほぼ確か |
| SampleFormat 4 (未定) | 1 (符号なし) として扱う | 確か |
| SampleFormat 5・6 (複素数) | 大きさ (絶対値) を float32 にして、浮動小数点の灰色と同じに表示する (0.12651 から) | ほぼ確か |
| 浮動小数点 | 32・64 ビットのほか、16 ビット (IEEE 754 半精度) と 24 ビット (libtiff の形) | ほぼ確か |
| 差分 (Predictor 2) | 8 ビット以外でも「サンプルごと」(14 章の 4 ビットの例)。半端なビット数でも戻す | 確か |
| 16 ビットのパレット | ColorMap は 3 × 2^BitsPerSample 個。色の番号をそのままの値で引く。17 ビット以上は断る | 確か |
| ExtraSamples | パレット + 透明度もある | 確か |

| 浮動小数点の明るさ | SMinSampleValue・SMaxSampleValue があればその範囲。無ければ、値が 0〜1 に収まれば 0〜1、収まらなければ NaN・無限大・GDAL の NoData (タグ 42113) を除いた最小〜最大を 0〜255 にする。整数は型の範囲 (16 ビット符号なしは上位バイト) | Qolédé の扱い |
| 向き (274) | 1〜8 を適用する。5〜8 は幅と高さが入れ替わる | 確か |
| タイルの位置を 273・279 に書くもの | TileOffsets (324)・TileByteCounts (325) が無ければ StripOffsets・StripByteCounts をタイルの位置として読む | ほぼ確か |
| 壊れたブロック | Deflate・JPEG・LZW などで読めないブロックは飛ばして残りを描く (全部だめなときだけ失敗)。途中で切れた Deflate は読めた分を使う | Qolédé の扱い |
| 大きすぎる絵 | 1 ページ 1.2 億画素まで原寸。それを超える (10 億画素まで) ものは k 画素ごとに 1 画素を拾う (k = ceil(√(画素数 ÷ 上限)))。展開するバイトの上限は 500 MB | Qolédé の扱い |
| 大きすぎる JBIG・JBIG2 | ブロックの画素数の 16 倍 (下限は 2^26 画素) を超える大きさを書いた壊れたファイルは、解かずに理由を出す (0.13401) | Qolédé の扱い |

## 3. 圧縮

| 項目 | 読み方 | 確かさ |
|---|---|---|
| CCITT (2・3・4) の非圧縮モード | T4Options・T6Options の bit 1。1 次元の入口 `000000001111`、2 次元の入口 `0000001111`、抜ける符号 `0000001t`〜`00000000001t` | 確か (仕様書 11 章) |
| 古い形の LZW (TIFF 5.0 より前) | 下位ビットから詰め、符号の幅は辞書が達してから広げる。libtiff と同じ見分け方で読む | ほぼ確か |
| 旧方式の JPEG (6) | Technical Note 2 で廃止されたが実物がある。(1) JPEGInterchangeFormat が絵全体の JPEG を指すならそのまま、(2) そこが表だけならその表、(3) 無ければ JPEGQTables・JPEGDCTables・JPEGACTables から DQT・DHT を作り SOF・SOS を足して組み立てる。**ストリップの切れ目は再開の区切り (RST)** とみなす。YCbCr は変換せずに受け、YCbCrCoefficients・ReferenceBlackWhite で RGB にする (libtiff と一致) | ほぼ確か |
| JPEG (7) の色 | Photometric は JPEG の中の色。**RGB の JPEG** (Adobe の印・成分番号 R・G・B が無いもの) をブラウザーに渡すと YCbCr とみなされて色が変わるので、Adobe の印 (変換なし) を足してから渡す | 確か |
| JPEG の面ごと | PlanarConfiguration 2 は面ごとに 1 成分の JPEG (YCbCr なら Cb・Cr は間引いた大きさ) | 確か |
| CMYK の JPEG | インクの量をそのまま持つ (Adobe の印なし) JPEG を、Chrome は反転した CMYK とみなして真っ黒にする。1 ストリップのものは PDF に /DeviceCMYK で包んで PDFium で描き、ほかは理由つきで断る | 確か (ブラウザーの癖) |
| 12 ビット・可逆 (SOF3) の JPEG | ブラウザーに展開器が無いので、rust/kernels の JPEG の復号 (libjpeg-turbo を写したもの) で読む (0.7972 から。それまでは断っていた)。Adobe の印の無い CMYK の JPEG も同じ (インクの量のまま) | 確か (tifffile と差 1 まで) |
| ThunderScan (32809)・NeXT (32766) | libtiff の読み方と同じ | ほぼ確か |
| WebP (50001) | ブラウザーで展開する (タイルも) | 確か |
| JPEG XL (50002・52546) | 50002 は GDAL 3.6 から・imagecodecs、52546 は DNG 1.7 の番号。どちらもストリップ・タイルごとに 1 つの JPEG XL の符号 (箱の無い形)。同梱の rust/jxl (jxl-oxide) で読む。**色は sRGB に直さない** (値はデータの値。GDAL も libjxl で元の色空間のまま読む。直すと、線形として印の付いた 16 ビットの灰色が明るくずれる)。16 ビット・浮動小数点は 0〜1 を 0〜255 にする (浮動小数点の最小・最大による伸ばしはしない)。面順次は断る (0.8521 から) | 確か (可逆は元の値と一致) |
| JBIG (34661・9) | 34661 は ISO JBIG、9 は T.85 (TIFF-FX)。ストリップ・タイルごとに見出し (BIH) から始まる JBIG が 1 つずつ入る。**ビットの順は FillOrder では決まらない**: libtiff は FillOrder 1 の JBIG を逆順 (下位ビットから) で書き、逆順にしないソフトもあるので、見出しが読めて幅が合う方の順で読む。灰色は面ごと (上位の面から、隣り合う面は交番 2 進符号)。面の数がビット数と違うものは断る (0.12361 から) | 確か (libtiff・JBIG-KIT と一致) |
| JBIG2 (34715) | TIFF-FX の拡張の番号。ストリップごとに PDF と同じ埋め込みのセグメントの並び。頭に版・共有の辞書の数・長さが付く草案の形、JBIG2 のファイルの見出しごと入った形も読む。共有の辞書 (SharedData 34689) は見ない。白黒だけ (0.12361 から) | 作った見本だけで確かめた |
| ZSTD (50000・34926)・LZMA (34925) | ストリップ・タイルごとに 1 つの ZSTD のフレーム・xz の流れ。差分 (Predictor 2・3) は Deflate と同じ (0.12651 から) | 確か (imagecodecs の値と一致) |
| LERC (34887) | タグ 50674 (LercParameters) の 2 つ目が重ねた圧縮 (0 なし・1 Deflate・2 ZSTD)。Lerc2 の塊がバンドの数だけ続く。8 ビットで最後の欄が透明度のときは、透明度はマスクになり欄が 1 つ少ない (libtiff の tif_lerc.c と同じ)。値の無い画素は浮動小数点なら NaN。結果はファイルの並びによらずリトルエンディアン | 確か (整数・浮動小数点の可逆と非可逆の見本で一致) |
| PixarLog (32909) | zlib で展開した 16 ビットの語の下位 11 ビットを、行ごとに画素の欄の数だけ離れた値と足し、対数の表で 8・16 ビットか float にする。**libtiff は灰色の 16 ビット・float の左端の列を読み違える** (見本で確かめた)。Qolédé は書く前の値に合う | 確か (8 ビットは libtiff と一致) |
| SGILog (34676・34677) | Photometric 32844 (LogL) は灰色、32845 (LogLuv) は RGB の 8 ビットにする。直し方は libtiff の表示用と同じ (ガンマ 2) | 確か (libtiff の表示用の RGBA と一致) |
| CCITT の語の境界版 (32771) | 2 と同じ符号で、行の終わりを 16 ビットに揃える | 確か (Pillow で作った見本) |
| PNG (34933) | ストリップ・タイルごとに 1 つの PNG。ブラウザーで展開する (16 ビットは 8 ビットになる) | 作った見本だけで確かめた |
| JPEG 2000 (34712・33003〜33005) | ブロックごとにコードストリーム (JP2 の器のこともある)。同梱の rust/jpx で読む。Aperio の 33003 は、成分の間の変換 (MCT) が無ければ Y・Cb・Cr を RGB にする | 確か (作った見本) |
| 読まないもの | JPEG XR (22610・34934)、T.43 (10) | — |

## 4. 色

| 項目 | 読み方 | 確かさ |
|---|---|---|
| RGB の ReferenceBlackWhite | RGB でも幅を広げる (仕様書 20 章) | 確か |
| Separated (CMYK) | NumberOfInks・DotRange を見る。インクが 4 つ未満は 1 つ目のインクの濃さで灰色に | ほぼ確か |
| YCbCr の面順次 | Technical Note 2 の直しのとおり、Cb・Cr は間引いた大きさ | 確か |
| YCbCrPositioning | 隣の画素に写す (libtiff と同じ) | ほぼ確か |
| CIELab・ICCLab の 16 ビット | 上位のバイトを使う (libtiff と同じ) | ほぼ確か |
| 埋め込みの ICC | CMYK・RGB の TIFF を、その ICC どおりの色で描く (0.1124) | 確か |
| 掛けてある透明度 | ExtraSamples が 1 (色に透明度を掛けてある) のときは色を透明度で割って戻す (0.953) | 確か |
| YCbCr の道具が残す ReferenceBlackWhite | RGB の TIFF に YCbCr の既定の 532 の組が残っているものは使わない (そのまま使うと緑・青の下半分が 0 になる。libtiff も RGB では 532 を見ない。0.977) | ほぼ確か |

## 5. PDFium の経路

白黒の大きな図面などは、TIFF を PDF に包んで PDFium で描くと速くきれいに縮められます。包むときは次に注意します (0.975 で自前のデコーダーとそろえた)。

- 符号つき・浮動小数点の 8・16 ビット、SMinSampleValue・SMaxSampleValue、既定でない ReferenceBlackWhite・DotRange・NumberOfInks があるものは包まずに自前で描く (PDF にはこれらを表す方法が無い)。
- RGB の JPEG は /ColorTransform 0 を付けて包む (YCbCr とみなされないように)。
- 包めるのは、圧縮 1・2・3・4・5・7・8・32946・32773 で、ビット数が 1・2・4・8・16 で全成分同じ、面順次でなく、ExtraSamples が無く、FillOrder 2 でないもの。Predictor 2 は LZW・Deflate で 8 ビット以上、16 ビットのリトルエンディアンは無圧縮だけ。CCITT は非圧縮モードでないもの。パレットは 8 ビット以下で色の表を /Indexed にする。WhiteIsZero は /Decode [1 0]。CMYK は InkSet 1・インク 4 つ。条件に合わないものは自前で展開する。

## 6. GeoTIFF とワールドファイル

- 写真地図 (オルソ画像) は GeoTIFF のタグ (ModelTiepoint・ModelPixelScale・ModelTransformation、GeoKey の EPSG) か、同じ名前のワールドファイル (.tfw・.jgw など) で位置が決まる。EPSG から座標系を決め、平面直角座標系は緯度経度に直して国土地理院の地図に重ねる (0.955)。
- JGD2011 と JGD2024 は EPSG の番号で見分ける。

GeoTIFF は先頭のページのタグだけを読む (ファイル全体は読まない)。

| 項目 | 読み方 |
|---|---|
| 変換 | ModelTransformation (34264) があればそれ (4 × 4 の行の 1・2・4 番目を使う)。無ければ ModelPixelScale (33550、sx・sy) と ModelTiepoint (33922、I・J・K・X・Y・Z の先頭の 1 組): x = X + (u − I)·sx、y = Y − (v − J)·sy |
| GeoKey の表 (34735) | u16 の並び。先頭 4 個が見出し (4 番目がキーの数)、後は (キー番号・場所・個数・値)。場所が 0 なら値そのもの、34736 なら double の表の番号、34737 なら ASCII の表の位置 (末尾の `|` を除く) |
| キー | 1025 = 2 なら PixelIsPoint (画素の中心が点なので半画素ずらす)。1024 = 2 か、投影の番号が無く地理座標系の番号があれば経緯度。EPSG は 3072 (投影) か 2048 (地理)。名前は 1026・3073・2049 |
| ワールドファイル | 6 行 (A・D・B・E・C・F)。C・F は左上の画素の中心なので、画素の縁の原点は C − (A + B) / 2、F − (D + E) / 2。指数は Fortran 風の D も受ける。拡張子は画像の拡張子の 1 文字目と最後の文字 + w (.tif → .tfw)、拡張子 + w (.tifw)、.wld |
| 重ねないもの | 旧日本測地系 (EPSG 4301 ほか)・UTM など。理由を表示する |

## 6.1 単体の JBIG・JBIG2 のファイル

.jbg・.bie・.jb2 などは、圧縮したままの 1 ストリップの TIFF に包んで、TIFF と同じ道で表示する (0.12361)。JBIG (T.82) は段の層・複数の面・縞・典型予測・決定的予測・適応画素・高さの後決め (NEWLEN) を読む。複数の面の灰色は隣り合う面を交番 2 進符号として合わせる。

## 7. まだ分からないこと・実装していないこと

- JPEG XR・T.43 の圧縮は読まない。
- JBIG2・PNG 圧縮の TIFF は実物が無く、作った見本だけで確かめた。
- GeoTIFF の扱いは 6 章の範囲だけで、ほかのキーや座標系の変換は実装していない。

## 8. 確かめ方

- 0.975: 仕様書の 1 項目ずつとコードを読み比べ、見本約 120 件の画素を libtiff (Pillow)・tifffile と照らした。JPEG・WebP は Chrome で展開して照らした。単体試験 tests/unit/tiff-0975.test.ts。
