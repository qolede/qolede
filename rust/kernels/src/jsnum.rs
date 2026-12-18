// 【追加 0.8871】JS の文字の扱いを UTF-8 のバイトで同じにする道具 (3D メッシュの文字の形式 OBJ・PLY の読みで使う)。
// ・空白: JS の正規表現の \s と String.prototype.trim の空白 (WhiteSpace と LineTerminator)。UTF-8 では
//   09〜0D・20、U+00A0、U+1680、U+2000〜U+200A、U+2028・U+2029、U+202F、U+205F、U+3000、U+FEFF
// ・Number(字句) (単項の +): 10 進 ([+-]? 数字 [. 数字] [e 指数]・. 数字)、[+-]? Infinity、0x・0o・0b (符号なし)。ほかは NaN。空は 0
// ・parseInt(字句, 10): 先頭の空白を飛ばし、符号と続く数字だけを読む (無ければ NaN)
// 10 進の値は Rust の f64 の読み (正しく丸める) と JS で同じ。0x・0o・0b は 128 ビットに入る所までを整数にし、残りの桁は
// 0 でないかの印だけ残して丸め (偶数への丸め) を JS と同じにする。
use std::hash::{BuildHasherDefault, Hasher};

/// UTF-8 の s[i..] の先頭が JS の空白なら、その文字のバイト数 (違えば 0)
#[inline]
pub(crate) fn ws_len(s: &[u8], i: usize) -> usize {
    let c = s[i];
    if c == 32 || (9..=13).contains(&c) { return 1; }
    if c < 0xC2 { return 0; }
    let at = |k: usize| if i + k < s.len() { s[i + k] } else { 0 };
    match c {
        0xC2 if at(1) == 0xA0 => 2,
        0xE1 if at(1) == 0x9A && at(2) == 0x80 => 3,
        0xE2 if at(1) == 0x80 && (matches!(at(2), 0x80..=0x8A) || matches!(at(2), 0xA8 | 0xA9 | 0xAF)) => 3,
        0xE2 if at(1) == 0x81 && at(2) == 0x9F => 3,
        0xE3 if at(1) == 0x80 && at(2) == 0x80 => 3,
        0xEF if at(1) == 0xBB && at(2) == 0xBF => 3,
        _ => 0,
    }
}
/// 末尾が空白ならその文字のバイト数 (違えば 0)。UTF-8 の文字の頭へ戻って ws_len で見る
#[inline]
fn ws_len_back(s: &[u8], end: usize) -> usize {
    if end == 0 { return 0; }
    let mut a = end - 1;
    let lim = end.saturating_sub(4);
    while a > lim && (s[a] & 0xC0) == 0x80 { a -= 1; }
    let n = ws_len(&s[..end], a);
    if n == end - a { n } else { 0 }
}
/// line.trim().split(/\s+/) の字句の位置 (始め・終わり) を out に入れる (前の中身は消す)。空の行は [""] (JS と同じく 1 つの空の字句)
pub(crate) fn split_ws(s: &[u8], a: usize, b: usize, out: &mut Vec<(usize, usize)>) {
    out.clear();
    let (mut a, mut b) = (a, b);
    loop { let n = if a < b { ws_len(&s[..b], a) } else { 0 }; if n == 0 { break; } a += n; }
    loop { let n = if b > a { ws_len_back(&s[..b], b) } else { 0 }; if n == 0 { break; } b -= n; }
    let mut i = a;
    let mut st = a;
    while i < b {
        let n = ws_len(&s[..b], i);
        if n > 0 {
            out.push((st, i));
            i += n;
            loop { let m = if i < b { ws_len(&s[..b], i) } else { 0 }; if m == 0 { break; } i += m; }
            st = i;
        } else { i += 1; }
    }
    out.push((st, b));
}

