// 【追加 0.9801】glTF の数の芯: accessor の値の読み (型・間隔・normalized・番号)・疎な値 (sparse)・帯と扇の三角形・線・テクスチャーの座標の変換・頂点の色の和。
// src/mesh/gltf.ts の readAcc と形の回り (0.1168〜0.9800) をそのまま写した。JSON・材質・節の木は gltf_read.rs (Draco の展開は rust/draco)。
// 移す前の TypeScript は tests/unit/ref/gltf-ts.ts に凍結し、試験 wasm-kernels-9801 が比べる。
// 結果は OUT (u32 の並び。小数なら f32 のビット) か LINES (線の端の f64) に置き、JS は gltf_out_ptr・gltf_lines_ptr から写す。

use crate::mesh::build::to_u32;

static mut OUT: Vec<u32> = Vec::new();
#[allow(static_mut_refs)]
fn out() -> &'static mut Vec<u32> { unsafe { &mut OUT } }   // 出力の数の並びの置き場

unsafe fn bytes<'a>(p: *const u8, n: usize) -> &'a [u8] { unsafe { if p.is_null() || n == 0 { &[] } else { std::slice::from_raw_parts(p, n) } }}   // ポインタ p から n バイト (null か 0 なら空)

/// 成分の型 (5120 Int8・5121 Uint8・5122 Int16・5123 Uint16・5125 Uint32・5126 Float32) の値 (DataView の little endian の get)
#[inline]
fn comp(d: &[u8], o: usize, ct: u32) -> f64 {
    match ct {
        5120 => d[o] as i8 as f64,
        5121 => d[o] as f64,
        5122 => i16::from_le_bytes([d[o], d[o + 1]]) as f64,
        5123 => u16::from_le_bytes([d[o], d[o + 1]]) as f64,
        5125 => u32::from_le_bytes([d[o], d[o + 1], d[o + 2], d[o + 3]]) as f64,
        _ => f32::from_le_bytes([d[o], d[o + 1], d[o + 2], d[o + 3]]) as f64,
    }
}
fn size(ct: u32) -> usize { match ct { 5120 | 5121 => 1, 5122 | 5123 => 2, _ => 4 } }   // 部品の型 ct 1 つ分のバイト数
fn norm_of(ct: u32) -> f64 { match ct { 5120 => 127.0, 5121 => 255.0, 5122 => 32767.0, 5123 => 65535.0, 5125 => 4294967295.0, _ => 1.0 } }   // 正規化するときの最大値 (型 ct ごと)

/// 型付き配列に入れる値 (Float32Array なら f32 のビット、Uint32Array なら ToUint32)
#[inline]
fn store(v: f64, as_index: bool) -> u32 { if as_index { to_u32(v) } else { (v as f32).to_bits() } }
/// Math.max(v / norm, -1) (NaN は NaN のまま)
#[inline]
fn normed(v: f64, n: f64) -> f64 { let q = v / n; if q.is_nan() { q } else if q < -1.0 { -1.0 } else { q } }

/// accessor を読む。src は bufferView の中の base から読む所 (JS が範囲を確かめてある)。has_view = 0 なら 0 で埋めるだけ
#[unsafe(no_mangle)]
pub unsafe extern "C" fn gltf_acc(src: *const u8, srclen: usize, st: usize, count: usize, nc: usize, ct: u32, norm: u32, as_index: u32, has_view: u32) -> usize { unsafe {
    let d = bytes(src, srclen);
    let o = out();
    o.clear();
    crate::reserve_heap(count * nc * 4 + (1 << 16));
    let ai = as_index != 0;
    o.resize(count * nc, 0);
    if has_view != 0 {
        let sz = size(ct);
        if ct == 5126 && !ai {
            for i in 0..count { for k in 0..nc { let p = i * st + k * 4; o[i * nc + k] = u32::from_le_bytes([d[p], d[p + 1], d[p + 2], d[p + 3]]); } }
        } else {
            let nn = norm_of(ct);
            for i in 0..count { for k in 0..nc {
                let mut v = comp(d, i * st + k * sz, ct);
                if norm != 0 { v = normed(v, nn); }
                o[i * nc + k] = store(v, ai);
            } }
        }
    }
    o.len()
}}

/// 疎な値を OUT に重ねる (n 個。番号の型 ict、値の型 ct)。範囲は JS が確かめてある
#[unsafe(no_mangle)]
pub unsafe extern "C" fn gltf_sparse(ip: *const u8, ilen: usize, ict: u32, vp: *const u8, vlen: usize, n: usize, count: usize, nc: usize, ct: u32, norm: u32, as_index: u32) { unsafe {
    let (id, vd) = (bytes(ip, ilen), bytes(vp, vlen));
    let o = out();
    let (isz, sz, nn, ai) = (size(ict), size(ct), norm_of(ct), as_index != 0);
    let len = o.len() as f64;
    for j in 0..n {
        let target = comp(id, j * isz, ict);
        if target >= count as f64 { continue; }
        for k in 0..nc {
            let mut v = comp(vd, (j * nc + k) * sz, ct);
            if norm != 0 { v = normed(v, nn); }
            let at = target * nc as f64 + k as f64;   // 型付き配列は小数・負・外の番号に書かない
            if at >= 0.0 && at < len && at.fract() == 0.0 { o[at as usize] = store(v, ai); }
        }
    }
}}

