// 【追加 0.10715】座標系の名前・番号から平面直角座標系の系と測地系を見分ける所 (src/app/formats/geo/plane-coords.ts の PlaneCoords.info)。
// 0.10714 までの TypeScript は tests/unit/ref/plane-coords-info-ts.ts。正規表現をそのまま写した (位置は字の番号、大文字・小文字を問わないのは
// ASCII の字だけ (JS の i で、ここで比べる字は ASCII だけのため)、\s は JS の空白、\b は ASCII の単語の字との境)。
// 名前は NFKC にしてから見る (unicode-normalization。JS の normalize('NFKC') と同じ決まり)。
use std::vec::Vec;
use unicode_normalization::UnicodeNormalization;
use crate::base::jsutil::js_ws;
use crate::{text_clear, text_push_u16, OUT_F64};

const ROMAN: [&str; 19] = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII", "XIII", "XIV", "XV", "XVI", "XVII", "XVIII", "XIX"];

pub(crate) fn utf16_str(u: &[u16]) -> String { char::decode_utf16(u.iter().copied()).map(|r| r.unwrap_or('\u{FFFD}')).collect() }   // UTF-16 の列を文字列にする (壊れた並びは U+FFFD)
pub(crate) fn nfkc(s: &str) -> Vec<char> { s.nfkc().collect() }   // NFKC にそろえた文字の並び
/// s[i..] が w (ASCII) と大文字・小文字を問わず同じか
pub(crate) fn ci_at(s: &[char], i: usize, w: &str) -> bool {
    let w = w.as_bytes();
    i + w.len() <= s.len() && w.iter().enumerate().all(|(k, &b)| { let c = s[i + k]; (c as u32) < 128 && (c as u8).eq_ignore_ascii_case(&b) })
}
/// s[i..] が w (どの字でも、そのまま) と同じか
pub(crate) fn at(s: &[char], i: usize, w: &str) -> bool { let mut k = i; for c in w.chars() { if k >= s.len() || s[k] != c { return false; } k += 1; } true }
pub(crate) fn ci_has(s: &[char], w: &str) -> bool { (0..s.len()).any(|i| ci_at(s, i, w)) }   // s の中に w が (大文字小文字を区別せず) あるか
pub(crate) fn has(s: &[char], w: &str) -> bool { (0..s.len()).any(|i| at(s, i, w)) }   // s の中に w があるか
pub(crate) fn skip_ws(s: &[char], mut i: usize) -> usize { while i < s.len() && js_ws(s[i]) { i += 1; } i }   // 位置 i から空白を読み飛ばした位置
pub(crate) fn is_word(c: char) -> bool { c.is_ascii_alphanumeric() || c == '_' }   // 英数字か下線か
fn ivx(c: char, ci: bool) -> bool { matches!(c, 'I' | 'V' | 'X') || (ci && matches!(c, 'i' | 'v' | 'x')) }   // ローマ数字の I・V・X か (ci なら小文字も)
fn run(s: &[char], i: usize, f: impl Fn(char) -> bool) -> usize { let mut e = i; while e < s.len() && f(s[e]) { e += 1; } e }   // 位置 i から条件 f を満たす字が続く終わりの位置
pub(crate) fn from_roman(r: &[char]) -> Option<f64> {   // ローマ数字を数にする (表に無ければ None)
    let u: String = r.iter().map(|c| c.to_ascii_uppercase()).collect();
    ROMAN.iter().position(|x| *x == u).map(|p| (p + 1) as f64)
}
fn digits_num(d: &[char]) -> f64 { let t: String = d.iter().collect(); t.parse::<f64>().unwrap_or(f64::NAN) }   // 数字の並びを数に (読めなければ NaN)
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
fn tokyo(s: &[char]) -> bool { ci_has(s, "tokyo") || has(s, "旧日本測地系") || has(s, "日本測地系") }   // 「Tokyo」「日本測地系」を含むか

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

