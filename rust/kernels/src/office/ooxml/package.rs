//! 【追加 0.9914】Office Open XML (docx・xlsx・pptx・vsdx) の共通の読み (src/office-core/common/prelude.ts の readRels・resolvePart・parseTheme・
//! xlColor・applyTint・mixHex から移した。0.9913 までの TypeScript は tests/unit/ref/ooxml-prelude-ts.ts)。
//! XML は xml.rs で読む。部品の関係 (_rels/*.rels) とテーマ (色・書体・線の太さ) は JSON にして JS に返し、ブック (xlsx.rs) も
//! ここの読みを使う (直す所を 1 か所にする)。

use crate::base::jsnum::js_round;
use crate::set_result;
use crate::base::xml::{eq, json_num, json_str, parse, u, Child, Doc};
use crate::office::ooxml::xmlss::{hex6, jmax, jmin, num};

pub(crate) type S = Vec<u16>;   // UTF-16 の文字

// ---- XML の小道具 (名前空間は見ず、局所名で見る。prelude.ts の ooxml* と同じ) ----
/// ooxmlAttr (局所名の同じ最初の属性)
#[inline(never)]
pub(crate) fn oa<'a>(d: &'a Doc, e: Option<usize>, name: &str) -> Option<&'a [u16]> {
    let e = e?;
    d.els[e].attrs.iter().find(|a| eq(&a.local, name)).map(|a| &a.value[..])
}
/// ooxmlRelId (関係の名前空間 [URI に relationships を含む] の属性)
#[inline(never)]
pub(crate) fn rel_id<'a>(d: &'a Doc, e: Option<usize>, name: &str) -> Option<&'a [u16]> {
    let e = e?;
    let rel = u("relationships");
    d.els[e].attrs.iter().find(|a| eq(&a.local, name) && a.ns.is_some_and(|n| d.nss[n].windows(rel.len()).any(|w| w == &rel[..]))).map(|a| &a.value[..])
}
/// ooxmlChildren
#[inline(never)]
pub(crate) fn kids(d: &Doc, e: Option<usize>, name: Option<&str>) -> Vec<usize> { d.kids(e, name) }
/// ooxmlChild
#[inline(never)]
pub(crate) fn kid(d: &Doc, e: Option<usize>, name: &str) -> Option<usize> { d.kid(e, name) }
/// ooxmlAll (文書の中の、局所名の合う要素を文書の順に。根も入る)
#[inline(never)]
pub(crate) fn all(d: &Doc, name: &str) -> Vec<usize> {
    let mut out = Vec::new();
    let Some(r) = d.root else { return out };
    if eq(&d.els[r].local, name) { out.push(r); }
    let mut stk: Vec<(usize, usize)> = vec![(r, 0)];
    while let Some((e, k)) = stk.pop() {
        let Some(c) = d.els[e].kids.get(k) else { continue };
        stk.push((e, k + 1));
        if let Child::E(x) = c { if eq(&d.els[*x].local, name) { out.push(*x); } stk.push((*x, 0)); }
    }
    out
}
/// 最初の 1 つ (ooxmlAll(…)[0])
pub(crate) fn first(d: &Doc, name: &str) -> Option<usize> { all(d, name).into_iter().next() }
/// ooxmlNum (無い・空・有限の数でなければ d)
pub(crate) fn onum(v: Option<&[u16]>) -> Option<f64> {
    match v { None => None, Some([]) => None, Some(v) => { let n = crate::base::xml::js_number(v); if n.is_finite() { Some(n) } else { None } } }
}
/// 根から壊れている (parseXml が投げるもの: 根が無い・html・parsererror)
pub(crate) fn root_ok(d: &Doc) -> Option<usize> { d.root.filter(|&r| !eq(&d.els[r].local, "html") && !eq(&d.els[r].local, "parsererror")) }
/// 長さ 0 で n = 0 なら空 (部品の受け皿の ptr は 0 のことがある)
pub(crate) unsafe fn slice<'a>(p: *const u16, n: usize) -> &'a [u16] { unsafe { if n == 0 { &[] } else { std::slice::from_raw_parts(p, n) } }}
/// JS の配列の添え字 (整数で 0 以上。-0 も 0)
pub(crate) fn index(i: f64, len: usize) -> Option<usize> { if i >= 0.0 && i.fract() == 0.0 && i < len as f64 { Some(i as usize) } else { None } }

