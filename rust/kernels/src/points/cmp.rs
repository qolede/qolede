// 【追加 0.11251】点群と面の比べの前処理 (src/app/formats/points/point-compare.ts の TinIndex の升分け・surfaceMesh・diffStats・cellOrder)。
// 0.11242 までの TypeScript は tests/unit/ref/point-compare-11251-ts.ts に凍結し、wasm-kernels-11251 が同じ結果かを比べる。
// 数の扱いは JS と同じにする: 範囲外の添字は NaN (undefined → NaN)、Math.min・Math.max は NaN を通す、floor の後の clamp は NaN のまま
// (NaN の升は何も数えない)、f32 の並びは f64 に広げて計算する。計算の順 (足す順・升の順) も TypeScript と同じ。
use crate::{bytes, set_result, OUT_F64};
use std::collections::HashMap;

#[inline]
fn jmax(a: f64, b: f64) -> f64 { if a.is_nan() || b.is_nan() { f64::NAN } else if a >= b { a } else { b } }   // Math.max
#[inline]
fn jmin(a: f64, b: f64) -> f64 { if a.is_nan() || b.is_nan() { f64::NAN } else if a <= b { a } else { b } }   // Math.min

#[inline]
unsafe fn f64s<'a>(p: *const f64, n: usize) -> &'a [f64] { unsafe { if n == 0 { &[] } else { std::slice::from_raw_parts(p, n) } }}   // ポインタ p から n 個の f64 の並び (n が 0 なら空)
#[inline]
unsafe fn u32s<'a>(p: *const u32, n: usize) -> &'a [u32] { unsafe { if n == 0 { &[] } else { std::slice::from_raw_parts(p, n) } }}   // ポインタ p から n 個の u32 の並び (n が 0 なら空)
#[inline]
unsafe fn f32s<'a>(p: *const f32, n: usize) -> &'a [f32] { unsafe { if n == 0 { &[] } else { std::slice::from_raw_parts(p, n) } }}   // ポインタ p から n 個の f32 の並び (n が 0 なら空)

fn push_u32s(out: &mut Vec<u8>, a: &[u32]) { for v in a { out.extend_from_slice(&v.to_le_bytes()); } }   // u32 の並びをリトルエンディアンのバイト列にして足す

