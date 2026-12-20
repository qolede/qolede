// 【追加 0.12202】SOG (PlayCanvas の Spatially Ordered Gaussians。ZIP に meta.json と無劣化の WebP が入る 3DGS の形式) の画素から、gs.rs と同じ
// 1 つ 16 個の f32 のガウスを作る。仕様は version 3 (https://developer.playcanvas.com/user-manual/gaussian-splatting/formats/sog/):
//   ・位置: means_l・means_u の RGB を 16 ビットにし (上位が means_u)、mins〜maxs の間を線形に、符号つきの exp(|n|) - 1 に戻す。
//   ・回転: quats の RGB を p = (b - 128) / 127 とし、r = |p|・θ = π/2 · r で q = [cos θ, p · sin θ / r] (w x y z)。
//   ・大きさ: scales の RGB を codebook (256 個) に引いて exp。
//   ・色: sh0 の RGB を codebook に引き、0.5 + SH_C0 · 値。不透明度は (A / 204)² (1 を超える分は 1 に丸める)。
//   球面調和関数の高次 (shN) は読まない。WebP は image-webp で、色を変えずに RGBA の画素にする (ブラウザーの画像表示は色の管理・乗算済み
//   アルファで値が変わりうるので使わない)。
use crate::{bytes, OUT_F64};

struct Sog {
    count: usize,
    mins: [f32; 3],
    maxs: [f32; 3],
    w: usize,
    h: usize,
    img: [Vec<u8>; 5],   // 0 means_l・1 means_u・2 quats・3 scales・4 sh0 (どれも RGBA)
    cb: [Vec<f32>; 2],   // 0 scales・1 sh0 の codebook (256 個)
}
static mut S: Sog = Sog { count: 0, mins: [0.0; 3], maxs: [0.0; 3], w: 0, h: 0, img: [Vec::new(), Vec::new(), Vec::new(), Vec::new(), Vec::new()], cb: [Vec::new(), Vec::new()] };
fn st() -> &'static mut Sog { unsafe { &mut *std::ptr::addr_of_mut!(S) } }

/// 新しい SOG を始める (前のものは捨てる)。mins・maxs は 3 つずつ
#[no_mangle]
pub unsafe extern "C" fn gs_sog_begin(count: usize, mm: *const f32) {
    let s = st();
    let m = std::slice::from_raw_parts(mm, 6);
    *s = Sog { count, mins: [m[0], m[1], m[2]], maxs: [m[3], m[4], m[5]], w: 0, h: 0, img: Default::default(), cb: Default::default() };
}

/// codebook (256 個の f32) を置く。kind 0 = scales・1 = sh0。返り 0 = できた、1 = 個数が 256 でない
#[no_mangle]
pub unsafe extern "C" fn gs_sog_codebook(kind: u32, data: *const f32, n: usize) -> u32 {
    if n != 256 || kind > 1 { return 1; }
    st().cb[kind as usize] = std::slice::from_raw_parts(data, n).to_vec();
    0
}

/// 画像 (WebP のバイト) を復号して置く。kind 0 means_l・1 means_u・2 quats・3 scales・4 sh0。
/// 返り: 0 できた、1 WebP として読めない、2 大きさが前の画像と違う、3 種類が違う。OUT_F64 = [幅, 高さ]
#[no_mangle]
pub unsafe extern "C" fn gs_sog_image(kind: u32, data: *const u8, len: usize) -> u32 {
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
    let rgba = if alpha { buf } else { let mut o = Vec::with_capacity(buf.len() / 3 * 4); for p in buf.chunks_exact(3) { o.extend_from_slice(&[p[0], p[1], p[2], 255]); } o };
    s.img[kind as usize] = rgba;
    let o = &mut *std::ptr::addr_of_mut!(OUT_F64);
    o.clear(); o.extend_from_slice(&[w as f64, h as f64]);
    0
}

/// 置いた画像と codebook からガウスを作り、gs.rs の出力に入れる (max 個を超えるなら step 個おき)。返り: 0 できた、1 足りないものがある、
/// 2 画像に入りきらない個数。できたら gs_ptr・gs_count で読める
#[no_mangle]
pub extern "C" fn gs_sog_build(max: usize) -> u32 {
    let s = st();
    let n = s.w * s.h;
    if n == 0 || s.img.iter().any(|i| i.len() != n * 4) || s.cb[0].len() != 256 || s.cb[1].len() != 256 || s.count == 0 { return 1; }
    if s.count > n { return 2; }
    let step = crate::gs::begin(s.count, max);
    let unlog = |v: f32| if v < 0.0 { -(v.abs().exp() - 1.0) } else { v.abs().exp() - 1.0 };
    const SH0: f32 = 0.282_094_8;
    let mut out = Vec::with_capacity(s.count.div_ceil(step) * 16);
    let mut i = 0;
    while i < s.count {
        let p = i * 4;
        let (l, u, q, sc, c) = (&s.img[0][p..p + 4], &s.img[1][p..p + 4], &s.img[2][p..p + 4], &s.img[3][p..p + 4], &s.img[4][p..p + 4]);
        let pos: [f32; 3] = std::array::from_fn(|a| {
            let qv = ((u[a] as u32) << 8) | l[a] as u32;
            unlog(s.mins[a] + (s.maxs[a] - s.mins[a]) * (qv as f32 / 65535.0))
        });
        let pv: [f32; 3] = std::array::from_fn(|a| (q[a] as f32 - 128.0) / 127.0);
        let r = (pv[0] * pv[0] + pv[1] * pv[1] + pv[2] * pv[2]).sqrt();
        let th = std::f32::consts::FRAC_PI_2 * r;
        let k = if r > 0.0 { th.sin() / r } else { 0.0 };
        let quat = [th.cos(), pv[0] * k, pv[1] * k, pv[2] * k];
        let scale: [f32; 3] = std::array::from_fn(|a| s.cb[0][sc[a] as usize].exp());
        let col: [f32; 3] = std::array::from_fn(|a| (0.5 + s.cb[1][c[a] as usize] * SH0).clamp(0.0, 1.0));
        let op = ((c[3] as f32 / 204.0).powi(2)).min(1.0);
        crate::gs::push_into(&mut out, pos, col, op, scale, quat);
        i += step;
    }
    crate::gs::set_out(out);
    0
}
