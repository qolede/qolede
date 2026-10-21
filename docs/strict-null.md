# null の検査 (strictNullChecks) の進め方

0.353 から tsconfig.json は strict。null の検査だけはファイルごとに済ませ、済んだファイルを
strict-files.json に載せて tools/strict-check.mjs で見張った。0.373 で全部のファイルが済み、tsconfig.json にも入れた。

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

## 直す候補 (動きを変える直し。strict が済んでから)

| 場所 | 何が起きうるか |
| --- | --- |
| office-core/14-open.ts (readJtd(cfb.stream('DocumentText')!)) | 本文の流れが無い一太郎ファイルで readJtd が null を読んで例外になる (いまは読み込み失敗として出る) |
| office-core/03-xlsx.ts (decodeRange(at(m, 'ref')!) など) | ref の無い結合・リンクで "null" を範囲として読む |
| office-core/00-prelude.ts (readRels の m.set(r.getAttribute('Id')!)) | Id の無い関係が null のキーで入る |
| office-core/05-dml.ts (lineOf の color!) | 線の書式が lnRef (idx > 0) だけで色の子が無いと、color が null のまま color.color を読んで例外になる |
| app/01-cad-renderer.ts (renderDimensionFromPoints の fp1・fp2・defPt・textMidpoint の !) | ブロックの無い寸法で点の欠けたもの (DXF などで null の点) が来ると、textMid.y などを読んで例外になる |
