// 【追加 0.1597】文字の点群 (xyz・csv・txt・pts) の速い道: 行に分け、欄の位置を数え、数を読む。
// src/app/formats/points/point-read.ts の textFields・fieldNum と src/common/num-text.ts の fastDecimalBytes・numberAtBytes
// (0.986〜0.1596) を写した。速い道は、数字・符号・小数点・e・空白・区切りだけの行 (欄は 64 まで)。
// 【変更 0.11971】読んだ点は、そのまま間引き (points/thin.rs の Sampler) に足す (textpts_begin・textpts_feed)。速い道で読めない行もここで読む
// (readText の splitQuoted・slowLine・色の換算。0.11951 までの TypeScript は tests/unit/ref/points-11971/point-read.ts)。
use crate::base::jsnum::{js_number as js_number_any, js_round, ws_len};
use crate::points::thin::{s as sampler, to_i32};
use crate::points::lines::{cut_tail, trim};

const P10: [f64; 23] = [1e0, 1e1, 1e2, 1e3, 1e4, 1e5, 1e6, 1e7, 1e8, 1e9, 1e10, 1e11, 1e12, 1e13, 1e14, 1e15, 1e16, 1e17, 1e18, 1e19, 1e20, 1e21, 1e22];   // 10 の 0〜22 乗 (f64 でちょうど表せる範囲。この範囲の掛け算・割り算は正しく丸まる)

/// fastDecimalBytes と同じ (読めなければ NaN)
pub(crate) fn fast_decimal(b: &[u8], st: usize, en: usize) -> f64 {   // 15 桁までの仮数と 4 桁までの指数だけを読む速い道。仮数 × 10^指数 の指数が ±22 を超えるときと、形が違うときは NaN (遅い道へ)
    let mut i = st;
    if i >= en { return f64::NAN; }
    let mut c = b[i];
    let neg = c == 45;
    if c == 45 || c == 43 { i += 1; if i >= en { return f64::NAN; } c = b[i]; }
    let (mut m, mut digits, mut e) = (0f64, 0i32, 0i32);
    while c.is_ascii_digit() {
        m = m * 10.0 + (c - 48) as f64; digits += 1;
        i += 1; if i >= en { break; }
        c = b[i];
    }
    if i < en && c == 46 {
        i += 1;
        while i < en {
            c = b[i];
            if !c.is_ascii_digit() { break; }
            m = m * 10.0 + (c - 48) as f64; digits += 1; e -= 1; i += 1;
        }
    }
    if digits == 0 || digits > 15 { return f64::NAN; }
    if i < en {
        c = b[i];
        if c != 101 && c != 69 { return f64::NAN; }
        i += 1; if i >= en { return f64::NAN; }
        c = b[i];
        let mut eneg = false;
        if c == 45 || c == 43 { eneg = c == 45; i += 1; if i >= en { return f64::NAN; } }
        let (mut x, mut xd) = (0i32, 0i32);
        while i < en {
            c = b[i];
            if !c.is_ascii_digit() { return f64::NAN; }
            x = x * 10 + (c - 48) as i32; i += 1;
            xd += 1; if xd > 4 { return f64::NAN; }
        }
        if xd == 0 { return f64::NAN; }
        e += if eneg { -x } else { x };
    }
    let v = if m == 0.0 { 0.0 } else if e == 0 { m } else if e > 0 && e <= 22 { m * P10[e as usize] } else if (-22..0).contains(&e) { m / P10[(-e) as usize] } else { return f64::NAN; };   // 仮数は 15 桁まで (2^53 未満) なので誤差無く表せ、10 の累乗との 1 回の掛け算・割り算は正しく丸まる
    if neg { -v } else { v }
}

