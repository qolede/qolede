//! 【追加 0.9911】OpenDocument の表計算 (.ods・.ots・.fods) を読む (src/office-core/odf/ods.ts の readOds・readOdsTable・cellText・
//! dataStyleCode・odfFormatCode・readSettings・readOdfMeta から移した。0.9840 までの TypeScript は tests/unit/ref/ods-ts.ts)。
//! XML は xml.rs で読む。返すのはブック (書式・シートの一覧・文書の情報) とシートごとの JSON。
//! 画像・グラフの枠 (draw:frame) は、元の文字の位置と、そこで効いている名前空間の宣言を返す (JS がその小片だけを DOMParser で読み、
//! 画像・グラフを作る。グラフの読みを移すまでの橋)。

use crate::office::odf::odt::{hidden_field, hidden_para, transform, transform_of, Ws};
use crate::set_result;
use crate::base::xml::{eq, json_num, json_str, parse, trim, js_ws, Child, Doc};
use crate::office::ooxml::xmlss::{clean_font, days_from_civil, hex6, jmax, jmin, js_round, num};
use std::collections::HashMap;

type S = Vec<u16>;   // UTF-16 の文字
#[inline(never)]
pub(crate) fn st(s: &[u16]) -> String { String::from_utf16_lossy(s) }   // UTF-16 の列を文字列にする (壊れた並びは置き換え文字)
#[inline(never)]
pub(crate) fn u16s(s: &str) -> S { s.encode_utf16().collect() }   // 文字列を UTF-16 の列にする

struct Lim { rows: f64, cols: f64, cells: f64, links: f64, repeat: f64 }   // 行・列・セル・リンク・繰り返しの数の上限

// ---- XML の小道具 (局所名で見る) ----
/// 属性の値 (局所名で引く。最初のもの)
#[inline(never)]
pub(crate) fn oa<'a>(d: &'a Doc, e: Option<usize>, name: &str) -> Option<&'a [u16]> {
    let e = e?;
    d.els[e].attrs.iter().find(|a| eq(&a.local, name)).map(|a| &a.value[..])
}
#[inline(never)]
pub(crate) fn oas(d: &Doc, e: Option<usize>, name: &str) -> Option<String> { oa(d, e, name).map(st) }   // 属性 name を文字列で取り出す
#[inline(never)]
pub(crate) fn lname(d: &Doc, e: usize) -> String { st(&d.els[e].local) }   // 要素 e の局所名
#[inline(never)]
pub(crate) fn kids(d: &Doc, e: Option<usize>) -> Vec<usize> { d.kids(e, None) }   // 要素 e の子の要素
#[inline(never)]
pub(crate) fn kids_n(d: &Doc, e: Option<usize>, n: &str) -> Vec<usize> { d.kids(e, Some(n)) }   // 要素 e の子のうち名前 n のもの
#[inline(never)]
pub(crate) fn kid(d: &Doc, e: Option<usize>, n: &str) -> Option<usize> { d.kid(e, n) }   // 要素 e の子のうち名前 n の最初のもの
#[inline(never)]
fn text(d: &Doc, e: usize) -> String { st(&d.text(e)) }   // 要素 e の文字
#[inline(never)]
pub(crate) fn numo(v: Option<&[u16]>) -> Option<f64> { match v { None => None, Some([]) => None, Some(v) => { let n = crate::base::xml::js_number(v); if n.is_finite() { Some(n) } else { None } } } }   // 文字を有限の数にする (空や不正なら None)
#[inline(never)]
pub(crate) fn nums(v: Option<&str>, d: f64) -> f64 { num(v.map(u16s).as_deref(), d) }   // 文字列を数にする (読めなければ既定値 d)

/// ODF の長さ → px (96 dpi)。読めなければ None
#[inline(never)]
pub(crate) fn len_px(s: Option<&str>) -> Option<f64> {
    let s = s?;
    if s.is_empty() { return None; }
    let w: Vec<char> = s.chars().collect();
    let isws = |c: char| (c as u32) < 0x10000 && js_ws(c as u32 as u16);
    let mut i = 0;
    while i < w.len() && isws(w[i]) { i += 1; }
    let a = i;
    if i < w.len() && w[i] == '-' { i += 1; }
    let d0 = i;
    while i < w.len() && (w[i].is_ascii_digit() || w[i] == '.') { i += 1; }
    if i == d0 { return None; }
    if i < w.len() && (w[i] == 'e' || w[i] == 'E') {
        let mut j = i + 1;
        if j < w.len() && (w[j] == '+' || w[j] == '-') { j += 1; }
        let e0 = j;
        while j < w.len() && w[j].is_ascii_digit() { j += 1; }
        if j > e0 { i = j; }
    }
    let numtxt: String = w[a..i].iter().collect();
    while i < w.len() && isws(w[i]) { i += 1; }
    let mut unit = "pt";
    for un in ["in", "cm", "mm", "pt", "pc", "px"] {
        if i + 2 <= w.len() && w[i] == un.as_bytes()[0] as char && w[i + 1] == un.as_bytes()[1] as char { unit = un; i += 2; break; }
    }
    while i < w.len() && isws(w[i]) { i += 1; }
    if i != w.len() { return None; }
    let v = crate::base::xml::js_number(&u16s(&numtxt));
    if !v.is_finite() { return None; }
    Some(match unit { "in" => v * 96.0, "cm" => v * 96.0 / 2.54, "mm" => v * 96.0 / 25.4, "pc" => v * 16.0, "px" => v, _ => v * 96.0 / 72.0 })
}
pub(crate) fn px_to_pt(px: f64) -> f64 { px * 72.0 / 96.0 }   // px を pt にする (96 dpi)

/// JS の parseFloat
#[inline(never)]
pub(crate) fn parse_float(s: &str) -> f64 {
    let w: Vec<char> = s.chars().collect();
    let mut i = 0;
    while i < w.len() && (w[i] as u32) < 0x10000 && js_ws(w[i] as u32 as u16) { i += 1; }
    let a = i;
    if i < w.len() && (w[i] == '+' || w[i] == '-') { i += 1; }
    let rest: String = w[i..].iter().collect();
    if rest.starts_with("Infinity") { return if a < w.len() && w[a] == '-' { f64::NEG_INFINITY } else { f64::INFINITY }; }
    let d0 = i;
    while i < w.len() && w[i].is_ascii_digit() { i += 1; }
    let int = i > d0;
    let mut frac = false;
    if i < w.len() && w[i] == '.' { let j0 = i + 1; let mut j = j0; while j < w.len() && w[j].is_ascii_digit() { j += 1; } if j > j0 || int { frac = j > j0; i = j; } }
    if !int && !frac { return f64::NAN; }
    if i < w.len() && (w[i] == 'e' || w[i] == 'E') {
        let mut j = i + 1;
        if j < w.len() && (w[j] == '+' || w[j] == '-') { j += 1; }
        let e0 = j;
        while j < w.len() && w[j].is_ascii_digit() { j += 1; }
        if j > e0 { i = j; }
    }
    let mut t: String = w[a..i].iter().collect();
    if t.ends_with('.') { t.push('0'); }
    if t.starts_with('.') || t.starts_with("+.") || t.starts_with("-.") { t = t.replacen('.', "0.", 1); }
    t.parse::<f64>().unwrap_or(f64::NAN)
}

// ---- 日付・時刻 ----
#[inline(never)]
fn digits_at(w: &[char], i: usize, max: usize) -> (usize, String) {   // 位置 i から続く数字 (max 桁まで) の終わりと、その字
    let mut j = i;
    while j < w.len() && j - i < max && w[j].is_ascii_digit() { j += 1; }
    (j, w[i..j].iter().collect())
}
/// office:date-value → Excel の 1900 年基準の通し番号
#[inline(never)]
fn date_serial(s: Option<&str>) -> Option<f64> {
    let s = s?;
    if s.is_empty() { return None; }
    let w: Vec<char> = s.chars().collect();
    let mut i = 0;
    while i < w.len() && (w[i] as u32) < 0x10000 && js_ws(w[i] as u32 as u16) { i += 1; }
    let neg = i < w.len() && w[i] == '-';
    if neg { i += 1; }
    let (j, y) = digits_at(&w, i, 6);
    if y.is_empty() || w.get(j) != Some(&'-') { return None; }
    let (k, mo) = digits_at(&w, j + 1, 2);
    if mo.is_empty() || w.get(k) != Some(&'-') { return None; }
    let (l, dd) = digits_at(&w, k + 1, 2);
    if dd.is_empty() { return None; }
    let (mut h, mut mi, mut sec) = (0.0, 0.0, 0.0);
    if w.get(l) == Some(&'T') {
        let (a, hs) = digits_at(&w, l + 1, 2);
        if !hs.is_empty() && w.get(a) == Some(&':') {
            let (b, ms) = digits_at(&w, a + 1, 2);
            if !ms.is_empty() {
                h = hs.parse::<f64>().unwrap(); mi = ms.parse::<f64>().unwrap();
                if w.get(b) == Some(&':') {
                    let (c, ss) = digits_at(&w, b + 1, 2);
                    if !ss.is_empty() {
                        let mut t = ss;
                        if w.get(c) == Some(&'.') { let (e, fs) = digits_at(&w, c + 1, usize::MAX); let _ = e; if !fs.is_empty() { t = format!("{t}.{fs}"); } }
                        sec = t.parse::<f64>().unwrap();
                    }
                }
            }
        }
    }
    let y = y.parse::<f64>().unwrap() * if neg { -1.0 } else { 1.0 };
    let day = days_from_civil(y, mo.parse::<f64>().unwrap() - 1.0, dd.parse::<f64>().unwrap()) - 1.0;
    let ms = day * 86400000.0 + h * 3600000.0 + mi * 60000.0 + sec.floor() * 1000.0 + js_round((sec % 1.0) * 1000.0);
    if !ms.is_finite() || ms.abs() > 8.64e15 { return None; }
    let base = |y: f64, m: f64, d: f64| (days_from_civil(y, m, d) - 1.0) * 86400000.0;
    Some((ms - if ms < base(1900.0, 2.0, 1.0) { base(1899.0, 11.0, 31.0) } else { base(1899.0, 11.0, 30.0) }) / 86400000.0)
}
/// office:time-value (PT12H30M05S・-PT1H) → 日の割合
#[inline(never)]
fn time_fraction(s: Option<&str>) -> Option<f64> {
    let s = s?;
    if s.is_empty() { return None; }
    let w: Vec<char> = s.chars().collect();
    let isws = |c: char| (c as u32) < 0x10000 && js_ws(c as u32 as u16);
    let mut i = 0;
    while i < w.len() && isws(w[i]) { i += 1; }
    let neg = w.get(i) == Some(&'-');
    if neg { i += 1; }
    if w.get(i) != Some(&'P') { return None; }
    i += 1;
    // 数 (\d+(\.\d+)?) と文字。合わなければ読まずに戻す
    let part = |i: &mut usize, letter: char| -> f64 {
        let (a, ip) = digits_at(&w, *i, usize::MAX);
        if ip.is_empty() { return 0.0; }
        let mut t = ip; let mut e = a;
        if w.get(a) == Some(&'.') { let (b, fp) = digits_at(&w, a + 1, usize::MAX); if !fp.is_empty() { t = format!("{t}.{fp}"); e = b; } }
        if w.get(e) == Some(&letter) { *i = e + 1; t.parse::<f64>().unwrap() } else { 0.0 }
    };
    let dd = part(&mut i, 'D');
    let (mut hh, mut mm, mut ss) = (0.0, 0.0, 0.0);
    if w.get(i) == Some(&'T') {
        let save = i;
        i += 1;
        hh = part(&mut i, 'H'); mm = part(&mut i, 'M'); ss = part(&mut i, 'S');
        let mut j = i;
        while j < w.len() && isws(w[j]) { j += 1; }
        if j != w.len() { i = save; hh = 0.0; mm = 0.0; ss = 0.0; }
    }
    while i < w.len() && isws(w[i]) { i += 1; }
    if i != w.len() { return None; }
    let d = dd + (hh * 3600.0 + mm * 60.0 + ss) / 86400.0;
    Some(if neg { -d } else { d })
}

