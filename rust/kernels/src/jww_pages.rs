// =================================================================================================
// 【追加 0.9943】Jw_cad の図面を用紙に並べる所 (0.9912 までの jww.ts の createPageLayouts・assignLeftovers・detectPageSeparators・
//   createPagesFromSeparators・detectRowSeparators・createPagesFromGrid・createPagesWithFixedGrid) を写した。
//   図形の範囲 (bounds) は JS の図形が求めて渡す (図形ごとに 9 つ: minX, minY, maxX, maxY, 線か (1/0), 線の始点 x, y, 終点 x, y)。
//   結果は OUT_F64: 用紙の数、用紙ごとに (枠 minX, minY, maxX, maxY, 枠を 2 つ作るか (1 = 用紙の範囲と枠を別の物に), 図形の数, 図形の番号 …)。
//   Math.min・Math.max は NaN を NaN にする (JS と同じ)。
//   0.9912 の TypeScript は tests/unit/ref/jww-9851-ts.ts、比べるのは tests/unit/wasm-kernels-9901.test.ts。
// =================================================================================================

fn jmin(a: f64, b: f64) -> f64 { if a.is_nan() || b.is_nan() { f64::NAN } else if a < b || (a == b && a.is_sign_negative()) { a } else { b } }   // JS の Math.min と同じ (NaN があれば NaN、-0 は 0 より小さい)
fn jmax(a: f64, b: f64) -> f64 { if a.is_nan() || b.is_nan() { f64::NAN } else if a > b || (a == b && b.is_sign_negative()) { a } else { b } }   // JS の Math.max と同じ (NaN があれば NaN、0 は -0 より大きい)
fn safe_int(v: f64) -> bool { v.is_finite() && v.fract() == 0.0 && v.abs() <= 9007199254740991.0 }   // JS で正確に表せる整数か

struct Page { f: [f64; 4], two: bool, ents: Vec<usize> }   // ページ 1 枚 (範囲の 4 つ・区切りの線で分けたページか・入っている図形の番号)
struct In<'a> { v: &'a [f64], n: usize }   // JS の渡した図形の並び (1 つ 9 個ずつの数) の読み手
impl<'a> In<'a> {
    fn b(&self, i: usize, k: usize) -> f64 { self.v[i * 9 + k] }   // 図形 i の記録の k 番目の数
    /// 線なら (始点 x, y, 終点 x, y)
    fn line(&self, i: usize) -> Option<(f64, f64, f64, f64)> { if self.v[i * 9 + 4] != 0.0 { Some((self.b(i, 5), self.b(i, 6), self.b(i, 7), self.b(i, 8))) } else { None } }
}

/// 寄せた値の並び (間が gap 以下・未満で同じまとまり) の平均
fn mean(c: &[f64]) -> f64 { let mut s = 0.0; for x in c { s += x; } s / c.len() as f64 }

/// detectPageSeparators: (分ける位置, 枠線の Y の最小, 最大)
fn page_separators(d: &In, paper_w: f64) -> Option<(Vec<f64>, f64, f64)> {
    let mut max_v = 0.0;
    for i in 0..d.n { if let Some((sx, sy, ex, ey)) = d.line(i) { let (dx, dy) = ((ex - sx).abs(), (ey - sy).abs()); if dx < 1.0 && dy > max_v { max_v = dy; } } }
    if max_v < 100.0 { return None; }
    let min_span = max_v * 0.9;
    let (mut xs, mut f_min, mut f_max) = (Vec::new(), f64::INFINITY, f64::NEG_INFINITY);
    for i in 0..d.n {
        if let Some((sx, sy, ex, ey)) = d.line(i) {
            let (dx, dy) = ((ex - sx).abs(), (ey - sy).abs());
            if dx < 1.0 && dy >= min_span {
                xs.push((sx + ex) / 2.0);
                let (lo, hi) = (jmin(sy, ey), jmax(sy, ey));
                if lo < f_min { f_min = lo; }
                if hi > f_max { f_max = hi; }
            }
        }
    }
    if xs.len() < 3 { return None; }
    xs.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let mut clusters: Vec<Vec<f64>> = vec![vec![xs[0]]];
    for &x in &xs[1..] { let cur = clusters.last_mut().unwrap(); if x - cur[cur.len() - 1] <= 15.0 { cur.push(x); } else { clusters.push(vec![x]); } }
    let mut merged: Vec<Vec<f64>> = vec![clusters[0].clone()];
    for c in &clusters[1..] { let prev = merged.last_mut().unwrap(); if c[0] - prev[prev.len() - 1] < paper_w * 0.25 { prev.extend_from_slice(c); } else { merged.push(c.clone()); } }
    if merged.len() < 3 { return None; }
    Some((merged.iter().map(|c| mean(c)).collect(), f_min, f_max))
}

