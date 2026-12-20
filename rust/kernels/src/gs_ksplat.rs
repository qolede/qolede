// 【追加 0.11203】.ksplat (mkkellogg の GaussianSplats3D の形式) から、gs.rs と同じ 1 つ 16 個の f32 のガウスを作る。
// 仕様は GaussianSplats3D の src/loaders/SplatBuffer.js・ksplat/KSplatLoader.js (MIT)。version 0.1 以上。
//   見出し 4096 バイト: [0] major・[1] minor (u8)、u32[1] 区画の最大数、u32[2] 区画の数、u32[3] 点の最大数、u32[4] 点の数、u16[10] 圧縮の段 (0・1・2)。
//   区画の見出し 1024 バイト × 区画の最大数: u32[0] 点の数、[1] 点の最大数、[2] 桶の大きさ (点の数)、[3] 桶の数、f32[4] 桶の 1 辺、u16[10] 桶 1 つの
//   バイト数 (12)、u32[6] 範囲 (0 なら 32767)、u32[8] 満杯の桶の数、[9] 一部だけ埋まった桶の数、u16[20] SH の次数。
//   区画の中: [一部だけ埋まった桶の点の数 (u32 × 個数)] [桶の中心 (f32 × 3 × 桶の数)] [点 (1 点 = 中心・大きさ・回転 w x y z・色 RGBA (u8 × 4)・SH)]。
//   圧縮の段 0 は f32 (1 点 44 バイト + SH)、1・2 は中心が u16 (桶の中心からの差。(u - 範囲) × (桶の1辺 / 2 / 範囲) + 桶の中心)、大きさと回転が半精度浮動小数
//   (1 点 24 バイト + SH)。大きさは線形、不透明度は色の A (u8 / 255)。座標は PLY と同じ。SH (9・24・45 個 × 4・2・1 バイト) は読み飛ばす。
use crate::bytes;

fn u32le(b: &[u8], at: usize) -> u32 { u32::from_le_bytes([b[at], b[at + 1], b[at + 2], b[at + 3]]) }
fn u16le(b: &[u8], at: usize) -> u32 { u16::from_le_bytes([b[at], b[at + 1]]) as u32 }
fn f32le(b: &[u8], at: usize) -> f32 { f32::from_bits(u32le(b, at)) }

/// 半精度浮動小数 (IEEE 754 binary16)
fn half(h: u32) -> f32 {
    let (s, e, m) = ((h >> 15) & 1, (h >> 10) & 31, h & 1023);
    let v = if e == 0 { m as f32 * (1.0 / 16_777_216.0) } else if e == 31 { if m == 0 { f32::INFINITY } else { f32::NAN } } else { (1.0 + m as f32 / 1024.0) * 2f32.powi(e as i32 - 15) };
    if s == 1 { -v } else { v }
}

