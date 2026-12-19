// 【追加 0.9951】kernels のスタックを 1 MB に (rust/.cargo/config.toml の 128 KB は jxl など他の部品のまま)。
// Deflate64 の展開 (deflate64 crate) は 128 KB の窓を持つ状態を作るときにスタックを使うため。
fn main() {
    println!("cargo:rustc-link-arg-cdylib=-zstack-size=1048576");
}
