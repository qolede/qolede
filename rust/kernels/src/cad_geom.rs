// 【追加 0.11002】CAD の共通の後始末のうち、形の計算 (DWG と DXF で分け合う)。最初はハッチングの境界の辺を点の列にする所
// (0.11001 までの dwg-hatch.ts の arcEdgePoints・ellipseEdgePoints・bulgePathPoints・splineEdgePoints・appendEdge。凍結した写しは
// tests/unit/ref/dwg-ts/dwg-hatch.ts)。点の数・計算の順は同じ。三角関数・Math.atan・Math.hypot は JS の Math を import して呼ぶ
// (V8 と同じ値にするため)。Math.max は NaN の扱いが f64::max と違うので acis.rs の js_max を使う。
// 点の列は [x0, y0, x1, y1, …] の f64 の並び。
// 【追加 0.11004】ブロックの切り抜きの境界 (0.11003 までの xclip.ts の xclipPolygon と XClip.fromRead の内側選び) と、地理位置の値を整える所
// (geodata.ts の GeoDataReader.norm) も。凍結した写しは tests/unit/ref/xclip-poly-ts.ts と tests/unit/ref/dwg-ts/geodata.ts。
// 【追加 0.11828】ブロックの展開の座標の変換の式 (post-process.ts の DocumentPostProcessor.bulgePoints・linearEllipse・textAffine)。
// JS からは src/cad-engine/cad-geom.ts が呼ぶ。凍結した写しは tests/unit/ref/post-geom-ts.ts
use crate::acis::{atan2, cos, hypot2, js_max, js_min, sin};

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
/// 次数が制御点の数以上で制御点の外を見るときは Err (0.11001 までの JS は undefined の .x を読んで TypeError で止まった)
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

