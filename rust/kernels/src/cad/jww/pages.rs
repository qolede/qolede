// =================================================================================================
// 【追加 0.9943】Jw_cad の図面を用紙に並べる所 (0.9912 までの jww.ts の createPageLayouts・assignLeftovers・detectPageSeparators・
//   createPagesFromSeparators・detectRowSeparators・createPagesFromGrid・createPagesWithFixedGrid) を写した。
//   図形の範囲 (bounds) は JS の図形が求めて渡す (図形ごとに 9 つ: minX, minY, maxX, maxY, 線か (1/0。【追加 0.12481】隠したレイヤの図形は +2), 線の始点 x, y, 終点 x, y)。
//   結果は OUT_F64: 用紙の数、用紙ごとに (枠 minX, minY, maxX, maxY, 枠を 2 つ作るか (1 = 用紙の範囲と枠を別の物に), 図形の数, 図形の番号 …)。
//   Math.min・Math.max は NaN を NaN にする (JS と同じ)。
//   0.9912 の TypeScript は tests/unit/ref/jww-9851-ts.ts、比べるのは tests/unit/wasm-kernels-9901.test.ts。
// =================================================================================================

fn jmin(a: f64, b: f64) -> f64 { if a.is_nan() || b.is_nan() { f64::NAN } else if a < b || (a == b && a.is_sign_negative()) { a } else { b } }   // JS の Math.min と同じ (NaN があれば NaN、-0 は 0 より小さい)
fn jmax(a: f64, b: f64) -> f64 { if a.is_nan() || b.is_nan() { f64::NAN } else if a > b || (a == b && b.is_sign_negative()) { a } else { b } }   // JS の Math.max と同じ (NaN があれば NaN、0 は -0 より大きい)
fn safe_int(v: f64) -> bool { v.is_finite() && v.fract() == 0.0 && v.abs() <= 9007199254740991.0 }   // JS で正確に表せる整数か

struct Page { f: [f64; 4], two: bool, ents: Vec<usize> }   // ページ 1 枚 (範囲の 4 つ・用紙の範囲と枠を別にするか (固定の格子・原点の用紙も真)・入っている図形の番号)
struct In<'a> { v: &'a [f64], n: usize }   // JS の渡した図形の並び (1 つ 9 個ずつの数) の読み手
impl<'a> In<'a> {
    fn b(&self, i: usize, k: usize) -> f64 { self.v[i * 9 + k] }   // 図形 i の記録の k 番目の数
    /// 【追加 0.12481】隠していないレイヤの図形か (用紙の分け方は見える図形だけで決める)
    fn vis(&self, i: usize) -> bool { self.v[i * 9 + 4] < 2.0 }
    /// 見える線なら (始点 x, y, 終点 x, y)
    fn line(&self, i: usize) -> Option<(f64, f64, f64, f64)> { if self.v[i * 9 + 4] == 1.0 { Some((self.b(i, 5), self.b(i, 6), self.b(i, 7), self.b(i, 8))) } else { None } }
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
    let mut thin = Vec::new();   // 【追加 0.12481】中心の入る図形の少ない升目の番号 (ほかに用紙があれば捨てる。図形は近い用紙に足される)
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
                if ((e_mx - emx) * (e_my - emy)) / (paper_w * paper_h) >= 0.10 {
                    let mid = ents.iter().filter(|&&n| d.vis(n) && { let (cx, cy) = ((d.b(n, 0) + d.b(n, 2)) / 2.0, (d.b(n, 1) + d.b(n, 3)) / 2.0); cx >= p_min_x && cx < p_max_x && cy >= p_min_y && cy < p_max_y }).count();
                    if mid < CELL_MIN { thin.push(out.len()); }
                    out.push(Page { f: [p_min_x, p_min_y, p_max_x, p_max_y], two: true, ents });
                }
            }
            i += 1.0;
        }
        j -= 1.0;
    }
    if !thin.is_empty() && thin.len() < out.len() && !frame_outside(d, paper_w, paper_h) {   // 外に用紙の枠があるときは、中身の少ない用紙かもしれないので捨てない
        let mut k = 0; out.retain(|_| { k += 1; !thin.contains(&(k - 1)) }); }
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

