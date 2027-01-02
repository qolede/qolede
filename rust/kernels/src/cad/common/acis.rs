// 【追加 0.9481】ACIS (3D のソリッド・リージョン・ボディ・サーフェスの形の中身、SAT・SAB) を読み、上から見た辺 (ワイヤーフレーム) にする所。
// 0.9480 までの TypeScript (src/cad-engine/common/acis.ts、tests/unit/ref/acis-ts.ts に凍結) をそのまま写した。記録の読み・番号のたどり・
// B スプラインの点・楕円の範囲・球とトーラスの輪郭の線まで全部ここで行い、JS には描く図形の数の並び (f64) だけを返す。
// JS の値と 1 ビットも同じにするため:
//   ・三角関数と Math.hypot は JS の Math を import して呼ぶ (js_atan2・js_sin・js_cos・js_hypot2・js_hypot3)
//   ・Math.max・Math.min は NaN を返す JS の決まりで書く (js_max・js_min)。parseInt・parseFloat・trim・split(/\s+/) も JS の決まりで書く
//   ・足し算・掛け算の順は TypeScript と同じ (Rust は勝手に並べ替えず、FMA にもしない)
// SAT の文字は UTF-16 の並び (DXF の 1・3 の文字は JS の文字列なので 1 字 2 バイトで置く。DWG・SAB のバイトは 1 バイトずつ広げる)。
//
// 結果 (OUT_F64): [版, 記録の数, 図形…]。図形は 1 = 線 [x1 y1 x2 y2]、2 = 円 [cx cy r]、3 = 円弧 [cx cy r 始まり 終わり (度)]、
// 4 = 折れ線 [点の数 n, x y × n]。戻り値: 0 = できた、1 = ACIS でない (null)、2 = SAB の終わりを越えた、3 = SAB の知らない札 (札は ERR_TAG)、
// 4 = 記録が多すぎる、5 = TypeError (球・トーラスの向きが無限大で、TypeScript が null の向きを読んで止まった所。呼ぶ側が同じ例外にする)
use std::collections::HashMap;
use std::f64::consts::PI;
use std::vec::Vec;

#[link(wasm_import_module = "env")]
unsafe extern "C" {
    fn js_atan2(y: f64, x: f64) -> f64;   // JS の Math.atan2 を呼ぶ (wasm の外の部品)
    fn js_sin(x: f64) -> f64;   // JS の Math.sin を呼ぶ (wasm の外の部品)
    fn js_cos(x: f64) -> f64;   // JS の Math.cos を呼ぶ (wasm の外の部品)
    fn js_hypot2(a: f64, b: f64) -> f64;   // JS の Math.hypot (2 引数) を呼ぶ (wasm の外の部品)
    fn js_hypot3(a: f64, b: f64, c: f64) -> f64;   // JS の Math.hypot (3 引数) を呼ぶ (wasm の外の部品)
    fn js_acos(x: f64) -> f64;   // 【追加 0.11541】JS の Math.acos を呼ぶ (DWG の引出線の引っかけ線)
}
pub(crate) fn atan2(y: f64, x: f64) -> f64 { unsafe { js_atan2(y, x) } }   // JS の Math.atan2 (結果を JS と同じにするため JS 側を呼ぶ)
pub(crate) fn sin(x: f64) -> f64 { unsafe { js_sin(x) } }   // JS の Math.sin
pub(crate) fn cos(x: f64) -> f64 { unsafe { js_cos(x) } }   // JS の Math.cos
pub(crate) fn hypot2(a: f64, b: f64) -> f64 { unsafe { js_hypot2(a, b) } }   // JS の Math.hypot (2 引数)
pub(crate) fn hypot3(a: f64, b: f64, c: f64) -> f64 { unsafe { js_hypot3(a, b, c) } }   // JS の Math.hypot (3 引数)
pub(crate) fn acos(x: f64) -> f64 { unsafe { js_acos(x) } }   // 【追加 0.11541】JS の Math.acos
/// JS の Math.max (どれかが NaN なら NaN、+0 は -0 より大きい)
pub(crate) fn js_max(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() { return f64::NAN; }
    if a == b { return if a.is_sign_negative() { b } else { a }; }
    if a > b { a } else { b }
}
/// JS の Math.min (どれかが NaN なら NaN、-0 は +0 より小さい)
pub(crate) fn js_min(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() { return f64::NAN; }
    if a == b { return if a.is_sign_negative() { a } else { b }; }
    if a < b { a } else { b }
}
pub(crate) fn is_integer(x: f64) -> bool { x.is_finite() && x.trunc() == x }   // Number.isInteger

pub(crate) static mut ERR_TAG: u32 = 0;
#[unsafe(no_mangle)]
pub extern "C" fn acis_err_tag() -> u32 { unsafe { ERR_TAG } }   // 直前のエラーの種類の番号

// ---------------------------------------------------------------------------------------------------------------
/// 記録の値: P = 指す番号、N = 数、I = 名前 (forward・I・{ など)、S = 文字。I・S は文字の表の番号
#[derive(Clone, Copy)]
enum Tok { P(f64), N(f64), I(u32), S(u32) }
/// 型の名前の最後の部分 (straight-curve → curve) のうち、たどるのに使うもの
#[derive(Clone, Copy, PartialEq, Eq)]
enum Base { Body, Transform, Point, Vertex, Curve, Edge, Coedge, Loop, Wire, Face, Shell, Lump, Surface, Other }
struct Rec { ty: u32, b: Base, no: f64, t0: usize, t1: usize }   // 記録 1 つ (型の名前の番号・型の大分け・記録の番号・字句の範囲 t0〜t1)

