// 【追加 0.11213】MathML の木 (MNode) を文字にする (mathString) と、数式の SVG (foreignObject に MathML、mathSvg) を作る
// (src/office-core/odf/math.ts の mathString・mathExtent・mathSvg から移した。0.11212 までの TypeScript は tests/unit/ref/odf-math-svg-ts.ts)。
// 入力は木を TypeScript が並べた字 (節: U+0002 名 U+0001 (属性名 U+0001 値 U+0001)… U+0004 子… U+0003、文字の子: U+0005 文字 U+0006)。出力は UTF-16 の文字
use crate::base::jsutil::{js_num_push, js_to_fixed_push};
use crate::office::ooxml::package::slice;
use crate::set_result;
use crate::base::xml::{trim, u};
use crate::office::common::omml::cp_at;

struct N { tag: Vec<u16>, attrs: Vec<(Vec<u16>, Vec<u16>)>, kids: Vec<C> }   // 要素 1 つ (名前・属性・子)
enum C { E(N), T(Vec<u16>) }   // 子 (E 要素・T 文字)

/// 並べた字を木に戻す (終わりまで読めなければ None)
fn parse(t: &[u16]) -> Option<N> {
    let field = |i: &mut usize, stop: u16| -> Option<Vec<u16>> { let a = *i; while *i < t.len() && t[*i] != stop { *i += 1; } if *i >= t.len() { return None; } let v = t[a..*i].to_vec(); *i += 1; Some(v) };
    // 自前の積み上げで読む
    let mut stack: Vec<N> = Vec::new();
    let mut i = 0;
    let mut root: Option<N> = None;
    while i < t.len() {
        match t[i] {
            2 => {
                i += 1;
                let tag = field(&mut i, 1)?;
                let mut attrs = Vec::new();
                while i < t.len() && t[i] != 4 { let k = field(&mut i, 1)?; let v = field(&mut i, 1)?; attrs.push((k, v)); }
                if i >= t.len() { return None; }
                i += 1;
                stack.push(N { tag, attrs, kids: Vec::new() });
            }
            5 => { i += 1; let x = field(&mut i, 6)?; stack.last_mut()?.kids.push(C::T(x)); }
            3 => { i += 1; let n = stack.pop()?; match stack.last_mut() { Some(p) => p.kids.push(C::E(n)), None => { root = Some(n); } } }
            _ => return None,
        }
    }
    if stack.is_empty() { root } else { None }
}

fn push(o: &mut Vec<u16>, s: &str) { o.extend(s.encode_utf16()); }   // 文字列 s を UTF-16 で足す
fn esc_text(o: &mut Vec<u16>, s: &[u16], attr: bool) {   // XML の特殊文字を書き換えて足す (attr のときは " も)
    for &c in s {
        match c { 0x26 => push(o, "&amp;"), 0x3C => push(o, "&lt;"), 0x3E => push(o, "&gt;"), 0x22 if attr => push(o, "&quot;"), _ => o.push(c) }
    }
}
fn math_string(o: &mut Vec<u16>, m: &N) {   // 要素 m を開始タグから中身、終了タグまで文字列にして足す
    o.push(0x3C); o.extend_from_slice(&m.tag);
    for (k, v) in &m.attrs { o.push(0x20); o.extend_from_slice(k); push(o, "=\""); esc_text(o, v, true); o.push(0x22); }
    if m.tag == u("math") { push(o, " xmlns=\"http://www.w3.org/1998/Math/MathML\""); }
    o.push(0x3E);
    for c in &m.kids { match c { C::E(x) => math_string(o, x), C::T(t) => esc_text(o, t, false) } }
    push(o, "</"); o.extend_from_slice(&m.tag); o.push(0x3E);
}

