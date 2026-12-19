// 【追加 0.10052】DXF の群コードの並びを部品の中に持ち、字句・節の切り分け・図形とブロックの記録の切り分けをする所
// (src/cad-engine/dxf.ts の tokenizeText・tokenizeTextKernels・splitSections。0.10051 までは TypeScript と dxf_lines)。
//
// 図面 1 つにつき部品を 1 つ起こして (openKernels) 使う。並びは 2 通りで作る:
//   ・テキストの DXF: JS が TextDecoder で読んだ文字を UTF-8 にして dxf_doc_buf の置き場に書き、dxf_doc_text が字句に分ける
//     (tokenizeText と同じ決まり。値の位置は UTF-8 のバイトと JS の文字列の UTF-16 の位置の両方を持つ)。「^ と文字」を戻した値は
//     別の置き場 (X) に足し、JS は dxf_doc_extra で 1 度だけ文字列にする。
//   ・群コードの並び (バイナリの DXF・R12 の DWG): JS が値を UTF-8 でつないで置き、dxf_doc_codes が群コードと長さで区切る。
//     JS は元の DxfCode の配列を持ったままで、番号で引く。
// 値の文字列を JS に返すことはせず、位置 (dxf_doc_toks) と節の切り分け (dxf_doc_split) を返す。
// 文字の扱い (trim・parseInt・parseFloat) は JS と同じにする (jsnum.rs)。
use crate::jsnum::{radix_number, ws_len, ws_len_back};
use crate::jsutil::Json;

/// 群コードと値の 1 組。code は i32 に入る整数ならそのまま、ほか (NaN・小数・大きな数) は ODD を入れて odd 表に f64 を持つ。
/// -0 は JS の === では 0 と同じなので code は 0 にし、値を返すときのために odd 表にも -0 を持つ。
/// 値は UTF-8 の [b0, b0 + bl) (bl の頭のビットが立てば X の置き場) と、JS の文字列の [u0, u0 + ul)
#[derive(Clone, Copy)]
struct Tok { code: i32, b0: u32, bl: u32, u0: u32, ul: u32 }
const ODD: i32 = i32::MIN;
const XBIT: u32 = 1 << 31;

struct Doc { s: Vec<u8>, x8: Vec<u8>, x16: Vec<u16>, toks: Vec<Tok>, odd: Vec<(u32, f64)> }
static mut DOC: Option<Doc> = None;
fn doc() -> &'static mut Doc { unsafe { (*std::ptr::addr_of_mut!(DOC)).get_or_insert_with(|| Doc { s: Vec::new(), x8: Vec::new(), x16: Vec::new(), toks: Vec::new(), odd: Vec::new() }) } }

impl Doc {
    fn code(&self, i: usize) -> f64 {
        let c = self.toks[i].code;
        if c != ODD && c != 0 { return c as f64; }
        match self.odd.binary_search_by(|p| p.0.cmp(&(i as u32))) { Ok(k) => self.odd[k].1, Err(_) => c as f64 }
    }
    #[inline] fn is(&self, i: usize, c: i32) -> bool { self.toks[i].code == c }
    fn val(&self, i: usize) -> &[u8] {
        let t = self.toks[i];
        if t.bl & XBIT != 0 { let n = (t.bl & !XBIT) as usize; &self.x8[t.b0 as usize..t.b0 as usize + n] } else { &self.s[t.b0 as usize..(t.b0 + t.bl) as usize] }
    }
    fn tval(&self, i: usize) -> &[u8] { trim(self.val(i)) }
    fn push(&mut self, code: f64, b0: u32, bl: u32, u0: u32, ul: u32) {
        let c = if code == code.trunc() && code.is_finite() && code > i32::MIN as f64 && code <= i32::MAX as f64 { code as i32 } else { ODD };
        if c == ODD || (c == 0 && code.is_sign_negative()) { self.odd.push((self.toks.len() as u32, code)); }
        self.toks.push(Tok { code: c, b0, bl, u0, ul });
    }
}