// ---- 表示形式 (number:*-style → Excel の書式記号) ----
#[inline(never)]
fn digits(v: f64) -> f64 { if v.is_finite() { jmax(0.0, jmin(30.0, v.floor())) } else { 0.0 } }   // 小数の桁数を 0〜30 の整数に (数でなければ 0)
#[inline(never)]
pub(crate) fn rep(s: &str, n: f64) -> String { if n.is_finite() && n >= 1.0 { s.repeat(n.floor() as usize) } else { String::new() } }   // 文字列 s を n 回 (小数は切り捨て) くり返す (1 未満や不正なら空)
#[inline(never)]
fn quote_lit(s: &str) -> String { if s.is_empty() { String::new() } else { format!("\"{}\"", s.replace('"', "")) } }   // 表示形式の文字そのままの部分を引用符で囲む (空なら空)
const FMT_COLORS: [(&str, &str); 8] = [("#FF0000", "[Red]"), ("#0000FF", "[Blue]"), ("#00FF00", "[Green]"), ("#000000", "[Black]"), ("#FFFFFF", "[White]"), ("#FFFF00", "[Yellow]"), ("#FF00FF", "[Magenta]"), ("#00FFFF", "[Cyan]")];

fn data_style_code(d: &Doc, sty: usize) -> Option<String> {   // ODF のデータスタイル (number・date・time・percentage などの style) を Excel の表示形式コードにする。文字色は [Red] のような色の印に、和暦は元号の記号にする
    let kind = lname(d, sty);
    let mut out = String::new();
    if let Some(c) = hex6(oa(d, kid(d, Some(sty), "text-properties"), "color")) {
        let c = st(&c);
        if let Some(x) = FMT_COLORS.iter().find(|x| x.0 == c) { out.push_str(x.1); }
    }
    let cal_gengou = |e: usize| oas(d, Some(e), "calendar").unwrap_or_default().to_lowercase().contains("gengou");
    let mut gengou = false;
    let lang = oas(d, Some(sty), "language").unwrap_or_default();
    let kinds: Vec<String> = kids(d, Some(sty)).iter().map(|&k| lname(d, k)).collect();
    let attr = |e: usize, n: &str| oas(d, Some(e), n);
    for e in kids(d, Some(sty)) {
        let n = lname(d, e);
        let long = attr(e, "style").as_deref() == Some("long");
        match n.as_str() {
            "text-properties" | "map" | "fill-character" => {}
            "text" => {
                let t = text(d, e);
                if kind == "percentage-style" { out.push_str(&t.split('%').map(quote_lit).collect::<Vec<_>>().join("%")); } else { out.push_str(&quote_lit(&t)); }
            }
            "number" => {
                let dec = digits(nums(attr(e, "decimal-places").as_deref(), 0.0));
                let min_dec = digits(nums(attr(e, "min-decimal-places").as_deref(), dec));
                let min_int = nums(attr(e, "min-integer-digits").as_deref(), 1.0);
                let group = attr(e, "grouping").as_deref() == Some("true");
                let blank = if group { 0.0 } else { jmax(0.0, jmin(jmin(min_int, 30.0), nums(attr(e, "max-blank-integer-digits").as_deref(), 0.0))) };
                let space_dec = attr(e, "decimal-replacement").as_deref() == Some(" ");
                let mut ip = rep("?", blank) + &rep("0", jmax(0.0, jmin(min_int, 30.0) - blank));
                if ip.is_empty() { ip = "#".into(); }
                if group { ip = if min_int <= 0.0 { "#,###".into() } else if min_int == 1.0 { "#,##0".into() } else { format!("#,{ip}") }; }
                let mut fp = String::new();
                if dec > 0.0 { fp = format!(".{}{}", rep("0", jmin(dec, min_dec)), rep(if space_dec { "?" } else { "#" }, jmax(0.0, dec - min_dec))); }
                let factor = nums(attr(e, "display-factor").as_deref(), 1.0);
                let scale = if factor == 1000.0 { "," } else if factor == 1000000.0 { ",," } else if factor != 1.0 { return None } else { "" };
                let emb_els = kids_n(d, Some(e), "embedded-text");
                if attr(e, "decimal-places").is_none() && attr(e, "min-decimal-places").is_none() && attr(e, "min-integer-digits").is_some() && !group && min_int == 1.0 && factor == 1.0 && emb_els.is_empty() {
                    out.push_str("General");
                    continue;
                }
                let emb: Vec<(f64, String)> = emb_els.iter().map(|&t| (jmax(0.0, jmin(30.0, nums(attr(t, "position").as_deref(), 0.0))), quote_lit(&text(d, t)))).collect();
                if !emb.is_empty() && !group {
                    let mut width = if ip == "#" { 1.0 } else { ip.chars().count() as f64 };
                    for x in &emb { width = jmax(width, x.0 + 1.0); }
                    let mut ipd: Vec<String> = if ip == "#" { vec!["#".into()] } else { ip.chars().map(|c| c.to_string()).collect() };
                    while (ipd.len() as f64) < width { ipd.insert(0, "#".into()); }
                    let mut built = String::new();
                    for k in 0..ipd.len() {
                        let from_right = (ipd.len() - k) as f64;
                        for x in &emb { if x.0 == from_right && x.0 > 0.0 { built.push_str(&x.1); } }
                        built.push_str(&ipd[k]);
                    }
                    for x in &emb { if x.0 == 0.0 { built.push_str(&x.1); } }
                    out.push_str(&built); out.push_str(&fp); out.push_str(scale);
                } else {
                    out.push_str(&ip); out.push_str(&fp); out.push_str(scale);
                    for x in &emb { out.push_str(&x.1); }
                }
            }
            "scientific-number" => {
                let dec = digits(nums(attr(e, "decimal-places").as_deref(), 2.0));
                let exp = digits(nums(attr(e, "min-exponent-digits").as_deref(), 2.0));
                let iv = jmax(1.0, jmin(9.0, nums(attr(e, "exponent-interval").as_deref(), 1.0)));
                let sign = if attr(e, "forced-exponent-sign").as_deref() == Some("false") { "E-" } else { "E+" };
                out.push_str(&rep("#", iv - 1.0)); out.push('0');
                if dec > 0.0 { out.push('.'); out.push_str(&rep("0", jmin(30.0, dec))); }
                out.push_str(sign); out.push_str(&rep("0", jmax(1.0, jmin(9.0, exp))));
            }
            "fraction" => {
                let has_int = attr(e, "min-integer-digits").is_some();
                let mi = nums(attr(e, "min-integer-digits").as_deref(), 0.0);
                let dv = attr(e, "denominator-value").filter(|x| !x.is_empty());
                let nd = jmax(1.0, jmin(9.0, nums(attr(e, "min-numerator-digits").as_deref(), 1.0)));
                let mut dd = jmax(1.0, jmin(9.0, nums(attr(e, "min-denominator-digits").as_deref(), 1.0)));
                if let (None, Some(md)) = (&dv, attr(e, "max-denominator-value").filter(|x| !x.is_empty())) {
                    let md = nums(Some(&md), 0.0);
                    let k = [9.0, 99.0, 999.0, 9999.0].iter().position(|&x| x == md)?;
                    dd = (k + 1) as f64;
                }
                if has_int { if mi > 0.0 { out.push_str(&rep("0", jmin(mi, 30.0))); } else { out.push('#'); } out.push(' '); }
                out.push_str(&rep("?", nd)); out.push('/');
                match dv { Some(v) => out.push_str(&v), None => out.push_str(&rep("?", dd)) }
            }
            "currency-symbol" => { let t = text(d, e); let t = st(trim(&u16s(&t))); out.push_str(&quote_lit(if t.is_empty() { "¥" } else { &t })); }
            "year" => if cal_gengou(e) { gengou = true; out.push_str(if long { "ee" } else { "e" }); } else { out.push_str(if long { "yyyy" } else { "yy" }); },
            "era" => { gengou = true; out.push_str(if long { "ggg" } else { "g" }); }
            "month" => { let tx = attr(e, "textual").as_deref() == Some("true"); out.push_str(if tx { if long { "mmmm" } else { "mmm" } } else if long { "mm" } else { "m" }); }
            "day" => out.push_str(if long { "dd" } else { "d" }),
            "day-of-week" => out.push_str(if cal_gengou(e) || lang.contains("ja") { if long { "aaaa" } else { "aaa" } } else if long { "dddd" } else { "ddd" }),
            "quarter" | "week-of-year" => return None,
            "hours" => {
                let over = kind == "time-style" && attr(sty, "truncate-on-overflow").as_deref() == Some("false");
                out.push_str(if over { if long { "[hh]" } else { "[h]" } } else if long { "hh" } else { "h" });
            }
            "minutes" => {
                let k = kinds.iter().position(|x| x == "minutes").unwrap_or(0);
                let before = &kinds[..k];
                let over = kind == "time-style" && attr(sty, "truncate-on-overflow").as_deref() == Some("false");
                if over && !before.iter().any(|x| x == "hours") { out.push_str(if long { "[mm]" } else { "[m]" }); continue; }
                if !kinds.iter().any(|x| x == "hours") && !kinds.iter().any(|x| x == "seconds") { return None; }
                out.push_str(if long { "mm" } else { "m" });
            }
            "seconds" => {
                let dec = digits(nums(attr(e, "decimal-places").as_deref(), 0.0));
                let k = kinds.iter().position(|x| x == "seconds").unwrap_or(0);
                let before = &kinds[..k];
                let over = kind == "time-style" && attr(sty, "truncate-on-overflow").as_deref() == Some("false");
                let el = over && !before.iter().any(|x| x == "hours") && !before.iter().any(|x| x == "minutes");
                out.push_str(if el { if long { "[ss]" } else { "[s]" } } else if long { "ss" } else { "s" });
                if dec > 0.0 { out.push('.'); out.push_str(&rep("0", jmin(3.0, dec))); }
            }
            "am-pm" => out.push_str(if lang.starts_with("ja") && lang[2..].chars().next().is_none_or(|c| !(c.is_ascii_alphanumeric() || c == '_')) { "午前/午後" } else { "AM/PM" }),
            "boolean" => return Some("General".into()),
            "text-content" => out.push('@'),
            _ => return None,
        }
    }
    if kind == "text-style" && !out.contains('@') { out.push('@'); }
    if out.is_empty() { return if kind == "number-style" { Some("General".into()) } else { None }; }
    if gengou { out = format!("[$-411]{out}"); }
    Some(out)
}
/// "value() >= 0" を (比べ方, 数) に
#[inline(never)]
fn map_cond(c: &str) -> Option<(String, String)> {
    let w: Vec<char> = c.chars().collect();
    let isws = |c: char| (c as u32) < 0x10000 && js_ws(c as u32 as u16);
    let mut i = 0;
    while i < w.len() && isws(w[i]) { i += 1; }
    let rest: String = w[i..].iter().collect();
    if !rest.starts_with("value()") { return None; }
    i += 7;
    while i < w.len() && isws(w[i]) { i += 1; }
    let rest: String = w[i..].iter().collect();
    let op = ["!=", ">=", "<=", ">", "<", "="].into_iter().find(|o| rest.starts_with(o))?;
    i += op.len();
    while i < w.len() && isws(w[i]) { i += 1; }
    let a = i;
    if w.get(i) == Some(&'-') { i += 1; }
    let d0 = i;
    while i < w.len() && (w[i].is_ascii_digit() || w[i] == '.') { i += 1; }
    if i == d0 { return None; }
    let n: String = w[a..i].iter().collect();
    while i < w.len() && isws(w[i]) { i += 1; }
    if i != w.len() { return None; }
    Some((op.to_string(), n))
}
/// セルの値が条件に合うか。cell-content()・value() の比べと、cell-content-is-between / is-not-between (式の条件は見ない)
fn cell_cond(cond: &str, num: Option<f64>, text: Option<&str>) -> bool {
    let c = cond.trim().strip_prefix("of:").unwrap_or(cond.trim());
    for (head, inside) in [("cell-content-is-between(", true), ("cell-content-is-not-between(", false)] {
        if let Some(rest) = c.strip_prefix(head) {
            let Some((a, b)) = rest.strip_suffix(')').and_then(|r| r.split_once([',', ';'])) else { return false };
            let (Ok(a), Ok(b), Some(x)) = (a.trim().parse::<f64>(), b.trim().parse::<f64>(), num) else { return false };
            return (x >= a.min(b) && x <= a.max(b)) == inside;
        }
    }
    let Some(rest) = c.strip_prefix("cell-content()").or_else(|| c.strip_prefix("value()")) else { return false };
    let rest = rest.trim_start();
    let Some(op) = ["!=", ">=", "<=", ">", "<", "="].into_iter().find(|o| rest.starts_with(o)) else { return false };
    let want = rest[op.len()..].trim();
    if let Some(w) = want.strip_prefix('"').and_then(|w| w.strip_suffix('"')) {
        let Some(t) = text else { return false };
        let w = w.replace("\"\"", "\"");
        return match op { "=" => t == w, "!=" => t != w, _ => false };
    }
    let (Ok(w), Some(x)) = (want.parse::<f64>(), num) else { return false };
    match op { "=" => x == w, "!=" => x != w, ">" => x > w, "<" => x < w, ">=" => x >= w, _ => x <= w }
}
/// セルのスタイル name (と親) の style:map のうち、初めに合う条件の当てるスタイル
fn cond_style(d: &Doc, set: &Set, name: &str, num: Option<f64>, text: Option<&str>) -> Option<String> {
    let mut cur = Some(name.to_string());
    for _ in 0..16 {
        let &s = set.cell.get(cur.as_deref()?)?;
        let maps = kids_n(d, Some(s), "map");
        if !maps.is_empty() {
            return maps.into_iter().find(|&m| cell_cond(&oas(d, Some(m), "condition").unwrap_or_default(), num, text))
                .and_then(|m| oas(d, Some(m), "apply-style-name")).filter(|t| set.cell.contains_key(t));
        }
        cur = oas(d, Some(s), "parent-style-name");
    }
    None
}
/// 引用符の中に - ( − を持つ区画があるか ("[^"]*[-(−][^"]*")
fn quoted_sign(s: &str) -> bool {
    let parts: Vec<&str> = s.split('"').collect();
    parts.len() >= 3 && parts[1..parts.len() - 1].iter().any(|p| p.contains(['-', '(', '−']))
}
fn format_code(d: &Doc, name: &str, data: &HashMap<String, usize>, depth: u32) -> Option<String> {   // スタイル名 name の表示形式コードを返す。漢数字の変換 (DBNum) と、条件つき (map) の [条件]コード;主コードの形も作る (参照の深さは 3 まで)
    let &sty = data.get(name)?;
    if depth > 3 { return None; }
    let mut main = data_style_code(d, sty)?;
    let tf = oas(d, Some(sty), "transliteration-format");
    let dbn = match tf.as_deref() { Some("一") | Some("〇") => 1, Some("壱") => 2, Some("１") => 3, _ => 0 };
    let tsty = oas(d, Some(sty), "transliteration-style");
    if dbn > 0 { main = format!("[DBNum{}][QdLo]{}{}", dbn, match tsty.as_deref() { Some("long") => "[QdPlace]", Some("medium") => "[QdMan]", _ => "" }, main); }
    let maps = kids_n(d, Some(sty), "map");
    if maps.is_empty() { return Some(main); }
    let mut parts: Vec<String> = Vec::new();
    for &m in maps.iter().take(2) {
        let cond = map_cond(&oas(d, Some(m), "condition").unwrap_or_default());
        let target = oas(d, Some(m), "apply-style-name").filter(|x| !x.is_empty());
        let (Some((op, n)), Some(target)) = (cond, target) else { return Some(main) };
        let code = format_code(d, &target, data, depth + 1)?;
        if maps.len() == 1 && n == "0" && (op == ">=" || op == ">") {
            return if op == ">=" && quoted_sign(&main) { Some(format!("{code};{main}")) } else { None };
        }
        if op == "!=" { return Some(main); }
        parts.push(format!("[{op}{n}]{code}"));
    }
    Some(format!("{};{}", parts.join(";"), main))
}

