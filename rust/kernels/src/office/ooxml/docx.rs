//! 【追加 0.10781】Word (docx) の書式の要素 (段落の w:pPr・文字の w:rPr・罫線・網掛け w:shd) の読み (src/office-core/ooxml/docx.ts の readPPr・readRPr・
//! readBorder・shdFill・ilvlOf から移した。0.10672 までの TypeScript は tests/unit/ref/docx-props-ts.ts)。
//!
//! 受け継いだ書式に重ねる所は JS (docx.ts の applyProps) が、ここが返す「重ね方の並び」(ops) をその順に当てるだけにした
//! (受け継いだ値を見る所 [タブ位置の足し引き・段落の罫線の重ね・読めない文字の大きさは前のまま] も並びで表す)。
//! 要素は JS の側で elTree の字にして渡す (dml_sp.rs の tree_doc で木に戻す)。
//!
//! ops (JSON の並び。要素の子の順):
//!   ["k", 値]       P[k] = 値 (値は数・文字・真偽・null・罫線 {none} / {val, sz, color, space})
//!   ["=", "k"]      P[k] = P[k] ?? null (rPr の sz が数でないとき。受け継いだ値のまま。無ければ null [ooxmlNum の既定の引数])
//!   ["tabs", [[位置, 種類, 引き出し線] | [位置]…]]   タブ位置の表を写して、足す (要素が 1 つなら消す [w:val="clear"])
//!   ["bdr", [[辺, 罫線]…]]                            段落の罫線を写して、辺ごとに置く

use crate::office::common::dml_sp::tree_doc;
use crate::base::jsutil::json_num_push as json_num;
use crate::office::ooxml::package::{kid, kids, mix_hex, oa, onum, rel_id, slice, S};
use crate::set_result;
use crate::base::xml::{eq, json_str, u, Doc};
use crate::office::ooxml::xmlss::hex6;

fn opt_str(s: &mut String, v: Option<&[u16]>) { match v { Some(v) => json_str(s, v), None => s.push_str("null") } }   // 文字か null を JSON に足す
/// ooxmlNum(v, d)
fn num_or(v: Option<&[u16]>, d: f64) -> f64 { onum(v).unwrap_or(d) }
fn attr<'a>(d: &'a Doc, e: usize, n: &str) -> Option<&'a [u16]> { oa(d, Some(e), n) }   // 要素 e の属性 n
/// 【追加 0.13901】単位の付いた長さ (ECMA-376 22.9.2.15 ST_UniversalMeasure。mm・cm・in・pt・pc・pi) を pt に。単位が無ければ None
/// (Word の Strict 形式の保存は w:w="595.30pt" のように書く。0.17700 までは読めず、用紙の大きさや字下げが既定の値になった)
fn unit_pt(v: &[u16]) -> Option<f64> {
    if v.len() < 3 { return None; }
    let (n, unit) = v.split_at(v.len() - 2);
    let k = if eq(unit, "pt") { 1.0 } else if eq(unit, "in") { 72.0 } else if eq(unit, "cm") { 72.0 / 2.54 } else if eq(unit, "mm") { 72.0 / 25.4 }
        else if eq(unit, "pc") || eq(unit, "pi") { 12.0 } else { return None };
    onum(Some(n)).map(|x| x * k)
}
/// twip の値 (単位付きも)
fn tw(v: Option<&[u16]>) -> Option<f64> { v.and_then(unit_pt).map(|p| p * 20.0).or_else(|| onum(v)) }
fn tw_or(v: Option<&[u16]>, d: f64) -> f64 { tw(v).unwrap_or(d) }   // 長さの値を twip で読む (読めなければ d)
/// 半ポイントの値 (単位付きも)
fn hps(v: Option<&[u16]>) -> Option<f64> { v.and_then(unit_pt).map(|p| p * 2.0).or_else(|| onum(v)) }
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
    if (0.0..=8.0).contains(&n) { n } else if n > 8.0 { 8.0 } else { 0.0 }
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
/// 【追加 0.14381】mc:AlternateContent の Choice (ECMA-376 Part 3)。Requires が簡易表示で描けない拡張 (新しいグラフの cx・3D モデル・手書き) で
/// 代わりの中身 (Fallback) があれば、無いことにして代わりを使う
fn choice(d: &Doc, el: usize) -> Option<usize> {
    let c = kid(d, Some(el), "Choice")?;
    let cannot = attr(d, c, "Requires").is_some_and(|v| String::from_utf16_lossy(v).split_whitespace()
        .any(|p| p == "am3d" || p == "aink" || p.strip_prefix("cx").is_some_and(|n| n.chars().all(|x| x.is_ascii_digit()))));
    if cannot && kid(d, Some(el), "Fallback").is_some() { None } else { Some(c) }
}
pub(crate) fn border_json(s: &mut String, d: &Doc, e: usize) {   // 罫線の要素を JSON にする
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
fn shd_json(s: &mut String, d: &Doc, e: usize) { match shd_fill(d, e) { Some(v) => json_str(s, &v), None => s.push_str("null") } }   // 網掛けの塗りの色を JSON で足す (無ければ null)

struct Ops<'a> { s: &'a mut String, n: usize }   // 「重ね方の並び」(ops) を JSON に書く道具 (n は書いた数)
impl Ops<'_> {
    fn key(&mut self, k: &str) { if self.n > 0 { self.s.push(','); } self.n += 1; self.s.push_str("[\""); self.s.push_str(k); self.s.push_str("\","); }   // 項目名 k を [ "k", の形で足す (2 つ目からは前に , を付ける)
    fn num(&mut self, k: &str, v: f64) { self.key(k); json_num(self.s, v); self.s.push(']'); }   // 項目 k の数を足す
    fn str(&mut self, k: &str, v: Option<&[u16]>) { self.key(k); opt_str(self.s, v); self.s.push(']'); }   // 項目 k の文字 (無ければ null) を足す
    fn bool(&mut self, k: &str, v: bool) { self.key(k); self.s.push_str(if v { "true" } else { "false" }); self.s.push(']'); }   // 項目 k の真偽を足す
    fn null(&mut self, k: &str) { self.key(k); self.s.push_str("null]"); }   // 項目 k に null を足す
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
            if let Some(l) = g("left").or(g("start")) { o.num("indL", tw_or(Some(l), 0.0)); }
            if let Some(r) = g("right").or(g("end")) { o.num("indR", tw_or(Some(r), 0.0)); }
            if let Some(h) = g("hanging") { o.num("indF", -tw_or(Some(h), 0.0)); } else if let Some(f) = g("firstLine") { o.num("indF", tw_or(Some(f), 0.0)); }
            if let Some(l) = g("leftChars").or(g("startChars")) { o.num("indLC", num_or(Some(l), 0.0)); }
            if let Some(h) = g("hangingChars") { o.num("indFC", -num_or(Some(h), 0.0)); } else if let Some(f) = g("firstLineChars") { o.num("indFC", num_or(Some(f), 0.0)); }
            if let Some(r) = g("rightChars").or(g("endChars")) { o.num("indRC", num_or(Some(r), 0.0)); }
        } else if eq(ln, "spacing") {
            if let Some(v) = g("before") { o.num("spB", tw_or(Some(v), 0.0)); }
            if let Some(v) = g("after") { o.num("spA", tw_or(Some(v), 0.0)); }
            if let Some(v) = g("beforeLines") { o.num("spBL", num_or(Some(v), 0.0)); }
            if let Some(v) = g("afterLines") { o.num("spAL", num_or(Some(v), 0.0)); }
            if let Some(v) = g("line") {
                o.num("line", tw_or(Some(v), 240.0));
                let r = truthy(g("lineRule")).map_or_else(|| u("auto"), |x| x.to_vec());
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
                let pos = tw_or(attr(d, tb, "pos"), 0.0);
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
            if xsd_on(g("combine")) { let b = truthy(g("combineBrackets")).map_or_else(|| u("none"), |x| x.to_vec()); o.str("eaCombine", Some(&b)); } else { o.null("eaCombine"); }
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
            match hps(g("val")) { Some(v) => o.num("sz", v), None => { o.key("="); o.s.push_str("\"sz\"]"); } }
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
        else if eq(ln, "spacing") { o.num("spacing", tw_or(g("val"), 0.0)); }
        else if eq(ln, "position") { o.num("pos", hps(g("val")).unwrap_or(0.0)); }
        else if eq(ln, "bdr") { o.key("bdr"); border_json(o.s, d, c); o.s.push(']'); }
        else if eq(ln, "w") { o.num("w", num_or(g("val").map(|v| v.strip_suffix(&[0x25]).unwrap_or(v)), 100.0)); }
    }
    s.push(']');
}

// ---- 【追加 0.10784】表・行・セル・セクションの設定の要素 (page-flow.ts の renderTable の readTblPr・tcPr・trPr の読みと parseSect から移した。
//      0.10783 までの TypeScript は tests/unit/ref/docx-table-ts.ts)。どれも JSON の物で、JS (docx.ts の tblPrInto など) が前と同じ順に当てる ----