/// PlaneCoords.info の系 (無ければ None) と測地系 (0 jgd・1 tokyo・2 unknown)。【変更 0.10716】CadGeo からも使う
pub(crate) fn info(name_u: &[u16], desc_u: &[u16], hd_u: &[u16], hcs_u: &[u16], epsg_u: &[u16]) -> (Option<f64>, f64) {
    let (name, desc, hcs) = (utf16_str(name_u), utf16_str(desc_u), utf16_str(hcs_u));
    let dt: Vec<char> = nfkc(&utf16_str(hd_u)).into_iter().collect::<String>().to_lowercase().chars().collect();
    let others = nfkc(&format!("{name} {desc} {hcs}"));
    let mut datum = if !dt.is_empty() { if jgd(&dt) { 0.0 } else if dt.iter().collect::<String>() == "td" || tokyo(&dt) { 1.0 } else { 2.0 } }
        else if !jgd(&others) && tokyo(&others) { 1.0 } else { 0.0 };
    // epsg: replace(/^EPSG:/i, '').trim()
    let e0: Vec<char> = utf16_str(epsg_u).chars().collect();
    let e1 = if ci_at(&e0, 0, "epsg:") { &e0[5..] } else { &e0[..] };
    let e2: String = e1.iter().collect::<String>();
    let e2 = crate::base::jsutil::js_trim(&e2).to_string();
    let mut zone: Option<f64> = None;
    if !e2.is_empty() {
        let n: String = nfkc(&e2).into_iter().collect();
        let t = crate::base::jsutil::js_trim(&n);
        let v = crate::base::jsnum::js_number(t.as_bytes());
        if let Some((z, tk)) = crate::geo::plane::zone_of_epsg(v) { zone = Some(z); if tk { datum = 1.0; } }
    }
    if zone.is_none() {
        let txt = &others;
        if let Some(m) = m_plane(txt) { zone = num(&m); }
        if zone.is_none() && let Some(m) = m_dai(txt) { zone = num(&m); }
        if zone.is_none() && let Some(m) = m_heimen(txt) { zone = from_roman(&m); }
        if zone.is_none() && let Some(m) = m_hcs(&nfkc(&hcs)) { zone = num(&m); }
    }
    if let Some(z) = zone && (z < 1.0 || z > 19.0) { zone = None; }
    (zone, datum)
}

/// PlaneCoords.info。文字の並び (UTF-16) は name・desc・horizontalDatum・horizontalCoordinateSystemName・epsgCode の 5 つ (長さ -1 は無い)。
/// OUT_F64 = [系 (無ければ NaN), 測地系 (0 jgd・1 tokyo・2 unknown)]、OUT_TEXT = text
#[unsafe(no_mangle)]
pub unsafe extern "C" fn plane_info(pool: *const u16, lens: *const f64) { unsafe {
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
    let (name_u, hd_u, hcs_u) = (get(0), get(2), get(3));
    let (zone, datum) = info(get(0), get(1), get(2), get(3), get(4));
    // text: [name, hcs, horizontalDatum].filter(Boolean).join(' ・ ')
    let sep: Vec<u16> = " ・ ".encode_utf16().collect();
    let mut text: Vec<u16> = Vec::new();
    for p in [name_u, hcs_u, hd_u] { if !p.is_empty() { if !text.is_empty() { text.extend_from_slice(&sep); } text.extend_from_slice(p); } }
    text_clear();
    text_push_u16(&text);
    OUT_F64 = vec![zone.unwrap_or(f64::NAN), datum];
}}

