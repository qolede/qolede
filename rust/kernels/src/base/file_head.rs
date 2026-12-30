//! 【追加 0.10994】ファイルの属性の欄 (src/app/shell/file-info.ts の FileInfo) の形式ごとの頭の読みを移した所。
//! 0.10993 の TypeScript は tests/unit/ref/file-info-10994/file-info.ts。前の正規表現と同じ所で切る。
//! file_head(kind, p, n, mode) → JSON (欄の値。行の文と HTML は JS):
//!   0 DXF {bin, ver}・1 DWG {ver}・2 DWF {kind: "DWF"|"W2D"|null, ver}・3 DynaCAD {ver, title}・4 DGN {kind, unit}・5 SXF の HEADER {desc, lvl, fn}・
//!   6 Jw_cad {kind, ver}・7 PDF {ver}・8 画素の大きさ {w, h} (JPEG は {h, w}) か null (mode: 0 PNG・1 GIF・2 BMP・3 JPEG)。DXF の mode 1 は binaryDxfAcadVer

use crate::base::xml::{js_ws, json_str, trim};

fn u(s: &str) -> Vec<u16> { s.encode_utf16().collect() }   // &str を UTF-16 の列にする
fn latin1(b: &[u8], from: usize, len: usize) -> Vec<u16> { let e = b.len().min(from.saturating_add(len)); if from >= e { Vec::new() } else { b[from..e].iter().map(|&c| c as u16).collect() } }   // バイト列の一部を Latin-1 として UTF-16 にする
fn sjis16(b: &[u8]) -> Vec<u16> { crate::base::textdec::td(b, &u("shift_jis"), false).unwrap_or_default() }   // バイト列を Shift_JIS として UTF-16 にする (失敗したら空)
fn dig(c: u16) -> bool { (0x30..=0x39).contains(&c) }   // ASCII の数字か
fn lower(c: u16) -> u16 { if (0x41..=0x5A).contains(&c) { c + 32 } else { c } }   // ASCII の大文字を小文字にする
fn at_ci(s: &[u16], i: usize, w: &str) -> bool { let w = w.as_bytes(); i + w.len() <= s.len() && w.iter().enumerate().all(|(k, &c)| lower(s[i + k]) == lower(c as u16)) }   // s の位置 i が w (ASCII) と (大文字小文字を区別せず) 一致するか (0.14101: 位置ごとに w の写しを作らない)
fn at(s: &[u16], i: usize, w: &str) -> bool { let w = w.as_bytes(); i + w.len() <= s.len() && w.iter().enumerate().all(|(k, &c)| s[i + k] == c as u16) }   // s の位置 i が w (ASCII) と一致するか
fn ws(s: &[u16], mut i: usize) -> usize { while i < s.len() && js_ws(s[i]) { i += 1; } i }   // 位置 i から空白を読み飛ばした位置
fn jstr(o: &mut String, v: Option<&[u16]>) { match v { Some(v) => json_str(o, v), None => o.push_str("null") } }   // 文字か null を JSON で足す

/// binaryDxfAcadVer
fn bin_dxf_ver(b: &[u8]) -> Option<Vec<u16>> {
    let mut pos = 22usize;
    let mut saw = false;
    let mut i = 0;
    while i < 20 && pos + 2 <= b.len() {
        let code = b[pos] as u32 | (b[pos + 1] as u32) << 8;
        pos += 2;
        let mut s: Vec<u16> = Vec::new();
        while pos < b.len() && b[pos] != 0 { s.push(b[pos] as u16); pos += 1; }
        pos += 1;
        if saw && code == 1 { return if s.is_empty() { None } else { Some(s) }; }
        saw = code == 9 && s == u("$ACADVER");
        i += 1;
    }
    None
}
/// /\$ACADVER\s*[\r\n]+\s*1\s*[\r\n]+\s*(AC\d+)/ の最初の一致
fn ascii_dxf_ver(t: &[u16]) -> Option<Vec<u16>> {
    // 空白の並びに改行が 1 つ以上あれば \s*[\r\n]+\s* に合う
    let gap = |i: usize| -> Option<usize> { let e = ws(t, i); if t[i..e].iter().any(|&c| c == 0x0D || c == 0x0A) { Some(e) } else { None } };
    let key = u("$ACADVER");
    let mut i = 0;
    while i + key.len() <= t.len() {
        if t[i..i + key.len()] == key[..] {
            let r = (|| {
                let a = gap(i + key.len())?;
                if a >= t.len() || t[a] != 0x31 { return None; }
                let b = gap(a + 1)?;
                if !at(t, b, "AC") { return None; }
                let mut e = b + 2;
                while e < t.len() && dig(t[e]) { e += 1; }
                if e == b + 2 { return None; }
                Some(t[b..e].to_vec())
            })();
            if r.is_some() { return r; }
        }
        i += 1;
    }
    None
}

