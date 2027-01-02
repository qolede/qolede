//! 【追加 0.9914】Excel ブック (xlsx・xlsm) の全体の読み (src/office-core/xlsx.ts の readXlsx・readXlsxStyles・readRichText・xlFont から移した。
//! 0.9913 までの TypeScript は tests/unit/ref/xlsx-ts.ts)。workbook.xml (シートの一覧・日付の基準・開くシート)・書式 (styles.xml の
//! 書体・塗り・罫線・揃え・表示形式)・共有文字列 (書式付き文字)・テーマを読み、JSON で返す。ZIP から部品を出すのと、シートの中身の
//! 読みは JS が入口 (シートの中身は、このファイルの後ろの xlsx_sheet。0.9915 で移した)。

use crate::office::ooxml::package::{all, first, index, kid, kids, oa, onum, rel_get, rel_id, rels_of, root_ok, slice, theme_json, theme_of, xl_color, mix_hex, Theme, S};
use crate::set_result;
use crate::base::xml::{eq, json_num, json_str, parse, u, Doc};
use crate::office::ooxml::xmlss::{hex6, num};

/// 書体 (XlFont)
struct Font { name: Option<S>, sz: Option<f64>, b: bool, i: bool, u: Option<S>, strike: bool, color: Option<S>, va: Option<&'static str> }
fn on_off(d: &Doc, e: usize) -> bool {   // val 属性が入か (無ければ入)
    let v = oa(d, Some(e), "val");
    !v.is_some_and(|v| eq(v, "0") || eq(v, "false") || eq(v, "off") || eq(v, "none"))
}
/// xlsx.ts の xlFont (font・rPr の要素)
fn xl_font(d: &Doc, el: Option<usize>, th: &Theme, ix: Option<&Vec<Option<S>>>) -> Font {
    let mut f = Font { name: None, sz: None, b: false, i: false, u: None, strike: false, color: None, va: None };
    for c in kids(d, el, None) {
        let l = &d.els[c].local;
        if eq(l, "name") || eq(l, "rFont") { f.name = oa(d, Some(c), "val").map(|x| x.to_vec()); }
        else if eq(l, "sz") { f.sz = onum(oa(d, Some(c), "val")); }
        else if eq(l, "b") { f.b = on_off(d, c); }
        else if eq(l, "i") { f.i = on_off(d, c); }
        else if eq(l, "strike") { f.strike = on_off(d, c); }
        else if eq(l, "u") {
            let v = oa(d, Some(c), "val").filter(|x| !x.is_empty()).map_or_else(|| u("single"), |x| x.to_vec());
            f.u = if eq(&v, "none") { None } else { Some(v) };
        }
        else if eq(l, "color") { f.color = xl_color(d, Some(c), Some(th), ix); }
        else if eq(l, "vertAlign") {
            let v = oa(d, Some(c), "val");
            f.va = if v.is_some_and(|v| eq(v, "superscript")) { Some("superscript") } else if v.is_some_and(|v| eq(v, "subscript")) { Some("subscript") } else { None };
        }
    }
    f
}
fn opt(s: &mut String, v: &Option<S>) { match v { Some(v) => json_str(s, v), None => s.push_str("null") } }   // 文字か null を JSON で足す
fn font_json(s: &mut String, f: &Font) {   // フォントを JSON で足す
    s.push_str("{\"name\":"); opt(s, &f.name);
    s.push_str(",\"sz\":"); match f.sz { Some(v) => json_num(s, v), None => s.push_str("null") }
    s.push_str(if f.b { ",\"b\":true" } else { ",\"b\":false" });
    s.push_str(if f.i { ",\"i\":true" } else { ",\"i\":false" });
    s.push_str(",\"u\":"); opt(s, &f.u);
    s.push_str(if f.strike { ",\"strike\":true" } else { ",\"strike\":false" });
    s.push_str(",\"color\":"); opt(s, &f.color);
    s.push_str(",\"va\":"); match f.va { Some(v) => { s.push('"'); s.push_str(v); s.push('"'); } None => s.push_str("null") }
    s.push('}');
}
/// _xHHHH_ の逃がし表記を戻す (common/text/ooxml-escape.ts の unescapeX)
pub(crate) fn unescape_x(t: &[u16]) -> S {
    let hx = |c: u16| -> Option<u32> { if c < 0x80 { (c as u8 as char).to_digit(16) } else { None } };
    let mut out = Vec::with_capacity(t.len());
    let mut i = 0;
    while i < t.len() {
        if t[i] == 0x5F && i + 6 < t.len() && t[i + 1] == 0x78 && t[i + 6] == 0x5F
            && let (Some(a), Some(b), Some(c), Some(e)) = (hx(t[i + 2]), hx(t[i + 3]), hx(t[i + 4]), hx(t[i + 5])) {
                out.push((a << 12 | b << 8 | c << 4 | e) as u16);
                i += 7;
                continue;
            }
        out.push(t[i]);
        i += 1;
    }
    out
}

/// Object.prototype の性質の名前 (模様の割合の表を引くと関数・物が出て、色が NaN になる)
const PROTO: [&str; 12] = ["constructor", "__proto__", "toString", "toLocaleString", "valueOf", "hasOwnProperty", "isPrototypeOf",
    "propertyIsEnumerable", "__defineGetter__", "__defineSetter__", "__lookupGetter__", "__lookupSetter__"];

struct Side { style: S, color: S }   // 罫線 1 辺 (線の形と色)
struct Border { l: Option<Side>, r: Option<Side>, t: Option<Side>, b: Option<Side>, up: Option<Side>, down: Option<Side> }   // セルの罫線 (左・右・上・下・右上がり・右下がり)

/// 共有文字列などの文字 (si・is)。書式付きなら区切りに分ける (font は fonts の番号)
fn rich_json(s: &mut String, d: &Doc, si: usize, th: &Theme, ix: Option<&Vec<Option<S>>>, fonts: &mut String, nf: &mut usize) {
    let rs = kids(d, Some(si), Some("r"));
    if rs.is_empty() {
        let t = kid(d, Some(si), "t");
        s.push('['); json_str(s, &t.map_or_default(|t| unescape_x(&d.text(t)))); s.push(']');
        return;
    }
    let mut whole = S::new();
    let mut runs = String::from("[");
    if let Some(t0) = kid(d, Some(si), "t") {
        let x = unescape_x(&d.text(t0));
        runs.push('['); json_str(&mut runs, &x); runs.push_str(",null]");
        whole.extend_from_slice(&x);
    }
    for r in rs {
        let t = kid(d, Some(r), "t");
        let x = t.map_or_default(|t| unescape_x(&d.text(t)));
        if runs.len() > 1 { runs.push(','); }
        runs.push('['); json_str(&mut runs, &x); runs.push(',');
        match kid(d, Some(r), "rPr") {
            Some(fe) => {
                if *nf > 0 { fonts.push(','); }
                font_json(fonts, &xl_font(d, Some(fe), th, ix));
                json_num(&mut runs, *nf as f64);
                *nf += 1;
            }
            None => runs.push_str("null"),
        }
        runs.push(']');
        whole.extend_from_slice(&x);
    }
    runs.push(']');
    s.push('['); json_str(s, &whole); s.push(','); s.push_str(&runs); s.push(']');
}

/// 書式 (styles.xml) の JSON: "indexed":…,"defaultFont":…,"borders":[…],"xfs":[[書体, 塗り, 罫線, 揃え, 表示形式], …]。書体は fonts に足す
fn styles_json(s: &mut String, d: Option<&Doc>, th: &Theme, fonts: &mut String, nf: &mut usize) -> Option<Vec<Option<S>>> {
    let Some(d) = d else {
        s.push_str("\"indexed\":null,\"defaultFont\":{\"name\":\"ＭＳ Ｐゴシック\",\"sz\":11},\"borders\":[],\"xfs\":[null]");
        return None;
    };
    let root = d.root;
    let ic = kid(d, kid(d, root, "colors"), "indexedColors");
    let indexed: Option<Vec<Option<S>>> = ic.map(|ic| kids(d, Some(ic), Some("rgbColor")).into_iter().map(|c| hex6(oa(d, Some(c), "rgb"))).collect());
    let ix = indexed.as_ref();
    s.push_str("\"indexed\":");
    match ix {
        Some(v) => { s.push('['); for (i, c) in v.iter().enumerate() { if i > 0 { s.push(','); } opt(s, c); } s.push(']'); }
        None => s.push_str("null"),
    }
    // 表示形式 (同じ番号は後のもの)
    let mut fmts: Vec<(f64, S)> = Vec::new();
    for nfe in kids(d, kid(d, root, "numFmts"), Some("numFmt")) {
        let id = num(oa(d, Some(nfe), "numFmtId"), 0.0);
        let code = oa(d, Some(nfe), "formatCode").filter(|x| !x.is_empty()).map_or_else(|| u("General"), |x| x.to_vec());
        if let Some(e) = fmts.iter_mut().find(|e| e.0 == id) { e.1 = code; } else { fmts.push((id, code)); }
    }
    let font_els = kids(d, kid(d, root, "fonts"), Some("font"));
    let font0 = *nf;
    let mut f0: Option<Font> = None;
    for (k, f) in font_els.iter().enumerate() {
        let ft = xl_font(d, Some(*f), th, ix);
        if *nf > 0 { fonts.push(','); }
        font_json(fonts, &ft);
        *nf += 1;
        if k == 0 { f0 = Some(ft); }
    }
    s.push_str(",\"defaultFont\":{\"name\":");
    match &f0 {
        Some(f) => {
            match f.name.as_ref().filter(|x| !x.is_empty()) { Some(n) => json_str(s, n), None => s.push_str("\"ＭＳ Ｐゴシック\"") }
            s.push_str(",\"sz\":");
            match f.sz.filter(|&x| x != 0.0) { Some(v) => json_num(s, v), None => s.push_str("11") }
        }
        None => s.push_str("\"ＭＳ Ｐゴシック\",\"sz\":11"),
    }
    s.push('}');
    // 塗り
    let fills: Vec<Option<S>> = kids(d, kid(d, root, "fills"), Some("fill")).into_iter().map(|f| {
        if let Some(pf) = kid(d, Some(f), "patternFill") {
            let pt = oa(d, Some(pf), "patternType");
            let pt = pt.filter(|p| !p.is_empty() && !eq(p, "none"))?;
            let fg = xl_color(d, kid(d, Some(pf), "fgColor"), Some(th), ix);
            let bg = xl_color(d, kid(d, Some(pf), "bgColor"), Some(th), ix);
            if eq(pt, "solid") { return fg.or(bg).filter(|x| !x.is_empty()); }
            // 網掛けの模様は再現しない。前景と背景の中間の色で塗る
            let ratio = if eq(pt, "gray125") { 0.125 } else if eq(pt, "gray0625") { 0.0625 } else if eq(pt, "lightGray") { 0.25 }
                else if eq(pt, "mediumGray") { 0.5 } else if eq(pt, "darkGray") { 0.75 }
                else if PROTO.iter().any(|p| eq(pt, p)) { f64::NAN } else { 0.5 };
            let bg = bg.filter(|x| !x.is_empty()).unwrap_or_else(|| u("#FFFFFF"));
            let fg = fg.filter(|x| !x.is_empty()).unwrap_or_else(|| u("#000000"));
            return Some(mix_hex(&bg, &fg, ratio));
        }
        if let Some(gf) = kid(d, Some(f), "gradientFill") {
            let stop = kids(d, Some(gf), Some("stop")).into_iter().next()?;
            return xl_color(d, kid(d, Some(stop), "color"), Some(th), ix);
        }
        None
    }).collect();
    // 罫線
    let borders: Vec<Border> = kids(d, kid(d, root, "borders"), Some("border")).into_iter().map(|b| {
        let side = |n: &str| -> Option<Side> {
            let e = kid(d, Some(b), n)?;
            let st = oa(d, Some(e), "style").filter(|x| !x.is_empty() && !eq(x, "none"))?;
            Some(Side { style: st.to_vec(), color: xl_color(d, kid(d, Some(e), "color"), Some(th), ix).filter(|x| !x.is_empty()).unwrap_or_else(|| u("#000000")) })
        };
        let on = |n: &str| { let v = oa(d, Some(b), n).map(crate::base::xml::trim); v.is_some_and(|v| eq(v, "1") || eq(v, "true")) };
        let dg = side("diagonal");
        Border {
            l: side("left").or_else(|| side("start")), r: side("right").or_else(|| side("end")), t: side("top"), b: side("bottom"),
            up: if dg.is_some() && on("diagonalUp") { side("diagonal") } else { None },
            down: if dg.is_some() && on("diagonalDown") { side("diagonal") } else { None },
        }
    }).collect();
    s.push_str(",\"borders\":[");
    let side_json = |s: &mut String, k: &str, v: &Option<Side>| {
        s.push('"'); s.push_str(k); s.push_str("\":");
        match v { Some(x) => { s.push_str("{\"style\":"); json_str(s, &x.style); s.push_str(",\"color\":"); json_str(s, &x.color); s.push('}'); } None => s.push_str("null") }
    };
    for (i, b) in borders.iter().enumerate() {
        if i > 0 { s.push(','); }
        s.push('{');
        side_json(s, "l", &b.l); s.push(','); side_json(s, "r", &b.r); s.push(','); side_json(s, "t", &b.t); s.push(','); side_json(s, "b", &b.b);
        if b.up.is_some() { s.push(','); side_json(s, "up", &b.up); }
        if b.down.is_some() { s.push(','); side_json(s, "down", &b.down); }
        s.push('}');
    }
    s.push_str("],\"xfs\":[");
    let xfs = kids(d, kid(d, root, "cellXfs"), Some("xf"));
    if xfs.is_empty() { s.push_str("null"); }
    let xsd = |v: Option<&[u16]>| { let v = v.map(crate::base::xml::trim); v.is_some_and(|v| eq(v, "1") || eq(v, "true")) };
    for (k, xf) in xfs.iter().enumerate() {
        if k > 0 { s.push(','); }
        let at = |n: &str| oa(d, Some(*xf), n);
        s.push('[');
        let fi = num(at("fontId"), 0.0);
        match index(fi, font_els.len()).or(if font_els.is_empty() { None } else { Some(0) }) { Some(i) => json_num(s, (font0 + i) as f64), None => s.push_str("null") }
        s.push(',');
        match index(num(at("fillId"), 0.0), fills.len()).and_then(|i| fills[i].as_ref()).filter(|x| !x.is_empty()) { Some(c) => json_str(s, c), None => s.push_str("null") }
        s.push(',');
        match index(num(at("borderId"), 0.0), borders.len()) { Some(i) => json_num(s, i as f64), None => s.push_str("null") }
        s.push(',');
        match kid(d, Some(*xf), "alignment") {
            Some(al) => {
                let aa = |n: &str| oa(d, Some(al), n);
                s.push_str("{\"h\":"); opt(s, &aa("horizontal").map(|x| x.to_vec()));
                s.push_str(",\"v\":"); opt(s, &aa("vertical").map(|x| x.to_vec()));
                s.push_str(if aa("wrapText").is_some_and(|w| eq(w, "1") || eq(w, "true")) { ",\"wrap\":true" } else { ",\"wrap\":false" });
                s.push_str(",\"indent\":"); json_num(s, num(aa("indent"), 0.0));
                s.push_str(",\"rot\":"); json_num(s, num(aa("textRotation"), 0.0));
                s.push_str(if xsd(aa("shrinkToFit")) { ",\"shrink\":true}" } else { ",\"shrink\":false}" });
            }
            None => s.push_str("null"),
        }
        s.push(',');
        // 表示形式: 自前の形式はその文字、無ければ番号 (組み込みの形式は JS の NumFmt.codeFor が引く)
        let id = num(at("numFmtId"), 0.0);
        match fmts.iter().find(|e| e.0 == id) { Some(e) => json_str(s, &e.1), None => json_num(s, id) }
        s.push(']');
    }
    s.push(']');
    indexed
}

/// Excel ブックの全体を読む。wb = workbook.xml、rels = その関係の XML、part = workbook の部品の名前、theme・sst・styles は部品の XML
/// (has のビット 1 テーマ・2 共有文字列・4 書式・8 関係が立っていなければ部品が無い)。
/// 戻り値 0 = 結果 (JSON) を置いた、-1 = workbook が根から壊れている、-2 = 関係が根から壊れている、-3 = テーマが、-4 = 共有文字列が、-5 = 書式が。
/// JSON: {date1904, active, sheets: [[名前, 状態, 種類, 部品]], theme, fonts: [書体], indexed, defaultFont, borders, xfs, sst: [[文字, 区切り?]]}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn xlsx_book(wp: *const u16, wn: usize, rp: *const u16, rn: usize, pp: *const u16, pn: usize,
    tp: *const u16, tn: usize, sp: *const u16, sn: usize, yp: *const u16, yn: usize, has: u32) -> i32 { unsafe {
    let wb = parse(slice(wp, wn));
    if root_ok(&wb).is_none() { return -1; }
    let rels = if has & 8 != 0 { match rels_of(slice(rp, rn), slice(pp, pn)) { Some(r) => r, None => return -2 } } else { Vec::new() };
    let td = if has & 1 != 0 { let d = parse(slice(tp, tn)); if root_ok(&d).is_none() { return -3; } Some(d) } else { None };
    let th = theme_of(td.as_ref());
    let sd = if has & 2 != 0 { let d = parse(slice(sp, sn)); if root_ok(&d).is_none() { return -4; } Some(d) } else { None };
    let yd = if has & 4 != 0 { let d = parse(slice(yp, yn)); if root_ok(&d).is_none() { return -5; } Some(d) } else { None };
    let mut s = String::from("{");
    let pr = first(&wb, "workbookPr");
    let d1904 = oa(&wb, pr, "date1904").is_some_and(|v| eq(v, "1") || eq(v, "true"));
    s.push_str(if d1904 { "\"date1904\":true" } else { "\"date1904\":false" });
    // シートの一覧
    let mut states: Vec<bool> = Vec::new();
    let mut sheets = String::from("[");
    for (i, sh) in all(&wb, "sheet").into_iter().enumerate() {
        if i > 0 { sheets.push(','); }
        let r = rel_id(&wb, Some(sh), "id").and_then(|id| rel_get(&rels, id));
        let kind = match r { None => "other", Some(r) if eq(&r.ty, "worksheet") => "sheet", Some(r) if eq(&r.ty, "chartsheet") => "chart", _ => "other" };
        let state = oa(&wb, Some(sh), "state").filter(|x| !x.is_empty()).map_or_else(|| u("visible"), |x| x.to_vec());
        states.push(eq(&state, "visible"));
        sheets.push('['); json_str(&mut sheets, oa(&wb, Some(sh), "name").unwrap_or(&[])); sheets.push(',');
        json_str(&mut sheets, &state); sheets.push_str(",\""); sheets.push_str(kind); sheets.push_str("\",");
        match r { Some(r) => json_str(&mut sheets, &r.target), None => sheets.push_str("null") }
        sheets.push(']');
    }
    sheets.push(']');
    let view = first(&wb, "workbookView");
    let a = num(oa(&wb, view, "activeTab"), 0.0);
    let active = if index(a, states.len()).is_some_and(|i| states[i]) { a } else { states.iter().position(|&v| v).unwrap_or(0) as f64 };
    s.push_str(",\"active\":"); json_num(&mut s, active);
    s.push_str(",\"sheets\":"); s.push_str(&sheets);
    s.push_str(",\"theme\":"); theme_json(&mut s, &th);
    // 書式 (書体は fonts にまとめる。共有文字列の書体も後ろに足す)
    let mut fonts = String::new();
    let mut nf = 0usize;
    let mut st = String::new();
    let indexed = styles_json(&mut st, yd.as_ref(), &th, &mut fonts, &mut nf);
    s.push(','); s.push_str(&st);
    // 共有文字列
    s.push_str(",\"sst\":[");
    if let Some(sd) = &sd {
        for (i, si) in kids(sd, sd.root, Some("si")).into_iter().enumerate() {
            if i > 0 { s.push(','); }
            rich_json(&mut s, sd, si, &th, indexed.as_ref(), &mut fonts, &mut nf);
        }
    }
    s.push_str("],\"fonts\":["); s.push_str(&fonts); s.push_str("]}");
    set_result(s.into_bytes());
    0
}}

