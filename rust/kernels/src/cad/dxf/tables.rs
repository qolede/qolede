// 【追加 0.10621】DXF の HEADER の変数と TABLES の表 (LAYER・LTYPE・STYLE・BLOCK_RECORD) の読み
// (src/cad-engine/dxf.ts の parseHeader・parseLayers・parseLineTypes・parseTableHandles・parseTextStyles・parseTextFonts・
// parseVerticalStyles・parseBlockRecordHandles。0.10053 までは TypeScript)。
// 並びは cad/dxf/doc.rs が部品の中に持つもの。どの組を読むか・数の読み (parseInt・parseFloat)・名前の大文字は前の TypeScript と同じに決め、
// 結果を JSON で返す。JS は値で画層などの物を作るだけ (色の表・線の太さの表・書体名の見分けは JS)。
// 数は JSON に入らない値があるので、NaN は null、±Infinity は ±1e999 (JSON.parse が ±Infinity にする) で書く。
use crate::cad::dxf::doc::{doc, parse_float, parse_int_auto, st, Doc};
use crate::base::jsutil::Json;

/// 数を JSON に書く (NaN は null、無限大は ±1e999)
pub(crate) fn num(j: &mut Json, v: f64) {
    if v.is_nan() { j.raw("null"); }
    else if v.is_infinite() { j.raw(if v > 0.0 { "1e999" } else { "-1e999" }); }
    else { j.num(v); }
}
/// JS の ToInt32
pub(crate) fn to_i32(v: f64) -> i32 {
    if !v.is_finite() { return 0; }
    let t = v.trunc() % 4294967296.0;
    let u = if t < 0.0 { t + 4294967296.0 } else { t };
    (u as u64) as u32 as i32
}
fn tv(d: &Doc, i: usize) -> &str { st(d.tval(i)) }   // i 番目の組の値 (前後の空白なし)
fn pi(d: &Doc, i: usize) -> f64 { parse_int_auto(d.val(i)) }   // i 番目の組の値を整数にする (JS の parseInt と同じ)

/// HEADER の [s, e): 9 の名前の後の組の値 (trim)。JSON は [[名前, 値], …] (JS が vars[名前] = 値 を順に入れる)
fn header(d: &Doc, s: usize, e: usize, j: &mut Json) {
    j.raw("[");
    let mut cur: Option<usize> = None;
    for i in s..e {
        if d.is(i, 9) { cur = Some(i); }
        else if let Some(c) = cur && !tv(d, c).is_empty() { j.sep().raw("[").str(tv(d, c)).raw(",").str(tv(d, i)).raw("]"); }
    }
    j.raw("]");
}

/// 「0 TABLE」の次の組 (群コードを問わない) の値が name か
fn next_is(d: &Doc, i: usize, e: usize, name: &str) -> bool { i + 1 < e && tv(d, i + 1) == name }
/// 「0 TABLE」の次が「2 name」か
fn next_is2(d: &Doc, i: usize, e: usize, name: &str) -> bool { i + 1 < e && d.is(i + 1, 2) && tv(d, i + 1) == name }

/// LAYER の表 (parseLayers)。[[名前, 62, 420, 290 (0 なら 0), 6, 370, 70 の 1, 1071], …] (作る順。数は parseInt の値)
fn layers(d: &Doc, s: usize, e: usize, j: &mut Json) {
    j.raw("[");
    let (mut in_table, mut in_entry) = (false, false);
    let mut name: Option<usize> = None;
    let (mut color, mut tc, mut plot, mut lw, mut ltr) = (7.0f64, -1.0f64, true, -1.0f64, f64::NAN);
    let mut has_ltr = false;
    let mut frozen = false;
    let mut lt: Option<usize> = None;
    let mut xapp = String::new();
    let mk = |j: &mut Json, n: usize, color: f64, tc: f64, plot: bool, lt: Option<usize>, lw: f64, frozen: bool, ltr: Option<f64>| {
        j.sep().raw("[").str(tv(d, n)).raw(",");
        num(j, color); j.raw(","); num(j, tc); j.raw(",").raw(if plot { "1" } else { "0" }).raw(",").str(lt.map_or("", |k| tv(d, k))).raw(",");
        num(j, lw); j.raw(",").raw(if frozen { "1" } else { "0" }).raw(",");
        match ltr { Some(v) => num(j, v), None => { j.raw("\"none\""); } }
        j.raw("]");
    };
    let named = |n: Option<usize>| n.filter(|&k| !tv(d, k).is_empty());
    for i in s..e {
        let is0 = d.is(i, 0);
        if is0 && tv(d, i) == "TABLE" {
            if next_is(d, i, e, "LAYER") { in_table = true; }
        } else if is0 && tv(d, i) == "ENDTAB" {
            if in_table && in_entry && let Some(n) = named(name) { mk(j, n, color, tc, plot, lt, lw, frozen, if has_ltr { Some(ltr) } else { None }); }
            in_table = false; in_entry = false; name = None;
        } else if in_table {
            if is0 && tv(d, i) == "LAYER" {
                if in_entry && let Some(n) = named(name) { mk(j, n, color, tc, plot, lt, lw, frozen, if has_ltr { Some(ltr) } else { None }); }
                in_entry = true; name = None; color = 7.0; plot = true; lt = None; lw = -1.0; frozen = false; tc = -1.0; xapp.clear(); has_ltr = false;
            } else if in_entry {
                let c = d.code(i);
                if c == 1001.0 { xapp = tv(d, i).to_uppercase(); }
                else if c == 1071.0 && xapp == "ACCMTRANSPARENCY" { ltr = pi(d, i); has_ltr = true; }
                else if c >= 1000.0 {}
                else if c == 2.0 { name = Some(i); }
                else if c == 70.0 { frozen = to_i32(pi(d, i)) & 1 == 1; }
                else if c == 6.0 { lt = Some(i); }
                else if c == 62.0 { color = pi(d, i); }
                else if c == 420.0 { tc = pi(d, i); }
                else if c == 290.0 { plot = pi(d, i) != 0.0; }
                else if c == 370.0 { lw = pi(d, i); }
            }
        }
    }
    j.raw("]");
}

