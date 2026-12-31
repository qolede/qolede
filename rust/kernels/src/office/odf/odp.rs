// 【追加 0.9913】OpenDocument のプレゼンテーション・図形描画・画像文書 (.odp・.otp・.fodp・.odg・.fodg・.odi) の読み
// (src/office-core/odf/odp.ts の readOdp から移した。0.9912 までの TypeScript は tests/unit/ref/odp-ts.ts)。
// content.xml・styles.xml・meta.xml を xml.rs で読み、スタイルの継承 (図形・プレゼンテーション・段落・文字)・グラデーション・
// 用紙の大きさ・スライドの背景・マスターページの飾り・図形 (枠・四角・楕円・線・折れ線・パス・まとまり・表) と、その中の段落と
// 箇条書きを JSON にする。書式の読みは odt.rs と分け合う。画像・グラフ・数式の枠は、JS が取り出すための手がかり
// (画像の参照・base64 の文字・その要素の番号、draw:object の元の文字の範囲と名前空間の宣言と、content・styles のどちらか) を返す。
// 0.9912 までと同じ結果にするため、JS の振る舞い (正規表現の読み方、Number・parseFloat、' '.repeat の負の数の RangeError、
// 番号の印が undefined のときの文字) も写した。入れ子は ODT_DEPTH (64) まで、段落の中はくり返しでたどる (部品のスタックは 64 KB)。
use crate::base::jsnum::js_number;
use crate::base::jsutil::{js_num_str, js_ws};
use crate::office::odf::odt::{add_props, apply_text, attr_num, base_run, chp_json, collect_styles, hidden_field, hidden_para, level_number, list_level, or0, table_parts, transform, Ws, pap_of, spaces, tro, us, Chp, Er, ListLevel, Props, R, St, S};
use crate::office::odf::ods::{append_doc, attrs_into, bad_root, jstr, kid, kids, kids_n, kind_of_mime, len_px, lname, meta_json, ns_decls, oas, parse_float, rget, slice, Rec};
use crate::set_result;
use crate::base::xml::{eq, json_num, json_str, parse, Child, Doc};
use crate::office::ooxml::xmlss::{hex6, jmax, jmin};
use std::collections::HashMap;

/// 数 (NaN・±Infinity は JSON に書けないので、印の文字にして JS が戻す)
fn jn(s: &mut String, v: f64) {
    if v.is_nan() { s.push_str("\"\\u0000NaN\""); } else if v == f64::INFINITY { s.push_str("\"\\u0000Inf\""); } else if v == f64::NEG_INFINITY { s.push_str("\"\\u0000-Inf\""); } else { json_num(s, v); }
}
/// ODF の長さ → px (読めなければ 0。JS の odfLenPx(s) || 0)
fn px(s: Option<&str>) -> f64 { or0(len_px(s)) }
fn rset(r: &mut Rec, k: &str, v: &str) { match r.iter_mut().find(|x| x.0 == k) { Some(x) => x.1 = v.to_string(), None => r.push((k.to_string(), v.to_string())) } }   // 記録 r のキー k に値 v を入れる (あれば替える)
fn merge_rec(a: &mut Rec, b: &Rec) { for (k, v) in b { rset(a, k, v); } }   // 記録 b のキーを a に上書きする
/// Object.assign を書式の分かれごとに
fn merge(a: &mut Props, b: &Props) {
    merge_rec(&mut a.para, &b.para); merge_rec(&mut a.text, &b.text); merge_rec(&mut a.cell, &b.cell); merge_rec(&mut a.table, &b.table);
    merge_rec(&mut a.col, &b.col); merge_rec(&mut a.row, &b.row); merge_rec(&mut a.graphic, &b.graphic); merge_rec(&mut a.style, &b.style);
}
fn tr(v: &Option<String>) -> Option<&str> { v.as_deref().filter(|s| !s.is_empty()) }   // 文字があり空でなければ &str にする
fn wsu(c: u16) -> bool { char::from_u32(c as u32).is_some_and(js_ws) }   // 空白の文字か (JS の空白の判定と同じ)

