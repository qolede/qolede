// 【追加 0.3461】libmpeg2 (c/libmpeg2) と受け渡し (c/glue.c)、MP2 の音の pl_mpeg (../mpeg1/c/plm.c) を clang で wasm32 の .o にして繋ぐ。
// 標準ライブラリの無い所なので、c/shim (libmpeg2 用) と ../mpeg1/c/shim (pl_mpeg 用) の最小の宣言を見せる。clang の名前は QD_CLANG で替えられる
use std::process::Command;
fn cc(clang: &str, out: &str, src: &str, args: &[&str]) {   // C の 1 ファイルを clang で組み立てる
    let name = std::path::Path::new(src).file_stem().unwrap().to_string_lossy().to_string();
    let obj = format!("{}/{}.o", out, name);
    let st = Command::new(clang)
        .args(["--target=wasm32-unknown-unknown", "-O3", "-ffreestanding", "-fno-builtin", "-nostdlib", "-ffile-prefix-map=.=."])
        .args(args)
        .args(["-c", src, "-o", &obj])
        .status()
        .expect("clang を起こせませんでした (QD_CLANG で名前を指定できます)");
    assert!(st.success(), "clang で {} を組めませんでした", src);
    println!("cargo:rustc-link-arg={}", obj);
}
fn main() {   // C の部品を組み立てて結び付ける
    println!("cargo:rerun-if-changed=c");
    println!("cargo:rerun-if-changed=../mpeg1/c");
    let out = std::env::var("OUT_DIR").unwrap();
    let clang = std::env::var("QD_CLANG").unwrap_or_else(|_| "clang".into());
    let m2 = ["-Ic/shim", "-include", "config.h", "-Ic/libmpeg2"];
    for f in ["alloc", "cpu_accel", "cpu_state", "decode", "header", "idct", "motion_comp", "slice"] {
        cc(&clang, &out, &format!("c/libmpeg2/{}.c", f), &m2);
    }
    cc(&clang, &out, "c/glue.c", &m2);
    cc(&clang, &out, "../mpeg1/c/plm.c", &["-I../mpeg1/c/shim"]);
}
