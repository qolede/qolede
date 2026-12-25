//! 【追加 0.10988】Visio の図面のページを描く物 (線・面・文字・画像) にする (src/office-core/visio/model.ts の layoutPage・Resolver・
//! 形の行の点の列・色・線の模様・テーマの色 (theme.ts の themeColor・themeStyle) から移した。0.10987 の TypeScript は tests/unit/ref/visio-10988/)。
//!
//! 図面 (VDoc) は JS が数の並び (f64) と文字 (UTF-16、全部をつないだもの。数の並びでは [位置, 長さ]) に詰めて渡す (model.ts の packDoc)。図形は 1 つの表に並べ、子・マスター・ページは番号で指す
//! (同じ図形を同じ番号で指すので、JS の物の同一と同じ)。結果も数の並び (OUT_F64) と文字 (RESULT、UTF-16LE) で返す。
//! 三角関数と hypot は JS の Math を import して呼び、値を前と同じにする。数の書き方 (toFixed・String) は jsutil.rs。

use crate::acis::{atan2, cos, hypot2, sin};
use crate::jsutil::js_to_fixed_push;
use crate::xml::{eq, js_number, js_ws, trim};

type S = Vec<u16>;   // UTF-16 の文字
const PX: f64 = 96.0;
const PI: f64 = std::f64::consts::PI;
type M = [f64; 6];   // 2×3 の変換の行列
type Pt = [f64; 2];   // 点 (x・y)
const ID: M = [1.0, 0.0, 0.0, 1.0, 0.0, 0.0];

