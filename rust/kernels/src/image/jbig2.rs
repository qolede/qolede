// 【追加 0.12361】JBIG2 (ITU-T T.88 = ISO/IEC 14492) の復号。単体の .jb2・.jbig2 と、TIFF の圧縮 34715 (TIFF-FX の拡張の草案) で使う。
// 規格の節ごとに自前で書いた。数の表 (算術符号の状態・ハフマンの標準の表 B.1〜B.15) の値は jbig2dec (Artifex、AGPL-3.0-or-later) の表と突き合わせた。
// 読むもの: 一般領域 (型 0〜3・典型予測・適応画素・MMR)、補正 (refinement)、記号の辞書と文字領域 (算術・ハフマン・独自の表)、
// 模様の辞書と中間調、縞、初めは高さ・長さの分からないデータ、逐次と順不同の並び。読まないもの: 12 個の適応画素 (EXTTEMPLATE)・色の拡張。
// 絵は 1 画素 1 ビット、行はバイトに詰め、1 = 黒。壊れた所があれば、そこまでに置けた分を返す
use std::cell::Cell;
use std::collections::HashMap;
use std::rc::Rc;
use crate::image::tiff_unpack::mmr_bitmap;

type Res<T> = Result<T, &'static str>;
const CUT: &str = "JBIG2 のデータが途中で切れています";
const BAD: &str = "JBIG2 のデータが壊れています";
const LIMIT: &str = "JBIG2 の画像が大きすぎます";
pub(crate) const BUDGET: i64 = 1_200_000_000;   // 1 ページで解く画素の数の合計 (壊れた数でいつまでも終わらないことを防ぐ)
const MAX_SIDE: i64 = 1 << 24;   // 絵の 1 辺の上限

// ---- 絵 ------------------------------------------------------------------------------------------
#[derive(Clone)]
pub(crate) struct Bmp { pub w: usize, pub h: usize, pub bpl: usize, pub d: Vec<u8> }
impl Bmp {
    fn new(w: usize, h: usize, fill: bool) -> Self { let bpl = w.div_ceil(8); Bmp { w, h, bpl, d: vec![if fill { 0xFF } else { 0 }; bpl * h] } }   // 幅 w・高さ h の 1 ビットの絵を作る (fill なら黒で埋める)
    #[inline]
    fn get(&self, x: i64, y: i64) -> usize { if x < 0 || y < 0 || x >= self.w as i64 || y >= self.h as i64 { 0 } else { (self.d[y as usize * self.bpl + (x as usize >> 3)] >> (7 - (x & 7)) & 1) as usize } }   // 画素 (x, y) の値 (外は 0)
    /// 行 y を 1 画素 1 バイトに広げる。out[i] に x = i - from の画素を入れる (絵の外は 0)
    fn unpack(&self, y: i64, from: i64, out: &mut [u8]) {
        out.fill(0);
        if y < 0 || y >= self.h as i64 { return; }
        let row = &self.d[y as usize * self.bpl..(y as usize + 1) * self.bpl];
        for i in from.max(0)..(from + self.w as i64).min(out.len() as i64) { let x = (i - from) as usize; out[i as usize] = row[x >> 3] >> (7 - (x & 7)) & 1; }
    }
    fn set_row(&mut self, y: usize, px: &[u8]) { for (b, c) in self.d[y * self.bpl..(y + 1) * self.bpl].iter_mut().zip(px.chunks(8)) { *b = c.iter().fold(0, |v, &x| v << 1 | x) << (8 - c.len()); } }   // 1 行を 0・1 の画素の並びから詰める
    /// s を (x, y) に重ねる。op: 0 = OR、1 = AND、2 = XOR、3 = XNOR、4 = 置き換え
    fn put(&mut self, s: &Bmp, x: i64, y: i64, op: u8) {
        let (x0, x1) = (x.max(0), (x + s.w as i64).min(self.w as i64));
        let (y0, y1) = (y.max(0), (y + s.h as i64).min(self.h as i64));
        if x0 >= x1 || y0 >= y1 { return; }
        let (b0, b1) = ((x0 >> 3) as usize, ((x1 - 1) >> 3) as usize);
        for yy in y0..y1 {
            let src = &s.d[(yy - y) as usize * s.bpl..((yy - y) as usize + 1) * s.bpl];
            let dst = &mut self.d[yy as usize * self.bpl..(yy as usize + 1) * self.bpl];
            for (b, t) in dst.iter_mut().enumerate().take(b1 + 1).skip(b0) {
                let sx = b as i64 * 8 - x;   // このバイトの左端に来る元の画素の位置 (負もある)
                let i = sx >> 3;
                let at = |i: i64| if i >= 0 && (i as usize) < src.len() { src[i as usize] as u32 } else { 0 };
                let v = ((at(i) << 8 | at(i + 1)) >> (8 - (sx & 7))) as u8;
                let mut m = 0xFFu8;
                if b == b0 { m &= 0xFF >> (x0 & 7); }
                if b == b1 { m &= 0xFFu8 << (7 - ((x1 - 1) & 7)); }
                let r = match op { 0 => *t | v, 1 => *t & v, 2 => *t ^ v, 3 => !(*t ^ v), _ => v };
                *t = *t & !m | r & m;
            }
        }
    }
    fn cut(&self, x: i64, y: i64, w: usize, h: usize) -> Bmp { let mut o = Bmp::new(w, h, false); o.put(self, -x, -y, 4); o }   // (x, y) から w × h を切り出す
}

/// 解く画素の数の残り
struct Budget(Cell<i64>);
impl Budget {
    fn spend(&self, n: i64) -> Res<()> { let v = self.0.get().saturating_sub(n.saturating_add(16)); self.0.set(v); if v < 0 { Err(LIMIT) } else { Ok(()) } }   // 使える量を n だけ減らす (尽きたら誤り)
    fn size(&self, w: i64, h: i64) -> Res<(usize, usize)> {   // 作る絵の大きさを確かめる
        if w < 0 || h < 0 { return Err(BAD); }
        if w > MAX_SIDE || h > MAX_SIDE { return Err(LIMIT); }
        self.spend((w + 7) * h)?;
        Ok((w as usize, h as usize))
    }
}

// ---- 算術符号 (附属書 E・A) ------------------------------------------------------------------------
const QE: [(u16, u8, u8, u8); 47] = [(0x5601, 1, 1, 1), (0x3401, 2, 6, 0), (0x1801, 3, 9, 0), (0x0AC1, 4, 12, 0), (0x0521, 5, 29, 0), (0x0221, 38, 33, 0), (0x5601, 7, 6, 1), (0x5401, 8, 14, 0), (0x4801, 9, 14, 0), (0x3801, 10, 14, 0), (0x3001, 11, 17, 0), (0x2401, 12, 18, 0), (0x1C01, 13, 20, 0), (0x1601, 29, 21, 0), (0x5601, 15, 14, 1), (0x5401, 16, 14, 0), (0x5101, 17, 15, 0), (0x4801, 18, 16, 0), (0x3801, 19, 17, 0), (0x3401, 20, 18, 0), (0x3001, 21, 19, 0), (0x2801, 22, 19, 0), (0x2401, 23, 20, 0), (0x2201, 24, 21, 0), (0x1C01, 25, 22, 0), (0x1801, 26, 23, 0), (0x1601, 27, 24, 0), (0x1401, 28, 25, 0), (0x1201, 29, 26, 0), (0x1101, 30, 27, 0), (0x0AC1, 31, 28, 0), (0x09C1, 32, 29, 0), (0x08A1, 33, 30, 0), (0x0521, 34, 31, 0), (0x0441, 35, 32, 0), (0x02A1, 36, 33, 0), (0x0221, 37, 34, 0), (0x0141, 38, 35, 0), (0x0111, 39, 36, 0), (0x0085, 40, 37, 0), (0x0049, 41, 38, 0), (0x0025, 42, 39, 0), (0x0015, 43, 40, 0), (0x0009, 44, 41, 0), (0x0005, 45, 42, 0), (0x0001, 45, 43, 0), (0x5601, 46, 46, 0)];   // (Qe, 当たりの次, 外れの次, 入れ替え)

