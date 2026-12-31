// 【追加 0.10946】ボーリング交換用データ (BEDnnnn.XML) の柱状図に要る値の読み (src/app/formats/geotech/boring-draw.ts の readBoring・soilKind・
// bands・codeMap・ymd。0.10945 までは TypeScript で、tests/unit/ref/boring-draw-ts.ts に凍結)。XML は xml.rs で読み (DOMParser の代わり)、
// 標題・孔口標高・地層 (版ごとの要素名)・色調・観察記事・相対密度/稠度・N 値・試料・孔内水位・岩盤の欄・削孔角度の cos を JSON で返す。
// JS (boring-draw.ts) は JSON で SVG の柱状図を描くだけ。数の読み (parseFloat)・数の字 (String)・Math.round・Math.cos は JS と同じにする。
use crate::geo::geotech::geodetic_name;
use crate::base::jsutil::js_num_str;
use crate::set_result;
use crate::geo::soil::{eq, kid, kids};
use crate::base::xml::{json_num, parse, trim, Child, Doc};

#[link(wasm_import_module = "env")]
unsafe extern "C" {
    fn js_cos(x: f64) -> f64;   // JS の Math.cos を呼ぶ (wasm の外の部品)
}

fn txt(d: &Doc, e: Option<usize>, name: &str) -> String {   // 要素 name の本文の文字列 (前後の空白を除く、無ければ空)
    match kid(d, e, name) { Some(k) => String::from_utf16_lossy(trim(&d.text(k))), None => String::new() }
}
/// parseFloat で有限なら Some
fn num(s: &str) -> Option<f64> { let v = crate::cad::sxf::sfc::parse_float(s); if v.is_finite() { Some(v) } else { None } }
fn or<'a>(a: String, b: impl FnOnce() -> String) -> String { if a.is_empty() { b() } else { a } }   // a が空なら b
/// Math.round
fn js_round(x: f64) -> f64 { let f = x.floor(); if x - f >= 0.5 { f + 1.0 } else { f } }
fn jstr(out: &mut String, s: &str) { crate::base::xml::json_str(out, &s.encode_utf16().collect::<Vec<u16>>()) }   // 文字列を JSON の文字列として足す

/// soilKind: 土質名と記号から、模様の種類を大づかみに決める
pub(crate) fn soil_kind(name: &str, sym: &str) -> &'static str {
    const SOILWORD: [&str; 18] = ["礫", "粘土", "粘性土", "シルト", "泥", "砂", "岩", "ローム", "火山灰", "軽石", "凝灰", "腐植", "泥炭", "有機", "埋土", "盛土", "埋め土", "造成"];
    let has = |s: &str, ws: &[&str]| ws.iter().any(|w| s.contains(w));
    // full.split(/混じり|混り|まじり|質/)
    let mut parts: Vec<&str> = Vec::new();
    let (mut st, mut i) = (0, 0);
    while i < name.len() {
        if !name.is_char_boundary(i) { i += 1; continue; }
        let rest = &name[i..];
        if let Some(sep) = ["混じり", "混り", "まじり", "質"].iter().find(|s| rest.starts_with(**s)) { parts.push(&name[st..i]); i += sep.len(); st = i; } else { i += 1; }
    }
    parts.push(&name[st..]);
    let parts: Vec<&str> = parts.into_iter().filter(|p| has(p, &SOILWORD)).collect();
    let n = parts.last().copied().unwrap_or(name);
    if has(n, &["埋土", "盛土", "埋め土", "造成"]) { return "fill"; }
    if has(n, &["腐植", "泥炭", "有機"]) { return "org"; }
    if n.contains("礫") && !n.contains("礫岩") { return "gravel"; }
    if has(n, &["粘土", "粘性土"]) { return "clay"; }
    if (n.contains("シルト") || n.contains("泥")) && !n.contains("泥岩") { return "silt"; }
    if n.contains("砂") && !n.contains("砂岩") { return "sand"; }
    if has(n, &["岩", "ローム", "火山灰", "軽石", "凝灰"]) { return if has(n, &["ローム", "火山灰", "軽石"]) { "silt" } else { "rock" }; }
    let c: String = sym.to_uppercase().chars().filter(|c| c.is_ascii_uppercase()).collect();
    match c.chars().next() {
        Some('B') | Some('F') => "fill",
        Some('G') => "gravel",
        Some('S') => "sand",
        Some('M') => "silt",
        Some('C') => "clay",
        Some('O') | Some('P') => "org",
        Some('R') => "rock",
        _ => "other",
    }
}

