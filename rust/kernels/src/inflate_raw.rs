// 【追加 0.1591】DWF の W2D と DGN V8 の展開。src/cad-engine/inflate-raw.ts (0.1491〜0.1590 の TypeScript、0.1541 の zlib と同じ壊れの見分け) を
// そのまま写した。辞書 (prefix) を渡せる。limit は辞書を含めた出力の上限。
use crate::{bytes, set_result, CONSUMED};

const LEN_BASE: [u16; 29] = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LEN_EXTRA: [u8; 29] = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE: [u16; 30] = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DIST_EXTRA: [u8; 30] = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const ORDER: [usize; 19] = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
const FAST: u32 = 10;
const FAST_SIZE: usize = 1 << FAST;

pub(crate) enum E { Broken, TooBig }   // 壊れの種類: Broken = データが壊れている、TooBig = 出力が上限を超えた

struct Huff { count: [i32; 16], symbol: [u16; 288], fast: Option<Vec<u16>> }   // ハフマンの符号表。count = 長さごとの符号の数、symbol = 長さ・符号の順に並べた記号、 fast = 先頭 FAST ビットで引く早見表 (値は 記号 << 4 | 長さ、0 は早見表に無い長い符号)。符号が多すぎる表では作らない

fn complete(h: &Huff, code_kind: bool) -> bool {   // 符号の長さが足りているか (zlib の inflate と同じ見分け)。足りない表は壊れとみなす。 長さの符号 (code_kind) は欠けを認めず、文字・距離の表は符号が 1 つだけ (長さ 1) の場合を認める
    let (mut left, mut max) = (1i32, 0);
    for len in 1..16 {
        left = (left << 1) - h.count[len];
        if left < 0 { return false; }
        if h.count[len] != 0 { max = len; }
    }
    left == 0 || max == 0 || (!code_kind && max == 1)
}

fn huff(lengths: &[u8]) -> Huff {   // 長さの並びから符号表を作る (DEFLATE の正準ハフマン符号)。長さ 0 の記号は使わない
    let mut count = [0i32; 16];
    let mut offs = [0i32; 16];
    let mut symbol = [0u16; 288];
    for &l in lengths { count[(l & 15) as usize] += 1; }
    count[0] = 0;
    for i in 1..15 { offs[i + 1] = offs[i] + count[i]; }
    for (i, &l) in lengths.iter().enumerate() { let l = (l & 15) as usize; if l != 0 { symbol[offs[l] as usize] = i as u16; offs[l] += 1; } }
    let mut left = 1i32;
    for len in 1..16 { left = (left << 1) - count[len]; if left < 0 { return Huff { count, symbol, fast: None }; } }
    let mut fast = vec![0u16; FAST_SIZE];   // 早見表: 長さ FAST ビットまでの符号を、ビットを逆にした位置 (DEFLATE は下位ビットから読む) から 1 << 長さ おきに埋める
    let (mut code, mut idx) = (0u32, 0usize);
    for len in 1..=FAST as usize {
        for _ in 0..count[len] {
            let mut r = 0usize;
            for b in 0..len { r |= (((code >> b) & 1) as usize) << (len - 1 - b); }
            let v = (symbol[idx] << 4) | len as u16;
            let mut j = r;
            while j < FAST_SIZE { fast[j] = v; j += 1 << len; }
            code += 1; idx += 1;
        }
        code <<= 1;
    }
    Huff { count, symbol, fast: Some(fast) }
}