/// LTYPE の表 (parseLineTypes)。[[名前, [49 の値 (parseFloat、max 個まで)]], …]
fn ltypes(d: &Doc, s: usize, e: usize, max: usize, j: &mut Json) {
    j.raw("[");
    let (mut in_table, mut in_entry) = (false, false);
    let mut name: Option<usize> = None;
    let mut dashes: Vec<f64> = Vec::new();
    // 線の中の字 (74 の 2): 要素の番号、74、340、46、50、44、45、9
    struct T { at: usize, flags: i32, style: Option<usize>, scale: f64, rot: f64, x: f64, y: f64, text: Option<usize> }
    let mut els: Vec<T> = Vec::new();
    let put = |j: &mut Json, name: Option<usize>, dashes: &Vec<f64>, els: &Vec<T>| {
        let Some(n) = name.filter(|&k| !tv(d, k).is_empty()) else { return };
        if dashes.is_empty() { return; }
        j.sep().raw("[").str(tv(d, n)).raw(",[");
        for (k, &v) in dashes.iter().enumerate() { if k > 0 { j.raw(","); } num(j, v); }
        j.raw("]");
        let mut first = true;
        for t in els.iter().filter(|t| (t.flags & 2 != 0 && t.text.is_some()) || t.flags & 4 != 0) {
            j.raw(if first { ",[[" } else { ",[" });
            first = false;
            let at: f64 = dashes[..=t.at].iter().map(|v| v.abs()).sum();
            let (font, height) = style_of(d, s, e, t.style);
            num(j, at); j.raw(","); num(j, f64::from(t.flags)); j.raw(","); num(j, t.scale * if height > 0.0 { height } else { 1.0 }); j.raw(",");
            num(j, t.rot); j.raw(","); num(j, t.x); j.raw(","); num(j, t.y);
            j.raw(",").str(font).raw(",").str(t.text.filter(|_| t.flags & 2 != 0).map_or("", |k| tv(d, k))).raw("]");
        }
        if !first { j.raw("]"); }
        j.raw("]");
    };
    for i in s..e {
        let is0 = d.is(i, 0);
        if is0 && tv(d, i) == "TABLE" {
            if next_is(d, i, e, "LTYPE") { in_table = true; }
        } else if is0 && tv(d, i) == "ENDTAB" {
            if in_table && in_entry { put(j, name, &dashes, &els); }
            in_table = false; in_entry = false;
        } else if in_table {
            if is0 && tv(d, i) == "LTYPE" {
                if in_entry { put(j, name, &dashes, &els); }
                in_entry = true; name = None; dashes.clear(); els.clear();
            } else if in_entry {
                if d.is(i, 2) { name = Some(i); }
                else if d.is(i, 49) && dashes.len() < max { dashes.push(parse_float(d.val(i))); }
                else if d.is(i, 74) && !dashes.is_empty() {
                    let f = pi(d, i);
                    if f.is_finite() && f != 0.0 { els.push(T { at: dashes.len() - 1, flags: to_i32(f), style: None, scale: 1.0, rot: 0.0, x: 0.0, y: 0.0, text: None }); }
                } else if let Some(t) = els.last_mut().filter(|t| t.at + 1 == dashes.len()) {
                    match d.code(i) as i32 {
                        340 => t.style = Some(i),
                        46 => t.scale = parse_float(d.val(i)),
                        50 => t.rot = parse_float(d.val(i)),
                        44 => t.x = parse_float(d.val(i)),
                        45 => t.y = parse_float(d.val(i)),
                        9 => t.text = Some(i),
                        _ => {}
                    }
                }
            }
        }
    }
    j.raw("]");
}

