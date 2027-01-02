//! 【追加 0.10986】Visio 2013 以降の図面 (.vsdx・.vsdm・.vssx・.vstx) と .vdx の XML の部品を読む (src/office-core/visio/vsdx.ts から移した。
//! 0.10985 までの TypeScript は tests/unit/ref/visio-10986/vsdx.ts)。
//!
//! XML は JS の DOMParser が読んだ木を prelude.ts の elTree の字にして渡す (壊れた XML の扱いをブラウザーと同じにするため。dml_sp.rs の tree_doc)。
//! 部品ごとに 1 回呼び、結果は JSON (RESULT)。ZIP から部品を読む所・関係 (rels) の表・貼った画像のバイトを ZIP から読む所・画像の種類の見分けは JS。
//! 名前は局所名だけを見る (prelude.ts の ooxmlChild・ooxmlAttr と同じ)。数は JS の Number と Number.isInteger の決まり。
//! 【追加 0.10987】テーマ (visio/theme/theme1.xml) の読み (theme.ts の readTheme から。kind 4)。

use crate::office::common::dml_sp::tree_doc;
use crate::base::jsutil::js_num_str;
use crate::office::ooxml::package::{kid, kids, oa, rel_id, S};
use crate::base::xml::{eq, js_number, js_ws, json_str, trim, Child, Doc};

/// 入れた順を保つ表 (JS の Map の set: 同じ鍵は値だけ替えて場所はそのまま)
struct OMap<V> { keys: Vec<S>, vals: Vec<V>, at: std::collections::HashMap<S, usize> }
impl<V> OMap<V> {
    fn new() -> Self { OMap { keys: Vec::new(), vals: Vec::new(), at: Default::default() } }   // 空の順序つき表を作る
    fn set(&mut self, k: &[u16], v: V) {   // キー k に値を入れる (あれば替える)
        // 少ないうちは順に探し、多ければ表で引く (行の多い形で 2 乗になった)
        let found = if self.keys.len() < 32 { self.keys.iter().position(|x| x.as_slice() == k) } else {
            if self.at.is_empty() { self.at = self.keys.iter().enumerate().map(|(i, x)| (x.clone(), i)).collect(); }
            self.at.get(k).copied()
        };
        match found {
            Some(i) => self.vals[i] = v,
            None => {
                if !self.at.is_empty() { self.at.insert(k.to_vec(), self.keys.len()); }
                self.keys.push(k.to_vec()); self.vals.push(v);
            }
        }
    }
    fn len(&self) -> usize { self.keys.len() }   // 項目の数
}
struct Row { t: S, del: bool, cells: OMap<S> }   // 節の行 1 つ (型・消されたか・セル)
struct Sec { n: S, ix: S, del: bool, cells: OMap<S>, rows: OMap<Row> }   // 節 1 つ (名前・番号・消されたか・セル・行)
struct Sheet { cells: OMap<S>, secs: OMap<Sec> }   // セルと節の組 (図形・ページ・スタイルに共通)