struct St<'a> { input: &'a [u8], end: usize, p: usize, bits: u32, nb: u32, past: u32 }   // ビットの読み手。bits = 読んだがまだ使っていないビット (下位から)、nb = その数、 past = 早見表を引くために入力の終わりを越えて足した 0 のビット数 (使ってはいけない分)
impl<'a> St<'a> {
    #[inline]
    fn need(&mut self, k: u32) -> Result<u32, E> {   // k ビット読む。入力が尽きたら壊れとする
        while self.nb < k {
            if self.p >= self.end { return Err(E::Broken); }
            self.bits |= (self.input[self.p] as u32) << self.nb; self.p += 1; self.nb += 8;
        }
        let v = self.bits & ((1u32 << k) - 1);
        self.bits = if k >= 32 { 0 } else { self.bits >> k };
        self.nb -= k;
        Ok(v)
    }
    #[inline]
    fn mask(nb: u32) -> u32 { if nb == 0 { 0 } else if nb >= 32 { u32::MAX } else { (1u32 << nb) - 1 } }   // 下位 nb ビットだけ残す覆い
    #[inline]
    fn settle(&mut self) { if self.past != 0 { self.nb -= self.past; self.bits &= Self::mask(self.nb); self.past = 0; } }   // 入力の終わりを越えて足した分 (past) を取り除く。ビットをそのまま読む前に呼ぶ
    #[inline]
    fn decode(&mut self, h: &Huff) -> Result<u32, E> {   // 記号を 1 つ読む。まず早見表を引き、無ければ 1 ビットずつ読んで符号の長さの順に探す (zlib の puff と同じ方法)
        if let Some(fast) = &h.fast {
            while self.nb < FAST {
                if self.p < self.end { self.bits |= (self.input[self.p] as u32) << self.nb; self.p += 1; } else { self.past += 8; }
                self.nb += 8;
            }
            let v = fast[(self.bits as usize) & (FAST_SIZE - 1)];
            if v != 0 {
                let len = (v & 15) as u32;
                if (self.nb as i32) - (self.past as i32) < len as i32 { return Err(E::Broken); }
                self.bits >>= len; self.nb -= len;
                if self.past > self.nb { self.past = self.nb; }
                return Ok((v >> 4) as u32);
            }
            if self.past != 0 { self.nb -= self.past; self.bits &= Self::mask(self.nb); self.past = 0; }
        }
        let (mut code, mut first, mut index) = (0i32, 0i32, 0i32);   // 長い符号: 1 ビットずつ読み、その長さの符号の範囲に入ったら記号を返す
        for len in 1..=15 {
            code |= self.need(1)? as i32;
            let c = h.count[len];
            if code - c < first {
                let at = index + (code - first);
                if at < 0 || at >= 288 { return Err(E::Broken); }
                return Ok(h.symbol[at as usize] as u32);
            }
            index += c; first += c; first <<= 1; code <<= 1;
        }
        Err(E::Broken)
    }
}