/// TinIndex の升分け。pts は (x, y, z) の並び (np 個の f64)、tri は三角形の点の番号の並び (nt 個の u32)。
/// F64 = [x0, y0, cell, nx, ny, startの数, itemsの数]、RESULT = start (u32) に続けて items (u32)。0 = 出来た、1 = 升が多すぎる
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tin_build(pts: *const f64, np: usize, tri: *const u32, nt: usize, max_cells: f64) -> i32 { unsafe {
    let (pts, tri) = (f64s(pts, np), u32s(tri, nt));
    let g = |i: u32, o: usize| -> f64 { let k = i as u64 * 3 + o as u64; if k < pts.len() as u64 { pts[k as usize] } else { f64::NAN } };
    let (mut x0, mut y0, mut x1, mut y1) = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
    for &i in tri {
        let (x, y) = (g(i, 0), g(i, 1));
        if x < x0 { x0 = x; } if x > x1 { x1 = x; } if y < y0 { y0 = y; } if y > y1 { y1 = y; }
    }
    if !(x1 >= x0) { x0 = 0.0; y0 = 0.0; x1 = 1.0; y1 = 1.0; }
    let w = jmax(x1 - x0, 1e-9);
    let h = jmax(y1 - y0, 1e-9);
    let ntf = nt as f64 / 3.0;
    let cells = jmax(1.0, jmin(max_cells, ntf));
    let mut cell = jmax((w * h / cells).sqrt(), 1e-6);
    let across = |c: f64| (jmax(1.0, (w / c).ceil()), jmax(1.0, (h / c).ceil()));
    let (mut nx, mut ny) = across(cell);
    // 点がほぼ一直線に並ぶと、升が細くなって数千万個になる (数百 MB)。長い方の辺を cells に割る大きさに広げる
    let n = nx * ny;
    if n > 16e6 && n > 4.0 * cells + 1024.0 && n <= 2147483647.0 { cell = jmax(w, h) / cells; (nx, ny) = across(cell); }   // 2^31 を超える時は今までどおり誤り
    let ncf = nx * ny;
    if ncf.is_nan() {   // 範囲が無限大などで升の数が数にならないときは、JS では長さ 0 の表になる (升は何も数えない)
        OUT_F64 = vec![x0, y0, cell, nx, ny, 0.0, 0.0];
        set_result(Vec::new());
        return 0;
    }
    if !(ncf <= 2147483647.0) { return 1; }
    let (nxu, nyu) = (nx as usize, ny as usize);
    let nc = nxu * nyu;
    let cx = |x: f64| -> f64 { jmax(0.0, jmin(nx - 1.0, ((x - x0) / cell).floor())) };
    let cy = |y: f64| -> f64 { jmax(0.0, jmin(ny - 1.0, ((y - y0) / cell).floor())) };
    // 三角形ごとの升の範囲 (NaN なら無し)。数えるときと入れるときで同じ
    let ntri = ntf.ceil() as usize;
    let rng = |t: usize| -> Option<(usize, usize, usize, usize)> {
        let at = |k: usize| -> u32 { if k < tri.len() { tri[k] } else { u32::MAX } };
        let (a, b, c) = (at(t * 3), at(t * 3 + 1), at(t * 3 + 2));
        let gv = |i: u32, o: usize| -> f64 { if i == u32::MAX { f64::NAN } else { g(i, o) } };
        let (xa, ya, xb, yb, xc, yc) = (gv(a, 0), gv(a, 1), gv(b, 0), gv(b, 1), gv(c, 0), gv(c, 1));
        let i0 = cx(jmin(jmin(xa, xb), xc)); let i1 = cx(jmax(jmax(xa, xb), xc));
        let j0 = cy(jmin(jmin(ya, yb), yc)); let j1 = cy(jmax(jmax(ya, yb), yc));
        if i0.is_nan() || i1.is_nan() || j0.is_nan() || j1.is_nan() || i0 > i1 || j0 > j1 { return None; }
        Some((i0 as usize, i1 as usize, j0 as usize, j1 as usize))
    };
    let mut cnt = vec![0u32; nc + 1];
    for t in 0..ntri { if let Some((i0, i1, j0, j1)) = rng(t) { for j in j0..=j1 { for i in i0..=i1 { cnt[j * nxu + i + 1] += 1; } } } }
    for c in 0..nc { cnt[c + 1] += cnt[c]; }
    let mut items = vec![0u32; cnt[nc] as usize];
    let mut fill: Vec<u32> = cnt[..nc].to_vec();
    for t in 0..ntri { if let Some((i0, i1, j0, j1)) = rng(t) { for j in j0..=j1 { for i in i0..=i1 { let c = j * nxu + i; items[fill[c] as usize] = t as u32; fill[c] += 1; } } } }
    OUT_F64 = vec![x0, y0, cell, nx, ny, cnt.len() as f64, items.len() as f64];
    let mut out = Vec::with_capacity((cnt.len() + items.len()) * 4);
    push_u32s(&mut out, &cnt);
    push_u32s(&mut out, &items);
    set_result(out);
    0
}}

