// 【追加 0.11971】点群の断面図と地図重ねの描き (点の色・画素を置く・見える範囲・押した所の点)、色の段と範囲。
// src/app/formats/points/point-profile.ts の fit・pickAt・draw の点の所、point-map.ts の間引き・位置の補間・recolor・draw、
// point-style.ts の percentileRange・classCounts・rampRgb、point-compare.ts の diffRgb、point-view.ts の pointColor (0.11951 まで) をそのまま写した。
// 移す前の TypeScript は tests/unit/ref/points-11971/ に凍結し、試験 wasm-kernels-11971 が比べる。
// 目盛り・線・文字・地図の部品 (Leaflet) と、分類の色の表は TypeScript (表は呼ぶときに渡す)。
// 点の並びは JS が置いたもの (app/formats/points/point-wasm.ts の hold・slot) を読む。結果の画素は pts_draw_ptr、位置などは pts_view_* と別の置き場 (F64 は OUT_F64)。

use crate::base::jsnum::js_round;
use crate::geo::plane::{plane_out1, plane_to_ll};
use crate::points::thin::to_u8;
use crate::OUT_F64;
use std::f64::consts::PI;

#[link(wasm_import_module = "env")]
unsafe extern "C" {
    fn js_tan(x: f64) -> f64;   // JS の Math.tan を呼ぶ (wasm の外の部品)
    fn js_log(x: f64) -> f64;   // JS の Math.log を呼ぶ (wasm の外の部品)
}

/// 描いた画素 (RGBA)。大きさが変わらない間は同じ所を使い回す
static mut PX: Vec<u32> = Vec::new();
#[allow(static_mut_refs)]
fn px(n: usize, fill: u32) -> &'static mut [u32] {   // n 画素を fill の色で始める
    let v = unsafe { &mut PX };
    v.clear();
    v.resize(n, fill);
    v
}
#[unsafe(no_mangle)]
#[allow(static_mut_refs)]
pub unsafe extern "C" fn pts_draw_ptr() -> *const u32 { unsafe { PX.as_ptr() }}   // 描いた画素の位置
unsafe fn sl<'a, T>(p: *const T, n: usize) -> &'a [T] { unsafe { if p.is_null() { &[] } else { std::slice::from_raw_parts(p, n) } }}   // 無い並びは空

// ---- 色 ----

/// 色の段 (高さ・差) の 5 色。シェーダの ramp と同じ
const RAMP: [[f64; 3]; 5] = [[0.17, 0.25, 0.75], [0.10, 0.70, 0.75], [0.45, 0.85, 0.30], [0.98, 0.85, 0.20], [0.90, 0.20, 0.15]];
const NO_DIFF_RGB: u32 = rgb(115.0, 115.0, 115.0);
const fn rgb(r: f64, g: f64, b: f64) -> u32 { 0xFF00_0000 | (b as u32) << 16 | (g as u32) << 8 | r as u32 }   // 0〜255 の整数の色を画素 (ABGR) に
/// 0〜1 の値を色の段の色にする
fn ramp(t: f64) -> u32 {
    let x = t.max(0.0).min(1.0) * 4.0;
    let i = (x.floor() as usize).min(3);
    let f = x - i as f64;
    let (a, b) = (&RAMP[i], &RAMP[i + 1]);
    let c = |k: usize| js_round((a[k] + (b[k] - a[k]) * f) * 255.0);
    rgb(c(0), c(1), c(2))
}
/// 差の色 (−規格値 → 青、0 → 緑、+規格値 → 赤。規格値の外は、下が紺・上が赤紫)。シェーダの dcol と同じ
fn diff_rgb(d: f64, tol: f64) -> u32 {
    if d > 1e37 { return NO_DIFF_RGB; }
    if d > tol { return rgb(217.0, 26.0, 153.0); }
    if d < -tol { return rgb(26.0, 26.0, 115.0); }
    ramp((d / tol + 1.0) / 2.0)
}
#[unsafe(no_mangle)]
pub extern "C" fn pts_draw_ramp(t: f64) -> u32 { ramp(t) }   // 1 つの色 (凡例)
#[unsafe(no_mangle)]
pub extern "C" fn pts_draw_diff_rgb(d: f64, tol: f64) -> u32 { diff_rgb(d, tol) }   // 1 つの差の色 (凡例・ヒストグラム)

