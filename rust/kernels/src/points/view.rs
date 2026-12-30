// 【追加 0.9811】点群の画面の操作の芯: 描いている点の選び (隠した分類・範囲の外・切り出し)・断面の帯・格子 (平均・最低・最高と 1 升の穴埋め)・
// 多角形の切り出し・クリックで選ぶ点・数え・LAS 1.2 と CSV・ASCII グリッドの書き出し。
// src/app/formats/points/point-view.ts の shownTest・pickAt・countKept・applyCrop、point-profile.ts の extractBand・bandCsv、
// point-crop.ts の polygonMask・lasBytes・pointsCsv、point-grid.ts の cloudToGrid・gridAsc (0.1071〜0.9810) をそのまま写した。
// 移す前の TypeScript は tests/unit/ref/point-ops-ts.ts に凍結し、試験 wasm-kernels-9811 が比べる。画面・文字の見出し・日本語の文は TypeScript。
// 点は JS の PointSet と同じ「原点からの差」の f32。結果は U8 (印・バイト)・F32・U32・ST (数) に置き、JS は pts_view_ptr・pts_view_len で写す。

use crate::base::jsnum::js_round;
use crate::base::jsutil::{js_num_push, js_to_fixed_push};

static mut U8: Vec<u8> = Vec::new();
static mut F32A: Vec<f32> = Vec::new();
static mut F32B: Vec<f32> = Vec::new();
static mut F32C: Vec<f32> = Vec::new();
static mut U32: Vec<u32> = Vec::new();
static mut ST: [f64; 16] = [0.0; 16];
#[allow(static_mut_refs)]
fn u8o() -> &'static mut Vec<u8> { unsafe { &mut U8 } }   // バイトの出力の置き場
/// 文字の書き出し: U8 の場所を String として借りる (数の文字は jsutil の 1 か所)
fn text_begin() -> String { let mut s = unsafe { String::from_utf8_unchecked(std::mem::take(u8o())) }; s.clear(); s }
fn text_end(s: String) -> usize { let n = s.len(); *u8o() = s.into_bytes(); n }   // 文字列 s を結果のバイト列に入れ、その長さを返す
#[allow(static_mut_refs)]
fn st() -> &'static mut [f64; 16] { unsafe { &mut ST } }   // 統計の値 16 個の置き場

unsafe fn sl<'a, T>(p: *const T, n: usize) -> Option<&'a [T]> { unsafe { if p.is_null() { None } else { Some(std::slice::from_raw_parts(p, n)) } }}   // ポインタ p から n 個の並びを返す (null なら None)

/// 結果の並び (0 U8・1 F32A・2 F32B・3 F32C・4 U32) の位置と長さ
#[unsafe(no_mangle)]
#[allow(static_mut_refs)]
pub unsafe extern "C" fn pts_view_ptr(k: u32) -> usize { unsafe {
    match k { 0 => U8.as_ptr() as usize, 1 => F32A.as_ptr() as usize, 2 => F32B.as_ptr() as usize, 3 => F32C.as_ptr() as usize, _ => U32.as_ptr() as usize }
}}
#[unsafe(no_mangle)]
#[allow(static_mut_refs)]
pub unsafe extern "C" fn pts_view_len(k: u32) -> usize { unsafe {   // 種類 k の出力の並びの長さ
    match k { 0 => U8.len(), 1 => F32A.len(), 2 => F32B.len(), 3 => F32C.len(), _ => U32.len() }
}}
#[unsafe(no_mangle)]
pub extern "C" fn pts_view_stat(k: usize) -> f64 { st()[k.min(15)] }   // 統計の値 k 番目 (15 を超えたら 15 番目)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn pts_view_free() { unsafe { U8 = Vec::new(); F32A = Vec::new(); F32B = Vec::new(); F32C = Vec::new(); U32 = Vec::new(); }}   // 出力の並びをすべて解放する

