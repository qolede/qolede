// 【追加 0.9821】Office の暗号の計算 (src/office-core/excel/crypt.ts・word/crypt.ts の MD5・SHA-1・RC4・ブロックごとの鍵の作り直し・
// Excel の XOR 難読化、src/common/blowfish.ts の Blowfish CFB を写した。0.9811 までの TypeScript は tests/unit/ref/office-crypt-ts.ts と
// tests/unit/ref/blowfish-ts.ts)。パスワードの確かめ・暗号の形の読み分け・どのバイトを解くかの印付けは TypeScript のまま。
//   md5_digest・sha1_digest: 結果 (16・20 バイト) を result に置く。
//   rc4_apply: 鍵 key の RC4 の鍵の流れを drop バイト進めてから data に重ねる (その場で書き換える)。
//   office_rc4: 流れを block バイトごとの鍵で解く (その場で)。mode 0 = RC4 ([MS-OFFCRYPTO] 2.3.6。鍵 = MD5(基の 5 バイト + ブロックの番号))、
//     1 = RC4 CryptoAPI (2.3.5。H = SHA-1(基 + ブロックの番号)、40 ビットは 5 バイト + 0 の 11 バイト、ほかは頭の bits / 8 バイト)。
//     mark があれば mark が 0 でないバイトだけ、無ければ skip より後ろのバイトだけを解く (Excel は 1,024・Word は 512)。
//   xls_xor: Excel の XOR 難読化 ([MS-OFFCRYPTO] 2.3.7.4 Method 1) で印の付いたひと続きを解く (out に書く)。
//   blowfish_cfb: Blowfish の CFB (64 ビットの送り) の復号・暗号化。結果は result に置く。鍵は 1〜56 バイト、iv は 8 バイト (確かめは JS)。

use crate::{bytes, set_result};

