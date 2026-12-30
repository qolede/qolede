// 【追加 0.9721】Shapefile の本体の側 (src/app/formats/geo/shapefile-view.ts) の、座標系の定義 (.prj の WKT) の読み・文字コードの決め方
// (.cpg・.dbf の言語ドライバ ID・中身から推し量った文字コード)・地物の選び方 (押した点の近くの線・点と、点を含む面) と巻き数。
// 0.9720 までの TypeScript は tests/unit/ref/shp-view-ts.ts に凍結し、wasm-kernels-9721-shp-view.test.ts が乱数の見本で前と同じかを比べる。
//   ・文字は JS の文字列 (UTF-16) のまま受け取り、位置は UTF-16 の単位で数える (JS の正規表現の index・slice と同じ)。
//   ・JS の正規表現の \s・trim の空白は geo/photo.rs の is_js_ws。/i は英字だけ大文字・小文字を同じに見る (u の旗が無いので)。
//   ・toUpperCase・toLowerCase は Rust の str の to_uppercase・to_lowercase (どちらも Unicode の決まりどおりで、ß → SS なども同じ)。
//   ・ブラウザーの TextDecoder が知っている名前かどうかは JS でしか分からないので、.cpg の名前の候補を返し、JS が TextDecoder に通す。
//     Shift_JIS として正しく読めるか (fatal) も JS が答える (要るときだけ)。
//   ・距離の Math.hypot は JS の Math を import して呼ぶ (dgn.rs と同じ)。ほかの四則は IEEE 754 で同じ値。
use crate::geo::photo::{is_js_ws, js_number_token};
use crate::{text_clear, text_push_u16, OUT_F64};
fn text_clear_all() { text_clear(); }   // 文字の置き場を空にする
fn f64_set(v: Vec<f64>) { unsafe { OUT_F64 = v; } }   // 数の並びを OUT_F64 に出す

#[link(wasm_import_module = "env")]
unsafe extern "C" {
    fn js_hypot(a: f64, b: f64) -> f64;   // JS の Math.hypot を呼ぶ (wasm の外の部品)
}
fn hypot(a: f64, b: f64) -> f64 { unsafe { js_hypot(a, b) } }   // JS の Math.hypot (結果を JS と同じにするため JS 側を呼ぶ)

unsafe fn units<'a>(p: *const u16, n: usize) -> &'a [u16] { unsafe {   // JS から渡された (位置, 個数) を UTF-16 の列として見る
    if n == 0 { &[] } else { std::slice::from_raw_parts(p, n) }
}}
fn ws(u: u16) -> bool { is_js_ws(char::from_u32(u as u32).unwrap_or('\u{0}')) && !(0xD800..0xE000).contains(&u) }   // JS の空白文字か (サロゲートは空白でない)
/// JS の trim (UTF-16 の単位で)
fn trim(t: &[u16]) -> &[u16] {
    let mut a = 0;
    let mut b = t.len();
    while a < b && ws(t[a]) { a += 1; }
    while b > a && ws(t[b - 1]) { b -= 1; }
    &t[a..b]
}
fn lossy(t: &[u16]) -> String { String::from_utf16_lossy(t) }   // UTF-16 を文字列にする (壊れた並びは置き換え文字)
fn u16s(s: &str) -> Vec<u16> { s.encode_utf16().collect() }   // 文字列を UTF-16 の列に
/// t[i..] が英字の語 w (大文字) で始まるか (英字は大文字・小文字を同じに見る)
fn at_ci(t: &[u16], i: usize, w: &str) -> bool {
    let w = w.as_bytes();
    if i + w.len() > t.len() { return false; }
    w.iter().enumerate().all(|(j, &c)| { let u = t[i + j]; u < 0x80 && (u as u8).to_ascii_uppercase() == c })
}
fn skip_ws(t: &[u16], mut i: usize) -> usize { while i < t.len() && ws(t[i]) { i += 1; } i }   // 位置 i から空白を読み飛ばした位置
fn digit(u: u16) -> bool { (0x30..=0x39).contains(&u) }   // ASCII の数字か

