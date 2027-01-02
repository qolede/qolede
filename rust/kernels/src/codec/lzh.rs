// 【追加 0.1592】LHA の -lh5-・-lh6-・-lh7- と -lh1- の展開、CRC-16。src/common/lh5.ts (0.959〜0.1591) をそのまま写した。
// 失敗の理由は番号で返し、JS の側で 0.1591 までと同じ文 (「途中で終わっている」など) にする。調べる順も同じ。
use crate::{bytes, set_result};

/// 失敗の理由 (lh5.ts の fail に渡していた文の番号。src/common/archive/lh5.ts の REASONS と同じ並び)
#[derive(Clone, Copy)]
#[repr(i32)]
pub enum Why {
    Truncated = 1, CodeLen = 2, TableOver = 3, TableEmpty = 4, TableShort = 5, Code = 6, Symbol = 7,
    PtCount = 8, ZeroRun = 9, CCount = 10, EmptyBlock = 11, TooFar = 12, TooLong = 13, BlockLeft = 14, Excess = 15, Pad = 16,
}
type R<T> = Result<T, Why>;   // 失敗の理由を返す結果の型

struct Bits<'a> { d: &'a [u8], bit: usize, total: usize }   // ビットの読み手 (LHA は上位ビットから読む)。bit = 次に読むビットの位置、total = 全体のビット数
impl<'a> Bits<'a> {
    #[inline]
    fn at(&self, b: usize) -> u32 { if b < self.total { ((self.d[b >> 3] >> (7 - (b & 7))) & 1) as u32 } else { 0 } }   // b ビット目 (終わりを越えたら 0。-lh1- の先読みで使う)
    #[inline]
    fn peek16(&self) -> u32 {   // 次の 16 ビットを読まずに見る (終わりを越えた分は 0)
        let i = self.bit >> 3;
        let v = match self.d.get(i..i + 3) {
            Some(x) => (x[0] as u32) << 16 | (x[1] as u32) << 8 | x[2] as u32,
            None => (0..3).fold(0, |v, k| v << 8 | *self.d.get(i + k).unwrap_or(&0) as u32),
        };
        (v >> (8 - (self.bit & 7))) & 0xFFFF
    }
    #[inline]
    fn read(&mut self, n: u32) -> R<u32> {   // n ビット (16 まで) 読む。足りなければ「途中で終わっている」
        if self.bit + n as usize > self.total { return Err(Why::Truncated); }
        let v = self.peek16() >> (16 - n);
        self.bit += n as usize;
        Ok(v)
    }
}

/// ハフマン符号の読み手 (single は表が 1 つの記号だけのとき)
struct Tree { count: [i32; 17], order: Vec<u16>, single: Option<u32>, fast: Vec<u16>, root: u32 }
const ROOT_BITS: u32 = 12;   // 表引きで読む符号の長さの上限 (これより長い符号は長さの順にたどる)
impl Tree {
    fn new(lens: &[u32]) -> R<Tree> {   // 長さの並びから表を作る。長さは 16 まで、符号の数がちょうど満ちる (多すぎも足りなさすぎも壊れ) ときだけ認める
        let mut count = [0i32; 17];
        for &n in lens { if n > 16 { return Err(Why::CodeLen); } if n != 0 { count[n as usize] += 1; } }
        let (mut left, mut used) = (1i32, 0i32);
        for n in 1..=16 { left = left * 2 - count[n]; if left < 0 { return Err(Why::TableOver); } used += count[n]; }
        if used == 0 { return Err(Why::TableEmpty); }
        if left != 0 { return Err(Why::TableShort); }
        let mut order = Vec::with_capacity(used as usize);
        for n in 1..=16u32 { for (s, &m) in lens.iter().enumerate() { if m == n { order.push(s as u16); } } }
        // 表引き: 次の root ビットで引くと (記号 << 5 | 符号の長さ)。0 は root より長い符号
        let longest = (1..=16).rev().find(|&n| count[n] != 0).unwrap_or(1) as u32;
        let root = longest.min(ROOT_BITS);
        let mut fast = vec![0u16; 1 << root];
        let (mut at, mut k) = (0usize, 0usize);
        for n in 1..=root {
            let step = 1usize << (root - n);
            for _ in 0..count[n as usize] { fast[at..at + step].fill(order[k] << 5 | n as u16); at += step; k += 1; }
        }
        Ok(Tree { count, order, single: None, fast, root })
    }
    fn single(v: u32, symbols: u32) -> R<Tree> {   // 記号が 1 つだけの表 (読まずに v を返す)。v が記号の数を超えたら壊れ
        if v >= symbols { return Err(Why::Symbol); }
        Ok(Tree { count: [0; 17], order: Vec::new(), single: Some(v), fast: Vec::new(), root: 0 })
    }
    #[inline]
    fn decode(&self, b: &mut Bits) -> R<u32> {   // 記号を 1 つ読む。短い符号は表引き、長い符号は長さの順に範囲を調べる
        if let Some(v) = self.single { return Ok(v); }
        let next = b.peek16();
        let e = self.fast[(next >> (16 - self.root)) as usize];
        let (sym, len) = if e != 0 { ((e >> 5) as u32, (e & 31) as u32) } else { self.long(next)? };
        if b.bit + len as usize > b.total { return Err(Why::Truncated); }
        b.bit += len as usize;
        Ok(sym)
    }
    fn long(&self, next: u32) -> R<(u32, u32)> {   // (記号, 符号の長さ)
        let (mut first, mut index) = (0i32, 0i32);
        for n in 1..=16u32 {
            let code = (next >> (16 - n)) as i32;
            let c = self.count[n as usize];
            if code - first < c { return Ok((self.order[(index + code - first) as usize] as u32, n)); }
            index += c; first = (first + c) << 1;
        }
        Err(Why::Code)
    }
}

