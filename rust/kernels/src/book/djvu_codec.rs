/*! DjVu の復号は公開の仕様書「DjVu3 Specification」(LizardTech) に沿って書いた。仕様書に書かれていない細かな振る舞い (端の画素・丸め・逆ウェーブレットの端)
 *  と ZP 符号の確率の表は DjVuLibre 3.5.28 (GPL-2.0-or-later、Copyright (c) 2002 Leon Bottou and Yann Le Cun, (c) 2001 AT&T) の実装に合わせた。 */
// 【追加 0.12341】DjVu の 4 つの符号: ZP (算術符号)、BZZ (文字と目次の圧縮)、JB2 (白黒の文字の形)、IW44 (写真のウェーブレット)。
// 器 (IFF) の読み・ページの重ね合わせ・JS との口は djvu.rs。
// 絵の行は下から上に並ぶ (DjVu の座標のまま)。上から下にするのは djvu.rs が出力を作るときだけ。
use std::rc::Rc;

pub(crate) type R<T> = Result<T, String>;
pub(crate) fn bad<T>(why: &str) -> R<T> { Err(why.to_string()) }   // 誤りの結果を返す

// ── ZP 符号 ──────────────────────────────────────────────────────────
// 状態ごとの (p, m, 確からしい側を当てたときの次の状態, 外したときの次の状態)。仕様書の付録の表と同じ
static ZP_TABLE: [(u16, u16, u8, u8); 251] = [
    (0x8000, 0x0000, 84, 145), (0x8000, 0x0000, 3, 4), (0x8000, 0x0000, 4, 3), (0x6bbd, 0x10a5, 5, 1), (0x6bbd, 0x10a5, 6, 2), (0x5d45, 0x1f28, 7, 3), (0x5d45, 0x1f28, 8, 4), (0x51b9, 0x2bd3, 9, 5),
    (0x51b9, 0x2bd3, 10, 6), (0x4813, 0x36e3, 11, 7), (0x4813, 0x36e3, 12, 8), (0x3fd5, 0x408c, 13, 9), (0x3fd5, 0x408c, 14, 10), (0x38b1, 0x48fd, 15, 11), (0x38b1, 0x48fd, 16, 12), (0x3275, 0x505d, 17, 13),
    (0x3275, 0x505d, 18, 14), (0x2cfd, 0x56d0, 19, 15), (0x2cfd, 0x56d0, 20, 16), (0x2825, 0x5c71, 21, 17), (0x2825, 0x5c71, 22, 18), (0x23ab, 0x615b, 23, 19), (0x23ab, 0x615b, 24, 20), (0x1f87, 0x65a5, 25, 21),
    (0x1f87, 0x65a5, 26, 22), (0x1bbb, 0x6962, 27, 23), (0x1bbb, 0x6962, 28, 24), (0x1845, 0x6ca2, 29, 25), (0x1845, 0x6ca2, 30, 26), (0x1523, 0x6f74, 31, 27), (0x1523, 0x6f74, 32, 28), (0x1253, 0x71e6, 33, 29),
    (0x1253, 0x71e6, 34, 30), (0x0fcf, 0x7404, 35, 31), (0x0fcf, 0x7404, 36, 32), (0x0d95, 0x75d6, 37, 33), (0x0d95, 0x75d6, 38, 34), (0x0b9d, 0x7768, 39, 35), (0x0b9d, 0x7768, 40, 36), (0x09e3, 0x78c2, 41, 37),
    (0x09e3, 0x78c2, 42, 38), (0x0861, 0x79ea, 43, 39), (0x0861, 0x79ea, 44, 40), (0x0711, 0x7ae7, 45, 41), (0x0711, 0x7ae7, 46, 42), (0x05f1, 0x7bbe, 47, 43), (0x05f1, 0x7bbe, 48, 44), (0x04f9, 0x7c75, 49, 45),
    (0x04f9, 0x7c75, 50, 46), (0x0425, 0x7d0f, 51, 47), (0x0425, 0x7d0f, 52, 48), (0x0371, 0x7d91, 53, 49), (0x0371, 0x7d91, 54, 50), (0x02d9, 0x7dfe, 55, 51), (0x02d9, 0x7dfe, 56, 52), (0x0259, 0x7e5a, 57, 53),
    (0x0259, 0x7e5a, 58, 54), (0x01ed, 0x7ea6, 59, 55), (0x01ed, 0x7ea6, 60, 56), (0x0193, 0x7ee6, 61, 57), (0x0193, 0x7ee6, 62, 58), (0x0149, 0x7f1a, 63, 59), (0x0149, 0x7f1a, 64, 60), (0x010b, 0x7f45, 65, 61),
    (0x010b, 0x7f45, 66, 62), (0x00d5, 0x7f6b, 67, 63), (0x00d5, 0x7f6b, 68, 64), (0x00a5, 0x7f8d, 69, 65), (0x00a5, 0x7f8d, 70, 66), (0x007b, 0x7faa, 71, 67), (0x007b, 0x7faa, 72, 68), (0x0057, 0x7fc3, 73, 69),
    (0x0057, 0x7fc3, 74, 70), (0x003b, 0x7fd7, 75, 71), (0x003b, 0x7fd7, 76, 72), (0x0023, 0x7fe7, 77, 73), (0x0023, 0x7fe7, 78, 74), (0x0013, 0x7ff2, 79, 75), (0x0013, 0x7ff2, 80, 76), (0x0007, 0x7ffa, 81, 77),
    (0x0007, 0x7ffa, 82, 78), (0x0001, 0x7fff, 81, 79), (0x0001, 0x7fff, 82, 80), (0x5695, 0x0000, 9, 85), (0x24ee, 0x0000, 86, 226), (0x8000, 0x0000, 5, 6), (0x0d30, 0x0000, 88, 176), (0x481a, 0x0000, 89, 143),
    (0x0481, 0x0000, 90, 138), (0x3579, 0x0000, 91, 141), (0x017a, 0x0000, 92, 112), (0x24ef, 0x0000, 93, 135), (0x007b, 0x0000, 94, 104), (0x1978, 0x0000, 95, 133), (0x0028, 0x0000, 96, 100), (0x10ca, 0x0000, 97, 129),
    (0x000d, 0x0000, 82, 98), (0x0b5d, 0x0000, 99, 127), (0x0034, 0x0000, 76, 72), (0x078a, 0x0000, 101, 125), (0x00a0, 0x0000, 70, 102), (0x050f, 0x0000, 103, 123), (0x0117, 0x0000, 66, 60), (0x0358, 0x0000, 105, 121),
    (0x01ea, 0x0000, 106, 110), (0x0234, 0x0000, 107, 119), (0x0144, 0x0000, 66, 108), (0x0173, 0x0000, 109, 117), (0x0234, 0x0000, 60, 54), (0x00f5, 0x0000, 111, 115), (0x0353, 0x0000, 56, 48), (0x00a1, 0x0000, 69, 113),
    (0x05c5, 0x0000, 114, 134), (0x011a, 0x0000, 65, 59), (0x03cf, 0x0000, 116, 132), (0x01aa, 0x0000, 61, 55), (0x0285, 0x0000, 118, 130), (0x0286, 0x0000, 57, 51), (0x01ab, 0x0000, 120, 128), (0x03d3, 0x0000, 53, 47),
    (0x011a, 0x0000, 122, 126), (0x05c5, 0x0000, 49, 41), (0x00ba, 0x0000, 124, 62), (0x08ad, 0x0000, 43, 37), (0x007a, 0x0000, 72, 66), (0x0ccc, 0x0000, 39, 31), (0x01eb, 0x0000, 60, 54), (0x1302, 0x0000, 33, 25),
    (0x02e6, 0x0000, 56, 50), (0x1b81, 0x0000, 29, 131), (0x045e, 0x0000, 52, 46), (0x24ef, 0x0000, 23, 17), (0x0690, 0x0000, 48, 40), (0x2865, 0x0000, 23, 15), (0x09de, 0x0000, 42, 136), (0x3987, 0x0000, 137, 7),
    (0x0dc8, 0x0000, 38, 32), (0x2c99, 0x0000, 21, 139), (0x10ca, 0x0000, 140, 172), (0x3b5f, 0x0000, 15, 9), (0x0b5d, 0x0000, 142, 170), (0x5695, 0x0000, 9, 85), (0x078a, 0x0000, 144, 168), (0x8000, 0x0000, 141, 248),
    (0x050f, 0x0000, 146, 166), (0x24ee, 0x0000, 147, 247), (0x0358, 0x0000, 148, 164), (0x0d30, 0x0000, 149, 197), (0x0234, 0x0000, 150, 162), (0x0481, 0x0000, 151, 95), (0x0173, 0x0000, 152, 160), (0x017a, 0x0000, 153, 173),
    (0x00f5, 0x0000, 154, 158), (0x007b, 0x0000, 155, 165), (0x00a1, 0x0000, 70, 156), (0x0028, 0x0000, 157, 161), (0x011a, 0x0000, 66, 60), (0x000d, 0x0000, 81, 159), (0x01aa, 0x0000, 62, 56), (0x0034, 0x0000, 75, 71),
    (0x0286, 0x0000, 58, 52), (0x00a0, 0x0000, 69, 163), (0x03d3, 0x0000, 54, 48), (0x0117, 0x0000, 65, 59), (0x05c5, 0x0000, 50, 42), (0x01ea, 0x0000, 167, 171), (0x08ad, 0x0000, 44, 38), (0x0144, 0x0000, 65, 169),
    (0x0ccc, 0x0000, 40, 32), (0x0234, 0x0000, 59, 53), (0x1302, 0x0000, 34, 26), (0x0353, 0x0000, 55, 47), (0x1b81, 0x0000, 30, 174), (0x05c5, 0x0000, 175, 193), (0x24ef, 0x0000, 24, 18), (0x03cf, 0x0000, 177, 191),
    (0x2b74, 0x0000, 178, 222), (0x0285, 0x0000, 179, 189), (0x201d, 0x0000, 180, 218), (0x01ab, 0x0000, 181, 187), (0x1715, 0x0000, 182, 216), (0x011a, 0x0000, 183, 185), (0x0fb7, 0x0000, 184, 214), (0x00ba, 0x0000, 69, 61),
    (0x0a67, 0x0000, 186, 212), (0x01eb, 0x0000, 59, 53), (0x06e7, 0x0000, 188, 210), (0x02e6, 0x0000, 55, 49), (0x0496, 0x0000, 190, 208), (0x045e, 0x0000, 51, 45), (0x030d, 0x0000, 192, 206), (0x0690, 0x0000, 47, 39),
    (0x0206, 0x0000, 194, 204), (0x09de, 0x0000, 41, 195), (0x0155, 0x0000, 196, 202), (0x0dc8, 0x0000, 37, 31), (0x00e1, 0x0000, 198, 200), (0x2b74, 0x0000, 199, 243), (0x0094, 0x0000, 72, 64), (0x201d, 0x0000, 201, 239),
    (0x0188, 0x0000, 62, 56), (0x1715, 0x0000, 203, 237), (0x0252, 0x0000, 58, 52), (0x0fb7, 0x0000, 205, 235), (0x0383, 0x0000, 54, 48), (0x0a67, 0x0000, 207, 233), (0x0547, 0x0000, 50, 44), (0x06e7, 0x0000, 209, 231),
    (0x07e2, 0x0000, 46, 38), (0x0496, 0x0000, 211, 229), (0x0bc0, 0x0000, 40, 34), (0x030d, 0x0000, 213, 227), (0x1178, 0x0000, 36, 28), (0x0206, 0x0000, 215, 225), (0x19da, 0x0000, 30, 22), (0x0155, 0x0000, 217, 223),
    (0x24ef, 0x0000, 26, 16), (0x00e1, 0x0000, 219, 221), (0x320e, 0x0000, 20, 220), (0x0094, 0x0000, 71, 63), (0x432a, 0x0000, 14, 8), (0x0188, 0x0000, 61, 55), (0x447d, 0x0000, 14, 224), (0x0252, 0x0000, 57, 51),
    (0x5ece, 0x0000, 8, 2), (0x0383, 0x0000, 53, 47), (0x8000, 0x0000, 228, 87), (0x0547, 0x0000, 49, 43), (0x481a, 0x0000, 230, 246), (0x07e2, 0x0000, 45, 37), (0x3579, 0x0000, 232, 244), (0x0bc0, 0x0000, 39, 33),
    (0x24ef, 0x0000, 234, 238), (0x1178, 0x0000, 35, 27), (0x1978, 0x0000, 138, 236), (0x19da, 0x0000, 29, 21), (0x2865, 0x0000, 24, 16), (0x24ef, 0x0000, 25, 15), (0x3987, 0x0000, 240, 8), (0x320e, 0x0000, 19, 241),
    (0x2c99, 0x0000, 22, 242), (0x432a, 0x0000, 13, 7), (0x3b5f, 0x0000, 16, 10), (0x447d, 0x0000, 13, 245), (0x5695, 0x0000, 10, 2), (0x5ece, 0x0000, 7, 1), (0x8000, 0x0000, 244, 83), (0x8000, 0x0000, 249, 250),
    (0x5695, 0x0000, 10, 2), (0x481a, 0x0000, 89, 143), (0x481a, 0x0000, 230, 246),
];

