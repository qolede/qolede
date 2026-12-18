// 【追加 0.1591】ZIP の Deflate64 (圧縮方式 9) とふつうの Deflate の展開。src/common/inflate64.ts (0.1118〜0.1590 の TypeScript) をそのまま写した。
// cap を超えたらそこで止め、cap バイトまでを返す (呼ぶ側が超えたかを見る)。consumed は使った入力のバイト数 (gzip のメンバーの境目)。
use crate::{bytes, set_result, CONSUMED};

const LEN_BASE: [u32; 29] = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];   // 長さの符号 257〜285 の基の長さと足すビット数。Deflate64 では最後 (285) が 3 + 16 ビットになる (run の中で替える)
const LEN_EXTRA: [u32; 29] = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE: [u32; 32] = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577, 32769, 49153];   // 距離の符号の基の距離と足すビット数。30・31 は Deflate64 だけが使う (窓 64 KB)
const DIST_EXTRA: [u32; 32] = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13, 14, 14];
const CL_ORDER: [usize; 19] = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];   // 長さの符号の表の長さが並ぶ順 (RFC 1951 3.2.7)

pub(crate) struct Broken;   // データが壊れている印
struct Huff { count: [i32; 16], symbol: Vec<u16> }   // ハフマンの符号表 (count = 長さごとの符号の数、symbol = 長さ・符号の順に並べた記号)

fn huff(lengths: &[u8]) -> Result<Huff, Broken> {   // 長さの並びから符号表を作る (正準ハフマン符号)。符号が多すぎる (長さの合計が 1 を超える) 表は壊れとする
    let n = lengths.len();
    let mut count = [0i32; 16];
    let mut offs = [0usize; 16];
    let mut symbol = vec![0u16; n];
    for &l in lengths { count[(l & 15) as usize] += 1; }
    count[0] = 0;
    let mut left = 1i32;
    for len in 1..16 { left <<= 1; left -= count[len]; if left < 0 { return Err(Broken); } }
    for len in 1..15 { offs[len + 1] = offs[len] + count[len] as usize; }
    for (i, &l) in lengths.iter().enumerate() { if l != 0 { let l = (l & 15) as usize; symbol[offs[l]] = i as u16; offs[l] += 1; } }
    Ok(Huff { count, symbol })
}

struct St<'a> { src: &'a [u8], pos: usize, buf: u64, cnt: u32 }   // ビットの読み手 (下位ビットから読む)。buf = 読んだがまだ使っていないビット、cnt = その数
impl<'a> St<'a> {
    #[inline]
    fn bits(&mut self, k: u32) -> Result<u32, Broken> {   // k ビット読む。入力が尽きたら壊れとする
        while self.cnt < k {
            if self.pos >= self.src.len() { return Err(Broken); }
            self.buf |= (self.src[self.pos] as u64) << self.cnt; self.pos += 1; self.cnt += 8;
        }
        let v = (self.buf & ((1u64 << k) - 1)) as u32;
        self.buf >>= k; self.cnt -= k;
        Ok(v)
    }
    #[inline]
    fn decode(&mut self, h: &Huff) -> Result<u32, Broken> {   // 記号を 1 つ読む。1 ビットずつ読み、符号の長さの順に、その長さの符号の範囲に入ったら記号を返す (zlib の puff と同じ方法)
        let (mut code, mut first, mut index) = (0i32, 0i32, 0i32);
        for len in 1..16 {
            code |= self.bits(1)? as i32;
            let c = h.count[len];
            if code - c < first {
                // TypeScript の版は表の外を引くと undefined になり、そのあと壊れているとされる。ここでは初めから壊れているとする
                return h.symbol.get((index + (code - first)) as usize).map(|&s| s as u32).ok_or(Broken);
            }
            index += c; first += c; first <<= 1; code <<= 1;
        }
        Err(Broken)
    }
}

