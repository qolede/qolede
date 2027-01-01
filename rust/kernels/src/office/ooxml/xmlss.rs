//! 【追加 0.9839】Excel 2002・2003 の「XML スプレッドシート 2003」(SpreadsheetML 2003) を読む (src/office-core/ooxml/xmlss.ts の
//! readSpreadsheetMl・readTable から移した。0.9838 までの TypeScript は tests/unit/ref/xmlss-ts.ts)。
//! XML は xml.rs で読む。返すのはブック (書式・シートの一覧・文書の情報) とシートごとの JSON で、JS は物 (Map) にし、
//! 幅を pt から文字の数に直す (書体の数字の幅は画面で測る) だけ。

use crate::set_result;
use crate::base::xml::{eq, js_number, json_num, json_str, parse, trim, u, Child, Doc};
use std::collections::HashMap;

const SS: &str = "urn:schemas-microsoft-com:office:spreadsheet";
const HTML40: &str = "http://www.w3.org/TR/REC-html40";

type S = Vec<u16>;   // UTF-16 の文字
fn t(s: &[u16]) -> String { String::from_utf16_lossy(s) }   // UTF-16 の列を文字列にする

/// ss: の属性 (名前空間の付かない同じ名前も見る)
fn sa(d: &Doc, e: Option<usize>, name: &str) -> Option<S> {
    let e = e?;
    if let Some(v) = d.attr_ns(e, &u(SS), &u(name)) && !v.is_empty() { return Some(v.to_vec()); }
    d.attr(e, &u(&format!("ss:{name}"))).or_else(|| d.attr(e, &u(name))).map(|v| v.to_vec())
}
fn on(v: Option<&S>) -> bool { v.is_some_and(|v| eq(v, "1") || eq(v, "true") || eq(v, "True")) }   // 1 か true か True か
/// prelude.ts の ooxmlNum (空・無ければ d、有限の数でなければ d)
pub(crate) fn num(v: Option<&[u16]>, d: f64) -> f64 { match v { None => d, Some([]) => d, Some(v) => { let n = js_number(v); if n.is_finite() { n } else { d } } } }
/// prelude.ts の hex6
pub(crate) fn hex6(s: Option<&[u16]>) -> Option<S> {
    let s = trim(s?);
    let hx = |x: &[u16]| x.iter().all(|&c| (c as u8 as char).is_ascii_hexdigit() && c < 0x80);
    let up = |x: &[u16]| -> S { let mut o = u("#"); o.extend(x.iter().map(|&c| if (0x61..=0x7A).contains(&c) { c - 32 } else { c })); o };
    if s.len() == 7 && s[0] == 0x23 && hx(&s[1..]) { return Some(up(&s[1..])); }
    if s.len() == 6 && hx(s) { return Some(up(s)); }
    if s.len() == 8 && hx(s) { return Some(up(&s[2..])); }
    None
}
/// prelude.ts の cleanFont
pub(crate) fn clean_font(n: Option<&[u16]>) -> Option<S> {
    let n = n.filter(|n| !n.is_empty())?;
    let f: S = n.iter().copied().filter(|&c| !matches!(c, 0x22 | 0x27 | 0x5C | 0x3B | 0x7B | 0x7D | 0x3C | 0x3E | 0x28 | 0x29)).collect();
    let mut s = trim(&f).to_vec();
    s.truncate(64);
    if s.is_empty() { None } else { Some(s) }
}
/// JS の Math.round
pub(crate) use crate::base::jsnum::js_round;   // 【変更 0.9911】JS の Math.round は jsnum.rs (1 か所)
pub(crate) fn jmax(a: f64, b: f64) -> f64 { if a.is_nan() || b.is_nan() { f64::NAN } else if a == b { if a.is_sign_positive() { a } else { b } } else if a > b { a } else { b } }   // JS の Math.max (NaN は NaN、+0 は -0 より大きい)
pub(crate) fn jmin(a: f64, b: f64) -> f64 { if a.is_nan() || b.is_nan() { f64::NAN } else if a == b { if a.is_sign_negative() { a } else { b } } else if a < b { a } else { b } }   // JS の Math.min (NaN は NaN、-0 は +0 より小さい)

