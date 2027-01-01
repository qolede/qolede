//! 【追加 0.10989】DWF・DWFx の XML の読み (src/cad-engine/dwf/reader.ts の xmlTags・readPackage の manifest と説明・readDwfx の並び・drawFixedPage・
//! parseXpsData・xpsColor・arcSample・bezierSample から移した。0.10988 の TypeScript は tests/unit/ref/dwf-10989/dwf.ts)。
//!
//! XML は JS が文字 (UTF-16) にして置く (decodeXmlBytes)。小さな XML の読み手 (xml_tags) は前の JS の正規表現と同じ所を同じ形で切る
//! (注釈・処理命令・CDATA・DOCTYPE は飛ばす。属性の値が無い・引用符の無いタグは丸ごと読まない)。
//! dwf_xml: 0 = manifest (節と資源)・1 = シートの説明 (Page・Paper・資源)・2 = .fdseq の DocumentReference・3 = .fdoc の PageContent → JSON。
//! dwfx_page: XPS の FixedPage を描く手順 (塗り・線・文字・画像の位置・知らせ) にする → OUT_F64 と RESULT (文字、UTF-16LE)。
//! 三角関数と累乗は JS の Math を import して呼び、値を前と同じにする。

use crate::cad::common::acis::{atan2, cos, sin};
use crate::base::xml::{eq, js_number, js_ws, trim};

#[link(wasm_import_module = "env")]
unsafe extern "C" { fn js_pow(x: f64, y: f64) -> f64; }
fn pow(a: f64, b: f64) -> f64 { unsafe { js_pow(a, b) } }   // JS の Math.pow (結果を JS と同じにするため JS 側を呼ぶ)

type S = Vec<u16>;   // UTF-16 の文字

// ---- 小さな XML の読み手 -------------------------------------------------------------------------
pub(crate) struct Tag { pub name: S, pub attrs: Vec<(S, S)>, pub open: bool, pub close: bool }   // タグ 1 つ (名前・属性・開きか・閉じか。両方なら空の要素)
impl Tag {
    pub fn get(&self, k: &str) -> Option<&[u16]> { self.attrs.iter().find(|(n, _)| eq(n, k)).map(|(_, v)| v.as_slice()) }   // 属性 k の値
    /// 値があって空でない (JS の真偽)
    fn has(&self, k: &str) -> bool { self.get(k).is_some_and(|v| !v.is_empty()) }
}
fn starts(s: &[u16], at: usize, p: &str) -> bool { let b = p.as_bytes(); at + b.len() <= s.len() && s[at..at + b.len()].iter().zip(b).all(|(&a, &c)| a == c as u16) }   // s の位置 at が p で始まるか
fn find(s: &[u16], from: usize, p: &str) -> Option<usize> {   // 位置 from 以降で p が最初に現れる位置
    let b: Vec<u16> = p.encode_utf16().collect();
    if from > s.len() { return None; }
    s[from..].windows(b.len()).position(|w| w == b.as_slice()).map(|i| from + i)
}
/// &#x..; &#..; &amp; &lt; &gt; &quot; &apos; を戻す (0x10FFFF を超える数値参照はそのまま)
fn unescape(s: &[u16]) -> S {
    if !s.contains(&0x26) { return s.to_vec(); }
    let mut o = Vec::with_capacity(s.len());
    let mut i = 0;
    let mut semi_at: Option<usize> = None;
    while i < s.len() {
        if s[i] == 0x26
            && let Some(semi) = {
                // 【変更 0.14101】次の ; の位置は覚えておく (& が多いときに毎回末尾まで探さない)
                if semi_at.is_none_or(|p| p <= i) { semi_at = Some(s[i + 1..].iter().position(|&c| c == 0x3B).map_or(s.len(), |p| i + 1 + p)); }
                semi_at.filter(|&p| p < s.len())
            } {
                let e = &s[i + 1..semi];
                let named = match () { _ if eq(e, "amp") => Some(0x26u16), _ if eq(e, "lt") => Some(0x3C), _ if eq(e, "gt") => Some(0x3E), _ if eq(e, "quot") => Some(0x22), _ if eq(e, "apos") => Some(0x27), _ => None };
                if let Some(c) = named { o.push(c); i = semi + 1; continue; }
                // #x[0-9a-fA-F]+ ・ #\d+
                let num = if e.len() >= 3 && e[0] == 0x23 && e[1] == 0x78 && e[2..].iter().all(|&c| (c as u8 as u16 == c) && (c as u8).is_ascii_hexdigit()) {
                    Some(e[2..].iter().fold(0f64, |v, &c| v * 16.0 + (c as u8 as char).to_digit(16).unwrap() as f64))
                } else if e.len() >= 2 && e[0] == 0x23 && e[1..].iter().all(|&c| (0x30..=0x39).contains(&c)) {
                    Some(e[1..].iter().fold(0f64, |v, &c| v * 10.0 + (c - 0x30) as f64))
                } else { None };
                if let Some(n) = num {
                    if n <= 1114111.0 {
                        let n = n as u32;
                        if n >= 0x10000 { let v = n - 0x10000; o.push(0xD800 + (v >> 10) as u16); o.push(0xDC00 + (v & 0x3FF) as u16); } else { o.push(n as u16); }
                    } else { o.extend_from_slice(&s[i..=semi]); }
                    i = semi + 1; continue;
                }
            }
        o.push(s[i]);
        i += 1;
    }
    o
}
/// 閉じの文字列 p を from の後ろから探す
fn close(s: &[u16], from: usize, p: &str, none: &mut bool) -> Option<usize> {   // find と同じ。一度無ければ後ろからも無いので探さない
    if *none { return None; }
    let r = find(s, from, p);
    *none = r.is_none() && from <= s.len();
    r
}
pub(crate) fn xml_tags(s: &[u16], mut f: impl FnMut(Tag)) {   // XML の札を順に f へ渡す (注釈・処理命令・CDATA・DOCTYPE は飛ばす)。切り方は前の JS の xmlTags と同じ
    let mut none = [false; 4];   // 【追加 0.14101】閉じが後ろに無いと分かった種類 (閉じない注釈が多いときに毎回末尾まで探さない)
    let n = s.len();
    let mut i = 0;
    while i < n {
        let Some(p) = s[i..].iter().position(|&c| c == 0x3C).map(|x| i + x) else { break };
        // 注釈・処理命令・CDATA・DOCTYPE (閉じが無ければ次の形を試す)
        if starts(s, p, "<!--") && let Some(e) = close(s, p + 4, "-->", &mut none[0]) { i = e + 3; continue; }
        if starts(s, p, "<?") && let Some(e) = close(s, p + 2, "?>", &mut none[1]) { i = e + 2; continue; }
        if starts(s, p, "<![CDATA[") && let Some(e) = close(s, p + 9, "]]>", &mut none[2]) { i = e + 3; continue; }
        if starts(s, p, "<!DOCTYPE") && let Some(e) = close(s, p + 9, ">", &mut none[3]) { i = e + 1; continue; }
        match tag_at(s, p) {
            Some((t, end)) => { f(t); i = end; }
            None => { i = p + 1; }
        }
    }
}
fn is_name(c: u16) -> bool { !js_ws(c) && c != 0x2F && c != 0x3C && c != 0x3E }   // 要素の名前に使える字か (空白・/・<・> でない)
/// <(\/?)([^\s/<>]+)((?:\s+[^\s=]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>
fn tag_at(s: &[u16], p: usize) -> Option<(Tag, usize)> {
    let n = s.len();
    let mut q = p + 1;
    let slash = q < n && s[q] == 0x2F;
    if slash { q += 1; }
    let a = q;
    while q < n && is_name(s[q]) { q += 1; }
    if q == a { return None; }
    let name = &s[a..q];
    let mut raw: Vec<(S, S)> = Vec::new();
    loop {
        let k = q;
        let mut r = q;
        while r < n && js_ws(s[r]) { r += 1; }
        if r == k { break; }
        let na = r;
        while r < n && !js_ws(s[r]) && s[r] != 0x3D { r += 1; }
        if r == na { q = k; break; }
        let nm = &s[na..r];
        while r < n && js_ws(s[r]) { r += 1; }
        if r >= n || s[r] != 0x3D { q = k; break; }
        r += 1;
        while r < n && js_ws(s[r]) { r += 1; }
        if r >= n || (s[r] != 0x22 && s[r] != 0x27) { q = k; break; }
        let qc = s[r];
        let Some(e) = s[r + 1..].iter().position(|&c| c == qc).map(|x| r + 1 + x) else { q = k; break };
        raw.push((nm.to_vec(), s[r + 1..e].to_vec()));
        q = e + 1;
    }
    while q < n && js_ws(s[q]) { q += 1; }
    let selfc = q < n && s[q] == 0x2F;
    if selfc { q += 1; }
    if q >= n || s[q] != 0x3E { return None; }
    // 属性: 名前そのままと、接頭辞を除いた名前 (xmlns: 以外。まだ無ければ)
    let mut attrs: Vec<(S, S)> = Vec::new();
    let set = |attrs: &mut Vec<(S, S)>, k: &[u16], v: &[u16], only_new: bool| {
        if let Some(x) = attrs.iter_mut().find(|(n, _)| n.as_slice() == k) { if !only_new { x.1 = v.to_vec(); } } else { attrs.push((k.to_vec(), v.to_vec())); }
    };
    for (k, v) in raw {
        let v = unescape(&v);
        set(&mut attrs, &k, &v, false);
        if let Some(c) = k.iter().position(|&c| c == 0x3A) && c > 0 && !eq(&k[..c], "xmlns") { set(&mut attrs, &k[c + 1..], &v, true); }
    }
    let local = match name.iter().position(|&c| c == 0x3A) { Some(c) => name[c + 1..].to_vec(), None => name.to_vec() };
    Some((Tag { name: local, attrs, open: !slash, close: slash || selfc }, q + 1))
}

