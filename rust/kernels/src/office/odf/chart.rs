// 【追加 0.11321】OpenDocument のグラフ (office:chart) の読み (src/office-core/odf-chart.ts の readGrid・chartRange・cellsOf・readOdfChart) を移した。
// 0.11213 までの TypeScript は tests/unit/ref/odf-chart-11254-ts.ts。入力は content.xml と styles.xml の根の elTree の字 (dml_sp.rs の tree_doc。
// styles が無ければ空の字)、出力は OdfChart の JSON か null (RESULT)。表の値は 数・字・空 の 3 通り。
// 返り値 0 = 読めた (JSON か null)、-2 = JS で Array(小数) が RangeError になる所 (data-point の chart:repeated が整数でない)
use crate::office::common::dml_sp::tree_doc;
use crate::base::jsutil::{js_num_str, json_num_push};
use crate::office::ooxml::package::slice;
use crate::set_result;
use crate::base::xml::{eq, js_number, json_str, trim, u, Child, Doc};
use std::collections::BTreeMap;
use std::rc::Rc;

const ODT_DEPTH: usize = 64;
const CHART_ROWS: usize = 10000;
const CHART_VALUES: usize = 10000;
const CHART_SERIES: usize = 256;
const CHART_POINTS: usize = 200000;

#[derive(Clone)]
enum Cell { N, F(f64), S(Vec<u16>) }   // グラフの元の表のセル (N 無し・F 数・S 文字)
type Row = Rc<Vec<Cell>>;   // 表の 1 行 (繰り返しの行は同じ物を指す)
struct Grid { g: Vec<Row>, desc: BTreeMap<Vec<u16>, (usize, usize)> }   // グラフの元の表 (行と、名前の付いた範囲の位置)

// ---- 木 (局所名・属性は office-core/odf/xml.ts と同じ) ----
fn strip(q: &[u16]) -> &[u16] { match q.iter().position(|&c| c == 0x3A) { Some(k) => &q[k + 1..], None => q } }   // 名前から接頭辞を除く
fn lname(d: &Doc, e: usize) -> &[u16] { strip(&d.els[e].local) }   // 要素 e の局所名 (接頭辞を除く)
fn ch(d: &Doc, e: Option<usize>, name: &str) -> Vec<usize> {   // 要素 e の子のうち名前 name のもの
    let Some(e) = e else { return Vec::new() };
    d.els[e].kids.iter().filter_map(|c| match c { Child::E(k) if eq(lname(d, *k), name) => Some(*k), _ => None }).collect()
}
fn ch1(d: &Doc, e: Option<usize>, name: &str) -> Option<usize> { ch(d, e, name).first().copied() }   // 要素 e の子のうち名前 name の最初のもの
fn all(d: &Doc, e: Option<usize>) -> Vec<usize> {   // 要素 e の子要素すべて (直下だけ)
    let Some(e) = e else { return Vec::new() };
    d.els[e].kids.iter().filter_map(|c| match c { Child::E(k) => Some(*k), _ => None }).collect()
}
fn oattr<'a>(d: &'a Doc, e: Option<usize>, name: &str) -> Option<&'a [u16]> {   // 要素 e の属性 name (無ければ None)
    let e = e?;
    d.els[e].attrs.iter().find(|a| eq(strip(&a.local), name)).map(|a| &a.value[..])
}
/// ooxmlNum(v, d): 無い・空は既定、数でなければ既定
fn num(v: Option<&[u16]>, def: Option<f64>) -> Option<f64> {
    match v { None => def, Some([]) => def, Some(v) => { let n = js_number(v); if n.is_finite() { Some(n) } else { def } } }
}
fn clamp_rep(v: Option<&[u16]>) -> f64 { num(v, Some(1.0)).unwrap().min(1000.0).max(1.0) }   // くり返しの数を 1〜1000 にする (既定 1)