// ---- 書式 ----
#[derive(Default)]
struct Set { cell: HashMap<String, usize>, text: HashMap<String, usize>, table: HashMap<String, usize>, col: HashMap<String, usize>, row: HashMap<String, usize>, data: HashMap<String, usize>, defaults: HashMap<String, usize>, fonts: HashMap<String, String>, any_tt: bool }
fn collect_styles(d: &Doc, set: &mut Set, root: usize) {   // styles・automatic-styles・font-face-decls を読み、書体・既定のスタイル・データスタイル・セルのスタイルの表を set に集める
    for sec in kids(d, Some(root)) {
        let n = lname(d, sec);
        if n == "font-face-decls" {
            for f in kids_n(d, Some(sec), "font-face") {
                let nm = oas(d, Some(f), "name");
                let fam = oas(d, Some(f), "font-family").filter(|x| !x.is_empty()).or(nm.clone()).unwrap_or_default();
                let mut fam = fam.as_str();
                if fam.starts_with(['\'', '"']) { fam = &fam[1..]; }
                if fam.ends_with(['\'', '"']) { fam = &fam[..fam.len() - 1]; }
                if let Some(nm) = nm.filter(|x| !x.is_empty()) { set.fonts.insert(nm, fam.to_string()); }
            }
        } else if n == "styles" || n == "automatic-styles" {
            for s in kids(d, Some(sec)) {
                let sn = lname(d, s);
                let name = oas(d, Some(s), "name").filter(|x| !x.is_empty());
                if sn == "default-style" { if let Some(f) = oas(d, Some(s), "family").filter(|x| !x.is_empty()) { set.defaults.insert(f, s); } continue; }
                let Some(name) = name else { continue };
                if ["number-style", "currency-style", "percentage-style", "date-style", "time-style", "boolean-style", "text-style"].contains(&sn.as_str()) { set.data.insert(name, s); continue; }
                if sn != "style" && sn != "default-style" { continue; }
                if oas(d, kid(d, Some(s), "text-properties"), "text-transform").is_some() { set.any_tt = true; }
                match oas(d, Some(s), "family").as_deref() {
                    Some("table-cell") => { set.cell.insert(name, s); }
                    Some("text") => { set.text.insert(name, s); }
                    Some("table") => { set.table.insert(name, s); }
                    Some("table-column") => { set.col.insert(name, s); }
                    Some("table-row") => { set.row.insert(name, s); }
                    _ => {}
                }
            }
        }
    }
}
/// 属性を名前空間を外した名前 → 値で重ねる (並びは JS の物と同じく最初に入れた順)
pub(crate) type Rec = Vec<(String, String)>;
#[inline(never)]
pub(crate) fn rget<'a>(r: &'a Rec, k: &str) -> Option<&'a str> { r.iter().find(|x| x.0 == k).map(|x| x.1.as_str()) }   // 記録 r からキー k の値を引く
#[inline(never)]
pub(crate) fn attrs_into(d: &Doc, e: Option<usize>, into: &mut Rec) {   // 要素 e の属性を記録 into に足す
    let Some(e) = e else { return };
    // まとめ書き (fo:margin・fo:padding) は先に 4 辺に広げる。同じ要素の辺ごとの指定が勝つ
    for a in &d.els[e].attrs {
        let n = st(&a.local);
        if n != "margin" && n != "padding" { continue; }
        let v = st(&a.value);
        for side in ["left", "right", "top", "bottom"] {
            let k = format!("{n}-{side}");
            match into.iter_mut().find(|x| x.0 == k) { Some(x) => x.1 = v.clone(), None => into.push((k, v.clone())) }
        }
    }
    for a in &d.els[e].attrs {
        let n = st(&a.local);
        if n == "border" { into.retain(|x| !["border-left", "border-right", "border-top", "border-bottom"].contains(&x.0.as_str())); }
        let v = st(&a.value);
        match into.iter_mut().find(|x| x.0 == n) { Some(x) => x.1 = v, None => into.push((n, v)) }
    }
}
struct Props { cell: Rec, para: Rec, text: Rec, data: Option<String> }   // セルのスタイルを重ねた結果 (セル・段落・文字の性質と、表示形式の名前)
#[inline(never)]
fn cell_props(d: &Doc, set: &Set, name: Option<&str>) -> Props {   // セルのスタイル名から parent-style-name の鎖 (16 段まで・輪は断つ) をたどり、親から子の順で重ねたセル・段落・文字の性質を返す
    let mut chain: Vec<usize> = Vec::new();
    let mut seen: Vec<String> = Vec::new();
    let mut cur = name.map(|x| x.to_string());
    while let Some(c) = cur.filter(|x| !x.is_empty()) {
        if seen.contains(&c) || chain.len() >= 16 { break; }
        seen.push(c.clone());
        let Some(&s) = set.cell.get(&c) else { break };
        chain.insert(0, s);
        cur = oas(d, Some(s), "parent-style-name");
    }
    let mut p = Props { cell: Vec::new(), para: Vec::new(), text: Vec::new(), data: None };
    let mut all = Vec::new();
    if let Some(&def) = set.defaults.get("table-cell") { all.push(def); }
    all.extend(chain);
    for s in all {
        attrs_into(d, kid(d, Some(s), "table-cell-properties"), &mut p.cell);
        attrs_into(d, kid(d, Some(s), "paragraph-properties"), &mut p.para);
        attrs_into(d, kid(d, Some(s), "text-properties"), &mut p.text);
        if let Some(ds) = oas(d, Some(s), "data-style-name").filter(|x| !x.is_empty()) { p.data = Some(ds); }
    }
    p
}

