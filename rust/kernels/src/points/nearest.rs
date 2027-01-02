// 【追加 0.1596】点群と点群 (C2C、最も近い点との距離)・点群と面 (TIN) の差。src/app/formats/points/point-compare.ts の
// NearIndex.nearest と c2cRange、TinIndex.zAt と surfaceDiffRange (0.1501〜0.1595) をそのまま写した (升を見る順・升の中の点の順・
// 浮動小数の計算の順も同じなので、結果は 1 ビットも違わない)。
// 索引 (升の表と升の順の座標、三角形の表) は JS が作り、この部品のメモリーに写してから near_init・tin_init で渡す。
// 部品は比べる間だけ使う別の起こし (openKernels)。
// 【変更 0.11971】比べる点・回す順・結果の並びは計算の間この部品に置いたままにし (cmp_begin)、少しずつ進める (cmp_step)。0.11951 までは JS が組ごとに
// 点を集めて写し、結果を散らして書いていた (surface_diff・c2c・hg_diff)。

const NO_DIFF: f32 = 3e38;   // 差が無い (相手が見つからない・面の外) 印。JS の側で色を付けない値として見る

struct Near { start: *const u32, xyz: *const f32, empty: *const u8, nx: i64, ny: i64, i0: f64, j0: f64, cell: f64, org: [f64; 3] }   // 点群の索引 (JS が作り near_init で渡す)。start = 升ごとの点の始まり (升の数 + 1)、xyz = 升の順に並べた座標 (原点 org からの差)、 empty = 升ごとに、周りの点の無い輪の数 (この輪までは見なくてよい)、nx・ny = 升の数、i0・j0 = 升の番号の基、cell = 升の大きさ
static mut NEAR: Near = Near { start: std::ptr::null(), xyz: std::ptr::null(), empty: std::ptr::null(), nx: 0, ny: 0, i0: 0.0, j0: 0.0, cell: 1.0, org: [0.0; 3] };

#[unsafe(no_mangle)]
pub unsafe extern "C" fn near_init(start: *const u32, xyz: *const f32, empty: *const u8, nx: f64, ny: f64, i0: f64, j0: f64, cell: f64, ox: f64, oy: f64, oz: f64) { unsafe {   // 点群の索引を受け取る (ポインターは JS が写したこの部品のメモリーの中)
    NEAR = Near { start, xyz, empty, nx: nx as i64, ny: ny as i64, i0, j0, cell, org: [ox, oy, oz] };
}}

