// 【追加 0.9791】3D メッシュの組み立ての芯: GeomBuilder.addMesh (三角形を出力の座標にして入れ物に足す)、finish の倍率と範囲、
// 目立つ辺 (featureEdges)、2 進の STL の三角形の読み。src/mesh/common.ts (0.1168〜0.9790) と src/mesh/stl.ts の readBinary をそのまま写した。
// 移す前の TypeScript は tests/unit/ref/mesh-common-ts.ts・stl-ts.ts に凍結し、試験 wasm-kernels-9791 が結果を比べる。
// 入れ物・要素・範囲 (ranges)・知らせは JS が持つ。ここは 1 回の呼び出しの分の位置・法線・uv・添字を OUT に作り、JS が入れ物へ写す。
// 数の扱いは JS と同じにする: 計算は f64、Float32Array へは f64 → f32 の丸め、Uint32Array へは ToUint32 (小数は 0 の方へ切る・数でなければ 0)。
// 配列の外・小数の添字は JS の undefined と同じく NaN。Math.hypot は V8 と同じ手順で計算する (hypot3)。

/// JS の Math.hypot(x, y, z) (V8 の builtins の math.tq と同じ手順: 一番大きい絶対値で割り、Kahan の足し方で 2 乗を足して sqrt して掛ける)。
/// 1 ビットも同じ値になることは試験 wasm-kernels-9791 の hypot の比べで確かめる (0.9791 の作り始めは JS の Math.hypot を呼んでいたが、呼ぶ手間で遅かった)
#[inline]
pub(crate) fn hypot3(x: f64, y: f64, z: f64) -> f64 {
    let a = [x.abs(), y.abs(), z.abs()];
    let mut max = 0.0f64;
    for v in a { if v > max { max = v; } }
    if max == f64::INFINITY { return f64::INFINITY; }
    if x.is_nan() || y.is_nan() || z.is_nan() { return f64::NAN; }
    if max == 0.0 { return 0.0; }
    let (mut sum, mut comp) = (0.0f64, 0.0f64);
    for v in a {
        let n = v / max;
        let summand = n * n - comp;
        let pre = sum + summand;
        comp = (pre - sum) - summand;
        sum = pre;
    }
    sum.sqrt() * max
}
/// 試験用: Math.hypot と比べる
#[unsafe(no_mangle)]
pub extern "C" fn mesh_hypot(x: f64, y: f64, z: f64) -> f64 { hypot3(x, y, z) }

const F32_MAX: f64 = 3.4028234663852886e38;
#[inline]
fn fits(p: &[f64; 3]) -> bool { p[0].abs() <= F32_MAX && p[1].abs() <= F32_MAX && p[2].abs() <= F32_MAX }   // 座標が f32 に収まる大きさか

/// JS の ToUint32 (Uint32Array に入れるとき)
#[inline]
pub(crate) fn to_u32(v: f64) -> u32 {
    if (0.0..4294967296.0).contains(&v) { return v as u32; }   // よくある所は割り算なしで (as は 0 の方へ切る)
    if !v.is_finite() { return 0; }
    v.trunc().rem_euclid(4294967296.0) as u64 as u32
}
/// JS の ToInt32
#[inline]
fn to_i32(v: f64) -> i32 {
    if v > -2147483649.0 && v < 2147483648.0 { return v as i32; }   // よくある所は割り算なしで
    if !v.is_finite() { return 0; }
    v.trunc().rem_euclid(4294967296.0) as u64 as u32 as i32
}
/// JS の Math.round
#[inline]
fn js_round(v: f64) -> f64 {
    if !v.is_finite() { return v; }
    let f = v.floor();
    let r = if v - f >= 0.5 { f + 1.0 } else { f };
    if r == 0.0 && v.is_sign_negative() { -0.0 } else { r }
}

struct Out {   // 作った面と線の並び (位置・法線・貼り付けの座標・番号・稜線・STL)
    pos: Vec<f32>,
    nrm: Vec<f32>,
    uv: Vec<f32>,
    idx: Vec<u32>,
    edges: Vec<f32>,
    stl: Vec<f32>,
    skipped: f64,
}
static mut O: Out = Out { pos: Vec::new(), nrm: Vec::new(), uv: Vec::new(), idx: Vec::new(), edges: Vec::new(), stl: Vec::new(), skipped: 0.0 };
#[allow(static_mut_refs)]
fn o() -> &'static mut Out { unsafe { &mut O } }   // 出力の置き場 (O) を返す