/// S = '((?:[^']|'')*)' を i (引用符) から。last は後ろに何も続かない (縮めて合わせられる)。→ (中身の終わり, 一致の終わり)
fn s_str(t: &[u16], i: usize, last: bool) -> Option<(usize, usize)> {
    if i >= t.len() || t[i] != 0x27 { return None; }
    let mut k = i + 1;
    let mut pairs: Vec<usize> = Vec::new();   // '' の始まり (縮めるときの候補)
    loop {
        if k >= t.len() { break; }
        if t[k] != 0x27 { k += 1; continue; }
        if k + 1 < t.len() && t[k + 1] == 0x27 { pairs.push(k); k += 2; continue; }
        return Some((k, k + 1));
    }
    // 終わりまで閉じない: 最後の '' の 1 つ目で閉じる (後ろに続くものがあれば、次の字が ' なので合わない)
    if last && let Some(&p) = pairs.last() { return Some((p, p + 1)); }
    None
}
/// L = \(((?:'[^']*'|[^)'])*)\) を i から → (中身の始め, 中身の終わり, 一致の終わり)
fn l_list(t: &[u16], i: usize) -> Option<(usize, usize, usize)> {
    if i >= t.len() || t[i] != 0x28 { return None; }
    let mut k = i + 1;
    while k < t.len() {
        if t[k] == 0x29 { return Some((i + 1, k, k + 1)); }
        if t[k] == 0x27 { let e = t[k + 1..].iter().position(|&c| c == 0x27)?; k = k + 1 + e + 1; } else { k += 1; }
    }
    None
}
fn step(s: &[u16]) -> Vec<u16> { crate::cad::sxf::p21_text::decode16(s, false, false) }   // STEP の文字の符号を元の文字に戻す
/// SXF の HEADER: FILE_DESCRIPTION・SXF の版・FILE_NAME
fn sxf_head(o: &mut String, t: &[u16]) {
    // FILE_DESCRIPTION\s*\(\s*\(\s*S
    let mut desc = None;
    for i in 0..t.len() {
        if !at_ci(t, i, "FILE_DESCRIPTION") { continue; }
        let r = (|| {
            let mut k = ws(t, i + 16);
            if k >= t.len() || t[k] != 0x28 { return None; }
            k = ws(t, k + 1);
            if k >= t.len() || t[k] != 0x28 { return None; }
            k = ws(t, k + 1);
            s_str(t, k, true).map(|(e, _)| step(&t[k + 1..e]))
        })();
        if r.is_some() { desc = r; break; }
    }
    // SXF\s*(?:Ver\.?\s*)?([0-9]+\.[0-9]+)
    let mut lvl = None;
    let num = |k: usize| -> Option<usize> {
        let mut e = k; while e < t.len() && dig(t[e]) { e += 1; }
        if e == k || e >= t.len() || t[e] != 0x2E { return None; }
        let f = e + 1; let mut g = f; while g < t.len() && dig(t[g]) { g += 1; }
        if g == f { None } else { Some(g) }
    };
    for i in 0..t.len() {
        if !at_ci(t, i, "SXF") { continue; }
        let k = ws(t, i + 3);
        let mut cands: Vec<usize> = Vec::new();
        if at_ci(t, k, "Ver") {
            if k + 3 < t.len() && t[k + 3] == 0x2E { cands.push(ws(t, k + 4)); }
            cands.push(ws(t, k + 3));
        }
        cands.push(k);
        if let Some((s, e)) = cands.into_iter().find_map(|s| num(s).map(|e| (s, e))) { lvl = Some(t[s..e].to_vec()); break; }
    }
    // FILE_NAME\s*\(\s*S\s*,\s*S\s*,\s*L\s*,\s*L\s*,\s*S\s*,\s*S
    let mut fname: Option<[Vec<u16>; 4]> = None;
    for i in 0..t.len() {
        if !at_ci(t, i, "FILE_NAME") { continue; }
        let r = (|| {
            let mut k = ws(t, i + 9);
            if k >= t.len() || t[k] != 0x28 { return None; }
            k = ws(t, k + 1);
            let comma = |k: usize| -> Option<usize> { let k = ws(t, k); if k < t.len() && t[k] == 0x2C { Some(ws(t, k + 1)) } else { None } };
            let (e1, n1) = s_str(t, k, false)?; let a1 = &t[k + 1..e1]; let k2 = comma(n1)?;
            let (e2, n2) = s_str(t, k2, false)?; let a2 = &t[k2 + 1..e2]; let k3 = comma(n2)?;
            let (_, _, n3) = l_list(t, k3)?; let k4 = comma(n3)?;
            let (_, _, n4) = l_list(t, k4)?; let k5 = comma(n4)?;
            let (e5, n5) = s_str(t, k5, false)?; let a5 = &t[k5 + 1..e5]; let k6 = comma(n5)?;
            let (e6, _) = s_str(t, k6, true)?; let a6 = &t[k6 + 1..e6];
            Some([step(a1), step(a2), step(a5), step(a6)])
        })();
        if r.is_some() { fname = r; break; }
    }
    o.push_str("{\"desc\":"); jstr(o, desc.as_deref());
    o.push_str(",\"lvl\":"); jstr(o, lvl.as_deref());
    o.push_str(",\"fn\":");
    match fname { Some(f) => { o.push('['); for (i, x) in f.iter().enumerate() { if i > 0 { o.push(','); } json_str(o, x); } o.push(']'); } None => o.push_str("null") }
    o.push('}');
}