/// JS の Number(文字) と同じ値。ここに来るのは数字・符号・小数点・e・(区切りがあるときは欄の中の) 空白だけの欄
pub(crate) fn number_at(b: &[u8], st: usize, en: usize) -> f64 {
    let v = fast_decimal(b, st, en);
    if !v.is_nan() { return v; }
    js_number(&b[st..en])
}
/// Number(s) (s は上のバイトだけ)。前後の空白は除く。空なら 0。Rust の正しく丸める読み (f64::from_str) は、JS が受け取る形
/// ([+-]? (数字+ [. 数字*] | . 数字+) [eE [+-]? 数字+]) では同じ値。JS が受け取らない形 (Rust だけが受け取る形は無いが、念のため) は NaN
fn js_number(s: &[u8]) -> f64 {
    let (mut a, mut z) = (0, s.len());
    while a < z && matches!(s[a], 32 | 9 | 13) { a += 1; }
    while z > a && matches!(s[z - 1], 32 | 9 | 13) { z -= 1; }
    let t = &s[a..z];
    if t.is_empty() { return 0.0; }
    // 形を確かめる (JS の StrDecimalLiteral。Infinity は来ない)
    let mut i = 0;
    if t[i] == b'+' || t[i] == b'-' { i += 1; }
    let d0 = i; while i < t.len() && t[i].is_ascii_digit() { i += 1; }
    let int_digits = i - d0;
    let mut frac_digits = 0;
    if i < t.len() && t[i] == b'.' { i += 1; let f0 = i; while i < t.len() && t[i].is_ascii_digit() { i += 1; } frac_digits = i - f0; }
    if int_digits + frac_digits == 0 { return f64::NAN; }
    if i < t.len() && (t[i] == b'e' || t[i] == b'E') {
        i += 1;
        if i < t.len() && (t[i] == b'+' || t[i] == b'-') { i += 1; }
        let e0 = i; while i < t.len() && t[i].is_ascii_digit() { i += 1; }
        if i == e0 { return f64::NAN; }
    }
    if i != t.len() { return f64::NAN; }
    std::str::from_utf8(t).ok().and_then(|x| x.parse::<f64>().ok()).unwrap_or(f64::NAN)
}

/// textFields と同じ。欄の数 (読めない行は 0)
fn text_fields(s: &[u8], mut a: usize, mut b: usize, delim: i32, fs: &mut [usize; 64], fe: &mut [usize; 64]) -> usize {   // 区切り delim が負なら空白 (空白・タブ・CR) で分け、続く空白は 1 つの区切りとみなす。区切りがあれば区切りで分け、欄の中の空白は除く。 数に使う文字以外のバイトがあれば 0 (速い道で読めない)。欄の位置は fs (始め)・fe (終わり) に 64 まで入れる
    let mut nf = 0usize;
    let ok = |c: u8| c.is_ascii_digit() || c == 46 || c == 45 || c == 43 || c == 101 || c == 69;
    if delim < 0 {
        let mut st: isize = -1;
        for i in a..b {
            let c = s[i];
            if c == 32 || c == 9 || c == 13 {
                if st >= 0 { if nf < 64 { fs[nf] = st as usize; fe[nf] = i; } nf += 1; st = -1; }
            } else if ok(c) { if st < 0 { st = i as isize; } } else { return 0; }
        }
        if st >= 0 { if nf < 64 { fs[nf] = st as usize; fe[nf] = b; } nf += 1; }
        if nf == 0 { fs[0] = a; fe[0] = a; nf = 1; }
    } else {
        while a < b && matches!(s[a], 32 | 9 | 13) { a += 1; }
        while b > a && matches!(s[b - 1], 32 | 9 | 13) { b -= 1; }
        let (mut st, mut en): (isize, usize) = (-1, 0);
        for i in a..b {
            let c = s[i];
            if c as i32 == delim {
                if nf < 64 { if st >= 0 { fs[nf] = st as usize; fe[nf] = en; } else { fs[nf] = i; fe[nf] = i; } }
                nf += 1; st = -1;
            } else if c == 32 || c == 9 || c == 13 {
            } else if ok(c) { if st < 0 { st = i as isize; } en = i + 1; } else { return 0; }
        }
        if nf < 64 { if st >= 0 { fs[nf] = st as usize; fe[nf] = en; } else { fs[nf] = b; fe[nf] = b; } }
        nf += 1;
    }
    if nf <= 64 { nf } else { 0 }
}

