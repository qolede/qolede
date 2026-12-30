// 【追加 0.10976】点群の PLY・PCD の見出し (文字の行) を Rust で読む。src/app/formats/points/point-read.ts の readPly・plyFaceCount・readPcd の
// 見出しの読みと確かめ (0.10975 まで。tests/unit/ref/points-10976/point-read.ts に凍結) を写した。
// JS の決まりも同じにしてある: 見出しは TextDecoder('latin1') (= windows-1252) の文字、行は /\r?\n/ で分け、trim と /\s+/ で語に分け、数は Number(語)。
// 直し: PLY の型の名前が Object の持ち物の名前 (constructor・toString など) のとき、前は表に有るとみなして長さが NaN になった。今は「対応していない型」。
//
// 受け渡し: 結果は RESULT の JSON。JS の数で NaN・-0 になりうる所は文字 (Number(文字) で戻す)。
//   ply_head → {err?: [0 FormatError・1 UserError, 文], bodyAt, fmt (null = 無い), fmtErr (2 進でも文字でもないときの文),
//     n, skip: [{n, name, err?: 型の誤りの文, size?: 決まった長さ, props?: [[数の長さ, 数の型の番号, 1 つの長さ] か [長さ]…]}…],
//     idx: [x, y, z, 赤, 緑, 青, 強度], col: [赤・緑・青の 0 そのまま・1 浮動小数点・2 16 ビット], binErr?, rec, fld: [[型の番号, 位置]…]}
//   pcd_head → {err?, bodyAt, data, dataRaw, fields, sizes, types, counts, npts, idx: [x, y, z, rgb, 強度]}
use crate::{bytes, set_result};
use crate::base::jsnum::js_number;
use crate::base::jsutil::{js_num_str, Json};

const CP1252: [u16; 32] = [0x20AC, 0x81, 0x201A, 0x0192, 0x201E, 0x2026, 0x2020, 0x2021, 0x02C6, 0x2030, 0x0160, 0x2039, 0x0152, 0x8D, 0x017D, 0x8F,
    0x90, 0x2018, 0x2019, 0x201C, 0x201D, 0x2022, 0x2013, 0x2014, 0x02DC, 0x2122, 0x0161, 0x203A, 0x0153, 0x9D, 0x017E, 0x0178];