use md5::Digest as _;
// ---- MD5・SHA-1 ----
// 【変更 0.9952】OSS の md-5・sha1 crate (RustCrypto、MIT / Apache-2.0) に換えた。0.9821〜0.9951 の自前の計算は消した。
pub(crate) fn md5(msg: &[u8]) -> [u8; 16] { md5::Md5::digest(msg).into() }
pub(crate) fn sha1(msg: &[u8]) -> [u8; 20] { sha1::Sha1::digest(msg).into() }   // SHA-1 の要約
// ---- RC4 ----
// 【0.9952】RC4 は自前のまま。OSS の rc4 crate は鍵の長さを型で決める (組み立てのとき) 作りで、文書ごとに長さが変わる鍵 (5〜16 バイトなど) に
// 合わない。計算は 20 行ほど。
pub(crate) struct Rc4 { s: [u8; 256], i: u8, j: u8 }
impl Rc4 {
    pub(crate) fn new(key: &[u8]) -> Rc4 {   // 鍵から RC4 の初めの並びを作る
        let mut s = [0u8; 256];
        for i in 0..256 { s[i] = i as u8; }
        let mut j: u8 = 0;
        for i in 0..256 {
            // 鍵が空のとき TypeScript は NaN & 255 = 0 になっていた (使うのは 5 バイト以上の鍵だけ)
            j = if key.is_empty() { 0 } else { j.wrapping_add(s[i]).wrapping_add(key[i % key.len()]) };
            s.swap(i, j as usize);
        }
        Rc4 { s, i: 0, j: 0 }
    }
    #[inline] pub(crate) fn next(&mut self) -> u8 {
        self.i = self.i.wrapping_add(1);
        self.j = self.j.wrapping_add(self.s[self.i as usize]);
        self.s.swap(self.i as usize, self.j as usize);
        self.s[(self.s[self.i as usize].wrapping_add(self.s[self.j as usize])) as usize]
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn md5_digest(p: *const u8, n: usize) { unsafe { set_result(md5(bytes(p, n)).to_vec()); }}   // MD5 の値を結果に入れる
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sha1_digest(p: *const u8, n: usize) { unsafe { set_result(sha1(bytes(p, n)).to_vec()); }}   // SHA-1 の要約 20 バイトを RESULT に
/// RC4 の鍵の流れを drop バイト進めてから data に重ねる (その場で書き換える)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn rc4_apply(key: *const u8, klen: usize, data: *mut u8, len: usize, drop: usize) { unsafe {
    let mut r = Rc4::new(bytes(key, klen));
    for _ in 0..drop { r.next(); }
    if len == 0 { return; }
    let d = std::slice::from_raw_parts_mut(data, len);
    for b in d.iter_mut() { *b ^= r.next(); }
}}
/// ブロックごとに鍵を作り直す RC4 (Excel・Word)。mark が 0 (位置) なら skip より後ろ、そうでなければ mark が 0 でないバイトを解く
#[unsafe(no_mangle)]
pub unsafe extern "C" fn office_rc4(data: *mut u8, len: usize, mark: *const u8, skip: usize, block: usize, mode: u32, base: *const u8, base_len: usize, key_bits: u32) { unsafe {
    if len == 0 || block == 0 { return; }
    let d = std::slice::from_raw_parts_mut(data, len);
    let m = if mark.is_null() { None } else { Some(bytes(mark, len)) };
    let base = bytes(base, base_len);
    let mut kb = Vec::with_capacity(base_len + 4);
    let mut blk: u32 = 0;
    let mut a = 0usize;
    while a < len {
        let b = (a + block).min(len);
        let any = match m { Some(m) => m[a..b].iter().any(|&x| x != 0), None => b > skip };
        if any {
            kb.clear(); kb.extend_from_slice(base); kb.extend_from_slice(&blk.to_le_bytes());
            let key: Vec<u8> = if mode == 0 { md5(&kb).to_vec() } else {
                let h = sha1(&kb);
                let bits = if key_bits == 0 { 40 } else { key_bits };
                if bits == 40 { let mut k = h[..5].to_vec(); k.extend_from_slice(&[0u8; 11]); k } else { h[..(bits as usize / 8).min(20)].to_vec() }
            };
            let mut r = Rc4::new(&key);
            for q in a..b {
                let ks = r.next();
                let hit = match m { Some(m) => m[q] != 0, None => q >= skip };
                if hit { d[q] ^= ks; }
            }
        }
        a = b;
        blk = blk.wrapping_add(1);
    }
}}
/// Excel の XOR 難読化: 印 (1・2) の付いたひと続きごとに、並びの位置を (続きの終わり (+ 4: 印 2)) % 16 から始め、
/// ((元 ^ 並び) を右へ 5 ビット回す) で out に書く。印の無いバイトの out はそのまま
#[unsafe(no_mangle)]
pub unsafe extern "C" fn xls_xor(wb: *const u8, mark: *const u8, out: *mut u8, len: usize, xor: *const u8) { unsafe {
    if len == 0 { return; }
    let w = bytes(wb, len);
    let m = bytes(mark, len);
    let o = std::slice::from_raw_parts_mut(out, len);
    let x = bytes(xor, 16);
    let mut q = 0usize;
    while q < len {
        if m[q] == 0 { q += 1; continue; }
        let mk = m[q];
        let mut end = q;
        while end < len && m[end] == mk { end += 1; }
        let mut xi = (end + if mk == 2 { 4 } else { 0 }) % 16;
        for k in q..end { o[k] = (w[k] ^ x[xi]).rotate_right(5); xi = (xi + 1) % 16; }
        q = end;
    }
}}

// ---- Blowfish ----
// 【変更 0.9952】OSS の blowfish・cfb-mode crate (RustCrypto、MIT / Apache-2.0) に換えた。0.9821〜0.9951 の自前の計算 (円周率の 1,042 語の表も) は消した。
// blowfish crate の鍵は 4〜56 バイト。1〜3 バイトの鍵は、Blowfish の鍵の広げ方 (鍵を頭から繰り返して 72 バイトにする) で同じになるよう、
// 4 バイト以上になるまで繰り返して渡す (1 → 4、2 → 4、3 → 6 バイト)。
/// Blowfish CFB (64 ビットの送り)。decrypt が 1 なら復号。結果は result
#[unsafe(no_mangle)]
pub unsafe extern "C" fn blowfish_cfb(key: *const u8, klen: usize, iv: *const u8, data: *const u8, len: usize, decrypt: u32) { unsafe {
    use cfb_mode::cipher::KeyIvInit;
    let k = bytes(key, klen);
    if k.is_empty() || k.len() > 56 { set_result(Vec::new()); return; }
    let mut kk = k.to_vec();
    while kk.len() < 4 { kk.extend_from_slice(k); }
    let iv = bytes(iv, 8);
    let mut out = bytes(data, len).to_vec();
    if decrypt != 0 {
        match cfb_mode::Decryptor::<blowfish::Blowfish>::new_from_slices(&kk, iv) { Ok(c) => c.decrypt(&mut out), Err(_) => out.clear() }
    } else {
        match cfb_mode::Encryptor::<blowfish::Blowfish>::new_from_slices(&kk, iv) { Ok(c) => c.encrypt(&mut out), Err(_) => out.clear() }
    }
    set_result(out);
}}

