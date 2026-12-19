// 【追加 0.11513】STEP・IGES (occt-import-js) と 3D メッシュの三角形を、3D の表示 (IfcGl) が描ける頂点の束にする所。
//   src/occt/convert.ts の convertOcct・TexAcc・rgbOf・lift (0.11512 まで) を写した。
//   ・頂点は 1 つ 32 バイト: 位置 3f・法線 3f・色 4ub・部品の通し番号 1f。束の頂点の上限 (IFC_GEOM_BATCH_VERTS) と三角形の上限 (STEP_TRIS) は JS から受け取る。
//   ・色は面の色 → 部品の色 → 既定の灰色。真っ黒は少し明るくする (lift)。貼る画像のある部品の面は画像ごとの束 (uv と tex) に入れる。
//   ・JS の値の決まりを写した: 頂点の番号は JS の数のまま (f64。比べる < ・Map の SameValueZero・Uint8Array の添字・Uint32Array への ToUint32)、
//     配列の外や半端な番号の値は undefined → NaN。
//   呼び方: sg_begin → 部品ごとに sg_mesh (2 を返したら三角形の上限で止める) → sg_end (OUT_F64 に部品と束の並び) → sg_free。
//   0.11512 までの TypeScript は tests/unit/ref/occt-11513/ (試験 wasm-kernels-11513 が結果を比べる)。
use std::collections::HashMap;

const DEFAULT_RGB: [f64; 3] = [0.72, 0.74, 0.78];

struct Batch { data: Vec<u8>, nv: usize, idx: Vec<u32>, uv: Option<Vec<f32>>, tex: f64 }
struct Acc { data: Vec<u8>, uv: Vec<f32>, idx: Vec<u32>, nv: usize, tex: f64 }
impl Acc {
    fn new(tex: f64) -> Acc { Acc { data: Vec::new(), uv: Vec::new(), idx: Vec::new(), nv: 0, tex } }
    fn flush(&mut self, out: &mut Vec<Batch>) {
        if self.nv == 0 { return; }
        let has = self.tex >= 0.0;
        out.push(Batch { data: std::mem::take(&mut self.data), nv: self.nv, idx: std::mem::take(&mut self.idx), uv: if has { Some(std::mem::take(&mut self.uv)) } else { None }, tex: self.tex });
        self.uv.clear();
        self.nv = 0;
    }
}
struct Part { ord: f64, tris: f64, bx: [f64; 6], col: Option<[f64; 3]> }
struct St { lim_v: usize, lim_t: f64, main: Acc, tex: Vec<(u64, Acc)>, batches: Vec<Batch>, parts: Vec<Part>, tris: f64 }
static mut ST: Option<St> = None;

/// Map の鍵 (SameValueZero: -0 と 0、NaN どうしは同じ)
fn key(v: f64) -> u64 { if v == 0.0 { 0 } else if v.is_nan() { f64::NAN.to_bits() } else { v.to_bits() } }
/// 色の並び [isArray なら長さ / -1, 頭の 3 つ (数でなければ NaN)] → [R, G, B] か null
fn rgb_of(c: &[f64]) -> Option<[f64; 3]> { if c[0] >= 3.0 && c[1..4].iter().all(|v| v.is_finite()) { Some([c[1], c[2], c[3]]) } else { None } }
/// Math.round(Math.max(0.16, Math.min(1, v)) * 255)
fn lift(v: f64) -> u8 { let c = if v > 1.0 { 1.0 } else { v }; let c = if c > 0.16 { c } else { 0.16 }; crate::jsnum::js_round(c * 255.0) as u8 }
/// ToInt32 (x | 0)
fn i32_of(x: f64) -> f64 { if !x.is_finite() { 0.0 } else { (x.trunc().rem_euclid(4294967296.0) as u64 as u32 as i32) as f64 } }
/// ToUint32
fn u32_of(x: f64) -> u32 { if !x.is_finite() { 0 } else { x.trunc().rem_euclid(4294967296.0) as u64 as u32 } }
/// 配列の a[i] (i が整数で範囲の中でなければ undefined → NaN)
fn at(a: &Src, i: f64) -> f64 { if i >= 0.0 && i.fract() == 0.0 && i < a.len() as f64 { a.g(i as usize) } else { f64::NAN } }
fn put_vertex(data: &mut Vec<u8>, p: [f64; 3], n: [f64; 3], c: [u8; 3], ord: f64) {
    let mut b = [0u8; 32];
    for (i, v) in p.iter().chain(n.iter()).enumerate() { b[i * 4..i * 4 + 4].copy_from_slice(&(*v as f32).to_le_bytes()); }
    b[24] = c[0]; b[25] = c[1]; b[26] = c[2]; b[27] = 255;
    b[28..32].copy_from_slice(&(ord as f32).to_le_bytes());
    data.extend_from_slice(&b);
}
fn grow_box(bx: &mut [f64; 6], x: f64, y: f64, z: f64) {
    if x < bx[0] { bx[0] = x; } if y < bx[1] { bx[1] = y; } if z < bx[2] { bx[2] = z; }
    if x > bx[3] { bx[3] = x; } if y > bx[4] { bx[4] = y; } if z > bx[5] { bx[5] = z; }
}

