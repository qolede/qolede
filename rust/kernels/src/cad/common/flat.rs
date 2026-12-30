// 【追加 0.11944】図形の並びから計算する小さな処理 (0.11943 までは TypeScript)。JS (src/cad-engine/cad-flat.ts の FlatBuf) は図形の物から数を拾って
//   f64 の並びにするだけで、計算はここ。凍結した写しは tests/unit/ref/cad-11944/、比べる試験は tests/unit/wasm-kernels-11944.test.ts。
//   ・cad_spline_eval  B スプライン (有理も) を折れ線に (transform.ts の SplineEvaluator)
//   ・cad_curve_pts・cad_ellipse_pts・cad_ellipse_ent  DGN・DWF の曲線と楕円 (cad-curves.ts)
//   ・cad_pieces       図面で測るときの線の形 (cad-pick.ts の addEntityPieces・PieceSet)
//   ・cad_geo_lines_*  図面を地図に重ねる線 (cad-geo.ts の CadGeo.lines)
//   ・cad_segs         縮小画像と見比べる線分 (dcz-paper.ts の segFlat)
//   ・cad_frames_*     図枠を見つける (cad-frames.ts の findFrames)
//   ・cad_diff_*       図面の新旧を比べる (cad-diff.ts の entityKey・diffEntities)
// 三角関数・Math.hypot は JS の Math を呼ぶ (acis.rs)。Math.min・Math.max・Math.round は NaN と -0 も JS と同じにする
use crate::cad::common::acis::{atan2, cos, hypot2, js_max, js_min, sin};
use crate::base::jsnum::js_round;
use crate::base::jsutil::js_sort_by;
use std::collections::HashMap;

#[link(wasm_import_module = "env")]
unsafe extern "C" {
    fn js_atan(x: f64) -> f64;   // JS の Math.atan を呼ぶ
}
const PI: f64 = std::f64::consts::PI;
const TAU: f64 = PI * 2.0;
const INF: f64 = f64::INFINITY;
unsafe fn f64s<'a>(p: *const f64, n: usize) -> &'a [f64] { unsafe { if n == 0 { &[] } else { std::slice::from_raw_parts(p, n) } }}   // JS が置いた数の並び
fn out() -> &'static mut Vec<f64> { unsafe { &mut *(&raw mut crate::OUT_F64) } }   // 数の出力の置き場
fn truthy(v: f64) -> bool { v != 0.0 && !v.is_nan() }   // JS の真偽 (0・NaN は偽)

// ---- B スプライン ----
/// 制御点 c (x, y の並び。重みがあれば掛けた後) を媒介変数 t で求める (De Boor の方法)
fn de_boor(degree: usize, knots: &[f64], c: &[f64], n: usize, t: f64, dx: &mut [f64], dy: &mut [f64]) -> (f64, f64) {
    let kn = |i: isize| if i >= 0 { knots.get(i as usize).copied().unwrap_or(f64::NAN) } else { f64::NAN };
    let mut k = degree;
    let (mut lo, mut hi) = (degree as isize, n as isize - 1);
    if lo <= hi && t >= kn(lo) {   // knots[i] <= t となる最大の i を二分探索で
        while lo < hi { let mid = (lo + hi + 1) >> 1; if kn(mid) <= t { lo = mid; } else { hi = mid - 1; } }
        if t < kn(lo + 1) { k = lo as usize; }
    }
    for j in 0..=degree {
        let i = (k + j).saturating_sub(degree).min(n - 1);
        dx[j] = c[i * 2]; dy[j] = c[i * 2 + 1];
    }
    for r in 1..=degree {
        for j in (r..=degree).rev() {
            let i = (k + j) as isize - degree as isize;
            let den = kn(i + (degree - r) as isize + 1) - kn(i);
            if den.abs() < 1e-12 { continue; }
            let al = (t - kn(i)) / den;
            dx[j] = (1.0 - al) * dx[j - 1] + al * dx[j];
            dy[j] = (1.0 - al) * dy[j - 1] + al * dy[j];
        }
    }
    (dx[degree], dy[degree])
}
/// スプラインを折れ線に。d は [次数, 制御点の数 n, ノットの数, 重みの数, ノット…, 制御点 x, y…, 重み…]。
/// 0 = 制御点を結ぶ (次数が 1〜10 の整数でない・ノットが足りない)、1 = 数の制御点だけを結ぶ (数でない値がある)、2 = 点を OUT_F64 に
#[unsafe(no_mangle)]
pub unsafe extern "C" fn cad_spline_eval(p: *const f64, len: usize) -> u32 { unsafe {
    let d = f64s(p, len);
    let (deg, n, nk, nw) = (d[0], d[1] as usize, d[2] as usize, d[3] as usize);
    if !((1.0..=10.0).contains(&deg) && deg.fract() == 0.0) { return 0; }
    let deg = deg as usize;
    if nk < n + deg + 1 { return 0; }
    let (knots, rest) = d[4..].split_at(nk);
    let (cp, w) = rest.split_at(n * 2);
    if !(knots[..n + deg + 1].iter().all(|v| v.is_finite()) && cp.iter().all(|v| v.is_finite())) { return 1; }
    let (t0, t1) = (knots[deg], knots[n]);
    let samples = (n * 8).clamp(64, 20000);
    let hp: Option<Vec<f64>> = (nw == n).then(|| (0..n).flat_map(|i| [cp[i * 2] * w[i], cp[i * 2 + 1] * w[i]]).collect());   // 重みで同次座標に
    let wp: Vec<f64> = if hp.is_some() { w.iter().flat_map(|&v| [v, 0.0]).collect() } else { Vec::new() };
    let (mut dx, mut dy) = ([0.0; 11], [0.0; 11]);
    let mut o = Vec::with_capacity(samples * 2 + 2);
    for i in 0..=samples {
        let t = js_max(t0, js_min(t1 - 1e-10, t0 + (t1 - t0) * i as f64 / samples as f64));
        let (x, y) = match &hp {
            Some(h) => {
                let a = de_boor(deg, knots, h, n, t, &mut dx, &mut dy);
                let b = de_boor(deg, knots, &wp, n, t, &mut dx, &mut dy).0;
                if b != 0.0 { (a.0 / b, a.1 / b) } else { a }
            }
            None => de_boor(deg, knots, cp, n, t, &mut dx, &mut dy),
        };
        o.push(x); o.push(y);
    }
    *out() = o;
    2
}}