// ---- 文字コード -----------------------------------------------------------------------------------

/// ShpEncoding.label
fn enc_label(enc: &str) -> &str {
    match enc { "utf-8" => "UTF-8", "shift_jis" => "Shift_JIS", "euc-jp" => "EUC-JP", "iso-2022-jp" => "ISO-2022-JP", "utf-16le" => "UTF-16", _ => enc }
}
/// 日本語でない言語ドライバ ID のコードページ (ブラウザーが読める名前。TextDecoder の encoding と同じ書き方)。0x57 (その PC の ANSI) などは None
fn ldid_other(b: i32) -> Option<&'static str> {
    Some(match b {
        0x03 | 0x58 | 0x59 => "windows-1252", 0x26 | 0x65 => "ibm866", 0x4D | 0x7A => "gbk", 0x4E | 0x79 => "euc-kr", 0x4F | 0x78 => "big5",
        0x50 | 0x7C => "windows-874", 0x7D => "windows-1255", 0x7E => "windows-1256", 0xC8 => "windows-1250", 0xC9 => "windows-1251",
        0xCA => "windows-1254", 0xCB => "windows-1253", 0xCC => "windows-1257", 0x96 => "x-mac-cyrillic",
        _ => return None,
    })
}
/// .cpg の中身から、TextDecoder に渡す名前の候補 (分からなければ None)
fn cpg_candidate(text: &[u16]) -> Option<String> {
    let mut t = text;
    if t.first() == Some(&0xFEFF) { t = &t[1..]; }
    let up = lossy(trim(t)).to_uppercase();
    // /^ANSI\s*/ を除いて空なら分からない
    let t: &str = match up.strip_prefix("ANSI") { Some(r) => r.trim_start_matches(is_js_ws), None => &up };
    if t.is_empty() { return None; }
    let any = |xs: &[&str]| xs.contains(&t);
    let digits = |s: &str, lo: usize, hi: usize| s.len() >= lo && s.len() <= hi && s.bytes().all(|c| c.is_ascii_digit());
    if any(&["UTF8", "UTF-8", "65001"]) { return Some("utf-8".into()); }
    // S(HIFT)?[-_]?JIS | (CP|MS|WINDOWS-?)?932 | WINDOWS-31J | X-SJIS
    let sjis = {
        let r = t.strip_prefix("SHIFT").or_else(|| t.strip_prefix('S'));
        let r = r.map(|r| r.strip_prefix(['-', '_']).unwrap_or(r));
        r == Some("JIS") || t.strip_prefix('S').map(|r| r.strip_prefix(['-', '_']).unwrap_or(r)) == Some("JIS")
    };
    let n932 = ["CP", "MS", "WINDOWS-", "WINDOWS", ""].iter().any(|p| t.strip_prefix(p) == Some("932"));
    if sjis || n932 || any(&["WINDOWS-31J", "X-SJIS"]) { return Some("shift_jis".into()); }
    if any(&["EUCJP", "EUC-JP", "EUC_JP", "20932", "51932"]) { return Some("euc-jp".into()); }
    let iso2022 = t.strip_prefix("ISO").map(|r| r.strip_prefix(['-', '_']).unwrap_or(r)).and_then(|r| r.strip_prefix("2022"))
        .map(|r| r.strip_prefix(['-', '_']).unwrap_or(r)) == Some("JP");
    if iso2022 || any(&["50220", "50221", "50222"]) { return Some("iso-2022-jp".into()); }
    if any(&["UTF16", "UTF-16", "UTF16LE", "UTF-16LE", "1200"]) { return Some("utf-16le".into()); }
    // 【0.969】ISO 8859: ^(?:ISO[-_ ]?)?8859[-_ ]?(\d{1,2})$
    for pre in ["ISO-", "ISO_", "ISO ", "ISO", ""] {
        if let Some(r) = t.strip_prefix(pre).and_then(|r| r.strip_prefix("8859")) {
            for sep in ["-", "_", " ", ""] {
                if let Some(d) = r.strip_prefix(sep) && digits(d, 1, 2) { return Some(format!("iso-8859-{d}")); }
            }
        }
    }
    // ^(?:CP|WINDOWS-?)?(\d{3,5})$
    let n = ["CP", "WINDOWS-", "WINDOWS", ""].iter().filter_map(|p| t.strip_prefix(p)).find(|d| digits(d, 3, 5));
    Some(match n {
        Some(d) => match d {
            "936" => "gbk".into(), "949" => "euc-kr".into(), "950" => "big5".into(), "874" => "windows-874".into(),
            _ if d == "1252" || (d.len() == 4 && d.starts_with("125")) => format!("windows-{d}"),
            "28591" => "iso-8859-1".into(),
            _ => format!("ibm{d}"),
        },
        None => t.to_lowercase(),
    })
}
/// 【追加 0.9721】ShpEncoding.fromCpg の前半。TextDecoder に渡す名前の候補を文の置き場に置いて 1、分からなければ 0
#[unsafe(no_mangle)]
pub unsafe extern "C" fn shp_cpg(p: *const u16, n: usize) -> u32 { unsafe {
    text_clear_all();
    match cpg_candidate(units(p, n)) { Some(s) => { text_push_u16(&u16s(&s)); 1 } None => 0 }
}}
/// 【追加 0.9721】ShpEncoding.label。文の置き場に置く
#[unsafe(no_mangle)]
pub unsafe extern "C" fn shp_enc_label(p: *const u16, n: usize) -> u32 { unsafe {
    text_clear_all();
    let e = lossy(units(p, n));
    text_push_u16(&u16s(enc_label(&e)));
    0
}}
/// 【追加 0.9721】ShpEncoding.resolve。cpg: .cpg があれば 1。cpg_enc: その名前を TextDecoder に通した名前 (通らなければ空)。cpg_raw: .cpg の中身。
/// sniff: 見本を sniffTextEncoding で推し量った名前。sjis: 見本が Shift_JIS として正しく読めれば 1、読めなければ 0、まだ見ていなければ -1。
/// 決まれば 0 を返し、文の置き場に [文字コード, 理由] を置く (位置は f64 の置き場の 0〜3)。Shift_JIS として読めるかが要るのに sjis が -1 なら 2、
/// 中身から推し量った名前が要るのに has_sniff が 0 なら 3 (JS は答えを足して呼び直す。推し量りは要るときだけ)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn shp_encoding(cpg: u32, cpg_enc: *const u16, cpg_enc_len: usize, cpg_raw: *const u16, cpg_raw_len: usize, ldid: i32,
                                      has_sniff: u32, sniff: *const u16, sniff_len: usize, sjis: i32) -> u32 { unsafe {
    let ce = units(cpg_enc, cpg_enc_len);
    let put = |enc: &[u16], why: &[u16]| {
        text_clear_all();
        let a = text_push_u16(enc);
        let b = text_push_u16(why);
        f64_set(vec![a.0, a.1, b.0, b.1]);
        0
    };
    if cpg == 1 && !ce.is_empty() { return put(ce, &u16s(".cpg による")); }
    let hex = format!("0x{ldid:02X}");
    if ldid == 0x13 || ldid == 0x7B { return put(&u16s("shift_jis"), &u16s(&format!(".dbf の言語ドライバ ID {hex} による"))); }
    if has_sniff == 0 { return 3; }
    let s = lossy(units(sniff, sniff_len));
    let mut note: Vec<u16> = Vec::new();
    if cpg == 1 {
        // ' (.cpg の「' + String(cpgText).trim().slice(0, 20) + '」は分からない名前)'
        let r = trim(units(cpg_raw, cpg_raw_len));
        note.extend(u16s(" (.cpg の「"));
        note.extend_from_slice(&r[..r.len().min(20)]);
        note.extend(u16s("」は分からない名前)"));
    }
    let with = |head: String| { let mut v = u16s(&head); v.extend_from_slice(&note); v };
    let o = ldid_other(ldid);
    let latin = |o: &str| matches!(o, "windows-1250" | "windows-1252" | "windows-1254" | "windows-1257");
    let sl = s.to_lowercase();
    if (sl == "euc-jp" || sl == "iso-2022-jp") && o.is_none_or(latin) {
        let why = match o { Some(o) => format!("中身から推定 (言語ドライバ ID {} は {})", hex, enc_label(o)), None => "中身から推定".into() };
        return put(&u16s(&sl), &with(why));
    }
    if let Some(o) = o
        && s != "utf-8" {
            let by_id = with(format!(".dbf の言語ドライバ ID {hex} による"));
            if !latin(o) { return put(&u16s(o), &by_id); }
            return match sjis {
                -1 => 2,
                0 => put(&u16s(o), &by_id),
                _ => put(&u16s("shift_jis"), &with(format!("中身から推定 (言語ドライバ ID {} は {} だが、Shift_JIS として読める)", hex, enc_label(o)))),
            };
        }
    put(&u16s(if sl == "shift_jis" { "shift_jis" } else { &sl }), &with("中身から推定".into()))
}}

