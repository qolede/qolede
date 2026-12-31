// 【追加 0.9969】MIME (RFC 5322・2045〜2047・2231・3676) の読み取り。メール (.eml) と保存した Web ページ (.mht・.mhtml)。
// 0.9968 までの TypeScript (src/common/mime.ts。tests/unit/ref/mime-ts.ts に凍結) をそのまま写した: 見出しの行・折り返し、
// =?charset?B/Q?…?= の戻し、引数 (RFC 2231 の name*・name*0*=)、multipart の境界での切り分けと入れ子、base64・quoted-printable、
// format=flowed、文字コードの名前の読み替えと推し量りの順。文字は JS の文字列と同じ UTF-16 の単位で扱い、JS の正規表現・trim・
// toLowerCase の決まりを写した。バイトを文字にする所は【変更 0.10041】encoding_rs (textdec.rs。0.10031 までは JS の TextDecoder を呼んだ)。
use std::rc::Rc;
use std::vec::Vec;
use crate::{bytes, set_result, text_clear, text_push_u16, OUT_F64};

const MIME_DEPTH: u32 = 20;
const MIME_PARTS: u32 = 2000;

type S = Vec<u16>;   // UTF-16 の文字
fn s(a: &str) -> S { a.encode_utf16().collect() }   // &str を UTF-16 の列にする

/// new TextDecoder(label, { fatal }).decode。作れない・壊れていたら None (【変更 0.10041】encoding_rs、textdec.rs。0.10031 までは JS の TextDecoder を呼んだ)
pub(crate) use crate::base::textdec::td;

/// JS の \s と trim の空白 (行の終わりも)
pub(crate) fn js_space(c: u16) -> bool {
    matches!(c, 9..=13 | 0x20 | 0xa0 | 0x1680 | 0x2000..=0x200a | 0x2028 | 0x2029 | 0x202f | 0x205f | 0x3000 | 0xfeff)
}
/// 正規表現の . に合わない字 (行の終わり)
fn line_term(c: u16) -> bool { matches!(c, 10 | 13 | 0x2028 | 0x2029) }
pub(crate) fn trim(u: &[u16]) -> &[u16] {   // 前後の空白を除く
    let mut a = 0; let mut b = u.len();
    while a < b && js_space(u[a]) { a += 1; }
    while b > a && js_space(u[b - 1]) { b -= 1; }
    &u[a..b]
}
/// JS の toLowerCase (latin1 は表で。ほかは Rust の小文字化 (Final_Sigma も同じ))
pub(crate) fn lower(u: &[u16]) -> S {
    if u.iter().all(|&c| c < 0x100 || crate::delivery::spec_tables::caseless(c)) {   // 【変更 0.12131】かな・漢字の名前や値も表を引かずに
        return u.iter().map(|&c| if (0x41..=0x5a).contains(&c) || ((0xc0..=0xde).contains(&c) && c != 0xd7) { c + 0x20 } else { c }).collect();
    }
    match String::from_utf16(u) {
        Ok(t) => t.to_lowercase().encode_utf16().collect(),
        Err(_) => {
            // 対になっていないサロゲートはそのまま、その間の区切りごとに小文字にする (Σ の語末の形も区切りの中で決まる)
            let mut out = S::new();
            let mut seg = String::new();
            for r in char::decode_utf16(u.iter().copied()) {
                match r {
                    Ok(ch) => seg.push(ch),
                    Err(e) => { out.extend(seg.to_lowercase().encode_utf16()); seg.clear(); out.push(e.unpaired_surrogate()); }
                }
            }
            out.extend(seg.to_lowercase().encode_utf16());
            out
        }
    }
}
fn eq_ascii_ci(u: &[u16], a: &str) -> bool {   // u が ASCII の a と (大文字小文字を区別せず) 等しいか
    u.len() == a.len() && u.iter().zip(a.bytes()).all(|(&c, b)| c < 0x80 && (c as u8).to_ascii_lowercase() == b)
}
fn latin1(b: &[u8]) -> S { b.iter().map(|&c| c as u16).collect() }   // バイト列を Latin-1 として UTF-16 にする
fn bytes_of(u: &[u16]) -> Vec<u8> { u.iter().map(|&c| (c & 0xff) as u8).collect() }   // UTF-16 の下位 8 ビットをバイト列にする
fn find(u: &[u16], c: u16) -> Option<usize> { u.iter().position(|&x| x == c) }   // u の中で c が最初に現れる位置

