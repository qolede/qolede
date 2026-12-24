// 【追加 0.10751】暗号化された .ppt (RC4 CryptoAPI、[MS-OFFCRYPTO] 2.3.5・[MS-PPT] 2.3.7)。
// 鍵: H0 = SHA-1(塩 + 合言葉の UTF-16LE)、ブロックの鍵 = SHA-1(H0 + ブロックの番号) の先頭 keySize/8 バイト (40 ビットは 5 バイト + 0 の 11 バイト)。
// .ppt は持続オブジェクトごとに、その番号をブロックの番号にして記録の頭から解く (UserEdit・持続オブジェクトの表・暗号の記録は暗号化されない)。
// 合言葉を付けずに保存したもの (読み取り専用の暗号化) は既定の合言葉 "/01Hannes Ruescher/01" で解ける。
use sha1::{Digest, Sha1};

pub const DEFAULT_PASSWORD: &str = "/01Hannes Ruescher/01";

pub struct Rc4 { s: [u8; 256], i: u8, j: u8 }   // RC4 の状態
impl Rc4 {
    pub fn new(key: &[u8]) -> Rc4 {   // 鍵から RC4 の状態を作る
        let mut s = [0u8; 256];
        for (i, v) in s.iter_mut().enumerate() { *v = i as u8; }
        let mut j = 0u8;
        for i in 0..256 { j = j.wrapping_add(s[i]).wrapping_add(key[i % key.len()]); s.swap(i, j as usize); }
        Rc4 { s, i: 0, j: 0 }
    }
    pub fn apply(&mut self, b: &mut [u8]) {   // RC4 で b を解く (その場で書き換える)
        for x in b.iter_mut() {
            self.i = self.i.wrapping_add(1);
            self.j = self.j.wrapping_add(self.s[self.i as usize]);
            self.s.swap(self.i as usize, self.j as usize);
            *x ^= self.s[(self.s[self.i as usize].wrapping_add(self.s[self.j as usize])) as usize];
        }
    }
}

pub struct Key { h0: [u8; 20], bits: u32 }   // 文書の鍵 (パスワードのハッシュと、鍵のビット数)
pub enum Info { Ok(Key), Wrong, Bad }   // パスワードの確かめの結果 (Ok 合った・Wrong 違う・Bad 形が読めない)

fn u32le(d: &[u8], p: usize) -> u32 { if p + 4 <= d.len() { u32::from_le_bytes([d[p], d[p + 1], d[p + 2], d[p + 3]]) } else { 0 } }   // p の 4 バイトの数 (外なら 0)

impl Key {
    pub fn block(&self, n: u32) -> Rc4 {   // まとまり n の鍵の RC4 を作る
        let mut h = Sha1::new();
        h.update(self.h0);
        h.update(n.to_le_bytes());
        let f = h.finalize();
        let len = (self.bits / 8).clamp(5, 20) as usize;
        if len == 5 { let mut k = [0u8; 16]; k[..5].copy_from_slice(&f[..5]); Rc4::new(&k) } else { Rc4::new(&f[..len]) }
    }
}

/// EncryptionInfo (CryptSession10Container の中身) を読み、合言葉を確かめる
pub fn open(info: &[u8], password: &str) -> Info {
    if info.len() < 12 { return Info::Bad; }
    let hsize = u32le(info, 8) as usize;
    let h = 12;
    if hsize < 32 || h + hsize > info.len() { return Info::Bad; }
    let mut bits = u32le(info, h + 16);
    if bits == 0 { bits = 40; }
    let v = h + hsize;
    if v + 4 + 16 + 16 + 4 + 20 > info.len() { return Info::Bad; }
    let salt_size = (u32le(info, v) as usize).min(16);
    let salt = &info[v + 4..v + 4 + salt_size];
    let mut ver = [0u8; 16];
    ver.copy_from_slice(&info[v + 20..v + 36]);
    let mut vh = [0u8; 20];
    vh.copy_from_slice(&info[v + 40..v + 60]);
    let mut hh = Sha1::new();
    hh.update(salt);
    for u in password.encode_utf16() { hh.update(u.to_le_bytes()); }
    let h0: [u8; 20] = hh.finalize().into();
    let key = Key { h0, bits };
    let mut r = key.block(0);
    r.apply(&mut ver);
    r.apply(&mut vh);
    let got: [u8; 20] = Sha1::digest(ver).into();
    if got == vh { Info::Ok(key) } else { Info::Wrong }
}