/// 文字の表 (同じ文字は 1 つにまとめる)。よく比べる名前は先に入れて番号を決めておく
struct Strs { v: Vec<Vec<u16>>, at: HashMap<Vec<u16>, u32> }
const S_LBRACE: u32 = 0; const S_RBRACE: u32 = 1; const S_FORWARD: u32 = 2; const S_REVERSED: u32 = 3; const S_T: u32 = 4; const S_F: u32 = 5;
const S_NUBS: u32 = 6; const S_NURBS: u32 = 7; const S_OPEN: u32 = 8; const S_CLOSED: u32 = 9; const S_PERIODIC: u32 = 10;
impl Strs {
    fn new() -> Strs {   // 既定の語 ({ } forward reversed T F nubs … ) を先に入れた文字の表を作る
        let mut s = Strs { v: Vec::new(), at: HashMap::new() };
        for w in ["{", "}", "forward", "reversed", "T", "F", "nubs", "nurbs", "open", "closed", "periodic"] { s.id(&w.encode_utf16().collect::<Vec<u16>>()); }
        s
    }
    fn id(&mut self, w: &[u16]) -> u32 {   // 語 w の番号を返す (無ければ表に足す)
        if let Some(&i) = self.at.get(w) { return i; }
        let i = self.v.len() as u32;
        self.v.push(w.to_vec());
        self.at.insert(w.to_vec(), i);
        i
    }
}
fn ends_with(s: &[u16], t: &str) -> bool {   // s の末尾が t か
    let t: Vec<u16> = t.encode_utf16().collect();
    s.len() >= t.len() && s[s.len() - t.len()..] == t[..]
}
fn eq(s: &[u16], t: &str) -> bool { s.len() == t.len() && s.iter().zip(t.bytes()).all(|(a, b)| *a == b as u16) }   // UTF-16 の列 s が ASCII の文字列 t と等しいか
fn base_of(ty: &[u16]) -> Base {   // 型の名前 (最後の - より後ろ) から基本の種類 (body・face・edge など) を決める
    let b = match ty.iter().rposition(|&c| c == b'-' as u16) { Some(i) => &ty[i + 1..], None => ty };
    let names: [(&str, Base); 13] = [("body", Base::Body), ("transform", Base::Transform), ("point", Base::Point), ("vertex", Base::Vertex),
        ("curve", Base::Curve), ("edge", Base::Edge), ("coedge", Base::Coedge), ("loop", Base::Loop), ("wire", Base::Wire), ("face", Base::Face),
        ("shell", Base::Shell), ("lump", Base::Lump), ("surface", Base::Surface)];
    for (n, k) in names { if eq(b, n) { return k; } }
    Base::Other
}

struct Doc { version: f64, recs: Vec<Rec>, toks: Vec<Tok>, strs: Strs, binary: bool, by_no: HashMap<u64, usize> }
/// Map の鍵 (SameValueZero: -0 と 0 は同じ。NaN は鍵に入らない)
fn key(v: f64) -> Option<u64> { if v.is_nan() { None } else if v == 0.0 { Some(0) } else { Some(v.to_bits()) } }
impl Doc {
    fn get(&self, p: f64) -> Option<&Rec> {   // 記録の番号 p を引く (2 進は並びの添字、文字は SAT の番号から)
        if self.binary {
            if p >= 0.0 && is_integer(p) && p < self.recs.len() as f64 { Some(&self.recs[p as usize]) } else { None }
        } else {
            key(p).and_then(|k| self.by_no.get(&k)).map(|&i| &self.recs[i])
        }
    }
    fn toks(&self, r: &Rec) -> &[Tok] { &self.toks[r.t0..r.t1] }   // 記録 r の字句の並び
    fn ty(&self, r: &Rec) -> &[u16] { &self.strs.v[r.ty as usize] }   // 記録 r の型の名前
}

// ---------------------------------------------------------------------------------------------------------------
// JS の文字の決まり
fn js_ws(c: u16) -> bool {   // String.prototype.trim と \s が空白とみなす字
    matches!(c, 9..=13 | 32 | 0xa0 | 0x1680 | 0x2000..=0x200a | 0x2028 | 0x2029 | 0x202f | 0x205f | 0x3000 | 0xfeff)
}
fn trim(s: &[u16]) -> &[u16] {   // 前後の空白を除く (JS の trim)
    let mut a = 0; let mut b = s.len();
    while a < b && js_ws(s[a]) { a += 1; }
    while b > a && js_ws(s[b - 1]) { b -= 1; }
    &s[a..b]
}
/// 数字の並び (ASCII) を f64 にする (正しく丸める。parseInt・parseFloat と同じ)
fn digits_f64(d: &[u16]) -> f64 {
    let s: String = d.iter().map(|&c| c as u8 as char).collect();
    s.parse::<f64>().unwrap_or(f64::NAN)
}
/// parseInt(s, 10)。s に空白は無い (呼ぶ所が切り出した字)。頭の空白を飛ばすのは version だけなので呼ぶ側が trim する
fn parse_int(s: &[u16]) -> f64 {
    let mut i = 0;
    let mut neg = false;
    if i < s.len() && (s[i] == b'+' as u16 || s[i] == b'-' as u16) { neg = s[i] == b'-' as u16; i += 1; }
    let st = i;
    while i < s.len() && (b'0' as u16..=b'9' as u16).contains(&s[i]) { i += 1; }
    if i == st { return f64::NAN; }
    let v = digits_f64(&s[st..i]);
    if neg { -v } else { v }
}
fn is_digit(c: u16) -> bool { (48..=57).contains(&c) }   // ASCII の数字か
fn is_alpha(c: u16) -> bool { (65..=90).contains(&c) || (97..=122).contains(&c) }   // 英字か
/// /^-\d+$/
fn is_neg_int(w: &[u16]) -> bool { w.len() >= 2 && w[0] == b'-' as u16 && w[1..].iter().all(|&c| is_digit(c)) }
/// /^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/
fn is_number(w: &[u16]) -> bool {
    let n = w.len();
    let mut i = 0;
    if i < n && (w[i] == b'-' as u16 || w[i] == b'+' as u16) { i += 1; }
    let d0 = i;
    while i < n && is_digit(w[i]) { i += 1; }
    if i > d0 {
        if i < n && w[i] == b'.' as u16 { i += 1; while i < n && is_digit(w[i]) { i += 1; } }
    } else {
        if !(i < n && w[i] == b'.' as u16) { return false; }
        i += 1;
        let f0 = i;
        while i < n && is_digit(w[i]) { i += 1; }
        if i == f0 { return false; }
    }
    if i < n && (w[i] == b'e' as u16 || w[i] == b'E' as u16) {
        i += 1;
        if i < n && (w[i] == b'-' as u16 || w[i] == b'+' as u16) { i += 1; }
        let e0 = i;
        while i < n && is_digit(w[i]) { i += 1; }
        if i == e0 { return false; }
    }
    i == n
}
/// /^End-of-(ACIS|ASM)-data/
fn is_end(w: &[u16]) -> bool {
    let starts = |p: &str| w.len() >= p.len() && w.iter().zip(p.bytes()).all(|(a, b)| *a == b as u16);
    starts("End-of-ACIS-data") || starts("End-of-ASM-data")
}

