// 【追加 0.11271】DWG のファイルの情報 (R2004 からの区画 AcDb:SummaryInfo・AcDb:AppInfo) の読み。0.11262 までの
//   src/cad-engine/dwg-info.ts (InfoReader・readDwgSummaryInfo・readDwgAppInfo) を写した (写しは tests/unit/ref/dwg-info-ts.ts)。
//   並びは LibreDWG の summaryinfo.spec・appinfo.spec (GPLv3 以降、Copyright (C) 2019, 2020, 2023 Free Software Foundation, Inc.):
//   SummaryInfo: 文字 8 つ (T16)、編集時間・作成日時・更新日時 (日 RL・ミリ秒 RL)、カスタムの数 RS と (名前 T16・値 T16) の組
//   AppInfo (R2004): 名前 T16・数 RL・コメント T16・製品の情報 T16・版 T16
//   AppInfo (R2007 から): 版の印 RL・名前 T16・数 RL・16 バイト・版 T16・16 バイト・コメント T16・16 バイト・製品の情報 T16 (XML)
//   T16 は R2004 が 長さ RS + 図面の文字コードのバイト、R2007 からは 長さ RS + UTF-16LE の字。字にするのは textdec.rs (TextDecoder と同じ)。
// 読めない所があれば、そこまでの値を返す。
use crate::base::jsutil::js_ws;

const VERSION_TEXT_MAX: usize = 256;   // 【0.5241】AppInfo の版の字として形を見る長さの上限