// ---- 座標系の定義 (.prj) ------------------------------------------------------------------------------

const ROMAN: [&str; 20] = ["", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII", "XIII", "XIV", "XV", "XVI", "XVII", "XVIII", "XIX"];

/// 1 文字ずつの並び (位置は文字の番号)。大文字にして空白・_・- を除いた all の照合に使う
fn find_all(all: &[char], w: &str, from: usize) -> Option<usize> {
    let w: Vec<char> = w.chars().collect();
    if all.len() < w.len() { return None; }
    (from..=all.len() - w.len()).find(|&i| all[i..i + w.len()] == w[..])
}
fn has(all: &[char], w: &str) -> bool { find_all(all, w, 0).is_some() }   // all の中に w があるか
fn is_d(c: char) -> bool { c.is_ascii_digit() }   // ASCII の数字か
fn is_ivx(c: char) -> bool { matches!(c, 'I' | 'V' | 'X') }   // ローマ数字の I・V・X か

/// /JAPAN(?:PLANERECTANGULARCS|ZONE)([IVX]+|\d{1,2})(?![IVX\d])/ の系 (見つからなければ None)。ローマ数字は ROMAN の番号 (無ければ -1)
fn zone_name(all: &[char]) -> Option<f64> {
    let mut from = 0;
    while let Some(i) = find_all(all, "JAPAN", from) {
        from = i + 1;
        let j = i + 5;
        let after = |t: &str| all[j..].iter().copied().take(t.len()).eq(t.chars());   // 【変更 0.14101】残り全部を写さない (JAPAN が多いときに何度も写していた)
        let k = if after("PLANERECTANGULARCS") { j + 18 } else if after("ZONE") { j + 4 } else { continue };
        let next = |e: usize| all.get(e).copied();
        // [IVX]+ (長い方から。後ろに IVX・数字が続かないこと)
        let mut e = k;
        while e < all.len() && is_ivx(all[e]) { e += 1; }
        if e > k && !next(e).is_some_and(|c| is_ivx(c) || is_d(c)) {
            let g: String = all[k..e].iter().collect();
            return Some(ROMAN.iter().position(|r| *r == g).map_or(-1.0, |p| p as f64));
        }
        // \d{1,2}
        let mut e = k;
        while e < all.len() && e < k + 2 && is_d(all[e]) { e += 1; }
        while e > k {
            if !next(e).is_some_and(|c| is_ivx(c) || is_d(c)) {
                let g: String = all[k..e].iter().collect();
                return Some(g.parse::<f64>().unwrap_or(0.0));
            }
            e -= 1;
        }
    }
    None
}
/// /UTMZONE(\d{1,2})([NS]?)/ の (帯の数字, 南か)
fn utm(all: &[char]) -> Option<(String, bool)> {
    let mut from = 0;
    while let Some(i) = find_all(all, "UTMZONE", from) {
        from = i + 1;
        let k = i + 7;
        let mut e = k;
        while e < all.len() && e < k + 2 && is_d(all[e]) { e += 1; }
        if e > k { return Some((all[k..e].iter().collect(), all.get(e) == Some(&'S'))); }
    }
    None
}
/// 括弧の深さ (t の各位置の後の深さ。引用符の中は数えない)
fn depths(t: &[u16]) -> Vec<i32> {
    let mut d = 0;
    let mut q = false;
    t.iter().map(|&c| {
        if c == b'"' as u16 { q = !q; } else if !q && (c == b'[' as u16 || c == b'(' as u16) { d += 1; } else if !q && (c == b']' as u16 || c == b')' as u16) { d -= 1; }
        d
    }).collect()
}
/// t[i..] が (?:AUTHORITY|ID)\s*\[\s*"EPSG"\s*,\s*"?(\d+)"?\s*\] (英字は大文字・小文字を問わない) なら (終わり, 数字の始まり, 終わり)
fn epsg_at(t: &[u16], i: usize) -> Option<(usize, usize, usize)> {
    let mut j = if at_ci(t, i, "AUTHORITY") { i + 9 } else if at_ci(t, i, "ID") { i + 2 } else { return None };
    j = skip_ws(t, j);
    if t.get(j) != Some(&(b'[' as u16)) { return None; }
    j = skip_ws(t, j + 1);
    if !(t.get(j) == Some(&(b'"' as u16)) && at_ci(t, j + 1, "EPSG") && t.get(j + 5) == Some(&(b'"' as u16))) { return None; }
    j = skip_ws(t, j + 6);
    if t.get(j) != Some(&(b',' as u16)) { return None; }
    j = skip_ws(t, j + 1);
    if t.get(j) == Some(&(b'"' as u16)) { j += 1; }
    let a = j;
    while j < t.len() && digit(t[j]) { j += 1; }
    if j == a { return None; }
    let b = j;
    if t.get(j) == Some(&(b'"' as u16)) { j += 1; }
    j = skip_ws(t, j);
    if t.get(j) != Some(&(b']' as u16)) { return None; }
    Some((j + 1, a, b))
}
fn num_of(t: &[u16]) -> f64 { let s: String = t.iter().map(|&u| u as u8 as char).collect(); js_number_token(s.as_bytes()) }   // ASCII の数字の並びを数にする

/// Prj.zoneFromParams: WKT の投影の数値から平面直角座標系の系 (1〜19)。合わなければ 0
fn zone_from_params(t: &[u16]) -> f64 {
    let up: Vec<char> = lossy(t).to_uppercase().chars().collect();
    // /PROJECTION\s*\[\s*"TRANSVERSE[_ ]MERCATOR"|METHOD\s*\[\s*"TRANSVERSE MERCATOR"/
    let jsws = |c: char| is_js_ws(c);
    let tm = |kw: &str, seps: &[char]| {
        let mut from = 0;
        while let Some(i) = find_all(&up, kw, from) {
            from = i + 1;
            let mut j = i + kw.chars().count();
            while j < up.len() && jsws(up[j]) { j += 1; }
            if up.get(j) != Some(&'[') { continue; }
            j += 1;
            while j < up.len() && jsws(up[j]) { j += 1; }
            if up.get(j) != Some(&'"') { continue; }
            let r: String = up[j + 1..].iter().take(20).collect();
            if seps.iter().any(|s| r.starts_with(&format!("TRANSVERSE{s}MERCATOR\""))) { return true; }
        }
        false
    };
    if !(tm("PROJECTION", &['_', ' ']) || tm("METHOD", &[' '])) { return 0.0; }
    // PARAMETER\s*\[\s*"([^"]+)"\s*,\s*(-?[\d.]+(?:[eE][-+]?\d+)?) (後の同じ名前が前を上書き)
    let mut ps: Vec<(String, f64)> = Vec::new();
    let mut i = 0;
    while i < t.len() {
        let m = (|| {
            if !at_ci(t, i, "PARAMETER") { return None; }
            let mut j = skip_ws(t, i + 9);
            if t.get(j) != Some(&(b'[' as u16)) { return None; }
            j = skip_ws(t, j + 1);
            if t.get(j) != Some(&(b'"' as u16)) { return None; }
            let a = j + 1;
            let b = a + t[a..].iter().position(|&c| c == b'"' as u16)?;
            if b == a { return None; }
            j = skip_ws(t, b + 1);
            if t.get(j) != Some(&(b',' as u16)) { return None; }
            j = skip_ws(t, j + 1);
            let s = j;
            if t.get(j) == Some(&(b'-' as u16)) { j += 1; }
            let d = j;
            while j < t.len() && (digit(t[j]) || t[j] == b'.' as u16) { j += 1; }
            if j == d { return None; }
            if j < t.len() && (t[j] == b'e' as u16 || t[j] == b'E' as u16) {
                let mut k = j + 1;
                if k < t.len() && (t[k] == b'+' as u16 || t[k] == b'-' as u16) { k += 1; }
                let k0 = k;
                while k < t.len() && digit(t[k]) { k += 1; }
                if k > k0 { j = k; }
            }
            let name: String = lossy(&t[a..b]).to_lowercase().chars().filter(|&c| !(is_js_ws(c) || c == '_')).collect();
            Some((j, name, num_of(&t[s..j])))
        })();
        match m {
            Some((e, name, v)) => {
                match ps.iter_mut().find(|p| p.0 == name) { Some(p) => p.1 = v, None => ps.push((name, v)) }
                i = e;
            }
            None => i += 1,
        }
    }
    let get = |names: &[&str]| names.iter().find_map(|n| ps.iter().find(|p| p.0 == *n).map(|p| p.1)).unwrap_or(f64::NAN);
    let lat = get(&["latitudeoforigin", "latitudeofnaturalorigin"]);
    let lon = get(&["centralmeridian", "longitudeofnaturalorigin"]);
    let k = get(&["scalefactor", "scalefactoratnaturalorigin"]);
    let fe = get(&["falseeasting"]);
    let fnn = get(&["falsenorthing"]);
    if !((k - 0.9999).abs() < 1e-9) || (fe.is_finite() && fe != 0.0) || (fnn.is_finite() && fnn != 0.0) { return 0.0; }
    let o = crate::geo::plane::origins();
    match o.iter().position(|o| (o[0] - lat).abs() < 1e-6 && (o[1] - lon).abs() < 1e-6) { Some(i) => (i + 1) as f64, None => 0.0 }
}
/// 【追加 0.9721】Prj.zoneFromParams
#[unsafe(no_mangle)]
pub unsafe extern "C" fn prj_zone_from_params(p: *const u16, n: usize) -> f64 { unsafe { zone_from_params(units(p, n)) }}

/// 【追加 0.9721】Prj.describe。f64 の置き場に [経緯度か, 系, ラベルの位置, 長さ, 名前の位置, 長さ] を置き、ラベルと名前は文の置き場
#[unsafe(no_mangle)]
pub unsafe extern "C" fn prj_describe(p: *const u16, n: usize) -> u32 { unsafe {
    let (geographic, zone, label, name) = describe(units(p, n));
    text_clear_all();
    let a = text_push_u16(&label);
    let b = text_push_u16(&name);
    f64_set(vec![if geographic { 1.0 } else { 0.0 }, zone, a.0, a.1, b.0, b.1]);
    0
}}
/// Prj.describe の中身 (経緯度か・系・ラベル・名前)。【変更 0.10716】CadGeo (cs_name.rs) からも使う
pub(crate) fn describe(t0: &[u16]) -> (bool, f64, Vec<u16>, Vec<u16>) {
    let mut t = t0;
    if t.first() == Some(&0xFEFF) { t = &t[1..]; }
    let t = trim(t);
    // /^\s*(PROJCS|PROJCRS|GEOGCS|GEOGCRS|GEODCRS|COMPD_CS|COMPOUNDCRS)\s*\[\s*"([^"]*)"/i
    let mut kind = "";
    let mut name: &[u16] = &[];
    {
        let i = skip_ws(t, 0);
        for kw in ["PROJCS", "PROJCRS", "GEOGCS", "GEOGCRS", "GEODCRS", "COMPD_CS", "COMPOUNDCRS"] {
            if !at_ci(t, i, kw) { continue; }
            let mut j = skip_ws(t, i + kw.len());
            if t.get(j) != Some(&(b'[' as u16)) { continue; }
            j = skip_ws(t, j + 1);
            if t.get(j) != Some(&(b'"' as u16)) { continue; }
            if let Some(e) = t[j + 1..].iter().position(|&c| c == b'"' as u16) { kind = kw; name = &t[j + 1..j + 1 + e]; break; }
        }
    }
    let all: Vec<char> = lossy(t).to_uppercase().chars().filter(|&c| !(is_js_ws(c) || c == '_' || c == '-')).collect();
    let datum = if has(&all, "JGD2024") { "JGD2024" } else if has(&all, "JGD2011") { "JGD2011" } else if has(&all, "JGD2000") { "JGD2000" }
        else if has(&all, "TOKYO") { "日本測地系 (旧)" } else if has(&all, "WGS1984") || has(&all, "WGS84") { "WGS84" } else { "" };
    // 座標系そのものの EPSG 番号 (外側の括弧のすぐ内の AUTHORITY・ID の最後)
    let dep = depths(t);
    let mut epsg = 0.0;
    let mut i = 0;
    while i < t.len() {
        match epsg_at(t, i) {
            Some((e, a, b)) => { if i > 0 && dep[i - 1] == 1 { epsg = num_of(&t[a..b]); } i = e; }
            None => i += 1,
        }
    }
    let mut zone = zone_name(&all).unwrap_or(0.0);
    if zone == 0.0 && epsg != 0.0 && let Some((z, _)) = crate::geo::plane::zone_of_epsg(epsg) { zone = z; }
    if zone < 1.0 || zone > 19.0 { zone = 0.0; }
    let mut from_params = false;
    if zone == 0.0 { let z = zone_from_params(t); if z != 0.0 { zone = z; from_params = true; } }
    let geographic = kind.starts_with("GEOG") || kind.starts_with("GEOD");
    let ds = if datum.is_empty() { String::new() } else { format!(" ({datum})") };
    let mut label: Vec<u16> = if zone != 0.0 {
        u16s(&format!("平面直角座標系 第{}系{}{}", ROMAN[zone as usize], ds, if from_params { " (投影の数値から)" } else { "" }))
    } else if geographic {
        u16s(&format!("経緯度{ds}"))
    } else {
        match utm(&all) {
            Some((d, s)) => u16s(&format!("UTM 座標系 第 {} 帯{}{}", d, if s { " (南半球)" } else { "" }, ds)),
            None => if name.is_empty() { u16s("名前の分からない座標系") } else { name.to_vec() },
        }
    };
    if epsg != 0.0 { label.extend(u16s(&format!("、EPSG:{}", crate::geo::dbf::js_num(epsg)))); }
    (geographic, zone, label, name.to_vec())
}

// ---- 地物の選び方 ---------------------------------------------------------------------------------------

/// windingOf: 閉じた輪 (始点を繰り返さない) の、点 (x, y) の周りの巻き数 (反時計回り +1・時計回り -1)。xy は x, y の並び
fn winding(xy: &[f64], x: f64, y: f64) -> i32 {
    let n = xy.len() / 2;
    let mut w = 0;
    for i in 0..n {
        let (ax, ay) = (xy[2 * i], xy[2 * i + 1]);
        let j = (i + 1) % n;
        let (bx, by) = (xy[2 * j], xy[2 * j + 1]);
        let cross = (bx - ax) * (y - ay) - (x - ax) * (by - ay);
        if ay <= y { if by > y && cross > 0.0 { w += 1; } } else if by <= y && cross < 0.0 { w -= 1; }
    }
    w
}
/// 【追加 0.9721】windingOf (xy は f64 の x, y の並び、n は点の数)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn shp_winding(xy: *const f64, n: usize, x: f64, y: f64) -> i32 { unsafe {
    if n == 0 { return 0; }
    winding(std::slice::from_raw_parts(xy, 2 * n), x, y)
}}
/// cad-pick.ts の segDist (点から線分までの距離)
fn seg_dist(px: f64, py: f64, ax: f64, ay: f64, bx: f64, by: f64) -> f64 {
    let dx = bx - ax;
    let dy = by - ay;
    let l2 = dx * dx + dy * dy;
    let mut t = if l2 > 0.0 { ((px - ax) * dx + (py - ay) * dy) / l2 } else { 0.0 };
    t = if t < 0.0 { 0.0 } else if t > 1.0 { 1.0 } else { t };
    hypot(px - ax - t * dx, py - ay - t * dy)
}
/// 【追加 0.9721】ShpView.pick。g は記録ごとに [記録の番号, 図形の数, 図形…]、図形は点 [1, 画層, x, y] か
/// 折れ線 [2, 画層, 閉じているか, 頂点の数, x, y, …]。vis は画層ごとに表示していれば 1。base は基本の図形の種類 (5・31 は面)。
/// 線・点は tol 以内で最も近いもの (同じ距離なら後のもの)、無ければ点を含む面のいちばん小さいもの (同じ面積なら先のもの)。無ければ -1
#[unsafe(no_mangle)]
pub unsafe extern "C" fn shp_pick(g: *const f64, gn: usize, vis: *const u8, vn: usize, wx: f64, wy: f64, tol: f64, base: f64) -> f64 { unsafe {
    let g = if gn == 0 { &[][..] } else { std::slice::from_raw_parts(g, gn) };
    let vis = if vn == 0 { &[][..] } else { std::slice::from_raw_parts(vis, vn) };
    let shown = |l: f64| vis.get(l as usize).is_none_or(|&v| v != 0);
    let (mut best, mut best_d) = (-1.0, tol);
    let (mut in_best, mut in_area) = (-1.0, f64::INFINITY);
    let face = base == 5.0 || base == 31.0;
    let mut i = 0;
    while i + 2 <= g.len() {
        let k = g[i];
        let ne = g[i + 1] as usize;
        i += 2;
        let (mut wind, mut area, mut poly) = (0i32, 0.0f64, false);
        for _ in 0..ne {
            let kind = g[i];
            let layer = g[i + 1];
            if kind == 1.0 {
                let (x, y) = (g[i + 2], g[i + 3]);
                i += 4;
                if !shown(layer) { continue; }
                let d = hypot(x - wx, y - wy);
                if d <= best_d { best_d = d; best = k; }
            } else {
                let closed = g[i + 2] != 0.0;
                let n = g[i + 3] as usize;
                let xy = &g[i + 4..i + 4 + 2 * n];
                i += 4 + 2 * n;
                if !shown(layer) { continue; }
                let mut ring = 0.0;
                let m = if closed { n } else { n.saturating_sub(1) };
                for q in 0..m {
                    let (ax, ay) = (xy[2 * q], xy[2 * q + 1]);
                    let r = (q + 1) % n;
                    let (bx, by) = (xy[2 * r], xy[2 * r + 1]);
                    let d = seg_dist(wx, wy, ax, ay, bx, by);
                    if d <= best_d { best_d = d; best = k; }
                    if closed { ring += ax * by - bx * ay; }
                }
                if closed {
                    poly = true;
                    if n > 0 { wind += winding(xy, wx, wy); }
                    area += if base == 31.0 { ring.abs() } else { ring };
                }
            }
        }
        if poly && face && wind != 0 {
            let a = area.abs() / 2.0;
            if a < in_area { in_area = a; in_best = k; }
        }
    }
    if best >= 0.0 { best } else { in_best }
}}