fn pt_tree(b: &mut Bits, symbols: u32, nbits: u32, special: i64) -> R<Tree> {   // 符号の長さの表 (pt) と距離の表を読む。初めに数 n。0 なら次の値 1 つだけの表。 長さは 3 ビット (7 なら 1 が続く数だけ足す)。special 番目の後には 0 の続く数が 2 ビットで来る (pt だけ 3 番目。距離の表は -1 で無し)
    let n = b.read(nbits)?;
    if n == 0 { let v = b.read(nbits)?; return Tree::single(v, symbols); }
    if n > symbols { return Err(Why::PtCount); }
    let mut lens = vec![0u32; symbols as usize];
    let mut i = 0usize;
    while i < n as usize {
        let mut c = b.read(3)?;
        if c == 7 { while b.read(1)? != 0 { c += 1; if c > 16 { return Err(Why::CodeLen); } } }
        lens[i] = c; i += 1;
        if i as i64 == special { i += b.read(2)? as usize; if i > n as usize { return Err(Why::ZeroRun); } }
    }
    Tree::new(&lens)
}

fn c_tree(b: &mut Bits, pt: &Tree) -> R<Tree> {   // 文字・長さの表 (510 の記号) を読む。長さは pt で読み、0 = 長さ 0 を 1 つ、1 = 0 を 3〜18、2 = 0 を 20〜531、3 以上は長さ (値 - 2)
    let n = b.read(9)?;
    if n == 0 { let v = b.read(9)?; return Tree::single(v, 510); }
    if n > 510 { return Err(Why::CCount); }
    let mut lens = vec![0u32; 510];
    let mut i = 0usize;
    while i < n as usize {
        let c = pt.decode(b)?;
        if c <= 2 {
            i += if c == 0 { 1 } else if c == 1 { b.read(4)? as usize + 3 } else { b.read(9)? as usize + 20 };
            if i > n as usize { return Err(Why::ZeroRun); }
        } else { lens[i] = c - 2; i += 1; }
    }
    Tree::new(&lens)
}

