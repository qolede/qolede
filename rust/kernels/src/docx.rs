//! 【追加 0.10681】Word (docx) の書式の要素 (段落の w:pPr・文字の w:rPr・罫線・網掛け w:shd) の読み (src/office-core/docx.ts の readPPr・readRPr・
//! readBorder・shdFill・ilvlOf から移した。0.10672 までの TypeScript は tests/unit/ref/docx-props-ts.ts)。
//!
//! 受け継いだ書式に重ねる所は JS (docx.ts の applyP・applyR) が、ここが返す「重ね方の並び」(ops) をその順に当てるだけにした
//! (受け継いだ値を見る所 [タブ位置の足し引き・段落の罫線の重ね・読めない文字の大きさは前のまま] も並びで表す)。
//! 要素は JS の側で elTree の字にして渡す (dml_sp.rs の tree_doc で木に戻す)。
//!
//! ops (JSON の並び。要素の子の順):
//!   ["k", 値]       P[k] = 値 (値は数・文字・真偽・null・罫線 {none} / {val, sz, color, space})
//!   ["=", "k"]      P[k] = P[k] ?? null (rPr の sz が数でないとき。受け継いだ値のまま。無ければ null [ooxmlNum の既定の引数])
//!   ["tabs", [[位置, 種類, 引き出し線] | [位置]…]]   タブ位置の表を写して、足す (要素が 1 つなら消す [w:val="clear"])
//!   ["bdr", [[辺, 罫線]…]]                            段落の罫線を写して、辺ごとに置く

use crate::dml_sp::tree_doc;
use crate::jsutil::json_num_push as json_num;
use crate::ooxml::{kid, kids, mix_hex, oa, onum, slice, S};
use crate::set_result;
use crate::xml::{eq, json_str, u, Doc};
use crate::xmlss::hex6;

fn opt_str(s: &mut String, v: Option<&[u16]>) { match v { Some(v) => json_str(s, v), None => s.push_str("null") } }
/// ooxmlNum(v, d)
fn num_or(v: Option<&[u16]>, d: f64) -> f64 { onum(v).unwrap_or(d) }
fn attr<'a>(d: &'a Doc, e: usize, n: &str) -> Option<&'a [u16]> { oa(d, Some(e), n) }
/// onOff (要素はある)
fn on_off(d: &Doc, e: usize) -> bool {
    let v = attr(d, e, "val");
    !v.is_some_and(|v| eq(v, "0") || eq(v, "false") || eq(v, "off") || eq(v, "none"))
}
/// XML スキーマの真偽 (1・true・on)
fn xsd_on(v: Option<&[u16]>) -> bool { v.is_some_and(|v| eq(v, "1") || eq(v, "true") || eq(v, "on")) }
/// 文字があって空でない (JS の真)
fn truthy(v: Option<&[u16]>) -> Option<&[u16]> { v.filter(|v| !v.is_empty()) }

/// 番号の階層 (w:ilvl) を 0〜8 に
fn ilvl_of(v: Option<&[u16]>) -> f64 {
    let n = num_or(v, 0.0).trunc();
    if n >= 0.0 && n <= 8.0 { n } else if n > 8.0 { 8.0 } else { 0.0 }
}
/// w:shd の塗りの色 (docx.ts の shdFill)
pub(crate) fn shd_fill(d: &Doc, c: usize) -> Option<S> {
    let fl = attr(d, c, "fill");
    let val = attr(d, c, "val").unwrap_or(&[]);
    let col = attr(d, c, "color");
    let fill = truthy(fl).filter(|v| !eq(v, "auto")).and_then(|v| hex6(Some(v)));
    let fore = truthy(col).filter(|v| !eq(v, "auto")).and_then(|v| hex6(Some(v)));
    if eq(val, "solid") { return Some(fore.unwrap_or_else(|| u("#000000"))); }
    // /^pct(\d{1,3})$/
    if val.len() >= 4 && val.len() <= 6 && eq(&val[..3], "pct") && val[3..].iter().all(|&c| (0x30..=0x39).contains(&c)) {
        let n = val[3..].iter().fold(0.0, |a, &c| a * 10.0 + (c - 0x30) as f64);
        if n > 0.0 && n <= 100.0 {
            return Some(mix_hex(&fill.unwrap_or_else(|| u("#FFFFFF")), &fore.unwrap_or_else(|| u("#000000")), n / 100.0));
        }
    }
    fill
}
/// 罫線 (docx.ts の readBorder)
pub(crate) fn border_json(s: &mut String, d: &Doc, e: usize) {
    let v = attr(d, e, "val");
    match truthy(v) {
        None => s.push_str("{\"none\":true}"),
        Some(v) if eq(v, "nil") || eq(v, "none") => s.push_str("{\"none\":true}"),
        Some(v) => {
            s.push_str("{\"val\":"); json_str(s, v);
            s.push_str(",\"sz\":"); json_num(s, num_or(attr(d, e, "sz"), 4.0));
            s.push_str(",\"color\":"); json_str(s, &hex6(attr(d, e, "color")).unwrap_or_else(|| u("#000000")));
            s.push_str(",\"space\":"); json_num(s, num_or(attr(d, e, "space"), 0.0));
            s.push('}');
        }
    }
}
fn shd_json(s: &mut String, d: &Doc, e: usize) { match shd_fill(d, e) { Some(v) => json_str(s, &v), None => s.push_str("null") } }

