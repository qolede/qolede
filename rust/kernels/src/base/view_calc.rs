// 【追加 0.11972】画面に出す形・画素を作る小さな計算 (0.11951 までは TypeScript)。JS は物から数を拾って f64 の並びにするだけで、計算はここ。
//   ・view_px_mask・view_px_fit      図面に貼った白黒の絵の透かし (sxf-raster.ts の maskFrom)、中の縮小画像の拡大縮小 (thumbnails.ts の CadEarlyThumb.fit)
//   ・lx_gl・lx_tin_svg・lx_tin_idx・lx_plan_z・lx_zrange  LandXML の面の頂点・辺の線・線形の高さ・高さの範囲 (landxml-draw.ts)
//   ・lx_map_begin・lx_map_pos  LandXML を地図に重ねる位置 (landxml-gl.ts の MapOverlay の格子と補間)
//   ・shp_scene            Shapefile の 3D の場面 (shapefile-view.ts の scene3d)
//   ・ios_place・ios_elem  IfcOpenShell が三角形にした物 (ios/convert.ts)
//   ・geo_ll_many          GeoJSON の平面直角座標 → 経緯度 (geo-map.ts の fromGeoJson の toLL)
//   ・dm_shapes・dm_pick   DM を地図に重ねる形・押した要素 (geo-overlay.ts の drawDm・dm-view.ts の pick)
//   ・sxf_pick             SXF の属性のグループを押した所から (cad-engine/sxf/attr-pick.ts の pick・dist)
// 移す前の TypeScript は tests/unit/ref/view-11972/ に凍結し、試験 wasm-kernels-11972 が比べる。
// 三角関数・Math.hypot は JS の Math を呼ぶ。Math.min・Math.max・Math.round は NaN と -0 も JS と同じにする。
use crate::cad::common::acis::{cos, hypot2, js_max, js_min, sin};
use crate::cad::common::pick::seg_dist;
use crate::base::jsnum::js_round;
use crate::base::jsutil::{js_sort_by, js_to_fixed_push};
use crate::geo::plane::{plane_out1, plane_to_ll};
use crate::points::thin::to_u8;
use std::collections::HashSet;
use std::f64::consts::PI;

#[link(wasm_import_module = "env")]
unsafe extern "C" {
    fn js_tan(x: f64) -> f64;   // JS の Math.tan を呼ぶ
    fn js_log(x: f64) -> f64;   // JS の Math.log を呼ぶ
    fn js_hypot3(a: f64, b: f64, c: f64) -> f64;   // JS の Math.hypot (3 引数)
}
const INF: f64 = f64::INFINITY;
const NAN: f64 = f64::NAN;
unsafe fn sl<'a, T>(p: *const T, n: usize) -> &'a [T] { unsafe { if n == 0 { &[] } else { std::slice::from_raw_parts(p, n) } }}   // JS が置いた並び
unsafe fn slm<'a, T>(p: *mut T, n: usize) -> &'a mut [T] { unsafe { if n == 0 { &mut [] } else { std::slice::from_raw_parts_mut(p, n) } }}   // JS が置いた並び (書き直す)
fn out(v: Vec<f64>) { unsafe { crate::OUT_F64 = v; } }   // 数の出力
fn or1(v: f64) -> f64 { if v == 0.0 || v.is_nan() { 1.0 } else { v } }   // JS の v || 1

