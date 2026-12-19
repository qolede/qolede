// 【追加 0.9971】文字コードの見分け。0.9970 までの TypeScript (src/common/text-encoding.ts。tests/unit/ref/text-encoding-ts.ts に凍結) を
// そのまま写した: BOM・BOM 無しの UTF-16 の XML・XML の宣言 (正規表現の決まりを写した)・HTML の meta charset・文字コードの名前の言い換え・
// 推し量りの本体 (見る範囲の選び方・0 のバイトの偏り・JIS のエスケープ・UTF-8 として読めない所の数・日本語だけの BOM 無し UTF-16・
// Shift_JIS と EUC-JP の比べ (かな・漢字の点))・短い文字列の UTF-8 か Shift_JIS か・Shift_JIS として日本語らしいか。
// UTF-8・UTF-16 の正しさと読めない所の数は Encoding Standard の決まりのとおりに部品の中で数える。Shift_JIS・EUC-JP・ISO-2022-JP の
// 字にする所と、文字コードの名前を TextDecoder が知っているか (と本当の名前) は JS の TextDecoder を呼ぶ (js_td・js_td_enc)。
// 受け渡し: te_detect (推し量り。見る範囲を部品が JS に頼み、JS がその切れ端を置いて呼び直す) と te_op (小さな確かめ)。
use std::vec::Vec;
use crate::{bytes, text_clear, text_push, text_push_u16, OUT_F64};
use crate::mime::{js_space, lower, td, trim};

#[link(wasm_import_module = "env")]
extern "C" {
    /// new TextDecoder(label).encoding の UTF-16 の単位の数 (作れなければ -1)。文字は js_text_take で受け取る
    fn js_td_enc(lp: *const u16, ln: usize) -> i32;
    /// p から n バイトを new TextDecoder(label).decode で文字にし、UTF-8 にして dst (cap バイト) に書く (TextEncoder.encodeInto)。
    /// 書いたバイトの数を返す。TextDecoder が投げたら -1
    fn js_td8(p: *const u8, n: usize, lp: *const u16, ln: usize, dst: *mut u8, cap: usize) -> i32;
    fn js_text_take(dst: *mut u16);
}

type S = Vec<u16>;
fn s(a: &str) -> S { a.encode_utf16().collect() }

/// TextDecoder が label を知っていれば、その本当の名前 (encoding)
fn td_enc(label: &[u16]) -> Option<S> {
    unsafe {
        let n = js_td_enc(label.as_ptr(), label.len());
        if n < 0 { return None; }
        let mut u: S = vec![0; n as usize];
        if n > 0 { js_text_take(u.as_mut_ptr()); }
        Some(u)
    }
}
/// new TextDecoder(label) が作れるか
fn td_ok(label: &[u16]) -> bool { td(&[], label, false).is_some() }

// ---- 小さな確かめ ----
/// bomEncoding
fn bom(u: &[u8]) -> Option<&'static str> {
    if u.len() >= 3 && u[0] == 0xEF && u[1] == 0xBB && u[2] == 0xBF { return Some("utf-8"); }
    if u.len() >= 2 && u[0] == 0xFF && u[1] == 0xFE { return Some("utf-16le"); }
    if u.len() >= 2 && u[0] == 0xFE && u[1] == 0xFF { return Some("utf-16be"); }
    None
}
/// xmlUtf16NoBom
fn xml_utf16_no_bom(u: &[u8]) -> Option<&'static str> {
    if u.len() < 4 { return None; }
    if u[0] == 0x3C && u[1] == 0 && u[2] == 0x3F && u[3] == 0 { return Some("utf-16le"); }
    if u[0] == 0 && u[1] == 0x3C && u[2] == 0 && u[3] == 0x3F { return Some("utf-16be"); }
    None
}
/// trimUtf8Tail が落とすバイトの数 (末尾の書きかけの UTF-8 の字)
fn utf8_tail_drop(s: &[u8]) -> usize {
    let mut i = s.len() as isize - 1; let mut cont = 0;
    while i >= 0 && cont < 3 && (s[i as usize] & 0xC0) == 0x80 { i -= 1; cont += 1; }
    if i < 0 { return 0; }
    let b = s[i as usize];
    let need = if (0xF0..0xF8).contains(&b) { 4 } else if b >= 0xE0 { 3 } else if b >= 0xC0 { 2 } else { 1 };
    if need > 1 && cont + 1 < need { s.len() - i as usize } else { 0 }
}
/// firstHigh: from から後ろで最初に 0x80 以上のバイトの位置 (無ければ長さ)
fn first_high(u: &[u8], from: usize) -> usize {
    if from >= u.len() { return u.len().max(from); }
    let t = &u[from..];
    // 8 バイトずつ見る (ASCII だけの大きなファイルで速い)
    let mut i = 0;
    for c in t.chunks_exact(32) {
        let w = |k: usize| u64::from_le_bytes(c[k..k + 8].try_into().unwrap());
        if (w(0) | w(8) | w(16) | w(24)) & 0x8080_8080_8080_8080 != 0 { break; }
        i += 32;
    }
    while i < t.len() && t[i] < 0x80 { i += 1; }
    from + i
}
/// 8 バイトの中に c があるか (SWAR)
#[inline] fn has_byte(w: u64, c: u8) -> bool { let x = w ^ (0x0101_0101_0101_0101u64 * c as u64); (x.wrapping_sub(0x0101_0101_0101_0101) & !x & 0x8080_8080_8080_8080) != 0 }
/// 最後の c の位置 (8 バイトずつ後ろから)
fn rpos(u: &[u8], c: u8) -> Option<usize> {
    let mut e = u.len();
    while e >= 8 {
        let w = u64::from_le_bytes(u[e - 8..e].try_into().unwrap());
        if has_byte(w, c) { break; }
        e -= 8;
    }
    u[..e].iter().rposition(|&x| x == c)
}
/// from から後ろで最初の c の位置 (8 バイトずつ)
fn fpos(u: &[u8], c: u8, from: usize) -> Option<usize> {
    let mut i = from;
    while i + 8 <= u.len() {
        let w = u64::from_le_bytes(u[i..i + 8].try_into().unwrap());
        if has_byte(w, c) { break; }
        i += 8;
    }
    u.get(i..)?.iter().position(|&x| x == c).map(|j| i + j)
}