/// surfaceMesh: 面の点を点群と同じ「原点からの差」の座標 (f32) にし、高さのある三角形だけ残す。
/// F64 = [残した番号の数 m]、RESULT = v (f32 × np) に続けて 番号 (u32 × m)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn surface_mesh(pts: *const f64, np: usize, tri: *const u32, nt: usize, o0: f64, o1: f64, o2: f64, flip: i32) { unsafe {
    let (pts, tri) = (f64s(pts, np), u32s(tri, nt));
    let nf = np as f64 / 3.0;   // JS は pts.length / 3 (割り切れないときは小数。端数の点も回すが、書く所は Float32Array の外なら捨てられる)
    let mut v = vec![0f32; np];
    let get = |i: usize| -> f64 { if i < pts.len() { pts[i] } else { f64::NAN } };
    for k in 0..(nf.ceil() as usize) {
        let (e, no) = (get(k * 3), get(k * 3 + 1));
        if k * 3 < np { v[k * 3] = ((if flip != 0 { no } else { e }) - o0) as f32; }
        if k * 3 + 1 < np { v[k * 3 + 1] = ((if flip != 0 { e } else { no }) - o1) as f32; }
        if k * 3 + 2 < np { v[k * 3 + 2] = (get(k * 3 + 2) - o2) as f32; }
    }
    let fin = |a: usize| -> bool { let i = a * 3 + 2; i < np && v[i].is_finite() };
    let mut ix: Vec<u32> = Vec::with_capacity(tri.len());
    let mut t = 0usize;
    while t + 2 < tri.len() {
        let (a, b, c) = (tri[t] as usize, tri[t + 1] as usize, tri[t + 2] as usize);
        if !((a as f64) >= nf || (b as f64) >= nf || (c as f64) >= nf) && fin(a) && fin(b) && fin(c) { ix.push(a as u32); ix.push(b as u32); ix.push(c as u32); }
        t += 3;
    }
    OUT_F64 = vec![ix.len() as f64];
    let mut out = Vec::with_capacity(v.len() * 4 + ix.len() * 4);
    for x in &v { out.extend_from_slice(&x.to_le_bytes()); }
    push_u32s(&mut out, &ix);
    set_result(out);
}}

/// diffStats。diff は f32 の差 (n 個)、pos は f32 の点 (x y z、null なら升の集計をしない)、shown は 1 バイトずつの見せる印 (null なら全部)。
/// F64 = [数 cnt, 外 out, 平均, 標準偏差, 最小, 最大, 内 win, 升の集計の有無, 升の数, 升の内, 升の平均の平均, 升の最大, 升の最小, ヒストグラム 40 個]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn diff_stats(diff: *const f32, n: usize, tol: f64, cell: f64, pos: *const f32, shown: *const u8) { unsafe {
    let diff = f32s(diff, n);
    let sh: Option<&[u8]> = if shown.is_null() { None } else { Some(bytes(shown, n)) };
    let pos: Option<&[f32]> = if pos.is_null() { None } else { Some(f32s(pos, n * 3)) };
    const B: usize = 40;
    let (mut cnt, mut out, mut s, mut s2, mut mn, mut mx, mut win) = (0f64, 0f64, 0f64, 0f64, f64::INFINITY, f64::NEG_INFINITY, 0f64);
    let mut hb = [0u32; B];
    let (lo, hi) = (-2.0 * tol, 2.0 * tol);
    let skip = |i: usize| -> bool { match sh { Some(m) => m[i] == 0, None => false } };
    for i in 0..n {
        if skip(i) { continue; }
        let d = diff[i] as f64;
        if d > 1e37 { out += 1.0; continue; }
        cnt += 1.0; s += d; s2 += d * d;
        if d < mn { mn = d; } if d > mx { mx = d; }
        if d.abs() <= tol { win += 1.0; }
        let mut b = ((d - lo) / (hi - lo) * B as f64).floor();
        if b < 0.0 { b = 0.0; } else if b >= B as f64 { b = (B - 1) as f64; }
        if !b.is_nan() { hb[b as usize] += 1; }
    }
    let mean = if cnt != 0.0 { s / cnt } else { f64::NAN };
    let sd = if cnt != 0.0 { jmax(0.0, s2 / cnt - mean * mean).sqrt() } else { f64::NAN };
    let mut res = vec![cnt, out, mean, sd, if cnt != 0.0 { mn } else { f64::NAN }, if cnt != 0.0 { mx } else { f64::NAN }, win, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0];
    if cell > 0.0 && cnt != 0.0
        && let Some(pos) = pos {
            // 升ごとの差の和と数。JS の Map と同じく、初めて出た順に並べる (平均の平均を足す順が同じになるように)
            let mut idx: HashMap<u64, usize> = HashMap::new();
            let mut sums: Vec<(f64, f64)> = Vec::new();
            for i in 0..n {
                if skip(i) { continue; }
                let d = diff[i] as f64;
                if d > 1e37 { continue; }
                let key = (pos[i * 3] as f64 / cell).floor() * 67108864.0 + (pos[i * 3 + 1] as f64 / cell).floor();
                let kb = if key.is_nan() { f64::NAN.to_bits() } else if key == 0.0 { 0f64.to_bits() } else { key.to_bits() };
                match idx.get(&kb) { Some(&p) => { sums[p].0 += d; sums[p].1 += 1.0; } None => { idx.insert(kb, sums.len()); sums.push((d, 1.0)); } }
            }
            let (mut cw, mut cs, mut cmx, mut cmn) = (0f64, 0f64, f64::NEG_INFINITY, f64::INFINITY);
            for &(d, c) in &sums { let m = d / c; cs += m; if m.abs() <= tol { cw += 1.0; } if m > cmx { cmx = m; } if m < cmn { cmn = m; } }
            let sn = sums.len() as f64;
            res[7] = 1.0; res[8] = sn; res[9] = cw; res[10] = if sn != 0.0 { cs / sn } else { f64::NAN }; res[11] = cmx; res[12] = cmn;
        }
    for k in 0..B { res.push(hb[k] as f64); }
    OUT_F64 = res;
}}

