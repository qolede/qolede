// 【追加 0.11943】IFC の形 (web-ifc・IfcOpenShell が計算した頂点) を、3D の表示 (IfcGl) が描く頂点の束にする所と、線形の点・最初に見せる範囲・
//   断面の面・階の床の高さ。src/app/formats/ifc/ifc-geom.ts の addElement・Writer・addReserveElems・readAlignments・mainBox、ifc-gl.ts の clipPlanes・
//   station・spanOn、ifc-view.ts の storeyLevels の計算 (0.11942 まで) を写した。web-ifc を呼ぶのと画面は JS のまま。
//   ・頂点は 1 つ 32 バイト: 位置 3f・法線 3f・色 4ub・物の通し番号 1f。不透明 (0) と半透明 (1) を別の束に溜める。
//   ・物 1 つの形は全部の部分を受け取ってから束に移す (途中の部分の取り出しに失敗したら ifc_geom_elem で捨てる)。
//   ・座標: web-ifc は高さが y。(x, y, z) → (x, -z, y) にして高さを z にする。
//   呼び方: ifc_geom_begin → 物ごとに ifc_geom_elem → 部分ごとに ifc_geom_in・ifc_geom_in_idx の置き場へ写して ifc_geom_part → 部分ごとに (ifc_geom_full なら束を受け取って ifc_geom_clear) ifc_geom_commit
//          → 残りの束を受け取る。0.11942 までの TypeScript は tests/unit/ref/ifc-11943/ (試験 wasm-kernels-11943 が結果を比べる)。
use crate::cad::common::acis::{js_max, js_min};
use crate::base::jsnum::js_round;
use crate::points::thin::to_i32;

#[link(wasm_import_module = "env")]
unsafe extern "C" {
    fn js_hypot2(a: f64, b: f64) -> f64;   // JS の Math.hypot (2 引数)
    fn js_hypot3(a: f64, b: f64, c: f64) -> f64;   // JS の Math.hypot (3 引数)
}
fn hypot2(a: f64, b: f64) -> f64 { unsafe { js_hypot2(a, b) } }   // 値を前と同じにするため JS の関数を呼ぶ
fn hypot3(a: f64, b: f64, c: f64) -> f64 { unsafe { js_hypot3(a, b, c) } }   // 値を前と同じにするため JS の関数を呼ぶ

const INF: f64 = f64::INFINITY;
const VB: usize = 32;   // 頂点 1 つのバイト数 (ifc-geom.ts の IFC_VERTEX_BYTES)
/// 溜めている束 (JS が受け取って ifc_geom_clear するまで)。置き場は使い回す
struct Out { data: Vec<u8>, idx: Vec<u32>, nv: usize }
/// 物の部分 1 つ (置き場 V・I の中の位置)
struct Part { alpha: usize, v0: usize, nv: usize, i0: usize, ni: usize }
struct St { lim: usize, out: [Out; 2], v: Vec<u8>, i: Vec<u32>, parts: Vec<Part>, bx: [f64; 6], inv: Vec<f32>, ini: Vec<u32> }   // 立体を集める作業の状態 (1 組の頂点の上限・濃い色と透ける色の出力・置き場・部分・範囲)
static mut ST: Option<St> = None;
unsafe fn st() -> &'static mut St { unsafe { (*(&raw mut ST)).as_mut().unwrap() }}   // 今の溜め場 (ifc_geom_begin の後)
fn no_box() -> [f64; 6] { [INF, INF, INF, -INF, -INF, -INF] }   // まだ何も入っていない範囲
fn grow(b: &mut [f64; 6], p: [f64; 3]) {   // 範囲 b を点 p が入るように広げる (NaN は広げない)
    for k in 0..3 { if p[k] < b[k] { b[k] = p[k]; } if p[k] > b[k + 3] { b[k + 3] = p[k]; } }
}

