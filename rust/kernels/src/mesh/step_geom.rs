// 【追加 0.10983】STEP・IGES (occt-import-js) と 3D メッシュの三角形を、3D の表示 (IfcGl) が描ける頂点の束にする所。
//   src/occt/convert.ts の convertOcct・TexAcc・rgbOf・lift (0.10982 まで) を写した。
//   ・頂点は 1 つ 32 バイト: 位置 3f・法線 3f・色 4ub・部品の通し番号 1f。束の頂点の上限 (IFC_GEOM_BATCH_VERTS) と三角形の上限 (STEP_TRIS) は JS から受け取る。
//   ・色は面の色 → 部品の色 → 既定の灰色。真っ黒は少し明るくする (lift)。貼る画像のある部品の面は画像ごとの束 (uv と tex) に入れる。
//   ・JS の値の決まりを写した: 頂点の番号は JS の数のまま (f64。比べる < ・Map の SameValueZero・Uint8Array の添字・Uint32Array への ToUint32)、
//     配列の外や半端な番号の値は undefined → NaN。
//   呼び方: step_geom_begin → 部品ごとに step_geom_mesh (2 を返したら三角形の上限で止める) → step_geom_end (OUT_F64 に部品と束の並び) → step_geom_free。
//   0.10982 までの TypeScript は tests/unit/ref/occt-10983/ (試験 wasm-kernels-10983 が結果を比べる)。
use std::collections::HashMap;

const DEFAULT_RGB: [f64; 3] = [0.72, 0.74, 0.78];

struct Batch { data: Vec<u8>, nv: usize, idx: Vec<u32>, uv: Option<Vec<f32>>, tex: f64 }   // 描く頂点のまとまり 1 つ (頂点・番号・貼り付けの座標・画像の番号)
struct Acc { data: Vec<u8>, uv: Vec<f32>, idx: Vec<u32>, nv: usize, tex: f64 }   // 頂点の溜め場 (いっぱいになったら Batch にして出す)
impl Acc {
    fn new(tex: f64) -> Acc { Acc { data: Vec::new(), uv: Vec::new(), idx: Vec::new(), nv: 0, tex } }   // 空の頂点の溜め場を作る (tex は貼る画像の番号、-1 は無し)
    fn flush(&mut self, out: &mut Vec<Batch>) {   // 溜めた頂点を 1 つのまとまり (Batch) にして out に出す (空なら何もしない)
        if self.nv == 0 { return; }
        let has = self.tex >= 0.0;
        out.push(Batch { data: std::mem::take(&mut self.data), nv: self.nv, idx: std::mem::take(&mut self.idx), uv: if has { Some(std::mem::take(&mut self.uv)) } else { None }, tex: self.tex });
        self.uv.clear();
        self.nv = 0;
    }
}
struct Part { ord: f64, tris: f64, bx: [f64; 6], col: Option<[f64; 3]>, faces: f64 }   // 部品 1 つ (元の番号・三角形の数・範囲・色・面の数)
struct St { lim_v: usize, lim_t: f64, main: Acc, tex: Vec<(u64, Acc)>, batches: Vec<Batch>, parts: Vec<Part>, tris: f64, bks: Vec<Bk>, els: Vec<f64> }   // 形を集める作業の状態 (上限・溜め場・部品)
static mut ST: Option<St> = None;

