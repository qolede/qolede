//! 【追加 0.11114】図面の文字の書き方の印を表示する字に直す (model.ts の decodeCadTextCodes)。MTEXT の書式の読みと組み版もここに移していく。
//!   0.11113 までの TypeScript の正規表現の置き換え 4 つを、同じ順に 1 つずつ左から読む形で写した (凍結した写しは tests/unit/ref/cad-text-ts.ts)。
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

/// 【追加 0.11114】図面の文字の書き方の印を直す (decodeCadTextCodes)。ptr は UTF-16 で n 字。答えは RESULT に UTF-16 (LE)
#[no_mangle]
pub unsafe extern "C" fn cad_text_decode(ptr: *const u16, n: usize) {
    let s = if n == 0 { &[][..] } else { std::slice::from_raw_parts(ptr, n) };
    crate::set_result(decode_text(s).iter().flat_map(|c| c.to_le_bytes()).collect());
}

// ---- MTEXT の書式の読み (mtext.ts の parseMtext) ----
//   答えは OUT_F64 の記録と RESULT の字 (UTF-16)。書式の物 (MtStyle) は番号で、0 は呼ぶ側が作った始まりの書式。新しい書式は
//   「親の番号と、変えた欄」の記録で、呼ぶ側が {...親, 欄: 値} を作る (書式を変えるたびに新しい物になる TS と同じ数だけ)。
//   段落の書式 (MtParaProps) も番号で、0 は呼ぶ側が作った既定のもの。記録:
//     10 書式 [親, 欄の数, (欄, 値) × …] (欄 0 h・1 wf・2 trk・3 obl・4 aci・5 rgb・6 font (値は字の位置と長さの 2 つ)・7 bold・8 italic・9 ul・10 ol・11 st。
//        aci・rgb の NaN は null)
//     11 段落の書式 [字下げ, 左, 右, 揃え, タブの数, (位置, 種類 0 l・1 c・2 r) × …]
//     12 段落 [段落の書式, 段の区切りの後か]   13 今の段落の書式を替える [段落の書式]
//     1 字 [書式, 位置, 長さ]   2 タブ [書式]   3 積み上げ [書式, a の位置, 長さ, b の位置, 長さ, 種類 0 '' 1 ^ 2 / 3 #]
//   字の置き換え (decode) は mode 0 = しない・1 = decode_text (decodeCadTextCodes)。2 = 呼ぶ側がする (字は印 U+FDD0〜2 を残したまま返す)

const MK_BS: u16 = 0xFDD0;
const MK_LB: u16 = 0xFDD1;
const MK_RB: u16 = 0xFDD2;

#[derive(Clone, Copy)]
struct St { id: usize, h: f64, wf: f64, trk: f64, ul: bool, ol: bool, st: bool }
#[derive(Clone)]
struct Pp { id: usize, indent: f64, left: f64, right: f64, align: f64, tabs: Vec<(f64, f64)> }

struct Mt<'a> { o: &'a mut Vec<f64>, s: Vec<u16>, n_st: usize, n_pp: usize, mode: u32 }
impl Mt<'_> {
    fn text(&mut self, w: &[u16]) -> (f64, f64) {
        let t: Vec<u16> = if self.mode == 1 { decode_text(w) } else { w.to_vec() };
        let at = self.s.len();
        if self.mode == 2 { self.s.extend_from_slice(&t); }
        else { self.s.extend(t.iter().map(|&c| match c { MK_BS => BSL, MK_LB => b'{' as u16, MK_RB => b'}' as u16, _ => c })); }
        (at as f64, (self.s.len() - at) as f64)
    }
    /// 新しい書式 (親を写して欄を替える)。fields は (欄, 値)。font は別に
    fn style(&mut self, parent: &St, fields: &[(f64, f64)], font: Option<&[u16]>) -> usize {
        self.n_st += 1;
        self.o.push(10.0); self.o.push(parent.id as f64);
        self.o.push((fields.len() + font.map_or(0, |_| 1)) as f64);
        for &(k, v) in fields { self.o.push(k); self.o.push(v); }
        if let Some(f) = font { self.o.push(6.0); self.o.push(self.s.len() as f64); self.o.push(f.len() as f64); self.s.extend_from_slice(f); }
        self.n_st
    }
}
fn ascii(c: u16) -> u8 { if c < 128 { c as u8 } else { 0 } }
/// ^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)? に合う長さ (合わなければ 0)
fn float_len(s: &[u16]) -> usize {
    let n = s.len();
    let d = |i: usize| i < n && (0x30..=0x39).contains(&s[i]);
    let mut i = 0;
    if i < n && (s[i] == b'+' as u16 || s[i] == b'-' as u16) { i += 1; }
    if d(i) {
        while d(i) { i += 1; }
        if i < n && s[i] == b'.' as u16 { i += 1; while d(i) { i += 1; } }
    } else if i < n && s[i] == b'.' as u16 && d(i + 1) {
        i += 1; while d(i) { i += 1; }
    } else { return 0; }
    if i < n && (s[i] == b'e' as u16 || s[i] == b'E' as u16) {
        let mut j = i + 1;
        if j < n && (s[j] == b'+' as u16 || s[j] == b'-' as u16) { j += 1; }
        if d(j) { while d(j) { j += 1; } i = j; }
    }
    i
}
fn pfloat(s: &[u16]) -> f64 { let t: String = s.iter().map(|&c| c as u8 as char).collect(); crate::sxf_sfc::parse_float(&t) }

