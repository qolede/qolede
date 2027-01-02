// 【追加 0.9912】OpenDocument の文書 (.odt・.ott・.fodt) の読み (src/office-core/odt.ts の readOdt から移した。0.9911 までの TypeScript は
// tests/unit/ref/odt-ts.ts)。content.xml・styles.xml・meta.xml を xml.rs で読み、スタイルの継承・文字と段落の書式・箇条書きと章番号・
// 表 (列の幅・結合・罫線・塗り)・用紙 (マスターページ)・脚注・テキストボックスの文字を、doc・RTF と同じ文書の模型 (word-model の DocModel)
// の形の JSON にする。画像・グラフ・数式の枠 (draw:frame) は、JS が取り出すための手がかり (画像の参照・base64 の文字・draw:object の
// 元の文字の範囲と名前空間の宣言) を返す (ZIP の中の画像を引くのとグラフを描くのは JS)。
// 0.9911 までの読みと同じ結果にするため、JS の振る舞い (文字の数は UTF-16 の単位、' '.repeat の負の数の RangeError、配列の length に
// 小数を入れたときの RangeError、番号の配列の小数の添え字) も写した。入れ子は ODT_DEPTH (64) までで、段落の中・脚注の文字はくり返しでたどる
// (部品のスタックは 64 KB)。
use crate::base::jsnum::js_round;
use crate::base::jsutil::js_num_str;
use crate::office::odf::ods::{append_doc, bad_root, attrs_into, desc, jstr, kid, kids, kids_n, kind_of_mime, len_px, lname, meta_json, ns_decls, nums, oas, parse_float, rget, slice, Rec};
use crate::set_result;
use crate::base::xml::{eq, json_num, json_str, parse, trim, Child, Doc};
use crate::office::ooxml::xmlss::{clean_font, hex6, jmax, jmin};
use std::collections::HashMap;

pub(crate) type S = Vec<u16>;   // UTF-16 の文字
const OUTLINE: &str = "\u{0}outline";

pub(crate) fn us(s: &str) -> S { s.encode_utf16().collect() }   // 文字列を UTF-16 の列にする
pub(crate) fn st(s: &[u16]) -> String { String::from_utf16_lossy(s) }   // UTF-16 の列を文字列に
/// JS の真偽 (空でない文字)
fn tr(v: &Option<String>) -> bool { v.as_ref().is_some_and(|s| !s.is_empty()) }
pub(crate) fn tro(v: Option<&str>) -> Option<&str> { v.filter(|s| !s.is_empty()) }   // 空でないときだけ
/// a || b (空の文字は偽)
fn or2(a: &Option<String>, b: &Option<String>) -> Option<String> { if tr(a) { a.clone() } else { b.clone() } }
fn len_tw(s: Option<&str>) -> Option<f64> { len_px(s).map(|px| js_round(px * 15.0)) }   // 長さを twip (1/1440 インチ) に
/// x || 0 (0・-0 は 0)
pub(crate) fn or0(v: Option<f64>) -> f64 { match v { Some(x) if x != 0.0 && !x.is_nan() => x, _ => 0.0 } }

/// RangeError (0.9911 までの JS が投げたもの)
pub(crate) enum Er { Count(f64), Len(f64) }
pub(crate) type R<T> = Result<T, Er>;   // 読みの結果 (だめなら誤り Er)

// ---- 番号の配列 (JS の配列。小数の添え字は配列の要素でない性質として持つ) ----
#[derive(Clone, Default)]
struct Arr { idx: Vec<Option<f64>>, extra: Vec<(f64, f64)> }
fn is_index(k: f64) -> bool { (0.0..4294967295.0).contains(&k) && k.fract() == 0.0 }   // JS の配列の添え字として正しい (0 以上の整数で 2^32-1 未満) か
impl Arr {
    fn get(&self, k: f64) -> Option<f64> {   // 添え字 k の値 (小数などの添え字は別の表から)
        if is_index(k) { self.idx.get(k as usize).copied().flatten() } else { self.extra.iter().find(|e| e.0 == k).map(|e| e.1) }
    }
    fn set(&mut self, k: f64, v: f64) {   // 添え字 k に値を入れる (配列は必要なだけ広げる)
        if is_index(k) { let i = k as usize; if i >= self.idx.len() { self.idx.resize(i + 1, None); } self.idx[i] = Some(v); }
        else if let Some(e) = self.extra.iter_mut().find(|e| e.0 == k) { e.1 = v; } else { self.extra.push((k, v)); }
    }
    fn set_len(&mut self, l: f64) -> R<()> {   // 配列の長さを l にする (不正な長さは RangeError)
        if !((0.0..4294967296.0).contains(&l) && l.fract() == 0.0) { return Err(Er::Len(l)); }
        self.idx.resize(l as usize, None);
        Ok(())
    }
    /// slice() (配列の要素だけ。穴は穴のまま)
    fn slice(&self) -> Arr { Arr { idx: self.idx.clone(), extra: Vec::new() } }
}

// ---- スタイル ----
#[derive(Default)]
pub(crate) struct St {   // スタイルの表 (種類ごとの名前 → 要素・既定・箇条書き・用紙・書体)
    pub(crate) by_family: HashMap<String, HashMap<String, usize>>, pub(crate) defaults: HashMap<String, usize>, pub(crate) lists: HashMap<String, usize>,
    pub(crate) layouts: HashMap<String, usize>, pub(crate) masters: HashMap<String, usize>, pub(crate) fonts: HashMap<String, String>, pub(crate) first_master: Option<String>,
}
/// 先頭と末尾の引用符を 1 つずつ外す (/^['"]|['"]$/g)
fn strip_q(s: &str) -> String {
    let w: Vec<char> = s.chars().collect();
    let q = |c: char| c == '\'' || c == '"';
    let mut a = 0; let mut b = w.len();
    if b > 0 && q(w[0]) { a = 1; }
    if b > a && q(w[b - 1]) { b -= 1; }
    w[a..b].iter().collect()
}
pub(crate) fn collect_styles(d: &Doc, st: &mut St, root: usize) {   // font-face-decls・styles・automatic-styles を読み、書体・既定のスタイル・段落や文字のスタイル・リスト・ページの配置を St の表に集める
    for sec in kids(d, Some(root)) {
        let n = lname(d, sec);
        if n == "font-face-decls" {
            for f in kids_n(d, Some(sec), "font-face") {
                let Some(nm) = oas(d, Some(f), "name").filter(|s| !s.is_empty()) else { continue };
                let fam = oas(d, Some(f), "font-family").filter(|s| !s.is_empty()).unwrap_or_else(|| nm.clone());
                st.fonts.insert(nm, strip_q(&fam));
            }
        } else if n == "styles" || n == "automatic-styles" {
            for s in kids(d, Some(sec)) {
                let sn = lname(d, s);
                let name = oas(d, Some(s), "name");
                if sn == "default-style" { if let Some(f) = oas(d, Some(s), "family").filter(|x| !x.is_empty()) { st.defaults.insert(f, s); } continue; }
                if sn == "outline-style" { st.lists.insert(OUTLINE.into(), s); continue; }
                let Some(name) = name.filter(|x| !x.is_empty()) else { continue };
                if sn == "list-style" { st.lists.insert(name, s); }
                else if sn == "page-layout" { st.layouts.insert(name, s); }
                else if sn == "style" {
                    let fam = oas(d, Some(s), "family").unwrap_or_default();
                    st.by_family.entry(fam).or_default().insert(name, s);
                }
            }
        } else if n == "master-styles" {
            for m in kids_n(d, Some(sec), "master-page") {
                let Some(name) = oas(d, Some(m), "name").filter(|x| !x.is_empty()) else { continue };
                if st.first_master.is_none() { st.first_master = Some(name.clone()); }
                st.masters.insert(name, m);
            }
        }
    }
}
#[derive(Default, Clone)]
pub(crate) struct Props { pub(crate) para: Rec, pub(crate) text: Rec, pub(crate) cell: Rec, pub(crate) table: Rec, pub(crate) col: Rec, pub(crate) row: Rec, pub(crate) graphic: Rec, pub(crate) style: Rec }   // 【変更 0.9913】graphic は odp
pub(crate) fn add_props(d: &Doc, p: &mut Props, s: usize) {   // スタイル s の段落・文字などの属性を Props に集める
    let mut para = Rec::new();
    attrs_into(d, kid(d, Some(s), "paragraph-properties"), &mut para);
    inherit(&mut p.para, para, &["margin-left", "margin-right", "margin-top", "margin-bottom", "text-indent"]);
    let mut text = Rec::new();
    attrs_into(d, kid(d, Some(s), "text-properties"), &mut text);
    inherit(&mut p.text, text, &["font-size", "font-size-asian", "font-size-complex"]);
    attrs_into(d, kid(d, Some(s), "table-cell-properties"), &mut p.cell);
    attrs_into(d, kid(d, Some(s), "table-properties"), &mut p.table);
    attrs_into(d, kid(d, Some(s), "table-column-properties"), &mut p.col);
    attrs_into(d, kid(d, Some(s), "table-row-properties"), &mut p.row);
    attrs_into(d, kid(d, Some(s), "graphic-properties"), &mut p.graphic);
}
/// 子のスタイルの性質 own を p に重ねる。keys の割合の値は、親から受け継いだ値に対する割合にする
fn inherit(p: &mut Rec, own: Rec, keys: &[&str]) {
    let pct = |v: &str| -> Option<f64> { let n = v.trim().strip_suffix('%')?; let n = n.parse::<f64>().ok()?; if n.is_finite() { Some(n) } else { None } };
    for (k, mut v) in own {
        if keys.contains(&k.as_str()) && let Some(n) = pct(&v) && let Some(base) = rget(p, &k) {
            if let Some(b) = pct(base) { v = format!("{}%", b * n / 100.0); }
            else if let Some(px) = len_px(Some(base)) { v = format!("{}pt", px * 0.75 * n / 100.0); }
        }
        match p.iter_mut().find(|x| x.0 == k) { Some(x) => x.1 = v, None => p.push((k, v)) }
    }
}
/// スタイルの継承をたどって、性質を既定 → 親 → 子の順に重ねる
#[inline(never)]
fn props_of(d: &Doc, st: &St, family: &str, name: Option<&str>, with_default: bool) -> Props {
    let mut p = Props::default();
    let fam = st.by_family.get(family);
    let mut chain: Vec<usize> = Vec::new();
    let mut seen: Vec<String> = Vec::new();
    let mut cur: Option<String> = name.map(|s| s.to_string());
    while let (Some(c), Some(f)) = (cur.clone().filter(|c| !c.is_empty()), fam) {
        if seen.contains(&c) || chain.len() >= 16 { break; }
        let Some(&s) = f.get(&c) else { break };
        seen.push(c);
        chain.insert(0, s);
        cur = oas(d, Some(s), "parent-style-name");
    }
    if with_default && let Some(&def) = st.defaults.get(family) { add_props(d, &mut p, def); }
    for s in chain { add_props(d, &mut p, s); }
    if let (Some(n), Some(f)) = (name.filter(|n| !n.is_empty()), fam) && let Some(&own) = f.get(n) { attrs_into(d, Some(own), &mut p.style); }
    p
}

