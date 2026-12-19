//! 【追加 0.10401】DrawingML の図形の性質 (spPr・style の位置と大きさ xfrm・塗り・線) を読む (src/office-core/dml.ts の xfrmOf・fillOf・lineOf
//! から移した。0.10400 までの TypeScript は tests/unit/ref/dml-sp-ts.ts)。色は ooxml.rs の dml_color。
//!
//! 要素は JS の側で DOM の木を縮めた字 (prelude.ts の elTree) にして渡す: 要素は U+0002 名前 (U+0001 属性名 U+0001 値)… 子… U+0003、
//! 子の文字 (と CDATA) は U+0004 文字 (【追加 0.10402】textContent を同じにするため)。
//! 名前は局所名だけ (ここで見るのは局所名だけ。prelude.ts の ooxmlChild・ooxmlAttr と同じ)。名前が空の要素は「要素なし」(null)。
//! XML の文字に U+0001〜U+0004 は入らないので区切りに使える。図形の部品の XML を丸ごと Rust で読むようになるまでの橋。

use crate::jsutil::json_num_push as json_num;
use crate::ooxml::{dml_color, index, kid, kids, oa, onum, rel_id, slice, theme_from_pairs, Theme, S};
use crate::set_result;
use crate::xml::{eq, json_str, js_number, Attr, Child, Doc, Elem};

/// elTree の字を木にする。返すのは木と、いちばん上の要素の並び (名前が空なら None)
pub(crate) fn tree_doc(t: &[u16]) -> (Doc, Vec<Option<usize>>) {
    let mut d = Doc { els: Vec::new(), root: None, broken: false, nss: Vec::new() };
    let mut tops = Vec::new();
    let mut stack: Vec<usize> = Vec::new();
    let field = |i: &mut usize| -> Vec<u16> { let a = *i; while *i < t.len() && t[*i] > 4 { *i += 1; } t[a..*i].to_vec() };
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
                    // 【追加 0.10403】名前空間のある属性は 名前空間 U+0005 局所名
                    let (ns, k) = match k.iter().position(|&c| c == 5) {
                        Some(q) => {
                            let u = k[..q].to_vec();
                            let n = match d.nss.iter().position(|x| *x == u) { Some(n) => n, None => { d.nss.push(u); d.nss.len() - 1 } };
                            (Some(n), k[q + 1..].to_vec())
                        }
                        None => (None, k),
                    };
                    attrs.push(Attr { qname: k.clone(), local: k, ns, value: v });
                }
                let e = d.els.len();
                let parent = stack.last().copied();
                d.els.push(Elem { qname: name.clone(), local: name, ns: None, attrs, kids: Vec::new(), parent, span: (0, 0) });
                match parent { Some(p) => d.els[p].kids.push(Child::E(e)), None => tops.push(e) }
                stack.push(e);
            }
            3 => { i += 1; stack.pop(); }
            4 => { i += 1; let x = field(&mut i); if let Some(&p) = stack.last() { d.els[p].kids.push(Child::T(x)); } }
            _ => i += 1,
        }
    }
    let tops = tops.into_iter().map(|e| if d.els[e].local.is_empty() { None } else { Some(e) }).collect();
    (d, tops)
}

