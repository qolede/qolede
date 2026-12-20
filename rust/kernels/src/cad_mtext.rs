//! 【追加 0.11837】図面の文字の書き方の印を表示する字に直す (model.ts の decodeCadTextCodes)。MTEXT の書式の読みと組み版もここに移していく。
//!   0.11836 までの TypeScript の正規表現の置き換え 4 つを、同じ順に 1 つずつ左から読む形で写した (凍結した写しは tests/unit/ref/cad-text-ts.ts)。
//!   字は UTF-16 のまま扱う (対になっていないサロゲートも保つ)。\M+ の 2 バイトの字は encoding_rs (TextDecoder と同じ表)
use crate::jsutil::js_ws;

fn ws16(c: u16) -> bool { char::from_u32(c as u32).is_some_and(js_ws) }
fn trim(s: &[u16]) -> &[u16] {
    let (mut a, mut b) = (0, s.len());
    while a < b && ws16(s[a]) { a += 1; }
    while b > a && ws16(s[b - 1]) { b -= 1; }
    &s[a..b]
}
fn is_hex(c: u16) -> bool { (0x30..=0x39).contains(&c) || (0x41..=0x46).contains(&c) || (0x61..=0x66).contains(&c) }
fn hex(c: u16) -> u32 { (c as u8 as char).to_digit(16).unwrap() }
fn is_dig(c: u16) -> bool { (0x30..=0x39).contains(&c) }
const BSL: u16 = b'\\' as u16;

/// \S a^b; (^ / # のどれかで区切る) を a/b に。区切りの前後の空白は落とし、片方が空なら残る方だけ
fn stacks(s: &[u16]) -> Vec<u16> {
    let mut o = Vec::with_capacity(s.len());
    let mut i = 0;
    while i < s.len() {
        if s[i] == BSL && i + 1 < s.len() && s[i + 1] == b'S' as u16 {
            let sep = |c: u16| c == b'^' as u16 || c == b'/' as u16 || c == b'#' as u16;
            let mut j = i + 2;
            while j < s.len() && s[j] != b';' as u16 && !sep(s[j]) { j += 1; }
            if j < s.len() && sep(s[j]) {
                let mut k = j + 1;
                while k < s.len() && s[k] != b';' as u16 { k += 1; }
                if k < s.len() {
                    let (a, b) = (trim(&s[i + 2..j]), trim(&s[j + 1..k]));
                    if !a.is_empty() && !b.is_empty() { o.extend_from_slice(a); o.push(b'/' as u16); o.extend_from_slice(b); }
                    else if !a.is_empty() { o.extend_from_slice(a); } else { o.extend_from_slice(b); }
                    i = k + 1;
                    continue;
                }
            }
        }
        o.push(s[i]);
        i += 1;
    }
    o
}
/// \U+XXXX を字に
fn unicode(s: &[u16]) -> Vec<u16> {
    let mut o = Vec::with_capacity(s.len());
    let mut i = 0;
    while i < s.len() {
        if s[i] == BSL && i + 6 < s.len() && s[i + 1] == b'U' as u16 && s[i + 2] == b'+' as u16 && s[i + 3..i + 7].iter().all(|&c| is_hex(c)) {
            o.push(s[i + 3..i + 7].iter().fold(0u32, |v, &c| v * 16 + hex(c)) as u16);
            i += 7;
            continue;
        }
        o.push(s[i]);
        i += 1;
    }
    o
}
/// \M+nXXXX (n = 1 Shift_JIS・2 Big5・3 韓国語・4 Johab・5 GBK) を字に。読めない・壊れた字 (U+FFFD) なら元のまま
fn mbcs(s: &[u16]) -> Vec<u16> {
    let mut o = Vec::with_capacity(s.len());
    let mut i = 0;
    while i < s.len() {
        if s[i] == BSL && i + 7 < s.len() && s[i + 1] == b'M' as u16 && s[i + 2] == b'+' as u16 && (0x31..=0x35).contains(&s[i + 3]) && s[i + 4..i + 8].iter().all(|&c| is_hex(c)) {
            let label: &str = match s[i + 3] - 0x30 { 1 => "shift_jis", 2 => "big5", 3 => "euc-kr", 4 => "johab", _ => "gbk" };
            let c = s[i + 4..i + 8].iter().fold(0u32, |v, &c| v * 16 + hex(c));
            let lab: Vec<u16> = label.encode_utf16().collect();
            match crate::textdec::td(&[(c >> 8) as u8, (c & 0xff) as u8], &lab, false) {
                Some(r) if !r.is_empty() && !r.contains(&0xFFFD) => o.extend_from_slice(&r),
                _ => o.extend_from_slice(&s[i..i + 8]),
            }
            i += 8;
            continue;
        }
        o.push(s[i]);
        i += 1;
    }
    o
}
/// %%nnn (数の字の番号、32〜255 のほかは消す)・%%d ° ・%%c ⌀・%%p ±・%%% %・%%o %%u %%k (消す)
fn percents(s: &[u16]) -> Vec<u16> {
    let mut o = Vec::with_capacity(s.len());
    let mut i = 0;
    let pc = b'%' as u16;
    while i < s.len() {
        if s[i] == pc && i + 2 < s.len() && s[i + 1] == pc {
            if i + 4 < s.len() && is_dig(s[i + 2]) && is_dig(s[i + 3]) && is_dig(s[i + 4]) {
                let c = (s[i + 2] - 0x30) as u32 * 100 + (s[i + 3] - 0x30) as u32 * 10 + (s[i + 4] - 0x30) as u32;
                if (32..=255).contains(&c) { o.push(c as u16); }
                i += 5;
                continue;
            }
            let k = s[i + 2];
            let r: Option<Option<u16>> = if k < 128 {
                match (k as u8).to_ascii_lowercase() { b'd' => Some(Some(0xB0)), b'c' => Some(Some(0x2300)), b'p' => Some(Some(0xB1)), b'%' => Some(Some(pc)), b'o' | b'u' | b'k' => Some(None), _ => None }
            } else { None };
            if let Some(r) = r { if let Some(c) = r { o.push(c); } i += 3; continue; }
        }
        o.push(s[i]);
        i += 1;
    }
    o
}
pub(crate) fn decode_text(s: &[u16]) -> Vec<u16> { percents(&mbcs(&unicode(&stacks(s)))) }

/// 【追加 0.11837】図面の文字の書き方の印を直す (decodeCadTextCodes)。ptr は UTF-16 で n 字。答えは RESULT に UTF-16 (LE)
#[no_mangle]
pub unsafe extern "C" fn cad_text_decode(ptr: *const u16, n: usize) {
    let s = if n == 0 { &[][..] } else { std::slice::from_raw_parts(ptr, n) };
    crate::set_result(decode_text(s).iter().flat_map(|c| c.to_le_bytes()).collect());
}
