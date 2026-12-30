# 名前の決まり (0.997 から)

ソースのフォルダー名・ファイル名・関数名・クラス名などの決まり。0.997 から段に分けて今の名前をこれに寄せていく (下の「進め方」)。新しく足すファイル・名前は、今からこれに従う。

## ファイルとフォルダー

1. **番号は、並び順に意味がある所だけに使う。** `src/manifest.json` の順につなぐ `src/html/`・`src/styles/` には番号を付ける (CSS は後に書いたものが勝つ)。TypeScript のファイルには付けない。TypeScript の読み込みの順は、各フォルダーの `index.ts` の export の順で決まる。この順は名前の整理では変えない。
2. **ファイル名は英小文字のケバブケース** (`geo-overlay.ts`)。主役の export の名前に合わせる (`GeoOverlay` → `geo-overlay.ts`)。ただし区分けのフォルダーの名前は、ファイル名の頭に重ねない (`cad-engine/dwg/bits.ts` の export は `DwgBitReader` のまま。下の「区分けのフォルダー」)。1 つのファイルに 1 つの話題。大文字は使わない (Windows では大文字と小文字だけの違いを取りこぼすため)。
3. **`src/app` は区分けのフォルダーに置く** (2026-12-05 作者の決定)。
   - `base/`: 土台。状態・設定・ファイルの記録。画面の部品を読まない
   - `shell/`: 画面の枠と操作。起動・ツールバー・木・印刷・パネル
   - `delivery/`: 成果品として扱う所。フォルダの読み込み・区分・管理項目・信憑性確認・ZIP・比べ合わせ
   - `formats/<形式>/`: 形式ごとの表示 (`pdf`・`image`・`office`・`text`・`data`・`landxml`・`geo`・`points`・`media`・`ifc`・`step`・`cad`・`geotech`・`ebook`・`xdw`・`djvu`。`ebook` は 0.1140、`xdw` は 0.2662、`djvu` は 0.12341 から)
4. `src/cad-engine`・`src/office-core`・`src/tiff`・`src/common`・`src/entry` は、名前の整理ではフォルダーを分けず、番号だけを外した。その後 `src/office-core` には、ファイルが多い形式の下のフォルダー (`mdb`・`mpp`・`visio`、0.3501〜) ができた。`src/mesh`・`src/occt`・`src/ios`・`src/pdfium` (Worker と部品の接続) にも番号は付けない。
5. 試験のファイル名は今のままにする (`review-0653-dxf.test.ts` の版番号は、どのレビューで足したかの記録)。

## 区分けのフォルダー (仮の版。移すのは段 1・2)

13. **Rust と TypeScript は同じ区分けの名前を使う。** `rust/kernels/src` と `src/cad-engine`・`src/office-core`・`src/common` を、形式と用途のフォルダーに分ける。どのファイルがどこへ行くかは `docs/layout.tsv`。
    - 図面: `cad/{common,dwg,dxf,sxf,jww,dcz,dwf}` (TypeScript は `cad-engine/{common,dwg,dxf,sxf,jww,dcz,dgn,dwf,geo}`)
    - Office: `office/{common,ooxml,word,excel,odf,visio}`・`jtd`・`hanako`・`sanshiro` (TypeScript は `office-core/{common,ooxml,dml,word,excel,odf,jtd,old}`)
    - そのほか (Rust): `base`・`codec`・`archive`・`image`・`media`・`book`・`mesh`・`points`・`geo`・`delivery`
14. **同じ形式・同じ役のファイルは、2 つの言語で同じ名前にする** (`cad/dwg/bits.rs` と `cad-engine/dwg/bits.ts`)。Rust のファイル名は英小文字と下線。
15. **フォルダーの名前はファイル名の頭に重ねない** (`dwg_ent.rs` → `cad/dwg/ent.rs`)。頭を外すと意味が無くなる名前は、中身を言う名前にする (`dwg.rs` → `cad/dwg/pages.rs`)。
16. **TypeScript の尾** (段 4): WebAssembly の部品を呼ぶだけのファイルは `-wasm`、重い仕事を Worker に回すファイルは `-offload`、Worker の本体は `-worker`。
17. **Rust の export する関数は `<区分>_<動詞か対象>`** (段 4)。3 文字以下の略語を頭にしない (`pe_…` → `e57_scan_…`)。
18. 移すだけの版では、中身・export の名前・クラス名を変えない。

