// 【追加 0.10051】DXF の文字コードの決め方 (src/cad-engine/dxf.ts の DxfReader.parse の前半。0.10041 までは TypeScript)。
//   バイナリの見分け (頭の 22 バイト) → バイナリは HEADER の $ACADVER・$DWGCODEPAGE で、テキストは UTF-8 としての正しさ・
//   $DWGCODEPAGE の行・ASCII でない字と置換文字の数で決める。字を読む (TextDecoder) のは JS で、ここは決めるだけ。
//   JS に頼む確かめ (ask): 1 = Shift_JIS として日本語らしいか (sjisLooksJapanese、はいなら shift_jis)、
//   2 = Shift_JIS として読んで置換文字が出ないか (はいなら shift_jis)。
use crate::bytes;
use crate::jsutil::{js_num_str, js_trim, js_ws, Json};

const SENTINEL: &[u8; 22] = b"AutoCAD Binary DXF\r\n\x1A\x00";

/// windows-1252 の 0x80〜0x9F (WHATWG の表)。ほかは Latin-1 と同じ
const W1252: [u16; 32] = [0x20AC, 0x81, 0x201A, 0x192, 0x201E, 0x2026, 0x2020, 0x2021, 0x2C6, 0x2030, 0x160, 0x2039, 0x152, 0x8D, 0x17D, 0x8F,
    0x90, 0x2018, 0x2019, 0x201C, 0x201D, 0x2022, 0x2013, 0x2014, 0x2DC, 0x2122, 0x161, 0x203A, 0x153, 0x9D, 0x17E, 0x178];
fn win1252(b: &[u8]) -> String {
    b.iter().map(|&c| if (0x80..0xA0).contains(&c) { char::from_u32(W1252[(c - 0x80) as usize] as u32).unwrap() } else { c as char }).collect()
}

/// DwgHelpers.dxfCharset (コードページの名前 → TextDecoder の名前)
pub(crate) fn dxf_charset(v: &str) -> &'static str {
    let up = js_trim(v).to_uppercase();
    let cp0 = up.replacen("ANSI_", "", 1);
    let mut cp: &str = &cp0;
    if cp == "UTF8" || cp == "UTF-8" { return "utf-8"; }
    if let Some(d) = cp.strip_prefix("DOS") { if matches!(d, "932" | "936" | "949" | "950") { cp = d; } }
    match cp {
        "SJIS" | "SHIFT_JIS" | "SHIFT-JIS" => return "shift_jis",
        "EUC-JP" | "EUCJP" => return "euc-jp",
        "GBK" | "GB2312" => return "gbk",
        "BIG5" => return "big5",
        "EUC-KR" | "KSC5601" | "JOHAB" => return "euc-kr",
        _ => {}
    }
    // /^ISO[-_]?8859[-_]?([1-9])$/
    if let Some(r) = cp.strip_prefix("ISO") {
        let r = r.strip_prefix(['-', '_']).unwrap_or(r);
        if let Some(r) = r.strip_prefix("8859") {
            let r = r.strip_prefix(['-', '_']).unwrap_or(r);
            if r.len() == 1 && (b'1'..=b'9').contains(&r.as_bytes()[0]) {
                return match r.as_bytes()[0] { b'1' => "windows-1252", b'2' => "iso-8859-2", b'3' => "iso-8859-3", b'4' => "iso-8859-4", b'5' => "iso-8859-5",
                    b'6' => "iso-8859-6", b'7' => "iso-8859-7", b'8' => "iso-8859-8", _ => "iso-8859-9" };
            }
        }
    }
    if matches!(cp, "MAC-ROMAN" | "MACINTOSH" | "MACROMAN") { return "macintosh"; }
    if cp == "DOS866" { return "ibm866"; }
    if cp == "1361" { return "euc-kr"; }
    if !cp.is_empty() && cp.bytes().all(|c| c.is_ascii_digit()) {
        return match cp.trim_start_matches('0') {
            "874" => "windows-874", "932" => "shift_jis", "936" => "gbk", "949" => "euc-kr", "950" => "big5", "1250" => "windows-1250", "1251" => "windows-1251",
            "1252" => "windows-1252", "1253" => "windows-1253", "1254" => "windows-1254", "1255" => "windows-1255", "1256" => "windows-1256", "1257" => "windows-1257",
            "1258" => "windows-1258", _ => "windows-1252",
        };
    }
    "windows-1252"
}

/// DxfReader.kernelsMode (dxf_lines に渡す文字コードの印。0 = 1 バイト 1 文字、1 = UTF-8、2 = Shift_JIS、-1 = 使えない)。
/// 名前は dxf_charset の返すもの (TextDecoder の名前にすると iso-8859-9 は windows-1254)
fn kernels_mode(enc: Option<&str>, valid: bool) -> i32 {
    match enc.unwrap_or("utf-8") {
        "utf-8" => if valid { 1 } else { -1 },
        "shift_jis" => 2,
        "euc-jp" | "gbk" | "big5" | "euc-kr" => -1,
        _ => 0,   // windows-874・125x・iso-8859-2〜9・macintosh・ibm866
    }
}