/// [s, e) の STYLE の表から、ハンドル (h 番目の組の値) の文字様式の名前と固定の高さ (40) を引く (無ければ空と 0)
fn style_of(d: &Doc, s: usize, e: usize, h: Option<usize>) -> (&str, f64) {
    let Some(h) = h else { return ("", 0.0) };
    let (mut in_style, mut hit, mut name, mut height) = (false, false, "", 0.0);
    for i in s..e {
        if d.is(i, 0) {
            if hit { break; }
            in_style = tv(d, i) == "STYLE"; name = ""; height = 0.0;
        } else if in_style {
            if d.is(i, 2) { name = tv(d, i); }
            else if d.is(i, 40) { height = parse_float(d.val(i)); }
            else if d.is(i, 5) && tv(d, i).eq_ignore_ascii_case(tv(d, h)) { hit = true; }
        }
    }
    if hit { (name, height) } else { ("", 0.0) }
}

/// 表 table の項目のハンドル (5・105、大文字) → 名前 (parseTableHandles)。[[ハンドル, 名前], …]
fn handles(d: &Doc, s: usize, e: usize, table: &str, j: &mut Json) {
    j.raw("[");
    let (mut in_table, mut in_entry) = (false, false);
    let (mut h, mut name): (Option<usize>, Option<usize>) = (None, None);
    let done = |j: &mut Json, in_entry: bool, h: Option<usize>, name: Option<usize>| {
        if !in_entry { return; }
        let (Some(h), Some(n)) = (h, name) else { return };
        if tv(d, h).is_empty() || tv(d, n).is_empty() { return; }
        j.sep().raw("[").str(&tv(d, h).to_uppercase()).raw(",").str(tv(d, n)).raw("]");
    };
    for i in s..e {
        if d.is(i, 0) {
            let v = tv(d, i);
            done(j, in_entry, h, name);
            in_entry = false;
            if v == "TABLE" { in_table = next_is2(d, i, e, table); }
            else if v == "ENDTAB" { in_table = false; }
            else if in_table && v == table { in_entry = true; h = None; name = None; }
        } else if in_entry {
            if d.is(i, 2) { name = Some(i); }
            else if d.is(i, 5) || d.is(i, 105) { h = Some(i); }
        }
    }
    done(j, in_entry, h, name);
    j.raw("]");
}

/// STYLE の表 (parseTextStyles・parseTextFonts・parseVerticalStyles は同じ項目の見分け)。
/// [[名前, 幅係数, 斜体, 縦書き (70 の 4 で 1 でない), 3 の書体のファイル, ACAD の 1000 の書体名], …]
fn styles(d: &Doc, s: usize, e: usize, j: &mut Json) {
    j.raw("[");
    let (mut in_table, mut in_entry) = (false, false);
    let mut name: Option<usize> = None;
    let (mut wf, mut obl, mut flags) = (1.0f64, 0.0f64, 0i32);
    let (mut file, mut family): (Option<usize>, Option<usize>) = (None, None);
    let mut app = String::new();
    let done = |j: &mut Json, in_entry: bool, name: Option<usize>, wf: f64, obl: f64, flags: i32, file: Option<usize>, family: Option<usize>| {
        if !in_entry { return; }
        let Some(n) = name.filter(|&k| !tv(d, k).is_empty()) else { return };
        j.sep().raw("[").str(tv(d, n)).raw(",");
        num(j, wf); j.raw(","); num(j, obl);
        j.raw(",").raw(if flags & 4 != 0 && flags & 1 == 0 { "1" } else { "0" }).raw(",")
            .str(file.map_or("", |k| tv(d, k))).raw(",").str(family.map_or("", |k| tv(d, k))).raw("]");
    };
    for i in s..e {
        if d.is(i, 0) {
            let v = tv(d, i);
            done(j, in_entry, name, wf, obl, flags, file, family);
            in_entry = false;
            if v == "TABLE" { in_table = next_is2(d, i, e, "STYLE"); }
            else if v == "ENDTAB" { in_table = false; }
            else if in_table && v == "STYLE" { in_entry = true; name = None; wf = 1.0; obl = 0.0; flags = 0; file = None; family = None; app.clear(); }
        } else if in_entry {
            let c = d.code(i);
            if c == 2.0 { name = Some(i); }
            else if c == 41.0 { let f = parse_float(d.val(i)); if f > 0.0 && f < 100.0 { wf = f; } }
            else if c == 50.0 { let f = parse_float(d.val(i)); if f.is_finite() && f.abs() < 85.0 { obl = f; } }
            else if c == 70.0 { let f = pi(d, i); flags = if f.is_nan() || f == 0.0 { 0 } else { to_i32(f) }; }
            else if c == 3.0 { file = Some(i); }
            else if c == 1001.0 { app = tv(d, i).to_uppercase(); }
            else if c == 1000.0 && app == "ACAD" && family.is_none_or(|k| tv(d, k).is_empty()) { family = Some(i); }
        }
    }
    done(j, in_entry, name, wf, obl, flags, file, family);
    j.raw("]");
}