/// 描いている点の印 (1 描く・0 描かない)。keep は切り出しで残す点 (0 で外す)、hid は隠した分類の 256 ビット (any = 隠した分類があるか)、
/// c0 は分類の無い点群で分類 0 を隠したか。by_range なら高さ (height) か強度の値が lo〜hi の外の点を隠す
#[unsafe(no_mangle)]
pub unsafe extern "C" fn pts_view_shown(n: usize, pos: *const f32, keep: *const u8, cls: *const u8, hid: *const u32, any: u32, c0: u32,
                                  by_range: u32, lo: f64, hi: f64, height: u32, oz: f64, inten: *const f32) -> usize { unsafe {
    let pos: &[f32] = if pos.is_null() { &[] } else { std::slice::from_raw_parts(pos, n * 3) };   // 高さで隠すときだけ要る
    let (keep, cls, inten) = (sl(keep, n), sl(cls, n), sl(inten, n));
    let hid = std::slice::from_raw_parts(hid, 8);
    // 分類ごとに隠すか (分類の無い点群は c0)
    let mut tbl = [0u8; 256];
    if any != 0 { for v in 0..256 { tbl[v] = (hid[v >> 5] >> (v & 31) & 1) as u8; } }
    let hide_all = any != 0 && cls.is_none() && c0 != 0;
    let o = u8o();
    o.clear();
    crate::reserve_heap(n + (1 << 16));
    o.resize(n, if hide_all { 0 } else { 1 });
    if hide_all { return n; }
    if let Some(k) = keep { for (d, &x) in o.iter_mut().zip(k) { if x == 0 { *d = 0; } } }
    if any != 0 && let Some(c) = cls { for (d, &x) in o.iter_mut().zip(c) { if tbl[x as usize] != 0 { *d = 0; } } }
    if by_range != 0 {
        if height != 0 {
            for (d, p) in o.iter_mut().zip(pos.as_chunks::<3>().0) { let v = p[2] as f64 + oz; if v < lo || v > hi { *d = 0; } }
        } else if let Some(t) = inten {
            for (d, &x) in o.iter_mut().zip(t) { let v = x as f64; if v < lo || v > hi { *d = 0; } }
        } else if 0.5 < lo || 0.5 > hi { for d in o.iter_mut() { *d = 0; } }
    }
    n
}}

/// 印の数 (keep と use の両方が 0 でない点。無い方は全部)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn pts_view_count(n: usize, keep: *const u8, mask: *const u8) -> f64 { unsafe {
    let (k, m) = (sl(keep, n), sl(mask, n));
    let mut c = 0f64;
    for i in 0..n { if k.is_none_or(|k| k[i] != 0) && m.is_none_or(|m| m[i] != 0) { c += 1.0; } }
    c
}}

/// V8 の Math.hypot と同じ手順 (2 つ)
fn hypot2(x: f64, y: f64) -> f64 {
    let a = [x.abs(), y.abs()];
    let mut max = 0.0f64;
    for v in a { if v > max { max = v; } }
    if max == f64::INFINITY { return f64::INFINITY; }
    if x.is_nan() || y.is_nan() { return f64::NAN; }
    if max == 0.0 { return 0.0; }
    let (mut sum, mut comp) = (0.0f64, 0.0f64);
    for v in a { let n = v / max; let s = n * n - comp; let p = sum + s; comp = (p - sum) - s; sum = p; }
    sum.sqrt() * max
}

