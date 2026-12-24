// 【追加 0.1593】暗号化した ZIP を解く計算 (src/common/zip-crypto.ts の 0.1118〜0.1592 を写した)。
//   ・ZipCrypto (APPNOTE 6.3.10 の 6.1): 鍵 3 つを CRC-32 と掛け算で更新し、1 バイトずつ解く。
//   ・WinZip の AES の CTR: 数は 1 から、下の桁が先の並びで 1 ずつ足す。AES の 1 ブロックの暗号化は FIPS-197 (T 表)。
//     【直し 0.1593】0.1592 までの TypeScript は、Uint8Array の ++ が 256 を返すので桁が上がらず、4,080 バイトを超える中身が
//     化けていた (256 ブロック目から数が 0 に戻っていた)。ここでは正しく桁を上げる。
// 鍵の作り方 (PBKDF2)・HMAC は今までどおり JS の WebCrypto。
use crate::{bytes, set_result};

fn crc_table() -> [u32; 256] {   // CRC-32 の表 (鍵の更新に使う)
    let mut t = [0u32; 256];
    for n in 0..256u32 { let mut c = n; for _ in 0..8 { c = if c & 1 != 0 { 0xedb8_8320 ^ (c >> 1) } else { c >> 1 }; } t[n as usize] = c; }
    t
}

struct Zc { k: [u32; 3], t: [u32; 256] }   // ZipCrypto の状態: 鍵 3 つと CRC-32 の表
impl Zc {
    #[inline]
    fn crc(&self, c: u32, b: u32) -> u32 { self.t[((c ^ b) & 0xff) as usize] ^ (c >> 8) }   // CRC-32 を 1 バイト進める
    #[inline]
    fn update(&mut self, b: u32) {   // 1 バイト (解いた後の値) で鍵を進める
        self.k[0] = self.crc(self.k[0], b);
        self.k[1] = self.k[1].wrapping_add(self.k[0] & 0xff).wrapping_mul(134_775_813).wrapping_add(1);
        self.k[2] = self.crc(self.k[2], self.k[1] >> 24);
    }
    #[inline]
    fn stream(&self) -> u32 { let t = (self.k[2] | 2) & 0xffff; (t.wrapping_mul(t ^ 1) >> 8) & 0xff }   // 鍵から次の 1 バイトの鍵の流れを作る
}

/// ZipCrypto で解く。check0・check1 は頭の 12 バイトの最後の値の候補 (無ければ -1)。
/// 0 = 合言葉が合った (result に頭の 12 バイトを除いた中身)、1 = 合わない、2 = 12 バイトより短い
#[unsafe(no_mangle)]
pub unsafe extern "C" fn zipcrypto_decrypt(data: *const u8, len: usize, pw: *const u8, pw_len: usize, check0: i32, check1: i32) -> i32 { unsafe {
    let (d, p) = (bytes(data, len), bytes(pw, pw_len));
    if d.len() < 12 { return 2; }
    let mut z = Zc { k: [0x1234_5678, 0x2345_6789, 0x3456_7890], t: crc_table() };   // 鍵の初めの値 (APPNOTE の決まり) に合言葉を 1 文字ずつ入れる
    for &b in p { z.update(b as u32); }
    let mut out = Vec::with_capacity(d.len() - 12);
    let mut last = 0u32;
    for (i, &x) in d.iter().enumerate() {   // 頭の 12 バイトも解き、最後のバイトが確かめの値 (CRC か時刻の上位バイト) と合うかで合言葉を見分ける
        let c = x as u32 ^ z.stream();
        z.update(c);
        if i < 12 { last = c; } else { out.push(c as u8); }
        if i == 11 && last as i32 != check0 && last as i32 != check1 { return 1; }
    }
    set_result(out);
    0
}}