#[inline]
unsafe fn nearest(n: &Near, x: f64, y: f64, z: f64, max_dist: f64) -> f64 { unsafe {   // (x, y, z) に最も近い点との距離 (相手の点が下なら負)。max_dist より遠いか見つからなければ NaN。 点の升から輪を 1 つずつ広げて探し、見つけた距離より遠い輪・升は見ない
    let (c, nx, ny) = (n.cell, n.nx, n.ny);
    if nx == 0 || ny == 0 { return f64::NAN; }
    let fx = x / c - n.i0; let fy = y / c - n.j0;
    let (cif, cjf) = ((x / c).floor() - n.i0, (y / c).floor() - n.j0);
    let rmax = (max_dist / c).ceil();
    // 座標が数でない・無限大、または格子から見る輪 (rmax) より遠いときは、TypeScript の版でも輪を 1 つも見ずに「無い」になる
    if !(cif.is_finite() && cjf.is_finite()) { return f64::NAN; }
    let kif = cif.max(0.0).min((nx - 1) as f64); let kjf = cjf.max(0.0).min((ny - 1) as f64);
    if !((cif - kif).abs().max((cjf - kjf).abs()) <= rmax) { return f64::NAN; }
    let (ci, cj, ki, kj) = (cif as i64, cjf as i64, kif as i64, kjf as i64);
    let out = (ci - ki).abs().max((cj - kj).abs());
    let r0 = out.max(*n.empty.add((kj * nx + ki) as usize) as i64 - out);   // 初めの輪: 点が格子の外なら格子までの輪から、点の無い輪は飛ばす
    let eps = c * 1e-6;
    let mut best = max_dist * max_dist; let mut dz = 0.0f64; let mut found = false;
    let (ox, oy, oz) = (n.org[0], n.org[1], n.org[2]);
    let mut r = r0;
    let rlast = ci.max(nx - 1 - ci).max(cj.max(ny - 1 - cj));   // これより外の輪は格子に掛からない
    while (r as f64) <= rmax && r <= rlast {
        if found && ((r - 1) as f64) * c >= best.sqrt() { break; }   // 輪の内側の端 ((r - 1) 升) がもう今の最短より遠ければ終わり
        for j in (cj - r).max(0)..=(cj + r).min(ny - 1) {
            let gy = (if j > cj { (j as f64 - fy) * c } else if j < cj { (fy - j as f64 - 1.0) * c } else { 0.0 }) - eps;   // 行 j の升までの y の距離 (同じ行なら 0)。誤差で取りこぼさないよう少し (升の 100 万分の 1) 近く見る
            let gy2 = if gy > 0.0 { gy * gy } else { 0.0 };
            if gy2 > best { continue; }
            let edge = j == cj - r || j == cj + r;
            let step = if edge { 1 } else if r == 0 { 1 } else { 2 * r };   // 輪の上下の行は全部の升、間の行は左右の端の升だけを見る
            let (mut i, last) = if step == 1 { ((ci - r).max(0), (ci + r).min(nx - 1)) } else { (ci - r, ci + r) };
            while i <= last {
                if i >= 0 && i < nx {
                    let gx = (if i > ci { (i as f64 - fx) * c } else if i < ci { (fx - i as f64 - 1.0) * c } else { 0.0 }) - eps;
                    if !(gy2 + (if gx > 0.0 { gx * gx } else { 0.0 }) > best) {
                        let k = (j * nx + i) as usize;
                        let e = *n.start.add(k + 1) as usize;
                        let mut t = *n.start.add(k) as usize;
                        while t < e {
                            let ex = *n.xyz.add(t * 3) as f64 + ox - x;
                            let ey = *n.xyz.add(t * 3 + 1) as f64 + oy - y;
                            let ez = *n.xyz.add(t * 3 + 2) as f64 + oz - z;
                            let d2 = ex * ex + ey * ey + ez * ez;
                            if d2 <= best { best = d2; dz = -ez; found = true; }
                            t += 1;
                        }
                    }
                }
                i += step;
            }
        }
        r += 1;
    }
    if !found { return f64::NAN; }
    let d = best.sqrt();
    if dz < 0.0 { -d } else { d }
}}

struct Tin { pts: *const f64, tri: *const u32, start: *const u32, items: *const u32, nx: f64, ny: f64, x0: f64, y0: f64, cell: f64 }   // 面 (TIN) の索引 (JS が作り tin_init で渡す)。pts = 頂点 (x y z)、tri = 三角形の頂点の番号、 start・items = 升ごとの、重なる三角形の番号の並び、nx・ny・x0・y0・cell = 升の数・原点・大きさ
static mut TIN: Tin = Tin { pts: std::ptr::null(), tri: std::ptr::null(), start: std::ptr::null(), items: std::ptr::null(), nx: 0.0, ny: 0.0, x0: 0.0, y0: 0.0, cell: 1.0 };

#[unsafe(no_mangle)]
pub unsafe extern "C" fn tin_init(pts: *const f64, tri: *const u32, start: *const u32, items: *const u32, nx: f64, ny: f64, x0: f64, y0: f64, cell: f64) { unsafe {   // 面の索引を受け取る
    TIN = Tin { pts, tri, start, items, nx, ny, x0, y0, cell };
}}

#[inline]
unsafe fn z_at(t: &Tin, x: f64, y: f64) -> f64 { unsafe {   // (x, y) での面の高さ。点の升に重なる三角形を順に見て、中にあれば重心座標で高さを補う。面の外は NaN
    let fi = (x - t.x0) / t.cell; let fj = (y - t.y0) / t.cell;
    if !(fi >= 0.0 && fj >= 0.0 && fi <= t.nx && fj <= t.ny) { return f64::NAN; }   // 数でない座標も面の外 (TypeScript の版と同じ結果)
    let c = ((t.ny - 1.0).min(fj.floor()) * t.nx + (t.nx - 1.0).min(fi.floor())) as usize;
    let p = t.pts;
    for k in *t.start.add(c)..*t.start.add(c + 1) {
        let tr = *t.items.add(k as usize) as usize;
        let a = *t.tri.add(tr * 3) as usize * 3; let b = *t.tri.add(tr * 3 + 1) as usize * 3; let d = *t.tri.add(tr * 3 + 2) as usize * 3;
        let (x1, y1, x2, y2, x3, y3) = (*p.add(a), *p.add(a + 1), *p.add(b), *p.add(b + 1), *p.add(d), *p.add(d + 1));
        let det = (y2 - y3) * (x1 - x3) + (x3 - x2) * (y1 - y3);   // 重心座標 (l1・l2・l3)。どれも 0 以上 (誤差 1e-9 まで) なら三角形の中
        if det == 0.0 { continue; }
        let l1 = ((y2 - y3) * (x - x3) + (x3 - x2) * (y - y3)) / det;
        let l2 = ((y3 - y1) * (x - x3) + (x1 - x3) * (y - y3)) / det;
        let l3 = 1.0 - l1 - l2;
        let e = -1e-9;
        if l1 >= e && l2 >= e && l3 >= e { return l1 * *p.add(a + 2) + l2 * *p.add(b + 2) + l3 * *p.add(d + 2); }
    }
    f64::NAN
}}

