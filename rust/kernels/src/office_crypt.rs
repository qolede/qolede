// 【追加 0.9821】Office の暗号の計算 (src/office-core/xls-crypt.ts・doc-crypt.ts の MD5・SHA-1・RC4・ブロックごとの鍵の作り直し・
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
pub(crate) fn sha1(msg: &[u8]) -> [u8; 20] { sha1::Sha1::digest(msg).into() }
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

#[no_mangle]
pub unsafe extern "C" fn md5_digest(p: *const u8, n: usize) { set_result(md5(bytes(p, n)).to_vec()); }   // MD5 の値を結果に入れる
#[no_mangle]
pub unsafe extern "C" fn sha1_digest(p: *const u8, n: usize) { set_result(sha1(bytes(p, n)).to_vec()); }
/// RC4 の鍵の流れを drop バイト進めてから data に重ねる (その場で書き換える)
#[no_mangle]
pub unsafe extern "C" fn rc4_apply(key: *const u8, klen: usize, data: *mut u8, len: usize, drop: usize) {
    let mut r = Rc4::new(bytes(key, klen));
    for _ in 0..drop { r.next(); }
    if len == 0 { return; }
    let d = std::slice::from_raw_parts_mut(data, len);
    for b in d.iter_mut() { *b ^= r.next(); }
}
/// ブロックごとに鍵を作り直す RC4 (Excel・Word)。mark が 0 (位置) なら skip より後ろ、そうでなければ mark が 0 でないバイトを解く
#[no_mangle]
pub unsafe extern "C" fn office_rc4(data: *mut u8, len: usize, mark: *const u8, skip: usize, block: usize, mode: u32, base: *const u8, base_len: usize, key_bits: u32) {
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
}
/// Excel の XOR 難読化: 印 (1・2) の付いたひと続きごとに、並びの位置を (続きの終わり (+ 4: 印 2)) % 16 から始め、
/// ((元 ^ 並び) を右へ 5 ビット回す) で out に書く。印の無いバイトの out はそのまま
#[no_mangle]
pub unsafe extern "C" fn xls_xor(wb: *const u8, mark: *const u8, out: *mut u8, len: usize, xor: *const u8) {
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
}

// ---- Blowfish ----
// 【変更 0.9952】OSS の blowfish・cfb-mode crate (RustCrypto、MIT / Apache-2.0) に換えた。0.9821〜0.9951 の自前の計算 (円周率の 1,042 語の表も) は消した。
// blowfish crate の鍵は 4〜56 バイト。1〜3 バイトの鍵は、Blowfish の鍵の広げ方 (鍵を頭から繰り返して 72 バイトにする) で同じになるよう、
// 4 バイト以上になるまで繰り返して渡す (1 → 4、2 → 4、3 → 6 バイト)。
/// Blowfish CFB (64 ビットの送り)。decrypt が 1 なら復号。結果は result
#[no_mangle]
pub unsafe extern "C" fn blowfish_cfb(key: *const u8, klen: usize, iv: *const u8, data: *const u8, len: usize, decrypt: u32) {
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
}