/// \p…; の中身を前の段落の書式に重ねる (parsePara)
fn parse_para(e: &[u16], old: &Pp) -> Pp {
    let mut p = old.clone();
    let mut k = 0;
    let n = e.len();
    let float = |k: &mut usize| -> Option<f64> { let l = float_len(&e[*k..]); if l == 0 { return None; } let v = pfloat(&e[*k..*k + l]); *k += l; Some(v) };
    let commas = |k: &mut usize| { while *k < n && e[*k] == b',' as u16 { *k += 1; } };
    let star = |k: usize| k < n && e[k] == b'*' as u16;
    while k < n {
        let c = ascii(e[k]);
        k += 1;
        match c {
            b'i' | b'l' | b'r' => {
                let v = if star(k) { k += 1; 0.0 } else { float(&mut k).unwrap_or(0.0) };
                match c { b'i' => p.indent = v, b'l' => p.left = v, _ => p.right = v }
                commas(&mut k);
            }
            b'q' => {
                let a = if k < n { ascii(e[k]) } else { 0 };
                let has = k < n;
                k += 1;
                p.align = if has && a == b'*' { 0.0 } else { match a { b'l' => 1.0, b'r' => 2.0, b'c' => 3.0, b'j' => 4.0, b'd' => 5.0, _ => 0.0 } };
                commas(&mut k);
            }
            b't' => {
                p.tabs.clear();
                while k < n {
                    let mut kind = 0.0;
                    if e[k] == b'c' as u16 || e[k] == b'r' as u16 { kind = if e[k] == b'c' as u16 { 1.0 } else { 2.0 }; k += 1; }
                    else if e[k] == b'*' as u16 { k += 1; commas(&mut k); continue; }
                    match float(&mut k) { Some(v) => { if v > 0.0 { p.tabs.push((v, kind)); } } None => k += 1 }
                    commas(&mut k);
                }
            }
            b'b' | b'a' | b's' => { if star(k) { k += 1; } else { float(&mut k); } commas(&mut k); }
            _ => {}
        }
    }
    p
}

