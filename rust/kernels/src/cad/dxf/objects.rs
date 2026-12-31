// 【追加 0.10860】DXF の OBJECTS の残りと ACDSDATA の読み (0.10859 までは TypeScript: sortents.ts の SortEnts.fromDxf・xclip.ts の XClip.fromDxf・
// geodata.ts の GeoDataReader.fromDxf・dxf.ts の前の DxfReader.parseFileInfo・parseAcds)。並びは cad/dxf/doc.rs が部品の中に持つもの。
// どの組を読むか・数の読み (parseInt・parseFloat)・名前の大文字は前の TypeScript と同じに決める。物を作る所 (BigInt・Point2D・
// 文字の \U+ などの戻し) は JS のまま。【変更 0.11004】境界の多角形 (xclipPolygon) と地理位置を整える所 (GeoDataReader.norm) は DWG と
// 分け合う cad/common/geom.rs で (0.11003 までは JS)。
use crate::cad::dxf::doc::{doc, parse_float, parse_int10, parse_int_auto, st, Doc};
use crate::cad::dxf::tables::num;
use crate::base::jsutil::Json;
use crate::cad::common::geom::{geo_norm, xclip_pick, xclip_polygon};
use std::collections::HashMap;

#[link(wasm_import_module = "env")]
unsafe extern "C" {
    fn js_sin(x: f64) -> f64;   // JS の Math.sin を呼ぶ (wasm の外の部品)
    fn js_cos(x: f64) -> f64;   // JS の Math.cos を呼ぶ (wasm の外の部品)
}
fn tv(d: &Doc, i: usize) -> &str { st(d.tval(i)) }   // i 番目の組の値の文字
/// v.trim().toUpperCase()
fn up(d: &Doc, i: usize) -> String { tv(d, i).to_uppercase() }
/// ハンドルの字を大文字の 16 進にそろえる (16 進でなければ '')。sortents.ts の hex
fn hex(d: &Doc, i: usize) -> String {
    let t = up(d, i);
    if !t.is_empty() && t.len() <= 16 && t.bytes().all(|c| c.is_ascii_digit() || (b'A'..=b'F').contains(&c)) { t } else { String::new() }
}
/// 入れた順を覚える表 (JS の Map。同じ鍵に入れ直しても順は最初のまま)
struct OMap<V> { keys: Vec<String>, m: HashMap<String, V> }
impl<V> OMap<V> {
    fn new() -> Self { OMap { keys: Vec::new(), m: HashMap::new() } }   // 空の表
    fn set(&mut self, k: String, v: V) { if !self.m.contains_key(&k) { self.keys.push(k.clone()); } self.m.insert(k, v); }   // k の値を v にする (初めての k は並びの後ろへ)
    fn get(&self, k: &str) -> Option<&V> { self.m.get(k) }   // k の値 (無ければ None)
}

/// 描く順の表 (前の TS の SortEnts.fromDxf)。[[持ち主, [[図形, 並べ替え], …]], …] (どれも大文字の 16 進。図形の重なりは後の値)
fn sortents(d: &Doc, s: usize, e: usize, j: &mut Json) {
    j.raw("[");
    struct T { owner: String, sort: OMap<String> }   // 描く順の表 1 つ (持ち主のハンドルと、図形 → 並べ替えのハンドル)
    let mut cur: Option<T> = None;
    let (mut sub, mut ent) = (false, String::new());
    let done = |j: &mut Json, cur: &Option<T>| {
        let Some(t) = cur else { return };
        if t.owner.is_empty() || t.sort.keys.is_empty() { return; }
        j.sep().raw("[").str(&t.owner).raw(",[");
        for k in &t.sort.keys { j.sep().raw("[").str(k).raw(",").str(t.sort.get(k).unwrap()).raw("]"); }
        j.raw("]]");
    };
    for i in s..e {
        if d.is(i, 0) {
            done(j, &cur);
            cur = if up(d, i) == "SORTENTSTABLE" { Some(T { owner: String::new(), sort: OMap::new() }) } else { None };
            sub = false; ent.clear();
            continue;
        }
        let Some(t) = cur.as_mut() else { continue };
        if d.is(i, 100) { sub = tv(d, i) == "AcDbSortentsTable"; continue; }
        if !sub { continue; }
        if d.is(i, 330) && t.owner.is_empty() { t.owner = hex(d, i); }
        else if d.is(i, 331) { ent = hex(d, i); }
        else if d.is(i, 5) && !ent.is_empty() { let h = hex(d, i); if !h.is_empty() { t.sort.set(std::mem::take(&mut ent), h); } ent.clear(); }
    }
    done(j, &cur);
    j.raw("]");
}

