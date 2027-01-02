// 【追加 0.10754】図形の形 (経路)。
//   ・形の番号 (MSOSPT、[MS-ODRAW] 2.4.24) を DrawingML の既定図形の名前に写し、定義 (rust/kernels/src/office/common/preset_shapes.txt、ECMA-376 の
//     presetShapeDefinitions を写したもの。kernels と同じファイルを読む) の式で経路にする。調整値 (adjustValue ほか) は形の座標
//     (既定 21600) の値なので、DrawingML の 100000 の値に直す (角度の形は 度 × 65536 → 60000 分の 1 度)。
//   ・形の番号 0 (自由な形) は性質の頂点 (pVertices)・区切り (pSegmentInfo)・座標の範囲 (geoLeft・geoTop・geoRight・geoBottom) から作る
//     ([MS-ODRAW] の MSOPATHINFO: 上 3 ビットが種類、下 13 ビットが数)。
use std::collections::HashMap;
use std::fmt::Write as _;

static TABLE: &str = include_str!("../../kernels/src/office/common/preset_shapes.txt");
pub struct Def { a: Vec<(String, String)>, g: Vec<(String, String)>, p: Vec<(Vec<(String, String)>, String)> }   // 既定図形 1 つの定義 (調整値・計算式・経路)
static mut PRESETS: Option<HashMap<String, Def>> = None;
#[allow(static_mut_refs)]
fn presets() -> &'static HashMap<String, Def> {   // 決まった図形の式の表 (初めて使うときに読む)
    unsafe {
        PRESETS.get_or_insert_with(|| {
            let mut out: HashMap<String, Def> = HashMap::new();
            let mut cur = String::new();
            for line in TABLE.lines() {
                if let Some(n) = line.strip_prefix('#') { cur = n.to_string(); out.insert(cur.clone(), Def { a: vec![], g: vec![], p: vec![] }); continue; }
                let mut f = line.splitn(3, '\t');
                let (k, x, y) = (f.next().unwrap_or(""), f.next().unwrap_or(""), f.next().unwrap_or(""));
                let Some(d) = out.get_mut(&cur) else { continue };
                match k {
                    "a" => d.a.push((x.into(), y.into())),
                    "g" => d.g.push((x.into(), y.into())),
                    _ => d.p.push((x.split(',').filter(|s| !s.is_empty()).map(|s| { let (m, n) = s.split_once('=').unwrap_or((s, "")); (m.into(), n.into()) }).collect(), y.into())),
                }
            }
            out
        })
    }
}

