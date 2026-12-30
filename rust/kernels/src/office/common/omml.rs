// 【追加 0.11211】Word の数式 (OMML、m:oMath・m:oMathPara) を MathML の木にする (src/office-core/omml.ts から移した。
// 0.11208 までの TypeScript は tests/unit/ref/omml-ts.ts)。入力は elTree の字 (dml_sp.rs の tree_doc)、出力は {tag, attrs, kids} の JSON
// (office-core/odf/math.ts の MNode と同じ形)。JS の文字の決まり (\d は 0〜9、\p{L}、\s) は自前の表で写す。
use crate::office::common::dml_sp::tree_doc;
use crate::office::common::omml_letters::LETTERS;
use crate::office::ooxml::package::{kid, kids, oa, slice};
use crate::set_result;
use crate::base::xml::{eq, json_str, u, Doc};

const DEPTH: usize = 64;   // limits.ts の ODT_DEPTH
/// JSON にした MathML の節。kids は節か文字
pub(crate) enum K { N(Node), S(Vec<u16>) }
pub(crate) struct Node { pub(crate) tag: &'static str, pub(crate) attrs: Vec<(&'static str, Vec<u16>)>, pub(crate) kids: Vec<K> }
pub(crate) fn node(tag: &'static str, kids: Vec<K>, attrs: Vec<(&'static str, &str)>) -> Node { Node { tag, attrs: attrs.into_iter().map(|(k, v)| (k, u(v))).collect(), kids } }   // MathML の要素 (名前・属性・子) を作る
pub(crate) fn mo(s: &[u16], attrs: Vec<(&'static str, &str)>) -> Node { node("mo", vec![K::S(s.to_vec())], attrs) }   // 演算子 mo の要素を作る
fn mos(s: &str, attrs: Vec<(&'static str, &str)>) -> Node { mo(&u(s), attrs) }   // &str 版の mo
pub(crate) fn n(x: Node) -> K { K::N(x) }   // 要素を子にする

pub(crate) fn write(s: &mut String, x: &Node) {   // 要素を JSON で書く
    s.push_str("{\"tag\":\""); s.push_str(x.tag); s.push_str("\",\"attrs\":[");
    for (i, (k, v)) in x.attrs.iter().enumerate() {
        if i > 0 { s.push(','); }
        s.push_str("[\""); s.push_str(k); s.push_str("\","); json_str(s, v); s.push(']');
    }
    s.push_str("],\"kids\":[");
    for (i, c) in x.kids.iter().enumerate() {
        if i > 0 { s.push(','); }
        match c { K::N(y) => write(s, y), K::S(t) => json_str(s, t) }
    }
    s.push_str("]}");
}

/// m:val (接頭辞付きの名前のまま局所名に入る XML 読み取りもあるので、先に局所名 val、無ければ接頭辞を外して val のものを見る)
fn val_of(d: &Doc, e: Option<usize>) -> Option<Vec<u16>> {
    let e = e?;
    if let Some(v) = oa(d, Some(e), "val") { return Some(v.to_vec()); }
    d.els[e].attrs.iter().find(|a| { let q = &a.qname; let k = q.iter().rposition(|&c| c == 0x3A).map_or(0, |k| k + 1); eq(&q[k..], "val") }).map(|a| a.value.clone())
}
/// m:xxxPr の中の m:名前 の m:val (要素が無ければ None、val が無ければ空)
fn pr_val(d: &Doc, el: usize, pr: &str, name: &str) -> Option<Vec<u16>> {
    let p = kid(d, Some(el), pr)?;
    let c = kid(d, Some(p), name)?;
    Some(val_of(d, Some(c)).unwrap_or_default())
}
fn is_on(v: &Option<Vec<u16>>) -> bool { match v { None => false, Some(v) => !(eq(v, "off") || eq(v, "0") || eq(v, "false")) } }   // スイッチの属性が入か (無い・off・0・false は切)
fn nonempty(v: Option<Vec<u16>>) -> Option<Vec<u16>> { v.filter(|x| !x.is_empty()) }   // 空でなければそのまま、空なら None

fn accent(c: &[u16]) -> Option<&'static str> {   // アクセントの字を MathML の記号にする (1 字でなければ None)
    if c.len() != 1 { return None; }
    Some(match c[0] { 0x300 => "`", 0x301 => "\u{B4}", 0x302 => "\u{2C6}", 0x303 => "\u{2DC}", 0x304 | 0x305 => "\u{AF}", 0x306 => "\u{2D8}", 0x307 => "\u{2D9}", 0x308 => "\u{A8}", 0x30C => "\u{2C7}",
        0x20D6 => "\u{2190}", 0x20D7 => "\u{2192}", 0x20E1 => "\u{2194}", 0x20D0 => "\u{21BC}", 0x20D1 => "\u{21C0}", _ => return None })
}
fn is_letter(c: u32) -> bool {   // 文字 (英字など) か
    LETTERS.binary_search_by(|&(lo, hi)| if c < lo { std::cmp::Ordering::Greater } else if c > hi { std::cmp::Ordering::Less } else { std::cmp::Ordering::Equal }).is_ok()
}
pub(crate) fn js_space(c: u32) -> bool { matches!(c, 9..=13 | 0x20 | 0xA0 | 0x1680 | 0x2000..=0x200A | 0x2028 | 0x2029 | 0x202F | 0x205F | 0x3000 | 0xFEFF) }   // JS の空白文字か
/// u16 の並びから次の符号位置 (u フラグの正規表現と同じ: 対のサロゲートは 1 つ、孤立は 1 字) と長さ
pub(crate) fn cp_at(t: &[u16], i: usize) -> (u32, usize) {
    let c = t[i] as u32;
    if (0xD800..0xDC00).contains(&c) && i + 1 < t.len() && (0xDC00..0xE000).contains(&(t[i + 1] as u32)) { (0x10000 + ((c - 0xD800) << 10) + (t[i + 1] as u32 - 0xDC00), 2) } else { (c, 1) }
}
fn is_digit(c: u32) -> bool { (0x30..=0x39).contains(&c) }   // ASCII の数字か

/// 文字の並びを mn・mi・mo に分ける
fn run_text(text: &[u16], sty: &Option<Vec<u16>>, nor: bool) -> Vec<K> {
    if nor { return vec![n(node("mtext", vec![K::S(text.to_vec())], vec![]))]; }
    let mut out = Vec::new();
    let st = sty.as_deref();
    let plain = st.is_some_and(|s| eq(s, "p") || eq(s, "b"));
    let variant: Option<&str> = if st.is_some_and(|s| eq(s, "b")) { Some("bold") } else if st.is_some_and(|s| eq(s, "bi")) { Some("bold-italic") } else { None };
    let va = |v: Option<&'static str>| -> Vec<(&'static str, &str)> { match v { Some(v) => vec![("mathvariant", v)], None => vec![] } };
    let mut i = 0;
    while i < text.len() {
        let (c, l) = cp_at(text, i);
        if is_digit(c) {
            let a = i;
            while i < text.len() && is_digit(text[i] as u32) { i += 1; }
            if i + 1 < text.len() && text[i] == 0x2E && is_digit(text[i + 1] as u32) {
                i += 1;
                while i < text.len() && is_digit(text[i] as u32) { i += 1; }
            }
            out.push(n(node("mn", vec![K::S(text[a..i].to_vec())], va(variant))));
        } else if is_letter(c) {
            let a = i;
            let mut j = i;
            while j < text.len() { let (c2, l2) = cp_at(text, j); if is_letter(c2) { j += l2; } else { break; } }
            i = j;
            if plain { out.push(n(node("mi", vec![K::S(text[a..i].to_vec())], vec![("mathvariant", variant.unwrap_or("normal"))]))); }
            else {
                let mut k = a;
                while k < i { let (_, l2) = cp_at(text, k); out.push(n(node("mi", vec![K::S(text[k..k + l2].to_vec())], va(variant)))); k += l2; }
            }
        } else if js_space(c) {
            while i < text.len() { let (c2, l2) = cp_at(text, i); if js_space(c2) { i += l2; } else { break; } }
            out.push(n(node("mspace", vec![], vec![("width", "0.25em")])));
        } else {
            out.push(n(mo(&text[i..i + l], vec![])));
            i += l;
        }
    }
    out
}

struct Ctx<'a> { d: &'a Doc, und_int: bool, und_nary: bool }   // 数式を読む作業 (積分と総和などの上下の位置の既定)
impl Ctx<'_> {
    fn arg(&self, el: usize, name: &str, depth: usize) -> Node {   // 子の要素 name を式にする (無ければ空の mrow)
        match kid(self.d, Some(el), name) { Some(c) => self.row(c, depth + 1), None => node("mrow", vec![], vec![]) }
    }
    fn conv(&self, el: usize, depth: usize) -> Vec<K> {   // 要素 el の子を MathML の子の並びにする (深さ DEPTH まで)
        if depth > DEPTH { return vec![]; }
        let d = self.d;
        let a = |name: &str| n(self.arg(el, name, depth));
        let ln = &d.els[el].local;
        let is = |x: &str| eq(ln, x);
        let pv = |pr: &str, name: &str| pr_val(d, el, pr, name);
        let one = |x: Node| vec![K::N(x)];
        if is("r") {
            let rpr = kid(d, Some(el), "rPr");
            let sty = rpr.and_then(|r| kid(d, Some(r), "sty")).and_then(|s| val_of(d, Some(s)));
            let nor = rpr.is_some() && is_on(&pv("rPr", "nor"));
            let mut text: Vec<u16> = Vec::new();
            for c in kids(d, Some(el), None) { if eq(&d.els[c].local, "t") { text.extend(d.text(c)); } }
            return if text.is_empty() { vec![] } else { run_text(&text, &sty, nor) };
        }
        if is("f") {
            let t = pv("fPr", "type");
            let t = t.as_deref();
            if t.is_some_and(|t| eq(t, "lin")) { return one(node("mrow", vec![a("num"), n(mos("/", vec![])), a("den")], vec![])); }
            if t.is_some_and(|t| eq(t, "skw")) { return one(node("mfrac", vec![a("num"), a("den")], vec![("bevelled", "true")])); }
            return one(node("mfrac", vec![a("num"), a("den")], if t.is_some_and(|t| eq(t, "noBar")) { vec![("linethickness", "0")] } else { vec![] }));
        }
        if is("sSub") { return one(node("msub", vec![a("e"), a("sub")], vec![])); }
        if is("sSup") { return one(node("msup", vec![a("e"), a("sup")], vec![])); }
        if is("sSubSup") { return one(node("msubsup", vec![a("e"), a("sub"), a("sup")], vec![])); }
        if is("sPre") { return one(node("mmultiscripts", vec![a("e"), n(node("mprescripts", vec![], vec![])), a("sub"), a("sup")], vec![])); }
        if is("rad") {
            let hide = is_on(&pv("radPr", "degHide"));
            let deg = kid(d, Some(el), "deg");
            if hide || deg.is_none() || d.text(deg.unwrap()).is_empty() { return one(node("msqrt", vec![a("e")], vec![])); }
            return one(node("mroot", vec![a("e"), a("deg")], vec![]));
        }
        if is("nary") {
            let chr = nonempty(pv("naryPr", "chr")).unwrap_or_else(|| u("\u{222B}"));
            let integral = chr.len() == 1 && (matches!(chr[0], 0x222B..=0x2233 | 0x2A0B..=0x2A1C));
            let und = match nonempty(pv("naryPr", "limLoc")) { Some(l) => eq(&l, "undOvr"), None => if integral { self.und_int } else { self.und_nary } };
            let sub_h = is_on(&pv("naryPr", "subHide"));
            let sup_h = is_on(&pv("naryPr", "supHide"));
            let op = || mo(&chr, vec![("largeop", "true"), ("movablelimits", if und { "true" } else { "false" })]);
            let big = if !sub_h && !sup_h { node(if und { "munderover" } else { "msubsup" }, vec![n(op()), a("sub"), a("sup")], vec![]) }
                else if !sub_h { node(if und { "munder" } else { "msub" }, vec![n(op()), a("sub")], vec![]) }
                else if !sup_h { node(if und { "mover" } else { "msup" }, vec![n(op()), a("sup")], vec![]) }
                else { op() };
            return one(node("mrow", vec![n(big), a("e")], vec![]));
        }
        if is("d") {
            let (beg, end, sep) = (pv("dPr", "begChr"), pv("dPr", "endChr"), pv("dPr", "sepChr"));
            let mut ks: Vec<K> = Vec::new();
            let b = beg.unwrap_or_else(|| u("("));
            let e = end.unwrap_or_else(|| u(")"));
            if !b.is_empty() { ks.push(n(mo(&b, vec![("fence", "true"), ("stretchy", "true")]))); }
            for (i, x) in kids(d, Some(el), Some("e")).into_iter().enumerate() {
                if i > 0 { ks.push(n(mo(&sep.clone().unwrap_or_else(|| u("|")), vec![("separator", "true")]))); }
                ks.push(n(self.row(x, depth + 1)));
            }
            if !e.is_empty() { ks.push(n(mo(&e, vec![("fence", "true"), ("stretchy", "true")]))); }
            return one(node("mrow", ks, vec![]));
        }
        if is("func") { return one(node("mrow", vec![a("fName"), n(mos("\u{2061}", vec![])), a("e")], vec![])); }
        if is("acc") {
            let c = nonempty(pv("accPr", "chr")).unwrap_or_else(|| u("\u{302}"));
            let m = match accent(&c) { Some(r) => mos(r, vec![("stretchy", "true")]), None => mo(&c, vec![("stretchy", "true")]) };
            return one(node("mover", vec![a("e"), n(m)], vec![("accent", "true")]));
        }
        if is("bar") {
            let top = pv("barPr", "pos").is_some_and(|p| eq(&p, "top"));
            return one(node(if top { "mover" } else { "munder" }, vec![a("e"), n(mos(if top { "\u{203E}" } else { "_" }, vec![("stretchy", "true")]))], vec![(if top { "accent" } else { "accentunder" }, "true")]));
        }
        if is("groupChr") {
            let top = pv("groupChrPr", "pos").is_some_and(|p| eq(&p, "top"));
            let chr = nonempty(pv("groupChrPr", "chr")).unwrap_or_else(|| u(if top { "\u{23DE}" } else { "\u{23DF}" }));
            return one(node(if top { "mover" } else { "munder" }, vec![a("e"), n(mo(&chr, vec![("stretchy", "true")]))], vec![]));
        }
        if is("limLow") { return one(node("munder", vec![a("e"), a("lim")], vec![])); }
        if is("limUpp") { return one(node("mover", vec![a("e"), a("lim")], vec![])); }
        if is("m") {
            let rows = kids(d, Some(el), Some("mr")).into_iter().map(|r| n(node("mtr", kids(d, Some(r), Some("e")).into_iter().map(|c| n(node("mtd", vec![n(self.row(c, depth + 1))], vec![]))).collect(), vec![]))).collect();
            return one(node("mtable", rows, vec![]));
        }
        if is("eqArr") {
            let rows = kids(d, Some(el), Some("e")).into_iter().map(|c| n(node("mtr", vec![n(node("mtd", vec![n(self.row(c, depth + 1))], vec![("columnalign", "left")]))], vec![]))).collect();
            return one(node("mtable", rows, vec![]));
        }
        if is("box") { return vec![a("e")]; }
        if is("borderBox") { return one(node("menclose", vec![a("e")], vec![("notation", "box")])); }
        if is("phant") {
            let show = pv("phantPr", "show");
            return if is_on(&show) || show.is_none() { vec![a("e")] } else { one(node("mphantom", vec![a("e")], vec![])) };
        }
        if ln.ends_with(&u("Pr")) { return vec![]; }   // 書式や控えの要素 (rPr・ctrlPr など) は描かない
        if is("bookmarkStart") || is("bookmarkEnd") || is("proofErr") { return vec![]; }
        kids(d, Some(el), None).into_iter().flat_map(|c| self.conv(c, depth + 1)).collect()
    }
    fn row(&self, el: usize, depth: usize) -> Node {   // 要素 el の中身を 1 つの mrow にまとめる
        let mut ks: Vec<K> = kids(self.d, Some(el), None).into_iter().flat_map(|c| self.conv(c, depth)).collect();
        if ks.len() == 1 { match ks.pop().unwrap() { K::N(x) => x, K::S(t) => node("mrow", vec![K::S(t)], vec![]) } } else { node("mrow", ks, vec![]) }
    }
}