#[no_mangle]
pub unsafe extern "C" fn sg_begin(lim_v: f64, lim_t: f64) {
    ST = Some(St { lim_v: lim_v as usize, lim_t, main: Acc::new(-1.0), tex: Vec::new(), batches: Vec::new(), parts: Vec::new(), tris: 0.0 });
}
/// JS の数の並び (種類 0 = Float64Array・1 = Float32Array・2 = Uint32Array。JS の配列は Float64Array にして渡す)
#[derive(Clone, Copy)]
enum Src<'a> { D(&'a [f64]), F(&'a [f32]), U(&'a [u32]) }
impl Src<'_> {
    fn len(&self) -> usize { match self { Src::D(a) => a.len(), Src::F(a) => a.len(), Src::U(a) => a.len() } }
    #[inline] fn g(&self, i: usize) -> f64 { match self { Src::D(a) => a[i], Src::F(a) => a[i] as f64, Src::U(a) => a[i] as f64 } }
}
unsafe fn sl<'a>(p: *const u8, n: f64, kind: u32) -> Option<Src<'a>> {
    if n < 0.0 { return None; }
    let n = n as usize;
    Some(match kind {
        1 => Src::F(if n == 0 { &[] } else { std::slice::from_raw_parts(p as *const f32, n) }),
        2 => Src::U(if n == 0 { &[] } else { std::slice::from_raw_parts(p as *const u32, n) }),
        _ => Src::D(if n == 0 { &[] } else { std::slice::from_raw_parts(p as *const f64, n) }),
    })
}

/// 部品 1 つ。長さが負なら無い。kinds は 位置・法線・uv・番号の種類 (2 ビットずつ)。faces は面ごとに 8 つ [first, last, 色の長さか -1, c0, c1, c2, tex が数なら 1, tex]、col は部品の色 4 つ。
/// 返り値: 0 = 続ける、2 = 三角形の上限 (この部品は入れない。JS は止める)
#[no_mangle]
pub unsafe extern "C" fn sg_mesh(ord: f64, pos: *const u8, npos: f64, nor: *const u8, nnor: f64, uv: *const u8, nuv: f64, ix: *const u8, nix: f64, kinds: u32, faces: *const f64, nfaces: usize, col: *const f64) -> u32 {
    let st = (*std::ptr::addr_of_mut!(ST)).as_mut().unwrap();
    let color = rgb_of(std::slice::from_raw_parts(col, 4));
    let fcs: &[f64] = if nfaces == 0 { &[] } else { std::slice::from_raw_parts(faces, nfaces * 8) };
    st.parts.push(Part { ord, tris: 0.0, bx: [f64::INFINITY, f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY], col: color });
    let (Some(pos), Some(ix)) = (sl(pos, npos, kinds & 3), sl(ix, nix, kinds >> 6 & 3)) else { return 0 };
    let nv = pos.len() / 3;
    let ni = ix.len() - ix.len() % 3;
    if nv == 0 || ni == 0 { return 0; }
    let nt = (ni / 3) as f64;
    if st.tris + nt > st.lim_t { st.parts.pop(); return 2; }
    let nor = sl(nor, nnor, kinds >> 2 & 3).filter(|a| a.len() >= nv * 3);
    let uvs = sl(uv, nuv, kinds >> 4 & 3).filter(|a| a.len() >= nv * 2);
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

/// 終わり。OUT_F64 = [部品の数, (ord, tris, 箱 6, 色があれば 1, r, g, b)…, 三角形の数, 束の数, (data の位置, 頂点の数, idx の位置, 番号の数, uv の位置 (無ければ 0), tex (無ければ -1))…]
#[no_mangle]
pub unsafe extern "C" fn sg_end() {
    let st = (*std::ptr::addr_of_mut!(ST)).as_mut().unwrap();
    st.main.flush(&mut st.batches);
    for (_, a) in st.tex.iter_mut() { a.flush(&mut st.batches); }
    let mut o: Vec<f64> = vec![st.parts.len() as f64];
    for p in &st.parts {
        o.push(p.ord); o.push(p.tris); o.extend_from_slice(&p.bx);
        match p.col { Some(c) => { o.push(1.0); o.extend_from_slice(&c); } None => o.extend_from_slice(&[0.0, 0.0, 0.0, 0.0]) }
    }
    o.push(st.tris);
    o.push(st.batches.len() as f64);
    for b in &st.batches {
        o.push(b.data.as_ptr() as usize as f64); o.push(b.nv as f64);
        o.push(b.idx.as_ptr() as usize as f64); o.push(b.idx.len() as f64);
        match &b.uv { Some(u) => { o.push(u.as_ptr() as usize as f64); o.push(b.tex); } None => { o.push(0.0); o.push(-1.0); } }
    }
    crate::OUT_F64 = o;
}
#[no_mangle]
pub unsafe extern "C" fn sg_free() { ST = None; }