// ---- 部品の関係 (rels) ----
pub(crate) struct Rel { pub id: S, pub ty: S, pub target: S, pub ext: bool }   // 部品の関係 1 つ (番号・種類・行き先・外のファイルか)

/// JS の decodeURIComponent (壊れた % の並び・UTF-8 でない並びは None = URIError)
pub(crate) fn decode_uri(s: &[u16]) -> Option<S> {
    if !s.contains(&0x25) { return Some(s.to_vec()); }
    let hex = |a: u16, b: u16| -> Option<u8> {
        let h = |c: u16| -> Option<u8> { if c < 0x80 { (c as u8 as char).to_digit(16).map(|x| x as u8) } else { None } };
        Some(h(a)? * 16 + h(b)?)
    };
    let n = s.len();
    let mut out = Vec::with_capacity(n);
    let mut k = 0;
    while k < n {
        let c = s[k];
        if c != 0x25 { out.push(c); k += 1; continue; }
        if k + 2 >= n { return None; }
        let b = hex(s[k + 1], s[k + 2])?;
        k += 2;
        if b < 0x80 { out.push(b as u16); k += 1; continue; }
        let cnt = b.leading_ones() as usize;
        if !(2..=4).contains(&cnt) { return None; }
        if k + 3 * (cnt - 1) >= n { return None; }
        let mut oct = vec![b];
        for _ in 1..cnt {
            k += 1;
            if s[k] != 0x25 { return None; }
            let b2 = hex(s[k + 1], s[k + 2])?;
            if b2 & 0xC0 != 0x80 { return None; }
            k += 2;
            oct.push(b2);
        }
        let ch = std::str::from_utf8(&oct).ok()?.chars().next()?;
        let mut buf = [0u16; 2];
        out.extend_from_slice(ch.encode_utf16(&mut buf));
        k += 1;
    }
    Some(out)
}
/// prelude.ts の resolvePart (関係の Target を、元の部品の場所から見た書庫の中の名前に。../ と / 始まりを解く)
pub(crate) fn resolve_part(base: &[u16], target: &[u16]) -> S {
    let t: S = decode_uri(target).unwrap_or_else(|| target.to_vec()).into_iter().map(|c| if c == 0x5C { 0x2F } else { c }).collect();
    if t.first() == Some(&0x2F) { return t[1..].to_vec(); }
    let mut parts: Vec<&[u16]> = base.split(|&c| c == 0x2F).collect();
    parts.pop();
    for seg in t.split(|&c| c == 0x2F) {
        if eq(seg, "..") { parts.pop(); } else if !eq(seg, ".") && !seg.is_empty() { parts.push(seg); }
    }
    let mut out = S::new();
    for (i, p) in parts.iter().enumerate() { if i > 0 { out.push(0x2F); } out.extend_from_slice(p); }
    out
}
/// 関係の XML (part の _rels/….rels) を読む。並びは Map と同じ (同じ Id は前の場所のまま後のもので置き換える)。根から壊れていれば None
pub(crate) fn rels_of(text: &[u16], part: &[u16]) -> Option<Vec<Rel>> {
    let d = parse(text);
    root_ok(&d)?;
    let mut out: Vec<Rel> = Vec::new();
    let mut seen: std::collections::HashMap<Vec<u16>, usize> = std::collections::HashMap::new();   // Id → out の番号 (同じ Id は後の方)
    for r in all(&d, "Relationship") {
        let ty = d.attr(r, &u("Type")).unwrap_or(&[]);
        let target = d.attr(r, &u("Target")).unwrap_or(&[]);
        let ext = d.attr(r, &u("TargetMode")).is_some_and(|m| eq(m, "External"));
        let Some(id) = d.attr(r, &u("Id")).filter(|x| !x.is_empty()) else { continue };
        let ty = ty[ty.iter().rposition(|&c| c == 0x2F).map_or(0, |i| i + 1)..].to_vec();
        let target = if ext { target.to_vec() } else { resolve_part(part, target) };
        let rel = Rel { id: id.to_vec(), ty, target, ext };
        match seen.get(&rel.id) { Some(&i) => out[i] = rel, None => { seen.insert(rel.id.clone(), out.len()); out.push(rel); } }
    }
    Some(out)
}
pub(crate) fn rel_get<'a>(rels: &'a [Rel], id: &[u16]) -> Option<&'a Rel> { rels.iter().find(|r| r.id == id) }   // 関係の表から id のものを探す

