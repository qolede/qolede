// 【追加 0.10945】土質試験結果一覧表データ (SOILTESTLIST) とデータシート交換用データ (A1202_04 など) の読み
// (src/app/formats/geotech/soil-table.ts の soilVersion・soilUnit・readSoilList・readSheetBlock・SoilTable.sheet の見出し。
// 0.10944 までは TypeScript で、tests/unit/ref/soil-table-ts.ts に凍結)。XML は xml.rs で読み (DOMParser の代わり)、表にできる形を JSON で返す。
// JS (soil-table.ts) は JSON から表の要素を作るだけ。測地系のコードの名前 (geodeticName) は柱状図と分け合う (geotech.rs)。
use crate::set_result;
use crate::xml::{json_num, json_str, parse, trim, u, Child, Doc};
use std::collections::HashMap;

type S = Vec<u16>;   // UTF-16 の文字

/// 名前の比べ (xml.rs の eq は ASCII の名前だけなので、日本語の名前は UTF-16 にして比べる)
pub(crate) fn eq(a: &[u16], b: &str) -> bool { a.iter().copied().eq(b.encode_utf16()) }
/// 子の要素 (name を渡せばその局所名のものだけ)
pub(crate) fn kids(d: &Doc, e: Option<usize>, name: Option<&str>) -> Vec<usize> {
    let Some(e) = e else { return Vec::new() };
    d.els[e].kids.iter().filter_map(|c| match c { Child::E(k) if name.is_none_or(|n| eq(&d.els[*k].local, n)) => Some(*k), _ => None }).collect()
}
pub(crate) fn kid(d: &Doc, e: Option<usize>, name: &str) -> Option<usize> { kids(d, e, Some(name)).first().copied() }   // 要素 e の子のうち名前 name の最初のもの

fn has_kids(d: &Doc, e: usize) -> bool { d.els[e].kids.iter().any(|c| matches!(c, Child::E(_))) }   // 子の要素があるか
fn tx(d: &Doc, e: usize) -> S { trim(&d.text(e)).to_vec() }   // 要素の文字 (前後の空白を除く)
/// val: 子 name の textContent を trim したもの (無ければ '')
fn val(d: &Doc, e: Option<usize>, name: &str) -> S { kid(d, e, name).map(|k| tx(d, k)).unwrap_or_default() }
fn cat(parts: &[&[u16]]) -> S { let mut o = S::new(); for p in parts { o.extend_from_slice(p); } o }   // 文字の断片をつなぐ
fn js(s: &mut String, t: &[u16]) { json_str(s, t) }   // 文字を JSON の引用符つきで足す
fn jstr_list(s: &mut String, v: &[S]) { s.push('['); for (i, x) in v.iter().enumerate() { if i > 0 { s.push(','); } js(s, x); } s.push(']'); }   // 文字の並びを JSON の配列で足す
fn jpairs(s: &mut String, v: &[(S, S)]) { s.push('['); for (i, (a, b)) in v.iter().enumerate() { if i > 0 { s.push(','); } s.push('['); js(s, a); s.push(','); js(s, b); s.push(']'); } s.push(']'); }   // 文字の組の並びを JSON の配列で足す

/// 様式の版 (soilVersion)。DTD_version を parseFloat、無ければ DOCTYPE の ST0500.DTD から
fn version(d: &Doc, root: usize, sys: Option<&[u16]>) -> f64 {
    let a = d.attr(root, &u("DTD_version")).map(|v| String::from_utf16_lossy(v)).unwrap_or_default();
    let v = crate::sxf_sfc::parse_float(&a);
    if v > 0.0 { return v; }
    // /ST(\d)(\d{3})\.DTD/i
    let s = sys.unwrap_or(&[]);
    let dg = |c: u16| (0x30..=0x39).contains(&c);
    let ci = |c: u16, ch: u8| c < 0x80 && (c as u8).eq_ignore_ascii_case(&ch);
    for i in 0..s.len() {
        if i + 10 > s.len() { break; }
        let w = &s[i..i + 10];
        if ci(w[0], b'S') && ci(w[1], b'T') && w[2..6].iter().all(|&c| dg(c)) && w[6] == 0x2E && ci(w[7], b'D') && ci(w[8], b'T') && ci(w[9], b'D') {
            let n = |c: u16| (c - 0x30) as f64;
            return (n(w[2]) * 10.0 + n(w[3])) + (n(w[4]) * 10.0 + n(w[5])) / 100.0;
        }
    }
    0.0
}