/// cellOrder: 点を平面の升の順に回すための点の番号の並び (u32 × n、RESULT)。swap なら x と y を入れ替えて升を決める
#[unsafe(no_mangle)]
pub unsafe extern "C" fn cell_order(pos: *const f32, n: usize, cell: f64, swap: i32, max_cells: f64) { unsafe {
    let pos = f32s(pos, n * 3);
    let (ax, ay) = if swap != 0 { (1usize, 0usize) } else { (0usize, 1usize) };
    let (mut x0, mut y0, mut x1, mut y1) = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
    for i in 0..n {
        let (x, y) = (pos[i * 3 + ax] as f64, pos[i * 3 + ay] as f64);
        if x < x0 { x0 = x; } if x > x1 { x1 = x; } if y < y0 { y0 = y; } if y > y1 { y1 = y; }
    }
    let mut ord: Vec<u32> = vec![0; n];
    if !(x1 >= x0 && y1 >= y0) || !(cell > 0.0) || !(x1 - x0).is_finite() || !(y1 - y0).is_finite() {
        for i in 0..n { ord[i] = i as u32; }
        let mut out = Vec::with_capacity(n * 4); push_u32s(&mut out, &ord); set_result(out); return;
    }
    let mut c = cell;
    let (mut nx, mut ny);
    loop {
        nx = ((x1 - x0) / c).floor() + 1.0; ny = ((y1 - y0) / c).floor() + 1.0;
        if nx * ny <= max_cells { break; }
        c *= 2.0;
    }
    let (nxu, nyu) = (nx as usize, ny as usize);
    let mut cnt = vec![0u32; nxu * nyu + 1];
    let mut at = vec![0u32; n];
    for i in 0..n {
        let (x, y) = (pos[i * 3 + ax] as f64, pos[i * 3 + ay] as f64);
        let (gi, gj) = (((x - x0) / c).floor(), ((y - y0) / c).floor());
        let k = if gi >= 0.0 && gi < nx && gj >= 0.0 && gj < ny { gj as usize * nxu + gi as usize } else { 0 };
        at[i] = k as u32; cnt[k + 1] += 1;
    }
    for k in 0..nxu * nyu { cnt[k + 1] += cnt[k]; }
    for i in 0..n { let k = at[i] as usize; ord[cnt[k] as usize] = i as u32; cnt[k] += 1; }
    let mut out = Vec::with_capacity(n * 4); push_u32s(&mut out, &ord); set_result(out);
}}