// ---- JS の値の決まり ----------------------------------------------------------------------------
fn js_round(x: f64) -> f64 { if !x.is_finite() { return x; } let f = x.floor(); let r = if x - f >= 0.5 { f + 1.0 } else { f }; if r == 0.0 && (x < 0.0 || (x == 0.0 && x.is_sign_negative())) { -0.0 } else { r } }   // JS の Math.round と同じ (-0 も)
fn num_or0(v: Option<&[u16]>) -> f64 { let x = v.map_or(f64::NAN, js_number); if x.is_nan() || x == 0.0 { 0.0 } else { x } }   // 属性の数 (無いか数でなければ 0)
/// s.trim().split(/[\s,]+/) (先頭・末尾の区切りは空の要素になる)
fn split_ws_comma(s: &[u16]) -> Vec<&[u16]> {
    let t = trim(s);
    let sep = |c: u16| js_ws(c) || c == 0x2C;
    let mut out = Vec::new();
    let mut i = 0;
    let mut a = 0;
    while i < t.len() {
        if sep(t[i]) { out.push(&t[a..i]); while i < t.len() && sep(t[i]) { i += 1; } a = i; } else { i += 1; }
    }
    out.push(&t[a..]);
    out
}
/// nums: (s || '').trim().split(/[\s,]+/).filter(Boolean).map(Number)
fn nums(s: Option<&[u16]>) -> Vec<f64> { match s { None => Vec::new(), Some(s) => split_ws_comma(s).into_iter().filter(|x| !x.is_empty()).map(js_number).collect() } }
type Mat = [f64; 6];   // 2×3 の変換の行列
fn parse_mat(s: Option<&[u16]>) -> Option<Mat> {   // 6 つの数の行列の文字を読む (不正なら None)
    let s = s.filter(|x| !x.is_empty())?;
    let v: Vec<f64> = split_ws_comma(s).into_iter().map(js_number).collect();
    if v.len() == 6 && v.iter().all(|x| x.is_finite()) { Some([v[0], v[1], v[2], v[3], v[4], v[5]]) } else { None }
}
fn mul(a: &Mat, b: &Mat) -> Mat {   // 2x3 の行列 a と b の積
    [a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3], a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3], a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5]]
}
/// {StaticResource 名前} の名前 (無ければ空)
fn key_of(v: Option<&[u16]>) -> S {
    let Some(v) = v else { return Vec::new() };
    let t = trim(v);
    let pre: Vec<u16> = "{StaticResource".encode_utf16().collect();
    if t.len() < pre.len() + 2 || t[..pre.len()] != pre[..] || *t.last().unwrap() != 0x7D { return Vec::new(); }
    let mut i = pre.len();
    let ws0 = i;
    while i < t.len() && js_ws(t[i]) { i += 1; }
    if i == ws0 { return Vec::new(); }
    let a = i;
    while i < t.len() && t[i] != 0x7D && !js_ws(t[i]) { i += 1; }
    if i == a { return Vec::new(); }
    let b = i;
    while i < t.len() && js_ws(t[i]) { i += 1; }
    if i != t.len() - 1 { return Vec::new(); }
    t[a..b].to_vec()
}
/// XPS の色 #AARRGGBB・#RRGGBB・sc#… → [r, g, b, a]
fn xps_color(s: Option<&[u16]>) -> Option<[f64; 4]> {
    let s = s.filter(|x| !x.is_empty())?;
    let t = trim(s);
    if t.len() >= 7 && t.len() <= 9 && t[0] == 0x23 && t[1..].iter().all(|&c| c < 128 && (c as u8).is_ascii_hexdigit()) {
        let h = &t[1..];
        let n = |i: usize| h[i..i + 2].iter().fold(0f64, |v, &c| v * 16.0 + (c as u8 as char).to_digit(16).unwrap() as f64);
        return Some(if h.len() == 8 { [n(2), n(4), n(6), n(0)] } else { [n(0), n(2), n(4), 255.0] });
    }
    // /^sc#\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s]+([\d.]+))?/
    if t.len() >= 3 && t[0] == 0x73 && t[1] == 0x63 && t[2] == 0x23 {
        let mut i = 3;
        while i < t.len() && js_ws(t[i]) { i += 1; }
        let dn = |c: u16| (0x30..=0x39).contains(&c) || c == 0x2E;
        let sp = |c: u16| js_ws(c) || c == 0x2C;
        let mut g: Vec<&[u16]> = Vec::new();
        for k in 0..4 {
            if k > 0 { let a = i; while i < t.len() && sp(t[i]) { i += 1; } if i == a { if k == 3 { break; } return None; } }
            let a = i;
            while i < t.len() && dn(t[i]) { i += 1; }
            if i == a { if k == 3 { break; } return None; }
            g.push(&t[a..i]);
        }
        let gm = |v: &[u16]| { let x = pow(js_number(v), 1.0 / 2.2); let m = if x.is_nan() { f64::NAN } else if x < 1.0 { x } else { 1.0 }; js_round(m * 255.0) };
        return Some(if g.len() == 4 { [gm(g[1]), gm(g[2]), gm(g[3]), js_round(js_number(g[0]) * 255.0)] } else { [gm(g[0]), gm(g[1]), gm(g[2]), 255.0] });
    }
    None
}
fn is_white(c: Option<&[f64; 4]>) -> bool { c.is_some_and(|c| c[0] >= 250.0 && c[1] >= 250.0 && c[2] >= 250.0) }   // 色が白に近い (各成分 250 以上) か