// ---- 文字の書式 ----
#[derive(Clone)]
pub(crate) struct Chp { pub(crate) b: bool, pub(crate) i: bool, pub(crate) u: f64, pub(crate) strike: bool, pub(crate) sz: f64, pub(crate) color: Option<S>, pub(crate) hl: Option<S>, pub(crate) va: u8, pub(crate) vanish: bool, pub(crate) fa: Option<S>, pub(crate) fe: Option<S>, pub(crate) tt: u8 }
pub(crate) fn base_run() -> Chp { Chp { b: false, i: false, u: 0.0, strike: false, sz: 24.0, color: None, hl: None, va: 0, vanish: false, fa: None, fe: None, tt: 0 } }   // 文字の書式の既定値 (12pt・装飾なし)
fn font_name(st: &St, r: Option<&str>, fam: Option<&str>) -> Option<S> {   // フォントの名前を決める (宣言表にあれば表の名前、無ければ指定どおり)
    let n: Option<String> = match tro(r) {
        Some(r) => Some(st.fonts.get(r).filter(|v| !v.is_empty()).cloned().unwrap_or_else(|| r.to_string())),
        None => tro(fam).map(strip_q),
    };
    clean_font(n.map(|s| us(&s)).as_deref())
}
/// 割合 (/^\s*([\d.]+)%\s*$/) なら base に対する割合 (Number で読めなければ NaN)、長さなら pt
fn pt_of(s: Option<&str>, base: f64) -> Option<f64> {
    let s = tro(s)?;
    let u = us(s);
    let t = trim(&u);
    if t.len() >= 2 && t[t.len() - 1] == 0x25 && t[..t.len() - 1].iter().all(|&c| c == 0x2E || (0x30..=0x39).contains(&c)) {
        return Some(base * crate::base::xml::js_number(&t[..t.len() - 1]) / 100.0);
    }
    len_px(Some(s)).map(|px| px * 0.75)
}
pub(crate) fn apply_text(st: &St, r: &mut Chp, t: &Rec) {   // 文字の性質 t (書体・大きさ・太さ・斜体・線・色など) を、文字の書式 r に重ねる
    let fa = font_name(st, rget(t, "font-name"), rget(t, "font-family"));
    let fe = font_name(st, rget(t, "font-name-asian"), rget(t, "font-family-asian"));
    if fa.is_some() { r.fa = fa; }
    if fe.is_some() { r.fe = fe; }
    let sz = pt_of(rget(t, "font-size-asian"), r.sz / 2.0).or_else(|| pt_of(rget(t, "font-size"), r.sz / 2.0));
    if let Some(sz) = sz && sz > 0.0 { r.sz = js_round(sz * 2.0); }
    if let Some(w) = tro(rget(t, "font-weight-asian")).or(tro(rget(t, "font-weight"))) { r.b = w == "bold" || nums(Some(w), 400.0) >= 600.0; }
    if let Some(it) = tro(rget(t, "font-style-asian")).or(tro(rget(t, "font-style"))) { r.i = it == "italic" || it == "oblique"; }
    if let Some(ul) = tro(rget(t, "text-underline-style")) { r.u = if ul == "none" { 0.0 } else if rget(t, "text-underline-type") == Some("double") { 3.0 } else { 1.0 }; }
    if let Some(lt) = tro(rget(t, "text-line-through-style")) { r.strike = lt != "none"; }
    if let Some(c) = tro(rget(t, "color")) { r.color = hex6(Some(&us(c))); }
    else if rget(t, "use-window-font-color") == Some("true") { r.color = None; }
    if let Some(bg) = tro(rget(t, "background-color")) { r.hl = if bg == "transparent" { None } else { hex6(Some(&us(bg))) }; }
    if let Some(pos) = tro(rget(t, "text-position")) {
        r.va = if pos.starts_with("super") { 1 } else if pos.starts_with("sub") { 2 } else {
            let f = parse_float(pos); let f = if f.is_nan() { 0.0 } else { f };
            if f > 0.0 { 1 } else if f < 0.0 { 2 } else { 0 }
        };
    }
    if rget(t, "display") == Some("none") { r.vanish = true; }
    if let Some(tt) = transform_of(rget(t, "text-transform")) { r.tt = tt; }
}

// ---- 段落の書式 ----
#[derive(Clone, Default)]
pub(crate) struct Pap { pub(crate) jc: Option<f64>, pub(crate) ind_l: Option<f64>, pub(crate) ind_r: Option<f64>, pub(crate) ind_f: Option<f64>, pub(crate) sp_b: Option<f64>, pub(crate) sp_a: Option<f64>, pub(crate) line: Option<f64>, pub(crate) mult: Option<bool>, pub(crate) pbb: bool, pub(crate) pba: bool }
fn nz(v: Option<f64>) -> Option<f64> { v.filter(|x| *x != 0.0 && !x.is_nan()) }   // 0 でも NaN でもない数だけ残す
pub(crate) fn pap_of(p: &Rec) -> Pap {   // 段落の性質 p (揃え・字下げ・行間・前後の間隔・改ページ) から段落の書式 Pap を作る
    let mut pp = Pap::default();
    pp.jc = match rget(p, "text-align") { Some("start") | Some("left") => Some(0.0), Some("center") => Some(1.0), Some("end") | Some("right") => Some(2.0), Some("justify") => Some(3.0), _ => None };
    if pp.jc == Some(3.0) && rget(p, "text-align-last") == Some("justify") { pp.jc = Some(4.0); }
    pp.ind_l = nz(len_tw(rget(p, "margin-left")));
    pp.ind_r = nz(len_tw(rget(p, "margin-right")));
    pp.ind_f = nz(len_tw(rget(p, "text-indent")));
    pp.sp_b = nz(len_tw(rget(p, "margin-top")));
    pp.sp_a = nz(len_tw(rget(p, "margin-bottom")));
    let lh = tro(rget(p, "line-height"));
    let pc = lh.and_then(|lh| {
        let u = us(lh); let t = trim(&u);
        if t.len() >= 2 && t[t.len() - 1] == 0x25 && t[..t.len() - 1].iter().all(|&c| c == 0x2E || (0x30..=0x39).contains(&c)) { Some(crate::base::xml::js_number(&t[..t.len() - 1])) } else { None }
    });
    if let Some(v) = pc { pp.line = Some(js_round(240.0 * v / 100.0)); pp.mult = Some(true); }
    else if let Some(lh) = lh.filter(|l| *l != "normal") { if let Some(t) = nz(len_tw(Some(lh))) { pp.line = Some(-t); pp.mult = Some(false); } }
    else if tro(rget(p, "line-height-at-least")).is_some() && let Some(t) = nz(len_tw(rget(p, "line-height-at-least"))) { pp.line = Some(t); pp.mult = Some(false); }
    if rget(p, "break-before") == Some("page") { pp.pbb = true; }
    pp.pba = rget(p, "break-after") == Some("page");
    pp
}