// ---------------------------------------------------------------------------------------------------------------
/// SAT (文字) を読む。Ok(None) は null
fn parse_sat(text: &[u16], max_recs: f64) -> Result<Option<Doc>, u32> {
    // text.split(/\r?\n/)
    let mut lines: Vec<&[u16]> = Vec::new();
    {
        let mut a = 0;
        for i in 0..=text.len() {
            if i == text.len() || text[i] == 10 {
                let mut e = i;
                if i < text.len() && e > a && text[e - 1] == 13 { e -= 1; }
                lines.push(&text[a..e]);
                a = i + 1;
            }
        }
    }
    let first_word = |t: &[u16]| -> usize { t.iter().position(|&c| js_ws(c)).unwrap_or(t.len()) };
    let h = trim(lines[0]);
    let version = parse_int(&h[..first_word(h)]);
    if !version.is_finite() { return Ok(None); }
    let mut li = 1;
    while li < lines.len() && li < 6 {
        let t = trim(lines[li]);
        if t.is_empty() { li += 1; continue; }
        let fw = first_word(t);
        let first = &t[..fw];
        if is_alpha(first[0]) { break; }
        if is_neg_int(first) {
            // /^-\d+\s+[A-Za-z]/: 空白の後の最初の字が英字
            let mut j = fw;
            while j < t.len() && js_ws(t[j]) { j += 1; }
            if j > fw && j < t.len() && is_alpha(t[j]) { break; }
        }
        li += 1;
    }
    // lines.slice(li).join('\n')
    let mut s: Vec<u16> = Vec::new();
    for (k, l) in lines[li.min(lines.len())..].iter().enumerate() { if k > 0 { s.push(10); } s.extend_from_slice(l); }
    let n = s.len();
    let mut doc = Doc { version, recs: Vec::new(), toks: Vec::new(), strs: Strs::new(), binary: false, by_no: HashMap::new() };
    let mut cur: Option<(u32, Vec<Tok>)> = None;
    let mut pending: Option<f64> = None;
    let mut idx = 0.0f64;
    let ws = |c: u16| c == 32 || c == 10 || c == 13 || c == 9;
    let mut i = 0usize;
    while i < n {
        let c = s[i];
        if ws(c) { i += 1; continue; }
        if c == 35 {   // '#'
            if let Some((ty, toks)) = cur.take() {
                let no = pending.unwrap_or(idx);
                let t0 = doc.toks.len();
                doc.toks.extend_from_slice(&toks);
                let rec = Rec { ty, b: base_of(&doc.strs.v[ty as usize]), no, t0, t1: doc.toks.len() };
                let k = key(no).unwrap();   // no は NaN にならない
                match doc.by_no.get(&k) {
                    Some(&at) => doc.recs[at] = rec,   // Map.set: 同じ番号は前の場所のまま置き換える
                    None => { doc.by_no.insert(k, doc.recs.len()); doc.recs.push(rec); }
                }
                idx = no + 1.0;
            }
            pending = None;
            i += 1;
            if doc.recs.len() as f64 > max_recs { return Err(4); }
            continue;
        }
        if c == 36 {   // '$'
            let mut j = i + 1;
            while j < n && (s[j] == b'-' as u16 || is_digit(s[j])) { j += 1; }
            if let Some((_, toks)) = cur.as_mut() { toks.push(Tok::P(parse_int(&s[i + 1..j]))); }
            i = j;
            continue;
        }
        if c == 64 {   // '@' 長さ付きの文字
            let mut j = i + 1;
            while j < n && is_digit(s[j]) { j += 1; }
            let mut len = parse_int(&s[i + 1..j]);
            if !(len != 0.0 && !len.is_nan()) { len = 0.0; }   // || 0
            let st = j + 1;
            // slice(st, st + len) は範囲に丸める。i = st + len が n を越えたら終わり
            let end = if len >= (n as f64) - (st as f64) { n } else { st + len as usize };
            if let Some((_, toks)) = cur.as_mut() {
                let a = st.min(n);
                let id = doc.strs.id(&s[a..end.max(a)]);
                toks.push(Tok::S(id));
            }
            if len >= (n as f64) - (st as f64) { break; }
            i = st + len as usize;
            continue;
        }
        let mut j = i;
        while j < n && !ws(s[j]) && s[j] != 35 { j += 1; }
        let w = &s[i..j];
        i = j;
        match cur.as_mut() {
            None => {
                if is_neg_int(w) { pending = Some(-parse_int(w)); continue; }
                if is_end(w) { break; }
                cur = Some((doc.strs.id(w), Vec::new()));
            }
            Some((_, toks)) => {
                if is_number(w) { toks.push(Tok::N(digits_f64_any(w))); } else { let id = doc.strs.id(w); toks.push(Tok::I(id)); }
            }
        }
    }
    Ok(Some(doc))
}
/// parseFloat (is_number に合う字だけ)
fn digits_f64_any(w: &[u16]) -> f64 {
    let s: String = w.iter().map(|&c| c as u8 as char).collect();
    s.parse::<f64>().unwrap_or(f64::NAN)
}