// ---- 文字コード ----
const CHARSET_ALIASES: &[(&str, &str)] = &[
    ("shiftjis", "shift_jis"), ("windows31j", "shift_jis"), ("mskanji", "shift_jis"), ("sjis", "shift_jis"),
    ("eucjp", "euc-jp"), ("eucjpms", "euc-jp"), ("eucjpopen", "euc-jp"),
    ("iso2022jp", "iso-2022-jp"), ("iso2022jp1", "iso-2022-jp"), ("iso2022jp2", "iso-2022-jp"), ("iso2022jp3", "iso-2022-jp"), ("iso2022jpms", "iso-2022-jp"), ("junet", "iso-2022-jp"),
];
const CODE_PAGES: &[(&str, &str)] = &[("932", "shift_jis"), ("51932", "euc-jp"), ("50220", "iso-2022-jp"), ("50221", "iso-2022-jp"), ("50222", "iso-2022-jp"), ("936", "gbk"), ("949", "euc-kr"), ("950", "big5"), ("874", "windows-874")];
fn starts(u: &[u16], a: &str) -> bool { u.len() >= a.len() && u.iter().zip(a.bytes()).all(|(&c, b)| c == b as u16) }   // u が a で始まるか
fn is(u: &[u16], a: &str) -> bool { u.len() == a.len() && starts(u, a) }   // u が a と同じか
/// charsetLabel。前の TypeScript は名前が「constructor」になると Object の関数を返した (TextDecoder は断る)。ここでは空の名前を返す
fn charset_label(cs: &[u16]) -> S {
    let rest: &[u16] = if starts(cs, "x-ms-") { &cs[5..] } else if starts(cs, "x-") || starts(cs, "cs") { &cs[2..] } else { cs };
    let key: S = rest.iter().copied().filter(|&c| !(js_space(c) || c == b'.' as u16 || c == b'_' as u16 || c == b'-' as u16)).collect();
    for (k, v) in CHARSET_ALIASES { if is(&key, k) { return s(v); } }
    if is(&key, "constructor") { return S::new(); }
    for p in ["cp", "windows", "ms", "ibm"] {
        if starts(&key, p) && key.len() > p.len() && key[p.len()..].iter().all(|&c| (48..=57).contains(&c)) {
            for (k, v) in CODE_PAGES { if is(&key[p.len()..], k) { return s(v); } }
        }
    }
    cs.to_vec()
}
/// decodeCharset
fn decode_charset(b: &[u8], charset: &[u16]) -> S {
    let t = lower(trim(charset));
    let mut a = 0; let mut e = t.len();
    let q = |c: u16| c == b'"' as u16 || c == b'\'' as u16;
    if e > 0 && q(t[0]) { a = 1; }
    if e > a && q(t[e - 1]) { e -= 1; }
    let cs = &t[a..e];
    if !cs.is_empty() && !is(cs, "us-ascii") && !is(cs, "unknown-8bit") && !is(cs, "x-unknown") {
        if let Some(r) = td(b, cs, false) { return r; }
        if let Some(r) = td(b, &charset_label(cs), false) { return r; }
    }
    guess_decode(b)
}
/// guessDecode: ISO-2022-JP → UTF-8 → Shift_JIS
pub(crate) fn guess_decode(b: &[u8]) -> S {
    let mut ascii = true; let mut esc = false;
    for &c in b { if c >= 0x80 { ascii = false; break; } if c == 0x1b { esc = true; } }
    if ascii {
        if esc && let Some(r) = td(b, &s("iso-2022-jp"), false) { return r; }
        return latin1(b);
    }
    if let Some(r) = td(b, &s("utf-8"), true) { return r; }
    td(b, &s("shift_jis"), false).unwrap_or_else(|| latin1(b))
}

// ---- base64・quoted-printable ----
fn b64v(c: u32) -> i32 {   // base64 の 1 字の値 (URL 用の - _ も。= は -2、違う字は -1)
    match c {
        65..=90 => (c - 65) as i32, 97..=122 => (c - 71) as i32, 48..=57 => (c + 4) as i32,
        43 | 45 => 62, 47 | 95 => 63, 61 => -2, _ => -1,
    }
}
fn decode_b64<I: Iterator<Item = u32>>(it: I, cap: usize) -> Vec<u8> {   // base64 の値の並びをバイト列に戻す (cap は見込みの字数)
    let mut out = Vec::with_capacity(cap * 3 / 4 + 3);
    let mut acc: u32 = 0; let mut bits = 0;
    for c in it {
        let v = b64v(c);
        if v == -2 { break; }
        if v < 0 { continue; }
        acc = (acc << 6) | v as u32; bits += 6;
        if bits >= 8 { bits -= 8; out.push((acc >> bits) as u8); }
    }
    out
}
fn hex_val(c: Option<u16>) -> i32 {   // 16 進の字の値 (16 進でなければ負)
    match c { Some(c @ 48..=57) => c as i32 - 48, Some(c @ 65..=70) => c as i32 - 55, Some(c @ 97..=102) => c as i32 - 87, _ => -1 }
}
/// decodeQP (u は JS の文字列の単位)
fn decode_qp(u: &[u16], header: bool) -> Vec<u8> {
    let mut out = Vec::with_capacity(u.len());
    let g = |i: usize| u.get(i).copied();
    let mut i = 0;
    while i < u.len() {
        let c = u[i];
        // 【追加】本文の行末の空白は途中で付いたものなので捨てる (RFC 2045 6.7 の 3)。空白の並びはまとめて進める (長い並びで 2 乗の時間にしない)
        if !header && (c == 32 || c == 9) {
            let mut j = i + 1;
            while matches!(g(j), Some(32 | 9)) { j += 1; }
            if !matches!(g(j), None | Some(13 | 10)) { for &w in &u[i..j] { out.push(w as u8); } }
            i = j;
            continue;
        }
        if c == 61 {
            // 【変更】「=」の後ろの空白も捨ててから、改行なら行のつなぎ
            let mut k = i + 1;
            if !header { while matches!(g(k), Some(32 | 9)) { k += 1; } }
            if g(k) == Some(13) && g(k + 1) == Some(10) { i = k + 2; continue; }
            if g(k) == Some(10) { i = k + 1; continue; }
            let a = hex_val(g(i + 1)); let b = hex_val(g(i + 2));
            if a >= 0 && b >= 0 { out.push((a << 4 | b) as u8); i += 3; continue; }
            out.push(61);
        } else if header && c == 95 { out.push(32); } else { out.push((c & 0xff) as u8); }
        i += 1;
    }
    out
}