/// JS の Number(t) (t は空白を含まない字句。空なら 0)
pub(crate) fn js_number(t: &[u8]) -> f64 {
    if t.is_empty() { return 0.0; }
    let (neg, body) = match t[0] { b'+' => (false, &t[1..]), b'-' => (true, &t[1..]), _ => (false, t) };
    if body == b"Infinity" { return if neg { f64::NEG_INFINITY } else { f64::INFINITY }; }
    if body.len() > 2 && body[0] == b'0' && t[0] != b'+' && t[0] != b'-' {
        let radix = match body[1] { b'x' | b'X' => 16, b'o' | b'O' => 8, b'b' | b'B' => 2, _ => 0 };
        if radix > 0 { return radix_number(&body[2..], radix); }
    }
    // 10 進 (StrUnsignedDecimalLiteral)
    let mut i = 0;
    let d0 = i; while i < body.len() && body[i].is_ascii_digit() { i += 1; }
    let int_digits = i - d0;
    let mut frac_digits = 0;
    if i < body.len() && body[i] == b'.' { i += 1; let f0 = i; while i < body.len() && body[i].is_ascii_digit() { i += 1; } frac_digits = i - f0; }
    if int_digits + frac_digits == 0 { return f64::NAN; }
    if i < body.len() && (body[i] == b'e' || body[i] == b'E') {
        i += 1;
        if i < body.len() && (body[i] == b'+' || body[i] == b'-') { i += 1; }
        let e0 = i; while i < body.len() && body[i].is_ascii_digit() { i += 1; }
        if i == e0 { return f64::NAN; }
    }
    if i != body.len() { return f64::NAN; }
    match std::str::from_utf8(t).ok().and_then(|x| x.parse::<f64>().ok()) { Some(v) => v, None => f64::NAN }
}
fn radix_number(d: &[u8], radix: u32) -> f64 {
    if d.is_empty() { return f64::NAN; }
    let bits = match radix { 16 => 4, 8 => 3, _ => 1 };
    let mut v: u128 = 0;
    let mut sticky = false;
    let mut extra: i32 = 0;   // 128 ビットに入らなかった桁の数
    for &c in d {
        let x = match c { b'0'..=b'9' => (c - b'0') as u32, b'a'..=b'f' => (c - b'a' + 10) as u32, b'A'..=b'F' => (c - b'A' + 10) as u32, _ => 99 };
        if x >= radix { return f64::NAN; }
        if extra > 0 || v >> (128 - bits) != 0 { extra += 1; if x != 0 { sticky = true; } continue; }
        v = (v << bits) | x as u128;
    }
    if extra == 0 { return v as f64; }
    // 上位を 64 ビットに寄せ、落とした所は印 (sticky) にして丸める
    let lz = v.leading_zeros();
    let top = v << lz;   // 頭の 1 を 127 ビット目に
    let hi = (top >> 64) as u64;
    let lo_nonzero = (top as u64) != 0 || sticky;
    let m = hi | (lo_nonzero as u64);
    let e = 64 - lz as i32 + extra * bits as i32;   // 値 = m × 2^e (v は top の上 64 ビット × 2^(64 - lz))
    let r = m as f64;   // 64 ビット → 53 ビットは偶数への丸め (印が下位にあるので正しい)
    if e > 1100 { return f64::INFINITY; }
    r * 2f64.powi(e)   // 2 の累乗を掛けるのは誤差なし (大きすぎれば無限大、JS も Infinity)
}

/// JS の parseInt(t, 10) (t の先頭の空白は無い前提。符号のあと数字が無ければ NaN)
pub(crate) fn js_parse_int(t: &[u8]) -> f64 {
    let (neg, body) = match t.first() { Some(b'+') => (false, &t[1..]), Some(b'-') => (true, &t[1..]), _ => (false, t) };
    let mut n = 0;
    while n < body.len() && body[n].is_ascii_digit() { n += 1; }
    if n == 0 { return f64::NAN; }
    let v = if n <= 15 {
        let mut x = 0u64; for &c in &body[..n] { x = x * 10 + (c - b'0') as u64; } x as f64
    } else { std::str::from_utf8(&body[..n]).ok().and_then(|x| x.parse::<f64>().ok()).unwrap_or(f64::NAN) };
    if neg { -v } else { v }
}

/// 数を鍵にする表の hasher (Fx の掛け算のあと散らす。f64 のビットは下位が 0 になりやすいので finish で混ぜる)
#[derive(Default)]
pub(crate) struct FxH(u64);
impl Hasher for FxH {
    #[inline]
    fn write(&mut self, b: &[u8]) { for &x in b { self.write_u64(x as u64); } }
    #[inline]
    fn write_u64(&mut self, x: u64) { self.0 = (self.0.rotate_left(5) ^ x).wrapping_mul(0x51_7c_c1_b7_27_22_0a_95); }
    #[inline]
    fn write_u32(&mut self, x: u32) { self.write_u64(x as u64); }
    #[inline]
    fn write_i32(&mut self, x: i32) { self.write_u64(x as u32 as u64); }
    #[inline]
    fn write_usize(&mut self, x: usize) { self.write_u64(x as u64); }
    #[inline]
    fn finish(&self) -> u64 { let mut h = self.0; h ^= h >> 33; h = h.wrapping_mul(0xff51afd7ed558ccd); h ^= h >> 33; h }
}
pub(crate) type FxMap<K, V> = std::collections::HashMap<K, V, BuildHasherDefault<FxH>>;