// ---------------------------------------------------------------------------------------------------------------
/// SAB (バイナリ) を読む。札 (1 バイト) の後に値が続く
fn parse_sab(u: &[u8], max_recs: f64) -> Result<Option<Doc>, u32> {
    let mut doc = Doc { version: 0.0, recs: Vec::new(), toks: Vec::new(), strs: Strs::new(), binary: true, by_no: HashMap::new() };
    let mut pos: usize = 15;
    let len = u.len();
    macro_rules! need { ($k:expr) => { if (pos as u64) + ($k as u64) > len as u64 { return Err(2); } }; }
    macro_rules! u32v { () => {{ need!(4); let v = u32::from_le_bytes(u[pos..pos + 4].try_into().unwrap()); pos += 4; v }}; }
    doc.version = u32v!() as f64;
    u32v!(); u32v!(); u32v!();
    let mut head: Vec<Tok> = Vec::new();
    for _ in 0..3 { sab_tok(u, &mut pos, &mut head, &mut doc.strs)?; }
    while pos < len && u[pos] == 0x06 { sab_tok(u, &mut pos, &mut head, &mut doc.strs)?; }
    let mut rt: Vec<Tok> = Vec::new();
    while pos < len {
        // 型の名前: 0x0E の前置き (straight- など) が続き、0x0D で終わる
        let mut parts: Vec<&[u8]> = Vec::new();
        loop {
            need!(1);
            let t = u[pos];
            if t != 0x0d && t != 0x0e { break; }
            pos += 1;
            need!(1);
            let l = u[pos] as usize;
            pos += 1;
            need!(l);
            parts.push(&u[pos..pos + l]);
            pos += l;
            if t == 0x0d { break; }
        }
        if parts.is_empty() { break; }
        let mut ty: Vec<u16> = Vec::new();
        for (k, p) in parts.iter().enumerate() { if k > 0 { ty.push(b'-' as u16); } ty.extend(p.iter().map(|&c| c as u16)); }
        if ty.len() >= 3 && ty[0] == b'E' as u16 && ty[1] == b'n' as u16 && ty[2] == b'd' as u16 { break; }   // /^End(-of)?(-ACIS|-ASM)?/
        let tid = doc.strs.id(&ty);
        rt.clear();
        while sab_tok(u, &mut pos, &mut rt, &mut doc.strs)? {}
        let t0 = doc.toks.len();
        doc.toks.extend_from_slice(&rt);
        let no = doc.recs.len() as f64;
        doc.recs.push(Rec { ty: tid, b: base_of(&ty), no, t0, t1: doc.toks.len() });
        if doc.recs.len() as f64 > max_recs { return Err(4); }
    }
    Ok(Some(doc))
}

/// SAB の値を 1 つ読む。記録の終わりは false
fn sab_tok(u: &[u8], pos: &mut usize, out: &mut Vec<Tok>, strs: &mut Strs) -> Result<bool, u32> {
    let len = u.len() as u64;
    let need = |p: usize, k: u64| -> Result<(), u32> { if (p as u64) + k > len { Err(2) } else { Ok(()) } };
    need(*pos, 1)?;
    let t = u[*pos];
    *pos += 1;
    let p = *pos;
    let i32at = |p: usize| i32::from_le_bytes(u[p..p + 4].try_into().unwrap());
    let f64at = |p: usize| f64::from_le_bytes(u[p..p + 8].try_into().unwrap());
    match t {
        0x02 => { need(p, 1)?; out.push(Tok::N(u[p] as i8 as f64)); *pos += 1; }
        0x03 => { need(p, 2)?; out.push(Tok::N(i16::from_le_bytes([u[p], u[p + 1]]) as f64)); *pos += 2; }
        0x04 | 0x15 => { need(p, 4)?; out.push(Tok::N(i32at(p) as f64)); *pos += 4; }
        0x05 => { need(p, 4)?; out.push(Tok::N(f32::from_le_bytes(u[p..p + 4].try_into().unwrap()) as f64)); *pos += 4; }
        0x06 => { need(p, 8)?; out.push(Tok::N(f64at(p))); *pos += 8; }
        0x07 | 0x08 | 0x09 | 0x12 | 0x0d | 0x0e => {
            let l: u64 = match t {
                0x08 => { need(p, 2)?; *pos += 2; u16::from_le_bytes([u[p], u[p + 1]]) as u64 }
                0x09 | 0x12 => { need(p, 4)?; *pos += 4; u32::from_le_bytes(u[p..p + 4].try_into().unwrap()) as u64 }
                _ => { need(p, 1)?; *pos += 1; u[p] as u64 }
            };
            need(*pos, l)?;
            let a = *pos;
            let w: Vec<u16> = u[a..a + l as usize].iter().map(|&c| c as u16).collect();
            let id = strs.id(&w);
            *pos += l as usize;
            out.push(if t == 0x0d || t == 0x0e { Tok::I(id) } else { Tok::S(id) });
        }
        0x0a => out.push(Tok::I(S_F)),
        0x0b => out.push(Tok::I(S_T)),
        0x0c => { need(p, 4)?; out.push(Tok::P(i32at(p) as f64)); *pos += 4; }
        0x0f => out.push(Tok::I(S_LBRACE)),
        0x10 => out.push(Tok::I(S_RBRACE)),
        0x11 => return Ok(false),
        0x13 | 0x14 => { need(p, 24)?; for k in 0..3 { out.push(Tok::N(f64at(p + 8 * k))); } *pos += 24; }
        0x16 => { need(p, 16)?; for k in 0..2 { out.push(Tok::N(f64at(p + 8 * k))); } *pos += 16; }
        0x17 => { need(p, 8)?; out.push(Tok::N(i64::from_le_bytes(u[p..p + 8].try_into().unwrap()) as f64)); *pos += 8; }
        _ => { unsafe { ERR_TAG = t as u32; } return Err(3); }
    }
    Ok(true)
}

