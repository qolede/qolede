// 【追加 0.10871】3D の形 (STEP・IGES・BREP・3D メッシュ) と点群を、一覧の縮小画像の画素に描く小さな z バッファーの描き手
// (src/common/geom-thumb.ts の renderGeomThumb・renderPointsThumb・heightColor。0.10863 までは TypeScript)。
// 前の TypeScript と 1 画素も違わないよう、三角関数と hypot は JS の Math を呼び、Math.round・Math.min・Math.max (NaN を通す)・
// Float32Array (奥行き) と Uint8ClampedArray (色、半分は偶数へ) の丸めを同じに書く。
//   形: geom_thumb_begin(size) → 形の束ごとに geom_thumb_bounds(頂点, 数) → geom_thumb_setup() → 束ごとに geom_thumb_draw(頂点, 数, 番号, 数) → geom_thumb_finish()。
//   頂点は 1 つ 32 バイト (位置 3f・法線 3f・色 4ub・部品の番号 1f。occt/convert の StepBatch)。束を 1 つずつ置けばよい。
//   点群: points_thumb(位置 3n の f32, n, 色 3n の u8 か 0, size)。
// 結果は RESULT に size × size × 4 の RGBA (描く物が無ければ空)。
#[link(wasm_import_module = "env")]
unsafe extern "C" {
    fn js_sin(x: f64) -> f64;   // JS の Math.sin を呼ぶ (wasm の外の部品)
    fn js_cos(x: f64) -> f64;   // JS の Math.cos を呼ぶ (wasm の外の部品)
    fn js_hypot3(a: f64, b: f64, c: f64) -> f64;   // JS の Math.hypot (3 引数) を呼ぶ (wasm の外の部品)
}
const VB: usize = 32;

/// Math.round
fn round(x: f64) -> f64 { let f = x.floor(); if x - f >= 0.5 { f + 1.0 } else { f } }
/// Math.min・Math.max (NaN があれば NaN)
fn min(a: f64, b: f64) -> f64 { if a.is_nan() || b.is_nan() { f64::NAN } else if a < b || (a == b && a.is_sign_negative()) { a } else { b } }
fn max(a: f64, b: f64) -> f64 { if a.is_nan() || b.is_nan() { f64::NAN } else if a > b || (a == b && b.is_sign_negative()) { a } else { b } }   // JS の Math.max と同じ (NaN があれば NaN、0 は -0 より大きい)
/// Uint8ClampedArray に入れた値 (NaN は 0、半分は偶数へ)
fn clamp8(v: f64) -> u8 {
    if !(v > 0.0) { return 0; }
    if v >= 255.0 { return 255; }
    let f = v.floor();
    let d = v - f;
    (if d > 0.5 || (d == 0.5 && (f as u32) & 1 == 1) { f + 1.0 } else { f }) as u8
}
fn f32_at(p: *const u8, i: usize) -> f64 { unsafe { f32::from_le_bytes(std::ptr::read_unaligned(p.add(i * 4).cast::<[u8; 4]>())) as f64 } }   // i 番目の 32 ビット浮動小数

struct Geo { ca: f64, sa: f64, ce: f64, se: f64, l: [f64; 3], size: f64, lo0: f64, lo1: f64, hi0: f64, hi1: f64, any: bool,   // 三角形から縮小画像を描く作業の状態 (見る向き・光・範囲・画像と奥行き)
    s: usize, k: f64, ox: f64, oy: f64, span: f64, zb: Vec<f32>, rgba: Vec<u8>, drew: u64 }
static mut GEO: Option<Geo> = None;
fn geo() -> &'static mut Geo { unsafe { (*(&raw mut GEO)).as_mut().unwrap() } }   // 静的な GEO を返す

