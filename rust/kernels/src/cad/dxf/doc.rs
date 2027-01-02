// 【追加 0.10052】DXF の群コードの並びを部品の中に持ち、字句・節の切り分け・図形とブロックの記録の切り分けをする所
// (src/cad-engine/dxf.ts の tokenizeText・tokenizeTextKernels・splitSections と、parseEntitiesSplit・parseBlocks の記録の切り分け。0.10051 までは TypeScript と dxf_lines)。
//
// 図面 1 つにつき部品を 1 つ起こして (openKernels) 使う。並びは 2 通りで作る:
//   ・テキストの DXF: JS が TextDecoder で読んだ文字を UTF-8 にして dxf_doc_buf の置き場に書き、dxf_doc_text が字句に分ける
//     (tokenizeText と同じ決まり。値の位置は UTF-8 のバイトと JS の文字列の UTF-16 の位置の両方を持つ)。「^ と文字」を戻した値は
//     別の置き場 (X) に足し、JS は dxf_doc_extra で 1 度だけ文字列にする。
//   ・群コードの並び (バイナリの DXF・R12 の DWG): JS が値を UTF-8 でつないで置き、dxf_doc_codes が群コードと長さで区切る。
//     JS は元の DxfCode の配列を持ったままで、番号で引く。
// 値の文字列を JS に返すことはせず、位置 (dxf_doc_toks) と、節・記録の切り分けの計画 (dxf_doc_split・dxf_doc_ents・dxf_doc_blocks) を返す。
// 文字の扱い (trim・parseInt・parseFloat) は JS と同じにする (jsnum.rs)。
use crate::base::jsnum::{ws_len, ws_len_back};
use crate::base::jsutil::Json;

/// 群コードと値の 1 組。code は i32 に入る整数ならそのまま、ほか (NaN・小数・大きな数) は ODD を入れて odd 表に f64 を持つ。
/// -0 は JS の === では 0 と同じなので code は 0 にし、値を返すときのために odd 表にも -0 を持つ。
/// 値は UTF-8 の [b0, b0 + bl) (bl の頭のビットが立てば X の置き場) と、JS の文字列の [u0, u0 + ul)
#[derive(Clone, Copy)]
struct Tok { code: i32, b0: u32, bl: u32, u0: u32, ul: u32 }
const ODD: i32 = i32::MIN;
const XBIT: u32 = 1 << 31;

pub(crate) struct Doc { s: Vec<u8>, x8: Vec<u8>, x16: Vec<u16>, toks: Vec<Tok>, odd: Vec<(u32, f64)> }   // DXF 1 つ (元のバイト列・戻した文字の置き場・群コードと値の組・形の変わったコード)
static mut DOC: Option<Doc> = None;
pub(crate) fn doc() -> &'static mut Doc { unsafe { (*(&raw mut DOC)).get_or_insert_with(|| Doc { s: Vec::new(), x8: Vec::new(), x16: Vec::new(), toks: Vec::new(), odd: Vec::new() }) } }   // 静的な DOC を返す

impl Doc {
    pub(crate) fn code(&self, i: usize) -> f64 {   // i 番目の組の群コード (特別な値は表から引く)
        let c = self.toks[i].code;
        if c != ODD && c != 0 { return c as f64; }
        match self.odd.binary_search_by(|p| p.0.cmp(&(i as u32))) { Ok(k) => self.odd[k].1, Err(_) => c as f64 }
    }
    pub(crate) fn toks_len(&self) -> usize { self.toks.len() }   // 組の数
    #[inline] pub(crate) fn is(&self, i: usize, c: i32) -> bool { self.toks[i].code == c }
    pub(crate) fn val(&self, i: usize) -> &[u8] {   // i 番目の組の値のバイト列
        let t = self.toks[i];
        if t.bl & XBIT != 0 { let n = (t.bl & !XBIT) as usize; &self.x8[t.b0 as usize..t.b0 as usize + n] } else { &self.s[t.b0 as usize..(t.b0 + t.bl) as usize] }
    }
    pub(crate) fn tval(&self, i: usize) -> &[u8] { trim(self.val(i)) }   // i 番目の組の値 (前後の空白を除く)
    fn push(&mut self, code: f64, b0: u32, bl: u32, u0: u32, ul: u32) {   // 組 (群コード・値の位置と長さ) を足す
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
    if s.is_ascii() { return s.len() as u32; }
    let mut n = 0u32;
    for &c in s { if c & 0xC0 != 0x80 { n += 1; } if c >= 0xF0 { n += 1; } }
    n
}
/// 値の文字 (置き場は TextEncoder が書いた正しい UTF-8)
#[inline] pub(crate) fn st(b: &[u8]) -> &str { std::str::from_utf8(b).unwrap_or("") }
/// 数字だけ (前に - も) の 1〜9 桁なら、その数 (多くの群コードの近道。-0 は外す)
#[inline]
fn small_int(t: &[u8]) -> Option<f64> {
    let (neg, b) = if t.first() == Some(&b'-') { (true, &t[1..]) } else { (false, t) };
    if b.is_empty() || b.len() > 9 { return None; }
    let mut v = 0i64;
    for &c in b { if !c.is_ascii_digit() { return None; } v = v * 10 + (c - b'0') as i64; }
    if neg { if v == 0 { None } else { Some(-v as f64) } } else { Some(v as f64) }
}
/// JS の parseInt(s) (基数なし: 0x・0X は 16 進)
#[inline] pub(crate) fn parse_int_auto(s: &[u8]) -> f64 { crate::cad::sxf::sfc::parse_int(st(s)) }
/// JS の parseInt(s, 10)
#[inline] pub(crate) fn parse_int10(s: &[u8]) -> f64 { crate::base::jsnum::js_parse_int(st(s).trim_start_matches(crate::base::jsutil::js_ws).as_bytes()) }
/// JS の parseFloat(s)
#[inline] pub(crate) fn parse_float(s: &[u8]) -> f64 { crate::cad::sxf::sfc::parse_float(st(s)) }

// ---- 字句 (テキストの DXF) ----

/// JS の文字列の UTF-8 を置く場所を作る (len バイト)。前の並びは捨てる
#[unsafe(no_mangle)]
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
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dxf_doc_text() -> u32 {
    let d = doc();
    let s = std::mem::take(&mut d.s);
    let n = s.len();
    d.toks.reserve(n / 12);       // 1 組はおよそ 12 バイト以上 (伸ばすたびの写しを減らす)
    let mut at = 0usize;          // バイトの位置
    let mut au = 0u32;            // その UTF-16 の位置
    // 1 行: (始め, 終わり (CR を除く), 次の行の始め, 行の UTF-16 の単位の数 (LF を除く全部))
    let next_line = |at: usize| -> (usize, usize, usize, u32) {
        let end = s[at.min(n)..].iter().position(|&c| c == b'\n').map_or(n, |k| at + k);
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
        let code = small_int(cs).unwrap_or_else(|| parse_int_auto(cs));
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
        if (code == 1.0 || code == 3.0) && s[b0..b1].contains(&b'^')
            && let Some(o) = decode_caret(&s[b0..b1]) {
                let xb = d.x8.len() as u32; let xu = d.x16.len() as u32;
                let st = String::from_utf8_lossy(&o);
                d.x16.extend(st.encode_utf16());
                d.x8.extend_from_slice(&o);
                let xl = d.x16.len() as u32 - xu;
                d.push(code, xb, o.len() as u32 | XBIT, xu, xl);
                continue;
            }
        d.push(code, b0 as u32, (b1 - b0) as u32, u0, ul);
        if code == 0.0 { let t = &s[b0..b1]; if t.len() == 3 && t.eq_ignore_ascii_case(b"EOF") { break; } }
    }
    d.s = s;
    d.toks.len() as u32
}

/// 「^」を戻した値の置き場 (UTF-16) を OUT_TEXT に置く (JS が 1 度だけ文字列にする)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dxf_doc_extra() -> u32 {
    crate::text_clear();
    let d = doc();
    crate::text_push_u16(&d.x16);
    d.x16 = Vec::new();
    0
}

/// 群コードの並びを置く (バイナリの DXF・R12 の DWG)。値の UTF-8 は dxf_doc_buf の置き場に順につないで書き、meta は 1 組 2 つの f64
/// (群コード、値の UTF-16 の単位の数)。値の位置は UTF-8 を単位の数で区切って決める
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dxf_doc_codes(meta: *const f64, n: usize) -> u32 { unsafe {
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
}}

/// 組 [s, e) の群コードと値の位置を OUT_F64 に置く (1 組 4 つ: 群コード、種類 (0 = JS の文字列、1 = 「^」を戻した置き場)、UTF-16 の始め、単位の数)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dxf_doc_toks(s: usize, e: usize) -> u32 { unsafe {
    let d = doc();
    let out = &mut *(&raw mut crate::OUT_F64);
    out.clear();
    let e = e.min(d.toks.len());
    out.reserve(e.saturating_sub(s) * 4);
    for i in s..e {
        let t = d.toks[i];
        out.extend_from_slice(&[d.code(i), if t.bl & XBIT != 0 { 1.0 } else { 0.0 }, t.u0 as f64, t.ul as f64]);
    }
    0
}}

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
#[unsafe(no_mangle)]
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
            if let Some((nm, ni)) = &cur && !nm.is_empty() {
                // sections[名前] = …。同じ名前は値だけ替わる (並びの順は初めのまま)
                if let Some(x) = secs.iter_mut().find(|x| &x.0 == nm) { x.1 = *ni; x.2 = start; x.3 = i; } else { secs.push((nm.clone(), *ni, start, i)); }
            }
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

// ---- 図形の記録の切り分け (parseEntitiesSplit) ----
//   計画 (OUT_F64) の記録:
//   ・1 = 図形: [1, 種類の組, 用紙空間 (67 が 1), 共通の値 14 個 (put_props), 図形の値の数と値 (put_geom), 範囲の数, (始め, 終わり)…]
//   ・2 = POLYLINE: [2, 用紙空間, 70 (parseInt || 0), 71, 72, 隠す (60 が 1), 共通の値 14 個, 見出しの範囲の数, (始め, 終わり)…, 40, 41, 頂点の数, 頂点の読んだ値 (put_vertex)…]
//   102 の「{名前」から「}」までの組は範囲から外す。範囲は続いた組をまとめたもの

/// 並べた組の番号を範囲にまとめる
fn put_ranges(out: &mut Vec<f64>, idx: &[u32]) {
    let at = out.len();
    out.push(0.0);
    let mut k = 0;
    let mut cnt = 0;
    while k < idx.len() {
        let s = idx[k];
        let mut e = s + 1;
        k += 1;
        while k < idx.len() && idx[k] == e { e += 1; k += 1; }
        out.push(s as f64); out.push(e as f64); cnt += 1;
    }
    out[at] = cnt as f64;
}
fn int_or0(v: f64) -> f64 { if v.is_nan() || v == 0.0 { 0.0 } else { v } }   // NaN を 0 にする

