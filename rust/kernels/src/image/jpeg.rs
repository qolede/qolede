// 【追加 0.1599】JPEG の復号 (ブラウザが描けない JPEG の予備)。src/common/jpeg-decode.ts (0.1503〜0.1598。libjpeg-turbo 3.1 の
// jdhuff・jdphuff・jdarith・jdlhuff・jdlossls・jidctint の islow・jdsample の fancy upsampling・jdcolor を写したもの) をそのまま写した。
// JS の数の扱い (Int16Array に入れたときの桁あふれ、32 ビットの掛け算・ずらし) も同じにしたので、画素は 1 つも違わない。
// 壊れた入力: 1 つ目の走査を読んだ後なら、そこまでの絵と知らせを返す。それより前なら失敗の理由を返す。
use crate::base::jsnum::js_round;
use crate::{bytes, set_result};

const NATURAL: [u8; 80] = [   // ジグザグの順 → 8×8 の位置。64 から先は 63 (壊れた入力で k が 63 を越えても範囲の外を引かないための埋め)
    0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28,
    35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63,
    63, 63, 63, 63, 63, 63, 63, 63, 63, 63, 63, 63, 63, 63, 63, 63,
];
pub(crate) const ARITAB: [i32; 114] = [   // 算術符号の確率の表 (libjpeg の jaricom.c)。値は Qe << 16 | 次の状態 (下がる) << 8 | 次の状態 (上がる)、最上位ビットは向きを替える印
    0x5a1d0181, 0x2586020e, 0x11140310, 0x80b0412, 0x3d80514, 0x1da0617, 0xe50719, 0x6f081c,
    0x36091e, 0x1a0a21, 0xd0b23, 0x60c09, 0x30d0a, 0x10d0c, 0x5a7f0f8f, 0x3f251024,
    0x2cf21126, 0x207c1227, 0x17b91328, 0x1182142a, 0xcef152b, 0x9a1162d, 0x72f172e, 0x55c1830,
    0x4061931, 0x3031a33, 0x2401b34, 0x1b11c36, 0x1441d38, 0xf51e39, 0xb71f3b, 0x8a203c,
    0x68213e, 0x4e223f, 0x3b2320, 0x2c0921, 0x5ae125a5, 0x484c2640, 0x3a0d2741, 0x2ef12843,
    0x261f2944, 0x1f332a45, 0x19a82b46, 0x15182c48, 0x11772d49, 0xe742e4a, 0xbfb2f4b, 0x9f8304d,
    0x861314e, 0x706324f, 0x5cd3330, 0x4de3432, 0x40f3532, 0x3633633, 0x2d43734, 0x25c3835,
    0x1f83936, 0x1a43a37, 0x1603b38, 0x1253c39, 0xf63d3a, 0xcb3e3b, 0xab3f3d, 0x8f203d,
    0x5b1241c1, 0x4d044250, 0x412c4351, 0x37d84452, 0x2fe84553, 0x293c4654, 0x23794756, 0x1edf4857,
    0x1aa94957, 0x174e4a48, 0x14244b48, 0x119c4c4a, 0xf6b4d4a, 0xd514e4b, 0xbb64f4d, 0xa40304d,
    0x583251d0, 0x4d1c5258, 0x438e5359, 0x3bdd545a, 0x34ee555b, 0x2eae565c, 0x299a575d, 0x25164756,
    0x557059d8, 0x4ca95a5f, 0x44d95b60, 0x3e225c61, 0x38245d63, 0x32b45e63, 0x2e17565d, 0x56a860df,
    0x4f466165, 0x47e56266, 0x41cf6367, 0x3c3d6468, 0x375e5d63, 0x52316669, 0x4c0f676a, 0x4639686b,
    0x415e6367, 0x56276ae9, 0x50e76b6c, 0x4b85676d, 0x55976d6e, 0x504f6b6f, 0x5a106fee, 0x55226d70,
    0x59eb6ff0, 0x5a1d7171,
];

type R<T> = Result<T, String>;   // 失敗の結果 (理由の文)
fn bad<T>(why: &str) -> R<T> { Err(why.to_string()) }   // 誤りの結果を返す

#[derive(Clone)]
struct Huff { look: [i32; 256], maxcode: [i32; 18], valptr: [i32; 17], mincode: [i32; 17], vals: [u8; 256], max_sym: u8 }   // ハフマンの表 (libjpeg の jdhuff と同じ作り)。look = 先頭 8 ビットで引く早見表 (長さ << 8 | 記号、0 は 9 ビット以上)、 maxcode・valptr・mincode = 長さごとの最大の符号・記号の並びの位置・最小の符号、max_sym = 記号の最大 (DC の桁数の確かめに使う)
fn build_huff(counts: &[u8; 17], vals: [u8; 256]) -> R<Huff> {   // DHT の数 (長さ 1〜16 ごとの符号の数) と記号から表を作る。符号が長さに入りきらない表は壊れとする
    let mut h = Huff { look: [0; 256], maxcode: [0; 18], valptr: [0; 17], mincode: [0; 17], vals, max_sym: 0 };
    let (mut code, mut k) = (0i32, 0usize);
    for l in 1..=16usize {
        h.valptr[l] = k as i32; h.mincode[l] = code;
        for _ in 0..counts[l] {
            if l <= 8 { let base = (code << (8 - l)) as usize; for j in 0..(1usize << (8 - l)) { if base + j < 256 { h.look[base + j] = ((l as i32) << 8) | vals[k] as i32; } } }
            k += 1; code += 1;
        }
        h.maxcode[l] = if counts[l] != 0 { code - 1 } else { -1 };
        if code >= 1 << l { return bad("ハフマンの表が壊れています"); }
        code <<= 1;
    }
    h.maxcode[17] = 0x7FFFFFFF;
    for i in 0..k { if vals[i] > h.max_sym { h.max_sym = vals[i]; } }
    Ok(h)
}

fn skip_to_rst(d: &[u8], pos: usize) -> usize {   // pos から次のリスタートの印 (RST0〜7) の後へ進む。ほかの印の前で止まる
    let mut p = pos;
    while p + 1 < d.len() {
        if d[p] == 0xFF {
            let m = d[p + 1];
            if (0xD0..=0xD7).contains(&m) { return p + 2; }
            if m != 0 && m != 0xFF { return p; }
        }
        p += 1;
    }
    d.len()
}

struct Bits<'a> { d: &'a [u8], pos: usize, acc: u32, cnt: i32, marker: bool, short: bool }   // ハフマン符号のビットの読み手。acc = 溜めたビット (上位から)、cnt = その数、 marker = 印 (0xFF のあとが 0 でない) に着いたので、そこから先は 0 を読む、short = データが足りなかった
impl<'a> Bits<'a> {
    #[inline]
    fn byte(&mut self) -> u32 {   // 1 バイト読む。0xFF 0x00 は 0xFF 1 バイト、印に着いたら 0 を返し続ける
        if self.marker { return 0; }
        let p = self.pos;
        if p >= self.d.len() { self.marker = true; self.short = true; return 0; }
        let b = self.d[p];
        if b != 0xFF { self.pos = p + 1; return b as u32; }
        if p + 1 < self.d.len() && self.d[p + 1] == 0 { self.pos = p + 2; return 0xFF; }
        self.marker = true; 0
    }
    #[inline]
    fn fill(&mut self) { while self.cnt <= 24 { self.acc = (self.acc << 8) | self.byte(); self.cnt += 8; } }   // 24 ビットを越えるまで溜める
    #[inline]
    fn bits(&mut self, n: u32) -> i32 {   // n ビット読む (符号なし)
        if n == 0 { return 0; }
        if self.cnt < n as i32 { self.fill(); }
        self.cnt -= n as i32;
        ((self.acc >> self.cnt) & ((1u32 << n) - 1)) as i32
    }
    #[inline]
    fn bit(&mut self) -> i32 { if self.cnt < 1 { self.fill(); } self.cnt -= 1; ((self.acc >> self.cnt) & 1) as i32 }   // 1 ビット読む (足りなければ補充してから)
    #[inline]
    fn decode(&mut self, t: &Huff) -> i32 {   // 記号を 1 つ読む: まず早見表、無ければ 9 ビットから 1 ビットずつ長くして maxcode と比べる。16 ビットを越えたら壊れ (0 を返す)
        if self.cnt < 16 { self.fill(); }
        let e = t.look[((self.acc >> (self.cnt - 8)) & 255) as usize];
        if e != 0 { self.cnt -= e >> 8; return e & 255; }
        let mut l = 9usize;
        let mut code = ((self.acc >> (self.cnt - 9)) & 511) as i32;
        while code > t.maxcode[l] {
            l += 1;
            if l > 16 { self.short = true; return 0; }
            code = ((self.acc >> (self.cnt - l as i32)) & ((1u32 << l) - 1)) as i32;
        }
        self.cnt -= l as i32;
        t.vals[((t.valptr[l] + code - t.mincode[l]) & 255) as usize] as i32
    }
    fn restart(&mut self) { self.acc = 0; self.cnt = 0; self.marker = false; self.pos = skip_to_rst(self.d, self.pos); }   // リスタートの印の後から読み直す
}
#[inline]
fn extend(v: i32, s: i32) -> i32 { if s != 0 && v < (1 << (s - 1)) { v - (1 << s) + 1 } else { v } }   // s ビットの値を符号つきにする (JPEG の差分の決まり: 上位ビットが 0 なら負)

