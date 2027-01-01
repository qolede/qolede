// 【追加 0.11002】CAD の共通の後始末のうち、形の計算 (DWG と DXF で分け合う)。最初はハッチングの境界の辺を点の列にする所
// (0.11001 までの dwg-hatch.ts の arcEdgePoints・ellipseEdgePoints・bulgePathPoints・splineEdgePoints・appendEdge。凍結した写しは
// tests/unit/ref/dwg-ts/dwg-hatch.ts)。点の数・計算の順は同じ。三角関数・Math.atan・Math.hypot は JS の Math を import して呼ぶ
// (V8 と同じ値にするため)。Math.max は NaN の扱いが f64::max と違うので acis.rs の js_max を使う。
// 点の列は [x0, y0, x1, y1, …] の f64 の並び。
// 【追加 0.11004】ブロックの切り抜きの境界 (0.11003 までの xclip.ts の xclipPolygon と XClip.fromRead の内側選び) と、地理位置の値を整える所
// (geodata.ts の GeoDataReader.norm) も。凍結した写しは tests/unit/ref/xclip-poly-ts.ts と tests/unit/ref/dwg-ts/geodata.ts。
// 【追加 0.11051】ブロックの展開の座標の変換の式 (post-process.ts の DocumentPostProcessor.bulgePoints・linearEllipse・textAffine)。
// JS からは src/cad-engine/common/geom.ts が呼ぶ。凍結した写しは tests/unit/ref/post-geom-ts.ts
use crate::cad::common::acis::{atan2, cos, hypot2, hypot3, js_max, js_min, sin};

#[link(wasm_import_module = "env")]
unsafe extern "C" {
    fn js_atan(x: f64) -> f64;   // JS の Math.atan を呼ぶ (wasm の外の部品)
}
fn atan(x: f64) -> f64 { unsafe { js_atan(x) } }   // JS の Math.atan (結果を JS と同じにするため JS 側を呼ぶ)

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
        let a0 = crate::cad::common::acis::atan2(py - oy, px - ox);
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
/// 次数が制御点の数以上で制御点の外を見るときは Err (0.11001 までの JS は undefined の .x を読んで TypeError で止まった)
pub(crate) fn spline_points(degree: i64, knots: &[f64], ctrl: &[f64], weights: Option<&[f64]>, out: &mut Vec<f64>) -> Result<bool, ()> {
    let n = (ctrl.len() / 2) as i64; let p = degree;
    // 次数が桁外れの壊れた値は、計算が次数の 2 乗で終わらないので点にしない (呼ぶ側は通過点・制御点で描く)
    if n < 2 || !(1..=100).contains(&p) || (knots.len() as i64) < n + p + 1 { return Ok(false); }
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
            let w = match weights { Some(ws) if ws.get(idx).is_some_and(|&x| x > 0.0) => ws[idx], _ => 1.0 };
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
    for q in edge.as_chunks::<2>().0 {
        let l = lp.len();
        if l >= 2 && (lp[l - 2] - q[0]).abs() < 1e-9 && (lp[l - 1] - q[1]).abs() < 1e-9 { continue; }
        lp.push(q[0]); lp.push(q[1]);
    }
}

/// 【追加 0.11004】ブロックの切り抜きの境界 (xclipPolygon)。pts は切り抜いたときの図面の座標の点の列 [x, y, …]、inv は図面 → ブロックの座標の
/// 4×3 の行列 (行ごと)。点が 2 つなら長方形 (対角の 2 隅)。最後の点が最初と同じなら除く。3 点に満たない・数でない・行列が足りないときは None
pub(crate) fn xclip_polygon(pts: &[f64], inv: &[f64]) -> Option<Vec<f64>> {
    let n = pts.len() / 2;
    if n < 2 || inv.len() < 12 || !inv.iter().all(|v| v.is_finite()) || !pts[..2 * n].iter().all(|v| v.is_finite()) { return None; }
    let ring: Vec<f64> = if n == 2 { vec![pts[0], pts[1], pts[2], pts[1], pts[2], pts[3], pts[0], pts[3]] } else { pts[..2 * n].to_vec() };
    let mut out: Vec<f64> = Vec::with_capacity(ring.len());
    for q in ring.as_chunks::<2>().0 {
        let (x, y) = (q[0], q[1]);
        out.push(inv[0] * x + inv[1] * y + inv[3]);
        out.push(inv[4] * x + inv[5] * y + inv[7]);
    }
    let l = out.len();
    if l > 6 && out[0] == out[l - 2] && out[1] == out[l - 1] { out.truncate(l - 2); }
    if out.len() >= 6 { Some(out) } else { None }
}
/// 外接の四角の面積 (Math.min・Math.max と同じ NaN の扱い)
fn box_area(q: &[f64]) -> f64 {
    let (mut x0, mut y0, mut x1, mut y1) = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
    for p in q.as_chunks::<2>().0 { x0 = js_min(x0, p[0]); y0 = js_min(y0, p[1]); x1 = js_max(x1, p[0]); y1 = js_max(y1, p[1]); }
    (x1 - x0) * (y1 - y0)
}
/// 【追加 0.11004】反転した切り抜き: 境界と内側のうち外接の四角が小さい方 (XClip.fromRead と同じ。ezdxf の ClippingPath.inner_polygon)
pub(crate) fn xclip_pick(poly: Vec<f64>, inner: Option<Vec<f64>>) -> Vec<f64> {
    match inner { Some(i) if box_area(&i) < box_area(&poly) => i, _ => poly }
}
/// 単位の番号 (DXF の $INSUNITS と同じ) → m。分からなければ 0
fn unit_m(u: f64) -> f64 {
    const T: [(f64, f64); 14] = [(1.0, 0.0254), (2.0, 0.3048), (3.0, 1609.344), (4.0, 0.001), (5.0, 0.01), (6.0, 1.0), (7.0, 1000.0), (8.0, 0.0000000254),
        (9.0, 0.0000254), (10.0, 0.9144), (14.0, 0.1), (15.0, 10.0), (16.0, 100.0), (21.0, 1200.0 / 3937.0)];
    // JS の UNIT_M[u] は数を文字にした名前で引く (-0 は "0"、小数・NaN は無い)
    T.iter().find(|t| t.0 == u).map_or(0.0, |t| t.1)
}
/// 【追加 0.11004】地理位置の値を整える (GeoDataReader.norm)。g = [図面の x, y, 座標系の x, y, 尺度, 単位, 北の x, y] を書き換える。
/// 使えなければ false (位置が数でない・尺度が 0 以下で単位からも決まらない)
pub(crate) fn geo_norm(g: &mut [f64; 8]) -> bool {
    if !(g[0].is_finite() && g[1].is_finite()) || !(g[2].is_finite() && g[3].is_finite()) { return false; }
    if !(g[4].is_finite() && g[4] > 0.0) { g[4] = unit_m(g[5]); }
    if !(g[4] > 0.0) { return false; }
    let n = hypot2(g[6], g[7]);
    if n.is_finite() && n > 1e-12 { g[6] /= n; g[7] /= n; } else { g[6] = 0.0; g[7] = 1.0; }
    true
}

fn out_f64() -> &'static mut Vec<f64> { unsafe { &mut *(&raw mut crate::OUT_F64) } }   // 答えの数の置き場 (OUT_F64)
const PI: f64 = std::f64::consts::PI;
/// JS の Math.sign (NaN は NaN、±0 はそのまま)
fn js_sign(x: f64) -> f64 { if x > 0.0 { 1.0 } else if x < 0.0 { -1.0 } else { x } }

