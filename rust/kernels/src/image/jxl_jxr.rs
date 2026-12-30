// 【追加 0.9968】JPEG XL・JPEG XR の先頭の欄 (幅・高さ) と、JPEG XR の復号した画素を 8 ビットの RGBA にする所。0.9967 までの TypeScript
// (src/app/formats/image/jxl-jxr.ts の jxlSize・jxlCodestreamHead・jxrHead・jxrCodestreamSize・jxrToRgba。tests/unit/ref/jxl-jxr-ts.ts に凍結) を
// そのまま写した。ファイルを読むのと誤りの文は JS。sRGB の曲線の累乗は JS の Math.pow を呼んで前と同じ値にする。
use crate::{bytes, set_result, OUT_F64};

#[link(wasm_import_module = "env")]
unsafe extern "C" { fn js_pow(x: f64, y: f64) -> f64; }

// ---- JPEG XL のコードストリームの SizeHeader ----
struct Bits<'a> { b: &'a [u8], p: usize }   // ビットを順に読む読み手 (p はビットの位置)
impl Bits<'_> {
    fn u(&mut self, n: u32) -> Option<f64> {   // n ビットを下の位から読む (足りなければ None)
        let mut v = 0.0;
        for i in 0..n {
            let byte = *self.b.get(self.p >> 3)?;
            v += (((byte >> (self.p & 7)) & 1) as f64) * (2f64).powi(i as i32);
            self.p += 1;
        }
        Some(v)
    }
    fn u32(&mut self, d: &[(f64, u32); 4]) -> Option<f64> { let (o, n) = d[self.u(2)? as usize]; Some(o + self.u(n)?) }   // 2 ビットで表 d の (足す数, ビット数) を選び、その値を読む
}
const JXL_DIM: [(f64, u32); 4] = [(1.0, 9), (1.0, 13), (1.0, 18), (1.0, 30)];
const JXL_RATIO: [(f64, f64); 7] = [(1.0, 1.0), (12.0, 10.0), (4.0, 3.0), (3.0, 2.0), (16.0, 9.0), (5.0, 4.0), (2.0, 1.0)];

/// 0 = 読めた ([幅, 高さ])、1 = 印 (FF 0A) が無い、2 = 途中で切れている
#[unsafe(no_mangle)]
pub unsafe extern "C" fn jxl_size(data: *const u8, len: usize) -> u32 { unsafe {
    let cs = bytes(data, len);
    if cs.len() < 2 || cs[0] != 0xFF || cs[1] != 0x0A { return 1; }
    let mut r = Bits { b: &cs[2..], p: 0 };
    let f = |r: &mut Bits| -> Option<(f64, f64)> {
        let small = r.u(1)? != 0.0;
        let height = if small { (r.u(5)? + 1.0) * 8.0 } else { r.u32(&JXL_DIM)? };
        let ratio = r.u(3)? as usize;
        let width = if ratio != 0 { let (a, b) = JXL_RATIO[ratio - 1]; (height * a / b).floor() } else if small { (r.u(5)? + 1.0) * 8.0 } else { r.u32(&JXL_DIM)? };
        Some((width, height))
    };
    match f(&mut r) { Some((w, h)) => { OUT_F64 = vec![w, h]; 0 } None => 2 }
}}