/// /^\s*(-?[\d.]+(?:[eE][+-]?\d+)?)\s*(deg|grad|rad)?\s*$/ で読むグラデーションの角度 (度)。legacy は ODF 1.2 以前 (単位なしは 1/10 度)
fn gradient_angle(raw: Option<&str>, legacy: bool) -> f64 {
    let u = us(raw.unwrap_or(""));
    let mut i = 0;
    while i < u.len() && wsu(u[i]) { i += 1; }
    let a = i;
    if i < u.len() && u[i] == 0x2D { i += 1; }
    let d0 = i;
    while i < u.len() && (u[i] == 0x2E || (0x30..=0x39).contains(&u[i])) { i += 1; }
    if i == d0 { return 0.0; }
    if i < u.len() && (u[i] == 0x65 || u[i] == 0x45) {
        let mut j = i + 1;
        if j < u.len() && (u[j] == 0x2B || u[j] == 0x2D) { j += 1; }
        let e0 = j;
        while j < u.len() && (0x30..=0x39).contains(&u[j]) { j += 1; }
        if j > e0 { i = j; }
    }
    let num: Vec<u8> = u[a..i].iter().map(|&c| c as u8).collect();
    while i < u.len() && wsu(u[i]) { i += 1; }
    let mut unit = "";
    for un in ["deg", "grad", "rad"] { if u.len() >= i + un.len() && eq(&u[i..i + un.len()], un) { unit = un; i += un.len(); break; } }
    while i < u.len() && wsu(u[i]) { i += 1; }
    if i != u.len() { return 0.0; }
    let v = js_number(&num);
    if !v.is_finite() { return 0.0; }
    match unit { "deg" => v, "grad" => v * 0.9, "rad" => v * 180.0 / std::f64::consts::PI, _ => if legacy { v / 10.0 } else { v } }
}
/// 不透明度 (百分率か 0〜1) を 16 進の 2 桁に。指定が無いか、すべて不透明なら None
fn opacity_hex(v: Option<&str>) -> Option<String> {
    let v = v?.trim();
    let n = match v.strip_suffix('%') { Some(p) => p.trim().parse::<f64>().ok()? / 100.0, None => v.parse::<f64>().ok()? };
    (n.is_finite() && n < 1.0).then(|| format!("{:02X}", (n.max(0.0) * 255.0).round() as u8))
}
/// 角度の値 (単位は deg・grad・rad。無ければ度)
fn angle_deg(v: Option<&str>) -> f64 {
    let Some(v) = v else { return 0.0 };
    let v = v.trim();
    let (n, k) = if let Some(n) = v.strip_suffix("grad") { (n, 0.9) } else if let Some(n) = v.strip_suffix("rad") { (n, 180.0 / std::f64::consts::PI) } else { (v.strip_suffix("deg").unwrap_or(v), 1.0) };
    n.trim().parse::<f64>().ok().filter(|x| x.is_finite()).map_or(0.0, |x| x * k)
}
/// 楕円の一部の道筋 (角度は右が 0 度で反時計回り。始めと終わりが同じなら一周)
fn arc_path(part: &str, w: f64, h: f64, start: f64, end: f64) -> String {
    let (rx, ry) = (w / 2.0, h / 2.0);
    let mut sweep = (end - start).rem_euclid(360.0);
    if sweep == 0.0 { sweep = 360.0; }
    let at = |deg: f64| { let a = deg.to_radians(); let r = |v: f64| (v * 1000.0).round() / 1000.0; format!("{} {}", r(rx + rx * a.cos()), r(ry - ry * a.sin())) };
    // 一周は 1 本の弧で書けないので、半分ずつにする
    let arc = if sweep >= 360.0 { format!("A{rx} {ry} 0 0 0 {} A{rx} {ry} 0 0 0 {}", at(start + 180.0), at(start)) }
        else { format!("A{rx} {ry} 0 {} 0 {}", u8::from(sweep > 180.0), at(start + sweep)) };
    match part {
        "section" => format!("M{rx} {ry} L{} {arc} Z", at(start)),
        "cut" => format!("M{} {arc} Z", at(start)),
        _ => format!("M{} {arc}", at(start)),
    }
}
/// draw:transform (19.228) の並びを、書いた順に掛けた行列 [a, b, c, d, e, f] (x' = a x + c y + e、y' = b x + d y + f。長さは px)。
/// rotate の角はラジアンで、画面の上で反時計回り。skewX・skewY も掛ける (向きは rotate と同じく画面の座標と逆)
fn transform_matrix(s: &str) -> [f64; 6] {
    let mut m = [1.0, 0.0, 0.0, 1.0, 0.0, 0.0];
    let mut rest = s;
    while let Some(open) = rest.find('(') {
        let Some(len) = rest[open..].find(')') else { break };
        let name = rest[..open].trim_matches(|c: char| !c.is_ascii_alphabetic());
        let args: Vec<&str> = rest[open + 1..open + len].split(|c: char| c == ',' || c.is_whitespace()).filter(|a| !a.is_empty()).collect();
        let num = |i: usize| -> Option<f64> { args.get(i).and_then(|a| a.parse::<f64>().ok()).filter(|v| v.is_finite()) };
        let len_of = |i: usize| -> f64 { args.get(i).map_or(0.0, |a| px(Some(a))) };
        let op = match name {
            "rotate" => num(0).map(|a| [a.cos(), -a.sin(), a.sin(), a.cos(), 0.0, 0.0]),
            "translate" => Some([1.0, 0.0, 0.0, 1.0, len_of(0), len_of(1)]),
            // 角度はラジアン。向きは rotate と同じく画面の座標と逆 (LibreOffice の描き方で確かめた)
            "skewX" => num(0).map(|a| [1.0, 0.0, -a.tan(), 1.0, 0.0, 0.0]),
            "skewY" => num(0).map(|a| [1.0, -a.tan(), 0.0, 1.0, 0.0, 0.0]),
            "scale" => num(0).map(|a| [a, 0.0, 0.0, num(1).unwrap_or(a), 0.0, 0.0]),
            // matrix の e・f は長さ (単位が付く)
            "matrix" => match (num(0), num(1), num(2), num(3)) { (Some(a), Some(b), Some(c), Some(d)) => Some([a, b, c, d, len_of(4), len_of(5)]), _ => None },
            _ => None,
        };
        if let Some(o) = op {
            m = [o[0] * m[0] + o[2] * m[1], o[1] * m[0] + o[3] * m[1], o[0] * m[2] + o[2] * m[3], o[1] * m[2] + o[3] * m[3],
                o[0] * m[4] + o[2] * m[5] + o[4], o[1] * m[4] + o[3] * m[5] + o[5]];
        }
        rest = &rest[open + len + 1..];
    }
    m
}
fn s16(x: &[u16]) -> String { String::from_utf16_lossy(x) }   // UTF-16 の列を文字列にする

struct Place { x: f64, y: f64, w: f64, h: f64, rot: f64, skew: f64 }   // 図形の置き場 (位置・大きさ・回転・傾き。skew は回した後の横の傾き、度)
struct Lim { shapes: f64, depth: usize }   // 図形の数と入れ子の深さの上限
struct Cx<'a> {   // スライドを読む作業の状態
    d: &'a Doc, st: St, off: usize, sroot: Option<usize>, croot: usize, lim: Lim,
    gradients: HashMap<String, usize>, g_cache: HashMap<String, Props>, text_cache: HashMap<String, Rec>,
    chps: Vec<Chp>, list: Vec<String>, shape_count: f64, cut: bool, masters: HashMap<usize, Vec<usize>>, hidden_layers: Vec<String>,
    page_no: f64, decl: [String; 3],   // 今のスライドの番号と、フッター・ヘッダー・日付の宣言の文字 (欄に出す)
}
const PLACEHOLDER: [&str; 16] = ["title", "outline", "subtitle", "text", "notes", "date-time", "footer", "header", "page-number", "graphic", "object", "chart", "table", "orgchart", "page", "handout"];
/// 要素の中にページ番号などの欄があるか
fn has_field(d: &Doc, e: usize, depth: usize) -> bool {
    depth > 0 && kids(d, Some(e)).into_iter().any(|c| matches!(lname(d, c).as_str(), "page-number" | "footer" | "header" | "date-time") || has_field(d, c, depth - 1))
}
/// 要素の中の文字 (宣言の文字)
fn text_in(d: &Doc, e: usize) -> String {
    let mut o = Vec::new();
    for c in &d.els[e].kids { if let Child::T(t) = c { o.extend_from_slice(t); } }
    String::from_utf16_lossy(&o)
}
/// GEOM の表 ({} の上の名前 constructor・toString なども JS と同じ物になるよう、JS に名前を渡す)
fn geom(t: &str) -> String {
    let k = match t {
        "ellipse" | "ooxml-ellipse" | "circle" | "ooxml-flowChartConnector" => "ellipse",
        "round-rectangle" | "ooxml-roundRect" | "round-quadrat" => "roundrect",
        "isosceles-triangle" | "ooxml-triangle" => "triangle",
        "diamond" | "ooxml-diamond" | "ooxml-flowChartDecision" => "diamond",
        "constructor" | "toString" | "valueOf" | "hasOwnProperty" | "isPrototypeOf" | "propertyIsEnumerable" | "toLocaleString" | "__proto__"
        | "__defineGetter__" | "__defineSetter__" | "__lookupGetter__" | "__lookupSetter__" => return format!("\u{0}{t}"),
        _ => "box",
    };
    k.to_string()
}