/// 【追加 0.11051】ふくらみ (bulge) のある折れ線を、円弧の区間を 5 度ごとの点に分けた点列にする (bulgePoints)。
/// vs は [x, y, ふくらみ] の並び。out に [x, y, …] を足す
pub(crate) fn bulge_arc_points(vs: &[f64], closed: bool, out: &mut Vec<f64>) {
    let n = vs.len() / 3;
    for i in 0..n {
        let (ax, ay) = (vs[3 * i], vs[3 * i + 1]);
        out.push(ax); out.push(ay);
        if i == n - 1 && !closed { break; }
        let j = (i + 1) % n;
        let (bx, by, bu) = (vs[3 * j], vs[3 * j + 1], vs[3 * i + 2]);
        if bu == 0.0 || bu.is_nan() { continue; }   // JS の !bu
        let th = 4.0 * atan(bu);
        let (dx, dy) = (bx - ax, by - ay);
        let ch = hypot2(dx, dy);
        if !(ch > 0.0) { continue; }
        let r = ch / (2.0 * sin(th.abs() / 2.0));
        let hmid = r * cos(th.abs() / 2.0) * js_sign(bu);
        let (mx, my) = ((ax + bx) / 2.0, (ay + by) / 2.0);
        let (cx, cy) = (mx - dy / ch * hmid, my + dx / ch * hmid);
        let st = atan2(ay - cy, ax - cx);
        let k = js_max(2.0, (th.abs() / (5.0 * PI / 180.0)).ceil());
        let mut q = 1.0;
        while q < k {
            let t = st + th * q / k;
            out.push(cx + r * cos(t)); out.push(cy + r * sin(t));
            q += 1.0;
        }
    }
    if closed && n > 0 { out.push(vs[0]); out.push(vs[1]); }
}
/// 【追加 0.11051】ふくらみの点列を OUT_F64 に。ptr は [x, y, ふくらみ] を n 個
#[unsafe(no_mangle)]
pub unsafe extern "C" fn cad_bulge_points(ptr: *const f64, n: usize, closed: u32) { unsafe {
    let vs = if n == 0 { &[][..] } else { std::slice::from_raw_parts(ptr, 3 * n) };
    let o = out_f64();
    o.clear();
    bulge_arc_points(vs, closed != 0, o);
}}
/// 【追加 0.11051】縦横の尺度が違う置き方の線形の部分 (a b; c d) で向き rot_deg (度) の文字を写したときの [向き (度), 高さの倍率, 幅係数の倍率,
/// 基線の方向の伸び] (textAffine)
pub(crate) fn text_affine(rot_deg: f64, a: f64, b: f64, c: f64, d: f64) -> [f64; 4] {
    let t = rot_deg * PI / 180.0;
    let (ct, st) = (cos(t), sin(t));
    let (ux, uy) = (a * ct + b * st, c * ct + d * st);
    let h = hypot2(ux, uy);
    let uk = if h == 0.0 || h.is_nan() { 1e-300 } else { h };
    let det = (a * d - b * c).abs();
    let hk = det / uk;
    [atan2(uy, ux) * 180.0 / PI, hk, if hk > 0.0 { uk / hk } else { 1.0 }, uk]
}
#[unsafe(no_mangle)]
pub extern "C" fn cad_text_affine(rot_deg: f64, a: f64, b: f64, c: f64, d: f64) {   // text_affine の答えを OUT_F64 に置く
    let o = out_f64();
    o.clear();
    o.extend_from_slice(&text_affine(rot_deg, a, b, c, d));
}
/// 【追加 0.11051】楕円 (中心 + u cos t + v sin t) に線形の変換 (a b; c d) を掛けた楕円の [長軸の端 x, y, 短軸の比, 始め, 終わり] (linearEllipse)
pub(crate) fn linear_ellipse(ux: f64, uy: f64, vx: f64, vy: f64, sp: f64, ep: f64, a: f64, b: f64, c: f64, d: f64) -> [f64; 5] {
    let (uxx, uyy, vxx, vyy) = (a * ux + b * uy, c * ux + d * uy, a * vx + b * vy, c * vx + d * vy);
    let t0 = 0.5 * atan2(2.0 * (uxx * vxx + uyy * vyy), (uxx * uxx + uyy * uyy) - (vxx * vxx + vyy * vyy));
    let (c0, s0) = (cos(t0), sin(t0));
    let (mut px, mut py, mut qx, mut qy) = (uxx * c0 + vxx * s0, uyy * c0 + vyy * s0, -uxx * s0 + vxx * c0, -uyy * s0 + vyy * c0);
    let (mut a0, mut a1) = (sp - t0, ep - t0);
    if hypot2(qx, qy) > hypot2(px, py) {
        let (tx, ty) = (px, py);
        px = qx; py = qy; qx = -tx; qy = -ty;
        a0 -= PI / 2.0; a1 -= PI / 2.0;
    }
    let len = hypot2(px, py);
    let ratio = if len > 0.0 { hypot2(qx, qy) / len } else { 1.0 };
    if px * qy - py * qx < 0.0 { let t = a0; a0 = -a1; a1 = -t; }
    [px, py, ratio, a0, a1]
}
#[unsafe(no_mangle)]
pub extern "C" fn cad_linear_ellipse(ux: f64, uy: f64, vx: f64, vy: f64, sp: f64, ep: f64, a: f64, b: f64, c: f64, d: f64) {   // linear_ellipse の答えを OUT_F64 に置く
    let o = out_f64();
    o.clear();
    o.extend_from_slice(&linear_ellipse(ux, uy, vx, vy, sp, ep, a, b, c, d));
}

