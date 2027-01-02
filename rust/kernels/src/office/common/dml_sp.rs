//! 【追加 0.10401】DrawingML の図形の性質 (spPr・style の位置と大きさ xfrm・塗り・線) を読む (src/office-core/dml/render.ts の xfrmOf・fillOf・lineOf
//! から移した。0.10400 までの TypeScript は tests/unit/ref/dml-sp-ts.ts)。色は office/ooxml/package.rs の dml_color。
//!
//! 要素は JS の側で DOM の木を縮めた字 (prelude.ts の elTree) にして渡す: 要素は U+0002 名前 (U+0001 属性名 U+0001 値)… 子… U+0003、
//! 子の文字 (と CDATA) は U+0004 文字 (【追加 0.10402】textContent を同じにするため)。
//! 名前は局所名だけ (ここで見るのは局所名だけ。prelude.ts の ooxmlChild・ooxmlAttr と同じ)。名前が空の要素は「要素なし」(null)。
//! XML の文字に U+0001〜U+0004 は入らないので区切りに使える。図形の部品の XML を丸ごと Rust で読むようになるまでの橋。

use crate::base::jsutil::json_num_push as json_num;
use crate::office::ooxml::package::{dml_color, index, kid, kids, oa, onum, rel_id, slice, theme_from_pairs, Theme, S};
use crate::set_result;
use crate::base::xml::{eq, json_str, js_number, Attr, Child, Doc, Elem};
use crate::office::ooxml::xmlss::jmax;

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
                    // 【追加 0.10631】名前空間のある属性は 名前空間 U+0005 局所名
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
    if let Some(w) = p.next() && !w.is_empty() { th.line_w = w.split(|&c| c == 0x2C).map(js_number).collect(); }
    if let Some(f) = p.next() {
        for (i, x) in f.split(|&c| c == 1).take(4).enumerate() { th.fonts[i] = if x == [3] { None } else { Some(x.to_vec()) }; }
    }
    th
}

fn color_json(s: &mut String, c: &Option<(S, f64)>) {   // 色と透明度を JSON で足す (無ければ null)
    match c {
        None => s.push_str("null"),
        Some((c, a)) => { s.push_str("{\"color\":"); json_str(s, c); s.push_str(",\"alpha\":"); json_num(s, *a); s.push('}'); }
    }
}
fn num0(d: &Doc, e: Option<usize>, n: &str) -> f64 { onum(oa(d, e, n)).unwrap_or(0.0) }   // 属性 n を数で返す (無い・数でないときは 0)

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

/// fillOf。grpFill は "grp" (JS がグループの塗りにする)、blipFill は {"blip": blip_json}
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
        if eq(n, "blipFill") { s.push_str("{\"blip\":"); blip_json(d, Some(c), s); s.push('}'); return; }   // 【変更 0.10671】画像の読みも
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
    let black = || (crate::base::xml::u("#000000"), 1.0);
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

// ---- 【追加 0.10402】図形の中の文字 (src/office-core/dml/render.ts の dmlText・runStyle・hasText と、renderShape の文字の枠の読み) ----

/// el の中 (el は入れない) の局所名の合う子孫 (文書の順。ooxmlAll(el, name))
fn desc(d: &Doc, el: usize, name: &str, out: &mut Vec<usize>) {
    let mut st = vec![kids(d, Some(el), None).into_iter()];   // 【変更】深い入れ子でスタックがあふれないように繰り返しで (順は同じ)
    while let Some(top) = st.last_mut() {
        let Some(c) = top.next() else { st.pop(); continue };
        if eq(&d.els[c].local, name) { out.push(c); }
        st.push(kids(d, Some(c), None).into_iter());
    }
}
fn opt_json(s: &mut String, v: Option<&[u16]>) { match v { Some(v) => json_str(s, v), None => s.push_str("null") } }   // 文字か null を JSON に足す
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

