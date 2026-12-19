// 【追加 0.10621】DXF の HEADER の変数と TABLES の表 (LAYER・LTYPE・STYLE・BLOCK_RECORD) の読み
// (src/cad-engine/dxf.ts の parseHeader・parseLayers・parseLineTypes・parseTableHandles・parseTextStyles・parseTextFonts・
// parseVerticalStyles・parseBlockRecordHandles。0.10053 までは TypeScript)。
// 並びは dxf_doc.rs が部品の中に持つもの。どの組を読むか・数の読み (parseInt・parseFloat)・名前の大文字は前の TypeScript と同じに決め、
// 結果を JSON で返す。JS は値で画層などの物を作るだけ (色の表・線の太さの表・書体名の見分けは JS)。
// 数は JSON に入らない値があるので、NaN は null、±Infinity は ±1e999 (JSON.parse が ±Infinity にする) で書く。
use crate::dxf_doc::{doc, parse_float, parse_int_auto, st, Doc};
use crate::jsutil::Json;

/// 数を JSON に書く (NaN は null、無限大は ±1e999)
fn num(j: &mut Json, v: f64) {
    if v.is_nan() { j.raw("null"); }
    else if v.is_infinite() { j.raw(if v > 0.0 { "1e999" } else { "-1e999" }); }
    else { j.num(v); }
}
/// JS の ToInt32
fn to_i32(v: f64) -> i32 {
    if !v.is_finite() { return 0; }
    let t = v.trunc() % 4294967296.0;
    let u = if t < 0.0 { t + 4294967296.0 } else { t };
    (u as u64) as u32 as i32
}
fn tv(d: &Doc, i: usize) -> &str { st(d.tval(i)) }
fn pi(d: &Doc, i: usize) -> f64 { parse_int_auto(d.val(i)) }

/// HEADER の [s, e): 9 の名前の後の組の値 (trim)。JSON は [[名前, 値], …] (JS が vars[名前] = 値 を順に入れる)
fn header(d: &Doc, s: usize, e: usize, j: &mut Json) {
    j.raw("[");
    let mut cur: Option<usize> = None;
    for i in s..e {
        if d.is(i, 9) { cur = Some(i); }
        else if let Some(c) = cur { if !tv(d, c).is_empty() { j.sep().raw("[").str(tv(d, c)).raw(",").str(tv(d, i)).raw("]"); } }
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
            if in_table && in_entry { if let Some(n) = named(name) { mk(j, n, color, tc, plot, lt, lw, frozen, if has_ltr { Some(ltr) } else { None }); } }
            in_table = false; in_entry = false; name = None;
        } else if in_table {
            if is0 && tv(d, i) == "LAYER" {
                if in_entry { if let Some(n) = named(name) { mk(j, n, color, tc, plot, lt, lw, frozen, if has_ltr { Some(ltr) } else { None }); } }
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
    let put = |j: &mut Json, name: Option<usize>, dashes: &Vec<f64>| {
        let Some(n) = name.filter(|&k| !tv(d, k).is_empty()) else { return };
        if dashes.is_empty() { return; }
        j.sep().raw("[").str(tv(d, n)).raw(",[");
        for (k, &v) in dashes.iter().enumerate() { if k > 0 { j.raw(","); } num(j, v); }
        j.raw("]]");
    };
    for i in s..e {
        let is0 = d.is(i, 0);
        if is0 && tv(d, i) == "TABLE" {
            if next_is(d, i, e, "LTYPE") { in_table = true; }
        } else if is0 && tv(d, i) == "ENDTAB" {
            if in_table && in_entry { put(j, name, &dashes); }
            in_table = false; in_entry = false;
        } else if in_table {
            if is0 && tv(d, i) == "LTYPE" {
                if in_entry { put(j, name, &dashes); }
                in_entry = true; name = None; dashes.clear();
            } else if in_entry {
                if d.is(i, 2) { name = Some(i); }
                else if d.is(i, 49) && dashes.len() < max { dashes.push(parse_float(d.val(i))); }
            }
        }
    }
    j.raw("]");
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
            else if c == 1000.0 && app == "ACAD" && family.map_or(true, |k| tv(d, k).is_empty()) { family = Some(i); }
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

/// HEADER [hs, he) と TABLES [ts, te) を読む (無い節は 0, 0)。max_dashes は線種の要素の上限 (DXF_LTYPE_DASHES)。
/// 結果の JSON: {"header":…, "layers":…, "ltypes":…, "layerHandles":…, "styles":…, "blockRecords":…}
#[no_mangle]
pub unsafe extern "C" fn dxf_doc_tables(hs: usize, he: usize, ts: usize, te: usize, max_dashes: usize) -> u32 {
    let d = doc();
    let n = d.toks_len();
    let (he, te) = (he.min(n), te.min(n));
    let mut j = Json::new();
    j.raw("{").k("header"); header(d, hs, he, &mut j);
    j.k("layers"); layers(d, ts, te, &mut j);
    j.k("ltypes"); ltypes(d, ts, te, max_dashes, &mut j);
    j.k("layerHandles"); handles(d, ts, te, "LAYER", &mut j);
    j.k("styles"); styles(d, ts, te, &mut j);
    j.k("blockRecords"); block_records(d, ts, te, &mut j);
    j.raw("}");
    crate::set_result(j.s.into_bytes());
    0
}
