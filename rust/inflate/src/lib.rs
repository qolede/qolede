// 【追加 0.594】DEFLATE の展開 (src/cad-engine/11-dwf-inflate.ts の inflateRaw を移したもの)。W2D と DGN V8 が使う。
// 辞書 (距離の参照先) を渡せるのが要点で、ブラウザーの DecompressionStream では代わりにならない。
// crate も標準ライブラリも使わない。割り当ても持たない: JS が place() で入力と辞書の置き場を取り、出力はそのうしろに伸ばす。
// 出力が線形メモリの最後にあるので、足りなければ memory.grow だけで済み、写し直しが要らない。
#![no_std]

use core::arch::wasm32::{memory_grow, memory_size};

#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    core::arch::wasm32::unreachable()
}

extern "C" {
    static __heap_base: u8;
}

const PAGE: usize = 65536;
const OK: i32 = 0;
const BROKEN: i32 = 1; // 圧縮データが壊れている (TS の FormatError)
const TOO_BIG: i32 = 2; // 展開後の大きさが上限を超えた (TS の UserError)
const NO_MEMORY: i32 = 3; // 線形メモリを伸ばせなかった (TS 版に任せる)

static mut TOP: usize = 0; // place() が次に渡す位置
static mut OUT: usize = 0; // 出力の先頭 (辞書を含む)
static mut OUT_LEN: usize = 0; // 辞書を除いた出力の長さ
static mut PREFIX_LEN: usize = 0;
static mut CONSUMED: usize = 0;

/// 置き場をはじめから使い直す
#[no_mangle]
pub extern "C" fn reset() {
    unsafe { TOP = core::ptr::addr_of!(__heap_base) as usize }
}

fn ensure(end: usize) -> bool {
    let have = memory_size(0) * PAGE;
    if end <= have {
        return true;
    }
    memory_grow(0, (end - have).div_ceil(PAGE)) != usize::MAX
}

/// n バイトの置き場を返す。0 は取れなかったとき
#[no_mangle]
pub extern "C" fn place(n: usize) -> usize {
    unsafe {
        if TOP == 0 {
            reset();
        }
        let at = TOP;
        let Some(end) = at.checked_add(n) else { return 0 };
        if !ensure(end) {
            return 0;
        }
        TOP = end;
        at
    }
}

#[no_mangle]
pub extern "C" fn out_ptr() -> usize {
    unsafe { OUT + PREFIX_LEN }
}
#[no_mangle]
pub extern "C" fn out_len() -> usize {
    unsafe { OUT_LEN }
}
#[no_mangle]
pub extern "C" fn consumed() -> usize {
    unsafe { CONSUMED }
}

const LEN_BASE: [u16; 29] = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LEN_EXTRA: [u8; 29] = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE: [u16; 30] = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DIST_EXTRA: [u8; 30] = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const ORDER: [u8; 19] = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

struct Huff {
    count: [i32; 16],
    symbol: [u16; 288],
}

fn huff(lengths: &[u8]) -> Huff {
    let mut h = Huff { count: [0; 16], symbol: [0; 288] };
    let mut offs = [0usize; 16];
    for &l in lengths {
        h.count[l as usize & 15] += 1;
    }
    h.count[0] = 0;
    for i in 1..15 {
        offs[i + 1] = offs[i] + h.count[i] as usize;
    }
    for (i, &l) in lengths.iter().enumerate() {
        if l != 0 {
            let o = &mut offs[l as usize & 15];
            h.symbol[*o] = i as u16;
            *o += 1;
        }
    }
    h
}

struct Bits<'a> {
    input: &'a [u8],
    p: usize,
    bits: u32,
    nb: u32,
}

impl Bits<'_> {
    #[inline(always)]
    fn need(&mut self, k: u32) -> Result<u32, i32> {
        while self.nb < k {
            let Some(&b) = self.input.get(self.p) else { return Err(BROKEN) };
            self.p += 1;
            self.bits |= (b as u32) << self.nb;
            self.nb += 8;
        }
        let v = self.bits & ((1u32 << k) - 1);
        self.bits >>= k;
        self.nb -= k;
        Ok(v)
    }
    #[inline(always)]
    fn decode(&mut self, h: &Huff) -> Result<usize, i32> {
        let (mut code, mut first, mut index) = (0i32, 0i32, 0i32);
        for len in 1..=15 {
            code |= self.need(1)? as i32;
            let c = h.count[len];
            if code - c < first {
                return Ok(h.symbol[(index + (code - first)) as usize] as usize);
            }
            index += c;
            first += c;
            first <<= 1;
            code <<= 1;
        }
        Err(BROKEN)
    }
}

struct Out {
    base: *mut u8,
    n: usize,
    cap: usize,
    limit: usize,
}