/// 展開しなくてよい .ksplat 全体を読み、gs.rs の出力に入れる (点が max 個を超えるなら step 個おき)。
/// 返り: 0 できた、1 .ksplat ではない (小さすぎる)、2 対応していない version、3 圧縮の段・SH の次数が未知、4 途中で切れている・区画の表が矛盾する、5 点がない
#[no_mangle]
pub unsafe extern "C" fn gs_ksplat_build(data: *const u8, len: usize, max: usize) -> u32 {
    let d = bytes(data, len);
    if len < 4096 { return 1; }
    let (major, minor) = (d[0], d[1]);
    if !(major == 0 && minor >= 1) { return 2; }
    let max_sec = u32le(d, 4) as usize;
    let level = u16le(d, 20);
    if level > 2 { return 3; }
    if max_sec == 0 || max_sec > 1024 || 4096 + max_sec * 1024 > len { return 4; }
    // 区画ごとの大きさ・置き場を先に調べる
    struct Sec { n: usize, bucket: usize, full: usize, partial: usize, part_at: usize, bk_at: usize, data_at: usize, bps: usize, block: f32, range: f32, sh: usize }
    let mut secs: Vec<Sec> = Vec::new();
    let mut base = 4096 + max_sec * 1024;
    let (bpc, bps_scale_rot, sh_b) = if level == 0 { (12usize, 12usize + 16, 4usize) } else { (6usize, 6usize + 8, if level == 1 { 2usize } else { 1usize }) };
    for i in 0..max_sec {
        let h = 4096 + i * 1024;
        let (cnt, maxn, bsz, bcnt, block) = (u32le(d, h) as usize, u32le(d, h + 4) as usize, u32le(d, h + 8) as usize, u32le(d, h + 12) as usize, f32le(d, h + 16));
        let bstore = u16le(d, h + 20) as usize;
        let range = match u32le(d, h + 24) { 0 => 32767.0, v => v as f32 };
        let (full, partial) = (u32le(d, h + 32) as usize, u32le(d, h + 36) as usize);
        let deg = u16le(d, h + 40) as usize;
        if deg > 3 { return 3; }
        let sh_n = [0usize, 9, 24, 45][deg];
        let bps = bpc + bps_scale_rot + 4 + sh_n * sh_b;
        if level >= 1 && (bsz == 0 || bstore != 12) && maxn > 0 { return 4; }
        let bstorage = bstore.checked_mul(bcnt).and_then(|v| v.checked_add(partial.checked_mul(4)?));
        let total = maxn.checked_mul(bps).and_then(|v| v.checked_add(bstorage?));
        let Some(total) = total else { return 4 };
        let end = match base.checked_add(total) { Some(e) if e <= len => e, _ => return 4 };
        if cnt > maxn { return 4; }
        let b_all = bstorage.unwrap();
        secs.push(Sec { n: cnt, bucket: bsz, full, partial, part_at: base, bk_at: base + partial * 4, data_at: base + b_all, bps, block, range, sh: sh_n });
        base = end;
    }
    let mut total_n: usize = secs.iter().map(|s| s.n).sum();
    if total_n == 0 {   // 点の数が書かれていない古い書き方なら、最大数を使う
        for (i, s) in secs.iter_mut().enumerate() { s.n = u32le(d, 4096 + i * 1024 + 4) as usize; }
        total_n = secs.iter().map(|s| s.n).sum();
    }
    if total_n == 0 { return 5; }
    let step = crate::gs::begin(total_n, max);
    let mut out = Vec::with_capacity(total_n.div_ceil(step) * 16);
    let mut gi = 0usize;   // 全体の通し番号 (間引きの数え)
    for s in &secs {
        // 桶の始まり (満杯の桶の後ろに一部だけ埋まった桶が並ぶ)
        let mut part_start: Vec<usize> = Vec::with_capacity(s.partial);
        let mut at = s.full * s.bucket;
        for k in 0..s.partial { part_start.push(at); at += u32le(d, s.part_at + k * 4) as usize; }
        for li in 0..s.n {
            let take = gi % step == 0;
            gi += 1;
            if !take { continue; }
            let o = s.data_at + li * s.bps;
            let pos: [f32; 3];
            if level == 0 {
                pos = [f32le(d, o), f32le(d, o + 4), f32le(d, o + 8)];
            } else {
                let bi = if s.bucket > 0 && li < s.full * s.bucket { li / s.bucket }
                    else { s.full + part_start.iter().rposition(|&st| st <= li).unwrap_or(0) };
                let sf = s.block / 2.0 / s.range;
                let bk = s.bk_at + bi * 12;
                if bk + 12 > len { return 4; }
                pos = std::array::from_fn(|a| (u16le(d, o + a * 2) as f32 - s.range) * sf + f32le(d, bk + a * 4));
            }
            let so = o + bpc;
            let (sc, q, co): ([f32; 3], [f32; 4], usize);
            if level == 0 {
                sc = std::array::from_fn(|a| f32le(d, so + a * 4));
                q = std::array::from_fn(|a| f32le(d, so + 12 + a * 4));
                co = so + 28;
            } else {
                sc = std::array::from_fn(|a| half(u16le(d, so + a * 2)));
                q = std::array::from_fn(|a| half(u16le(d, so + 6 + a * 2)));
                co = so + 14;
            }
            let col = [d[co] as f32 / 255.0, d[co + 1] as f32 / 255.0, d[co + 2] as f32 / 255.0];
            let op = d[co + 3] as f32 / 255.0;
            let _ = s.sh;
            crate::gs::push_into(&mut out, pos, col, op, sc, q);
        }
    }
    crate::gs::set_out(out);
    0
}
