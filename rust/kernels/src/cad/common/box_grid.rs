// 【追加 0.10712】外接矩形の格子の索引。描くときの CadGrid (src/app/formats/cad/cad-grid.ts) と、図面で測るときの BoxGrid
// (src/cad-engine/common/box-grid.ts) の計算をここに移した。0.10711 までの TypeScript は tests/unit/ref/cad-grid-ts.ts・box-grid-ts.ts。
// 考え方は ezpzfile-cad (MIT) の draw2d.ts の prepare・query に従った自前のもの (升 1 つに平均 perCell 個、bigCells を超える升に
// またがる図形は升に入れず毎回比べる)。部品 1 つ (openKernels) に索引 1 つを置いたままにし、query は JS から矩形だけを受け取る。
//   mode 0 (CadGrid): 外接矩形の x0 が NaN の図形 (外接矩形が無い図形は 4 つとも NaN で渡る) はいつも当たる。全体の範囲は NaN の値を除いて広げる。結果は番号の小さい順。
//   mode 1 (BoxGrid): 最小 > 最大 (NaN を含む) の図形は範囲を広げず、毎回比べる。結果は升を回った順 (後ろに大きな図形)。
// 数の扱いは JS と同じ (Math.round・Math.floor・Math.max/min の NaN)。
use std::vec::Vec;
use crate::base::jsnum::js_round;
use crate::OUT_I32;

struct Grid {   // 図形の枠を升に分けた索引 (枠の並び・升の原点と大きさと数・升ごとの図形の番号・どの升にも入れない大きな図形・重なりを除く印)
    bb: Vec<f64>, mode: i32,
    x0: f64, y0: f64, cw: f64, ch: f64, nx: i64, ny: i64, fnx: f64, fny: f64,
    start: Vec<i32>, list: Vec<i32>, big: Vec<i32>, stamp: Vec<u32>, generation: u32,
}
static mut GRID: Option<Grid> = None;

/// JS の ToInt32 (Int32Array に入れたとき)
fn to_i32(v: f64) -> i32 { if !v.is_finite() { 0 } else { v.trunc().rem_euclid(4294967296.0) as u64 as u32 as i32 } }
fn jround(v: f64) -> f64 { if v.is_nan() { v } else { js_round(v) } }   // JS の Math.round と同じ丸め (NaN はそのまま)

impl Grid {
    fn span(&self, i: usize, out: &mut [i64; 4]) -> bool {   // 箱 i の掛かる升の範囲 [左, 右, 下, 上] を out に入れる (箱の範囲が正しくなければ false)
        let (a, b, c, d) = (self.bb[i * 4], self.bb[i * 4 + 1], self.bb[i * 4 + 2], self.bb[i * 4 + 3]);
        if !(a <= c) || !(b <= d) { return false; }
        // JS: cl = v < 0 ? 0 : v > m ? m : v を Int32Array に入れる (NaN は 0。升の数が NaN の壊れた範囲でも同じ値になるように)
        let cl = |v: f64, m: f64| -> i64 { to_i32(if v < 0.0 { 0.0 } else if v > m { m } else { v }) as i64 };
        out[0] = cl(((a - self.x0) / self.cw).floor(), self.fnx - 1.0);
        out[1] = cl(((c - self.x0) / self.cw).floor(), self.fnx - 1.0);
        out[2] = cl(((b - self.y0) / self.ch).floor(), self.fny - 1.0);
        out[3] = cl(((d - self.y0) / self.ch).floor(), self.fny - 1.0);
        true
    }
}