// ---- DGN・DWF の曲線と楕円 ----
/// DGN の型 11 の曲線。p は x, y を n 組 (6 組以上)。最初と最後の 2 点は端の向きを決める控えで、残りを通るなめらかな線 (カトマル・ロム) の点を OUT_F64 に
#[unsafe(no_mangle)]
pub unsafe extern "C" fn cad_curve_pts(p: *const f64, n: usize) { unsafe {
    let g = f64s(p, n * 2);
    let mut o = vec![g[4], g[5]];
    for i in 2..n - 3 {
        for k in 1..=8 {
            let t = k as f64 / 8.0; let t2 = t * t; let t3 = t2 * t;
            for c in 0..2 {
                let (p0, p1, p2, p3) = (g[i * 2 - 2 + c], g[i * 2 + c], g[i * 2 + 2 + c], g[i * 2 + 4 + c]);
                o.push(0.5 * (2.0 * p1 + (p2 - p0) * t + (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3) * t2 + (3.0 * p1 - p0 - 3.0 * p2 + p3) * t3));
            }
        }
    }
    *out() = o;
}}
/// 楕円 g = [中心 x, y, t=0 の方向 x, y, t=90° の方向 x, y, 始め, 開き (度)] を点に (全周を 128 等分する細かさ)。finite なら数でない点を除く
fn ell_pts(g: &[f64], finite: bool, o: &mut Vec<f64>) {
    let n = js_min(65536.0, js_max(4.0, (g[7].abs() / 360.0 * 128.0).ceil()));   // 0.14101 壊れた開きの角 (無限大など) で点を作り続けない (正しい値は 360 度まで = 128)
    let mut i = 0.0;
    while i <= n {
        let t = (g[6] + g[7] * i / n) * PI / 180.0;
        let (cs, sn) = (cos(t), sin(t));
        let (x, y) = (g[0] + g[2] * cs + g[4] * sn, g[1] + g[3] * cs + g[5] * sn);
        if !finite || (x.is_finite() && y.is_finite()) { o.push(x); o.push(y); }
        i += 1.0;
    }
}
/// 楕円の点を OUT_F64 に (g は 8 つの数)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn cad_ellipse_pts(g: *const f64) { unsafe { let mut o = Vec::new(); ell_pts(f64s(g, 8), false, &mut o); *out() = o; }}
/// 楕円をどの図形にするか。1 円 [半径]・2 円弧 [半径, 始め, 終わり (度)]・3 楕円 [長軸 x, y, 比]・4 折れ線 [閉じるか, x, y…] を OUT_F64 に。0 は図形なし
#[unsafe(no_mangle)]
pub unsafe extern "C" fn cad_ellipse_ent(g: *const f64) -> u32 { unsafe {
    let g = f64s(g, 8);
    let (ux, uy, vx, vy) = (g[2], g[3], g[4], g[5]);
    let (lu, lv, dot, det) = (hypot2(ux, uy), hypot2(vx, vy), ux * vx + uy * vy, ux * vy - uy * vx);
    let big = js_max(lu, lv);
    let full = g[7].abs() >= 360.0 - 1e-9;
    let perp = dot.abs() <= big * big * 1e-9;
    if perp && big > 0.0 && (lu - lv).abs() <= big * 1e-9 {   // 円・円弧。Y が反転していれば角度の向きも逆になる
        if full { *out() = vec![lu]; return 1; }
        let rot = atan2(uy, ux) * 180.0 / PI;
        let sgn = if det >= 0.0 { 1.0 } else { -1.0 };
        let a0 = rot + sgn * g[6];
        let a1 = a0 + sgn * g[7];
        *out() = if a1 >= a0 { vec![lu, a0, a1] } else { vec![lu, a1, a0] };
        return 2;
    }
    if perp && big > 0.0 && full {
        let (mx, my) = if lu >= lv { (ux, uy) } else { (vx, vy) };
        *out() = vec![mx, my, js_min(lu, lv) / big];
        return 3;
    }
    let mut o = vec![full as u32 as f64];
    ell_pts(g, true, &mut o);
    if o.len() < 5 { return 0; }
    *out() = o;
    4
}}