/// 辺の名前 (start → left、end → right)
fn side_json(s: &mut String, ln: &[u16]) { if eq(ln, "start") { s.push_str("\"left\""); } else if eq(ln, "end") { s.push_str("\"right\""); } else { json_str(s, ln); } }
/// 子の罫線の並び [[辺, 罫線]…]
fn side_borders(s: &mut String, d: &Doc, box_: Option<usize>) {
    s.push('[');
    for (i, k) in kids(d, box_, None).into_iter().enumerate() {
        if i > 0 { s.push(','); }
        s.push('['); side_json(s, &d.els[k].local); s.push(','); border_json(s, d, k); s.push(']');
    }
    s.push(']');
}
/// 子の余白の並び [[辺, w]…]
fn side_mar(s: &mut String, d: &Doc, box_: Option<usize>) {
    s.push('[');
    for (i, k) in kids(d, box_, None).into_iter().enumerate() {
        if i > 0 { s.push(','); }
        s.push('['); side_json(s, &d.els[k].local); s.push(','); json_num(s, tw_or(attr(d, k, "w"), 0.0)); s.push(']');
    }
    s.push(']');
}
fn js_ws16(c: u16) -> bool { char::from_u32(c as u32).is_some_and(crate::base::jsutil::js_ws) }   // JS の空白文字か
/// parseInt(v, 16)
fn parse_hex(v: &[u16]) -> f64 {
    let mut i = 0;
    while i < v.len() && js_ws16(v[i]) { i += 1; }
    let neg = i < v.len() && v[i] == 0x2D;
    if i < v.len() && (v[i] == 0x2B || v[i] == 0x2D) { i += 1; }
    if i + 1 < v.len() && v[i] == 0x30 && (v[i + 1] == 0x78 || v[i + 1] == 0x58) { i += 2; }
    let dig = |c: u16| match c { 0x30..=0x39 => Some(c - 0x30), 0x41..=0x46 => Some(c - 0x37), 0x61..=0x66 => Some(c - 0x57), _ => None };
    let a = i;
    while i < v.len() && dig(v[i]).is_some() { i += 1; }
    if i == a { return f64::NAN; }
    let mut j = a;
    while j < i && v[j] == 0x30 { j += 1; }
    let r = if i - j <= 32 {
        let mut x: u128 = 0; for &c in &v[j..i] { x = x * 16 + dig(c).unwrap() as u128; } x as f64
    } else {
        // 32 桁を超えると 2^128 以上 (ToInt32 の下の 32 ビットは 0)。値は丸めて足す
        let mut x = 0f64; for &c in &v[j..i] { x = x * 16.0 + dig(c).unwrap() as f64; } x
    };
    if neg { -r } else { r }
}
/// ToInt32
fn to_int32(v: f64) -> i32 {
    if !v.is_finite() { return 0; }
    let t = v.trunc() % 4294967296.0;
    let t = if t < 0.0 { t + 4294967296.0 } else { t };
    t as u64 as u32 as i32
}
/// w:tblPr → {sid, bdr, mar, jc?, ind?, w?, rowBand?, colBand?, layout?, look}
pub(crate) fn tblpr_json(s: &mut String, d: &Doc, el: usize) {
    let c = |n: &str| kid(d, Some(el), n);
    s.push_str("{\"sid\":"); opt_str(s, truthy(c("tblStyle").and_then(|e| attr(d, e, "val"))));
    s.push_str(",\"bdr\":"); side_borders(s, d, c("tblBorders"));
    s.push_str(",\"mar\":"); side_mar(s, d, c("tblCellMar"));
    if let Some(j) = c("jc") { s.push_str(",\"jc\":"); opt_str(s, attr(d, j, "val")); }
    if let Some(e) = c("tblInd") { s.push_str(",\"ind\":"); json_num(s, tw_or(attr(d, e, "w"), 0.0)); }
    if let Some(tw) = c("tblW") {
        let raw = attr(d, tw, "w").unwrap_or(&[]);
        let mut k = raw.len();
        while k > 0 && js_ws16(raw[k - 1]) { k -= 1; }
        s.push_str(",\"w\":");
        if k > 0 && raw[k - 1] == 0x25 {
            let f = crate::office::odf::ods::parse_float(&String::from_utf16_lossy(raw));
            s.push_str("{\"w\":0,\"type\":\"pct\",\"pct\":"); json_num(s, if f.is_nan() || f == 0.0 { 0.0 } else { f }); s.push('}');
        } else {
            s.push_str("{\"w\":"); json_num(s, tw_or(Some(raw), 0.0)); s.push_str(",\"type\":"); opt_str(s, attr(d, tw, "type")); s.push('}');
        }
    }
    if let Some(e) = c("tblStyleRowBandSize") { s.push_str(",\"rowBand\":"); json_num(s, crate::office::ooxml::xmlss::jmax(1.0, num_or(attr(d, e, "val"), 1.0))); }
    if let Some(e) = c("tblStyleColBandSize") { s.push_str(",\"colBand\":"); json_num(s, crate::office::ooxml::xmlss::jmax(1.0, num_or(attr(d, e, "val"), 1.0))); }
    if let Some(e) = c("tblLayout") { s.push_str(",\"layout\":"); opt_str(s, attr(d, e, "type")); }
    // 表の見た目の選び (w:tblLook)。属性があれば属性、無ければ val のビット
    let lk = c("tblLook");
    let lv = match lk { Some(e) => { let v = parse_hex(attr(d, e, "val").unwrap_or(&[0x30])); if v.is_nan() || v == 0.0 { 0 } else { to_int32(v) } }, None => 0x04A0 };
    s.push_str(",\"look\":{");
    for (i, (key, name, bit)) in [("firstRow", "firstRow", 0x20), ("lastRow", "lastRow", 0x40), ("firstCol", "firstColumn", 0x80), ("lastCol", "lastColumn", 0x100), ("noH", "noHBand", 0x200), ("noV", "noVBand", 0x400)].iter().enumerate() {
        if i > 0 { s.push(','); }
        let a = lk.and_then(|e| attr(d, e, name));
        let on = match a { Some(a) => xsd_on(Some(a)), None => lv & bit != 0 };
        s.push('"'); s.push_str(key); s.push_str("\":"); s.push_str(if on { "true" } else { "false" });
    }
    s.push_str("}}");
}
/// w:tcPr → {bdr, shd?, va?, dir?, mar, span, vm}
pub(crate) fn tcpr_json(s: &mut String, d: &Doc, el: usize) {
    let c = |n: &str| kid(d, Some(el), n);
    s.push_str("{\"bdr\":"); side_borders(s, d, c("tcBorders"));
    if let Some(e) = c("shd") { s.push_str(",\"shd\":"); shd_json(s, d, e); }
    if let Some(e) = c("vAlign") { s.push_str(",\"va\":"); opt_str(s, attr(d, e, "val")); }
    if let Some(e) = c("textDirection") { s.push_str(",\"dir\":"); opt_str(s, attr(d, e, "val")); }
    s.push_str(",\"mar\":"); side_mar(s, d, c("tcMar"));
    s.push_str(",\"span\":"); json_num(s, crate::office::ooxml::xmlss::jmax(1.0, num_or(c("gridSpan").and_then(|e| attr(d, e, "val")), 1.0)));
    s.push_str(",\"vm\":");
    match c("vMerge") { None => s.push_str("null"), Some(e) => s.push_str(if attr(d, e, "val").is_some_and(|v| eq(v, "restart")) { "\"restart\"" } else { "\"cont\"" }) }
    s.push('}');
}
/// w:trPr → {del, before, after, h: [高さ, exact] | null}
pub(crate) fn trpr_json(s: &mut String, d: &Doc, el: usize) {
    let c = |n: &str| kid(d, Some(el), n);
    s.push_str("{\"del\":"); s.push_str(if c("del").is_some() { "true" } else { "false" });
    s.push_str(",\"before\":"); json_num(s, num_or(c("gridBefore").and_then(|e| attr(d, e, "val")), 0.0));
    s.push_str(",\"after\":"); json_num(s, num_or(c("gridAfter").and_then(|e| attr(d, e, "val")), 0.0));
    s.push_str(",\"h\":");
    match c("trHeight") {
        None => s.push_str("null"),
        Some(e) => { s.push('['); json_num(s, tw_or(attr(d, e, "val"), 0.0)); s.push(','); s.push_str(if attr(d, e, "hRule").is_some_and(|v| eq(v, "exact")) { "true" } else { "false" }); s.push(']'); }
    }
    s.push('}');
}
/// w:sectPr → WSect (page-flow.ts の parseSect。ヘッダー・フッターは [種類, 関係 Id] の並び hdrs・ftrs で、JS が順に入れる)
pub(crate) fn sect_json(s: &mut String, d: &Doc, sp: usize) {
    let c = |n: &str| kid(d, Some(sp), n);
    let (mut pg_w, mut pg_h, mut m_t, mut m_b, mut m_l, mut m_r, mut hdr, mut ftr, mut cols, mut col_sp) = (11906.0, 16838.0, 1985.0, 1701.0, 1701.0, 1701.0, 851.0, 992.0, 1.0, 425.0);
    if let Some(pz) = c("pgSz") { pg_w = tw_or(attr(d, pz, "w"), pg_w); pg_h = tw_or(attr(d, pz, "h"), pg_h); }
    if let Some(pm) = c("pgMar") {
        m_t = tw_or(attr(d, pm, "top"), m_t).abs(); m_b = tw_or(attr(d, pm, "bottom"), m_b).abs();
        m_l = tw_or(attr(d, pm, "left").or(attr(d, pm, "start")), m_l); m_r = tw_or(attr(d, pm, "right").or(attr(d, pm, "end")), m_r);
        hdr = tw_or(attr(d, pm, "header"), hdr); ftr = tw_or(attr(d, pm, "footer"), ftr);
    }
    if let Some(cl) = c("cols") { cols = crate::office::ooxml::xmlss::jmax(1.0, crate::office::ooxml::xmlss::jmin(6.0, num_or(attr(d, cl, "num"), 1.0))); col_sp = tw_or(attr(d, cl, "space"), 425.0); }
    for (k, v) in [("pgW", pg_w), ("pgH", pg_h), ("mT", m_t), ("mB", m_b), ("mL", m_l), ("mR", m_r), ("hdr", hdr), ("ftr", ftr), ("cols", cols), ("colSp", col_sp)] {
        s.push(if k == "pgW" { '{' } else { ',' }); s.push('"'); s.push_str(k); s.push_str("\":"); json_num(s, v);
    }
    s.push_str(",\"type\":");
    match c("type") { Some(e) => json_str(s, truthy(attr(d, e, "val")).unwrap_or(&u("nextPage"))), None => s.push_str("\"nextPage\"") }
    s.push_str(",\"titlePg\":"); s.push_str(if c("titlePg").is_some_and(|e| on_off(d, e)) { "true" } else { "false" });
    let vert = c("textDirection").and_then(|e| attr(d, e, "val")).is_some_and(|v| { let t = u("tbRl"); let t2 = u("tbV"); v.windows(4).any(|w| w == &t[..]) || v.windows(3).any(|w| w == &t2[..]) });
    s.push_str(",\"vertical\":"); s.push_str(if vert { "true" } else { "false" });
    s.push_str(",\"grid\":");
    match c("docGrid") {
        None => s.push_str("null"),
        Some(e) => { s.push_str("{\"type\":"); json_str(s, truthy(attr(d, e, "type")).unwrap_or(&u("default"))); s.push_str(",\"pitch\":"); json_num(s, tw_or(attr(d, e, "linePitch"), 360.0) / 20.0); s.push('}'); }
    }
    // 【追加 0.13901】脚注・文末脚注の番号の形式と始まり (w:footnotePr・w:endnotePr の numFmt・numStart。17.11)。指定があるときだけ
    for (tag, fk, sk) in [("footnotePr", "fnFmt", "fnStart"), ("endnotePr", "enFmt", "enStart")] {
        let Some(pr) = c(tag) else { continue };
        if let Some(f) = kid(d, Some(pr), "numFmt").and_then(|e| truthy(attr(d, e, "val"))) { s.push_str(",\""); s.push_str(fk); s.push_str("\":"); json_str(s, f); }
        if let Some(v) = kid(d, Some(pr), "numStart").and_then(|e| onum(attr(d, e, "val"))) { s.push_str(",\""); s.push_str(sk); s.push_str("\":"); json_num(s, v); }
    }
    // 【追加 0.14381】本文の上下の位置 (w:vAlign。17.6.23) とページの罫線 (w:pgBorders。17.6.10)。指定があるときだけ
    if let Some(v) = c("vAlign").and_then(|e| attr(d, e, "val")).filter(|v| eq(v, "center") || eq(v, "bottom")) { s.push_str(",\"va\":"); json_str(s, v); }
    if let Some(pb) = c("pgBorders") {
        let a = |n: &str, def: &str| truthy(attr(d, pb, n)).map_or_else(|| u(def), |x| x.to_vec());
        s.push_str(",\"pgb\":{\"from\":"); json_str(s, &a("offsetFrom", "text"));
        s.push_str(",\"show\":"); json_str(s, &a("display", "allPages"));
        for side in ["top", "left", "bottom", "right"] {
            let start = if side == "left" { "start" } else if side == "right" { "end" } else { side };
            if let Some(e) = kid(d, Some(pb), side).or_else(|| kid(d, Some(pb), start)) { s.push_str(",\""); s.push_str(side); s.push_str("\":"); border_json(s, d, e); }
        }
        s.push('}');
    }
    for (key, name) in [("hdrs", "headerReference"), ("ftrs", "footerReference")] {
        s.push_str(",\""); s.push_str(key); s.push_str("\":[");
        for (i, r) in kids(d, Some(sp), Some(name)).into_iter().enumerate() {
            if i > 0 { s.push(','); }
            s.push('['); json_str(s, truthy(attr(d, r, "type")).unwrap_or(&u("default"))); s.push(','); opt_str(s, rel_id(d, Some(r), "id")); s.push(']');
        }
        s.push(']');
    }
    s.push_str(",\"pgStart\":");
    match c("pgNumType") { Some(e) if attr(d, e, "start").is_some() => json_num(s, num_or(attr(d, e, "start"), 1.0)), _ => s.push_str("null") }
    // 【追加 0.13901】ページ番号の形式 (w:pgNumType の fmt。17.6.12)。指定があるときだけ
    if let Some(f) = c("pgNumType").and_then(|e| truthy(attr(d, e, "fmt"))) { s.push_str(",\"pgFmt\":"); json_str(s, f); }
    s.push('}');
}
// ---- 【追加 0.10831】ラン (w:r) の中身の並び (page-flow.ts の renderRun が子を読んでいた所。0.10784 までは tests/unit/ref/docx-run-ts.ts、【変更 0.11032】書式・図・脚注・ルビも。0.11031 までは tests/unit/ref/docx-run2-ts.ts) ----
/// 子孫の要素の文書の順の番号 (docx.ts の descendants の何番目か)。読み手は要素を文書の順に作るので、root の子孫は root+1 から続く番号になる
/// (部品にまとめて読ませるときに、要素ごとに全体の表を作ると文書の大きさの 2 乗になるので、引き算にした)
struct Pre(usize);
impl Pre { fn at(&self, x: usize) -> u32 { (x - self.0 - 1) as u32 } }
fn pre_index(_d: &Doc, root: usize) -> Pre { Pre(root) }   // root の子孫の番号を数える元を作る
/// ooxmlAll(e, name) (要素の子孫で局所名の合うものを文書の順に。e 自身は入らない)
fn desc_named(d: &Doc, e: Option<usize>, name: &str) -> Vec<usize> {
    let mut out = Vec::new();
    let Some(e) = e else { return out };
    let mut st: Vec<usize> = Vec::new();
    for c in d.els[e].kids.iter().rev() { if let crate::base::xml::Child::E(k) = c { st.push(*k); } }
    while let Some(x) = st.pop() {
        if eq(&d.els[x].local, name) { out.push(x); }
        for c in d.els[x].kids.iter().rev() { if let crate::base::xml::Child::E(k) = c { st.push(*k); } }
    }
    out
}
/// w:rPr の重ね方の並び (無ければ null) と rStyle (無ければ null)
fn rpr_and_style(s: &mut String, d: &Doc, rpr: Option<usize>) {
    match rpr { Some(p) => rpr_ops(s, d, p), None => s.push_str("null") }
    s.push(','); opt_str(s, rpr.and_then(|p| oa(d, kid(d, Some(p), "rStyle"), "val")));
}
/// w:r → [[種類, 値?]…] (子の順、w:rPr は飛ばす)。f = fldChar の種類、i = instrText の文字、t = 文字、tab、br (改ページなら true)、cr、lrpb、
/// x = そのまま足す字 (改行しないハイフン・任意のハイフン・w:sym を書体で写した字)、nr = 脚注の中の番号の印、pg = ページ番号、sep = 脚注の区切り線。
/// 【変更 0.11032】頭に ["R", w:rPr の重ね方 (無ければ null), rStyle] を置く。図はランの子孫の文書の順の番号で ["d", 番号] DrawingML・["v", 番号] VML
/// (AlternateContent は Choice の drawing か、無ければ Fallback の pict・object をすべて)。["n", "fn"/"en", id] 脚注・文末脚注の参照、
/// ["ruby", 親字の書式の並び, rStyle, 親字, ルビ]。0.11031 までは e = 子の要素の何番目か を返し、page-flow.ts が要素を読んでいた
pub(crate) fn run_items(s: &mut String, d: &Doc, r: usize) {
    let pre = pre_index(d, r);
    s.push_str("[[\"R\",");
    rpr_and_style(s, d, kid(d, Some(r), "rPr"));
    s.push(']');
    for c in kids(d, Some(r), None) {
        let ln = &d.els[c].local[..];
        let it = |s: &mut String, tag: &str| { s.push_str(",[\""); s.push_str(tag); s.push('"'); };
        if eq(ln, "rPr") { continue; }
        if eq(ln, "fldChar") { it(s, "f"); s.push(','); opt_str(s, attr(d, c, "fldCharType")); }
        else if eq(ln, "instrText") { it(s, "i"); s.push(','); json_str(s, &d.text(c)); }
        else if eq(ln, "t") { it(s, "t"); s.push(','); json_str(s, &d.text(c)); }
        else if eq(ln, "tab") || eq(ln, "ptab") { it(s, "tab"); }
        else if eq(ln, "br") { it(s, "br"); s.push_str(match attr(d, c, "type") { Some(v) if eq(v, "page") => ",true", Some(v) if eq(v, "column") => ",\"column\"", _ => ",false" }); }
        else if eq(ln, "cr") { it(s, "cr"); }
        else if eq(ln, "lastRenderedPageBreak") { it(s, "lrpb"); }
        else if eq(ln, "noBreakHyphen") { it(s, "x"); s.push_str(",\"\u{2011}\""); }
        else if eq(ln, "softHyphen") { it(s, "x"); s.push_str(",\"\u{AD}\""); }
        else if eq(ln, "sym") {
            let code = parse_hex(truthy(attr(d, c, "char")).unwrap_or(&[0x30]));
            it(s, "x"); s.push(','); json_str(s, &map_symbol(truthy(attr(d, c, "font")).unwrap_or(&[]), code));
        }
        else if eq(ln, "drawing") { it(s, "d"); s.push(','); json_num(s, pre.at(c) as f64); }
        else if eq(ln, "pict") || eq(ln, "object") { it(s, "v"); s.push(','); json_num(s, pre.at(c) as f64); }
        else if eq(ln, "AlternateContent") {
            let dr = choice(d, c).and_then(|ch| kids(d, Some(ch), None).into_iter().find(|&k| eq(&d.els[k].local, "drawing")));
            if let Some(k) = dr { it(s, "d"); s.push(','); json_num(s, pre.at(k) as f64); s.push(']'); continue; }
            for k in kids(d, kid(d, Some(c), "Fallback"), None) {
                let kl = &d.els[k].local;
                if eq(kl, "pict") || eq(kl, "object") { it(s, "v"); s.push(','); json_num(s, pre.at(k) as f64); s.push(']'); }
                // 【追加 0.13911】Choice が読めない拡張 (w16se の絵文字など) のときは、代わりの中身の文字を出す (ECMA-376 Part 3)
                else if eq(kl, "t") { it(s, "t"); s.push(','); json_str(s, &d.text(k)); s.push(']'); }
            }
            continue;
        }
        else if eq(ln, "footnoteReference") || eq(ln, "endnoteReference") {
            it(s, "n"); s.push_str(if eq(ln, "footnoteReference") { ",\"fn\"," } else { ",\"en\"," }); opt_str(s, attr(d, c, "id"));
        }
        else if eq(ln, "ruby") {
            let (base, rt) = (kid(d, Some(c), "rubyBase"), kid(d, Some(c), "rt"));
            it(s, "ruby"); s.push(',');
            let r1 = desc_named(d, base, "r").first().copied();
            rpr_and_style(s, d, kid(d, r1, "rPr"));
            for e in [base, rt] {
                let mut t = Vec::new();
                for x in desc_named(d, e, "t") { t.extend_from_slice(&d.text(x)); }
                s.push(','); json_str(s, &t);
            }
        }
        else if eq(ln, "footnoteRef") || eq(ln, "endnoteRef") { it(s, "nr"); }
        else if eq(ln, "pgNum") { it(s, "pg"); }
        else if eq(ln, "separator") || eq(ln, "continuationSeparator") { it(s, "sep"); }
        else { continue; }
        s.push(']');
    }
    s.push(']');
}
// ---- 【追加 0.11031】段落の中の並び (page-flow.ts の renderInline・inlineKids が読んでいた所。0.10962 までは tests/unit/ref/docx-inline-ts.ts) ----
/// limits.ts の WORD_NEST_DEPTH (ハイパーリンク・フィールドの入れ子を読む深さ)
const WORD_NEST_DEPTH: u32 = 64;
/// fieldKind (先頭の空白の後の英字を大文字に)
fn field_kind(s: &mut String, v: &[u16]) {
    let mut i = 0;
    while i < v.len() && js_ws16(v[i]) { i += 1; }
    s.push('"');
    while i < v.len() && (v[i] as u8 as u16 == v[i]) && (v[i] as u8).is_ascii_alphabetic() { s.push((v[i] as u8).to_ascii_uppercase() as char); i += 1; }
    s.push('"');
}
/// 段落 (w:p) の中の並び。要素は段落の子孫の文書の順の番号 (getElementsByTagName('*') の番号)。
/// ["r", 番号] ラン、["h", 関係 Id, anchor, 中の数] ハイパーリンク、["f", 種類, w:rPr の番号 (無ければ -1), rStyle, 中の数] fldSimple、
/// ["b", 名前] しおり、["m", 番号, 1 なら oMathPara] 数式。「中の数」は続く並びのうち、その入れ物の中のものの数
fn para_items(s: &mut String, d: &Doc, p: usize) {
    let pre = pre_index(d, p);
    let mut ops: Vec<String> = Vec::new();
    // 入れ物 (hyperlink・fldSimple) の中を深さ順に (深さが WORD_NEST_DEPTH を超えたら読まない)
    fn walk(d: &Doc, pre: &Pre, ops: &mut Vec<String>, parent: usize, depth: u32) {
        if depth > WORD_NEST_DEPTH { return; }
        // inlineKids: 意味を持たない入れ物をほどく
        let mut st: Vec<(Vec<usize>, usize)> = vec![(kids(d, Some(parent), None), 0)];
        while let Some(f) = st.last_mut() {
            if f.1 >= f.0.len() { st.pop(); continue; }
            let c = f.0[f.1]; f.1 += 1;
            let ln = &d.els[c].local[..];
            if eq(ln, "ins") || eq(ln, "moveTo") || eq(ln, "smartTag") || eq(ln, "customXml") || eq(ln, "dir") || eq(ln, "bdo") { st.push((kids(d, Some(c), None), 0)); continue; }
            if eq(ln, "sdt") { let k = kid(d, Some(c), "sdtContent"); st.push((kids(d, k, None), 0)); continue; }
            if eq(ln, "AlternateContent") { let k = choice(d, c).or_else(|| kid(d, Some(c), "Fallback")); st.push((kids(d, k, None), 0)); continue; }
            let mut o = String::new();
            if eq(ln, "r") { o.push_str("[\"r\","); json_num(&mut o, pre.at(c) as f64); o.push(']'); ops.push(o); }
            else if eq(ln, "hyperlink") || eq(ln, "fldSimple") {
                if eq(ln, "hyperlink") {
                    o.push_str("[\"h\","); opt_str(&mut o, rel_id(d, Some(c), "id")); o.push(','); opt_str(&mut o, attr(d, c, "anchor"));
                } else {
                    o.push_str("[\"f\","); field_kind(&mut o, attr(d, c, "instr").unwrap_or(&[]));
                    let rpr = kids(d, Some(c), Some("r")).first().and_then(|&r| kid(d, Some(r), "rPr"));
                    o.push(','); json_num(&mut o, rpr.map_or(-1.0, |r| pre.at(r) as f64));
                    o.push(','); opt_str(&mut o, rpr.and_then(|r| oa(d, kid(d, Some(r), "rStyle"), "val")));
                }
                let at = ops.len();
                ops.push(o);
                walk(d, pre, ops, c, depth + 1);
                let m = ops.len() - at - 1;
                ops[at].push(','); json_num(&mut ops[at], m as f64);
                // 【追加 0.13911】fldSimple の書式の指定 \* (17.16.4.3) を当てるため、指定があるときは命令の字も渡す
                if eq(ln, "fldSimple") { if let Some(v) = attr(d, c, "instr").filter(|v| v.windows(2).any(|w| w[0] == b'\\' as u16 && w[1] == b'*' as u16)) { ops[at].push(','); json_str(&mut ops[at], v); } }
                ops[at].push(']');
            }
            else if eq(ln, "bookmarkStart") {
                if let Some(nm) = attr(d, c, "name").filter(|v| !v.is_empty() && !eq(v, "_GoBack")) { o.push_str("[\"b\","); json_str(&mut o, nm); o.push(']'); ops.push(o); }
            }
            else if eq(ln, "oMath") || eq(ln, "oMathPara") {
                o.push_str("[\"m\","); json_num(&mut o, pre.at(c) as f64); o.push_str(if eq(ln, "oMathPara") { ",1]" } else { ",0]" }); ops.push(o);
            }
        }
    }
    walk(d, &pre, &mut ops, p, 0);
    // 【追加 0.11033】頭は ["P", pStyle, w:pPr の重ね方 (無ければ null), 段落記号の w:rPr の重ね方 (無ければ null), w:sectPr の設定 (無ければ null)]
    let ppr = kid(d, Some(p), "pPr");
    s.push_str("[[\"P\",");
    opt_str(s, oa(d, kid(d, ppr, "pStyle"), "val"));
    s.push(',');
    match ppr { Some(e) => ppr_ops(s, d, e), None => s.push_str("null") }
    s.push(',');
    match kid(d, ppr, "rPr") { Some(e) => rpr_ops(s, d, e), None => s.push_str("null") }
    s.push(',');
    match kid(d, ppr, "sectPr") { Some(e) => sect_json(s, d, e), None => s.push_str("null") }
    s.push(']');
    for o in ops.iter() { s.push(','); s.push_str(o); }
    s.push(']');
}
// ---- 【追加 0.10832】図の置き方 (wp:inline・wp:anchor。page-flow.ts の drawing が読んでいた所。0.10831 までは tests/unit/ref/docx-anchor-ts.ts) ----
const EMU_PX: f64 = 9525.0;
/// 文字の前後の空白を除く (JS の trim)
fn trim16(v: &[u16]) -> &[u16] {
    let mut a = 0; let mut b = v.len();
    while a < b && js_ws16(v[a]) { a += 1; }
    while b > a && js_ws16(v[b - 1]) { b -= 1; }
    &v[a..b]
}
/// wp:inline・wp:anchor → {w, h, f: 浮動の置き方 (anchor のときだけ。WFloatSpec と同じ欄)}
pub(crate) fn anchor_json(s: &mut String, d: &Doc, el: usize) {
    let ext = kid(d, Some(el), "extent");
    s.push_str("{\"w\":"); json_num(s, num_or(oa(d, ext, "cx"), 0.0) / EMU_PX);
    s.push_str(",\"h\":"); json_num(s, num_or(oa(d, ext, "cy"), 0.0) / EMU_PX);
    if eq(&d.els[el].local, "anchor") {
        let pos_h = kid(d, Some(el), "positionH");
        let pos_v = kid(d, Some(el), "positionV");
        let sp = if attr(d, el, "simplePos").is_some_and(|v| eq(v, "1")) { kid(d, Some(el), "simplePos") } else { None };
        let off = |s: &mut String, p: Option<usize>| match kid(d, p, "posOffset") { Some(o) => json_num(s, num_or(Some(&d.text(o)), 0.0) / EMU_PX), None => s.push_str("null") };
        let al = |s: &mut String, p: Option<usize>| { let t = kid(d, p, "align").map_or_default(|a| d.text(a)); let t = trim16(&t); if t.is_empty() { s.push_str("null") } else { json_str(s, t) } };
        s.push_str(",\"f\":{\"rH\":");
        match sp { Some(_) => s.push_str("\"page\""), None => json_str(s, truthy(oa(d, pos_h, "relativeFrom")).unwrap_or(&u("column"))) }
        s.push_str(",\"offH\":"); match sp { Some(p) => json_num(s, num_or(attr(d, p, "x"), 0.0) / EMU_PX), None => off(s, pos_h) }
        s.push_str(",\"alH\":"); al(s, pos_h);
        s.push_str(",\"rV\":");
        match sp { Some(_) => s.push_str("\"page\""), None => json_str(s, truthy(oa(d, pos_v, "relativeFrom")).unwrap_or(&u("paragraph"))) }
        s.push_str(",\"offV\":"); match sp { Some(p) => json_num(s, num_or(attr(d, p, "y"), 0.0) / EMU_PX), None => off(s, pos_v) }
        s.push_str(",\"alV\":"); al(s, pos_v);
        let wrap = kids(d, Some(el), None).into_iter().find(|&k| { let l = &d.els[k].local; l.len() >= 4 && eq(&l[..4], "wrap") });
        let wn = wrap.map(|k| &d.els[k].local[..]);
        s.push_str(",\"wrap\":");
        s.push_str(match wn { None => "\"none\"", Some(n) if eq(n, "wrapNone") => "\"none\"", Some(n) if eq(n, "wrapTopAndBottom") => "\"topBottom\"", _ => "\"square\"" });
        let bd = attr(d, el, "behindDoc");
        s.push_str(",\"behind\":"); s.push_str(if bd.is_some_and(|v| eq(v, "1") || eq(v, "true")) { "true" } else { "false" });
        s.push_str(",\"dist\":{");
        for (i, (k, a)) in [("l", "distL"), ("r", "distR"), ("t", "distT"), ("b", "distB")].iter().enumerate() {
            if i > 0 { s.push(','); }
            s.push('"'); s.push_str(k); s.push_str("\":"); json_num(s, num_or(attr(d, el, a), 0.0) / EMU_PX);
        }
        s.push_str("}}");
    }
    s.push('}');
}
/// 【追加 0.11034】w:drawing → {a: 置き方 (anchor_json。wp:inline か wp:anchor が無ければ null), i: inline なら 1、n: 図の中身 (graphic の graphicData の最初の子) の
/// 子孫の番号 (docx.ts の descendants。無ければ -1)、c: "chart" | "dgm" (w:relIds) | "o" (そのほか)、r: 関係 Id (r:id)、m: 図表の dm の関係 Id}。
/// 0.11033 までは page-flow.ts の drawing が要素をたどっていた (tests/unit/ref/docx-drawing-ts.ts)
pub(crate) fn drawing_json(s: &mut String, d: &Doc, dr: usize) {
    let (inl, anc) = (kid(d, Some(dr), "inline"), kid(d, Some(dr), "anchor"));
    let el = inl.or(anc);
    s.push_str("{\"a\":");
    match el { Some(e) => anchor_json(s, d, e), None => s.push_str("null") }
    s.push_str(",\"i\":"); s.push_str(if inl.is_some() { "1" } else { "0" });
    let gd = kid(d, kid(d, el, "graphic"), "graphicData");
    let node = kids(d, gd, None).first().copied();
    let pre = pre_index(d, dr);
    s.push_str(",\"n\":"); json_num(s, node.map_or(-1.0, |n| pre.at(n) as f64));
    s.push_str(",\"c\":");
    match node.map(|n| &d.els[n].local[..]) { Some(l) if eq(l, "chart") => s.push_str("\"chart\""), Some(l) if eq(l, "relIds") => s.push_str("\"dgm\""), _ => s.push_str("\"o\"") }
    s.push_str(",\"r\":"); opt_str(s, rel_id(d, node, "id"));
    s.push_str(",\"m\":"); opt_str(s, rel_id(d, node, "dm"));
    s.push('}');
}
/// w:tbl の子の並びから、行 (w:tr) や セル (w:tc) を sdt の sdtContent と customXml の中までほどいて文書の順に集める (page-flow.ts の flatRows・flatCells)
fn flat_named(d: &Doc, parent: usize, name: &str) -> Vec<usize> {
    let mut out = Vec::new();
    let mut st: Vec<(Vec<usize>, usize)> = vec![(kids(d, Some(parent), None), 0)];
    while let Some(f) = st.last_mut() {
        if f.1 >= f.0.len() { st.pop(); continue; }
        let c = f.0[f.1]; f.1 += 1;
        let ln = &d.els[c].local[..];
        if eq(ln, name) { out.push(c); }
        else if eq(ln, "sdt") { let k = kid(d, Some(c), "sdtContent"); st.push((kids(d, k, None), 0)); }
        else if eq(ln, "customXml") { st.push((kids(d, Some(c), None), 0)); }
    }
    out
}
/// w:tcPr の gridSpan (1 以上。tcpr_json の span と同じ)
fn tc_span(d: &Doc, tcpr: Option<usize>) -> f64 {
    match tcpr { Some(p) => crate::office::ooxml::xmlss::jmax(1.0, num_or(kid(d, Some(p), "gridSpan").and_then(|e| attr(d, e, "val")), 1.0)), None => 1.0 }
}
/// w:tcPr の vMerge (0 = 無し、1 = restart、2 = 続き。tcpr_json の vm と同じ)
fn tc_vm(d: &Doc, tcpr: Option<usize>) -> u8 {
    match tcpr.and_then(|p| kid(d, Some(p), "vMerge")) { None => 0, Some(e) => if attr(d, e, "val").is_some_and(|v| eq(v, "restart")) { 1 } else { 2 } }
}
/// 【追加 0.11035】w:tbl → {t: w:tblPr の設定 (tblpr_json。無ければ null), g: 列の幅 (w:tblGrid の w:gridCol の w)、ge: 列の数の最大 (列の幅の数と各行の終わりの大きい方)、
/// r: 行の並び (変更履歴で削除した行は除く) [{k: w:tr の子孫の番号 (docx.ts の descendants)、p: w:trPr の設定 (無ければ null)、b・a: 行の前後の空き列、e: 行の終わりの列、
/// c: [[w:tc の番号, w:tcPr の設定 (無ければ null)、開始列 g、幅 span、縦の結合で伸びた行の数 rs、縦の結合の続きで描かない 1]…]}…]}。
/// 【変更 0.11101】開始列・縦の結合の計算も Rust が行う。0.11043 までは page-flow.ts の renderTable が計算していた (tests/unit/ref/docx-tbl2-ts.ts)
pub(crate) fn tbl_json(s: &mut String, d: &Doc, tbl: usize) {
    let pre = pre_index(d, tbl);
    s.push_str("{\"t\":");
    match kid(d, Some(tbl), "tblPr") { Some(e) => tblpr_json(s, d, e), None => s.push_str("null") }
    let grid = kids(d, kid(d, Some(tbl), "tblGrid"), Some("gridCol"));
    s.push_str(",\"g\":[");
    for (i, g) in grid.iter().enumerate() {
        if i > 0 { s.push(','); }
        json_num(s, tw_or(attr(d, *g, "w"), 0.0));
    }
    s.push(']');
    struct Cell { tc: usize, tcpr: Option<usize>, g: f64, span: f64, vm: u8, rs: u32, hidden: bool }   // 表のセル 1 つ (要素・設定の要素・列の位置と数・縦の結合と行の数・隠れるか)
    struct Row { tr: usize, trpr: Option<usize>, before: f64, after: f64, cells: Vec<Cell>, end: f64 }   // 表の行 1 つ (要素・設定の要素・前後に空ける列・セル・右端の列)
    let mut rows: Vec<Row> = Vec::new();
    for tr in flat_named(d, tbl, "tr") {
        let trpr = kid(d, Some(tr), "trPr");
        if trpr.is_some_and(|p| kid(d, Some(p), "del").is_some()) { continue; }
        let n = |name: &str| num_or(trpr.and_then(|p| kid(d, Some(p), name)).and_then(|e| attr(d, e, "val")), 0.0);
        let (before, after) = (n("gridBefore"), n("gridAfter"));
        let mut g = before;
        let mut cells = Vec::new();
        for tc in flat_named(d, tr, "tc") {
            let tcpr = kid(d, Some(tc), "tcPr");
            let span = tc_span(d, tcpr);
            cells.push(Cell { tc, tcpr, g, span, vm: tc_vm(d, tcpr), rs: 1, hidden: false });
            g += span;
        }
        rows.push(Row { tr, trpr, before, after, cells, end: g });
    }
    // 縦の結合
    for r in 0..rows.len() {
        for ci in 0..rows[r].cells.len() {
            if rows[r].cells[ci].vm != 1 { continue; }
            let cg = rows[r].cells[ci].g;
            for k in r + 1..rows.len() {
                match rows[k].cells.iter().position(|x| x.g == cg) {
                    Some(di) if rows[k].cells[di].vm == 2 => { rows[r].cells[ci].rs += 1; rows[k].cells[di].hidden = true; }
                    _ => break,
                }
            }
        }
    }
    let mut ge = grid.len() as f64;
    for r in &rows { if r.end > ge { ge = r.end; } }
    s.push_str(",\"ge\":"); json_num(s, ge);
    s.push_str(",\"r\":[");
    for (i, r) in rows.iter().enumerate() {
        if i > 0 { s.push(','); }
        s.push_str("{\"k\":"); json_num(s, pre.at(r.tr) as f64);
        s.push_str(",\"p\":");
        match r.trpr { Some(e) => trpr_json(s, d, e), None => s.push_str("null") }
        s.push_str(",\"b\":"); json_num(s, r.before);
        s.push_str(",\"a\":"); json_num(s, r.after);
        s.push_str(",\"e\":"); json_num(s, r.end);
        s.push_str(",\"c\":[");
        for (j, c) in r.cells.iter().enumerate() {
            if j > 0 { s.push(','); }
            s.push('['); json_num(s, pre.at(c.tc) as f64); s.push(',');
            match c.tcpr { Some(e) => tcpr_json(s, d, e), None => s.push_str("null") }
            s.push(','); json_num(s, c.g); s.push(','); json_num(s, c.span); s.push(','); json_num(s, c.rs as f64);
            s.push_str(if c.hidden { ",1]" } else { ",0]" });
        }
        s.push_str("]}");
    }
    s.push_str("]}");
}
// ---- 【追加 0.10881】VML の図形 (w:pict・w:object の中。page-flow.ts の vml・vmlShape と docx.ts の vmlStyle・vmlLen・vmlColor が読んでいた所。
//      0.10832 までは tests/unit/ref/docx-vml-ts.ts) ----
/// 数 (NaN・無限大は JSON に書けないので "\u0000NaN" などの文字にし、JS の reviver が戻す)
fn jnum(s: &mut String, v: f64) {
    if v.is_nan() { s.push_str("\"\\u0000NaN\""); } else if v.is_infinite() { s.push_str(if v > 0.0 { "\"\\u0000Infinity\"" } else { "\"\\u0000-Infinity\"" }); } else { json_num(s, v); }
}
fn jopt(s: &mut String, v: Option<f64>) { match v { Some(v) => jnum(s, v), None => s.push_str("null") } }   // 数か null を JSON に足す
/// VML の style 属性 (「名前:値;」の並び。名前は前後の空白を除いて小文字、値は前後の空白を除く。同じ名前は後のもの)
struct VStyle { kv: Vec<(String, S)> }
impl VStyle {
    fn parse(v: Option<&[u16]>) -> VStyle {   // VML の style 属性 (キー:値; の並び) を読む
        let mut kv = Vec::new();
        for part in v.unwrap_or(&[]).split(|&c| c == 0x3B) {
            let Some(i) = part.iter().position(|&c| c == 0x3A) else { continue };
            if i == 0 { continue; }
            let k = String::from_utf16_lossy(trim16(&part[..i])).to_lowercase();
            kv.push((k, trim16(&part[i + 1..]).to_vec()));
        }
        VStyle { kv }
    }
    fn get(&self, k: &str) -> Option<&[u16]> { self.kv.iter().rev().find(|x| x.0 == k).map(|x| &x.1[..]) }   // キー k の値 (同じキーは後のものが優先)
    fn set(&mut self, k: &str, v: S) { self.kv.push((k.to_string(), v)); }   // キー k に値 v を入れる (後に足したものが勝つ)
    /// JS の真 (あって空でない)
    fn t(&self, k: &str) -> Option<&[u16]> { truthy(self.get(k)) }
}
/// vmlLen: /^\s*(-?[\d.]+)\s*(pt|in|cm|mm|px|em|pc)?/i
fn vml_len(v: Option<&[u16]>) -> Option<f64> {
    let v = v.unwrap_or(&[]);
    let mut i = 0;
    while i < v.len() && js_ws16(v[i]) { i += 1; }
    let a = i;
    if i < v.len() && v[i] == 0x2D { i += 1; }
    let d0 = i;
    while i < v.len() && (v[i] == 0x2E || (0x30..=0x39).contains(&v[i])) { i += 1; }
    if i == d0 { return None; }
    let n = crate::base::xml::js_number(&v[a..i]);
    while i < v.len() && js_ws16(v[i]) { i += 1; }
    let lc = |c: u16| if (0x41..=0x5A).contains(&c) { c + 32 } else { c };
    let unit = if i + 1 < v.len() { [lc(v[i]) as u8 as char, lc(v[i + 1]) as u8 as char] } else { [' ', ' '] };
    let ok = |c: u16| c < 0x80;
    let unit = if i + 1 < v.len() && ok(v[i]) && ok(v[i + 1]) { unit.iter().collect::<String>() } else { String::new() };
    Some(match unit.as_str() { "pt" => n * 96.0 / 72.0, "in" => n * 96.0, "cm" => n * 96.0 / 2.54, "mm" => n * 96.0 / 25.4, "pc" => n * 12.0 * 96.0 / 72.0, "em" => n * 16.0, _ => n })
}
// 下の 2 つは JS の (v || 1) と (v || 0) (NaN・0・-0・無しを 1・0 にする)
/// JS の (v || 1)
fn or1(v: Option<f64>) -> f64 { match v { Some(x) if !x.is_nan() && x != 0.0 => x, _ => 1.0 } }
fn or0(v: Option<f64>) -> f64 { match v { Some(x) if !x.is_nan() && x != 0.0 => x, _ => 0.0 } }   // NaN や 0 や無しを 0 にそろえる
fn num_str(v: f64) -> S { let mut t = String::new(); js_num_push(&mut t, v); u(&t) }   // 数を JS と同じ書き方で UTF-16 にする
const VML_COLORS: [(&str, &str); 18] = [("black", "#000000"), ("white", "#FFFFFF"), ("red", "#FF0000"), ("green", "#008000"), ("blue", "#0000FF"), ("yellow", "#FFFF00"),
    ("gray", "#808080"), ("silver", "#C0C0C0"), ("navy", "#000080"), ("maroon", "#800000"), ("lime", "#00FF00"), ("aqua", "#00FFFF"), ("teal", "#008080"),
    ("fuchsia", "#FF00FF"), ("purple", "#800080"), ("olive", "#808000"), ("window", "#FFFFFF"), ("windowText", "#000000")];
