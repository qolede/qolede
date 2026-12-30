// 【追加 0.10812】3D の形 (IFC・STEP・3D メッシュ) の断面の芯: 形を持っておき、切る面ごとに切り口の線とふた (塗り) を作る・画面の点から光線を当てる。
// 画面 (src/app/formats/ifc/ifc-gl.ts の IfcGl) は Worker (formats/ifc/mesh-tools-worker.ts) の中の部品に、描くのと同じ頂点の並び
// (1 頂点 32 バイト: 位置 3f・法線 3f・色 4ub・物の通し番号 1f) と三角形の索引を渡す。部品は位置と三角形と、物ごとの範囲 (三角形の続き) を持つ。
//   ・切り口: 三角形の 3 頂点の面からの符号 (面の上 = 0 より大きい) が分かれる辺で、面との交わりの点を作り、線分にする。
//     辺の 2 点は位置の小さい順に並べてから計算するので、隣の三角形と同じ辺は同じ点になる (つながる)。
//   ・ふた: 物ごとに線分を端点でつないで輪にし、閉じた輪を面の上の 2 次元に移して、入れ子の深さ (偶数 = 外、奇数 = 穴) で組み、
//     earcut (mapbox/earcut の Rust 版) で三角形に割る。閉じない輪 (開いた形) は線だけ。
//   ・光線: 物の範囲の箱で先に省き、三角形と交わる一番近い点 (隠した物と、切って消した側の点は除く)。
// 結果は F32A (線: 1 頂点 x y z 通し番号 面の番号)・F32B (ふた: 同じ形)・U8 (ふたの頂点の色 RGBA)・ST (光線の答え) に置き、JS は mesh_cut_ptr・mesh_cut_len で写す。

static mut POS: Vec<f32> = Vec::new();
static mut TRI: Vec<u32> = Vec::new();
static mut RUNS: Vec<Run> = Vec::new();
static mut F32A: Vec<f32> = Vec::new();
static mut F32B: Vec<f32> = Vec::new();
static mut U8: Vec<u8> = Vec::new();
static mut ST: [f64; 8] = [0.0; 8];

/// 1 つの物の三角形の続き (三角形の番号 t0〜t1)、範囲の箱、色
#[derive(Clone, Copy)]
struct Run { ord: u32, t0: u32, t1: u32, bb: [f32; 6], col: [u8; 4] }

#[allow(static_mut_refs)]
fn pos() -> &'static mut Vec<f32> { unsafe { &mut POS } }   // 頂点の位置の置き場 (POS) を返す
#[allow(static_mut_refs)]
fn tri() -> &'static mut Vec<u32> { unsafe { &mut TRI } }   // 三角形の番号の置き場 (TRI) を返す
#[allow(static_mut_refs)]
fn runs() -> &'static mut Vec<Run> { unsafe { &mut RUNS } }   // 連続する三角形の範囲 (Run) の置き場を返す
#[allow(static_mut_refs)]
fn st() -> &'static mut [f64; 8] { unsafe { &mut ST } }   // 状態の数 (8 個) を返す

/// 結果の並び (0 F32A・1 F32B・2 U8) の位置と長さ
#[unsafe(no_mangle)]
#[allow(static_mut_refs)]
pub unsafe extern "C" fn mesh_cut_ptr(k: u32) -> usize { unsafe { match k { 0 => F32A.as_ptr() as usize, 1 => F32B.as_ptr() as usize, _ => U8.as_ptr() as usize } }}
#[unsafe(no_mangle)]
#[allow(static_mut_refs)]
pub unsafe extern "C" fn mesh_cut_len(k: u32) -> usize { unsafe { match k { 0 => F32A.len(), 1 => F32B.len(), _ => U8.len() } }}   // 置き場 k の長さ (0=F32A・1=F32B・それ以外=U8)
#[unsafe(no_mangle)]
pub extern "C" fn mesh_cut_stat(k: usize) -> f64 { st()[k.min(7)] }   // 光線の答えなどの数の k 番目 (7 を超えたら 7 番目)
/// 結果を放す
#[unsafe(no_mangle)]
pub unsafe extern "C" fn mesh_cut_free() { unsafe { F32A = Vec::new(); F32B = Vec::new(); U8 = Vec::new(); }}
/// 持っている形を全部捨てる
#[unsafe(no_mangle)]
pub unsafe extern "C" fn mesh_cut_reset() { unsafe { POS = Vec::new(); TRI = Vec::new(); RUNS = Vec::new(); mesh_cut_free(); }}
/// 持っている三角形の数
#[unsafe(no_mangle)]
pub extern "C" fn mesh_cut_tris() -> f64 { (tri().len() / 3) as f64 }

