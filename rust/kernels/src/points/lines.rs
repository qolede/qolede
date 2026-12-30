// 【追加 0.11942】文字の形式の点群 (OBJ の頂点・PTX・文字の PLY・文字の PCD) の点の行を読んで、間引き (points/thin.rs の Sampler) に足す所。
// src/app/formats/points/point-read.ts の readObj・readPtx・plyLine・pcdLine と、行の欄を読む src/common/num-text.ts の WsFields
// (0.503〜0.11611) をそのまま写した。移す前の TypeScript は tests/unit/ref/points-11941/point-read.ts に凍結し、試験 wasm-kernels-11941 が結果を比べる。
// JS はファイルを流して読んだバイトをそのまま渡す (前は TextDecoder で文字にし、行ごとに文字列を作っていた)。UTF-8 のバイトのまま読むので:
//   ・行は 0x0A で分ける (UTF-8 の続きのバイトには現れない)。先頭の BOM は TextDecoder と同じく捨てる
//   ・空白は JS の \s・trim と同じ文字 (jsnum.rs の ws_len)。正しくないバイトは空白でも数でもない (前は U+FFFD になり、数でなかった)
//   ・ファイルの終わりで文字の途中のバイトは捨てる (前は TextDecoder が溜めたまま出さなかった)
use crate::base::jsnum::{js_number, js_round, ws_len, ws_len_back};
use crate::points::thin::{s as sampler, to_i32};
use crate::points::e57_feed::js_min;
use crate::points::textpts::fast_decimal;

const OBJ: u32 = 0;
const PTX: u32 = 1;
const PLY: u32 = 2;   // ほかは PCD (3)

/// 1 行を空白で区切った欄 (WsFields と同じ: num(i) は Number(line.trim().split(/\s+/)[i])、count は split の並びの長さ)
struct Fields { at: Vec<(usize, usize)> }
impl Fields {
    fn set(&mut self, s: &[u8]) {   // 行を空白で区切り、各欄の始まりと終わりを控える
        self.at.clear();
        let mut i = 0;
        while i < s.len() {
            let w = ws_len(s, i);
            if w > 0 { i += w; continue; }
            let a = i;
            i += 1;
            while i < s.len() { let c = s[i]; if (c <= 32 || c >= 0xC2) && ws_len(s, i) > 0 { break; } i += 1; }
            self.at.push((a, i));
        }
    }
    fn count(&self) -> usize { self.at.len().max(1) }   // 空の行は 1 (split が [''] を返す)
    /// 欄 i の数。無い欄は NaN、空の行の 0 番目は 0
    #[inline]
    fn num(&self, s: &[u8], i: usize) -> f64 {
        let Some(&(a, b)) = self.at.get(i) else { return if self.at.is_empty() && i == 0 { 0.0 } else { f64::NAN } };
        let v = fast_decimal(s, a, b);
        if !v.is_nan() { v } else { js_number(&s[a..b]) }
    }
}
pub(crate) fn trim(s: &[u8]) -> &[u8] {   // String.prototype.trim
    let (mut a, mut b) = (0, s.len());
    while a < b { let w = ws_len(&s[..b], a); if w == 0 { break; } a += w; }
    while b > a { let w = ws_len_back(&s[a..b], b - a); if w == 0 { break; } b -= w; }
    &s[a..b]
}
/// 行が ^[ \t]*c[ \t] に合うか (OBJ の v・f の行。vn・vt は合わない)
fn head_is(s: &[u8], c: u8) -> bool {
    let i = s.iter().position(|&x| x != 32 && x != 9).unwrap_or(s.len());
    i + 1 < s.len() && s[i] == c && (s[i + 1] == 32 || s[i + 1] == 9)
}