struct Arith<'a> { d: &'a [u8], pos: usize, c: i32, a: i32, ct: i32, unread: i32, marker_pos: usize, fake: bool }   // 算術符号の読み手 (libjpeg の jdarith と同じ)。c・a・ct = 符号の状態、unread = 読んでしまった印 (0 なら無い)、 marker_pos = その印の位置、fake = データの終わりの後に EOI (0xFF 0xD9) を出し続けるための切り替え
impl<'a> Arith<'a> {
    fn get(&mut self) -> i32 {   // 1 バイト読む。データが尽きたら 0xFF・0xD9 を交互に返す
        if self.pos < self.d.len() { let v = self.d[self.pos]; self.pos += 1; return v as i32; }
        self.fake = !self.fake;
        if self.fake { 0xFF } else { 0xD9 }
    }
    fn reset(&mut self) { self.c = 0; self.a = 0; self.ct = -16; }   // 算術符号の状態を初めに戻す
    fn decode(&mut self, st: &mut [u8], i: usize) -> i32 {   // st[i] の状態で 1 ビットを読む (libjpeg の arith_decode)
        while self.a < 0x8000 {   // a が 0x8000 を下回る間は正規化する: 足りなければ 1 バイト読み足す (印の 0xFF は 0 として扱い、印を覚える)
            self.ct -= 1;
            if self.ct < 0 {
                let mut data;
                if self.unread != 0 { data = 0; } else {
                    let at = self.pos;
                    data = self.get();
                    if data == 0xFF {
                        loop { data = self.get(); if data != 0xFF { break; } }
                        if data == 0 { data = 0xFF; } else { self.unread = data; self.marker_pos = at; data = 0; }
                    }
                }
                self.c = self.c.wrapping_shl(8) | data;
                self.ct += 8;
                if self.ct < 0 { self.ct += 1; if self.ct == 0 { self.a = 0x8000; } }
            }
            self.a = self.a.wrapping_shl(1);
        }
        let mut sv = st[i] as i32;   // 確率の表を引き、大きい方・小さい方のどちらの区間かで値と次の状態を決める (条件つきの入れ替えも含む)
        let mut qe = ARITAB[(sv & 0x7F) as usize];
        let nl = qe & 0xFF; qe >>= 8;
        let nm = qe & 0xFF; qe >>= 8;
        let mut temp = self.a.wrapping_sub(qe);
        self.a = temp;
        temp = temp.wrapping_shl(self.ct as u32);
        if self.c >= temp {
            self.c = self.c.wrapping_sub(temp);
            if self.a < qe { self.a = qe; st[i] = ((sv & 0x80) ^ nm) as u8; }
            else { self.a = qe; st[i] = ((sv & 0x80) ^ nl) as u8; sv ^= 0x80; }
        } else if self.a < 0x8000 {
            if self.a < qe { st[i] = ((sv & 0x80) ^ nl) as u8; sv ^= 0x80; }
            else { st[i] = ((sv & 0x80) ^ nm) as u8; }
        }
        sv >> 7
    }
    fn restart(&mut self) {   // リスタート: 読んでしまった印が RST なら捨て、まだならリスタートの印の後へ進む。状態を初めに戻す
        if (0xD0..=0xD7).contains(&self.unread) { self.unread = 0; }
        else if self.unread == 0 { self.pos = skip_to_rst(self.d, self.pos); }
        self.reset();
    }
    fn end(&self) -> usize { if self.unread != 0 { self.marker_pos } else { self.pos } }   // 走査の終わりの位置 (読んでしまった印があればその位置)
}

/// 8 ビット以下は u8、それより上は u16 の並び (JS の Uint8Array・Uint16Array)
enum Plane { B(Vec<u8>), W(Vec<u16>) }
impl Plane {
    fn new(prec: u32, n: usize) -> Plane { if prec > 8 { Plane::W(vec![0; n]) } else { Plane::B(vec![0; n]) } }   // 精度 prec が 8 を超えれば 16 ビット、そうでなければ 8 ビットの面を n 個分作る
    #[inline] fn get(&self, i: usize) -> i32 { match self { Plane::B(v) => v[i] as i32, Plane::W(v) => v[i] as i32 } }
    #[inline] fn set(&mut self, i: usize, x: i32) { match self { Plane::B(v) => v[i] = x as u8, Plane::W(v) => v[i] = x as u16 } }
}

struct Comp {   // 成分。id・h・v・tq = SOF の番号・間引き・量子化表の番号、quant = 使う量子化表 (初めの走査で決める)、 dw・dh = 成分の幅・高さ、wib・hib = その中のブロックの数、bw・bh = MCU で埋めたブロックの数、coef = 係数 (ブロックごとに 64 個)、 row_base = 流し読みのときの今の MCU の行の始め、plane = 画素、pw = 画素の 1 行の長さ、diff = 可逆の差分、dc_tbl・ac_tbl = 走査で使う表
    id: u8, h: usize, v: usize, tq: usize, quant: Option<[i32; 64]>,
    dw: usize, dh: usize, wib: usize, hib: usize, bw: usize, bh: usize,
    coef: Vec<i16>, row_base: usize, plane: Plane, pw: usize, diff: Vec<i32>, dc_tbl: usize, ac_tbl: usize,
}
impl Comp {
    // 係数の読み書き (JS の Int16Array と同じく、範囲の外の読みは「無い」、書きは捨てる)
    #[inline] fn cg(&self, i: usize) -> Option<i32> { self.coef.get(i).map(|&v| v as i32) }
    #[inline] fn cs(&mut self, i: usize, v: i32) { if let Some(x) = self.coef.get_mut(i) { *x = v as i16; } }
}

struct Frame { prec: u32, w: usize, h: usize, comps: Vec<Comp>, max_h: usize, max_v: usize, mcus_x: usize, mcus_y: usize, progressive: bool, arith: bool, lossless: bool }   // フレーム (SOF)。mcus_x・mcus_y = MCU の数、progressive・arith・lossless = 方式

const MSG: &str = "JPEG を読めませんでした (";   // 知らせの文の頭

struct Out { w: usize, h: usize, nc: usize, prec: u32, maxval: i32, space: u8, data: Plane, warnings: Vec<String> }   // 復号の結果。maxval = 画素の最大値、space = 0 灰・1 RGB・2 CMYK