/// 図形の文字 (has: 文字があるか、pad: [上, 右, 下, 左] (px)、justify、writing: null・"v"・"v180"、nowrap、
/// paras?: [{"align"?, "marL"?, "ind"?, "runs": [{"br": true} | {"t", "sz", "b"?, "i"?, "deco"?, "base"?, "color", "lat", "ea"}]}])。
/// paras = false なら段落を読まない (Word の文字枠を描くとき)
fn text_json(d: &Doc, tb: Option<usize>, style: Option<usize>, body: Option<usize>, th: &Theme, paras: bool, s: &mut String) {
    s.push_str("{\"has\":");
    let has = tb.is_some_and(|tb| { let mut ts = Vec::new(); desc(d, tb, "t", &mut ts); ts.iter().any(|&t| !d.text(t).is_empty()) });
    s.push_str(if has { "true" } else { "false" });
    s.push_str(",\"pad\":[");
    for (i, (n, dv)) in [("tIns", 45720.0), ("rIns", 91440.0), ("bIns", 45720.0), ("lIns", 91440.0)].iter().enumerate() {
        if i > 0 { s.push(','); }
        json_num(s, onum(oa(d, body, n)).unwrap_or(*dv) / 9525.0);
    }
    let anc = truthy(oa(d, body, "anchor"));
    s.push_str(match anc { Some(a) if eq(a, "ctr") => "],\"justify\":\"center\"", Some(a) if eq(a, "b") => "],\"justify\":\"flex-end\"", _ => "],\"justify\":\"flex-start\"" });
    let vert = oa(d, body, "vert");
    s.push_str(match vert {
        Some(v) if ["vert", "eaVert", "wordArtVertRtl", "mongolianVert"].iter().any(|k| eq(v, k)) => ",\"writing\":\"v\"",
        Some(v) if eq(v, "vert270") => ",\"writing\":\"v180\"",
        _ => ",\"writing\":null",
    });
    s.push_str(if oa(d, body, "wrap").is_some_and(|v| eq(v, "none")) { ",\"nowrap\":true" } else { ",\"nowrap\":false" });
    if paras && tb.is_some() {
        let fref = kid(d, style, "fontRef");
        let def_color = if fref.is_some() { dml_color(d, fref, Some(th), None) } else { None };
        let major = fref.is_some() && oa(d, fref, "idx").is_some_and(|v| eq(v, "major"));
        let lvl1 = kid(d, kid(d, kid(d, tb, "lstStyle"), "lvl1pPr"), "defRPr");
        s.push_str(",\"paras\":[");
        for (pi, p) in kids(d, tb, Some("p")).into_iter().enumerate() {
            if pi > 0 { s.push(','); }
            s.push('{');
            let ppr = kid(d, Some(p), "pPr");
            let mut first = true;
            let mut key = |s: &mut String, k: &str| { if !first { s.push(','); } first = false; s.push('"'); s.push_str(k); s.push_str("\":"); };
            if let Some(a) = truthy(oa(d, ppr, "algn")) {
                key(s, "align");
                s.push_str(if eq(a, "ctr") { "\"center\"" } else if eq(a, "r") { "\"right\"" } else if eq(a, "just") || eq(a, "dist") { "\"justify\"" } else { "\"left\"" });
            }
            let mar_l = num0(d, ppr, "marL");
            let ind = num0(d, ppr, "indent");
            if mar_l != 0.0 { key(s, "marL"); json_num(s, mar_l / 9525.0); }
            if ind != 0.0 { key(s, "ind"); json_num(s, ind / 9525.0); }
            key(s, "runs");
            s.push('[');
            let end = kid(d, Some(p), "endParaRPr");
            let mut any = false;
            let mut n = 0;
            for r in kids(d, Some(p), None) {
                let l = &d.els[r].local;
                if eq(l, "br") { if n > 0 { s.push(','); } n += 1; s.push_str("{\"br\":true}"); continue; }
                if !eq(l, "r") && !eq(l, "fld") { continue; }
                if n > 0 { s.push(','); }
                n += 1;
                s.push_str("{\"t\":");
                match kid(d, Some(r), "t") { Some(te) => json_str(s, &d.text(te)), None => s.push_str("\"\"") }
                run_json(d, kid(d, Some(r), "rPr").or(lvl1), &def_color, major, th, s);
                s.push('}');
                any = true;
            }
            if !any {
                if n > 0 { s.push(','); }
                s.push_str("{\"t\":\"\u{200b}\"");
                run_json(d, end.or(lvl1), &def_color, major, th, s);
                s.push('}');
            }
            s.push_str("]}");
        }
        s.push(']');
    }
    s.push('}');
}