// ---- 【追加 0.11252】点群どうしの比べ (HeightGrid・NearIndex・土量)。src/app/formats/points/point-compare.ts の同名の所を移した。
//      0.11251 までの TypeScript は tests/unit/ref/point-compare-11252-ts.ts に凍結 ----

/// 点の範囲 (shown の印が 0 の点・数でない座標は入れない)。(x0, y0, x1, y1)
fn xy_range(pos: &[f32], n: usize, mask: Option<&[u8]>) -> (f64, f64, f64, f64) {
    let (mut x0, mut y0, mut x1, mut y1) = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
    for i in 0..n {
        if let Some(m) = mask && m[i] == 0 { continue; }
        let (x, y) = (pos[i * 3] as f64, pos[i * 3 + 1] as f64);
        if x < x0 { x0 = x; } if x > x1 { x1 = x; } if y < y0 { y0 = y; } if y > y1 { y1 = y; }
    }
    (x0, y0, x1, y1)
}
/// 升の数が max_cells に収まるまで、cell を 2 倍にする。(i0, j0, nx, ny, cell)。収まらないまま 2000 回なら None (JS は終わらなかった所)
fn fit_cells(x0: f64, y0: f64, x1: f64, y1: f64, org: [f64; 2], mut cell: f64, max_cells: f64) -> Option<(f64, f64, f64, f64, f64)> {
    for _ in 0..2000 {
        let i0 = ((x0 + org[0]) / cell).floor(); let j0 = ((y0 + org[1]) / cell).floor();
        let nx = ((x1 + org[0]) / cell).floor() - i0 + 1.0; let ny = ((y1 + org[1]) / cell).floor() - j0 + 1.0;
        if nx * ny <= max_cells { return Some((i0, j0, nx, ny, cell)); }
        cell *= 2.0;
    }
    None
}
#[inline]
fn cell_at(x: f64, y: f64, org: [f64; 2], cell: f64, i0: f64, j0: f64, nx: f64) -> f64 { (((y + org[1]) / cell).floor() - j0) * nx + ((x + org[0]) / cell).floor() - i0 }   // 点 (x, y) が入る格子の番号 (原点 org・升の大きさ cell・始め i0,j0・横の数 nx)

/// HeightGrid の升分け (点群を平面の升に分けた高さの平均)。
/// F64 = [有る (0 なら空: 升が 0)、i0, j0, nx, ny, cell]、RESULT = 升ごとの和 (f64 × 升の数) に続けて 数 (u32 × 升の数)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn pts_cmp_hg_build(pos: *const f32, n: usize, o0: f64, o1: f64, o2: f64, cell: f64, shown: *const u8, max_cells: f64) { unsafe {
    let pos = f32s(pos, n * 3);
    let mask: Option<&[u8]> = if shown.is_null() { None } else { Some(bytes(shown, n)) };
    let (x0, y0, x1, y1) = xy_range(pos, n, mask);
    let empty = || { OUT_F64 = vec![0.0, 0.0, 0.0, 0.0, 0.0, cell]; set_result(Vec::new()); };
    if !(x1 >= x0) || !(x1 - x0).is_finite() || !(y1 - y0).is_finite() || !(cell > 0.0 && cell.is_finite()) { empty(); return; }
    let Some((i0, j0, nx, ny, cell)) = fit_cells(x0, y0, x1, y1, [o0, o1], cell, max_cells) else { empty(); return; };
    if !(nx >= 0.0 && ny >= 0.0 && nx * ny <= 2147483647.0) { empty(); return; }
    let nc = nx as usize * ny as usize;
    let mut sum = vec![0f64; nc];
    let mut cnt = vec![0u32; nc];
    for i in 0..n {
        if let Some(m) = mask && m[i] == 0 { continue; }
        let x = pos[i * 3] as f64 + o0; let y = pos[i * 3 + 1] as f64 + o1;
        let gi = (x / cell).floor() - i0; let gj = (y / cell).floor() - j0;
        if gi.is_nan() || gj.is_nan() || gi < 0.0 || gj < 0.0 || gi >= nx || gj >= ny { continue; }
        let c = gj as usize * nx as usize + gi as usize;
        sum[c] += pos[i * 3 + 2] as f64 + o2; cnt[c] += 1;
    }
    OUT_F64 = vec![1.0, i0, j0, nx, ny, cell];
    let mut out = Vec::with_capacity(nc * 12);
    for v in &sum { out.extend_from_slice(&v.to_le_bytes()); }
    push_u32s(&mut out, &cnt);
    set_result(out);
}}

