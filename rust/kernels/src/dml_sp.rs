//! 【追加 0.10401】DrawingML の図形の性質 (spPr・style の位置と大きさ xfrm・塗り・線) を読む (src/office-core/dml.ts の xfrmOf・fillOf・lineOf
//! から移した。0.10400 までの TypeScript は tests/unit/ref/dml-sp-ts.ts)。色は ooxml.rs の dml_color。
//!
//! 要素は JS の側で DOM の木を縮めた字 (prelude.ts の elTree) にして渡す: 要素は U+0002 名前 (U+0001 属性名 U+0001 値)… 子… U+0003。
//! 名前は局所名だけ (ここで見るのは局所名だけ。prelude.ts の ooxmlChild・ooxmlAttr と同じ)。名前が空の要素は「要素なし」(null)。
//! XML の文字に U+0001〜U+0003 は入らないので区切りに使える。図形の部品の XML を丸ごと Rust で読むようになるまでの橋。

use crate::jsutil::json_num_push as json_num;
use crate::ooxml::{dml_color, index, kid, kids, oa, onum, slice, theme_from_pairs, Theme, S};
use crate::set_result;
use crate::xml::{eq, json_str, js_number, Attr, Child, Doc, Elem};

/// elTree の字を木にする。返すのは木と、いちばん上の要素の並び (名前が空なら None)
pub(crate) fn tree_doc(t: &[u16]) -> (Doc, Vec<Option<usize>>) {
    let mut d = Doc { els: Vec::new(), root: None, broken: false, nss: Vec::new() };
    let mut tops = Vec::new();
    let mut stack: Vec<usize> = Vec::new();
    let field = |i: &mut usize| -> Vec<u16> { let a = *i; while *i < t.len() && t[*i] > 3 { *i += 1; } t[a..*i].to_vec() };
    let mut i = 0;
    while i < t.len() {
        match t[i] {
            2 => {
                i += 1;
                let name = field(&mut i);
                let mut attrs = Vec::new();
                while i < t.len() && t[i] == 1 {
                    i += 1;
                    let k = field(&mut i);
                    let v = if i < t.len() && t[i] == 1 { i += 1; field(&mut i) } else { Vec::new() };
                    attrs.push(Attr { qname: k.clone(), local: k, ns: None, value: v });
                }
                let e = d.els.len();
                let parent = stack.last().copied();
                d.els.push(Elem { qname: name.clone(), local: name, ns: None, attrs, kids: Vec::new(), parent, span: (0, 0) });
                match parent { Some(p) => d.els[p].kids.push(Child::E(e)), None => tops.push(e) }
                stack.push(e);
            }
            3 => { i += 1; stack.pop(); }
            _ => i += 1,
        }
    }
    let tops = tops.into_iter().map(|e| if d.els[e].local.is_empty() { None } else { Some(e) }).collect();
    (d, tops)
}

/// JS のテーマ (色の名前と色を U+0001 で区切ったもの、U+0002 の後ろに線の太さを , で区切ったもの)
pub(crate) fn theme_js(t: &[u16]) -> Theme {
    let mut p = t.splitn(2, |&c| c == 2);
    let mut th = theme_from_pairs(p.next().unwrap_or(&[]));
    if let Some(w) = p.next() { if !w.is_empty() { th.line_w = w.split(|&c| c == 0x2C).map(js_number).collect(); } }
    th
}

fn color_json(s: &mut String, c: &Option<(S, f64)>) {
    match c {
        None => s.push_str("null"),
        Some((c, a)) => { s.push_str("{\"color\":"); json_str(s, c); s.push_str(",\"alpha\":"); json_num(s, *a); s.push('}'); }
    }
}
fn num0(d: &Doc, e: Option<usize>, n: &str) -> f64 { onum(oa(d, e, n)).unwrap_or(0.0) }