/// 分類ごとの点の数 (256 個) を out に
#[unsafe(no_mangle)]
pub unsafe extern "C" fn pts_draw_class_counts(cls: *const u8, n: usize, out: *mut u32) { unsafe {
    let mut c = [0u32; 256];
    for &k in sl(cls, n) { c[k as usize] += 1; }
    std::ptr::copy_nonoverlapping(c.as_ptr(), out, 256);
}}

/// 値の並び (stride ごとに off の位置) の、下から lo・上から hi の割合を除いた範囲。値の範囲 [min, max] を 4096 に分けて数える
fn percentile(v: &[f32], n: usize, stride: usize, off: usize, min: f64, max: f64, lo: f64, hi: f64) -> Option<(f64, f64)> {
    if n == 0 || !(max >= min) { return None; }
    if max == min { return Some((min, max)); }
    const B: usize = 4096;
    let mut h = [0u32; B];
    let k = B as f64 / (max - min);
    let mut cnt = 0f64;
    let mut at = off;
    for _ in 0..n {
        let Some(&x) = v.get(at) else { break };
        at += stride;
        if x.is_nan() { continue; }
        let b = ((x as f64 - min) * k).floor();
        cnt += 1.0;
        if b.is_nan() { continue; }
        h[if b < 0.0 { 0 } else if b >= B as f64 { B - 1 } else { b as usize }] += 1;
    }
    if cnt == 0.0 { return None; }
    let want = |f: f64| {   // 下から割合 f の点が入る区間を探す
        let target = cnt * f;
        let mut s = 0f64;
        for (b, &c) in h.iter().enumerate() { s += c as f64; if s > target { return b; } }
        B - 1
    };
    let (a, b) = (want(lo) as f64, want(1.0 - hi) as f64);
    Some((min + a / k, min + (b + 1.0) / k))
}
/// percentile の口。範囲があれば 1 を返し、F64 = [下, 上]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn pts_draw_percentile(v: *const f32, len: usize, n: usize, stride: usize, off: usize, min: f64, max: f64, lo: f64, hi: f64) -> u32 { unsafe {
    match percentile(sl(v, len), n, stride, off, min, max, lo, hi) { Some((a, b)) => { OUT_F64 = vec![a, b]; 1 } None => 0 }
}}

// ---- 断面図 ----

/// 断面図の見方 (欄の大きさ W・H、真ん中の距離・高さ cx・cz、1 m あたりの画素 k、縦の倍率 vex)
struct View { w: f64, h: f64, cx: f64, cz: f64, k: f64, vex: f64 }
impl View {
    fn screen(&self, t: f32, z: f32) -> (f64, f64) {   // 断面の (距離, 高さ) を画面の位置にする (ProfileView.toScreen と同じ)
        ((self.w + 30.0) / 2.0 + (t as f64 - self.cx) * self.k, (self.h - 4.0) / 2.0 - (z as f64 - self.cz) * self.k * self.vex)
    }
}

/// 帯の点の高さの範囲 (点が無ければ 0〜1)。200 点より多ければ、飛び点 (空中のノイズなど) で図が潰れないよう上と下の 0.5% を除く。F64 = [下, 上]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn pts_prof_fit(z: *const f32, n: usize) { unsafe {
    let z = sl(z, n);
    let (mut lo, mut hi) = (f64::INFINITY, f64::NEG_INFINITY);
    for &v in z { let v = v as f64; if v < lo { lo = v; } if v > hi { hi = v; } }
    if !lo.is_finite() { lo = 0.0; hi = 1.0; }
    if n > 200
        && let Some((a, b)) = percentile(z, n, 1, 0, lo, hi, 0.005, 0.005) {
            let m = (b - a) * 0.08;
            lo = lo.max(a - m); hi = hi.min(b + m);
        }
    OUT_F64 = vec![lo, hi];
}}

/// 押した所 (x, y) に近い点の番号 (帯の中の順)。14 画素の内で一番近い点。無ければ、その縦の筋 (左右 6 画素) の点のうち、高さの近いもの。無ければ −1
#[unsafe(no_mangle)]
pub unsafe extern "C" fn pts_prof_pick(t: *const f32, z: *const f32, n: usize, w: f64, h: f64, cx: f64, cz: f64, k: f64, vex: f64, x: f64, y: f64) -> i32 { unsafe {
    let v = View { w, h, cx, cz, k, vex };
    let (mut best, mut bd, mut col, mut cd) = (-1i32, 14.0 * 14.0, -1i32, f64::INFINITY);
    for (i, (&t, &z)) in sl(t, n).iter().zip(sl(z, n)).enumerate() {
        let (sx, sy) = v.screen(t, z);
        let d = (sx - x) * (sx - x) + (sy - y) * (sy - y);
        if d < bd { bd = d; best = i as i32; }
        if (sx - x).abs() <= 6.0 && (sy - y).abs() < cd { cd = (sy - y).abs(); col = i as i32; }
    }
    if best < 0 { col } else { best }
}}

