# FBX (.fbx) の形式

**まだ分かっていないこと・実装していないこと**は 5 章 にまとめています。手がかりや見本をお持ちの方の参考になれば幸いです。

FBX の作り手はファイルの並びの仕様を公開していません (公開されているのは SDK の API の説明だけ)。Qolédé の読み取り (0.1168 から。0.10980 で `rust/kernels/src/mesh/fbx_read.rs`・`fbx.rs` に移し、`src/mesh/fbx.ts` は形を作るだけ) は、ezpzfile-cad 0.1.0 (MIT) の src/mesh/fbx.ts を写したもので、その作者は**見本のファイルを 1 バイトずつ解析して並びを決めた**と書いています (ezpzfile-cad の NOTEBOOK.md)。Qolédé 自身は並びを解析していません。2026-12-12 (0.2681) に assimp の試験の見本で確かめた結果を 6 節に足しました。

## 確かさと出典

| 確かさ | 意味 |
|---|---|
| **確か** | 公開の SDK の説明にある (値の意味) |
| **ほぼ確か** | OSS の解析で決めた並びで、Qolédé はそれを写して使っている (2026-12-12 に assimp の試験の見本で読めることは確かめた。6 節) |
| **推測** | OSS の側でも「できる範囲で (best effort)」としている所 |

| 略号 | 出典 |
|---|---|
| ソース | rust/kernels/src/mesh/fbx_read.rs・fbx.rs、src/mesh/fbx.ts (0.1168 で写し、0.1281 で上限、0.2062 で画像、0.10980 で Rust へ) |
| ezpzfile-cad | ezpzfile-cad 0.1.0 (MIT) の src/mesh/fbx.ts と NOTEBOOK.md |
| SDK | Autodesk の FBX SDK の API の説明 (FbxNode・FbxAxisSystem・FbxSystemUnit など)。値の意味だけに使われている |