struct Mq<'a> { d: &'a [u8], p: usize, c: u32, a: u32, ct: u32 }   // MQ 符号の算術復号器 (附属書 E)
impl<'a> Mq<'a> {
    fn new(d: &'a [u8]) -> Self {   // 復号器の始め方 (INITDEC)
        let mut s = Mq { d, p: 0, c: 0, a: 0x8000, ct: 0 };
        s.c = s.at(0) << 16;
        s.byte_in();
        s.c <<= 7;
        s.ct -= 7;
        s
    }
    #[inline]
    fn at(&self, i: usize) -> u32 { if i < self.d.len() { self.d[i] as u32 } else { 0xFF } }   // 終わりの後ろは 1 が続くとみなす
    fn byte_in(&mut self) {   // 次のバイトを取り込む (BYTEIN。0xFF の後ろは詰め物か印かを見分ける)
        let n = self.at(self.p + 1);
        if self.at(self.p) == 0xFF {
            if n > 0x8F { self.c += 0xFF00; self.ct = 8; } else { self.p += 1; self.c += n << 9; self.ct = 7; }
        } else { self.p += 1; self.c += n << 8; self.ct = 8; }
    }
    #[inline]
    fn bit(&mut self, cx: &mut u8) -> u8 {   // cx = 状態 << 1 | よく出る方の値
        let (qe, nm, nl, sw) = QE[(*cx >> 1) as usize];
        let qe = qe as u32;
        let mps = *cx & 1;
        self.a -= qe;
        let hit = if self.c >> 16 < qe {
            let hit = self.a < qe;
            self.a = qe;
            hit
        } else {
            self.c -= qe << 16;
            if self.a & 0x8000 != 0 { return mps; }
            self.a >= qe
        };
        let v = if hit { *cx = nm << 1 | mps; mps } else { *cx = nl << 1 | (mps ^ sw); 1 - mps };
        loop {
            if self.ct == 0 { self.byte_in(); }
            self.a <<= 1;
            self.c <<= 1;
            self.ct -= 1;
            if self.a & 0x8000 != 0 { return v; }
        }
    }
    fn int(&mut self, cx: &mut [u8; 512]) -> Option<i64> {   // 整数を 1 つ読む (A.2)。None = OOB
        let mut prev = 1usize;
        let mut b = |s: &mut Self| { let v = s.bit(&mut cx[prev]) as usize; prev = if prev < 256 { prev << 1 | v } else { (prev << 1 | v) & 511 | 256 }; v as i64 };
        let neg = b(self) != 0;
        let mut k = 0;
        while k < 5 && b(self) != 0 { k += 1; }
        let (n, off) = [(2, 0), (4, 4), (6, 20), (8, 84), (12, 340), (32, 4436)][k];
        let v = (0..n).fold(0i64, |v, _| v << 1 | b(self)) + off;
        if !neg { Some(v) } else if v > 0 { Some(-v) } else { None }
    }
    fn id(&mut self, cx: &mut [u8], len: u32) -> usize {   // 記号の番号 (A.3)
        let mut prev = 1usize;
        for _ in 0..len { prev = prev << 1 | self.bit(&mut cx[prev]) as usize; }
        prev - (1 << len)
    }
}