struct Band { top: f64, bottom: f64, text: String }
/// bands: 下端深度だけを持つ帯の並びを、上端 (1 つ前の下端、先頭は 0) と下端をもつ帯にする
fn bands(d: &Doc, root: Option<usize>, tag: &str, pick: &dyn Fn(usize) -> Option<String>) -> Vec<Band> {
    let mut out = Vec::new();
    let mut prev = 0.0;
    for e in kids(d, root, Some(tag)) {
        let Some(bottom) = num(&txt(d, Some(e), &format!("{tag}_下端深度"))) else { continue };
        if let Some(text) = pick(e) { out.push(Band { top: prev, bottom, text }); }
        prev = bottom;
    }
    out
}
/// codeMap: 判定表 (コード→記号)。getElementsByTagName (名前は接頭辞ごと、文書の順) で探す
fn code_map(d: &Doc, root: usize, prefix: &str) -> Vec<(String, String)> {
    let want: Vec<u16> = format!("{prefix}判定表_コード").encode_utf16().collect();
    let mut m: Vec<(String, String)> = Vec::new();
    let mut st: Vec<usize> = vec![root];
    let mut order: Vec<usize> = Vec::new();
    while let Some(x) = st.pop() {
        if x != root && d.els[x].qname == want { order.push(x); }
        for c in d.els[x].kids.iter().rev() { if let Child::E(k) = c { st.push(*k); } }
    }
    for c in order {
        let sym = d.els[c].parent.map_or_default(|p| txt(d, Some(p), &format!("{prefix}判定表_記号")));
        let code = String::from_utf16_lossy(trim(&d.text(c)));
        if !code.is_empty() && !sym.is_empty() && !m.iter().any(|x| x.0 == code) { m.push((code, sym)); }
    }
    m
}
/// ymd: 年月日 (1 つの要素か、年・月・日の 3 つ)
fn ymd(d: &Doc, e: Option<usize>, pre: &str) -> String {
    let one = txt(d, e, &format!("{pre}年月日"));
    if !one.is_empty() { return one; }
    let (y, m, dd) = (txt(d, e, &format!("{pre}年")), txt(d, e, &format!("{pre}月")), txt(d, e, &format!("{pre}日")));
    if y.is_empty() { return String::new(); }
    [y, m, dd].into_iter().filter(|s| !s.is_empty()).collect::<Vec<_>>().join("-")
}

fn bands_json(out: &mut String, bs: &[Band]) {   // 層の並びを JSON の配列で足す
    out.push('[');
    for (i, b) in bs.iter().enumerate() {
        if i > 0 { out.push(','); }
        out.push_str("{\"top\":"); json_num(out, b.top);
        out.push_str(",\"bottom\":"); json_num(out, b.bottom);
        out.push_str(",\"text\":"); jstr(out, &b.text);
        out.push('}');
    }
    out.push(']');
}

/// readBoring。0 = 読めた (RESULT に JSON。柱状図の形でなければ null)、-1 = XML として読めない
#[unsafe(no_mangle)]
pub unsafe extern "C" fn boring_read(ptr: *const u16, len: usize, depth_max: f64) -> i32 { unsafe {
    let s = if len == 0 { &[][..] } else { std::slice::from_raw_parts(ptr, len) };
    let d = parse(s);
    let Some(root) = d.root else { return -1 };
    if d.broken { return -1; }
    let out = read(&d, root, crate::base::xml::doctype_system(s), depth_max).unwrap_or_else(|| "null".into());
    set_result(out.into_bytes());
    0
}}