/// 【0.699】法線に掛ける 3×3 (置き方の行列 t の線の部分 A の逆転置。列の順に 9 個)。A が潰れている (行列式がほぼ 0) ときは A のまま
fn normal_matrix(t: &[f64]) -> [f64; 9] {
    let (a, b, c) = ([t[0], t[1], t[2]], [t[4], t[5], t[6]], [t[8], t[9], t[10]]);
    let cr = |u: [f64; 3], v: [f64; 3]| [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];   // 外積
    let (bc, ca, ab) = (cr(b, c), cr(c, a), cr(a, b));
    let det = a[0] * bc[0] + a[1] * bc[1] + a[2] * bc[2];
    let l = |v: [f64; 3]| hypot3(v[0], v[1], v[2]);
    let scale = js_max(js_max(l(a), l(b)), l(c));
    if !(det.abs() > 1e-12 * scale * scale * scale) { return [a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]]; }
    let m = [bc[0], bc[1], bc[2], ca[0], ca[1], ca[2], ab[0], ab[1], ab[2]];
    m.map(|v| v / det)
}

/// 始める。lim は 1 つの束の頂点の数の上限
#[unsafe(no_mangle)]
pub unsafe extern "C" fn ifc_geom_begin(lim: usize) { unsafe {
    let o = || Out { data: Vec::new(), idx: Vec::new(), nv: 0 };
    ST = Some(St { lim, out: [o(), o()], v: Vec::new(), i: Vec::new(), parts: Vec::new(), bx: no_box(), inv: Vec::new(), ini: Vec::new() });
}}
/// 終わり (溜め場を放す)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn ifc_geom_free() { unsafe { ST = None; }}
/// 物 1 つを始める (前の物の部分が残っていれば捨てる)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn ifc_geom_elem() { unsafe { let s = st(); s.v.clear(); s.i.clear(); s.parts.clear(); s.bx = no_box(); }}
/// web-ifc の頂点 (位置 3・法線 3 の f32) nf 個と番号 ni 個の置き場を用意し、頂点の置き場の位置を返す (番号は ifc_geom_in_idx)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn ifc_geom_in(nf: usize, ni: usize) -> *mut f32 { unsafe {
    let s = st();
    s.inv.resize(nf, 0.0); s.ini.resize(ni, 0);
    s.inv.as_mut_ptr()
}}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn ifc_geom_in_idx() -> *mut u32 { unsafe { st().ini.as_mut_ptr() }}   // 番号の置き場の位置
/// 置き場の部分 1 つを物に足す。m は 20 個の数: 置き方の行列 16 (列の順)・色 4 (0〜1)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn ifc_geom_part(ord: f64, m: *const f64) { unsafe {
    let s = st();
    let t = std::slice::from_raw_parts(m, 20);
    let n = normal_matrix(t);
    let col: [u8; 4] = std::array::from_fn(|k| to_i32(js_round(t[16 + k] * 255.0)) as u8);
    let ordb = (ord as f32).to_le_bytes();
    let (v0, i0, nv) = (s.v.len(), s.i.len(), s.inv.len() / 6);
    s.v.resize(v0 + nv * VB, 0);
    for (q, o) in s.inv.as_chunks::<6>().0.iter().zip(s.v[v0..].as_chunks_mut::<VB>().0) {
        let (x, y, z, nx, ny, nz) = (q[0] as f64, q[1] as f64, q[2] as f64, q[3] as f64, q[4] as f64, q[5] as f64);
        let p = [t[0] * x + t[4] * y + t[8] * z + t[12], -(t[2] * x + t[6] * y + t[10] * z + t[14]), t[1] * x + t[5] * y + t[9] * z + t[13]];
        let r = [n[0] * nx + n[3] * ny + n[6] * nz, -(n[2] * nx + n[5] * ny + n[8] * nz), n[1] * nx + n[4] * ny + n[7] * nz];
        for k in 0..3 {
            o[k * 4..k * 4 + 4].copy_from_slice(&(p[k] as f32).to_le_bytes());
            o[12 + k * 4..16 + k * 4].copy_from_slice(&(r[k] as f32).to_le_bytes());
        }
        o[24..28].copy_from_slice(&col);
        o[28..32].copy_from_slice(&ordb);
        grow(&mut s.bx, p);
    }
    s.i.extend_from_slice(&s.ini);
    s.parts.push(Part { alpha: (t[19] < 0.999) as usize, v0, nv, i0, ni: s.ini.len() });
}}
/// 【0.1128】IfcOpenShell で取り直した部分 1 つ (高さが z の座標・三角形ごとに分けた頂点 nv 個、色は頂点ごとに 4 バイト) を物に足す
#[unsafe(no_mangle)]
pub unsafe extern "C" fn ifc_geom_reserve(ord: f64, pos: *const f32, nrm: *const f32, rgba: *const u8, nv: usize, alpha: usize) { unsafe {
    let s = st();
    let (v0, i0) = (s.v.len(), s.i.len());
    if nv > 0 {
        let (p, n, c) = (std::slice::from_raw_parts(pos, nv * 3), std::slice::from_raw_parts(nrm, nv * 3), std::slice::from_raw_parts(rgba, nv * 4));
        let ordb = (ord as f32).to_le_bytes();
        s.v.resize(v0 + nv * VB, 0);
        for (v, o) in s.v[v0..].as_chunks_mut::<VB>().0.iter_mut().enumerate() {
            for k in 0..3 {
                o[k * 4..k * 4 + 4].copy_from_slice(&p[v * 3 + k].to_le_bytes());
                o[12 + k * 4..16 + k * 4].copy_from_slice(&n[v * 3 + k].to_le_bytes());
            }
            o[24..28].copy_from_slice(&c[v * 4..v * 4 + 4]);
            o[28..32].copy_from_slice(&ordb);
            grow(&mut s.bx, [p[v * 3] as f64, p[v * 3 + 1] as f64, p[v * 3 + 2] as f64]);
        }
        s.i.extend(0..nv as u32);
    }
    s.parts.push(Part { alpha: (alpha != 0) as usize, v0, nv, i0, ni: nv });
}}
/// 物の部分の数
#[unsafe(no_mangle)]
pub unsafe extern "C" fn ifc_geom_parts() -> usize { unsafe { st().parts.len() }}
/// p 番目の部分を入れる前に、先に渡しておく束 (0 不透明・1 半透明)。無ければ -1
#[unsafe(no_mangle)]
pub unsafe extern "C" fn ifc_geom_full(p: usize) -> i32 { unsafe {
    let s = st();
    let q = &s.parts[p];
    let n = s.out[q.alpha].nv;
    if n > 0 && n + q.nv > s.lim { q.alpha as i32 } else { -1 }
}}
/// p 番目の部分を束に移す
#[unsafe(no_mangle)]
pub unsafe extern "C" fn ifc_geom_commit(p: usize) { unsafe {
    let s = st();
    let q = &s.parts[p];
    let o = &mut s.out[q.alpha];
    o.data.extend_from_slice(&s.v[q.v0..q.v0 + q.nv * VB]);
    let base = o.nv as u32;
    o.idx.extend(s.i[q.i0..q.i0 + q.ni].iter().map(|&i| base.wrapping_add(i)));
    o.nv += q.nv;
}}
/// 物の範囲 (6 つの数) の位置
#[unsafe(no_mangle)]
pub unsafe extern "C" fn ifc_geom_box() -> *const f64 { unsafe { st().bx.as_ptr() }}
/// 束 a (0 不透明・1 半透明) の k: 0 頂点の数・1 頂点の位置・2 番号の数・3 番号の位置
#[unsafe(no_mangle)]
pub unsafe extern "C" fn ifc_geom_out(a: usize, k: u32) -> usize { unsafe {
    let o = &st().out[a];
    match k { 0 => o.nv, 1 => o.data.as_ptr() as usize, 2 => o.idx.len(), _ => o.idx.as_ptr() as usize }
}}
/// 受け取った束を空にする (置き場は残す)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn ifc_geom_clear(a: usize) { unsafe { let o = &mut st().out[a]; o.data.clear(); o.idx.clear(); o.nv = 0; }}

