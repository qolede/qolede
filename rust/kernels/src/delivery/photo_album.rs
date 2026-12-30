// 【追加 0.11255】工事写真台帳の数の計算 (src/common/delivery/photo-album.ts の日付・和暦・部の分け方・ページの割り付け・枠の大きさ・縮めた大きさ・番号の並び)。
// 0.11254 までの TypeScript は tests/unit/ref/photo-album-11255-ts.ts に凍結し、wasm-kernels-11255 が同じ結果かを比べる。
// 数の扱いは JS と同じ: Math.round は半分を大きい方へ、Math.min・Math.max は NaN を通す、Date.UTC の年 0〜99 は 1900 年代になる (= 年が合わず null)、
// 文字の trim・空白は JS の空白 (jsutil::js_ws)。
use crate::base::jsutil::{js_num_str, js_trim, js_ws};
use crate::{bytes, set_result, OUT_F64};

#[inline]
fn jmax(a: f64, b: f64) -> f64 { if a.is_nan() || b.is_nan() { f64::NAN } else if a >= b { a } else { b } }   // JS の Math.max (NaN は NaN)
#[inline]
fn jmin(a: f64, b: f64) -> f64 { if a.is_nan() || b.is_nan() { f64::NAN } else if a <= b { a } else { b } }   // JS の Math.min (NaN は NaN)
fn jround(x: f64) -> f64 { if !x.is_finite() { return x; } let r = x.floor(); if x - r >= 0.5 { r + 1.0 } else { r } }   // JS の Math.round

const ERAS: [(&str, i64, i64, i64); 5] = [("R", 2019, 5, 1), ("H", 1989, 1, 8), ("S", 1926, 12, 25), ("T", 1912, 7, 30), ("M", 1868, 1, 25)];
fn era_year(y: i64, m: i64, d: i64) -> String {   // 年月日から和暦の年の文字を返す
    let key = y * 10000 + m * 100 + d;
    for (e, ey, em, ed) in ERAS { if key >= ey * 10000 + em * 100 + ed { return format!("{}{}", e, y - ey + 1); } }
    String::new()
}
fn dim(y: i64, m: i64) -> i64 {   // y 年 m 月の日数 (うるう年を考える)
    match m { 2 => if (y % 4 == 0 && y % 100 != 0) || y % 400 == 0 { 29 } else { 28 }, 4 | 6 | 9 | 11 => 30, _ => 31 }
}
fn dg(c: Option<&char>) -> Option<i64> { match c { Some(&c) if c.is_ascii_digit() => Some(c as i64 - 48), _ => None } }   // 字が ASCII の数字ならその値
fn num(t: &[char], at: usize, n: usize) -> Option<i64> {   // 位置 at から n 桁の数字を数にする (数字でなければ None)
    let mut v = 0;
    for k in 0..n { v = v * 10 + dg(t.get(at + k))?; }
    Some(v)
}
/// 日付の文字を年・月・日に (parseYmd)
fn parse_ymd(s: &str) -> Option<(i64, i64, i64)> {
    let t: Vec<char> = js_trim(s).chars().collect();
    let sp = |mut i: usize| { while i < t.len() && js_ws(t[i]) { i += 1; } i };
    let mut got: Option<(i64, i64, i64)> = None;
    if let Some(y) = num(&t, 0, 4) {
        if t.get(4).is_some_and(|c| "-/:.年".contains(*c)) {
            let i = sp(5);
            'm: for ml in [2usize, 1] {
                let Some(mo) = num(&t, i, ml) else { continue; };
                let j = i + ml;
                if !t.get(j).is_some_and(|c| "-/:.月".contains(*c)) { continue; }
                let k = sp(j + 1);
                let d = if let Some(v) = num(&t, k, 2) { v } else if let Some(v) = num(&t, k, 1) { v } else { continue 'm };
                got = Some((y, mo, d)); break;
            }
        }
        if got.is_none()
            && let (Some(mo), Some(d)) = (num(&t, 4, 2), num(&t, 6, 2)) && dg(t.get(8)).is_none() { got = Some((y, mo, d)); }
    }
    let (y, mo, d) = got?;
    if y < 100 || !(1..=12).contains(&mo) || d < 1 || d > dim(y, mo) { return None; }
    Some((y, mo, d))
}
fn date_str(s: &str) -> String {   // 日付の文字を表示用に整える (読めなければそのまま)
    match parse_ymd(s) {
        None => js_trim(s).to_string(),
        Some((y, m, d)) => { let e = era_year(y, m, d); format!("{}{}.{}.{}", y, if e.is_empty() { String::new() } else { format!("({e})") }, m, d) }
    }
}
/// 和暦西暦併記 (albumDate)。結果の文字は RESULT
#[unsafe(no_mangle)]
pub unsafe extern "C" fn album_date(p: *const u8, n: usize) { unsafe { set_result(date_str(&String::from_utf8_lossy(bytes(p, n))).into_bytes()); }}