// ---- 形 -----------------------------------------------------------------------------------------
/// 3 次ベジエ曲線の並び (始点 + 制御点 2 つと終点の組) を 1 区間 16 本の折れ線の点に (始点を除いて out へ)
fn bezier_into(p: &[f64; 8], out: &mut Vec<f64>) {
    for k in 1..=16 {
        let t = k as f64 / 16.0; let u = 1.0 - t;
        let a = u * u * u; let b = 3.0 * u * u * t; let c = 3.0 * u * t * t; let d = t * t * t;
        out.push(a * p[0] + b * p[2] + c * p[4] + d * p[6]);
        out.push(a * p[1] + b * p[3] + c * p[5] + d * p[7]);
    }
}
const PI: f64 = std::f64::consts::PI;
#[allow(clippy::too_many_arguments)]
fn arc_sample(x0: f64, y0: f64, mut rx: f64, mut ry: f64, rot_deg: f64, large: bool, sweep: bool, x1: f64, y1: f64, out: &mut Vec<f64>) {   // SVG の弧 (中心でなく端点の指定) を折れ線の点にして out に足す
    if x0 == x1 && y0 == y1 { return; }
    if !(rx > 0.0 && ry > 0.0) { out.push(x1); out.push(y1); return; }
    let r = rot_deg * PI / 180.0; let cs = cos(r); let sn = sin(r);
    let dx = (x0 - x1) / 2.0; let dy = (y0 - y1) / 2.0; let xp = cs * dx + sn * dy; let yp = -sn * dx + cs * dy;
    let lam = (xp * xp) / (rx * rx) + (yp * yp) / (ry * ry);
    if lam > 1.0 { let k = lam.sqrt(); rx *= k; ry *= k; }
    let den = rx * rx * yp * yp + ry * ry * xp * xp;
    let dd = if den == 0.0 || den.is_nan() { 1.0 } else { den };
    let inner = (rx * rx * ry * ry - den) / dd;
    let mx = if inner.is_nan() { f64::NAN } else if inner > 0.0 { inner } else { 0.0 };
    let q = mx.sqrt() * if large == sweep { -1.0 } else { 1.0 };
    let cxp = q * rx * yp / ry; let cyp = -q * ry * xp / rx;
    let cx = cs * cxp - sn * cyp + (x0 + x1) / 2.0; let cy = sn * cxp + cs * cyp + (y0 + y1) / 2.0;
    let a0 = atan2((yp - cyp) / ry, (xp - cxp) / rx); let a1 = atan2((-yp - cyp) / ry, (-xp - cxp) / rx);
    let mut d = a1 - a0;
    if sweep && d < 0.0 { d += PI * 2.0; }
    if !sweep && d > 0.0 { d -= PI * 2.0; }
    let c = (d.abs() / (PI * 2.0) * 96.0).ceil();
    let n = if c.is_nan() { f64::NAN } else if c > 4.0 { c } else { 4.0 };
    let mut i = 1.0;
    while i <= n {
        let t = a0 + d * i / n; let xx = rx * cos(t); let yy = ry * sin(t);
        out.push(cs * xx - sn * yy + cx); out.push(sn * xx + cs * yy + cy);
        i += 1.0;
    }
}
struct Fig { pts: Vec<f64>, closed: bool, no_fill: bool }
/// XPS の Path の略記 (M L H V C Q S A Z) を折線の並びに。読めなければ誤りの文
fn parse_xps_data(d: &[u16]) -> Result<Vec<Fig>, S> {
    // /[a-zA-Z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g
    let mut toks: Vec<(bool, f64, u16)> = Vec::new();   // (文字か, 数, 文字)
    let n = d.len();
    let dig = |c: u16| (0x30..=0x39).contains(&c);
    let alpha = |c: u16| (0x41..=0x5A).contains(&c) || (0x61..=0x7A).contains(&c);
    let mut i = 0;
    while i < n {
        let c = d[i];
        if alpha(c) { toks.push((true, 0.0, c)); i += 1; continue; }
        let a = i;
        let mut j = i;
        if d[j] == 0x2B || d[j] == 0x2D { j += 1; }
        let mut ok = false;
        if j < n && dig(d[j]) {
            while j < n && dig(d[j]) { j += 1; }
            if j < n && d[j] == 0x2E { j += 1; while j < n && dig(d[j]) { j += 1; } }
            ok = true;
        } else if j + 1 < n && d[j] == 0x2E && dig(d[j + 1]) {
            j += 1; while j < n && dig(d[j]) { j += 1; }
            ok = true;
        }
        if !ok { i += 1; continue; }
        if j < n && (d[j] == 0x65 || d[j] == 0x45) {
            let mut k = j + 1;
            if k < n && (d[k] == 0x2B || d[k] == 0x2D) { k += 1; }
            if k < n && dig(d[k]) { while k < n && dig(d[k]) { k += 1; } j = k; }
        }
        toks.push((false, js_number(&d[a..j]), 0));
        i = j;
    }
    let mut figs: Vec<Fig> = Vec::new();
    let mut i = 0usize;
    let (mut x, mut y, mut sx, mut sy, mut lcx, mut lcy) = (0f64, 0f64, 0f64, 0f64, 0f64, 0f64);
    let mut cur: Option<usize> = None;
    let mut cmd: u16 = 0;   // 0 = '' (Z の後)
    let mut last_curve = false;
    let msg = |head: &str, c: u16| { let mut m: S = head.encode_utf16().collect(); if c != 0 { m.push(c); } m };
    macro_rules! num { () => {{ let v = toks.get(i).map(|t| if t.0 { f64::NAN } else { t.1 }).unwrap_or(f64::NAN); i += 1; v }} }
    // 文字のトークンの Number() は NaN (/^[a-zA-Z]$/ でない数のトークンだけが数)
    let is_num = |i: usize| i < toks.len() && !toks[i].0;
    macro_rules! begin { () => {{ figs.push(Fig { pts: vec![x, y], closed: false, no_fill: false }); cur = Some(figs.len() - 1); }} }
    macro_rules! fig { () => {{ if cur.is_none() { begin!(); } cur.unwrap() }} }
    macro_rules! cubic { ($a:expr, $b:expr, $c:expr, $e:expr, $f:expr, $g:expr) => {{
        let (a, b, c, e, f, g) = ($a, $b, $c, $e, $f, $g);
        let fi = fig!();
        bezier_into(&[x, y, a, b, c, e, f, g], &mut figs[fi].pts);
        x = f; y = g; lcx = c; lcy = e;
    }} }
    while i < toks.len() {
        if !is_num(i) { cmd = toks[i].2; i += 1; }
        let rel = cmd >= 0x61;
        let (ox, oy) = if rel { (x, y) } else { (0.0, 0.0) };
        let cc = if (0x61..=0x7A).contains(&cmd) { cmd - 32 } else { cmd };
        if cc == 0x46 { i += 1; continue; }   // F
        if cc == 0x5A { if let Some(ci) = cur { figs[ci].closed = true; x = sx; y = sy; cur = None; } last_curve = false; cmd = 0; continue; }
        if !is_num(i) { return Err(msg("XPS の Path の Data が読めない: ", cmd)); }
        match cc {
            0x4D => { x = ox + num!(); y = oy + num!(); sx = x; sy = y; begin!(); cmd = if rel { 0x6C } else { 0x4C }; last_curve = false; }
            0x4C => { x = ox + num!(); y = oy + num!(); let fi = fig!(); figs[fi].pts.push(x); figs[fi].pts.push(y); last_curve = false; }
            0x48 => { x = ox + num!(); let fi = fig!(); figs[fi].pts.push(x); figs[fi].pts.push(y); last_curve = false; }
            0x56 => { y = oy + num!(); let fi = fig!(); figs[fi].pts.push(x); figs[fi].pts.push(y); last_curve = false; }
            0x43 => { let a = ox + num!(); let b = oy + num!(); let c = ox + num!(); let e = oy + num!(); let f = ox + num!(); let g = oy + num!(); cubic!(a, b, c, e, f, g); last_curve = true; }
            0x53 => { let a = if last_curve { 2.0 * x - lcx } else { x }; let b = if last_curve { 2.0 * y - lcy } else { y }; let c = ox + num!(); let e = oy + num!(); let f = ox + num!(); let g = oy + num!(); cubic!(a, b, c, e, f, g); last_curve = true; }
            0x51 => {
                let a = ox + num!(); let b = oy + num!(); let f = ox + num!(); let g = oy + num!();
                cubic!(x + 2.0 / 3.0 * (a - x), y + 2.0 / 3.0 * (b - y), f + 2.0 / 3.0 * (a - f), g + 2.0 / 3.0 * (b - g), f, g); last_curve = false;
            }
            0x41 => {
                let rx = num!(); let ry = num!(); let rot = num!(); let la = num!() != 0.0; let sw = num!() != 0.0; let f = ox + num!(); let g = oy + num!();
                let fi = fig!();
                arc_sample(x, y, rx, ry, rot, la, sw, f, g, &mut figs[fi].pts); x = f; y = g; last_curve = false;
            }
            _ => return Err(msg("XPS の Path の Data の知らない命令: ", cmd)),
        }
    }
    Ok(figs)
}