struct Hg { sum: *const f64, cnt: *const u32, i0: f64, j0: f64, nx: f64, ny: f64, cell: f64 }   // 高さの格子 (升ごとの高さの和と点の数・原点・升の数と大きさ)
static mut HG: Hg = Hg { sum: std::ptr::null(), cnt: std::ptr::null(), i0: 0.0, j0: 0.0, nx: 0.0, ny: 0.0, cell: 1.0 };

/// 升の表 (HeightGrid の sum・cnt) を受け取る (ポインターはこの部品のメモリーの中)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn pts_cmp_hg_init(sum: *const f64, cnt: *const u32, nx: f64, ny: f64, i0: f64, j0: f64, cell: f64) { unsafe {
    HG = Hg { sum, cnt, i0, j0, nx, ny, cell };
}}
#[inline]
unsafe fn hg_avg(c: usize) -> Option<f64> { unsafe { let g = &*(&raw const HG); let k = *g.cnt.add(c); if k != 0 { Some(*g.sum.add(c) / k as f64) } else { None } }}   // 升 c の高さの平均 (点が無ければ None)
/// 升の高さの平均 (点が無ければ NaN)
unsafe fn hg_zat(x: f64, y: f64) -> f64 { unsafe {
    let g = &*(&raw const HG);
    let i = (x / g.cell).floor() - g.i0; let j = (y / g.cell).floor() - g.j0;
    if !(i >= 0.0 && j >= 0.0 && i < g.nx && j < g.ny) { return f64::NAN; }   // 範囲の外・数でない
    hg_avg((j * g.nx + i) as usize).unwrap_or(f64::NAN)
}}
/// 升に点が無ければ、周りの 8 升の平均
unsafe fn hg_znear(x: f64, y: f64) -> f64 { unsafe {
    let z = hg_zat(x, y);
    if z.is_finite() { return z; }
    let g = &*(&raw const HG);
    let i = (x / g.cell).floor() - g.i0; let j = (y / g.cell).floor() - g.j0;
    if !(i.is_finite() && j.is_finite()) { return f64::NAN; }   // JS は無限大の升の周りを数え続けて終わらなかった
    let (mut s, mut k) = (0f64, 0f64);
    let mut b = j - 1.0;
    while b <= j + 1.0 {
        let mut a = i - 1.0;
        while a <= i + 1.0 {
            if !(a < 0.0 || b < 0.0 || a >= g.nx || b >= g.ny) && let Some(v) = hg_avg((b * g.nx + a) as usize) { s += v; k += 1.0; }
            a += 1.0;
        }
        b += 1.0;
    }
    if k != 0.0 { s / k } else { f64::NAN }
}}
/// 升の中心の高さを 4 つ使って滑らかに (双一次) 引く。4 つ揃わなければ znear
pub(crate) unsafe fn hg_zsmooth(x: f64, y: f64) -> f64 { unsafe {
    let g = &*(&raw const HG);
    let fx = x / g.cell - g.i0 - 0.5; let fy = y / g.cell - g.j0 - 0.5;
    let i = fx.floor(); let j = fy.floor(); let t = fx - i; let u = fy - j;
    if i >= 0.0 && j >= 0.0 && i + 1.0 < g.nx && j + 1.0 < g.ny {
        let c = (j * g.nx + i) as usize; let w = g.nx as usize;
        if let (Some(a), Some(b), Some(d), Some(e)) = (hg_avg(c), hg_avg(c + 1), hg_avg(c + w), hg_avg(c + w + 1)) {
            return (a * (1.0 - t) + b * t) * (1.0 - u) + (d * (1.0 - t) + e * t) * u;
        }
    }
    hg_znear(x, y)
}}
/// 1 点の高さ。mode 0 = 升の平均・1 = 周りも使う・2 = 滑らか
#[unsafe(no_mangle)]
pub unsafe extern "C" fn pts_cmp_hg_z(x: f64, y: f64, mode: i32) -> f64 { unsafe { match mode { 0 => hg_zat(x, y), 1 => hg_znear(x, y), _ => hg_zsmooth(x, y) } }}
/// volumeBetween: 点ごとの差を平面の升ごとに平均し、盛土・切土の量。F64 = [cell, 升の数, 面積, 盛土, 切土, 盛土の面積, 切土の面積]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn volume_between(pos: *const f32, n: usize, o0: f64, o1: f64, cell: f64, shown: *const u8, diff: *const f32, max_cells: f64) { unsafe {
    let (pos, diff) = (f32s(pos, n * 3), f32s(diff, n));
    let sh: Option<&[u8]> = if shown.is_null() { None } else { Some(bytes(shown, n)) };
    let used = |i: usize| -> bool { !(diff[i] as f64 > 1e37) && match sh { Some(m) => m[i] != 0, None => true } };
    let (mut x0, mut y0, mut x1, mut y1) = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
    for i in 0..n {
        if !used(i) { continue; }
        let (x, y) = (pos[i * 3] as f64, pos[i * 3 + 1] as f64);
        if x < x0 { x0 = x; } if x > x1 { x1 = x; } if y < y0 { y0 = y; } if y > y1 { y1 = y; }
    }
    let empty = |c: f64| { OUT_F64 = vec![c, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0]; };
    if !(x1 >= x0) || !(x1 - x0).is_finite() || !(y1 - y0).is_finite() || !(cell > 0.0 && cell.is_finite()) { empty(cell); return; }
    let Some((i0, j0, nx, ny, cell)) = fit_cells(x0, y0, x1, y1, [o0, o1], cell, max_cells) else { empty(cell); return; };
    if !(nx >= 0.0 && ny >= 0.0 && nx * ny <= 2147483647.0) { empty(cell); return; }
    let nc = nx as usize * ny as usize;
    let mut sum = vec![0f64; nc];
    let mut cnt = vec![0u32; nc];
    for i in 0..n {
        if !used(i) { continue; }
        let c = cell_at(pos[i * 3] as f64, pos[i * 3 + 1] as f64, [o0, o1], cell, i0, j0, nx);
        if !(c >= 0.0 && c < nc as f64) { continue; }
        sum[c as usize] += diff[i] as f64; cnt[c as usize] += 1;
    }
    let a = cell * cell;
    let (mut cells, mut fill, mut cut, mut fa, mut ca) = (0f64, 0f64, 0f64, 0f64, 0f64);
    for c in 0..nc {
        if cnt[c] == 0 { continue; }
        let d = sum[c] / cnt[c] as f64;
        cells += 1.0;
        if d > 0.0 { fill += d * a; fa += a; } else if d < 0.0 { cut -= d * a; ca += a; }
    }
    OUT_F64 = vec![cell, cells, cells * a, fill, cut, fa, ca];
}}

