//! 【追加 0.11054】寸法のブロック (*D…) を持たない DIMENSION を、寸法スタイルどおりに線・矢印・文字に組み立てる (CAD の共通の後始末)。
//!   0.11053 までの src/cad-engine/common/dim-build.ts の buildDimension・formatDimValue・dimDisplayText の計算をそのまま写した
//!   (凍結した写しは tests/unit/ref/dxf-ts/dim-build.ts)。TypeScript (dim-build.ts) は答えの並びから図形を作るだけ。
//!   組み立て方 (DXF Reference の DIMENSION・DIMSTYLE と ezdxf の矢印の向き) の説明は dim-build.ts の頭の注釈。
//!   三角関数・hypot は JS の Math を呼ぶ (acis.rs の部品) ので、答えは前の TypeScript と同じ数になる。
//!
//! 入力 (f64): 下の I_… の並び。文字 (UTF-16 の並び) は 上書きの文字・DIMPOST・DIMBLK・DIMBLK1・DIMBLK2 をつないで渡し、長さは I_LEN から
//!   (−1 は無し)。結果は OUT_F64 に図形の記録を順に、描く字は RESULT に UTF-16 (LE) で:
//!   [1, 属性 (0 寸法線・1 延長線), 点, 点] 線 / [2, 点 × 24] 塗った丸 / [3, 矢印 (0・1), 点, 倍率, 回転] 矢印のブロックの挿入 /
//!   [4, 先, a, b] 塗った三角 / [5, 点, 高さ, 向き] 文字 (MTEXT) / [6, 中心, 半径, 始め, 終わり] 円弧。点は [id, x, y] (P の注釈)
use crate::cad::common::acis::{atan2, cos, hypot2, js_max, js_min, sin};
use crate::cad::dxf::tables::to_i32;
use crate::base::jsutil::{js_num_push, js_to_fixed, js_to_fixed_push};

const EPS: f64 = 1e-9;
const PI: f64 = std::f64::consts::PI;
const TAN15: f64 = 0.2679491924311227;   // Math.tan(Math.PI / 12) (V8)

/// 点。id は JS の物の見分け (前の TypeScript は同じ Point2D を幾つもの図形に渡した所がある。答えの並びに id を付け、同じ id は同じ物にする)。
///   1〜6 は入力の 10・11・13・14・15・16 の点、7 から先は計算で作った点 (作るごとに新しい id、写しは同じ id)
#[derive(Clone, Copy)]
struct P { x: f64, y: f64, id: f64 }
static mut NEXT_ID: f64 = 7.0;
fn p(x: f64, y: f64) -> P { unsafe { let id = NEXT_ID; NEXT_ID += 1.0; P { x, y, id } } }   // 通し番号つきの点を作る
fn put(o: &mut Vec<f64>, q: P) { o.push(q.id); o.push(q.x); o.push(q.y); }   // 点の番号と座標を出力に足す
fn sub(a: P, b: P) -> P { p(a.x - b.x, a.y - b.y) }   // 点の差 a−b
fn add(a: P, b: P) -> P { p(a.x + b.x, a.y + b.y) }   // 点の和 a+b
fn mul(a: P, k: f64) -> P { p(a.x * k, a.y * k) }   // 点を k 倍する
fn len(a: P) -> f64 { hypot2(a.x, a.y) }   // ベクトルの長さ
fn dot(a: P, b: P) -> f64 { a.x * b.x + a.y * b.y }   // ベクトルの内積
fn unit(a: P) -> P { let l = len(a); if l > EPS { mul(a, 1.0 / l) } else { p(1.0, 0.0) } }   // 単位ベクトルにする (長さ 0 なら (1, 0))
fn ok(a: P) -> bool { a.x.is_finite() && a.y.is_finite() }   // 座標が有限か

/// 寸法スタイルの値 (DimStyleVars。無いものは NaN か None)
struct Vars { lfac: f64, rnd: f64, dec: f64, adec: f64, zin: f64, azin: f64, dsep: f64, post: Vec<u16> }

fn find(s: &[u16], pat: &[u16]) -> Option<usize> { if pat.is_empty() { return Some(0); } s.windows(pat.len()).position(|w| w == pat) }   // 並び pat が最初に現れる位置 (空なら 0)
/// s.split(pat).join(rep) (pat は空でない)
fn split_join(s: &[u16], pat: &[u16], rep: &[u16]) -> Vec<u16> {
    let mut o = Vec::with_capacity(s.len());
    let mut i = 0;
    while i < s.len() {
        if s[i..].starts_with(pat) { o.extend_from_slice(rep); i += pat.len(); } else { o.push(s[i]); i += 1; }
    }
    o
}
fn u16s(s: &str) -> Vec<u16> { s.encode_utf16().collect() }   // 文字列を UTF-16 の列に
/// Math.round
fn js_round(x: f64) -> f64 { if !x.is_finite() { return x; } let r = x.floor(); let v = if x - r >= 0.5 { r + 1.0 } else { r }; if v == 0.0 && x < 0.0 { -0.0 } else { v } }

