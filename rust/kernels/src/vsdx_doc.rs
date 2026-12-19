//! 【追加 0.11516】Visio 2013 以降の図面 (.vsdx・.vsdm・.vssx・.vstx) と .vdx の XML の部品を読む (src/office-core/visio/vsdx.ts から移した。
//! 0.11515 までの TypeScript は tests/unit/ref/visio-11516/vsdx.ts)。
//!
//! XML は JS の DOMParser が読んだ木を prelude.ts の elTree の字にして渡す (壊れた XML の扱いをブラウザーと同じにするため。dml_sp.rs の tree_doc)。
//! 部品ごとに 1 回呼び、結果は JSON (RESULT)。ZIP から部品を読む所・関係 (rels) の表・貼った画像のバイトを ZIP から読む所・画像の種類の見分けは JS。
//! 名前は局所名だけを見る (prelude.ts の ooxmlChild・ooxmlAttr と同じ)。数は JS の Number と Number.isInteger の決まり。

use crate::dml_sp::tree_doc;
use crate::jsutil::js_num_str;
use crate::ooxml::{kid, kids, oa, rel_id, S};
use crate::xml::{eq, js_number, js_ws, json_str, trim, Child, Doc};

/// 入れた順を保つ表 (JS の Map の set: 同じ鍵は値だけ替えて場所はそのまま)
struct OMap<V> { keys: Vec<S>, vals: Vec<V> }
impl<V> OMap<V> {
    fn new() -> Self { OMap { keys: Vec::new(), vals: Vec::new() } }
    fn set(&mut self, k: &[u16], v: V) {
        match self.keys.iter().position(|x| x.as_slice() == k) { Some(i) => self.vals[i] = v, None => { self.keys.push(k.to_vec()); self.vals.push(v); } }
    }
    fn len(&self) -> usize { self.keys.len() }
}
struct Row { t: S, del: bool, cells: OMap<S> }
struct Sec { n: S, ix: S, del: bool, cells: OMap<S>, rows: OMap<Row> }
struct Sheet { cells: OMap<S>, secs: OMap<Sec> }

/// intOrNull (null・空は null、Number が整数でなければ null)
fn int_or_null(v: Option<&[u16]>) -> Option<f64> {
    let v = v?;
    if v.is_empty() { return None; }
    let n = js_number(v);
    if n.is_finite() && n.trunc() == n { Some(n) } else { None }
}
fn jn(o: &mut String, v: f64) { if v == 0.0 && v.is_sign_negative() { o.push_str("-0"); } else { o.push_str(&js_num_str(v)); } }
fn jon(o: &mut String, v: Option<f64>) { match v { Some(x) => jn(o, x), None => o.push_str("null") } }
fn js(o: &mut String, s: &[u16]) { json_str(o, s); }
fn jos(o: &mut String, s: Option<&[u16]>) { match s { Some(x) => js(o, x), None => o.push_str("null") } }
/// a || b (空の文字は偽)
fn or<'a>(a: Option<&'a [u16]>, b: Option<&'a [u16]>) -> Option<&'a [u16]> { match a { Some(x) if !x.is_empty() => Some(x), _ => b } }
fn truthy(a: Option<&[u16]>) -> Option<&[u16]> { a.filter(|x| !x.is_empty()) }