/// 【追加 0.11052】ブロックの挿入 1 つの置き方 (post-process.ts の transformInsertEntities の tp と線形の部分 LA〜LD)
struct Place { bpx: f64, bpy: f64, tsx: f64, tsy: f64, ipx: f64, ipy: f64, rot: f64, cos: f64, sin: f64, non_uni: bool, la: f64, lb: f64, lc: f64, ld: f64 }
impl Place {
    /// p = [基点 x, y, 倍率 x, y, 挿入点 x, y, 回転 (度)]
    fn new(p: &[f64]) -> Place {
        let rot = p[6] * PI / 180.0;
        let (c, s) = (cos(rot), sin(rot));
        let (sx, sy) = (p[2], p[3]);
        let non_uni = ((sx.abs() - sy.abs()).abs()) > 1e-9 * js_max(sx.abs(), sy.abs());
        Place { bpx: p[0], bpy: p[1], tsx: sx, tsy: sy, ipx: p[4], ipy: p[5], rot: p[6], cos: c, sin: s, non_uni, la: c * sx, lb: -s * sy, lc: s * sx, ld: c * sy }
    }
    fn tp(&self, x: f64, y: f64, o: &mut Vec<f64>) {   // 点を挿入の置き方 (基点・尺度・回転・位置) で写して o に足す
        let (dx, dy) = ((x - self.bpx) * self.tsx, (y - self.bpy) * self.tsy);
        o.push(dx * self.cos - dy * self.sin + self.ipx);
        o.push(dx * self.sin + dy * self.cos + self.ipy);
    }
    fn lin_ellipse(&self, ux: f64, uy: f64, vx: f64, vy: f64, sp: f64, ep: f64) -> [f64; 5] { linear_ellipse(ux, uy, vx, vy, sp, ep, self.la, self.lb, self.lc, self.ld) }   // 挿入の線形の変換を掛けただ円
}
/// 【追加 0.11052】ブロックの展開で図形 1 つの形を置く先へ (0.11051 までの transformInsertEntities の emit の中の式)。
/// 入力 ptr は [置き方 7 数, 図形の数…]、結果は OUT_F64。種類と並び:
///   0 点の列 [x, y, …] → [x, y, …]
///   1 円 [cx, cy, r] → 縦横の尺度が同じなら [0, cx, cy, r]、違えば楕円 [1, cx, cy, mx, my, 比, 始め, 終わり]
///   2 円弧 [cx, cy, r, 始め, 終わり, 時計回り] → [0, cx, cy, r, 始め, 終わり, 時計回り] か楕円 (1 と同じ)
///   3 折れ線 [閉じ, n, (x, y, ふくらみ) × n] → [点に分けたか, (x, y, ふくらみ) × m] (尺度が違いふくらみがあれば点に分けてふくらみ 0)
///   4 楕円 [cx, cy, mx, my, 比, 始め, 終わり] → [cx, cy, mx, my, 比, 始め, 終わり]
///   5 XLINE [x, y, 向き x, y] → [x, y, 向き x, y]
///   6 文字・7 MTEXT・8 ハッチング (place_text・place_mtext・place_hatch の注釈)
///   9 寸法・10 入れ子の挿入 (下の注釈)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn cad_place(kind: u32, ptr: *const f64, n: usize) { unsafe {
    let a = if n == 0 { &[][..] } else { std::slice::from_raw_parts(ptr, n) };
    let o = out_f64();
    o.clear();
    if a.len() < 7 { return; }
    let pl = Place::new(&a[..7]);
    let d = &a[7..];
    match kind {
        0 => for q in d.as_chunks::<2>().0 { pl.tp(q[0], q[1], o); },
        1 => {
            let (cx, cy, r) = (d[0], d[1], d[2]);
            if pl.non_uni {
                let q = pl.lin_ellipse(r, 0.0, 0.0, r, 0.0, 2.0 * PI);
                o.push(1.0); pl.tp(cx, cy, o); o.extend_from_slice(&q);
            } else { o.push(0.0); pl.tp(cx, cy, o); o.push(r * pl.tsx.abs()); }
        }
        2 => {
            let (cx, cy, r, sa, ea, cw) = (d[0], d[1], d[2], d[3], d[4], d[5] != 0.0);
            if pl.non_uni {
                let a0 = (if cw { ea } else { sa }) * PI / 180.0;
                let a1 = (if cw { sa } else { ea }) * PI / 180.0;
                let q = pl.lin_ellipse(r, 0.0, 0.0, r, a0, if a1 > a0 { a1 } else { a1 + 2.0 * PI });
                o.push(1.0); pl.tp(cx, cy, o); o.extend_from_slice(&q);
            } else {
                let rot_deg = atan2(pl.sin, pl.cos) * 180.0 / PI;
                let (isx, isy) = (pl.tsx, pl.tsy);
                let mirrored = isx * isy < 0.0;
                let s2 = atan2(isy * sin(sa * PI / 180.0), isx * cos(sa * PI / 180.0)) * 180.0 / PI + rot_deg;
                let e2 = if mirrored { s2 - (ea - sa) } else { s2 + (ea - sa) };
                o.push(0.0); pl.tp(cx, cy, o);
                o.push(r * isx.abs()); o.push(s2); o.push(e2); o.push(if mirrored != cw { 1.0 } else { 0.0 });
            }
        }
        3 => {
            let closed = d[0] != 0.0;
            let m = d[1] as usize;
            let vs = &d[2..2 + 3 * m];
            let has_bulge = vs.as_chunks::<3>().0.iter().any(|v| v[2] != 0.0 && !v[2].is_nan());
            o.push(if pl.non_uni && has_bulge { 1.0 } else { 0.0 });
            if pl.non_uni && has_bulge {
                let mut pts = Vec::new();
                bulge_arc_points(vs, closed, &mut pts);
                for q in pts.as_chunks::<2>().0 { pl.tp(q[0], q[1], o); o.push(0.0); }
            } else {
                let bsign = if pl.tsx * pl.tsy < 0.0 { -1.0 } else { 1.0 };
                for v in vs.as_chunks::<3>().0 {
                    pl.tp(v[0], v[1], o);
                    o.push(if v[2] != 0.0 && !v[2].is_nan() { v[2] * bsign } else { v[2] });
                }
            }
        }
        4 => {
            let (cx, cy, mx, my, r, sp, ep) = (d[0], d[1], d[2], d[3], d[4], d[5], d[6]);
            pl.tp(cx, cy, o);
            if pl.non_uni {
                o.extend_from_slice(&pl.lin_ellipse(mx, my, -my * r, mx * r, sp, ep));
            } else {
                let (sx, sy) = (pl.tsx, pl.tsy);
                let (x, y) = (mx * sx, my * sy);
                o.push(x * pl.cos - y * pl.sin); o.push(x * pl.sin + y * pl.cos);
                let em = sx * sy < 0.0;
                o.push(r);
                if em { o.push(-ep); o.push(-sp); } else { o.push(sp); o.push(ep); }
            }
        }
        5 => {
            pl.tp(d[0], d[1], o);
            let (dx, dy) = (d[2], d[3]);
            o.push(pl.la * dx + pl.lb * dy); o.push(pl.lc * dx + pl.ld * dy);
        }
        6 => place_text(&pl, d, o),
        7 => place_mtext(&pl, d, o),
        8 => place_hatch(&pl, d, o),
        9 => {
            // 寸法 [向き (弧度), 測った値, 文字の高さ, 文字の向き (度), 点 4 つ (x, y)] → [向き, 測った値, 文字の高さ, 文字の向き, 点 4 つ]
            let rd = atan2(pl.sin, pl.cos);
            o.push(d[0] + rd);
            o.push(d[1] * pl.tsx.abs());
            o.push(if d[2].is_finite() { d[2] * pl.tsy.abs() } else { f64::NAN });
            o.push(if d[3].is_finite() { d[3] + rd * 180.0 / PI } else { f64::NAN });
            for q in d[4..12].as_chunks::<2>().0 { pl.tp(q[0], q[1], o); }
        }
        10 => {
            // 入れ子の挿入 [位置 x, y, 倍率 x, y, 回転 (度)] → [子をこのブロックの座標で展開するか, 位置 x, y, 倍率 x, y, 回転]
            let (x, y, sx, sy, r) = (d[0], d[1], d[2], d[3], d[4]);
            o.push(if pl.non_uni && sin(r * PI / 180.0).abs() > 1e-12 { 1.0 } else { 0.0 });
            pl.tp(x, y, o);
            o.push(sx * pl.tsx); o.push(sy * pl.tsy);
            o.push(if pl.tsx * pl.tsy < 0.0 { pl.rot - r } else { r + pl.rot });
        }
        _ => {}
    }
}}