/// 【追加 0.10681】図形の共通の値 (dxf.ts の extractProps・handleEntity の 60・flipByCodes の押し出しと高さ) を置く。idx は図形の組の番号の並び。
///   [60 が 1 の組がある, 5 の位置, 8 の位置, 62, 420, 6 の位置, 線の太さ (mm、-1 = ByLayer・-2 = ByBlock・-3 = 既定), 線種の尺度 (使わないなら 1),
///    440 がある, 440, 210, 220, 230, 高さ (38、無ければ 30)]
///   位置は図形の組の並び (JS の codes) の中の番号 (-1 = 無し)。5・8・6・62・420・370・48 は後のもの、440・210・220・230・38・30 は先のもの。
///   数は parseInt・parseFloat の値 (62・420 は NaN のこともある。色にするのは JS)
fn put_props(d: &Doc, idx: &[u32], out: &mut Vec<f64>) {
    let (mut hidden, mut h, mut l, mut lt) = (false, -1f64, -1f64, -1f64);
    let (mut c, mut tc, mut lw, mut lts) = (256f64, -1f64, -1f64, 1f64);
    let (mut tr, mut has_tr) = (f64::NAN, false);
    let (mut nx, mut ny, mut nz, mut e38, mut e30): (Option<f64>, Option<f64>, Option<f64>, Option<f64>, Option<f64>) = (None, None, None, None, None);
    let num = |k: usize| { let v = parse_float(d.val(k)); if v.is_finite() { v } else { f64::NAN } };
    for (pos, &k) in idx.iter().enumerate() {
        let k = k as usize;
        let code = d.toks[k].code;
        match code {
            60 => { if parse_int_auto(d.val(k)) == 1.0 { hidden = true; } }
            5 => h = pos as f64,
            440 => { if !has_tr { tr = parse_int_auto(d.val(k)); has_tr = true; } }
            48 => lts = parse_float(d.val(k)),
            8 => l = pos as f64,
            6 => lt = pos as f64,
            62 => c = parse_int_auto(d.val(k)),
            420 => tc = parse_int_auto(d.val(k)),
            370 => lw = parse_int_auto(d.val(k)),
            210 => { if nx.is_none() { nx = Some(num(k)); } }
            220 => { if ny.is_none() { ny = Some(num(k)); } }
            230 => { if nz.is_none() { nz = Some(num(k)); } }
            38 => { if e38.is_none() { e38 = Some(num(k)); } }
            30 => { if e30.is_none() { e30 = Some(num(k)); } }
            _ => {}
        }
    }
    let lw_mm = if lw == -1.0 { -1.0 } else if lw == -2.0 { -2.0 } else if lw >= 0.0 { lw / 100.0 } else { -3.0 };
    let lts = if lts.is_finite() && lts > 0.0 && lts != 1.0 { lts } else { 1.0 };
    // getNum: 読めない値は既定 (NaN にしたものを既定に替える)
    let or = |v: Option<f64>, def: f64| match v { Some(x) if !x.is_nan() => x, _ => def };
    let elev = int_or0(or(e38, or(e30, 0.0)));
    // 14 個 (dxf.ts の DXF_PROPS_N)
    out.extend_from_slice(&[if hidden { 1.0 } else { 0.0 }, h, l, c, tc, lt, lw_mm, lts, if has_tr { 1.0 } else { 0.0 }, tr, or(nx, 0.0), or(ny, 0.0), or(nz, 1.0), elev]);
}

/// 【追加 0.10682】図形の組の中で群コード code の最初の組 (dxf.ts の getNum・getStr が見る組)
fn first(d: &Doc, idx: &[u32], code: i32) -> Option<usize> { idx.iter().map(|&k| k as usize).find(|&k| d.toks[k].code == code) }
/// getNum: 最初の組の値 (parseFloat)。無いか有限でなければ既定
fn get_num(d: &Doc, idx: &[u32], code: i32, def: f64) -> f64 {
    match first(d, idx, code) { Some(k) => { let v = parse_float(d.val(k)); if v.is_finite() { v } else { def } } None => def }
}
/// 【追加 0.10682】簡単な図形の値 (dxf.ts の handleEntity0 の各図形の getNum・getStr)。[数, 値…] を置く (知らない種類は 0 個)。
///   LINE・XLINE・RAY: 10, 20, 11, 21 / CIRCLE: 10, 20, 40 / ARC: 10, 20, 40, 50, 51 / POINT: 10, 20 /
///   SOLID・TRACE: 4 つの角 (13 が無ければ 4 つ目は 12) / 3DFACE: 4 つの角, 70 / ELLIPSE: 10, 20, 11, 21, 40, 41, 42, 法線の Z (向きを返すか) /
///   INSERT: 列・行に並べるか, 10, 20, 41, 42, 50, 2 の位置 (図形の組の中の番号、-1 = 無し)
fn put_geom(d: &Doc, t: usize, idx: &[u32], out: &mut Vec<f64>) {
    let at = out.len();
    out.push(0.0);
    let g = |c: i32, def: f64| get_num(d, idx, c, def);
    let ty = d.tval(t);
    match ty {
        b"LINE" | b"XLINE" | b"RAY" => out.extend_from_slice(&[g(10, 0.0), g(20, 0.0), g(11, 0.0), g(21, 0.0)]),
        b"CIRCLE" => out.extend_from_slice(&[g(10, 0.0), g(20, 0.0), g(40, 1.0)]),
        b"ARC" => out.extend_from_slice(&[g(10, 0.0), g(20, 0.0), g(40, 1.0), g(50, 0.0), g(51, 360.0)]),
        b"POINT" => out.extend_from_slice(&[g(10, 0.0), g(20, 0.0), g(50, 0.0)]),   // 【変更 0.13911】50 = 点の印の X 軸の角度 (度)
        b"SOLID" | b"TRACE" | b"3DFACE" => {
            let c4 = if first(d, idx, 13).is_some() { 13 } else { 12 };
            out.extend_from_slice(&[g(10, 0.0), g(20, 0.0), g(11, 0.0), g(21, 0.0), g(12, 0.0), g(22, 0.0), g(c4, 0.0), g(c4 + 10, 0.0)]);
            if ty == b"3DFACE" { out.push(g(70, 0.0)); }
        }
        b"ELLIPSE" => {
            let nz = if g(210, 0.0).abs() < 1e-6 && g(220, 0.0).abs() < 1e-6 { g(230, 1.0) } else { 1.0 };
            out.extend_from_slice(&[g(10, 0.0), g(20, 0.0), g(11, 0.0), g(21, 0.0), g(40, 1.0), g(41, 0.0), g(42, std::f64::consts::TAU), nz]);
        }
        b"LWPOLYLINE" => lwpolyline(d, idx, out),
        b"SPLINE" => spline(d, idx, out),
        b"HELIX" => {
            // 前半 (100 AcDbHelix より前) は SPLINE と同じ (dxf.ts は前半の組で SPLINE を読む)
            let k = idx.iter().position(|&x| d.toks[x as usize].code == 100 && d.tval(x as usize) == b"AcDbHelix").unwrap_or(idx.len());
            spline(d, &idx[..k], out);
        }
        b"INSERT" => {
            let (n0, m0) = (1f64.max(g(70, 1.0)), 1f64.max(g(71, 1.0)));
            let name = first(d, idx, 2).map_or(-1.0, |k| idx.iter().position(|&x| x as usize == k).unwrap() as f64);
            out.extend_from_slice(&[if n0 * m0 > 1.0 { 1.0 } else { 0.0 }, g(10, 0.0), g(20, 0.0), g(41, 1.0), g(42, 1.0), g(50, 0.0), name]);
            out.extend_from_slice(&[n0, m0, g(44, 0.0), g(45, 0.0)]);   // 【追加 0.10684】列・行に並べる数と間隔 (insertArrayOf)
        }
        b"TEXT" => text_vals(d, idx, false, out),
        b"ATTRIB" => { text_vals(d, idx, true, out); emb_mtext(d, idx, out); }   // 【変更 0.10853】後ろに埋め込みの MTEXT
        b"MTEXT" => mtext_vals(d, idx, out),   // 【追加 0.10853】段 D5 の 3
        b"MULTILEADER" | b"MLEADER" => mleader(d, idx, out),   // 【追加 0.10854】
        // ---- 【追加 0.10851】段 D5 の 1 ----
        b"ACAD_TABLE" => out.extend_from_slice(&[g(10, 0.0), g(20, 0.0), pos_of(d, idx, 2)]),
        b"OLE2FRAME" => out.extend_from_slice(&[g(10, 0.0), g(20, 0.0), g(11, 0.0), g(21, 0.0), pos_of(d, idx, 3)]),
        b"SHAPE" => { let w = g(41, 1.0); out.extend_from_slice(&[g(10, 0.0), g(20, 0.0), g(40, 1.0), g(50, 0.0), pos_of(d, idx, 2), if w == 0.0 { 1.0 } else { w }]); }
        b"GEOPOSITIONMARKER" => { out.extend_from_slice(&[g(10, 0.0), g(20, 0.0), g(40, 0.0)]); emb_mtext(d, idx, out); }
        b"SECTION" => section(d, idx, out),
        b"MESH" => mesh(d, idx, out),   // 【追加 0.10856】段 D5 の 6
        b"HATCH" | b"MPOLYGON" => hatch(d, idx, ty == b"MPOLYGON", out),   // 【追加 0.10857】
        b"VIEWPORT" => { let t: Vec<usize> = idx.iter().map(|&k| k as usize).collect(); viewport(d, &t, out); }   // 【追加 0.10859】段 D6
        // 【追加 0.10858】円弧に沿う文字: [10, 20, 40, 50, 51, 42, 41, 43, 44, 45, 46, 70, 71, 72, 73, 1 の位置, 7 の位置]
        b"ARCALIGNEDTEXT" => out.extend_from_slice(&[g(10, 0.0), g(20, 0.0), g(40, 0.0), g(50, 0.0), g(51, 0.0), g(42, 2.5), g(41, 1.0), g(43, 0.0),
            g(44, 0.0), g(45, 0.0), g(46, 0.0), g(70, 0.0), g(71, 0.0), g(72, 0.0), g(73, 0.0), pos_of(d, idx, 1), pos_of(d, idx, 7)]),
        b"PDFUNDERLAY" | b"DWFUNDERLAY" | b"DGNUNDERLAY" => {
            out.extend_from_slice(&[g(10, 0.0), g(20, 0.0), g(41, 1.0), g(42, 1.0), g(50, 0.0), pos_of(d, idx, 340)]);
            let mut pts: Vec<f64> = Vec::new();
            let mut x = f64::NAN;
            for &k in idx { let k = k as usize; match d.toks[k].code { 11 => x = parse_float(d.val(k)), 21 if x.is_finite() => { pts.push(x); pts.push(parse_float(d.val(k))); } _ => {} } }
            out.push((pts.len() / 2) as f64); out.extend_from_slice(&pts);
        }
        b"IMAGE" => {
            let fl = g(70, 1.0);
            let has14 = first(d, idx, 14).is_some();
            let clipped = crate::cad::dxf::tables::to_i32(fl) & 4 != 0 && g(280, 0.0) == 1.0 && has14;
            out.extend_from_slice(&[g(10, 0.0), g(20, 0.0), g(11, 0.0), g(21, 0.0), g(12, 0.0), g(22, 0.0), g(13, 0.0), g(23, 0.0), pos_of(d, idx, 340), fl, if clipped { 1.0 } else { 0.0 }]);
            if clipped {
                let raw = clip_raw(d, idx);
                out.push((raw.len() / 2) as f64); out.extend_from_slice(&raw);
                let c = clip_path(d, idx);
                out.push((c.len() / 2) as f64); out.extend_from_slice(&c);
                out.push(if g(290, 0.0) == 1.0 { 1.0 } else { 0.0 });   // 切り抜きの向き (290 の 1 = 反転。輪の外を見せる)
            }
        }
        b"WIPEOUT" => {
            let c = clip_path(d, idx);
            let ok = c.len() >= 6 && c.iter().all(|v| v.is_finite());
            out.push(if ok { (c.len() / 2) as f64 } else { 0.0 });
            if ok { out.extend_from_slice(&c); }
        }
        b"MLINE" => mline(d, idx, out),
        // ---- 【追加 0.10852】段 D5 の 2: 寸法の変数を使う図形 (最後の値は寸法の変数の表の番号) ----
        b"DIMENSION" | b"ARC_DIMENSION" | b"LARGE_RADIAL_DIMENSION" => {
            let (x10, y10) = (g(10, 0.0), g(20, 0.0));
            out.extend_from_slice(&[x10, y10, g(11, x10), g(21, y10), g(13, f64::NAN), g(23, f64::NAN), g(14, f64::NAN), g(24, f64::NAN), g(50, f64::NAN), g(70, 0.0), g(42, f64::NAN), g(50, 0.0), g(53, 0.0)]);
            for c in [11, 13, 14, 15, 16] {
                let (x, y) = (g(c, f64::NAN), g(c + 10, f64::NAN));
                if x.is_finite() && y.is_finite() { out.extend_from_slice(&[x, y]); } else { out.extend_from_slice(&[f64::NAN, f64::NAN]); }
            }
            out.extend_from_slice(&[pos_of(d, idx, 2), pos_of(d, idx, 1), crate::cad::dxf::tables::dim_vars_index(d, idx)]);
        }
        b"LEADER" => {
            out.extend_from_slice(&[g(72, 0.0), g(71, 1.0), crate::cad::dxf::tables::dim_vars_index(d, idx)]);
            let mut pts: Vec<f64> = Vec::new();
            let mut x = 0f64;
            for &k in idx { let k = k as usize; match d.toks[k].code { 10 => x = parse_float(d.val(k)), 20 => { pts.push(x); pts.push(parse_float(d.val(k))); } _ => {} } }
            out.push((pts.len() / 2) as f64); out.extend_from_slice(&pts);
        }
        b"TOLERANCE" => out.extend_from_slice(&[g(10, 0.0), g(20, 0.0), g(11, 0.0), g(21, 0.0), pos_of(d, idx, 1), crate::cad::dxf::tables::dim_vars_index(d, idx)]),
        b"ATTDEF" => {
            // 【追加 0.10684】属性の定義 (attdefOf): [70, 1 の位置, 2 の位置, 文字の値…]。文字の値は 101 より前の組から 1・2 を除いたもので読む
            //   (JS はその組に 1 の値を足して ATTRIB として作る。7 の位置はその組の中の番号)
            let pos = |c: i32| first(d, idx, c).map_or(-1.0, |k| idx.iter().position(|&x| x as usize == k).unwrap() as f64);
            out.extend_from_slice(&[g(70, 0.0), pos(1), pos(2)]);
            let k101 = idx.iter().position(|&x| d.toks[x as usize].code == 101).unwrap_or(idx.len());
            let head: Vec<u32> = idx[..k101].iter().copied().filter(|&x| { let c = d.toks[x as usize].code; c != 1 && c != 2 }).collect();
            text_vals(d, &head, true, out);
            emb_mtext(d, idx, out);   // 【追加 0.10853】
        }
        _ => {}
    }
    out[at] = (out.len() - at - 1) as f64;
}