fn ch(c: u8) -> char { char::from_u32(if (0x80..0xA0).contains(&c) { CP1252[(c - 0x80) as usize] as u32 } else { c as u32 }).unwrap_or('\u{FFFD}') }   // 1 バイトを文字にする (0x80〜0x9F は CP1252 の表)
fn text(b: &[u8]) -> String { b.iter().map(|&c| ch(c)).collect() }   // バイトを文字に (0x80〜0x9F は CP1252)
/// JS の \s (windows-1252 の文字で出るもの)
fn ws(c: char) -> bool { matches!(c, '\t' | '\n' | '\u{0B}' | '\u{0C}' | '\r' | ' ' | '\u{A0}' | '\u{FEFF}' | '\u{2028}' | '\u{2029}') }
/// l.trim().split(/\s+/)
fn words(l: &str) -> Vec<&str> {
    let t = l.trim_matches(ws);
    if t.is_empty() { return vec![""]; }
    t.split(ws).filter(|s| !s.is_empty()).collect()
}
/// Number(語) (語は空白を含まない。undefined は NaN)
fn number(w: Option<&&str>) -> f64 { match w { Some(s) => js_number(s.as_bytes()), None => f64::NAN } }
/// String(数) を Number で戻せる文字 (-0 は "-0")
fn ns(v: f64) -> String { if v == 0.0 && v.is_sign_negative() { "-0".into() } else { js_num_str(v) } }
fn safe_int(v: f64) -> bool { v.is_finite() && v.trunc() == v && v.abs() <= 9007199254740991.0 }   // JS で正確に表せる整数か
/// s.split(/\r?\n/)
fn lines(s: &str) -> Vec<&str> { s.split('\n').map(|l| l.strip_suffix('\r').unwrap_or(l)).collect() }
fn opt(j: &mut Json, v: Option<&str>) { match v { Some(s) => { j.str(s); } None => { j.raw("null"); } } }   // 文字列があれば JSON の文字列、無ければ null で足す
fn err(kind: u8, msg: &str) { let mut j = Json::new(); j.raw("{\"err\":[").num(kind as f64).raw(",").str(msg).raw("]}"); set_result(j.s.into_bytes()); }   // 誤りの種類と文を RESULT に置く
/// 型の名前 → (長さ, 型の番号 (points/thin.rs の T と同じ: i8 1・u8 2・i16 3・u16 4・i32 5・u32 6・f32 7・f64 8))
fn ply_type(t: &str) -> Option<(f64, f64)> {
    Some(match t {
        "char" | "int8" => (1.0, 1.0), "uchar" | "uint8" => (1.0, 2.0), "short" | "int16" => (2.0, 3.0), "ushort" | "uint16" => (2.0, 4.0),
        "int" | "int32" => (4.0, 5.0), "uint" | "uint32" => (4.0, 6.0), "float" | "float32" => (4.0, 7.0), "double" | "float64" => (8.0, 8.0),
        _ => return None,
    })
}
/// /(^|\n)end_header[ \t]*(\r?\n|$)/ → (end_header の始め, 合った所の終わり)
fn end_header(t: &[u8]) -> Option<(usize, usize)> {
    let k = b"end_header";
    let mut i = 0;
    while i + k.len() <= t.len() {
        if (i == 0 || t[i - 1] == b'\n') && &t[i..i + k.len()] == k {
            let mut e = i + k.len();
            while e < t.len() && (t[e] == b' ' || t[e] == b'\t') { e += 1; }
            if e == t.len() { return Some((i, e)); }
            if t[e] == b'\n' { return Some((i, e + 1)); }
            if t[e] == b'\r' && e + 1 < t.len() && t[e + 1] == b'\n' { return Some((i, e + 2)); }
            // [ \t]* は戻って短くしても、その後ろは空白か改行でないので合わない
        }
        i += 1;
    }
    None
}
struct Prop { name: Option<String>, ty: Option<String>, list: Option<Option<String>> }   // PLY の項目 1 つ (名前・型・並びなら数の型)
struct Elem { name: Option<String>, n: f64, props: Vec<Prop> }
fn ply_elems(txt: &str) -> (Option<String>, Vec<Elem>) {   // PLY の見出しから、書き方 (format) と要素・項目の並びを読む
    let mut fmt: Option<String> = Some("ascii".into());
    let mut els: Vec<Elem> = Vec::new();
    for l in lines(txt) {
        let t = words(l);
        let g = |i: usize| t.get(i).map(|s| s.to_string());
        match t[0] {
            "format" => fmt = g(1),
            "element" => els.push(Elem { name: g(1), n: number(t.get(2)), props: Vec::new() }),
            "property" if !els.is_empty() => {
                let el = els.last_mut().unwrap();
                if t.get(1) == Some(&"list") { el.props.push(Prop { name: g(4), ty: g(3), list: Some(g(2)) }); }
                else { el.props.push(Prop { name: g(2), ty: g(1), list: None }); }
            }
            _ => {}
        }
    }
    (fmt, els)
}
fn und(s: &Option<String>) -> &str { s.as_deref().unwrap_or("undefined") }   // 文字列があればそれ、無ければ "undefined"