// ---------------------------------------------------------------------------------------------------------------
type V3 = [f64; 3];   // 3 次元の点か向き
fn sub(a: V3, b: V3) -> V3 { [a[0] - b[0], a[1] - b[1], a[2] - b[2]] }   // 3 次元ベクトルの差 a−b
fn dot(a: V3, b: V3) -> f64 { a[0] * b[0] + a[1] * b[1] + a[2] * b[2] }   // 3 次元ベクトルの内積
fn cross(a: V3, b: V3) -> V3 { [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]] }   // 3 次元ベクトルの外積
fn len3(a: V3) -> f64 { hypot3(a[0], a[1], a[2]) }   // 3 次元ベクトルの長さ

/// 最後の指す番号より後ろの数 (point・ellipse-curve などの形の値)
fn tail_nums(d: &Doc, r: &Rec) -> Vec<f64> {
    let t = d.toks(r);
    let mut last: isize = -1;
    for (i, x) in t.iter().enumerate() { if let Tok::P(_) = x { last = i as isize; } }
    let mut out = Vec::new();
    for x in &t[(last + 1) as usize..] {
        match *x { Tok::N(v) => out.push(v), Tok::I(s) if s == S_LBRACE || s == S_RBRACE => break, _ => {} }
    }
    out
}

/// 立体の変換 (行ごとの 3×3・移動・倍率)
#[derive(Clone, Copy)]
struct Xf { a: [f64; 9], t: V3, s: f64 }
fn xf_pt(x: Option<&Xf>, p: V3) -> V3 {   // 変換 x (行列・移動・拡大) を点 p にかける (None はそのまま)
    match x {
        None => p,
        Some(x) => { let (a, t, s) = (&x.a, &x.t, x.s);
            [(p[0] * a[0] + p[1] * a[3] + p[2] * a[6]) * s + t[0], (p[0] * a[1] + p[1] * a[4] + p[2] * a[7]) * s + t[1], (p[0] * a[2] + p[1] * a[5] + p[2] * a[8]) * s + t[2]] }
    }
}
fn xf_dir(x: Option<&Xf>, d: V3) -> V3 {   // 変換 x を向き d にかける (移動は含めない)
    match x {
        None => d,
        Some(x) => { let (a, s) = (&x.a, x.s);
            [(d[0] * a[0] + d[1] * a[3] + d[2] * a[6]) * s, (d[0] * a[1] + d[1] * a[4] + d[2] * a[7]) * s, (d[0] * a[2] + d[1] * a[5] + d[2] * a[8]) * s] }
    }
}
/// JSON.stringify で比べたときに同じか (有限でない数は null、-0 は 0)
fn json_num_eq(a: f64, b: f64) -> bool { if !a.is_finite() || !b.is_finite() { !a.is_finite() && !b.is_finite() } else { a == b } }
fn json_xf_eq(a: Option<&Xf>, b: Option<&Xf>) -> bool {   // 2 つの変換が JSON にしたとき同じか
    match (a, b) {
        (None, None) => true,
        (Some(a), Some(b)) => a.a.iter().zip(b.a.iter()).all(|(x, y)| json_num_eq(*x, *y)) && a.t.iter().zip(b.t.iter()).all(|(x, y)| json_num_eq(*x, *y)) && json_num_eq(a.s, b.s),
        _ => false,
    }
}

/// B スプライン (de Boor)。knots は重なりを広げた列、ctrl は [x,y,z,w]
fn bspline_at(deg: usize, knots: &[f64], ctrl: &[[f64; 4]], t: f64) -> V3 {
    let n = ctrl.len() - 1;
    let mut k = deg;
    while k < n && t >= knots[k + 1] { k += 1; }
    let mut d: Vec<[f64; 4]> = Vec::with_capacity(deg + 1);
    for j in 0..=deg { let c = ctrl[k - deg + j]; d.push([c[0] * c[3], c[1] * c[3], c[2] * c[3], c[3]]); }
    for r in 1..=deg {
        let mut j = deg;
        while j >= r {
            let i = k - deg + j;
            let den = knots[i + deg - r + 1] - knots[i];
            let a = if den == 0.0 { 0.0 } else { (t - knots[i]) / den };
            for q in 0..4 { d[j][q] = (1.0 - a) * d[j - 1][q] + a * d[j][q]; }
            j -= 1;
        }
    }
    let mut w = d[deg][3];
    if w == 0.0 || w.is_nan() { w = 1.0; }
    [d[deg][0] / w, d[deg][1] / w, d[deg][2] / w]
}

