//! 【追加 0.9991】Excel・Word・PowerPoint のグラフ (DrawingML の c:chartSpace) の読み (src/office-core/dml-chart.ts の readDmlChart・
//! dmlChartLabel・chartPartOfDrawing から移した。0.9981 までの TypeScript は tests/unit/ref/dml-chart-ts.ts)。
//! 結果は odf-chart の模型 (OdfChart) の JSON。項目の数値の表示形式 (NumFmt) だけは JS が当てる (catFmt に書式を返す)。
//! 色は office/ooxml/package.rs の dml_color (prelude.ts の dmlColor を移したもの)。

use crate::base::jsutil::js_num_str;
use crate::office::ooxml::package::{all, dml_color, kid, kids, lum_mod_off, oa, rel_id, root_ok, slice, theme_from_pairs, Theme, S};
use crate::set_result;
use crate::base::xml::{eq, json_num, json_str, js_number, parse, trim, u, Doc};
use crate::office::ooxml::xmlss::num;

struct Lim { values: f64, series: usize, points: f64 }
struct Bad;   // JS で例外になる所 (配列の長さが整数でない・既定の色が無い)。呼ぶ側は「描けない」枠にする

const KIND: [(&str, &str); 16] = [("barChart", "bar"), ("bar3DChart", "bar"), ("lineChart", "line"), ("line3DChart", "line"), ("stockChart", "line"), ("radarChart", "line"),
    ("surfaceChart", "line"), ("surface3DChart", "line"), ("areaChart", "area"), ("area3DChart", "area"), ("pieChart", "circle"), ("pie3DChart", "circle"),
    ("ofPieChart", "circle"), ("doughnutChart", "ring"), ("scatterChart", "scatter"), ("bubbleChart", "scatter")];
const NAME: [(&str, &str); 16] = [("barChart", "棒グラフ"), ("bar3DChart", "棒グラフ"), ("lineChart", "折れ線グラフ"), ("line3DChart", "折れ線グラフ"),
    ("pieChart", "円グラフ"), ("pie3DChart", "円グラフ"), ("ofPieChart", "円グラフ"), ("doughnutChart", "ドーナツグラフ"), ("areaChart", "面グラフ"), ("area3DChart", "面グラフ"),
    ("scatterChart", "散布図"), ("radarChart", "レーダーチャート"), ("bubbleChart", "バブルチャート"), ("stockChart", "株価チャート"),
    ("surfaceChart", "等高線グラフ"), ("surface3DChart", "等高線グラフ")];
const DEFAULT_ACCENTS: [&str; 6] = ["#4472C4", "#ED7D31", "#A5A5A5", "#FFC000", "#5B9BD5", "#70AD47"];

