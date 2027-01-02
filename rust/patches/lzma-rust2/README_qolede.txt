lzma-rust2 0.15.8 (https://github.com/hasenbanck/lzma-rust2、Apache-2.0、LICENSE) の写し。rust/kernels の依存 (TIFF の LZMA)。7z の部品 (rust/sevenz) は、zesven から sevenz-rust2 に替えた後は 0.27 を使う。
crates.io の lzma-rust2-0.15.8.crate から src・LICENSE・README.md・Cargo.toml (例・試験・ベンチの節を除いた) を写した。
【qolede 0.5001】で変えた所は 2 つだけ (「qolede 0.5001」で探せる):
  src/lzma2_reader.rs  Lzma2Reader::read  展開が 1 バイトも進まない回が 2 度続いたら誤りを返す
  src/lzma_reader.rs   LzmaReader::read_decode  同じ
壊れた 7z (辞書・塊の作りが壊れたもの) で、展開が 0 バイトのまま同じ所を回り続け、7z を開いたページが固まった。
最新の 0.26.1 も同じ作り。上流で直ったら、この写しと rust/Cargo.toml の [patch.crates-io] を外す。