// ---- 見出しの値 ----
/// /=\?([^?\s]+)\?([BbQq])\?([^?\s]*)\?=/ を from から探す。(始まり, 終わり, 名前, 種類, 中身)
fn enc_word(u: &[u16], from: usize) -> Option<(usize, usize, (usize, usize), u16, (usize, usize))> {
    let ok = |c: u16| c != 63 && !js_space(c);
    let mut i = from;
    while i + 1 < u.len() {
        if u[i] == 61 && u[i + 1] == 63 {
            let a = i + 2; let mut p = a;
            while p < u.len() && ok(u[p]) { p += 1; }
            if p > a && p + 2 < u.len() && u[p] == 63 && matches!(u[p + 1], 66 | 98 | 81 | 113) && u[p + 2] == 63 {
                let c0 = p + 3; let mut q = c0;
                while q < u.len() && ok(u[q]) { q += 1; }
                if q + 1 < u.len() && u[q] == 63 && u[q + 1] == 61 { return Some((i, q + 2, (a, p), u[p + 1], (c0, q))); }
            }
        }
        i += 1;
    }
    None
}
/// decodeHeader
fn decode_header(raw: &[u16]) -> S {
    let mut out = S::new();
    let mut last = 0; let mut prev_word = false;
    let mut pend: Option<(S, Vec<u8>)> = None;
    fn flush(out: &mut S, pend: &mut Option<(S, Vec<u8>)>) { if let Some((cs, b)) = pend.take() { out.extend(decode_charset(&b, &cs)); } }   // 溜めたバイト列を文字コードに従って文字にして out に足す
    let mut at = 0;
    while let Some((st, en, (ca, cb), kind, (da, db))) = enc_word(raw, at) {
        let gap = &raw[last..st];
        if !(prev_word && gap.iter().all(|&c| matches!(c, 32 | 9 | 13 | 10))) {
            flush(&mut out, &mut pend);
            if !gap.is_empty() { out.extend(guess_decode(&bytes_of(gap))); }
        }
        let cs_all = &raw[ca..cb];
        let cs: S = match find(cs_all, 42) { Some(k) => cs_all[..k].to_vec(), None => cs_all.to_vec() };
        let b = if kind == 66 || kind == 98 { decode_b64(raw[da..db].iter().map(|&c| c as u32), db - da) } else { decode_qp(&raw[da..db], true) };
        if let Some((pc, _)) = &pend && lower(pc) != lower(&cs) { flush(&mut out, &mut pend); }
        if pend.is_none() { pend = Some((cs.clone(), Vec::new())); }
        let pb = &mut pend.as_mut().unwrap().1;
        let k = pb.len();
        let iso = cs.len() >= 8 && cs[..8].iter().zip(b"iso-2022").all(|(&c, &x)| c < 0x80 && (c as u8).to_ascii_lowercase() == x);
        if k >= 3 && b.len() >= 2 && pb[k - 3] == 0x1b && pb[k - 2] == 0x28 && (pb[k - 1] == 0x42 || pb[k - 1] == 0x4a) && b[0] == 0x1b && b[1] == 0x24 && iso { pb.truncate(k - 3); }
        pb.extend_from_slice(&b);
        last = en; at = en; prev_word = true;
    }
    flush(&mut out, &mut pend);
    let rest = &raw[last..];
    if !rest.is_empty() { out.extend(guess_decode(&bytes_of(rest))); }
    // .replace(/[\r\n]+[ \t]*/g, ' ').trim()
    let mut r = S::with_capacity(out.len());
    let mut i = 0;
    while i < out.len() {
        if out[i] == 13 || out[i] == 10 {
            while i < out.len() && (out[i] == 13 || out[i] == 10) { i += 1; }
            while i < out.len() && (out[i] == 32 || out[i] == 9) { i += 1; }
            r.push(32);
        } else { r.push(out[i]); i += 1; }
    }
    trim(&r).to_vec()
}