// ---- 箇条書き ----
#[derive(Clone)]
pub(crate) struct ListLevel { pub(crate) kind: u8, pub(crate) bullet: S, pub(crate) fmt: S, pub(crate) prefix: S, pub(crate) suffix: S, pub(crate) start: f64, pub(crate) ind_l: Option<f64>, pub(crate) ind_f: Option<f64>, pub(crate) display: f64, pub(crate) sync: bool }   // kind: 0 なし・1 記号・2 番号
pub(crate) fn list_level(d: &Doc, st: &St, style: Option<&str>, level: f64) -> Option<ListLevel> {   // リストのスタイル名 style の level の水準 (番号の書式・接頭・接尾・字下げ) を読む。無ければ None
    let ls = *st.lists.get(tro(style)?)?;
    let e = kids(d, Some(ls)).into_iter().find(|&k| nums(oas(d, Some(k), "level").as_deref(), 1.0) == level)?;
    let n = lname(d, e);
    let lp = kid(d, Some(e), "list-level-properties");
    let al = kid(d, lp, "list-level-label-alignment");
    let mut ind_l = len_tw(oas(d, al, "margin-left").as_deref());
    let mut ind_f = len_tw(oas(d, al, "text-indent").as_deref());
    if ind_l.is_none() && lp.is_some() {
        let sb = or0(len_tw(oas(d, lp, "space-before").as_deref())); let mw = or0(len_tw(oas(d, lp, "min-label-width").as_deref()));
        if sb != 0.0 || mw != 0.0 { ind_l = Some(sb + mw); ind_f = Some(-mw); }
    }
    let mut bullet = oas(d, Some(e), "bullet-char").filter(|s| !s.is_empty()).map_or_else(|| us("•"), |s| us(&s));
    // codePointAt(0) (対になっていないサロゲートはその単位)
    let cp = match char::decode_utf16(bullet.iter().copied()).next() { Some(Ok(c)) => c as u32, Some(Err(e)) => e.unpaired_surrogate() as u32, None => 0 };
    if (0xF000..=0xF0FF).contains(&cp) {
        bullet = us(match cp { 0xF0B7 => "•", 0xF0A7 => "▪", 0xF0D8 => "➢", 0xF0FC => "✓", 0xF06F => "○", 0xF0A8 => "◆", 0xF076 => "❖", 0xF0E8 => "➔", _ => "•" });
    }
    let fmt = oas(d, Some(e), "num-format");
    let kind = if n == "list-level-style-bullet" { 1 } else if n == "list-level-style-number" { 2 }
        else if n == "outline-level-style" && (tr(&fmt) || tr(&oas(d, Some(e), "num-prefix")) || tr(&oas(d, Some(e), "num-suffix"))) { 2 } else { 0 };
    Some(ListLevel {
        kind, bullet, fmt: us(fmt.as_deref().unwrap_or("1")),
        prefix: us(&oas(d, Some(e), "num-prefix").unwrap_or_default()), suffix: us(&oas(d, Some(e), "num-suffix").unwrap_or_default()),
        start: nums(oas(d, Some(e), "start-value").as_deref(), 1.0), ind_l, ind_f, display: jmax(1.0, nums(oas(d, Some(e), "display-levels").as_deref(), 1.0)),
        sync: oas(d, Some(e), "num-letter-sync").as_deref() == Some("true"),
    })
}
const ROMAN: [(f64, &str); 13] = [(1000.0, "m"), (900.0, "cm"), (500.0, "d"), (400.0, "cd"), (100.0, "c"), (90.0, "xc"), (50.0, "l"), (40.0, "xl"), (10.0, "x"), (9.0, "ix"), (5.0, "v"), (4.0, "iv"), (1.0, "i")];
const IROHA: &str = "イロハニホヘトチリヌルヲワカヨタレソツネナラムウヰノオクヤマケフコエテアサキユメミシヱヒモセス";
const AIUEO: &str = "アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワヲン";
const AIUEO_H: &str = "ｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾛﾜｦﾝ";
const IROHA_H: &str = "ｲﾛﾊﾆﾎﾍﾄﾁﾘﾇﾙｦﾜｶﾖﾀﾚｿﾂﾈﾅﾗﾑｳヰﾉｵｸﾔﾏｹﾌｺｴﾃｱｻｷﾕﾒﾐｼヱﾋﾓｾｽﾝ";
const FULL: &str = "０１２３４５６７８９";
/// String.fromCharCode (ToUint16)
fn fcc(x: f64) -> u16 { if !x.is_finite() { 0 } else { (x.trunc() as i64).rem_euclid(65536) as u16 } }
fn jsn(n: f64) -> S { us(&js_num_str(n)) }   // 数を JS の String(数) と同じ文字に
/// String(x).replace(/\d/g, c => d[+c])
fn digitwise(x: f64, d: &str) -> S { let dd: Vec<char> = d.chars().collect(); js_num_str(x).chars().map(|c| if let Some(v) = c.to_digit(10) { dd[v as usize] } else { c }).collect::<String>().encode_utf16().collect() }
fn zh_number(n: f64, digits: &str, mult: &str, man: &str, lead10: bool) -> S {   // 漢数字・大字などの位取りの数 (1 以上 1 億未満の整数) を digits・mult・man の字で作る (範囲外は普通の数の文字)
    if !(1.0..1e8).contains(&n) || n != n.floor() { return jsn(n); }
    let dg: Vec<char> = digits.chars().collect(); let ml: Vec<char> = mult.chars().collect();
    let under = |x: f64, lead: bool| -> String {
        let mut out = String::new(); let mut zero = false;
        for i in (0..4).rev() {
            let dv = ((x / 10f64.powi(i)).floor() % 10.0) as usize;
            if dv == 0 { if !out.is_empty() { zero = true; } continue; }
            if zero { out.push(dg[0]); zero = false; }
            if !(dv == 1 && i == 1 && lead && lead10 && out.is_empty()) { out.push(dg[dv]); }
            if i > 0 { out.push(ml[i as usize - 1]); }
        }
        out
    };
    let hi = (n / 10000.0).floor(); let lo = n % 10000.0;
    let mut s = String::new();
    if hi != 0.0 { s.push_str(&under(hi, true)); s.push_str(man); }
    if lo != 0.0 { if hi != 0.0 && lo < 1000.0 { s.push(dg[0]); } s.push_str(&under(lo, hi == 0.0)); }
    us(&s)
}
/// 番号を形式どおりの文字にする (0.9911 までの odt.ts の odfNumber。undefined になる所は None)
pub(crate) fn odf_number(n: f64, fmt: &[u16]) -> Option<S> {
    if fmt.is_empty() { return Some(Vec::new()); }
    let ws = |c: u16| crate::base::xml::js_ws(c);
    // /^(\S+?), \S+?, \S+?, \.\.\.$/
    let m: Option<S> = (|| {
        let tail = us(", ...");
        if fmt.len() < tail.len() || fmt[fmt.len() - tail.len()..] != tail[..] { return None; }
        let body = &fmt[..fmt.len() - tail.len()];
        let sp: Vec<usize> = (0..body.len()).filter(|&i| ws(body[i])).collect();
        if sp.len() != 2 || sp.iter().any(|&i| body[i] != 0x20 || i == 0 || body[i - 1] != 0x2C) { return None; }
        let (x, y, z) = (&body[..sp[0] - 1], &body[sp[0] + 1..sp[1] - 1], &body[sp[1] + 1..]);
        if x.is_empty() || y.is_empty() || z.is_empty() { return None; }
        Some(x.to_vec())
    })();
    let alpha = |up: bool| -> S {
        if !n.is_finite() { return jsn(n); }   // 無限大は引いても減らない
        let mut s: Vec<u16> = Vec::new(); let mut x = n; while x > 0.0 { let r = (x - 1.0) % 26.0; s.insert(0, fcc((if up { 65.0 } else { 97.0 }) + r)); x = ((x - 1.0) / 26.0).floor(); } s };
    let roman = || -> S { if !(1.0..=3999.0).contains(&n) { return jsn(n); } let mut s = String::new(); let mut x = n; for (v, r) in ROMAN { while x >= v { s.push_str(r); x -= v; } } us(&s) };
    let cyc = |t: &str| -> Option<S> { let a: Vec<char> = t.chars().collect(); if n >= 1.0 { let k = (n - 1.0) % a.len() as f64; if k.fract() == 0.0 { Some(us(&a[k as usize].to_string())) } else { None } } else { Some(jsn(n)) } };
    let upto = |t: &str| -> Option<S> { let a: Vec<char> = t.chars().collect(); if n >= 1.0 && n <= a.len() as f64 { if n.fract() == 0.0 { Some(us(&a[n as usize - 1].to_string())) } else { None } } else { Some(jsn(n)) } };
    let circled = || -> S { if (1.0..=20.0).contains(&n) { vec![fcc(0x2460 as f64 + n - 1.0)] } else if (21.0..=35.0).contains(&n) { vec![fcc(0x3251 as f64 + n - 21.0)] } else if (36.0..=50.0).contains(&n) { vec![fcc(0x32B1 as f64 + n - 36.0)] } else { jsn(n) } };
    // 文字の添え字 (UTF-16 の単位。外れや小数は undefined → String(n))
    let at = |t: &str| -> S { let u = us(t); let k = (n - 1.0) % u.len() as f64; if k >= 0.0 && k.fract() == 0.0 && (k as usize) < u.len() { vec![u[k as usize]] } else { jsn(n) } };
    if let Some(m1) = m {
        let key = if m1 == us("壹") && fmt.starts_with(&us("壹, 貳")) { "壹, 貳".to_string() } else { st(&m1) };
        return match key.as_str() {
            "①" => Some(circled()),
            "一" => Some(zh_number(n, "零一二三四五六七八九", "十百千", "万", true)),
            "壹" => Some(zh_number(n, "零壹贰叁肆伍陆柒捌玖", "拾佰仟", "万", false)),
            "壹, 貳" => Some(zh_number(n, "零壹貳參肆伍陸柒捌玖", "拾佰仟", "萬", false)),
            "壱" => {
                if !(1.0..1e8).contains(&n) || n != n.floor() { return Some(jsn(n)); }
                let dd = "零壱弐参四伍六七八九"; let hi = (n / 10000.0).floor(); let lo = n % 10000.0;
                let mut s = Vec::new();
                if hi != 0.0 { s.extend(digitwise(hi, dd)); s.extend(us("萬")); }
                if lo != 0.0 { s.extend(digitwise(lo, dd)); }
                Some(s)
            }
            "ア" => cyc(AIUEO), "ｱ" => cyc(AIUEO_H), "イ" => cyc(&format!("{IROHA}ン")), "ｲ" => cyc(IROHA_H),
            "甲" => upto("甲乙丙丁戊己庚辛壬癸"), "子" => upto("子丑寅卯辰巳午未申酉戌亥"),
            "ㄱ" => cyc("ㄱㄴㄷㄹㅁㅂㅅㅇㅈㅊㅋㅌㅍㅎ"), "가" => cyc("가나다라마바사아자차카타파하"),
            _ => Some(jsn(n)),
        };
    }
    Some(match st(fmt).as_str() {
        "a" => alpha(false), "A" => alpha(true), "i" => roman(),
        "I" => roman().into_iter().map(|c| if (0x61..=0x7A).contains(&c) { c - 32 } else { c }).collect(),
        "①" => circled(), "１" => digitwise(n, FULL), "一" => digitwise(n, "〇一二三四五六七八九"),
        "ア" | "ｱ" => at(AIUEO), "イ" | "ｲ" => at(IROHA),
        _ => jsn(n),
    })
}
/// 番号の文字。style:num-letter-sync="true" の英字は 27 番目から aa・bb・cc …
pub(crate) fn level_number(n: f64, fmt: &[u16], sync: bool) -> Option<S> {
    if sync && (fmt == [0x61] || fmt == [0x41]) && n > 26.0 && n <= 26.0 * 30.0 && n.fract() == 0.0 {
        let k = (n - 1.0) as u32;
        return Some(vec![fmt[0] + (k % 26) as u16; (k / 26 + 1) as usize]);
    }
    odf_number(n, fmt)
}
/// URL の % の書き方を戻す (decodeURIComponent。壊れた書き方ならそのまま)
fn safe_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out: Vec<u8> = Vec::new();
    let mut i = 0;
    let hexv = |c: u8| (c as char).to_digit(16);
    while i < b.len() {
        if b[i] == b'%' {
            let (Some(h), Some(l)) = (b.get(i + 1).and_then(|&c| hexv(c)), b.get(i + 2).and_then(|&c| hexv(c))) else { return s.to_string() };
            out.push((h * 16 + l) as u8); i += 3;
        } else { out.push(b[i]); i += 1; }
    }
    // %xx で作ったバイトの並びが正しい UTF-8 でなければ URIError (元の文字そのもののバイトは正しい)
    match String::from_utf8(out) { Ok(t) => t, Err(_) => s.to_string() }
}