/// 断面の帯 (線 a → b、幅 width) の点。F32A = A からの距離・F32B = 高さ・F32C = 線からのずれ (左が正)・U32 = 点の番号
#[unsafe(no_mangle)]
#[allow(static_mut_refs)]
pub unsafe extern "C" fn pts_view_band(n: usize, pos: *const f32, a0: f64, a1: f64, b0: f64, b1: f64, width: f64, mask: *const u8) -> usize { unsafe {
    let pos = std::slice::from_raw_parts(pos, n * 3);
    let m = sl(mask, n);
    let (t, z, off, idx) = (&mut F32A, &mut F32B, &mut F32C, &mut U32);
    t.clear(); z.clear(); off.clear(); idx.clear();
    let (dx, dy) = (b0 - a0, b1 - a1);
    let l = hypot2(dx, dy);
    if !(l > 0.0) || !(width > 0.0) { return 0; }
    let (ux, uy, hw) = (dx / l, dy / l, width / 2.0);
    for i in 0..n {
        let rx = pos[i * 3] as f64 - a0;
        let ry = pos[i * 3 + 1] as f64 - a1;
        let tt = rx * ux + ry * uy;
        if tt < 0.0 || tt > l { continue; }
        let o = -rx * uy + ry * ux;
        if o < -hw || o > hw { continue; }
        if let Some(m) = m && m[i] == 0 { continue; }
        t.push(tt as f32); z.push(pos[i * 3 + 2]); off.push(o as f32); idx.push(i as u32);
    }
    t.len()
}}

/// 帯の点の CSV の行 (見出しの行は JS)。距離の順 (同じなら元の順。距離が NaN の点は最後)。org を足して座標にする
#[unsafe(no_mangle)]
pub unsafe extern "C" fn pts_view_band_csv(nb: usize, t: *const f32, z: *const f32, off: *const f32, idx: *const u32, np: usize, pos: *const f32, o0: f64, o1: f64, o2: f64) -> usize { unsafe {
    let (t, z, off, idx) = (std::slice::from_raw_parts(t, nb), std::slice::from_raw_parts(z, nb), std::slice::from_raw_parts(off, nb), std::slice::from_raw_parts(idx, nb));
    let pos = std::slice::from_raw_parts(pos, np * 3);
    let mut order: Vec<usize> = (0..nb).collect();
    order.sort_by(|&p, &q| { let (a, b) = (t[p], t[q]); match (a.is_nan(), b.is_nan()) { (false, false) => a.partial_cmp(&b).unwrap(), (x, y) => x.cmp(&y) } });
    let mut sb = text_begin();
    let o = &mut sb;
    let g = |j: usize| -> f64 { if j < pos.len() { pos[j] as f64 } else { f64::NAN } };
    for k in order {
        let i = idx[k] as usize;
        js_to_fixed_push(o, t[k] as f64, 3); o.push(',');
        js_to_fixed_push(o, z[k] as f64 + o2, 3); o.push(',');
        js_to_fixed_push(o, g(i * 3) + o0, 3); o.push(',');
        js_to_fixed_push(o, g(i * 3 + 1) + o1, 3); o.push(',');
        js_to_fixed_push(o, g(i * 3 + 2) + o2, 3); o.push(',');
        js_to_fixed_push(o, off[k] as f64, 3);
        o.push_str("\r\n");
    }
    text_end(sb)
}}