// ---- 入力 (文字は入力の文字を指すだけで写さない) ----
type T<'a> = &'a [u16];   // UTF-16 の文字 (写さずに指す)
type Cells<'a> = Vec<(T<'a>, T<'a>)>;   // セルの (名前, 値) の並び
struct Row<'a> { t: T<'a>, del: bool, cells: Cells<'a> }   // 節の行 1 つ (型・消されたか・セル)
struct Sec<'a> { n: T<'a>, ix: T<'a>, del: bool, cells: Cells<'a>, rows: Vec<(T<'a>, Row<'a>)> }   // 節 1 つ (名前・番号・消されたか・セル・行)
struct Shape<'a> {   // 図形 1 つ (種類・元のマスター・スタイル・セル・文字・子・貼った物)
    ty: T<'a>, master: Option<f64>, master_shape: Option<f64>, ls: Option<f64>, fs: Option<f64>, ts: Option<f64>,
    cells: Cells<'a>, secs: Vec<(T<'a>, Sec<'a>)>, text: Option<Vec<(T<'a>, T<'a>, T<'a>)>>, kids: Vec<usize>, foreign: Option<f64>, geom_own: bool, fields: Option<Vec<T<'a>>>,
}
struct Style<'a> { id: f64, ls: Option<f64>, fs: Option<f64>, ts: Option<f64>, cells: Cells<'a>, secs: Vec<(T<'a>, Sec<'a>)> }
/// マスター: 図形の数と、1 つだけのときのその図形 (引くのはそれだけ)、ID → 図形 (JS が引かれる ID だけ詰める)
struct Master { id: f64, n_shapes: usize, first: Option<usize>, by_id: Vec<(f64, usize)> }
struct Page<'a> { id: f64, back: Option<f64>, cells: Cells<'a>, secs: Vec<(T<'a>, Sec<'a>)>, shapes: Vec<usize> }   // ページ 1 枚 (背景のページ・セル・図形)
struct Fill<'a> { color: Option<T<'a>>, ph: bool, tint: f64, shade: f64, w: f64 }   // テーマの塗りか線 1 つ (色・差し替えの色か・明るさ・太さ)
struct Theme<'a> { colors: Vec<Option<T<'a>>>, variations: Vec<Vec<T<'a>>>, fills: Vec<Fill<'a>>, lines: Vec<Fill<'a>>, var_styles: Vec<Vec<(f64, f64)>> }   // テーマ (色・変化形の色・塗り・線・変化形の書式)
struct Doc<'a> { colors: Vec<(f64, T<'a>)>, fonts: Vec<(f64, T<'a>)>, theme: Option<Theme<'a>>, styles: Vec<Style<'a>>, shapes: Vec<Shape<'a>>, masters: Vec<Master>, pages: Vec<Page<'a>> }   // JS から受け取った文書 (packDoc の並びを読んだもの)

struct In<'a> { n: &'a [f64], p: usize, s: &'a [u16] }   // JS の渡した数と文字の並びの読み手
impl<'a> In<'a> {
    fn f(&mut self) -> f64 { let v = self.n.get(self.p).copied().unwrap_or(0.0); self.p += 1; v }   // 次の数を 1 つ読む (足りなければ 0)
    fn u(&mut self) -> usize { let v = self.f(); if v >= 0.0 && v.is_finite() { v as usize } else { 0 } }   // 次の数を番号として読む (負・有限でない数は 0)
    /// 文字 [位置, 長さ] (位置は文字の並びの中)
    fn s(&mut self) -> T<'a> { let o = self.u(); let l = self.u(); let e = o.saturating_add(l).min(self.s.len()); &self.s[o.min(e)..e] }
    fn os(&mut self) -> Option<T<'a>> { if self.n.get(self.p).is_some_and(|&v| v < 0.0) { self.p += 2; None } else { Some(self.s()) } }   // 文字を読む (位置が負なら「無し」で 2 語飛ばして None)
    fn opt(&mut self) -> Option<f64> { if self.f() == 0.0 { None } else { Some(self.f()) } }   // 有無の旗を読み、あれば数を読む
    fn b(&mut self) -> bool { self.f() != 0.0 }   // 真偽を 1 つ読む (0 以外が真)
    fn cells(&mut self) -> Cells<'a> { let n = self.u(); (0..n).map(|_| (self.s(), self.s())).collect() }   // セルの並び (名前と値の文字) を読む
    fn secs(&mut self) -> Vec<(T<'a>, Sec<'a>)> {   // 節 (セクション) の並びを読む
        let n = self.u();
        (0..n).map(|_| {
            let k = self.s();
            let (sn, ix, del, cells) = (self.s(), self.s(), self.b(), self.cells());
            let rn = self.u();
            let rows = (0..rn).map(|_| { let rk = self.s(); let (t, del, cells) = (self.s(), self.b(), self.cells()); (rk, Row { t, del, cells }) }).collect();
            (k, Sec { n: sn, ix, del, cells, rows })
        }).collect()
    }
    fn idxs(&mut self) -> Vec<usize> { let n = self.u(); (0..n).map(|_| self.u()).collect() }   // 添字の並びを読む
    fn fill(&mut self, line: bool) -> Fill<'a> { Fill { color: self.os(), ph: self.b(), tint: self.f(), shade: self.f(), w: if line { self.f() } else { 0.0 } } }   // 塗り (色・色の置き換え・濃淡・線の太さ) を読む (line なら太さも読む)
}
fn read_doc<'a>(n: &'a [f64], s: &'a [u16]) -> Doc<'a> {   // JS が詰めた数の並び n と文字 s を読んで Doc (色・書体・テーマ・形・ページ) に戻す
    let mut r = In { n, p: 0, s };
    let nc = r.u(); let colors = (0..nc).map(|_| (r.f(), r.s())).collect();
    let nf = r.u(); let fonts = (0..nf).map(|_| (r.f(), r.s())).collect();
    let theme = if r.b() {
        let nc = r.u(); let colors = (0..nc).map(|_| r.os()).collect();
        let nv = r.u(); let variations = (0..nv).map(|_| { let k = r.u(); (0..k).map(|_| r.s()).collect() }).collect();
        let nfl = r.u(); let fills = (0..nfl).map(|_| r.fill(false)).collect();
        let nl = r.u(); let lines = (0..nl).map(|_| r.fill(true)).collect();
        let nvs = r.u(); let var_styles = (0..nvs).map(|_| { let k = r.u(); (0..k).map(|_| (r.f(), r.f())).collect() }).collect();
        Some(Theme { colors, variations, fills, lines, var_styles })
    } else { None };
    let nst = r.u();
    let styles = (0..nst).map(|_| Style { id: r.f(), ls: r.opt(), fs: r.opt(), ts: r.opt(), cells: r.cells(), secs: r.secs() }).collect();
    let nsh = r.u();
    let shapes = (0..nsh).map(|_| {
        let ty = r.s();
        let (master, master_shape, ls, fs, ts) = (r.opt(), r.opt(), r.opt(), r.opt(), r.opt());
        let cells = r.cells(); let secs = r.secs();
        let tn = r.f();
        let text = if tn < 0.0 { None } else { Some((0..tn as usize).map(|_| (r.s(), r.s(), r.s())).collect()) };
        let kids = r.idxs();
        let fo = r.f();
        let foreign = if fo < 0.0 { None } else { Some(fo) };
        let geom_own = r.b();
        let fl = r.f();
        let fields = if fl < 0.0 { None } else { Some((0..fl as usize).map(|_| r.s()).collect()) };
        Shape { ty, master, master_shape, ls, fs, ts, cells, secs, text, kids, foreign, geom_own, fields }
    }).collect();
    let nm = r.u();
    let masters = (0..nm).map(|_| { let id = r.f(); let n_shapes = r.u(); let fi = r.f(); let first = if fi < 0.0 { None } else { Some(fi as usize) }; let nb = r.u(); let by_id = (0..nb).map(|_| (r.f(), r.u())).collect(); Master { id, n_shapes, first, by_id } }).collect();
    let np = r.u();
    let pages = (0..np).map(|_| Page { id: r.f(), back: r.opt(), cells: r.cells(), secs: r.secs(), shapes: r.idxs() }).collect();
    Doc { colors, fonts, theme, styles, shapes, masters, pages }
}

// ---- JS の値の決まり ----
fn get<'a>(c: &[(T<'a>, T<'a>)], k: &[u16]) -> Option<T<'a>> { c.iter().find(|(x, _)| *x == k).map(|(_, v)| *v) }   // セルの並びから名前 k の値
/// get の名前を &str で (u16 に直さずに比べる)
fn gets<'a>(c: &[(T<'a>, T<'a>)], k: &str) -> Option<T<'a>> { c.iter().find(|(x, _)| eq(x, k)).map(|(_, v)| *v) }
fn get_sec<'b, 'a>(c: &'b [(T<'a>, Sec<'a>)], k: &[u16]) -> Option<&'b Sec<'a>> { c.iter().find(|(x, _)| *x == k).map(|(_, v)| v) }   // 節の並び c から名前 k のものを探す
fn get_row<'b, 'a>(c: &'b [(T<'a>, Row<'a>)], k: &[u16]) -> Option<&'b Row<'a>> { c.iter().find(|(x, _)| *x == k).map(|(_, v)| v) }   // 行の並び c から名前 k のものを探す
fn u(s: &str) -> S { s.encode_utf16().collect() }   // &str を UTF-16 の列にする
fn cat(a: &[u16], b: &str) -> S { let mut v = a.to_vec(); v.extend(b.encode_utf16()); v }   // 文字をつなぐ
/// num (null・空は d、Number が有限でなければ d)
fn num(v: Option<&[u16]>, d: f64) -> f64 { match v { None => d, Some(x) if x.is_empty() => d, Some(x) => { let n = js_number(x); if n.is_finite() { n } else { d } } } }
fn js_max(a: f64, b: f64) -> f64 { if a.is_nan() || b.is_nan() { f64::NAN } else if a > b { a } else if b > a { b } else if a == 0.0 && b == 0.0 { if a.is_sign_negative() && b.is_sign_negative() { -0.0 } else { 0.0 } } else { a } }   // JS の Math.max (NaN は NaN、+0 は -0 より大きい)
fn js_min(a: f64, b: f64) -> f64 { if a.is_nan() || b.is_nan() { f64::NAN } else if a < b { a } else if b < a { b } else if a == 0.0 && b == 0.0 { if a.is_sign_negative() || b.is_sign_negative() { -0.0 } else { 0.0 } } else { a } }   // JS の Math.min と同じ (NaN があれば NaN、-0 は 0 より小さい)
/// ToInt32
fn to_i32(v: f64) -> i32 {
    if !v.is_finite() { return 0; }
    let t = v.trunc();
    let m = t.rem_euclid(4294967296.0);
    (if m >= 2147483648.0 { m - 4294967296.0 } else { m }) as i32
}
fn is_digits(s: &[u16]) -> bool { !s.is_empty() && s.iter().all(|&c| (0x30..=0x39).contains(&c)) }   // 空でなく全部 ASCII の数字か
fn hex_ok(c: u16) -> bool { (0x30..=0x39).contains(&c) || (0x41..=0x46).contains(&c) || (0x61..=0x66).contains(&c) }   // 16 進の字か
fn upper_ascii(s: &[u16]) -> S { s.iter().map(|&c| if (0x61..=0x7A).contains(&c) { c - 32 } else { c }).collect() }   // ASCII の小文字を大文字にする

const DEFAULT_COLORS: [&str; 24] = [
    "#000000", "#FFFFFF", "#FF0000", "#00FF00", "#0000FF", "#FFFF00", "#FF00FF", "#00FFFF",
    "#800000", "#008000", "#000080", "#808000", "#800080", "#008080", "#C0C0C0", "#E6E6E6",
    "#CDCDCD", "#B3B3B3", "#9A9A9A", "#808080", "#666666", "#4D4D4D", "#333333", "#1A1A1A",
];
/// colorOf
fn color_of(v: Option<&[u16]>, colors: &[(f64, T)], d: Option<S>) -> Option<S> {
    let Some(v) = v else { return d };
    let s = trim(v);
    if s.len() == 7 && s[0] == 0x23 && s[1..].iter().all(|&c| hex_ok(c)) { return Some(upper_ascii(s)); }
    if s.len() == 4 && s[0] == 0x23 && s[1..].iter().all(|&c| hex_ok(c)) { return Some(upper_ascii(&[0x23, s[1], s[1], s[2], s[2], s[3], s[3]])); }
    if let Some(m) = rgb_fn(s) {
        let mut o = u("#");
        for x in m { let n = js_min(255.0, js_number(&x)); let h = format!("{:02x}", n as u32); o.extend(upper_ascii(&u(&h))); }
        return Some(o);
    }
    if is_digits(s) {
        let i = js_number(s);
        if let Some((_, c)) = colors.iter().find(|(k, _)| *k == i) && !c.is_empty() { return Some(c.to_vec()); }
        if i.fract() == 0.0 && i >= 0.0 && i < 24.0 { return Some(u(DEFAULT_COLORS[i as usize])); }
        return d;
    }
    d
}
/// /^RGB\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)$/i
fn rgb_fn(s: &[u16]) -> Option<[S; 3]> {
    let up = upper_ascii(s);
    if up.len() < 4 || up[..4] != u("RGB(")[..] { return None; }
    let mut i = 4;
    let ws = |i: &mut usize| { while *i < s.len() && js_ws(s[*i]) { *i += 1; } };
    let mut out: Vec<S> = Vec::new();
    for k in 0..3 {
        ws(&mut i);
        let a = i;
        while i < s.len() && (0x30..=0x39).contains(&s[i]) { i += 1; }
        if i == a { return None; }
        out.push(s[a..i].to_vec());
        ws(&mut i);
        let want = if k < 2 { 0x2C } else { 0x29 };
        if i >= s.len() || s[i] != want { return None; }
        i += 1;
    }
    if i != s.len() { return None; }
    Some([out[0].clone(), out[1].clone(), out[2].clone()])
}
/// Number の 16 進 (toString(16)) は 0〜255 の整数だけ (Math.min(255, +x) の x は数字だけ)
fn dash_of(p: f64, w: f64, o: &mut String) -> bool {
    if p <= 1.0 { return false; }
    let uw = js_max(1.0, w);
    let pats: &[f64] = match p {
        x if x == 2.0 => &[4.0, 3.0], x if x == 3.0 => &[1.0, 3.0], x if x == 4.0 => &[4.0, 3.0, 1.0, 3.0], x if x == 5.0 => &[4.0, 3.0, 1.0, 3.0, 1.0, 3.0],
        x if x == 6.0 => &[8.0, 3.0, 4.0, 3.0], x if x == 7.0 => &[10.0, 3.0], x if x == 8.0 => &[10.0, 3.0, 1.0, 3.0], x if x == 9.0 => &[2.0, 2.0],
        x if x == 10.0 => &[1.0, 2.0], x if x == 11.0 => &[3.0, 2.0, 1.0, 2.0], x if x == 12.0 => &[3.0, 2.0, 1.0, 2.0, 1.0, 2.0], x if x == 13.0 => &[6.0, 2.0, 3.0, 2.0],
        x if x == 14.0 => &[8.0, 2.0], x if x == 15.0 => &[8.0, 2.0, 1.0, 2.0], x if x == 16.0 => &[12.0, 4.0], _ => &[4.0, 3.0],
    };
    for (i, x) in pats.iter().enumerate() { if i > 0 { o.push(' '); } js_to_fixed_push(o, x * uw, 2); }
    true
}

// ---- テーマ (theme.ts の themeColor・themeStyle・adjust) ----
fn theme_color<'a>(t: &Theme<'a>, idx: f64, variation: f64) -> Option<T<'a>> {   // テーマの色の番号を色に (100 からは、選んだ変化形の色)
    if idx >= 0.0 && idx < 100.0 { return arr(&t.colors, idx).copied().flatten(); }
    let v = arr(&t.variations, variation).or_else(|| t.variations.first());
    let Some(v) = v else { return t.colors.get(2).copied().flatten() };
    let k = if idx >= 200.0 { idx - 200.0 } else { idx - 100.0 };
    arr(v, k).copied()
}
/// 配列の添字 (整数で範囲の中だけ。-0 は 0)
fn arr<T>(a: &[T], i: f64) -> Option<&T> { if i >= 0.0 && i.fract() == 0.0 && i < a.len() as f64 { a.get(i as usize) } else { None } }
fn adjust(hex: &[u16], tint: f64, shade: f64) -> S {   // 色 hex (#RRGGBB) に明るさの係数 tint と暗さの係数 shade を掛けて新しい色の文字にする (どちらも 1 なら変えない)
    if tint == 1.0 && shade == 1.0 { return hex.to_vec(); }
    let n = parse_int16(&hex[hex.len().min(1)..]);
    let ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(|c| {
        let mut x = c as f64 * shade;
        x = 255.0 - (255.0 - x) * tint;
        js_max(0.0, js_min(255.0, js_round(x)))
    });
    let mut o = u("#");
    for c in ch { let s = if c.is_nan() { "NaN".to_string() } else { format!("{:x}", c as i64) }; let s = if s.len() < 2 { format!("{s:0>2}") } else { s }; o.extend(upper_ascii(&u(&s))); }
    o
}
fn js_round(x: f64) -> f64 { if !x.is_finite() { return x; } let f = x.floor(); let r = if x - f >= 0.5 { f + 1.0 } else { f }; if r == 0.0 && (x < 0.0 || (x == 0.0 && x.is_sign_negative())) { -0.0 } else { r } }   // JS の Math.round と同じ (-0 も)
/// parseInt(s, 16) の整数 (int32 の & に使う。読めなければ NaN → 0)
fn parse_int16(s: &[u16]) -> i64 {
    let t = trim(s);
    let (neg, t) = match t.first() { Some(0x2D) => (true, &t[1..]), Some(0x2B) => (false, &t[1..]), _ => (false, t) };
    let t = if t.len() >= 2 && t[0] == 0x30 && (t[1] == 0x78 || t[1] == 0x58) { &t[2..] } else { t };
    let mut v: f64 = 0.0; let mut any = false;
    for &c in t { let d = match c { 0x30..=0x39 => c - 0x30, 0x41..=0x46 => c - 0x41 + 10, 0x61..=0x66 => c - 0x61 + 10, _ => break }; v = v * 16.0 + d as f64; any = true; }
    if !any { return 0; }
    to_i32(if neg { -v } else { v }) as i64
}
fn theme_style(t: &Theme, line: bool, matrix: f64, base: Option<T>, var_style: f64) -> (Option<S>, Option<f64>) {   // テーマの塗り・線の様式を matrix の番号から選び (100 以上は変化の様式から)、(色, 太さ) を返す。様式が無ければ元の色 base を使う
    let mut idx = matrix;
    if matrix >= 100.0 {
        let vs = arr(&t.var_styles, var_style).or_else(|| t.var_styles.first());
        let e = vs.and_then(|v| arr(v, matrix - 100.0));
        idx = match e { Some(e) => if line { e.1 } else { e.0 }, None => 0.0 };
    }
    let list = if line { &t.lines } else { &t.fills };
    let e = if idx >= 1.0 { arr(list, idx - 1.0) } else { None };
    let Some(e) = e else { return (base.map(|b| b.to_vec()), None) };
    let c = if e.ph { base } else { e.color.filter(|x| !x.is_empty()).or(base) };
    let c = c.filter(|x| !x.is_empty());
    (c.map(|c| adjust(c, e.tint, e.shade)), if line { Some(e.w) } else { None })
}

// ---- 値の引き方 (Resolver) ----
#[derive(Clone, Copy, PartialEq)]
enum Kind { Line, Fill, Text }
fn starts_any(s: &str, ps: &[&str]) -> bool { ps.iter().any(|p| s.starts_with(p)) }   // s が ps のどれかで始まるか
fn style_kind(c: &str) -> Option<Kind> {   // セルの名前から、書式の種類 (線・塗り・文字) を決める
    if starts_any(c, &["Line", "BeginArrow", "EndArrow", "Rounding", "LineCap", "CompoundType", "QuickStyleLine"]) { return Some(Kind::Line); }
    if starts_any(c, &["Fill", "Shdw", "QuickStyleFill", "QuickStyleShadow", "QuickStyleVariation", "QuickStyleType"]) { return Some(Kind::Fill); }
    if starts_any(c, &["QuickStyleFont"]) { return Some(Kind::Text); }
    if starts_any(c, &["Txt", "VerticalAlign", "LeftMargin", "RightMargin", "TopMargin", "BottomMargin", "TextBkgnd", "TextDirection", "DefaultTabStop"]) { return Some(Kind::Text); }
    None
}
fn sec_style_kind(n: &[u16]) -> Option<Kind> { if eq(n, "Character") || eq(n, "Paragraph") || eq(n, "Tabs") { Some(Kind::Text) } else { None } }   // 区画の名前が文字の書式の区画なら Text
/// rowCell (区画 1 つに行がいくつもの形と、区画が行ごとの形)
fn row_cell<'a>(secs: &[(T<'a>, Sec<'a>)], n: &[u16], ix: &[u16], row: Option<&[u16]>, name: &str) -> Option<T<'a>> {
    if let Some(one) = get_sec(secs, &cat(n, ":"))
        && let Some(r) = get_row(&one.rows, row.unwrap_or(ix)) && !r.del && let Some(v) = gets(&r.cells, name) { return Some(v); }
    let mut k = cat(n, ":"); k.extend_from_slice(ix);
    if let Some(sec) = get_sec(secs, &k) && !sec.del && let Some(v) = gets(&sec.cells, name) { return Some(v); }
    None
}
struct Res<'a> { d: &'a Doc<'a> }   // セルの値を、マスター・スタイルまでたどって引く道具
impl<'a> Res<'a> {
    fn base_of(&self, s: usize, master_of: Option<f64>) -> Option<usize> {   // 図形 s の元になるマスターの図形を探す
        let sh = &self.d.shapes[s];
        let mid = sh.master.or(master_of)?;
        let m = self.d.masters.iter().find(|m| m.id == mid)?;
        if let Some(ms) = sh.master_shape { return m.by_id.iter().find(|(k, _)| *k == ms).map(|(_, v)| *v); }
        if sh.master.is_some() { return if m.n_shapes == 1 { m.first } else { None }; }
        None
    }
    fn from_style(&self, mut id: Option<f64>, kind: Kind, name: &str, sec: Option<(&[u16], &[u16], Option<&[u16]>)>) -> Option<T<'a>> {   // 様式の番号 id から、親の様式の鎖 (64 段まで・輪は断つ) をたどって、名前 name のセルの値を探す
        let mut seen: Vec<f64> = Vec::new();
        while let Some(i) = id {
            if seen.contains(&i) || seen.len() >= 64 { break; }
            seen.push(i);
            let st = self.d.styles.iter().find(|s| s.id == i)?;
            let v = match sec { Some((n, ix, row)) => row_cell(&st.secs, n, ix, row, name), None => gets(&st.cells, name) };
            if v.is_some() { return v; }
            id = match kind { Kind::Line => st.ls, Kind::Fill => st.fs, Kind::Text => st.ts };
        }
        None
    }
    fn style_id_of(&self, chain: &[usize], k: Kind) -> Option<f64> {   // 図形の連なり chain をたどって、種類 k の書式の番号を探す
        for &s in chain { let sh = &self.d.shapes[s]; let v = match k { Kind::Line => sh.ls, Kind::Fill => sh.fs, Kind::Text => sh.ts }; if v.is_some() { return v; } }
        None
    }
    fn cell(&self, chain: &[usize], name: &str) -> Option<T<'a>> {   // 図形の連なりをたどってセル name の値を探す (無ければ書式から)
        for &s in chain { if let Some(v) = gets(&self.d.shapes[s].cells, name) { return Some(v); } }
        let k = style_kind(name)?;
        self.from_style(self.style_id_of(chain, k), k, name, None)
    }
    fn row_cell(&self, chain: &[usize], n: &[u16], ix: &[u16], row: Option<&[u16]>, name: &str) -> Option<T<'a>> {   // 図形の連なりをたどって、節 n・行 ix の行のセル name の値を探す
        let mut key = cat(n, ":"); key.extend_from_slice(ix);
        for &s in chain {
            let secs = &self.d.shapes[s].secs;
            if get_sec(secs, &key).is_some_and(|x| x.del) { return None; }
            if let Some(v) = row_cell(secs, n, ix, row, name) { return Some(v); }
        }
        let k = sec_style_kind(n)?;
        self.from_style(self.style_id_of(chain, k), k, name, Some((n, ix, row)))
    }
    fn chain_of(&self, s: usize, master_of: Option<f64>) -> Vec<usize> {   // 形 s の継承の鎖 (自分 → マスターの形 → …、8 段まで) の番号の並びを返す
        let mut out = vec![s];
        let (mut cur, mut mo) = (s, master_of);
        while out.len() < 8 {
            let Some(b) = self.base_of(cur, mo) else { break };
            if out.contains(&b) { break; }
            out.push(b);
            mo = None;
            cur = b;
        }
        out
    }
    /// geometry: 形の区画を番号の順に、行を継承して並べる。返すのは区画ごとの (区画の並び, 行の並び (種類, 行の並び))
    fn geometry(&self, chain: &[usize]) -> Vec<(Vec<Option<&'a Sec<'a>>>, Vec<(T<'a>, Vec<Option<&'a Row<'a>>>)>)> {
        let mut chain = chain;
        if let Some(own) = chain.iter().position(|&s| self.d.shapes[s].geom_own) { chain = &chain[..own + 1]; }
        let mut keys: Vec<T<'a>> = Vec::new();
        for &s in chain { for (_, sec) in &self.d.shapes[s].secs { if eq(sec.n, "Geometry") && !keys.contains(&sec.ix) { keys.push(sec.ix); } } }
        keys.sort_by(|a, b| num_cmp(a, b));
        let mut out = Vec::new();
        for ix in keys {
            let key = { let mut k = u("Geometry:"); k.extend_from_slice(ix); k };
            let secs: Vec<Option<&'a Sec<'a>>> = chain.iter().map(|&s| get_sec(&self.d.shapes[s].secs, &key)).collect();
            if secs.iter().any(|x| x.is_some_and(|x| x.del))
                && let Some(first) = secs.iter().find_map(|x| *x) && first.del { continue; }
            let mut rkeys: Vec<T<'a>> = Vec::new();
            for sx in secs.iter().flatten() { for (k, _) in &sx.rows { if !rkeys.contains(k) { rkeys.push(k); } } }
            rkeys.sort_by(|a, b| num_cmp(a, b));
            let mut rows = Vec::new();
            for rk in rkeys {
                let rs: Vec<Option<&'a Row<'a>>> = secs.iter().map(|sx| sx.and_then(|sx| get_row(&sx.rows, rk))).collect();
                let Some(first) = rs.iter().find_map(|r| *r) else { continue };
                if first.del { continue; }
                let t: T<'a> = rs.iter().flatten().find(|r| !r.t.is_empty()).map(|r| r.t).unwrap_or(&[]);
                rows.push((t, rs));
            }
            out.push((secs, rows));
        }
        out
    }
}
/// (a, b) => num(a, 0) - num(b, 0) の比べ方 (num は有限なので差の符号で決まる)
fn num_cmp(a: &[u16], b: &[u16]) -> std::cmp::Ordering {
    let d = num(Some(a), 0.0) - num(Some(b), 0.0);
    if d < 0.0 { std::cmp::Ordering::Less } else if d > 0.0 { std::cmp::Ordering::Greater } else { std::cmp::Ordering::Equal }
}
fn sec_cell<'a>(secs: &[Option<&Sec<'a>>], n: &str) -> Option<T<'a>> { secs.iter().flatten().find_map(|s| gets(&s.cells, n)) }   // 節の並びからセル n の値を探す
fn row_c<'a>(rs: &[Option<&Row<'a>>], n: &str) -> Option<T<'a>> { rs.iter().flatten().find_map(|r| gets(&r.cells, n)) }   // 行の並びからセル n の値を探す