fn decode(d: &[u8], max_pixels: f64) -> R<Out> {   // JPEG 全体を読む: 印を順に読み、表 (DQT・DHT・DAC・DRI)・SOF・走査 (SOS) を処理する
    if d.len() < 4 || d[0] != 0xFF || d[1] != 0xD8 { return bad("JPEG の先頭の印がありません"); }
    let mut warnings: Vec<String> = Vec::new();
    let mut quant: [Option<[i32; 64]>; 4] = [None; 4];
    let mut dc_h: [Option<Huff>; 4] = [None, None, None, None];
    let mut ac_h: [Option<Huff>; 4] = [None, None, None, None];
    let mut arith_l = [0u8; 16]; let mut arith_u = [1u8; 16]; let mut arith_k = [5u8; 16];
    let (mut ri, mut jfif, mut adobe) = (0usize, false, -1i32);
    let mut frame: Option<Frame> = None;
    let (mut scans, mut streamed) = (0usize, false);
    let mut p = 2usize;
    let u16at = |o: usize| -> R<usize> { if o + 1 < d.len() { Ok(((d[o] as usize) << 8) | d[o + 1] as usize) } else { bad("印の途中で終わっています") } };

    loop {   // 印を 1 つ読んで処理する。Ok(true) で終わり (EOI か、データの終わり)
        let step: R<bool> = (|| -> R<bool> {
            while p < d.len() && d[p] != 0xFF { p += 1; }
            while p < d.len() && d[p] == 0xFF { p += 1; }
            if p >= d.len() { warnings.push("EOI の前で終わっています".into()); return Ok(true); }
            let m = d[p]; p += 1;
            if m == 0xD9 { return Ok(true); }
            if m == 0xD8 || m == 0x01 || (0xD0..=0xD7).contains(&m) { return Ok(false); }
            let len = u16at(p)?; let seg = p + 2; let end = p + len;
            if len < 2 || end > d.len() { return bad("印の長さが壊れています"); }
            p = end;
            match m {
                0xDB => {   // DQT: 量子化表 (8 ビットか 16 ビット、ジグザグの順) を 4 つまで
                    let mut o = seg;
                    while o < end {
                        let pq = d[o] >> 4; let tq = (d[o] & 15) as usize; o += 1;
                        if tq > 3 { return bad("量子化表の番号が壊れています"); }
                        let mut q = [0i32; 64];
                        for i in 0..64 {
                            if o + (if pq != 0 { 1 } else { 0 }) >= end { return bad("量子化表が短すぎます"); }
                            q[NATURAL[i] as usize] = if pq != 0 { ((d[o] as i32) << 8) | d[o + 1] as i32 } else { d[o] as i32 };
                            o += if pq != 0 { 2 } else { 1 };
                        }
                        quant[tq] = Some(q);
                    }
                }
                0xC4 => {   // DHT: ハフマンの表 (DC・AC それぞれ 4 つまで)
                    let mut o = seg;
                    while o < end {
                        let tc = d[o] >> 4; let th = (d[o] & 15) as usize; o += 1;
                        if th > 3 || tc > 1 || o + 16 > end { return bad("ハフマンの表が壊れています"); }
                        let mut counts = [0u8; 17]; let mut n = 0usize;
                        for i in 1..=16 { counts[i] = d[o + i - 1]; n += counts[i] as usize; }
                        o += 16;
                        if n > 256 || o + n > end { return bad("ハフマンの表が壊れています"); }
                        let mut vals = [0u8; 256]; vals[..n].copy_from_slice(&d[o..o + n]); o += n;
                        let hf = build_huff(&counts, vals)?;
                        if tc != 0 { ac_h[th] = Some(hf); } else { dc_h[th] = Some(hf); }
                    }
                }
                0xCC => {   // DAC: 算術符号の条件 (DC は L・U、AC は K)
                    let mut o = seg;
                    while o + 1 < end {
                        let tc = d[o] >> 4; let tb = (d[o] & 15) as usize; let v = d[o + 1];
                        if tc != 0 { if !(1..=63).contains(&v) { return bad("算術符号の条件が壊れています"); } arith_k[tb] = v; }
                        else { arith_l[tb] = v & 15; arith_u[tb] = v >> 4; if arith_l[tb] > arith_u[tb] { return bad("算術符号の条件が壊れています"); } }
                        o += 2;
                    }
                }
                0xDD => { ri = u16at(seg)?; }
                0xE0 => { if len >= 14 && &d[seg..seg + 5] == b"JFIF\0" { jfif = true; } }
                0xEE => { if len >= 14 && &d[seg..seg + 5] == b"Adobe" { adobe = d[seg + 11] as i32; } }
                0xDA => {   // SOS: 走査の見出しを確かめ、走査を読む。終わった位置から次の印を探す
                    let Some(f) = frame.as_mut() else { return bad("SOF の前に走査があります"); };
                    // 【修正 0.1611】長さが 2 (中身なし) の走査の見出しで、ファイルの終わりの外を読んで止まっていた
                    if len < 3 { return bad("走査の見出しが壊れています"); }
                    let ns = d[seg] as usize;
                    if !(1..=4).contains(&ns) || len < 6 + 2 * ns { return bad("走査の見出しが壊れています"); }
                    let mut sc: Vec<usize> = Vec::new();
                    for i in 0..ns {
                        let id = d[seg + 1 + 2 * i]; let t = d[seg + 2 + 2 * i];
                        let Some(ci) = (0..f.comps.len()).find(|&x| f.comps[x].id == id && !sc.contains(&x)) else { return bad("走査の成分が見つかりません"); };
                        f.comps[ci].dc_tbl = (t >> 4) as usize; f.comps[ci].ac_tbl = (t & 15) as usize;
                        if f.comps[ci].dc_tbl > 3 || f.comps[ci].ac_tbl > 3 { return bad("走査の表の番号が壊れています"); }
                        sc.push(ci);
                    }
                    let o = seg + 1 + 2 * ns;
                    let (ss, se, ah, al) = (d[o] as i32, d[o + 1] as i32, (d[o + 2] >> 4) as i32, (d[o + 2] & 15) as i32);
                    let mut blocks = 0; for &c in &sc { blocks += if ns == 1 { 1 } else { f.comps[c].h * f.comps[c].v }; }
                    if blocks > 10 { return bad("MCU のブロックが多すぎます"); }
                    if !f.lossless { for &c in &sc { if f.comps[c].quant.is_none() { match quant[f.comps[c].tq] { Some(q) => f.comps[c].quant = Some(q), None => return bad("量子化表がありません") } } } }
                    if !f.arith && (f.lossless || !f.progressive || (ss == 0 && ah == 0)) {
                        for &c in &sc { if let Some(t) = &dc_h[f.comps[c].dc_tbl] && t.max_sym > (if f.lossless { 16 } else { 15 }) { return bad("ハフマンの表が壊れています"); } }
                    }
                    let stream = scans == 0 && !f.progressive && !f.lossless && sc.len() == f.comps.len();   // 1 回の走査で全部の成分を読む順次の JPEG は、MCU の行ごとに逆 DCT して係数を捨てる (流し読み。係数の置き場が小さくて済む)
                    if scans == 0 {
                        streamed = stream;
                        let single = sc.len() == 1;
                        if !f.lossless { for c in f.comps.iter_mut() { let n = (if stream { (if single { 1 } else { c.v }) * c.bw } else { c.bw * c.bh }) * 64; c.coef = vec![0; n]; } }
                    }
                    scans += 1;
                    if scans > 1000 { warnings.push("走査が多すぎるので、途中までを描いています".to_string()); return Ok(true); }   // 走査を何千も並べた細工で固まらない
                    let end_pos = if f.lossless { scan_lossless(d, f, &sc, ss, al, end, ri, &dc_h, &mut warnings)? } else {
                        scan_dct(d, f, &sc, ss, se, ah, al, end, stream, ri, &dc_h, &ac_h, &arith_l, &arith_u, &arith_k, &mut warnings)?
                    };
                    p = end_pos;
                }
                _ => {
                    if (0xC0..=0xCF).contains(&m) && m != 0xC4 && m != 0xC8 && m != 0xCC {   // SOF: 方式・大きさ・成分を読み、成分ごとの大きさと置き場を決める (C4 = DHT、C8 = 予約、CC = DAC は SOF でない)
                        if frame.is_some() { return bad("SOF が 2 つあります"); }
                        let sof = m - 0xC0;
                        if sof == 11 { return bad("算術符号の可逆 JPEG には対応していません"); }
                        if (5..=7).contains(&sof) || sof >= 13 { return bad("階層 JPEG には対応していません"); }
                        // 【修正 0.1611】長さが 8 より短い SOF で、ファイルの終わりの外を読んで止まっていた
                        if len < 8 { return bad("SOF が短すぎます"); }
                        let prec = d[seg] as u32; let hh = u16at(seg + 1)?; let ww = u16at(seg + 3)?; let nc = d[seg + 5] as usize;
                        let lossless = sof == 3;
                        if if lossless { !(2..=16).contains(&prec) } else { prec != 8 && prec != 12 } { return Err(format!("{prec} ビットの JPEG には対応していません")); }
                        if ww == 0 || hh == 0 { return bad("大きさが 0 です (DNL には対応していません)"); }
                        if (ww * hh) as f64 > max_pixels { return Err(format!("画像が大きすぎます ({ww}×{hh})")); }
                        if nc != 1 && nc != 3 && nc != 4 { return Err(format!("{nc} 成分の JPEG には対応していません")); }
                        if len < 8 + 3 * nc { return bad("SOF が短すぎます"); }
                        let mut comps: Vec<Comp> = Vec::new();
                        let (mut max_h, mut max_v) = (1usize, 1usize);
                        for i in 0..nc {
                            let o = seg + 6 + 3 * i; let h = (d[o + 1] >> 4) as usize; let v = (d[o + 1] & 15) as usize;
                            if !(1..=4).contains(&h) || !(1..=4).contains(&v) { return bad("間引きの値が壊れています"); }
                            max_h = max_h.max(h); max_v = max_v.max(v);
                            comps.push(Comp { id: d[o], h, v, tq: (d[o + 2] & 3) as usize, quant: None, dw: 0, dh: 0, wib: 0, hib: 0, bw: 0, bh: 0, coef: Vec::new(), row_base: 0, plane: Plane::B(Vec::new()), pw: 0, diff: Vec::new(), dc_tbl: 0, ac_tbl: 0 });
                        }
                        let bs = if lossless { 1 } else { 8 };
                        let mcus_x = ww.div_ceil(max_h * bs); let mcus_y = hh.div_ceil(max_v * bs);
                        for c in comps.iter_mut() {
                            if max_h % c.h != 0 || max_v % c.v != 0 { return bad("間引きの比が整数ではありません"); }
                            c.dw = (ww * c.h).div_ceil(max_h); c.dh = (hh * c.v).div_ceil(max_v);
                            c.wib = c.dw.div_ceil(bs); c.hib = c.dh.div_ceil(bs);
                            c.bw = mcus_x * c.h; c.bh = mcus_y * c.v;
                            c.pw = c.bw * bs;
                            c.plane = Plane::new(prec, c.pw * c.bh * bs);
                            if lossless { c.diff = vec![0; c.pw * c.bh]; }
                        }
                        frame = Some(Frame { prec, w: ww, h: hh, comps, max_h, max_v, mcus_x, mcus_y, progressive: sof == 2 || sof == 10, arith: sof >= 9, lossless });
                    }
                }
            }
            Ok(false)
        })();
        match step {
            Ok(true) => break,
            Ok(false) => {}
            Err(why) => {   // 1 つ目の走査を読んだ後の壊れは、そこまでの絵と知らせを返す。その前の壊れは失敗
                if scans > 0 { warnings.push(format!("途中から壊れています: {MSG}{why})。")); break; }
                return Err(why);
            }
        }
    }
    let Some(mut f) = frame else { return bad("SOF がありません"); };
    if scans == 0 { return bad("走査がありません"); }
    if !f.lossless && !streamed {   // 流し読みでなければ、全部の走査を読んだ後でまとめて逆 DCT する
        let prec = f.prec;
        for c in f.comps.iter_mut() { for by in 0..c.hib { for bx in 0..c.wib { idct(c, (by * c.bw + bx) * 64, bx * 8, by * 8, prec); } } }
    }
    Ok(output(&f, jfif, adobe, warnings))
}

