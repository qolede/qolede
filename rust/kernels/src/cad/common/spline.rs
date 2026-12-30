//! 【追加 0.11111】通過点だけのスプラインの制御点とノットを求める (SplineEvaluator.fromFitPoints。DXF・DWG の SPLINE、MLEADER のスプラインの線)。
//!   0.11056 までの src/cad-engine/common/transform.ts の計算をそのまま写した (凍結した写しは tests/unit/ref/spline-fit-ts.ts)。
//!   作り方 (Piegl・Tiller『The NURBS Book』9.2 の 3 次の全体の補間) の説明は transform.ts の注釈。hypot は JS の Math.hypot。
//!
//! 入力 (f64): [点の数 n, 閉じ (0・1、【追加 0.13901】2 = 周期: 継ぎ目も 2 階微分までつなぐ), 頭の接線があるか, x, y, 尻の接線があるか, x, y, 頭の接線の Z, 尻の接線の Z, 媒介変数の取り方, 高さの数 nz,
//!   点 (x, y) × n, 高さ × nz]。結果 (OUT_F64): 求まらなければ [0]、求まれば [1, ノットの数, ノット…, 制御点の数, (番号, x, y) × …]。
//!   番号は通過点 (入力の何番目 + 1) そのものを使う制御点 (頭と尻)、0 は新しい点
use crate::cad::common::acis::hypot3;

#[derive(Clone, Copy)]
struct Q { x: f64, y: f64, id: f64 }   // 点 (id は JS の点の番号)