/// 形の番号 → 既定図形の名前 (無いものは四角)
pub fn preset_name(t: u16) -> &'static str {
    match t {
        1 => "rect", 2 => "roundRect", 3 => "ellipse", 4 => "diamond", 5 => "triangle", 6 => "rtTriangle", 7 => "parallelogram", 8 => "trapezoid",
        9 => "hexagon", 10 => "octagon", 11 => "plus", 12 => "star5", 13 | 14 => "rightArrow", 15 => "homePlate", 16 => "cube",
        17 => "wedgeRoundRectCallout", 18 => "star16", 19 => "arc", 20 => "line", 21 => "plaque", 22 => "can", 23 => "donut",
        32 => "straightConnector1", 33 => "bentConnector2", 34 => "bentConnector3", 35 => "bentConnector4", 36 => "bentConnector5",
        37 => "curvedConnector2", 38 => "curvedConnector3", 39 => "curvedConnector4", 40 => "curvedConnector5",
        41 => "callout1", 42 => "callout2", 43 => "callout3", 44 => "accentCallout1", 45 => "accentCallout2", 46 => "accentCallout3",
        47 => "borderCallout1", 48 => "borderCallout2", 49 => "borderCallout3", 50 => "accentBorderCallout1", 51 => "accentBorderCallout2",
        52 => "accentBorderCallout3", 53 => "ribbon", 54 => "ribbon2", 55 => "chevron", 56 => "pentagon", 57 => "noSmoking", 58 => "star8",
        59 => "star16", 60 => "star32", 61 => "wedgeRectCallout", 62 => "wedgeRoundRectCallout", 63 => "wedgeEllipseCallout", 64 => "wave",
        65 => "foldedCorner", 66 => "leftArrow", 67 => "downArrow", 68 => "upArrow", 69 => "leftRightArrow", 70 => "upDownArrow",
        71 => "irregularSeal1", 72 => "irregularSeal2", 73 => "lightningBolt", 74 => "heart", 76 => "quadArrow", 77 => "leftArrowCallout",
        78 => "rightArrowCallout", 79 => "upArrowCallout", 80 => "downArrowCallout", 81 => "leftRightArrowCallout", 82 => "upDownArrowCallout",
        83 => "quadArrowCallout", 84 => "bevel", 85 => "leftBracket", 86 => "rightBracket", 87 => "leftBrace", 88 => "rightBrace",
        89 => "leftUpArrow", 90 => "bentUpArrow", 91 => "bentArrow", 92 => "star24", 93 => "stripedRightArrow", 94 => "notchedRightArrow",
        95 => "blockArc", 96 => "smileyFace", 97 => "verticalScroll", 98 => "horizontalScroll", 99 | 100 => "circularArrow", 101 => "uturnArrow",
        102 => "curvedRightArrow", 103 => "curvedLeftArrow", 104 => "curvedUpArrow", 105 => "curvedDownArrow", 106 => "cloudCallout",
        107 => "ellipseRibbon", 108 => "ellipseRibbon2", 109 => "flowChartProcess", 110 => "flowChartDecision", 111 => "flowChartInputOutput",
        112 => "flowChartPredefinedProcess", 113 => "flowChartInternalStorage", 114 => "flowChartDocument", 115 => "flowChartMultidocument",
        116 => "flowChartTerminator", 117 => "flowChartPreparation", 118 => "flowChartManualInput", 119 => "flowChartManualOperation",
        120 => "flowChartConnector", 121 => "flowChartPunchedCard", 122 => "flowChartPunchedTape", 123 => "flowChartSummingJunction",
        124 => "flowChartOr", 125 => "flowChartCollate", 126 => "flowChartSort", 127 => "flowChartExtract", 128 => "flowChartMerge",
        129 => "flowChartOfflineStorage", 130 => "flowChartOnlineStorage", 131 => "flowChartMagneticTape", 132 => "flowChartMagneticDisk",
        133 => "flowChartMagneticDrum", 134 => "flowChartDisplay", 135 => "flowChartDelay", 176 => "flowChartAlternateProcess",
        177 => "flowChartOffpageConnector", 178 => "callout1", 179 => "accentCallout1", 180 => "borderCallout1", 181 => "accentBorderCallout1",
        182 => "leftRightUpArrow", 183 => "sun", 184 => "moon", 185 => "bracketPair", 186 => "bracePair", 187 => "star4", 188 => "doubleWave",
        189 => "actionButtonBlank", 190 => "actionButtonHome", 191 => "actionButtonHelp", 192 => "actionButtonInformation",
        193 => "actionButtonForwardNext", 194 => "actionButtonBackPrevious", 195 => "actionButtonEnd", 196 => "actionButtonBeginning",
        197 => "actionButtonReturn", 198 => "actionButtonDocument", 199 => "actionButtonSound", 200 => "actionButtonMovie",
        _ => "rect",
    }
}
/// 調整値が角度の形
fn angle_shape(t: u16) -> bool { matches!(t, 19 | 95 | 99 | 100 | 183) }

