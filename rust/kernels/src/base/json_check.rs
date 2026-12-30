// 【追加 0.11946】JSON の確かめ (src/app/formats/data/data-read.ts から。0.11945 までは TypeScript、控えは tests/unit/ref/small-11946/data-read.ts)。
//   ・json_scan     同じ名前のキーの数と最初の道筋・桁が変わりうる数があるか・JavaScript の数にすると字面どおりに戻らない数の場所
//   ・json_error    読めない JSON の誤りの場所 (行・桁)
//   ・json_reindent 字面を保ったまま 2 字下げにする
// 値を作るのは JS の JSON.parse のまま。ここは文字をなめるだけで、JS は返った場所に字面つきの数 (JsonNum) を入れる
use crate::base::jsnum::js_number;
use crate::base::jsutil::js_num_str;
use crate::{bytes, set_result, text_clear, text_push, text_push_u16, OUT_F64};
use std::borrow::Cow;
use std::collections::HashSet;

fn dig(c: u8) -> bool { c.is_ascii_digit() }   // 数字か

/// /\d(?:\.?\d){15}|\d[eE][+-]?\d{3}/ に当たる所があるか (数字が 16 個以上並ぶ、または指数が 3 桁以上)
fn long_num(s: &[u8]) -> bool {
    let at = |i: usize| s.get(i).copied().unwrap_or(0);
    let (mut i, mut run) = (0, 0);
    while i < s.len() {
        let c = s[i];
        if dig(c) {
            run += 1;
            if run >= 16 { return true; }
            let e = at(i + 1);
            if e == b'e' || e == b'E' {
                let k = if matches!(at(i + 2), b'+' | b'-') { i + 3 } else { i + 2 };
                if dig(at(k)) && dig(at(k + 1)) && dig(at(k + 2)) { return true; }
            }
        } else if !(c == b'.' && run > 0 && dig(at(i + 1))) { run = 0; }
        i += 1;
    }
    false
}
/// i から始まる数の終わりと、JavaScript の数にして書き戻すと字面が変わるか。
/// 数字が 15 個以下で、指数も先頭の 0 も小数の終わりの 0 も無い数は必ず同じに戻るので、そうでない数だけ確かめる
fn num_at(s: &[u8], i: usize) -> (usize, bool) {
    let mut j = if s[i] == b'-' { i + 1 } else { i };
    let (mut nd, mut odd, mut dot, mut last) = (0, s.get(j) == Some(&b'0'), false, 0u8);
    while j < s.len() {
        let d = s[j];
        if dig(d) { nd += 1; } else if d == b'.' { dot = true; } else if matches!(d, b'e' | b'E' | b'+' | b'-') { odd = true; } else { break; }
        last = d;
        j += 1;
    }
    let t = &s[i..j];
    (j, (odd || nd > 15 || (dot && last == b'0')) && js_num_str(js_number(t)).as_bytes() != t)
}

fn hex4(s: &[u8]) -> Option<u32> { let mut v = 0; for k in 0..4 { v = v * 16 + (*s.get(k)? as char).to_digit(16)?; } Some(v) }   // 先頭の 16 進 4 字の値 (違う字があれば None)
/// 符号位置を UTF-8 の形で足す (対になっていないサロゲートもそのまま。比べるためと、JS に UTF-16 で返すため)
fn push_cp(o: &mut Vec<u8>, c: u32) {
    if c < 0x80 { o.push(c as u8); } else if c < 0x800 { o.extend([0xC0 | (c >> 6) as u8, 0x80 | (c & 63) as u8]); }
    else if c < 0x10000 { o.extend([0xE0 | (c >> 12) as u8, 0x80 | (c >> 6 & 63) as u8, 0x80 | (c & 63) as u8]); }
    else { o.extend([0xF0 | (c >> 18) as u8, 0x80 | (c >> 12 & 63) as u8, 0x80 | (c >> 6 & 63) as u8, 0x80 | (c & 63) as u8]); }
}
/// \ を含むキーを JSON.parse と同じに読む。読めなければ None
fn unescape(s: &[u8]) -> Option<Vec<u8>> {
    let mut o = Vec::with_capacity(s.len());
    let mut i = 0;
    while i < s.len() {
        let c = s[i];
        if c < 0x20 { return None; }
        if c != b'\\' { o.push(c); i += 1; continue; }
        let e = *s.get(i + 1)?;
        i += 2;
        match e {
            b'"' | b'\\' | b'/' => o.push(e),
            b'b' => o.push(8), b'f' => o.push(12), b'n' => o.push(10), b'r' => o.push(13), b't' => o.push(9),
            b'u' => {
                let mut v = hex4(&s[i..])?;
                i += 4;
                if (0xD800..0xDC00).contains(&v) && s.get(i) == Some(&b'\\') && s.get(i + 1) == Some(&b'u')
                    && let Some(l) = hex4(&s[i + 2..]) && (0xDC00..0xE000).contains(&l) { v = 0x10000 + ((v - 0xD800) << 10) + (l - 0xDC00); i += 6; }
                push_cp(&mut o, v);
            }
            _ => return None,
        }
    }
    Some(o)
}
/// UTF-8 (対になっていないサロゲートも許す) を UTF-16 に
fn units(s: &[u8]) -> Vec<u16> {
    if let Ok(t) = std::str::from_utf8(s) { return t.encode_utf16().collect(); }
    let mut o = Vec::new();
    let mut i = 0;
    while i < s.len() {
        let c = s[i] as u32;
        let (n, mut v) = if c < 0x80 { (1, c) } else if c < 0xE0 { (2, c & 31) } else if c < 0xF0 { (3, c & 15) } else { (4, c & 7) };
        for k in 1..n { v = v << 6 | (s.get(i + k).copied().unwrap_or(0) as u32 & 63); }
        i += n;
        if v >= 0x10000 { let c = v - 0x10000; o.push(0xD800 + (c >> 10) as u16); o.push(0xDC00 + (c & 0x3FF) as u16); } else { o.push(v as u16); }
    }
    o
}