/// JS の ArrayLike<number> の読み (位置・法線・uv・添字)
enum Src<'a> { F32(&'a [f32]), F64(&'a [f64]), U32(&'a [u32]) }
impl Src<'_> {
    #[inline]
    fn len(&self) -> usize { match self { Src::F32(a) => a.len(), Src::F64(a) => a.len(), Src::U32(a) => a.len() } }   // 数の並びの長さ
    /// 整数の番地 (範囲の中と分かっている)
    #[inline]
    fn at(&self, i: usize) -> f64 { match self { Src::F32(a) => a[i] as f64, Src::F64(a) => a[i], Src::U32(a) => a[i] as f64 } }
    /// a[j] (j は数。小数・負・外なら undefined → NaN)
    #[inline]
    fn get(&self, j: f64) -> f64 {
        if j >= 0.0 && j < self.len() as f64 && j.fract() == 0.0 { self.at(j as usize) } else { f64::NAN }
    }
}
unsafe fn src<'a>(p: usize, ty: u32, n: usize) -> Option<Src<'a>> { unsafe {   // JS から渡された (位置, 個数) を型 ty の並びとして見る (位置 0 は None)
    if p == 0 { return None; }
    Some(match ty {
        0 => Src::F32(if n == 0 { &[] } else { std::slice::from_raw_parts(p as *const f32, n) }),
        1 => Src::F64(if n == 0 { &[] } else { std::slice::from_raw_parts(p as *const f64, n) }),
        _ => Src::U32(if n == 0 { &[] } else { std::slice::from_raw_parts(p as *const u32, n) }),
    })
}}

struct Ctx<'a> { pos: Src<'a>, m: Option<&'a [f64]> }   // 頂点の並びと、かける行列
impl Ctx<'_> {
    /// 頂点 i (数) を出力の座標に (JS の tp)
    #[inline]
    fn tp(&self, i: f64) -> [f64; 3] {
        let (x, y, z) = (self.pos.get(i * 3.0), self.pos.get(i * 3.0 + 1.0), self.pos.get(i * 3.0 + 2.0));
        self.xf(x, y, z)
    }
    #[inline]
    fn tpi(&self, i: usize) -> [f64; 3] {   // i 番目の三角形の頂点の位置
        let (x, y, z) = (self.pos.at(i * 3), self.pos.at(i * 3 + 1), self.pos.at(i * 3 + 2));
        self.xf(x, y, z)
    }
    #[inline]
    fn xf(&self, x: f64, y: f64, z: f64) -> [f64; 3] {   // 点 (x, y, z) に変換 (行列) をかける
        match self.m {
            Some(m) => [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]],
            None => [x, y, z],
        }
    }
}
#[inline]
fn grow_box(bx: &mut [f64], p: &[f64; 3]) {   // 外枠 bx を点 p が入るように広げる
    if p[0] < bx[0] { bx[0] = p[0]; } if p[1] < bx[1] { bx[1] = p[1]; } if p[2] < bx[2] { bx[2] = p[2]; }
    if p[0] > bx[3] { bx[3] = p[0]; } if p[1] > bx[4] { bx[4] = p[1]; } if p[2] > bx[5] { bx[5] = p[2]; }
}
#[inline]
fn push3(v: &mut Vec<f32>, a: f64, b: f64, c: f64) { v.push(a as f32); v.push(b as f32); v.push(c as f32); }   // 3 つの数を f32 で足す