struct Lines {   // 点群の文字を行ごとに読む作業の状態
    mode: u32,
    k: f64,               // 間引きの間隔
    f: Fields,
    rest: Vec<u8>,        // まだ改行の来ない行
    fresh: bool,          // まだ先頭 (BOM を見る)
    lines: f64,           // 読んだ行の数 (進み具合)
    row: f64,             // PLY・PCD の点の行の数。OBJ・PTX は間引くときの点の番号
    bad: f64,             // OBJ の数でない行・PCD の値の数の足りない行
    faces: f64,           // OBJ の面
    col_max: f64,         // 色の最大 (0 のままなら色を持たない)
    csc: f64,             // OBJ の色に掛ける数 (0〜1 の色なら 255)
    hdr: f64, cols: f64, rows: f64, left: f64, scans: f64,   // PTX: 見出しの何行目か・列と行の数・走査の残りの点・走査の数
    m: [f64; 16],         // PTX の走査の行列 (行が先)
    vn: f64, skip: f64, skipped: f64,   // PLY: 頂点の数・頂点より前の行の数・飛ばした行の数
    ix: [i32; 7],         // PLY: x y z 赤 緑 青 強度 の欄。PCD: x y z 色 強度 の欄 (無ければ -1)
    conv: [u32; 3],       // PLY の色の換え方 (0 そのまま・1 × 255 を丸める・2 16 ビット → 8 ビット)
    rgb_float: bool,      // PCD の色が float の形に詰めてある
    ncols: f64,           // PCD の 1 行の値の数
}
static mut L: Option<Lines> = None;

/// 読みを始める。d: OBJ は [k, 色に掛ける数]、PTX は [k]、PLY は [k, 頂点の数, 飛ばす行の数, 欄 × 7, 色の換え方 × 3]、
/// PCD は [k, 1 行の値の数, 欄 (x y z 色 強度), 色が float なら 1]
/// # Safety
/// d は n 個の f64
#[unsafe(no_mangle)]
pub unsafe extern "C" fn pts_lines_begin(mode: u32, d: *const f64, n: usize) { unsafe {
    let d = std::slice::from_raw_parts(d, n);
    let mut l = Lines {
        mode, k: d[0], f: Fields { at: Vec::new() }, rest: Vec::new(), fresh: true, lines: 0.0, row: 0.0, bad: 0.0, faces: 0.0, col_max: 0.0, csc: 1.0,
        hdr: 0.0, cols: 0.0, rows: 0.0, left: 0.0, scans: 0.0, m: [0.0; 16], vn: 0.0, skip: 0.0, skipped: 0.0,
        ix: [-1; 7], conv: [0; 3], rgb_float: false, ncols: 0.0,
    };
    match mode {
        OBJ => l.csc = d[1],
        PTX => {}
        PLY => {
            l.vn = d[1]; l.skip = d[2];
            for q in 0..7 { l.ix[q] = d[3 + q] as i32; }
            for q in 0..3 { l.conv[q] = d[10 + q] as u32; }
        }
        _ => {
            l.ncols = d[1];
            for q in 0..5 { l.ix[q] = d[2 + q] as i32; }
            l.rgb_float = d[7] != 0.0;
        }
    }
    L = Some(l);
}}