/// /^\s*(NURBS|POLYLINE)\s*\(/i
fn nurbs_or_poly(f: &[u16]) -> bool {
    let mut i = 0;
    while i < f.len() && js_ws(f[i]) { i += 1; }
    let up = |c: u16| if (0x61..=0x7A).contains(&c) { c - 32 } else { c };
    let mut hit = false;
    for w in ["NURBS", "POLYLINE"] {
        if f.len() >= i + w.len() && f[i..i + w.len()].iter().zip(w.bytes()).all(|(&c, b)| up(c) == b as u16) { i += w.len(); hit = true; break; }
    }
    if !hit { return false; }
    while i < f.len() && js_ws(f[i]) { i += 1; }
    i < f.len() && f[i] == 0x28
}
/// Cell・Section・Row を読む (シェイプ・スタイル・ページのシートで共通)
fn read_sheet(d: &Doc, el: usize) -> Sheet {
    let mut sh = Sheet { cells: OMap::new(), secs: OMap::new() };
    for c in kids(d, Some(el), None) {
        let ln = &d.els[c].local;
        if eq(ln, "Cell") {
            if let (Some(n), Some(v)) = (oa(d, Some(c), "N"), oa(d, Some(c), "V")) { sh.cells.set(n, v.to_vec()); }
        } else if eq(ln, "Section") {
            let n = oa(d, Some(c), "N").unwrap_or(&[]).to_vec();
            let ix = oa(d, Some(c), "IX").unwrap_or(&[]).to_vec();
            let mut sec = Sec { n: n.clone(), ix: ix.clone(), del: oa(d, Some(c), "Del").is_some_and(|x| eq(x, "1")), cells: OMap::new(), rows: OMap::new() };
            for r in kids(d, Some(c), None) {
                let rl = &d.els[r].local;
                if eq(rl, "Cell") {
                    if let (Some(cn), Some(cv)) = (oa(d, Some(r), "N"), oa(d, Some(r), "V")) { sec.cells.set(cn, cv.to_vec()); }
                    continue;
                }
                if !eq(rl, "Row") { continue; }
                let mut row = Row { t: oa(d, Some(r), "T").unwrap_or(&[]).to_vec(), del: oa(d, Some(r), "Del").is_some_and(|x| eq(x, "1")), cells: OMap::new() };
                for rc in kids(d, Some(r), Some("Cell")) {
                    let Some(cn) = oa(d, Some(rc), "N") else { continue };
                    let cv = oa(d, Some(rc), "V");
                    let f = oa(d, Some(rc), "F");
                    // NURBSTo の E・PolylineTo の A は値ではなく式 (NURBS(…)・POLYLINE(…)) に点が入る
                    if let Some(f) = truthy(f).filter(|f| nurbs_or_poly(f)) { row.cells.set(cn, f.to_vec()); }
                    else if let Some(v) = cv { row.cells.set(cn, v.to_vec()); }
                    else if let Some(f) = f.filter(|f| !eq(f, "Inh") && !eq(f, "No Formula")) { row.cells.set(cn, f.to_vec()); }
                }
                let key = match oa(d, Some(r), "IX").or_else(|| oa(d, Some(r), "N")) { Some(k) => k.to_vec(), None => js_num_str(sec.rows.len() as f64).encode_utf16().collect() };
                sec.rows.set(&key, row);
            }
            let mut key = n; key.push(0x3A); key.extend_from_slice(&ix);
            sh.secs.set(&key, sec);
        }
    }
    sh
}
fn j_sheet(o: &mut String, sh: &Sheet) {
    j_cells(o, &sh.cells);
    o.push_str(",[");
    for (i, (k, s)) in sh.secs.keys.iter().zip(&sh.secs.vals).enumerate() {
        if i > 0 { o.push(','); }
        o.push('['); js(o, k); o.push(','); js(o, &s.n); o.push(','); js(o, &s.ix); o.push_str(if s.del { ",1," } else { ",0," });
        j_cells(o, &s.cells); o.push_str(",[");
        for (j, (rk, r)) in s.rows.keys.iter().zip(&s.rows.vals).enumerate() {
            if j > 0 { o.push(','); }
            o.push('['); js(o, rk); o.push(','); js(o, &r.t); o.push_str(if r.del { ",1," } else { ",0," }); j_cells(o, &r.cells); o.push(']');
        }
        o.push_str("]]");
    }
    o.push(']');
}
fn j_cells(o: &mut String, c: &OMap<S>) {
    o.push('[');
    for (i, (k, v)) in c.keys.iter().zip(&c.vals).enumerate() { if i > 0 { o.push(','); } o.push('['); js(o, k); o.push(','); js(o, v); o.push(']'); }
    o.push(']');
}
/// <Text> の中身を、Character (cp)・Paragraph (pp) の印ごとに分ける。fld は表示の値がそのまま入っている
fn read_text(d: &Doc, el: usize, o: &mut String) {
    fn walk(d: &Doc, e: usize, cp: &mut S, pp: &mut S, o: &mut String, first: &mut bool) {
        for c in &d.els[e].kids {
            let push = |o: &mut String, first: &mut bool, t: &[u16], cp: &S, pp: &S| {
                if !*first { o.push(','); }
                *first = false;
                o.push('['); js(o, t); o.push(','); js(o, cp); o.push(','); js(o, pp); o.push(']');
            };
            match c {
                Child::T(t) | Child::C(t) => { if !t.is_empty() { push(o, first, t, cp, pp); } }
                Child::E(x) => {
                    let ln = &d.els[*x].local;
                    if eq(ln, "cp") { *cp = oa(d, Some(*x), "IX").unwrap_or(&[0x30]).to_vec(); }
                    else if eq(ln, "pp") { *pp = oa(d, Some(*x), "IX").unwrap_or(&[0x30]).to_vec(); }
                    else if eq(ln, "fld") { let t = d.text(*x); if !t.is_empty() { push(o, first, &t, cp, pp); } }
                    else { walk(d, *x, cp, pp, o, first); }
                }
            }
        }
    }
    let (mut cp, mut pp) = (vec![0x30u16], vec![0x30u16]);
    let mut first = true;
    o.push('[');
    walk(d, el, &mut cp, &mut pp, o, &mut first);
    o.push(']');
}
/// atob (forgiving-base64)。空白は先に除いてある
fn atob(s: &[u16]) -> Option<Vec<u8>> {
    let mut s = s;
    if s.len() % 4 == 0 {
        if s.ends_with(&[0x3D, 0x3D]) { s = &s[..s.len() - 2]; } else if s.ends_with(&[0x3D]) { s = &s[..s.len() - 1]; }
    }
    if s.len() % 4 == 1 { return None; }
    let val = |c: u16| -> Option<u32> {
        Some(match c { 0x41..=0x5A => c - 0x41, 0x61..=0x7A => c - 0x61 + 26, 0x30..=0x39 => c - 0x30 + 52, 0x2B => 62, 0x2F => 63, _ => return None } as u32)
    };
    let mut out = Vec::with_capacity(s.len() * 3 / 4);
    let (mut acc, mut bits) = (0u32, 0u32);
    for &c in s {
        acc = (acc << 6) | val(c)?;
        bits += 6;
        if bits >= 8 { bits -= 8; out.push((acc >> bits) as u8); acc &= (1 << bits) - 1; }
    }
    Some(out)
}

