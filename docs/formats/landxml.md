# LandXML・J-LandXML (.xml)

3 次元設計データの受け渡しに使う LandXML 1.2 と、その日本の拡張の J-LandXML の読み取りの覚え書きです。どちらも仕様は公開されているので、ここでは仕様書の写しはせず、**仕様の読み違えやすい所・実物の癖・Qolédé の扱い**をまとめます。

| 項目 | 内容 |
|---|---|
| 仕様書 | LandXML 1.2 のスキーマ (<http://www.landxml.org/>)、J-LandXML の仕様書 (国の機関が公開。Ver.1.7・1.8 を照らした) |
| Qolédé の読み手 | 概要 src/app/formats/landxml/landxml-summary.ts、図 src/app/formats/landxml/landxml-draw.ts、面の 3D src/app/formats/landxml/landxml-gl.ts、大きなファイルの面の点・三角形 rust/kernels/src/landxml.rs (0.9451) |

## 確かさ

| 印 | 意味 |
|---|---|
| **確か** | 仕様書にあり、組み立てた見本か実物で確かめた |
| **推測** | 仕様書に書かれておらず、実物から決めた |

## 1. 座標の並び (確か)

- 点の座標は **「北 東 高さ」の順** (Y X Z)。図にするときは東を右、北を上に入れ替える。数学の x y の順と取り違えやすい。
- 高さは省けるので、2 つだけの点もある。高さの無い点を 0 m にすると面が 0 m まで落ち込むので、Qolédé は「高さ無し」として持ち、面の色や 3D では最低の高さに置く (0.5591)。
- 長さの単位 (Units の linearUnit) がフィートのものがある。数はファイルのまま出し、フィートであることを知らせる (0.796)。

## 2. 座標系 (確か)

CoordinateSystem の name・desc・horizontalDatum・horizontalCoordinateSystemName・epsgCode から、平面直角座標系の系と測地系を決めます。書き方はファイルごとにまちまちです。

- 系は「第 9 系」「第９系」「第 IX 系」「9 (X,Y)」「Japan Plane Rectangular CS IX」のどれでも読む。全角は NFKC で半角にしてから見る。
- epsgCode があれば EPSG の番号から系を決める (JGD2000・JGD2011・JGD2024 の平面直角座標系と、高さを含む複合の座標系)。
- 測地系は「JGD」「日本測地系2000/2011/2024」なら世界測地系、「Tokyo」「旧日本測地系」なら日本測地系。**「日本測地系2011」を旧日本測地系と取り違えない**こと (名前に「日本測地系」が入るのは JGD の方。0.506・0.1107)。

## 3. 平面線形 (CoordGeom)

| 要素 | 扱い | 確かさ |
|---|---|---|
| Line | 始点と終点を結ぶ | 確か |
| Curve (円弧) | 始点・終点・中心と回る向きから、5 度ごとの点にする | 確か |
| Spiral (緩和曲線) | 下の 3.1 | 確か |
| IrregularLine | 点の並び | 確か |

### 3.1 緩和曲線 (J-LandXML Ver.1.8 の 4-3-20)

- length (緩和曲線長)・radiusStart・radiusEnd (直線側は INF)・rot (進む向きに cw・ccw)・spiType (clothoid) は J-LandXML では必須。
- 始点の接線の向きは、始点から交点 (PI) への向き。曲率 k(s) = k0 + (k1 − k0) · s / L を積分して向きの角を出し、もう一度積分して点を出す (Qolédé はシンプソン則)。
- 座標の丸めで終点がわずかにずれるので、ずれを長さに比例して配る。ずれが長さの 2 % + 2 cm を超える (属性と点が食い違う) もの、クロソイド以外 (3 次放物線など) は、交点を通る 2 次曲線で略す (0.1113)。
- length が無くクロソイドパラメータ A (Feature の Property "A") があれば、L = A² / R で長さを出す (片方の半径が無限のとき)。

### 3.2 測点 (確か)

- 線形の始まりの測点 (staStart) に、線形に沿った距離を足したものが内部の測点。
- 測点の付け替え (StaEquation) があれば、表示の測点はそれを当てた値にする。値が変わる所では内部の測点も添える (0.3392)。

## 4. 縦断と横断

- 縦断の計画線形は PVI と縦断曲線 (ParaCurve・UnsymParaCurve・CircCurve)。UnsymParaCurve (前後で長さの違う放物線) を読み落とすと、その変化点が消えて折れ方が変わる (0.506)。
- 地盤線 (ProfSurf) の点列 (PntList2D) が複数あれば別々の線にする。間は記録の無い区間なので結ばない (J-LandXML Ver.1.7、0.796)。
- 横断の面 (CrossSectSurf・DesignCrossSectSurf) の点は「中心からの離れ 標高」。**heightType が fhOffset の面は、2 つ目の値が計画高からの鉛直の離れ** (Ver.1.7 の 4-3-42、省略は標高)。計画高は計画縦断から測点で引く (間は直線で補う)。計画高が分からない横断は描かない (標高と取り違えない。0.796)。

## 5. 座標点と面

- CgPoint は座標を書かずに pntRef で別の点を指すことがある。そのときは指された点 (name) の座標を使う (0.796)。
- 面 (Surface の Definition) は Pnts の P (id と座標) と Faces の F (点の id 3 つ) の三角網。属性の値に文字参照 (`&#49;` など) があれば戻してから id として引く。注釈 (`<!-- -->`) の中の P・F は読まない。名前空間の接頭辞の付いた要素 (q:P など) も読む。
- 数百 MB の LandXML はブラウザーの DOMParser が読めないので、ファイルを少しずつ読み、Pnts・Faces の中身だけを数に直して取り出す (0.482)。
  点 P と三角形 F の切り出し・数の読み・番号の表は rust/kernels/src/landxml.rs (WebAssembly、0.9451)。面の外 (面の名前・注釈・残りの部分) は JS が見て、面の中の片だけを UTF-8 にして渡す。番号 (id) は文字参照を戻した後の UTF-16 の並びで見比べ、数は parseFloat と同じ読み方にしている (JS の版と同じ点と面になることを tests/unit/wasm-landxml-9451.test.ts で確かめる)。
- 文字コードは BOM と XML の宣言で決める。.NET の書いたファイルに、中身は UTF-8 なのに encoding="utf-16" と宣言したものがある。宣言を 1 バイトの字として読めた時点で中身は UTF-16 ではないので、UTF-16 の宣言は使わずに中身から推し量る。cp932・EUC_JP の宣言はその文字コードで読む (0.948・0.1321)。

## 6. 名前の日本語

J-LandXML の追加の情報は Feature の Property (label と value) に入ります。Qolédé は J-LandXML の仕様書で確かめられた名前だけに日本語の名前を添えます (Ver.1.8 のフィーチャによる拡張一覧を含む)。Ver.1.8 で codeCriterion は「工事工種体系適用年月」と決まった (0.1113)。

## 7. まだ分からないこと

- 縦断曲線の円 (CircCurve) は 2 次曲線で略している。
- 3 次放物線などクロソイド以外の緩和曲線は略している。

## 8. 確かめ方

- 試験 tests/unit/wasm-landxml-9451.test.ts・tests/unit/landxml.test.ts・landxml-draw.test.ts・landxml-large.test.ts・landxml-scan-0897.test.ts・landxml-18-1113.test.ts・landxml-staeq-3392.test.ts。