// =================================================================================================
// 【追加 0.10716】DWG・DXF の地理的位置の座標系の見分けと、図面の点 → 緯度経度の計算 (src/app/formats/geo/cad-geo.ts の CadGeo の
// cs・csXml・zoneFromXmlParams・rssPoint・offset と transform の式)。0.10715 までの TypeScript は tests/unit/ref/cad-geo-ts.ts。
// XML は UTF-16 のまま見る (正規表現の位置と同じ。ラベルに入る名前も字を変えない)。i の付いた正規表現は ASCII の字だけ大文字・小文字を問わない。
// =================================================================================================
#[link(wasm_import_module = "env")]
unsafe extern "C" {
    fn js_sin(x: f64) -> f64;   // JS の Math.sin を呼ぶ (wasm の外の部品)
    fn js_cos(x: f64) -> f64;   // JS の Math.cos を呼ぶ (wasm の外の部品)
}
const GEOGRAPHIC_EPSG: [f64; 7] = [4326.0, 4612.0, 6668.0, 4019.0, 6667.0, 4258.0, 6697.0];
const TOKYO_WHY: &str = "旧日本測地系 (Tokyo Datum) は数百 m ずれるので重ねません";
const LT: u16 = b'<' as u16;
const GT: u16 = b'>' as u16;
fn uws(u: u16) -> bool { crate::geo::photo::is_js_ws(char::from_u32(u as u32).unwrap_or('\0')) }   // JS の空白文字か
fn utrim(t: &[u16]) -> &[u16] {   // UTF-16 の列の前後の空白を除く
    let (mut a, mut b) = (0, t.len());
    while a < b && uws(t[a]) { a += 1; }
    while b > a && uws(t[b - 1]) { b -= 1; }
    &t[a..b]
}
fn u_ci(t: &[u16], i: usize, w: &str) -> bool {   // t の位置 i が w と (ASCII の大文字小文字を区別せず) 一致するか
    let w = w.as_bytes();
    i + w.len() <= t.len() && w.iter().enumerate().all(|(k, &b)| { let c = t[i + k]; c < 128 && (c as u8).eq_ignore_ascii_case(&b) })
}
fn u_ci_has(t: &[u16], w: &str) -> bool { (0..t.len()).any(|i| u_ci(t, i, w)) }   // t の中に w が (大文字小文字を区別せず) あるか
fn u_skip(t: &[u16], mut i: usize) -> usize { while i < t.len() && uws(t[i]) { i += 1; } i }   // 位置 i から空白を読み飛ばした位置
fn uword(u: u16) -> bool { u < 128 && is_word(u as u8 as char) }   // ASCII の英数字か下線か
fn u_is(t: &[u16], i: usize, c: u8) -> bool { t.get(i) == Some(&(c as u16)) }   // t の位置 i が ASCII の字 c か
fn u16s(s: &str) -> Vec<u16> { s.encode_utf16().collect() }   // 文字列を UTF-16 の列にする
fn u_has(t: &[u16], w: &str) -> bool { let w = u16s(w); t.windows(w.len()).any(|x| x == &w[..]) }   // t の中に w があるか
/// Number(s) (s は JS の空白を除いてから。ASCII でない字があれば NaN)
fn u_number(t: &[u16]) -> f64 {
    let t = utrim(t);
    if t.iter().any(|&c| c >= 128) { return f64::NAN; }
    let b: Vec<u8> = t.iter().map(|&c| c as u8).collect();
    crate::base::jsnum::js_number(&b)
}
fn zen(z: f64) -> String { format!("平面直角座標系 第 {} 系", crate::base::jsutil::js_num_str(z)) }   // 平面直角座標系の系の名前 (「第 n 系」) にする