// ---- 線の形 (図面で測る) ----
const P: usize = 8;   // 形 1 つの数 (cad-pick.ts の PIECE_STRIDE)
const PICK_ONLY: f64 = 1.0;
const AREA: f64 = 2.0;
/// 形の並び。上限を超えたら cut を立てて捨て、数でない値を含む形は捨てる
struct Pieces { d: Vec<f64>, ent: Vec<f64>, n: usize, max: usize, cut: bool }
impl Pieces {
    fn push(&mut self, e: f64, v: [f64; 8]) {   // 形 1 つを足す (上限を超えたら捨てて印を付ける。座標が数でない形は捨てる)
        if self.n >= self.max { self.cut = true; return; }
        if !v[1..6].iter().all(|x| x.is_finite()) { return; }
        self.d.extend(v); self.ent.push(e); self.n += 1;
    }
    fn seg(&mut self, e: f64, a: &[f64], b: &[f64], f: f64, flag: f64) { self.push(e, [0.0, a[0], a[1], b[0], b[1], 0.0, f, flag]); }   // 線分
    fn arc(&mut self, e: f64, cx: f64, cy: f64, r: f64, a0: f64, sw: f64, f: f64, flag: f64) {   // 円弧 (回る角はラジアン、±1 周まで)
        if !(r > 0.0) { return; }
        self.push(e, [1.0, cx, cy, r, a0, js_max(-TAU, js_min(TAU, sw)), f, flag]);
    }
    fn path(&mut self, e: f64, p: &[f64], closed: bool, f: f64, flag: f64) {   // 点の列を線分に
        let n = p.len() / 2;
        for i in 1..n { self.seg(e, &p[i * 2 - 2..], &p[i * 2..], f, flag); }
        if closed && n > 2 { self.seg(e, &p[n * 2 - 2..], p, f, flag); }
    }
    /// 折れ線の 2 頂点 p → q のふくらみ (tan(中心角 / 4)) の円弧
    fn bulge(&mut self, e: f64, p: &[f64], q: &[f64], b: f64, f: f64) {
        let (dx, dy) = (q[0] - p[0], q[1] - p[1]);
        let c = hypot2(dx, dy);
        if c < 1e-12 { return; }
        let th = 4.0 * unsafe { js_atan(b) };
        let r = c / (2.0 * sin(th / 2.0).abs());
        let s = (1.0 - b * b) / (4.0 * b);   // 弦の中点から中心へ (弦の左向きの法線 × 弦長 × s)
        let (cx, cy) = (p[0] + dx / 2.0 - dy * s, p[1] + dy / 2.0 + dx * s);
        self.arc(e, cx, cy, r, atan2(p[1] - cy, p[0] - cx), th, f, 0.0);
    }
}
/// 楕円を点に (中心・長軸の端 (中心からの向き)・比・媒介変数の始まりと終わり。反時計回り)
fn ellipse_points(v: &[f64]) -> Vec<f64> {
    let (cx, cy, mx, my, k, s, mut t) = (v[0], v[1], v[2], v[3], v[4], v[5], v[6]);
    if !(t > s) { t += TAU; }
    if t - s > TAU { t = s + TAU; }
    let n = js_max(8.0, ((t - s) / TAU * 128.0).ceil());
    let mut o = Vec::new();
    let mut i = 0.0;
    while i <= n {
        let a = s + (t - s) * i / n;
        let (cs, sn) = (cos(a), sin(a));
        o.push(cx + mx * cs - my * k * sn); o.push(cy + my * cs + mx * k * sn);
        i += 1.0;
    }
    o
}
/// 図形の記録の並びを線の形にする。記録 (先頭は種類、次が図形の番号 e と実寸の倍率 f):
///   0 点の列 [e, f, 印, 閉じ, n, x, y…]・1 折れ線 [e, f, 閉じ, n, x, y, ふくらみ…]・2 円 [e, f, 中心 x, y, 半径]・3 円弧 [e, f, 中心, 半径, 始め, 終わり (度), 時計回り]・
///   4 楕円 [e, f, 中心, 長軸 x, y, 比, 始め, 終わり]・5 文字の枠 [e, f, 4 点]・8 円弧の形そのまま [e, f, 印, 中心, 半径, 始めの角, 回る角]・
///   6 [] 寸法のブロックの中身の始まり・7 [e, f] その終わり (中の形を、押して調べるだけの寸法の形にする。4096 個まで)
/// n0 は今の形の数、max は上限。OUT_F64 = [上限を超えたか, 足した数 n, 形の図形の番号 × n, 形 8 つ × n]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn cad_pieces(p: *const f64, len: usize, n0: usize, max: usize) { unsafe {
    let d = f64s(p, len);
    let mut ps = Pieces { d: Vec::new(), ent: Vec::new(), n: n0, max, cut: false };
    let mut tmp: Option<Pieces> = None;
    let mut i = 0;
    while i < len {
        let op = d[i] as u32;
        let v = &d[i + 1..];
        if op == 6 { tmp = Some(Pieces { d: Vec::new(), ent: Vec::new(), n: 0, max: 4096, cut: false }); i += 1; continue; }
        let (e, f) = (v[0], v[1]);
        if op == 7 {
            if let Some(t) = tmp.take() {
                for q in t.d.as_chunks::<P>().0 {
                    if q[0] == 0.0 { ps.seg(e, &q[1..3], &q[3..5], f, PICK_ONLY); } else { ps.arc(e, q[1], q[2], q[3], q[4], q[5], f, PICK_ONLY); }
                }
            }
            i += 3;
            continue;
        }
        let s = tmp.as_mut().unwrap_or(&mut ps);
        let v = &v[2..];
        i += 3 + match op {
            0 => { let n = v[2] as usize; s.path(e, &v[3..3 + n * 2], v[1] != 0.0, f, v[0]); 3 + n * 2 }
            1 => {
                let n = v[1] as usize;
                let q = &v[2..2 + n * 3];
                let last = if v[0] != 0.0 { n } else { n.saturating_sub(1) };
                for k in 0..last {
                    let (a, b) = (&q[k * 3..], &q[(k + 1) % n * 3..]);
                    if a[2].abs() > 1e-10 { s.bulge(e, a, b, a[2], f); } else { s.seg(e, a, b, f, 0.0); }
                }
                2 + n * 3
            }
            2 => { s.arc(e, v[0], v[1], v[2], 0.0, TAU, f, 0.0); 3 }
            3 => {
                let (a0, a1) = (v[3] * PI / 180.0, v[4] * PI / 180.0);
                let cw = v[5] != 0.0;
                let mut sw = if cw { a0 - a1 } else { a1 - a0 };
                sw = ((sw % TAU) + TAU) % TAU;
                if sw < 1e-12 { sw = TAU; }
                s.arc(e, v[0], v[1], v[2], a0, if cw { -sw } else { sw }, f, 0.0);
                6
            }
            4 => { s.path(e, &ellipse_points(v), false, f, 0.0); 7 }
            5 => {
                s.path(e, &v[..8], true, f, PICK_ONLY);
                s.seg(e, &v[0..2], &v[4..6], f, AREA);
                s.seg(e, &v[2..4], &v[6..8], f, AREA);
                8
            }
            _ => { s.arc(e, v[1], v[2], v[3], v[4], v[5], f, v[0]); 6 }
        };
    }
    let mut o = Vec::with_capacity(2 + ps.ent.len() * 9);
    o.push(ps.cut as u32 as f64); o.push(ps.ent.len() as f64);
    o.extend(ps.ent); o.extend(ps.d);
    *out() = o;
}}