impl Lines {
    fn line(&mut self, s: &[u8]) {   // 1 行を形式ごとの読みに渡す
        match self.mode { OBJ => self.obj(s), PTX => self.ptx(s), PLY => self.ply(s), _ => self.pcd(s) }
    }
    /// OBJ・PTX の間引き: k が 1 なら全部、2 以上なら番号が k で割り切れるものだけ (番号は k が 2 以上のときだけ進める)
    #[inline]
    fn drop_row(&mut self) -> bool {
        if self.k <= 1.0 { return false; }
        let i = self.row;
        self.row += 1.0;
        i % self.k != 0.0
    }
    fn see_color(&mut self, c: [f64; 3]) { for v in c { if v > self.col_max { self.col_max = v; } } }   // 色の最大を控える
    /// OBJ: 頂点 (v x y z [r g b]) だけを点に。面 (f) は数えるだけ
    fn obj(&mut self, s: &[u8]) {
        if head_is(s, b'f') { self.faces += 1.0; return; }
        if !head_is(s, b'v') || self.drop_row() { return; }
        self.f.set(s);
        let (x, y, z) = (self.f.num(s, 1), self.f.num(s, 2), self.f.num(s, 3));
        if !(x.is_finite() && y.is_finite() && z.is_finite()) { self.bad += 1.0; return; }
        let mut c = [0.0; 3];
        if self.f.count() >= 7 { for (q, v) in c.iter_mut().enumerate() { *v = js_min(255.0, js_round(self.f.num(s, 4 + q) * self.csc)); } }
        self.see_color(c);
        sampler().add(x, y, z, c[0], c[1], c[2], 0.0, 0.0);
    }
    /// PTX: 走査ごとの見出し 10 行 (1 列数・2 行数・3〜6 走査の位置と軸・7〜10 行列) と点。点は走査の行列で全体の座標へ
    fn ptx(&mut self, s: &[u8]) {
        let t = trim(s);
        if t.is_empty() { return; }
        if self.left > 0.0 {
            self.left -= 1.0;
            if self.drop_row() { return; }
            self.f.set(t);
            let (x0, y0, z0) = (self.f.num(t, 0), self.f.num(t, 1), self.f.num(t, 2));
            if !(x0.is_finite() && y0.is_finite() && z0.is_finite()) || (x0 == 0.0 && y0 == 0.0 && z0 == 0.0) { return; }   // 0 0 0 は計測できなかった点
            let m = &self.m;
            let x = x0 * m[0] + y0 * m[4] + z0 * m[8] + m[12];
            let y = x0 * m[1] + y0 * m[5] + z0 * m[9] + m[13];
            let z = x0 * m[2] + y0 * m[6] + z0 * m[10] + m[14];
            let c = if self.f.count() >= 7 { [self.f.num(t, 4), self.f.num(t, 5), self.f.num(t, 6)] } else { [0.0; 3] };
            let i = self.f.num(t, 3);
            self.see_color(c);
            sampler().add(x, y, z, c[0], c[1], c[2], if i.is_nan() || i == 0.0 { 0.0 } else { i }, 0.0);
            return;
        }
        self.hdr += 1.0;
        let h = self.hdr as usize;
        if h == 1 { self.cols = js_number(t); }
        else if h == 2 { self.rows = js_number(t); }
        else if h >= 7 {
            self.f.set(t);
            for q in 0..4 { self.m[(h - 7) * 4 + q] = self.f.num(t, q); }
            if h == 10 { self.hdr = 0.0; self.left = self.cols * self.rows; self.scans += 1.0; }
        }
    }
    /// 文字の PLY: 頂点より前の要素の行を飛ばし、頂点の行を点に
    fn ply(&mut self, s: &[u8]) {
        if self.skipped < self.skip { self.skipped += 1.0; return; }
        if self.row % self.k == 0.0 {
            self.f.set(s);
            let g = |q: usize| self.f.num(s, self.ix[q] as usize);
            let mut c = [0.0; 3];
            if self.ix[3] >= 0 && self.ix[4] >= 0 && self.ix[5] >= 0 {
                for q in 0..3 { let v = g(3 + q); c[q] = match self.conv[q] { 1 => js_round(v * 255.0), 2 => (to_i32(v) >> 8) as f64, _ => v }; }
            }
            sampler().add(g(0), g(1), g(2), c[0], c[1], c[2], if self.ix[6] >= 0 { g(6) } else { 0.0 }, 0.0);
        }
        self.row += 1.0;
    }
    /// 文字の PCD: 値の数の足りない行は、ずれた値を座標にしないよう飛ばす
    fn pcd(&mut self, s: &[u8]) {
        if trim(s).is_empty() { return; }
        if self.row % self.k == 0.0 {
            self.f.set(s);
            if (self.f.count() as f64) < self.ncols { self.bad += 1.0; }
            else {
                let g = |q: usize| self.f.num(s, self.ix[q] as usize);
                let mut c = [0.0; 3];
                if self.ix[3] >= 0 {
                    let v = g(3);
                    let u = if !self.rgb_float { to_i32(v) } else if v.is_nan() { 0x7fc0_0000 } else { (v as f32).to_bits() as i32 };
                    c = [((u >> 16) & 255) as f64, ((u >> 8) & 255) as f64, (u & 255) as f64];
                }
                sampler().add(g(0), g(1), g(2), c[0], c[1], c[2], if self.ix[4] >= 0 { g(4) } else { 0.0 }, 0.0);
            }
        }
        self.row += 1.0;
    }
    /// PLY で頂点の数だけ読んだか (その後の行は面などなので読まない)
    fn done(&self) -> bool { self.mode == PLY && !(self.row < self.vn) }
}
/// 終わりの、文字の途中で切れた UTF-8 のバイトの数 (TextDecoder が続きを待って溜めるもの)
pub(crate) fn cut_tail(b: &[u8]) -> usize {
    for n in 1..=3.min(b.len()) {
        let t = &b[b.len() - n..];
        if t[0] < 0x80 { return 0; }
        if t[0] >= 0xC2 { return match std::str::from_utf8(t) { Err(e) if e.valid_up_to() == 0 && e.error_len().is_none() => n, _ => 0 }; }
    }
    0
}
const BOM: [u8; 3] = [0xEF, 0xBB, 0xBF];