// ---- シートの中身 (【追加 0.9915】xlsx.ts の readXlsxSheet・splitSheetData・decodeRef・decodeRange から移した) ----
fn jws(c: u16) -> bool { crate::base::xml::js_ws(c) }   // JS の空白文字か
/// xlsx.ts の decodeRef (A1・$B$2 → 行・列。toUpperCase は Unicode の大文字に [ı → I、ﬀ → FF など])
fn decode_ref(s: &[u16]) -> (f64, f64) {
    let up: Vec<u16> = String::from_utf16_lossy(s).to_uppercase().encode_utf16().collect();
    let mut i = 0;
    let mut c = 0.0f64;
    while i < up.len() {
        let ch = up[i];
        if ch == 36 { i += 1; continue; }
        if !(65..=90).contains(&ch) { break; }
        c = c * 26.0 + (ch - 64) as f64;
        i += 1;
    }
    // parseInt(残り.replaceAll('$', ''), 10)
    let rest: Vec<u16> = up[i..].iter().copied().filter(|&x| x != 36).collect();
    let mut k = 0;
    while k < rest.len() && jws(rest[k]) { k += 1; }
    let b: Vec<u8> = rest[k..].iter().take_while(|&&x| x < 0x80).map(|&x| x as u8).collect();
    let r = crate::base::jsnum::js_parse_int(&b);
    (if r.is_finite() { r } else { 0.0 }, c)
}
/// decodeRange → [r1, c1, r2, c2]
fn decode_range(s: &[u16]) -> [f64; 4] {
    let mut it = s.split(|&x| x == 0x3A);
    let a = it.next().unwrap_or(&[]);
    let b = it.next().filter(|b| !b.is_empty()).unwrap_or(a);
    let (pr, pc) = decode_ref(a);
    let (qr, qc) = decode_ref(b);
    [jmin(pr, qr), jmin(pc, qc), jmax(pr, qr), jmax(pc, qc)]
}
use crate::office::ooxml::xmlss::{jmax, jmin};
fn xsd_bool(v: Option<&[u16]>, def: bool) -> bool {   // xsd の真偽 (true・1) を読む (読めなければ既定値 def)
    let t = crate::base::xml::trim(v.unwrap_or(&[]));
    if eq(t, "1") || eq(t, "true") { true } else if eq(t, "0") || eq(t, "false") { false } else { def }
}
fn find(h: &[u16], n: &str, from: usize) -> Option<usize> {   // h の位置 from 以降で n が最初に現れる位置
    let n = u(n);
    if from > h.len() || n.len() > h.len() { return None; }
    // 【変更 0.12244】先頭の 1 字が合う所だけを比べる (結果は同じ)。0.12243 までは 1 字ずつずらして全部を比べていて、
    //   20 万行のシート (6,000 万字) を 4 回なめるのに約 0.7 秒かかった
    let last = h.len() - n.len();
    let Some(&first) = n.first() else { return Some(from) };
    let mut i = from;
    while i <= last {
        i += h[i..=last].iter().position(|&c| c == first)?;
        if h[i..i + n.len()] == n[..] { return Some(i); }
        i += 1;
    }
    None
}