pub(crate) fn run(input: &[u8], start: usize, prefix: &[u8], limit: usize) -> Result<(Vec<u8>, usize), E> {   // DEFLATE の展開の本体。start から読み、辞書 prefix の後に出力を足す。返すのは (辞書を含めた出力, 使った入力のバイト数)
    let end = input.len();
    let s0 = start.min(end);
    let mut st = St { input, end, p: s0, bits: 0, nb: 0, past: 0 };
    let mut cap = (65536usize.max(prefix.len() * 2)).min(limit.max(prefix.len()));
    let mut buf: Vec<u8> = Vec::with_capacity(cap);
    buf.extend_from_slice(prefix);
    // grow: n + k が cap を超えるときだけ上限を見る (TypeScript の版と同じ)
    macro_rules! room { ($k:expr) => {{ let k = $k; if buf.len() + k > cap { if buf.len() + k > limit { return Err(E::TooBig); } cap = (cap * 2).max(buf.len() + k).min(limit); buf.reserve(cap - buf.len()); } }}; }
    let mut fixed: Option<(Huff, Huff)> = None;
    loop {
        st.settle();
        let last = st.need(1)?;
        let kind = st.need(2)?;
        if kind == 0 {   // 型 0 = 圧縮なし: バイトの境目にそろえ、長さとその補数 (LEN・NLEN) を見て写す
            st.p -= (st.nb >> 3) as usize; st.bits = 0; st.nb = 0;
            if st.p + 4 > end { return Err(E::Broken); }
            let p = st.p;
            let len = input[p] as usize | (input[p + 1] as usize) << 8;
            if (len ^ (input[p + 2] as usize | (input[p + 3] as usize) << 8)) != 0xFFFF { return Err(E::Broken); }
            st.p += 4;
            if st.p + len > end { return Err(E::Broken); }
            room!(len);
            buf.extend_from_slice(&input[st.p..st.p + len]);
            st.p += len;
        } else if kind == 3 {   // 型 3 は無い
            return Err(E::Broken);
        } else {
            let dynamic;
            let (lit, dist): (&Huff, &Huff) = if kind == 1 {   // 型 1 = 決まった符号表 (文字 0〜143 は 8 ビット、144〜255 は 9、256〜279 は 7、280〜287 は 8、距離はすべて 5)。初めて使うときだけ作る
                if fixed.is_none() {
                    let mut l = [8u8; 288];
                    for x in &mut l[144..256] { *x = 9; }
                    for x in &mut l[256..280] { *x = 7; }
                    fixed = Some((huff(&l), huff(&[5u8; 30])));
                }
                let f = fixed.as_ref().unwrap();
                (&f.0, &f.1)
            } else {
                let nlen = st.need(5)? as usize + 257; let ndist = st.need(5)? as usize + 1; let ncode = st.need(4)? as usize + 4;   // 型 2 = 符号表がデータの中にある: 長さの符号の表 → 文字・長さと距離の符号の長さの並び (16〜18 は繰り返し) → 2 つの表
                if nlen > 286 || ndist > 30 { return Err(E::Broken); }
                let mut cl = [0u8; 19];
                for i in 0..ncode { cl[ORDER[i]] = st.need(3)? as u8; }
                let ch = huff(&cl);
                if !complete(&ch, true) { return Err(E::Broken); }
                let mut ls = [0u8; 320];
                let total = nlen + ndist;
                let mut i = 0usize;
                while i < total {
                    let sym = st.decode(&ch)?;
                    st.settle();
                    if sym < 16 { ls[i] = sym as u8; i += 1; continue; }   // 16 = 前の長さを 3〜6 回、17 = 0 を 3〜10 回、18 = 0 を 11〜138 回
                    if sym == 16 && i == 0 { return Err(E::Broken); }
                    let prev = if sym == 16 { ls[i - 1] } else { 0 };
                    let rep = if sym == 16 { 3 + st.need(2)? } else if sym == 17 { 3 + st.need(3)? } else { 11 + st.need(7)? } as usize;
                    if i + rep > total { return Err(E::Broken); }
                    for x in &mut ls[i..i + rep] { *x = prev; }
                    i += rep;
                }
                if ls[256] == 0 { return Err(E::Broken); }
                let l = huff(&ls[..nlen]);
                let d = huff(&ls[nlen..total]);
                if !complete(&l, false) || !complete(&d, false) { return Err(E::Broken); }
                dynamic = (l, d);
                (&dynamic.0, &dynamic.1)
            };
            loop {   // 記号を読んで出力する: 0〜255 は文字、256 は区切りの終わり、257〜285 は長さで、その後に距離が続く (前の出力を写す)
                let sym = st.decode(lit)?;
                if sym < 256 { room!(1); buf.push(sym as u8); continue; }
                if sym == 256 { break; }
                if sym > 285 { return Err(E::Broken); }
                st.settle();
                let len = LEN_BASE[(sym - 257) as usize] as usize + st.need(LEN_EXTRA[(sym - 257) as usize] as u32)? as usize;
                let ds = st.decode(dist)?;
                if ds > 29 { return Err(E::Broken); }
                st.settle();
                let d = DIST_BASE[ds as usize] as usize + st.need(DIST_EXTRA[ds as usize] as u32)? as usize;
                let n = buf.len();
                if d > n { return Err(E::Broken); }
                room!(len);
                if d >= len { buf.extend_from_within(n - d..n - d + len); }   // 距離が長さ以上なら重ならないので一度に写す。重なるときは 1 バイトずつ (同じ並びの繰り返しになる)
                else { for k in 0..len { let b = buf[n - d + k]; buf.push(b); } }
            }
        }
        if last != 0 { break; }
    }
    st.settle();   // 読み過ぎたバイト (まだ使っていない 8 ビット単位の分) を戻し、使ったバイト数を返す
    st.p -= (st.nb >> 3) as usize;
    Ok((buf, st.p - s0))
}

/// 0 = できた (result に辞書を除いた出力、consumed に使った入力のバイト数)、1 = 壊れている、2 = 上限を超えた
#[no_mangle]
pub unsafe extern "C" fn inflate_raw(input: *const u8, input_len: usize, start: usize, prefix: *const u8, prefix_len: usize, limit: usize) -> i32 {
    let pre = bytes(prefix, prefix_len);
    match run(bytes(input, input_len), start, pre, limit) {
        Ok((mut buf, consumed)) => { buf.drain(..pre.len()); set_result(buf); CONSUMED = consumed; 0 }
        Err(E::Broken) => 1,
        Err(E::TooBig) => 2,
    }
}
