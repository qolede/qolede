//! 【追加 0.9914】Excel ブック (xlsx・xlsm) の全体の読み (src/office-core/xlsx.ts の readXlsx・readXlsxStyles・readRichText・xlFont から移した。
//! 0.9913 までの TypeScript は tests/unit/ref/xlsx-ts.ts)。workbook.xml (シートの一覧・日付の基準・開くシート)・書式 (styles.xml の
//! 書体・塗り・罫線・揃え・表示形式)・共有文字列 (書式付き文字)・テーマを読み、JSON で返す。ZIP から部品を出すのと、シートの中身の
//! 読みは JS (シートは次の段で移す)。

use crate::ooxml::{all, first, index, kid, kids, oa, onum, rel_get, rel_id, rels_of, root_ok, slice, theme_json, theme_of, xl_color, mix_hex, Theme, S};
use crate::set_result;
use crate::xml::{eq, json_num, json_str, parse, u, Doc};
use crate::xmlss::{hex6, num};

/// 書体 (XlFont)
struct Font { name: Option<S>, sz: Option<f64>, b: bool, i: bool, u: Option<S>, strike: bool, color: Option<S>, va: Option<&'static str> }
fn on_off(d: &Doc, e: usize) -> bool {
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
            let v = oa(d, Some(c), "val").filter(|x| !x.is_empty()).map(|x| x.to_vec()).unwrap_or_else(|| u("single"));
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
fn opt(s: &mut String, v: &Option<S>) { match v { Some(v) => json_str(s, v), None => s.push_str("null") } }
fn font_json(s: &mut String, f: &Font) {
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
/// _xHHHH_ の逃がし表記を戻す (common/ooxml-escape.ts の unescapeX)
pub(crate) fn unescape_x(t: &[u16]) -> S {
    let hx = |c: u16| -> Option<u32> { if c < 0x80 { (c as u8 as char).to_digit(16) } else { None } };
    let mut out = Vec::with_capacity(t.len());
    let mut i = 0;
    while i < t.len() {
        if t[i] == 0x5F && i + 6 < t.len() && t[i + 1] == 0x78 && t[i + 6] == 0x5F {
            if let (Some(a), Some(b), Some(c), Some(e)) = (hx(t[i + 2]), hx(t[i + 3]), hx(t[i + 4]), hx(t[i + 5])) {
                out.push((a << 12 | b << 8 | c << 4 | e) as u16);
                i += 7;
                continue;
            }
        }
        out.push(t[i]);
        i += 1;
    }
    out
}

/// Object.prototype の性質の名前 (模様の割合の表を引くと関数・物が出て、色が NaN になる)
const PROTO: [&str; 12] = ["constructor", "__proto__", "toString", "toLocaleString", "valueOf", "hasOwnProperty", "isPrototypeOf",
    "propertyIsEnumerable", "__defineGetter__", "__defineSetter__", "__lookupGetter__", "__lookupSetter__"];

struct Side { style: S, color: S }
struct Border { l: Option<Side>, r: Option<Side>, t: Option<Side>, b: Option<Side>, up: Option<Side>, down: Option<Side> }

/// 共有文字列などの文字 (si・is)。書式付きなら区切りに分ける (font は fonts の番号)
fn rich_json(s: &mut String, d: &Doc, si: usize, th: &Theme, ix: Option<&Vec<Option<S>>>, fonts: &mut String, nf: &mut usize) {
    let rs = kids(d, Some(si), Some("r"));
    if rs.is_empty() {
        let t = kid(d, Some(si), "t");
        s.push('['); json_str(s, &t.map(|t| unescape_x(&d.text(t))).unwrap_or_default()); s.push(']');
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
        let x = t.map(|t| unescape_x(&d.text(t))).unwrap_or_default();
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
        let code = oa(d, Some(nfe), "formatCode").filter(|x| !x.is_empty()).map(|x| x.to_vec()).unwrap_or_else(|| u("General"));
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
        let on = |n: &str| { let v = oa(d, Some(b), n).map(crate::xml::trim); v.is_some_and(|v| eq(v, "1") || eq(v, "true")) };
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
    let xsd = |v: Option<&[u16]>| { let v = v.map(crate::xml::trim); if v.is_some_and(|v| eq(v, "1") || eq(v, "true")) { true } else { false } };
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
#[no_mangle]
pub unsafe extern "C" fn xlsx_book(wp: *const u16, wn: usize, rp: *const u16, rn: usize, pp: *const u16, pn: usize,
    tp: *const u16, tn: usize, sp: *const u16, sn: usize, yp: *const u16, yn: usize, has: u32) -> i32 {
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
        let state = oa(&wb, Some(sh), "state").filter(|x| !x.is_empty()).map(|x| x.to_vec()).unwrap_or_else(|| u("visible"));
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
}