// ---- 行列と形 ----
fn mul(m1: &M, m2: &M) -> M {   // 2 つの行列を掛ける
    [
        m2[0] * m1[0] + m2[2] * m1[1], m2[1] * m1[0] + m2[3] * m1[1],
        m2[0] * m1[2] + m2[2] * m1[3], m2[1] * m1[2] + m2[3] * m1[3],
        m2[0] * m1[4] + m2[2] * m1[5] + m2[4], m2[1] * m1[4] + m2[3] * m1[5] + m2[5],
    ]
}
fn apply(m: &M, x: f64, y: f64) -> Pt { [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]] }   // 変換 m (2x3) を点 (x, y) にかける
fn xform_of<'a>(g: &dyn Fn(&str) -> Option<T<'a>>) -> M {   // 形の位置・大きさ・回転・反転のセル (PinX・Width・LocPinX・Angle・FlipX など) から、形の座標を親の座標へ移す 2×3 の行列を作る
    let n = |k: &str, d: f64| num(g(k), d);
    let w = n("Width", 0.0); let h = n("Height", 0.0);
    let px = n("PinX", 0.0); let py = n("PinY", 0.0);
    let lx = n("LocPinX", w / 2.0); let ly = n("LocPinY", h / 2.0);
    let ang = n("Angle", 0.0);
    let fx = if n("FlipX", 0.0) != 0.0 { -1.0 } else { 1.0 }; let fy = if n("FlipY", 0.0) != 0.0 { -1.0 } else { 1.0 };
    let (cs, sn) = (cos(ang), sin(ang));
    let mut m: M = [1.0, 0.0, 0.0, 1.0, -lx, -ly];
    m = mul(&m, &[fx, 0.0, 0.0, fy, 0.0, 0.0]);
    m = mul(&m, &[cs, sn, -sn, cs, 0.0, 0.0]);
    mul(&m, &[1.0, 0.0, 0.0, 1.0, px, py])
}
const SEG: f64 = 32.0;
fn circle3(p1: Pt, p2: Pt, p3: Pt) -> Option<Pt> {   // 3 点を通る円の中心 (一直線なら None)
    let (ax, ay, bx, by, cx, cy) = (p1[0], p1[1], p2[0], p2[1], p3[0], p3[1]);
    let d = 2.0 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
    if d.abs() < 1e-12 { return None; }
    let (a2, b2, c2) = (ax * ax + ay * ay, bx * bx + by * by, cx * cx + cy * cy);
    Some([(a2 * (by - cy) + b2 * (cy - ay) + c2 * (ay - by)) / d, (a2 * (cx - bx) + b2 * (ax - cx) + c2 * (bx - ax)) / d])
}
/// 点の列と、配列の外 (添字 -1) に置かれた点 (JS の out[out.length - 1] = p3 が空の配列に当たったとき。to の「最後の点」に効く)
struct Pts { v: Vec<Pt>, ghost: Option<Pt> }
fn pts(v: Vec<Pt>) -> Pts { Pts { v, ghost: None } }   // 点の並びを Pts にする
fn arc3(p1: Pt, p2: Pt, p3: Pt) -> Pts {   // 3 点 (始点・通過点・終点) を通る円弧を折れ線の点にする。3 点が一直線なら終点だけ返す
    let Some(c) = circle3(p1, p2, p3) else { return pts(vec![p3]) };
    let r = hypot2(p1[0] - c[0], p1[1] - c[1]);
    let a1 = atan2(p1[1] - c[1], p1[0] - c[0]);
    let a2 = atan2(p2[1] - c[1], p2[0] - c[0]); let a3 = atan2(p3[1] - c[1], p3[0] - c[0]);
    let ccw = |a: f64| { let mut x = a - a1; while x < 0.0 { x += 2.0 * PI; } while x >= 2.0 * PI { x -= 2.0 * PI; } x };
    let mut sweep = ccw(a3);
    if ccw(a2) > sweep { sweep -= 2.0 * PI; }
    if sweep.abs() < 1e-9 { sweep = 2.0 * PI; }
    let n = js_max(2.0, js_min(SEG * 2.0, (sweep.abs() / (PI / 16.0)).ceil()));
    let mut out: Vec<Pt> = Vec::new();
    let mut i = 1.0;
    while i <= n { let a = a1 + sweep * i / n; out.push([c[0] + r * cos(a), c[1] + r * sin(a)]); i += 1.0; }
    if let Some(l) = out.last_mut() { *l = p3; Pts { v: out, ghost: None } } else { Pts { v: out, ghost: Some(p3) } }
}
fn arc_bow(p1: Pt, p3: Pt, bow: f64) -> Pts {   // 始め p1・終わり p3・ふくらみ bow の弧を点の並びにする
    if bow.abs() < 1e-9 { return pts(vec![p3]); }
    let (mx, my) = ((p1[0] + p3[0]) / 2.0, (p1[1] + p3[1]) / 2.0);
    let (dx, dy) = (p3[0] - p1[0], p3[1] - p1[1]);
    let len = hypot2(dx, dy);
    if len < 1e-12 { return pts(vec![p3]); }
    let (nx, ny) = (dy / len, -dx / len);
    arc3(p1, [mx + nx * bow, my + ny * bow], p3)
}
fn ell_arc(p1: Pt, ctl: Pt, p3: Pt, ang: f64, ecc: f64) -> Pts {   // 傾き ang・扁平率 ecc の楕円弧を 3 点から点の並びにする
    let ecc = if !ecc.is_finite() || ecc.abs() < 1e-9 { 1.0 } else { ecc };
    let (cs, sn) = (cos(ang), sin(ang));
    let fwd = |p: Pt| -> Pt { [p[0] * cs + p[1] * sn, ecc * (p[1] * cs - p[0] * sn)] };
    let back = |p: Pt| -> Pt { let (x, y) = (p[0], p[1] / ecc); [x * cs - y * sn, x * sn + y * cs] };
    pts(arc3(fwd(p1), fwd(ctl), fwd(p3)).v.into_iter().map(back).collect())   // map は配列の外の点を写さない
}
fn ellipse(c: Pt, a: Pt, b: Pt) -> Vec<Pt> {   // 中心 c と 2 つの共役な半径の端 a・b から楕円の点の並びを作る
    let (ux, uy, vx, vy) = (a[0] - c[0], a[1] - c[1], b[0] - c[0], b[1] - c[1]);
    let n = SEG * 2.0;
    let mut out = Vec::new();
    let mut i = 0.0;
    while i <= n { let t = 2.0 * PI * i / n; out.push([c[0] + ux * cos(t) + vx * sin(t), c[1] + uy * cos(t) + vy * sin(t)]); i += 1.0; }
    out
}
fn nurbs(ctrl: &[Pt], knots: &[f64], weights: &[f64], degree: f64) -> Vec<Pt> {   // NURBS の曲線を節・重み・次数から折れ線の点にする (次数は 1〜10、節は広がりのある並びに直し、点の数は最大 400 区間)
    let n = ctrl.len();
    if n < 2 { return ctrl.iter().skip(1).copied().collect(); }
    let p = js_max(1.0, js_min(js_min(degree, (n - 1) as f64), 10.0));
    let mut k = knots.to_vec();
    for i in 1..k.len() { if k[i] < k[i - 1] { k[i] = k[i - 1]; } }
    while (k.len() as f64) < n as f64 + p + 1.0 { let l = k.last().copied().unwrap_or(0.0); k.push(l); }
    let w: Vec<f64> = (0..n).map(|i| match weights.get(i) { Some(&x) if x.is_finite() && x > 0.0 => x, _ => 1.0 }).collect();
    let (t0, t1) = (k[0], k[k.len() - 1]);
    if !(t1 > t0) { return vec![ctrl[n - 1]]; }
    let steps = js_min(400.0, js_max(16.0, n as f64 * 8.0));
    let mut out = Vec::new();
    let mut nn = vec![0.0f64; k.len()];
    let mut s = 1.0;
    while s < steps {
        let t = t0 + (t1 - t0) * s / steps;
        for i in 0..k.len() - 1 { nn[i] = if k[i] <= t && t < k[i + 1] { 1.0 } else { 0.0 }; }
        let mut r = 1.0;
        while r <= p {
            let ri = r as usize;
            let mut i = 0usize;
            while i + ri + 1 < k.len() {
                let d1 = k[i + ri] - k[i]; let d2 = k[i + ri + 1] - k[i + 1];
                nn[i] = (if d1 > 0.0 { (t - k[i]) / d1 * nn[i] } else { 0.0 }) + (if d2 > 0.0 { (k[i + ri + 1] - t) / d2 * nn[i + 1] } else { 0.0 });
                i += 1;
            }
            r += 1.0;
        }
        let (mut x, mut y, mut den) = (0.0, 0.0, 0.0);
        for i in 0..n { let b = nn[i] * w[i]; x += b * ctrl[i][0]; y += b * ctrl[i][1]; den += b; }
        if den > 1e-9 { out.push([x / den, y / den]); }
        s += 1.0;
    }
    out.push(ctrl[n - 1]);
    out
}
/// formulaNums: /^\s*HEAD\s*\(([^)]*)\)\s*$/i の中を /[,;\s]+/ で分けて Number (どれも有限なら)
fn formula_nums(f: Option<&[u16]>, head: &str) -> Option<Vec<f64>> {
    let f = f?;
    if f.is_empty() { return None; }
    let mut i = 0;
    while i < f.len() && js_ws(f[i]) { i += 1; }
    if f.len() < i + head.len() || !f[i..i + head.len()].iter().zip(head.bytes()).all(|(&c, b)| (if (0x61..=0x7A).contains(&c) { c - 32 } else { c }) == b as u16) { return None; }
    i += head.len();
    while i < f.len() && js_ws(f[i]) { i += 1; }
    if i >= f.len() || f[i] != 0x28 { return None; }
    i += 1;
    let a = i;
    while i < f.len() && f[i] != 0x29 { i += 1; }
    if i >= f.len() { return None; }
    let inner = &f[a..i];
    i += 1;
    while i < f.len() && js_ws(f[i]) { i += 1; }
    if i != f.len() { return None; }
    let mut out = Vec::new();
    for part in inner.split(|&c| c == 0x2C || c == 0x3B || js_ws(c)) {
        if part.is_empty() { continue; }
        let v = js_number(part);
        if !v.is_finite() { return None; }
        out.push(v);
    }
    Some(out)
}