struct Ops<'a> { s: &'a mut String, n: usize }
impl Ops<'_> {
    fn key(&mut self, k: &str) { if self.n > 0 { self.s.push(','); } self.n += 1; self.s.push_str("[\""); self.s.push_str(k); self.s.push_str("\","); }
    fn num(&mut self, k: &str, v: f64) { self.key(k); json_num(self.s, v); self.s.push(']'); }
    fn str(&mut self, k: &str, v: Option<&[u16]>) { self.key(k); opt_str(self.s, v); self.s.push(']'); }
    fn bool(&mut self, k: &str, v: bool) { self.key(k); self.s.push_str(if v { "true" } else { "false" }); self.s.push(']'); }
    fn null(&mut self, k: &str) { self.key(k); self.s.push_str("null]"); }
}

/// 段落の書式 (docx.ts の readPPr) の重ね方
pub(crate) fn ppr_ops(s: &mut String, d: &Doc, el: usize) {
    s.push('[');
    let mut o = Ops { s, n: 0 };
    for c in kids(d, Some(el), None) {
        let ln = &d.els[c].local;
        let g = |n: &str| attr(d, c, n);
        if eq(ln, "jc") { o.str("jc", g("val")); }
        else if eq(ln, "ind") {
            if let Some(l) = g("left").or(g("start")) { o.num("indL", num_or(Some(l), 0.0)); }
            if let Some(r) = g("right").or(g("end")) { o.num("indR", num_or(Some(r), 0.0)); }
            if let Some(h) = g("hanging") { o.num("indF", -num_or(Some(h), 0.0)); } else if let Some(f) = g("firstLine") { o.num("indF", num_or(Some(f), 0.0)); }
            if let Some(l) = g("leftChars").or(g("startChars")) { o.num("indLC", num_or(Some(l), 0.0)); }
            if let Some(h) = g("hangingChars") { o.num("indFC", -num_or(Some(h), 0.0)); } else if let Some(f) = g("firstLineChars") { o.num("indFC", num_or(Some(f), 0.0)); }
            if let Some(r) = g("rightChars").or(g("endChars")) { o.num("indRC", num_or(Some(r), 0.0)); }
        } else if eq(ln, "spacing") {
            if let Some(v) = g("before") { o.num("spB", num_or(Some(v), 0.0)); }
            if let Some(v) = g("after") { o.num("spA", num_or(Some(v), 0.0)); }
            if let Some(v) = g("beforeLines") { o.num("spBL", num_or(Some(v), 0.0)); }
            if let Some(v) = g("afterLines") { o.num("spAL", num_or(Some(v), 0.0)); }
            if let Some(v) = g("line") {
                o.num("line", num_or(Some(v), 240.0));
                let r = truthy(g("lineRule")).map(|x| x.to_vec()).unwrap_or_else(|| u("auto"));
                o.str("lineRule", Some(&r));
            }
            if let Some(v) = g("beforeAutospacing") { o.bool("autoB", eq(v, "1") || eq(v, "true")); }
            if let Some(v) = g("afterAutospacing") { o.bool("autoA", eq(v, "1") || eq(v, "true")); }
        } else if eq(ln, "numPr") {
            let il = kid(d, Some(c), "ilvl");
            let ni = kid(d, Some(c), "numId");
            if let Some(ni) = ni { o.str("numId", attr(d, ni, "val")); }
            if let Some(il) = il { o.num("ilvl", ilvl_of(attr(d, il, "val"))); }
        }
        else if eq(ln, "pageBreakBefore") { o.bool("pbb", on_off(d, c)); }
        else if eq(ln, "contextualSpacing") { o.bool("ctxSp", on_off(d, c)); }
        else if eq(ln, "snapToGrid") { o.bool("snap", on_off(d, c)); }
        else if eq(ln, "shd") { o.key("shd"); shd_json(o.s, d, c); o.s.push(']'); }
        else if eq(ln, "pBdr") {
            o.key("bdr");
            o.s.push('[');
            for (i, k) in kids(d, Some(c), None).into_iter().enumerate() {
                if i > 0 { o.s.push(','); }
                o.s.push('['); json_str(o.s, &d.els[k].local); o.s.push(','); border_json(o.s, d, k); o.s.push(']');
            }
            o.s.push_str("]]");
        } else if eq(ln, "tabs") {
            o.key("tabs");
            o.s.push('[');
            for (i, tb) in kids(d, Some(c), Some("tab")).into_iter().enumerate() {
                if i > 0 { o.s.push(','); }
                let pos = num_or(attr(d, tb, "pos"), 0.0);
                let v = attr(d, tb, "val");
                o.s.push('['); json_num(o.s, pos);
                if !v.is_some_and(|v| eq(v, "clear")) { o.s.push(','); opt_str(o.s, v); o.s.push(','); opt_str(o.s, attr(d, tb, "leader")); }
                o.s.push(']');
            }
            o.s.push_str("]]");
        } else if eq(ln, "outlineLvl") {
            match onum(g("val")) { Some(v) => o.num("outline", v), None => o.null("outline") }
        } else if eq(ln, "textDirection") { o.str("textDir", g("val")); }
    }
    s.push(']');
}