#[derive(Clone, PartialEq)]
struct Font { name: Option<String>, name_ea: Option<String>, sz: Option<f64>, b: bool, i: bool, u: Option<&'static str>, strike: bool, color: Option<String>, va: Option<&'static str> }
fn cf(s: Option<&str>) -> Option<String> { clean_font(s.map(u16s).as_deref()).map(|x| st(&x)) }   // フォント名をきれいにする
#[inline(never)]
fn font_of(set: &Set, t: &Rec) -> Font {   // 文字の性質から書体 (名前・東アジアの書体・大きさ・太さ・斜体・線・色・上付き下付き) を作る
    let g = |k: &str| rget(t, k).filter(|x| !x.is_empty());
    let nm = match g("font-name") { Some(n) => Some(set.fonts.get(n).filter(|x| !x.is_empty()).cloned().unwrap_or(n.to_string())), None => g("font-family").map(|x| x.to_string()) };
    let ea = match g("font-name-asian") { Some(n) => Some(set.fonts.get(n).filter(|x| !x.is_empty()).cloned().unwrap_or(n.to_string())), None => g("font-family-asian").map(|x| x.to_string()) };
    let sz_px = match g("font-size") { Some(f) if !f.contains('%') => len_px(Some(f)), _ => None };
    let sz = sz_px.map(|p| js_round(px_to_pt(p) * 100.0) / 100.0);
    let ul = g("text-underline-style");
    let strike = g("text-line-through-style");
    let pos = rget(t, "text-position").unwrap_or("");
    let color = if rget(t, "use-window-font-color") == Some("true") && g("color").is_none() { None } else { hex6(rget(t, "color").map(u16s).as_deref()).map(|x| st(&x)) };
    let pf = parse_float(pos);
    let lift = if pos.starts_with("super") { 1.0 } else if pos.starts_with("sub") { -1.0 } else if pf.is_nan() || pf == 0.0 { 0.0 } else { pf.signum() };
    let fw = rget(t, "font-weight");
    let fs = rget(t, "font-style");
    Font {
        name: cf(nm.as_deref()), name_ea: match ea.as_deref() { Some(e) if !e.is_empty() => cf(Some(e)), _ => None }, sz,
        b: fw == Some("bold") || nums(fw, 0.0) >= 600.0, i: fs == Some("italic") || fs == Some("oblique"),
        u: if ul.is_some_and(|x| x != "none") { Some(if rget(t, "text-underline-type") == Some("double") { "double" } else { "single" }) } else { None },
        strike: strike.is_some_and(|x| x != "none"), color,
        va: if lift > 0.0 { Some("superscript") } else if lift < 0.0 { Some("subscript") } else { None },
    }
}
#[derive(Clone, PartialEq)]
struct Bd { style: &'static str, color: String }
/// 罫線 1 辺 ("0.74pt solid #000000" / "none")
#[inline(never)]
fn border(s: Option<&str>) -> Option<Bd> {
    let s = s.filter(|x| !x.is_empty())?;
    let t = st(trim(&u16s(s)));
    if t.eq_ignore_ascii_case("none") || s.to_lowercase().contains("hidden") { return None; }
    let (mut w, mut style, mut color) = (0.75, "solid".to_string(), "#000000".to_string());
    for x in t.split(|c: char| (c as u32) < 0x10000 && js_ws(c as u32 as u16)).filter(|x| !x.is_empty()) {
        let px = len_px(Some(x));
        if let Some(px) = px && x.chars().any(|c| c.is_ascii_digit()) { w = px_to_pt(px); continue; }
        if x.starts_with('#') { if let Some(h) = hex6(Some(&u16s(x))) { color = st(&h); } continue; }
        let l = x.to_ascii_lowercase();
        if ["solid", "double", "dotted", "dashed", "dash-dot", "dash-dot-dot", "groove", "ridge", "inset", "outset", "fine-dashed", "wave"].contains(&l.as_str()) && x.is_ascii() { style = l; }
    }
    if w <= 0.0 || w.is_nan() { if w.is_nan() { } else { return None; } }
    let xs = if style == "double" { "double" } else if style == "dotted" { if w > 1.2 { "mediumDashDotDot" } else { "dotted" } } else if style.contains("dash") { if w > 1.2 { "mediumDashed" } else { "dashed" } } else if w >= 2.3 { "thick" } else if w > 1.2 { "medium" } else { "thin" };
    Some(Bd { style: xs, color })
}
struct Xf { font: Font, fill: Option<String>, border: Option<[Option<Bd>; 6]>, align: Option<(Option<&'static str>, Option<&'static str>, bool, f64, f64, bool)>, fmt: String }
fn xf_of(set: &Set, p: &Props, code: Option<String>) -> Xf {   // セルの性質から書式 (書体・塗り・罫線・配置・折り返し・字下げ・表示形式) を作る
    let c = &p.cell;
    let fill = match rget(c, "background-color") { Some(bg) if !bg.is_empty() && bg != "transparent" => hex6(Some(&u16s(bg))).map(|x| st(&x)), _ => None };
    let all4 = border(rget(c, "border"));
    let side = |k: &str| match rget(c, k) { Some(v) => border(Some(v)), None => all4.clone() };
    let up = rget(c, "diagonal-bl-tr").filter(|x| !x.is_empty()).and_then(|v| border(Some(v)));
    let down = rget(c, "diagonal-tl-br").filter(|x| !x.is_empty()).and_then(|v| border(Some(v)));
    let b = [side("border-left"), side("border-right"), side("border-top"), side("border-bottom"), up, down];
    let has = b.iter().any(|x| x.is_some());
    let ta = rget(&p.para, "text-align").filter(|x| !x.is_empty());
    let fix = rget(c, "text-align-source") != Some("value-type");
    let h = if let Some(a) = ta && fix { match a { "start" | "left" => Some("left"), "end" | "right" => Some("right"), "center" => Some("center"), "justify" => Some("justify"), _ => None } } else { None };
    let v = match rget(c, "vertical-align").filter(|x| !x.is_empty()) { Some("top") => Some("top"), Some("middle") => Some("center"), Some("bottom") => Some("bottom"), _ => None };
    let wrap = rget(c, "wrap-option") == Some("wrap");
    let indent_px = len_px(rget(&p.para, "margin-left")).unwrap_or(0.0);
    let rot_deg = nums(rget(c, "rotation-angle"), 0.0);
    let vert = rget(c, "direction") == Some("ttb") || rget(&p.para, "writing-mode") == Some("tb-rl");
    let wm = rget(&p.para, "writing-mode").filter(|x| !x.is_empty()).or(rget(c, "writing-mode"));
    let rot = if vert { 255.0 } else if wm == Some("bt-lr") { 90.0 } else if rot_deg != 0.0 {
        let dd = ((js_round(rot_deg) % 360.0) + 360.0) % 360.0;
        if dd <= 90.0 { dd } else if dd >= 270.0 { 90.0 + (360.0 - dd) } else { 0.0 }
    } else { 0.0 };
    let shrink = rget(c, "shrink-to-fit") == Some("true");
    let align = if h.is_some() || v.is_some() || wrap || indent_px != 0.0 || rot != 0.0 || shrink { Some((h, v, wrap, js_round(indent_px / 9.0), rot, shrink)) } else { None };
    Xf { font: font_of(set, &p.text), fill, border: if has { Some(b) } else { None }, align, fmt: code.unwrap_or_else(|| "General".into()) }
}

#[inline(never)]
pub(crate) fn jstr(s: &mut String, v: &str) { json_str(s, &u16s(v)); }   // 文字列を JSON の引用符つきで足す
#[inline(never)]
pub(crate) fn jopt(s: &mut String, v: Option<&str>) { match v { Some(x) => jstr(s, x), None => s.push_str("null") } }   // 文字列か null を JSON で足す
#[inline(never)]
pub(crate) fn jnum_opt(s: &mut String, v: Option<f64>) { match v { Some(x) => json_num(s, x), None => s.push_str("null") } }   // 数か null を JSON で足す
#[inline(never)]
fn font_json(s: &mut String, f: &Font) {   // フォントを JSON で書く
    s.push_str("{\"name\":"); jopt(s, f.name.as_deref());
    s.push_str(",\"nameEa\":"); jopt(s, f.name_ea.as_deref());
    s.push_str(",\"sz\":"); jnum_opt(s, f.sz);
    s.push_str(if f.b { ",\"b\":true" } else { ",\"b\":false" }); s.push_str(if f.i { ",\"i\":true" } else { ",\"i\":false" });
    s.push_str(",\"u\":"); jopt(s, f.u);
    s.push_str(if f.strike { ",\"strike\":true" } else { ",\"strike\":false" });
    s.push_str(",\"color\":"); jopt(s, f.color.as_deref());
    s.push_str(",\"va\":"); jopt(s, f.va);
    s.push('}');
}
#[inline(never)]
fn xf_json(s: &mut String, x: &Xf) {   // 書式 1 つを JSON にする (斜めの罫線は無ければ出さない)
    s.push_str("{\"font\":"); font_json(s, &x.font);
    s.push_str(",\"fill\":"); jopt(s, x.fill.as_deref());
    s.push_str(",\"border\":");
    match &x.border {
        None => s.push_str("null"),
        Some(b) => {
            s.push('{');
            for (k, (nm, v)) in ["l", "r", "t", "b", "up", "down"].iter().zip(b.iter()).enumerate() {
                if k >= 4 && v.is_none() { continue; }
                if k > 0 { s.push(','); }
                s.push('"'); s.push_str(nm); s.push_str("\":");
                match v { Some(b) => { s.push_str("{\"style\":\""); s.push_str(b.style); s.push_str("\",\"color\":"); jstr(s, &b.color); s.push('}'); } None => s.push_str("null") }
            }
            s.push('}');
        }
    }
    s.push_str(",\"align\":");
    match x.align {
        None => s.push_str("null"),
        Some((h, v, wrap, indent, rot, shrink)) => {
            s.push_str("{\"h\":"); jopt(s, h); s.push_str(",\"v\":"); jopt(s, v);
            s.push_str(if wrap { ",\"wrap\":true" } else { ",\"wrap\":false" });
            s.push_str(",\"indent\":"); json_num(s, indent); s.push_str(",\"rot\":"); json_num(s, rot);
            s.push_str(if shrink { ",\"shrink\":true}" } else { ",\"shrink\":false}" });
        }
    }
    s.push_str(",\"fmt\":"); jstr(s, &x.fmt);
    s.push('}');
}

// ---- 数式 ----
fn split_quoted(f: &str) -> Vec<(bool, String)> {   // 数式を " の中と外に分ける (真 = 中)
    let w: Vec<char> = f.chars().collect();
    let mut out = Vec::new();
    let (mut i, mut seg) = (0, 0);
    while i < w.len() {
        if w[i] != '"' { i += 1; continue; }
        out.push((false, w[seg..i].iter().collect()));
        let a = i;
        i += 1;
        loop { match w.get(i) { Some('"') if w.get(i + 1) == Some(&'"') => i += 2, Some('"') | None => break, Some(_) => i += 1 } }
        if w.get(i) == Some(&'"') { i += 1; }
        out.push((true, w[a..i].iter().collect()));
        seg = i;
    }
    out.push((false, w[seg..].iter().collect()));
    out
}
/// ODF の数式 (of:=[.B2]*[$表2.C3];…) を、見せるための A1 の形 (=B2*表2!C3,…) に
#[inline(never)]
fn formula_text(f: &str) -> String {
    let mut s = f;
    let pre: usize = s.chars().take_while(|c| c.is_ascii_alphabetic()).map(|c| c.len_utf8()).sum();
    if pre > 0 && s[pre..].starts_with(':') { s = &s[pre + 1..]; }
    let mut out = String::new();
    for (q, part) in split_quoted(s) {
        if q { out.push_str(&part); continue; }
        let mut t = String::new();
        let mut rest = part.as_str();
        // [] の外の区切り: ; → ,、配列の行の区切り | → ;、参照の和 ~ → ,、共通部分 ! → 空白
        let ops = |x: &str| -> String { x.chars().map(|c| match c { ';' | '~' => ',', '|' => ';', '!' => ' ', c => c }).collect() };
        while let Some(a) = rest.find('[') {
            let Some(b) = rest[a + 1..].find(']') else { break };
            t.push_str(&ops(&rest[..a]));
            let inner = &rest[a + 1..a + 1 + b];
            let conv: Vec<String> = inner.split(':').map(|p| {
                let k = p.rfind('.');
                let sheet = match k { Some(k) if k > 0 => {
                    let mut x = &p[..k];
                    if let Some(y) = x.strip_prefix('$') { x = y; }
                    if x.len() >= 2 && x.starts_with('\'') && x.ends_with('\'') && !x[1..x.len() - 1].contains(['\n', '\r', '\u{2028}', '\u{2029}']) { x = &x[1..x.len() - 1]; }
                    x.to_string()
                } _ => String::new() };
                let tail = match k { Some(k) => &p[k + 1..], None => p };
                if sheet.is_empty() { tail.to_string() } else { format!("{sheet}!{tail}") }
            }).collect();
            t.push_str(&conv.join(":"));
            rest = &rest[a + 1 + b + 1..];
        }
        t.push_str(&ops(rest));
        out.push_str(&t);
    }
    out
}

// ---- セルの文字 ----
struct CellText { text: String, runs: Option<Vec<(String, Option<usize>)>>, link: Option<String>, bad: bool }   // セルの文字 (書式つきの並び・リンク・読めない所があったか)
#[inline(never)]
pub(crate) fn safe_url(s: Option<&str>) -> Option<String> {   // http・https・mailto の URL だけ返す (ほかは None)
    let s = s.filter(|x| !x.is_empty())?;
    let t = st(trim(&u16s(s)));
    let l = t.to_ascii_lowercase();
    if l.starts_with("http:") || l.starts_with("https:") || l.starts_with("mailto:") { Some(t) } else { None }
}
#[inline(never)]
fn cell_text(d: &Doc, cell: usize, set: &Set, fonts: &mut Vec<Font>, base_tt: u8) -> CellText {   // セルの段落 (p・h) を順にたどって文字の並び (書体が変わるごとの区切り) とリンクを作る。深さの限りで入れ子の span・a・改行などを読む
    let mut runs: Vec<(String, Option<usize>)> = Vec::new();
    let mut link: Option<String> = None;
    let mut styled = false;
    let mut bad = false;
    let mut cache: HashMap<String, Option<usize>> = HashMap::new();
    let mut hidden: Vec<String> = Vec::new();
    let mut fonts_tt: HashMap<usize, u8> = HashMap::new();   // 文字スタイルの fo:text-transform (書体の番号ごと)
    let push = |runs: &mut Vec<(String, Option<usize>)>, s: &str, f: Option<usize>| {
        if s.is_empty() { return; }
        match runs.last_mut() { Some(l) if l.1 == f => l.0.push_str(s), _ => runs.push((s.to_string(), f)) }
    };
    let mut first = true;
    for p in cell_paras(d, cell) {
        if hidden_para(d, p) { continue; }
        if !first { push(&mut runs, "\n", None); }
        first = false;
        let mut ws = Ws::new();
        // (要素, 次の子, 書体, 深さ)
        let mut stack: Vec<(usize, usize, Option<usize>, u32)> = vec![(p, 0, None, 0)];
        while let Some(top) = stack.last_mut() {
            let (e, i, f, depth) = *top;
            let Some(ch) = d.els[e].kids.get(i) else { stack.pop(); continue };
            top.1 += 1;
            match ch {
                Child::T(t) => {
                    let mut o = Vec::new();
                    ws.text(t, &mut o);
                    let tt = f.map_or(base_tt, |i| fonts_tt.get(&i).copied().unwrap_or(base_tt));
                    let start = runs.last().is_none_or(|l| l.0.ends_with(char::is_whitespace));
                    push(&mut runs, &st(&transform(o, tt, start)), f);
                }
                Child::C(_) => {}
                Child::E(x) => {
                    let x = *x;
                    let kk = lname(d, x);
                    match kk.as_str() {
                        "s" => {
                            let n = jmin(1000.0, nums(oas(d, Some(x), "c").as_deref(), 1.0));
                            if n.trunc() < 0.0 { bad = true; return CellText { text: String::new(), runs: None, link: None, bad }; }
                            push(&mut runs, &rep(" ", n), f);
                            ws.mark();
                        }
                        "tab" => { push(&mut runs, "\t", f); ws.mark(); }
                        "line-break" => { push(&mut runs, "\n", f); ws.mark(); }
                        "ruby-text" => {}
                        _ if hidden_field(d, x, &kk) => ws.mark(),
                        "span" => {
                            let sn = oas(d, Some(x), "style-name").filter(|s| !s.is_empty());
                            let sf = match &sn { Some(n) => {
                                if let Some(&h) = cache.get(n) { h } else {
                                    // 親から順に重ねる (循環まで)
                                    let mut chain: Vec<usize> = Vec::new();
                                    let mut seen: Vec<String> = Vec::new();
                                    let mut cur = Some(n.clone());
                                    while let Some(c) = cur.filter(|c| !c.is_empty() && !seen.contains(c)) {
                                        seen.push(c.clone());
                                        let Some(&sty) = set.text.get(&c) else { break };
                                        chain.insert(0, sty);
                                        cur = oas(d, Some(sty), "parent-style-name");
                                    }
                                    let r = if chain.is_empty() { None } else {
                                        let mut t: Rec = Vec::new();
                                        for sty in chain { attrs_into(d, kid(d, Some(sty), "text-properties"), &mut t); }
                                        if rget(&t, "display") == Some("none") { hidden.push(n.clone()); }
                                        fonts.push(font_of(set, &t));
                                        if let Some(tt) = transform_of(rget(&t, "text-transform")) { fonts_tt.insert(fonts.len() - 1, tt); }
                                        Some(fonts.len() - 1)
                                    };
                                    cache.insert(n.clone(), r);
                                    r
                                }
                            } None => None };
                            if sn.as_ref().is_some_and(|n| hidden.contains(n)) { ws.mark(); continue; }   // 隠した文字の前後の空白は、まとめない
                            if sf.is_some() { styled = true; }
                            if depth < 20 { stack.push((x, 0, sf.or(f), depth + 1)); }
                        }
                        "a" => {
                            if link.is_none() { link = safe_url(oas(d, Some(x), "href").as_deref()); }
                            if depth < 20 { stack.push((x, 0, f, depth + 1)); }
                        }
                        "annotation" | "note" | "bookmark" | "bookmark-start" | "bookmark-end" | "soft-page-break" => ws.mark(),
                        _ => if depth < 20 { stack.push((x, 0, f, depth + 1)); },
                    }
                }
            }
        }
        // 段落の末の空白は除く
        if ws.trail && let Some(l) = runs.last_mut() && l.0.ends_with(' ') { l.0.pop(); if l.0.is_empty() { runs.pop(); } }
    }
    let text: String = runs.iter().map(|r| r.0.as_str()).collect();
    CellText { text, runs: if styled { Some(runs) } else { None }, link, bad }
}

/// セルの中の段落 (箇条書きの中の段落も。9.1.4)
fn cell_paras(d: &Doc, cell: usize) -> Vec<usize> {
    let mut out = Vec::new();
    let mut stk: Vec<(usize, usize)> = vec![(cell, 0)];
    while let Some(&(e, k)) = stk.last() {
        let Some(c) = d.els[e].kids.get(k) else { stk.pop(); continue };
        stk.last_mut().unwrap().1 += 1;
        let Child::E(x) = c else { continue };
        match lname(d, *x).as_str() { "p" | "h" => out.push(*x), "list" | "list-item" | "list-header" => stk.push((*x, 0)), _ => {} }
    }
    out
}

// ---- 設定と文書の情報 ----
struct Settings { active: Option<String>, tables: HashMap<String, Rec>, show_grid: Option<bool> }
fn read_settings(d: &Doc) -> Settings {   // settings.xml の ooo:view-settings から、開いていたシートと、シートごとの設定 (枠の固定・目盛線など) を読む
    let mut out = Settings { active: None, tables: HashMap::new(), show_grid: None };
    let Some(root) = d.root else { return out };
    let settings = kid(d, Some(root), "settings");
    let Some(settings) = settings else { return out };
    let sets: Vec<usize> = desc(d, settings, "config-item-set");
    for set in sets {
        if oas(d, Some(set), "name").as_deref() != Some("ooo:view-settings") { continue; }
        let views = kids_n(d, Some(set), "config-item-map-indexed").into_iter().find(|&m| oas(d, Some(m), "name").as_deref() == Some("Views"));
        let view = views.and_then(|v| kid(d, Some(v), "config-item-map-entry"));
        let Some(view) = view else { break };
        for it in kids_n(d, Some(view), "config-item") {
            match oas(d, Some(it), "name").as_deref() {
                Some("ActiveTable") => out.active = Some(text(d, it)),
                Some("ShowGrid") => out.show_grid = Some(text(d, it) == "true"),
                _ => {}
            }
        }
        let tables = kids_n(d, Some(view), "config-item-map-named").into_iter().find(|&m| oas(d, Some(m), "name").as_deref() == Some("Tables"));
        for e in kids_n(d, tables, "config-item-map-entry") {
            let Some(name) = oas(d, Some(e), "name").filter(|x| !x.is_empty()) else { continue };
            let mut rec: Rec = Vec::new();
            for it in kids_n(d, Some(e), "config-item") {
                if let Some(k) = oas(d, Some(it), "name").filter(|x| !x.is_empty()) { let v = text(d, it); match rec.iter_mut().find(|x| x.0 == k) { Some(x) => x.1 = v, None => rec.push((k, v)) } }
            }
            out.tables.insert(name, rec);
        }
        break;
    }
    out
}
pub(crate) fn desc(d: &Doc, root: usize, name: &str) -> Vec<usize> {   // root の子孫から名前 name のものを順に集める
    let mut out = Vec::new();
    let mut stk: Vec<(usize, usize)> = vec![(root, 0)];
    while let Some((e, k)) = stk.pop() {
        let Some(c) = d.els[e].kids.get(k) else { continue };
        stk.push((e, k + 1));
        if let Child::E(x) = c { if eq(&d.els[*x].local, name) { out.push(*x); } stk.push((*x, 0)); }
    }
    out
}
/// meta.xml の項目 (文字のまま。日時は JS の propDate で読む)
pub(crate) fn meta_json(d: &Doc) -> String {
    let mut s = String::from("{");
    let Some(root) = d.root else { s.push('}'); return s };
    let meta = kid(d, Some(root), "meta");
    let mut first = true;
    if let Some(meta) = meta {
        for n in ["title", "subject", "initial-creator", "creator", "creation-date", "date", "generator"] {
            let Some(e) = kid(d, Some(meta), n) else { continue };
            let t = d.text(e);
            if t.is_empty() { continue; }
            if !first { s.push(','); }
            first = false;
            jstr(&mut s, n); s.push(':'); json_str(&mut s, trim(&t));
        }
        // キーワード (いくつでも)・説明・最終印刷・改訂の回数・編集の時間・利用者の定めた項目 (ODF 1.4 Part 3 の 4)
        let mut put = |key: &str, val: String| {
            if val.is_empty() { return; }
            if !first { s.push(','); }
            first = false;
            jstr(&mut s, key); s.push(':'); jstr(&mut s, &val);
        };
        let text_of = |e: usize| String::from_utf16_lossy(trim(&d.text(e)));
        put("keywords", kids_n(d, Some(meta), "keyword").into_iter().map(text_of).filter(|t| !t.is_empty()).collect::<Vec<_>>().join(", "));
        for n in ["description", "print-date", "editing-cycles", "editing-duration"] {
            if let Some(e) = kid(d, Some(meta), n) { put(n, text_of(e)); }
        }
        // 利用者の項目は「名前 タブ 値」を 1 行ずつ
        let custom: Vec<String> = kids_n(d, Some(meta), "user-defined").into_iter().take(64)
            .map(|e| format!("{}\t{}", oas(d, Some(e), "name").unwrap_or_default().replace(['\t', '\n'], " "), text_of(e).replace(['\t', '\n'], " "))).collect();
        put("user-defined", custom.join("\n"));
    }
    s.push('}');
    s
}
/// 要素で効いている名前空間の宣言 (祖先の xmlns・xmlns:p。近いものが勝つ) を属性の並びの文字に
pub(crate) fn ns_decls(d: &Doc, e: usize) -> String {
    let mut seen: Vec<S> = Vec::new();
    let mut out = String::new();
    let mut cur = d.els[e].parent;
    while let Some(p) = cur {
        for a in &d.els[p].attrs {
            let q = &a.qname;
            if !(eq(q, "xmlns") || (q.len() > 6 && eq(&q[..6], "xmlns:"))) || seen.contains(q) { continue; }
            seen.push(q.clone());
            out.push(' '); out.push_str(&st(q)); out.push_str("=\"");
            for c in st(&a.value).chars() { match c { '&' => out.push_str("&amp;"), '<' => out.push_str("&lt;"), '"' => out.push_str("&quot;"), _ => out.push(c) } }
            out.push('"');
        }
        cur = d.els[p].parent;
    }
    out
}

// ---- シート ----
struct Book<'a> { d: &'a Doc, set: Set, xfs: Vec<Xf>, xf_idx: HashMap<String, usize>, raw_xf: Vec<bool>, fonts: Vec<Font> }   // シートを読む作業の状態 (書式と書体の表)
impl Book<'_> {
    fn xf_for(&mut self, style: Option<&str>, force_right: bool) -> usize {   // スタイル名 (と右寄せの強制) に対応する書式の番号を返す。初めてなら作って表に足す (同じ鍵は同じ番号)
        let key = format!("{}{}", style.unwrap_or(""), if force_right { "\u{1}R" } else { "" });
        if let Some(&k) = self.xf_idx.get(&key) { return k; }
        let nm = style.filter(|x| !x.is_empty()).unwrap_or("Default");
        let p = cell_props(self.d, &self.set, Some(nm));
        let code = p.data.as_ref().and_then(|ds| format_code(self.d, ds, &self.set.data, 0));
        let raw = p.data.is_some() && code.is_none();
        let mut xf = xf_of(&self.set, &p, code);
        if force_right {
            let a = xf.align.unwrap_or((None, None, false, 0.0, 0.0, false));
            xf.align = Some((Some(a.0.unwrap_or("right")), a.1, a.2, a.3, a.4, a.5));
        }
        self.xfs.push(xf);
        self.raw_xf.push(raw);
        self.xf_idx.insert(key, self.xfs.len() - 1);
        self.xfs.len() - 1
    }
    fn visible_xf(&self, s: usize) -> bool { self.xfs.get(s).is_some_and(|x| x.fill.is_some() || x.border.is_some()) }   // 書式 s に塗りか罫線があるか

    fn table(&mut self, t: usize, cfg: &Rec, show_grid: Option<bool>, date_shift: f64, lim: &Lim) -> String {   // シート 1 つを JSON にする。見出し (目盛線・0 の表示・枠の固定)、列、行、セル、結合などを上限 lim の範囲で読む
        let d = self.d;
        let mut s = String::from("{\"showGrid\":");
        let sg = match rget(cfg, "ShowGrid").filter(|x| !x.is_empty()) { Some(v) => v == "true", None => show_grid.unwrap_or(true) };
        s.push_str(if sg { "true" } else { "false" });
        s.push_str(if rget(cfg, "ShowZeroValues") != Some("false") { ",\"showZeros\":true" } else { ",\"showZeros\":false" });
        s.push_str(",\"freeze\":");
        let hfix = rget(cfg, "HorizontalSplitMode") == Some("2");
        let vfix = rget(cfg, "VerticalSplitMode") == Some("2");
        let fc = if hfix { nums(rget(cfg, "HorizontalSplitPosition"), 0.0) } else { 0.0 };
        let fr = if vfix { nums(rget(cfg, "VerticalSplitPosition"), 0.0) } else { 0.0 };
        if (hfix || vfix) && (fc > 0.0 || fr > 0.0) { s.push_str("{\"rows\":"); json_num(&mut s, fr); s.push_str(",\"cols\":"); json_num(&mut s, fc); s.push('}'); } else { s.push_str("null"); }
        // 列
        let mut col_default: HashMap<u64, Option<String>> = HashMap::new();
        let mut c0 = 0.0f64;
        let group_off = |e: usize| lname(d, e).ends_with("-group") && oas(d, Some(e), "display").as_deref() == Some("false");
        s.push_str(",\"cols\":[");
        let mut first = true;
        {
            let mut stk: Vec<(usize, usize, bool)> = vec![(t, 0, false)];
            'cols: while let Some(top) = stk.last_mut() {
                let (p, i, gh) = *top;
                let ks = &d.els[p].kids;
                let Some(ch) = ks.get(i) else { stk.pop(); continue };
                top.1 += 1;
                let Child::E(e) = ch else { continue };
                let e = *e;
                if c0 >= lim.cols { break 'cols; }
                let k = lname(d, e);
                if k == "table-columns" || k == "table-header-columns" || k == "table-column-group" { let g = gh || group_off(e); stk.push((e, 0, g)); continue; }
                if k != "table-column" { continue; }
                let rp = jmax(1.0, jmin(lim.cols, nums(oas(d, Some(e), "number-columns-repeated").as_deref(), 1.0)));
                let cs = oas(d, Some(e), "style-name").and_then(|n| self.set.col.get(&n).copied());
                let wpx = len_px(oas(d, kid(d, cs, "table-column-properties"), "column-width").as_deref());
                let vis = oas(d, Some(e), "visibility");
                let dcs = oas(d, Some(e), "default-cell-style-name");
                let sx = match dcs.as_deref() { Some(x) if !x.is_empty() && x != "Default" => self.xf_for(Some(x), false), _ => 0 };
                let (mn, mx) = (c0 + 1.0, jmin(lim.cols, c0 + rp));
                if !first { s.push(','); }
                first = false;
                s.push_str("{\"min\":"); json_num(&mut s, mn); s.push_str(",\"max\":"); json_num(&mut s, mx);
                s.push_str(",\"widthPx\":"); jnum_opt(&mut s, wpx);
                let hid = gh || vis.as_deref() == Some("collapse") || vis.as_deref() == Some("filter");
                s.push_str(if hid { ",\"hidden\":true" } else { ",\"hidden\":false" });
                s.push_str(",\"s\":"); json_num(&mut s, sx as f64); s.push('}');
                let mut c = mn;
                while c <= jmin(mx, lim.repeat) { col_default.insert((c - 1.0 + 0.0).to_bits(), dcs.clone()); c += 1.0; }
                c0 += rp;
            }
        }
        s.push(']');
        // 行
        let mut rows = String::new();
        let mut builts = String::new();
        let mut n_built = 0usize;
        let mut merges = String::new();
        let mut links = String::new();
        let mut link_keys: std::collections::HashSet<(u64, u64)> = std::collections::HashSet::new();
        let mut row_runs = String::new();
        let mut frames: Vec<usize> = Vec::new();
        let mut anchors = String::new();
        let mut range_error = false;
        let (mut r0, mut cells) = (0.0f64, 0.0f64);
        let mut stk: Vec<(usize, usize, bool)> = vec![(t, 0, false)];
        'rows: while let Some(top) = stk.last_mut() {
            let (p, i, gh) = *top;
            let Some(ch) = d.els[p].kids.get(i) else { stk.pop(); continue };
            top.1 += 1;
            let Child::E(row) = ch else { continue };
            let row = *row;
            if r0 >= lim.rows || cells > lim.cells { break 'rows; }
            let k = lname(d, row);
            if k == "table-rows" || k == "table-header-rows" || k == "table-row-group" { let g = gh || group_off(row); stk.push((row, 0, g)); continue; }
            if k != "table-row" { continue; }
            let r = r0 + 1.0;
            let rep0 = jmax(1.0, nums(oas(d, Some(row), "number-rows-repeated").as_deref(), 1.0));
            let rs = oas(d, Some(row), "style-name").and_then(|n| self.set.row.get(&n).copied());
            let hpx = len_px(oas(d, kid(d, rs, "table-row-properties"), "row-height").as_deref());
            let vis = oas(d, Some(row), "visibility");
            let hidden = gh || vis.as_deref() == Some("collapse") || vis.as_deref() == Some("filter");
            let row_default = oas(d, Some(row), "default-cell-style-name").filter(|x| !x.is_empty());
            let mut built: Vec<(f64, String)> = Vec::new();
            let mut row_links: Vec<(f64, String)> = Vec::new();
            let mut row_merges: Vec<(f64, f64, f64)> = Vec::new();
            let mut cc = 0.0f64;
            let mut has_content = false;
            for ce in kids(d, Some(row)) {
                if cc >= lim.cols { break; }
                let k = lname(d, ce);
                if k != "table-cell" && k != "covered-table-cell" { continue; }
                let rp = jmax(1.0, nums(oas(d, Some(ce), "number-columns-repeated").as_deref(), 1.0));
                if k == "covered-table-cell" { cc += rp; continue; }
                let style_name = oas(d, Some(ce), "style-name").filter(|x| !x.is_empty()).or(row_default.clone())
                    .or_else(|| col_default.get(&(cc + 0.0).to_bits()).cloned().flatten()).filter(|x| !x.is_empty());
                let types: Vec<String> = d.els[ce].attrs.iter().filter(|a| eq(&a.local, "value-type")).map(|a| st(&a.value)).collect();
                let vt = types.first().filter(|x| !x.is_empty()).cloned();
                let base_tt = style_name.as_deref().filter(|_| self.set.any_tt).and_then(|x| transform_of(rget(&cell_props(d, &self.set, Some(x)).text, "text-transform"))).unwrap_or(0);
                let ct = cell_text(d, ce, &self.set, &mut self.fonts, base_tt);
                if ct.bad { range_error = true; break 'rows; }
                let formula = oas(d, Some(ce), "formula").filter(|x| !x.is_empty());
                // 値 (JSON) と種類
                let mut v: Option<String> = None;   // None = null
                let mut vnum: Option<f64> = None;
                let mut kind = "n";
                let jstr_of = |x: &str| { let mut o = String::new(); jstr(&mut o, x); o };
                let jnum_of = |x: f64| { let mut o = String::new(); json_num(&mut o, x); o };
                if types.iter().any(|x| x == "error") { v = Some(jstr_of(if ct.text.is_empty() { "#N/A" } else { &ct.text })); kind = "e"; }
                else { match vt.as_deref() {
                    Some("float") | Some("percentage") | Some("currency") => { vnum = numo(oa(d, Some(ce), "value")); }
                    Some("date") => { vnum = date_serial(oas(d, Some(ce), "date-value").as_deref()).map(|x| x + date_shift); }
                    Some("time") => { vnum = time_fraction(oas(d, Some(ce), "time-value").as_deref()); }
                    Some("boolean") => { kind = "b"; if let Some(b) = oas(d, Some(ce), "boolean-value") { v = Some((if b == "true" || b == "1" { "true" } else { "false" }).into()); } }
                    Some("string") => { kind = "s"; v = Some(jstr_of(&oas(d, Some(ce), "string-value").unwrap_or(ct.text.clone()))); }
                    _ => if !ct.text.is_empty() { v = Some(jstr_of(&ct.text)); kind = "s"; },
                } }
                if let Some(x) = vnum { v = Some(jnum_of(x)); }
                // 条件つきの書式 (セルのスタイルの style:map)。条件に合えば、当てるスタイルに替える
                let style_name = match style_name {
                    Some(name) => {
                        let text = if kind == "s" { Some(ct.text.as_str()) } else { None };
                        Some(cond_style(d, &self.set, &name, vnum, text).unwrap_or(name))
                    }
                    None => None,
                };
                let mut sx = match style_name.as_deref() { Some(x) if x != "Default" => self.xf_for(Some(x), false), _ => 0 };
                let general = vt.as_deref() != Some("float") && self.xfs.get(sx).unwrap_or(&self.xfs[0]).fmt == "General";
                let early = vt.as_deref() == Some("date") && vnum.is_some_and(|x| x < if date_shift != 0.0 { 0.0 } else { 1.0 });
                let any_num = kind == "n" && v.is_some();
                if kind == "n" && !ct.text.is_empty() && (v.is_none() || self.raw_xf[sx] || general || early) {
                    v = Some(jstr_of(&ct.text)); kind = "s"; sx = self.xf_for(style_name.as_deref(), true);
                }
                let _ = any_num;
                let rich = if kind == "s" { ct.runs.as_ref().filter(|r| !r.is_empty()) } else { None };
                let span_c = jmax(1.0, nums(oas(d, Some(ce), "number-columns-spanned").as_deref(), 1.0));
                let span_r = jmax(1.0, nums(oas(d, Some(ce), "number-rows-spanned").as_deref(), 1.0));
                let frs = kids_n(d, Some(ce), "frame");
                let any = match &v { None => false, Some(x) => x != "\"\"" };
                let keep = any || (sx != 0 && self.visible_xf(sx)) || span_c > 1.0 || span_r > 1.0 || !frs.is_empty();
                let n = if !keep { 0.0 } else if any { jmin(rp, lim.repeat) } else if rp > lim.repeat { 0.0 } else { rp };
                let mut cs = String::from("{\"v\":");
                cs.push_str(v.as_deref().unwrap_or("null"));
                cs.push_str(",\"t\":\""); cs.push_str(kind); cs.push_str("\",\"s\":"); json_num(&mut cs, sx as f64);
                cs.push_str(",\"rich\":");
                match rich {
                    None => cs.push_str("null"),
                    Some(rs) => {
                        cs.push('[');
                        for (k, (txt, f)) in rs.iter().enumerate() {
                            if k > 0 { cs.push(','); }
                            cs.push_str("{\"text\":"); jstr(&mut cs, txt); cs.push_str(",\"font\":");
                            match f { Some(f) => font_json(&mut cs, &self.fonts[*f]), None => cs.push_str("null") }
                            cs.push('}');
                        }
                        cs.push(']');
                    }
                }
                if let Some(f) = &formula { cs.push_str(",\"f\":"); jstr(&mut cs, &formula_text(f)); }
                cs.push('}');
                let fi: Vec<usize> = frs.iter().map(|&fr| match frames.iter().position(|&x| x == fr) { Some(k) => k, None => { frames.push(fr); frames.len() - 1 } }).collect();
                let mut i = 0.0;
                while i < n && cc + i < lim.cols {
                    let col = cc + i + 1.0;
                    // 列は左から増えるので、末より後ろは探さない (列の多い行で 2 乗になった)
                    let old = if built.last().is_some_and(|x| x.0 >= col) { built.iter_mut().find(|x| x.0 == col) } else { None };
                    match old { Some(x) => x.1 = cs.clone(), None => built.push((col, cs.clone())) }
                    if any { has_content = true; }
                    if span_c > 1.0 || span_r > 1.0 { row_merges.push((col, jmin(span_r, lim.rows), jmin(span_c, lim.cols))); }
                    if let Some(l) = &ct.link { row_links.push((col, l.clone())); }
                    for &k in &fi {
                        if !anchors.is_empty() { anchors.push(','); }
                        anchors.push('['); json_num(&mut anchors, k as f64); anchors.push(','); json_num(&mut anchors, r); anchors.push(','); json_num(&mut anchors, col); anchors.push(']');
                    }
                    i += 1.0;
                }
                cc += rp;
            }
            let times = if built.is_empty() { 0.0 } else if has_content { rep0 } else if rep0 > lim.repeat { 0.0 } else { rep0 };
            let custom = hpx.is_some() || hidden;
            let ht = hpx.map(|h| js_round(px_to_pt(h) * 100.0) / 100.0);
            let bi = n_built;
            if !builts.is_empty() { builts.push(','); }
            builts.push('[');
            for (k, (c, cs)) in built.iter().enumerate() { if k > 0 { builts.push(','); } builts.push('['); json_num(&mut builts, *c); builts.push(','); builts.push_str(cs); builts.push(']'); }
            builts.push(']');
            n_built += 1;
            let mut i = 0.0;
            while i < rep0 && r + i <= lim.rows {
                let row_rec = |rows: &mut String, empty: bool, copy: bool| {
                    if !rows.is_empty() { rows.push(','); }
                    rows.push('['); json_num(rows, r + i); rows.push(','); jnum_opt(rows, ht);
                    rows.push_str(if hidden { ",true," } else { ",false," });
                    if empty { rows.push_str("-1,0]"); } else { json_num(rows, bi as f64); rows.push_str(if copy { ",1]" } else { ",0]" }); }
                };
                if i < times && cells <= lim.cells {
                    cells += built.len() as f64;
                    row_rec(&mut rows, false, i > 0.0);
                    for (c, url) in &row_links {
                        let key = ((r + i).to_bits(), c.to_bits());
                        if (link_keys.len() as f64) < lim.links || link_keys.contains(&key) {
                            if (link_keys.len() as f64) < lim.links { link_keys.insert(key); }
                            if !links.is_empty() { links.push(','); }
                            links.push('['); json_num(&mut links, r + i); links.push(','); json_num(&mut links, *c); links.push(','); jstr(&mut links, url); links.push(']');
                        }
                    }
                    for (c, sr, sc) in &row_merges {
                        if !merges.is_empty() { merges.push(','); }
                        merges.push('['); json_num(&mut merges, r + i); merges.push(','); json_num(&mut merges, *c); merges.push(',');
                        json_num(&mut merges, r + i + sr - 1.0); merges.push(','); json_num(&mut merges, c + sc - 1.0); merges.push(']');
                    }
                } else if custom && i < lim.repeat { row_rec(&mut rows, true, false); }
                else {
                    if custom && i >= times {
                        if !row_runs.is_empty() { row_runs.push(','); }
                        row_runs.push_str("{\"r1\":"); json_num(&mut row_runs, r + i); row_runs.push_str(",\"r2\":"); json_num(&mut row_runs, jmin(r + rep0 - 1.0, lim.rows));
                        row_runs.push_str(",\"ht\":"); jnum_opt(&mut row_runs, ht);
                        row_runs.push_str(if hidden { ",\"hidden\":true}" } else { ",\"hidden\":false}" });
                    }
                    break;
                }
                i += 1.0;
            }
            r0 += rep0;
        }
        if range_error { return "{\"rangeError\":true}".into(); }
        // シートに付いた枠 (table:shapes)
        let mut shapes = String::new();
        for fr in kids_n(d, kid(d, Some(t), "shapes"), "frame") {
            let k = match frames.iter().position(|&x| x == fr) { Some(k) => k, None => { frames.push(fr); frames.len() - 1 } };
            if !shapes.is_empty() { shapes.push(','); }
            json_num(&mut shapes, k as f64);
        }
        s.push_str(",\"merges\":["); s.push_str(&merges);
        s.push_str("],\"links\":["); s.push_str(&links);
        s.push_str("],\"builts\":["); s.push_str(&builts);
        s.push_str("],\"rows\":["); s.push_str(&rows);
        s.push_str("],\"anchors\":["); s.push_str(&anchors);
        s.push_str("],\"shapes\":["); s.push_str(&shapes);
        s.push_str("],\"frames\":[");
        for (k, &fr) in frames.iter().enumerate() {
            if k > 0 { s.push(','); }
            let (a, b) = d.els[fr].span;
            s.push('['); json_num(&mut s, a as f64); s.push(','); if b == usize::MAX { s.push_str("null"); } else { json_num(&mut s, b as f64); }
            s.push(','); jstr(&mut s, &ns_decls(d, fr)); s.push(']');
        }
        s.push(']');
        if !row_runs.is_empty() { s.push_str(",\"rowRuns\":["); s.push_str(&row_runs); s.push(']'); }
        s.push('}');
        s
    }
}

