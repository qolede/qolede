// 【追加 0.1631】SHA-256 の流し読み (FIPS 180-4)。0.898〜0.1630 は別の部品 rust/sha256 (id="qd-sha256-pack") だった。
// 状態は sha256_new で作り、sha256_update で足し、sha256_finish で 32 バイトの値の位置を返す。sha256_free で放す。
// 呼ぶ所は src/common/wasm/sha256-wasm.ts (部品を自分用に起こし、ほかの計算と分けて使う)。
// 【変更 0.9952】計算は OSS の sha2 crate (RustCrypto、MIT / Apache-2.0) に換えた。0.1631〜0.9951 の自前の計算は消した。
use sha2::Digest;

pub struct Sha256 { h: sha2::Sha256, out: [u8; 32] }   // 計算の状態と、終えた値

/// 計算の状態を作る (はじめから)
#[unsafe(no_mangle)]
pub extern "C" fn sha256_new() -> *mut Sha256 {
    Box::into_raw(Box::new(Sha256 { h: sha2::Sha256::new(), out: [0; 32] }))
}
/// 状態を放す
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sha256_free(s: *mut Sha256) { unsafe { drop(Box::from_raw(s)); }}
/// はじめからにする
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sha256_reset(s: *mut Sha256) { unsafe { Digest::reset(&mut (*s).h); }}

/// data の len バイトを足す
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sha256_update(s: *mut Sha256, data: *const u8, len: usize) { unsafe {
    (*s).h.update(crate::bytes(data, len));
}}

/// 終わりの詰め物をして、32 バイトの値の位置を返す (状態の中。次に sha256_reset するまで有効)。状態ははじめからに戻る
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sha256_finish(s: *mut Sha256) -> *const u8 { unsafe {
    let s = &mut *s;
    let v = s.h.finalize_reset();
    s.out.copy_from_slice(&v);
    s.out.as_ptr()
}}