// ---- 正規表現の写し (i は ASCII の大文字・小文字を問わない。JS の i は 0x80 以上の字を ASCII に重ねない) ----
fn word(c: u16) -> bool { matches!(c, 0x30..=0x39 | 0x41..=0x5A | 0x61..=0x7A | 0x5F) }
fn ci_at(h: &[u16], i: usize, a: &str) -> bool {
    let b = a.as_bytes();
    i + b.len() <= h.len() && h[i..i + b.len()].iter().zip(b).all(|(&c, &x)| c < 0x80 && (c as u8).to_ascii_lowercase() == x)
}
/// 位置 i の後ろが語の境 (前の字は語の字)
fn wb_after(h: &[u16], i: usize) -> bool { i >= h.len() || !word(h[i]) }
fn skip_sp(h: &[u16], mut i: usize) -> usize { while i < h.len() && js_space(h[i]) { i += 1; } i }
fn is_q(c: u16) -> bool { c == b'\'' as u16 || c == b'"' as u16 }

/// xmlDeclRawEncoding: /^\s*<\?xml\b[^?]*?\bencoding\s*=\s*['"]([^'"]+)['"]/i の 1 つ目の組
fn xml_decl_raw(h: &[u16]) -> Option<&[u16]> {
    let i = skip_sp(h, 0);
    if !(h.get(i) == Some(&(b'<' as u16)) && h.get(i + 1) == Some(&(b'?' as u16)) && ci_at(h, i + 2, "xml")) { return None; }
    let i = i + 5;
    if !wb_after(h, i) { return None; }
    let mut j = i;
    loop {
        // \bencoding (前の字は語の字でない)
        if j > 0 && !word(h[j - 1]) && ci_at(h, j, "encoding") {
            let mut k = skip_sp(h, j + 8);
            if h.get(k) == Some(&(b'=' as u16)) {
                k = skip_sp(h, k + 1);
                if k < h.len() && is_q(h[k]) {
                    let a = k + 1; let mut e = a;
                    while e < h.len() && !is_q(h[e]) { e += 1; }
                    if e > a && e < h.len() { return Some(&h[a..e]); }
                }
            }
        }
        if j >= h.len() || h[j] == b'?' as u16 { return None; }
        j += 1;
    }
}
/// /^(?:utf-?(?:16|32)|ucs-?[24]|unicode)/i の合う長さ
fn utf16_name_prefix(t: &[u16]) -> Option<usize> {
    let g = |i: usize| t.get(i).copied().unwrap_or(0);
    let dash = |i: usize| if g(i) == b'-' as u16 { i + 1 } else { i };
    if ci_at(t, 0, "utf") { let i = dash(3); if ci_at(t, i, "16") || ci_at(t, i, "32") { return Some(i + 2); } }
    if ci_at(t, 0, "ucs") { let i = dash(3); if g(i) == b'2' as u16 || g(i) == b'4' as u16 { return Some(i + 1); } }
    if ci_at(t, 0, "unicode") { return Some(7); }
    None
}
/// /^(?:utf-?(?:16|32)|ucs-?[24]|unicode)(?:[-_]?(?:le|be))?$/i
fn utf16_name_full(t: &[u16]) -> bool {
    // 頭の候補は 1 つ (utf-16 と utf16 は - があるかで決まる) なので、残りが空か [-_]?(le|be) かを見る
    let Some(n) = utf16_name_prefix(t) else { return false };
    let r = &t[n..];
    if r.is_empty() { return true; }
    let r = if r[0] == b'-' as u16 || r[0] == b'_' as u16 { &r[1..] } else { r };
    r.len() == 2 && (ci_at(r, 0, "le") || ci_at(r, 0, "be"))
}
/// xmlDeclEncoding
fn xml_decl(h: &[u16]) -> Option<&[u16]> {
    let m = xml_decl_raw(h)?;
    if utf16_name_full(trim(m)) { return None; }
    Some(m)
}
/// encodingLabel
fn encoding_label(name: &[u16]) -> S {
    let n = trim(name);
    if td_ok(n) { return n.to_vec(); }
    let k: S = lower(n).into_iter().map(|c| if c == b'_' as u16 { b'-' as u16 } else { c }).collect();
    const ALIAS: &[(&str, &str)] = &[
        ("cp932", "shift_jis"), ("windows-932", "shift_jis"), ("x-ms-cp932", "shift_jis"), ("ms-932", "shift_jis"), ("ibm-943", "shift_jis"), ("sjis-open", "shift_jis"), ("sjis-win", "shift_jis"),
        ("eucjp", "euc-jp"), ("ujis", "euc-jp"), ("x-eucjp", "euc-jp"), ("eucjp-ms", "euc-jp"), ("eucjp-win", "euc-jp"), ("cp51932", "euc-jp"), ("euc-jp-ms", "euc-jp"),
        ("utf-8", "utf-8"), ("iso-2022-jp", "iso-2022-jp"), ("cp50220", "iso-2022-jp"), ("cp50221", "iso-2022-jp"), ("cp50222", "iso-2022-jp"),
    ];
    for (a, v) in ALIAS { if k.len() == a.len() && k.iter().zip(a.bytes()).all(|(&c, b)| c == b as u16) { return s(v); } }
    if td_ok(&k) { k } else { n.to_vec() }
}
fn latin1_head(u: &[u8]) -> S { u[..u.len().min(1024)].iter().map(|&c| c as u16).collect() }
/// xmlHeadEncoding
fn xml_head(u: &[u8]) -> Option<S> {
    if let Some(b) = bom(u) { return Some(s(b)); }
    if let Some(x) = xml_utf16_no_bom(u) { return Some(s(x)); }
    let head = latin1_head(u);
    let d = xml_decl(&head)?;
    td_enc(&encoding_label(d))
}
/// htmlMetaEncoding
fn html_meta(u: &[u8]) -> Option<S> {
    let h = latin1_head(u);
    let lt = b'<' as u16;
    // /<(?:!doctype\s+html|html|head|meta)\b/i
    let htmlish = (0..h.len()).any(|i| {
        if h[i] != lt { return false; }
        let j = i + 1;
        if ci_at(&h, j, "!doctype") {
            let k = skip_sp(&h, j + 8);
            if k > j + 8 && ci_at(&h, k, "html") && wb_after(&h, k + 4) { return true; }
        }
        ["html", "head", "meta"].iter().any(|w| ci_at(&h, j, w) && wb_after(&h, j + 4))
    });
    if !htmlish { return None; }
    // /<meta\b[^>]*?\bcharset\s*=\s*["']?\s*([\w.:-]+)/i
    let cls = |c: u16| word(c) || c == b'.' as u16 || c == b':' as u16 || c == b'-' as u16;
    let mut m: Option<&[u16]> = None;
    'outer: for i in 0..h.len() {
        if !(h[i] == lt && ci_at(&h, i + 1, "meta") && wb_after(&h, i + 5)) { continue; }
        let mut j = i + 5;
        loop {
            if !word(h[j - 1]) && ci_at(&h, j, "charset") {
                let mut k = skip_sp(&h, j + 7);
                if h.get(k) == Some(&(b'=' as u16)) {
                    k = skip_sp(&h, k + 1);
                    if k < h.len() && is_q(h[k]) { k = skip_sp(&h, k + 1); }
                    let a = k; let mut e = a;
                    while e < h.len() && cls(h[e]) { e += 1; }
                    if e > a { m = Some(&h[a..e]); break 'outer; }
                }
            }
            if j >= h.len() || h[j] == b'>' as u16 { break; }
            j += 1;
        }
    }
    let m = m?;
    if utf16_name_prefix(m).is_some() { return None; }
    td_enc(&encoding_label(m))
}