/// JPEG XL の箱の形をたどり、コードストリームの頭 (64 バイト) を集める。state は JS が持つ f64 × 12 (始めは全部 0)。
/// data は前に頼んだ所を読んだバイト列。返す値と f64 の置き場:
///   1 = [位置, 終わり] を読んで次に渡す、2 = 最初に読んだ 64 バイトがそのままコードストリーム、3 = jxlc の中身 [位置, 終わり] を読んでそれを使う、
///   4 = jxlp の中身 [位置, 終わり] を読んで集めに足し、次を呼ぶ、5 = 集めたものをつないで使う、
///   -1 = jxlp と jxlc が混ざっている、-2 = jxlp が短い、-3 = 最後の jxlp の後に jxlp、-4 = 通し番号が違う ([あるはずの番号, あった番号])、
///   -5 = コードストリームが見つからない
#[unsafe(no_mangle)]
pub unsafe extern "C" fn jxl_boxes(state: *mut f64, data: *const u8, len: usize, fsize: f64) -> i32 { unsafe {
    const HEAD: f64 = 64.0;
    let s = std::slice::from_raw_parts_mut(state, 12);
    // s: [段, at, got, next, last, n, size, head, end]
    let b = bytes(data, len);
    let at = |i: usize| -> u32 { if i < b.len() { b[i] as u32 } else { 0 } };
    let be = |i: usize| (at(i) << 24) | (at(i + 1) << 16) | (at(i + 2) << 8) | at(i + 3);
    let emit = |a: f64, c: f64| { OUT_F64 = vec![a, c]; };
    loop {
        match s[0] as i32 {
            0 => { s[0] = 1.0; emit(0.0, HEAD); return 1; }
            1 => { if b.len() >= 2 && b[0] == 0xFF && b[1] == 0x0A { return 2; } s[0] = 2.0; }
            2 => {
                if !(s[5] < 4096.0 && s[1] + 8.0 <= fsize) { return if s[3] != 0.0 { 5 } else { -5 }; }
                s[0] = 3.0; emit(s[1], s[1] + 16.0); return 1;
            }
            3 => {
                let mut size = be(0) as f64;
                let mut head = 8.0;
                let ty = [at(4), at(5), at(6), at(7)];
                if size == 1.0 {
                    if b.len() < 16 { s[5] = 4096.0; s[0] = 2.0; continue; }   // 抜ける (ループの後へ)
                    size = (be(8) as f64) * 4294967296.0 + be(12) as f64; head = 16.0;
                } else if size == 0.0 { size = fsize - s[1]; }
                if size < head { s[5] = 4096.0; s[0] = 2.0; continue; }
                let e = s[1] + size;
                let end = if e < fsize { e } else { fsize };
                if ty == [0x6a, 0x78, 0x6c, 0x63] {   // jxlc
                    if s[3] != 0.0 { return -1; }
                    let x = s[1] + head + HEAD;
                    emit(s[1] + head, if x < end { x } else { end }); return 3;
                }
                if ty == [0x6a, 0x78, 0x6c, 0x70] {   // jxlp
                    if end < s[1] + head + 4.0 { return -2; }
                    if s[4] != 0.0 { return -3; }
                    s[6] = size; s[7] = head; s[8] = end;
                    s[0] = 4.0; emit(s[1] + head, s[1] + head + 4.0); return 1;
                }
                s[1] += size; s[5] += 1.0; s[0] = 2.0;
            }
            4 => {
                let word = be(0);
                let index = (word & 0x7FFF_FFFF) as f64;
                if index != s[3] { OUT_F64 = vec![s[3], index]; return -4; }
                s[3] += 1.0;
                s[4] = if word >> 31 == 1 { 1.0 } else { 0.0 };
                let from = s[1] + s[7] + 4.0;
                let (a, c) = (s[8] - from, HEAD - s[2]);
                let take = if a < c { a } else { c };
                s[0] = 5.0;
                if take > 0.0 { s[2] += take; emit(from, from + take); return 4; }
            }
            _ => {
                if s[2] >= HEAD || s[4] != 0.0 { return 5; }
                s[1] += s[6]; s[5] += 1.0; s[0] = 2.0;
            }
        }
    }
}}

