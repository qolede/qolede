# TeX の DVI と LaTeX の文書 (.dvi・.tex)

DVI の仕様は公開されています (Donald E. Knuth の DVItype の文書、https://ctan.org/pkg/dvitype)。ここには Qolédé が読む範囲と、仕様に書かれていない所だけを書きます (0.17171 時点)。実装は `rust/tex/src/dvi.rs`・`fonts.rs` (DVI)、`latex.rs`・`math.rs` (LaTeX) です。

## 1. DVI の読み方

先頭から順に読みます。末尾の postamble と、ページを逆にたどる番地は使いません (途中で切れたファイルも、読めた所まで出すため)。

| 識別 | 作ったもの | 扱い |
|---|---|---|
| 2 | TeX・LaTeX・pTeX・upTeX | 読む |
| 3 (末尾) | pTeX・upTeX の縦組みを含むもの | 読む。命令 255 (dir) の次の 1 バイトが組む向き (0 横・1 縦) |
| 5〜7 | XeTeX の XDV | 読まない (理由を出す) |

- 日本語の字は set2・set3 の番号で来ます。pTeX の字体 (min10・jis・gt10 など) は JIS の番号、upTeX の字体 (upjis・uprml など) は Unicode です。
- 和文の字体の寸法 (JFM) は DVI に無く、約物は半角の幅で組まれています。字の幅と、字の形を置く位置のずれ (始めかっこは右寄せなど) は、jis・min10 の決まりをプログラムの中に持っています。
- 仮想字体 (T1 の ec 系、OT1 の ptmr7t など) は、DVI の中では名前だけです。T1・TS1・OT1 の並びを、同梱の字体の字と PDF の標準 14 書体に読み替えます。

## 2. special (TeX のほかのソフトへの伝言)

| 種類 | 扱い |
|---|---|
| color (dvips)・pdf:bcolor など (dvipdfmx) | 文字と罫線の色 |
| papersize・pdf:pagesize | 用紙の大きさ。無ければ A4 |
| PSfile=・pdf:image・em:graph | 画像。成果品の中の PNG・JPEG などを入れる。EPS しか無ければ、同じ名前の PNG・JPEG を探し、無ければ枠と名前 |
| tpic (pn・pa・fp・ar など) | 線・円弧 |
| pdf:btrans・ps: の回転と拡大 | 文字の回転・拡大 |
| ps: で描く図 (TikZ・PSTricks) | 描かない (知らせを出す) |

## 3. 字体

DVI には字の形が入っていません。AMSFonts 3.04 の Type 1 の 62 書体を同梱し、使う字だけを PDF に入れます。同梱の大きさが無い字体 (cmr11 など) は近い大きさのもので代えます。日本語は字の形を入れず、表示のときにパソコンの明朝・ゴシックを使います。

## 4. LaTeX の文書

TeX は動かしません。章・箇条書き・表・図・脚注・参照・定理・参考文献・目次と、文書の中で決めた命令 (\newcommand・\def・\newenvironment) を読んで HTML にし、数式は math-core で MathML にします。組んだ紙とは改行・改ページ・図の位置が違います。.sty・.cls のファイルは読みません。知らない命令は飛ばし、中の文字を出します。
