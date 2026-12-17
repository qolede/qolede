// 【追加 0.7551】Argon2id (RFC 9106、版 0x13) の鍵の導出と、その中で使う BLAKE2b (RFC 7693)。
// 合言葉つきの OpenDocument (LibreOffice 24.2 からの丸ごとの暗号化、ODF 1.5 の案) の鍵を作る (src/office-core/odf-crypt.ts)。
// WebCrypto に Argon2 は無い。TypeScript の版 (tests/unit/ref/argon2-ts.ts) は 64 MB・3 回で約 7 秒かかったので、ここに書いた。
// 秘密の値 (K) と添え (X) も受け取る (RFC の試験値を確かめるため)。呼ぶ所は src/common/argon2.ts。
// 状態の値: 0 = できた (結果は result_ptr・result_len)、2 = 値が範囲の外か、メモリーが上限を超えた。
use crate::{bytes, set_result};

const IV: [u64; 8] = [
    0x6a09e667f3bcc908, 0xbb67ae8584caa73b, 0x3c6ef372fe94f82b, 0xa54ff53a5f1d36f1,
    0x510e527fade682d1, 0x9b05688c2b3e6c1f, 0x1f83d9abfb41bd6b, 0x5be0cd19137e2179,
];
const SIGMA: [[usize; 16]; 10] = [
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15], [14, 10, 4, 8, 9, 15, 13, 6, 1, 12, 0, 2, 11, 7, 5, 3],
    [11, 8, 12, 0, 5, 2, 15, 13, 10, 14, 3, 6, 7, 1, 9, 4], [7, 9, 3, 1, 13, 12, 11, 14, 2, 6, 5, 10, 4, 0, 15, 8],
    [9, 0, 5, 7, 2, 4, 10, 15, 14, 1, 11, 12, 6, 8, 3, 13], [2, 12, 6, 10, 0, 11, 8, 3, 4, 13, 7, 5, 15, 14, 1, 9],
    [12, 5, 1, 15, 14, 13, 4, 10, 0, 7, 6, 3, 9, 2, 8, 11], [13, 11, 7, 14, 12, 1, 3, 9, 5, 0, 15, 4, 8, 6, 2, 10],
    [6, 15, 14, 9, 11, 3, 0, 8, 12, 2, 13, 7, 1, 4, 10, 5], [10, 2, 8, 4, 7, 6, 1, 5, 15, 11, 9, 14, 3, 12, 13, 0],
];
/// 上限: 1 GB (LibreOffice の既定は 64 MB)
const MAX_MEMORY_KIB: u32 = 1 << 20;

struct Blake2b { h: [u64; 8], buf: [u8; 128], n: usize, t: u128, out_len: usize }
impl Blake2b {
    fn new(out_len: usize) -> Blake2b {
        let mut h = IV;
        h[0] ^= 0x0101_0000 ^ out_len as u64;   // 鍵なし・扇の数 1・深さ 1
        Blake2b { h, buf: [0; 128], n: 0, t: 0, out_len }
    }
    fn update(&mut self, b: &[u8]) -> &mut Self {
        for &x in b {
            if self.n == 128 { self.t += 128; self.compress(false); self.n = 0; }
            self.buf[self.n] = x;
            self.n += 1;
        }
        self
    }
    fn digest(&mut self) -> Vec<u8> {
        self.t += self.n as u128;
        for i in self.n..128 { self.buf[i] = 0; }
        self.compress(true);
        let mut out = Vec::with_capacity(self.out_len);
        for i in 0..self.out_len { out.push((self.h[i / 8] >> (8 * (i % 8))) as u8); }
        out
    }
    fn compress(&mut self, last: bool) {
        let mut m = [0u64; 16];
        for i in 0..16 {
            let mut w = [0u8; 8];
            w.copy_from_slice(&self.buf[8 * i..8 * i + 8]);
            m[i] = u64::from_le_bytes(w);
        }
        let mut v = [0u64; 16];
        v[..8].copy_from_slice(&self.h);
        v[8..].copy_from_slice(&IV);
        v[12] ^= self.t as u64;
        v[13] ^= (self.t >> 64) as u64;
        if last { v[14] = !v[14]; }
        for r in 0..12 {
            let s = &SIGMA[r % 10];
            for (k, &(a, b, c, d)) in [(0, 4, 8, 12), (1, 5, 9, 13), (2, 6, 10, 14), (3, 7, 11, 15), (0, 5, 10, 15), (1, 6, 11, 12), (2, 7, 8, 13), (3, 4, 9, 14)].iter().enumerate() {
                let (x, y) = (m[s[2 * k]], m[s[2 * k + 1]]);
                v[a] = v[a].wrapping_add(v[b]).wrapping_add(x); v[d] = (v[d] ^ v[a]).rotate_right(32);
                v[c] = v[c].wrapping_add(v[d]); v[b] = (v[b] ^ v[c]).rotate_right(24);
                v[a] = v[a].wrapping_add(v[b]).wrapping_add(y); v[d] = (v[d] ^ v[a]).rotate_right(16);
                v[c] = v[c].wrapping_add(v[d]); v[b] = (v[b] ^ v[c]).rotate_right(63);
            }
        }
        for i in 0..8 { self.h[i] ^= v[i] ^ v[i + 8]; }
    }
}