/// 開番地法の小さな表 (鍵 → u32)。std の HashMap は wasm32 で遅かった (OBJ の法線つきの面で 1 面 10 µs) ので自前で持つ。
/// 鍵の番地は h (鍵の 64 ビットの要約) を散らして決め、埋まりが半分を超えたら倍にする
pub(crate) struct OpenMap<K: Copy + PartialEq> { keys: Vec<K>, hs: Vec<u64>, vals: Vec<u32>, slot: Vec<u32>, mask: usize }
impl<K: Copy + PartialEq> OpenMap<K> {
    pub(crate) fn new() -> Self { OpenMap { keys: Vec::new(), hs: Vec::new(), vals: Vec::new(), slot: vec![u32::MAX; 16], mask: 15 } }
    #[inline]
    fn mix(mut h: u64) -> u64 { h ^= h >> 33; h = h.wrapping_mul(0xff51afd7ed558ccd); h ^= h >> 33; h = h.wrapping_mul(0xc4ceb9fe1a85ec53); h ^ (h >> 33) }
    /// 鍵 k (要約 h) の値。無ければ v を入れて None
    #[inline]
    pub(crate) fn get_or_insert(&mut self, k: K, h: u64, v: u32) -> Option<u32> {
        let h = Self::mix(h);
        let mut i = h as usize & self.mask;
        loop {
            let s = self.slot[i];
            if s == u32::MAX { break; }
            let si = s as usize;
            if self.hs[si] == h && self.keys[si] == k { return Some(self.vals[si]); }
            i = (i + 1) & self.mask;
        }
        self.slot[i] = self.keys.len() as u32;
        self.keys.push(k); self.hs.push(h); self.vals.push(v);
        if self.keys.len() * 2 > self.mask {
            let cap = (self.mask + 1) * 2;
            self.mask = cap - 1;
            self.slot = vec![u32::MAX; cap];
            for (n, &hh) in self.hs.iter().enumerate() {
                let mut i = hh as usize & self.mask;
                while self.slot[i] != u32::MAX { i = (i + 1) & self.mask; }
                self.slot[i] = n as u32;
            }
        }
        None
    }
}

// ---- 【追加 0.9191】JS の数を文字にする (点群の CSV・ASCII グリッドの書き出し) ----

/// JS の Math.round
#[inline]
pub(crate) fn js_round(v: f64) -> f64 {
    if !v.is_finite() { return v; }
    let f = v.floor();
    let r = if v - f >= 0.5 { f + 1.0 } else { f };
    if r == 0.0 && v.is_sign_negative() { -0.0 } else { r }
}

/// x が m / 1000 (m は整数、|x| < 1e9) にちょうど当たる倍精度なら m (小数 3 桁までの数の早道。最短の桁も toFixed(3) も m の桁になる)
#[inline]
fn milli(x: f64) -> Option<i64> {
    if !(x.abs() < 1e9) { return None; }
    let m = (x * 1000.0).round();
    if m / 1000.0 == x { Some(m as i64) } else { None }
}
/// m / 1000 を小数 3 桁 (strip なら末尾の 0 と小数点を落とす) で
fn put_milli(m: i64, strip: bool, out: &mut Vec<u8>) {
    use std::io::Write;
    if m < 0 { out.push(b'-'); }
    let a = m.unsigned_abs();
    let (ip, fp) = (a / 1000, a % 1000);
    let _ = write!(out, "{}", ip);
    if strip {
        if fp == 0 { return; }
        let mut d = [b'0' + (fp / 100) as u8, b'0' + (fp / 10 % 10) as u8, b'0' + (fp % 10) as u8];
        let mut k = 3; while d[k - 1] == b'0' { k -= 1; }
        out.push(b'.'); out.extend_from_slice(&mut d[..k]);
    } else {
        out.push(b'.'); out.extend_from_slice(&[b'0' + (fp / 100) as u8, b'0' + (fp / 10 % 10) as u8, b'0' + (fp % 10) as u8]);
    }
}