## 識別子

6. 型・クラス・名前空間のオブジェクト (`export const X = {…}`) は PascalCase、関数と変数は camelCase、定数は大文字のスネーク (`POINT_CAP`)。`const X = {…}` の型は `XType` と書く。
7. **動詞をそろえる。**
   - `read`: バイト列や文字列から、画面を使わずにデータを作る (`ifc-read.ts`・`readIfc`)。
   - `view`: 画面の部品 (`ifc-view.ts`・`IfcView`)。
   - `draw`: SVG や Canvas に描くだけのもの (`boring-draw.ts`)。
   - `cad-engine` では、形式の入口を `XxxReader`、版や部分ごとの読み手を `XxxParser` とする (`DwgReader` と `Dwg2000Parser`)。
   - `parse`・`scan`・`show`・`display`・`open` は新しいファイル名に使わない。
8. **略語は頭だけ大文字** (`Pdf`・`Xml`・`Ui`・`Gl`)。2 文字の略語も同じ (`TouchUi`)。
9. **export する名前は、プロジェクト全体で 1 つの意味にする。** 別のファイルに同じ名前の export を作らない。`compile`・`open`・`Layer` のような一般の言葉だけの名前は export せず、形式の名前を前に付ける (`openOffice`・`BoringLayer`)。
10. **読めない略し方をしない。** 3 文字以下の名前を export しない (`St`・`oa` など)。`Dm`・`Ifc`・`Shp` など形式の名前は例外。
11. **ローマ字を使わず英語にする** (`izonChar` → `machineDependentChar`)。形式の名前 (`Jww`・`Jtd`・`Sima`) はそのまま。
12. **固有名詞は入れない。** 試験の名前に固有名詞にあたる語が要るときは、文字数分の「〇」にする。

## 名前を変えないもの

保存された設定や画面との約束なので、変えると挙動が変わる。

- `localStorage` の鍵 (`edeliv-…`)・IndexedDB の名前
- CSS のクラス名・要素の id (`qd-…`・`tb-…` など。回帰試験もこれで部品を探す)
- Worker とのメッセージの文字列・`data-*` の属性
- 同梱の束の名前 (`qd-*-pack.b64`)・配る HTML の名前 (`Qolede0NNN.html`)
- `docs/changes/` の過去の記述と、注釈の【追加 0.xxx】【変更 0.xxx】の中の古い名前 (履歴。古い名前は `docs/renames.tsv` で引く)

## 進め方

| 段 | 版 | 内容 |
|---|---|---|
| 0 | 0.997 | この決まり・対応表 `docs/renames.tsv`・道具 `tools/rename-apply.mjs`・`tools/rename-check.mjs` を用意。制御文字をそのまま書いていた 3 ファイルをエスケープに直す |
| 1 | 0.998 | `src/app` の `base/`・`shell/` |
| 2 | 0.999 | `src/app` の `delivery/`・`formats/` |
| 3 | 0.1000 | `cad-engine`・`office-core` の番号を外す |
| 4 | 0.1001 | `src/html` の番号だけの 4 つに名前を付け、出力に入る注釈の道筋を直す |
| 5 | 0.1002〜 | 識別子 (ぶつかり → 広すぎる・短すぎる名前 → 略語とローマ字 → 動詞) |
| 6 | その後 | 中身の移し替え (1 か所で 1 版) |

各段は前の段が main に入ってから始め、1 段ごとに作者の確認を待った。版の割り当ては目安で、実際は段 5 が 0.1002〜0.1005、段 6 が 0.1006〜0.1011。名前の整理は 0.1011 (2026-12-05) ですべて終わった。その後に決まりに合わせた名前の変更 (0.1012 のレビュー、0.1563 の同じ名前の export の分け方) も `docs/renames.tsv` に足してある。

### ファイル名の段の手順

