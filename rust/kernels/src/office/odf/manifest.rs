//! 【追加 0.10993】合言葉つきの OpenDocument の META-INF/manifest.xml の読み (src/office-core/odf-crypt.ts の parseOdfManifest と
//! stripEncryption から移した。0.10992 の TypeScript は tests/unit/ref/odf-10993/odf-crypt.ts)。暗号を解く所 (WebCrypto) は JS のまま。
//!
//! XML は xml.rs で読む (DOMParser を使わない)。base64 は JS の atob と同じ決まり (空白を除き、4 の倍数なら終わりの = を 2 つまで落とす)。

use crate::base::jsutil::json_num_push;
use crate::base::xml::{self, js_number, js_ws, json_str, Child, Doc};

fn u(s: &str) -> Vec<u16> { s.encode_utf16().collect() }   // 文字列を UTF-16 にする
fn lname(q: &[u16]) -> &[u16] { match q.iter().rposition(|&c| c == 0x3A) { Some(i) => &q[i + 1..], None => q } }   // 名前空間の接頭辞 (: まで) を除いた名前
fn is(q: &[u16], n: &str) -> bool { xml::eq(lname(q), n) }   // 接頭辞を除いた名前が n か

/// atob と同じ決まりの base64 (読めなければ None)
pub(crate) fn b64(s: &[u16]) -> Option<Vec<u8>> {
    let mut c: Vec<u16> = s.iter().copied().filter(|&x| !js_ws(x)).collect();
    if c.len().is_multiple_of(4) { for _ in 0..2 { if c.last() == Some(&0x3D) { c.pop(); } } }
    if c.len() % 4 == 1 { return None; }
    let val = |x: u16| -> Option<u32> {
        Some(match x { 0x41..=0x5A => x - 0x41, 0x61..=0x7A => x - 0x61 + 26, 0x30..=0x39 => x - 0x30 + 52, 0x2B => 62, 0x2F => 63, _ => return None } as u32)
    };
    let mut out = Vec::with_capacity(c.len() * 3 / 4);
    let mut acc = 0u32; let mut bits = 0u32;
    for &x in &c {
        acc = (acc << 6) | val(x)?;
        bits += 6;
        if bits >= 8 { bits -= 8; out.push((acc >> bits) as u8); acc &= (1 << bits) - 1; }
    }
    Some(out)
}

fn preorder(d: &Doc) -> Vec<usize> {   // 要素を文書の順 (親が先) に並べた番号の並び
    let mut out = Vec::new();
    let Some(r) = d.root else { return out };
    let mut st = vec![r];
    while let Some(e) = st.pop() {
        out.push(e);
        for c in d.els[e].kids.iter().rev() { if let Child::E(k) = c { st.push(*k); } }
    }
    out
}