// ---- 用紙 ----
#[derive(Clone)]
struct Sect { cp_end: Option<f64>, pg_w: f64, pg_h: f64, mt: f64, mb: f64, ml: f64, mr: f64, cols: f64, pitch: Option<f64>, vertical: bool }
fn sect_of(d: &Doc, st: &St, master: Option<&str>) -> Sect {   // マスターページ名 master のページの配置 (用紙・余白・段組み・行の格子) を節 Sect にする。無ければ最初のマスターを使う
    let mut s = Sect { cp_end: None, pg_w: 11906.0, pg_h: 16838.0, mt: 1440.0, mb: 1440.0, ml: 1440.0, mr: 1440.0, cols: 1.0, pitch: None, vertical: false };
    let key = tro(master).map(|x| x.to_string()).or(st.first_master.clone().filter(|x| !x.is_empty())).unwrap_or_else(|| "Standard".into());
    let mp = st.masters.get(&key).copied().or_else(|| st.first_master.as_ref().and_then(|f| st.masters.get(f).copied()));
    let lay = mp.and_then(|m| st.layouts.get(&oas(d, Some(m), "page-layout-name").unwrap_or_default()).copied());
    let Some(pp) = kid(d, lay, "page-layout-properties") else { return s };
    let v = |k: &str| len_tw(oas(d, Some(pp), k).as_deref());
    if let Some(x) = nz(v("page-width")) { s.pg_w = x; }
    if let Some(x) = nz(v("page-height")) { s.pg_h = x; }
    let m = v("margin");
    s.mt = v("margin-top").or(m).unwrap_or(s.mt);
    s.mb = v("margin-bottom").or(m).unwrap_or(s.mb);
    s.ml = v("margin-left").or(m).unwrap_or(s.ml);
    s.mr = v("margin-right").or(m).unwrap_or(s.mr);
    let hf = |part: &str, style: &str, edge: &str| -> f64 {
        if mp.is_none() || kid(d, mp, part).is_none() { return f64::NAN; }
        let Some(h) = kid(d, kid(d, lay, style), "header-footer-properties") else { return f64::NAN };
        or0(len_tw(oas(d, Some(h), "min-height").as_deref())) + or0(len_tw(oas(d, Some(h), edge).as_deref()))
    };
    let h = hf("header", "header-style", "margin-bottom"); if !h.is_nan() { s.mt += h; }
    let f = hf("footer", "footer-style", "margin-top"); if !f.is_nan() { s.mb += f; }
    let cols = nums(oas(d, kid(d, Some(pp), "columns"), "column-count").as_deref(), 1.0);
    if cols > 1.0 { s.cols = cols; }
    if oas(d, Some(pp), "writing-mode").is_some_and(|w| w.starts_with("tb")) { s.vertical = true; }
    let grid = oas(d, Some(pp), "layout-grid-mode");
    if grid.as_deref() == Some("line") || grid.as_deref() == Some("both") {
        let h = len_px(oas(d, Some(pp), "layout-grid-base-height").as_deref()); let rb = len_px(oas(d, Some(pp), "layout-grid-ruby-height").as_deref());
        if let Some(h) = nz(h) { s.pitch = Some((h + or0(rb)) * 0.75); }
    }
    s
}

// ---- 本文 ----
#[derive(Clone)]
struct Brc { w: f64, ty: f64, color: Option<S> }   // w = 0 は罫線なし
struct Cell { w: f64, merged: bool, first: bool, vmerge: bool, vrestart: bool, valign: f64, vertical: bool, btlr: Option<bool>, brc: Option<[Brc; 4]>, shd: Option<S> }   // 表のセル 1 つ (幅・横と縦の結合・縦の揃え・縦書き・罫線・塗り)
enum Item { Text(S, usize), Br, Note(usize, usize), Img(usize) }   // 段落の中の 1 つ (Text 文字と書式の番号・Br 改行・Note 注・Img 図)
struct Para { pap: Pap, items: Vec<Item> }   // 段落 1 つ (書式と中の並び)
enum Block { P(usize, f64), Row(Vec<Vec<usize>>, f64, Vec<Cell>, f64) }   // 本文のかたまり (P 段落と表の深さ・Row 表の行)
struct Frame { w: f64, h: f64, obj: Option<usize>, ole: bool, imgs: Vec<(Option<String>, Option<S>)> }   // 図の枠 1 つ (大きさ・中の文書・画像の候補)
const TABLE_DEPTH: usize = 200;   // 表の中の表をたどる深さの上限 (1000 段あまりで部品のスタックが尽きる)
struct Lim { blocks: f64, span: f64, depth: usize, cols: f64, row_repeat: f64, cells: f64, nest_text: usize }   // 段落・列・行の繰り返し・セル・入れ子の上限
#[derive(Clone)]
struct ListCtx { style: Option<String>, level: f64, cont: bool }   // 今の箇条書き (スタイル・段・番号を続けるか)
struct PS { r: usize, pap: Pap, master: Option<String>, list: Option<String> }   // 段落のスタイルを重ねた結果 (文字の書式・段落の書式・ページと箇条書きのスタイル)

struct Ctx<'a> {   // 本文を読む作業の状態
    break_next: bool,
    d: &'a Doc, st: St, lim: Lim,
    chps: Vec<Chp>, paras: Vec<Para>, blocks: Vec<Block>, sects: Vec<Sect>, notes: Vec<S>, txbx: Vec<S>, frames: Vec<Frame>,
    para_count: f64, chars: f64, rows: f64, tables: f64, sub_docs: f64, cell_work: f64, nest_chars: usize,
    para_cache: HashMap<String, PS>, text_cache: HashMap<String, Rec>,
    cur_sect: Sect, first_seen: bool, counters: HashMap<String, Arr>, list_ids: HashMap<String, Arr>,
}

// ---- 空白の扱い (ODF 1.4 Part 3 の 6.1.2) ----
// 段落 (text:p・text:h) の中の空白・タブ・改行は、子の要素をまたいで 1 つの空白にまとめ、段落の頭と末の空白は除く。
// text:s・text:tab・text:line-break と図・注は、空白ではないので、その前後の空白は残る
/// 段落を読む間の空白の状態
pub(crate) struct Ws { skip: bool, pub(crate) trail: bool }   // skip: 次の空白を捨てる (段落の頭か、直前が空白)。trail: 直前が本文の空白 (末なら除く)
impl Ws {
    pub(crate) fn new() -> Ws { Ws { skip: true, trail: false } }   // 段落の始まりの空白の状態
    /// 本文の文字 t の空白をまとめて out に足す
    pub(crate) fn text(&mut self, t: &[u16], out: &mut S) {
        for &c in t {
            if matches!(c, 0x20 | 9 | 13 | 10) { if !self.skip { out.push(0x20); self.skip = true; self.trail = true; } } else { out.push(c); self.skip = false; self.trail = false; }
        }
    }
    /// 空白でないもの (text:s・タブ・改行・図・注) が入った
    pub(crate) fn mark(&mut self) { self.skip = false; self.trail = false; }
}
/// 段落を隠す指定 (text:hidden-paragraph の text:is-hidden="true"。"false" のものが 1 つでもあれば隠さない)
pub(crate) fn hidden_para(d: &Doc, p: usize) -> bool {
    let mut hide = false;
    let mut stk = vec![p];
    while let Some(e) = stk.pop() {
        for c in &d.els[e].kids {
            let Child::E(x) = c else { continue };
            let n = lname(d, *x);
            if n == "hidden-paragraph" { if oas(d, Some(*x), "is-hidden").as_deref() == Some("true") { hide = true; } else { return false; } }
            else if matches!(n.as_str(), "span" | "a" | "meta" | "meta-field" | "ruby" | "ruby-base") { stk.push(*x); }
        }
    }
    hide
}
/// 隠す指定の文字の欄 (text:hidden-text の text:is-hidden="true")
/// 画面に出さない欄: 隠した文字と、埋め込まれたスクリプトの中身 (text:script)
pub(crate) fn hidden_field(d: &Doc, e: usize, name: &str) -> bool { name == "script" || (name == "hidden-text" && oas(d, Some(e), "is-hidden").as_deref() == Some("true")) }
/// 節を隠す指定 (text:display="none"、または "condition" で text:is-hidden="true")
fn hidden_section(d: &Doc, e: usize) -> bool {
    match oas(d, Some(e), "display").as_deref() { Some("none") => true, Some("condition") => oas(d, Some(e), "is-hidden").as_deref() == Some("true"), _ => false }
}
/// fo:text-transform (1 = 大文字、2 = 小文字、3 = 単語の頭を大文字)
pub(crate) fn transform_of(v: Option<&str>) -> Option<u8> { match v { Some("uppercase") => Some(1), Some("lowercase") => Some(2), Some("capitalize") => Some(3), Some("none") => Some(0), _ => None } }
/// 文字を fo:text-transform どおりに変える (start: 単語の頭か)
pub(crate) fn transform(s: S, tt: u8, start: bool) -> S {
    if tt == 0 { return s; }
    let text = String::from_utf16_lossy(&s);
    let mut out = String::with_capacity(text.len());
    let mut head = start;
    for c in text.chars() {
        match tt { 1 => out.extend(c.to_uppercase()), 2 => out.extend(c.to_lowercase()), _ => if head { out.extend(c.to_uppercase()) } else { out.push(c) } }
        head = c.is_whitespace();
    }
    us(&out)
}
/// 表の行か列を、まとまり (table-header-rows・table-row-group など) の中もたどって順に集める
pub(crate) fn table_parts(d: &Doc, t: usize, groups: [&str; 3], leaf: &str) -> Vec<usize> {
    let mut out = Vec::new();
    let mut stk: Vec<(usize, usize)> = vec![(t, 0)];
    while let Some(&(p, i)) = stk.last() {
        let Some(c) = d.els[p].kids.get(i) else { stk.pop(); continue };
        stk.last_mut().unwrap().1 += 1;
        let Child::E(c) = c else { continue };
        let n = lname(d, *c);
        if groups.contains(&n.as_str()) { stk.push((*c, 0)); } else if n == leaf { out.push(*c); }
    }
    out
}
/// ' '.repeat(Math.min(1000, n))
pub(crate) fn spaces(n: f64) -> R<S> {
    let n = jmin(1000.0, n);
    if n.trunc() < 0.0 { return Err(Er::Count(n)); }
    Ok(vec![0x20; n.trunc() as usize])
}
pub(crate) fn attr_num(d: &Doc, e: usize, name: &str, def: f64) -> f64 { nums(oas(d, Some(e), name).as_deref(), def) }   // 要素 e の属性 name を数で返す (無ければ既定値 def)