// ---- 地図に重ねる線 ----
/// 座標の直し方 (cad_geo_pt と同じ 1・2、3 = SXF の部分図の mm の平面直角、0 = そのまま) と、今までに作った線
struct Geo { a: [f64; 10], max: f64, pts: f64, outside: f64, cut: bool, skipped: f64, rows: Vec<f64> }
static mut GEO: Option<Geo> = None;
impl Geo {
    fn conv(&self, x: f64, y: f64) -> Option<(f64, f64)> {   // 図面の点 → (緯度, 経度)。範囲の外は None
        let a = &self.a;
        let r = match a[0] as u32 {
            0 => return Some((x, y)),
            3 => {
                let la = crate::geo::plane::plane_to_ll(a[1], y / 1000.0, x / 1000.0);
                let lo = crate::geo::plane::plane_out1();
                return (la.is_finite() && lo.is_finite() && la.abs() <= 90.0 && lo.abs() <= 180.0).then_some((la, lo));
            }
            m => crate::geo::cs_name::cad_geo_pt(m, a[1], a[2], a[3], a[4], a[5], a[6], a[7], a[8], x, y),
        };
        if r.is_nan() { None } else { Some((r, crate::geo::cs_name::cad_geo_out1())) }
    }
    fn push(&mut self, layer: f64, p: &[f64]) {   // 点の列 1 本を直して足す
        if self.cut { return; }
        let at = self.rows.len();
        self.rows.push(layer); self.rows.push(0.0);
        for q in p.as_chunks::<2>().0 { match self.conv(q[0], q[1]) { Some((a, b)) => { self.rows.push(a); self.rows.push(b); } None => self.outside += 1.0 } }
        let n = (self.rows.len() - at - 2) / 2;
        if n < 1 { self.rows.truncate(at); return; }
        if self.pts + n as f64 > self.max { self.cut = true; self.rows.truncate(at); return; }
        self.pts += n as f64;
        if n == 1 { let (a, b) = (self.rows[at + 2], self.rows[at + 3]); self.rows.push(a); self.rows.push(b); }   // 点は長さ 0 の線に
        self.rows[at + 1] = (self.rows.len() - at - 2) as f64 / 2.0;
    }
}
fn geo() -> &'static mut Geo { unsafe { (*(&raw mut GEO)).as_mut().unwrap() } }   // 今の線の置き場 (cad_geo_lines_begin の後)
/// 始める。a は [直し方, 系, r0, r1, 北 x, y, 縮尺, 基準 x, y, 0]、max は点の数の上限
#[unsafe(no_mangle)]
pub unsafe extern "C" fn cad_geo_lines_begin(a: *const f64, max: f64) { unsafe {
    let mut g = Geo { a: [0.0; 10], max, pts: 0.0, outside: 0.0, cut: false, skipped: 0.0, rows: Vec::new() };
    g.a.copy_from_slice(f64s(a, 10));
    GEO = Some(g);
}}
/// 図形の記録を足す。上限で切ったら 1 (後の記録は見ない)。記録: 0 点の列 [画層, n, x, y…]・1 折れ線 [画層, 閉じ, n, x, y, ふくらみ…]・
/// 2 円弧 [画層, 中心, 半径, 始め, 終わり (度)]・3 楕円 [画層, 中心, 長軸 x, y, 比, 始め, 終わり]・4 描かない図形 []
#[unsafe(no_mangle)]
pub unsafe extern "C" fn cad_geo_lines_add(p: *const f64, len: usize) -> u32 { unsafe {
    let d = f64s(p, len);
    let g = geo();
    let mut i = 0;
    let mut o: Vec<f64> = Vec::new();
    while i < len && !g.cut {
        let v = &d[i + 1..];
        o.clear();
        i += 1 + match d[i] as u32 {
            0 => { let n = v[1] as usize; g.push(v[0], &v[2..2 + n * 2]); 2 + n * 2 }
            1 => { let n = v[2] as usize; crate::cad::common::geom::bulge_arc_points(&v[3..3 + n * 3], v[1] != 0.0, &mut o); g.push(v[0], &o); 3 + n * 3 }
            2 => {
                let (cx, cy, r, a0, mut a1) = (v[1], v[2], v[3], v[4], v[5]);
                if a1 <= a0 { a1 += 360.0; }
                let n = js_max(8.0, js_min(90.0, ((a1 - a0) / 5.0).ceil()));
                let mut q = 0.0;
                while q <= n { let t = (a0 + (a1 - a0) * q / n) * (PI / 180.0); o.push(cx + r * cos(t)); o.push(cy + r * sin(t)); q += 1.0; }
                g.push(v[0], &o);
                6
            }
            3 => {
                let (cx, cy, mx, my, k, mut t0, mut t1) = (v[1], v[2], v[3], v[4], v[5], v[6], v[7]);
                if !t0.is_finite() || !t1.is_finite() { t0 = 0.0; t1 = TAU; }
                if t1 <= t0 { t1 += TAU; }
                if t1 - t0 > TAU { t1 = t0 + TAU; }   // 1 周まで (壊れた幅で点を何兆も作らない)
                let n = js_max(8.0, ((t1 - t0) / (PI / 36.0)).ceil());
                let mut q = 0.0;
                while q <= n { let t = t0 + (t1 - t0) * q / n; let (a, b) = (cos(t), sin(t) * k); o.push(cx + mx * a - my * b); o.push(cy + my * a + mx * b); q += 1.0; }
                g.push(v[0], &o);
                8
            }
            _ => { g.skipped += 1.0; 0 }
        };
    }
    g.cut as u32
}}
/// 終わり。OUT_F64 = [点の数, 範囲の外の点の数, 切ったか, 描かなかった図形の数, (画層, 点の数 n, 緯度, 経度 × n)…]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn cad_geo_lines_end() { unsafe {
    let Some(mut g) = (*(&raw mut GEO)).take() else { return };
    g.rows.splice(0..0, [g.pts, g.outside, g.cut as u32 as f64, g.skipped]);
    *out() = g.rows;
}}