/// JPEG XR の IFD。0 = 読めた ([幅, 高さ, 画素の形式の番号 (無ければ -1), 符号列の位置 (無ければ -1)])、1 = 短すぎる、2 = IFD の位置が壊れている、3 = 大きさが無い
#[unsafe(no_mangle)]
pub unsafe extern "C" fn jxr_head(data: *const u8, len: usize) -> u32 { unsafe {
    let u = bytes(data, len);
    if u.len() < 8 { return 1; }
    let r32 = |a: usize| u32::from_le_bytes([u[a], u[a + 1], u[a + 2], u[a + 3]]);
    let r16 = |a: usize| u16::from_le_bytes([u[a], u[a + 1]]) as u32;
    let ifd = r32(4) as u64;
    if ifd + 2 > u.len() as u64 { return 2; }
    let ifd = ifd as usize;
    let n = r16(ifd) as usize;
    let (mut w, mut h, mut fmt, mut off) = (0u32, 0u32, -1f64, -1f64);
    for i in 0..n {
        let e = ifd + 2 + i * 12;
        if e + 12 > u.len() { break; }
        let (tag, ty) = (r16(e), r16(e + 2));
        let val = if ty == 1 { u[e + 8] as u32 } else if ty == 3 { r16(e + 8) } else { r32(e + 8) };
        if tag == 0xBC80 { w = val; }
        else if tag == 0xBC81 { h = val; }
        else if tag == 0xBC01 && r32(e + 4) == 16 && val as u64 + 16 <= u.len() as u64 { fmt = u[val as usize + 15] as f64; }
        else if tag == 0xBCC0 { off = val as f64; }
    }
    if w == 0 || h == 0 { return 3; }
    OUT_F64 = vec![w as f64, h as f64, fmt, off];
    0
}}

/// JPEG XR の符号列の頭 (WMPHOTO) の幅・高さ。1 = 読めた ([幅, 高さ])、0 = 読めない
#[unsafe(no_mangle)]
pub unsafe extern "C" fn jxr_cs_size(data: *const u8, len: usize) -> u32 { unsafe {
    let cs = bytes(data, len);
    if cs.len() < 20 || &cs[..8] != b"WMPHOTO\0" || (cs[8] >> 4) != 1 { return 0; }
    let r16 = |a: usize| u16::from_be_bytes([cs[a], cs[a + 1]]) as f64;
    let r32 = |a: usize| u32::from_be_bytes([cs[a], cs[a + 1], cs[a + 2], cs[a + 3]]) as f64;
    OUT_F64 = if cs[10] & 0x80 != 0 { vec![r16(12) + 1.0, r16(14) + 1.0] } else { vec![r32(12) + 1.0, r32(16) + 1.0] };
    1
}}

// ---- JPEG XR の画素の形式から 8 ビットの RGBA へ ----
const CF_Y_ONLY: u32 = 0; const CF_YUV_420: u32 = 1; const CF_YUV_422: u32 = 2; const CF_YUV_444: u32 = 3;
const CF_CMYK: u32 = 4; const CF_CMYKDIRECT: u32 = 5; const CF_NCOMPONENT: u32 = 6; const CF_RGB: u32 = 7; const CF_RGBE: u32 = 8;
const BD_B1: u32 = 0; const BD_B8: u32 = 1; const BD_B16: u32 = 2; const BD_B16S: u32 = 3; const BD_B16F: u32 = 4; const BD_B32: u32 = 5;
const BD_B32S: u32 = 6; const BD_B32F: u32 = 7; const BD_B5: u32 = 8; const BD_B10: u32 = 9; const BD_B565: u32 = 10; const BD_B1ALT: u32 = 15;

fn to_srgb(v: f64) -> f64 { if v <= 0.0 { 0.0 } else if v >= 1.0 { 1.0 } else if v <= 0.0031308 { v * 12.92 } else { 1.055 * unsafe { js_pow(v, 1.0 / 2.4) } - 0.055 } }   // 線形の値 (0〜1) を sRGB の値にする
fn half(h: u32) -> f64 {   // 16 ビット浮動小数を数にする
    let e = ((h >> 10) & 0x1F) as i32;
    let f = (h & 0x3FF) as f64;
    let s = if h & 0x8000 != 0 { -1.0 } else { 1.0 };
    if e == 0 { return s * f * (2f64).powi(-24); }
    if e == 31 { return if f != 0.0 { f64::NAN } else { s * f64::INFINITY }; }
    s * (1.0 + f / 1024.0) * (2f64).powi(e - 15)
}
fn js_round(x: f64) -> f64 { let r = x.floor(); if x - r >= 0.5 { r + 1.0 } else { r } }   // JS の Math.round と同じ丸め
fn to8(v: f64) -> u8 { js_round((if v.is_nan() { 0.0 } else if v <= 0.0 { 0.0 } else if v >= 1.0 { 1.0 } else { v }) * 255.0) as u8 }   // 0〜1 の値を 0〜255 の 1 バイトにする (NaN は 0)