// ---- 書き出し ------------------------------------------------------------------------------------
struct Out { f: Vec<f64>, s: Vec<u16> }   // 出力 (数の並びと文字)
impl Out {
    fn str(&mut self, t: &[u16]) { self.f.push(self.s.len() as f64); self.f.push(t.len() as f64); self.s.extend_from_slice(t); }   // 文字を出力に足す (位置と長さを数の並びに書く)
    fn color(&mut self, c: &[f64; 4]) { self.f.extend_from_slice(c); }   // 色を出力に足す
}
fn finish(o: Out) {   // 数の並びと文字を結果に出して終える
    unsafe { crate::OUT_F64 = o.f; }
    let mut b = Vec::with_capacity(o.s.len() * 2);
    for c in o.s { b.extend_from_slice(&c.to_le_bytes()); }
    crate::set_result(b);
}
fn json_str(o: &mut String, s: &[u16]) { crate::base::xml::json_str(o, s); }   // 文字を JSON の引用符つきで足す

// ---- manifest・シートの説明・XPS の並び ----------------------------------------------------------
/// 資源 (href・役割・種類・変換) と、W2D の描画の流れか
fn res_json(o: &mut String, t: &Tag) -> bool {
    let role: S = t.get("role").map_or_default(lower);
    let mime: S = t.get("mime").map_or_default(lower);
    o.push('['); json_str(o, t.get("href").unwrap_or(&[])); o.push(',');
    // 変換は 16 個の有限の数のときだけ (列優先の 4x4)
    let tr = t.get("transform").filter(|x| !x.is_empty()).map(|x| split_ws_comma(x).into_iter().map(js_number).collect::<Vec<f64>>());
    match tr.filter(|v| v.len() == 16 && v.iter().all(|x| x.is_finite())) {
        Some(v) => { o.push('['); for (i, x) in v.iter().enumerate() { if i > 0 { o.push(','); } if *x == 0.0 && x.is_sign_negative() { o.push_str("-0"); } else { crate::base::jsutil::js_num_push(o, *x); } } o.push(']'); }   // -0 は JSON.parse で -0 に戻る
        None => o.push_str("null"),
    }
    let w2d = eq(&role, "2d streaming graphics") || (eq(&mime, "application/x-w2d") && !contains(&role, "markup"));
    o.push(','); o.push_str(if w2d { "1" } else { "0" }); o.push(',');
    o.push_str(if eq(&role, "descriptor") { "1" } else { "0" });
    o.push(']');
    w2d
}
fn contains(s: &[u16], p: &str) -> bool { let b: Vec<u16> = p.encode_utf16().collect(); s.windows(b.len()).any(|w| w == b.as_slice()) }   // s の中に p があるか
/// toLowerCase (英字と、それ以外は Rust の小文字。役割・種類の名前を比べるだけ)
fn lower(s: &[u16]) -> S { String::from_utf16_lossy(s).to_lowercase().encode_utf16().collect() }
fn ends_with(s: &[u16], p: &str) -> bool { let b: Vec<u16> = p.encode_utf16().collect(); s.len() >= b.len() && s[s.len() - b.len()..] == b[..] }   // s の末尾が p か