// ---- 書式の名前 → 性質 ----
type Props = BTreeMap<Vec<u16>, Vec<(Vec<u16>, Vec<u16>)>>;   // スタイルの名前 → 性質 (名前, 値) の並び
fn add_props(d: &Doc, root: Option<usize>, props: &mut Props) {   // automatic-styles・styles の style の属性を名前ごとに集めて props に入れる
    for sec in all(d, root) {
        let l = lname(d, sec);
        if !eq(l, "automatic-styles") && !eq(l, "styles") { continue; }
        for s in ch(d, Some(sec), "style") {
            let name = match oattr(d, Some(s), "name") { Some(n) if !n.is_empty() => n.to_vec(), _ => continue };
            let mut rec: Vec<(Vec<u16>, Vec<u16>)> = Vec::new();
            for p in all(d, Some(s)) { for a in &d.els[p].attrs { rec.push((strip(&a.local).to_vec(), a.value.clone())); } }
            props.insert(name, rec);
        }
    }
}
fn pget<'a>(rec: Option<&'a Vec<(Vec<u16>, Vec<u16>)>>, key: &str) -> Option<&'a [u16]> {   // 書式の記録 rec からキー key の値 (後のものが優先)
    rec?.iter().rev().find(|(k, _)| eq(k, key)).map(|(_, v)| &v[..])
}
fn st<'a>(d: &Doc, props: &'a Props, e: Option<usize>) -> Option<&'a Vec<(Vec<u16>, Vec<u16>)>> {   // 要素 e のスタイル名の書式の記録
    match oattr(d, e, "style-name") { Some(n) if !n.is_empty() => props.get(n), _ => None }
}

/// hex6 (prelude.ts)。先頭の # は付けて返す
fn hex6(s: Option<&[u16]>) -> Option<String> {
    let s = trim(s?);
    let hx = |x: &[u16]| x.iter().all(|&c| matches!(c, 0x30..=0x39 | 0x41..=0x46 | 0x61..=0x66));
    let up = |x: &[u16]| -> String { x.iter().map(|&c| (c as u8 as char).to_ascii_uppercase()).collect() };
    let b = if s.first() == Some(&0x23) { &s[1..] } else { s };
    if b.len() == 6 && hx(b) { return Some(format!("#{}", up(b))); }
    if s.len() == 8 && hx(s) { return Some(format!("#{}", up(&s[2..]))); }
    None
}