#[allow(unused_assignments)]
fn parse_mtext(s: &[u16], init: &[f64], height: f64, mode: u32, o: &mut Vec<f64>) -> Vec<u16> {
    let mut m = Mt { o, s: Vec::new(), n_st: 0, n_pp: 0, mode };
    let mut st = St { id: 0, h: init[0], wf: init[1], trk: init[2], ul: init[3] != 0.0, ol: init[4] != 0.0, st: init[5] != 0.0 };
    let mut stack: Vec<St> = Vec::new();
    let mut props = Pp { id: 0, indent: 0.0, left: 0.0, right: 0.0, align: 0.0, tabs: Vec::new() };
    let mut cur_items = 0usize;
    m.o.extend_from_slice(&[12.0, 0.0, 0.0]);
    let mut word: Vec<u16> = Vec::new();
    let n = s.len();
    let mut i = 0;
    let at = |i: usize| -> u16 { if i < n { s[i] } else { 0xFFFF } };
    macro_rules! flush { () => {{ if !word.is_empty() { let (a, l) = m.text(&word); m.o.extend_from_slice(&[1.0, st.id as f64, a, l]); cur_items += 1; word.clear(); } }} }
    macro_rules! new_para { ($col:expr) => {{ flush!(); m.o.extend_from_slice(&[12.0, props.id as f64, if $col { 1.0 } else { 0.0 }]); cur_items = 0; }} }
    macro_rules! set_style { ($fields:expr, $font:expr, $f:expr) => {{ flush!(); let id = m.style(&st, $fields, $font); st.id = id; $f(&mut st); }} }
    // 数 (と x の倍率) を読み、後ろの ; を飛ばす
    let num = |i: &mut usize, rel: bool| -> Option<(f64, bool)> {
        let l = float_len(&s[*i..]);
        let mut r = None;
        if l > 0 {
            let v = pfloat(&s[*i..*i + l]);
            *i += l;
            let x = rel && *i < n && s[*i] == b'x' as u16;
            if x { *i += 1; }
            r = Some((v, x));
        }
        if *i < n && s[*i] == b';' as u16 { *i += 1; }
        r
    };
    let expr = |i: &mut usize| -> Vec<u16> {
        let j = s[*i..].iter().position(|&c| c == b';' as u16).map(|p| p + *i);
        let e = match j { Some(j) => s[*i..j].to_vec(), None => s[*i..].to_vec() };
        *i = match j { Some(j) => j + 1, None => n };
        e
    };
    let rel_or_abs = |old: f64, r: Option<(f64, bool)>, abs: &dyn Fn(f64) -> f64| -> Option<f64> {
        match r { Some((v, x)) if v.is_finite() => Some(if x { old * v.abs() } else { abs(v.abs()) }), _ => None }
    };
    let pc = b'%' as u16;
    while i < n {
        let c = s[i];
        if c == pc && at(i + 1) == pc {
            if at(i + 2) == pc { word.extend_from_slice(&[pc, pc, pc]); i += 3; continue; }
            let t = match at(i + 2) { 0x55 | 0x75 => b'u', 0x4F | 0x6F => b'o', 0x4B | 0x6B | 0x212A => b'k', _ => 0 };
            if t != 0 {
                i += 3;
                let (k, v) = match t { b'u' => (9.0, !st.ul), b'o' => (10.0, !st.ol), _ => (11.0, !st.st) };
                set_style!(&[(k, if v { 1.0 } else { 0.0 })], None, |x: &mut St| match t { b'u' => x.ul = v, b'o' => x.ol = v, _ => x.st = v });
                continue;
            }
        }
        if c == BSL {
            if i + 1 >= n { word.push(c); i += 1; continue; }
            let d = s[i + 1];
            if d == BSL || d == b'{' as u16 || d == b'}' as u16 { word.push(if d == BSL { MK_BS } else if d == b'{' as u16 { MK_LB } else { MK_RB }); i += 2; continue; }
            if (d == b'U' as u16 || d == b'M' as u16) && at(i + 2) == b'+' as u16 {
                let len = if d == b'U' as u16 {
                    if i + 6 < n && s[i + 3..i + 7].iter().all(|&c| is_hex(c)) { 7 } else { 0 }
                } else if i + 7 < n && (0x31..=0x35).contains(&s[i + 3]) && s[i + 4..i + 8].iter().all(|&c| is_hex(c)) { 8 } else { 0 };
                if len > 0 { word.extend_from_slice(&s[i..i + len]); i += len; continue; }
            }
            i += 2;
            match ascii(d) {
                b'P' | b'X' => { new_para!(false); }
                b'N' => { new_para!(true); }
                b'~' => word.push(0xA0),   // 改行しない空白 (U+00A0)
                b'L' => set_style!(&[(9.0, 1.0)], None, |x: &mut St| x.ul = true),
                b'l' => set_style!(&[(9.0, 0.0)], None, |x: &mut St| x.ul = false),
                b'O' => set_style!(&[(10.0, 1.0)], None, |x: &mut St| x.ol = true),
                b'o' => set_style!(&[(10.0, 0.0)], None, |x: &mut St| x.ol = false),
                b'K' => set_style!(&[(11.0, 1.0)], None, |x: &mut St| x.st = true),
                b'k' => set_style!(&[(11.0, 0.0)], None, |x: &mut St| x.st = false),
                b'H' => {
                    let r = num(&mut i, true);
                    let v = rel_or_abs(st.h, r, &|v| if height > 0.0 { v / height } else { 1.0 });
                    match v { Some(v) => set_style!(&[(0.0, v)], None, |x: &mut St| x.h = v), None => set_style!(&[], None, |_x: &mut St| {}) }
                }
                b'W' => {
                    let r = num(&mut i, true);
                    match rel_or_abs(st.wf, r, &|v| v) { Some(v) => set_style!(&[(1.0, v)], None, |x: &mut St| x.wf = v), None => set_style!(&[], None, |_x: &mut St| {}) }
                }
                b'T' => {
                    let r = num(&mut i, true);
                    match rel_or_abs(st.trk, r, &|v| v) { Some(v) => set_style!(&[(2.0, v)], None, |x: &mut St| x.trk = v), None => set_style!(&[], None, |_x: &mut St| {}) }
                }
                b'Q' => { if let Some((v, _)) = num(&mut i, false) { if v.is_finite() { set_style!(&[(3.0, v)], None, |_x: &mut St| {}); } } }
                b'C' => {
                    if let Some((v, _)) = num(&mut i, false) {
                        if v.is_finite() && v >= 0.0 && v < 257.0 { set_style!(&[(4.0, v.trunc()), (5.0, f64::NAN)], None, |_x: &mut St| {}); }
                    }
                }
                b'c' => {
                    if let Some((v, _)) = num(&mut i, false) {
                        if v.is_finite() {
                            let w = crate::dxf_tables::to_i32(v.trunc()) & 0xffffff;
                            let rgb = ((w & 0xff) << 16) | (w & 0xff00) | ((w >> 16) & 0xff);
                            set_style!(&[(5.0, rgb as f64), (4.0, f64::NAN)], None, |_x: &mut St| {});
                        }
                    }
                }
                b'A' => { num(&mut i, false); }
                b'f' | b'F' => {
                    let e = expr(&mut i);
                    let parts: Vec<&[u16]> = e.split(|&c| c == b'|' as u16).collect();
                    let p0 = parts[0];
                    if !p0.is_empty() {
                        let ext = { let l = p0.len(); (3..=5).any(|k| l >= k && p0[l - k] == b'.' as u16 && p0[l - k + 1..].iter().all(|&c| c < 128 && (c as u8).is_ascii_alphanumeric())) };
                        let mut font = p0.to_vec();
                        if d == b'F' as u16 && !ext { font.extend(".shx".encode_utf16()); }
                        let sw = |pre: &[u8]| parts[1..].iter().any(|p| p.len() >= 2 && p[0] == pre[0] as u16 && p[1] == pre[1] as u16);
                        let (b, it) = (sw(b"b1"), sw(b"i1"));
                        set_style!(&[(7.0, if b { 1.0 } else { 0.0 }), (8.0, if it { 1.0 } else { 0.0 })], Some(&font), |_x: &mut St| {});
                    }
                }
                b'p' => {
                    let e = expr(&mut i);
                    let mut np = parse_para(&e, &props);
                    flush!();
                    m.n_pp += 1;
                    np.id = m.n_pp;
                    m.o.extend_from_slice(&[11.0, np.indent, np.left, np.right, np.align, np.tabs.len() as f64]);
                    for &(a, k) in &np.tabs { m.o.push(a); m.o.push(k); }
                    props = np;
                    if cur_items == 0 { m.o.extend_from_slice(&[13.0, props.id as f64]); }
                }
                b'S' => {
                    let e = expr(&mut i);
                    let (mut a, mut b, mut kind): (Vec<u16>, Vec<u16>, f64) = (Vec::new(), Vec::new(), 0.0);
                    let mut k = 0;
                    while k < e.len() {
                        let mut ch = e[k];
                        let mut esc = false;
                        if ch == BSL && k + 1 < e.len() { k += 1; ch = e[k]; esc = true; if ch == BSL { ch = MK_BS; } }
                        if !esc && kind == 0.0 && (ch == b'^' as u16 || ch == b'/' as u16 || ch == b'#' as u16) {
                            kind = if ch == b'^' as u16 { 1.0 } else if ch == b'/' as u16 { 2.0 } else { 3.0 };
                            k += 1;
                            continue;
                        }
                        if kind != 0.0 { b.push(ch); } else { a.push(ch); }
                        k += 1;
                    }
                    flush!();
                    let (pa, la) = m.text(&a);
                    let (pb, lb) = m.text(&b);
                    m.o.extend_from_slice(&[3.0, st.id as f64, pa, la, pb, lb, kind]);
                    cur_items += 1;
                }
                _ => { word.push(BSL); word.push(d); }
            }
            continue;
        }
        if c == b'{' as u16 { flush!(); stack.push(st); i += 1; continue; }
        if c == b'}' as u16 { flush!(); if let Some(p) = stack.pop() { st = p; } i += 1; continue; }
        if c == b'\n' as u16 { new_para!(false); i += 1; continue; }
        if c == b'\r' as u16 { i += 1; continue; }
        if c == b'\t' as u16 { flush!(); m.o.extend_from_slice(&[2.0, st.id as f64]); cur_items += 1; i += 1; continue; }
        word.push(c);
        i += 1;
    }
    flush!();
    m.s
}

/// 【追加 0.11121】MTEXT の書式の読み (parseMtext)。ptr は UTF-16 で n 字。init は始まりの書式 [h, wf, trk, ul, ol, st] (数でない値は NaN)、
/// height は MTEXT の文字の高さ (40)、mode は字の置き換え (頭の説明)。記録は OUT_F64、字は RESULT
#[no_mangle]
pub unsafe extern "C" fn cad_mtext_parse(ptr: *const u16, n: usize, h: f64, wf: f64, trk: f64, deco: u32, height: f64, mode: u32) {
    let s = if n == 0 { &[][..] } else { std::slice::from_raw_parts(ptr, n) };
    let o = &mut *std::ptr::addr_of_mut!(crate::OUT_F64);
    o.clear();
    let init = [h, wf, trk, (deco & 1) as f64, (deco >> 1 & 1) as f64, (deco >> 2 & 1) as f64];
    let t = parse_mtext(s, &init, height, mode, o);
    crate::set_result(t.iter().flat_map(|c| c.to_le_bytes()).collect());
}