// ---- UTF-8・UTF-16 (Encoding Standard の復号を数えるだけ) ----
/// TextDecoder('utf-8').decode の、置換文字の数と ASCII でない字 (UTF-16 の単位) の数。先頭の BOM は落ちる
fn utf8_stats(b: &[u8]) -> (usize, usize) {
    let mut bad = 0; let mut wide = 0;
    let mut i = if b.len() >= 3 && b[0] == 0xEF && b[1] == 0xBB && b[2] == 0xBF { 3 } else { 0 };
    let (mut need, mut seen, mut cp, mut lo, mut hi) = (0u32, 0u32, 0u32, 0x80u8, 0xBFu8);
    let emit = |c: u32, bad: &mut usize, wide: &mut usize| {
        if c >= 0x10000 { *wide += 2; } else if c >= 0x80 { *wide += 1; if c == 0xFFFD { *bad += 1; } }
    };
    while i < b.len() {
        let x = b[i];
        if need == 0 {
            match x {
                0x00..=0x7F => {}
                0xC2..=0xDF => { need = 1; cp = (x & 0x1F) as u32; }
                0xE0..=0xEF => { if x == 0xE0 { lo = 0xA0; } if x == 0xED { hi = 0x9F; } need = 2; cp = (x & 0xF) as u32; }
                0xF0..=0xF4 => { if x == 0xF0 { lo = 0x90; } if x == 0xF4 { hi = 0x8F; } need = 3; cp = (x & 7) as u32; }
                _ => emit(0xFFFD, &mut bad, &mut wide),
            }
            i += 1;
            continue;
        }
        if x < lo || x > hi {
            need = 0; seen = 0; cp = 0; lo = 0x80; hi = 0xBF;
            emit(0xFFFD, &mut bad, &mut wide);
            continue;   // このバイトは読み直す
        }
        lo = 0x80; hi = 0xBF;
        cp = (cp << 6) | (x & 0x3F) as u32;
        seen += 1;
        i += 1;
        if seen == need { emit(cp, &mut bad, &mut wide); need = 0; seen = 0; cp = 0; }
    }
    if need != 0 { emit(0xFFFD, &mut bad, &mut wide); }
    (bad, wide)
}
/// TextDecoder('utf-8', { fatal: true }).decode。読めなければ None
fn utf8_fatal(b: &[u8]) -> Option<S> {
    let t = std::str::from_utf8(b).ok()?;
    let t = t.strip_prefix('\u{FEFF}').unwrap_or(t);
    Some(t.encode_utf16().collect())
}
/// UTF-16 (le か be) の単位。対になっていないサロゲートがあれば None (fatal)。先頭の BOM は落とす
fn utf16_fatal(b: &[u8], le: bool) -> Option<S> {
    let n = b.len() / 2;
    let mut u: S = Vec::with_capacity(n);
    for i in 0..n { let (a, c) = (b[2 * i] as u16, b[2 * i + 1] as u16); u.push(if le { a | (c << 8) } else { (a << 8) | c }); }
    let mut i = 0;
    while i < u.len() {
        let c = u[i];
        if (0xD800..0xDC00).contains(&c) { if i + 1 < u.len() && (0xDC00..0xE000).contains(&u[i + 1]) { i += 2; continue; } return None; }
        if (0xDC00..0xE000).contains(&c) { return None; }
        i += 1;
    }
    if b.len() % 2 == 1 { return None; }
    if u.first() == Some(&0xFEFF) { u.remove(0); }
    Some(u)
}

