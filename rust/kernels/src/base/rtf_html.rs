// RTF に包まれた元の HTML・文字の本文を取り出す ([MS-OXRTFEX] 2.2.3)。Outlook のメール (.msg) は HTML の本文を
// 圧縮 RTF の中だけに持つことがある。見出しに \fromhtml1 (元は HTML) か \fromtext (元は文字) がある RTF だけを扱う。
//  ・\*\htmltag の中はそのまま写す。外の文字は写し、\htmlrtf で囲まれた所 (RTF の飾り) と、文字の出ない行き先は飛ばす。
//  ・\'hh の文字は、htmltag の中は \ansicpg、外は今の字体の \fcharset のコードページで読む。
use std::collections::HashMap;

use encoding_rs::Encoding;

const MAX_DEPTH: usize = 512;   // 波かっこの入れ子の上限 (超えた分は状態を保存しない)

#[derive(Clone, Copy, PartialEq)]
enum Dest { Body, Tag, FontTable, Skip }

#[derive(Clone, Copy)]
struct State { dest: Dest, off: bool, font: i32, uc: usize }   // off は \htmlrtf で隠している間

struct Out { s: String, bytes: Vec<u8>, enc: &'static Encoding, high: Option<u16> }

impl Out {
    fn flush(&mut self) {
        if !self.bytes.is_empty() { self.s.push_str(&self.enc.decode_without_bom_handling(&self.bytes).0); self.bytes.clear(); }
    }
    fn byte(&mut self, b: u8, enc: &'static Encoding) {   // 同じコードページが続く間はためて、2 バイト文字を割らない
        if enc != self.enc { self.flush(); self.enc = enc; }
        self.high = None;
        self.bytes.push(b);
    }
    fn text(&mut self, t: &str) { self.flush(); self.high = None; self.s.push_str(t); }
    fn unit(&mut self, u: u16) {   // \uN の 1 単位 (サロゲートは 2 つで 1 字)
        self.flush();
        match (self.high.take(), u) {
            (_, 0xD800..=0xDBFF) => self.high = Some(u),
            (Some(h), 0xDC00..=0xDFFF) => self.s.extend(char::from_u32(0x10000 + ((u32::from(h) - 0xD800) << 10) + (u32::from(u) - 0xDC00))),
            _ => self.s.extend(char::from_u32(u32::from(u))),
        }
    }
}

fn charset_page(charset: i32) -> Option<u32> {   // \fcharset の番号 → コードページ
    Some(match charset { 0 => 1252, 128 => 932, 129 => 949, 134 => 936, 136 => 950, 161 => 1253, 162 => 1254, 163 => 1258, 177 => 1255, 178 => 1256, 186 => 1257, 204 => 1251, 222 => 874, 238 => 1250, _ => return None })
}

/// 包まれた本文を取り出す。返すのは (HTML か, 中身)。包まれた RTF でなければ None
pub fn deencapsulate(rtf: &[u8], code_page: &dyn Fn(u32) -> Option<&'static Encoding>) -> Option<(bool, String)> {
    if !rtf.starts_with(b"{\\rtf1") { return None; }
    let head = &rtf[..rtf.len().min(512)];
    let has = |w: &[u8]| head.windows(w.len()).any(|x| x == w);
    let html = has(b"\\fromhtml1");
    if !html && !has(b"\\fromtext") { return None; }
    let mut st = State { dest: Dest::Body, off: false, font: -1, uc: 1 };
    let mut stack: Vec<State> = Vec::new();
    let mut deep = 0usize;
    let mut ansi = code_page(1252)?;
    let mut fonts: HashMap<i32, &'static Encoding> = HashMap::new();
    let mut def_font = -1;
    let mut o = Out { s: String::new(), bytes: Vec::new(), enc: ansi, high: None };
    let mut skip = 0usize;   // \uN の後の代わりの文字の残り
    let mut star = false;    // 直前が \* (知らない行き先なら群ごと飛ばす)
    let mut i = 0usize;
    let n = rtf.len();
    while i < n {
        let c = rtf[i];
        i += 1;
        let current = |st: &State, fonts: &HashMap<i32, &'static Encoding>, ansi| if st.dest == Dest::Tag { ansi } else { fonts.get(&st.font).copied().unwrap_or(ansi) };
        let shown = st.dest == Dest::Tag || (st.dest == Dest::Body && !st.off);
        match c {
            b'{' => { skip = 0; star = false; if stack.len() < MAX_DEPTH { stack.push(st); } else { deep += 1; } }
            b'}' => { skip = 0; star = false; if deep > 0 { deep -= 1; } else { st = stack.pop()?; if stack.is_empty() { break; } } }
            b'\r' | b'\n' => {}
            b'\\' => {
                let Some(&d) = rtf.get(i) else { break };
                if d.is_ascii_alphabetic() {
                    let a = i;
                    while i < n && rtf[i].is_ascii_alphabetic() && i - a < 32 { i += 1; }
                    let word = &rtf[a..i];
                    let neg = rtf.get(i) == Some(&b'-');
                    if neg { i += 1; }
                    let mut num: Option<i32> = None;
                    while i < n && rtf[i].is_ascii_digit() { num = Some(num.unwrap_or(0).saturating_mul(10).saturating_add(i32::from(rtf[i] - b'0'))); i += 1; }
                    if neg { num = num.map(|v| -v); }
                    if rtf.get(i) == Some(&b' ') { i += 1; }
                    let was_star = std::mem::take(&mut star);
                    if word == b"bin" { i = i.saturating_add(num.unwrap_or(0).max(0) as usize).min(n); skip = skip.saturating_sub(1); continue; }
                    if skip > 0 { skip -= 1; continue; }
                    match word {
                        b"htmltag" if html && st.dest != Dest::Skip => st.dest = Dest::Tag,
                        _ if was_star => st.dest = Dest::Skip,
                        b"ansicpg" => if let Some(e) = num.and_then(|v| code_page(v as u32)) { ansi = e; },
                        b"deff" => { def_font = num.unwrap_or(-1); st.font = def_font; }
                        b"fonttbl" => st.dest = Dest::FontTable,
                        b"colortbl" | b"stylesheet" | b"info" | b"pict" | b"object" | b"listtable" | b"listoverridetable" | b"header" | b"footer" | b"footnote" => st.dest = Dest::Skip,
                        b"f" => st.font = num.unwrap_or(-1),
                        b"plain" => st.font = def_font,
                        b"fcharset" if st.dest == Dest::FontTable => if let Some(e) = num.and_then(charset_page).and_then(|p| code_page(p)) { fonts.insert(st.font, e); },
                        b"cpg" if st.dest == Dest::FontTable => if let Some(e) = num.and_then(|v| code_page(v as u32)) { fonts.insert(st.font, e); },
                        b"htmlrtf" => st.off = num != Some(0),
                        b"uc" => st.uc = num.unwrap_or(1).clamp(0, 32) as usize,
                        b"u" => { if let Some(v) = num { if shown { o.unit(v as u16); } skip = st.uc; } }
                        b"par" | b"line" if shown => o.text("\r\n"),
                        b"tab" if shown => o.text("\t"),
                        b"lquote" if shown => o.text("\u{2018}"),
                        b"rquote" if shown => o.text("\u{2019}"),
                        b"ldblquote" if shown => o.text("\u{201C}"),
                        b"rdblquote" if shown => o.text("\u{201D}"),
                        b"bullet" if shown => o.text("\u{2022}"),
                        b"endash" if shown => o.text("\u{2013}"),
                        b"emdash" if shown => o.text("\u{2014}"),
                        _ => {}
                    }
                } else {
                    i += 1;
                    if d == b'*' { star = true; continue; }
                    let mut byte = None;
                    if d == b'\'' {
                        let hex = |k: usize| rtf.get(k).and_then(|&h| (h as char).to_digit(16));
                        if let (Some(h), Some(l)) = (hex(i), hex(i + 1)) { byte = Some((h * 16 + l) as u8); i += 2; }
                    }
                    if skip > 0 { skip -= 1; continue; }
                    if !shown { continue; }
                    match d {
                        b'\'' => if let Some(b) = byte { let e = current(&st, &fonts, ansi); o.byte(b, e); },
                        b'\\' | b'{' | b'}' => { let e = current(&st, &fonts, ansi); o.byte(d, e); }
                        b'~' => o.text("\u{A0}"),
                        b'_' => o.text("\u{2011}"),
                        b'\r' | b'\n' => o.text("\r\n"),
                        _ => {}
                    }
                }
            }
            _ => {
                if skip > 0 { skip -= 1; continue; }
                if shown { let e = current(&st, &fonts, ansi); o.byte(c, e); }
            }
        }
    }
    o.flush();
    if o.s.is_empty() { None } else { Some((html, o.s)) }
}