/// 曲がった矢印 (形 102〜105) の旧形式の調整値 (21600 の座標。指定が無ければ旧形式の図形の型の既定) を、DrawingML の同じ形の
/// 調整値 (帯の太さ・矢じりの幅・長さ。短い辺に対する割合) に直して preset に渡す形 (21600 = 100000) で返す
pub fn curved_adj(t: u16, w: f64, h: f64, adj: &[Option<i32>; 8]) -> [Option<i32>; 8] {
    let a = adj[0].unwrap_or(12960) as f64;
    let b = adj[1].unwrap_or(19440) as f64;
    let c = adj[2].unwrap_or(if matches!(t, 102 | 105) { 14400 } else { 7200 }) as f64;
    let (across, along) = if t <= 103 { (h, w) } else { (w, h) };   // 帯の幅の向きの辺・矢じりの長さの向きの辺
    let ss = w.min(h).max(1e-9);
    let ah = if matches!(t, 102 | 105) { 21600.0 - c } else { c };
    let to = |v: f64, side: f64| Some((v.max(0.0) * side / ss).min(21600.0 * 4.0).round() as i32);
    let mut out = [None; 8];
    out[0] = to(2.0 * b - a - 21600.0, across);
    out[1] = to(21600.0 - a, across);
    out[2] = to(ah, along);
    out
}
/// 経路 1 本 (d・塗る (none でない)・線を引く)
pub struct Part { pub d: String, pub fill: bool, pub stroke: bool, pub shade: bool }   // shade: 少し暗く塗る面

fn num(s: &str, v: &HashMap<String, f64>) -> f64 { s.parse::<f64>().ok().unwrap_or_else(|| *v.get(s).unwrap_or(&0.0)) }   // 数か、名前の値
fn eval(f: &str, v: &HashMap<String, f64>) -> f64 {   // 図形の式 1 つを計算する
    const RAD: f64 = std::f64::consts::PI / 180.0 / 60000.0;
    let t: Vec<&str> = f.split_whitespace().collect();
    let n = |i: usize| t.get(i).map_or(0.0, |s| num(s, v));
    let (x, y, z) = (n(1), n(2), n(3));
    match t.first().copied().unwrap_or("") {
        "val" => x,
        "*/" => if z == 0.0 { 0.0 } else { x * y / z },
        "+-" => x + y - z,
        "+/" => if z == 0.0 { 0.0 } else { (x + y) / z },
        "?:" => if x > 0.0 { y } else { z },
        "abs" => x.abs(),
        "at2" => y.atan2(x) / RAD,
        "cat2" => x * z.atan2(y).cos(),
        "sat2" => x * z.atan2(y).sin(),
        "cos" => x * (y * RAD).cos(),
        "sin" => x * (y * RAD).sin(),
        "tan" => x * (y * RAD).tan(),
        "max" => x.max(y),
        "min" => x.min(y),
        "mod" => (x * x + y * y + z * z).sqrt(),
        "pin" => if y < x { x } else if y > z { z } else { y },
        "sqrt" => x.max(0.0).sqrt(),
        _ => 0.0,
    }
}
pub fn f(o: &mut String, x: f64) { let x = if x.is_finite() { (x * 100.0).round() / 100.0 } else { 0.0 }; let _ = write!(o, "{x}"); }   // 数を小数 2 桁までで足す