/// intOrNull (null・空は null、Number が整数でなければ null)
fn int_or_null(v: Option<&[u16]>) -> Option<f64> {
    let v = v?;
    if v.is_empty() { return None; }
    let n = js_number(v);
    if n.is_finite() && n.trunc() == n { Some(n) } else { None }
}
fn jn(o: &mut String, v: f64) { if v == 0.0 && v.is_sign_negative() { o.push_str("-0"); } else { o.push_str(&js_num_str(v)); } }   // 数を JSON に足す (-0 は -0 のまま)
fn jon(o: &mut String, v: Option<f64>) { match v { Some(x) => jn(o, x), None => o.push_str("null") } }   // 数か null を JSON に足す
fn js(o: &mut String, s: &[u16]) { json_str(o, s); }   // 文字を JSON の引用符つきで足す
fn jos(o: &mut String, s: Option<&[u16]>) { match s { Some(x) => js(o, x), None => o.push_str("null") } }   // 文字か null を JSON に足す
/// a || b (空の文字は偽)
fn or<'a>(a: Option<&'a [u16]>, b: Option<&'a [u16]>) -> Option<&'a [u16]> { match a { Some(x) if !x.is_empty() => Some(x), _ => b } }
fn truthy(a: Option<&[u16]>) -> Option<&[u16]> { a.filter(|x| !x.is_empty()) }   // 属性が空でなければそのまま、空なら None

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
fn j_sheet(o: &mut String, sh: &Sheet) {   // 形 (または様式) の Sheet のセルと節を JSON にする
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
fn j_cells(o: &mut String, c: &OMap<S>) {   // セルの表を JSON で足す
    o.push('[');
    for (i, (k, v)) in c.keys.iter().zip(&c.vals).enumerate() { if i > 0 { o.push(','); } o.push('['); js(o, k); o.push(','); js(o, v); o.push(']'); }
    o.push(']');
}
/// <Text> の中身を、Character (cp)・Paragraph (pp) の印ごとに分ける。fld は表示の値がそのまま入っている
fn read_text(d: &Doc, el: usize, o: &mut String) {
    fn walk(d: &Doc, e: usize, cp: &mut S, pp: &mut S, o: &mut String, first: &mut bool) {   // 文字の要素の並び e をたどり、書式の指定 (cp・pp) が変わるごとに区切って文字の断片を JSON に出す
        let mut st = vec![d.els[e].kids.iter()];   // 【変更】深い入れ子でも繰り返しで
        while let Some(top) = st.last_mut() {
            let Some(c) = top.next() else { st.pop(); continue };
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
                    else { st.push(d.els[*x].kids.iter()); }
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
    if s.len().is_multiple_of(4) {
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
    let ty = truthy(a("Type")).map_or_else(|| crate::base::xml::u("Shape"), |x| x.to_vec());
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

// ---- テーマ (【追加 0.10987】theme.ts の readTheme から。0.10986 の TypeScript は tests/unit/ref/visio-10987/theme.ts) ----
/// getElementsByTagNameNS('*', name) の並び (文書の順)。self_too: Document で呼んだとき (根も入る)
fn desc(d: &Doc, e: Option<usize>, name: &str, self_too: bool, out: &mut Vec<usize>) {
    let Some(e) = e else { return };
    if self_too && eq(&d.els[e].local, name) { out.push(e); }
    let mut st = vec![d.els[e].kids.iter()];   // 【変更】深い入れ子でスタックがあふれないように繰り返しで (順は同じ)
    while let Some(top) = st.last_mut() {
        let Some(c) = top.next() else { st.pop(); continue };
        if let Child::E(k) = c {
            if eq(&d.els[*k].local, name) { out.push(*k); }
            st.push(d.els[*k].kids.iter());
        }
    }
}
fn all_of(d: &Doc, e: Option<usize>, name: &str, self_too: bool) -> Vec<usize> { let mut v = Vec::new(); desc(d, e, name, self_too, &mut v); v }   // e の子孫 (self_too なら e も) のうち名前 name のものすべて
fn first_of(d: &Doc, e: Option<usize>, name: &str, self_too: bool) -> Option<usize> { all_of(d, e, name, self_too).first().copied() }   // e の子孫のうち名前 name の最初のもの
fn child_of(d: &Doc, e: usize, names: &[&str]) -> Option<usize> { kids(d, Some(e), None).into_iter().find(|&c| names.iter().any(|n| eq(&d.els[c].local, n))) }   // 直下の子のうち、名前が names のどれかの最初のもの
/// String.prototype.toUpperCase (サロゲートの片割れはそのまま)
fn js_upper(s: &[u16]) -> S {
    let mut out = Vec::with_capacity(s.len());
    for r in char::decode_utf16(s.iter().copied()) {
        match r {
            Ok(c) => { let mut b = [0u16; 2]; for u in c.to_uppercase() { out.extend_from_slice(u.encode_utf16(&mut b)); } }
            Err(e) => out.push(e.unpaired_surrogate()),
        }
    }
    out
}
/// Number(属性) (無ければ Number(null) = 0)
fn attr_num(d: &Doc, e: usize, n: &str) -> f64 { match oa(d, Some(e), n) { Some(v) => js_number(v), None => 0.0 } }
#[derive(Clone)]
struct Clr { color: Option<S>, ph: bool, tint: f64, shade: f64, alpha: f64, scheme: Option<S> }
fn read_clr(d: &Doc, el: Option<usize>) -> Clr {   // 色の要素 (srgbClr・sysClr・schemeClr・prstClr) を読み、色・明るさの係数 (tint・shade)・テーマの名前を Clr にする
    let mut out = Clr { color: None, ph: false, tint: 1.0, shade: 1.0, alpha: 1.0, scheme: None };
    let Some(el) = el else { return out };
    let Some(c) = child_of(d, el, &["srgbClr", "sysClr", "schemeClr", "prstClr"]) else { return out };
    let ln = &d.els[c].local;
    let hash = |v: &[u16]| { let mut h = vec![0x23u16]; h.extend(js_upper(v)); h };
    if eq(ln, "srgbClr") { out.color = Some(hash(truthy(oa(d, Some(c), "val")).unwrap_or(&crate::base::xml::u("000000")))); }
    else if eq(ln, "sysClr") { out.color = Some(hash(truthy(oa(d, Some(c), "lastClr")).unwrap_or(&crate::base::xml::u("000000")))); }
    else if eq(ln, "schemeClr") { let v = oa(d, Some(c), "val").unwrap_or(&[]); if eq(v, "phClr") { out.ph = true; } else { out.scheme = Some(v.to_vec()); } }
    for m in kids(d, Some(c), None) {
        let v = attr_num(d, m, "val") / 100000.0;
        if !v.is_finite() { continue; }
        if eq(&d.els[m].local, "tint") { out.tint = v; } else if eq(&d.els[m].local, "shade") { out.shade = v; } else if eq(&d.els[m].local, "alpha") { out.alpha = v; }
    }
    out
}
fn j_fill(o: &mut String, color: &Option<S>, ph: bool, tint: f64, shade: f64) {   // 塗り (色・色の置き換え・濃淡) を JSON で足す
    o.push_str("{\"color\":"); jos(o, color.as_deref()); o.push_str(",\"ph\":"); o.push_str(if ph { "true" } else { "false" });
    o.push_str(",\"tint\":"); jinf(o, tint); o.push_str(",\"shade\":"); jinf(o, shade);
}
/// DrawingML の線の端の形 → Visio の LineCap の番号 (0 丸・1 端で切る・2 延長)。指定が無ければ -1
fn cap_no(v: Option<&[u16]>) -> f64 { match v { Some(x) if eq(x, "rnd") => 0.0, Some(x) if eq(x, "flat") => 1.0, Some(x) if eq(x, "sq") => 2.0, _ => -1.0 } }
/// lineStyles の下の list (fmtSchemeLineStyles か fmtConnectorSchemeLineStyles) の lineEx を順に JSON にする。
/// [線の模様, 角の丸み (inch), 始点の矢印, その大きさ, 終点の矢印, その大きさ]。無い値は -1
fn j_line_ex(d: &Doc, root: Option<usize>, list: &str, o: &mut String) {
    o.push('[');
    if let Some(l) = first_of(d, root, list, true) {
        for (i, st) in kids(d, Some(l), None).into_iter().enumerate() {
            if i > 0 { o.push(','); }
            let ex = child_of(d, st, &["lineEx"]);
            o.push('[');
            for (j, n) in ["pattern", "rndg", "start", "startSize", "end", "endSize"].iter().enumerate() {
                if j > 0 { o.push(','); }
                let v = ex.and_then(|e| oa(d, Some(e), n)).map_or(-1.0, js_number);
                let v = if !v.is_finite() { -1.0 } else if *n == "rndg" && v > 0.0 { v / 914400.0 } else { v };   // rndg は EMU
                jn(o, v);
            }
            o.push(']');
        }
    }
    o.push(']');
}
/// 数 (±Infinity は ±1e999。JSON.parse で ±Infinity に戻る)
fn jinf(o: &mut String, v: f64) { if v.is_infinite() { o.push_str(if v > 0.0 { "1e999" } else { "-1e999" }); } else { jn(o, v); } }
fn theme(d: &Doc, root: Option<usize>, o: &mut String) {   // テーマの clrScheme から 12 色 (dk1・lt1・…・folHlink) を読んで JSON にする。無ければ null
    let Some(cs) = first_of(d, root, "clrScheme", true) else { o.push_str("null"); return };
    let names = ["dk1", "lt1", "dk2", "lt2", "accent1", "accent2", "accent3", "accent4", "accent5", "accent6", "hlink", "folHlink"];
    let mut sch: Vec<(&str, S)> = Vec::new();
    for n in names {
        let e = child_of(d, cs, &[n]);
        if let Some(c) = read_clr(d, e).color.filter(|c| !c.is_empty()) { sch.push((n, c)); }
    }
    let get = |k: &str| sch.iter().find(|(n, _)| *n == k).map(|(_, c)| c.clone());
    let bkc = read_clr(d, first_of(d, Some(cs), "bkgnd", false));
    // 色の名前 (表に無い名前・Object の名前 (constructor など) は無いもの。【直し】前は Object.prototype の値を引けた)
    let resolve = |f: &Clr| -> (Option<S>, bool, f64, f64, f64) {
        let mut color = f.color.clone().filter(|c| !c.is_empty());
        if color.is_none() && let Some(sn) = &f.scheme {
            let s = String::from_utf16_lossy(sn);
            color = names.iter().find(|n| **n == s).and_then(|n| get(n));
            if color.is_none() {
                let alias = match s.as_str() { "tx1" => "dk1", "bg1" => "lt1", "tx2" => "dk2", "bg2" => "lt2", _ => "" };
                if !alias.is_empty() { color = get(alias); }
            }
        }
        (color, f.ph, f.tint, f.shade, f.alpha)
    };
    o.push_str("{\"colors\":[");
    let bk = bkc.color.clone().filter(|c| !c.is_empty()).unwrap_or_else(|| crate::base::xml::u("#FFFFFF"));
    let cols = [get("dk1"), get("lt1"), get("accent1"), get("accent2"), get("accent3"), get("accent4"), get("accent5"), get("accent6"), Some(bk)];
    for (i, c) in cols.iter().enumerate() { if i > 0 { o.push(','); } jos(o, c.as_deref().filter(|x| !x.is_empty())); }
    o.push_str("],\"variations\":[");
    for (i, v) in all_of(d, Some(cs), "variationClrScheme", false).into_iter().enumerate() {
        if i > 0 { o.push(','); }
        o.push('[');
        for k in 1..=7 {
            if k > 1 { o.push(','); }
            let e = child_of(d, v, &[&format!("varColor{k}")]);
            let c = resolve(&read_clr(d, e)).0.unwrap_or_else(|| crate::base::xml::u("#000000"));
            js(o, &c);
        }
        o.push(']');
    }
    o.push_str("],\"fills\":[");
    if let Some(fl) = first_of(d, root, "fillStyleLst", true) {
        for (i, f) in kids(d, Some(fl), None).into_iter().enumerate() {
            if i > 0 { o.push(','); }
            let ln = &d.els[f].local;
            if eq(ln, "solidFill") { let (c, ph, t, s, a) = resolve(&read_clr(d, Some(f))); j_fill(o, &c, ph, t, s); o.push_str(",\"alpha\":"); jinf(o, a); }
            else if eq(ln, "gradFill") { let gs = first_of(d, Some(f), "gs", false); let (c, ph, t, s, a) = resolve(&read_clr(d, gs)); j_fill(o, &c, ph, t, s); o.push_str(",\"alpha\":"); jinf(o, a); }
            else { j_fill(o, &None, true, 1.0, 1.0); }
            o.push('}');
        }
    }
    // 塗りの一覧のうちグラデーションの項目 (ほかは null)。向きは度 (右から時計回り)
    o.push_str("],\"fillGrads\":[");
    if let Some(fl) = first_of(d, root, "fillStyleLst", true) {
        for (i, f) in kids(d, Some(fl), None).into_iter().enumerate() {
            if i > 0 { o.push(','); }
            if !eq(&d.els[f].local, "gradFill") { o.push_str("null"); continue; }
            let ang = first_of(d, Some(f), "lin", false).map_or(0.0, |l| attr_num(d, l, "ang") / 60000.0);
            o.push_str("{\"ang\":"); jinf(o, ang);
            o.push_str(",\"path\":"); o.push_str(if first_of(d, Some(f), "path", false).is_some() { "true" } else { "false" });
            o.push_str(",\"stops\":[");
            for (k, gs) in all_of(d, Some(f), "gs", false).into_iter().take(32).enumerate() {
                if k > 0 { o.push(','); }
                let (c, ph, t, s, a) = resolve(&read_clr(d, Some(gs)));
                o.push('['); jinf(o, attr_num(d, gs, "pos") / 100000.0); o.push(','); jos(o, c.as_deref()); o.push(',');
                o.push_str(if ph { "1" } else { "0" });
                for v in [t, s, a] { o.push(','); jinf(o, v); }
                o.push(']');
            }
            o.push_str("]}");
        }
    }
    // 線の一覧 (効果の様式の組と、コネクタの様式の組 fmtConnectorScheme)
    let j_lines = |o: &mut String, ll: Option<usize>| {
        let Some(ll) = ll else { return };
        for (i, ln) in all_of(d, Some(ll), "ln", false).into_iter().enumerate() {
            if i > 0 { o.push(','); }
            let sf = child_of(d, ln, &["solidFill"]);
            let (c, ph, t, s, a) = resolve(&read_clr(d, sf));
            j_fill(o, &c, ph, t, s);
            let w = attr_num(d, ln, "w");
            o.push_str(",\"w\":"); jinf(o, if w == 0.0 || w.is_nan() { 9525.0 } else { w });
            o.push_str(",\"alpha\":"); jinf(o, a);
            o.push_str(",\"cap\":"); jn(o, cap_no(oa(d, Some(ln), "cap")));
            o.push('}');
        }
    };
    o.push_str("],\"lines\":[");
    j_lines(o, first_of(d, root, "lnStyleLst", true));
    o.push_str("],\"connLines\":[");
    j_lines(o, first_of(d, root, "fmtConnectorScheme", true).and_then(|c| first_of(d, Some(c), "lnStyleLst", false)));
    o.push_str("],\"lineEx\":");
    j_line_ex(d, root, "fmtSchemeLineStyles", o);
    o.push_str(",\"connLineEx\":");
    j_line_ex(d, root, "fmtConnectorSchemeLineStyles", o);
    // 文字の様式 (QuickStyleFontMatrix の番号の順の色)
    for (key, name) in [("fontStyles", "fontStyles"), ("connFontStyles", "connectorFontStyles")] {
        o.push_str(",\""); o.push_str(key); o.push_str("\":[");
        if let Some(l) = first_of(d, root, name, true) {
            for (i, f) in kids(d, Some(l), None).into_iter().enumerate() {
                if i > 0 { o.push(','); }
                let (c, ph, t, s, _) = resolve(&read_clr(d, child_of(d, f, &["color"])));
                j_fill(o, &c, ph, t, s); o.push('}');
            }
        }
        o.push(']');
    }
    o.push_str(",\"fillPatterns\":[");
    if let Some(l) = first_of(d, root, "fillStyles", true) {
        for (i, f) in kids(d, Some(l), None).into_iter().enumerate() { if i > 0 { o.push(','); } jn(o, oa(d, Some(f), "pattern").map_or(-1.0, js_number).max(-1.0)); }
    }
    o.push_str("],\"varStyles\":[");
    for (i, sc) in all_of(d, root, "variationStyleScheme", true).into_iter().enumerate() {
        if i > 0 { o.push(','); }
        o.push('[');
        for (j, v) in all_of(d, Some(sc), "varStyle", false).into_iter().enumerate() {
            if j > 0 { o.push(','); }
            let z = |x: f64| if x == 0.0 || x.is_nan() { 0.0 } else { x };
            o.push_str("{\"fill\":"); jinf(o, z(attr_num(d, v, "fillIdx"))); o.push_str(",\"line\":"); jinf(o, z(attr_num(d, v, "lineIdx")));
            o.push_str(",\"font\":"); jinf(o, z(attr_num(d, v, "fontIdx"))); o.push('}');
        }
        o.push(']');
    }
    o.push_str("]}");
}

static mut BYTES: Vec<u8> = Vec::new();

/// XML の部品 1 つを読む。t は elTree の字 (UTF-16)。kind: 0 文書 (スタイル・色・書体)、1 マスターの一覧、2 図形の部品 (マスター・ページの中身)、
/// 3 ページの一覧、4 テーマ (無ければ null)。count は今までの図形の数、limit は図形の上限 (2)・マスターかページの上限 (1・3。上限 + 1 個まで返す)。
#[unsafe(no_mangle)]
pub unsafe extern "C" fn vsdx_part(t: *const u16, n: usize, kind: u32, count: f64, limit: f64) { unsafe {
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
                if let (Some(ix), Some(rgb)) = (ix, rgb)
                    && (0.0..4096.0).contains(&ix) { if !first { o.push(','); } first = false; o.push('['); jn(&mut o, ix); o.push(','); js(&mut o, rgb); o.push(']'); }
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
                // マスターの一覧の名前は Name (無ければ NameU)
                if kind == 1 { js(&mut o, or(oa(&d, Some(m), "Name"), oa(&d, Some(m), "NameU")).unwrap_or(&[])); }
                else {
                    js(&mut o, or(oa(&d, Some(m), "Name"), oa(&d, Some(m), "NameU")).unwrap_or(&[]));
                    o.push_str(if oa(&d, Some(m), "Background").is_some_and(|x| eq(x, "1")) { ",true," } else { ",false," });
                    jon(&mut o, int_or_null(oa(&d, Some(m), "BackPage"))); o.push(',');
                    match kid(&d, Some(m), "PageSheet") { Some(s) => j_sheet(&mut o, &read_sheet(&d, s)), None => o.push_str("[],[]") }
                }
                o.push(',');
                let rel = kid(&d, Some(m), "Rel");
                jos(&mut o, rel.and_then(|r| rel_id(&d, Some(r), "id")));
                // マスターは Hidden='1' を一覧に出さない印にする
                if kind == 1 { o.push_str(if oa(&d, Some(m), "Hidden").is_some_and(|x| eq(x, "1")) { ",1" } else { ",0" }); }
                o.push(']');
            }
            o.push(']');
        }
        4 => theme(&d, root, &mut o),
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
}}
/// 直前の vsdx_part (2) が base64 から戻した貼った画像のバイト
#[unsafe(no_mangle)]
pub unsafe extern "C" fn vsdx_bytes() { unsafe { crate::set_result(std::mem::take(&mut *(&raw mut BYTES))); }}