/// parseOdfManifest → JSON: {"err":1} (根から壊れた) か null か {"entries":[…],"whole":…}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn odf_manifest(t: *const u16, n: usize) { unsafe {
    let s: &[u16] = if n == 0 { &[] } else { std::slice::from_raw_parts(t, n) };
    let mut o = String::new();
    let d = xml::parse(s);
    if d.root.is_none_or(|r| xml::eq(&d.els[r].local, "html") || xml::eq(&d.els[r].local, "parsererror")) { crate::set_result(b"{\"err\":1}".to_vec()); return; }
    let at = |e: Option<usize>, name: &str| -> Option<&[u16]> { d.els[e?].attrs.iter().find(|a| is(&a.qname, name)).map(|a| &a.value[..]) };
    let child = |e: usize, name: &str| -> Option<usize> { d.els[e].kids.iter().find_map(|c| match c { Child::E(k) if is(&d.els[*k].local, name) => Some(*k), _ => None }) };
    let num = |v: Option<&[u16]>| -> f64 { match v { Some(v) => js_number(v), None => 0.0 } };
    let or = |x: f64, d: f64| if x == 0.0 || x.is_nan() { d } else { x };
    let mut n_ent = 0;
    let mut whole = false;
    o.push_str("{\"entries\":[");
    let bytes = |o: &mut String, v: Option<&[u16]>| {
        let b = match v { Some(v) if !v.is_empty() => b64(v).unwrap_or_default(), _ => Vec::new() };
        o.push('[');
        for (i, x) in b.iter().enumerate() { if i > 0 { o.push(','); } o.push_str(&x.to_string()); }
        o.push(']');
    };
    let numj = |o: &mut String, x: f64| { if x.is_infinite() { o.push_str(if x > 0.0 { "1e999" } else { "-1e999" }); } else { json_num_push(o, x); } };
    for fe in preorder(&d) {
        if !is(&d.els[fe].local, "file-entry") { continue; }
        let Some(ed) = child(fe, "encryption-data") else { continue };
        let (al, kd, sk) = (child(ed, "algorithm"), child(ed, "key-derivation"), child(ed, "start-key-generation"));
        let kdf: Vec<u16> = at(kd, "key-derivation-name").unwrap_or(&[]).to_vec();
        let ci_end = |v: &[u16], w: &str| v.len() >= w.len() && v[v.len() - w.len()..].iter().zip(w.bytes()).all(|(&a, b)| (if (0x41..=0x5A).contains(&a) { a + 32 } else { a }) == b as u16);
        let ci_has = |v: &[u16], w: &str| v.len() >= w.len() && (0..=v.len() - w.len()).any(|i| ci_end(&v[..i + w.len()], w));
        let argon = ci_end(&kdf, "argon2id");
        let start_key: Vec<u16> = if sk.is_some() { at(sk, "start-key-generation-name").unwrap_or(&[]).to_vec() } else { u("SHA1") };
        // full-path の先頭の / を落とす
        let fp = at(Some(fe), "full-path").unwrap_or(&[]);
        let k0 = fp.iter().position(|&c| c != 0x2F).unwrap_or(fp.len());
        let path = &fp[k0..];
        if xml::eq(path, "encrypted-package") { whole = true; }
        if n_ent > 0 { o.push(','); }
        n_ent += 1;
        o.push_str("{\"path\":"); json_str(&mut o, path);
        o.push_str(",\"size\":"); numj(&mut o, or(num(at(Some(fe), "size")), 0.0));
        o.push_str(",\"checksumType\":"); json_str(&mut o, at(Some(ed), "checksum-type").unwrap_or(&[]));
        o.push_str(",\"checksum\":");
        match at(Some(ed), "checksum") { Some(v) if !v.is_empty() => bytes(&mut o, Some(v)), _ => o.push_str("null") }
        o.push_str(",\"algorithm\":"); json_str(&mut o, at(al, "algorithm-name").unwrap_or(&[]));
        o.push_str(",\"iv\":"); bytes(&mut o, at(al, "initialisation-vector"));
        o.push_str(",\"kdf\":"); json_str(&mut o, &kdf);
        o.push_str(",\"salt\":"); bytes(&mut o, at(kd, "salt"));
        o.push_str(",\"iterations\":"); numj(&mut o, or(num(at(kd, "iteration-count")), 0.0));
        o.push_str(",\"keySize\":"); numj(&mut o, or(num(at(kd, "key-size")), 16.0));
        o.push_str(",\"argon2\":");
        if argon {
            o.push_str("{\"iterations\":"); numj(&mut o, or(num(at(kd, "argon2-iterations")), 0.0));
            o.push_str(",\"memoryKiB\":"); numj(&mut o, or(num(at(kd, "argon2-memory")), 0.0));
            o.push_str(",\"lanes\":"); numj(&mut o, or(num(at(kd, "argon2-lanes")), 0.0)); o.push('}');
        } else { o.push_str("null"); }
        o.push_str(",\"startKey\":"); json_str(&mut o, &start_key);
        o.push_str(",\"startKeySize\":");
        let sks = if sk.is_some() { or(num(at(sk, "key-size")), if ci_has(&start_key, "sha256") { 32.0 } else { 20.0 }) } else { 20.0 };
        numj(&mut o, sks);
        o.push('}');
    }
    if n_ent == 0 { crate::set_result(b"null".to_vec()); return; }
    o.push_str("],\"whole\":"); o.push_str(if whole { "true" } else { "false" }); o.push('}');
    crate::set_result(o.into_bytes());
}}