// ---- 【追加 0.10631】画像の塗り (src/office-core/dml/render.ts の fillImage の読み) ----

/// blipFill を読む ({"id": 画像の関係 Id (SVG があればそちら) | null, "crop": [左, 上, 幅, 高さ] (% 。切り取りが無い・幅か高さが 0 以下なら null),
/// "gray": 灰色にするか, "opacity": 不透明度 | null})
fn blip_json(d: &Doc, bf: Option<usize>, s: &mut String) {
    let blip = kid(d, bf, "blip");
    let mut id = rel_id(d, blip, "embed");
    let found = |name: &str| { let mut o = Vec::new(); if let Some(b) = blip { desc(d, b, name, &mut o); } o };
    for e in found("svgBlip") { if let Some(x) = truthy(rel_id(d, Some(e), "embed")) { id = Some(x); } }
    s.push_str("{\"id\":");
    opt_json(s, id);
    let sr = kid(d, bf, "srcRect");
    let q = |n: &str| num0(d, sr, n) / 100000.0;
    let (l, t, r, b) = (q("l"), q("t"), q("r"), q("b"));
    s.push_str(",\"crop\":");
    let (fw, fh) = (1.0 - l - r, 1.0 - t - b);
    if (l != 0.0 || t != 0.0 || r != 0.0 || b != 0.0) && fw > 0.0 && fh > 0.0 {
        s.push('['); json_num(s, -l / fw * 100.0); s.push(','); json_num(s, -t / fh * 100.0);
        s.push(','); json_num(s, 100.0 / fw); s.push(','); json_num(s, 100.0 / fh); s.push(']');
    } else { s.push_str("null"); }
    s.push_str(if found("grayscl").is_empty() { ",\"gray\":false" } else { ",\"gray\":true" });
    s.push_str(",\"opacity\":");
    match found("alphaModFix").first() { Some(&a) => json_num(s, onum(oa(d, Some(a), "amt")).unwrap_or(100000.0) / 100000.0), None => s.push_str("null") }
    s.push('}');
}

// ---- 【追加 0.10671】図 1 つ (図形・画像・グループ・グラフィックの枠) をまるごと読む (src/office-core/dml/render.ts の render・choose・renderGroup・
//      renderPic・renderFrame・renderShape の読みと箱の計算。0.10631 までの TypeScript は tests/unit/ref/dml-render-ts.ts) ----