/// 【追加 0.11053】文字 [向き (度), 高さ, 幅係数, 等幅の幅, 字間, 裏返さない (JWW), 位置 x, y, 揃えの点 x, y, 縦書きか, 等幅の幅が無い時の文字の長さ, JWW のファイルの始点と終点の距離 (無ければ NaN)]
///   → [向き, 高さ, 縦横の尺度が違ったか (1 なら幅係数を使う), 幅係数, 等幅の幅を置くか, 幅, 字間を置くか, 字間, 位置 x, y, 揃えの点 x, y]
fn place_text(pl: &Place, d: &[f64], o: &mut Vec<f64>) {
    let (r0, h, wf, fit_w, fit_sp, unmir) = (d[0], d[1], d[2], d[3], d[4], d[5] != 0.0);
    let mut rot = r0 + atan2(pl.sin, pl.cos) * 180.0 / PI;
    // 【追加】JWW の部分図の文字 (仕様書 8A.1)。1 = ［文字も倍率］: 倍率の符号ごと移す (鏡の印は呼ぶ側)。2 = 位置だけを移し、大きさを変えない。
    //   3 = 2 で［文字も倍率］もある: 字間にだけ X の倍率 (符号つき) を掛け、移した基準線の中点に文字の中央を合わせる (d[14] は字数)
    let mode = d.get(13).map_or(0, |&m| m as u32);
    let flip = mode == 1 || (unmir && pl.tsx * pl.tsy < 0.0);
    if flip {
        let t = r0 * PI / 180.0;
        let (ct, st) = (cos(t), sin(t));
        rot = atan2(pl.lc * ct + pl.ld * st, pl.la * ct + pl.lb * st) * 180.0 / PI;
    }
    let aff = if pl.non_uni { Some(text_affine(r0, pl.la, pl.lb, pl.lc, pl.ld)) } else { None };
    if let Some(a) = aff && !flip && pl.la * pl.ld - pl.lb * pl.lc > 0.0 { rot = a[0]; }
    o.push(rot);
    // 大きさを変えない文字 (mode 2) は、高さ・幅係数・幅・字間をそのままにする
    let keep = mode == 2 || mode == 3;
    let aff = if keep { None } else { aff };
    o.push(match aff { Some(a) => h * a[1], None if keep => h, None => h * pl.tsy.abs() });
    o.push(if aff.is_some() { 1.0 } else { 0.0 });
    o.push(match aff { Some(a) => wf * a[2], None => wf });
    let xk = match aff { Some(a) => a[3], None if keep => 1.0, None => pl.tsx.abs() };
    let set_w = fit_w.is_finite() && fit_w > 0.0;
    let set_sp = fit_sp.is_finite() && fit_sp != 0.0;
    let sp = if mode == 3 { fit_sp * pl.tsx } else { fit_sp * xk };
    let w = if mode == 3 && set_w && set_sp { fit_w + (d.get(14).copied().unwrap_or(1.0) - 1.0).max(0.0) * (sp - fit_sp) } else { fit_w * xk };
    o.push(if set_w { 1.0 } else { 0.0 }); o.push(w);
    o.push(if set_sp { 1.0 } else { 0.0 }); o.push(sp);
    // 【追加 0.12901】Jw_cad は負の倍率の部分図の文字を、鏡像にした文字の枠の位置に読める向きで描く。
    //   X の倍率が負なら移した終点から移した始点へ向け、枠が基線の反対側に来る時は基線を字の高さだけずらす (横書きだけ)
    let (vertical, len) = (d[10] != 0.0, d[11]);
    if mode == 0 && unmir && !vertical && (pl.tsx < 0.0 || pl.tsy < 0.0) {
        let at = |x: f64, y: f64| { let mut v = Vec::with_capacity(2); pl.tp(x, y, &mut v); (v[0], v[1]) };
        let t = r0 * PI / 180.0;
        let (ct, st) = (cos(t), sin(t));
        // 【変更 0.12991】移した終点はファイルの終点 (文字の長さは終点に合わせない)
        let w = if d[12] > 0.0 && d[12].is_finite() { d[12] } else if set_w { fit_w } else { len };
        let s = at(d[6], d[7]);
        let e = at(d[6] + ct * w, d[7] + st * w);
        let top = at(d[6] - st * h, d[7] + ct * h);
        let (from, to) = if pl.tsx < 0.0 { (e, s) } else { (s, e) };   // 向きが −90°〜90°の外になっても入れ替えない (仕様書 版 18 の 8A.1 の 3)
        let dir = atan2(to.1 - from.1, to.0 - from.0);
        let up = (top.0 - s.0, top.1 - s.1);
        let (mut x, mut y) = from;
        if -sin(dir) * up.0 + cos(dir) * up.1 < 0.0 { x += up.0; y += up.1; }
        o[0] = dir * 180.0 / PI;
        o.push(x); o.push(y);
    } else if mode == 3 && !vertical {
        let t = r0 * PI / 180.0;
        let old = if set_w { fit_w } else { len };
        let base = if d[12] > 0.0 && d[12].is_finite() { d[12] } else { old };
        let mut m = Vec::with_capacity(2);
        pl.tp(d[6] + cos(t) * base / 2.0, d[7] + sin(t) * base / 2.0, &mut m);
        let u = o[0] * PI / 180.0;
        let l = if set_w { w } else { len };
        o.push(m[0] - cos(u) * l / 2.0); o.push(m[1] - sin(u) * l / 2.0);
    } else {
        pl.tp(d[6], d[7], o);
    }
    pl.tp(d[8], d[9], o);
}
/// 【追加 0.11053】MTEXT [向き (度), 高さ, 枠の幅, 位置 x, y, 既定の高さ, 段の幅, 段の間, 段の高さの数 n, 高さ × n]
///   → [向き, 高さ, 枠の幅, 位置 x, y, 既定の高さ, 段の幅, 段の間, 高さ × n]
fn place_mtext(pl: &Place, d: &[f64], o: &mut Vec<f64>) {
    let (r0, h, ref_w) = (d[0], d[1], d[2]);
    let aff = if pl.non_uni { Some(text_affine(r0, pl.la, pl.lb, pl.lc, pl.ld)) } else { None };
    let det_pos = pl.la * pl.ld - pl.lb * pl.lc > 0.0;
    o.push(match aff { Some(a) if det_pos => a[0], _ => r0 + atan2(pl.sin, pl.cos) * 180.0 / PI });
    o.push(match aff { Some(a) => h * a[1], None => h * pl.tsy.abs() });
    o.push(ref_w * match aff { Some(a) => a[3], None => pl.tsx.abs() });
    pl.tp(d[3], d[4], o);
    let (kx, ky) = (pl.tsx.abs(), pl.tsy.abs());
    o.push(d[5] * ky);
    o.push(d[6] * kx); o.push(d[7] * kx);
    let n = d[8] as usize;
    for v in &d[9..9 + n] { o.push(v * ky); }
}
/// 【追加 0.11053】ハッチング [向き (度), 尺度, グラデーションの向き (度), 用紙の mm の破線か, 模様の線の数 n, (向き, 基準 x, y, ずれ x, y, 破線の数 m, 破線 × m) × n]
///   → [向き, 尺度, グラデーションの向き, (向き, 基準 x, y, ずれ x, y, 破線 × m) × n] (境界の点は種類 0 で)
fn place_hatch(pl: &Place, d: &[f64], o: &mut Vec<f64>) {
    o.push(d[0] + atan2(pl.sin, pl.cos) * 180.0 / PI);
    o.push(d[1] * pl.tsx.abs());
    let g = d[2] * PI / 180.0;
    o.push(atan2(pl.lc * cos(g) + pl.ld * sin(g), pl.la * cos(g) + pl.lb * sin(g)) * 180.0 / PI);
    let paper = d[3] != 0.0;
    let n = d[4] as usize;
    let mut i = 5;
    for _ in 0..n {
        let (a, x, y, dx, dy, m) = (d[i], d[i + 1], d[i + 2], d[i + 3], d[i + 4], d[i + 5] as usize);
        let r = a * PI / 180.0;
        let (ux, uy) = (cos(r), sin(r));
        let (uxx, uyy) = (pl.la * ux + pl.lb * uy, pl.lc * ux + pl.ld * uy);
        let hk = hypot2(uxx, uyy);
        let k = if hk == 0.0 || hk.is_nan() { 1.0 } else { hk };
        o.push(atan2(uyy, uxx) * 180.0 / PI);
        pl.tp(x, y, o);
        o.push(pl.la * dx + pl.lb * dy); o.push(pl.lc * dx + pl.ld * dy);
        for v in &d[i + 6..i + 6 + m] { o.push(if paper { *v } else { v * k }); }
        i += 6 + m;
    }
}

/// 【追加 0.11113】ビューポートの切り抜きの形を点の列に (post-process.ts の viewportClips)。kind 0 = 点 [x, y] × n (スプラインの通過点か制御点、
/// 番号は 1 から)、1 = 円 [中心 x, y, 半径]、2 = 楕円 [中心 x, y, 長軸の端 x, y, 短軸の比]、3 = 折れ線 [x, y, ふくらみ] × n (閉じて 5 度ごとの点に)。
/// 円・楕円は 5 度ごとの 72 点。数でない点を除き、最後の点が最初と同じなら除く。3 点に足りなければ [0]、足りれば [点の数, (番号, x, y) × …]
/// (番号は入力の点そのものなら 1 から、新しい点は 0)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn cad_vp_clip(kind: u32, ptr: *const f64, n: usize) { unsafe {
    let d = if n == 0 { &[][..] } else { std::slice::from_raw_parts(ptr, n) };
    let mut pts: Vec<(f64, f64, f64)> = Vec::new();
    match kind {
        0 => for i in 0..n / 2 { pts.push((d[2 * i], d[2 * i + 1], (i + 1) as f64)); },
        1 => { let (cx, cy, r) = (d[0], d[1], d[2]); for i in 0..72 { let t = i as f64 * PI / 36.0; pts.push((cx + r * cos(t), cy + r * sin(t), 0.0)); } }
        2 => {
            let (cx, cy, mx, my, k) = (d[0], d[1], d[2], d[3], d[4]);
            for i in 0..72 { let t = i as f64 * PI / 36.0; let (a, b) = (cos(t), sin(t) * k); pts.push((cx + mx * a - my * b, cy + my * a + mx * b, 0.0)); }
        }
        _ => { let mut o = Vec::new(); bulge_arc_points(&d[..n / 3 * 3], true, &mut o); for i in 0..o.len() / 2 { pts.push((o[2 * i], o[2 * i + 1], 0.0)); } }
    }
    pts.retain(|q| q.0.is_finite() && q.1.is_finite());
    if pts.len() > 1 { let (f, l) = (pts[0], pts[pts.len() - 1]); if f.0 == l.0 && f.1 == l.1 { pts.pop(); } }
    let o = out_f64();
    o.clear();
    if pts.len() < 3 { o.push(0.0); return; }
    o.push(pts.len() as f64);
    for q in pts { o.push(q.2); o.push(q.0); o.push(q.1); }
}}

