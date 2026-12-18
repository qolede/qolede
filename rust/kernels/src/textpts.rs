// 【追加 0.1597】文字の点群 (xyz・csv・txt・pts) の速い道: 行に分け、欄の位置を数え、数を読む。
// src/app/formats/points/point-read.ts の textFields・fieldNum と src/common/num-text.ts の fastDecimalBytes・numberAtBytes
// (0.986〜0.1596) を写した。速い道で読めない行 (数字・符号・小数点・e・空白・区切り以外のバイトがある、欄が 64 を超える) は
// 行の位置だけを返し、JS が今までの読み方で読む。行を飛ばす数・行の番号・間引きも JS と同じ順で数える。
use crate::{bytes, set_result};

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
    let v = if m == 0.0 { 0.0 } else if e == 0 { m } else if e > 0 && e <= 22 { m * P10[e as usize] } else if e < 0 && e >= -22 { m / P10[(-e) as usize] } else { return f64::NAN; };   // 仮数は 15 桁まで (2^53 未満) なので誤差無く表せ、10 の累乗との 1 回の掛け算・割り算は正しく丸まる
    if neg { -v } else { v }
}

/// JS の Number(文字) と同じ値。ここに来るのは数字・符号・小数点・e・(区切りがあるときは欄の中の) 空白だけの欄
pub(crate) fn number_at(b: &[u8], st: usize, en: usize) -> f64 {
    let v = fast_decimal(b, st, en);
    if v == v { return v; }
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
    match std::str::from_utf8(t).ok().and_then(|x| x.parse::<f64>().ok()) { Some(v) => v, None => f64::NAN }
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

static mut STATE: [f64; 4] = [0.0; 4];   // 次に読む位置・残りの飛ばす行の数・行の番号・上限で止めたか (1)

/// buf の a から、改行 nl ごとに行を読む (最後の改行の後は読まない。last なら残りも 1 行として読む)。
/// cols: x y z r g b i c の欄の番号 (無ければ -1)。skip: まだ飛ばす行の数。line_no: 次の行の番号。k: 間引き (k 行に 1 行)。
/// result は 1 行に 10 個の f64: [種類, x, y, z, r, g, b, i, c, 0]。種類 0 = 速い道で読めた (r〜c は欄の数のまま)、
/// 1 = 数として読めない、2 = 速い道で読めない (x・y に行の始め・終わり。JS が読む)。返すのは行の数
#[no_mangle]
pub unsafe extern "C" fn text_points(buf: *const u8, len: usize, a: usize, nl: u32, delim: i32, cols: *const i32, skip: f64, line_no: f64, k: f64, last: i32, max: usize) -> usize {
    let s = bytes(buf, len);
    let cl = std::slice::from_raw_parts(cols, 8);
    let (mut skip, mut line_no) = (skip, line_no);
    let mut out: Vec<f64> = Vec::new();
    let (mut fs, mut fe) = ([0usize; 64], [0usize; 64]);
    let mut pos = a;
    let (mut seen, mut stopped) = (0usize, false);
    out.reserve(max.min(1 << 16) * 10);
    loop {
        if seen >= max { stopped = true; break; }   // 1 回に読む行の数の上限 (上限で止めたら JS がもう一度呼ぶ)
        seen += 1;
        let (ls, le, more) = match s[pos..].iter().position(|&c| c as u32 == nl) {
            Some(p) => (pos, pos + p, true),
            None => { if last != 0 && pos < s.len() { (pos, s.len(), false) } else { break; } }
        };
        pos = if more { le + 1 } else { le };
        'line: {
            if skip > 0.0 { skip -= 1.0; break 'line; }   // 飛ばす行 (見出しなど) を数え、空の行は行の番号を進めずに捨てる。間引きは行の番号で選ぶ
            if ls == le || (le - ls == 1 && s[ls] == 13) { break 'line; }
            let idx = line_no; line_no += 1.0;
            if k > 1.0 && idx % k != 0.0 { break 'line; }
            let nf = text_fields(s, ls, le, delim, &mut fs, &mut fe);
            if nf == 0 { out.extend_from_slice(&[2.0, ls as f64, le as f64, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0]); break 'line; }
            let (cx, cy, cz) = (cl[0] as usize, cl[1] as usize, cl[2] as usize);
            if cx >= nf || fs[cx] == fe[cx] || cy >= nf || fs[cy] == fe[cy] || cz >= nf || fs[cz] == fe[cz] { out.extend_from_slice(&[1.0; 10]); break 'line; }   // x・y・z の欄が無いか空なら「数として読めない」
            let (x, y, z) = (number_at(s, fs[cx], fe[cx]), number_at(s, fs[cy], fe[cy]), number_at(s, fs[cz], fe[cz]));
            if !(x.is_finite() && y.is_finite() && z.is_finite()) { out.extend_from_slice(&[1.0; 10]); break 'line; }
            let fnum = |q: i32| -> f64 { if q < 0 { 0.0 } else if q as usize >= nf { f64::NAN } else if fs[q as usize] == fe[q as usize] { 0.0 } else { number_at(s, fs[q as usize], fe[q as usize]) } };   // r g b i c の欄: 番号が無ければ 0、欄が足りなければ NaN、空の欄は 0
            out.extend_from_slice(&[0.0, x, y, z, fnum(cl[3]), fnum(cl[4]), fnum(cl[5]), fnum(cl[6]), fnum(cl[7]), 0.0]);
        }
        if !more { break; }
    }
    let n = out.len() / 10;
    let mut v: Vec<u8> = Vec::with_capacity(out.len() * 8);
    for x in &out { v.extend_from_slice(&x.to_le_bytes()); }
    set_result(v);
    STATE = [pos as f64, skip, line_no, if stopped { 1.0 } else { 0.0 }];
    n
}
/// text_points の後の状態 (0 = 次に読む位置、1 = 残りの飛ばす行の数、2 = 次の行の番号、3 = 上限で止めたなら 1)
#[no_mangle]
pub unsafe extern "C" fn text_state(i: usize) -> f64 { STATE[i.min(3)] }