struct DcState { dc_stats: Vec<Option<Vec<u8>>>, ac_stats: Vec<Option<Vec<u8>>> }   // 算術符号の文脈の表 (表の番号ごと。DC は 64、AC は 256)

#[allow(clippy::too_many_arguments)]
fn scan_dct(d: &[u8], f: &mut Frame, sc: &[usize], ss: i32, se: i32, ah: i32, al: i32, pos: usize, stream: bool, ri: usize,   // DCT (順次・プログレッシブ) の走査を 1 つ読む。ハフマン符号は jdhuff・jdphuff、算術符号は jdarith と同じ。返すのは走査の終わりの位置
            dc_h: &[Option<Huff>; 4], ac_h: &[Option<Huff>; 4], arith_l: &[u8; 16], arith_u: &[u8; 16], arith_k: &[u8; 16], warnings: &mut Vec<String>) -> R<usize> {
    if f.progressive {
        if if ss == 0 { se != 0 } else { se < ss || se > 63 || sc.len() != 1 } { return bad("プログレッシブの走査の範囲が壊れています"); }
        if (ah != 0 && ah - 1 != al) || al > 13 { return bad("プログレッシブの走査の桁が壊れています"); }
    }
    let single = sc.len() == 1;
    let (mx, my) = if single { (f.comps[sc[0]].wib, f.comps[sc[0]].hib) } else { (f.mcus_x, f.mcus_y) };
    let mut last_dc = [0i32; 4];
    let mut eobrun: i32 = 0;
    let mut huff = if f.arith { None } else { Some(Bits { d, pos, acc: 0, cnt: 0, marker: false, short: false }) };
    let mut ar = if f.arith { Some(Arith { d, pos, c: 0, a: 0, ct: -16, unread: 0, marker_pos: 0, fake: false }) } else { None };
    let mut st = DcState { dc_stats: vec![None, None, None, None], ac_stats: vec![None, None, None, None] };
    let mut dc_ctx = [0i32; 4];
    let mut fixed_bin = [113u8];
    let progressive = f.progressive;
    let reset_stats = |start: bool, st: &mut DcState, last_dc: &mut [i32; 4], dc_ctx: &mut [i32; 4], comps: &Vec<Comp>| {   // 算術符号の文脈を初めに戻す (走査の初めとリスタートの後)
        for &c in sc {
            if !progressive || (ss == 0 && ah == 0) { st.dc_stats[comps[c].dc_tbl].get_or_insert_with(|| vec![0; 64]).fill(0); }
            if !progressive || ss != 0 { st.ac_stats[comps[c].ac_tbl].get_or_insert_with(|| vec![0; 256]).fill(0); }
        }
        if start || !progressive || (ss == 0 && ah == 0) { *last_dc = [0; 4]; *dc_ctx = [0; 4]; }
    };
    if ar.is_some() { reset_stats(true, &mut st, &mut last_dc, &mut dc_ctx, &f.comps); }
    else {
        for &c in sc {
            // 【修正 0.1611】順次の JPEG は Ah の値によらず DC の表を使う (0.1610 までは Ah が 0 でないと表の有無を見ず、表の無い番号で止まった)
            if (!progressive || (ss == 0 && ah == 0)) && dc_h[f.comps[c].dc_tbl].is_none() { return bad("ハフマンの表がありません"); }
            if (!progressive || ss > 0) && ac_h[f.comps[c].ac_tbl].is_none() { return bad("ハフマンの表がありません"); }
        }
    }
    let mut ar_bad = false;
    let p1: i32 = 1 << al; let m1: i32 = (-1i32).wrapping_shl(al as u32);   // p1・m1 = プログレッシブの精度を上げる走査で足す 1・-1 (Al ビットずらしたもの)
    let mut left = ri;
    let prec = f.prec;
    for y in 0..my {
        if stream { for &c in sc { let cc = &mut f.comps[c]; cc.row_base = if single { y } else { y * cc.v }; cc.coef.fill(0); } }
        for x in 0..mx {
            if ri != 0 {   // リスタートの間隔ごとに読み直す (DC の前の値・EOB の続く数も初めに戻す)
                if left == 0 {
                    if let Some(h) = huff.as_mut() { h.restart(); last_dc = [0; 4]; eobrun = 0; }
                    else { ar.as_mut().unwrap().restart(); reset_stats(false, &mut st, &mut last_dc, &mut dc_ctx, &f.comps); ar_bad = false; }
                    left = ri;
                }
                left -= 1;
            }
            let mut do_block = |ci: usize, cidx: usize, off: usize, comps: &mut Vec<Comp>| {   // ブロック 1 つを読む。ci = 走査の中の成分の番号、cidx = フレームの成分の番号、off = 係数の位置
                let c = &mut comps[cidx];
                if let Some(h) = huff.as_mut() {
                    if !progressive {   // 順次: DC (前の値との差) と AC (0 の続く数 r と桁数 s。0xF0 = 0 が 16 個、0x00 = ブロックの終わり)
                        let s = h.decode(dc_h[c.dc_tbl].as_ref().unwrap());
                        let diff = if s != 0 { extend(h.bits(s as u32), s) } else { 0 };
                        last_dc[ci] = last_dc[ci].wrapping_add(diff);
                        c.cs(off, last_dc[ci]);
                        let ac = ac_h[c.ac_tbl].as_ref().unwrap();
                        let mut k = 1i32;
                        while k < 64 {
                            let rs = h.decode(ac); let r = rs >> 4; let s2 = rs & 15;
                            if s2 != 0 { k += r; let v = extend(h.bits(s2 as u32), s2); c.cs(off + NATURAL[k as usize] as usize, v); }
                            else { if r != 15 { break; } k += 15; }
                            k += 1;
                        }
                    } else if ss == 0 {   // プログレッシブの DC: 初めの走査は値を Al ビットずらして置き、精度を上げる走査は 1 ビット足す
                        if ah == 0 {
                            let s = h.decode(dc_h[c.dc_tbl].as_ref().unwrap());
                            let diff = if s != 0 { extend(h.bits(s as u32), s) } else { 0 };
                            last_dc[ci] = last_dc[ci].wrapping_add(diff);
                            c.cs(off, last_dc[ci].wrapping_shl(al as u32));
                        } else if h.bit() != 0 && let Some(v) = c.cg(off) { c.cs(off, v | p1); }
                    } else if ah == 0 {   // プログレッシブの AC の初めの走査: EOBRUN (ブロックの終わりが続く数) の間は何もしない
                        if eobrun > 0 { eobrun -= 1; return; }
                        let ac = ac_h[c.ac_tbl].as_ref().unwrap();
                        let mut k = ss;
                        while k <= se {
                            let rs = h.decode(ac); let r = rs >> 4; let s = rs & 15;
                            if s != 0 { k += r; let v = extend(h.bits(s as u32), s); c.cs(off + NATURAL[k as usize] as usize, v.wrapping_mul(1 << al)); }
                            else if r == 15 { k += 15; }
                            else { eobrun = 1 << r; if r != 0 { eobrun += h.bits(r as u32); } eobrun -= 1; break; }
                            k += 1;
                        }
                    } else {   // プログレッシブの AC の精度を上げる走査 (jdphuff の decode_mcu_AC_refine): 0 でない係数には 1 ビットずつ足し、新しい係数を置く
                        let mut k = ss;
                        let ac = ac_h[c.ac_tbl].as_ref().unwrap();
                        if eobrun == 0 {
                            while k <= se {
                                let rs = h.decode(ac);
                                let mut r = rs >> 4; let mut s = rs & 15;
                                if s != 0 { s = if h.bit() != 0 { p1 } else { m1 }; }
                                else if r != 15 { eobrun = 1 << r; if r != 0 { eobrun += h.bits(r as u32); } break; }
                                loop {
                                    let at = off + NATURAL[k as usize] as usize;
                                    let cur = c.cg(at);
                                    if cur != Some(0) {
                                        // JS: undefined !== 0 も真。(undefined & p1) === 0 も真で、書いても捨てられる
                                        if h.bit() != 0 && (cur.unwrap_or(0) & p1) == 0 && let Some(v) = cur { c.cs(at, v + if v >= 0 { p1 } else { m1 }); }
                                    } else { r -= 1; if r < 0 { break; } }
                                    k += 1;
                                    if k > se { break; }
                                }
                                if s != 0 { c.cs(off + NATURAL[k as usize] as usize, s); }
                                k += 1;
                            }
                        }
                        if eobrun > 0 {
                            while k <= se {
                                let at = off + NATURAL[k as usize] as usize;
                                let cur = c.cg(at);
                                if cur != Some(0) && h.bit() != 0 && (cur.unwrap_or(0) & p1) == 0 && let Some(v) = cur { c.cs(at, v + if v >= 0 { p1 } else { m1 }); }
                                k += 1;
                            }
                            eobrun -= 1;
                        }
                    }
                    return;
                }
                let a = ar.as_mut().unwrap();   // 算術符号
                if ar_bad { return; }
                let dc_decode = |a: &mut Arith, st: &mut DcState, dc_ctx: &mut [i32; 4], last_dc: &mut [i32; 4], tbl: usize| -> bool {   // DC の差分を読む (jdarith の decode_mcu_DC_first と同じ文脈の選び方)
                    let s_tab = st.dc_stats[tbl].as_mut().unwrap();
                    let mut stt = dc_ctx[ci] as usize;
                    if a.decode(s_tab, stt) == 0 { dc_ctx[ci] = 0; return true; }
                    let sign = a.decode(s_tab, stt + 1);
                    stt += 2 + sign as usize;
                    let mut m = a.decode(s_tab, stt);
                    if m != 0 {
                        stt = 20;
                        while a.decode(s_tab, stt) != 0 { m <<= 1; if m == 0x8000 { return false; } stt += 1; }
                    }
                    if m < (1 << arith_l[tbl]) >> 1 { dc_ctx[ci] = 0; }
                    else if m > (1 << arith_u[tbl]) >> 1 { dc_ctx[ci] = 12 + sign * 4; }
                    else { dc_ctx[ci] = 4 + sign * 4; }
                    let mut v = m;
                    stt += 14;
                    loop { m >>= 1; if m == 0 { break; } if a.decode(s_tab, stt) != 0 { v |= m; } }
                    v += 1; if sign != 0 { v = -v; }
                    last_dc[ci] = (last_dc[ci] + v) & 0xFFFF;
                    true
                };
                let ac_decode = |a: &mut Arith, st: &mut DcState, fixed: &mut [u8; 1], c: &mut Comp, k0: i32, k1: i32| -> bool {   // AC を k0〜k1 まで読む (jdarith の decode_mcu_AC_first と同じ)
                    let tbl = c.ac_tbl;
                    let s_tab = st.ac_stats[tbl].as_mut().unwrap();
                    let mut k = k0;
                    while k <= k1 {
                        let mut stt = (3 * (k - 1)) as usize;
                        if a.decode(s_tab, stt) != 0 { break; }
                        while a.decode(s_tab, stt + 1) == 0 { stt += 3; k += 1; if k > k1 { return false; } }
                        let sign = a.decode(fixed, 0);
                        stt += 2;
                        let mut m = a.decode(s_tab, stt);
                        if m != 0 && a.decode(s_tab, stt) != 0 {
                            m <<= 1;
                            stt = if k <= arith_k[tbl] as i32 { 189 } else { 217 };
                            while a.decode(s_tab, stt) != 0 { m <<= 1; if m == 0x8000 { return false; } stt += 1; }
                        }
                        let mut v = m;
                        stt += 14;
                        loop { m >>= 1; if m == 0 { break; } if a.decode(s_tab, stt) != 0 { v |= m; } }
                        v += 1; if sign != 0 { v = -v; }
                        c.cs(off + NATURAL[k as usize] as usize, v.wrapping_mul(1 << al));
                        k += 1;
                    }
                    true
                };
                let dt = c.dc_tbl;
                if !progressive {
                    if !dc_decode(a, &mut st, &mut dc_ctx, &mut last_dc, dt) { ar_bad = true; return; }
                    c.cs(off, last_dc[ci]);
                    if !ac_decode(a, &mut st, &mut fixed_bin, c, 1, 63) { ar_bad = true; }
                } else if ss == 0 {
                    if ah == 0 { if !dc_decode(a, &mut st, &mut dc_ctx, &mut last_dc, dt) { ar_bad = true; return; } c.cs(off, last_dc[ci].wrapping_shl(al as u32)); }
                    else if a.decode(&mut fixed_bin, 0) != 0 && let Some(v) = c.cg(off) { c.cs(off, v | p1); }
                } else if ah == 0 {
                    if !ac_decode(a, &mut st, &mut fixed_bin, c, ss, se) { ar_bad = true; }
                } else {   // プログレッシブの AC の精度を上げる走査 (jdarith の decode_mcu_AC_refine)。kex = 前の走査で 0 でなかった最後の位置
                    let s_tab = st.ac_stats[c.ac_tbl].as_mut().unwrap();
                    let mut kex = se;
                    while kex > 0 { if c.cg(off + NATURAL[kex as usize] as usize).unwrap_or(0) != 0 { break; } kex -= 1; }
                    let mut k = ss;
                    while k <= se {
                        let mut stt = (3 * (k - 1)) as usize;
                        if k > kex && a.decode(s_tab, stt) != 0 { break; }
                        loop {
                            let at = off + NATURAL[k as usize] as usize;
                            let cur = c.cg(at).unwrap_or(0);
                            if cur != 0 { if a.decode(s_tab, stt + 2) != 0 { c.cs(at, cur + if cur < 0 { m1 } else { p1 }); } break; }
                            if a.decode(s_tab, stt + 1) != 0 { let v = if a.decode(&mut fixed_bin, 0) != 0 { m1 } else { p1 }; c.cs(at, v); break; }
                            stt += 3; k += 1;
                            if k > se { ar_bad = true; return; }
                        }
                        k += 1;
                    }
                }
            };
            if single {   // 1 成分の走査はブロックごと、複数の成分の走査は MCU ごと (成分ごとに h × v のブロック)
                let c = sc[0]; let off = ((y - f.comps[c].row_base) * f.comps[c].bw + x) * 64;
                do_block(0, c, off, &mut f.comps);
            } else {
                for (ci, &c) in sc.iter().enumerate() {
                    let (cv, chh, bw, rb) = (f.comps[c].v, f.comps[c].h, f.comps[c].bw, f.comps[c].row_base);
                    for yy in 0..cv { for xx in 0..chh {
                        let off = ((y * cv + yy - rb) * bw + x * chh + xx) * 64;
                        do_block(ci, c, off, &mut f.comps);
                    } }
                }
            }
        }
        if stream {   // 流し読み: この MCU の行の逆 DCT をすぐにする
            for &c in sc {
                let cc = &mut f.comps[c];
                let rows = if single { 1 } else { cc.v };
                for r in 0..rows { let by = cc.row_base + r; if by < cc.bh { for bx in 0..cc.bw { idct(cc, (r * cc.bw + bx) * 64, bx * 8, by * 8, prec); } } }
            }
        }
    }
    if huff.as_ref().is_some_and(|h| h.short) || ar_bad { warnings.push("圧縮データが足りないか壊れています".into()); }
    Ok(match (&huff, &ar) { (Some(h), _) => h.pos, (None, Some(a)) => a.end(), _ => pos })
}