fn path_d(cmds: &str, v: &HashMap<String, f64>, sx: f64, sy: f64) -> String {   // 図形の道の指図を SVG の d にする
    const RAD: f64 = std::f64::consts::PI / 180.0 / 60000.0;
    let mut o = String::new();
    let (mut cx, mut cy, mut x0, mut y0) = (0.0, 0.0, 0.0, 0.0);
    for c in cmds.split(';') {
        let a: Vec<&str> = c.split_whitespace().collect();
        let Some(&op) = a.first() else { continue };
        let n = |i: usize| a.get(i).map_or(0.0, |s| num(s, v));
        let pt = |o: &mut String, x: f64, y: f64| { f(o, x); o.push(','); f(o, y); o.push(' '); };
        match op {
            "M" => { o.push('M'); pt(&mut o, n(1) * sx, n(2) * sy); cx = n(1) * sx; cy = n(2) * sy; x0 = cx; y0 = cy; }
            "L" => { o.push('L'); pt(&mut o, n(1) * sx, n(2) * sy); cx = n(1) * sx; cy = n(2) * sy; }
            "Q" => { o.push('Q'); for i in 0..2 { pt(&mut o, n(1 + i * 2) * sx, n(2 + i * 2) * sy); } cx = n(3) * sx; cy = n(4) * sy; }
            "C" => { o.push('C'); for i in 0..3 { pt(&mut o, n(1 + i * 2) * sx, n(2 + i * 2) * sy); } cx = n(5) * sx; cy = n(6) * sy; }
            "Z" => { o.push_str("Z "); cx = x0; cy = y0; }
            "A" => {
                // arcTo の角度は中心から見た向き。楕円の媒介変数の角度に直す (同じ周の中で。円と 90 度の倍数では同じ値)
                let (wr, hr, from, turn) = (n(1) * sx, n(2) * sy, n(3) * RAD, n(4) * RAD);
                if turn == 0.0 || !turn.is_finite() || !from.is_finite() { continue; }
                let par = |a: f64| { let p = (n(1).abs() * a.sin()).atan2(n(2).abs() * a.cos()); p + std::f64::consts::TAU * ((a - p) / std::f64::consts::TAU).round() };
                let (st, sw) = (par(from), par(from + turn) - par(from));
                let ox = cx - wr * st.cos();
                let oy = cy - hr * st.sin();
                let steps = if sw.abs() > std::f64::consts::PI * 1.5 { 2 } else { 1 };
                for i in 1..=steps {
                    let e = st + sw * i as f64 / steps as f64;
                    let (ex, ey) = (ox + wr * e.cos(), oy + hr * e.sin());
                    o.push('A'); f(&mut o, wr.abs()); o.push(','); f(&mut o, hr.abs());
                    o.push_str(if (sw / steps as f64).abs() > std::f64::consts::PI { " 0 1 " } else { " 0 0 " });
                    o.push_str(if sw > 0.0 { "1 " } else { "0 " });
                    pt(&mut o, ex, ey);
                    cx = ex; cy = ey;
                }
            }
            _ => {}
        }
    }
    o
}
/// 既定図形の経路。adj は形の調整値 (adjustValue 〜 adjust8Value、形の座標の値)
pub fn preset(t: u16, w: f64, h: f64, adj: &[Option<i32>; 8]) -> Vec<Part> {
    let Some(def) = presets().get(preset_name(t)) else { return rect(w, h) };
    let mut v: HashMap<String, f64> = HashMap::new();
    let (ss, ls) = (w.min(h), w.max(h));
    for (k, x) in [("l", 0.0), ("t", 0.0), ("r", w), ("b", h), ("w", w), ("h", h), ("hc", w / 2.0), ("vc", h / 2.0), ("ss", ss), ("ls", ls),
        ("cd2", 10800000.0), ("cd4", 5400000.0), ("cd8", 2700000.0), ("3cd4", 16200000.0), ("3cd8", 8100000.0), ("5cd8", 13500000.0), ("7cd8", 18900000.0)] { v.insert(k.into(), x); }
    for k in [2u32, 3, 4, 5, 6, 8, 10, 12, 32] { v.insert(format!("wd{k}"), w / k as f64); v.insert(format!("hd{k}"), h / k as f64); }
    for k in [2u32, 4, 6, 8, 16, 32] { v.insert(format!("ssd{k}"), ss / k as f64); }
    for (i, (k, fm)) in def.a.iter().enumerate() {
        let x = match adj.get(i).copied().flatten() {
            Some(a) if angle_shape(t) => a as f64 / 65536.0 * 60000.0,
            Some(a) if (a as i64).abs() <= 21600 * 4 => a as f64 / 21600.0 * 100000.0,
            _ => eval(fm, &v),
        };
        v.insert(k.clone(), x);
    }
    for (k, fm) in &def.g { let x = eval(fm, &v); v.insert(k.clone(), x); }
    let mut out = Vec::new();
    for (at, cmds) in &def.p {
        let g = |k: &str| at.iter().find(|x| x.0 == k).map(|x| x.1.as_str());
        let pw = g("w").and_then(|s| s.parse::<f64>().ok()).filter(|&x| x != 0.0);
        let ph = g("h").and_then(|s| s.parse::<f64>().ok()).filter(|&x| x != 0.0);
        let d = path_d(cmds, &v, pw.map_or(1.0, |p| w / p), ph.map_or(1.0, |p| h / p));
        if d.is_empty() { continue; }
        out.push(Part { d, fill: g("fill") != Some("none"), stroke: !matches!(g("stroke"), Some("false") | Some("0")), shade: g("fill") == Some("darkenLess") });
    }
    out
}
pub fn rect(w: f64, h: f64) -> Vec<Part> {   // 四角の形
    let mut d = String::from("M0,0 L");
    f(&mut d, w); d.push_str(",0 L"); f(&mut d, w); d.push(','); f(&mut d, h); d.push_str(" L0,"); f(&mut d, h); d.push_str(" Z");
    vec![Part { d, fill: true, stroke: true, shade: false }]
}