const PICKS: [&str; 9] = ["sp", "pic", "grpSp", "cxnSp", "graphicFrame", "wsp", "wgp", "drawing", "pict"];
fn has(u: &[u16], t: &str) -> bool { let t: Vec<u16> = t.encode_utf16().collect(); u.windows(t.len()).any(|w| w == &t[..]) }   // u の中に t があるか
/// choose (AlternateContent なら分かる方を選ぶ)
fn choose(d: &Doc, node: Option<usize>) -> Option<usize> {
    let node = node?;
    if !eq(&d.els[node].local, "AlternateContent") { return Some(node); }
    let pick = |e: Option<usize>| kids(d, e, None).into_iter().find(|&k| PICKS.iter().any(|p| eq(&d.els[k].local, p)));
    let c = pick(kid(d, Some(node), "Choice"));
    if let Some(c) = c {
        if eq(&d.els[c].local, "graphicFrame") {
            let uri = oa(d, kid(d, kid(d, Some(c), "graphic"), "graphicData"), "uri").unwrap_or(&[]);
            if !has(uri, "chart") && !has(uri, "diagram") && !has(uri, "picture") { return pick(kid(d, Some(node), "Fallback")).or(Some(c)); }
        }
        return Some(c);
    }
    pick(kid(d, Some(node), "Fallback"))
}
/// 要素の道 (根からの子の要素の番号。JS が要素を探すのに使う)
fn path_json(d: &Doc, e: usize, s: &mut String) {
    let mut p = Vec::new();
    let mut x = e;
    while let Some(up) = d.els[x].parent {
        let i = kids(d, Some(up), None).iter().position(|&k| k == x).unwrap_or(0);
        p.push(i);
        x = up;
    }
    s.push('[');
    for (i, k) in p.iter().rev().enumerate() { if i > 0 { s.push(','); } s.push_str(&k.to_string()); }
    s.push(']');
}
struct Bx { x: f64, y: f64, w: f64, h: f64 }
/// 箱の数 (NaN・Infinity は JSON に書けないので "\u0000NaN" などの字にし、JS が JSON.parse の reviver で戻す)
fn bnum(s: &mut String, v: f64) {
    if v.is_nan() { s.push_str("\"\\u0000NaN\""); } else if v.is_infinite() { s.push_str(if v > 0.0 { "\"\\u0000Infinity\"" } else { "\"\\u0000-Infinity\"" }); } else { json_num(s, v); }
}
fn box_json(b: &Bx, s: &mut String) {   // 図形の枠 (x・y・幅・高さ) を JSON で足す
    s.push_str("\"box\":{\"x\":"); bnum(s, b.x); s.push_str(",\"y\":"); bnum(s, b.y);
    s.push_str(",\"w\":"); bnum(s, b.w); s.push_str(",\"h\":"); bnum(s, b.h); s.push('}');
}
/// xfrm の数 (無ければ None)
struct Xf { x: f64, y: f64, cx: f64, cy: f64, chx: Option<f64>, chy: Option<f64>, chcx: Option<f64>, chcy: Option<f64> }
fn xf_of(d: &Doc, sp: Option<usize>) -> Option<Xf> {   // xfrm の位置・大きさ (と子の座標系) を読む (無ければ None)
    let x = kid(d, sp, "xfrm")?;
    let (o, e, co, ce) = (kid(d, Some(x), "off"), kid(d, Some(x), "ext"), kid(d, Some(x), "chOff"), kid(d, Some(x), "chExt"));
    let opt = |el: Option<usize>, n: &str| el.map(|_| num0(d, el, n));
    Some(Xf { x: num0(d, o, "x"), y: num0(d, o, "y"), cx: num0(d, e, "cx"), cy: num0(d, e, "cy"), chx: opt(co, "x"), chy: opt(co, "y"), chcx: opt(ce, "cx"), chcy: opt(ce, "cy") })
}
fn nz(v: Option<f64>) -> Option<f64> { v.filter(|&x| x != 0.0 && !x.is_nan()) }   // 0 と NaN を None にする