pub(crate) fn fit(d: &[f64], o: &mut Vec<f64>) -> Option<()> {   // 通過点からスプラインの制御点とノットを求める (求まらなければ None。並びは頭の説明)
    let n_in = d[0] as usize;
    let closed = d[1] != 0.0;
    let (t0, t1) = (if d[2] != 0.0 { Some((d[3], d[4])) } else { None }, if d[5] != 0.0 { Some((d[6], d[7])) } else { None });
    let (t0z, t1z, param) = (d[8], d[9], if d[10].is_nan() { 0.0 } else { d[10] });
    let nz = d[11] as usize;
    let pts = &d[12..12 + 2 * n_in];
    let zs = &d[12 + 2 * n_in..12 + 2 * n_in + nz];
    let zin = if nz == n_in { Some(zs) } else { None };
    let mut qs: Vec<Q> = Vec::new();
    let mut zz: Vec<f64> = Vec::new();
    for i in 0..n_in {
        let (x, y) = (pts[2 * i], pts[2 * i + 1]);
        if !x.is_finite() || !y.is_finite() { continue; }
        let z = match zin { Some(z) if z[i].is_finite() => z[i], _ => 0.0 };
        let dup = match qs.last() { Some(l) => l.x == x && l.y == y && *zz.last().unwrap() == z, None => false };
        if !dup { qs.push(Q { x, y, id: (i + 1) as f64 }); zz.push(z); }
    }
    if closed && qs.len() >= 3 {
        let (f, l) = (qs[0], qs[qs.len() - 1]);
        // 【追加 0.13901】周期: 尻が頭とわずかに違うだけ (丸めの差) なら同じ点にする。別の点として足すと、長さがほぼ 0 の区間ができて形が崩れる
        let tol = 1e-9 * qs.iter().fold(0.0f64, |m, q| m.max((q.x - f.x).abs()).max((q.y - f.y).abs()));
        if d[1] == 2.0 && (f.x - l.x).abs() <= tol && (f.y - l.y).abs() <= tol && (zz[0] - zz[zz.len() - 1]).abs() <= tol { let z = qs.len() - 1; qs[z] = f; zz[z] = zz[0]; }
        else if f.x != l.x || f.y != l.y || zz[0] != zz[zz.len() - 1] { qs.push(f); zz.push(zz[0]); }
    }
    if qs.is_empty() { return None; }
    let n = qs.len() - 1;
    if n < 1 { return None; }
    let (mut total, mut chord) = (0.0, 0.0);
    let mut u = vec![0.0];
    for k in 1..=n {
        let dd = hypot3(qs[k].x - qs[k - 1].x, qs[k].y - qs[k - 1].y, zz[k] - zz[k - 1]);
        chord += dd;
        total += if param == 1.0 { dd.sqrt() } else if param == 2.0 { 1.0 } else { dd };
        u.push(total);
    }
    if !(total > 0.0) || !total.is_finite() || !(chord > 0.0) { return None; }
    for v in u.iter_mut().take(n).skip(1) { *v /= total; }
    u[n] = 1.0;
    let unit = |v: Option<(f64, f64)>, vz: f64| -> Option<(f64, f64)> {
        let (x, y) = v?;
        let l = hypot3(x, y, if vz.is_finite() { vz } else { 0.0 });
        if l > 1e-12 && l.is_finite() { Some((x / l, y / l)) } else { None }
    };
    let mut s = unit(t0, t0z);
    let mut e = unit(t1, t1z);
    if closed && n >= 3 && s.is_none() && e.is_none() {
        let v = unit(Some((qs[1].x - qs[n - 1].x, qs[1].y - qs[n - 1].y)), zz[1] - zz[n - 1]);
        s = v; e = v;
    }
    let total = chord;
    let mut knots = vec![0.0; 4];
    knots.extend_from_slice(&u[1..n]);
    knots.extend_from_slice(&[1.0; 4]);
    let mut p: Vec<Option<Q>> = vec![None; n + 3];
    p[0] = Some(qs[0]);
    p[n + 2] = Some(qs[n]);
    let (k4, k5, ka, kb) = (knots[4], knots[5], 1.0 - knots[n + 2], 1.0 - knots[n + 1]);
    let np = |x: f64, y: f64| Some(Q { x, y, id: 0.0 });
    // 【追加 0.13901】接線の無い周期のスプラインは、継ぎ目の微分を巡回の連立一次方程式で求める (対角が大きいので反復で解ける)
    if d[1] == 2.0 && n >= 3 && t0.and_then(|v| unit(Some(v), t0z)).is_none() && t1.and_then(|v| unit(Some(v), t1z)).is_none() {
        let (mut mx, mut my) = (vec![0.0; n], vec![0.0; n]);
        for _ in 0..60 {
            for k in 0..n {
                let (i, j) = ((k + n - 1) % n, (k + 1) % n);
                let (h0, h1) = (u[i + 1] - u[i], u[k + 1] - u[k]);
                let rhs = |a: f64, b: f64, c: f64| 3.0 * (h1 * (b - a) / h0 + h0 * (c - b) / h1);
                mx[k] = (rhs(qs[i].x, qs[k].x, qs[j].x) - h1 * mx[i] - h0 * mx[j]) / (2.0 * (h0 + h1));
                my[k] = (rhs(qs[i].y, qs[k].y, qs[j].y) - h1 * my[i] - h0 * my[j]) / (2.0 * (h0 + h1));
            }
        }
        if mx[0].is_finite() && my[0].is_finite() {
            p[1] = np(qs[0].x + mx[0] * k4 / 3.0, qs[0].y + my[0] * k4 / 3.0);
            p[n + 1] = np(qs[n].x - mx[0] * ka / 3.0, qs[n].y - my[0] * ka / 3.0);
            s = None; e = None;
        }
    }
    if let Some((sx, sy)) = s { p[1] = np(qs[0].x + sx * total * k4 / 3.0, qs[0].y + sy * total * k4 / 3.0); }
    if let Some((ex, ey)) = e { p[n + 1] = np(qs[n].x - ex * total * ka / 3.0, qs[n].y - ey * total * ka / 3.0); }
    let (sa, sb) = (k5 / (k4 + k5), k4 / (k4 + k5));
    let (ea, eb) = (kb / (ka + kb), ka / (ka + kb));
    let emit = |o: &mut Vec<f64>, knots: &[f64], p: &[Option<Q>]| {
        o.push(1.0); o.push(knots.len() as f64); o.extend_from_slice(knots);
        o.push(p.len() as f64);
        for q in p { let q = q.unwrap(); o.push(q.id); o.push(q.x); o.push(q.y); }
    };
    if n == 1 {
        if p[1].is_none() { p[1] = np(qs[0].x + (qs[1].x - qs[0].x) / 3.0, qs[0].y + (qs[1].y - qs[0].y) / 3.0); }
        if p[2].is_none() { p[2] = np(qs[0].x + 2.0 * (qs[1].x - qs[0].x) / 3.0, qs[0].y + 2.0 * (qs[1].y - qs[0].y) / 3.0); }
        emit(o, &knots, &p);
        return Some(());
    }
    let basis = |span: usize, t: f64| -> [f64; 4] {
        let (mut nn, mut left, mut right) = ([1.0, 0.0, 0.0, 0.0], [0.0; 4], [0.0; 4]);
        for j in 1..=3 {
            left[j] = t - knots[span + 1 - j]; right[j] = knots[span + j] - t;
            let mut saved = 0.0;
            for r in 0..j {
                let den = right[r + 1] + left[j - r];
                let tmp = if den != 0.0 { nn[r] / den } else { 0.0 };
                nn[r] = saved + right[r + 1] * tmp;
                saved = left[j - r] * tmp;
            }
            nn[j] = saved;
        }
        nn
    };
    let m = n - 1;
    let (mut a, mut b, mut c, mut rx, mut ry) = (vec![0.0; m], vec![0.0; m], vec![0.0; m], vec![0.0; m], vec![0.0; m]);
    for k in 1..n {
        let nn = basis(k + 3, u[k]);
        let i = k - 1;
        a[i] = nn[0]; b[i] = nn[1]; c[i] = nn[2];
        let (mut x, mut y) = (qs[k].x, qs[k].y);
        if k == 1 {
            if let Some(p1) = p[1] { x -= nn[0] * p1.x; y -= nn[0] * p1.y; }
            else { x -= nn[0] * sa * qs[0].x; y -= nn[0] * sa * qs[0].y; b[i] += nn[0] * sb; }
            a[i] = 0.0;
        }
        if k == n - 1 {
            if let Some(pn) = p[n + 1] { x -= nn[2] * pn.x; y -= nn[2] * pn.y; }
            else { x -= nn[2] * ea * qs[n].x; y -= nn[2] * ea * qs[n].y; b[i] += nn[2] * eb; }
            c[i] = 0.0;
        }
        rx[i] = x; ry[i] = y;
    }
    for i in 1..m {
        if b[i - 1] == 0.0 { return None; }
        let w = a[i] / b[i - 1];
        b[i] -= w * c[i - 1]; rx[i] -= w * rx[i - 1]; ry[i] -= w * ry[i - 1];
    }
    if b[m - 1] == 0.0 { return None; }
    let (mut xs, mut ys) = (vec![0.0; m], vec![0.0; m]);
    xs[m - 1] = rx[m - 1] / b[m - 1]; ys[m - 1] = ry[m - 1] / b[m - 1];
    for i in (0..m.saturating_sub(1)).rev() { xs[i] = (rx[i] - c[i] * xs[i + 1]) / b[i]; ys[i] = (ry[i] - c[i] * ys[i + 1]) / b[i]; }
    for i in 0..m {
        if !xs[i].is_finite() || !ys[i].is_finite() { return None; }
        p[i + 2] = np(xs[i], ys[i]);
    }
    if p[1].is_none() { let p2 = p[2].unwrap(); p[1] = np(sa * qs[0].x + sb * p2.x, sa * qs[0].y + sb * p2.y); }
    if p[n + 1].is_none() { let pn = p[n].unwrap(); p[n + 1] = np(ea * qs[n].x + eb * pn.x, ea * qs[n].y + eb * pn.y); }
    emit(o, &knots, &p);
    Some(())
}

/// 【追加 0.11111】通過点から制御点とノット (並びは頭の注釈)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn cad_fit_spline(ptr: *const f64, n: usize) { unsafe {
    let d = if n == 0 { &[][..] } else { std::slice::from_raw_parts(ptr, n) };
    let o = &mut *(&raw mut crate::OUT_F64);
    o.clear();
    if d.len() < 12 || fit(d, o).is_none() { o.clear(); o.push(0.0); }
}}
