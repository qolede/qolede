//! 【追加 0.11114】図面の文字の書き方の印を表示する字に直す (model.ts の decodeCadTextCodes)。MTEXT の書式の読みと組み版もここに移していく。
//!   0.11113 までの TypeScript の正規表現の置き換え 4 つを、同じ順に 1 つずつ左から読む形で写した (凍結した写しは tests/unit/ref/cad-text-ts.ts)。
//!   字は UTF-16 のまま扱う (対になっていないサロゲートも保つ)。\M+ の 2 バイトの字は encoding_rs (TextDecoder と同じ表)
use crate::base::jsutil::js_ws;

fn ws16(c: u16) -> bool { char::from_u32(c as u32).is_some_and(js_ws) }   // JS の空白文字か
fn trim(s: &[u16]) -> &[u16] {   // 前後の空白を除く
    let (mut a, mut b) = (0, s.len());
    while a < b && ws16(s[a]) { a += 1; }
    while b > a && ws16(s[b - 1]) { b -= 1; }
    &s[a..b]
}
fn is_hex(c: u16) -> bool { (0x30..=0x39).contains(&c) || (0x41..=0x46).contains(&c) || (0x61..=0x66).contains(&c) }   // 16 進の字か
fn hex(c: u16) -> u32 { (c as u8 as char).to_digit(16).unwrap() }   // 16 進の字の値
fn is_dig(c: u16) -> bool { (0x30..=0x39).contains(&c) }   // ASCII の数字か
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
            if j == s.len() { o.extend_from_slice(&s[i..]); break; }   // 【追加 0.14101】この先に区切りが無ければ後ろの \S も重ね文字にならない (1 つずつ末尾まで探さない)
            if j < s.len() && sep(s[j]) {
                let mut k = j + 1;
                while k < s.len() && s[k] != b';' as u16 { k += 1; }
                if k == s.len() { o.extend_from_slice(&s[i..]); break; }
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
            match crate::base::textdec::td(&[(c >> 8) as u8, (c & 0xff) as u8], &lab, false) {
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
pub(crate) fn decode_text(s: &[u16]) -> Vec<u16> { percents(&mbcs(&unicode(&stacks(s)))) }   // 図面の文字の書き方の印 (重ね文字・\U+・MBCS・%%) を普通の文字にする

/// 【追加 0.11114】図面の文字の書き方の印を直す (decodeCadTextCodes)。ptr は UTF-16 で n 字。答えは RESULT に UTF-16 (LE)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn cad_text_decode(ptr: *const u16, n: usize) { unsafe {
    let s = if n == 0 { &[][..] } else { std::slice::from_raw_parts(ptr, n) };
    crate::set_result(decode_text(s).iter().flat_map(|c| c.to_le_bytes()).collect());
}}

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
struct St { id: usize, h: f64, wf: f64, trk: f64, ul: bool, ol: bool, st: bool }   // 今の文字の書式 (番号・高さ・幅の倍率・字の間・下線・上線・取り消し線)
#[derive(Clone)]
struct Pp { id: usize, indent: f64, left: f64, right: f64, align: f64, tabs: Vec<(f64, f64)> }   // 今の段落の書式 (番号・字下げ・左右の余白・揃え・タブの位置)

