# ファイル形式の覚え書き

Qolédé を作る中で分かったファイル形式の中身を、形式の種類ごとに 1 本ずつまとめたものです。書き方は LibreDWG の dwg.spec、ezdxf の DXF Internals、一太郎・Jw_cad の OSS の形式資料などにならい、バイトの並びと、実物で確かめた事実・その確かさを並べます。

- **仕様書の無い形式** (一太郎・Jw_cad・DynaCAD など) は、見本の解析と OSS の資料から分かった並びを、できるだけ全部書きます。
- **仕様書のある形式** (DXF・SXF・TIFF など) は仕様書を写さず、仕様書へのリンクを置き、**実物が仕様と違う所・仕様に書かれていない所・Qolédé の扱い**だけを書きます。

対応する形式の一覧と扱いは [../format-catalog.md](../format-catalog.md) にあります。

## 一覧

| ファイル | 形式 | 仕様書 |
|---|---|---|
| [ichitaro-jtd.md](ichitaro-jtd.md) | 一太郎 (.jtd・.jtt・.jtdc・.jttc) | 無し |
| [jw-cad.md](jw-cad.md) | Jw_cad (.jww・.jwc・.jws・.jwk) | JWW は Jw_cad の作り手の説明 (jwdatafmt) だけ、ほかは無し |
| [dynacad-dcz.md](dynacad-dcz.md) | DynaCAD (.dcz・.bcz・.pzd) | 無し |
| [dwg.md](dwg.md) | AutoCAD DWG (.dwg) | ODA の資料 (作り手のものではない) |
| [dxf.md](dxf.md) | AutoCAD DXF (.dxf) | 有り |
| [sxf.md](sxf.md) | SXF (.sfc・.sfz・.p21・.p2z・.saf) | 有り |
| [dgn.md](dgn.md) | MicroStation DGN V8 (.dgn) | 無し (V7 は公開の資料あり) |
| [fbx.md](fbx.md) | FBX (.fbx) | 無し |
| [3ds.md](3ds.md) | 3D Studio (.3ds) | 無し |
| [tiff.md](tiff.md) | TIFF・GeoTIFF (.tif・.tiff) | 有り |
| [shapefile-dbf.md](shapefile-dbf.md) | Shapefile と dBASE の表 (.shp・.shx・.dbf・.prj・.cpg・.dbt・.fpt) | 有り |
| [legacy-office.md](legacy-office.md) | Word 6.0 / 95 の .doc、Excel 5.0 / 95 の .xls (BIFF5) | 一部のみ |
| [archives.md](archives.md) | 書庫とディスクのイメージ (.zip・.lzh・.tar・.gz・.7z・.rar・.iso・.udf) | 有り (LZH を除く) |

## 書き方の決まり

- 確かさを 3 段で書く: **確か** (仕様書・作者の資料にあり、実物で確かめた) / **ほぼ確か** (OSS の資料・解析と一致し、実物でも成り立った) / **推測** (見本から決めた、または見本が足りない)。形式によって言い回しが少し違うので、各ファイルの頭の表を見てください。
- 数は特に書かなければリトルエンディアン。位置は 0 から数えるバイト位置 (16 進は 0x を付ける)。
- 括弧の中の 0.NNNN は、その事実を取り入れた Qolédé の版 (コミットの件名の版) です。経緯はその版のコミットと docs/changes を見てください。
- 見本のファイル名・中身、人・会社・工事・土地の名前は書かない。見本から分かったことは、一般の構造として書く。
- 他の OSS のコードは写さない。参考にした OSS は名前とライセンスを書き、詳しくは ATTRIBUTION.md に従う。
- 新しく分かったことは、その形式のファイルに足す (新しいファイルを作るのは、新しい形式の種類のときだけ)。