/// JS の trim (UTF-8)
pub(crate) fn trim(s: &[u8]) -> &[u8] {
    let (mut a, mut b) = (0, s.len());
    while a < b { let n = ws_len(&s[..b], a); if n == 0 { break; } a += n; }
    while b > a { let n = ws_len_back(&s[..b], b); if n == 0 { break; } b -= n; }
    &s[a..b]
}
/// UTF-8 のバイト列の UTF-16 の単位の数
#[inline]
fn units(s: &[u8]) -> u32 {
    let mut n = 0u32;
    for &c in s { if c & 0xC0 != 0x80 { n += 1; } if c >= 0xF0 { n += 1; } }
    n
}
/// 先頭の JS の空白を飛ばした位置
fn skip_ws(s: &[u8]) -> usize { let mut a = 0; while a < s.len() { let n = ws_len(s, a); if n == 0 { break; } a += n; } a }

/// JS の parseInt(s) (基数なし: 0x・0X は 16 進)
pub(crate) fn parse_int_auto(s: &[u8]) -> f64 {
    let t = &s[skip_ws(s)..];
    let (neg, mut b) = match t.first() { Some(b'+') => (false, &t[1..]), Some(b'-') => (true, &t[1..]), _ => (false, t) };
    let v;
    if b.len() >= 2 && b[0] == b'0' && (b[1] == b'x' || b[1] == b'X') {
        b = &b[2..];
        let n = b.iter().take_while(|c| c.is_ascii_hexdigit()).count();
        if n == 0 { return f64::NAN; }
        v = radix_number(&b[..n], 16);
    } else {
        let n = b.iter().take_while(|c| c.is_ascii_digit()).count();
        if n == 0 { return f64::NAN; }
        v = dec(&b[..n]);
    }
    if neg { -v } else { v }
}
fn dec(d: &[u8]) -> f64 {
    if d.len() <= 15 { let mut x = 0u64; for &c in d { x = x * 10 + (c - b'0') as u64; } return x as f64; }
    std::str::from_utf8(d).ok().and_then(|x| x.parse::<f64>().ok()).unwrap_or(f64::NAN)
}
// ---- 字句 (テキストの DXF) ----

/// JS の文字列の UTF-8 を置く場所を作る (len バイト)。前の並びは捨てる
#[no_mangle]
pub unsafe extern "C" fn dxf_doc_buf(len: usize) -> *mut u8 {
    let d = doc();
    *d = Doc { s: vec![0u8; len], x8: Vec::new(), x16: Vec::new(), toks: Vec::new(), odd: Vec::new() };
    d.s.as_mut_ptr()
}

/// 「^ と文字」を戻す (decodeCaret: ^ + 空白 → ^、^@〜^_ → ^I はタブ・^J は改行・ほかは落とす)。戻すものが無ければ None
fn decode_caret(v: &[u8]) -> Option<Vec<u8>> {
    let mut hit = false;
    for k in 0..v.len().saturating_sub(1) { if v[k] == b'^' && (v[k + 1] == b' ' || (0x40..=0x5F).contains(&v[k + 1])) { hit = true; break; } }
    if !hit { return None; }
    let mut o = Vec::with_capacity(v.len());
    let mut k = 0;
    while k < v.len() {
        if v[k] == b'^' && k + 1 < v.len() && (v[k + 1] == b' ' || (0x40..=0x5F).contains(&v[k + 1])) {
            let c = v[k + 1];
            if c == b' ' { o.push(b'^'); } else if c == 0x49 { o.push(b'\t'); } else if c == 0x4A { o.push(b'\n'); }
            k += 2;
        } else { o.push(v[k]); k += 1; }
    }
    Some(o)
}

