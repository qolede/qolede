// 【追加 0.9741】JS (ブラウザ) と同じ結果を Rust で出すための道具。DM・SIMA の読み取り (dm.rs・sima.rs) が使う。
//   ・Shift_JIS の字への変換 (WHATWG Encoding の shift_jis decoder と同じ。ブラウザの TextDecoder('shift_jis') と同じ字になる)。
//     【変更 0.10041】encoding_rs に任せた (textdec.rs)。ブラウザの字と同じかは tests/regress/sjis-compare.mjs が Chrome で全部の組を確かめる。
//   ・JS の空白 (String.prototype.trim と正規表現の \s が除く字)
//   ・JS の Number → 文字 (String(数)) と ja-JP の桁区切り (toLocaleString)
//   ・JSON を書く (JS が JSON.parse で読む。数は String(数) と同じ書き方で、-0 は "-0")
use std::fmt::Write;

/// Shift_JIS のバイトを字にする (TextDecoder('shift_jis') と同じ。壊れた所は U+FFFD)
/// 【変更 0.10041】encoding_rs の SHIFT_JIS (textdec.rs)。0.9741〜0.10031 の自前の表 sjis_jis0208.bin と変換は消した
pub(crate) fn sjis_decode(b: &[u8]) -> String { crate::textdec::sjis(b, false).unwrap_or_default() }
/// 【追加 0.9771】fatal なら壊れた所で None (TextDecoder('shift_jis', { fatal: true }) と同じ。EMF・WMF の図 metafile.rs が使う)
pub(crate) fn sjis_decode_opt(b: &[u8], fatal: bool) -> Option<String> { crate::textdec::sjis(b, fatal) }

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
    let short = format!("{a:e}");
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
    // 小数の桁 (前に 0 を詰める。【変更 0.10988】format! の文字列を作らない)
    let mut d = [b'0'; 6];
    let mut r = m % p;
    for i in (0..f).rev() { d[i] = b'0' + (r % 10) as u8; r /= 10; }
    let mut n = f;
    if strip { while n > 0 && d[n - 1] == b'0' { n -= 1; } if n == 0 { return; } }
    out.push('.');
    for &c in &d[..n] { out.push(c as char); }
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
    // 【追加 0.10988】早道: x·10^f が 1e9 未満なら掛け算の誤差は 1.2e-7 未満。小数部が真ん中 (0.5) から 1e-6 より離れていれば
    // 丸めの向きは正確な 10 進と同じ (Visio の道筋の座標など、toFixed(2) を多く書く所が 2 倍余り速い)
    if f <= 6 {
        let k = ax * [1.0, 10.0, 100.0, 1e3, 1e4, 1e5, 1e6][f];
        if k < 1e9 {
            let fl = k.floor(); let fr = k - fl;
            if (fr - 0.5).abs() > 1e-6 { push_dec(out, (if fr > 0.5 { fl + 1.0 } else { fl }) as u64, f, false); return; }
        }
    }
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
    fn finish(&self) -> u64 { self.0 }   // 混ぜた値を返す
    fn write(&mut self, b: &[u8]) {   // バイト列を 8 バイトずつ混ぜて値にする (FxHash 風)
        let mut h = self.0;
        let mut c = b.chunks_exact(8);
        for w in &mut c { h = (h.rotate_left(5) ^ u64::from_le_bytes(w.try_into().unwrap())).wrapping_mul(0x51_7c_c1_b7_27_22_0a_95); }
        for &x in c.remainder() { h = (h.rotate_left(5) ^ x as u64).wrapping_mul(0x51_7c_c1_b7_27_22_0a_95); }
        self.0 = h;
    }
    fn write_u8(&mut self, i: u8) { self.0 = (self.0.rotate_left(5) ^ i as u64).wrapping_mul(0x51_7c_c1_b7_27_22_0a_95); }   // 1 バイトを混ぜて値にする
    fn write_usize(&mut self, i: usize) { self.0 = (self.0.rotate_left(5) ^ i as u64).wrapping_mul(0x51_7c_c1_b7_27_22_0a_95); }   // 整数を混ぜて値にする
}
pub(crate) type FxMap<K, V> = std::collections::HashMap<K, V, std::hash::BuildHasherDefault<Fx>>;   // ハッシュの速い表 (HashMap)
/// 整数の (n).toLocaleString('ja-JP') (3 桁ごとに ,)
#[inline(never)]   // 呼ぶ所が多いので、写して大きくしない
pub(crate) fn ja_int(n: u64) -> String {
    let s = n.to_string();
    let mut out = String::new();
    for (i, c) in s.chars().enumerate() { if i > 0 && (s.len() - i).is_multiple_of(3) { out.push(','); } out.push(c); }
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
    pub fn new() -> Self { Json { s: String::new() } }   // 空の JSON の書き手を作る
    #[inline(never)]   // 呼ぶ所が多いので、写して大きくしない
    pub fn raw(&mut self, t: &str) -> &mut Self { self.s.push_str(t); self }   // 文字をそのまま足す
    #[inline(never)]   // 呼ぶ所が多いので、写して大きくしない
    pub fn str(&mut self, t: &str) -> &mut Self {   // 文字を JSON の引用符つきで足す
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
    pub fn opt(&mut self, v: Option<f64>) -> &mut Self { match v { Some(x) => self.num(x), None => self.raw("null") } }   // 数か null を足す
    #[inline(never)]   // 呼ぶ所が多いので、写して大きくしない
    pub fn key(&mut self, k: &str) -> &mut Self { if !self.s.ends_with('{') { self.s.push(','); } self.str(k); self.s.push(':'); self }   // 名前と : を書く (2 つ目からは前に ,)
    /// 書き換える字の無い決まった名前の鍵 (JSON の名前の字をそのまま書く)
    #[inline(never)]
    pub fn k(&mut self, k: &str) -> &mut Self { if !self.s.ends_with('{') { self.s.push(','); } self.s.push('"'); self.s.push_str(k); self.s.push_str("\":"); self }
    #[inline(never)]   // 呼ぶ所が多いので、写して大きくしない
    pub fn sep(&mut self) -> &mut Self { if !self.s.ends_with('[') && !self.s.ends_with('{') { self.s.push(','); } self }   // 直前が [ か { でなければ , を足す
}

/// 【追加 0.11055】Array.prototype.sort(cmp) と同じ並べ替え (V8 の TimSort: third_party/v8/builtins/array-sort.tq の写し)。
///   比べる関数が筋の通らない答え (NaN を 0 とみなすので、NaN の混じった a − b など) を返しても、V8 と同じ並びになるように手順を写した。
///   cmp の答えの NaN は 0 (ToNumber の後の符号だけを見る)。答え合わせは tests/unit/js-sort-11832.test.ts (本物の V8 の sort と比べる)
pub(crate) fn js_sort_by<T: Copy>(a: &mut [T], mut cmp: impl FnMut(T, T) -> f64) {
    let n = a.len();
    if n < 2 { return; }
    let mut st = Ts { runs: Vec::new(), min_gallop: 7 };
    let c = |x: T, y: T, f: &mut dyn FnMut(T, T) -> f64| { let r = f(x, y); if r.is_nan() { 0.0 } else { r } };
    let mut f = |x: T, y: T| c(x, y, &mut cmp);
    let mut remaining = n;
    let mut low = 0;
    let min_run = { let mut m = n; let mut r = 0; while m >= 64 { r |= m & 1; m >>= 1; } m + r };
    while remaining != 0 {
        let mut cur = count_and_make_run(a, low, low + remaining, &mut f);
        if cur < min_run {
            let forced = min_run.min(remaining);
            binary_insertion_sort(a, low, low + cur, low + forced, &mut f);
            cur = forced;
        }
        st.runs.push((low, cur));
        merge_collapse(a, &mut st, &mut f);
        low += cur;
        remaining -= cur;
    }
    while st.runs.len() > 1 {
        let mut k = st.runs.len() - 2;
        if k > 0 && st.runs[k - 1].1 < st.runs[k + 1].1 { k -= 1; }
        merge_at(a, &mut st, k, &mut f);
    }
}
struct Ts { runs: Vec<(usize, usize)>, min_gallop: usize }
fn count_and_make_run<T: Copy>(a: &mut [T], low_arg: usize, high: usize, f: &mut impl FnMut(T, T) -> f64) -> usize {   // TimSort: 先頭から続く昇順 (降順なら反転) の並びの長さを数える
    let low = low_arg + 1;
    if low == high { return 1; }
    let mut run = 2;
    let order = f(a[low], a[low - 1]);
    let desc = order < 0.0;
    let mut prev = a[low];
    for idx in low + 1..high {
        let cur = a[idx];
        let o = f(cur, prev);
        if desc { if o >= 0.0 { break; } } else if o < 0.0 { break; }
        prev = cur;
        run += 1;
    }
    if desc { a[low_arg..low_arg + run].reverse(); }
    run
}
fn binary_insertion_sort<T: Copy>(a: &mut [T], low: usize, start_arg: usize, high: usize, f: &mut impl FnMut(T, T) -> f64) {   // TimSort: 二分探索の挿入ソートで短い並びを整える
    let mut start = if low == start_arg { start_arg + 1 } else { start_arg };
    while start < high {
        let (mut left, mut right) = (low, start);
        let pivot = a[start];
        while left < right {
            let mid = left + ((right - left) >> 1);
            if f(pivot, a[mid]) < 0.0 { right = mid; } else { left = mid + 1; }
        }
        let mut p = start;
        while p > left { a[p] = a[p - 1]; p -= 1; }
        a[left] = pivot;
        start += 1;
    }
}
fn run_ok(r: &[(usize, usize)], n: usize) -> bool { if n < 2 { return true; } r[n - 2].1 > r[n - 1].1 + r[n].1 }   // ならびの規則 (前の 2 つの長さの和が次より大きい) を満たすか (TimSort)
fn merge_collapse<T: Copy>(a: &mut [T], st: &mut Ts, f: &mut impl FnMut(T, T) -> f64) {   // TimSort: 並びの長さの条件が合うまで隣り合う並びを併合する
    while st.runs.len() > 1 {
        let mut n = st.runs.len() - 2;
        if !run_ok(&st.runs, n + 1) || !run_ok(&st.runs, n) {
            if st.runs[n - 1].1 < st.runs[n + 1].1 { n -= 1; }
            merge_at(a, st, n, f);
        } else if st.runs[n].1 <= st.runs[n + 1].1 {
            merge_at(a, st, n, f);
        } else { break; }
    }
}
fn merge_at<T: Copy>(a: &mut [T], st: &mut Ts, i: usize, f: &mut impl FnMut(T, T) -> f64) {   // TimSort: i 番目と次の並びを併合する
    let (mut base_a, mut len_a) = st.runs[i];
    let (base_b, mut len_b) = st.runs[i + 1];
    st.runs[i].1 = len_a + len_b;
    st.runs.remove(i + 1);
    let key_right = a[base_b];
    let k = gallop_right(a, key_right, base_a, len_a, 0, f);
    base_a += k;
    len_a -= k;
    if len_a == 0 { return; }
    let key_left = a[base_a + len_a - 1];
    len_b = gallop_left(a, key_left, base_b, len_b, len_b - 1, f);
    if len_b == 0 { return; }
    if len_a <= len_b { merge_low(a, st, base_a, len_a, base_b, len_b, f); } else { merge_high(a, st, base_a, len_a, base_b, len_b, f); }
}
/// 並び arr[base..base+length] の中で key を入れる一番左の位置 (同じものは左へ)
fn gallop_left<T: Copy>(arr: &[T], key: T, base: usize, length: usize, hint: usize, f: &mut impl FnMut(T, T) -> f64) -> usize {
    let (mut last, mut ofs): (isize, isize) = (0, 1);
    let h = hint as isize;
    if f(arr[base + hint], key) < 0.0 {
        let max = length as isize - h;
        while ofs < max {
            if f(arr[(base as isize + h + ofs) as usize], key) >= 0.0 { break; }
            last = ofs;
            ofs = (ofs << 1) + 1;
        }
        if ofs > max { ofs = max; }
        last += h; ofs += h;
    } else {
        let max = h + 1;
        while ofs < max {
            if f(arr[(base as isize + h - ofs) as usize], key) < 0.0 { break; }
            last = ofs;
            ofs = (ofs << 1) + 1;
        }
        if ofs > max { ofs = max; }
        let t = last;
        last = h - ofs;
        ofs = h - t;
    }
    last += 1;
    while last < ofs {
        let m = last + ((ofs - last) >> 1);
        if f(arr[(base as isize + m) as usize], key) < 0.0 { last = m + 1; } else { ofs = m; }
    }
    ofs as usize
}
/// 並び arr[base..base+length] の中で key を入れる一番右の位置 (同じものは右へ)
fn gallop_right<T: Copy>(arr: &[T], key: T, base: usize, length: usize, hint: usize, f: &mut impl FnMut(T, T) -> f64) -> usize {
    let (mut last, mut ofs): (isize, isize) = (0, 1);
    let h = hint as isize;
    if f(key, arr[base + hint]) < 0.0 {
        let max = h + 1;
        while ofs < max {
            if f(key, arr[(base as isize + h - ofs) as usize]) >= 0.0 { break; }
            last = ofs;
            ofs = (ofs << 1) + 1;
        }
        if ofs > max { ofs = max; }
        let t = last;
        last = h - ofs;
        ofs = h - t;
    } else {
        let max = length as isize - h;
        while ofs < max {
            if f(key, arr[(base as isize + h + ofs) as usize]) < 0.0 { break; }
            last = ofs;
            ofs = (ofs << 1) + 1;
        }
        if ofs > max { ofs = max; }
        last += h; ofs += h;
    }
    last += 1;
    while last < ofs {
        let m = last + ((ofs - last) >> 1);
        if f(key, arr[(base as isize + m) as usize]) < 0.0 { ofs = m; } else { last = m + 1; }
    }
    ofs as usize
}
fn merge_low<T: Copy>(a: &mut [T], st: &mut Ts, base_a: usize, len_a0: usize, base_b: usize, len_b0: usize, f: &mut impl FnMut(T, T) -> f64) {   // TimSort: 前の並びが短いとき、前から併合する
    let (mut len_a, mut len_b) = (len_a0, len_b0);
    let tmp: Vec<T> = a[base_a..base_a + len_a].to_vec();
    let (mut dest, mut ct, mut cb) = (base_a, 0usize, base_b);
    a[dest] = a[cb]; dest += 1; cb += 1;
    // 終わり方: 0 = Succeed、1 = CopyB
    let end: u8 = 'outer: {
        len_b -= 1;
        if len_b == 0 { break 'outer 0; }
        if len_a == 1 { break 'outer 1; }
        let mut mg = st.min_gallop;
        loop {
            let (mut wa, mut wb) = (0usize, 0usize);
            loop {
                if f(a[cb], tmp[ct]) < 0.0 {
                    a[dest] = a[cb]; dest += 1; cb += 1; wb += 1; len_b -= 1; wa = 0;
                    if len_b == 0 { break 'outer 0; }
                    if wb >= mg { break; }
                } else {
                    a[dest] = tmp[ct]; dest += 1; ct += 1; wa += 1; len_a -= 1; wb = 0;
                    if len_a == 1 { break 'outer 1; }
                    if wa >= mg { break; }
                }
            }
            mg += 1;
            let mut first = true;
            while wa >= 7 || wb >= 7 || first {
                first = false;
                mg = if mg > 1 { mg - 1 } else { 1 };
                st.min_gallop = mg;
                wa = gallop_right(&tmp, a[cb], ct, len_a, 0, f);
                if wa > 0 {
                    a[dest..dest + wa].copy_from_slice(&tmp[ct..ct + wa]);
                    dest += wa; ct += wa; len_a -= wa;
                    if len_a == 1 { break 'outer 1; }
                    if len_a == 0 { break 'outer 0; }
                }
                a[dest] = a[cb]; dest += 1; cb += 1;
                len_b -= 1;
                if len_b == 0 { break 'outer 0; }
                wb = gallop_left(a, tmp[ct], cb, len_b, 0, f);
                if wb > 0 {
                    a.copy_within(cb..cb + wb, dest);
                    dest += wb; cb += wb; len_b -= wb;
                    if len_b == 0 { break 'outer 0; }
                }
                a[dest] = tmp[ct]; dest += 1; ct += 1;
                len_a -= 1;
                if len_a == 1 { break 'outer 1; }
            }
            mg += 1;
            st.min_gallop = mg;
        }
    };
    if end == 0 {
        if len_a > 0 { a[dest..dest + len_a].copy_from_slice(&tmp[ct..ct + len_a]); }
    } else {
        a.copy_within(cb..cb + len_b, dest);
        a[dest + len_b] = tmp[ct];
    }
}
fn merge_high<T: Copy>(a: &mut [T], st: &mut Ts, base_a: usize, len_a0: usize, base_b: usize, len_b0: usize, f: &mut impl FnMut(T, T) -> f64) {   // TimSort: 後ろの並びが短いとき、後ろから併合する
    let (mut len_a, mut len_b) = (len_a0, len_b0);
    let tmp: Vec<T> = a[base_b..base_b + len_b].to_vec();
    let mut dest = (base_b + len_b - 1) as isize;
    let mut ct = (len_b - 1) as isize;
    let mut ca = (base_a + len_a - 1) as isize;
    a[dest as usize] = a[ca as usize]; dest -= 1; ca -= 1;
    // 終わり方: 0 = Succeed、1 = CopyA
    let end: u8 = 'outer: {
        len_a -= 1;
        if len_a == 0 { break 'outer 0; }
        if len_b == 1 { break 'outer 1; }
        let mut mg = st.min_gallop;
        loop {
            let (mut wa, mut wb) = (0usize, 0usize);
            loop {
                if f(tmp[ct as usize], a[ca as usize]) < 0.0 {
                    a[dest as usize] = a[ca as usize]; dest -= 1; ca -= 1; wa += 1; len_a -= 1; wb = 0;
                    if len_a == 0 { break 'outer 0; }
                    if wa >= mg { break; }
                } else {
                    a[dest as usize] = tmp[ct as usize]; dest -= 1; ct -= 1; wb += 1; len_b -= 1; wa = 0;
                    if len_b == 1 { break 'outer 1; }
                    if wb >= mg { break; }
                }
            }
            mg += 1;
            let mut first = true;
            while wa >= 7 || wb >= 7 || first {
                first = false;
                mg = if mg > 1 { mg - 1 } else { 1 };
                st.min_gallop = mg;
                let k = gallop_right(a, tmp[ct as usize], base_a, len_a, len_a - 1, f);
                wa = len_a - k;
                if wa > 0 {
                    dest -= wa as isize; ca -= wa as isize;
                    a.copy_within((ca + 1) as usize..(ca + 1) as usize + wa, (dest + 1) as usize);
                    len_a -= wa;
                    if len_a == 0 { break 'outer 0; }
                }
                a[dest as usize] = tmp[ct as usize]; dest -= 1; ct -= 1;
                len_b -= 1;
                if len_b == 1 { break 'outer 1; }
                let k = gallop_left(&tmp, a[ca as usize], 0, len_b, len_b - 1, f);
                wb = len_b - k;
                if wb > 0 {
                    dest -= wb as isize; ct -= wb as isize;
                    let s = (ct + 1) as usize;
                    a[(dest + 1) as usize..(dest + 1) as usize + wb].copy_from_slice(&tmp[s..s + wb]);
                    len_b -= wb;
                    if len_b == 1 { break 'outer 1; }
                    if len_b == 0 { break 'outer 0; }
                }
                a[dest as usize] = a[ca as usize]; dest -= 1; ca -= 1;
                len_a -= 1;
                if len_a == 0 { break 'outer 0; }
            }
            mg += 1;
            st.min_gallop = mg;
        }
    };
    if end == 0 {
        if len_b > 0 { let d = (dest - (len_b as isize - 1)) as usize; a[d..d + len_b].copy_from_slice(&tmp[0..len_b]); }
    } else {
        dest -= len_a as isize; ca -= len_a as isize;
        a.copy_within((ca + 1) as usize..(ca + 1) as usize + len_a, (dest + 1) as usize);
        a[dest as usize] = tmp[ct as usize];
    }
}
/// 【追加 0.11055】答え合わせ用: f64 の並び (ptr, n) の番号 0..n を (i, j) => v[i] − v[j] で並べ替え、OUT_F64 に番号を
#[unsafe(no_mangle)]
pub unsafe extern "C" fn js_sort_check(ptr: *const f64, n: usize) { unsafe {
    let v = if n == 0 { &[][..] } else { std::slice::from_raw_parts(ptr, n) };
    let mut idx: Vec<usize> = (0..n).collect();
    js_sort_by(&mut idx, |i, j| v[i] - v[j]);
    let o = &mut *(&raw mut crate::OUT_F64);
    o.clear();
    o.extend(idx.iter().map(|&i| i as f64));
}}
