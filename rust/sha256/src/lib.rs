// 【追加 0.898】SHA-256 を流し読みで計算する (FIPS 180-4)。ブラウザーの Web Crypto は丸ごとのデータしか受け取らないので、
// 512 MB を超えるファイルはこちらで計算する (src/app/15-file-hash.ts)。crate も標準ライブラリも使わない。
// JS は input(n) で受け皿の位置をもらい、そこにデータを置いて update(n) を呼ぶ。終わったら finish() の位置から 32 バイトを読む。
#![no_std]

use core::arch::wasm32::{memory_grow, memory_size};

#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    core::arch::wasm32::unreachable()
}

extern "C" {
    static __heap_base: u8;
}

const PAGE: usize = 65536;
const K: [u32; 64] = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];
const H0: [u32; 8] = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];

static mut H: [u32; 8] = H0;
static mut BLOCK: [u8; 64] = [0; 64]; // 64 バイトに満たない残り
static mut FILL: usize = 0;
static mut TOTAL: u64 = 0; // 読んだバイト数
static mut OUT: [u8; 32] = [0; 32];

fn compress(h: &mut [u32; 8], b: &[u8]) {
    let mut w = [0u32; 64];
    for i in 0..16 {
        w[i] = u32::from_be_bytes([b[i * 4], b[i * 4 + 1], b[i * 4 + 2], b[i * 4 + 3]]);
    }
    for i in 16..64 {
        let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
        let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
        w[i] = w[i - 16].wrapping_add(s0).wrapping_add(w[i - 7]).wrapping_add(s1);
    }
    let [mut a, mut bb, mut c, mut d, mut e, mut f, mut g, mut hh] = *h;
    for i in 0..64 {
        let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
        let ch = (e & f) ^ (!e & g);
        let t1 = hh.wrapping_add(s1).wrapping_add(ch).wrapping_add(K[i]).wrapping_add(w[i]);
        let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
        let maj = (a & bb) ^ (a & c) ^ (bb & c);
        let t2 = s0.wrapping_add(maj);
        hh = g;
        g = f;
        f = e;
        e = d.wrapping_add(t1);
        d = c;
        c = bb;
        bb = a;
        a = t1.wrapping_add(t2);
    }
    for (x, y) in h.iter_mut().zip([a, bb, c, d, e, f, g, hh]) {
        *x = x.wrapping_add(y);
    }
}

/// 計算をはじめからにする
#[no_mangle]
pub extern "C" fn reset() {
    unsafe {
        H = H0;
        FILL = 0;
        TOTAL = 0;
    }
}

/// n バイトの受け皿の位置。0 は取れなかったとき
#[no_mangle]
pub extern "C" fn input(n: usize) -> usize {
    let at = core::ptr::addr_of!(__heap_base) as usize;
    let Some(end) = at.checked_add(n) else { return 0 };
    let have = memory_size(0) * PAGE;
    if end > have && memory_grow(0, (end - have).div_ceil(PAGE)) == usize::MAX {
        return 0;
    }
    at
}

/// 受け皿の先頭 n バイトを足す
#[no_mangle]
pub unsafe extern "C" fn update(n: usize) {
    let data = core::slice::from_raw_parts(core::ptr::addr_of!(__heap_base), n);
    let h = &mut *core::ptr::addr_of_mut!(H);
    let block = &mut *core::ptr::addr_of_mut!(BLOCK);
    TOTAL = TOTAL.wrapping_add(n as u64);
    let mut i = 0;
    if FILL > 0 {
        let take = (64 - FILL).min(n);
        block[FILL..FILL + take].copy_from_slice(&data[..take]);
        FILL += take;
        i = take;
        if FILL < 64 {
            return;
        }
        compress(h, block);
        FILL = 0;
    }
    while i + 64 <= n {
        compress(h, &data[i..i + 64]);
        i += 64;
    }
    let rest = n - i;
    block[..rest].copy_from_slice(&data[i..]);
    FILL = rest;
}

/// 終わりの詰め物をして、32 バイトの値の位置を返す
#[no_mangle]
pub unsafe extern "C" fn finish() -> usize {
    let h = &mut *core::ptr::addr_of_mut!(H);
    let block = &mut *core::ptr::addr_of_mut!(BLOCK);
    let bits = TOTAL.wrapping_mul(8);
    block[FILL] = 0x80;
    block[FILL + 1..].fill(0);
    if FILL >= 56 {
        compress(h, block);
        block.fill(0);
    }
    block[56..].copy_from_slice(&bits.to_be_bytes());
    compress(h, block);
    let out = &mut *core::ptr::addr_of_mut!(OUT);
    for (i, v) in h.iter().enumerate() {
        out[i * 4..i * 4 + 4].copy_from_slice(&v.to_be_bytes());
    }
    out.as_ptr() as usize
}