/// Map の鍵 (SameValueZero: -0 と 0、NaN どうしは同じ)
fn key(v: f64) -> u64 { if v == 0.0 { 0 } else if v.is_nan() { f64::NAN.to_bits() } else { v.to_bits() } }
/// 色の並び [isArray なら長さ / -1, 頭の 3 つ (数でなければ NaN)] → [R, G, B] か null
fn rgb_of(c: &[f64]) -> Option<[f64; 3]> { if c[0] >= 3.0 && c[1..4].iter().all(|v| v.is_finite()) { Some([c[1], c[2], c[3]]) } else { None } }
/// Math.round(Math.max(0.16, Math.min(1, v)) * 255)
fn lift(v: f64) -> u8 { let c = if v > 1.0 { 1.0 } else { v }; let c = if c > 0.16 { c } else { 0.16 }; crate::base::jsnum::js_round(c * 255.0) as u8 }
/// ToInt32 (x | 0)
fn i32_of(x: f64) -> f64 { if !x.is_finite() { 0.0 } else { (x.trunc().rem_euclid(4294967296.0) as u64 as u32 as i32) as f64 } }
/// ToUint32
fn u32_of(x: f64) -> u32 { if !x.is_finite() { 0 } else { x.trunc().rem_euclid(4294967296.0) as u64 as u32 } }
/// 配列の a[i] (i が整数で範囲の中でなければ undefined → NaN)
fn at(a: &Src, i: f64) -> f64 { if i >= 0.0 && i.fract() == 0.0 && i < a.len() as f64 { a.g(i as usize) } else { f64::NAN } }
fn put_vertex(data: &mut Vec<u8>, p: [f64; 3], n: [f64; 3], c: [u8; 3], ord: f64) {   // 頂点 (位置・法線・色・順番) を 32 バイトにして足す
    let mut b = [0u8; 32];
    for (i, v) in p.iter().chain(n.iter()).enumerate() { b[i * 4..i * 4 + 4].copy_from_slice(&(*v as f32).to_le_bytes()); }
    b[24] = c[0]; b[25] = c[1]; b[26] = c[2]; b[27] = 255;
    b[28..32].copy_from_slice(&(ord as f32).to_le_bytes());
    data.extend_from_slice(&b);
}
fn grow_box(bx: &mut [f64; 6], x: f64, y: f64, z: f64) {   // 外枠 bx を点 (x, y, z) が入るように広げる
    if x < bx[0] { bx[0] = x; } if y < bx[1] { bx[1] = y; } if z < bx[2] { bx[2] = z; }
    if x > bx[3] { bx[3] = x; } if y > bx[4] { bx[4] = y; } if z > bx[5] { bx[5] = z; }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn step_geom_begin(lim_v: f64, lim_t: f64) { unsafe {   // STEP の形の組み立てを始める (lim_v・lim_t は頂点・三角形の上限)
    ST = Some(St { lim_v: lim_v as usize, lim_t, main: Acc::new(-1.0), tex: Vec::new(), batches: Vec::new(), parts: Vec::new(), tris: 0.0, bks: Vec::new(), els: Vec::new() });
}}
/// JS の数の並び (種類 0 = Float64Array・1 = Float32Array・2 = Uint32Array。JS の配列は Float64Array にして渡す)
#[derive(Clone, Copy)]
enum Src<'a> { D(&'a [f64]), F(&'a [f32]), U(&'a [u32]) }
impl Src<'_> {
    fn len(&self) -> usize { match self { Src::D(a) => a.len(), Src::F(a) => a.len(), Src::U(a) => a.len() } }   // 要素の数
    #[inline] fn g(&self, i: usize) -> f64 { match self { Src::D(a) => a[i], Src::F(a) => a[i] as f64, Src::U(a) => a[i] as f64 } }
}
unsafe fn sl<'a>(p: *const u8, n: f64, kind: u32) -> Option<Src<'a>> { unsafe {   // JS から渡された (位置, 個数) を型 kind の並びとして見る (個数が負なら None)
    if n < 0.0 { return None; }
    let n = n as usize;
    Some(match kind {
        1 => Src::F(if n == 0 { &[] } else { std::slice::from_raw_parts(p.cast::<f32>(), n) }),
        2 => Src::U(if n == 0 { &[] } else { std::slice::from_raw_parts(p.cast::<u32>(), n) }),
        _ => Src::D(if n == 0 { &[] } else { std::slice::from_raw_parts(p.cast::<f64>(), n) }),
    })
}}

