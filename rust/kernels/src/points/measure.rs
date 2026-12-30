// 【追加 0.11946】点群の測定の計算 (src/app/formats/points/point-measure.ts から。0.11945 までは TypeScript、控えは tests/unit/ref/small-11946/point-measure.ts) と、
//   残した点の広がり (point-view.ts の fitKept)。Math.hypot・Math.acos は JS のものを呼ぶ
use crate::cad::common::acis::{hypot2, hypot3, js_max, js_min};
use crate::cad::common::measure::ja_fmt;
use crate::base::jsutil::js_to_fixed;
use crate::{set_result, text_clear, text_push, OUT_F64};

#[link(wasm_import_module = "env")]
unsafe extern "C" {
    fn js_acos(x: f64) -> f64;   // JS の Math.acos を呼ぶ
}
type V3 = [f64; 3];   // 3 次元の点か向き
unsafe fn f64s<'a>(p: *const f64, n: usize) -> &'a [f64] { unsafe { if n == 0 { &[] } else { std::slice::from_raw_parts(p, n) } }}   // 呼び手が渡した数の並び (0 個なら空)
fn sub(a: V3, b: V3) -> V3 { [a[0] - b[0], a[1] - b[1], a[2] - b[2]] }   // 引き算 a - b
fn len(v: V3) -> f64 { hypot3(v[0], v[1], v[2]) }   // 長さ

/// 2 点の斜距離・水平距離・高低差 (b − a)・勾配 (水平が 0 なら None)
fn distance(a: V3, b: V3) -> (f64, f64, f64, Option<f64>) {
    let d = sub(b, a);
    let h = hypot2(d[0], d[1]);
    (len(d), h, d[2], if h > 0.0 { Some(d[2] / h) } else { None })
}
/// b を頂点とした角 a-b-c (度)。3D の角と、水平に写した角。長さ 0 の辺があれば NaN
fn angle_at(a: V3, b: V3, c: V3) -> (f64, f64) {
    let (u, v) = (sub(a, b), sub(c, b));
    let ang = |lx: f64, ly: f64, k: f64| if lx > 0.0 && ly > 0.0 { unsafe { js_acos(js_max(-1.0, js_min(1.0, k / (lx * ly)))) * 180.0 / std::f64::consts::PI } } else { f64::NAN };
    let k2 = 0.0 + u[0] * v[0] + u[1] * v[1];
    (ang(len(u), len(v), k2 + u[2] * v[2]), ang(hypot2(u[0], u[1]), hypot2(v[0], v[1]), k2))
}
/// 閉じた多角形の水平の面積 (靴ひもの式。向きは問わない)
fn area_xy(p: &[V3]) -> f64 {
    let mut s = 0.0;
    for (i, a) in p.iter().enumerate() { let b = p[(i + 1) % p.len()]; s += a[0] * b[1] - b[0] * a[1]; }
    s.abs() / 2.0
}
/// 閉じた多角形の斜めの面積。平らなら面の上の面積 (Newell の式)、平らでなければ重心からの扇の三角形の和 (大きい方。Newell は平らでないと小さく出る)
fn area_3d(p: &[V3]) -> f64 {
    if p.len() < 3 { return 0.0; }
    let (mut nx, mut ny, mut nz) = (0.0, 0.0, 0.0);
    for (i, a) in p.iter().enumerate() {
        let b = p[(i + 1) % p.len()];
        nx += (a[1] - b[1]) * (a[2] + b[2]);
        ny += (a[2] - b[2]) * (a[0] + b[0]);
        nz += (a[0] - b[0]) * (a[1] + b[1]);
    }
    let newell = hypot3(nx, ny, nz) / 2.0;
    let mut c = [0.0; 3];
    let n = p.len() as f64;
    for q in p { for k in 0..3 { c[k] += q[k] / n; } }
    let mut fan = 0.0;
    for (i, a) in p.iter().enumerate() {
        let (u, v) = (sub(*a, c), sub(p[(i + 1) % p.len()], c));
        fan += hypot3(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2.0;
    }
    js_max(newell, fan)
}
/// 折れ線の延長 (closed なら最後と最初も結ぶ)。3D と水平
fn path_length(p: &[V3], closed: bool) -> (f64, f64) {
    let (mut l3, mut lh) = (0.0, 0.0);
    for i in 0..if closed { p.len() } else { p.len().saturating_sub(1) } {
        let d = sub(p[(i + 1) % p.len()], p[i]);
        l3 += len(d);
        lh += hypot2(d[0], d[1]);
    }
    (l3, lh)
}
/// 数を digits 桁までの文字に (数でなければ —)
fn fmt(v: f64, digits: usize) -> String { if v.is_finite() { ja_fmt(v, 0, digits) } else { "—".into() } }

/// 測った点から結果の項目 (名前・値) を作る。kind 0 点・1 距離・2 角度・3 面積・4 折れ線。p は x, y, z の並び (原点からの差)、org は原点、ft は単位がフィートか。
/// OUT_TEXT に「名前\n値\n…」、OUT_F64 に数のままの値 (1: 斜距離・水平・高低差・勾配 (無ければ NaN)、2: 3D の角・水平の角、3: 水平の面積・斜めの面積・周長・水平の周長、4: 延長・水平の延長)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn point_measure(kind: u32, p: *const f64, n: usize, ox: f64, oy: f64, oz: f64, ft: i32) { unsafe {
    let v: Vec<V3> = f64s(p, n).as_chunks::<3>().0.iter().map(|c| [c[0], c[1], c[2]]).collect();
    let at = |i: usize| v.get(i).copied().unwrap_or([f64::NAN; 3]);
    let u = if ft != 0 { " ft" } else { " m" };
    let mut t = String::new();
    let mut o = Vec::new();
    let mut row = |k: &str, x: String| { t.push_str(k); t.push('\n'); t.push_str(&x); t.push('\n'); };
    match kind {
        0 => { let q = at(0); row("x", fmt(q[0] + ox, 3)); row("y", fmt(q[1] + oy, 3)); row("z", fmt(q[2] + oz, 3)); }
        1 => {
            let (s, h, dz, g) = distance(at(0), at(1));
            o.extend([s, h, dz, g.unwrap_or(f64::NAN)]);
            row("斜距離", fmt(s, 3) + u);
            row("水平距離", fmt(h, 3) + u);
            row("高低差", fmt(dz, 3) + u);
            row("勾配", match g { None => "—".into(), Some(g) => format!("{} % (1 : {})", fmt(g * 100.0, 2), if g == 0.0 { "∞".into() } else { fmt((1.0 / g).abs(), 2) }) });
        }
        2 => {
            let (a, h) = angle_at(at(0), at(1), at(2));
            o.extend([a, h]);
            row("角度", fmt(a, 2) + "°");
            row("水平に写した角度", fmt(h, 2) + "°");
        }
        3 => {
            let (l, h) = path_length(&v, true);
            let (a, b) = (area_xy(&v), area_3d(&v));
            o.extend([a, b, l, h]);
            row("水平の面積", fmt(a, 3) + u + "²");
            row("斜めの面積", fmt(b, 3) + u + "²");
            row("周長", fmt(l, 3) + u);
            row("水平の周長", fmt(h, 3) + u);
            row("点の数", v.len().to_string());
        }
        _ => {
            let (l, h) = path_length(&v, false);
            o.extend([l, h]);
            row("延長", fmt(l, 3) + u);
            row("水平の延長", fmt(h, 3) + u);
            row("点の数", v.len().to_string());
        }
    }
    text_clear();
    text_push(&t);
    OUT_F64 = o;
}}

