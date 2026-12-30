// 【追加 0.10718】Excel の表示形式 (src/office-core/numfmt.ts の NumFmt.format・isDateCode・general) を Rust に移した。
// 0.10717 までの TypeScript は tests/unit/ref/numfmt-ts.ts。書式の字は UTF-16 のまま扱う (文字の区分の字・書式の中の文字を変えない)。
// 数の字は JS と同じ決まりで作る: String(x) は js_num_str、toPrecision・toExponential は正確な 10 進の桁で真ん中は大きい方へ、
// Number(字) は js_number、Math.round は js_round、Math.log10 と ** は JS の Math を import して同じ値にする。
// 日付は Date.UTC・getUTC… と同じ暦 (先発グレゴリオ暦、±8.64e15 ms の外は NaN)。
// 書式は区分の並びにして部品の中に覚え (numfmt_compile が番号を返す)、値ごとに番号で呼ぶ (書式の字を毎回写さない)。
use std::vec::Vec;
use crate::base::jsnum::{js_number, js_round};
use crate::base::jsutil::js_ws;

#[link(wasm_import_module = "env")]
unsafe extern "C" {
    fn js_pow(a: f64, b: f64) -> f64;   // JS の Math.pow を呼ぶ (wasm の外の部品)
    fn js_log10(x: f64) -> f64;   // JS の Math.log10 を呼ぶ (wasm の外の部品)
}
fn pow(a: f64, b: f64) -> f64 { unsafe { js_pow(a, b) } }   // JS の Math.pow (結果を JS と同じにするため JS 側を呼ぶ)
fn log10(x: f64) -> f64 { unsafe { js_log10(x) } }   // JS の Math.log10

type W = Vec<u16>;   // UTF-16 の文字
fn w(s: &str) -> W { s.encode_utf16().collect() }   // &str を UTF-16 の並び W にする
fn push(o: &mut W, s: &str) { o.extend(s.encode_utf16()); }   // &str を UTF-16 にして o の末尾に足す
fn ns(v: f64) -> String { crate::base::jsutil::js_num_str(v) }   // 数を JS の String(数) と同じ文字にする
fn wn(v: f64) -> W { w(&ns(v)) }   // 数を JS と同じ文字にして UTF-16 で返す
fn pad_start(s: W, n: f64, c: u16) -> W {   // JS の padStart (長さ n に c で左を埋める)
    if !(n > s.len() as f64) { return s; }
    let mut o = vec![c; n as usize - s.len()];
    o.extend(s);
    o
}
fn is_digit(u: u16) -> bool { (0x30..=0x39).contains(&u) }   // ASCII の数字か
fn uws(u: u16) -> bool { char::from_u32(u as u32).is_some_and(js_ws) }   // JS の空白文字か
/// Number(字) (字は ASCII の数の形。ほかの字があれば NaN)
fn num_of(s: &str) -> f64 { js_number(s.as_bytes()) }
fn lossy(s: &[u16]) -> String { String::from_utf16_lossy(s) }   // UTF-16 を文字列にする (壊れた並びは置き換え文字)
fn ci_at(s: &[u16], i: usize, word: &str) -> bool {   // s の位置 i が word と (ASCII の大文字小文字を区別せず) 一致するか
    let b = word.as_bytes();
    i + b.len() <= s.len() && b.iter().enumerate().all(|(k, &c)| { let x = s[i + k]; x < 128 && (x as u8).eq_ignore_ascii_case(&c) })
}
fn at(s: &[u16], i: usize, word: &str) -> bool { let x = w(word); i + x.len() <= s.len() && s[i..i + x.len()] == x[..] }   // s の位置 i が word と一致するか
fn index_of(s: &[u16], c: u16, from: usize) -> Option<usize> { (from..s.len()).find(|&i| s[i] == c) }   // 位置 from 以降で c が最初に現れる位置

// ---- JS の数の字 ----------------------------------------------------------------------------------
/// x (> 0、有限) を有効 n 桁に丸めた桁と 10 の指数 (真ん中は大きい方へ。JS の toPrecision・toExponential と同じ)
fn sig_digits(x: f64, n: usize) -> (Vec<u8>, i32) {
    // 早道: 元に戻る最も短い桁 (k 桁) が n 桁以下なら、それが n 桁に丸めた値 (n ≤ 15 では 1 ulp が n 桁目の 1 より小さいので、
    // 短い桁はいちばん近い n 桁の点で、真ん中にもならない)。n 桁より長くても、捨てる最初の桁が 0〜2・7〜9 なら向きは決まる
    // (短い桁と本当の値の差は 1 ulp の半分 = n 桁目の 0.111 以下)
    let sh = format!("{x:e}");
    let (m, e) = sh.split_once('e').unwrap();
    let mut d: Vec<u8> = m.bytes().filter(|c| c.is_ascii_digit()).collect();
    let mut e: i32 = e.parse().unwrap();
    if n <= 15 && x >= f64::MIN_POSITIVE && (d.len() <= n || d[n] <= b'2' || d[n] >= b'7') {   // 非正規化数は桁が粗いので早道にしない
        let up = d.len() > n && d[n] >= b'5';
        d.resize(n, b'0');
        if up { e += carry(&mut d); }
        return (d, e);
    }
    let s = format!("{:.*e}", n - 1 + 25, x);
    let (m, e2) = s.split_once('e').unwrap();
    e = e2.parse().unwrap();
    let all: Vec<u8> = m.bytes().filter(|c| c.is_ascii_digit()).collect();
    let mut d: Vec<u8> = all[..n].to_vec();
    if all[n] >= b'5' { e += carry(&mut d); }
    (d, e)
}
/// 10 進の桁の並びの最後に 1 を足す (桁があふれたら 100… にして 1 を返す)
fn carry(d: &mut Vec<u8>) -> i32 {
    let mut i = d.len();
    loop {
        if i == 0 { d.insert(0, b'1'); d.pop(); return 1; }
        i -= 1;
        if d[i] == b'9' { d[i] = b'0'; } else { d[i] += 1; return 0; }
    }
}
pub(crate) fn to_precision(x: f64, p: usize) -> String {   // JS の Number.prototype.toPrecision(p) と同じ文字にする (有効数字 p 桁。有限でなければ NaN・Infinity の文字、0 は 0.000… の形)
    if !x.is_finite() { return ns(x); }
    if x == 0.0 { return if p > 1 { format!("0.{}", "0".repeat(p - 1)) } else { "0".into() }; }
    let neg = x < 0.0;
    let (d, e) = sig_digits(x.abs(), p);
    let d = String::from_utf8(d).unwrap();
    let body = if e < -6 || e >= p as i32 {
        format!("{}{}e{}{}", &d[..1], if p > 1 { format!(".{}", &d[1..]) } else { String::new() }, if e >= 0 { "+" } else { "-" }, e.abs())
    } else if e >= 0 {
        let k = (e + 1) as usize;
        if p > k { format!("{}.{}", &d[..k], &d[k..]) } else { d.clone() }
    } else { format!("0.{}{}", "0".repeat((-(e + 1)) as usize), d) };
    if neg { format!("-{body}") } else { body }
}
fn to_exponential(x: f64, f: usize) -> String {   // JS の toExponential (小数部 f 桁)
    if !x.is_finite() { return ns(x); }
    let neg = x < 0.0;
    let (d, e) = if x == 0.0 { (vec![b'0'; f + 1], 0) } else { sig_digits(x.abs(), f + 1) };
    let d = String::from_utf8(d).unwrap();
    let body = format!("{}{}e{}{}", &d[..1], if f > 0 { format!(".{}", &d[1..]) } else { String::new() }, if e >= 0 { "+" } else { "-" }, e.abs());
    if neg { format!("-{body}") } else { body }
}
/// a.split('e') の [0] と [1] (無ければ既定)
fn split_e<'a>(s: &'a str, def: &'a str) -> (&'a str, &'a str) {
    match s.find('e') { Some(i) => { let r = &s[i + 1..]; (&s[..i], r.split('e').next().unwrap_or(r)) } None => (s, def) }
}

