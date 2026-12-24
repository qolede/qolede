// 【追加 0.3461】MPEG-2 の動画の復号 (映像 libmpeg2、音 MP2 は pl_mpeg)。JS との受け渡しは c/glue.c (export_name で直に出す)。
// ここは C の malloc・realloc・free の代わりと、JS がデータを置く受け皿 (alloc・free) だけ。呼ぶ所は src/app/formats/media/mpeg2.ts。
use std::alloc::{alloc as raw_alloc, dealloc, realloc as raw_realloc, Layout};

// C のメモリー。大きさを頭の 8 バイトに持つ (rust/mpeg1 と同じ)
const HEAD: usize = 8;
#[unsafe(no_mangle)]
pub unsafe extern "C" fn qd_malloc(n: usize) -> *mut u8 { unsafe {   // C の malloc の代わり (libmpeg2・pl_mpeg が呼ぶ)。頭の 8 バイトに大きさを置き、その後を返す
    let l = match Layout::from_size_align(n + HEAD, 8) { Ok(l) => l, Err(_) => return std::ptr::null_mut() };
    let p = raw_alloc(l);
    if p.is_null() { return p; }
    *p.cast::<usize>() = n;
    p.add(HEAD)
}}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn qd_free(p: *mut u8) { unsafe {   // C の free の代わり。頭の大きさから割り当ての形を戻して放す
    if p.is_null() { return; }
    let b = p.sub(HEAD);
    let n = *(b as *const usize);
    dealloc(b, Layout::from_size_align_unchecked(n + HEAD, 8));
}}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn qd_realloc(p: *mut u8, n: usize) -> *mut u8 { unsafe {   // C の realloc の代わり。頭の大きさを新しい値に書き直す
    if p.is_null() { return qd_malloc(n); }
    let b = p.sub(HEAD);
    let old = *(b as *const usize);
    let q = raw_realloc(b, Layout::from_size_align_unchecked(old + HEAD, 8), n + HEAD);
    if q.is_null() { return q; }
    *q.cast::<usize>() = n;
    q.add(HEAD)
}}

/// n バイトの受け皿 (JS がデータを置く)。free(p, n) で放す
#[unsafe(no_mangle)]
pub extern "C" fn alloc(n: usize) -> *mut u8 {
    let mut v: Vec<u8> = Vec::with_capacity(n.max(1));
    let p = v.as_mut_ptr();
    std::mem::forget(v);
    p
}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn free(p: *mut u8, n: usize) { unsafe { drop(Vec::from_raw_parts(p, 0, n.max(1))); }}   // alloc でもらった受け皿を放す

