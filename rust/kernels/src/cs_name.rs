// 【追加 0.10715】座標系の名前・番号から平面直角座標系の系と測地系を見分ける所 (src/app/formats/geo/plane-coords.ts の PlaneCoords.info)。
// 0.10714 までの TypeScript は tests/unit/ref/plane-coords-info-ts.ts。正規表現をそのまま写した (位置は字の番号、大文字・小文字を問わないのは
// ASCII の字だけ (JS の i で、ここで比べる字は ASCII だけのため)、\s は JS の空白、\b は ASCII の単語の字との境)。
// 名前は NFKC にしてから見る (unicode-normalization。JS の normalize('NFKC') と同じ決まり)。
use std::vec::Vec;
use unicode_normalization::UnicodeNormalization;
use crate::jsutil::js_ws;
use crate::{text_clear, text_push_u16, OUT_F64};

const ROMAN: [&str; 19] = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII", "XIII", "XIV", "XV", "XVI", "XVII", "XVIII", "XIX"];

pub(crate) fn utf16_str(u: &[u16]) -> String { char::decode_utf16(u.iter().copied()).map(|r| r.unwrap_or('\u{FFFD}')).collect() }
pub(crate) fn nfkc(s: &str) -> Vec<char> { s.nfkc().collect() }
/// s[i..] が w (ASCII) と大文字・小文字を問わず同じか
pub(crate) fn ci_at(s: &[char], i: usize, w: &str) -> bool {
    let w = w.as_bytes();
    i + w.len() <= s.len() && w.iter().enumerate().all(|(k, &b)| { let c = s[i + k]; (c as u32) < 128 && (c as u8).eq_ignore_ascii_case(&b) })
}
/// s[i..] が w (どの字でも、そのまま) と同じか
pub(crate) fn at(s: &[char], i: usize, w: &str) -> bool { let mut k = i; for c in w.chars() { if k >= s.len() || s[k] != c { return false; } k += 1; } true }
pub(crate) fn ci_has(s: &[char], w: &str) -> bool { (0..s.len()).any(|i| ci_at(s, i, w)) }
pub(crate) fn has(s: &[char], w: &str) -> bool { (0..s.len()).any(|i| at(s, i, w)) }
pub(crate) fn skip_ws(s: &[char], mut i: usize) -> usize { while i < s.len() && js_ws(s[i]) { i += 1; } i }
pub(crate) fn is_word(c: char) -> bool { c.is_ascii_alphanumeric() || c == '_' }
fn ivx(c: char, ci: bool) -> bool { matches!(c, 'I' | 'V' | 'X') || (ci && matches!(c, 'i' | 'v' | 'x')) }
fn run(s: &[char], i: usize, f: impl Fn(char) -> bool) -> usize { let mut e = i; while e < s.len() && f(s[e]) { e += 1; } e }
pub(crate) fn from_roman(r: &[char]) -> Option<f64> {
    let u: String = r.iter().map(|c| c.to_ascii_uppercase()).collect();
    ROMAN.iter().position(|x| *x == u).map(|p| (p + 1) as f64)
}
fn digits_num(d: &[char]) -> f64 { let t: String = d.iter().collect(); t.parse::<f64>().unwrap_or(f64::NAN) }
/// num(t): 数字だけなら Number、でなければローマ数字の番号
fn num(t: &[char]) -> Option<f64> { if !t.is_empty() && t.iter().all(|c| c.is_ascii_digit()) { Some(digits_num(t)) } else { from_roman(t) } }