/// 格子 (cloudToGrid の数の所)。stat 0 平均・1 最低・2 最高。swap なら点の x を北・y を東に。点が無ければ 0。
/// ST: 0 点の数・1 nx・2 ny・3 i0・4 j1・5 升の大きさ・6 埋めた升・7 値のある升・8 最低・9 最高。F32A = 高さ (行 0 が北、値なしは NaN)
#[unsafe(no_mangle)]
#[allow(static_mut_refs)]
pub unsafe extern "C" fn pts_view_grid(n: usize, pos: *const f32, org0: f64, org1: f64, org2: f64, swap: u32, cell: f64, stat: u32, mask: *const u8, max_cells: f64) -> f64 { unsafe {
    let pos = std::slice::from_raw_parts(pos, n * 3);
    let m = sl(mask, n);
    let org = [org0, org1, org2];
    let (ex, ny_) = if swap != 0 { (1, 0) } else { (0, 1) };
    let (mut e0, mut n0, mut e1, mut n1, mut cnt) = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY, 0f64);
    for i in 0..n {
        if let Some(m) = m && m[i] == 0 { continue; }
        let e = pos[i * 3 + ex] as f64 + org[ex];
        let no = pos[i * 3 + ny_] as f64 + org[ny_];
        if e < e0 { e0 = e; } if e > e1 { e1 = e; } if no < n0 { n0 = no; } if no > n1 { n1 = no; }
        cnt += 1.0;
    }
    let s = st();
    *s = [0.0; 16];
    if cnt == 0.0 { return 0.0; }
    // 範囲が数でない (点の座標が全部 NaN) か升が正でなければ作らない (0.9810 までは升を広げ続けて止まった)
    if !(e0.is_finite() && e1.is_finite() && n0.is_finite() && n1.is_finite()) || !(cell > 0.0) { return 0.0; }
    let mut cell = cell;
    let (mut i0, mut j1, mut nx, mut nyy);
    loop {
        i0 = (e0 / cell).floor(); let i1 = (e1 / cell).floor();
        let j0 = (n0 / cell).floor(); j1 = (n1 / cell).floor();
        nx = i1 - i0 + 1.0; nyy = j1 - j0 + 1.0;
        if nx * nyy <= max_cells { break; }
        if cell.is_infinite() { return 0.0; }
        cell *= 2.0;
    }
    let nc = (nx * nyy) as usize;
    let nxu = nx as usize;
    crate::reserve_heap(nc * 20 + (1 << 16));
    let mut acc = vec![match stat { 1 => f64::INFINITY, 2 => f64::NEG_INFINITY, _ => 0.0 }; nc];
    let mut num = vec![0u32; nc];
    let ncf = nc as f64;
    for i in 0..n {
        if let Some(m) = m && m[i] == 0 { continue; }
        let e = pos[i * 3 + ex] as f64 + org[ex];
        let no = pos[i * 3 + ny_] as f64 + org[ny_];
        let z = pos[i * 3 + 2] as f64 + org[2];
        let c = (j1 - (no / cell).floor()) * nx + ((e / cell).floor() - i0);   // 行 0 が北
        if !(c >= 0.0 && c < ncf && c.fract() == 0.0) { continue; }   // 型付き配列の外・小数の番号には書かない
        let c = c as usize;
        num[c] = num[c].wrapping_add(1);
        match stat { 0 => acc[c] += z, 1 => { if z < acc[c] { acc[c] = z; } } _ => { if z > acc[c] { acc[c] = z; } } }
    }
    let mut zz = vec![f32::NAN; nc];
    for c in 0..nc { if num[c] != 0 { zz[c] = (if stat == 0 { acc[c] / num[c] as f64 } else { acc[c] }) as f32; } }
    // 1 升の穴を周りで埋める (周りの 8 升のうち 5 升以上に値があるとき)
    let mut filled = 0f64;
    let z2 = &mut F32A;
    z2.clear(); z2.extend_from_slice(&zz);
    let ny = nyy as usize;
    for r in 0..ny { for q in 0..nxu {
        let c = r * nxu + q;
        if num[c] != 0 { continue; }
        let (mut sm, mut k) = (0f64, 0u32);
        for b in r as isize - 1..=r as isize + 1 { for a in q as isize - 1..=q as isize + 1 {
            if a < 0 || b < 0 || a >= nxu as isize || b >= ny as isize || (a == q as isize && b == r as isize) { continue; }
            let v = zz[b as usize * nxu + a as usize];
            if !v.is_nan() { sm += v as f64; k += 1; }
        } }
        if k >= 5 { z2[c] = (sm / k as f64) as f32; filled += 1.0; }
    } }
    let (mut lo, mut hi, mut valid) = (f64::INFINITY, f64::NEG_INFINITY, 0f64);
    for &v in z2.iter() { if !v.is_nan() { valid += 1.0; let v = v as f64; if v < lo { lo = v; } if v > hi { hi = v; } } }
    *s = [cnt, nx, nyy, i0, j1, cell, filled, valid, lo, hi, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0];
    cnt
}}