/// 置いた文字を群コードと値の組に分ける (tokenizeText と同じ)。戻り値は組の数
#[no_mangle]
pub unsafe extern "C" fn dxf_doc_text() -> u32 {
    let d = doc();
    let s = std::mem::take(&mut d.s);
    let n = s.len();
    let mut at = 0usize;          // バイトの位置
    let mut au = 0u32;            // その UTF-16 の位置
    // 1 行: (始め, 終わり (CR を除く), 次の行の始め, 行の UTF-16 の単位の数 (LF を除く全部))
    let next_line = |at: usize| -> (usize, usize, usize, u32) {
        let end = s[at.min(n)..].iter().position(|&c| c == b'\n').map(|k| at + k).unwrap_or(n);
        let e2 = if end > at && s[end - 1] == b'\r' { end - 1 } else { end };
        (at, e2, end + 1, units(&s[at.min(n)..end]))
    };
    while at <= n {
        let (c0, c1, cn, cu) = next_line(at);
        let code_u0 = au;
        at = cn; au = au + cu + 1;
        let _ = code_u0;
        let mut val: Option<(usize, usize, u32, u32)> = None;   // (始め, 終わり, UTF-16 の始め, 単位の数)
        if at <= n {
            let (v0, v1, vn, vu) = next_line(at);
            val = Some((v0, v1, au, units(&s[v0..v1])));
            at = vn; au = au + vu + 1;
        }
        let cs = trim(&s[c0..c1]);
        if cs.is_empty() { continue; }
        let code = parse_int_auto(cs);
        let (mut b0, mut b1, mut u0, mut ul) = (0usize, 0usize, 0u32, 0u32);
        if let Some((v0, v1, vu0, vul)) = val {
            if code == 1.0 || code == 3.0 { b0 = v0; b1 = v1; u0 = vu0; ul = vul; }
            else {
                let raw = &s[v0..v1];
                let t = trim(raw);
                let off = t.as_ptr() as usize - raw.as_ptr() as usize;
                b0 = v0 + off; b1 = b0 + t.len();
                u0 = vu0 + units(&raw[..off]); ul = units(t);
            }
        }
        if code == 999.0 { continue; }
        if (code == 1.0 || code == 3.0) && s[b0..b1].contains(&b'^') {
            if let Some(o) = decode_caret(&s[b0..b1]) {
                let xb = d.x8.len() as u32; let xu = d.x16.len() as u32;
                let st = String::from_utf8_lossy(&o);
                d.x16.extend(st.encode_utf16());
                d.x8.extend_from_slice(&o);
                let xl = d.x16.len() as u32 - xu;
                d.push(code, xb, o.len() as u32 | XBIT, xu, xl);
                continue;
            }
        }
        d.push(code, b0 as u32, (b1 - b0) as u32, u0, ul);
        if code == 0.0 { let t = &s[b0..b1]; if t.len() == 3 && t.eq_ignore_ascii_case(b"EOF") { break; } }
    }
    d.s = s;
    d.toks.len() as u32
}

/// 「^」を戻した値の置き場 (UTF-16) を OUT_TEXT に置く (JS が 1 度だけ文字列にする)
#[no_mangle]
pub unsafe extern "C" fn dxf_doc_extra() -> u32 {
    crate::text_clear();
    let d = doc();
    crate::text_push_u16(&d.x16);
    d.x16 = Vec::new();
    0
}

/// 群コードの並びを置く (バイナリの DXF・R12 の DWG)。値の UTF-8 は dxf_doc_buf の置き場に順につないで書き、meta は 1 組 2 つの f64
/// (群コード、値の UTF-16 の単位の数)。値の位置は UTF-8 を単位の数で区切って決める
#[no_mangle]
pub unsafe extern "C" fn dxf_doc_codes(meta: *const f64, n: usize) -> u32 {
    let d = doc();
    let m = std::slice::from_raw_parts(meta, n * 2);
    let s = std::mem::take(&mut d.s);
    let mut p = 0usize;
    d.toks.reserve(n);
    for k in 0..n {
        let (code, ul) = (m[k * 2], m[k * 2 + 1] as u32);
        let b0 = p;
        let mut u = 0u32;
        while u < ul && p < s.len() { let c = s[p]; let w = if c < 0x80 { 1 } else if c < 0xE0 { 2 } else if c < 0xF0 { 3 } else { 4 }; u += if w == 4 { 2 } else { 1 }; p += w; }
        d.push(code, b0 as u32, (p - b0) as u32, 0, ul);
    }
    d.s = s;
    n as u32
}