/// ZP 符号の読み手。文脈 (u8) は状態の番号で、一番下のビットが「確からしい側の値」
pub(crate) struct Zp<'a> { d: &'a [u8], pos: usize, a: u32, code: u32, fence: u32, buffer: u32, scount: i32, past: u32 }
impl<'a> Zp<'a> {
    pub(crate) fn new(d: &'a [u8]) -> Self {   // 初めの 16 ビットを読んで用意する
        let mut z = Zp { d, pos: 0, a: 0, code: 0, fence: 0, buffer: 0, scount: 0, past: 0 };
        z.code = (z.byte() << 8) | z.byte();
        z.preload();
        z.set_fence();
        z
    }
    fn byte(&mut self) -> u32 {   // 1 バイト読む。データが尽きたら 0xFF を返し続け、越えた数を past に数える
        if let Some(&b) = self.d.get(self.pos) { self.pos += 1; b as u32 } else { self.past += 1; 0xff }
    }
    fn preload(&mut self) { while self.scount <= 24 { self.buffer = (self.buffer << 8) | self.byte(); self.scount += 8; } }   // 24 ビットを越えるまで溜める
    fn set_fence(&mut self) { self.fence = self.code.min(0x7fff); }   // 読まずに答えの出る上限
    /// データの終わりを大きく越えて読んだか (壊れたファイル)。符号の終わりの 0xFF は省かれることがあるので、少しは許す
    pub(crate) fn ended(&self) -> bool { self.past > 25 }
    fn lps(&mut self, z: u32) {   // 確からしくない側だったときの状態の更新
        let z = 0x10000 - z;
        self.a += z;
        self.code += z;
        let shift = (!(self.a as u16)).leading_zeros() as i32;   // 上から続く 1 の数
        self.scount -= shift;
        self.a = (self.a << shift) & 0xffff;
        self.code = ((self.code << shift) & 0xffff) | ((self.buffer >> self.scount) & ((1 << shift) - 1));
        if self.scount < 16 { self.preload(); }
        self.set_fence();
    }
    fn mps(&mut self, z: u32) {   // 確からしい側だったときの状態の更新
        self.scount -= 1;
        self.a = (z << 1) & 0xffff;
        self.code = ((self.code << 1) & 0xffff) | ((self.buffer >> self.scount) & 1);
        if self.scount < 16 { self.preload(); }
        self.set_fence();
    }
    #[inline(always)]
    pub(crate) fn bit(&mut self, ctx: &mut u8) -> u32 {   // 文脈つきで 1 ビット読む
        let z = self.a + ZP_TABLE[*ctx as usize].0 as u32;
        if z <= self.fence { self.a = z; return (*ctx & 1) as u32; }
        self.bit_slow(ctx, z)
    }
    fn bit_slow(&mut self, ctx: &mut u8, z: u32) -> u32 {   // 適応する確率 (ctx) で 1 ビットを読む (速い道に乗らないとき)
        let bit = (*ctx & 1) as u32;
        let z = z.min(0x6000 + ((z + self.a) >> 2));   // 区間の逆転を避ける
        let t = &ZP_TABLE[*ctx as usize];
        if z > self.code { *ctx = t.3; self.lps(z); bit ^ 1 }
        else { if self.a >= t.1 as u32 { *ctx = t.2; } self.mps(z); bit }
    }
    fn plain(&mut self, z: u32) -> u32 { if z > self.code { self.lps(z); 1 } else { self.mps(z); 0 } }   // 固定の確率で 1 ビットを読む
    pub(crate) fn raw(&mut self) -> u32 { let z = 0x8000 + (self.a >> 1); self.plain(z) }   // 文脈なしの 1 ビット
    pub(crate) fn raw_iw(&mut self) -> u32 { let z = 0x8000 + ((self.a * 3) >> 3); self.plain(z) }   // IW44 の符号と細部の 1 ビット
}