struct Ctx { count: f64, limit: f64, bytes: Vec<u8> }
/// vsdx の Shape 要素 1 つを読む。数が上限を超えたら null (数えるのは前と同じく超えた 1 つも)
fn read_shape(d: &Doc, el: usize, cx: &mut Ctx, depth: u32, o: &mut String) -> bool {
    cx.count += 1.0;
    if cx.count > cx.limit { return false; }
    let a = |n: &str| oa(d, Some(el), n);
    o.push('[');
    jn(o, int_or_null(a("ID")).unwrap_or(-1.0)); o.push(',');
    let ty = truthy(a("Type")).map(|x| x.to_vec()).unwrap_or_else(|| crate::xml::u("Shape"));
    js(o, &ty); o.push(',');
    for n in ["Master", "MasterShape", "LineStyle", "FillStyle", "TextStyle"] { jon(o, int_or_null(a(n))); o.push(','); }
    j_sheet(o, &read_sheet(d, el)); o.push(',');
    match kid(d, Some(el), "Text") { Some(t) => read_text(d, t, o), None => o.push_str("null") }
    o.push_str(",[");
    if depth < 32 {
        let sh = kid(d, Some(el), "Shapes");
        let mut first = true;
        if sh.is_some() {
            for c in kids(d, sh, Some("Shape")) {
                let mark = o.len();
                if !first { o.push(','); }
                if read_shape(d, c, cx, depth + 1, o) { first = false; } else { o.truncate(mark); }
            }
        }
    }
    o.push_str("],");
    match kid(d, Some(el), "ForeignData") {
        None => o.push_str("null"),
        Some(fd) => {
            let rel = kid(d, Some(fd), "Rel");
            let rid = rel.and_then(|r| rel_id(d, Some(r), "id"));
            o.push('['); jos(o, rid); o.push(',');
            // .vdx の形 (中身を base64 で持つ)
            let tc = d.text(fd);
            let t = trim(&tc);
            let b64 = !tc.is_empty() && !t.is_empty() && t.iter().all(|&c| matches!(c, 0x41..=0x5A | 0x61..=0x7A | 0x30..=0x39 | 0x2B | 0x2F | 0x3D) || js_ws(c));
            if !b64 { o.push_str("null"); }
            else {
                let s: Vec<u16> = tc.iter().copied().filter(|&c| !js_ws(c)).collect();
                match atob(&s) {
                    Some(b) => { o.push('['); jn(o, cx.bytes.len() as f64); o.push(','); jn(o, b.len() as f64); o.push(']'); cx.bytes.extend_from_slice(&b); }
                    None => o.push_str("-1"),
                }
            }
            o.push(','); jos(o, oa(d, Some(fd), "ForeignType")); o.push(']');
        }
    }
    o.push(']');
    true
}

static mut BYTES: Vec<u8> = Vec::new();