/// 値を寸法スタイルどおりの字にする (formatDimValue)
fn format_value(v: f64, vars: &Vars, angular: bool) -> Vec<u16> {
    if !v.is_finite() { return Vec::new(); }
    let mut x = if angular { v } else { v * (if vars.lfac != 0.0 && !vars.lfac.is_nan() { vars.lfac.abs() } else { 1.0 }) };
    if !angular && vars.rnd != 0.0 && !vars.rnd.is_nan() && vars.rnd > 0.0 { x = js_round(x / vars.rnd) * vars.rnd; }
    let dec_v = if angular { vars.adec } else { vars.dec };
    let mut s: String;
    if !(0.0..=8.0).contains(&dec_v) {
        let r = js_round(x);
        if (x - r).abs() < 1e-9 { s = String::new(); js_num_push(&mut s, r); }
        else { s = js_to_fixed(x, 4); trim_zeros(&mut s); if s.ends_with('.') { s.pop(); } }
    } else {
        s = js_to_fixed(x, dec_v.trunc() as usize);
        let zin = to_i32(if angular { vars.azin } else { vars.zin });
        let trail = if angular { zin & 2 != 0 } else { zin & 8 != 0 };
        let lead = if angular { zin & 1 != 0 } else { zin & 4 != 0 };
        if trail && s.contains('.') { trim_zeros(&mut s); if s.ends_with('.') { s.pop(); } }
        if lead {
            if s.starts_with("-0.") { s.replace_range(1..2, ""); } else if s.starts_with("0.") { s.remove(0); }
        }
    }
    if s == "-0" { s = "0".into(); }
    let mut u = u16s(&s);
    if vars.dsep != 0.0 && !vars.dsep.is_nan() && vars.dsep != 46.0 && vars.dsep > 32.0 {
        let ch = (to_i32(vars.dsep) as u32 & 0xffff) as u16;
        if let Some(i) = u.iter().position(|&c| c == b'.' as u16) { u[i] = ch; }
    }
    if angular { u.extend_from_slice(&u16s("%%d")); return u; }
    let post = &vars.post;
    if !post.is_empty() {
        let lt = u16s("<>");
        return if find(post, &lt).is_some() { split_join(post, &lt, &u) } else { let mut o = u; o.extend_from_slice(post); o };
    }
    u
}
fn trim_zeros(s: &mut String) { while s.ends_with('0') { s.pop(); } }   // 終わりの 0 を除く
/// 上書きの文字と値から描く字 (dimDisplayText)。空白 1 つは字なし
fn display_text(text: &[u16], value: Vec<u16>) -> Vec<u16> {
    if text == [b' ' as u16] { return Vec::new(); }
    let lt = u16s("<>");
    if text.is_empty() || text == lt.as_slice() { return value; }
    if find(text, &lt).is_some() { split_join(text, &lt, &value) } else { text.to_vec() }
}
fn is_alpha(c: u16) -> bool { (c >= b'A' as u16 && c <= b'Z' as u16) || (c >= b'a' as u16 && c <= b'z' as u16) }   // 英字か
/// 字の幅のおおよそ (全角は高さ、半角は高さの 0.6。書式の \…; ・{}・%%字 は 1 字と数える) (textWidth)
fn text_width(s: &[u16], h: f64) -> f64 {
    let (bs, semi, pct) = (b'\\' as u16, b';' as u16, b'%' as u16);
    let mut w = 0.0;
    let mut i = 0;
    while i < s.len() {
        let c = s[i];
        // \字…; (間に ; と \ は無い)
        if c == bs && i + 1 < s.len() && is_alpha(s[i + 1]) {
            let mut j = i + 2;
            while j < s.len() && s[j] != semi && s[j] != bs { j += 1; }
            if j < s.len() && s[j] == semi { w += 0.6; i = j + 1; continue; }
        }
        if c == b'{' as u16 || c == b'}' as u16 { w += 0.6; i += 1; continue; }
        if c == pct && i + 2 < s.len() && s[i + 1] == pct && is_alpha(s[i + 2]) { w += 0.6; i += 3; continue; }
        let mut cp = c as u32;
        let mut n = 1;
        if (0xd800..0xdc00).contains(&c) && i + 1 < s.len() && (0xdc00..0xe000).contains(&s[i + 1]) { cp = 0x10000 + ((c as u32 - 0xd800) << 10) + (s[i + 1] as u32 - 0xdc00); n = 2; }
        w += if cp >= 0x2e80 && !(0xff61..=0xff9f).contains(&cp) { 1.0 } else { 0.6 };
        i += n;
    }
    w * h
}
/// name.toUpperCase().replace(/^_/, '')
fn arrow_key(name: &[u16]) -> String {
    let s: String = char::decode_utf16(name.iter().copied()).map(|r| match r { Ok(c) => c.to_uppercase().collect::<String>(), Err(_) => "\u{fffd}".into() }).collect();
    s.strip_prefix('_').map(|t| t.to_string()).unwrap_or(s)
}
/// /^_?(CLOSEDFILLED|CLOSED|CLOSEDBLANK)$/i (u の無い i は ASCII の字だけが大文字小文字を同じとみなす)
fn is_closed_name(name: &[u16]) -> bool {
    let t = if name.first() == Some(&(b'_' as u16)) { &name[1..] } else { name };
    ["CLOSEDFILLED", "CLOSED", "CLOSEDBLANK"].iter().any(|k| t.len() == k.len() && t.iter().zip(k.bytes()).all(|(&c, b)| c < 128 && (c as u8).eq_ignore_ascii_case(&b)))
}