// ── BZZ ─────────────────────────────────────────────────────────────
/// BZZ (並べ替え + 先頭への移動 + ZP 符号) をほどく。max を越えたら誤り
pub(crate) fn bzz(d: &[u8], max: usize) -> R<Vec<u8>> {
    let mut zp = Zp::new(d);
    let mut ctx = [0u8; 300];   // 文脈はブロックをまたいで続く
    let mut out = Vec::new();
    loop {
        let mut size = 1usize;
        while size < 1 << 24 { size = (size << 1) | zp.raw() as usize; }
        size -= 1 << 24;
        if size == 0 { return Ok(out); }
        if size > 4096 * 1024 || out.len() + size > max || zp.ended() { return bad("BZZ の圧縮が壊れています"); }
        bzz_block(&mut zp, &mut ctx, size, &mut out)?;
    }
}
fn bzz_block(zp: &mut Zp, ctx: &mut [u8; 300], size: usize, out: &mut Vec<u8>) -> R<()> {   // 1 ブロックを out に足す
    let mut fshift = 0;
    if zp.raw() != 0 { fshift = 1 + zp.raw(); }
    let mut mtf: [u8; 256] = std::array::from_fn(|i| i as u8);
    let mut freq = [0u32; 4];
    let mut fadd = 4u32;
    let (mut mtfno, mut marker) = (3usize, usize::MAX);
    let mut data = vec![0u8; size];
    for i in 0..size {
        if i & 0xfff == 0 && zp.ended() { return bad("BZZ の圧縮が途中で切れています"); }
        // 記号の順番: 0・1 は前の順番 (3 通り) の文脈、その先は 2^k ごとの組
        let c = mtfno.min(2);
        mtfno = if zp.bit(&mut ctx[c]) != 0 { 0 } else if zp.bit(&mut ctx[3 + c]) != 0 { 1 } else {
            let mut base = 6;
            let mut no = 256;
            for bits in 1..8 {
                if zp.bit(&mut ctx[base]) != 0 {
                    let mut n = 1usize;
                    while n < 1 << bits { n = (n << 1) | zp.bit(&mut ctx[base + n]) as usize; }
                    no = n;   // 2^bits + 組の中の番号
                    break;
                }
                base += 1 << bits;
            }
            no
        };
        if mtfno == 256 { marker = i; continue; }
        let ch = mtf[mtfno];
        data[i] = ch;
        // 使われた度合いに合わせて表の前の方へ動かす
        fadd += fadd >> fshift;
        if fadd > 0x1000_0000 { fadd >>= 24; for f in &mut freq { *f >>= 24; } }
        let mut fc = fadd;
        if mtfno < 4 { fc += freq[mtfno]; }
        let mut k = mtfno;
        while k >= 4 { mtf[k] = mtf[k - 1]; k -= 1; }
        while k > 0 && fc >= freq[k - 1] { mtf[k] = mtf[k - 1]; freq[k] = freq[k - 1]; k -= 1; }
        mtf[k] = ch;
        freq[k] = fc;
    }
    if marker == 0 || marker >= size { return bad("BZZ の圧縮が壊れています"); }
    // 並べ替えを戻す
    let mut posn = vec![0u32; size];
    let mut count = [0u32; 256];
    for i in 0..size {
        if i == marker { continue; }
        let c = data[i] as usize;
        posn[i] = ((c as u32) << 24) | (count[c] & 0xff_ffff);
        count[c] += 1;
    }
    let mut last = 1;
    for c in &mut count { let n = *c; *c = last; last += n; }
    let (mut i, mut at) = (0usize, size - 1);
    while at > 0 {
        let Some(&n) = posn.get(i) else { return bad("BZZ の圧縮が壊れています"); };
        at -= 1;
        data[at] = (n >> 24) as u8;
        i = (count[(n >> 24) as usize] + (n & 0xff_ffff)) as usize;
    }
    if i != marker { return bad("BZZ の圧縮が壊れています"); }
    out.extend_from_slice(&data[..size - 1]);
    Ok(())
}

