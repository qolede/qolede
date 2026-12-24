// 【追加 0.9913】OpenDocument のプレゼンテーション・図形描画・画像文書 (.odp・.otp・.fodp・.odg・.fodg・.odi) の読み
// (src/office-core/odp.ts の readOdp から移した。0.9912 までの TypeScript は tests/unit/ref/odp-ts.ts)。
// content.xml・styles.xml・meta.xml を xml.rs で読み、スタイルの継承 (図形・プレゼンテーション・段落・文字)・グラデーション・
// 用紙の大きさ・スライドの背景・マスターページの飾り・図形 (枠・四角・楕円・線・折れ線・パス・まとまり・表) と、その中の段落と
// 箇条書きを JSON にする。書式の読みは odt.rs と分け合う。画像・グラフ・数式の枠は、JS が取り出すための手がかり
// (画像の参照・base64 の文字・その要素の番号、draw:object の元の文字の範囲と名前空間の宣言と、content・styles のどちらか) を返す。
// 0.9912 までと同じ結果にするため、JS の振る舞い (正規表現の読み方、Number・parseFloat、' '.repeat の負の数の RangeError、
// 番号の印が undefined のときの文字) も写した。入れ子は ODT_DEPTH (64) まで、段落の中はくり返しでたどる (部品のスタックは 64 KB)。
use crate::jsnum::js_number;
use crate::jsutil::{js_num_str, js_ws};
use crate::odt::{add_props, apply_text, attr_num, base_run, chp_json, collect_styles, list_level, norm_ws, odf_number, or0, pap_of, spaces, tro, us, Chp, Er, ListLevel, Props, R, St, S};
use crate::ods::{append_doc, attrs_into, bad_root, jstr, kid, kids, kids_n, kind_of_mime, len_px, lname, meta_json, ns_decls, oas, parse_float, rget, slice, Rec};
use crate::set_result;
use crate::xml::{eq, json_num, json_str, parse, Child, Doc};
use crate::xmlss::{hex6, jmax, jmin};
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
/// 文字の中の name を順に探す位置
fn find_all(u: &[u16], name: &str) -> Vec<usize> {
    let n = name.len();
    if u.len() < n { return Vec::new(); }
    (0..=u.len() - n).filter(|&i| eq(&u[i..i + n], name)).collect()
}
fn skip_ws(u: &[u16], mut i: usize) -> usize { while i < u.len() && wsu(u[i]) { i += 1; } i }   // 空白を飛ばした位置
/// /rotate\s*\(\s*(-?[\d.eE+-]+)\s*\)/ の中の数の文字
fn rotate_of(u: &[u16]) -> Option<&[u16]> {
    for p in find_all(u, "rotate") {
        let mut i = skip_ws(u, p + 6);
        if u.get(i) != Some(&0x28) { continue; }
        i = skip_ws(u, i + 1);
        let a = i;
        while i < u.len() && matches!(u[i], 0x30..=0x39 | 0x2E | 0x65 | 0x45 | 0x2B | 0x2D) { i += 1; }
        if i == a { continue; }
        let b = i;
        i = skip_ws(u, i);
        if u.get(i) == Some(&0x29) { return Some(&u[a..b]); }
    }
    None
}
/// /translate\s*\(\s*(-?[\d.]+[a-z]*)\s*,?\s*(-?[\d.]+[a-z]*)\s*\)/ の 2 つの長さ (数字の続きの分け方は、JS と同じく長い方から試す)
fn translate_of(u: &[u16]) -> Option<(S, S)> {
    let dig = |c: u16| c == 0x2E || (0x30..=0x39).contains(&c);
    let low = |c: u16| (0x61..=0x7A).contains(&c);
    for p in find_all(u, "translate") {
        let mut i = skip_ws(u, p + 9);
        if u.get(i) != Some(&0x28) { continue; }
        i = skip_ws(u, i + 1);
        let a = i;
        if u.get(i) == Some(&0x2D) { i += 1; }
        let d0 = i;
        while i < u.len() && dig(u[i]) { i += 1; }
        let dn = i - d0;
        let mut dl = dn;
        while dl >= 1 {
            let mut q = d0 + dl;
            if dl == dn { while q < u.len() && low(u[q]) { q += 1; } }
            let g1 = (a, q);
            let mut t = skip_ws(u, q);
            if u.get(t) == Some(&0x2C) { t += 1; }
            t = skip_ws(u, t);
            let b = t;
            if u.get(t) == Some(&0x2D) { t += 1; }
            let e0 = t;
            while t < u.len() && dig(u[t]) { t += 1; }
            if t > e0 {
                while t < u.len() && low(u[t]) { t += 1; }
                let g2 = (b, t);
                let z = skip_ws(u, t);
                if u.get(z) == Some(&0x29) { return Some((u[g1.0..g1.1].to_vec(), u[g2.0..g2.1].to_vec())); }
            }
            dl -= 1;
        }
    }
    None
}
fn s16(x: &[u16]) -> String { String::from_utf16_lossy(x) }   // UTF-16 の列を文字列にする

