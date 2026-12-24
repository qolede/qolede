// 【追加 0.1713】c/plm.c (pl_mpeg) を clang で wasm32 の .o にして、この部品に繋ぐ。標準ライブラリの無い所なので c/shim の最小の宣言を見せる。
// clang の名前は環境変数 QD_CLANG で替えられる (既定は clang)。crate (cc) は使わない
use std::process::Command;
fn main() {   // C の部品を組み立てて結び付ける
    println!("cargo:rerun-if-changed=c/plm.c");
    println!("cargo:rerun-if-changed=c/pl_mpeg.h");
    println!("cargo:rerun-if-changed=c/shim");
    let out = std::env::var("OUT_DIR").unwrap();
    let obj = format!("{}/plm.o", out);
    let clang = std::env::var("QD_CLANG").unwrap_or_else(|_| "clang".into());
    let st = Command::new(&clang)
        .args(["--target=wasm32-unknown-unknown", "-O3", "-ffreestanding", "-fno-builtin", "-nostdlib", "-Ic/shim",
               "-ffile-prefix-map=.=.", "-c", "c/plm.c", "-o", &obj])
        .status()
        .expect("clang を起こせませんでした (QD_CLANG で名前を指定できます)");
    assert!(st.success(), "clang で c/plm.c を組めませんでした");
    println!("cargo:rustc-link-arg={}", obj);
}