/// 部品の関係を JSON の [[Id, 種類, 行き先, 外か], …] にする。part は関係の元の部品の名前。-1 = 根から壊れている
#[unsafe(no_mangle)]
pub unsafe extern "C" fn ooxml_rels(tp: *const u16, tn: usize, pp: *const u16, pn: usize) -> i32 { unsafe {
    let Some(rels) = rels_of(slice(tp, tn), slice(pp, pn)) else { return -1 };
    let mut s = String::from("[");
    for (i, r) in rels.iter().enumerate() {
        if i > 0 { s.push(','); }
        s.push('['); json_str(&mut s, &r.id); s.push(','); json_str(&mut s, &r.ty); s.push(','); json_str(&mut s, &r.target);
        s.push_str(if r.ext { ",true]" } else { ",false]" });
    }
    s.push(']');
    set_result(s.into_bytes());
    0
}}

// ---- テーマ ----
pub(crate) struct Theme { pub colors: Vec<(S, S)>, pub fonts: [Option<S>; 4], pub line_w: Vec<f64> }   // テーマ (色の名前と値・書体 4 つ・線の太さ)
impl Theme {
    pub(crate) fn color(&self, k: &str) -> Option<&S> { self.colors.iter().find(|c| eq(&c.0, k)).map(|c| &c.1) }   // テーマの色の表から名前 k の色を引く
}
/// prelude.ts の parseTheme (d が None なら既定のテーマ)
pub(crate) fn theme_of(d: Option<&Doc>) -> Theme {
    let def = [("dk1", "#000000"), ("lt1", "#FFFFFF"), ("dk2", "#44546A"), ("lt2", "#E7E6E6"), ("accent1", "#4472C4"), ("accent2", "#ED7D31"),
        ("accent3", "#A5A5A5"), ("accent4", "#FFC000"), ("accent5", "#5B9BD5"), ("accent6", "#70AD47"), ("hlink", "#0563C1"), ("folHlink", "#954F72")];
    let mut th = Theme { colors: def.iter().map(|(k, v)| (u(k), u(v))).collect(), fonts: [None, None, None, None], line_w: vec![9525.0, 19050.0, 28575.0] };
    let Some(d) = d else { return th };
    for c in kids(d, first(d, "clrScheme"), None) {
        let v = kid(d, Some(c), "srgbClr");
        let sys = kid(d, Some(c), "sysClr");
        let hex = if v.is_some() { hex6(oa(d, v, "val")) } else if sys.is_some() { hex6(oa(d, sys, "lastClr")) } else { None };
        let Some(hex) = hex else { continue };
        let k = &d.els[c].local;
        if eq(k, "__proto__") { continue; }   // JS の物に __proto__ を入れても性質にならない
        if let Some(e) = th.colors.iter_mut().find(|e| &e.0 == k) { e.1 = hex; } else { th.colors.push((k.clone(), hex)); }
    }
    let fs = first(d, "fontScheme");
    let pick = |f: Option<usize>| -> (Option<S>, Option<S>) {
        if f.is_none() { return (None, None); }
        let lat = oa(d, kid(d, f, "latin"), "typeface").filter(|x| !x.is_empty()).map(|x| x.to_vec());
        let mut ea = oa(d, kid(d, f, "ea"), "typeface").filter(|x| !x.is_empty()).map(|x| x.to_vec());
        if ea.is_none() { for x in kids(d, f, Some("font")) { if oa(d, Some(x), "script").is_some_and(|s| eq(s, "Jpan")) { ea = oa(d, Some(x), "typeface").map(|x| x.to_vec()); } } }
        (lat, ea)
    };
    let (a, b) = pick(kid(d, fs, "majorFont"));
    let (c, e) = pick(kid(d, fs, "minorFont"));
    th.fonts = [a, b, c, e];
    let ws: Vec<f64> = kids(d, first(d, "lnStyleLst"), Some("ln")).into_iter().map(|l| num(oa(d, Some(l), "w"), 9525.0)).collect();
    if !ws.is_empty() { th.line_w = ws; }
    th
}
fn opt_str(s: &mut String, v: &Option<S>) { match v { Some(v) => json_str(s, v), None => s.push_str("null") } }   // 文字か null を JSON で足す
pub(crate) fn theme_json(s: &mut String, th: &Theme) {   // テーマ (色・フォント) を JSON で足す
    s.push_str("{\"colors\":{");
    for (i, (k, v)) in th.colors.iter().enumerate() { if i > 0 { s.push(','); } json_str(s, k); s.push(':'); json_str(s, v); }
    s.push_str("},\"fonts\":{");
    for (i, k) in ["majorLatin", "majorEa", "minorLatin", "minorEa"].iter().enumerate() {
        if i > 0 { s.push(','); }
        s.push('"'); s.push_str(k); s.push_str("\":"); opt_str(s, &th.fonts[i]);
    }
    s.push_str("},\"lineW\":[");
    for (i, w) in th.line_w.iter().enumerate() { if i > 0 { s.push(','); } json_num(s, *w); }
    s.push_str("]}");
}
/// テーマの XML を読む (has = 0 なら部品が無い = 既定のテーマ)。-1 = 根から壊れている
#[unsafe(no_mangle)]
pub unsafe extern "C" fn ooxml_theme(tp: *const u16, tn: usize, has: u32) -> i32 { unsafe {
    let d = if has != 0 { let d = parse(slice(tp, tn)); if root_ok(&d).is_none() { return -1; } Some(d) } else { None };
    let mut s = String::new();
    theme_json(&mut s, &theme_of(d.as_ref()));
    set_result(s.into_bytes());
    0
}}