/// detectRowSeparators: 分ける Y (下から)
fn row_separators(d: &In, paper_w: f64, paper_h: f64) -> Option<Vec<f64>> {
    let mut max_h = 0.0;
    for i in 0..d.n { if let Some((sx, sy, ex, ey)) = d.line(i) { let (dx, dy) = ((ex - sx).abs(), (ey - sy).abs()); if dy < 1.0 && dx > max_h { max_h = dx; } } }
    if max_h < paper_w * 0.5 { return None; }
    let min_span = max_h * 0.9;
    let mut ys = Vec::new();
    for i in 0..d.n { if let Some((sx, sy, ex, ey)) = d.line(i) { let (dx, dy) = ((ex - sx).abs(), (ey - sy).abs()); if dy < 1.0 && dx >= min_span { ys.push((sy + ey) / 2.0); } } }
    if ys.len() < 3 { return None; }
    ys.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let mut merged: Vec<Vec<f64>> = vec![vec![ys[0]]];
    for &y in &ys[1..] { let cur = merged.last_mut().unwrap(); if y - cur[cur.len() - 1] < paper_h * 0.25 { cur.push(y); } else { merged.push(vec![y]); } }
    if merged.len() < 3 { return None; }
    let splits: Vec<f64> = merged.iter().map(|c| mean(c)).collect();
    for j in 0..splits.len() - 1 { let h = splits[j + 1] - splits[j]; if !(h >= paper_h * 0.6 && h <= paper_h * 1.4) { return None; } }
    Some(splits)
}

fn pages_from_grid(d: &In, paper_w: f64, paper_h: f64, xs: &[f64], ys: &[f64]) -> Vec<Page> {   // 縦横の区切り xs・ys の格子にそってページに分ける
    let (nx, ny) = (xs.len() - 1, ys.len() - 1);
    let mut cells: Vec<Vec<usize>> = vec![Vec::new(); nx * ny];
    let find = |v: f64, s: &[f64]| -> Option<usize> {
        if !(v >= s[0] && v <= s[s.len() - 1]) { return None; }
        let mut k = 0;
        while k + 2 < s.len() && v > s[k + 1] { k += 1; }
        Some(k)
    };
    for n in 0..d.n {
        if let (Some(i), Some(j)) = (find((d.b(n, 0) + d.b(n, 2)) / 2.0, xs), find((d.b(n, 1) + d.b(n, 3)) / 2.0, ys)) { cells[j * nx + i].push(n); }
    }
    let mut out = Vec::new();
    for j in (0..ny).rev() {
        for i in 0..nx {
            let c = &cells[j * nx + i];
            if c.is_empty() { continue; }
            let (mut x1, mut x2, mut y1, mut y2) = (f64::INFINITY, f64::NEG_INFINITY, f64::INFINITY, f64::NEG_INFINITY);
            for &n in c {
                x1 = jmin(x1, jmax(d.b(n, 0), xs[i])); x2 = jmax(x2, jmin(d.b(n, 2), xs[i + 1]));
                y1 = jmin(y1, jmax(d.b(n, 1), ys[j])); y2 = jmax(y2, jmin(d.b(n, 3), ys[j + 1]));
            }
            if !((x2 - x1) * (y2 - y1) >= paper_w * paper_h * 0.10) { continue; }
            let (cx, cy) = ((x1 + x2) / 2.0, (y1 + y2) / 2.0);
            out.push(Page { f: [cx - paper_w / 2.0, cy - paper_h / 2.0, cx + paper_w / 2.0, cy + paper_h / 2.0], two: false, ents: c.clone() });
        }
    }
    out
}