/// VML の色 (#rgb・#rrggbb・色の名前) を #RRGGBB に。読めなければ None (0.10832 までは constructor などの名前が Object の性質に当たっていた)
pub(crate) fn vml_color(v: Option<&[u16]>) -> Option<String> {
    let v = truthy(v)?;
    let end = v.iter().position(|&c| js_ws16(c) || c == 0x5B).unwrap_or(v.len());
    let t = String::from_utf16_lossy(trim16(&v[..end]));
    let hex = |x: &str| x.bytes().all(|b| b.is_ascii_hexdigit());
    if t.len() == 4 && t.starts_with('#') && hex(&t[1..]) { let b: Vec<char> = t.chars().collect(); return Some(format!("#{0}{0}{1}{1}{2}{2}", b[1], b[2], b[3]).to_uppercase()); }
    if t.len() == 7 && t.starts_with('#') && hex(&t[1..]) { return Some(t.to_uppercase()); }
    let lo = t.to_lowercase();
    VML_COLORS.iter().find(|x| x.0 == t).or_else(|| VML_COLORS.iter().find(|x| x.0 == lo)).map(|x| x.1.to_string())
}
fn jstr_opt(s: &mut String, v: Option<String>) { match v { Some(v) => json_str(s, &u(&v)), None => s.push_str("null") } }   // 文字か null を JSON に足す
/// 子孫の要素から局所名の最初のもの (自分は入れない。getElementsByTagNameNS('*', 名) の [0])
fn desc_first(d: &Doc, e: usize, name: &str) -> Option<usize> {
    let mut st: Vec<usize> = d.els[e].kids.iter().rev().filter_map(|c| if let crate::base::xml::Child::E(k) = c { Some(*k) } else { None }).collect();
    while let Some(x) = st.pop() {
        if eq(&d.els[x].local, name) { return Some(x); }
        for c in d.els[x].kids.iter().rev() { if let crate::base::xml::Child::E(k) = c { st.push(*k); } }
    }
    None
}
const VML_TOP: [&str; 9] = ["shape", "rect", "roundrect", "oval", "line", "image", "group", "polyline", "arc"];
/// 図形 1 つ (vmlShape) を読んで節を足す。グループの子は積み上げで後から読む
fn vml_node(s: &mut String, d: &Doc, e: usize, st: &mut VStyle, parent: i64, k: usize, pos: Option<(f64, f64)>, todo: &mut Vec<(usize, i64, VStyle, usize, (f64, f64))>, idx: i64) {
    let ln = &d.els[e].local;
    let mut w = or0(vml_len(st.get("width")));
    let mut h = or0(vml_len(st.get("height")));
    s.push_str("{\"p\":"); json_num(s, parent as f64);
    s.push_str(",\"k\":"); json_num(s, k as f64);
    s.push_str(",\"ln\":"); json_str(s, ln);
    if let Some((l, t)) = pos { s.push_str(",\"pos\":["); jnum(s, l); s.push(','); jnum(s, t); s.push(']'); }
    if eq(ln, "line") {
        let pair = |n: &str| -> (f64, f64) {
            let v = truthy(attr(d, e, n)).map_or_else(|| u("0,0"), |x| x.to_vec());
            let mut it = v.split(|&c| c == 0x2C);
            let a = it.next().map(|x| x.to_vec());
            let b = it.next().map(|x| x.to_vec());
            (or0(vml_len(a.as_deref())), or0(vml_len(b.as_deref())))
        };
        let (x1, y1) = pair("from");
        let (x2, y2) = pair("to");
        w = crate::office::ooxml::xmlss::jmax(1.0, (x2 - x1).abs()); h = crate::office::ooxml::xmlss::jmax(1.0, (y2 - y1).abs());
        let (mx, my) = (crate::office::ooxml::xmlss::jmin(x1, x2), crate::office::ooxml::xmlss::jmin(y1, y2));
        let mut ml = num_str(mx * 0.75); ml.extend(u("pt")); st.set("margin-left", ml);
        let mut mt = num_str(my * 0.75); mt.extend(u("pt")); st.set("margin-top", mt);
        s.push_str(",\"line\":["); jnum(s, x1 - mx); s.push(','); jnum(s, y1 - my); s.push(','); jnum(s, x2 - mx); s.push(','); jnum(s, y2 - my); s.push(',');
        json_str(s, &u(&vml_color(attr(d, e, "strokecolor")).unwrap_or_else(|| "#000000".into()))); s.push(',');
        jnum(s, or1(vml_len(Some(truthy(attr(d, e, "strokeweight")).unwrap_or(&u("0.75pt")))))); s.push(']');
    }
    s.push_str(",\"w\":"); jnum(s, w);
    s.push_str(",\"h\":"); jnum(s, h);
    if let Some(r) = st.t("rotation") { s.push_str(",\"rot\":"); jnum(s, crate::office::odf::ods::parse_float(&String::from_utf16_lossy(r))); }
    if eq(ln, "group") {
        let nums = |n: &str, dflt: &str| -> Vec<f64> { let v = truthy(attr(d, e, n)).map_or_else(|| u(dflt), |x| x.to_vec()); v.split(|&c| c == 0x2C).map(crate::base::xml::js_number).collect() };
        let cs = nums("coordsize", "1000,1000");
        let co = nums("coordorigin", "0,0");
        let at = |v: &Vec<f64>, i: usize| v.get(i).copied();
        let (sx, sy) = (w / at(&cs, 0).filter(|x| !x.is_nan() && *x != 0.0).unwrap_or(1.0), h / at(&cs, 1).filter(|x| !x.is_nan() && *x != 0.0).unwrap_or(1.0));
        let (co0, co1) = (or0(at(&co, 0)), or0(at(&co, 1)));
        s.push_str(",\"grp\":true}");
        let mut add = Vec::new();
        for (ck, c) in kids(d, Some(e), None).into_iter().enumerate() {
            let cl = &d.els[c].local;
            if !["shape", "rect", "roundrect", "oval", "line", "image", "group", "polyline"].iter().any(|n| eq(cl, n)) { continue; }
            let cst = VStyle::parse(attr(d, c, "style"));
            let pf = |k: &str| crate::office::odf::ods::parse_float(&String::from_utf16_lossy(cst.get(k).unwrap_or(&[])));
            let pfu = |k: &str| if cst.get(k).is_some() { pf(k) } else { f64::NAN };
            let (cw, ch) = (or0(Some(pfu("width"))) * sx, or0(Some(pfu("height"))) * sy);
            let (left, top) = ((or0(Some(pfu("left"))) - co0) * sx, (or0(Some(pfu("top"))) - co1) * sy);
            let mut sub = cst;
            let mut wv = num_str(cw); wv.extend(u("px")); sub.set("width", wv);
            let mut hv = num_str(ch); hv.extend(u("px")); sub.set("height", hv);
            add.push((c, idx, sub, ck, (left, top)));
        }
        for x in add.into_iter().rev() { todo.push(x); }
        return;
    }
    if let Some(imd) = kid(d, Some(e), "imagedata") {
        s.push_str(",\"img\":"); opt_str(s, truthy(crate::office::ooxml::package::rel_id(d, Some(imd), "id")).or_else(|| attr(d, imd, "relid")));
        s.push('}');
        return;
    }
    if !eq(ln, "line") {
        let no = |v: Option<&[u16]>| { let v = v.unwrap_or(&[]); let l = String::from_utf16_lossy(v).to_ascii_lowercase(); v.iter().all(|&c| c < 0x80) && (l == "f" || l == "false") };
        let filled = !no(attr(d, e, "filled"));
        let stroked = !no(attr(d, e, "stroked"));
        let fill_el = kid(d, Some(e), "fill");
        let fc = if filled { Some(vml_color(oa(d, fill_el, "color")).or_else(|| vml_color(attr(d, e, "fillcolor"))).unwrap_or_else(|| "#FFFFFF".into())) } else { None };
        let sc = if stroked { Some(vml_color(oa(d, kid(d, Some(e), "stroke"), "color")).or_else(|| vml_color(attr(d, e, "strokecolor"))).unwrap_or_else(|| "#000000".into())) } else { None };
        let sw = or1(vml_len(Some(truthy(attr(d, e, "strokeweight")).unwrap_or(&u("0.75pt")))));
        let ty = attr(d, e, "type").unwrap_or(&[]);
        let t202 = u("t202");
        let tbx = kid(d, Some(e), "textbox");
        let is_text = ty.windows(4).any(|x| x == &t202[..]) || tbx.is_some();
        let custom = eq(ln, "shape") && truthy(attr(d, e, "path")).is_some() && !is_text;
        if (fc.is_some() || sc.is_some()) && !custom && w > 0.0 && h > 0.0 {
            s.push_str(",\"g\":[");
            if eq(ln, "oval") {
                s.push_str("\"ellipse\","); jnum(s, w / 2.0); s.push(','); jnum(s, h / 2.0); s.push(',');
                jnum(s, crate::office::ooxml::xmlss::jmax(0.0, w / 2.0 - sw / 2.0)); s.push(','); jnum(s, crate::office::ooxml::xmlss::jmax(0.0, h / 2.0 - sw / 2.0));
            } else {
                let arc = if eq(ln, "roundrect") {
                    let a = truthy(attr(d, e, "arcsize"));
                    let v = crate::office::odf::ods::parse_float(&String::from_utf16_lossy(a.unwrap_or(&u("0.2"))));
                    v / if a.is_some_and(|a| a.last() == Some(&0x66)) { 65536.0 } else { 1.0 }
                } else { 0.0 };
                s.push_str("\"rect\","); jnum(s, sw / 2.0); s.push(','); jnum(s, sw / 2.0); s.push(',');
                jnum(s, crate::office::ooxml::xmlss::jmax(0.0, w - sw)); s.push(','); jnum(s, crate::office::ooxml::xmlss::jmax(0.0, h - sw)); s.push(','); jnum(s, crate::office::ooxml::xmlss::jmin(w, h) * arc);
            }
            s.push_str("],\"fc\":"); jstr_opt(s, fc);
            s.push_str(",\"sc\":"); jstr_opt(s, sc);
            s.push_str(",\"sw\":"); jnum(s, sw);
            if let Some(op) = truthy(oa(d, fill_el, "opacity")) {
                s.push_str(",\"op\":"); jnum(s, crate::office::odf::ods::parse_float(&String::from_utf16_lossy(op)) / if op.last() == Some(&0x66) { 65536.0 } else { 1.0 });
            }
        }
        if let Some(tb) = tbx {
            let ins = truthy(attr(d, tb, "inset")).map_or_else(|| u("7.2pt,3.6pt,7.2pt,3.6pt"), |x| x.to_vec());
            let parts: Vec<&[u16]> = ins.split(|&c| c == 0x2C).collect();
            let iv = |i: usize, dflt: &str| { let dv = u(dflt); let v = parts.get(i).copied().filter(|x| !x.is_empty()).unwrap_or(&dv); vml_len(Some(v)).or_else(|| vml_len(Some(&dv))) };
            s.push_str(",\"tbx\":["); jopt(s, iv(1, "3.6pt")); s.push(','); jopt(s, iv(2, "7.2pt")); s.push(','); jopt(s, iv(3, "3.6pt")); s.push(','); jopt(s, iv(0, "7.2pt"));
            let stl = String::from_utf16_lossy(attr(d, tb, "style").unwrap_or(&[]));
            let vert = stl.match_indices("layout-flow:").any(|(i, m)| stl[i + m.len()..].trim_start_matches(|c: char| crate::base::jsutil::js_ws(c)).starts_with("vertical"));
            s.push(','); s.push_str(if vert { "true" } else { "false" }); s.push(']');
        }
    }
    s.push('}');
}
/// w:pict・w:object → [{k: 子の番号, f: 浮動の置き方 (null なら文字の中), n: [節…]}…] (節は文書の順、p は親の節の番号、k は親の要素の子の番号)
pub(crate) fn vml_json(s: &mut String, d: &Doc, c: usize) {
    s.push('[');
    let mut first = true;
    for (k, e) in kids(d, Some(c), None).into_iter().enumerate() {
        if !VML_TOP.iter().any(|n| eq(&d.els[e].local, n)) { continue; }
        if !first { s.push(','); }
        first = false;
        let mut st = VStyle::parse(attr(d, e, "style"));
        s.push_str("{\"k\":"); json_num(s, k as f64); s.push_str(",\"n\":[");
        let mut todo: Vec<(usize, i64, VStyle, usize, (f64, f64))> = Vec::new();
        vml_node(s, d, e, &mut st, -1, k, None, &mut todo, 0);
        let mut n: i64 = 1;
        while let Some((ce, p, mut cst, ck, pos)) = todo.pop() {
            s.push(',');
            let idx = n; n += 1;
            vml_node(s, d, ce, &mut cst, p, ck, Some(pos), &mut todo, idx);
        }
        s.push_str("],\"f\":");
        let hrel = st.get("mso-position-horizontal-relative");
        if st.get("position").is_some_and(|v| eq(v, "absolute")) && !(hrel.is_some_and(|v| eq(v, "char")) && truthy(st.get("mso-position-vertical-relative")).is_none()) {
            let rel = |v: Option<&[u16]>, dflt: &str| -> String {
                let m = [("page", "page"), ("margin", "margin"), ("char", "character"), ("line", "line"), ("left-margin-area", "leftMargin"), ("right-margin-area", "rightMargin"), ("top-margin-area", "topMargin"), ("bottom-margin-area", "bottomMargin")];
                v.and_then(|v| m.iter().find(|x| eq(v, x.0)).map(|x| x.1.to_string())).unwrap_or_else(|| dflt.to_string())
            };
            let wrap = desc_first(d, e, "wrap");
            let wt = wrap.and_then(|w| attr(d, w, "type"));
            let al = |k: &str| st.t(k).filter(|v| !eq(v, "absolute"));
            let off = |a: &str, b: &str| vml_len(Some(st.t(a).or(st.t(b)).unwrap_or(&[0x30])));
            let (alh, alv) = (al("mso-position-horizontal"), al("mso-position-vertical"));
            s.push_str("{\"rH\":"); json_str(s, &u(&rel(st.get("mso-position-horizontal-relative"), "column")));
            s.push_str(",\"offH\":"); if alh.is_some() { s.push_str("null"); } else { jopt(s, off("margin-left", "left")); }
            s.push_str(",\"alH\":"); opt_str(s, alh);
            s.push_str(",\"rV\":"); json_str(s, &u(&rel(st.get("mso-position-vertical-relative"), "paragraph")));
            s.push_str(",\"offV\":"); if alv.is_some() { s.push_str("null"); } else { jopt(s, off("margin-top", "top")); }
            s.push_str(",\"alV\":"); opt_str(s, alv);
            s.push_str(",\"wrap\":");
            s.push_str(match wt { Some(t) if eq(t, "topAndBottom") => "\"topBottom\"", Some(t) if eq(t, "square") || eq(t, "tight") || eq(t, "through") => "\"square\"", _ => "\"none\"" });
            let z = st.get("z-index").map_or(f64::NAN, crate::base::xml::js_number);
            s.push_str(",\"behind\":"); s.push_str(if z < 0.0 { "true" } else { "false" });
            s.push_str(",\"dist\":{\"l\":0,\"r\":0,\"t\":0,\"b\":0}}");
        } else { s.push_str("null"); }
        s.push('}');
    }
    s.push(']');
}
fn prop_json(s: &mut String, d: &Doc, e: usize, kind: u32) {   // 要素 e を kind (0 段落の性質・1 文字の性質・2 罫線・3 網掛け・4〜6 表・セル・行の性質・7 節・8〜11 ランの中身・アンカー・VML・段落の中身) に応じた JSON にする
    match kind {
        0 => ppr_ops(s, d, e),
        1 => rpr_ops(s, d, e),
        2 => border_json(s, d, e),
        3 => shd_json(s, d, e),
        4 => tblpr_json(s, d, e),
        5 => tcpr_json(s, d, e),
        6 => trpr_json(s, d, e),
        7 => sect_json(s, d, e),
        8 => run_items(s, d, e),
        9 => anchor_json(s, d, e),
        10 => vml_json(s, d, e),
        11 => para_items(s, d, e),
        12 => drawing_json(s, d, e),
        13 => tbl_json(s, d, e),
        _ => blocks_json(s, d, e, kind == 15, e + 1),
    }
}