// ---- 範囲 ----
fn is_ws(c: u16) -> bool { crate::base::xml::js_ws(c) }   // JS の空白文字か
/// /^(?:'[^']*'|[^\s'])+/ の最初の一致 (無ければ空)
fn first_range(s: &[u16]) -> Vec<u16> {
    let t = trim(s);
    let mut i = 0;
    while i < t.len() {
        if t[i] == 0x27 {
            match t[i + 1..].iter().position(|&c| c == 0x27) { Some(k) => i += k + 2, None => break }
        } else if is_ws(t[i]) { break } else { i += 1 }
    }
    t[..i].to_vec()
}
fn norm_range(s: &[u16]) -> Vec<u16> {   // セル範囲の文字から $ と ' を除く
    let v: Vec<u16> = s.iter().copied().filter(|&c| c != 0x24 && c != 0x27).collect();
    trim(&v).to_vec()
}
/// 1 つの番地 → (行, 列) (0 始まり。行は 0 のとき -1 になりうる)
fn cell_pos(x: &[u16]) -> Option<(i64, i64)> {
    // x.replace(/^.*\./, '') : 最初の行の中の最後の . まで
    let line_end = x.iter().position(|&c| matches!(c, 0x0A | 0x0D | 0x2028 | 0x2029)).unwrap_or(x.len());
    let rest = match x[..line_end].iter().rposition(|&c| c == 0x2E) { Some(k) => &x[k + 1..], None => x };
    // /\$?([A-Za-z]{1,3})\$?(\d{1,7})$/ を左から探す
    for i in 0..rest.len() {
        let mut j = i;
        if rest[j] == 0x24 { j += 1; }
        let l0 = j;
        while j < rest.len() && (rest[j] as u8 as char).is_ascii_alphabetic() && rest[j] < 0x80 { j += 1; }
        let nl = j - l0;
        if !(1..=3).contains(&nl) { continue; }
        let l1 = j;
        if j < rest.len() && rest[j] == 0x24 { j += 1; }
        let d0 = j;
        while j < rest.len() && (0x30..=0x39).contains(&rest[j]) { j += 1; }
        if j != rest.len() || !(1..=7).contains(&(j - d0)) { continue; }
        let mut c: i64 = 0;
        for &ch in &rest[l0..l1] { c = c * 26 + ((ch as u8 as char).to_ascii_uppercase() as i64 - 64); }
        let r: i64 = rest[d0..].iter().fold(0i64, |a, &ch| a * 10 + (ch as i64 - 0x30));
        return Some((r - 1, c - 1));
    }
    None
}
/// "local-table.$B$2:.$B$5" ・ "'表 1'.B2:B5" → 控えの表の中の矩形 (r1, c1, r2, c2)
fn chart_range(s: Option<&[u16]>) -> Option<(i64, i64, i64, i64)> {
    let s = s?;
    if s.is_empty() { return None; }
    let first = first_range(s);
    let mut parts = first.split(|&c| c == 0x3A);
    let a = parts.next().unwrap_or(&[]);
    let b = parts.next();
    let p = cell_pos(a)?;
    let q = match b { Some(b) if !b.is_empty() => cell_pos(b)?, _ => p };
    Some((p.0.min(q.0), p.1.min(q.1), p.0.max(q.0), p.1.max(q.1)))
}
fn cells_of(gi: &Grid, s: Option<&[u16]>) -> Option<Vec<Cell>> {   // 格子 gi からセル範囲 s のセルの並びを取り出す
    let (r1, c1, r2, c2) = chart_range(s)?;
    let first = first_range(s?);
    let nr = norm_range(&first);
    let (r0, c0) = match gi.desc.get(&nr) {
        Some(&(r, c)) => (r as i64, c as i64),
        None => {
            let has_dot = first.contains(&0x2E);
            let starts = nr.first() == Some(&0x2E) || (nr.len() >= 12 && nr[..12].iter().zip("local-table.".bytes()).all(|(&a, b)| (a as u8 as char).to_ascii_lowercase() == b as char && a < 0x80));
            if has_dot && !starts { return None; }
            (r1, c1)
        }
    };
    let mut out: Vec<Cell> = Vec::new();
    let mut i = 0i64;
    while i <= r2 - r1 && r0 + i < gi.g.len() as i64 && out.len() < CHART_VALUES {
        let mut j = 0i64;
        while j <= c2 - c1 && out.len() < CHART_VALUES {
            let ri = r0 + i;
            let v = if ri < 0 { Cell::N } else {
                let row = &gi.g[ri as usize];
                let ci = c0 + j;
                if ci < 0 { Cell::N } else { row.get(ci as usize).cloned().unwrap_or(Cell::N) }
            };
            out.push(v);
            j += 1;
        }
        i += 1;
    }
    Some(out)
}