/// DxfReader.findCodePage: $DWGCODEPAGE (英字の大小は問わない) の前が「空白* 改行 空白* 9 空白* (改行か頭)」、後ろが
/// 「空白* 改行 空白* 3 空白* 改行」なら、その次の行 (改行の手前まで)。空白は JS の \s から改行を除いたもの
fn find_code_page(t: &str) -> Option<&str> {
    let b = t.as_bytes();
    const NAME: &[u8] = b"$DWGCODEPAGE";
    let ws = |c: char| c != '\n' && js_ws(c);
    let mut i = 0;
    while i + NAME.len() <= b.len() {
        if b[i] != b'$' { i += 1 + b[i + 1..].iter().position(|&c| c == b'$').unwrap_or(b.len()); continue; }
        if !b[i..i + NAME.len()].eq_ignore_ascii_case(NAME) { i += 1; continue; }
        let m = i;
        i += NAME.len();
        // 前
        let mut it = t[..m].chars().rev().peekable();
        while it.peek().is_some_and(|&c| ws(c)) { it.next(); }
        if it.next() != Some('\n') { continue; }
        while it.peek().is_some_and(|&c| ws(c)) { it.next(); }
        if it.next() != Some('9') { continue; }
        while it.peek().is_some_and(|&c| ws(c)) { it.next(); }
        if let Some(c) = it.next() { if c != '\n' { continue; } }
        // 後ろ
        let rest = &t[i..];
        let mut p = rest.char_indices().peekable();
        let mut ok = true;
        for want in ['\n', '3', '\n'] {
            while p.peek().is_some_and(|&(_, c)| ws(c)) { p.next(); }
            if p.next().map(|x| x.1) != Some(want) { ok = false; break; }
        }
        if !ok { continue; }
        let s = p.peek().map(|x| x.0).unwrap_or(rest.len());
        let e = rest[s..].find('\n').map(|k| s + k).unwrap_or(rest.len());
        return Some(&rest[s..e]);
    }
    None
}

/// バイナリ DXF の HEADER (最初の ENDSEC か EOF まで) の組を、tokenizeBinary(…, 'windows-1252', true) と同じ文字にして返す
fn binary_header(s: &[u8]) -> Vec<(i32, String)> {
    let len = s.len();
    let one_byte = len > 23 && s[22] == 0 && s[23] != 0;
    let mut out = Vec::new();
    let (mut off, mut prev, mut gfx) = (22usize, -1i32, false);
    let u16at = |p: usize| u16::from_le_bytes([s[p], s[p + 1]]) as i32;
    while off < len {
        let code: i32;
        if one_byte {
            let mut c = s[off] as i32;
            off += 1;
            if c == 255 { if off + 2 > len { break; } c = u16at(off); off += 2; }
            code = c;
        } else { if off + 2 > len { break; } code = u16at(off); off += 2; }
        let v: String;
        if (10..=59).contains(&code) || (110..=149).contains(&code) || (210..=239).contains(&code) || (460..=469).contains(&code) || (1010..=1059).contains(&code) {
            if off + 8 > len { break; }
            v = js_num_str(f64::from_le_bytes(s[off..off + 8].try_into().unwrap())); off += 8;
        } else if (60..=79).contains(&code) || (170..=179).contains(&code) || (270..=289).contains(&code) || (370..=389).contains(&code) || (400..=409).contains(&code) || (1060..=1070).contains(&code) {
            if off + 2 > len { break; }
            v = i16::from_le_bytes([s[off], s[off + 1]]).to_string(); off += 2;
        } else if (80..=99).contains(&code) || (420..=429).contains(&code) || (440..=459).contains(&code) || code == 1071 {
            if off + 4 > len { break; }
            v = i32::from_le_bytes(s[off..off + 4].try_into().unwrap()).to_string(); off += 4;
        } else if (160..=169).contains(&code) {
            if off + 8 > len { break; }
            v = i64::from_le_bytes(s[off..off + 8].try_into().unwrap()).to_string(); off += 8;
        } else if (290..=299).contains(&code) {
            if off + 1 > len { break; }
            v = (s[off] as i8).to_string(); off += 1;
        } else if (310..=319).contains(&code) || code == 1004 {
            if off + 1 > len { break; }
            let n = s[off] as usize;
            if code == 310 && (gfx || prev == 92 || prev == 94) && off + 1 + n <= len {
                v = s[off + 1..off + 1 + n].iter().map(|b| format!("{:02X}", b)).collect();
                gfx = true;
            } else { v = String::new(); }
            off += 1 + n;
        } else {
            let mut end = off;
            while end < len && s[end] != 0 { end += 1; }
            v = win1252(&s[off..end]);
            off = end + 1;
        }
        let stop = code == 0 && { let t = js_trim(&v); t.to_uppercase() == "EOF" || t == "ENDSEC" };
        out.push((code, v));
        if code != 310 { gfx = false; }
        prev = code;
        if stop { break; }
    }
    out
}

