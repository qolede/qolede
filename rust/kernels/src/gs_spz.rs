// 【追加 0.12301】SPZ (Niantic の 3DGS の形式。gzip で固めた 1 つの流れ。version 2・3) から、gs.rs と同じ 1 つ 16 個の f32 のガウスを作る。
// 仕様は https://github.com/nianticlabs/spz (load-spz.cc・splat-utils.h)。gzip の展開は TS 側 (DecompressionStream)、ここは展開した後のバイト列を読む。
//   16 バイトの見出し: magic "NGSP" (0x5053474e)・version・点の数 (u32)・SH の次数 (u8)・小数のビット数 (u8)・flags (u8)・予約 (u8)。
//   つづく並び: 位置 (点 × 3 × 24 ビット符号つき固定小数、下位から)・不透明度 (u8)・色 (u8 × 3)・大きさ (u8 × 3)・回転・SH (次数 1〜4 で 9・24・45・72 バイト / 点)。
//   回転: version 3 は 4 バイト (最大の成分の番号 2 ビット + 他の 3 成分 10 ビット (符号 1 + 大きさ 9)、1/√2 倍)、version 2 は xyz の 3 バイト (w は求める)。
//   座標は RUB (右・上・後ろ)。このビューアーは PLY の RDF (右・下・前) なので y・z を反転する (位置は y z の符号、回転は x 以外の符号を反転)。
// 値: 位置 = 固定小数 / 2^小数のビット数、大きさ = u8/16 - 10 (対数)、色 (SH の 0 次) = (u8/255 - 0.5) / 0.15、不透明度 = u8/255。SH の高次は読まない。
use crate::bytes;

const MAGIC: u32 = 0x5053_474e;

fn u32le(b: &[u8], at: usize) -> u32 { u32::from_le_bytes([b[at], b[at + 1], b[at + 2], b[at + 3]]) }

/// 展開した SPZ を読み、gs.rs の出力に入れる (点が max 個を超えるなら step 個おき)。
/// 返り: 0 できた、1 SPZ ではない、2 対応していない version (2・3 を読める)、3 途中で切れている、4 SH の次数・点の数が正しくない、5 version 4 (ZSTD の版。未対応)
#[no_mangle]
pub unsafe extern "C" fn gs_spz_build(data: *const u8, len: usize, max: usize) -> u32 {
    let d = bytes(data, len);
    if len < 16 || u32le(d, 0) != MAGIC { return 1; }
    let version = u32le(d, 4);
    if version == 4 { return 5; }
    if version != 2 && version != 3 { return 2; }
    let n = u32le(d, 8) as usize;
    let sh_deg = d[12] as usize;
    let frac = d[13] as u32;
    if n == 0 || n > i32::MAX as usize || sh_deg > 4 || frac > 30 { return 4; }
    let sh_dim = [0usize, 3, 8, 15, 24][sh_deg];
    let rot_b = if version >= 3 { 4 } else { 3 };
    let need = 16usize.checked_add(n.saturating_mul(9 + 1 + 3 + 3 + rot_b + sh_dim * 3));
    match need { Some(m) if m <= len => {}, _ => return 3 }
    let (pos_at, alpha_at) = (16usize, 16 + n * 9);
    let (col_at, scale_at) = (alpha_at + n, alpha_at + n * 4);
    let rot_at = scale_at + n * 3;
    let step = crate::gs::begin(n, max);
    let inv = 1.0 / (1u32 << frac) as f32;
    let mut out = Vec::with_capacity(n.div_ceil(step) * 16);
    let mut i = 0;
    while i < n {
        let p: [f32; 3] = std::array::from_fn(|a| {
            let o = pos_at + (i * 3 + a) * 3;
            let mut v = d[o] as i32 | (d[o + 1] as i32) << 8 | (d[o + 2] as i32) << 16;
            if v & 0x80_0000 != 0 { v |= -0x100_0000; }
            v as f32 * inv
        });
        let pos = [p[0], -p[1], -p[2]];
        let op = d[alpha_at + i] as f32 / 255.0;
        let col: [f32; 3] = std::array::from_fn(|a| ((d[col_at + i * 3 + a] as f32 / 255.0 - 0.5) / 0.15 * 0.282_094_8 + 0.5).clamp(0.0, 1.0));
        let scale: [f32; 3] = std::array::from_fn(|a| (d[scale_at + i * 3 + a] as f32 / 16.0 - 10.0).exp());
        // 回転 (x y z w の順で読み、w x y z にして渡す)
        let mut q = [0f32; 4];
        if version >= 3 {
            let r = &d[rot_at + i * 4..rot_at + i * 4 + 4];
            let mut comp = r[0] as u32 | (r[1] as u32) << 8 | (r[2] as u32) << 16 | (r[3] as u32) << 24;
            let largest = (comp >> 30) as usize;
            let mut sum = 0f32;
            for k in (0..4).rev() {
                if k != largest {
                    let mag = comp & 511;
                    let neg = (comp >> 9) & 1;
                    comp >>= 10;
                    let v = std::f32::consts::FRAC_1_SQRT_2 * mag as f32 / 511.0;
                    q[k] = if neg == 1 { -v } else { v };
                    sum += q[k] * q[k];
                }
            }
            q[largest] = (1.0 - sum).max(0.0).sqrt();
        } else {
            let r = &d[rot_at + i * 3..rot_at + i * 3 + 3];
            let mut s = 0f32;
            for k in 0..3 { q[k] = r[k] as f32 / 127.5 - 1.0; s += q[k] * q[k]; }
            q[3] = (1.0 - s).max(0.0).sqrt();
        }
        let quat = [q[3], q[0], -q[1], -q[2]];
        crate::gs::push_into(&mut out, pos, col, op, scale, quat);
        i += step;
    }
    crate::gs::set_out(out);
    0
}