// ---- 【追加 0.11946】Excel の XOR 難読化の鍵 ([MS-OFFCRYPTO] 2.3.7。src/office-core/excel/crypt.ts の xorVerifier・xorArray から) ----
const XOR_PAD: [u8; 15] = [0xBB, 0xFF, 0xFF, 0xBA, 0xFF, 0xFF, 0xB9, 0x80, 0x00, 0xBE, 0x0F, 0x00, 0xBF, 0x0F, 0x00];
const XOR_INITIAL: [u16; 15] = [0xE1F0, 0x1D0F, 0xCC9C, 0x84C0, 0x110C, 0x0E10, 0xF1CE, 0x313E, 0x1872, 0xE139, 0xD40F, 0x84F9, 0x280C, 0xA96A, 0x4EC3];
const XOR_MATRIX: [u16; 105] = [
    0xAEFC, 0x4DD9, 0x9BB2, 0x2745, 0x4E8A, 0x9D14, 0x2A09, 0x7B61, 0xF6C2, 0xFDA5, 0xEB6B, 0xC6F7, 0x9DCF, 0x2BBF, 0x4563, 0x8AC6,
    0x05AD, 0x0B5A, 0x16B4, 0x2D68, 0x5AD0, 0x0375, 0x06EA, 0x0DD4, 0x1BA8, 0x3750, 0x6EA0, 0xDD40, 0xD849, 0xA0B3, 0x5147, 0xA28E,
    0x553D, 0xAA7A, 0x44D5, 0x6F45, 0xDE8A, 0xAD35, 0x4A4B, 0x9496, 0x390D, 0x721A, 0xEB23, 0xC667, 0x9CEF, 0x29FF, 0x53FE, 0xA7FC,
    0x5FD9, 0x47D3, 0x8FA6, 0x0F6D, 0x1EDA, 0x3DB4, 0x7B68, 0xF6D0, 0xB861, 0x60E3, 0xC1C6, 0x93AD, 0x377B, 0x6EF6, 0xDDEC, 0x45A0,
    0x8B40, 0x06A1, 0x0D42, 0x1A84, 0x3508, 0x6A10, 0xAA51, 0x4483, 0x8906, 0x022D, 0x045A, 0x08B4, 0x1168, 0x76B4, 0xED68, 0xCAF1,
    0x85C3, 0x1BA7, 0x374E, 0x6E9C, 0x3730, 0x6E60, 0xDCC0, 0xA9A1, 0x4363, 0x86C6, 0x1DAD, 0x3331, 0x6662, 0xCCC4, 0x89A9, 0x0373,
    0x06E6, 0x0DCC, 0x1021, 0x2042, 0x4084, 0x8108, 0x1231, 0x2462, 0x48C4];
/// パスワード (UTF-16、1〜15 字) の確かめの値を返し、16 バイトの難読化の並び (Method 1) を RESULT に置く。長さが外れていれば -1。
/// 1 字 (サロゲートの対も 1 字) を 1 バイト (符号の下 8 ビット) にする
#[unsafe(no_mangle)]
pub unsafe extern "C" fn xls_xor_key(p: *const u16, n: usize) -> i32 { unsafe {
    if n == 0 || n > 15 { return -1; }
    let s = std::slice::from_raw_parts(p, n);
    let mut pw: Vec<u8> = Vec::new();
    let mut i = 0;
    while i < n {
        pw.push(s[i] as u8);
        i += if (0xD800..0xDC00).contains(&s[i]) && i + 1 < n && (0xDC00..0xE000).contains(&s[i + 1]) { 2 } else { 1 };
    }
    let mut v = 0i32;
    for &b in pw.iter().rev().chain(&[n as u8]) { v = (((v >> 14) & 1) ^ ((v << 1) & 0x7FFF)) ^ b as i32; }
    let m = pw.len();
    let mut key = XOR_INITIAL[m - 1];
    let mut el = 0x68usize;
    for &c in pw.iter().rev() { for k in 0..7 { if (c << k) & 0x40 != 0 { key ^= XOR_MATRIX[el]; } el = el.wrapping_sub(1); } }
    let half = [key as u8, (key >> 8) as u8];   // 偶数の位置は下のバイト、奇数の位置は上のバイト
    let out: Vec<u8> = (0..16).map(|i| {
        let c = if i < m { pw[i] } else { XOR_PAD[i - m] };
        (c ^ half[i & 1]).rotate_right(1)
    }).collect();
    crate::set_result(out);
    (v ^ 0xCE4B) & 0xFFFF
}}