// ---- 画素 ----
/// RGBA の明るさから透明度を作る (黒い図形 → 不透明、白い地 → 透明)。その場で書き直す
#[unsafe(no_mangle)]
pub unsafe extern "C" fn view_px_mask(p: *mut u8, n: usize) { unsafe {
    for q in slm(p, n).as_chunks_mut::<4>().0 {
        let a = 255.0 - js_round((q[0] as f64 * 299.0 + q[1] as f64 * 587.0 + q[2] as f64 * 114.0) / 1000.0);
        q[0] = 0; q[1] = 0; q[2] = 0; q[3] = a as u8;
    }
}}
/// 画像 s (sw × sh の RGBA) を size × size の白い四角の真ん中に、縦横の比を保って置いた画素 (双線形) を RESULT に
#[unsafe(no_mangle)]
pub unsafe extern "C" fn view_px_fit(s: *const u8, sw: usize, sh: usize, size: usize) { unsafe {
    let s = sl(s, sw * sh * 4);
    let mut d = vec![255u8; size * size * 4];
    let (szf, swf, shf) = (size as f64, sw as f64, sh as f64);
    let k = js_min(szf / swf, szf / shf);
    let (w, h) = (js_max(1.0, js_round(swf * k)) as usize, js_max(1.0, js_round(shf * k)) as usize);
    let (ox, oy) = ((size - w.min(size)) >> 1, (size - h.min(size)) >> 1);
    let at = |i: usize, n: f64| -> (usize, usize, f64) {   // i 番目の画素が見る元の画素 2 つと重み
        let f = js_min(n - 1.0, js_max(0.0, (i as f64 + 0.5) / k - 0.5));
        let a = f.floor();
        (a as usize, js_min(n - 1.0, a + 1.0) as usize, f - a)
    };
    let xs: Vec<(usize, usize, f64)> = (0..w).map(|x| at(x, swf)).collect();
    for y in 0..h {
        let (y0, y1, wy) = at(y, shf);
        let (r0, r1) = (y0 * sw * 4, y1 * sw * 4);
        let mut o = ((oy + y) * size + ox) * 4;
        for &(x0, x1, wx) in &xs {
            for c in 0..3 {
                let g = |i: usize| s[i + c] as f64;
                let v = (g(r0 + x0 * 4) * (1.0 - wx) + g(r0 + x1 * 4) * wx) * (1.0 - wy) + (g(r1 + x0 * 4) * (1.0 - wx) + g(r1 + x1 * 4) * wx) * wy;
                if let Some(q) = d.get_mut(o + c) { *q = v.round_ties_even() as u8; }   // Uint8ClampedArray の丸め (0.5 は偶数へ)
            }
            o += 4;
        }
    }
    crate::set_result(d);
}}