/// 結果の一覧を CSV に。s は UTF-8 で「単位\0」の後、結果ごとに「種類の名前\0値の文\0」。c は結果ごとの点の数、p は点の並び。RESULT に UTF-8
#[unsafe(no_mangle)]
pub unsafe extern "C" fn point_measure_csv(s: *const u8, sn: usize, c: *const f64, cn: usize, p: *const f64, pn: usize, ox: f64, oy: f64, oz: f64) { unsafe {
    let all = String::from_utf8_lossy(crate::bytes(s, sn));
    let mut it = all.split('\0');
    let q = |s: &str| if s.contains(['"', ',', '\n', '\r']) { format!("\"{}\"", s.replace('"', "\"\"")) } else { s.to_string() };
    let mut o = format!("番号,種類,値,点 (x y z、{})\r\n", it.next().unwrap_or(""));
    let mut pts = f64s(p, pn).as_chunks::<3>().0.iter();
    for (i, &n) in f64s(c, cn).iter().enumerate() {
        let (kind, vals) = (it.next().unwrap_or(""), it.next().unwrap_or(""));
        let xs: Vec<String> = pts.by_ref().take(n as usize).map(|a| format!("{} {} {}", js_to_fixed(a[0] + ox, 3), js_to_fixed(a[1] + oy, 3), js_to_fixed(a[2] + oz, 3))).collect();
        o.push_str(&format!("{},{},{},{}\r\n", i + 1, kind, q(vals), q(&xs.join(" ; "))));
    }
    set_result(o.into_bytes());
}}

/// 残した点 (keep が 0 でない) の広がり。pos は f32 の x, y, z。OUT_F64 に [最小 x, y, z, 最大 x, y, z] (残した点が無ければ空)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn point_kept_box(pos: *const f32, keep: *const u8, n: usize) { unsafe {
    let (p, k): (&[f32], &[u8]) = if n == 0 { (&[], &[]) } else { (std::slice::from_raw_parts(pos, n * 3), std::slice::from_raw_parts(keep, n)) };
    let (mut mn, mut mx) = ([f64::INFINITY; 3], [f64::NEG_INFINITY; 3]);
    for (q, _) in p.as_chunks::<3>().0.iter().zip(k).filter(|x| *x.1 != 0) {
        for a in 0..3 { let v = q[a] as f64; if v < mn[a] { mn[a] = v; } if v > mx[a] { mx[a] = v; } }
    }
    OUT_F64 = if mx[0] >= mn[0] { mn.iter().chain(&mx).copied().collect() } else { Vec::new() };
}}