/// 読みの途中の状態 (textpts_begin で始め、textpts_feed で続きを読む)
struct Rows {
    nl: u8,               // 改行のバイト (LF か、CR だけの文字なら CR)
    delim: i32,           // 区切りの文字 (負なら空白)
    cols: [i32; 8],       // x y z r g b i c の欄の番号 (無ければ -1)
    skip: f64,            // まだ飛ばす行の数
    line_no: f64,         // 次の点の行の番号
    k: f64,               // 間引き (k 行に 1 行)
    bad: f64,             // 数として読めず飛ばした行の数
    cs: f64,              // 色に掛ける数 (0〜1 の小数の色なら 255)
    wide: bool,           // 色が 16 ビット
    c16: f64,             // 色の最大
    carry: Vec<u8>,       // まだ改行の来ない行
    first: bool,          // まだ先頭 (BOM を見る)
    fs: [usize; 64], fe: [usize; 64],
    slow: Slow,
}
/// 遅い道で分けた欄 (buf の中の位置)
#[derive(Default)]
struct Slow { at: Vec<(usize, usize)>, buf: Vec<u8> }
static mut ROWS: Option<Rows> = None;

impl Slow {
    /// 前後の空白を除いた行を欄に分ける。区切りが空白なら続く空白を 1 つの区切りに、文字なら 1 つずつ (二重引用符の中の区切りは除く。RFC 4180)
    fn split(&mut self, l: &[u8], delim: i32) {
        self.at.clear(); self.buf.clear();
        if delim < 0 {
            self.buf.extend_from_slice(l);
            let (mut a, mut i) = (0, 0);
            while i < l.len() {
                let mut w = ws_len(l, i);
                if w == 0 { i += 1; continue; }
                self.at.push((a, i));
                while w > 0 { i += w; w = if i < l.len() { ws_len(l, i) } else { 0 }; }
                a = i;
            }
            self.at.push((a, l.len()));
            return;
        }
        let d = delim as u8;
        let (mut a, mut quoted, mut i) = (0, false, 0);
        while i < l.len() {
            let c = l[i];
            i += 1;
            if quoted {
                if c != b'"' { self.buf.push(c); } else if l.get(i) == Some(&b'"') { self.buf.push(b'"'); i += 1; } else { quoted = false; }
            } else if c == b'"' && trim(&self.buf[a..]).is_empty() { quoted = true; self.buf.truncate(a); }
            else if c == d { self.at.push((a, self.buf.len())); a = self.buf.len(); }
            else { self.buf.push(c); }
        }
        self.at.push((a, self.buf.len()));
    }
    fn get(&self, i: i32) -> Option<&[u8]> { self.at.get(i as usize).map(|&(a, b)| trim(&self.buf[a..b])) }   // 欄 i の文字 (前後の空白を除く。無ければ None)
    /// 欄 i の数 (欄の番号が無ければ 0、行に欄が無ければ NaN、空の欄は 0)
    fn num(&self, i: i32) -> f64 { if i < 0 { 0.0 } else { self.get(i).map_or(f64::NAN, js_number_any) } }
}

