# ファイル形式の覚え書き

Qolédé を作る中で分かったファイル形式の中身を、形式の種類ごとに 1 本ずつまとめたものです。書き方は LibreDWG の dwg.spec、ezdxf の DXF Internals、一太郎・Jw_cad の OSS の形式資料などにならい、バイトの並びと、実物で確かめた事実・その確かさを並べます。

- **仕様書の無い形式** (一太郎・Jw_cad・DynaCAD など) は、見本の解析と OSS の資料から分かった並びを、できるだけ全部書きます。
- **仕様書のある形式** (DXF・SXF・TIFF など) は仕様書を写さず、仕様書へのリンクを置き、**実物が仕様と違う所・仕様に書かれていない所・Qolédé の扱い**だけを書きます。

対応する形式の一覧と扱いは [../format-catalog.md](../format-catalog.md) にあります。

どの文書にも、**まだ分からないこと・実装していないこと**の章があり、冒頭にその章の番号を書いています。候補はあってもどれが正しいか決められない点は、その章の「どちらとも決められていないこと」の表に、決めるのに要るものと一緒に書いています。文中の表の確かさが「不明」「推測」の欄も、これから調べる余地のある所です。

## 一覧

| ファイル | 形式 | 仕様書 |
|---|---|---|
| [ichitaro-jtd.md](ichitaro-jtd.md) | 一太郎 (.jtd・.jtt・.jtdc・.jttc、古い .jfw・.jbw・.jaw・.jsw・.jxw) | 無し |
| [hanako-jhd.md](hanako-jhd.md) | 花子 9 以降の図面 (.jhd・.jhdc・.jhtc) | 無し |
| [hanako-old.md](hanako-old.md) | 花子の古い図面 (.jbh・.jah・.jsh) | 無し |
| [sanshiro-jsd.md](sanshiro-jsd.md) | 三四郎 8 以降のブック (.jsd・.jst) | 無し |
| [sanshiro-jac.md](sanshiro-jac.md) | 古い三四郎のワークシート (.jac) | セルの見出しだけ libwps (Multiplan) |
| [lotus-123.md](lotus-123.md) | Lotus 1-2-3 のワークシート (.wks・.wk1・.wj2・.wk3・.wj3・.wk4・.123) | 英語版の記録の並びは libwps、日本語版の所は無し |
| [jw-cad.md](jw-cad.md) | Jw_cad (.jww・.jwc・.jws・.jwk) | JWW は Jw_cad の作り手の説明 (jwdatafmt) だけ、ほかは無し |
| [jw-cad-jww.md](jw-cad-jww.md) | Jw_cad Windows 版の図面と図形 (.jww・.jws) | 作り手の説明 (jwdatafmt)、ほかは無し |
| [jw-cad-dos.md](jw-cad-dos.md) | DOS 版 Jw_cad の図面と図形 (.jwc・.jwk) | 無し |
| [dynacad-dcz.md](dynacad-dcz.md) | DynaCAD (.dcz・.bcz・.pzd) | 無し |
| [djvu.md](djvu.md) | DjVu (.djvu・.djv) | 有り (決まっていない細部は DjVuLibre に合わせた) |
| [dwg.md](dwg.md) | AutoCAD DWG (.dwg) | ODA の資料 (作り手のものではない) |
| [dxf.md](dxf.md) | AutoCAD DXF (.dxf) | 有り |
| [sxf.md](sxf.md) | SXF (.sfc・.sfz・.p21・.p2z・.saf) | 有り |
| [dgn.md](dgn.md) | MicroStation DGN V8 と V7 の要点 (.dgn) | V8 は無し (V7 は公開の資料あり) |
| [fbx.md](fbx.md) | FBX (.fbx) | 無し |
| [3ds.md](3ds.md) | 3D Studio (.3ds) | 無し |
| [mobi-azw3.md](mobi-azw3.md) | Mobipocket・Kindle の電子書籍 (.mobi・.prc・.azw・.azw3) | 無し (公開の解析資料) |
| [tiff.md](tiff.md) | TIFF・GeoTIFF (.tif・.tiff) | 有り |
| [emf-wmf.md](emf-wmf.md) | Windows のメタファイル (.emf・.wmf・.emz・.wmz、EMF+) | 有り |
| [shapefile-dbf.md](shapefile-dbf.md) | Shapefile と dBASE の表 (.shp・.shx・.dbf・.prj・.cpg・.dbt・.fpt) | 有り |
| [legacy-office.md](legacy-office.md) | Word 6.0 / 95 の .doc、Excel 5.0 / 95 の .xls (BIFF5)、Word 97 以降と BIFF8 で仕様だけでは表示が合わない所 | 一部のみ |
| [ppt.md](ppt.md) | PowerPoint 97〜2003 の .ppt で仕様だけでは表示が合わない所 | 有り |
| [ooxml.md](ooxml.md) | Office Open XML (.docx・.xlsx・.pptx) と Office の XML 文書で仕様だけでは足りない所 | 有り |
| [odf.md](odf.md) | OpenDocument (.odt・.ods・.odp・.odg など) で仕様だけでは足りない所 | 有り |
| [ms-project.md](ms-project.md) | MS Project の計画 (.mpp・.mpt) | 無し (XML は有り) |
| [visio.md](visio.md) | Visio の図面 (.vsd・.vss・.vst・.vsdx・.vsdm・.vsx) | XML の形式は有り、バイナリは無し |
| [archives.md](archives.md) | 書庫とディスクのイメージ (.zip・.lzh・.tar・.gz・.7z・.rar・.iso・.udf) | 有り (LZH を除く) |
| [tex-dvi.md](tex-dvi.md) | TeX の DVI・LaTeX の文書 (.dvi・.tex) | 有り (DVI。日本語の拡張は pTeX の資料) |
| [dm.md](dm.md) | 数値地形図データ (DM・拡張 DM、.dm・.dmi) | 有り |
| [sima.md](sima.md) | SIMA (測量データ共通フォーマット、.sim・.sima) | 有り (Qolédé は見本から読み解いた) |
| [landxml.md](landxml.md) | LandXML 1.2・J-LandXML | 有り |
| [point-clouds.md](point-clouds.md) | 点群 (LAS・LAZ・COPC・E57・PTX・PCD・PLY・文字の点群) | 文字の点群を除き有り |