// ---- ハフマン符号 (附属書 B) ------------------------------------------------------------------------
struct Bits<'a> { d: &'a [u8], p: usize }   // p = ビットの位置
impl<'a> Bits<'a> {
    fn read(&mut self, n: u32) -> Res<i64> {   // n ビットを読む
        if self.p + n as usize > self.d.len() * 8 { return Err(CUT); }
        let mut v = 0i64;
        for _ in 0..n { v = v << 1 | (self.d[self.p >> 3] >> (7 - (self.p & 7)) & 1) as i64; self.p += 1; }
        Ok(v)
    }
    fn align(&mut self) { self.p = (self.p + 7) & !7; }   // 次のバイトの区切りへ進む
    fn rest(&self) -> &'a [u8] { &self.d[(self.p >> 3).min(self.d.len())..] }   // バイトの境目から後ろ
    fn take(&mut self, n: usize) -> &'a [u8] { let r = self.rest(); self.p += n.min(r.len()) * 8; &r[..n.min(r.len())] }   // 残りから n バイトまで取り出す
}
const LOW: u8 = 254;   // 下に開いた区間 (32 ビットを引く)
const OOB: u8 = 255;   // 区切り
type Line = (u8, u8, i64);   // (符号の長さ, 後ろに続くビットの数, 始まりの値)
/// 標準の表 B.1〜B.15
const STD: [&[Line]; 15] = [
    &[(1, 4, 0), (2, 8, 16), (3, 16, 272), (0, LOW, -1), (3, 32, 65808)],   // B.1
    &[(1, 0, 0), (2, 0, 1), (3, 0, 2), (4, 3, 3), (5, 6, 11), (0, LOW, -1), (6, 32, 75), (6, OOB, 0)],   // B.2
    &[(8, 8, -256), (1, 0, 0), (2, 0, 1), (3, 0, 2), (4, 3, 3), (5, 6, 11), (8, LOW, -257), (7, 32, 75), (6, OOB, 0)],   // B.3
    &[(1, 0, 1), (2, 0, 2), (3, 0, 3), (4, 3, 4), (5, 6, 12), (0, LOW, -1), (5, 32, 76)],   // B.4
    &[(7, 8, -255), (1, 0, 1), (2, 0, 2), (3, 0, 3), (4, 3, 4), (5, 6, 12), (7, LOW, -256), (6, 32, 76)],   // B.5
    &[(5, 10, -2048), (4, 9, -1024), (4, 8, -512), (4, 7, -256), (5, 6, -128), (5, 5, -64), (4, 5, -32), (2, 7, 0), (3, 7, 128), (3, 8, 256), (4, 9, 512), (4, 10, 1024), (6, LOW, -2049), (6, 32, 2048)],   // B.6
    &[(4, 9, -1024), (3, 8, -512), (4, 7, -256), (5, 6, -128), (5, 5, -64), (4, 5, -32), (4, 5, 0), (5, 5, 32), (5, 6, 64), (4, 7, 128), (3, 8, 256), (3, 9, 512), (3, 10, 1024), (5, LOW, -1025), (5, 32, 2048)],   // B.7
    &[(8, 3, -15), (9, 1, -7), (8, 1, -5), (9, 0, -3), (7, 0, -2), (4, 0, -1), (2, 1, 0), (5, 0, 2), (6, 0, 3), (3, 4, 4), (6, 1, 20), (4, 4, 22), (4, 5, 38), (5, 6, 70), (5, 7, 134), (6, 7, 262), (7, 8, 390), (6, 10, 646), (9, LOW, -16), (9, 32, 1670), (2, OOB, 0)],   // B.8
    &[(8, 4, -31), (9, 2, -15), (8, 2, -11), (9, 1, -7), (7, 1, -5), (4, 1, -3), (3, 1, -1), (3, 1, 1), (5, 1, 3), (6, 1, 5), (3, 5, 7), (6, 2, 39), (4, 5, 43), (4, 6, 75), (5, 7, 139), (5, 8, 267), (6, 8, 523), (7, 9, 779), (6, 11, 1291), (9, LOW, -32), (9, 32, 3339), (2, OOB, 0)],   // B.9
    &[(7, 4, -21), (8, 0, -5), (7, 0, -4), (5, 0, -3), (2, 2, -2), (5, 0, 2), (6, 0, 3), (7, 0, 4), (8, 0, 5), (2, 6, 6), (5, 5, 70), (6, 5, 102), (6, 6, 134), (6, 7, 198), (6, 8, 326), (6, 9, 582), (6, 10, 1094), (7, 11, 2118), (8, LOW, -22), (8, 32, 4166), (2, OOB, 0)],   // B.10
    &[(1, 0, 1), (2, 1, 2), (4, 0, 4), (4, 1, 5), (5, 1, 7), (5, 2, 9), (6, 2, 13), (7, 2, 17), (7, 3, 21), (7, 4, 29), (7, 5, 45), (7, 6, 77), (0, LOW, -1), (7, 32, 141)],   // B.11
    &[(1, 0, 1), (2, 0, 2), (3, 1, 3), (5, 0, 5), (5, 1, 6), (6, 1, 8), (7, 0, 10), (7, 1, 11), (7, 2, 13), (7, 3, 17), (7, 4, 25), (8, 5, 41), (8, 32, 73), (0, LOW, -1), (0, 32, 0)],   // B.12
    &[(1, 0, 1), (3, 0, 2), (4, 0, 3), (5, 0, 4), (4, 1, 5), (3, 3, 7), (6, 1, 15), (6, 2, 17), (6, 3, 21), (6, 4, 29), (6, 5, 45), (7, 6, 77), (0, LOW, -1), (7, 32, 141)],   // B.13
    &[(3, 0, -2), (3, 0, -1), (1, 0, 0), (3, 0, 1), (3, 0, 2), (0, LOW, -1), (0, 32, 3)],   // B.14
    &[(7, 4, -24), (6, 2, -8), (5, 1, -4), (4, 0, -2), (3, 0, -1), (1, 0, 0), (3, 0, 1), (4, 0, 2), (5, 1, 3), (6, 2, 5), (7, 4, 9), (7, LOW, -25), (7, 32, 25)],   // B.15
];
struct Huff { lines: Vec<Line>, first: Vec<u64>, count: Vec<u64>, start: Vec<usize> }   // lines は符号の長さ・元の順に並べたもの。長さごとの最初の符号・個数・lines の中の位置
impl Huff {
    fn new(src: &[Line]) -> Self {   // 符号の長さの順に符号を割り当てて表を作る (附属書 B.3)
        let mut lines: Vec<Line> = src.iter().copied().filter(|l| l.0 > 0).collect();
        lines.sort_by_key(|l| l.0);
        let max = lines.last().map_or(0, |l| l.0) as usize;
        let mut count = vec![0u64; max + 1];
        for l in &lines { count[l.0 as usize] += 1; }
        let (mut first, mut start) = (vec![0u64; max + 1], vec![0usize; max + 1]);
        for n in 1..=max { first[n] = (first[n - 1].wrapping_add(count[n - 1])) << 1; start[n] = start[n - 1] + count[n - 1] as usize; }
        Huff { lines, first, count, start }
    }
    fn std(n: usize) -> Rc<Huff> { Rc::new(Huff::new(STD[n - 1])) }   // 標準のハフマン表 n 番 (1 始まり)
    fn read(&self, b: &mut Bits) -> Res<Option<i64>> {   // 値を 1 つ読む。None = OOB
        let mut code = 0u64;
        for n in 1..self.count.len() {
            code = code << 1 | b.read(1)? as u64;
            if code >= self.first[n] && code - self.first[n] < self.count[n] {
                let (_, extra, low) = self.lines[self.start[n] + (code - self.first[n]) as usize];
                return Ok(match extra { OOB => None, LOW => Some(low - b.read(32)?), e => Some(low + b.read(e as u32)?) });
            }
        }
        Err(BAD)
    }
    fn num(&self, b: &mut Bits) -> Res<i64> { self.read(b)?.ok_or(BAD) }   // 数を 1 つ読む (帯の外の印なら誤り)
    fn custom(d: &[u8]) -> Res<Huff> {   // 独自の表の区画 (B.2)
        let mut r = Rd { d, p: 0 };
        let (f, low, high) = (r.u8()?, r.u32()? as i32 as i64, r.u32()? as i32 as i64);
        let (ps, rs) = ((f >> 1 & 7) as u32 + 1, (f >> 4 & 7) as u32 + 1);
        let mut b = Bits { d, p: r.p * 8 };
        let mut lines: Vec<Line> = Vec::new();
        let mut cur = low;
        while cur < high {
            let (p, n) = (b.read(ps)? as u8, b.read(rs)? as u8);
            if n > 32 { return Err(BAD); }
            lines.push((p, n, cur));
            cur += 1i64 << n;
        }
        lines.push((b.read(ps)? as u8, LOW, low - 1));
        lines.push((b.read(ps)? as u8, 32, cur));
        if f & 1 != 0 { lines.push((b.read(ps)? as u8, OOB, 0)); }
        Ok(Huff::new(&lines))
    }
}

// ---- 一般領域 (6.2)・補正 (6.3) ---------------------------------------------------------------------
type At = [(i32, i32); 4];
const PAD: usize = 4;
/// 型ごとの [2 行上の画素の数, その右端, 1 行上の画素の数, その右端, 今の行の画素の数]、適応画素のビットの位置と普通の位置、典型予測の文脈
const GENERIC: [([usize; 5], &[(u32, i32, i32)], usize); 4] = [
    ([5, 2, 7, 3, 4], &[(4, 3, -1), (10, -3, -1), (11, 2, -2), (15, -2, -2)], 0x9B25),
    ([4, 2, 6, 3, 3], &[(3, 3, -1)], 0x0795),
    ([3, 1, 5, 2, 2], &[(2, 2, -1)], 0x00E5),
    ([0, 0, 6, 2, 4], &[(4, 2, -1)], 0x0195),
];
const AT_SIZE: [usize; 4] = [4, 1, 1, 1];   // 型ごとの適応画素の数

struct Generic<'a> { w: i64, h: i64, template: usize, tpgd: bool, at: At, skip: Option<&'a Bmp> }   // 汎用領域の復号の指定 (大きさ・テンプレート・行の繰り返し・適応画素・飛ばす画素)
fn generic(mq: &mut Mq, st: &mut [u8], g: &Generic, bud: &Budget) -> Res<Bmp> {   // 汎用領域を算術符号で復号する (6.2)
    let (w, h) = bud.size(g.w, g.h)?;
    let mut out = Bmp::new(w, h, false);
    let ([n2, r2, n1, r1, nc], ats, tp) = GENERIC[g.template];
    let moved: Vec<(u32, i32, i32)> = ats.iter().zip(&g.at).filter(|(a, b)| (a.1, a.2) != **b).map(|(a, b)| (a.0, b.0, b.1)).collect();   // 普通の位置から動かした適応画素
    let clear = !moved.iter().fold(0usize, |m, a| m | 1 << a.0);
    let blank = vec![0u8; w + 2 * PAD];
    let (mut cur, mut up1, mut up2) = (blank.clone(), blank.clone(), blank);
    let mut same = false;
    let (m2, m1, mc) = ((1usize << n2) - 1, (1usize << n1) - 1, (1usize << nc) - 1);
    for y in 0..h {
        if g.tpgd { same ^= mq.bit(&mut st[tp]) != 0; }
        if same { cur.copy_from_slice(&up1); } else {
            cur.fill(0);
            let (mut a, mut b, mut c) = (up2[PAD..PAD + r2].iter().fold(0usize, |v, &x| v << 1 | x as usize), up1[PAD..PAD + r1].iter().fold(0usize, |v, &x| v << 1 | x as usize), 0usize);
            for x in 0..w {
                a = (a << 1 | up2[PAD + x + r2] as usize) & m2;
                b = (b << 1 | up1[PAD + x + r1] as usize) & m1;
                let mut cx = (a << n1 | b) << nc | c;
                if !moved.is_empty() {
                    cx &= clear;
                    for &(bit, dx, dy) in &moved {
                        let i = x as i64 + dx as i64;
                        cx |= (if dy == 0 { if i >= 0 && i < x as i64 { cur[PAD + i as usize] as usize } else { 0 } } else { out.get(i, y as i64 + dy as i64) }) << bit;
                    }
                }
                let v = if g.skip.is_some_and(|s| s.get(x as i64, y as i64) != 0) { 0 } else { mq.bit(&mut st[cx]) };
                cur[PAD + x] = v;
                c = (c << 1 | v as usize) & mc;
            }
        }
        out.set_row(y, &cur[PAD..PAD + w]);
        std::mem::swap(&mut up2, &mut up1);
        std::mem::swap(&mut up1, &mut cur);
    }
    Ok(out)
}

