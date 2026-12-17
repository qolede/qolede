# FBX (.fbx) の形式

FBX の作り手はファイルの並びの仕様を公開していません (公開されているのは SDK の API の説明だけ)。Qolédé の読み取り src/mesh/fbx.ts (0.1168 から) は、ezpzfile-cad 0.1.0 (MIT) の src/cad/mesh/fbx.ts を写したもので、その作者は**見本のファイルを 1 バイトずつ解析して並びを決めた**と書いています (ezpzfile-cad の NOTEBOOK.md)。Qolédé 自身は並びを解析していません。2026-12-12 (0.2681) に assimp の試験の見本で確かめた結果を 6 節に足しました。

## 確かさと出典

| 確かさ | 意味 |
|---|---|
| **確か** | 公開の SDK の説明にある (値の意味) |
| **ほぼ確か** | OSS の解析で決めた並びで、Qolédé はそれを写して使っている (2026-12-12 に assimp の試験の見本で読めることは確かめた。6 節) |
| **推測** | OSS の側でも「できる範囲で (best effort)」としている所 |

| 略号 | 出典 |
|---|---|
| ソース | src/mesh/fbx.ts (0.1168 で写し、0.1281 で上限を足した) |
| ezpzfile-cad | ezpzfile-cad 0.1.0 (MIT) の src/cad/mesh/fbx.ts と NOTEBOOK.md |
| SDK | Autodesk の FBX SDK の API の説明 (FbxNode・FbxAxisSystem・FbxSystemUnit など)。値の意味だけに使われている |

数値はリトルエンディアン。

---

## 1. 見分け (ほぼ確か)

- バイナリ: 先頭 20 バイト `Kaydara FBX Binary  ` (空白 2 つ)、続いて 0x00 0x1A 0x00、23 バイト目の u32 = 版 (7400 など)。本体は 27 バイト目から。
- 文字 (ASCII): 先頭 4 KB に `; FBX 7.x.x` の注釈か、`FBXHeaderExtension: {` と `FBXVersion: 数` がある。

## 2. バイナリの節 (ほぼ確か)

```
版 < 7500:  u32 終わりの位置 | u32 値の数 | u32 値の並びの長さ | u8 名前の長さ | 名前 | 値… | 子の節… (13 バイトの頭)
版 >= 7500: u64 終わりの位置 | u64 値の数 | u64 値の並びの長さ | u8 名前の長さ | 名前 | 値… | 子の節… (25 バイトの頭)
終わりの位置 = 0 の頭 (全部 0) が子の並びの終わりの印
```

値は 1 バイトの型の文字の後に中身:

| 型 | 中身 |
|---|---|
| Y | i16 |
| C | 1 バイトの真偽 |
| I / F / D / L | i32 / f32 / f64 / i64 |
| f・d・l・i・b | 配列: u32 数・u32 符号化 (1 = zlib)・u32 中身の長さ・中身 (f32・f64・i64・i32・真偽) |
| S | u32 長さ・文字 (UTF-8) |
| R | u32 長さ・生のバイト |

## 3. 文字の形 (ほぼ確か)

- `名前: 値, 値, … { 子 }` の入れ子。`;` から行の終わりまでは注釈。`*N { a: … }` は N 個の数の並び。
- FBX 6 の文字の形では、数の並びが値として並ぶ。6.x は「できる範囲で」(推測)。

## 4. 中身の組み立て (確か〜ほぼ確か)

| 節 | 意味 | 確かさ |
|---|---|---|
| GlobalSettings の Properties70 | UpAxis・UpAxisSign (上の向き)、UnitScaleFactor (1 単位あたりの cm) | 確か (SDK) |
| Objects の Model・Geometry・Material | 物の木の節。(番号, 名前, 種類) が値 | ほぼ確か |
| Connections の C | (種類, 子の番号, 親の番号)。OO = 物どうし、OP = 物と値 | ほぼ確か |
| Properties70 の P / Properties60 の Property | (名前, 型, 札, 旗, 値…) / (名前, 型, 旗, 値…) | ほぼ確か |
| Geometry の Vertices | 頂点の f64 × 3 の並び | ほぼ確か |
| PolygonVertexIndex | 多角形の頂点の番号。**多角形の最後の番号は −(i + 1)** で持つ | ほぼ確か |
| LayerElementNormal・LayerElementMaterial | MappingInformationType (ByPolygonVertex・AllSame など)・ReferenceInformationType (Direct・IndexToDirect) と値の並び | ほぼ確か |
| 6.x | Geometry が無く、Model の節自身が Vertices を持つ | 推測 |

- 置き方の変換 (SDK の FbxNode の説明): `T * Roff * Rp * Rpre * R * Rpost⁻¹ * Rp⁻¹ * Soff * Sp * S * Sp⁻¹`。回転の順 (RotationOrder) 0 = XYZ (X が最初に効く) … 5 = ZYX。**確か** (SDK)。

## 5. まだ分からないこと (Qolédé で描いていないもの)

1. アニメーション・骨 (スキン)。テクスチャ (画像の貼り付け) は 0.2062 から描く。
2. FBX 6.x のバイナリの細部 (OSS の側も確かめきれていない)。
3. FBX 6.1 の 2 進の見本は無い (assimp の試験の見本にも無い)。

## 6. 見本での確かめ (2026-12-12、0.2681)

assimp (BSD-3-Clause) の試験の見本 (2 進 7.4・7.5・7.7、文字 7.5・7.7) を tests/unit/mesh-assimp-2681.test.ts で読み、三角形の数と大きさを assimp で読んだものと突き合わせた。三角形の数はすべて同じ、大きさも単位と上の向きの直しを戻すと同じだった。途中で次の 3 つが見つかり、0.2681 で直した。

| 見つかったこと | 決まり |
|---|---|
| 埋め込み画像 (Video の Content) の base64 を `"…","…"` に分けて書いた文字の FBX | 分けた一つ一つが = の詰め物で終わる別々の base64。一つずつ解いてつなぐ (確か。assimp と同じ) |
| 面に繋がった Video に中身が無く、同じ名前の別の Video に中身がある (3ds Max の書き出し) | 画像の名前で引く (確か。assimp・three.js と同じ) |
| 画像の拡大・移動が Texture の直下の ModelUVScaling・ModelUVTranslation にある古い書き方 | Properties70 の Scaling・Translation が無いときに使う (ほぼ確か。assimp と同じく Properties70 が勝つ) |

