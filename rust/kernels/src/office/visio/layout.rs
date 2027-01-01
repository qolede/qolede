//! 【追加 0.10988】Visio の図面のページを描く物 (線・面・文字・画像) にする (src/office-core/visio/model.ts の layoutPage・Resolver・
//! 形の行の点の列・色・線の模様・テーマの色 (theme.ts の themeColor・themeStyle) から移した。0.10987 の TypeScript は tests/unit/ref/visio-10988/)。
//!
//! 図面 (VDoc) は JS が数の並び (f64) と文字 (UTF-16、全部をつないだもの。数の並びでは [位置, 長さ]) に詰めて渡す (model.ts の packDoc)。図形は 1 つの表に並べ、子・マスター・ページは番号で指す
//! (同じ図形を同じ番号で指すので、JS の物の同一と同じ)。結果も数の並び (OUT_F64) と文字 (RESULT、UTF-16LE) で返す。
//! 三角関数と hypot は JS の Math を import して呼び、値を前と同じにする。数の書き方 (toFixed・String) は jsutil.rs。

use crate::cad::common::acis::{atan2, cos, hypot2, sin};
use crate::base::jsutil::js_to_fixed_push;
use crate::base::xml::{eq, js_number, js_ws, trim};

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
struct Fill<'a> { color: Option<T<'a>>, ph: bool, tint: f64, shade: f64, alpha: f64, w: f64, cap: f64 }   // テーマの塗り・線・文字の色 1 つ (色・差し替えの色か・明るさ・透け・太さ・端の形)
/// テーマ (色・変化形の色・塗り・線・変化形の様式、コネクタの様式の線、線の追加の設定、文字の様式の色、塗りの模様)
struct Theme<'a> { colors: Vec<Option<T<'a>>>, variations: Vec<Vec<T<'a>>>, fills: Vec<Fill<'a>>, lines: Vec<Fill<'a>>, var_styles: Vec<Vec<(f64, f64, f64)>>,
    conn_lines: Vec<Fill<'a>>, line_ex: Vec<Vec<f64>>, conn_line_ex: Vec<Vec<f64>>, fonts: Vec<Fill<'a>>, conn_fonts: Vec<Fill<'a>>, fill_patterns: Vec<f64>, fill_grads: Vec<Option<Grad<'a>>> }