// ================================================================================================
// 【追加 0.11261】幅のある折れ線を塗りの帯にする計算 (0.11222 までの wide-polyline.ts の toSegments・expandWidePolyline。
//   写しは tests/unit/ref/wide-polyline-ts.ts)。三角関数と Math.hypot は JS の Math
const WIDE_ARC_STEP: f64 = std::f64::consts::PI / 18.0;   // 円弧の区間は 10 度ごとに刻む
const WIDE_MITRE_MIN: f64 = -0.82;   // 折れ曲がりが急すぎるときは接がずに別々に立てる (法線の内積がこれ未満)
struct WideSeg { ax: f64, ay: f64, bx: f64, by: f64, w0: f64, w1: f64 }
/// 頂点 (x, y, ふくらみ, 始まりの幅, 終わりの幅) の列を、両端の幅を持つ小さな直線の列にする (円弧は刻む)
fn wide_segments(v: &[f64], n: usize, closed: bool) -> Vec<WideSeg> {
    let mut out = Vec::new();
    let last = if closed { n } else { n.saturating_sub(1) };
    for i in 0..last {
        let a = &v[i * 5..i * 5 + 5];
        let j = (i + 1) % n;
        let b = &v[j * 5..j * 5 + 5];
        let (ax, ay, ab, asw, aew) = (a[0], a[1], a[2], a[3], a[4]);
        let (bx, by) = (b[0], b[1]);
        if !(ax.is_finite() && ay.is_finite() && bx.is_finite() && by.is_finite()) { continue; }
        let (dx, dy) = (bx - ax, by - ay);
        if hypot2(dx, dy) < 1e-12 { continue; }
        let mut pts: Vec<(f64, f64)> = vec![(ax, ay), (bx, by)];
        if ab.abs() > 1e-10 {
            let theta = 4.0 * atan(ab);   // 中心角 (符号つき)
            let d = hypot2(dx, dy);
            let r = d / (2.0 * sin(theta.abs() / 2.0));
            let (mx, my) = ((ax + bx) / 2.0, (ay + by) / 2.0);
            let h = r * cos(theta / 2.0);   // 弦の中点から中心まで
            let sgn = if ab > 0.0 { 1.0 } else { -1.0 };
            let (cx, cy) = (mx - sgn * h * dy / d, my + sgn * h * dx / d);
            let sa = atan2(ay - cy, ax - cx);
            let steps = js_max(2.0, (theta.abs() / WIDE_ARC_STEP).ceil());
            let st = steps as usize;
            pts.clear();
            for k in 0..=st {
                if k == 0 { pts.push((ax, ay)); continue; }
                if k == st { pts.push((bx, by)); continue; }
                let ang = sa + theta * k as f64 / steps;
                pts.push((cx + r * cos(ang), cy + r * sin(ang)));
            }
        }
        let m = (pts.len() - 1) as f64;
        for k in 0..pts.len() - 1 {
            out.push(WideSeg {
                ax: pts[k].0, ay: pts[k].1, bx: pts[k + 1].0, by: pts[k + 1].1,
                w0: asw + (aew - asw) * k as f64 / m, w1: asw + (aew - asw) * (k + 1) as f64 / m,
            });
        }
    }
    out
}
/// 幅のある折れ線を塗りの帯の並びにする。ptr = 頂点ごとに x・y・ふくらみ・始まりの幅・終わりの幅 (n 個)。
/// OUT_F64 = [0] (幅が無い・区間が無い) か [1, 続けて区間ごとに 0 と線の 2 点 (4 つ) / 1 と帯の 4 点 (8 つ、CadSolid の p1・p2・p3・p4)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn cad_wide_pl(ptr: *const f64, n: usize, closed: u32) { unsafe {
    let v = if n == 0 { &[][..] } else { std::slice::from_raw_parts(ptr, n * 5) };
    let o = &mut *(&raw mut crate::OUT_F64);
    o.clear();
    let closed = closed != 0;
    if !(0..n).any(|i| v[i * 5 + 3] > 0.0 || v[i * 5 + 4] > 0.0) { o.push(0.0); return; }
    let segs = wide_segments(v, n, closed);
    if segs.is_empty() { o.push(0.0); return; }
    let ns = segs.len();
    let mut nx = Vec::with_capacity(ns);
    let mut ny = Vec::with_capacity(ns);
    for s in &segs {
        let l = hypot2(s.bx - s.ax, s.by - s.ay);
        nx.push(-(s.by - s.ay) / l); ny.push((s.bx - s.ax) / l);
    }
    // 区間 j の端で左右の端をどこに置くか ([左x, 左y, 右x, 右y])。k は接ぐ区間 (無ければ None)
    let joint = |j: usize, k: Option<usize>, at_end: bool| -> [f64; 4] {
        let s = &segs[j];
        let (px, py) = if at_end { (s.bx, s.by) } else { (s.ax, s.ay) };
        let h = (if at_end { s.w1 } else { s.w0 }) / 2.0;
        if let Some(k) = k {
            let t = &segs[k];
            let h2 = (if at_end { t.w0 } else { t.w1 }) / 2.0;
            let dot = nx[j] * nx[k] + ny[j] * ny[k];
            if (h - h2).abs() < 1e-9 * (1.0 + h.abs()) && dot >= WIDE_MITRE_MIN {
                let (mut mx, mut my) = (nx[j] + nx[k], ny[j] + ny[k]);
                let ml = hypot2(mx, my);
                mx /= ml; my /= ml;
                let md = mx * nx[j] + my * ny[j];
                let sc = h / md;
                return [px + mx * sc, py + my * sc, px - mx * sc, py - my * sc];
            }
        }
        [px + nx[j] * h, py + ny[j] * h, px - nx[j] * h, py - ny[j] * h]
    };
    o.push(1.0);
    for j in 0..ns {
        let s = &segs[j];
        if !(s.w0 > 0.0 || s.w1 > 0.0) { o.extend_from_slice(&[0.0, s.ax, s.ay, s.bx, s.by]); continue; }
        let prev = if j > 0 { Some(j - 1) } else if closed { Some(ns - 1) } else { None };
        let next = if j < ns - 1 { Some(j + 1) } else if closed { Some(0) } else { None };
        // 始まりは前の区間の終わりと同じ点にする
        let a = match prev {
            Some(p) => {
                let t = &segs[p];
                let (h1, h2) = (t.w1 / 2.0, s.w0 / 2.0);
                let dot = nx[p] * nx[j] + ny[p] * ny[j];
                if (h1 - h2).abs() < 1e-9 * (1.0 + h1.abs()) && dot >= WIDE_MITRE_MIN { joint(p, Some(j), true) } else { joint(j, None, false) }
            }
            None => joint(j, None, false),
        };
        let b = joint(j, next, true);
        o.push(1.0); o.extend_from_slice(&a); o.extend_from_slice(&b);
    }
}}

// =================================================================================================
// 【追加 0.11481】押し出しの向き (OCS) で図形を WCS の XY に写す計算 (0.11441 までの dwg-helpers.ts の DwgHelpers.applyOcs・ocsMatrix・
// ocsApply・flipOcs・flipText・hatchPatLinear・ellipseParams。DWG と DXF で分け合う)。凍結した写しは tests/unit/ref/ocs-ts.ts。
// JS からは src/cad-engine/common/geom.ts の ocs が呼ぶ。

/// 任意軸のアルゴリズム。OCS の (x, y) を WCS の XY へ写す線形の部分 [a, b, c, d] (ocsMatrix)
pub(crate) fn ocs_matrix(nx: f64, ny: f64, nz: f64) -> [f64; 4] {
    let (mut ax, mut ay, mut az);
    if nx.abs() < 1.0 / 64.0 && ny.abs() < 1.0 / 64.0 { ax = nz; ay = 0.0; az = -nx; } else { ax = -ny; ay = nx; az = 0.0; }
    let la = hypot3(ax, ay, az); ax /= la; ay /= la; az /= la;
    let (mut bx, mut by) = (ny * az - nz * ay, nz * ax - nx * az);
    let bz = nx * ay - ny * ax;
    let lb = hypot3(bx, by, bz); bx /= lb; by /= lb;
    [ax, bx, ay, by]
}
#[unsafe(no_mangle)]
pub extern "C" fn cad_ocs_matrix(nx: f64, ny: f64, nz: f64) {   // ocs_matrix の答えを OUT_F64 に置く
    let o = out_f64();
    o.clear();
    o.extend_from_slice(&ocs_matrix(nx, ny, nz));
}
/// 法線が下向きのだ円弧のパラメーター [始め, 終わり] (ellipseParams)
pub(crate) fn ellipse_params(sp: f64, ep: f64, nz: f64) -> [f64; 2] {
    if !(nz < 0.0) || !sp.is_finite() || !ep.is_finite() { return [sp, ep]; }
    let span = ep - sp;
    if (span.abs() - TAU).abs() < 1e-9 || span.abs() < 1e-12 { return [sp, ep]; }
    let (mut a, mut b) = (-ep, -sp);
    if a < -TAU * 64.0 {
        let a2 = ((a % TAU) + TAU) % TAU;
        let b2 = a2 + (b - a);
        return if b2.is_finite() { [a2, b2] } else { [sp, ep] };
    }
    while a < 0.0 { a += TAU; b += TAU; }
    [a, b]
}
#[unsafe(no_mangle)]
pub extern "C" fn cad_ellipse_params(sp: f64, ep: f64, nz: f64) {   // ellipse_params の答えを OUT_F64 に置く
    let o = out_f64();
    o.clear();
    o.extend_from_slice(&ellipse_params(sp, ep, nz));
}