/// 線形の点 n 個 (web-ifc の座標 x, y, z の f64) に線形自身の置き場所 w (高さが z、列の順に 16 個) を掛け、高さが z の f32 にして同じ所の頭から書く。
/// c は原点へ寄せた分 (x, y, z)。いったん寄せる前の z の座標に戻して掛ける
#[unsafe(no_mangle)]
pub unsafe extern "C" fn ifc_geom_align(p: *mut f64, n: usize, c: *const f64, w: *const f64) { unsafe {
    let (c, w) = (std::slice::from_raw_parts(c, 3), std::slice::from_raw_parts(w, 16));
    let out = p.cast::<f32>();
    for i in 0..n {
        let (px, py, pz) = (*p.add(i * 3), *p.add(i * 3 + 1), *p.add(i * 3 + 2));
        let (x, y, z) = (px - c[0], -(pz - c[2]), py - c[1]);
        let q = [w[0] * x + w[4] * y + w[8] * z + w[12], w[1] * x + w[5] * y + w[9] * z + w[13], w[2] * x + w[6] * y + w[10] * z + w[14]];
        *out.add(i * 3) = (q[0] + c[0]) as f32;   // 書く所は読み終えた所より前
        *out.add(i * 3 + 1) = (q[1] - c[2]) as f32;
        *out.add(i * 3 + 2) = (q[2] + c[1]) as f32;
    }
}}

