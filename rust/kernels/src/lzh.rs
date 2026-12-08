// 【追加 0.1592】LHA の -lh5-・-lh6-・-lh7- と -lh1- の展開、CRC-16。src/common/lh5.ts (0.959〜0.1591) をそのまま写した。
// 失敗の理由は番号で返し、JS の側で 0.1591 までと同じ文 (「途中で終わっている」など) にする。調べる順も同じ。
use crate::{bytes, set_result};

/// 失敗の理由 (lh5.ts の fail に渡していた文の番号。src/common/lh5.ts の REASONS と同じ並び)
#[derive(Clone, Copy)]
#[repr(i32)]
pub enum Why {
    Truncated = 1, CodeLen = 2, TableOver = 3, TableEmpty = 4, TableShort = 5, Code = 6, Symbol = 7,
    PtCount = 8, ZeroRun = 9, CCount = 10, EmptyBlock = 11, TooFar = 12, TooLong = 13, BlockLeft = 14, Excess = 15, Pad = 16,
}
type R<T> = Result<T, Why>;

struct Bits<'a> { d: &'a [u8], bit: usize, total: usize }
impl<'a> Bits<'a> {
    #[inline]
    fn at(&self, b: usize) -> u32 { if b < self.total { ((self.d[b >> 3] >> (7 - (b & 7))) & 1) as u32 } else { 0 } }
    #[inline]
    fn read(&mut self, n: u32) -> R<u32> {
        if self.bit + n as usize > self.total { return Err(Why::Truncated); }
        let mut v = 0u32;
        for _ in 0..n { v = (v << 1) | self.at(self.bit); self.bit += 1; }
        Ok(v)
    }
}

/// ハフマン符号の読み手 (single は表が 1 つの記号だけのとき)
struct Tree { count: [i32; 17], order: Vec<u16>, single: Option<u32> }
impl Tree {
    fn new(lens: &[u32]) -> R<Tree> {
        let mut count = [0i32; 17];
        for &n in lens { if n > 16 { return Err(Why::CodeLen); } if n != 0 { count[n as usize] += 1; } }
        let (mut left, mut used) = (1i32, 0i32);
        for n in 1..=16 { left = left * 2 - count[n]; if left < 0 { return Err(Why::TableOver); } used += count[n]; }
        if used == 0 { return Err(Why::TableEmpty); }
        if left != 0 { return Err(Why::TableShort); }
        let mut order = Vec::with_capacity(used as usize);
        for n in 1..=16u32 { for (s, &m) in lens.iter().enumerate() { if m == n { order.push(s as u16); } } }
        Ok(Tree { count, order, single: None })
    }
    fn single(v: u32, symbols: u32) -> R<Tree> {
        if v >= symbols { return Err(Why::Symbol); }
        Ok(Tree { count: [0; 17], order: Vec::new(), single: Some(v) })
    }
    #[inline]
    fn decode(&self, b: &mut Bits) -> R<u32> {
        if let Some(v) = self.single { return Ok(v); }
        let (mut code, mut first, mut index) = (0i32, 0i32, 0i32);
        for n in 1..=16 {
            code |= b.read(1)? as i32;
            let c = self.count[n];
            if code - first < c { return Ok(self.order[(index + code - first) as usize] as u32); }
            index += c; first = (first + c) << 1; code <<= 1;
        }
        Err(Why::Code)
    }
}