/// JS のテーマ (色の名前と色を U+0001 で区切ったもの、U+0002 の後ろに線の太さを , で区切ったもの、
/// 【追加 0.10402】U+0002 の後ろに書体 4 つ [majorLatin・majorEa・minorLatin・minorEa] を U+0001 で区切ったもの。U+0003 は null)
pub(crate) fn theme_js(t: &[u16]) -> Theme {
    let mut p = t.splitn(3, |&c| c == 2);
    let mut th = theme_from_pairs(p.next().unwrap_or(&[]));
    if let Some(w) = p.next() { if !w.is_empty() { th.line_w = w.split(|&c| c == 0x2C).map(js_number).collect(); } }
    if let Some(f) = p.next() {
        for (i, x) in f.split(|&c| c == 1).take(4).enumerate() { th.fonts[i] = if x == [3] { None } else { Some(x.to_vec()) }; }
    }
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

// ---- 【追加 0.10402】図形の中の文字 (src/office-core/dml.ts の dmlText・runStyle・hasText と、renderShape の文字の枠の読み) ----

/// el の中 (el は入れない) の局所名の合う子孫 (文書の順。ooxmlAll(el, name))
fn desc(d: &Doc, el: usize, name: &str, out: &mut Vec<usize>) {
    for c in kids(d, Some(el), None) { if eq(&d.els[c].local, name) { out.push(c); } desc(d, c, name, out); }
}
fn opt_json(s: &mut String, v: Option<&[u16]>) { match v { Some(v) => json_str(s, v), None => s.push_str("null") } }
/// 空でない (JS の || で残る) もの
fn truthy(v: Option<&[u16]>) -> Option<&[u16]> { v.filter(|x| !x.is_empty()) }

/// runStyle の読み (大きさ pt・太字・斜体・線・上付き下付き・色・書体)。CSS にするのは JS
fn run_json(d: &Doc, rpr: Option<usize>, def_color: &Option<(S, f64)>, major: bool, th: &Theme, s: &mut String) {
    let sz = onum(oa(d, rpr, "sz")).filter(|&v| v != 0.0);
    s.push_str(",\"sz\":");
    match sz { Some(v) => json_num(s, v / 100.0), None => s.push_str("null") }
    let is1 = |n: &str| oa(d, rpr, n).is_some_and(|v| eq(v, "1"));
    if is1("b") { s.push_str(",\"b\":true"); }
    if is1("i") { s.push_str(",\"i\":true"); }
    let mut deco: Vec<&str> = Vec::new();
    if oa(d, rpr, "u").is_some_and(|v| !v.is_empty() && !eq(v, "none")) { deco.push("underline"); }
    if oa(d, rpr, "strike").is_some_and(|v| !v.is_empty() && !eq(v, "noStrike")) { deco.push("line-through"); }
    if !deco.is_empty() { s.push_str(",\"deco\":\""); s.push_str(&deco.join(" ")); s.push('"'); }
    let bl = num0(d, rpr, "baseline");
    if bl != 0.0 { s.push_str(if bl > 0.0 { ",\"base\":\"super\"" } else { ",\"base\":\"sub\"" }); }
    let c = dml_color(d, kid(d, rpr, "solidFill"), Some(th), None).or_else(|| def_color.clone());
    s.push_str(",\"color\":");
    match &c { Some((c, _)) => json_str(s, c), None => s.push_str("\"#000000\"") }
    let f = |i: usize| th.fonts[i].as_deref();
    let tf = |e: Option<usize>| -> Option<&[u16]> {
        let v = truthy(oa(d, e, "typeface"))?;
        if eq(v, "+mn-lt") { f(2) } else if eq(v, "+mj-lt") { f(0) } else if eq(v, "+mn-ea") { f(3) } else if eq(v, "+mj-ea") { f(1) } else { Some(v) }
    };
    let lat = truthy(tf(kid(d, rpr, "latin"))).or(if major { f(0) } else { f(2) });
    let ea = truthy(tf(kid(d, rpr, "ea"))).or_else(|| truthy(if major { f(1) } else { f(3) }));
    s.push_str(",\"lat\":"); opt_json(s, lat);
    s.push_str(",\"ea\":"); opt_json(s, ea);
}

/// 図形の文字。tp = elTree の字 (txBody・style・bodyPr の 3 つ)、hp = テーマ (theme_js)、paras = 0 なら段落を読まない (Word の文字枠を描くとき)。
/// 結果は JSON {"has": 文字があるか, "pad": [上, 右, 下, 左] (px), "justify", "writing": null・"v"・"v180", "nowrap", "paras"?: [{"align"?, "marL"?, "ind"?, "runs": [{"br": true} | {"t", "sz", "b"?, "i"?, "deco"?, "base"?, "color", "lat", "ea"}]}]}
#[no_mangle]
pub unsafe extern "C" fn dml_text(tp: *const u16, tn: usize, hp: *const u16, hn: usize, paras: u32) -> i32 {
    let (d, tops) = tree_doc(slice(tp, tn));
    let th = theme_js(slice(hp, hn));
    let tb = tops.first().copied().flatten();
    let style = tops.get(1).copied().flatten();
    let body = tops.get(2).copied().flatten();
    let mut s = String::from("{\"has\":");
    let has = tb.is_some_and(|tb| { let mut ts = Vec::new(); desc(&d, tb, "t", &mut ts); ts.iter().any(|&t| !d.text(t).is_empty()) });
    s.push_str(if has { "true" } else { "false" });
    s.push_str(",\"pad\":[");
    for (i, (n, dv)) in [("tIns", 45720.0), ("rIns", 91440.0), ("bIns", 45720.0), ("lIns", 91440.0)].iter().enumerate() {
        if i > 0 { s.push(','); }
        json_num(&mut s, onum(oa(&d, body, n)).unwrap_or(*dv) / 9525.0);
    }
    let anc = truthy(oa(&d, body, "anchor"));
    s.push_str(match anc { Some(a) if eq(a, "ctr") => "],\"justify\":\"center\"", Some(a) if eq(a, "b") => "],\"justify\":\"flex-end\"", _ => "],\"justify\":\"flex-start\"" });
    let vert = oa(&d, body, "vert");
    s.push_str(match vert {
        Some(v) if ["vert", "eaVert", "wordArtVertRtl", "mongolianVert"].iter().any(|k| eq(v, k)) => ",\"writing\":\"v\"",
        Some(v) if eq(v, "vert270") => ",\"writing\":\"v180\"",
        _ => ",\"writing\":null",
    });
    s.push_str(if oa(&d, body, "wrap").is_some_and(|v| eq(v, "none")) { ",\"nowrap\":true" } else { ",\"nowrap\":false" });
    if paras != 0 && tb.is_some() {
        let fref = kid(&d, style, "fontRef");
        let def_color = if fref.is_some() { dml_color(&d, fref, Some(&th), None) } else { None };
        let major = fref.is_some() && oa(&d, fref, "idx").is_some_and(|v| eq(v, "major"));
        let lvl1 = kid(&d, kid(&d, kid(&d, tb, "lstStyle"), "lvl1pPr"), "defRPr");
        s.push_str(",\"paras\":[");
        for (pi, p) in kids(&d, tb, Some("p")).into_iter().enumerate() {
            if pi > 0 { s.push(','); }
            s.push('{');
            let ppr = kid(&d, Some(p), "pPr");
            let mut first = true;
            let mut key = |s: &mut String, k: &str| { if !first { s.push(','); } first = false; s.push('"'); s.push_str(k); s.push_str("\":"); };
            if let Some(a) = truthy(oa(&d, ppr, "algn")) {
                key(&mut s, "align");
                s.push_str(if eq(a, "ctr") { "\"center\"" } else if eq(a, "r") { "\"right\"" } else if eq(a, "just") || eq(a, "dist") { "\"justify\"" } else { "\"left\"" });
            }
            let mar_l = num0(&d, ppr, "marL");
            let ind = num0(&d, ppr, "indent");
            if mar_l != 0.0 { key(&mut s, "marL"); json_num(&mut s, mar_l / 9525.0); }
            if ind != 0.0 { key(&mut s, "ind"); json_num(&mut s, ind / 9525.0); }
            key(&mut s, "runs");
            s.push('[');
            let end = kid(&d, Some(p), "endParaRPr");
            let mut any = false;
            let mut n = 0;
            for r in kids(&d, Some(p), None) {
                let l = &d.els[r].local;
                if eq(l, "br") { if n > 0 { s.push(','); } n += 1; s.push_str("{\"br\":true}"); continue; }
                if !eq(l, "r") && !eq(l, "fld") { continue; }
                if n > 0 { s.push(','); }
                n += 1;
                s.push_str("{\"t\":");
                match kid(&d, Some(r), "t") { Some(te) => json_str(&mut s, &d.text(te)), None => s.push_str("\"\"") }
                run_json(&d, kid(&d, Some(r), "rPr").or(lvl1), &def_color, major, &th, &mut s);
                s.push('}');
                any = true;
            }
            if !any {
                if n > 0 { s.push(','); }
                s.push_str("{\"t\":\"\u{200b}\"");
                run_json(&d, end.or(lvl1), &def_color, major, &th, &mut s);
                s.push('}');
            }
            s.push_str("]}");
        }
        s.push(']');
    }
    s.push('}');
    set_result(s.into_bytes());
    0
}

// ---- 【追加 0.10403】画像の塗り (src/office-core/dml.ts の fillImage の読み) ----

/// blipFill を読む。tp = elTree の字 (blipFill 1 つ)。結果は JSON {"id": 画像の関係 Id (SVG があればそちら) | null,
/// "crop": [左, 上, 幅, 高さ] (% 。切り取りが無い・幅か高さが 0 以下なら null), "gray": 灰色にするか, "opacity": 不透明度 | null}
#[no_mangle]
pub unsafe extern "C" fn dml_blip(tp: *const u16, tn: usize) -> i32 {
    let (d, tops) = tree_doc(slice(tp, tn));
    let bf = tops.first().copied().flatten();
    let blip = kid(&d, bf, "blip");
    let mut id = rel_id(&d, blip, "embed");
    let found = |name: &str| { let mut o = Vec::new(); if let Some(b) = blip { desc(&d, b, name, &mut o); } o };
    for e in found("svgBlip") { if let Some(x) = truthy(rel_id(&d, Some(e), "embed")) { id = Some(x); } }
    let mut s = String::from("{\"id\":");
    opt_json(&mut s, id);
    let sr = kid(&d, bf, "srcRect");
    let q = |n: &str| num0(&d, sr, n) / 100000.0;
    let (l, t, r, b) = (q("l"), q("t"), q("r"), q("b"));
    s.push_str(",\"crop\":");
    let (fw, fh) = (1.0 - l - r, 1.0 - t - b);
    if (l != 0.0 || t != 0.0 || r != 0.0 || b != 0.0) && fw > 0.0 && fh > 0.0 {
        s.push('['); json_num(&mut s, -l / fw * 100.0); s.push(','); json_num(&mut s, -t / fh * 100.0);
        s.push(','); json_num(&mut s, 100.0 / fw); s.push(','); json_num(&mut s, 100.0 / fh); s.push(']');
    } else { s.push_str("null"); }
    s.push_str(if found("grayscl").is_empty() { ",\"gray\":false" } else { ",\"gray\":true" });
    s.push_str(",\"opacity\":");
    match found("alphaModFix").first() { Some(&a) => json_num(&mut s, onum(oa(&d, Some(a), "amt")).unwrap_or(100000.0) / 100000.0), None => s.push_str("null") }
    s.push('}');
    set_result(s.into_bytes());
    0
}
