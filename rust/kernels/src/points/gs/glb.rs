// 【追加 0.11202】glTF の KHR_gaussian_splatting (.glb) の記録から、gs/read.rs と同じ 1 つ 16 個の f32 のガウスを作る。
// 仕様: https://github.com/KhronosGroup/glTF/tree/main/extensions/2.0/Khronos/KHR_gaussian_splatting (kernel "ellipse")。
//   POSITION (VEC3)・KHR_gaussian_splatting:ROTATION (VEC4 の単位四元数 x y z w。float / snorm8 / snorm16)・:SCALE (VEC3 の線形の大きさ)・
//   :OPACITY (SCALAR の線形 0〜1)・:SH_DEGREE_0_COEF_0 (VEC3 の SH の 0 次、色 = 値 × 0.28209479 + 0.5)。高次の SH は読まない。
// JSON (アクセサーの場所・型) の読みは TS、ここは BIN の塊から値を取り出して変換する。座標は glTF の LUF (左・上・前) なので、このビューアーの RDF
// (右・下・前) に x・y を反転して合わせる (位置は x y の符号、回転は x y の成分の符号を反転)。
use crate::bytes;

/// 1 つの属性の置き場: BIN の先頭からの位置・1 要素の間隔・要素の数・成分の型 (glTF の componentType)・正規化・成分の数
#[derive(Clone, Copy)]
struct Acc { at: usize, stride: usize, count: usize, ctype: u32, norm: bool, ncomp: usize }

fn csize(ctype: u32) -> usize { match ctype { 5120 | 5121 => 1, 5122 | 5123 => 2, 5125 | 5126 => 4, _ => 0 } }   // 成分の型 1 つ分のバイト数 (知らない型は 0)

fn read(bin: &[u8], a: &Acc, i: usize, k: usize) -> f32 {   // i 番目の要素の k 番目の成分の値 (正規化の印があれば割る)
    let o = a.at + i * a.stride + k * csize(a.ctype);
    match a.ctype {
        5126 => f32::from_le_bytes([bin[o], bin[o + 1], bin[o + 2], bin[o + 3]]),
        5120 => { let v = bin[o] as i8 as f32; if a.norm { (v / 127.0).max(-1.0) } else { v } }
        5121 => { let v = bin[o] as f32; if a.norm { v / 255.0 } else { v } }
        5122 => { let v = i16::from_le_bytes([bin[o], bin[o + 1]]) as f32; if a.norm { (v / 32767.0).max(-1.0) } else { v } }
        5123 => { let v = u16::from_le_bytes([bin[o], bin[o + 1]]) as f32; if a.norm { v / 65535.0 } else { v } }
        _ => {  u32::from_le_bytes([bin[o], bin[o + 1], bin[o + 2], bin[o + 3]]) as f32 }
    }
}