/// /jgd|wgs|itrf|世界測地系|日本測地系\s*\(?\s*20\d\d|測地成果\s*20\d\d/i
fn jgd(s: &[char]) -> bool {
    if ci_has(s, "jgd") || ci_has(s, "wgs") || ci_has(s, "itrf") || has(s, "世界測地系") { return true; }
    let year = |i: usize| i + 4 <= s.len() && s[i] == '2' && s[i + 1] == '0' && s[i + 2].is_ascii_digit() && s[i + 3].is_ascii_digit();
    for i in 0..s.len() {
        if at(s, i, "日本測地系") {
            let mut j = skip_ws(s, i + 5);
            if j < s.len() && s[j] == '(' { j += 1; }
            if year(skip_ws(s, j)) { return true; }
        }
        if at(s, i, "測地成果") && year(skip_ws(s, i + 4)) { return true; }
    }
    false
}
fn tokyo(s: &[char]) -> bool { ci_has(s, "tokyo") || has(s, "旧日本測地系") || has(s, "日本測地系") }

/// /Plane Rectangular(?: CS)?\s+(?:Zone\s+)?([IVX]+|\d+)\b/i の字
fn m_plane(s: &[char]) -> Option<Vec<char>> {
    for p in 0..s.len() {
        if !ci_at(s, p, "plane rectangular") { continue; }
        let after = p + 17;
        for cs in [true, false] {
            let mut i = after;
            if cs { if ci_at(s, i, " cs") { i += 3; } else { continue; } }
            let j = skip_ws(s, i);
            if j == i { continue; }
            let mut starts = Vec::new();
            if ci_at(s, j, "zone") { let k = skip_ws(s, j + 4); if k > j + 4 { starts.push(k); } }
            starts.push(j);
            for k in starts {
                let e = run(s, k, |c| ivx(c, true));
                if e > k && !(e < s.len() && is_word(s[e])) { return Some(s[k..e].to_vec()); }
                let e = run(s, k, |c| c.is_ascii_digit());
                if e > k && !(e < s.len() && is_word(s[e])) { return Some(s[k..e].to_vec()); }
            }
        }
    }
    None
}
/// /第\s*(\d+|[IVX]+)\s*(?:座標)?系/
fn m_dai(s: &[char]) -> Option<Vec<char>> {
    for p in 0..s.len() {
        if s[p] != '第' { continue; }
        let k = skip_ws(s, p + 1);
        for f in [(|c: char| c.is_ascii_digit()) as fn(char) -> bool, |c: char| ivx(c, false)] {
            let e = run(s, k, f);
            if e == k { continue; }
            let j = skip_ws(s, e);
            if at(s, j, "座標系") || (j < s.len() && s[j] == '系') { return Some(s[k..e].to_vec()); }
        }
    }
    None
}
/// /平面直角座標系?\s*([IVX]+)\s*系?/
fn m_heimen(s: &[char]) -> Option<Vec<char>> {
    for p in 0..s.len() {
        if !at(s, p, "平面直角座標") { continue; }
        let mut i = p + 6;
        if i < s.len() && s[i] == '系' { i += 1; }
        let k = skip_ws(s, i);
        let e = run(s, k, |c| ivx(c, false));
        if e > k { return Some(s[k..e].to_vec()); }
    }
    None
}
/// /^\s*(\d{1,2}|[IVX]+)\s*(?:\(\s*[XY]\s*,\s*[XY]\s*\))?\s*$/
fn m_hcs(s: &[char]) -> Option<Vec<char>> {
    let k = skip_ws(s, 0);
    let tail_ok = |mut i: usize| -> bool {
        i = skip_ws(s, i);
        if i < s.len() && s[i] == '(' {
            let xy = |j: usize| j < s.len() && (s[j] == 'X' || s[j] == 'Y');
            let mut j = skip_ws(s, i + 1);
            if xy(j) {
                j = skip_ws(s, j + 1);
                if j < s.len() && s[j] == ',' {
                    j = skip_ws(s, j + 1);
                    if xy(j) {
                        j = skip_ws(s, j + 1);
                        if j < s.len() && s[j] == ')' && skip_ws(s, j + 1) == s.len() { return true; }
                    }
                }
            }
        }
        i == s.len()
    };
    let e = run(s, k, |c| c.is_ascii_digit());
    for n in [2usize, 1] { if e - k >= n && tail_ok(k + n) { return Some(s[k..k + n].to_vec()); } }
    let e = run(s, k, |c| ivx(c, false));
    if e > k && tail_ok(e) { return Some(s[k..e].to_vec()); }
    None
}