/// 描くのと同じ頂点の並び (nv 個 × 32 バイト) と三角形の索引 (ni 個) を足す。足した三角形の数を返す
#[unsafe(no_mangle)]
pub unsafe extern "C" fn mesh_cut_add(data: *const u8, nv: usize, idx: *const u32, ni: usize) -> f64 { unsafe {
    if data.is_null() || idx.is_null() { return 0.0; }
    let d = std::slice::from_raw_parts(data, nv * 32);
    let ix = std::slice::from_raw_parts(idx, ni - ni % 3);
    let f = |v: usize, k: usize| f32::from_le_bytes([d[v * 32 + k * 4], d[v * 32 + k * 4 + 1], d[v * 32 + k * 4 + 2], d[v * 32 + k * 4 + 3]]);
    let (p, t, r) = (pos(), tri(), runs());
    let base = (p.len() / 3) as u32;
    crate::reserve_heap(nv * 12 + ix.len() * 4 + (1 << 16));
    p.reserve(nv * 3);
    for v in 0..nv { p.push(f(v, 0)); p.push(f(v, 1)); p.push(f(v, 2)); }
    t.reserve(ix.len());
    let mut added = 0usize;
    for c in ix.as_chunks::<3>().0 {
        if c.iter().any(|&i| i as usize >= nv) { continue; }   // 壊れた索引は捨てる
        let ord = f(c[0] as usize, 7);
        let ord = if ord.is_finite() && ord >= 0.0 { ord as u32 } else { u32::MAX };
        let tn = (t.len() / 3) as u32;
        let need_new = match r.last() { Some(l) => l.ord != ord || l.t1 != tn, None => true };
        if need_new {
            let v0 = c[0] as usize * 32 + 24;
            r.push(Run { ord, t0: tn, t1: tn, bb: [f32::INFINITY, f32::INFINITY, f32::INFINITY, f32::NEG_INFINITY, f32::NEG_INFINITY, f32::NEG_INFINITY], col: [d[v0], d[v0 + 1], d[v0 + 2], d[v0 + 3]] });
        }
        let run = r.last_mut().unwrap();
        for &i in c {
            let g = base + i;
            t.push(g);
            let q = &p[g as usize * 3..g as usize * 3 + 3];
            for k in 0..3 { if q[k] < run.bb[k] { run.bb[k] = q[k]; } if q[k] > run.bb[k + 3] { run.bb[k + 3] = q[k]; } }
        }
        run.t1 += 1;
        added += 1;
    }
    added as f64
}}

type P3 = [f64; 3];   // 3 次元の点
#[inline]
fn vtx(i: u32) -> P3 { let p = pos(); let k = i as usize * 3; [p[k] as f64, p[k + 1] as f64, p[k + 2] as f64] }   // 頂点 i の位置
#[inline]
fn dot(a: &P3, b: &[f64]) -> f64 { a[0] * b[0] + a[1] * b[1] + a[2] * b[2] }   // 3 次元ベクトルの内積
#[inline]
fn hidden(flags: &[u8], ord: u32) -> bool { (ord as usize) < flags.len() && flags[ord as usize] & 2 != 0 }   // 順番 ord の物が非表示の旗 (2) か

