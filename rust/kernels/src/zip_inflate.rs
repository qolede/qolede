// 【追加 0.9401】ZIP の Deflate (方式 8) の展開 (作者の依頼「ZIP の展開も Rust/WebAssembly に移す」2026-12-18)。
// 0.9400 までは src/common/zip.ts がブラウザー内蔵の DecompressionStream('deflate-raw') (Chromium の zlib) で展開していた。
// inflate_raw.rs (DWF・DGN、辞書つき) は zlib の puff と同じ 1 ビットずつの読みで、内蔵の展開の 2 倍ほど遅かったので、
// ここは libdeflate と同じ作り (64 ビットのビットの溜め・符号の表を 1 回で引く (長い符号は子の表)・出力の器を先に取る・
// 8 バイトずつ写す) にして速さをそろえた。
// 壊れの見分けは zlib (inflate.c・inflate_table) と同じ (inflate_raw.rs の 0.1541 と同じ決まり):
//   ・無圧縮の塊の NLEN が LEN の補数でない、型 3 の塊、文字・長さの記号が 286 個・距離の記号が 30 個を超える組、塊の終わり (256) の無い組、
//     符号の長さの符号 16 が先頭、繰り返しが組の外へ出る
//   ・符号の長さの組が溢れている。足りない組は、符号の長さの符号では壊れ、文字・長さと距離では符号が 1 つ (長さ 1) だけのときだけ受け取る
//   ・表に無い符号 (足りない組の空き・決まった表の 286・287 と距離 30・31)、出力より前を指す距離、入力が途中で終わる
// 状態: 0 = できた (RESULT に出力、consumed に使った入力のバイト数)、1 = 壊れている、
//       2 = 出力が limit に届いた (RESULT に先頭の limit バイト。そこまでに壊れは無い)、
//       3 = 入力が途中で終わった (RESULT にそこまでの出力。zlib は入力を待つ所で、内蔵の展開は流れを閉じたときに誤りにする)。
// 符号を読むのに要るビットが入力の終わりの先にかかるときは、壊れより先に 3 にする (zlib は足りるまで入力を待つため)。
use crate::{bytes, set_result, CONSUMED};

const LEN_BASE: [u16; 29] = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LEN_EXTRA: [u8; 29] = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE: [u16; 30] = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DIST_EXTRA: [u8; 30] = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const ORDER: [usize; 19] = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
const LIT_BITS: u32 = 11;   // 文字・長さの表の 1 段目のビット数
const DIST_BITS: u32 = 8;   // 距離の表の 1 段目のビット数
const CL_BITS: u32 = 7;     // 符号の長さの符号の表 (最長 7 ビットなので子の表は要らない)
const SLACK: usize = 16;    // 8 バイトずつ写すときに器の後ろへはみ出してよい分

// 表の 1 つの値: ビット 0〜7 = 使うビット数、8〜11 = 種類、12〜15 = 追加のビット数 (子の表ではその表のビット数)、16〜31 = 値
const K_LIT: u32 = 0;    // 文字 (値 = バイト)
const K_LEN: u32 = 1;    // 長さ・距離 (値 = 基数)
const K_END: u32 = 2;    // 塊の終わり
const K_SUB: u32 = 3;    // 子の表へ (値 = 子の表の始まり)
const K_BAD: u32 = 4;    // 表に無い符号 (値 = 0、ビット数 0)
#[inline(always)]
fn ent(len: u32, kind: u32, aux: u32, val: u32) -> u32 { len | kind << 8 | aux << 12 | val << 16 }

struct Broken;