// ---- 推し量り ----
/// jisEscapes: 0 無し・1 JIS・2 JIS X 0212・0213 の切り替えあり
fn jis_escapes(s: &[u8]) -> u32 {
    let mut found = 0;
    let mut i = fpos(s, 0x1B, 0);
    while let Some(k) = i {
        if k + 2 >= s.len() { break; }
        let (a, b) = (s[k + 1], s[k + 2]);
        if (a == 0x24 && (b == 0x40 || b == 0x42)) || (a == 0x28 && (b == 0x4A || b == 0x49)) { if found == 0 { found = 1; } }
        else if a == 0x24 && b == 0x28 && k + 3 < s.len() && matches!(s[k + 3], 0x44 | 0x4F | 0x50 | 0x51) { found = 2; }
        i = fpos(s, 0x1B, k + 1);
    }
    found
}
fn euc_never(s: &[u8], cut: bool) -> bool {
    let n = s.len() - if cut && !s.is_empty() { 1 } else { 0 };
    s[..n].iter().any(|&b| (0x80..=0xA0).contains(&b) && b != 0x8E && b != 0x8F)
}
static mut SJIS_8E: Vec<u16> = Vec::new();
/// Shift_JIS の 0x8E 0xA1〜0xDF の漢字 63 字 (並べて二分探索)
fn sjis8e() -> &'static [u16] {
    unsafe {
        let v = &mut *std::ptr::addr_of_mut!(SJIS_8E);
        if v.is_empty() {
            let mut b = Vec::new();
            for t in 0xA1..=0xDFu8 { b.push(0x8E); b.push(t); }
            let mut u = td(&b, &s("shift_jis"), false).unwrap_or_default();
            u.sort_unstable(); u.dedup();
            *v = u;
        }
        v
    }
}
/// 復号した文字の数え: 置換文字・ASCII でない字 (UTF-16 の単位)・日本語の点・半角カナだけか・かなを含むか
#[derive(Clone, Copy)]
struct Cnt { bad: usize, wide: usize, ja: i64, half_only: bool, kana: bool }
/// TextDecoder(label) で読んだ字を数える。字は UTF-8 で受け取る (JS の 1 字ずつの写しより速い)。BMP の外の字は 2 単位 (どの範囲にも入らない)
fn count_dec(b: &[u8], label: &[u16], sjis: bool) -> Cnt {
    let cap = b.len() * 3 + 4;
    let mut buf: Vec<u8> = Vec::with_capacity(cap);
    let n = unsafe { js_td8(b.as_ptr(), b.len(), label.as_ptr(), label.len(), buf.as_mut_ptr(), cap) };
    unsafe { buf.set_len(n.max(0) as usize); }
    let k8e = if sjis { sjis8e() } else { &[] };
    let (mut bad, mut wide, mut ja, mut half, mut other, mut kana) = (0, 0, 0i64, 0, false, false);
    let mut i = 0;
    while i < buf.len() {
        let x = buf[i];
        if x < 0x80 { i += 1; continue; }
        let (cp, l) = if x < 0xE0 { (((x as u32 & 0x1F) << 6) | (buf[i + 1] as u32 & 0x3F), 2) }
            else if x < 0xF0 { (((x as u32 & 0xF) << 12) | ((buf[i + 1] as u32 & 0x3F) << 6) | (buf[i + 2] as u32 & 0x3F), 3) }
            else { (0x10000, 4) };
        i += l;
        if cp >= 0x10000 { wide += 2; other = true; continue; }
        let c = cp as u16;
        wide += 1; if c == 0xFFFD { bad += 1; }
        if (0x3041..=0x30FF).contains(&c) || (0x4E00..=0x9FFF).contains(&c) { ja += if k8e.binary_search(&c).is_ok() { -1 } else { 1 }; }
        else if (0xFF61..=0xFF9F).contains(&c) { if sjis { ja -= 1; } }
        if (0x3041..=0x30FF).contains(&c) { kana = true; }
        if (0xFF61..=0xFF9F).contains(&c) { half += 1; } else { other = true; }
    }
    Cnt { bad, wide, ja, half_only: !other && half > 0, kana }
}
/// utf16Plausible
fn utf16_plausible(s8: &[u8]) -> Option<&'static str> {
    let m = s8.len().min(65536) & !1;
    if m < 16 { return None; }
    for (enc, le) in [("utf-16le", true), ("utf-16be", false)] {
        let Some(t) = utf16_fatal(&s8[..m], le) else { continue };
        let (mut kana, mut ok) = (0usize, 0usize);
        for &c in &t {
            if (0x3041..=0x30FF).contains(&c) { kana += 1; ok += 1; }
            else if (0x20..0x7F).contains(&c) || c == 9 || c == 10 || c == 13 || (0x3000..=0x303F).contains(&c) || (0x4E00..=0x9FFF).contains(&c) ||
                (0xFF01..=0xFF9F).contains(&c) || (0x2010..=0x266F).contains(&c) { ok += 1; }
        }
        if t.len() >= 8 && kana * 10 >= t.len() && ok * 100 >= t.len() * 95 { return Some(enc); }
    }
    None
}