// ---- 出力 ----
struct Out { f: Vec<f64>, s: Vec<u16> }   // 出力 (数の並びと文字)
impl Out {
    fn str(&mut self, t: &[u16]) { self.f.push(self.s.len() as f64); self.f.push(t.len() as f64); self.s.extend_from_slice(t); }   // 文字を出力に足す (位置と長さを数の並びに書く)
    fn ostr(&mut self, t: Option<&[u16]>) { match t { Some(t) => self.str(t), None => { self.f.push(-1.0); self.f.push(0.0); } } }   // 文字か無し (-1) を出力に足す
    fn astr(&mut self, t: &str) { let off = self.s.len(); self.s.extend(t.encode_utf16()); self.f.push(off as f64); self.f.push((self.s.len() - off) as f64); }   // ASCII の文字を出力に足す
}
struct Ctx<'a> { d: &'a Doc<'a>, res: Res<'a>, scale: f64, h: f64, var_color: f64, var_style: f64, items: usize, cut: bool, max: f64, hidden: Vec<S>, o: Out }   // ページを描く物にする作業の状態 (尺度・ページの高さ・テーマの変化形・物の数と上限)

fn to_px(cx: &Ctx, m: &M, p: Pt) -> Pt { let q = apply(m, p[0], p[1]); [q[0] * cx.scale * PX, (cx.h - q[1] * cx.scale) * PX] }   // 図の座標 p を画面の座標 (px、下が正) にする