pub(crate) fn kind_of_mime(mt: &str) -> Option<String> {   // OpenDocument の MIME から文書の種類 (ods・odt・odp など) を返す (ほかは None)
    let t = st(trim(&u16s(mt)));
    let rest = t.strip_prefix("application/vnd.oasis.opendocument.")?;
    let n: String = rest.chars().take_while(|c| c.is_ascii_lowercase()).collect();
    if n.is_empty() { return None; }
    let n = if rest[n.len()..].starts_with("-master") { format!("{n}-master") } else { n };
    Some(match n.as_str() { "spreadsheet" => "ods", "text" => "odt", "presentation" => "odp", "graphics" => "odg", "formula" => "odf", "chart" => "odc", "image" => "odi", "text-master" => "odm", "database" => "odb", _ => "odf" }.into())
}

pub(crate) unsafe fn slice<'a>(p: *const u16, n: usize) -> &'a [u16] { unsafe { if n == 0 { &[] } else { std::slice::from_raw_parts(p, n) } }}   // JS から渡された (位置, 個数) を UTF-16 の列として見る

/// OpenDocument の表計算を読む。flat = 1 なら content が 1 つの XML (fods) で、styles・settings・meta も同じ文書から読む。
/// styles・settings・meta は長さ 0 なら無い。lim = [行・列・セル・リンクの上限, 並べる繰り返しの上限]。
/// 戻り値 0 = 読めた、-1 = content を XML として読めない、-2 = シートの本体が無い、-3 = シートが無い、-4 = fods の根が office:document でない、
/// -6 = fods が表計算でない (RESULT に種類)。OUT_F64 = [content が途中で壊れていたか, ブック JSON の位置, 長さ, シート数, (位置, 長さ) …]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn ods_read(cp: *const u16, cn: usize, sp: *const u16, sn: usize, gp: *const u16, gn: usize, mp: *const u16, mn: usize, flat: u32, lim: *const f64) -> i32 { unsafe {
    let l = std::slice::from_raw_parts(lim, 5);
    let lim = Lim { rows: l[0], cols: l[1], cells: l[2], links: l[3], repeat: l[4] };
    let c = parse(slice(cp, cn));
    let Some(croot) = c.root.filter(|&r| !bad_root(&c, r)) else { return -1 };
    if flat == 1 {
        if !eq(&c.els[croot].local, "document") { return -4; }
        if let Some(k) = oas(&c, Some(croot), "mimetype").and_then(|m| kind_of_mime(&m))
            && k != "ods" { set_result(k.into_bytes()); return -6; }
    }
    let opt = |p: *const u16, n: usize| -> Option<Doc> { if n == 0 { None } else { let d = parse(slice(p, n)); if d.root.is_some_and(|r| !bad_root(&d, r)) { Some(d) } else { None } } };
    let sdoc = if flat == 1 { None } else { opt(sp, sn) };
    let gdoc = if flat == 1 { None } else { opt(gp, gn) };
    let mdoc = if flat == 1 { None } else { opt(mp, mn) };
    let mut set = Set::default();
    // 名前の付いた書式は styles.xml、自動の書式は content (fods は同じ要素で全部)。要素の番号が 1 つの Doc で引けるよう、
    // styles.xml の要素を content の後ろに足す (content の番号は変わらない。styles の根は親の無い別の木のまま)
    let mut c = c;
    if let Some(sd) = sdoc && let Some(sr) = append_doc(&mut c, sd) { collect_styles(&c, &mut set, sr); }
    let d: &Doc = &c;
    let croot2 = croot;
    collect_styles(d, &mut set, croot2);
    let sheet_el = kid(d, kid(d, Some(croot2), "body"), "spreadsheet");
    let Some(sheet_el) = sheet_el else { return -2 };
    let settings = read_settings(if flat == 1 { d } else { gdoc.as_ref().unwrap_or(&EMPTY_DOC) });
    let null_date = oas(d, kid(d, kid(d, Some(sheet_el), "calculation-settings"), "null-date"), "date-value").unwrap_or_default();
    let date1904 = is_1904(&null_date);
    let mut bk = Book { d, set, xfs: Vec::new(), xf_idx: HashMap::new(), raw_xf: Vec::new(), fonts: Vec::new() };
    bk.xf_for(Some("Default"), false);
    let dp = cell_props(d, &bk.set, Some("Default"));
    let df = font_of(&bk.set, &dp.text);
    let dfont = (df.name.clone().filter(|x| !x.is_empty()).unwrap_or_else(|| "Liberation Sans".into()), df.sz.filter(|&x| x != 0.0).unwrap_or(10.0));
    let tables = kids_n(d, Some(sheet_el), "table");
    if tables.is_empty() { return -3; }
    let mut active = 0usize;
    let mut sheets = String::from("[");
    let mut states = Vec::new();
    let mut bodies = Vec::new();
    let empty: Rec = Vec::new();
    for (i, &t) in tables.iter().enumerate() {
        let name = oas(d, Some(t), "name").filter(|x| !x.is_empty()).unwrap_or_else(|| format!("Sheet{}", i + 1));
        let ts = oas(d, Some(t), "style-name").and_then(|n| bk.set.table.get(&n).copied());
        let display = oas(d, kid(d, ts, "table-properties"), "display");
        if settings.active.as_deref() == Some(name.as_str()) { active = i; }
        let state = if display.as_deref() == Some("false") { "hidden" } else { "visible" };
        states.push(state);
        if i > 0 { sheets.push(','); }
        sheets.push_str("{\"name\":"); jstr(&mut sheets, &name); sheets.push_str(",\"state\":\""); sheets.push_str(state); sheets.push_str("\"}");
        let cfg = settings.tables.get(&name).unwrap_or(&empty);
        bodies.push(bk.table(t, cfg, settings.show_grid, if date1904 { -1462.0 } else { 0.0 }, &lim));
    }
    sheets.push(']');
    if states[active] != "visible" { active = states.iter().position(|s| *s == "visible").unwrap_or(0); }
    let mut book = String::from("{\"date1904\":");
    book.push_str(if date1904 { "true" } else { "false" });
    book.push_str(",\"active\":"); json_num(&mut book, active as f64);
    book.push_str(",\"sheets\":"); book.push_str(&sheets);
    book.push_str(",\"defaultFont\":{\"name\":"); jstr(&mut book, &dfont.0); book.push_str(",\"sz\":"); json_num(&mut book, dfont.1);
    book.push_str("},\"meta\":"); book.push_str(&meta_json(if flat == 1 { d } else { mdoc.as_ref().unwrap_or(&EMPTY_DOC) }));
    book.push_str(",\"xfs\":[");
    for (k, x) in bk.xfs.iter().enumerate() { if k > 0 { book.push(','); } xf_json(&mut book, x); }
    book.push_str("]}");
    let mut blob = Vec::new();
    let mut out = vec![if c.broken { 1.0 } else { 0.0 }];
    for (k, b) in std::iter::once(&book).chain(bodies.iter()).enumerate() {
        out.push(blob.len() as f64);
        out.push(b.len() as f64);
        blob.extend_from_slice(b.as_bytes());
        if k == 0 { out.push(bodies.len() as f64); }
    }
    *(&raw mut crate::OUT_F64) = out;
    set_result(blob);
    0
}}
/// prelude.ts の parseXml が失敗とする根 (根の無い文書はブラウザーでは html・parsererror の根になる)
pub(crate) fn bad_root(d: &Doc, r: usize) -> bool { eq(&d.els[r].local, "html") || eq(&d.els[r].local, "parsererror") }
pub(crate) static EMPTY_DOC: Doc = Doc { els: Vec::new(), root: None, broken: false, nss: Vec::new() };
fn is_1904(s: &str) -> bool {   // 1904-01-01 の形の文字か (前の空白は許す)
    let w: Vec<char> = s.chars().collect();
    let isws = |c: char| (c as u32) < 0x10000 && js_ws(c as u32 as u16);
    let mut i = 0;
    while i < w.len() && isws(w[i]) { i += 1; }
    let r: String = w[i..].iter().collect();
    let Some(mut r) = r.strip_prefix("1904-") else { return false };
    r = r.strip_prefix('0').unwrap_or(r);
    let Some(mut r) = r.strip_prefix("1-") else { return false };
    r = r.strip_prefix('0').unwrap_or(r);
    let Some(r) = r.strip_prefix('1') else { return false };
    let rc: Vec<char> = r.chars().collect();
    match rc.first() { None => true, Some('T') | Some('Z') => true, Some('+') | Some('-') => rc.get(1).is_some_and(|c| c.is_ascii_digit()), Some(&c) if isws(c) => rc.iter().all(|&c| isws(c)), _ => false }
}
/// sd の要素を c の後ろに足す (番号をずらす)。足した sd の根の番号を返す
pub(crate) fn append_doc(c: &mut Doc, sd: Doc) -> Option<usize> {
    let off = c.els.len();
    let mut nmap = Vec::new();
    for n in &sd.nss { match c.nss.iter().position(|x| x == n) { Some(k) => nmap.push(k), None => { c.nss.push(n.clone()); nmap.push(c.nss.len() - 1); } } }
    let mapn = |n: Option<usize>| n.map(|k| nmap[k]);
    for mut e in sd.els {
        e.ns = mapn(e.ns);
        for a in e.attrs.iter_mut() { a.ns = mapn(a.ns); }
        for k in e.kids.iter_mut() { if let Child::E(x) = k { *x += off; } }
        e.parent = e.parent.map(|p| p + off);
        c.els.push(e);
    }
    sd.root.map(|r| r + off)
}