fn pages_from_separators(d: &In, paper_w: f64, paper_h: f64, sep: &(Vec<f64>, f64, f64)) -> Vec<Page> {   // 区切りの線にそってページに分ける (行の区切りも見つかれば格子で分ける)
    if let Some(rows) = row_separators(d, paper_w, paper_h) { return pages_from_grid(d, paper_w, paper_h, &sep.0, &rows); }
    let splits = &sep.0;
    let cy = (sep.1 + sep.2) / 2.0;
    let (y_min, y_max) = (cy - paper_h / 2.0, cy + paper_h / 2.0);
    let mut out = Vec::new();
    for i in 0..splits.len() - 1 {
        let s_c = (splits[i] + splits[i + 1]) / 2.0;
        let (x_min, x_max) = (s_c - paper_w / 2.0, s_c + paper_w / 2.0);
        let ents: Vec<usize> = (0..d.n).filter(|&n| { let ecx = (d.b(n, 0) + d.b(n, 2)) / 2.0; ecx >= splits[i] && ecx <= splits[i + 1] && d.b(n, 3) >= y_min && d.b(n, 1) <= y_max }).collect();
        if !ents.is_empty() { out.push(Page { f: [x_min, y_min, x_max, y_max], two: true, ents }); }
    }
    out
}

fn pages_fixed_grid(d: &In, paper_w: f64, paper_h: f64, min_x: f64, max_x: f64, min_y: f64, max_y: f64) -> Vec<Page> {   // 用紙の大きさごとの固定の格子でページに分ける
    let i_min = ((min_x + paper_w / 2.0) / paper_w).floor();
    let i_max = ((max_x + paper_w / 2.0 - 0.001) / paper_w).floor();
    let j_min = ((min_y + paper_h / 2.0) / paper_h).floor();
    let j_max = ((max_y + paper_h / 2.0 - 0.001) / paper_h).floor();
    if !((i_max - i_min + 1.0) * (j_max - j_min + 1.0) <= 400.0) { return Vec::new(); }
    if ![i_min, i_max, j_min, j_max].iter().all(|&v| safe_int(v)) { return Vec::new(); }
    let mut out = Vec::new();
    let mut j = j_max;
    while j >= j_min {
        let mut i = i_min;
        while i <= i_max {
            let p_min_x = i * paper_w - paper_w / 2.0;
            let p_min_y = j * paper_h - paper_h / 2.0;
            let (p_max_x, p_max_y) = (p_min_x + paper_w, p_min_y + paper_h);
            let ents: Vec<usize> = (0..d.n).filter(|&n| d.b(n, 2) >= p_min_x && d.b(n, 0) <= p_max_x && d.b(n, 3) >= p_min_y && d.b(n, 1) <= p_max_y).collect();
            if !ents.is_empty() {
                let (mut emx, mut e_mx, mut emy, mut e_my) = (f64::INFINITY, f64::NEG_INFINITY, f64::INFINITY, f64::NEG_INFINITY);
                for &n in &ents {
                    let (cx1, cy1, cx2, cy2) = (jmax(d.b(n, 0), p_min_x), jmax(d.b(n, 1), p_min_y), jmin(d.b(n, 2), p_max_x), jmin(d.b(n, 3), p_max_y));
                    if cx1 <= cx2 && cy1 <= cy2 {
                        if cx1 < emx { emx = cx1; }
                        if cx2 > e_mx { e_mx = cx2; }
                        if cy1 < emy { emy = cy1; }
                        if cy2 > e_my { e_my = cy2; }
                    }
                }
                if ((e_mx - emx) * (e_my - emy)) / (paper_w * paper_h) >= 0.10 { out.push(Page { f: [p_min_x, p_min_y, p_max_x, p_max_y], two: true, ents }); }
            }
            i += 1.0;
        }
        j -= 1.0;
    }
    out
}