/// 答え (文字コード・理由・ASCII だけか)
struct Guess { enc: S, why: String, ascii: bool }
fn g(enc: &str, why: &str) -> Guess { Guess { enc: s(enc), why: why.to_string(), ascii: false } }

/// 先頭だけで決まるもの (BOM・XML・HTML の meta)
fn head_guess(u: &[u8]) -> Option<Guess> {
    if let Some(b) = bom(u) { return Some(g(b, "BOM")); }
    if let Some(x) = xml_utf16_no_bom(u) { return Some(g(x, "XML の先頭 (BOM 無し)")); }
    if let Some(h) = xml_head(u) { return Some(Guess { enc: h, why: "XML の宣言".into(), ascii: false }); }
    if let Some(m) = html_meta(u) { return Some(Guess { enc: m, why: "HTML の meta charset".into(), ascii: false }); }
    None
}
/// 見る範囲 s (ファイルの off から。後ろにまだあれば cut) で推し量る
fn finish(w: &[u8], cut: bool) -> Guess {
    let mut s = w;
    if cut { if let Some(n) = rpos(s, 0x0A) { if n > 0 { s = &s[..n + 1]; } } }
    let raw = s;
    let t8 = &s[..s.len() - utf8_tail_drop(s)];
    let s8 = if t8.len() < s.len() && first_high(t8, 0) >= t8.len() { s } else { t8 };
    let (mut z_even, mut z_odd) = (0usize, 0usize);
    let m = s8.len().min(8192) & !1;
    for i in 0..m { if s8[i] == 0 { if i & 1 == 1 { z_odd += 1; } else { z_even += 1; } } }
    if m >= 16 && ((z_even + z_odd) as f64) >= m as f64 * 0.02 {
        let be = z_even > z_odd * 4; let le = z_odd > z_even * 4;
        if le && utf16_fatal(&s8[..m], true).is_some() { return g("utf-16le", "推定 (0 のバイトの並び)"); }
        if be && utf16_fatal(&s8[..m], false).is_some() { return g("utf-16be", "推定 (0 のバイトの並び)"); }
    }
    if first_high(s8, 0) >= s8.len() {
        return match jis_escapes(s8) {
            2 => g("iso-2022-jp", "推定 (JIS のエスケープ。JIS X 0212・0213 の字は読めない)"),
            1 => g("iso-2022-jp", "推定 (JIS のエスケープ)"),
            _ => Guess { enc: self::s("utf-8"), why: "推定".into(), ascii: true },
        };
    }
    let (ubad, uwide) = utf8_stats(s8);
    if ubad == 0 { return g("utf-8", "推定"); }
    if ubad * 100 < uwide - ubad { return g("utf-8", &format!("推定 (UTF-8 として読めない所が {} か所)", ubad)); }
    if let Some(e) = utf16_plausible(s8) { return g(e, "推定 (BOM 無し、字の並び)"); }
    let dec = |enc: &str, sjis: bool| -> Cnt {
        let label = self::s(enc);
        let mut best: Option<Cnt> = None;
        let parts: Vec<&[u8]> = if cut { vec![raw, &raw[..raw.len().saturating_sub(1)]] } else { vec![raw] };
        for t in parts {
            let c = count_dec(t, &label, sjis);
            if best.map_or(true, |b| c.bad < b.bad) { best = Some(c); }
            if c.bad == 0 { break; }
        }
        best.unwrap()
    };
    let sj = dec("shift_jis", true);
    if sj.bad == 0 && euc_never(raw, cut) { return g("shift_jis", "推定"); }
    let eu = dec("euc-jp", false);
    if sj.bad == 0 && eu.bad == 0 {
        if sj.half_only && !eu.kana { return g("shift_jis", "推定"); }
        return if eu.ja > sj.ja { g("euc-jp", "推定") } else { g("shift_jis", "推定") };
    }
    if sj.bad == 0 { return g("shift_jis", "推定"); }
    if eu.bad == 0 { return g("euc-jp", "推定"); }
    let few = |c: &Cnt| c.bad * 100 < c.wide - c.bad;
    if eu.bad < sj.bad && few(&eu) { return g("euc-jp", &format!("推定 (EUC-JP として読めない所が {} か所)", eu.bad)); }
    if few(&sj) { return g("shift_jis", &format!("推定 (Shift_JIS として読めない所が {} か所)", sj.bad)); }
    g("shift_jis", "推定できないので既定の Shift_JIS")
}
fn put_guess(r: Guess) -> u32 {
    text_clear();
    text_push_u16(&r.enc);
    text_push(&r.why);
    unsafe { OUT_F64 = vec![r.enc.len() as f64, r.why.encode_utf16().count() as f64, r.ascii as u32 as f64]; }
    0
}
fn need(off: f64, len: f64) -> u32 { unsafe { OUT_F64 = vec![off, len]; } 1 }

