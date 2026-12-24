// 【追加 0.9974】SVG・SVGZ の文字を見る所 (src/app/formats/image/svgz.ts の Svgz.looksSvg と SvgParse.skimText)。
// 0.9973 までの TypeScript (tests/unit/ref/svgz-ts.ts に凍結) の正規表現をそのまま写した:
//   looksSvg: 先頭 64 KB を BOM に合わせて字にし (JS の TextDecoder を呼ぶ)、/<svg[\s>:]/i か、/<(接頭辞):svg[\s>/]/ の接頭辞が
//     SVG の名前空間 (xmlns:接頭辞 = "http://www.w3.org/2000/svg") に結び付いているか。
//   skimText: /([\w:.-]+)(\s*=\s*)(["'])([^"'<>&\0-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff\ufffe\uffff]{N,})\3/g を左から順に探し、
//     名前空間の宣言 (xmlns…) は残し、…href は data: なら「data:,」に (ほかは残す)、ほかの値は空にする。
// skimText の文字は JS が TextEncoder.encodeInto で UTF-8 にして置き (対になっていないサロゲートがある文字だけは UTF-16 のまま)、
// 値の位置は JS の文字列の UTF-16 の単位で返す (JS はその位置で切ってつなぐだけ)。
use std::vec::Vec;
use crate::mime::{js_space, td};
use crate::{bytes, OUT_I32};

/// 文字の並び (UTF-8 のバイトか UTF-16 の単位) の位置 i の字・次の位置・UTF-16 の単位の数
trait Src {
    fn len(&self) -> usize;   // 並びの長さ
    fn at(&self, i: usize) -> (u32, usize, usize);   // 位置 i の (字, 次の位置, UTF-16 の単位の数)
}
struct U8<'a>(&'a [u8]);   // UTF-8 のバイト列を字の並びとして読む形
impl Src for U8<'_> {
    fn len(&self) -> usize { self.0.len() }   // バイトの数
    #[inline] fn at(&self, i: usize) -> (u32, usize, usize) {
        let b = self.0; let x = b[i] as u32;
        if x < 0x80 { (x, i + 1, 1) }
        else if x < 0xE0 { (((x & 0x1F) << 6) | (b[i + 1] as u32 & 0x3F), i + 2, 1) }
        else if x < 0xF0 { (((x & 0xF) << 12) | ((b[i + 1] as u32 & 0x3F) << 6) | (b[i + 2] as u32 & 0x3F), i + 3, 1) }
        else { (((x & 7) << 18) | ((b[i + 1] as u32 & 0x3F) << 12) | ((b[i + 2] as u32 & 0x3F) << 6) | (b[i + 3] as u32 & 0x3F), i + 4, 2) }
    }
}
/// UTF-16 は単位ごと (サロゲートは対でも 1 つずつ。どちらも値の字・名前・空白に入らないので、対の字と同じ扱いになる)
struct U16<'a>(&'a [u16]);
impl Src for U16<'_> {
    fn len(&self) -> usize { self.0.len() }   // UTF-16 の単位の数
    #[inline] fn at(&self, i: usize) -> (u32, usize, usize) { (self.0[i] as u32, i + 1, 1) }
}
#[inline] fn name_ch(c: u32) -> bool { c < 0x80 && ((c as u8).is_ascii_alphanumeric() || matches!(c as u8, b'_' | b':' | b'.' | b'-')) }
#[inline] fn space(c: u32) -> bool { c < 0x10000 && js_space(c as u16) }
#[inline] fn value_ch(c: u32) -> bool {
    !(matches!(c, 0x22 | 0x27 | 0x3C | 0x3E | 0x26 | 0..=8 | 0x0B | 0x0C | 0x0E..=0x1F | 0xD800..=0xDFFF | 0xFFFE | 0xFFFF) || c >= 0x10000)
}

fn skim<T: Src>(s: &T, min: usize, out: &mut Vec<i32>) -> usize {   // 属性 名前="値" を頭から探し、値の範囲 (min 文字以上、xmlns 以外) を out に入れて個数を返す
    let n = s.len();
    let (mut i, mut u) = (0usize, 0usize);
    let mut count = 0;
    let mut name: Vec<u8> = Vec::new();
    while i < n {
        let (c, ni, nu) = s.at(i);
        if !name_ch(c) { i = ni; u += nu; continue; }
        // 名前 (いちばん長く。後ろは \s*= でなければならず、名前の字は空白・= でないので短くしても合わない)
        name.clear();
        let (mut q, mut qu) = (i, u);
        while q < n { let (c, nq, nu) = s.at(q); if !name_ch(c) { break; } name.push(c as u8); q = nq; qu += nu; }
        let ok = (|| -> Option<(usize, usize, usize, usize, u32)> {
            let (mut j, mut ju) = (q, qu);
            while j < n { let (c, nj, nu) = s.at(j); if !space(c) { break; } j = nj; ju += nu; }
            if j >= n || s.at(j).0 != 0x3D { return None; }
            let (_, nj, nu) = s.at(j); j = nj; ju += nu;
            while j < n { let (c, nj, nu) = s.at(j); if !space(c) { break; } j = nj; ju += nu; }
            if j >= n { return None; }
            let (qc, nj, nu) = s.at(j);
            if qc != 0x22 && qc != 0x27 { return None; }
            j = nj; ju += nu;
            let (vs, vsu) = (j, ju);
            let mut len = 0;
            while j < n { let (c, nj, nu) = s.at(j); if !value_ch(c) { break; } j = nj; ju += nu; len += 1; }
            if len < min || j >= n || s.at(j).0 != qc { return None; }
            Some((vs, vsu, j, ju, qc))
        })();
        match ok {
            None => { i = q; u = qu; }   // この名前からは合わない (名前の中の後ろの位置からも同じ)。次の字から
            Some((vs, vsu, ve, veu, _)) => {
                if !name.starts_with(b"xmlns") {
                    let href = name.len() >= 4 && name[name.len() - 4..].eq_ignore_ascii_case(b"href");
                    if !href { out.extend_from_slice(&[vsu as i32, veu as i32, 0]); count += 1; }
                    else {
                        // /^\s*data:/i
                        let mut k = vs;
                        while k < ve { let (c, nk, _) = s.at(k); if !space(c) { break; } k = nk; }
                        let mut d = true;
                        for &want in b"data:" {
                            if k >= ve { d = false; break; }
                            let (c, nk, _) = s.at(k);
                            if c >= 0x80 || (c as u8).to_ascii_lowercase() != want { d = false; break; }
                            k = nk;
                        }
                        if d { out.extend_from_slice(&[vsu as i32, veu as i32, 1]); count += 1; }
                    }
                }
                let (_, ni, nu) = s.at(ve);   // 閉じの引用符の後ろから
                i = ni; u = veu + nu;
            }
        }
    }
    count
}

