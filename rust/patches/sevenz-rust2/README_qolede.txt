sevenz-rust2 0.30.0 (https://github.com/hasenbanck/sevenz-rust2、Apache-2.0、LICENSE) の写し。rust/sevenz の依存。
crates.io の sevenz-rust2-0.30.0.crate から src・LICENSE・README.md・Cargo.toml を写した。
【qolede】で変えた所は次の 2 つのファイルだけ (展開の処理は変えていない):
  Cargo.toml  wasm32 向けの依存 js-sys・wasm-bindgen、試験だけの依存を消し、crate-type を rlib だけにし、
              flate2 の既定の機能を外した (展開は zlib-rs なので miniz_oxide などは要らない)
  src/lib.rs  extern crate wasm_bindgen を消した
元のままだと、wasm32 では使わなくても wasm-bindgen の取り込み (__wbindgen_*) が部品に残り、wasm-bindgen の道具を通さないと起こせない。
上流で wasm-bindgen が選べるようになったら、この写しと rust/Cargo.toml の [patch.crates-io] を外す。