/// 数式 1 つ (para = 0: tp は m:oMath の elTree) か、m:oMathPara の中の式すべて (para = 1) を MathML の木にして JSON の並びで返す (RESULT)。
/// display は m:oMathPara の中なら 1。und_int・und_nary は大型演算子の上下の既定 (積分・ほか) が undOvr か
#[unsafe(no_mangle)]
pub unsafe extern "C" fn omml_math(tp: *const u16, tn: usize, para: u32, display: u32, und_int: u32, und_nary: u32) -> i32 { unsafe {
    let (d, tops) = tree_doc(slice(tp, tn));
    let Some(Some(top)) = tops.first().copied() else { return -1 };
    let cx = Ctx { d: &d, und_int: und_int != 0, und_nary: und_nary != 0 };
    let maths: Vec<(usize, bool)> = if para != 0 { kids(&d, Some(top), Some("oMath")).into_iter().map(|m| (m, true)).collect() } else { vec![(top, display != 0)] };
    let mut s = String::from("[");
    for (i, (m, disp)) in maths.iter().enumerate() {
        if i > 0 { s.push(','); }
        let math = node("math", vec![n(cx.row(*m, 0))], if *disp { vec![("display", "block")] } else { vec![] });
        write(&mut s, &math);
    }
    s.push(']');
    set_result(s.into_bytes());
    0
}}