struct Split { shell: S, head: S, tail: S, body: (usize, usize), cuts: Vec<usize> }
/// xlsx.ts の splitSheetData (根の開始タグを写した包みで、行の並びを塊に分ける)。分けられない形なら None
fn split_sheet(t: &[u16], piece: usize) -> Option<Split> {
    let w = &t[..t.len().min(65536)];
    let n = w.len();
    let mut i = 0;
    if i < n && w[i] == 0xFEFF { i += 1; }
    while i < n && jws(w[i]) { i += 1; }
    if i + 1 < n && w[i] == 0x3C && w[i + 1] == 0x3F {
        let gt = (i + 2..n).find(|&j| w[j] == 0x3E)?;
        if gt < i + 3 || w[gt - 1] != 0x3F { return None; }
        i = gt + 1;
        while i < n && jws(w[i]) { i += 1; }
    }
    let wc = |c: u16| c < 0x80 && ((c as u8).is_ascii_alphanumeric() || c == 0x5F);
    if !(i < n && w[i] == 0x3C) { return None; }
    i += 1;
    if !(i < n && (w[i] < 0x80 && ((w[i] as u8).is_ascii_alphabetic() || w[i] == 0x5F))) { return None; }
    let n0 = i;
    while i < n && (wc(w[i]) || w[i] == 0x2E || w[i] == 0x2D) { i += 1; }
    let name = &w[n0..i];
    let a0 = i;
    let mut a1 = i;
    loop {
        let mut j = a1;
        let s0 = j;
        while j < n && jws(w[j]) { j += 1; }
        if j == s0 { break; }
        let m0 = j;
        while j < n && (wc(w[j]) || matches!(w[j], 0x3A | 0x2E | 0x2D)) { j += 1; }
        if j == m0 { break; }
        while j < n && jws(w[j]) { j += 1; }
        if !(j < n && w[j] == 0x3D) { break; }
        j += 1;
        while j < n && jws(w[j]) { j += 1; }
        if !(j < n && (w[j] == 0x22 || w[j] == 0x27)) { break; }
        let q = w[j];
        j += 1;
        while j < n && w[j] != q && w[j] != 0x3C { j += 1; }
        if !(j < n && w[j] == q) { break; }
        a1 = j + 1;
    }
    let mut j = a1;
    while j < n && jws(w[j]) { j += 1; }
    if !(j < n && w[j] == 0x3E) { return None; }
    // <sheetData\s*>
    let mut from = 0;
    let (open, body_start) = loop {
        let p = find(t, "<sheetData", from)?;
        let mut k = p + 10;
        while k < t.len() && jws(t[k]) { k += 1; }
        if k < t.len() && t[k] == 0x3E { break (p, k + 1); }
        from = p + 1;
    };
    let body_end = find(t, "</sheetData>", body_start)?;
    let body = &t[body_start..body_end];
    {   // 【変更 0.12244】行の並びの中の「<!」「<?」「<sheetData」は、「<」を 1 度なめて見る (0.12243 までは 3 回なめた。結果は同じ)
        let sd = u("sheetData");
        let mut i = 0;
        while let Some(k) = body[i..].iter().position(|&c| c == 0x3C) {
            let p = i + k;
            if matches!(body.get(p + 1), Some(&0x21) | Some(&0x3F)) || body[p + 1..].starts_with(&sd) { return None; }
            i = p + 1;
        }
        if find(t, "<sheetData", body_end).is_some() { return None; }
    }
    let mut head = u("<");
    head.extend_from_slice(name); head.extend_from_slice(&w[a0..a1]); head.extend(u("><sheetData>"));
    let mut tail = u("</sheetData></"); tail.extend_from_slice(name); tail.push(0x3E);
    let mut cuts = vec![0usize];
    let mut pos = 0;
    while pos < body.len() {
        let cut = match find(body, "</row>", pos + piece.max(1)) { Some(c) => c + 6, None => body.len() };
        cuts.push(cut);
        pos = cut;
    }
    let mut shell = t[..open].to_vec();
    shell.extend(u("<sheetData/>"));
    shell.extend_from_slice(&t[body_end + 12..]);
    Some(Split { shell, head, tail, body: (body_start, body_end), cuts })
}