// ---- LandXML ----
/// 点の並び (東, 北, 高さ の f64。全体の at 番目の数から n 個) を、原点を引いた f32 の (東, -北, 高さ-最低) に、同じ置き場の頭から書く。
/// bx = [最低, 最高] を広げる
#[unsafe(no_mangle)]
pub unsafe extern "C" fn lx_gl(p: *mut f64, n: usize, at: usize, ox: f64, oy: f64, zmin: f64, bx: *mut f64) { unsafe {
    let (dst, bx) = (p.cast::<f32>(), slm(bx, 2));
    for i in 0..n {
        let v = p.add(i).read();
        let r = match (at + i) % 3 {
            0 => v - ox,
            1 => -(v - oy),
            _ => {
                let z = if v.is_nan() { 0.0 } else { v - zmin };
                if z < bx[0] { bx[0] = z; }
                if z > bx[1] { bx[1] = z; }
                z
            }
        };
        dst.add(i).write(r as f32);   // 読む所 (8 バイト) は書く所 (4 バイト) より後ろにあるので、先の数を壊さない
    }
}}
/// 小さな面の三角形の辺を SVG の線に (同じ辺は 1 度だけ)。pts は点ごとに (東, 北)、f は三角形の角 3 つずつの番号 (番号 n 以上は無い点)。
/// count は前の面までに書いた辺の数、max に届いたら打ち切り。文は OUT_TEXT に、書いた後の辺の数を返す
#[unsafe(no_mangle)]
pub unsafe extern "C" fn lx_tin_svg(pts: *const f64, n: usize, f: *const u32, nf: usize, ox: f64, oy: f64, mut count: usize, max: usize) -> usize { unsafe {
    let (pts, f) = (sl(pts, n * 2), sl(f, nf * 3));
    let mut seen: HashSet<(u32, u32)> = HashSet::new();
    let mut s = String::new();
    'faces: for t in f.as_chunks::<3>().0 {
        for e in 0..3 {
            let (a, b) = (t[e], t[(e + 1) % 3]);
            if !seen.insert((a.min(b), a.max(b))) { continue; }
            let (a, b) = (a as usize, b as usize);
            if a >= n || b >= n { continue; }
            for (c, i) in [('M', a), ('L', b)] {
                s.push(c);
                js_to_fixed_push(&mut s, pts[i * 2] - ox, 4);
                s.push(' ');
                js_to_fixed_push(&mut s, -(pts[i * 2 + 1] - oy), 4);
            }
            count += 1;
            if count >= max { break 'faces; }
        }
    }
    crate::text_clear();
    crate::text_push(&s);
    count
}}
/// 角 3 つとも在る三角形だけを RESULT に (u32)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn lx_tin_idx(f: *const u32, nf: usize, n: usize) { unsafe {
    let mut o = Vec::with_capacity(nf * 12);
    for t in sl(f, nf * 3).as_chunks::<3>().0 {
        if t.iter().all(|&i| (i as usize) < n) { for i in t { o.extend_from_slice(&i.to_le_bytes()); } }
    }
    crate::set_result(o);
}}
/// 線形の点 (始点からの長さ cum) の計画の高さを縦断の折れ線 (測点, 高さ の np 組) から。F64 = [最低, 最高 (z0・z1 から広げる、基準 zbase を引いた値), 高さ…]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn lx_plan_z(cum: *const f64, n: usize, sta: f64, prof: *const f64, np: usize, zbase: f64, mut z0: f64, mut z1: f64) { unsafe {
    let (cum, prof) = (sl(cum, n), sl(prof, np * 2));
    let mut ix: Vec<usize> = (0..np).collect();
    js_sort_by(&mut ix, |a, b| prof[a * 2] - prof[b * 2]);
    let p = |i: usize| (prof[ix[i] * 2], prof[ix[i] * 2 + 1]);
    let mut o = vec![0.0, 0.0];
    let mut k = 1usize;   // 測点は増える一方なので、探す位置を前へ進めるだけ
    for &c in cum {
        let s = sta + c;
        let z = if s <= p(0).0 { p(0).1 } else {
            while k < np && s > p(k).0 { k += 1; }
            if k >= np { p(np - 1).1 } else {
                let (a, b) = (p(k - 1), p(k));
                a.1 + (b.1 - a.1) * ((s - a.0) / or1(b.0 - a.0))
            }
        };
        z0 = js_min(z0, z - zbase); z1 = js_max(z1, z - zbase);
        o.push(z);
    }
    o[0] = z0; o[1] = z1;
    out(o);
}}
/// 高さの並びで範囲を広げる。F64 = [最低, 最高] (基準 zbase を引いた値)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn lx_zrange(p: *const f64, n: usize, zbase: f64, mut z0: f64, mut z1: f64) { unsafe {
    for &z in sl(p, n) { z0 = js_min(z0, z - zbase); z1 = js_max(z1, z - zbase); }
    out(vec![z0, z1]);
}}