// ---- 【追加 0.11161】本文・セル・テキストボックス・ヘッダー・脚注などの入れ物の中の、段落 (w:p) と表 (w:tbl) の並び
//      (page-flow.ts の flatten と renderBlocks が、sdt・customXml・ins・AlternateContent の中をほどいていた所。0.11131 までの TypeScript は tests/unit/ref/docx-blocks-ts.ts) ----
/// 局所名だけで見る (JS の localName と同じ)。flat = true は flatten(el) (本文用: moveTo も開く)、false は renderBlocks(子の並び) の開き方
/// (上の階では sdt・customXml・AlternateContent・ins だけを開く)。番号は off を引いた文書の順 (入れ物の子孫の何番目か、または部品の何番目か)
fn blocks_json(s: &mut String, d: &Doc, e: usize, flat: bool, off: usize) {
    let is = |x: usize, n: &str| eq(&d.els[x].local, n);
    let mut out: Vec<usize> = Vec::new();
    // 自前の積み上げで (入れ子が深くても呼び出しを重ねない)
    let mut st: Vec<(Vec<usize>, usize)> = Vec::new();
    let flatten = |st: &mut Vec<(Vec<usize>, usize)>, out: &mut Vec<usize>, root: Option<usize>| {
        st.push((kids(d, root, None), 0));
        while let Some(f) = st.last_mut() {
            if f.1 >= f.0.len() { st.pop(); continue; }
            let c = f.0[f.1]; f.1 += 1;
            if is(c, "p") || is(c, "tbl") { out.push(c); }
            else if is(c, "sdt") { let k = kid(d, Some(c), "sdtContent"); st.push((kids(d, k, None), 0)); }
            else if is(c, "customXml") || is(c, "ins") || is(c, "moveTo") { st.push((kids(d, Some(c), None), 0)); }
            else if is(c, "AlternateContent") { let k = choice(d, c).or_else(|| kid(d, Some(c), "Fallback")); st.push((kids(d, k, None), 0)); }
        }
    };
    if flat { flatten(&mut st, &mut out, Some(e)); }
    else {
        for n in kids(d, Some(e), None) {
            if is(n, "p") || is(n, "tbl") { out.push(n); }
            else if is(n, "sdt") { let k = kid(d, Some(n), "sdtContent"); flatten(&mut st, &mut out, k); }
            else if is(n, "AlternateContent") { let k = choice(d, n).or_else(|| kid(d, Some(n), "Fallback")); flatten(&mut st, &mut out, k); }
            else if is(n, "customXml") || is(n, "ins") || is(n, "moveTo") { flatten(&mut st, &mut out, Some(n)); }   // 【変更 0.14171】移動先 (moveTo) はセル・ヘッダーの中でも開く
        }
    }
    s.push('[');
    for (i, x) in out.iter().enumerate() { if i > 0 { s.push(','); } json_num(s, (x - off) as f64); }
    s.push(']');
}