// ── JB2 ─────────────────────────────────────────────────────────────
/// 白黒の形。px は 1 画素 1 バイト (1 = 黒)、行は下から上
#[derive(Default)]
pub(crate) struct Shape { pub w: usize, pub h: usize, pub px: Vec<u8> }
#[derive(Clone, Copy)]
struct Box4 { left: i32, right: i32, bottom: i32, top: i32 }   // 黒い画素の外接の枠 (空なら left = 0・right = −1 など)
impl Shape {
    fn bounds(&self) -> Box4 {   // 黒い画素を囲む箱
        let mut b = Box4 { left: self.w as i32, right: -1, bottom: self.h as i32, top: -1 };
        if self.w > 0 {
            for (y, row) in self.px.chunks_exact(self.w).enumerate() {
                let Some(l) = row.iter().position(|&v| v != 0) else { continue; };
                let r = row.iter().rposition(|&v| v != 0).unwrap_or(l);
                b.left = b.left.min(l as i32);
                b.right = b.right.max(r as i32);
                b.bottom = b.bottom.min(y as i32);
                b.top = y as i32;
            }
        }
        if b.top < 0 { b = Box4 { left: 0, right: -1, bottom: 0, top: -1 }; }
        b
    }
}
/// 形の辞書 (ページの間で分け合う Djbz)。前半は引き継いだ辞書の形
#[derive(Default)]
pub(crate) struct Dict { base: Option<Rc<Dict>>, nbase: usize, shapes: Vec<Shape> }
impl Dict {
    fn len(&self) -> usize { self.nbase + self.shapes.len() }   // 形の数 (引き継いだ分を含む)
    pub(crate) fn one(s: Shape) -> Dict { Dict { base: None, nbase: 0, shapes: vec![s] } }   // 形が 1 つだけの辞書
    pub(crate) fn get(&self, i: usize) -> Option<&Shape> {   // 番号の形 (引き継いだ分は元の辞書から)
        if i >= self.nbase { self.shapes.get(i - self.nbase) } else { self.base.as_ref()?.get(i) }
    }
}
/// 置いた形 (left・bottom は左下の隅の位置)
pub(crate) struct Blit { pub shape: usize, pub left: i32, pub bottom: i32 }
#[derive(Default)]
pub(crate) struct Jb2 { pub w: usize, pub h: usize, pub dict: Dict, pub blits: Vec<Blit> }

const BIG: i32 = 262142;
const SHAPE_PIXELS: usize = 400_000_000;   // 1 つの絵・辞書の形の画素の合計の上限 (壊れたファイルでメモリーを使い切らない)
// 数の文脈の番号
const N_COMMENT_LEN: usize = 0; const N_COMMENT: usize = 1; const N_TYPE: usize = 2; const N_MATCH: usize = 3;
const N_ABS_X: usize = 4; const N_ABS_Y: usize = 5; const N_ABS_W: usize = 6; const N_ABS_H: usize = 7;
const N_IMAGE: usize = 8; const N_INHERIT: usize = 9;
const N_X_CUR: usize = 10; const N_X_NEW: usize = 11; const N_Y_CUR: usize = 12; const N_Y_NEW: usize = 13;
const N_REL_W: usize = 14; const N_REL_H: usize = 15;

struct Jb2Dec<'a> {
    zp: Zp<'a>,
    cells: Vec<(u8, [u32; 2])>,   // 数の文脈の二分木: (ビットの文脈, [0 のときの次, 1 のときの次])。0 = まだ無い。初めの 16 個は根
    direct: Vec<u8>, cross: Vec<u8>,   // 形をそのまま・似た形を見ながら読むときの文脈
    offset_type: u8, refine_flag: u8,
    started: bool,
    last_left: i32, last_right: i32, last_bottom: i32, row_left: i32, row_bottom: i32,
    short: [i32; 3], short_at: usize,
    lib: Vec<usize>, info: Vec<Box4>,   // 使い回せる形の番号とその枠
    pixels: usize,
    out: Jb2,
}
const ROOTS: usize = 16;