// ---- 色 ----
fn rgb_of(hex: &[u16]) -> [f64; 3] {   // #RRGGBB を赤・緑・青の数に
    // parseInt(hex.slice(1), 16) (頭の 16 進の字だけ読む。"#NANNANNAN" [toHex の NaN] は NaN で、ビットの演算で 0 になる)
    let mut n: u32 = 0;
    for &c in hex.get(1..).unwrap_or(&[]) {
        let Some(x) = (if c < 0x80 { (c as u8 as char).to_digit(16) } else { None }) else { break };
        n = n.wrapping_mul(16).wrapping_add(x);
    }
    [((n >> 16) & 255) as f64, ((n >> 8) & 255) as f64, (n & 255) as f64]
}
/// prelude.ts の toHex (Math.round して 0〜255 に収める。NaN は "NaN" の字になる)
pub(crate) fn to_hex(r: f64, g: f64, b: f64) -> S {
    let mut s = String::from("#");
    for v in [r, g, b] {
        let x = jmax(0.0, jmin(255.0, js_round(v)));
        if x.is_nan() { s.push_str("NaN"); } else { s.push_str(&format!("{:02x}", x as u32)); }
    }
    u(&s.to_uppercase())
}
fn rgb_to_hsl(r: f64, g: f64, b: f64) -> [f64; 3] {   // RGB (0〜255) を HSL にする
    let (r, g, b) = (r / 255.0, g / 255.0, b / 255.0);
    let mx = jmax(jmax(r, g), b);
    let mn = jmin(jmin(r, g), b);
    let mut hh = 0.0;
    let mut s = 0.0;
    let l = (mx + mn) / 2.0;
    if mx != mn {
        let d = mx - mn;
        s = if l > 0.5 { d / (2.0 - mx - mn) } else { d / (mx + mn) };
        hh = if mx == r { (g - b) / d + if g < b { 6.0 } else { 0.0 } } else if mx == g { (b - r) / d + 2.0 } else { (r - g) / d + 4.0 };
        hh /= 6.0;
    }
    [hh, s, l]
}
fn hsl_to_rgb(hh: f64, s: f64, l: f64) -> [f64; 3] {   // HSL を RGB (0〜255) にする
    if s == 0.0 { return [l * 255.0, l * 255.0, l * 255.0]; }
    let f = |p: f64, q: f64, mut t: f64| -> f64 {
        if t < 0.0 { t += 1.0; }
        if t > 1.0 { t -= 1.0; }
        if t < 1.0 / 6.0 { return p + (q - p) * 6.0 * t; }
        if t < 1.0 / 2.0 { return q; }
        if t < 2.0 / 3.0 { return p + (q - p) * (2.0 / 3.0 - t) * 6.0; }
        p
    };
    let q = if l < 0.5 { l * (1.0 + s) } else { l + s - l * s };
    let p = 2.0 * l - q;
    [f(p, q, hh + 1.0 / 3.0) * 255.0, f(p, q, hh) * 255.0, f(p, q, hh - 1.0 / 3.0) * 255.0]
}
/// Excel の tint (−1〜1)。明るさだけを動かす
pub(crate) fn apply_tint(hex: &[u16], tint: f64) -> S {
    if hex.is_empty() || tint == 0.0 { return hex.to_vec(); }
    let [r, g, b] = rgb_of(hex);
    let [hh, s, mut l] = rgb_to_hsl(r, g, b);
    l = if tint < 0.0 { l * (1.0 + tint) } else { l * (1.0 - tint) + tint };
    let [r, g, b] = hsl_to_rgb(hh, s, l);
    to_hex(r, g, b)
}
/// prelude.ts の mixHex
pub(crate) fn mix_hex(hex: &[u16], other: &[u16], ratio: f64) -> S {
    let a = rgb_of(hex);
    let b = rgb_of(other);
    to_hex(a[0] + (b[0] - a[0]) * ratio, a[1] + (b[1] - a[1]) * ratio, a[2] + (b[2] - a[2]) * ratio)
}
/// Excel の色番号 (indexed)。64 = 文字の既定色、65 = 背景の既定色
pub(crate) const XL_INDEXED: [&str; 64] = ["000000", "FFFFFF", "FF0000", "00FF00", "0000FF", "FFFF00", "FF00FF", "00FFFF",
    "000000", "FFFFFF", "FF0000", "00FF00", "0000FF", "FFFF00", "FF00FF", "00FFFF", "800000", "008000", "000080", "808000",
    "800080", "008080", "C0C0C0", "808080", "9999FF", "993366", "FFFFCC", "CCFFFF", "660066", "FF8080", "0066CC", "CCCCFF",
    "000080", "FF00FF", "FFFF00", "00FFFF", "800080", "800000", "008080", "0000FF", "00CCFF", "CCFFFF", "CCFFCC", "FFFF99",
    "99CCFF", "FF99CC", "CC99FF", "FFCC99", "3366FF", "33CCCC", "99CC00", "FFCC00", "FF9900", "FF6600", "666699", "969696",
    "003366", "339966", "003300", "333300", "993300", "993366", "333399", "333333"];