struct Mt<'a> { o: &'a mut Vec<f64>, s: Vec<u16>, n_st: usize, n_pp: usize, mode: u32 }   // MTEXT を分けた結果の出力 (数の並び・文字・書式と段落の数・文字の返し方)
impl Mt<'_> {
    fn text(&mut self, w: &[u16]) -> (f64, f64) {   // 文字 w を出力に足して (位置, 長さ) を返す (mode 1 なら書き方の印を直す)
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
fn ascii(c: u16) -> u8 { if c < 128 { c as u8 } else { 0 } }   // ASCII ならそのバイト、ほかは 0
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
fn pfloat(s: &[u16]) -> f64 { let t: String = s.iter().map(|&c| c as u8 as char).collect(); crate::cad::sxf::sfc::parse_float(&t) }   // UTF-16 の数字を数にする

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
fn parse_mtext(s: &[u16], init: &[f64], height: f64, mode: u32, o: &mut Vec<f64>) -> Vec<u16> {   // MTEXT の文字 s を読んで書式つきの並びにして o に出す (文字は返す)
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
                b'Q' => { if let Some((v, _)) = num(&mut i, false) && v.is_finite() { set_style!(&[(3.0, v)], None, |_x: &mut St| {}); } }
                b'C' => {
                    if let Some((v, _)) = num(&mut i, false)
                        && v.is_finite() && (0.0..257.0).contains(&v) { set_style!(&[(4.0, v.trunc()), (5.0, f64::NAN)], None, |_x: &mut St| {}); }
                }
                b'c' => {
                    if let Some((v, _)) = num(&mut i, false)
                        && v.is_finite() {
                            let w = crate::cad::dxf::tables::to_i32(v.trunc()) & 0xffffff;
                            let rgb = ((w & 0xff) << 16) | (w & 0xff00) | ((w >> 16) & 0xff);
                            set_style!(&[(5.0, rgb as f64), (4.0, f64::NAN)], None, |_x: &mut St| {});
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
#[unsafe(no_mangle)]
pub unsafe extern "C" fn cad_mtext_parse(ptr: *const u16, n: usize, h: f64, wf: f64, trk: f64, deco: u32, height: f64, mode: u32) { unsafe {
    let s = if n == 0 { &[][..] } else { std::slice::from_raw_parts(ptr, n) };
    let o = &mut *(&raw mut crate::OUT_F64);
    o.clear();
    let init = [h, wf, trk, (deco & 1) as f64, (deco >> 1 & 1) as f64, (deco >> 2 & 1) as f64];
    let t = parse_mtext(s, &init, height, mode, o);
    crate::set_result(t.iter().flat_map(|c| c.to_le_bytes()).collect());
}}

// ================================================================================================
// 【追加 0.11141】MTEXT の組み版 (mtext-layout.ts の layoutMtext の計算)。字の幅は既定の見積もり (estimateMeasure と同じ) か、
//   JS の測り方 (canvas の measureText) を js_mt_measure で呼ぶ。0.11121 までの TypeScript は tests/unit/ref/mtext-layout-ts.ts
#[link(wasm_import_module = "env")]
unsafe extern "C" {
    fn js_mt_measure(item: u32, kind: u32, s0: u32, s1: u32, h_abs: f64) -> f64;   // JS で字の幅を測る (要素 item の文字 s0〜s1、高さ h_abs)
}
use crate::cad::common::acis::js_max;

const NO_START: &str = "、。，．,.・：；？！!?)]}）〕］｝〉》」』】〙〗ゝゞヽヾ々ー〜ぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶ’”%％‰℃°";
const NO_END: &str = "([{（〔［｛〈《「『【〘〖‘“";
fn no_start(c: u32) -> bool { NO_START.chars().any(|x| x as u32 == c) }   // 行頭に来てはいけない字か (禁則)
fn no_end(c: u32) -> bool { NO_END.chars().any(|x| x as u32 == c) }   // 行末に来てはいけない字か (禁則)
fn is_cjk(c: u32) -> bool {   // CJK の字か
    (0x2e80..=0x9fff).contains(&c) || (0xac00..=0xd7af).contains(&c) || (0xf900..=0xfaff).contains(&c) || (0xff00..=0xffef).contains(&c) || (0x20000..=0x3134f).contains(&c)
}
/// JS の Array.from(s) と同じ字の区切り (組でないサロゲートは 1 字)。(位置, 長さ, 字の番号)
fn cps(s: &[u16], from: usize, to: usize) -> Vec<(usize, usize, u32)> {
    let mut out = Vec::new();
    let mut i = from;
    while i < to {
        let c = s[i] as u32;
        if (0xD800..0xDC00).contains(&c) && i + 1 < to && (0xDC00..0xE000).contains(&(s[i + 1] as u32)) {
            out.push((i, 2, 0x10000 + ((c - 0xD800) << 10) + (s[i + 1] as u32 - 0xDC00)));
            i += 2;
        } else { out.push((i, 1, c)); i += 1; }
    }
    out
}

#[derive(Clone)]
struct LItem { k: u8, h: f64, wf: f64, trk: f64, stid: f64, s0: usize, s1: usize, hash: bool, a0: usize, a1: usize, b0: usize, b1: usize }   // 段落の中の 1 つ (種類 k: 0 字・1 タブ・2 積み上げ。書式と、文字の範囲・積み上げの上下の範囲)
#[derive(Clone)]
struct Unit { kind: u8, it: usize, s0: usize, s1: usize, w: f64, h_abs: f64, glue: bool, x: f64 }   // kind 0 字・1 空白・2 タブ・3 積み上げ
const U_TEXT: u8 = 0;
const U_SPACE: u8 = 1;
const U_TAB: u8 = 2;
const U_STACK: u8 = 3;

struct Lay<'a> { s: &'a [u16], items: Vec<LItem>, native: bool }   // 割り付けの入力 (文字・段落の中の並び・字の幅をここで見積もるか。偽なら JS に測ってもらう)
impl Lay<'_> {
    fn est(&self, seq: &[(usize, usize)], wf: f64, trk: f64, h_abs: f64) -> f64 {   // 並び seq の幅を字ごとに見積もる (全角 1・半角 0.6 に高さと倍率をかける)
        let mut w = 0.0;
        for &(a, b) in seq {
            for (_, _, c) in cps(self.s, a, b) { w += if is_cjk(c) && !(0xff61..=0xff9f).contains(&c) { 1.0 } else { 0.6 }; }
        }
        w * h_abs * (if wf > 0.0 { wf } else { 1.0 }) * (if trk > 0.0 { trk } else { 1.0 })
    }
    /// kind 0 は字の並び s0..s1、1 は積み上げの上、2 は下、3 は「上/下」(1〜3 は高さ 0.7 倍の書式)
    fn measure(&self, it: usize, kind: u32, s0: usize, s1: usize, h_abs: f64) -> f64 {
        if !self.native { return unsafe { js_mt_measure(it as u32, kind, s0 as u32, s1 as u32, h_abs) }; }
        let i = &self.items[it];
        match kind {
            0 => self.est(&[(s0, s1)], i.wf, i.trk, h_abs),
            1 => self.est(&[(i.a0, i.a1)], i.wf, i.trk, h_abs),
            2 => self.est(&[(i.b0, i.b1)], i.wf, i.trk, h_abs),
            _ => {
                // 「/」は 0.6 (estimateMeasure と同じ順で足す)
                let mut w = 0.0;
                for (_, _, c) in cps(self.s, i.a0, i.a1) { w += if is_cjk(c) && !(0xff61..=0xff9f).contains(&c) { 1.0 } else { 0.6 }; }
                w += 0.6;
                for (_, _, c) in cps(self.s, i.b0, i.b1) { w += if is_cjk(c) && !(0xff61..=0xff9f).contains(&c) { 1.0 } else { 0.6 }; }
                w * h_abs * (if i.wf > 0.0 { i.wf } else { 1.0 }) * (if i.trk > 0.0 { i.trk } else { 1.0 })
            }
        }
    }
    fn units_of(&self, its: &[usize], h: f64) -> Vec<Unit> {   // 項目 its を折り返しの単位 (Unit) の並びにする
        let mut out: Vec<Unit> = Vec::new();
        for &ix in its {
            let it = &self.items[ix];
            let h_abs = h * it.h;
            let u = |kind: u8, s0: usize, s1: usize, w: f64| Unit { kind, it: ix, s0, s1, w, h_abs, glue: false, x: 0.0 };
            if it.k == 1 { out.push(u(U_TAB, 0, 0, 0.0)); continue; }
            if it.k == 2 {
                let w = if it.hash { self.measure(ix, 3, 0, 0, h_abs * 0.7) } else { js_max(self.measure(ix, 1, 0, 0, h_abs * 0.7), self.measure(ix, 2, 0, 0, h_abs * 0.7)) };
                out.push(u(U_STACK, 0, 0, w + h_abs * 0.1));
                continue;
            }
            let mut w0 = usize::MAX;   // 語の始まり (無ければ MAX)
            let mut we = 0;
            let push_word = |out: &mut Vec<Unit>, w0: &mut usize, we: usize| {
                if *w0 == usize::MAX { return; }
                out.push(u(U_TEXT, *w0, we, self.measure(ix, 0, *w0, we, h_abs)));
                *w0 = usize::MAX;
            };
            for (p, l, c) in cps(self.s, it.s0, it.s1) {
                if c == 0x20 || c == 0x3000 {
                    push_word(&mut out, &mut w0, we);
                    out.push(u(U_SPACE, p, p + l, self.measure(ix, 0, p, p + l, h_abs)));
                    continue;
                }
                if is_cjk(c) || no_start(c) && w0 == usize::MAX {
                    push_word(&mut out, &mut w0, we);
                    out.push(u(U_TEXT, p, p + l, self.measure(ix, 0, p, p + l, h_abs)));
                    continue;
                }
                if w0 == usize::MAX { w0 = p; }
                we = p + l;
            }
            push_word(&mut out, &mut w0, we);
        }
        // 禁則: 行頭に置かない字は前と、行末に置かない字は後ろとつなぐ
        for i in 1..out.len() {
            let (uk, pk) = (out[i].kind, out[i - 1].kind);
            if uk == U_SPACE || pk == U_SPACE || uk == U_TAB || pk == U_TAB { continue; }
            let first = cps(self.s, out[i].s0, out[i].s1).first().map(|x| x.2);
            let last = cps(self.s, out[i - 1].s0, out[i - 1].s1).last().map(|x| x.2);
            let latin = uk == U_TEXT && pk == U_TEXT && !is_cjk(first.unwrap_or(0)) && !is_cjk(last.unwrap_or(0)) && out[i - 1].it == out[i].it;
            if first.is_some_and(no_start) || last.is_some_and(no_end) || latin { out[i].glue = true; }
        }
        out
    }
    fn split_long(&self, u: &Unit, room: f64) -> Option<(Unit, Unit)> {   // 長すぎる単位 u を幅 room で 2 つに分ける (分けられなければ None)
        let ch = cps(self.s, u.s0, u.s1);
        if ch.len() < 2 || self.items[u.it].k != 0 { return None; }
        let end = |k: usize| ch[k - 1].0 + ch[k - 1].1;
        let mut k = 1;
        while k < ch.len() && self.measure(u.it, 0, u.s0, end(k + 1), u.h_abs) <= room { k += 1; }
        let m = end(k);
        let a = Unit { s1: m, w: self.measure(u.it, 0, u.s0, m, u.h_abs), ..u.clone() };
        let b = Unit { s0: m, w: self.measure(u.it, 0, m, u.s1, u.h_abs), glue: false, ..u.clone() };
        Some((a, b))
    }
}

struct Placed { x: f64, y: f64, w: f64, it: usize, text: Option<Vec<u16>> }   // 置いた 1 つ (位置・幅・もとの並びの番号・文字)
struct Line { units: Vec<Unit>, x0: f64, width: f64, last: bool }   // 1 行 (中の単位・左端・幅・段落の最後の行か)

/// 入力 d: [h, width, spacing, hAlign, 段組みか, type, count, width, gutter, auto, 高さの数, 高さ…, defHeight (無ければ NaN), 段落の数,
///   段落ごとに (column, indent, left, right, align, タブの数, (at, 種類 0 l・1 c・2 r)…, 字の並びの数, 並びごとに
///   (k 0 字・1 タブ・2 積み上げ, st.h, wf, trk, 書式の番号, 字: 位置・長さ / 積み上げ: #か・上の位置・長さ・下の位置・長さ))]
/// 出力 OUT_F64: [width, height, lines, 置いた数, (x, y, w, 並びの番号, 字の位置 (字でなければ -1), 長さ)…]、字は RESULT に UTF-16
fn layout(d: &[f64], s: &[u16], native: bool) -> (Vec<f64>, Vec<u16>) {
    let mut p = 0usize;
    let mut rd = || { let v = d.get(p).copied().unwrap_or(f64::NAN); p += 1; v };
    let (oh, owidth, spacing, halign) = (rd(), rd(), rd(), rd());
    let has_col = rd() != 0.0;
    let (ctype, ccount, cwidth, cgutter, cauto) = (rd(), rd(), rd(), rd(), rd() != 0.0);
    let nh = rd() as usize;
    let heights: Vec<f64> = (0..nh).map(|_| rd()).collect();
    let def_h = rd();
    let np = rd() as usize;
    struct P { column: bool, indent: f64, left: f64, right: f64, align: f64, tabs: Vec<(f64, u8)>, items: Vec<usize> }   // 段落 1 つ (段の区切りか・字下げ・左右の余白・揃え・タブ・中の並びの番号)
    let mut paras: Vec<P> = Vec::new();
    let mut items: Vec<LItem> = Vec::new();
    for _ in 0..np {
        let (column, indent, left, right, align) = (rd() != 0.0, rd(), rd(), rd(), rd());
        let nt = rd() as usize;
        let tabs: Vec<(f64, u8)> = (0..nt).map(|_| (rd(), rd() as u8)).collect();
        let ni = rd() as usize;
        let mut its = Vec::new();
        for _ in 0..ni {
            let (k, h, wf, trk, stid) = (rd() as u8, rd(), rd(), rd(), rd());
            let mut it = LItem { k, h, wf, trk, stid, s0: 0, s1: 0, hash: false, a0: 0, a1: 0, b0: 0, b1: 0 };
            if k == 0 { let (a, l) = (rd() as usize, rd() as usize); it.s0 = a; it.s1 = a + l; }
            if k == 2 { it.hash = rd() != 0.0; let (a, al, b, bl) = (rd() as usize, rd() as usize, rd() as usize, rd() as usize); it.a0 = a; it.a1 = a + al; it.b0 = b; it.b1 = b + bl; }
            its.push(items.len());
            items.push(it);
        }
        paras.push(P { column, indent, left, right, align, tabs, items: its });
    }
    let lay = Lay { s, items, native };
    let h = if oh > 0.0 { oh } else { 1.0 };
    let col = has_col && ctype > 0.0 && cwidth > 0.0;
    let wrap_w = if col { cwidth } else if owidth > 0.0 { owidth } else { 0.0 };
    let mut placed: Vec<Placed> = Vec::new();
    let (mut col_idx, mut y, mut max_w, mut line_count, mut max_y) = (0usize, 0.0f64, 0.0f64, 0usize, 0.0f64);
    let col_height = |i: usize| -> f64 {
        if !col { return f64::INFINITY; }
        if !cauto && !heights.is_empty() { let v = heights[i.min(heights.len() - 1)]; return if v != 0.0 && !v.is_nan() { v } else { f64::INFINITY }; }
        if def_h > 0.0 { def_h } else { f64::INFINITY }
    };
    let col_x = |i: usize| if col { i as f64 * (cwidth + cgutter) } else { 0.0 };
    for (pi, para) in paras.iter().enumerate() {
        if para.column && pi > 0 && col { col_idx += 1; y = 0.0; }
        let (left, right, first) = (para.left * h, para.right * h, (para.left + para.indent) * h);
        let mut units = lay.units_of(&para.items, oh);   // 字の高さは o.h のまま (0 や負でも 1 にしない。前と同じ)
        let align = if para.align != 0.0 && !para.align.is_nan() { para.align } else if halign == 2.0 { 3.0 } else if halign == 3.0 { 2.0 } else { 1.0 };
        let next_tab = |x: f64| -> (f64, u8) {
            for &t in &para.tabs { if t.0 * h > x + 1e-9 { return t; } }
            let step = 4.0 * h;
            (((x / step + 1e-9).floor() + 1.0) * step / h, 0)
        };
        let mut is_first = true;
        let mut lines: Vec<Line> = Vec::new();
        let mut idx = 0usize;
        if units.is_empty() { lines.push(Line { units: vec![], x0: first, width: 0.0, last: true }); }
        while idx < units.len() {
            let x0 = if is_first { first } else { left };
            let avail = if wrap_w > 0.0 { js_max(h, wrap_w - x0 - right) } else { f64::INFINITY };
            let row_start = idx;
            let mut row: Vec<Unit> = Vec::new();
            let mut x = 0.0f64;
            while idx < units.len() {
                let u = units[idx].clone();
                if u.kind == U_TAB {
                    let t = next_tab(x0 + x);
                    let mut nx = t.0 * h - x0;
                    if t.1 != 0 {
                        let mut seg_w = 0.0;
                        let mut j = idx + 1;
                        while j < units.len() && units[j].kind != U_TAB { seg_w += units[j].w; j += 1; }
                        nx = js_max(x, if t.1 == 2 { nx - seg_w } else { nx - seg_w / 2.0 });
                    }
                    row.push(Unit { x, w: js_max(0.0, nx - x), ..u });
                    x = js_max(x, nx);
                    idx += 1;
                    continue;
                }
                let has_ink = row.iter().any(|r| r.kind != U_SPACE && r.kind != U_TAB);
                if wrap_w > 0.0 && u.kind != U_SPACE && x + u.w > avail + 1e-9 {
                    if has_ink {
                        let mut b = idx;
                        while b > row_start && units[b].glue { b -= 1; }
                        if b > row_start && row[..b - row_start].iter().any(|r| r.kind != U_SPACE && r.kind != U_TAB) { row.truncate(b - row_start); idx = b; }
                        break;
                    }
                    if let Some((a, b)) = lay.split_long(&u, avail - x) {
                        units.splice(idx..idx + 1, [a.clone(), b]);
                        row.push(Unit { x, ..a });   // (TS はここで x に足すが、すぐ折るので使われない)
                        idx += 1;
                        break;
                    }
                }
                let uw = u.w;
                row.push(Unit { x, ..u });
                x += uw;
                idx += 1;
            }
            let mut end = row.len();
            while end > 0 && row[end - 1].kind == U_SPACE { end -= 1; }
            let w = if end > 0 { row[end - 1].x + row[end - 1].w } else { 0.0 };
            if idx < units.len() { while idx < units.len() && units[idx].kind == U_SPACE { idx += 1; } }
            row.truncate(end);
            lines.push(Line { units: row, x0, width: w, last: idx >= units.len() });
            is_first = false;
        }
        for ln in &lines {
            let mut lh = h;
            if spacing >= 0.0 { for u in &ln.units { lh = js_max(lh, u.h_abs); } }   // 【追加 0.13901】負の行送りは「正確に」: 大きい字があっても広げない
            let step = lh * spacing.abs();
            if col && y > 0.0 && y + lh > col_height(col_idx) + 1e-9 && (ctype != 1.0 || ccount.is_nan() || ccount < 1.0 || (col_idx as f64) < ccount - 1.0) { col_idx += 1; y = 0.0; }   // 固定の段は段の数まで。あふれた行は最後の段に続ける (AutoCAD の表示と見比べた)
            let base = y + lh;
            let box_w = if wrap_w > 0.0 { wrap_w - ln.x0 - right } else { 0.0 };
            let (mut shift, mut gap_add) = (0.0f64, 0.0f64);
            if box_w > 0.0 {
                if align == 2.0 { shift = box_w - ln.width; }
                else if align == 3.0 { shift = (box_w - ln.width) / 2.0; }
                else if (align == 4.0 && !ln.last) || align == 5.0 {
                    let n = ln.units.len() as f64 - 1.0;
                    if n > 0.0 && ln.width < box_w { gap_add = (box_w - ln.width) / n; }
                }
            }
            for (k, u) in ln.units.iter().enumerate() {
                if u.kind == U_TAB { continue; }
                let x = col_x(col_idx) + ln.x0 + u.x + shift + gap_add * k as f64;
                if (u.kind == U_TEXT || u.kind == U_SPACE)
                    && let Some(prev) = placed.last_mut()
                        && prev.text.is_some() && lay.items[prev.it].stid == lay.items[u.it].stid && prev.y == base && (prev.x + prev.w - x).abs() < 1e-6 * h {
                            prev.text.as_mut().unwrap().extend_from_slice(&s[u.s0..u.s1]);
                            prev.w += u.w;
                            continue;
                        }
                if u.kind == U_SPACE { continue; }
                placed.push(Placed { x, y: base, w: u.w, it: u.it, text: if u.kind == U_TEXT { Some(s[u.s0..u.s1].to_vec()) } else { None } });
            }
            let right0 = col_x(col_idx) + ln.x0 + js_max(ln.width + shift, 0.0);
            if right0 > max_w { max_w = right0; }
            y += step;
            if base > max_y { max_y = base; }
            line_count += 1;
        }
    }
    let width = if col { ccount * cwidth + js_max(0.0, ccount - 1.0) * cgutter } else if wrap_w > 0.0 { wrap_w } else { max_w };
    let mut o = vec![width, max_y, line_count as f64, placed.len() as f64];
    let mut txt: Vec<u16> = Vec::new();
    for pl in placed {
        o.extend_from_slice(&[pl.x, pl.y, pl.w, pl.it as f64]);
        match pl.text { Some(t) => { o.push(txt.len() as f64); o.push(t.len() as f64); txt.extend_from_slice(&t); } None => { o.push(-1.0); o.push(0.0); } }
    }
    (o, txt)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn cad_mtext_layout(dp: *const f64, dn: usize, sp: *const u16, sn: usize, native: u32) { unsafe {   // MTEXT の配置を計算して結果を OUT_F64 に出す
    let d = if dn == 0 { &[][..] } else { std::slice::from_raw_parts(dp, dn) };
    let s = if sn == 0 { &[][..] } else { std::slice::from_raw_parts(sp, sn) };
    let (o, t) = layout(d, s, native != 0);
    crate::OUT_F64 = o;
    let mut b = Vec::with_capacity(t.len() * 2);
    for c in t { b.extend_from_slice(&c.to_le_bytes()); }
    crate::set_result(b);
}}
