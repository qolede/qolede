// 【追加 0.11825】CAD の共通の後始末のうち、形の計算 (DWG と DXF で分け合う)。最初はハッチングの境界の辺を点の列にする所
// (0.11824 までの dwg-hatch.ts の arcEdgePoints・ellipseEdgePoints・bulgePathPoints・splineEdgePoints・appendEdge。凍結した写しは
// tests/unit/ref/dwg-ts/dwg-hatch.ts)。点の数・計算の順は同じ。三角関数・Math.atan・Math.hypot は JS の Math を import して呼ぶ
// (V8 と同じ値にするため)。Math.max は NaN の扱いが f64::max と違うので acis.rs の js_max を使う。
// 点の列は [x0, y0, x1, y1, …] の f64 の並び。
use crate::acis::{cos, hypot2, js_max, sin};

#[link(wasm_import_module = "env")]
extern "C" {
    fn js_atan(x: f64) -> f64;
}
fn atan(x: f64) -> f64 { unsafe { js_atan(x) } }

const TAU: f64 = std::f64::consts::PI * 2.0;

/// 開始角から終了角までの角度の差 (ラジアン)。0 のときは 1 周 (JS の % は f64 の % と同じ)
fn sweep_of(start: f64, end: f64) -> f64 {
    let mut d = (end - start) % TAU;
    if d <= 1e-12 { d += TAU; }
    d
}
/// 繰り返しの回数 (JS の for (i = 0; i <= n; i++) で n が NaN なら 0 回)
fn steps(n: f64) -> Option<i64> { if n.is_nan() { None } else { Some(n as i64) } }