/// ブロックの切り抜き (前の TS の XClip.fromDxf の読み)。持ち主をたどって挿入が決まり 40 が 24 個以上あり、境界が多角形になる SPATIAL_FILTER ごとに
/// [挿入のハンドル, [ブロックの座標の境界の x, y…], 反転なら 1] (並びは SPATIAL_FILTER の順)。【変更 0.11004】境界の多角形にする所
/// (xclip.ts の xclipPolygon と内側選び) も cad/common/geom.rs で。0.11003 までは [ハンドル, 点, 4×3 の行列, 反転の内側か null] を返した
fn xclip(d: &Doc, s: usize, e: usize, j: &mut Json) {
    struct F { h: String, pts: Vec<(f64, f64)>, f40: Vec<f64> }   // SPATIAL_FILTER 1 つ (ハンドル・境界の点・群コード 40 の値)
    let mut owner: HashMap<String, String> = HashMap::new();
    let mut filters: Vec<F> = Vec::new();
    let mut inv_pts: OMap<Vec<(f64, f64)>> = OMap::new();
    let (mut ty, mut h, mut own) = (String::new(), String::new(), String::new());
    let (mut in_grp, mut sub, mut in_sect) = (false, false, false);
    let mut cur: Option<F> = None;
    let mut px: Option<f64> = None;
    let mut xrec: Option<Vec<(f64, f64)>> = None;
    let flush = |owner: &mut HashMap<String, String>, filters: &mut Vec<F>, inv: &mut OMap<Vec<(f64, f64)>>, h: &str, own: &str, cur: &mut Option<F>, xrec: &mut Option<Vec<(f64, f64)>>| {
        if !h.is_empty() && !own.is_empty() { owner.insert(h.to_string(), own.to_string()); }
        if let Some(mut c) = cur.take() && !h.is_empty() { c.h = h.to_string(); filters.push(c); }
        if let Some(x) = xrec.take() && x.len() >= 2 && !h.is_empty() { inv.set(h.to_string(), x); }
    };
    for i in s..e {
        let v = tv(d, i);
        if d.is(i, 0) {
            flush(&mut owner, &mut filters, &mut inv_pts, &h, &own, &mut cur, &mut xrec);
            ty = v.to_uppercase(); h.clear(); own.clear(); in_grp = false; sub = false; px = None;
            cur = if ty == "SPATIAL_FILTER" { Some(F { h: String::new(), pts: Vec::new(), f40: Vec::new() }) } else { None };
            xrec = None; in_sect = false;
            continue;
        }
        if d.is(i, 5) && h.is_empty() { h = v.to_uppercase(); }
        else if d.is(i, 102) {
            in_grp = v.starts_with('{');
            if ty == "XRECORD" && !in_grp && v != "}" { in_sect = v == "ACAD_INVERTEDCLIP_ROUNDTRIP"; if in_sect { xrec = Some(Vec::new()); } px = None; }
        }
        else if d.is(i, 330) && !in_grp && own.is_empty() { own = v.to_uppercase(); }
        if ty == "XRECORD" && in_sect && let Some(rec) = xrec.as_mut() {
            if d.is(i, 10) { px = Some(parse_float(v.as_bytes())); }
            else if d.is(i, 20) && let Some(x) = px { rec.push((x, parse_float(v.as_bytes()))); px = None; }
            continue;
        }
        let Some(c) = cur.as_mut() else { continue };
        if d.is(i, 100) { sub = v == "AcDbSpatialFilter"; continue; }
        if !sub { continue; }
        if d.is(i, 10) { px = Some(parse_float(v.as_bytes())); }
        else if d.is(i, 20) { if let Some(x) = px { c.pts.push((x, parse_float(v.as_bytes()))); px = None; } }
        else if d.is(i, 40) { c.f40.push(parse_float(v.as_bytes())); }
    }
    flush(&mut owner, &mut filters, &mut inv_pts, &h, &own, &mut cur, &mut xrec);
    // 反転の XRECORD → 拡張辞書 → SPATIAL_FILTER
    let mut inv_of: HashMap<String, &Vec<(f64, f64)>> = HashMap::new();
    for xh in &inv_pts.keys {
        if let Some(dd) = owner.get(xh) && let Some(f) = owner.get(dd) { inv_of.insert(f.clone(), inv_pts.get(xh).unwrap()); }
    }
    j.raw("[");
    for f in &filters {
        let ins = owner.get(&f.h).and_then(|d1| owner.get(d1)).and_then(|d2| owner.get(d2));
        let Some(ins) = ins else { continue };
        if f.f40.len() < 24 { continue; }
        let n = f.f40.len();
        let m = &f.f40[n - 24..n - 12];
        let flat = |p: &[(f64, f64)]| p.iter().flat_map(|q| [q.0, q.1]).collect::<Vec<f64>>();
        let Some(poly) = xclip_polygon(&flat(&f.pts), m) else { continue };
        let ip = inv_of.get(&f.h);
        let poly = match ip { Some(p) => xclip_pick(poly, xclip_polygon(&flat(p), m)), None => poly };
        j.sep().raw("[").str(ins).raw(",[");
        for &v in &poly { j.sep(); num(j, v); }
        j.raw("],").raw(if ip.is_some() { "1" } else { "0" }).raw("]");
    }
    j.raw("]");
}