// 【追加 0.9965】復号した 1 コマ (Y・Cb・Cr の面) を、偶数の大きさ w × h の I420 (4:2:0) にして out に並べる。0.9964 までの
// src/app/formats/media/mpeg2.ts の onFrame の中の画素の写し (tests/unit/ref/mpeg2-frame-ts.ts に凍結) をそのまま写した。
//   ・飛び越し走査 (interlaced が 0 でない) のコマは、上下の行を 1:2:1 で混ぜる (横縞を目立たなくする)。
//   ・色差は 4:2:0 はそのまま、4:2:2・4:4:4 は間引く (縦 sy・横 sx 個おき。JS の Math.round と Math.max(1, …))。
// 数は JS の数 (f64) として扱い、メモリーの外・小数の位置は JS の undefined と同じく 0 にする (混ぜる所)・写さない (そのまま写す所。
// subarray の決まり)。out は out_len バイト (JS の img と同じく、前のコマの値を残す所がある)。どれも壊れた入力でしか起きない。
fn mem_len() -> f64 { (core::arch::wasm32::memory_size::<0>() as f64) * 65536.0 }
#[inline]
fn js_round(x: f64) -> f64 { if !x.is_finite() { return x; } let r = x.floor(); if x - r >= 0.5 { r + 1.0 } else { r } }   // Math.round と同じ丸め
#[inline]
fn js_max(a: f64, b: f64) -> f64 { if a.is_nan() || b.is_nan() { f64::NAN } else if a > b { a } else { b } }   // Math.max と同じ (NaN があれば NaN)
#[inline]
fn js_min(a: f64, b: f64) -> f64 { if a.is_nan() || b.is_nan() { f64::NAN } else if a < b { a } else { b } }   // JS の Math.min と同じ小さい方 (NaN があれば NaN)
/// メモリーの i バイト目 (外・小数なら None = JS の undefined)
#[inline]
unsafe fn rd(i: f64, ml: f64) -> Option<f64> { unsafe { if i >= 0.0 && i < ml && i == i.trunc() { Some(*(i as usize as *const u8) as f64) } else { None } }}
/// JS の Uint8Array への代入 (out の外・小数の位置は何もしない。値は ToUint8)
#[inline]
unsafe fn wr(out: *mut u8, out_len: f64, i: f64, v: f64) { unsafe {
    if i >= 0.0 && i < out_len && i == i.trunc() {
        let b = if v.is_finite() { (v.trunc().rem_euclid(256.0)) as u8 } else { 0 };
        *out.add(i as usize) = b;
    }
}}
/// JS の subarray の begin・end (ToIntegerOrInfinity、負は後ろから、0〜長さに収める)
#[inline]
fn rel(v: f64, len: f64) -> f64 {
    let v = if v.is_nan() { 0.0 } else { v.trunc() };
    if v < 0.0 { (len + v).max(0.0) } else { v.min(len) }
}
/// img.set(mem.subarray(s, e), at): 写す元はメモリー全体の subarray、写す先は out の at から (はみ出しは JS では例外だが、呼ぶ所では起きない)
unsafe fn set_sub(out: *mut u8, out_len: f64, at: f64, s: f64, e: f64, ml: f64) { unsafe {
    let b = rel(s, ml);
    let en = rel(e, ml);
    let n = if en > b { en - b } else { 0.0 };
    let at = if at.is_nan() { 0.0 } else { at.trunc() };
    if n <= 0.0 || at < 0.0 || at + n > out_len { return; }
    std::ptr::copy(b as usize as *const u8, out.add(at as usize), n as usize);
}}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn v_i420(y: f64, cb: f64, cr: f64, stride: f64, sh: f64, cw_in: f64, ch_in: f64, coded_h: f64,   // コマを I420 の並びにして out に書く
                                w: f64, h: f64, interlaced: u32, out: *mut u8, out_len: usize) { unsafe {
    let ml = mem_len();
    let ol = out_len as f64;
    if interlaced != 0 {
        let mut yy = 0.0;
        while yy < h {
            let a = y + js_max(0.0, yy - 1.0) * stride;
            let b = y + yy * stride;
            let c = y + js_min(sh - 1.0, yy + 1.0) * stride;
            let o = yy * w;
            // 普通のコマ: 3 行とも全部メモリーの中なら整数で回す
            let lo = js_min(js_min(a, b), c);
            let hi = js_max(js_max(a, b), c) + w;
            if lo >= 0.0 && hi <= ml && a == a.trunc() && b == b.trunc() && c == c.trunc() && o == o.trunc() && o >= 0.0 && o + w <= ol && w == w.trunc() && w >= 0.0 {
                let (ap, bp, cp, op) = (a as usize as *const u8, b as usize as *const u8, c as usize as *const u8, out.add(o as usize));
                for x in 0..w as usize {
                    *op.add(x) = ((*ap.add(x) as u32 + 2 * *bp.add(x) as u32 + *cp.add(x) as u32 + 2) >> 2) as u8;
                }
            } else {
                let mut x = 0.0;
                while x < w {
                    let v = match (rd(a + x, ml), rd(b + x, ml), rd(c + x, ml)) {
                        (Some(p), Some(q), Some(r)) => ((p + 2.0 * q + r + 2.0) as i32 >> 2) as f64,
                        _ => 0.0,   // NaN >> 2 は 0
                    };
                    wr(out, ol, o + x, v);
                    x += 1.0;
                }
            }
            yy += 1.0;
        }
    } else {
        let mut yy = 0.0;
        while yy < h {
            set_sub(out, ol, yy * w, y + yy * stride, y + yy * stride + w, ml);
            yy += 1.0;
        }
    }
    // 色差 (JS の >> は ToInt32 の後)
    let cw = ((w as i64 as i32) >> 1) as f64;
    let chh = ((h as i64 as i32) >> 1) as f64;
    let o1 = w * h;
    let o2 = o1 + cw * chh;
    let sy = js_max(1.0, js_round(ch_in * 2.0 / coded_h));
    let sx = js_max(1.0, js_round(cw_in * 2.0 / stride));
    let mut yy = 0.0;
    while yy < chh {
        let r = yy * sy * cw_in;
        if sx == 1.0 {
            set_sub(out, ol, o1 + yy * cw, cb + r, cb + r + cw, ml);
            set_sub(out, ol, o2 + yy * cw, cr + r, cr + r + cw, ml);
        } else {
            let mut x = 0.0;
            while x < cw {
                wr(out, ol, o1 + yy * cw + x, rd(cb + r + x * sx, ml).unwrap_or(0.0));
                wr(out, ol, o2 + yy * cw + x, rd(cr + r + x * sx, ml).unwrap_or(0.0));
                x += 1.0;
            }
        }
        yy += 1.0;
    }
}}