fn kind_of(n: &[u16]) -> Option<&'static str> { KIND.iter().find(|k| eq(n, k.0)).map(|k| k.1) }   // 要素名からグラフの種類を引く
fn starts(n: &[u16], p: &str) -> bool { n.len() >= p.len() && eq(&n[..p.len()], p) }   // 名前 n が p で始まるか
fn ends(n: &[u16], p: &str) -> bool { n.len() >= p.len() && eq(&n[n.len() - p.len()..], p) }   // 名前 n が p で終わるか
fn has_ci(n: &[u16], p: &str) -> bool {   // /p/i (p は小文字の ASCII)
    let l: Vec<u16> = n.iter().map(|&c| if (0x41..=0x5A).contains(&c) { c + 32 } else { c }).collect();
    let p = u(p);
    l.windows(p.len()).any(|w| w == &p[..])
}
fn val<'a>(d: &'a Doc, el: Option<usize>, name: &str) -> Option<&'a [u16]> { oa(d, kid(d, el, name), "val") }   // 要素 name の val 属性
fn flag(d: &Doc, el: Option<usize>, name: &str, dflt: bool) -> bool {   // 要素 name の真偽の値 (要素があって val が無ければ true、無ければ dflt)
    let Some(e) = kid(d, el, name) else { return dflt };
    match oa(d, Some(e), "val") { None => true, Some(v) => eq(v, "1") || eq(v, "true") }
}
fn is(v: Option<&[u16]>, s: &str) -> bool { v.is_some_and(|v| eq(v, s)) }   // v があって s と同じか
/// 子孫の要素を局所名で (文書の順)
fn desc(d: &Doc, el: Option<usize>, name: &str, out: &mut Vec<usize>) {
    let Some(e) = el else { return };
    let mut st: Vec<(Vec<usize>, usize)> = vec![(kids(d, Some(e), None), 0)];
    while let Some(top) = st.last_mut() {
        if top.1 >= top.0.len() { st.pop(); continue; }
        let c = top.0[top.1];
        top.1 += 1;
        if eq(&d.els[c].local, name) { out.push(c); }
        st.push((kids(d, Some(c), None), 0));
    }
}
#[derive(Clone)]
struct Labels { val: bool, pct: bool, cat: bool, ser: bool }
/// labelsOf: None = 指定なし (undefined)、Some(None) = 出さない (null)
fn labels_of(d: &Doc, e: Option<usize>) -> Option<Option<Labels>> {
    e?;
    if flag(d, e, "delete", false) { return Some(None); }
    let lb = Labels { val: flag(d, e, "showVal", false), pct: flag(d, e, "showPercent", false), cat: flag(d, e, "showCatName", false), ser: flag(d, e, "showSerName", false) };
    Some(if lb.val || lb.pct || lb.cat || lb.ser { Some(lb) } else { None })
}
/// chartAccent (i 番の既定の色。テーマの accent1〜6、7 個目からは暗く・明るく)。JS で例外になる所は Err
fn chart_accent(i: f64, th: Option<&Theme>) -> Result<Option<S>, Bad> {
    let m = i % 6.0;
    let key = u(&format!("accent{}", js_num_str(m + 1.0)));
    let tc = th.and_then(|t| t.colors.iter().find(|c| c.0 == key).map(|c| c.1.clone())).filter(|c| !c.is_empty());
    let base = tc.or_else(|| if m >= 0.0 && m.fract() == 0.0 && m < 6.0 { Some(u(DEFAULT_ACCENTS[m as usize])) } else { None });
    let round = (i / 6.0).floor() % 4.0;
    if round == 0.0 { return Ok(base); }
    let Some(b) = base else { return Err(Bad) };
    Ok(Some(if round == 1.0 { lum_mod_off(&b, 0.6, 0.0) } else if round == 2.0 { lum_mod_off(&b, 0.8, 0.2) } else { lum_mod_off(&b, 0.8, 0.0) }))
}
struct Cache { vals: Vec<Option<S>>, code: Option<S> }
/// cacheOf (値の控えを idx の順に)
fn cache_of(d: &Doc, r: Option<usize>, lim: &Lim) -> Result<Cache, Bad> {
    let empty = Cache { vals: Vec::new(), code: None };
    if r.is_none() { return Ok(empty); }
    let mut cache = None;
    for k in kids(d, r, None) {
        let n = &d.els[k].local;
        if eq(n, "strLit") || eq(n, "numLit") { cache = Some(k); break; }
        if eq(n, "strRef") || eq(n, "numRef") || eq(n, "multiLvlStrRef") { cache = kids(d, Some(k), None).into_iter().find(|&x| ends(&d.els[x].local, "Cache")); break; }
    }
    let Some(cache) = cache else { return Ok(empty) };
    let lvl = kid(d, Some(cache), "lvl");
    let src = lvl.unwrap_or(cache);
    let count = lim.values.min(0f64.max(num(val(d, Some(cache), "ptCount"), 0.0)));
    if count.fract() != 0.0 { return Err(Bad); }   // new Array(1.5) は RangeError
    let mut vals: Vec<Option<S>> = vec![None; count as usize];
    for pt in kids(d, Some(src), Some("pt")) {
        let i = num(oa(d, Some(pt), "idx"), -1.0);
        if i < 0.0 || i >= lim.values { continue; }
        while (vals.len() as f64) <= i { vals.push(None); }
        if i.fract() != 0.0 { continue; }   // vals[1.5] は配列の要素にならない
        let v = kid(d, Some(pt), "v");
        vals[i as usize] = v.map(|v| d.text(v));
    }
    Ok(Cache { vals, code: kid(d, Some(cache), "formatCode").map(|f| d.text(f)) })
}
fn to_num(s: &Option<S>) -> Option<f64> {   // 文字列を数にする (空や有限でない数は None)
    let s = s.as_ref()?;
    if trim(s).is_empty() { return None; }
    let n = js_number(s);
    if n.is_finite() { Some(n) } else { None }
}
fn join(parts: &[S], sep: &str) -> S { let sep = u(sep); let mut o = Vec::new(); for (i, p) in parts.iter().enumerate() { if i > 0 { o.extend_from_slice(&sep); } o.extend_from_slice(p); } o }   // sep を挟んでつなぐ
/// richText
fn rich_text(d: &Doc, el: Option<usize>, lim: &Lim) -> Result<S, Bad> {
    if el.is_none() { return Ok(Vec::new()); }
    let tx = kid(d, el, "tx").or(el);
    if let Some(rich) = kid(d, tx, "rich") {
        let ps: Vec<S> = kids(d, Some(rich), Some("p")).into_iter().map(|p| { let mut ts = Vec::new(); desc(d, Some(p), "t", &mut ts); ts.into_iter().flat_map(|t| d.text(t)).collect() }).collect();
        return Ok(trim(&join(&ps, " ")).to_vec());
    }
    let c: Vec<S> = cache_of(d, tx, lim)?.vals.into_iter().flatten().collect();
    if !c.is_empty() { return Ok(trim(&join(&c, " ")).to_vec()); }
    Ok(kid(d, tx, "v").map_or_default(|v| trim(&d.text(v)).to_vec()))
}
/// spColor (塗りか線の色)
fn sp_color(d: &Doc, sp: Option<usize>, th: Option<&Theme>, line_first: bool) -> Option<S> {
    sp?;
    let fill = || -> Option<S> {
        if let Some(s) = kid(d, sp, "solidFill") { return dml_color(d, Some(s), th, None).map(|c| c.0); }
        if let Some(g) = kid(d, sp, "gradFill") { let mut gs = Vec::new(); desc(d, Some(g), "gs", &mut gs); return dml_color(d, gs.first().copied(), th, None).map(|c| c.0); }
        None
    };
    let line = || -> Option<S> { let s = kid(d, kid(d, sp, "ln"), "solidFill")?; dml_color(d, Some(s), th, None).map(|c| c.0) };
    if line_first { line().or_else(fill) } else { fill().or_else(line) }
}

