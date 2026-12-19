//! 【追加 0.11201】Word (docx) の書式の要素 (段落の w:pPr・文字の w:rPr・罫線・網掛け w:shd) の読み (src/office-core/docx.ts の readPPr・readRPr・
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

/// 【追加 0.11201】部品 1 つの書式の要素をまとめて読む (要素ごとに部品を呼ぶと遅いので)。tp・tn は部品の XML の文字。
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

// ---- 【追加 0.11202】番号の書式と記号の書体の文字 (docx.ts の fmtListNum・kanjiNum・roman・letters・mapSymbol から移した。
//      0.11201 までの TypeScript は tests/unit/ref/docx-numfmt-ts.ts。.doc の箇条書きでも使う) ----
use crate::jsutil::js_num_push;
const SYM_SYMBOL: [(u32, &str); 106] = [(0xB7, "•"), (0xA7, "♣"), (0xA8, "♦"), (0xA9, "♥"), (0xAA, "♠"), (0xAE, "→"), (0xAC, "←"), (0xAD, "↑"), (0xAF, "↓"), (0xB0, "°"), (0xB1, "±"), (0xB4, "×"), (0xB8, "÷"), (0xD7, "⋅"), (0xE0, "◊"), (0xA3, "≤"), (0xB3, "≥"), (0xB9, "≠"), (0xBA, "≡"), (0xBB, "≈"), (0xA5, "∞"), (0xD6, "√"), (0xE5, "∑"), (0xF2, "∫"), (0xB6, "∂"), (0xC6, "∅"), (0xCE, "∈"), (0xDE, "⇒"), (0xDB, "⇔"), (0xB2, "″"), (0xA2, "′"), (0x2D, "−"), (0x2A, "∗"), (0x22, "∀"), (0x24, "∃"), (0x27, "∋"), (0x40, "≅"), (0x5C, "∴"), (0x5E, "⊥"), (0x7E, "∼"), (0x6A, "ϕ"), (0x76, "ϖ"), (0x4A, "ϑ"), (0x56, "ς"), (0xA1, "ϒ"), (0xA4, "⁄"), (0xA6, "ƒ"), (0xAB, "↔"), (0xB5, "∝"), (0xBC, "…"), (0xBD, "⏐"), (0xBE, "⎯"), (0xBF, "↵"), (0xC0, "ℵ"), (0xC1, "ℑ"), (0xC2, "ℜ"), (0xC3, "℘"), (0xC4, "⊗"), (0xC5, "⊕"), (0xC7, "∩"), (0xC8, "∪"), (0xC9, "⊃"), (0xCA, "⊇"), (0xCB, "⊄"), (0xCC, "⊂"), (0xCD, "⊆"), (0xCF, "∉"), (0xD0, "∠"), (0xD1, "∇"), (0xD2, "®"), (0xD3, "©"), (0xD4, "™"), (0xD5, "∏"), (0xD8, "¬"), (0xD9, "∧"), (0xDA, "∨"), (0xDC, "⇐"), (0xDD, "⇑"), (0xDF, "⇓"), (0xE1, "〈"), (0xE2, "®"), (0xE3, "©"), (0xE4, "™"), (0xE6, "⎛"), (0xE7, "⎜"), (0xE8, "⎝"), (0xE9, "⎡"), (0xEA, "⎢"), (0xEB, "⎣"), (0xEC, "⎧"), (0xED, "⎨"), (0xEE, "⎩"), (0xEF, "⎪"), (0xF1, "〉"), (0xF3, "⌠"), (0xF4, "⎮"), (0xF5, "⌡"), (0xF6, "⎞"), (0xF7, "⎟"), (0xF8, "⎠"), (0xF9, "⎤"), (0xFA, "⎥"), (0xFB, "⎦"), (0xFC, "⎫"), (0xFD, "⎬"), (0xFE, "⎭")];
const SYM_WINGDINGS: [(u32, &str); 32] = [(0x9F, "•"), (0xA7, "▪"), (0x6C, "●"), (0x6D, "❍"), (0x6E, "■"), (0x6F, "□"), (0x70, "◻"), (0x71, "❑"), (0x72, "❒"), (0x75, "◆"), (0x76, "❖"), (0x77, "◆"), (0xA1, "○"), (0xA4, "◉"), (0xA8, "◻"), (0xAB, "★"), (0xD8, "➢"), (0xE0, "➔"), (0xE8, "➔"), (0xF0, "⇨"), (0xFB, "✗"), (0xFC, "✓"), (0xFD, "☒"), (0xFE, "☑"), (0x4A, "☺"), (0x4C, "☹"), (0x46, "☞"), (0x2A, "✉"), (0x28, "☎"), (0x3F, "✍"), (0x41, "✌"), (0x43, "👍")];
const GREEK: &str = "ΑΒΧΔΕΦΓΗΙϑΚΛΜΝΟΠΘΡΣΤΥςΩΞΨΖ";
const AIUEO: &str = "アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワヲン";
const AIUEO_H: &str = "ｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾛﾜｦﾝ";
const IROHA: &str = "イロハニホヘトチリヌルヲワカヨタレソツネナラムウヰノオクヤマケフコエテアサキユメミシヱヒモセス";
const IROHA_H: &str = "ｲﾛﾊﾆﾎﾍﾄﾁﾘﾇﾙｦﾜｶﾖﾀﾚｿﾂﾈﾅﾗﾑｳヰﾉｵｸﾔﾏｹﾌｺｴﾃｱｻｷﾕﾒﾐｼヱﾋﾓｾｽ";