/// render: 図 1 つを JSON にする (描かないものは null)。txbx = Word の文字枠を JS が描くか
fn node_json(d: &Doc, node0: Option<usize>, b: &Bx, th: &Theme, txbx_js: bool, depth: usize, s: &mut String) {
    let Some(node) = choose(d, node0) else { s.push_str("null"); return };
    if depth > 200 { s.push_str("null"); return; }   // 入れ子が深すぎる (JS ではスタックが尽きる所)
    let l = d.els[node].local.clone();
    let k = String::from_utf16_lossy(&l);
    match k.as_str() {
        "pic" => pic_json(d, node, b, th, s),
        "grpSp" | "wgp" | "wpc" => {
            let gp = kid(d, Some(node), "grpSpPr");
            s.push_str("{\"k\":\"grp\","); box_json(b, s);
            s.push_str(",\"xf\":"); xfrm_json(d, gp, s);
            s.push_str(",\"fill\":"); fill_json(d, gp, None, Some(th), s);
            let xf = xf_of(d, gp);
            let chx = xf.as_ref().map_or(0.0, |x| x.chx.unwrap_or(x.x));
            let chy = xf.as_ref().map_or(0.0, |x| x.chy.unwrap_or(x.y));
            let chcx = xf.as_ref().and_then(|x| nz(x.chcx).or(nz(Some(x.cx)))).unwrap_or(b.w * 9525.0);
            let chcy = xf.as_ref().and_then(|x| nz(x.chcy).or(nz(Some(x.cy)))).unwrap_or(b.h * 9525.0);
            let (sx, sy) = (b.w / chcx, b.h / chcy);
            s.push_str(",\"kids\":[");
            let mut n = 0;
            for c0 in kids(d, Some(node), None) {
                let Some(c) = choose(d, Some(c0)) else { continue };
                if !["sp", "pic", "grpSp", "cxnSp", "graphicFrame", "wsp", "wgp"].iter().any(|p| eq(&d.els[c].local, p)) { continue; }
                let sp = kid(d, Some(c), "spPr").or_else(|| kid(d, Some(c), "grpSpPr"));
                let mut cx = xf_of(d, sp).map(|x| (x.x, x.y, x.cx, x.cy));
                if eq(&d.els[c].local, "graphicFrame")
                    && let Some(x) = kid(d, Some(c), "xfrm") {
                        let (o, e) = (kid(d, Some(x), "off"), kid(d, Some(x), "ext"));
                        cx = Some((num0(d, o, "x"), num0(d, o, "y"), num0(d, e, "cx"), num0(d, e, "cy")));
                    }
                let Some((x, y, w, h)) = cx else { continue };
                let cb = Bx { x: (x - chx) * sx, y: (y - chy) * sy, w: w * sx, h: h * sy };
                if n > 0 { s.push(','); }
                n += 1;
                node_json(d, Some(c), &cb, th, txbx_js, depth + 1, s);
            }
            s.push_str("]}");
        }
        "graphicFrame" => {
            let gd = kid(d, kid(d, Some(node), "graphic"), "graphicData");
            let uri = oa(d, gd, "uri").unwrap_or(&[]).to_vec();
            if has(&uri, "picture") && let Some(p) = kid(d, gd, "pic") { pic_json(d, p, b, th, s); return; }
            s.push_str("{\"k\":\"frame\","); box_json(b, s);
            if has(&uri, "chart") { s.push_str(",\"chart\":"); opt_json(s, rel_id(d, kid(d, gd, "chart"), "id")); }
            else if has(&uri, "diagram") { s.push_str(",\"diagram\":"); opt_json(s, rel_id(d, kid(d, gd, "relIds"), "dm")); }
            s.push('}');
        }
        "sp" | "cxnSp" | "wsp" => {
            let sp = kid(d, Some(node), "spPr");
            let style = kid(d, Some(node), "style");
            s.push_str("{\"k\":\"sp\","); box_json(b, s);
            s.push_str(",\"xf\":"); xfrm_json(d, sp, s);
            s.push_str(",\"fill\":"); fill_json(d, sp, style, Some(th), s);
            s.push_str(",\"line\":"); line_json(d, sp, style, Some(th), s);
            if eq(&l, "cxnSp") { s.push_str(",\"conn\":true"); }
            s.push_str(",\"parts\":");
            let g = crate::office::common::dml_geom::geom_text(d, kid(d, sp, "prstGeom"), kid(d, sp, "custGeom"));
            crate::office::common::dml_geom::geom_json(&g, jmax(0.0, b.w), jmax(0.0, b.h), s);
            let tb = kid(d, Some(node), "txBody");
            let txbx = kid(d, Some(node), "txbx");
            if tb.is_some() || txbx.is_some() {
                let body = kid(d, Some(node), "bodyPr").or_else(|| kid(d, tb, "bodyPr"));
                s.push_str(",\"tx\":");
                text_json(d, tb, style, body, th, !(txbx.is_some() && txbx_js), s);
            }
            if let Some(t) = txbx { s.push_str(",\"txbx\":"); path_json(d, t, s); }
            s.push('}');
        }
        _ => s.push_str("null"),
    }
}
fn pic_json(d: &Doc, node: usize, b: &Bx, th: &Theme, s: &mut String) {   // 画像の図形を JSON で足す
    let sp = kid(d, Some(node), "spPr");
    s.push_str("{\"k\":\"pic\","); box_json(b, s);
    s.push_str(",\"xf\":"); xfrm_json(d, sp, s);
    s.push_str(",\"line\":"); line_json(d, sp, kid(d, Some(node), "style"), Some(th), s);
    s.push_str(",\"blip\":"); blip_json(d, kid(d, Some(node), "blipFill"), s);
    s.push('}');
}