/// 点の色の付け方 (point-view.ts の mode)。0 RGB・1 高さ・2 強度・3 分類・4 差。lo・span は色の範囲、a は並び (点の番号で引く)、tbl は分類の色 (256 × RGBA)
struct Paint<'a> { mode: u32, lo: f64, span: f64, tol: f64, oz: f64, u: &'a [u8], f: &'a [f32], tbl: &'a [u8] }
impl Paint<'_> {
    #[inline]
    fn color(&self, i: usize, z: f32) -> u32 {   // 点 i の色 (mode の 0 = 点の色、2 = 反射強度、3 = 分類、4 = 比べた差、ほか = 高さ)
        match self.mode {
            0 => { let c = &self.u[i * 3..i * 3 + 3]; u32::from_le_bytes([c[0], c[1], c[2], 255]) }
            2 => {
                let v = self.f.get(i).map_or(0.5, |&v| v as f64);
                let t = (v - self.lo) / self.span;
                let g = if t.is_nan() { 0 } else { to_u8(js_round((t.min(1.0).max(0.0) * 0.9 + 0.1) * 255.0)) };
                u32::from_le_bytes([g, g, g, 255])
            }
            3 => { let c = self.u.get(i).map_or(0, |&c| c as usize) * 4; u32::from_le_bytes([self.tbl[c], self.tbl[c + 1], self.tbl[c + 2], 255]) }
            4 => self.f.get(i).map_or(NO_DIFF_RGB, |&d| diff_rgb(d as f64, self.tol)),
            _ => ramp((z as f64 + self.oz - self.lo) / self.span),
        }
    }
}

/// 断面図の点を画素に書く (pw × ph 画素、下地 bg、1 点は r × r 画素)。t・z・idx は帯の点、total は点群の点の数。
/// data は色の並び (RGB の u8・強度の f32・分類の u8・差の f32。無ければ 0)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn pts_prof_draw(pw: usize, ph: usize, bg: u32, r: usize, dpr: f64, t: *const f32, z: *const f32, idx: *const u32, n: usize,
                                 w: f64, h: f64, cx: f64, cz: f64, k: f64, vex: f64,
                                 mode: u32, lo: f64, hi: f64, tol: f64, oz: f64, data: *const u8, total: usize, tbl: *const u8) { unsafe {
    let v = View { w, h, cx, cz, k, vex };
    let out = px(pw * ph, bg);
    let p = Paint {
        mode, lo, span: (hi - lo).max(1e-9), tol, oz,
        u: match mode { 0 => sl(data, total * 3), 3 => sl(data, total), _ => &[] },
        f: if mode == 2 || mode == 4 { sl(data.cast::<f32>(), total) } else { &[] }, tbl: sl(tbl, 1024),
    };
    let (t, z, idx) = (sl(t, n), sl(z, n), sl(idx, n));
    for i in 0..n {
        let (sx, sy) = v.screen(t[i], z[i]);
        let (x0, y0) = (js_round(sx * dpr), js_round(sy * dpr));
        if !(x0 >= 0.0 && y0 >= 0.0 && x0 < pw as f64 && y0 < ph as f64) { continue; }
        let (x0, y0) = (x0 as usize, y0 as usize);
        let c = p.color(idx[i] as usize, z[i]);
        let x1 = pw.min(x0 + r);
        for y in y0..ph.min(y0 + r) { out[y * pw + x0..y * pw + x1].fill(c); }
    }
}}

// ---- 地図重ね ----

const R: f64 = 6378137.0;
fn merc_x(lon: f64) -> f64 { R * lon * PI / 180.0 }   // 経度からメルカトル図法の x (m)
fn merc_y(lat: f64) -> f64 { R * unsafe { js_log(js_tan(PI / 4.0 + lat * PI / 360.0)) } }   // 緯度からメルカトル図法の y (m)