/// readPly の見出し (頭の 64 KB)
/// # Safety
/// data は len バイト
#[unsafe(no_mangle)]
pub unsafe extern "C" fn ply_head(data: *const u8, len: usize) -> u32 { unsafe {
    let b = bytes(data, len);
    let em = end_header(b);
    if !b.starts_with(b"ply") || em.is_none() { err(0, "PLY ファイルではありません"); return 0; }
    let (e, body_at) = em.unwrap();
    let (fmt, els) = ply_elems(&text(&b[..e]));
    let Some(v_at) = els.iter().position(|el| el.name.as_deref() == Some("vertex")) else { err(0, "PLY に頂点の要素がありません"); return 0; };
    for el in &els[..v_at] {
        if !safe_int(el.n) || el.n < 0.0 { err(0, &format!("PLY の要素 {} の数 ({}) が正しくありません", und(&el.name), js_num_str(el.n))); return 0; }
    }
    let v = &els[v_at];
    if !safe_int(v.n) || v.n < 0.0 { err(0, &format!("PLY の頂点の数 ({}) が正しくありません", js_num_str(v.n))); return 0; }
    if v.props.iter().any(|p| p.list.is_some()) { err(1, "頂点にリストの項目がある PLY には対応していません"); return 0; }
    let idx = |names: &[&str]| v.props.iter().position(|p| p.name.as_deref().is_some_and(|n| names.contains(&n))).map_or(-1.0, |i| i as f64);
    let ix = [idx(&["x"]), idx(&["y"]), idx(&["z"]), idx(&["red", "r", "diffuse_red"]), idx(&["green", "g", "diffuse_green"]), idx(&["blue", "b", "diffuse_blue"]),
        idx(&["intensity", "scalar_intensity", "scalar_Intensity"])];
    if ix[0] < 0.0 || ix[1] < 0.0 || ix[2] < 0.0 { err(0, "PLY に x y z がありません"); return 0; }
    let kind = |q: f64| { let t = if q >= 0.0 { und(&v.props[q as usize].ty) } else { "uchar" }; match t { "float" | "float32" | "double" | "float64" => 1.0, "ushort" | "uint16" => 2.0, _ => 0.0 } };
    let mut j = Json::new();
    j.raw("{\"bodyAt\":").num(body_at as f64).raw(",\"fmt\":");
    opt(&mut j, fmt.as_deref());
    let f = fmt.as_deref();
    if f != Some("ascii") && f != Some("binary_little_endian") && f != Some("binary_big_endian") { j.raw(",\"fmtErr\":").str(&format!("PLY の形式 {} には対応していません", und(&fmt))); }
    j.raw(",\"n\":").str(&ns(v.n));
    // 頂点より前の要素 (2 進のとき飛ばす)。型の確かめは要素ごとに、その要素を飛ばす前
    j.raw(",\"skip\":[");
    let mut skip_rows = 0.0;
    for (i, el) in els[..v_at].iter().enumerate() {
        skip_rows += el.n;
        if i > 0 { j.raw(","); }
        j.raw("{\"n\":").num(el.n).raw(",\"name\":").str(und(&el.name));
        let bad = el.props.iter().find(|p| ply_type(und(&p.ty)).is_none() || p.list.as_ref().is_some_and(|l| ply_type(und(l)).is_none()));
        if let Some(p) = bad {
            let msg = match &p.list { Some(l) => format!("PLY の型 {}/{} には対応していません", und(l), und(&p.ty)), None => format!("PLY の型 {} には対応していません", und(&p.ty)) };
            j.raw(",\"err\":").str(&msg);
        } else if !el.props.iter().any(|p| p.list.is_some()) {
            j.raw(",\"size\":").num(el.props.iter().map(|p| ply_type(und(&p.ty)).unwrap().0).sum());
        } else {
            j.raw(",\"props\":[");
            for (k, p) in el.props.iter().enumerate() {
                if k > 0 { j.raw(","); }
                let s = ply_type(und(&p.ty)).unwrap().0;
                match &p.list { Some(l) => { let (cn, cg) = ply_type(und(l)).unwrap(); j.raw("[").num(cn).raw(",").num(cg).raw(",").num(s).raw("]"); } None => { j.raw("[").num(s).raw("]"); } }
            }
            j.raw("]");
        }
        j.raw("}");
    }
    j.raw("],\"skipRows\":").str(&ns(skip_rows));
    j.raw(",\"idx\":[");
    for (k, q) in ix.iter().enumerate() { if k > 0 { j.raw(","); } j.num(*q); }
    j.raw("],\"col\":[").num(kind(ix[3])).raw(",").num(kind(ix[4])).raw(",").num(kind(ix[5])).raw("]");
    // 2 進の記録 (型の誤りは 2 進のときだけ)
    let mut rec = 0.0;
    let mut offs = Vec::new();
    let mut bin_err = None;
    for p in &v.props { offs.push(rec); match ply_type(und(&p.ty)) { Some((s, _)) => rec += s, None => { bin_err = Some(format!("PLY の型 {} には対応していません", und(&p.ty))); break; } } }
    if let Some(m) = bin_err { j.raw(",\"binErr\":").str(&m); } else {
        j.raw(",\"rec\":").num(rec).raw(",\"fld\":[");
        for (k, q) in ix.iter().enumerate() {
            if k > 0 { j.raw(","); }
            if *q < 0.0 { j.raw("null"); } else { let qi = *q as usize; j.raw("[").num(ply_type(und(&v.props[qi].ty)).unwrap().1).raw(",").num(offs[qi]).raw("]"); }
        }
        j.raw("]");
    }
    j.raw("}");
    set_result(j.s.into_bytes());
    0
}}
/// plyFaceCount (面の数。無ければ 0)
/// # Safety
/// data は len バイト
#[unsafe(no_mangle)]
pub unsafe extern "C" fn ply_face_count(data: *const u8, len: usize) -> f64 { unsafe {
    let b = bytes(data, len);
    let Some((e, _)) = end_header(b) else { return 0.0 };
    if !b.starts_with(b"ply") { return 0.0; }
    let txt = text(&b[..e]);
    let (mut n, mut in_face, mut ok) = (0.0, false, false);
    for l in lines(&txt) {
        let t = words(l);
        if t[0] == "element" { if in_face && ok { break; } in_face = t.get(1) == Some(&"face"); n = if in_face { number(t.get(2)) } else { 0.0 }; ok = false; }
        else if in_face && t[0] == "property" && t.get(1) == Some(&"list") && (t.get(4) == Some(&"vertex_indices") || t.get(4) == Some(&"vertex_index")) { ok = true; }
    }
    if in_face && ok && safe_int(n) && n > 0.0 { n } else { 0.0 }
}}