/// Map の順を保つ表 (set は前からある名前なら値だけ替える)
type Params = Vec<(S, S)>;
fn pset(m: &mut Params, k: S, v: S) { if let Some(e) = m.iter_mut().find(|e| e.0 == k) { e.1 = v; } else { m.push((k, v)); } }   // パラメーターの表に k を入れる (あれば値を替える)
fn pget<'a>(m: &'a Params, k: &str) -> Option<&'a S> { m.iter().find(|e| is(&e.0, k)).map(|e| &e.1) }   // パラメーターの表から k の値を引く (大文字小文字を区別しない)

/// parseParams
fn parse_params(raw: &[u16]) -> (S, Params) {
    let mut parts: Vec<S> = Vec::new();
    let mut cur = S::new(); let mut q = false;
    let mut i = 0;
    while i < raw.len() {
        let c = raw[i];
        if q && c == 92 && i + 1 < raw.len() { cur.push(c); cur.push(raw[i + 1]); i += 2; continue; }
        if c == 34 { q = !q; }
        if c == 59 && !q { parts.push(std::mem::take(&mut cur)); } else { cur.push(c); }
        i += 1;
    }
    parts.push(cur);
    let value = lower(trim(&parts[0]));
    let mut plain: Params = Vec::new();
    // 名前 → (文字コード, [(番号, 値, 符号化)])
    let mut ext: Vec<(S, S, Vec<(f64, S, bool)>)> = Vec::new();
    for p in &parts[1..] {
        let Some(k) = find(p, 61) else { continue };
        let mut name = lower(trim(&p[..k]));
        let mut v: S = trim(&p[k + 1..]).to_vec();
        if v.first() == Some(&34) {
            let a = 1; let mut e = v.len();
            if e > a && v[e - 1] == 34 { e -= 1; }
            let t = &v[a.min(e)..e];
            let mut w = S::with_capacity(t.len());
            let mut j = 0;
            while j < t.len() { if t[j] == 92 && j + 1 < t.len() && !line_term(t[j + 1]) { w.push(t[j + 1]); j += 2; } else { w.push(t[j]); j += 1; } }
            v = w;
        }
        // /^([^*]+)\*(?:(\d+)(\*)?|)$/
        let m = (|| {
            let st = find(&name, 42)?;
            if st == 0 { return None; }
            let r = &name[st + 1..];
            if r.is_empty() { return Some((st, None)); }
            let d = r.iter().take_while(|&&c| (48..=57).contains(&c)).count();
            if d == 0 { return None; }
            if d == r.len() || (d + 1 == r.len() && r[d] == 42) { return Some((st, Some(r[..d].to_vec()))); }
            None
        })();
        if let Some((st, digits)) = m {
            let star = name.last() == Some(&42);
            let idx: f64 = match &digits { Some(d) => String::from_utf16_lossy(d).parse::<f64>().unwrap_or(0.0), None => 0.0 };
            name.truncate(st);
            let pos = match ext.iter().position(|e| e.0 == name) { Some(x) => x, None => { ext.push((name.clone(), S::new(), Vec::new())); ext.len() - 1 } };
            if star && idx == 0.0 {
                // /^([^']*)'[^']*'(.*)$/
                if let Some(a) = find(&v, 39)
                    && let Some(b) = find(&v[a + 1..], 39) {
                        let rest = &v[a + 1 + b + 1..];
                        if !rest.iter().any(|&c| line_term(c)) { ext[pos].1 = v[..a].to_vec(); v = rest.to_vec(); }
                    }
            }
            ext[pos].2.push((idx, v, star));
        } else { pset(&mut plain, name, v); }
    }
    for (name, cs, segs) in ext.iter_mut() {
        segs.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
        let mut by: Vec<u8> = Vec::new();
        for (_, v, enc) in segs.iter() {
            if *enc {
                let mut i = 0;
                while i < v.len() {
                    if v[i] == 37 && i + 2 < v.len() && hex_val(v.get(i + 1).copied()) >= 0 && hex_val(v.get(i + 2).copied()) >= 0 {
                        by.push((hex_val(Some(v[i + 1])) << 4 | hex_val(Some(v[i + 2]))) as u8); i += 3;
                    } else { by.push((v[i] & 0xff) as u8); i += 1; }
                }
            } else { by.extend(bytes_of(v)); }
        }
        let c = if cs.is_empty() { s("utf-8") } else { cs.clone() };
        pset(&mut plain, name.clone(), decode_charset(&by, &c));
    }
    for e in plain.iter_mut() { if !ext.iter().any(|x| x.0 == e.0) { e.1 = decode_header(&e.1); } }
    (value, plain)
}