/// intcurve の記録から B スプライン (nubs・nurbs) を読み、点の列にする
fn intcurve_points(d: &Doc, r: &Rec, max_knots: f64, max_ctrl: f64) -> Option<Vec<V3>> {
    let t = d.toks(r);
    let at = t.iter().position(|x| matches!(*x, Tok::I(s) | Tok::S(s) if s == S_NUBS || s == S_NURBS))?;
    let rational = matches!(t[at], Tok::I(S_NURBS) | Tok::S(S_NURBS));
    let attempt = |skip_enum: bool| -> Option<Vec<V3>> {
        let mut i = at + 1;
        let mut num = || -> f64 {
            while i < t.len() && !matches!(t[i], Tok::N(_)) {
                match t[i] { Tok::P(_) => return f64::NAN, Tok::I(s) if s == S_LBRACE || s == S_RBRACE => return f64::NAN, _ => {} }
                i += 1;
            }
            if i < t.len() { let v = if let Tok::N(v) = t[i] { v } else { f64::NAN }; i += 1; v } else { f64::NAN }
        };
        let deg = num();
        if skip_enum { num(); }
        let nk = num();
        if !(is_integer(deg) && (1.0..=25.0).contains(&deg) && is_integer(nk) && nk >= 2.0 && nk <= max_knots) { return None; }
        let deg_u = deg as usize;
        let mut knots: Vec<f64> = Vec::new();
        let mut total = 0usize;
        for _ in 0..nk as usize {
            let kv = num();
            let m = num();
            if !kv.is_finite() || !(is_integer(m) && m >= 1.0 && m <= deg + 1.0) { return None; }
            if let Some(&l) = knots.last() && kv < l { return None; }
            for _ in 0..m as usize { knots.push(kv); }
            total += m as usize;
        }
        let mut full = Vec::with_capacity(knots.len() + 2);
        full.push(knots[0]);
        full.extend_from_slice(&knots);
        full.push(knots[knots.len() - 1]);
        let nc = total as f64 - deg + 1.0;
        if !(nc >= deg + 1.0 && nc <= max_ctrl) { return None; }
        let mut ctrl: Vec<[f64; 4]> = Vec::with_capacity(nc as usize);
        for _ in 0..nc as usize {
            let x = num(); let y = num(); let z = num();
            let w = if rational { num() } else { 1.0 };
            if !(x.is_finite() && y.is_finite() && z.is_finite() && w.is_finite()) { return None; }
            ctrl.push([x, y, z, w]);
        }
        let t0 = full[deg_u];
        let t1 = full[full.len() - deg_u - 1];
        if !(t1 > t0) { return None; }
        let seg = js_min(4000.0, js_max(16.0, (nk - 1.0) * 12.0));
        let mut out = Vec::with_capacity(seg as usize + 1);
        let mut k = 0.0;
        while k <= seg { out.push(bspline_at(deg_u, &full, &ctrl, t0 + (t1 - t0) * k / seg)); k += 1.0; }
        Some(out)
    };
    let mut j = at + 1;
    while j < t.len() && !matches!(t[j], Tok::N(_)) { j += 1; }
    let named = t[at + 1..(j + 1).min(t.len())].iter().any(|x| matches!(*x, Tok::I(s) if s == S_OPEN || s == S_CLOSED || s == S_PERIODIC));
    let enum_next = j + 1 < t.len() && matches!(t[j + 1], Tok::N(_)) && !named;
    (if enum_next { attempt(true) } else { None }).or_else(|| attempt(false))
}

/// 点の列から、a に近い所から b に近い所までを切り出す
fn cut_between(pts: Vec<V3>, a: V3, b: V3, closed: bool) -> Vec<V3> {
    if closed { return pts; }
    let near = |p: V3| -> usize {
        let mut bi = 0; let mut bd = f64::INFINITY;
        for (i, q) in pts.iter().enumerate() { let dx = q[0] - p[0]; let dy = q[1] - p[1]; let dz = q[2] - p[2]; let d = dx * dx + dy * dy + dz * dz; if d < bd { bd = d; bi = i; } }
        bi
    };
    let i0 = near(a); let i1 = near(b);
    if i0 == i1 { return vec![a, b]; }   // 点の間隔より短い辺は両端を結ぶ (1 点にすると描かれない)
    let mut part: Vec<V3> = if i0 <= i1 { pts[i0..=i1].to_vec() } else { let mut v = pts[i1..=i0].to_vec(); v.reverse(); v };
    part[0] = a;
    let l = part.len() - 1;
    part[l] = b;
    part
}

struct Out { v: Vec<f64>, n: usize }   // 出力 (数の並びと、入れた図形の数)
impl Out {
    fn line(&mut self, a: V3, b: V3) { self.v.extend_from_slice(&[1.0, a[0], a[1], b[0], b[1]]); self.n += 1; }   // 線 (種類 1) を出力に足す
    fn circle(&mut self, x: f64, y: f64, r: f64) { self.v.extend_from_slice(&[2.0, x, y, r]); self.n += 1; }   // 円 (種類 2) を出力に足す
    fn arc(&mut self, x: f64, y: f64, r: f64, s: f64, e: f64) { self.v.extend_from_slice(&[3.0, x, y, r, s, e]); self.n += 1; }   // 円弧 (種類 3、始め s・終わり e) を出力に足す
    fn poly(&mut self, pts: &[V3]) {   // 折れ線 (種類 4) を出力に足す (2 点未満なら足さない)
        if pts.len() < 2 { return; }
        self.v.push(4.0); self.v.push(pts.len() as f64);
        for p in pts { self.v.push(p[0]); self.v.push(p[1]); }
        self.n += 1;
    }
}