struct Aes { sbox: [u8; 256], t: [[u32; 256]; 4], w: Vec<u32> }   // AES の暗号化だけ (CTR なので復号は使わない)。sbox = S 箱、t = 1 回分をまとめた T 表 4 つ、w = 回ごとの鍵
impl Aes {
    fn new(key: &[u8]) -> Aes {   // 鍵から AES の鍵の列を作る
        let (mut pow, mut log) = ([0u8; 256], [0u8; 256]);   // GF(2^8) の累乗と対数の表 (生成元 3) から S 箱を作る: 逆数を取り、アフィン変換をして 0x63 を足す
        let mut x: u32 = 1;
        for i in 0..255 { pow[i] = x as u8; log[x as usize] = i as u8; x ^= (x << 1) ^ (if x & 0x80 != 0 { 0x11b } else { 0 }); x &= 0xff; }
        let mut sbox = [0u8; 256];
        for i in 0..256usize {
            let s = if i != 0 { pow[(255 - log[i] as usize) % 255] as u32 } else { 0 };
            let s = s ^ ((s << 1) | (s >> 7)) ^ ((s << 2) | (s >> 6)) ^ ((s << 3) | (s >> 5)) ^ ((s << 4) | (s >> 4)) ^ 0x63;
            sbox[i] = (s & 0xff) as u8;
        }
        let x2 = |v: u32| ((v << 1) ^ (if v & 0x80 != 0 { 0x11b } else { 0 })) & 0xff;
        let mut t = [[0u32; 256]; 4];   // T 表: S 箱の値に MixColumns の係数 (2・1・1・3) を掛けた 4 バイト。残りの 3 つは 1 バイトずつ回したもの
        for i in 0..256 {
            let s = sbox[i] as u32; let s2 = x2(s); let s3 = s2 ^ s;
            let v = (s2 << 24) | (s << 16) | (s << 8) | s3;
            t[0][i] = v; t[1][i] = v.rotate_right(8); t[2][i] = v.rotate_right(16); t[3][i] = v.rotate_right(24);
        }
        let nk = key.len() / 4; let nr = nk + 6;   // 鍵の広げ方 (FIPS-197 5.2)。nk = 鍵の 4 バイトの数、nr = 回の数 (10・12・14)
        let mut w = vec![0u32; 4 * (nr + 1)];
        for i in 0..nk { w[i] = u32::from_be_bytes([key[4 * i], key[4 * i + 1], key[4 * i + 2], key[4 * i + 3]]); }
        let sb = |v: u32| sbox[v as usize & 0xff] as u32;
        let mut rcon: u32 = 1;
        for i in nk..w.len() {
            let mut tt = w[i - 1];
            if i % nk == 0 {
                tt = ((sb(tt >> 16) << 24) | (sb(tt >> 8) << 16) | (sb(tt) << 8) | sb(tt >> 24)) ^ (rcon << 24);
                rcon = ((rcon << 1) ^ (if rcon & 0x80 != 0 { 0x11b } else { 0 })) & 0xff;
            } else if nk > 6 && i % nk == 4 {
                tt = (sb(tt >> 24) << 24) | (sb(tt >> 16) << 16) | (sb(tt >> 8) << 8) | sb(tt);
            }
            w[i] = w[i - nk] ^ tt;
        }
        Aes { sbox, t, w }
    }
    fn encrypt(&self, inp: &[u8; 16], out: &mut [u8; 16]) {   // 16 バイトを 1 ブロック暗号化する: 初めに鍵を足し、nr - 1 回は T 表で、最後の回は S 箱だけ (MixColumns なし)
        let (w, t, sbox) = (&self.w, &self.t, &self.sbox);
        let nr = w.len() / 4 - 1;
        let rd = |i: usize| u32::from_be_bytes([inp[i], inp[i + 1], inp[i + 2], inp[i + 3]]);
        let (mut s0, mut s1, mut s2, mut s3) = (rd(0) ^ w[0], rd(4) ^ w[1], rd(8) ^ w[2], rd(12) ^ w[3]);
        let mut k = 4;
        let tb = |a: u32, b: u32, c: u32, d: u32, kk: u32| t[0][(a >> 24) as usize] ^ t[1][((b >> 16) & 0xff) as usize] ^ t[2][((c >> 8) & 0xff) as usize] ^ t[3][(d & 0xff) as usize] ^ kk;
        for _ in 1..nr {
            let t0 = tb(s0, s1, s2, s3, w[k]); let t1 = tb(s1, s2, s3, s0, w[k + 1]);
            let t2 = tb(s2, s3, s0, s1, w[k + 2]); let t3 = tb(s3, s0, s1, s2, w[k + 3]);
            s0 = t0; s1 = t1; s2 = t2; s3 = t3; k += 4;
        }
        let sb = |v: u32| sbox[(v & 0xff) as usize] as u32;
        let last = |a: u32, b: u32, c: u32, d: u32, kk: u32| ((sb(a >> 24) << 24) | (sb(b >> 16) << 16) | (sb(c >> 8) << 8) | sb(d)) ^ kk;
        let o = [last(s0, s1, s2, s3, w[k]), last(s1, s2, s3, s0, w[k + 1]), last(s2, s3, s0, s1, w[k + 2]), last(s3, s0, s1, s2, w[k + 3])];
        for i in 0..4 { out[4 * i..4 * i + 4].copy_from_slice(&o[i].to_be_bytes()); }
    }
}

/// WinZip の AES-CTR で解く (鍵は 16・24・32 バイト)。0 = できた (result)、1 = 鍵の長さが違う
#[unsafe(no_mangle)]
pub unsafe extern "C" fn winzip_aes_ctr(key: *const u8, key_len: usize, data: *const u8, len: usize) -> i32 { unsafe {
    if key_len != 16 && key_len != 24 && key_len != 32 { return 1; }
    let aes = Aes::new(bytes(key, key_len));
    let d = bytes(data, len);
    let mut out = vec![0u8; d.len()];
    let (mut ctr, mut ks) = ([0u8; 16], [0u8; 16]);
    for (bi, chunk) in d.chunks(16).enumerate() {
        for b in ctr.iter_mut() { *b = b.wrapping_add(1); if *b != 0 { break; } }   // 下の桁から 1 足す (桁を上げる)
        aes.encrypt(&ctr, &mut ks);
        let o = &mut out[bi * 16..bi * 16 + chunk.len()];
        for (j, &x) in chunk.iter().enumerate() { o[j] = x ^ ks[j]; }
    }
    set_result(out);
    0
}}