/// mode 0: manifest → [[名前, 題, [資源…]]…] (資源 = [href, 変換|null, W2D か, 説明か])。
/// mode 1: シートの説明 → [順番|null, 名前|null, 幅, 高さ, インチか, [資源…]]。mode 2・3: .fdseq・.fdoc の Source の並び
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dwf_xml(t: *const u16, n: usize, mode: u32) { unsafe {
    let s = if n == 0 { &[][..] } else { std::slice::from_raw_parts(t, n) };
    let mut o = String::new();
    match mode {
        0 => {
            let mut secs: Vec<String> = Vec::new();
            let mut cur: Option<(String, String)> = None;   // (頭, 資源)
            let mut cur_i: Option<usize> = None;
            xml_tags(s, |t| {
                if eq(&t.name, "Section") {
                    if t.open {
                        if let (Some(i), Some((h, r))) = (cur_i, cur.take()) { secs[i] = format!("{h}[{r}]]"); }
                        let mut h = String::from("[");
                        json_str(&mut h, t.get("name").unwrap_or(&[])); h.push(',');
                        json_str(&mut h, t.get("title").unwrap_or(&[])); h.push(',');
                        secs.push(String::new()); cur_i = Some(secs.len() - 1); cur = Some((h, String::new()));
                    }
                    if t.close { if let (Some(i), Some((h, r))) = (cur_i, cur.take()) { secs[i] = format!("{h}[{r}]]"); } cur_i = None; }
                } else if t.open && ends_with(&t.name, "Resource") && t.has("href")
                    && let Some((_, r)) = cur.as_mut() { if !r.is_empty() { r.push(','); } res_json(r, &t); }
            });
            if let (Some(i), Some((h, r))) = (cur_i, cur.take()) { secs[i] = format!("{h}[{r}]]"); }
            o.push('['); o.push_str(&secs.join(",")); o.push(']');
        }
        1 => {
            let (mut order, mut name, mut w, mut h, mut inch) = (None::<f64>, None::<S>, 0f64, 0f64, false);
            let mut res = String::new();
            xml_tags(s, |t| {
                if !t.open { return; }
                if eq(&t.name, "Page") {
                    if let Some(p) = t.get("plotOrder").filter(|x| !x.is_empty()) { let v = js_number(p); if v.is_finite() { order = Some(v); } }
                    if t.has("name") { name = t.get("name").map(|x| x.to_vec()); }
                } else if eq(&t.name, "Paper") {
                    w = num_or0(t.get("width")); h = num_or0(t.get("height"));
                    let u = t.get("units").filter(|x| !x.is_empty());
                    inch = u.is_some_and(|u| u.len() >= 2 && (u[0] == 0x49 || u[0] == 0x69) && (u[1] == 0x4E || u[1] == 0x6E));
                } else if ends_with(&t.name, "Resource") && t.has("href") {
                    if !res.is_empty() { res.push(','); }
                    res_json(&mut res, &t);
                }
            });
            o.push('[');
            match order { Some(v) => crate::base::jsutil::js_num_push(&mut o, v), None => o.push_str("null") }
            o.push(',');
            match &name { Some(v) => json_str(&mut o, v), None => o.push_str("null") }
            o.push(','); crate::base::jsutil::js_num_push(&mut o, w); o.push(','); crate::base::jsutil::js_num_push(&mut o, h);
            o.push(','); o.push_str(if inch { "1" } else { "0" });
            o.push_str(",["); o.push_str(&res); o.push_str("]]");
        }
        _ => {
            let want = if mode == 2 { "DocumentReference" } else { "PageContent" };
            let mut list: Vec<S> = Vec::new();
            xml_tags(s, |t| { if eq(&t.name, want) && t.open && t.has("Source") { list.push(t.get("Source").unwrap().to_vec()); } });
            o.push('[');
            for (i, v) in list.iter().enumerate() { if i > 0 { o.push(','); } json_str(&mut o, v); }
            o.push(']');
        }
    }
    crate::set_result(o.into_bytes());
}}

// ---- XPS の 1 ページ ------------------------------------------------------------------------------
struct Brush { src: S, vp: Vec<f64>, m: Option<Mat> }   // 画像の塗り (画像の名前・貼る範囲・変換)
struct PathSt { fill: Option<[f64; 4]>, stroke: Option<[f64; 4]>, thick: f64, dash: bool, figs: usize, m: Option<Mat>, img: Option<usize> }   // Path 要素の描き方 (塗りと線の色・太さ・破線・図形の数・変換・画像の塗り)
struct GlyphSt { str_: Option<S>, idx: bool, ox: f64, oy: f64, em: f64, m: Option<Mat>, fill: Option<[f64; 4]> }   // Glyphs 要素の描き方 (文字・字の番号の指定があるか・原点・大きさ・変換・塗りの色)