/// String.fromCharCode (ToUint16)
fn from_char_code(x: f64) -> u16 {
    if !x.is_finite() { return 0; }
    let t = x.trunc() % 65536.0;
    (if t < 0.0 { t + 65536.0 } else { t }) as u16
}
fn num_s(n: f64) -> S { let mut s = String::new(); js_num_push(&mut s, n); u(&s) }
/// 文字の並びの n 番目 (JS の str[i]。整数で範囲の中でなければ無し)
fn char_at(t: &str, i: f64) -> Option<u16> {
    let v: Vec<u16> = t.encode_utf16().collect();
    if i >= 0.0 && i.fract() == 0.0 && i < v.len() as f64 { Some(v[i as usize]) } else { None }
}
fn or_empty(c: Option<u16>) -> S { c.map(|c| vec![c]).unwrap_or_default() }
/// 数字を別の字に (String(n).replace(/\d/g, …))
fn map_digits(n: f64, f: impl Fn(u16) -> S) -> S {
    let mut o = Vec::new();
    for c in num_s(n) { if (0x30..=0x39).contains(&c) { o.extend(f(c - 0x30)); } else { o.push(c); } }
    o
}
/// 数を漢数字に (legal なら大字)
fn kanji_num(mut n: f64, legal: bool) -> S {
    let dd: [&str; 10] = if legal { ["〇", "壱", "弐", "参", "四", "伍", "六", "七", "八", "九"] } else { ["〇", "一", "二", "三", "四", "五", "六", "七", "八", "九"] };
    let dig = |q: f64| -> S { if q >= 0.0 && q.fract() == 0.0 && q < 10.0 { u(dd[q as usize]) } else { u("undefined") } };
    if n <= 0.0 { return u(dd[0]); }
    if n.is_infinite() { return num_s(n); }   // 呼ぶ所からは来ない (JS では終わらない)
    let units: [(f64, &str); 4] = [(10000.0, "万"), (1000.0, "千"), (100.0, "百"), (10.0, if legal { "拾" } else { "十" })];
    let mut s = Vec::new();
    for (un, ch) in units {
        let q = (n / un).floor();
        if q != 0.0 && !q.is_nan() {
            if !(q == 1.0 && un != 10000.0) { if un == 10000.0 { s.extend(kanji_num(q, legal)); } else { s.extend(dig(q)); } }
            s.extend(u(ch));
            n %= un;
        }
    }
    if n != 0.0 && !n.is_nan() { s.extend(dig(n)); }
    s
}
/// ローマ数字 (1〜3999。外ならそのままの数)
pub(crate) fn roman(mut n: f64) -> S {
    if n <= 0.0 || n >= 4000.0 { return num_s(n); }   // NaN は輪を回らず空 (JS と同じ)
    let t: [(f64, &str); 13] = [(1000.0, "M"), (900.0, "CM"), (500.0, "D"), (400.0, "CD"), (100.0, "C"), (90.0, "XC"), (50.0, "L"), (40.0, "XL"), (10.0, "X"), (9.0, "IX"), (5.0, "V"), (4.0, "IV"), (1.0, "I")];
    let mut s = String::new();
    for (v, c) in t { while n >= v { s.push_str(c); n -= v; } }
    u(&s)
}
fn letters(n: f64) -> S {
    if n <= 0.0 || n.is_nan() { return Vec::new(); }
    let n = n.min(780.0);
    let ch = from_char_code(65.0 + (n - 1.0) % 26.0);
    let k = ((n - 1.0) / 26.0).floor() + 1.0;
    vec![ch; if k > 0.0 { k as usize } else { 0 }]
}
fn lower(s: S) -> S { String::from_utf16_lossy(&s).to_lowercase().encode_utf16().collect() }
/// 番号の書式 (docx.ts の fmtListNum)
pub(crate) fn fmt_list_num(n: f64, fmt: &[u16]) -> S {
    let f = String::from_utf16_lossy(fmt);
    let cat = |a: S, b: &str| { let mut a = a; a.extend(u(b)); a };
    let idx = |t: &str, m: f64| or_empty(char_at(t, (n - 1.0) % m));
    match f.as_str() {
        "decimalZero" => if n < 10.0 { cat(u("0"), "").into_iter().chain(num_s(n)).collect() } else { num_s(n) },
        "upperRoman" => roman(n),
        "lowerRoman" => lower(roman(n)),
        "upperLetter" => letters(n),
        "lowerLetter" => lower(letters(n)),
        "ordinal" => {
            let (a, b) = (n % 10.0, n % 100.0);
            let suf = if a == 1.0 && b != 11.0 { "st" } else if a == 2.0 && b != 12.0 { "nd" } else if a == 3.0 && b != 13.0 { "rd" } else { "th" };
            cat(num_s(n), suf)
        }
        "decimalFullWidth" | "decimalFullWidth2" => map_digits(n, |d| vec![0xFF10 + d]),
        "decimalEnclosedCircle" | "decimalEnclosedCircleChinese" => {
            if n >= 1.0 && n <= 20.0 { vec![from_char_code(9312.0 + n - 1.0)] }
            else if n >= 21.0 && n <= 35.0 { vec![from_char_code(12881.0 + n - 21.0)] }
            else if n >= 36.0 && n <= 50.0 { vec![from_char_code(12977.0 + n - 36.0)] }
            else { num_s(n) }
        }
        "decimalEnclosedFullstop" => if n >= 1.0 && n <= 20.0 { vec![from_char_code(9352.0 + n - 1.0)] } else { cat(num_s(n), ".") },
        "decimalEnclosedParen" => if n >= 1.0 && n <= 20.0 { vec![from_char_code(9332.0 + n - 1.0)] } else { cat(cat(u("("), "").into_iter().chain(num_s(n)).collect(), ")") },
        "aiueo" => idx(AIUEO_H, 46.0),
        "aiueoFullWidth" => idx(AIUEO, 46.0),
        "iroha" => idx(IROHA_H, 47.0),
        "irohaFullWidth" => idx(IROHA, 47.0),
        "ideographTraditional" => idx("甲乙丙丁戊己庚辛壬癸", 10.0),
        "ideographZodiac" | "ideographZodiacTraditional" => idx("子丑寅卯辰巳午未申酉戌亥", 12.0),
        "japaneseCounting" | "chineseCounting" | "chineseCountingThousand" | "taiwaneseCounting" | "taiwaneseCountingThousand" | "ideographEnclosedCircle"
            | "japaneseDigitalTenThousand" => kanji_num(n, false),
        "japaneseLegal" | "chineseLegalSimplified" => kanji_num(n, true),
        "ideographDigital" | "taiwaneseDigital" => map_digits(n, |d| or_empty(char_at("〇一二三四五六七八九", d as f64))),
        "none" => Vec::new(),
        _ => num_s(n),
    }
}
/// 記号の書体 (Wingdings・Symbol) の文字の番号を普通の文字に (docx.ts の mapSymbol)
pub(crate) fn map_symbol(font: &[u16], code: f64) -> S {
    let fname = String::from_utf16_lossy(font).to_lowercase();
    let c = if code >= 61440.0 && code <= 61695.0 { code - 61440.0 } else { code };
    let find = |t: &[(u32, &str)]| -> Option<S> { if c >= 0.0 && c.fract() == 0.0 { t.iter().find(|x| x.0 as f64 == c).map(|x| u(x.1)) } else { None } };
    if fname.contains("wingdings") { return find(&SYM_WINGDINGS).unwrap_or_else(|| u("•")); }
    if fname.contains("symbol") {
        if let Some(v) = find(&SYM_SYMBOL) { return v; }
        if c >= 65.0 && c <= 90.0 { return or_empty(char_at(GREEK, c - 65.0)); }
        if c >= 97.0 && c <= 122.0 { return lower(or_empty(char_at(GREEK, c - 97.0))); }
        return if c >= 32.0 && c < 127.0 { vec![from_char_code(c)] } else { u("•") };
    }
    if code >= 61440.0 && code <= 61695.0 { u("•") } else { vec![from_char_code(code)] }
}
/// kind 0: fmtListNum(n, 文字)、1: mapSymbol(文字 [書体], n)、2: roman(n)。結果は UTF-16 の字 (JS が文字にする)
#[no_mangle]
pub unsafe extern "C" fn docx_numfmt(kind: u32, n: f64, tp: *const u16, tn: usize) -> i32 {
    let t = slice(tp, tn);
    let r = match kind { 0 => fmt_list_num(n, t), 1 => map_symbol(t, n), _ => roman(n) };
    set_result(r.iter().flat_map(|c| c.to_le_bytes()).collect());
    0
}