/// tag(xml, name): /<name(?:\s[^>]*)?>([^<]*)<\/name>/i の字を JS の trim して返す (無ければ空)
fn tag<'a>(x: &'a [u16], name: &str) -> &'a [u16] {
    let n = name.len();
    for i in 0..x.len() {
        if x[i] != LT || !u_ci(x, i + 1, name) { continue; }
        let j = i + 1 + n;
        let g = if j < x.len() && uws(x[j]) { x[j..].iter().position(|&c| c == GT).map(|p| j + p) } else if u_is(x, j, b'>') { Some(j) } else { None };
        let Some(g) = g else { continue };
        let c0 = g + 1;
        let e = c0 + x[c0..].iter().position(|&c| c == LT).unwrap_or(x.len() - c0);
        if u_is(x, e, b'<') && u_is(x, e + 1, b'/') && u_ci(x, e + 2, name) && u_is(x, e + 2 + n, b'>') { return utrim(&x[c0..e]); }
    }
    &[]
}
/// /<(Projected|Geographic)CoordinateSystem\b[^>]*?(?:\bid="([^"]*)")?[^>]*>([\s\S]*?)<\/\1CoordinateSystem>/i
/// (id の組は \b の後に i が来られないので取れない。経緯度か・中身)
fn cs_block(x: &[u16]) -> Option<(bool, &[u16])> {
    for i in 0..x.len() {
        if x[i] != LT { continue; }
        let (geo, kw) = if u_ci(x, i + 1, "projected") { (false, "projected") } else if u_ci(x, i + 1, "geographic") { (true, "geographic") } else { continue };
        let j = i + 1 + kw.len();
        if !u_ci(x, j, "coordinatesystem") { continue; }
        let j = j + 16;
        if j < x.len() && uword(x[j]) { continue; }
        let Some(p) = x[j..].iter().position(|&c| c == GT) else { continue };
        let b0 = j + p + 1;
        let close = (b0..x.len()).find(|&k| x[k] == LT && u_is(x, k + 1, b'/') && u_ci(x, k + 2, kw) && u_ci(x, k + 2 + kw.len(), "coordinatesystem") && u_is(x, k + 18 + kw.len(), b'>'));
        if let Some(e) = close { return Some((geo, &x[b0..e])); }
    }
    None
}
/// /<Alias\s+id="(\d+)"\s+type="CoordinateSystem"\s*>([\s\S]*?)<\/Alias>/gi の i から (終わり・番号・中身)
fn alias_at(x: &[u16], i: usize) -> Option<(usize, f64, &[u16])> {
    if !(x[i] == LT && u_ci(x, i + 1, "alias")) { return None; }
    let j = i + 6;
    let k = u_skip(x, j);
    if k == j || !u_ci(x, k, "id=\"") { return None; }
    let d0 = k + 4;
    let mut d1 = d0;
    while d1 < x.len() && (0x30..=0x39).contains(&x[d1]) { d1 += 1; }
    if d1 == d0 || !u_is(x, d1, b'"') { return None; }
    let j = d1 + 1;
    let k = u_skip(x, j);
    if k == j || !u_ci(x, k, "type=\"coordinatesystem\"") { return None; }
    let k = u_skip(x, k + 23);
    if !u_is(x, k, b'>') { return None; }
    let b0 = k + 1;
    let e = (b0..x.len()).find(|&q| u_ci(x, q, "</alias>"))?;
    Some((e + 8, u_number(&x[d0..d1]), &x[b0..e]))
}
/// 座標系の EPSG の別名 (中身に EPSG とある最初のもの)。無ければ 0
fn alias_epsg(x: &[u16]) -> f64 {
    let mut i = 0;
    while i < x.len() {
        match alias_at(x, i) {
            Some((end, v, body)) => { if u_ci_has(body, "epsg") { return v; } i = end; }
            None => i += 1,
        }
    }
    0.0
}
/// /japan[-_ ]?(?:zone[-_ ]?)?(\d{1,2}|[IVX]+)\b/i の字
fn m_japan(t: &[u16]) -> Option<&[u16]> {
    let sep = |i: usize| i < t.len() && (t[i] == b'-' as u16 || t[i] == b'_' as u16 || t[i] == b' ' as u16);
    let bnd = |e: usize| e >= t.len() || !uword(t[e]);   // 直前は数字かローマ数字 (単語の字)
    let digit = |u: u16| (0x30..=0x39).contains(&u);
    let ivx = |u: u16| matches!(u as u8 as char, 'I' | 'V' | 'X' | 'i' | 'v' | 'x') && u < 128;
    for p in 0..t.len() {
        if !u_ci(t, p, "japan") { continue; }
        let a = p + 5;
        let mut s1 = Vec::new();
        if sep(a) { s1.push(a + 1); }
        s1.push(a);
        for i in s1 {
            let mut s2 = Vec::new();
            if u_ci(t, i, "zone") { let z = i + 4; if sep(z) { s2.push(z + 1); } s2.push(z); }
            s2.push(i);
            for k in s2 {
                let mut e = k;
                while e < t.len() && e < k + 2 && digit(t[e]) { e += 1; }
                for m in (k + 1..=e).rev() { if bnd(m) { return Some(&t[k..m]); } }
                let mut e = k;
                while e < t.len() && ivx(t[e]) { e += 1; }
                for m in (k + 1..=e).rev() { if bnd(m) { return Some(&t[k..m]); } }
            }
        }
    }
    None
}
/// 前の TS の CadGeo.zoneFromXmlParams: XML の投影の数値が平面直角座標系のどの系の原点か。無ければ 0
fn zone_from_xml_params(body: &[u16]) -> f64 {
    let om = tag(body, "OperationMethodId");
    let tm = (0..om.len()).any(|p| u_ci(om, p, "transverse") && u_ci(om, u_skip(om, p + 10), "mercator"));
    if !tm { return 0.0; }
    let mut ps: Vec<(String, f64)> = Vec::new();
    let mut i = 0;
    while i < body.len() {
        let m = (|| -> Option<(usize, String, f64)> {
            if !u_ci(body, i, "<parametervalue>") { return None; }
            let j = u_skip(body, i + 16);
            if !u_ci(body, j, "<operationparameterid>") { return None; }
            let a = j + 22;
            let b = a + body[a..].iter().position(|&c| c == LT)?;
            if b == a || !u_ci(body, b, "</operationparameterid>") { return None; }
            let j = u_skip(body, b + 23);
            if !u_ci(body, j, "<value") { return None; }
            let g = j + 6 + body[j + 6..].iter().position(|&c| c == GT)?;
            let c = g + 1;
            let d = c + body[c..].iter().position(|&q| q == LT)?;
            if d == c || !u_ci(body, d, "</value>") { return None; }
            let key: String = String::from_utf16_lossy(&body[a..b]).to_lowercase().chars().filter(|&q| !js_ws(q)).collect();
            Some((d + 8, key, u_number(&body[c..d])))
        })();
        match m {
            Some((e, k, v)) => { match ps.iter_mut().find(|p| p.0 == k) { Some(p) => p.1 = v, None => ps.push((k, v)) } i = e; }
            None => i += 1,
        }
    }
    let get = |ns: &[&str]| ns.iter().find_map(|n| ps.iter().find(|p| p.0 == *n).map(|p| p.1)).unwrap_or(f64::NAN);
    let lat = get(&["latitudeofnaturalorigin", "latitudeoforigin"]);
    let lon = get(&["longitudeofnaturalorigin", "centralmeridian", "longitudeoforigin"]);
    let k = get(&["scalefactoratnaturalorigin", "scalefactor"]);
    let fe = get(&["falseeasting"]);
    let fnn = get(&["falsenorthing"]);
    if !((k - 0.9999).abs() < 1e-9) || (fe.is_finite() && fe != 0.0) || (fnn.is_finite() && fnn != 0.0) { return 0.0; }
    match crate::geo::plane::origins().iter().position(|o| (o[0] - lat).abs() < 1e-6 && (o[1] - lon).abs() < 1e-6) { Some(i) => (i + 1) as f64, None => 0.0 }
}
/// 見分けた座標系: 種類 (0 平面直角・1 経緯度・2 重ねない・3 ほか)、系、ラベル、重ねない訳
type Cs = (u32, f64, Vec<u16>, Vec<u16>);
fn cs_no(label: Vec<u16>) -> Cs { (2, 0.0, label, u16s(TOKYO_WHY)) }   // 地図に重ねない座標系 (旧日本測地系) の答え
/// 前の TS の CadGeo.csXml
fn cs_xml(x: &[u16]) -> Cs {
    let pm = cs_block(x);
    let geographic = pm.is_some_and(|p| p.0);
    let body = pm.map_or(x, |p| p.1);
    let name = tag(body, "Name");
    let id = name;
    let desc = tag(body, "Description");
    let datum_id = tag(body, "DatumId");
    let mut label: Vec<u16> = if !name.is_empty() { name.to_vec() } else if !desc.is_empty() { desc.to_vec() } else { u16s("名前の分からない座標系") };
    let epsg = alias_epsg(x);
    let has_epsg = epsg != 0.0 && !epsg.is_nan();
    let tokyo = u_ci_has(datum_id, "tokyo") || (u_ci_has(name, "tokyo") && !u_ci_has(name, "jgd"));
    if has_epsg { label.extend(u16s(&format!("、EPSG:{}", crate::base::jsutil::js_num_str(epsg)))); }
    if geographic || (has_epsg && GEOGRAPHIC_EPSG.contains(&epsg)) {
        let mut l = u16s("経緯度 (");
        l.extend(&label);
        l.extend(u16s(")"));
        return if tokyo || epsg == 4301.0 { cs_no(l) } else { (1, 0.0, l, Vec::new()) };
    }
    let mut zone = 0.0;
    let ez = if has_epsg { crate::geo::plane::zone_of_epsg(epsg) } else { None };
    if let Some((z, _)) = ez { zone = z; }
    if (zone == 0.0 || zone.is_nan()) && let (Some(z), _) = info(name, desc, &[], &[], &[]) && z != 0.0 { zone = z; }
    if zone == 0.0 || zone.is_nan() {
        let mut t = name.to_vec();
        t.push(b' ' as u16);
        t.extend_from_slice(id);
        if let Some(m) = m_japan(&t) {
            zone = if m.iter().all(|&c| (0x30..=0x39).contains(&c)) { u_number(m) }
                else { let u: String = m.iter().map(|&c| (c as u8 as char).to_ascii_uppercase()).collect(); ROMAN.iter().position(|r| *r == u).map_or(0.0, |p| (p + 1) as f64) };
        }
    }
    let mut from_params = false;
    if zone == 0.0 || zone.is_nan() { zone = zone_from_xml_params(body); from_params = zone > 0.0; }
    if zone < 1.0 || zone > 19.0 { zone = 0.0; }
    if zone != 0.0 && !zone.is_nan() {
        let mut zl = u16s(&format!("{} (", zen(zone)));
        zl.extend(&label);
        zl.extend(u16s(if from_params { "、投影の数値から)" } else { ")" }));
        if tokyo || ez.is_some_and(|e| e.1) { let mut l = u16s("旧日本測地系 "); l.extend(zl); return cs_no(l); }
        return (0, zone, zl, Vec::new());
    }
    (3, 0.0, label, Vec::new())
}
/// CadGeo.cs: 座標系の定義 (XML・WKT・名前) を見分ける
fn cad_cs(def: &[u16]) -> Cs {
    let t = utrim(if def.first() == Some(&0xFEFF) { &def[1..] } else { def });
    if t.is_empty() { return (3, 0.0, u16s("座標系の定義なし"), Vec::new()); }
    let wkt = ["PROJCS", "PROJCRS", "GEOGCS", "GEOGCRS", "GEODCRS", "COMPD_CS", "COMPOUNDCRS"].iter().any(|kw| u_ci(t, 0, kw) && u_is(t, u_skip(t, kw.len()), b'['));
    if wkt {
        let (geographic, zone, label, _) = crate::geo::shp_view::describe(t);
        if u_has(&label, "(旧)") { return cs_no(label); }
        if zone != 0.0 && !zone.is_nan() { return (0, zone, label, Vec::new()); }
        return (if geographic { 1 } else { 3 }, 0.0, label, Vec::new());
    }
    if t[0] == LT { return cs_xml(t); }
    let (z, datum) = info(t, &[], &[], &[], &[]);
    if let Some(z) = z.filter(|&z| z != 0.0) {
        let mut l = u16s(&format!("{} (", zen(z)));
        l.extend_from_slice(t);
        l.extend(u16s(")"));
        if datum == 1.0 { let mut m = u16s("旧日本測地系 "); m.extend(l); return cs_no(m); }
        return (0, z, l, Vec::new());
    }
    (3, 0.0, t.to_vec(), Vec::new())
}
/// CadGeo.cs。OUT_F64 = [種類 (0 plane・1 geo・2 no・3 other), 系, ラベルの位置, 長さ, 訳の位置, 長さ]、文は OUT_TEXT
#[unsafe(no_mangle)]
pub unsafe extern "C" fn cad_geo_cs(p: *const u16, n: usize) { unsafe {
    let t: &[u16] = if n == 0 { &[] } else { std::slice::from_raw_parts(p, n) };
    let (kind, zone, label, why) = cad_cs(t);
    text_clear();
    let a = text_push_u16(&label);
    let b = text_push_u16(&why);
    OUT_F64 = vec![kind as f64, zone, a.0, a.1, b.0, b.1];
}}