// ---- 縮小画像と見比べる線分 ----
/// 図形を線分 (4 つずつの数) にして OUT_F64 に。記録: 0 点の列 [閉じ, n, x, y…]・1 円弧 [中心, 半径, 始め, 終わり (度), 時計回り]・2 円 [中心, 半径]・3 範囲 [最小 x, y, 最大 x, y]
/// (見比べるだけなので粗くてよい。円・円弧は 30° ずつ、そのほかは範囲の枠)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn cad_segs(p: *const f64, len: usize) { unsafe {
    let d = f64s(p, len);
    let mut o: Vec<f64> = Vec::new();
    let mut i = 0;
    let arc = |o: &mut Vec<f64>, cx: f64, cy: f64, r: f64, a0: f64, sw: f64| {
        let n = js_max(2.0, (sw.abs() / (PI / 6.0)).ceil());
        let (mut px, mut py) = (cx + r * cos(a0), cy + r * sin(a0));
        let mut k = 1.0;
        while k <= n {
            let a = a0 + sw * k / n;
            let (x, y) = (cx + r * cos(a), cy + r * sin(a));
            o.extend([px, py, x, y]);
            px = x; py = y; k += 1.0;
        }
    };
    while i < len {
        let v = &d[i + 1..];
        i += 1 + match d[i] as u32 {
            0 => {
                let n = v[1] as usize;
                let q = &v[2..2 + n * 2];
                for k in 1..n { o.extend_from_slice(&q[k * 2 - 2..k * 2 + 2]); }
                if v[0] != 0.0 && n > 2 { o.extend([q[n * 2 - 2], q[n * 2 - 1], q[0], q[1]]); }
                2 + n * 2
            }
            1 => {
                let (s, e) = if v[5] != 0.0 { (v[4], v[3]) } else { (v[3], v[4]) };
                let (a0, a1) = (s * PI / 180.0, e * PI / 180.0);
                let mut sw = ((a1 - a0) % TAU + TAU) % TAU;
                if sw < 1e-9 { sw = TAU; }
                arc(&mut o, v[0], v[1], v[2], a0, sw);
                6
            }
            2 => { arc(&mut o, v[0], v[1], v[2], 0.0, TAU); 3 }
            _ => {
                let (a, b, c, e) = (v[0], v[1], v[2], v[3]);
                if a.is_finite() && b.is_finite() && c.is_finite() && e.is_finite() { o.extend([a, b, c, b, c, b, c, e, c, e, a, e, a, e, a, b]); }
                4
            }
        };
    }
    *out() = o;
}}