/// 最初の GEODATA (GeoDataReader.fromDxf の読み)。[版, 種類, 図面の x, y, 座標系の x, y, 尺度, 単位, 北の x, y, 座標系の定義, GeoRSS] か null。
/// 【変更 0.11004】値を整えた後 (norm で使えなければ null)
fn geodata(d: &Doc, s: usize, e: usize, j: &mut Json) {
    let Some(mut i) = (s..e).find(|&i| d.is(i, 0) && up(d, i) == "GEODATA") else { j.raw("null"); return };
    let (mut ver, mut ty) = (2f64, 0f64);
    let (mut design, mut rf, mut north) = ([0f64, 0.0], [0f64, 0.0], [0f64, 1.0]);
    let (mut hs, mut hu) = (0f64, 0f64);
    let (mut cs, mut last, mut rss) = (String::new(), String::new(), String::new());
    let mut sub = false;
    let or = |v: f64, def: f64| if v.is_nan() || v == 0.0 { def } else { v };
    i += 1;
    while i < e && !d.is(i, 0) {
        let raw = d.val(i);
        let c = d.code(i);
        if c == 100.0 { sub = tv(d, i) == "AcDbGeoData"; i += 1; continue; }
        if !sub { i += 1; continue; }
        let n = || parse_float(raw);
        match c as i64 {
            _ if c != c.trunc() => {}
            90 => ver = or(parse_int_auto(raw), 2.0),
            70 => ty = or(parse_int_auto(raw), 0.0),
            10 => design[0] = n(),
            20 => design[1] = n(),
            11 => if ver > 1.0 { rf[0] = n(); },
            21 => if ver > 1.0 { rf[1] = n(); },
            41 => if ver == 1.0 { rf[0] = n(); },
            40 => if ver == 1.0 { rf[1] = n(); } else { hs = n(); },
            46 => if ver == 1.0 { hs = n(); },
            91 => hu = or(parse_int_auto(raw), 0.0),
            12 => if ver > 1.0 { north[0] = n(); },
            22 => if ver > 1.0 { north[1] = n(); },
            52 => if ver == 1.0 { let a = std::f64::consts::PI / 2.0 - n() * std::f64::consts::PI / 180.0; north = unsafe { [js_cos(a), js_sin(a)] }; },
            303 => cs.push_str(st(raw)),
            301 => last = st(raw).to_string(),
            302 => rss = st(raw).to_string(),
            93 => break,
            _ => {}
        }
        i += 1;
    }
    let all = (cs + &last).replace("^J", "\n").replace("^I", "\t").replace("^ ", "^");
    // 【変更 0.11004】値を整える所 (geodata.ts の GeoDataReader.norm) も common/geom.rs で。使えなければ null
    let mut g = [design[0], design[1], rf[0], rf[1], hs, hu, north[0], north[1]];
    if !geo_norm(&mut g) { j.raw("null"); return; }
    j.raw("[");
    for v in [ver, ty, g[0], g[1], g[2], g[3], g[4], g[5], g[6], g[7]] { j.sep(); num(j, v); }
    j.raw(",").str(&all).raw(",").str(&rss).raw("]");
}