/// 辺 (a, b) と面の交わり。2 点は位置の小さい順に並べてから計算する (隣の三角形と同じ点になるように)
fn cross_pt(a: P3, da: f64, b: P3, db: f64) -> P3 {
    let (a, da, b, db) = if (a[0], a[1], a[2]) <= (b[0], b[1], b[2]) { (a, da, b, db) } else { (b, db, a, da) };
    let t = da / (da - db);
    [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
}

/// 面 n·x = d で切った 1 つの物の線分
fn run_segments(run: &Run, n: &[f64], d: f64, out: &mut Vec<(P3, P3)>) {
    let t = tri();
    for k in run.t0..run.t1 {
        let i = k as usize * 3;
        let v = [vtx(t[i]), vtx(t[i + 1]), vtx(t[i + 2])];
        let s = [dot(&v[0], n) - d, dot(&v[1], n) - d, dot(&v[2], n) - d];
        let up = [s[0] > 0.0, s[1] > 0.0, s[2] > 0.0];
        if up[0] == up[1] && up[1] == up[2] { continue; }
        // 1 つだけ違う側にある頂点 j
        let j = if up[0] != up[1] && up[0] != up[2] { 0 } else if up[1] != up[0] && up[1] != up[2] { 1 } else { 2 };
        let (a, b) = ((j + 1) % 3, (j + 2) % 3);
        let p = cross_pt(v[j], s[j], v[a], s[a]);
        let q = cross_pt(v[j], s[j], v[b], s[b]);
        if p != q { out.push((p, q)); }
    }
}

/// 線分を端点でつないだ輪 (閉じたものだけ)。eps は端点を同じとみなす幅
fn loops(segs: &[(P3, P3)], eps: f64) -> Vec<Vec<P3>> {
    use std::collections::HashMap;
    let key = |p: &P3| ((p[0] / eps).round() as i64, (p[1] / eps).round() as i64, (p[2] / eps).round() as i64);
    let mut at: HashMap<(i64, i64, i64), Vec<usize>> = HashMap::new();
    for (i, s) in segs.iter().enumerate() { at.entry(key(&s.0)).or_default().push(i); at.entry(key(&s.1)).or_default().push(i); }
    let mut used = vec![false; segs.len()];
    let mut out = Vec::new();
    for s0 in 0..segs.len() {
        if used[s0] { continue; }
        used[s0] = true;
        let start = key(&segs[s0].0);
        let mut ring = vec![segs[s0].0, segs[s0].1];
        let mut end = key(&segs[s0].1);
        let mut closed = false;
        for _ in 0..segs.len() {
            if end == start { closed = true; break; }
            let next = at.get(&end).and_then(|l| l.iter().copied().find(|&i| !used[i]));
            let Some(i) = next else { break };
            used[i] = true;
            let (a, b) = (segs[i].0, segs[i].1);
            let far = if key(&a) == end { b } else { a };
            end = key(&far);
            ring.push(far);
        }
        if closed && ring.len() >= 4 { ring.pop(); out.push(ring); }
    }
    out
}

/// 2 次元の点が多角形の中か (偶奇)
fn inside(p: [f64; 2], poly: &[[f64; 2]]) -> bool {
    let mut c = false;
    let n = poly.len();
    let mut j = n - 1;
    for i in 0..n {
        let (a, b) = (poly[i], poly[j]);
        if (a[1] > p[1]) != (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0] { c = !c; }
        j = i;
    }
    c
}
fn area(poly: &[[f64; 2]]) -> f64 {   // 多角形 poly の面積 (符号つき)
    let n = poly.len();
    let mut s = 0.0;
    for i in 0..n { let (a, b) = (poly[i], poly[(i + 1) % n]); s += a[0] * b[1] - b[0] * a[1]; }
    s / 2.0
}

/// 閉じた輪 (面の上) を、入れ子の深さで外と穴に組み、三角形に割る。tris に 3 点ずつ足す
fn fill(rings: &[Vec<P3>], n: &[f64], tris: &mut Vec<P3>) {
    if rings.is_empty() { return; }
    // 面の上の 2 つの向き (u, v)
    let a = if n[0].abs() < 0.9 { [1.0, 0.0, 0.0] } else { [0.0, 1.0, 0.0] };
    let mut u = [n[1] * a[2] - n[2] * a[1], n[2] * a[0] - n[0] * a[2], n[0] * a[1] - n[1] * a[0]];
    let l = (u[0] * u[0] + u[1] * u[1] + u[2] * u[2]).sqrt();
    u = [u[0] / l, u[1] / l, u[2] / l];
    let v = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]];
    let flat: Vec<Vec<[f64; 2]>> = rings.iter().map(|r| r.iter().map(|p| [dot(p, &u), dot(p, &v)]).collect()).collect();
    let m = flat.len();
    let ar: Vec<f64> = flat.iter().map(|f| area(f).abs()).collect();
    // 深さ = ほかの輪の中にある数 (輪の最初の点で調べる)
    // 【変更 0.14101】外枠の外の点は中に無い。先に外枠で除く (小さい輪が多い断面で、全部の組の辺をたどっていた)
  let bx: Vec<[f64; 4]> = flat.iter().map(|f| f.iter().fold([f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY], |b, p| [b[0].min(p[0]), b[1].min(p[1]), b[2].max(p[0]), b[3].max(p[1])])).collect();
  let within = |i: usize, j: usize| { let p = flat[i][0]; let b = bx[j]; !(p[0] < b[0] || p[0] > b[2] || p[1] < b[1] || p[1] > b[3]) && inside(p, &flat[j]) };
  let depth: Vec<usize> = (0..m).map(|i| (0..m).filter(|&j| j != i && ar[j] > ar[i] && within(i, j)).count()).collect();
    let mut holes: Vec<Vec<usize>> = vec![Vec::new(); m];
    for i in 0..m {
        if depth[i] % 2 == 1 {
            // 穴は、それを含む外の輪 (深さが 1 つ浅い) のうち一番小さいものに付ける
            let mut best: Option<usize> = None;
            for j in 0..m {
                if depth[j] + 1 == depth[i] && ar[j] > ar[i] && within(i, j) && best.is_none_or(|b| ar[j] < ar[b]) { best = Some(j); }
            }
            if let Some(b) = best { holes[b].push(i); }
        }
    }
    let mut ec = earcut::Earcut::<f64>::new();
    let mut out: Vec<u32> = Vec::new();
    for i in 0..m {
        if depth[i] % 2 == 1 || flat[i].len() < 3 { continue; }
        let mut pts: Vec<[f64; 2]> = flat[i].clone();
        let mut src: Vec<P3> = rings[i].clone();
        let mut hi: Vec<u32> = Vec::new();
        for &h in &holes[i] { hi.push(pts.len() as u32); pts.extend_from_slice(&flat[h]); src.extend_from_slice(&rings[h]); }
        ec.earcut(pts.iter().copied(), &hi, &mut out);
        for &k in &out { tris.push(src[k as usize]); }
    }
}