// ---- 部分 ----
fn split_head(u: &[u8], from: usize, to: usize) -> (usize, usize) {   // 見出しと本文の境 (最初の空の行) の始まりと終わり。無ければ全部が見出し
    let g = |i: usize| u.get(i).copied();
    if from < to && u[from] == 10 { return (from, from + 1); }
    if from + 1 < to && u[from] == 13 && u[from + 1] == 10 { return (from, from + 2); }
    for i in from..to {
        if u[i] != 10 { continue; }
        if g(i + 1) == Some(10) { return (i, i + 2); }
        if g(i + 1) == Some(13) && g(i + 2) == Some(10) { return (i, i + 3); }
    }
    (to, to)
}
fn latin1_space(c: u8) -> bool { matches!(c, 9..=13 | 0x20 | 0xa0) }   // Latin-1 の空白か
fn btrim(b: &[u8]) -> &[u8] {   // バイト列の前後の空白を除く
    let mut a = 0; let mut e = b.len();
    while a < e && latin1_space(b[a]) { a += 1; }
    while e > a && latin1_space(b[e - 1]) { e -= 1; }
    &b[a..e]
}
/// parseHeaderBlock (見出しはバイトのまま。1 バイト 1 字)
fn parse_header_block(h: &[u8]) -> Vec<(S, Vec<S>)> {
    let mut out: Vec<(S, Vec<S>)> = Vec::new();
    let mut cur: Option<(S, S)> = None;
    // 【変更 0.12241】同じ名前の見出しは表 (名前 → out の番号) で引く。0.12201 までは out を端から探していて、名前の違う見出しが
    // 10 万行あるメールで約 19 秒かかり、画面が固まった (行の数の 2 乗)。並ぶ順は前と同じ (初めて出た順)
    let mut idx: std::collections::HashMap<S, usize> = std::collections::HashMap::new();
    let mut put = |out: &mut Vec<(S, Vec<S>)>, cur: &mut Option<(S, S)>| {
        if let Some((k, v)) = cur.take() {
            match idx.get(&k) {
                Some(&i) => out[i].1.push(v),
                None => { idx.insert(k.clone(), out.len()); out.push((k, vec![v])); }
            }
        }
    };
    let mut at = 0;
    loop {
        let nl = h[at..].iter().position(|&c| c == 10).map(|p| at + p);
        let mut end = nl.unwrap_or(h.len());
        if nl.is_some() && end > at && h[end - 1] == 13 { end -= 1; }
        let ln = &h[at..end];
        if !ln.is_empty() && (ln[0] == 32 || ln[0] == 9) && let Some((_, c)) = cur.as_mut() {
            c.push(32); c.extend(latin1(btrim(ln)));
        } else {
            put(&mut out, &mut cur);
            if let Some(k) = ln.iter().position(|&c| c == 58)
                && k > 0 && !ln[..k].iter().any(|&c| latin1_space(c)) { cur = Some((lower(&latin1(&ln[..k])), latin1(btrim(&ln[k + 1..])))); }
        }
        match nl { Some(p) => at = p + 1, None => break }
    }
    put(&mut out, &mut cur);
    out
}
fn split_multipart(u: &[u8], from: usize, to: usize, boundary: &[u16]) -> Vec<(usize, usize)> {   // multipart の本文を境界 boundary で分けた (始め, 終わり) の並びにする
    let mut mark = vec![45u8, 45]; mark.extend(bytes_of(boundary));
    let g = |i: usize| u.get(i).copied();
    let mut out = Vec::new();
    let mut start: Option<usize> = None;
    if to < mark.len() { return out; }
    let mut i = from;
    while i <= to - mark.len() {
        if i != from && g(i.wrapping_sub(1)) != Some(10) { i += 1; continue; }
        if (0..mark.len()).any(|k| g(i + k) != Some(mark[k])) { i += 1; continue; }
        let mut q = i + mark.len();
        if !(g(q) == Some(45) && g(q + 1) == Some(45)) {
            while q < to && (u[q] == 32 || u[q] == 9) { q += 1; }
            if q < to && u[q] != 13 && u[q] != 10 { i += 1; continue; }
        }
        if let Some(st) = start {
            let mut e = i;
            if e > st && u[e - 1] == 10 { e -= 1; }
            if e > st && u[e - 1] == 13 { e -= 1; }
            out.push((st, e));
        }
        if g(i + mark.len()) == Some(45) && g(i + mark.len() + 1) == Some(45) { return out; }
        let mut j = i + mark.len();
        while j < to && u[j] != 10 { j += 1; }
        start = Some(j + 1);
        i = j + 1;
    }
    if let Some(st) = start && st < to { out.push((st, to)); }
    out
}

