// 【追加 0.9391】大きな LandXML の流し読みで、面 (Pnts・Faces) の中の点 <P> と三角形 <F> を読む所 (作者「LandXML の処理を Rust/WebAssembly に」)。
// src/app/formats/landxml/landxml-draw.ts の Large.scan の takePoints・takeFaces と、その下の words・prefixLen・elemAt・nextElem・wordInt・
// unent (0.482〜0.8521。tests/unit/ref/landxml-scan-ts.ts に凍結) をそのまま写した。
// 面の外の部分 (どこから面か・面の名前・注釈を外すこと・残りの部分の DOMParser) は JS に残す。JS は面の中の片を TextEncoder.encodeInto で
// UTF-8 にして受け皿 (lx_buf) に置き、lx_points・lx_faces を呼ぶ。読んだ点 (東・北・高さ) と三角形は呼ぶたびに出口の器に置き、JS が写して器は空にする
// (部品のメモリーに全部を溜めない。JS の側の持ち方 Chunks は今までどおり)。
// 状態 (点の数・番号の表・範囲) は部品の静的な変数に置くので、JS は流し読み 1 回ごとに部品を起こす (openKernels)。
//
// JS の文字列 (UTF-16) との違いが出ないようにした所:
//   ・語の区切りは JS の正規表現の \s と同じ字 (UTF-8 の多バイトの空白も)。
//   ・番号 (id) は文字参照を戻した後の UTF-16 の並びで見比べる (&#xD800; のような片割れのサロゲートも JS と同じに別の鍵になる)。
//   ・数は parseFloat と同じ (いちばん長く読める頭の部分。Infinity は座標として読めない値なので NaN と同じ扱いになる)。
use std::collections::HashMap;
use std::hash::{BuildHasherDefault, Hasher};
use crate::points::textpts::fast_decimal;

static mut BUF: Vec<u8> = Vec::new();   // JS が片を置く受け皿
static mut OUT_P: Vec<f64> = Vec::new();   // 読んだ点 (東, 北, 高さ) の並び
static mut OUT_F: Vec<u32> = Vec::new();   // 読んだ三角形 (点の番号 3 つ) の並び
struct Tin { n: u32, skipped: u32, f_seen: u32, ids: Option<HashMap<Vec<u16>, u32, BuildHasherDefault<Fnv>>> }   // 今読んでいる地形の面 (点の数・読み飛ばした面・見た面・点の番号の表)
static mut TIN: Tin = Tin { n: 0, skipped: 0, f_seen: 0, ids: None };
/// 範囲 (東の最小・北の最小・東の最大・北の最大・高さの最小・高さの最大) と、範囲が 1 点でもあるか。流し読み全体で 1 つ
static mut RANGE: [f64; 7] = [0.0, 0.0, 0.0, 0.0, f64::INFINITY, f64::NEG_INFINITY, 0.0];
static mut COORD_ABS: f64 = 1e8;   // LANDXML_COORD_ABS (lx_begin で受け取る)