struct Ser { name: S, values: Vec<Option<f64>>, xs: Option<Vec<f64>>, color: Option<S>, kind: Option<&'static str>, stack_false: bool,   // 系列 1 つ (名前・値・横の値・色・種類・値の札・第 2 軸か・印と線の指定・点ごとの色)
    labels: Option<Labels>, axis2: bool, marks: Option<bool>, line_false: bool, point_colors: Option<Vec<Option<S>>> }

fn s_opt(s: &mut String, v: &Option<S>) { match v { Some(v) => json_str(s, v), None => s.push_str("null") } }   // 文字列があれば JSON の文字列、無ければ null で足す

/// readDmlChart (Ok(None) = グラフでない)。JSON を s に書く
fn read_chart(d: &Doc, th: Option<&Theme>, lim: &Lim, s: &mut String) -> Result<bool, Bad> {
    let Some(root) = d.root else { return Ok(false) };
    let rl = &d.els[root].local;
    let chart = if eq(rl, "chartSpace") { kid(d, Some(root), "chart") } else if eq(rl, "chart") { Some(root) } else { None };
    let plot = kid(d, chart, "plotArea");
    if chart.is_none() || plot.is_none() { return Ok(false); }
    let groups: Vec<usize> = kids(d, plot, None).into_iter().filter(|&k| kind_of(&d.els[k].local).is_some()).collect();
    if groups.is_empty() { return Ok(false); }
    let first = groups[0];
    let kind = kind_of(&d.els[first].local).unwrap();
    let bar_group = groups.iter().copied().find(|&g| starts(&d.els[g].local, "bar"));
    let grouping: S = val(d, Some(bar_group.unwrap_or(first)), "grouping").map_or_default(|v| v.to_vec());
    let horizontal = bar_group.is_some() && is(val(d, bar_group, "barDir"), "bar");
    let val_axes = kids(d, plot, Some("valAx"));
    let first_val: Option<S> = val_axes.first().and_then(|&a| val(d, Some(a), "axId")).map(|v| v.to_vec());
    let mut secondary: Vec<usize> = Vec::new();
    if val_axes.len() > 1 {
        for &g in &groups {
            let n = &d.els[g].local;
            if ["scatter", "bubble", "pie", "doughnut", "ofPie"].iter().any(|p| starts(n, p)) { continue; }
            let ids: Vec<Option<&[u16]>> = kids(d, Some(g), Some("axId")).into_iter().map(|a| oa(d, Some(a), "val")).collect();
            let v_ax = val_axes.iter().copied().find(|&a| { let x = val(d, Some(a), "axId"); ids.contains(&x) });
            if let Some(v) = v_ax && val(d, Some(v), "axId") != first_val.as_deref() && !flag(d, Some(v), "delete", false) { secondary.push(g); }
        }
    }
    let mut series: Vec<Ser> = Vec::new();
    let mut categories: Vec<S> = Vec::new();
    let mut cat_fmt: Option<S> = None;
    let (mut points, mut series_all, mut symbols, mut lines) = (0f64, 0usize, true, true);
    for &g in &groups {
        let gl = &d.els[g].local;
        let gk = kind_of(gl).unwrap();
        if eq(gl, "lineChart") && is(val(d, Some(g), "marker"), "0") { symbols = false; }
        if eq(gl, "scatterChart") { let st = val(d, Some(g), "scatterStyle").unwrap_or(&[]); if eq(st, "marker") || eq(st, "none") { lines = false; } }
        let line_like = gk == "line" || gk == "scatter";
        let g_stacked = val(d, Some(g), "grouping").is_some_and(|v| has_ci(v, "stacked"));
        for s0 in kids(d, Some(g), Some("ser")) {
            series_all += 1;
            if series.len() >= lim.series || points >= lim.points { continue; }
            let scatter = gk == "scatter";
            let v_ref = kid(d, Some(s0), if scatter { "yVal" } else { "val" });
            let c_ref = kid(d, Some(s0), if scatter { "xVal" } else { "cat" });
            let values: Vec<Option<f64>> = cache_of(d, v_ref, lim)?.vals.iter().map(to_num).collect();
            let mut xs: Option<Vec<Option<f64>>> = if scatter && c_ref.is_some() { Some(cache_of(d, c_ref, lim)?.vals.iter().map(to_num).collect()) } else { None };
            if xs.as_ref().is_some_and(|x| !x.iter().any(|v| v.is_some())) { xs = None; }
            let xs: Option<Vec<f64>> = xs.map(|x| x.iter().enumerate().map(|(i, v)| v.unwrap_or(i as f64 + 1.0)).collect());
            if categories.is_empty() && !scatter && c_ref.is_some() {
                let c = cache_of(d, c_ref, lim)?;
                let numeric = kids(d, c_ref, None).into_iter().any(|k| eq(&d.els[k].local, "numRef") || eq(&d.els[k].local, "numLit"));
                categories = c.vals.into_iter().map(|v| v.unwrap_or_default()).collect();
                cat_fmt = if numeric { c.code.filter(|x| !x.is_empty() && !eq(x, "General")) } else { None };
            }
            points += values.len() as f64 + xs.as_ref().map_or(0.0, |x| x.len() as f64);
            let sp = kid(d, Some(s0), "spPr");
            let idx = num(val(d, Some(s0), "idx"), series.len() as f64);
            let sym = val(d, kid(d, Some(s0), "marker"), "symbol");
            let mut name = rich_text(d, if kid(d, Some(s0), "tx").is_some() { Some(s0) } else { None }, lim)?;
            if name.is_empty() { name = u(&format!("系列 {}", series.len() + 1)); }
            let color = match sp_color(d, sp, th, line_like) { Some(c) => Some(c), None => chart_accent(idx, th)? };
            let mut one = Ser { name, values, xs, color, kind: if gk == kind { None } else { Some(gk) }, stack_false: !g_stacked,
                labels: None, axis2: secondary.contains(&g), marks: None, line_false: false, point_colors: None };
            let lb = labels_of(d, kid(d, Some(s0), "dLbls"));
            let lb_all = match lb { None => labels_of(d, kid(d, Some(g), "dLbls")), x => x };
            if let Some(Some(l)) = lb_all { one.labels = Some(l); }
            if line_like {
                if let Some(sy) = sym.filter(|x| !x.is_empty()) { one.marks = Some(!eq(sy, "none")); }
                if kid(d, kid(d, sp, "ln"), "noFill").is_some() { one.line_false = true; }
            }
            if gk == "circle" || gk == "ring" {
                let vary = flag(d, Some(g), "varyColors", true);
                let mut pc: Vec<Option<S>> = Vec::with_capacity(one.values.len());
                for i in 0..one.values.len() { pc.push(if vary { chart_accent(i as f64, th)? } else { one.color.clone() }); }
                for dp in kids(d, Some(s0), Some("dPt")) {
                    let i = num(val(d, Some(dp), "idx"), -1.0);
                    let c = sp_color(d, kid(d, Some(dp), "spPr"), th, false);
                    if i >= 0.0 && i < pc.len() as f64 && c.is_some() && i.fract() == 0.0 { pc[i as usize] = c; }
                }
                one.point_colors = Some(pc);
            }
            series.push(one);
        }
    }
    if !series.is_empty() && !series.iter().any(|s| s.values.iter().any(|v| v.is_some())) { return Ok(false); }
    if categories.is_empty() { cat_fmt = None; categories = (0..series.first().map_or(0, |s| s.values.len())).map(|i| u(&(i + 1).to_string())).collect(); }
    let t_el = kid(d, chart, "title");
    let mut title = if t_el.is_some() { rich_text(d, t_el, lim)? } else { Vec::new() };
    let auto_del = flag(d, chart, "autoTitleDeleted", t_el.is_none());
    if title.is_empty() && !auto_del && series_all == 1 && series.len() == 1 { title = series[0].name.clone(); }
    let axes: Vec<usize> = kids(d, plot, None).into_iter().filter(|&k| ends(&d.els[k].local, "Ax")).collect();
    let is_x = |a: usize| -> bool {
        if kind == "scatter" { let p = val(d, Some(a), "axPos").unwrap_or(&[]); eq(p, "b") || eq(p, "t") } else { eq(&d.els[a].local, "catAx") || eq(&d.els[a].local, "dateAx") }
    };
    let x_ax = axes.iter().copied().find(|&a| is_x(a));
    let y_ax = axes.iter().copied().find(|&a| eq(&d.els[a].local, "valAx") && !is_x(a));
    let ax_title = |a: Option<usize>| -> Result<S, Bad> { if a.is_some() && kid(d, a, "title").is_some() && !flag(d, a, "delete", false) { rich_text(d, kid(d, a, "title"), lim) } else { Ok(Vec::new()) } };
    let y2_ax = if !secondary.is_empty() { val_axes.iter().copied().find(|&a| val(d, Some(a), "axId") != first_val.as_deref() && !flag(d, Some(a), "delete", false)) } else { None };
    let blanks: S = val(d, chart, "dispBlanksAs").filter(|v| !v.is_empty()).map_or_else(|| u("gap"), |v| v.to_vec());
    let pie = kind == "circle" || kind == "ring";
    if !pie && kind != "scatter" && is(val(d, kid(d, x_ax, "scaling"), "orientation"), "maxMin") {
        categories.reverse();
    }
    // 【追加 0.13841】第 2 軸の系列は、第 2 の項目の軸があればその向きに従う (Excel と同じ。第 1 の項目の軸だけを反転した図で、第 2 の系列は反転しない)
    if !pie && kind != "scatter" {
        let flipped = |a: Option<usize>| is(val(d, kid(d, a, "scaling"), "orientation"), "maxMin");
        let x2_ax = axes.iter().copied().filter(|&a| is_x(a)).nth(1);
        let (first, second) = (flipped(x_ax), if x2_ax.is_some() { flipped(x2_ax) } else { flipped(x_ax) });
        for s in series.iter_mut() {
            if if s.axis2 { second } else { first } { s.values.reverse(); if let Some(p) = s.point_colors.as_mut() { p.reverse(); } }
        }
    }
    // 【追加 0.13811】値の軸の反転、散布図の横軸の反転、項目の軸の反転 (棒の並び・軸の文字の側・凡例の順に使う)
    let rev = |a: Option<usize>| is(val(d, kid(d, a, "scaling"), "orientation"), "maxMin");
    let (y_rev, x_rev, cat_rev) = (!pie && rev(y_ax), kind == "scatter" && rev(x_ax), !pie && kind != "scatter" && rev(x_ax));
    // 【追加 0.13831】第 2 軸の反転と、軸の文字を相手の軸の最大の側に置く指定 (目盛りの札の位置が high、または札が軸の隣で軸が最大で交わる)
    let far = |a: Option<usize>| !pie && match val(d, a, "tickLblPos") { Some(v) if eq(v, "high") => true, Some(v) if eq(v, "low") => false, _ => is(val(d, a, "crosses"), "max") };
    let (y2_rev, x_far, y_far) = (!pie && rev(y2_ax), far(x_ax), far(y_ax));
    let at = |w: &str| !pie && kind != "scatter" && is(val(d, x_ax, "crosses"), w);
    let (x_at_max, x_at_min) = (at("max"), at("min"));
    // 【追加 0.13841】軸の題は、札の位置ではなく軸の位置に合わせる (軸が相手の軸の最大で交わる指定)
    let end = |a: Option<usize>| !pie && is(val(d, a, "crosses"), "max");
    let (x_end, y_end) = (end(x_ax), end(y_ax));
    let ysc = kid(d, y_ax, "scaling");
    let yv = |n: &str| -> f64 { if ysc.is_some() && kid(d, ysc, n).is_some() { val(d, ysc, n).map_or(0.0, js_number) } else { f64::NAN } };
    let (y_min, y_max) = (yv("min"), yv("max"));
    // 【追加 0.13721】散布図は横軸も値の軸なので、最小・最大の指定を読む
    let xsc = kid(d, x_ax, "scaling");
    let xv = |n: &str| -> f64 { if kind == "scatter" && xsc.is_some() && kid(d, xsc, n).is_some() { val(d, xsc, n).map_or(0.0, js_number) } else { f64::NAN } };
    let (x_min, x_max) = (xv("min"), xv("max"));
    let leg = kid(d, chart, "legend");
    let lp: S = val(d, leg, "legendPos").filter(|v| !v.is_empty()).map_or_else(|| u("r"), |v| v.to_vec());
    // 書き出し
    s.push_str("{\"kind\":\""); s.push_str(kind);
    s.push_str("\",\"horizontal\":"); s.push_str(if horizontal { "true" } else { "false" });
    s.push_str(",\"stacked\":"); s.push_str(if has_ci(&grouping, "stacked") { "true" } else { "false" });
    s.push_str(",\"percent\":"); s.push_str(if eq(&grouping, "percentStacked") { "true" } else { "false" });
    s.push_str(",\"lines\":"); s.push_str(if lines { "true" } else { "false" });
    s.push_str(",\"symbols\":"); s.push_str(if symbols { "true" } else { "false" });
    s.push_str(",\"title\":"); json_str(s, &title);
    s.push_str(",\"subtitle\":\"\",\"xTitle\":"); json_str(s, &if pie { Vec::new() } else { ax_title(x_ax)? });
    s.push_str(",\"yTitle\":"); json_str(s, &if pie { Vec::new() } else { ax_title(y_ax)? });
    s.push_str(",\"legend\":");
    if leg.is_some() && !flag(d, leg, "delete", false) {
        let m = [("l", "start"), ("r", "end"), ("tr", "end"), ("t", "top"), ("b", "bottom")];
        s.push('"'); s.push_str(m.iter().find(|x| eq(&lp, x.0)).map_or("end", |x| x.1)); s.push('"');
    } else { s.push_str("null"); }
    s.push_str(",\"categories\":[");
    for (i, c) in categories.iter().enumerate() { if i > 0 { s.push(','); } json_str(s, c); }
    s.push_str("],\"series\":[");
    for (i, x) in series.iter().enumerate() {
        if i > 0 { s.push(','); }
        s.push_str("{\"name\":"); json_str(s, &x.name);
        s.push_str(",\"values\":[");
        for (j, v) in x.values.iter().enumerate() { if j > 0 { s.push(','); } match v { Some(v) => json_num(s, *v), None => s.push_str("null") } }
        s.push_str("],\"xs\":");
        match &x.xs { Some(xs) => { s.push('['); for (j, v) in xs.iter().enumerate() { if j > 0 { s.push(','); } json_num(s, *v); } s.push(']'); } None => s.push_str("null") }
        if let Some(c) = &x.color { s.push_str(",\"color\":"); json_str(s, c); }
        s.push_str(",\"kind\":"); match x.kind { Some(k) => { s.push('"'); s.push_str(k); s.push('"'); } None => s.push_str("null") }
        if x.stack_false { s.push_str(",\"stack\":false"); }
        if let Some(l) = &x.labels { s.push_str(&format!(",\"labels\":{{\"val\":{},\"pct\":{},\"cat\":{},\"ser\":{}}}", l.val, l.pct, l.cat, l.ser)); }
        if x.axis2 { s.push_str(",\"axis2\":true"); }
        if let Some(m) = x.marks { s.push_str(if m { ",\"marks\":true" } else { ",\"marks\":false" }); }
        if x.line_false { s.push_str(",\"line\":false"); }
        if let Some(pc) = &x.point_colors { s.push_str(",\"pointColors\":["); for (j, c) in pc.iter().enumerate() { if j > 0 { s.push(','); } s_opt(s, c); } s.push(']'); }
        s.push('}');
    }
    s.push_str("],\"w\":0,\"h\":0");
    if series_all > series.len() { s.push_str(",\"seriesAll\":"); s.push_str(&series_all.to_string()); }
    if !pie && y_min.is_finite() { s.push_str(",\"yMin\":"); json_num(s, y_min); }
    if !pie && y_max.is_finite() { s.push_str(",\"yMax\":"); json_num(s, y_max); }
    if y_rev { s.push_str(",\"yRev\":true"); }
    if x_rev { s.push_str(",\"xRev\":true"); }
    if cat_rev { s.push_str(",\"catRev\":true"); }
    if y2_rev { s.push_str(",\"y2Rev\":true"); }
    if x_far { s.push_str(",\"xFar\":true"); }
    if y_far { s.push_str(",\"yFar\":true"); }
    if x_end { s.push_str(",\"xEnd\":true"); }
    if y_end { s.push_str(",\"yEnd\":true"); }
    if x_at_max { s.push_str(",\"xAtMax\":true"); }
    if x_at_min { s.push_str(",\"xAtMin\":true"); }
    if x_min.is_finite() { s.push_str(",\"xMin\":"); json_num(s, x_min); }
    if x_max.is_finite() { s.push_str(",\"xMax\":"); json_num(s, x_max); }
    if !pie && (eq(&blanks, "gap") || eq(&blanks, "zero") || eq(&blanks, "span")) { s.push_str(",\"blanks\":"); json_str(s, &blanks); }
    if y2_ax.is_some() { let t = ax_title(y2_ax)?; if !t.is_empty() { s.push_str(",\"y2Title\":"); json_str(s, &t); } }
    if let Some(f) = &cat_fmt { s.push_str(",\"catFmt\":"); json_str(s, f); }
    s.push('}');
    Ok(true)
}
/// dmlChartLabel (描けないときの枠に出す種類の呼び名と題名)
fn label(d: Option<&Doc>, s: &mut String) {
    let (mut k, mut t) = ("グラフ", Vec::new());
    if let Some(d) = d {
        if let Some(pa) = all(d, "plotArea").first()
            && let Some(ty) = kids(d, Some(*pa), None).into_iter().find(|&x| ends(&d.els[x].local, "Chart")) { k = NAME.iter().find(|n| eq(&d.els[ty].local, n.0)).map_or("グラフ", |n| n.1); }
        if let Some(te) = all(d, "title").first() { let mut ts = Vec::new(); for x in all_in(d, *te, "t") { ts.extend(d.text(x)); } t = ts; }
    }
    s.push_str("\"kind\":\""); s.push_str(k); s.push_str("\",\"title\":"); json_str(s, &t);
}
/// el の中 (el は入れない) の局所名の合う子孫 (文書の順)
fn all_in(d: &Doc, el: usize, name: &str) -> Vec<usize> { let mut o = Vec::new(); desc(d, Some(el), name, &mut o); o }