/// BER の値 1 つ: (札, 中身, 残り)。長さを書かない形 (0x80 … 00 00) も読む
fn ber(d: &[u8], depth: u32) -> Option<(u8, &[u8], &[u8])> {
    let (&tag, &l0) = (d.first()?, d.get(1)?);
    if tag & 0x1F == 0x1F || depth > 16 { return None; }   // 長い札は CMS には無い
    if l0 == 0x80 {
        let body = &d[2..];
        let mut r = body;
        while !r.starts_with(&[0, 0]) { r = ber(r, depth + 1)?.2; }
        return Some((tag, &body[..body.len() - r.len()], &r[2..]));
    }
    let (n, at) = if l0 < 0x80 { (l0 as usize, 2) } else {
        let k = (l0 & 0x7F) as usize;
        if k > 4 { return None; }
        (d.get(2..2 + k)?.iter().fold(0usize, |a, &b| a << 8 | b as usize), 2 + k)
    };
    let end = at.checked_add(n)?;
    Some((tag, d.get(at..end)?, &d[end..]))
}
/// CMS (RFC 5652) の署名つきデータ (signedData) の中に入っている中身。ほかの種類 (暗号化など)・中身の無いものは None。署名は確かめない
fn signed_content(d: &[u8]) -> Option<Vec<u8>> {
    let want = |d: &'_ [u8], tag: u8| ber(d, 0).filter(|v| v.0 == tag).map(|v| (v.1.as_ptr() as usize - d.as_ptr() as usize, v.1.len(), d.len() - v.2.len()));
    let open = |d: &mut &[u8], tag: u8| -> Option<()> { let (a, n, _) = want(d, tag)?; *d = &d[a..a + n]; Some(()) };   // 入れ物の中へ
    let skip = |d: &mut &[u8], tag: u8| -> Option<()> { let (_, _, e) = want(d, tag)?; *d = &d[e..]; Some(()) };   // 次の値へ
    let oid = |d: &mut &[u8], last: u8| -> Option<()> { let v = ber(d, 0)?; if v.0 != 6 || v.1 != [0x2A, 0x86, 0x48, 0x86, 0xF7, 0x0D, 1, 7, last] { return None; } skip(d, 6) };
    let mut p = d;
    open(&mut p, 0x30)?; oid(&mut p, 2)?; open(&mut p, 0xA0)?; open(&mut p, 0x30)?;
    skip(&mut p, 2)?; skip(&mut p, 0x31)?;   // 版と要約の方式
    open(&mut p, 0x30)?; oid(&mut p, 1)?; open(&mut p, 0xA0)?;
    fn octets(d: &[u8], depth: u32, out: &mut Vec<u8>) -> Option<()> {   // 分けて書いた OCTET STRING もつなぐ
        match ber(d, depth)? {
            (4, v, _) => out.extend_from_slice(v),
            (0x24, mut v, _) => while !v.is_empty() { octets(v, depth + 1, out)?; v = ber(v, depth + 1)?.2; },
            _ => return None,
        }
        Some(())
    }
    let mut out = Vec::new();
    octets(p, 0, &mut out)?;
    if out.is_empty() { None } else { Some(out) }
}