/// 部品 1 つ。長さが負なら無い。kinds は 位置・法線・uv・番号の種類 (2 ビットずつ)。faces は面ごとに 8 つ [first, last, 色の長さか -1, c0, c1, c2, tex が数なら 1, tex]、col は部品の色 4 つ。
/// 返り値: 0 = 続ける、2 = 三角形の上限 (この部品は入れない。JS は止める)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn step_geom_mesh(ord: f64, pos: *const u8, npos: f64, nor: *const u8, nnor: f64, uv: *const u8, nuv: f64, ix: *const u8, nix: f64, kinds: u32, faces: *const f64, nfaces: usize, col: *const f64) -> u32 { unsafe {
    let st = (*(&raw mut ST)).as_mut().unwrap();
    let fcs: &[f64] = if nfaces == 0 { &[] } else { std::slice::from_raw_parts(faces, nfaces * 8) };
    mesh(st, ord, sl(pos, npos, kinds & 3), sl(nor, nnor, kinds >> 2 & 3), sl(uv, nuv, kinds >> 4 & 3), sl(ix, nix, kinds >> 6 & 3), fcs, std::slice::from_raw_parts(col, 4))
}}
fn mesh(st: &mut St, ord: f64, pos: Option<Src>, nor: Option<Src>, uv: Option<Src>, ix: Option<Src>, fcs: &[f64], col: &[f64]) -> u32 {   // メッシュ 1 つ (位置・法線・UV・番号・面・色) を溜め場に足して結果を返す
    let color = rgb_of(col);
    st.parts.push(Part { ord, tris: 0.0, bx: [f64::INFINITY, f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY], col: color, faces: (fcs.len() / 8) as f64 });
    let (Some(pos), Some(ix)) = (pos, ix) else { return 0 };
    let nv = pos.len() / 3;
    let ni = ix.len() - ix.len() % 3;
    if nv == 0 || ni == 0 { return 0; }
    let nt = (ni / 3) as f64;
    if st.tris + nt > st.lim_t { st.parts.pop(); return 2; }
    let nor = nor.filter(|a| a.len() >= nv * 3);
    let uvs = uv.filter(|a| a.len() >= nv * 2);
    let nvf = nv as f64;
    let part = st.parts.last_mut().unwrap();
    if let Some(uvs) = uvs.filter(|_| fcs.chunks(8).any(|f| f[6] != 0.0)) {
        // 貼る画像のある部品
        for f in fcs.chunks(8) {
            let tk = if f[6] != 0.0 && f[7] >= 0.0 { f[7] } else { -1.0 };
            let ai = match st.tex.iter().position(|(k, _)| *k == key(tk)) { Some(i) => i, None => { st.tex.push((key(tk), Acc::new(tk))); st.tex.len() - 1 } };
            let c = rgb_of(&f[2..6]).or(color).unwrap_or(DEFAULT_RGB);
            let cc = [lift(c[0]), lift(c[1]), lift(c[2])];
            let mut map: HashMap<u64, u32> = HashMap::new();
            let lo = i32_of(f[0]).max(0.0);
            let hi = (nt - 1.0).min(i32_of(f[1]));
            let mut t = lo;
            while t <= hi {
                let b = t as usize * 3;
                let tri = [ix.g(b), ix.g(b + 1), ix.g(b + 2)];
                t += 1.0;
                if !(tri[0] < nvf && tri[1] < nvf && tri[2] < nvf) { continue; }
                let a = &mut st.tex[ai].1;
                if a.nv > 0 && a.nv + 3 > st.lim_v { a.flush(&mut st.batches); map.clear(); }
                for v in tri {
                    let w = match map.get(&key(v)) {
                        Some(&w) => w,
                        None => {
                            let w = a.nv as u32;
                            a.nv += 1;
                            map.insert(key(v), w);
                            let p = [at(&pos, v * 3.0), at(&pos, v * 3.0 + 1.0), at(&pos, v * 3.0 + 2.0)];
                            let n = match nor { Some(nr) => [at(&nr, v * 3.0), at(&nr, v * 3.0 + 1.0), at(&nr, v * 3.0 + 2.0)], None => [0.0; 3] };
                            put_vertex(&mut a.data, p, n, cc, ord);
                            a.uv.push(at(&uvs, v * 2.0) as f32);
                            a.uv.push(at(&uvs, v * 2.0 + 1.0) as f32);
                            grow_box(&mut part.bx, p[0], p[1], p[2]);
                            w
                        }
                    };
                    a.idx.push(w);
                }
            }
        }
        part.tris = nt;
        st.tris += nt;
        return 0;
    }
    let m = &mut st.main;
    if m.nv > 0 && m.nv + nv > st.lim_v { m.flush(&mut st.batches); }
    let base = m.nv;
    // 頂点ごとの色 (面の色で塗り分ける。面に入らない頂点は部品の色)
    let c0 = color.unwrap_or(DEFAULT_RGB);
    let l0 = [lift(c0[0]), lift(c0[1]), lift(c0[2])];
    let mut cl = vec![0u8; nv * 3];
    for v in 0..nv { cl[v * 3..v * 3 + 3].copy_from_slice(&l0); }
    for f in fcs.chunks(8) {
        let Some(c) = rgb_of(&f[2..6]) else { continue };
        let lc = [lift(c[0]), lift(c[1]), lift(c[2])];
        let a = i32_of(f[0]).max(0.0);
        let b = (nt - 1.0).min(i32_of(f[1]));
        let mut t = a;
        while t <= b {
            for k in 0..3 {
                let v = ix.g(t as usize * 3 + k);
                if v < nvf {
                    for j in 0..3 {
                        let i = v * 3.0 + j as f64;   // Uint8Array の添字 (整数で範囲の中だけ書く。-0 は 0)
                        if i >= 0.0 && i.fract() == 0.0 && i < cl.len() as f64 { cl[i as usize] = lc[j]; }
                    }
                }
            }
            t += 1.0;
        }
    }
    m.data.reserve(nv * 32);
    m.idx.reserve(ni);
    for v in 0..nv {
        let p = [pos.g(v * 3), pos.g(v * 3 + 1), pos.g(v * 3 + 2)];
        let n = match nor { Some(nr) => [nr.g(v * 3), nr.g(v * 3 + 1), nr.g(v * 3 + 2)], None => [0.0; 3] };
        put_vertex(&mut m.data, p, n, [cl[v * 3], cl[v * 3 + 1], cl[v * 3 + 2]], ord);
        grow_box(&mut part.bx, p[0], p[1], p[2]);
    }
    let bf = base as f64;
    match ix {
        Src::U(a) => { for &v in &a[..ni] { m.idx.push(if (v as usize) < nv { base as u32 + v } else { base as u32 }); } }
        _ => { for i in 0..ni { let v = ix.g(i); m.idx.push(if v < nvf { u32_of(bf + v) } else { base as u32 }); } }
    }
    m.nv += nv;
    part.tris = nt;
    st.tris += nt;
    0
}