// 入力の並び
const I_TYPE: usize = 0; const I_P10: usize = 1; const I_P11: usize = 3; const I_P13: usize = 5; const I_P14: usize = 7; const I_P15: usize = 9; const I_P16: usize = 11;
const I_ROT50: usize = 13; const I_ROT53: usize = 14; const I_MEAS: usize = 15;
const I_TXT: usize = 16; const I_SCALE: usize = 17; const I_GAP: usize = 18; const I_ASZ: usize = 19; const I_HAS_EXO: usize = 20; const I_EXO: usize = 21;
const I_HAS_EXE: usize = 22; const I_EXE: usize = 23; const I_DLE: usize = 24; const I_TSZ: usize = 25; const I_LFAC: usize = 26; const I_RND: usize = 27;
const I_DEC: usize = 28; const I_ADEC: usize = 29; const I_ZIN: usize = 30; const I_AZIN: usize = 31; const I_DSEP: usize = 32; const I_SAH: usize = 33;
const I_SE1: usize = 34; const I_SE2: usize = 35; const I_SD1: usize = 36; const I_SD2: usize = 37; const I_TAD: usize = 38; const I_BLK_OK: usize = 39;
const I_LEN: usize = 41;   // 文字 5 つの長さ (上書きの文字・DIMPOST・DIMBLK・DIMBLK1・DIMBLK2)
const I_N: usize = 46;

fn truthy(v: f64) -> bool { v != 0.0 && !v.is_nan() }   // JS の真偽 (0・NaN は偽)
fn or0(v: f64) -> f64 { if truthy(v) { v } else { 0.0 } }   // 0 や NaN を 0 にそろえる

struct B<'a> { o: &'a mut Vec<f64> }   // 寸法の図形を数の並びに足す道具
impl B<'_> {
    fn line(&mut self, a: P, b: P, pr: f64) { if ok(a) && ok(b) && len(sub(a, b)) > EPS { self.o.push(1.0); self.o.push(pr); put(self.o, a); put(self.o, b); } }   // 線分 (種類 1) を出力に足す (どちらかの点が不正、または長さ 0 なら足さない)
}