/// グラフの部品の文字を読む。theme は JS のテーマの色 (名前と色を U+0001 で区切る)、has_theme = 0 ならテーマなし。
/// 結果は JSON {"chart": OdfChart | null, "bad": 例外になる所があったか, "kind", "title"}。部品が根から壊れていれば chart は null、kind・title は既定
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dml_chart(tp: *const u16, tn: usize, hp: *const u16, hn: usize, has_theme: u32, values: f64, series: u32, points: f64) -> i32 { unsafe {
    let d = parse(slice(tp, tn));
    let th = if has_theme != 0 { Some(theme_from_pairs(slice(hp, hn))) } else { None };
    let lim = Lim { values, series: series as usize, points };
    let ok = root_ok(&d).is_some();
    let mut s = String::from("{\"chart\":");
    let mut body = String::new();
    let r = if ok { read_chart(&d, th.as_ref(), &lim, &mut body) } else { Ok(false) };
    match r { Ok(true) => s.push_str(&body), Ok(false) => s.push_str("null"), Err(Bad) => s.push_str("null,\"bad\":true") }
    s.push(',');
    label(if ok { Some(&d) } else { None }, &mut s);
    s.push('}');
    set_result(s.into_bytes());
    0
}}
/// グラフシートの関係 Id: mode 0 = シートの部品 (根の子の drawing の r:id)、1 = 描画の部品 (グラフの名前空間の chart の r:id。chartPartOfDrawing)。
/// 見つからなければ結果は空、根から壊れていれば -1
#[unsafe(no_mangle)]
pub unsafe extern "C" fn ooxml_chart_ref(tp: *const u16, tn: usize, mode: u32) -> i32 { unsafe {
    let d = parse(slice(tp, tn));
    let Some(root) = root_ok(&d) else { return -1 };
    let el = if mode == 0 { kid(&d, Some(root), "drawing") } else {
        let ns = u("drawingml/2006/chart");
        all(&d, "chart").into_iter().find(|&c| d.els[c].ns.is_some_and(|n| d.nss[n].windows(ns.len()).any(|w| w == &ns[..])))
    };
    let mut s = String::new();
    if let Some(id) = rel_id(&d, el, "id") { s.push_str(&String::from_utf16_lossy(id)); }
    set_result(s.into_bytes());
    0
}}