/// 見る範囲を選ぶ途中 (呼び直しの間に持つ)
struct Det { phase: u32, last_nl: f64, a: Option<Guess> }
static mut DET: Det = Det { phase: 0, last_nl: -1.0, a: None };

/// detectTextEncoding。step 0 は JS がファイルの先頭 min(total, sniff) を置いて呼ぶ。返り値 0 は答え (OUT_TEXT に名前と理由、
/// OUT_F64 = [名前の長さ, 理由の長さ, ASCII だけか])、1 は次に置く所 (OUT_F64 = [位置, 長さ]。JS はその切れ端を置いて step 1 で呼び直す)。
/// 先頭が ASCII だけで後ろがあれば、後ろを sniff ずつ見て最初の ASCII でないバイトの行から sniff を頼む (0.2501 の E4)
#[no_mangle]
pub unsafe extern "C" fn te_detect(p: *const u8, n: usize, off: f64, total: f64, sniff: f64, step: u32) -> u32 {
    let b = bytes(p, n);
    let st = &mut *std::ptr::addr_of_mut!(DET);
    if step == 0 {
        st.phase = 0; st.last_nl = -1.0; st.a = None;
        if let Some(r) = head_guess(b) { return put_guess(r); }
        if first_high(b, 0) >= b.len() && (b.len() as f64) < total {
            st.last_nl = rpos(b, 0x0A).map_or(-1.0, |i| i as f64);
            st.phase = 1;
            // 後ろに ASCII でない字が無ければ、この範囲の答え (先に出しておき、もう一度置いてもらわない)
            st.a = Some(finish(b, true));
            let at = b.len() as f64;
            return need(at, sniff.min(total - at));
        }
        return put_guess(finish(b, (b.len() as f64) < total));
    }
    if st.phase == 1 {
        // 後ろの切れ端 (off から) で最初の ASCII でないバイトを探す
        let k = first_high(b, 0);
        if k < b.len() {
            let from = match rpos(&b[..k], 0x0A) { Some(i) => off + i as f64 + 1.0, None => st.last_nl + 1.0 };
            st.phase = 2;
            return need(from, sniff.min(total - from));
        }
        if let Some(i) = rpos(b, 0x0A) { st.last_nl = off + i as f64; }
        let next = off + b.len() as f64;
        if next < total && n > 0 { return need(next, sniff.min(total - next)); }
        st.phase = 0;
        return put_guess(st.a.take().unwrap_or_else(|| finish(&[], false)));
    }
    st.phase = 0;
    put_guess(finish(b, (b.len() as f64) < total - off))
}

// ---- 短い文字列 ----
fn ascii_letter(c: u16) -> bool { matches!(c, 0x41..=0x5A | 0x61..=0x7A) }
/// utf8LooksLikeSjisKana
pub(crate) fn utf8_looks_sjis_kana(t: &[u16]) -> bool {
    let mut wide = 0;
    for i in 0..t.len() {
        let c = t[i];
        if c < 0x80 { continue; }
        if c > 0x7FF { return false; }
        wide += 1;
        if (i > 0 && ascii_letter(t[i - 1])) || (i + 1 < t.len() && ascii_letter(t[i + 1])) { return false; }
    }
    wide > 0
}
/// sjisStrict: Shift_JIS として私用領域なしに読めれば、その文字
pub(crate) fn sjis_strict(b: &[u8]) -> Option<S> {
    let t = td(b, &s("shift_jis"), true)?;
    if t.iter().any(|&c| (0xE000..=0xF8FF).contains(&c)) { return None; }
    Some(t)
}
/// decodeShortText: 短い文字列を UTF-8 か Shift_JIS で読む。どちらでも読めなければ None
pub(crate) fn short_text(b: &[u8]) -> Option<S> {
    if b.iter().all(|&c| c < 0x80) { return Some(b.iter().map(|&c| c as u16).collect()); }
    let u = utf8_fatal(b);
    if let Some(t) = &u { if !utf8_looks_sjis_kana(t) { return u; } }
    if let Some(t) = sjis_strict(b) { return Some(t); }
    u
}
const SJIS_GAP: usize = 4096;
/// sjisLooksJapanese
fn sjis_looks_japanese(u: &[u8]) -> bool {
    let n = u.len();
    let label = s("shift_jis");
    let (mut wide, mut ja, mut bad) = (0usize, 0usize, false);
    let read = |a: usize, b: usize, wide: &mut usize, ja: &mut usize, bad: &mut bool| {
        let t = td(&u[a..b], &label, false).unwrap_or_default();
        for &c in &t {
            if c < 0x80 { continue; }
            if c == 0xFFFD || (0xE000..=0xF8FF).contains(&c) { *bad = true; return; }
            *wide += 1;
            if (0x3000..=0x30FF).contains(&c) || (0x4E00..=0x9FFF).contains(&c) || (0xFF01..=0xFF5E).contains(&c) { *ja += 1; }
        }
    };
    let mut start: isize = -1; let mut last: isize = -(SJIS_GAP as isize) - 2;
    let mut q = 0;
    loop {
        q = first_high(u, q);
        if q >= n { break; }
        let k = q as isize;
        q += 1;
        if start < 0 { start = k; }
        else if k - last > SJIS_GAP as isize { read(start as usize, n.min((last + 2) as usize), &mut wide, &mut ja, &mut bad); start = k; }
        last = k;
        if bad { return false; }
    }
    if start >= 0 { read(start as usize, n.min((last + 2) as usize), &mut wide, &mut ja, &mut bad); }
    if bad { return false; }
    ja >= 2 && ja * 2 >= wide
}