const R_MERC: f64 = 6378137.0;
fn merc_x(lon: f64) -> f64 { R_MERC * lon * PI / 180.0 }   // 経度をメルカトル図法の x (m) に
fn merc_y(lat: f64) -> f64 { unsafe { R_MERC * js_log(js_tan(PI / 4.0 + lat * PI / 360.0)) } }   // 緯度をメルカトル図法の y (m) に
fn to_ll(zone: f64, n: f64, e: f64) -> (f64, f64) { let lat = plane_to_ll(zone, n, e); (lat, plane_out1()) }   // 平面直角 (北, 東) → (緯度, 経度)
/// 地図に重ねる範囲の格子 (点の位置をメルカトル図法で正確に求めておく)
struct Grid { gx: Vec<[f64; 2]>, nx: usize, ny: usize, org: [f64; 2], size: [f64; 2], m0: [f64; 2] }
static mut GRID: Option<Grid> = None;
/// 範囲 (原点 ox, oy・幅 w・高さ h) の格子を作る。1 マスは cell まで、1 辺 17〜max 点。F64 = [真ん中の x, y (メルカトル), 真ん中の緯度の sec]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn lx_map_begin(zone: f64, ox: f64, oy: f64, w: f64, h: f64, cell: f64, max: f64) { unsafe {
    let gn = |len: f64| js_min(max, js_max(17.0, (len / cell).ceil() + 1.0));
    let (nx, ny) = (gn(w), gn(h));
    let mut gx = Vec::with_capacity((nx * ny) as usize);
    for j in 0..ny as usize {
        for i in 0..nx as usize {
            let (lat, lon) = to_ll(zone, oy + h * j as f64 / (ny - 1.0), ox + w * i as f64 / (nx - 1.0));
            gx.push([merc_x(lon), merc_y(lat)]);
        }
    }
    let (lat, lon) = to_ll(zone, oy + h / 2.0, ox + w / 2.0);
    let m0 = [merc_x(lon), merc_y(lat)];
    out(vec![m0[0], m0[1], 1.0 / cos(lat * PI / 180.0)]);
    GRID = Some(Grid { gx, nx: nx as usize, ny: ny as usize, org: [ox, oy], size: [w, h], m0 });
}}
/// 面の頂点 (原点を引いた f32 の 東, -北, 高さ) n 個を、地図の位置 (格子から補間、真ん中を引く) にその場で書き直す
#[unsafe(no_mangle)]
#[allow(static_mut_refs)]
pub unsafe extern "C" fn lx_map_pos(p: *mut f32, n: usize) { unsafe {
    let Some(g) = GRID.as_ref() else { return };
    let (nx, ny) = (g.nx as f64, g.ny as f64);
    for q in slm(p, n * 3).as_chunks_mut::<3>().0 {
        let (e, no) = (q[0] as f64 + g.org[0], g.org[1] - q[1] as f64);
        let u = js_min(nx - 1.000001, js_max(0.0, (e - g.org[0]) / or1(g.size[0]) * (nx - 1.0)));
        let v = js_min(ny - 1.000001, js_max(0.0, (no - g.org[1]) / or1(g.size[1]) * (ny - 1.0)));
        let r = if u.is_nan() || v.is_nan() { [NAN; 2] } else {
            let (i, j) = (u.floor(), v.floor());
            let (fu, fv) = (u - i, v - j);
            let a = j as usize * g.nx + i as usize;
            let (c0, c1, c2, c3) = (g.gx[a], g.gx[a + 1], g.gx[a + g.nx], g.gx[a + g.nx + 1]);
            [0, 1].map(|k| c0[k] * (1.0 - fu) * (1.0 - fv) + c1[k] * fu * (1.0 - fv) + c2[k] * (1.0 - fu) * fv + c3[k] * fu * fv)
        };
        q[0] = (r[0] - g.m0[0]) as f32;
        q[1] = (r[1] - g.m0[1]) as f32;
    }
}}

// ---- Shapefile の 3D ----
/// 点 (x, y, z) の並び: 線の点 nl 個・三角形の角 nt 個・点 np 個。F64 = [x0, y0, z0, z1, 幅, 高さ, 線と点の (東, 北) …]、RESULT = 三角形の頂点 (f32)。
/// 範囲が決まらなければ 0 を返す
#[unsafe(no_mangle)]
pub unsafe extern "C" fn shp_scene(p: *const f64, nl: usize, nt: usize, np: usize, geographic: i32) -> i32 { unsafe {
    let p = sl(p, (nl + nt + np) * 3);
    let (mut lo, mut hi) = ([INF; 3], [-INF; 3]);
    for q in p.as_chunks::<3>().0 { for k in 0..3 { lo[k] = js_min(lo[k], q[k]); hi[k] = js_max(hi[k], q[k]); } }
    if !(lo[0] <= hi[0]) { return 0; }
    let (kx, ky) = if geographic != 0 { (111320.0 * cos((lo[1] + hi[1]) / 2.0 * PI / 180.0), 110574.0) } else { (1.0, 1.0) };
    let en = |q: &[f64]| ((q[0] - lo[0]) * kx, (q[1] - lo[1]) * ky);   // 左下からの東・北の距離 (経緯度ならおよその m に)
    let mut o = vec![lo[0], lo[1], lo[2], hi[2], js_max((hi[0] - lo[0]) * kx, 1e-6), js_max((hi[1] - lo[1]) * ky, 1e-6)];
    let (a, b) = (nl * 3, (nl + nt) * 3);
    for q in p[..a].as_chunks::<3>().0.iter().chain(p[b..].as_chunks::<3>().0.iter()) { let (e, n) = en(q); o.push(e); o.push(n); }
    out(o);
    let mut r = Vec::with_capacity(nt * 12);
    for q in p[a..b].as_chunks::<3>().0 {
        let (e, n) = en(q);
        for v in [e, -n, q[2] - lo[2]] { r.extend_from_slice(&(v as f32).to_le_bytes()); }
    }
    crate::set_result(r);
    1
}}