/// /^AC\d{4}$/ で 1021 以上か
fn ver_utf8(ver: &str) -> bool {
    let b = ver.as_bytes();
    b.len() == 6 && &b[..2] == b"AC" && b[2..].iter().all(|c| c.is_ascii_digit()) && ver[2..].parse::<u32>().unwrap_or(0) >= 1021
}

/// 文字コードを決める。結果は JSON: {"bin":1,"enc":名前} か {"bin":0,"enc":名前か null,"valid":UTF-8 として正しいか,"ask":0|1|2,"mode":…,"modeAsk":…}
#[no_mangle]
pub unsafe extern "C" fn dxf_enc(data: *const u8, len: usize) -> u32 {
    let s = bytes(data, len);
    let mut j = Json::new();
    j.raw("{");
    if len >= 22 && &s[..22] == SENTINEL {
        let codes = binary_header(s);
        let (mut cp, mut ver): (Option<&str>, String) = (None, String::new());
        for i in 0..codes.len().saturating_sub(1) {
            if codes[i].0 == 9 {
                let nm = js_trim(&codes[i].1);
                if nm == "$DWGCODEPAGE" { cp = Some(&codes[i + 1].1); }
                else if nm == "$ACADVER" { ver = js_trim(&codes[i + 1].1).to_uppercase(); }
            }
            if codes[i].0 == 0 && js_trim(&codes[i].1) == "ENDSEC" { break; }
        }
        let enc = if ver_utf8(&ver) { "utf-8" } else if let Some(c) = cp { dxf_charset(c) } else { "windows-1252" };
        j.k("bin").num(1.0).k("enc").str(enc).raw("}");
        crate::set_result(j.s.into_bytes());
        return 1;
    }
    let lossy = String::from_utf8_lossy(s);
    let valid = matches!(lossy, std::borrow::Cow::Borrowed(_));   // 正しい UTF-8 なら写さずに借りる
    let text: &str = lossy.strip_prefix('\u{FEFF}').filter(|_| s.starts_with(&[0xEF, 0xBB, 0xBF])).unwrap_or(&lossy);
    let mut enc: Option<&'static str> = None;
    if let Some(line) = find_code_page(text) {
        let up = js_trim(line).to_uppercase();
        let cp = up.replacen("ANSI_", "", 1);
        enc = Some(match cp.as_str() {
            "UTF8" | "UTF-8" => "utf-8",
            "ASCII" | "X3.4-1968" | "US-ASCII" => if valid { "utf-8" } else { "windows-1252" },
            _ => dxf_charset(&cp),
        });
    }
    let (mut non_ascii, mut bad) = (0usize, 0usize);
    if valid { non_ascii = if text.bytes().any(|c| c >= 0x80) { 1 } else { 0 }; }
    else { for c in text.chars() { if c as u32 >= 0x80 { non_ascii += c.len_utf16(); if c == '\u{FFFD}' { bad += 1; } } } }
    if non_ascii > 0 && (valid || bad * 100 < non_ascii) { enc = Some("utf-8"); }
    let mut ask = 0;
    if enc == Some("windows-1252") && non_ascii > 0 { ask = 1; }
    else if enc.is_none() && text.contains('\u{FFFD}') { ask = 2; }
    j.k("bin").num(0.0).k("enc");
    match enc { Some(e) => { j.str(e); } None => { j.raw("null"); } }
    j.k("valid").num(if valid { 1.0 } else { 0.0 }).k("ask").num(ask as f64)
        .k("mode").num(kernels_mode(enc, valid) as f64).k("modeAsk").num(2.0).raw("}");
    crate::set_result(j.s.into_bytes());
    0
}

/// 試験用: $DWGCODEPAGE の値の行 (find_code_page) を UTF-8 で結果に置く。見つかれば 1、無ければ 0
#[no_mangle]
pub unsafe extern "C" fn dxf_code_page(data: *const u8, len: usize) -> u32 {
    let lossy = String::from_utf8_lossy(bytes(data, len));
    match find_code_page(&lossy) { Some(l) => { crate::set_result(l.as_bytes().to_vec()); 1 } None => { crate::set_result(Vec::new()); 0 } }
}

/// DwgHelpers.dxfCharset の代わり ($DWGCODEPAGE の値 (UTF-8) → TextDecoder の名前を結果に置く)。代理図形の文字の読みに使う
#[no_mangle]
pub unsafe extern "C" fn dxf_charset_name(data: *const u8, len: usize) -> u32 {
    let v = String::from_utf8_lossy(bytes(data, len));
    crate::set_result(dxf_charset(&v).as_bytes().to_vec());
    0
}