/// 符号の長さから表を作る。kind: 0 = 符号の長さの符号、1 = 文字・長さ、2 = 距離。壊れた組 (zlib と同じ見分け) は Err
fn build(lengths: &[u8], kind: u32, bits: u32, table: &mut Vec<u32>, fixed: bool) -> Result<(), Broken> {
    let mut count = [0i32; 16];
    for &l in lengths { count[l as usize] += 1; }
    count[0] = 0;
    let (mut left, mut max) = (1i32, 0usize);
    for len in 1..16 {
        left = (left << 1) - count[len];
        if left < 0 { return Err(Broken); }   // 溢れている
        if count[len] != 0 { max = len; }
    }
    // 足りない (決まった符号の表は確かめない。距離の 5 ビット 30 個は足りないが zlib も表をそのまま使う)
    if !fixed && !(left == 0 || max == 0 || (kind != 0 && max == 1)) { return Err(Broken); }
    let size = 1usize << bits;
    table.clear();
    table.resize(size, ent(1, K_BAD, 0, 0));   // 表に無い符号 (zlib は 1 ビットとして扱う)
    // 正準の符号: 長さごとの最初の符号
    let mut next = [0u32; 16];
    let mut code = 0u32;
    for len in 1..16 { code = (code + count[len - 1] as u32) << 1; next[len] = code; }
    // 長い符号の子の表の大きさ: 1 段目の位置ごとに、そこへ来る符号のいちばん長いもの
    let mut sub_bits = vec![0u32; size];
    let mut nx = next;
    let mut codes = vec![0u32; lengths.len()];
    for (s, &l) in lengths.iter().enumerate() {
        if l == 0 { continue; }
        let l = l as u32;
        let c = nx[l as usize]; nx[l as usize] += 1;
        let r = c.reverse_bits() >> (32 - l);   // DEFLATE は符号を上のビットから書くので、下から読む溜めのために逆にする
        codes[s] = r;
        if l > bits { let i = (r as usize) & (size - 1); sub_bits[i] = sub_bits[i].max(l - bits); }
    }
    for i in 0..size {
        if sub_bits[i] != 0 {
            let start = table.len() as u32;
            table[i] = ent(bits, K_SUB, sub_bits[i], start);
            table.resize(table.len() + (1usize << sub_bits[i]), ent(1, K_BAD, 0, 0));
        }
    }
    for (s, &l) in lengths.iter().enumerate() {
        if l == 0 { continue; }
        let l = l as u32;
        let e = |len: u32| -> u32 {
            match kind {
                0 => ent(len, K_LIT, 0, s as u32),
                1 => if s < 256 { ent(len, K_LIT, 0, s as u32) } else if s == 256 { ent(len, K_END, 0, 0) } else if s < 286 { ent(len, K_LEN, LEN_EXTRA[s - 257] as u32, LEN_BASE[s - 257] as u32) } else { ent(len, K_BAD, 0, 0) },
                _ => if s < 30 { ent(len, K_LEN, DIST_EXTRA[s] as u32, DIST_BASE[s] as u32) } else { ent(len, K_BAD, 0, 0) },
            }
        };
        let r = codes[s];
        if l <= bits {
            let v = e(l);
            let mut j = r as usize;
            while j < size { table[j] = v; j += 1 << l; }
        } else {
            let p = table[(r as usize) & (size - 1)];
            let sb = (p >> 12) & 15;
            let start = (p >> 16) as usize;
            let v = e(l - bits);
            let mut j = (r >> bits) as usize;
            while j < (1usize << sb) { table[start + j] = v; j += 1 << (l - bits); }
        }
    }
    Ok(())
}

struct Bits<'a> { input: &'a [u8], p: usize, bits: u64, nb: u32 }
impl<'a> Bits<'a> {
    /// 溜めを 56 ビット以上にする。入力の終わりの先は 0 を足す (使ったかどうかは over で見る)
    #[inline(always)]
    fn refill(&mut self) {
        if self.nb > 56 { return; }
        let end = self.input.len();
        if self.p + 8 <= end {
            let w = u64::from_le_bytes(self.input[self.p..self.p + 8].try_into().unwrap());
            self.bits |= w << self.nb;
            self.p += ((63 - self.nb) >> 3) as usize;
            self.nb |= 56;
        } else {
            while self.nb <= 56 {
                if self.p < end { self.bits |= (self.input[self.p] as u64) << self.nb; }
                self.p += 1;
                self.nb += 8;
            }
        }
    }
    /// 入力の終わりを越えて読んだ (使った) か
    #[inline(always)]
    fn over(&self) -> bool { self.p * 8 - (self.nb as usize) > self.input.len() * 8 }
    /// 溜めの中の本当の入力のビットが k より少ない (入力の終わりの先の 0 を使うことになる)
    #[inline(always)]
    fn short(&self, k: u32) -> bool { (self.nb as usize) < k as usize + self.p.saturating_sub(self.input.len()) * 8 }
    #[inline(always)]
    fn take(&mut self, k: u32) -> u32 { let v = (self.bits & ((1u64 << k) - 1)) as u32; self.bits >>= k; self.nb -= k; v }
    #[inline(always)]
    fn look(&self, table: &[u32], bits: u32) -> u32 {
        let e = table[(self.bits as usize) & ((1usize << bits) - 1)];
        if (e >> 8) & 15 == K_SUB {
            let sb = (e >> 12) & 15;
            let sub = table[(e >> 16) as usize + ((self.bits >> bits) as usize & ((1usize << sb) - 1))];
            // 子の表の値の「使うビット数」に 1 段目の分を足して返す
            return sub + bits;
        }
        e
    }
}