// ---- IfcOpenShell の形 ----
/// 高さが z のファイルの座標を、web-ifc の寄せ方 (列の順の 4×4 の c) で Qolédé の座標に
fn place(c: &[f64], x: f64, y: f64, z: f64) -> [f64; 3] {
    let (ux, uy, uz) = (x, z, -y);
    let r = |k: usize| c[k] * ux + c[k + 4] * uy + c[k + 8] * uz + c[k + 12];
    [r(0), -r(2), r(1)]
}
/// 点 1 つを置く (F64 に 3 つ)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn ios_place(c: *const f64, x: f64, y: f64, z: f64) { unsafe { out(place(sl(c, 16), x, y, z).to_vec()); }}
/// 物 1 つ。v は頂点 (x, y, z) nv 個、f は三角形の角の番号 nt 組、mi は三角形ごとの材料の番号 (無ければ -1)、mats は材料ごとに [r, g, b, 透明さ, 色があるか]。
/// F64 = [不透明の頂点の数, 透明の頂点の数]、RESULT = 不透明・透明の順に 位置 (f32×3)・法線 (f32×3)・色 (4 バイト) の並び
#[unsafe(no_mangle)]
pub unsafe extern "C" fn ios_elem(v: *const f64, nv: usize, f: *const u32, nt: usize, mi: *const i32, mats: *const f64, nm: usize, c: *const f64) { unsafe {
    let (v, f, mi, mats, c) = (sl(v, nv * 3), sl(f, nt * 3), sl(mi, nt), sl(mats, nm * 5), sl(c, 16));
    let placed: Vec<[f64; 3]> = v.as_chunks::<3>().0.iter().map(|p| place(c, p[0], p[1], p[2])).collect();
    let mat = |t: usize| if mi[t] >= 0 { mats.get(mi[t] as usize * 5..mi[t] as usize * 5 + 5) } else { None };
    let mut res = Vec::new();
    let mut counts = vec![0.0; 2];
    for g in 0..2 {
        let (mut pos, mut nrm, mut col): (Vec<u8>, Vec<u8>, Vec<u8>) = (Vec::new(), Vec::new(), Vec::new());
        for t in 0..nt {
            let m = mat(t);
            if m.is_some_and(|m| m[3] > 0.0) as usize != g { continue; }
            let i = [f[t * 3] as usize, f[t * 3 + 1] as usize, f[t * 3 + 2] as usize];
            if i.iter().any(|&i| i >= nv) { continue; }
            let [a, b, d] = i.map(|i| placed[i]);
            let (e, h) = ([b[0] - a[0], b[1] - a[1], b[2] - a[2]], [d[0] - a[0], d[1] - a[1], d[2] - a[2]]);
            let n = [e[1] * h[2] - e[2] * h[1], e[2] * h[0] - e[0] * h[2], e[0] * h[1] - e[1] * h[0]];
            let len = js_hypot3(n[0], n[1], n[2]);
            if !(len > 0.0) { continue; }   // 潰れた三角形は描かない
            let rgb = match m { Some(m) if m[4] != 0.0 => [m[0], m[1], m[2]], _ => [0.7; 3] };
            let al = js_round(255.0 * js_min(1.0, js_max(0.0, 1.0 - m.map_or(0.0, |m| m[3]))));
            for p in [a, b, d] {
                for k in 0..3 { pos.extend_from_slice(&(p[k] as f32).to_le_bytes()); nrm.extend_from_slice(&((n[k] / len) as f32).to_le_bytes()); }
                for k in 0..3 { col.push(to_u8(js_round(rgb[k] * 255.0))); }
                col.push(to_u8(al));
            }
        }
        counts[g] = (col.len() / 4) as f64;
        res.extend(pos); res.extend(nrm); res.extend(col);
    }
    out(counts);
    crate::set_result(res);
}}