struct Refine<'a> { w: i64, h: i64, template: u8, of: &'a Bmp, dx: i64, dy: i64, tpgr: bool, at: At }   // of = 元になる絵。その (x - dx, y - dy) が (x, y) に当たる
fn refine(mq: &mut Mq, st: &mut [u8], r: &Refine, bud: &Budget) -> Res<Bmp> {   // 改良領域を復号する (6.3。元になる絵を見ながら画素を決め直す)
    let (w, h) = bud.size(r.w, r.h)?;
    if r.dx.abs() > MAX_SIDE || r.dy.abs() > MAX_SIDE { return Err(BAD); }
    let mut out = Bmp::new(w, h, false);
    let blank = vec![0u8; w + 2 * PAD];
    let (mut cur, mut up, mut r0, mut r1, mut r2) = (blank.clone(), blank.clone(), blank.clone(), blank.clone(), blank);   // r0〜r2 = 元の絵の 1 つ上・同じ・1 つ下の行
    let from = PAD as i64 + r.dx;
    r.of.unpack(-r.dy - 1, from, &mut r1);
    r.of.unpack(-r.dy, from, &mut r2);
    let (moved0, moved1) = (r.at[0] != (-1, -1), r.at[1] != (-1, -1));
    let mut typical = false;
    for y in 0..h {
        std::mem::swap(&mut r0, &mut r1);
        std::mem::swap(&mut r1, &mut r2);
        r.of.unpack(y as i64 - r.dy + 1, from, &mut r2);
        if r.tpgr { typical ^= mq.bit(&mut st[if r.template == 0 { 0x100 } else { 0x80 }]) != 0; }
        cur.fill(0);
        for x in 0..w {
            let i = x + PAD;
            let g = |b: &[u8], i: usize, bit: u32| (b[i] as usize) << bit;
            if typical {
                let v = r1[i];
                if [&r0, &r1, &r2].iter().all(|b| b[i - 1] == v && b[i] == v && b[i + 1] == v) { cur[i] = v; continue; }
            }
            let mut cx = g(&cur, i - 1, 0) | g(&up, i + 1, 1) | g(&up, i, 2);
            if r.template == 0 {
                cx |= g(&r2, i + 1, 4) | g(&r2, i, 5) | g(&r2, i - 1, 6) | g(&r1, i + 1, 7) | g(&r1, i, 8) | g(&r1, i - 1, 9) | g(&r0, i + 1, 10) | g(&r0, i, 11);
                let (xx, yy) = (x as i64, y as i64);
                cx |= if moved0 { let (dx, dy) = (r.at[0].0 as i64, r.at[0].1 as i64); (if dy == 0 { if dx < 0 && xx + dx >= 0 { cur[(i as i64 + dx) as usize] as usize } else { 0 } } else { out.get(xx + dx, yy + dy) }) << 3 } else { g(&up, i - 1, 3) };
                cx |= if moved1 { r.of.get(xx - r.dx + r.at[1].0 as i64, yy - r.dy + r.at[1].1 as i64) << 12 } else { g(&r0, i - 1, 12) };
            } else {
                cx |= g(&up, i - 1, 3) | g(&r2, i + 1, 4) | g(&r2, i, 5) | g(&r1, i + 1, 6) | g(&r1, i, 7) | g(&r1, i - 1, 8) | g(&r0, i, 9);
            }
            cur[i] = mq.bit(&mut st[cx]);
        }
        out.set_row(y, &cur[PAD..PAD + w]);
        std::mem::swap(&mut up, &mut cur);
    }
    Ok(out)
}

fn mmr(d: &[u8], w: i64, h: i64, bud: &Budget) -> Res<(Bmp, usize)> {   // 汎用領域の MMR 符号を復号する。返すのは (絵, 使ったバイト数)
    let (w, h) = bud.size(w, h)?;
    let (bits, used) = mmr_bitmap(d, w, h);
    Ok((Bmp { w, h, bpl: w.div_ceil(8), d: bits }, used))
}

// ---- 文字領域 (6.4) --------------------------------------------------------------------------------
struct IntCx { dt: [u8; 512], fs: [u8; 512], ds: [u8; 512], it: [u8; 512], ri: [u8; 512], rdw: [u8; 512], rdh: [u8; 512], rdx: [u8; 512], rdy: [u8; 512], id: Vec<u8> }   // 文字領域の整数の文脈
impl IntCx { fn new(len: u32) -> Self { let z = [0u8; 512]; IntCx { dt: z, fs: z, ds: z, it: z, ri: z, rdw: z, rdh: z, rdx: z, rdy: z, id: vec![0; 1 << (len + 1)] } } }
struct TextTables { fs: Rc<Huff>, ds: Rc<Huff>, dt: Rc<Huff>, rdw: Rc<Huff>, rdh: Rc<Huff>, rdx: Rc<Huff>, rdy: Rc<Huff>, rsize: Rc<Huff>, id: Huff }
enum Coder<'a, 'b> { Ar(&'b mut Mq<'a>, &'b mut IntCx), Hf(&'b mut Bits<'a>, &'b TextTables) }
struct Text { w: i64, h: i64, n: i64, refine: bool, log_strips: u32, corner: u8, transposed: bool, op: u8, fill: bool, offset: i64, rtemplate: u8, rat: At, id_len: u32 }   // corner: 0 = 左下、1 = 左上、2 = 右下、3 = 右上