static mut MX: Vec<f64> = Vec::new();
static mut MY: Vec<f64> = Vec::new();
static mut IDX: Vec<u32> = Vec::new();
#[unsafe(no_mangle)]
#[allow(static_mut_refs)]
pub unsafe extern "C" fn pts_map_ptr(k: u32) -> usize { unsafe { match k { 0 => MX.as_ptr() as usize, 1 => MY.as_ptr() as usize, _ => IDX.as_ptr() as usize } }}   // 0 = 横・1 = 縦 (f64)・2 = 点の番号 (u32)
#[unsafe(no_mangle)]
#[allow(static_mut_refs)]
pub unsafe extern "C" fn pts_map_len() -> usize { unsafe { IDX.len() }}   // 地図に描く点の数
#[unsafe(no_mangle)]
pub unsafe extern "C" fn pts_map_free() { unsafe { MX = Vec::new(); MY = Vec::new(); IDX = Vec::new(); PX = Vec::new(); }}   // 地図に描く点の置き場を放す

/// 点を cap 点までに間引き、メルカトル図法の位置にする。範囲の格子 (1 マス cell m まで、1 辺 17〜gmax 点) だけを正確に変換し、あいだは補間する。
/// 0 = できた (F64 = 緯度の下・上、経度の下・上)・1 = 緯度経度に直せない・2 = 日本の外
#[unsafe(no_mangle)]
pub unsafe extern "C" fn pts_map_build(pos: *const f32, n: usize, ox: f64, oy: f64, x0: f64, y0: f64, x1: f64, y1: f64, zone: f64, swap: u32, cap: f64, cell: f64, gmax: f64) -> u32 { unsafe {
    let pos = sl(pos, n * 3);
    // 区切りごとに、その中の位置を散らして選ぶ (決まった数の繰り返しにすると、分類が点の順に周期で並ぶ点群で、ある分類が地図から全部消える)
    let stride = (n as f64 / cap).ceil().max(1.0) as usize;
    let m = n.div_ceil(stride);
    let mut idx = Vec::with_capacity(m);
    for i in 0..m {
        let off = if stride > 1 { (i as u32 + 1).wrapping_mul(2654435761) as usize % stride } else { 0 };
        idx.push((n - 1).min(i * stride + off) as u32);
    }
    // 格子の点の数は、縦と横で別に、範囲の長さに合わせる (細長い範囲でも補間がずれないように)
    let (w, h) = (x1 - x0, y1 - y0);
    let g_n = |len: f64| gmax.min(((len / cell).ceil() + 1.0).max(17.0));
    let (gx_n, gy_n) = (g_n(w), g_n(h));
    let (gw, gh) = (gx_n as usize, gy_n as usize);
    let (mut gx, mut gy) = (vec![0f64; gw * gh], vec![0f64; gw * gh]);
    let (mut lat0, mut lat1, mut lon0, mut lon1) = (90f64, -90f64, 180f64, -180f64);
    for j in 0..gh {
        for i in 0..gw {
            let ex = x0 + w * i as f64 / (gx_n - 1.0);
            let ey = y0 + h * j as f64 / (gy_n - 1.0);
            let lat = if swap != 0 { plane_to_ll(zone, ex, ey) } else { plane_to_ll(zone, ey, ex) };   // 引数は (X 北, Y 東)
            let lon = plane_out1();
            if !lat.is_finite() || !lon.is_finite() { return 1; }
            gx[j * gw + i] = merc_x(lon);
            gy[j * gw + i] = merc_y(lat);
            lat0 = lat0.min(lat); lat1 = lat1.max(lat); lon0 = lon0.min(lon); lon1 = lon1.max(lon);
        }
    }
    if lat0 < 20.0 || lat1 > 46.0 || lon0 < 122.0 || lon1 > 154.0 { return 2; }
    let (mut mx, mut my) = (Vec::with_capacity(m), Vec::with_capacity(m));
    let or1 = |v: f64| if v == 0.0 { 1.0 } else { v };
    for &k in &idx {
        let k = k as usize * 3;
        let ex = pos[k] as f64 + ox;
        let ey = pos[k + 1] as f64 + oy;
        let (u, v) = ((ex - x0) / or1(w) * (gx_n - 1.0), (ey - y0) / or1(h) * (gy_n - 1.0));
        if u.is_nan() || v.is_nan() { mx.push(f64::NAN); my.push(f64::NAN); continue; }
        let u = (gx_n - 1.000001).min(u.max(0.0));
        let v = (gy_n - 1.000001).min(v.max(0.0));
        let (i, j) = (u.floor(), v.floor());
        let (fu, fv) = (u - i, v - j);
        let a = j as usize * gw + i as usize;
        let at = |g: &[f64]| g[a] * (1.0 - fu) * (1.0 - fv) + g[a + 1] * fu * (1.0 - fv) + g[a + gw] * (1.0 - fu) * fv + g[a + gw + 1] * fu * fv;
        mx.push(at(&gx)); my.push(at(&gy));
    }
    MX = mx; MY = my; IDX = idx;
    OUT_F64 = vec![lat0, lat1, lon0, lon1];
    0
}}

