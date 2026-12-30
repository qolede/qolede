// 【追加 0.10714】図面で測るときの線の形 (src/cad-engine/common/pick.ts の PieceSet の並び) の計算: 点と形の離れ、線分・円弧どうしの交点、
// カーソルの近くの形を近い順に、いちばん近い交点、押して調べるときの候補の離れ、折れ線の長さと面積。0.10713 までの TypeScript は
// tests/unit/ref/cad-pick-ts.ts。形の並びは 1 つ 8 つの数 [種類 (0 線分・1 円弧), a, b, c, d, e, 実寸の倍率, 印 (1 押すだけ・2 文字の枠の対角線)]。
// 形の並びは索引 (box_grid.rs) と同じ部品に置いたままにする (pieces_grid)。三角関数・hypot は JS の Math を呼んで前と同じ値にする。
use std::vec::Vec;
use crate::{OUT_F64, OUT_I32};

#[link(wasm_import_module = "env")]
unsafe extern "C" {
    fn js_atan2(y: f64, x: f64) -> f64;   // JS の Math.atan2 を呼ぶ (wasm の外の部品)
    fn js_sin(x: f64) -> f64;   // JS の Math.sin を呼ぶ (wasm の外の部品)
    fn js_cos(x: f64) -> f64;   // JS の Math.cos を呼ぶ (wasm の外の部品)
    fn js_hypot(a: f64, b: f64) -> f64;   // JS の Math.hypot を呼ぶ (wasm の外の部品)
    fn js_atan(x: f64) -> f64;   // JS の Math.atan を呼ぶ (wasm の外の部品)
}
fn atan2(y: f64, x: f64) -> f64 { unsafe { js_atan2(y, x) } }   // JS の Math.atan2 (結果を JS と同じにするため JS 側を呼ぶ)
fn sin(x: f64) -> f64 { unsafe { js_sin(x) } }   // JS の Math.sin
fn cos(x: f64) -> f64 { unsafe { js_cos(x) } }   // JS の Math.cos
fn hypot(a: f64, b: f64) -> f64 { unsafe { js_hypot(a, b) } }   // JS の Math.hypot
fn atan(x: f64) -> f64 { unsafe { js_atan(x) } }   // JS の Math.atan

const TAU: f64 = std::f64::consts::PI * 2.0;
const STRIDE: usize = 8;
const SEG: f64 = 0.0;
const AREA: f64 = 2.0;
/// JS の Math.min・Math.max (NaN があれば NaN)
fn jmin(a: f64, b: f64) -> f64 { if a.is_nan() || b.is_nan() { f64::NAN } else { a.min(b) } }
fn jmax(a: f64, b: f64) -> f64 { if a.is_nan() || b.is_nan() { f64::NAN } else { a.max(b) } }   // JS の Math.max (NaN は NaN)