/// 長さの決まった BLAKE2b (RFC 9106 の 3.3 の H')
fn h_prime(out_len: usize, parts: &[&[u8]]) -> Vec<u8> {
    let mut first = Blake2b::new(out_len.min(64));
    first.update(&(out_len as u32).to_le_bytes());
    for p in parts { first.update(p); }
    if out_len <= 64 { return first.digest(); }
    let r = out_len.div_ceil(32) - 2;
    let mut out = Vec::with_capacity(out_len);
    let mut v = first.digest();
    out.extend_from_slice(&v[..32]);
    for _ in 1..r { v = Blake2b::new(64).update(&v).digest(); out.extend_from_slice(&v[..32]); }
    out.extend_from_slice(&Blake2b::new(out_len - 32 * r).update(&v).digest());
    out
}

#[inline(always)]
fn bla(a: u64, b: u64) -> u64 { a.wrapping_add(b).wrapping_add(2u64.wrapping_mul((a & 0xffff_ffff) * (b & 0xffff_ffff))) }
#[inline(always)]
fn gb(v: &mut [u64; 128], a: usize, b: usize, c: usize, d: usize) {
    v[a] = bla(v[a], v[b]); v[d] = (v[d] ^ v[a]).rotate_right(32);
    v[c] = bla(v[c], v[d]); v[b] = (v[b] ^ v[c]).rotate_right(24);
    v[a] = bla(v[a], v[b]); v[d] = (v[d] ^ v[a]).rotate_right(16);
    v[c] = bla(v[c], v[d]); v[b] = (v[b] ^ v[c]).rotate_right(63);
}
#[inline(always)]
fn perm(v: &mut [u64; 128], i: [usize; 16]) {
    gb(v, i[0], i[4], i[8], i[12]); gb(v, i[1], i[5], i[9], i[13]); gb(v, i[2], i[6], i[10], i[14]); gb(v, i[3], i[7], i[11], i[15]);
    gb(v, i[0], i[5], i[10], i[15]); gb(v, i[1], i[6], i[11], i[12]); gb(v, i[2], i[7], i[8], i[13]); gb(v, i[3], i[4], i[9], i[14]);
}
/// 圧縮関数 G(x, y)。with_xor なら out に重ねる (2 回目からの通り道)
fn fill_block(x: &[u64; 128], y: &[u64; 128], out: &mut [u64; 128], with_xor: bool) {
    let mut r = [0u64; 128];
    for i in 0..128 { r[i] = x[i] ^ y[i]; }
    let mut z = r;
    for i in 0..8 {
        let b = 16 * i;
        perm(&mut z, [b, b + 1, b + 2, b + 3, b + 4, b + 5, b + 6, b + 7, b + 8, b + 9, b + 10, b + 11, b + 12, b + 13, b + 14, b + 15]);
    }
    for i in 0..8 {
        let b = 2 * i;
        perm(&mut z, [b, b + 1, b + 16, b + 17, b + 32, b + 33, b + 48, b + 49, b + 64, b + 65, b + 80, b + 81, b + 96, b + 97, b + 112, b + 113]);
    }
    if with_xor { for i in 0..128 { out[i] ^= z[i] ^ r[i]; } } else { for i in 0..128 { out[i] = z[i] ^ r[i]; } }
}
fn to_block(b: &[u8]) -> [u64; 128] {
    let mut o = [0u64; 128];
    for i in 0..128 {
        let mut w = [0u8; 8];
        w.copy_from_slice(&b[8 * i..8 * i + 8]);
        o[i] = u64::from_le_bytes(w);
    }
    o
}