/// 表示の模型へのセルの種類 (JS が値を決める)
const K_NUM: f64 = 0.0;   // a = 数 (NaN は null)
const K_SST: f64 = 1.0;   // a = 共有文字列の番号
const K_TEXT: f64 = 2.0;  // a・b = 文字の位置と長さ、c = 区切りの数 (-1 は区切りなし)。続けて区切りごとに [位置, 長さ, 書体 (-1 は null)]
const K_BOOL: f64 = 3.0;  // a = 1・0・NaN (null)
const K_ERR: f64 = 4.0;   // a・b = 文字 (a = -1 は null)
const K_DATE: f64 = 5.0;  // a・b = 文字 (a = -1 は null。日付は JS の Date.parse で読む)
const K_NULLS: f64 = 6.0; // 文字の種類で値なし (<is> の無い inlineStr)

struct Rows<'a> { th: &'a Theme, ix: Option<&'a Vec<Option<S>>>, r_auto: f64, out: Vec<f64>, fonts: String, nf: usize }   // 行とセルを数の並びにする作業 (テーマ・色の表・行の高さの既定・書体の並び)
impl Rows<'_> {
    fn text(&self, t: &[u16]) -> (f64, f64) { crate::text_push_u16(t) }   // 文字を文字の置き場へ入れて (位置, 長さ) を返す
    fn read(&mut self, d: &Doc, data: Option<usize>) {   // シートデータ data の行を読む
        for row in kids(d, data, Some("row")) {
            let r = num(oa(d, Some(row), "r"), self.r_auto + 1.0);
            self.r_auto = r;
            let ht = onum(oa(d, Some(row), "ht")).unwrap_or(f64::NAN);
            let hidden = xsd_bool(oa(d, Some(row), "hidden"), false);
            let s = if xsd_bool(oa(d, Some(row), "customFormat"), false) { num(oa(d, Some(row), "s"), 0.0) } else { f64::NAN };
            let at = self.out.len();
            self.out.extend_from_slice(&[r, ht, if hidden { 1.0 } else { 0.0 }, s, 0.0]);
            let mut n = 0.0;
            let mut c_auto = 0.0;
            for ce in kids(d, Some(row), Some("c")) {
                let rf = d.attr(ce, &u("r")).filter(|x| !x.is_empty());
                let col = match rf { Some(x) => decode_ref(x).1, None => c_auto + 1.0 };
                c_auto = col;
                let ve = kid(d, Some(ce), "v");
                let is = kid(d, Some(ce), "is");
                let t = d.attr(ce, &u("t")).filter(|x| !x.is_empty()).map_or_else(|| u("n"), |x| x.to_vec());
                let cs = num(d.attr(ce, &u("s")), 0.0);
                let vt = ve.map(|v| d.text(v));
                let mut rec = [col, K_NUM, cs, f64::NAN, 0.0, -1.0];
                let mut runs: Vec<f64> = Vec::new();
                if eq(&t, "s") { rec[1] = K_SST; rec[3] = num(vt.as_deref(), -1.0); }
                else if eq(&t, "inlineStr") {
                    match is {
                        None => rec[1] = K_NULLS,
                        Some(is) => { rec[1] = K_TEXT; let (a, b, c) = self.rich(d, is, &mut runs); rec[3] = a; rec[4] = b; rec[5] = c; }
                    }
                }
                else if eq(&t, "str") { rec[1] = K_TEXT; let (a, b) = self.text(&vt.as_deref().map_or_default(unescape_x)); rec[3] = a; rec[4] = b; }
                else if eq(&t, "b") { rec[1] = K_BOOL; rec[3] = match &vt { Some(v) => { let v = crate::base::xml::trim(v); if eq(v, "1") || eq(v, "true") { 1.0 } else { 0.0 } }, None => f64::NAN }; }
                else if eq(&t, "e") || eq(&t, "d") {
                    rec[1] = if eq(&t, "e") { K_ERR } else { K_DATE };
                    match &vt { Some(v) => { let (a, b) = self.text(v); rec[3] = a; rec[4] = b; } None => rec[3] = -1.0 }
                }
                else { rec[3] = onum(vt.as_deref()).unwrap_or(f64::NAN); }
                self.out.extend_from_slice(&rec);
                self.out.extend_from_slice(&runs);
                n += 1.0;
            }
            self.out[at + 4] = n;
        }
    }
    /// 書式付き文字 (readRichText)
    fn rich(&mut self, d: &Doc, si: usize, runs: &mut Vec<f64>) -> (f64, f64, f64) {
        let rs = kids(d, Some(si), Some("r"));
        if rs.is_empty() {
            let t = kid(d, Some(si), "t").map_or_default(|t| unescape_x(&d.text(t)));
            let (a, b) = self.text(&t);
            return (a, b, -1.0);
        }
        let mut whole = S::new();
        let mut parts: Vec<(S, f64)> = Vec::new();
        if let Some(t0) = kid(d, Some(si), "t") { let x = unescape_x(&d.text(t0)); whole.extend_from_slice(&x); parts.push((x, -1.0)); }
        for r in rs {
            let x = kid(d, Some(r), "t").map_or_default(|t| unescape_x(&d.text(t)));
            let f = match kid(d, Some(r), "rPr") {
                Some(fe) => {
                    if self.nf > 0 { self.fonts.push(','); }
                    font_json(&mut self.fonts, &xl_font(d, Some(fe), self.th, self.ix));
                    self.nf += 1;
                    (self.nf - 1) as f64
                }
                None => -1.0,
            };
            whole.extend_from_slice(&x);
            parts.push((x, f));
        }
        let (a, b) = self.text(&whole);
        for (x, f) in &parts { let (p, l) = self.text(x); runs.extend_from_slice(&[p, l, *f]); }
        (a, b, parts.len() as f64)
    }
}
/// prelude.ts の safeUrl
fn safe_url(s: &[u16]) -> Option<S> {
    let t = crate::base::xml::trim(s);
    let low: String = String::from_utf16_lossy(&t[..t.len().min(7)]).to_ascii_lowercase();
    if low.starts_with("http:") || low.starts_with("https:") || low.starts_with("mailto:") { Some(t.to_vec()) } else { None }
}