impl Rows {
    /// 1 行を点にする (飛ばす行・空の行・間引く行は読まない)
    fn line(&mut self, s: &[u8]) {
        if self.skip > 0.0 { self.skip -= 1.0; return; }
        if s.is_empty() || s == b"\r" { return; }
        let idx = self.line_no; self.line_no += 1.0;
        // k (間引き) は 1 以上の整数なので整数の割り算で足りる (f64 の % は wasm では遅い)
        if self.k > 1.0 && !(idx as u64).is_multiple_of(self.k as u64) { return; }
        let nf = text_fields(s, 0, s.len(), self.delim, &mut self.fs, &mut self.fe);
        if nf == 0 { self.slow(s); return; }
        let (fs, fe) = (&self.fs, &self.fe);
        let c = self.cols;
        // x・y・z の欄が無いか空なら「数として読めない」
        if (0..3).any(|q| { let i = c[q] as usize; i >= nf || fs[i] == fe[i] }) { self.bad += 1.0; return; }
        // r g b i c の欄: 番号が無ければ 0、行に欄が無ければ NaN、空の欄は 0
        let num = |q: usize| -> f64 { let i = c[q]; if i < 0 { 0.0 } else { let i = i as usize; if i >= nf { f64::NAN } else if fs[i] == fe[i] { 0.0 } else { number_at(s, fs[i], fe[i]) } } };
        let v = [num(0), num(1), num(2), num(3), num(4), num(5), num(6), num(7)];
        self.point(v);
    }
    /// 速い道で読めない行 (引用符・点名・全角の空白など)。正しくない UTF-8 は U+FFFD (数でない文字) にして読む
    fn slow(&mut self, s: &[u8]) {
        let t = String::from_utf8_lossy(s);
        self.slow.split(trim(t.as_bytes()), self.delim);
        let (w, c) = (&self.slow, self.cols);
        if (0..3).any(|q| w.get(c[q]).is_none_or(|v| v.is_empty())) { self.bad += 1.0; return; }
        let v = c.map(|i| w.num(i));
        self.point(v);
    }
    fn point(&mut self, v: [f64; 8]) {   // 点 1 つの色を 0〜255 にそろえて溜め場へ渡す (座標が数でなければ数えて捨てる)
        if !(v[0].is_finite() && v[1].is_finite() && v[2].is_finite()) { self.bad += 1.0; return; }
        // 色を 0〜255 にする。16 ビットの色 (先頭の行に 255 を超える値がある、またはこの値が 255 を超える) は上の 8 ビット
        let mut c = [0.0; 3];
        for q in 0..3 {
            let r = js_round(v[3 + q] * self.cs);
            if r > self.c16 { self.c16 = r; }
            let e = if self.wide || r > 255.0 { (to_i32(r) >> 8) as f64 } else { r };
            c[q] = if e.is_nan() { 0.0 } else { e.min(255.0).max(0.0).trunc() };   // 数でない色は 0
        }
        sampler().add(v[0], v[1], v[2], c[0], c[1], c[2], v[6], v[7]);
    }
}

/// 文字の点群の行の読みを始める (点は pts_new の間引きに足す)。cols: x y z r g b i c の欄の番号 (無ければ -1)。skip: 飛ばす行の数 (見出しなど)。
/// k: 間引き (k 行に 1 行)。cs: 色に掛ける数。wide: 色が 16 ビットなら 1
/// # Safety
/// cols は 8 個の i32
#[unsafe(no_mangle)]
pub unsafe extern "C" fn textpts_begin(nl: u32, delim: i32, cols: *const i32, skip: f64, k: f64, cs: f64, wide: u32) { unsafe {
    let mut c = [0i32; 8];
    c.copy_from_slice(std::slice::from_raw_parts(cols, 8));
    ROWS = Some(Rows { nl: nl as u8, delim, cols: c, skip, line_no: 0.0, k, bad: 0.0, cs, wide: wide != 0, c16: 0.0, carry: Vec::new(), first: true, fs: [0; 64], fe: [0; 64], slow: Slow::default() });
}}
/// 続きのバイトを受けて、そろった行を読む。last なら残りも 1 行として読む (改行の無い最後の行。途中で切れた UTF-8 の文字は捨て、空白だけなら読まない)
/// # Safety
/// b は n バイト
#[unsafe(no_mangle)]
pub unsafe extern "C" fn textpts_feed(b: *const u8, n: usize, last: u32) { unsafe {
    #[allow(static_mut_refs)]
    let Some(r) = ROWS.as_mut() else { return };
    let mut b = crate::bytes(b, n);
    if r.first && !b.is_empty() { r.first = false; b = b.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(b); }   // ファイルの頭の BOM
    while let Some(p) = b.iter().position(|&c| c == r.nl) {
        if r.carry.is_empty() { r.line(&b[..p]); }
        else { let mut c = std::mem::take(&mut r.carry); c.extend_from_slice(&b[..p]); r.line(&c); c.clear(); r.carry = c; }
        b = &b[p + 1..];
    }
    r.carry.extend_from_slice(b);
    if last != 0 {
        let mut c = std::mem::take(&mut r.carry);
        c.truncate(c.len() - cut_tail(&c));
        if !trim(&c).is_empty() { r.line(&c); }
    }
}}
/// 0 = 読んだ点の行の数 (間引く前)、1 = 数として読めず飛ばした行の数、2 = 色の最大
#[unsafe(no_mangle)]
pub extern "C" fn textpts_state(i: u32) -> f64 {
    #[allow(static_mut_refs)]
    let Some(r) = (unsafe { ROWS.as_ref() }) else { return 0.0 };
    match i { 0 => r.line_no, 1 => r.bad, _ => r.c16 }
}