fn text(t: &Text, c: &mut Coder, gr: &mut [u8], syms: &[Rc<Bmp>], bud: &Budget) -> Res<Bmp> {   // 文字領域を復号する (6.4。辞書の記号を帯ごとに置く)
    let (w, h) = bud.size(t.w, t.h)?;
    let mut out = Bmp::new(w, h, t.fill);
    macro_rules! num { ($cx:ident) => { match c { Coder::Ar(mq, ic) => mq.int(&mut ic.$cx), Coder::Hf(b, tb) => tb.$cx.read(b)? } } }
    let strips = 1i64 << t.log_strips;
    let mut strip_t = -(num!(dt).ok_or(BAD)? * strips);
    let (mut first_s, mut done) = (0i64, 0i64);
    while done < t.n {
        strip_t += num!(dt).ok_or(BAD)? * strips;
        first_s += num!(fs).ok_or(BAD)?;
        let mut s = first_s;
        loop {
            bud.spend(64)?;
            let cur_t = strip_t + if t.log_strips == 0 { 0 } else { match c { Coder::Ar(mq, ic) => mq.int(&mut ic.it).ok_or(BAD)?, Coder::Hf(b, _) => b.read(t.log_strips)? } };
            let id = match c { Coder::Ar(mq, ic) => mq.id(&mut ic.id, t.id_len), Coder::Hf(b, tb) => tb.id.num(b)? as usize };
            let sym = syms.get(id).ok_or(BAD)?;
            let fine = t.refine && match c { Coder::Ar(mq, ic) => mq.int(&mut ic.ri).ok_or(BAD)?, Coder::Hf(b, _) => b.read(1)? } != 0;
            let refined;
            let sym: &Bmp = if fine {
                let (dw, dh, dx, dy) = (num!(rdw).ok_or(BAD)?, num!(rdh).ok_or(BAD)?, num!(rdx).ok_or(BAD)?, num!(rdy).ok_or(BAD)?);
                let r = Refine { w: sym.w as i64 + dw, h: sym.h as i64 + dh, template: t.rtemplate, of: sym, dx: (dw >> 1) + dx, dy: (dh >> 1) + dy, tpgr: false, at: t.rat };
                refined = match c {
                    Coder::Ar(mq, _) => refine(mq, gr, &r, bud)?,
                    Coder::Hf(b, tb) => { let n = tb.rsize.num(b)?.max(0) as usize; b.align(); let d = b.take(n); refine(&mut Mq::new(d), gr, &r, bud)? }
                };
                &refined
            } else { sym };
            let (sw, sh) = (sym.w as i64, sym.h as i64);
            let (right, bottom) = (t.corner >= 2, t.corner & 1 == 0);
            let along = if t.transposed { sh - 1 } else { sw - 1 };   // 進む向きの大きさ
            let before = if t.transposed { bottom } else { right };   // 角が進む向きの終わり側なら、置く前に進める
            if before { s += along; }
            let (cx, cy) = if t.transposed { (cur_t, s) } else { (s, cur_t) };
            bud.spend((sw * sh) >> 3)?;
            out.put(sym, if right { cx - sw + 1 } else { cx }, if bottom { cy - sh + 1 } else { cy }, t.op);
            if !before { s += along; }
            done += 1;
            match num!(ds) { None => break, Some(_) if done >= t.n => break, Some(v) => s += v + t.offset }
        }
    }
    Ok(out)
}

// ---- 区画 (7.2〜7.4) -------------------------------------------------------------------------------
struct Rd<'a> { d: &'a [u8], p: usize }   // バイトの読み手
impl<'a> Rd<'a> {
    fn take(&mut self, n: usize) -> Res<&'a [u8]> { let s = self.d.get(self.p..self.p.saturating_add(n)).ok_or(CUT)?; self.p += n; Ok(s) }   // n バイトを取り出す (足りなければ誤り)
    fn u8(&mut self) -> Res<u8> { Ok(self.take(1)?[0]) }   // 1 バイト読む
    fn u16(&mut self) -> Res<u16> { let b = self.take(2)?; Ok(u16::from_be_bytes([b[0], b[1]])) }   // 16 ビット (ビッグエンディアン) を読む
    fn u32(&mut self) -> Res<u32> { let b = self.take(4)?; Ok(u32::from_be_bytes([b[0], b[1], b[2], b[3]])) }   // 32 ビット (ビッグエンディアン) を読む
    fn at(&mut self, n: usize) -> Res<At> { let mut a = [(0, 0); 4]; for v in a.iter_mut().take(n) { *v = (self.u8()? as i8 as i32, self.u8()? as i8 as i32); } Ok(a) }   // 適応テンプレートの画素の位置 n 個を読む
    fn at_generic(&mut self, n: usize) -> Res<At> {   // 一般領域の適応画素。まだ解いていない画素を指すものは断る
        let a = self.at(n)?;
        if a[..n].iter().any(|&(x, y)| y > 0 || y == 0 && x >= 0) { Err(BAD) } else { Ok(a) }
    }
    fn at_refine(&mut self) -> Res<At> { let a = self.at(2)?; if a[0].1 > 0 || a[0].1 == 0 && a[0].0 >= 0 { Err(BAD) } else { Ok(a) } }   // 改良復号の位置 2 個を読む (後ろの画素を指せば誤り)
    fn rest(&self) -> &'a [u8] { &self.d[self.p..] }   // まだ読んでいないバイト列
}
pub(crate) struct Seg { num: u32, kind: u8, page: u32, refs: Vec<u32>, head: (usize, usize), data: (usize, usize), unknown: bool }   // head・data = バイトの範囲、unknown = 長さが書かれていなかった
pub(crate) const FILE_ID: [u8; 8] = [0x97, 0x4A, 0x42, 0x32, 0x0D, 0x0A, 0x1A, 0x0A];
const EOF_KIND: u8 = 51;

fn seg_head(d: &[u8], p: usize) -> Res<Seg> {   // 区画の見出し。data には (続きの位置, 長さ) を入れておく
    let mut r = Rd { d, p };
    let num = r.u32()?;
    let flags = r.u8()?;
    let mut n = (r.u8()? >> 5) as usize;
    if n == 7 { r.p -= 1; n = (r.u32()? & 0x1FFF_FFFF) as usize; r.take(n / 8 + 1)?; }
    else if n > 4 { return Err(BAD); }
    if n > d.len() { return Err(BAD); }
    let mut refs = Vec::with_capacity(n);
    for _ in 0..n { refs.push(if num <= 256 { r.u8()? as u32 } else if num <= 65536 { r.u16()? as u32 } else { r.u32()? }); }
    let page = if flags & 0x40 != 0 { r.u32()? } else { r.u8()? as u32 };
    let len = r.u32()?;
    Ok(Seg { num, kind: flags & 63, page, refs, head: (p, r.p), data: (r.p, len as usize), unknown: len == u32::MAX })
}
fn known_kind(k: u8) -> bool { matches!(k, 0 | 4 | 6 | 7 | 16 | 20 | 22 | 23 | 36 | 38 | 39 | 40 | 42 | 43 | 48..=53 | 62) }   // 知っている区画の種類か

/// 区画に分ける。ファイルの見出しがあってもなくてもよい。切れていれば、そろっている所まで
pub(crate) fn segments(d: &[u8]) -> Vec<Seg> {
    let mut out: Vec<Seg> = Vec::new();
    let (mut p, mut random) = (0, false);
    if d.starts_with(&FILE_ID) && d.len() > 9 { random = d[8] & 1 == 0; p = if d[8] & 2 != 0 { 9 } else { 13 }; }
    let place = |s: &mut Seg, p: usize| {   // 区画のデータの範囲を決める
        let mut n = s.data.1;
        if s.unknown {   // 長さの書かれていない一般領域 (7.2.7): 終わりの印を探す。その後ろに行の数 (4 バイト) が付く
            let mark: [u8; 2] = if d.get(p + 17).is_some_and(|f| f & 1 != 0) { [0, 0] } else { [0xFF, 0xAC] };
            n = d.get(p + 18..).and_then(|t| t.windows(2).position(|w| w == mark)).map_or(usize::MAX, |i| 18 + i + 6);
        }
        s.data = (p.min(d.len()), p.saturating_add(n).min(d.len()));
    };
    while p < d.len() {
        let Ok(mut s) = seg_head(d, p) else { break };
        if !known_kind(s.kind) { break; }
        p = s.head.1;
        if !random { place(&mut s, p); p = s.data.1; }
        let end = s.kind == EOF_KIND;
        out.push(s);
        if end { break; }
    }
    if random { for s in &mut out { place(s, p); p = s.data.1; } }
    out
}
/// ページの番号の並び (ページの情報の区画の順)
pub(crate) fn pages(segs: &[Seg]) -> Vec<u32> { let mut v: Vec<u32> = Vec::new(); for s in segs { if s.kind == 48 && !v.contains(&s.page) { v.push(s.page); } } v }