struct Part {   // メールの部分 1 つ (親・見出し・種類・ファイル名・中身の範囲)
    parent: f64, headers: Vec<(S, Vec<S>)>, ty: S, params: Params, disp: S, filename: S, cid: S, loc: S,
    body: (usize, usize, usize),   // (置き場 0 = 元のバイト・k = 戻した中身の k 番, 始まり, 長さ)
}
struct Ctx { parts: Vec<Part>, arena: Vec<Rc<Vec<u8>>>, count: u32 }
fn type_ok(v: &[u16]) -> bool {   // 「種類/種別」の形の Content-Type として正しいか
    let w = |c: u16| (48..=57).contains(&c) || (65..=90).contains(&c) || (97..=122).contains(&c) || c == 95 || c == 46 || c == 43 || c == 45;
    match find(v, 47) { Some(k) => k > 0 && k + 1 < v.len() && v[..k].iter().all(|&c| w(c)) && v[k + 1..].iter().all(|&c| w(c)), None => false }
}
/// parse。u は今の置き場の切れ端 (buf の off から)
fn parse(cx: &mut Ctx, u: &[u8], buf: usize, off: usize, from: usize, to: usize, depth: u32, def: &str, parent: f64) {
    cx.count += 1;
    let me = cx.parts.len();
    let (he, bs) = split_head(u, from, to);
    let headers = parse_header_block(&u[from..he]);
    let one = |k: &str| -> S { headers.iter().find(|e| is(&e.0, k)).map_or_default(|e| e.1[0].clone()) };
    let (ctv, ctp) = parse_params(&one("content-type"));
    let (cdv, cdp) = parse_params(&one("content-disposition"));
    let ty = if type_ok(&ctv) { ctv } else { s(def) };
    let filename = pget(&cdp, "filename").filter(|v| !v.is_empty()).or_else(|| pget(&ctp, "name").filter(|v| !v.is_empty())).cloned().unwrap_or_default();
    let cid = { let t = trim(&one("content-id")).to_vec(); let a = if t.first() == Some(&60) { 1 } else { 0 }; let mut e = t.len(); if e > a && t[e - 1] == 62 { e -= 1; } t[a.min(e)..e].to_vec() };
    let loc = trim(&decode_header(&one("content-location"))).to_vec();
    let boundary = pget(&ctp, "boundary").cloned();
    let enc = lower(trim(&one("content-transfer-encoding")));
    cx.parts.push(Part { parent, headers: Vec::new(), ty: ty.clone(), params: ctp, disp: cdv, filename, cid, loc, body: (0, off, 0) });
    cx.parts[me].headers = headers;
    let mut ty = ty;
    if starts(&ty, "multipart/") && depth < MIME_DEPTH {
        let found = boundary.as_ref().filter(|b| !b.is_empty()).map(|b| split_multipart(u, bs, to, b)).unwrap_or_default();
        if !found.is_empty() {
            let inner = if is(&ty, "multipart/digest") { "message/rfc822" } else { "text/plain" };
            for (a, b) in found {
                if cx.count >= MIME_PARTS { break; }
                parse(cx, u, buf, off, a, b, depth + 1, inner, me as f64);
            }
            return;
        }
        // 区切りの行が 1 つも無い multipart は、本文を捨てずに文字として読む (RFC 2045 5.2)
        if bs < to && u[bs..to].iter().any(|&c| !matches!(c, 9 | 10 | 13 | 32)) {
            ty = s("text/plain");
            cx.parts[me].ty = ty.clone();
        }
    }
    let raw: &[u8] = if bs < to { &u[bs..to] } else { &[] };
    let (bbuf, bst, blen, dec): (usize, usize, usize, Option<Rc<Vec<u8>>>) = if is(&enc, "base64") || is(&enc, "quoted-printable") {
        let d = if is(&enc, "base64") { decode_b64(raw.iter().map(|&c| c as u32), raw.len()) } else { decode_qp(&latin1(raw), false) };
        let rc = Rc::new(d);
        cx.arena.push(rc.clone());
        let n = rc.len();
        (cx.arena.len(), 0, n, Some(rc))
    } else { (buf, off + bs.min(to), raw.len(), None) };
    cx.parts[me].body = (bbuf, bst, blen);
    // 【追加 0.12322】署名の中にメールを丸ごと入れたもの (S/MIME の application/pkcs7-mime) は、中のメールを読む。暗号化したものはそのまま添付になる
    if (is(&ty, "application/pkcs7-mime") || is(&ty, "application/x-pkcs7-mime")) && depth < MIME_DEPTH && cx.count < MIME_PARTS {
        let at = bs.min(to);
        if let Some(c) = signed_content(dec.as_deref().map_or(&u[at..to], |v| &v[..])) {
            let rc = Rc::new(c);
            cx.arena.push(rc.clone());
            let k = cx.arena.len();
            parse(cx, &rc, k, 0, 0, rc.len(), depth + 1, "text/plain", me as f64);
        }
        return;
    }
    if is(&ty, "message/rfc822") && depth < MIME_DEPTH && cx.count < MIME_PARTS && blen > 0 {
        match dec {
            Some(rc) => parse(cx, &rc, bbuf, 0, 0, blen, depth + 1, "text/plain", me as f64),
            None => { let st = bs.min(to); parse(cx, &u[st..to], bbuf, bst, 0, blen, depth + 1, "text/plain", me as f64) }
        }
    }
}

fn push_s(o: &mut Vec<f64>, u: &[u16]) { let (p, l) = text_push_u16(u); o.push(p); o.push(l); }   // 文字を文字の置き場へ入れて (位置, 長さ) を出力に足す