/// 点 (px, py) と線分 a–b の離れ
#[unsafe(no_mangle)]
pub extern "C" fn seg_dist(px: f64, py: f64, ax: f64, ay: f64, bx: f64, by: f64) -> f64 {
    let (dx, dy) = (bx - ax, by - ay);
    let l2 = dx * dx + dy * dy;
    let mut t = if l2 > 0.0 { ((px - ax) * dx + (py - ay) * dy) / l2 } else { 0.0 };
    t = if t < 0.0 { 0.0 } else if t > 1.0 { 1.0 } else { t };
    hypot(px - ax - t * dx, py - ay - t * dy)
}
/// 角 a が a0 から sw (正は反時計回り) 回る範囲に入るか
#[unsafe(no_mangle)]
pub extern "C" fn in_sweep(a: f64, a0: f64, sw: f64, eps: f64) -> i32 {
    if sw.abs() >= TAU - eps { return 1; }
    let s = if sw >= 0.0 { a0 } else { a0 + sw };
    let w = sw.abs();
    let mut t = (a - s) % TAU;
    if t < 0.0 { t += TAU; }
    (t <= w + eps || t >= TAU - eps) as i32
}
fn sweep(a: f64, a0: f64, sw: f64) -> bool { in_sweep(a, a0, sw, 1e-9) == 1 }   // 角度 a が始め a0・掃き sw の円弧の範囲に入るか
fn arc_dist(px: f64, py: f64, cx: f64, cy: f64, r: f64, a0: f64, sw: f64) -> f64 {   // 点 (px, py) から円弧までの距離
    let a = atan2(py - cy, px - cx);
    if sweep(a, a0, sw) { return (hypot(px - cx, py - cy) - r).abs(); }
    let (e1x, e1y) = (cx + r * cos(a0), cy + r * sin(a0));
    let (e2x, e2y) = (cx + r * cos(a0 + sw), cy + r * sin(a0 + sw));
    jmin(hypot(px - e1x, py - e1y), hypot(px - e2x, py - e2y))
}
fn seg_seg(ax: f64, ay: f64, bx: f64, by: f64, cx: f64, cy: f64, dx: f64, dy: f64, out: &mut Vec<f64>) {   // 2 つの線分の交点を out に足す
    let (rx, ry, sx, sy) = (bx - ax, by - ay, dx - cx, dy - cy);
    let den = rx * sy - ry * sx;
    let scale = hypot(rx, ry) * hypot(sx, sy);
    if !(scale > 0.0) || den.abs() <= scale * 1e-12 { return; }
    let (qx, qy) = (cx - ax, cy - ay);
    let t = (qx * sy - qy * sx) / den;
    let u = (qx * ry - qy * rx) / den;
    let e = 1e-9;
    if t < -e || t > 1.0 + e || u < -e || u > 1.0 + e { return; }
    out.push(ax + t * rx); out.push(ay + t * ry);
}
fn seg_arc(ax: f64, ay: f64, bx: f64, by: f64, cx: f64, cy: f64, r: f64, a0: f64, sw: f64, out: &mut Vec<f64>) {   // 線分と円弧の交点を out に足す
    let (dx, dy, fx, fy) = (bx - ax, by - ay, ax - cx, ay - cy);
    let a = dx * dx + dy * dy;
    if !(a > 0.0) { return; }
    let b = 2.0 * (fx * dx + fy * dy);
    let c = fx * fx + fy * fy - r * r;
    let mut disc = b * b - 4.0 * a * c;
    if disc < 0.0 { if disc > -1e-12 * b * b { disc = 0.0; } else { return; } }
    let sq = disc.sqrt();
    let e = 1e-9;
    let ts: Vec<f64> = if disc == 0.0 { vec![-b / (2.0 * a)] } else { vec![(-b - sq) / (2.0 * a), (-b + sq) / (2.0 * a)] };
    for t in ts {
        if t < -e || t > 1.0 + e { continue; }
        let (x, y) = (ax + t * dx, ay + t * dy);
        if sweep(atan2(y - cy, x - cx), a0, sw) { out.push(x); out.push(y); }
    }
}
fn arc_arc(c1x: f64, c1y: f64, r1: f64, s1: f64, w1: f64, c2x: f64, c2y: f64, r2: f64, s2: f64, w2: f64, out: &mut Vec<f64>) {   // 2 つの円弧の交点を out に足す
    let (dx, dy) = (c2x - c1x, c2y - c1y);
    let d = hypot(dx, dy);
    let tol = jmax(r1, r2) * 1e-12;
    if d <= tol || d > r1 + r2 + tol || d < (r1 - r2).abs() - tol { return; }
    let a = (r1 * r1 - r2 * r2 + d * d) / (2.0 * d);
    let h = jmax(0.0, r1 * r1 - a * a).sqrt();
    let (mx, my) = (c1x + a * dx / d, c1y + a * dy / d);
    let pts: Vec<(f64, f64)> = if h <= tol { vec![(mx, my)] } else { vec![(mx + h * dy / d, my - h * dx / d), (mx - h * dy / d, my + h * dx / d)] };
    for (x, y) in pts {
        if sweep(atan2(y - c1y, x - c1x), s1, w1) && sweep(atan2(y - c2y, x - c2x), s2, w2) { out.push(x); out.push(y); }
    }
}
/// 形 2 つの交点 (x, y の並び) を out に
fn isect(d: &[f64], i: usize, j: usize, out: &mut Vec<f64>) {
    let (p, q) = (&d[i * STRIDE..i * STRIDE + STRIDE], &d[j * STRIDE..j * STRIDE + STRIDE]);
    if p[0] == SEG && q[0] == SEG { seg_seg(p[1], p[2], p[3], p[4], q[1], q[2], q[3], q[4], out); }
    else if p[0] == SEG { seg_arc(p[1], p[2], p[3], p[4], q[1], q[2], q[3], q[4], q[5], out); }
    else if q[0] == SEG { seg_arc(q[1], q[2], q[3], q[4], p[1], p[2], p[3], p[4], p[5], out); }
    else { arc_arc(p[1], p[2], p[3], p[4], p[5], q[1], q[2], q[3], q[4], q[5], out); }
}
fn dist(d: &[f64], i: usize, x: f64, y: f64) -> f64 {   // 点 (x, y) から図形 i (線分か円弧) までの距離
    let p = &d[i * STRIDE..i * STRIDE + STRIDE];
    if p[0] == SEG { seg_dist(x, y, p[1], p[2], p[3], p[4]) } else { arc_dist(x, y, p[1], p[2], p[3], p[4], p[5]) }
}

