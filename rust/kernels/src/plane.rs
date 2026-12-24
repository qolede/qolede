// 【追加 0.9411】平面直角座標 (JGD2000・JGD2011・JGD2024 の第 I〜XIX 系) と緯度経度の変換 (src/app/formats/geo/plane-coords.ts の
// PlaneCoords.toLatLon・fromLatLon。0.9401 までの TypeScript は tests/unit/ref/plane-coords-ts.ts に凍結)。
//   ・国土地理院の「平面直角座標への変換」「平面直角座標から緯度経度への変換」の式 (ガウス・クリューゲル図法の級数)。楕円体は GRS80、
//     縮尺係数は 0.9999、原点は系ごとの緯度経度 (国土交通省告示)。座標は X が北、Y が東。結果は緯度・経度 (度)。
//   ・前と 1 ビットも同じ値にするため、三角関数・双曲線関数と累乗 (**) は JS の Math を import して呼ぶ (Rust の libm とは最後の桁が
//     違いうる)。四則と平方根は IEEE 754 で同じ。式の計算の順も TypeScript と同じにした (掛けた順・足した順)。
use std::sync::OnceLock;

#[link(wasm_import_module = "env")]
unsafe extern "C" {
    fn js_sin(x: f64) -> f64;   // JS の Math.sin を呼ぶ (wasm の外の部品)
    fn js_cos(x: f64) -> f64;   // JS の Math.cos を呼ぶ
    fn js_sinh(x: f64) -> f64;   // JS の Math.sinh を呼ぶ
    fn js_cosh(x: f64) -> f64;   // JS の Math.cosh を呼ぶ
    fn js_asin(x: f64) -> f64;   // JS の Math.asin を呼ぶ
    fn js_atan(x: f64) -> f64;   // JS の Math.atan を呼ぶ
    fn js_atanh(x: f64) -> f64;   // JS の Math.atanh を呼ぶ
    fn js_pow(x: f64, y: f64) -> f64;   // JS の Math.pow を呼ぶ
}
fn sin(x: f64) -> f64 { unsafe { js_sin(x) } }   // JS の Math.sin (結果を JS と同じにするため JS 側を呼ぶ)
fn cos(x: f64) -> f64 { unsafe { js_cos(x) } }   // JS の Math.cos (結果を JS と同じにするため JS 側を呼ぶ)
fn sinh(x: f64) -> f64 { unsafe { js_sinh(x) } }   // JS の Math.sinh (結果を JS と同じにするため JS 側を呼ぶ)
fn cosh(x: f64) -> f64 { unsafe { js_cosh(x) } }   // JS の Math.cosh (結果を JS と同じにするため JS 側を呼ぶ)
fn asin(x: f64) -> f64 { unsafe { js_asin(x) } }   // JS の Math.asin (結果を JS と同じにするため JS 側を呼ぶ)
fn atan(x: f64) -> f64 { unsafe { js_atan(x) } }   // JS の Math.atan (結果を JS と同じにするため JS 側を呼ぶ)
fn atanh(x: f64) -> f64 { unsafe { js_atanh(x) } }   // JS の Math.atanh (結果を JS と同じにするため JS 側を呼ぶ)
fn pw(x: f64, y: f64) -> f64 { unsafe { js_pow(x, y) } }   // JS の Math.pow (結果を JS と同じにするため JS 側を呼ぶ)

const A: f64 = 6378137.0;
const F: f64 = 298.257222101;
const M0: f64 = 0.9999;