fn pt_tree(b: &mut Bits, symbols: u32, nbits: u32, special: i64) -> R<Tree> {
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

fn c_tree(b: &mut Bits, pt: &Tree) -> R<Tree> {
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

fn lh5(data: &[u8], size: usize, np: u32, pbit: u32) -> R<Vec<u8>> {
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
        for _ in 0..len { out[pos] = out[pos - dist]; pos += 1; }
    }
    if remaining != 0 { return Err(Why::BlockLeft); }
    let pad = b.total - b.bit;
    if pad > 7 { return Err(Why::Excess); }
    if pad != 0 && (data[data.len() - 1] & ((1u32 << pad) - 1) as u8) != 0 { return Err(Why::Pad); }
    Ok(out)
}

// ---- -lh1- (適応型のハフマン符号。lh5.ts の lh1Decode と同じ) ----
const CODES: usize = 314;
const T: usize = CODES * 2 - 1;
const ROOT: usize = T - 1;
const MAX_FREQ: u32 = 0x8000;
const RING: usize = 4096;

fn offset_table() -> ([u8; 256], [u8; 256]) {
    let (mut value, mut len) = ([0u8; 256], [0u8; 256]);
    let (mut code, mut off) = (0usize, 0u8);
    for (i, &n) in [1usize, 3, 8, 12, 24, 16].iter().enumerate() {
        let bits = i + 3; let step = 1usize << (8 - bits);
        for _ in 0..n { for k in 0..step { value[code + k] = off; len[code + k] = bits as u8; } off += 1; code += step; }
    }
    (value, len)
}

fn lh1(data: &[u8], size: usize) -> R<Vec<u8>> {
    let mut b = Bits { d: data, bit: 0, total: data.len() * 8 };
    let (ov, ol) = offset_table();
    let mut freq = vec![0u32; T + 1];
    let mut son = vec![0usize; T];
    let mut prnt = vec![0usize; T + CODES];
    for i in 0..CODES { freq[i] = 1; son[i] = i + T; prnt[i + T] = i; }
    let (mut i, mut j) = (0usize, CODES);
    while j <= ROOT { freq[j] = freq[i] + freq[i + 1]; son[j] = i; prnt[i] = j; prnt[i + 1] = j; i += 2; j += 1; }
    freq[T] = 0xffff_ffff; prnt[ROOT] = 0;

    let reconst = |freq: &mut Vec<u32>, son: &mut Vec<usize>, prnt: &mut Vec<usize>| {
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

    let mut ring = [0x20u8; RING];
    let (mut r, mut pos) = (0usize, 0usize);
    let mut out = vec![0u8; size];
    while pos < size {
        let mut c = son[ROOT];
        while c < T { c = son[c + b.read(1)? as usize]; }
        c -= T;
        // update(c)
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
        let mut peek = 0usize;
        for k in 0..8 { peek = (peek << 1) | b.at(b.bit + k) as usize; }
        let hi = ov[peek] as usize;
        b.read(ol[peek] as u32)?;
        let offset = (hi << 6) | b.read(6)? as usize;
        let len = c - 256 + 3;
        if pos + len > size { return Err(Why::TooLong); }
        let mut from = (r + RING * 2 - offset - 1) & (RING - 1);
        for _ in 0..len {
            let v = ring[from]; from = (from + 1) & (RING - 1);
            out[pos] = v; pos += 1; ring[r] = v; r = (r + 1) & (RING - 1);
        }
    }
    Ok(out)
}

/// 0 = できた (result に size バイト)、ほかは失敗の理由 (Why)。np・pbit: lh5 = 14・4、lh6 = 16・5、lh7 = 17・5
#[no_mangle]
pub unsafe extern "C" fn lh5_decode(data: *const u8, len: usize, size: usize, np: u32, pbit: u32) -> i32 {
    match lh5(bytes(data, len), size, np, pbit) { Ok(v) => { set_result(v); 0 } Err(w) => w as i32 }
}
#[no_mangle]
pub unsafe extern "C" fn lh1_decode(data: *const u8, len: usize, size: usize) -> i32 {
    match lh1(bytes(data, len), size) { Ok(v) => { set_result(v); 0 } Err(w) => w as i32 }
}
/// LHA の CRC-16 (多項式 0xA001)
#[no_mangle]
pub unsafe extern "C" fn crc16(data: *const u8, len: usize) -> u32 {
    let mut c = 0u32;
    for &x in bytes(data, len) { c ^= x as u32; for _ in 0..8 { c = (c >> 1) ^ (if c & 1 != 0 { 0xa001 } else { 0 }); } }
    c
}
