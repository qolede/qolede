// 【追加 0.11082】SOG (PlayCanvas の Spatially Ordered Gaussians。ZIP に meta.json と無劣化の WebP が入る 3DGS の形式) の画素から、gs/read.rs と同じ
// 1 つ 16 個の f32 のガウスを作る。仕様は version 3 (https://developer.playcanvas.com/user-manual/gaussian-splatting/formats/sog/):
//   ・位置: means_l・means_u の RGB を 16 ビットにし (上位が means_u)、mins〜maxs の間を線形に、符号つきの exp(|n|) - 1 に戻す。
//   ・回転: quats の RGB を p = (b - 128) / 127 とし、r = |p|・θ = π/2 · r で q = [cos θ, p · sin θ / r] (w x y z)。
//   ・大きさ: scales の RGB を codebook (256 個) に引いて exp。
//   ・色: sh0 の RGB を codebook に引き、0.5 + SH_C0 · 値。不透明度は (A / 204)² (1 を超える分は 1 に丸める)。
//   【0.11302】version 2 (旧い SOG): 回転は 3 成分 + A に最大成分の番号 (252〜255) の smallest-three、不透明度は A / 255 (version 3 は (A / 204)²)、shN の番号は 16 ビット (RG)。
//   【0.11302】球面調和関数の高次 (shN。labels の番号 → centroids の 64 個ずつの並び → codebook。チャンネルごとに係数を並べて gs/read.rs の sh に置く)。WebP は image-webp で、色を変えずに RGBA の画素にする (ブラウザーの画像表示は色の管理・乗算済み
//   アルファで値が変わりうるので使わない)。
use crate::{bytes, OUT_F64};

struct Sog {   // SOG 1 つ (点の数・位置の範囲・画像 5 枚・数の表)
    count: usize,
    mins: [f32; 3],
    maxs: [f32; 3],
    w: usize,
    h: usize,
    img: [Vec<u8>; 5],   // 0 means_l・1 means_u・2 quats・3 scales・4 sh0 (どれも RGBA)
    cb: [Vec<f32>; 2],   // 0 scales・1 sh0 の codebook (256 個)
    version: u32,
    v1: [f32; 16],       // 【0.11303】version 1: scales の mins 3・maxs 3、sh0 の mins 4・maxs 4、shN の mins・maxs
    sh_bands: usize,     // 0 = 無し
    sh_count: usize,     // 番号の数 (palette)
    sh_cb: Vec<f32>,     // shN の codebook (256 個)
    cen: (usize, usize, Vec<u8>),   // centroids の (幅, 高さ, RGBA)
    lab: Vec<u8>,        // labels (RGBA。大きさは他の画像と同じ)
}
static mut S: Sog = Sog { count: 0, mins: [0.0; 3], maxs: [0.0; 3], w: 0, h: 0, img: [Vec::new(), Vec::new(), Vec::new(), Vec::new(), Vec::new()], cb: [Vec::new(), Vec::new()], version: 3, v1: [0.0; 16], sh_bands: 0, sh_count: 0, sh_cb: Vec::new(), cen: (0, 0, Vec::new()), lab: Vec::new() };
fn st() -> &'static mut Sog { unsafe { &mut *(&raw mut S) } }   // 静的な S を返す

/// 新しい SOG を始める (前のものは捨てる)。mins・maxs は 3 つずつ
#[unsafe(no_mangle)]
pub unsafe extern "C" fn gs_sog_begin(count: usize, mm: *const f32) { unsafe {
    let s = st();
    let m = std::slice::from_raw_parts(mm, 6);
    *s = Sog { count, mins: [m[0], m[1], m[2]], maxs: [m[3], m[4], m[5]], w: 0, h: 0, img: Default::default(), cb: Default::default(), version: 3, v1: [0.0; 16], sh_bands: 0, sh_count: 0, sh_cb: Vec::new(), cen: (0, 0, Vec::new()), lab: Vec::new() };
}}

/// 【0.11302】meta.json の version (2 か 3)。gs_sog_begin の後に呼ぶ。返り 0 = できた、1 = 対応しない version
#[unsafe(no_mangle)]
pub extern "C" fn gs_sog_version(v: u32) -> u32 { if !(1..=3).contains(&v) { return 1; } st().version = v; 0 }

/// 【0.11303】version 1 (旧い SOG。codebook が無く、チャンネルごとの mins〜maxs の線形) の値 16 個: scales の mins 3・maxs 3、sh0 の mins 4・maxs 4、shN の mins・maxs
#[unsafe(no_mangle)]
pub unsafe extern "C" fn gs_sog_v1(p: *const f32) { unsafe { let v = std::slice::from_raw_parts(p, 16); st().v1.copy_from_slice(v); }}