/// 写し方: 左右の裏返し (x → −x) か、線形の変換 (a b; c d) と平行移動 (tx, ty)
enum OcsMap { Flip, Lin([f64; 6]) }
impl OcsMap {
    fn tp(&self, x: f64, y: f64, o: &mut Vec<f64>) {   // 点を写して o に足す
        match self {
            OcsMap::Flip => { o.push(-x); o.push(y); }
            OcsMap::Lin(m) => { o.push(m[0] * x + m[1] * y + m[4]); o.push(m[2] * x + m[3] * y + m[5]); }
        }
    }
}
/// JS の (v || 0)・(v || 1) (0・NaN なら置き換える)
fn or(v: f64, d: f64) -> f64 { if v == 0.0 || v.is_nan() { d } else { v } }
/// JS の ToInt32 (ビットの演算の前)
fn to_i32(x: f64) -> i32 {
    if !x.is_finite() { return 0; }
    let m = x.trunc() % 4294967296.0;
    let m = if m < 0.0 { m + 4294967296.0 } else { m };
    (m as u64 as u32) as i32
}

/// 押し出しの向き (OCS) の当てはめ。入力 ptr は [やり方, 引数 6 つ, 図形の数…]、結果は OUT_F64 = [0 変えない / 1 裏返した / 2 線形で写した, 図形の数…]。
/// やり方: 0 = applyOcs (引数 = 押し出し x, y, z, 高さ)、1 = ocsApply (引数 = a, b, c, d, tx, ty)、2 = flipOcs (引数 = 押し出し x, y, z)、
///   3 = DXF の flipByCodes (引数 = 押し出し x, y, z, 高さ。【追加 0.11531】)。
/// 図形の種類 (kind) と並び (入力 → 裏返した答え / 写した答え):
///   0 線 [x1, y1, x2, y2] → なし / [x1, y1, x2, y2]
///   1 円弧 [cx, cy, r, 始め, 終わり (度), 時計回り] → [cx, 始め, 終わり] / 楕円 [cx, cy, mx, my, 比, 始め, 終わり]
///   2 円 [cx, cy, r] → [cx] / 楕円 (1 と同じ)
///   3 折れ線 [閉じ, (x, y, ふくらみ) × n] → [(x, ふくらみ) × n] / [点に分けたか, (x, y) × m]
///   4 SOLID [(x, y) × 4] → [(x, y) × 4] / [(x, y) × 4]
///   5 挿入 [x, y, 倍率 x, y, 向き] → [x, 倍率 x, 向き] / [x, y, 向き, 倍率 x, y]
///   6 文字 [x, y, 合わせ x, y, 向き, 高さ, 幅係数, 鏡像] → [x, 合わせ x, 向き, 鏡像] / [x, y, 合わせ x, y, 向き, 高さを変えたか, 高さ, 幅係数, 鏡像を変えたか, 鏡像]
///   7 ハッチング [角度, グラデーションの角度, 模様は用紙か, 境界の数, (点の数, (x, y) × 点の数) × 境界, 線の組の数, (角度, x, y, dx, dy, 破線の数, 破線…) × 組]
///     → [角度, グラデーションの角度, 境界の数, (点の数, (x, y) …) …, 線の組の数, (角度, x, y, dx, dy, 破線の数, 破線…) …]
///   ほか → 何も足さない
#[unsafe(no_mangle)]
pub unsafe extern "C" fn cad_ocs(kind: u32, ptr: *const f64, n: usize) { unsafe {
    let a = if n == 0 { &[][..] } else { std::slice::from_raw_parts(ptr, n) };
    let o = out_f64();
    o.clear();
    if a.len() < 7 { o.push(0.0); return; }
    let (op, p, d) = (a[0], &a[1..7], &a[7..]);
    let map = match op as u32 {
        0 => {
            let len = hypot3(p[0], p[1], p[2]);
            if !(len > 0.0) || !len.is_finite() { o.push(0.0); return; }
            let (nx, ny, nz) = (p[0] / len, p[1] / len, p[2] / len);
            if nx.abs() < 1e-9 && ny.abs() < 1e-9 {
                if nz < 0.0 { OcsMap::Flip } else { o.push(0.0); return; }
            } else {
                let m = ocs_matrix(nx, ny, nz);
                let z = if p[3].is_finite() { p[3] } else { 0.0 };
                OcsMap::Lin([m[0], m[1], m[2], m[3], z * nx, z * ny])
            }
        }
        1 => OcsMap::Lin([p[0], p[1], p[2], p[3], p[4], p[5]]),
        3 => {
            // 【追加 0.11531】DXF の flipByCodes (210・220・230 と高さ)。applyOcs と違い長さが無限大でも進み、高さは読んだ値のまま
            let len = hypot3(p[0], p[1], p[2]);
            if !(len > 0.0) { o.push(0.0); return; }
            let (nx, ny, nz) = (p[0] / len, p[1] / len, p[2] / len);
            if nx.abs() < 1e-9 && ny.abs() < 1e-9 {
                if nz < 0.0 { OcsMap::Flip } else { o.push(0.0); return; }
            } else {
                let m = ocs_matrix(nx, ny, nz);
                OcsMap::Lin([m[0], m[1], m[2], m[3], p[3] * nx, p[3] * ny])
            }
        }
        _ => {
            if !(p[2] < 0.0) || p[0].abs() > 1e-6 || p[1].abs() > 1e-6 { o.push(0.0); return; }
            OcsMap::Flip
        }
    };
    match map {
        OcsMap::Flip => { o.push(1.0); ocs_flip(kind, d, o); }
        OcsMap::Lin(m) => { o.push(2.0); ocs_lin(kind, &m, d, o); }
    }
}}
/// flipOcs の図形ごとの式
fn ocs_flip(kind: u32, d: &[f64], o: &mut Vec<f64>) {
    match kind {
        1 => { o.push(-d[0]); o.push(180.0 - d[4]); o.push(180.0 - d[3]); }
        2 => o.push(-d[0]),
        3 => for v in d[1..].as_chunks::<3>().0 { o.push(-v[0]); o.push(-v[2]); },
        4 => for q in d[..8].as_chunks::<2>().0 { o.push(-q[0]); o.push(q[1]); },
        5 => { o.push(-d[0]); o.push(-d[2]); o.push(-d[4]); }
        6 => { o.push(-d[0]); o.push(-d[2]); o.push(180.0 - d[4]); o.push((to_i32(d[7]) ^ 4) as f64); }
        7 => ocs_hatch(&OcsMap::Flip, [-1.0, 0.0, 0.0, 1.0], d, o),
        _ => {}
    }
}
/// ocsApply の図形ごとの式
fn ocs_lin(kind: u32, m: &[f64; 6], d: &[f64], o: &mut Vec<f64>) {
    let map = OcsMap::Lin(*m);
    let (a, b, c, dd) = (m[0], m[1], m[2], m[3]);
    let det = a * dd - b * c;
    // 向き deg (度) の軸を写した [向き (度), 軸の伸び, 直交の伸び]
    let axis = |deg: f64| {
        let t = deg * PI / 180.0;
        let (ux, uy) = (a * cos(t) + b * sin(t), c * cos(t) + dd * sin(t));
        let k = or(hypot2(ux, uy), 1.0);
        [atan2(uy, ux) * 180.0 / PI, k, det / k]
    };
    match kind {
        0 => { map.tp(d[0], d[1], o); map.tp(d[2], d[3], o); }
        1 | 2 => {
            let r = d[2];
            let (a0, a1) = if kind == 2 { (0.0, 2.0 * PI) } else {
                let cw = d[5] != 0.0;
                let a0 = (if cw { d[4] } else { d[3] }) * PI / 180.0;
                let a1 = (if cw { d[3] } else { d[4] }) * PI / 180.0;
                (a0, if a1 > a0 { a1 } else { a1 + 2.0 * PI })
            };
            let q = linear_ellipse(r, 0.0, 0.0, r, a0, a1, a, b, c, dd);
            map.tp(d[0], d[1], o);
            o.extend_from_slice(&q);
        }
        3 => {
            let vs = &d[1..];
            let bulge = vs.as_chunks::<3>().0.iter().any(|v| v[2] != 0.0 && !v[2].is_nan());
            o.push(if bulge { 1.0 } else { 0.0 });
            let mut pts = Vec::new();
            if bulge { bulge_arc_points(vs, d[0] != 0.0, &mut pts); } else { for v in vs.as_chunks::<3>().0 { pts.push(v[0]); pts.push(v[1]); } }
            for q in pts.as_chunks::<2>().0 { map.tp(q[0], q[1], o); }
        }
        4 => for q in d[..8].as_chunks::<2>().0 { map.tp(q[0], q[1], o); },
        5 => {
            let r = axis(or(d[4], 0.0));
            map.tp(d[0], d[1], o);
            o.push(r[0]); o.push(d[2] * r[1]); o.push(d[3] * r[2]);
        }
        6 => {
            let r = axis(or(d[4], 0.0));
            map.tp(d[0], d[1], o); map.tp(d[2], d[3], o);
            o.push(r[0]);
            let ky = r[2].abs();
            if ky > 1e-9 { o.push(1.0); o.push(d[5] * ky); o.push(or(d[6], 1.0) * r[1] / ky); } else { o.push(0.0); o.push(d[5]); o.push(d[6]); }
            if det < 0.0 { o.push(1.0); o.push((to_i32(d[7]) ^ 4) as f64); } else { o.push(0.0); o.push(0.0); }
        }
        7 => ocs_hatch(&map, [a, b, c, dd], d, o),
        _ => {}
    }
}
/// ハッチングの境界と模様の線の組・角度 (hatchPatLinear)。l = 線形の部分 (a b; c d)、点は map.tp で写す
fn ocs_hatch(map: &OcsMap, l: [f64; 4], d: &[f64], o: &mut Vec<f64>) {
    let [a, b, c, dd] = l;
    let dir_deg = |deg: f64| { let r = deg * PI / 180.0; atan2(c * cos(r) + dd * sin(r), a * cos(r) + b * sin(r)) * 180.0 / PI };
    o.push(dir_deg(d[0]));
    o.push(dir_deg(d[1]));
    let paper = d[2] != 0.0;
    let nl = d[3] as usize;
    o.push(nl as f64);
    let mut i = 4;
    for _ in 0..nl {
        let k = d[i] as usize;
        o.push(k as f64);
        for q in d[i + 1..i + 1 + 2 * k].as_chunks::<2>().0 { map.tp(q[0], q[1], o); }
        i += 1 + 2 * k;
    }
    let np = d[i] as usize;
    o.push(np as f64);
    i += 1;
    for _ in 0..np {
        let (la, x, y, dx, dy, nd) = (d[i], d[i + 1], d[i + 2], d[i + 3], d[i + 4], d[i + 5] as usize);
        let r = la * PI / 180.0;
        let (ux, uy) = (cos(r), sin(r));
        let (ux2, uy2) = (a * ux + b * uy, c * ux + dd * uy);
        let k = or(hypot2(ux2, uy2), 1.0);
        o.push(atan2(uy2, ux2) * 180.0 / PI);
        map.tp(x, y, o);
        o.push(a * dx + b * dy); o.push(c * dx + dd * dy);
        o.push(nd as f64);
        for &v in &d[i + 6..i + 6 + nd] { o.push(if paper { v } else { v * k }); }
        i += 6 + nd;
    }
}