/// 続きのバイトを受けて、そろった行を読む。last なら残りも 1 行として読む (改行の無い最後の行。空白だけなら読まない)。
/// 戻り: 1 = もう読まなくてよい (PLY の頂点の数に達した)
/// # Safety
/// b は n バイト
#[unsafe(no_mangle)]
pub unsafe extern "C" fn pts_lines_feed(b: *const u8, n: usize, last: u32) -> u32 { unsafe {
    #[allow(static_mut_refs)]
    let Some(l) = L.as_mut() else { return 1 };
    let mut b = crate::bytes(b, n);
    if l.fresh {
        // 先頭の BOM。片が 3 バイトより短く、まだ決まらなければ次を待つ
        let mut h = std::mem::take(&mut l.rest);
        while h.len() < 3 && !b.is_empty() && BOM.starts_with(&h) { h.push(b[0]); b = &b[1..]; }
        if h.len() < 3 && BOM.starts_with(&h) && last == 0 { l.rest = h; return 0; }
        l.fresh = false;
        if h == BOM { h.clear(); }
        let mut from = 0;   // 先頭の 3 バイトまでの中に改行があれば、そこまでの行を読む
        while let Some(p) = h[from..].iter().position(|&c| c == 10) {
            if l.done() { return 1; }
            l.line(&h[from..from + p]);
            l.lines += 1.0;
            from += p + 1;
        }
        l.rest = h.split_off(from);
    }
    while !l.done() {
        let Some(p) = b.iter().position(|&c| c == 10) else { l.rest.extend_from_slice(b); b = &[]; break };
        if l.rest.is_empty() { l.line(&b[..p]); }
        else { let mut r = std::mem::take(&mut l.rest); r.extend_from_slice(&b[..p]); l.line(&r); r.clear(); l.rest = r; }
        l.lines += 1.0;
        b = &b[p + 1..];
    }
    let _ = b;
    if last != 0 && !l.done() {
        let mut r = std::mem::take(&mut l.rest);
        r.truncate(r.len() - cut_tail(&r));
        if !trim(&r).is_empty() { l.line(&r); }
    }
    l.done() as u32
}}
/// 0 = 行の数 (最後の改行の無い行は含めない)、1 = 点の行の数 (OBJ・PTX は間引いたときだけ)、2 = 飛ばした行の数、3 = OBJ の面の数、4 = 色の最大、
/// 5 = PTX の走査の数、6 = 走査の残りの点の数、7 = PTX の見出しの何行目か
#[unsafe(no_mangle)]
pub extern "C" fn pts_lines_state(i: u32) -> f64 {
    #[allow(static_mut_refs)]
    let Some(l) = (unsafe { L.as_ref() }) else { return 0.0 };
    match i { 0 => l.lines, 1 => l.row, 2 => l.bad, 3 => l.faces, 4 => l.col_max, 5 => l.scans, 6 => l.left, _ => l.hdr }
}
/// OBJ の先頭の見本 (64 KB) の頂点の色の最大 (数でない色があれば NaN)。0〜1 の小数か 0〜255 かを見分ける
/// # Safety
/// b は n バイト
#[unsafe(no_mangle)]
pub unsafe extern "C" fn pts_lines_obj_color_max(b: *const u8, n: usize) -> f64 { unsafe {
    let b = crate::bytes(b, n);
    let b = b.strip_prefix(&BOM).unwrap_or(b);
    let mut mx = 0.0;
    let mut f = Fields { at: Vec::new() };
    for s in b.split(|&c| c == 10) {
        if !head_is(s, b'v') { continue; }
        f.set(s);
        if f.count() >= 7 { for q in 4..7 { mx = crate::points::e57_feed::js_max(mx, f.num(s, q)); } }
    }
    mx
}}