impl<'a> Ctx<'a> {
    fn para_style(&mut self, name: Option<&str>) -> &PS {   // 段落のスタイル名 name の性質を継承をたどって求め、覚えておく (同じ名前は覚えたものを返す)
        let key = name.unwrap_or("").to_string();
        if !self.para_cache.contains_key(&key) {
            let nm = tro(name).unwrap_or("Standard");
            let p = props_of(self.d, &self.st, "paragraph", Some(nm), true);
            let mut r = base_run();
            apply_text(&self.st, &mut r, &p.text);
            self.chps.push(r);
            let ps = PS { r: self.chps.len() - 1, pap: pap_of(&p.para), master: rget(&p.style, "master-page-name").filter(|s| !s.is_empty()).map(|s| s.into()), list: rget(&p.style, "list-style-name").filter(|s| !s.is_empty()).map(|s| s.into()) };
            self.para_cache.insert(key.clone(), ps);
        }
        &self.para_cache[&key]
    }
    fn text_props(&mut self, name: &str) -> Rec {   // 文字スタイル name の文字の書式を返す (結果は覚えておく)
        if let Some(r) = self.text_cache.get(name) { return r.clone(); }
        let p = props_of(self.d, &self.st, "text", Some(name), false).text;
        self.text_cache.insert(name.into(), p.clone());
        p
    }
    /// 枠 (draw:frame) の手がかりを覚えて番号を返す (画像もグラフも OLE も無い枠は None)
    fn media(&mut self, fr: usize) -> Option<usize> {
        let d = self.d;
        let obj = kid(d, Some(fr), "object");
        let imgs = kids_n(d, Some(fr), "image");
        let ole = kid(d, Some(fr), "object-ole").is_some();
        if obj.is_none() && imgs.is_empty() && !ole { return None; }
        let w = len_px(oas(d, Some(fr), "width").as_deref()).unwrap_or(0.0);
        let h = len_px(oas(d, Some(fr), "height").as_deref()).unwrap_or(0.0);
        let imgs = imgs.into_iter().map(|im| (oas(d, Some(im), "href"), kid(d, Some(im), "binary-data").map(|b| d.text(b)))).collect();
        self.frames.push(Frame { w: or0(Some(w)), h: or0(Some(h)), obj, ole, imgs });
        Some(self.frames.len() - 1)
    }
    /// 脚注の中・テキストボックスの中の文字 (平たい文字にする)。入れ子ごとに文字を持ってくり返しでたどる
    fn flat_text(&self, el: usize) -> R<S> {
        let d = self.d;
        // stk は (要素, 次の子, その深さで作っている文字)、段落の中の空白の状態は ws。段落の外の文字 (字下げの空白、svg:title・svg:desc の説明) は取らない
        let mut stk: Vec<(usize, usize, S)> = vec![(el, 0, Vec::new())];
        let mut ws: Vec<Ws> = Vec::new();
        let mut in_p: Vec<bool> = vec![false];
        loop {
            let top = stk.len() - 1;
            let (e, k) = (stk[top].0, stk[top].1);
            let Some(c) = d.els[e].kids.get(k) else {
                let (e, _, mut s) = stk.pop().unwrap();
                in_p.pop();
                if matches!(lname(d, e).as_str(), "p" | "h") && ws.pop().is_some_and(|w| w.trail) && s.last() == Some(&0x20) { s.pop(); }
                match stk.last_mut() { Some(p) => { p.2.extend(s); continue; } None => return Ok(s) }
            };
            stk[top].1 += 1;
            match c {
                Child::T(t) => {
                    let mut o = std::mem::take(&mut stk[top].2);
                    if in_p[top] && let Some(w) = ws.last_mut() { w.text(t, &mut o); }
                    else if !t.iter().all(|&c| matches!(c, 0x20 | 9 | 13 | 10)) { Ws::new().text(t, &mut o); }   // 段落の外の空白だけの文字は読まない (3.18)
                    stk[top].2 = o;
                }
                Child::C(_) => {}
                Child::E(x) => {
                    let x = *x; let kn = lname(d, x);
                    let depth = stk.len() - 1;   // この要素の深さ
                    match kn.as_str() {
                        "s" => { let sp = spaces(attr_num(d, x, "c", 1.0))?; stk[top].2.extend(sp); if let Some(w) = ws.last_mut() { w.mark(); } }
                        "tab" => { stk[top].2.push(9); if let Some(w) = ws.last_mut() { w.mark(); } }
                        "line-break" => { stk[top].2.push(10); if let Some(w) = ws.last_mut() { w.mark(); } }
                        "note-citation" | "annotation" | "tracked-changes" | "ruby-text" | "title" | "desc" | "binary-data" => {}   // 画像の base64 は本文ではない
                        _ if hidden_field(d, x, &kn) => {}
                        "section" if hidden_section(d, x) => {}
                        _ => {
                            let para = kn == "p" || kn == "h";
                            if para { if hidden_para(d, x) { continue; } let s = &mut stk[top].2; if !s.is_empty() && *s.last().unwrap() != 10 { s.push(10); } }
                            if depth < self.lim.depth {
                                if para { ws.push(Ws::new()); }
                                in_p.push(para || in_p[top]);
                                stk.push((x, 0, Vec::new()));
                            }
                        }
                    }
                }
            }
        }
    }
    /// 段落 1 つ (text:p・text:h)。label は箇条書きの記号・番号
    fn paragraph(&mut self, el: usize, label: Option<S>, lv: Option<&ListLevel>) -> R<Para> {
        let d = self.d;
        let (pr, mut pap) = { let ps = self.para_style(oas(d, Some(el), "style-name").as_deref()); (ps.r, ps.pap.clone()) };
        if let Some(lv) = lv { if lv.ind_l.is_some() { pap.ind_l = lv.ind_l; } if lv.ind_f.is_some() { pap.ind_f = lv.ind_f; } }
        let mut items: Vec<Item> = Vec::new();
        let mut last_r: Option<usize> = None;
        fn push(me: &mut Ctx, items: &mut Vec<Item>, last_r: &mut Option<usize>, s: S, r: usize) {   // 文字列 s を書式 r の本文として items に足す (隠し文字は足さない、同じ書式が続けば前の文字列に連結)
            if s.is_empty() || me.chps[r].vanish { return; }
            me.chars += s.len() as f64;
            if *last_r == Some(r) && let Some(Item::Text(t, _)) = items.last_mut() { t.extend(s); return; }
            items.push(Item::Text(s, r)); *last_r = Some(r);
        }
        // 記号・番号の後ろは半角の空き (U+2002)
    if let Some(mut l) = label.filter(|l| !l.is_empty()) { l.push(0x2002); push(self, &mut items, &mut last_r, l, pr); }
        let mut ws = Ws::new();
        let mut word_start = true;   // 次の字が単語の頭か (fo:text-transform="capitalize")
        let maxd = self.lim.depth;
        // (要素, 次の子, 文字の書式)
        let mut stk: Vec<(usize, usize, usize)> = vec![(el, 0, pr)];
        while let Some(&(e, k, r)) = stk.last() {
            let Some(c) = d.els[e].kids.get(k) else { stk.pop(); continue };
            stk.last_mut().unwrap().1 += 1;
            let depth = stk.len() - 1;
            let x = match c {
                Child::T(t) => {
                    let mut o = Vec::new(); ws.text(t, &mut o);
                    if o.is_empty() { continue; }
                    let tt = self.chps[r].tt;
                    let next = o.last() == Some(&0x20);
                    let o = transform(o, tt, word_start);
                    word_start = next;
                    push(self, &mut items, &mut last_r, o, r);
                    continue;
                }
                Child::C(_) => continue,
                Child::E(x) => *x,
            };
            let kn = lname(d, x);
            let into = |stk: &mut Vec<(usize, usize, usize)>, r2: usize| { if depth < maxd { stk.push((x, 0, r2)); } };
            match kn.as_str() {
                "s" => { let sp = spaces(attr_num(d, x, "c", 1.0))?; push(self, &mut items, &mut last_r, sp, r); ws.mark(); word_start = true; }
                "tab" => { push(self, &mut items, &mut last_r, vec![9], r); ws.mark(); word_start = true; }
                "line-break" => { items.push(Item::Br); last_r = None; ws.mark(); word_start = true; }
                "span" => {
                    let mut r2 = r;
                    if let Some(sn) = oas(d, Some(x), "style-name").filter(|s| !s.is_empty()) {
                        let t = self.text_props(&sn);
                        let mut c2 = self.chps[r].clone();
                        apply_text(&self.st, &mut c2, &t);
                        self.chps.push(c2); r2 = self.chps.len() - 1;
                    }
                    into(&mut stk, r2);
                }
                "a" | "meta" | "ruby" | "ruby-base" | "span-text" => into(&mut stk, r),
                "ruby-text" => {}
                "note" => {
                    let body = kid(d, Some(x), "note-body");
                    let t = match body { Some(b) => trim(&self.flat_text(b)?).to_vec(), None => Vec::new() };
                    self.notes.push(t);
                    items.push(Item::Note(self.notes.len(), r)); last_r = None;
                    ws.mark();
                }
                "frame" => {
                    ws.mark();
                    if let Some(f) = self.media(x) { items.push(Item::Img(f)); last_r = None; }
                    if let Some(tb) = kid(d, Some(x), "text-box") {
                        for inner in desc(d, tb, "frame") { if let Some(f) = self.media(inner) { items.push(Item::Img(f)); last_r = None; } }
                        let t = trim(&self.flat_text(tb)?).to_vec(); if !t.is_empty() { self.txbx.push(t); }
                    }
                }
                "a-frame" | "annotation" | "annotation-end" | "bookmark" | "bookmark-start" | "bookmark-end" | "reference-mark" | "reference-mark-start" | "reference-mark-end"
                | "soft-page-break" | "change" | "change-start" | "change-end" | "toc-mark" | "alphabetical-index-mark" | "line" | "polyline" | "connector" => {}
                _ if hidden_field(d, x, &kn) => {}
                "custom-shape" | "rect" | "ellipse" | "circle" | "caption" | "measure" | "regular-polygon" | "g" | "polygon" | "path" => {
                    ws.mark(); let t = trim(&self.flat_text(x)?).to_vec(); if !t.is_empty() { self.txbx.push(t); } }
                _ => into(&mut stk, r),
            }
        }
        // 段落の末の空白は除く
        if ws.trail && let Some(Item::Text(t, _)) = items.last_mut() && t.last() == Some(&0x20) { t.pop(); self.chars -= 1.0; if t.is_empty() { items.pop(); } }
        Ok(Para { pap, items })
    }
    fn count_only(&mut self, key: &str, level: f64, start: f64) -> R<Arr> {   // 番号 key の水準 level を 1 つ進め、下の水準を消した数の並びを返す
        let mut c = self.counters.get(key).cloned().unwrap_or_default();
        let v = c.get(level - 1.0).unwrap_or(start - 1.0) + 1.0;
        c.set(level - 1.0, v);
        c.set_len(level)?;
        self.counters.insert(key.into(), c.clone());
        Ok(c)
    }
    fn number_label(&mut self, key: &str, level: f64, lv: &ListLevel) -> R<S> {   // 番号付きリストの水準 level の見出しの文字 (接頭・数・接尾) を作る。表示する水準の数 (display) 分の数を . でつなぐ
        let c = self.count_only(key, level, lv.start)?;
        let mut out = lv.prefix.clone();
        let mut dd = jmax(1.0, level - lv.display + 1.0);
        let mut first = true;
        while dd <= level {
            let l2 = if dd == level { Some(lv.clone()) } else { list_level(self.d, &self.st, Some(key), dd) };
            if !first { out.push(0x2E); }
            first = false;
            let (fmt, sync) = l2.map_or_else(|| (us("1"), false), |l| (l.fmt, l.sync));
            if let Some(s) = level_number(c.get(dd - 1.0).unwrap_or(1.0), &fmt, sync) { out.extend(s); }
            dd += 1.0;
        }
        out.extend(lv.suffix.iter().copied());
        Ok(out)
    }
    fn push_para(&mut self, mut p: Para) {   // 段落を足す
        // 前の段落の fo:break-after="page" は、次の段落の前の改ページにする
        if self.break_next { p.pap.pbb = true; }
        self.break_next = p.pap.pba;
        self.paras.push(p);
        if self.blocks.len() as f64 > self.lim.blocks { return; }
        self.blocks.push(Block::P(self.paras.len() - 1, self.para_count));
        self.para_count += 1.0;
    }
    fn master_at(&mut self, el: usize) {   // 要素 el の段落スタイルのマスターページを覚える
        let m = self.para_style(oas(self.d, Some(el), "style-name").as_deref()).master.clone();
        let Some(m) = m else { return };
        if !self.first_seen { self.cur_sect = sect_of(self.d, &self.st, Some(&m)); return; }
        self.cur_sect.cp_end = Some(self.para_count);
        let s = std::mem::replace(&mut self.cur_sect, sect_of(self.d, &self.st, Some(&m)));
        self.sects.push(s);
    }
    fn set_counter(&mut self, style: &str, level: f64, v: f64) { let mut c = self.counters.get(style).cloned().unwrap_or_default(); c.set(level - 1.0, v); self.counters.insert(style.into(), c); }   // 番号つきの並び style の段 level の番号を v にする
    /// 段落・見出し (箇条書きの印と章番号も)。【変更 0.9913】再帰する block から分けた (1 段のスタックを小さくする)
    #[inline(never)]
    fn para_block(&mut self, el: usize, k: &str, list: Option<&ListCtx>) -> R<()> {
        let d = self.d;
        if hidden_para(d, el) { return Ok(()); }
        self.master_at(el);
        self.first_seen = true;
        let sn = oas(d, Some(el), "style-name");
        let own_list = self.para_style(sn.as_deref()).list.clone();
        let mut label: Option<S> = None;
        let mut lv: Option<ListLevel> = None;
        if let Some(l) = list {
            let key = or2(&l.style, &own_list);
            lv = list_level(d, &self.st, key.as_deref(), l.level);
            if l.cont { lv = lv.map(|mut x| { x.ind_f = x.ind_f.map(|_| 0.0); x }); }
            else if let Some(x) = lv.clone() {
                if x.kind == 1 { label = Some(x.bullet.clone()); }
                else if x.kind == 2 { label = Some(self.number_label(&key.unwrap_or_default(), l.level, &x)?); }
            }
        } else if k == "h" && oas(d, Some(el), "is-list-header").as_deref() != Some("true") && own_list.is_none() {
            let level = jmax(1.0, jmin(10.0, attr_num(d, el, "outline-level", 1.0)));
            let olv = list_level(d, &self.st, Some(OUTLINE), level);
            match olv {
                Some(o) if o.kind == 2 => {
                    if oas(d, Some(el), "restart-numbering").as_deref() == Some("true") { let v = attr_num(d, el, "start-value", o.start) - 1.0; self.set_counter(OUTLINE, level, v); }
                    label = Some(self.number_label(OUTLINE, level, &o)?);
                    lv = Some(ListLevel { ind_l: None, ind_f: None, ..o });
                }
                Some(_) => { self.count_only(OUTLINE, level, 1.0)?; }
                None => {}
            }
        }
        let p = self.paragraph(el, label, lv.as_ref())?;
        self.push_para(p);
        Ok(())
    }
    /// 節・索引の中身 (サブ文書のリンクだけの節は、その案内の段落を足して None)。【変更 0.9913】再帰する block から分けた
    #[inline(never)]
    fn section_content(&mut self, el: usize, k: &str) -> Option<Vec<usize>> {
        let d = self.d;
        let src = if k == "section" { kid(d, Some(el), "section-source") } else { None };
        let content: Vec<usize> = kids(d, Some(el)).into_iter().filter(|&c| { let n = lname(d, c); n != "index-title-template" && !n.ends_with("-source") }).collect();
        if let Some(src) = src {
            let has_body = content.iter().any(|&c| !trim(&d.text(c)).is_empty() || lname(d, c) == "table" || !desc(d, c, "frame").is_empty());
            if !has_body {
                let href = oas(d, Some(src), "href").unwrap_or_default();
                let href = href.strip_prefix("../").unwrap_or(&href).to_string();
                let dec = safe_decode(&href);
                let name = if !dec.is_empty() { dec } else { oas(d, Some(el), "name").filter(|s| !s.is_empty()).unwrap_or_else(|| "名前なし".into()) };
                let mut r = base_run(); r.color = Some(us("#666666"));
                self.chps.push(r);
                let t = us(&format!("[サブ文書: {name} (中身はこのファイルに無いため表示できません)]"));
                self.push_para(Para { pap: Pap::default(), items: vec![Item::Text(t, self.chps.len() - 1)] });
                self.sub_docs += 1.0;
                return None;
            }
            self.sub_docs += 1.0;
        }
        Some(content)
    }
    /// 本文の段落・見出し・箇条書き・表・節などの塊を 1 つ読む
    #[inline(never)]
    fn block(&mut self, el: usize, depth: usize, list: Option<ListCtx>) -> R<()> {
        if depth > self.lim.depth || self.blocks.len() as f64 > self.lim.blocks { return Ok(()); }
        let d = self.d;
        let k = lname(d, el);
        if k == "p" || k == "h" { return self.para_block(el, &k, list.as_ref()); }
        if k == "numbered-paragraph" {
            let style = oas(d, Some(el), "style-name");
            let level = jmax(1.0, jmin(10.0, attr_num(d, el, "level", 1.0)));
            let sv = oas(d, Some(el), "start-value");
            if tr(&sv) && tr(&style) { self.set_counter(style.as_deref().unwrap(), level, nums(sv.as_deref(), 1.0) - 1.0); }
            for c in kids(d, Some(el)) { self.block(c, depth + 1, Some(ListCtx { style: style.clone(), level, cont: false }))?; }
            return Ok(());
        }
        if k == "list" {
            let style = or2(&oas(d, Some(el), "style-name"), &list.as_ref().and_then(|l| l.style.clone()));
            let level = list.as_ref().map_or(1.0, |l| l.level + 1.0);
            let cont = oas(d, Some(el), "continue-list");
            if list.is_none() && tr(&cont) && tr(&style) && let Some(a) = self.list_ids.get(cont.as_deref().unwrap()) { let a = a.slice(); self.counters.insert(style.clone().unwrap(), a); }
            if list.is_none() && oas(d, Some(el), "continue-numbering").as_deref() != Some("true") && !tr(&cont) && tr(&style) { self.counters.remove(style.as_deref().unwrap()); }
            for item in kids(d, Some(el)) {
                let ik = lname(d, item);
                if ik != "list-item" && ik != "list-header" { continue; }
                let sv = oas(d, Some(item), "start-value");
                if tr(&sv) && tr(&style) { self.set_counter(style.as_deref().unwrap(), level, nums(sv.as_deref(), 1.0) - 1.0); }
                let mut first = true;
                for c in kids(d, Some(item)) {
                    let cn = lname(d, c);
                    let lc = ListCtx { style: style.clone(), level, cont: false };
                    if cn == "list" { self.block(c, depth + 1, Some(lc))?; }
                    else if first && ik == "list-item" { self.block(c, depth + 1, Some(lc))?; first = false; }
                    else { self.block(c, depth + 1, if cn == "p" || cn == "h" { Some(ListCtx { cont: true, ..lc }) } else { None })?; }
                }
            }
            let xid = oas(d, Some(el), "id");
            if list.is_none() && tr(&xid) && tr(&style) { let a = self.counters.get(style.as_deref().unwrap()).map_or_default(|a| a.slice()); self.list_ids.insert(xid.unwrap(), a); }
            return Ok(());
        }
        if k == "table" { return self.table(el, depth); }
        if matches!(k.as_str(), "section" | "index-body" | "table-of-content" | "illustration-index" | "table-index" | "object-index" | "user-index" | "alphabetical-index" | "bibliography" | "change-start" | "deletion") {
            if k == "deletion" || (k == "section" && hidden_section(d, el)) { return Ok(()); }
            let Some(content) = self.section_content(el, &k) else { return Ok(()) };
            for c in content { self.block(c, depth + 1, None)?; }
            return Ok(());
        }
        if k == "index-title" { for c in kids(d, Some(el)) { self.block(c, depth + 1, None)?; } return Ok(()); }
        if k == "a" { for c in kids(d, Some(el)) { self.block(c, depth + 1, None)?; } return Ok(()); }   // draw:a (図形を包むリンク)
        if k == "frame" && let Some(f) = self.media(el) { self.push_para(Para { pap: Pap::default(), items: vec![Item::Img(f)] }); }
        Ok(())
    }
    /// セル 1 つの書式 (罫線・塗り・揃え・縦書き) と結合の列・行の数。【変更 0.9913】再帰する table から分けた
    #[inline(never)]
    fn cell_fmt(&self, ce: usize, col: usize, w: f64) -> (Cell, f64, f64) {
        let d = self.d;
        let cp = props_of(d, &self.st, "table-cell", oas(d, Some(ce), "style-name").as_deref(), true);
        let cs = jmax(1.0, jmin(jmin(self.lim.span, self.lim.cols - col as f64), attr_num(d, ce, "number-columns-spanned", 1.0)));
        let rs = jmax(1.0, jmin(self.lim.span, attr_num(d, ce, "number-rows-spanned", 1.0)));
        let all4 = rget(&cp.cell, "border").map(|s| s.to_string());
        let side = |s: &str| doc_border(rget(&cp.cell, &format!("border-{s}")).map(|x| x.to_string()).or(all4.clone()).as_deref());
        let wm = tro(rget(&cp.para, "writing-mode")).or(tro(rget(&cp.cell, "writing-mode")));
        let bg = tro(rget(&cp.cell, "background-color"));
        let va = rget(&cp.cell, "vertical-align");
        let shd = bg.filter(|b| *b != "transparent").and_then(|b| hex6(Some(&us(b))));
        (Cell {
            w, merged: false, first: cs > 1.0, vmerge: rs > 1.0, vrestart: rs > 1.0,
            valign: if va == Some("middle") { 1.0 } else if va == Some("bottom") { 2.0 } else { 0.0 },
            vertical: wm.is_some_and(|w| w.starts_with("tb") || w.starts_with("bt")), btlr: Some(wm == Some("bt-lr")),
            brc: Some([side("top"), side("left"), side("bottom"), side("right")]), shd,
        }, cs, rs)
    }
    /// 表
    #[inline(never)]
    // 【変更 0.9913】書式 (Props) は Box に置く (入れ子の表をたどる再帰の 1 段のスタックを小さくする。部品のスタックは 64 KB)
    fn table(&mut self, el: usize, depth: usize) -> R<()> {
        let d = self.d;
        self.tables += 1.0;
        let tp = Box::new(props_of(d, &self.st, "table", oas(d, Some(el), "style-name").as_deref(), true));
        let left = or0(len_tw(rget(&tp.table, "margin-left")));
        // 列の幅 (列のまとまりの入れ子はくり返しでたどる)
        let mut widths: Vec<f64> = Vec::new();
        let mut stk = vec![kids(d, Some(el)).into_iter()];   /* 【変更】子の並びは 1 度だけ作る (1 つ進むたびに作り直して、行数の 2 乗だった) */
        while let Some(top) = stk.last_mut() {
            let Some(c) = top.next() else { stk.pop(); continue };
            let kn = lname(d, c);
            if kn == "table-columns" || kn == "table-header-columns" || kn == "table-column-group" { stk.push(kids(d, Some(c)).into_iter()); continue; }
            if kn != "table-column" { continue; }
            let rep = jmax(1.0, jmin(self.lim.cols, attr_num(d, c, "number-columns-repeated", 1.0)));
            let cp = Box::new(props_of(d, &self.st, "table-column", oas(d, Some(c), "style-name").as_deref(), true));
            let w = or0(len_tw(rget(&cp.col, "column-width")));
            let mut i = 0.0;
            while i < rep && (widths.len() as f64) < self.lim.cols { widths.push(w); i += 1.0; }
        }
        // 行 (見出しの行・行のまとまりも)
        let mut row_els: Vec<usize> = Vec::new();
        let mut stk = vec![kids(d, Some(el)).into_iter()];   /* 【変更】子の並びは 1 度だけ作る (1 つ進むたびに作り直して、行数の 2 乗だった) */
        while let Some(top) = stk.last_mut() {
            let Some(c) = top.next() else { stk.pop(); continue };
            let kn = lname(d, c);
            if kn == "table-rows" || kn == "table-header-rows" || kn == "table-row-group" { stk.push(kids(d, Some(c)).into_iter()); }
            else if kn == "table-row" { let rep = jmax(1.0, jmin(self.lim.row_repeat, attr_num(d, c, "number-rows-repeated", 1.0))); let mut i = 0.0; while i < rep { row_els.push(c); i += 1.0; } }
        }
        let n_cols = (widths.len().max(1)) as f64;
        if widths.is_empty() || widths.iter().all(|&w| w == 0.0) {
            let total = nz(len_tw(rget(&tp.table, "width"))).unwrap_or(9000.0);
            let w = js_round(total / n_cols);
            for i in 0..n_cols as usize { if i < widths.len() { widths[i] = w; } else { widths.push(w); } }
        }
        // 縦の結合で覆われる所: 列 → (残りの行数, 結合の左端の列か)
        let mut v_cover: HashMap<usize, (f64, bool)> = HashMap::new();
        let mut cell_count = 0.0;
        for row in row_els {
            if self.blocks.len() as f64 > self.lim.blocks || self.cell_work > self.lim.blocks || cell_count > self.lim.cells { return Ok(()); }
            let rp = Box::new(props_of(d, &self.st, "table-row", oas(d, Some(row), "style-name").as_deref(), true));
            let row_h = nz(len_tw(rget(&rp.row, "row-height"))).or(nz(len_tw(rget(&rp.row, "min-row-height")))).unwrap_or(0.0);
            let mut cells: Vec<Cell> = Vec::new();
            let mut paras: Vec<Vec<usize>> = Vec::new();
            let mut next_v: Vec<(usize, (f64, bool))> = Vec::new();
            let mut col = 0usize;
            for ce in kids(d, Some(row)) {
                let kn = lname(d, ce);
                if kn != "table-cell" && kn != "covered-table-cell" { continue; }
                let rep = jmax(1.0, jmin(self.lim.cols, attr_num(d, ce, "number-columns-repeated", 1.0)));
                let mut rep_cps: Option<Vec<usize>> = None;
                let mut r = 0.0;
                while r < rep && (col as f64) < self.lim.cols && self.cell_work <= self.lim.blocks {
                    r += 1.0;
                    let w = nz(widths.get(col).copied()).or(nz(widths.last().copied())).unwrap_or(1440.0);
                    if kn == "covered-table-cell" {
                        let vc = v_cover.get(&col).copied();
                        let vm = vc.is_some_and(|v| v.0 > 0.0);
                        if vm { v_cover.get_mut(&col).unwrap().0 -= 1.0; }
                        let horiz = if vm { !vc.unwrap().1 } else { cells.last().is_some_and(|p| p.first || p.merged) };
                        cells.push(Cell { w, merged: horiz, first: false, vmerge: vm && vc.unwrap().1, vrestart: false, valign: 0.0, vertical: false, btlr: None, brc: None, shd: None });
                        paras.push(Vec::new());
                        col += 1;
                        continue;
                    }
                    let (cell, cs, rs) = self.cell_fmt(ce, col, w);
                    if rs > 1.0 { let mut j = 0.0; while j < cs { next_v.push((col + j as usize, (rs - 1.0, j == 0.0))); j += 1.0; } }
                    cells.push(cell);
                    let save = self.blocks.len();
                    if let Some(rc) = &rep_cps {
                        let cps = rc.clone();
                        self.cell_work += cps.len() as f64 + 1.0;
                        paras.push(cps);
                        col += 1;
                        continue;
                    }
                    let mut cps: Vec<usize> = Vec::new();
                    for c in kids(d, Some(ce)) {
                        if lname(d, c) == "table" {
                            if depth >= TABLE_DEPTH { continue; }
                            self.table(c, depth + 1)?;
                            let inner: Vec<Block> = self.blocks.drain(save..).collect();
                            for b in inner {
                                match b {
                                    Block::P(pi, _) => cps.push(pi),
                                    Block::Row(rc, ..) => {
                                        // 【追加 0.9912】並べ直した文字は文書全体で lim.nest_text 字まで (入れ子の表と繰り返しを重ねると
                                        // 数十 KB の文書が数億字になり、部品のメモリーが尽きる。0.9911 の TypeScript は文字の長さの上限で止まるか、1 GB 余りの文字を作った)
                                        let room = self.lim.nest_text.saturating_sub(self.nest_chars);
                                        let mut t: S = Vec::new();
                                        'row: for (ci, cc) in rc.iter().enumerate() {
                                            if ci > 0 { t.push(9); }
                                            for (pi, &p) in cc.iter().enumerate() {
                                                if pi > 0 { t.push(0x20); }
                                                for it in &self.paras[p].items { if let Item::Text(s, _) = it { t.extend(s.iter().take(room.saturating_sub(t.len()) + 1).copied()); } }
                                                if t.len() > room { break 'row; }
                                            }
                                        }
                                        if t.len() > room { t.truncate(room); if t.last().is_some_and(|&c| (0xD800..0xDC00).contains(&c)) { t.pop(); } }
                                        self.nest_chars += t.len();
                                        self.chps.push(base_run());
                                        self.paras.push(Para { pap: Pap::default(), items: vec![Item::Text(t, self.chps.len() - 1)] });
                                        cps.push(self.paras.len() - 1);
                                    }
                                }
                            }
                            continue;
                        }
                        let before = self.blocks.len();
                        self.block(c, depth + 1, None)?;
                        let got: Vec<Block> = self.blocks.drain(before..).collect();
                        for b in got { if let Block::P(pi, _) = b { cps.push(pi); self.para_count -= 1.0; } }
                    }
                    self.cell_work += cps.len() as f64 + 1.0;
                    if rep > 1.0 { rep_cps = Some(cps.clone()); }
                    paras.push(cps);
                    col += 1;
                }
            }
            for (c, v) in next_v { v_cover.insert(c, v); }
            cell_count += cells.len() as f64;
            if matches!(oas(d, Some(row), "visibility").as_deref(), Some("collapse") | Some("filter")) { continue; }
            self.blocks.push(Block::Row(paras, left, cells, row_h));
            self.rows += 1.0;
        }
        Ok(())
    }
}
/// セルの罫線 ("0.5pt solid #000000") → (w は 1/8 pt)
fn doc_border(s: Option<&str>) -> Brc {
    let zero = Brc { w: 0.0, ty: 0.0, color: None };
    let Some(s) = tro(s) else { return zero };
    let u = us(s);
    let t = trim(&u);
    let low = st(t).to_ascii_lowercase();
    if low == "none" || low == "hidden" { return zero; }
    let (mut w, mut ty, mut color) = (0.5, 1.0, Some(us("#000000")));
    // trim().split(/\s+/) (空の文字は [""])
    let mut parts: Vec<S> = Vec::new();
    let mut cur: S = Vec::new();
    for &c in t { if crate::base::xml::js_ws(c) { if !cur.is_empty() { parts.push(std::mem::take(&mut cur)); } } else { cur.push(c); } }
    parts.push(cur);
    for x in parts {
        if x.first() == Some(&0x23) { if let Some(c) = hex6(Some(&x)) { color = Some(c); } continue; }
        if eq(&x, "double") { ty = 3.0; continue; }
        let xs = st(&x);
        if let Some(px) = len_px(Some(&xs)) && xs.chars().any(|c| c.is_ascii_digit()) { w = px * 0.75; }
    }
    if w <= 0.0 { return zero; }
    Brc { w: jmax(1.0, js_round(w * 8.0)), ty, color }
}

