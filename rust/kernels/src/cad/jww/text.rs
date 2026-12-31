// =================================================================================================
// 【追加 0.9941】Jw_cad の文字の形 (0.9902 までの jww.ts の applySpecial・applyTextPitch・toVertical と jww-special.ts の jwwSpecialLayout)。
//   特殊文字 (^u 上付き・^d 下付き・^c 中付き・^o ^w 重ね・^n ^b ^B 重ね・^* ^^・末尾の ^1〜^9・^! ^/ ^_ ^- ^$n ^# ^\ ^& ^% の書体の途中変更)
//   を描く字の並び (JSON) に直し、字の幅と字間 (全角 1・半角 0.5)・縦字の積み方を決める。
//   結果は CadText に代入する欄の並び (代入の順も前の TypeScript と同じにする。後から足す欄は JSON の順に効く)。
//   大きさと位置の値は cad-viewer-plus (MIT、Copyright (c) 2026 mlightcad) の jwwSpecialText.ts が Jw_cad の画面と見比べて決めた値。
// =================================================================================================
use crate::base::jsutil::js_num_str;
use std::vec::Vec;

/// CadText に代入する欄 (cad-engine/jww/reader.ts の TEXT_SET と同じ番号)
pub(crate) const SET_TXT: f64 = 1.0;      // 文字 (位置, 長さ)
pub(crate) const SET_GLYPHS: f64 = 2.0;   // 字の並び (JSON の位置, 長さ)
pub(crate) const SET_WF: f64 = 3.0;
pub(crate) const SET_FITW: f64 = 4.0;
pub(crate) const SET_FITSP: f64 = 5.0;
pub(crate) const SET_HALFSP: f64 = 6.0;   // 値なし (true)
pub(crate) const SET_VERT: f64 = 7.0;     // 値なし (isVert = true)
// 【追加 0.12871】値なし (halfUpright = true)。縦字の半角の字も倒さず立てる
pub(crate) const SET_UPRIGHT: f64 = 15.0;
pub(crate) const SET_ROT: f64 = 8.0;
pub(crate) const SET_HA: f64 = 9.0;
pub(crate) const SET_VA: f64 = 10.0;
pub(crate) const SET_ALIGN: f64 = 11.0;   // x, y
pub(crate) const SET_MIRROR: f64 = 12.0;
pub(crate) const SET_OBLIQUE: f64 = 13.0;
pub(crate) const SET_END: f64 = 16.0;     // 【追加 0.12991】ファイルの始点と終点の距離 (裏返した部分図の置き方に使う)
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
fn one(c: &[u16], u: u16) -> bool { c.len() == 1 && c[0] == u }   // ちょうど 1 字 u か
/// jwwCharCells: CP932 で 1 バイトの字 (ASCII の 0x20〜0x7E と半角カナ) は半角
fn cells(c: &[u16]) -> f64 { if c.len() == 1 && ((0x20..=0x7E).contains(&c[0]) || (0xFF61..=0xFF9F).contains(&c[0])) { 0.5 } else { 1.0 } }
/// applyTextPitch・toVertical の全角 (コードポイントが 0x100 以上で半角カナでない)
fn full(c: &[u16]) -> bool {
    let cp = if c.len() == 2 { 0x10000 + (((c[0] as u32) - 0xD800) << 10) + ((c[1] as u32) - 0xDC00) } else { c[0] as u32 };
    // 【変更 0.12991】字幅は Shift_JIS のバイト数 (2 バイトは全角)。U+0100 より下でも § ¨ ° ± ´ ¶ × ÷ は 2 バイト
    (cp >= 0x100 && !(c.len() == 1 && (0xFF61..=0xFF9F).contains(&c[0]))) || matches!(cp, 0xA7 | 0xA8 | 0xB0 | 0xB1 | 0xB4 | 0xB6 | 0xD7 | 0xF7)
}