/// 楕円体と級数の係数 (TypeScript の A_BAR・ALPHA・BETA・DELTA・AM・RAD・ORIGIN と同じ式)
struct K { n: f64, a_bar: f64, alpha: [f64; 4], beta: [f64; 4], delta: [f64; 4], am: [f64; 4], rad: f64, origin: [[f64; 2]; 19] }
static KK: OnceLock<K> = OnceLock::new();
fn k() -> &'static K {   // 平面直角座標の換算の係数 (楕円体の級数・19 系の原点) を、最初の 1 回だけ計算して返す
    KK.get_or_init(|| {
        let n = 1.0 / (2.0 * F - 1.0);
        let n2 = n * n;
        let a_bar = A / (1.0 + n) * (1.0 + n2 / 4.0 + pw(n, 4.0) / 64.0);
        let alpha = [
            n / 2.0 - 2.0 * n * n / 3.0 + 5.0 * pw(n, 3.0) / 16.0 + 41.0 * pw(n, 4.0) / 180.0,
            13.0 * n * n / 48.0 - 3.0 * pw(n, 3.0) / 5.0 + 557.0 * pw(n, 4.0) / 1440.0,
            61.0 * pw(n, 3.0) / 240.0 - 103.0 * pw(n, 4.0) / 140.0,
            49561.0 * pw(n, 4.0) / 161280.0,
        ];
        let beta = [
            n / 2.0 - 2.0 * n * n / 3.0 + 37.0 * pw(n, 3.0) / 96.0 - pw(n, 4.0) / 360.0,
            n * n / 48.0 + pw(n, 3.0) / 15.0 - 437.0 * pw(n, 4.0) / 1440.0,
            17.0 * pw(n, 3.0) / 480.0 - 37.0 * pw(n, 4.0) / 840.0,
            4397.0 * pw(n, 4.0) / 161280.0,
        ];
        let delta = [
            2.0 * n - 2.0 * n * n / 3.0 - 2.0 * pw(n, 3.0) + 116.0 * pw(n, 4.0) / 45.0,
            7.0 * n * n / 3.0 - 8.0 * pw(n, 3.0) / 5.0 - 227.0 * pw(n, 4.0) / 45.0,
            56.0 * pw(n, 3.0) / 15.0 - 136.0 * pw(n, 4.0) / 35.0,
            4279.0 * pw(n, 4.0) / 630.0,
        ];
        let am = [
            -3.0 * n / 2.0 + 9.0 * pw(n, 3.0) / 16.0,
            15.0 * n * n / 16.0 - 15.0 * pw(n, 4.0) / 32.0,
            -35.0 * pw(n, 3.0) / 48.0,
            315.0 * pw(n, 4.0) / 512.0,
        ];
        let rad = std::f64::consts::PI / 180.0;
        let origin = [
            [33.0, 129.0 + 30.0 / 60.0], [33.0, 131.0], [36.0, 132.0 + 10.0 / 60.0], [33.0, 133.0 + 30.0 / 60.0], [36.0, 134.0 + 20.0 / 60.0], [36.0, 136.0], [36.0, 137.0 + 10.0 / 60.0],
            [36.0, 138.0 + 30.0 / 60.0], [36.0, 139.0 + 50.0 / 60.0], [40.0, 140.0 + 50.0 / 60.0], [44.0, 140.0 + 15.0 / 60.0], [44.0, 142.0 + 15.0 / 60.0], [44.0, 144.0 + 15.0 / 60.0],
            [26.0, 142.0], [26.0, 127.0 + 30.0 / 60.0], [26.0, 124.0], [26.0, 131.0], [20.0, 136.0], [26.0, 154.0],
        ];
        K { n, a_bar, alpha, beta, delta, am, rad, origin }
    })
}
/// 原点からの子午線の弧長
fn arc0(k: &K, phi0: f64) -> f64 {
    let mut s = phi0;
    for j in 1..=4 { s += k.am[j - 1] * sin((2 * j) as f64 * phi0); }
    k.a_bar * s
}
/// 系 (1〜19 の整数) の原点。ほかの値は None (TypeScript では ORIGIN[zone - 1] が undefined で TypeError)
fn origin(k: &K, zone: f64) -> Option<[f64; 2]> {
    if zone >= 1.0 && zone <= 19.0 && zone.trunc() == zone { Some(k.origin[zone as usize - 1]) } else { None }
}

/// 【追加 0.9721】系ごとの原点の [緯度, 経度] (度)。.prj の投影の数値から系を決める (shp_view.rs)
pub(crate) fn origins() -> &'static [[f64; 2]; 19] { &k().origin }

// 【追加 0.9721】EPSG の番号から平面直角座標系の系と、旧日本測地系か (plane-coords.ts の zoneOfEpsg。0.9720 までは TypeScript)。
//   [第 I 系の番号, 系の数, 旧日本測地系か]。6669〜6687 (JGD2011・JGD2024)・2443〜2461 (JGD2000)・30161〜30179 (旧日本測地系)、
//   JGD2024 の平面直角 + 標高の複合の座標系 10162〜10174 (+ JGD2011 (vertical) height、第 I〜XIII 系)、
//   11319〜11330・11333・11336 (+ JGD2024 (vertical) height、第 I〜XIV 系。番号は続いていない)
const EPSG_ZONES: [(f64, f64, bool, f64); 7] = [
    (6669.0, 19.0, false, 1.0), (2443.0, 19.0, false, 1.0), (30161.0, 19.0, true, 1.0), (10162.0, 13.0, false, 1.0), (11319.0, 12.0, false, 1.0),
    (11333.0, 1.0, false, 13.0), (11336.0, 1.0, false, 14.0),
];
/// 合わなければ None。番号が整数でなくても前と同じ計算 (系も整数でなくなる)
pub(crate) fn zone_of_epsg(e: f64) -> Option<(f64, bool)> {
    if !e.is_finite() { return None; }
    for &(first, n, tokyo, z0) in EPSG_ZONES.iter() {
        let k = e - first;
        if k >= 0.0 && k < n { return Some((z0 + k, tokyo)); }
    }
    None
}
/// 【追加 0.9721】zoneOfEpsg。系を返し (合わなければ NaN)、旧日本測地系なら plane_out1 が 1
#[unsafe(no_mangle)]
pub extern "C" fn plane_zone_of_epsg(e: f64) -> f64 {
    match zone_of_epsg(e) {
        Some((z, t)) => { unsafe { OUT[1] = if t { 1.0 } else { 0.0 }; } z }
        None => f64::NAN,
    }
}

