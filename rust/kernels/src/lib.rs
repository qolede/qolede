// 【追加 0.1591】計算の芯を集めた WebAssembly (作者の基準「TypeScript と速さが同程度以上なら WebAssembly にする」、
// reports/WASM化の再検討2_1541.md)。【変更 0.9951】crate は原則使わず、公開の仕様で広く使われる処理だけ成熟した OSS の crate を使う (rust/kernels/Cargo.toml)。TypeScript の版をそのまま写し、出力・壊れの見分けを同じにした。
// JS との受け渡し: alloc(n) で受け皿をもらってデータを置き、計算の関数を呼ぶ。出力は result_ptr()・result_len() から写して
// result_clear() で放す。受け皿は free(p, n) で放す。状態の値: 0 = できた、1 = 壊れている、2 = 上限を超えた。
// 呼ぶ所は src/common/wasm/kernels.ts。
use std::vec::Vec;

mod codec;   // 圧縮の展開・チェックサム・暗号
mod points;   // 点群
mod image;   // 画像 (TIFF・JPEG・JBIG・メタファイル など)
mod cad;   // 図面 (形式ごとのフォルダーと、分け合う common)
mod media;   // 音声・映像
mod mesh;   // 3D の形
mod book;   // 電子書籍・DjVu・PDF
mod jtd;   // 一太郎
mod archive;   // 書庫・ディスクイメージ・複合文書の器
mod geo;   // 地図・測量・地質
mod delivery;   // 電子納品 (目録・簡易整合確認・写真)
mod base;   // 文字・文字コード・XML・JSON・ファイルの見分けなど、どの形式でも使う道具
mod office;   // Office の文書・表・図
mod hanako;   // 花子
mod sanshiro;   // 三四郎

pub(crate) static mut RESULT: Vec<u8> = Vec::new();   // 計算の結果を JS に渡す置き場。result_ptr・result_len で読み、result_clear で放す (呼ぶのは 1 つずつなので 1 つで足りる)
pub(crate) static mut CONSUMED: usize = 0;   // 展開で使った入力のバイト数 (inflate.rs の展開が置き、consumed() で読む)

pub(crate) fn set_result(v: Vec<u8>) { unsafe { RESULT = v; } }   // 結果を置き場に入れる (前の結果は放す)
/// 【追加 0.6991】f64 の結果の置き場。JS は写さずに f64_ptr・f64_len から Float64Array で読む (RESULT は u8 で 8 バイトの区切りに並ばない)。
/// 続けて呼ぶ間は器を使い回し、終わったら f64_free で放す
pub(crate) static mut OUT_F64: Vec<f64> = Vec::new();
#[unsafe(no_mangle)]
pub unsafe extern "C" fn f64_ptr() -> *const f64 { unsafe { (*(&raw const OUT_F64)).as_ptr() }}   // 数の出力 (OUT_F64) の先頭の位置
#[unsafe(no_mangle)]
pub unsafe extern "C" fn f64_len() -> usize { unsafe { (*(&raw const OUT_F64)).len() }}   // 数の出力の個数
#[unsafe(no_mangle)]
pub unsafe extern "C" fn f64_free() { unsafe { OUT_F64 = Vec::new(); }}   // 数の並びの置き場を放す
/// 【追加 0.9431】文の結果の置き場 (UTF-16)。知らせ・値の文字を Rust で作って JS に渡す (JS は text_ptr・text_len から kernelsText で読む)。
/// 呼ぶたびに空にするのは呼ぶ側 (text_clear)。text_push は足した所の (位置, 長さ) を返す
pub(crate) static mut OUT_TEXT: Vec<u16> = Vec::new();
pub(crate) fn text_clear() { unsafe { OUT_TEXT = Vec::new(); } }   // 文字の出力を空にする
pub(crate) fn text_push(s: &str) -> (f64, f64) {   // 文字を出力に足して (位置, 長さ) を返す
    unsafe {
        let t = &mut *(&raw mut OUT_TEXT);
        let at = t.len();
        t.extend(s.encode_utf16());
        (at as f64, (t.len() - at) as f64)
    }
}
/// 【追加 0.9721】UTF-16 の単位のまま足す (JS の文字列から切り出した所をそのまま返すとき)
pub(crate) fn text_push_u16(u: &[u16]) -> (f64, f64) {
    unsafe {
        let t = &mut *(&raw mut OUT_TEXT);
        let at = t.len();
        t.extend_from_slice(u);
        (at as f64, (t.len() - at) as f64)
    }
}
/// 【追加 0.9431】1 バイト 1 文字 (JS の String.fromCharCode と同じ) で足す
pub(crate) fn text_push_latin1(b: &[u8]) -> (f64, f64) {
    unsafe {
        let t = &mut *(&raw mut OUT_TEXT);
        let at = t.len();
        t.extend(b.iter().map(|&c| c as u16));
        (at as f64, (t.len() - at) as f64)
    }
}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn text_ptr() -> *const u16 { unsafe { (*(&raw const OUT_TEXT)).as_ptr() }}   // 文字の出力の先頭の位置
#[unsafe(no_mangle)]
pub unsafe extern "C" fn text_len() -> usize { unsafe { (*(&raw const OUT_TEXT)).len() }}   // 文字の出力の長さ (UTF-16 の単位)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn text_free() { unsafe { OUT_TEXT = Vec::new(); }}   // 文字の置き場を放す
/// 【追加 0.9431】整数を 3 桁ごとに「,」で区切る (JS の toLocaleString('ja-JP') と同じ)
pub(crate) fn group3(n: u64) -> String {
    let s = n.to_string();
    let mut out = String::new();
    for (i, c) in s.chars().enumerate() {
        if i > 0 && (s.len() - i).is_multiple_of(3) { out.push(','); }
        out.push(c);
    }
    out
}
/// 【追加 0.9431】i32 の結果の置き場 (dBASE の行の値の種類と位置)。JS は写さずに i32_ptr・i32_len から Int32Array で読む
pub(crate) static mut OUT_I32: Vec<i32> = Vec::new();
#[unsafe(no_mangle)]
pub unsafe extern "C" fn i32_ptr() -> *const i32 { unsafe { (*(&raw const OUT_I32)).as_ptr() }}   // 整数の出力 (OUT_I32) の先頭の位置
#[unsafe(no_mangle)]
pub unsafe extern "C" fn i32_len() -> usize { unsafe { (*(&raw const OUT_I32)).len() }}   // 整数の出力の個数
#[unsafe(no_mangle)]
pub unsafe extern "C" fn i32_free() { unsafe { OUT_I32 = Vec::new(); }}   // 整数の出力を空にする

