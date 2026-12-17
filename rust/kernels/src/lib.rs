// 【追加 0.1591】計算の芯を集めた WebAssembly (作者の基準「TypeScript と速さが同程度以上なら WebAssembly にする」、
// reports/WASM化の再検討2_1541.md)。crate は使わない (標準ライブラリだけ)。TypeScript の版をそのまま写し、出力・壊れの見分けを同じにした。
// JS との受け渡し: alloc(n) で受け皿をもらってデータを置き、計算の関数を呼ぶ。出力は result_ptr()・result_len() から写して
// result_clear() で放す。受け皿は free(p, n) で放す。状態の値: 0 = できた、1 = 壊れている、2 = 上限を超えた。
// 呼ぶ所は src/common/kernels.ts。
use std::vec::Vec;

mod inflate_raw;
mod inflate64;
mod lzh;
mod zip_crypto;
mod crc32;
mod e57;
mod compare;
mod textpts;
mod tiff;
mod jpeg;
mod jwc;
mod sha256;   // 【追加 0.1631】0.1630 までは別の部品 rust/sha256
mod dwg;   // 【追加 0.5891】DWG の区画のページの展開
mod adpcm;   // 【追加 0.5893】ADPCM の音

pub(crate) static mut RESULT: Vec<u8> = Vec::new();
pub(crate) static mut CONSUMED: usize = 0;

pub(crate) fn set_result(v: Vec<u8>) { unsafe { RESULT = v; } }

/// n バイトの受け皿 (JS が書き込む)
#[no_mangle]
pub extern "C" fn alloc(n: usize) -> *mut u8 {
    let mut v: Vec<u8> = Vec::with_capacity(n.max(1));
    let p = v.as_mut_ptr();
    std::mem::forget(v);
    p
}
/// 【追加 0.1596】8 バイト境界の受け皿 (f32・f64・u32 の並びを置く)。free8 で放す
#[no_mangle]
pub extern "C" fn alloc8(n: usize) -> *mut u8 {
    let mut v: Vec<u64> = Vec::with_capacity(n.div_ceil(8).max(1));
    let p = v.as_mut_ptr() as *mut u8;
    std::mem::forget(v);
    p
}
#[no_mangle]
pub unsafe extern "C" fn free8(p: *mut u8, n: usize) { drop(Vec::from_raw_parts(p as *mut u64, 0, n.div_ceil(8).max(1))); }
/// alloc でもらった受け皿を放す
#[no_mangle]
pub unsafe extern "C" fn free(p: *mut u8, n: usize) { drop(Vec::from_raw_parts(p, 0, n.max(1))); }

#[no_mangle]
pub extern "C" fn result_ptr() -> *const u8 { unsafe { (*std::ptr::addr_of!(RESULT)).as_ptr() } }
#[no_mangle]
pub extern "C" fn result_len() -> usize { unsafe { (*std::ptr::addr_of!(RESULT)).len() } }
#[no_mangle]
pub extern "C" fn result_clear() { unsafe { RESULT = Vec::new(); } }
#[no_mangle]
pub extern "C" fn consumed() -> usize { unsafe { CONSUMED } }

pub(crate) unsafe fn bytes<'a>(p: *const u8, n: usize) -> &'a [u8] { if n == 0 { &[] } else { std::slice::from_raw_parts(p, n) } }