/// 最初に見せる範囲 (mainBox)。e は物ごとに 7 つ (範囲 6・三角形の数)。三角形の 95 % を占める物の範囲が全体の 3 分の 1 より小さいときだけ、
/// その範囲を OUT_F64 に入れて 1 を返す。それ以外は 0 (全体を見せる)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn ifc_geom_main_box(e: *const f64, n: usize) -> u32 { unsafe {
    if n < 3 { return 0; }
    let e = std::slice::from_raw_parts(e, n * 7);
    let el = |i: usize| &e[i * 7..i * 7 + 7];
    let mid = |k: usize| -> f64 {   // 三角形の数で重みを付けた中央
        let mut s: Vec<(f64, f64)> = (0..n).map(|i| ((el(i)[k] + el(i)[k + 3]) / 2.0, el(i)[6])).collect();
        crate::base::jsutil::js_sort_by(&mut s, |a, b| a.0 - b.0);
        let half = s.iter().fold(0.0, |a, x| a + x.1) / 2.0;
        let mut c = 0.0;
        for x in &s { c += x.1; if c >= half { return x.0; } }
        0.0
    };
    let m = [mid(0), mid(1), mid(2)];
    let mut near: Vec<(usize, f64)> = (0..n).map(|i| { let b = el(i); (i, hypot3((b[0] + b[3]) / 2.0 - m[0], (b[1] + b[4]) / 2.0 - m[1], (b[2] + b[5]) / 2.0 - m[2])) }).collect();
    crate::base::jsutil::js_sort_by(&mut near, |a, b| a.1 - b.1);
    let total = (0..n).fold(0.0, |a, i| a + el(i)[6]);
    let (mut all, mut bx) = (no_box(), no_box());
    let widen = |b: &mut [f64; 6], x: &[f64]| for i in 0..3 { b[i] = js_min(b[i], x[i]); b[i + 3] = js_max(b[i + 3], x[i + 3]); };
    let mut c = 0.0;
    for &(i, _) in &near {
        widen(&mut all, el(i));
        if c < total * 0.95 { widen(&mut bx, el(i)); }
        c += el(i)[6];
    }
    let size = |b: &[f64; 6]| hypot3(b[3] - b[0], b[4] - b[1], b[5] - b[2]);
    if !(size(&bx) * 3.0 < size(&all)) { return 0; }
    crate::OUT_F64 = bx.to_vec();
    1
}}

