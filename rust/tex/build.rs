// 【追加 0.12371】入れ子の深い文書で積み場があふれないよう、tex の部品だけ積み場 (stack) を 4 MiB に広げる (rust/md と同じ)
fn main() {
    println!("cargo:rustc-link-arg-cdylib=-zstack-size=4194304");
}