fn shape_items(cx: &mut Ctx, s: usize, parent: &M, master_of: Option<f64>, depth: u32) {   // 形 s を描く物 (線・面・文字・画像) にして cx に足す。ガイド・隠したレイヤの形・深さ 32 超・数の上限は描かない。子の形は行列を掛けて再帰する
    if depth > 32 { return; }
    if cx.items as f64 >= cx.max { cx.cut = true; return; }
    let d = cx.d;
    let sh = &d.shapes[s];
    if eq(sh.ty, "Guide") { return; }
    let chain = cx.res.chain_of(s, master_of);
    let res = Res { d };
    let g = |n: &str| res.cell(&chain, n);
    if let Some(lm) = g("LayerMember").filter(|x| !x.is_empty())
        && !cx.hidden.is_empty() {
            let ls: Vec<&[u16]> = lm.split(|&c| c == 0x3B || c == 0x2C).map(trim).filter(|x| !x.is_empty()).collect();
            if !ls.is_empty() && ls.iter().all(|l| cx.hidden.iter().any(|h| h.as_slice() == *l)) { return; }
        }
    let m = mul(&xform_of(&g), parent);
    let mo = sh.master.or(master_of);
    let fg = chain.iter().find_map(|&c| d.shapes[c].foreign);
    if let Some(fg) = fg {
        let n = |k: &str, dd: f64| num(g(k), dd);
        let w = n("ImgWidth", n("Width", 0.0)); let h = n("ImgHeight", n("Height", 0.0));
        let ox = n("ImgOffsetX", 0.0); let oy = n("ImgOffsetY", 0.0);
        let to_page = mul(&mul(&[1.0, 0.0, 0.0, -1.0, ox, oy + h], &m), &[cx.scale * PX, 0.0, 0.0, -cx.scale * PX, 0.0, cx.h * PX]);
        let unit: M = [1.0 / PX / cx.scale, 0.0, 0.0, 1.0 / PX / cx.scale, 0.0, 0.0];
        let mm = mul(&unit, &to_page);
        cx.o.f.push(3.0); cx.o.f.push(fg); cx.o.f.extend_from_slice(&mm); cx.o.f.push(w * cx.scale * PX); cx.o.f.push(h * cx.scale * PX);
        cx.items += 1;
    }
    geom_items(cx, &chain, &g, &m);
    let own = !sh.kids.is_empty();
    let kids: Vec<usize> = if own { sh.kids.clone() } else { chain.iter().find(|&&c| c != s && !d.shapes[c].kids.is_empty()).map_or_default(|&c| d.shapes[c].kids.clone()) };
    for c in kids { shape_items(cx, c, &m, if own { mo } else { None }, depth + 1); }
    text_items(cx, &chain, &g, &m);
}