type Key<'a> = Cow<'a, [u8]>;   // 物の鍵の名前 (逃がしの無い鍵は写さずに指す)
enum Seen<'a> { Arr(Vec<Key<'a>>), Set(HashSet<Key<'a>>) }   // キーが 8 個までは並び、超えたら Set (小さなオブジェクトごとに Set を作らない)
struct Frame<'a> { obj: bool, seen: Seen<'a>, key: Option<Key<'a>>, idx: usize, id: u32 }   // id: JS に知らせた入れ物の番号 (0 はまだ)

/// 道筋 (a.b[3].c)。一番下の入れ物まで
fn path_of(st: &[Frame]) -> Vec<u8> {
    let mut p: Vec<u8> = Vec::new();
    for f in &st[..st.len() - 1] {
        if f.obj { if !p.is_empty() { p.push(b'.'); } if let Some(k) = &f.key { p.extend_from_slice(k); } } else { p.extend_from_slice(format!("[{}]", f.idx).as_bytes()); }
    }
    p
}

/// 1 回なめて調べる。p・n は UTF-8。
/// 戻り値の印: 1 = 桁が変わりうる数がある (LONG_NUM)、2 = 字面どおりに戻らない数がある、4 = その数が一番上の値 (入れ物の外)。2 は 1 のときだけ立つ。
/// OUT_F64 の頭 3 つは [同じ名前のキーの数, 最初の道筋の位置, 長さ] (文は OUT_TEXT)。
/// 続けて、同じ名前のキーが無く 1 が立っているとき、置き換える数を文書の順に 6 つずつ:
///   [種類 (0 = 入れ物・1 = 数), 親の入れ物の番号, キーの位置 (親が配列なら -1), キーの長さ (親が配列ならその中の番号), 数: 字面の位置 / 入れ物: 自分の番号, 数: 字面の長さ / 入れ物: オブジェクトなら 1・配列なら 0]
/// 入れ物の番号 1 は一番上。入れ物は、その中に置き換える数があるときだけ、数より前に出る
#[unsafe(no_mangle)]
pub unsafe extern "C" fn json_scan(p: *const u8, n: usize) -> i32 { unsafe {
    let s = bytes(p, n);
    text_clear();
    let long = long_num(s);
    let mut out: Vec<f64> = vec![0.0; 3];
    let mut st: Vec<Frame> = Vec::new();
    let (mut dups, mut first): (f64, Vec<u8>) = (0.0, Vec::new());
    let (mut i, mut expect, mut bad, mut top, mut ids) = (0usize, false, false, false, 1u32);
    while i < n {
        let c = s[i];
        match c {
            b'"' => {
                let (mut j, mut esc) = (i + 1, false);
                while j < n && s[j] != b'"' { if s[j] == b'\\' { esc = true; j += 2; } else { j += 1; } }
                if expect {
                    let raw = &s[i + 1..j.min(n)];
                    let k: Key = if esc { match if j < n { unescape(raw) } else { None } { Some(v) => Cow::Owned(v), None => Cow::Borrowed(raw) } } else { Cow::Borrowed(raw) };
                    if let Some(t) = st.last_mut() {
                        let seen = match &mut t.seen {
                            Seen::Arr(a) => {
                                let has = a.contains(&k);
                                if !has { if a.len() < 8 { a.push(k.clone()); } else { let mut h: HashSet<Key> = a.drain(..).collect(); h.insert(k.clone()); t.seen = Seen::Set(h); } }
                                has
                            }
                            Seen::Set(h) => !h.insert(k.clone()),
                        };
                        if seen {
                            dups += 1.0;
                            if first.is_empty() { first = path_of(&st); if !first.is_empty() { first.push(b'.'); } first.extend_from_slice(&k); }
                        }
                        st.last_mut().unwrap().key = Some(k);
                        expect = false;
                    }
                }
                i = j + 1;
                continue;
            }
            b'{' | b'[' => {
                let obj = c == b'{';
                st.push(Frame { obj, seen: Seen::Arr(Vec::new()), key: None, idx: 0, id: 0 });
                expect = obj;
            }
            b'}' | b']' => { st.pop(); expect = false; }
            b',' => if let Some(t) = st.last_mut() { if t.obj { expect = true; } else { t.idx += 1; } },
            b'-' | b'0'..=b'9' => {
                if !long { i += 1; continue; }
                let (j, b) = num_at(s, i);
                if b {
                    bad = true;
                    if st.is_empty() { top = true; } else if dups == 0.0 {
                        let from = st.iter().rposition(|f| f.id != 0).map_or(0, |k| k + 1);
                        for k in from..st.len() {
                            let id = ids;
                            ids += 1;
                            st[k].id = id;
                            if k == 0 { continue; }
                            let u = &st[k - 1];
                            let (a, b) = if u.obj { text_push_u16(&units(u.key.as_deref().unwrap_or(&[]))) } else { (-1.0, u.idx as f64) };
                            out.extend([0.0, u.id as f64, a, b, id as f64, if st[k].obj { 1.0 } else { 0.0 }]);
                        }
                        let f = st.last().unwrap();
                        let (a, b) = if f.obj { text_push_u16(&units(f.key.as_deref().unwrap_or(&[]))) } else { (-1.0, f.idx as f64) };
                        let (x, y) = text_push(std::str::from_utf8_unchecked(&s[i..j]));
                        out.extend([1.0, f.id as f64, a, b, x, y]);
                    }
                }
                i = j;
                continue;
            }
            _ => {}
        }
        i += 1;
    }
    if dups > 0.0 { out.truncate(3); }
    let (a, b) = text_push_u16(&units(&first));
    out[0] = dups; out[1] = a; out[2] = b;
    OUT_F64 = out;
    long as i32 | (bad as i32) << 1 | (top as i32) << 2
}}

/// 読めない JSON の誤りの場所。p・n は UTF-16。OUT_F64 に [位置, 行, 桁] (誤りが無ければ空)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn json_error(p: *const u16, n: usize) { unsafe {
    let s: &[u16] = if n == 0 { &[] } else { std::slice::from_raw_parts(p, n) };
    OUT_F64 = match find_error(s) {
        None => Vec::new(),
        Some(at) => {
            let b = &s[..at];
            let line = b.iter().filter(|&&c| c == 10).count() + 1;
            let col = match b.iter().rposition(|&c| c == 10) { Some(q) => at - q, None => at + 1 };
            vec![at as f64, line as f64, col as f64]
        }
    };
}}
fn find_error(s: &[u16]) -> Option<usize> {   // JSON の最初の誤りの場所 (UTF-16 の単位)。誤りが無ければ None
    let n = s.len();
    let at = |i: usize| s.get(i).copied().unwrap_or(0xFFFF);
    let is = |i: usize, c: u8| i < n && s[i] == c as u16;
    let ws = |mut i: usize| { while i < n && matches!(s[i], 0x20 | 9 | 10 | 13) { i += 1; } i };
    // 文字列 (i は開きの ")。終わりの次か、誤りの場所
    let string = |mut i: usize| -> Result<usize, usize> {
        i += 1;
        while i < n && s[i] != 0x22 {
            if s[i] == 0x5C {
                i += 1;
                let c = at(i);
                if i < n && c == 0x75 {
                    if !(1..5).all(|k| i + k < n && s[i + k] < 0x80 && (s[i + k] as u8).is_ascii_hexdigit()) { return Err(i); }
                    i += 4;
                } else if i >= n || !matches!(c, 0x22 | 0x5C | 0x2F | 0x62 | 0x66 | 0x6E | 0x72 | 0x74) { return Err(i.min(n)); }
            } else if s[i] < 0x20 { return Err(i); }
            i += 1;
        }
        if i >= n { Err(n) } else { Ok(i + 1) }
    };
    // true・false・null・数 (400 字まで見る)
    let word = |i: usize| -> Option<usize> {
        for w in ["true", "false", "null"] { if w.bytes().enumerate().all(|(k, c)| is(i + k, c)) { return Some(i + w.len()); } }
        let e = n.min(i + 400);
        let d = |k: usize| k < e && (0x30..=0x39).contains(&s[k]);
        let mut k = i;
        if is(k, b'-') { k += 1; }
        if !d(k) { return None; }
        if s[k] == 0x30 { k += 1; } else { while d(k) { k += 1; } }
        if k < e && s[k] == 0x2E && d(k + 1) { k += 2; while d(k) { k += 1; } }
        if k < e && matches!(s[k], 0x65 | 0x45) {
            let q = if k + 1 < e && matches!(s[k + 1], 0x2B | 0x2D) { k + 2 } else { k + 1 };
            if d(q) { k = q + 1; while d(k) { k += 1; } }
        }
        Some(k)
    };
    // オブジェクトのキーと : (i から)。値の始まりか、誤りの場所
    let key = |i: usize| -> Result<usize, usize> {
        let i = ws(i);
        if !is(i, b'"') { return Err(i); }
        let i = ws(string(i)?);
        if is(i, b':') { Ok(i + 1) } else { Err(i) }
    };
    let mut st: Vec<bool> = Vec::new();   // 開いている入れ物 (オブジェクトか)
    let mut i = 0;
    let r: Result<(), usize> = (|| {
        'value: loop {
            i = ws(i);
            if is(i, b'{') || is(i, b'[') {
                let obj = is(i, b'{');
                i = ws(i + 1);
                if is(i, if obj { b'}' } else { b']' }) { i += 1; } else {
                    st.push(obj);
                    if obj { i = key(i)?; }
                    continue 'value;
                }
            } else if is(i, b'"') { i = string(i)?; } else { i = word(i).ok_or(i)?; }
            while let Some(&obj) = st.last() {   // 値の後ろ
                let close = if obj { b'}' } else { b']' };
                i = ws(i);
                if is(i, b',') {
                    i = ws(i + 1);
                    if is(i, close) { return Err(i); }
                    if obj { i = key(i)?; }
                    continue 'value;
                }
                if !is(i, close) { return Err(i); }
                i += 1;
                st.pop();
            }
            i = ws(i);
            return if i < n { Err(i) } else { Ok(()) };
        }
    })();
    r.err()
}

