// 【追加 0.11201】SPZ (Niantic の 3DGS の形式。gzip で固めた 1 つの流れ。version 2・3) から、gs/read.rs と同じ 1 つ 16 個の f32 のガウスを作る。
// 仕様は https://github.com/nianticlabs/spz (load-spz.cc・splat-utils.h)。gzip の展開は TS 側 (DecompressionStream)、ここは展開した後のバイト列を読む。
//   16 バイトの見出し: magic "NGSP" (0x5053474e)・version・点の数 (u32)・SH の次数 (u8)・小数のビット数 (u8)・flags (u8)・予約 (u8)。
//   つづく並び: 位置 (点 × 3 × 24 ビット符号つき固定小数、下位から)・不透明度 (u8)・色 (u8 × 3)・大きさ (u8 × 3)・回転・SH (次数 1〜4 で 9・24・45・72 バイト / 点)。
//   version 4 (NGSP、ZSTD。32 バイトの見出し・目次 (u64 の圧縮後・展開後の大きさ × 流れの数)・流れごとの ZSTD) は、流れを展開して version 3 と同じ並びに直してから読む。
//   回転: version 3 は 4 バイト (最大の成分の番号 2 ビット + 他の 3 成分 10 ビット (符号 1 + 大きさ 9)、1/√2 倍)、version 2 は xyz の 3 バイト (w は求める)。
//   座標は RUB (右・上・後ろ)。このビューアーは PLY の RDF (右・下・前) なので y・z を反転する (位置は y z の符号、回転は x 以外の符号を反転)。
// 値: 位置 = 固定小数 / 2^小数のビット数、大きさ = u8/16 - 10 (対数)、色 (SH の 0 次) = (u8/255 - 0.5) / 0.15、不透明度 = u8/255。
//   【0.11304】SH の高次 (1〜3 次。4 次は 3 次までを使う): 点ごとに「係数 × RGB」を (u8 - 128) / 128 で並べたもの (チャンネルが内側)。RUB → RDF (y・z を反転) で基底の偶奇どおりに符号を替える
//   (1 次 [-,-,+]・2 次 [-,+,+,-,+]・3 次 [-,+,-,-,+,-,+])。points/gs/read.rs の sh (チャンネルごと・8 ビット) に置く。
use crate::bytes;
use std::io::Read;

const MAGIC: u32 = 0x5053_474e;
const EXT_FLAG: u8 = 0x2;   // 見出しの flags: 拡張の記録がある
const EXT_COORDINATE_SYSTEM: u32 = 0xADBE_0003;   // 拡張の型: 値が入っている座標系 (Adobe)

/// 拡張の記録 (型 u32・長さ u32・中身 の繰り返し) から、座標系の番号を読む (無ければ 0)
fn coordinate_system(mut ext: &[u8]) -> u32 {
    while ext.len() >= 8 {
        let (kind, len) = (u32le(ext, 0), u32le(ext, 4) as usize);
        let Some(body) = ext[8..].get(..len) else { break };
        if kind == EXT_COORDINATE_SYSTEM && len >= 4 { return u32le(body, 0); }
        ext = &ext[8 + len..];
    }
    0
}

/// 座標系の番号 (1〜16。名前の 3 文字は x y z の向き: L/R・D/U・B/F) から、このビューアーの RDF (右・下・前) への行列
fn to_rdf(system: u32) -> Option<[[f32; 3]; 3]> {
    const NAMES: [&[u8; 3]; 16] = [b"LDB", b"RDB", b"LUB", b"RUB", b"LDF", b"RDF", b"LUF", b"RUF", b"LFD", b"RFD", b"LFU", b"RFU", b"LBD", b"RBD", b"LBU", b"RBU"];
    let name = NAMES.get(system.checked_sub(1)? as usize)?;
    let mut m = [[0f32; 3]; 3];
    for (axis, &c) in name.iter().enumerate() {
        let (row, v) = match c { b'R' => (0, 1.0), b'L' => (0, -1.0), b'D' => (1, 1.0), b'U' => (1, -1.0), b'F' => (2, 1.0), _ => (2, -1.0) };
        m[row][axis] = v;
    }
    Some(m)
}

fn u32le(b: &[u8], at: usize) -> u32 { u32::from_le_bytes([b[at], b[at + 1], b[at + 2], b[at + 3]]) }   // 位置 at の 32 ビット整数 (リトルエンディアン)