/// 地図の色の段 (0〜255。断面図と違い、端数は切り捨てる)
const MAP_RAMP: [[f64; 3]; 5] = [[43.0, 64.0, 191.0], [26.0, 179.0, 191.0], [115.0, 217.0, 77.0], [250.0, 217.0, 51.0], [230.0, 51.0, 38.0]];
/// 地図の点の色 (m 点 × RGB) を out に。mode 0 RGB・1 高さ・2 強度・3 分類。data は色の並び (高さは点の位置)、z0・z1 は高さの範囲、tbl は分類の色 (256 × RGBA)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn pts_map_color(idx: *const u32, m: usize, mode: u32, data: *const u8, n: usize, z0: f64, z1: f64, tbl: *const u8, out: *mut u8) { unsafe {
    let idx = sl(idx, m);
    let out = std::slice::from_raw_parts_mut(out, m * 3);
    let (u, f) = match mode { 0 => (sl(data, n * 3), &[][..]), 3 => (sl(data, n), &[][..]), 2 => (&[][..], sl(data.cast::<f32>(), n)), _ => (&[][..], sl(data.cast::<f32>(), n * 3)) };
    let tbl = sl(tbl, 1024);
    let span = (z1 - z0).max(1e-6);
    for (o, &k) in out.as_chunks_mut::<3>().0.iter_mut().zip(idx) {
        let k = k as usize;
        match mode {
            0 => o.copy_from_slice(&u[k * 3..k * 3 + 3]),
            2 => o.fill(to_u8(js_round(255.0 * (0.1 + 0.9 * f[k] as f64)))),
            3 => { let c = u[k] as usize * 4; o.copy_from_slice(&tbl[c..c + 3]); }
            _ => {
                let x = ((f[k * 3 + 2] as f64 - z0) / span).max(0.0).min(0.9999) * 4.0;
                let i = x.floor();
                let (a, b, t) = (&MAP_RAMP[i as usize], &MAP_RAMP[i as usize + 1], x - i);
                for c in 0..3 { o[c] = to_u8(a[c] + (b[c] - a[c]) * t); }
            }
        }
    }
}}

/// 地図の今の範囲 (W × H 画素、左上 ox・oy、世界の幅 scale 画素) に点を描く (1 点は r × r 画素、はみ出す点は描かない)。
/// axis が 0〜2 なら、その軸の値が lo〜hi の外の点は描かない (断面。3D と同じ板)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn pts_map_draw(w: usize, h: usize, scale: f64, ox: f64, oy: f64, r: usize, mx: *const f64, my: *const f64, rgb: *const u8, idx: *const u32, m: usize,
                                 pos: *const f32, n: usize, axis: i32, lo: f64, hi: f64) { unsafe {
    let out = px(w * h, 0);
    let (mx, my, rgb, idx) = (sl(mx, m), sl(my, m), sl(rgb, m * 3), sl(idx, m));
    let pos = if axis >= 0 { sl(pos, n * 3) } else { &[] };
    let e = PI * R;
    let (mw, mh) = (w as f64 - r as f64, h as f64 - r as f64);
    for q in 0..m {
        if axis >= 0 { let v = pos[idx[q] as usize * 3 + axis as usize] as f64; if v < lo || v > hi { continue; } }
        let x = js_round((mx[q] + e) / (2.0 * e) * scale - ox);
        let y = js_round((e - my[q]) / (2.0 * e) * scale - oy);
        if !(x >= 0.0 && y >= 0.0 && x <= mw && y <= mh) { continue; }
        let (x, y) = (x as usize, y as usize);
        let c = u32::from_le_bytes([rgb[q * 3], rgb[q * 3 + 1], rgb[q * 3 + 2], 255]);
        for yy in y..y + r { out[yy * w + x..yy * w + x + r].fill(c); }
    }
}}
