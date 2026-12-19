// 【追加 0.9741】JS (ブラウザ) と同じ結果を Rust で出すための道具。DM・SIMA の読み取り (dm.rs・sima.rs) が使う。
//   ・Shift_JIS の字への変換 (WHATWG Encoding の shift_jis decoder と同じ。ブラウザの TextDecoder('shift_jis') と同じ字になる)。
//     表 sjis_jis0208.bin は WHATWG の index-jis0208 の pointer 0〜11279 → 字 (UTF-16、0 = 無い) を 2 バイトずつ並べたもの。
//     encoding_rs 0.8.44 ((Apache-2.0 OR MIT) AND BSD-3-Clause。WHATWG の表から作られている) の SHIFT_JIS で 2 バイトずつ字にして作った。
//     ブラウザの字と同じかは tests/regress/sjis-compare.mjs が Chrome で全部の組を確かめる。
//   ・JS の空白 (String.prototype.trim と正規表現の \s が除く字)
//   ・JS の Number → 文字 (String(数)) と ja-JP の桁区切り (toLocaleString)
//   ・JSON を書く (JS が JSON.parse で読む。数は String(数) と同じ書き方で、-0 は "-0")
use std::fmt::Write;

static JIS0208: &[u8; 22560] = include_bytes!("sjis_jis0208.bin");

/// Shift_JIS の 2 バイトの字 (1 バイト目 c・2 バイト目 t) の符号位置。無ければ 0
#[inline]
pub(crate) fn sjis_pair(c: u8, t: u8) -> u32 {
    if !((0x40..=0x7E).contains(&t) || (0x80..=0xFC).contains(&t)) { return 0; }
    let lead_off = if c < 0xA0 { 0x81 } else { 0xC1 };
    let trail_off = if t < 0x7F { 0x40 } else { 0x41 };
    let p = (c as u32 - lead_off) * 188 + t as u32 - trail_off;
    if (8836..=10715).contains(&p) { 0xE000 - 8836 + p } else { u16::from_le_bytes([JIS0208[p as usize * 2], JIS0208[p as usize * 2 + 1]]) as u32 }
}
/// Shift_JIS のバイトを字にする (TextDecoder('shift_jis') と同じ。壊れた所は U+FFFD)
#[inline(never)]   // 呼ぶ所が多いので、写して大きくしない
pub(crate) fn sjis_decode(b: &[u8]) -> String { sjis_decode_opt(b, false).unwrap() }
/// 【追加 0.9771】fatal なら壊れた所で None (TextDecoder('shift_jis', { fatal: true }) と同じ。EMF・WMF の図 metafile.rs が使う)
#[inline(never)]
pub(crate) fn sjis_decode_opt(b: &[u8], fatal: bool) -> Option<String> {
    let mut s = String::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        let c = b[i];
        i += 1;
        if c <= 0x80 { s.push(c as char); continue; }
        if (0xA1..=0xDF).contains(&c) { s.push(char::from_u32(0xFF61 - 0xA1 + c as u32).unwrap()); continue; }
        if fatal { if !((0x81..=0x9F).contains(&c) || (0xE0..=0xFC).contains(&c)) || i >= b.len() { return None; } }
        if !((0x81..=0x9F).contains(&c) || (0xE0..=0xFC).contains(&c)) { s.push('\u{FFFD}'); continue; }
        // 2 バイトの字の 1 バイト目
        if i >= b.len() { s.push('\u{FFFD}'); break; }
        let t = b[i];
        let cp = sjis_pair(c, t);
        if cp != 0 { s.push(char::from_u32(cp).unwrap_or('\u{FFFD}')); i += 1; continue; }
        if fatal { return None; }
        s.push('\u{FFFD}');
        if t >= 0x80 { i += 1; }   // ASCII の 2 バイト目は字として読み直す
    }
    Some(s)
}