/// xfrmOf (位置・大きさ・回転・反転。グループなら子の座標の空間 ch*)
fn xfrm_json(d: &Doc, sp: Option<usize>, s: &mut String) {
    let Some(x) = kid(d, sp, "xfrm") else { s.push_str("null"); return };
    let (o, e, co, ce) = (kid(d, Some(x), "off"), kid(d, Some(x), "ext"), kid(d, Some(x), "chOff"), kid(d, Some(x), "chExt"));
    let opt = |s: &mut String, k: &str, el: Option<usize>, n: &str| {
        s.push_str(k);
        if el.is_some() { json_num(s, num0(d, el, n)); } else { s.push_str("null"); }
    };
    s.push_str("{\"x\":"); json_num(s, num0(d, o, "x"));
    s.push_str(",\"y\":"); json_num(s, num0(d, o, "y"));
    s.push_str(",\"cx\":"); json_num(s, num0(d, e, "cx"));
    s.push_str(",\"cy\":"); json_num(s, num0(d, e, "cy"));
    opt(s, ",\"chx\":", co, "x"); opt(s, ",\"chy\":", co, "y"); opt(s, ",\"chcx\":", ce, "cx"); opt(s, ",\"chcy\":", ce, "cy");
    s.push_str(",\"rot\":"); json_num(s, num0(d, Some(x), "rot") / 60000.0);
    let is1 = |n: &str| oa(d, Some(x), n).is_some_and(|v| eq(v, "1"));
    s.push_str(if is1("flipH") { ",\"flipH\":true" } else { ",\"flipH\":false" });
    s.push_str(if is1("flipV") { ",\"flipV\":true}" } else { ",\"flipV\":false}" });
}

/// fillOf。grpFill は "grp" (JS がグループの塗りにする)、blipFill は "blip" (JS が spPr の blipFill を画像にする)
fn fill_json(d: &Doc, sp: Option<usize>, style: Option<usize>, th: Option<&Theme>, s: &mut String) {
    for c in kids(d, sp, None) {
        let n = &d.els[c].local;
        if eq(n, "noFill") { s.push_str("null"); return; }
        if eq(n, "solidFill") { color_json(s, &dml_color(d, Some(c), th, None)); return; }
        if eq(n, "pattFill") {
            let v = dml_color(d, kid(d, Some(c), "fgClr"), th, None).or_else(|| dml_color(d, kid(d, Some(c), "bgClr"), th, None));
            color_json(s, &v);
            return;
        }
        if eq(n, "gradFill") {
            let gs: Vec<(f64, (S, f64))> = kids(d, kid(d, Some(c), "gsLst"), Some("gs")).into_iter()
                .filter_map(|g| dml_color(d, Some(g), th, None).map(|k| (num0(d, Some(g), "pos") / 100000.0, k))).collect();
            if gs.is_empty() { s.push_str("null"); return; }
            let lin = kid(d, Some(c), "lin");
            let ang = if lin.is_some() { num0(d, lin, "ang") / 60000.0 } else { 90.0 };
            s.push_str("{\"grad\":[");
            for (i, (p, k)) in gs.iter().enumerate() {
                if i > 0 { s.push(','); }
                s.push_str("{\"pos\":"); json_num(s, *p); s.push_str(",\"c\":"); color_json(s, &Some(k.clone())); s.push('}');
            }
            s.push_str("],\"ang\":"); json_num(s, ang);
            s.push_str(",\"color\":"); json_str(s, &gs[0].1 .0);
            s.push_str(",\"alpha\":"); json_num(s, gs[0].1 .1);
            s.push('}');
            return;
        }
        if eq(n, "grpFill") { s.push_str("\"grp\""); return; }
        if eq(n, "blipFill") { s.push_str("\"blip\""); return; }
    }
    let rf = kid(d, style, "fillRef");
    if rf.is_some() && num0(d, rf, "idx") > 0.0 { color_json(s, &dml_color(d, rf, th, None)); return; }
    s.push_str("null");
}