pub(crate) const THEME_KEYS: [&str; 12] = ["lt1", "dk1", "lt2", "dk2", "accent1", "accent2", "accent3", "accent4", "accent5", "accent6", "hlink", "folHlink"];
/// prelude.ts の xlColor (Excel の色指定 <color rgb|theme|indexed tint> → #RRGGBB)
pub(crate) fn xl_color(d: &Doc, el: Option<usize>, theme: Option<&Theme>, indexed: Option<&Vec<Option<S>>>) -> Option<S> {
    el?;
    if oa(d, el, "auto").is_some_and(|a| eq(a, "1") || eq(a, "true")) { return None; }
    let rgb = oa(d, el, "rgb").filter(|x| !x.is_empty());
    let c: Option<S> = if let Some(rgb) = rgb { hex6(Some(rgb)) }
    else if oa(d, el, "theme").is_some() {
        let i = num(oa(d, el, "theme"), 0.0);
        match (index(i, THEME_KEYS.len()), theme) { (Some(k), Some(th)) => th.color(THEME_KEYS[k]).cloned(), _ => None }
    } else if oa(d, el, "indexed").is_some() {
        let i = num(oa(d, el, "indexed"), 64.0);
        if i == 64.0 || i == 65.0 { return None; }
        let own = indexed.and_then(|ix| index(i, ix.len()).and_then(|k| ix[k].clone()));
        own.or_else(|| index(i, 64).map(|k| { let mut h = u("#"); h.extend(u(XL_INDEXED[k])); h }))
    } else { None };
    let tint = num(oa(d, el, "tint"), 0.0);
    match c { Some(c) if !c.is_empty() && tint != 0.0 => Some(apply_tint(&c, tint)), c => c }
}