/// 図を読む。tp = elTree の字 (図の要素 1 つ)、hp = テーマ (theme_js)、x・y・w・h = 置く箱 (px)、
/// flags: 1 = Word の文字枠を JS が描く、2 = 要素は SmartArt の描画済みの図の並び (spTree。子ごとに xfrm から箱を決める)。
/// 結果は JSON (図 1 つ、または flags 2 なら図の並び)。図は {"k": "sp"・"pic"・"grp"・"frame", "box", …} か null
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dml_node(tp: *const u16, tn: usize, hp: *const u16, hn: usize, x: f64, y: f64, w: f64, h: f64, flags: u32) -> i32 { unsafe {
    let (d, tops) = tree_doc(slice(tp, tn));
    let th = theme_js(slice(hp, hn));
    let node = tops.first().copied().flatten();
    let mut s = String::new();
    if flags & 2 != 0 {
        s.push('[');
        let mut n = 0;
        for c in kids(&d, node, None) {
            let Some(xf) = xf_of(&d, kid(&d, Some(c), "spPr")) else { continue };
            if n > 0 { s.push(','); }
            n += 1;
            let b = Bx { x: xf.x / 9525.0, y: xf.y / 9525.0, w: xf.cx / 9525.0, h: xf.cy / 9525.0 };
            node_json(&d, Some(c), &b, &th, flags & 1 != 0, 0, &mut s);
        }
        s.push(']');
    } else {
        node_json(&d, node, &Bx { x, y, w, h }, &th, flags & 1 != 0, 0, &mut s);
    }
    set_result(s.into_bytes());
    0
}}

/// 【追加 0.10672】読んだ文書の要素を elTree と同じ字にする (要素は U+0002 局所名 (U+0001 [名前空間 U+0005] 属性の局所名 U+0001 値)… 子… U+0003、
/// 子の文字と CDATA は U+0004 文字。コメント・PI は入らない)。DOM を作らずに読んだ図を dml_node に渡す
pub(crate) fn el_tree(d: &Doc, e: Option<usize>, out: &mut Vec<u16>) {
    let Some(e) = e else { out.extend_from_slice(&[2, 3]); return };
    // 深い入れ子でもスタックを使い切らないよう、並びでたどる
    let mut st: Vec<(usize, usize)> = vec![(e, 0)];
    while let Some((x, k)) = st.pop() {
        let el = &d.els[x];
        if k == 0 {
            out.push(2);
            out.extend_from_slice(&el.local);
            for a in &el.attrs {
                out.push(1);
                if let Some(n) = a.ns { out.extend_from_slice(&d.nss[n]); out.push(5); }
                out.extend_from_slice(&a.local);
                out.push(1);
                out.extend_from_slice(&a.value);
            }
        }
        match el.kids.get(k) {
            None => out.push(3),
            Some(c) => {
                st.push((x, k + 1));
                match c { Child::E(y) => st.push((*y, 0)), Child::T(t) | Child::C(t) => { out.push(4); out.extend_from_slice(t); } }
            }
        }
    }
}