enum End { Done, Limit, Short }   // Short = 入力が途中で終わった (そこまでの出力はある)

/// 器を n バイトに広げる。0 で埋めない (書く前に読む所は無い: 写しは書いた所からだけ読み、余りは捨てる)
fn grow(buf: &mut Vec<u8>, n: usize) {
    if n <= buf.len() { return; }
    buf.reserve_exact(n - buf.len());
    unsafe { buf.set_len(n); }
}

/// 出力の器。cap は今の大きさ (後ろに SLACK バイトの余り)、limit を超えては広げない
struct Out { buf: Vec<u8>, o: usize, cap: usize, limit: usize }
impl Out {
    /// k バイトを書ける場所を作る。limit を超えるなら書ける分 (limit - o) を返す
    #[inline(always)]
    fn room(&mut self, k: usize) -> usize {
        if self.o + k <= self.cap { return k; }
        if self.cap < self.limit {
            let want = (self.cap.saturating_mul(2)).max(self.o + k).min(self.limit);
            grow(&mut self.buf, want + SLACK);
            self.cap = want;
            if self.o + k <= self.cap { return k; }
        }
        self.limit - self.o
    }
}

fn run(input: &[u8], hint: usize, limit: usize) -> Result<(Out, End, usize), Broken> {
    let mut bs = Bits { input, p: 0, bits: 0, nb: 0 };
    let first = (if hint > 0 { hint } else { input.len().saturating_mul(4).max(1 << 16) }).min(limit);
    let mut buf = Vec::new();
    grow(&mut buf, first + SLACK);
    let mut out = Out { buf, o: 0, cap: first, limit };
    let mut lit: Vec<u32> = Vec::with_capacity(4096);
    let mut dist: Vec<u32> = Vec::with_capacity(1024);
    let mut cl: Vec<u32> = Vec::with_capacity(128);
    let mut fixed_built = false;
    loop {
        bs.refill();
        let last = bs.take(1);
        let kind = bs.take(2);
        if bs.over() { return Ok((out, End::Short, 0)); }
        if kind == 0 {
            // 無圧縮: バイトの境目へ (溜めの中の端数を捨て、溜めた分のバイトを戻す)
            let drop = bs.nb & 7;
            bs.take(drop);
            bs.p -= (bs.nb >> 3) as usize;
            bs.bits = 0; bs.nb = 0;
            let p = bs.p;
            if p + 4 > input.len() { return Ok((out, End::Short, 0)); }
            let len = input[p] as usize | (input[p + 1] as usize) << 8;
            if (len ^ (input[p + 2] as usize | (input[p + 3] as usize) << 8)) != 0xFFFF { return Err(Broken); }
            // 途中で切れた塊も、ある分は出す (zlib と同じ)
            let have = len.min(input.len() - (p + 4));
            let k = out.room(have);
            out.buf[out.o..out.o + k].copy_from_slice(&input[p + 4..p + 4 + k]);
            out.o += k;
            if k < have || out.o == out.limit { return Ok((out, End::Limit, 0)); }
            if have < len { return Ok((out, End::Short, 0)); }
            bs.p = p + 4 + len;
        } else if kind == 3 {
            return Err(Broken);
        } else {
            if kind == 1 {
                if !fixed_built {
                    let mut l = [8u8; 288];
                    for x in &mut l[144..256] { *x = 9; }
                    for x in &mut l[256..280] { *x = 7; }
                    build(&l, 1, LIT_BITS, &mut lit, true)?;
                    build(&[5u8; 32], 2, DIST_BITS, &mut dist, true)?;
                    fixed_built = true;
                }
            } else {
                fixed_built = false;
                let nlen = bs.take(5) as usize + 257;
                let ndist = bs.take(5) as usize + 1;
                let ncode = bs.take(4) as usize + 4;
                if bs.over() { return Ok((out, End::Short, 0)); }
                if nlen > 286 || ndist > 30 { return Err(Broken); }
                let mut cls = [0u8; 19];
                for i in 0..ncode { bs.refill(); cls[ORDER[i]] = bs.take(3) as u8; }
                if bs.over() { return Ok((out, End::Short, 0)); }
                build(&cls, 0, CL_BITS, &mut cl, false)?;
                let mut ls = [0u8; 320];
                let total = nlen + ndist;
                let mut i = 0usize;
                while i < total {
                    bs.refill();
                    let e = cl[(bs.bits as usize) & ((1 << CL_BITS) - 1)];
                    if bs.short(e & 255) { return Ok((out, End::Short, 0)); }
                    if (e >> 8) & 15 == K_BAD { return Err(Broken); }
                    bs.take(e & 255);
                    let sym = e >> 16;
                    if sym < 16 { ls[i] = sym as u8; i += 1; if bs.over() { return Ok((out, End::Short, 0)); } continue; }
                    // zlib は繰り返しの追加のビットが揃ってから、先頭の 16 を誤りにする
                    let rep = if sym == 16 { 3 + bs.take(2) } else if sym == 17 { 3 + bs.take(3) } else { 11 + bs.take(7) } as usize;
                    if bs.over() { return Ok((out, End::Short, 0)); }
                    if sym == 16 && i == 0 { return Err(Broken); }
                    let prev = if sym == 16 { ls[i - 1] } else { 0 };
                    if i + rep > total { return Err(Broken); }
                    for x in &mut ls[i..i + rep] { *x = prev; }
                    i += rep;
                }
                if ls[256] == 0 { return Err(Broken); }
                build(&ls[..nlen], 1, LIT_BITS, &mut lit, false)?;
                build(&ls[nlen..total], 2, DIST_BITS, &mut dist, false)?;
            }
            // 記号を読んで出力する
            loop {
                bs.refill();
                let e = bs.look(&lit, LIT_BITS);
                let k = (e >> 8) & 15;
                if bs.short(e & 255) { return Ok((out, End::Short, 0)); }
                if k == K_LIT {
                    bs.take(e & 255);
                    if bs.over() { return Ok((out, End::Short, 0)); }
                    if out.o >= out.cap && out.room(1) == 0 { return Ok((out, End::Limit, 0)); }
                    out.buf[out.o] = (e >> 16) as u8;
                    out.o += 1;
                    if out.o == out.limit { return Ok((out, End::Limit, 0)); }
                    continue;
                }
                if k == K_END { bs.take(e & 255); if bs.over() { return Ok((out, End::Short, 0)); } break; }
                if k != K_LEN { return Err(Broken); }
                bs.take(e & 255);
                if bs.short((e >> 12) & 15) { return Ok((out, End::Short, 0)); }
                let len = (e >> 16) as usize + bs.take((e >> 12) & 15) as usize;
                let d = bs.look(&dist, DIST_BITS);
                if bs.short(d & 255) { return Ok((out, End::Short, 0)); }
                if (d >> 8) & 15 != K_LEN { return Err(Broken); }
                bs.take(d & 255);
                let dd = (d >> 16) as usize + bs.take((d >> 12) & 15) as usize;
                if bs.over() { return Ok((out, End::Short, 0)); }
                if dd > out.o { return Err(Broken); }
                let k = out.room(len);
                let o = out.o;
                let buf = &mut out.buf;
                if dd >= 8 {
                    // 8 バイトずつ (器の後ろの余りにはみ出してよい)
                    let mut s = o - dd;
                    let mut t = o;
                    let end = o + k;
                    while t < end {
                        let w: [u8; 8] = buf[s..s + 8].try_into().unwrap();
                        buf[t..t + 8].copy_from_slice(&w);
                        s += 8; t += 8;
                    }
                } else if dd == 1 {
                    let b = buf[o - 1];
                    buf[o..o + k].fill(b);
                } else {
                    for j in 0..k { buf[o + j] = buf[o + j - dd]; }
                }
                out.o += k;
                if out.o == out.limit { return Ok((out, End::Limit, 0)); }
            }
        }
        if last != 0 { break; }
    }
    // 使った入力: 最後の塊の終わりのビットを含むバイトまで
    let used = (bs.p * 8 - bs.nb as usize).div_ceil(8);
    Ok((out, End::Done, used))
}

/// ZIP の Deflate を展開する。hint = 書庫に書かれた大きさ (0 = 不明)、limit = 出力の上限 (これに届いたら止める)
#[no_mangle]
pub unsafe extern "C" fn zip_inflate(input: *const u8, input_len: usize, hint: usize, limit: usize) -> i32 {
    match run(bytes(input, input_len), hint, limit) {
        Ok((mut out, end, used)) => {
            out.buf.truncate(out.o);
            set_result(out.buf);
            CONSUMED = used;
            match end { End::Done => 0, End::Limit => 2, End::Short => 3 }
        }
        Err(Broken) => { set_result(Vec::new()); 1 }
    }
}