fn jmax(a: f64, b: f64) -> f64 { if a.is_nan() || b.is_nan() { f64::NAN } else if a > b { a } else { b } }   // JS の Math.max と同じ (どちらかが NaN なら NaN)
fn jmin(a: f64, b: f64) -> f64 { if a.is_nan() || b.is_nan() { f64::NAN } else if a < b { a } else { b } }   // JS の Math.min と同じ (どちらかが NaN なら NaN)
#[derive(Clone, Copy)]
struct Ext { h: f64, w: f64 }
fn extent_c(c: &C, depth: usize) -> Ext {   // 子 1 つ (文字か要素) の高さ・幅の見積り
    match c {
        C::T(t) => { let tt = trim(t); let (mut i, mut n) = (0, 0usize); while i < tt.len() { i += cp_at(tt, i).1; n += 1; } Ext { h: 1.2, w: jmax(0.3, n as f64 * 0.62) } }
        C::E(m) => extent(m, depth),
    }
}
fn extent(m: &N, depth: usize) -> Ext {   // 要素 m の高さ・幅の見積り (入れ子が 64 を超えたら既定の大きさ)
    if depth > 64 { return Ext { h: 1.2, w: 1.0 }; }
    let k: Vec<Ext> = m.kids.iter().map(|x| extent_c(x, depth + 1)).collect();
    let sum = |a: &[Ext]| a.iter().fold(0.0, |t, x| t + x.w);
    let max_h = |a: &[Ext]| a.iter().fold(1.2, |t, x| jmax(t, x.h));
    let g = |i: usize| k.get(i).copied();
    let tag = String::from_utf16_lossy(&m.tag);
    match tag.as_str() {
        "mfrac" => Ext { h: g(0).map_or(1.0, |x| x.h) + g(1).map_or(1.0, |x| x.h) + 0.3, w: jmax(g(0).map_or(1.0, |x| x.w), g(1).map_or(1.0, |x| x.w)) + 0.4 },
        "msqrt" => Ext { h: max_h(&k) + 0.25, w: sum(&k) + 1.0 },
        "mroot" => Ext { h: g(0).map_or(1.0, |x| x.h) + 0.25, w: g(0).map_or(1.0, |x| x.w) + 1.2 },
        "msup" | "msub" => Ext { h: g(0).map_or(1.0, |x| x.h) + 0.35, w: g(0).map_or(1.0, |x| x.w) + g(1).map_or(0.0, |x| x.w * 0.7) },
        "msubsup" => Ext { h: g(0).map_or(1.0, |x| x.h) + 0.7, w: g(0).map_or(1.0, |x| x.w) + jmax(g(1).map_or(0.0, |x| x.w), g(2).map_or(0.0, |x| x.w)) * 0.7 },
        "munder" | "mover" => Ext { h: g(0).map_or(1.0, |x| x.h) + g(1).map_or(0.0, |x| x.h * 0.7), w: jmax(g(0).map_or(1.0, |x| x.w), g(1).map_or(0.0, |x| x.w * 0.7)) },
        "munderover" => Ext {
            h: g(0).map_or(1.6, |x| x.h * 1.4) + g(1).map_or(0.0, |x| x.h * 0.7) + g(2).map_or(0.0, |x| x.h * 0.7),
            w: jmax(jmax(g(0).map_or(1.4, |x| x.w * 1.4), g(1).map_or(0.0, |x| x.w) * 0.7), g(2).map_or(0.0, |x| x.w) * 0.7),
        },
        "mtable" => Ext { h: k.iter().fold(0.0, |t, x| t + x.h) + 0.2 * k.len() as f64, w: k.iter().fold(1.0, |t, x| jmax(t, x.w)) },
        "mtr" | "mlabeledtr" => Ext { h: max_h(&k), w: sum(&k) + 0.6 * k.len() as f64 },
        "mo" => Ext { h: 1.2, w: sum(&k) + 0.45 },
        _ => Ext { h: max_h(&k), w: sum(&k) },
    }
}

/// mode 0: mathString(木)、mode 1: mathSvg(木, w, hgt)。結果は UTF-16 の文字 (RESULT)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn odf_math_svg(tp: *const u16, tn: usize, mode: u32, w: f64, hgt: f64) -> i32 { unsafe {
    let Some(m) = parse(slice(tp, tn)) else { return -1 };
    let mut o: Vec<u16> = Vec::new();
    if mode == 0 { math_string(&mut o, &m); }
    else {
        let w = jmax(20.0, if w == 0.0 || w.is_nan() { 300.0 } else { w });
        let hgt = jmax(16.0, if hgt == 0.0 || hgt.is_nan() { 60.0 } else { hgt });
        let ext = extent(&m, 0);
        let font = jmax(6.0, jmin(jmin(48.0, hgt * 0.92 / ext.h), w * 0.96 / ext.w));
        let (mut ws, mut hs, mut fs) = (String::new(), String::new(), String::new());
        js_num_push(&mut ws, w); js_num_push(&mut hs, hgt); js_to_fixed_push(&mut fs, font, 1);
        push(&mut o, "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\""); push(&mut o, &ws); push(&mut o, "\" height=\""); push(&mut o, &hs);
        push(&mut o, "\" viewBox=\"0 0 "); push(&mut o, &ws); o.push(0x20); push(&mut o, &hs); push(&mut o, "\"><foreignObject x=\"0\" y=\"0\" width=\""); push(&mut o, &ws);
        push(&mut o, "\" height=\""); push(&mut o, &hs); push(&mut o, "\"><div xmlns=\"http://www.w3.org/1999/xhtml\" style=\"width:"); push(&mut o, &ws);
        push(&mut o, "px;height:"); push(&mut o, &hs); push(&mut o, "px;display:flex;align-items:center;justify-content:center;font-size:"); push(&mut o, &fs);
        push(&mut o, "px;color:#000\">");
        if m.tag == u("math") { math_string(&mut o, &m); }
        else { math_string(&mut o, &N { tag: u("math"), attrs: Vec::new(), kids: vec![C::E(m)] }); }
        push(&mut o, "</div></foreignObject></svg>");
    }
    set_result(o.iter().flat_map(|c| c.to_le_bytes()).collect());
    0
}}