// ---- 平面直角座標 → 経緯度 ----
fn in_japan(lat: f64, lon: f64) -> bool { lat.is_finite() && lon.is_finite() && (20.0..=46.0).contains(&lat) && (122.0..=154.0).contains(&lon) }   // 日本の範囲に入るか
/// 座標 (東, 北。swap なら 北, 東) n 組を (経度, 緯度) に。日本の外は NaN。外の数を返す
#[unsafe(no_mangle)]
pub unsafe extern "C" fn geo_ll_many(zone: f64, swap: i32, p: *mut f64, n: usize) -> usize { unsafe {
    let mut outside = 0;
    for q in slm(p, n * 2).as_chunks_mut::<2>().0 {
        let (lat, lon) = if swap != 0 { to_ll(zone, q[0], q[1]) } else { to_ll(zone, q[1], q[0]) };
        if in_japan(lat, lon) { q[0] = lon; q[1] = lat; } else { q[0] = NAN; q[1] = NAN; outside += 1; }
    }
    outside
}}

// ---- DM (数値地形図データ) ----
// 図形の並び (JS の flatEnts): 図形ごとに [番号 k, 画層の番号, 種類, 面か, 閉じているか, 数 n, 数…]
//   種類 0 線分 [ax, ay, bx, by]・1 折れ線 [x, y …]・2 円 [cx, cy, r, 始めの角, 終わりの角]・3 円弧 (同じ)・4 点 [x, y]・5 文字 [x, y]・6 ほか・7 箱 [minX, minY, maxX, maxY]
struct Ent<'a> { k: f64, layer: usize, kind: u32, area: bool, closed: bool, d: &'a [f64] }
fn ents(d: &[f64], mut f: impl FnMut(Ent)) {   // 図形を順に f へ
    let mut i = 0;
    while i + 6 <= d.len() {
        let n = d[i + 5] as usize;
        f(Ent { k: d[i], layer: d[i + 1] as usize, kind: d[i + 2] as u32, area: d[i + 3] != 0.0, closed: d[i + 4] != 0.0, d: &d[i + 6..i + 6 + n] });
        i += 6 + n;
    }
}
/// 地図に重ねる形。F64 = [日本の外の点の数, 図形ごとに 番号 k・形 (1 点・2 線・3 面)・点の数 n・(経度, 緯度) n 組 …] (描けない図形は出さない)。zone が 0 なら全部外
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dm_shapes(p: *const f64, len: usize, zone: f64) { unsafe {
    let mut o = vec![0.0];
    let mut outside = 0.0;
    ents(sl(p, len), |e| {
        let mut v: Vec<[f64; 2]> = Vec::new();
        let mut ok = true;   // すべての点が日本の中
        let mut add = |x: f64, y: f64| {
            let (lat, lon) = if zone == 0.0 { (NAN, NAN) } else { to_ll(zone, y, x) };
            if in_japan(lat, lon) { v.push([lon, lat]); } else { outside += 1.0; ok = false; }
        };
        let mut form = 2.0;
        match e.kind {
            0 => { add(e.d[0], e.d[1]); add(e.d[2], e.d[3]); if !ok { return; } }
            1 => {
                for q in e.d.as_chunks::<2>().0 { add(q[0], q[1]); }
                if v.len() < 2 { return; }
                if e.closed { if v.len() >= 3 && e.area { form = 3.0; } let a = v[0]; v.push(a); }
            }
            2 | 3 => {
                let (cx, cy, r, a0, mut a1) = (e.d[0], e.d[1], e.d[2], e.d[3], e.d[4]);
                if a1 <= a0 { a1 += 360.0; }
                let n = js_max(8.0, js_min(64.0, ((a1 - a0) / 10.0).ceil()));
                let mut q = 0.0;
                while q <= n { let t = (a0 + (a1 - a0) * q / n) * PI / 180.0; add(cx + r * cos(t), cy + r * sin(t)); q += 1.0; }
                if v.len() < 2 { return; }
            }
            4 => { add(e.d[0], e.d[1]); if !ok { return; } form = 1.0; }
            _ => return,
        }
        o.extend_from_slice(&[e.k, form, v.len() as f64]);
        for q in &v { o.extend_from_slice(q); }
    });
    o[0] = outside;
    out(o);
}}
/// 押した所 (wx, wy) の要素の番号。線・点・円・文字は tol 以内で最も近いもの、無ければ点を含む面 (いちばん小さいもの)、無ければ -1。vis は画層ごとに出ているか
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dm_pick(p: *const f64, len: usize, vis: *const u8, nl: usize, wx: f64, wy: f64, tol: f64) -> f64 { unsafe {
    let vis = sl(vis, nl);
    let (mut best, mut best_d, mut in_best, mut in_area) = (-1.0, tol, -1.0, INF);
    ents(sl(p, len), |e| {
        if vis[e.layer] == 0 { return; }
        let mut d = INF;
        match e.kind {
            0 => d = seg_dist(wx, wy, e.d[0], e.d[1], e.d[2], e.d[3]),
            1 => {
                let n = e.d.len() / 2;
                let at = |i: usize| (e.d[i * 2], e.d[i * 2 + 1]);
                let (mut c, mut area) = (0u32, 0.0);
                for i in 0..if e.closed { n } else { n.saturating_sub(1) } {
                    let ((ax, ay), (bx, by)) = (at(i), at((i + 1) % n));
                    d = js_min(d, seg_dist(wx, wy, ax, ay, bx, by));
                    if e.closed {
                        if (ay > wy) != (by > wy) && wx < (bx - ax) * (wy - ay) / (by - ay) + ax { c += 1; }
                        area += ax * by - bx * ay;
                    }
                }
                if e.closed && c & 1 == 1 && e.area && area.abs() / 2.0 < in_area { in_area = area.abs() / 2.0; in_best = e.k; }
            }
            2 | 3 => d = (hypot2(e.d[0] - wx, e.d[1] - wy) - e.d[2]).abs(),
            4 | 5 => d = hypot2(e.d[0] - wx, e.d[1] - wy),
            _ => {}
        }
        if d <= best_d { best_d = d; best = e.k; }
    });
    if best >= 0.0 { best } else { in_best }
}}