/// テーマの塗りのグラデーション (向きは度。停止点は位置と色)
struct Grad<'a> { ang: f64, path: bool, stops: Vec<(f64, Fill<'a>)> }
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
    fn fill(&mut self, line: bool) -> Fill<'a> { Fill { color: self.os(), ph: self.b(), tint: self.f(), shade: self.f(), alpha: self.f(), w: if line { self.f() } else { 0.0 }, cap: if line { self.f() } else { -1.0 } } }   // 塗り (色・色の置き換え・濃淡・透け) を読む (line なら太さと端の形も読む)
    fn fills(&mut self, line: bool) -> Vec<Fill<'a>> { let n = self.u(); (0..n).map(|_| self.fill(line)).collect() }   // 塗り・線の並び
    fn nums(&mut self) -> Vec<f64> { let n = self.u(); (0..n).map(|_| self.f()).collect() }   // 数の並び
    fn num_lists(&mut self) -> Vec<Vec<f64>> { let n = self.u(); (0..n).map(|_| self.nums()).collect() }   // 数の並びの並び
}
fn read_doc<'a>(n: &'a [f64], s: &'a [u16]) -> Doc<'a> {   // JS が詰めた数の並び n と文字 s を読んで Doc (色・書体・テーマ・形・ページ) に戻す
    let mut r = In { n, p: 0, s };
    let nc = r.u(); let colors = (0..nc).map(|_| (r.f(), r.s())).collect();
    let nf = r.u(); let fonts = (0..nf).map(|_| (r.f(), r.s())).collect();
    let theme = if r.b() {
        let nc = r.u(); let colors = (0..nc).map(|_| r.os()).collect();
        let nv = r.u(); let variations = (0..nv).map(|_| { let k = r.u(); (0..k).map(|_| r.s()).collect() }).collect();
        let fills = r.fills(false);
        let lines = r.fills(true);
        let nvs = r.u(); let var_styles = (0..nvs).map(|_| { let k = r.u(); (0..k).map(|_| (r.f(), r.f(), r.f())).collect() }).collect();
        let conn_lines = r.fills(true);
        let (line_ex, conn_line_ex) = (r.num_lists(), r.num_lists());
        let (fonts, conn_fonts) = (r.fills(false), r.fills(false));
        let fill_patterns = r.nums();
        let ng = r.u(); let fill_grads = (0..ng).map(|_| {
            let k = r.u();
            if k == 0 { return None; }
            let (ang, path) = (r.f(), r.b());
            let stops = (0..k).map(|_| (r.f(), Fill { color: r.os(), ph: r.b(), tint: r.f(), shade: r.f(), alpha: r.f(), w: 0.0, cap: -1.0 })).collect();
            Some(Grad { ang, path, stops })
        }).collect();
        Some(Theme { colors, variations, fills, lines, var_styles, conn_lines, line_ex, conn_line_ex, fonts, conn_fonts, fill_patterns, fill_grads })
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
fn num(v: Option<&[u16]>, d: f64) -> f64 { match v { None => d, Some([]) => d, Some(x) => { let n = js_number(x); if n.is_finite() { n } else { d } } } }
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
        for x in m { let n = js_min(255.0, js_number(&x)); let h = format!("{:02x}", n as u32); o.extend(upper_ascii(&u(&h))); }   // x は数字だけなので n は 0〜255 の整数 (toString(16) と同じ)
        return Some(o);
    }
    if is_digits(s) {
        let i = js_number(s);
        if let Some((_, c)) = colors.iter().find(|(k, _)| *k == i) && !c.is_empty() { return Some(c.to_vec()); }
        if i.fract() == 0.0 && (0.0..24.0).contains(&i) { return Some(u(DEFAULT_COLORS[i as usize])); }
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

fn dash_of(p: f64, w: f64, o: &mut String) -> bool {   // LinePattern の番号を、線の太さの倍数の長さの並びにする (254 は利用者の模様で、実線で描く)
    if p <= 1.0 || p == 254.0 { return false; }
    let uw = js_max(1.0, w);
    let pats: &[f64] = match p {
        2.0 => &[6.0, 3.0], 3.0 => &[1.0, 3.0], 4.0 => &[6.0, 3.0, 1.0, 3.0], 5.0 => &[6.0, 3.0, 1.0, 3.0, 1.0, 3.0],
        6.0 => &[6.0, 3.0, 6.0, 3.0, 1.0, 3.0], 7.0 => &[14.0, 2.0, 6.0, 2.0], 8.0 => &[14.0, 2.0, 6.0, 2.0, 6.0, 2.0], 9.0 => &[3.0, 2.0],
        10.0 => &[1.0, 2.0], 11.0 => &[3.0, 2.0, 1.0, 2.0], 12.0 => &[3.0, 2.0, 1.0, 2.0, 1.0, 2.0], 13.0 => &[3.0, 2.0, 3.0, 2.0, 1.0, 2.0],
        14.0 => &[7.0, 2.0, 3.0, 2.0], 15.0 => &[7.0, 2.0, 3.0, 2.0, 3.0, 2.0], 16.0 => &[11.0, 5.0], 17.0 => &[1.0, 5.0],
        18.0 => &[11.0, 5.0, 1.0, 5.0], 19.0 => &[11.0, 5.0, 1.0, 5.0, 1.0, 5.0], 20.0 => &[11.0, 5.0, 11.0, 5.0, 1.0, 5.0],
        21.0 => &[27.0, 5.0, 11.0, 5.0], 22.0 => &[27.0, 5.0, 11.0, 5.0, 11.0, 5.0], 23.0 => &[2.0, 2.0], _ => &[4.0, 3.0],
    };
    for (i, x) in pats.iter().enumerate() { if i > 0 { o.push(' '); } js_to_fixed_push(o, x * uw, 2); }
    true
}

// ---- テーマ (theme.ts の themeColor・themeStyle・adjust) ----
fn theme_color<'a>(t: &Theme<'a>, idx: f64, variation: f64) -> Option<T<'a>> {   // テーマの色の番号を色に (100 からは、選んだ変化形の色)
    if (0.0..100.0).contains(&idx) { return arr(&t.colors, idx).copied().flatten(); }
    let v = arr(&t.variations, variation).or_else(|| t.variations.first());
    let Some(v) = v else { return t.colors.get(2).copied().flatten() };
    let k = if idx >= 200.0 { idx - 200.0 } else { idx - 100.0 };
    arr(v, k).copied()
}
/// 配列の添字 (整数で範囲の中だけ。-0 は 0)
fn arr<T>(a: &[T], i: f64) -> Option<&T> { if i >= 0.0 && i.fract() == 0.0 && i < a.len() as f64 { a.get(i as usize) } else { None } }
fn adjust(hex: &[u16], tint: f64, shade: f64) -> S {   // 色 hex (#RRGGBB) に暗さの係数 shade と明るさの係数 tint を線形の RGB で掛けて新しい色の文字にする (どちらも 1 なら変えない)
    if tint == 1.0 && shade == 1.0 { return hex.to_vec(); }
    let n = parse_int16(&hex[hex.len().min(1)..]);
    let ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(|c| {
        let c = c as f64 / 255.0;
        let l = if c <= 0.04045 { c / 12.92 } else { ((c + 0.055) / 1.055).powf(2.4) };
        let l = js_max(0.0, js_min(1.0, 1.0 - (1.0 - l * shade) * tint));
        let v = if l <= 0.0031308 { l * 12.92 } else { 1.055 * l.powf(1.0 / 2.4) - 0.055 };
        js_max(0.0, js_min(255.0, js_round(v * 255.0)))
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
#[derive(Clone, Copy, PartialEq)]
enum Part { Fill, Line, Font }
/// 図形ごとのテーマの引き方: コネクタの様式を使うか・変化形の色の組と様式の組の番号
struct Look<'a> { t: &'a Theme<'a>, conn: bool, vc: f64, vs: f64 }
impl<'a> Look<'a> {
    /// matrix (1〜 はテーマの組の何番目、100〜103 は変化形の様式) の指す組の項目。コネクタの組は件数を超えたら最後の項目
    fn entry(&self, part: Part, matrix: f64) -> (f64, Option<&'a Fill<'a>>) {
        let mut idx = matrix;
        if matrix >= 100.0 {
            let t: &'a Theme<'a> = self.t;
            let vs = arr(&t.var_styles, self.vs).or_else(|| t.var_styles.first());
            let e = vs.and_then(|v| arr(v, matrix - 100.0));
            idx = match e { Some(e) => match part { Part::Fill => e.0, Part::Line => e.1, Part::Font => e.2 }, None => 0.0 };
        }
        let t: &'a Theme<'a> = self.t;
        let (list, conn): (&'a Vec<Fill<'a>>, &'a Vec<Fill<'a>>) = match part { Part::Fill => (&t.fills, &t.fills), Part::Line => (&t.lines, &t.conn_lines), Part::Font => (&t.fonts, &t.conn_fonts) };
        if idx < 1.0 { return (idx, None); }
        if self.conn && part != Part::Fill && !conn.is_empty() { return (idx, arr(conn, idx - 1.0).or_else(|| if idx.fract() == 0.0 { conn.last() } else { None })); }
        (idx, arr(list, idx - 1.0))
    }
    /// 線の追加の設定 (模様・角の丸み・矢印) の k 番目 (無ければ None)
    fn line_ex(&self, matrix: f64, k: usize) -> Option<f64> {
        let (idx, _) = self.entry(Part::Line, matrix);
        if idx < 1.0 { return None; }
        let list = if self.conn && !self.t.conn_line_ex.is_empty() { &self.t.conn_line_ex } else { &self.t.line_ex };
        arr(list, idx - 1.0).and_then(|e| e.get(k)).copied().filter(|&v| v >= 0.0)
    }
    /// 塗り・線・文字の色 (QuickStyle…Color の色を、様式の項目で置き換え・明暗を付けたもの)
    fn color(&self, part: Part, color_no: f64, matrix: f64) -> Option<S> {
        let base = theme_color(self.t, color_no, self.vc);
        let Some(e) = self.entry(part, matrix).1 else { return base.map(|b| b.to_vec()) };
        let c = if e.ph { base } else { e.color.filter(|x| !x.is_empty()).or(base) };
        c.filter(|x| !x.is_empty()).map(|c| adjust(c, e.tint, e.shade))
    }
}
/// 色の明るさ (HSL の L、0〜1)
fn lightness(c: &[u16]) -> f64 {
    let n = parse_int16(&c[c.len().min(1)..]);
    let ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    (ch.iter().copied().max().unwrap_or(0) + ch.iter().copied().min().unwrap_or(0)) as f64 / 510.0
}
/// 読みやすさの色の直し (QuickStyleVariation)。背景との明るさの差が 16.66% 未満なら、暗めの背景では白に、ほかは候補のうち差の大きい色にする
fn readable(c: S, bg: &[u16], cands: &[Option<&[u16]>]) -> S {
    let lb = lightness(bg);
    if (lightness(&c) - lb).abs() >= 0.1666 { return c; }
    if lb <= 0.7292 { return u("#FFFFFF"); }
    let mut best = c;
    for x in cands.iter().flatten() { if (lightness(x) - lb).abs() > (lightness(&best) - lb).abs() { best = x.to_vec(); } }
    best
}
// ---- 値の引き方 (Resolver) ----
#[derive(Clone, Copy, PartialEq)]
enum Kind { Line, Fill, Text }
fn starts_any(s: &str, ps: &[&str]) -> bool { ps.iter().any(|p| s.starts_with(p)) }   // s が ps のどれかで始まるか
fn style_kind(c: &str) -> Option<Kind> {   // セルの名前から、書式の種類 (線・塗り・文字) を決める
    if starts_any(c, &["Line", "BeginArrow", "EndArrow", "Rounding", "LineCap", "CompoundType", "QuickStyleLine"]) { return Some(Kind::Line); }
    if starts_any(c, &["Fill", "Shdw", "ShapeShdw", "QuickStyleFill", "QuickStyleShadow", "QuickStyleVariation", "QuickStyleType", "VariationColorIndex", "VariationStyleIndex"]) { return Some(Kind::Fill); }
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
            // 行の名前の表は区画ごとに 1 度作る (行の多い形で 2 乗になった)
            let mut seen: std::collections::HashSet<T<'a>> = Default::default();
            let maps: Vec<std::collections::HashMap<T<'a>, &'a Row<'a>>> = secs.iter().map(|sx| {
                let mut m = std::collections::HashMap::new();
                if let Some(sx) = *sx { for (k, r) in &sx.rows { m.entry(*k).or_insert(r); if seen.insert(k) { rkeys.push(k); } } }
                m
            }).collect();
            rkeys.sort_by(|a, b| num_cmp(a, b));
            // .vsd の一覧の順 (_Order のセル。行の番号をコンマで並べた物) があれば、その順にする。無い番号は後ろ
            if let Some(order) = sec_cell(&secs, "_Order") {
                let mut at = std::collections::HashMap::new();
                for (i, k) in order.split(|&c| c == u16::from(b',')).enumerate() { at.insert(k, i); }
                rkeys.sort_by_key(|k| at.get(*k).copied().unwrap_or(usize::MAX));
            }
            let mut rows = Vec::new();
            for rk in rkeys {
                let rs: Vec<Option<&'a Row<'a>>> = maps.iter().map(|m| m.get(rk).copied()).collect();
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
struct Ctx<'a> { d: &'a Doc<'a>, res: Res<'a>, scale: f64, h: f64, var_color: f64, var_style: f64, items: usize, visits: u32, cut: bool, max: f64, hidden: Vec<S>, shadow: Pt, o: Out }   // ページを描く物にする作業の状態 (尺度・ページの高さ・テーマの変化形・物の数と上限)

fn to_px(cx: &Ctx, m: &M, p: Pt) -> Pt { let q = apply(m, p[0], p[1]); [q[0] * cx.scale * PX, (cx.h - q[1] * cx.scale) * PX] }   // 図の座標 p を画面の座標 (px、下が正) にする

fn shape_items(cx: &mut Ctx, s: usize, parent: &M, master_of: Option<f64>, depth: u32) {   // 形 s を描く物 (線・面・文字・画像) にして cx に足す。ガイド・隠したレイヤの形・深さ 32 超・数の上限は描かない。子の形は行列を掛けて再帰する
    if depth > 32 { return; }
    // 子がマスターの親を指し返す壊れた図面は、描く物が増えないまま辿り続けるので、辿る数にも上限を置く
    cx.visits += 1;
    if cx.visits > 4_000_000 { cx.cut = true; return; }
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

struct Sub { pts: Vec<Pt>, line: Vec<bool>, closed: bool }   // 点の並び (line[i] は i の点へ直線で来たか。角の丸みに使う)
/// 図形のテーマの引き方。QuickStyleType が 3、または 0 で 1 次元の図形 (コネクタ) ならコネクタの様式の組。変化形の番号は図形・様式の値 (65534 と無しはページの値)
fn look_of<'a>(cx: &Ctx<'a>, g: &dyn Fn(&str) -> Option<T<'a>>) -> Option<Look<'a>> {
    let t = cx.d.theme.as_ref()?;
    let qst = num(g("QuickStyleType"), 0.0);
    let conn = qst == 3.0 || (qst == 0.0 && (g("BeginX").is_some() || num(g("ObjType"), 0.0) == 2.0));
    let var = |k: &str, page: f64| { let v = num(g(k), 65534.0); if (0.0..64.0).contains(&v) { v } else { page } };
    Some(Look { t, conn, vc: var("VariationColorIndex", cx.var_color), vs: var("VariationStyleIndex", cx.var_style) })
}
/// テーマに従う塗り・線・文字の色。読みやすさの直し (QuickStyleVariation の 8 塗り・4 線・2 文字) も掛ける
fn themed_color<'a>(look: &Look<'a>, g: &dyn Fn(&str) -> Option<T<'a>>, part: Part) -> Option<S> {
    let raw = |p: Part| {
        let (q, d) = match p { Part::Fill => ("QuickStyleFill", 100.0), Part::Line => ("QuickStyleLine", 100.0), Part::Font => ("QuickStyleFont", 0.0) };
        let dm = if p == Part::Font { 0.0 } else { 100.0 };
        look.color(p, num(g(&format!("{q}Color")), d), num(g(&format!("{q}Matrix")), dm)).filter(|x| !x.is_empty())
    };
    let c = raw(part)?;
    let bit = match part { Part::Fill => 8, Part::Line => 4, Part::Font => 2 };
    if to_i32(num(g("QuickStyleVariation"), 0.0)) & bit == 0 { return Some(c); }
    let white = u("#FFFFFF");
    let bg = look.t.colors.get(8).copied().flatten().unwrap_or(&white);
    let (f, l) = (raw(Part::Fill), raw(Part::Line));
    let t = if part == Part::Font { raw(Part::Font) } else { None };
    Some(readable(c, bg, &[t.as_deref(), f.as_deref(), l.as_deref()]))
}
/// 折れ線 (画面の座標) を d に足す。r > 0 なら、直線どうしの角を半径 r の弧にする
fn path_d(o: &mut String, p: &[Pt], line: &[bool], closed: bool, r: f64) {
    let n = p.len();
    let xy = |o: &mut String, q: Pt| { js_to_fixed_push(o, q[0], 2); o.push(' '); js_to_fixed_push(o, q[1], 2); };
    // 角 i を丸めるときの (弧の始め, 弧の終わり, 半径, 向き)。閉じた形は最後の点と最初の点が同じ
    let corner = |i: usize| -> Option<(Pt, Pt, f64, u8)> {
        if r <= 0.0 { return None; }
        let (prev, next) = if i == 0 || i == n - 1 { if !closed || n < 4 { return None; } (n - 2, 1) } else { (i - 1, i + 1) };
        let (inn, out) = (if i == 0 { n - 1 } else { i }, next);
        if !line[inn] || !line[out] { return None; }
        let v = p[i];
        let (a, b) = (p[prev], p[next]);
        let (la, lb) = (hypot2(a[0] - v[0], a[1] - v[1]), hypot2(b[0] - v[0], b[1] - v[1]));
        if la < 1e-9 || lb < 1e-9 { return None; }
        let (ux, uy, wx, wy) = ((a[0] - v[0]) / la, (a[1] - v[1]) / la, (b[0] - v[0]) / lb, (b[1] - v[1]) / lb);
        let (sum, dif) = (hypot2(ux + wx, uy + wy), hypot2(ux - wx, uy - wy));
        if sum < 1e-6 || dif < 1e-6 { return None; }
        let tan = dif / sum;
        let t = js_min(r / tan, js_min(la, lb) / 2.0);
        let cross = (-ux) * wy - (-uy) * wx;
        Some(([v[0] + ux * t, v[1] + uy * t], [v[0] + wx * t, v[1] + wy * t], t * tan, if cross > 0.0 { 1 } else { 0 }))
    };
    let arc = |o: &mut String, c: (Pt, Pt, f64, u8)| {
        o.push('A'); js_to_fixed_push(o, c.2, 2); o.push(' '); js_to_fixed_push(o, c.2, 2);
        o.push_str(if c.3 == 1 { " 0 0 1 " } else { " 0 0 0 " }); xy(o, c.1);
    };
    let first = if closed { corner(0) } else { None };
    o.push('M'); xy(o, first.map_or(p[0], |c| c.1));
    let end = if first.is_some() { n - 1 } else { n };
    for (i, &q) in p.iter().enumerate().take(end).skip(1) {
        match if i + 1 < n { corner(i) } else { None } {
            Some(c) => { o.push('L'); xy(o, c.0); arc(o, c); }
            None => { o.push('L'); xy(o, q); }
        }
    }
    if let Some(c) = first { o.push('L'); xy(o, c.0); arc(o, c); }
    if closed { o.push('Z'); }
}
fn geom_items<'a>(cx: &mut Ctx<'a>, chain: &[usize], g: &dyn Fn(&str) -> Option<T<'a>>, m: &M) {   // 形の幾何 (線・面) を描く物にする。線の太さ・模様・色・塗りはセルとテーマの様式から決める
    let geoms = cx.res.geometry(chain);
    if geoms.is_empty() { return; }
    let n = |k: &str, dd: f64| num(g(k), dd);
    let w = n("Width", 0.0); let hh = n("Height", 0.0);
    let d = cx.d;
    let look = look_of(cx, g);
    let themed = |k: &str| g(k).is_some_and(|x| eq(x, "Themed"));
    let lm = n("QuickStyleLineMatrix", 100.0);
    let line_e = look.as_ref().and_then(|l| l.entry(Part::Line, lm).1);
    let ex = |k: usize| look.as_ref().and_then(|l| l.line_ex(lm, k));
    // 線のセルの値 (Themed ならテーマの線の追加の設定、無ければ dd)
    let lv = |k: &str, i: usize, dd: f64| if themed(k) { ex(i).unwrap_or(dd) } else { n(k, dd) };
    let lw_raw = g("LineWeight");
    let lw_theme = if themed("LineWeight") { line_e.map(|e| e.w) } else { None };
    let line_w = js_max(0.0, match lw_theme { Some(x) => x / 914400.0, None => num(lw_raw, 0.01) }) * PX;
    let pattern = lv("LinePattern", 0, 1.0);
    let lc_raw = g("LineColor");
    let line_color = if themed("LineColor") { Some(look.as_ref().and_then(|l| themed_color(l, g, Part::Line)).unwrap_or_else(|| u("#000000"))) } else { color_of(lc_raw, &d.colors, Some(u("#000000"))) };
    let fill_e = look.as_ref().map(|l| l.entry(Part::Fill, n("QuickStyleFillMatrix", 100.0)));
    let fill_pattern = if themed("FillPattern") { fill_e.and_then(|(i, _)| look.as_ref().and_then(|l| arr(&l.t.fill_patterns, i - 1.0))).copied().filter(|&v| v >= 0.0).unwrap_or(1.0) } else { n("FillPattern", 1.0) };
    let fc_raw = g("FillForegnd");
    let fill_color = if themed("FillForegnd") { Some(look.as_ref().and_then(|l| themed_color(l, g, Part::Fill)).unwrap_or_else(|| u("#FFFFFF"))) } else { color_of(fc_raw, &d.colors, Some(u("#FFFFFF"))) };
    let trans = |k: &str, e: Option<&Fill>| if themed(k) { e.map_or(0.0, |e| js_max(0.0, js_min(1.0, 1.0 - e.alpha))) } else { n(k, 0.0) };
    let fill_trans = trans("FillForegndTrans", fill_e.and_then(|x| x.1)); let line_trans = trans("LineColorTrans", line_e);
    let cap = if themed("LineCap") { line_e.map(|e| e.cap).filter(|&c| c >= 0.0).unwrap_or(0.0) } else { n("LineCap", 0.0) };
    let cap = if cap == 1.0 || cap == 2.0 { cap } else { 0.0 };
    let compound = n("CompoundType", 0.0);
    let compound = if (1.0..=4.0).contains(&compound) { compound } else { 0.0 };
    let rounding = js_max(0.0, lv("Rounding", 1, 0.0)) * PX;
    // 影 (テーマの影は描かない)。ShapeShdwType が 0 ならページのずれ
    let shadow = if !themed("ShdwPattern") && n("ShdwPattern", 0.0) > 0.0 {
        let own = n("ShapeShdwType", 0.0) != 0.0;
        let dx = if own { n("ShapeShdwOffsetX", 0.125) } else { cx.shadow[0] };
        let dy = if own { n("ShapeShdwOffsetY", -0.125) } else { cx.shadow[1] };
        let c = color_of(g("ShdwForegnd"), &d.colors, Some(u("#000000"))).unwrap_or_else(|| u("#000000"));
        Some((dx * PX, -dy * PX, c, js_max(0.0, js_min(1.0, 1.0 - n("ShdwForegndTrans", 0.0)))))
    } else { None };
    let mut first_open: Option<Vec<Pt>> = None;
    let (mut fill_d, mut line_d) = (String::new(), String::new());
    let (mut shadow_fill_d, mut shadow_line_d) = (String::new(), String::new());
    let (mut has_fill, mut has_line) = (false, false);
    for (secs, rows) in &geoms {
        if num(sec_cell(secs, "NoShow"), 0.0) != 0.0 { continue; }
        let no_fill = num(sec_cell(secs, "NoFill"), 0.0) != 0.0;
        let no_line = num(sec_cell(secs, "NoLine"), 0.0) != 0.0;
        let mut subs: Vec<Sub> = Vec::new();
        let mut cur: Option<usize> = None;
        let (mut x, mut y) = (0.0f64, 0.0f64);
        macro_rules! start { ($p:expr) => {{ let p: Pt = $p; subs.push(Sub { pts: vec![p], line: vec![false], closed: false }); cur = Some(subs.len() - 1); x = p[0]; y = p[1]; }} }
        macro_rules! to { ($ps:expr) => {{
            let ps: Pts = $ps;
            if cur.is_none() { start!([x, y]); }
            let ci = cur.unwrap();
            subs[ci].pts.extend_from_slice(&ps.v);
            let len = subs[ci].pts.len(); subs[ci].line.resize(len, false);
            let l = ps.v.last().copied().or(ps.ghost);
            if let Some(l) = l { x = l[0]; y = l[1]; }
        }} }
        macro_rules! straight { ($ps:expr) => {{
            to!($ps);
            let ci = cur.unwrap(); let l = subs[ci].line.len(); if l > 1 { subs[ci].line[l - 1] = true; }
        }} }
        for (t, rs) in rows {
            let c = |k: &str| row_c(rs, k);
            let (xx, yy) = (num(c("X"), 0.0), num(c("Y"), 0.0));
            let (a, b, cc, dd) = (num(c("A"), 0.0), num(c("B"), 0.0), num(c("C"), 0.0), num(c("D"), 0.0));
            let tn = String::from_utf16_lossy(t);
            match tn.as_str() {
                "MoveTo" => start!([xx, yy]),
                "RelMoveTo" => start!([xx * w, yy * hh]),
                "LineTo" => straight!(pts(vec![[xx, yy]])),
                "RelLineTo" => straight!(pts(vec![[xx * w, yy * hh]])),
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
                    let k = ps.len();
                    to!(pts(ps));
                    let ci = cur.unwrap(); let l = subs[ci].line.len(); for i in l.saturating_sub(k)..l { if i > 0 { subs[ci].line[i] = true; } }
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
            let mut dstr = String::new();
            path_d(&mut dstr, &px, &sp.line, closed, rounding);
            let mut sdstr = String::new();
            if let Some((dx, dy, _, _)) = &shadow {
                let moved: Vec<Pt> = px.iter().map(|q| [q[0] + dx, q[1] + dy]).collect();
                path_d(&mut sdstr, &moved, &sp.line, closed, rounding);
            }
            if closed && !no_fill { fill_d.push_str(&dstr); shadow_fill_d.push_str(&sdstr); has_fill = true; }
            if !no_line { line_d.push_str(&dstr); shadow_line_d.push_str(&sdstr); has_line = true; if !closed && first_open.is_none() { first_open = Some(px); } }
        }
    }
    let fill = if fill_pattern > 0.0 && fill_color.as_ref().is_some_and(|x| !x.is_empty()) && has_fill { fill_color.clone() } else { None };
    let stroke = if pattern > 0.0 && line_color.as_ref().is_some_and(|x| !x.is_empty()) && has_line { line_color.clone() } else { None };
    if let Some((_, _, c, op)) = &shadow {
        // 影は、塗りがあれば塗りの形、無ければ線の形
        let o = &mut cx.o;
        if fill.is_some() {
            o.f.push(1.0); o.astr(&shadow_fill_d); o.str(c); o.f.push(*op); o.ostr(None); o.f.push(1.0); o.f.push(0.0); o.ostr(None); o.f.push(0.0); o.ostr(None); o.f.push(0.0); o.f.push(0.0);
            cx.items += 1;
        } else if stroke.is_some() {
            o.f.push(1.0); o.astr(&shadow_line_d); o.ostr(None); o.f.push(1.0); o.str(c); o.f.push(*op); o.f.push(js_max(0.5, line_w)); o.ostr(None); o.f.push(0.0); o.ostr(None); o.f.push(cap); o.f.push(0.0);
            cx.items += 1;
        }
    }
    if let Some(f) = &fill {
        let tg = if themed("FillForegnd") && fill_pattern == 1.0 { look.as_ref().and_then(|l| theme_grad(l, g)) } else { None };
        let paint = paint_of(cx, chain, g, f, m, w, hh, tg);
        let o = &mut cx.o;
        o.f.push(1.0); o.astr(&fill_d); o.str(f); o.f.push(1.0 - fill_trans); o.ostr(None); o.f.push(1.0); o.f.push(0.0); o.ostr(None); o.f.push(0.0);
        match &paint { Some(p) => o.astr(p), None => o.ostr(None) }
        o.f.push(0.0); o.f.push(0.0);
        cx.items += 1;
    }
    if let Some(st) = &stroke {
        let mut arrows: Vec<[f64; 5]> = Vec::new();
        if let Some(fo) = first_open.as_ref().filter(|f| f.len() >= 2) {
            let ba = lv("BeginArrow", 2, 0.0); let ea = lv("EndArrow", 4, 0.0);
            // 中心の丸・四角は小さめ、白抜きの三角・菱形は大きめ
            let scale = |a: f64| if a == 10.0 || a == 11.0 { 0.7 } else if (14.0..=18.0).contains(&a) || a == 22.0 { 1.2 } else { 1.0 };
            let size = |k: &str, i: usize, a: f64| (2.0 + lv(k, i, 2.0) * 1.5) * js_max(1.0, line_w) * scale(a);
            let ang_of = |p: Pt, q: Pt| atan2(q[1] - p[1], q[0] - p[0]);
            if ba > 0.0 { arrows.push([fo[0][0], fo[0][1], ang_of(fo[1], fo[0]), size("BeginArrowSize", 3, ba), ba]); }
            if ea > 0.0 { let l = fo.len(); arrows.push([fo[l - 1][0], fo[l - 1][1], ang_of(fo[l - 2], fo[l - 1]), size("EndArrowSize", 5, ea), ea]); }
        }
        let mut dash = String::new();
        let has_dash = dash_of(pattern, line_w, &mut dash);
        let o = &mut cx.o;
        o.f.push(1.0); o.astr(&line_d); o.ostr(None); o.f.push(1.0); o.str(st); o.f.push(1.0 - line_trans); o.f.push(js_max(0.5, line_w));
        if has_dash { o.astr(&dash); } else { o.ostr(None); }
        o.f.push(arrows.len() as f64); for a in arrows { o.f.extend_from_slice(&a); }
        o.ostr(None);
        o.f.push(cap); o.f.push(compound);
        cx.items += 1;
    }
}

// ---- 1 色でない塗り (【追加 0.12324】グラデーションと模様) ----
/// テーマのグラデーション (停止点の位置・色・濃さ、向き (度)、中心から広がるか)
type ThemePaint = (Vec<(f64, S, f64)>, f64, bool);
/// 塗りがテーマに従い、指す項目がグラデーションなら、その停止点の色を決める
fn theme_grad<'a>(look: &Look<'a>, g: &dyn Fn(&str) -> Option<T<'a>>) -> Option<ThemePaint> {
    if g("FillGradientEnabled").is_some_and(|x| !eq(x, "Themed")) { return None; }
    let (idx, _) = look.entry(Part::Fill, num(g("QuickStyleFillMatrix"), 100.0));
    if idx < 1.0 { return None; }
    let gr = arr(&look.t.fill_grads, idx - 1.0)?.as_ref()?;
    let base = theme_color(look.t, num(g("QuickStyleFillColor"), 100.0), look.vc);
    let trans = if g("FillForegndTrans").is_some_and(|x| eq(x, "Themed")) { 0.0 } else { js_max(0.0, js_min(1.0, num(g("FillForegndTrans"), 0.0))) };
    let mut stops: Vec<(f64, S, f64)> = gr.stops.iter().filter_map(|(p, f)| {
        let c = if f.ph { base } else { f.color.filter(|x| !x.is_empty()).or(base) };
        let c = c.filter(|x| !x.is_empty())?;
        Some((js_max(0.0, js_min(1.0, *p)), adjust(c, f.tint, f.shade), js_max(0.0, js_min(1.0, f.alpha)) * (1.0 - trans)))
    }).collect();
    stops.sort_by(|a, b| a.0.total_cmp(&b.0));
    (stops.len() >= 2).then_some((stops, gr.ang, gr.path))
}
/// 塗りの描き方を文字にしたもの。1 色なら None。
///   "L x1 y1 x2 y2|位置 色 濃さ|…"      まっすぐなグラデーション (ページの座標の 2 点)
///   "R a b c d e f|位置 色 濃さ|…"      丸いグラデーション (半径 1 の円をページに写す行列)
///   "H 線の向き 間隔|地の色 濃さ"       模様 (線の向きは 1 横・2 縦・4 右上がり・8 右下がり・16 点 の和。線の色は塗りの色)
/// 番号と向きの対応・FillGradientDir の中心は libvisio (MPL-2.0) の VSDContentCollector.cpp を参考にした
fn paint_of<'a>(cx: &Ctx<'a>, chain: &[usize], g: &dyn Fn(&str) -> Option<T<'a>>, fg: &[u16], m: &M, w: f64, h: f64, theme: Option<ThemePaint>) -> Option<String> {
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
    if let Some((s, a, path)) = theme {   // テーマの塗りがグラデーション
        stops = s; ang = a * PI / 180.0;
        if path { center = Some([0.5, 0.5]); }
    } else if stops.len() >= 2 {
        if (1.0..=13.0).contains(&dir) {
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
    let vs: Vec<S> = vals.iter().map(|(_, v)| u(&crate::base::jsutil::js_num_str(*v))).collect();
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
    let look = look_of(cx, g);
    let themed_font = || look.as_ref().and_then(|l| themed_color(l, g, Part::Font)).unwrap_or_else(|| u("#000000"));
    let font_name = |font: Option<T<'a>>| -> Option<S> {
        let name: Option<S> = match font { None => None, Some(f) => if is_digits(f) { let i = js_number(f); d.fonts.iter().find(|(k, _)| *k == i).map(|(_, v)| v.to_vec()).filter(|v| !v.is_empty()) } else { Some(f.to_vec()) } };
        name.filter(|f| !f.is_empty() && !eq(f, "Themed"))
    };
    let char_of = |cp: &[u16]| {
        let c = |k: &str| res.row_cell(chain, &u("Character"), cp, Some(cp), k);
        let on = |k: &str| num(c(k), 0.0) != 0.0;
        let st = num(c("Style"), 0.0);
        let size = js_max(1.0, num(c("Size"), 1.0 / 6.0) * PX);
        let raw = c("Color");
        let color = if raw.is_some_and(|x| eq(x, "Themed")) { themed_font() } else { color_of(raw, &d.colors, Some(u("#000000"))).filter(|x| !x.is_empty()).unwrap_or_else(|| u("#000000")) };
        let si = to_i32(st);
        let deco = (on("Strikethru") as u8) | (on("DoubleStrikethrough") as u8) << 1 | (on("DblUnderline") as u8) << 2 | (on("Overline") as u8) << 3 | ((si & 8 != 0) as u8) << 4;
        let asian = c("AsianFont").filter(|f| !eq(f, "0"));
        Char { size, color, bold: si & 1 != 0, italic: si & 2 != 0, underline: si & 4 != 0, font: font_name(c("Font")), deco,
            case: num(c("Case"), 0.0), pos: num(c("Pos"), 0.0), scale: js_max(0.1, js_min(10.0, num(c("FontScale"), 1.0))), spacing: num(c("Letterspace"), 0.0) * PX, asian: font_name(asian) }
    };
    let para_of = |pp: &[u16]| {
        let c = |k: &str| res.row_cell(chain, &u("Paragraph"), pp, Some(pp), k);
        let px = |k: &str| num(c(k), 0.0) * PX;
        let line = num(c("SpLine"), -1.2);
        let bullet = num(c("Bullet"), 0.0);
        let mark: S = if bullet >= 1.0 {
            c("BulletStr").filter(|x| !x.is_empty()).map(|x| x.to_vec()).unwrap_or_else(|| u(match bullet as i64 { 2 => "\u{25CB}", 3 => "\u{25A0}", 4 => "\u{25A1}", 5 => "\u{2756}", 6 => "\u{27A2}", 7 => "\u{2713}", _ => "\u{2022}" }))
        } else { Vec::new() };
        Para { align: num(c("HorzAlign"), 1.0), ind: [px("IndFirst"), px("IndLeft"), px("IndRight")],
            sp: [px("SpBefore"), px("SpAfter"), if line > 0.0 { line * PX } else if line < 0.0 { line } else { -1.2 }], mark, runs: Vec::new() }
    };
    let mut paras: Vec<Para> = Vec::new();
    let mut have_p = false;
    for (t, cp, pp) in &runs {
        for (i, part) in split_lines(t).into_iter().enumerate() {
            if i > 0 || !have_p { paras.push(para_of(pp)); have_p = true; }
            if !part.is_empty() {
                let mut clean: S = part.into_iter().filter(|&c| !((c <= 0x08) || (0x0B..=0x1F).contains(&c) || c == 0xFFFC)).collect();
                let f = char_of(cp);
                let p = paras.last_mut().unwrap();
                if f.case == 1.0 || f.case == 2.0 {
                    let start = p.runs.last().and_then(|r| r.0.last()).is_none_or(|&c| js_ws(c));
                    clean = change_case(&clean, f.case == 2.0, start);
                }
                p.runs.push((clean, f));
            }
        }
    }
    while paras.last().is_some_and(|p| p.runs.is_empty()) { paras.pop(); }
    if paras.is_empty() { return; }
    let mg = |k: &str, dd: f64| n(k, dd) * PX;
    let margin = [mg("LeftMargin", 4.0 / 72.0), mg("RightMargin", 4.0 / 72.0), mg("TopMargin", 4.0 / 72.0), mg("BottomMargin", 4.0 / 72.0)];
    let valign = n("VerticalAlign", 1.0);
    // 文字の背景: 0・255・無しは塗らない。数は色の表の (番号 − 1)
    let bg: Option<S> = match g("TextBkgnd") {
        Some(v) if is_digits(v) => { let i = js_number(v); if i >= 1.0 && i != 255.0 { color_of(Some(&u(&crate::base::jsutil::js_num_str(i - 1.0))), &d.colors, None) } else { None } }
        Some(v) => color_of(Some(v), &d.colors, None),
        None => None,
    };
    let bg_opacity = js_max(0.0, js_min(1.0, 1.0 - n("TextBkgndTrans", 0.0)));
    let vertical = n("TextDirection", 0.0) == 1.0;
    // タブの位置 (inch) と揃え。タブの区画の最初の行の Position…・Alignment… のセル
    let mut tabs: Vec<(f64, f64)> = Vec::new();
    if let Some(sec) = chain.iter().find_map(|&c| d.shapes[c].secs.iter().map(|x| &x.1).find(|x| eq(x.n, "Tabs")))
        && let Some((_, row)) = sec.rows.first() {
            for (k, v) in &row.cells {
                if k.len() >= 8 && eq(&k[..8], "Position") {
                    let mut a = u("Alignment"); a.extend_from_slice(&k[8..]);
                    tabs.push((num(Some(v), 0.0) * PX, num(get(&row.cells, &a), 0.0)));
                }
            }
            tabs.sort_by(|a, b| a.0.total_cmp(&b.0));
        }
    let tab_step = js_max(1.0, n("DefaultTabStop", 0.5) * PX);
    let o = &mut cx.o;
    o.f.extend_from_slice(&[2.0, ox, oy, ww, hh, angle, paras.len() as f64]);
    for p in &paras {
        o.f.push(p.align); o.f.extend_from_slice(&p.ind); o.f.extend_from_slice(&p.sp);
        if p.mark.is_empty() { o.ostr(None); } else { o.str(&p.mark); }
        o.f.push(p.runs.len() as f64);
        for (t, c) in &p.runs {
            o.str(t); o.f.push(c.size); o.str(&c.color); o.f.push(c.bold as u8 as f64); o.f.push(c.italic as u8 as f64); o.f.push(c.underline as u8 as f64); o.ostr(c.font.as_deref());
            o.f.extend_from_slice(&[c.deco as f64, c.pos, c.scale, c.spacing]); o.ostr(c.asian.as_deref());
        }
    }
    o.f.push(valign); o.f.extend_from_slice(&margin);
    o.ostr(bg.as_deref()); o.f.push(bg_opacity); o.f.push(vertical as u8 as f64); o.f.push(tab_step);
    o.f.push(tabs.len() as f64); for (a, b) in tabs { o.f.push(a); o.f.push(b); }
    cx.items += 1;
}

/// 大文字にする (words なら語の頭だけ。start は前の文字が空白か文の始め)
fn change_case(s: &[u16], words: bool, start: bool) -> S {
    let mut out = Vec::with_capacity(s.len());
    let mut head = start;
    for r in char::decode_utf16(s.iter().copied()) {
        match r {
            Ok(c) => {
                if !words || head { let mut b = [0u16; 2]; for u in c.to_uppercase() { out.extend_from_slice(u.encode_utf16(&mut b)); } }
                else { let mut b = [0u16; 2]; out.extend_from_slice(c.encode_utf16(&mut b)); }
                head = c.is_whitespace();
            }
            Err(e) => { out.push(e.unpaired_surrogate()); head = false; }
        }
    }
    out
}

struct Char { size: f64, color: S, bold: bool, italic: bool, underline: bool, font: Option<S>, deco: u8, case: f64, pos: f64, scale: f64, spacing: f64, asian: Option<S> }   // 文字の書式
struct Para { align: f64, ind: [f64; 3], sp: [f64; 3], mark: S, runs: Vec<(S, Char)> }   // 段落 (揃え・字下げ・前後と行の間・箇条書きの印・文字)

/// ページ 1 枚を描く物にする。doc = packDoc の数の並び (nd 個) と文字 (ns 字、UTF-16)。page はページの番号、max は描く物の上限。
/// OUT_F64 = [幅 px, 高さ px, 打ち切り 0/1, 物の数, 物…] (model.ts の layoutPage が DrawPage に戻す)。RESULT = 文字 (UTF-16LE)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn vsd_layout(nd_p: *const f64, nd: usize, s_p: *const u16, ns: usize, page: usize, max: f64) { unsafe {
    let n = if nd == 0 { &[][..] } else { std::slice::from_raw_parts(nd_p, nd) };
    let s = if ns == 0 { &[][..] } else { std::slice::from_raw_parts(s_p, ns) };
    let d = read_doc(n, s);
    let mut out = Out { f: vec![0.0, 0.0, 0.0, 0.0], s: Vec::new() };
    if let Some(pg) = d.pages.get(page) {
        let pc = |k: &str| get(&pg.cells, &u(k));
        let page_scale = num(pc("PageScale"), 1.0);
        let ds = num(pc("DrawingScale"), 1.0); let draw_scale = if ds == 0.0 { 1.0 } else { ds };
        let sc = (page_scale / draw_scale).abs(); let scale = if sc == 0.0 || sc.is_nan() { 1.0 } else { sc };
        let ww = num(pc("PageWidth"), 8.5) * scale; let hh = num(pc("PageHeight"), 11.0) * scale;
        let vci = num(pc("VariationColorIndex"), 0.0); let vsi = num(pc("VariationStyleIndex"), 0.0);
        let shadow = [num(pc("ShdwOffsetX"), 0.125), num(pc("ShdwOffsetY"), -0.125)];
        let mut cx = Ctx { d: &d, res: Res { d: &d }, scale, h: hh, var_color: if (0.0..64.0).contains(&vci) { vci } else { 0.0 }, var_style: if (0.0..64.0).contains(&vsi) { vsi } else { 0.0 },
            items: 0, visits: 0, cut: false, max, hidden: Vec::new(), shadow, o: out };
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