#[derive(Clone, PartialEq)]
enum Sv { T, Pen(u32) }   // 文字飾りの値 (T は付ける・Pen は線色の番号)
struct Glyph { t: Vec<u16>, w: f64, adv: bool, s: f64, y: f64, sx: f64, x: Option<f64>, st: Option<Vec<(&'static str, Sv)>> }   // 置く字 1 つ (文字・幅・次へ進むか・高さの倍率・上下のずれ・横の倍率・前の字の左端からの位置・飾り)

const SMALL: f64 = 0.5;     // 上付き・下付き・中付きと ^o ^w の大きさ (仕様書 8.2.1・8.2.2)

fn set(cur: &mut Vec<(&'static str, Sv)>, k: &'static str, v: Sv) {   // 属性の一覧 cur の k を v にする (あれば置き換え、無ければ足す)
    match cur.iter_mut().find(|e| e.0 == k) { Some(e) => e.1 = v, None => cur.push((k, v)) }
}
/// jwwSpecialLayout の印の見つけ方 (/\^[udcownbBO*^1-9!/_\-#\\¥&%]|\^\$[1-9]/)
fn has_special(t: &[u16]) -> bool {
    for i in 0..t.len().saturating_sub(1) {
        if t[i] != 0x5E { continue; }
        let c = t[i + 1];
        if c < 0x80 && b"udcownbBO*^123456789!/_-#\\&%".contains(&(c as u8)) || c == 0xA5 { return true; }
        if c == 0x24 && i + 2 < t.len() && (0x31..=0x39).contains(&t[i + 2]) { return true; }
    }
    false
}
/// jwwSpecialLayout: 特殊文字を含むなら (描く文字, 字の並び, 末尾の ^N で詰める数)
fn special(text: &[u16]) -> Option<(Vec<u16>, Vec<Glyph>, Option<u32>)> {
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
    let mut shrink: Option<u32> = None;
    let mut prev_w = 0.0;   // 直前の送る字の升目の幅
    let blank = |c: &[u16]| one(c, 0x20) || one(c, 0x3000) || one(c, 0x5E);
    let mut i = 0usize;
    while i < ch.len() {
        let c = ch[i];
        let code = if one(c, 0x5E) { ch.get(i + 1).copied() } else { None };
        let is = |u: u16| code.is_some_and(|x| one(x, u));
        if is(0x2A) { on = false; i += 2; changed = true; continue; }
        // 【変更 0.12991】^^ は解釈を止めている間だけの「再開」の印。解釈中の ^^ は書いたまま描く (仕様書 8.2)
        if is(0x5E) {
            if !on { on = true; changed = true; }
            else { for k in 0..2 { push(Glyph { t: ch[i + k].to_vec(), w: 0.5, adv: true, s: 1.0, y: 0.0, sx: 1.0, x: None, st: None }, &cur, &mut glyphs, &mut plain, &mut last_adv); } prev_w = 0.5; }
            i += 2; continue;
        }
        // 末尾の ^1〜^9 (均等縮小、仕様書 8.2.3)。半角に数えて 5 字未満なら指定にならない
        if on && code.is_some_and(|x| x.len() == 1 && (0x31..=0x39).contains(&x[0])) && i + 2 == ch.len() {
            let n = (glyphs.iter().filter(|g| g.adv).fold(0.0, |a, g| a + g.w) * 2.0) as u32;
            if n >= 5 {
                let k = (code.unwrap()[0] - 0x30) as u32;
                if k + 4 <= n { shrink = Some(k); }
                i += 2; changed = true; continue;
            }
        }
        if on && is(0x24) && ch.get(i + 2).is_some_and(|x| x.len() == 1 && (0x31..=0x39).contains(&x[0])) {
            set(&mut cur, "pen", Sv::Pen((ch[i + 2][0] - 0x30) as u32)); i += 3; changed = true; continue;
        }
        if on && code.is_some_and(|x| x.len() == 1 && (b"!/_-#\\&%".iter().any(|&b| b as u16 == x[0]) || x[0] == 0xA5)) {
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
        // 【追加 0.13031】末尾の ^m は改行。後ろに何も無いので、印を描かない
        if on && code.is_some_and(|x| one(x, 0x6D)) && i + 2 == ch.len() { i += 2; changed = true; continue; }
        let next = ch.get(i + 2).copied();
        let kind = code.and_then(|x| if x.len() == 1 && b"udcownbBO".iter().any(|&b| b as u16 == x[0]) { Some(x[0]) } else { None });
        // 重ねる指定は前に字が要り、直後が空白か ^ なら指定にならない (仕様書 8.2)
        let small = matches!(kind, Some(0x75 | 0x64 | 0x63));
        if !on || next.is_none_or(blank) || kind.is_none() || (!small && !last_adv) {
            let w = cells(c);
            push(Glyph { t: c.to_vec(), w, adv: true, s: 1.0, y: 0.0, sx: 1.0, x: None, st: None }, &cur, &mut glyphs, &mut plain, &mut last_adv);
            prev_w = w;
            i += 1;
            continue;
        }
        changed = true;
        let (k, next) = (kind.unwrap(), next.unwrap());
        if small {
            // 高さは半分。半角の字は半角の幅のまま、全角の字は半角の幅に縮める。送りは半角 1 字分 (仕様書 8.2.1)
            let y = if k == 0x75 { 1.0 - SMALL } else if k == 0x64 { 0.0 } else { (1.0 - SMALL) / 2.0 };
            let sx = if cells(next) < 1.0 { 1.0 } else { SMALL };
            push(Glyph { t: next.to_vec(), w: 0.5, adv: true, s: SMALL, y, sx, x: None, st: None }, &cur, &mut glyphs, &mut plain, &mut last_adv);
            prev_w = 0.5;
            i += 3;
            continue;
        }
        // 重ねる字: 前の字の左端から x × 前の字の幅の所 (仕様書 8.2.2、特殊文字の倍率 k = 1)
        let t: Vec<u16> = if k == 0x77 { ch[i + 2..(i + 4).min(ch.len())].concat() } else { next.to_vec() };
        let n = chars(&t).len();
        let w = chars(&t).iter().fold(0.0, |a, c| a + cells(c));
        let (f, s) = match k {
            0x6F => (if cells(next) < 1.0 { 0.375 } else { 0.25 }, SMALL),
            0x77 => (0.25, SMALL),
            0x62 => (0.4, 1.0),
            0x42 => (0.25, 1.0),
            _ => (0.0, 1.0),
        };
        push(Glyph { t, w, adv: false, s, y: if s < 1.0 { 0.25 } else { 0.0 }, sx: s, x: Some(f * prev_w), st: None }, &cur, &mut glyphs, &mut plain, &mut last_adv);
        i += 2 + n;
    }
    if changed { Some((plain, glyphs, shrink)) } else { None }
}

fn json_str(out: &mut Vec<u16>, t: &[u16]) {   // UTF-16 の文字列を JSON の文字列として足す
    out.push(0x22);
    for &c in t {
        match c {
            0x22 => out.extend_from_slice(&[0x5C, 0x22]),
            0x5C => out.extend_from_slice(&[0x5C, 0x5C]),
            0..=0x1F => out.extend(format!("\\u{c:04x}").encode_utf16()),
            _ => out.push(c),
        }
    }
    out.push(0x22);
}
fn glyphs_json(glyphs: &[Glyph], print: &dyn Fn(u32) -> String, screen: &dyn Fn(u32) -> Option<String>) -> Vec<u16> {   // 字の並びを JSON にする (print・screen は色の番号から印刷・画面の色を引く)
    let mut o: Vec<u16> = Vec::new();
    let raw = |o: &mut Vec<u16>, s: &str| o.extend(s.encode_utf16());
    raw(&mut o, "[");
    for (n, g) in glyphs.iter().enumerate() {
        if n > 0 { raw(&mut o, ","); }
        raw(&mut o, "{\"t\":");
        json_str(&mut o, &g.t);
        raw(&mut o, &format!(",\"w\":{},\"adv\":{},\"s\":{},\"y\":{}", js_num_str(g.w), g.adv, js_num_str(g.s), js_num_str(g.y)));
        if g.sx != g.s { raw(&mut o, &format!(",\"sx\":{}", js_num_str(g.sx))); }
        if let Some(x) = g.x { raw(&mut o, &format!(",\"x\":{}", js_num_str(x))); }
        if let Some(st) = &g.st {
            raw(&mut o, ",\"st\":{");
            let mut pen = None;
            for (m, (k, v)) in st.iter().enumerate() {
                if m > 0 { raw(&mut o, ","); }
                match v { Sv::T => raw(&mut o, &format!("\"{k}\":true")), Sv::Pen(p) => { pen = Some(*p); raw(&mut o, &format!("\"{k}\":{p}")); } }
            }
            // 【0.3404】^$1〜^$9 の文字色: 線色の印刷向けの色と Jw_cad の画面の色
            if let Some(p) = pen {
                let c = print(p);
                let cs = screen(p).filter(|s| !s.is_empty()).unwrap_or_else(|| c.clone());
                raw(&mut o, &format!(",\"c\":\"{c}\",\"cs\":\"{cs}\""));
            }
            raw(&mut o, "}");
        }
        raw(&mut o, "}");
    }
    raw(&mut o, "]");
    o
}

/// 【追加 0.12991】文字の大きさと間隔から決まる描く長さ (全角 = 幅 + 間隔、半角はその半分。最後の字の後ろの間隔は除く。縦字は幅の代わりに高さ)。
/// 画像などの指示 (^@) と末尾の均等縮小 (^N) は None
pub(crate) fn drawn_length(text: &[u16], size_x: f64, h: f64, spacing: f64, vert: bool, special_on: bool) -> Option<f64> {
    if text.len() >= 2 && text[0] == 0x5E && text[1] == 0x40 { return None; }
    let sp = if !vert && special_on { special(text) } else { None };
    let advances: Vec<f64> = match &sp {
        Some((_, _, Some(_))) => return None,
        Some((_, glyphs, None)) => glyphs.iter().filter(|g| g.adv).map(|g| g.w).collect(),
        None => chars(text).iter().map(|c| if full(c) { 1.0 } else { 0.5 }).collect(),
    };
    let cell = if vert { h } else { size_x };
    let last = advances.len().checked_sub(1)?;
    Some(advances.iter().enumerate().map(|(i, &m)| m * (cell + if i < last { spacing } else { 0.0 })).sum())
}

/// 【追加】始点から終点までの長さ len に字送りが合う字の幅 (spacing は字間)。drawn_length が len になる値を返す。
/// 特殊文字の指定 (^) を含む文字は長さの決まり方が違うので None
pub(crate) fn fitted_cell(text: &[u16], len: f64, spacing: f64) -> Option<f64> {
    if text.contains(&0x5E) { return None; }
    let ch = chars(text);
    let advances: Vec<f64> = ch.iter().map(|c| if full(c) { 1.0 } else { 0.5 }).collect();
    let cells: f64 = advances.iter().sum();
    let last = *advances.last()?;
    Some((len - (cells - last) * spacing) / cells)
}

/// 文字の形 (均等割付でない文字)。text は描く文字、size_x は幅 (絶対値)、h は高さ、end は始点から終点までの長さ。
/// ops に代入の並び (欄の番号と値) を足し、数を返す。文字の列は push_text で置き場に置いて (位置, 長さ) を得る
pub(crate) fn shape(ops: &mut Vec<f64>, text: &[u16], size_x: f64, h: f64, spacing: f64, end: f64, rot: f64, vert: bool, special_on: bool,
    print: &dyn Fn(u32) -> String, screen: &dyn Fn(u32) -> Option<String>, push_text: &mut dyn FnMut(&[u16]) -> (f64, f64)) -> u32 {
    let mut n = 0u32;
    let mut txt: Vec<u16> = text.to_vec();
    let mut shrink: Option<u32> = None;
    // applySpecial (横書きだけ。「^@」で始まる画像などの指示は除く)
    if !vert && special_on && !(text.len() >= 2 && text[0] == 0x5E && text[1] == 0x40)
        && let Some((plain, glyphs, k)) = special(text) {
            shrink = k;
            let (p, l) = push_text(&plain);
            ops.extend_from_slice(&[SET_TXT, p, l]);
            let j = glyphs_json(&glyphs, print, screen);
            let (p, l) = push_text(&j);
            ops.extend_from_slice(&[SET_GLYPHS, p, l]);
            n += 2;
            txt = plain;
        }
    // applyTextPitch
    let mut wf = if size_x > 0.0 && size_x / h > 0.1 && size_x / h < 10.0 { size_x / h } else { 1.0 };
    let s = chars(&txt);
    let mut spacing = spacing;
    let mut end = end;
    // 【追加 0.12991】末尾の ^N の均等縮小 (仕様書 8.2.3): (n − N) 字分の長さ L に詰め、送りが字の幅より小さくなれば字の幅も縮める
    if let Some(k) = shrink && size_x > 0.0 {
        let halves = |c: &[u16]| if cells(c) < 1.0 { 1.0 } else { 2.0 };
        let total = s.iter().fold(0.0, |a, c| a + halves(c));
        let last = s.last().map_or(1.0, |c| halves(c));
        if total > last && total > k as f64 {
            let gap = spacing;
            let len = if end > 0.0 { end } else { (size_x + gap) / 2.0 * (total - k as f64) - if last == 1.0 { gap / 2.0 } else { gap } };
            let adv = (len - size_x * last / 2.0) / (total - last) * 2.0;
            if len > 0.0 {
                end = len;
                if adv < size_x { wf *= 2.0 * len / total / size_x; spacing = 0.0; } else { spacing = adv - size_x; }
            }
        }
    } else if !vert && spacing < 0.0 && size_x + spacing > 0.0 && s.len() >= 2 {
        // 【追加 0.12991】文字間隔が負で送りが字の幅より小さいときは、字の幅を縮める (仕様書 8.2.4)
        wf *= (size_x + spacing) / size_x;
        if !(end > 0.0) { end = s.iter().fold(0.0, |a, c| a + if full(c) { 1.0 } else { 0.5 }) * (size_x + spacing); }
    }
    ops.extend_from_slice(&[SET_WF, wf]);
    n += 1;
    let (mut fit_w, mut fit_sp): (Option<f64>, Option<f64>) = (None, None);
    'pitch: {
        if s.len() < 2 && !(spacing > 0.0) { break 'pitch; }
        let mut len = end;
        if !(len > 0.0) {
            len = 0.0;
            let cell = if vert && size_x > 0.0 { h } else { size_x };   // 【変更 0.12871】縦字の送りは文字の高さ
            for (i, c) in s.iter().enumerate() { len += (if full(c) { 1.0 } else { 0.5 }) * (cell + if i < s.len() - 1 { spacing } else { 0.0 }); }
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
        let unit = h;   // 【変更 0.12871】縦字の送りは文字の高さ (0.12861 までは横幅)
        ops.push(SET_VERT);
        ops.extend_from_slice(&[SET_ROT, rot + 90.0, SET_HA, 0.0, SET_VA, 3.0]);
        n += 4;
        if let Some(w) = fit_w && w.is_finite() && w > 0.0 { fit_w = Some(w * wf); ops.extend_from_slice(&[SET_FITW, w * wf]); n += 1; }
        if let Some(w) = fit_sp && w.is_finite() && w > 0.0 { ops.extend_from_slice(&[SET_FITSP, w * wf]); n += 1; }
        wf = 1.0;
        ops.extend_from_slice(&[SET_WF, wf, SET_HALFSP]);
        n += 2;
        if !fit_w.is_some_and(|w| w.is_finite() && w > 0.0) {
            let mut a = 0.0;
            for c in chars(&txt) { a += (if full(c) { 1.0 } else { 0.5 }) * unit; }
            ops.extend_from_slice(&[SET_FITW, a]);
            n += 1;
        }
    }
    n
}
