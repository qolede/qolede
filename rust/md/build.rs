// 【追加 0.10001】md の部品だけ wasm の積み場 (stack) を 4 MiB に広げる (rust/.cargo/config.toml の既定は 128 KiB)。
// comrak の木と HTML の書き出しは入れ子ごとに関数を重ねるので、深い引用・リストで積み場があふれないように。
// wasm-ld は後に書いた -z stack-size を使う。
fn main() {
    println!("cargo:rustc-link-arg-cdylib=-zstack-size=4194304");
}