/// 組 [s, e) の群コードと値の位置を OUT_F64 に置く (1 組 4 つ: 群コード、種類 (0 = JS の文字列、1 = 「^」を戻した置き場)、UTF-16 の始め、単位の数)
#[no_mangle]
pub unsafe extern "C" fn dxf_doc_toks(s: usize, e: usize) -> u32 {
    let d = doc();
    let out = &mut *std::ptr::addr_of_mut!(crate::OUT_F64);
    out.clear();
    let e = e.min(d.toks.len());
    out.reserve(e.saturating_sub(s) * 4);
    for i in s..e {
        let t = d.toks[i];
        out.extend_from_slice(&[d.code(i), if t.bl & XBIT != 0 { 1.0 } else { 0.0 }, t.u0 as f64, t.ul as f64]);
    }
    0
}

// ---- 節の切り分け (splitSections) ----

/// Object.prototype の名前 (sections[名前] が初めから真になる)
const PROTO: [&[u8]; 12] = [b"constructor", b"hasOwnProperty", b"isPrototypeOf", b"propertyIsEnumerable", b"toLocaleString", b"toString", b"valueOf",
    b"__proto__", b"__defineGetter__", b"__defineSetter__", b"__lookupGetter__", b"__lookupSetter__"];
const SECTION_NAMES: [&[u8]; 8] = [b"HEADER", b"CLASSES", b"TABLES", b"BLOCKS", b"ENTITIES", b"OBJECTS", b"THUMBNAILIMAGE", b"ACDSDATA"];

/// 配列の添字になる名前 ("0" か 0 で始まらない数字で 2^32 - 1 より小さい)
fn array_index(n: &[u8]) -> Option<u64> {
    if n.is_empty() || n.len() > 10 || !n.iter().all(|c| c.is_ascii_digit()) || (n.len() > 1 && n[0] == b'0') { return None; }
    let v: u64 = std::str::from_utf8(n).ok()?.parse().ok()?;
    if v < 4294967295 { Some(v) } else { None }
}
/// JSON.stringify(s.slice(0, 40)) (s は UTF-8。40 単位目で対の片方だけになったら \udXXX)
fn json_head40(s: &[u8]) -> String {
    let st = String::from_utf8_lossy(s);
    let mut o = String::from("\"");
    let mut u = 0;
    for ch in st.chars() {
        if u >= 40 { break; }
        let w = ch.len_utf16();
        if u + w > 40 { let mut b = [0u16; 2]; ch.encode_utf16(&mut b); o.push_str(&format!("\\u{:04x}", b[0])); break; }
        u += w;
        match ch {
            '"' => o.push_str("\\\""), '\\' => o.push_str("\\\\"), '\u{8}' => o.push_str("\\b"), '\u{c}' => o.push_str("\\f"),
            '\n' => o.push_str("\\n"), '\r' => o.push_str("\\r"), '\t' => o.push_str("\\t"),
            c if (c as u32) < 0x20 => o.push_str(&format!("\\u{:04x}", c as u32)),
            c => o.push(c),
        }
    }
    o.push('"');
    o
}