/// JS の空白 (trim・\s が除く字)
pub(crate) fn js_ws(c: char) -> bool {
    matches!(c as u32, 9..=13 | 0x20 | 0xA0 | 0x1680 | 0x2000..=0x200A | 0x2028 | 0x2029 | 0x202F | 0x205F | 0x3000 | 0xFEFF)
}
/// s.trim()
pub(crate) fn js_trim(s: &str) -> &str { s.trim_matches(js_ws) }

/// バイトを Latin-1 の字にする (String.fromCharCode(バイト) を並べたもの)
#[inline(never)]   // 呼ぶ所が多いので、写して大きくしない
pub(crate) fn latin1(b: &[u8]) -> String { b.iter().map(|&c| c as char).collect() }

/// String(数) (JS の Number::toString。最短の桁で、21 桁以上・1e-7 未満は指数の形)
#[inline(never)]   // 呼ぶ所が多いので、写して大きくしない
pub(crate) fn js_num_str(v: f64) -> String { let mut s = String::new(); js_num_push(&mut s, v); s }
/// String(数) を out の後ろに書く
#[inline(never)]
pub(crate) fn js_num_push(out: &mut String, v: f64) {
    if v.is_nan() { out.push_str("NaN"); return; }
    if v == 0.0 { out.push('0'); return; }
    if v.is_infinite() { out.push_str(if v > 0.0 { "Infinity" } else { "-Infinity" }); return; }
    if v < 0.0 { out.push('-'); }
    let a = v.abs();
    // 【追加 0.9811】小数 3 桁までの数 (m / 1000 にちょうど当たる倍精度、1e9 未満) は m の桁をそのまま (最短の桁はそれしかない。点群の CSV・ASCII グリッドを速く)
    if let Some(m) = exact_dec(a, 3) { push_dec(out, m, 3, true); return; }
    // 【変更 0.9771】桁の数は「元に戻る最も短い桁」(Rust の {:e})、桁そのものはその桁数で値にいちばん近いもの ({:.*e} は正しく丸める)。
    // ECMAScript の Number::toString はこの 2 つを求める。0.9741〜0.9761 は Rust の {} と {:e} の桁をそのまま使い、桁数は同じでも
    // いちばん近い桁でないことがあった (例 879.5320434570312 を 879.5320434570313 と書く)
    let short = format!("{:e}", a);
    let k0 = short.split_once('e').unwrap().0.bytes().filter(|c| c.is_ascii_digit()).count();
    let e = format!("{:.*e}", k0.saturating_sub(1), a);
    let (m, x) = e.split_once('e').unwrap();
    let mut digits: String = m.chars().filter(|c| *c != '.').collect();
    let mut x = x.parse::<i32>().unwrap();
    // 【追加 0.9821】2 の累乗のすぐ上 (例 2^-44) は下側の幅が上側の半分しかなく、いちばん近い k 桁が元に戻らないことがある
    // (2^-44 は 5.684341886080801e-14 が近いが別の数になる。JS は 5.684341886080802e-14)。そのときは値を挟んで反対の隣の桁
    // (戻る k 桁のうち値にいちばん近いもの) にする
    let back: f64 = format!("{}e{}", digits, x - (digits.len() as i32 - 1)).parse().unwrap();
    if back != a {
        let d: u64 = digits.parse().unwrap();
        let d2 = if back < a { d + 1 } else { d - 1 };
        let mut s2 = d2.to_string();
        if s2.len() > digits.len() { x += 1; s2.pop(); }          // 999… + 1 = 1000…: 桁が 1 つ上がる (末尾は 0)
        else if s2.len() < digits.len() { x -= 1; }                 // 1000… − 1 = 999…: 桁が 1 つ下がる
        digits = s2;
    }
    while digits.len() > 1 && digits.ends_with('0') { digits.pop(); }
    let k = digits.len() as i32;
    let n = x + 1;
    if k <= n && n <= 21 { out.push_str(&digits); for _ in 0..(n - k) { out.push('0'); } return; }
    if 0 < n && n <= 21 { out.push_str(&digits[..n as usize]); out.push('.'); out.push_str(&digits[n as usize..]); return; }
    if -6 < n && n <= 0 { out.push_str("0."); for _ in 0..(-n) { out.push('0'); } out.push_str(&digits); return; }
    let ex = n - 1;
    let sign = if ex < 0 { '-' } else { '+' };
    if k == 1 { let _ = write!(out, "{}e{}{}", digits, sign, ex.abs()); } else { let _ = write!(out, "{}.{}e{}{}", &digits[..1], &digits[1..], sign, ex.abs()); }
}
/// 【追加 0.9811】x (0 以上) が m / 10^f (m は整数、x < 1e9、f は 0〜6) にちょうど当たる倍精度なら m
#[inline]
fn exact_dec(x: f64, f: usize) -> Option<u64> {
    if !(x < 1e9) || f > 6 { return None; }
    let p = [1.0, 10.0, 100.0, 1e3, 1e4, 1e5, 1e6][f];
    let m = (x * p).round();
    if m / p == x { Some(m as u64) } else { None }
}
/// m / 10^f を小数 f 桁 (strip なら末尾の 0 と小数点を落とす) で書く
fn push_dec(out: &mut String, m: u64, f: usize, strip: bool) {
    let p = [1u64, 10, 100, 1000, 10_000, 100_000, 1_000_000][f];
    let _ = write!(out, "{}", m / p);
    if f == 0 { return; }
    let mut d = format!("{:0w$}", m % p, w = f);
    if strip { while d.ends_with('0') { d.pop(); } if d.is_empty() { return; } }
    out.push('.'); out.push_str(&d);
}
/// (x).toFixed(f) (f は 0〜20。正確な 10 進で丸め、真ん中は大きい方へ。1e21 以上は String(x))
/// 【変更 0.9811】sima.rs から移した (点群の CSV も使う)。小数 f 桁にちょうど当たる数は桁をそのまま書く早道
pub(crate) fn js_to_fixed(x: f64, f: usize) -> String { let mut s = String::new(); js_to_fixed_push(&mut s, x, f); s }
/// (x).toFixed(f) を out の後ろに書く
pub(crate) fn js_to_fixed_push(out: &mut String, x: f64, f: usize) {
    if x.is_nan() { out.push_str("NaN"); return; }
    if x.abs() >= 1e21 || x.is_infinite() { js_num_push(out, x); return; }
    let neg = x < 0.0;
    let ax = x.abs();
    if neg { out.push('-'); }
    if let Some(m) = exact_dec(ax, f) { push_dec(out, m, f, false); return; }
    let long = format!("{:.*}", f + 30, ax);   // Rust の桁は正確な 10 進 (30 桁足せば真ん中かどうかが分かる)
    let cut = long.len() - 30;
    let (head, tail) = long.split_at(cut);
    // 捨てる桁が 5 以上なら繰り上げる (ちょうど真ん中も JS は大きい方)
    let mut s = if tail.as_bytes()[0] >= b'5' { inc_decimal(head) } else { head.to_string() };
    if s.ends_with('.') { s.pop(); }
    out.push_str(&s);
}
/// 10 進の字の最後の桁に 1 を足す ("9.99" → "10.00")
fn inc_decimal(s: &str) -> String {
    let mut b: Vec<u8> = s.as_bytes().to_vec();
    let mut i = b.len();
    loop {
        if i == 0 { b.insert(0, b'1'); break; }
        i -= 1;
        if b[i] == b'.' { continue; }
        if b[i] == b'9' { b[i] = b'0'; } else { b[i] += 1; break; }
    }
    String::from_utf8(b).unwrap()
}
/// 速い表引きの鍵の散らし方 (FxHash と同じ。表は部品の中だけで使い、外から鍵を選ばれる心配は無いので SipHash でなくてよい)
#[derive(Default, Clone, Copy)]
pub(crate) struct Fx(u64);
impl std::hash::Hasher for Fx {
    fn finish(&self) -> u64 { self.0 }
    fn write(&mut self, b: &[u8]) {
        let mut h = self.0;
        let mut c = b.chunks_exact(8);
        for w in &mut c { h = (h.rotate_left(5) ^ u64::from_le_bytes(w.try_into().unwrap())).wrapping_mul(0x51_7c_c1_b7_27_22_0a_95); }
        for &x in c.remainder() { h = (h.rotate_left(5) ^ x as u64).wrapping_mul(0x51_7c_c1_b7_27_22_0a_95); }
        self.0 = h;
    }
    fn write_u8(&mut self, i: u8) { self.0 = (self.0.rotate_left(5) ^ i as u64).wrapping_mul(0x51_7c_c1_b7_27_22_0a_95); }
    fn write_usize(&mut self, i: usize) { self.0 = (self.0.rotate_left(5) ^ i as u64).wrapping_mul(0x51_7c_c1_b7_27_22_0a_95); }
}
pub(crate) type FxMap<K, V> = std::collections::HashMap<K, V, std::hash::BuildHasherDefault<Fx>>;
/// 整数の (n).toLocaleString('ja-JP') (3 桁ごとに ,)
#[inline(never)]   // 呼ぶ所が多いので、写して大きくしない
pub(crate) fn ja_int(n: u64) -> String {
    let s = n.to_string();
    let mut out = String::new();
    for (i, c) in s.chars().enumerate() { if i > 0 && (s.len() - i) % 3 == 0 { out.push(','); } out.push(c); }
    out
}