// ---- 控えの表 ----
fn read_grid(d: &Doc, t: Option<usize>) -> Grid {   // グラフの控えの表をセルの並びに (表が無ければ空)
    let mut gi = Grid { g: Vec::new(), desc: BTreeMap::new() };
    let Some(t) = t else { return gi };
    rows(d, t, 0, &mut gi);
    gi
}
fn rows(d: &Doc, p: usize, depth: usize, gi: &mut Grid) {   // 表の行を読んで格子 gi に足す (深さの上限あり)
    if depth > ODT_DEPTH { return; }
    for e in all(d, Some(p)) {
        let k = lname(d, e);
        if eq(k, "table-header-rows") || eq(k, "table-rows") || eq(k, "table-row-group") { rows(d, e, depth + 1, gi); continue; }
        if !eq(k, "table-row") { continue; }
        let rep = clamp_rep(oattr(d, Some(e), "number-rows-repeated"));
        let mut row: Vec<Cell> = Vec::new();
        for c in all(d, Some(e)) {
            let ck = lname(d, c);
            if !eq(ck, "table-cell") && !eq(ck, "covered-table-cell") { continue; }
            let cr = clamp_rep(oattr(d, Some(c), "number-columns-repeated"));
            let vt = oattr(d, Some(c), "value-type");
            let v = if vt.is_some_and(|t| eq(t, "float") || eq(t, "percentage") || eq(t, "currency")) {
                match num(oattr(d, Some(c), "value"), None) { Some(x) => Cell::F(x), None => Cell::N }
            } else {
                let mut p: Vec<u16> = Vec::new();
                for (n, x) in ch(d, Some(c), "p").into_iter().enumerate() { if n > 0 { p.push(0x0A); } p.extend(d.text(x)); }
                if p.is_empty() { Cell::N } else { Cell::S(p) }
            };
            let dd = ch1(d, ch1(d, Some(c), "g"), "desc");
            if let Some(dd) = dd {
                let t = d.text(dd);
                if !t.is_empty() { gi.desc.entry(norm_range(&t)).or_insert((gi.g.len(), row.len())); }
            }
            let mut i = 0.0;
            while i < cr && row.len() < 1000 { row.push(v.clone()); i += 1.0; }
        }
        let row = Rc::new(row);
        let mut i = 0.0;
        while i < rep && gi.g.len() < CHART_ROWS { gi.g.push(row.clone()); i += 1.0; }
    }
}

fn as_num(v: &Cell) -> Option<f64> {   // セルを数にする (数にならなければ None)
    match v {
        Cell::F(x) => Some(*x),
        Cell::S(s) => { if trim(s).is_empty() { return None; } let n = js_number(s); if n.is_finite() { Some(n) } else { None } }
        Cell::N => None,
    }
}
fn cell_str(v: &Cell) -> Vec<u16> { match v { Cell::N => Vec::new(), Cell::F(x) => u(&js_num_str(*x)), Cell::S(s) => s.clone() } }   // セルを文字にする
fn text_of(d: &Doc, e: Option<usize>) -> Vec<u16> {   // 要素 e の文字をつなぐ
    let mut out: Vec<u16> = Vec::new();
    for (n, p) in ch(d, e, "p").into_iter().enumerate() { if n > 0 { out.push(0x20); } out.extend_from_slice(trim(&d.text(p))); }
    out
}
fn strip_chart(v: &[u16]) -> &[u16] { if v.len() >= 6 && eq(&v[..6], "chart:") { &v[6..] } else { v } }   // 先頭の chart: を除く

struct Ser { name: Vec<u16>, values: Vec<Option<f64>>, xs: Option<Vec<Option<f64>>>, color: Option<String>, kind: Option<Vec<u16>>, marks: Option<bool>, line: Option<bool>, sizes: Option<Vec<Option<f64>>>, axis2: bool }   // 系列 1 つ (名前・値・横の値・色・種類・印と線を出すか・バブルの大きさ・第 2 軸か)

fn col(g: &[Row], c: usize) -> Vec<Cell> { g.iter().skip(1).map(|r| r.get(c).cloned().unwrap_or(Cell::N)).collect() }   // 行の並び g の c 列目 (見出しの行を除く)

fn push_opt_num(s: &mut String, v: Option<f64>) { match v { Some(x) => json_num_push(s, x), None => s.push_str("null") } }   // 数か null を JSON で足す
fn push_nums(s: &mut String, v: &[Option<f64>]) { s.push('['); for (i, x) in v.iter().enumerate() { if i > 0 { s.push(','); } push_opt_num(s, *x); } s.push(']'); }   // 数 (無いものは null) の並びを JSON の配列で足す