const HIGHLIGHT: [(&str, &str); 16] = [("yellow", "#FFFF00"), ("green", "#00FF00"), ("cyan", "#00FFFF"), ("magenta", "#FF00FF"), ("blue", "#0000FF"),
    ("red", "#FF0000"), ("darkBlue", "#000080"), ("darkCyan", "#008080"), ("darkGreen", "#008000"), ("darkMagenta", "#800080"), ("darkRed", "#800000"),
    ("darkYellow", "#808000"), ("darkGray", "#808080"), ("lightGray", "#C0C0C0"), ("black", "#000000"), ("white", "#FFFFFF")];

/// 文字の書式 (docx.ts の readRPr) の重ね方
pub(crate) fn rpr_ops(s: &mut String, d: &Doc, el: usize) {
    s.push('[');
    let mut o = Ops { s, n: 0 };
    for c in kids(d, Some(el), None) {
        let ln = &d.els[c].local;
        let g = |n: &str| attr(d, c, n);
        if eq(ln, "rFonts") {
            if let Some(v) = truthy(g("ascii")) { o.str("fA", Some(v)); o.null("fAT"); }
            if let Some(v) = truthy(g("hAnsi")) { o.str("fH", Some(v)); o.null("fHT"); }
            if let Some(v) = truthy(g("eastAsia")) { o.str("fE", Some(v)); o.null("fET"); }
            if let Some(v) = truthy(g("asciiTheme")) { o.str("fAT", Some(v)); }
            if let Some(v) = truthy(g("hAnsiTheme")) { o.str("fHT", Some(v)); }
            if let Some(v) = truthy(g("eastAsiaTheme")) { o.str("fET", Some(v)); }
            if let Some(v) = truthy(g("hint")) { o.bool("hintEa", eq(v, "eastAsia")); }
        } else if eq(ln, "fitText") {
            let v = num_or(g("val"), 0.0);
            o.num("fitW", if v > 0.0 { v } else { 0.0 });
            o.str("fitId", g("id"));
        } else if eq(ln, "eastAsianLayout") {
            o.bool("eaVert", xsd_on(g("vert")));
            if xsd_on(g("combine")) { let b = truthy(g("combineBrackets")).map(|x| x.to_vec()).unwrap_or_else(|| u("none")); o.str("eaCombine", Some(&b)); } else { o.null("eaCombine"); }
        }
        else if eq(ln, "b") { o.bool("b", on_off(d, c)); }
        else if eq(ln, "i") { o.bool("i", on_off(d, c)); }
        else if eq(ln, "caps") { o.bool("caps", on_off(d, c)); }
        else if eq(ln, "smallCaps") { o.bool("smallCaps", on_off(d, c)); }
        else if eq(ln, "strike") { o.bool("strike", on_off(d, c)); }
        else if eq(ln, "dstrike") { o.bool("dstrike", on_off(d, c)); }
        else if eq(ln, "vanish") { o.bool("vanish", on_off(d, c)); }
        else if eq(ln, "color") {
            let v = truthy(g("val")).filter(|v| !eq(v, "auto")).and_then(|v| hex6(Some(v)));
            o.str("color", v.as_deref());
        } else if eq(ln, "sz") {
            match onum(g("val")) { Some(v) => o.num("sz", v), None => { o.key("="); o.s.push_str("\"sz\"]"); } }
        } else if eq(ln, "highlight") {
            // HIGHLIGHT[val] || null (Object.prototype の名前 [constructor など] は JS では関数になったが、ここでは null)
            let v = g("val").and_then(|v| HIGHLIGHT.iter().find(|h| eq(v, h.0)).map(|h| u(h.1)));
            o.str("hl", v.as_deref());
        } else if eq(ln, "u") {
            let v = truthy(g("val")).filter(|v| !eq(v, "none"));
            o.str("u", v);
            o.str("uColor", hex6(g("color")).as_deref());
        } else if eq(ln, "shd") { o.key("shd"); shd_json(o.s, d, c); o.s.push(']'); }
        else if eq(ln, "vertAlign") {
            let v = g("val").filter(|v| eq(v, "superscript") || eq(v, "subscript"));
            o.str("va", v);
        } else if eq(ln, "em") { o.str("em", truthy(g("val")).filter(|v| !eq(v, "none"))); }
        else if eq(ln, "spacing") { o.num("spacing", num_or(g("val"), 0.0)); }
        else if eq(ln, "position") { o.num("pos", num_or(g("val"), 0.0)); }
        else if eq(ln, "bdr") { o.key("bdr"); border_json(o.s, d, c); o.s.push(']'); }
        else if eq(ln, "w") { o.num("w", num_or(g("val"), 100.0)); }
    }
    s.push(']');
}