/// 範囲 b の角を向き n に当てた最小と最大 (spanOn)
fn span(b: &[f64], n: &[f64]) -> (f64, f64) {
    let (mut lo, mut hi) = (INF, -INF);
    for c in 0..8 {
        let v = (if c & 1 != 0 { b[3] } else { b[0] }) * n[0] + (if c & 2 != 0 { b[4] } else { b[1] }) * n[1] + (if c & 4 != 0 { b[5] } else { b[2] }) * n[2];
        lo = js_min(lo, v); hi = js_max(hi, v);
    }
    (lo, hi)
}
/// 測点: 線形 d (x, y, z の並び) の始めから at の割合の水平の長さの所の 点 3・水平の向き 2・始点からの長さ・全長。長さが無ければ None
fn station(d: &[f32], at: f64) -> Option<[f64; 7]> {
    let n = d.len() / 3;
    let g = |i: usize| d[i] as f64;
    let mut c = vec![0.0f64; n];
    for i in 1..n { c[i] = c[i - 1] + hypot2(g(i * 3) - g(i * 3 - 3), g(i * 3 + 1) - g(i * 3 - 2)); }
    let l = *c.last()?;
    if !(l > 0.0) { return None; }
    let s = l * js_min(1.0, js_max(0.0, at));
    let mut i = 1;
    while i < n - 1 && (c[i] < s || c[i] == c[i - 1]) { i += 1; }
    while i > 1 && c[i] == c[i - 1] { i -= 1; }   // 長さ 0 の区間は飛ばす
    let k = if c[i] > c[i - 1] { (s - c[i - 1]) / (c[i] - c[i - 1]) } else { 0.0 };
    let a = i - 1;
    let p = |j: usize| g(a * 3 + j) + (g(i * 3 + j) - g(a * 3 + j)) * k;
    let (tx, ty) = (g(i * 3) - g(a * 3), g(i * 3 + 1) - g(a * 3 + 1));
    let h = hypot2(tx, ty);
    let tl = if h == 0.0 || h.is_nan() { 1.0 } else { h };
    Some([p(0), p(1), p(2), tx / tl, ty / tl, s, l])
}
unsafe fn f32s<'a>(p: *const f32, n: usize) -> &'a [f32] { unsafe { if n == 0 { &[] } else { std::slice::from_raw_parts(p, n) } }}   // JS が置いた f32 の並び (無ければ空)
/// 測点を OUT_F64 に (7 つ)。長さが無ければ空
#[unsafe(no_mangle)]
pub unsafe extern "C" fn ifc_geom_station(d: *const f32, n: usize, at: f64) { unsafe { crate::OUT_F64 = station(f32s(d, n), at).map_or(Vec::new(), |v| v.to_vec()); }}
/// 範囲 b (6 つ) を向き n (3 つ) に当てた最小と最大を OUT_F64 に
#[unsafe(no_mangle)]
pub unsafe extern "C" fn ifc_geom_span(b: *const f64) { unsafe {
    let b = std::slice::from_raw_parts(b, 9);
    let (lo, hi) = span(b, &b[6..9]);
    crate::OUT_F64 = vec![lo, hi];
}}
/// 切る面の並び (clipPlanes。1 つ 4 つの数 nx ny nz d、残す側は n·x <= d) を OUT_F64 に。切っていなければ空。
/// a は 切り方 (0 X・1 Y・2 高さ・3 押した面・4 箱・5 測点・6 階)、v は 範囲 6・位置の割合・逆にするか・向き 3 (3 のとき)・箱の割合 6・床と次の床の高さ (6 のとき)、
/// has は 3・6 の材料があるか、d は 5 のときの線形
#[unsafe(no_mangle)]
pub unsafe extern "C" fn ifc_geom_clip(a: i32, v: *const f64, has: u32, d: *const f32, nd: usize) { unsafe {
    let v = std::slice::from_raw_parts(v, 19);
    let o = &mut *(&raw mut crate::OUT_F64);
    o.clear();
    let b = &v[..6];
    if !(b[3] >= b[0]) { return; }
    let at = js_min(1.0, js_max(0.0, v[6]));
    let flip = v[7] != 0.0;
    match a {
        0..=2 => {
            let k = a as usize;
            let mut n = [0.0, 0.0, 0.0, b[k] + (b[k + 3] - b[k]) * at];
            n[k] = 1.0;
            o.extend(n.map(|x| if flip { -x } else { x }));
        }
        3 if has != 0 => {
            let f = &v[8..11];
            let (lo, hi) = span(b, f);
            let n = [f[0], f[1], f[2], lo + (hi - lo) * at];
            o.extend(n.map(|x| if flip { -x } else { x }));
        }
        4 => for k in 0..3 {
            let (x, y) = (v[11 + k * 2], v[12 + k * 2]);
            let lo = b[k] + (b[k + 3] - b[k]) * js_min(x, y);
            let hi = b[k] + (b[k + 3] - b[k]) * js_max(x, y);
            if lo > b[k] { let mut n = [0.0, 0.0, 0.0, -lo]; n[k] = -1.0; o.extend(n); }
            if hi < b[k + 3] { let mut n = [0.0, 0.0, 0.0, hi]; n[k] = 1.0; o.extend(n); }
        },
        5 => if let Some(s) = station(f32s(d, nd), v[6]) {   // 線の先の側を残す (線の向き t、残す側は t·x >= t·P)
            let w = -(s[3] * s[0] + s[4] * s[1]);
            o.extend(if flip { [s[3], s[4], 0.0, -w] } else { [-s[3], -s[4], 0.0, w] });
        },
        6 if has != 0 => {   // 床から高さの at の所より上と、床より 15 % 下より下を省く
            let (z0, h) = (v[17], v[18] - v[17]);
            o.extend([0.0, 0.0, 1.0, z0 + h * at, 0.0, 0.0, -1.0, -(z0 - h * 0.15)]);
        }
        _ => {}
    }
}}
/// 階の床の高さ (storeyLevels)。v は階ごとに 物の数・物ごとの (下, 上)。OUT_F64 に 階の番号・床・次の階の床 (無ければ物の一番上) を床の低い順に。物の無い階は出さない
#[unsafe(no_mangle)]
pub unsafe extern "C" fn ifc_geom_storeys(v: *const f64, n: usize) { unsafe {
    let v: &[f64] = if n == 0 { &[] } else { std::slice::from_raw_parts(v, n) };
    let mut out: Vec<(f64, f64, f64)> = Vec::new();
    let (mut i, mut no) = (0, 0.0);
    while i < n {
        let c = v[i] as usize;
        let bs = &v[i + 1..i + 1 + c * 2];
        i += 1 + c * 2;
        no += 1.0;
        if c == 0 { continue; }
        let (mut lo, mut hi) = (INF, -INF);
        for b in bs.as_chunks::<2>().0 { lo = js_min(lo, b[0]); hi = js_max(hi, b[1]); }
        let q = js_max(1e-6, (hi - lo) * 1e-3);
        // 床は、物の下の高さを q 刻みにして一番多い所 (同じ数なら低い方)
        let mut cnt: std::collections::HashMap<u64, u32> = std::collections::HashMap::new();
        for b in bs.as_chunks::<2>().0 { let k = js_round(b[0] / q) + 0.0; *cnt.entry(if k.is_nan() { f64::NAN.to_bits() } else { k.to_bits() }).or_insert(0) += 1; }
        let (mut best, mut bk) = (0, 0.0);
        for (k, c) in cnt { let k = f64::from_bits(k); if c > best || (c == best && k < bk) { best = c; bk = k; } }
        out.push((no - 1.0, bk * q, hi));
    }
    crate::base::jsutil::js_sort_by(&mut out, |a, b| a.1 - b.1);
    for i in 0..out.len().saturating_sub(1) { if out[i + 1].1 > out[i].1 { out[i].2 = out[i + 1].1; } }
    crate::OUT_F64 = out.iter().flat_map(|x| [x.0, x.1, x.2]).collect();
}}