struct Sub { pts: Vec<Pt>, closed: bool }
fn geom_items<'a>(cx: &mut Ctx<'a>, chain: &[usize], g: &dyn Fn(&str) -> Option<T<'a>>, m: &M) {   // 形の幾何 (線・面) を描く物にする。線の太さ・模様・色・塗りはセルとテーマの様式から決める
    let geoms = cx.res.geometry(chain);
    if geoms.is_empty() { return; }
    let n = |k: &str, dd: f64| num(g(k), dd);
    let w = n("Width", 0.0); let hh = n("Height", 0.0);
    let d = cx.d;
    let themed = |line: bool| -> (Option<S>, Option<f64>) {
        let Some(t) = &d.theme else { return (None, None) };
        let q = if line { "QuickStyleLine" } else { "QuickStyleFill" };
        let base = theme_color(t, n(&format!("{q}Color"), 100.0), cx.var_color);
        theme_style(t, line, n(&format!("{q}Matrix"), 100.0), base, cx.var_style)
    };
    let lw_raw = g("LineWeight");
    let lw_theme = if lw_raw.as_ref().is_some_and(|x| eq(x, "Themed")) { themed(true).1 } else { None };
    let line_w = js_max(0.0, match lw_theme { Some(x) => x / 914400.0, None => num(lw_raw, 0.01) }) * PX;
    let pattern = n("LinePattern", 1.0);
    let lc_raw = g("LineColor");
    let line_color = if lc_raw.as_ref().is_some_and(|x| eq(x, "Themed")) { Some(themed(true).0.filter(|x| !x.is_empty()).unwrap_or_else(|| u("#000000"))) } else { color_of(lc_raw, &d.colors, Some(u("#000000"))) };
    let fill_pattern = n("FillPattern", 1.0);
    let fc_raw = g("FillForegnd");
    let fill_color = if fc_raw.as_ref().is_some_and(|x| eq(x, "Themed")) { Some(themed(false).0.filter(|x| !x.is_empty()).unwrap_or_else(|| u("#FFFFFF"))) } else { color_of(fc_raw, &d.colors, Some(u("#FFFFFF"))) };
    let fill_trans = n("FillForegndTrans", 0.0); let line_trans = n("LineColorTrans", 0.0);
    let mut first_open: Option<Vec<Pt>> = None;
    let (mut fill_d, mut line_d) = (String::new(), String::new());
    let (mut has_fill, mut has_line) = (false, false);
    for (secs, rows) in &geoms {
        if num(sec_cell(secs, "NoShow").map(|x| x), 0.0) != 0.0 { continue; }
        let no_fill = num(sec_cell(secs, "NoFill").map(|x| x), 0.0) != 0.0;
        let no_line = num(sec_cell(secs, "NoLine").map(|x| x), 0.0) != 0.0;
        let mut subs: Vec<Sub> = Vec::new();
        let mut cur: Option<usize> = None;
        let (mut x, mut y) = (0.0f64, 0.0f64);
        macro_rules! start { ($p:expr) => {{ let p: Pt = $p; subs.push(Sub { pts: vec![p], closed: false }); cur = Some(subs.len() - 1); x = p[0]; y = p[1]; }} }
        macro_rules! to { ($ps:expr) => {{
            let ps: Pts = $ps;
            if cur.is_none() { start!([x, y]); }
            let ci = cur.unwrap();
            subs[ci].pts.extend_from_slice(&ps.v);
            let l = ps.v.last().copied().or(ps.ghost);
            if let Some(l) = l { x = l[0]; y = l[1]; }
        }} }
        for (t, rs) in rows {
            let c = |k: &str| row_c(rs, k).map(|x| x);
            let (xx, yy) = (num(c("X"), 0.0), num(c("Y"), 0.0));
            let (a, b, cc, dd) = (num(c("A"), 0.0), num(c("B"), 0.0), num(c("C"), 0.0), num(c("D"), 0.0));
            let tn = String::from_utf16_lossy(t);
            match tn.as_str() {
                "MoveTo" => start!([xx, yy]),
                "RelMoveTo" => start!([xx * w, yy * hh]),
                "LineTo" => to!(pts(vec![[xx, yy]])),
                "RelLineTo" => to!(pts(vec![[xx * w, yy * hh]])),
                "ArcTo" => to!(arc_bow([x, y], [xx, yy], a)),
                "EllipticalArcTo" => to!(ell_arc([x, y], [a, b], [xx, yy], cc, dd)),
                "RelEllipticalArcTo" => to!(ell_arc([x, y], [a * w, b * hh], [xx * w, yy * hh], cc, dd)),
                "Ellipse" => {
                    let e = ellipse([xx, yy], [a, b], [cc, dd]);
                    start!(e[0]); to!(pts(e[1..].to_vec()));
                    let li = subs.len() - 1; subs[li].closed = true; cur = None;
                }
                "RelCubBezTo" | "RelQuadBezTo" => {
                    let p0: Pt = [x, y];
                    let cub = tn == "RelCubBezTo";
                    let q: Vec<Pt> = if cub { vec![p0, [a * w, b * hh], [cc * w, dd * hh], [xx * w, yy * hh]] } else { vec![p0, [a * w, b * hh], [xx * w, yy * hh]] };
                    let mut out = Vec::new();
                    for i in 1..=16 {
                        let t = i as f64 / 16.0; let uu = 1.0 - t;
                        out.push(if cub {
                            [uu * uu * uu * q[0][0] + 3.0 * uu * uu * t * q[1][0] + 3.0 * uu * t * t * q[2][0] + t * t * t * q[3][0], uu * uu * uu * q[0][1] + 3.0 * uu * uu * t * q[1][1] + 3.0 * uu * t * t * q[2][1] + t * t * t * q[3][1]]
                        } else {
                            [uu * uu * q[0][0] + 2.0 * uu * t * q[1][0] + t * t * q[2][0], uu * uu * q[0][1] + 2.0 * uu * t * q[1][1] + t * t * q[2][1]]
                        });
                    }
                    to!(pts(out));
                }
                "PolylineTo" => {
                    let av = formula_nums(c("A"), "POLYLINE");
                    let mut ps: Vec<Pt> = Vec::new();
                    if let Some(av) = av.filter(|v| v.len() >= 2) {
                        let (xt, yt) = (av[0], av[1]);
                        let mut i = 2;
                        while i + 1 < av.len() { ps.push([if xt == 0.0 { av[i] * w } else { av[i] }, if yt == 0.0 { av[i + 1] * hh } else { av[i + 1] }]); i += 2; }
                    }
                    ps.push([xx, yy]);
                    to!(pts(ps));
                }
                "NURBSTo" => {
                    match formula_nums(c("E"), "NURBS").filter(|e| e.len() >= 4) {
                        None => to!(pts(vec![[xx, yy]])),
                        Some(e) => {
                            let (last_knot, degree, xt, yt) = (e[0], e[1], e[2], e[3]);
                            let mut ctrl: Vec<Pt> = vec![[x, y]]; let mut knots = vec![cc]; let mut weights = vec![dd];
                            let mut i = 4;
                            while i + 3 < e.len() {
                                ctrl.push([if xt == 0.0 { e[i] * w } else { e[i] }, if yt == 0.0 { e[i + 1] * hh } else { e[i + 1] }]);
                                knots.push(e[i + 2]); weights.push(e[i + 3]);
                                i += 4;
                            }
                            ctrl.push([xx, yy]);
                            knots.push(a); knots.push(last_knot);
                            weights.push(b);
                            to!(pts(nurbs(&ctrl, &knots, &weights, degree)));
                        }
                    }
                }
                "SplineStart" | "SplineKnot" => to!(pts(vec![[xx, yy]])),
                "InfiniteLine" => { start!([xx, yy]); to!(pts(vec![[a, b]])); }
                _ => {}
            }
        }
        for sp in &subs {
            if sp.pts.len() < 2 { continue; }
            let (a, b) = (sp.pts[0], sp.pts[sp.pts.len() - 1]);
            let closed = sp.closed || ((a[0] - b[0]).abs() < 1e-9 && (a[1] - b[1]).abs() < 1e-9);
            let px: Vec<Pt> = sp.pts.iter().map(|&p| to_px(cx, m, p)).collect();
            let mut dstr = String::from("M");
            for (i, p) in px.iter().enumerate() { if i > 0 { dstr.push('L'); } js_to_fixed_push(&mut dstr, p[0], 2); dstr.push(' '); js_to_fixed_push(&mut dstr, p[1], 2); }
            if closed { dstr.push('Z'); }
            if closed && !no_fill { fill_d.push_str(&dstr); has_fill = true; }
            if !no_line { line_d.push_str(&dstr); has_line = true; if !closed && first_open.is_none() { first_open = Some(px); } }
        }
    }
    let fill = if fill_pattern > 0.0 && fill_color.as_ref().is_some_and(|x| !x.is_empty()) && has_fill { fill_color.clone() } else { None };
    let stroke = if pattern > 0.0 && line_color.as_ref().is_some_and(|x| !x.is_empty()) && has_line { line_color.clone() } else { None };
    if let Some(f) = &fill {
        let paint = paint_of(cx, chain, g, f, m, w, hh);
        let o = &mut cx.o;
        o.f.push(1.0); o.astr(&fill_d); o.str(f); o.f.push(1.0 - fill_trans); o.ostr(None); o.f.push(1.0); o.f.push(0.0); o.ostr(None); o.f.push(0.0);
        match &paint { Some(p) => o.astr(p), None => o.ostr(None) }
        cx.items += 1;
    }
    if let Some(st) = &stroke {
        let mut arrows: Vec<[f64; 4]> = Vec::new();
        if let Some(fo) = first_open.as_ref().filter(|f| f.len() >= 2) {
            let ba = n("BeginArrow", 0.0); let ea = n("EndArrow", 0.0);
            let size = |k: &str| (2.0 + n(k, 2.0) * 1.5) * js_max(1.0, line_w);
            let ang_of = |p: Pt, q: Pt| atan2(q[1] - p[1], q[0] - p[0]);
            if ba > 0.0 { arrows.push([fo[0][0], fo[0][1], ang_of(fo[1], fo[0]), size("BeginArrowSize")]); }
            if ea > 0.0 { let l = fo.len(); arrows.push([fo[l - 1][0], fo[l - 1][1], ang_of(fo[l - 2], fo[l - 1]), size("EndArrowSize")]); }
        }
        let mut dash = String::new();
        let has_dash = dash_of(pattern, line_w, &mut dash);
        let o = &mut cx.o;
        o.f.push(1.0); o.astr(&line_d); o.ostr(None); o.f.push(1.0); o.str(st); o.f.push(1.0 - line_trans); o.f.push(js_max(0.5, line_w));
        if has_dash { o.astr(&dash); } else { o.ostr(None); }
        o.f.push(arrows.len() as f64); for a in arrows { o.f.extend_from_slice(&a); }
        o.ostr(None);
        cx.items += 1;
    }
}