/// 書式の要素 1 つを読む。tp・tn は elTree の字、kind: 0 = 段落の書式 (ops)、1 = 文字の書式 (ops)、2 = 罫線、3 = 網掛けの色 (文字か null)、
/// 【追加 0.10784】4 = 表の設定 w:tblPr、5 = セルの設定 w:tcPr、6 = 行の設定 w:trPr、7 = セクションの設定 w:sectPr、【追加 0.10831】8 = ランの中身 w:r、【追加 0.10832】9 = 図の置き方 wp:inline・wp:anchor、10 = VML、11〜13 は下、14・15 = 本文の並び
#[unsafe(no_mangle)]
pub unsafe extern "C" fn docx_prop(tp: *const u16, tn: usize, kind: u32) -> i32 { unsafe {
    let (d, tops) = tree_doc(slice(tp, tn));
    let Some(Some(e)) = tops.first().copied() else { return -1 };
    let mut s = String::new();
    prop_json(&mut s, &d, e, kind);
    set_result(s.into_bytes());
    0
}}

/// 【追加 0.11031】11 = 段落 w:p の中の並び (para_items)、【追加 0.11034】12 = 図 w:drawing (drawing_json)、【追加 0.11035】13 = 表 w:tbl (tbl_json)
/// 【追加 0.10781】部品 1 つの書式の要素をまとめて読む (要素ごとに部品を呼ぶと遅いので)。tp・tn は部品の XML の文字。
/// 結果は {"n": 要素の数, "e": [[要素の番号 (文書の順), 種類, 読んだもの]…]}。種類は docx_prop と同じ (w:pPr・w:rPr・w:shd と、
/// pBdr・tblBorders・tcBorders の子の罫線)。JS は DOM の要素を同じ順にたどって当てる (数が違えば当てずに 1 つずつ読む)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn docx_props(tp: *const u16, tn: usize) -> i32 { unsafe {
    let d = crate::base::xml::parse(slice(tp, tn));
    // 根から文書の順 (DOM の順) にたどる
    let mut order = Vec::new();
    let mut st: Vec<usize> = d.root.into_iter().collect();
    while let Some(e) = st.pop() {
        order.push(e);
        for c in d.els[e].kids.iter().rev() { if let crate::base::xml::Child::E(k) = c { st.push(*k); } }
    }
    let mut s = String::from("{\"n\":");
    json_num(&mut s, order.len() as f64);
    s.push_str(",\"e\":[");
    let mut n = 0;
    for (ord, &e) in order.iter().enumerate() {
        let ln = &d.els[e].local;
        let kind = if eq(ln, "pPr") { 0 } else if eq(ln, "rPr") { 1 } else if eq(ln, "shd") { 3 }
            else if eq(ln, "tblPr") { 4 } else if eq(ln, "tcPr") { 5 } else if eq(ln, "trPr") { 6 } else if eq(ln, "sectPr") { 7 } else if eq(ln, "r") && d.els[e].ns.is_some_and(|n| d.nss[n] == u("http://schemas.openxmlformats.org/wordprocessingml/2006/main")) { 8 }
            else if (eq(ln, "anchor") || eq(ln, "inline")) && d.els[e].ns.is_some_and(|n| d.nss[n] == u("http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing")) { 9 }
            else if (eq(ln, "pict") || eq(ln, "object")) && d.els[e].ns.is_some_and(|n| d.nss[n] == u("http://schemas.openxmlformats.org/wordprocessingml/2006/main")) { 10 }
            else if eq(ln, "drawing") && d.els[e].ns.is_some_and(|n| d.nss[n] == u("http://schemas.openxmlformats.org/wordprocessingml/2006/main")) { 12 }
            else if eq(ln, "p") && d.els[e].ns.is_some_and(|n| d.nss[n] == u("http://schemas.openxmlformats.org/wordprocessingml/2006/main")) { 11 }
            else if d.els[e].parent.is_some_and(|p| { let pl = &d.els[p].local; eq(pl, "pBdr") || eq(pl, "tblBorders") || eq(pl, "tcBorders") }) { 2 }
            else if eq(ln, "body") { 15 }
            else if eq(ln, "tc") || eq(ln, "txbxContent") || eq(ln, "hdr") || eq(ln, "ftr") || eq(ln, "footnote") || eq(ln, "endnote") { 14 }
            else { continue };
        if n > 0 { s.push(','); }
        n += 1;
        s.push('['); json_num(&mut s, ord as f64); s.push(','); json_num(&mut s, kind as f64); s.push(',');
        if kind >= 14 { blocks_json(&mut s, &d, e, kind == 15, d.root.unwrap_or(0)); } else { prop_json(&mut s, &d, e, kind); }
        s.push(']');
    }
    s.push_str("]}");
    set_result(s.into_bytes());
    0
}}