// ---- SXF の属性 ----
/// 点と図形の離れ (線分・折れ線は線から、閉じた折れ線は中なら 0、ほかは箱から)
fn sxf_dist(e: &Ent, x: f64, y: f64) -> f64 {
    match e.kind {
        0 => seg_dist(x, y, e.d[0], e.d[1], e.d[2], e.d[3]),
        1 => {
            let n = e.d.len() / 2;
            let at = |i: usize| (e.d[i * 2], e.d[i * 2 + 1]);
            if n >= 3 && e.closed {
                let mut c = false;
                for i in 0..n {
                    let ((ix, iy), (jx, jy)) = (at(i), at(if i == 0 { n - 1 } else { i - 1 }));
                    if (iy > y) != (jy > y) && x < (jx - ix) * (y - iy) / (jy - iy) + ix { c = !c; }
                }
                if c { return 0.0; }
            }
            let mut m = INF;
            for i in 1..n { let (a, b) = (at(i - 1), at(i)); m = js_min(m, seg_dist(x, y, a.0, a.1, b.0, b.1)); }
            if e.closed && n > 2 { let (a, b) = (at(n - 1), at(0)); m = js_min(m, seg_dist(x, y, a.0, a.1, b.0, b.1)); }
            m
        }
        7 => hypot2(js_max(js_max(e.d[0] - x, 0.0), x - e.d[2]), js_max(js_max(e.d[1] - y, 0.0), y - e.d[3])),
        _ => INF,
    }
}
/// 押した点から tol までの図形を持つグループのうち、いちばん近いもの (同じ近さなら小さいグループ) の番号。無ければ -1。
/// boxes はグループごとの箱 (minX, minY, maxX, maxY)、図形の番号 k はグループの番号 (グループの順に並べる)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sxf_pick(p: *const f64, len: usize, boxes: *const f64, ng: usize, x: f64, y: f64, tol: f64) -> i32 { unsafe {
    let boxes = sl(boxes, ng * 4);
    let (mut best, mut bd, mut ba) = (-1, INF, INF);
    ents(sl(p, len), |e| {
        let g = e.k as usize;
        let b = &boxes[g * 4..g * 4 + 4];
        if x < b[0] - tol || x > b[2] + tol || y < b[1] - tol || y > b[3] + tol { return; }
        let area = (b[2] - b[0]) * (b[3] - b[1]);
        let d = sxf_dist(&e, x, y);
        if d > tol { return; }
        if d < bd - 1e-9 || ((d - bd).abs() <= 1e-9 && area < ba) { best = g as i32; bd = d; ba = area; }
    });
    best
}}