/// assignLeftovers: どの用紙にも入らなかった図形を、中心がいちばん近い用紙に足す (図形の順に並べ直す)
fn assign_leftovers(d: &In, lays: &mut [Page]) {
    if lays.is_empty() { return; }
    let mut used = vec![false; d.n];
    let mut count = 0;
    for l in lays.iter() { for &n in &l.ents { if !used[n] { used[n] = true; count += 1; } } }
    if count == d.n { return; }
    let mut extra: Vec<Vec<usize>> = vec![Vec::new(); lays.len()];
    for n in 0..d.n {
        if used[n] { continue; }
        let (cx, cy) = ((d.b(n, 0) + d.b(n, 2)) / 2.0, (d.b(n, 1) + d.b(n, 3)) / 2.0);
        let (mut best, mut best_d) = (0, f64::INFINITY);
        for (i, l) in lays.iter().enumerate() {
            let f = &l.f;
            let dx = jmax(jmax(f[0] - cx, 0.0), cx - f[2]);
            let dy = jmax(jmax(f[1] - cy, 0.0), cy - f[3]);
            let dd = dx * dx + dy * dy;
            if dd < best_d { best_d = dd; best = i; }
        }
        extra[best].push(n);
    }
    for (i, l) in lays.iter_mut().enumerate() {
        if extra[i].is_empty() { continue; }
        l.ents.extend_from_slice(&extra[i]);
        l.ents.sort();
    }
}

/// createPageLayouts。v は図形ごとに 9 つ (上の説明)、n は図形の数
#[unsafe(no_mangle)]
pub unsafe extern "C" fn jww_pages(v: *const f64, n: usize, paper_w: f64, paper_h: f64) { unsafe {
    let s = if n == 0 { &[][..] } else { std::slice::from_raw_parts(v, n * 9) };
    let d = In { v: s, n };
    let (mut min_x, mut max_x, mut min_y, mut max_y) = (f64::INFINITY, f64::NEG_INFINITY, f64::INFINITY, f64::NEG_INFINITY);
    for i in 0..n {
        if d.b(i, 0) < min_x { min_x = d.b(i, 0); }
        if d.b(i, 2) > max_x { max_x = d.b(i, 2); }
        if d.b(i, 1) < min_y { min_y = d.b(i, 1); }
        if d.b(i, 3) > max_y { max_y = d.b(i, 3); }
    }
    let lays: Vec<Page> = if max_x - min_x <= paper_w * 1.1 && max_y - min_y <= paper_h * 1.1 {
        let (cx, cy) = ((min_x + max_x) / 2.0, (min_y + max_y) / 2.0);
        vec![Page { f: [cx - paper_w / 2.0, cy - paper_h / 2.0, cx + paper_w / 2.0, cy + paper_h / 2.0], two: false, ents: (0..n).collect() }]
    } else {
        let mut lays = match page_separators(&d, paper_w) {
            Some(sep) => pages_from_separators(&d, paper_w, paper_h, &sep),
            None => pages_fixed_grid(&d, paper_w, paper_h, min_x, max_x, min_y, max_y),
        };
        assign_leftovers(&d, &mut lays);
        lays
    };
    let mut out: Vec<f64> = vec![lays.len() as f64];
    for l in &lays {
        out.extend_from_slice(&l.f);
        out.push(if l.two { 1.0 } else { 0.0 });
        out.push(l.ents.len() as f64);
        out.extend(l.ents.iter().map(|&x| x as f64));
    }
    crate::OUT_F64 = out;
}}