/// JS の String(x) (Number::toString、10 進)。数字は最短で元に戻る並び (Rust の {:e} と同じ選び方)、置き方は JS の決まり
pub(crate) fn js_num_str(x: f64, out: &mut Vec<u8>) {
    use std::io::Write;
    if x.is_nan() { out.extend_from_slice(b"NaN"); return; }
    if x == 0.0 { out.push(b'0'); return; }
    if x.is_infinite() { out.extend_from_slice(if x < 0.0 { b"-Infinity" } else { b"Infinity" }); return; }
    if x < 0.0 { out.push(b'-'); return js_num_str(-x, out); }
    if let Some(m) = milli(x) { return put_milli(m, true, out); }
    let mut tmp: Vec<u8> = Vec::with_capacity(32);
    let _ = write!(tmp, "{:e}", x);
    // 最短の桁数 k で、正確な値を丸め直す (同じ近さの候補が 2 つなら偶数。JS の決まり。{:e} は大きい方を選ぶことがある)
    let k0 = tmp.iter().position(|&c| c == b'e').unwrap_or(tmp.len());
    let nd = tmp[..k0].iter().filter(|&&c| c != b'.').count();
    if nd > 1 { tmp.clear(); let _ = write!(tmp, "{:.*e}", nd - 1, x); }
    let epos = tmp.iter().position(|&c| c == b'e').unwrap_or(tmp.len());
    let digits: Vec<u8> = tmp[..epos].iter().copied().filter(|&c| c != b'.').collect();
    let e: i32 = std::str::from_utf8(&tmp[epos + 1..]).ok().and_then(|s| s.parse().ok()).unwrap_or(0);
    let k = digits.len() as i32;
    let n = e + 1;
    if k <= n && n <= 21 {
        out.extend_from_slice(&digits);
        for _ in 0..(n - k) { out.push(b'0'); }
    } else if 0 < n && n <= 21 {
        out.extend_from_slice(&digits[..n as usize]); out.push(b'.'); out.extend_from_slice(&digits[n as usize..]);
    } else if -6 < n && n <= 0 {
        out.extend_from_slice(b"0.");
        for _ in 0..(-n) { out.push(b'0'); }
        out.extend_from_slice(&digits);
    } else {
        out.push(digits[0]);
        if k > 1 { out.push(b'.'); out.extend_from_slice(&digits[1..]); }
        out.push(b'e'); out.push(if n - 1 >= 0 { b'+' } else { b'-' });
        let _ = write!(out, "{}", (n - 1).abs());
    }
}

/// x の正確な値 × 2000 が奇数の整数か (x × 1000 がちょうど ○.5。toFixed(3) の引き分け)
fn tie3(x: f64) -> Option<u128> {
    let b = x.to_bits();
    let ex = ((b >> 52) & 0x7ff) as i32;
    let man = b & ((1u64 << 52) - 1);
    let (m, e) = if ex == 0 { (man, -1074) } else { (man | (1u64 << 52), ex - 1075) };
    if e >= 0 || m == 0 { return None; }
    let v = (m as u128) * 2000;
    let k = -e;
    if k >= 128 || v.trailing_zeros() != k as u32 { return None; }
    Some(v >> k)   // 奇数 2n+1
}

/// JS の x.toFixed(3)
pub(crate) fn js_fixed3(x: f64, out: &mut Vec<u8>) {
    use std::io::Write;
    if !x.is_finite() { return js_num_str(x, out); }
    if x < 0.0 { out.push(b'-'); return js_fixed3(-x, out); }
    let x = if x == 0.0 { 0.0 } else { x };   // -0 は "0.000"
    if x >= 1e21 { return js_num_str(x, out); }
    if let Some(m) = milli(x) { return put_milli(m, false, out); }
    if let Some(odd) = tie3(x) {
        // 引き分けは大きい方 (n + 1)
        let n = (odd - 1) / 2 + 1;
        let s = format!("{:04}", n);
        let (a, b) = s.split_at(s.len() - 3);
        out.extend_from_slice(a.as_bytes()); out.push(b'.'); out.extend_from_slice(b.as_bytes());
        return;
    }
    let _ = write!(out, "{:.3}", x);
}

/// 試験用: js_num_str (k = 0) と js_fixed3 (k = 1) の文字を RESULT に
#[no_mangle]
pub extern "C" fn js_num_text(x: f64, k: u32) -> usize {
    let mut v = Vec::new();
    if k == 0 { js_num_str(x, &mut v) } else { js_fixed3(x, &mut v) }
    let n = v.len();
    crate::set_result(v);
    n
}