/// n バイトの受け皿 (JS が書き込む)
#[unsafe(no_mangle)]
pub extern "C" fn alloc(n: usize) -> *mut u8 {
    let mut v: Vec<u8> = Vec::with_capacity(n.max(1));
    let p = v.as_mut_ptr();
    std::mem::forget(v);
    p
}
/// 【追加 0.1596】8 バイト境界の受け皿 (f32・f64・u32 の並びを置く)。free8 で放す
#[unsafe(no_mangle)]
pub extern "C" fn alloc8(n: usize) -> *mut u8 {
    let mut v: Vec<u64> = Vec::with_capacity(n.div_ceil(8).max(1));
    let p = v.as_mut_ptr().cast::<u8>();
    std::mem::forget(v);
    p
}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn free8(p: *mut u8, n: usize) { unsafe { drop(Vec::from_raw_parts(p.cast::<u64>(), 0, n.div_ceil(8).max(1))); }}   // alloc8 でもらった受け皿を放す (n は alloc8 に渡したのと同じバイト数)
/// alloc でもらった受け皿を放す
#[unsafe(no_mangle)]
pub unsafe extern "C" fn free(p: *mut u8, n: usize) { unsafe { drop(Vec::from_raw_parts(p, 0, n.max(1))); }}

#[unsafe(no_mangle)]
pub extern "C" fn result_ptr() -> *const u8 { unsafe { (*(&raw const RESULT)).as_ptr() } }   // 結果の先頭の位置
#[unsafe(no_mangle)]
pub extern "C" fn result_len() -> usize { unsafe { (*(&raw const RESULT)).len() } }   // 結果のバイト数
#[unsafe(no_mangle)]
pub extern "C" fn result_clear() { unsafe { RESULT = Vec::new(); } }   // 結果を放す (JS が写し終えたら呼ぶ)
#[unsafe(no_mangle)]
pub extern "C" fn consumed() -> usize { unsafe { CONSUMED } }   // 展開で使った入力のバイト数を返す

/// 【追加 0.9801】部品のメモリーを先に n バイト伸ばしておく (取って放すと、dlmalloc が空きとして持ち、後の確保で memory.grow を呼ばない)。
/// V8 は memory.grow のたびにごみ集めをすることがあり、伸びる並びを少しずつ伸ばすと遅かった (OBJ の 46 MB で 3 秒あまり)
pub(crate) fn reserve_heap(n: usize) { let v: Vec<u8> = Vec::with_capacity(n); drop(std::hint::black_box(v)); }   // black_box: 使わない確保を消されないように
pub(crate) unsafe fn bytes<'a>(p: *const u8, n: usize) -> &'a [u8] { unsafe { if n == 0 { &[] } else { std::slice::from_raw_parts(p, n) } }}   // JS から渡された位置と長さを Rust の切れ端にする (長さ 0 は位置が何でも空)