fn read(d: &Doc, root: usize, sys: Option<Vec<u16>>, depth_max: f64) -> Option<String> {   // ボーリング交換用データの XML から柱状図の中身を JSON にする (根の要素が違えば None)
    let in_depth = |v: f64| v.abs() <= depth_max;
    if !eq(&d.els[root].local, "ボーリング情報") { return None; }
    let r = Some(root);
    let t = kid(d, r, "標題情報");
    let core = kid(d, r, "コア情報")?;
    let c = Some(core);
    let (base, info) = (kid(d, t, "ボーリング基本情報"), kid(d, t, "調査基本情報"));
    let elev = num(&txt(d, base, "孔口標高"));
    // 様式の版 (DTD_version、無ければ DOCTYPE の BEDnnnn.DTD)
    let sys = String::from_utf16_lossy(&sys.unwrap_or_default());
    let dm = {
        let b = sys.as_bytes();
        let mut v = None;
        for i in 0..b.len() {
            if i + 11 > b.len() { break; }
            let w = &b[i..i + 11];
            if w[..3].eq_ignore_ascii_case(b"BED") && w[3..7].iter().all(|c| c.is_ascii_digit()) && w[7] == b'.' && w[8..].eq_ignore_ascii_case(b"DTD") {
                let n = |c: u8| (c - b'0') as f64;
                v = Some((n(w[3]) * 10.0 + n(w[4])) + (n(w[5]) * 10.0 + n(w[6])) / 100.0);
                break;
            }
        }
        v
    };
    let va = d.attr(root, &"DTD_version".encode_utf16().collect::<Vec<u16>>()).map_or_default(String::from_utf16_lossy);
    let pv = crate::cad::sxf::sfc::parse_float(&va);
    let ver = if pv != 0.0 && !pv.is_nan() { pv } else { dm.unwrap_or(0.0) };
    let old_bed = ver > 0.0 && ver < 4.0;
    let total_len = or(txt(d, base, "総削孔長"), || txt(d, base, "総掘進長"));
    let mut head: Vec<(String, String)> = Vec::new();
    let mut add = |k: &str, v: String| { if !v.is_empty() { head.push((k.into(), v)); } };
    add("調査名", txt(d, info, "調査名"));
    add("事業・工事名", txt(d, info, "事業工事名"));
    add("ボーリング名", txt(d, info, "ボーリング名"));
    add("孔口標高", elev.map_or_default(|v| js_num_str(v) + " m (T.P.)"));
    add("総削孔長", if total_len.is_empty() { String::new() } else { total_len.clone() + " m" });
    let ang = or(txt(d, base, "角度"), || txt(d, base, "掘進角度"));
    let dir = or(or(txt(d, base, "方位"), || txt(d, base, "掘進方位")), || txt(d, base, "掘進方向"));
    if !ang.is_empty() { add("削孔の向き", format!("角度 {}°{}", ang, if dir.is_empty() { String::new() } else { format!("、方位 {dir}°") })); }
    let ll = kid(d, t, "経度緯度情報");
    if ll.is_some() {
        add("経度・緯度", format!("東経 {}°{}′{}″、北緯 {}°{}′{}″", txt(d, ll, "経度_度"), txt(d, ll, "経度_分"), txt(d, ll, "経度_秒"), txt(d, ll, "緯度_度"), txt(d, ll, "緯度_分"), txt(d, ll, "緯度_秒")));
    }
    let g = or(or(txt(d, ll, "測地系"), || txt(d, base, "測地系")), || txt(d, t, "測地系"));
    add("測地系", geodetic_name(&g.encode_utf16().collect::<Vec<u16>>()));
    let loc: Vec<String> = kids(d, t, Some("ローカル座標")).into_iter().map(|x| format!("{} {}", txt(d, Some(x), "座標定義"), txt(d, Some(x), "座標"))).filter(|s| !crate::base::jsutil::js_trim(s).is_empty()).collect();
    add("ローカル座標", loc.join("、"));
    add("調査位置", txt(d, kid(d, t, "調査位置"), "調査位置住所"));
    add("発注機関", txt(d, kid(d, t, "発注機関"), "発注機関名称"));
    let per = kid(d, t, "調査期間");
    add("調査期間", if per.is_some() { [ymd(d, per, "調査期間_開始"), ymd(d, per, "調査期間_終了")].into_iter().filter(|s| !s.is_empty()).collect::<Vec<_>>().join(" 〜 ") } else { String::new() });
    add("調査会社", txt(d, kid(d, t, "調査会社"), "調査会社_名称"));

    // 地層
    struct Layer { top: f64, bottom: f64, text: String, sym: String, kind: &'static str }
    let mut layers: Vec<Layer> = Vec::new();
    let mut prev = 0.0;
    let l = "工学的地質区分名現場土質名";
    for e in kids(d, c, Some(l)) {
        let Some(bottom) = num(&txt(d, Some(e), &format!("{l}_下端深度"))) else { continue };
        let (name, sym) = (txt(d, Some(e), &format!("{l}_{l}")), txt(d, Some(e), &format!("{l}_{l}記号")));
        let kind = soil_kind(&name, &sym);
        layers.push(Layer { top: prev, bottom, text: name, sym, kind });
        prev = bottom;
    }
    for (o, bt, nm, sy) in [
        ("土質岩種区分", "土質岩種区分_下端深度", "土質岩種区分_土質岩種区分1", "土質岩種区分_土質岩種記号1"),
        ("岩石土区分", "岩石土区分_下端深度", "岩石土区分_岩石土名", "岩石土区分_岩石土記号"),
        ("地質区分", "地質区分_深度", "地質区分_地質名称1", "地質区分_地質記号1"),
    ] {
        if !layers.is_empty() { break; }
        for e in kids(d, c, Some(o)) {
            let Some(bottom) = num(&txt(d, Some(e), bt)) else { continue };
            let (name, sym) = (txt(d, Some(e), nm), txt(d, Some(e), sy));
            let kind = soil_kind(&name, &sym);
            layers.push(Layer { top: prev, bottom, text: name, sym, kind });
            prev = bottom;
        }
    }
    let colors = bands(d, c, "色調", &|e| Some(or(txt(d, Some(e), "色調_色調名"), || txt(d, Some(e), "色調_状態"))));
    let mut notes: Vec<Band> = Vec::new();
    for e in kids(d, c, Some("観察記事")) {
        let (top, bottom) = (num(&txt(d, Some(e), "観察記事_上端深度")), num(&txt(d, Some(e), "観察記事_下端深度")));
        let text = txt(d, Some(e), "観察記事_記事").replace("¥n", "\n").replace("\\n", "\n");
        if let (Some(top), Some(bottom)) = (top, bottom) && !text.is_empty() && in_depth(top) && in_depth(bottom) { notes.push(Band { top, bottom, text }); }
    }
    let dens = bands(d, c, "相対密度稠度", &|e| {
        let (dd, dc, cc0, cc) = (txt(d, Some(e), "相対密度_状態"), txt(d, Some(e), "相対密度_コード"), txt(d, Some(e), "相対稠度_状態"), txt(d, Some(e), "相対稠度_コード"));
        let mut parts: Vec<String> = Vec::new();
        if !dd.is_empty() { parts.push(dd); } else if !dc.is_empty() && dc != "00" { parts.push(format!("密度 {dc}")); }
        if !cc0.is_empty() { parts.push(cc0); } else if !cc.is_empty() && cc != "00" { parts.push(format!("稠度 {cc}")); }
        if parts.is_empty() { None } else { Some(parts.join("\n")) }
    });
    struct Spt { depth: f64, hits: f64, pen: f64, plot: f64, label: String }   // 標準貫入試験 1 回 (深さ・打撃回数・貫入量・図に打つ値・表示の字)
    let mut spt: Vec<Spt> = Vec::new();
    for e in kids(d, c, Some("標準貫入試験")) {
        let (depth, hits, pen) = (num(&txt(d, Some(e), "標準貫入試験_開始深度")), num(&txt(d, Some(e), "標準貫入試験_合計打撃回数")), num(&txt(d, Some(e), "標準貫入試験_合計貫入量")));
        let (Some(depth), Some(hits)) = (depth, hits) else { continue };
        let p = match pen { None => 300.0, Some(v) => if old_bed { v * 10.0 } else { v } };
        let plot = if p > 0.0 && p < 300.0 { let v = hits * 300.0 / p; if v.is_nan() { v } else if 50.0 < v { 50.0 } else { v } } else { hits };
        let label = if p < 300.0 { format!("{}/{}", js_num_str(hits), js_num_str(js_round(p) / 10.0)) } else { js_num_str(hits) };
        spt.push(Spt { depth, hits, pen: p, plot, label });
    }
    struct Sample { top: f64, bottom: f64, no: String }   // 試料 1 つ (上端と下端の深さ・番号)
    let mut samples: Vec<Sample> = Vec::new();
    for sn in ["試料採取", "採取試料"] {
        if !samples.is_empty() { break; }
        for e in kids(d, c, Some(sn)) {
            let (top, bottom) = (num(&txt(d, Some(e), &format!("{sn}_上端深度"))), num(&txt(d, Some(e), &format!("{sn}_下端深度"))));
            if let (Some(top), Some(bottom)) = (top, bottom) { samples.push(Sample { top, bottom, no: txt(d, Some(e), &format!("{sn}_試料番号")) }); }
        }
    }
    struct Water { date: String, depth: Option<f64>, memo: String }   // 孔内水位 1 つ (測定日・深さ・備考)
    let water: Vec<Water> = kids(d, c, Some("孔内水位")).into_iter().map(|e| {
        let v = num(&txt(d, Some(e), "孔内水位_孔内水位"));
        Water { date: ymd(d, Some(e), "孔内水位_測定"), depth: v.filter(|&x| in_depth(x)), memo: txt(d, Some(e), "孔内水位_水位種別備考") }
    }).collect();
    // 岩盤の欄
    let mut rock: Vec<(String, Vec<Band>, bool)> = Vec::new();
    let rec = bands(d, c, "コア採取率", &|e| Some(txt(d, Some(e), "コア採取率_採取率")));
    if !rec.is_empty() { rock.push(("コア採取率 (%)".into(), rec, true)); }
    let rq = bands(d, c, "RQD", &|e| Some(txt(d, Some(e), "RQD_RQD")));
    if !rq.is_empty() { rock.push(("RQD (%)".into(), rq, true)); }
    // 欄の要素名は、BED0400・0500 の名前を先に、無ければ前の版の名前を読む
    for (names, label) in [(["岩級区分", ""], "岩級"), (["硬軟区分", ""], "硬軟"), (["風化の程度区分", "風化区分"], "風化"), (["割れ目の状態区分", "割れ目区分"], "割れ目"),
        (["熱水変質の程度区分", "変質区分"], "変質"), (["ボーリングコアの形状区分", "コア形状区分"], "コア形状")] {
        let tag = if names[1].is_empty() || !kids(d, c, Some(names[0])).is_empty() { names[0] } else { names[1] };
        let map = code_map(d, core, tag);
        let bs = bands(d, c, tag, &|e| { let v = txt(d, Some(e), &format!("{tag}_{tag}")); if v.is_empty() { None } else { Some(map.iter().find(|x| x.0 == v).map(|x| x.1.clone()).unwrap_or(v)) } });
        if !bs.is_empty() { rock.push((label.into(), bs, false)); }
    }
    // 破砕度 (BED0400・0500)。下端だけの欄と違い、上端と下端の深度を持つ
    let map = code_map(d, core, "破砕度");
    let mut crush: Vec<Band> = Vec::new();
    for e in kids(d, c, Some("破砕度")) {
        let (top, bottom) = (num(&txt(d, Some(e), "破砕度_上端深度")), num(&txt(d, Some(e), "破砕度_下端深度")));
        let v = txt(d, Some(e), "破砕度_破砕度");
        if let (Some(top), Some(bottom)) = (top, bottom) && !v.is_empty() && in_depth(top) && in_depth(bottom) {
            crush.push(Band { top, bottom, text: map.iter().find(|x| x.0 == v).map(|x| x.1.clone()).unwrap_or(v) });
        }
    }
    if !crush.is_empty() { rock.push(("破砕度".into(), crush, false)); }
    let mut last = 0.0f64;
    for v in layers.iter().map(|l| l.bottom).chain(spt.iter().map(|s| s.depth + 0.45)) { if v > last { last = v; } }
    let tl = num(&total_len).unwrap_or(0.0);
    let total = if tl > last { tl } else { last };
    if layers.is_empty() && spt.is_empty() && rock.is_empty() { return None; }
    let ang_n = num(&ang);
    let cos_a = match ang_n { Some(a) if (0.0..=180.0).contains(&a) => unsafe { js_cos(a * std::f64::consts::PI / 180.0) }, _ => 1.0 };

    let mut o = String::from("{\"head\":[");
    for (i, (k, v)) in head.iter().enumerate() { if i > 0 { o.push(','); } o.push('['); jstr(&mut o, k); o.push(','); jstr(&mut o, v); o.push(']'); }
    o.push_str("],\"total\":"); json_num(&mut o, total);
    o.push_str(",\"elev\":"); match elev { Some(v) => json_num(&mut o, v), None => o.push_str("null") }
    o.push_str(",\"layers\":[");
    for (i, l) in layers.iter().enumerate() {
        if i > 0 { o.push(','); }
        o.push_str("{\"top\":"); json_num(&mut o, l.top);
        o.push_str(",\"bottom\":"); json_num(&mut o, l.bottom);
        o.push_str(",\"text\":"); jstr(&mut o, &l.text);
        o.push_str(",\"sym\":"); jstr(&mut o, &l.sym);
        o.push_str(",\"kind\":\""); o.push_str(l.kind); o.push_str("\"}");
    }
    o.push_str("],\"colors\":"); bands_json(&mut o, &colors);
    o.push_str(",\"notes\":"); bands_json(&mut o, &notes);
    o.push_str(",\"dens\":"); bands_json(&mut o, &dens);
    o.push_str(",\"spt\":[");
    for (i, s) in spt.iter().enumerate() {
        if i > 0 { o.push(','); }
        o.push_str("{\"depth\":"); json_num(&mut o, s.depth);
        o.push_str(",\"hits\":"); json_num(&mut o, s.hits);
        o.push_str(",\"pen\":"); json_num(&mut o, s.pen);
        o.push_str(",\"plot\":"); json_num(&mut o, s.plot);
        o.push_str(",\"label\":"); jstr(&mut o, &s.label);
        o.push('}');
    }
    o.push_str("],\"samples\":[");
    for (i, s) in samples.iter().enumerate() {
        if i > 0 { o.push(','); }
        o.push_str("{\"top\":"); json_num(&mut o, s.top);
        o.push_str(",\"bottom\":"); json_num(&mut o, s.bottom);
        o.push_str(",\"no\":"); jstr(&mut o, &s.no);
        o.push('}');
    }
    o.push_str("],\"water\":[");
    for (i, w) in water.iter().enumerate() {
        if i > 0 { o.push(','); }
        o.push_str("{\"date\":"); jstr(&mut o, &w.date);
        o.push_str(",\"depth\":"); match w.depth { Some(v) => json_num(&mut o, v), None => o.push_str("null") }
        o.push_str(",\"memo\":"); jstr(&mut o, &w.memo);
        o.push('}');
    }
    o.push_str("],\"rock\":[");
    for (i, (label, bs, bar)) in rock.iter().enumerate() {
        if i > 0 { o.push(','); }
        o.push_str("{\"label\":"); jstr(&mut o, label);
        o.push_str(",\"bands\":"); bands_json(&mut o, bs);
        if *bar { o.push_str(",\"bar\":true"); }
        o.push('}');
    }
    o.push_str("],\"cosA\":"); json_num(&mut o, cos_a);
    o.push('}');
    Some(o)
}
