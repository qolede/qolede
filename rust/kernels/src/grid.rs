// 【追加 0.9701】グリッドデータ (formats/geo/grid-read.ts・grid-view.ts) の数の読みと段彩・3D の網 (作者の依頼 2026-12-18
// 「グリッドデータ (JPGIS・.asc・XYZ) の数の読みと段彩・網の関係の処理を Rust/WebAssembly に移す」)。
// 0.9692 までの TypeScript (tests/unit/ref/grid-read-ts.ts・grid-view-ts.ts に凍結) と 1 ビットも違わない値を返す。
//   ・ESRI ASCII グリッドの値 (grid_asc)・JPGIS の値の並び gml:tupleList (grid_tuples)。JS が文字を区切りの所で切って UTF-8 にして置く。
//     値は JS の Number と同じ読み方 (js_number_full: 前後の空白 (全角の空白なども)・Infinity・0x・0o・0b も)。
//   ・X・Y・Z の文字 (grid_xyz_*): バイトのまま行に分けて読み (TS の xyzFast・xyzOfLine と同じ)、点を溜め、升の幅を決め
//     (grid_xyz_steps)、格子にする (grid_xyz_fill)。ファイルの頭が格子に並んだ X Y Z か (grid_xyz_sniff) も。
// 【変更 0.9701】作者の方針 (2026-12-18「直すときに TS と Rust の両方を触らなくて済むように」) で、TS の予備の読み方は持たない。
//   ・段彩の画像 (grid_shade) と 3D の網 (grid_mesh)。
// 1 つのファイルの読みは 1 つの部品 (openKernels) で行う (状態はこの部品の中だけ)。
use crate::textpts::number_at;

const NODATA_JPGIS: f64 = -9999.0;
const XYZ_NODATA: f32 = -9999.0;

// ---- 共通の置き場 ----
static mut Z: Vec<f32> = Vec::new();        // 格子の値 (row 0 が北)。値なしは NaN
static mut INP: Vec<u8> = Vec::new();       // JS が文字の切れ端を置く受け皿
static mut OUT: [f64; 16] = [0.0; 16];      // 数の結果 (grid_out で読む)
static mut K: usize = 0;                    // 読んだ値の数

fn z() -> &'static mut Vec<f32> { unsafe { &mut *std::ptr::addr_of_mut!(Z) } }
fn inp() -> &'static mut Vec<u8> { unsafe { &mut *std::ptr::addr_of_mut!(INP) } }
fn out() -> &'static mut [f64; 16] { unsafe { &mut *std::ptr::addr_of_mut!(OUT) } }

/// n 升の格子を値なし (NaN) で用意する
#[no_mangle]
pub unsafe extern "C" fn grid_z_new(n: usize) -> *mut f32 { *z() = vec![f32::NAN; n]; K = 0; z().as_mut_ptr() }
#[no_mangle]
pub unsafe extern "C" fn grid_z_ptr() -> *mut f32 { z().as_mut_ptr() }
#[no_mangle]
pub unsafe extern "C" fn grid_z_len() -> usize { z().len() }
#[no_mangle]
pub unsafe extern "C" fn grid_z_free() { *z() = Vec::new(); *inp() = Vec::new(); }
/// len バイトの受け皿 (JS が切れ端を書く)
#[no_mangle]
pub unsafe extern "C" fn grid_in(len: usize) -> *mut u8 { let v = inp(); if v.len() < len { v.resize(len, 0); } v.as_mut_ptr() }
#[no_mangle]
pub unsafe extern "C" fn grid_out(i: usize) -> f64 { out()[i.min(15)] }
#[no_mangle]
pub unsafe extern "C" fn grid_k() -> f64 { K as f64 }

/// 値の範囲と数 (TS の stats と同じ。32 ビットに収まらず無限大になった値は値なしにする)。OUT[0..3] = zmin, zmax, valid
#[no_mangle]
pub unsafe extern "C" fn grid_stats() {
    let (mut lo, mut hi, mut n) = (f64::INFINITY, f64::NEG_INFINITY, 0usize);
    for v in z().iter_mut() {
        if v.is_infinite() { *v = f32::NAN; continue; }
        if *v == *v { n += 1; let d = *v as f64; if d < lo { lo = d; } if d > hi { hi = d; } }
    }
    let o = out();
    if n > 0 { o[0] = lo; o[1] = hi; o[2] = n as f64; } else { o[0] = f64::NAN; o[1] = f64::NAN; o[2] = 0.0; }
}