/// PlaneCoords.info。文字の並び (UTF-16) は name・desc・horizontalDatum・horizontalCoordinateSystemName・epsgCode の 5 つ (長さ -1 は無い)。
/// OUT_F64 = [系 (無ければ NaN), 測地系 (0 jgd・1 tokyo・2 unknown)]、OUT_TEXT = text
#[no_mangle]
pub unsafe extern "C" fn plane_info(pool: *const u16, lens: *const f64) {
    let lens = std::slice::from_raw_parts(lens, 5);
    let mut at0 = 0usize;
    let mut parts: Vec<Option<&[u16]>> = Vec::new();
    for &l in lens {
        if l < 0.0 { parts.push(None); continue; }
        let n = l as usize;
        parts.push(Some(if n == 0 { &[][..] } else { std::slice::from_raw_parts(pool.add(at0), n) }));
        at0 += n;
    }
    let get = |i: usize| -> &[u16] { parts[i].unwrap_or(&[]) };
    let (name_u, desc_u, hd_u, hcs_u, epsg_u) = (get(0), get(1), get(2), get(3), get(4));
    let (name, desc, hcs) = (utf16_str(name_u), utf16_str(desc_u), utf16_str(hcs_u));
    let dt: Vec<char> = nfkc(&utf16_str(hd_u)).into_iter().collect::<String>().to_lowercase().chars().collect();
    let others = nfkc(&format!("{} {} {}", name, desc, hcs));
    let mut datum = if !dt.is_empty() { if jgd(&dt) { 0.0 } else if dt.iter().collect::<String>() == "td" || tokyo(&dt) { 1.0 } else { 2.0 } }
        else if !jgd(&others) && tokyo(&others) { 1.0 } else { 0.0 };
    // epsg: replace(/^EPSG:/i, '').trim()
    let e0: Vec<char> = utf16_str(epsg_u).chars().collect();
    let e1 = if ci_at(&e0, 0, "epsg:") { &e0[5..] } else { &e0[..] };
    let e2: String = e1.iter().collect::<String>();
    let e2 = crate::jsutil::js_trim(&e2).to_string();
    let mut zone: Option<f64> = None;
    if !e2.is_empty() {
        let n: String = nfkc(&e2).into_iter().collect();
        let t = crate::jsutil::js_trim(&n);
        let v = crate::jsnum::js_number(t.as_bytes());
        if let Some((z, tk)) = crate::plane::zone_of_epsg(v) { zone = Some(z); if tk { datum = 1.0; } }
    }
    if zone.is_none() {
        let txt = &others;
        if let Some(m) = m_plane(txt) { zone = num(&m); }
        if zone.is_none() { if let Some(m) = m_dai(txt) { zone = num(&m); } }
        if zone.is_none() { if let Some(m) = m_heimen(txt) { zone = from_roman(&m); } }
        if zone.is_none() { if let Some(m) = m_hcs(&nfkc(&hcs)) { zone = num(&m); } }
    }
    if let Some(z) = zone { if z < 1.0 || z > 19.0 { zone = None; } }
    // text: [name, hcs, horizontalDatum].filter(Boolean).join(' ・ ')
    let sep: Vec<u16> = " ・ ".encode_utf16().collect();
    let mut text: Vec<u16> = Vec::new();
    for p in [name_u, hcs_u, hd_u] { if !p.is_empty() { if !text.is_empty() { text.extend_from_slice(&sep); } text.extend_from_slice(p); } }
    text_clear();
    text_push_u16(&text);
    OUT_F64 = vec![zone.unwrap_or(f64::NAN), datum];
}