// ---- 1 色でない塗り (【追加 0.16704】グラデーションと模様) ----
/// 塗りの描き方を文字にしたもの。1 色なら None。
///   "L x1 y1 x2 y2|位置 色 濃さ|…"      まっすぐなグラデーション (ページの座標の 2 点)
///   "R a b c d e f|位置 色 濃さ|…"      丸いグラデーション (半径 1 の円をページに写す行列)
///   "H 線の向き 間隔|地の色 濃さ"       模様 (線の向きは 1 横・2 縦・4 右上がり・8 右下がり・16 点 の和。線の色は塗りの色)
/// 番号と向きの対応・FillGradientDir の中心は libvisio (MPL-2.0) の VSDContentCollector.cpp を参考にした
fn paint_of<'a>(cx: &Ctx<'a>, chain: &[usize], g: &dyn Fn(&str) -> Option<T<'a>>, fg: &[u16], m: &M, w: f64, h: f64) -> Option<String> {
    let n = |k: &str, dd: f64| num(g(k), dd);
    let pat = n("FillPattern", 1.0);
    let colors = &cx.d.colors;
    let clamp = |x: f64| js_max(0.0, js_min(1.0, x));
    let mut stops: Vec<(f64, S, f64)> = Vec::new();
    let (mut dir, mut ang) = (0.0, PI / 2.0);
    if n("FillGradientEnabled", 0.0) != 0.0 {   // Visio 2013 から: 色の段を行で持つ (自分 → マスターの順に引く)
        let secs: Vec<&Sec> = chain.iter().filter_map(|&s| cx.d.shapes[s].secs.iter().map(|x| &x.1).find(|x| eq(x.n, "FillGradient"))).collect();
        let mut keys: Vec<T> = Vec::new();
        for sx in &secs { for (k, _) in &sx.rows { if !keys.contains(k) { keys.push(k); } } }
        keys.sort_by(|a, b| num_cmp(a, b));
        for k in keys {
            let rs: Vec<Option<&Row>> = secs.iter().map(|sx| get_row(&sx.rows, k)).collect();
            if rs.iter().flatten().next().is_some_and(|r| r.del) { continue; }
            let Some(c) = color_of(row_c(&rs, "GradientStopColor"), colors, None) else { continue };
            stops.push((num(row_c(&rs, "GradientStopPosition"), f64::NAN), c, 1.0 - clamp(num(row_c(&rs, "GradientStopColorTrans"), 0.0))));
        }
        let l = stops.len();
        for (i, s) in stops.iter_mut().enumerate() { if s.0.is_nan() { s.0 = if l > 1 { i as f64 / (l - 1) as f64 } else { 0.0 }; } s.0 = clamp(s.0); }
        stops.sort_by(|a, b| a.0.total_cmp(&b.0));
        dir = n("FillGradientDir", 0.0); ang = n("FillGradientAngle", PI / 2.0);
    }
    let mut center: Option<Pt> = None;   // 丸いグラデーションの中心 (箱の左上を 0,0、右下を 1,1 とする)
    if stops.len() >= 2 {
        if dir >= 1.0 && dir <= 13.0 {
            center = Some(match dir as u32 { 1 | 8 => [1.0, 1.0], 2 | 9 => [0.0, 1.0], 4 => [0.5, 1.0], 5 => [0.5, 0.0], 6 | 11 => [1.0, 0.0], 7 | 12 => [0.0, 0.0], _ => [0.5, 0.5] });
        }
    } else {
        if !(2.0..=40.0).contains(&pat) || pat.fract() != 0.0 { return None; }
        let bg = color_of(g("FillBkgnd"), colors, None).unwrap_or_else(|| u("#FFFFFF"));
        let (fo, bo) = (1.0 - clamp(n("FillForegndTrans", 0.0)), 1.0 - clamp(n("FillBkgndTrans", 0.0)));
        if pat <= 24.0 {
            let (lines, step) = match pat as u32 {
                2 => (4, 9.6), 3 => (3, 9.6), 4 => (12, 9.6), 5 => (8, 9.6), 6 => (1, 9.6), 7 => (2, 9.6),
                13 | 19 => (1, 4.8), 14 | 20 => (2, 4.8), 15 | 21 => (8, 4.8), 16 | 22 => (4, 4.8), 23 => (3, 4.8),
                _ => (16, 4.8),
            };
            return Some(format!("H {lines} {step}|{} {bo}", String::from_utf16_lossy(&bg)));
        }
        let f = (0.0, fg.to_vec(), fo); let b = (1.0, bg, bo);
        stops = if pat == 26.0 || pat == 29.0 { vec![(0.0, b.1.clone(), bo), (0.5, f.1, fo), b] } else { vec![f, b] };   // 26・29 はまん中が塗りの色
        // 25〜34 は塗りの色の側からの向き (右を 0、下を 90 度とする)
        let deg = match pat as u32 { 25 | 26 => 0.0, 27 => 180.0, 28 | 29 => 90.0, 30 => 270.0, 31 => 45.0, 32 => 135.0, 33 => 315.0, 34 => 225.0, _ => 0.0 };
        ang = deg * PI / 180.0;
        center = match pat as u32 { 36 => Some([0.0, 0.0]), 37 => Some([1.0, 0.0]), 38 => Some([0.0, 1.0]), 39 => Some([1.0, 1.0]), 35 | 40 => Some([0.5, 0.5]), _ => None };
    }
    let mut out = String::new();
    let mut put = |tag: &str, v: &[f64]| { out.push_str(tag); for &x in v { out.push(' '); js_to_fixed_push(&mut out, x, 3); } };
    match center {
        Some([x, y]) => {   // いちばん遠い角まで届く半径
            let r = hypot2(js_max(x, 1.0 - x), js_max(y, 1.0 - y));
            let o = to_px(cx, m, [x * w, (1.0 - y) * h]);
            let ex = to_px(cx, m, [(x + r) * w, (1.0 - y) * h]); let ey = to_px(cx, m, [x * w, (1.0 - y - r) * h]);
            put("R", &[ex[0] - o[0], ex[1] - o[1], ey[0] - o[0], ey[1] - o[1], o[0], o[1]]);
        }
        None => {   // 向き ang (右から時計回り)。箱の角がちょうど両端になる長さ
            let (c, s) = (cos(ang), sin(ang));
            let l = ((w * c).abs() + (h * s).abs()) / 2.0;
            let a = to_px(cx, m, [w / 2.0 - c * l, h / 2.0 + s * l]); let b = to_px(cx, m, [w / 2.0 + c * l, h / 2.0 - s * l]);
            put("L", &[a[0], a[1], b[0], b[1]]);
        }
    }
    for (p, c, op) in &stops { out.push('|'); js_to_fixed_push(&mut out, *p, 4); out.push(' '); out.push_str(&String::from_utf16_lossy(c)); out.push(' '); js_to_fixed_push(&mut out, *op, 3); }
    Some(out)
}