/// 部に分ける (albumParts)。ids は写真ごとの分類の見出しの列の番号 (同じ列は同じ番号)。F64 = 始め・終わりの並び
#[unsafe(no_mangle)]
pub unsafe extern "C" fn album_parts(ids: *const u32, n: usize, size: f64) { unsafe {
    let ids: &[u32] = if n == 0 { &[] } else { std::slice::from_raw_parts(ids, n) };
    let nf = n as f64;
    let mut out: Vec<f64> = Vec::new();
    if nf <= size || size < 1.0 || size.is_nan() { OUT_F64 = vec![0.0, nf]; return; }
    let size = size.floor() as usize;
    let mut s = 0usize;
    while n - s > size {
        let mut cut = s + size;
        let lo = s + (size as f64 * 3.0 / 4.0).ceil() as usize;
        let mut i = s + size;
        while i >= lo && i > 0 { if ids[i] != ids[i - 1] { cut = i; break; } if i == 0 { break; } i -= 1; }
        out.push(s as f64); out.push(cut as f64);
        s = cut;
    }
    out.push(s as f64); out.push(nf);
    OUT_F64 = out;
}}

/// ページの組み方 (albumPlan)。ids は写真ごとの分類の見出しの列の番号 (空の列は 0)。cls は 0 = head・1 = break・2 = none。
/// F64 = [ページの数, ページごとに (表紙なら 1 でなければ 0, 枠の数, 枠ごとに見出しを付けるなら 1)…]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn album_plan(ids: *const u32, n: usize, per: f64, cls: i32, cover: i32) { unsafe {
    let ids: &[u32] = if n == 0 { &[] } else { std::slice::from_raw_parts(ids, n) };
    let mut pages: Vec<(bool, Vec<u8>)> = Vec::new();
    if cover != 0 { pages.push((true, vec![])); }
    let mut cur: Option<usize> = None;
    let mut prev: u32 = 0;
    for k in 0..n {
        let key = ids[k];
        let changed = if k == 0 { key != 0 } else { key != prev };
        let need = match cur { None => true, Some(c) => (pages[c].1.len() as f64) >= per || (cls == 1 && changed && !pages[c].1.is_empty()) };
        if need { pages.push((false, vec![])); cur = Some(pages.len() - 1); }
        pages[cur.unwrap()].1.push(if cls != 2 && changed && key != 0 { 1 } else { 0 });
        prev = key;
    }
    let mut out = vec![pages.len() as f64];
    for (c, sl) in &pages { out.push(if *c { 1.0 } else { 0.0 }); out.push(sl.len() as f64); for &h in sl { out.push(h as f64); } }
    OUT_F64 = out;
}}

