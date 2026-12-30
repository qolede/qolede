// 【追加 0.1193】展開の途中で大きな値をスタックに置くので、wasm のスタックを 128 KB (rust/.cargo/config.toml の既定) から 8 MB にする
fn main() {
    println!("cargo:rustc-link-arg=-zstack-size=8388608");
}