#[derive(Default)]
struct Fnv(u64);   // 点の番号を表で引くためのハッシュの計算
impl Hasher for Fnv {
    fn finish(&self) -> u64 { let mut x = self.0; x = (x ^ (x >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9); x = (x ^ (x >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb); x ^ (x >> 31) }   // 混ぜた値を仕上げて返す
    fn write(&mut self, b: &[u8]) { let mut h = if self.0 == 0 { 0xcbf2_9ce4_8422_2325 } else { self.0 }; for &x in b { h = (h ^ x as u64).wrapping_mul(0x100_0000_01b3); } self.0 = h; }   // バイト列を混ぜて値にする (FNV 風)
    fn write_u16(&mut self, v: u16) { self.0 = (self.0.rotate_left(5) ^ v as u64).wrapping_mul(0x51_7c_c1_b7_27_22_0a_95); }   // 鍵の UTF-16 の 1 単位ずつ
    fn write_usize(&mut self, v: usize) { self.0 = (self.0.rotate_left(5) ^ v as u64).wrapping_mul(0x51_7c_c1_b7_27_22_0a_95); }   // 整数を混ぜて値にする
}

#[allow(static_mut_refs)]
fn tin() -> &'static mut Tin { unsafe { &mut TIN } }   // 読み込んだ TIN (三角網) を返す

/// 流し読みを始める (範囲を空にする)。abs は座標として読む値の大きさの上限
#[unsafe(no_mangle)]
pub unsafe extern "C" fn lx_begin(abs: f64) { unsafe { RANGE = [0.0, 0.0, 0.0, 0.0, f64::INFINITY, f64::NEG_INFINITY, 0.0]; COORD_ABS = abs; lx_tin_begin(); }}
/// 新しい面 (Pnts) を始める (点の数・番号の表・飛ばした三角形の数を空に)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn lx_tin_begin() { unsafe { TIN = Tin { n: 0, skipped: 0, f_seen: 0, ids: None }; }}
/// len バイトの受け皿の位置 (JS が書き込む。前の中身は要らない)
#[unsafe(no_mangle)]
#[allow(static_mut_refs)]
pub unsafe extern "C" fn lx_buf(len: usize) -> *mut u8 { unsafe {
    if BUF.len() < len { BUF = Vec::new(); BUF.resize(len, 0); }   // 足りなければ取り直す (写さない)
    BUF.as_mut_ptr()
}}
#[unsafe(no_mangle)]
#[allow(static_mut_refs)]
pub unsafe extern "C" fn lx_out_p() -> *const f64 { unsafe { OUT_P.as_ptr() }}   // 出力の点の先頭の位置
#[unsafe(no_mangle)]
#[allow(static_mut_refs)]
pub unsafe extern "C" fn lx_out_f() -> *const u32 { unsafe { OUT_F.as_ptr() }}   // 出力の面の番号の先頭の位置
/// 出口の器を放す (大きな片の後にメモリーを持ち続けない)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn lx_out_free() { unsafe { OUT_P = Vec::new(); OUT_F = Vec::new(); }}
#[unsafe(no_mangle)]
pub extern "C" fn lx_n() -> u32 { tin().n }   // 点の数
#[unsafe(no_mangle)]
pub extern "C" fn lx_skipped() -> u32 { tin().skipped }   // 読み飛ばした面の数
/// 【追加 0.9501】面の F の要素の数 (見えない三角形・使えない番号のものも。縮小画像が三角形を描くかの判定に使う)
#[unsafe(no_mangle)]
pub extern "C" fn lx_f_seen() -> u32 { tin().f_seen }
/// 範囲の値 (0〜5) と、範囲があるか (6。1 か 0)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn lx_range(i: usize) -> f64 { unsafe { RANGE[i.min(6)] }}

// ---- 字の見分け (JS と同じ規則) ----
/// i の位置の字が JS の正規表現の \s (= words の isWs) なら、その字のバイト数。違えば 0
#[inline]
fn ws_len(s: &[u8], i: usize) -> usize {
    let c = s[i];
    if c < 0x80 { return if c == 32 || (9..=13).contains(&c) { 1 } else { 0 }; }
    let b1 = if i + 1 < s.len() { s[i + 1] } else { 0 };
    let b2 = if i + 2 < s.len() { s[i + 2] } else { 0 };
    match c {
        0xc2 => if b1 == 0xa0 { 2 } else { 0 },                                   // U+00A0
        0xe1 => if b1 == 0x9a && b2 == 0x80 { 3 } else { 0 },                     // U+1680
        0xe2 => if (b1 == 0x80 && ((0x80..=0x8a).contains(&b2) || b2 == 0xa8 || b2 == 0xa9 || b2 == 0xaf)) || (b1 == 0x81 && b2 == 0x9f) { 3 } else { 0 },   // U+2000〜200A・2028・2029・202F・205F
        0xe3 => if b1 == 0x80 && b2 == 0x80 { 3 } else { 0 },                     // U+3000
        0xef => if b1 == 0xbb && b2 == 0xbf { 3 } else { 0 },                     // U+FEFF
        _ => 0,
    }
}
#[inline] fn is_word_c(c: u8) -> bool { c.is_ascii_alphanumeric() || c == 95 }
#[inline] fn at(s: &[u8], i: usize) -> i32 { if i < s.len() { s[i] as i32 } else { -1 } }
fn index_of(s: &[u8], c: u8, from: usize) -> Option<usize> { if from >= s.len() { None } else { s[from..].iter().position(|&x| x == c).map(|p| p + from) } }   // 位置 from 以降で c が最初に現れる位置

/// words: from〜len の間を空白で分け、max 個までの語の始め・終わりを tok に入れて数を返す
fn words(s: &[u8], max: usize, from: usize, len: usize, tok: &mut [usize]) -> usize {
    let (mut n, mut i) = (0, from);
    while n < max {
        loop { if i >= len { break; } let w = ws_len(s, i); if w == 0 { break; } i += w; }
        if i >= len { break; }
        let st = i;
        loop { if i >= len { break; } if ws_len(s, i) != 0 { break; } i += 1; }
        tok[n * 2] = st; tok[n * 2 + 1] = i; n += 1;
    }
    n
}
/// at から [\w.-]+: と見なせる接頭辞の長さ (無ければ 0)
fn prefix_len(s: &[u8], at0: usize) -> usize {
    let mut i = at0;
    while i < s.len() && (is_word_c(s[i]) || s[i] == 46 || s[i] == 45) { i += 1; }
    if i > at0 && at(s, i) == 58 { i + 1 - at0 } else { 0 }
}
/// elemAt: at の「<」から名前 name (1 文字) の要素として読めれば、終わりの次の位置 (≥0)。-1 は終わりまで当たらない、-2 はここでは当たらない
fn elem_at(s: &[u8], at0: usize, name: u8, elm: &mut [usize; 4]) -> i64 {
    let len = s.len();
    for pre in [prefix_len(s, at0 + 1), 0] {
        let mut i = at0 + 1 + pre;
        if at(s, i) != name as i32 { continue; }
        i += 1;
        if i < len && is_word_c(s[i]) { continue; }
        let Some(gt) = index_of(s, b'>', i) else { return -1; };
        let Some(lt) = index_of(s, b'<', gt + 1) else { return -1; };
        if at(s, lt + 1) != 47 { continue; }
        let mut j = lt + 2;
        j += prefix_len(s, j);
        if at(s, j) != name as i32 || at(s, j + 1) != 62 {
            if !(at(s, lt + 2) == name as i32 && at(s, lt + 3) == 62) { continue; }
            j = lt + 2;
        }
        elm[0] = i; elm[1] = gt; elm[2] = gt + 1; elm[3] = lt;
        return (j + 2) as i64;
    }
    -2
}
fn next_elem(s: &[u8], from: usize, name: u8, elm: &mut [usize; 4]) -> Option<usize> {   // 位置 from 以降で名前の頭が name の次の要素を探す (elm に範囲を入れる)
    let mut p = index_of(s, b'<', from);
    while let Some(a) = p {
        let r = elem_at(s, a, name, elm);
        if r >= 0 { return Some(r as usize); }
        if r == -1 { return None; }
        p = index_of(s, b'<', a + 1);
    }
    None
}

/// parseFloat(語) と同じ値 (語は空白を含まない)。Infinity は ±∞
fn parse_float(s: &[u8], st: usize, en: usize) -> f64 {
    let mut i = st;
    if i < en && (s[i] == b'+' || s[i] == b'-') { i += 1; }
    if en - i >= 8 && &s[i..i + 8] == b"Infinity" { return if s[st] == b'-' { f64::NEG_INFINITY } else { f64::INFINITY }; }
    let d0 = i; while i < en && s[i].is_ascii_digit() { i += 1; }
    let mut digits = i - d0;
    if i < en && s[i] == b'.' { let f0 = i + 1; let mut k = f0; while k < en && s[k].is_ascii_digit() { k += 1; } digits += k - f0; if digits > 0 { i = k; } }
    if digits == 0 { return f64::NAN; }
    if i < en && (s[i] == b'e' || s[i] == b'E') {
        let mut k = i + 1;
        if k < en && (s[k] == b'+' || s[k] == b'-') { k += 1; }
        let e0 = k; while k < en && s[k].is_ascii_digit() { k += 1; }
        if k > e0 { i = k; }   // 指数の数字が無ければ e の前まで (parseFloat("1e") は 1)
    }
    let v = fast_decimal(s, st, i);
    if !v.is_nan() { return v; }
    std::str::from_utf8(&s[st..i]).ok().and_then(|x| x.parse::<f64>().ok()).unwrap_or(f64::NAN)
}
/// wordInt (parseInt(語, 10)) - 1 を、点の番号として使えるか見るための値。読めなければ -1、大きすぎれば u32 を超える値 (どの点の数よりも大きい)
fn word_index(s: &[u8], st: usize, en: usize) -> i64 {
    let mut i = st;
    let mut neg = false;
    if i < en && (s[i] == 45 || s[i] == 43) { neg = s[i] == 45; i += 1; }
    let d0 = i;
    let mut v: i64 = 0;
    while i < en && s[i].is_ascii_digit() { v = (v * 10 + (s[i] - 48) as i64).min(1 << 40); i += 1; }
    if i == d0 { return -1; }
    if neg { return -1; }   // -0 も -1 になり使えない (JS も -0 - 1 = -1)
    v - 1
}

/// UTF-8 の切れ端を UTF-16 の並びにする (入力は encodeInto が作った正しい UTF-8)
fn push_utf16(out: &mut Vec<u16>, b: &[u8]) {
    match std::str::from_utf8(b) { Ok(t) => out.extend(t.encode_utf16()), Err(_) => out.extend(String::from_utf8_lossy(b).encode_utf16()) }
}
/// unent: 文字参照 (&#…;・&#x…;) と決まった名前の参照を戻した UTF-16 の並び。JS の /&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g と同じ
/// (#X は当たらない。Unicode の外の番号はそのままの文字)
fn unent(b: &[u8]) -> Vec<u16> {
    let mut out: Vec<u16> = Vec::with_capacity(b.len());
    if !b.contains(&b'&') { push_utf16(&mut out, b); return out; }
    let (mut i, mut from) = (0, 0);
    while i < b.len() {
        if b[i] != b'&' { i += 1; continue; }
        let rest = &b[i + 1..];
        let mut hit: Option<(usize, Option<u32>, &[u8])> = None;   // (使ったバイト数, 番号, 名前の参照の文字)
        if rest.first() == Some(&b'#') {
            let hex = rest.get(1) == Some(&b'x');
            let d0 = if hex { 2 } else { 1 };
            let mut k = d0;
            let mut v: u64 = 0;
            while k < rest.len() && (if hex { rest[k].is_ascii_hexdigit() } else { rest[k].is_ascii_digit() }) {
                let d = (rest[k] as char).to_digit(16).unwrap() as u64;
                v = (v * if hex { 16 } else { 10 } + d).min(0x1_0000_0000);
                k += 1;
            }
            if k > d0 && rest.get(k) == Some(&b';') { hit = Some((k + 2, (v <= 0x10ffff).then_some(v as u32), &[])); }
        } else {
            for (nm, ch) in [(&b"amp"[..], &b"&"[..]), (b"lt", b"<"), (b"gt", b">"), (b"quot", b"\""), (b"apos", b"'")] {
                if rest.len() > nm.len() && &rest[..nm.len()] == nm && rest[nm.len()] == b';' { hit = Some((nm.len() + 2, None, ch)); break; }
            }
        }
        match hit {
            None => { i += 1; }
            Some((used, code, ch)) => {
                push_utf16(&mut out, &b[from..i]);
                let raw = &b[i..i + used];
                if !ch.is_empty() { push_utf16(&mut out, ch); }
                else if let Some(c) = code {
                    if c >= 0x10000 { let c2 = c - 0x10000; out.push(0xd800 + (c2 >> 10) as u16); out.push(0xdc00 + (c2 & 0x3ff) as u16); } else { out.push(c as u16); }   // String.fromCodePoint と同じ (片割れのサロゲートもそのまま)
                } else { push_utf16(&mut out, raw); }
                i += used; from = i;
            }
        }
    }
    push_utf16(&mut out, &b[from..]);
    out
}
/// 番号の文字 String(n) の UTF-16
fn num_key(n: u32) -> Vec<u16> { n.to_string().encode_utf16().collect() }
/// 文字参照を戻した id が String(n) と同じか (参照の無い id は器を作らずにバイトで見比べる)
fn id_is_num(raw: &[u8], n: u32) -> bool {
    if raw.contains(&b'&') { return unent(raw) == num_key(n); }
    let mut d = [0u8; 10];
    let (mut k, mut v) = (10, n);
    loop { k -= 1; d[k] = b'0' + (v % 10) as u8; v /= 10; if v == 0 { break; } }
    raw == &d[k..]
}
/// unent の結果を器 out に入れる (器を使い回す)
fn unent_into(out: &mut Vec<u16>, b: &[u8]) {
    out.clear();
    if !b.contains(&b'&') && b.is_ascii() { out.extend(b.iter().map(|&c| c as u16)); return; }
    out.extend_from_slice(&unent(b));
}
/// 属性の中の id="…" (id='…') の値の位置。JS の /(?:^|\s)id\s*=\s*(?:"([^"]*)"|'([^']*)')/ と同じ (最初に当たるもの)
fn find_id(a: &[u8]) -> Option<(usize, usize)> {
    let try_at = |q: usize| -> Option<(usize, usize)> {
        if a.len() < q + 2 || &a[q..q + 2] != b"id" { return None; }
        let mut k = q + 2;
        while k < a.len() { let w = ws_len(a, k); if w == 0 { break; } k += w; }
        if at(a, k) != b'=' as i32 { return None; }
        k += 1;
        while k < a.len() { let w = ws_len(a, k); if w == 0 { break; } k += w; }
        let qc = at(a, k);
        if qc != b'"' as i32 && qc != b'\'' as i32 { return None; }
        let e = index_of(a, qc as u8, k + 1)?;
        Some((k + 1, e))
    };
    if let Some(r) = try_at(0) { return Some(r); }
    let mut p = 0;
    while p < a.len() {
        let w = ws_len(a, p);
        if w > 0 { if let Some(r) = try_at(p + w) { return Some(r); } p += w; } else { p += 1; }
    }
    None
}
/// 三角形の属性に i="1" (見えない三角形) があるか。JS の /\bi\s*=\s*["']1["']/ と同じ
fn hidden_face(a: &[u8]) -> bool {
    for p in 0..a.len() {
        if a[p] != b'i' || (p > 0 && is_word_c(a[p - 1])) { continue; }
        let mut k = p + 1;
        while k < a.len() { let w = ws_len(a, k); if w == 0 { break; } k += w; }
        if at(a, k) != b'=' as i32 { continue; }
        k += 1;
        while k < a.len() { let w = ws_len(a, k); if w == 0 { break; } k += w; }
        let q1 = at(a, k);
        if (q1 == 34 || q1 == 39) && at(a, k + 1) == 49 && (at(a, k + 2) == 34 || at(a, k + 2) == 39) { return true; }
    }
    false
}

/// 面の中の片 (受け皿の len バイト、注釈は JS が外したもの) の点を読む。読んだ点の数を返し、点は lx_out_p に (東, 北, 高さ) で置く
#[unsafe(no_mangle)]
#[allow(static_mut_refs)]
pub unsafe extern "C" fn lx_points(len: usize) -> u32 { unsafe {
    let s = &BUF[..len];
    let t = tin();
    let abs = COORD_ABS;
    let crd = |v: f64| v.is_finite() && v.abs() <= abs;
    OUT_P.clear();
    let (mut elm, mut tok) = ([0usize; 4], [0usize; 6]);
    let mut added = 0u32;
    let mut p = next_elem(s, 0, b'P', &mut elm);
    while let Some(after) = p {
        let (a0, a1) = (elm[0], elm[1]);
        let k = words(s, 3, elm[2], elm[3], &mut tok);
        let north = if k > 0 { parse_float(s, tok[0], tok[1]) } else { f64::NAN };
        let east = if k > 1 { parse_float(s, tok[2], tok[3]) } else { f64::NAN };
        let z = if k > 2 { parse_float(s, tok[4], tok[5]) } else { f64::NAN };
        if crd(north) && crd(east) {
            let im = if a1 > a0 { find_id(&s[a0..a1]).map(|(x, y)| a0 + x..a0 + y) } else { None };
            if t.ids.is_none()
                && let Some(r) = &im
                    && !id_is_num(&s[r.clone()], t.n + 1) {   // 番号が 1, 2, 3 … と並ばないときは、番号の表を作る
                        let mut m: HashMap<Vec<u16>, u32, BuildHasherDefault<Fnv>> = HashMap::default();
                        for i in 1..=t.n { m.insert(num_key(i), i - 1); }
                        t.ids = Some(m);
                    }
            if let Some(m) = t.ids.as_mut() { m.insert(match im { Some(r) => unent(&s[r]), None => num_key(t.n + 1) }, t.n); }
            OUT_P.push(east); OUT_P.push(north); OUT_P.push(if crd(z) { z } else { f64::NAN });
            t.n += 1; added += 1;
            if RANGE[6] == 0.0 { RANGE[0] = east; RANGE[1] = north; RANGE[2] = east; RANGE[3] = north; RANGE[6] = 1.0; }
            else { if east < RANGE[0] { RANGE[0] = east; } if east > RANGE[2] { RANGE[2] = east; } if north < RANGE[1] { RANGE[1] = north; } if north > RANGE[3] { RANGE[3] = north; } }
            if crd(z) { if z < RANGE[4] { RANGE[4] = z; } if z > RANGE[5] { RANGE[5] = z; } }
        }
        p = next_elem(s, after, b'P', &mut elm);
    }
    added
}}

/// 面の中の片の三角形を読む。読んだ三角形の数を返し、点の番号 3 つずつを lx_out_f に置く (使えない番号のものは飛ばして数える)
#[unsafe(no_mangle)]
#[allow(static_mut_refs)]
pub unsafe extern "C" fn lx_faces(len: usize) -> u32 { unsafe {
    let s = &BUF[..len];
    let t = tin();
    OUT_F.clear();
    let (mut elm, mut tok) = ([0usize; 4], [0usize; 10]);   // 語は 5 つまで (4 点の面かを見分ける)
    let mut added = 0u32;
    let n = t.n as i64;
    let mut key: Vec<u16> = Vec::new();
    let mut p = next_elem(s, 0, b'F', &mut elm);
    while let Some(after) = p {
        t.f_seen += 1;
        let k = if elm[1] > elm[0] && hidden_face(&s[elm[0]..elm[1]]) { 0 } else { words(s, 5, elm[2], elm[3], &mut tok) };   // i="1" は見えない面
        if k >= 3 {
            let mut ix = |a: usize, b: usize| -> i64 {
                match t.ids.as_ref() { Some(m) => { unent_into(&mut key, &s[a..b]); m.get(&key[..]).map_or(-1, |&v| v as i64) }, None => word_index(s, a, b) }
            };
            // 語が 4 つの面は、格子の面 (surfType="grid") の四角形。2 つの三角形に分ける
            let m = if k == 4 { 4 } else { 3 };
            let mut v = [0i64; 4];
            for q in 0..m { v[q] = ix(tok[q * 2], tok[q * 2 + 1]); }
            if v[..m].iter().all(|&i| i >= 0 && i < n) {
                for q in 1..m - 1 { OUT_F.push(v[0] as u32); OUT_F.push(v[q] as u32); OUT_F.push(v[q + 1] as u32); added += 1; }
            }
            else { t.skipped += 1; }
        }
        p = next_elem(s, after, b'F', &mut elm);
    }
    added
}}