/// JB2 を読む。image = ページの絵 (偽なら辞書)。base = 引き継ぐ辞書
pub(crate) fn jb2(d: &[u8], image: bool, base: Option<Rc<Dict>>) -> R<Jb2> {
    let mut j = Jb2Dec {
        zp: Zp::new(d), cells: vec![(0, [0; 2]); ROOTS], direct: vec![0; 1024], cross: vec![0; 2048],
        offset_type: 0, refine_flag: 0, started: false,
        last_left: 0, last_right: 0, last_bottom: 0, row_left: 0, row_bottom: 0, short: [0; 3], short_at: 0,
        lib: Vec::new(), info: Vec::new(), pixels: 0, out: Jb2::default(),
    };
    loop {
        if j.zp.ended() { return bad("JB2 の絵が途中で切れています"); }
        let t = j.num(0, 11, N_TYPE);
        if !image && matches!(t, 1 | 3 | 4 | 6 | 7 | 8) { return bad("JB2 の辞書に使えない記録があります"); }
        match t {
            0 => j.start(image)?,
            1..=6 | 8 => j.mark(t)?,
            7 => j.copy()?,
            9 if !j.started => {
                let n = j.num(0, BIG, N_INHERIT) as usize;
                if n > 0 {
                    let Some(b) = base.clone().filter(|b| b.len() == n) else { return bad("JB2 の絵が使う共有の辞書がありません"); };
                    j.out.dict = Dict { base: Some(b), nbase: n, shapes: Vec::new() };
                }
            }
            9 => { j.cells.clear(); j.cells.resize(ROOTS, (0, [0; 2])); }   // 数の文脈だけを初めに戻す
            10 => {   // 注釈 (使わない)
                let n = j.num(0, BIG, N_COMMENT_LEN);
                for _ in 0..n { j.num(0, 255, N_COMMENT); if j.zp.ended() { break; } }
            }
            _ => break,
        }
    }
    if !j.started { return bad("JB2 の絵に初めの記録がありません"); }
    Ok(j.out)
}
impl Jb2Dec<'_> {
    /// low〜high の整数を読む。符号・けた・中身の順に二分木をたどる
    fn num(&mut self, mut low: i32, mut high: i32, root: usize) -> i32 {
        let mut at = root;
        let (mut cutoff, mut phase, mut range, mut neg) = (0i32, 1, -1i32, false);
        while range != 1 {
            let one = low >= cutoff || (high >= cutoff && self.zp.bit(&mut self.cells[at].0) != 0);
            match phase {
                1 => {
                    neg = !one;
                    if neg { (low, high) = (-high - 1, -low - 1); }
                    phase = 2;
                    cutoff = 1;
                }
                2 if one => cutoff += cutoff + 1,
                2 => {
                    phase = 3;
                    range = (cutoff + 1) / 2;
                    if range == 1 { cutoff = 0; } else { cutoff -= range / 2; }
                }
                _ => {
                    range /= 2;
                    if range != 1 { if one { cutoff += range / 2; } else { cutoff -= range / 2; } }
                    else if !one { cutoff -= 1; }
                }
            }
            if range == 1 { break; }
            let mut next = self.cells[at].1[one as usize] as usize;
            if next == 0 {
                next = self.cells.len();
                self.cells[at].1[one as usize] = next as u32;
                self.cells.push((0, [0; 2]));
            }
            at = next;
        }
        if neg { -cutoff - 1 } else { cutoff }
    }
    fn start(&mut self, image: bool) -> R<()> {   // 初めの記録: 絵の大きさと、引き継いだ辞書の用意
        let (w, h) = (self.num(0, BIG, N_IMAGE), self.num(0, BIG, N_IMAGE));
        if image != (w > 0 && h > 0) { return bad("JB2 の絵の大きさが正しくありません"); }
        self.out.w = w as usize;
        self.out.h = h as usize;
        self.last_left = 1 + w;
        self.row_left = 0;
        self.row_bottom = h;
        self.last_right = 0;
        self.short = [h; 3];
        self.short_at = 0;
        self.started = true;
        self.zp.bit(&mut self.refine_flag);   // 後で直しが付く印 (使われていない)
        self.lib = (0..self.out.dict.len()).collect();
        self.info = self.lib.iter().map(|&i| self.out.dict.get(i).map_or(Shape::default().bounds(), Shape::bounds)).collect();
        Ok(())
    }
    fn matched(&mut self) -> R<usize> {   // 使い回す形を選ぶ (lib の番号)
        if self.lib.is_empty() { return bad("JB2 の絵が無い形を使っています"); }
        Ok((self.num(0, self.lib.len() as i32 - 1, N_MATCH) as usize).min(self.lib.len() - 1))
    }
    fn size(&mut self, w: i32, h: i32) -> R<(usize, usize)> {   // 形の大きさを確かめる
        if !(0..65536).contains(&w) || !(0..65536).contains(&h) { return bad("JB2 の形の大きさが正しくありません"); }
        self.pixels = self.pixels.saturating_add(w as usize * h as usize);
        if self.pixels > SHAPE_PIXELS { return bad("JB2 の形が大きすぎます"); }
        Ok((w as usize, h as usize))
    }
    /// 形を 1 つ読む記録。1〜3 = そのまま、4〜6 = 似た形との差、8 = 文字でない部分。1・4 は辞書と絵、2・5 は辞書だけ、3・6 は絵だけに入れる
    fn mark(&mut self, t: i32) -> R<()> {
        if !self.started { return bad("JB2 の絵に初めの記録がありません"); }
        let s = if (4..=6).contains(&t) {
            let m = self.matched()?;
            let b = self.info[m];
            let (w, h) = (b.right - b.left + 1 + self.num(-BIG - 1, BIG, N_REL_W), b.top - b.bottom + 1 + self.num(-BIG - 1, BIG, N_REL_H));
            let (w, h) = self.size(w, h)?;
            self.cross_bits(w, h, m)?
        } else {
            let (w, h) = (self.num(0, BIG, N_ABS_W), self.num(0, BIG, N_ABS_H));
            let (w, h) = self.size(w, h)?;
            self.direct_bits(w, h)?
        };
        let at = match t {
            1 | 3 | 4 | 6 => Some(self.place(s.h as i32, s.w as i32)),
            8 => {
                let (left, top) = (self.num(1, self.out.w as i32, N_ABS_X), self.num(1, self.out.h as i32, N_ABS_Y));
                Some((left - 1, top - s.h as i32))
            }
            _ => None,
        };
        let no = self.out.dict.len();
        if matches!(t, 1 | 2 | 4 | 5) { self.lib.push(no); self.info.push(s.bounds()); }
        self.out.dict.shapes.push(s);
        if let Some((left, bottom)) = at { self.out.blits.push(Blit { shape: no, left, bottom }); }
        Ok(())
    }
    fn copy(&mut self) -> R<()> {   // 辞書の形をそのまま置く記録
        if !self.started { return bad("JB2 の絵に初めの記録がありません"); }
        let m = self.matched()?;
        let b = self.info[m];
        let (left, bottom) = self.place(b.top - b.bottom + 1, b.right - b.left + 1);
        self.out.blits.push(Blit { shape: self.lib[m], left: left - b.left, bottom: bottom - b.bottom });
        Ok(())
    }
    /// 前の形からの相対の位置を読み、(左, 下) を返す
    fn place(&mut self, rows: i32, cols: i32) -> (i32, i32) {
        let (left, bottom);
        if self.zp.bit(&mut self.offset_type) != 0 {   // 新しい行の初め
            left = self.row_left.wrapping_add(self.num(-BIG - 1, BIG, N_X_NEW));
            let top = self.row_bottom.wrapping_add(self.num(-BIG - 1, BIG, N_Y_NEW));
            bottom = top.wrapping_sub(rows).wrapping_add(1);
            self.row_left = left;
            self.row_bottom = bottom;
            self.last_bottom = bottom;
            self.short = [bottom; 3];
            self.short_at = 0;
        } else {   // 同じ行の続き。下の端は直前 3 つの真ん中の値から
            left = self.last_right.wrapping_add(self.num(-BIG - 1, BIG, N_X_CUR));
            bottom = self.last_bottom.wrapping_add(self.num(-BIG - 1, BIG, N_Y_CUR));
            self.short_at = (self.short_at + 1) % 3;
            self.short[self.short_at] = bottom;
            let mut s = self.short;
            s.sort_unstable();
            self.last_bottom = s[1];
        }
        self.last_left = left;
        self.last_right = left.wrapping_add(cols).wrapping_sub(1);
        (left.wrapping_sub(1), bottom.wrapping_sub(1))
    }
    fn direct_bits(&mut self, w: usize, h: usize) -> R<Shape> {   // 周りの 10 画素を文脈に、上の行から 1 画素ずつ読む
        let mut px = vec![0u8; w * h];
        // 両端に 2 画素の余白を付けた 3 行 (2 つ上・1 つ上・今)
        let (mut u2, mut u1, mut u0) = (vec![0u8; w + 6], vec![0u8; w + 6], vec![0u8; w + 6]);
        for y in (0..h).rev() {
            if self.zp.ended() { return bad("JB2 の絵が途中で切れています"); }
            let (r2, r1, r0) = (&u2[..w + 6], &u1[..w + 6], &mut u0[..w + 6]);
            let mut c = ((r2[1] as usize) << 9) | ((r2[2] as usize) << 8) | ((r2[3] as usize) << 7)
                | ((r1[0] as usize) << 6) | ((r1[1] as usize) << 5) | ((r1[2] as usize) << 4) | ((r1[3] as usize) << 3) | ((r1[4] as usize) << 2);
            for x in 0..w {
                let n = self.zp.bit(&mut self.direct[c & 1023]);
                r0[x + 2] = n as u8;
                c = ((c << 1) & 0x37a) | ((r1[x + 5] as usize) << 2) | ((r2[x + 4] as usize) << 7) | n as usize;
            }
            px[y * w..(y + 1) * w].copy_from_slice(&r0[2..w + 2]);
            (u2, u1, u0) = (u1, u0, u2);
        }
        Ok(Shape { w, h, px })
    }
    fn cross_bits(&mut self, w: usize, h: usize, m: usize) -> R<Shape> {   // 似た形 (lib の m 番) の同じ所の画素も文脈にして読む
        let b = self.info[m];
        let Some(from) = self.out.dict.get(self.lib[m]) else { return bad("JB2 の絵が無い形を使っています"); };
        let (dw, dh) = (w as i32, h as i32);
        let dx = (dw / 2 - dw + 1) - ((b.right - b.left + 1) / 2 - b.right);   // 2 つの形の真ん中を合わせるずれ
        let dy = (dh / 2 - dh + 1) - ((b.top - b.bottom + 1) / 2 - b.top);
        let row = |y: i32, to: &mut [u8]| {   // 似た形の y 行を、ずれを当てて写す (外は 0)
            to.fill(0);
            if y < 0 || y as usize >= from.h { return; }
            let r = &from.px[y as usize * from.w..(y as usize + 1) * from.w];
            for (i, t) in to.iter_mut().enumerate() {
                let x = i as i32 - 1 + dx;
                if x >= 0 && (x as usize) < r.len() { *t = r[x as usize]; }
            }
        };
        let mut px = vec![0u8; w * h];
        let n = w + 3;
        let (mut u1, mut u0) = (vec![0u8; n], vec![0u8; n]);
        let (mut x1, mut x0, mut xd) = (vec![0u8; n], vec![0u8; n], vec![0u8; n]);
        let top = dh - 1 + dy;
        row(top + 1, &mut x1);
        row(top, &mut x0);
        for y in (0..h).rev() {
            if self.zp.ended() { return bad("JB2 の絵が途中で切れています"); }
            row(y as i32 + dy - 1, &mut xd);
            {
                let (u1, u0, x1, x0, xd) = (&u1[..n], &mut u0[..n], &x1[..n], &x0[..n], &xd[..n]);
                let v = |a: &[u8], i: usize, s: usize| (a[i] as usize) << s;
                let mut c = v(u1, 0, 10) | v(u1, 1, 9) | v(u1, 2, 8) | v(x1, 1, 6) | v(x0, 0, 5) | v(x0, 1, 4) | v(x0, 2, 3) | v(xd, 0, 2) | v(xd, 1, 1) | v(xd, 2, 0);
                for x in 0..w {
                    let bit = self.zp.bit(&mut self.cross[c & 2047]);
                    u0[x + 1] = bit as u8;
                    if x + 1 == w { break; }
                    c = ((c << 1) & 0x636) | v(u1, x + 3, 8) | v(x1, x + 2, 6) | v(x0, x + 3, 3) | v(xd, x + 3, 0) | (bit as usize) << 7;
                }
                px[y * w..(y + 1) * w].copy_from_slice(&u0[1..w + 1]);
            }
            std::mem::swap(&mut u1, &mut u0);
            (x1, x0, xd) = (x0, xd, x1);
        }
        Ok(Shape { w, h, px })
    }
}