/// UTF-8 の i バイト目の字と次の位置 (壊れたバイトは U+FFFD として 1 バイト進む。TextDecoder の置き換えと同じく空白でも数字でもない)
fn next_char(b: &[u8], i: usize) -> (u32, usize) {
    let c = b[i];
    if c < 0x80 { return (c as u32, i + 1); }
    let (n, init) = if c & 0xE0 == 0xC0 { (1, (c & 0x1F) as u32) } else if c & 0xF0 == 0xE0 { (2, (c & 0x0F) as u32) } else if c & 0xF8 == 0xF0 { (3, (c & 0x07) as u32) } else { return (0xFFFD, i + 1) };
    if i + n >= b.len() { return (0xFFFD, i + 1); }
    let mut v = init;
    for k in 1..=n { let d = b[i + k]; if d & 0xC0 != 0x80 { return (0xFFFD, i + 1); } v = (v << 6) | (d & 0x3F) as u32; }
    let ok = match n { 1 => v >= 0x80, 2 => v >= 0x800 && !(0xD800..=0xDFFF).contains(&v), _ => (0x10000..=0x10FFFF).contains(&v) };   // 長すぎる書き方・サロゲートは壊れたバイト
    if !ok { return (0xFFFD, i + 1); }
    (v, i + n + 1)
}
/// JS の空白 (String.prototype.trim・正規表現の \s と同じ字)
fn is_js_ws(c: u32) -> bool {
    matches!(c, 9..=13 | 32 | 0xA0 | 0x1680 | 0x2000..=0x200A | 0x2028 | 0x2029 | 0x202F | 0x205F | 0x3000 | 0xFEFF)
}
/// 前後の JS の空白を除いた範囲
fn js_trim(t: &[u8]) -> &[u8] {
    let mut a = 0;
    while a < t.len() { let (c, n) = next_char(t, a); if !is_js_ws(c) { break; } a = n; }
    let mut z = t.len();
    while z > a {
        let mut st = z - 1;   // 最後の字の始まり
        while st > a && t[st] & 0xC0 == 0x80 && z - st < 4 { st -= 1; }
        let (c, n) = next_char(t, st);
        if n != z || !is_js_ws(c) { break; }
        z = st;
    }
    &t[a..z]
}
/// 0x・0o・0b の数 (digits は印の後)。JS と同じく、最も近い double に丸める (ちょうど半分は偶数へ)
fn radix_num(d: &[u8], bits: u32) -> f64 {
    if d.is_empty() { return f64::NAN; }
    let (mut m, mut taken, mut extra, mut sticky) = (0u64, 0u32, 0i32, false);
    for &c in d {
        let v = match c { b'0'..=b'9' => (c - b'0') as u32, b'a'..=b'f' => (c - b'a' + 10) as u32, b'A'..=b'F' => (c - b'A' + 10) as u32, _ => 99 };
        if v >= (1 << bits) { return f64::NAN; }
        for k in (0..bits).rev() {
            let bit = (v >> k) & 1;
            if taken == 0 && bit == 0 { continue; }   // 頭の 0
            if taken < 64 { m = (m << 1) | bit as u64; taken += 1; } else { extra += 1; if bit != 0 { sticky = true; } }
        }
    }
    if taken == 0 { return 0.0; }
    let len = 64 - m.leading_zeros() as i32;
    let mut e = extra;
    let mant = if len > 53 {
        let sh = (len - 53) as u32;
        let rest = m & ((1u64 << sh) - 1);
        let half = 1u64 << (sh - 1);
        let mut q = m >> sh;
        if rest > half || (rest == half && (sticky || q & 1 == 1)) { q += 1; }
        e += sh as i32;
        q
    } else { if sticky { /* 53 ビットより短いのに後ろがあることはない */ } m };
    let mut v = mant as f64;
    while e > 0 { let k = e.min(1000); v *= 2f64.powi(k); e -= k; }
    v
}
/// JS の Number(字) と同じ値 (StringToNumber)
fn js_number_full(t: &[u8]) -> f64 {
    if !t.is_empty() && t.iter().all(|&c| c.is_ascii_digit() || matches!(c, b'.' | b'-' | b'+' | b'e' | b'E')) { return number_at(t, 0, t.len()); }   // よくある形 (空白も印も無い)
    let s = js_trim(t);
    if s.is_empty() { return 0.0; }
    if s.iter().any(|&c| c >= 0x80) { return f64::NAN; }   // 数の字はすべて ASCII
    match s { b"Infinity" | b"+Infinity" => return f64::INFINITY, b"-Infinity" => return f64::NEG_INFINITY, _ => {} }
    if s.len() >= 2 && s[0] == b'0' {
        match s[1] { b'x' | b'X' => return radix_num(&s[2..], 4), b'o' | b'O' => return radix_num(&s[2..], 3), b'b' | b'B' => return radix_num(&s[2..], 1), _ => {} }
    }
    if !s.iter().all(|&c| c.is_ascii_digit() || matches!(c, b'.' | b'-' | b'+' | b'e' | b'E')) { return f64::NAN; }
    number_at(s, 0, s.len())   // 10 進の形 (形が違えば NaN)
}

// -------------------------------------------------------------------------------------------------
// ESRI ASCII グリッドの値: 区切りは 32 以下の字とカンマ。値なしの印 nod (32 ビットに丸めた値) と同じか、有限でない値は NaN
// -------------------------------------------------------------------------------------------------
/// 受け皿の len バイトを読み、格子に続けて入れる
#[no_mangle]
pub unsafe extern "C" fn grid_asc(len: usize, nod: f64) {
    let s = &inp()[..len];
    let zz = z();
    let nod = nod as f32;
    let (mut p, n) = (0usize, zz.len());
    while p < len && K < n {
        while p < len && (s[p] <= 32 || s[p] == 44) { p += 1; }
        if p >= len { break; }
        let mut q = p;
        while q < len && s[q] > 32 && s[q] != 44 { q += 1; }
        let v = js_number_full(&s[p..q]);
        zz[K] = if v.is_finite() && (v as f32) != nod { v as f32 } else { f32::NAN };
        K += 1;
        p = q;
    }
}

// -------------------------------------------------------------------------------------------------
// JPGIS (GML) の値の並び: 組 (「種別,値」か値だけ) を区切り (ts の字か 32 以下の字) で分け、並べ方の何番目かから格子の位置に入れる
// -------------------------------------------------------------------------------------------------
struct Tup { start_k: f64, n_cell: f64, n1: f64, n2: f64, inner_x: bool, s1p: bool, s2p: bool, nx: f64, cs: Vec<u8>, ts: Vec<u32>, extra: usize, labels: Vec<(Vec<u8>, usize, bool)> }   // labels: 種別の字・数・値なしの種別か
static mut TUP: Option<Tup> = None;
fn tup() -> &'static mut Tup { unsafe { (*std::ptr::addr_of_mut!(TUP)).as_mut().unwrap() } }