/// encodingDisplayName (知らない名前は -1。JS がそのまま返す)
fn display_name(e: &[u16]) -> Option<&'static str> {
    let k = lower(e);
    for (a, v) in [("utf-8", "UTF-8"), ("shift_jis", "Shift_JIS"), ("euc-jp", "EUC-JP"), ("iso-2022-jp", "JIS (ISO-2022-JP)"), ("utf-16le", "UTF-16LE"), ("utf-16be", "UTF-16BE")] {
        if k.len() == a.len() && k.iter().zip(a.bytes()).all(|(&c, b)| c == b as u16) { return Some(v); }
    }
    None
}

fn out(t: Option<S>) -> i32 { text_clear(); match t { Some(u) => { text_push_u16(&u); u.len() as i32 } None => -1 } }
fn out_str(t: Option<&str>) -> i32 { out(t.map(s)) }

/// 小さな確かめ。op 0〜7 と 13・14 は p・n がバイト、8〜12 は UTF-16 の単位 (n は単位の数)。文字の答えは OUT_TEXT に置いて長さ (無ければ -1)
///   0 bomEncoding 1 xmlUtf16NoBom 2 xmlHeadEncoding 3 htmlMetaEncoding 4 trimUtf8Tail (末尾から落とすバイトの数。p は末尾の 4 バイトまで)
///   5 decodeShortText 6 sjisStrict 7 sjisLooksJapanese (0・1) 8 xmlDeclEncoding 9 xmlDeclRawEncoding 10 encodingLabel
///   11 encodingDisplayName 12 utf8LooksLikeSjisKana (0・1) 13 jisEscapes (0・1・2) 14 firstHigh (最初の 0x80 以上の位置)
///   15 cp437 (ZIP の名前の既定の文字コード) 16 nameText (書庫の名前 1 つ: decodeShortText、読めなければ Shift_JIS)
#[no_mangle]
pub unsafe extern "C" fn te_op(op: u32, p: *const u8, n: usize) -> i32 {
    if (8..=12).contains(&op) {
        let u: &[u16] = if n == 0 { &[] } else { std::slice::from_raw_parts(p as *const u16, n) };
        return match op {
            8 => out(xml_decl(u).map(|x| x.to_vec())),
            9 => out(xml_decl_raw(u).map(|x| x.to_vec())),
            10 => out(Some(encoding_label(u))),
            11 => out_str(display_name(u)),
            _ => utf8_looks_sjis_kana(u) as i32,
        };
    }
    let b = bytes(p, n);
    match op {
        0 => out_str(bom(b)),
        1 => out_str(xml_utf16_no_bom(b)),
        2 => out(xml_head(b)),
        3 => out(html_meta(b)),
        4 => utf8_tail_drop(b) as i32,
        5 => out(short_text(b)),
        6 => out(sjis_strict(b)),
        7 => sjis_looks_japanese(b) as i32,
        13 => jis_escapes(b) as i32,
        14 => first_high(b, 0) as i32,
        15 => out(Some(cp437(b))),
        16 => out(Some(name_text(b))),
        _ => -1,
    }
}