数値はリトルエンディアン。2 進の節の並びは、Blender の開発者の記事 (https://code.blender.org/2013/08/fbx-binary-file-format-specification/) も公開の参考になる (Qolédé はこれと照合していない)。

---

## 1. 見分け (ほぼ確か)

- バイナリ: 全体が 27 バイト以上で、先頭 20 バイトが `Kaydara FBX Binary  ` (空白 2 つ)、続いて 0x00 0x1A 0x00、位置 23 の u32 = 版 (7400 など)。本体は 27 バイト目から。
- 文字 (ASCII): 先頭が (空白を除いて) `; FBX 数字…` の注釈、または先頭 4 KB に `FBXHeaderExtension: {` と `FBXVersion: 数` の両方がある。
- 版: 2 進は位置 23 の値。文字は `FBXHeaderExtension` の `FBXVersion`、無ければ先頭の注釈の `FBX 7.7` を 100 倍した値 (7700)。
- `FBXHeaderExtension` の `EncryptionType` が 0 でなければ暗号化されている (読まない)。版が 3000 未満は読まない。3000〜5999 は作りが違う (4.0)。7000 未満は古い作り (下の「6.x」)。7700 より新しい版は注意を出して読む。

## 2. バイナリの節 (ほぼ確か)

```
版 < 7500:  u32 終わりの位置 | u32 値の数 | u32 値の並びの長さ | u8 名前の長さ | 名前 | 値… | 子の節… (頭は 13 バイト)
版 >= 7500: u64 終わりの位置 | u64 値の数 | u64 値の並びの長さ | u8 名前の長さ | 名前 | 値… | 子の節… (頭は 25 バイト)
```

- 終わりの位置は**ファイルの先頭からの位置**。0 の頭 (全部 0) が子の並び (と一番上の並び) の終わりの印。後ろに末尾の区画があるが読まない。
- 値の並びの終わりが終わりの位置より手前なら、そこから子の節が並ぶ。

値は 1 バイトの型の文字の後に中身:

| 型 | 中身 |
|---|---|
| Y | i16 |
| C | 1 バイトの真偽 |
| I / F / D / L | i32 / f32 / f64 / i64 (L は物の番号にも使う。53 ビットを超える値は文字として比べる) |
| f・d・l・i・b | 配列: u32 要素の数・u32 符号化 (0 = 生、1 = zlib)・u32 中身の長さ・中身 (f32・f64・i64・i32・1 バイトの真偽) |
| S | u32 長さ・文字 (UTF-8) |
| R | u32 長さ・生のバイト |

知らない型の文字が出たら、その節の残りの値を読まずに注意を出す。

## 3. 文字の形 (ほぼ確か)

- `名前: 値, 値, … { 子 }` の入れ子。`;` から行の終わりまでは注釈。文字は `"…"` (中の逃がしは無い)。`,` は区切り。
- 数の並びは `Vertices: *N { a: 1,2,3,… }` (7.x)。6.x は値としてそのまま並ぶ。Qolédé は `Vertices`・`PolygonVertexIndex`・`Normals`・`NormalsIndex`・`Materials`・`UV`・`UVIndex`・`a` などの名前は、続く数字をまとめて 1 つの数の並びにする (`*N` の個数は使わない)。
- 16 桁以上の整数は物の番号として文字のまま持つ (倍精度に直すと崩れる)。

## 4. 中身の組み立て (確か〜ほぼ確か)

一番上の区分のうち `GlobalSettings` (6.x は `Objects` の直下にあるので、一番上に無ければそこを読み、物には数えない。確か)・`Definitions`・`Objects`・`Connections`・`FBXHeaderExtension` を使う。`Objects` が無ければ壊れ。

**6.x (版 6000〜6999) では、`GlobalSettings` の節が一番上でなく `Objects` の直下にあります** (確か。公開の ufbx とその見本で確かめた)。中の値は `Properties60` の `Property` です。一番上に無ければ `Objects` の直下を読み、この節は物 (形など) に数えません。Qolédé は 0.14381 から `Objects` の直下も読みます (前は単位 1・上の軸 Y とみなし、3ds Max の 6.1 の書き出しは大きさと向きが違いました)。

### 4.0 版 3000〜5999 (確か。書き添えた所を除く)

- 2 進の 5000・5800 は頭の版が 3000 なので、`FBXHeaderExtension` の `FBXVersion` が頭より大きく 6000 未満ならそちらを版にする。
- `Objects`・`Connections`・`Definitions` は無く、物は一番上の `Model: "名前"`。名前は文字が `Model::X`、2 進は `X` か `X\x00\x01Model`。
- 親の `Model` の `Children` が子の名前の並び。`Type` が `Light`・`Camera`・`LimbNode`・`Null` のものは描かない (子の置き方には使う)。
- `Model` の直下に `Vertices`・`PolygonVertexIndex`・`Normals`・`MaterialAssignation` (`AllSame`・`ByPolygon`)・`Materials`・`Material`。`Material` は並びの順が番号で、色は `Diffuse`、不透明度は `Alpha` (推測)。
- `Normals` は個数が頂点の数なら頂点ごと、角の数なら角ごと。両方同じなら版 5000 は頂点ごと、ほかは角ごと。
- 置き方は `Channel: "Transform"` → `T`・`R`・`S` → `X`・`Y`・`Z` の `Default`。回転は度で X→Y→Z。`Model` の中に無ければ、`Takes` の `Current` の `Take` (無ければ 1 つ目) の同じ名前の `Model` を使う。
- 版 5800 以上で `Fbx_Root` という物が無ければ Z が上 (推測)、ほかは Y が上。単位は 1 = 1 cm (版 5800 は推測)。
- 画像の貼り付け、動き、骨の変形、形の変化は読まない。

### 4.1 物とつながり

- `Objects` の子の節の名前が種類 (`Model`・`Geometry`・`Material`・`Texture`・`Video`・`Deformer` など)、値が (番号, 名前, 細かい種類)。6.x は番号が無く (名前, 細かい種類) で、名前を番号の代わりにする。
- 名前の形: 2 進 7.x は `名前\x00\x01種類` (前を使う)、文字は `種類::名前` (後ろを使う)。
- `Connections` の `C` (6.x は `Connect`) は (型, 子の番号, 親の番号[, 値の名前])。型 `OO` = 物どうし、`OP` = 物と親の値。`Model` の親は、OO でつながる `Model`。

### 4.2 属性

- `Properties70` の `P` は (名前, 型, 札, 旗, 値…)、6.x の `Properties60` の `Property` は (名前, 型, 旗, 値…)。
- `Definitions` → `ObjectType` (値 = `Model`・`Material`・`Texture` など) → `PropertyTemplate` の属性が、物に書かれていない属性の既定値。

### 4.3 軸と単位

| GlobalSettings の属性 | 既定 | 意味 |
|---|---|---|
| UpAxis・UpAxisSign | 1・1 | 上の軸 (0 = X、1 = Y、2 = Z) と向き |
| CoordAxis・CoordAxisSign | 0・1 | 右の軸と向き |
| UnitScaleFactor | 1 | 1 単位あたりの cm (確か。SDK) |

Qolédé は Z が上・メートルに直す。出力の X = 右の軸の成分、Z = 上の軸の成分、Y = (上 × 右 の外積) の成分。全体に UnitScaleFactor ÷ 100 を掛ける。CoordAxis と UpAxis が同じなら Y が上とみなす。

### 4.4 置き方の変換 (確か。SDK の FbxNode の説明)

`T * Roff * Rp * Rpre * R * Rpost⁻¹ * Rp⁻¹ * Soff * Sp * S * Sp⁻¹` (列ベクトル)

- 属性: `Lcl Translation`・`Lcl Rotation` (度)・`Lcl Scaling`・`RotationOffset`・`RotationPivot`・`ScalingOffset`・`ScalingPivot`・`PreRotation`・`PostRotation`・`RotationOrder`。
- 回転の順: 0 XYZ (X が最初に効く)・1 XZY・2 YZX・3 YXZ・4 ZXY・5 ZYX。PreRotation・PostRotation はいつも XYZ。
- 全体の変換 = 軸と単位 × 親 … × 自分。親の尺度の受け継ぎ方は Model の属性 InheritType で変わる (下。ほぼ確か)。

| InheritType | 読み方 |
|---|---|
| 1 か、属性が無い | ふつうの行列の掛け算 |
| 0 | 移動と尺度に、親の「受け継ぐ尺度」を軸ごとに掛け、親の尺度を含めない世界の行列に続ける |
| 2 | 移動は 0 と同じ。尺度には、すぐ上の親の分を入れず、親が受けた尺度の出どころのものを掛ける |

子に渡す「受け継ぐ尺度」は直した後の尺度、値 1 の節では自分の局所の尺度。出どころは公開の OSS の ufbx (MIT / パブリックドメイン) の読み方です。
- 形にだけ掛ける変換: `GeometricTranslation`・`GeometricRotation`・`GeometricScaling` (T * R * S。子には伝えない)。
- `Visibility` が 0 の Model は描かない。行列式が負なら三角形の向きを裏返し、法線は逆転置行列で変換する。

### 4.5 形 (Geometry)

- Model につながる `Geometry` のうち、細かい種類が `Mesh` か `Vertices` を持つ最初のものを使う。`Line`・NURBS は描かず数える。`Shape` (形の変化) は単独では描かず、重みがあれば元の形に当てる (4.7)。6.x は Model の節自身が `Vertices` を持つ (推測)。
- `Vertices`: f64 × 3 の並び。`PolygonVertexIndex`: 多角形の頂点の番号で、**各多角形の最後の番号は −(i + 1)** (i = −値 − 1)。扇の形に三角形に分ける。3 点未満や範囲外の番号を含む面は描かない。
- 層は最初のもの 1 つだけ使う:

| 層 | 値の節 | 番号の節 |
|---|---|---|
| LayerElementNormal | Normals (f64 × 3) | NormalsIndex |
| LayerElementUV | UV (f64 × 2) | UVIndex |
| LayerElementMaterial | Materials (i32) | — |

- `MappingInformationType`: `ByPolygonVertex` (既定。多角形の頂点の通し順)・`ByVertice` / `ByVertex` (頂点の番号。UV は `ByControlPoint` も)・`ByPolygon` (多角形の順)・`AllSame`。
- `ReferenceInformationType` が `IndexToDirect` (か `Index`) なら番号の節を経由して値を引く。
- 法線が 1 つでも引けなければ、その形は面ごとの法線にする。UV が引けなければ (0, 0)。
- 材質の番号は、Model につながる `Material` の**つながりの順**の番号。範囲外は最初の材質。材質の層が `AllSame` なら最初の値を全部に使う。

**頂点の色** (LayerElementColor。ほぼ確か): 複数あれば最初のもの。Colors は f64 4 つで 1 色 (赤・緑・青・不透明度)、番号は ColorIndex。写しの決まりは法線・UV と同じで、ByPolygon は番号 (無ければ値) の個数が多角形の頂点の総数と同じなら角ごとの色とみなします。面の色は角の色の平均にし、材質の色と掛け合わせます (掛け合わせは推測。不透明度は使いません)。色が引けない角は数えず、1 つも引けない面は材質の色のままです。色の組が 1,024 を超えた後の面は、色を粗くまとめます。

### 4.6 材質と画像

| 項目 | 読み方 | 確かさ |
|---|---|---|
| 色 | `DiffuseColor`、無ければ `Diffuse` (0〜1)。どちらも無ければ灰色 (0.72) | ほぼ確か |
| 不透明度 | `Opacity`。無ければ `TransparencyFactor` が 0〜1 の間のとき 1 − 値。下限 0.05 | ほぼ確か |
| 画像 | 材質につながる `Texture` のうち、OO か、値の名前に diffuse・base・tex_color_map を含む OP の最初のもの | ほぼ確か |
| 中身 | Texture につながる `Video` の `Content` (2 進は生のバイト、文字は base64 の文字列)。無ければファイル名の最後の部分 (小文字で比べる) が同じ別の Video の中身 | 確か |
| ファイル名 | `RelativeFilename` → `FileName` (Video は `Filename` も)。中身が無ければ同じフォルダーから名前で探す | ほぼ確か |
| 繰り返し | `WrapModeU`・`WrapModeV`: 0 は繰り返し、ほかは端で止める | ほぼ確か |
| 拡大・移動 | `Scaling`・`Translation`。無ければ Texture 直下の `ModelUVScaling`・`ModelUVTranslation`。u' = sx·u + tx、v' = 1 − (sy·v + ty) (画像は上が原点なので v を反転) | ほぼ確か |

回転などの画像の変換は読まない。

### 4.7 そのほか

- 形の変化 (ブレンドシェイプ。0.14491): 形 (`Geometry`) ← `Deformer` の `BlendShape` ← `BlendShapeChannel` ← `Shape` とつながります。頂点 = 元の頂点 + `DeformPercent` / 100 × ずれ。1 つのチャンネルに形が複数 (中間の形) あるときは、`FullWeights` / 100 を各形の目標の重みにして、間を直線で内挿します。Blender の書き出しは、形が 1 個のときの `FullWeights` が頂点ごとの重み (%) です。
- 作った側: `FBXHeaderExtension` の `Creator` (無ければ一番上の `Creator`)、`SceneInfo` の属性 `LastSaved|ApplicationName` か `Original|ApplicationName`。
- Qolédé の安全の上限: 節の深さ 256、節の数 1 億、配列 1 つの展開後 1 GB、三角形 2,000 万、画像 64 枚・1 枚 64 MB。

## 5. まだ分からないこと・実装していないこと

1. アニメーション・骨 (スキン) は読んでいない (元の姿勢で描く。形の変化は 4.7 のとおり、残っている重みだけを当てる)。線・NURBS の形、照明・カメラ、2 層目以降の層は**実装していない**。
2. FBX 6.x のバイナリの細部 (OSS の側も確かめきれていない)。版 3000〜5999 は 0.14401 から読みます (4.0。版 5800 の向きと単位は推測)。ビッグエンディアンの 2 進は 0.14491 から読みます (ヘッダーの位置 22 のバイトが 0 でなければ、版を含む数は全部ビッグエンディアン)。
3. FBX 6.1 の 2 進の見本は無い (assimp の試験の見本にも無い)。

### どちらとも決められていないこと

候補はあるものの、今ある手がかりでは選べない点です。右の欄のものが手に入れば決められます。

| 点 | 候補 | 決めるのに要るもの |
|---|---|---|
| 版 5800 で `Fbx_Root` が無いファイルの上の向きと単位 | Z が上は推測 (3ds Max の書き出ししか見ていない)。単位は分からない | ほかのソフトが書き出した版 5800 と、実寸の分かる模型 |

## 6. 見本での確かめ (2026-12-12、0.2681)

assimp (BSD-3-Clause) の試験の見本 (2 進 7.4・7.5・7.7、文字 7.5・7.7) を tests/unit/mesh-assimp-3231.test.ts で読み、三角形の数と大きさを assimp で読んだものと突き合わせた。三角形の数はすべて同じ、大きさも単位と上の向きの直しを戻すと同じだった。途中で次の 3 つが見つかり、0.2681 で直した。

| 見つかったこと | 決まり |
|---|---|
| 埋め込み画像 (Video の Content) の base64 を `"…","…"` に分けて書いた文字の FBX | 分けた一つ一つが = の詰め物で終わる別々の base64。一つずつ解いてつなぐ (確か。assimp と同じ) |
| 面に繋がった Video に中身が無く、同じ名前の別の Video に中身がある (3ds Max の書き出し) | 画像の名前で引く (確か。assimp・three.js と同じ) |
| 画像の拡大・移動が Texture の直下の ModelUVScaling・ModelUVTranslation にある古い書き方 | Properties70 の Scaling・Translation が無いときに使う (ほぼ確か。assimp と同じく Properties70 が勝つ) |

