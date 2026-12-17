// 【追加 0.3461】MPEG-2 の動画の復号 (映像 libmpeg2、音 MP2 は pl_mpeg)。JS との受け渡しは c/glue.c (export_name で直に出す)。
// ここは C の malloc・realloc・free の代わりと、JS がデータを置く受け皿 (alloc・free) だけ。呼ぶ所は src/app/formats/media/mpeg2.ts。
use std::alloc::{alloc as raw_alloc, dealloc, realloc as raw_realloc, Layout};

// C のメモリー。大きさを頭の 8 バイトに持つ (rust/mpeg1 と同じ)
const HEAD: usize = 8;
#[no_mangle]
pub unsafe extern "C" fn qd_malloc(n: usize) -> *mut u8 {   // C の malloc の代わり (libmpeg2・pl_mpeg が呼ぶ)。頭の 8 バイトに大きさを置き、その後を返す
    let l = match Layout::from_size_align(n + HEAD, 8) { Ok(l) => l, Err(_) => return std::ptr::null_mut() };
    let p = raw_alloc(l);
    if p.is_null() { return p; }
    *(p as *mut usize) = n;
    p.add(HEAD)
}
#[no_mangle]
pub unsafe extern "C" fn qd_free(p: *mut u8) {   // C の free の代わり。頭の大きさから割り当ての形を戻して放す
    if p.is_null() { return; }
    let b = p.sub(HEAD);
    let n = *(b as *const usize);
    dealloc(b, Layout::from_size_align_unchecked(n + HEAD, 8));
}
#[no_mangle]
pub unsafe extern "C" fn qd_realloc(p: *mut u8, n: usize) -> *mut u8 {   // C の realloc の代わり。頭の大きさを新しい値に書き直す
    if p.is_null() { return qd_malloc(n); }
    let b = p.sub(HEAD);
    let old = *(b as *const usize);
    let q = raw_realloc(b, Layout::from_size_align_unchecked(old + HEAD, 8), n + HEAD);
    if q.is_null() { return q; }
    *(q as *mut usize) = n;
    q.add(HEAD)
}

/// n バイトの受け皿 (JS がデータを置く)。free(p, n) で放す
#[no_mangle]
pub extern "C" fn alloc(n: usize) -> *mut u8 {
    let mut v: Vec<u8> = Vec::with_capacity(n.max(1));
    let p = v.as_mut_ptr();
    std::mem::forget(v);
    p
}
#[no_mangle]
pub unsafe extern "C" fn free(p: *mut u8, n: usize) { drop(Vec::from_raw_parts(p, 0, n.max(1))); }   // alloc でもらった受け皿を放す