impl<'a> Cx<'a> {
    /// draw:style-name と presentation:style-name (局所名が同じなので、名前空間 [無ければ接頭辞] で見分ける)
    fn style_attr(&self, el: usize, ns: &str) -> Option<String> {
        let d = self.d;
        for a in &d.els[el].attrs {
            let n = s16(&a.qname);
            if !(n == "style-name" || n.ends_with(":style-name")) || n.ends_with("text-style-name") { continue; }
            let uri = a.ns.map_or_default(|i| s16(&d.nss[i]));
            let hit = if !uri.is_empty() { uri.contains(&format!(":{ns}:")) } else { n.starts_with(if ns == "drawing" { "draw:" } else { "presentation:" }) };
            if hit { return Some(s16(&a.value)); }
        }
        None
    }
    /// スタイルの継承をたどり、元から順に書式を重ねる (箇条書きのスタイルの名前も)
    fn chain_props(&self, family: &str, name: &str) -> Props {
        let d = self.d;
        let mut out = Props::default();
        let fam = self.st.by_family.get(family);
        let mut chain: Vec<usize> = Vec::new();
        let mut seen: Vec<String> = Vec::new();
        let mut cur: Option<String> = Some(name.to_string());
        while let (Some(c), Some(f)) = (cur.clone().filter(|c| !c.is_empty()), fam) {
            if seen.contains(&c) || chain.len() >= 16 { break; }
            seen.push(c.clone());
            let Some(&s) = f.get(&c) else { break };
            chain.insert(0, s);
            cur = oas(d, Some(s), "parent-style-name");
        }
        for s in chain {
            add_props(d, &mut out, s);
            let ls = kid(d, Some(s), "list-style");
            if let Some(n) = tr(&oas(d, ls, "name")) { rset(&mut out.style, "list-style-name", n); }
            if let Some(n) = tr(&oas(d, Some(s), "list-style-name")) { rset(&mut out.style, "list-style-name", n); }
        }
        out
    }
    fn graphic_props(&mut self, el: usize) -> Props {   // 図形のスタイル (drawing と presentation の組) の属性を返す (結果は覚えておく)
        let g = self.style_attr(el, "drawing");
        let p = self.style_attr(el, "presentation");
        let key = format!("{}|{}", g.clone().unwrap_or_default(), p.clone().unwrap_or_default());
        if let Some(h) = self.g_cache.get(&key) { return h.clone(); }
        let mut out = Props::default();
        if let Some(&def) = self.st.defaults.get("graphic") { add_props(self.d, &mut out, def); }
        if let Some(p) = tr(&p) { let c = self.chain_props("presentation", p); merge(&mut out, &c); }
        if let Some(g) = tr(&g) { let c = self.chain_props("graphic", g); merge(&mut out, &c); }
        self.g_cache.insert(key, out.clone());
        out
    }
    fn para_style(&self, name: Option<&str>) -> Props { match name.filter(|n| !n.is_empty()) { Some(n) => self.chain_props("paragraph", n), None => Props::default() } }   // 段落スタイル name の書式 (継承をたどる。無ければ既定)
    fn text_style(&mut self, name: &str) -> Rec {   // 文字スタイル name の書式を返す (結果は覚えておく)
        if let Some(h) = self.text_cache.get(name) { return h.clone(); }
        let mut t = Rec::new();
        if let Some(&s) = self.st.by_family.get("text").and_then(|f| f.get(name)) { attrs_into(self.d, kid(self.d, Some(s), "text-properties"), &mut t); }
        self.text_cache.insert(name.into(), t.clone());
        t
    }
    fn legacy(&self, el: usize) -> bool {   // 要素 el が旧形式 (styles.xml 側) の中のものか
        let root = if el >= self.off { self.sroot } else { Some(self.croot) };
        let v = parse_float(&oas(self.d, root, "version").unwrap_or_default());
        !(v >= 1.3)
    }
    fn fill_of(&self, g: &Rec) -> String {   // 図形の書式 g から塗りの色を決める
        let f = rget(g, "fill");
        // draw:opacity (百分率) は、色の後ろに不透明度の 2 桁を足す (#RRGGBBAA)
        let alpha = opacity_hex(rget(g, "opacity"));
        let with_alpha = |mut c: Vec<u16>| -> Vec<u16> { if let Some(a) = &alpha { if c.len() == 7 { c.extend(a.encode_utf16()); } } c };
        let hx = |k: &str, def: &str| -> String { let mut s = String::new(); json_str(&mut s, &with_alpha(hex6(rget(g, k).map(us).as_deref()).unwrap_or_else(|| us(def)))); s };
        if f == Some("none") { return "{\"kind\":\"none\"}".into(); }
        if f == Some("gradient")
            && let Some(&gr) = self.gradients.get(rget(g, "fill-gradient-name").unwrap_or("")) {
                let d = self.d;
                let c = |k: &str, def: &str| -> String { let mut s = String::new(); json_str(&mut s, &with_alpha(hex6(oas(d, Some(gr), k).map(|v| us(&v)).as_deref()).unwrap_or_else(|| us(def)))); s };
                let mut s = format!("{{\"kind\":\"gradient\",\"from\":{},\"to\":{},\"angle\":", c("start-color", "#FFFFFF"), c("end-color", "#000000"));
                jn(&mut s, gradient_angle(oas(d, Some(gr), "angle").as_deref(), self.legacy(gr)));
                s.push('}');
                return s;
            }
        if f == Some("bitmap") { return format!("{{\"kind\":\"solid\",\"color\":{}}}", hx("fill-color", "#DDDDDD")); }
        if f == Some("solid") || f == Some("gradient") { return format!("{{\"kind\":\"solid\",\"color\":{}}}", hx("fill-color", "#729FCF")); }
        "{\"kind\":\"none\"}".into()
    }
    fn stroke_of(&self, g: &Rec) -> Option<String> {   // 図形の書式 g から線の色を決める (無ければ None)
        let s = tro(rget(g, "stroke"))?;
        if s == "none" { return None; }
        let mut o = String::from("{\"color\":");
        let mut color = hex6(rget(g, "stroke-color").map(us).as_deref()).unwrap_or_else(|| us("#000000"));
        // svg:stroke-opacity (百分率か 0〜1) は、色の後ろに不透明度の 2 桁を足す
        if let Some(a) = opacity_hex(rget(g, "stroke-opacity")) && color.len() == 7 { color.extend(a.encode_utf16()); }
        json_str(&mut o, &color);
        o.push_str(",\"width\":"); jn(&mut o, jmax(0.75, px(rget(g, "stroke-width"))));
        o.push_str(",\"dash\":"); o.push_str(if s == "dash" { "true" } else { "false" }); o.push('}');
        Some(o)
    }
    fn place_of(&self, el: usize) -> Place {   // 要素 el の位置と大きさ (Place) を読む
        let d = self.d;
        let at = |n: &str| px(oas(d, Some(el), n).as_deref());
        let mut x = at("x");
        let mut y = at("y");
        let mut w = at("width");
        let mut h = at("height");
        // 円・楕円は中心と半径 (svg:cx・svg:cy・svg:r・svg:rx・svg:ry) でも書ける
        if (w == 0.0 || h == 0.0) && oas(d, Some(el), "cx").is_some() {
            let r = at("r");
            let rx = if r != 0.0 { r } else { at("rx") };
            let ry = if r != 0.0 { r } else { at("ry") };
            x = at("cx") - rx; y = at("cy") - ry; w = rx * 2.0; h = ry * 2.0;
        }
        let (mut rot, mut skew) = (0.0, 0.0);
        if let Some(tf) = tr(&oas(d, Some(el), "transform")) {
            let m = transform_matrix(tf);
            (x, y) = (m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]);
            rot = m[1].atan2(m[0]) * 180.0 / std::f64::consts::PI;
            // 傾き (skewX・skewY) があれば、回転・横の傾き・拡大に分ける (CSS の rotate(rot) skewX(skew) と同じ形)
            let sx = m[0].hypot(m[1]);
            let dot = m[0] * m[2] + m[1] * m[3];
            let sy = if sx > 0.0 && dot.abs() > 1e-9 * sx.max(1.0) { (m[0] * m[3] - m[1] * m[2]) / sx } else { m[2].hypot(m[3]) };
            if sx > 0.0 && dot.abs() > 1e-9 * sx.max(1.0) && sy != 0.0 { skew = (dot / sx / sy).atan() * 180.0 / std::f64::consts::PI; }
            w *= sx; h *= sy.abs();
        }
        Place { x, y, w, h, rot, skew }
    }

    // ---- 文字の箱の段落 ----
    fn read_paras(&mut self, bx: usize, gp: &Props, tsn: Option<&str>) -> R<String> {   // 文字の箱の段落を JSON の並びに (図形・枠の書式を土台にする)
        let mut base = base_run();
        apply_text(&self.st, &mut base, &gp.text);
        let frame_p = self.para_style(tsn);
        apply_text(&self.st, &mut base, &frame_p.text);
        let mut pc = PC { base, gp_para: gp.para.clone(), frame_para: frame_p.para, list_style: rget(&gp.style, "list-style-name").filter(|s| !s.is_empty()).map(|s| s.to_string()), counters: HashMap::new(), out: String::from("["), n: 0 };
        for c in kids(self.d, Some(bx)) { self.block(&mut pc, c, None, 0)?; }
        pc.out.push(']');
        Ok(pc.out)
    }
    /// 段落・見出し 1 つ (箇条書きの中なら記号・番号の印も)。【変更 0.9913】再帰する block から分けた (1 段のスタックを小さくする)
    #[inline(never)]
    fn list_para(&mut self, pc: &mut PC, el: usize, list: Option<&(Option<String>, f64)>) -> R<()> {
        let d = self.d;
        let mut lv: Option<ListLevel> = None;
        let mut label: Option<S> = None;
        if let Some((style, level)) = list {
            lv = list_level(d, &self.st, style.as_deref(), *level);
            if let Some(l) = &lv {
                if l.kind == 1 { label = Some(l.bullet.clone()); }
                else if l.kind == 2 {
                    let c = pc.counters.entry(style.clone().unwrap_or_default()).or_default();
                    let i = *level as usize - 1;
                    if c.len() <= i { c.resize(i + 1, None); }
                    let cur = c[i].filter(|v| !v.is_nan()).unwrap_or(l.start - 1.0) + 1.0;
                    c[i] = Some(cur);
                    c.truncate(*level as usize);
                    let mut t = l.prefix.clone();
                    match level_number(cur, &l.fmt, l.sync) { Some(s) => t.extend(s), None => t.extend(us("undefined")) }
                    t.extend(l.suffix.iter().copied());
                    label = Some(t);
                }
            }
        }
        self.para(pc, el, lv.as_ref(), label)
    }
    fn block(&mut self, pc: &mut PC, el: usize, list: Option<(Option<String>, f64)>, depth: usize) -> R<()> {   // 段落・見出し・箇条書きを順に読む (list は箇条書きの様式と段の深さ)
        if depth > self.lim.depth { return Ok(()); }
        let d = self.d;
        let k = lname(d, el);
        if k == "p" || k == "h" { if hidden_para(d, el) { return Ok(()); } return self.list_para(pc, el, list.as_ref()); }
        if k == "list" {
            let style = tr(&oas(d, Some(el), "style-name")).map(|s| s.to_string())
                .or_else(|| list.as_ref().and_then(|l| l.0.clone()).filter(|s| !s.is_empty()))
                .or_else(|| pc.list_style.clone());
            let level = list.as_ref().map_or(1.0, |l| l.1 + 1.0);
            for item in kids(d, Some(el)) {
                let ik = lname(d, item);
                if ik != "list-item" && ik != "list-header" { continue; }
                // text:list-item の text:start-value でその番号から数え直す (19.874)
                if let Some(v) = oas(d, Some(item), "start-value").filter(|v| !v.is_empty()) {
                    let c = pc.counters.entry(style.clone().unwrap_or_default()).or_default();
                    let i = level as usize - 1;
                    if c.len() <= i { c.resize(i + 1, None); }
                    c[i] = Some(crate::office::odf::ods::nums(Some(&v), 1.0) - 1.0);
                }
                let mut first = true;
                for c in kids(d, Some(item)) {
                    if lname(d, c) == "list" { self.block(pc, c, Some((style.clone(), level)), depth + 1)?; }
                    else { self.block(pc, c, if first && ik == "list-item" { Some((style.clone(), level)) } else { None }, depth + 1)?; first = false; }
                }
            }
        }
        Ok(())
    }
    fn para(&mut self, pc: &mut PC, p: usize, lv: Option<&ListLevel>, label: Option<S>) -> R<()> {   // 段落 1 つを読む (lv は箇条書きの段の設定、label は行頭の文字)
        let d = self.d;
        let ps = self.para_style(oas(d, Some(p), "style-name").as_deref());
        let mut r0 = pc.base.clone();
        apply_text(&self.st, &mut r0, &ps.text);
        self.chps.push(r0);
        let r0 = self.chps.len() - 1;
        let mut pr = pc.gp_para.clone(); merge_rec(&mut pr, &pc.frame_para); merge_rec(&mut pr, &ps.para);
        let pp = pap_of(&pr);
        let mut runs: Vec<(S, usize)> = Vec::new();
        if let Some(mut l) = label.filter(|l| !l.is_empty()) { l.push(0x2002); runs.push((l, r0)); }   // 記号・番号の後ろは半角の空き (U+2002)
        let maxd = self.lim.depth;
        let mut ws = Ws::new();
        let mut word_start = true;
        let mut stk: Vec<(usize, usize, usize)> = vec![(p, 0, r0)];
        while let Some(&(e, k, r)) = stk.last() {
            let Some(c) = d.els[e].kids.get(k) else { stk.pop(); continue };
            stk.last_mut().unwrap().1 += 1;
            let depth = stk.len() - 1;
            let x = match c {
                Child::T(t) => {
                    let mut o = Vec::new(); ws.text(t, &mut o);
                    if !o.is_empty() { let next = o.last() == Some(&0x20); let o = transform(o, self.chps[r].tt, word_start); word_start = next; runs.push((o, r)); }
                    continue;
                }
                Child::C(_) => continue,
                Child::E(x) => *x,
            };
            let name = lname(d, x);
            match name.as_str() {
                "s" => { let sp = spaces(attr_num(d, x, "c", 1.0))?; runs.push((sp, r)); ws.mark(); word_start = true; }
                "tab" => { runs.push((vec![9], r)); ws.mark(); word_start = true; }
                "line-break" => { runs.push((vec![10], r)); ws.mark(); word_start = true; }
                "ruby-text" => {}
                _ if hidden_field(d, x, &name) => {}
                // 欄はそのスライドでの値を出す (保存されている中身は "<number>" などの仮の文字のことがある)
                "page-number" => {
                    let fmt = us(&oas(d, Some(x), "num-format").filter(|f| !f.is_empty()).unwrap_or_else(|| "1".into()));
                    let n = self.page_no + or0(Some(parse_float(&oas(d, Some(x), "page-adjust").unwrap_or_default())));
                    if n >= 1.0 && let Some(t) = level_number(n, &fmt, oas(d, Some(x), "num-letter-sync").as_deref() == Some("true")) { runs.push((transform(t, self.chps[r].tt, word_start), r)); ws.mark(); word_start = false; }
                }
                "footer" | "header" | "date-time" => {
                    let t = us(&self.decl[match name.as_str() { "footer" => 0, "header" => 1, _ => 2 }]);
                    if !t.is_empty() { runs.push((transform(t, self.chps[r].tt, word_start), r)); ws.mark(); word_start = false; }
                }
                "span" => {
                    let mut r2 = r;
                    if let Some(sn) = tr(&oas(d, Some(x), "style-name")).map(|s| s.to_string()) {
                        let t = self.text_style(&sn);
                        let mut c2 = self.chps[r].clone();
                        apply_text(&self.st, &mut c2, &t);
                        self.chps.push(c2); r2 = self.chps.len() - 1;
                    }
                    if depth < maxd { stk.push((x, 0, r2)); }
                }
                "annotation" | "bookmark" | "note" => {}
                _ => { if depth < maxd { stk.push((x, 0, r)); } }
            }
        }
        // 段落の末の空白は除く
        if ws.trail && let Some(l) = runs.last_mut() && l.0.last() == Some(&0x20) { l.0.pop(); if l.0.is_empty() { runs.pop(); } }
        let tw = |t: Option<f64>| or0(t) / 15.0;
        let o = &mut pc.out;
        if pc.n > 0 { o.push(','); }
        pc.n += 1;
        o.push_str("{\"runs\":[");
        let mut first = true;
        for (t, r) in &runs {
            if self.chps[*r].vanish { continue; }
            if !first { o.push(','); }
            first = false;
            o.push('['); json_str(o, t); o.push(','); json_num(o, *r as f64); o.push(']');
        }
        o.push_str("],\"jc\":"); jn(o, or0(pp.jc));
        o.push_str(",\"indL\":"); jn(o, if let Some(l) = lv.filter(|l| l.ind_l.is_some()) { tw(l.ind_l) } else { tw(pp.ind_l) });
        o.push_str(",\"indF\":"); jn(o, if let Some(l) = lv.filter(|l| l.ind_f.is_some()) { tw(l.ind_f) } else { tw(pp.ind_f) });
        o.push_str(",\"spB\":"); jn(o, tw(pp.sp_b));
        o.push_str(",\"spA\":"); jn(o, tw(pp.sp_a));
        o.push_str(",\"line\":");
        match (pp.line, pp.mult) { (Some(l), Some(true)) if l != 0.0 && !l.is_nan() => jn(o, l / 240.0), _ => o.push_str("null") }
        o.push('}');
        Ok(())
    }

    // ---- 図形 ----
    /// 図形 1 つを JSON にして並びに足し、その番号を返す (数が多すぎる・入れ子が深すぎる・知らない要素は None)
    fn shape(&mut self, el: usize, depth: usize) -> R<Option<usize>> {
        if self.shape_count > self.lim.shapes { self.cut = true; return Ok(None); }
        if depth > self.lim.depth { return Ok(None); }
        if oas(self.d, Some(el), "layer").is_some_and(|l| self.hidden_layers.contains(&l)) { return Ok(None); }
        if !matches!(lname(self.d, el).as_str(), "g" | "a") { return self.leaf(el); }
        let mut ch: Vec<usize> = Vec::new();
        for c in kids(self.d, Some(el)) { if let Some(i) = self.shape(c, depth + 1)? { ch.push(i); } }
        let s = self.group_json(el, &ch);
        self.list.push(s);
        Ok(Some(self.list.len() - 1))
    }
    /// まとまり (draw:g) の JSON (子は番号)
    #[inline(never)]
    fn group_json(&mut self, el: usize, ch: &[usize]) -> String {
        let gp = self.graphic_props(el);
        let stroke = self.stroke_of(&gp.graphic);
        let mut s = self.head(&gp, el, "group", Some(Place { x: 0.0, y: 0.0, w: 0.0, h: 0.0, rot: 0.0, skew: 0.0 }), &stroke, "[]");
        s.push_str(",\"children\":["); for (i, v) in ch.iter().enumerate() { if i > 0 { s.push(','); } json_num(&mut s, *v as f64); } s.push_str("]}");
        s
    }
    /// {...base, ...} の頭: 種類・位置・塗り・線・段落・縦の揃え・余白 (pl が None なら図形の位置)
    fn head(&self, gp: &Props, el: usize, kind: &str, pl: Option<Place>, stroke: &Option<String>, paras: &str) -> String {
        let g = &gp.graphic;
        let pl = pl.unwrap_or_else(|| self.place_of(el));
        let pad = [px(rget(g, "padding-top")), px(rget(g, "padding-right")), px(rget(g, "padding-bottom")), px(rget(g, "padding-left"))];
        let mut s = String::from("{\"kind\":"); jstr(&mut s, kind);
        s.push_str(",\"x\":"); jn(&mut s, pl.x); s.push_str(",\"y\":"); jn(&mut s, pl.y); s.push_str(",\"w\":"); jn(&mut s, pl.w); s.push_str(",\"h\":"); jn(&mut s, pl.h);
        s.push_str(",\"rot\":"); jn(&mut s, pl.rot);
        s.push_str(",\"fill\":"); s.push_str(&self.fill_of(g));
        s.push_str(",\"stroke\":"); s.push_str(stroke.as_deref().unwrap_or("null"));
        s.push_str(",\"paras\":"); s.push_str(paras);
        s.push_str(",\"vAlign\":"); jstr(&mut s, tro(rget(g, "textarea-vertical-align")).unwrap_or("top"));
        s.push_str(",\"pad\":["); for (i, v) in pad.iter().enumerate() { if i > 0 { s.push(','); } jn(&mut s, *v); } s.push(']');
        s
    }
    /// まとまりでない図形 1 つ
    #[inline(never)]
    fn leaf(&mut self, el: usize) -> R<Option<usize>> {
        let d = self.d;
        let k = lname(d, el);
        let gp = self.graphic_props(el);
        let g = &gp.graphic;
        let pl = self.place_of(el);
        let pad = [px(rget(g, "padding-top")), px(rget(g, "padding-right")), px(rget(g, "padding-bottom")), px(rget(g, "padding-left"))];
        let fill = self.fill_of(g);
        let stroke = self.stroke_of(g);
        let valign = tro(rget(g, "textarea-vertical-align")).unwrap_or("top").to_string();
        let tsn = oas(d, Some(el), "text-style-name");
        // {...base, ...} の形: 種類・位置・塗り・線・段落・縦の揃え・余白と、種類ごとの物
        let head = |kind: &str, x: f64, y: f64, w: f64, h: f64, rot: f64, stroke: &Option<String>, paras: &str| -> String {
            let mut s = String::from("{\"kind\":"); jstr(&mut s, kind);
            s.push_str(",\"x\":"); jn(&mut s, x); s.push_str(",\"y\":"); jn(&mut s, y); s.push_str(",\"w\":"); jn(&mut s, w); s.push_str(",\"h\":"); jn(&mut s, h);
            s.push_str(",\"rot\":"); jn(&mut s, rot);
            s.push_str(",\"fill\":"); s.push_str(&fill);
            s.push_str(",\"stroke\":"); s.push_str(stroke.as_deref().unwrap_or("null"));
            s.push_str(",\"paras\":"); s.push_str(paras);
            s.push_str(",\"vAlign\":"); jstr(&mut s, &valign);
            s.push_str(",\"pad\":["); for (i, v) in pad.iter().enumerate() { if i > 0 { s.push(','); } jn(&mut s, *v); } s.push(']');
            s
        };
        let out: String = match k.as_str() {
            "frame" => {
                self.shape_count += 1.0;
                let tb = kid(d, Some(el), "text-box");
                let tbl = kid(d, Some(el), "table");
                let obj = kid(d, Some(el), "object").or_else(|| kid(d, Some(el), "object-ole"));
                if let Some(tb) = tb {
                    let paras = self.read_paras(tb, &gp, tsn.as_deref())?;
                    let mut s = head("box", pl.x, pl.y, pl.w, pl.h, pl.rot, &stroke, &paras); s.push('}'); s
                } else if let Some(tbl) = tbl {
                    let span = |c: usize, n: &str| -> f64 { let v = attr_num(d, c, n, 1.0).floor(); jmax(1.0, jmin(200.0, if v == 0.0 || v.is_nan() { 1.0 } else { v })) };
                    let mut rows = String::from("[");
                    for (ri, r) in table_parts(d, tbl, ["table-header-rows", "table-rows", "table-row-group"], "table-row").into_iter().take(200).enumerate() {
                        if ri > 0 { rows.push(','); }
                        rows.push('[');
                        for (ci, c) in kids(d, Some(r)).into_iter().filter(|&c| lname(d, c) == "table-cell").take(50).enumerate() {
                            if ci > 0 { rows.push(','); }
                            let paras = self.read_paras(c, &gp, None)?;
                            rows.push_str("{\"paras\":"); rows.push_str(&paras);
                            rows.push_str(",\"cs\":"); jn(&mut rows, span(c, "number-columns-spanned"));
                            rows.push_str(",\"rs\":"); jn(&mut rows, span(c, "number-rows-spanned")); rows.push('}');
                        }
                        rows.push(']');
                    }
                    rows.push(']');
                    let mut cols: Vec<f64> = Vec::new();
                    let col_fam = self.st.by_family.get("table-column");
                    for c in table_parts(d, tbl, ["table-header-columns", "table-columns", "table-column-group"], "table-column") {
                        let cs = col_fam.and_then(|f| f.get(oas(d, Some(c), "style-name").unwrap_or_default().as_str()).copied());
                        let cw = px(oas(d, kid(d, cs, "table-column-properties"), "column-width").as_deref());
                        let mut i = span(c, "number-columns-repeated");
                        while i > 0.0 && cols.len() < 50 { cols.push(cw); i -= 1.0; }
                    }
                    let mut s = head("table", pl.x, pl.y, pl.w, pl.h, pl.rot, &stroke, "[]");
                    s.push_str(",\"rows\":"); s.push_str(&rows);
                    s.push_str(",\"cols\":["); for (i, v) in cols.iter().enumerate() { if i > 0 { s.push(','); } jn(&mut s, *v); } s.push_str("]}");
                    s
                } else {
                    // 画像・グラフ・数式・OLE の枠は JS が取り出す (_f: draw:object の範囲と、draw:image ごとの参照・base64・要素の番号)
                    let mut s = head("frame", pl.x, pl.y, pl.w, pl.h, pl.rot, &stroke, "[]");
                    s.push_str(",\"img\":null,\"_f\":{\"obj\":");
                    match obj {
                        Some(o) => { let (a, b) = d.els[o].span;
                            s.push('['); json_num(&mut s, a as f64); s.push(','); if b == usize::MAX { s.push_str("null"); } else { json_num(&mut s, b as f64); }
                            s.push(','); jstr(&mut s, &ns_decls(d, o)); s.push(','); s.push_str(if o >= self.off { "1" } else { "0" }); s.push(']'); }
                        None => s.push_str("null"),
                    }
                    s.push_str(",\"imgs\":[");
                    for (i, im) in kids_n(d, Some(el), "image").into_iter().enumerate() {
                        if i > 0 { s.push(','); }
                        s.push('[');
                        match oas(d, Some(im), "href") { Some(h) => jstr(&mut s, &h), None => s.push_str("null") }
                        s.push(',');
                        match kid(d, Some(im), "binary-data") { Some(b) => json_str(&mut s, &d.text(b)), None => s.push_str("null") }
                        s.push(','); json_num(&mut s, im as f64); s.push(']');
                    }
                    s.push_str("]}}");
                    s
                }
            }
            "rect" | "custom-shape" | "ellipse" | "circle" | "caption" => {
                self.shape_count += 1.0;
                let mut kind = if k == "ellipse" || k == "circle" { "ellipse".to_string() } else { "box".to_string() };
                if k == "rect" && tr(&oas(d, Some(el), "corner-radius")).is_some() { kind = "roundrect".into(); }
                if k == "custom-shape" { let eg = kid(d, Some(el), "enhanced-geometry"); kind = geom(&oas(d, eg, "type").unwrap_or_default()); }
                let paras = self.read_paras(el, &gp, tsn.as_deref())?;
                // 円・楕円の draw:kind (section = 扇形、cut = 弓形、arc = 弧) は、始めと終わりの角度の道筋にする
                let part = if kind == "ellipse" { oas(d, Some(el), "kind").filter(|k| matches!(k.as_str(), "section" | "cut" | "arc")) } else { None };
                if let Some(part) = part {
                    let dstr = arc_path(&part, pl.w, pl.h, angle_deg(oas(d, Some(el), "start-angle").as_deref()), angle_deg(oas(d, Some(el), "end-angle").as_deref()));
                    let mut s = head("path", pl.x, pl.y, pl.w, pl.h, pl.rot, &stroke, &paras);
                    if part == "arc" { s = s.replacen(&format!("\"fill\":{fill}"), "\"fill\":{\"kind\":\"none\"}", 1); }
                    s.push_str(",\"d\":"); jstr(&mut s, &dstr);
                    s.push_str(",\"vb\":"); jstr(&mut s, &format!("0 0 {} {}", js_num_str(pl.w), js_num_str(pl.h))); s.push('}'); s
                } else {
                    let mut s = head(&kind, pl.x, pl.y, pl.w, pl.h, pl.rot, &stroke, &paras); s.push('}'); s
                }
            }
            "regular-polygon" => {
                self.shape_count += 1.0;
                let n = attr_num(d, el, "corners", 3.0).floor().clamp(3.0, 100.0) as usize;
                let inner = if oas(d, Some(el), "concave").as_deref() == Some("true") { 1.0 - parse_float(&oas(d, Some(el), "sharpness").unwrap_or_default()).max(0.0).min(100.0) / 100.0 } else { 1.0 };
                let inner = if inner.is_nan() { 0.5 } else { inner };
                let count = if inner < 1.0 { n * 2 } else { n };
                let pts: Vec<String> = (0..count).map(|i| {
                    let a = std::f64::consts::TAU * i as f64 / count as f64 - std::f64::consts::FRAC_PI_2;
                    let k = if i % 2 == 1 { inner } else { 1.0 };
                    format!("{},{}", (500.0 + 500.0 * k * a.cos()).round(), (500.0 + 500.0 * k * a.sin()).round())
                }).collect();
                let paras = self.read_paras(el, &gp, tsn.as_deref())?;
                let mut s = head("poly", pl.x, pl.y, pl.w, pl.h, pl.rot, &stroke, &paras);
                s.push_str(",\"pts\":"); jstr(&mut s, &pts.join(" ")); s.push_str(",\"vb\":\"0 0 1000 1000\",\"closed\":true}"); s
            }
            "line" | "connector" | "measure" => {
                self.shape_count += 1.0;
                let l = [px(oas(d, Some(el), "x1").as_deref()), px(oas(d, Some(el), "y1").as_deref()), px(oas(d, Some(el), "x2").as_deref()), px(oas(d, Some(el), "y2").as_deref())];
                let st2 = Some(stroke.clone().unwrap_or_else(|| "{\"color\":\"#000000\",\"width\":1,\"dash\":false}".into()));
                let mut s = head("line", 0.0, 0.0, 0.0, 0.0, pl.rot, &st2, "[]");
                s.push_str(",\"line\":["); for (i, v) in l.iter().enumerate() { if i > 0 { s.push(','); } jn(&mut s, *v); } s.push_str("]}");
                s
            }
            "polyline" | "polygon" | "path" => {
                self.shape_count += 1.0;
                let vb = tr(&oas(d, Some(el), "viewBox")).map_or_else(|| format!("0 0 {} {}", js_num_str(pl.w), js_num_str(pl.h)), |s| s.to_string());
                let paras = self.read_paras(el, &gp, tsn.as_deref())?;
                if k == "path" {
                    let mut s = head("path", pl.x, pl.y, pl.w, pl.h, pl.rot, &stroke, &paras);
                    s.push_str(",\"d\":"); jstr(&mut s, &oas(d, Some(el), "d").unwrap_or_default());
                    s.push_str(",\"vb\":"); jstr(&mut s, &vb); s.push('}'); s
                } else {
                    let mut s = head("poly", pl.x, pl.y, pl.w, pl.h, pl.rot, &stroke, &paras);
                    s.push_str(",\"pts\":"); jstr(&mut s, &oas(d, Some(el), "points").unwrap_or_default());
                    s.push_str(",\"vb\":"); jstr(&mut s, &vb);
                    s.push_str(",\"closed\":"); s.push_str(if k == "polygon" { "true" } else { "false" }); s.push('}'); s
                }
            }
            _ => return Ok(None),
        };
        let mut out = out;
        if pl.skew != 0.0 && pl.skew.is_finite() { out.insert_str(1, &format!("\"skew\":{},", pl.skew)); }
        self.list.push(out);
        Ok(Some(self.list.len() - 1))
    }
    /// マスターページの飾り (プレースホルダーでない図形)。マスターごとに 1 回だけ読む
    fn deco_of(&mut self, master: usize) -> R<Vec<usize>> {
        if let Some(h) = self.masters.get(&master) { return Ok(h.clone()); }
        let mut out = Vec::new();
        for c in kids(self.d, Some(master)) {
            if lname(self.d, c) == "notes" || PLACEHOLDER.contains(&oas(self.d, Some(c), "class").unwrap_or_default().as_str()) { continue; }
            if let Some(i) = self.shape(c, 0)? { out.push(i); }
        }
        if !has_field(self.d, master, self.lim.depth) { self.masters.insert(master, out.clone()); }   // 欄のある飾りはスライドごとに読み直す
        Ok(out)
    }
    fn bg_of(&self, style: Option<&str>) -> Option<String> {   // スタイル style の背景の色 (無ければ None)
        let style = style.filter(|s| !s.is_empty())?;
        let s = self.st.by_family.get("drawing-page").and_then(|f| f.get(style).copied());
        let dp = kid(self.d, s, "drawing-page-properties")?;
        tr(&oas(self.d, Some(dp), "fill"))?;
        let mut g = Rec::new();
        attrs_into(self.d, Some(dp), &mut g);
        Some(self.fill_of(&g))
    }
    fn master_of(&self, name: Option<&str>) -> Option<usize> {   // マスターページ name の番号 (無ければ最初のマスター)
        self.st.masters.get(name.unwrap_or("")).copied().or_else(|| self.st.first_master.as_ref().and_then(|f| self.st.masters.get(f).copied()))
    }
}
/// 文字の箱 1 つを読む間の物 (書式・箇条書きの番号・出す JSON)
struct PC { base: Chp, gp_para: Rec, frame_para: Rec, list_style: Option<String>, counters: HashMap<String, Vec<Option<f64>>>, out: String, n: usize }

