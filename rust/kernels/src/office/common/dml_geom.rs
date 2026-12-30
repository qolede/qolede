//! 【追加 0.9992】DrawingML の形の計算 (ECMA-376 第 1 部 20.1.9 の調整値 avLst・計算式 gdLst・経路 pathLst)。既定図形 187 種 (preset_shapes.txt) と
//! 自由曲線 (custGeom) を SVG の経路にする。src/office-core/dml/geom.ts の geomParts・presetParts と、office-core/dml/render.ts の custDef・avMap・customPath・
//! presetPath (定義に無い名前の予備) から移した。0.9991 までの TypeScript は tests/unit/ref/dml-geom-ts.ts・preset-shapes-ts.ts・dml-shape-geom-ts.ts。
//! 角度は 60000 分の 1 度。三角関数は JS の Math を部品に渡す (同じ値にする)。数の字は JS の String(数) と同じ (jsutil.rs)。

use crate::base::jsnum::js_round;
use crate::base::jsutil::js_num_push;
use crate::set_result;
use crate::base::xml::{json_str, js_number, js_ws, trim, u};
use crate::office::ooxml::xmlss::{jmax, jmin};
use std::collections::HashMap;

#[link(wasm_import_module = "env")]
unsafe extern "C" {
    fn js_atan2(y: f64, x: f64) -> f64;   // JS の Math.atan2 を呼ぶ (wasm の外の部品)
    fn js_sin(x: f64) -> f64;   // JS の Math.sin を呼ぶ (wasm の外の部品)
    fn js_cos(x: f64) -> f64;   // JS の Math.cos を呼ぶ (wasm の外の部品)
    fn js_tan(x: f64) -> f64;   // JS の Math.tan を呼ぶ (wasm の外の部品)
}
fn atan2(y: f64, x: f64) -> f64 { unsafe { js_atan2(y, x) } }   // JS の Math.atan2 (結果を JS と同じにするため JS 側を呼ぶ)
fn sin(x: f64) -> f64 { unsafe { js_sin(x) } }   // JS の Math.sin (結果を JS と同じにするため JS 側を呼ぶ)
fn cos(x: f64) -> f64 { unsafe { js_cos(x) } }   // JS の Math.cos (結果を JS と同じにするため JS 側を呼ぶ)
fn tan(x: f64) -> f64 { unsafe { js_tan(x) } }   // JS の Math.tan (結果を JS と同じにするため JS 側を呼ぶ)

type S = Vec<u16>;   // UTF-16 の文字
const PI: f64 = std::f64::consts::PI;
const RAD: f64 = PI / 180.0 / 60000.0;

/// 定義: a = 調整値 [名前, 式]、g = 計算式 [名前, 式]、p = 経路 ([属性], コマンド)
struct Def { a: Vec<(S, S)>, g: Vec<(S, S)>, p: Vec<(Vec<(S, S)>, S)> }

static TABLE: &str = include_str!("preset_shapes.txt");
static mut PRESETS: Option<Vec<(String, Def)>> = None;
fn presets() -> &'static Vec<(String, Def)> {   // 図形の既定の形 (表 TABLE を解いたもの) を最初の 1 回だけ作って返す。# の行が名前、a が調整値、g がガイドの式、ほかが経路
    unsafe {
        let p = &mut *(&raw mut PRESETS);
        p.get_or_insert_with(|| {
            let mut out: Vec<(String, Def)> = Vec::new();
            for line in TABLE.lines() {
                if let Some(n) = line.strip_prefix('#') { out.push((n.to_string(), Def { a: Vec::new(), g: Vec::new(), p: Vec::new() })); continue; }
                let mut f = line.splitn(3, '\t');
                let (k, x, y) = (f.next().unwrap_or(""), f.next().unwrap_or(""), f.next().unwrap_or(""));
                let d = &mut out.last_mut().unwrap().1;
                match k {
                    "a" => d.a.push((u(x), u(y))),
                    "g" => d.g.push((u(x), u(y))),
                    _ => {
                        let at = x.split(',').filter(|s| !s.is_empty()).map(|s| { let (m, n) = s.split_once('=').unwrap_or((s, "")); (u(m), u(n)) }).collect();
                        d.p.push((at, u(y)));
                    }
                }
            }
            out
        })
    }
}