/// 面 (n_planes 個、1 つ 4 つの数 nx ny nz d、残す側は n·x <= d) ごとの切り口の線とふた。flags は物ごとの印 (2 = 隠した物は切らない)。
/// caps が 0 ならふたは作らない。線の数 (線分) を返し、ふたの三角形の数は mesh_cut_stat(0)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn mesh_cut_section(planes: *const f64, n_planes: usize, flags: *const u8, n_flags: usize, caps: u32) -> f64 { unsafe {
    let pl = std::slice::from_raw_parts(planes, n_planes * 4);
    let flags: &[u8] = if flags.is_null() { &[] } else { std::slice::from_raw_parts(flags, n_flags) };
    mesh_cut_free();
    #[allow(static_mut_refs)]
    let (la, lb, lc) = (&mut F32A, &mut F32B, &mut U8);
    let mut segs: Vec<(P3, P3)> = Vec::new();
    let mut ctri: Vec<P3> = Vec::new();
    let mut nseg = 0usize;
    let mut ncap = 0usize;
    for (pi, q) in pl.as_chunks::<4>().0.iter().enumerate() {
        let n = &q[0..3];
        let d = q[3];
        if !(n[0] * n[0] + n[1] * n[1] + n[2] * n[2] > 0.0) { continue; }
        for run in runs().iter() {
            if hidden(flags, run.ord) { continue; }
            // 範囲の箱の角が面の両側にあるときだけ見る
            let (mut lo, mut hi) = (f64::INFINITY, f64::NEG_INFINITY);
            for c in 0..8 {
                let p = [run.bb[if c & 1 != 0 { 3 } else { 0 }] as f64, run.bb[if c & 2 != 0 { 4 } else { 1 }] as f64, run.bb[if c & 4 != 0 { 5 } else { 2 }] as f64];
                let s = dot(&p, n) - d;
                lo = lo.min(s); hi = hi.max(s);
            }
            if !(lo <= 0.0 && hi > 0.0) { continue; }
            segs.clear();
            run_segments(run, n, d, &mut segs);
            if segs.is_empty() { continue; }
            let o = run.ord as f32;
            for (a, b) in &segs {
                la.extend_from_slice(&[a[0] as f32, a[1] as f32, a[2] as f32, o, pi as f32, b[0] as f32, b[1] as f32, b[2] as f32, o, pi as f32]);
            }
            nseg += segs.len();
            if caps != 0 {
                let diag = ((run.bb[3] - run.bb[0]) as f64).hypot((run.bb[4] - run.bb[1]) as f64).hypot((run.bb[5] - run.bb[2]) as f64);
                let rings = loops(&segs, (diag * 1e-7).max(1e-9));
                ctri.clear();
                fill(&rings, n, &mut ctri);
                for p in &ctri {
                    lb.extend_from_slice(&[p[0] as f32, p[1] as f32, p[2] as f32, o, pi as f32]);
                    lc.extend_from_slice(&run.col);
                }
                ncap += ctri.len() / 3;
            }
        }
    }
    st()[0] = ncap as f64;
    nseg as f64
}}