static mut OUT: [f64; 2] = [0.0; 2];
/// 2 つ目の結果 (経度・Y)。1 つ目は関数の値
#[unsafe(no_mangle)]
pub extern "C" fn plane_out1() -> f64 { unsafe { OUT[1] } }

/// PlaneCoords.toLatLon (x = X 北、y = Y 東)。緯度を返し、経度は plane_out1。系が無ければ NaN を返して plane_out1 も NaN
/// (呼ぶ側は zone を確かめて TypeError にする)
#[unsafe(no_mangle)]
pub extern "C" fn plane_to_ll(zone: f64, x: f64, y: f64) -> f64 {
    let k = k();
    let o = match origin(k, zone) { Some(o) => o, None => { unsafe { OUT = [f64::NAN; 2]; } return f64::NAN; } };
    let phi0 = o[0] * k.rad;
    let lam0 = o[1] * k.rad;
    let xi = (x / M0 + arc0(k, phi0)) / k.a_bar;
    let eta = y / (M0 * k.a_bar);
    let (mut xi2, mut eta2) = (xi, eta);
    for j in 1..=4 {
        let jj = (2 * j) as f64;
        xi2 -= k.beta[j - 1] * sin(jj * xi) * cosh(jj * eta);
        eta2 -= k.beta[j - 1] * cos(jj * xi) * sinh(jj * eta);
    }
    let chi = asin(sin(xi2) / cosh(eta2));
    let mut phi = chi;
    for j in 1..=4 { phi += k.delta[j - 1] * sin((2 * j) as f64 * chi); }
    let lam = lam0 + atan(sinh(eta2) / cos(xi2));
    unsafe { OUT = [phi / k.rad, lam / k.rad]; }
    phi / k.rad
}
/// PlaneCoords.fromLatLon。X (北) を返し、Y (東) は plane_out1。系が無ければ NaN
#[unsafe(no_mangle)]
pub extern "C" fn plane_from_ll(zone: f64, lat: f64, lon: f64) -> f64 {
    let k = k();
    let o = match origin(k, zone) { Some(o) => o, None => { unsafe { OUT = [f64::NAN; 2]; } return f64::NAN; } };
    let (phi0, lam0, phi, lam) = (o[0] * k.rad, o[1] * k.rad, lat * k.rad, lon * k.rad);
    let n = k.n;
    let q = 2.0 * n.sqrt() / (1.0 + n);
    let t = sinh(atanh(sin(phi)) - q * atanh(q * sin(phi)));
    let tb = (1.0 + t * t).sqrt();
    let lc = cos(lam - lam0);
    let ls = sin(lam - lam0);
    let xi = atan(t / lc);
    let eta = atanh(ls / tb);
    let (mut sx, mut sy) = (xi, eta);
    for j in 1..=4 {
        let jj = (2 * j) as f64;
        sx += k.alpha[j - 1] * sin(jj * xi) * cosh(jj * eta);
        sy += k.alpha[j - 1] * cos(jj * xi) * sinh(jj * eta);
    }
    let r = [(k.a_bar * sx - arc0(k, phi0)) * M0, k.a_bar * sy * M0];
    unsafe { OUT = r; }
    r[0]
}
/// 系 (1〜19) の原点の緯度 (i = 0) か経度 (i = 1) (度)。PlaneCoords.ORIGIN を作る。系が無ければ NaN
#[unsafe(no_mangle)]
pub extern "C" fn plane_origin(zone: f64, i: u32) -> f64 {
    match origin(k(), zone) { Some(o) if i < 2 => o[i as usize], _ => f64::NAN }
}