fn lh5(data: &[u8], size: usize, np: u32, pbit: u32) -> R<Vec<u8>> {   // -lh5-・-lh6-・-lh7- の展開。区切り (16 ビットの記号の数) ごとに 3 つの表を読み直す。 記号 0〜255 は文字、256 以上は長さ (記号 - 253)。距離は p ビットの数 (p は表で読む) + 1
    let mut b = Bits { d: data, bit: 0, total: data.len() * 8 };
    let mut out = vec![0u8; size];
    let (mut pos, mut remaining) = (0usize, 0u32);
    let mut codes = Tree::single(0, 1)?;
    let mut dists = Tree::single(0, 1)?;
    while pos < size {
        if remaining == 0 {
            remaining = b.read(16)?;
            if remaining == 0 { return Err(Why::EmptyBlock); }
            let pt = pt_tree(&mut b, 19, 5, 3)?;
            codes = c_tree(&mut b, &pt)?;
            dists = pt_tree(&mut b, np, pbit, -1)?;
        }
        remaining -= 1;
        let c = codes.decode(&mut b)?;
        if c < 256 { out[pos] = c as u8; pos += 1; continue; }
        let len = (c - 253) as usize;
        let p = dists.decode(&mut b)?;
        let dist = (if p == 0 { 0 } else { (1usize << (p - 1)) + b.read(p - 1)? as usize }) + 1;
        if dist > pos { return Err(Why::TooFar); }
        if pos + len > size { return Err(Why::TooLong); }
        if dist >= len { out.copy_within(pos - dist..pos - dist + len, pos); pos += len; }
        else { for _ in 0..len { out[pos] = out[pos - dist]; pos += 1; } }
    }
    if remaining != 0 { return Err(Why::BlockLeft); }   // 終わりの確かめ: 区切りの記号を使い切り、残りのビットは 7 ビット以下で、すべて 0 (lh5.ts と同じ順に見る)
    let pad = b.total - b.bit;
    if pad > 7 { return Err(Why::Excess); }
    if pad != 0 && (data[data.len() - 1] & ((1u32 << pad) - 1) as u8) != 0 { return Err(Why::Pad); }
    Ok(out)
}

// ---- -lh1- (適応型のハフマン符号。lh5.ts の lh1Decode と同じ) ----
const CODES: usize = 314;   // 記号の数 (文字 256 + 長さ 58)、木の節の数、根の位置、頻度の上限 (これに達したら頻度を半分にして作り直す)、窓の大きさ
const T: usize = CODES * 2 - 1;
const ROOT: usize = T - 1;
const MAX_FREQ: u32 = 0x8000;
const RING: usize = 4096;

fn offset_table() -> ([u8; 256], [u8; 256]) {   // 距離の上位 6 ビットの符号の表 (LHarc の d_code・d_len と同じ)。先頭 8 ビットで引き、値と符号の長さを返す
    let (mut value, mut len) = ([0u8; 256], [0u8; 256]);
    let (mut code, mut off) = (0usize, 0u8);
    for (i, &n) in [1usize, 3, 8, 12, 24, 16].iter().enumerate() {
        let bits = i + 3; let step = 1usize << (8 - bits);
        for _ in 0..n { for k in 0..step { value[code + k] = off; len[code + k] = bits as u8; } off += 1; code += step; }
    }
    (value, len)
}

