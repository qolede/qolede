comrak 1.5.0 (https://github.com/kivikakk/comrak、BSD-2-Clause、COPYING) の写し。rust/md (Markdown の整形、0.10001) の依存。
crates.io の comrak-1.5.0.crate から写した。変えた所は「qolede 0.10001」で探せる (src/parser の mod.rs・inlines.rs・table.rs・options.rs)。
どれも qolede 用の新しい選択肢 (options.rs の extension.qd_text_html・qd_link_ok・qd_linkify) を入れたときだけ働き、入れなければ元の comrak と同じ。
0.9992 まで使っていた markdown-it 15.1.0 (と markdown-it-footnote 4.1.0・task-lists 2.1.1) と同じ木になるように変えた所:
  ・文書の中の HTML は文字のまま読む (markdown-it の html: false)。ただしコメント (<!-- -->) だけはブロックと行の中で読む (qolede の規則)
  ・リンク・画像・自動リンク・参照の定義の行き先を qd_link_ok で確かめ、断られたらリンクにしない (validateLink)
  ・行の中の "://" から qd_linkify で URL を切り出す (linkify の inline の規則)。文字参照・\ の写しは前後の文字とつなげない (text_special)
  ・~ の並びは 2 つずつの区切りに分け、1 つだけの ~ は文字。同じ並びの区切りどうしは組にしない。* _ の前後の字を見るとき ~ を飛ばさない
  ・リンクの定義の後ろの行は新しい塊として読み直す。表の前に切り出した段落の頭の定義も読む
    (行ごとに段落の頭から読み直さず、定義だけと確かめたところを覚える。定義が数千行続いても固まらない)
  ・脚注: 同じ名前の定義は後のもの、どの定義の中の参照も数え、使わない定義は消さずに Raw (何も書かない) で残す。
    表の中・引用の怠けた続きの行では定義を始めない
  ・閉じない <!-- で、後ろに --> が 1 つも無いものはコメントのブロックにしない
上流の comrak に同じ選択肢は無い (markdown-it と同じ読みは qolede だけの要る所なので、上流には送らない)。版を上げるときは、新しい版を写して同じ所を直し、
tests/unit/wasm-md-10001.test.ts (markdown-it との突き合わせ) を通す。