// ---- JSON ----
fn jopt_s(s: &mut String, v: &Option<S>) { match v { Some(x) => json_str(s, x), None => s.push_str("null") } }   // 文字か null を JSON に足す
/// 文字の書式 (DocChp) の JSON
pub(crate) fn chp_json(s: &mut String, r: &Chp) {
    s.push_str("{\"b\":"); jb(s, r.b); s.push_str(",\"i\":"); jb(s, r.i); s.push_str(",\"u\":"); json_num(s, r.u);
    s.push_str(",\"strike\":"); jb(s, r.strike); s.push_str(",\"sz\":"); json_num(s, r.sz);
    s.push_str(",\"color\":"); jopt_s(s, &r.color); s.push_str(",\"hl\":"); jopt_s(s, &r.hl);
    s.push_str(",\"va\":"); json_num(s, r.va as f64); s.push_str(",\"vanish\":"); jb(s, r.vanish);
    s.push_str(",\"fA\":"); jopt_s(s, &r.fa); s.push_str(",\"fE\":"); jopt_s(s, &r.fe);
    s.push_str(",\"spec\":false,\"pic\":null,\"istdC\":0}");
}
pub(crate) fn jb(s: &mut String, b: bool) { s.push_str(if b { "true" } else { "false" }); }   // 真偽を JSON の true/false で足す
fn pap_json(s: &mut String, p: &Pap) {   // 段落の書式を JSON で足す
    s.push_str("{\"istd\":0");
    let mut f = |k: &str, v: Option<f64>| if let Some(v) = v { s.push_str(",\""); s.push_str(k); s.push_str("\":"); json_num(s, v); };
    f("jc", p.jc); f("indL", p.ind_l); f("indR", p.ind_r); f("indF", p.ind_f); f("spB", p.sp_b); f("spA", p.sp_a);
    if let Some(l) = p.line { if l.is_nan() { s.push_str(",\"line\":\"NaN\""); } else { s.push_str(",\"line\":"); json_num(s, l); } }
    if let Some(m) = p.mult { s.push_str(",\"mult\":"); jb(s, m); }
    if p.pbb { s.push_str(",\"pbb\":true"); }
    s.push('}');
}
fn brc_json(s: &mut String, b: &Brc) {   // 罫線を JSON で足す (太さ 0 は罫線なし)
    if b.w == 0.0 { s.push_str("{\"w\":0,\"type\":0,\"ico\":0}"); return; }
    s.push_str("{\"w\":"); json_num(s, b.w); s.push_str(",\"type\":"); json_num(s, b.ty); s.push_str(",\"ico\":0,\"color\":"); jopt_s(s, &b.color); s.push('}');
}
fn cell_json(s: &mut String, c: &Cell) {   // セルを JSON で足す
    s.push_str("{\"w\":"); json_num(s, c.w);
    s.push_str(",\"merged\":"); jb(s, c.merged); s.push_str(",\"first\":"); jb(s, c.first); s.push_str(",\"vmerge\":"); jb(s, c.vmerge);
    s.push_str(",\"vrestart\":"); jb(s, c.vrestart); s.push_str(",\"valign\":"); json_num(s, c.valign); s.push_str(",\"vertical\":"); jb(s, c.vertical);
    if let Some(b) = c.btlr { s.push_str(",\"btlr\":"); jb(s, b); }
    match &c.brc { None => s.push_str(",\"brc\":null"), Some(b) => { s.push_str(",\"brc\":{\"t\":"); brc_json(s, &b[0]); s.push_str(",\"l\":"); brc_json(s, &b[1]); s.push_str(",\"b\":"); brc_json(s, &b[2]); s.push_str(",\"r\":"); brc_json(s, &b[3]); s.push('}'); } }
    if let Some(x) = &c.shd { s.push_str(",\"shd\":"); json_str(s, x); }
    s.push('}');
}
fn sect_json(s: &mut String, x: &Sect) {   // 節 (セクション) を JSON で足す
    s.push_str("{\"cpEnd\":"); match x.cp_end { Some(v) => json_num(s, v), None => s.push_str("null") }
    for (k, v) in [("pgW", x.pg_w), ("pgH", x.pg_h), ("mT", x.mt), ("mB", x.mb), ("mL", x.ml), ("mR", x.mr), ("cols", x.cols)] { s.push_str(",\""); s.push_str(k); s.push_str("\":"); json_num(s, v); }
    s.push_str(",\"pitch\":"); match x.pitch { Some(v) => json_num(s, v), None => s.push_str("null") }
    if x.vertical { s.push_str(",\"vertical\":true"); }
    s.push('}');
}