// ---- 図枠 ----
type Bx = [f64; 4];   // x0, y0, x1, y1
#[derive(Clone, Copy)]
struct Seg { a: f64, b: f64, c: f64 }   // 横: x は a〜b、y は c / 縦: y は a〜b、x は c
struct Frames { min: f64, tol: f64, rects: Vec<Bx>, hs: Vec<Seg>, vs: Vec<Seg>, cand: Vec<Bx>, centers: Vec<f64> }   // 図枠を探す作業の状態 (大きさの下限・許す差・四角・横と縦の線分・候補)
static mut FRAMES: Option<Frames> = None;
fn frames() -> &'static mut Frames { unsafe { (*(&raw mut FRAMES)).as_mut().unwrap() } }   // 今の図枠探し (cad_frames_begin の後)
impl Frames {
    fn near(&self, a: f64, b: f64) -> bool { (a - b).abs() <= self.tol }   // 図面の大きさに比べて同じ所か
    fn seg(&mut self, x0: f64, y0: f64, x1: f64, y1: f64) {   // 長い横線・縦線を控える
        if self.near(y0, y1) && (x1 - x0).abs() >= self.min { self.hs.push(Seg { a: js_min(x0, x1), b: js_max(x0, x1), c: (y0 + y1) / 2.0 }); }
        else if self.near(x0, x1) && (y1 - y0).abs() >= self.min { self.vs.push(Seg { a: js_min(y0, y1), b: js_max(y0, y1), c: (x0 + x1) / 2.0 }); }
    }
    fn poly(&mut self, closed: bool, v: &[f64]) {   // 折れ線の辺と、軸に平行な閉じた四角 (4〜5 点) を控える
        let n = v.len() / 3;
        if n < 2 { return; }
        let (fx, fy, lx, ly) = (v[0], v[1], v[n * 3 - 3], v[n * 3 - 2]);
        let shut = closed && !(self.near(fx, lx) && self.near(fy, ly));   // 終わりが始めに戻っていなければ、始めへ戻る辺を足す
        for i in 0..n - 1 { if !truthy(v[i * 3 + 2]) { self.seg(v[i * 3], v[i * 3 + 1], v[i * 3 + 3], v[i * 3 + 4]); } }
        if shut && !truthy(v[n * 3 - 1]) { self.seg(lx, ly, fx, fy); }
        let m = n + shut as usize;
        if !(m == 5 || (m == 4 && closed)) || v.as_chunks::<3>().0.iter().any(|q| truthy(q[2])) { return; }
        let mut p: Vec<f64> = v.as_chunks::<3>().0.iter().flat_map(|q| [q[0], q[1]]).collect();
        if shut { p.push(fx); p.push(fy); }
        let (mut x0, mut y0, mut x1, mut y1) = (INF, INF, -INF, -INF);
        for q in p[..8].as_chunks::<2>().0 { x0 = js_min(x0, q[0]); x1 = js_max(x1, q[0]); y0 = js_min(y0, q[1]); y1 = js_max(y1, q[1]); }
        if m == 5 && !(self.near(p[0], p[8]) && self.near(p[1], p[9])) { return; }
        if p[..8].as_chunks::<2>().0.iter().any(|q| !((self.near(q[0], x0) || self.near(q[0], x1)) && (self.near(q[1], y0) || self.near(q[1], y1)))) { return; }
        self.rects.push([x0, y0, x1, y1]);
    }
}
/// 始める。範囲 (x0, y0, x1, y1) が図面全体。大きさが無ければ 0 (図枠なし)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn cad_frames_begin(x0: f64, y0: f64, x1: f64, y1: f64) -> u32 { unsafe {
    let big = js_max(x1 - x0, y1 - y0);
    if !(big > 0.0) || !big.is_finite() { return 0; }
    FRAMES = Some(Frames { min: big * 0.015, tol: big * 0.0006, rects: Vec::new(), hs: Vec::new(), vs: Vec::new(), cand: Vec::new(), centers: Vec::new() });
    1
}}
/// 図形の記録を足す: 0 線 [x, y, x, y]・1 折れ線 [閉じ, n, x, y, ふくらみ…]・2 点 [x, y] (文字の位置・円の中心)。pass 1 = 線と四角、2 = 図形の中心
#[unsafe(no_mangle)]
pub unsafe extern "C" fn cad_frames_add(p: *const f64, len: usize, pass: u32) { unsafe {
    let d = f64s(p, len);
    let fr = frames();
    let mut i = 0;
    while i < len {
        let v = &d[i + 1..];
        i += 1 + match d[i] as u32 {
            0 => { if pass == 1 { fr.seg(v[0], v[1], v[2], v[3]); } else { fr.centers.extend([(v[0] + v[2]) / 2.0, (v[1] + v[3]) / 2.0]); } 4 }
            1 => {
                let n = v[1] as usize;
                let q = &v[2..2 + n * 3];
                if pass == 1 { fr.poly(v[0] != 0.0, q); } else if n >= 2 { fr.centers.extend([(q[0] + q[3]) / 2.0, (q[1] + q[4]) / 2.0]); }   // 始めの 2 点の中点
                2 + n * 3
            }
            _ => { if pass != 1 { fr.centers.extend([v[0], v[1]]); } 2 }
        };
    }
}}
/// 1 回目の終わり: 図枠の候補を選ぶ。2 つ以上残れば 1 (図形の中心を 2 回目に渡す)。pairs は横線の組の数の上限
#[unsafe(no_mangle)]
pub unsafe extern "C" fn cad_frames_cand(pairs: f64) -> u32 {
    let fr = frames();
    let (tol, min) = (fr.tol, fr.min);
    let near = |a: f64, b: f64| (a - b).abs() <= tol;
    // 別々に引いた 4 本: 同じ幅の横線 2 本と、その両端を結ぶ縦線
    let nh = fr.hs.len() as f64;
    if nh * nh < pairs {
        let mut hs = std::mem::take(&mut fr.hs);
        js_sort_by(&mut hs, |p, q| { let d = p.a - q.a; if truthy(d) { d } else { p.c - q.c } });
        let v_at = |vs: &[Seg], x: f64, ya: f64, yb: f64| vs.iter().any(|v| near(v.c, x) && v.a <= ya + tol && v.b >= yb - tol);
        for i in 0..hs.len() {
            let h1 = hs[i];
            for h2 in &hs[i + 1..] {
                if h2.a > h1.a + tol { break; }
                if !near(h1.b, h2.b) || (h2.c - h1.c).abs() < min { continue; }
                let (ya, yb) = (js_min(h1.c, h2.c), js_max(h1.c, h2.c));
                if v_at(&fr.vs, h1.a, ya, yb) && v_at(&fr.vs, h1.b, ya, yb) { fr.rects.push([h1.a, ya, h1.b, yb]); }
            }
        }
    }
    // 大きさ・縦横比 (A 判 1.414、レター 1.29、B 判 1.414・ANSI 1.55 のあたり)
    let mut uniq: Vec<Bx> = Vec::new();
    for b in &fr.rects {
        let (w, h) = (b[2] - b[0], b[3] - b[1]);
        if js_max(w, h) < min || js_min(w, h) <= 0.0 { continue; }
        let r = js_max(w, h) / js_min(w, h);
        if (1.1..=1.75).contains(&r) && !uniq.iter().any(|u| (0..4).all(|k| near(u[k], b[k]))) { uniq.push(*b); }
    }
    let inside = |a: &Bx, b: &Bx| a[0] >= b[0] - tol && a[1] >= b[1] - tol && a[2] <= b[2] + tol && a[3] <= b[3] + tol;
    fr.cand = (0..uniq.len()).filter(|&i| !(0..uniq.len()).any(|j| j != i && inside(&uniq[i], &uniq[j]))).map(|i| uniq[i]).collect();
    (fr.cand.len() >= 2) as u32
}
/// 終わり。図枠 (4 つずつ、上の段から左の順、max 個まで) を OUT_F64 に。無ければ空
#[unsafe(no_mangle)]
pub unsafe extern "C" fn cad_frames_end(max: usize) { unsafe {
    out().clear();
    let Some(fr) = (*(&raw mut FRAMES)).take() else { return };
    let mut cand = fr.cand;
    if cand.len() < 2 { return; }
    let has = |b: &Bx, q: &[f64]| q[0] > b[0] && q[0] < b[2] && q[1] > b[1] && q[1] < b[3];
    cand.retain(|b| fr.centers.as_chunks::<2>().0.iter().filter(|&q| has(b, q)).take(12).count() >= 12);   // 中に図形が 12 個以上
    if cand.len() < 2 { return; }
    let tot = fr.centers.len() / 2;
    let any = fr.centers.as_chunks::<2>().0.iter().filter(|&q| cand.iter().any(|b| has(b, q))).count();
    if tot == 0 || (any as f64) / (tot as f64) < 0.6 { return; }
    if cand.len() > 30 {   // 多いときは、縦横比がそろっているときだけ
        let mut rs: Vec<f64> = cand.iter().map(|b| { let (w, h) = (b[2] - b[0], b[3] - b[1]); js_max(w, h) / js_min(w, h) }).collect();
        js_sort_by(&mut rs, |a, b| a - b);
        let mid = rs[rs.len() >> 1];
        if rs.iter().filter(|&&r| (r / mid - 1.0).abs() > 0.05).count() as f64 > cand.len() as f64 * 0.1 { return; }
    }
    let mut hs: Vec<f64> = cand.iter().map(|b| b[3] - b[1]).collect();
    js_sort_by(&mut hs, |a, b| a - b);
    let med = hs[hs.len() >> 1];
    js_sort_by(&mut cand, |a, b| { let dy = b[3] - a[3]; if dy.abs() > med * 0.5 { dy } else { a[0] - b[0] } });
    out().extend(cand.iter().take(max).flatten());
}}

