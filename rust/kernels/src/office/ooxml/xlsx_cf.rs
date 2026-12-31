//! 【追加 0.14011】Excel の条件付き書式 (ECMA-376 Part 1 の 18.3.1.18 conditionalFormatting・18.8.14 dxfs) の読み。
//! doc = シートの根の開きの札 + conditionalFormatting の要素 + 根の閉じの札 (JS がシートから抜き出す)、styles = styles.xml の字、
//! ctx = xlsx_sheet と同じ (テーマの色 12 個 + "\n" + 色番号の表か "-")。判定と描画は src/office-core/ooxml/xlsx-cf.ts

use crate::office::ooxml::package::{all, kid, kids, oa, onum, root_ok, slice, xl_color, Theme, S};
use crate::set_result;
use crate::base::xml::{eq, json_num, json_str, parse, u, Doc};

fn attr_str(s: &mut String, d: &Doc, e: usize, name: &str, key: &str) {   // 属性 name があれば ,"key":値 を足す
    if let Some(v) = oa(d, Some(e), name) { s.push_str(",\""); s.push_str(key); s.push_str("\":"); json_str(s, v); }
}
fn flag(d: &Doc, e: usize, name: &str, def: bool) -> bool { xsd(oa(d, Some(e), name), def) }   // 真偽の属性 name を読む (無ければ def)
fn xsd(v: Option<&[u16]>, def: bool) -> bool {   // XML Schema の真偽 (1・true・0・false。ほかは def)
    match v { Some(v) if eq(v, "1") || eq(v, "true") => true, Some(v) if eq(v, "0") || eq(v, "false") => false, _ => def }
}
struct Ctx<'a> { th: Theme, ix: Option<Vec<Option<S>>>, sd: Option<&'a Doc> }   // 色を引くのに使うもの (テーマ・番号の色の表・スタイルの文書)
fn color_of(d: &Doc, el: Option<usize>, c: &Ctx) -> Option<S> { xl_color(d, el, Some(&c.th), c.ix.as_ref()).filter(|x| !x.is_empty()) }   // 要素 el の色の指定を引く (空なら None)
fn color_key(s: &mut String, key: &str, v: Option<S>) {   // 色があれば ,"key":色 を足す
    if let Some(v) = v { s.push_str(",\""); s.push_str(key); s.push_str("\":"); json_str(s, &v); }
}
/// dxf 1 つ (指定のある性質だけ)
fn dxf_json(s: &mut String, c: &Ctx, dxf: usize) {
    let Some(d) = c.sd else { s.push_str("null"); return };
    s.push_str("{\"d\":1");
    if let Some(f) = kid(d, Some(dxf), "font") {
        for (tag, key) in [("b", "b"), ("i", "i"), ("strike", "strike")] {
            if let Some(e) = kid(d, Some(f), tag) { s.push_str(",\""); s.push_str(key); s.push_str(if xsd(oa(d, Some(e), "val"), true) { "\":true" } else { "\":false" }); }
        }
        if let Some(e) = kid(d, Some(f), "u") { s.push_str(if oa(d, Some(e), "val").is_some_and(|v| eq(v, "none")) { ",\"u\":false" } else { ",\"u\":true" }); }
        color_key(s, "color", color_of(d, kid(d, Some(f), "color"), c));
    }
    if let Some(fill) = kid(d, Some(dxf), "fill") {
        // dxf の塗りは、模様の指定が無いか solid なら背景の色 (bgColor) で塗る
        if let Some(pf) = kid(d, Some(fill), "patternFill") {
            if !oa(d, Some(pf), "patternType").is_some_and(|v| eq(v, "none")) {
                color_key(s, "fill", color_of(d, kid(d, Some(pf), "bgColor"), c).or_else(|| color_of(d, kid(d, Some(pf), "fgColor"), c)));
            }
        } else if let Some(gf) = kid(d, Some(fill), "gradientFill") {
            let stop = kids(d, Some(gf), Some("stop")).into_iter().next();
            color_key(s, "fill", color_of(d, kid(d, stop, "color"), c));
        }
    }
    if let Some(b) = kid(d, Some(dxf), "border") {
        for (tags, key) in [(["left", "start"], "bl"), (["right", "end"], "br"), (["top", "top"], "bt"), (["bottom", "bottom"], "bb")] {
            let Some(e) = kid(d, Some(b), tags[0]).or_else(|| kid(d, Some(b), tags[1])) else { continue };
            let Some(st) = oa(d, Some(e), "style").filter(|x| !x.is_empty() && !eq(x, "none")) else { continue };
            s.push_str(",\""); s.push_str(key); s.push_str("\":{\"style\":"); json_str(s, st);
            s.push_str(",\"color\":"); json_str(s, &color_of(d, kid(d, Some(e), "color"), c).unwrap_or_else(|| u("#000000"))); s.push('}');
        }
    }
    if let Some(nf) = kid(d, Some(dxf), "numFmt") { attr_str(s, d, nf, "formatCode", "fmt"); }
    s.push('}');
}
/// cfvo と color の並び
fn scale_json(s: &mut String, d: &Doc, e: usize, c: &Ctx) {
    s.push_str(",\"cfvo\":[");
    for (i, v) in kids(d, Some(e), Some("cfvo")).into_iter().enumerate() {
        if i > 0 { s.push(','); }
        s.push_str(if xsd(oa(d, Some(v), "gte"), true) { "{\"gte\":true" } else { "{\"gte\":false" });
        attr_str(s, d, v, "type", "type");
        attr_str(s, d, v, "val", "val");
        s.push('}');
    }
    s.push_str("],\"colors\":[");
    for (i, v) in kids(d, Some(e), Some("color")).into_iter().enumerate() {
        if i > 0 { s.push(','); }
        json_str(s, &color_of(d, Some(v), c).unwrap_or_else(|| u("#000000")));
    }
    s.push(']');
}