/// ACIS の辺を上から見た図形にする。Err(5) は TypeScript が TypeError で止まった所
fn wireframe(d: &Doc, max_edges: f64, max_knots: f64, max_ctrl: f64, out: &mut Out) -> Result<(), u32> {
    let ptr_to = |r: Option<&Rec>, kind: Base| -> f64 {
        if let Some(r) = r { for x in d.toks(r) { if let Tok::P(v) = *x && let Some(q) = d.get(v) && q.b == kind { return v; } } }
        -1.0
    };
    let point_of = |vp: f64| -> Option<V3> {
        let pr = d.get(ptr_to(d.get(vp), Base::Point))?;
        let n = tail_nums(d, pr);
        if n.len() >= 3 { Some([n[n.len() - 3], n[n.len() - 2], n[n.len() - 1]]) } else { None }
    };
    // 立体ごとの変換 (並びの順。番号は記録ごとに 1 つ)
    let mut body_no: HashMap<u64, usize> = HashMap::new();
    let mut xfs: Vec<Option<Xf>> = Vec::new();
    for r in &d.recs {
        if r.b != Base::Body { continue; }
        let tr = d.get(ptr_to(Some(r), Base::Transform));
        let mut xf: Option<Xf> = None;
        if let Some(tr) = tr {
            let n = tail_nums(d, tr);
            let named = d.toks(tr).iter().any(|t| matches!(t, Tok::I(_)));
            if n.len() >= 13 {
                let m = if named { &n[n.len() - 13..] } else { &n[..13] };
                let mut a = [0.0; 9]; a.copy_from_slice(&m[..9]);
                let s = if m[12] == 0.0 || m[12].is_nan() { 1.0 } else { m[12] };
                xf = Some(Xf { a, t: [m[9], m[10], m[11]], s });
            }
        }
        if let Some(k) = key(r.no) { match body_no.get(&k) { Some(&i) => xfs[i] = xf, None => { body_no.insert(k, xfs.len()); xfs.push(xf); } } }
    }
    let first: Option<&Xf> = xfs.first().and_then(|x| x.as_ref());
    let single = xfs.len() <= 1 || xfs.iter().all(|x| json_xf_eq(x.as_ref(), xfs[0].as_ref()));
    let xf_of_body = |p: f64| -> Option<&Xf> { key(p).and_then(|k| body_no.get(&k)).and_then(|&i| xfs[i].as_ref()) };
    let body_xf = |edge: &Rec| -> Option<&Xf> {
        if single { return first; }
        let mut r = d.get(ptr_to(Some(edge), Base::Coedge));
        for kind in [Base::Loop, Base::Face, Base::Shell, Base::Lump, Base::Body] {
            if r.is_none() { break; }
            let p = ptr_to(r, kind);
            if p < 0.0 {
                if kind == Base::Loop { let w = ptr_to(r, Base::Wire); r = d.get(w); continue; }
                break;
            }
            if kind == Base::Body { return xf_of_body(p); }
            r = d.get(p);
        }
        first
    };

    for r in &d.recs {
        if out.n as f64 >= max_edges { break; }
        if r.b != Base::Edge || ends_with(d.ty(r), "coedge") { continue; }
        let t = d.toks(r);
        let (mut sv, mut ev, mut cv) = (-1.0f64, -1.0f64, -1.0f64);
        let mut ci: isize = -1;
        for (i, x) in t.iter().enumerate() {
            let Tok::P(v) = *x else { continue };
            let Some(q) = d.get(v) else { continue; };
            if q.b == Base::Vertex { if sv < 0.0 { sv = v; } else if ev < 0.0 { ev = v; } }
            else if q.b == Base::Curve && cv < 0.0 { cv = v; ci = i as isize; }
        }
        if ev < 0.0 { ev = sv; }
        let mut forward = true;
        if ci >= 0 {
            for i in (ci as usize + 1)..t.len() {
                match t[i] {
                    Tok::I(s) if s == S_FORWARD || s == S_REVERSED || s == S_T || s == S_F => { forward = !(s == S_REVERSED || s == S_F); break; }
                    Tok::N(v) if i == ci as usize + 1 && d.version < 200.0 => { forward = v != 1.0; break; }
                    _ => {}
                }
            }
        }
        let xf = body_xf(r);
        let (a0, b0) = (point_of(sv), point_of(ev));
        let curve = d.get(cv);
        let (Some(a0), Some(b0)) = (a0, b0) else { continue; };
        let a = xf_pt(xf, a0); let b = xf_pt(xf, b0);
        let closed = sv == ev;
        let ct: &[u16] = match curve { Some(c) => d.ty(c), None => &[] };
        if curve.is_none() || eq(ct, "straight-curve") {
            if !closed { out.line(a, b); }
            continue;
        }
        let curve = curve.unwrap();
        if eq(ct, "ellipse-curve") {
            let n = tail_nums(d, curve);
            if n.len() < 10 { continue; }
            let n0: V3 = [n[3], n[4], n[5]]; let mj0: V3 = [n[6], n[7], n[8]]; let ratio = n[9]; let nl = len3(n0);
            if !(len3(mj0) > 0.0) || !(nl > 0.0) || !(ratio > 0.0) { continue; }
            let mi0 = cross([n0[0] / nl, n0[1] / nl, n0[2] / nl], mj0);
            let c = xf_pt(xf, [n[0], n[1], n[2]]); let mj = xf_dir(xf, mj0); let mi = xf_dir(xf, mi0);
            let r2_big = dot(mj, mj); let r2 = dot(mi, mi);
            let ang_of = |p: V3| -> f64 { let dd = sub(p, c); atan2(dot(dd, mi) / (r2 * ratio), dot(dd, mj) / r2_big) };
            let t0 = ang_of(if forward { a } else { b });
            let mut t1 = ang_of(if forward { b } else { a });
            if closed { t1 = t0 + PI * 2.0; } else { while t1 <= t0 + 1e-12 { t1 += PI * 2.0; } }
            let at = |t: f64| -> V3 {
                [c[0] + mj[0] * cos(t) + mi[0] * ratio * sin(t), c[1] + mj[1] * cos(t) + mi[1] * ratio * sin(t), c[2] + mj[2] * cos(t) + mi[2] * ratio * sin(t)]
            };
            let rr = r2_big.sqrt();
            let nz = cross(mj, mi)[2] / (rr * r2.sqrt());
            if ((nz.abs() - 1.0).abs()) < 1e-9 && (ratio - 1.0).abs() < 1e-9 && (r2 - r2_big).abs() < 1e-9 * r2_big {
                if closed { out.circle(c[0], c[1], rr); continue; }
                let p0 = at(t0); let p1 = at(t1);
                let mut s = atan2(p0[1] - c[1], p0[0] - c[0]) * 180.0 / PI;
                let mut e = atan2(p1[1] - c[1], p1[0] - c[0]) * 180.0 / PI;
                if nz < 0.0 { std::mem::swap(&mut s, &mut e); }
                out.arc(c[0], c[1], rr, s, e);
                continue;
            }
            let seg = js_max(8.0, ((t1 - t0) / (PI / 36.0)).ceil());
            let mut pts: Vec<V3> = Vec::new();
            let mut k = 0.0;
            while k <= seg { pts.push(at(t0 + (t1 - t0) * k / seg)); k += 1.0; }
            out.poly(&pts);
            continue;
        }
        let sp = if ends_with(ct, "intcurve-curve") { intcurve_points(d, curve, max_knots, max_ctrl) } else { None };
        match sp {
            Some(sp) if sp.len() >= 2 => {
                let pts: Vec<V3> = sp.into_iter().map(|p| xf_pt(xf, p)).collect();
                out.poly(&cut_between(pts, a, b, closed));
            }
            _ => { if !closed { out.line(a, b); } }
        }
    }
    // 辺の無い面 (輪を持たない球・トーラス) は輪郭の線を描く
    for f in &d.recs {
        if out.n as f64 >= max_edges { break; }
        if f.b != Base::Face || ptr_to(Some(f), Base::Loop) >= 0.0 { continue; }
        let Some(sf) = d.get(ptr_to(Some(f), Base::Surface)) else { continue; };
        let mut xf = first;
        if !single {
            let mut r = Some(f);
            for kind in [Base::Shell, Base::Lump, Base::Body] {
                let q = ptr_to(r, kind);
                if q < 0.0 { break; }
                if kind == Base::Body { xf = xf_of_body(q); break; }
                r = d.get(q);
            }
        }
        let sn = tail_nums(d, sf);
        let st = d.ty(sf);
        for ring in surface_isolines(st, &sn)? {
            let pts: Vec<V3> = ring.into_iter().map(|p| xf_pt(xf, p)).collect();
            out.poly(&pts);
        }
        if ends_with(st, "sphere-surface") && sn.len() >= 4 && sn[3].abs() > 0.0 {
            let c = xf_pt(xf, [sn[0], sn[1], sn[2]]);
            let k = len3(xf_dir(xf, [1.0, 0.0, 0.0]));
            out.circle(c[0], c[1], sn[3].abs() * (if k > 0.0 { k } else { 1.0 }));
        }
    }
    Ok(())
}