// ---- 【追加 0.9972】書庫の中の名前 (ZIP の _nameAll、LZH・tar・ISO・RAR の archiveNameMode) ----
/// TextDecoder('utf-8').decode (置換文字は Encoding Standard と同じ所に。先頭の BOM は落とす)
fn utf8_lossy(b: &[u8]) -> S {
    let t: S = String::from_utf8_lossy(b).encode_utf16().collect();
    if b.len() >= 3 && b[0] == 0xEF && b[1] == 0xBB && b[2] == 0xBF { t[1..].to_vec() } else { t }
}
const CP437_HI: &str = "ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■\u{A0}";
fn cp437(b: &[u8]) -> S {
    let hi: Vec<u16> = CP437_HI.encode_utf16().collect();
    b.iter().map(|&c| if c < 0x80 { c as u16 } else { hi[(c - 0x80) as usize] }).collect()
}
/// 名前を 0x0A でつないで 1 回で Shift_JIS にし、名前ごとに切る (どの名前にも 0x0A が無いときだけ。書きかけの字の終わりは、
/// 1 つずつ読んだときの終わりと同じく置換文字 1 つになり、0x0A は ASCII として残る)。fatal で読めなければ None。
/// 0x0A のある名前があれば 1 つずつ読む
fn sjis_many(names: &[&[u8]], fatal: bool) -> Option<Vec<S>> {
    let label = s("shift_jis");
    if names.iter().any(|b| b.contains(&0x0A)) {
        return names.iter().map(|b| td(b, &label, fatal)).collect();
    }
    let mut all = Vec::with_capacity(names.iter().map(|b| b.len() + 1).sum());
    for b in names { all.extend_from_slice(b); all.push(0x0A); }
    let t = td(&all, &label, fatal)?;
    let mut out: Vec<S> = t.split(|&c| c == 0x0A).map(|x| x.to_vec()).collect();
    out.pop();
    if out.len() != names.len() { return names.iter().map(|b| td(b, &label, fatal)).collect(); }
    Some(out)
}
/// どの名前も sjisStrict で読めるか (まとめて 1 回で読む。私用領域の字は名前の区切りにまたがらない)
fn sjis_strict_all(names: &[&[u8]]) -> bool {
    sjis_many(names, true).map_or(false, |v| v.iter().all(|t| !t.iter().any(|&c| (0xE000..=0xF8FF).contains(&c))))
}
/// nameText: ASCII だけならそのまま、decodeShortText、読めなければ Shift_JIS
fn name_text(b: &[u8]) -> S {
    short_text(b).unwrap_or_else(|| td(b, &s("shift_jis"), false).unwrap_or_else(|| b.iter().map(|&c| c as u16).collect()))
}
/// 名前をまとめて文字にする。data は名前をつないだもの、meta は名前ごとに [長さ, 旗] (旗は ZIP だけ: 1 UTF-8 の印、2 Unicode Path あり)。
/// mode 0 は LZH・tar・ISO・RAR (archiveNameMode)、1 は ZIP (_nameAll。Unicode Path のある名前は空にする。JS がそれを使う)。
/// 名前は OUT_TEXT につなぎ、OUT_F64 に名前ごとの長さ
#[no_mangle]
pub unsafe extern "C" fn te_names(mode: u32, data: *const u8, n: usize, meta: *const f64, count: usize) -> u32 {
    let d = bytes(data, n);
    let m: &[f64] = if count == 0 { &[] } else { std::slice::from_raw_parts(meta, count * 2) };
    let mut names: Vec<&[u8]> = Vec::with_capacity(count);
    let mut flags: Vec<u32> = Vec::with_capacity(count);
    let mut p = 0usize;
    for i in 0..count { let l = m[2 * i] as usize; names.push(&d[p..p + l]); flags.push(m[2 * i + 1] as u32); p += l; }
    let high = |b: &[u8]| b.iter().any(|&c| c >= 0x80);
    let plain = |b: &[u8]| b.iter().all(|&c| (0x20..=0x7E).contains(&c));
    let out: Vec<S> = if mode == 1 {
        let legacy: Vec<&[u8]> = names.iter().zip(&flags).filter(|(b, f)| **f & 3 == 0 && high(b)).map(|(b, _)| *b).collect();
        let u_ok = legacy.iter().all(|b| utf8_fatal(b).is_some());
        let kana_like = !legacy.is_empty() && u_ok && sjis_strict_all(&legacy) && legacy.iter().all(|b| utf8_looks_sjis_kana(&utf8_lossy(b)));
        let utf8 = !legacy.is_empty() && u_ok && !kana_like;
        let sjis = !utf8 && (legacy.is_empty() || sjis_many(&legacy, true).is_some());
        // Shift_JIS で読む名前はまとめて読む (0x20〜0x7E だけの名前はどの読み方でも同じ字なので読まない。Node の TextDecoder (ICU) の
        // Shift_JIS は 0x1A・0x1C・0x7F などの制御の字をブラウザーと違う字にするので、それは TextDecoder に任せる)
        let sj_idx: Vec<usize> = (0..count).filter(|&i| flags[i] & 2 == 0 && !(flags[i] & 1 == 1 || utf8) && sjis && !plain(names[i])).collect();
        let mut sj = sjis_many(&sj_idx.iter().map(|&i| names[i]).collect::<Vec<_>>(), false).unwrap_or_default().into_iter();
        (0..count).map(|i| {
            if flags[i] & 2 != 0 { S::new() }
            else if flags[i] & 1 == 1 || utf8 { if high(names[i]) { utf8_lossy(names[i]) } else { names[i].iter().map(|&c| c as u16).collect() } }
            else if sjis { if plain(names[i]) { names[i].iter().map(|&c| c as u16).collect() } else { sj.next().unwrap_or_default() } }
            else { cp437(names[i]) }
        }).collect()
    } else {
        let legacy: Vec<&[u8]> = names.iter().copied().filter(|b| high(b)).collect();
        if legacy.is_empty() { names.iter().map(|b| name_text(b)).collect() }
        else {
            let u8s: Vec<Option<S>> = legacy.iter().map(|b| utf8_fatal(b)).collect();
            let all_u = u8s.iter().all(|t| t.is_some());
            let all_s = sjis_strict_all(&legacy);
            let ascii = |b: &[u8]| -> S { b.iter().map(|&c| c as u16).collect() };
            if all_u && !(all_s && u8s.iter().all(|t| utf8_looks_sjis_kana(t.as_ref().unwrap()))) { names.iter().map(|b| if high(b) { utf8_lossy(b) } else { ascii(b) }).collect() }
            else if all_s {
                let odd: Vec<&[u8]> = names.iter().copied().filter(|b| !plain(b)).collect();
                let mut sj = sjis_many(&odd, false).unwrap_or_default().into_iter();
                names.iter().map(|b| if plain(b) { ascii(b) } else { sj.next().unwrap_or_default() }).collect()
            }
            else { names.iter().map(|b| name_text(b)).collect() }
        }
    };
    text_clear();
    let mut lens = Vec::with_capacity(count);
    for t in &out { text_push_u16(t); lens.push(t.len() as f64); }
    OUT_F64 = lens;
    0
}