/// content・styles の根の elTree (styles は無ければ長さ 0) → OdfChart の JSON か null (RESULT)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn odf_chart_read(cp: *const u16, cn: usize, sp: *const u16, sn: usize) -> i32 { unsafe {
    let (cd, ctops) = tree_doc(slice(cp, cn));
    let croot = ctops.first().copied().flatten();
    let (sd, sroot) = if sn > 0 { let (d, t) = tree_doc(slice(sp, sn)); let r = t.first().copied().flatten(); (Some(d), r) } else { (None, None) };
    let Some(croot) = croot else { set_result(b"null".to_vec()); return 0 };
    // office:body/office:chart/chart:chart、または根そのものが chart
    let mut chart = Some(croot);
    for n in ["body", "chart", "chart"] { chart = ch1(&cd, chart, n); if chart.is_none() { break; } }
    if chart.is_none() && eq(lname(&cd, croot), "chart") { chart = Some(croot); }
    let Some(chart) = chart else { set_result(b"null".to_vec()); return 0 };
    let d = &cd;
    // 書式 (styles の後に content。同じ名前は後のものが勝つ)。props は 2 つの文書の名前で引くので別々に持って合わせる
    let mut props: Props = BTreeMap::new();
    if let Some(sd) = &sd { add_props(sd, sroot, &mut props); }
    add_props(d, Some(croot), &mut props);
    let kind: Vec<u16> = strip_chart(&oattr(d, Some(chart), "class").filter(|c| !c.is_empty()).map_or_else(|| u("chart:bar"), |c| c.to_vec())).to_vec();
    let plot = ch1(d, Some(chart), "plot-area");
    let pp = st(d, &props, plot);
    let tables = ch(d, Some(chart), "table");
    let tbl = tables.iter().copied().find(|&t| oattr(d, Some(t), "name").is_some_and(|n| eq(n, "local-table"))).or_else(|| tables.first().copied());
    let gi = read_grid(d, tbl);
    let g = &gi.g;
    let axes = ch(d, plot, "axis");
    let x_axis = axes.iter().copied().find(|&a| oattr(d, Some(a), "dimension").is_some_and(|v| eq(v, "x")));
    let y_axis = axes.iter().copied().find(|&a| oattr(d, Some(a), "dimension").is_some_and(|v| eq(v, "y")));
    let mut categories: Vec<Vec<u16>> = cells_of(&gi, oattr(d, ch1(d, x_axis, "categories"), "cell-range-address")).unwrap_or_default().iter().map(cell_str).collect();
    let mut series: Vec<Ser> = Vec::new();
    let (mut points, mut series_all) = (0usize, 0usize);
    let sers = ch(d, plot, "series");
    for (i, &s) in sers.iter().enumerate() {
        series_all += 1;
        if series.len() >= CHART_SERIES || points >= CHART_POINTS { continue; }
        let vals: Vec<Option<f64>> = cells_of(&gi, oattr(d, Some(s), "values-cell-range-address")).unwrap_or_else(|| col(g, i + 1)).iter().map(as_num).collect();
        let lab = cells_of(&gi, oattr(d, Some(s), "label-cell-address"));
        let label: Cell = match &lab { Some(l) => l.first().cloned().unwrap_or(Cell::N), None => g.first().and_then(|r| r.get(i + 1).cloned()).unwrap_or(Cell::N) };
        let dom = ch1(d, Some(s), "domain");
        let mut xs: Option<Vec<Option<f64>>> = dom.map(|dm| cells_of(&gi, oattr(d, Some(dm), "cell-range-address")).unwrap_or_else(|| col(g, 0)).iter().map(as_num).collect());
        let k = oattr(d, Some(s), "class").map(strip_chart).filter(|c| !c.is_empty()).map(|c| c.to_vec());
        // バブル (11.13): values は泡の面積の比、1 つ目の domain が y、2 つ目が x
        let mut vals = vals;
        let mut sizes = None;
        if eq(k.as_deref().unwrap_or(&kind), "bubble") && dom.is_some() {
            let x2 = ch(d, Some(s), "domain").get(1).map(|&dm| cells_of(&gi, oattr(d, Some(dm), "cell-range-address")).unwrap_or_else(|| col(g, 0)).iter().map(as_num).collect());
            let y = xs.take().unwrap_or_default();
            sizes = Some(std::mem::replace(&mut vals, y));
            xs = x2;
        }
        let axis2 = eq(&kind, "stock") && oattr(d, Some(s), "attached-axis").is_some_and(|v| eq(v, "secondary-y"));   // 出来高つきの株価は、値段が第 2 軸
        points += vals.len() + xs.as_ref().map_or(0, |x| x.len());
        let sp = st(d, &props, Some(s));
        let color = hex6(pget(sp, "fill-color")).or_else(|| hex6(pget(sp, "stroke-color")));
        let nm = match label { Cell::N => { let mut v = u("系列 "); v.extend(u(&(i + 1).to_string())); v } c => cell_str(&c) };
        let sym = pget(sp, "symbol-type").filter(|v| !v.is_empty());
        let stk = pget(sp, "stroke").filter(|v| !v.is_empty());
        series.push(Ser { name: nm, values: vals, xs, color, kind: k, marks: sym.map(|v| !eq(v, "none")), line: stk.map(|v| !eq(v, "none")), sizes, axis2 });
    }
    if series.is_empty() || series.iter().all(|s| s.values.is_empty()) {
        series.clear();
        points = 0;
        let head: Vec<Cell> = g.first().map_or_default(|r| (**r).clone());
        series_all = head.len().saturating_sub(1);
        let mut c = 1;
        while c < head.len() && !(series.len() >= CHART_SERIES || points >= CHART_POINTS) {
            points += g.len().saturating_sub(1);
            let nm = match &head[c] { Cell::N => { let mut v = u("系列 "); v.extend(u(&c.to_string())); v } x => cell_str(x) };
            series.push(Ser { name: nm, values: col(g, c).iter().map(as_num).collect(), xs: None, color: None, kind: None, marks: None, line: None, sizes: None, axis2: false });
            c += 1;
        }
        if categories.is_empty() { categories = col(g, 0).iter().map(cell_str).collect(); }
    }
    if categories.is_empty() { categories = (0..series.first().map_or(0, |s| s.values.len())).map(|i| u(&(i + 1).to_string())).collect(); }
    // 円グラフの点ごとの色 (chart:data-point。chart:repeated が整数でなければ JS の Array(n) は RangeError)
    let mut point_colors: Vec<Option<String>> = Vec::new();
    if let Some(&fs) = sers.first() {
        for dp in ch(d, Some(fs), "data-point") {
            let n = clamp_rep(oattr(d, Some(dp), "repeated"));
            if n.fract() != 0.0 { return -2; }
            let c = hex6(pget(st(d, &props, Some(dp)), "fill-color"));
            for _ in 0..(n as usize).min(CHART_VALUES - point_colors.len()) { point_colors.push(c.clone()); }   // 点の数の上限まで
        }
    }
    let circle = eq(&kind, "circle") || eq(&kind, "ring");
    let use_pc = circle && !series.is_empty() && point_colors.iter().any(|c| c.is_some());
    let leg = ch1(d, Some(chart), "legend");
    let mut o = String::new();
    o.push_str("{\"kind\":"); json_str(&mut o, &kind);
    let yes = |v: bool| if v { "true" } else { "false" };
    let tv = |k: &str, v: bool, o: &mut String| { o.push_str(",\""); o.push_str(k); o.push_str("\":"); o.push_str(yes(v)); };
    let is = |v: Option<&[u16]>, t: &str| v.is_some_and(|x| eq(x, t));
    tv("horizontal", is(pget(pp, "vertical"), "true"), &mut o);
    let pct = is(pget(pp, "percentage"), "true");
    tv("stacked", is(pget(pp, "stacked"), "true") || pct, &mut o);
    tv("percent", pct, &mut o);
    tv("lines", !is(pget(pp, "lines"), "false"), &mut o);
    let sym = pget(pp, "symbol-type").filter(|v| !v.is_empty());
    tv("symbols", !sym.is_some_and(|v| eq(v, "none")), &mut o);
    for (k, v) in [("title", text_of(d, ch1(d, Some(chart), "title"))), ("subtitle", text_of(d, ch1(d, Some(chart), "subtitle"))),
        ("xTitle", text_of(d, ch1(d, x_axis, "title"))), ("yTitle", text_of(d, ch1(d, y_axis, "title")))] {
        o.push_str(",\""); o.push_str(k); o.push_str("\":"); json_str(&mut o, &v);
    }
    o.push_str(",\"legend\":");
    match leg { None => o.push_str("null"), Some(l) => { let p = oattr(d, Some(l), "legend-position").filter(|v| !v.is_empty()).map_or_else(|| u("end"), |v| v.to_vec()); json_str(&mut o, &p); } }
    o.push_str(",\"categories\":[");
    for (i, c) in categories.iter().enumerate() { if i > 0 { o.push(','); } json_str(&mut o, c); }
    o.push_str("],\"series\":[");
    for (i, s) in series.iter().enumerate() {
        if i > 0 { o.push(','); }
        o.push_str("{\"name\":"); json_str(&mut o, &s.name);
        o.push_str(",\"values\":"); push_nums(&mut o, &s.values);
        o.push_str(",\"xs\":"); match &s.xs { Some(x) => push_nums(&mut o, x), None => o.push_str("null") }
        o.push_str(",\"color\":"); match &s.color { Some(c) => json_str(&mut o, &u(c)), None => o.push_str("null") }
        o.push_str(",\"kind\":"); match &s.kind { Some(k) => json_str(&mut o, k), None => o.push_str("null") }
        if let Some(m) = s.marks { o.push_str(",\"marks\":"); o.push_str(yes(m)); }
        if let Some(l) = s.line { o.push_str(",\"line\":"); o.push_str(yes(l)); }
        if let Some(z) = &s.sizes { o.push_str(",\"sizes\":"); push_nums(&mut o, z); }
        if s.axis2 { o.push_str(",\"axis2\":true"); }
        if i == 0 && use_pc {
            o.push_str(",\"pointColors\":[");
            for (j, c) in point_colors.iter().enumerate() { if j > 0 { o.push(','); } match c { Some(c) => json_str(&mut o, &u(c)), None => o.push_str("null") } }
            o.push(']');
        }
        o.push('}');
    }
    o.push(']');
    let px = |a: Option<&[u16]>| -> f64 { match a { Some(a) => crate::office::odf::ods::len_px(Some(&String::from_utf16_lossy(a))).filter(|v| *v != 0.0).unwrap_or(0.0), None => 0.0 } };
    o.push_str(",\"w\":"); json_num_push(&mut o, px(oattr(d, Some(chart), "width")));
    o.push_str(",\"h\":"); json_num_push(&mut o, px(oattr(d, Some(chart), "height")));
    // 株価 (11.20〜11.22、20.30): 始値と終値の箱と、上がった日・下がった日の箱の色
    if eq(&kind, "stock") {
        tv("candle", is(pget(pp, "japanese-candle-stick"), "true"), &mut o);
        for (key, el) in [("upColor", "stock-gain-marker"), ("downColor", "stock-loss-marker")] {
            if let Some(c) = hex6(pget(st(d, &props, ch1(d, plot, el)), "fill-color")) { o.push_str(",\""); o.push_str(key); o.push_str("\":"); json_str(&mut o, &u(&c)); }
        }
    }
    if series_all > series.len() { o.push_str(",\"seriesAll\":"); o.push_str(&series_all.to_string()); }
    o.push('}');
    set_result(o.into_bytes());
    0
}}