/// 【0.11302】shN の始め: bands (1〜4)・palette の数・codebook (256 個の f32)。返り 0 = できた、1 = 値が正しくない
#[unsafe(no_mangle)]
pub unsafe extern "C" fn gs_sog_sh_begin(bands: usize, count: usize, cb: *const f32, n: usize) -> u32 { unsafe {
    let s = st();
    if s.version == 1 {
        // version 1: 帯の数は centroids の幅から (gs_sog_sh_image)、番号の数は幅と高さから、codebook の代わりに shN の mins〜maxs の線形
        s.sh_bands = 0; s.sh_count = usize::MAX;
        s.sh_cb = (0..256).map(|b| s.v1[14] + (s.v1[15] - s.v1[14]) * (b as f32 / 255.0)).collect();
        return 0;
    }
    if bands == 0 || bands > 4 || count == 0 || n != 256 { return 1; }
    s.sh_bands = bands; s.sh_count = count; s.sh_cb = std::slice::from_raw_parts(cb, n).to_vec();
    0
}}

/// 【0.11302】shN の画像 (WebP): kind 0 = centroids・1 = labels。返り 0 = できた、1 = WebP として読めない、2 = centroids の幅が合わない / labels の大きさが他の画像と違う
#[unsafe(no_mangle)]
pub unsafe extern "C" fn gs_sog_sh_image(kind: u32, data: *const u8, len: usize) -> u32 { unsafe {
    let d = bytes(data, len);
    let Ok(mut dec) = image_webp::WebPDecoder::new(std::io::Cursor::new(d)) else { return 1 };
    let (w, h) = dec.dimensions();
    let alpha = dec.has_alpha();
    let Some(sz) = dec.output_buffer_size() else { return 1 };
    let mut buf = vec![0u8; sz];
    if dec.read_image(&mut buf).is_err() { return 1; }
    let rgba = if alpha { buf } else { let mut o = Vec::with_capacity(buf.len() / 3 * 4); for p in buf.as_chunks::<3>().0 { o.extend_from_slice(&[p[0], p[1], p[2], 255]); } o };
    let s = st();
    if kind == 0 {
        if s.version == 1 && s.sh_bands == 0 { s.sh_bands = match w { 192 => 1, 512 => 2, 960 => 3, _ => 0 }; }
        let per = [0usize, 3, 8, 15, 24][s.sh_bands.min(4)];
        if per == 0 || w as usize != 64 * per { return 2; }
        s.cen = (w as usize, h as usize, rgba);
    } else {
        if s.w != 0 && (s.w != w as usize || s.h != h as usize) { return 2; }
        s.lab = rgba;
    }
    0
}}

/// codebook (256 個の f32) を置く。kind 0 = scales・1 = sh0。返り 0 = できた、1 = 個数が 256 でない
#[unsafe(no_mangle)]
pub unsafe extern "C" fn gs_sog_codebook(kind: u32, data: *const f32, n: usize) -> u32 { unsafe {
    if n != 256 || kind > 1 { return 1; }
    st().cb[kind as usize] = std::slice::from_raw_parts(data, n).to_vec();
    0
}}

/// 画像 (WebP のバイト) を復号して置く。kind 0 means_l・1 means_u・2 quats・3 scales・4 sh0。
/// 返り: 0 できた、1 WebP として読めない、2 大きさが前の画像と違う、3 種類が違う。OUT_F64 = [幅, 高さ]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn gs_sog_image(kind: u32, data: *const u8, len: usize) -> u32 { unsafe {
    if kind > 4 { return 3; }
    let d = bytes(data, len);
    let Ok(mut dec) = image_webp::WebPDecoder::new(std::io::Cursor::new(d)) else { return 1 };
    let (w, h) = dec.dimensions();
    let alpha = dec.has_alpha();
    let Some(sz) = dec.output_buffer_size() else { return 1 };
    let mut buf = vec![0u8; sz];
    if dec.read_image(&mut buf).is_err() { return 1; }
    let s = st();
    if s.w != 0 && (s.w != w as usize || s.h != h as usize) { return 2; }
    s.w = w as usize; s.h = h as usize;
    let rgba = if alpha { buf } else { let mut o = Vec::with_capacity(buf.len() / 3 * 4); for p in buf.as_chunks::<3>().0 { o.extend_from_slice(&[p[0], p[1], p[2], 255]); } o };
    s.img[kind as usize] = rgba;
    let o = &mut *(&raw mut OUT_F64);
    o.clear(); o.extend_from_slice(&[w as f64, h as f64]);
    0
}}