// ---- 表示用ライブラリへ渡す前の表示形式の直し (src/office-core/odf/lib-numfmt.ts の collectDataStyles・odfLibNumFmtFixes から移した) ----
/// その表示形式そのものに、変換の部品が落とすものがあるか (漢数字・元号の略記・日本語の午前/午後)
fn needs_own(d: &Doc, sty: usize) -> bool {
    if oa(d, Some(sty), "transliteration-format").is_some_and(|v| !v.is_empty()) { return true; }
    let lang = oas(d, Some(sty), "language").unwrap_or_default();
    // /^ja\b/: ja の後ろが語の字 (英数字・_) でない
    let ja = lang.starts_with("ja") && !lang[2..].chars().next().is_some_and(|c| c.is_ascii_alphanumeric() || c == '_');
    for e in kids(d, Some(sty)) {
        let n = lname(d, e);
        if n == "era" && oas(d, Some(e), "style").as_deref() != Some("long") { return true; }
        if n == "am-pm" && ja { return true; }
    }
    false
}
/// styles.xml と content.xml の本文の前の部分から、直す表示形式の名前 → 内蔵の読み取りの書式記号を作る。
/// 長さ 0 か読めない部品は見ない。RESULT は JSON [[名前, 書式記号], …]。戻り値は組の数。
/// all = 1 なら (試験用) すべての表示形式の [名前, 書式記号か null] を返す
#[unsafe(no_mangle)]
pub unsafe extern "C" fn odf_numfmt_fixes(sp: *const u16, sn: usize, hp: *const u16, hn: usize, all: u32) -> i32 { unsafe {
    let mut d = Doc { els: Vec::new(), root: None, broken: false, nss: Vec::new() };
    let mut roots = Vec::new();
    for (p, n) in [(sp, sn), (hp, hn)] {
        if n == 0 { continue; }
        let x = parse(slice(p, n));
        if x.root.is_none_or(|r| bad_root(&x, r)) { continue; }
        if let Some(r) = append_doc(&mut d, x) { roots.push(r); }
    }
    // 名前 → 要素 (後の部品が勝つ。並びは最初に入れた順)
    let mut order: Vec<String> = Vec::new();
    let mut data: HashMap<String, usize> = HashMap::new();
    for &r in &roots {
        for sec in kids(&d, Some(r)) {
            let sn = lname(&d, sec);
            if sn != "styles" && sn != "automatic-styles" { continue; }
            for s in kids(&d, Some(sec)) {
                let Some(name) = oas(&d, Some(s), "name").filter(|x| !x.is_empty()) else { continue };
                if !["number-style", "currency-style", "percentage-style", "date-style", "time-style", "boolean-style", "text-style"].contains(&lname(&d, s).as_str()) { continue; }
                if data.insert(name.clone(), s).is_none() { order.push(name); }
            }
        }
    }
    if all == 1 {
        let mut s = String::from("[");
        for (k, n) in order.iter().enumerate() { if k > 0 { s.push(','); } s.push('['); jstr(&mut s, n); s.push(','); jopt(&mut s, format_code(&d, n, &data, 0).as_deref()); s.push(']'); }
        s.push(']');
        set_result(s.into_bytes());
        return order.len() as i32;
    }
    let own: std::collections::HashSet<&String> = order.iter().filter(|n| needs_own(&d, data[*n])).collect();
    let mut out: Vec<(String, String)> = Vec::new();
    if !own.is_empty() {
        let mut keep: Vec<String> = Vec::new();
        for name in &order {
            let sty = data[name];
            let targets: Vec<String> = kids_n(&d, Some(sty), "map").iter().map(|&m| oas(&d, Some(m), "apply-style-name").unwrap_or_default()).filter(|t| own.contains(t)).collect();
            if !own.contains(name) && targets.is_empty() { continue; }
            match format_code(&d, name, &data, 0) {
                Some(code) => match out.iter_mut().find(|x| &x.0 == name) { Some(x) => x.1 = code, None => out.push((name.clone(), code)) },
                None => keep.extend(targets),
            }
        }
        out.retain(|x| !keep.contains(&x.0));
    }
    let mut s = String::from("[");
    for (k, (n, c)) in out.iter().enumerate() { if k > 0 { s.push(','); } s.push('['); jstr(&mut s, n); s.push(','); jstr(&mut s, c); s.push(']'); }
    s.push(']');
    set_result(s.into_bytes());
    out.len() as i32
}}