/// 図面のプロパティ (parseFileInfo の読み)。最初の 1 が DWGPROPS COOKIE の XRECORD の [[群コード, 生の文字], …] (2〜9・300〜309) と
/// [[40〜42, 正の数], …] を順に。文字を戻して欄にするのは JS。無ければ []
fn file_info(d: &Doc, s: usize, e: usize, j: &mut Json) {
    j.raw("[");
    let mut i = s;
    while i < e {
        if !(d.is(i, 0) && tv(d, i) == "XRECORD") { i += 1; continue; }
        let mut k = i + 1;
        while k < e && !d.is(k, 0) && !d.is(k, 1) { k += 1; }
        if k >= e || !d.is(k, 1) || tv(d, k) != "DWGPROPS COOKIE" { i += 1; continue; }
        k += 1;
        while k < e && !d.is(k, 0) {
            let c = d.code(k);
            let text = (c == c.trunc() && matches!(c as i64, 2 | 3 | 4 | 6 | 7 | 8 | 9)) || (300.0..=309.0).contains(&c);
            if text { j.sep().raw("[").num(c).raw(",").str(st(d.val(k))).raw("]"); }
            else if c == 40.0 || c == 41.0 || c == 42.0 {
                let n = parse_float(d.val(k));
                if n.is_finite() && n > 0.0 { j.sep().raw("[").num(c).raw(",").num(n).raw("]"); }
            }
            k += 1;
        }
        break;
    }
    j.raw("]");
}

/// OBJECTS の節 [os, oe) の描く順・切り抜き・地理的位置・図面のプロパティ。
/// 結果の JSON: {"sort":…, "xclip":…, "geo":…, "info":…}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dxf_doc_objects(os: usize, oe: usize) -> u32 {
    let d = doc();
    let oe = oe.min(d.toks_len());
    let mut j = Json::new();
    j.raw("{").k("sort"); sortents(d, os, oe, &mut j);
    j.k("xclip"); xclip(d, os, oe, &mut j);
    j.k("geo"); geodata(d, os, oe, &mut j);
    j.k("info"); file_info(d, os, oe, &mut j);
    j.raw("}");
    crate::set_result(j.s.into_bytes());
    0
}