/// 自由な形 (頂点と区切り)。verts は (x, y) の並び (形の座標)、segs は MSOPATHINFO の並び。geo は座標の範囲 [左, 上, 右, 下]
pub fn custom(verts: &[(f64, f64)], segs: &[u16], geo: [f64; 4], w: f64, h: f64) -> Vec<Part> {
    let (gw, gh) = ((geo[2] - geo[0]).abs().max(1.0), (geo[3] - geo[1]).abs().max(1.0));
    let (sx, sy) = (w / gw, h / gh);
    let p = |i: usize| -> Option<(f64, f64)> { verts.get(i).map(|&(x, y)| ((x - geo[0]) * sx, (y - geo[1]) * sy)) };
    let mut o = String::new();
    let mut vi = 0usize;
    let mut fill = true;
    let mut stroke = true;
    let mut parts = Vec::new();   // 【追加 0.13371】終わりの命令 (0x8000) までを 1 つの部分にする (塗り・線の指定は部分ごと)
    let put = |o: &mut String, c: char, q: (f64, f64)| { o.push(c); f(o, q.0); o.push(','); f(o, q.1); o.push(' '); };
    let segs: Vec<u16> = if segs.is_empty() {
        // 区切りが無ければ、頂点を順に結んで閉じる
        let mut s = vec![0x4000u16];
        if verts.len() > 1 { s.push((verts.len() - 1) as u16); }
        s.push(0x6001); s.push(0x8000); s
    } else { segs.to_vec() };
    for &sg in &segs {
        let kind = sg >> 13;
        let cnt = (sg & 0x1FFF) as usize;
        let left = verts.len().saturating_sub(vi) + 1;   // 【追加】頂点を使い切った後は何も描かないので、そこで打ち切る (出力は同じ)
        match kind {
            0 => for _ in 0..cnt.max(1).min(left) { if let Some(q) = p(vi) { put(&mut o, 'L', q); } vi += 1; },   // 線
            1 => for _ in 0..cnt.max(1).min(left) {   // 曲線 (3 点ずつ)
                if let (Some(a), Some(b), Some(c)) = (p(vi), p(vi + 1), p(vi + 2)) { o.push('C'); for q in [a, b, c] { f(&mut o, q.0); o.push(','); f(&mut o, q.1); o.push(' '); } }
                vi += 3;
            },
            2 => { if let Some(q) = p(vi) { put(&mut o, 'M', q); } vi += 1; }   // 始め
            3 => o.push_str("Z "),   // 閉じる
            4 => {   // 終わり
                if !o.is_empty() { parts.push(Part { d: std::mem::take(&mut o), fill, stroke, shade: false }); }
                (fill, stroke) = (true, true);
            }
            5 => {   // 印 (escape): 種類は 8〜12 ビット目。頂点を使う数は種類で決まる
                let esc = (sg >> 8) & 0x1F;
                let n = (sg & 0xFF) as usize;
                match esc {
                    0xA => fill = false,
                    0xB => stroke = false,
                    // 頂点の種類の印 (数 0 なら次の区切りへの注記だけ)
                    0xC | 0xE | 0x10 | 0x12 => for _ in 0..n.min(left) { if let Some(q) = p(vi) { put(&mut o, 'L', q); } vi += 1; },
                    0xD | 0xF | 0x11 | 0x13 => for _ in 0..n.min(left) {
                        if let (Some(a), Some(b), Some(c)) = (p(vi), p(vi + 1), p(vi + 2)) { o.push('C'); for q in [a, b, c] { f(&mut o, q.0); o.push(','); f(&mut o, q.1); o.push(' '); } }
                        vi += 3;
                    },
                    0x9 => for _ in 0..n.max(1).min(left) {
                        if let (Some(a), Some(b)) = (p(vi), p(vi + 1)) { o.push('Q'); for q in [a, b] { f(&mut o, q.0); o.push(','); f(&mut o, q.1); o.push(' '); } }
                        vi += 2;
                    },
                    0x7 | 0x8 => for _ in 0..n.max(1).min(left) { if let Some(q) = p(vi) { put(&mut o, 'L', q); } vi += 1; },   // 楕円の 4 分の 1 (線で近く)
                    0x1 | 0x2 => { vi += 3 * n.max(1); }
                    0x3..=0x6 => for _ in 0..(n / 4).max(1).min(left) {
                        // 弧: 外の四角 (2 点)・始めの向きの点・終わりの向きの点。3・4 は反時計回り、5・6 は時計回り。4・6 は始めへ移る
                        if let (Some(a), Some(b), Some(st), Some(en)) = (p(vi), p(vi + 1), p(vi + 2), p(vi + 3)) {
                            let (cx, cy, rx, ry) = ((a.0 + b.0) / 2.0, (a.1 + b.1) / 2.0, ((b.0 - a.0) / 2.0).abs(), ((b.1 - a.1) / 2.0).abs());
                            if rx > 0.0 && ry > 0.0 {
                                let ang = |q: (f64, f64)| ((q.1 - cy) / ry).atan2((q.0 - cx) / rx);
                                let (t0, t1) = (ang(st), ang(en));
                                let at = |t: f64| (cx + rx * t.cos(), cy + ry * t.sin());
                                let cw = esc >= 5;
                                let mut sw = t1 - t0;
                                let tau = std::f64::consts::TAU;
                                if cw { while sw <= 0.0 { sw += tau; } } else { while sw >= 0.0 { sw -= tau; } }
                                put(&mut o, if esc == 4 || esc == 6 { 'M' } else { 'L' }, at(t0));
                                let e = at(t1);
                                o.push('A'); f(&mut o, rx); o.push(','); f(&mut o, ry);
                                o.push_str(if sw.abs() > std::f64::consts::PI { " 0 1 " } else { " 0 0 " });
                                o.push_str(if cw { "1 " } else { "0 " });
                                f(&mut o, e.0); o.push(','); f(&mut o, e.1); o.push(' ');
                            }
                        }
                        vi += 4;
                    },
                    _ => vi += n,
                }
            }
            _ => {}
        }
    }
    if !o.is_empty() { parts.push(Part { d: o, fill, stroke, shade: false }); }
    parts
}