/// 【追加 0.11004】ブロックの切り抜きの境界 (xclipPolygon)。pts は切り抜いたときの図面の座標の点の列 [x, y, …]、inv は図面 → ブロックの座標の
/// 4×3 の行列 (行ごと)。点が 2 つなら長方形 (対角の 2 隅)。最後の点が最初と同じなら除く。3 点に満たない・数でない・行列が足りないときは None
pub(crate) fn xclip_polygon(pts: &[f64], inv: &[f64]) -> Option<Vec<f64>> {
    let n = pts.len() / 2;
    if n < 2 || inv.len() < 12 || !inv.iter().all(|v| v.is_finite()) || !pts[..2 * n].iter().all(|v| v.is_finite()) { return None; }
    let ring: Vec<f64> = if n == 2 { vec![pts[0], pts[1], pts[2], pts[1], pts[2], pts[3], pts[0], pts[3]] } else { pts[..2 * n].to_vec() };
    let mut out: Vec<f64> = Vec::with_capacity(ring.len());
    for q in ring.chunks_exact(2) {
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
    for p in q.chunks_exact(2) { x0 = js_min(x0, p[0]); y0 = js_min(y0, p[1]); x1 = js_max(x1, p[0]); y1 = js_max(y1, p[1]); }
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
    T.iter().find(|t| t.0 == u).map(|t| t.1).unwrap_or(0.0)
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

fn out_f64() -> &'static mut Vec<f64> { unsafe { &mut *std::ptr::addr_of_mut!(crate::OUT_F64) } }
const PI: f64 = std::f64::consts::PI;
/// JS の Math.sign (NaN は NaN、±0 はそのまま)
fn js_sign(x: f64) -> f64 { if x > 0.0 { 1.0 } else if x < 0.0 { -1.0 } else { x } }

/// 【追加 0.11828】ふくらみ (bulge) のある折れ線を、円弧の区間を 5 度ごとの点に分けた点列にする (bulgePoints)。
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
/// 【追加 0.11828】ふくらみの点列を OUT_F64 に。ptr は [x, y, ふくらみ] を n 個
#[no_mangle]
pub unsafe extern "C" fn cad_bulge_points(ptr: *const f64, n: usize, closed: u32) {
    let vs = if n == 0 { &[][..] } else { std::slice::from_raw_parts(ptr, 3 * n) };
    let o = out_f64();
    o.clear();
    bulge_arc_points(vs, closed != 0, o);
}
/// 【追加 0.11828】縦横の尺度が違う置き方の線形の部分 (a b; c d) で向き rot_deg (度) の文字を写したときの [向き (度), 高さの倍率, 幅係数の倍率,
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
#[no_mangle]
pub extern "C" fn cad_text_affine(rot_deg: f64, a: f64, b: f64, c: f64, d: f64) {
    let o = out_f64();
    o.clear();
    o.extend_from_slice(&text_affine(rot_deg, a, b, c, d));
}
/// 【追加 0.11828】楕円 (中心 + u cos t + v sin t) に線形の変換 (a b; c d) を掛けた楕円の [長軸の端 x, y, 短軸の比, 始め, 終わり] (linearEllipse)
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
#[no_mangle]
pub extern "C" fn cad_linear_ellipse(ux: f64, uy: f64, vx: f64, vy: f64, sp: f64, ep: f64, a: f64, b: f64, c: f64, d: f64) {
    let o = out_f64();
    o.clear();
    o.extend_from_slice(&linear_ellipse(ux, uy, vx, vy, sp, ep, a, b, c, d));
}

/// 【追加 0.11829】ブロックの挿入 1 つの置き方 (post-process.ts の transformInsertEntities の tp と線形の部分 LA〜LD)
struct Place { bpx: f64, bpy: f64, tsx: f64, tsy: f64, ipx: f64, ipy: f64, cos: f64, sin: f64, non_uni: bool, la: f64, lb: f64, lc: f64, ld: f64 }
impl Place {
    /// p = [基点 x, y, 倍率 x, y, 挿入点 x, y, 回転 (度)]
    fn new(p: &[f64]) -> Place {
        let rot = p[6] * PI / 180.0;
        let (c, s) = (cos(rot), sin(rot));
        let (sx, sy) = (p[2], p[3]);
        let non_uni = ((sx.abs() - sy.abs()).abs()) > 1e-9 * js_max(sx.abs(), sy.abs());
        Place { bpx: p[0], bpy: p[1], tsx: sx, tsy: sy, ipx: p[4], ipy: p[5], cos: c, sin: s, non_uni, la: c * sx, lb: -s * sy, lc: s * sx, ld: c * sy }
    }
    fn tp(&self, x: f64, y: f64, o: &mut Vec<f64>) {
        let (dx, dy) = ((x - self.bpx) * self.tsx, (y - self.bpy) * self.tsy);
        o.push(dx * self.cos - dy * self.sin + self.ipx);
        o.push(dx * self.sin + dy * self.cos + self.ipy);
    }
    fn lin_ellipse(&self, ux: f64, uy: f64, vx: f64, vy: f64, sp: f64, ep: f64) -> [f64; 5] { linear_ellipse(ux, uy, vx, vy, sp, ep, self.la, self.lb, self.lc, self.ld) }
}
/// 【追加 0.11829】ブロックの展開で図形 1 つの形を置く先へ (0.11828 までの transformInsertEntities の emit の中の式)。
/// 入力 ptr は [置き方 7 数, 図形の数…]、結果は OUT_F64。種類と並び:
///   0 点の列 [x, y, …] → [x, y, …]
///   1 円 [cx, cy, r] → 縦横の尺度が同じなら [0, cx, cy, r]、違えば楕円 [1, cx, cy, mx, my, 比, 始め, 終わり]
///   2 円弧 [cx, cy, r, 始め, 終わり, 時計回り] → [0, cx, cy, r, 始め, 終わり, 時計回り] か楕円 (1 と同じ)
///   3 折れ線 [閉じ, n, (x, y, ふくらみ) × n] → [(x, y, ふくらみ) × m] (尺度が違いふくらみがあれば点に分けてふくらみ 0)
///   4 楕円 [cx, cy, mx, my, 比, 始め, 終わり] → [cx, cy, mx, my, 比, 始め, 終わり]
///   5 XLINE [x, y, 向き x, y] → [x, y, 向き x, y]
#[no_mangle]
pub unsafe extern "C" fn cad_place(kind: u32, ptr: *const f64, n: usize) {
    let a = if n == 0 { &[][..] } else { std::slice::from_raw_parts(ptr, n) };
    let o = out_f64();
    o.clear();
    if a.len() < 7 { return; }
    let pl = Place::new(&a[..7]);
    let d = &a[7..];
    match kind {
        0 => for q in d.chunks_exact(2) { pl.tp(q[0], q[1], o); },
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
            let has_bulge = vs.chunks_exact(3).any(|v| v[2] != 0.0 && !v[2].is_nan());
            if pl.non_uni && has_bulge {
                let mut pts = Vec::new();
                bulge_arc_points(vs, closed, &mut pts);
                for q in pts.chunks_exact(2) { pl.tp(q[0], q[1], o); o.push(0.0); }
            } else {
                let bsign = if pl.tsx * pl.tsy < 0.0 { -1.0 } else { 1.0 };
                for v in vs.chunks_exact(3) {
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
        _ => {}
    }
}