/// emptyDistance: 升ごとの、点のある一番近い升までの距離 (縦横斜めの大きい方。255 で頭打ち)。start は升の数 + 1 個
fn empty_dist(start: &[u32], nx: usize, ny: usize) -> Vec<u8> {
    let mut d = vec![0u8; nx * ny];
    for k in 0..nx * ny { d[k] = if start[k + 1] > start[k] { 0 } else { 255 }; }
    let add = |v: u8| -> u8 { v.saturating_add(1) };   // Uint8Array に 256 を入れると 0 になるが、255 + 1 は min で 255 に抑えられるので同じ
    for j in 0..ny { for i in 0..nx {
        let k = j * nx + i; let mut v = d[k]; if v == 0 { continue; }
        if i > 0 { v = v.min(add(d[k - 1])); }
        if j > 0 { v = v.min(add(d[k - nx])); if i > 0 { v = v.min(add(d[k - nx - 1])); } if i < nx - 1 { v = v.min(add(d[k - nx + 1])); } }
        d[k] = v;
    } }
    for j in (0..ny).rev() { for i in (0..nx).rev() {
        let k = j * nx + i; let mut v = d[k]; if v == 0 { continue; }
        if i < nx - 1 { v = v.min(add(d[k + 1])); }
        if j < ny - 1 { v = v.min(add(d[k + nx])); if i < nx - 1 { v = v.min(add(d[k + nx + 1])); } if i > 0 { v = v.min(add(d[k + nx - 1])); } }
        d[k] = v;
    } }
    d
}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn empty_distance(start: *const u32, nx: usize, ny: usize) { unsafe {   // empty_dist の答えを結果に入れる
    let s = u32s(start, nx * ny + 1);
    set_result(empty_dist(s, nx, ny));
}}