/// JSON の数を out の後ろに書く (有限でなければ null。-0 は -0。ほかは String(数))
/// 【追加 0.9838】Json::num から分けた (Office の rtf.rs・doc_fmt.rs・xml.rs も使う)
#[inline(never)]
pub(crate) fn json_num_push(out: &mut String, v: f64) {
    if !v.is_finite() { out.push_str("null"); } else if v == 0.0 && v.is_sign_negative() { out.push_str("-0"); } else { js_num_push(out, v); }
}

/// JSON を書く
pub(crate) struct Json { pub s: String }
impl Json {
    pub fn new() -> Self { Json { s: String::new() } }
    #[inline(never)]   // 呼ぶ所が多いので、写して大きくしない
    pub fn raw(&mut self, t: &str) -> &mut Self { self.s.push_str(t); self }
    #[inline(never)]   // 呼ぶ所が多いので、写して大きくしない
    pub fn str(&mut self, t: &str) -> &mut Self {
        self.s.push('"');
        if !t.bytes().any(|c| c < 0x20 || c == b'"' || c == b'\\') { self.s.push_str(t); self.s.push('"'); return self; }   // 多くは書き換える字が無い
        for c in t.chars() {
            match c {
                '"' => self.s.push_str("\\\""),
                '\\' => self.s.push_str("\\\\"),
                c if (c as u32) < 0x20 => { let _ = write!(self.s, "\\u{:04x}", c as u32); }
                c => self.s.push(c),
            }
        }
        self.s.push('"');
        self
    }
    /// 数 (有限でなければ null。-0 は -0)
    #[inline(never)]   // 呼ぶ所が多いので、写して大きくしない
    pub fn num(&mut self, v: f64) -> &mut Self { json_num_push(&mut self.s, v); self }
    #[inline(never)]   // 呼ぶ所が多いので、写して大きくしない
    pub fn opt(&mut self, v: Option<f64>) -> &mut Self { match v { Some(x) => self.num(x), None => self.raw("null") } }
    #[inline(never)]   // 呼ぶ所が多いので、写して大きくしない
    pub fn key(&mut self, k: &str) -> &mut Self { if !self.s.ends_with('{') { self.s.push(','); } self.str(k); self.s.push(':'); self }
    /// 書き換える字の無い決まった名前の鍵 (JSON の名前の字をそのまま書く)
    #[inline(never)]
    pub fn k(&mut self, k: &str) -> &mut Self { if !self.s.ends_with('{') { self.s.push(','); } self.s.push('"'); self.s.push_str(k); self.s.push_str("\":"); self }
    #[inline(never)]   // 呼ぶ所が多いので、写して大きくしない
    pub fn sep(&mut self) -> &mut Self { if !self.s.ends_with('[') && !self.s.ends_with('{') { self.s.push(','); } self }
}