/// 属性の表 desc (u32 × 30 = 位置・回転・大きさ・不透明度・SH0 の 5 属性 × 6 個: at, stride, count, ctype, normalized, ncomp) と BIN から作る。
/// 点が max 個を超えるなら step 個おき。返り: 0 できた、1 表の型・成分の数が正しくない、2 BIN に収まらない、3 点の数が属性でそろわない
#[unsafe(no_mangle)]
pub unsafe extern "C" fn gs_glb_build(bin: *const u8, len: usize, desc: *const u32, max: usize, sdesc: *const u32, sn: usize) -> u32 { unsafe {
    let b = bytes(bin, len);
    let d = std::slice::from_raw_parts(desc, 30);
    let want: [(usize, &[u32]); 5] = [(3, &[5126, 5120, 5121, 5122, 5123]), (4, &[5126, 5120, 5122]), (3, &[5126, 5121, 5123]), (1, &[5126, 5121, 5123]), (3, &[5126])];
    let mut acc = [Acc { at: 0, stride: 0, count: 0, ctype: 0, norm: false, ncomp: 0 }; 5];
    for (j, a) in acc.iter_mut().enumerate() {
        let r = &d[j * 6..j * 6 + 6];
        *a = Acc { at: r[0] as usize, stride: r[1] as usize, count: r[2] as usize, ctype: r[3], norm: r[4] != 0, ncomp: r[5] as usize };
        let (nc, types) = want[j];
        // 位置は整数なら正規化の指定に従う。回転・大きさ・不透明度の整数は正規化されている形だけ (仕様)
        if a.ncomp != nc || !types.contains(&a.ctype) { return 1; }
        let es = csize(a.ctype) * nc;
        if a.stride < es { return 1; }
        if a.count > 0 {
            let last = a.count - 1;
            match a.at.checked_add(last.saturating_mul(a.stride)).and_then(|v| v.checked_add(es)) { Some(e) if e <= len => {}, _ => return 2 }
        }
    }
    // 【0.11701】高次の SH (SH_DEGREE_1_COEF_0〜SH_DEGREE_3_COEF_6。sn = 3・8・15 個、各 VEC3 の float)。表は sn × 6 個の u32 (属性と同じ並び)
    let mut sh_acc: Vec<Acc> = Vec::new();
    for j in 0..sn.min(15) {
        let r = std::slice::from_raw_parts(sdesc.add(j * 6), 6);
        let a = Acc { at: r[0] as usize, stride: r[1] as usize, count: r[2] as usize, ctype: r[3], norm: r[4] != 0, ncomp: r[5] as usize };
        if a.ncomp != 3 || a.ctype != 5126 || a.stride < 12 { return 1; }
        if a.count > 0 {
            let last = a.count - 1;
            match a.at.checked_add(last.saturating_mul(a.stride)).and_then(|v| v.checked_add(12)) { Some(e) if e <= len => {}, _ => return 2 }
        }
        sh_acc.push(a);
    }
    let n = acc[0].count;
    if sh_acc.iter().any(|a| a.count != n) { return 3; }
    if n == 0 || acc.iter().any(|a| a.count != n) { return 3; }
    let step = crate::points::gs::read::begin(n, max);
    let mut out = Vec::with_capacity(n.div_ceil(step) * 16);
    let kk = sh_acc.len();
    let mut sh: Vec<u8> = Vec::new();
    // glTF (左・上・前) から 3DGS (右・下・前) へ x・y を反転するときの、係数ごとの符号 (1 次 y z x、2 次 xy yz z² xz x²-y²、3 次 の順)
    const FLIP: [f32; 15] = [-1.0, 1.0, -1.0, 1.0, -1.0, 1.0, -1.0, 1.0, -1.0, 1.0, -1.0, 1.0, -1.0, 1.0, -1.0];
    let mut i = 0;
    while i < n {
        let p = [-read(b, &acc[0], i, 0), -read(b, &acc[0], i, 1), read(b, &acc[0], i, 2)];
        let (qx, qy, qz, qw) = (read(b, &acc[1], i, 0), read(b, &acc[1], i, 1), read(b, &acc[1], i, 2), read(b, &acc[1], i, 3));
        let quat = [qw, -qx, -qy, qz];
        let s: [f32; 3] = std::array::from_fn(|a| read(b, &acc[2], i, a).max(0.0));
        let op = read(b, &acc[3], i, 0).clamp(0.0, 1.0);
        let col: [f32; 3] = std::array::from_fn(|a| (read(b, &acc[4], i, a) * 0.282_094_8 + 0.5).clamp(0.0, 1.0));
        if crate::points::gs::read::push_into(&mut out, p, col, op, s, quat) && kk > 0 {
            for c in 0..3 { for (j, a) in sh_acc.iter().enumerate() { sh.push(crate::points::gs::read::quant_sh_pub(read(b, a, i, c) * FLIP[j])); } }
        }
        i += step;
    }
    crate::points::gs::read::set_out(out);
    if kk > 0 { crate::points::gs::read::set_sh(kk, sh); }
    0
}}