/// 【追加 0.10755】形 19 (円弧、msosptArc): 角度 (16.16 の度、画面の向きで時計回り。既定 270→0) の弧を、その弧の外の四角が図形の枠に
/// 合うように描く (PowerPoint 97 の弧は枠が弧そのものを囲む)。塗りは中心までの扇
pub fn arc_fit(a0: Option<i32>, a1: Option<i32>, w: f64, h: f64) -> Vec<Part> {
    let deg = |v: Option<i32>, d: f64| v.map_or(d, |v| v as f64 / 65536.0);
    let (s0, mut s1) = (deg(a0, 270.0), deg(a1, 0.0));
    while s1 <= s0 { s1 += 360.0; }
    if s1 - s0 > 360.0 { s1 = s0 + 360.0; }
    let n = (((s1 - s0) / 3.0).ceil() as usize).clamp(2, 240);
    let pts: Vec<(f64, f64)> = (0..=n).map(|i| { let t = (s0 + (s1 - s0) * i as f64 / n as f64).to_radians(); (t.cos(), t.sin()) }).collect();
    let (mut x0, mut y0, mut x1, mut y1) = (f64::MAX, f64::MAX, f64::MIN, f64::MIN);
    for &(x, y) in &pts { x0 = x0.min(x); y0 = y0.min(y); x1 = x1.max(x); y1 = y1.max(y); }
    let (bw, bh) = ((x1 - x0).max(1e-6), (y1 - y0).max(1e-6));
    let m = |x: f64, y: f64| (((x - x0) / bw) * w, ((y - y0) / bh) * h);
    let (rx, ry) = (w / bw, h / bh);
    let (p0, p1, c) = (m(pts[0].0, pts[0].1), m(pts[n].0, pts[n].1), m(0.0, 0.0));
    let mut d = String::from("M"); f(&mut d, p0.0); d.push(','); f(&mut d, p0.1);
    let arc = |d: &mut String| {
        d.push_str(" A"); f(d, rx); d.push(','); f(d, ry);
        d.push_str(if s1 - s0 > 180.0 { " 0 1 1 " } else { " 0 0 1 " });
        f(d, p1.0); d.push(','); f(d, p1.1);
    };
    arc(&mut d);
    let mut fd = d.clone();
    fd.push_str(" L"); f(&mut fd, c.0); fd.push(','); f(&mut fd, c.1); fd.push_str(" Z");
    vec![Part { d: fd, fill: true, stroke: false, shade: false }, Part { d, fill: false, stroke: true, shade: false }]
}