// ---- DrawingML の色 (prelude.ts の dmlColor・lumModOff と同じ。【追加 0.9991】グラフ [dml_chart.rs] が使う。図形の読み [dml.ts] を移したら prelude.ts の方は消す) ----
#[link(wasm_import_module = "env")]
unsafe extern "C" {
    fn js_pow(x: f64, y: f64) -> f64;   // JS の Math.pow を呼ぶ (wasm の外の部品)
}
fn clamp01(x: f64) -> f64 { jmax(0.0, jmin(1.0, if x.is_finite() { x } else { 0.0 })) }   // 0〜1 に収める (有限でなければ 0)
fn linear_to_srgb(x: f64) -> f64 { let x = clamp01(x); if x <= 0.0031308 { 12.92 * x } else { 1.055 * unsafe { js_pow(x, 1.0 / 2.4) } - 0.055 } }   // 線形の明るさ (0〜1) を sRGB に
/// hslMod (k: 0 色相・1 彩度・2 明度)
fn hsl_mod(hex: &[u16], k: usize, f: impl Fn(f64) -> f64) -> S {
    let [r, g, b] = rgb_of(hex);
    let mut hsl = rgb_to_hsl(r, g, b);
    let x = f(hsl[k]);
    hsl[k] = if k == 0 { ((x % 1.0) + 1.0) % 1.0 } else { clamp01(x) };
    let [r, g, b] = hsl_to_rgb(hsl[0], hsl[1], hsl[2]);
    to_hex(r, g, b)
}
/// prelude.ts の lumModOff
pub(crate) fn lum_mod_off(hex: &[u16], m: f64, off: f64) -> S {
    let [r, g, b] = rgb_of(hex);
    let [hh, s, l] = rgb_to_hsl(r, g, b);
    let [r, g, b] = hsl_to_rgb(hh, s, jmax(0.0, jmin(1.0, l * m + off)));
    to_hex(r, g, b)
}
const PRST_CLR: [(&str, &str); 14] = [("black", "#000000"), ("white", "#FFFFFF"), ("red", "#FF0000"), ("green", "#008000"), ("blue", "#0000FF"), ("yellow", "#FFFF00"),
    ("gray", "#808080"), ("grey", "#808080"), ("orange", "#FFA500"), ("lightGray", "#D3D3D3"), ("darkGray", "#A9A9A9"), ("navy", "#000080"), ("cyan", "#00FFFF"), ("magenta", "#FF00FF")];