#[allow(clippy::too_many_arguments)]
fn scan_lossless(d: &[u8], f: &mut Frame, sc: &[usize], ss: i32, al: i32, pos: usize, ri: usize, dc_h: &[Option<Huff>; 4], warnings: &mut Vec<String>) -> R<usize> {   // 可逆 JPEG (SOF3) の走査を読む。差分をすべて読んでから、予測 (ss = 1〜7) で画素に戻す (jdlhuff・jdlossls と同じ)
    if !(1..=7).contains(&ss) || al >= f.prec as i32 { return bad("可逆の予測の値が壊れています"); }
    for &c in sc { if dc_h[f.comps[c].dc_tbl].is_none() { return bad("ハフマンの表がありません"); } }
    let single = sc.len() == 1;
    let (mx, my) = if single { (f.comps[sc[0]].wib, f.comps[sc[0]].hib) } else { (f.mcus_x, f.mcus_y) };
    if ri != 0 && !ri.is_multiple_of(mx) { return bad("リスタートの間隔が MCU の行の倍数ではありません"); }
    let mut huff = Bits { d, pos, acc: 0, cnt: 0, marker: false, short: false };
    let mut restart_row = vec![0u8; my];
    let mut left = if ri != 0 { ri / mx } else { 0 };
    let loss_diff = |h: &mut Bits, t: &Huff| -> i32 { let s = h.decode(t); if s == 0 { 0 } else if s == 16 { 32768 } else { extend(h.bits(s as u32), s) } };   // 差分を 1 つ読む (桁数 16 は 32768 で、続くビットは無い)
    for y in 0..my {
        if ri != 0 { if left == 0 { huff.restart(); restart_row[y] = 1; left = ri / mx; } left -= 1; }
        for x in 0..mx {
            if single { let c = &mut f.comps[sc[0]]; let t = dc_h[c.dc_tbl].as_ref().unwrap(); let pw = c.pw; c.diff[y * pw + x] = loss_diff(&mut huff, t); }
            else { for &ci in sc {
                let c = &mut f.comps[ci]; let t = dc_h[c.dc_tbl].as_ref().unwrap();
                for yy in 0..c.v { for xx in 0..c.h { let i = (y * c.v + yy) * c.pw + x * c.h + xx; c.diff[i] = loss_diff(&mut huff, t); } }
            } }
        }
    }
    if huff.short { warnings.push("圧縮データが足りないか壊れています".into()); }
    let pr = f.prec as i32; let init = 1i32 << (pr - al - 1);   // 行の初めは上の画素、リスタートの後の行と初めの行は 1 << (精度 - Al - 1) を基にする
    for &ci in sc {
        let c = &mut f.comps[ci];
        let (w, rows_per_imcu) = (c.dw, c.v);
        let mut row = vec![0i32; w]; let mut prev = vec![0i32; w];
        let mut first = true;
        for r in 0..c.dh {
            let imcu = r / rows_per_imcu;
            let mcu_row = if single { imcu * c.v } else { imcu };
            if r % rows_per_imcu == 0 {
                let from = mcu_row; let to = if single { (mcu_row + c.v).min(my) } else { mcu_row + 1 };
                for k in from..to { if k < restart_row.len() && restart_row[k] != 0 { first = true; } }
            }
            let o = r * c.pw;
            let df = &c.diff;
            if first {
                let mut ra = (df[o] + init) & 0xFFFF; row[0] = ra;
                for x in 1..w { ra = (df[o + x] + ra) & 0xFFFF; row[x] = ra; }
                first = false;
            } else {
                let (mut rb, mut rc) = (prev[0], 0i32); let mut ra = (df[o] + rb) & 0xFFFF; row[0] = ra;
                for x in 1..w {
                    rc = rb; rb = prev[x];
                    let p = match ss { 1 => ra, 2 => rb, 3 => rc, 4 => ra + rb - rc, 5 => ra + ((rb - rc) >> 1), 6 => rb + ((ra - rc) >> 1), _ => (ra + rb) >> 1 };   // 予測: 1 = 左、2 = 上、3 = 左上、4 = 左 + 上 - 左上、5・6 = その組み合わせ、7 = 左と上の平均
                    ra = (df[o + x] + p) & 0xFFFF; row[x] = ra;
                }
                let _ = rc;
            }
            for x in 0..w { c.plane.set(o + x, (row[x] << al) & 0xFFFF); }
            prev.copy_from_slice(&row);
        }
    }
    Ok(huff.pos)
}