/// MIME の文書を読む。OUT_F64 = [部分の数, 部分…, 戻した中身の数, (位置, 長さ)…]。部分は [親, 種類, 引数の数, (名前, 値)…, disposition,
/// filename, Content-ID, Content-Location, 中身の置き場, 始まり, 長さ, 見出しの数, (名前, 値の数, 値…)…] (文字は (位置, 長さ) で OUT_TEXT)。
/// 戻した中身は RESULT につないで置く
#[unsafe(no_mangle)]
pub unsafe extern "C" fn mime_parse(p: *const u8, n: usize) -> i32 { unsafe {
    let src = bytes(p, n);
    text_clear();
    let mut cx = Ctx { parts: Vec::new(), arena: Vec::new(), count: 0 };
    parse(&mut cx, src, 0, 0, 0, src.len(), 0, "text/plain", -1.0);
    let o = &mut *(&raw mut OUT_F64);
    o.clear();
    o.push(cx.parts.len() as f64);
    for pt in &cx.parts {
        o.push(pt.parent);
        push_s(o, &pt.ty);
        o.push(pt.params.len() as f64);
        for (k, v) in &pt.params { push_s(o, k); push_s(o, v); }
        push_s(o, &pt.disp); push_s(o, &pt.filename); push_s(o, &pt.cid); push_s(o, &pt.loc);
        o.push(pt.body.0 as f64); o.push(pt.body.1 as f64); o.push(pt.body.2 as f64);
        o.push(pt.headers.len() as f64);
        for (k, vs) in &pt.headers { push_s(o, k); o.push(vs.len() as f64); for v in vs { push_s(o, v); } }
    }
    let mut res: Vec<u8> = Vec::new();
    o.push(cx.arena.len() as f64);
    for a in &cx.arena { o.push(res.len() as f64); o.push(a.len() as f64); res.extend_from_slice(a); }
    set_result(res);
    cx.parts.len() as i32
}}

/// decodeFlowed
fn decode_flowed(t: &[u16], del_sp: bool) -> S {
    let mut out = S::new();
    let mut last_len = 0usize;
    let mut flowed = false; let mut depth = 0usize;
    let mut at = 0usize;
    while at <= t.len() {
        let end = t[at..].iter().position(|&c| c == 10).map_or(t.len(), |p| at + p);
        let line = &t[at..end];
        let mut q = 0; while q < line.len() && line[q] == 0x3e { q += 1; }
        let content = &line[if line.get(q) == Some(&0x20) { q + 1 } else { q }..];
        let sig = is(content, "-- ");
        if flowed && q == depth && !sig {
            if del_sp && last_len > 0 { out.pop(); }
            out.extend_from_slice(content); last_len = content.len();
        } else {
            if at > 0 { out.push(10); }
            let x = if q > 0 { line } else { content };
            out.extend_from_slice(x); last_len = x.len();
        }
        flowed = !sig && content.last() == Some(&0x20);
        depth = q;
        at = end + 1;
    }
    out
}

/// 文字の関数。s は JS の文字列 (UTF-16 の単位で sn 個)。op: 0 decodeHeader(s)、1 parseParams(s) (OUT_F64 = [値, 引数の数, (名前, 値)…])、
/// 2 charsetLabel(s)、3 decodeCharset(d, s)、4 guessDecode(d)、5 partText (s = charset・type・format・delsp をつないだもの、長さは a・b・c)、
/// 6 decodeQP(s, a) と 7 decodeBase64(s) (RESULT にバイト)、8 decodeBase64Bytes(d) (RESULT)、9 decodeFlowed(s, a)。文字は OUT_TEXT (位置 0 から)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn mime_str(op: u32, d: *const u8, dn: usize, sp: *const u16, sn: usize, a: usize, b: usize, c: usize) -> i32 { unsafe {
    let data = bytes(d, dn);
    let st: &[u16] = if sn == 0 { &[] } else { std::slice::from_raw_parts(sp, sn) };
    text_clear();
    let out: S = match op {
        0 => decode_header(st),
        1 => {
            let (v, ps) = parse_params(st);
            let o = &mut *(&raw mut OUT_F64);
            o.clear();
            push_s(o, &v);
            o.push(ps.len() as f64);
            for (k, v) in &ps { push_s(o, k); push_s(o, v); }
            return 0;
        }
        2 => charset_label(st),
        3 => decode_charset(data, st),
        4 => guess_decode(data),
        5 => {
            let (cs, rest) = st.split_at(a);
            let (ty, rest) = rest.split_at(b);
            let (fmt, dsp) = rest.split_at(c);
            let t = decode_charset(data, cs);
            if !is(ty, "text/plain") || !eq_ascii_ci(fmt, "flowed") { t } else {
                let mut u = S::with_capacity(t.len());
                let mut i = 0;
                while i < t.len() { if t[i] == 13 && t.get(i + 1) == Some(&10) { u.push(10); i += 2; } else { u.push(t[i]); i += 1; } }
                decode_flowed(&u, eq_ascii_ci(dsp, "yes"))
            }
        }
        6 => { set_result(decode_qp(st, a != 0)); return 0; }
        7 => { set_result(decode_b64(st.iter().map(|&c| c as u32), st.len())); return 0; }
        8 => { set_result(decode_b64(data.iter().map(|&c| c as u32), data.len())); return 0; }
        9 => decode_flowed(st, a != 0),
        _ => return -1,
    };
    text_push_u16(&out);
    out.len() as i32
}}
