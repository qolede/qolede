# null の検査 (strictNullChecks) の進め方

0.353 から tsconfig.json は strict。null の検査だけはファイルごとに済ませ、済んだファイルを
strict-files.json に載せて tools/strict-check.mjs で見張った。0.373 で全部のファイルが済み、tsconfig.json にも入れた。
0.1516 で strict-files.json と tools/strict-check.mjs を外した (tsconfig.json の検査と同じものを 2 回走らせていたため)。

## 決めごと

この段階は「型だけを直す (動きは変えない)」。判定や既定の値を足すと動きが変わるので、ここではしない。

1. **本当に null・undefined になりうる値は、型にそのまま書く** (`| null`・`| undefined`・重ね書きの型)。
   例: CadDimension の点・CadText.alignPt、onOff・num、findRecordNode、PDF の合言葉。
2. **`!` は、今のコードが「ある」と決めて使っている所だけに付ける**。
   has で確かめてからの get、ページにある部品 (getElementById)、前の行で確かめた値、作ったばかりの canvas の getContext など。
3. tools/ts-null-bang.mjs (指摘された式に `!` を付ける下ごしらえ) を使ったときは、付けた所を全部見直し、
   1 に当たるものは型を直す。
4. `!` を付けたが、実は null が来うる (例外や変な表示になりうる) と見えた所は、下の「直す候補」に書く。
   strict が済んだ後、動きを変える直しとして別に相談する。

## 直す候補 (動きを変える直し)

0.374 で下の 5 か所を直した (試験は tests/unit/null-cases.test.ts)。

| 場所 | 何が起きえたか | 0.374 の直し |
| --- | --- | --- |
| office-core/office-open.ts (readJtd(cfb.stream('DocumentText')!)) | 本文の流れが無い一太郎ファイル | readJtd が前から null を確かめて「本文が見つかりません」と出していた (動きは同じ)。readJtd が null を受ける型にし、! を外した |
| office-core/ooxml/xlsx.ts (decodeRange(at(m, 'ref')!) など) | ref の無い結合・リンクで "null" を範囲として読む | 範囲・関係 ID の無い結合・リンク・図は飛ばす |
| office-core/common/prelude.ts (readRels の m.set(r.getAttribute('Id')!)) | Id の無い関係が null のキーで入る | Id の無い関係は入れない |
| office-core/dml/render.ts (lineOf の color!) | lnRef (idx > 0) だけで色の子が無いと例外 | 色が無ければ黒の線にする |
| app/formats/cad/cad-renderer.ts (renderDimensionFromPoints) | 点の欠けた寸法で例外 (図面の描画が止まりうる) | 寸法線の点が欠けていたら描かない。定義点・文字の位置が欠けていたら寸法線の点で代える |

## `!` の置き換え (0.381〜0.388)

0.373 の時点で 701 か所あった `!` (「必ずある」の印) を、値を確かめる書き方に置き換えた。
- 読み取り部 (CAD・TIFF・PDFium・Office・一太郎): 値が欠けた壊れたファイルでは、飛ばす・既定の値にする・理由を出す。
- 画面の側: ページの部品は `pageEl(id)`、ファイルの中身は `fileOf(fd)`、あるはずの値は `must(値, '何')` で取り出す。
  無ければ、何が無いかを書いた例外になる (0.380 までは「null のプロパティは読めない」という分かりにくい例外)。
- 段落と表 (JtdxPara・JtdxTable)、1 本と 2 本の指 (TouchGesture)、写真の行と見出し (AuthItem) は、2 通りの型に分けた。

0.388 の時点で残した `!` は 6 か所。どれも「最初に使う前に必ず入れる」値の初期値 (`null!`):
DWG の読み取りの objectsData (dwg-2004・2007・2010)、docx・doc・一太郎の組版の最初の用紙 (page-flow・doc・jtd-layout)。

その後の版で `!` はまた増え、0.6212 では src (src/vendor を除く) の 90 ファイルに 390 か所ある
(Map の has の後の get、配列の決まった位置、図形の読み取りの途中の値など)。今の `!` を禁じる検査は無い。
`null!` は 6 か所: DWG の objectsData (dwg-2004・2007・2010)、doc・page-flow の最初の用紙、
PDFium の Worker の包んだ関数群 (pdfium/worker-glue.ts の M。init の後に使う)。一太郎の組版 (jtd-layout) の最初の用紙は、
今は初めから値を入れている (`null!` ではない)。