fn range_table(prec: u32) -> Vec<i32> {   // 範囲を切り詰める表 (jdmaster の prepare_range_limit_table と同じ形)。中央の値を足し、0〜最大値に収める
    let max = (1i32 << prec) - 1; let n = max + 1; let c = n >> 1;
    (0..4 * n).map(|i| { let s = (if i >= 2 * n { i - 4 * n } else { i }) + c; s.clamp(0, max) }).collect()
}

fn idct(c: &mut Comp, off: usize, x0: usize, y0: usize, prec: u32) {   // 逆 DCT (jidctint の jpeg_idct_islow と同じ整数の計算)。1 段目は列ごと、2 段目は行ごと。結果は範囲を切り詰めて画素に書く
    let q = *c.quant.get_or_insert([0; 64]);
    let co = &c.coef; let pw = c.pw;
    let p1: u32 = if prec > 8 { 1 } else { 2 }; const CB: u32 = 13;
    let mask = ((1i32 << prec) - 1) * 4 + 3;
    thread_local! { static RT: std::cell::RefCell<[Option<std::rc::Rc<Vec<i32>>>; 17]> = const { std::cell::RefCell::new([const { None }; 17]) }; }   // 範囲の表は精度ごとに 1 つ作って使い回す
    let rt = RT.with(|t| { let mut t = t.borrow_mut(); t[prec as usize].get_or_insert_with(|| std::rc::Rc::new(range_table(prec))).clone() });   // Rc の写し (表は 1 つ)
    let d1 = CB - p1; let r1 = 1i32 << (d1 - 1); let d2 = CB + p1 + 3; let r2 = 1i32 << (d2 - 1); let d3 = p1 + 3; let r3 = 1i32 << (d3 - 1);
    let mut ws = [0i32; 64];
    let m = |a: i16, b: i32| (a as i32).wrapping_mul(b);
    for col in 0..8 {
        let i = off + col;
        if co[i + 8] == 0 && co[i + 16] == 0 && co[i + 24] == 0 && co[i + 32] == 0 && co[i + 40] == 0 && co[i + 48] == 0 && co[i + 56] == 0 {   // AC が全部 0 の列は DC だけで済ませる (libjpeg と同じ近道)
            let dc = m(co[i], q[col]).wrapping_shl(p1);
            for r in 0..8 { ws[col + 8 * r] = dc; }
            continue;
        }
        let mut z2 = m(co[i + 16], q[col + 16]); let mut z3 = m(co[i + 48], q[col + 48]);
        let mut z1 = z2.wrapping_add(z3).wrapping_mul(4433);
        let mut tmp2 = z1.wrapping_add(z3.wrapping_mul(-15137)); let mut tmp3 = z1.wrapping_add(z2.wrapping_mul(6270));
        z2 = m(co[i], q[col]); z3 = m(co[i + 32], q[col + 32]);
        let mut tmp0 = z2.wrapping_add(z3).wrapping_shl(CB); let mut tmp1 = z2.wrapping_sub(z3).wrapping_shl(CB);
        let tmp10 = tmp0.wrapping_add(tmp3); let tmp13 = tmp0.wrapping_sub(tmp3); let tmp11 = tmp1.wrapping_add(tmp2); let tmp12 = tmp1.wrapping_sub(tmp2);
        tmp0 = m(co[i + 56], q[col + 56]); tmp1 = m(co[i + 40], q[col + 40]); tmp2 = m(co[i + 24], q[col + 24]); tmp3 = m(co[i + 8], q[col + 8]);
        z1 = tmp0.wrapping_add(tmp3); z2 = tmp1.wrapping_add(tmp2); z3 = tmp0.wrapping_add(tmp2); let mut z4 = tmp1.wrapping_add(tmp3);
        let z5 = z3.wrapping_add(z4).wrapping_mul(9633);
        tmp0 = tmp0.wrapping_mul(2446); tmp1 = tmp1.wrapping_mul(16819); tmp2 = tmp2.wrapping_mul(25172); tmp3 = tmp3.wrapping_mul(12299);
        z1 = z1.wrapping_mul(-7373); z2 = z2.wrapping_mul(-20995); z3 = z3.wrapping_mul(-16069); z4 = z4.wrapping_mul(-3196);
        z3 = z3.wrapping_add(z5); z4 = z4.wrapping_add(z5);
        tmp0 = tmp0.wrapping_add(z1).wrapping_add(z3); tmp1 = tmp1.wrapping_add(z2).wrapping_add(z4); tmp2 = tmp2.wrapping_add(z2).wrapping_add(z3); tmp3 = tmp3.wrapping_add(z1).wrapping_add(z4);
        let sh = |a: i32, b: i32, s: i32| a.wrapping_add(b).wrapping_add(s) >> d1;
        let shn = |a: i32, b: i32, s: i32| a.wrapping_sub(b).wrapping_add(s) >> d1;
        ws[col] = sh(tmp10, tmp3, r1); ws[col + 56] = shn(tmp10, tmp3, r1);
        ws[col + 8] = sh(tmp11, tmp2, r1); ws[col + 48] = shn(tmp11, tmp2, r1);
        ws[col + 16] = sh(tmp12, tmp1, r1); ws[col + 40] = shn(tmp12, tmp1, r1);
        ws[col + 24] = sh(tmp13, tmp0, r1); ws[col + 32] = shn(tmp13, tmp0, r1);
    }
    let out = &mut c.plane;
    let rv = |v: i32| rt[(v & mask) as usize];
    for row in 0..8 {
        let w = row * 8; let o = (y0 + row) * pw + x0;
        if ws[w + 1] == 0 && ws[w + 2] == 0 && ws[w + 3] == 0 && ws[w + 4] == 0 && ws[w + 5] == 0 && ws[w + 6] == 0 && ws[w + 7] == 0 {
            let v = rv(ws[w].wrapping_add(r3) >> d3);
            for k in 0..8 { out.set(o + k, v); }
            continue;
        }
        let mut z2 = ws[w + 2]; let mut z3 = ws[w + 6];
        let mut z1 = z2.wrapping_add(z3).wrapping_mul(4433);
        let mut tmp2 = z1.wrapping_add(z3.wrapping_mul(-15137)); let mut tmp3 = z1.wrapping_add(z2.wrapping_mul(6270));
        let mut tmp0 = ws[w].wrapping_add(ws[w + 4]).wrapping_shl(CB); let mut tmp1 = ws[w].wrapping_sub(ws[w + 4]).wrapping_shl(CB);
        let tmp10 = tmp0.wrapping_add(tmp3); let tmp13 = tmp0.wrapping_sub(tmp3); let tmp11 = tmp1.wrapping_add(tmp2); let tmp12 = tmp1.wrapping_sub(tmp2);
        tmp0 = ws[w + 7]; tmp1 = ws[w + 5]; tmp2 = ws[w + 3]; tmp3 = ws[w + 1];
        z1 = tmp0.wrapping_add(tmp3); z2 = tmp1.wrapping_add(tmp2); z3 = tmp0.wrapping_add(tmp2); let mut z4 = tmp1.wrapping_add(tmp3);
        let z5 = z3.wrapping_add(z4).wrapping_mul(9633);
        tmp0 = tmp0.wrapping_mul(2446); tmp1 = tmp1.wrapping_mul(16819); tmp2 = tmp2.wrapping_mul(25172); tmp3 = tmp3.wrapping_mul(12299);
        z1 = z1.wrapping_mul(-7373); z2 = z2.wrapping_mul(-20995); z3 = z3.wrapping_mul(-16069); z4 = z4.wrapping_mul(-3196);
        z3 = z3.wrapping_add(z5); z4 = z4.wrapping_add(z5);
        tmp0 = tmp0.wrapping_add(z1).wrapping_add(z3); tmp1 = tmp1.wrapping_add(z2).wrapping_add(z4); tmp2 = tmp2.wrapping_add(z2).wrapping_add(z3); tmp3 = tmp3.wrapping_add(z1).wrapping_add(z4);
        let a = |x: i32, y: i32| rv(x.wrapping_add(y).wrapping_add(r2) >> d2);
        let s = |x: i32, y: i32| rv(x.wrapping_sub(y).wrapping_add(r2) >> d2);
        out.set(o, a(tmp10, tmp3)); out.set(o + 7, s(tmp10, tmp3));
        out.set(o + 1, a(tmp11, tmp2)); out.set(o + 6, s(tmp11, tmp2));
        out.set(o + 2, a(tmp12, tmp1)); out.set(o + 5, s(tmp12, tmp1));
        out.set(o + 3, a(tmp13, tmp0)); out.set(o + 4, s(tmp13, tmp0));
    }
}