const UNITS: &[(&str, &str)] = &[
    ("自然含水比", "%"), ("飽和度", "%"), ("石分", "%"), ("礫分", "%"), ("砂分", "%"), ("シルト分", "%"), ("粘土分", "%"), ("細粒分", "%"), ("最大粒径", "mm"), ("D50", "mm"), ("D10", "mm"),
    ("液性限界", "%"), ("塑性限界", "%"), ("塑性指数", ""), ("圧密降伏応力", "kN/m²"), ("体積圧縮係数", "m²/kN"), ("圧密係数", "cm²/d"), ("圧力範囲", "kN/m²"),
    ("一軸圧縮強さ", "kN/m²"), ("破壊ひずみ", "%"), ("せん断強さ_全応力", "kN/m²"), ("せん断抵抗角_全応力", "°"), ("せん断強さ_有効応力", "kN/m²"), ("せん断抵抗角_有効応力", "°"),
    ("最適含水比", "%"), ("膨張比", "%"), ("貫入試験後含水比", "%"), ("平均CBR", "%"), ("修正CBR", "%"), ("締固め度", "%"), ("コーン指数qc", "kN/m²"), ("上端深度", "m"), ("下端深度", "m"),
];
/// 項目の単位 (soilUnit)。版で変わる密度と透水係数は ver で (0 = 分からないときは出さない)
fn unit(name: &[u16], ver: f64) -> &'static str {
    let no = ver == 0.0 || ver.is_nan();
    if ["湿潤密度", "乾燥密度", "土粒子密度", "最大乾燥密度"].iter().any(|n| eq(name, n)) { return if no { "" } else if ver >= 5.0 { "Mg/m³" } else { "g/cm³" }; }
    if eq(name, "透水係数") { return if no { "" } else if ver >= 4.0 { "m/s" } else { "cm/s" }; }
    UNITS.iter().find(|(n, _)| eq(name, n)).map(|x| x.1).unwrap_or("")
}
/// -1 が決まった意味を持つ項目
fn sentinel(name: &[u16]) -> Option<&'static str> {
    [("D50", "算定不能"), ("D10", "算定不能"), ("均等係数", "算定不能"), ("液性限界", "NP"), ("塑性限界", "NP"), ("塑性指数", "NP")].iter().find(|(n, _)| eq(name, n)).map(|x| x.1)
}