struct Rd<'a> { u: &'a [u8], p: usize, ver: i32, label: &'a [u16], max_chars: usize }   // 図面のプロパティの読み手 (版によって文字の書き方が違う)
impl<'a> Rd<'a> {
    fn need(&self, n: usize) -> Option<()> { if self.p + n > self.u.len() { None } else { Some(()) } }   // あと n バイトあるか (無ければ None)
    fn rs(&mut self) -> Option<u32> { self.need(2)?; let v = u16::from_le_bytes([self.u[self.p], self.u[self.p + 1]]) as u32; self.p += 2; Some(v) }   // 16 ビット整数を読んで進む
    fn rl(&mut self) -> Option<u32> { self.need(4)?; let v = u32::from_le_bytes(self.u[self.p..self.p + 4].try_into().unwrap()); self.p += 4; Some(v) }   // 32 ビット整数を読んで進む
    fn skip(&mut self, n: usize) -> Option<()> { self.need(n)?; self.p += n; Some(()) }   // n バイト飛ばす (足りなければ None)
    /// 長さ RS の文字。後ろの NUL を外し、制御文字を除き、前後の空白を外す (JS の trim)
    fn t16(&mut self) -> Option<Vec<u16>> {
        let n = self.rs()? as usize;
        if n > self.max_chars { return None; }
        let len = if self.ver >= 21 { n * 2 } else { n };
        self.need(len)?;
        let b = &self.u[self.p..self.p + len];
        self.p += len;
        let s = if self.ver >= 21 { crate::base::textdec::decode16(encoding_rs::UTF_16LE, b, false)? }
            else { crate::base::textdec::td(b, self.label, false).or_else(|| crate::base::textdec::decode16(encoding_rs::WINDOWS_1252, b, false))? };
        Some(clean(s))
    }
    fn time(&mut self) -> Option<f64> { let d = self.rl()? as f64; let ms = self.rl()? as f64; Some(if ms < 864e5 { d + ms / 864e5 } else { f64::NAN }) }   // ユリウス日とミリ秒を日数にする (ミリ秒が 1 日以上なら NaN)
}
fn ws(c: u16) -> bool { char::from_u32(c as u32).is_some_and(js_ws) }   // JS の空白文字か
/// s.replace(/\0+$/, '').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '').trim()
fn clean(mut s: Vec<u16>) -> Vec<u16> {
    while s.last() == Some(&0) { s.pop(); }
    s.retain(|&c| !(c <= 8 || c == 0x0B || c == 0x0C || (0x0E..=0x1F).contains(&c)));
    let mut i = 0; let mut j = s.len();
    while i < j && ws(s[i]) { i += 1; }
    while j > i && ws(s[j - 1]) { j -= 1; }
    s[i..j].to_vec()
}
fn word(c: u16) -> bool { c < 128 && ((c as u8).is_ascii_alphanumeric() || c == b'_' as u16) }   // 単語の字か (ASCII の英数字・_)
fn lower(c: u16) -> u16 { if (b'A' as u16..=b'Z' as u16).contains(&c) { c + 32 } else { c } }   // 英大文字を小文字に
/// /<ProductInformation\b/i
fn has_product(t: &[u16]) -> bool {
    let k: Vec<u16> = "<productinformation".encode_utf16().collect();
    (0..t.len()).any(|i| i + k.len() <= t.len() && t[i..i + k.len()].iter().zip(&k).all(|(&a, &b)| lower(a) == b) && (i + k.len() == t.len() || !word(t[i + k.len()])))
}
/// /^[\w®() .-]*\d+(\.\w+)+[\w() .-]*$/
fn version_like(t: &[u16]) -> bool {
    let a = |c: u16| word(c) || c == 0xAE || c == b'(' as u16 || c == b')' as u16 || c == b' ' as u16 || c == b'.' as u16 || c == b'-' as u16;
    let b = |c: u16| word(c) || c == b'(' as u16 || c == b')' as u16 || c == b' ' as u16 || c == b'.' as u16 || c == b'-' as u16;
    let dig = |c: u16| (b'0' as u16..=b'9' as u16).contains(&c);
    // 状態: 0 頭の並び、1 数字の前、2 数字の中、3 「.」の後、4 「.」の後の字の中、5 後ろの並び
    let close = |s: &mut [bool; 6]| { if s[0] { s[1] = true; } if s[4] { s[5] = true; } };
    let mut s = [true, false, false, false, false, false];
    close(&mut s);
    for &c in t {
        let mut n = [false; 6];
        if s[0] && a(c) { n[0] = true; }
        if (s[1] || s[2]) && dig(c) { n[2] = true; }
        if (s[2] || s[4]) && c == b'.' as u16 { n[3] = true; }
        if (s[3] || s[4]) && word(c) { n[4] = true; }
        if s[5] && b(c) { n[5] = true; }
        close(&mut n);
        s = n;
        if !s.iter().any(|&x| x) { return false; }
    }
    s[5]
}
/// /\b{key}\s*=\s*"([^"]{1,max})"/i の最初の一致の中身
fn attr(t: &[u16], key: &str, max: usize) -> Option<Vec<u16>> {
    let k: Vec<u16> = key.encode_utf16().collect();
    let q = b'"' as u16;
    for i in 0..t.len() {
        if i + k.len() > t.len() || !t[i..i + k.len()].iter().zip(&k).all(|(&a, &b)| lower(a) == b) { continue; }
        if i > 0 && word(t[i - 1]) { continue; }   // \b (key は字で始まる)
        let mut p = i + k.len();
        while p < t.len() && ws(t[p]) { p += 1; }
        if p >= t.len() || t[p] != b'=' as u16 { continue; }
        p += 1;
        while p < t.len() && ws(t[p]) { p += 1; }
        if p >= t.len() || t[p] != q { continue; }
        p += 1;
        let st = p;
        while p < t.len() && t[p] != q && p - st < max { p += 1; }
        if p < t.len() && t[p] == q && p > st { return Some(t[st..p].to_vec()); }
    }
    None
}
fn trim(s: &[u16]) -> Vec<u16> { let mut i = 0; let mut j = s.len(); while i < j && ws(s[i]) { i += 1; } while j > i && ws(s[j - 1]) { j -= 1; } s[i..j].to_vec() }   // 前後の空白を外す