/// 結果は JSON: [{"sqref":字,"rules":[…]}]。-1 = 根から壊れている
#[unsafe(no_mangle)]
pub unsafe extern "C" fn xlsx_cf(tp: *const u16, tn: usize, yp: *const u16, yn: usize, cp: *const u16, cn: usize) -> i32 { unsafe {
    let d = parse(slice(tp, tn));
    if root_ok(&d).is_none() { return -1; }
    let sd = if yn == 0 { None } else { Some(parse(slice(yp, yn))) };
    let ctx = slice(cp, cn);
    let mut lines = ctx.split(|&c| c == 0x0A);
    let cols_l = lines.next().unwrap_or(&[]);
    let ix_l = lines.next().unwrap_or(&[]);
    let mut th = Theme { colors: Vec::new(), fonts: [None, None, None, None], line_w: Vec::new() };
    for (k, v) in cols_l.split(|&c| c == 0x2C).enumerate() { if k < 12 && !v.is_empty() { th.colors.push((u(crate::office::ooxml::package::THEME_KEYS[k]), v.to_vec())); } }
    let ix = if eq(ix_l, "-") { None } else if ix_l.is_empty() { Some(Vec::new()) } else { Some(ix_l.split(|&c| c == 0x2C).map(|v| if v.is_empty() { None } else { Some(v.to_vec()) }).collect()) };
    let c = Ctx { th, ix, sd: sd.as_ref() };
    let dxfs: Vec<usize> = c.sd.map_or_else(Vec::new, |y| kids(y, kid(y, y.root, "dxfs"), Some("dxf")));
    let mut s = String::from("[");
    let mut first_cf = true;
    for cf in all(&d, "conditionalFormatting") {
        let Some(sq) = oa(&d, Some(cf), "sqref") else { continue };
        if !first_cf { s.push(','); }
        first_cf = false;
        s.push_str("{\"sqref\":"); json_str(&mut s, sq); s.push_str(",\"rules\":[");
        for (i, r) in kids(&d, Some(cf), Some("cfRule")).into_iter().enumerate() {
            if i > 0 { s.push(','); }
            s.push_str("{\"priority\":"); json_num(&mut s, onum(oa(&d, Some(r), "priority")).unwrap_or(0.0));
            attr_str(&mut s, &d, r, "type", "type");
            attr_str(&mut s, &d, r, "operator", "op");
            attr_str(&mut s, &d, r, "text", "text");
            attr_str(&mut s, &d, r, "timePeriod", "period");
            for (name, key) in [("rank", "rank"), ("stdDev", "std")] {
                if let Some(v) = onum(oa(&d, Some(r), name)) { s.push_str(",\""); s.push_str(key); s.push_str("\":"); json_num(&mut s, v); }
            }
            for (name, key, def) in [("stopIfTrue", "stop", false), ("percent", "percent", false), ("bottom", "bottom", false), ("aboveAverage", "above", true), ("equalAverage", "equal", false)] {
                if flag(&d, r, name, def) { s.push_str(",\""); s.push_str(key); s.push_str("\":true"); }
            }
            s.push_str(",\"f\":[");
            for (j, f) in kids(&d, Some(r), Some("formula")).into_iter().enumerate() { if j > 0 { s.push(','); } json_str(&mut s, &d.text(f)); }
            s.push(']');
            if let (Some(y), Some(id)) = (c.sd, onum(oa(&d, Some(r), "dxfId"))) {
                if let Some(&x) = dxfs.get(id as usize) { let _ = y; s.push_str(",\"dxf\":"); dxf_json(&mut s, &c, x); }
            }
            if let Some(e) = kid(&d, Some(r), "colorScale") { s.push_str(",\"scale\":{\"k\":1"); scale_json(&mut s, &d, e, &c); s.push('}'); }
            if let Some(e) = kid(&d, Some(r), "dataBar") {
                s.push_str(",\"bar\":{\"k\":1"); scale_json(&mut s, &d, e, &c);
                if !flag(&d, e, "showValue", true) { s.push_str(",\"hide\":true"); }
                s.push('}');
            }
            if let Some(e) = kid(&d, Some(r), "iconSet") {
                s.push_str(",\"icon\":{\"k\":1"); scale_json(&mut s, &d, e, &c);
                attr_str(&mut s, &d, e, "iconSet", "set");
                if flag(&d, e, "reverse", false) { s.push_str(",\"reverse\":true"); }
                if !flag(&d, e, "showValue", true) { s.push_str(",\"hide\":true"); }
                s.push('}');
            }
            s.push('}');
        }
        s.push_str("]}");
    }
    s.push(']');
    set_result(s.into_bytes());
    0
}}