/// 節に分ける。結果の JSON: {"sec":[[名前の組の番号, 始め, 終わり], …] (JS が sections[名前] = 組 で入れる順), "warn":[文, …], "trunc":0|1}
#[no_mangle]
pub unsafe extern "C" fn dxf_doc_split() -> u32 {
    let d = doc();
    let n = d.toks.len();
    // 入れた節: (名前, 名前の組, 始め, 終わり)
    let mut secs: Vec<(Vec<u8>, usize, usize, usize)> = Vec::new();
    let mut warns: Vec<String> = Vec::new();
    let mut trunc = false;
    let mut cur: Option<(Vec<u8>, usize)> = None;   // (名前, 名前の組の番号)
    let (mut expecting, mut start) = (false, 0usize);
    let has = |secs: &Vec<(Vec<u8>, usize, usize, usize)>, nm: &[u8]| PROTO.contains(&nm) || secs.iter().any(|x| x.0 == nm);
    let cut = |secs: &mut Vec<(Vec<u8>, usize, usize, usize)>, warns: &mut Vec<String>, trunc: &mut bool, cur: &Option<(Vec<u8>, usize)>, start: usize, end: usize, partial: bool| {
        let Some((nm, ni)) = cur else { return };
        if nm.is_empty() || has(secs, nm) { return; }
        let mut e = end;
        if partial {
            while e > start && !d.is(e - 1, 0) { e -= 1; }
            if e > start { e -= 1; }
        }
        secs.push((nm.clone(), *ni, start, start.max(e)));
        *trunc = true;
        warns.push(format!("節 {} が途中で切れています (読めた所までを表示)", String::from_utf8_lossy(nm)));
    };
    for i in 0..n {
        let is0 = d.is(i, 0);
        let v = if is0 || d.is(i, 2) { d.tval(i) } else { b"" };
        if is0 && v == b"SECTION" && !(cur.as_ref().is_some_and(|c| !c.0.is_empty()) && i + 1 < n && !d.is(i + 1, 2)) {
            cut(&mut secs, &mut warns, &mut trunc, &cur, start, i, false);
            expecting = true; cur = None;
        } else if is0 && v == b"EOF" && cur.as_ref().is_some_and(|c| !c.0.is_empty()) {
            cut(&mut secs, &mut warns, &mut trunc, &cur, start, i, false);
            cur = None;
        } else if d.is(i, 2) && expecting {
            cur = Some((v.to_vec(), i)); expecting = false; start = i + 1;
        } else if is0 && v == b"ENDSEC" {
            if let Some((nm, ni)) = &cur { if !nm.is_empty() {
                // sections[名前] = …。同じ名前は値だけ替わる (並びの順は初めのまま)
                if let Some(x) = secs.iter_mut().find(|x| &x.0 == nm) { x.1 = *ni; x.2 = start; x.3 = i; } else { secs.push((nm.clone(), *ni, start, i)); }
            } }
            cur = None; expecting = false;
        }
    }
    cut(&mut secs, &mut warns, &mut trunc, &cur, start, n, true);
    // 知らない名前の節 (Object.keys の順: 添字になる名前を小さい順に先、ほかは入れた順。__proto__ は自分の鍵にならない)
    let mut keys: Vec<usize> = (0..secs.len()).filter(|&k| secs[k].0 != b"__proto__").collect();
    keys.sort_by_key(|&k| match array_index(&secs[k].0) { Some(v) => (0, v, k), None => (1, 0, k) });
    for k in keys {
        let (nm, _, s, e) = &secs[k];
        if !SECTION_NAMES.contains(&nm.as_slice()) { warns.push(format!("知らない名前の節 {} ({} 組) は読んでいません", json_head40(nm), e - s)); }
    }
    let mut j = Json::new();
    j.raw("{").k("sec").raw("[");
    for (_, ni, s, e) in &secs { j.sep().raw("[").num(*ni as f64).raw(",").num(*s as f64).raw(",").num(*e as f64).raw("]"); }
    j.raw("]").k("warn").raw("[");
    for w in &warns { j.sep().str(w); }
    j.raw("]").k("trunc").num(if trunc { 1.0 } else { 0.0 }).raw("}");
    crate::set_result(j.s.into_bytes());
    0
}