/// XPS の FixedPage を描く手順にする。ref_figs: これまでのページで参照から作った形の数、cap: その上限。
/// OUT_F64 = [幅 px, 高さ px, 名前 (位置, 長さ), 参照の形の数, 打ち切り 0/1, 描かない画像の数, 文字コードの無い字の数, 手順の数, 0, 0, 手順…]
/// 手順: 1 塗り [r,g,b,a, 輪の数, (点の数×2, 点…)…]・2 線 [r,g,b,a, 破線, 太さ, 閉じ, 点の数×2, 点…]・3 字 [x, y, 高さ, 文字, 角度, 幅係数, r,g,b,a]・
/// 4 画像 [ImageSource, 4 隅 8 つ]・5 知らせ [0 Path / 1 PathGeometry, 文]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dwfx_page(t: *const u16, n: usize, ref_figs: f64, cap: f64) { unsafe {
    let s = if n == 0 { &[][..] } else { std::slice::from_raw_parts(t, n) };
    let mut o = Out { f: vec![0.0; 11], s: Vec::new() };
    let mut ops = 0usize;
    let k = 25.4 / 96.0;
    let (mut w_px, mut h_px, mut pname) = (0f64, 0f64, Vec::<u16>::new());
    let mut ref_figs = ref_figs;
    let (mut capped, mut images, mut no_text) = (false, 0f64, 0f64);
    let mut brushes: Vec<(S, Option<[f64; 4]>)> = Vec::new();
    // 形の並びは番号で持つ (辞書の形を Path が指したまま足すことがある前の JS と同じ)
    let mut figs: Vec<Fig> = Vec::new();
    let mut lists: Vec<Vec<usize>> = Vec::new();
    let mut geoms: Vec<(S, usize)> = Vec::new();
    let mut mats: Vec<(S, Mat)> = Vec::new();
    let mut ibs: Vec<Brush> = Vec::new();
    let mut img_brushes: Vec<(S, usize)> = Vec::new();
    let mut brush: Option<usize> = None;
    let mut base: Mat = [k, 0.0, 0.0, -k, 0.0, 0.0];
    let mut canvases: Vec<Mat> = Vec::new();
    let mut neg1: Option<Mat> = None;   // 前の JS の canvases[-1] (Canvas の外の Canvas.RenderTransform)
    let mut stack: Vec<S> = Vec::new();
    let mut path: Option<PathSt> = None;
    let mut glyph: Option<GlyphSt> = None;
    let mut figure: Option<usize> = None;
    let mut geom_key: S = Vec::new();
    let mut geom_figs: Option<usize> = None;
    let mut geom_m: Option<Mat> = None;
    let (mut seg_x, mut seg_y) = (0f64, 0f64);
    fn top(c: &[Mat], neg1: &Option<Mat>, base: &Mat) -> Mat { c.last().copied().or(*neg1).unwrap_or(*base) }   // 行列の積み重ねの一番上 (無ければ neg1、それも無ければ base)
    fn set<T>(v: &mut Vec<(S, T)>, k: S, x: T) { if let Some(e) = v.iter_mut().find(|e| e.0 == k) { e.1 = x; } else { v.push((k, x)); } }   // 名前 k に値を入れる (あれば替える)
    fn get<'a, T>(v: &'a [(S, T)], k: &[u16]) -> Option<&'a T> { v.iter().find(|e| e.0.as_slice() == k).map(|e| &e.1) }   // 名前 k の値を引く
    macro_rules! warn { ($kind:expr, $m:expr) => {{ o.f.push(5.0); o.f.push($kind); o.str(&$m); ops += 1; }} }
    macro_rules! new_list { () => {{ lists.push(Vec::new()); lists.len() - 1 }} }

    let mut tags: Vec<Tag> = Vec::new();
    xml_tags(s, |t| tags.push(t));
    for t in tags {
        if t.open {
            let parent: S = stack.last().cloned().unwrap_or_default();
            let a = &t;
            let nm = t.name.as_slice();
            if eq(nm, "FixedPage") {
                w_px = num_or0(a.get("Width")); h_px = num_or0(a.get("Height")); pname = a.get("Name").unwrap_or(&[]).to_vec();
                base = [k, 0.0, 0.0, -k, 0.0, h_px * k];
            } else if eq(nm, "Canvas") {
                let rt = a.get("RenderTransform");
                let m = parse_mat(rt).or_else(|| { let kk = key_of(rt); if kk.is_empty() { None } else { get(&mats, &kk).copied() } });
                let tp = top(&canvases, &neg1, &base);
                canvases.push(match m { Some(m) => mul(&m, &tp), None => tp });
            } else if eq(nm, "SolidColorBrush") {
                let c = xps_color(a.get("Color"));
                if a.has("x:Key") { set(&mut brushes, a.get("x:Key").unwrap().to_vec(), c); }
                if eq(&parent, "Path.Fill") && let Some(p) = path.as_mut() { p.fill = c; }
                if eq(&parent, "Path.Stroke") && let Some(p) = path.as_mut() { p.stroke = c; }
                if eq(&parent, "Glyphs.Fill") && let Some(g) = glyph.as_mut() { g.fill = c; }
            } else if eq(nm, "ImageBrush") {
                let vb = nums(a.get("Viewbox"));
                let cropped = vb.len() == 4 && (vb[0] != 0.0 || vb[1] != 0.0);
                let src = a.get("ImageSource").filter(|x| !x.is_empty());
                brush = match src { Some(sv) if trim(sv).first() != Some(&0x7B) && !cropped => { ibs.push(Brush { src: trim(sv).to_vec(), vp: nums(a.get("Viewport")), m: parse_mat(a.get("Transform")) }); Some(ibs.len() - 1) } _ => None };
                if a.has("x:Key") {
                    let kk = a.get("x:Key").unwrap().to_vec();
                    set(&mut brushes, kk.clone(), None);
                    if let Some(b) = brush { set(&mut img_brushes, kk, b); }
                } else if eq(&parent, "Path.Fill") {
                    match (brush, path.as_mut()) { (Some(b), Some(p)) => p.img = Some(b), _ => images += 1.0 }
                }
            } else if eq(nm, "VisualBrush") {
                if a.has("x:Key") { set(&mut brushes, a.get("x:Key").unwrap().to_vec(), None); }
                else if eq(&parent, "Path.Fill") { images += 1.0; }
            } else if eq(nm, "GradientStop") {
                let c = xps_color(a.get("Color"));
                let gp: &[u16] = if stack.len() >= 3 { &stack[stack.len() - 3] } else { &[] };
                if let Some(p) = path.as_mut() {
                    if eq(gp, "Path.Fill") && p.fill.is_none() { p.fill = c; }
                    if eq(gp, "Path.Stroke") && p.stroke.is_none() { p.stroke = c; }
                }
            } else if eq(nm, "MatrixTransform") {
                if let Some(m) = parse_mat(a.get("Matrix")) {
                    if a.has("x:Key") { set(&mut mats, a.get("x:Key").unwrap().to_vec(), m); }
                    else if eq(&parent, "Canvas.RenderTransform") {
                        // canvases[len - 1] = mul(m, canvases[len - 2] || base) (len が 0・1 のときは添字 -1 の値)
                        let len = canvases.len();
                        let prev = if len >= 2 { Some(canvases[len - 2]) } else if len == 1 { neg1 } else { None };
                        let v = mul(&m, &prev.unwrap_or(base));
                        if len == 0 { neg1 = Some(v); } else { canvases[len - 1] = v; }
                    }
                    else if eq(&parent, "Path.RenderTransform") && let Some(t) = path.as_mut() { t.m = Some(m); }
                    else if eq(&parent, "Glyphs.RenderTransform") && let Some(t) = glyph.as_mut() { t.m = Some(m); }
                    else if eq(&parent, "PathGeometry.Transform") { geom_m = Some(m); }
                    else if eq(&parent, "ImageBrush.Transform") && brush.is_some() { ibs[brush.unwrap()].m = Some(m); }
                }
            } else if eq(nm, "Path") {
                let rt = a.get("RenderTransform");
                let pm = parse_mat(rt).or_else(|| { let kk = key_of(rt); if kk.is_empty() { None } else { get(&mats, &kk).copied() } });
                let brush_of = |v: Option<&[u16]>| { let kk = key_of(v); if !kk.is_empty() { get(&brushes, &kk).copied().flatten() } else { xps_color(v) } };
                let thick = { let v = a.get("StrokeThickness").map_or(f64::NAN, js_number); if v.is_nan() || v == 0.0 { 1.0 } else { v } };
                let own = new_list!();
                let mut p = PathSt { fill: brush_of(a.get("Fill")), stroke: brush_of(a.get("Stroke")), thick, dash: a.has("StrokeDashArray"), figs: own, m: pm, img: None };
                { let kk = key_of(a.get("Fill")); if let Some(&ib) = get(&img_brushes, &kk) { p.img = Some(ib); } }
                if let Some(op) = a.get("Opacity") && js_number(op) == 0.0 { p.fill = None; p.stroke = None; p.img = None; }
                let dk = key_of(a.get("Data"));
                if !dk.is_empty() {
                    let g = match get(&geoms, &dk) { Some(&li) => li, None => new_list!() };
                    let gl = lists[g].len() as f64;
                    if ref_figs + gl > cap { capped = true; p.figs = new_list!(); } else { ref_figs += gl; p.figs = g; }
                } else if let Some(dv) = a.get("Data").filter(|x| !x.is_empty()) {
                    match parse_xps_data(dv) {
                        Ok(fs) => { for f in fs { figs.push(f); lists[own].push(figs.len() - 1); } }
                        Err(m) => warn!(0.0, m),
                    }
                }
                path = Some(p);
            } else if eq(nm, "Glyphs") {
                let brush_of = |v: Option<&[u16]>| { let kk = key_of(v); if !kk.is_empty() { get(&brushes, &kk).copied().flatten() } else { xps_color(v) } };
                glyph = Some(GlyphSt {
                    str_: a.get("UnicodeString").map(|x| x.to_vec()), idx: a.has("Indices"),
                    ox: num_or0(a.get("OriginX")), oy: num_or0(a.get("OriginY")), em: num_or0(a.get("FontRenderingEmSize")),
                    m: parse_mat(a.get("RenderTransform")), fill: brush_of(a.get("Fill")),
                });
            } else if eq(nm, "PathGeometry") {
                geom_key = a.get("x:Key").unwrap_or(&[]).to_vec();
                let gl = new_list!();
                geom_figs = Some(gl);
                geom_m = parse_mat(a.get("Transform"));
                if let Some(fv) = a.get("Figures").filter(|x| !x.is_empty()) {
                    match parse_xps_data(fv) {
                        Ok(fs) => { for f in fs { figs.push(f); lists[gl].push(figs.len() - 1); } }
                        Err(m) => warn!(1.0, m),
                    }
                }
            } else if eq(nm, "PathFigure") {
                let sp = nums(a.get("StartPoint"));
                let z = |v: Option<&f64>| v.copied().filter(|x| !x.is_nan() && *x != 0.0).unwrap_or(0.0);
                let f = Fig { pts: vec![z(sp.first()), z(sp.get(1))], closed: a.get("IsClosed").is_some_and(|v| eq(v, "true")), no_fill: a.get("IsFilled").is_some_and(|v| eq(v, "false")) };
                seg_x = f.pts[0]; seg_y = f.pts[1];
                figs.push(f);
                let fi = figs.len() - 1;
                figure = Some(fi);
                if let Some(gl) = geom_figs { lists[gl].push(fi); }
            } else if eq(nm, "PolyLineSegment") {
                if let Some(fi) = figure { let v = nums(a.get("Points")); figs[fi].pts.extend_from_slice(&v); if v.len() > 1 { seg_x = v[v.len() - 2]; seg_y = v[v.len() - 1]; } }
            } else if eq(nm, "PolyBezierSegment") {
                if let Some(fi) = figure {
                    let v = nums(a.get("Points"));
                    let mut i = 0;
                    while i + 5 < v.len() {
                        bezier_into(&[seg_x, seg_y, v[i], v[i + 1], v[i + 2], v[i + 3], v[i + 4], v[i + 5]], &mut figs[fi].pts);
                        seg_x = v[i + 4]; seg_y = v[i + 5];
                        i += 6;
                    }
                }
            } else if eq(nm, "PolyQuadraticBezierSegment") {
                if let Some(fi) = figure {
                    let v = nums(a.get("Points"));
                    let mut i = 0;
                    while i + 3 < v.len() {
                        let (qx, qy, ex, ey) = (v[i], v[i + 1], v[i + 2], v[i + 3]);
                        bezier_into(&[seg_x, seg_y, seg_x + 2.0 / 3.0 * (qx - seg_x), seg_y + 2.0 / 3.0 * (qy - seg_y), ex + 2.0 / 3.0 * (qx - ex), ey + 2.0 / 3.0 * (qy - ey), ex, ey], &mut figs[fi].pts);
                        seg_x = ex; seg_y = ey;
                        i += 4;
                    }
                }
            } else if eq(nm, "ArcSegment")
                && let Some(fi) = figure {
                    let pt = nums(a.get("Point")); let sz = nums(a.get("Size"));
                    let g = |v: &Vec<f64>, i: usize| v.get(i).copied().unwrap_or(f64::NAN);
                    arc_sample(seg_x, seg_y, g(&sz, 0), g(&sz, 1), num_or0(a.get("RotationAngle")), a.get("IsLargeArc").is_some_and(|v| eq(v, "true")),
                        a.get("SweepDirection").is_some_and(|v| eq(v, "Clockwise")), g(&pt, 0), g(&pt, 1), &mut figs[fi].pts);
                    seg_x = g(&pt, 0); seg_y = g(&pt, 1);
                }
            if !t.close { stack.push(t.name.clone()); }
        }
        if t.close {
            if !t.open { stack.pop(); }
            let nm = t.name.as_slice();
            if eq(nm, "Canvas") { canvases.pop(); }
            else if eq(nm, "PathFigure") { figure = None; }
            else if eq(nm, "PathGeometry") {
                let gl = match geom_figs { Some(g) => g, None => new_list!() };
                if let Some(m) = geom_m {
                    for &fi in &lists[gl] { let p = &mut figs[fi].pts; let mut i = 0; while i + 1 < p.len() { let (x, y) = (p[i], p[i + 1]); p[i] = m[0] * x + m[2] * y + m[4]; p[i + 1] = m[1] * x + m[3] * y + m[5]; i += 2; } }
                }
                if !geom_key.is_empty() { set(&mut geoms, geom_key.clone(), gl); }
                else if let Some(p) = path.as_ref() { let add = lists[gl].clone(); lists[p.figs].extend(add); }
                geom_figs = None; geom_key = Vec::new(); geom_m = None;
            } else if eq(nm, "Path") {
                // 読んでいる途中の Path を図形にして出す
                if let Some(p) = path.take() {
                    let fl = lists[p.figs].clone();
                    if !fl.is_empty() {
                        let tp = top(&canvases, &neg1, &base);
                        let m = match p.m { Some(pm) => mul(&pm, &tp), None => tp };
                        let scale = (m[0] * m[3] - m[1] * m[2]).abs().sqrt();
                        let conv = |a: &[f64]| { let mut v = vec![0.0; a.len()]; let mut i = 0; while i + 1 < a.len() { v[i] = m[0] * a[i] + m[2] * a[i + 1] + m[4]; v[i + 1] = m[1] * a[i] + m[3] * a[i + 1] + m[5]; i += 2; } if a.len() % 2 == 1 { v[a.len() - 1] = f64::NAN; } v };
                        if let Some(bi) = p.img {
                            let br = &ibs[bi];
                            let v = &br.vp;
                            if v.len() == 4 && v.iter().all(|x| x.is_finite()) && v[2] > 0.0 && v[3] > 0.0 {
                                let mut c = [v[0], v[1] + v[3], v[0], v[1], v[0] + v[2], v[1], v[0] + v[2], v[1] + v[3]];
                                if let Some(bm) = br.m { let c0 = c; for i in 0..8 { c[i] = if i % 2 == 1 { bm[1] * c0[i - 1] + bm[3] * c0[i] + bm[5] } else { bm[0] * c0[i] + bm[2] * c0[i + 1] + bm[4] }; } }
                                let cc = conv(&c);
                                o.f.push(4.0); let src = br.src.clone(); o.str(&src); o.f.extend_from_slice(&cc); ops += 1;
                            } else { images += 1.0; }
                        }
                        let loops: Vec<Vec<f64>> = fl.iter().map(|&fi| conv(&figs[fi].pts)).collect();
                        let any_nf = fl.iter().any(|&fi| figs[fi].no_fill);
                        let fill_idx: Vec<usize> = (0..loops.len()).filter(|&i| !any_nf || !figs[fl[i]].no_fill).collect();
                        if let Some(c) = p.fill && c[3] > 0.0 && !is_white(Some(&c)) && !fill_idx.is_empty() {
                            o.f.push(1.0); o.color(&c); o.f.push(fill_idx.len() as f64);
                            for &i in &fill_idx { o.f.push(loops[i].len() as f64); o.f.extend_from_slice(&loops[i]); }
                            ops += 1;
                        }
                        if let Some(c) = p.stroke && c[3] > 0.0 {
                            for (i, l) in loops.iter().enumerate() {
                                o.f.push(2.0); o.color(&c); o.f.push(if p.dash { 1.0 } else { 0.0 }); o.f.push(p.thick * scale); o.f.push(if figs[fl[i]].closed { 1.0 } else { 0.0 });
                                o.f.push(l.len() as f64); o.f.extend_from_slice(l); ops += 1;
                            }
                        }
                    }
                }
            } else if eq(nm, "Glyphs")
                && let Some(g) = glyph.take() {
                    let mut st: S = g.str_.unwrap_or_default();
                    if st.len() >= 2 && st[0] == 0x7B && st[1] == 0x7D { st.drain(..2); }
                    if st.is_empty() { if g.idx { no_text += 1.0; } }
                    else if let Some(c) = g.fill.filter(|c| c[3] != 0.0) {
                        let tp = top(&canvases, &neg1, &base);
                        let m = match g.m { Some(gm) => mul(&gm, &tp), None => tp };
                        let x = m[0] * g.ox + m[2] * g.oy + m[4]; let y = m[1] * g.ox + m[3] * g.oy + m[5];
                        let sx = crate::cad::common::acis::hypot2(m[0], m[1]); let sy = crate::cad::common::acis::hypot2(m[2], m[3]);
                        o.f.push(3.0); o.f.push(x); o.f.push(y); o.f.push(g.em * sy); o.str(&st);
                        o.f.push(atan2(m[1], m[0]) * 180.0 / PI); o.f.push(if sy > 0.0 { sx / sy } else { 1.0 }); o.color(&c);
                        ops += 1;
                    }
                }
        }
    }
    o.f[0] = w_px; o.f[1] = h_px;
    let at = o.s.len(); o.s.extend_from_slice(&pname); o.f[2] = at as f64; o.f[3] = pname.len() as f64;
    o.f[4] = ref_figs; o.f[5] = if capped { 1.0 } else { 0.0 }; o.f[6] = images; o.f[7] = no_text; o.f[8] = ops as f64;
    // 9・10 は使わない (0)
    finish(o);
}}