// ---- 日付 (Date.UTC・getUTC…) -----------------------------------------------------------------------
fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {   // 年月日 (月は 1 始まり) を 1970-01-01 からの日数に
    let y = if m <= 2 { y - 1 } else { y };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146097 + doe - 719468
}
/// Date.UTC(y, m (0 起点), d)。月は年に繰り入れる (JS と同じ)。NaN が入れば NaN
fn date_utc(y: f64, m: f64, d: f64) -> f64 {
    if !(y.is_finite() && m.is_finite() && d.is_finite()) { return f64::NAN; }
    let (y, m, d) = (y.trunc(), m.trunc(), d.trunc());
    let ym = y + (m / 12.0).floor();
    let mn = ((m % 12.0) + 12.0) % 12.0;
    if ym.abs() > 400000.0 { return f64::NAN; }
    let day = days_from_civil(ym as i64, mn as i64 + 1, 1) as f64 + d - 1.0;
    let t = day * 86400000.0;
    if t.abs() > 8.64e15 { f64::NAN } else { t }
}
/// new Date(t) の UTC の年・月 (1 起点)・日・曜日。範囲の外は NaN
fn civil(t: f64) -> (f64, f64, f64, f64) {
    if !(t.is_finite() && t.abs() <= 8.64e15) { return (f64::NAN, f64::NAN, f64::NAN, f64::NAN); }
    let z = (t / 86400000.0).floor() as i64;
    let wd = ((z + 4) % 7 + 7) % 7;
    let z2 = z + 719468;
    let era = if z2 >= 0 { z2 } else { z2 - 146096 } / 146097;
    let doe = z2 - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    ((if m <= 2 { y + 1 } else { y }) as f64, m as f64, d as f64, wd as f64)
}