// ---- 【追加 0.10782】番号の書式と記号の書体の文字 (docx.ts の fmtListNum・kanjiNum・roman・letters・mapSymbol から移した。
//      0.10781 までの TypeScript は tests/unit/ref/docx-numfmt-ts.ts。.doc の箇条書きでも使う) ----
use crate::base::jsutil::js_num_push;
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
fn num_s(n: f64) -> S { let mut s = String::new(); js_num_push(&mut s, n); u(&s) }   // 数を JS の String(数) と同じ文字に
/// 文字の並びの n 番目 (JS の str[i]。整数で範囲の中でなければ無し)
fn char_at(t: &str, i: f64) -> Option<u16> {
    let v: Vec<u16> = t.encode_utf16().collect();
    if i >= 0.0 && i.fract() == 0.0 && i < v.len() as f64 { Some(v[i as usize]) } else { None }
}
fn or_empty(c: Option<u16>) -> S { c.map_or_default(|c| vec![c]) }   // 字があればその 1 字、無ければ空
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
fn letters(n: f64) -> S {   // 1 始まりの番号を a・b・…・aa の字にする
    if n <= 0.0 || n.is_nan() { return Vec::new(); }
    let n = n.min(780.0);
    let ch = from_char_code(65.0 + (n - 1.0) % 26.0);
    let k = ((n - 1.0) / 26.0).floor() + 1.0;
    vec![ch; if k > 0.0 { k as usize } else { 0 }]
}
fn lower(s: S) -> S { String::from_utf16_lossy(&s).to_lowercase().encode_utf16().collect() }   // 小文字にする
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
        // 【追加 0.14381】ST_NumberFormat (17.18.59) のうち、数字のまま出していたもの
        "numberInDash" => { let mut o = u("- "); o.extend(num_s(n)); o.extend(u(" -")); o }
        "hex" => if n >= 0.0 && n.fract() == 0.0 && n <= 4294967295.0 { u(&format!("{:X}", n as u32)) } else { num_s(n) },
        "chicago" => if n >= 1.0 && n.fract() == 0.0 { vec![or_empty(char_at("*†‡§", (n - 1.0) % 4.0))[0]; (((n - 1.0) / 4.0).floor() as usize + 1).min(30)] } else { num_s(n) },
        "ideographEnclosedCircle" => if (1.0..=10.0).contains(&n) && n.fract() == 0.0 { vec![from_char_code(12928.0 + n - 1.0)] } else { num_s(n) },
        "ganada" => idx("가나다라마바사아자차카타파하", 14.0),
        "chosung" => idx("ㄱㄴㄷㄹㅁㅂㅅㅇㅈㅊㅋㅌㅍㅎ", 14.0),
        "decimalEnclosedCircle" | "decimalEnclosedCircleChinese" => {
            if (1.0..=20.0).contains(&n) { vec![from_char_code(9312.0 + n - 1.0)] }
            else if (21.0..=35.0).contains(&n) { vec![from_char_code(12881.0 + n - 21.0)] }
            else if (36.0..=50.0).contains(&n) { vec![from_char_code(12977.0 + n - 36.0)] }
            else { num_s(n) }
        }
        "decimalEnclosedFullstop" => if (1.0..=20.0).contains(&n) { vec![from_char_code(9352.0 + n - 1.0)] } else { cat(num_s(n), ".") },
        "decimalEnclosedParen" => if (1.0..=20.0).contains(&n) { vec![from_char_code(9332.0 + n - 1.0)] } else { cat(cat(u("("), "").into_iter().chain(num_s(n)).collect(), ")") },
        "aiueo" => idx(AIUEO_H, 46.0),
        "aiueoFullWidth" => idx(AIUEO, 46.0),
        "iroha" => idx(IROHA_H, 47.0),
        "irohaFullWidth" => idx(IROHA, 47.0),
        "ideographTraditional" => idx("甲乙丙丁戊己庚辛壬癸", 10.0),
        "ideographZodiac" | "ideographZodiacTraditional" => idx("子丑寅卯辰巳午未申酉戌亥", 12.0),
        "japaneseCounting" | "chineseCounting" | "chineseCountingThousand" | "taiwaneseCounting" | "taiwaneseCountingThousand"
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
    let c = if (61440.0..=61695.0).contains(&code) { code - 61440.0 } else { code };
    let find = |t: &[(u32, &str)]| -> Option<S> { if c >= 0.0 && c.fract() == 0.0 { t.iter().find(|x| x.0 as f64 == c).map(|x| u(x.1)) } else { None } };
    if fname.contains("wingdings") { return find(&SYM_WINGDINGS).unwrap_or_else(|| u("•")); }
    if fname.contains("symbol") {
        if let Some(v) = find(&SYM_SYMBOL) { return v; }
        if (65.0..=90.0).contains(&c) { return or_empty(char_at(GREEK, c - 65.0)); }
        if (97.0..=122.0).contains(&c) { return lower(or_empty(char_at(GREEK, c - 97.0))); }
        return if (32.0..127.0).contains(&c) { vec![from_char_code(c)] } else { u("•") };
    }
    if (61440.0..=61695.0).contains(&code) { u("•") } else { vec![from_char_code(code)] }
}
/// kind 0: fmtListNum(n, 文字)、1: mapSymbol(文字 [書体], n)、2: roman(n)。結果は UTF-16 の字 (JS が文字にする)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn docx_numfmt(kind: u32, n: f64, tp: *const u16, tn: usize) -> i32 { unsafe {
    let t = slice(tp, tn);
    let r = match kind { 0 => fmt_list_num(n, t), 1 => map_symbol(t, n), _ => roman(n) };
    set_result(r.iter().flat_map(|c| c.to_le_bytes()).collect());
    0
}}