/// 正しい JSON を 2 字下げにする (文字列・数の字面は変えない)。p・n は UTF-8、budget は増やしてよい字数。RESULT に UTF-8。戻り値 0 = 上限を超えた
#[unsafe(no_mangle)]
pub unsafe extern "C" fn json_reindent(p: *const u8, n: usize, budget: f64) -> i32 { unsafe {
    let s = bytes(p, n);
    let ws = |c: u8| matches!(c, 0x20 | 9 | 10 | 13);
    let mut o: Vec<u8> = Vec::with_capacity(n + n / 2);
    let (mut depth, mut size, mut i, mut run) = (0i64, 0f64, 0usize, 0usize);
    fn pad(o: &mut Vec<u8>, d: i64) { o.push(b'\n'); o.resize(o.len() + d.max(0) as usize * 2, b' '); }   // 改行し、深さ × 2 個の空白で字下げする
    while i < n {
        let c = s[i];
        match c {
            b'"' => { i += 1; while i < n && s[i] != b'"' { i += if s[i] == b'\\' { 2 } else { 1 }; } i += 1; }
            0x20 | 9 | 10 | 13 => {
                o.extend_from_slice(&s[run..i]);
                while i < n && ws(s[i]) { i += 1; }
                run = i;
            }
            b'{' | b'[' => {
                let mut k = i + 1;
                while k < n && ws(s[k]) { k += 1; }
                o.extend_from_slice(&s[run..=i]);
                if k < n && s[k] == c + 2 { o.push(s[k]); i = k + 1; run = i; continue; }
                depth += 1;
                pad(&mut o, depth);
                size += (1 + depth * 2) as f64;
                i += 1;
                run = i;
                if size > budget { return 0; }
            }
            b'}' | b']' => { depth -= 1; o.extend_from_slice(&s[run..i]); pad(&mut o, depth); size += (1 + depth * 2) as f64; run = i; i += 1; }
            b',' => { o.extend_from_slice(&s[run..=i]); pad(&mut o, depth); size += (1 + depth * 2) as f64; i += 1; run = i; if size > budget { return 0; } }
            b':' => { o.extend_from_slice(&s[run..=i]); o.push(b' '); i += 1; run = i; }
            _ => i += 1,
        }
    }
    if run < n { o.extend_from_slice(&s[run..]); }
    set_result(o);
    1
}}