// ── IW44 ────────────────────────────────────────────────────────────
/// 色の無い 1 面のウェーブレットの係数。32 × 32 画素のブロックごとに 64 組 × 16 個で、0 でない組だけ pool に持つ
struct Map { w: usize, h: usize, cols: usize, nb: usize, idx: Vec<u32>, pool: Vec<[i16; 16]> }
/// 1 面の読み手。係数の値の大きさ (quant) を半分にしながら 10 の帯を順に読む
struct Codec { map: Map, band: usize, done: bool, lo: [i32; 16], hi: [i32; 10], start: [u8; 16], bucket: [[u8; 8]; 10], mant: u8, root: u8 }
const BANDS: [(usize, usize); 10] = [(0, 1), (1, 1), (2, 1), (3, 1), (4, 4), (8, 4), (12, 4), (16, 16), (32, 16), (48, 16)];   // 帯ごとの (初めの組, 組の数)
const ZERO: u8 = 1;     // この回では値が出ない
const ACTIVE: u8 = 2;   // もう値がある
const NEW: u8 = 4;      // この回で値が出た
const UNK: u8 = 8;      // この回で値が出るかもしれない
const IW_PIXELS: usize = 200_000_000;   // 1 面の画素の上限

impl Codec {
    fn new(w: usize, h: usize) -> Self {   // w × h の 1 面の IW44 の復号の状態を作る (32 画素の区画ごと。量子化の初めの値は仕様書の表)
        let cols = w.div_ceil(32);
        let nb = cols * h.div_ceil(32);
        let lo = [0x4000, 0x8000, 0x8000, 0x10000, 0x10000, 0x10000, 0x10000, 0x10000, 0x10000, 0x10000, 0x10000, 0x10000, 0x20000, 0x20000, 0x20000, 0x20000];
        let hi = [0, 0x20000, 0x20000, 0x40000, 0x40000, 0x40000, 0x80000, 0x40000, 0x40000, 0x80000];
        Codec {
            map: Map { w, h, cols, nb, idx: vec![0; nb * 64], pool: vec![[0; 16]] },
            band: 0, done: false, lo, hi, start: [0; 16], bucket: [[0; 8]; 10], mant: 0, root: 0,
        }
    }
    fn slice(&mut self, zp: &mut Zp) -> bool {   // 1 つの帯を 1 回ぶん読む。もう読む物が無ければ偽
        if self.done { return false; }
        let on = |t: i32| t > 0 && t < 0x8000;
        let mut base = [ZERO; 16];
        let run = if self.band == 0 {
            for (s, &t) in base.iter_mut().zip(&self.lo) { if on(t) { *s = UNK; } }
            self.lo.iter().any(|&t| on(t))
        } else { on(self.hi[self.band]) };
        if run { for b in 0..self.map.nb { if zp.ended() { self.done = true; return false; } self.block(zp, b, &base); } }
        self.hi[self.band] >>= 1;
        if self.band == 0 { for t in &mut self.lo { *t >>= 1; } }
        self.band += 1;
        if self.band == 10 {
            self.band = 0;
            if self.hi[9] == 0 { self.done = true; return false; }
        }
        true
    }
    fn block(&mut self, zp: &mut Zp, blk: usize, base: &[u8; 16]) {   // 1 ブロックの、今の帯の組を読む
        let band = self.band;
        let (first, n) = BANDS[band];
        let at = blk * 64;
        let mut cs = [[0u8; 16]; 16];   // 係数ごとの状態
        let mut bs = [0u8; 16];         // 組ごとの状態
        let mut all = 0u8;
        for k in 0..n {
            let i = self.map.idx[at + first + k] as usize;
            if i == 0 { bs[k] = UNK; cs[k] = if band == 0 { *base } else { [UNK; 16] }; }
            else {
                for (j, &v) in self.map.pool[i].iter().enumerate() {
                    let s = if band == 0 && base[j] == ZERO { ZERO } else if v != 0 { ACTIVE } else { UNK };
                    cs[k][j] = s;
                    bs[k] |= s;
                }
            }
            all |= bs[k];
        }
        if n < 16 || all & ACTIVE != 0 || (all & UNK != 0 && zp.bit(&mut self.root) != 0) { all |= NEW; }
        if all & NEW != 0 {
            for k in 0..n {
                if bs[k] & UNK == 0 { continue; }
                let mut c = 0usize;
                if band > 0 {   // 1 段粗い帯の同じ所の 4 つの係数
                    let q = (first + k) << 2;
                    let i = self.map.idx[at + (q >> 4)] as usize;
                    if i != 0 { c = self.map.pool[i][q & 15..(q & 15) + 4].iter().filter(|&&v| v != 0).count().min(3); }
                }
                if all & ACTIVE != 0 { c |= 4; }
                if zp.bit(&mut self.bucket[band][c]) != 0 { bs[k] |= NEW; }
            }
            for k in 0..n {   // 新しく値の出る係数とその符号
                if bs[k] & NEW == 0 { continue; }
                let mut i = self.map.idx[at + first + k] as usize;
                if i == 0 {
                    i = self.map.pool.len();
                    self.map.pool.push([0; 16]);
                    self.map.idx[at + first + k] = i as u32;
                }
                let co = &mut self.map.pool[i];
                let mut left = cs[k].iter().filter(|&&s| s & UNK != 0).count();
                for j in 0..16 {
                    if cs[k][j] & UNK == 0 { continue; }
                    let t = if band == 0 { self.lo[j] } else { self.hi[band] };
                    let c = left.min(7) | if bs[k] & ACTIVE != 0 { 8 } else { 0 };
                    if zp.bit(&mut self.start[c]) != 0 {
                        cs[k][j] |= NEW;
                        let half = t >> 1;
                        let v = t + half - (half >> 2);
                        co[j] = if zp.raw_iw() != 0 { -v } else { v } as i16;
                        left = 0;
                    } else { left = left.saturating_sub(1); }
                }
            }
        }
        if all & ACTIVE != 0 {   // もう値のある係数を細かくする
            for k in 0..n {
                if bs[k] & ACTIVE == 0 { continue; }
                let co = &mut self.map.pool[self.map.idx[at + first + k] as usize];
                for j in 0..16 {
                    if cs[k][j] & ACTIVE == 0 { continue; }
                    let t = if band == 0 { self.lo[j] } else { self.hi[band] };
                    let mut v = (co[j] as i32).abs();
                    let up = if v <= 3 * t { v += t >> 2; zp.bit(&mut self.mant) } else { zp.raw_iw() };
                    v += (t >> 1) - if up != 0 { 0 } else { t };
                    co[j] = if co[j] > 0 { v } else { -v } as i16;
                }
            }
        }
    }
}
impl Map {
    /// 係数から 1/sub (1・2・4…32) の大きさの面を作る。half = 色の面を半分の細かさで止めて広げる。戻り値は (幅, 高さ, 値)
    fn plane(&self, sub: usize, half: bool) -> (usize, usize, Vec<i8>) {
        let bx = 32 / sub;   // 1 ブロックの画素の数
        let (w, h) = (self.w.div_ceil(sub), self.h.div_ceil(sub));
        let stride = self.cols * bx;
        let rows = self.nb / self.cols.max(1) * bx;
        let mut d = vec![0i16; stride * rows];
        let groups = (bx * bx).div_ceil(16);
        // 組の中の番号 → ブロックの中の位置。番号のビットを上下・左右に交互に、粗い方から割り当てる
        let place: Vec<(usize, usize)> = (0..1024usize).map(|n| {
            let (mut x, mut y) = (0, 0);
            for b in 0..5 { x |= (n >> (2 * b) & 1) << (4 - b); y |= (n >> (2 * b + 1) & 1) << (4 - b); }
            (x, y)
        }).collect();
        for b in 0..self.nb {
            let at = b / self.cols * bx * stride + b % self.cols * bx;
            for g in 0..groups {
                let i = self.idx[b * 64 + g] as usize;
                if i == 0 { continue; }
                for (j, &v) in self.pool[i].iter().enumerate() {
                    let (x, y) = place[g * 16 + j];
                    if v != 0 && x % sub == 0 && y % sub == 0 { d[at + y / sub * stride + x / sub] = v; }
                }
            }
        }
        let half = half && sub == 1;
        let mut s = bx / 2;
        while s >= if half { 2 } else { 1 } { lift_v(&mut d, w, h, stride, s); lift_h(&mut d, w, h, stride, s); s /= 2; }
        let mut out = Vec::with_capacity(w * h);
        for y in 0..h {
            let r = &d[if half { y & !1 } else { y } * stride..];
            let f = |v: i16| ((v as i32 + 32) >> 6).clamp(-128, 127) as i8;
            if half { out.extend((0..w).map(|x| f(r[x & !1]))); } else { out.extend(r[..w].iter().map(|&v| f(v))); }
        }
        (w, h, out)
    }
}
/// 逆ウェーブレットの縦の 1 段: 偶数の行を直し、奇数の行を補う (s = 画素の間隔)
fn lift_v(d: &mut [i16], w: usize, h: usize, stride: usize, s: usize) {
    let n = (h - 1) / s + 1;
    let zeros = vec![0i16; w];
    let mut cur = vec![0i16; w];
    let mut y = 0usize;
    while y < n + 3 {
        if y < n {
            let row = |k: isize| if k >= 0 && (k as usize) < n { &d[k as usize * s * stride..][..w] } else { &zeros[..] };
            let k = y as isize;
            let (a, b, c, e) = (row(k - 3), row(k - 1), row(k + 1), row(k + 3));
            cur.copy_from_slice(row(k));
            for x in (0..w).step_by(s) { cur[x] = (cur[x] as i32 - ((9 * (b[x] as i32 + c[x] as i32) - (a[x] as i32 + e[x] as i32) + 16) >> 5)) as i16; }
            d[y * s * stride..][..w].copy_from_slice(&cur);
        }
        if y >= 3 && y - 3 < n {
            let k = y - 3;
            let row = |k: usize| &d[k * s * stride..][..w];
            cur.copy_from_slice(row(k));
            if y >= 6 && y < n {
                let (a, b, c, e) = (row(k - 3), row(k - 1), row(k + 1), row(k + 3));
                for x in (0..w).step_by(s) { cur[x] = (cur[x] as i32 + ((9 * (b[x] as i32 + c[x] as i32) - (a[x] as i32 + e[x] as i32) + 8) >> 4)) as i16; }
            } else {
                let (b, c) = (row(k - 1), row(if k + 1 < n { k + 1 } else { k - 1 }));
                for x in (0..w).step_by(s) { cur[x] = (cur[x] as i32 + ((b[x] as i32 + c[x] as i32 + 1) >> 1)) as i16; }
            }
            d[k * s * stride..][..w].copy_from_slice(&cur);
        }
        y += 2;   // 奇数の行は y − 3 で補う
    }
}
/// 逆ウェーブレットの横の 1 段
fn lift_h(d: &mut [i16], w: usize, h: usize, stride: usize, s: usize) {
    let n = (w - 1) / s + 1;
    let mut t = vec![0i32; n + 6];   // 両端に 3 つずつ 0 の余白
    for y in (0..h).step_by(s) {
        let r = &mut d[y * stride..][..w];
        for (k, v) in r.iter().step_by(s).enumerate() { t[k + 3] = *v as i32; }
        t[n + 3..].fill(0);
        for k in (3..n + 3).step_by(2) { t[k] = (t[k] - ((9 * (t[k - 1] + t[k + 1]) - (t[k - 3] + t[k + 3]) + 16) >> 5)) as i16 as i32; }
        for k in (1..n).step_by(2) {
            let i = k + 3;
            let add = if k >= 3 && k + 3 < n { (9 * (t[i - 1] + t[i + 1]) - (t[i - 3] + t[i + 3]) + 8) >> 4 }
                else { (t[i - 1] + if k + 1 < n { t[i + 1] } else { t[i - 1] } + 1) >> 1 };
            t[i] = (t[i] + add) as i16 as i32;
        }
        for (k, v) in r.iter_mut().step_by(s).enumerate() { *v = t[k + 3] as i16; }
    }
}