// ---- 【追加 0.10783】スタイル (styles.xml) と番号の定義 (numbering.xml) の読み (docx.ts の parseStyles・chain・parseNumbering・readLvl・
//      ilvlOf から移した。0.10782 までの TypeScript は tests/unit/ref/docx-defs-ts.ts) ----
fn ops_or_null(s: &mut String, d: &Doc, e: Option<usize>, p: bool) { match e { None => s.push_str("null"), Some(e) => if p { ppr_ops(s, d, e) } else { rpr_ops(s, d, e) } } }
/// 【追加 0.10784】表のスタイルの tblPr・tcPr を書く。kind は prop_json の 4 = w:tblPr、5 = w:tcPr
/// (要素が無ければ null)
fn tbl_or_null(s: &mut String, d: &Doc, e: Option<usize>, kind: u32) { match e { None => s.push_str("null"), Some(e) => prop_json(s, d, e, kind) } }
fn nth_of(d: &Doc, el: usize, name: &str, k: usize) -> usize { kids(d, Some(el), Some(name)).iter().position(|&x| x == k).unwrap_or(0) }   // 親 el の子のうち名前 name のものの中で、k が何番目か
fn lvl_json(s: &mut String, d: &Doc, l: usize) {   // 番号付けの 1 つの水準 (開始・書式・文・字下げなど) を JSON にする
    let c = |n: &str| kid(d, Some(l), n);
    let a = |n: &str| c(n).and_then(|e| attr(d, e, "val"));
    s.push_str("{\"start\":"); json_num(s, num_or(a("start"), 1.0));
    s.push_str(",\"fmt\":"); json_str(s, &truthy(a("numFmt")).map_or_else(|| u("decimal"), |x| x.to_vec()));
    s.push_str(",\"text\":"); json_str(s, if c("lvlText").is_some() { a("lvlText").unwrap_or(&[]) } else { &[] });
    s.push_str(",\"suff\":"); json_str(s, &truthy(a("suff")).map_or_else(|| u("tab"), |x| x.to_vec()));
    s.push_str(",\"restart\":"); match c("lvlRestart") { Some(_) => match onum(a("lvlRestart")) { Some(v) => json_num(s, v), None => s.push_str("null") }, None => s.push_str("null") }
    s.push_str(",\"isLgl\":"); s.push_str(if c("isLgl").is_some_and(|e| on_off(d, e)) { "true" } else { "false" });
    s.push_str(",\"jc\":"); opt_str(s, a("lvlJc"));
    s.push_str(",\"pPr\":"); ops_or_null(s, d, c("pPr"), true);
    s.push_str(",\"rPr\":"); ops_or_null(s, d, c("rPr"), false);
    s.push('}');
}
/// styles・numbering の文字 (無ければ has_s・has_n が 0) を読む。styles が根から壊れていれば -3、numbering なら -2。結果は JSON
/// {"dd": docDefaults があるか, "defR", "defP": 重ね方の並びか null, "styles": [[styleId, type, basedOn, name, 番号 (style の子の何番目か), pPr, rPr, tblPr, tcPr,
///   [[tblStylePr の type, 何番目か, pPr, rPr]…]]…] (styleId の無いものも入れない), "chains": {styleId: [styles の番号…] (継承の元から)}, "defPara", "defTable",
///   "abs": [[abstractNumId, numStyleLink, [[階層, 段]…]]…], "nums": [[numId, abstractNumId, [[階層, startOverride, 段か null]…]]…]}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn docx_defs(sp: *const u16, sn: usize, has_s: u32, np: *const u16, nn: usize, has_n: u32) -> i32 { unsafe {
    let mut s = String::from("{");
    if has_s != 0 {
        let d = crate::base::xml::parse(slice(sp, sn));
        if crate::office::ooxml::package::root_ok(&d).is_none() { return -3; }   // 【追加 0.10784】根から壊れた styles.xml (0.10783 までは parseXml が投げた)
        let root = d.root;
        let dd = crate::office::ooxml::package::first(&d, "docDefaults");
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
            s.push(','); tbl_or_null(&mut s, &d, kid(&d, Some(st), "tblPr"), 4);
            s.push(','); tbl_or_null(&mut s, &d, kid(&d, Some(st), "tcPr"), 5);
            s.push_str(",[");
            for (j, c) in kids(&d, Some(st), Some("tblStylePr")).into_iter().enumerate() {
                if j > 0 { s.push(','); }
                s.push('['); json_str(&mut s, attr(&d, c, "type").unwrap_or(&[])); s.push(','); json_num(&mut s, nth_of(&d, st, "tblStylePr", c) as f64);
                s.push(','); ops_or_null(&mut s, &d, kid(&d, Some(c), "pPr"), true);
                s.push(','); ops_or_null(&mut s, &d, kid(&d, Some(c), "rPr"), false);
                s.push(','); tbl_or_null(&mut s, &d, kid(&d, Some(c), "tblPr"), 4);
                s.push(','); tbl_or_null(&mut s, &d, kid(&d, Some(c), "tcPr"), 5);
                s.push(']');
            }
            s.push_str("]]");
            ids.push((id.to_vec(), based.map(|x| x.to_vec())));
            let def = xsd_on(attr(&d, st, "default"));
            if def && ty.is_some_and(|t| eq(t, "paragraph")) { def_para = Some(id.to_vec()); }
            if def && ty.is_some_and(|t| eq(t, "table")) { def_table = Some(id.to_vec()); }
        }
        s.push_str("],\"chains\":{");
        // chain: 同じ styleId は後のものが効く (Map.set)。継承は元から順、循環と 32 段で止める
        // 【変更 0.14101】後ろのものの番号は表で引く (スタイルが数万ある文書で、1 つずつ後ろから探すと 2 乗になった)
        let lasts: std::collections::HashMap<&[u16], usize> = ids.iter().enumerate().map(|(i, x)| (&x.0[..], i)).collect();
        let last = |id: &[u16]| lasts.get(id).copied();
        let mut n_done = 0usize;
        for (i, (id, _)) in ids.iter().enumerate() {
            if last(id) != Some(i) { continue; }
            n_done += 1;
            if n_done > 1 { s.push(','); }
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
        let d = crate::base::xml::parse(slice(np, nn));
        if crate::office::ooxml::package::root_ok(&d).is_none() { return -2; }   // 根から壊れた numbering.xml (parseXml が投げたもの)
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
}}