impl Geo {
    /// (x, y, z) を見る向きの座標 (右・上・奥) に
    #[inline]
    fn view(&self, x: f64, y: f64, z: f64) -> [f64; 3] {
        let (xr, yr) = (x * self.ca - y * self.sa, x * self.sa + y * self.ca);
        [xr, yr * self.se + z * self.ce, yr * self.ce - z * self.se]
    }
    /// 頂点 i を見る向きに (位置が数でなければ [NaN, 0, 0])
    #[inline]
    fn vert(&self, p: *const u8, i: usize) -> [f64; 3] {
        let o = i * (VB / 4);
        let (x, y, z) = (f32_at(p, o), f32_at(p, o + 1), f32_at(p, o + 2));
        if !(x.is_finite() && y.is_finite() && z.is_finite()) { return [f64::NAN, 0.0, 0.0]; }
        self.view(x, y, z)
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn geom_thumb_begin(size: f64) { unsafe {   // 縮小画像 (1 辺 size) の描き始め: 見る向きと光の向きを決め、範囲を空にする
    let (az, el) = (std::f64::consts::PI / 4.0, std::f64::consts::PI / 6.0);
    let v = [-0.45, 0.75, -0.5];
    let n = js_hypot3(v[0], v[1], v[2]);
    GEO = Some(Geo { ca: js_cos(az), sa: js_sin(az), ce: js_cos(el), se: js_sin(el), l: [v[0] / n, v[1] / n, v[2] / n], size,
        lo0: f64::INFINITY, lo1: f64::INFINITY, hi0: f64::NEG_INFINITY, hi1: f64::NEG_INFINITY, any: false,
        s: 0, k: 0.0, ox: 0.0, oy: 0.0, span: 0.0, zb: Vec::new(), rgba: Vec::new(), drew: 0 });
}}
/// 束の頂点 (ptr に n 個) の範囲を足す
#[unsafe(no_mangle)]
pub unsafe extern "C" fn geom_thumb_bounds(ptr: *const u8, n: usize) {
    let g = geo();
    for i in 0..n {
        let v = g.vert(ptr, i);
        if v[0].is_nan() { continue; }
        let (a, c) = (v[0], v[1]);
        if a < g.lo0 { g.lo0 = a; } if a > g.hi0 { g.hi0 = a; }
        if c < g.lo1 { g.lo1 = c; } if c > g.hi1 { g.hi1 = c; }
        g.any = true;
    }
}
/// 描く準備。形が無ければ 0、あれば画素の幅
#[unsafe(no_mangle)]
pub unsafe extern "C" fn geom_thumb_setup() -> u32 {
    let g = geo();
    if !g.any { return 0; }
    let s = max(8.0, round(g.size));
    let sp = max(g.hi0 - g.lo0, g.hi1 - g.lo1);
    g.span = if sp == 0.0 || sp.is_nan() { 1.0 } else { sp };
    g.k = s * 0.9 / g.span;
    g.ox = s / 2.0 - (g.lo0 + g.hi0) / 2.0 * g.k;
    g.oy = s / 2.0 + (g.lo1 + g.hi1) / 2.0 * g.k;
    g.s = s as usize;
    g.zb = vec![f32::INFINITY; g.s * g.s];
    g.rgba = vec![255u8; g.s * g.s * 4];
    g.s as u32
}
/// 束の三角形 (頂点 ptr に n 個、番号 idx に m 個) を塗る
#[unsafe(no_mangle)]
pub unsafe extern "C" fn geom_thumb_draw(ptr: *const u8, n: usize, idx: *const u32, m: usize) { unsafe {
    let g = geo();
    let sf = g.s as f64;
    let idx = std::slice::from_raw_parts(idx, m);
    let col = |i: usize, c: usize| *ptr.add(i * VB + 24 + c);
    let mut t = 0;
    while t + 2 < m {
        let (i0, i1, i2) = (idx[t] as usize, idx[t + 1] as usize, idx[t + 2] as usize);
        t += 3;
        if i0 >= n || i1 >= n || i2 >= n { continue; }
        let [ax, ay, az] = g.vert(ptr, i0);
        let [bx, by, bz] = g.vert(ptr, i1);
        let [cx, cy, cz] = g.vert(ptr, i2);
        if ax.is_nan() || bx.is_nan() || cx.is_nan() { continue; }
        let (ux, uy, uz, wx, wy, wz) = (bx - ax, by - ay, bz - az, cx - ax, cy - ay, cz - az);
        let (mut nx, mut ny, mut nz) = (uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx);
        let nl = js_hypot3(nx, ny, nz);
        let mut lum = 0.6;
        if nl > 0.0 { nx /= nl; ny /= nl; nz /= nl; lum = 0.38 + 0.62 * (nx * g.l[0] + ny * g.l[1] + nz * g.l[2]).abs(); }
        let (c0, c1, c2) = (col(i0, 0), col(i0, 1), col(i0, 2));
        let dark = c0.max(c1).max(c2) < 90;
        let r = clamp8((if dark { 184.0 } else { c0 as f64 }) * lum);
        let gg = clamp8((if dark { 189.0 } else { c1 as f64 }) * lum);
        let bl = clamp8((if dark { 199.0 } else { c2 as f64 }) * lum);
        let (px0, py0, px1, py1, px2, py2) = (g.ox + ax * g.k, g.oy - ay * g.k, g.ox + bx * g.k, g.oy - by * g.k, g.ox + cx * g.k, g.oy - cy * g.k);
        let area = (px1 - px0) * (py2 - py0) - (px2 - px0) * (py1 - py0);
        let (x0, x1) = (max(0.0, min(min(px0, px1), px2).floor()), min(sf - 1.0, max(max(px0, px1), px2).ceil()));
        let (y0, y1) = (max(0.0, min(min(py0, py1), py2).floor()), min(sf - 1.0, max(max(py0, py1), py2).ceil()));
        if x0 > x1 || y0 > y1 { continue; }
        if area.abs() < 0.5 {
            let (qx, qy) = (round((px0 + px1 + px2) / 3.0 - 0.5), round((py0 + py1 + py2) / 3.0 - 0.5));
            if qx < 0.0 || qy < 0.0 || qx >= sf || qy >= sf || qx.is_nan() || qy.is_nan() { continue; }
            let d = (az + bz + cz) / 3.0;
            let q = (qy * sf + qx) as usize;
            if d < g.zb[q] as f64 { g.zb[q] = d as f32; g.rgba[q * 4] = r; g.rgba[q * 4 + 1] = gg; g.rgba[q * 4 + 2] = bl; g.drew += 1; }
            continue;
        }
        let inv = 1.0 / area;
        let mut y = y0;
        while y <= y1 {
            let sy = y + 0.5;
            let mut x = x0;
            while x <= x1 {
                let sx = x + 0.5;
                let w0 = ((px1 - sx) * (py2 - sy) - (px2 - sx) * (py1 - sy)) * inv;
                let w1 = ((px2 - sx) * (py0 - sy) - (px0 - sx) * (py2 - sy)) * inv;
                let w2 = 1.0 - w0 - w1;
                if !(w0 < -1e-6 || w1 < -1e-6 || w2 < -1e-6) {
                    let d = w0 * az + w1 * bz + w2 * cz;
                    let q = (y * sf + x) as usize;
                    if !(d >= g.zb[q] as f64) {
                        g.zb[q] = d as f32;
                        g.rgba[q * 4] = r; g.rgba[q * 4 + 1] = gg; g.rgba[q * 4 + 2] = bl;
                        g.drew += 1;
                    }
                }
                x += 1.0;
            }
            y += 1.0;
        }
    }
}}
/// 縁に細い線を引いて RESULT に RGBA を置く。描いた所が無ければ 0 (RESULT は空)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn geom_thumb_finish() -> u32 { unsafe {
    let g = geo();
    if g.drew == 0 { crate::set_result(Vec::new()); GEO = None; return 0; }
    let s = g.s;
    let mut out = g.rgba.clone();
    let dk = g.span * g.k * 0.02;
    for y in 0..s { for x in 0..s {
        let q = y * s + x;
        let d = g.zb[q] as f64;
        let mut edge = false;
        for (dx, dy) in [(1i64, 0i64), (0, 1), (-1, 0), (0, -1)] {
            let (xx, yy) = (x as i64 + dx, y as i64 + dy);
            if xx < 0 || yy < 0 || xx >= s as i64 || yy >= s as i64 { continue; }
            let e = g.zb[yy as usize * s + xx as usize] as f64;
            let hit = if d == f64::INFINITY { e != f64::INFINITY } else if e == f64::INFINITY { false } else { (e - d).abs() * g.k > dk && e < d };
            if hit { edge = true; break; }
        }
        if edge { out[q * 4] = 70; out[q * 4 + 1] = 76; out[q * 4 + 2] = 86; }
    } }
    crate::set_result(out);
    GEO = None;
    s as u32
}}