/// lineOf (線の色・太さ px・破線・端の形)
fn line_json(d: &Doc, sp: Option<usize>, style: Option<usize>, th: Option<&Theme>, s: &mut String) {
    let ln = kid(d, sp, "ln");
    let rf = kid(d, style, "lnRef");
    let ref_idx = if rf.is_some() { num0(d, rf, "idx") } else { 0.0 };
    let black = || (crate::xml::u("#000000"), 1.0);
    let mut color = None;
    let mut w = if ln.is_some() { onum(oa(d, ln, "w")) } else { None };
    if ln.is_some() {
        if kid(d, ln, "noFill").is_some() { s.push_str("null"); return; }
        if let Some(sf) = kid(d, ln, "solidFill").or_else(|| kid(d, ln, "gradFill")) {
            color = if eq(&d.els[sf].local, "gradFill") { dml_color(d, kids(d, kid(d, Some(sf), "gsLst"), Some("gs")).first().copied(), th, None) } else { dml_color(d, Some(sf), th, None) };
        }
    }
    let color = match color {
        Some(c) => c,
        None if ref_idx > 0.0 => dml_color(d, rf, th, None).unwrap_or_else(black),
        None if ln.is_none() => { s.push_str("null"); return; }
        None => black(),
    };
    let w = w.take().unwrap_or_else(|| {
        if ref_idx > 0.0 {
            let lw = th.map_or(&[][..], |t| &t.line_w[..]);
            index(ref_idx - 1.0, lw.len()).map(|i| lw[i]).filter(|&x| x != 0.0 && !x.is_nan()).unwrap_or(9525.0)
        } else { 9525.0 }
    });
    s.push_str("{\"color\":"); json_str(s, &color.0);
    s.push_str(",\"alpha\":"); json_num(s, color.1);
    s.push_str(",\"width\":"); json_num(s, (w / 9525.0).max(0.75));   // Math.max(0.75, w / EMU_PER_PX) (w は有限の数)
    s.push_str(",\"dash\":");
    match oa(d, kid(d, ln, "prstDash"), "val") { Some(v) => json_str(s, v), None => s.push_str("null") }
    for (k, n) in [(",\"head\":", "headEnd"), (",\"tail\":", "tailEnd")] {
        s.push_str(k);
        let e = kid(d, ln, n);
        match oa(d, e, "type") {
            Some(t) if !t.is_empty() && !eq(t, "none") => {
                s.push_str("{\"type\":"); json_str(s, t);
                for (k2, n2) in [(",\"w\":", "w"), (",\"len\":", "len")] {
                    s.push_str(k2);
                    match oa(d, e, n2) { Some(v) if !v.is_empty() => json_str(s, v), _ => s.push_str("\"med\"") }
                }
                s.push('}');
            }
            _ => s.push_str("null"),
        }
    }
    if let Some(cd) = kid(d, ln, "custDash") {
        let v: Vec<f64> = kids(d, Some(cd), Some("ds")).into_iter().flat_map(|x| [num0(d, Some(x), "d") / 100000.0, num0(d, Some(x), "sp") / 100000.0]).collect();
        if v.iter().any(|&x| x > 0.0) {
            s.push_str(",\"custDash\":[");
            for (i, x) in v.iter().enumerate() { if i > 0 { s.push(','); } json_num(s, *x); }
            s.push(']');
        }
    }
    let cap = match oa(d, ln, "cap") { Some(v) if eq(v, "rnd") => Some("round"), Some(v) if eq(v, "sq") => Some("square"), Some(v) if eq(v, "flat") => Some("butt"), _ => None };
    if let Some(c) = cap { s.push_str(",\"cap\":\""); s.push_str(c); s.push('"'); }
    s.push('}');
}

/// 図形の性質。tp = elTree の字 (spPr・style の 2 つ。無いものは名前の空の要素)、hp = テーマ (theme_js)、
/// want: 1 = xf、2 = fill、4 = line。結果は JSON {"xf"?, "fill"?, "line"?}
#[no_mangle]
pub unsafe extern "C" fn dml_sp(tp: *const u16, tn: usize, hp: *const u16, hn: usize, want: u32) -> i32 {
    let (d, tops) = tree_doc(slice(tp, tn));
    let th = theme_js(slice(hp, hn));
    let sp = tops.first().copied().flatten();
    let style = tops.get(1).copied().flatten();
    let mut s = String::from("{");
    if want & 1 != 0 { s.push_str("\"xf\":"); xfrm_json(&d, sp, &mut s); }
    if want & 2 != 0 { if s.len() > 1 { s.push(','); } s.push_str("\"fill\":"); fill_json(&d, sp, style, Some(&th), &mut s); }
    if want & 4 != 0 { if s.len() > 1 { s.push(','); } s.push_str("\"line\":"); line_json(&d, sp, style, Some(&th), &mut s); }
    s.push('}');
    set_result(s.into_bytes());
    0
}