/// 形の中の数の字 (office-core/dml/geom.ts の f: 有限でなければ 0、100 分の 1 に丸める)
fn fg(s: &mut String, n: f64) { js_num_push(s, if n.is_finite() { js_round(n * 100.0) / 100.0 } else { 0.0 }); }
/// office-core/dml/render.ts の f (丸めるだけ。NaN は NaN の字)
fn fd(s: &mut String, n: f64) { js_num_push(s, js_round(n * 100.0) / 100.0); }

/// JS の s.trim().split(/\s+/)
fn words(s: &[u16]) -> Vec<&[u16]> {
    let t = trim(s);
    let mut out = Vec::new();
    let mut i = 0;
    loop {
        let st = i;
        while i < t.len() && !js_ws(t[i]) { i += 1; }
        out.push(&t[st..i]);
        if i >= t.len() { break; }
        while i < t.len() && js_ws(t[i]) { i += 1; }
    }
    out
}
fn num_or(v: &HashMap<S, f64>, s: Option<&[u16]>) -> f64 {   // 数式の値の表 v から s を数にする (無ければ 0)
    let Some(s) = s else { return 0.0 };
    let x = js_number(s);
    if x.is_finite() { x } else { *v.get(s).unwrap_or(&0.0) }
}
fn builtins(w: f64, h: f64) -> HashMap<S, f64> {   // 図形の幅 w・高さ h から組み込みの値の表を作る
    let ss = jmin(w, h);
    let ls = jmax(w, h);
    let mut m: HashMap<S, f64> = HashMap::new();
    for (k, x) in [("l", 0.0), ("t", 0.0), ("r", w), ("b", h), ("w", w), ("h", h), ("hc", w / 2.0), ("vc", h / 2.0), ("ss", ss), ("ls", ls),
        ("cd2", 10800000.0), ("cd4", 5400000.0), ("cd8", 2700000.0), ("3cd4", 16200000.0), ("3cd8", 8100000.0), ("5cd8", 13500000.0), ("7cd8", 18900000.0)] { m.insert(u(k), x); }
    for k in [2.0, 3.0, 4.0, 5.0, 6.0, 8.0, 10.0, 12.0, 32.0] { m.insert(u(&format!("wd{}", k as u32)), w / k); m.insert(u(&format!("hd{}", k as u32)), h / k); }
    for k in [2.0, 4.0, 6.0, 8.0, 16.0, 32.0] { m.insert(u(&format!("ssd{}", k as u32)), ss / k); }
    m
}
fn eval_fmla(fmla: &[u16], v: &HashMap<S, f64>) -> f64 {   // DrawingML のガイドの式 1 つ (val・*/・+-・+/・at2・sin・max・min・mod など) を、これまでのガイドの値 v で評価する (0 での割り算は 0)
    let t = words(fmla);
    let n = |i: usize| num_or(v, t.get(i).copied());
    let (x, y, z) = (n(1), n(2), n(3));
    match String::from_utf16_lossy(t[0]).as_str() {
        "val" => x,
        "*/" => if z == 0.0 { 0.0 } else { x * y / z },
        "+-" => x + y - z,
        "+/" => if z == 0.0 { 0.0 } else { (x + y) / z },
        "?:" => if x > 0.0 { y } else { z },
        "abs" => x.abs(),
        "at2" => atan2(y, x) / RAD,
        "cat2" => x * cos(atan2(z, y)),
        "sat2" => x * sin(atan2(z, y)),
        "cos" => x * cos(y * RAD),
        "sin" => x * sin(y * RAD),
        "tan" => x * tan(y * RAD),
        "max" => jmax(x, y),
        "min" => jmin(x, y),
        "mod" => (x * x + y * y + z * z).sqrt(),
        "pin" => if y < x { x } else if y > z { z } else { y },
        "sqrt" => jmax(0.0, x).sqrt(),
        _ => 0.0,
    }
}
/// 経路のコマンドの並び (M x y;L x y;A wR hR st sw;Q …;C …;Z) を SVG の d に
fn path_d(cmds: &[u16], v: &HashMap<S, f64>, sx: f64, sy: f64) -> String {
    let mut out: Vec<String> = Vec::new();
    let (mut cx, mut cy, mut sx0, mut sy0) = (0.0, 0.0, 0.0, 0.0);
    for c in cmds.split(|&x| x == 0x3B) {
        let a = words(c);
        let op = a[0];
        let num = |i: usize| num_or(v, a.get(i).copied());
        let pts = |k: usize| -> Vec<(f64, f64)> { (0..k).map(|i| (num(1 + i * 2) * sx, num(2 + i * 2) * sy)).collect() };
        let pt = |s: &mut String, p: (f64, f64)| { fg(s, p.0); s.push(','); fg(s, p.1); };
        if op.len() != 1 { continue; }
        match op[0] {
            0x4D => { let p = pts(1)[0]; let mut s = String::from("M"); pt(&mut s, p); out.push(s); cx = p.0; cy = p.1; sx0 = cx; sy0 = cy; }
            0x4C => { let p = pts(1)[0]; let mut s = String::from("L"); pt(&mut s, p); out.push(s); cx = p.0; cy = p.1; }
            0x51 | 0x43 => {
                let k = if op[0] == 0x51 { 2 } else { 3 };
                let p = pts(k);
                let mut s = String::from(if k == 2 { "Q" } else { "C" });
                for (i, q) in p.iter().enumerate() { if i > 0 { s.push(' '); } pt(&mut s, *q); }
                out.push(s);
                cx = p[k - 1].0; cy = p[k - 1].1;
            }
            0x5A => { out.push("Z".into()); cx = sx0; cy = sy0; }
            0x41 => {
                let (wr, hr, st, sw) = (num(1) * sx, num(2) * sy, num(3) * RAD, num(4) * RAD);
                if sw == 0.0 || sw.is_nan() { continue; }
                let ox = cx - wr * cos(st);
                let oy = cy - hr * sin(st);
                let steps = if sw.abs() > PI * 1.5 { 2.0 } else { 1.0 };
                let mut i = 1.0;
                while i <= steps {
                    let e = st + sw * i / steps;
                    let ex = ox + wr * cos(e);
                    let ey = oy + hr * sin(e);
                    let mut s = String::from("A");
                    fg(&mut s, wr.abs()); s.push(','); fg(&mut s, hr.abs());
                    s.push_str(if (sw / steps).abs() > PI { " 0 1 " } else { " 0 0 " });
                    s.push_str(if sw > 0.0 { "1 " } else { "0 " });
                    fg(&mut s, ex); s.push(','); fg(&mut s, ey);
                    out.push(s);
                    cx = ex; cy = ey;
                    i += 1.0;
                }
            }
            _ => {}
        }
    }
    out.join(" ")
}
struct Part { d: String, fill: S, stroke: bool, evenodd: bool }
fn get<'a>(at: &'a [(S, S)], k: &str) -> Option<&'a S> { at.iter().find(|x| crate::base::xml::eq(&x.0, k)).map(|x| &x.1) }   // 属性の並びから名前 k の値
/// geomParts
fn geom_parts(def: &Def, w: f64, h: f64, av: &[(S, S)]) -> Vec<Part> {
    let mut v = builtins(w, h);
    for (k, fm) in &def.a {
        let f = av.iter().rev().find(|x| &x.0 == k).map_or(fm, |x| &x.1);
        let x = eval_fmla(f, &v);
        v.insert(k.clone(), x);
    }
    for (k, fm) in &def.g { let x = eval_fmla(fm, &v); v.insert(k.clone(), x); }
    let mut out = Vec::new();
    for (at, cmds) in &def.p {
        let n = |k: &str| { let x = get(at, k).map_or(f64::NAN, |s| js_number(s)); if x == 0.0 || x.is_nan() { 0.0 } else { x } };
        let (pw, ph) = (n("w"), n("h"));
        let d = path_d(cmds, &v, if pw != 0.0 { w / pw } else { 1.0 }, if ph != 0.0 { h / ph } else { 1.0 });
        if d.is_empty() { continue; }
        let fill = get(at, "fill").filter(|x| !x.is_empty()).cloned().unwrap_or_else(|| u("norm"));
        let stroke = get(at, "stroke").is_none_or(|s| !crate::base::xml::eq(s, "false") && !crate::base::xml::eq(s, "0"));
        out.push(Part { d, fill, stroke, evenodd: false });
    }
    out
}

