# Rust をフォルダーに分ける移し方 (段 1)

`rust/kernels/src` をフォルダーに分けて改名する。中身は直さない。移し方は `docs/layout.tsv` の段 1 の行、当てる道具は `tools/layout-rust.mjs`。

道具がすること: `git mv`、`lib.rs` の `mod` の行をフォルダーごとの `mod.rs` に移す、`crate::` の道筋を新しい道筋に直す、試験・道具・注釈に書いた `rust/kernels/src/….rs` を直す。wasm の export の名前は変わらない。

## main に当てる

```
node tools/layout-rust.mjs
npm run wasm -- --only kernels
npm run typecheck && npm test
```

## 古い置き場で作った枝を載せ直す

「移す直前の main」を X、移した後の main を今の HEAD とする。枝 B は作業が終わった状態 (コミット済み) にする。

```
git rebase X B                                      # 先に移す直前の main の上に載せる (衝突はここで直す)
git checkout main && git pull                       # 移した後の main
node tools/layout-rust.mjs --port B --base X        # 枝 B-layout ができる (B のコミットは 1 つにまとまる)
npm run wasm -- --only kernels                      # 部品は枝から持って行かないので組み直す
npm run typecheck && npm test
```

- 枝で足した Rust のファイルがあると、道具は「docs/layout.tsv に行が無い」と止まる。今の HEAD の `docs/layout.tsv` に行を足し (まだコミットしなくてよい)、もう一度流す。
- 枝で `lib.rs` に足した `mod` の行は、行き先のフォルダーの `mod.rs` に移る。
- 移した後の main にもう載せてしまった枝は、`git rebase` で直さず、移す前の先端から上の手順をやり直す。