/// Argon2id の本体。値が範囲の外なら None
fn argon2id_core(pw: &[u8], salt: &[u8], secret: &[u8], ad: &[u8], t: u32, m_kib: u32, lanes: u32, tag_len: u32) -> Option<Vec<u8>> {
    if lanes < 1 || lanes > 0xff_ffff || t < 1 || tag_len < 4 || m_kib < 8 * lanes || m_kib > MAX_MEMORY_KIB { return None; }
    let m_blocks = (4 * lanes * (m_kib / (4 * lanes))) as usize;
    let p = lanes as usize;
    let q = m_blocks / p;
    let seg = q / 4;
    let le = |n: u32| n.to_le_bytes();
    let h0 = Blake2b::new(64)
        .update(&le(lanes)).update(&le(tag_len)).update(&le(m_kib)).update(&le(t)).update(&le(0x13)).update(&le(2))
        .update(&le(pw.len() as u32)).update(pw).update(&le(salt.len() as u32)).update(salt)
        .update(&le(secret.len() as u32)).update(secret).update(&le(ad.len() as u32)).update(ad).digest();
    let mut mem: Vec<[u64; 128]> = Vec::new();
    if mem.try_reserve_exact(m_blocks).is_err() { return None; }
    mem.resize(m_blocks, [0u64; 128]);
    for l in 0..p {
        mem[l * q] = to_block(&h_prime(1024, &[&h0, &le(0), &le(l as u32)]));
        mem[l * q + 1] = to_block(&h_prime(1024, &[&h0, &le(1), &le(l as u32)]));
    }
    let zero = [0u64; 128];
    let mut input = [0u64; 128];
    let mut addr = [0u64; 128];
    let mut tmp = [0u64; 128];
    for pass in 0..t as usize {
        for sl in 0..4usize {
            for l in 0..p {
                let indep = pass == 0 && sl < 2;
                let next = |input: &mut [u64; 128], addr: &mut [u64; 128], tmp: &mut [u64; 128]| {
                    input[6] += 1;
                    fill_block(&zero, input, tmp, false);
                    fill_block(&zero, tmp, addr, false);
                };
                if indep {
                    input = [0u64; 128];
                    input[0] = pass as u64; input[1] = l as u64; input[2] = sl as u64;
                    input[3] = m_blocks as u64; input[4] = t as u64; input[5] = 2;
                }
                let mut start = 0;
                if pass == 0 && sl == 0 { start = 2; if indep { next(&mut input, &mut addr, &mut tmp); } }
                for i in start..seg {
                    let col = sl * seg + i;
                    let cur = l * q + col;
                    let prev = if col == 0 { l * q + q - 1 } else { cur - 1 };
                    let rnd = if indep {
                        if i % 128 == 0 { next(&mut input, &mut addr, &mut tmp); }
                        addr[i % 128]
                    } else { mem[prev][0] };
                    let (j1, j2) = (rnd & 0xffff_ffff, rnd >> 32);
                    let ref_lane = if pass == 0 && sl == 0 { l } else { (j2 % p as u64) as usize };
                    let same = ref_lane == l;
                    let area: u64 = if pass == 0 {
                        if same { (sl * seg + i - 1) as u64 } else { (sl * seg) as u64 - if i == 0 { 1 } else { 0 } }
                    } else if same { (q - seg + i - 1) as u64 } else { (q - seg) as u64 - if i == 0 { 1 } else { 0 } };
                    let x = (j1 * j1) >> 32;
                    let y = (area * x) >> 32;
                    let rel = area - 1 - y;
                    let start_pos = if pass == 0 || sl == 3 { 0 } else { (sl + 1) * seg };
                    let ref_col = (start_pos + rel as usize) % q;
                    let rb = ref_lane * q + ref_col;
                    let (a, b) = (mem[prev], mem[rb]);
                    fill_block(&a, &b, &mut mem[cur], pass > 0);
                }
            }
        }
    }
    let mut c = [0u64; 128];
    for l in 0..p { for i in 0..128 { c[i] ^= mem[l * q + q - 1][i]; } }
    let mut cb = Vec::with_capacity(1024);
    for w in c.iter() { cb.extend_from_slice(&w.to_le_bytes()); }
    Some(h_prime(tag_len as usize, &[&cb]))
}

/// Argon2id (版 0x13)。合言葉・塩・秘密・添えを受け皿から読み、tag_len バイトの鍵を結果に置く
#[no_mangle]
pub unsafe extern "C" fn argon2id(pw: *const u8, pw_len: usize, salt: *const u8, salt_len: usize, secret: *const u8, secret_len: usize,
    ad: *const u8, ad_len: usize, t: u32, m_kib: u32, lanes: u32, tag_len: u32) -> u32 {
    match argon2id_core(bytes(pw, pw_len), bytes(salt, salt_len), bytes(secret, secret_len), bytes(ad, ad_len), t, m_kib, lanes, tag_len) {
        Some(v) => { set_result(v); 0 }
        None => 2,
    }
}
