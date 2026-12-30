# フォルダー分けと改名の移し方

0.14281 で `rust/kernels/src` を、0.14291 で `src/cad-engine`・`src/office-core`・`src/common` をフォルダーに分け、ファイル名の尾と Rust の export の頭をそろえた。中身は直していない。移し方は `docs/layout.tsv` (段 1・2・4 の行)、当てる道具は `tools/layout-rust.mjs`。

## 古い置き場で作った枝を載せ直す

X = 移す前の土台。段 1 を含まない枝は `d24f262`。枝 B は作業が終わった状態 (コミット済み) にする。`git rebase origin/main` をそのまま流さない。

```
git switch -c B-moved B                              # 写しで作業する
git rebase X                                         # 中身の衝突はここで直す
git switch -d origin/main
node tools/layout-rust.mjs --port B-moved --base X   # 枝 B-moved-layout ができる (B のコミットは 1 つにまとまる)
npm run wasm -- --only kernels                       # 部品は枝から持って行かないので組み直す
npm run typecheck && npm test
```

- 枝で足した Rust のファイルがあると「docs/layout.tsv に行が無い」と止まる。行を足してもう一度流す。
- TypeScript で「表に無いので置き場を変えていない」と出たら、段 2 の行を足して、できた枝を消してもう一度流す。
- 部品の大きさ・ハッシュ (`docs/wasm.txt` と `kernels.wasm.b64.txt`) の衝突は、どちらかを取って後で組み直す。
- 試験が「ファイルが無い」で落ちたら、古い置き場を `path.join` などで組み立てている所を直す。