/// 2 つの形の交点 (試験・道具用)。OUT_F64 = x, y の並び。数を返す
#[unsafe(no_mangle)]
pub unsafe extern "C" fn pieces_isect2(a: *const f64, b: *const f64) -> i32 { unsafe {
    let mut d = std::slice::from_raw_parts(a, STRIDE).to_vec();
    d.extend_from_slice(std::slice::from_raw_parts(b, STRIDE));
    let mut out = Vec::new();
    isect(&d, 0, 1, &mut out);
    let c = (out.len() / 2) as i32;
    OUT_F64 = out;
    c
}}

static mut PIECES: Vec<f64> = Vec::new();

/// 形の並び (n 個) を部品に置き、外接矩形の格子の索引 (box_grid.rs の mode 1、升 1 つに 8・2048・64) を作る
#[unsafe(no_mangle)]
pub unsafe extern "C" fn pieces_grid(p: *const f64, n: usize) { unsafe {
    let d: Vec<f64> = if n == 0 { Vec::new() } else { std::slice::from_raw_parts(p, n * STRIDE).to_vec() };
    let mut bb = vec![0f64; n * 4];
    for i in 0..n {
        let q = &d[i * STRIDE..i * STRIDE + STRIDE];
        let o = i * 4;
        if q[0] == SEG {
            bb[o] = jmin(q[1], q[3]); bb[o + 1] = jmin(q[2], q[4]); bb[o + 2] = jmax(q[1], q[3]); bb[o + 3] = jmax(q[2], q[4]);
        } else {
            let r = q[3];
            bb[o] = q[1] - r; bb[o + 1] = q[2] - r; bb[o + 2] = q[1] + r; bb[o + 3] = q[2] + r;
        }
    }
    PIECES = d;
    crate::cad::common::box_grid::build(bb, n, 8.0, 2048.0, 64.0, 1);
}}
/// (x, y) から r までにある形 (近い順、同じ近さは索引を回った順)
unsafe fn near(x: f64, y: f64, r: f64) -> Vec<(f64, i32)> { unsafe {
    let d = &*(&raw const PIECES);
    let mut found: Vec<(f64, i32)> = Vec::new();
    for i in crate::cad::common::box_grid::query(x - r, y - r, x + r, y + r).unwrap_or_default() {
        let dd = dist(d, i as usize, x, y);
        if dd <= r { found.push((dd, i)); }
    }
    found.sort_by(|a, b| (a.0 - b.0).partial_cmp(&0.0).unwrap_or(std::cmp::Ordering::Equal));
    found
}}
/// (x, y) から r までにある形の番号 (近い順、多くて max 個) を OUT_I32 に。数を返す
#[unsafe(no_mangle)]
pub unsafe extern "C" fn pieces_near(x: f64, y: f64, r: f64, max: f64) -> i32 { unsafe {
    let mut f = near(x, y, r);
    if max >= 0.0 && (f.len() as f64) > max { f.truncate(max as usize); }
    let out: Vec<i32> = f.into_iter().map(|a| a.1).collect();
    let c = out.len() as i32;
    OUT_I32 = out;
    c
}}
/// (x, y) から r までにある交点のうち、いちばん近いもの。押して調べるだけの形は使わない。あれば 1 で OUT_F64 = [x, y, 倍率, 離れ]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn pieces_cross(x: f64, y: f64, r: f64, max: f64) -> i32 { unsafe {
    let d = &*(&raw const PIECES);
    let mut f = near(x, y, r);
    let m2 = max * 2.0;
    if m2 >= 0.0 && (f.len() as f64) > m2 { f.truncate(m2 as usize); }
    let mut nr: Vec<usize> = f.into_iter().map(|a| a.1 as usize).filter(|&i| d[i * STRIDE + 7] == 0.0).collect();
    if max >= 0.0 && (nr.len() as f64) > max { nr.truncate(max as usize); }
    let mut best: Option<[f64; 4]> = None;
    let mut out: Vec<f64> = Vec::new();
    for a in 0..nr.len() {
        for b in a + 1..nr.len() {
            out.clear();
            isect(d, nr[a], nr[b], &mut out);
            let mut k = 0;
            while k + 1 < out.len() {
                let dd = hypot(out[k] - x, out[k + 1] - y);
                if dd <= r && best.is_none_or(|bb| dd < bb[3]) { best = Some([out[k], out[k + 1], d[nr[a] * STRIDE + 6], dd]); }
                k += 2;
            }
        }
    }
    match best { Some(b) => { OUT_F64 = b.to_vec(); 1 } None => 0 }
}}
/// 押して調べるときの候補。索引で (x, y) の r の矩形にかかる形を回った順に、OUT_F64 = (番号, 離れ (文字の枠の対角線は Infinity), 印) の並び。数を返す
#[unsafe(no_mangle)]
pub unsafe extern "C" fn pieces_pick(x: f64, y: f64, r: f64) -> i32 { unsafe {
    let d = &*(&raw const PIECES);
    let mut out: Vec<f64> = Vec::new();
    for i in crate::cad::common::box_grid::query(x - r, y - r, x + r, y + r).unwrap_or_default() {
        let fl = d[i as usize * STRIDE + 7];
        out.push(i as f64);
        out.push(if fl == AREA { f64::INFINITY } else { dist(d, i as usize, x, y) });
        out.push(fl);
    }
    let c = (out.len() / 3) as i32;
    OUT_F64 = out;
    c
}}
/// 点 (x, y) が多角形 (x, y の並び) の中か (偶奇の決まり)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn poly_in(x: f64, y: f64, p: *const f64, n: usize) -> i32 { unsafe {
    let pts = if n == 0 { &[][..] } else { std::slice::from_raw_parts(p, n * 2) };
    let mut inside = false;
    let mut j = n.wrapping_sub(1);
    for i in 0..n {
        let (ax, ay, bx, by) = (pts[i * 2], pts[i * 2 + 1], pts[j * 2], pts[j * 2 + 1]);
        if (ay > y) != (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax { inside = !inside; }
        j = i;
    }
    inside as i32
}}
/// 折れ線の長さと閉じたときの面積 (ふくらみの円弧と弓形も)。p は頂点ごとに x, y, bulge。OUT_F64 = [長さ, 面積, 面積があるか (1・0)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn poly_measure(p: *const f64, n: usize, closed: i32) { unsafe {
    let v = if n == 0 { &[][..] } else { std::slice::from_raw_parts(p, n * 3) };
    let closed = closed != 0;
    let (mut len, mut a2) = (0f64, 0f64);
    let last = if closed { n } else { n.saturating_sub(1) };
    for i in 0..last {
        let w = (i + 1) % n;
        let (px, py, b) = (v[i * 3], v[i * 3 + 1], v[i * 3 + 2]);
        let (qx, qy) = (v[w * 3], v[w * 3 + 1]);
        let c = hypot(qx - px, qy - py);
        a2 += px * qy - qx * py;
        if b.abs() > 1e-10 && c > 0.0 {
            let th = 4.0 * atan(b);
            let r = c / (2.0 * sin(th / 2.0).abs());
            len += th.abs() * r;
            a2 += js_sign(th) * r * r * (th.abs() - sin(th.abs()));
        } else { len += c; }
    }
    let has_bulge = (0..n).any(|i| v[i * 3 + 2].abs() > 1e-10);
    let has = closed && (n >= 3 || (n == 2 && has_bulge));
    OUT_F64 = vec![len, if has { a2.abs() / 2.0 } else { 0.0 }, has as i32 as f64];
}}
/// JS の Math.sign
fn js_sign(v: f64) -> f64 { if v.is_nan() { v } else if v > 0.0 { 1.0 } else if v < 0.0 { -1.0 } else { v } }