const FIX: fn(f64) -> i64 = |x| (x * 65536.0 + 0.5).floor() as i64;   // libjpeg の FIX (16 ビットの固定小数点)

fn output(f: &Frame, jfif: bool, adobe: i32, warnings: Vec<String>) -> Out {   // 成分を色の空間 (灰・YCbCr・RGB・CMYK・YCCK) に合わせて画素にする。色の空間は JFIF・Adobe の印・成分の番号から決める (jdapimin と同じ)
    let (w, h, prec) = (f.w, f.h, f.prec);
    let nc = f.comps.len();
    let max = (1i32 << prec) - 1; let c0 = (max + 1) >> 1;
    // 0 gray 1 ycc 2 rgb 3 cmyk 4 ycck
    let mut space: u8 = if nc == 1 { 0 } else if nc == 3 {
        if jfif { 1 } else if adobe >= 0 { if adobe == 0 { 2 } else { 1 } } else {
            let (a, b, c) = (f.comps[0].id, f.comps[1].id, f.comps[2].id);
            if a == 1 && b == 2 && c == 3 { if f.lossless { 2 } else { 1 } } else if a == 82 && b == 71 && c == 66 { 2 } else if f.lossless { 2 } else { 1 }
        }
    } else if adobe >= 0 { if adobe == 0 { 3 } else { 4 } } else { 3 };
    if f.lossless { space = if nc == 1 { 0 } else if nc == 3 { 2 } else { 3 }; }
    let mut out = Plane::new(prec, w * h * nc);
    let fancy = !f.lossless;
    let mut rows: Vec<Vec<i32>> = f.comps.iter().map(|c| vec![0i32; c.pw.max(c.dw) * (f.max_h / c.h) + 2]).collect();
    let n = (max + 1) as usize;
    let (mut crr, mut cbb, mut crg, mut cbg) = (vec![0i32; n], vec![0i32; n], vec![0i32; n], vec![0i32; n]);   // YCbCr → RGB の表 (jdcolor の build_ycc_rgb_table と同じ)
    if space == 1 || space == 4 {
        for i in 0..n {
            let x = i as i64 - c0 as i64;
            crr[i] = (FIX(1.402) * x + 32768).div_euclid(65536) as i32;
            cbb[i] = (FIX(1.772) * x + 32768).div_euclid(65536) as i32;
            crg[i] = (-FIX(0.71414) * x) as i32;
            cbg[i] = (-FIX(0.34414) * x + 32768) as i32;
        }
    }
    let lim: Vec<i32> = (0..5 * (max + 1)).map(|i| (i - 2 * (max + 1)).clamp(0, max)).collect();   // 0〜最大値に切り詰める表 (2 × (最大値 + 1) だけ下駄を履かせて引く)
    let z = 2 * (max + 1);
    for y in 0..h {
        for ci in 0..nc { let c = &f.comps[ci]; up_row(c, f.max_h / c.h, f.max_v / c.v, y, &mut rows[ci], fancy); }
        let mut o = y * w * nc;
        match space {
            0 => { for x in 0..w { out.set(o, rows[0][x]); o += 1; } }
            2 | 3 => { for x in 0..w { for ci in 0..nc { out.set(o, rows[ci][x]); o += 1; } } }
            1 => { for x in 0..w {
                let yy = rows[0][x] + z; let cb = rows[1][x] as usize; let cr = rows[2][x] as usize;
                out.set(o, lim[(yy + crr[cr]) as usize]); out.set(o + 1, lim[(yy + ((cbg[cb].wrapping_add(crg[cr])) >> 16)) as usize]); out.set(o + 2, lim[(yy + cbb[cb]) as usize]); o += 3;
            } }
            _ => { for x in 0..w {
                let yy = rows[0][x]; let cb = rows[1][x] as usize; let cr = rows[2][x] as usize;
                out.set(o, lim[(z + max - (yy + crr[cr])) as usize]); out.set(o + 1, lim[(z + max - (yy + ((cbg[cb].wrapping_add(crg[cr])) >> 16))) as usize]);
                out.set(o + 2, lim[(z + max - (yy + cbb[cb])) as usize]); out.set(o + 3, rows[3][x]); o += 4;
            } }
        }
    }
    let cs = if space == 0 { 0 } else if nc == 4 { 2 } else { 1 };
    Out { w, h, nc, prec, maxval: max, space: cs, data: out, warnings }
}

