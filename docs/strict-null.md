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

## 直す候補 (動きを変える直し)

0.374 で下の 5 か所を直した (試験は tests/unit/null-cases.test.ts)。

| 場所 | 何が起きえたか | 0.374 の直し |
| --- | --- | --- |
| office-core/14-open.ts (readJtd(cfb.stream('DocumentText')!)) | 本文の流れが無い一太郎ファイル | readJtd が前から null を確かめて「本文が見つかりません」と出していた (動きは同じ)。readJtd が null を受ける型にし、! を外した |
| office-core/03-xlsx.ts (decodeRange(at(m, 'ref')!) など) | ref の無い結合・リンクで "null" を範囲として読む | 範囲・関係 ID の無い結合・リンク・図は飛ばす |
| office-core/00-prelude.ts (readRels の m.set(r.getAttribute('Id')!)) | Id の無い関係が null のキーで入る | Id の無い関係は入れない |
| office-core/05-dml.ts (lineOf の color!) | lnRef (idx > 0) だけで色の子が無いと例外 | 色が無ければ黒の線にする |
| app/01-cad-renderer.ts (renderDimensionFromPoints) | 点の欠けた寸法で例外 (図面の描画が止まりうる) | 寸法線の点が欠けていたら描かない。定義点・文字の位置が欠けていたら寸法線の点で代える |