/// 光線 (o + t·dir) が当たる一番近い三角形。隠した物と、面 (残す側は n·x <= d) の外の点は除く。
/// 当たれば 1 を返し、mesh_cut_stat(0..7) = t, 点 x y z, 面の法線 x y z (光線に向けた向き), 物の通し番号。当たらなければ 0
#[unsafe(no_mangle)]
pub unsafe extern "C" fn mesh_cut_ray(ox: f64, oy: f64, oz: f64, dx: f64, dy: f64, dz: f64, planes: *const f64, n_planes: usize, flags: *const u8, n_flags: usize) -> u32 { unsafe {
    let pl: &[f64] = if planes.is_null() { &[] } else { std::slice::from_raw_parts(planes, n_planes * 4) };
    let flags: &[u8] = if flags.is_null() { &[] } else { std::slice::from_raw_parts(flags, n_flags) };
    let (o, dir) = ([ox, oy, oz], [dx, dy, dz]);
    let kept = |p: &P3| pl.as_chunks::<4>().0.iter().all(|q| dot(p, &q[0..3]) <= q[3] + 1e-9 * (1.0 + q[3].abs()));
    let mut best = f64::INFINITY;
    let mut hit: Option<(P3, P3, u32)> = None;
    let t = tri();
    for run in runs().iter() {
        if hidden(flags, run.ord) { continue; }
        // 箱と光線 (slab)
        let (mut t0, mut t1) = (0.0f64, best);
        let mut miss = false;
        for k in 0..3 {
            let (a, b) = (run.bb[k] as f64, run.bb[k + 3] as f64);
            if dir[k].abs() < 1e-300 { if o[k] < a || o[k] > b { miss = true; break; } continue; }
            let (mut u, mut v) = ((a - o[k]) / dir[k], (b - o[k]) / dir[k]);
            if u > v { std::mem::swap(&mut u, &mut v); }
            t0 = t0.max(u); t1 = t1.min(v);
            if t0 > t1 { miss = true; break; }
        }
        if miss { continue; }
        for k in run.t0..run.t1 {
            let i = k as usize * 3;
            let (a, b, c) = (vtx(t[i]), vtx(t[i + 1]), vtx(t[i + 2]));
            let e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
            let e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
            let p = [dir[1] * e2[2] - dir[2] * e2[1], dir[2] * e2[0] - dir[0] * e2[2], dir[0] * e2[1] - dir[1] * e2[0]];
            let det = dot(&e1, &p);
            if det.abs() < 1e-300 { continue; }
            let inv = 1.0 / det;
            let s = [o[0] - a[0], o[1] - a[1], o[2] - a[2]];
            let uu = dot(&s, &p) * inv;
            if !(0.0..=1.0).contains(&uu) { continue; }
            let q = [s[1] * e1[2] - s[2] * e1[1], s[2] * e1[0] - s[0] * e1[2], s[0] * e1[1] - s[1] * e1[0]];
            let vv = dot(&dir, &q) * inv;
            if vv < 0.0 || uu + vv > 1.0 { continue; }
            let tt = dot(&e2, &q) * inv;
            if !(tt > 0.0 && tt < best) { continue; }
            let x = [o[0] + dir[0] * tt, o[1] + dir[1] * tt, o[2] + dir[2] * tt];
            if !kept(&x) { continue; }
            let mut nn = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
            let l = (nn[0] * nn[0] + nn[1] * nn[1] + nn[2] * nn[2]).sqrt();
            if !(l > 0.0) { continue; }
            nn = [nn[0] / l, nn[1] / l, nn[2] / l];
            if dot(&nn, &dir) > 0.0 { nn = [-nn[0], -nn[1], -nn[2]]; }
            best = tt;
            hit = Some((x, nn, run.ord));
        }
    }
    match hit {
        Some((x, nn, ord)) => { *st() = [best, x[0], x[1], x[2], nn[0], nn[1], nn[2], ord as f64]; 1 }
        None => 0,
    }
}}