// ---- 【追加 0.11131】表のセルの条件付き書式の当たり (page-flow.ts の renderTable が行・列の番号から調べていた所。
//      0.11101 までの TypeScript は tests/unit/ref/docx-conds-ts.ts) ----
/// セルごと (行の番号 ri・開始列 g・列の数 span・結合した行数 rs の 4 つ組) に、当たる条件の印を u16 で返す (RESULT)。
/// 印の bit: 0 band1Vert・1 band2Vert・2 band1Horz・3 band2Horz・4 firstCol・5 lastCol・6 firstRow・7 lastRow・8 nwCell・9 neCell・10 swCell・11 seCell
/// (小さい bit から順に重ねる。wholeTable は常に先頭)、12 表の上端の行・13 下端に届く・14 左端の列・15 右端に届く (罫線の外側か内側かを選ぶ)。
/// look の bit: 1 firstRow・2 lastRow・4 firstCol・8 lastCol・16 noH・32 noV
#[unsafe(no_mangle)]
pub unsafe extern "C" fn docx_tbl_conds(p: *const f64, n: usize, look: u32, row_band: f64, col_band: f64, g_end: f64, n_rows: f64) -> i32 { unsafe {
    let a = if n == 0 { &[][..] } else { std::slice::from_raw_parts(p, n * 4) };
    let (fr, lr, fc, lc, no_h, no_v) = (look & 1 != 0, look & 2 != 0, look & 4 != 0, look & 8 != 0, look & 16 != 0, look & 32 != 0);
    let mut out: Vec<u8> = Vec::with_capacity(n * 2);
    for c in a.chunks(4) {
        let (ri, g, span, rs) = (c[0], c[1], c[2], c[3]);
        let last_ri = ri + rs - 1.0;
        let body_ri = ri - if fr { 1.0 } else { 0.0 };
        let body_g = g - if fc { 1.0 } else { 0.0 };
        let mut m: u16 = 0;
        if !no_v && body_g >= 0.0 { m |= if (body_g / col_band).floor() % 2.0 == 0.0 { 1 } else { 2 }; }
        if !no_h && body_ri >= 0.0 { m |= if (body_ri / row_band).floor() % 2.0 == 0.0 { 4 } else { 8 }; }
        let is_fc = fc && g == 0.0;
        let is_lc = lc && g + span >= g_end;
        let is_fr = fr && ri == 0.0;
        let is_lr = lr && last_ri == n_rows - 1.0;
        if is_fc { m |= 16; }
        if is_lc { m |= 32; }
        if is_fr { m |= 64; }
        if is_lr { m |= 128; }
        if is_fr && is_fc { m |= 256; }
        if is_fr && is_lc { m |= 512; }
        if is_lr && is_fc { m |= 1024; }
        if is_lr && is_lc { m |= 2048; }
        if ri == 0.0 { m |= 4096; }
        if last_ri == n_rows - 1.0 { m |= 8192; }
        if g == 0.0 { m |= 16384; }
        if g + span >= g_end { m |= 32768; }
        out.extend_from_slice(&m.to_le_bytes());
    }
    set_result(out);
    0
}}