/// BLOCK_RECORD の表 (parseBlockRecordHandles)。[[ハンドル (大文字), 名前], …] (JS が m[ハンドル] = 名前 を順に入れる)
fn block_records(d: &Doc, s: usize, e: usize, j: &mut Json) {
    j.raw("[");
    let (mut in_t, mut in_e) = (false, false);
    let (mut h, mut n): (Option<String>, Option<usize>) = (None, None);
    let put = |j: &mut Json, h: &Option<String>, n: Option<usize>| {
        let (Some(h), Some(n)) = (h, n) else { return };
        if h.is_empty() || tv(d, n).is_empty() { return; }
        j.sep().raw("[").str(h).raw(",").str(tv(d, n)).raw("]");
    };
    for i in s..e {
        let is0 = d.is(i, 0);
        if is0 && tv(d, i) == "TABLE" {
            if next_is(d, i, e, "BLOCK_RECORD") { in_t = true; }
        } else if is0 && tv(d, i) == "ENDTAB" {
            if in_t { if in_e { put(j, &h, n); } in_t = false; in_e = false; }
        } else if in_t {
            if is0 && tv(d, i) == "BLOCK_RECORD" {
                if in_e { put(j, &h, n); }
                in_e = true; h = None; n = None;
            } else if in_e {
                if d.is(i, 5) { h = Some(tv(d, i).to_uppercase()); }
                else if d.is(i, 2) { n = Some(i); }
            }
        }
    }
    j.raw("]");
}

// ---- 【追加 0.10852】図形の寸法の変数 (dxf.ts の dimVarsOf) ----
struct Dims { d0: DimVars, styles: std::collections::HashMap<String, DimVars>, brh: Brh, list: Vec<String>, seen: std::collections::HashMap<String, usize> }   // 寸法スタイルの表と、図形ごとに求めた寸法の変数 (同じものは 1 つにまとめる)
static mut DIMS: Option<Dims> = None;
/// 図形の組 idx の寸法の変数 (寸法スタイル (3 の名前、無ければ STANDARD) と、拡張データ ACAD の DSTYLE の「1070 番号・値」の上書き。
/// DIMSCALE が正でなければ 1) を作り、同じものをまとめた表の番号を返す (表は dxf_doc_dimvars で JSON に)。dxf_doc_tables の前なら -1
pub(crate) fn dim_vars_index(d: &Doc, idx: &[u32]) -> f64 {
    let Some(ds) = (unsafe { (*(&raw mut DIMS)).as_mut() }) else { return -1.0 };
    let pos = |c: i32| idx.iter().position(|&x| d.is(x as usize, c));
    let name = pos(3).map_or("STANDARD".to_string(), |k| tv(d, idx[k] as usize).to_string()).to_uppercase();
    let mut v = ds.styles.get(&name).cloned().unwrap_or_else(|| ds.d0.clone());
    let n = idx.len();
    if let Some(i) = idx.iter().position(|&x| d.is(x as usize, 1000) && tv(d, x as usize).to_uppercase() == "DSTYLE") {
        let mut k = i + 1;
        while k + 1 < n && !d.is(idx[k] as usize, 1001) {
            let a = idx[k] as usize;
            if !d.is(a, 1070) { k += 1; continue; }
            let num = pi(d, a);
            let b = idx[k + 1] as usize;
            let f = parse_float(d.val(b));
            if num == 140.0 && f.is_finite() { v.set("txt", Dv::N(f)); }
            else if num == 40.0 && f.is_finite() { v.set("scale", Dv::N(f)); }
            else if num == 147.0 && f.is_finite() { v.set("gap", Dv::N(f)); }
            else if num == 41.0 && f.is_finite() { v.set("asz", Dv::N(f)); }
            else if num == 341.0 && d.is(b, 1005) { v.set("ldrBlk", match ds.brh.get(&tv(d, b).to_uppercase()) { Some(x) => Dv::S(x.clone()), None => Dv::Null }); }
            else if let Some(key) = dim_code_key(num) { set_dim_var(&mut v, key, st(d.val(b)), &ds.brh); }
            k += 2;
        }
    }
    if let Some(x) = v.0.iter_mut().find(|x| x.0 == "scale") && !matches!(x.1, Dv::N(f) if f > 0.0) { x.1 = Dv::N(1.0); }
    let mut j = Json::new();
    v.write(&mut j);
    if let Some(&i) = ds.seen.get(&j.s) { return i as f64; }
    let i = ds.list.len();
    ds.seen.insert(j.s.clone(), i);
    ds.list.push(j.s);
    i as f64
}
/// 図形の寸法の変数の表 ([値, …]、番号は計画の記録の中のもの)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dxf_doc_dimvars() -> u32 { unsafe {
    let mut s = String::from("[");
    if let Some(ds) = (*(&raw mut DIMS)).as_ref() { s.push_str(&ds.list.join(",")); }
    s.push(']');
    crate::set_result(s.into_bytes());
    0
}}