/// XML の部品 1 つを読む。t は elTree の字 (UTF-16)。kind: 0 文書 (スタイル・色・書体)、1 マスターの一覧、2 図形の部品 (マスター・ページの中身)、
/// 3 ページの一覧。count は今までの図形の数、limit は図形の上限 (2)・マスターかページの上限 (1・3。上限 + 1 個まで返す)。
#[no_mangle]
pub unsafe extern "C" fn vsdx_part(t: *const u16, n: usize, kind: u32, count: f64, limit: f64) {
    let t = if n == 0 { &[][..] } else { std::slice::from_raw_parts(t, n) };
    let (d, tops) = tree_doc(t);
    let root = tops.first().copied().flatten();
    let mut o = String::new();
    match kind {
        0 => {
            o.push_str("{\"st\":[");
            let mut first = true;
            for st in kids(&d, kid(&d, root, "StyleSheets"), Some("StyleSheet")) {
                let Some(id) = int_or_null(oa(&d, Some(st), "ID")) else { continue };
                if !first { o.push(','); }
                first = false;
                o.push('['); jn(&mut o, id);
                for k in ["LineStyle", "FillStyle", "TextStyle"] { o.push(','); jon(&mut o, int_or_null(oa(&d, Some(st), k))); }
                o.push(','); j_sheet(&mut o, &read_sheet(&d, st)); o.push(']');
            }
            o.push_str("],\"co\":[");
            first = true;
            for c in kids(&d, kid(&d, root, "Colors"), Some("ColorEntry")) {
                let ix = int_or_null(oa(&d, Some(c), "IX"));
                let rgb = truthy(oa(&d, Some(c), "RGB"));
                if let (Some(ix), Some(rgb)) = (ix, rgb) {
                    if ix >= 0.0 && ix < 4096.0 { if !first { o.push(','); } first = false; o.push('['); jn(&mut o, ix); o.push(','); js(&mut o, rgb); o.push(']'); }
                }
            }
            o.push_str("],\"fo\":[");
            first = true;
            for (fi, f) in kids(&d, kid(&d, root, "FaceNames"), Some("FaceName")).into_iter().enumerate() {
                let id = int_or_null(oa(&d, Some(f), "ID")).unwrap_or(fi as f64);
                if let Some(nm) = truthy(or(oa(&d, Some(f), "NameU"), oa(&d, Some(f), "Name"))) {
                    if !first { o.push(','); } first = false;
                    o.push('['); jn(&mut o, id); o.push(','); js(&mut o, nm); o.push(']');
                }
            }
            o.push_str("]}");
        }
        1 | 3 => {
            o.push('[');
            let name = if kind == 1 { "Master" } else { "Page" };
            for (i, m) in kids(&d, root, Some(name)).into_iter().enumerate() {
                if i as f64 > limit { break; }
                if i > 0 { o.push(','); }
                o.push('['); jon(&mut o, int_or_null(oa(&d, Some(m), "ID"))); o.push(',');
                if kind == 1 { js(&mut o, or(oa(&d, Some(m), "NameU"), oa(&d, Some(m), "Name")).unwrap_or(&[])); }
                else {
                    js(&mut o, or(oa(&d, Some(m), "Name"), oa(&d, Some(m), "NameU")).unwrap_or(&[]));
                    o.push_str(if oa(&d, Some(m), "Background").is_some_and(|x| eq(x, "1")) { ",true," } else { ",false," });
                    jon(&mut o, int_or_null(oa(&d, Some(m), "BackPage"))); o.push(',');
                    match kid(&d, Some(m), "PageSheet") { Some(s) => j_sheet(&mut o, &read_sheet(&d, s)), None => o.push_str("[],[]") }
                }
                o.push(',');
                let rel = kid(&d, Some(m), "Rel");
                jos(&mut o, rel.and_then(|r| rel_id(&d, Some(r), "id")));
                o.push(']');
            }
            o.push(']');
        }
        _ => {
            let mut cx = Ctx { count, limit, bytes: Vec::new() };
            let mut s = String::from("[");
            let mut first = true;
            let sh = kid(&d, root, "Shapes");
            if sh.is_some() {
                for c in kids(&d, sh, Some("Shape")) {
                    let mark = s.len();
                    if !first { s.push(','); }
                    if read_shape(&d, c, &mut cx, 0, &mut s) { first = false; } else { s.truncate(mark); }
                }
            }
            s.push(']');
            o.push_str("{\"n\":"); jn(&mut o, cx.count); o.push_str(",\"s\":"); o.push_str(&s); o.push('}');
            BYTES = cx.bytes;
        }
    }
    crate::set_result(o.into_bytes());
}
/// 直前の vsdx_part (2) が base64 から戻した貼った画像のバイト
#[no_mangle]
pub unsafe extern "C" fn vsdx_bytes() { crate::set_result(std::mem::take(&mut *std::ptr::addr_of_mut!(BYTES))); }