impl Out {
    #[inline(always)]
    fn need(&mut self, k: usize) -> Result<(), i32> {
        if self.n + k > self.limit {
            return Err(TOO_BIG);
        }
        if self.n + k > self.cap {
            return self.grow(k);
        }
        Ok(())
    }
    #[inline(never)]
    fn grow(&mut self, k: usize) -> Result<(), i32> {
        let want = (self.cap * 2).max(self.n + k).min(self.limit);
        if !ensure(self.base as usize + want) {
            return Err(NO_MEMORY);
        }
        self.cap = want;
        Ok(())
    }
}

fn run(b: &mut Bits, out: &mut Out) -> Result<(), i32> {
    loop {
        let last = b.need(1)?;
        let kind = b.need(2)?;
        if kind == 0 {
            b.bits = 0;
            b.nb = 0;
            if b.p + 4 > b.input.len() {
                return Err(BROKEN);
            }
            let len = b.input[b.p] as usize | (b.input[b.p + 1] as usize) << 8;
            b.p += 4;
            if b.p + len > b.input.len() {
                return Err(BROKEN);
            }
            out.need(len)?;
            unsafe { core::ptr::copy_nonoverlapping(b.input.as_ptr().add(b.p), out.base.add(out.n), len) };
            out.n += len;
            b.p += len;
        } else if kind == 3 {
            return Err(BROKEN);
        } else {
            let (lit, dist);
            if kind == 1 {
                let mut l = [8u8; 288];
                l[144..256].fill(9);
                l[256..280].fill(7);
                lit = huff(&l);
                dist = huff(&[5u8; 30]);
            } else {
                let nlen = b.need(5)? as usize + 257;
                let ndist = b.need(5)? as usize + 1;
                let ncode = b.need(4)? as usize + 4;
                let mut cl = [0u8; 19];
                for &o in &ORDER[..ncode] {
                    cl[o as usize] = b.need(3)? as u8;
                }
                let ch = huff(&cl);
                let mut ls = [0u8; 320];
                let total = nlen + ndist;
                let mut i = 0;
                while i < total {
                    let sym = b.decode(&ch)?;
                    if sym < 16 {
                        ls[i] = sym as u8;
                        i += 1;
                    } else {
                        if sym == 16 && i == 0 {
                            return Err(BROKEN);
                        }
                        let prev = if sym == 16 { ls[i - 1] } else { 0 };
                        let rep = match sym {
                            16 => 3 + b.need(2)?,
                            17 => 3 + b.need(3)?,
                            _ => 11 + b.need(7)?,
                        } as usize;
                        if i + rep > total {
                            return Err(BROKEN);
                        }
                        ls[i..i + rep].fill(prev);
                        i += rep;
                    }
                }
                lit = huff(&ls[..nlen]);
                dist = huff(&ls[nlen..total]);
            }
            loop {
                let sym = b.decode(&lit)?;
                if sym < 256 {
                    out.need(1)?;
                    unsafe { *out.base.add(out.n) = sym as u8 };
                    out.n += 1;
                    continue;
                }
                if sym == 256 {
                    break;
                }
                if sym > 285 {
                    return Err(BROKEN);
                }
                let len = LEN_BASE[sym - 257] as usize + b.need(LEN_EXTRA[sym - 257] as u32)? as usize;
                let ds = b.decode(&dist)?;
                if ds > 29 {
                    return Err(BROKEN);
                }
                let d = DIST_BASE[ds] as usize + b.need(DIST_EXTRA[ds] as u32)? as usize;
                if d > out.n {
                    return Err(BROKEN);
                }
                out.need(len)?;
                // 重なることがあるので 1 バイトずつ写す
                unsafe {
                    let (mut t, mut f) = (out.base.add(out.n), out.base.add(out.n - d));
                    for _ in 0..len {
                        *t = *f;
                        t = t.add(1);
                        f = f.add(1);
                    }
                }
                out.n += len;
            }
        }
        if last != 0 {
            return Ok(());
        }
    }
}

/// input の start から展開する。prefix は辞書。limit は辞書を含めた出力の上限。
/// 入力と辞書は place() で取った所に置いておく。出力はそのうしろに伸びる
#[no_mangle]
pub unsafe extern "C" fn inflate_raw(input: *const u8, input_len: usize, start: usize, prefix: *const u8, prefix_len: usize, limit: usize) -> i32 {
    OUT = TOP;
    PREFIX_LEN = prefix_len;
    OUT_LEN = 0;
    CONSUMED = 0;
    let first = 65536usize.max(prefix_len * 2).min(limit.max(prefix_len));
    if !ensure(OUT + first) {
        return NO_MEMORY;
    }
    let base = OUT as *mut u8;
    core::ptr::copy_nonoverlapping(prefix, base, prefix_len);
    let mut out = Out { base, n: prefix_len, cap: first, limit };
    let mut b = Bits { input: core::slice::from_raw_parts(input, input_len), p: start, bits: 0, nb: 0 };
    match run(&mut b, &mut out) {
        Ok(()) => {
            OUT_LEN = out.n - prefix_len;
            CONSUMED = b.p - start;
            OK
        }
        Err(e) => e,
    }
}