// ---- 部品に渡される形の記述 (office-core/dml/geom.ts の shapeParts が DOM から作る) ----
// 記録は U+0002、欄は U+0001 で区切る。U+0003 だけの欄は null。
//   n 名前 (既定図形)、v 名前 式 (avLst の gd)、g 名前 式 (gdLst の gd)、p w h fill stroke (path)、c 局所名 wR hR stAng swAng x y x y … (path の子)
struct Cmd { name: S, arc: [Option<S>; 4], pts: Vec<(Option<S>, Option<S>)> }
struct PathIn { w: Option<S>, h: Option<S>, fill: Option<S>, stroke: Option<S>, cmds: Vec<Cmd> }
fn field(s: &[u16]) -> Option<S> { if s.len() == 1 && s[0] == 3 { None } else { Some(s.to_vec()) } }   // 指定の文字 (制御文字 3 だけなら None)
fn or0(s: &Option<S>) -> S { match s { Some(x) if !x.is_empty() => x.clone(), _ => u("0") } }   // 空なら "0" にする

/// customPath (定義の式で経路が 1 本も出ないときの予備)
fn custom_path(paths: &[PathIn], w: f64, h: f64) -> (String, bool) {
    let mut out: Vec<String> = Vec::new();
    let mut open = false;
    for p in paths {
        let on = |s: &Option<S>| -> f64 { match s { None => 0.0, Some(x) if x.is_empty() => 0.0, Some(x) => { let n = js_number(x); if n.is_finite() { n } else { 0.0 } } } };
        let pw = { let x = on(&p.w); if x == 0.0 { 1.0 } else { x } };
        let ph = { let x = on(&p.h); if x == 0.0 { 1.0 } else { x } };
        let (sx, sy) = (w / pw, h / ph);
        let val = |v: &Option<S>, is_x: bool| -> f64 {
            let n = match v { None => 0.0, Some(x) => js_number(x) };
            if n.is_finite() { return n * if is_x { sx } else { sy }; }
            let k = String::from_utf16_lossy(v.as_deref().unwrap_or(&[]));
            match k.as_str() { "l" | "t" => 0.0, "r" | "w" => w, "b" | "h" => h, "wd2" | "hc" => w / 2.0, "hd2" | "vc" => h / 2.0, _ => 0.0 }
        };
        let (mut cx, mut cy) = (0.0, 0.0);
        if p.fill.as_deref().is_some_and(|f| crate::base::xml::eq(f, "none")) { open = true; }
        for c in &p.cmds {
            let pts: Vec<(f64, f64)> = c.pts.iter().map(|(x, y)| (val(x, true), val(y, false))).collect();
            let pt = |s: &mut String, q: (f64, f64)| { fd(s, q.0); s.push(','); fd(s, q.1); };
            let n = String::from_utf16_lossy(&c.name);
            match n.as_str() {
                "moveTo" | "lnTo" => if let Some(&q) = pts.first() { let mut s = String::from(if n == "moveTo" { "M" } else { "L" }); pt(&mut s, q); out.push(s); cx = q.0; cy = q.1; },
                "cubicBezTo" | "quadBezTo" => {
                    let k = if n == "cubicBezTo" { 3 } else { 2 };
                    if pts.len() == k {
                        let mut s = String::from(if k == 3 { "C" } else { "Q" });
                        for (i, q) in pts.iter().enumerate() { if i > 0 { s.push(' '); } pt(&mut s, *q); }
                        out.push(s);
                        cx = pts[k - 1].0; cy = pts[k - 1].1;
                    }
                }
                "arcTo" => {
                    let wr = val(&c.arc[0], true);
                    let hr = val(&c.arc[1], false);
                    let ang = |s: &Option<S>| -> f64 { let x = on(s); x / 60000.0 * PI / 180.0 };
                    let (st, sw) = (ang(&c.arc[2]), ang(&c.arc[3]));
                    let ox = cx - wr * cos(st);
                    let oy = cy - hr * sin(st);
                    let ex = ox + wr * cos(st + sw);
                    let ey = oy + hr * sin(st + sw);
                    let mut s = String::from("A");
                    fd(&mut s, wr); s.push(','); fd(&mut s, hr);
                    s.push_str(if sw.abs() > PI { " 0 1 " } else { " 0 0 " });
                    s.push_str(if sw > 0.0 { "1 " } else { "0 " });
                    pt(&mut s, (ex, ey));
                    out.push(s);
                    cx = ex; cy = ey;
                }
                "close" => out.push("Z".into()),
                _ => {}
            }
        }
    }
    let d = out.join(" ");
    (if d.is_empty() { rect(w, h) } else { d }, open)
}
/// poly([[0,0],[w,0],[w,h],[0,h]]) (office-core/dml/render.ts の f)
fn rect(w: f64, h: f64) -> String {
    let mut s = String::from("M");
    for (i, (x, y)) in [(0.0, 0.0), (w, 0.0), (w, h), (0.0, h)].iter().enumerate() { if i > 0 { s.push_str(" L"); } fd(&mut s, *x); s.push(','); fd(&mut s, *y); }
    s.push_str(" Z");
    s
}