/// 円弧の辺。角度はラジアン。時計回り (ccw = false) の辺の角度は DXF の決まりどおり逆向きに測る
pub(crate) fn arc_points(cx: f64, cy: f64, r: f64, sa: f64, ea: f64, ccw: bool, out: &mut Vec<f64>) {
    let sw = sweep_of(sa, ea);
    let n = js_max(2.0, (sw / TAU * 64.0).ceil());
    let dir = if ccw { 1.0 } else { -1.0 };
    if let Some(m) = steps(n) {
        for i in 0..=m {
            let a = dir * (sa + sw * i as f64 / n);
            out.push(cx + r * cos(a)); out.push(cy + r * sin(a));
        }
    }
}
/// 楕円弧の辺。mx,my は長軸の端までの向き
pub(crate) fn ellipse_points(cx: f64, cy: f64, mx: f64, my: f64, ratio: f64, sa: f64, ea: f64, ccw: bool, out: &mut Vec<f64>) {
    let sw = sweep_of(sa, ea);
    let n = js_max(2.0, (sw / TAU * 96.0).ceil());
    let dir = if ccw { 1.0 } else { -1.0 };
    if let Some(m) = steps(n) {
        for i in 0..=m {
            let a = dir * (sa + sw * i as f64 / n);
            let c = cos(a); let t = sin(a) * ratio;
            out.push(cx + mx * c - my * t); out.push(cy + my * c + mx * t);
        }
    }
}
/// 膨らみ付きの折れ線の点の列。pts は [x, y, …]、bulges は頂点ごと (足りない・NaN は 0。JS の bulges[i] || 0)
pub(crate) fn bulge_points(pts: &[f64], bulges: &[f64], closed: bool, out: &mut Vec<f64>) {
    let n = pts.len() / 2;
    for i in 0..n {
        let (px, py) = (pts[2 * i], pts[2 * i + 1]);
        out.push(px); out.push(py);
        let b = bulges.get(i).copied().filter(|x| !x.is_nan()).unwrap_or(0.0);
        if b.abs() < 1e-10 || (i == n - 1 && !closed) { continue; }
        let j = (i + 1) % n;
        let (qx, qy) = (pts[2 * j], pts[2 * j + 1]);
        let dx = qx - px; let dy = qy - py; let c = hypot2(dx, dy);
        if c < 1e-12 { continue; }
        let th = 4.0 * atan(b); let r = c * (1.0 + b * b) / (4.0 * b.abs());
        let k = (1.0 - b * b) / (4.0 * b);   // 弦の中点から中心へ (弦の長さに対する比)
        let ox = (px + qx) / 2.0 - dy * k; let oy = (py + qy) / 2.0 + dx * k;
        let a0 = crate::acis::atan2(py - oy, px - ox);
        let m = js_max(2.0, (th.abs() / TAU * 64.0).ceil());
        if let Some(mm) = steps(m) {
            for jj in 1..mm.max(1) {
                let a = a0 + th * jj as f64 / m;
                out.push(ox + r * cos(a)); out.push(oy + r * sin(a));
            }
        }
    }
}
/// B スプラインを点の列にする (de Boor)。結び目が合わないときは Ok(false) (点は足さない)。weights は制御点ごと (None は 1)。
/// 次数が制御点の数以上で制御点の外を見るときは Err (0.11824 までの JS は undefined の .x を読んで TypeError で止まった)
pub(crate) fn spline_points(degree: i64, knots: &[f64], ctrl: &[f64], weights: Option<&[f64]>, out: &mut Vec<f64>) -> Result<bool, ()> {
    let n = (ctrl.len() / 2) as i64; let p = degree;
    if n < 2 || p < 1 || (knots.len() as i64) < n + p + 1 { return Ok(false); }
    let (t0, t1) = (knots[p as usize], knots[n as usize]);
    if !(t1 > t0) { return Ok(false); }
    let steps = (n * 8).max(16).min(512);
    let mut tmp: Vec<f64> = Vec::with_capacity(2 * (steps as usize + 1));
    let (mut dx, mut dy, mut dw) = (vec![0.0; p as usize + 1], vec![0.0; p as usize + 1], vec![0.0; p as usize + 1]);
    for s in 0..=steps {
        let t = if s == steps { t1 } else { t0 + (t1 - t0) * s as f64 / steps as f64 };
        let mut k = p;
        while k < n - 1 && t >= knots[(k + 1) as usize] { k += 1; }
        for j in 0..=p {
            let idx = (k - p + j) as usize;
            if 2 * idx + 1 >= ctrl.len() { return Err(()); }
            let w = match weights { Some(ws) if ws.get(idx).map_or(false, |&x| x > 0.0) => ws[idx], _ => 1.0 };
            dx[j as usize] = ctrl[2 * idx] * w; dy[j as usize] = ctrl[2 * idx + 1] * w; dw[j as usize] = w;
        }
        for r in 1..=p {
            let mut j = p;
            while j >= r {
                let i = k - p + j;
                let den = knots[(i + p - r + 1) as usize] - knots[i as usize];
                let al = if den > 0.0 { (t - knots[i as usize]) / den } else { 0.0 };
                let (ju, jm) = (j as usize, (j - 1) as usize);
                dx[ju] = (1.0 - al) * dx[jm] + al * dx[ju];
                dy[ju] = (1.0 - al) * dy[jm] + al * dy[ju];
                dw[ju] = (1.0 - al) * dw[jm] + al * dw[ju];
                j -= 1;
            }
        }
        let pu = p as usize;
        if !(dw[pu] > 0.0) { return Ok(false); }
        tmp.push(dx[pu] / dw[pu]); tmp.push(dy[pu] / dw[pu]);
    }
    out.extend_from_slice(&tmp);
    Ok(true)
}
/// 辺をつなげる (継ぎ目の同じ点は 1 つにする)。lp は輪の点の列、edge は辺の点の列
pub(crate) fn append_edge(lp: &mut Vec<f64>, edge: &[f64]) {
    for q in edge.chunks_exact(2) {
        let l = lp.len();
        if l >= 2 && (lp[l - 2] - q[0]).abs() < 1e-9 && (lp[l - 1] - q[1]).abs() < 1e-9 { continue; }
        lp.push(q[0]); lp.push(q[1]);
    }
}