/// 【追加 0.12481】図面の用紙は原点を中心にした 1 枚 (Jw_cad の用紙の枠) とみなせるか。Jw_cad の用紙はいつも原点が中心で、用紙の外は下書きや
/// 部品の置き場に使われることが多い。2 = 見える図形が全部 (2 % のはみ出しまで) 用紙に入る。1 = 8 割以上が入り、外に用紙の枠が無い (今までの分け方で
/// 外に用紙らしいまとまり (sheet_like) も無ければ 1 枚とする)。0 = みなさない。
/// 0.12451 までは図形の範囲の真ん中に用紙を置いたので用紙の余白が Jw_cad と違い、外に図形が 1 つあるだけで何枚にも分かれることがあった
fn origin_sheet(d: &In, w: f64, h: f64) -> u8 {
    let (hx, hy) = (w * 0.52, h * 0.52);
    let (mut n, mut inside) = (0usize, 0usize);
    for i in 0..d.n {
        if !d.vis(i) { continue; }
        n += 1;
        if d.b(i, 0) >= -hx && d.b(i, 2) <= hx && d.b(i, 1) >= -hy && d.b(i, 3) <= hy { inside += 1; }
    }
    if n == 0 { 0 } else if inside == n { 2 } else if inside as f64 >= n as f64 * 0.8 && !frame_outside(d, w, h) { 1 } else { 0 }
}
/// 今までの分け方の用紙 p に、原点の用紙の外の図形が用紙らしく広がっているか (中心が p に入る見える図形が SHEET_MIN 個以上で、縦横とも用紙の半分以上)。
/// 枠の線の無い 2 枚目の用紙を、1 枚にまとめて見失わないため。用紙の 1.5 倍を超える図形 (長い線) は数えない
fn sheet_like(d: &In, p: &Page, w: f64, h: f64) -> bool {
    let (hx, hy) = (w * 0.52, h * 0.52);
    let (mut c, mut x0, mut y0, mut x1, mut y1) = (0usize, f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
    for i in 0..d.n {
        let (a, b, e, f) = (d.b(i, 0), d.b(i, 1), d.b(i, 2), d.b(i, 3));
        if !d.vis(i) || (a >= -hx && e <= hx && b >= -hy && f <= hy) || e - a > w * 1.5 || f - b > h * 1.5 { continue; }
        let (cx, cy) = ((a + e) / 2.0, (b + f) / 2.0);
        if !(cx >= p.f[0] && cx < p.f[2] && cy >= p.f[1] && cy < p.f[3]) { continue; }
        c += 1;
        if a < x0 { x0 = a; }
        if b < y0 { y0 = b; }
        if e > x1 { x1 = e; }
        if f > y1 { y1 = f; }
    }
    c >= SHEET_MIN && x1 - x0 >= w * 0.5 && y1 - y0 >= h * 0.5
}
/// 何枚かに分けたとき、Jw_cad の用紙 (原点が中心の 1 枚) に見える図形があるのに、どの用紙の枠にも入っていなければ、原点の用紙を先頭に足す。
/// 「入っていない」は、中心が原点の用紙の中にある見える図形のうち、SHEET_MIN 個以上かつ 2 割以上がどの枠の中にも無いこと
fn add_origin(d: &In, lays: &mut Vec<Page>, w: f64, h: f64) {
    if lays.is_empty() { return; }
    let (hx, hy) = (w / 2.0, h / 2.0);
    let (mut all, mut lost) = (0usize, 0usize);
    for i in 0..d.n {
        if !d.vis(i) { continue; }
        let (cx, cy) = ((d.b(i, 0) + d.b(i, 2)) / 2.0, (d.b(i, 1) + d.b(i, 3)) / 2.0);
        if !(cx.abs() <= hx && cy.abs() <= hy) { continue; }
        all += 1;
        if !lays.iter().any(|p| cx >= p.f[0] && cx <= p.f[2] && cy >= p.f[1] && cy <= p.f[3]) { lost += 1; }
    }
    if lost < SHEET_MIN || lost * 5 < all { return; }
    let ents = (0..d.n).filter(|&n| d.b(n, 2) >= -hx && d.b(n, 0) <= hx && d.b(n, 3) >= -hy && d.b(n, 1) <= hy).collect();
    lays.insert(0, Page { f: [-hx, -hy, hx, hy], two: true, ents });
}
const SHEET_MIN: usize = 20;   // 用紙らしいまとまりとみなす図形の数
const CELL_MIN: usize = 5;   // 決まった升目で、中心が升目に入る見える図形がこれより少ない升目は用紙にしない (長い線が横切るだけの升目)
/// 原点の用紙の外に、用紙の枠らしい形 (用紙の幅の 0.6〜1.5 倍の横線の両端に、高さの 0.6〜1.5 倍の縦線が付くもの) があるか
fn frame_outside(d: &In, w: f64, h: f64) -> bool {
    const EPS: f64 = 2.0;   // 角の合わせの許し (mm)
    let key = |x: f64, y: f64| ((x / EPS).floor() as i64, (y / EPS).floor() as i64);
    let mut ends: crate::base::jsutil::FxMap<(i64, i64), Vec<(f64, f64, f64)>> = Default::default();   // 縦線の端 (x, y, 縦線の中の y)
    let mut hs: Vec<(f64, f64, f64)> = Vec::new();   // 横線 (左, 右, y)
    for i in 0..d.n {
        let Some((sx, sy, ex, ey)) = d.line(i) else { continue; };
        let (dx, dy) = ((ex - sx).abs(), (ey - sy).abs());
        if dx < 1.0 && dy >= h * 0.6 && dy <= h * 1.5 {
            let m = (sy + ey) / 2.0;
            for (x, y) in [(sx, sy), (ex, ey)] { ends.entry(key(x, y)).or_default().push((x, y, m)); }
        } else if dy < 1.0 && dx >= w * 0.6 && dx <= w * 1.5 { hs.push((sx.min(ex), sx.max(ex), (sy + ey) / 2.0)); }
    }
    let at = |x: f64, y: f64| -> Vec<f64> {   // (x, y) に端のある縦線の、中の y の並び
        let (kx, ky) = key(x, y);
        let mut out = Vec::new();
        for a in -1..=1 { for b in -1..=1 { if let Some(v) = ends.get(&(kx + a, ky + b)) { out.extend(v.iter().filter(|e| (e.0 - x).abs() <= EPS && (e.1 - y).abs() <= EPS).map(|e| e.2)); } } }
        out
    };
    hs.iter().any(|&(l, r, y)| {
        let left = at(l, y);
        if left.is_empty() { return false; }
        let right = at(r, y);
        let cx = (l + r) / 2.0;
        left.iter().any(|&m| (cx.abs() > w / 2.0 || m.abs() > h / 2.0) && right.iter().any(|&q| (q - m).abs() <= EPS))
    })
}

/// createPageLayouts。v は図形ごとに 9 つ (上の説明)、n は図形の数
#[unsafe(no_mangle)]
pub unsafe extern "C" fn jww_pages(v: *const f64, n: usize, paper_w: f64, paper_h: f64) { unsafe {
    let s = if n == 0 { &[][..] } else { std::slice::from_raw_parts(v, n * 9) };
    let d = In { v: s, n };
    let (mut min_x, mut max_x, mut min_y, mut max_y) = (f64::INFINITY, f64::NEG_INFINITY, f64::INFINITY, f64::NEG_INFINITY);
    let some = (0..n).any(|i| d.vis(i));   // 見える図形が無ければ、全部の図形で決める
    for i in 0..n {
        if some && !d.vis(i) { continue; }   // 【変更 0.12481】隠したレイヤの図形は範囲に入れない (0.12451 までは隠した図形のために何枚にも分かれた)
        if d.b(i, 0) < min_x { min_x = d.b(i, 0); }
        if d.b(i, 2) > max_x { max_x = d.b(i, 2); }
        if d.b(i, 1) < min_y { min_y = d.b(i, 1); }
        if d.b(i, 3) > max_y { max_y = d.b(i, 3); }
    }
    let origin = origin_sheet(&d, paper_w, paper_h);
    let one = || vec![Page { f: [-paper_w / 2.0, -paper_h / 2.0, paper_w / 2.0, paper_h / 2.0], two: false, ents: (0..n).collect() }];
    let small = max_x - min_x <= paper_w * 1.1 && max_y - min_y <= paper_h * 1.1;
    let lays: Vec<Page> = if origin == 2 || (origin == 1 && small) {
        one()
    } else if small {
        let (cx, cy) = ((min_x + max_x) / 2.0, (min_y + max_y) / 2.0);
        vec![Page { f: [cx - paper_w / 2.0, cy - paper_h / 2.0, cx + paper_w / 2.0, cy + paper_h / 2.0], two: false, ents: (0..n).collect() }]
    } else {
        let mut lays = match page_separators(&d, paper_w) {
            Some(sep) => pages_from_separators(&d, paper_w, paper_h, &sep),
            None => pages_fixed_grid(&d, paper_w, paper_h, min_x, max_x, min_y, max_y),
        };
        if origin == 1 && !lays.iter().any(|p| sheet_like(&d, p, paper_w, paper_h)) { one() } else { add_origin(&d, &mut lays, paper_w, paper_h); assign_leftovers(&d, &mut lays); lays }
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