/// 画素の大きさ (FileInfo._readPixelSize の PNG・GIF・BMP・JPEG)
fn pixel_size(b: &[u8], mode: u32) -> Option<(f64, f64)> {
    let be32 = |i: usize| u32::from_be_bytes([b[i], b[i + 1], b[i + 2], b[i + 3]]) as f64;
    match mode {
        0 => { if b.len() < 24 { None } else { Some((be32(16), be32(20))) } }
        1 => { if b.len() < 10 { None } else { Some(((b[6] as u32 | (b[7] as u32) << 8) as f64, (b[8] as u32 | (b[9] as u32) << 8) as f64)) } }
        2 => {
            if b.len() < 26 { return None; }
            let i32le = |i: usize| i32::from_le_bytes([b[i], b[i + 1], b[i + 2], b[i + 3]]) as f64;
            Some((i32le(18), i32le(22).abs()))
        }
        _ => {
            if b.len() < 4 || b[0] != 0xFF || b[1] != 0xD8 { return None; }
            let mut off = 2usize;
            while off + 9 < b.len() {
                if b[off] != 0xFF { off += 1; continue; }
                let m = b[off + 1];
                if m == 0xFF { off += 1; continue; }
                if m == 0xD8 || m == 0x01 || (0xD0..=0xD7).contains(&m) { off += 2; continue; }
                if m == 0xDA { break; }
                let size = (b[off + 2] as usize) << 8 | b[off + 3] as usize;
                if size < 2 { break; }
                if (0xC0..=0xCF).contains(&m) && m != 0xC4 && m != 0xC8 && m != 0xCC {
                    let h = ((b[off + 5] as u32) << 8 | b[off + 6] as u32) as f64;
                    let w = ((b[off + 7] as u32) << 8 | b[off + 8] as u32) as f64;
                    return Some((w, h));
                }
                off += 2 + size;
            }
            None
        }
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn file_head(kind: u32, p: *const u8, n: usize, mode: u32) { unsafe {   // ファイルの頭 (kind の形式) を読んで見出しの情報を結果に出す
    let b: &[u8] = if n == 0 { &[] } else { std::slice::from_raw_parts(p, n) };
    let mut o = String::new();
    match kind {
        0 => {
            let bin = latin1(b, 0, 18) == u("AutoCAD Binary DXF");
            let ver = if bin || mode == 1 { bin_dxf_ver(b) } else { ascii_dxf_ver(&sjis16(b)) };   // mode 1 = binaryDxfAcadVer (印を見ずにバイナリとして辿る)
            o.push_str(if bin { "{\"bin\":true,\"ver\":" } else { "{\"bin\":false,\"ver\":" }); jstr(&mut o, ver.as_deref()); o.push('}');
        }
        1 => {
            let v = latin1(b, 0, 6);
            let v = match v.iter().position(|&c| c == 0) { Some(k) => &v[..k], None => &v[..] };
            o.push_str("{\"ver\":"); json_str(&mut o, v); o.push('}');
        }
        2 => {
            // ^\((DWF|W2D) V(\d\d\.\d\d)
            let s = latin1(b, 0, 12);
            let k = if at(&s, 0, "(DWF V") { Some("DWF") } else if at(&s, 0, "(W2D V") { Some("W2D") } else { None };
            let ok = k.is_some() && s.len() >= 11 && dig(s[6]) && dig(s[7]) && s[8] == 0x2E && dig(s[9]) && dig(s[10]);
            o.push_str("{\"kind\":");
            if ok { json_str(&mut o, &u(k.unwrap())); o.push_str(",\"ver\":"); json_str(&mut o, &s[6..11]); } else { o.push_str("null,\"ver\":null"); }
            o.push('}');
        }
        3 => {
            let s = latin1(b, 0, 12);
            let ver = if at(&s, 0, "DynaCAD") { let mut e = 7; while e < s.len() && dig(s[e]) { e += 1; } if e > 7 { Some(s[7..e].to_vec()) } else { None } } else { None };
            let mut title: Vec<u16> = Vec::new();
            if let Some(eof) = b.iter().position(|&c| c == 0x1A)
                && eof > 0 && eof < 64 {
                    let mut e = eof + 6;
                    while e < b.len() && e < eof + 262 && b[e] != 0 { e += 1; }
                    let st = (eof + 6).min(b.len());
                    let e = e.max(st).min(b.len());
                    title = trim(&sjis16(&b[st..e])).to_vec();
                }
            o.push_str("{\"ver\":"); jstr(&mut o, ver.as_deref()); o.push_str(",\"title\":"); json_str(&mut o, &title); o.push('}');
        }
        4 => {
            let k = if b.len() >= 4 && (b[0] == 0x08 || b[0] == 0xC8) && b[1] == 0x09 && b[2] == 0xFE && b[3] == 0x02 { if b[0] == 0x08 { "V7 2D" } else { "V7 3D (XY へ投影して表示)" } }
                else if b.len() >= 4 && b[0] == 0xD0 && b[1] == 0xCF && b[2] == 0x11 && b[3] == 0xE0 { "V8" } else { "不明" };
            let mut unit: Vec<u16> = Vec::new();
            if k.starts_with("V7") && b.len() >= 1122 {
                let s: Vec<u16> = latin1(b, 1120, 2).into_iter().filter(|&c| (0x20..=0x7E).contains(&c)).collect();
                unit = trim(&s).to_vec();
            }
            o.push_str("{\"kind\":"); json_str(&mut o, &u(k)); o.push_str(",\"unit\":"); json_str(&mut o, &unit); o.push('}');
        }
        5 => sxf_head(&mut o, &sjis16(b)),
        6 => {
            let sig = latin1(b, 0, 8);
            let kind = if latin1(b, 0, 13) == u("jw_cad(c)data") { "jwc" } else if latin1(b, 0, 12) == u("jw_cad(c)sym") { "jwk" } else if sig == u("JwsData.") { "jws" } else { "jww" };
            let le32 = |i: usize| u32::from_le_bytes([b[i], b[i + 1], b[i + 2], b[i + 3]]) as f64;
            let ver = if sig == u("JwsData.") && b.len() >= 204 { Some(le32(200)) } else if (sig == u("JwwData.") || sig == u("JwcData.")) && b.len() >= 12 { Some(le32(8)) } else { None };
            o.push_str("{\"kind\":\""); o.push_str(kind); o.push_str("\",\"ver\":");
            match ver { Some(v) => crate::base::jsutil::json_num_push(&mut o, v), None => o.push_str("null") }
            o.push('}');
        }
        7 => {
            // %PDF-([0-9.]+) (先頭 16 バイトの中)
            let s = latin1(b, 0, 16);
            let mut ver = None;
            for i in 0..s.len() {
                if at(&s, i, "%PDF-") { let a = i + 5; let mut e = a; while e < s.len() && (dig(s[e]) || s[e] == 0x2E) { e += 1; } if e > a { ver = Some(s[a..e].to_vec()); break; } }
            }
            o.push_str("{\"ver\":"); jstr(&mut o, ver.as_deref()); o.push('}');
        }
        _ => match pixel_size(b, mode) {
            Some((w, h)) => {
                // JPEG は前の TS と同じく {h, w} の順
                let (k1, v1, k2, v2) = if mode == 3 { ("{\"h\":", h, ",\"w\":", w) } else { ("{\"w\":", w, ",\"h\":", h) };
                o.push_str(k1); crate::base::jsutil::json_num_push(&mut o, v1); o.push_str(k2); crate::base::jsutil::json_num_push(&mut o, v2); o.push('}');
            }
            None => o.push_str("null"),
        },
    }
    crate::set_result(o.into_bytes());
}}