struct Place { x: f64, y: f64, w: f64, h: f64, rot: f64 }   // 図形の置き場 (位置・大きさ・回転)
struct Lim { shapes: f64, depth: usize }   // 図形の数と入れ子の深さの上限
struct Cx<'a> {   // スライドを読む作業の状態
    d: &'a Doc, st: St, off: usize, sroot: Option<usize>, croot: usize, lim: Lim,
    gradients: HashMap<String, usize>, g_cache: HashMap<String, Props>, text_cache: HashMap<String, Rec>,
    chps: Vec<Chp>, list: Vec<String>, shape_count: f64, cut: bool, masters: HashMap<usize, Vec<usize>>,
}
const PLACEHOLDER: [&str; 16] = ["title", "outline", "subtitle", "text", "notes", "date-time", "footer", "header", "page-number", "graphic", "object", "chart", "table", "orgchart", "page", "handout"];
/// GEOM の表 ({} の上の名前 constructor・toString なども JS と同じ物になるよう、JS に名前を渡す)
fn geom(t: &str) -> String {
    let k = match t {
        "ellipse" | "ooxml-ellipse" | "circle" | "ooxml-flowChartConnector" => "ellipse",
        "round-rectangle" | "ooxml-roundRect" | "round-quadrat" => "roundrect",
        "isosceles-triangle" | "ooxml-triangle" => "triangle",
        "diamond" | "ooxml-diamond" | "ooxml-flowChartDecision" => "diamond",
        "constructor" | "toString" | "valueOf" | "hasOwnProperty" | "isPrototypeOf" | "propertyIsEnumerable" | "toLocaleString" | "__proto__"
        | "__defineGetter__" | "__defineSetter__" | "__lookupGetter__" | "__lookupSetter__" => return format!("\u{0}{}", t),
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
            let uri = a.ns.map(|i| s16(&d.nss[i])).unwrap_or_default();
            let hit = if !uri.is_empty() { uri.contains(&format!(":{}:", ns)) } else { n.starts_with(if ns == "drawing" { "draw:" } else { "presentation:" }) };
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
        let hx = |k: &str, def: &str| -> String { let mut s = String::new(); json_str(&mut s, &hex6(rget(g, k).map(us).as_deref()).unwrap_or_else(|| us(def))); s };
        if f == Some("none") { return "{\"kind\":\"none\"}".into(); }
        if f == Some("gradient") {
            if let Some(&gr) = self.gradients.get(rget(g, "fill-gradient-name").unwrap_or("")) {
                let d = self.d;
                let c = |k: &str, def: &str| -> String { let mut s = String::new(); json_str(&mut s, &hex6(oas(d, Some(gr), k).map(|v| us(&v)).as_deref()).unwrap_or_else(|| us(def))); s };
                let mut s = format!("{{\"kind\":\"gradient\",\"from\":{},\"to\":{},\"angle\":", c("start-color", "#FFFFFF"), c("end-color", "#000000"));
                jn(&mut s, gradient_angle(oas(d, Some(gr), "angle").as_deref(), self.legacy(gr)));
                s.push('}');
                return s;
            }
        }
        if f == Some("bitmap") { return format!("{{\"kind\":\"solid\",\"color\":{}}}", hx("fill-color", "#DDDDDD")); }
        if f == Some("solid") || f == Some("gradient") { return format!("{{\"kind\":\"solid\",\"color\":{}}}", hx("fill-color", "#729FCF")); }
        "{\"kind\":\"none\"}".into()
    }
    fn stroke_of(&self, g: &Rec) -> Option<String> {   // 図形の書式 g から線の色を決める (無ければ None)
        let s = tro(rget(g, "stroke"))?;
        if s == "none" { return None; }
        let mut o = String::from("{\"color\":");
        json_str(&mut o, &hex6(rget(g, "stroke-color").map(us).as_deref()).unwrap_or_else(|| us("#000000")));
        o.push_str(",\"width\":"); jn(&mut o, jmax(0.75, px(rget(g, "stroke-width"))));
        o.push_str(",\"dash\":"); o.push_str(if s == "dash" { "true" } else { "false" }); o.push('}');
        Some(o)
    }
    fn place_of(&self, el: usize) -> Place {   // 要素 el の位置と大きさ (Place) を読む
        let d = self.d;
        let mut x = px(oas(d, Some(el), "x").as_deref());
        let mut y = px(oas(d, Some(el), "y").as_deref());
        let mut rot = 0.0;
        if let Some(tf) = tr(&oas(d, Some(el), "transform")).map(us) {
            if let Some(r) = rotate_of(&tf) { let b: Vec<u8> = r.iter().map(|&c| c as u8).collect(); rot = -js_number(&b) * 180.0 / std::f64::consts::PI; }
            if let Some((a, b)) = translate_of(&tf) { x = px(Some(&s16(&a))); y = px(Some(&s16(&b))); }
        }
        Place { x, y, w: px(oas(d, Some(el), "width").as_deref()), h: px(oas(d, Some(el), "height").as_deref()), rot }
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
                    let cur = c[i].filter(|v| *v != 0.0 && !v.is_nan()).unwrap_or(l.start - 1.0) + 1.0;
                    c[i] = Some(cur);
                    c.truncate(*level as usize);
                    let mut t = l.prefix.clone();
                    match odf_number(cur, &l.fmt) { Some(s) => t.extend(s), None => t.extend(us("undefined")) }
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
        if k == "p" || k == "h" { return self.list_para(pc, el, list.as_ref()); }
        if k == "list" {
            let style = tr(&oas(d, Some(el), "style-name")).map(|s| s.to_string())
                .or_else(|| list.as_ref().and_then(|l| l.0.clone()).filter(|s| !s.is_empty()))
                .or_else(|| pc.list_style.clone());
            let level = list.as_ref().map_or(1.0, |l| l.1 + 1.0);
            for item in kids(d, Some(el)) {
                let ik = lname(d, item);
                if ik != "list-item" && ik != "list-header" { continue; }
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
        let mut stk: Vec<(usize, usize, usize)> = vec![(p, 0, r0)];
        while let Some(&(e, k, r)) = stk.last() {
            let Some(c) = d.els[e].kids.get(k) else { stk.pop(); continue };
            stk.last_mut().unwrap().1 += 1;
            let depth = stk.len() - 1;
            let x = match c {
                Child::T(t) => { let mut o = Vec::new(); norm_ws(t, &mut o); if !o.is_empty() { runs.push((o, r)); } continue; }
                Child::C(_) => continue,
                Child::E(x) => *x,
            };
            match lname(d, x).as_str() {
                "s" => { let sp = spaces(attr_num(d, x, "c", 1.0))?; runs.push((sp, r)); }
                "tab" => runs.push((vec![9], r)),
                "line-break" => runs.push((vec![10], r)),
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
        if lname(self.d, el) != "g" { return self.leaf(el); }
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
        let mut s = self.head(&gp, el, "group", Some(Place { x: 0.0, y: 0.0, w: 0.0, h: 0.0, rot: 0.0 }), &stroke, "[]");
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
                    for (ri, r) in kids_n(d, Some(tbl), "table-row").into_iter().take(200).enumerate() {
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
                    for c in kids_n(d, Some(tbl), "table-column") {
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
            "rect" | "custom-shape" | "ellipse" | "circle" => {
                self.shape_count += 1.0;
                let mut kind = if k == "ellipse" || k == "circle" { "ellipse".to_string() } else { "box".to_string() };
                if k == "rect" && tr(&oas(d, Some(el), "corner-radius")).is_some() { kind = "roundrect".into(); }
                if k == "custom-shape" { let eg = kid(d, Some(el), "enhanced-geometry"); kind = geom(&oas(d, eg, "type").unwrap_or_default()); }
                let paras = self.read_paras(el, &gp, tsn.as_deref())?;
                let mut s = head(&kind, pl.x, pl.y, pl.w, pl.h, pl.rot, &stroke, &paras); s.push('}'); s
            }
            "line" | "connector" => {
                self.shape_count += 1.0;
                let l = [px(oas(d, Some(el), "x1").as_deref()), px(oas(d, Some(el), "y1").as_deref()), px(oas(d, Some(el), "x2").as_deref()), px(oas(d, Some(el), "y2").as_deref())];
                let st2 = Some(stroke.clone().unwrap_or_else(|| "{\"color\":\"#000000\",\"width\":1,\"dash\":false}".into()));
                let mut s = head("line", 0.0, 0.0, 0.0, 0.0, pl.rot, &st2, "[]");
                s.push_str(",\"line\":["); for (i, v) in l.iter().enumerate() { if i > 0 { s.push(','); } jn(&mut s, *v); } s.push_str("]}");
                s
            }
            "polyline" | "polygon" | "path" => {
                self.shape_count += 1.0;
                let vb = tr(&oas(d, Some(el), "viewBox")).map(|s| s.to_string()).unwrap_or_else(|| format!("0 0 {} {}", js_num_str(pl.w), js_num_str(pl.h)));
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
        self.masters.insert(master, out.clone());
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
#[no_mangle]
pub unsafe extern "C" fn odp_read(cp: *const u16, cn: usize, sp: *const u16, sn: usize, mp: *const u16, mn: usize, flat: u32, lim: *const f64) -> i32 {
    let l = std::slice::from_raw_parts(lim, 2);
    let lim = Lim { shapes: l[0], depth: l[1] as usize };
    let mut c = parse(slice(cp, cn));
    let broken = c.broken;
    let Some(croot) = c.root.filter(|&r| !bad_root(&c, r)) else { return -1 };
    if flat == 1 {
        if !eq(&c.els[croot].local, "document") { set_result(format!("{{\"broken\":{}}}", broken).into_bytes()); return -4; }
        if let Some(k) = oas(&c, Some(croot), "mimetype").and_then(|m| kind_of_mime(&m)) {
            if k != "odp" && k != "odg" && k != "odi" { let mut r = format!("{{\"broken\":{},\"kind\":", broken); jstr(&mut r, &k); r.push('}'); set_result(r.into_bytes()); return -6; }
        }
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
                if sk == "gradient" { if let Some(n) = tr(&oas(d, Some(s), "name")) { gradients.insert(n.to_string(), s); } }
                if sk == "style" { for ls in kids_n(d, Some(s), "list-style") { if let Some(n) = tr(&oas(d, Some(ls), "name")) { if !st.lists.contains_key(n) { st.lists.insert(n.to_string(), ls); } } } }
            }
        }
    }
    let body = kid(d, Some(croot), "body");
    let pres = kid(d, body, "presentation").or_else(|| kid(d, body, "drawing"));
    let image_body = if pres.is_some() { None } else { kid(d, body, "image") };
    if pres.is_none() && image_body.is_none() { set_result(format!("{{\"broken\":{}}}", broken).into_bytes()); return -2; }
    let pages: Vec<usize> = match image_body { Some(ib) => vec![ib], None => kids_n(d, pres, "page") };
    let mut x = Cx { d, st, off, sroot, croot, lim, gradients, g_cache: HashMap::new(), text_cache: HashMap::new(), chps: Vec::new(), list: Vec::new(), shape_count: 0.0, cut: false, masters: HashMap::new() };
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
            if let Some(m) = master { if oas(d, dpp, "background-objects-visible").as_deref() != Some("false") { shapes.extend(x.deco_of(m)?); } }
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
}