/// svg_skim: p から n (utf16 なら単位の数、でなければバイト)。min は値の字数の下限 (SVG_SKIM_VALUE_CHARS)。
/// 返り値は空にする値の数。OUT_I32 = 値ごとに [頭, 終わり, 1 なら「data:,」に・0 なら空に] (JS の文字列の UTF-16 の位置)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn svg_skim(p: *const u8, n: usize, utf16: u32, min: usize) -> i32 { unsafe {
    let mut out: Vec<i32> = Vec::new();
    let c = if utf16 != 0 { skim(&U16(core::slice::from_raw_parts(p.cast::<u16>(), n)), min, &mut out) } else { skim(&U8(bytes(p, n)), min, &mut out) };
    OUT_I32 = out;
    c as i32
}}

/// looksSvg: 先頭のバイト (JS が 64 KB までにして渡す) が SVG の文書らしいか (1・0)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn svg_looks(p: *const u8, n: usize) -> i32 { unsafe {
    let b = bytes(p, n);
    let label: &str = if b.len() >= 2 && b[0] == 0xFF && b[1] == 0xFE { "utf-16le" } else if b.len() >= 2 && b[0] == 0xFE && b[1] == 0xFF { "utf-16be" } else { "utf-8" };
    let l: Vec<u16> = label.encode_utf16().collect();
    let t = match td(b, &l, false) { Some(t) => t, None => return 0 };
    looks(&t) as i32
}}
fn looks(t: &[u16]) -> bool {   // 文字列のどこかに <svg 要素の始まり (<svg の次が空白・>・: など) があるか (大文字小文字は問わない)
    let at = |i: usize| -> u16 { t.get(i).copied().unwrap_or(0xFFFF) };
    let lc = |c: u16| -> u16 { if (0x41..=0x5A).contains(&c) { c + 0x20 } else { c } };
    let w = |c: u16| -> bool { c < 0x80 && (c as u8).is_ascii_alphanumeric() || c == 0x5F };
    // /<svg[\s>:]/i
    for i in 0..t.len() {
        if t[i] == 0x3C && lc(at(i + 1)) == 0x73 && lc(at(i + 2)) == 0x76 && lc(at(i + 3)) == 0x67 {
            let c = at(i + 4);
            if js_space(c) && i + 4 < t.len() || c == 0x3E || c == 0x3A { return true; }
        }
    }
    // /<([A-Za-z_][\w.-]*):svg[\s>/]/ (いちばん左)
    let mut prefix: Option<&[u16]> = None;
    for i in 0..t.len() {
        if t[i] != 0x3C { continue; }
        let c = at(i + 1);
        if !(c < 0x80 && (c as u8).is_ascii_alphabetic() || c == 0x5F) { continue; }
        let mut j = i + 2;
        while j < t.len() && (w(t[j]) || t[j] == 0x2E || t[j] == 0x2D) { j += 1; }
        if at(j) == 0x3A && at(j + 1) == 0x73 && at(j + 2) == 0x76 && at(j + 3) == 0x67 {
            let c = at(j + 4);
            if js_space(c) && j + 4 < t.len() || c == 0x3E || c == 0x2F { prefix = Some(&t[i + 1..j]); break; }
        }
    }
    let Some(pf) = prefix else { return false };
    // /xmlns:接頭辞\s*=\s*["']http:\/\/www\.w3\.org\/2000\/svg["']/
    let ns: Vec<u16> = "http://www.w3.org/2000/svg".encode_utf16().collect();
    let head: Vec<u16> = "xmlns:".encode_utf16().chain(pf.iter().copied()).collect();
    let mut i = 0;
    while i + head.len() <= t.len() {
        if t[i..i + head.len()] == head[..] {
            let mut j = i + head.len();
            while j < t.len() && js_space(t[j]) { j += 1; }
            if at(j) == 0x3D {
                j += 1;
                while j < t.len() && js_space(t[j]) { j += 1; }
                let q = at(j);
                if (q == 0x22 || q == 0x27) && t.len() >= j + 1 + ns.len() && t[j + 1..j + 1 + ns.len()] == ns[..] {
                    let e = at(j + 1 + ns.len());
                    if e == 0x22 || e == 0x27 { return true; }
                }
            }
        }
        i += 1;
    }
    false
}