/// 球・トーラスの輪郭の線。Err(5) は TypeScript が null の向き (無限大の軸) を読んで TypeError で止まった所
fn surface_isolines(t: &[u16], n: &[f64]) -> Result<Vec<Vec<V3>>, u32> {
    let unit = |v: V3| -> Option<V3> { let l = len3(v); if l > 0.0 { Some([v[0] / l, v[1] / l, v[2] / l]) } else { None } };
    let ring = |c: V3, u: V3, v: V3, r: f64| -> Vec<V3> {
        let mut pts = Vec::with_capacity(73);
        for k in 0..=72 { let tt = k as f64 * PI / 36.0; let a = cos(tt) * r; let b = sin(tt) * r; pts.push([c[0] + u[0] * a + v[0] * b, c[1] + u[1] * a + v[1] * b, c[2] + u[2] * a + v[2] * b]); }
        pts
    };
    let frame = |w: V3, dd: Option<V3>| -> Result<(V3, V3), u32> {
        let mut u = match dd { Some(dd) => unit(sub(dd, [w[0] * dot(dd, w), w[1] * dot(dd, w), w[2] * dot(dd, w)])), None => None };
        if u.is_none() { u = unit(if w[2].abs() < 0.9 { cross(w, [0.0, 0.0, 1.0]) } else { cross(w, [1.0, 0.0, 0.0]) }); }
        let u = u.ok_or(5u32)?;   // TypeScript は null の u で cross を呼び TypeError になる
        Ok((u, cross(w, u)))
    };
    let mut out = Vec::new();
    if ends_with(t, "sphere-surface") && n.len() >= 4 {
        let c: V3 = [n[0], n[1], n[2]]; let r = n[3].abs();
        if !(r > 0.0) { return Ok(out); }
        let w = (if n.len() >= 10 { unit([n[7], n[8], n[9]]) } else { None }).unwrap_or([0.0, 0.0, 1.0]);
        let (u, v) = frame(w, if n.len() >= 7 { Some([n[4], n[5], n[6]]) } else { None })?;
        out.push(ring(c, u, v, r));
        out.push(ring(c, u, w, r));
        out.push(ring(c, v, w, r));
        return Ok(out);
    }
    if ends_with(t, "torus-surface") && n.len() >= 8 {
        let c: V3 = [n[0], n[1], n[2]]; let rr = n[6]; let r = n[7].abs();
        let w = unit([n[3], n[4], n[5]]);
        let w = match w { Some(w) if r > 0.0 && rr.is_finite() => w, _ => return Ok(out) };
        let (u, v) = frame(w, if n.len() >= 11 { Some([n[8], n[9], n[10]]) } else { None })?;
        let off = |k: f64| -> V3 { [c[0] + w[0] * k, c[1] + w[1] * k, c[2] + w[2] * k] };
        for rad in [rr.abs() + r, rr.abs() - r] { if rad > 0.0 { out.push(ring(c, u, v, rad)); } }
        if rr != 0.0 { out.push(ring(off(r), u, v, rr.abs())); out.push(ring(off(-r), u, v, rr.abs())); }
        for k in 0..4 {
            let a = k as f64 * PI / 2.0;
            let dd: V3 = [u[0] * cos(a) + v[0] * sin(a), u[1] * cos(a) + v[1] * sin(a), u[2] * cos(a) + v[2] * sin(a)];
            out.push(ring([c[0] + dd[0] * rr, c[1] + dd[1] * rr, c[2] + dd[2] * rr], dd, w, r));
        }
    }
    Ok(out)
}

/// ACIS を読んで辺を図形の数の並びにする。mode: 0 = SAT の UTF-16 (len は字の数)、1 = SAT のバイト (1 字 1 バイト)、2 = SAB のバイト
#[unsafe(no_mangle)]
pub unsafe extern "C" fn acis_wire(data: *const u8, len: usize, mode: u32, max_recs: f64, max_edges: f64, max_knots: f64, max_ctrl: f64) -> u32 { unsafe {
    let parsed = match mode {
        0 => { let s = if len == 0 { &[][..] } else { std::slice::from_raw_parts(data.cast::<u16>(), len) }; parse_sat(s, max_recs) }
        1 => { let b = crate::bytes(data, len); let s: Vec<u16> = b.iter().map(|&c| c as u16).collect(); parse_sat(&s, max_recs) }
        _ => parse_sab(crate::bytes(data, len), max_recs),
    };
    let doc = match parsed { Ok(Some(d)) => d, Ok(None) => return 1, Err(e) => return e };
    let mut out = Out { v: vec![doc.version, doc.recs.len() as f64], n: 0 };
    if let Err(e) = wireframe(&doc, max_edges, max_knots, max_ctrl, &mut out) { return e; }
    crate::OUT_F64 = out.v;
    0
}}