// ---- 【追加 0.10622】寸法スタイルと OBJECTS の小さな表 ----

/// 寸法の変数の値 (数・文字・null)
#[derive(Clone)]
enum Dv { N(f64), S(String), Null }
/// 寸法の変数の組。JS の物と同じく、ある名前は位置を保ったまま値を替え、無い名前は後ろに足す
#[derive(Clone)]
struct DimVars(Vec<(&'static str, Dv)>);
impl DimVars {
    fn set(&mut self, k: &'static str, v: Dv) {   // 変数 k の値を v にする (無ければ後ろに足す)
        if let Some(x) = self.0.iter_mut().find(|x| x.0 == k) { x.1 = v; } else { self.0.push((k, v)); }
    }
    fn write(&self, j: &mut Json) {   // 変数の組を JSON で足す
        j.raw("{");
        for (k, v) in &self.0 {
            j.k(k);
            match v { Dv::N(f) => num(j, *f), Dv::S(t) => { j.str(t); } Dv::Null => { j.raw("null"); } }
        }
        j.raw("}");
    }
}
/// 寸法スタイルの群コード → 変数 (dxf.ts の DIM_VAR_CODES。ほかに R12 の矢印のブロックの名前 5・6・7)
const DIM_VAR_CODES: [(&str, &str, i32); 24] = [
    ("exo", "DIMEXO", 42), ("exe", "DIMEXE", 44), ("dle", "DIMDLE", 46), ("tsz", "DIMTSZ", 142), ("lfac", "DIMLFAC", 144), ("rnd", "DIMRND", 45),
    ("dec", "DIMDEC", 271), ("adec", "DIMADEC", 179), ("zin", "DIMZIN", 78), ("azin", "DIMAZIN", 79), ("dsep", "DIMDSEP", 278), ("post", "DIMPOST", 3),
    ("sah", "DIMSAH", 173), ("blk", "DIMBLK", 342), ("blk1", "DIMBLK1", 343), ("blk2", "DIMBLK2", 344),
    ("clrd", "DIMCLRD", 176), ("clre", "DIMCLRE", 177), ("clrt", "DIMCLRT", 178), ("se1", "DIMSE1", 75), ("se2", "DIMSE2", 76),
    ("sd1", "DIMSD1", 281), ("sd2", "DIMSD2", 282), ("tad", "DIMTAD", 77),
];
fn dim_code_key(c: f64) -> Option<&'static str> {   // 寸法スタイルの群コードに当たる変数の名前 (表に無ければ None)
    if c == 5.0 { return Some("blk"); }
    if c == 6.0 { return Some("blk1"); }
    if c == 7.0 { return Some("blk2"); }
    DIM_VAR_CODES.iter().find(|x| x.2 as f64 == c).map(|x| x.0)
}
/// BLOCK_RECORD のハンドル (大文字) → 名前 (block_records と同じ項目。後のものが勝つのは JS の m[ハンドル] = 名前 と同じ)
type Brh = std::collections::HashMap<String, String>;
fn brh_map(d: &Doc, s: usize, e: usize) -> Brh {   // BLOCK_RECORD の表 [s, e) からハンドル → 名前を作る
    let mut m = Brh::new();
    let (mut in_t, mut in_e) = (false, false);
    let (mut h, mut n): (Option<String>, Option<usize>) = (None, None);
    let mut put = |h: &Option<String>, n: Option<usize>| {
        let (Some(h), Some(n)) = (h, n) else { return };
        if h.is_empty() || tv(d, n).is_empty() { return; }
        m.insert(h.clone(), tv(d, n).to_string());
    };
    for i in s..e {
        let is0 = d.is(i, 0);
        if is0 && tv(d, i) == "TABLE" {
            if next_is(d, i, e, "BLOCK_RECORD") { in_t = true; }
        } else if is0 && tv(d, i) == "ENDTAB" {
            if in_t { if in_e { put(&h, n); } in_t = false; in_e = false; }
        } else if in_t {
            if is0 && tv(d, i) == "BLOCK_RECORD" {
                if in_e { put(&h, n); }
                in_e = true; h = None; n = None;
            } else if in_e {
                if d.is(i, 5) { h = Some(tv(d, i).to_uppercase()); }
                else if d.is(i, 2) { n = Some(i); }
            }
        }
    }
    m
}
/// 寸法の変数 1 つを入れる (setDimVar)。矢印のブロック (DIMBLK・DIMBLK1・DIMBLK2) はハンドルか名前
fn set_dim_var(v: &mut DimVars, k: &'static str, raw: &str, brh: &Brh) {
    let t = crate::base::jsutil::js_trim(raw);
    if k == "post" { v.set(k, Dv::S(t.to_string())); return; }
    if k == "blk" || k == "blk1" || k == "blk2" {
        if let Some(b) = brh.get(&t.to_uppercase()) { v.set(k, Dv::S(b.clone())); return; }
        let hex = !t.is_empty() && t.bytes().all(|c| c.is_ascii_hexdigit()) && t.len() > 4;
        v.set(k, if hex || t.is_empty() { Dv::Null } else { Dv::S(t.to_string()) });
        return;
    }
    let f = crate::cad::sxf::sfc::parse_float(t);
    if f.is_finite() { v.set(k, Dv::N(f)); }
}
/// ヘッダーの寸法の変数から既定の組を作る (parseSections の _dimDefault)
fn dim_default(d: &Doc, hs: usize, he: usize, brh: &Brh) -> DimVars {
    let mut hv: std::collections::HashMap<&str, &str> = std::collections::HashMap::new();
    let mut cur: Option<usize> = None;
    for i in hs..he {
        if d.is(i, 9) { cur = Some(i); }
        else if let Some(c) = cur && !tv(d, c).is_empty() { hv.insert(tv(d, c), tv(d, i)); }
    }
    let f = |n: &str, def: f64| { let v = crate::cad::sxf::sfc::parse_float(hv.get(n).copied().unwrap_or("")); if v.is_finite() { v } else { def } };
    let mut v = DimVars(vec![("txt", Dv::N(f("$DIMTXT", 2.5))), ("scale", Dv::N(f("$DIMSCALE", 1.0))), ("gap", Dv::N(f("$DIMGAP", 0.625))), ("asz", Dv::N(f("$DIMASZ", 2.5))), ("ldrBlk", Dv::Null)]);
    for (k, n, _) in DIM_VAR_CODES.iter() {
        let name = format!("${n}");
        let Some(raw) = hv.get(name.as_str()) else { continue };
        if raw.is_empty() { continue; }
        set_dim_var(&mut v, k, raw, brh);
    }
    v
}
/// DIMSTYLE の表 (parseDimStyles)。[[名前 (大文字), 値], …] (JS が new Map にする)
fn dim_styles(d: &Doc, s: usize, e: usize, d0: &DimVars, brh: &Brh, j: &mut Json, keep: &mut std::collections::HashMap<String, DimVars>) {
    j.raw("[");
    let mut in_table = false;
    let mut cur: Option<DimVars> = None;
    let mut name = String::new();
    let mut done = |j: &mut Json, cur: &mut Option<DimVars>, name: &str| {
        if let Some(c) = cur.take() && !name.is_empty() { let n = name.to_uppercase(); j.sep().raw("[").str(&n).raw(","); c.write(j); j.raw("]"); keep.insert(n, c); }
    };
    for i in s..e {
        if d.is(i, 0) {
            let v = tv(d, i);
            done(j, &mut cur, &name);
            if v == "TABLE" { in_table = next_is2(d, i, e, "DIMSTYLE"); }
            else if v == "ENDTAB" { in_table = false; }
            else if in_table && v == "DIMSTYLE" { cur = Some(d0.clone()); name.clear(); }
        } else if let Some(c) = cur.as_mut() {
            let code = d.code(i);
            let f = parse_float(d.val(i));
            if code == 2.0 { name = tv(d, i).to_string(); }
            else if code == 140.0 && f.is_finite() { c.set("txt", Dv::N(f)); }
            else if code == 40.0 && f.is_finite() { c.set("scale", Dv::N(f)); }
            else if code == 147.0 && f.is_finite() { c.set("gap", Dv::N(f)); }
            else if code == 41.0 && f.is_finite() { c.set("asz", Dv::N(f)); }
            else if code == 341.0 { c.set("ldrBlk", match brh.get(&tv(d, i).to_uppercase()) { Some(b) => Dv::S(b.clone()), None => Dv::Null }); }
            else if let Some(k) = dim_code_key(code) { set_dim_var(c, k, st(d.val(i)), brh); }
        }
    }
    done(j, &mut cur, &name);
    j.raw("]");
}
/// WIPEOUTVARIABLES の枠の表示 (parseWipeoutFrame)。無ければ出す
fn wipeout_frame(d: &Doc, s: usize, e: usize) -> bool {
    let mut in_w = false;
    for i in s..e {
        if d.is(i, 0) { in_w = tv(d, i) == "WIPEOUTVARIABLES"; }
        else if in_w && d.is(i, 70) { return pi(d, i) != 0.0; }
    }
    true
}
/// 【追加 0.13901】RASTERVARIABLES の画像の枠の表示 (70)。無ければ出さない
fn raster_frame(d: &Doc, s: usize, e: usize) -> bool {
    let mut in_r = false;
    for i in s..e {
        if d.is(i, 0) { in_r = tv(d, i) == "RASTERVARIABLES"; }
        else if in_r && d.is(i, 70) { return pi(d, i) != 0.0; }
    }
    false
}
/// モデルの線種に掛ける注釈の尺度 (MSLTSCALE が 0 でないとき。既定の 1 は書かれない。今の注釈尺度 CANNOSCALE の 図面の単位 ÷ 用紙の単位)。無ければ 1
fn ms_lt_scale(d: &Doc, s: usize, e: usize) -> f64 {
    let (mut ms_h, mut cs_h) = (String::new(), String::new());
    let mut vars: std::collections::HashMap<String, &str> = std::collections::HashMap::new();
    let mut scales: Vec<(&str, f64, f64)> = Vec::new();
    let (mut kind, mut h, mut key) = ("", String::new(), "");
    for i in s..e {
        if d.is(i, 0) {
            kind = tv(d, i); h.clear(); key = "";
            if kind == "SCALE" { scales.push(("", f64::NAN, f64::NAN)); }
        } else if d.is(i, 5) { h = tv(d, i).to_uppercase(); }
        else if kind == "DICTIONARY" {
            if d.is(i, 3) { key = tv(d, i); }
            else if d.is(i, 350) || d.is(i, 360) {
                if key.eq_ignore_ascii_case("MSLTSCALE") { ms_h = tv(d, i).to_uppercase(); }
                else if key.eq_ignore_ascii_case("CANNOSCALE") { cs_h = tv(d, i).to_uppercase(); }
                key = "";
            }
        } else if kind == "DICTIONARYVAR" && d.is(i, 1) { vars.insert(h.clone(), tv(d, i)); }
        else if kind == "SCALE" && let Some(x) = scales.last_mut() {
            if d.is(i, 300) { x.0 = tv(d, i); }
            else if d.is(i, 140) { x.1 = parse_float(d.val(i)); }
            else if d.is(i, 141) { x.2 = parse_float(d.val(i)); }
        }
    }
    if vars.get(&ms_h).map(|v| v.trim()) == Some("0") { return 1.0; }   // 書かれていなければ既定の 1
    let Some(name) = vars.get(&cs_h) else { return 1.0 };
    match scales.iter().find(|x| x.0 == *name) { Some(&(_, p, w)) if p > 0.0 && w > 0.0 && (w / p).is_finite() => w / p, _ => 1.0 }
}
/// 定義のハンドル (大文字) → ファイル名 (1)。IMAGEDEF (parseImageDefs) と下敷きの定義 (parseUnderlayDefs)
fn defs(d: &Doc, s: usize, e: usize, is_def: fn(&str) -> bool, j: &mut Json) {
    j.raw("[");
    let mut in_d = false;
    let (mut h, mut f) = ("", "");
    let put = |j: &mut Json, in_d: bool, h: &str, f: &str| { if in_d && !h.is_empty() && !f.is_empty() { j.sep().raw("[").str(&h.to_uppercase()).raw(",").str(f).raw("]"); } };
    for i in s..e {
        if d.is(i, 0) { put(j, in_d, h, f); in_d = is_def(tv(d, i)); h = ""; f = ""; }
        else if in_d && d.is(i, 5) { h = tv(d, i); }
        else if in_d && d.is(i, 1) { f = tv(d, i); }
    }
    put(j, in_d, h, f);
    j.raw("]");
}
/// parseInt(v) || 0・parseFloat(v) || 0 (NaN と -0 は 0)
fn or0(v: f64) -> f64 { if v.is_nan() || v == 0.0 { 0.0 } else { v } }
/// 多重線スタイル (parseMlineStyles)。[[[引く名前…], 名前, 70, 塗りの 62, 塗りの 420, [[49, 62, 420, 6], …]], …]。
/// 引く名前は '#' + ハンドル (大文字) と、まだ無ければ名前 (大文字)。62・420 は parseInt の値 (色にするのは JS)
fn mline_styles(d: &Doc, s: usize, e: usize, j: &mut Json) {
    struct El { off: f64, c: f64, rgb: f64, lt: String }   // 多重線スタイルの線 1 本 (ずれ・色の番号・RGB・線種)
    struct St { name: String, flags: f64, fill_c: f64, fill_rgb: f64, els: Vec<El>, h: String }   // 多重線スタイル 1 つ (名前・印・塗りの色・線・ハンドル)
    j.raw("[");
    let mut keys: std::collections::HashSet<String> = std::collections::HashSet::new();
    let mut cur: Option<St> = None;
    let mut el_open = false;
    let mut done = |j: &mut Json, cur: &mut Option<St>| {
        let Some(c) = cur.take() else { return };
        let mut ks: Vec<String> = Vec::new();
        if !c.h.is_empty() { let k = format!("#{}", c.h.to_uppercase()); keys.insert(k.clone()); ks.push(k); }
        if !c.name.is_empty() { let k = c.name.to_uppercase(); if keys.insert(k.clone()) { ks.push(k); } }
        j.sep().raw("[[");
        for k in &ks { j.sep().str(k); }
        j.raw("],").str(&c.name).raw(","); num(j, c.flags); j.raw(","); num(j, c.fill_c); j.raw(","); num(j, c.fill_rgb); j.raw(",[");
        for el in &c.els { j.sep().raw("["); num(j, el.off); j.raw(","); num(j, el.c); j.raw(","); num(j, el.rgb); j.raw(",").str(&el.lt).raw("]"); }
        j.raw("]]");
    };
    for i in s..e {
        let v = tv(d, i);
        if d.is(i, 0) {
            done(j, &mut cur);
            el_open = false;
            if v == "MLINESTYLE" { cur = Some(St { name: String::new(), flags: 0.0, fill_c: 256.0, fill_rgb: -1.0, els: Vec::new(), h: String::new() }); }
            continue;
        }
        let Some(c) = cur.as_mut() else { continue };
        let code = d.code(i);
        if code == 5.0 { c.h = v.to_string(); }
        else if code == 2.0 { c.name = v.to_string(); }
        else if code == 70.0 { c.flags = or0(pi(d, i)); }
        else if code == 49.0 {
            el_open = false;
            if c.els.len() < 64 { c.els.push(El { off: or0(parse_float(d.val(i))), c: 256.0, rgb: -1.0, lt: String::new() }); el_open = true; }
        }
        else if code == 62.0 { if el_open { c.els.last_mut().unwrap().c = pi(d, i); } else { c.fill_c = pi(d, i); } }
        else if code == 420.0 { if el_open { c.els.last_mut().unwrap().rgb = pi(d, i); } else { c.fill_rgb = pi(d, i); } }
        else if code == 6.0 && el_open { c.els.last_mut().unwrap().lt = v.to_string(); }
    }
    done(j, &mut cur);
    j.raw("]");
}

/// HEADER [hs, he)・TABLES [ts, te)・OBJECTS [os, oe) を読む (無い節は 0, 0)。max_dashes は線種の要素の上限 (DXF_LTYPE_DASHES)。
/// 結果の JSON: {"header":…, "layers":…, "ltypes":…, "layerHandles":…, "styles":…, "blockRecords":…, "dimDefault"・"dimStyles"・"wipeoutFrame"・"rasterFrame"・"imageDefs"・"underlays"・"mlineStyles"}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dxf_doc_tables(hs: usize, he: usize, ts: usize, te: usize, os: usize, oe: usize, max_dashes: usize) -> u32 { unsafe {
    let d = doc();
    let n = d.toks_len();
    let (he, te, oe) = (he.min(n), te.min(n), oe.min(n));
    let mut j = Json::new();
    j.raw("{").k("header"); header(d, hs, he, &mut j);
    j.k("layers"); layers(d, ts, te, &mut j);
    j.k("ltypes"); ltypes(d, ts, te, max_dashes, &mut j);
    j.k("layerHandles"); handles(d, ts, te, "LAYER", &mut j);
    j.k("styles"); styles(d, ts, te, &mut j);
    j.k("blockRecords"); block_records(d, ts, te, &mut j);
    // 【追加 0.10622】寸法スタイル (ヘッダーの既定と DIMSTYLE の表) と OBJECTS の小さな表
    let brh = brh_map(d, ts, te);
    let d0 = dim_default(d, hs, he, &brh);
    j.k("dimDefault"); d0.write(&mut j);
    let mut styles = std::collections::HashMap::new();
    j.k("dimStyles"); dim_styles(d, ts, te, &d0, &brh, &mut j, &mut styles);
    j.k("wipeoutFrame").raw(if wipeout_frame(d, os, oe) { "1" } else { "0" });
    j.k("rasterFrame").raw(if raster_frame(d, os, oe) { "1" } else { "0" });
    let ms = ms_lt_scale(d, os, oe);
    if ms != 1.0 { j.k("msLtScale"); num(&mut j, ms); }
    j.k("imageDefs"); defs(d, os, oe, |v| v == "IMAGEDEF", &mut j);
    j.k("underlays"); defs(d, os, oe, |v| v == "PDFDEFINITION" || v == "DWFDEFINITION" || v == "DGNDEFINITION", &mut j);
    j.k("mlineStyles"); mline_styles(d, os, oe, &mut j);
    j.raw("}");
    // 【追加 0.10852】図形の寸法の変数 (dim_vars_index) のために持っておく
    DIMS = Some(Dims { d0, styles, brh, list: Vec::new(), seen: std::collections::HashMap::new() });
    crate::set_result(j.s.into_bytes());
    0
}}