/// 【追加 0.13901】DrawingML の百分率 (10 万分率の整数か、Strict 形式の "75%")
fn pct_num(v: Option<&[u16]>, d: f64) -> f64 {
    match v.and_then(|v| v.strip_suffix(&[0x25])) { Some(n) => num(Some(n), d / 1000.0) * 1000.0, None => num(v, d) }
}
/// prelude.ts の dmlColor (el は solidFill などの親。子の色要素を読み、色の変え方を書いた順に当てる)。(色, 不透明度)
pub(crate) fn dml_color(d: &Doc, el: Option<usize>, theme: Option<&Theme>, ph_clr: Option<&[u16]>) -> Option<(S, f64)> {
    el?;
    let mut c: Option<S> = None;
    let mut node = None;
    for k in kids(d, el, None) {
        let n = &d.els[k].local;
        let at = |name: &str| oa(d, Some(k), name);
        if eq(n, "srgbClr") { c = hex6(at("val")); node = Some(k); break; }
        if eq(n, "scrgbClr") { let g = |x: &str| linear_to_srgb(pct_num(at(x), 0.0) / 100000.0) * 255.0; c = Some(to_hex(g("r"), g("g"), g("b"))); node = Some(k); break; }
        if eq(n, "hslClr") {
            let [r, g, b] = hsl_to_rgb(((num(at("hue"), 0.0) / 60000.0 / 360.0) % 1.0 + 1.0) % 1.0, clamp01(pct_num(at("sat"), 0.0) / 100000.0), clamp01(pct_num(at("lum"), 0.0) / 100000.0));
            c = Some(to_hex(r, g, b)); node = Some(k); break;
        }
        if eq(n, "sysClr") { c = Some(hex6(at("lastClr")).unwrap_or_else(|| u(if at("val").is_some_and(|v| eq(v, "window")) { "#FFFFFF" } else { "#000000" }))); node = Some(k); break; }
        if eq(n, "prstClr") {
            let v = at("val");
            c = Some(u(PRST_CLR.iter().find(|p| v.is_some_and(|v| eq(v, p.0))).map_or("#000000", |p| p.1)));
            node = Some(k); break;
        }
        if eq(n, "schemeClr") {
            let v0 = at("val").unwrap_or(&[]);
            let v: &[u16] = &if eq(v0, "tx1") { u("dk1") } else if eq(v0, "bg1") { u("lt1") } else if eq(v0, "tx2") { u("dk2") } else if eq(v0, "bg2") { u("lt2") } else { v0.to_vec() };
            c = if eq(v, "phClr") { ph_clr.map(|p| p.to_vec()) } else { theme.and_then(|t| t.colors.iter().find(|e| e.0 == v).map(|e| e.1.clone())).filter(|x| !x.is_empty()) };
            node = Some(k); break;
        }
    }
    let mut c = c.filter(|x| !x.is_empty())?;
    let node = node?;
    let mut alpha = 1.0;
    for m in kids(d, Some(node), None) {
        let raw = pct_num(oa(d, Some(m), "val"), 100000.0);
        let v = raw / 100000.0;
        let n = &d.els[m].local;
        let name = String::from_utf16_lossy(n);
        match name.as_str() {
            "lumMod" => c = hsl_mod(&c, 2, |l| l * v),
            "lumOff" => c = hsl_mod(&c, 2, |l| l + v),
            "satMod" => c = hsl_mod(&c, 1, |x| x * v),
            "satOff" => c = hsl_mod(&c, 1, |x| x + v),
            "hueMod" => c = hsl_mod(&c, 0, |x| x * v),
            "hueOff" => c = hsl_mod(&c, 0, |x| x + raw / 60000.0 / 360.0),
            "comp" => c = hsl_mod(&c, 0, |x| x + 0.5),
            "inv" => { let [r, g, b] = rgb_of(&c); c = to_hex(255.0 - r, 255.0 - g, 255.0 - b); }
            "gray" => { let [r, g, b] = rgb_of(&c); let y = 0.299 * r + 0.587 * g + 0.114 * b; c = to_hex(y, y, y); }
            "tint" => c = mix_hex(&c, &u("#FFFFFF"), 1.0 - v),
            "shade" => c = mix_hex(&c, &u("#000000"), 1.0 - v),
            "alpha" => alpha = clamp01(v),
            "alphaMod" => alpha = clamp01(alpha * v),
            "alphaOff" => alpha = clamp01(alpha + v),
            _ => {}
        }
    }
    Some((c, alpha))
}
/// JS の側から渡されたテーマの色 (名前と色を U+0001 で区切って並べたもの) をテーマにする
pub(crate) fn theme_from_pairs(t: &[u16]) -> Theme {
    let parts: Vec<&[u16]> = t.split(|&c| c == 1).collect();
    let mut colors = Vec::new();
    let mut i = 0;
    while i + 1 < parts.len() { colors.push((parts[i].to_vec(), parts[i + 1].to_vec())); i += 2; }
    Theme { colors, fonts: [None, None, None, None], line_w: Vec::new() }
}