/// 図形の形を経路にする。text は形の記述 (上)、w・h は大きさ (px)。結果は JSON [{d, fill, stroke, evenodd?}]。
/// 既定図形の名前が定義に無ければ四角 (office-core/dml/render.ts の presetPath の残りの場合。手描きの形の名前はどれも定義にあるので、四角だけが残る)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dml_geom(tp: *const u16, tn: usize, w: f64, h: f64) -> i32 { unsafe {
    let mut s = String::new();
    geom_json(crate::office::ooxml::package::slice(tp, tn), w, h, &mut s);
    set_result(s.into_bytes());
    0
}}
/// 【追加 0.10671】prstGeom・custGeom の要素を形の記述 (上) にする (0.10631 までの dml-geom.ts の geomText。U+0003 は属性が無い)
pub(crate) fn geom_text(d: &crate::base::xml::Doc, geom_p: Option<usize>, geom_c: Option<usize>) -> S {
    use crate::office::ooxml::package::{kid, kids, oa};
    let mut out: Vec<S> = Vec::new();
    let or_nul = |v: Option<&[u16]>| -> S { v.map_or(vec![3], |x| x.to_vec()) };
    let rec = |parts: Vec<S>| -> S { let mut r = Vec::new(); for (i, x) in parts.into_iter().enumerate() { if i > 0 { r.push(1); } r.extend(x); } r };
    let gds = |out: &mut Vec<S>, g: Option<usize>, lst: &str, tag: &str| {
        for gd in kids(d, kid(d, g, lst), Some("gd")) { out.push(rec(vec![u(tag), or_nul(oa(d, Some(gd), "name")), or_nul(oa(d, Some(gd), "fmla"))])); }
    };
    if geom_c.is_none() {
        let n = oa(d, geom_p, "prst").filter(|x| !x.is_empty()).map_or(u("rect"), |x| x.to_vec());
        out.push(rec(vec![u("n"), n]));
        gds(&mut out, geom_p, "avLst", "v");
    } else {
        gds(&mut out, geom_c, "avLst", "v");
        gds(&mut out, geom_c, "gdLst", "g");
        for path in kids(d, kid(d, geom_c, "pathLst"), Some("path")) {
            let mut r = vec![u("p")];
            for k in ["w", "h", "fill", "stroke"] { r.push(or_nul(oa(d, Some(path), k))); }
            out.push(rec(r));
            for c in kids(d, Some(path), None) {
                let mut r = vec![u("c"), d.els[c].local.clone()];
                for k in ["wR", "hR", "stAng", "swAng"] { r.push(or_nul(oa(d, Some(c), k))); }
                for q in kids(d, Some(c), Some("pt")) { r.push(or_nul(oa(d, Some(q), "x"))); r.push(or_nul(oa(d, Some(q), "y"))); }
                out.push(rec(r));
            }
        }
    }
    let mut t = Vec::new();
    for (i, x) in out.into_iter().enumerate() { if i > 0 { t.push(2); } t.extend(x); }
    t
}
/// 形の記述 t を大きさ w・h の経路の JSON にして s に足す
pub(crate) fn geom_json(t: &[u16], w: f64, h: f64, out: &mut String) {
    let mut name: Option<S> = None;
    let mut av: Vec<(S, S)> = Vec::new();   // avMap (名前も式もあるもの。後のものが勝つ)
    let mut ga: Vec<(S, S)> = Vec::new();   // custDef の avLst
    let mut gg: Vec<(S, S)> = Vec::new();
    let mut paths: Vec<PathIn> = Vec::new();
    for rec in t.split(|&c| c == 2) {
        let f: Vec<&[u16]> = rec.split(|&c| c == 1).collect();
        let at = |i: usize| f.get(i).and_then(|x| field(x));
        match f[0] {
            [0x6E] => name = at(1),
            [0x76] => { let (n, fm) = (at(1), at(2)); ga.push((n.clone().unwrap_or_default(), fm.clone().filter(|x| !x.is_empty()).unwrap_or_else(|| u("val 0")))); if let (Some(n), Some(fm)) = (n, fm) && !n.is_empty() && !fm.is_empty() { av.push((n, fm)); } }
            [0x67] => gg.push((at(1).unwrap_or_default(), at(2).filter(|x| !x.is_empty()).unwrap_or_else(|| u("val 0")))),
            [0x70] => paths.push(PathIn { w: at(1), h: at(2), fill: at(3), stroke: at(4), cmds: Vec::new() }),
            [0x63] => if let Some(p) = paths.last_mut() {
                let mut pts = Vec::new();
                let mut i = 6;
                while i + 1 < f.len() + 1 && i < f.len() { pts.push((at(i), at(i + 1))); i += 2; }
                p.cmds.push(Cmd { name: at(1).unwrap_or_default(), arc: [at(2), at(3), at(4), at(5)], pts });
            },
            _ => {}
        }
    }
    let mut parts: Vec<Part>;
    if let Some(nm) = &name {
        let key = String::from_utf16_lossy(nm);
        parts = match presets().iter().find(|p| p.0 == key) { Some((_, def)) => geom_parts(def, w, h, &av), None => Vec::new() };
        if parts.is_empty() { parts.push(Part { d: rect(w, h), fill: u("norm"), stroke: true, evenodd: false }); }
    } else {
        // custDef: 経路のコマンドを M x y;L x y;… の字にする
        let mut def = Def { a: ga, g: gg, p: Vec::new() };
        for p in &paths {
            let mut at: Vec<(S, S)> = Vec::new();
            for (k, v) in [("w", &p.w), ("h", &p.h), ("fill", &p.fill), ("stroke", &p.stroke)] { if let Some(v) = v { at.push((u(k), v.clone())); } }
            let mut cmds: Vec<S> = Vec::new();
            for c in &p.cmds {
                let n = String::from_utf16_lossy(&c.name);
                let op = match n.as_str() { "moveTo" => Some("M"), "lnTo" => Some("L"), "quadBezTo" => Some("Q"), "cubicBezTo" => Some("C"), "close" => Some("Z"), _ => None };
                if let Some(op) = op {
                    if op == "Z" { cmds.push(u("Z")); continue; }
                    let mut s = u(op); s.push(0x20);
                    for (i, (x, y)) in c.pts.iter().enumerate() { if i > 0 { s.push(0x20); } s.extend(or0(x)); s.push(0x20); s.extend(or0(y)); }
                    cmds.push(s);
                } else if n == "arcTo" {
                    let mut s = u("A");
                    for a in &c.arc { s.push(0x20); s.extend(or0(a)); }
                    cmds.push(s);
                }
            }
            let mut joined: S = Vec::new();
            for (i, c) in cmds.iter().enumerate() { if i > 0 { joined.push(0x3B); } joined.extend(c); }
            def.p.push((at, joined));
        }
        parts = geom_parts(&def, w, h, &[]);
        if parts.is_empty() {
            let (d, open) = custom_path(&paths, w, h);
            parts.push(Part { d, fill: u(if open { "none" } else { "norm" }), stroke: true, evenodd: false });
        }
    }
    let s = out;
    s.push('[');
    for (i, p) in parts.iter().enumerate() {
        if i > 0 { s.push(','); }
        s.push_str("{\"d\":"); json_str(s, &u(&p.d)); s.push_str(",\"fill\":"); json_str(s, &p.fill);
        s.push_str(if p.stroke { ",\"stroke\":true" } else { ",\"stroke\":false" });
        if p.evenodd { s.push_str(",\"evenodd\":true"); }
        s.push('}');
    }
    s.push(']');
}
/// 既定図形の名前の一覧 (試験用。改行で区切る)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dml_geom_names() -> i32 {
    let s: Vec<&str> = presets().iter().map(|p| p.0.as_str()).collect();
    set_result(s.join("\n").into_bytes());
    0
}