// ---- 書式の字の並び ----------------------------------------------------------------------------------
#[derive(Clone, Copy, PartialEq)]
enum TT { Lit, D, Dot, Comma, Pct, At, Exp, Slash, Dt, El, Fs, Ampm, Gen }   // 表示形式の字句の種類 (字そのまま・数の桁・小数点・桁の区切り・%・@・指数・分数・日付・経過時間・秒の小数・午前午後・標準)
#[derive(Clone)]
struct Tok { t: TT, s: W, c: u16, n: f64, u: u16, f: u8, plus: bool, min: bool }
fn tok(t: TT) -> Tok { Tok { t, s: Vec::new(), c: 0, n: 0.0, u: 0, f: 0, plus: false, min: false } }   // 種類 t の空の字句を作る
#[derive(Clone)]
struct Cond { op: &'static str, v: f64 }   // 区分の条件 (比べ方と値。[>=100] など)
#[derive(Clone)]
struct Sec {   // 表示形式の区分 1 つ (字句と、色・条件・日付か・桁の数など)
    toks: Vec<Tok>, color: i32, cond: Option<Cond>, is_date: bool, is_text: bool, is_general: bool, jp: bool, gannen: bool, has_digits: bool, has_ampm: bool,
    dbnum: u32, place: bool, lo: bool, man: bool,
    pct: f64, frac: bool, thousands: bool, scale: f64, dec: f64, dot_at: i64, exp_at: i64, int_end: usize,
}
const COLOR_NAMES: [(&str, i32); 16] = [("black", 0), ("blue", 4), ("cyan", 7), ("green", 3), ("magenta", 6), ("red", 2), ("white", 1), ("yellow", 5),
    ("黒", 0), ("青", 4), ("水", 7), ("緑", 3), ("紫", 6), ("赤", 2), ("白", 1), ("黄", 5)];
/// Object.prototype の名前 (JS の COLORS[名前] が関数になり、色の欄に関数が入っていた。ここでは色なしにする = 認めた違い)
const PROTO: [&str; 12] = ["constructor", "__proto__", "__defineGetter__", "__defineSetter__", "hasOwnProperty", "__lookupGetter__", "__lookupSetter__",
    "isPrototypeOf", "propertyIsEnumerable", "toString", "valueOf", "toLocaleString"];
/// 色の番号 (XL_INDEXED の位置 + 1、色なし 0)。名前でなければ None
fn color_of(body: &[u16]) -> Option<i32> {
    let raw = lossy(body);
    let low = raw.to_lowercase();
    for (n, i) in COLOR_NAMES { if low == n || raw == n { return Some(i + 1); } }
    if PROTO.contains(&low.as_str()) || PROTO.contains(&raw.as_str()) { return Some(0); }
    None
}
fn el_body(b: &[u16]) -> bool {   // 経過時間の字句 (h・m・s の同じ字の並び) か
    !b.is_empty() && b[0] < 128 && matches!((b[0] as u8).to_ascii_lowercase(), b'h' | b'm' | b's') && b.iter().all(|&x| x < 128 && (x as u8).eq_ignore_ascii_case(&(b[0] as u8)))
}

fn split_sections(code: &[u16]) -> Vec<W> {   // 表示形式コードを ; で区分けに分ける。"…"・\ の次の 1 字・[…] の中の ; は区切りにしない
    let mut out = Vec::new();
    let (mut cur, mut q, mut br) = (Vec::new(), false, false);
    let mut i = 0;
    while i < code.len() {
        let c = code[i];
        if q { cur.push(c); if c == b'"' as u16 { q = false; } i += 1; continue; }
        if c == b'"' as u16 { q = true; cur.push(c); i += 1; continue; }
        if c == b'\\' as u16 && i + 1 < code.len() { cur.push(c); i += 1; cur.push(code[i]); i += 1; continue; }
        if br { cur.push(c); if c == b']' as u16 { br = false; } i += 1; continue; }
        if c == b'[' as u16 { br = true; cur.push(c); i += 1; continue; }
        if c == b';' as u16 { out.push(std::mem::take(&mut cur)); i += 1; continue; }
        cur.push(c);
        i += 1;
    }
    out.push(cur);
    out
}

fn has_ci(s: &[u16], word: &str) -> bool { (0..s.len()).any(|i| ci_at(s, i, word)) }   // s の中に word が (大文字小文字を区別せず) 含まれるか
fn parse_section(s0: &[u16]) -> Sec {   // 区分け 1 つを字句に分けて Sec にする。システムの日付・時刻の指定 ([$-F800] など) は書式の文字に置き換える
    let mut s: W = s0.to_vec();
    let sys = if has_ci(&s, "[$-f800]") || has_ci(&s, "[$-x-sysdate]") { "[$-411]yyyy\"年\"m\"月\"d\"日\"dddd" }
        else if has_ci(&s, "[$-f400]") || has_ci(&s, "[$-x-systime]") { "h:mm:ss" } else { "" };
    if !sys.is_empty() {
        // (s.match(/\[[^\]$]*\]/g) || []).filter(b => !/^\[(h+|m+|s+)\]$/i.test(b)).join('') + sys
        let mut keep: W = Vec::new();
        let mut i = 0;
        while i < s.len() {
            if s[i] == b'[' as u16 {
                let mut j = i + 1;
                while j < s.len() && s[j] != b']' as u16 && s[j] != b'$' as u16 { j += 1; }
                if j < s.len() && s[j] == b']' as u16 {
                    if !el_body(&s[i + 1..j]) { keep.extend_from_slice(&s[i..=j]); }
                    i = j + 1;
                    continue;
                }
            }
            i += 1;
        }
        push(&mut keep, sys);
        s = keep;
    }
    let mut sec = Sec { toks: Vec::new(), color: 0, cond: None, is_date: false, is_text: false, is_general: false, jp: false, gannen: false, has_digits: false,
        has_ampm: false, dbnum: 0, place: false, lo: false, man: false, pct: 0.0, frac: false, thousands: false, scale: 0.0, dec: 0.0, dot_at: -1, exp_at: -1, int_end: 0 };
    fn lit(t: &mut Vec<Tok>, x: &[u16]) {   // 文字そのままの字句を足す (直前が同じ種類なら続けてつなぐ)
        if let Some(l) = t.last_mut() && l.t == TT::Lit { l.s.extend_from_slice(x); return; }
        let mut k = tok(TT::Lit);
        k.s = x.to_vec();
        t.push(k);
    }
    let n = s.len();
    let mut i = 0;
    while i < n {
        let c = s[i];
        let ch = |x: u8| c == x as u16;
        if ch(b'"') {
            match index_of(&s, b'"' as u16, i + 1) { Some(j) => { lit(&mut sec.toks, &s[i + 1..j]); i = j + 1; } None => { lit(&mut sec.toks, &s[i + 1..]); i = n; } }
            continue;
        }
        if ch(b'\\') { let x: W = if i + 1 < n { vec![s[i + 1]] } else { Vec::new() }; lit(&mut sec.toks, &x); i += 2; continue; }
        if ch(b'_') { lit(&mut sec.toks, &[b' ' as u16]); i += 2; continue; }
        if ch(b'*') { i += 2; continue; }
        if ch(b'[') {
            let j = index_of(&s, b']' as u16, i);
            let body: W = match j { Some(j) => s[i + 1..j].to_vec(), None => s[i + 1..].to_vec() };
            i = match j { Some(j) => j + 1, None => n };
            if let Some(col) = color_of(&body) { sec.color = col; continue; }
            // /^color\s*(\d+)$/i
            if ci_at(&body, 0, "color") {
                let mut k = 5;
                while k < body.len() && uws(body[k]) { k += 1; }
                if k < body.len() && body[k..].iter().all(|&x| is_digit(x)) {
                    let v = num_of(&lossy(&body[k..]));
                    let idx = (v + 7.0).min(63.0);
                    sec.color = if idx >= 0.0 && idx.fract() == 0.0 { idx as i32 + 1 } else { 0 };
                    continue;
                }
            }
            // /^(<=|>=|<>|<|>|=)\s*(-?[\d.]+(?:E[+-]?\d+)?)$/i
            let op = ["<=", ">=", "<>", "<", ">", "="].into_iter().find(|o| at(&body, 0, o));
            if let Some(op) = op {
                let mut k = op.len();
                while k < body.len() && uws(body[k]) { k += 1; }
                let a = k;
                if k < body.len() && body[k] == b'-' as u16 { k += 1; }
                let d0 = k;
                while k < body.len() && (is_digit(body[k]) || body[k] == b'.' as u16) { k += 1; }
                let mut ok = k > d0;
                if ok && k < body.len() {
                    ok = false;
                    if body[k] == b'e' as u16 || body[k] == b'E' as u16 {
                        let mut q = k + 1;
                        if q < body.len() && (body[q] == b'+' as u16 || body[q] == b'-' as u16) { q += 1; }
                        let q0 = q;
                        while q < body.len() && is_digit(body[q]) { q += 1; }
                        ok = q > q0 && q == body.len();
                    }
                }
                if ok { sec.cond = Some(Cond { op, v: num_of(&lossy(&body[a..])) }); continue; }
            }
            if body.len() == 6 && ci_at(&body, 0, "dbnum") && (0x31..=0x33).contains(&body[5]) { sec.dbnum = (body[5] - 0x30) as u32; continue; }
            if body == w("QdPlace") { sec.place = true; continue; }
            if body == w("QdMan") { sec.man = true; continue; }
            if body == w("QdLo") { sec.lo = true; continue; }
            if el_body(&body) {
                let mut k = tok(TT::El);
                k.u = (body[0] as u8).to_ascii_lowercase() as u16;
                k.n = body.len() as f64;
                sec.toks.push(k);
                sec.is_date = true;
                continue;
            }
            if body.first() == Some(&(b'$' as u16)) {
                let dash = index_of(&body, b'-' as u16, 0);
                let sym: &[u16] = match dash { Some(d) => &body[1..d], None => &body[1..] };
                if !sym.is_empty() { lit(&mut sec.toks, sym); }
                let loc: &[u16] = match dash { Some(d) => &body[d + 1..], None => &[] };
                if has_ci(loc, "411") || has_ci(loc, "ja-jp") { sec.jp = true; }
                if has_ci(loc, "gannen") { sec.jp = true; sec.gannen = true; }
            }
            continue;
        }
        if ci_at(&s, i, "general") { sec.toks.push(tok(TT::Gen)); sec.is_general = true; i += 7; continue; }
        if at(&s, i, "G/標準") { sec.toks.push(tok(TT::Gen)); sec.is_general = true; i += 4; continue; }
        if ci_at(&s, i, "am/pm") { let mut k = tok(TT::Ampm); k.f = 2; sec.toks.push(k); sec.is_date = true; i += 5; continue; }
        if at(&s, i, "\u{E000}") { let mut k = tok(TT::Ampm); k.f = 4; sec.toks.push(k); sec.is_date = true; i += 1; continue; }   // 【追加 0.18001】小文字の am・pm (三四郎の [S;p;"am";"pm"])
        if ci_at(&s, i, "a/p") { let mut k = tok(TT::Ampm); k.f = 1; sec.toks.push(k); sec.is_date = true; i += 3; continue; }
        if at(&s, i, "午前/午後") { let mut k = tok(TT::Ampm); k.f = 3; sec.toks.push(k); sec.is_date = true; i += 5; continue; }
        if ch(b'0') || ch(b'#') || ch(b'?') { let mut k = tok(TT::D); k.c = c; sec.toks.push(k); sec.has_digits = true; i += 1; continue; }
        if ch(b'.') { sec.toks.push(tok(TT::Dot)); i += 1; continue; }
        if ch(b',') { sec.toks.push(tok(TT::Comma)); i += 1; continue; }
        if ch(b'%') { sec.toks.push(tok(TT::Pct)); i += 1; continue; }
        if ch(b'@') { sec.toks.push(tok(TT::At)); sec.is_text = true; i += 1; continue; }
        if (ch(b'E') || ch(b'e')) && i + 1 < n && (s[i + 1] == b'+' as u16 || s[i + 1] == b'-' as u16) && sec.has_digits {
            let mut k = tok(TT::Exp);
            k.plus = s[i + 1] == b'+' as u16;
            sec.toks.push(k);
            i += 2;
            continue;
        }
        if ch(b'/') { sec.toks.push(tok(TT::Slash)); i += 1; continue; }
        let lc = if c < 128 { (c as u8).to_ascii_lowercase() } else { 0 };
        if b"ymdhsgeabr".contains(&lc) && !(lc == b'b' && !(i + 1 < n && (s[i + 1] == b'b' as u16 || s[i + 1] == b'B' as u16))) {
            let mut j = i;
            while j < n && s[j] < 128 && (s[j] as u8).to_ascii_lowercase() == lc { j += 1; }
            let mut k = tok(TT::Dt);
            k.c = if lc == b'b' { b'y' as u16 } else { lc as u16 };
            k.n = (j - i) as f64;
            sec.toks.push(k);
            sec.is_date = true;
            i = j;
            continue;
        }
        lit(&mut sec.toks, &[c]);
        i += 1;
    }
    if sec.is_date {
        let t = &mut sec.toks;
        let dts: Vec<usize> = (0..t.len()).filter(|&k| t[k].t == TT::Dt || t[k].t == TT::El).collect();
        for (k, &ti) in dts.iter().enumerate() {
            if t[ti].t != TT::Dt || t[ti].c != b'm' as u16 || t[ti].n > 2.0 { continue; }
            let prev = if k > 0 { Some(&t[dts[k - 1]]) } else { None };
            let next = dts.get(k + 1).map(|&x| &t[x]);
            let hp = prev.is_some_and(|p| p.c == b'h' as u16 || (p.t == TT::El && p.u == b'h' as u16));
            let sn = next.is_some_and(|p| p.c == b's' as u16 || (p.t == TT::El && p.u == b's' as u16));
            if hp || sn { t[ti].min = true; }
        }
        sec.has_ampm = t.iter().any(|x| x.t == TT::Ampm);
        let mut k = 0;
        while k + 1 < t.len() {
            if t[k].t == TT::Dot && k > 0 && (t[k - 1].c == b's' as u16 || t[k - 1].u == b's' as u16) {
                let mut m = 0;
                while k + 1 + m < t.len() && t[k + 1 + m].t == TT::D && t[k + 1 + m].c == b'0' as u16 { m += 1; }
                if m > 0 { let mut f = tok(TT::Fs); f.n = m as f64; t.splice(k..k + m + 1, [f]); }
            }
            k += 1;
        }
    } else {
        analyze_number(&mut sec);
    }
    sec
}

fn analyze_number(sec: &mut Sec) {   // 数の区分けの字句を調べ、百分率の数・小数点・指数・分数の有無・整数部の桁などを Sec に求める
    let t = &mut sec.toks;
    sec.pct = t.iter().filter(|x| x.t == TT::Pct).count() as f64;
    let find = |tt: TT, t: &Vec<Tok>| t.iter().position(|x| x.t == tt).map_or(-1i64, |p| p as i64);
    let di = find(TT::Dot, t);
    let ei = find(TT::Exp, t);
    let si = find(TT::Slash, t);
    let digit_idx: Vec<i64> = (0..t.len()).filter(|&i| t[i].t == TT::D).map(|i| i as i64).collect();
    sec.frac = si >= 0 && digit_idx.iter().any(|&i| i < si)
        && (digit_idx.iter().any(|&i| i > si) || t.get((si + 1) as usize).is_some_and(|x| x.t == TT::Lit && x.s.first().is_some_and(|&u| is_digit(u))));
    let int_end = if di >= 0 { di } else if ei >= 0 { ei } else { t.len() as i64 };
    let int_digits: Vec<i64> = digit_idx.iter().copied().filter(|&i| i < int_end).collect();
    let first_d = int_digits.first().copied().unwrap_or(-1);
    let last_d = int_digits.last().copied().unwrap_or(-1);
    sec.thousands = (0..t.len()).any(|i| t[i].t == TT::Comma && (i as i64) > first_d && (i as i64) < last_d);
    if let Some(&d0) = digit_idx.first() {
        for i in 0..d0 as usize { if t[i].t == TT::Comma { let mut k = tok(TT::Lit); k.s = vec![b',' as u16]; t[i] = k; } }
    }
    let mut scale = 0.0;
    let last_digit = digit_idx.last().copied().unwrap_or(-1);
    let scale_from = if sec.frac || ei >= 0 { -1 } else if di >= 0 { last_digit.max(di) } else { last_d };
    if scale_from >= 0 { let mut i = (scale_from + 1) as usize; while i < t.len() && t[i].t == TT::Comma { scale += 1.0; i += 1; } }
    if !sec.frac && ei < 0 && di > 0 { let mut i = di - 1; while i > last_d && t[i as usize].t == TT::Comma { scale += 1.0; i -= 1; } }
    sec.scale = scale;
    sec.dec = if di >= 0 { digit_idx.iter().filter(|&&i| i > di && (ei < 0 || i < ei)).count() as f64 } else { 0.0 };
    sec.dot_at = di;
    sec.exp_at = ei;
    sec.int_end = int_end as usize;
}

// ---- [DBNum] -------------------------------------------------------------------------------------
const DB_DIGITS: [&str; 3] = ["〇一二三四五六七八九", "〇壱弐参四伍六七八九", "０１２３４５６７８９"];
const DB_SMALL: [[&str; 4]; 3] = [["", "十", "百", "千"], ["", "拾", "百", "阡"], ["", "十", "百", "千"]];
const DB_BIG: [[&str; 5]; 3] = [["", "万", "億", "兆", "京"], ["", "萬", "億", "兆", "京"], ["", "万", "億", "兆", "京"]];
fn db_table(k: u32) -> W { if k == 4 { let mut d = w("零"); d.extend(w(DB_DIGITS[1]).into_iter().skip(1)); d } else { w(DB_DIGITS[(k - 1) as usize]) } }   // 数字の字の表 (種類 k) を返す
fn db_digits(s: &[u16], k: u32) -> W {   // ASCII の数字を表 k の字に置き換える
    let d = db_table(k);
    s.iter().map(|&c| if is_digit(c) { d[(c - 0x30) as usize] } else { c }).collect()
}
/// s.replace(/^0+(?=\d)/, '')
fn strip_zeros(s: &[u16]) -> &[u16] { let mut i = 0; while i + 1 < s.len() && s[i] == b'0' as u16 && is_digit(s[i + 1]) { i += 1; } &s[i..] }
fn db_place(int: &[u16], k: u32, lo: bool) -> W {   // 整数の文字 int を DBNum の位取り (十・百・千・万…) の漢数字にする。k は DBNum の番号 (1〜3)、lo は 1 の省き方の違い。0 だけなら 0 の字、20 桁を超えたら位取りせず桁ごとの字
    let dd = w(DB_DIGITS[(k - 1) as usize]);
    let (sm, bg) = (DB_SMALL[(k - 1) as usize], DB_BIG[(k - 1) as usize]);
    let ds = strip_zeros(int);
    if ds.iter().all(|&c| c == b'0' as u16) { return vec![dd[0]]; }
    if ds.len() > 20 { return db_digits(ds, k); }
    let mut out = Vec::new();
    let groups = ds.len().div_ceil(4);
    for g in (0..groups).rev() {
        let end = ds.len() - g * 4;
        let grp = &ds[end.saturating_sub(4)..end];
        let mut part: W = Vec::new();
        for i in 0..grp.len() {
            let d = grp[i] as i32 - 48;
            let pos = grp.len() - 1 - i;
            if d == 0 { continue; }
            let omit = d == 1 && pos > 0 && (if lo { pos < 3 } else { k != 2 });
            if !omit { if (0..10).contains(&d) { part.push(dd[d as usize]); } else { push(&mut part, "undefined"); } }
            push(&mut part, sm[pos]);
        }
        if !part.is_empty() { out.extend(part); push(&mut out, bg[g]); }
    }
    out
}
fn db_man(int: &[u16], k: u32) -> W {   // 整数 int を表 k の位取りの字 (十・百・万など) で書く
    let ds = strip_zeros(int);
    if ds.len() > 20 { return db_digits(ds, k); }
    let bg = DB_BIG[(k - 1) as usize];
    let mut out = Vec::new();
    let groups = ds.len().div_ceil(4);
    for g in (0..groups).rev() {
        let end = ds.len() - g * 4;
        let mut grp = &ds[end.saturating_sub(4)..end];
        while grp.first() == Some(&(b'0' as u16)) { grp = &grp[1..]; }
        if !grp.is_empty() { out.extend(db_digits(grp, k)); push(&mut out, bg[g]); }
    }
    if out.is_empty() { vec![w(DB_DIGITS[(k - 1) as usize])[0]] } else { out }
}
fn db_general(s: &[u16], k: u32) -> W {   // 標準の書式 (G) の文字を DBNum にする。符号の後の整数の並びは位取りの漢数字、残りは桁ごとの字にし、整数が無い・改行や指数を含むときは全体を桁ごとの字にする
    let mut i = 0;
    if s.first() == Some(&(b'-' as u16)) { i = 1; }
    let d0 = i;
    while i < s.len() && is_digit(s[i]) { i += 1; }
    let rest = &s[i..];
    let bad_rest = rest.iter().any(|&c| c == 10 || c == 13 || c == 0x2028 || c == 0x2029);
    if i == d0 || bad_rest || rest.iter().any(|&c| c == b'e' as u16 || c == b'E' as u16) { return db_digits(s, k); }
    let mut o = s[..d0].to_vec();
    o.extend(db_place(&s[d0..i], k, false));
    o.extend(db_digits(rest, k));
    o
}
/// raw の最初の /\d[\d,]*/ を f で置き換える
fn replace_first_num(raw: &[u16], f: impl Fn(&[u16]) -> W) -> W {
    let Some(a) = raw.iter().position(|&c| is_digit(c)) else { return raw.to_vec() };
    let mut b = a + 1;
    while b < raw.len() && (is_digit(raw[b]) || raw[b] == b',' as u16) { b += 1; }
    let x: W = raw[a..b].iter().copied().filter(|&c| c != b',' as u16).collect();
    let mut o = raw[..a].to_vec();
    o.extend(f(&x));
    o.extend_from_slice(&raw[b..]);
    o
}
fn db_number_text(sec: &Sec, v: f64, abs: bool, width: f64) -> W {   // 数の区分けを DBNum で出す。字面 (Lit) は私用領域の字に一時置き換えて数だけ変換し、あとで戻す。位取り・万の区切り・桁ごとのどれかは区分けの指定による
    let mut lits: Vec<W> = Vec::new();
    let mut s2 = sec.clone();
    for t in s2.toks.iter_mut() {
        if t.t == TT::Lit { lits.push(t.s.clone()); t.s = vec![(0xE000u32 + lits.len() as u32 - 1) as u16]; }
    }
    let raw = fmt_number(v, &s2, abs, width);
    let k = if sec.lo && sec.dbnum == 2 { 4 } else { sec.dbnum };
    let mut out = if sec.place { db_digits(&replace_first_num(&raw, |x| db_place(x, sec.dbnum, true)), k) }
        else if sec.man { db_digits(&replace_first_num(&raw, |x| db_man(x, sec.dbnum)), k) } else { db_digits(&raw, k) };
    if k == 4 { let zero = w("〇")[0]; let rei = w("零")[0]; for c in out.iter_mut() { if *c == zero { *c = rei; } } }
    let mut o = Vec::with_capacity(out.len());
    for c in out { if (0xE000..=0xF8FF).contains(&c) { match lits.get((c - 0xE000) as usize) { Some(l) => o.extend_from_slice(l), None => o.push(c) } } else { o.push(c); } }
    o
}

// ---- General・指数 -------------------------------------------------------------------------------
fn general(v: f64, width: f64) -> String {   // General の表示 (欄の幅に収まる桁まで。大きい数・小さい数は指数)
    if !v.is_finite() { return ns(v); }
    if v == 0.0 { return "0".into(); }
    let a = v.abs();
    let wv = if width == 0.0 || width.is_nan() { 11.0 } else { width };
    let max_len = 11f64.max(17f64.min(wv));
    if a >= 1e11 || a < 1e-9 { return expo(v, 5); }
    if v.fract() == 0.0 && ns(v).len() as f64 <= max_len { return ns(v); }
    for p in (1..=15).rev() {
        let s = ns(num_of(&to_precision(v, p)));
        if s.contains('e') || s.contains('E') { return expo(v, 5); }
        if s.len() as f64 <= max_len { return s; }
    }
    expo(v, 5)
}
fn expo(v: f64, d: usize) -> String {   // 指数表記の文字 (小数部 d 桁) を Excel の形 (E+00) にそろえる
    let s = to_exponential(v, d);
    let (m0, e) = split_e(&s, "");
    let mut m = m0.to_string();
    if m.contains('.') { while m.ends_with('0') { m.pop(); } if m.ends_with('.') { m.pop(); } }
    let en = num_of(e);
    let digits = ns(en.abs());
    format!("{}E{}{}", m, if en < 0.0 { "-" } else { "+" }, if digits.len() < 2 { format!("{digits:0>2}") } else { digits })
}

// ---- 区分を選ぶ -----------------------------------------------------------------------------------
fn test(c: &Cond, v: f64) -> bool {   // 書式の区分の条件に v が合うか
    match c.op { "<" => v < c.v, "<=" => v <= c.v, ">" => v > c.v, ">=" => v >= c.v, "=" => v == c.v, "<>" => v != c.v, _ => false }
}
fn pick_section(all: &[Sec], v: f64) -> (&Sec, bool) {   // 値 v に使う区分けを選び、符号を表に出さなくてよいか (条件が負の側) も返す。条件があれば最初の 2 つで、無ければ 正・負・零 の順
    let nums: Vec<&Sec> = all.iter().filter(|s| !(s.is_text && !s.has_digits && !s.is_date)).collect();
    let secs: Vec<&Sec> = if nums.is_empty() { all.iter().collect() } else { nums };
    let n = secs.len();
    if secs.iter().any(|s| s.cond.is_some()) {
        for i in 0..n.min(2) {
            match &secs[i].cond {
                Some(c) => { if test(c, v) { return (secs[i], c.op.starts_with('<') && c.v <= 0.0); } }
                None => { if i == 0 { return (secs[0], false); } }
            }
        }
        return (secs[2.min(n - 1)], false);
    }
    if n == 1 || v > 0.0 { return (secs[0], false); }
    if v < 0.0 { return (if n >= 2 { secs[1] } else { secs[0] }, n >= 2); }
    (if n >= 3 { secs[2] } else { secs[0] }, false)
}

// ---- 数値 ----------------------------------------------------------------------------------------
fn fixed15(n: f64, dd: usize) -> String {   // 15 桁の精度で小数 dd 桁の文字に
    if !(n > 0.0) || !n.is_finite() { return if dd > 0 { format!("0.{}", "0".repeat(dd)) } else { "0".into() }; }
    let s = to_exponential(n, 14);
    let (mm, ee) = split_e(&s, "");
    let digs: String = mm.replacen('.', "", 1);
    let il = num_of(ee) as i64 + 1;
    let (ip, mut fp): (String, String);
    if il <= 0 { ip = "0".into(); fp = format!("{}{}", "0".repeat((-il) as usize), digs); }
    else if il as usize >= digs.len() { ip = format!("{}{}", digs, "0".repeat(il as usize - digs.len())); fp = String::new(); }
    else { ip = digs[..il as usize].to_string(); fp = digs[il as usize..].to_string(); }
    while fp.len() < dd { fp.push('0'); }
    fp.truncate(dd);
    if dd > 0 { format!("{ip}.{fp}") } else { ip }
}
fn fill_int(toks: &[Tok], digits: &str, thousands: bool) -> W {   // 整数の桁 digits を、# と 0 の字句の位置に当てはめる。thousands なら 3 桁ごとに , を入れ、末尾の 0 の桁数までは前をゼロで埋める
    let ph: Vec<&Tok> = toks.iter().filter(|t| t.t == TT::D).collect();
    if thousands {
        let mut min_digits = 0;
        for t in ph.iter().rev() { if t.c == b'#' as u16 { break; } min_digits += 1; }
        let mut d = digits.to_string();
        while d.len() < min_digits { d.insert(0, '0'); }
        let b = d.as_bytes();
        let mut g = String::new();
        for (i, &c) in b.iter().enumerate() { if i > 0 && (b.len() - i).is_multiple_of(3) { g.push(','); } g.push(c as char); }
        let gw = w(&g);
        let mut out = Vec::new();
        let mut placed = false;
        for t in toks {
            match t.t {
                TT::D | TT::Comma => { if !placed { out.extend_from_slice(&gw); placed = true; } }
                TT::Lit => out.extend_from_slice(&t.s),
                TT::Pct => out.push(b'%' as u16),
                TT::Gen => out.extend_from_slice(&gw),
                _ => {}
            }
        }
        return out;
    }
    if ph.is_empty() {
        let mut out = Vec::new();
        for t in toks { if t.t == TT::Lit { out.extend_from_slice(&t.s); } else if t.t == TT::Pct { out.push(b'%' as u16); } }
        push(&mut out, digits);
        return out;
    }
    let dg = digits.as_bytes();
    let mut di: i64 = dg.len() as i64 - 1;
    let mut parts: Vec<W> = Vec::new();
    let mut seen = 0;
    for t in toks.iter().rev() {
        match t.t {
            TT::D => {
                seen += 1;
                let mut ch: W = if di >= 0 { let x = vec![dg[di as usize] as u16]; di -= 1; x }
                    else if t.c == b'0' as u16 { vec![b'0' as u16] } else if t.c == b'?' as u16 { vec![b' ' as u16] } else { Vec::new() };
                if seen == ph.len() && di >= 0 { let mut x = w(&digits[..(di + 1) as usize]); x.extend(ch); ch = x; di = -1; }
                parts.push(ch);
            }
            TT::Lit => parts.push(t.s.clone()),
            TT::Pct => parts.push(vec![b'%' as u16]),
            _ => {}
        }
    }
    parts.into_iter().rev().flatten().collect()
}
fn best_frac(x: f64, max_den: f64) -> (f64, f64) {   // x に最も近い分数 (分母が max_den 以下) を連分数で求め、(分子, 分母) を返す
    let (mut p2, mut p1, mut q2, mut q1, mut b) = (0.0, 1.0, 1.0, 0.0, x);
    let mut k = 0;
    while k < 64 && q1 <= max_den {
        let a = b.floor();
        let p = a * p1 + p2;
        let q = a * q1 + q2;
        if q > max_den { break; }
        p2 = p1; p1 = p; q2 = q1; q1 = q;
        if b - a < 5e-8 { break; }
        b = 1.0 / (b - a);
        k += 1;
    }
    if q1 > 0.0 { (p1, q1) } else { (js_round(x), 1.0) }
}
fn fmt_fraction(x: f64, sec: &Sec) -> (W, bool) {   // 分数の書式 (# ?/? など) で x を出す。分母が数字で決まっていればその分母、無ければ最良の近似。(文字, 0 かどうか) を返す
    let t = &sec.toks;
    let si = t.iter().position(|x| x.t == TT::Slash).map_or(-1i64, |p| p as i64);
    let mut den_toks: Vec<&Tok> = Vec::new();
    let mut den_end = (si + 1) as usize;
    while den_end < t.len() && t[den_end].t == TT::D { den_toks.push(&t[den_end]); den_end += 1; }
    let mut fixed_den = f64::NAN;   // NaN = 無い
    let mut suffix: W = Vec::new();
    if den_toks.is_empty() {
        let mut ds = String::new();
        while den_end < t.len() {
            let x = &t[den_end];
            if x.t == TT::Lit {
                let s = &x.s;
                let mut a = 0; while a < s.len() && uws(s[a]) { a += 1; }
                let mut b = a; while b < s.len() && is_digit(s[b]) { b += 1; }
                let (m2, m3) = (&s[a..b], &s[b..]);
                if ds.is_empty() && m2.is_empty() && m3.is_empty() { den_end += 1; continue; }
                ds += &lossy(m2);
                if !m3.is_empty() { suffix.extend_from_slice(m3); den_end += 1; break; }
            } else if x.t == TT::D && x.c == b'0' as u16 && !ds.is_empty() { ds.push('0'); } else { break; }
            den_end += 1;
        }
        if !ds.is_empty() { fixed_den = num_of(&ds); }
    }
    let has_fixed = !fixed_den.is_nan() && fixed_den != 0.0;
    let mut prefix: W = Vec::new();
    for x in t.iter() { if x.t == TT::D { break; } if x.t == TT::Lit { prefix.extend_from_slice(&x.s); } }
    for x in &t[den_end.min(t.len())..] { if x.t == TT::Lit { suffix.extend_from_slice(&x.s); } else if x.t == TT::Pct { suffix.push(b'%' as u16); } }
    let mut num_start = si - 1;
    while num_start >= 0 && t[num_start as usize].t == TT::D { num_start -= 1; }
    let head = &t[..(num_start + 1) as usize];
    let has_int = head.iter().any(|x| x.t == TT::D);
    let mut ip = if has_int { x.floor() } else { 0.0 };
    let f = x - ip;
    let (mut nmr, den);
    if has_fixed {
        den = fixed_den;
        nmr = js_round(num_of(&to_precision(num_of(&to_precision(f, 15)) * den, 15)));
    } else {
        let max_den = pow(10.0, (4f64).min((1f64).max(den_toks.len() as f64))) - 1.0;
        let r = best_frac(f, max_den);
        nmr = r.0; den = r.1;
    }
    if has_int && nmr == den && den > 0.0 { ip += 1.0; nmr = 0.0; }
    let num_toks: Vec<&Tok> = t[(num_start + 1) as usize..si as usize].iter().filter(|x| x.t == TT::D).collect();
    let den_w = if has_fixed { ns(fixed_den).len() } else { den_toks.len() };
    let fill = |s: &str, toks: &[&Tok], left: bool| -> W {
        let extra = toks.len().saturating_sub(s.len());
        let pad: W = toks[..extra].iter().filter_map(|x| if x.c == b'?' as u16 { Some(b' ' as u16) } else if x.c == b'0' as u16 { Some(b'0' as u16) } else { None }).collect();
        let sw = w(s);
        if left { let mut o = pad; o.extend(sw); o } else { let mut o = sw; o.extend(pad); o }
    };
    let mut sep: W = Vec::new();
    if has_int {
        let mut k = num_start;
        while k >= 0 && t[k as usize].t != TT::D { if t[k as usize].t == TT::Lit { let mut x = t[k as usize].s.clone(); x.extend(sep); sep = x; } k -= 1; }
    }
    if has_int && sep.is_empty() { sep = vec![b' ' as u16]; }
    let zero_int = has_int && head.iter().any(|x| x.t == TT::D && x.c == b'0' as u16);
    if has_int && nmr == 0.0 {
        let mut o = prefix;
        o.extend(wn(ip));
        o.extend(vec![b' ' as u16; sep.len() + num_toks.len() + 1 + den_w]);
        o.extend(suffix);
        return (o, false);
    }
    let mut o = prefix;
    if has_int { if (ip != 0.0 && !ip.is_nan()) || zero_int { o.extend(wn(ip)); } o.extend(sep); }
    o.extend(fill(&ns(nmr), &num_toks, true));
    o.push(b'/' as u16);
    if has_fixed { o.extend(wn(den)); } else { o.extend(fill(&ns(den), &den_toks, false)); }
    o.extend(suffix);
    (o, !has_int && nmr == 0.0)
}
fn rd(n: f64, k: f64) -> f64 {   // n を 10^k 倍して四捨五入し戻す (指数表記の文字で誤差を避ける)
    let s = ns(num_of(&to_precision(n, 15)));
    let (a1, b1) = split_e(&s, "0");
    let sh = js_round(num_of(&format!("{}e{}", a1, ns(num_of(b1) + k))));
    num_of(&format!("{}e{}", ns(sh), ns(-k)))
}
fn shift(n: f64, k: f64) -> f64 {   // n を 10^k 倍する (指数表記の文字で誤差を避ける)
    let s = ns(n);
    let (mm, ee) = split_e(&s, "0");
    num_of(&format!("{}e{}", mm, ns(num_of(ee) + k)))
}
fn fmt_number(v: f64, sec: &Sec, abs: bool, width: f64) -> W {   // 数の区分け sec で v を文字にする。数字の字句が無ければ文字だけ、あれば百分率・千倍の縮め・分数・指数・小数点以下を処理する
    let t = &sec.toks;
    if !sec.has_digits {
        let mut out = Vec::new();
        for x in t { if x.t == TT::Lit { out.extend_from_slice(&x.s); } else if x.t == TT::Gen { push(&mut out, &general(if abs { v.abs() } else { v }, width)); } }
        let mut o = if v < 0.0 && !abs { w("-") } else { Vec::new() };
        o.extend(out);
        return o;
    }
    let mut x = v * pow(100.0, sec.pct) / pow(1000.0, sec.scale);
    let neg = x < 0.0 && !abs;
    x = x.abs();
    if sec.frac {
        let (text, zero) = fmt_fraction(x, sec);
        let mut o = if neg && !zero { w("-") } else { Vec::new() };
        o.extend(text);
        return o;
    }
    let mut exp_part: Option<f64> = None;
    if sec.exp_at >= 0 {
        let end = if sec.dot_at >= 0 { sec.dot_at } else { sec.exp_at } as usize;
        let c = t[..end].iter().filter(|x| x.t == TT::D).count();
        let int_ph = if c == 0 { 1.0 } else { c as f64 };
        let mut e = if x == 0.0 { 0.0 } else { log10(x).floor() };
        if int_ph > 1.0 { e = (e / int_ph).floor() * int_ph; } else { e -= int_ph - 1.0; }
        let mut m = if x == 0.0 { 0.0 } else { x / pow(10.0, e) };
        if rd(m, sec.dec.min(20.0)) >= pow(10.0, int_ph) {
            if int_ph > 1.0 { m /= pow(10.0, int_ph); e += int_ph; } else { m /= 10.0; e += 1.0; }
        }
        x = m;
        exp_part = Some(e);
    }
    let dd = sec.dec.min(20.0);
    let rr = if x < 1e15 { shift(js_round(shift(num_of(&to_precision(x, 15)), dd)), -dd) } else { x };
    let s = fixed15(if rr.is_finite() { rr } else { x }, dd as usize);
    let (ip0, fp) = match s.split_once('.') { Some((a, b)) => (a.to_string(), b.to_string()), None => (s.clone(), String::new()) };
    let ip = if ip0 == "0" { String::new() } else { ip0 };
    let int_out = fill_int(&t[..sec.int_end], &ip, sec.thousands);
    let mut dec_out: W = Vec::new();
    let fpb = fp.as_bytes();
    if sec.dot_at >= 0 {
        let end = if sec.exp_at >= 0 { sec.exp_at as usize } else { t.len() };
        let a0 = ((sec.dot_at + 1) as usize).min(t.len());
        let dec_toks: &[Tok] = if a0 < end { &t[a0..end] } else { &[] };   // JS の slice (始まりが終わりより後なら空)
        let ph: Vec<&Tok> = dec_toks.iter().filter(|x| x.t == TT::D).collect();
        let mut keep = fpb.len();
        let mut k = ph.len() as i64 - 1;
        while k >= 0 && keep > 0 {
            if ph[k as usize].c == b'0' as u16 { break; }
            if fpb.get(k as usize) == Some(&b'0') { keep = k as usize; } else { break; }
            k -= 1;
        }
        let mut di = 0;
        dec_out.push(b'.' as u16);
        for x in dec_toks {
            match x.t {
                TT::D => {
                    if di < keep { dec_out.push(fpb[di] as u16); } else if x.c == b'0' as u16 { dec_out.push(b'0' as u16); } else if x.c == b'?' as u16 { dec_out.push(b' ' as u16); }
                    di += 1;
                }
                TT::Lit => dec_out.extend_from_slice(&x.s),
                TT::Pct => dec_out.push(b'%' as u16),
                _ => {}
            }
        }
    }
    let mut out = int_out;
    out.extend(dec_out);
    if let Some(ep) = exp_part {
        let et = &t[sec.exp_at as usize];
        let after = &t[sec.exp_at as usize + 1..];
        let c = after.iter().filter(|x| x.t == TT::D && x.c == b'0' as u16).count();
        let nz = if c == 0 { 1 } else { c };
        push(&mut out, "E");
        push(&mut out, if ep < 0.0 { "-" } else if et.plus { "+" } else { "" });
        out.extend(pad_start(wn(ep.abs()), nz as f64, b'0' as u16));
        for x in after { if x.t == TT::Lit { out.extend_from_slice(&x.s); } else if x.t == TT::Pct { out.push(b'%' as u16); } }
    } else if sec.dot_at < 0 {
        for x in &t[sec.int_end..] { if x.t == TT::Lit { out.extend_from_slice(&x.s); } else if x.t == TT::Pct { out.push(b'%' as u16); } }
    }
    let mut o = if neg && s.bytes().any(|c| (b'1'..=b'9').contains(&c)) { w("-") } else { Vec::new() };
    o.extend(out);
    o
}

// ---- 日付・時刻 ----------------------------------------------------------------------------------
struct Parts { y: f64, m: f64, d: f64, wd: f64, hh: f64, mi: f64, ss: f64, ms: f64, t: f64 }
fn mk(y: f64, m: f64, d: f64, wd: f64, ms: f64, t: f64) -> Parts {   // 年月日・曜日・1 日の中のミリ秒・通し値から日時の部品を作る
    Parts { y, m, d, wd, hh: (ms / 3600000.0).floor(), mi: (ms / 60000.0).floor() % 60.0, ss: (ms / 1000.0).floor() % 60.0, ms: ms % 1000.0, t }
}
fn parts(v: f64, d1904: bool) -> Parts {   // Excel のシリアル値 v を年月日時分秒などに分ける (1900 年は閏年の誤りを写して 2/29 を認め、d1904 なら 1904 年起点)
    let mut days = v.floor();
    let mut ms = js_round((v - days) * 86400000.0);
    if ms >= 86400000.0 { ms -= 86400000.0; days += 1.0; }
    
    let t = if d1904 { date_utc(1904.0, 0.0, 1.0) + days * 86400000.0 }
    else if days == 60.0 { return mk(1900.0, 2.0, 29.0, 3.0, ms, f64::NAN); }
    else if days < 60.0 {
        let t = date_utc(1899.0, 11.0, 31.0) + days * 86400000.0;
        if days == 0.0 { return mk(1900.0, 1.0, 0.0, 6.0, ms, t); }
        let (y, m, d, _) = civil(t);
        return mk(y, m, d, (days + 6.0) % 7.0, ms, t);
    } else { date_utc(1899.0, 11.0, 30.0) + days * 86400000.0 };
    let (y, m, d, wd) = civil(t);
    mk(y, m, d, wd, ms, t)
}
const fn era_t(y: i64, m0: i64, d: i64) -> f64 { (days_from_civil_const(y, m0 + 1, d) * 86400000) as f64 }   // 元号の始まりの日の通しの値 (m0 は 0 始まりの月)
const ERAS: [(f64, f64, [&str; 3]); 5] = [(era_t(2019, 4, 1), 2019.0, ["R", "令", "令和"]), (era_t(1989, 0, 8), 1989.0, ["H", "平", "平成"]),
    (era_t(1926, 11, 25), 1926.0, ["S", "昭", "昭和"]), (era_t(1912, 6, 30), 1912.0, ["T", "大", "大正"]), (era_t(1868, 8, 8), 1868.0, ["M", "明", "明治"])];
const fn days_from_civil_const(y: i64, m: i64, d: i64) -> i64 {   // 年月日から 1970-01-01 からの日数 (const で使える形)
    let y = if m <= 2 { y - 1 } else { y };
    let era = (if y >= 0 { y } else { y - 399 }) / 400;
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146097 + doe - 719468
}
fn era(p: &Parts) -> Option<(usize, f64)> {   // 日時から (元号の添字, その元号の何年か) を返す (明治より前は None)
    let t = if p.t.is_finite() { p.t } else { date_utc(p.y, p.m - 1.0, p.d) };
    for (i, e) in ERAS.iter().enumerate() { if t >= e.0 { return Some((i, p.y - e.1 + 1.0)); } }
    None
}
const MON: [&str; 12] = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAY: [&str; 7] = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const JDAY: [&str; 7] = ["日", "月", "火", "水", "木", "金", "土"];
fn idx(a: f64, n: usize) -> Option<usize> { if a >= 0.0 && a.fract() == 0.0 && (a as usize) < n { Some(a as usize) } else { None } }   // a が表の添字として正しい整数なら usize にする
fn pad(n: f64, k: f64) -> W { pad_start(wn(n), k, b'0' as u16) }   // 数 n を k 桁に 0 で埋める
fn fmt_date(v: f64, sec: &Sec, d1904: bool, width: f64) -> W {   // 日付・時刻の区分け sec で v を文字にする。範囲外 (負・上限超え) は幅 width の # の並びにする
    let t = &sec.toks;
    let only_el = t.iter().all(|x| x.t == TT::El || x.t == TT::Lit) && t.iter().filter(|x| x.t == TT::El).count() == 1;
    if only_el && v < 0.0 { let mut o = w("-"); o.extend(fmt_date(-v, sec, d1904, width)); return o; }
    if !only_el && (v < 0.0 || v.floor() > if d1904 { 2957003.0 } else { 2958465.0 }) {
        let wv = if width == 0.0 || width.is_nan() { 8.0 } else { width };
        let n = 1f64.max(60f64.min(wv.floor()));
        return vec![b'#' as u16; n as usize];
    }
    let fs_t = t.iter().find(|x| x.t == TT::Fs);
    let rk = pow(10.0, match fs_t { Some(f) => 3f64.min(if f.n == 0.0 { 1.0 } else { f.n }), None => 0.0 });
    let vr = js_round(v * 86400.0 * rk) / rk / 86400.0;
    let p = parts(vr, d1904);
    let ampm = sec.has_ampm;
    let mut out: W = Vec::new();
    let (mut s, mut m, mut h) = (p.ss, p.mi, p.hh);
    if fs_t.is_none() && p.ms >= 500.0 {
        s += 1.0;
        if s == 60.0 { s = 0.0; m += 1.0; if m == 60.0 { m = 0.0; h += 1.0; } }
    }
    let total = vr * 86400.0;
    let db = |x: W, place: bool| -> W { if sec.dbnum == 0 { x } else if place && sec.dbnum != 3 { db_place(&x, sec.dbnum, false) } else { db_digits(&x, sec.dbnum) } };
    let undef = || w("undefined");
    for x in t {
        match x.t {
            TT::Lit => out.extend_from_slice(&x.s),
            TT::Dt => {
                let n = if x.n == 0.0 { 1.0 } else { x.n };
                match x.c as u8 {
                    b'y' => out.extend(db(if n <= 2.0 { pad(p.y % 100.0, 2.0) } else { pad(p.y, 4.0) }, false)),
                    b'm' => {
                        if x.min { out.extend(db(if n >= 2.0 { pad(m, 2.0) } else { wn(m) }, true)); }
                        else if n == 1.0 { out.extend(db(wn(p.m), true)); }
                        else if n == 2.0 { out.extend(db(pad(p.m, 2.0), true)); }
                        else {
                            let name = idx(p.m - 1.0, 12).map(|i| MON[i]);
                            let name = name.unwrap_or("");   // 範囲の外は JS で例外 (日付の範囲を確かめた後なので起きない)
                            if n == 3.0 { push(&mut out, &name[..3.min(name.len())]); } else if n == 5.0 { push(&mut out, &name[..1.min(name.len())]); } else { push(&mut out, name); }
                        }
                    }
                    b'd' => {
                        if n == 1.0 { out.extend(db(wn(p.d), true)); }
                        else if n == 2.0 { out.extend(db(pad(p.d, 2.0), true)); }
                        else {
                            let wd = idx(p.wd, 7);
                            if n == 3.0 { match wd { Some(i) => push(&mut out, if sec.jp { JDAY[i] } else { &DAY[i][..3] }), None => out.extend(undef()) } }
                            else { match wd { Some(i) => { if sec.jp { push(&mut out, JDAY[i]); push(&mut out, "曜日"); } else { push(&mut out, DAY[i]); } } None => out.extend(undef()) } }
                        }
                    }
                    b'h' => {
                        let mut hh = h;
                        if ampm { hh %= 12.0; if hh == 0.0 { hh = 12.0; } }
                        out.extend(db(if n >= 2.0 { pad(hh, 2.0) } else { wn(hh) }, true));
                    }
                    b's' => out.extend(db(if n >= 2.0 { pad(s, 2.0) } else { wn(s) }, true)),
                    b'a' => { match idx(p.wd, 7) { Some(i) => { push(&mut out, JDAY[i]); if n >= 4.0 { push(&mut out, "曜日"); } } None => { out.extend(undef()); if n >= 4.0 { push(&mut out, "曜日"); } } } }
                    b'g' => { if let Some((i, _)) = era(&p) { push(&mut out, ERAS[i].2[(2.0f64.min(n - 1.0)) as usize]); } }
                    b'r' => {   // 【追加 0.13261】和暦の年 (r は 2 桁、rr は元号と年)
                        match era(&p) {
                            None => out.extend(db(wn(p.y), false)),
                            Some((i, ey)) => { if n >= 2.0 { push(&mut out, ERAS[i].2[2]); } out.extend(db(pad(ey, 2.0), true)); }
                        }
                    }
                    b'e' => {
                        match era(&p) {
                            None => out.extend(db(wn(p.y), false)),
                            Some((_, ey)) => { if sec.gannen && ey == 1.0 { push(&mut out, "元"); } else { out.extend(db(if n >= 2.0 { pad(ey, 2.0) } else { wn(ey) }, true)); } }
                        }
                    }
                    _ => {}
                }
            }
            TT::El => {
                let k = match x.u as u8 { b'h' => 3600.0, b'm' => 60.0, _ => 1.0 };
                out.extend(db(pad_start(wn(((total + 1e-6) / k).floor()), if x.n == 0.0 { 1.0 } else { x.n }, b'0' as u16), true));
            }
            TT::Fs => {
                let fnn = if x.n == 0.0 { 1.0 } else { x.n };
                out.push(b'.' as u16);
                out.extend(db(pad_start(wn((p.ms / pow(10.0, 3.0 - fnn)).floor()), fnn, b'0' as u16), false));
            }
            TT::Ampm => push(&mut out, if x.f == 4 { if h < 12.0 { "am" } else { "pm" } } else if x.f == 3 { if h < 12.0 { "午前" } else { "午後" } } else if x.f == 2 { if h < 12.0 { "AM" } else { "PM" } } else if h < 12.0 { "A" } else { "P" }),
            TT::D => { if x.c == b'0' as u16 { out.push(b'0' as u16); } }
            TT::Dot => out.push(b'.' as u16),
            TT::Slash => out.push(b'/' as u16),
            TT::Comma => out.push(b',' as u16),
            TT::Pct => out.push(b'%' as u16),
            _ => {}
        }
    }
    out
}

// ---- 入口 ---------------------------------------------------------------------------------------
static mut BOOK: Vec<Vec<Sec>> = Vec::new();
fn book() -> &'static mut Vec<Vec<Sec>> { unsafe { &mut *(&raw mut BOOK) } }   // 読み込んだ表示形式の表 (BOOK) を返す
static mut BUF: Vec<u16> = Vec::new();
/// 文を置き場に置き、(長さ << 7) | 色 を返す (置き場は使い回し、numfmt_buf が位置)
fn put(t: &[u16], color: i32) -> i32 {
    let b = unsafe { &mut *(&raw mut BUF) };
    b.clear();
    b.extend_from_slice(t);
    ((t.len() as i32) << 7) | color
}
/// 文の置き場の位置 (numfmt_num・numfmt_str・numfmt_general の後に読む)
#[unsafe(no_mangle)]
pub extern "C" fn numfmt_buf() -> *const u16 { unsafe { (*(&raw const BUF)).as_ptr() } }
/// 書式の字 (UTF-16) を区分の並びにして覚え、番号を返す (同じ字は呼ぶ側の表で使い回す)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn numfmt_compile(p: *const u16, n: usize) -> u32 { unsafe {
    let code: &[u16] = if n == 0 { &[] } else { std::slice::from_raw_parts(p, n) };
    let secs: Vec<Sec> = split_sections(code).iter().take(4).map(|s| parse_section(s)).collect();
    book().push(secs);
    (book().len() - 1) as u32
}}
/// 書式 id の最初の区分が日付か
#[unsafe(no_mangle)]
pub extern "C" fn numfmt_is_date(id: u32) -> i32 { book().get(id as usize).and_then(|s| s.first()).map_or(0, |s| s.is_date as i32) }
/// 数 v を書式 id で。(文の長さ << 7) | 色 (XL_INDEXED の位置 + 1、色なし 0) を返し、文は numfmt_buf
#[unsafe(no_mangle)]
pub extern "C" fn numfmt_num(id: u32, v: f64, width: f64, d1904: u32) -> i32 {
    let secs = &book()[id as usize];
    let (sec, abs) = pick_section(secs, v);
    let d1904 = d1904 != 0;
    if sec.is_general && !sec.has_digits && !sec.is_date {
        let mut out = Vec::new();
        for t in &sec.toks {
            if t.t == TT::Gen { let g = w(&general(if abs { v.abs() } else { v }, width)); if sec.dbnum != 0 { out.extend(db_general(&g, sec.dbnum)); } else { out.extend(g); } }
            else if t.t == TT::Lit { out.extend_from_slice(&t.s); }
        }
        return put(&out, sec.color);
    }
    if sec.is_date { return put(&fmt_date(v, sec, d1904, width), sec.color); }
    if sec.is_text && !sec.has_digits { return put(&w(&general(v, width)), 0); }
    if sec.dbnum != 0 { return put(&db_number_text(sec, v, abs, width), sec.color); }
    put(&fmt_number(v, sec, abs, width), sec.color)
}
/// 文字列 v (UTF-16) を書式 id で。文字の区分が無ければ -1 (v のまま)。あれば (文の長さ << 7) | 色、文は numfmt_buf
#[unsafe(no_mangle)]
pub unsafe extern "C" fn numfmt_str(id: u32, p: *const u16, n: usize) -> i32 { unsafe {
    let v: &[u16] = if n == 0 { &[] } else { std::slice::from_raw_parts(p, n) };
    let secs = &book()[id as usize];
    let ts = if secs.len() >= 4 { &secs[3] } else if secs.first().is_some_and(|s| s.is_text) { &secs[0] } else { return -1 };
    let mut out = Vec::new();
    for t in &ts.toks { if t.t == TT::At { out.extend_from_slice(v); } else if t.t == TT::Lit { out.extend_from_slice(&t.s); } }
    put(&out, ts.color)
}}
/// NumFmt.general (文の長さ << 7 を返し、文は numfmt_buf)
#[unsafe(no_mangle)]
pub extern "C" fn numfmt_general(v: f64, width: f64) -> i32 { put(&w(&general(v, width)), 0) }