/// 高さを色にする (低い青 → 緑 → 黄 → 高い赤)。t は 0〜1
fn height_color(t: f64) -> [f64; 3] {
    const C: [[f64; 3]; 5] = [[40.0, 80.0, 200.0], [30.0, 170.0, 200.0], [70.0, 180.0, 70.0], [230.0, 200.0, 40.0], [210.0, 60.0, 40.0]];
    let s = max(0.0, min(1.0, t)) * 4.0;
    let i = min(3.0, s.floor());
    let f = s - i;
    if i.is_nan() { return [f64::NAN; 3]; }
    let (a, b) = (C[i as usize], C[i as usize + 1]);
    [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f]
}
/// 点群を真上から見た size × size の画素に描く (renderPointsThumb)。pos は 3n の f32 (東・北・高さ)、col は 3n の RGB か 0。
/// 点が無ければ 0 (RESULT は空)、あれば画素の幅
#[unsafe(no_mangle)]
pub unsafe extern "C" fn points_thumb(pos: *const u8, n: usize, col: *const u8, size: f64) -> u32 { unsafe {
    let (mut x0, mut y0, mut z0, mut x1, mut y1, mut z1, mut m) = (f64::INFINITY, f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY, 0u64);
    for i in 0..n {
        let (x, y, z) = (f32_at(pos, i * 3), f32_at(pos, i * 3 + 1), f32_at(pos, i * 3 + 2));
        if !(x.is_finite() && y.is_finite() && z.is_finite()) { continue; }
        if x < x0 { x0 = x; } if x > x1 { x1 = x; } if y < y0 { y0 = y; } if y > y1 { y1 = y; } if z < z0 { z0 = z; } if z > z1 { z1 = z; }
        m += 1;
    }
    if m == 0 { crate::set_result(Vec::new()); return 0; }
    let sf = max(8.0, round(size));
    let s = sf as usize;
    let sp = max(x1 - x0, y1 - y0);
    let span = if sp == 0.0 || sp.is_nan() { 1.0 } else { sp };
    let k = sf * 0.92 / span;
    let (ox, oy) = (sf / 2.0 - (x0 + x1) / 2.0 * k, sf / 2.0 + (y0 + y1) / 2.0 * k);
    let zr0 = z1 - z0;
    let zr = if zr0 == 0.0 || zr0.is_nan() { 1.0 } else { zr0 };
    let mut top = vec![f32::NEG_INFINITY; s * s];
    let mut rgba = vec![255u8; s * s * 4];
    let dot = max(1.0, min(6.0, round(sf / (m as f64).sqrt() * 0.5)));
    let dot = if dot.is_nan() { 0 } else { dot as i64 };
    for i in 0..n {
        let (x, y, z) = (f32_at(pos, i * 3), f32_at(pos, i * 3 + 1), f32_at(pos, i * 3 + 2));
        if !(x.is_finite() && y.is_finite() && z.is_finite()) { continue; }
        let (px, py) = ((ox + x * k).floor(), (oy - y * k).floor());
        let (r, g, b) = if !col.is_null() {
            (*col.add(i * 3) as f64, *col.add(i * 3 + 1) as f64, *col.add(i * 3 + 2) as f64)
        } else { let c = height_color((z - z0) / zr); (c[0], c[1], c[2]) };
        let (r, g, b) = (clamp8(r), clamp8(g), clamp8(b));
        for dy in 0..dot { for dx in 0..dot {
            let (xx, yy) = (px + dx as f64, py + dy as f64);
            if !(xx >= 0.0 && yy >= 0.0 && xx < sf && yy < sf) { continue; }
            let q = (yy * sf + xx) as usize;
            if z < top[q] as f64 { continue; }
            top[q] = z as f32;
            rgba[q * 4] = r; rgba[q * 4 + 1] = g; rgba[q * 4 + 2] = b;
        } }
    }
    crate::set_result(rgba);
    s as u32
}}