#[derive(Clone, PartialEq)]
struct Border { style: &'static str, color: S }
/// 罫線 1 辺 (ss:LineStyle と ss:Weight 0〜3) を xlsx の線の名前に
fn border(line: Option<&S>, weight: Option<&S>, color: Option<&S>) -> Option<Border> {
    let line = line.filter(|l| !l.is_empty() && !eq(l, "None"))?;
    let w = num(weight.map(|x| &x[..]), 0.0);
    let thick = w >= 2.0;
    let style = match t(line).as_str() {
        "Double" => "double", "Dot" => "dotted",
        "Dash" => if thick { "mediumDashed" } else { "dashed" },
        "DashDot" => if thick { "mediumDashDot" } else { "dashDot" },
        "DashDotDot" => if thick { "mediumDashDotDot" } else { "dashDotDot" },
        "SlantDashDot" => "slantDashDot",
        _ => if w >= 3.0 { "thick" } else if w == 2.0 { "medium" } else if w <= 0.0 { "hair" } else { "thin" },
    };
    Some(Border { style, color: hex6(color.map(|x| &x[..])).unwrap_or_else(|| u("#000000")) })
}

#[derive(Clone, Default)]
struct Props { font: Vec<(&'static str, S)>, align: Vec<(&'static str, S)>, border: Vec<(&'static str, Option<Border>)>, fill: Option<Option<S>>, fmt: Option<S> }
fn get<'a, T>(m: &'a [(&'static str, T)], k: &str) -> Option<&'a T> { m.iter().find(|e| e.0 == k).map(|e| &e.1) }   // 名前 k の値を表から引く
fn assign<T: Clone>(m: &mut Vec<(&'static str, T)>, src: &[(&'static str, T)]) { for (k, v) in src { if let Some(e) = m.iter_mut().find(|e| e.0 == *k) { e.1 = v.clone(); } else { m.push((k, v.clone())); } } }   // 表 m に src の項目を上書きして足す

const NAMED_FMT: [(&str, &str); 19] = [("General", "General"), ("General Number", "General"), ("General Date", "yyyy/m/d h:mm"), ("Long Date", "yyyy\"年\"m\"月\"d\"日\""),
    ("Medium Date", "dd-mmm-yy"), ("Short Date", "yyyy/m/d"), ("Long Time", "h:mm:ss"), ("Medium Time", "h:mm AM/PM"), ("Short Time", "h:mm"),
    ("Currency", "\"¥\"#,##0;[Red]\"¥\"\\-#,##0"), ("Euro Currency", "\"€\"#,##0.00"), ("Fixed", "0.00"), ("Standard", "#,##0.00"), ("Percent", "0.00%"),
    ("Scientific", "0.00E+00"), ("Yes/No", "\"Yes\";\"Yes\";\"No\""), ("True/False", "\"True\";\"True\";\"False\""), ("On/Off", "\"On\";\"On\";\"Off\""), ("", "")];

/// スタイル要素 1 つの性質 (書体・揃え・枠線・塗り・表示形式) を読む。(書体, 揃え, 罫線) は要素が有るときだけ Some
fn own_props(d: &Doc, st: usize) -> (Option<Vec<(&'static str, S)>>, Option<Vec<(&'static str, S)>>, Option<Vec<(&'static str, Option<Border>)>>, Option<Option<S>>, Option<S>) {
    let st = Some(st);
    let f = d.kid(st, "Font").map(|f| ["FontName", "Size", "Color", "Bold", "Italic", "Underline", "StrikeThrough", "VerticalAlign"].iter().filter_map(|k| sa(d, Some(f), k).map(|v| (*k, v))).collect());
    let a = d.kid(st, "Alignment").map(|a| ["Horizontal", "Vertical", "WrapText", "Indent", "Rotate", "ShrinkToFit", "VerticalText"].iter().filter_map(|k| sa(d, Some(a), k).map(|v| (*k, v))).collect());
    let b = d.kid(st, "Borders").map(|b| {
        let mut m: Vec<(&'static str, Option<Border>)> = Vec::new();
        for e in d.kids(Some(b), Some("Border")) {
            let pos = sa(d, Some(e), "Position");
            if let Some(k) = pos.and_then(|p| ["Left", "Right", "Top", "Bottom", "DiagonalLeft", "DiagonalRight"].into_iter().find(|k| eq(&p, k))) {
                let v = border(sa(d, Some(e), "LineStyle").as_ref(), sa(d, Some(e), "Weight").as_ref(), sa(d, Some(e), "Color").as_ref());
                assign(&mut m, &[(k, v)]);
            }
        }
        m
    });
    let fill = d.kid(st, "Interior").map(|i| {
        let pat = sa(d, Some(i), "Pattern");
        // 模様 (Gray50 など) は塗りの色だけを使う
        if pat.as_ref().is_some_and(|p| eq(p, "None")) { None }
        else { hex6(sa(d, Some(i), "Color").as_deref()).or_else(|| if pat.as_ref().is_some_and(|p| !p.is_empty() && !eq(p, "Solid")) { hex6(sa(d, Some(i), "PatternColor").as_deref()) } else { None }) }
    });
    let fmt = d.kid(st, "NumberFormat").map(|n| match sa(d, Some(n), "Format") {
        None => u("General"),
        Some(f2) => NAMED_FMT.iter().find(|x| !x.0.is_empty() && eq(&f2, x.0)).map(|x| u(x.1)).unwrap_or(f2),
    });
    (f, a, b, fill, fmt)
}

#[derive(Clone, PartialEq)]
struct Font { name: Option<S>, sz: f64, b: bool, i: bool, u: Option<&'static str>, strike: bool, color: Option<S>, va: Option<&'static str> }
fn font_of(m: &[(&'static str, S)], base: &(S, f64)) -> Font {   // 書式の属性 m からフォント (名前・大きさ・太字・下線など) を作る (base は既定の名前と大きさ)
    let un = get(m, "Underline").filter(|x| !x.is_empty());
    let va = get(m, "VerticalAlign");
    let name = match get(m, "FontName").filter(|x| !x.is_empty()) { Some(n) => clean_font(Some(n)), None => clean_font(Some(&base.0)) };
    Font {
        name, sz: if get(m, "Size").is_some_and(|x| !x.is_empty()) { num(get(m, "Size").map(|x| &x[..]), base.1) } else { base.1 },
        b: on(get(m, "Bold")), i: on(get(m, "Italic")),
        u: un.filter(|x| !eq(x, "None")).map(|x| if x.len() >= 6 && eq(&x[..6], "Double") { "double" } else { "single" }),
        strike: on(get(m, "StrikeThrough")), color: hex6(get(m, "Color").map(|x| &x[..])),
        va: va.and_then(|v| if eq(v, "Superscript") { Some("superscript") } else if eq(v, "Subscript") { Some("subscript") } else { None }),
    }
}
struct Xf { font: Font, fill: Option<S>, border: Option<[Option<Border>; 6]>, align: Option<(Option<&'static str>, Option<&'static str>, bool, f64, f64, bool)>, fmt: S }
fn xf_of(p: &Props, base: &(S, f64)) -> Xf {   // 書式 p の配置・罫線・塗りなどからセルの書式を作る
    let a = &p.align;
    const H: [(&str, &str); 8] = [("Left", "left"), ("Center", "center"), ("Right", "right"), ("Fill", "fill"), ("Justify", "justify"), ("CenterAcrossSelection", "centerContinuous"), ("Distributed", "distributed"), ("JustifyDistributed", "distributed")];
    const V: [(&str, &str); 6] = [("Top", "top"), ("Center", "center"), ("Bottom", "bottom"), ("Justify", "justify"), ("Distributed", "distributed"), ("JustifyDistributed", "distributed")];
    let look = |k: &str, tbl: &[(&str, &'static str)]| get(a, k).filter(|x| !x.is_empty()).and_then(|x| tbl.iter().find(|e| eq(x, e.0)).map(|e| e.1));
    let h = look("Horizontal", &H);
    let v = look("Vertical", &V);
    let wrap = on(get(a, "WrapText")); let shrink = on(get(a, "ShrinkToFit"));
    let deg = jmax(-90.0, jmin(90.0, js_round(num(get(a, "Rotate").map(|x| &x[..]), 0.0))));
    let rot = if on(get(a, "VerticalText")) { 255.0 } else if deg >= 0.0 { deg } else { 90.0 - deg };
    let indent = jmax(0.0, js_round(num(get(a, "Indent").map(|x| &x[..]), 0.0)));
    let align = if h.is_some() || v.is_some() || wrap || shrink || rot != 0.0 || indent != 0.0 { Some((h, v, wrap, indent, rot, shrink)) } else { None };
    let bd = |k: &str| get(&p.border, k).cloned().flatten();
    let b = [bd("Left"), bd("Right"), bd("Top"), bd("Bottom"), bd("DiagonalRight"), bd("DiagonalLeft")];
    let has = b.iter().any(|x| x.is_some());
    Xf { font: font_of(&p.font, base), fill: p.fill.clone().flatten(), border: if has { Some(b) } else { None }, align, fmt: p.fmt.clone().filter(|f| !f.is_empty()).unwrap_or_else(|| u("General")) }
}

fn font_json(s: &mut String, f: &Font) {   // フォントを JSON で足す
    s.push_str("{\"name\":"); match &f.name { Some(n) => json_str(s, n), None => s.push_str("null") }
    s.push_str(",\"sz\":"); json_num(s, f.sz);
    s.push_str(if f.b { ",\"b\":true" } else { ",\"b\":false" }); s.push_str(if f.i { ",\"i\":true" } else { ",\"i\":false" });
    s.push_str(",\"u\":"); match f.u { Some(x) => { s.push('"'); s.push_str(x); s.push('"'); } None => s.push_str("null") }
    s.push_str(if f.strike { ",\"strike\":true" } else { ",\"strike\":false" });
    s.push_str(",\"color\":"); match &f.color { Some(c) => json_str(s, c), None => s.push_str("null") }
    s.push_str(",\"va\":"); match f.va { Some(x) => { s.push('"'); s.push_str(x); s.push('"'); } None => s.push_str("null") }
    s.push('}');
}
fn opt_str(s: &mut String, v: Option<&'static str>) { match v { Some(x) => { s.push('"'); s.push_str(x); s.push('"'); } None => s.push_str("null") } }   // 文字列があれば JSON の文字列、無ければ null で足す
fn xf_json(s: &mut String, x: &Xf) {   // セルの書式を JSON で足す
    s.push_str("{\"font\":"); font_json(s, &x.font);
    s.push_str(",\"fill\":"); match &x.fill { Some(c) => json_str(s, c), None => s.push_str("null") }
    s.push_str(",\"border\":");
    match &x.border {
        None => s.push_str("null"),
        Some(b) => {
            s.push('{');
            let side = |s: &mut String, k: &str, v: &Option<Border>, first: bool| {
                if !first { s.push(','); }
                s.push('"'); s.push_str(k); s.push_str("\":");
                match v { Some(b) => { s.push_str("{\"style\":\""); s.push_str(b.style); s.push_str("\",\"color\":"); json_str(s, &b.color); s.push('}'); } None => s.push_str("null") }
            };
            side(s, "l", &b[0], true); side(s, "r", &b[1], false); side(s, "t", &b[2], false); side(s, "b", &b[3], false);
            if b[4].is_some() { side(s, "up", &b[4], false); }
            if b[5].is_some() { side(s, "down", &b[5], false); }
            s.push('}');
        }
    }
    s.push_str(",\"align\":");
    match x.align {
        None => s.push_str("null"),
        Some((h, v, wrap, indent, rot, shrink)) => {
            s.push_str("{\"h\":"); opt_str(s, h); s.push_str(",\"v\":"); opt_str(s, v);
            s.push_str(if wrap { ",\"wrap\":true" } else { ",\"wrap\":false" });
            s.push_str(",\"indent\":"); json_num(s, indent); s.push_str(",\"rot\":"); json_num(s, rot);
            s.push_str(if shrink { ",\"shrink\":true}" } else { ",\"shrink\":false}" });
        }
    }
    s.push_str(",\"fmt\":"); json_str(s, &x.fmt);
    s.push('}');
}

// ---- 値 ----
pub(crate) fn days_from_civil(y: f64, m: f64, d: f64) -> f64 {   // 年月日 (月は 0 始まり、はみ出してもよい) を 1970-01-01 からの日数に
    // ECMAScript の MakeDay (月は 0 始まり、はみ出した月は年へ)
    let ym = y + (m / 12.0).floor();
    let mn = m.rem_euclid(12.0);
    let (yy, mm) = if mn < 2.0 { (ym - 1.0, mn + 13.0) } else { (ym, mn + 1.0) };
    // ユリウス日からの日数 (1970-01-01 = 0)
    let era = (yy / 400.0).floor();
    let yoe = yy - era * 400.0;
    let mp = (mm + 9.0) % 12.0;   // 3 月 = 0
    let doy = ((153.0 * mp + 2.0) / 5.0).floor();
    let doe = yoe * 365.0 + (yoe / 4.0).floor() - (yoe / 100.0).floor() + doy;
    era * 146097.0 + doe - 719468.0 + d
}
/// 「2024-04-01T09:30:00.000」を Excel の日付の通し番号に
fn date_serial(s: &[u16], date1904: bool) -> Option<f64> {
    let s = trim(s);
    let dg = |k: usize, n: usize| -> Option<f64> { let x = s.get(k..k + n)?; if x.iter().all(|c| (0x30..=0x39).contains(c)) { Some(x.iter().fold(0.0, |v, &c| v * 10.0 + (c - 0x30) as f64)) } else { None } };
    let (y, mo, d) = (dg(0, 4)?, dg(5, 2)?, dg(8, 2)?);
    if s[4] != 0x2D || s[7] != 0x2D { return None; }
    let y = if y <= 99.0 { 1900.0 + y } else { y };   // Date.UTC は 0〜99 年を 1900 年代にする
    let (mut h, mut mi, mut se, mut ms) = (0.0, 0.0, 0.0, 0.0);
    if s.get(10) == Some(&0x54)
        && let (Some(a), Some(b)) = (dg(11, 2), dg(14, 2))
            && s.get(13) == Some(&0x3A) {
                h = a; mi = b;
                if s.get(16) == Some(&0x3A)
                    && let Some(c) = dg(17, 2) {
                        se = c;
                        if s.get(19) == Some(&0x2E) {
                            let mut k = 20;
                            while s.get(k).is_some_and(|c| (0x30..=0x39).contains(c)) { k += 1; }
                            if k > 20 {
                                let frac: String = std::iter::once("0.".to_string()).chain(s[20..k].iter().map(|&c| ((c as u8) as char).to_string())).collect();
                                ms = js_round(frac.parse::<f64>().unwrap_or(0.0) * 1000.0);
                            }
                        }
                    }
            }
    let day = |y: f64, mo: f64, d: f64| days_from_civil(y, mo, d - 1.0 + 1.0) - 1.0;
    let t = (day(y, mo - 1.0, d) * 86400000.0) + h * 3600000.0 + mi * 60000.0 + se * 1000.0 + ms;
    let t0 = day(1899.0, 11.0, 30.0) * 86400000.0;
    let mut v = (t - t0) / 86400000.0;
    if (1.0..61.0).contains(&v) { v -= 1.0; } else if (0.0..1.0).contains(&v) { v %= 1.0; }
    if date1904 { v -= 1462.0; }
    Some(js_round(v * 864e5) / 864e5)
}
fn col_name(c: f64) -> S {   // 列番号 (1 始まり) を A・B・…・AA の列名にする
    let mut out: S = Vec::new();
    let mut n = c;
    while n > 0.0 { let k = (n - 1.0) % 26.0; out.insert(0, ((65.0 + k) as i64).rem_euclid(65536) as u16); n = ((n - 1.0) / 26.0).floor(); }
    out
}
/// String(数) (【変更 0.9911】jsutil.rs の js_num_str を UTF-16 に)
fn js_num_str(x: f64) -> S { u(&crate::base::jsutil::js_num_str(x)) }
/// parseInt(数字の並び, 10)
fn parse_int(s: &[u16]) -> f64 { s.iter().fold(0.0, |v, &c| v * 10.0 + (c - 0x30) as f64) }
/// R1C1 の数式を、見せるための A1 の形に (r・c はそのセルの行・列)
fn formula_text(f: &[u16], r: f64, c: f64, rows: f64, cols: f64) -> S {
    let word = |c: u16| (c < 0x80 && (c as u8).is_ascii_alphanumeric()) || c == 0x5F;
    let digit = |c: u16| (0x30..=0x39).contains(&c);
    let mut out: S = Vec::new();
    let mut i = 0;
    // 引用符の中 ("…") はそのまま
    let mut seg0 = 0;
    let conv = |seg: &[u16], out: &mut S| {
        let mut k = 0;
        let mut last = 0;
        while k < seg.len() {
            // (^|[^A-Za-z0-9_.]) R
            let (pre_ok, rpos) = if k == 0 && seg[0] == 0x52 { (true, 0) } else if !word(seg[k]) && seg[k] != 0x2E && seg.get(k + 1) == Some(&0x52) { (true, k + 1) } else { (false, 0) };
            if !pre_ok { k += 1; continue; }
            // R の後ろ: [-?\d+] か \d+ (長い方から) か無し
            let opts = |p: usize| -> Vec<(usize, Option<(bool, f64)>)> {
                let mut o = Vec::new();
                if seg.get(p) == Some(&0x5B) {
                    let mut q = p + 1;
                    let neg = seg.get(q) == Some(&0x2D);
                    if neg { q += 1; }
                    let d0 = q;
                    while seg.get(q).is_some_and(|&c| digit(c)) { q += 1; }
                    if q > d0 && seg.get(q) == Some(&0x5D) { let n = parse_int(&seg[d0..q]); o.push((q + 1, Some((false, if neg { -n } else { n })))); }
                }
                let mut q = p;
                while seg.get(q).is_some_and(|&c| digit(c)) { q += 1; }
                if q > p { o.push((q, Some((true, parse_int(&seg[p..q]))))); }   // 【変更 0.14101】数字の途中で切った候補は次が数字なので必ず外れる。作らない (長い数字の並びで固まらないように)
                o.push((p, None));
                o
            };
            let mut hit = None;
            'r: for (e1, rr) in opts(rpos + 1) {
                if seg.get(e1) != Some(&0x43) { continue; }
                for (e2, cc) in opts(e1 + 1) {
                    if seg.get(e2).is_some_and(|&c| word(c) || c == 0x28) { continue; }
                    hit = Some((e2, rr, cc));
                    break 'r;
                }
            }
            let Some((end, rr, cc)) = hit else { k += 1; continue; };
            let pick = |x: Option<(bool, f64)>, here: f64| match x { None => (here, false), Some((false, n)) => (here + n, false), Some((true, n)) => (n, true) };
            let (rn, ra) = pick(rr, r);
            let (cn, ca) = pick(cc, c);
            out.extend_from_slice(&seg[last..rpos]);
            if rn < 1.0 || cn < 1.0 || rn > rows || cn > cols { out.extend_from_slice(&seg[rpos..end]); }
            else {
                if ca { out.push(0x24); }
                out.extend(col_name(cn));
                if ra { out.push(0x24); }
                out.extend(js_num_str(rn));
            }
            last = end;
            k = end;
        }
        out.extend_from_slice(&seg[last..]);
    };
    while i < f.len() {
        if f[i] != 0x22 { i += 1; continue; }
        conv(&f[seg0..i], &mut out);
        let a = i;
        i += 1;
        loop {
            match f.get(i) {
                Some(&0x22) if f.get(i + 1) == Some(&0x22) => i += 2,
                Some(&0x22) | None => break,
                Some(_) => i += 1,
            }
        }
        if f.get(i) == Some(&0x22) { i += 1; }
        out.extend_from_slice(&f[a..i]);
        seg0 = i;
    }
    conv(&f[seg0..], &mut out);
    out
}

struct Rich { runs: Vec<(S, usize)>, styled: bool }
/// <Data> の中の書式付きの文字 (<B>・<Font html:Color> など)
fn rich_walk(d: &Doc, el: usize, f: usize, depth: u32, fonts: &mut Vec<Font>, out: &mut Rich, base: &(S, f64)) {
    if depth > 20 { return; }
    for ch in &d.els[el].kids {
        let e = match ch {
            Child::T(t) | Child::C(t) => { push_run(out, t, f); continue; }
            Child::E(e) => *e,
        };
        let k: String = d.els[e].local.iter().map(|&c| match c { 0x131 => 'I', 0x17F => 'S', _ => char::from_u32(c as u32).unwrap_or('\u{FFFD}') }).collect::<String>().to_uppercase();
        let mut g = f;
        let nf = |fonts: &mut Vec<Font>, m: &dyn Fn(&mut Font)| { let mut x = fonts[f].clone(); m(&mut x); fonts.push(x); fonts.len() - 1 };
        match k.as_str() {
            "B" => g = nf(fonts, &|x| x.b = true),
            "I" => g = nf(fonts, &|x| x.i = true),
            "U" => g = nf(fonts, &|x| x.u = Some("single")),
            "S" => g = nf(fonts, &|x| x.strike = true),
            "SUP" => g = nf(fonts, &|x| x.va = Some("superscript")),
            "SUB" => g = nf(fonts, &|x| x.va = Some("subscript")),
            "FONT" => {
                let at = |nm: &str| d.attr(e, &u(&format!("html:{nm}"))).or_else(|| d.attr(e, &u(nm))).or_else(|| d.attr_ns(e, &u(HTML40), &u(nm))).map(|v| v.to_vec());
                let sz = at("Size");
                let cur = fonts[f].clone();
                let name = clean_font(at("Face").as_deref()).or(cur.name.clone());
                let color = hex6(at("Color").as_deref()).or(cur.color.clone());
                let szv = match &sz { Some(s) if !s.is_empty() => num(Some(s), if cur.sz != 0.0 && !cur.sz.is_nan() { cur.sz } else { base.1 }), _ => cur.sz };
                fonts.push(Font { name, color, sz: szv, ..cur });
                g = fonts.len() - 1;
            }
            "BR" => { push_run(out, &[0x0A], f); continue; }
            _ => {}
        }
        if g != f { out.styled = true; }
        rich_walk(d, e, g, depth + 1, fonts, out, base);
    }
}
fn push_run(out: &mut Rich, s: &[u16], f: usize) {   // 書式 f の文字を足す (直前が同じ書式なら続ける)
    if s.is_empty() { return; }
    match out.runs.last_mut() { Some(l) if l.1 == f => l.0.extend_from_slice(s), _ => out.runs.push((s.to_vec(), f)) }
}

struct Lim { rows: f64, cols: f64, cells: f64, links: f64, repeat: f64 }   // 行・列・セル・リンク・繰り返しの数の上限

struct Book<'a> {   // シートを読む作業の状態 (スタイルの要素・重ねた性質・書式の表)
    d: &'a Doc, style_els: HashMap<S, usize>, merged: HashMap<S, Props>, xfs: Vec<Xf>, xf_idx: HashMap<S, usize>, base: (S, f64),
}
impl Book<'_> {
    /// ss:Parent をたどって重ねた性質 (Default が既定)
    fn props_of(&mut self, id: &S) -> Props {
        if let Some(p) = self.merged.get(id) { return p.clone(); }
        // 親の鎖を、覚えた所・無いスタイル・回った所までたどる
        let mut chain: Vec<S> = Vec::new();
        let mut cur = id.clone();
        let mut base = Props::default();
        loop {
            if chain.contains(&cur) { break; }   // 回った: 空 (覚えるが後で上書き)
            if !chain.is_empty() && let Some(p) = self.merged.get(&cur) { base = p.clone(); break; }
            let Some(&st) = self.style_els.get(&cur) else { self.merged.insert(cur.clone(), Props::default()); break };
            chain.push(cur.clone());
            let parent = sa(self.d, Some(st), "Parent").filter(|p| !p.is_empty()).or_else(|| if !eq(&cur, "Default") { Some(u("Default")) } else { None });
            match parent { Some(p) if self.style_els.contains_key(&p) => cur = p, _ => break }
        }
        for id in chain.iter().rev() {
            let st = self.style_els[id];
            let mut out = Props::default();
            let has_parent = { let parent = sa(self.d, Some(st), "Parent").filter(|p| !p.is_empty()).or_else(|| if !eq(id, "Default") { Some(u("Default")) } else { None }); parent.is_some_and(|p| self.style_els.contains_key(&p)) };
            if has_parent { assign(&mut out.font, &base.font); assign(&mut out.align, &base.align); assign(&mut out.border, &base.border); out.fill = base.fill.clone(); out.fmt = base.fmt.clone(); }
            let (f, a, b, fill, fmt) = own_props(self.d, st);
            if let Some(f) = f { assign(&mut out.font, &f); }
            if let Some(a) = a { assign(&mut out.align, &a); }
            if let Some(b) = b { out.border = b; }
            if let Some(fl) = fill { out.fill = Some(fl); }
            if let Some(fm) = fmt.filter(|f| !f.is_empty()) { out.fmt = Some(fm); }
            self.merged.insert(id.clone(), out.clone());
            base = out;
        }
        self.merged.get(id).cloned().unwrap_or_default()
    }
    fn xf_for(&mut self, id: Option<&S>) -> usize {   // スタイル ID に対応する書式の番号を返す (無ければ 0)
        let Some(id) = id.filter(|x| !x.is_empty()) else { return 0 };
        if let Some(&k) = self.xf_idx.get(id) { return k; }
        if !self.style_els.contains_key(id) { self.xf_idx.insert(id.clone(), 0); return 0; }
        let p = self.props_of(id);
        let x = xf_of(&p, &self.base);
        self.xfs.push(x);
        self.xf_idx.insert(id.clone(), self.xfs.len() - 1);
        self.xfs.len() - 1
    }
    fn visible_xf(&self, s: usize) -> bool { self.xfs.get(s).is_some_and(|x| x.fill.is_some() || x.border.is_some() || x.align.is_some_and(|a| a.0 == Some("centerContinuous"))) }   // 書式 s に塗り・罫線・選択範囲内中央があるか

    /// Worksheet の Table (列・行・セル・結合・リンク) を読んでシートの JSON に (幅は pt)
    fn table(&mut self, ws: usize, opt: Option<usize>, date1904: bool, lim: &Lim) -> String {
        let d = self.d;
        let tb = d.kid(Some(ws), "Table");
        let mut s = String::from("{\"showGrid\":");
        s.push_str(if d.kid(opt, "DoNotDisplayGridlines").is_none() { "true" } else { "false" });
        s.push_str(",\"showZeros\":"); s.push_str(if d.kid(opt, "DoNotDisplayZeros").is_none() { "true" } else { "false" });
        s.push_str(",\"defRowHt\":");
        match sa(d, tb, "DefaultRowHeight").filter(|x| !x.is_empty()) { Some(v) => json_num(&mut s, num(Some(&v), 13.5)), None => s.push_str("null") }
        s.push_str(",\"defColWPt\":");
        match sa(d, tb, "DefaultColumnWidth").filter(|x| !x.is_empty()) { Some(v) => json_num(&mut s, num(Some(&v), 48.0)), None => s.push_str("null") }
        s.push_str(",\"freeze\":");
        let knum = |n: &str| -> f64 { match d.kid(opt, n).map(|e| d.text(e)) { Some(v) if !v.is_empty() => num(Some(trim(&v)), 0.0), _ => 0.0 } };
        if d.kid(opt, "FreezePanes").is_some() && (knum("SplitHorizontal") > 0.0 || knum("SplitVertical") > 0.0) {
            s.push_str("{\"rows\":"); json_num(&mut s, knum("SplitHorizontal")); s.push_str(",\"cols\":"); json_num(&mut s, knum("SplitVertical")); s.push('}');
        } else { s.push_str("null"); }
        let Some(tb) = tb else { s.push_str(",\"cols\":[],\"merges\":[],\"links\":[],\"builts\":[],\"rows\":[]}"); return s; };
        let table_style = sa(d, Some(tb), "StyleID");
        // 列
        s.push_str(",\"cols\":[");
        let mut c0 = 0.0;
        let mut col_style: HashMap<u64, S> = HashMap::new();
        let mut first = true;
        for e in d.kids(Some(tb), Some("Column")) {
            let at = num(sa(d, Some(e), "Index").as_deref(), 0.0);
            let min = if at > 0.0 { at } else { c0 + 1.0 };
            let max = jmin(lim.cols, min + jmax(0.0, num(sa(d, Some(e), "Span").as_deref(), 0.0)));
            if min > lim.cols { break; }
            let w = sa(d, Some(e), "Width");
            let st = sa(d, Some(e), "StyleID").filter(|x| !x.is_empty());
            let sx = match &st { Some(x) => self.xf_for(Some(x)), None => 0 };
            if !first { s.push(','); }
            first = false;
            s.push_str("{\"min\":"); json_num(&mut s, min); s.push_str(",\"max\":"); json_num(&mut s, max);
            s.push_str(",\"widthPt\":"); match &w { Some(w) => json_num(&mut s, num(Some(w), 0.0)), None => s.push_str("null") }
            s.push_str(",\"hidden\":"); s.push_str(if on(sa(d, Some(e), "Hidden").as_ref()) { "true" } else { "false" });
            s.push_str(",\"s\":"); json_num(&mut s, sx as f64); s.push('}');
            if let Some(st) = &st { let mut c = min; while c <= jmin(max, 1024.0) { col_style.insert((c + 0.0).to_bits(), st.clone()); c += 1.0; } }
            c0 = max;
        }
        s.push(']');
        // 行
        let mut merges = String::new();
        let mut links = String::new();
        let mut link_keys: std::collections::HashSet<(u64, u64)> = std::collections::HashSet::new();
        let mut builts = String::new();
        let mut n_built = 0usize;
        let mut rows = String::new();
        let mut row_runs = String::new();
        let (mut r0, mut cells) = (0.0f64, 0.0f64);
        for row in d.kids(Some(tb), Some("Row")) {
            let at = num(sa(d, Some(row), "Index").as_deref(), 0.0);
            let r = if at > 0.0 { at } else { r0 + 1.0 };
            if r > lim.rows || cells > lim.cells { break; }
            let span = jmax(0.0, jmin(lim.rows - r, num(sa(d, Some(row), "Span").as_deref(), 0.0)));
            let ht = sa(d, Some(row), "Height").map(|h| num(Some(&h), 0.0));
            let hidden = on(sa(d, Some(row), "Hidden").as_ref());
            let row_style = sa(d, Some(row), "StyleID").filter(|x| !x.is_empty());
            let mut built: Vec<(f64, String)> = Vec::new();
            let mut built_max = 0.0f64;   // 【追加 0.14101】ここまでの列の最大 (これより右の列は探さずに足す)
            let mut cc = 0.0;
            for ce in d.kids(Some(row), Some("Cell")) {
                let ci = num(sa(d, Some(ce), "Index").as_deref(), 0.0);
                let c = if ci > 0.0 { ci } else { cc + 1.0 };
                if c > lim.cols { break; }
                let across = jmax(0.0, num(sa(d, Some(ce), "MergeAcross").as_deref(), 0.0));
                let down = jmax(0.0, num(sa(d, Some(ce), "MergeDown").as_deref(), 0.0));
                cc = c + across;
                let style_id = sa(d, Some(ce), "StyleID").filter(|x| !x.is_empty()).or_else(|| row_style.clone())
                    .or_else(|| col_style.get(&(c + 0.0).to_bits()).cloned()).or_else(|| table_style.clone());
                let sx = self.xf_for(style_id.as_ref());
                let data = d.kid(Some(ce), "Data");
                let ty = sa(d, data, "Type");
                let mut v = String::from("null");
                let mut any = false;
                let mut tt = "n";
                let mut rich: Option<String> = None;
                if let Some(data) = data {
                    let raw = d.text(data);
                    let tr = trim(&raw);
                    let vs = |s: &[u16], v: &mut String| { let mut o = String::new(); json_str(&mut o, s); *v = o; };
                    match ty.as_ref().map(|x| t(x)).as_deref() {
                        Some("Number") => { let n = js_number(tr); if !tr.is_empty() && n.is_finite() { v.clear(); json_num(&mut v, n); any = true; } else { vs(&raw, &mut v); any = !raw.is_empty(); tt = "s"; } }
                        Some("DateTime") => match date_serial(&raw, date1904) { Some(x) => { v.clear(); json_num(&mut v, x); any = true; } None => { vs(&raw, &mut v); any = !raw.is_empty(); tt = "s"; } },
                        Some("Boolean") => { let b = eq(tr, "1") || t(tr).eq_ignore_ascii_case("true") && tr.len() == 4; v = (if b { "true" } else { "false" }).into(); any = true; tt = "b"; }
                        Some("Error") => { let x = if tr.is_empty() { u("#N/A") } else { tr.to_vec() }; vs(&x, &mut v); any = true; tt = "e"; }
                        _ => {
                            tt = "s";
                            if d.first_el(data).is_some() {
                                let mut fonts: Vec<Font> = vec![match self.xfs.get(sx) { Some(x) => x.font.clone(), None => font_of(&[], &self.base) }];
                                let mut out = Rich { runs: Vec::new(), styled: false };
                                rich_walk(d, data, 0, 0, &mut fonts, &mut out, &self.base);
                                let text: S = out.runs.iter().flat_map(|x| x.0.iter().copied()).collect();
                                vs(&text, &mut v);
                                any = !text.is_empty();
                                if out.styled {
                                    let mut rs = String::from("[");
                                    for (k, (txt, f)) in out.runs.iter().enumerate() {
                                        if k > 0 { rs.push(','); }
                                        rs.push_str("{\"text\":"); json_str(&mut rs, txt); rs.push_str(",\"font\":"); font_json(&mut rs, &fonts[*f]); rs.push('}');
                                    }
                                    rs.push(']');
                                    rich = Some(rs);
                                }
                            } else { vs(&raw, &mut v); any = !raw.is_empty(); }
                        }
                    }
                }
                if any || across != 0.0 || down != 0.0 || self.visible_xf(sx) {
                    let mut cs = String::from("{\"v\":");
                    cs.push_str(&v);
                    cs.push_str(",\"t\":\""); cs.push_str(tt); cs.push_str("\",\"s\":"); json_num(&mut cs, sx as f64);
                    cs.push_str(",\"rich\":"); cs.push_str(rich.as_deref().unwrap_or("null"));
                    if let Some(f) = sa(d, Some(ce), "Formula").filter(|x| !x.is_empty()) { cs.push_str(",\"f\":"); json_str(&mut cs, &formula_text(&f, r, c, lim.rows, lim.cols)); }
                    cs.push('}');
                    match if built_max < c { None } else { built.iter_mut().find(|x| x.0 == c) } { Some(x) => x.1 = cs, None => built.push((c, cs)) }
                    built_max = built_max.max(c);
                    cells += 1.0;
                }
                if across != 0.0 || down != 0.0 {
                    if !merges.is_empty() { merges.push(','); }
                    merges.push('['); json_num(&mut merges, r); merges.push(','); json_num(&mut merges, c); merges.push(',');
                    json_num(&mut merges, jmin(lim.rows, r + down)); merges.push(','); json_num(&mut merges, jmin(lim.cols, c + across)); merges.push(']');
                }
                if let Some(h) = sa(d, Some(ce), "HRef").filter(|x| !x.is_empty()) {
                    let h = trim(&h);
                    let lower: String = t(&h[..h.len().min(7)]).to_ascii_lowercase();
                    if (lower.starts_with("http:") || lower.starts_with("https:") || lower.starts_with("mailto:")) && (link_keys.len() as f64) < lim.links {
                        if !links.is_empty() { links.push(','); }
                        links.push('['); json_num(&mut links, r); links.push(','); json_num(&mut links, c); links.push(','); json_str(&mut links, h); links.push(']');
                        link_keys.insert((r.to_bits(), c.to_bits()));   // 同じ位置は Map が上書きするので数えない
                    }
                }
            }
            // セルの無い行の繰り返し (ss:Span) は 1,024 行まで並べ、残りは 1 つの続いた行 (rowRuns) にする
            let custom = ht.is_some() || hidden;
            let bi = n_built;
            if !builts.is_empty() { builts.push(','); }
            builts.push('[');
            for (k, (c, cs)) in built.iter().enumerate() { if k > 0 { builts.push(','); } builts.push('['); json_num(&mut builts, *c); builts.push(','); builts.push_str(cs); builts.push(']'); }
            builts.push(']');
            n_built += 1;
            let mut i = 0.0;
            while i <= span {
                if !built.is_empty() || (custom && i < lim.repeat) {
                    let rs = row_style.as_ref().map(|x| self.xf_for(Some(x)));
                    if !rows.is_empty() { rows.push(','); }
                    rows.push('['); json_num(&mut rows, r + i); rows.push(',');
                    match ht { Some(h) => json_num(&mut rows, h), None => rows.push_str("null") }
                    rows.push_str(if hidden { ",true," } else { ",false," });
                    match rs { Some(x) => json_num(&mut rows, x as f64), None => rows.push_str("null") }
                    rows.push(','); json_num(&mut rows, bi as f64); rows.push_str(if i == 0.0 { ",0]" } else { ",1]" });
                } else {
                    if custom {
                        if !row_runs.is_empty() { row_runs.push(','); }
                        row_runs.push_str("{\"r1\":"); json_num(&mut row_runs, r + i); row_runs.push_str(",\"r2\":"); json_num(&mut row_runs, r + span);
                        row_runs.push_str(",\"ht\":"); match ht { Some(h) => json_num(&mut row_runs, h), None => row_runs.push_str("null") }
                        row_runs.push_str(if hidden { ",\"hidden\":true}" } else { ",\"hidden\":false}" });
                    }
                    break;
                }
                if i > 0.0 { cells += built.len() as f64; }
                if cells > lim.cells { break; }
                i += 1.0;
            }
            r0 = r + span;
        }
        s.push_str(",\"merges\":["); s.push_str(&merges);
        s.push_str("],\"links\":["); s.push_str(&links);
        s.push_str("],\"builts\":["); s.push_str(&builts);
        s.push_str("],\"rows\":["); s.push_str(&rows); s.push(']');
        if !row_runs.is_empty() { s.push_str(",\"rowRuns\":["); s.push_str(&row_runs); s.push(']'); }
        s.push('}');
        s
    }
}

/// XML スプレッドシート 2003 (UTF-16 の ptr・len 単位) を読む。lim = [行の上限, 列の上限, セルの上限, リンクの上限, 空の行を並べる上限]。
/// 戻り値 0 = 読めた、-1 = XML として読めない (根が無い)、-2 = 根が Workbook でない、-3 = シートが無い。
/// OUT_F64 = [XML が途中で壊れていたか, ブックの JSON の位置, 長さ, シートの数, (シートの JSON の位置, 長さ) …]、JSON は RESULT
#[unsafe(no_mangle)]
pub unsafe extern "C" fn xmlss_read(ptr: *const u16, len: usize, lim: *const f64) -> i32 { unsafe {
    let s = if len == 0 { &[][..] } else { std::slice::from_raw_parts(ptr, len) };
    let l = std::slice::from_raw_parts(lim, 5);
    let lim = Lim { rows: l[0], cols: l[1], cells: l[2], links: l[3], repeat: l[4] };
    let d = parse(s);
    let Some(root) = d.root else { return -1 };
    if !eq(&d.els[root].local, "Workbook") { return -2; }
    let root = Some(root);
    // 文書のプロパティ (日時は JS の propDate で読む)
    let dp = d.kid(root, "DocumentProperties");
    let mut props = String::from("{");
    for (k, n) in [("title", "Title"), ("subject", "Subject"), ("creator", "Author"), ("lastModifiedBy", "LastAuthor"), ("created", "Created"), ("modified", "LastSaved")] {
        let Some(e) = d.kid(dp, n) else { continue };
        let v = d.text(e);
        let v = trim(&v);
        if v.is_empty() { continue; }
        if props.len() > 1 { props.push(','); }
        props.push('"'); props.push_str(k); props.push_str("\":"); json_str(&mut props, v);
    }
    props.push('}');
    let ewb = d.kid(root, "ExcelWorkbook");
    let date1904 = d.kid(ewb, "Date1904").is_some();
    let mut style_els = HashMap::new();
    for st in d.kids(d.kid(root, "Styles"), Some("Style")) { if let Some(id) = sa(&d, Some(st), "ID").filter(|x| !x.is_empty()) { style_els.insert(id, st); } }
    let mut bk = Book { d: &d, style_els, merged: HashMap::new(), xfs: Vec::new(), xf_idx: HashMap::new(), base: (Vec::new(), 0.0) };
    let dft = bk.props_of(&u("Default"));
    bk.base = (clean_font(get(&dft.font, "FontName").map(|x| &x[..])).unwrap_or_else(|| u("ＭＳ Ｐゴシック")), num(get(&dft.font, "Size").map(|x| &x[..]), 11.0));
    let x0 = xf_of(&dft, &bk.base);
    bk.xfs.push(x0);
    bk.xf_idx.insert(u("Default"), 0);
    // シート
    let act_el = d.kid(ewb, "ActiveSheet");
    let mut active = jmax(0.0, match act_el { Some(e) => num(Some(&d.text(e)), 0.0), None => 0.0 });
    let ws_els = d.kids(root, Some("Worksheet"));
    if ws_els.is_empty() { return -3; }
    let mut sheets = String::from("[");
    let mut states = Vec::new();
    let mut bodies = Vec::new();
    for (i, &ws) in ws_els.iter().enumerate() {
        let opt = d.kid(Some(ws), "WorksheetOptions");
        let vis = d.kid(opt, "Visible").map_or_default(|e| trim(&d.text(e)).to_vec());
        if act_el.is_none() && d.kid(opt, "Selected").is_some() { active = i as f64; }
        let name = sa(&d, Some(ws), "Name").filter(|x| !x.is_empty()).unwrap_or_else(|| u(&format!("Sheet{}", i + 1)));
        let state = if eq(&vis, "SheetHidden") { "hidden" } else if eq(&vis, "SheetVeryHidden") { "veryHidden" } else { "visible" };
        states.push(state);
        if i > 0 { sheets.push(','); }
        sheets.push_str("{\"name\":"); json_str(&mut sheets, &name); sheets.push_str(",\"state\":\""); sheets.push_str(state); sheets.push_str("\"}");
        bodies.push(bk.table(ws, opt, date1904, &lim));
    }
    sheets.push(']');
    let ok = active.fract() == 0.0 && (active as usize) < states.len() && states[active as usize] == "visible";
    if !ok { active = states.iter().position(|s| *s == "visible").map_or(0.0, |k| k as f64); }
    let mut book = String::from("{\"props\":");
    book.push_str(&props);
    book.push_str(if date1904 { ",\"date1904\":true" } else { ",\"date1904\":false" });
    book.push_str(",\"active\":"); json_num(&mut book, active);
    book.push_str(",\"sheets\":"); book.push_str(&sheets);
    book.push_str(",\"defaultFont\":{\"name\":"); json_str(&mut book, &bk.base.0); book.push_str(",\"sz\":"); json_num(&mut book, bk.base.1);
    book.push_str("},\"xfs\":[");
    for (k, x) in bk.xfs.iter().enumerate() { if k > 0 { book.push(','); } xf_json(&mut book, x); }
    book.push_str("]}");
    let mut blob = Vec::new();
    let mut out = vec![if d.broken { 1.0 } else { 0.0 }];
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