fn lh1(data: &[u8], size: usize) -> R<Vec<u8>> {   // -lh1- の展開 (LHarc の適応型ハフマン、LZHUF と同じ)。freq = 節の頻度、son = 子 (T 以上は葉で記号 + T)、prnt = 親
    let mut b = Bits { d: data, bit: 0, total: data.len() * 8 };
    let (ov, ol) = offset_table();
    let mut freq = vec![0u32; T + 1];
    let mut son = vec![0usize; T];
    let mut prnt = vec![0usize; T + CODES];
    for i in 0..CODES { freq[i] = 1; son[i] = i + T; prnt[i + T] = i; }
    let (mut i, mut j) = (0usize, CODES);
    while j <= ROOT { freq[j] = freq[i] + freq[i + 1]; son[j] = i; prnt[i] = j; prnt[i + 1] = j; i += 2; j += 1; }
    freq[T] = 0xffff_ffff; prnt[ROOT] = 0;

    let reconst = |freq: &mut Vec<u32>, son: &mut Vec<usize>, prnt: &mut Vec<usize>| {   // 頻度が上限に達したとき: 葉の頻度を半分にして並べ直し、木を作り直す
        let mut j = 0usize;
        for i in 0..T { if son[i] >= T { freq[j] = (freq[i] + 1) >> 1; son[j] = son[i]; j += 1; } }
        let (mut i, mut k) = (0usize, CODES);
        while k < T {
            let f = freq[i] + freq[i + 1];
            let mut at = k as isize - 1;
            while at >= 0 && f < freq[at as usize] { at -= 1; }
            let at = (at + 1) as usize;
            freq.copy_within(at..k, at + 1); freq[at] = f;
            son.copy_within(at..k, at + 1); son[at] = i;
            i += 2; k += 1;
        }
        for i in 0..T { let s = son[i]; if s >= T { prnt[s] = i; } else { prnt[s] = i; prnt[s + 1] = i; } }
    };

    let mut ring = [0x20u8; RING];   // 窓は空白で埋めて始める (LHarc と同じ)
    let (mut r, mut pos) = (0usize, 0usize);
    let mut out = vec![0u8; size];
    while pos < size {
        let mut c = son[ROOT];   // 根から 1 ビットずつたどって葉 (記号) を得る
        while c < T { c = son[c + b.read(1)? as usize]; }
        c -= T;
        // 読んだ記号の頻度を 1 足し、頻度の順が崩れたら同じ頻度の最後の節と入れ替える (木の形を頻度に合わせ続ける)
        if freq[ROOT] == MAX_FREQ { reconst(&mut freq, &mut son, &mut prnt); }
        let mut n = prnt[c + T];
        loop {
            freq[n] += 1;
            let k = freq[n];
            let mut l = n + 1;
            if k > freq[l] {
                l += 1;
                while k > freq[l] { l += 1; }
                l -= 1;
                freq[n] = freq[l]; freq[l] = k;
                let i = son[n]; prnt[i] = l; if i < T { prnt[i + 1] = l; }
                let j = son[l]; son[l] = i; prnt[j] = n; if j < T { prnt[j + 1] = n; }
                son[n] = j;
                n = l;
            }
            n = prnt[n];
            if n == 0 { break; }
        }
        if c < 256 { out[pos] = c as u8; pos += 1; ring[r] = c as u8; r = (r + 1) & (RING - 1); continue; }
        let mut peek = 0usize;   // 長さ (記号 256〜313 → 3〜60) の後の距離: 上位 6 ビットは先頭 8 ビットで表を引き、下位 6 ビットはそのまま
        for k in 0..8 { peek = (peek << 1) | b.at(b.bit + k) as usize; }
        let hi = ov[peek] as usize;
        b.read(ol[peek] as u32)?;
        let offset = (hi << 6) | b.read(6)? as usize;
        let len = c - 256 + 3;
        if pos + len > size { return Err(Why::TooLong); }
        let mut from = (r + RING * 2 - offset - 1) & (RING - 1);   // 窓の中の位置 (今の位置から offset + 1 戻る) から写す
        for _ in 0..len {
            let v = ring[from]; from = (from + 1) & (RING - 1);
            out[pos] = v; pos += 1; ring[r] = v; r = (r + 1) & (RING - 1);
        }
    }
    Ok(out)
}

/// 0 = できた (result に size バイト)、ほかは失敗の理由 (Why)。np・pbit: lh5 = 14・4、lh6 = 16・5、lh7 = 17・5
#[unsafe(no_mangle)]
pub unsafe extern "C" fn lh5_decode(data: *const u8, len: usize, size: usize, np: u32, pbit: u32) -> i32 { unsafe {
    match lh5(bytes(data, len), size, np, pbit) { Ok(v) => { set_result(v); 0 } Err(w) => w as i32 }
}}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn lh1_decode(data: *const u8, len: usize, size: usize) -> i32 { unsafe {   // -lh1- の展開 (戻り値は lh5_decode と同じ)
    match lh1(bytes(data, len), size) { Ok(v) => { set_result(v); 0 } Err(w) => w as i32 }
}}
// CRC-16 (多項式 0xA001) の 1 バイトぶんの表。1 ビットずつ回すより速い (0.14101)
const CRC16: [u16; 256] = {
    let mut t = [0u16; 256];
    let mut i = 0;
    while i < 256 {
        let mut c = i as u16;
        let mut k = 0;
        while k < 8 { c = (c >> 1) ^ (if c & 1 != 0 { 0xA001 } else { 0 }); k += 1; }
        t[i] = c;
        i += 1;
    }
    t
};
/// LHA の CRC-16 (多項式 0xA001)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn crc16(data: *const u8, len: usize) -> u32 { unsafe {
    let mut c = 0u32;
    for &x in bytes(data, len) { c = (c >> 8) ^ CRC16[((c ^ x as u32) & 0xFF) as usize] as u32; }
    c
}}