/// ページ 1 つを、単独で読める区画の並び (ファイルの見出し無し) にする。返すのは (データ, 幅, 高さ, 横・縦の解像度 (画素/m))
pub(crate) fn page_stream(d: &[u8], segs: &[Seg], page: u32) -> Option<(Vec<u8>, u32, u32, u32, u32)> {
    let mut out = Vec::new();
    let mut info = None;
    let (mut stripe_end, mut region_end) = (0u32, 0u32);
    for s in segs.iter().filter(|s| (s.page == page || s.page == 0) && s.kind != EOF_KIND) {
        let b = &d[s.data.0..s.data.1];
        out.extend_from_slice(&d[s.head.0..s.head.1]);
        out.extend_from_slice(b);
        let mut r = Rd { d: b, p: 0 };
        let mut four = || Some((r.u32().ok()?, r.u32().ok()?, r.u32().ok()?, r.u32().ok()?));
        match s.kind {
            48 if info.is_none() => info = Some(four()?),
            50 => if let Ok(y) = (Rd { d: b, p: 0 }).u32() { stripe_end = stripe_end.max(y.saturating_add(1)); }
            4..=43 if s.kind != 16 => if let Some((_, h, _, y)) = four() {
                let h = if s.unknown && b.len() >= 4 { u32::from_be_bytes([b[b.len() - 4], b[b.len() - 3], b[b.len() - 2], b[b.len() - 1]]) } else { h };
                region_end = region_end.max(y.saturating_add(h));
            },
            _ => {}
        }
    }
    let (w, h, rx, ry) = info?;
    Some((out, w, if h != u32::MAX { h } else if stripe_end > 0 { stripe_end } else { region_end }, rx, ry))
}

struct SymDict { syms: Vec<Rc<Bmp>>, gb: Vec<u8>, gr: Vec<u8> }   // 記号の辞書 (記号の絵と、次の辞書が引き継ぐ算術符号の状態)
enum Item { Sym(SymDict), Pat(Vec<Rc<Bmp>>), Table(Rc<Huff>), Region(Bmp) }   // 後のセグメントが参照できる、復号したセグメントの中身
struct Info { w: i64, h: i64, x: i64, y: i64, op: u8 }   // 領域セグメントの頭 (大きさ・置く位置・重ね方)
fn region_info(r: &mut Rd) -> Res<Info> {   // 領域セグメントの頭を読む (7.4.1)
    let (w, h, x, y, f) = (r.u32()? as i64, r.u32()? as i64, r.u32()? as i32 as i64, r.u32()? as i32 as i64, r.u8()?);
    if f & 8 != 0 { return Err("色の付いた JBIG2 (拡張) には対応していません"); }
    Ok(Info { w, h, x, y, op: f & 7 })
}
fn code_len(n: usize) -> u32 { if n <= 1 { 0 } else { usize::BITS - (n - 1).leading_zeros() } }   // n 種類を見分けるビットの数

struct Doc { items: HashMap<u32, Item>, bud: Budget }
impl Doc {
    fn symbols(&self, s: &Seg) -> Vec<Rc<Bmp>> { s.refs.iter().filter_map(|n| match self.items.get(n) { Some(Item::Sym(d)) => Some(&d.syms), _ => None }).flatten().cloned().collect() }   // 区画が参照する記号の辞書の記号を順に集める
    /// 使う表を選ぶ関数を作る: 選び方の値 v が user なら、参照している独自の表を順に、ほかは標準の表 B.(base + v)
    fn tables(&self, s: &Seg) -> impl FnMut(u16, u16, usize) -> Res<Rc<Huff>> {
        let mut own = s.refs.iter().filter_map(|n| match self.items.get(n) { Some(Item::Table(t)) => Some(t.clone()), _ => None }).collect::<Vec<_>>().into_iter();
        move |v, user, base| if v == user { own.next().ok_or(BAD) } else { Ok(Huff::std(base + v as usize)) }
    }

    fn symbol_dict(&self, s: &Seg, d: &[u8]) -> Res<SymDict> {   // 記号の辞書 (6.5・7.4.2)
        let mut r = Rd { d, p: 0 };
        let f = r.u16()?;
        let (huff, agg, template, rtemplate) = (f & 1 != 0, f & 2 != 0, (f >> 10 & 3) as usize, (f >> 12 & 1) as u8);
        let at = if huff { [(0, 0); 4] } else { r.at_generic(AT_SIZE[template])? };
        let rat = if agg && rtemplate == 0 { r.at_refine()? } else { [(-1, -1); 4] };
        let (n_ex, n_new) = (r.u32()? as usize, r.u32()? as usize);
        let mut t = self.tables(s);
        let (dh_t, dw_t, size_t, agg_t) = (t(f >> 2 & 3, 3, 4)?, t(f >> 4 & 3, 3, 2)?, t(f >> 6 & 1, 1, 1)?, t(f >> 7 & 1, 1, 1)?);
        let mut syms = self.symbols(s);
        let n_in = syms.len();
        self.bud.spend(n_new as i64 * 64)?;
        let (mut gb, mut gr) = (vec![0u8; 1 << 16], vec![0u8; 1 << 13]);
        if f & 0x100 != 0 {   // 前の辞書の文脈を引き継ぐ
            if let Some(Item::Sym(p)) = s.refs.iter().rev().filter_map(|n| self.items.get(n)).find(|i| matches!(i, Item::Sym(_))) && !p.gb.is_empty() { gb.clone_from(&p.gb); gr.clone_from(&p.gr); }
        }
        let id_len = code_len(n_in + n_new).max(huff as u32);
        let mut mq = Mq::new(r.rest());
        let mut b = Bits { d: r.rest(), p: 0 };
        let z = || Box::new([0u8; 512]);
        let (mut iadh, mut iadw, mut iaai, mut iaex) = (z(), z(), z(), z());
        let mut ic = IntCx::new(if agg { id_len } else { 0 });
        let tt = if huff && agg { Some(TextTables { fs: Huff::std(6), ds: Huff::std(8), dt: Huff::std(11), rdw: Huff::std(15), rdh: Huff::std(15), rdx: Huff::std(15), rdy: Huff::std(15), rsize: Huff::std(1), id: Huff::new(&(0..n_in + n_new).map(|i| (id_len as u8, 0, i as i64)).collect::<Vec<_>>()) }) } else { None };
        let total = n_in + n_new;
        let mut height = 0i64;
        while syms.len() < total {
            height += if huff { dh_t.num(&mut b)? } else { mq.int(&mut iadh).ok_or(BAD)? };
            let (mut width, mut total_w) = (0i64, 0i64);
            let mut widths = Vec::new();
            self.bud.spend(64)?;
            loop {
                let Some(dw) = (if huff { dw_t.read(&mut b)? } else { mq.int(&mut iadw) }) else { break };
                if syms.len() + widths.len() >= total { return Err(BAD); }
                width += dw;
                total_w += width;
                if width < 0 || height < 0 { return Err(BAD); }
                if huff && !agg { widths.push(width); continue; }
                let sym = if !agg {
                    generic(&mut mq, &mut gb, &Generic { w: width, h: height, template, tpgd: false, at, skip: None }, &self.bud)?
                } else {
                    let n = if huff { agg_t.num(&mut b)? } else { mq.int(&mut iaai).ok_or(BAD)? };
                    if n == 1 {   // 記号 1 つの補正 (6.5.8.2.2)
                        let (id, dx, dy) = if let Some(tt) = &tt { (b.read(id_len)? as usize, tt.rdx.num(&mut b)?, tt.rdy.num(&mut b)?) }
                            else { (mq.id(&mut ic.id, id_len), mq.int(&mut ic.rdx).ok_or(BAD)?, mq.int(&mut ic.rdy).ok_or(BAD)?) };
                        let of = syms.get(id).ok_or(BAD)?.clone();
                        let rf = Refine { w: width, h: height, template: rtemplate, of: &of, dx, dy, tpgr: false, at: rat };
                        if let Some(tt) = &tt { let n = tt.rsize.num(&mut b)?.max(0) as usize; b.align(); let d = b.take(n); refine(&mut Mq::new(d), &mut gr, &rf, &self.bud)? }
                        else { refine(&mut mq, &mut gr, &rf, &self.bud)? }
                    } else {
                        let tx = Text { w: width, h: height, n, refine: true, log_strips: 0, corner: 1, transposed: false, op: 0, fill: false, offset: 0, rtemplate, rat, id_len };
                        let mut c = if let Some(tt) = &tt { Coder::Hf(&mut b, tt) } else { Coder::Ar(&mut mq, &mut ic) };
                        text(&tx, &mut c, &mut gr, &syms, &self.bud)?
                    }
                };
                syms.push(Rc::new(sym));
            }
            if huff && !agg {   // 同じ高さの記号を横に並べた 1 枚の絵 (6.5.9)
                let size = size_t.num(&mut b)?.max(0) as usize;
                b.align();
                let all = if size == 0 {
                    let (w, h) = self.bud.size(total_w, height)?;
                    let mut m = Bmp::new(w, h, false);
                    let src = b.take(m.d.len());
                    m.d[..src.len()].copy_from_slice(src);
                    m
                } else { mmr(b.take(size), total_w, height, &self.bud)?.0 };
                let mut x = 0;
                for w in widths { self.bud.size(w, height)?; syms.push(Rc::new(all.cut(x, 0, w as usize, height as usize))); x += w; }
            }
        }
        let mut out = Vec::new();   // 外に出す記号 (6.5.10): 出さない・出すの長さが交互に続く
        let (mut i, mut on, mut idle) = (0usize, false, 0);
        while i < total {
            let n = if huff { size_std().num(&mut b)? } else { mq.int(&mut iaex).ok_or(BAD)? };
            if n < 0 || n as usize > total - i { return Err(BAD); }
            idle = if n == 0 { idle + 1 } else { 0 };
            if idle > 4 { return Err(BAD); }
            if on { out.extend_from_slice(&syms[i..i + n as usize]); }
            i += n as usize;
            on = !on;
        }
        if out.len() != n_ex { return Err(BAD); }
        let keep = f & 0x200 != 0;
        Ok(SymDict { syms: out, gb: if keep { gb } else { Vec::new() }, gr: if keep { gr } else { Vec::new() } })
    }