#[cfg(test)]
mod tests_13371 {
    use super::custom;
    #[test]
    fn parts_keep_their_own_flags() {   // パスごとの塗り・線の有無は、そのパスの指定のまま
        let v = [(0.0, 0.0), (10.0, 0.0), (0.0, 0.0), (10.0, 10.0)];
        let p = custom(&v, &[0x4000, 0xAB00, 0x0001, 0x8000, 0x4000, 0xAA00, 0x0001, 0x8000], [0.0, 0.0, 10.0, 10.0], 10.0, 10.0);
        assert_eq!(p.iter().map(|p| (p.fill, p.stroke)).collect::<Vec<_>>(), [(true, false), (false, true)]);
    }
}

#[cfg(test)]
mod tests_arc_angle {
    #[test]
    fn moon_in_a_thin_box_stays_inside() {   // 細長い枠の三日月の内側の弧は、外側の弧の端に戻る
        let d = &super::preset(184, 100.0, 2300.0, &[None; 8])[0].d;
        let end: Vec<f64> = d.trim_end().trim_end_matches('Z').split_whitespace().last().unwrap().split(',').map(|v| v.parse().unwrap()).collect();
        assert!((end[0] - 100.0).abs() < 0.5 && (end[1] - 2300.0).abs() < 1.0, "{d}");
    }
}

#[cfg(test)]
mod tests_curved {
    use super::{curved_adj, preset};
    #[test]
    fn old_defaults_give_band_and_head_sizes() {   // 21600 の正方形: 帯 4320・矢じりの幅 8640・長さ 7200
        assert_eq!(curved_adj(102, 21600.0, 21600.0, &[None; 8])[..3], [Some(4320), Some(8640), Some(7200)]);
        assert_eq!(curved_adj(103, 21600.0, 21600.0, &[None; 8])[..3], [Some(4320), Some(8640), Some(7200)]);
        for t in 102..=105 {
            let parts = preset(t, 1000.0, 2000.0, &curved_adj(t, 1000.0, 2000.0, &[None; 8]));
            assert!(parts.iter().any(|p| p.shade) && parts.iter().all(|p| !p.d.contains("NaN")), "{t}");
        }
    }
}