/// OpenDocument の文書を読む。flat = 1 なら content が 1 つの XML (fodt) で、styles・meta も同じ文書から読む。
/// styles・meta は長さ 0 なら無い。lim = [段落と行の数, 結合の数, 入れ子の深さ, 列の数, 行の繰り返し, 1 つの表のセルの数]。
/// 戻り値: 0 = 結果 (JSON) を置いた、-1 = 根から壊れている、-2 = 本文が無い、-4 = フラット XML の根が違う、-6 = 文書でない種類 (結果に種類の名前)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn odt_read(cp: *const u16, cn: usize, sp: *const u16, sn: usize, mp: *const u16, mn: usize, flat: u32, lim: *const f64) -> i32 { unsafe {
    let l = std::slice::from_raw_parts(lim, 7);
    let lim = Lim { blocks: l[0], span: l[1], depth: l[2] as usize, cols: l[3], row_repeat: l[4], cells: l[5], nest_text: l[6] as usize };
    let mut c = parse(slice(cp, cn));
    let broken = c.broken;
    let Some(croot) = c.root.filter(|&r| !bad_root(&c, r)) else { return -1 };
    if flat == 1 {
        if !eq(&c.els[croot].local, "document") { return -4; }
        if let Some(k) = oas(&c, Some(croot), "mimetype").and_then(|m| kind_of_mime(&m))
            && k != "odt" && k != "odm" { set_result(k.into_bytes()); return -6; }
    }
    let meta = if flat == 1 { meta_json(&c) } else if mn > 0 { let m = parse(slice(mp, mn)); if m.root.is_some_and(|r| !bad_root(&m, r)) { meta_json(&m) } else { "{}".into() } } else { "{}".into() };
    let sroot = if flat != 1 && sn > 0 {
        let sd = parse(slice(sp, sn));
        if sd.root.is_some_and(|r| !bad_root(&sd, r)) { append_doc(&mut c, sd) } else { None }
    } else { None };
    let d = &c;
    let mut st = St::default();
    if let Some(sr) = sroot { collect_styles(d, &mut st, sr); }
    collect_styles(d, &mut st, croot);
    let Some(text_el) = kid(d, kid(d, Some(croot), "body"), "text") else { return -2 };
    let first = sect_of(d, &st, None);
    let mut x = Ctx { break_next: false,
        d, st, lim, chps: Vec::new(), paras: Vec::new(), blocks: Vec::new(), sects: Vec::new(), notes: Vec::new(), txbx: Vec::new(), frames: Vec::new(),
        para_count: 0.0, chars: 0.0, rows: 0.0, tables: 0.0, sub_docs: 0.0, cell_work: 0.0, nest_chars: 0, para_cache: HashMap::new(), text_cache: HashMap::new(),
        cur_sect: first, first_seen: false, counters: HashMap::new(), list_ids: HashMap::new(),
    };
    let mut err: Option<Er> = None;
    for ch in kids(d, Some(text_el)) {
        let k = lname(d, ch);
        if matches!(k.as_str(), "sequence-decls" | "variable-decls" | "user-field-decls" | "tracked-changes" | "forms") { continue; }
        if let Err(e) = x.block(ch, 0, None) { err = Some(e); break; }
    }
    let mut s = String::with_capacity(1 << 16);
    s.push_str("{\"broken\":"); jb(&mut s, broken);
    if let Some(e) = err {
        s.push_str(",\"err\":");
        // JS が同じ操作 (' '.repeat(n)・配列の length = n) をして、そのブラウザーの RangeError を投げる
        match e { Er::Count(n) => { s.push_str("{\"count\":"); json_num(&mut s, n); } Er::Len(n) => { s.push_str("{\"len\":"); json_num(&mut s, n); } }
        s.push('}');
        s.push('}');
        set_result(s.into_bytes());
        return 0;
    }
    x.cur_sect.cp_end = None;
    let last = x.cur_sect.clone();
    x.sects.push(last);
    s.push_str(",\"chps\":[");
    for (i, r) in x.chps.iter().enumerate() {
        if i > 0 { s.push(','); }
        chp_json(&mut s, r);
    }
    s.push_str("],\"paras\":[");
    for (i, p) in x.paras.iter().enumerate() {
        if i > 0 { s.push(','); }
        s.push_str("{\"P\":"); pap_json(&mut s, &p.pap); s.push_str(",\"items\":[");
        for (j, it) in p.items.iter().enumerate() {
            if j > 0 { s.push(','); }
            match it {
                Item::Text(t, r) => { s.push_str("{\"text\":"); json_str(&mut s, t); s.push_str(",\"R\":"); json_num(&mut s, *r as f64); s.push('}'); }
                Item::Br => s.push_str("{\"br\":true}"),
                Item::Note(n, r) => { s.push_str("{\"note\":"); json_num(&mut s, *n as f64); s.push_str(",\"R\":"); json_num(&mut s, *r as f64); s.push('}'); }
                Item::Img(f) => { s.push_str("{\"img\":"); json_num(&mut s, *f as f64); s.push('}'); }
            }
        }
        s.push_str("]}");
    }
    s.push_str("],\"blocks\":[");
    for (i, b) in x.blocks.iter().enumerate() {
        if i > 0 { s.push(','); }
        match b {
            Block::P(pi, cp) => { s.push_str("{\"p\":"); json_num(&mut s, *pi as f64); s.push_str(",\"cpEnd\":"); json_num(&mut s, *cp); s.push('}'); }
            Block::Row(cells, left, tap, row_h) => {
                s.push_str("{\"row\":[");
                for (ci, cc) in cells.iter().enumerate() { if ci > 0 { s.push(','); } s.push('['); for (k, p) in cc.iter().enumerate() { if k > 0 { s.push(','); } json_num(&mut s, *p as f64); } s.push(']'); }
                s.push_str("],\"left\":"); json_num(&mut s, *left); s.push_str(",\"rowH\":"); json_num(&mut s, *row_h); s.push_str(",\"cells\":[");
                for (ci, c) in tap.iter().enumerate() { if ci > 0 { s.push(','); } cell_json(&mut s, c); }
                s.push_str("]}");
            }
        }
    }
    s.push_str("],\"sects\":[");
    for (i, x2) in x.sects.iter().enumerate() { if i > 0 { s.push(','); } sect_json(&mut s, x2); }
    s.push_str("],\"notes\":[");
    for (i, n) in x.notes.iter().enumerate() { if i > 0 { s.push(','); } json_str(&mut s, n); }
    s.push_str("],\"txbx\":[");
    for (i, n) in x.txbx.iter().enumerate() { if i > 0 { s.push(','); } json_str(&mut s, n); }
    s.push_str("],\"frames\":[");
    for (i, f) in x.frames.iter().enumerate() {
        if i > 0 { s.push(','); }
        s.push_str("{\"w\":"); json_num(&mut s, f.w); s.push_str(",\"h\":"); json_num(&mut s, f.h); s.push_str(",\"ole\":"); jb(&mut s, f.ole);
        s.push_str(",\"obj\":");
        match f.obj {
            Some(o) => { let (a, b) = d.els[o].span; s.push('['); json_num(&mut s, a as f64); s.push(','); if b == usize::MAX { s.push_str("null"); } else { json_num(&mut s, b as f64); } s.push(','); jstr(&mut s, &ns_decls(d, o)); s.push(']'); }
            None => s.push_str("null"),
        }
        s.push_str(",\"imgs\":[");
        for (k, (h, b)) in f.imgs.iter().enumerate() {
            if k > 0 { s.push(','); }
            s.push('['); match h { Some(h) => jstr(&mut s, h), None => s.push_str("null") } s.push(','); jopt_s(&mut s, b); s.push(']');
        }
        s.push_str("]}");
    }
    s.push_str("],\"stats\":{\"chars\":"); json_num(&mut s, x.chars);
    s.push_str(",\"paragraphs\":"); json_num(&mut s, x.para_count); s.push_str(",\"rows\":"); json_num(&mut s, x.rows);
    s.push_str(",\"tables\":"); json_num(&mut s, x.tables); s.push_str(",\"notes\":"); json_num(&mut s, x.notes.len() as f64);
    s.push_str(",\"sections\":"); json_num(&mut s, x.sects.len() as f64); s.push_str(",\"subDocs\":"); json_num(&mut s, x.sub_docs);
    s.push_str("},\"meta\":"); s.push_str(&meta);
    s.push('}');
    set_result(s.into_bytes());
    0
}}

