// 【追加 0.11945】P21 (STEP)・SFC の値の文字の読み方 (0.11944 までは src/cad-engine/p21-text.ts と、sxf_ap202.rs・sxf_feat.rs の写し 2 つ)。
//   \X2\ などの符号を戻す・引用符を外す・引数の並びを分ける。文字は UTF-16 の単位で読み書きする (対になっていないサロゲートも変えない)
//   凍結した前の TypeScript は tests/unit/ref/cad-11944/p21-text.ts、比べる試験は tests/unit/wasm-kernels-11945.test.ts
use crate::base::jsutil::js_ws;

pub(crate) type U16s = Vec<u16>;   // UTF-16 の文字
pub(crate) fn is_ws16(c: u16) -> bool { char::from_u32(c as u32).is_some_and(js_ws) }   // JS の空白文字 (trim が除くもの) か
pub(crate) fn trim16(s: &[u16]) -> &[u16] {   // UTF-16 の列の前後の空白を除く (JS の trim)
    let (mut a, mut b) = (0, s.len());
    while a < b && is_ws16(s[a]) { a += 1; }
    while b > a && is_ws16(s[b - 1]) { b -= 1; }
    &s[a..b]
}
/// 前後の空白と、両端の ' を外す
pub(crate) fn strip_quotes16(s: &[u16]) -> &[u16] { let t = trim16(s); if t.len() >= 2 && t[0] == 39 && t[t.len() - 1] == 39 { &t[1..t.len() - 1] } else { t } }
pub(crate) fn starts16(s: &[u16], i: usize, p: &[u8]) -> bool { i <= s.len() && s.len() - i >= p.len() && s[i..i + p.len()].iter().zip(p).all(|(a, b)| *a == *b as u16) }   // s の位置 i から ASCII の p で始まるか
pub(crate) fn index16(s: &[u16], from: usize, p: &[u8]) -> Option<usize> { (from..s.len()).find(|&i| starts16(s, i, p)) }   // 位置 from 以降で p が最初に現れる位置
/// \P?\ で選ばれた文字の表 (ISO 8859-page。1 は Latin-1) の code (0x80〜0xFF) の文字
fn iso8859(page: u16, code: u16) -> u16 {
    use encoding_rs as e;
    let enc = match page { 2 => e::ISO_8859_2, 3 => e::ISO_8859_3, 4 => e::ISO_8859_4, 5 => e::ISO_8859_5, 6 => e::ISO_8859_6, 7 => e::ISO_8859_7, 8 => e::ISO_8859_8,
        9 => e::WINDOWS_1254, _ => return code };   // 8859-9 の 0xA0〜0xFF は Windows-1254 と同じ
    enc.decode_without_bom_handling(&[code as u8]).0.encode_utf16().next().unwrap_or(code)
}
fn hex_of(s: &[u16]) -> Option<u32> { let mut v = 0u32; for &c in s { v = v * 16 + char::from_u32(c as u32)?.to_digit(16)?; } Some(v) }   // 16 進の数。違う字があれば None
/// STEP の文字の符号 (\X\・\X2\・\X4\・\S\・'' など) を元の文字に戻す。
/// 【変更 0.1152】iso は P21 (ISO 10303-21 の 7.3.3) の文字だけの符号も戻す: \\ は \ 1 字、\S\c は c の文字の番号 + 128、\PA\〜\PI\ は文字の表の切り替え
///   (\\PA\\ = ISO 8859-1、\\PB\\ = 8859-2 … \\PI\\ = 8859-9。文字列の中で後ろの \\S\\ に効き、印は消す)。【変更 0.2321】bs は SFC (仕様書 SFC 編 1-1(3)) の \\ だけを \ に戻す
pub(crate) fn decode16(s0: &[u16], iso: bool, bs: bool) -> U16s {
    if s0.is_empty() || (!s0.contains(&92) && !s0.windows(2).any(|w| w == [39, 39])) { return s0.to_vec(); }
    let mut s = s0;
    let mut sb: U16s = Vec::with_capacity(s.len());
    let mut i = 0;
    let mut page = 1u16;   // \S\ の文字の表 (ISO 8859 の番号)
    while i < s.len() {
        if i == 0 && starts16(s, 0, b"\\'") && s.len() >= 4 && s[s.len() - 2] == 92 && s[s.len() - 1] == 39 { s = &s[2..s.len() - 2]; continue; }
        if (iso || bs) && starts16(s, i, b"\\\\") { sb.push(92); i += 2; continue; }
        if iso && starts16(s, i, b"\\S\\") && i + 3 < s.len() { sb.push(iso8859(page, (s[i + 3] & 0x7f) + 0x80)); i += 4; continue; }
        if iso && i + 4 <= s.len() && s[i] == 92 && s[i + 1] == 80 && (65..=73).contains(&s[i + 2]) && s[i + 3] == 92 { page = s[i + 2] - 64; i += 4; continue; }
        let wide = if starts16(s, i, b"\\X2\\") { 4 } else if starts16(s, i, b"\\X4\\") { 8 } else { 0 };   // 1 文字の 16 進の桁数
        if wide > 0 {
            let Some(end) = index16(s, i + 4, b"\\X0\\") else { sb.extend_from_slice(&s[i..]); break };
            for hx in s[i + 4..end].chunks_exact(wide) {   // 16 進でない値は文字として残す
                match hex_of(hx) {
                    Some(cp) if (0x10000..=0x10FFFF).contains(&cp) => { let c = cp - 0x10000; sb.push(0xD800 + (c >> 10) as u16); sb.push(0xDC00 + (c & 0x3ff) as u16); }
                    Some(cp) if cp < 0x10000 => sb.push(cp as u16),
                    _ => sb.extend_from_slice(hx),
                }
            }
            i = end + 4;
        } else if starts16(s, i, b"\\X\\") && i + 5 <= s.len() && hex_of(&s[i + 3..i + 5]).is_some() {
            sb.push(hex_of(&s[i + 3..i + 5]).unwrap() as u16);
            i += 5;
        } else {
            if s[i] == 39 && s.get(i + 1) == Some(&39) { i += 1; }   // '' は ' に
            sb.push(s[i]);
            i += 1;
        }
    }
    sb
}
/// 引数の並びを、括弧の深さ 0 の「,」で分ける (/* */ の注釈は飛ばす)。sxf は SXF の \'…\' で囲む文字 (SFC のフィーチャコメントと P21 の SXF 構造化の注釈)
fn params16(s: &[u16], sxf: bool) -> Vec<U16s> {
    let n = s.len();
    let mut out: Vec<U16s> = Vec::new();
    let mut cur: U16s = Vec::new();
    let (mut depth, mut in_str, mut sxf_str, mut i) = (0i32, false, false, 0);
    let at = |i: usize| s.get(i).copied().unwrap_or(0);
    while i < n {
        let c = s[i];
        if c == 47 && !in_str && at(i + 1) == 42
            && let Some(end) = index16(s, i + 2, b"*/") { i = end + 2; continue; }
        if c == 92 && sxf && at(i + 1) == 39 {
            // \' で始めた文字は、\' の後に空白と「,」か「)」(または終わり) が続くときだけ閉じる (0.2321)
            if in_str && sxf_str {
                let mut j = i + 2;
                while j < n && matches!(s[j], 32 | 9 | 13 | 10) { j += 1; }
                if j < n && s[j] != 44 && s[j] != 41 { cur.extend([92, 39]); i += 2; continue; }
            }
            in_str = !in_str;
            sxf_str = in_str;
            cur.push(39);   // \' を ' に
            i += 2;
            continue;
        }
        if c == 39 && !sxf_str {   // \'…\' の中の素の ' は文字 (分・フィートの印など)
            if at(i + 1) == 39 {   // 文字の中の '' は ' に (外の '' はそのまま)
                cur.push(39);
                if !in_str { cur.push(39); }
                i += 2;
                continue;
            }
            in_str = !in_str;
        } else if !in_str {
            if c == 40 { depth += 1; }
            else if c == 41 { depth -= 1; if depth < 0 { break; } }
            else if c == 44 && depth == 0 { out.push(trim16(&cur).to_vec()); cur.clear(); i += 1; continue; }
        }
        cur.push(c);
        i += 1;
    }
    let t = trim16(&cur);
    if !t.is_empty() { out.push(t.to_vec()); }
    out
}

pub(crate) unsafe fn units<'a>(p: *const u16, n: usize) -> &'a [u16] { unsafe { if n == 0 { &[] } else { std::slice::from_raw_parts(p, n) } }}   // JS が置いた UTF-16 の並び
/// 文字の符号を戻して OUT_TEXT に。flags: 1 = iso、2 = bs
#[unsafe(no_mangle)]
pub unsafe extern "C" fn p21_decode(p: *const u16, n: usize, flags: u32) { unsafe { crate::text_clear(); crate::text_push_u16(&decode16(units(p, n), flags & 1 != 0, flags & 2 != 0)); }}
/// 引数の並びを分けて OUT_TEXT に続けて置き、それぞれの長さを OUT_I32 に
#[unsafe(no_mangle)]
pub unsafe extern "C" fn p21_params(p: *const u16, n: usize, sxf: u32) { unsafe {
    crate::text_clear();
    let o = &mut *(&raw mut crate::OUT_I32);
    o.clear();
    for q in params16(units(p, n), sxf != 0) { o.push(q.len() as i32); crate::text_push_u16(&q); }
}}