/// 並べ方などを決める。cs・ts は受け皿の [0, csLen) と [csLen, csLen + tsLen) に置いた UTF-8 の字。数は TS と同じく f64 で計算する
#[no_mangle]
pub unsafe extern "C" fn grid_tuples_begin(start_k: f64, n1: f64, n2: f64, inner_x: i32, s1p: i32, s2p: i32, nx: f64, cs_len: usize, ts_len: usize) {
    let b = inp();
    let cs = b[..cs_len].to_vec();
    let tb = &b[cs_len..cs_len + ts_len];
    let mut ts = Vec::new();
    let mut i = 0;
    while i < tb.len() { let (c, n) = next_char(tb, i); ts.push(c); i = n; }
    TUP = Some(Tup { start_k, n_cell: z().len() as f64, n1, n2, inner_x: inner_x != 0, s1p: s1p != 0, s2p: s2p != 0, nx, cs, ts, extra: 0, labels: Vec::new() });
    K = 0;
}
fn find(h: &[u8], n: &[u8]) -> Option<usize> {
    if n.len() == 1 { return h.iter().position(|&c| c == n[0]); }
    if n.len() > h.len() { return None; }
    (0..=h.len() - n.len()).find(|&i| &h[i..i + n.len()] == n)
}
fn rfind(h: &[u8], n: &[u8]) -> Option<usize> {
    if n.len() == 1 { return h.iter().rposition(|&c| c == n[0]); }
    if n.len() > h.len() { return None; }
    (0..=h.len() - n.len()).rev().find(|&i| &h[i..i + n.len()] == n)
}
/// /データなし|nodata|missing/i (JS の i は ASCII の字だけを大小同じに見る)
fn nodata_label(l: &[u8]) -> bool {
    const JA: &[u8] = "データなし".as_bytes();
    if find(l, JA).is_some() { return true; }
    let low: Vec<u8> = l.iter().map(|c| c.to_ascii_lowercase()).collect();
    find(&low, b"nodata").is_some() || find(&low, b"missing").is_some()
}
/// 受け皿の len バイトの組を読む (UTF-8 の字の切れ目で切ってある)
#[no_mangle]
pub unsafe extern "C" fn grid_tuples(len: usize) {
    let s = &inp()[..len];
    let t = tup();
    let zz = z();
    let cs = t.cs.clone();
    let mut sep = [false; 128];   // 区切りの字の表 (ASCII)。ASCII 以外の区切りの字は wide で見る
    for c in 0..=32 { sep[c] = true; }
    let mut wide: Vec<u32> = Vec::new();
    for &c in &t.ts { if c < 128 { sep[c as usize] = true; } else { wide.push(c); } }
    // i バイト目が区切りの字なら、その字の終わり
    let sep_at = |i: usize| -> Option<usize> {
        let c = s[i];
        if c < 128 { return if sep[c as usize] { Some(i + 1) } else { None }; }
        if wide.is_empty() { return None; }
        let (u, n) = next_char(s, i);
        if wide.contains(&u) { Some(n) } else { None }
    };
    let mut last = usize::MAX;   // 前の組の種別 (同じ種別が続くことが多い)
    let mut p = 0usize;
    while p < len {
        while p < len { match sep_at(p) { Some(n) => p = n, None => break } }
        if p >= len { break; }
        let mut q = p;
        while q < len && sep_at(q).is_none() { q += 1; }
        let tu = &s[p..q];
        p = q;
        let c = rfind(tu, &cs);
        let label: &[u8] = match c { Some(_) => &tu[..find(tu, &cs).unwrap()], None => &[] };   // 種別は最初の cs の前、値は最後の cs の後 (TS と同じ)
        let vs = match c { Some(c) => &tu[c + cs.len()..], None => tu };
        let mut v = js_number_full(vs);
        // 種別を数える (値なしの種別かは、初めて出たときに 1 度だけ見る)
        let nodata = if label.is_empty() { false } else {
            let at = if last < t.labels.len() && t.labels[last].0 == label { Some(last) } else { t.labels.iter().position(|e| e.0 == label) };
            match at {
                Some(i) => { last = i; let e = &mut t.labels[i]; e.1 += 1; e.2 }
                None => { let nd = nodata_label(label); t.labels.push((label.to_vec(), 1, nd)); last = t.labels.len() - 1; nd }
            }
        };
        if !v.is_finite() || v <= NODATA_JPGIS || nodata { v = f64::NAN; }
        // put (TS と同じ式を f64 で。整数でない・範囲の外の位置には書かない = Float32Array と同じ)
        let kk = t.start_k + K as f64;
        K += 1;
        if kk >= t.n_cell { t.extra += 1; continue; }
        let q1 = kk % t.n1;
        let q2 = (kk - q1) / t.n1;
        let a1 = if t.s1p { q1 } else { t.n1 - 1.0 - q1 };
        let a2 = if t.s2p { q2 } else { t.n2 - 1.0 - q2 };
        let (i, j) = if t.inner_x { (a1, a2) } else { (a2, a1) };
        let at = j * t.nx + i;
        if at >= 0.0 && at < t.n_cell && at == at.floor() { zz[at as usize] = v as f32; }
    }
}
/// 組の読みの後: OUT[0] = 余りの数、OUT[1] = 種別の数。種別の字は grid_label_ptr・grid_label_len、数は grid_label_count
#[no_mangle]
pub unsafe extern "C" fn grid_tuples_end() { let t = tup(); out()[0] = t.extra as f64; out()[1] = t.labels.len() as f64; }
#[no_mangle]
pub unsafe extern "C" fn grid_label_ptr(i: usize) -> *const u8 { tup().labels[i].0.as_ptr() }
#[no_mangle]
pub unsafe extern "C" fn grid_label_len(i: usize) -> usize { tup().labels[i].0.len() }
#[no_mangle]
pub unsafe extern "C" fn grid_label_count(i: usize) -> f64 { tup().labels[i].1 as f64 }