```
(docs/renames.tsv に「版 file 古い道筋 新しい道筋」の行を足す)
node tools/rename-apply.mjs 0NNN --dry    # 何をするか
node tools/rename-apply.mjs 0NNN          # git mv と import・道筋の書き換え。最後に古い名前が残る行を出す
(残った行のうち、今を説明している注釈と、試験の src('23-start.ts') のような組み立てた道筋を手で直す。履歴の注釈は残す)
(tools/deps-check.mjs の決まりはファイル名の正規表現で書いてあるので、新しい名前に合わせて直す。合わないと決まりが黙って効かなくなる)
(BUILD.md の「src/app/ の中身」の表・docs/css.md・docs/strict-null.md も直す)
npm run typecheck && npm run deps && npm test
node tools/rename-check.mjs origin/main   # 前の版の出力を対応表で置き換えると、今の出力とバイト単位で同じか (手元の main が古いときは origin/main)
git diff -M --stat origin/main            # 全部が名前の変更 (R) として数えられているか
```

- 他の枝 (古い名前のまま作った枝) を新しい main に載せ直すときも、その枝で `node tools/rename-apply.mjs 0NNN` を当てる。
- `rename-check` は、前の版のソースを `.rename-check/` に取り出し、版番号の行だけ今のものにそろえて組み立てる。違いが無ければ、画面の回帰試験 (regress・compare) は省いてよい。
- 【0.998】`rename-apply` は注釈の中の番号付きの名前だけの記述 (「23-start が渡す」) も新しい名前 (`shell/start`) に直す。履歴の行 (「までは」「から分けた」などを含む行) は残す。2 つのフォルダーにある名前 (`00-prelude` は app と office-core) は直さない。出力の HTML に入る `src/html`・`src/styles`・`src/scripts` の注釈は段 4 でまとめて直す。
- 【0.998】Vite は `/** … */` (JSDoc) の注釈を出力に残す。注釈の中の名前を直すと、その文字だけ出力が違う。`rename-check` は、まずそのまま比べ、違えば JSDoc の注釈を除いて両方を組み立て直して比べる。後者で同じなら合格 (違いは注釈の文字だけ)。
### 識別子の段の手順 (0.1002 から)

```
(docs/renames.tsv に「版 id 古い名前 新しい名前 宣言しているファイル」の行を足す。同じ名前が 2 か所にあれば行を 2 つ)
npm i --prefix /tmp/ts5 typescript@5      # 言語サービスのある typescript (package.json の 7 系は Go 製で JavaScript から呼べない)
TS_API=/tmp/ts5/node_modules/typescript node tools/rename-ids.mjs 0NNN
(最後に出る「残り」のうち、今を説明している注釈・BUILD.md・試験の題を手で直す。同じ名前の別のものと履歴の注釈は残す)
npm run typecheck && npm run deps && npm test
node tools/rename-check.mjs origin/main
```

- `rename-ids` は TypeScript の「名前の変更」で当てるので、同じ名前の別のもの・文字列・注釈は書き換えない (sed では当てない)。
- 同じ名前が 2 つあると、Vite は出力で片方に `$1` を付ける。名前を替えると `$1` が外れたり付け替わったりするので、名前の置き換えでは比べられない。`rename-check` は最後に、出力を単語に分けて比べ、違う単語が対応表の「古い → 新しい」(と `$1` の付け直し) だけで、対応が 1 対 1 なら合格にする。

### 中身の移し替えの段の手順 (段 6、0.1007 から)

```
(関数やオブジェクトを移す先のファイルへ切り取って貼る。中身は変えない。移した元には「0.NNNN で …へ移した」の注釈を 1 行残す)
(使う側の import を新しい置き場に直す。新しいファイルは src/app/index.ts の、元のファイルのすぐ後に足す)
(docs/renames.tsv に「版 move 元のファイル 先のファイル 移したものの名前」の行を足す)
npm run typecheck && npm run deps && npm test     (回り込みの import が変わったら node tools/deps-check.mjs --update)
node tools/rename-check.mjs origin/main
```

- 移すと出力の中のモジュールの並びが変わるので、バイト単位では比べられない。`rename-check` は move の行があると、出力の JavaScript を一番外側の宣言 (`var`・`function`・`class` など) ごとに切り出し、その集まりが同じか (置き場と並びだけが違うか) を見る (0.1008 から。Vite が一部の宣言を印の無い所へ寄せるので、モジュールごとには比べない)。
- 並びの変わったモジュールは一覧に出る。その中に一番外側で動く文 (読み込んだときに動く処理) があるものは「目で確かめる」に出る (動く順が変わるため)。

- `grep` は NUL を含むファイルをバイナリとして扱い、何も出さない。ソースに制御文字をそのまま書かない (`\0`・`\x01` と書く。`tests/unit/rename-tools.test.ts` が見張る)。