pub(crate) fn run(src: &[u8], cap: usize, deflate64: bool) -> Result<(Vec<u8>, usize), Broken> {   // 展開の本体。src の初めから読み、cap バイトで止める。返すのは (出力, 使った入力のバイト数)
    let mut st = St { src, pos: 0, buf: 0, cnt: 0 };
    let mut out: Vec<u8> = Vec::with_capacity(cap.min(1024usize.max(src.len().saturating_mul(4))));
    let window = if deflate64 { 65536 } else { 32768 };
    let mut len_base = LEN_BASE; let mut len_extra = LEN_EXTRA;
    if deflate64 { len_base[28] = 3; len_extra[28] = 16; }
    let n_dist = if deflate64 { 32 } else { 30 };
    let mut fl = [0u8; 288];   // 型 1 の決まった符号表 (文字 0〜143 は 8 ビット、144〜255 は 9、256〜279 は 7、280〜287 は 8、距離はすべて 5)
    for x in &mut fl[0..144] { *x = 8; } for x in &mut fl[144..256] { *x = 9; } for x in &mut fl[256..280] { *x = 7; } for x in &mut fl[280..288] { *x = 8; }
    let fixed_lit = huff(&fl)?; let fixed_dist = huff(&[5u8; 32])?;
    let mut last = 0;
    'outer: while last == 0 {
        last = st.bits(1)?;
        let typ = st.bits(2)?;
        if typ == 0 {   // 型 0 = 圧縮なし: バイトの境目にそろえ、長さとその補数を見て写す。cap を超える分は写さずに止める
            st.buf = 0; st.cnt = 0;
            let pos = st.pos;
            if pos + 4 > src.len() { return Err(Broken); }
            let len = src[pos] as usize | (src[pos + 1] as usize) << 8; let nlen = src[pos + 2] as usize | (src[pos + 3] as usize) << 8;
            st.pos += 4;
            if len != (!nlen & 0xffff) || st.pos + len > src.len() { return Err(Broken); }
            let k = if out.len() + len <= cap { len } else { cap - out.len() };
            out.extend_from_slice(&src[st.pos..st.pos + k]);
            st.pos += len;
            if k < len { break; }
            continue;
        }
        let dynamic;
        let (lit, dist) = if typ == 1 { (&fixed_lit, &fixed_dist) } else if typ == 2 {   // 型 1 = 決まった符号表、型 2 = 符号表がデータの中にある (長さの符号の表 → 符号の長さの並び。16〜18 は繰り返し)、型 3 は壊れ
            let nlen = st.bits(5)? as usize + 257; let ndist = st.bits(5)? as usize + 1; let ncode = st.bits(4)? as usize + 4;
            if nlen > 288 || ndist > 32 { return Err(Broken); }
            let mut cl = [0u8; 19];
            for i in 0..ncode { cl[CL_ORDER[i]] = st.bits(3)? as u8; }
            let clh = huff(&cl)?;
            let mut lens = vec![0u8; nlen + ndist];
            let mut i = 0usize;
            while i < nlen + ndist {
                let sym = st.decode(&clh)?;
                if sym < 16 { lens[i] = sym as u8; i += 1; continue; }
                let (rep, val) = if sym == 16 { if i == 0 { return Err(Broken); } (3 + st.bits(2)? as usize, lens[i - 1]) }
                    else if sym == 17 { (3 + st.bits(3)? as usize, 0) } else { (11 + st.bits(7)? as usize, 0) };
                if i + rep > nlen + ndist { return Err(Broken); }
                for x in &mut lens[i..i + rep] { *x = val; }
                i += rep;
            }
            if lens[256] == 0 { return Err(Broken); }
            dynamic = (huff(&lens[..nlen])?, huff(&lens[nlen..])?);
            (&dynamic.0, &dynamic.1)
        } else { return Err(Broken); };
        loop {   // 記号を読んで出力する: 0〜255 は文字、256 は区切りの終わり、257〜285 は長さで、その後に距離が続く (前の出力を写す)
            let sym = st.decode(lit)?;
            if sym < 256 { if out.len() + 1 > cap { break 'outer; } out.push(sym as u8); continue; }
            if sym == 256 { break; }
            let li = (sym - 257) as usize;
            if li >= 29 { return Err(Broken); }
            let len = (len_base[li] + st.bits(len_extra[li])?) as usize;
            let di = st.decode(dist)? as usize;
            if di >= n_dist { return Err(Broken); }
            let d = (DIST_BASE[di] + st.bits(DIST_EXTRA[di])?) as usize;
            let n = out.len();
            if d > n || d > window { return Err(Broken); }
            let k = if n + len <= cap { len } else { cap - n };   // cap を超える分は写さずに止める (呼ぶ側が cap に届いたかで超えたと見分ける)
            for j in 0..k { let b = out[n - d + j]; out.push(b); }
            if k < len { break 'outer; }
        }
    }
    let consumed = st.pos - (st.cnt >> 3) as usize;   // 使ったバイト数 = 読んだ位置から、まだ使っていない 8 ビット単位の分を引く
    Ok((out, consumed))
}

/// 0 = できた (result に出力、consumed に使った入力のバイト数)、1 = 壊れている
#[no_mangle]
pub unsafe extern "C" fn inflate64(src: *const u8, len: usize, cap: usize, deflate64: i32) -> i32 {
    match run(bytes(src, len), cap, deflate64 != 0) {
        Ok((out, consumed)) => { set_result(out); CONSUMED = consumed; 0 }
        Err(Broken) => 1,
    }
}