/// AcDb:SummaryInfo (kind 0) か AcDb:AppInfo (kind 1) を読む。lp・ln = 図面の文字コードの名前 (UTF-16、TextDecoder の名前。無ければ 0 個)。
/// 字は RESULT に UTF-16 LE で続けて置き、OUT_F64 に長さ (無いものは -1) と数を置く。
///   kind 0: [字 8 つの長さ, 編集時間, 作成, 更新 (無ければ NaN), カスタムの数 c (無ければ 0), (名前の長さ, 値の長さ) × c]
///   kind 1: [アプリの名前の長さ, 版の長さ]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dwg_info(ptr: *const u8, n: usize, ver: i32, kind: u32, lp: *const u16, ln: usize, max_chars: u32, max_props: u32) { unsafe {
    let u = if n == 0 { &[][..] } else { std::slice::from_raw_parts(ptr, n) };
    let label = if ln == 0 { &[][..] } else { std::slice::from_raw_parts(lp, ln) };
    let o = &mut *(&raw mut crate::OUT_F64);
    o.clear();
    let mut res: Vec<u16> = Vec::new();
    let mc = max_chars as usize;
    if kind == 0 {
        let mut r = Rd { u, p: 0, ver, label, max_chars: mc };
        let mut lens = [-1.0f64; 8];
        let mut tail: Vec<f64> = vec![f64::NAN, f64::NAN, f64::NAN, 0.0];
        let _ = (|| -> Option<()> {
            for l in lens.iter_mut() { let s = r.t16()?; if !s.is_empty() { *l = s.len() as f64; res.extend_from_slice(&s); } }
            let (edit, cre, upd) = (r.time()?, r.time()?, r.time()?);
            if (0.0..1e6).contains(&edit) { tail[0] = edit; }
            // 日付が 0 (書かれていない) のときは出さない。ユリウス日の 2,000,000 は西暦前なので、それより後だけ
            if cre > 2e6 && cre < 3e6 { tail[1] = cre; }
            if upd > 2e6 && upd < 3e6 { tail[2] = upd; }
            let c = r.rs()?;
            if c > max_props { return None; }
            let mut pairs: Vec<f64> = Vec::new();
            let mut txt: Vec<u16> = Vec::new();
            for _ in 0..c {
                let tag = r.t16()?; let val = r.t16()?;
                if !tag.is_empty() || !val.is_empty() { pairs.push(tag.len() as f64); pairs.push(val.len() as f64); txt.extend_from_slice(&tag); txt.extend_from_slice(&val); }
            }
            tail[3] = (pairs.len() / 2) as f64; tail.extend_from_slice(&pairs); res.extend_from_slice(&txt);
            Some(())
        })();
        o.extend_from_slice(&lens); o.extend_from_slice(&tail);
    } else {
        let mut version: Vec<u16> = Vec::new();
        let mut product: Vec<u16> = Vec::new();
        let head = if u.len() >= 4 { u32::from_le_bytes(u[0..4].try_into().unwrap()) } else { 0 };
        let _ = (|| -> Option<()> {
            if ver >= 21 || head == 2 || head == 3 {
                let mut r = Rd { u, p: 0, ver: 21, label, max_chars: mc };
                r.rl()?; r.t16()?;
                let c = r.rl()?.min(8);
                // 並びは 版・コメント・製品の情報 (XML) の順が多いが、製品の情報が先に来る版もある。中身で見分ける
                for _ in 0..c {
                    r.skip(16)?;
                    let t = r.t16()?;
                    if has_product(&t) { product = t; }
                    else if version.is_empty() && t.len() <= VERSION_TEXT_MAX && version_like(&t) { version = t; }
                }
            } else {
                let mut r = Rd { u, p: 0, ver, label, max_chars: mc };
                r.t16()?; r.rl()?; r.t16()?;
                product = r.t16()?;
                version = r.t16()?;
            }
            Some(())
        })();
        let app = attr(&product, "name", 80).map(|m| trim(&m));
        if version.is_empty() && let Some(bv) = attr(&product, "build_version", 60) { version = bv; }
        let ok = !version.is_empty() && version.len() <= 60 && version.iter().all(|&c| c > 0x1F && c != b'<' as u16 && c != b'>' as u16);
        match app { Some(a) => { o.push(a.len() as f64); res.extend_from_slice(&a); } None => o.push(-1.0) }
        if ok { let v = trim(&version); o.push(v.len() as f64); res.extend_from_slice(&v); } else { o.push(-1.0); }
    }
    crate::set_result(res.iter().flat_map(|c| c.to_le_bytes()).collect());
}}