    fn text_region(&self, s: &Seg, d: &[u8]) -> Res<(Info, Bmp)> {   // 文字領域 (7.4.3)
        let mut r = Rd { d, p: 0 };
        let info = region_info(&mut r)?;
        let f = r.u16()?;
        let huff = f & 1 != 0;
        let hf = if huff { r.u16()? } else { 0 };
        let mut t = Text { w: info.w, h: info.h, n: 0, refine: f & 2 != 0, log_strips: (f >> 2 & 3) as u32, corner: (f >> 4 & 3) as u8, transposed: f & 0x40 != 0, op: (f >> 7 & 3) as u8, fill: f & 0x200 != 0,
            offset: ((f >> 10 & 31) as i64) << 59 >> 59, rtemplate: (f >> 15) as u8, rat: [(-1, -1); 4], id_len: 0 };
        if t.refine && t.rtemplate == 0 { t.rat = r.at_refine()?; }
        t.n = r.u32()? as i64;
        let syms = self.symbols(s);
        let mut gr = vec![0u8; 1 << 13];
        if !huff {
            t.id_len = code_len(syms.len());
            let bmp = text(&t, &mut Coder::Ar(&mut Mq::new(r.rest()), &mut IntCx::new(t.id_len)), &mut gr, &syms, &self.bud)?;
            return Ok((info, bmp));
        }
        let mut own = self.tables(s);
        let mut b = Bits { d: r.rest(), p: 0 };
        let (fs, ds, dt) = (own(hf & 3, 3, 6)?, own(hf >> 2 & 3, 3, 8)?, own(hf >> 4 & 3, 3, 11)?);
        let (rdw, rdh, rdx, rdy) = (own(hf >> 6 & 3, 3, 14)?, own(hf >> 8 & 3, 3, 14)?, own(hf >> 10 & 3, 3, 14)?, own(hf >> 12 & 3, 3, 14)?);
        let rsize = own(hf >> 14 & 1, 1, 1)?;
        // 記号の番号の符号の表 (7.4.3.1.7)
        let runs = (0..35).map(|i| Ok((b.read(4)? as u8, 0, i))).collect::<Res<Vec<Line>>>()?;
        let runs = Huff::new(&runs);
        let mut lens: Vec<u8> = Vec::new();
        while lens.len() < syms.len() {
            let v = runs.num(&mut b)?;
            let (len, n) = match v {
                32 => (*lens.last().ok_or(BAD)?, b.read(2)? + 3),
                33 => (0, b.read(3)? + 3),
                34 => (0, b.read(7)? + 11),
                _ => (v as u8, 1),
            };
            lens.resize(lens.len() + n as usize, len);
        }
        b.align();
        lens.truncate(syms.len());
        let id = Huff::new(&lens.iter().enumerate().map(|(i, &l)| (l, 0, i as i64)).collect::<Vec<_>>());
        let tables = TextTables { fs, ds, dt, rdw, rdh, rdx, rdy, rsize, id };
        let bmp = text(&t, &mut Coder::Hf(&mut b, &tables), &mut gr, &syms, &self.bud)?;
        Ok((info, bmp))
    }

    fn pattern_dict(&self, d: &[u8]) -> Res<Vec<Rc<Bmp>>> {   // 模様の辞書 (6.7・7.4.4)
        let mut r = Rd { d, p: 0 };
        let (f, pw, ph, max) = (r.u8()?, r.u8()? as i64, r.u8()? as i64, r.u32()? as i64);
        if pw == 0 || ph == 0 { return Err(BAD); }
        let w = (max + 1) * pw;
        let all = if f & 1 != 0 { mmr(r.rest(), w, ph, &self.bud)?.0 } else {
            let g = Generic { w, h: ph, template: (f >> 1 & 3) as usize, tpgd: false, at: [(-pw as i32, 0), (-3, -1), (2, -2), (-2, -2)], skip: None };
            generic(&mut Mq::new(r.rest()), &mut vec![0; 1 << 16], &g, &self.bud)?
        };
        self.bud.spend((max + 1) * 64)?;
        Ok((0..=max).map(|i| Rc::new(all.cut(i * pw, 0, pw as usize, ph as usize))).collect())
    }