/// NearIndex の升分け。F64 = [有る、i0, j0, nx, ny, cell, 点の数 m]、RESULT = start (u32 × 升の数 + 1)・items (u32 × m)・xyz (f32 × 3m)・empty (u8 × 升の数)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn near_build(pos: *const f32, n: usize, o0: f64, o1: f64, cell: f64, shown: *const u8, max_cells: f64) { unsafe {
    let pos = f32s(pos, n * 3);
    let mask: Option<&[u8]> = if shown.is_null() { None } else { Some(bytes(shown, n)) };
    let (x0, y0, x1, y1) = xy_range(pos, n, mask);
    let none = || { OUT_F64 = vec![0.0, 0.0, 0.0, 0.0, 0.0, cell, 0.0]; set_result(vec![0, 0, 0, 0]); };
    if !(x1 >= x0) || !(x1 - x0).is_finite() || !(y1 - y0).is_finite() || !(cell > 0.0 && cell.is_finite()) { none(); return; }
    let Some((i0, j0, nx, ny, cell)) = fit_cells(x0, y0, x1, y1, [o0, o1], cell, max_cells) else { none(); return; };
    if !(nx >= 1.0 && ny >= 1.0 && nx * ny <= 2147483647.0) { none(); return; }
    let nc = nx as usize * ny as usize;
    let mut cnt = vec![0u32; nc + 1];
    let mut at = vec![-1i64; n];
    for i in 0..n {
        if let Some(m) = mask && m[i] == 0 { continue; }
        let c = cell_at(pos[i * 3] as f64, pos[i * 3 + 1] as f64, [o0, o1], cell, i0, j0, nx);
        if !(c >= 0.0 && c < nc as f64) { continue; }
        at[i] = c as i64; cnt[c as usize + 1] += 1;
    }
    for c in 0..nc { cnt[c + 1] += cnt[c]; }
    let m = cnt[nc] as usize;
    let mut items = vec![0u32; m];
    let mut fill: Vec<u32> = cnt[..nc].to_vec();
    for i in 0..n { if at[i] >= 0 { let c = at[i] as usize; items[fill[c] as usize] = i as u32; fill[c] += 1; } }
    let mut xyz = vec![0f32; m * 3];
    for q in 0..m { let t = items[q] as usize * 3; xyz[q * 3] = pos[t]; xyz[q * 3 + 1] = pos[t + 1]; xyz[q * 3 + 2] = pos[t + 2]; }
    let empty = empty_dist(&cnt, nx as usize, ny as usize);
    OUT_F64 = vec![1.0, i0, j0, nx, ny, cell, m as f64];
    let mut out = Vec::with_capacity(cnt.len() * 4 + m * 16 + nc);
    push_u32s(&mut out, &cnt); push_u32s(&mut out, &items);
    for v in &xyz { out.extend_from_slice(&v.to_le_bytes()); }
    out.extend_from_slice(&empty);
    set_result(out);
}}
