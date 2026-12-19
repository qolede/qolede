// =================================================================================================
// 【追加 0.9941】Jw_cad の文字の形 (0.9902 までの jww.ts の applySpecial・applyTextPitch・toVertical と jww-special.ts の jwwSpecialLayout)。
//   特殊文字 (^u 上付き・^d 下付き・^c 中付き・^o ^w 重ね・^n ^b ^B 重ね・^* ^^・末尾の ^1〜^9・^! ^/ ^_ ^- ^$n ^# ^\ ^& ^% の書体の途中変更)
//   を描く字の並び (JSON) に直し、字の幅と字間 (全角 1・半角 0.5)・縦字の積み方を決める。
//   結果は CadText に代入する欄の並び (代入の順も前の TypeScript と同じにする。後から足す欄は JSON の順に効く)。
//   大きさと位置の値は cad-viewer-plus (MIT、Copyright (c) 2026 mlightcad) の jwwSpecialText.ts が Jw_cad の画面と見比べて決めた値。
// =================================================================================================
use crate::jsutil::js_num_str;
use std::vec::Vec;

/// CadText に代入する欄 (jww.ts の TEXT_SET と同じ番号)
pub(crate) const SET_TXT: f64 = 1.0;      // 文字 (位置, 長さ)
pub(crate) const SET_GLYPHS: f64 = 2.0;   // 字の並び (JSON の位置, 長さ)
pub(crate) const SET_WF: f64 = 3.0;
pub(crate) const SET_FITW: f64 = 4.0;
pub(crate) const SET_FITSP: f64 = 5.0;
pub(crate) const SET_HALFSP: f64 = 6.0;   // 値なし (true)
pub(crate) const SET_VERT: f64 = 7.0;     // 値なし (isVert = true)
pub(crate) const SET_ROT: f64 = 8.0;
pub(crate) const SET_HA: f64 = 9.0;
pub(crate) const SET_VA: f64 = 10.0;
pub(crate) const SET_ALIGN: f64 = 11.0;   // x, y
pub(crate) const SET_MIRROR: f64 = 12.0;
pub(crate) const SET_OBLIQUE: f64 = 13.0;
pub(crate) const SET_BOLD: f64 = 14.0;    // 値なし (true)

/// 字 (コードポイント) ごとに分ける (Array.from と同じ。対にならないサロゲートは 1 字)
pub(crate) fn chars(t: &[u16]) -> Vec<&[u16]> {
    let mut v = Vec::new();
    let mut i = 0;
    while i < t.len() {
        let n = if (0xD800..0xDC00).contains(&t[i]) && i + 1 < t.len() && (0xDC00..0xE000).contains(&t[i + 1]) { 2 } else { 1 };
        v.push(&t[i..i + n]);
        i += n;
    }
    v
}
fn one(c: &[u16], u: u16) -> bool { c.len() == 1 && c[0] == u }
/// jwwCharCells: CP932 で 1 バイトの字 (ASCII の 0x20〜0x7E と半角カナ) は半角
fn cells(c: &[u16]) -> f64 { if c.len() == 1 && ((0x20..=0x7E).contains(&c[0]) || (0xFF61..=0xFF9F).contains(&c[0])) { 0.5 } else { 1.0 } }
/// applyTextPitch・toVertical の全角 (コードポイントが 0x100 以上で半角カナでない)
fn full(c: &[u16]) -> bool {
    let cp = if c.len() == 2 { 0x10000 + (((c[0] as u32) - 0xD800) << 10) + ((c[1] as u32) - 0xDC00) } else { c[0] as u32 };
    cp >= 0x100 && !(c.len() == 1 && (0xFF61..=0xFF9F).contains(&c[0]))
}