/// 置いた画像と codebook からガウスを作り、points/gs/read.rs の出力に入れる (max 個を超えるなら step 個おき)。返り: 0 できた、1 足りないものがある、
/// 2 画像に入りきらない個数。できたら gs_ptr・gs_count で読める
#[unsafe(no_mangle)]
pub extern "C" fn gs_sog_build(max: usize) -> u32 {
    let s = st();
    let n = s.w * s.h;
    if n == 0 || s.img.iter().any(|i| i.len() != n * 4) || (s.version != 1 && (s.cb[0].len() != 256 || s.cb[1].len() != 256)) || s.count == 0 { return 1; }
    if s.count > n { return 2; }
    let step = crate::points::gs::read::begin(s.count, max);
    let unlog = |v: f32| if v < 0.0 { -(v.abs().exp() - 1.0) } else { v.abs().exp() - 1.0 };
    const SH0: f32 = 0.282_094_8;
    let mut out = Vec::with_capacity(s.count.div_ceil(step) * 16);
    // shN は centroids と labels と codebook がそろい、1〜3 次 (4 次は 3 次までを使う) のとき読む
    let per = [0usize, 3, 8, 15, 24][s.sh_bands.min(4)];
    let kk = if per > 0 && s.cen.2.len() >= s.cen.0 * s.cen.1 * 4 && s.lab.len() == n * 4 && s.sh_cb.len() == 256 { per.min(15) } else { 0 };
    let mut sh: Vec<u8> = Vec::new();
    let mut i = 0;
    while i < s.count {
        let p = i * 4;
        let (l, u, q, sc, c) = (&s.img[0][p..p + 4], &s.img[1][p..p + 4], &s.img[2][p..p + 4], &s.img[3][p..p + 4], &s.img[4][p..p + 4]);
        let pos: [f32; 3] = std::array::from_fn(|a| {
            let qv = ((u[a] as u32) << 8) | l[a] as u32;
            unlog(s.mins[a] + (s.maxs[a] - s.mins[a]) * (qv as f32 / 65535.0))
        });
        let pv: [f32; 3] = std::array::from_fn(|a| (q[a] as f32 - 128.0) / 127.0);
        let quat = if s.version <= 2 {
            // smallest-three: A = 252〜255 が最大成分の番号。ほかの 3 つは (p / 255 × 2 - 1) / √2
            if q[3] < 252 { [1.0, 0.0, 0.0, 0.0] } else {
                const IDX: [usize; 12] = [1, 2, 3, 0, 2, 3, 0, 1, 3, 0, 1, 2];
                let mx = (q[3] - 252) as usize;
                let mut v = [0f32; 4];
                let mut sq = 0.0;
                for t in 0..3 { let c = ((q[t] as f32 / 255.0) * 2.0 - 1.0) / std::f32::consts::SQRT_2; v[IDX[mx * 3 + t]] = c; sq += c * c; }
                v[mx] = (1.0 - sq).max(0.0).sqrt();
                v
            }
        } else {
            let r = (pv[0] * pv[0] + pv[1] * pv[1] + pv[2] * pv[2]).sqrt();
            let th = std::f32::consts::FRAC_PI_2 * r;
            let k = if r > 0.0 { th.sin() / r } else { 0.0 };
            [th.cos(), pv[0] * k, pv[1] * k, pv[2] * k]
        };
        let lerp = |lo: f32, hi: f32, b: u8| lo + (hi - lo) * (b as f32 / 255.0);
        let scale: [f32; 3] = if s.version == 1 { std::array::from_fn(|a| lerp(s.v1[a], s.v1[3 + a], sc[a]).exp()) } else { std::array::from_fn(|a| s.cb[0][sc[a] as usize].exp()) };
        let col: [f32; 3] = if s.version == 1 { std::array::from_fn(|a| (0.5 + lerp(s.v1[6 + a], s.v1[10 + a], c[a]) * SH0).clamp(0.0, 1.0)) } else { std::array::from_fn(|a| (0.5 + s.cb[1][c[a] as usize] * SH0).clamp(0.0, 1.0)) };
        let op = if s.version == 1 { 1.0 / (1.0 + (-lerp(s.v1[9], s.v1[13], c[3])).exp()) } else if s.version == 2 { c[3] as f32 / 255.0 } else { (c[3] as f32 / 204.0).powi(2) };
        if crate::points::gs::read::push_into(&mut out, pos, col, op, scale, quat) && kk > 0 {
            // shN: labels の番号 → centroids (番号 % 64 番目の枠、係数ごとに 1 画素。RGB が 3 チャンネルの codebook の番号)
            let lb = &s.lab[p..p + 4];
            let label = lb[0] as usize | (lb[1] as usize) << 8 | if s.version == 3 { (lb[2] as usize) << 16 } else { 0 };   // version 1・2 は 16 ビット
            if label < s.sh_count && (label / 64) < s.cen.1 {
                let base = (label / 64) * s.cen.0 + (label % 64) * per;
                for c in 0..3 { for j in 0..kk { sh.push(crate::points::gs::read::quant_sh_pub(s.sh_cb[s.cen.2[(base + j) * 4 + c] as usize])); } }
            } else { for _ in 0..3 * kk { sh.push(128); } }
        }
        i += step;
    }
    crate::points::gs::read::set_out(out);
    if kk > 0 { crate::points::gs::read::set_sh(kk, sh); }
    0
}
