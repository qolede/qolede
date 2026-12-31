//! XGRIDS の LCC (data.bin・shcoef.bin・environment.bin) の記録からガウスを作る。
//! 1 点 32 バイト: 位置 f32 × 3、色と不透明度 u8 × 4、大きさ u16 × 3、回転 u32 (10 ビット × 3 と省いた成分の番号 2 ビット)、法線 u16 × 3。
//! 高次の係数は 1 点 64 バイトのうち先頭の u32 × 15 (R 11・G 10・B 11 ビット)。Z が上の座標なので、このビューアーの座標 (Y が下) に回す。

use crate::points::gs::read::{push_into, quant_sh_pub, set_out, set_sh, transform};

fn f32le(b: &[u8], at: usize) -> f32 { f32::from_le_bytes([b[at], b[at + 1], b[at + 2], b[at + 3]]) }   // 位置 at の 32 ビット浮動小数
fn u16le(b: &[u8], at: usize) -> f32 { u16::from_le_bytes([b[at], b[at + 1]]) as f32 }   // 位置 at の 16 ビット整数
fn u32le(b: &[u8], at: usize) -> u32 { u32::from_le_bytes([b[at], b[at + 1], b[at + 2], b[at + 3]]) }   // 位置 at の 32 ビット整数

/// 回転 (32 ビット) を四元数 (w x y z) にする
fn rotation(v: u32) -> [f32; 4] {
    let d = |s: u32| ((v >> s) & 1023) as f32 / 1023.0 * std::f32::consts::SQRT_2 - std::f32::consts::FRAC_1_SQRT_2;
    let (a, b, c) = (d(0), d(10), d(20));
    let m = (1.0 - (a * a + b * b + c * c).min(1.0)).sqrt();
    match v >> 30 { 0 => [c, m, a, b], 1 => [c, a, m, b], 2 => [c, a, b, m], _ => [m, a, b, c] }
}

/// n 点を読む。data の i 番目の記録は data + i × stride、高次の係数は sh + i × sh_stride (sh_len が 0 なら無し)。
/// range = 大きさの最小 3・最大 3、係数の最小 3・最大 3 (f32 × 12)。全体で first + i 番目の点を step ごとに残す。返り: 0 = 読めた、1 = 長さが足りない
#[unsafe(no_mangle)]
pub unsafe extern "C" fn gs_lcc_build(data: *const u8, len: usize, stride: usize, sh: *const u8, sh_len: usize, sh_stride: usize, n: usize, range: *const f32, first: usize, step: usize) -> u32 { unsafe {
    let need = |n: usize, stride: usize, rec: usize| if n == 0 { Some(0) } else { (n - 1).checked_mul(stride).and_then(|v| v.checked_add(rec)) };
    if stride < 32 || need(n, stride, 32).is_none_or(|v| v > len) { return 1; }
    let has_sh = sh_len > 0;
    if has_sh && (sh_stride < 60 || need(n, sh_stride, 60).is_none_or(|v| v > sh_len)) { return 1; }
    let d = std::slice::from_raw_parts(data, len);
    let s: &[u8] = if has_sh { std::slice::from_raw_parts(sh, sh_len) } else { &[] };
    let r: [f32; 12] = std::array::from_fn(|i| *range.add(i));
    let mix = |lo: f32, hi: f32, t: f32| lo + (hi - lo) * t;
    let step = step.max(1);
    let mut out = Vec::with_capacity(n / step * 16 + 16);
    let mut coef = Vec::new();
    for i in (0..n).filter(|i| (first + i).is_multiple_of(step)) {
        let b = &d[i * stride..i * stride + 32];
        let pos = [f32le(b, 0), f32le(b, 4), f32le(b, 8)];
        let col = [b[12] as f32 / 255.0, b[13] as f32 / 255.0, b[14] as f32 / 255.0];
        let sc: [f32; 3] = std::array::from_fn(|a| mix(r[a], r[3 + a], u16le(b, 16 + a * 2) / 65535.0));
        if !push_into(&mut out, pos, col, b[15] as f32 / 255.0, sc, rotation(u32le(b, 22))) || !has_sh { continue; }
        for c in 0..3 {
            for j in 0..15 {
                let e = u32le(s, i * sh_stride + j * 4);
                let t = match c { 0 => (e & 0x7ff) as f32 / 2047.0, 1 => ((e >> 11) & 0x3ff) as f32 / 1023.0, _ => (e >> 21) as f32 / 2047.0 };
                coef.push(quant_sh_pub(mix(r[6 + c], r[9 + c], t)));
            }
        }
    }
    set_out(out);
    if has_sh { set_sh(15, coef); }
    transform(&Z_UP, [0.0; 3]);
    0
}}

/// Z が上の座標 → Y が下の座標 (x, −z, y)
const Z_UP: [[f32; 3]; 3] = [[1.0, 0.0, 0.0], [0.0, 0.0, -1.0], [0.0, 1.0, 0.0]];