/// シート 1 枚を読む (下の xlsx_sheet8 と xlsx_sheet に共通の説明)。big = 1 なら行の並びを塊に分けて読む (0.9914 までの大きなシートの読み方と同じ結果にする)。rels = シートの関係の XML
/// (has_rels = 0 なら無い)、part = シートの部品の名前、ctx = テーマの色 12 個 (",") + "\n" + 色番号の表 (",") か "-" (無い)。
/// lim = [塊の字数, 列の数, 行の数, リンクの数]。戻り値 0 = 結果 (JSON: 表示・列・結合・リンク・図の部品・書体) と OUT_F64 (行とセル)・OUT_TEXT (文字)、
/// -1 = シートが根から壊れている、-2 = 関係が根から壊れている
/// 【追加 0.12244】xlsx_sheet と同じ。シートの XML を UTF-8 のバイトのまま受け取り、ここで文字にする (new TextDecoder('utf-8').decode と同じ字:
/// 頭の BOM は落とし、壊れた所は U+FFFD)。JS の側で文字にしてから 1 字ずつ UTF-16 に写す手間 (6,000 万字で約 0.9 秒) が無くなる
#[unsafe(no_mangle)]
pub unsafe extern "C" fn xlsx_sheet8(bp: *const u8, bn: usize, big: u32, rp: *const u16, rn: usize, has_rels: u32, pp: *const u16, pn: usize, cp: *const u16, cn: usize, lim: *const f64) -> i32 { unsafe {
    let b = if bn == 0 { &[][..] } else { std::slice::from_raw_parts(bp, bn) };
    let t = crate::base::textdec::decode16(encoding_rs::UTF_8, b, false).unwrap_or_default();
    xlsx_sheet(t.as_ptr(), t.len(), big, rp, rn, has_rels, pp, pn, cp, cn, lim)
}}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn xlsx_sheet(tp: *const u16, tn: usize, big: u32, rp: *const u16, rn: usize, has_rels: u32, pp: *const u16, pn: usize, cp: *const u16, cn: usize, lim: *const f64) -> i32 { unsafe {   // シートの XML を UTF-16 の文字で受けて読む (本体)
    let l = std::slice::from_raw_parts(lim, 4);
    let (piece, max_cols, max_rows, max_links) = (l[0] as usize, l[1], l[2], l[3]);
    let text = slice(tp, tn);
    // テーマの色・色番号
    let ctx = slice(cp, cn);
    let mut lines = ctx.split(|&c| c == 0x0A);
    let cols_l = lines.next().unwrap_or(&[]);
    let ix_l = lines.next().unwrap_or(&[]);
    let mut th = Theme { colors: Vec::new(), fonts: [None, None, None, None], line_w: Vec::new() };
    for (k, v) in cols_l.split(|&c| c == 0x2C).enumerate() { if k < 12 && !v.is_empty() { th.colors.push((u(crate::office::ooxml::package::THEME_KEYS[k]), v.to_vec())); } }
    let indexed: Option<Vec<Option<S>>> = if eq(ix_l, "-") { None } else if ix_l.is_empty() { Some(Vec::new()) } else { Some(ix_l.split(|&c| c == 0x2C).map(|v| if v.is_empty() { None } else { Some(v.to_vec()) }).collect()) };
    crate::text_clear();
    let mut rows = Rows { th: &th, ix: indexed.as_ref(), r_auto: 0.0, out: Vec::new(), fonts: String::new(), nf: 0 };
    // 外側 (sheetData の外) と行
    let mut split = if big != 0 { split_sheet(text, piece) } else { None };
    let mut doc = parse(match &split { Some(s) => &s.shell, None => text });
    let Some(mut ws) = root_ok(&doc) else { return -1 };
    if split.is_some() && kid(&doc, Some(ws), "sheetData").is_none() {
        split = None;
        doc = parse(text);
        let Some(w2) = root_ok(&doc) else { return -1 };
        ws = w2;
    }
    if let Some(sp) = &split {
        let body = &text[sp.body.0..sp.body.1];
        let wrap = |a: usize, b: usize| { let mut x = sp.head.clone(); x.extend_from_slice(&body[a..b]); x.extend_from_slice(&sp.tail); x };
        for k in 0..sp.cuts.len() - 1 {
            let pd = parse(&wrap(sp.cuts[k], sp.cuts[k + 1]));
            let data = root_ok(&pd).filter(|_| !pd.broken).and_then(|r| kid(&pd, Some(r), "sheetData"));
            if data.is_some() { rows.read(&pd, data); continue; }
            // 壊れた塊からは、終わりまでを 1 回で読む
            let rd = parse(&wrap(sp.cuts[k], body.len()));
            let Some(rr) = root_ok(&rd) else { return -1 };
            rows.read(&rd, kid(&rd, Some(rr), "sheetData"));
            break;
        }
    } else {
        rows.read(&doc, kid(&doc, Some(ws), "sheetData"));
    }
    let d = &doc;
    let mut s = String::from("{");
    let sv = kid(d, kid(d, Some(ws), "sheetViews"), "sheetView");
    let off = |n: &str| oa(d, sv, n).is_some_and(|v| eq(v, "0") || eq(v, "false"));
    s.push_str(if off("showGridLines") { "\"showGrid\":false" } else { "\"showGrid\":true" });
    s.push_str(if off("showZeros") { ",\"showZeros\":false" } else { ",\"showZeros\":true" });
    s.push_str(",\"freeze\":");
    let pane = kid(d, sv, "pane");
    if pane.is_some() && oa(d, pane, "state").is_some_and(|v| v.windows(6).any(|w| eq(w, "frozen"))) {
        s.push_str("{\"rows\":"); json_num(&mut s, num(oa(d, pane, "ySplit"), 0.0)); s.push_str(",\"cols\":"); json_num(&mut s, num(oa(d, pane, "xSplit"), 0.0)); s.push('}');
    } else { s.push_str("null"); }
    let fp = kid(d, Some(ws), "sheetFormatPr");
    let on_or_null = |s: &mut String, v: Option<f64>| match v { Some(x) => json_num(s, x), None => s.push_str("null") };
    s.push_str(",\"defRowHt\":"); on_or_null(&mut s, fp.and_then(|_| onum(oa(d, fp, "defaultRowHeight"))));
    s.push_str(",\"defColW\":"); on_or_null(&mut s, fp.and_then(|_| onum(oa(d, fp, "defaultColWidth"))));
    s.push_str(",\"baseColW\":"); json_num(&mut s, if fp.is_some() { num(oa(d, fp, "baseColWidth"), 8.0) } else { 8.0 });
    s.push_str(if fp.is_some() && xsd_bool(oa(d, fp, "zeroHeight"), false) { ",\"zeroHeight\":true" } else { ",\"zeroHeight\":false" });
    s.push_str(",\"cols\":[");
    for (k, c) in kids(d, kid(d, Some(ws), "cols"), Some("col")).into_iter().enumerate() {
        if k > 0 { s.push(','); }
        s.push_str("{\"min\":"); json_num(&mut s, num(oa(d, Some(c), "min"), 1.0));
        s.push_str(",\"max\":"); json_num(&mut s, jmin(max_cols, num(oa(d, Some(c), "max"), 1.0)));
        s.push_str(",\"width\":"); on_or_null(&mut s, onum(oa(d, Some(c), "width")));
        s.push_str(if xsd_bool(oa(d, Some(c), "hidden"), false) { ",\"hidden\":true" } else { ",\"hidden\":false" });
        s.push_str(",\"s\":"); json_num(&mut s, num(oa(d, Some(c), "s").filter(|x| !x.is_empty()).or_else(|| oa(d, Some(c), "style")), 0.0));
        s.push('}');
    }
    s.push_str("],\"merges\":[");
    let mut first_m = true;
    for m in kids(d, kid(d, Some(ws), "mergeCells"), Some("mergeCell")) {
        let Some(rf) = oa(d, Some(m), "ref").filter(|x| !x.is_empty()) else { continue };
        let g = decode_range(rf);
        if !(g[0] > 0.0 && g[1] > 0.0) { continue; }
        if !first_m { s.push(','); }
        first_m = false;
        s.push('['); for (k, v) in g.iter().enumerate() { if k > 0 { s.push(','); } json_num(&mut s, *v); } s.push(']');
    }
    s.push(']');
    // 関係 (リンク・図)
    let rels = if has_rels != 0 { match crate::office::ooxml::package::rels_of(slice(rp, rn), slice(pp, pn)) { Some(r) => r, None => return -2 } } else { Vec::new() };
    let mut keys: Vec<(f64, f64)> = Vec::new();
    let mut vals: Vec<usize> = Vec::new();
    let mut urls: Vec<S> = Vec::new();
    let mut at: std::collections::HashMap<(u64, u64), usize> = std::collections::HashMap::new();
    let mut ranges = String::new();
    let mut rel_of = std::collections::HashMap::new();   // 【変更】番号 → 関係 (リンク 1 件ごとに表を探すと件数の 2 乗)
    for r in &rels { rel_of.entry(&r.id[..]).or_insert(r); }
    for hl in kids(d, kid(d, Some(ws), "hyperlinks"), Some("hyperlink")) {
        let id = rel_id(d, Some(hl), "id").filter(|x| !x.is_empty());
        let rf = oa(d, Some(hl), "ref");
        let rr = id.and_then(|id| rel_of.get(id).copied());
        let loc = oa(d, Some(hl), "location").filter(|x| !x.is_empty());
        let ext = rr.filter(|r| r.ext).and_then(|r| safe_url(&r.target));
        let url: Option<S> = match ext {
            Some(e) => Some(match loc { Some(l) if !e.contains(&0x23) => { let mut x = e.clone(); x.push(0x23); x.extend_from_slice(l); x } _ => e }),
            None => if id.is_none() { loc.map(|l| { let mut x = vec![0x23]; x.extend_from_slice(l); x }) } else { None },
        };
        let (Some(url), Some(rf)) = (url.filter(|x| !x.is_empty()), rf.filter(|x| !x.is_empty())) else { continue };
        let g = decode_range(rf);
        if keys.len() as f64 > max_links { break; }
        let in_sheet = |r: f64, c: f64| r.fract() == 0.0 && c.fract() == 0.0 && r >= 1.0 && c >= 1.0 && r <= max_rows && c <= max_cols;
        if !in_sheet(g[0], g[1]) { continue; }
        let r2 = jmin(g[2], max_rows);
        let c2 = jmin(g[3], max_cols);
        urls.push(url);
        let ui = urls.len() - 1;
        let mut set = |r: f64, c: f64| {
            let k = (r.to_bits(), c.to_bits());
            match at.get(&k) { Some(&p) => vals[p] = ui, None => { at.insert(k, keys.len()); keys.push((r, c)); vals.push(ui); } }
        };
        if (r2 - g[0] + 1.0) * (c2 - g[1] + 1.0) > 1024.0 {
            if !ranges.is_empty() { ranges.push(','); }
            ranges.push('[');
            for v in [g[0], g[1], r2, c2] { json_num(&mut ranges, v); ranges.push(','); }
            json_str(&mut ranges, &urls[ui]); ranges.push(']');
            set(g[0], g[1]);
            continue;
        }
        let mut r = g[0];
        while r <= r2 { let mut c = g[1]; while c <= c2 { set(r, c); c += 1.0; } r += 1.0; }
    }
    s.push_str(",\"urls\":[");
    for (k, x) in urls.iter().enumerate() { if k > 0 { s.push(','); } json_str(&mut s, x); }
    s.push_str("],\"links\":[");
    for (k, (r, c)) in keys.iter().enumerate() { if k > 0 { s.push(','); } json_num(&mut s, *r); s.push(','); json_num(&mut s, *c); s.push(','); json_num(&mut s, vals[k] as f64); }
    s.push_str("],\"linkRanges\":"); if ranges.is_empty() { s.push_str("null"); } else { s.push('['); s.push_str(&ranges); s.push(']'); }
    let dr = kid(d, Some(ws), "drawing");
    let drel = rel_id(d, dr, "id").filter(|x| !x.is_empty()).and_then(|id| rel_get(&rels, id)).filter(|r| !r.ext);
    s.push_str(",\"drawing\":"); match drel { Some(r) => json_str(&mut s, &r.target), None => s.push_str("null") }
    s.push_str(",\"fonts\":["); s.push_str(&rows.fonts); s.push_str("]}");
    crate::OUT_F64 = std::mem::take(&mut rows.out);
    set_result(s.into_bytes());
    0
}}
