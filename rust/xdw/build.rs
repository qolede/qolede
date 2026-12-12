// 【追加 0.2662】EMF の再生などで深く呼ぶので、wasm のスタックを 1 MB (既定) から 8 MB にする (sevenz と同じ)
fn main() {
    println!("cargo:rustc-link-arg=-zstack-size=8388608");
}