/// 【追加 0.10853】複数行の文字 (dxf.ts の mtextOf)。[10, 20, 40, 向き (度), 41, 71, 7 の位置, 44, 裏から見るか, 90, 421, 63, 45,
///   3 の数, 3 の位置…, 1 の数, 1 の位置…, 段組み (cad/common/annot.rs の mtext_cols)]。向きは 101・75 より前の 50 と 11・21 の後に書かれた方 (11・21 は atan2 で度に)
fn mtext_vals(d: &Doc, idx: &[u32], out: &mut Vec<f64>) {
    // 【変更 0.13911】値は 101 (R2018 からの埋め込みの物) より前から読む。0.13851 までは、本体に無い 45 (背景の塗りの枠の倍率) などを
    //   埋め込みの物 (段の間 45) から拾い、背景で隠す MTEXT の隠す範囲が何倍にも広がった
    let head = &idx[..idx.iter().position(|&x| d.toks[x as usize].code == 101).unwrap_or(idx.len())];
    let g = |c: i32, def: f64| get_num(d, head, c, def);
    let (mut mrot, mut mx) = (0f64, f64::NAN);
    for &k in idx {
        let k = k as usize;
        match d.toks[k].code {
            101 | 75 => break,
            50 => { let v = parse_float(d.val(k)); if v.is_finite() { mrot = v; } }
            11 => mx = parse_float(d.val(k)),
            21 => { let dy = parse_float(d.val(k)); if mx.is_finite() && dy.is_finite() && (mx != 0.0 || dy != 0.0) { mrot = atan2(dy, mx) * 180.0 / std::f64::consts::PI; } }
            _ => {}
        }
    }
    let back = g(210, 0.0).abs() < 1e-6 && g(220, 0.0).abs() < 1e-6 && g(230, 1.0) < 0.0;
    out.extend_from_slice(&[g(10, 0.0), g(20, 0.0), g(40, 2.5), mrot, g(41, 0.0), g(71, 1.0), pos_of(d, idx, 7), g(44, 1.0), if back { 1.0 } else { 0.0 },
        g(90, 0.0), g(421, f64::NAN), g(63, f64::NAN), g(45, 1.5)]);
    for c in [3, 1] {
        let at = out.len();
        out.push(0.0);
        for (j, &k) in idx.iter().enumerate() { if d.toks[k as usize].code == c { out.push(j as f64); } }
        out[at] = (out.len() - at - 1) as f64;
    }    // 【追加 0.10855】段組み (common/annot.rs の mtext_cols。位置はこの組の中の番号)
    let pairs: Vec<(i32, &[u8])> = idx.iter().map(|&k| (d.toks[k as usize].code, d.val(k as usize))).collect();
    crate::cad::common::annot::mtext_cols(&pairs, f64::NAN, out);
}
#[link(wasm_import_module = "env")]
unsafe extern "C" {
    fn js_atan2(y: f64, x: f64) -> f64;   // JS の Math.atan2 を呼ぶ (wasm の外の部品)
    fn js_hypot(a: f64, b: f64) -> f64;   // JS の Math.hypot を呼ぶ (wasm の外の部品)
    fn js_sin(x: f64) -> f64;   // JS の Math.sin を呼ぶ (wasm の外の部品)
    fn js_cos(x: f64) -> f64;   // JS の Math.cos を呼ぶ (wasm の外の部品)
}
#[inline] fn atan2(y: f64, x: f64) -> f64 { unsafe { js_atan2(y, x) } }
#[inline] fn hypot(a: f64, b: f64) -> f64 { unsafe { js_hypot(a, b) } }
/// 【追加 0.10854】MULTILEADER (dxf.ts の mleaderOf)。CONTEXT_DATA{ の中の文字・ブロック・LEADER{・LEADER_LINE{ と外の 170・91・291・342・42 を読み、
///   線を組み立てる。[線の数, (矢印か, 点の数, (x, y)…)…, 矢印の大きさ, 342 の位置, スプラインか, 91 があるか, 91 の値,
///   文字があるか, 挿入点 x, y, 高さ, 304 の位置, 幅 43, 揃え 171, 向き (度), 90 があるか, 90 の値,
///   ブロックがあるか, 341 の位置, 挿入点 x, y, 尺度 x, y, 向き (度)]。位置は図形の組の中の番号 (ブロックの名前を引くのは JS)
fn mleader(d: &Doc, idx: &[u32], out: &mut Vec<f64>) {
    struct Node { last: Option<(f64, f64)>, dog: Option<(f64, f64)>, dog_len: f64, lines: Vec<usize> }   // 引出線の根元 1 つ (最後の点・引っかけ線の向きと長さ・線の番号)
    let (mut depth, mut in_ctx) = (0, false);
    let (mut has_text, mut has_block, mut ctx_arrow, mut ctx_scale) = (false, false, f64::NAN, 1f64);
    let (mut t_ins, mut t_dir, mut t_h, mut t_w, mut t_att, mut t_str, mut t_rot) = (None::<(f64, f64)>, None::<(f64, f64)>, f64::NAN, 0f64, 1f64, -1f64, f64::NAN);
    let (mut b_name, mut b_ins, mut b_sx, mut b_sy, mut b_rot) = (-1f64, None::<(f64, f64)>, 1f64, 1f64, 0f64);
    let (mut line_type, mut arrow_blk, mut arrow_sz, mut dogleg) = (1f64, -1f64, f64::NAN, true);
    let (mut line_color, mut text_color) = (None::<f64>, None::<f64>);
    let mut nodes: Vec<Node> = Vec::new();
    let mut lines: Vec<Vec<(f64, f64)>> = Vec::new();
    let (mut cur, mut line): (Option<usize>, Option<usize>) = (None, None);
    let mut x = f64::NAN;
    for (j, &k) in idx.iter().enumerate() {
        let k = k as usize;
        let c = d.toks[k].code;
        let v = d.tval(k);
        let num = || parse_float(d.val(k));
        let int = || parse_int_auto(v);   // JS の parseInt (基数なし、0x は 16 進)
        if c == 300 && v == b"CONTEXT_DATA{" { in_ctx = true; depth = 0; continue; }
        if c == 301 { in_ctx = false; continue; }
        if in_ctx && c == 302 && v == b"LEADER{" { nodes.push(Node { last: None, dog: None, dog_len: 0.0, lines: Vec::new() }); cur = Some(nodes.len() - 1); depth = 1; continue; }
        if in_ctx && c == 303 { cur = None; depth = 0; continue; }
        if in_ctx && c == 304 && v == b"LEADER_LINE{" { lines.push(Vec::new()); line = Some(lines.len() - 1); if let Some(n) = cur { nodes[n].lines.push(lines.len() - 1); } depth = 2; continue; }
        if in_ctx && c == 305 { line = None; depth = 1; continue; }
        if in_ctx {
            if depth == 2 && let Some(l) = line {
                if c == 10 { x = num(); } else if c == 20 { let y = num(); lines[l].push((x, y)); }
            } else if depth == 1 && let Some(k) = cur {
                let n = &mut nodes[k];
                match c { 10 | 11 => x = num(), 20 => n.last = Some((x, num())), 21 => n.dog = Some((x, num())), 40 => n.dog_len = num(), _ => {} }
            } else if depth == 0 {
                match c {
                    40 => ctx_scale = num(),
                    140 => ctx_arrow = num(),
                    41 => t_h = num(),
                    290 => has_text = int() != 0.0,
                    304 => t_str = j as f64,
                    12 | 13 | 15 => x = num(),
                    22 => t_ins = Some((x, num())),
                    23 => t_dir = Some((x, num())),
                    42 => t_rot = num(),
                    43 => t_w = num(),
                    171 => { let a = int(); t_att = if a.is_nan() || a == 0.0 { 1.0 } else { a }; }
                    90 => text_color = Some(int()),
                    296 => has_block = int() != 0.0,
                    341 => b_name = j as f64,
                    25 => b_ins = Some((x, num())),
                    16 => { b_sx = num(); b_sy = b_sx; }
                    46 => b_rot = num(),
                    _ => {}
                }
            }
            continue;
        }
        match c { 170 => line_type = int(), 91 => line_color = Some(int()), 291 => dogleg = int() != 0.0, 342 => arrow_blk = j as f64, 42 => arrow_sz = num(), _ => {} }
    }
    // 線: 各線の頂点の後に着地点、折れがあれば着地点から折れの向きに長さの分 (矢印なし)。着地点は線どうしで同じ点 (JS も 1 つの物を使う)。
    //   [着地点の組の数, (着地点があるか, x, y, 線の数, (種類 (1 = 頂点 + 着地点・2 = 頂点だけ・0 = 着地点から折れの先), 点の数, (x, y)…)…)…]
    let at = out.len();
    out.push(0.0);
    if line_type != 0.0 {
        for n in &nodes {
            let (lx, ly) = n.last.unwrap_or((0.0, 0.0));
            out.extend_from_slice(&[n.last.is_some() as u8 as f64, lx, ly, 0.0]);
            let cnt_at = out.len() - 1;
            let mut cnt = 0;
            for &li in &n.lines {
                let l = &lines[li];
                if l.len() + n.last.is_some() as usize >= 2 {
                    out.extend_from_slice(&[if n.last.is_some() { 1.0 } else { 2.0 }, l.len() as f64]);
                    for &(px, py) in l { out.push(px); out.push(py); }
                    cnt += 1;
                }
            }
            if let (Some(lp), true, Some(dg)) = (n.last, dogleg, n.dog)
                && n.dog_len > 0.0 {
                    let dd = hypot(dg.0, dg.1);
                    if dd > 0.0 { out.extend_from_slice(&[0.0, 1.0, lp.0 + dg.0 / dd * n.dog_len, lp.1 + dg.1 / dd * n.dog_len]); cnt += 1; }
                }
            out[cnt_at] = cnt as f64;
            out[at] += 1.0;
        }
    }
    let size = if ctx_arrow > 0.0 { ctx_arrow } else if arrow_sz > 0.0 { arrow_sz * if ctx_scale > 0.0 { ctx_scale } else { 1.0 } } else { 0.0 };
    out.extend_from_slice(&[size, arrow_blk, if line_type == 2.0 { 1.0 } else { 0.0 }, line_color.is_some() as u8 as f64, line_color.unwrap_or(0.0)]);
    let text = has_text && t_str >= 0.0 && !d.val(idx[t_str as usize] as usize).is_empty() && t_ins.is_some();
    if text {
        let ins = t_ins.unwrap();
        let mut rot = if t_rot.is_finite() { t_rot * 180.0 / std::f64::consts::PI } else { 0.0 };
        if let Some((dx, dy)) = t_dir && (dx != 0.0 || dy != 0.0) { rot = atan2(dy, dx) * 180.0 / std::f64::consts::PI; }
        out.extend_from_slice(&[1.0, ins.0, ins.1, if t_h > 0.0 { t_h } else { 2.5 }, t_str, t_w, t_att, rot, text_color.is_some() as u8 as f64, text_color.unwrap_or(0.0)]);
    } else { out.extend_from_slice(&[0.0; 10]); }
    match (has_block && b_name >= 0.0, b_ins) {
        (true, Some(bi)) => out.extend_from_slice(&[1.0, b_name, bi.0, bi.1, b_sx, b_sy, b_rot * 180.0 / std::f64::consts::PI]),
        _ => out.extend_from_slice(&[0.0; 7]),
    }
}
/// 【追加 0.10859】ビューポート (dxf.ts の parseViewportCodes の読み)。toks は図形の組 (0 の後) の並びの番号。
///   [69, 10, 20, 40, 41, 12 と 17 の後の中心 x, y, 17, 27, 45, 51 (R12 の拡張データ MVIEW で決めた値を含む), 68, 90, 340 の位置,
///    凍結した画層の数, (種類 (0 = 1003 の名前・1 = 331 のハンドル), 位置)…]。位置は toks の中の番号。数は JS の parseInt (基数なし)
fn viewport(d: &Doc, toks: &[usize], out: &mut Vec<f64>) {
    let (mut id, mut cx, mut cy, mut w, mut h, mut dcx, mut dcy, mut tx, mut ty, mut mh, mut tw, mut st, mut sf) =
        (0f64, 0f64, 0f64, 0f64, 0f64, 0f64, 0f64, 0f64, 0f64, 0f64, 0f64, 1f64, 0f64);
    let (mut x_mview, mut x_acad, mut x1010, mut x1020) = (false, false, 0f64, 0f64);
    let mut x1040: Vec<f64> = Vec::new();
    let mut frozen: Vec<f64> = Vec::new();
    let mut clip = -1f64;
    let (mut vx, mut vy, mut vz, mut tz) = (0f64, 0f64, 1f64, 0f64);   // 見る向き (16・26・36) と目標点の高さ (37)
    let or0 = |v: f64| if v.is_nan() || v == 0.0 { 0.0 } else { v };
    for (j, &k) in toks.iter().enumerate() {
        let c = d.toks[k].code;
        let val = d.val(k);
        if c == 1001 { x_acad = js_upper_is(trim(val), b"ACAD"); x_mview = false; continue; }
        if x_acad {
            if c == 1000 && js_upper_is(trim(val), b"MVIEW") { x_mview = true; continue; }
            if x_mview {
                if c == 1010 && x1040.is_empty() && x1010 == 0.0 && x1020 == 0.0 { x1010 = or0(parse_float(val)); }
                else if c == 1020 && x1040.is_empty() && x1020 == 0.0 { x1020 = or0(parse_float(val)); }
                else if c == 1040 && x1040.len() < 4 { x1040.push(parse_float(val)); }
                else if c == 1003 { frozen.extend_from_slice(&[0.0, j as f64]); }
                continue;
            }
        }
        if c >= 1000 { continue; }
        match c {
            340 => clip = j as f64,
            331 => frozen.extend_from_slice(&[1.0, j as f64]),
            68 => st = parse_int_auto(trim(val)),
            90 => sf = or0(parse_int_auto(trim(val))),
            69 => id = parse_int_auto(trim(val)),
            10 => cx = parse_float(val),
            20 => cy = parse_float(val),
            40 => w = parse_float(val),
            41 => h = parse_float(val),
            12 => dcx = parse_float(val),
            22 => dcy = parse_float(val),
            17 => tx = parse_float(val),
            27 => ty = parse_float(val),
            37 => tz = or0(parse_float(val)),
            16 => vx = or0(parse_float(val)),
            26 => vy = or0(parse_float(val)),
            36 => vz = or0(parse_float(val)),
            45 => mh = parse_float(val),
            51 => tw = parse_float(val),
            _ => {}
        }
    }
    // R12 は拡張データ ACAD の MVIEW (1010・1020 = 見る中心、1040 = 傾き・高さ・中心) に書く
    if mh <= 0.0 && x_mview && x1040.len() >= 4 && x1040.iter().all(|v| v.is_finite()) {
        tw = x1040[0]; mh = x1040[1]; dcx = x1040[2]; dcy = x1040[3]; tx = x1010; ty = x1020;
    }
    out.extend_from_slice(&[id, cx, cy, w, h, dcx + tx, dcy + ty, tx, ty, mh, tw, st, sf, clip, (frozen.len() / 2) as f64, vx, vy, vz, tz]);
    out.extend_from_slice(&frozen);
}
/// JS の s.toUpperCase() === word (word は ASCII の大文字)。ASCII でない字で ASCII の 1 字になるのは ı (U+0131) → I と ſ (U+017F) → S だけ
fn js_upper_is(s: &[u8], word: &[u8]) -> bool {
    let mut w = word.iter();
    for ch in st(s).chars() {
        let u = match ch { '\u{131}' => 'I', '\u{17F}' => 'S', c if c.is_ascii() => c.to_ascii_uppercase(), _ => return false };
        if w.next() != Some(&(u as u8)) { return false; }
    }
    w.next().is_none()
}
/// 【追加 0.10859】用紙空間の組み立ての読み (dxf.ts の parsePaperSpaceViewports・parseLayoutPaperSizes)。
///   BLOCKS の節 [bs, be) の *Paper_Space… のブロックの中のビューポートと、OBJECTS の節 [os, oe) の LAYOUT の用紙を OUT_F64 に返す:
///   [ビューポートの数, (名前の組の番号, 2 つ目以降か, 組の始めの番号, viewport の値…)…, 用紙の数, (71, 44, 45, 73, 1 の番号, 72, 40, 41, 42, 43, 330 の番号)…]。
///   組の番号は並び全体の番号 (-1 = 無し)。用紙は w・h が正で 71 が 0 以上のものだけ (MODEL かどうかを決めるのは JS)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dxf_doc_paper(bs: usize, be: usize, os: usize, oe: usize) -> u32 { unsafe {
    let d = doc();
    let out = &mut *(&raw mut crate::OUT_F64);
    out.clear();
    let (be, oe) = (be.min(d.toks.len()), oe.min(d.toks.len()));
    // ---- ビューポート (前の JS の状態の移り方のまま) ----
    let at = out.len();
    out.push(0.0);
    {
        let (mut c_blk, mut is_ps, mut in_hdr, mut seen_vp) = (-1f64, false, false, false);
        let mut c_vp = false;   // 今の図形が VIEWPORT か
        let mut e0 = 0usize;   // 今の図形の組の始め
        let emit = |out: &mut Vec<f64>, name: f64, sub: bool, s: usize, e: usize| {
            out.extend_from_slice(&[name, sub as u8 as f64, s as f64]);
            let t: Vec<usize> = (s..e).collect();
            viewport(d, &t, out);
            out[at] += 1.0;
        };
        let is_end = |k: usize| d.tval(k) == b"ENDBLK";
        let mut i = bs;
        while i < be {
            let c = d.toks[i].code;
            if c == 0 && d.tval(i) == b"BLOCK" {
                if is_ps && c_vp && i > e0 { emit(out, c_blk, seen_vp, e0, i); }
                c_blk = -1.0; is_ps = false; in_hdr = true; c_vp = false; e0 = i + 1; seen_vp = false;
            } else if in_hdr && c == 2 {
                c_blk = i as f64;
                is_ps = d.tval(i).get(..12).is_some_and(|h| h.eq_ignore_ascii_case(b"*Paper_Space"));
            } else if in_hdr && c == 0 {
                in_hdr = false;
                if is_ps {
                    if is_end(i) { c_blk = -1.0; is_ps = false; } else { c_vp = d.tval(i) == b"VIEWPORT"; e0 = i + 1; }
                }
            } else if !in_hdr && is_ps {
                if c == 0 {
                    if c_vp { emit(out, c_blk, seen_vp, e0, i); seen_vp = true; }
                    if is_end(i) { c_blk = -1.0; is_ps = false; c_vp = false; seen_vp = false; } else { c_vp = d.tval(i) == b"VIEWPORT"; e0 = i + 1; }
                }
            } else if c == 0 && is_end(i) {
                in_hdr = false; c_blk = -1.0; is_ps = false; seen_vp = false;
            }
            i += 1;
        }
        if is_ps && c_vp && be > e0 { emit(out, c_blk, seen_vp, e0, be); }
    }
    // ---- LAYOUT の用紙 ----
    let at = out.len();
    out.push(0.0);
    {
        let (mut in_l, mut in_ps, mut in_ls) = (false, false, false);
        let mut v = [0f64; 11];
        let reset = |v: &mut [f64; 11]| { *v = [-1.0, 0.0, 0.0, 0.0, -1.0, 1.0, 0.0, 0.0, 0.0, 0.0, -1.0]; };
        reset(&mut v);
        let flush = |in_l: bool, v: &[f64; 11], out: &mut Vec<f64>| { if in_l && v[1] > 0.0 && v[2] > 0.0 && v[0] >= 0.0 { out.extend_from_slice(v); out[at] += 1.0; } };
        for i in os..oe {
            let c = d.toks[i].code;
            if c == 0 {
                flush(in_l, &v, out);
                in_l = d.tval(i) == b"LAYOUT"; in_ps = false; in_ls = false; reset(&mut v);
            } else if in_l {
                let val = d.val(i);
                if c == 100 {
                    let sc = d.tval(i);
                    in_ps = sc == b"AcDbPlotSettings";
                    if sc == b"AcDbLayout" { in_ls = true; in_ps = false; }
                } else if in_ps {
                    match c { 40 => v[6] = parse_float(val), 41 => v[7] = parse_float(val), 42 => v[8] = parse_float(val), 43 => v[9] = parse_float(val),
                        44 => v[1] = parse_float(val), 45 => v[2] = parse_float(val), 72 => v[5] = parse_int_auto(trim(val)), 73 => v[3] = parse_int_auto(trim(val)), _ => {} }
                } else if in_ls {
                    match c { 1 => v[4] = i as f64, 71 => v[0] = parse_int_auto(trim(val)), 330 => v[10] = i as f64, _ => {} }
                }
            }
        }
        flush(in_l, &v, out);
    }
    0
}}
/// 【追加 0.10857】HATCH・MPOLYGON (dxf.ts の hatchOf・readHatchPaths・hatchPatLines) の読み。辺の点にする所 (arcEdgePoints など) は DWG と共通の
///   dwg-hatch.ts のまま (JS)。並び:
///   A 前の読み (91 の後の 10・20 を 93 で区切る。91 が無ければ全部): [輪の数, (点の数, (x, y)…)…]
///   B 境界の道 (91 が無ければ [0]): [1, 止まったか, 輪の数, (92 の印, 点の数, (x, y)…)…]。【変更 0.11002】辺は部品が点の列にしてつなぐ
///     (dxf_paths_points。点の無い輪は数えない)。止まった (1) ときは輪は 0 (0.11001 までの JS は TypeError で読みをやめ、前の読みを使った)
///   C [2 の位置, 70 (MPOLYGON は 71), 75, 52 と 53・45・46 から決めた角度, 間隔 (NaN = 41 から), 41, 450,
///      MPOLYGON のずらし (あるか, x, y), MPOLYGON の色 (0 無し・1 RGB・2 番号, 値), 453 の後の色 (同じ), 段階の色の数, (種類, 値)…, 460, 461, 462, 452 が 1 か, 470 の位置]
///   D 模様の線 (78): [数, (角度, x, y, dx, dy, 破線の数, 破線…)…]
/// 【追加 0.11002】境界の道の辺の並び [輪の数, (92 の印, 辺の数, 辺…)…] (辺は 0 折れ線 [ふくらみがあるか, 閉じるか, 点の数, (x, y, ふくらみ)…]・
/// 1 線 [x1, y1, x2, y2]・2 円弧 [cx, cy, r, 始め, 終わり (度), 左回りか]・3 楕円弧 [cx, cy, mx, my, 比, 始め, 終わり, 左回りか]・
/// 4 スプライン [次数, 節点の数, 節点…, 制御点の数, (x, y)…, 重みの数, 重み…, 通過点の数, (x, y)…]) を点の列にして out に
/// [止まったか, 輪の数, (印, 点の数, (x, y)…)…] で足す。0.11001 までの dxf.ts の hatchPathsOf と同じ (点の無い輪は数えない)
/// 【追加 0.13911】DXF のハッチの楕円弧の辺の 50・51 は、中心から見た長軸からの角度で、楕円の媒介変数ではない (ELLIPSE の図形の 41・42 は
/// 媒介変数。DWG の辺の値も媒介変数なので、この直しは DXF だけ)。媒介変数に直して返す (一周は一周のまま)。0.13851 までは角度を媒介変数として
/// 使い、比が 1 でない楕円の一部の弧が隣の辺とつながらなかった
fn hatch_ellipse_params(ratio: f64, sa: f64, ea: f64) -> (f64, f64) {
    use std::f64::consts::TAU;
    if !(ratio > 0.0 && ratio.is_finite()) { return (sa, ea); }
    let d = (ea - sa) % TAU;
    if d.abs() <= 1e-9 || (d - TAU).abs() <= 1e-9 || (d + TAU).abs() <= 1e-9 { return (sa, ea); }
    let param = |a: f64| atan2(unsafe { js_sin(a) } / ratio, unsafe { js_cos(a) });
    (param(sa), param(ea))
}
fn dxf_paths_points(g: &[f64], out: &mut Vec<f64>) {   // ハッチングの境界の記録 g (輪ごとの辺) を点の並びにして out に書く
    use crate::cad::common::geom::{append_edge, arc_points, bulge_points, ellipse_points, spline_points};
    let mut o = 0usize;
    let mut res: Vec<f64> = Vec::new();
    let mut nloops = 0f64;
    let (mut lp, mut e): (Vec<f64>, Vec<f64>) = (Vec::new(), Vec::new());
    let mut nl = g[o]; o += 1;
    let rad = |a: f64| a * std::f64::consts::PI / 180.0;
    while nl > 0.0 {
        nl -= 1.0;
        let flag = g[o]; o += 1;
        lp.clear();
        let mut ne = g[o]; o += 1;
        while ne > 0.0 {
            ne -= 1.0;
            let ty = g[o]; o += 1;
            e.clear();
            if ty == 0.0 {
                let has_b = g[o] == 1.0; let closed = g[o + 1] == 1.0; o += 2;
                let n = g[o] as usize; o += 1;
                let (mut ps, mut bs) = (Vec::with_capacity(2 * n), Vec::with_capacity(n));
                for _ in 0..n { ps.push(g[o]); ps.push(g[o + 1]); bs.push(g[o + 2]); o += 3; }
                if has_b { bulge_points(&ps, &bs, closed, &mut e); append_edge(&mut lp, &e); } else { append_edge(&mut lp, &ps); }
                continue;
            } else if ty == 1.0 {
                e.extend_from_slice(&g[o..o + 4]); o += 4;
            } else if ty == 2.0 {
                arc_points(g[o], g[o + 1], g[o + 2], rad(g[o + 3]), rad(g[o + 4]), g[o + 5] == 1.0, &mut e); o += 6;
            } else if ty == 3.0 {
                let (sa, ea) = hatch_ellipse_params(g[o + 4], rad(g[o + 5]), rad(g[o + 6]));
                ellipse_points(g[o], g[o + 1], g[o + 2], g[o + 3], g[o + 4], sa, ea, g[o + 7] == 1.0, &mut e); o += 8;
            } else {
                let deg = g[o]; o += 1;
                let nk = g[o] as usize; let knots = &g[o + 1..o + 1 + nk]; o += 1 + nk;
                let nc = g[o] as usize; let ctrl = &g[o + 1..o + 1 + 2 * nc]; o += 1 + 2 * nc;
                let nw = g[o] as usize; let ws = &g[o + 1..o + 1 + nw]; o += 1 + nw;
                let nf = g[o] as usize; let fit = &g[o + 1..o + 1 + 2 * nf]; o += 1 + 2 * nf;
                // 次数は数の字から読んだ値: 整数でない・1 より小さい・結び目が足りなければ JS の splineEdgePoints も null を返した
                let ok = if nc < 2 || !crate::cad::common::acis::is_integer(deg) || deg < 1.0 || (nk as f64) < nc as f64 + deg + 1.0 { Ok(false) }
                    else { spline_points(deg as i64, knots, ctrl, if nw == nc { Some(ws) } else { None }, &mut e) };
                match ok {
                    Ok(true) => {}
                    Ok(false) => e.extend_from_slice(if nf >= 2 { fit } else { ctrl }),
                    Err(()) => { out.push(1.0); out.push(0.0); return; }
                }
            }
            append_edge(&mut lp, &e);
        }
        if !lp.is_empty() { res.push(flag); res.push((lp.len() / 2) as f64); res.extend_from_slice(&lp); nloops += 1.0; }
    }
    out.push(0.0); out.push(nloops); out.extend_from_slice(&res);
}
fn hatch(d: &Doc, idx: &[u32], is_mp: bool, out: &mut Vec<f64>) {   // ハッチング (is_mp は MPOLYGON) を読んで out に足す
    let n = idx.len();
    let code = |j: usize| d.toks[idx[j] as usize].code;
    let num = |j: usize| parse_float(d.val(idx[j] as usize));
    let int = |j: usize| parse_int_auto(d.tval(idx[j] as usize));
    let int0 = |j: usize| { let v = int(j); if v.is_nan() { 0.0 } else { v } };
    let find = |c: i32| (0..n).find(|&j| code(j) == c);
    let g = |c: i32, def: f64| get_num(d, idx, c, def);
    // ---- A 前の読み ----
    {
        let gated = find(91).is_some();
        let mut loops: Vec<Vec<f64>> = Vec::new();
        let mut cl: Vec<f64> = Vec::new();
        let (mut x, mut in_b) = (0f64, !gated);
        for j in 0..n {
            let c = code(j);
            if gated {
                if c == 91 { in_b = true; continue; }
                if in_b && matches!(c, 75 | 76 | 47 | 98) { in_b = false; if !cl.is_empty() { loops.push(std::mem::take(&mut cl)); } continue; }
                if !in_b { continue; }
            }
            if c == 93 { if !cl.is_empty() { loops.push(std::mem::take(&mut cl)); } cl.clear(); }
            if c == 10 { x = num(j); }
            if c == 20 { cl.push(x); cl.push(num(j)); }
        }
        if !cl.is_empty() { loops.push(cl); }
        out.push(loops.len() as f64);
        for l in &loops { out.push((l.len() / 2) as f64); out.extend_from_slice(l); }
    }
    // ---- B 境界の道 ----
    let b_at = out.len() + 1;
    match find(91) {
        None => out.push(0.0),
        Some(i91) => {
            out.push(1.0);
            let n_at = out.len();
            out.push(0.0);
            let mut i = i91 + 1;
            let nl = int0(i91);
            let is = |i: usize, c: i32| i < n && code(i) == c;
            let pt = |i: &mut usize, cx: i32, out: &mut Vec<f64>| {
                let (mut x, mut y) = (0f64, 0f64);
                if is(*i, cx) { x = num(*i); *i += 1; }
                if is(*i, cx + 10) { y = num(*i); *i += 1; }
                out.push(x); out.push(y);
            };
            let mut k = 0f64;
            'loops: while k < nl {
                k += 1.0;
                while i < n && code(i) != 92 { if code(i) == 75 || code(i) == 98 { break 'loops; } i += 1; }
                if i >= n { break; }
                let flag = int0(i); i += 1;
                out.push(flag);
                let ne_at = out.len();
                out.push(0.0);
                let mut ne_out = 0;
                if crate::cad::dxf::tables::to_i32(flag) & 2 != 0 {
                    let (mut has_b, mut closed, mut cnt) = (false, false, 0f64);
                    while i < n && code(i) != 10 {
                        match code(i) { 72 => has_b = int(i) != 0.0, 73 => closed = int(i) != 0.0, 93 => cnt = int0(i), 97 | 92 => break, _ => {} }
                        i += 1;
                    }
                    out.extend_from_slice(&[0.0, has_b as u8 as f64, closed as u8 as f64, 0.0]);
                    let c_at = out.len() - 1;
                    let mut j = 0f64;
                    while j < cnt && is(i, 10) {
                        pt(&mut i, 10, out);
                        if is(i, 42) { out.push(num(i)); i += 1; } else { out.push(0.0); }
                        j += 1.0;
                    }
                    out[c_at] = j;
                    ne_out = 1;
                } else {
                    let ne = if is(i, 93) { let v = int0(i); i += 1; v } else { 0.0 };
                    let mut j = 0f64;
                    while j < ne {
                        while i < n && code(i) != 72 && code(i) != 97 { i += 1; }
                        if !is(i, 72) { break; }
                        let ty = int0(i); i += 1;
                        let opt = |i: &mut usize, c: i32, def: f64| if is(*i, c) { let v = num(*i); *i += 1; v } else { def };
                        if ty == 1.0 {
                            out.push(1.0); pt(&mut i, 10, out); pt(&mut i, 11, out);
                        } else if ty == 2.0 {
                            out.push(2.0); pt(&mut i, 10, out);
                            let r = opt(&mut i, 40, 0.0); let sa = opt(&mut i, 50, 0.0); let ea = opt(&mut i, 51, 360.0);
                            let ccw = if is(i, 73) { let v = num(i); i += 1; v != 0.0 } else { true };
                            out.extend_from_slice(&[r, sa, ea, ccw as u8 as f64]);
                        } else if ty == 3.0 {
                            out.push(3.0); pt(&mut i, 10, out); pt(&mut i, 11, out);
                            let ra = opt(&mut i, 40, 1.0); let sa = opt(&mut i, 50, 0.0); let ea = opt(&mut i, 51, 360.0);
                            let ccw = if is(i, 73) { let v = num(i); i += 1; v != 0.0 } else { true };
                            out.extend_from_slice(&[ra, sa, ea, ccw as u8 as f64]);
                        } else if ty == 4.0 {
                            out.push(4.0);
                            let deg = opt(&mut i, 94, 3.0);
                            out.push(deg);
                            while i < n && !matches!(code(i), 40 | 10) && code(i) != 97 { i += 1; }
                            let cnt_list = |c: i32, i: &mut usize, out: &mut Vec<f64>| { let at = out.len(); out.push(0.0); while is(*i, c) { out.push(num(*i)); *i += 1; } out[at] = (out.len() - at - 1) as f64; };
                            cnt_list(40, &mut i, out);
                            let mut ctrl: Vec<f64> = Vec::new();
                            let mut ws: Vec<f64> = Vec::new();
                            while is(i, 10) { pt(&mut i, 10, &mut ctrl); if is(i, 42) { ws.push(num(i)); i += 1; } }
                            out.push((ctrl.len() / 2) as f64); out.extend_from_slice(&ctrl);
                            out.push(ws.len() as f64); out.extend_from_slice(&ws);
                            let mut fit: Vec<f64> = Vec::new();
                            if is(i, 97) {
                                let c97 = i;
                                let nf = int0(i);
                                if i + 1 < n && code(i + 1) == 11 { i += 1; let mut q = 0f64; while q < nf && is(i, 11) { pt(&mut i, 11, &mut fit); q += 1.0; } }
                                else if j < ne - 1.0 || (i + 1 < n && code(i + 1) == 97) { i += 1; }
                                else { i = c97; }
                            }
                            out.push((fit.len() / 2) as f64); out.extend_from_slice(&fit);
                            if is(i, 12) { let mut t = Vec::new(); pt(&mut i, 12, &mut t); }
                            if is(i, 13) { let mut t = Vec::new(); pt(&mut i, 13, &mut t); }
                        } else { break; }
                        ne_out += 1;
                        j += 1.0;
                    }
                }
                out[ne_at] = ne_out as f64;
                out[n_at] += 1.0;
            }
        }
    }
    // 【変更 0.11002】辺を点の列にするのも部品 (cad_geom.rs。DWG と共通)。0.11001 までは辺の並びを返し、JS (dxf.ts の hatchPathsOf) が点にした
    if out.len() > b_at {
        let bv = out.split_off(b_at);
        dxf_paths_points(&bv, out);
    }
    // ---- C 値 ----
    let fl = g(if is_mp { 71 } else { 70 }, 0.0);
    let mut h_ang = g(52, 0.0);
    let mut h_sp = f64::NAN;
    let (pa, pdx, pdy) = (g(53, f64::NAN), g(45, f64::NAN), g(46, f64::NAN));
    if pa.is_finite() && pdx.is_finite() && pdy.is_finite() {
        let ar = pa * std::f64::consts::PI / 180.0;
        let dd = (-unsafe { js_sin(ar) } * pdx + unsafe { js_cos(ar) } * pdy).abs();
        if dd > 0.0 { h_sp = dd; h_ang = pa; }
    }
    out.extend_from_slice(&[pos_of(d, idx, 2), fl, g(75, 0.0), h_ang, h_sp, g(41, 1.0), g(450, 0.0)]);
    // MPOLYGON のずらし (76 の後の最初の 11 と、すぐ後の 21)
    let i76 = find(76);
    let mut off = [0.0, 0.0, 0.0];
    if is_mp
        && let Some(k11) = i76.and_then(|a| (a + 1..n).find(|&k| code(k) == 11)) {
            let ox = num(k11);
            let oy = if k11 + 1 < n && code(k11 + 1) == 21 { num(k11 + 1) } else { 0.0 };
            if ox.is_finite() && oy.is_finite() && (ox != 0.0 || oy != 0.0) { off = [1.0, ox, oy]; }
        }
    out.extend_from_slice(&off);
    // MPOLYGON の色 (76 から 450 の前まで: 421 (数なら決めて終わり)・63 (1〜255))
    let mut col = [0.0, 0.0];
    if is_mp {
        let i450 = find(450);
        let mut k = i76.unwrap_or(0);
        while k < n && i450.is_none_or(|e| k < e) {
            match code(k) {
                421 => { let v = int(k); if v.is_finite() { col = [1.0, v]; break; } }
                63 => { let v = int(k); if v > 0.0 && v < 256.0 { col = [2.0, v]; } }
                _ => {}
            }
            k += 1;
        }
    }
    out.extend_from_slice(&col);
    // 段階の色 (450 が 1): 453 の後の色 (421 は数でなくても決めて終わり)、450 の後の色の並び・460・461・462・452・470
    let grad = g(450, 0.0) == 1.0;
    let mut col2 = [0.0, 0.0];
    if grad
        && let Some(i453) = find(453) {
            for k in i453 + 1..n {
                match code(k) {
                    421 => { col2 = [1.0, int(k)]; break; }
                    63 => { let v = int(k); if v > 0.0 && v < 256.0 { col2 = [2.0, v]; } }
                    470 => break,
                    _ => {}
                }
            }
        }
    out.extend_from_slice(&col2);
    let cols_at = out.len();
    out.push(0.0);
    let (mut ang, mut shift, mut tint, mut one, mut name) = (0f64, 0f64, 0.5f64, false, -1f64);
    if grad {
        let i450 = find(450).unwrap();
        let mut cur: Option<(f64, f64)> = None;
        let mut cnt = 0;
        for k in i450 + 1..n {
            match code(k) {
                452 => one = int(k) == 1.0,
                463 => { if let Some(c) = cur { out.extend_from_slice(&[c.0, c.1]); cnt += 1; } cur = None; }
                63 => { let v = int(k); if v > 0.0 && v < 256.0 { cur = Some((2.0, v)); } }
                421 => cur = Some((1.0, int(k))),
                460 => ang = num(k),
                461 => shift = num(k),
                462 => tint = num(k),
                470 => { name = k as f64; break; }
                _ => {}
            }
        }
        if let Some(c) = cur { out.extend_from_slice(&[c.0, c.1]); cnt += 1; }
        out[cols_at] = cnt as f64;
    }
    out.extend_from_slice(&[ang, shift, tint, one as u8 as f64, name]);
    // ---- D 模様の線 ----
    let at = out.len();
    out.push(0.0);
    if let Some(i78) = find(78) {
        let want = int0(i78);
        struct L { v: [f64; 5], dash: Vec<f64> }   // 破線の線 1 本 (角度・基準の点・ずらす量の 5 つと、線と空きの長さ)
        let mut ls: Vec<L> = Vec::new();
        let mut cur: Option<L> = None;
        let mut i = i78 + 1;
        while i < n && (ls.len() as f64) <= want {
            let c = code(i);
            let v = num(i);
            if c == 53 { if let Some(l) = cur.take() { ls.push(l); } cur = Some(L { v: [v, 0.0, 0.0, 0.0, 0.0], dash: Vec::new() }); }
            else if let Some(l) = cur.as_mut() {
                match c { 43 => l.v[1] = v, 44 => l.v[2] = v, 45 => l.v[3] = v, 46 => l.v[4] = v, 49 => l.dash.push(v), 98 | 47 | 1001 => break, _ => {} }
            } else if c == 98 || c == 47 { break; }
            i += 1;
        }
        if let Some(l) = cur { ls.push(l); }
        let keep = if want > 0.0 { want.min(ls.len() as f64) as usize } else { 0 };
        let mut cnt = 0;
        for l in &ls[..keep] {
            if l.v.iter().all(|x| x.is_finite()) && l.dash.iter().all(|x| x.is_finite()) {
                out.extend_from_slice(&l.v); out.push(l.dash.len() as f64); out.extend_from_slice(&l.dash); cnt += 1;
            }
        }
        out[at] = cnt as f64;
    }
}
/// 【追加 0.10856】MESH (dxf.ts の meshOf)。100 AcDbSubDMesh の後の 92 (頂点の数、代理図形の長さの 92 と分ける) から頂点 (10・20、30 は飛ばす)、
///   続く 93 (面の並びの長さ) の後の 90 の並び、94 (辺の数) の後の 90 の並び (辺ごとに 2 つ)。[読めたか, 頂点の数, (x, y)…, 面の数, 値…, 辺の値の数, 値…]
///   (92 が無ければ [0])。数は JS の parseInt (基数なし) と同じ
fn mesh(d: &Doc, idx: &[u32], out: &mut Vec<f64>) {
    let n = idx.len();
    let code = |j: usize| d.toks[idx[j] as usize].code;
    let int = |j: usize| parse_int_auto(d.tval(idx[j] as usize));
    let sub = idx.iter().position(|&x| d.toks[x as usize].code == 100 && d.tval(x as usize) == b"AcDbSubDMesh");
    let start = sub.map_or(0, |s| s + 1);
    let Some(mut i) = (start..n).find(|&j| code(j) == 92) else { out.push(0.0); return };
    let c0 = int(i);
    let nv = (if c0.is_nan() || c0 == 0.0 { 0.0 } else { c0 }).min(2000000.0);
    i += 1;
    out.push(1.0);
    let at = out.len();
    out.push(0.0);
    let mut cnt = 0f64;
    let mut x = f64::NAN;
    while i < n && cnt < nv {
        match code(i) {
            10 => x = parse_float(d.val(idx[i] as usize)),
            20 => { out.push(x); out.push(parse_float(d.val(idx[i] as usize))); cnt += 1.0; }
            30 => {}
            _ => break,
        }
        i += 1;
    }
    out[at] = cnt;
    // 94 は辺の数で、辺ごとに 90 が 2 つ (93 は並びの長さそのもの)
    let ints = |c: i32, per: f64, i: usize, out: &mut Vec<f64>| -> usize {
        let at = out.len();
        out.push(0.0);
        let Some(k) = (i..n).find(|&j| code(j) == c) else { return i };
        let v = int(k);
        let m = ((if v.is_nan() || v == 0.0 { 0.0 } else { v }) * per).min(4000000.0);
        let (mut j, mut cnt) = (k + 1, 0f64);
        while j < n && cnt < m && code(j) == 90 { out.push(int(j)); cnt += 1.0; j += 1; }
        out[at] = cnt;
        j
    };
    let i = ints(93, 1.0, i, out);
    ints(94, 2.0, i, out);
}
/// 【追加 0.10853】属性 (ATTRIB・ATTDEF、R2018 から)・位置の印の埋め込みの MTEXT (dxf.ts の embeddedMtextOf)。[値の数, mtext_vals…] (無ければ [0])。
///   組は JS と同じ並び: 最初の 100 AcDbText・AcDbAttribute… より前の共通の組 (0・100 を除く) + (埋め込みに 7 が無ければ最初の 7) + 101 の後から次の 100 の前まで。
///   位置はこの並びの中の番号
fn emb_mtext(d: &Doc, idx: &[u32], out: &mut Vec<f64>) {
    let at = out.len();
    out.push(0.0);
    let Some(k) = idx.iter().position(|&x| d.toks[x as usize].code == 101 && d.tval(x as usize) == b"Embedded Object") else { return };
    let mut e = k + 1;
    while e < idx.len() && d.toks[idx[e] as usize].code != 100 { e += 1; }
    let emb = &idx[k + 1..e];
    if !emb.iter().any(|&x| { let c = d.toks[x as usize].code; c == 1 || c == 3 }) { return; }
    let f = idx.iter().position(|&x| d.toks[x as usize].code == 100 && { let v = d.tval(x as usize); v.starts_with(b"AcDbText") || v.starts_with(b"AcDbAttribute") });
    let mut syn: Vec<u32> = idx[..f.unwrap_or(0)].iter().copied().filter(|&x| { let c = d.toks[x as usize].code; c != 0 && c != 100 }).collect();
    if !emb.iter().any(|&x| d.toks[x as usize].code == 7) && let Some(&s7) = idx.iter().find(|&&x| d.toks[x as usize].code == 7) { syn.push(s7); }
    syn.extend_from_slice(emb);
    mtext_vals(d, &syn, out);
    out[at] = (out.len() - at - 1) as f64;
}
/// 【追加 0.10851】群コード c の最初の組の、図形の組の中の番号 (-1 = 無し)
fn pos_of(d: &Doc, idx: &[u32], c: i32) -> f64 { idx.iter().position(|&x| d.toks[x as usize].code == c).map_or(-1.0, |k| k as f64) }
/// DWG_ITEM_COUNT (src/common/limits.ts)
const ITEM_COUNT: usize = 200000;
/// 【追加 0.10851】SECTION (sectionOf)。[A の数, (x, y)…, B の数, (x, y)…] (11・12 は同じ x の入れ物、21 が A・22 が B。数でない点は除いたもの)
fn section(d: &Doc, idx: &[u32], out: &mut Vec<f64>) {
    let (mut a, mut b): (Vec<(f64, f64)>, Vec<(f64, f64)>) = (Vec::new(), Vec::new());
    let mut x = f64::NAN;
    for &k in idx {
        let k = k as usize;
        match d.toks[k].code {
            11 | 12 => x = parse_float(d.val(k)),
            21 if a.len() < ITEM_COUNT => a.push((x, parse_float(d.val(k)))),
            22 if b.len() < ITEM_COUNT => b.push((x, parse_float(d.val(k)))),
            _ => {}
        }
    }
    for l in [&a, &b] {
        let ok: Vec<&(f64, f64)> = l.iter().filter(|q| q.0.is_finite() && q.1.is_finite()).collect();
        out.push(ok.len() as f64);
        for q in ok { out.push(q.0); out.push(q.1); }
    }
}
/// 切り抜きの輪の 14・24 (14 が数のときの 24 ごとに 1 点)
fn clip_raw(d: &Doc, idx: &[u32]) -> Vec<f64> {
    let mut pts: Vec<f64> = Vec::new();
    let mut x = f64::NAN;
    for &k in idx { let k = k as usize; match d.toks[k].code { 14 => x = parse_float(d.val(k)), 24 if x.is_finite() => { pts.push(x); pts.push(parse_float(d.val(k))); } _ => {} } }
    pts
}
/// 【追加 0.10851】画像・WIPEOUT の切り抜きの輪を図面の座標に (imageClipPath)。2 点なら長方形、3 点に足りなければ画像の全体
fn clip_path(d: &Doc, idx: &[u32]) -> Vec<f64> {
    let g = |c: i32| get_num(d, idx, c, 0.0);
    let (ix, iy, ux, uy, vx, vy, sx, sy) = (g(10), g(20), g(11), g(21), g(12), g(22), g(13), g(23));
    let mut p = clip_raw(d, idx);
    if p.len() == 4 { let (ax, ay, bx, by) = (p[0], p[1], p[2], p[3]); p = vec![ax, ay, bx, ay, bx, by, ax, by]; }
    if p.len() < 6 { p = vec![-0.5, -0.5, sx - 0.5, -0.5, sx - 0.5, sy - 0.5, -0.5, sy - 0.5]; }
    let (ox, oy, hgt) = (ix + ux * 0.5 - vx * 0.5, iy + uy * 0.5 - vy * 0.5, sy);
    let mut r = Vec::with_capacity(p.len());
    for q in p.chunks(2) { r.push(ox + ux * q[0] + vx * (hgt - q[1])); r.push(oy + uy * q[0] + vy * (hgt - q[1])); }
    r
}
/// 【追加 0.10851】MLINE (mlineOf)。[要素の数 (0〜64), 71, 340 の位置, 2 の位置, 頂点の数, (x, y, 向き x, y, 留め継ぎ x, y, 要素の数, (値の数, 値…)…)…]
fn mline(d: &Doc, idx: &[u32], out: &mut Vec<f64>) {
    let nl0 = int_or0(get_num(d, idx, 73, 0.0));
    let nl = nl0.floor().min(64.0).max(0.0);
    let nli = nl as i64;
    out.extend_from_slice(&[nl, get_num(d, idx, 71, 0.0), pos_of(d, idx, 340), pos_of(d, idx, 2)]);
    struct V { p: [f64; 6], params: Vec<Vec<f64>> }   // 多重線の頂点 1 つ (位置・向き・留め継ぎの向きの 6 つと、線ごとの値)
    let mut vs: Vec<V> = Vec::new();
    let (mut x, mut el, mut left, mut mode) = (0f64, -1i64, 0f64, 0);
    for &k in idx {
        let k = k as usize;
        let c = d.toks[k].code;
        let has = !vs.is_empty();
        match c {
            11..=13 => x = parse_float(d.val(k)),
            21 => { vs.push(V { p: [x, parse_float(d.val(k)), 1.0, 0.0, 0.0, 1.0], params: Vec::new() }); el = -1; left = 0.0; mode = 0; if vs.len() > ITEM_COUNT { break; } }
            22 if has => { let v = vs.last_mut().unwrap(); v.p[2] = x; v.p[3] = parse_float(d.val(k)); }
            23 if has => { let v = vs.last_mut().unwrap(); v.p[4] = x; v.p[5] = parse_float(d.val(k)); }
            74 if has => {
                el += 1;
                left = int_or0(parse_int_auto(d.val(k))).min(1024.0).max(0.0);
                mode = 41;
                if el < nli { vs.last_mut().unwrap().params.push(Vec::new()); }
            }
            41 if has && mode == 41 && left > 0.0 => { left -= 1.0; if el >= 0 && el < nli { vs.last_mut().unwrap().params[el as usize].push(parse_float(d.val(k))); } }
            75 => mode = 0,
            _ => {}
        }
    }
    out.push(vs.len() as f64);
    for v in &vs {
        out.extend_from_slice(&v.p);
        out.push(v.params.len() as f64);
        for pr in &v.params { out.push(pr.len() as f64); out.extend_from_slice(pr); }
    }
}
/// 【追加 0.10634】1 行の文字 (dxf.ts の textOf と ATTRIB の 70)。[10, 20, 40, 50, 41, 72, 73 (属性は 74), 11 (無ければ 10), 21 (無ければ 20),
///   鏡像 (71 の 2・4), 斜体 (51 を -180〜180 にし、0 に近いか 85 度以上なら NaN), 70, 1 の位置, 7 の位置]
fn text_vals(d: &Doc, idx: &[u32], attrib: bool, out: &mut Vec<f64>) {
    // 【変更 0.13911】101 (複数行の属性の埋め込みの物) の後ろの値は、本体に無い群コードの代わりにしない
    let head = &idx[..idx.iter().position(|&x| d.toks[x as usize].code == 101).unwrap_or(idx.len())];
    let g = |c: i32, def: f64| get_num(d, head, c, def);
    let pos = |c: i32| first(d, idx, c).map_or(-1.0, |k| idx.iter().position(|&x| x as usize == k).unwrap() as f64);
    let (px, py) = (g(10, 0.0), g(20, 0.0));
    let mir = (crate::cad::dxf::tables::to_i32(g(71, 0.0)) & 6) as f64;
    // obliqueDeg (annot.ts): -180〜180 に
    let o = g(51, 0.0);
    let r = ((o % 360.0) + 360.0) % 360.0;
    let obl = if r > 180.0 { r - 360.0 } else { r };
    let obl = if obl.abs() > 1e-6 && obl.abs() < 85.0 { obl } else { f64::NAN };
    out.extend_from_slice(&[px, py, g(40, 2.5), g(50, 0.0), g(41, 1.0), g(72, 0.0), g(if attrib { 74 } else { 73 }, 0.0), g(11, px), g(21, py), mir, obl, g(70, 0.0), pos(1), pos(7)]);
}
/// 【追加 0.10683】LWPOLYLINE (dxf.ts の lwpolylineOf)。[閉じる, 頂点ごとに模様を始め直す, 頂点の数, (x, y, ふくらみ, 始めの幅, 終わりの幅)…]。
///   x・y・ふくらみは parseFloat (NaN のこともある)。y は前の頂点のものを持ち越す。幅は頂点の 40・41 (どちらかが正ならその頂点の値、でなければ全体の 43)
fn lwpolyline(d: &Doc, idx: &[u32], out: &mut Vec<f64>) {
    let cw = int_or0(get_num(d, idx, 43, 0.0));
    let f70 = crate::cad::dxf::tables::to_i32(get_num(d, idx, 70, 0.0));
    out.push(if f70 & 1 != 0 { 1.0 } else { 0.0 });
    out.push(if f70 & 128 == 0 { 1.0 } else { 0.0 });
    let at = out.len();
    out.push(0.0);
    let (mut x, mut y, mut b, mut sw, mut ew, mut has) = (0f64, 0f64, 0f64, 0f64, 0f64, false);
    let mut n = 0usize;
    let mut push = |out: &mut Vec<f64>, x: f64, y: f64, b: f64, sw: f64, ew: f64| {
        let own = sw > 0.0 || ew > 0.0;
        out.extend_from_slice(&[x, y, b, if own { sw } else { cw }, if own { ew } else { cw }]);
        n += 1;
    };
    // Math.max(0, parseFloat(v) || 0)
    let wid = |k: usize| { let v = int_or0(parse_float(d.val(k))); if v > 0.0 { v } else { 0.0 } };
    for &k in idx {
        let k = k as usize;
        match d.toks[k].code {
            10 => { if has { push(out, x, y, b, sw, ew); } x = parse_float(d.val(k)); b = 0.0; sw = 0.0; ew = 0.0; has = true; }
            20 => y = parse_float(d.val(k)),
            40 => sw = wid(k),
            41 => ew = wid(k),
            42 => b = parse_float(d.val(k)),
            _ => {}
        }
    }
    if has { push(out, x, y, b, sw, ew); }
    out[at] = n as f64;
}
/// 【追加 0.10683】SPLINE (dxf.ts の splineOf)。[71, 70, 制御点の数, (x, y)…, 通過点の数, (x, y)…, 節点の数, 節点…, 重みを使う, 重みの数, 重み…,
///   12 の x, y, 13 の x, y]。x は 10 と 11 で同じ入れ物、y は 20 と 21 で同じ入れ物 (前と同じ)。接線は読めなければ NaN
fn spline(d: &Doc, idx: &[u32], out: &mut Vec<f64>) {
    out.push(get_num(d, idx, 71, 3.0));
    out.push(get_num(d, idx, 70, 0.0));
    let (mut cp, mut fp, mut kn, mut wt): (Vec<f64>, Vec<f64>, Vec<f64>, Vec<f64>) = (Vec::new(), Vec::new(), Vec::new(), Vec::new());
    let (mut x, mut y) = (0f64, 0f64);
    for &k in idx {
        let k = k as usize;
        match d.toks[k].code {
            10 | 11 => x = parse_float(d.val(k)),
            20 => { y = parse_float(d.val(k)); cp.push(x); cp.push(y); }
            21 => { y = parse_float(d.val(k)); fp.push(x); fp.push(y); }
            40 => kn.push(parse_float(d.val(k))),
            41 => wt.push(parse_float(d.val(k))),
            _ => {}
        }
    }
    let _ = y;
    for v in [&cp, &fp] { out.push((v.len() / 2) as f64); out.extend_from_slice(v); }
    out.push(kn.len() as f64); out.extend_from_slice(&kn);
    // 有理スプラインの重み: 制御点と同じ数で、どれも正の有限、どれかが 1 でなければ使う
    let use_w = wt.len() == cp.len() / 2 && wt.iter().all(|w| *w > 0.0 && w.is_finite()) && wt.iter().any(|w| *w != 1.0);
    out.push(if use_w { 1.0 } else { 0.0 });
    out.push(wt.len() as f64); out.extend_from_slice(&wt);
    let tan = |c: i32| { let (a, b) = (get_num(d, idx, c, f64::NAN), get_num(d, idx, c + 10, f64::NAN)); [a, b] };
    out.extend_from_slice(&tan(12)); out.extend_from_slice(&tan(13));
}
/// 【追加 0.10683】POLYLINE の VERTEX (dxf.ts の extractVertex・extractVertexRecord)。[x, y, ふくらみ, 70, 40, 41, 番号の数, 71〜74 の番号…]。
///   x・y・ふくらみは後の 10・20・42 (parseFloat)、70 は parseInt || 0、40・41 は parseFloat || 0、番号は parseInt || 0 を順に
fn put_vertex(d: &Doc, idx: &[u32], out: &mut Vec<f64>) {
    let (mut x, mut y, mut b, mut fl, mut sw, mut ew) = (0f64, 0f64, 0f64, 0f64, 0f64, 0f64);
    let mut ix: Vec<f64> = Vec::new();
    for &k in idx {
        let k = k as usize;
        match d.toks[k].code {
            10 => x = parse_float(d.val(k)),
            20 => y = parse_float(d.val(k)),
            42 => b = parse_float(d.val(k)),
            70 => fl = int_or0(parse_int_auto(d.val(k))),
            40 => sw = int_or0(parse_float(d.val(k))),
            41 => ew = int_or0(parse_float(d.val(k))),
            71..=74 => ix.push(int_or0(parse_int_auto(d.val(k)))),
            _ => {}
        }
    }
    out.extend_from_slice(&[x, y, b, fl, sw, ew, ix.len() as f64]);
    out.extend_from_slice(&ix);
}

fn ents_plan(d: &Doc, s: usize, e: usize, out: &mut Vec<f64>) {   // 範囲 s〜e の図形の並びを描画の計画にして out に足す
    let mut cur_type: Option<usize> = None;   // 種類の組の番号
    let mut cur: Vec<u32> = Vec::new();
    let mut paper = false;
    let mut in_poly = false;
    let mut poly_hdrs: Vec<u32> = Vec::new();
    let mut verts: Vec<Vec<u32>> = Vec::new();
    let (mut pflags, mut pm, mut pn, mut pps) = (0f64, 0f64, 0f64, false);
    let mut cur_is_poly = false;   // currentType === "POLYLINE"
    let mut cur_is_vertex = false; // currentType === "VERTEX"
    let mut in102 = false;
    let flush = |out: &mut Vec<f64>, t: Option<usize>, cur: &Vec<u32>, paper: bool| {
        let Some(t) = t else { return };
        out.push(1.0); out.push(t as f64); out.push(if paper { 1.0 } else { 0.0 });
        put_props(d, cur, out);   // 【追加 0.10681】
        put_geom(d, t, cur, out);   // 【追加 0.10682】
        put_ranges(out, cur);
    };
    for gi in s..e {
        if d.is(gi, 0) {
            in102 = false;
            let nt = d.tval(gi);
            if in_poly {
                if nt == b"VERTEX" {
                    if cur_is_vertex { verts.push(std::mem::take(&mut cur)); }
                    cur_type = Some(gi); cur_is_vertex = true; cur_is_poly = false; cur.clear();
                } else if nt == b"SEQEND" {
                    if cur_is_vertex { verts.push(std::mem::take(&mut cur)); }
                    let hidden = poly_hdrs.iter().any(|&k| d.is(k as usize, 60) && parse_int_auto(d.val(k as usize)) == 1.0);
                    out.push(2.0); out.push(if pps { 1.0 } else { 0.0 }); out.push(pflags); out.push(pm); out.push(pn); out.push(if hidden { 1.0 } else { 0.0 });
                    put_props(d, &poly_hdrs, out);   // 【追加 0.10681】見出しの共通の値
                    put_ranges(out, &poly_hdrs);
                    // 【変更 0.10683】見出しの 40・41 (getNum || 0) と、頂点は範囲でなく読んだ値
                    out.push(int_or0(get_num(d, &poly_hdrs, 40, 0.0))); out.push(int_or0(get_num(d, &poly_hdrs, 41, 0.0)));
                    out.push(verts.len() as f64);
                    for v in &verts { put_vertex(d, v, out); }
                    in_poly = false; cur_type = None; cur_is_vertex = false; cur_is_poly = false; cur.clear();
                } else {
                    // 中の VERTEX・SEQEND でない図形は捨てる。名前が POLYLINE なら currentType === "POLYLINE" になり、続く組を見出しに足す (前と同じ)
                    cur_type = Some(gi); cur_is_vertex = false; cur_is_poly = nt == b"POLYLINE"; cur.clear();
                }
                continue;
            }
            if cur_type.is_some() && !cur_is_poly { flush(out, cur_type, &cur, paper); }
            if nt == b"POLYLINE" {
                in_poly = true; poly_hdrs.clear(); verts.clear();
                pflags = 0.0; pm = 0.0; pn = 0.0; pps = false;
                cur_type = Some(gi); cur_is_poly = true; cur_is_vertex = false; cur.clear(); paper = false;
            } else {
                cur_type = Some(gi); cur_is_poly = false; cur_is_vertex = false; cur.clear(); paper = false;
            }
        } else {
            if d.is(gi, 102) { in102 = d.tval(gi).starts_with(b"{"); continue; }
            if in102 { continue; }
            cur.push(gi as u32);
            if d.is(gi, 67) && parse_int_auto(d.val(gi)) == 1.0 { paper = true; }
            if in_poly && cur_is_poly {
                poly_hdrs.push(gi as u32);
                if d.is(gi, 70) { pflags = int_or0(parse_int_auto(d.val(gi))); }
                if d.is(gi, 71) { pm = int_or0(parse_int_auto(d.val(gi))); }
                if d.is(gi, 72) { pn = int_or0(parse_int_auto(d.val(gi))); }
                if d.is(gi, 67) && parse_int_auto(d.val(gi)) == 1.0 { pps = true; }
            }
        }
    }
    if cur_type.is_some() && !in_poly { flush(out, cur_type, &cur, paper); }
}

/// 組 [s, e) (ENTITIES の節) の図形の記録の計画を OUT_F64 に置く
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dxf_doc_ents(s: usize, e: usize) -> u32 { unsafe {
    let d = doc();
    let out = &mut *(&raw mut crate::OUT_F64);
    out.clear();
    ents_plan(d, s, e.min(d.toks.len()), out);
    0
}}

/// 組 [s, e) (BLOCKS の節) のブロックの計画を OUT_F64 に置く (parseBlocks)。記録:
///   ・3 = 見出しの終わり: [3, 名前の組 (-1 = 無し), 10 の X, 20 の Y, 70 (parseInt(, 10) || 0), 1 の組 (-1 = 無し)] (JS は外部参照なら知らせる)
///   ・4 = 中身の無いブロック (見出しの次が ENDBLK): [4]
///   ・5 = 中身の始め: [5] の後に図形の記録 (1・2)、終わりに [6] (ENDBLK まであったものだけ出す)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dxf_doc_blocks(s: usize, e: usize) -> u32 { unsafe {
    let d = doc();
    let out = &mut *(&raw mut crate::OUT_F64);
    out.clear();
    let e = e.min(d.toks.len());
    let (mut in_hdr, mut in_ents) = (false, false);
    let (mut name, mut xref): (i64, i64) = (-1, -1);
    let (mut bx, mut by, mut bflag) = (0f64, 0f64, 0f64);
    let mut body_start = 0usize;
    let fin = |v: f64| if v.is_finite() { v } else { 0.0 };
    for i in s..e {
        if !in_hdr && !in_ents {
            if d.is(i, 0) && d.tval(i) == b"BLOCK" { in_hdr = true; name = -1; xref = -1; bx = 0.0; by = 0.0; bflag = 0.0; }
        } else if in_hdr {
            if d.is(i, 0) {
                out.extend_from_slice(&[3.0, name as f64, bx, by, bflag, xref as f64]);
                if d.tval(i) == b"ENDBLK" { out.push(4.0); in_hdr = false; }
                else { in_hdr = false; in_ents = true; body_start = i; }
            } else if d.is(i, 2) { name = i as i64; }
            else if d.is(i, 70) { bflag = int_or0(parse_int10(d.val(i))); }
            else if d.is(i, 1) { xref = i as i64; }
            else if d.is(i, 10) { bx = fin(parse_float(d.val(i))); }
            else if d.is(i, 20) { by = fin(parse_float(d.val(i))); }
        } else if in_ents
            && d.is(i, 0) && d.tval(i) == b"ENDBLK" {
                out.push(5.0);
                ents_plan(d, body_start, i, out);
                out.push(6.0);
                in_ents = false;
            }
    }
    0
}}