/// r.text.replace(/\r\n?/g, '\n').replace(/[\u2028\u2029]/g, '\n').split('\n')
fn split_lines(t: &[u16]) -> Vec<S> {
    let mut out = vec![Vec::new()];
    let mut i = 0;
    while i < t.len() {
        let c = t[i];
        if c == 0x0D { if i + 1 < t.len() && t[i + 1] == 0x0A { i += 1; } out.push(Vec::new()); }
        else if c == 0x0A || c == 0x2028 || c == 0x2029 { out.push(Vec::new()); }
        else { out.last_mut().unwrap().push(c); }
        i += 1;
    }
    out
}
fn text_items<'a>(cx: &mut Ctx<'a>, chain: &[usize], g: &dyn Fn(&str) -> Option<T<'a>>, m: &M) {   // 形の文字を描く物にする。差し込みの項目 (U+FFFC) は項目の文字に置き換えてから、段落・文字の書式で並べる
    let d = cx.d;
    let Some(runs0) = chain.iter().find_map(|&c| d.shapes[c].text.as_ref().filter(|t| !t.is_empty())) else { return };
    let n = |k: &str, dd: f64| num(g(k), dd);
    if n("HideText", 0.0) != 0.0 { return; }
    let fields = chain.iter().find_map(|&c| d.shapes[c].fields.as_ref().filter(|f| !f.is_empty()));
    let mut runs: Vec<(S, T<'a>, T<'a>)> = runs0.iter().map(|&(t, cp, pp)| (t.to_vec(), cp, pp)).collect();
    if let Some(fields) = fields {
        let mut fi = 0usize;
        for r in runs.iter_mut() {
            let mut o = Vec::with_capacity(r.0.len());
            for &c in &r.0 { if c == 0xFFFC { if let Some(f) = fields.get(fi) { o.extend_from_slice(f); } fi += 1; } else { o.push(c); } }
            r.0 = o;
        }
    }
    if !runs.iter().any(|r| !trim(&r.0).is_empty()) { return; }
    let res = Res { d };
    let w = n("Width", 0.0); let h = n("Height", 0.0);
    let tw = n("TxtWidth", w); let th = n("TxtHeight", h);
    let tpx = n("TxtPinX", w / 2.0); let tpy = n("TxtPinY", h / 2.0);
    let tlx = n("TxtLocPinX", tw / 2.0); let tly = n("TxtLocPinY", th / 2.0);
    let tang = n("TxtAngle", 0.0);
    // String(数) を通すので -0 は 0 になる
    let z = |v: f64| if v == 0.0 { 0.0 } else { v };
    let vals = [("Width", z(tw)), ("Height", z(th)), ("PinX", z(tpx)), ("PinY", z(tpy)), ("LocPinX", z(tlx)), ("LocPinY", z(tly)), ("Angle", z(tang))];
    let vs: Vec<S> = vals.iter().map(|(_, v)| u(&crate::jsutil::js_num_str(*v))).collect();
    let tg = |k: &str| -> Option<&[u16]> { vals.iter().position(|(n, _)| *n == k).map(|i| &vs[i][..]) };
    let tm = mul(&xform_of(&tg), m);
    let tl = to_px(cx, &tm, [0.0, th]); let tr = to_px(cx, &tm, [tw, th]); let bl = to_px(cx, &tm, [0.0, 0.0]);
    let ww = hypot2(tr[0] - tl[0], tr[1] - tl[1]); let hh = hypot2(bl[0] - tl[0], bl[1] - tl[1]);
    let mut angle = atan2(tr[1] - tl[1], tr[0] - tl[0]);
    let (mut ox, mut oy) = (tl[0], tl[1]);
    let flipped_v = ((tr[0] - tl[0]) * (bl[1] - tl[1]) - (tr[1] - tl[1]) * (bl[0] - tl[0])) < 0.0;
    if flipped_v { ox = bl[0]; oy = bl[1]; }
    if angle.abs() > PI / 2.0 + 1e-6 {
        let br = [tr[0] + bl[0] - tl[0], tr[1] + bl[1] - tl[1]];
        if flipped_v { ox = tr[0]; oy = tr[1]; } else { ox = br[0]; oy = br[1]; }
        angle += if angle > 0.0 { -PI } else { PI };
    }
    let char_of = |cp: &[u16]| {
        let c = |k: &str| res.row_cell(chain, &u("Character"), cp, Some(cp), k);
        let st = num(c("Style"), 0.0);
        let font = c("Font");
        let font_name: Option<S> = match font { None => None, Some(f) => if is_digits(f) { let i = js_number(f); d.fonts.iter().find(|(k, _)| *k == i).map(|(_, v)| v.to_vec()).filter(|v| !v.is_empty()) } else { Some(f.to_vec()) } };
        let size = js_max(1.0, num(c("Size"), 1.0 / 6.0) * PX);
        let color = color_of(c("Color"), &d.colors, Some(u("#000000"))).filter(|x| !x.is_empty()).unwrap_or_else(|| u("#000000"));
        let si = to_i32(st);
        let font = font_name.filter(|f| !f.is_empty() && !eq(f, "Themed"));
        (size, color, si & 1 != 0, si & 2 != 0, si & 4 != 0, font)
    };
    let para_align = |pp: &[u16]| num(res.row_cell(chain, &u("Paragraph"), pp, Some(pp), "HorzAlign").map(|x| x), 1.0);
    // 段落: (揃え, [(文字, 書式)])
    let mut paras: Vec<(f64, Vec<(S, (f64, S, bool, bool, bool, Option<S>))>)> = Vec::new();
    let mut have_p = false;
    for (t, cp, pp) in &runs {
        for (i, part) in split_lines(t).into_iter().enumerate() {
            if i > 0 || !have_p { paras.push((para_align(pp), Vec::new())); have_p = true; }
            if !part.is_empty() {
                let clean: S = part.into_iter().filter(|&c| !((c <= 0x08) || (0x0B..=0x1F).contains(&c) || c == 0xFFFC)).collect();
                let f = char_of(cp);
                paras.last_mut().unwrap().1.push((clean, f));
            }
        }
    }
    while paras.last().is_some_and(|p| p.1.is_empty()) { paras.pop(); }
    if paras.is_empty() { return; }
    let mg = |k: &str, dd: f64| n(k, dd) * PX;
    let margin = [mg("LeftMargin", 4.0 / 72.0), mg("RightMargin", 4.0 / 72.0), mg("TopMargin", 4.0 / 72.0), mg("BottomMargin", 4.0 / 72.0)];
    let valign = n("VerticalAlign", 1.0);
    let o = &mut cx.o;
    o.f.extend_from_slice(&[2.0, ox, oy, ww, hh, angle, paras.len() as f64]);
    for (al, rs) in &paras {
        o.f.push(*al); o.f.push(rs.len() as f64);
        for (t, (size, color, b, it, un, font)) in rs {
            o.str(t); o.f.push(*size); o.str(color); o.f.push(*b as u8 as f64); o.f.push(*it as u8 as f64); o.f.push(*un as u8 as f64); o.ostr(font.as_deref());
        }
    }
    o.f.push(valign); o.f.extend_from_slice(&margin);
    cx.items += 1;
}

/// ページ 1 枚を描く物にする。doc = packDoc の数の並び (nd 個) と文字 (ns 字、UTF-16)。page はページの番号、max は描く物の上限。
/// OUT_F64 = [幅 px, 高さ px, 打ち切り 0/1, 物の数, 物…] (model.ts の layoutPage が DrawPage に戻す)。RESULT = 文字 (UTF-16LE)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn vsd_layout(nd_p: *const f64, nd: usize, s_p: *const u16, ns: usize, page: usize, max: f64) { unsafe {
    let n = if nd == 0 { &[][..] } else { std::slice::from_raw_parts(nd_p, nd) };
    let s = if ns == 0 { &[][..] } else { std::slice::from_raw_parts(s_p, ns) };
    let d = read_doc(n, s);
    let mut out = Out { f: vec![0.0, 0.0, 0.0, 0.0], s: Vec::new() };
    if let Some(pg) = d.pages.get(page) {
        let pc = |k: &str| get(&pg.cells, &u(k)).map(|x| x);
        let page_scale = num(pc("PageScale"), 1.0);
        let ds = num(pc("DrawingScale"), 1.0); let draw_scale = if ds == 0.0 { 1.0 } else { ds };
        let sc = (page_scale / draw_scale).abs(); let scale = if sc == 0.0 || sc.is_nan() { 1.0 } else { sc };
        let ww = num(pc("PageWidth"), 8.5) * scale; let hh = num(pc("PageHeight"), 11.0) * scale;
        let vci = num(pc("VariationColorIndex"), 0.0); let vsi = num(pc("VariationStyleIndex"), 0.0);
        let mut cx = Ctx { d: &d, res: Res { d: &d }, scale, h: hh, var_color: if (0.0..64.0).contains(&vci) { vci } else { 0.0 }, var_style: if (0.0..64.0).contains(&vsi) { vsi } else { 0.0 },
            items: 0, cut: false, max, hidden: Vec::new(), o: out };
        let mut bgs: Vec<usize> = Vec::new();
        let mut seen: Vec<f64> = vec![pg.id];
        let mut b = pg.back;
        while let Some(bv) = b {
            if seen.contains(&bv) || bgs.len() >= 8 { break; }
            seen.push(bv);
            let Some(bi) = d.pages.iter().position(|p| p.id == bv) else { break };
            bgs.insert(0, bi);
            b = d.pages[bi].back;
        }
        bgs.push(page);
        for pi in bgs {
            let p = &d.pages[pi];
            cx.hidden = Vec::new();
            if let Some(sec) = get_sec(&p.secs, &u("Layer:")) {
                for (k, r) in &sec.rows { if get(&r.cells, &u("Visible")).is_some_and(|v| eq(v, "0")) && !cx.hidden.iter().any(|h| h.as_slice() == *k) { cx.hidden.push(k.to_vec()); } }
            }
            for &sh in &p.shapes { shape_items(&mut cx, sh, &ID, None, 0); }
        }
        out = cx.o;
        out.f[0] = ww * PX; out.f[1] = hh * PX; out.f[2] = if cx.cut { 1.0 } else { 0.0 }; out.f[3] = cx.items as f64;
    }
    crate::OUT_F64 = out.f;
    let mut b = Vec::with_capacity(out.s.len() * 2);
    for c in out.s { b.extend_from_slice(&c.to_le_bytes()); }
    crate::set_result(b);
}}
