// 【追加 0.12401】点群と面の比べの前処理 (src/app/formats/points/point-compare.ts の TinIndex の升分け・surfaceMesh・diffStats・cellOrder)。
// 0.12301 までの TypeScript は tests/unit/ref/point-compare-12401-ts.ts に凍結し、wasm-kernels-12401 が同じ結果かを比べる。
// 数の扱いは JS と同じにする: 範囲外の添字は NaN (undefined → NaN)、Math.min・Math.max は NaN を通す、floor の後の clamp は NaN のまま
// (NaN の升は何も数えない)、f32 の並びは f64 に広げて計算する。計算の順 (足す順・升の順) も TypeScript と同じ。
use crate::{bytes, set_result, OUT_F64};
use std::collections::HashMap;

#[inline]
fn jmax(a: f64, b: f64) -> f64 { if a.is_nan() || b.is_nan() { f64::NAN } else if a >= b { a } else { b } }   // Math.max
#[inline]
fn jmin(a: f64, b: f64) -> f64 { if a.is_nan() || b.is_nan() { f64::NAN } else if a <= b { a } else { b } }   // Math.min

#[inline]
unsafe fn f64s<'a>(p: *const f64, n: usize) -> &'a [f64] { if n == 0 { &[] } else { std::slice::from_raw_parts(p, n) } }
#[inline]
unsafe fn u32s<'a>(p: *const u32, n: usize) -> &'a [u32] { if n == 0 { &[] } else { std::slice::from_raw_parts(p, n) } }
#[inline]
unsafe fn f32s<'a>(p: *const f32, n: usize) -> &'a [f32] { if n == 0 { &[] } else { std::slice::from_raw_parts(p, n) } }

fn push_u32s(out: &mut Vec<u8>, a: &[u32]) { for v in a { out.extend_from_slice(&v.to_le_bytes()); } }

/// TinIndex の升分け。pts は (x, y, z) の並び (np 個の f64)、tri は三角形の点の番号の並び (nt 個の u32)。
/// F64 = [x0, y0, cell, nx, ny, startの数, itemsの数]、RESULT = start (u32) に続けて items (u32)。0 = 出来た、1 = 升が多すぎる
#[no_mangle]
pub unsafe extern "C" fn tin_build(pts: *const f64, np: usize, tri: *const u32, nt: usize, max_cells: f64) -> i32 {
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
    let cell = jmax((w * h / cells).sqrt(), 1e-6);
    let nx = jmax(1.0, (w / cell).ceil());
    let ny = jmax(1.0, (h / cell).ceil());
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
}

/// surfaceMesh: 面の点を点群と同じ「原点からの差」の座標 (f32) にし、高さのある三角形だけ残す。
/// F64 = [残した番号の数 m]、RESULT = v (f32 × np) に続けて 番号 (u32 × m)
#[no_mangle]
pub unsafe extern "C" fn surface_mesh(pts: *const f64, np: usize, tri: *const u32, nt: usize, o0: f64, o1: f64, o2: f64, flip: i32) {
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
}

/// diffStats。diff は f32 の差 (n 個)、pos は f32 の点 (x y z、null なら升の集計をしない)、shown は 1 バイトずつの見せる印 (null なら全部)。
/// F64 = [数 cnt, 外 out, 平均, 標準偏差, 最小, 最大, 内 win, 升の集計の有無, 升の数, 升の内, 升の平均の平均, 升の最大, 升の最小, ヒストグラム 40 個]
#[no_mangle]
pub unsafe extern "C" fn diff_stats(diff: *const f32, n: usize, tol: f64, cell: f64, pos: *const f32, shown: *const u8) {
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
    if cell > 0.0 && cnt != 0.0 {
        if let Some(pos) = pos {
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
    }
    for k in 0..B { res.push(hb[k] as f64); }
    OUT_F64 = res;
}

/// cellOrder: 点を平面の升の順に回すための点の番号の並び (u32 × n、RESULT)。swap なら x と y を入れ替えて升を決める
#[no_mangle]
pub unsafe extern "C" fn cell_order(pos: *const f32, n: usize, cell: f64, swap: i32, max_cells: f64) {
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
}