fn name_ch(c: u16) -> bool { (0x30..=0x39).contains(&c) || (0x41..=0x5A).contains(&c) || (0x61..=0x7A).contains(&c) || c == 0x5F || c == 0x2E || c == 0x2D }   // 名前に使える文字か (英数字・_・.・-)
fn word(c: u16) -> bool { (0x30..=0x39).contains(&c) || (0x41..=0x5A).contains(&c) || (0x61..=0x7A).contains(&c) || c == 0x5F }   // 単語の文字か (英数字・_)
fn at_w(s: &[u16], i: usize, w: &[u16]) -> bool { i + w.len() <= s.len() && s[i..i + w.len()] == *w }   // 位置 i に並び w があるか
/// 位置 i の「<」から ([\w.-]+:)?encryption-data\b を読む候補 (接頭辞つき → 無し の順): (接頭辞の終わり, 名前の終わり)
fn ed_open(s: &[u16], i: usize, key: &[u16]) -> Vec<(usize, usize)> {
    let a = i + 1;
    let mut k = a;
    while k < s.len() && name_ch(s[k]) { k += 1; }
    let mut pes = Vec::new();
    if k > a && k < s.len() && s[k] == 0x3A { pes.push(k + 1); }
    pes.push(a);
    pes.into_iter().filter_map(|pe| {
        if !at_w(s, pe, key) { return None; }
        let e = pe + key.len();
        if e < s.len() && word(s[e]) { return None; }
        Some((pe, e))
    }).collect()
}
/// stripEncryption: manifest から encryption-data の要素を外す (前の正規表現 2 つと同じ所)
pub(crate) fn strip(s: &[u16]) -> Vec<u16> {
    let key = u("encryption-data");
    // 1: <(p:)?encryption-data\b[\s\S]*?</\1?encryption-data\s*>
    let mut o: Vec<u16> = Vec::with_capacity(s.len());
    let mut i = 0;
    while i < s.len() {
        if s[i] == 0x3C {
            let mut hit = None;
            for (pe, e) in ed_open(s, i, &key) {
                let pre = &s[i + 1..pe];
                // 閉じ: </ (pre)? encryption-data \s* >
                let mut j = e;
                let mut end = None;
                while j + 2 <= s.len() {
                    if s[j] == 0x3C && s[j + 1] == 0x2F {
                        let mut q = j + 2;
                        let mut ok = false;
                        for p in [pre, &[][..]] {
                            let mut c = q;
                            if !at_w(s, c, p) { continue; }
                            c += p.len();
                            if !at_w(s, c, &key) { continue; }
                            c += key.len();
                            while c < s.len() && js_ws(s[c]) { c += 1; }
                            if c < s.len() && s[c] == 0x3E { q = c + 1; ok = true; break; }
                        }
                        if ok { end = Some(q); break; }
                    }
                    j += 1;
                }
                if end.is_some() { hit = end; break; }
            }
            if let Some(end) = hit { i = end; continue; }
        }
        o.push(s[i]);
        i += 1;
    }
    // 2: <(p:)?encryption-data\b[^>]*/>
    let s = o;
    let mut o: Vec<u16> = Vec::with_capacity(s.len());
    let mut i = 0;
    while i < s.len() {
        if s[i] == 0x3C {
            let mut hit = None;
            for (_, e) in ed_open(&s, i, &key) {
                if let Some(g) = s[e..].iter().position(|&c| c == 0x3E) {
                    let g = e + g;
                    if g > e && s[g - 1] == 0x2F { hit = Some(g + 1); break; }
                }
            }
            if let Some(end) = hit { i = end; continue; }
        }
        o.push(s[i]);
        i += 1;
    }
    o
}
/// stripEncryption → RESULT (UTF-16LE)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn odf_manifest_strip(t: *const u16, n: usize) { unsafe {
    let s: &[u16] = if n == 0 { &[] } else { std::slice::from_raw_parts(t, n) };
    let r = strip(s);
    let mut b = Vec::with_capacity(r.len() * 2);
    for c in r { b.extend_from_slice(&c.to_le_bytes()); }
    crate::set_result(b);
}}