/// 書式の要素 1 つを読む。tp・tn は elTree の字、kind: 0 = 段落の書式 (ops)、1 = 文字の書式 (ops)、2 = 罫線、3 = 網掛けの色 (文字か null)
#[no_mangle]
pub unsafe extern "C" fn docx_prop(tp: *const u16, tn: usize, kind: u32) -> i32 {
    let (d, tops) = tree_doc(slice(tp, tn));
    let Some(Some(e)) = tops.first().copied() else { return -1 };
    let mut s = String::new();
    match kind {
        0 => ppr_ops(&mut s, &d, e),
        1 => rpr_ops(&mut s, &d, e),
        2 => border_json(&mut s, &d, e),
        _ => shd_json(&mut s, &d, e),
    }
    set_result(s.into_bytes());
    0
}

/// 【追加 0.10681】部品 1 つの書式の要素をまとめて読む (要素ごとに部品を呼ぶと遅いので)。tp・tn は部品の XML の文字。
/// 結果は {"n": 要素の数, "e": [[要素の番号 (文書の順), 種類, 読んだもの]…]}。種類は docx_prop と同じ (w:pPr・w:rPr・w:shd と、
/// pBdr・tblBorders・tcBorders の子の罫線)。JS は DOM の要素を同じ順にたどって当てる (数が違えば当てずに 1 つずつ読む)
#[no_mangle]
pub unsafe extern "C" fn docx_props(tp: *const u16, tn: usize) -> i32 {
    let d = crate::xml::parse(slice(tp, tn));
    // 根から文書の順 (DOM の順) にたどる
    let mut order = Vec::new();
    let mut st: Vec<usize> = d.root.into_iter().collect();
    while let Some(e) = st.pop() {
        order.push(e);
        for c in d.els[e].kids.iter().rev() { if let crate::xml::Child::E(k) = c { st.push(*k); } }
    }
    let mut s = String::from("{\"n\":");
    json_num(&mut s, order.len() as f64);
    s.push_str(",\"e\":[");
    let mut n = 0;
    for (ord, &e) in order.iter().enumerate() {
        let ln = &d.els[e].local;
        let kind = if eq(ln, "pPr") { 0 } else if eq(ln, "rPr") { 1 } else if eq(ln, "shd") { 3 }
            else if d.els[e].parent.is_some_and(|p| { let pl = &d.els[p].local; eq(pl, "pBdr") || eq(pl, "tblBorders") || eq(pl, "tcBorders") }) { 2 } else { continue };
        if n > 0 { s.push(','); }
        n += 1;
        s.push('['); json_num(&mut s, ord as f64); s.push(','); json_num(&mut s, kind as f64); s.push(',');
        match kind { 0 => ppr_ops(&mut s, &d, e), 1 => rpr_ops(&mut s, &d, e), 2 => border_json(&mut s, &d, e), _ => shd_json(&mut s, &d, e) }
        s.push(']');
    }
    s.push_str("]}");
    set_result(s.into_bytes());
    0
}
