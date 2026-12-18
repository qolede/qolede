// 【追加 0.9691】SFC の第 2 段 (処理全般の WASM 化 5 の SFC の残り)。第 1 段 (0.6951、sxf_text.rs の sfc) が切り分けたフィーチャのうち、
// 数の多い形の図形 (線・折れ線・円・円弧・スプライン・楕円・楕円弧・文字) の引数の数を、ここで読んでおく。
// 0.9681 までは JS (sxf-sfc.ts の SxfFeatureParser.parseGeometricFeature・textAt) が、切り分けで作った引数の文字ごとに
// parseInt(stripQuotes(s))・parseFloat(stripQuotes(s))・parseDoubleList(s) を呼んでいた。ここは同じ値を返す。
//
// 確かに同じ値になる書き方だけを読む: 引数は (JS の trim() の空白を除いて) 数 '…' か 数 (数 = [+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?)、
// 並びは '(数,数,…)' か (数,数,…) (区切りの前後の空白は可。中が空の () は空の並び)。1 つでも外れた引数があるフィーチャは、前と同じ記録 1 にして
// JS の前の道で読む (ほとんど無い)。
//
// 記録 7 = [7, 印, w1, w2, 名前の番号, 引数の数, 引数の並びの区間 (a, b), 形の番号, 値の始め, 値の数] (sxf_text.rs の sfc が書く)。値は VALS (f64) に、
// 引数の番号の順に、I・F は 1 つ、L は [個数, 値 …]。S・- は書かない (文字は JS が引数の並びの区間から p21ParamList で作る。ここの param_list と同じ分け方)。
// 形の並び (SFC_FAST) と読み方の文字は sxf-sfc.ts の SFC_FAST_SPEC と同じにする。
use crate::sxf_text::{js_int, trim, P};
use std::vec::Vec;

/// (名前, 引数ごとの読み方, 少なくとも要る引数の数)。I = parseInt、F = parseFloat、L = parseDoubleList、S = 文字 (JS が読む)、- = 使わない
pub(crate) const SFC_FAST: [(&[u8], &[u8], usize); 8] = [
    (b"line_feature", b"IIIIFFFF", 8),
    (b"polyline_feature", b"IIII-LL", 7),
    (b"circle_feature", b"IIIIFFF", 7),
    (b"arc_feature", b"IIIIFFFIFF", 10),
    (b"spline_feature", b"IIII--LL", 8),
    (b"ellipse_feature", b"IIIIFFFFF", 9),
    (b"ellipse_arc_feature", b"IIIIFFFFIFFF", 12),
    (b"text_string_feature", b"IIISFFFFFFFII", 10),
];

/// 名前が速く読む形なら、その番号
pub(crate) fn fast_kind(name: &[u8]) -> Option<usize> {
    SFC_FAST.iter().position(|(n, _, _)| *n == name)
}

/// 数の書き方 [+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)? に全体が合うか
fn is_plain(t: &[u8]) -> bool {
    let n = t.len();
    let mut i = 0;
    if i < n && (t[i] == b'+' || t[i] == b'-') { i += 1; }
    let ds = i;
    while i < n && t[i].is_ascii_digit() { i += 1; }
    let int_digits = i > ds;
    let mut frac_digits = false;
    if i < n && t[i] == b'.' {
        i += 1;
        let fs = i;
        while i < n && t[i].is_ascii_digit() { i += 1; }
        frac_digits = i > fs;
    }
    if !int_digits && !frac_digits { return false; }
    if i < n && (t[i] == b'e' || t[i] == b'E') {
        i += 1;
        if i < n && (t[i] == b'+' || t[i] == b'-') { i += 1; }
        let es = i;
        while i < n && t[i].is_ascii_digit() { i += 1; }
        if i == es { return false; }
    }
    i == n
}

/// parseFloat と同じ値 (t は is_plain に合う ASCII。Rust の f64 の読みも正しく丸めるので、同じ 10 進の並びは同じ値になる)
#[inline]
fn plain_float(t: &[u8]) -> f64 {
    unsafe { std::str::from_utf8_unchecked(t) }.parse::<f64>().unwrap_or(f64::NAN)
}

/// p21StripQuotes (trim の後、両端が ' なら外す) の後の中身。数の書き方でなければ None
fn plain_arg(b: &[u8]) -> Option<&[u8]> {
    let (x, y) = trim(b, 0, b.len());
    let mut t = &b[x..y];
    if t.len() >= 2 && t[0] == b'\'' && t[t.len() - 1] == b'\'' { t = &t[1..t.len() - 1]; }
    if is_plain(t) { Some(t) } else { None }
}

/// SxfFeatureParser.parseDoubleList と同じ値 (書き方が外れれば false)。out に [個数, 値 …] を足す
fn plain_list(b: &[u8], out: &mut Vec<f64>) -> bool {
    let (x, y) = trim(b, 0, b.len());
    let mut t = &b[x..y];
    if t.len() >= 2 && t[0] == b'\'' && t[t.len() - 1] == b'\'' { t = &t[1..t.len() - 1]; }
    if t.len() < 2 || t[0] != b'(' || t[t.len() - 1] != b')' { return false; }
    let inner = &t[1..t.len() - 1];
    let at = out.len();
    out.push(0.0);
    let (ia, ib) = trim(inner, 0, inner.len());
    if ia == ib { return true; }   // () は空の並び (''.split(',') = [''] → NaN を除く)
    let mut k = 0usize;
    for part in inner.split(|&c| c == b',') {
        let (pa, pb) = trim(part, 0, part.len());
        let p = &part[pa..pb];
        if !is_plain(p) { out.truncate(at); return false; }
        out.push(plain_float(p));
        k += 1;
    }
    out[at] = k as f64;
    true
}

/// 速く読む形のフィーチャの値を out に並べる。読めない引数があれば false (out は元の長さに戻す)
pub(crate) fn fast_vals(kind: usize, ps: &[P], s: &[u8], own: &[u8], out: &mut Vec<f64>) -> bool {
    let (_, spec, min) = SFC_FAST[kind];
    if ps.len() < min { return false; }
    let at = out.len();
    for (i, p) in ps.iter().enumerate().take(spec.len()) {
        let b = match *p { P::Slice(x, y) => &s[x..y], P::Owned(x, y) => &own[x..y] };
        let ok = match spec[i] {
            b'I' => match plain_arg(b).and_then(js_int) { Some(v) => { out.push(v); true } None => false },
            b'F' => match plain_arg(b) { Some(t) => { out.push(plain_float(t)); true } None => false },
            b'L' => plain_list(b, out),
            _ => true,
        };
        if !ok { out.truncate(at); return false; }
    }
    true
}