/// 格子の ESRI ASCII グリッドの文字 (値なしは −9999)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn pts_view_asc(z: *const f32, nx: usize, ny: usize, cell: f64, c: f64, f: f64) -> usize { unsafe {
    let z = std::slice::from_raw_parts(z, nx * ny);
    let mut sb = text_begin();
    let o = &mut sb;
    crate::reserve_heap(nx * ny * 12 + (1 << 16));
    let num = |v: f64, o: &mut String| js_num_push(o, js_round(v * 1000.0) / 1000.0);
    let xll = c;
    let yll = f - ny as f64 * cell;
    o.push_str("ncols "); js_num_push(o, nx as f64);
    o.push_str("\r\nnrows "); js_num_push(o, ny as f64);
    o.push_str("\r\nxllcorner "); num(xll, o);
    o.push_str("\r\nyllcorner "); num(yll, o);
    o.push_str("\r\ncellsize "); num(cell, o);
    o.push_str("\r\nNODATA_value -9999\r\n");
    for r in 0..ny {
        for q in 0..nx {
            if q > 0 { o.push(' '); }
            let v = z[r * nx + q];
            if v.is_nan() { o.push_str("-9999"); } else { num(v as f64, o); }
        }
        o.push_str("\r\n");
    }
    text_end(sb)
}}

/// Math.min・Math.max (NaN があれば NaN)
fn jmin(a: f64, b: f64) -> f64 { if a.is_nan() || b.is_nan() { f64::NAN } else if a < b || (a == b && a.is_sign_negative()) { a } else { b } }
fn jmax(a: f64, b: f64) -> f64 { if a.is_nan() || b.is_nan() { f64::NAN } else if a > b || (a == b && b.is_sign_negative()) { a } else { b } }   // JS の Math.max と同じ (NaN があれば NaN、0 は -0 より大きい)
/// JS の配列の読み (小数・負・外は undefined → NaN)
#[inline]
fn at(a: &[f64], j: f64) -> f64 { if j >= 0.0 && j < a.len() as f64 && j.fract() == 0.0 { a[j as usize] } else { f64::NAN } }