/// 終わり。OUT_F64 = [部品の数, (ord, tris, 箱 6, 色があれば 1, r, g, b, 面の数)…, 三角形の数, 束の数, (data の位置, 頂点の数, idx の位置, 番号の数, uv の位置 (無ければ 0), tex (無ければ -1))…]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn step_geom_end() { unsafe {
    let st = (*(&raw mut ST)).as_mut().unwrap();
    st.main.flush(&mut st.batches);
    for (_, a) in st.tex.iter_mut() { a.flush(&mut st.batches); }
    let mut o: Vec<f64> = vec![st.parts.len() as f64];
    for p in &st.parts {
        o.push(p.ord); o.push(p.tris); o.extend_from_slice(&p.bx);
        match p.col { Some(c) => { o.push(1.0); o.extend_from_slice(&c); } None => o.extend_from_slice(&[0.0, 0.0, 0.0, 0.0]) }
        o.push(p.faces);
    }
    o.push(st.tris);
    o.push(st.batches.len() as f64);
    for b in &st.batches {
        o.push(b.data.as_ptr() as usize as f64); o.push(b.nv as f64);
        o.push(b.idx.as_ptr() as usize as f64); o.push(b.idx.len() as f64);
        match &b.uv { Some(u) => { o.push(u.as_ptr() as usize as f64); o.push(b.tex); } None => { o.push(0.0); o.push(-1.0); } }
    }
    crate::OUT_F64 = o;
}}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn step_geom_free() { unsafe { ST = None; }}   // 組み立ての状態を捨てる