/// odp・odg・odi (content・styles・meta の UTF-16)、または fodp など (flat = 1、content だけ) を読む。lim = [ODP_SHAPES, ODT_DEPTH]。
/// 0 = 読めた (結果は JSON)、-1 = content が根から壊れている、-2 = ページが無い、-4 = フラットの根が document でない、-6 = 種類が違う
/// (-2・-4・-6 の結果は {broken, kind?}。途中で壊れた fodp の知らせのため)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn odp_read(cp: *const u16, cn: usize, sp: *const u16, sn: usize, mp: *const u16, mn: usize, flat: u32, lim: *const f64) -> i32 { unsafe {
    let l = std::slice::from_raw_parts(lim, 2);
    let lim = Lim { shapes: l[0], depth: l[1] as usize };
    let mut c = parse(slice(cp, cn));
    let broken = c.broken;
    let Some(croot) = c.root.filter(|&r| !bad_root(&c, r)) else { return -1 };
    if flat == 1 {
        if !eq(&c.els[croot].local, "document") { set_result(format!("{{\"broken\":{broken}}}").into_bytes()); return -4; }
        if let Some(k) = oas(&c, Some(croot), "mimetype").and_then(|m| kind_of_mime(&m))
            && k != "odp" && k != "odg" && k != "odi" { let mut r = format!("{{\"broken\":{broken},\"kind\":"); jstr(&mut r, &k); r.push('}'); set_result(r.into_bytes()); return -6; }
    }
    let meta = if flat == 1 { meta_json(&c) } else if mn > 0 { let m = parse(slice(mp, mn)); if m.root.is_some_and(|r| !bad_root(&m, r)) { meta_json(&m) } else { "{}".into() } } else { "{}".into() };
    let off = c.els.len();
    let sroot = if flat != 1 && sn > 0 {
        let sd = parse(slice(sp, sn));
        if sd.root.is_some_and(|r| !bad_root(&sd, r)) { append_doc(&mut c, sd) } else { None }
    } else { None };
    let d = &c;
    let mut st = St::default();
    if let Some(sr) = sroot { collect_styles(d, &mut st, sr); }
    collect_styles(d, &mut st, croot);
    // グラデーションと、スタイルの中に入った箇条書きのスタイル (プレゼンテーションのスタイルが持つ)
    let mut gradients: HashMap<String, usize> = HashMap::new();
    for root in [sroot, Some(croot)].into_iter().flatten() {
        for sec in kids(d, Some(root)) {
            let n = lname(d, sec);
            if n != "styles" && n != "automatic-styles" { continue; }
            for s in kids(d, Some(sec)) {
                let sk = lname(d, s);
                if sk == "gradient" && let Some(n) = tr(&oas(d, Some(s), "name")) { gradients.insert(n.to_string(), s); }
                if sk == "style" { for ls in kids_n(d, Some(s), "list-style") { if let Some(n) = tr(&oas(d, Some(ls), "name")) && !st.lists.contains_key(n) { st.lists.insert(n.to_string(), ls); } } }
            }
        }
    }
    // 画面に出さない層 (draw:layer の draw:display が none か printer)
    let mut hidden_layers: Vec<String> = Vec::new();
    for root in [sroot, Some(croot)].into_iter().flatten() {
        for set in kids_n(d, kid(d, Some(root), "master-styles"), "layer-set") {
            for l in kids_n(d, Some(set), "layer") {
                if matches!(oas(d, Some(l), "display").as_deref(), Some("none") | Some("printer")) && let Some(n) = oas(d, Some(l), "name") { hidden_layers.push(n); }
            }
        }
    }
    let body = kid(d, Some(croot), "body");
    let pres = kid(d, body, "presentation").or_else(|| kid(d, body, "drawing"));
    let image_body = if pres.is_some() { None } else { kid(d, body, "image") };
    if pres.is_none() && image_body.is_none() { set_result(format!("{{\"broken\":{broken}}}").into_bytes()); return -2; }
    let pages: Vec<usize> = match image_body { Some(ib) => vec![ib], None => kids_n(d, pres, "page") };
    let mut x = Cx { d, st, off, sroot, croot, lim, gradients, g_cache: HashMap::new(), text_cache: HashMap::new(), chps: Vec::new(), list: Vec::new(), shape_count: 0.0, cut: false, masters: HashMap::new(), hidden_layers, page_no: 1.0, decl: Default::default() };
    // スライドの大きさ: 最初のスライドのマスターページのページのレイアウト
    let m0 = x.master_of(pages.first().and_then(|&p| oas(d, Some(p), "master-page-name")).as_deref());
    let lay = m0.and_then(|m| x.st.layouts.get(&oas(d, Some(m), "page-layout-name").unwrap_or_default()).copied());
    let pp = kid(d, lay, "page-layout-properties");
    let mut w = px(oas(d, pp, "page-width").as_deref()); if w == 0.0 { w = 960.0; }
    let mut h = px(oas(d, pp, "page-height").as_deref()); if h == 0.0 { h = 720.0; }
    if let (Some(ib), None) = (image_body, pp) {
        // 用紙の無い画像文書は、枠の右端・下端までの大きさにする
        let (mut r, mut b) = (0.0f64, 0.0f64);
        for f in kids(d, Some(ib)) {
            r = jmax(r, px(oas(d, Some(f), "x").as_deref()) + px(oas(d, Some(f), "width").as_deref()));
            b = jmax(b, px(oas(d, Some(f), "y").as_deref()) + px(oas(d, Some(f), "height").as_deref()));
        }
        if r > 0.0 && b > 0.0 { w = r; h = b; }
    }
    let mut slides = String::from("[");
    let mut err: Option<Er> = None;
    for (si, &pg) in pages.iter().enumerate() {
        let res: R<String> = (|| {
            let master = x.master_of(oas(d, Some(pg), "master-page-name").as_deref());
            let psn = oas(d, Some(pg), "style-name");
            let dps = x.st.by_family.get("drawing-page").and_then(|f| f.get(psn.as_deref().unwrap_or("")).copied());
            let dpp = kid(d, dps, "drawing-page-properties");
            let bg = x.bg_of(psn.as_deref()).or_else(|| x.bg_of(master.and_then(|m| oas(d, Some(m), "style-name")).as_deref()))
                .unwrap_or_else(|| "{\"kind\":\"solid\",\"color\":\"#FFFFFF\"}".into());
            let mut shapes: Vec<usize> = Vec::new();
            x.page_no = si as f64 + 1.0;
            for (k, (use_name, decl)) in [("use-footer-name", "footer-decl"), ("use-header-name", "header-decl"), ("use-date-time-name", "date-time-decl")].iter().enumerate() {
                let want = oas(d, Some(pg), use_name);
                x.decl[k] = kids(d, pres).into_iter().find(|&e| lname(d, e) == *decl && oas(d, Some(e), "name") == want).map(|e| text_in(d, e)).unwrap_or_default();
            }
            if let Some(m) = master && oas(d, dpp, "background-objects-visible").as_deref() != Some("false") { shapes.extend(x.deco_of(m)?); }
            // マスターのフッター・ヘッダー・日付・番号の枠は、スライドが「出す」と指定した物だけ出す
            if let Some(m) = master {
                for c in kids(d, Some(m)) {
                    let class = oas(d, Some(c), "class").unwrap_or_default();
                    if !matches!(class.as_str(), "footer" | "header" | "date-time" | "page-number") { continue; }
                    if oas(d, dpp, &format!("display-{class}")).as_deref() != Some("true") { continue; }
                    if let Some(i) = x.shape(c, 0)? { shapes.push(i); }
                }
            }
            for c in kids(d, Some(pg)) {
                let ck = lname(d, c);
                if ck == "notes" || ck == "forms" || ck == "animations" { continue; }
                if oas(d, Some(c), "placeholder").as_deref() == Some("true") { continue; }
                if let Some(i) = x.shape(c, 0)? { shapes.push(i); }
            }
            let mut s = String::from("{\"name\":"); jstr(&mut s, &oas(d, Some(pg), "name").unwrap_or_default());
            s.push_str(",\"bg\":"); s.push_str(&bg); s.push_str(",\"shapes\":[");
            for (i, v) in shapes.iter().enumerate() { if i > 0 { s.push(','); } json_num(&mut s, *v as f64); }
            s.push_str("]}");
            Ok(s)
        })();
        match res { Ok(s) => { if si > 0 { slides.push(','); } slides.push_str(&s); } Err(e) => { err = Some(e); break; } }
    }
    slides.push(']');
    let mut s = String::from("{\"broken\":"); s.push_str(if broken { "true" } else { "false" });
    if let Some(e) = err {
        s.push_str(",\"err\":");
        match e { Er::Count(n) => { s.push_str("{\"count\":"); jn(&mut s, n); s.push('}'); } Er::Len(n) => { s.push_str("{\"len\":"); jn(&mut s, n); s.push('}'); } }
        s.push('}');
        set_result(s.into_bytes());
        return 0;
    }
    s.push_str(",\"w\":"); jn(&mut s, w); s.push_str(",\"h\":"); jn(&mut s, h);
    s.push_str(",\"cut\":"); s.push_str(if x.cut { "true" } else { "false" });
    s.push_str(",\"shapes\":"); json_num(&mut s, x.shape_count);
    s.push_str(",\"chps\":[");
    for (i, r) in x.chps.iter().enumerate() { if i > 0 { s.push(','); } chp_json(&mut s, r); }
    s.push_str("],\"list\":[");
    for (i, v) in x.list.iter().enumerate() { if i > 0 { s.push(','); } s.push_str(v); }
    s.push_str("],\"slides\":"); s.push_str(&slides);
    s.push_str(",\"meta\":"); s.push_str(&meta);
    s.push('}');
    set_result(s.into_bytes());
    0
}}