/// 点 (x, y) が多角形の内か (偶奇の規則)
fn inside_polygon(x: f64, y: f64, poly: &[f64]) -> bool {
    let mut inside = false;
    if poly.len().is_multiple_of(2) {   // ふつうの (偶数個の数の) 多角形は番号をそのまま
        let n = poly.len() / 2;
        if n == 0 { return false; }
        let mut j = n - 1;
        for i in 0..n {
            let (xi, yi, xj, yj) = (poly[i * 2], poly[i * 2 + 1], poly[j * 2], poly[j * 2 + 1]);
            if (yi > y) != (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi { inside = !inside; }
            j = i;
        }
        return inside;
    }
    let n = poly.len() as f64 / 2.0;
    let mut i = 0f64;
    let mut j = n - 1.0;
    while i < n {
        let (xi, yi, xj, yj) = (at(poly, i * 2.0), at(poly, i * 2.0 + 1.0), at(poly, j * 2.0), at(poly, j * 2.0 + 1.0));
        if (yi > y) != (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi { inside = !inside; }
        j = i; i += 1.0;
    }
    inside
}

/// 画面の多角形の内 (want = 1) か外 (want = 0) に写る点だけを残す印 (前の keep と重ねる。keep が無ければ全部 1 から)。
/// vp は描いたときの行列 (列優先 16)、W・H は画面の大きさ。カメラの後ろの点は外。U8 に残す印
#[unsafe(no_mangle)]
pub unsafe extern "C" fn pts_view_crop(n: usize, pos: *const f32, vp: *const f64, swap: u32, w: f64, h: f64, poly: *const f64, npoly: usize, keep: *const u8, want: u32) -> usize { unsafe {
    let pos = std::slice::from_raw_parts(pos, n * 3);
    let vp = std::slice::from_raw_parts(vp, 16);
    let poly: &[f64] = if poly.is_null() || npoly == 0 { &[] } else { std::slice::from_raw_parts(poly, npoly) };
    let o = u8o();
    o.clear();
    crate::reserve_heap(n + (1 << 16));
    match sl(keep, n) { Some(k) => o.extend_from_slice(k), None => o.resize(n, 1) }
    let (mut x0, mut y0, mut x1, mut y1) = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
    let mut k = 0;
    while k < poly.len() { x0 = jmin(x0, poly[k]); x1 = jmax(x1, poly[k]); y0 = jmin(y0, at(poly, (k + 1) as f64)); y1 = jmax(y1, at(poly, (k + 1) as f64)); k += 2; }
    let few = poly.len() < 6;
    for i in 0..n {
        let mut m = 0u32;
        if !few {
            let (mut x, mut y) = (pos[i * 3] as f64, pos[i * 3 + 1] as f64);
            let z = pos[i * 3 + 2] as f64;
            if swap != 0 { std::mem::swap(&mut x, &mut y); }
            let ww = vp[3] * x + vp[7] * y + vp[11] * z + vp[15];
            if ww > 0.0 {
                let sx = ((vp[0] * x + vp[4] * y + vp[8] * z + vp[12]) / ww * 0.5 + 0.5) * w;
                let sy = (0.5 - (vp[1] * x + vp[5] * y + vp[9] * z + vp[13]) / ww * 0.5) * h;
                if !(sx < x0 || sx > x1 || sy < y0 || sy > y1) && inside_polygon(sx, sy, poly) { m = 1; }
            }
        }
        if m != want { o[i] = 0; }
    }
    n
}}

/// クリックした所 (px, py) の点: 描いた点の上 (h2 の内) で一番手前、無ければ r2 の内でカーソルに一番近い点 (同じ近さなら手前)。無ければ −1。
/// ca は切り取りの軸 (−1 なし)、cl0〜cl1 はその範囲
#[unsafe(no_mangle)]
pub unsafe extern "C" fn pts_view_pick(n: usize, pos: *const f32, ca: i32, cl0: f64, cl1: f64, mask: *const u8, swap: u32, vp: *const f64,
                                 w: f64, h: f64, px: f64, py: f64, r2: f64, h2: f64) -> f64 { unsafe {
    let pos = std::slice::from_raw_parts(pos, n * 3);
    let vp = std::slice::from_raw_parts(vp, 16);
    let m = sl(mask, n);
    let (mut best, mut bw, mut bd, mut under) = (-1f64, f64::INFINITY, f64::INFINITY, false);
    for i in 0..n {
        let (mut x, mut y) = (pos[i * 3] as f64, pos[i * 3 + 1] as f64);
        let z = pos[i * 3 + 2] as f64;
        if ca >= 0 { let v = if ca == 0 { x } else if ca == 1 { y } else { z }; if v < cl0 || v > cl1 { continue; } }
        if let Some(m) = m && m[i] == 0 { continue; }
        if swap != 0 { std::mem::swap(&mut x, &mut y); }
        let ww = vp[3] * x + vp[7] * y + vp[11] * z + vp[15];
        if ww <= 0.0 { continue; }
        let zc = vp[2] * x + vp[6] * y + vp[10] * z + vp[14];
        if zc < -ww || zc > ww { continue; }
        let sx = (vp[0] * x + vp[4] * y + vp[8] * z + vp[12]) / ww;
        let sy = (vp[1] * x + vp[5] * y + vp[9] * z + vp[13]) / ww;
        let dx = (sx * 0.5 + 0.5) * w - px;
        let dy = (0.5 - sy * 0.5) * h - py;
        let d2 = dx * dx + dy * dy;
        if d2 > r2 { continue; }
        if d2 <= h2 {
            if !under || ww < bw { under = true; bw = ww; best = i as f64; }
        } else if !under && (d2 < bd || (d2 == bd && ww < bw)) { bd = d2; bw = ww; best = i as f64; }
    }
    best
}}

/// JS の DataView の set (little endian)
#[inline] fn put16(o: &mut [u8], at: usize, v: u16) { o[at..at + 2].copy_from_slice(&v.to_le_bytes()); }
#[inline] fn put32(o: &mut [u8], at: usize, v: u32) { o[at..at + 4].copy_from_slice(&v.to_le_bytes()); }
#[inline] fn putf64(o: &mut [u8], at: usize, v: f64) { o[at..at + 8].copy_from_slice(&v.to_le_bytes()); }
/// ToUint16
#[inline]
fn to_u16(v: f64) -> u16 { if (0.0..65536.0).contains(&v) { v as u16 } else if !v.is_finite() { 0 } else { v.trunc().rem_euclid(65536.0) as u16 } }
/// ToInt32
#[inline]
fn to_i32(v: f64) -> i32 { if v > -2147483649.0 && v < 2147483648.0 { v as i32 } else if !v.is_finite() { 0 } else { v.trunc().rem_euclid(4294967296.0) as u64 as u32 as i32 } }

/// LAS 1.2 (点形式 0、色があれば 2)。mask の点だけ (無ければ全部)。座標は 1 mm 刻み、ずらしは原点。epsg があれば GeoKeyDirectory の VLR。
/// doy・year は作った日 (UTC の年の何日目と年)。U8 に置く
#[unsafe(no_mangle)]
pub unsafe extern "C" fn pts_view_las(n: usize, pos: *const f32, org0: f64, org1: f64, org2: f64, col: *const u8, inten: *const f32, cls: *const u8, mask: *const u8,
                                epsg: f64, doy: f64, year: f64) -> usize { unsafe {
    let pos = std::slice::from_raw_parts(pos, n * 3);
    let (col, inten, cls, m) = (sl(col, n * 3), sl(inten, n), sl(cls, n), sl(mask, n));
    let org = [org0, org1, org2];
    let use_ = |i: usize| m.is_none_or(|m| m[i] != 0);
    let mut cnt = 0usize;
    let (mut mn, mut mx) = ([f64::INFINITY; 3], [f64::NEG_INFINITY; 3]);
    for i in 0..n {
        if !use_(i) { continue; }
        cnt += 1;
        for a in 0..3 { let v = pos[i * 3 + a] as f64 + org[a]; if v < mn[a] { mn[a] = v; } if v > mx[a] { mx[a] = v; } }
    }
    if cnt == 0 { for a in 0..3 { mn[a] = org[a]; mx[a] = org[a]; } }
    let fmt2 = col.is_some();
    let rec = if fmt2 { 26 } else { 20 };
    let has_epsg = epsg != 0.0 && !epsg.is_nan();
    let vlr_len = if has_epsg { 32 } else { 0 };
    let vlr = if has_epsg { 54 + vlr_len } else { 0 };
    let off = 227 + vlr;
    let o = u8o();
    o.clear();
    crate::reserve_heap(off + cnt * rec + (1 << 16));
    o.resize(off + cnt * rec, 0);
    let s = |o: &mut [u8], at: usize, t: &[u8], len: usize| { for i in 0..len { o[at + i] = if i < t.len() { t[i] & 0x7f } else { 0 }; } };
    s(o, 0, b"LASF", 4);
    o[24] = 1; o[25] = 2;
    s(o, 26, b"Qolede", 32); s(o, 58, b"Qolede point cloud export", 32);
    put16(o, 90, to_u16(doy)); put16(o, 92, to_u16(year));
    put16(o, 94, 227); put32(o, 96, off as u32); put32(o, 100, if has_epsg { 1 } else { 0 });
    o[104] = if fmt2 { 2 } else { 0 }; put16(o, 105, rec as u16); put32(o, 107, cnt as u32); put32(o, 111, cnt as u32);
    let scale = 0.001;
    for a in 0..3 { putf64(o, 131 + a * 8, scale); putf64(o, 155 + a * 8, org[a]); }
    putf64(o, 179, mx[0]); putf64(o, 187, mn[0]); putf64(o, 195, mx[1]);
    putf64(o, 203, mn[1]); putf64(o, 211, mx[2]); putf64(o, 219, mn[2]);
    if has_epsg {
        s(o, 229, b"LASF_Projection", 16); put16(o, 245, 34735); put16(o, 247, vlr_len as u16); s(o, 249, b"GeoKeyDirectoryTag", 32);
        for (i, k) in [1.0, 1.0, 0.0, 1.0, 3072.0, 0.0, 1.0, epsg].iter().enumerate() { put16(o, 281 + i * 2, to_u16(*k)); }
    }
    let mut p = off;
    for i in 0..n {
        if !use_(i) { continue; }
        for a in 0..3 { put32(o, p + a * 4, to_i32(js_round(pos[i * 3 + a] as f64 / scale)) as u32); }
        let it = match inten { Some(t) => { let v = t[i] as f64; let c = if v.is_nan() { f64::NAN } else { v.min(1.0).max(0.0) }; to_u16(js_round(c * 65535.0)) } None => 0 };
        put16(o, p + 12, it);
        o[p + 14] = 0x09;
        o[p + 15] = match cls { Some(c) => if c[i] > 31 { 1 } else { c[i] }, None => 1 };
        if let Some(c) = col && fmt2 { put16(o, p + 20, c[i * 3] as u16 * 257); put16(o, p + 22, c[i * 3 + 1] as u16 * 257); put16(o, p + 24, c[i * 3 + 2] as u16 * 257); }
        p += rec;
    }
    o.len()
}}

/// 点の CSV の行 (見出しの行は JS)。点の番号 from から、行を max_rows 行まで U8 に。ST[0] に次の番号 (終われば n)。
/// 列: x, y, z (org を足す、1 mm に丸めて小数 3 桁)、強度 (1/10000 に丸め)・分類・R・G・B・差 (1e37 を超える差は空)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn pts_view_csv(n: usize, pos: *const f32, org0: f64, org1: f64, org2: f64, inten: *const f32, cls: *const u8, col: *const u8,
                                diff: *const f32, mask: *const u8, from: usize, max_rows: usize) -> usize { unsafe {
    let pos = std::slice::from_raw_parts(pos, n * 3);
    let (inten, cls, col, diff, m) = (sl(inten, n), sl(cls, n), sl(col, n * 3), sl(diff, n), sl(mask, n));
    let mut sb = text_begin();
    let o = &mut sb;
    let f3 = |v: f64, o: &mut String| js_to_fixed_push(o, js_round(v * 1000.0) / 1000.0, 3);
    let mut rows = 0usize;
    let mut i = from;
    while i < n && rows < max_rows {
        if m.is_none_or(|m| m[i] != 0) {
            f3(pos[i * 3] as f64 + org0, o); o.push(',');
            f3(pos[i * 3 + 1] as f64 + org1, o); o.push(',');
            f3(pos[i * 3 + 2] as f64 + org2, o);
            if let Some(t) = inten { o.push(','); js_num_push(o, js_round(t[i] as f64 * 10000.0) / 10000.0); }
            if let Some(c) = cls { o.push(','); js_num_push(o, c[i] as f64); }
            if let Some(c) = col { for k in 0..3 { o.push(','); js_num_push(o, c[i * 3 + k] as f64); } }
            if let Some(d) = diff { o.push(','); let v = d[i] as f64; if !(v > 1e37) { f3(v, o); } }
            o.push_str("\r\n");
            rows += 1;
        }
        i += 1;
    }
    st()[0] = i as f64;
    text_end(sb)
}}

/// 点 (x, y) が多角形 (x0, y0, x1, y1, …) の内か (1・0)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn pts_view_inside(x: f64, y: f64, poly: *const f64, npoly: usize) -> u32 { unsafe {
    let poly: &[f64] = if poly.is_null() || npoly == 0 { &[] } else { std::slice::from_raw_parts(poly, npoly) };
    inside_polygon(x, y, poly) as u32
}}

/// 先に n バイトほどメモリーを伸ばしておく (少しずつ伸ばすと V8 がそのたびにごみ集めをして遅い)
#[unsafe(no_mangle)]
pub extern "C" fn heap_reserve(n: usize) { crate::reserve_heap(n); }