/// 【追加 0.11971】点ごとの差の計算 1 回分 (点の位置・回す順・結果の並びは JS が置き、終わるまで置いたままにする)
struct Run { pos: *const f32, out: *mut f32, order: *const u32, org: [f64; 3], max_dist: f64 }
static mut RUN: Run = Run { pos: std::ptr::null(), out: std::ptr::null_mut(), order: std::ptr::null(), org: [0.0; 3], max_dist: 0.0 };

/// 計算を始める。order (cell_order の並び) は無ければ 0
#[unsafe(no_mangle)]
pub unsafe extern "C" fn cmp_begin(pos: *const f32, out: *mut f32, order: *const u32, ox: f64, oy: f64, oz: f64, max_dist: f64) { unsafe {
    RUN = Run { pos, out, order, org: [ox, oy, oz], max_dist };
}}
/// i0 〜 i1 − 1 (order があればその位置) の点の差を結果の並びの点の番号の所に書く。相手の無い点は NO_DIFF。
/// kind 0 = 面との高さの差 (tin_init)・1 = 同じで点の x を北、y を東として面を引く・2 = 最も近い点との距離 (near_init)・3 = 升の高さ (滑らか) との差 (pts_cmp_hg_init)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn cmp_step(kind: u32, i0: usize, i1: usize) { unsafe {
    let r = &*(&raw const RUN);
    for q in i0..i1 {
        let i = if r.order.is_null() { q } else { *r.order.add(q) as usize };
        let p = r.pos.add(i * 3);
        let (x, y, z) = (*p as f64 + r.org[0], *p.add(1) as f64 + r.org[1], *p.add(2) as f64 + r.org[2]);
        let over = |h: f64| if h.is_finite() { (z - h) as f32 } else { NO_DIFF };   // 相手の高さとの差
        *r.out.add(i) = match kind {
            0 => over(z_at(&*(&raw const TIN), x, y)),
            1 => over(z_at(&*(&raw const TIN), y, x)),
            2 => { let d = nearest(&*(&raw const NEAR), x, y, z, r.max_dist); if d.is_finite() { d as f32 } else { NO_DIFF } }
            _ => over(crate::points::cmp::hg_zsmooth(x, y)),
        };
    }
}}

/// 点群の x・y と面の東・北の向きを見分けるための数え。xy は選んだ点の x・y。F64 = [そのままで面に入った点の数, x と y を入れ替えて入った数]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tin_flip(xy: *const f32, n: usize, ox: f64, oy: f64) { unsafe {
    let tin = &*(&raw const TIN);
    let (mut a, mut b) = (0u32, 0u32);
    for i in 0..n {
        let (x, y) = (*xy.add(i * 2) as f64 + ox, *xy.add(i * 2 + 1) as f64 + oy);
        a += z_at(tin, x, y).is_finite() as u32;
        b += z_at(tin, y, x).is_finite() as u32;
    }
    crate::OUT_F64 = vec![a as f64, b as f64];
}}

/// 1 点だけ (世界座標) の最も近い点との距離 (無ければ NaN)。試験と、1 点ずつ引く所に
#[unsafe(no_mangle)]
pub unsafe extern "C" fn near_one(x: f64, y: f64, z: f64, max_dist: f64) -> f64 { unsafe { nearest(&*(&raw const NEAR), x, y, z, max_dist) }}
/// 1 点だけの面の高さ (面の外は NaN)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tin_z(x: f64, y: f64) -> f64 { unsafe { z_at(&*(&raw const TIN), x, y) }}