/// 寸法を組み立てる (buildDimension)。d は I_… の並び、t は文字 (UTF-16)。描く字を返す (文字の記録が無ければ空)
fn build(d: &[f64], t: &[u16], o: &mut Vec<f64>) -> Vec<u16> {
    let mut strs: Vec<Option<&[u16]>> = Vec::new();
    let mut at = 0usize;
    for k in 0..5 {
        let n = d[I_LEN + k];
        if n < 0.0 { strs.push(None); } else { let n = n as usize; strs.push(Some(&t[at..at + n])); at += n; }
    }
    let text = strs[0].unwrap_or(&[]);
    let vars = Vars { lfac: d[I_LFAC], rnd: d[I_RND], dec: d[I_DEC], adec: d[I_ADEC], zin: or0(d[I_ZIN]), azin: or0(d[I_AZIN]), dsep: d[I_DSEP], post: strs[1].unwrap_or(&[]).to_vec() };
    unsafe { NEXT_ID = 7.0; }
    let pt = |i: usize| P { x: d[i], y: d[i + 1], id: ((i - I_P10) / 2 + 1) as f64 };
    let sc = if d[I_SCALE] > 0.0 { d[I_SCALE] } else { 1.0 };
    let h = (if d[I_TXT] > 0.0 { d[I_TXT] } else { 2.5 }) * sc;
    let asz = (if d[I_ASZ] >= 0.0 { d[I_ASZ] } else { 2.5 }) * sc;
    let tsz = or0(d[I_TSZ]) * sc;
    let gap = or0(d[I_GAP]).abs() * sc;
    let exo = (if d[I_HAS_EXO] != 0.0 { d[I_EXO] } else { 0.625 }) * sc;
    let exe = (if d[I_HAS_EXE] != 0.0 { d[I_EXE] } else { 1.25 }) * sc;
    let dle = or0(d[I_DLE]) * sc;
    let sah = truthy(d[I_SAH]);
    let (se1, se2, sd1, sd2) = (truthy(d[I_SE1]), truthy(d[I_SE2]), truthy(d[I_SD1]), truthy(d[I_SD2]));
    let rot53 = or0(d[I_ROT53]);
    let mut b = B { o };
    // 矢印 i のブロックの名前と、そのブロックがあるか
    let blk_of = |i: usize| -> &[u16] { let s = if sah { strs[3 + i] } else { strs[2] }; s.unwrap_or(&[]) };
    let arrow = |b: &mut B, tip: P, dir: P, i: usize| {
        if !(asz > 0.0) && !(tsz > 0.0) { return; }
        let name = blk_of(i);
        let key = arrow_key(name);
        let nrm = p(-dir.y, dir.x);
        if tsz > 0.0 || key == "ARCHTICK" || key == "OBLIQUE" || key == "INTEGRAL" {
            let s = (if tsz > 0.0 { tsz } else { asz }) / 2.0;
            let dd = mul(add(dir, nrm), s);
            b.line(sub(tip, dd), add(tip, dd), 0.0);
            return;
        }
        if key == "NONE" { return; }
        let back = sub(tip, mul(dir, asz));
        if key == "OPEN" || key == "OPEN30" || key == "OPEN90" {
            let w = if key == "OPEN90" { asz } else if key == "OPEN30" { asz * TAN15 } else { asz / 6.0 };
            b.line(tip, add(back, mul(nrm, w)), 0.0);
            b.line(tip, sub(back, mul(nrm, w)), 0.0);
            return;
        }
        if ["DOT", "DOTSMALL", "DOTBLANK", "ORIGIN", "ORIGIN2", "SMALL"].contains(&key.as_str()) {
            let r = if key == "DOTSMALL" || key == "SMALL" { asz / 8.0 } else { asz / 4.0 };
            let ring: Vec<P> = (0..24).map(|k| add(tip, p(r * cos(k as f64 * PI / 12.0), r * sin(k as f64 * PI / 12.0)))).collect();
            if key == "DOTBLANK" || key == "ORIGIN" || key == "ORIGIN2" { for k in 0..24 { b.line(ring[k], ring[(k + 1) % 24], 0.0); } return; }
            b.o.push(2.0);
            for q in &ring { put(b.o, *q); }
            return;
        }
        if !name.is_empty() && !is_closed_name(name) && d[I_BLK_OK + i] != 0.0 {
            b.o.push(3.0); b.o.push(i as f64); put(b.o, tip); b.o.push(asz); b.o.push(atan2(dir.y, dir.x) * 180.0 / PI);
            return;
        }
        let a = add(back, mul(nrm, asz / 6.0));
        let c = sub(back, mul(nrm, asz / 6.0));
        if key == "CLOSED" || key == "CLOSEDBLANK" { b.line(tip, a, 0.0); b.line(a, c, 0.0); b.line(c, tip, 0.0); return; }
        b.o.push(4.0); put(b.o, tip); put(b.o, a); put(b.o, c);
    };
    // 文字 (11 の点が真ん中)。ang は度
    let text_at = |b: &mut B, s: &Vec<u16>, at: P, ang: f64| {
        if s.is_empty() || !ok(at) { return; }
        let mut a = ((ang % 360.0) + 360.0) % 360.0;
        if a > 90.0 + 1e-6 && a <= 270.0 + 1e-6 { a -= 180.0; }
        b.o.push(5.0); put(b.o, at); b.o.push(h); b.o.push(a + rot53);
    };
    let kind = to_i32(d[I_TYPE]) & 7;
    let (p10, p11, p13, p14, p15, p16) = (pt(I_P10), pt(I_P11), pt(I_P13), pt(I_P14), pt(I_P15), pt(I_P16));
    let meas_in = d[I_MEAS];
    if kind == 0 || kind == 1 {
        let (p1, p2) = (p13, p14);
        if !ok(p1) || !ok(p2) { return Vec::new(); }
        let r50 = d[I_ROT50] * PI / 180.0;
        let dir = if kind == 1 { unit(sub(p2, p1)) } else { p(cos(r50), sin(r50)) };
        let d1 = add(p10, mul(dir, dot(sub(p1, p10), dir)));
        let d2 = add(p10, mul(dir, dot(sub(p2, p10), dir)));
        let span = len(sub(d2, d1));
        let meas = if meas_in.is_finite() && meas_in >= 0.0 { meas_in } else { span };
        let s = display_text(text, format_value(meas, &vars, false));
        let ext = |b: &mut B, base: P, dp: P, sup: bool| {
            if sup { return; }
            let v = sub(dp, base);
            if len(v) < EPS { return; }
            let u = unit(v);
            b.line(add(base, mul(u, exo)), add(dp, mul(u, exe)), 1.0);
        };
        ext(&mut b, p1, d1, se1);
        ext(&mut b, p2, d2, se2);
        let u = if span > EPS { unit(sub(d2, d1)) } else { dir };
        let inside = span >= 2.0 * asz + EPS;
        let tm = if ok(p11) { p11 } else { add(mul(add(d1, d2), 0.5), mul(p(-u.y, u.x), if truthy(d[I_TAD]) { h * 0.5 + gap } else { 0.0 })) };
        let a0 = sub(d1, mul(u, dle));
        let b0 = add(d2, mul(u, dle));
        let along = dot(sub(tm, d1), u);
        let off = dot(sub(tm, d1), p(-u.y, u.x)).abs();
        let half = if !s.is_empty() { text_width(&s, h) / 2.0 + gap } else { 0.0 };
        if span > EPS {
            if !s.is_empty() && off < h * 0.5 && along - half > 0.0 && along + half < span {
                if !sd1 { b.line(a0, add(d1, mul(u, along - half)), 0.0); }
                if !sd2 { b.line(add(d1, mul(u, along + half)), b0, 0.0); }
            } else if !sd1 && !sd2 { b.line(a0, b0, 0.0); }
            else if !sd1 { b.line(a0, mul(add(d1, d2), 0.5), 0.0); }
            else if !sd2 { b.line(mul(add(d1, d2), 0.5), b0, 0.0); }
            if !inside {
                b.line(d1, sub(d1, mul(u, asz * 2.0)), 0.0);
                b.line(d2, add(d2, mul(u, asz * 2.0)), 0.0);
            }
            arrow(&mut b, d1, if inside { mul(u, -1.0) } else { u }, 0);
            arrow(&mut b, d2, if inside { u } else { mul(u, -1.0) }, 1);
        }
        text_at(&mut b, &s, tm, atan2(u.y, u.x) * 180.0 / PI);
        return s;
    }
    if kind == 3 || kind == 4 {
        let far = p15;
        if !ok(far) { return Vec::new(); }
        let c = if kind == 4 { p10 } else { mul(add(p10, far), 0.5) };
        let r = len(sub(far, c));
        let meas = if meas_in.is_finite() && meas_in >= 0.0 { meas_in } else if kind == 3 { 2.0 * r } else { r };
        let mut v = u16s(if kind == 3 { "%%c" } else { "R" });
        v.extend(format_value(meas, &vars, false));
        let s = display_text(text, v);
        let u = unit(sub(far, c));
        let tm = if ok(p11) { p11 } else { add(far, mul(u, h)) };
        let t_out = len(sub(tm, c)) > r + EPS;
        if kind == 3 {
            let near = p10;
            b.line(near, far, 0.0);
            if t_out { b.line(far, tm, 0.0); }
            arrow(&mut b, far, u, 1);
            arrow(&mut b, near, mul(u, -1.0), 0);
        } else {
            b.line(c, far, 0.0);
            if t_out { b.line(far, tm, 0.0); }
            arrow(&mut b, far, u, 1);
        }
        text_at(&mut b, &s, tm, if t_out { 0.0 } else { atan2(u.y, u.x) * 180.0 / PI });
        return s;
    }
    if kind == 2 || kind == 5 {
        let (v, e1, e2, arc_pt);
        if kind == 5 { v = p15; e1 = p13; e2 = p14; arc_pt = p10; }
        else {
            let (a1, a2, b1, b2) = (p13, p14, p10, p15);
            if !ok(a1) || !ok(a2) || !ok(b1) || !ok(b2) { return Vec::new(); }
            let da = sub(a2, a1);
            let db = sub(b2, b1);
            let den = da.x * db.y - da.y * db.x;
            if den.abs() < EPS { return Vec::new(); }
            let t = ((b1.x - a1.x) * db.y - (b1.y - a1.y) * db.x) / den;
            v = add(a1, mul(da, t));
            e1 = if len(sub(a2, v)) > len(sub(a1, v)) { a2 } else { a1 };
            e2 = if len(sub(b2, v)) > len(sub(b1, v)) { b2 } else { b1 };
            arc_pt = p16;
        }
        if !ok(v) || !ok(e1) || !ok(e2) { return Vec::new(); }
        let r = if ok(arc_pt) { len(sub(arc_pt, v)) } else { js_min(len(sub(e1, v)), len(sub(e2, v))) };
        if !(r > EPS) { return Vec::new(); }
        let ang = |q: P| atan2(q.y - v.y, q.x - v.x);
        let (mut s1, mut s2) = (ang(e1), ang(e2));
        let norm = |x: f64| ((x % (2.0 * PI)) + 2.0 * PI) % (2.0 * PI);
        if ok(arc_pt) {
            let t = norm(ang(arc_pt) - s1);
            let sw = norm(s2 - s1);
            if t > sw { std::mem::swap(&mut s1, &mut s2); }
        } else if norm(s2 - s1) > PI { std::mem::swap(&mut s1, &mut s2); }
        let sweep = norm(s2 - s1);
        let meas = if meas_in.is_finite() && meas_in > 0.0 && meas_in < 2.0 * PI + EPS { meas_in } else { sweep };
        let s = display_text(text, format_value(meas * 180.0 / PI, &vars, true));
        b.o.push(6.0); put(b.o, v); b.o.extend_from_slice(&[r, s1 * 180.0 / PI, s2 * 180.0 / PI]);
        let on = |a: f64| add(v, p(r * cos(a), r * sin(a)));
        for (e, a, sup) in [(e1, s1, se1), (e2, s2, se2)] {
            if sup { continue; }
            let de = len(sub(e, v));
            let u = p(cos(a), sin(a));
            if de < r - EPS { b.line(add(v, mul(u, de + exo)), add(v, mul(u, r + exe)), 1.0); }
            else if de > r + EPS { b.line(add(v, mul(u, de - exo)), add(v, mul(u, js_max(0.0, r - exe))), 1.0); }
        }
        let inside = sweep * r >= 2.0 * asz;
        let tan = |a: f64, sgn: f64| p(-sin(a) * sgn, cos(a) * sgn);
        arrow(&mut b, on(s1), if inside { tan(s1, -1.0) } else { tan(s1, 1.0) }, 0);
        arrow(&mut b, on(s2), if inside { tan(s2, 1.0) } else { tan(s2, -1.0) }, 1);
        let mid = s1 + sweep / 2.0;
        let tm = if ok(p11) { p11 } else { on(mid) };
        text_at(&mut b, &s, tm, if ok(p11) { 0.0 } else { mid * 180.0 / PI - 90.0 });
        return s;
    }
    if kind == 6 {
        let (f, l) = (p13, p14);
        if !ok(f) || !ok(l) { return Vec::new(); }
        let x_type = to_i32(d[I_TYPE]) & 64 != 0;
        let meas = if meas_in.is_finite() { meas_in } else if x_type { (f.x - p10.x).abs() } else { (f.y - p10.y).abs() };
        let s = display_text(text, format_value(meas, &vars, false));
        let v = sub(l, f);
        let sg = |x: f64| if x > 0.0 { 1.0 } else if x < 0.0 { -1.0 } else { 1.0 };   // Math.sign(x) || 1
        let u0 = if x_type { p(0.0, sg(v.y)) } else { p(sg(v.x), 0.0) };
        let start = add(f, mul(u0, exo));
        b.line(start, l, 1.0);
        let tm = if ok(p11) { p11 } else { add(l, mul(u0, text_width(&s, h) / 2.0 + gap)) };
        text_at(&mut b, &s, tm, if x_type { 90.0 } else { 0.0 });
        return s;
    }
    Vec::new()
}