#[derive(Clone, PartialEq)]
enum Sv { T, Pen(u32) }
struct Glyph { t: Vec<u16>, w: f64, adv: bool, s: f64, y: f64, st: Option<Vec<(&'static str, Sv)>> }

const SMALL: f64 = 0.5;     // 上付き・下付き・中付き
const OVERLAY: f64 = 0.6;   // ^o ^w

fn set(cur: &mut Vec<(&'static str, Sv)>, k: &'static str, v: Sv) {
    match cur.iter_mut().find(|e| e.0 == k) { Some(e) => e.1 = v, None => cur.push((k, v)) }
}
/// jwwSpecialLayout の印の見つけ方 (/\^[udcownbB*^1-9!/_\-#\\¥&%]|\^\$[1-9]/)
fn has_special(t: &[u16]) -> bool {
    for i in 0..t.len().saturating_sub(1) {
        if t[i] != 0x5E { continue; }
        let c = t[i + 1];
        if c < 0x80 && b"udcownbB*^123456789!/_-#\\&%".contains(&(c as u8)) || c == 0xA5 { return true; }
        if c == 0x24 && i + 2 < t.len() && (0x31..=0x39).contains(&t[i + 2]) { return true; }
    }
    false
}
/// jwwSpecialLayout: 特殊文字を含むなら (描く文字, 字の並び)
fn special(text: &[u16]) -> Option<(Vec<u16>, Vec<Glyph>)> {
    if !has_special(text) { return None; }
    let ch = chars(text);
    let mut glyphs: Vec<Glyph> = Vec::new();
    let mut plain: Vec<u16> = Vec::new();
    let (mut on, mut changed, mut last_adv) = (true, false, false);
    let mut cur: Vec<(&'static str, Sv)> = Vec::new();
    let push = |g: Glyph, cur: &Vec<(&'static str, Sv)>, glyphs: &mut Vec<Glyph>, plain: &mut Vec<u16>, last_adv: &mut bool| {
        let mut g = g;
        if !cur.is_empty() { g.st = Some(cur.clone()); }
        plain.extend_from_slice(&g.t);
        if g.adv { *last_adv = true; }
        glyphs.push(g);
    };
    let mut i = 0usize;
    while i < ch.len() {
        let c = ch[i];
        let code = if one(c, 0x5E) { ch.get(i + 1).copied() } else { None };
        let is = |u: u16| code.map(|x| one(x, u)).unwrap_or(false);
        if is(0x2A) || is(0x5E) { on = is(0x5E); i += 2; changed = true; continue; }
        if on && code.map(|x| x.len() == 1 && (0x31..=0x39).contains(&x[0])).unwrap_or(false) && i + 2 == ch.len() { i += 2; changed = true; continue; }
        if on && is(0x24) && ch.get(i + 2).map(|x| x.len() == 1 && (0x31..=0x39).contains(&x[0])).unwrap_or(false) {
            set(&mut cur, "pen", Sv::Pen((ch[i + 2][0] - 0x30) as u32)); i += 3; changed = true; continue;
        }
        if on && code.map(|x| x.len() == 1 && (b"!/_-#\\&%".iter().any(|&b| b as u16 == x[0]) || x[0] == 0xA5)).unwrap_or(false) {
            let k = code.unwrap()[0];
            match k {
                0x21 => set(&mut cur, "b", Sv::T),
                0x2F => set(&mut cur, "i", Sv::T),
                0x5F => set(&mut cur, "u", Sv::T),
                0x2D => set(&mut cur, "x", Sv::T),
                0x5C | 0xA5 => set(&mut cur, "g", Sv::T),
                0x23 => cur.retain(|e| !matches!(e.0, "b" | "i" | "u" | "x")),
                0x26 => cur.retain(|e| e.0 != "g"),
                _ => cur.clear(),
            }
            i += 2; changed = true; continue;
        }
        let next = ch.get(i + 2).copied();
        let kind = code.and_then(|x| if x.len() == 1 && b"udcownbB".iter().any(|&b| b as u16 == x[0]) { Some(x[0]) } else { None });
        if !on || next.is_none() || kind.is_none() {
            push(Glyph { t: c.to_vec(), w: cells(c), adv: true, s: 1.0, y: 0.0, st: None }, &cur, &mut glyphs, &mut plain, &mut last_adv);
            i += 1;
            continue;
        }
        changed = true;
        let (k, next) = (kind.unwrap(), next.unwrap());
        let overlay = |t: Vec<u16>, s: f64, last_adv: bool| {
            let w = chars(&t).iter().fold(0.0, |a, c| a + cells(c));
            if last_adv { Glyph { t, w, adv: false, s, y: (1.0 - s) / 2.0, st: None } } else { Glyph { t, w: w * s, adv: true, s, y: (1.0 - s) / 2.0, st: None } }
        };
        if k == 0x75 || k == 0x64 || k == 0x63 {
            let y = if k == 0x75 { 1.0 - SMALL } else if k == 0x64 { 0.0 } else { (1.0 - SMALL) / 2.0 };
            push(Glyph { t: next.to_vec(), w: cells(next), adv: true, s: SMALL, y, st: None }, &cur, &mut glyphs, &mut plain, &mut last_adv);
            i += 3;
        } else if k == 0x77 {
            let pair: Vec<u16> = ch[i + 2..(i + 4).min(ch.len())].concat();
            let n = chars(&pair).len();
            let g = overlay(pair, OVERLAY, last_adv);
            push(g, &cur, &mut glyphs, &mut plain, &mut last_adv);
            i += 2 + n;
        } else {
            let g = overlay(next.to_vec(), if k == 0x6F { OVERLAY } else { 1.0 }, last_adv);
            push(g, &cur, &mut glyphs, &mut plain, &mut last_adv);
            i += 3;
        }
    }
    if changed { Some((plain, glyphs)) } else { None }
}

fn json_str(out: &mut Vec<u16>, t: &[u16]) {
    out.push(0x22);
    for &c in t {
        match c {
            0x22 => out.extend_from_slice(&[0x5C, 0x22]),
            0x5C => out.extend_from_slice(&[0x5C, 0x5C]),
            0..=0x1F => out.extend(format!("\\u{:04x}", c).encode_utf16()),
            _ => out.push(c),
        }
    }
    out.push(0x22);
}
fn glyphs_json(glyphs: &[Glyph], print: &dyn Fn(u32) -> String, screen: &dyn Fn(u32) -> Option<String>) -> Vec<u16> {
    let mut o: Vec<u16> = Vec::new();
    let raw = |o: &mut Vec<u16>, s: &str| o.extend(s.encode_utf16());
    raw(&mut o, "[");
    for (n, g) in glyphs.iter().enumerate() {
        if n > 0 { raw(&mut o, ","); }
        raw(&mut o, "{\"t\":");
        json_str(&mut o, &g.t);
        raw(&mut o, &format!(",\"w\":{},\"adv\":{},\"s\":{},\"y\":{}", js_num_str(g.w), g.adv, js_num_str(g.s), js_num_str(g.y)));
        if let Some(st) = &g.st {
            raw(&mut o, ",\"st\":{");
            let mut pen = None;
            for (m, (k, v)) in st.iter().enumerate() {
                if m > 0 { raw(&mut o, ","); }
                match v { Sv::T => raw(&mut o, &format!("\"{}\":true", k)), Sv::Pen(p) => { pen = Some(*p); raw(&mut o, &format!("\"{}\":{}", k, p)); } }
            }
            // 【0.3404】^$1〜^$9 の文字色: 線色の印刷向けの色と Jw_cad の画面の色
            if let Some(p) = pen {
                let c = print(p);
                let cs = screen(p).filter(|s| !s.is_empty()).unwrap_or_else(|| c.clone());
                raw(&mut o, &format!(",\"c\":\"{}\",\"cs\":\"{}\"", c, cs));
            }
            raw(&mut o, "}");
        }
        raw(&mut o, "}");
    }
    raw(&mut o, "]");
    o
}

/// 文字の形 (均等割付でない文字)。text は描く文字、size_x は幅 (絶対値)、h は高さ、end は始点から終点までの長さ。
/// ops に代入の並び (欄の番号と値) を足し、数を返す。文字の列は push_text で置き場に置いて (位置, 長さ) を得る
pub(crate) fn shape(ops: &mut Vec<f64>, text: &[u16], size_x: f64, h: f64, spacing: f64, end: f64, rot: f64, vert: bool, special_on: bool,
    print: &dyn Fn(u32) -> String, screen: &dyn Fn(u32) -> Option<String>, push_text: &mut dyn FnMut(&[u16]) -> (f64, f64)) -> u32 {
    let mut n = 0u32;
    let mut txt: Vec<u16> = text.to_vec();
    // applySpecial (横書きだけ。「^@」で始まる画像などの指示は除く)
    if !vert && special_on && !(text.len() >= 2 && text[0] == 0x5E && text[1] == 0x40) {
        if let Some((plain, glyphs)) = special(text) {
            let (p, l) = push_text(&plain);
            ops.extend_from_slice(&[SET_TXT, p, l]);
            let j = glyphs_json(&glyphs, print, screen);
            let (p, l) = push_text(&j);
            ops.extend_from_slice(&[SET_GLYPHS, p, l]);
            n += 2;
            txt = plain;
        }
    }
    // applyTextPitch
    let mut wf = if size_x > 0.0 && size_x / h > 0.1 && size_x / h < 10.0 { size_x / h } else { 1.0 };
    ops.extend_from_slice(&[SET_WF, wf]);
    n += 1;
    let s = chars(&txt);
    let (mut fit_w, mut fit_sp): (Option<f64>, Option<f64>) = (None, None);
    'pitch: {
        if s.len() < 2 && !(spacing > 0.0) { break 'pitch; }
        let mut len = end;
        if !(len > 0.0) {
            len = 0.0;
            for (i, c) in s.iter().enumerate() { len = len + (if full(c) { 1.0 } else { 0.5 }) * (size_x + if i < s.len() - 1 { spacing } else { 0.0 }); }
        }
        if !(len > 0.0) { break 'pitch; }
        fit_w = Some(len / wf);
        ops.extend_from_slice(&[SET_FITW, len / wf]);
        n += 1;
        if spacing > 0.0 { fit_sp = Some(spacing / wf); ops.extend_from_slice(&[SET_FITSP, spacing / wf]); n += 1; }
        ops.push(SET_HALFSP);
        n += 1;
    }
    // toVertical
    if vert {
        let unit = if size_x > 0.0 { size_x } else { h };
        ops.push(SET_VERT);
        ops.extend_from_slice(&[SET_ROT, rot + 90.0, SET_HA, 0.0, SET_VA, 3.0]);
        n += 4;
        if let Some(w) = fit_w { if w.is_finite() && w > 0.0 { fit_w = Some(w * wf); ops.extend_from_slice(&[SET_FITW, w * wf]); n += 1; } }
        if let Some(w) = fit_sp { if w.is_finite() && w > 0.0 { ops.extend_from_slice(&[SET_FITSP, w * wf]); n += 1; } }
        wf = 1.0;
        ops.extend_from_slice(&[SET_WF, wf, SET_HALFSP]);
        n += 2;
        if !fit_w.map(|w| w.is_finite() && w > 0.0).unwrap_or(false) {
            let mut a = 0.0;
            for c in chars(&txt) { a = a + (if full(c) { 1.0 } else { 0.5 }) * unit; }
            ops.extend_from_slice(&[SET_FITW, a]);
            n += 1;
        }
    }
    n
}

const PRINT_DEFAULT: [&str; 10] = ["#000000", "#000000", "#000000", "#000000", "#000000", "#000000", "#000000", "#000000", "#808080", "#c0c0c0"];
const SCREEN_DEFAULT: [&str; 10] = ["#ffffff", "#00c0c0", "#000000", "#00c000", "#c0c000", "#c000c0", "#0000ff", "#008080", "#ff0080", "#c0c0c0"];
/// 【追加 0.9941】DOS 版 Jw_cad (JWC) の文字の形をまとめて決める (色は既定の表)。text は文字をつないだ UTF-16、prm は文字ごとに
/// (位置, 長さ, 幅, 高さ, 字間, 終点までの長さ, 角度, 特殊文字を効かせるか) の 8 つ。OUT_F64 に文字ごとの (代入の数, 欄 …)、OUT_TEXT に文字列
#[no_mangle]
pub unsafe extern "C" fn jww_texts(text: *const u16, tlen: usize, prm: *const f64, n: usize) {
    let t = if tlen == 0 { &[][..] } else { std::slice::from_raw_parts(text, tlen) };
    let p = if n == 0 { &[][..] } else { std::slice::from_raw_parts(prm, n * 8) };
    crate::text_clear();
    let mut out: Vec<f64> = Vec::new();
    let print = |k: u32| PRINT_DEFAULT.get(k as usize).map(|s| s.to_string()).unwrap_or_else(|| "#000000".into());
    let screen = |k: u32| SCREEN_DEFAULT.get(k as usize).map(|s| s.to_string());
    let mut push = |u: &[u16]| crate::text_push_u16(u);
    for q in p.chunks(8) {
        let (a, l) = (q[0] as usize, q[1] as usize);
        let s = &t[a.min(t.len())..(a + l).min(t.len())];
        let at = out.len();
        out.push(0.0);
        let k = shape(&mut out, s, q[2], q[3], q[4], q[5], q[6], false, q[7] != 0.0, &print, &screen, &mut push);
        out[at] = k as f64;
    }
    crate::OUT_F64 = out;
}
