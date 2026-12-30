// 【追加 0.9801】3D Studio (.3ds) の物ごとの形の芯: 面ごとの法線、スムージンググループの頂点の法線 (隣り合う面の和)、
// 材質の組ごとの三角形の位置・法線・テクスチャーの座標。src/mesh/tds.ts の read3ds の emit の回り (0.1168〜0.9800) をそのまま写した。
// 移す前の TypeScript は tests/unit/ref/tds-ts.ts に凍結し、試験 wasm-kernels-9801 が比べる。塊 (チャンク) の木を読むのは tds_read.rs。
use crate::mesh::build::hypot3;

struct Tds { v: Vec<f32>, f: Vec<u16>, sg: Option<Vec<u32>>, nv: usize, nf: usize, fnrm: Vec<f32>, adj_start: Vec<u32>, adj: Vec<u32>,   // 3DS の物 1 つの芯 (頂点・面・滑らかさの組・面の法線・頂点の隣の面) と、作った三角形
             pos: Vec<f32>, nrm: Vec<f32>, uv: Vec<f32>, skipped: f64 }
static mut T: Option<Tds> = None;
#[allow(static_mut_refs)]
fn st() -> &'static mut Tds { unsafe { T.as_mut().expect("tds_obj が先") } }   // 読み込んだ 3DS の置き場 (tds_obj が先に呼ばれていること)

/// 物を 1 つ置く (頂点 nv 個の xyz・面 nf 個の a b c 印・スムージンググループ (無ければ 0))。面の法線と頂点 → 面の隣り合いを作る
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tds_obj(v: *const f32, nv: usize, f: *const u16, nf: usize, sg: *const u32) { unsafe {
    let v = if nv == 0 { Vec::new() } else { std::slice::from_raw_parts(v, nv * 3).to_vec() };
    let f = if nf == 0 { Vec::new() } else { std::slice::from_raw_parts(f, nf * 4).to_vec() };
    let sg = if sg.is_null() { None } else { Some(if nf == 0 { Vec::new() } else { std::slice::from_raw_parts(sg, nf).to_vec() }) };
    let mut fnrm = vec![0f32; nf * 3];
    let p = |i: usize| v[i] as f64;
    for k in 0..nf {
        let (a, b, c) = (f[k * 4] as usize, f[k * 4 + 1] as usize, f[k * 4 + 2] as usize);
        if a >= nv || b >= nv || c >= nv { continue; }
        let (ux, uy, uz) = (p(b * 3) - p(a * 3), p(b * 3 + 1) - p(a * 3 + 1), p(b * 3 + 2) - p(a * 3 + 2));
        let (vx, vy, vz) = (p(c * 3) - p(a * 3), p(c * 3 + 1) - p(a * 3 + 1), p(c * 3 + 2) - p(a * 3 + 2));
        let (nx, ny, nz) = (uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
        let l = hypot3(nx, ny, nz);
        let l = if l == 0.0 || l.is_nan() { 1.0 } else { l };
        fnrm[k * 3] = (nx / l) as f32; fnrm[k * 3 + 1] = (ny / l) as f32; fnrm[k * 3 + 2] = (nz / l) as f32;
    }
    let (mut adj_start, mut adj) = (Vec::new(), Vec::new());
    if sg.is_some() {
        adj_start = vec![0u32; nv + 1];
        for k in 0..nf { for j in 0..3 { let x = f[k * 4 + j] as usize; if x < nv { adj_start[x + 1] += 1; } } }
        for i in 0..nv { adj_start[i + 1] += adj_start[i]; }
        adj = vec![0u32; adj_start[nv] as usize];
        let mut fill: Vec<u32> = adj_start[..nv].to_vec();
        for k in 0..nf { for j in 0..3 { let x = f[k * 4 + j] as usize; if x < nv { adj[fill[x] as usize] = k as u32; fill[x] += 1; } } }
    }
    T = Some(Tds { v, f, sg, nv, nf, fnrm, adj_start, adj, pos: Vec::new(), nrm: Vec::new(), uv: Vec::new(), skipped: 0.0 });
}}

/// 面の並び list (n 個) を三角形にする (JS の emit)。uv が要るとき (want) は tex (頂点ごとの u v、無ければ 0) と xf (拡大・移動)。
/// 結果は tds_ptr・tds_len (0 位置・1 法線・2 uv)、飛ばした面の数は tds_skipped
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tds_emit(list: *const u32, n: usize, want: u32, tex: *const f32, ntex: usize, x0: f64, x1: f64, x2: f64, x3: f64) { unsafe {
    let s = st();
    let list = if n == 0 { &[][..] } else { std::slice::from_raw_parts(list, n) };
    let tex = if tex.is_null() || ntex == 0 { None } else { Some(std::slice::from_raw_parts(tex, ntex)) };
    s.pos.clear(); s.nrm.clear(); s.uv.clear(); s.skipped = 0.0;
    let (nv, nf) = (s.nv, s.nf);
    for &fi in list {
        let fi = fi as usize;
        if fi >= nf { continue; }
        let f4 = &s.f[fi * 4..fi * 4 + 4];
        if f4[0] as usize >= nv || f4[1] as usize >= nv || f4[2] as usize >= nv { s.skipped += 1.0; continue; }
        for k in 0..3 {
            let v = f4[k] as usize;
            s.pos.extend_from_slice(&s.v[v * 3..v * 3 + 3]);
            let (mut nx, mut ny, mut nz) = (s.fnrm[fi * 3] as f64, s.fnrm[fi * 3 + 1] as f64, s.fnrm[fi * 3 + 2] as f64);
            if let Some(sg) = &s.sg
                && sg[fi] != 0 {
                    nx = 0.0; ny = 0.0; nz = 0.0;
                    for q in s.adj_start[v]..s.adj_start[v + 1] {
                        let g = s.adj[q as usize] as usize;
                        if g == fi || (sg[g] & sg[fi]) != 0 { nx += s.fnrm[g * 3] as f64; ny += s.fnrm[g * 3 + 1] as f64; nz += s.fnrm[g * 3 + 2] as f64; }
                    }
                }
            s.nrm.push(nx as f32); s.nrm.push(ny as f32); s.nrm.push(nz as f32);
            if want != 0 {
                let (u, w) = match tex { Some(t) if v * 2 + 1 < t.len() => {
                    let (a, b) = (x0 * t[v * 2] as f64 + x1, x2 * t[v * 2 + 1] as f64 + x3);
                    (if a.is_finite() { a } else { 0.0 }, if b.is_finite() { 1.0 - b } else { 0.0 })
                } _ => (0.0, 0.0) };
                s.uv.push(u as f32); s.uv.push(w as f32);
            }
        }
    }
}}
#[unsafe(no_mangle)]
pub extern "C" fn tds_ptr(k: u32) -> usize { let s = st(); match k { 0 => s.pos.as_ptr() as usize, 1 => s.nrm.as_ptr() as usize, _ => s.uv.as_ptr() as usize } }   // 種類 k (位置・法線・UV) の並びの先頭の位置
#[unsafe(no_mangle)]
pub extern "C" fn tds_len(k: u32) -> usize { let s = st(); match k { 0 => s.pos.len(), 1 => s.nrm.len(), _ => s.uv.len() } }   // 種類 k (位置・法線・UV) の並びの長さ
#[unsafe(no_mangle)]
pub extern "C" fn tds_skipped() -> f64 { st().skipped }   // 読み飛ばした数
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tds_free() { unsafe { T = None; }}   // 読み込んだ 3DS を捨てる