/// 【追加 0.11054】寸法を組み立てる。ptr は f64 の並び (I_N 個)、tp は文字 (UTF-16 の並び、tn 個)。結果は OUT_F64 と RESULT (描く字)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn cad_dim_build(ptr: *const f64, n: usize, tp: *const u16, tn: usize) { unsafe {
    let d = if n == 0 { &[][..] } else { std::slice::from_raw_parts(ptr, n) };
    let t = if tn == 0 { &[][..] } else { std::slice::from_raw_parts(tp, tn) };
    let o = &mut *(&raw mut crate::OUT_F64);
    o.clear();
    if d.len() < I_N { crate::set_result(Vec::new()); return; }
    let s = build(d, t, o);
    crate::set_result(s.iter().flat_map(|c| c.to_le_bytes()).collect());
}}

// ================================================================================================
// 【追加 0.11182】寸法のブロックを展開して足した文字の重なりを消す所の計算 (post-process.ts の deduplicateDimensionTexts と
//   areNumericNearDuplicates)。0.11181 までの TypeScript は tests/unit/ref/post-process-ts.ts
fn ws16(c: u16) -> bool { char::from_u32(c as u32).is_some_and(crate::base::jsutil::js_ws) }
/// 2 つの文字が、差が 1% 未満の同じ寸法の数か (括弧 ()（） と桁区切りのカンマを除いた全体が数のときだけ)
fn numeric_near(a: &[u16], b: &[u16]) -> bool {
    fn clean(s: &[u16]) -> Option<f64> {   // カッコを除いた文字を数にする (読めなければ None)
        let t: Vec<u16> = s.iter().copied().filter(|&c| !matches!(c, 0x28 | 0x29 | 0xFF08 | 0xFF09)).collect();
        let (mut i, mut j) = (0, t.len());
        while i < j && ws16(t[i]) { i += 1; }
        while j > i && ws16(t[j - 1]) { j -= 1; }
        let u: Vec<u8> = t[i..j].iter().filter(|&&c| c != 0x2C).map(|&c| if c < 128 { c as u8 } else { 0 }).collect();
        // /^[-+]?(\d+(\.\d*)?|\.\d+)$/
        let mut k = 0;
        if k < u.len() && (u[k] == b'-' || u[k] == b'+') { k += 1; }
        let d0 = k;
        while k < u.len() && u[k].is_ascii_digit() { k += 1; }
        let int_digits = k - d0;
        if k < u.len() && u[k] == b'.' {
            k += 1;
            let f0 = k;
            while k < u.len() && u[k].is_ascii_digit() { k += 1; }
            if int_digits == 0 && k == f0 { return None; }
        } else if int_digits == 0 { return None; }
        if k != u.len() { return None; }
        let v = crate::cad::sxf::sfc::parse_float(std::str::from_utf8(&u).unwrap_or(""));
        if v.is_nan() { None } else { Some(v) }
    }
    let (Some(va), Some(vb)) = (clean(a), clean(b)) else { return false };
    if va == 0.0 && vb == 0.0 { return true; }
    (va - vb).abs() / js_max(va.abs(), vb.abs()) < 0.01
}
/// d = 文字ごとに [x, y, 高さ (0.001 以上にした値), 消してよいか, 字の位置, 字の長さ]、s = 字 (UTF-16)。OUT_F64 = 消す文字の番号
#[unsafe(no_mangle)]
pub unsafe extern "C" fn cad_dim_dedupe(dp: *const f64, n: usize, sp: *const u16, sn: usize) { unsafe {
    let d = if n == 0 { &[][..] } else { std::slice::from_raw_parts(dp, n * 6) };
    let s = if sn == 0 { &[][..] } else { std::slice::from_raw_parts(sp, sn) };
    let f = |i: usize, k: usize| d[i * 6 + k];
    let st = |i: usize| { let p = f(i, 4) as usize; &s[p..p + f(i, 5) as usize] };
    let mut hs: Vec<f64> = (0..n).map(|i| f(i, 2)).filter(|v| v.is_finite()).collect();
    hs.sort_by(|a, b| a.partial_cmp(b).unwrap());
    let c = if hs.is_empty() { f64::NAN } else { hs[(((hs.len() - 1) as f64) * 0.95).floor() as usize] * 5.0 };
    let big_of = |i: usize| !(f(i, 2) * 5.0 <= c) || !f(i, 0).is_finite() || !f(i, 1).is_finite() || !(f(i, 0) / c).is_finite() || !(f(i, 1) / c).is_finite();
    let key = |a: f64, b: f64| ((a + 0.0).to_bits(), (b + 0.0).to_bits());   // String(-0) は "0" なので -0 と 0 を同じに
    let mut big: Vec<usize> = Vec::new();
    let mut cells: std::collections::HashMap<(u64, u64), Vec<usize>> = std::collections::HashMap::new();
    for i in 0..n {
        if big_of(i) { big.push(i); continue; }
        cells.entry(key((f(i, 0) / c).floor(), (f(i, 1) / c).floor())).or_default().push(i);
    }
    let mut removed = vec![false; n];
    let test = |removed: &mut Vec<bool>, i: usize, j: usize| {
        if removed[j] || f(j, 3) == 0.0 { return; }
        let th = js_max(f(i, 2), f(j, 2)) * 5.0;
        let (dx, dy) = (f(i, 0) - f(j, 0), f(i, 1) - f(j, 1));
        if dx * dx + dy * dy < th * th && (st(i) == st(j) || numeric_near(st(i), st(j))) { removed[j] = true; }
    };
    for i in 0..n {
        if removed[i] { continue; }
        if big_of(i) { for j in i + 1..n { test(&mut removed, i, j); } continue; }
        let (cx, cy) = ((f(i, 0) / c).floor(), (f(i, 1) / c).floor());
        let mut cand: Vec<usize> = Vec::new();
        for ax in -1..=1 {
            for ay in -1..=1 {
                if let Some(v) = cells.get(&key(cx + ax as f64, cy + ay as f64)) { for &j in v { if j > i { cand.push(j); } } }
            }
        }
        for &j in &big { if j > i { cand.push(j); } }
        cand.sort();
        for j in cand { test(&mut removed, i, j); }
    }
    crate::OUT_F64 = (0..n).filter(|&i| removed[i]).map(|i| i as f64).collect();
}}