/// 【追加 0.10672】Excel のシートの図の部品 (xl/drawings/drawingN.xml) を読む (xlsx.ts の readSheetDrawing から移した。0.10671 までの TypeScript は
/// tests/unit/ref/xlsx-drawing-ts.ts)。根から壊れていれば -1。結果は JSON の並び
/// [{"kind", "from", "to", "ext", "pos", "tree"}] (tree は図の要素を elTree と同じ字にしたもの。置く箱が決まってから dml_node に渡す)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn xlsx_drawing(tp: *const u16, tn: usize) -> i32 { unsafe {
    let d = crate::base::xml::parse(slice(tp, tn));
    let Some(root) = crate::office::ooxml::package::root_ok(&d) else { return -1 };
    let num_t = |e: Option<usize>| -> f64 { match e { None => 0.0, Some(e) => onum(Some(&d.text(e))).unwrap_or(0.0) } };
    let num_a = |e: usize, n: &str| -> f64 { onum(oa(&d, Some(e), n)).unwrap_or(0.0) };
    let pos = |s: &mut String, e: Option<usize>| match e {
        None => s.push_str("null"),
        Some(e) => {
            let e = Some(e);
            s.push_str("{\"c\":"); json_num(s, num_t(kid(&d, e, "col")));
            s.push_str(",\"cOff\":"); json_num(s, num_t(kid(&d, e, "colOff")));
            s.push_str(",\"r\":"); json_num(s, num_t(kid(&d, e, "row")));
            s.push_str(",\"rOff\":"); json_num(s, num_t(kid(&d, e, "rowOff")));
            s.push('}');
        }
    };
    const NODES: [&str; 6] = ["sp", "pic", "grpSp", "cxnSp", "graphicFrame", "AlternateContent"];
    let mut s = String::from("[");
    let mut tree = Vec::new();
    for a in kids(&d, Some(root), None) {
        let ln = &d.els[a].local;
        if !eq(ln, "twoCellAnchor") && !eq(ln, "oneCellAnchor") && !eq(ln, "absoluteAnchor") { continue; }
        let Some(node) = kids(&d, Some(a), None).into_iter().find(|&k| NODES.iter().any(|n| eq(&d.els[k].local, n))) else { continue };
        if s.len() > 1 { s.push(','); }
        s.push_str("{\"kind\":"); json_str(&mut s, ln);
        s.push_str(",\"from\":"); pos(&mut s, kid(&d, Some(a), "from"));
        s.push_str(",\"to\":"); pos(&mut s, kid(&d, Some(a), "to"));
        s.push_str(",\"ext\":");
        match kid(&d, Some(a), "ext") {
            None => s.push_str("null"),
            Some(e) => { s.push_str("{\"cx\":"); json_num(&mut s, num_a(e, "cx")); s.push_str(",\"cy\":"); json_num(&mut s, num_a(e, "cy")); s.push('}'); }
        }
        s.push_str(",\"pos\":");
        match kid(&d, Some(a), "pos") {
            None => s.push_str("null"),
            Some(e) => { s.push_str("{\"x\":"); json_num(&mut s, num_a(e, "x")); s.push_str(",\"y\":"); json_num(&mut s, num_a(e, "y")); s.push('}'); }
        }
        tree.clear();
        el_tree(&d, Some(node), &mut tree);
        s.push_str(",\"tree\":"); json_str(&mut s, &tree);
        s.push('}');
    }
    s.push(']');
    set_result(s.into_bytes());
    0
}}