fn paper_body(w: f64, h: f64) -> (f64, f64) { (w - 15.0 - 10.0, h - 0.6 - 14.0 - 12.0) }   // 用紙から、左右 25・上下 26.6 mm の余白と見出しの分を引いた中身の大きさ
/// 写真の右に説明を置く様式の枠 (albumFrameRight)。F64 = [w, h, desc, colW]
#[unsafe(no_mangle)]
pub extern "C" fn album_frame_right(cols: f64, rows: f64, pw: f64, ph: f64, heads: f64) {
    let (body_w, body_h) = paper_body(pw, ph);
    let col_w = (body_w - (cols - 1.0) * 8.0) / cols;
    let max_h = (if rows == 2.0 { 102.0 } else { 84.0 }) * col_w / 185.0;
    let h = (jmin(max_h, (body_h - (rows - 1.0) * 4.0 - heads * 6.0) / rows) * 100.0).floor() / 100.0;
    let w = jround(h * 4.0 / 3.0 * 100.0) / 100.0;
    unsafe { OUT_F64 = vec![w, h, jround((col_w - w - 4.0) * 100.0) / 100.0, jround(col_w * 100.0) / 100.0]; }
}
/// 写真の下に説明を置く様式の 1 つのこま (albumFrameBelow)。F64 = [cw, w, h, descH, band, short]
#[unsafe(no_mangle)]
pub extern "C" fn album_frame_below(cols: f64, rows: f64, pw: f64, ph: f64, with_head: i32) {
    let (body_w, body_h) = paper_body(pw, ph);
    let cw = (body_w - (cols - 1.0) * 4.0) / cols;
    let row_h = (body_h - (rows - 1.0) * 4.0) / rows;
    let band = if with_head != 0 { 6.0 } else { 0.0 };
    let h = (jmin(cw * 3.0 / 4.0, row_h - 16.0 - band - 1.0) * 100.0).floor() / 100.0;
    let w = jround(jmin(cw, h * 4.0 / 3.0) * 100.0) / 100.0;
    let desc_h = ((row_h - h - band - 1.0) * 100.0).floor() / 100.0;
    unsafe { OUT_F64 = vec![(cw * 100.0).floor() / 100.0, w, h, desc_h, band, if desc_h < 30.0 { 1.0 } else { 0.0 }]; }
}
/// 縮めた写真の幅・高さ (albumPixels)。F64 = [w, h]
#[unsafe(no_mangle)]
pub extern "C" fn album_pixels(iw: f64, ih: f64, fw_mm: f64, fh_mm: f64, dpi: f64) {
    let (fw, fh) = (fw_mm / 25.4 * dpi, fh_mm / 25.4 * dpi);
    let k = jmin(jmin(1.0, fw / jmax(1.0, iw)), fh / jmax(1.0, ih));
    unsafe { OUT_F64 = vec![jmax(1.0, jround(iw * k)), jmax(1.0, jround(ih * k))]; }
}
/// 番号の並びを「1〜3、5、8〜9」の形に (albumNoRanges)。結果の文字は RESULT
#[unsafe(no_mangle)]
pub unsafe extern "C" fn album_no_ranges(p: *const f64, n: usize) { unsafe {
    let src: &[f64] = if n == 0 { &[] } else { std::slice::from_raw_parts(p, n) };
    let mut a: Vec<f64> = Vec::new();
    for &v in src { if !a.iter().any(|&x| x == v || (x.is_nan() && v.is_nan())) { a.push(v); } }
    crate::base::jsutil::js_sort_by(&mut a, |x, y| x - y);
    let mut out: Vec<String> = Vec::new();
    let mut i = 0;
    while i < a.len() {
        let mut j = i;
        while j + 1 < a.len() && a[j + 1] == a[j] + 1.0 { j += 1; }
        out.push(if j > i + 1 { format!("{}〜{}", js_num_str(a[i]), js_num_str(a[j])) } else if j == i + 1 { format!("{}、{}", js_num_str(a[i]), js_num_str(a[j])) } else { js_num_str(a[i]) });
        i = j + 1;
    }
    set_result(out.join("、").into_bytes());
}}
/// 分類の見出しのどれかが「着手前及び完成写真」なら 0、ほかは 1 (albumFirstKey)。見出しは NUL でつなぐ
#[unsafe(no_mangle)]
pub unsafe extern "C" fn album_first_key(p: *const u8, n: usize) -> i32 { unsafe {
    let s = String::from_utf8_lossy(bytes(p, n)).into_owned();
    for h in s.split('\0') {
        let t: String = h.replace("および", "及び").chars().filter(|c| !js_ws(*c)).collect();
        if t == "着手前及び完成写真" { return 0; }
    }
    1
}}
/// 年月日から元号の頭文字と年 (eraYear)。結果の文字は RESULT
#[unsafe(no_mangle)]
pub extern "C" fn album_era(y: f64, m: f64, d: f64) { set_result(era_year(y as i64, m as i64, d as i64).into_bytes()); }
/// 日付の文字を年・月・日に (parseYmd)。F64 = [読めたら 1 でなければ 0, 年, 月, 日]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn album_ymd(p: *const u8, n: usize) { unsafe {
    OUT_F64 = match parse_ymd(&String::from_utf8_lossy(bytes(p, n))) { Some((y, m, d)) => vec![1.0, y as f64, m as f64, d as f64], None => vec![0.0, 0.0, 0.0, 0.0] };
}}
/// 用紙の本文の大きさ (albumPaper の BODY_W・BODY_H・pageH)。F64 = [BODY_W, BODY_H, pageH]
#[unsafe(no_mangle)]
pub extern "C" fn album_paper(pw: f64, ph: f64) { let (w, h) = paper_body(pw, ph); unsafe { OUT_F64 = vec![w, h, ph - 0.6]; } }
