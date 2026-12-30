// 【追加 0.11212】OpenDocument の数式 (MathML) を、許した要素と属性だけで作り直す (src/office-core/odf-math.ts の cleanMath から移した。
// 0.11211 までの TypeScript は tests/unit/ref/odf-math-ts.ts)。入力は math 要素の elTree の字 (dml_sp.rs の tree_doc)、出力は MNode の JSON か null
use crate::office::common::dml_sp::tree_doc;
use crate::office::common::omml::{cp_at, js_space, mo, n, node, write, Node, K};
use crate::office::ooxml::package::slice;
use crate::set_result;
use crate::base::xml::{eq, trim, u, Child, Doc};

const DEPTH: usize = 64;       // limits.ts の ODT_DEPTH
const MFENCED_CHARS: usize = 8;   // limits.ts の MFENCED_CHARS
const TAGS: &[&str] = &["math", "mrow", "mi", "mn", "mo", "ms", "mtext", "mspace", "msub", "msup", "msubsup", "mfrac", "msqrt", "mroot", "munder", "mover", "munderover",
    "mtable", "mtr", "mtd", "mstyle", "mpadded", "mphantom", "merror", "mmultiscripts", "mprescripts", "none", "semantics", "menclose", "mfenced", "mlabeledtr"];
const ATTRS: &[&str] = &["mathvariant", "display", "stretchy", "fence", "separator", "lspace", "rspace", "linethickness", "accent", "accentunder", "displaystyle", "scriptlevel",
    "columnalign", "rowalign", "columnspan", "rowspan", "mathsize", "mathcolor", "mathbackground", "width", "height", "depth", "symmetric", "largeop", "movablelimits",
    "minsize", "maxsize", "form", "notation", "columnlines", "rowlines", "frame", "columnspacing", "rowspacing", "voffset", "numalign", "denomalign", "bevelled"];
// 値として許す形 /^[#\w.%+\- ]{0,64}$/
fn safe_value(v: &[u16]) -> bool { v.len() <= 64 && v.iter().all(|&c| matches!(c, 0x23 | 0x2E | 0x25 | 0x2B | 0x2D | 0x20 | 0x5F | 0x30..=0x39 | 0x41..=0x5A | 0x61..=0x7A)) }
/// 名前の接頭辞 (最初の : まで) を外す
fn strip(q: &[u16]) -> &[u16] { match q.iter().position(|&c| c == 0x3A) { Some(k) => &q[k + 1..], None => q } }
fn local(d: &Doc, e: usize) -> Vec<u16> { strip(&d.els[e].local).to_vec() }   // 要素 e の名前 (接頭辞なし)
fn is_name(x: &[u16], name: &str) -> bool { eq(x, name) }   // 名前 x が name か

/// Array.from(値).slice(0, 8).join('')
fn first_chars(v: &[u16], k: usize) -> Vec<u16> {
    let (mut i, mut c) = (0, 0);
    while i < v.len() && c < k { i += cp_at(v, i).1; c += 1; }
    v[..i].to_vec()
}

fn walk(d: &Doc, e: usize, depth: usize) -> Option<Node> {   // MathML の要素 e を、使ってよい要素と属性だけの木にする (知らない要素・深すぎる所は None)
    if depth > DEPTH { return None; }
    let ln = local(d, e);
    // maction は、選ばれている子 (selection、既定は 1 番目) を出す (MathML 3 の 3.7.1)
    if is_name(&ln, "maction") {
        let sel = d.els[e].attrs.iter().find(|a| is_name(strip(&a.local), "selection")).and_then(|a| String::from_utf16_lossy(&a.value).trim().parse::<usize>().ok()).unwrap_or(1);
        let kids = d.kids(Some(e), None);
        let pick = kids.get(sel.saturating_sub(1)).or_else(|| kids.first()).copied();
        return pick.and_then(|c| walk(d, c, depth + 1));
    }
    let tag: &'static str = TAGS.iter().find(|t| is_name(&ln, t))?;
    if tag == "semantics" {
        // 最初の子 (式そのもの) だけ。annotation (StarMath の元の式) は描かない
        let first = d.kids(Some(e), None).into_iter().find(|&c| { let l = local(d, c); !is_name(&l, "annotation") && !is_name(&l, "annotation-xml") });
        return first.and_then(|f| walk(d, f, depth + 1));
    }
    let mut attrs: Vec<(&'static str, Vec<u16>)> = Vec::new();
    for a in &d.els[e].attrs {
        let nm = strip(&a.local);
        if let Some(k) = ATTRS.iter().find(|k| is_name(nm, k)) && safe_value(&a.value) { attrs.push((k, a.value.clone())); }
    }
    let text_tag = matches!(tag, "mi" | "mn" | "mo" | "ms" | "mtext");
    let mut kids: Vec<K> = Vec::new();
    for c in &d.els[e].kids {
        match c {
            Child::T(t) => { if !trim(t).is_empty() || text_tag { kids.push(K::S(t.clone())); } }
            Child::E(k) => { if let Some(m) = walk(d, *k, depth + 1) { kids.push(K::N(m)); } }
            Child::C(_) => {}
        }
    }
    if tag == "mfenced" {
        // <mfenced open="(" close=")" separators=","> a b </mfenced> → <mrow><mo>(</mo> a <mo>,</mo> b <mo>)</mo></mrow>
        // open・close・separators は要素から直に読む (許した属性の表には無い)。「書かれていて空」は括弧なし・区切りなし
        let get = |nm: &str, def: &str| -> Vec<u16> {
            for a in &d.els[e].attrs { if is_name(strip(&a.local), nm) { return first_chars(&a.value, MFENCED_CHARS); } }
            u(def)
        };
        let open = trim(&get("open", "(")).to_vec();
        let close = trim(&get("close", ")")).to_vec();
        let seps_raw: Vec<u16> = get("separators", ",");
        let mut seps: Vec<Vec<u16>> = Vec::new();
        let mut i = 0;
        while i < seps_raw.len() { let (c, l) = cp_at(&seps_raw, i); if !js_space(c) { seps.push(seps_raw[i..i + l].to_vec()); } i += l; }
        let mut out: Vec<K> = Vec::new();
        if !open.is_empty() { out.push(n(mo(&open, vec![("fence", "true")]))); }
        let items: Vec<K> = kids.into_iter().filter(|k| matches!(k, K::N(_))).collect();
        let len = items.len();
        for (i, k) in items.into_iter().enumerate() {
            out.push(k);
            if i + 1 < len && !seps.is_empty() { out.push(n(mo(&seps[i.min(seps.len() - 1)], vec![("separator", "true")]))); }
        }
        if !close.is_empty() { out.push(n(mo(&close, vec![("fence", "true")]))); }
        return Some(node("mrow", out, vec![]));
    }
    Some(Node { tag, attrs, kids })
}

/// math 要素 (elTree の字) を許した要素・属性だけの MathML の木にして JSON で返す (RESULT)。作り直せなければ null
#[unsafe(no_mangle)]
pub unsafe extern "C" fn odf_math_clean(tp: *const u16, tn: usize) -> i32 { unsafe {
    let (d, tops) = tree_doc(slice(tp, tn));
    let Some(Some(top)) = tops.first().copied() else { return -1 };
    let mut s = String::new();
    match walk(&d, top, 0) { Some(m) => write(&mut s, &m), None => s.push_str("null") }
    set_result(s.into_bytes());
    0
}}