    fn halftone(&self, s: &Seg, d: &[u8]) -> Res<(Info, Bmp)> {   // 中間調 (6.6・7.4.5)
        let mut r = Rd { d, p: 0 };
        let info = region_info(&mut r)?;
        let f = r.u8()?;
        let (gw, gh, gx, gy, rx, ry) = (r.u32()? as i64, r.u32()? as i64, r.u32()? as i32 as i64, r.u32()? as i32 as i64, r.u16()? as i64, r.u16()? as i64);
        let pats = s.refs.iter().find_map(|n| match self.items.get(n) { Some(Item::Pat(p)) => Some(p), _ => None }).ok_or(BAD)?;
        let (pw, ph) = (pats[0].w as i64, pats[0].h as i64);
        let (w, h) = self.bud.size(info.w, info.h)?;
        let mut out = Bmp::new(w, h, f & 0x80 != 0);
        let (nw, nh) = self.bud.size(gw, gh)?;
        let pos = |m: i64, n: i64| ((gx + m * ry + n * rx) >> 8, (gy + m * rx - n * ry) >> 8);
        let mut skip = None;
        if f & 8 != 0 {   // 領域の外に出る模様は符号にしない
            let mut sk = Bmp::new(nw, nh, false);
            for m in 0..gh { for n in 0..gw { let (x, y) = pos(m, n); if x + pw <= 0 || x >= info.w || y + ph <= 0 || y >= info.h { sk.d[m as usize * sk.bpl + (n as usize >> 3)] |= 0x80 >> (n & 7); } } }
            skip = Some(sk);
        }
        let template = (f >> 1 & 3) as usize;
        let g = Generic { w: gw, h: gh, template, tpgd: false, at: [(if template <= 1 { 3 } else { 2 }, -1), (-3, -1), (2, -2), (-2, -2)], skip: skip.as_ref() };
        let (mut mq, mut st, mut rest) = (Mq::new(r.rest()), vec![0u8; 1 << 16], r.rest());
        self.bud.spend(gw * gh * 8)?;
        let mut gray = vec![0u32; nw * nh];
        for _ in 0..code_len(pats.len()) {   // 上のビットの面から。隣り合う面は交番 2 進符号
            let plane = if f & 1 != 0 { let (b, used) = mmr(rest, gw, gh, &self.bud)?; rest = &rest[used..]; b } else { generic(&mut mq, &mut st, &g, &self.bud)? };
            for (i, v) in gray.iter_mut().enumerate() { let b = plane.get((i % nw) as i64, (i / nw) as i64) as u32; *v = *v << 1 | (b ^ (*v & 1)); }
        }
        self.bud.spend((gw * gh * pw * ph) >> 3)?;   // 【変更 0.14101】置く前に数える (壊れた数で長く回ってから断らないように)
        for m in 0..gh { for n in 0..gw {
            let (x, y) = pos(m, n);
            out.put(&pats[(gray[m as usize * nw + n as usize] as usize).min(pats.len() - 1)], x, y, f >> 4 & 7);
        } }
        Ok((info, out))
    }

    fn generic_region(&self, s: &Seg, d: &[u8]) -> Res<(Info, Bmp)> {   // 一般領域 (7.4.6)
        let mut r = Rd { d, p: 0 };
        let mut info = region_info(&mut r)?;
        let f = r.u8()?;
        if f & 0x10 != 0 { return Err("12 個の適応画素を使う JBIG2 (拡張) には対応していません"); }
        if s.unknown && d.len() >= 22 { let e = &d[d.len() - 4..]; info.h = info.h.min(u32::from_be_bytes([e[0], e[1], e[2], e[3]]) as i64); }
        let template = (f >> 1 & 3) as usize;
        let bmp = if f & 1 != 0 { mmr(r.rest(), info.w, info.h, &self.bud)?.0 } else {
            let at = r.at_generic(AT_SIZE[template])?;
            generic(&mut Mq::new(r.rest()), &mut vec![0; 1 << 16], &Generic { w: info.w, h: info.h, template, tpgd: f & 8 != 0, at, skip: None }, &self.bud)?
        };
        Ok((info, bmp))
    }

    fn refine_region(&self, s: &Seg, d: &[u8], page: &Bmp) -> Res<(Info, Bmp)> {   // 補正の領域 (7.4.7)。元の絵は参照している領域か、ページの同じ場所
        let mut r = Rd { d, p: 0 };
        let info = region_info(&mut r)?;
        let f = r.u8()?;
        let at = if f & 1 == 0 { r.at_refine()? } else { [(-1, -1); 4] };
        let own;
        let of = match s.refs.iter().find_map(|n| match self.items.get(n) { Some(Item::Region(b)) => Some(b), _ => None }) {
            Some(b) => b,
            None => { let (w, h) = self.bud.size(info.w, info.h)?; own = page.cut(info.x, info.y, w, h); &own }
        };
        let bmp = refine(&mut Mq::new(r.rest()), &mut vec![0; 1 << 13], &Refine { w: info.w, h: info.h, template: f & 1, of, dx: 0, dy: 0, tpgr: f & 2 != 0, at }, &self.bud)?;
        Ok((info, bmp))
    }
}
fn size_std() -> Rc<Huff> { Huff::std(1) }   // 大きさを読む標準の表 (1 番)

/// 1 ページを解く。壊れた区画は飛ばし、1 つも置けなければ誤りを返す
pub(crate) fn decode_page(d: &[u8], segs: &[Seg], page: u32, budget: i64) -> Res<Bmp> {
    let mut doc = Doc { items: HashMap::new(), bud: Budget(Cell::new(budget)) };
    let mut out: Option<Bmp> = None;
    let (mut fill, mut grow, mut stripe_end, mut placed) = (false, false, 0usize, 0);
    let mut error = None;
    for s in segs.iter().filter(|s| s.page == page || s.page == 0) {
        let b = &d[s.data.0..s.data.1];
        let mut step = || -> Res<()> {
            match s.kind {
                48 if out.is_none() => {
                    let mut r = Rd { d: b, p: 0 };
                    let (w, h) = (r.u32()? as i64, r.u32()?);
                    r.take(8)?;
                    fill = r.u8()? & 4 != 0;
                    grow = h == u32::MAX;
                    let (w, h) = doc.bud.size(w, if grow { 0 } else { h as i64 })?;
                    out = Some(Bmp::new(w, h, fill));
                }
                49 => {}
                50 => stripe_end = (Rd { d: b, p: 0 }).u32()? as usize + 1,
                0 => { let v = doc.symbol_dict(s, b)?; doc.items.insert(s.num, Item::Sym(v)); }
                16 => { let v = doc.pattern_dict(b)?; doc.items.insert(s.num, Item::Pat(v)); }
                53 => { let v = Huff::custom(b)?; doc.items.insert(s.num, Item::Table(Rc::new(v))); }
                4..=43 => {
                    let pg = out.as_mut().ok_or(BAD)?;
                    let (info, bmp) = match s.kind { 4..=7 => doc.text_region(s, b)?, 20..=23 => doc.halftone(s, b)?, 36..=39 => doc.generic_region(s, b)?, _ => doc.refine_region(s, b, pg)? };
                    if s.kind & 3 == 0 { doc.items.insert(s.num, Item::Region(bmp)); return Ok(()); }   // 後の補正で使う途中の絵
                    let end = info.y + bmp.h as i64;
                    if grow && end > pg.h as i64 {   // 高さが後で決まるページ: 置くたびに伸ばす
                        doc.bud.size(pg.w as i64, end - pg.h as i64)?;
                        pg.d.resize(end as usize * pg.bpl, if fill { 0xFF } else { 0 });
                        pg.h = end as usize;
                    }
                    pg.put(&bmp, info.x, info.y, info.op);
                    placed += 1;
                }
                _ => {}
            }
            Ok(())
        };
        if let Err(e) = step() { error.get_or_insert(e); }
        if s.kind == 49 && s.page == page { break; }
    }
    let mut out = out.ok_or(error.unwrap_or("JBIG2 のページがありません"))?;
    if let Some(e) = error && placed == 0 { return Err(e); }
    if grow && stripe_end > 0 {
        doc.bud.size(out.w as i64, (stripe_end as i64 - out.h as i64).max(0))?;
        out.d.resize(stripe_end * out.bpl, if fill { 0xFF } else { 0 });
        out.h = stripe_end;
    }
    Ok(out)
}