/// px は jxr_decode の画素。info は [幅, 高さ, stride, bpp, ch, cf, bd, grBit, bw]。RESULT に RGBA (幅 × 高さ × 4)。
/// 返す値: 0〜3 = できた (1 の位 = 透明がある、2 の位 = 灰色)、-1 = YUV のまま、-2 = 深さが対応外 (bd)、-3 = 形式が壊れている、
/// -4 = 色の形式が対応外 (cf)、-5 = 画素の外を読んだ (JS の DataView の RangeError)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn jxr_rgba(data: *const u8, len: usize, info: *const f64) -> i32 { unsafe {
    let px = bytes(data, len);
    let i = std::slice::from_raw_parts(info, 9);
    let (w, h, stride, bpp, ch, cf, bd, gr, bw) = (i[0] as usize, i[1] as usize, i[2] as usize, i[3], i[4] as i64, i[5] as u32, i[6] as u32, i[7] as u32, i[8]);
    if cf == CF_YUV_420 || cf == CF_YUV_422 || cf == CF_YUV_444 { return -1; }
    let mut out = vec![0u8; w * h * 4];
    let has_alpha = gr & 0x10 != 0;
    let premul = gr & 0x20 != 0;
    let bgr = gr & 0x40 != 0;
    let u16at = |a: usize| -> Option<u32> { if a + 2 <= px.len() { Some(u16::from_le_bytes([px[a], px[a + 1]]) as u32) } else { None } };
    let u32at = |a: usize| -> Option<u32> { if a + 4 <= px.len() { Some(u32::from_le_bytes([px[a], px[a + 1], px[a + 2], px[a + 3]])) } else { None } };
    let byte = |a: usize| -> Option<u8> { px.get(a).copied() };
    if bd == BD_B1 || bd == BD_B1ALT {
        let one_is_white = bw == 0.0;
        for y in 0..h { for x in 0..w {
            let bit = byte(y * stride + (x >> 3)).map_or(0, |b| (b >> (7 - (x & 7))) & 1);
            let v = if (bit == 1) == one_is_white { 255 } else { 0 };
            let o = (y * w + x) * 4;
            out[o] = v; out[o + 1] = v; out[o + 2] = v; out[o + 3] = 255;
        } }
        set_result(out);
        return 2;
    }
    if bd == BD_B5 || bd == BD_B565 || bd == BD_B10 {
        for y in 0..h { for x in 0..w {
            let o = (y * w + x) * 4;
            let (r, g, b);
            if bd == BD_B10 {
                let Some(v) = u32at(y * stride + x * 4) else { return -5 };
                r = ((v >> 20) & 0x3FF) as f64 / 1023.0; g = ((v >> 10) & 0x3FF) as f64 / 1023.0; b = (v & 0x3FF) as f64 / 1023.0;
            } else {
                let Some(v) = u16at(y * stride + x * 2) else { return -5 };
                if bd == BD_B5 { r = ((v >> 10) & 31) as f64 / 31.0; g = ((v >> 5) & 31) as f64 / 31.0; b = (v & 31) as f64 / 31.0; }
                else { r = ((v >> 11) & 31) as f64 / 31.0; g = ((v >> 5) & 63) as f64 / 63.0; b = (v & 31) as f64 / 31.0; }
            }
            out[o] = to8(r); out[o + 1] = to8(g); out[o + 2] = to8(b); out[o + 3] = 255;
        } }
        set_result(out);
        return 0;
    }
    if cf == CF_RGBE {
        for y in 0..h { for x in 0..w {
            let a = y * stride + x * 4;
            let o = (y * w + x) * 4;
            let e = byte(a + 3);
            let k = match e { Some(e) if e != 0 => (2f64).powi(e as i32 - 136), _ => 0.0 };
            let c = |j: usize| byte(a + j).map_or(f64::NAN, |v| v as f64) * k;
            out[o] = to8(to_srgb(c(0))); out[o + 1] = to8(to_srgb(c(1))); out[o + 2] = to8(to_srgb(c(2))); out[o + 3] = 255;
        } }
        set_result(out);
        return 0;
    }
    let bits = match bd { BD_B8 => 8, BD_B16 | BD_B16S | BD_B16F => 16, BD_B32 | BD_B32S | BD_B32F => 32, _ => 0 };
    if bits == 0 { OUT_F64 = vec![bd as f64]; return -2; }
    let nb = bits / 8;
    let slots = (bpp / bits as f64).floor();
    if ch < 1 || slots < ch as f64 { return -3; }
    let slots = slots as usize;
    let linear = matches!(bd, BD_B16S | BD_B16F | BD_B32S | BD_B32F);
    let read = |a: usize| -> Option<f64> {
        Some(match bd {
            BD_B8 => return Some(byte(a).map_or(f64::NAN, |v| v as f64) / 255.0),
            BD_B16 => u16at(a)? as f64 / 65535.0,
            BD_B16S => (u16at(a)? as u16 as i16) as f64 / 8192.0,
            BD_B16F => half(u16at(a)?),
            BD_B32 => u32at(a)? as f64 / 4294967295.0,
            BD_B32S => (u32at(a)? as i32) as f64 / 16777216.0,
            _ => f32::from_bits(u32at(a)?) as f64,
        })
    };
    let is_cmyk = cf == CF_CMYK || cf == CF_CMYKDIRECT;
    let color_ch = if is_cmyk { 4 } else if cf == CF_Y_ONLY { 1 } else if cf == CF_RGB || (cf == CF_NCOMPONENT && ch >= 3) { 3 } else if cf == CF_NCOMPONENT { 1 } else { 0 };
    if color_ch == 0 { OUT_F64 = vec![cf as f64]; return -4; }
    let mut gray = cf == CF_Y_ONLY;
    let ai: i64 = if has_alpha { ch - 1 } else { -1 };
    if cf == CF_NCOMPONENT && ch < 3 { gray = true; }
    let mut alpha_seen = false;
    for y in 0..h {
        let row = y * stride;
        for x in 0..w {
            let base = row + x * slots * nb;
            let o = (y * w + x) * 4;
            let s = |k: usize| read(base + k * nb);
            let mut a = if ai >= 0 { match s(ai as usize) { Some(v) => v, None => return -5 } } else { 1.0 };
            if !(a >= 0.0) { a = 0.0; } else if a > 1.0 { a = 1.0; }
            if is_cmyk {
                let mut c4 = [0u32; 4];
                for k in 0..4 { c4[k] = match s(k) { Some(v) => to8(v) as u32, None => return -5 }; }
                out[o] = (255 - c4[0].saturating_add(c4[3]).min(255)) as u8;
                out[o + 1] = (255 - c4[1].saturating_add(c4[3]).min(255)) as u8;
                out[o + 2] = (255 - c4[2].saturating_add(c4[3]).min(255)) as u8;
            } else {
                let (mut r, mut g, mut b);
                if color_ch == 1 { let Some(v) = s(0) else { return -5 }; r = v; g = v; b = v; }
                else {
                    let (Some(v0), Some(v1), Some(v2)) = (s(0), s(1), s(2)) else { return -5 };
                    if bgr { b = v0; g = v1; r = v2; } else { r = v0; g = v1; b = v2; }
                }
                if premul && a > 0.0 { r /= a; g /= a; b /= a; }
                if linear { r = to_srgb(r); g = to_srgb(g); b = to_srgb(b); }
                out[o] = to8(r); out[o + 1] = to8(g); out[o + 2] = to8(b);
            }
            out[o + 3] = to8(a);
            if out[o + 3] != 255 { alpha_seen = true; }
        }
    }
    set_result(out);
    (if alpha_seen { 1 } else { 0 }) | (if gray { 2 } else { 0 })
}}