// ---- 【追加 0.10984】3D メッシュの読み取り結果 (入れ物と要素) から部品を作る所 (src/mesh/convert.ts の meshToStepGeom、0.10983 まで) ----
//   要素 1 つを部品 1 つにする。要素の三角形は入れ物の範囲に散っているので集め、頂点の番号を部品の中の番号に付け替える (範囲ごとに付け替えの表を作り直す)。
//   長さは m → mm。法線の || 0、範囲の外の頂点は undefined → NaN も前と同じ。貼る画像のある入れ物があれば頂点ごとのテクスチャーの座標と面ごとの画像の番号。
//   入れ物の並びは JS が置いた所を読む (step_geom_els が終わるまで JS は放さない)。範囲の始まりと数は整数 (読み手が作る)
struct Bk { pos: Src<'static>, nor: Src<'static>, uv: Option<Src<'static>>, idx: &'static [u32], col: [f64; 4], tex: Option<f64>, ranges: Vec<[f64; 3]> }
/// 入れ物 1 つ。位置・法線・uv は Float32Array (uv が無ければ nuv = -1)、番号は Uint32Array、col は [長さ, r, g, b]、
/// tex_num は「uv があり texture が数」なら 1 (tex がその値)、ranges は [要素の id, 始まり, 数] の並び
#[unsafe(no_mangle)]
pub unsafe extern "C" fn step_geom_bucket(pos: *const f32, npos: usize, nor: *const f32, nnor: usize, uv: *const f32, nuv: f64, idx: *const u32, nidx: usize, col: *const f64, tex_num: u32, tex: f64, ranges: *const f64, nr: usize) { unsafe {
    let st = (*(&raw mut ST)).as_mut().unwrap();
    let f = |p: *const f32, n: usize| -> &'static [f32] { if n == 0 { &[] } else { std::slice::from_raw_parts(p, n) } };
    let rs: &[f64] = if nr == 0 { &[] } else { std::slice::from_raw_parts(ranges, nr * 3) };
    let c = std::slice::from_raw_parts(col, 4);
    st.bks.push(Bk {
        pos: Src::F(f(pos, npos)), nor: Src::F(f(nor, nnor)), uv: if nuv < 0.0 { None } else { Some(Src::F(f(uv, nuv as usize))) },
        idx: if nidx == 0 { &[] } else { std::slice::from_raw_parts(idx, nidx) }, col: [c[0], c[1], c[2], c[3]],
        tex: if tex_num != 0 { Some(tex) } else { None }, ranges: rs.chunks(3).map(|r| [r[0], r[1], r[2]]).collect(),
    });
}}
/// 要素の id の並び (g.elements の順) で部品を作る。終わりに step_geom_end。step_geom_els_out (OUT_F64) = [部品の数, 打ち切りの残り, (部品ごとの要素の番号。打ち切った後も)…]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn step_geom_els(ids: *const f64, n: usize) { unsafe {
    let st = (*(&raw mut ST)).as_mut().unwrap();
    let ids: &[f64] = if n == 0 { &[] } else { std::slice::from_raw_parts(ids, n) };
    let mut by: Vec<Vec<(usize, f64, f64)>> = Vec::new();
    let mut at_key: HashMap<u64, usize> = HashMap::new();
    let bks = std::mem::take(&mut st.bks);
    for (b, bk) in bks.iter().enumerate() {
        for r in &bk.ranges {
            let i = *at_key.entry(key(r[0])).or_insert_with(|| { by.push(Vec::new()); by.len() - 1 });
            by[i].push((b, r[1], r[2]));
        }
    }
    let list: Vec<(usize, usize)> = ids.iter().enumerate().filter_map(|(e, id)| at_key.get(&key(*id)).map(|&i| (e, i))).collect();
    let total = list.len();
    let els: Vec<f64> = list.iter().map(|l| l.0 as f64).collect();
    let mut rest = 0usize;
    let maxv = bks.iter().map(|b| b.pos.len() / 3).max().unwrap_or(0);
    let (mut stamp, mut slot, mut generation) = (vec![0u32; maxv], vec![0u32; maxv], 0u32);
    for (ord, &(_, gi)) in list.iter().enumerate() {
        let rs = &by[gi];
        let ni: usize = rs.iter().map(|r| r.2 as usize).sum();
        let textured = rs.iter().any(|r| bks[r.0].uv.is_some());
        let mut pos: Vec<f64> = Vec::with_capacity(ni * 3);
        let mut nor: Vec<f64> = Vec::with_capacity(ni * 3);
        let mut uv: Vec<f64> = if textured { Vec::with_capacity(ni * 2) } else { Vec::new() };
        let mut index: Vec<u32> = Vec::with_capacity(ni);
        let mut faces: Vec<f64> = Vec::new();
        let mut nv = 0u32;
        for &(b, start, count) in rs {
            let bk = &bks[b];
            let first = index.len() as f64 / 3.0;
            // 番号 → 部品の頂点の番号: 頂点の数より小さい番号は表 (stamp が今の範囲の印)、ほか (範囲の外・undefined) は Map
            let bnv = bk.pos.len() / 3;
            generation = generation.wrapping_add(1);
            if generation == 0 { stamp.iter_mut().for_each(|x| *x = 0); generation = 1; }
            let mut outside: HashMap<u64, u32> = HashMap::new();
            let mut i = start;
            while i < start + count {
                // indices[i] (範囲の外は undefined)
                let v: Option<u32> = if i >= 0.0 && i.fract() == 0.0 && (i as usize) < bk.idx.len() { Some(bk.idx[i as usize]) } else { None };
                i += 1.0;
                let w = match v {
                    Some(x) if (x as usize) < bnv => {
                        let x = x as usize;
                        if stamp[x] == generation { slot[x] } else {
                            let w = nv;
                            nv += 1;
                            stamp[x] = generation; slot[x] = w;
                            for j in 0..3 { pos.push(bk.pos.g(x * 3 + j) * 1000.0); }
                            for j in 0..3 { let y = if x * 3 + j < bk.nor.len() { bk.nor.g(x * 3 + j) } else { f64::NAN }; nor.push(if y == 0.0 || y.is_nan() { 0.0 } else { y }); }
                            if textured { match &bk.uv { Some(u) => { uv.push(at(u, (x * 2) as f64)); uv.push(at(u, (x * 2 + 1) as f64)); } None => { uv.push(0.0); uv.push(0.0); } } }
                            w
                        }
                    }
                    _ => {
                        let k = v.map_or(u64::MAX, |x| x as u64);
                        match outside.get(&k) {
                            Some(&w) => w,
                            None => {
                                let w = nv;
                                nv += 1;
                                outside.insert(k, w);
                                let vf = v.map_or(f64::NAN, |x| x as f64);
                                for j in 0..3 { pos.push(at(&bk.pos, vf * 3.0 + j as f64) * 1000.0); }
                                for j in 0..3 { let x = at(&bk.nor, vf * 3.0 + j as f64); nor.push(if x == 0.0 || x.is_nan() { 0.0 } else { x }); }
                                if textured { match &bk.uv { Some(u) => { uv.push(at(u, vf * 2.0)); uv.push(at(u, vf * 2.0 + 1.0)); } None => { uv.push(0.0); uv.push(0.0); } } }
                                w
                            }
                        }
                    }
                };
                index.push(w);
            }
            let last = index.len() as f64 / 3.0 - 1.0;
            faces.extend_from_slice(&[first, last, bk.col[0], bk.col[1], bk.col[2], bk.col[3]]);
            match bk.tex { Some(t) => faces.extend_from_slice(&[1.0, t]), None => faces.extend_from_slice(&[0.0, 0.0]) }
        }
        let nf = faces.len() / 8;
        let col: [f64; 4] = if nf == 1 { [faces[2], faces[3], faces[4], faces[5]] } else { [-1.0, f64::NAN, f64::NAN, f64::NAN] };
        let fcs: &[f64] = if nf > 1 || textured { &faces } else { &[] };
        let r = mesh(st, ord as f64, Some(Src::D(&pos)), Some(Src::D(&nor)), if textured { Some(Src::D(&uv)) } else { None }, Some(Src::U(&index)), fcs, &col);
        if r == 2 { rest = total - ord; break; }
    }
    st.els = els;
    st.els.insert(0, rest as f64);
    st.els.insert(0, total as f64);
}}
/// step_geom_els の結果 (OUT_F64 = [部品の数, 打ち切りの残り, (要素の番号)…])
#[unsafe(no_mangle)]
pub unsafe extern "C" fn step_geom_els_out() { unsafe {
    let st = (*(&raw mut ST)).as_mut().unwrap();
    crate::OUT_F64 = std::mem::take(&mut st.els);
}}