// -------------------------------------------------------------------------------------------------
// X・Y・Z の文字
// -------------------------------------------------------------------------------------------------
struct Xyz { buf: Vec<u8>, pos: usize, xs: Vec<f64>, ys: Vec<f64>, zs: Vec<f32>, lines: f64, skipped: f64, idcol: i32, limit: usize, first: bool, kept: usize }
static mut XYZ: Option<Xyz> = None;
fn xyz() -> &'static mut Xyz { unsafe { (*std::ptr::addr_of_mut!(XYZ)).as_mut().unwrap() } }

#[no_mangle]
pub unsafe extern "C" fn grid_xyz_begin(limit: usize) {
    XYZ = Some(Xyz { buf: Vec::new(), pos: 0, xs: Vec::new(), ys: Vec::new(), zs: Vec::new(), lines: 0.0, skipped: 0.0, idcol: -1, limit, first: true, kept: 0 });
}
/// 受け皿の len バイトを溜めた文字の後ろに足す。skip_bom: 最初の塊の頭の BOM (EF BB BF) を除くか (TextDecoder と同じ)
#[no_mangle]
pub unsafe extern "C" fn grid_xyz_feed(len: usize, skip_bom: i32) {
    let x = xyz();
    if x.pos > 0 { x.buf.drain(..x.pos); x.pos = 0; }
    let mut s = &inp()[..len];
    if x.first && len > 0 {
        if skip_bom != 0 && s.len() >= 3 && s[..3] == [0xEF, 0xBB, 0xBF] { s = &s[3..]; }
        x.first = false;
    }
    x.buf.extend_from_slice(s);
}
#[inline]
fn is_sep(c: u8) -> bool { c == 32 || c == 44 || c == 9 || c == 13 || c == 59 }
#[inline]
fn is_numch(c: u8) -> bool { c.is_ascii_digit() || c == 46 || c == 45 || c == 43 || c == 101 || c == 69 }
/// numTokAt・isNumTok と同じ ([+-]? (数字+ [. 数字*] | . 数字+) [eE [+-]? 数字+])
fn num_tok(s: &[u8]) -> bool {
    let (b, mut i) = (s.len(), 0usize);
    if i < b && (s[i] == 43 || s[i] == 45) { i += 1; }
    let (mut d1, mut d2) = (0, 0);
    while i < b && s[i].is_ascii_digit() { i += 1; d1 += 1; }
    if i < b && s[i] == 46 { i += 1; while i < b && s[i].is_ascii_digit() { i += 1; d2 += 1; } }
    if d1 == 0 && d2 == 0 { return false; }
    if i < b && (s[i] == 101 || s[i] == 69) {
        i += 1;
        if i < b && (s[i] == 43 || s[i] == 45) { i += 1; }
        let mut d3 = 0;
        while i < b && s[i].is_ascii_digit() { i += 1; d3 += 1; }
        if d3 == 0 { return false; }
    }
    i == b
}
/// t.split(/[\s,;]+/) (t は前後の空白を除いた字。頭・後ろがカンマ・セミコロンなら空の欄ができる)
fn split_ws(t: &[u8]) -> Vec<&[u8]> {
    let mut out = Vec::new();
    let (mut i, mut a) = (0usize, 0usize);
    while i < t.len() {
        let (c, n) = next_char(t, i);
        if is_js_ws(c) || c == 44 || c == 59 {
            out.push(&t[a..i]);
            let mut j = n;
            while j < t.len() { let (c2, n2) = next_char(t, j); if !(is_js_ws(c2) || c2 == 44 || c2 == 59) { break; } j = n2; }
            i = j; a = j;
        } else { i = n; }
    }
    out.push(&t[a..]);
    out
}
/// TS の xyzOfLine: 行から [x, y, z]。idcol: 先頭の列を飛ばすか (None は数で決める)
fn xyz_of_line(l: &[u8], idcol: Option<bool>) -> Option<[f64; 3]> {
    let t = js_trim(l);
    if t.is_empty() || t[0] == b'#' { return None; }
    let tok = split_ws(t);
    let mut n: Vec<f64> = Vec::new();
    let mut lead = 0;
    for s in &tok { if num_tok(s) { n.push(number_at(s, 0, s.len())); } else if n.is_empty() { lead += 1; } else { break; } }
    if n.len() < 3 { return None; }
    let skip = match idcol { Some(b) => b, None => n.len() == 4 && lead == 0 && tok[0].iter().all(|c| c.is_ascii_digit()) && tok[1..4].iter().any(|s| s.contains(&b'.')) };
    Some(if skip && n.len() >= 4 { [n[1], n[2], n[3]] } else { [n[0], n[1], n[2]] })
}
/// TS の xyzFast: 1 = 読めた (out)、0 = 点にならない、-1 = ほかの字がある (xyz_of_line に任せる)
fn xyz_fast(l: &[u8], skip: bool, out: &mut [f64; 3]) -> i32 {
    let n = l.len();
    let (mut cnt, mut i) = (0usize, 0usize);
    let mut v = [0f64; 4];
    while i < n && cnt < 4 {
        while i < n && is_sep(l[i]) { i += 1; }
        if i >= n { break; }
        let a = i;
        while i < n && !is_sep(l[i]) { if !is_numch(l[i]) { return -1; } i += 1; }
        if num_tok(&l[a..i]) { v[cnt] = number_at(l, a, i); cnt += 1; } else if cnt > 0 { break; }
    }
    if cnt < 3 {
        if l[i..].iter().any(|&c| !(is_numch(c) || is_sep(c))) { return -1; }
        return 0;
    }
    *out = if skip && cnt >= 4 { [v[1], v[2], v[3]] } else { [v[0], v[1], v[2]] };
    1
}
/// TS の XyzGrid の line: 1 行を読んで点を足す。最初の行で、先頭が通し番号の列かを決める
fn xyz_line(x: &mut Xyz, l: &[u8]) {
    x.lines += 1.0;
    if x.idcol < 0 {
        // 先頭が小数点の無い整数で、残り 3 つのどれかに小数点があれば、先頭は通し番号の列
        let tr = js_trim(l);
        let t: Vec<&[u8]> = split_ws(tr).into_iter().filter(|s| num_tok(s)).collect();
        if t.len() >= 4 { x.idcol = (t.len() == 4 && t[0].iter().all(|c| c.is_ascii_digit()) && t[1..].iter().any(|s| s.contains(&b'.'))) as i32; }
        else if t.len() == 3 { x.idcol = 0; }
    }
    let skip = x.idcol == 1;
    let mut o = [0f64; 3];
    let p = match xyz_fast(l, skip, &mut o) { 1 => Some(o), 0 => None, _ => xyz_of_line(l, Some(skip)) };
    match p {
        None => { if !js_trim(l).is_empty() { x.skipped += 1.0; } }
        Some(p) => {
            if x.xs.len() >= x.limit { x.skipped += 1.0; return; }
            x.xs.push(p[0]); x.ys.push(p[1]); x.zs.push(p[2] as f32);
        }
    }
}
/// 溜めた文字の行を読む。last: 最後の塊 (改行の無い最後の行も読む)
#[no_mangle]
pub unsafe extern "C" fn grid_xyz_scan(last: i32) {
    let x = xyz();
    let buf = std::mem::take(&mut x.buf);
    let mut pos = x.pos;
    loop {
        let rest = &buf[pos..];
        match rest.iter().position(|&c| c == 10) {
            Some(e) => { xyz_line(x, &buf[pos..pos + e]); pos += e + 1; }
            None => { if last != 0 && !rest.is_empty() { xyz_line(x, rest); pos = buf.len(); } break; }
        }
    }
    x.buf = buf;
    x.pos = pos;
}
#[no_mangle]
pub unsafe extern "C" fn grid_xyz_idcol() -> i32 { xyz().idcol }
/// ファイルの頭 (受け皿の len バイト) を見る。mode 0: X・Y・Z の並びが等間隔の格子に乗っているか (TS の looksGridXyz)。
/// mode 1: 頭の点が X・Y の両方の向きに並んでいるか (xyzTwoAxes)
#[no_mangle]
pub unsafe extern "C" fn grid_xyz_sniff(len: usize, mode: i32) -> i32 {
    let s = &inp()[..len];
    let mut lines: Vec<&[u8]> = s.split(|&c| c == 10).collect();   // split(/\r?\n/) と同じ (行の後ろの CR は xyz_of_line が空白として除く)
    if mode == 1 {
        lines.truncate(300);
        let (mut xs, mut ys): (Vec<u64>, Vec<u64>) = (Vec::new(), Vec::new());
        let key = |v: f64| if v == 0.0 { 0u64 } else { v.to_bits() };   // Set と同じく -0 と 0 は同じ
        for l in lines {
            if let Some(p) = xyz_of_line(l, None) {
                let (a, b) = (key(p[0]), key(p[1]));
                if !xs.contains(&a) { xs.push(a); }
                if !ys.contains(&b) { ys.push(b); }
            }
            if xs.len() > 1 && ys.len() > 1 { return 1; }
        }
        return 0;
    }
    lines.truncate(301);
    lines.pop();   // 途中で切れた最後の行
    let pts: Vec<[f64; 3]> = lines.iter().filter_map(|l| xyz_of_line(l, None)).collect();
    if pts.len() < 8 { return 0; }
    let (mut same, mut n) = (0usize, 0usize);
    let mut steps: Vec<(bool, u64, usize)> = Vec::new();   // (y の向きか, 丸めた幅, 数)
    for i in 1..pts.len() {
        let (dx, dy) = (pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
        n += 1;
        let (ax, ay) = (dx.abs() < 1e-9, dy.abs() < 1e-9);
        if ax == ay { continue; }
        let d = if ax { dy.abs() } else { dx.abs() };
        let k = (ax, if d == d && d.is_finite() { prec6(d).to_bits() } else { d.to_bits() });
        match steps.iter_mut().find(|e| e.0 == k.0 && e.1 == k.1) { Some(e) => e.2 += 1, None => steps.push((k.0, k.1, 1)) }
        same += 1;
    }
    let top = steps.iter().map(|e| e.2).max().unwrap_or(0);
    (n > 0 && same as f64 >= n as f64 * 0.8 && top as f64 >= same as f64 * 0.8) as i32
}
/// 0 = 点の数、1 = 行の数、2 = 飛ばした行の数
#[no_mangle]
pub unsafe extern "C" fn grid_xyz_count(i: i32) -> f64 { let x = xyz(); match i { 0 => x.xs.len().max(x.kept) as f64, 1 => x.lines, _ => x.skipped } }

// ---- Number(d.toPrecision(6)) を正確に (小さな多倍長の整数で比べる。浮動小数の書き出しは部品を 27 KB 大きくするので使わない) ----
struct Big(Vec<u32>);   // 下の桁から
impl Big {
    fn from(v: u64) -> Big { Big(vec![v as u32, (v >> 32) as u32]) }
    fn mul_small(&mut self, m: u32) { let mut c: u64 = 0; for x in self.0.iter_mut() { let t = *x as u64 * m as u64 + c; *x = t as u32; c = t >> 32; } if c > 0 { self.0.push(c as u32); } }
    fn shl(&mut self, n: u32) {
        let (w, b) = ((n / 32) as usize, n % 32);
        if b > 0 { let mut c = 0u32; for x in self.0.iter_mut() { let t = (*x << b) | c; c = *x >> (32 - b); *x = t; } if c > 0 { self.0.push(c); } }
        if w > 0 { self.0.splice(0..0, std::iter::repeat(0).take(w)); }
    }
    fn mul_pow10(&mut self, e: u32) { for _ in 0..e / 9 { self.mul_small(1_000_000_000); } let mut r = 1u32; for _ in 0..e % 9 { r *= 10; } self.mul_small(r); }
    fn cmp(&self, o: &Big) -> std::cmp::Ordering {
        let len = |v: &Vec<u32>| { let mut n = v.len(); while n > 0 && v[n - 1] == 0 { n -= 1; } n };
        let (a, b) = (len(&self.0), len(&o.0));
        if a != b { return a.cmp(&b); }
        for i in (0..a).rev() { if self.0[i] != o.0[i] { return self.0[i].cmp(&o.0[i]); } }
        std::cmp::Ordering::Equal
    }
}
/// m × 2^q と a × 10^e を比べる
fn cmp_dec(m: u64, q: i32, a: u64, e: i32) -> std::cmp::Ordering {
    let (mut l, mut r) = (Big::from(m), Big::from(a));
    if q >= 0 { l.shl(q as u32); } else { r.shl((-q) as u32); }
    if e >= 0 { r.mul_pow10(e as u32); } else { l.mul_pow10((-e) as u32); }
    l.cmp(&r)
}
/// Number(d.toPrecision(6)) (d > 0 の有限の数)。JS の toPrecision は正確な 10 進の値で丸め、ちょうど半分なら大きい方
fn prec6(d: f64) -> f64 {
    use std::cmp::Ordering::*;
    let bits = d.to_bits();
    let (ex, fr) = (((bits >> 52) & 0x7ff) as i32, bits & ((1u64 << 52) - 1));
    let (m, q) = if ex == 0 { (fr, -1074) } else { (fr | (1u64 << 52), ex - 1075) };   // d = m × 2^q
    // 10^5 × 10^e ≦ d < 10^6 × 10^e になる e
    let mut e = d.log10().floor() as i32 - 5;
    while cmp_dec(m, q, 100_000, e) == Less { e -= 1; }
    while cmp_dec(m, q, 1_000_000, e) != Less { e += 1; }
    // n = d ÷ 10^e の切り捨て (6 桁)
    let mut n = ((d / 10f64.powi(e)).floor() as u64).clamp(100_000, 999_999);
    while cmp_dec(m, q, n, e) == Less { n -= 1; }
    while n < 999_999 && cmp_dec(m, q, n + 1, e) != Less { n += 1; }
    // 2d と (2n + 1) × 10^e を比べ、半分以上なら上げる
    if cmp_dec(m, q + 1, 2 * n + 1, e) != Less { n += 1; if n == 1_000_000 { n = 100_000; e += 1; } }
    let s = n.to_string() + "e" + &e.to_string();
    s.parse::<f64>().unwrap()
}
/// 値を並べ、隣との差のいちばん多いもの (0 を除く) を升の幅にする (TS の finish の step)。[lo, hi, d]
fn step(a: &[f64]) -> [f64; 3] {
    let mut u = a.to_vec();
    u.sort_unstable_by(|x, y| x.total_cmp(y));   // Float64Array の sort と同じ順 (-0 は +0 より前。NaN は来ない)
    let n = u.len();
    let mut cnt: std::collections::HashMap<u64, usize> = std::collections::HashMap::new();
    let mut memo: std::collections::HashMap<u64, u64> = std::collections::HashMap::new();   // 差 → 丸めた差 (同じ差が多いので 1 度だけ丸める)
    for i in 1..n {
        let d = u[i] - u[i - 1];
        if d > 1e-9 { let r = *memo.entry(d.to_bits()).or_insert_with(|| prec6(d).to_bits()); *cnt.entry(r).or_insert(0) += 1; }
    }
    let (mut best, mut bc) = (0f64, 0usize);
    for (&k, &c) in &cnt { let d = f64::from_bits(k); if c > bc || (c == bc && d < best) { best = d; bc = c; } }
    [u[0], u[n - 1], best]
}
/// 升の幅を決める。OUT[0..6] = X の lo・hi・d、Y の lo・hi・d (swap なら X と Y を入れ替えた後)
#[no_mangle]
pub unsafe extern "C" fn grid_xyz_steps(swap: i32) {
    let x = xyz();
    let (xa, ya) = if swap != 0 { (&x.ys, &x.xs) } else { (&x.xs, &x.ys) };
    let sx = step(xa);
    let sy = step(ya);
    out()[..6].copy_from_slice(&[sx[0], sx[1], sx[2], sy[0], sy[1], sy[2]]);
}
/// Math.round
fn js_round(v: f64) -> f64 { let f = v.floor(); if v - f >= 0.5 { f + 1.0 } else { f } }
/// 格子にする。OUT[0..3] = 乗らない点・同じ升の点・値なしの印の点。値は grid_z_ptr
#[no_mangle]
pub unsafe extern "C" fn grid_xyz_fill(nx: usize, ny: usize, swap: i32, sxlo: f64, sxd: f64, syhi: f64, syd: f64) -> *mut f32 {
    let x = xyz();
    *z() = vec![f32::NAN; nx * ny];
    let zz = z();
    let (xa, ya) = if swap != 0 { (&x.ys, &x.xs) } else { (&x.xs, &x.ys) };
    let (mut off, mut dup, mut nod) = (0usize, 0usize, 0usize);
    for k in 0..xa.len() {
        let fi = (xa[k] - sxlo) / sxd;
        let fj = (syhi - ya[k]) / syd;
        let (i, j) = (js_round(fi), js_round(fj));
        if (fi - i).abs() > 0.05 || (fj - j).abs() > 0.05 { off += 1; continue; }
        let at = j * nx as f64 + i;
        if !(at >= 0.0 && at < zz.len() as f64 && at == at.floor()) { dup += 1; continue; }   // 届かない位置 (TS は書けずに、同じ升と数えた)
        let at = at as usize;
        if zz[at] == zz[at] { dup += 1; }
        let v = x.zs[k];
        if v == XYZ_NODATA || v < -1e38 { nod += 1; zz[at] = f32::NAN; continue; }
        zz[at] = v;
    }
    out()[..3].copy_from_slice(&[off as f64, dup as f64, nod as f64]);
    x.kept = x.xs.len();   // 点の数は覚えておき、点は放す
    x.xs = Vec::new(); x.ys = Vec::new(); x.zs = Vec::new(); x.buf = Vec::new();
    zz.as_mut_ptr()
}

// -------------------------------------------------------------------------------------------------
// 段彩 (TS の gridShade) と 3D の網 (gridMesh)。z は JS が置いた nx × ny の f32
// -------------------------------------------------------------------------------------------------
const STOPS: [[f64; 4]; 6] = [[0.00, 46.0, 120.0, 70.0], [0.20, 110.0, 170.0, 85.0], [0.40, 200.0, 210.0, 120.0], [0.60, 225.0, 190.0, 110.0], [0.80, 170.0, 120.0, 80.0], [1.00, 245.0, 242.0, 238.0]];
fn ramp(mut t: f64) -> [f64; 3] {
    if !(t > 0.0) { t = 0.0; } else if t > 1.0 { t = 1.0; }
    for i in 1..STOPS.len() {
        let b = STOPS[i];
        if t <= b[0] {
            let a = STOPS[i - 1];
            let k = (t - a[0]) / (b[0] - a[0]);
            return [a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k, a[3] + (b[3] - a[3]) * k];
        }
    }
    let l = STOPS[STOPS.len() - 1];
    [l[1], l[2], l[3]]
}
/// 色の帯の t (0〜1) の色。OUT[0..3] = 赤・緑・青 (丸める前。凡例の帯に使う)
#[no_mangle]
pub unsafe extern "C" fn grid_ramp(t: f64) { let c = ramp(t); out()[..3].copy_from_slice(&c); }
/// Uint8ClampedArray に入れるときの丸め (ToUint8Clamp: ちょうど半分は偶数へ)
fn clamp8(x: f64) -> u8 {
    if !(x > 0.0) { return 0; }
    if x >= 255.0 { return 255; }
    let f = x.floor();
    let fi = f as u8;   // 0〜254
    if f + 0.5 < x { fi + 1 } else if x < f + 0.5 { fi } else { fi + (fi & 1) }
}
/// Math.max(0, k) (k が NaN なら NaN)
fn js_max0(k: f64) -> f64 { if k != k { k } else if k > 0.0 { k } else { 0.0 } }

static mut RGBA: Vec<u8> = Vec::new();   // 段彩の画像の置き場 (同じ格子を描き直すとき器を使い回す)
/// 段彩の画像 (RGBA、w × h) の先頭の位置を返す
#[no_mangle]
pub unsafe extern "C" fn grid_shade(zp: *const f32, nx: usize, ny: usize, lo: f64, hi: f64, shade: i32, contour: f64, s: usize, mx: f64, my: f64) -> *const u8 {
    let zz = std::slice::from_raw_parts(zp, nx * ny);
    let w = nx.div_ceil(s);
    let h = ny.div_ceil(s);
    let rgba = &mut *std::ptr::addr_of_mut!(RGBA);
    rgba.clear();
    rgba.resize(w * h * 4, 0);
    // 間引いた格子 (s 個に 1 つ) の行を 3 本 (上・今・下) と、等高線の段 (値 ÷ 間隔の切り捨て) を今と下の 2 本だけ持って進む
    // (TS は 1 画素ごとに 5〜7 か所を引き、段を 3 回割っていた。値は同じ)
    let cols: Vec<usize> = (0..w).map(|u| (nx - 1).min(u * s)).collect();
    let row_of = |v: usize, out: &mut Vec<f64>| { let base = (ny - 1).min(v * s) * nx; for (o, &c) in out.iter_mut().zip(cols.iter()) { *o = zz[base + c] as f64; } };
    let band_of = |vals: &Vec<f64>, out: &mut Vec<f64>| { for (o, &c) in out.iter_mut().zip(vals.iter()) { *o = (c / contour).floor(); } };
    let (mut up, mut cur, mut dn) = (vec![0f64; w], vec![0f64; w], vec![0f64; w]);
    let (mut bc, mut bd) = (vec![0f64; w], vec![0f64; w]);
    let ct = contour > 0.0;
    row_of(0, &mut cur);
    row_of((h - 1).min(1), &mut dn);
    up.copy_from_slice(&cur);
    if ct { band_of(&cur, &mut bc); band_of(&dn, &mut bd); }
    let span0 = hi - lo;
    let span = if span0 == 0.0 || span0 != span0 { 1.0 } else { span0 };
    let ex = 2.0 * mx * s as f64;
    let ey = 2.0 * my * s as f64;
    let r2 = std::f64::consts::FRAC_1_SQRT_2;
    let (lx, ly, lz) = (-r2 * r2, r2 * r2, r2);
    for v in 0..h {
        let last_row = v + 1 >= h;
        for u in 0..w {
            let c = cur[u];
            let p = (v * w + u) * 4;
            if c != c { continue; }
            let [mut r, mut gg, mut b] = ramp((c - lo) / span);
            if shade != 0 {
                let mut zl = cur[u.saturating_sub(1)];
                let mut zr = cur[(w - 1).min(u + 1)];
                let mut zu = up[u];
                let mut zd = dn[u];
                if zl != zl { zl = c; } if zr != zr { zr = c; } if zu != zu { zu = c; } if zd != zd { zd = c; }
                let nxv = -(zr - zl) / ex;
                let nyv = (zd - zu) / ey;
                let k = (nxv * lx + nyv * ly + lz) / (nxv * nxv + nyv * nyv + 1.0).sqrt();
                let f = 0.45 + 0.65 * js_max0(k);
                r *= f; gg *= f; b *= f;
            }
            if ct {
                let band = bc[u];
                let right = u + 1 < w && cur[u + 1] == cur[u + 1] && bc[u + 1] != band;
                let down = !last_row && dn[u] == dn[u] && bd[u] != band;
                if right || down { r *= 0.45; gg *= 0.4; b *= 0.35; }
            }
            rgba[p] = clamp8(r); rgba[p + 1] = clamp8(gg); rgba[p + 2] = clamp8(b); rgba[p + 3] = 255;
        }
        if !last_row {
            // 次の行へ: 上 ← 今、今 ← 下、下 ← 新しく読む (最後の行の下は同じ行)
            std::mem::swap(&mut up, &mut cur);
            std::mem::swap(&mut cur, &mut dn);
            row_of((h - 1).min(v + 2), &mut dn);
            if ct { std::mem::swap(&mut bc, &mut bd); band_of(&dn, &mut bd); }
        }
    }
    rgba.as_ptr()
}

static mut MPOS: Vec<f32> = Vec::new();
static mut MIDX: Vec<u32> = Vec::new();
/// 3D の網。頂点 (東 m, 北へ m, 高さ - zb) は grid_mesh_pos、三角形は grid_mesh_idx (数は戻り値 × 3)
#[no_mangle]
pub unsafe extern "C" fn grid_mesh(zp: *const f32, nx: usize, ny: usize, s: usize, mx: f64, my: f64, zb: f64) -> usize {
    let zz = std::slice::from_raw_parts(zp, nx * ny);
    let w = nx.div_ceil(s);
    let h = ny.div_ceil(s);
    let val = |u: usize, v: usize| -> f64 { zz[(ny - 1).min(v * s) * nx + (nx - 1).min(u * s)] as f64 };
    let pos = &mut *std::ptr::addr_of_mut!(MPOS);   // 器は使い回す
    pos.clear();
    pos.resize(w * h * 3, 0.0);
    for v in 0..h { for u in 0..w {
        let p = (v * w + u) * 3;
        let c = val(u, v);
        pos[p] = (((u * s) as f64 + 0.5) * mx) as f32;
        pos[p + 1] = (((v * s) as f64 + 0.5) * my) as f32;
        pos[p + 2] = if c == c { (c - zb) as f32 } else { 0.0 };
    } }
    let ok = |u: usize, v: usize| { let c = val(u, v); c == c };
    let idx = &mut *std::ptr::addr_of_mut!(MIDX);
    idx.clear();
    idx.reserve(w.saturating_sub(1) * h.saturating_sub(1) * 6);
    for v in 0..h.saturating_sub(1) { for u in 0..w.saturating_sub(1) {
        let a = (v * w + u) as u32;
        let (b, c) = (a + 1, a + w as u32);
        let d = c + 1;
        let (oa, ob, oc, od) = (ok(u, v), ok(u + 1, v), ok(u, v + 1), ok(u + 1, v + 1));
        if oa && ob && oc { idx.extend_from_slice(&[a, b, c]); }
        if ob && od && oc { idx.extend_from_slice(&[b, d, c]); }
    } }
    idx.len() / 3
}
#[no_mangle]
pub unsafe extern "C" fn grid_mesh_pos() -> *const f32 { (*std::ptr::addr_of!(MPOS)).as_ptr() }
#[no_mangle]
pub unsafe extern "C" fn grid_mesh_idx() -> *const u32 { (*std::ptr::addr_of!(MIDX)).as_ptr() }
#[no_mangle]
pub unsafe extern "C" fn grid_mesh_free() { MPOS = Vec::new(); MIDX = Vec::new(); }