struct Col { group: S, key: S, label: S, unit: &'static str }   // 一覧表の列 1 つ (試験の組・鍵・見出し・単位)

fn read_list(d: &Doc, root: usize, ver: f64, out: &mut String) {   // 土質試験結果一覧表データ (SOILTESTLIST) の標題情報と試験の一覧を読んで JSON にする
    let r = Some(root);
    let title = kid(d, r, "標題情報");
    let pos = kid(d, title, "位置情報").or(title);
    let mut head: Vec<(S, S)> = Vec::new();
    let mut add = |k: &str, v: S| { if !v.is_empty() { head.push((u(k), v)); } };
    for k in ["調査名", "整理年月日", "土質試験責任者", "整理担当者", "調査業者名", "発注機関名称", "試験機関名称"] { add(k, val(d, title, k)); }
    add("地点名", val(d, pos, "地点名"));
    add("フォルダ名", val(d, pos, "フォルダ名"));
    let dms = |n: &str| match kid(d, pos, n) {
        Some(x) => cat(&[&val(d, Some(x), &format!("{}_度", n)), &u("°"), &val(d, Some(x), &format!("{}_分", n)), &u("′"), &val(d, Some(x), &format!("{}_秒", n)), &u("″")]),
        None => S::new(),
    };
    add("経度", dms("経度"));
    add("緯度", dms("緯度"));
    add("測地系", u(&crate::geotech::geodetic_name(&val(d, pos, "測地系"))));
    let h = val(d, pos, "標高");
    add("標高", if h.is_empty() { h } else { cat(&[&h, &u(" m (T.P.)")]) });
    let mut local: Vec<S> = Vec::new();
    for c in kids(d, pos.or(r), Some("ローカル座標")) {
        let s = cat(&[&val(d, Some(c), "座標定義"), &u("="), &val(d, Some(c), "座標")]);
        if !eq(&s, "=") { local.push(s); }
    }
    add("ローカル座標", local.join(&u("、")[..]));

    let tests = kids(d, r, Some("試験情報"));
    let mut cols: Vec<Col> = Vec::new();
    let mut col_at: HashMap<S, usize> = HashMap::new();
    let mut rows_cells: Vec<HashMap<S, Vec<S>>> = Vec::new();
    fn walk(d: &Doc, e: usize, group: &S, sink: &mut HashMap<S, Vec<S>>, at: usize, cols: &mut Vec<Col>, col_at: &mut HashMap<S, usize>, ver: f64) {   // XML の要素 e を再帰してたどり、葉の値を列ごとに sink にためる (-1 は列の名前に応じた印の値に置き換える)
        let ch = kids(d, Some(e), None);
        if ch.is_empty() {
            let mut v = tx(d, e);
            if v.is_empty() { return; }
            let local = &d.els[e].local;
            if eq(&v, "-1") { if let Some(s) = sentinel(local) { v = u(s); } }
            let key = cat(&[group, &u("/"), local]);
            if !col_at.contains_key(&key) { col_at.insert(key.clone(), cols.len()); cols.push(Col { group: group.clone(), key: key.clone(), label: local.clone(), unit: unit(local, ver) }); }
            let a = sink.entry(key).or_default();
            while a.len() < at { a.push(S::new()); }
            if a.len() == at { a.push(v); } else if a[at].is_empty() { a[at] = v; } else { let mut x = a[at].clone(); x.push(0x20); x.extend_from_slice(&v); a[at] = x; }
            return;
        }
        for c in ch { walk(d, c, group, sink, at, cols, col_at, ver); }
    }
    for &t in &tests {
        let mut sink: HashMap<S, Vec<S>> = HashMap::new();
        let mut seen: HashMap<S, usize> = HashMap::new();
        for g in kids(d, Some(t), None) {
            let ln = d.els[g].local.clone();
            if eq(&ln, "その他") {
                let (nm, v) = (val(d, Some(g), "項目名"), val(d, Some(g), "試験値"));
                if nm.is_empty() && v.is_empty() { continue; }
                let key = cat(&[&u("その他/"), &nm]);
                if !col_at.contains_key(&key) {
                    col_at.insert(key.clone(), cols.len());
                    cols.push(Col { group: u("その他"), key: key.clone(), label: if nm.is_empty() { u("(項目名なし)") } else { nm.clone() }, unit: "" });
                }
                sink.entry(key).or_default().push(v);
            } else {
                let at = *seen.get(&ln).unwrap_or(&0);
                seen.insert(ln.clone(), at + 1);
                walk(d, g, &ln, &mut sink, at, &mut cols, &mut col_at, ver);
            }
        }
        rows_cells.push(sink);
    }
    let order = ["試料情報", "分類", "一般", "粒度", "コンシステンシー特性", "圧密", "一軸圧縮", "せん断", "締固め", "CBR", "コーン指数", "透水", "その他"];
    let rank = |g: &[u16]| order.iter().position(|o| eq(g, o)).unwrap_or(order.len());
    let mut idx: Vec<usize> = (0..cols.len()).collect();
    idx.sort_by_key(|&i| (rank(&cols[i].group), i));
    out.push_str("{\"kind\":\"list\",\"ver\":");
    json_num(out, ver);
    out.push_str(",\"head\":");
    jpairs(out, &head);
    out.push_str(",\"cols\":[");
    for (n, &i) in idx.iter().enumerate() {
        if n > 0 { out.push(','); }
        let c = &cols[i];
        out.push_str("{\"group\":"); js(out, &c.group);
        out.push_str(",\"key\":"); js(out, &c.key);
        out.push_str(",\"label\":"); js(out, &c.label);
        out.push_str(",\"unit\":"); js(out, &u(c.unit));
        out.push('}');
    }
    out.push_str("],\"rows\":[");
    for (n, s) in rows_cells.iter().enumerate() {
        if n > 0 { out.push(','); }
        let row: Vec<S> = idx.iter().map(|&i| s.get(&cols[i].key).map(|a| a.join(&[0x0A][..])).unwrap_or_default()).collect();
        jstr_list(out, &row);
    }
    out.push_str("],\"notes\":[");
    let mut notes: Vec<&str> = Vec::new();
    if tests.is_empty() { notes.push("試験情報が入っていません"); }
    if ver == 0.0 || ver.is_nan() { notes.push("様式の版が分からないため、透水係数・密度の単位は出していません"); }
    for (i, n) in notes.iter().enumerate() { if i > 0 { out.push(','); } js(out, &u(n)); }
    out.push(']');
}

struct Block { title: S, kv: Vec<(S, S)>, table: Option<(Vec<S>, Vec<Vec<S>>)>, blocks: Vec<Block> }
fn block_json(out: &mut String, b: &Block) {   // ブロックを JSON で足す
    out.push_str("{\"title\":"); js(out, &b.title);
    out.push_str(",\"kv\":"); jpairs(out, &b.kv);
    out.push_str(",\"blocks\":[");
    for (i, k) in b.blocks.iter().enumerate() { if i > 0 { out.push(','); } block_json(out, k); }
    out.push(']');
    if let Some((cols, rows)) = &b.table {
        out.push_str(",\"table\":{\"cols\":"); jstr_list(out, cols);
        out.push_str(",\"rows\":[");
        for (i, r) in rows.iter().enumerate() { if i > 0 { out.push(','); } jstr_list(out, r); }
        out.push_str("]}");
    }
    out.push('}');
}
/// isFlat: 1 行に畳める (同じ名前の要素を内側に繰り返さない)
fn is_flat(d: &Doc, e: usize) -> bool {
    let mut names: Vec<&S> = Vec::new();
    for c in kids(d, Some(e), None) {
        let ln = &d.els[c].local;
        if eq(ln, "グラフ") { return false; }
        let kc = has_kids(d, c);
        if names.contains(&ln) && kc { return false; }
        names.push(ln);
        if kc && !is_flat(d, c) { return false; }
    }
    true
}
/// flatTable: 入れ子を「親 子」の列名に平らにした表
fn flat_table(d: &Doc, list: &[usize]) -> (Vec<S>, Vec<Vec<S>>) {
    let mut cols: Vec<S> = Vec::new();
    let mut maps: Vec<HashMap<S, Vec<S>>> = Vec::new();
    fn walk(d: &Doc, x: usize, p: &S, cols: &mut Vec<S>, m: &mut HashMap<S, Vec<S>>) {   // 要素 x の子孫をたどって列の名前と値を集める
        for c in kids(d, Some(x), None) {
            let ln = &d.els[c].local;
            if has_kids(d, c) { walk(d, c, &cat(&[p, ln, &[0x20]]), cols, m); continue; }
            let k = cat(&[p, ln]);
            let v = tx(d, c);
            if !v.is_empty() && !cols.contains(&k) { cols.push(k.clone()); }
            m.entry(k).or_default().push(v);
        }
    }
    for &e in list { let mut m = HashMap::new(); walk(d, e, &S::new(), &mut cols, &mut m); maps.push(m); }
    let rows = maps.iter().map(|m| cols.iter().map(|c| m.get(c).map(|a| a.iter().filter(|x| !x.is_empty()).cloned().collect::<Vec<S>>().join(&u(", ")[..])).unwrap_or_default()).collect()).collect();
    (cols, rows)
}
/// readSheetBlock: データシートの要素の並びを見出しつきの塊にする
fn sheet_block(d: &Doc, e: usize, title: S, graphs: &mut u32) -> Block {
    let mut b = Block { title, kv: Vec::new(), table: None, blocks: Vec::new() };
    let mut groups: Vec<(S, Vec<usize>)> = Vec::new();
    for c in kids(d, Some(e), None) {
        let ln = &d.els[c].local;
        if eq(ln, "グラフ") { *graphs += 1; continue; }
        if let Some(g) = groups.iter_mut().find(|g| &g.0 == ln) { g.1.push(c); } else { groups.push((ln.clone(), vec![c])); }
    }
    for (name, list) in groups {
        if list.iter().all(|&c| !has_kids(d, c)) {
            let vs: Vec<S> = list.iter().map(|&c| tx(d, c)).filter(|v| !v.is_empty()).collect();
            if !vs.is_empty() { b.kv.push((name, vs.join(&u(", ")[..]))); }
            continue;
        }
        if list.len() == 1 { b.blocks.push(sheet_block(d, list[0], name, graphs)); continue; }
        if list.iter().all(|&c| is_flat(d, c)) {
            let t = flat_table(d, &list);
            if !t.1.is_empty() { b.blocks.push(Block { title: cat(&[&name, &u(&format!(" ({} 件)", list.len()))]), kv: Vec::new(), table: Some(t), blocks: Vec::new() }); }
        } else {
            for (i, &c) in list.iter().enumerate() { b.blocks.push(sheet_block(d, c, cat(&[&name, &u(&format!(" {}", i + 1))]), graphs)); }
        }
    }
    b
}

fn read_sheet(d: &Doc, root: usize, out: &mut String) {   // データシート交換用データ (A1202_04 など) の標題情報・試験名称・表のブロックを読んで JSON にする
    let r = Some(root);
    let title = kid(d, r, "標題情報");
    let mut name = val(d, title, "試験名称");
    if name.is_empty() {
        let mut ln = d.els[root].local.clone();
        let suf = u("データシート情報");
        if ln.ends_with(&suf) { ln.truncate(ln.len() - suf.len()); }
        name = ln.iter().map(|&c| if c == 0x5F { 0x30FB } else { c }).collect();
    }
    out.push_str("{\"kind\":\"sheet\",\"name\":"); js(out, &name);
    out.push_str(",\"head\":");
    if let Some(t) = title {
        let pos = kid(d, title, "位置情報");
        let mut pairs: Vec<(S, S)> = Vec::new();
        for c in kids(d, Some(t), None) { if !has_kids(d, c) { let v = tx(d, c); if !v.is_empty() { pairs.push((d.els[c].local.clone(), v)); } } }
        if pos.is_some() { for k in ["地点名", "フォルダ名", "標高", "試料番号", "試料連番", "上端深度", "下端深度"] { let v = val(d, pos, k); if !v.is_empty() { pairs.push((u(k), v)); } } }
        jpairs(out, &pairs);
    } else { out.push_str("null"); }
    let mut graphs = 0u32;
    out.push_str(",\"block\":");
    match kid(d, r, "試験情報") { Some(t) => { let b = sheet_block(d, t, S::new(), &mut graphs); block_json(out, &b); } None => out.push_str("null") }
    out.push_str(",\"graphs\":");
    out.push_str(&graphs.to_string());
}

/// 土質試験の XML (UTF-16) を読み、表にできる形を JSON で RESULT に。0 = 済み、-1 = XML として読めない (壊れている・根が無い)
#[no_mangle]
pub unsafe extern "C" fn soil_read(ptr: *const u16, len: usize) -> i32 {
    let s = if len == 0 { &[][..] } else { std::slice::from_raw_parts(ptr, len) };
    let d = parse(s);
    let Some(root) = d.root else { return -1 };
    if d.broken { return -1; }
    let mut out = String::new();
    if eq(&d.els[root].local, "SOILTESTLIST") {
        let sys = crate::xml::doctype_system(s);
        read_list(&d, root, version(&d, root, sys.as_deref()), &mut out);
    } else { read_sheet(&d, root, &mut out); }
    let comments: Vec<S> = kids(&d, Some(root), Some("コメント")).into_iter().map(|c| tx(&d, c)).filter(|v| !v.is_empty()).collect();
    out.push_str(",\"comments\":");
    jstr_list(&mut out, &comments);
    out.push('}');
    set_result(out.into_bytes());
    0
}