/// IW44 の絵 (BG44・FG44・PM44・BM44)。塊を順に足すと細かくなる
#[derive(Default)]
pub(crate) struct Iw44 { pub w: usize, pub h: usize, y: Option<Codec>, cb: Option<Codec>, cr: Option<Codec>, delay: i32, half: bool, serial: u8, slices: i32 }
impl Iw44 {
    /// 塊を 1 つ読む
    pub(crate) fn chunk(&mut self, d: &[u8]) -> R<()> {
        if d.len() < 2 || d[0] != self.serial { return bad("IW44 の絵の塊の順番が正しくありません"); }
        let end = self.slices + d[1] as i32;
        let mut at = 2;
        if self.serial == 0 {
            if d.len() < 8 { return bad("IW44 の絵の見出しが途中で切れています"); }
            let (major, minor) = (d[2], d[3]);
            if major & 0x7f != 1 || minor > 2 { return bad("IW44 の絵の版に対応していません"); }
            self.w = (d[4] as usize) << 8 | d[5] as usize;
            self.h = (d[6] as usize) << 8 | d[7] as usize;
            at = 8;
            if self.w == 0 || self.h == 0 || self.w * self.h > IW_PIXELS { return bad("IW44 の絵の大きさが正しくありません"); }
            if minor >= 2 {
                let b = d.get(8).copied().unwrap_or(0);
                at = 9;
                self.delay = (b & 0x7f) as i32;
                self.half = b & 0x80 == 0;
            }
            self.y = Some(Codec::new(self.w, self.h));
            if major & 0x80 == 0 { self.cb = Some(Codec::new(self.w, self.h)); self.cr = Some(Codec::new(self.w, self.h)); }
        }
        let Some(y) = self.y.as_mut() else { return bad("IW44 の絵の見出しがありません"); };
        let mut zp = Zp::new(d.get(at..).unwrap_or(&[]));
        let mut more = true;
        while more && self.slices < end {
            more = y.slice(&mut zp);
            if let (Some(cb), Some(cr)) = (self.cb.as_mut(), self.cr.as_mut()) && self.delay <= self.slices {
                more |= cb.slice(&mut zp);
                more |= cr.slice(&mut zp);
            }
            self.slices += 1;
        }
        self.serial = self.serial.wrapping_add(1);
        Ok(())
    }
    /// 1/sub (1・2・4…32) の大きさの RGB の絵 (行は下から上)
    pub(crate) fn pixmap(&self, sub: usize) -> Pixmap {
        let Some(y) = &self.y else { return Pixmap::default(); };
        let (w, h, py) = y.map.plane(sub, false);
        let px = if let (Some(cb), Some(cr)) = (&self.cb, &self.cr) {
            let (_, _, b) = cb.map.plane(sub, self.half);
            let (_, _, r) = cr.map.plane(sub, self.half);
            py.iter().zip(b.iter().zip(&r)).map(|(&y, (&b, &r))| {
                let (y, b, r) = (y as i32 + 128, b as i32, r as i32);
                let t2 = r + (r >> 1);
                let t3 = y - (b >> 2);
                [y + t2, t3 - (t2 >> 1), t3 + (b << 1)].map(|v| v.clamp(0, 255) as u8)
            }).collect()
        } else { py.iter().map(|&v| [(127 - v as i32) as u8; 3]).collect() };
        Pixmap { w, h, px }
    }
}
/// 色の絵 (RGB、行は下から上)
#[derive(Default)]
pub(crate) struct Pixmap { pub w: usize, pub h: usize, pub px: Vec<[u8; 3]> }