/// GeomBuilder.addMesh の本体。pos・nrm・idx・uv は JS が置いた並び (pos_ty 0 f32・1 f64、idx_ty 0 なし・1 f64・2 u32、nrm・uv は f64、無ければ 0)。
/// mat は 32 個の f64 (行列 m と法線の行列 nm) か 0。base は入れ物の今の頂点の数。bx は要素の範囲 (min xyz・max xyz、読み書き)。
/// 足した三角形の数を返し、OUT に位置・法線・uv (want_uv のとき)・添字を作る。飛ばした面の数は mesh_skipped
#[unsafe(no_mangle)]
pub unsafe extern "C" fn mesh_add(pos: usize, pos_ty: u32, pos_len: usize, nrm: usize, nrm_len: usize, idx: usize, idx_ty: u32, idx_len: usize,
                                  uv: usize, uv_len: usize, want_uv: u32, mat: usize, base: f64, bx: *mut f64) -> u32 { unsafe {
    let out = o();
    out.pos.clear(); out.nrm.clear(); out.uv.clear(); out.idx.clear(); out.skipped = 0.0;
    let pos = src(pos, pos_ty, pos_len).unwrap_or(Src::F64(&[]));
    let nrm = src(nrm, 1, nrm_len);
    let idx = src(idx, if idx_ty == 2 { 2 } else { 1 }, idx_len).filter(|_| idx_ty != 0);
    let uv = src(uv, 1, uv_len);
    // 【変更 0.11972】法線の行列 (左上の 3×3 の逆行列の転置)・裏返しもここで (0.11971 までは JS の invert・det3)
    let mm = if mat == 0 { None } else {
        let m: crate::mesh::fbx_read::Mat4 = *(mat as *const crate::mesh::fbx_read::Mat4);
        let inv = crate::mesh::fbx_read::invert(&m);
        let mut a = [0.0; 32];
        a[..16].copy_from_slice(&m);
        for c in 0..3 { for r in 0..3 { a[16 + c * 4 + r] = inv[r * 4 + c]; } }
        Some(a)
    };
    let bx = std::slice::from_raw_parts_mut(bx, 6);
    let nv = pos.len() / 3;
    let ntri = match &idx { Some(a) => a.len() / 3, None => nv / 3 };
    let mm = mm.as_ref();
    let cx = Ctx { pos, m: mm.map(|a| &a[..16]) };
    let nm = mm.map(|a| &a[16..]);
    let flip = mm.is_some_and(|m| m[0] * (m[5] * m[10] - m[9] * m[6]) - m[4] * (m[1] * m[10] - m[9] * m[2]) + m[8] * (m[1] * m[6] - m[5] * m[2]) < 0.0);   // 行列式が負 = 裏返し
    let want_uv = want_uv != 0;
    // 頂点 i の uv を足す (数でない値・座標の無いメッシュは 0)
    let push_uv = |out: &mut Out, i: f64| {
        if !want_uv { return; }
        if let Some(u) = &uv {
            let (u0, v0) = (u.get(i * 2.0), u.get(i * 2.0 + 1.0));
            out.uv.push(if u0.is_finite() { u0 as f32 } else { 0.0 });
            out.uv.push(if v0.is_finite() { v0 as f32 } else { 0.0 });
        } else { out.uv.push(0.0); out.uv.push(0.0); }
    };
    let tri = |t: usize| -> (f64, f64, f64) {
        match &idx { Some(a) => (a.at(t * 3), a.at(t * 3 + 1), a.at(t * 3 + 2)), None => ((t * 3) as f64, (t * 3 + 1) as f64, (t * 3 + 2) as f64) }
    };
    let nvf = nv as f64;
    let bad_ix = |i0: f64, i1: f64, i2: f64| i0 >= nvf || i1 >= nvf || i2 >= nvf || i0 < 0.0 || i1 < 0.0 || i2 < 0.0 || i0 == i1 || i1 == i2 || i0 == i2;
    let mut added = 0u32;
    if let Some(nr) = &nrm {
        out.pos.reserve(nv * 3); out.nrm.reserve(nv * 3);
        let mut bad_v: Option<Vec<u8>> = None;
        for i in 0..nv {
            let mut p = cx.tpi(i);
            if !p[0].is_finite() || !p[1].is_finite() || !p[2].is_finite() || !fits(&p) {
                p = [0.0; 3];
                bad_v.get_or_insert_with(|| vec![0u8; nv])[i] = 1;
            } else { grow_box(bx, &p); }
            push3(&mut out.pos, p[0], p[1], p[2]);
            let (mut nx, mut ny, mut nz) = (nr.at(i * 3), nr.at(i * 3 + 1), nr.at(i * 3 + 2));
            if let Some(n) = nm {
                let a = n[0] * nx + n[4] * ny + n[8] * nz;
                let b = n[1] * nx + n[5] * ny + n[9] * nz;
                let c = n[2] * nx + n[6] * ny + n[10] * nz;
                nx = a; ny = b; nz = c;
            }
            let l = hypot3(nx, ny, nz);
            if l > 0.0 && l < f64::INFINITY { push3(&mut out.nrm, nx / l, ny / l, nz / l); } else { push3(&mut out.nrm, 0.0, 0.0, 1.0); }
            push_uv(out, i as f64);
        }
        out.idx.reserve(ntri * 3);
        let is_bad = |b: &Vec<u8>, i: f64| i >= 0.0 && i < nvf && i.fract() == 0.0 && b[i as usize] != 0;
        for t in 0..ntri {
            let (i0, mut i1, mut i2) = tri(t);
            if bad_ix(i0, i1, i2) { out.skipped += 1.0; continue; }
            if let Some(b) = &bad_v && (is_bad(b, i0) || is_bad(b, i1) || is_bad(b, i2)) { out.skipped += 1.0; continue; }
            if flip { std::mem::swap(&mut i1, &mut i2); }
            out.idx.push(to_u32(base + i0)); out.idx.push(to_u32(base + i1)); out.idx.push(to_u32(base + i2));
            added += 1;
        }
    } else {
        // 面ごとの法線 (平らな陰): 添字を外して並べ直す
        out.pos.reserve(ntri * 9); out.nrm.reserve(ntri * 9); out.idx.reserve(ntri * 3);
        for t in 0..ntri {
            let (i0, mut i1, mut i2) = tri(t);
            if bad_ix(i0, i1, i2) { out.skipped += 1.0; continue; }
            if flip { std::mem::swap(&mut i1, &mut i2); }
            let (a, b, c) = (cx.tp(i0), cx.tp(i1), cx.tp(i2));
            if !(a[0] + a[1] + a[2] + b[0] + b[1] + b[2] + c[0] + c[1] + c[2]).is_finite() || !fits(&a) || !fits(&b) || !fits(&c) { out.skipped += 1.0; continue; }
            let (ux, uy, uz, vx, vy, vz) = (b[0] - a[0], b[1] - a[1], b[2] - a[2], c[0] - a[0], c[1] - a[1], c[2] - a[2]);
            let (mut nx, mut ny, mut nz) = (uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
            let l = hypot3(nx, ny, nz);
            if l > 0.0 { nx /= l; ny /= l; nz /= l; } else { nx = 0.0; ny = 0.0; nz = 1.0; }
            let b0 = base + (out.pos.len() / 3) as f64;
            for q in [&a, &b, &c] { push3(&mut out.pos, q[0], q[1], q[2]); push3(&mut out.nrm, nx, ny, nz); grow_box(bx, q); }
            if want_uv { push_uv(out, i0); push_uv(out, i1); push_uv(out, i2); }
            out.idx.push(to_u32(b0)); out.idx.push(to_u32(b0 + 1.0)); out.idx.push(to_u32(b0 + 2.0));
            added += 1;
        }
    }
    added
}}

/// 飛ばした面の数 (直前の mesh_add)
#[unsafe(no_mangle)]
pub extern "C" fn mesh_skipped() -> f64 { o().skipped }

/// 結果の並びの位置と長さ (0 位置・1 法線・2 uv は f32、3 添字は u32、4 目立つ辺・5 STL の位置は f32)
#[unsafe(no_mangle)]
pub extern "C" fn mesh_out_ptr(kind: u32) -> usize {
    let out = o();
    match kind { 0 => out.pos.as_ptr() as usize, 1 => out.nrm.as_ptr() as usize, 2 => out.uv.as_ptr() as usize, 3 => out.idx.as_ptr() as usize, 4 => out.edges.as_ptr() as usize, _ => out.stl.as_ptr() as usize }
}
#[unsafe(no_mangle)]
pub extern "C" fn mesh_out_len(kind: u32) -> usize {   // 出力 kind の長さ
    let out = o();
    match kind { 0 => out.pos.len(), 1 => out.nrm.len(), 2 => out.uv.len(), 3 => out.idx.len(), 4 => out.edges.len(), _ => out.stl.len() }
}
/// 結果の置き場を放す
#[unsafe(no_mangle)]
pub extern "C" fn mesh_free() {
    let out = o();
    *out = Out { pos: Vec::new(), nrm: Vec::new(), uv: Vec::new(), idx: Vec::new(), edges: Vec::new(), stl: Vec::new(), skipped: 0.0 };
}

/// finish の倍率と範囲: 位置 (f32) に s を掛け (s が 1 なら掛けない)、範囲 bx (min xyz・max xyz) を広げる
#[unsafe(no_mangle)]
pub unsafe extern "C" fn mesh_scale_box(pos: *mut f32, n: usize, s: f64, bx: *mut f64) { unsafe {
    let p = if n == 0 { &mut [][..] } else { std::slice::from_raw_parts_mut(pos, n) };
    let bx = std::slice::from_raw_parts_mut(bx, 6);
    if s != 1.0 { for v in p.iter_mut() { *v = (*v as f64 * s) as f32; } }
    for (i, v) in p.iter().enumerate() {
        let (v, k) = (*v as f64, i % 3);
        if v < bx[k] { bx[k] = v; }
        if v > bx[k + 3] { bx[k + 3] = v; }
    }
}}

/// 【追加 0.11972】線分 (x0, y0, z0, x1, y1, z1 …) の n 個の数を、行列 m (0 なら無し) で出力の座標に。端が数でない (NaN・無限大・単精度に入らない) 線分は入れない。RESULT に f32
#[unsafe(no_mangle)]
pub unsafe extern "C" fn mesh_lines(p: *const f64, n: usize, m: *const f64) { unsafe {
    let m = if m.is_null() { None } else { Some(std::slice::from_raw_parts(m, 16)) };
    let mut o = Vec::new();
    for q in (if n == 0 { &[][..] } else { std::slice::from_raw_parts(p, n) }).as_chunks::<6>().0 {
        let at = |x: f64, y: f64, z: f64| match m {
            Some(m) => [0, 1, 2].map(|k| m[k] * x + m[k + 4] * y + m[k + 8] * z + m[k + 12]),
            None => [x, y, z],
        };
        let (a, b) = (at(q[0], q[1], q[2]), at(q[3], q[4], q[5]));
        if !(a[0] + a[1] + a[2] + b[0] + b[1] + b[2]).is_finite() || !fits(&a) || !fits(&b) { continue; }
        for v in a.iter().chain(&b) { o.extend_from_slice(&(*v as f32).to_le_bytes()); }
    }
    crate::set_result(o);
}}
/// 【追加 0.11972】線の点の数 n 個に倍率 s を掛け (f32 で書き直す)、掛けた値 (丸める前) で範囲 bx を広げる
#[unsafe(no_mangle)]
pub unsafe extern "C" fn mesh_lines_box(p: *mut f32, n: usize, s: f64, bx: *mut f64) { unsafe {
    let bx = std::slice::from_raw_parts_mut(bx, 6);
    for (i, q) in (if n == 0 { &mut [][..] } else { std::slice::from_raw_parts_mut(p, n) }).iter_mut().enumerate() {
        let (v, k) = (*q as f64 * s, i % 3);
        *q = v as f32;
        if v < bx[k] { bx[k] = v; }
        if v > bx[k + 3] { bx[k + 3] = v; }
    }
}}

/// 2 進の STL の三角形 n 個 (記録は data から 50 バイトずつ、頂点は記録の 12 バイト目から f32 の 9 個) を位置の並び (OUT の 5) に
#[unsafe(no_mangle)]
pub unsafe extern "C" fn mesh_stl(data: *const u8, n: usize) -> usize { unsafe {
    let d = crate::bytes(data, n * 50);
    let out = o();
    out.stl.clear();
    out.stl.reserve(n * 9);
    for r in d.as_chunks::<50>().0 {
        for k in 0..9 { let o = 12 + k * 4; out.stl.push(f32::from_le_bytes([r[o], r[o + 1], r[o + 2], r[o + 3]])); }
    }
    out.stl.as_ptr() as usize
}}

/// 目立つ辺 (JS の featureEdges): 位置で頂点をまとめ、境界の辺と、面どうしの角度が限りより鋭い辺を OUT の 4 に (線分の端の xyz を 2 つずつ)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn mesh_edges(pos: *const f32, npos: usize, idx: *const u32, nidx: usize, cos_lim: f64) -> usize { unsafe {
    let out = o();
    out.edges.clear();
    let nv = npos / 3;
    if nv == 0 { return 0; }
    crate::reserve_heap(nv * 28 + nidx * 24 + (1 << 16));   // 【0.9801】表の分を先に伸ばす (memory.grow のごみ集めを減らす)
    let pos = std::slice::from_raw_parts(pos, npos);
    let idx = if nidx == 0 { &[][..] } else { std::slice::from_raw_parts(idx, nidx) };
    let p = |i: usize| pos[i] as f64;
    // 範囲をもとに座標を整数に丸める
    let (mut mnx, mut mny, mut mnz, mut mxx, mut mxy, mut mxz) = (f64::INFINITY, f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
    let mut i = 0;
    while i + 2 < npos {
        let (x, y, z) = (p(i), p(i + 1), p(i + 2));
        if x < mnx { mnx = x; } if y < mny { mny = y; } if z < mnz { mnz = z; }
        if x > mxx { mxx = x; } if y > mxy { mxy = y; } if z > mxz { mxz = z; }
        i += 3;
    }
    let size = js_max3(mxx - mnx, mxy - mny, mxz - mnz);
    let size = if size == 0.0 || size.is_nan() { 1.0 } else { size };
    let q = 1e6 / size;
    // 頂点をまとめる開番地法の表。JS は頂点の数の 2 倍の大きさで作ったが、ここは埋まりが半分を超えたら倍にする (まとめた頂点の番号は見つけた順なので結果は同じ)
    let mut cap: usize = 1024;
    let mut mask = (cap - 1) as u32;
    let mut keys: Vec<i32> = Vec::with_capacity(3 * 1024);
    let mut slot = vec![-1i32; cap];
    let mut weld = vec![0u32; nv];
    let mut nu: usize = 0;
    let hk = |a: i32, b: i32, c: i32| fmix(a as u32 ^ fmix((b as u32) ^ fmix(c as u32)));
    for i in 0..nv {
        let a = to_i32(js_round((p(i * 3) - mnx) * q));
        let b = to_i32(js_round((p(i * 3 + 1) - mny) * q));
        let c = to_i32(js_round((p(i * 3 + 2) - mnz) * q));
        let mut h = (hk(a, b, c) & mask) as usize;
        loop {
            let s = slot[h];
            if s < 0 {
                slot[h] = nu as i32; keys.push(a); keys.push(b); keys.push(c); weld[i] = nu as u32; nu += 1;
                if nu * 2 >= cap {
                    cap <<= 1; mask = (cap - 1) as u32;
                    slot = vec![-1i32; cap];
                    for k in 0..nu {
                        let mut h = (hk(keys[k * 3], keys[k * 3 + 1], keys[k * 3 + 2]) & mask) as usize;
                        while slot[h] >= 0 { h = (h + 1) & mask as usize; }
                        slot[h] = k as i32;
                    }
                }
                break;
            }
            let s = s as usize;
            if keys[s * 3] == a && keys[s * 3 + 1] == b && keys[s * 3 + 2] == c { weld[i] = s as u32; break; }
            h = (h + 1) & mask as usize;
        }
    }
    drop(slot);
    let ntri = nidx / 3;
    let mut fnr = vec![0f32; ntri * 3];
    for t in 0..ntri {
        let (i0, i1, i2) = (idx[t * 3] as usize * 3, idx[t * 3 + 1] as usize * 3, idx[t * 3 + 2] as usize * 3);
        let (ux, uy, uz) = (p(i1) - p(i0), p(i1 + 1) - p(i0 + 1), p(i1 + 2) - p(i0 + 2));
        let (vx, vy, vz) = (p(i2) - p(i0), p(i2 + 1) - p(i0 + 1), p(i2 + 2) - p(i0 + 2));
        let (nx, ny, nz) = (uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
        let l = hypot3(nx, ny, nz);
        let l = if l == 0.0 || l.is_nan() { 1.0 } else { l };
        fnr[t * 3] = (nx / l) as f32; fnr[t * 3 + 1] = (ny / l) as f32; fnr[t * 3 + 2] = (nz / l) as f32;
    }
    let fnv = |t: usize, k: usize| fnr[t * 3 + k] as f64;
    // 辺の表 (開番地法)。辺は見つけた順に番号を振り、境界の辺も見つけた順に出す
    let mut ecap: usize = 1024;
    while ecap < ntri * 3 { ecap <<= 1; }
    let mut eslot = vec![-1i32; ecap];
    let mut elo = vec![0i32; ecap >> 1];
    let mut ehi = vec![0i32; ecap >> 1];
    let mut eface = vec![0i32; ecap >> 1];   // 最初の面。鋭い・3 面以上が接すると決まったら -2、なめらかなら -3
    let mut ne: usize = 0;
    let ehash = |lo: i32, hi: i32| -> u32 {
        let h = (lo as u32).wrapping_mul(0x9E3779B1) ^ (hi as u32).wrapping_add(0x7F4A7C15).wrapping_mul(0x85EBCA77);
        fmix(h)   // JS は h ^= h >>> 15 だけ。番号は見つけた順なので結果は同じ
    };
    let edges = &mut out.edges;
    let emit = |edges: &mut Vec<f32>, va: usize, vb: usize| {
        for v in [va, vb] {
            edges.push((keys[v * 3] as f64 / q + mnx) as f32);
            edges.push((keys[v * 3 + 1] as f64 / q + mny) as f32);
            edges.push((keys[v * 3 + 2] as f64 / q + mnz) as f32);
        }
    };
    for t in 0..ntri {
        for e in 0..3 {
            let a = weld[idx[t * 3 + e] as usize] as i32;
            let b = weld[idx[t * 3 + (e + 1) % 3] as usize] as i32;
            if a == b { continue; }
            let (lo, hi) = if a < b { (a, b) } else { (b, a) };
            let mut h = (ehash(lo, hi) as usize) & (ecap - 1);
            let mut k = eslot[h];
            while k >= 0 && (elo[k as usize] != lo || ehi[k as usize] != hi) { h = (h + 1) & (ecap - 1); k = eslot[h]; }
            if k < 0 {
                eslot[h] = ne as i32; elo[ne] = lo; ehi[ne] = hi; eface[ne] = t as i32; ne += 1;
                if ne * 2 >= ecap {
                    ecap <<= 1;
                    eslot = vec![-1i32; ecap];
                    for kk in 0..ne {
                        let mut h = (ehash(elo[kk], ehi[kk]) as usize) & (ecap - 1);
                        while eslot[h] >= 0 { h = (h + 1) & (ecap - 1); }
                        eslot[h] = kk as i32;
                    }
                    elo.resize(ecap >> 1, 0); ehi.resize(ecap >> 1, 0); eface.resize(ecap >> 1, 0);
                }
                continue;
            }
            let k = k as usize;
            let f = eface[k];
            if f >= 0 {
                let f = f as usize;
                let d = fnv(f, 0) * fnv(t, 0) + fnv(f, 1) * fnv(t, 1) + fnv(f, 2) * fnv(t, 2);
                if d < cos_lim { emit(edges, lo as usize, hi as usize); eface[k] = -2; } else { eface[k] = -3; }
            }
        }
    }
    for k in 0..ne { if eface[k] >= 0 { emit(edges, elo[k] as usize, ehi[k] as usize); } }
    edges.len()
}}

/// 番地を散らす (MurmurHash3 の fmix32)
#[inline]
fn fmix(mut h: u32) -> u32 {
    h ^= h >> 16; h = h.wrapping_mul(0x85EBCA6B); h ^= h >> 13; h = h.wrapping_mul(0xC2B2AE35); h ^ (h >> 16)
}

/// JS の Math.max(a, b, c) (数でないものがあれば NaN)
fn js_max3(a: f64, b: f64, c: f64) -> f64 {
    if a.is_nan() || b.is_nan() || c.is_nan() { return f64::NAN; }
    a.max(b).max(c)
}
