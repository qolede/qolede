// 【追加 0.9691】【変更 0.9692】SFC の第 2 段 (処理全般の WASM 化 5 の SFC の残り)。第 1 段 (0.6951、sxf_text.rs) が切り分けたフィーチャの
// 引数の数を、ここで読んでおく。読みはここ 1 か所で、JS (sxf-sfc.ts の SxfFeatureParser) は読んだ数から図形を作るだけにする。
//
// 0.9681 までは JS が、切り分けで作った引数の文字ごとに SxfFeatureParser の parseInt(stripQuotes(s))・parseFloat(stripQuotes(s))・
// parseDoubleList(s)・parseIntList(s) を呼んでいた。0.9691 は線・円など 8 つの形の素直な数だけをここで読み、ほかは JS に残した。
// 0.9692 からは、どのフィーチャのどの引数も、JS の parseInt・parseFloat・trim と同じ決まりでここが読む (JS の読みは消した)。
//
// 引数ごとに VALS (f64) に 3 つ [I, D, L] を置く (cad/sxf/text.rs の emit_inst が、mode 4 (SFC)・5 (P21 のフィーチャの形) のとき記録 8 に値の始めを書く)。
//   I = parseInt(stripQuotes(s))、D = parseFloat(stripQuotes(s))、
//   L = 並びの位置 (無ければ -1)。位置には [DL の個数, DL …, IL の個数, IL …] (DL = parseDoubleList(s)、IL = parseIntList(s))。
//   stripQuotes(s) を trim したものが空でなく ( ) , # のどれも含まないときは並びを置かない。そのとき DL は D (NaN なら空)、IL は [I] と同じになる
//   (JS の SxfFeat.DL・IL がそう組む)。
use crate::cad::sxf::text::P;
use std::vec::Vec;

/// JS の空白 (String.prototype.trim と parseInt・parseFloat が飛ばすもの: WhiteSpace と LineTerminator)
#[inline]
fn js_ws(c: char) -> bool {
    matches!(c, '\t' | '\n' | '\u{b}' | '\u{c}' | '\r' | ' ' | '\u{a0}' | '\u{1680}' | '\u{2000}'..='\u{200a}'
        | '\u{2028}' | '\u{2029}' | '\u{202f}' | '\u{205f}' | '\u{3000}' | '\u{feff}')
}
/// trim (ASCII の空白だけなら速い道。端が ASCII でなければ文字ごとに見る)
#[inline]
fn jtrim(s: &str) -> &str {
    let b = s.as_bytes();
    let (mut a, mut e) = (0, b.len());
    while a < e { let c = b[a]; if c == b' ' || (9..=13).contains(&c) { a += 1; } else if c < 0x80 { break; } else { return s.trim_matches(js_ws); } }
    while e > a { let c = b[e - 1]; if c == b' ' || (9..=13).contains(&c) { e -= 1; } else if c < 0x80 { break; } else { return s.trim_matches(js_ws); } }
    &s[a..e]
}
/// p21StripQuotes (trim の後、両端が ' なら外す)
fn strip_quotes(s: &str) -> &str {
    let t = jtrim(s);
    if t.len() >= 2 && t.starts_with('\'') && t.ends_with('\'') { &t[1..t.len() - 1] } else { t }
}

/// parseInt(s) (基数を渡さない形: 前の空白を飛ばし、符号、0x・0X なら 16 進、ほかは 10 進。数字が無ければ NaN)
pub(crate) fn parse_int(s: &str) -> f64 {
    let b = s.as_bytes();
    let t = if b.first().is_none_or(|&c| c > b' ' && c < 0x80) { b } else { s.trim_start_matches(js_ws).as_bytes() };
    let n = t.len();
    let mut i = 0;
    let mut neg = false;
    if i < n && (t[i] == b'-' || t[i] == b'+') { neg = t[i] == b'-'; i += 1; }
    let v = if i + 1 < n && t[i] == b'0' && (t[i + 1] | 0x20) == b'x' {
        i += 2;
        let s0 = i;
        while i < n && t[i].is_ascii_hexdigit() { i += 1; }
        if i == s0 { return f64::NAN; }
        hex_value(&t[s0..i])
    } else {
        let s0 = i;
        while i < n && t[i].is_ascii_digit() { i += 1; }
        if i == s0 { return f64::NAN; }
        if i - s0 <= 15 {
            let mut v = 0f64;
            for &c in &t[s0..i] { v = v * 10.0 + (c - b'0') as f64; }
            v
        } else {
            // 16 桁以上は桁の文字を f64 に直す (JS と同じく正しく丸める)
            unsafe { std::str::from_utf8_unchecked(&t[s0..i]) }.parse::<f64>().unwrap_or(f64::NAN)
        }
    };
    if neg { -v } else { v }
}
/// 16 進の数字の並びの値 (JS と同じく最も近い f64 に丸める。偶数への丸め)
fn hex_value(d: &[u8]) -> f64 {
    let mut i = 0;
    while i < d.len() && d[i] == b'0' { i += 1; }
    let mut acc: u128 = 0;
    let mut k = 0;
    while i < d.len() && k < 30 { acc = (acc << 4) | (d[i] as char).to_digit(16).unwrap() as u128; i += 1; k += 1; }
    let rem = d.len() - i;
    if rem > 0 && d[i..].iter().any(|&c| c != b'0') { acc |= 1; }   // 残りの桁の 0 でない印 (120 ビットの下に置くので丸めの向きにだけ効く)
    let v = acc as f64;
    if rem == 0 || v == 0.0 { return v; }
    let e = 4 * rem;
    if e > 2000 { return f64::INFINITY; }
    let mut r = v;
    let mut left = e as i32;
    while left > 0 { let s = left.min(1000); r *= 2f64.powi(s); left -= s; }
    r
}
/// parseFloat(s) (前の空白を飛ばし、Infinity か、最も長い 10 進の数の頭)
pub(crate) fn parse_float(s: &str) -> f64 {
    let t = s.trim_start_matches(js_ws);
    let b = t.as_bytes();
    let (neg, rest) = match b.first() { Some(b'-') => (true, &t[1..]), Some(b'+') => (false, &t[1..]), _ => (false, t) };
    if rest.starts_with("Infinity") { return if neg { f64::NEG_INFINITY } else { f64::INFINITY }; }
    crate::cad::sxf::text::js_float(b)
}