/// JS の空白 (UTF-16 の 1 単位)
fn ws16(c: u16) -> bool { matches!(c, 9..=13 | 0x20 | 0xA0 | 0x1680 | 0x2000..=0x200A | 0x2028 | 0x2029 | 0x202F | 0x205F | 0x3000 | 0xFEFF) }
fn hexv(c: u16) -> i32 { match c { 0x30..=0x39 => (c - 0x30) as i32, 0x41..=0x46 => (c - 0x37) as i32, 0x61..=0x66 => (c - 0x57) as i32, _ => -1 } }   // 16 進の 1 字の値 (違えば -1)
/// new Uint8Array([parseInt(2 単位の字, 16)]) の値
fn parse_hex2(u: &[u16]) -> u8 {
    let mut k = 0;
    while k < u.len() && ws16(u[k]) { k += 1; }
    let mut neg = false;
    if k < u.len() && (u[k] == 0x2B || u[k] == 0x2D) { neg = u[k] == 0x2D; k += 1; }
    if k + 1 < u.len() && u[k] == 0x30 && (u[k + 1] == 0x78 || u[k + 1] == 0x58) { k += 2; }
    let mut v: i32 = -1;
    while k < u.len() { let h = hexv(u[k]); if h < 0 { break; } v = if v < 0 { h } else { v * 16 + h }; k += 1; }
    if v < 0 { return 0; }
    (if neg { -v } else { v }).rem_euclid(256) as u8
}
/// ACDSDATA の節 [s, e) の ASM_Data (parseAcds の読み)。RESULT に (ハンドル (大文字) の UTF-8, 中身) を順につなぎ、
/// OUT_F64 に [記録の数, (ハンドルの長さ, 中身の長さ)…]。中身の長さが負 (94 が負) なら -1 を返す (JS の new Uint8Array と同じく投げる)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dxf_doc_acds(s: usize, e: usize) -> i32 { unsafe {
    let d = doc();
    let e = e.min(d.toks_len());
    let out = &mut *(&raw mut crate::OUT_F64);
    out.clear();
    out.push(0.0);
    let mut res: Vec<u8> = Vec::new();
    let (mut handle, mut in_asm, mut size) = (String::new(), false, 0f64);
    let mut hex: Vec<u16> = Vec::new();
    let mut n310 = 0usize;
    let mut bad: Option<f64> = None;
    let mut flush = |handle: &str, hex: &mut Vec<u16>, n310: &mut usize, size: &mut f64, in_asm: &mut bool, out: &mut Vec<f64>, res: &mut Vec<u8>| {
        if !handle.is_empty() && *n310 > 0 {
            let half = (hex.len() >> 1) as f64;
            let want = if *size == 0.0 { hex.len() as f64 / 2.0 } else { *size };
            let n = want.min(half);
            if n < 0.0 { if bad.is_none() { bad = Some(n); } }
            else {
                let n = n as usize;
                res.extend_from_slice(handle.as_bytes());
                for i in 0..n {
                    let (a, b) = (hexv(hex[2 * i]), hexv(hex[2 * i + 1]));
                    res.push(if a >= 0 && b >= 0 { (a << 4 | b) as u8 } else { parse_hex2(&hex[2 * i..2 * i + 2]) });
                }
                out[0] += 1.0;
                out.push(handle.len() as f64);
                out.push(n as f64);
            }
        }
        *in_asm = false; hex.clear(); *n310 = 0; *size = 0.0;
    };
    for i in s..e {
        if d.is(i, 0) { flush(&handle, &mut hex, &mut n310, &mut size, &mut in_asm, out, &mut res); handle.clear(); continue; }
        if d.is(i, 320) { handle = up(d, i); }
        else if d.is(i, 2) { if in_asm { flush(&handle, &mut hex, &mut n310, &mut size, &mut in_asm, out, &mut res); } in_asm = tv(d, i) == "ASM_Data"; }
        else if in_asm && d.is(i, 94) { let v = parse_int10(d.val(i)); size = if v.is_nan() { 0.0 } else { v }; }
        else if in_asm && d.is(i, 310) { hex.extend(tv(d, i).encode_utf16()); n310 += 1; }
    }
    flush(&handle, &mut hex, &mut n310, &mut size, &mut in_asm, out, &mut res);
    crate::set_result(res);
    if let Some(n) = bad { out.clear(); out.push(n); return -1; }
    0
}}