static mut OUT1: f64 = 0.0;
/// 2 つ目の結果 (経度)
#[unsafe(no_mangle)]
pub extern "C" fn cad_geo_out1() -> f64 { unsafe { OUT1 } }
/// 数の字 (-?[\d.]+(?:e[-+]?\d+)?) の終わり
fn rss_num(t: &[u16], mut i: usize) -> Option<usize> {
    if u_is(t, i, b'-') { i += 1; }
    let d = i;
    while i < t.len() && ((0x30..=0x39).contains(&t[i]) || t[i] == b'.' as u16) { i += 1; }
    if i == d { return None; }
    if u_is(t, i, b'e') || u_is(t, i, b'E') {
        let mut k = i + 1;
        if u_is(t, k, b'-') || u_is(t, k, b'+') { k += 1; }
        let k0 = k;
        while k < t.len() && (0x30..=0x39).contains(&t[k]) { k += 1; }
        if k > k0 { i = k; }
    }
    Some(i)
}
/// CadGeo.rssPoint: /<georss:point>\s*(数)[\s,]+(数)\s*<\/georss:point>/i
fn rss_point(t: &[u16]) -> Option<(f64, f64)> {
    for i in 0..t.len() {
        if !u_ci(t, i, "<georss:point>") { continue; }
        let a = u_skip(t, i + 14);
        let Some(a1) = rss_num(t, a) else { continue };
        let mut b = a1;
        while b < t.len() && (uws(t[b]) || t[b] == b',' as u16) { b += 1; }
        if b == a1 { continue; }
        let Some(b1) = rss_num(t, b) else { continue };
        if !u_ci(t, u_skip(t, b1), "</georss:point>") { continue; }
        let (lat, lon) = (u_number(&t[a..a1]), u_number(&t[b..b1]));
        return if lat.is_finite() && lon.is_finite() && lat.abs() <= 90.0 && lon.abs() <= 180.0 { Some((lat, lon)) } else { None };
    }
    None
}
/// 緯度を返し (無ければ NaN)、経度は cad_geo_out1
#[unsafe(no_mangle)]
pub unsafe extern "C" fn cad_geo_rss(p: *const u16, n: usize) -> f64 { unsafe {
    let t: &[u16] = if n == 0 { &[] } else { std::slice::from_raw_parts(p, n) };
    match rss_point(t) { Some((a, b)) => { OUT1 = b; a } None => { OUT1 = f64::NAN; f64::NAN } }
}}
const RAD: f64 = std::f64::consts::PI / 180.0;
/// CadGeo.offset: 緯度 lat0・経度 lon0 の点から北へ n m、東へ e m の点 (GRS80 の接平面)
fn offset(lat0: f64, lon0: f64, n: f64, e: f64) -> (f64, f64) {
    let a = 6378137.0;
    let e2 = 0.00669438002290;
    let s = unsafe { js_sin(lat0 * RAD) };
    let w = (1.0 - e2 * s * s).sqrt();
    let m = a * (1.0 - e2) / (w * w * w);
    let nn = a / w;
    (lat0 + n / m / RAD, lon0 + e / (nn * unsafe { js_cos(lat0 * RAD) }) / RAD)
}
#[unsafe(no_mangle)]
pub extern "C" fn cad_geo_offset(lat0: f64, lon0: f64, n: f64, e: f64) -> f64 { let (a, b) = offset(lat0, lon0, n, e); unsafe { OUT1 = b; } a }   // 基準の点から北へ n・東へ e (m) 離れた点の緯度 (経度は OUT1)
/// transform の conv: 図面の点 (x, y) → 緯度 (重ねられなければ NaN)、経度は cad_geo_out1。
/// mode 1 は平面直角 (r0 = 原点の Y 東、r1 = X 北、系 zone)、mode 2 は接平面 (r0 = 緯度、r1 = 経度)。
/// 北の向き (nx, ny)・縮尺 k・図面の基準の点 (dx0, dy0)
#[unsafe(no_mangle)]
pub extern "C" fn cad_geo_pt(mode: u32, zone: f64, r0: f64, r1: f64, nx: f64, ny: f64, k: f64, dx0: f64, dy0: f64, x: f64, y: f64) -> f64 {
    let (dx, dy) = ((x - dx0) * k, (y - dy0) * k);
    let (n, e) = (dx * nx + dy * ny, dx * ny - dy * nx);
    let (lat, lon) = if mode == 1 { let a = crate::geo::plane::plane_to_ll(zone, r1 + n, r0 + e); (a, crate::geo::plane::plane_out1()) } else { offset(r0, r1, n, e) };
    let ok = lat.is_finite() && lon.is_finite() && lat.abs() <= 90.0 && lon.abs() <= 180.0;
    unsafe { OUT1 = if ok { lon } else { f64::NAN }; }
    if ok { lat } else { f64::NAN }
}