/// /\n[ \t]*DATA[ \t]+(\w+)[ \t]*\r?\n/ (t は頭に \n を足した文字) → (合った始め, 合った終わり, 語の始め, 語の終わり)
fn pcd_data(t: &[u8]) -> Option<(usize, usize, usize, usize)> {
    let w = |c: u8| c.is_ascii_alphanumeric() || c == b'_';
    for i in 0..t.len() {
        if t[i] != b'\n' { continue; }
        let mut p = i + 1;
        while p < t.len() && (t[p] == b' ' || t[p] == b'\t') { p += 1; }
        if !t[p..].starts_with(b"DATA") { continue; }
        p += 4;
        let s0 = p;
        while p < t.len() && (t[p] == b' ' || t[p] == b'\t') { p += 1; }
        if p == s0 { continue; }
        let a = p;
        while p < t.len() && w(t[p]) { p += 1; }
        if p == a { continue; }
        // (\w+) は貪欲。後ろが [ \t]*\r?\n でなければ、語を短くしても後ろは語の字なので合わない
        let wb = p;
        while p < t.len() && (t[p] == b' ' || t[p] == b'\t') { p += 1; }
        if p < t.len() && t[p] == b'\r' { p += 1; }
        if p < t.len() && t[p] == b'\n' { return Some((i, p + 1, a, wb)); }
    }
    None
}
/// readPcd の見出し (頭の 16 KB)
/// # Safety
/// data は len バイト
#[unsafe(no_mangle)]
pub unsafe extern "C" fn pcd_head(data: *const u8, len: usize) -> u32 { unsafe {
    let b = bytes(data, len);
    let mut t = Vec::with_capacity(b.len() + 1);
    t.push(b'\n');
    t.extend_from_slice(b);
    let Some((mi, me, wa, wb)) = pcd_data(&t) else { err(0, "PCD ファイルではありません"); return 0; };
    let body_at = me - 1;
    let head = text(&t[..mi + 1]);
    let mut h: Vec<(String, Vec<String>)> = Vec::new();
    for l in lines(&head) {
        let w = words(l);
        if !w[0].is_empty() && !w[0].starts_with('#') {
            let k = w[0].to_uppercase();
            let v: Vec<String> = w[1..].iter().map(|s| s.to_string()).collect();
            match h.iter_mut().find(|e| e.0 == k) { Some(e) => e.1 = v, None => h.push((k, v)) }
        }
    }
    let get = |k: &str| h.iter().find(|e| e.0 == k).map(|e| e.1.clone());
    let fields = get("FIELDS").unwrap_or_default();
    let sizes: Vec<f64> = get("SIZE").unwrap_or_default().iter().map(|s| js_number(s.as_bytes())).collect();
    let types = get("TYPE").unwrap_or_default();
    let counts: Vec<f64> = match get("COUNT") { Some(c) => c.iter().map(|s| js_number(s.as_bytes())).collect(), None => fields.iter().map(|_| 1.0).collect() };
    let first = |k: &str, d: Option<&str>| -> f64 { match get(k) { Some(v) => v.first().map_or(f64::NAN, |s| js_number(s.as_bytes())), None => d.map_or(f64::NAN, |s| js_number(s.as_bytes())) } };
    let p = first("POINTS", None);
    let npts = if p != 0.0 && !p.is_nan() { p } else { first("WIDTH", Some("0")) * first("HEIGHT", Some("1")) };
    let raw = text(&t[wa..wb]);
    let fi = |n: &str| fields.iter().position(|f| f == n).map_or(-1.0, |i| i as f64);
    let (ix, iy, iz) = (fi("x"), fi("y"), fi("z"));
    if ix < 0.0 || iy < 0.0 || iz < 0.0 { err(0, "PCD に x y z がありません"); return 0; }
    let irgb = if fi("rgb") >= 0.0 { fi("rgb") } else { fi("rgba") };
    let iint = fi("intensity");
    let mut j = Json::new();
    j.raw("{\"bodyAt\":").num(body_at as f64).raw(",\"data\":").str(&raw.to_lowercase()).raw(",\"dataRaw\":").str(&raw);
    let strs = |j: &mut Json, k: &str, v: &[String]| { j.raw(",\"").raw(k).raw("\":["); for (i, s) in v.iter().enumerate() { if i > 0 { j.raw(","); } j.str(s); } j.raw("]"); };
    let nums = |j: &mut Json, k: &str, v: &[f64]| { j.raw(",\"").raw(k).raw("\":["); for (i, s) in v.iter().enumerate() { if i > 0 { j.raw(","); } j.str(&ns(*s)); } j.raw("]"); };
    strs(&mut j, "fields", &fields);
    nums(&mut j, "sizes", &sizes);
    strs(&mut j, "types", &types);
    nums(&mut j, "counts", &counts);
    j.raw(",\"npts\":").str(&ns(npts));
    j.raw(",\"idx\":[").num(ix).raw(",").num(iy).raw(",").num(iz).raw(",").num(irgb).raw(",").num(iint).raw("]");
    j.raw("}");
    set_result(j.s.into_bytes());
    0
}}