/// 数の書き方 [+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)? に全体が合うか (合えば parseFloat は Rust の f64 の読みと同じ値。どちらも正しく丸める)
fn is_plain(t: &[u8]) -> bool {
    let n = t.len();
    let mut i = 0;
    if i < n && (t[i] == b'+' || t[i] == b'-') { i += 1; }
    let ds = i;
    while i < n && t[i].is_ascii_digit() { i += 1; }
    let int_digits = i > ds;
    let mut frac_digits = false;
    if i < n && t[i] == b'.' { i += 1; let fs = i; while i < n && t[i].is_ascii_digit() { i += 1; } frac_digits = i > fs; }
    if !int_digits && !frac_digits { return false; }
    if i < n && (t[i] | 0x20) == b'e' {
        i += 1;
        if i < n && (t[i] == b'+' || t[i] == b'-') { i += 1; }
        let es = i;
        while i < n && t[i].is_ascii_digit() { i += 1; }
        if i == es { return false; }
    }
    i == n
}
/// 引数 1 つの [I, D, L] (と並び) を out に足す
fn arg_vals(raw: &str, out: &mut Vec<f64>) {
    let st = strip_quotes(raw);
    // 速い道: 引用符を外した中身が空白の無い素直な数なら、parseFloat は f64 の読み、並びは無い (DL = [D]、IL = [I])
    if is_plain(st.as_bytes()) {
        out.push(parse_int(st));
        out.push(st.parse::<f64>().unwrap_or(f64::NAN));
        out.push(-1.0);
        return;
    }
    out.push(parse_int(st));
    out.push(parse_float(st));
    let tt = jtrim(st);
    if !tt.is_empty() && !tt.bytes().any(|c| c == b'(' || c == b')' || c == b',' || c == b'#') { out.push(-1.0); return; }
    out.push(0.0);   // L (args_vals が VALS の中の位置にする)。続けて [DL の個数, DL …, IL の個数, IL …]
    let mut s1 = st;
    if s1.starts_with('(') { s1 = &s1[1..]; }
    if s1.ends_with(')') { s1 = &s1[..s1.len() - 1]; }
    // parseDoubleList: , で分け、trim して parseFloat、NaN は除く
    let at = out.len();
    out.push(0.0);
    let mut c = 0;
    for p in s1.split(',') { let v = parse_float(jtrim(p)); if !v.is_nan() { out.push(v); c += 1; } }
    out[at] = c as f64;
    // parseIntList: , で分け、trim して空は除き、頭の # を 1 つ外して parseInt (NaN も残す)
    let at2 = out.len();
    out.push(0.0);
    let mut c2 = 0;
    for p in s1.split(',') {
        let p = jtrim(p);
        if p.is_empty() { continue; }
        let p = p.strip_prefix('#').unwrap_or(p);
        out.push(parse_int(p));
        c2 += 1;
    }
    out[at2] = c2 as f64;
}

/// フィーチャの引数の全部を読んで out に並べる (引数ごとに [I, D, L])。並びは引数の 3 つの後ろにまとめて置く
pub(crate) fn args_vals(ps: &[P], buf: &[u8], own: &[u8], out: &mut Vec<f64>) {
    let base = out.len();
    out.resize(base + 3 * ps.len(), 0.0);
    let mut tmp: Vec<f64> = Vec::with_capacity(8);
    for (k, p) in ps.iter().enumerate() {
        let b = match *p { P::Slice(x, y) => &buf[x..y], P::Owned(x, y) => &own[x..y] };
        // 速い道: '数' か 数 (ASCII の素直な数) は、ここで直に置く (arg_vals の速い道と同じ値)
        let mut q = b;
        if q.len() >= 2 && q[0] == b'\'' && q[q.len() - 1] == b'\'' { q = &q[1..q.len() - 1]; }
        if is_plain(q) {
            let st = unsafe { std::str::from_utf8_unchecked(q) };
            out[base + 3 * k] = parse_int(st);
            out[base + 3 * k + 1] = st.parse::<f64>().unwrap_or(f64::NAN);
            out[base + 3 * k + 2] = -1.0;
            continue;
        }
        tmp.clear();
        match std::str::from_utf8(b) {
            Ok(s) => arg_vals(s, &mut tmp),
            Err(_) => arg_vals(&String::from_utf8_lossy(b), &mut tmp),
        }
        out[base + 3 * k] = tmp[0];
        out[base + 3 * k + 1] = tmp[1];
        if tmp[2] < 0.0 { out[base + 3 * k + 2] = -1.0; continue; }
        let at = out.len();
        out[base + 3 * k + 2] = at as f64;
        out.extend_from_slice(&tmp[3..]);
    }
}