// ---- 【追加 0.11511】3DFACE の辺・3D メッシュ・画像の枠 (DWG・DXF 共通、dwg-helpers.ts の faceEdges・buildMeshEntities・imageOutline・imageEntities) ----

/// 点の表を置く: [点の数, (x, y) × 点の数]。折れ線は表の番号で指す (前の TS は同じ点の物を折れ線どうしで共有した)
fn put_pts(o: &mut Vec<f64>, pts: &[(f64, f64)]) {
    o.push(pts.len() as f64);
    for &(x, y) in pts { o.push(x); o.push(y); }
}
/// 折れ線を 1 本足す: [閉じる, 点の数, 点の表の番号 × 点の数]
fn put_line(o: &mut Vec<f64>, closed: bool, idx: &[usize]) {
    o.push(if closed { 1.0 } else { 0.0 });
    o.push(idx.len() as f64);
    for &i in idx { o.push(i as f64); }
}
/// 3DFACE の見える辺を折れ線にする。d = [隠す辺のビット, (x, y) × 4]。3 点目と 4 点目が同じなら三角
fn face_edges(d: &[f64], o: &mut Vec<f64>) {
    let p: Vec<(f64, f64)> = (0..4).map(|i| (d[1 + 2 * i], d[2 + 2 * i])).collect();
    let same = p[2].0 == p[3].0 && p[2].1 == p[3].1;
    let len = if same { 3 } else { 4 };
    put_pts(o, &p);
    let inv = to_i32(d[0]);
    if inv & 15 == 0 { o.push(1.0); put_line(o, true, &(0..len).collect::<Vec<_>>()); return; }
    let at = o.len();
    o.push(0.0);
    let mut cnt = 0.0;
    for i in 0..len {
        if inv & (1 << i) != 0 { continue; }
        put_line(o, false, &[i, (i + 1) % len]);
        cnt += 1.0;
    }
    o[at] = cnt;
}
/// 3D メッシュ (ポリフェイスメッシュ・M×N の多角形メッシュ) を面や格子の輪郭にする。
/// d = [70 の旗, M, N, 頂点の数, (x, y, 頂点の旗, 番号の数, 番号…) × 頂点の数]。メッシュでない・何も描かないなら [-1]。
/// 番号が整数でない (どちらの読み手も作らない) ときは [-2] (前の TS は無い点を読んで落ちた)
fn mesh_lines(d: &[f64], o: &mut Vec<f64>) {
    let (pf, m, n) = (to_i32(d[0]), d[1], d[2]);
    let nv = d[3] as usize;
    let mut vs: Vec<(f64, f64, i32, &[f64])> = Vec::with_capacity(nv);
    let mut i = 4;
    for _ in 0..nv {
        let k = d[i + 3] as usize;
        vs.push((d[i], d[i + 1], to_i32(d[i + 2]), &d[i + 4..i + 4 + k]));
        i += 4 + k;
    }
    let none = |o: &mut Vec<f64>, v: f64| { o.clear(); o.push(v); };
    if vs.is_empty() || (pf & 64 == 0 && pf & 16 == 0) { none(o, -1.0); return; }
    if pf & 64 != 0 {
        let pts: Vec<(f64, f64)> = vs.iter().filter(|v| v.2 & 64 != 0).map(|v| (v.0, v.1)).collect();
        let faces: Vec<&[f64]> = vs.iter().filter(|v| v.2 & 64 == 0 && v.2 & 128 != 0 && !v.3.is_empty()).map(|v| v.3).collect();
        if pts.is_empty() || faces.is_empty() { none(o, -1.0); return; }
        put_pts(o, &pts);
        let at = o.len();
        o.push(0.0);
        let mut cnt = 0.0;
        let len = pts.len() as f64;
        for f in faces {
            // 負の番号は「その頂点から始まる辺は見えない」、0 は面の頂点の終わり
            let mut fv: Vec<(usize, bool)> = Vec::new();
            for &raw in f {
                if raw == 0.0 || raw.is_nan() { break; }
                let k = raw.abs();
                if k >= 1.0 && k <= len {
                    if k.fract() != 0.0 { none(o, -2.0); return; }
                    fv.push((k as usize - 1, raw > 0.0));
                }
            }
            let same = |a: usize, b: usize| pts[a].0 == pts[b].0 && pts[a].1 == pts[b].1;
            let mut lp: Vec<usize> = Vec::new();
            for v in &fv {
                if lp.last().is_none_or(|&l| !same(l, v.0)) { lp.push(v.0); }
            }
            if lp.len() < 2 { continue; }
            if fv.len() < 2 || fv.iter().all(|v| v.1) { put_line(o, lp.len() >= 3, &lp); cnt += 1.0; continue; }
            let nn = fv.len();
            let edges = if nn >= 3 { nn } else { 1 };
            for k in 0..edges {
                let (a, b) = (fv[k], fv[(k + 1) % nn]);
                if !a.1 || same(a.0, b.0) { continue; }
                put_line(o, false, &[a.0, b.0]);
                cnt += 1.0;
            }
        }
        if cnt == 0.0 { none(o, -1.0); return; }
        o[at] = cnt;
        return;
    }
    // M×N の多角形メッシュ。行と列の線 (70 の 1 は M の向きに閉じる、32 は N の向きに閉じる)
    let pts: Vec<(f64, f64)> = vs.iter().filter(|v| v.2 & 128 == 0 || v.2 & 64 != 0).map(|v| (v.0, v.1)).collect();
    // m × n が数でない (片方が無限大で片方が NaN) ときも何も描かない。前の TS はこのとき行の輪が終わらなかった (どちらの読み手も作らない値)
    if m < 2.0 || n < 2.0 || (pts.len() as f64) < m * n || (m * n).is_nan() { none(o, -1.0); return; }
    let (closed_m, closed_n) = (pf & 1 != 0, pf & 32 != 0);
    put_pts(o, &pts);
    let at = o.len();
    o.push(0.0);
    let mut cnt = 0.0;
    let pick = |q: f64| -> Option<usize> { if q.fract() != 0.0 || q < 0.0 || q >= pts.len() as f64 { None } else { Some(q as usize) } };
    let mut row = Vec::new();
    let mut i = 0.0;
    while i < m {
        row.clear();
        let mut j = 0.0;
        while j < n { match pick(i * n + j) { Some(p) => row.push(p), None => { none(o, -2.0); return; } } j += 1.0; }
        if row.len() >= 2 { put_line(o, closed_n, &row); cnt += 1.0; }
        i += 1.0;
    }
    let mut j = 0.0;
    while j < n {
        row.clear();
        let mut i = 0.0;
        while i < m { match pick(i * n + j) { Some(p) => row.push(p), None => { none(o, -2.0); return; } } i += 1.0; }
        if row.len() >= 2 { put_line(o, closed_m, &row); cnt += 1.0; }
        j += 1.0;
    }
    if cnt == 0.0 { none(o, -1.0); return; }
    o[at] = cnt;
}
/// 外部の画像 (IMAGE) の枠。d = [挿入点 x, y, 1 画素の横 u x, y, 縦 v x, y, 幅, 高さ (画素), 画像を描くか (ラスタの表があり・見せる・名前がある),
///   切り抜きの点の数 (-1 = 無し), (x, y) × 点の数 (画素)]。
/// 答え = [枠 (x, y) × 4, 名札の高さ, 名札の向き (度), 名札の位置 x, y, 0 (枠だけ) / 1 (画像を描く)]、1 なら続けて
///   [描く枠 (x, y) × 4 (左下・左上・右上・右下), 切り抜くか, 左, 下, 幅, 縦横比]
fn image_frame(d: &[f64], o: &mut Vec<f64>) {
    let (ix, iy, ux, uy, vx, vy, w, h) = (d[0], d[1], d[2], d[3], d[4], d[5], d[6], d[7]);
    let pt = |a: f64, b: f64, o: &mut Vec<f64>| { o.push(ix + ux * a + vx * b); o.push(iy + uy * a + vy * b); };
    pt(0.0, 0.0, o); pt(w, 0.0, o); pt(w, h, o); pt(0.0, h, o);
    o.push(hypot2(vx, vy) * h * 0.04);
    o.push(atan2(uy, ux) * 180.0 / PI);
    pt(w * 0.02, h * 0.04, o);
    let st = o.len();
    o.push(0.0);
    if d[8] == 0.0 || !(w > 0.0) || !(h > 0.0) { return; }
    let (mut l, mut t, mut r, mut b) = (0.0, 0.0, w, h);
    let nc = d[9];
    if nc >= 2.0 {
        if nc != 2.0 && nc != 4.0 { return; }
        let q = &d[10..10 + 2 * nc as usize];
        let xs: Vec<f64> = q.as_chunks::<2>().0.iter().map(|p| p[0] + 0.5).collect();
        let ys: Vec<f64> = q.as_chunks::<2>().0.iter().map(|p| p[1] + 0.5).collect();
        let (min_x, max_x) = (xs.iter().fold(f64::INFINITY, |a, &v| js_min(a, v)), xs.iter().fold(f64::NEG_INFINITY, |a, &v| js_max(a, v)));
        let (min_y, max_y) = (ys.iter().fold(f64::INFINITY, |a, &v| js_min(a, v)), ys.iter().fold(f64::NEG_INFINITY, |a, &v| js_max(a, v)));
        let near = |v: f64, lo: f64, hi: f64| (v - lo).abs() < 1e-6 || (v - hi).abs() < 1e-6;
        let rect = nc == 2.0 || (xs.iter().all(|&x| near(x, min_x, max_x)) && ys.iter().all(|&y| near(y, min_y, max_y)));
        if !rect { return; }
        l = js_max(0.0, min_x); r = js_min(w, max_x); t = js_max(0.0, min_y); b = js_min(h, max_y);
        if !(r > l) || !(b > t) { return; }
    }
    o[st] = 1.0;
    // 画像の画素の位置 (y は上から) を図面の点に
    let px = |a: f64, c: f64, o: &mut Vec<f64>| { o.push(ix + ux * a + vx * (h - c)); o.push(iy + uy * a + vy * (h - c)); };
    px(l, b, o); px(l, t, o); px(r, t, o); px(r, b, o);
    if l > 0.0 || t > 0.0 || r < w || b < h {
        o.push(1.0); o.push(l / w); o.push((h - b) / w); o.push((r - l) / w); o.push((b - t) / (r - l));
    } else { o.push(0.0); }
}
/// 【追加 0.11511】入力 ptr は種類ごとの並び (0 = 3DFACE の辺、1 = 3D メッシュ、2 = 画像の枠)。結果は OUT_F64。
///   0・1 の答え = [点の数, (x, y) × 点の数, 折れ線の数, (閉じる, 点の数, 点の番号 × 点の数) × 折れ線の数] (1 は [-1] = メッシュでない・何も無い、
///   [-2] = 番号が整数でない)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn cad_mesh(kind: u32, ptr: *const f64, n: usize) { unsafe {
    let d = if n == 0 { &[][..] } else { std::slice::from_raw_parts(ptr, n) };
    let o = out_f64();
    o.clear();
    match kind {
        0 => face_edges(d, o),
        1 => mesh_lines(d, o),
        2 => image_frame(d, o),
        _ => {}
    }
}}

/// 【追加 0.11521】列・行に並べる挿入 (DXF の INSERT の 70・71、DWG の MINSERT。dxf.ts の insertArrayOf・dwg-base.ts の minsert) の挿入点。
/// 列・行は 1,024 まで (Math.min)。向き rot (度) に回した (i × dx, j × dy) を (x, y) に足す。答え OUT_F64 = [(x, y) × (行 × 列)] (行が外側)
#[unsafe(no_mangle)]
pub extern "C" fn cad_minsert(x: f64, y: f64, rot: f64, dx: f64, dy: f64, cols: f64, rows: f64) {
    let o = out_f64();
    o.clear();
    let (n, m) = (js_min(cols, 1024.0), js_min(rows, 1024.0));
    let a = rot * PI / 180.0;
    let (c, s) = (cos(a), sin(a));
    let mut j = 0.0;
    while j < m {
        let mut i = 0.0;
        while i < n {
            let (u, v) = (i * dx, j * dy);
            o.push(x + u * c - v * s);
            o.push(y + u * s + v * c);
            i += 1.0;
        }
        j += 1.0;
    }
}