// ---- 【追加 0.11203】スタイル (styles.xml) と番号の定義 (numbering.xml) の読み (docx.ts の parseStyles・chain・parseNumbering・readLvl・
//      ilvlOf から移した。0.11202 までの TypeScript は tests/unit/ref/docx-defs-ts.ts) ----
fn ops_or_null(s: &mut String, d: &Doc, e: Option<usize>, p: bool) { match e { None => s.push_str("null"), Some(e) => if p { ppr_ops(s, d, e) } else { rpr_ops(s, d, e) } } }
/// 子の中の、局所名の合う子の番号 (ooxmlChildren(el, name) の何番目か)
fn nth_of(d: &Doc, el: usize, name: &str, k: usize) -> usize { kids(d, Some(el), Some(name)).iter().position(|&x| x == k).unwrap_or(0) }
fn lvl_json(s: &mut String, d: &Doc, l: usize) {
    let c = |n: &str| kid(d, Some(l), n);
    let a = |n: &str| c(n).and_then(|e| attr(d, e, "val"));
    s.push_str("{\"start\":"); json_num(s, num_or(a("start"), 1.0));
    s.push_str(",\"fmt\":"); json_str(s, &truthy(a("numFmt")).map(|x| x.to_vec()).unwrap_or_else(|| u("decimal")));
    s.push_str(",\"text\":"); json_str(s, if c("lvlText").is_some() { a("lvlText").unwrap_or(&[]) } else { &[] });
    s.push_str(",\"suff\":"); json_str(s, &truthy(a("suff")).map(|x| x.to_vec()).unwrap_or_else(|| u("tab")));
    s.push_str(",\"restart\":"); match c("lvlRestart") { Some(_) => match onum(a("lvlRestart")) { Some(v) => json_num(s, v), None => s.push_str("null") }, None => s.push_str("null") }
    s.push_str(",\"isLgl\":"); s.push_str(if c("isLgl").is_some_and(|e| on_off(d, e)) { "true" } else { "false" });
    s.push_str(",\"jc\":"); opt_str(s, a("lvlJc"));
    s.push_str(",\"pPr\":"); ops_or_null(s, d, c("pPr"), true);
    s.push_str(",\"rPr\":"); ops_or_null(s, d, c("rPr"), false);
    s.push('}');
}
/// styles・numbering の文字 (無ければ has_s・has_n が 0) を読む。numbering が根から壊れていれば -2。結果は JSON
/// {"dd": docDefaults があるか, "defR", "defP": 重ね方の並びか null, "styles": [[styleId, type, basedOn, name, 番号 (style の子の何番目か), pPr, rPr,
///   [[tblStylePr の type, 何番目か, pPr, rPr]…]]…] (styleId の無いものも入れない), "chains": {styleId: [styles の番号…] (継承の元から)}, "defPara", "defTable",
///   "abs": [[abstractNumId, numStyleLink, [[階層, 段]…]]…], "nums": [[numId, abstractNumId, [[階層, startOverride, 段か null]…]]…]}
#[no_mangle]
pub unsafe extern "C" fn docx_defs(sp: *const u16, sn: usize, has_s: u32, np: *const u16, nn: usize, has_n: u32) -> i32 {
    let mut s = String::from("{");
    if has_s != 0 {
        let d = crate::xml::parse(slice(sp, sn));
        let root = d.root;
        let dd = crate::ooxml::first(&d, "docDefaults");
        s.push_str("\"dd\":"); s.push_str(if dd.is_some() { "true" } else { "false" });
        if let Some(dd) = dd {
            s.push_str(",\"defR\":"); ops_or_null(&mut s, &d, kid(&d, kid(&d, Some(dd), "rPrDefault"), "rPr"), false);
            s.push_str(",\"defP\":"); ops_or_null(&mut s, &d, kid(&d, kid(&d, Some(dd), "pPrDefault"), "pPr"), true);
        }
        s.push_str(",\"styles\":[");
        let mut ids: Vec<(S, Option<S>)> = Vec::new();   // 入れたスタイルの (styleId, basedOn)
        let (mut def_para, mut def_table): (Option<S>, Option<S>) = (None, None);
        let sts = kids(&d, root, Some("style"));
        for (k, &st) in sts.iter().enumerate() {
            let Some(id) = truthy(attr(&d, st, "styleId")) else { continue };
            let ty = attr(&d, st, "type");
            let based = kid(&d, Some(st), "basedOn").and_then(|e| attr(&d, e, "val"));
            if !ids.is_empty() { s.push(','); }
            s.push('['); json_str(&mut s, id); s.push(','); opt_str(&mut s, ty); s.push(','); opt_str(&mut s, based); s.push(',');
            json_str(&mut s, truthy(kid(&d, Some(st), "name").and_then(|e| attr(&d, e, "val"))).unwrap_or(&[]));
            s.push(','); json_num(&mut s, k as f64);
            s.push(','); ops_or_null(&mut s, &d, kid(&d, Some(st), "pPr"), true);
            s.push(','); ops_or_null(&mut s, &d, kid(&d, Some(st), "rPr"), false);
            s.push_str(",[");
            for (j, c) in kids(&d, Some(st), Some("tblStylePr")).into_iter().enumerate() {
                if j > 0 { s.push(','); }
                s.push('['); json_str(&mut s, attr(&d, c, "type").unwrap_or(&[])); s.push(','); json_num(&mut s, nth_of(&d, st, "tblStylePr", c) as f64);
                s.push(','); ops_or_null(&mut s, &d, kid(&d, Some(c), "pPr"), true);
                s.push(','); ops_or_null(&mut s, &d, kid(&d, Some(c), "rPr"), false);
                s.push(']');
            }
            s.push_str("]]");
            ids.push((id.to_vec(), based.map(|x| x.to_vec())));
            let def = attr(&d, st, "default").is_some_and(|v| eq(v, "1") || eq(v, "true"));
            if def && ty.is_some_and(|t| eq(t, "paragraph")) { def_para = Some(id.to_vec()); }
            if def && ty.is_some_and(|t| eq(t, "table")) { def_table = Some(id.to_vec()); }
        }
        s.push_str("],\"chains\":{");
        // chain: 同じ styleId は後のものが効く (Map.set)。継承は元から順、循環と 32 段で止める
        let last = |id: &[u16]| ids.iter().rposition(|x| x.0 == id);
        let mut done: Vec<&S> = Vec::new();
        for (i, (id, _)) in ids.iter().enumerate() {
            if last(id) != Some(i) || done.contains(&id) { continue; }
            done.push(id);
            if done.len() > 1 { s.push(','); }
            json_str(&mut s, id); s.push_str(":[");
            let mut out: Vec<usize> = Vec::new();
            let mut seen: Vec<S> = Vec::new();
            let mut cur: Option<S> = Some(id.clone());
            while let Some(c) = cur.take() {
                if c.is_empty() || out.len() >= 32 || seen.contains(&c) { break; }
                let Some(k) = last(&c) else { break };
                seen.push(c);
                out.insert(0, k);
                cur = ids[k].1.clone();
            }
            for (j, k) in out.iter().enumerate() { if j > 0 { s.push(','); } json_num(&mut s, *k as f64); }
            s.push(']');
        }
        s.push_str("},\"defPara\":"); opt_str(&mut s, def_para.as_deref());
        s.push_str(",\"defTable\":"); opt_str(&mut s, def_table.as_deref());
        s.push(',');
    }
    s.push_str("\"abs\":[");
    let mut nums = String::from("[");
    if has_n != 0 {
        let d = crate::xml::parse(slice(np, nn));
        if crate::ooxml::root_ok(&d).is_none() { return -2; }   // 根から壊れた numbering.xml (parseXml が投げたもの)
        let mut n = 0;
        for a in kids(&d, d.root, Some("abstractNum")) {
            let Some(aid) = truthy(attr(&d, a, "abstractNumId")) else { continue };
            if n > 0 { s.push(','); }
            n += 1;
            s.push('['); json_str(&mut s, aid); s.push(','); opt_str(&mut s, kid(&d, Some(a), "numStyleLink").and_then(|e| attr(&d, e, "val"))); s.push_str(",[");
            for (j, l) in kids(&d, Some(a), Some("lvl")).into_iter().enumerate() {
                if j > 0 { s.push(','); }
                s.push('['); json_num(&mut s, ilvl_of(attr(&d, l, "ilvl"))); s.push(','); lvl_json(&mut s, &d, l); s.push(']');
            }
            s.push_str("]]");
        }
        let mut m = 0;
        for x in kids(&d, d.root, Some("num")) {
            let Some(nid) = truthy(attr(&d, x, "numId")) else { continue };
            if m > 0 { nums.push(','); }
            m += 1;
            nums.push('['); json_str(&mut nums, nid); nums.push(','); opt_str(&mut nums, kid(&d, Some(x), "abstractNumId").and_then(|e| attr(&d, e, "val"))); nums.push_str(",[");
            for (j, o) in kids(&d, Some(x), Some("lvlOverride")).into_iter().enumerate() {
                if j > 0 { nums.push(','); }
                nums.push('['); json_num(&mut nums, ilvl_of(attr(&d, o, "ilvl"))); nums.push(',');
                match kid(&d, Some(o), "startOverride") { Some(so) => match onum(attr(&d, so, "val")) { Some(v) => json_num(&mut nums, v), None => nums.push_str("null") }, None => nums.push_str("null") }
                nums.push(',');
                match kid(&d, Some(o), "lvl") { Some(l) => lvl_json(&mut nums, &d, l), None => nums.push_str("null") }
                nums.push(']');
            }
            nums.push_str("]]");
        }
    }
    nums.push(']');
    s.push_str("],\"nums\":"); s.push_str(&nums); s.push('}');
    set_result(s.into_bytes());
    0
}