fn up_row(c: &Comp, hx: usize, vy: usize, y: usize, row: &mut [i32], fancy: bool) {   // 成分の 1 行を間引きを戻して row に広げる。2×1・1×2・2×2 は libjpeg の fancy upsampling (三角の補間)、ほかは同じ値を並べる
    let pl = &c.plane; let pw = c.pw; let dw = c.dw;
    if hx == 1 && vy == 1 { let o = y * pw; for x in 0..dw { row[x] = pl.get(o + x); } return; }
    if hx == 2 && vy == 1 && fancy && dw > 2 {
        let o = y * pw;
        let mut v = pl.get(o);
        row[0] = v; row[1] = (v * 3 + pl.get(o + 1) + 2) >> 2;
        for x in 1..dw - 1 { v = pl.get(o + x); row[2 * x] = (v * 3 + pl.get(o + x - 1) + 1) >> 2; row[2 * x + 1] = (v * 3 + pl.get(o + x + 1) + 2) >> 2; }
        v = pl.get(o + dw - 1);
        row[2 * dw - 2] = (v * 3 + pl.get(o + dw - 2) + 1) >> 2; row[2 * dw - 1] = v;
        return;
    }
    if hx == 1 && vy == 2 && fancy {
        let r = y >> 1; let below = y & 1;
        let other = if below != 0 { (r + 1).min(c.dh - 1) } else { r.saturating_sub(1) };
        let bias = if below != 0 { 2 } else { 1 };
        let (o0, o1) = (r * pw, other * pw);
        for x in 0..dw { row[x] = (pl.get(o0 + x) * 3 + pl.get(o1 + x) + bias) >> 2; }
        return;
    }
    if hx == 2 && vy == 2 && fancy && dw > 2 {
        let r = y >> 1;
        let other = if y & 1 != 0 { (r + 1).min(c.dh - 1) } else { r.saturating_sub(1) };
        let (o0, o1) = (r * pw, other * pw);
        let mut thiss = pl.get(o0) * 3 + pl.get(o1); let mut next = pl.get(o0 + 1) * 3 + pl.get(o1 + 1);
        row[0] = (thiss * 4 + 8) >> 4; row[1] = (thiss * 3 + next + 7) >> 4;
        let mut last = thiss; thiss = next;
        for x in 1..dw - 1 {
            next = pl.get(o0 + x + 1) * 3 + pl.get(o1 + x + 1);
            row[2 * x] = (thiss * 3 + last + 8) >> 4; row[2 * x + 1] = (thiss * 3 + next + 7) >> 4;
            last = thiss; thiss = next;
        }
        row[2 * dw - 2] = (thiss * 3 + last + 8) >> 4; row[2 * dw - 1] = (thiss * 4 + 7) >> 4;
        return;
    }
    let o = (y / vy) * pw;
    for x in 0..dw * hx { row[x] = pl.get(o + x / hx); }
}

/// JPEG を復号する。0 = できた (result: 見出し 32 バイト + 知らせの UTF-8 + 画素)、1 = 読めない (result に理由の UTF-8)。
/// 見出し (u32 の LE): 幅・高さ・成分の数・精度・最大値・色 (0 灰・1 RGB・2 CMYK)・知らせのバイト数・画素のバイト数 (u16 は LE)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn jpeg_decode(data: *const u8, len: usize, max_pixels: f64) -> i32 { unsafe {
    match decode(bytes(data, len), max_pixels) {
        Ok(o) => {
            let warn = o.warnings.join("\n");
            let px: Vec<u8> = match o.data { Plane::B(v) => v, Plane::W(v) => { let mut b = Vec::with_capacity(v.len() * 2); for x in v { b.extend_from_slice(&x.to_le_bytes()); } b } };
            let mut out = Vec::with_capacity(32 + warn.len() + px.len());
            for x in [o.w as u32, o.h as u32, o.nc as u32, o.prec, o.maxval as u32, o.space as u32, warn.len() as u32, px.len() as u32] { out.extend_from_slice(&x.to_le_bytes()); }
            out.extend_from_slice(warn.as_bytes());
            out.extend_from_slice(&px);
            set_result(out);
            0
        }
        Err(why) => { set_result(why.into_bytes()); 1 }
    }
}}

/// 【追加 0.11971】復号して RGBA (8 ビット) にする。0 = できた (F64 = 幅・高さ、result = 画素)、1 = 読めない (result に理由の UTF-8)。
/// tiff = 0: 写真の予備 (jpeg-fallback.ts の to8bit・jpegToRgba、0.11951 まで)。4 成分は Adobe の反転 CMYK として、合わせた値で RGB に。
/// tiff = 1: TIFF の中の JPEG (tiff-decoder.ts の kernelJpegRgba)。4 成分は、復号の結果が CMYK か cmyk = 1 (Photometric 5) なら、インクの量のままの CMYK として
/// R = (255 − C) × (255 − K) / 255 で RGB に。どちらも 8 ビットでない値は最大値で 0〜255 に縮める
/// # Safety
/// data は len バイト
#[unsafe(no_mangle)]
pub unsafe extern "C" fn jpeg_rgba(data: *const u8, len: usize, max_pixels: f64, tiff: u32, cmyk: u32) -> i32 { unsafe {
    let o = match decode(bytes(data, len), max_pixels) { Ok(o) => o, Err(why) => { set_result(why.into_bytes()); return 1; } };
    let (n, nc, max) = (o.w * o.h, o.nc, o.maxval as u32);
    // 標本の値 → 0〜255 の表 (値は最大 16 ビット)
    let top = match &o.data { Plane::B(_) => 256, Plane::W(_) => 65536 };
    let lut: Vec<u8> = (0..top as u32).map(|v| {
        if max == 255 && (tiff != 0 || top == 256) || max == 0 { v.min(255) as u8 }
        else if tiff != 0 { js_round(v as f64 * (255.0 / max as f64)).min(255.0) as u8 }
        else { ((v * 255 + (max >> 1)) / max) as u8 }
    }).collect();
    let mut out = Vec::with_capacity(n * 4);
    match &o.data {
        Plane::B(d) => to_rgba(d.iter().map(|&v| lut[v as usize]), nc, n, tiff != 0, tiff == 0 || o.space == 2 || cmyk != 0, &mut out),
        Plane::W(d) => to_rgba(d.iter().map(|&v| lut[v as usize]), nc, n, tiff != 0, tiff == 0 || o.space == 2 || cmyk != 0, &mut out),
    }
    crate::OUT_F64 = vec![o.w as f64, o.h as f64];
    set_result(out);
    0
}}
/// nc 成分ずつの値 d を n 画素の RGBA に。ink = 4 成分の値がインクの量 (多いほど濃い)、mul = 4 成分を CMYK として合わせる
fn to_rgba(mut d: impl Iterator<Item = u8>, nc: usize, n: usize, ink: bool, mul: bool, out: &mut Vec<u8>) {
    let mut px = [0u8; 4];
    for _ in 0..n {
        for v in px.iter_mut().take(nc) { *v = d.next().unwrap_or(0); }
        let c = match nc {
            1 => [px[0]; 3],
            4 if mul => {
                let q = if ink { px.map(|v| 255 - v) } else { px };
                let m = |v: u8| ((v as u32 * q[3] as u32 * 2 + 255) / 510) as u8;   // v × K ÷ 255 の四捨五入 (ちょうど半分にはならない)
                [m(q[0]), m(q[1]), m(q[2])]
            }
            _ => [px[0], px[1], px[2]],
        };
        out.extend_from_slice(&[c[0], c[1], c[2], 255]);
    }
}