/// 【追加 0.10813】物の縁の線 (折れ目と開いた縁)。渡した三角形の束 (mesh_cut_add と同じ並び) だけを見て、F32A に線分を置き、本数を返す。
/// 同じ物 (通し番号) の中で、位置の同じ頂点をまとめ (範囲の対角の 100 万分の 1 で丸める)、辺を共有する三角形の面の向きの
/// なす角の cos が cos_max より小さい辺 (折れ目)、三角形が 1 つしかない辺 (開いた縁)、3 つ以上の辺 (向きが違うものがあれば) を出す。
/// 平らな面を割った三角形の間の辺・なめらかな曲面の細かい辺は出さない。線分は [x y z 通し番号 -1] × 2 (面の番号 -1 = どの面でも切る)。
#[unsafe(no_mangle)]
#[allow(static_mut_refs)]
pub unsafe extern "C" fn mesh_cut_edges(data: *const u8, nv: usize, idx: *const u32, ni: usize, cos_max: f64) -> f64 { unsafe {
    F32A = Vec::new();
    if data.is_null() || idx.is_null() || nv == 0 { return 0.0; }
    let d = std::slice::from_raw_parts(data, nv * 32);
    let ix = std::slice::from_raw_parts(idx, ni - ni % 3);
    let f = |v: usize, k: usize| f32::from_le_bytes([d[v * 32 + k * 4], d[v * 32 + k * 4 + 1], d[v * 32 + k * 4 + 2], d[v * 32 + k * 4 + 3]]) as f64;
    let p = |v: usize| -> P3 { [f(v, 0), f(v, 1), f(v, 2)] };
    // 範囲と丸めの幅
    let (mut lo, mut hi) = ([f64::INFINITY; 3], [f64::NEG_INFINITY; 3]);
    for v in 0..nv { let q = p(v); for k in 0..3 { if q[k].is_finite() { lo[k] = lo[k].min(q[k]); hi[k] = hi[k].max(q[k]); } } }
    if !(hi[0] >= lo[0]) { return 0.0; }
    let diag = ((hi[0] - lo[0]).powi(2) + (hi[1] - lo[1]).powi(2) + (hi[2] - lo[2]).powi(2)).sqrt();
    let eps = (diag * 1e-6).max(1e-12);
    // 頂点をまとめる (丸めた位置で並べ、同じ位置に同じ番号)
    crate::reserve_heap(nv * 32 + ix.len() * 24 + (1 << 16));
    let mut qs: Vec<([i64; 3], u32)> = (0..nv).map(|v| {
        let q = p(v);
        ([((q[0] - lo[0]) / eps).round() as i64, ((q[1] - lo[1]) / eps).round() as i64, ((q[2] - lo[2]) / eps).round() as i64], v as u32)
    }).collect();
    qs.sort_unstable();
    let mut weld = vec![0u32; nv];
    let mut id = 0u32;
    for i in 0..qs.len() {
        if i > 0 && qs[i].0 != qs[i - 1].0 { id += 1; }
        weld[qs[i].1 as usize] = id;
    }
    drop(qs);
    // 三角形の面の向き (面積 0 の三角形は使わない)
    let nt = ix.len() / 3;
    let mut nrm: Vec<[f32; 3]> = Vec::with_capacity(nt);
    let mut edges: Vec<(u32, u32, u32, u32)> = Vec::with_capacity(nt * 3);
    for t in 0..nt {
        let (a, b, c) = (ix[t * 3] as usize, ix[t * 3 + 1] as usize, ix[t * 3 + 2] as usize);
        if a >= nv || b >= nv || c >= nv { nrm.push([0.0; 3]); continue; }
        let (pa, pb, pc) = (p(a), p(b), p(c));
        let e1 = [pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]];
        let e2 = [pc[0] - pa[0], pc[1] - pa[1], pc[2] - pa[2]];
        let n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
        let l = (n[0] * n[0] + n[1] * n[1] + n[2] * n[2]).sqrt();
        if !(l > 0.0) || !l.is_finite() { nrm.push([0.0; 3]); continue; }
        nrm.push([(n[0] / l) as f32, (n[1] / l) as f32, (n[2] / l) as f32]);
        let ord = f(a, 7);
        let ord = if ord.is_finite() && ord >= 0.0 { ord as u32 } else { u32::MAX };
        let w = [weld[a], weld[b], weld[c]];
        for k in 0..3 {
            let (u, v) = (w[k], w[(k + 1) % 3]);
            if u == v { continue; }
            edges.push((ord, u.min(v), u.max(v), (t * 3 + k) as u32));
        }
    }
    edges.sort_unstable();
    let out = &mut F32A;
    let mut emit = |slot: u32, ord: u32| {
        let t = slot as usize / 3;
        let k = slot as usize % 3;
        let (a, b) = (ix[t * 3 + k] as usize, ix[t * 3 + (k + 1) % 3] as usize);
        let o = if ord == u32::MAX { -1.0 } else { ord as f32 };
        let (pa, pb) = (p(a), p(b));
        out.extend_from_slice(&[pa[0] as f32, pa[1] as f32, pa[2] as f32, o, -1.0, pb[0] as f32, pb[1] as f32, pb[2] as f32, o, -1.0]);
    };
    let mut i = 0;
    while i < edges.len() {
        let mut j = i + 1;
        while j < edges.len() && edges[j].0 == edges[i].0 && edges[j].1 == edges[i].1 && edges[j].2 == edges[i].2 { j += 1; }
        let n0 = nrm[edges[i].3 as usize / 3];
        let show = j - i == 1 || (i + 1..j).any(|m| {
            let n = nrm[edges[m].3 as usize / 3];
            ((n0[0] * n[0] + n0[1] * n[1] + n0[2] * n[2]) as f64) < cos_max
        });
        if show { emit(edges[i].3, edges[i].0); }
        i = j;
    }
    (out.len() / 10) as f64
}}