// ---- 新旧の比べ ----
/// 元の図面の図形: 鍵 (形の並び) → 同じ鍵の図形の番号 (出た順)
struct Diff { map: HashMap<Vec<u64>, usize>, pool: Vec<Vec<f64>>, refs: f64, curs: Vec<f64> }
static mut DIFF: Option<Diff> = None;
#[unsafe(no_mangle)]
pub unsafe extern "C" fn cad_diff_begin() { unsafe { DIFF = Some(Diff { map: HashMap::new(), pool: Vec::new(), refs: 0.0, curs: Vec::new() }); }}   // 比べを始める
/// 図形の記録を足す (cur が 0 = 元の図面、1 = 今の図面)。図形 1 つは [数の数 n, 印と値…]。印 1 の次は数 (0.001 単位に丸めて比べる)、ほかの印と値はそのまま比べる
#[unsafe(no_mangle)]
pub unsafe extern "C" fn cad_diff_add(p: *const f64, len: usize, cur: u32) { unsafe {
    let d = f64s(p, len);
    let g = (*(&raw mut DIFF)).as_mut().unwrap();
    let mut i = 0;
    while i < len {
        let n = d[i] as usize;
        let v = &d[i + 1..i + 1 + n];
        i += 1 + n;
        let mut key: Vec<u64> = Vec::with_capacity(n);
        let mut k = 0;
        while k < n {
            key.push(v[k].to_bits());
            if v[k] == 1.0 {
                let r = js_round(v[k + 1] * 1000.0) / 1000.0;
                key.push(if r.is_nan() { f64::NAN.to_bits() } else { (r + 0.0).to_bits() });   // -0 は 0 とみなす
                k += 1;
            } else if v[k] == 2.0 { key.push(v[k + 1].to_bits()); k += 1; }   // 文字の番号
            k += 1;
        }
        if cur == 0 {
            let next = g.pool.len();
            let at = *g.map.entry(key).or_insert(next);
            if at == next { g.pool.push(Vec::new()); }
            g.pool[at].push(g.refs);
            g.refs += 1.0;
        } else {
            let hit = match g.map.get(&key) { Some(&at) => g.pool[at].pop().is_some(), None => false };
            g.curs.push(hit as u32 as f64);
        }
    }
}}
/// 終わり。OUT_F64 = [今の図形の数, 図形ごとに 1 同じ・0 増えた…, 残った (消えた) 元の図形の番号…]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn cad_diff_end() { unsafe {
    let Some(g) = (*(&raw mut DIFF)).take() else { return };
    let mut o = vec![g.curs.len() as f64];
    o.extend(g.curs);
    o.extend(g.pool.into_iter().flatten());
    *out() = o;
}}