// ================================================================================================
// 【追加 0.11221】寸法のブロックに寸法の文字を入れる所の計算 (post-process.ts の fillDimensionBlockText・formatMeasurement・
//   estimateDimTextHeight)。0.11182 までの TypeScript は tests/unit/ref/post-process-ts.ts
/// 測った長さの字 (整数ならそのまま、ほかは小数 4 桁で後ろの 0 を落とす)
fn fmt_meas(v: f64) -> String {
    let mut s = String::new();
    if v.is_finite() && v == v.floor() { js_num_push(&mut s, v.trunc()); return s; }
    js_to_fixed_push(&mut s, v, 4);
    if s.contains('.') { trim_zeros(&mut s); if s.ends_with('.') { s.pop(); } }
    s
}
/// 定義点の初めの 2 つ (x0, y0, x1, y1) と寸法の文 (UTF-16、tn 個) から入れる文を作る。
/// OUT_F64 = [0] (何もしない) か [1] (RESULT に入れる文、UTF-16 LE)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn cad_dim_fill(x0: f64, y0: f64, x1: f64, y1: f64, tp: *const u16, tn: usize) { unsafe {
    let t = if tn == 0 { &[][..] } else { std::slice::from_raw_parts(tp, tn) };
    let o = &mut *(&raw mut crate::OUT_F64);
    o.clear();
    let (dx, dy) = (x1 - x0, y1 - y0);
    let m = u16s(&fmt_meas((dx * dx + dy * dy).sqrt()));
    if m.is_empty() || t == [0x20] { o.push(0.0); crate::set_result(Vec::new()); return; }
    let lt = u16s("<>");
    let s = if t.is_empty() || t == &lt[..] { m } else if find(t, &lt).is_some() { split_join(t, &lt, &m) } else { t.to_vec() };
    o.push(1.0);
    crate::set_result(s.iter().flat_map(|c| c.to_le_bytes()).collect());
}}
/// 寸法の文字の高さの見積り。d = [MTEXT の数 nm, 高さ…, 線の始点と終点 (4 つずつ)…]。OUT_F64 = [高さ]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn cad_dim_text_h(dp: *const f64, n: usize) { unsafe {
    let d = if n == 0 { &[][..] } else { std::slice::from_raw_parts(dp, n) };
    let o = &mut *(&raw mut crate::OUT_F64);
    o.clear();
    let nm = if d.is_empty() { 0 } else { d[0] as usize };
    for &h in &d[1..1 + nm] { if h > 0.0 { o.push(h); return; } }
    let (mut total, mut cnt) = (0.0, 0usize);
    for l in d[1 + nm..].as_chunks::<4>().0 {
        let (dx, dy) = (l[2] - l[0], l[3] - l[1]);
        total += (dx * dx + dy * dy).sqrt();
        cnt += 1;
    }
    o.push(if cnt > 0 { (total / cnt as f64) * 0.02 } else { 2.5 });
}}