/// bb: n 個の外接矩形 (minX, minY, maxX, maxY) の f64。部品の中に写して持つ
#[unsafe(no_mangle)]
pub unsafe extern "C" fn grid_build(bb: *const f64, n: usize, per_cell: f64, max_side: f64, big_cells: f64, mode: i32) { unsafe {
    let bb: Vec<f64> = if n == 0 { Vec::new() } else { std::slice::from_raw_parts(bb, n * 4).to_vec() };
    build(bb, n, per_cell, max_side, big_cells, mode);
}}
/// 索引を作って部品に置く (cad/common/pick.rs の形の索引も)
pub(crate) unsafe fn build(bb: Vec<f64>, n: usize, per_cell: f64, max_side: f64, big_cells: f64, mode: i32) { unsafe {
    let (mut ex0, mut ey0, mut ex1, mut ey1) = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
    for i in 0..n {
        let o = i * 4;
        if mode == 1 && !(bb[o] <= bb[o + 2] && bb[o + 1] <= bb[o + 3]) { continue; }   // mode 0 は NaN の値だけが比べで外れる (外接矩形の無い図形は 4 つとも NaN で渡る)
        if bb[o] < ex0 { ex0 = bb[o]; } if bb[o + 1] < ey0 { ey0 = bb[o + 1]; }
        if bb[o + 2] > ex1 { ex1 = bb[o + 2]; } if bb[o + 3] > ey1 { ey1 = bb[o + 3]; }
    }
    if !(ex1 >= ex0) || !(ey1 >= ey0) { ex0 = 0.0; ey0 = 0.0; ex1 = 1.0; ey1 = 1.0; }
    let side = jmax(1.0, jmin(max_side, jround((n as f64 / per_cell).sqrt())));
    let w = jmax(ex1 - ex0, 1e-9);
    let h = jmax(ey1 - ey0, 1e-9);
    let nx = if w >= h { side } else { jmax(1.0, jround(side * w / h)) };
    let ny = if w >= h { jmax(1.0, jround(side * h / w)) } else { side };
    // 範囲に無限があると升の数が NaN になる (JS では升の表が空になり、升に入るはずの図形は引けない。同じにする)
    let dead = nx.is_nan() || ny.is_nan();
    let mut g = Grid { bb, mode, x0: ex0, y0: ey0, cw: w / nx, ch: h / ny, nx: if dead { 0 } else { nx as i64 }, ny: if dead { 0 } else { ny as i64 },
        fnx: nx, fny: ny, start: Vec::new(), list: Vec::new(), big: Vec::new(), stamp: vec![0; n], generation: 0 };
    let nc = (g.nx * g.ny) as usize;
    let mut counts = vec![0i32; nc + 1];
    let mut is_big = vec![false; n];
    let mut sp = [0i64; 4];
    for i in 0..n {
        if !g.span(i, &mut sp) || (((sp[1] - sp[0] + 1) * (sp[3] - sp[2] + 1)) as f64) > big_cells { is_big[i] = true; g.big.push(i as i32); continue; }
        if dead { continue; }
        for y in sp[2]..=sp[3] { for x in sp[0]..=sp[1] { counts[(y * g.nx + x + 1) as usize] += 1; } }
    }
    for k in 1..=nc { counts[k] += counts[k - 1]; }
    let mut fill: Vec<i32> = counts[..nc].to_vec();
    let mut list = vec![0i32; counts[nc] as usize];
    for i in 0..n {
        if is_big[i] || dead { continue; }
        g.span(i, &mut sp);
        for y in sp[2]..=sp[3] { for x in sp[0]..=sp[1] { let k = (y * g.nx + x) as usize; list[fill[k] as usize] = i as i32; fill[k] += 1; } }
    }
    g.start = counts; g.list = list;
    GRID = Some(g);
}}

/// JS の Math.max(a, b) (どちらかが NaN なら NaN)
fn jmax(a: f64, b: f64) -> f64 { if a.is_nan() || b.is_nan() { f64::NAN } else { a.max(b) } }
fn jmin(a: f64, b: f64) -> f64 { if a.is_nan() || b.is_nan() { f64::NAN } else { a.min(b) } }   // JS の Math.min と同じ (NaN があれば NaN)

/// 矩形にかかる図形の番号を OUT_I32 に。数を返す (索引が無ければ -1)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn grid_query(min_x: f64, min_y: f64, max_x: f64, max_y: f64) -> i32 { unsafe {
    match query(min_x, min_y, max_x, max_y) {
        None => -1,
        Some(out) => { let c = out.len() as i32; OUT_I32 = out; c }
    }
}}
/// 矩形にかかる番号 (索引が無ければ None)
pub(crate) unsafe fn query(min_x: f64, min_y: f64, max_x: f64, max_y: f64) -> Option<Vec<i32>> { unsafe {
    let g = (*(&raw mut GRID)).as_mut()?;
    g.generation = g.generation.wrapping_add(1);
    if g.generation == 0 { g.stamp.fill(0); g.generation = 1; }
    let generation = g.generation;
    let mut out: Vec<i32> = Vec::new();
    let bb = &g.bb;
    let mode = g.mode;
    let hit = |i: usize| -> bool {
        let o = i * 4;
        if mode == 0 && bb[o].is_nan() { return true; }
        !(bb[o + 2] < min_x || bb[o] > max_x || bb[o + 3] < min_y || bb[o + 1] > max_y)
    };
    let cx0 = jmax(0.0, ((min_x - g.x0) / g.cw).floor());
    let cx1 = jmin(g.fnx - 1.0, ((max_x - g.x0) / g.cw).floor());
    let cy0 = jmax(0.0, ((min_y - g.y0) / g.ch).floor());
    let cy1 = jmin(g.fny - 1.0, ((max_y - g.y0) / g.ch).floor());
    if g.nx > 0 && cx0 <= cx1 && cy0 <= cy1 {
        // cx0・cy0 は 0 以上、cx1・cy1 は nx-1・ny-1 以下 (どちらも整数)
        let (x0, x1, y0, y1) = (cx0 as i64, cx1 as i64, cy0 as i64, cy1 as i64);
        for y in y0..=y1 {
            for x in x0..=x1 {
                let k = (y * g.nx + x) as usize;
                for j in g.start[k]..g.start[k + 1] {
                    let i = g.list[j as usize] as usize;
                    if g.stamp[i] == generation { continue; }
                    g.stamp[i] = generation;
                    if hit(i) { out.push(i as i32); }
                }
            }
        }
    }
    for &i in &g.big { if hit(i as usize) { out.push(i); } }
    if mode == 0 { out.sort_unstable(); }
    Some(out)
}}