/// 帯 (mode 5) と扇 (mode 6) を三角形の番号に。seq は番号 (u32) の並び
#[unsafe(no_mangle)]
pub unsafe extern "C" fn gltf_tri(seq: *const u32, n: usize, mode: u32) -> usize { unsafe {
    let s: &[u32] = if seq.is_null() || n == 0 { &[] } else { std::slice::from_raw_parts(seq, n) };
    let o = out();
    o.clear();
    let m = n.saturating_sub(2);
    crate::reserve_heap(m * 12 + (1 << 16));
    o.reserve(m * 3);
    for i in 0..m {
        if mode == 5 { if i % 2 == 0 { o.extend_from_slice(&[s[i], s[i + 1], s[i + 2]]); } else { o.extend_from_slice(&[s[i + 1], s[i], s[i + 2]]); } }
        else { o.extend_from_slice(&[s[0], s[i + 1], s[i + 2]]); }
    }
    o.len()
}}

/// 線 (mode 1 線分・2 輪・3 折れ線) の端の座標を f64 で (P[外] は undefined → NaN)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn gltf_lines(p: *const f32, np: usize, seq: *const u32, n: usize, mode: u32) -> usize { unsafe {
    let pp: &[f32] = if p.is_null() || np == 0 { &[] } else { std::slice::from_raw_parts(p, np) };
    let s: &[u32] = if seq.is_null() || n == 0 { &[] } else { std::slice::from_raw_parts(seq, n) };
    let o = &mut *(&raw mut LINES);
    o.clear();
    let mut put = |x: f64| o.push(x);
    let g = |j: u64| -> f64 { if (j as usize) < pp.len() && j < usize::MAX as u64 { pp[j as usize] as f64 } else { f64::NAN } };
    let mut push = |a: u32, b: u32| { let (a, b) = (a as u64 * 3, b as u64 * 3); for q in [a, a + 1, a + 2, b, b + 1, b + 2] { put(g(q)); } };
    if mode == 1 { let mut i = 0; while i + 1 < n { push(s[i], s[i + 1]); i += 2; } }
    else { for i in 0..n.saturating_sub(1) { push(s[i], s[i + 1]); } if mode == 2 && n > 2 { push(s[n - 1], s[0]); } }
    o.len()
}}
static mut LINES: Vec<f64> = Vec::new();
/// gltf_lines の結果 (f64)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn gltf_lines_ptr() -> usize { unsafe { (*(&raw const LINES)).as_ptr() as usize }}

/// テクスチャーの座標の変換 (KHR_texture_transform の 2×3)。T の nv 個 → OUT (f32)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn gltf_uvxf(t: *const f32, nv: usize, x0: f64, x1: f64, x2: f64, x3: f64, x4: f64, x5: f64) -> usize { unsafe {
    let tt: &[f32] = if t.is_null() || nv == 0 { &[] } else { std::slice::from_raw_parts(t, nv * 2) };
    let o = out();
    o.clear();
    o.reserve(nv * 2);
    for i in 0..nv {
        let (u0, v0) = (tt[i * 2] as f64, tt[i * 2 + 1] as f64);
        o.push(((x0 * u0 + x1 * v0 + x2) as f32).to_bits());
        o.push(((x3 * u0 + x4 * v0 + x5) as f32).to_bits());
    }
    o.len()
}}

static mut SUM: [f64; 3] = [0.0; 3];
/// 頂点の色の和 (r・g・b を順に足す。C[外] は NaN)。gltf_sum(k) で読む
#[unsafe(no_mangle)]
pub unsafe extern "C" fn gltf_csum(c: *const f32, len: usize, nc: usize) -> f64 { unsafe {
    let cc: &[f32] = if c.is_null() || len == 0 { &[] } else { std::slice::from_raw_parts(c, len) };
    let g = |j: usize| -> f64 { if j < cc.len() { cc[j] as f64 } else { f64::NAN } };
    let n = len as f64 / nc as f64;   // JS の C.length / nc (割り切れなければ小数。i < n まで回す)
    let (mut r, mut gg, mut b) = (0.0, 0.0, 0.0);
    let mut i = 0usize;
    while (i as f64) < n { r += g(i * nc); gg += g(i * nc + 1); b += g(i * nc + 2); i += 1; }
    SUM = [r, gg, b];
    n
}}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn gltf_sum(k: usize) -> f64 { unsafe { SUM[k.min(2)] }}   // 集計値 k 番目

#[unsafe(no_mangle)]
pub extern "C" fn gltf_out_ptr() -> usize { out().as_ptr() as usize }   // 出力の先頭の位置
#[unsafe(no_mangle)]
pub unsafe extern "C" fn gltf_free() { unsafe { OUT = Vec::new(); LINES = Vec::new(); }}   // 出力と線の端の置き場を放す
/// 【追加 0.10981】OUT を取り出す (gltf_read.rs が accessor・帯と扇・画像の座標の結果を受け取る)
pub(crate) fn take_out() -> Vec<u32> { std::mem::take(out()) }
/// 【追加 0.10981】LINES を取り出す
pub(crate) fn take_lines() -> Vec<f64> { unsafe { std::mem::take(&mut *(&raw mut LINES)) } }