/// version 4 (NGSP。32 バイトの見出し + 目次 + 流れごとの ZSTD) を、version 3 と同じ並び (16 バイトの見出し + 位置・不透明度・色・大きさ・回転・SH) に直す。
/// 返り: Ok = 直した並び、Err = gs_spz_build の返りの数 (1 SPZ ではない・3 切れている・4 点の数・SH の次数・流れの大きさが合わない)
fn ngsp_to_legacy(d: &[u8]) -> Result<Vec<u8>, u32> {
    if d.len() < 32 { return Err(3); }
    let n = u32le(d, 8) as usize;
    let sh_deg = d[12] as usize;
    let frac = d[13];
    let nstreams = d[15] as usize;
    let toc = u32le(d, 16) as usize;
    if n == 0 || n > i32::MAX as usize || sh_deg > 4 || frac > 30 { return Err(4); }
    let sh_dim = [0usize, 3, 8, 15, 24][sh_deg];
    // 流れの大きさ (展開後): 位置・不透明度・色・大きさ・回転 (4 バイト)・SH。0 の流れは目次に入らない
    let want: Vec<usize> = [n * 9, n, n * 3, n * 3, n * 4, n * sh_dim * 3].into_iter().filter(|&v| v > 0).collect();
    if nstreams != want.len() { return Err(4); }
    let toc_end = nstreams.checked_mul(16).and_then(|v| v.checked_add(toc)).ok_or(3u32)?;
    if toc < 32 || toc_end > d.len() { return Err(3); }
    let total: usize = want.iter().sum();
    if total > (1usize << 30) { return Err(4); }
    let mut out = Vec::with_capacity(16 + total.min(d.len().saturating_mul(16)));   // 【変更】先に取る量は入力の大きさまで (足りなければ伸びる)
    out.extend_from_slice(&MAGIC.to_le_bytes());
    out.extend_from_slice(&3u32.to_le_bytes());
    out.extend_from_slice(&(n as u32).to_le_bytes());
    out.extend_from_slice(&[sh_deg as u8, frac, d[14], 0]);
    let mut at = toc_end;
    for (i, &w) in want.iter().enumerate() {
        let e = toc + i * 16;
        let (csz, usz) = (u64::from_le_bytes(d[e..e + 8].try_into().unwrap()), u64::from_le_bytes(d[e + 8..e + 16].try_into().unwrap()));
        if usz != w as u64 { return Err(4); }
        let end = match usize::try_from(csz).ok().and_then(|c| at.checked_add(c)) { Some(v) if v <= d.len() => v, _ => return Err(3) };
        let mut dec = ruzstd::decoding::StreamingDecoder::new(&d[at..end]).map_err(|_| 3u32)?;
        let before = out.len();
        (&mut dec).take(w as u64 + 1).read_to_end(&mut out).map_err(|_| 3u32)?;
        if out.len() - before != w { return Err(3); }
        at = end;
    }
    // 拡張の記録 (見出しと目次の間) は、version 2・3 と同じく並びの後ろに付ける
    if d[14] & EXT_FLAG != 0 && toc > 32 { out.extend_from_slice(&d[32..toc]); }
    Ok(out)
}

/// 展開した SPZ を読み、points/gs/read.rs の出力に入れる (点が max 個を超えるなら step 個おき)。version 2・3 は 16 バイトの見出し、version 4 は ZSTD の NGSP。
/// 返り: 0 できた、1 SPZ ではない、2 対応していない version (2・3・4 を読める)、3 途中で切れている・ZSTD として読めない、4 SH の次数・点の数・流れの大きさが正しくない
#[unsafe(no_mangle)]
pub unsafe extern "C" fn gs_spz_build(data: *const u8, len: usize, max: usize) -> u32 { unsafe {
    let d0 = bytes(data, len);
    if len < 16 || u32le(d0, 0) != MAGIC { return 1; }
    let version0 = u32le(d0, 4);
    let conv;
    let d: &[u8] = if version0 == 4 { match ngsp_to_legacy(d0) { Ok(v) => { conv = v; &conv } Err(e) => return e } } else { d0 };
    let len = d.len();
    let version = u32le(d, 4);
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
    let step = crate::points::gs::read::begin(n, max);
    crate::points::gs::read::set_antialiased(d[14] & 1 != 0);
    let inv = 1.0 / (1u32 << frac) as f32;
    let mut out = Vec::with_capacity(n.div_ceil(step) * 16);
    // 【0.11304】SH の高次: 3 次まで (sh_dim 3・8・15・24 の先頭の 3・8・15 個)
    let kk = [0usize, 3, 8, 15, 15][sh_deg];
    const FLIP: [f32; 15] = [-1.0, -1.0, 1.0, -1.0, 1.0, 1.0, -1.0, 1.0, -1.0, 1.0, -1.0, -1.0, 1.0, -1.0, 1.0];
    let sh_at = rot_at + n * rot_b;
    let mut sh: Vec<u8> = Vec::new();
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
        if crate::points::gs::read::push_into(&mut out, pos, col, op, scale, quat) && kk > 0 {
            let base = sh_at + i * sh_dim * 3;
            for c in 0..3 { for j in 0..kk { sh.push(crate::points::gs::read::quant_sh_pub((d[base + j * 3 + c] as f32 - 128.0) / 128.0 * FLIP[j])); } }
        }
        i += step;
    }
    crate::points::gs::read::set_out(out);
    if kk > 0 { crate::points::gs::read::set_sh(kk, sh); }
    // 座標系の拡張があれば、値は RUB でなくその座標系。上では RUB として読んだ (y・z を反転した) ので、戻してから合わせる
    let body_end = need.unwrap_or(len);
    if d[14] & EXT_FLAG != 0 && let Some(m) = to_rdf(coordinate_system(&d[body_end..])) {
        let a: [[f32; 3]; 3] = std::array::from_fn(|r| [m[r][0], -m[r][1], -m[r][2]]);
        crate::points::gs::read::transform(&a, [0.0; 3]);
    }
    0
}}
