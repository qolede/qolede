// 【追加 0.6931】TIFF の 1 ページの復号 (JPEG・WebP をのぞく) を Rust で行う。作者の決定 (2026-12-17「4 つとも移す」、
// reports/WASM化の再検討4_形式ごと_6371.md)。src/tiff/tiff-decoder.ts の decode のブロックの繰り返し・ccittToSamples・
// decodeThunder・decodeNext・reverseBits・sampleReader・numReader・wideFrom・floatPredictor・floatRoughness・predictorOdd・
// unpackOdd・yccConverter・floatToSamples・mergePlanarYcc・paletteToRgba・inkToRgba・labSamplesToRgba・orientResult
// (0.6930 まで。tests/unit/ref/tiff-decoder-ts.ts に凍結) をそのまま写した。JS の数の扱い (Math.round・Uint8Array に書くときの
// 切り捨てと 256 で割った余り・NaN は 0・配列の外は undefined) も同じにしてある。
//
// 受け渡し: ページ全体の絵 (標本) は大きい (500 MB まで) ので部品のメモリーには置かない。ブロック (ストリップ・タイル) ごとに
// tiff_block を呼び、そのブロックが受け持つ「返す絵の長方形」(間引いた後の画素) の値だけを返す。JS はそれを行ごとに写す。
use crate::{bytes, set_result, image::tiff_codec, image::tiff_lerc};
use crate::image::jbig::{self, is_jbig};
use crate::points::thin::to_i32;
use crate::image::tiff_unpack::{ccitt_rows, js_round, lzw_vec, packbits_vec, predictor2_slice, to_u8};

/// JS で Uint8Array に数を書いたときと同じ (NaN・無限大は 0、小数は 0 の向きに切り、256 で割った余り)
#[inline]
fn js_u8(x: f64) -> u8 {
    if !x.is_finite() { return 0; }
    if (0.0..256.0).contains(&x) { return x as u8; }
    (x.trunc().rem_euclid(256.0)) as u8
}
/// JS で Uint16Array に数を書いたときと同じ
#[inline]
fn js_u16(x: f64) -> u16 {
    if !x.is_finite() { return 0; }
    if (0.0..65536.0).contains(&x) { return x as u16; }
    (x.trunc().rem_euclid(65536.0)) as u16
}

static REV: [u8; 256] = {   // FillOrder 2 (下位のビットが先) のためのビットの逆順
    let mut t = [0u8; 256];
    let mut i = 0;
    while i < 256 { t[i] = (i as u8).reverse_bits(); i += 1; }
    t
};

/// FillOrder 2 のデータのビットを逆順にした写しを返す (Deflate は JS が展開するので、その前に呼ぶ)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tiff_reverse(data: *const u8, len: usize) -> u32 { unsafe {
    set_result(bytes(data, len).iter().map(|&b| REV[b as usize]).collect());
    0
}}

// ---- ThunderScan (4 ビット)・NeXT (2 ビット) ----------------------------------------------------
fn thunder(u8s: &[u8], w: usize, h: usize) -> Vec<u8> {   // ThunderScan の圧縮を 4 ビットの画素 (w × h) に展開する
    let row_bytes = w.div_ceil(2);
    let mut out = vec![0u8; row_bytes * h];
    let mut p = 0usize;
    const D2: [i32; 4] = [0, 1, 0, -1];
    const D3: [i32; 8] = [0, 1, 2, 3, 0, -3, -2, -1];
    let mut y = 0;
    while y < h && p < u8s.len() {
        let (mut last, mut x, base) = (0i32, 0usize, y * row_bytes);
        let mut put = |v: i32, x: &mut usize| { if *x < w { let i = base + (*x >> 1); out[i] |= if *x & 1 != 0 { (v & 15) as u8 } else { ((v & 15) << 4) as u8 }; } *x += 1; };
        while x < w && p < u8s.len() {
            let n = u8s[p] as i32;
            p += 1;
            match n & 0xC0 {
                0x00 => { let mut k = n & 0x3F; while k > 0 && x < w { put(last, &mut x); k -= 1; } }
                0x40 => { let mut sh = 4; while sh >= 0 { let d = (n >> sh) & 3; if d != 2 { last = (last + D2[d as usize]) & 15; put(last, &mut x); } sh -= 2; } }
                0x80 => { let mut sh = 3; while sh >= 0 { let d = (n >> sh) & 7; if d != 4 { last = (last + D3[d as usize]) & 15; put(last, &mut x); } sh -= 3; } }
                _ => { last = n & 15; put(last, &mut x); }
            }
        }
        y += 1;
    }
    out
}
fn next2(u8s: &[u8], w: usize, h: usize) -> Vec<u8> {   // NeXT 方式の圧縮 (2 ビット/画素) を行ごとの並びに広げる (0 は行そのまま、0x40 は位置と長さつきの複写)
    let row_bytes = w.div_ceil(4);
    let mut out = vec![0xFFu8; row_bytes * h];
    let len = u8s.len();
    let mut p = 0usize;
    let mut y = 0;
    while y < h && p < len {
        let base = y * row_bytes;
        let mut n = u8s[p] as usize;
        p += 1;
        if n == 0x00 {
            let e = len.min(p + row_bytes);
            if p < e { out[base..base + (e - p)].copy_from_slice(&u8s[p..e]); }
            p += row_bytes; y += 1; continue;
        }
        if n == 0x40 {
            if p + 4 > len { break; }
            let off = ((u8s[p] as usize) << 8) | u8s[p + 1] as usize;
            let l = ((u8s[p + 2] as usize) << 8) | u8s[p + 3] as usize;
            p += 4;
            if off + l > row_bytes { break; }
            let e = len.min(p + l);
            if p < e { out[base + off..base + off + (e - p)].copy_from_slice(&u8s[p..e]); }
            p += l; y += 1; continue;
        }
        let mut x = 0usize;
        loop {
            let grey = ((n >> 6) & 3) as u8;
            let mut k = n & 0x3F;
            while k > 0 && x < w {
                let sh = 6 - 2 * (x & 3);
                let bi = base + (x >> 2);
                out[bi] = (out[bi] & !(3u8 << sh)) | (grey << sh);
                k -= 1; x += 1;
            }
            if x >= w || p >= len { break; }
            n = u8s[p] as usize;
            p += 1;
        }
        y += 1;
    }
    out
}

// ---- 値の読み取り ----------------------------------------------------------------------------------
#[inline]
fn bit_at(b: &[u8], bit: u64) -> u64 { let i = (bit >> 3) as usize; if i < b.len() { ((b[i] >> (7 - (bit & 7))) & 1) as u64 } else { 0 } }   // bit 番目のビット (上の桁から。範囲の外は 0)
fn read_bits(b: &[u8], mut bit: u64, n: u32) -> u64 { let mut v = 0u64; for _ in 0..n { v = v * 2 + bit_at(b, bit); bit += 1; } v }   // ビット位置 bit から n ビットを数として読む
fn write_bits(b: &mut [u8], mut bit: u64, n: u32, v: u64) {   // ビット位置 bit に n ビットの数 v を書く
    for k in (0..n).rev() {
        let one = (v >> k) & 1;
        let i = (bit >> 3) as usize;
        let m = 1u8 << (7 - (bit & 7));
        if i < b.len() { b[i] = if one != 0 { b[i] | m } else { b[i] & !m }; }
        bit += 1;
    }
}
fn half_to_num(h: u32) -> f64 {   // 16 ビット浮動小数を数にする
    let (e, m) = ((h >> 10) & 31, (h & 1023) as f64);
    let sg = if h & 32768 != 0 { -1.0 } else { 1.0 };
    if e == 0 { return sg * m * 2f64.powi(-24); }
    if e == 31 { return if m != 0.0 { f64::NAN } else { sg * f64::INFINITY }; }
    sg * (1.0 + m / 1024.0) * 2f64.powi(e as i32 - 15)
}
fn fp24_to_num(v: u32) -> f64 {   // 24 ビット浮動小数を数にする
    let (e, m) = ((v >> 16) & 127, (v & 65535) as f64);
    let sg = if v & 0x800000 != 0 { -1.0 } else { 1.0 };
    if e == 0 { return sg * m * 2f64.powi(-62 - 16); }
    if e == 127 { return if m != 0.0 { f64::NAN } else { sg * f64::INFINITY }; }
    sg * (1.0 + m / 65536.0) * 2f64.powi(e as i32 - 63)
}
/// numReader: i 番目のサンプルのそのままの値 (配列の外は 0)
fn num_at(b: &[u8], bps: u32, sfmt: u32, le: bool, i: u64) -> f64 {
    let n = b.len() as u64;
    let g = |p: u64, k: usize| -> [u8; 8] { let mut a = [0u8; 8]; let p = p as usize; a[..k].copy_from_slice(&b[p..p + k]); a };
    match bps {
        8 => { if i < n { if sfmt == 2 { b[i as usize] as i8 as f64 } else { b[i as usize] as f64 } } else { 0.0 } }
        16 => {
            if i * 2 + 2 > n { return 0.0; }
            let a = g(i * 2, 2);
            let u = if le { u16::from_le_bytes([a[0], a[1]]) } else { u16::from_be_bytes([a[0], a[1]]) };
            if sfmt == 3 { half_to_num(u as u32) } else if sfmt == 2 { u as i16 as f64 } else { u as f64 }
        }
        32 => {
            if i * 4 + 4 > n { return 0.0; }
            let a = g(i * 4, 4);
            let q = [a[0], a[1], a[2], a[3]];
            let u = if le { u32::from_le_bytes(q) } else { u32::from_be_bytes(q) };
            if sfmt == 3 { f32::from_bits(u) as f64 } else if sfmt == 2 { u as i32 as f64 } else { u as f64 }
        }
        64 => {
            if i * 8 + 8 > n { return 0.0; }
            let a = g(i * 8, 8);
            let u = if le { u64::from_le_bytes(a) } else { u64::from_be_bytes(a) };
            if sfmt == 3 { f64::from_bits(u) } else if sfmt == 2 { u as i64 as f64 } else { u as f64 }
        }
        24 => {
            let p = i * 3;
            if p + 3 > n { return 0.0; }
            let p = p as usize;
            let v = if le { b[p] as u32 | (b[p + 1] as u32) << 8 | (b[p + 2] as u32) << 16 } else { (b[p] as u32) << 16 | (b[p + 1] as u32) << 8 | b[p + 2] as u32 };
            if sfmt == 3 { fp24_to_num(v) } else if sfmt == 2 { ((v << 8) as i32 >> 8) as f64 } else { v as f64 }
        }
        _ => {
            let v = read_bits(b, i * bps as u64, bps) & if bps >= 32 { 0xffff_ffff } else { (1u64 << bps) - 1 };
            if sfmt == 2 && v >= 1u64 << (bps - 1) { v as f64 - 2f64.powi(bps as i32) } else { v as f64 }
        }
    }
}
/// sampleReader (広げない値): 0〜255 (配列の外は 0)
#[inline]
fn sample_at(b: &[u8], bps: u32, le: bool, i: u64) -> f64 {
    let n = b.len() as u64;
    match bps {
        8 => if i < n { b[i as usize] as f64 } else { 0.0 },
        16 => { let p = if le { i * 2 + 1 } else { i * 2 }; if p < n { b[p as usize] as f64 } else { 0.0 } }
        1 => (bit_at(b, i) * 255) as f64,
        2 => { let q = if (i >> 2) < n { (b[(i >> 2) as usize] >> (6 - 2 * (i & 3))) & 3 } else { 0 }; (q as u32 * 255 / 3) as f64 }
        4 => { let q = if (i >> 1) < n { (b[(i >> 1) as usize] >> (4 - 4 * (i & 1))) & 15 } else { 0 }; (q as u32 * 255 / 15) as f64 }
        _ => 0.0,
    }
}

// ---- 差分 -----------------------------------------------------------------------------------------
fn float_predictor(b: &[u8], width: usize, spp: usize, bps: u32, lsb: bool) -> Vec<u8> {   // 小数の差分 (Predictor 3) を戻す (1 行ごとに、バイトの位ごとの並びを足して元の数の並びに)
    let nb = (bps / 8) as usize;
    let wc = width * spp;
    let row = wc * nb;
    let mut out = vec![0u8; b.len()];
    if row == 0 { return out; }
    let mut tmp = vec![0u8; row];
    let mut y = 0;
    while (y + 1) * row <= b.len() {
        let base = y * row;
        tmp.copy_from_slice(&b[base..base + row]);
        for i in spp..row { tmp[i] = tmp[i].wrapping_add(tmp[i - spp]); }
        for k in 0..wc { for j in 0..nb { out[base + k * nb + j] = tmp[(if lsb { nb - 1 - j } else { j }) * wc + k]; } }
        y += 1;
    }
    out
}
fn float_roughness(b: &[u8], bps: u32, strict: bool) -> f64 {   // 浮動小数の画素 (bps ビット) の先頭 512 個の隣どうしの差の平均から「粗さ」を求める (strict なら不正な値で打ち切る)
    let nb = (bps / 8) as usize;
    let n = 512.min(b.len() / nb);
    let (mut prev, mut sum, mut cnt, mut prev_bad, mut seen) = (0f64, 0f64, 0usize, false, false);
    for i in 0..n {
        let v = if nb == 8 { let mut a = [0u8; 8]; a.copy_from_slice(&b[i * 8..i * 8 + 8]); f64::from_be_bytes(a) }
            else { f32::from_be_bytes([b[i * 4], b[i * 4 + 1], b[i * 4 + 2], b[i * 4 + 3]]) as f64 };
        if v.is_nan() || !v.is_finite() || v.abs() == 3.4028234663852886e38 { continue; }
        let bad = v.abs() >= 1e30 || (v != 0.0 && v.abs() < 1e-30);
        if seen { sum += if bad || prev_bad { 1.0 } else { (v - prev).abs() / (v.abs() + prev.abs() + 1e-30) }; cnt += 1; }
        prev = v; prev_bad = bad; seen = true;
    }
    if strict && (cnt as f64) < n as f64 / 4.0 { return 1.0; }
    if cnt > 0 { sum / cnt as f64 } else { 0.0 }
}
fn predictor_odd(b: &mut [u8], width: usize, spp: usize, bps: u32, le: bool) {   // predictor (差分) を、8 ビットの倍数でないビット数 (bps) の画素に対して行ごとに戻す
    let row_samples = width * spp;
    let row_bytes = (row_samples as u64 * bps as u64).div_ceil(8) as usize;
    if row_bytes == 0 { return; }
    let modv = 1u64 << bps;
    let mut vals = vec![0u64; row_samples];
    let mut y = 0;
    while (y + 1) * row_bytes <= b.len() {
        let base = y * row_bytes;
        for i in 0..row_samples {
            vals[i] = if bps == 24 { num_at(b, 24, 1, le, (base / 3 + i) as u64) as u64 } else { read_bits(b, base as u64 * 8 + (i as u64) * bps as u64, bps) };
            if i >= spp { vals[i] = (vals[i] + vals[i - spp]) % modv; }
        }
        for (j, &v) in vals.iter().enumerate() {
            if bps == 24 {
                let p = base + j * 3;
                if le { b[p] = v as u8; b[p + 1] = (v >> 8) as u8; b[p + 2] = (v >> 16) as u8; } else { b[p] = (v >> 16) as u8; b[p + 1] = (v >> 8) as u8; b[p + 2] = v as u8; }
            } else { write_bits(b, base as u64 * 8 + (j as u64) * bps as u64, bps, v); }
        }
        y += 1;
    }
}
fn unpack_odd(b: &[u8], row_samples: usize, rows: usize, bps: u32, sfmt: u32) -> Vec<f64> {   // 8 ビットの倍数でないビット数 (bps) の画素を行ごとに取り出し、符号つき・浮動小数などの形式 sfmt に従って数にする
    let mut out = vec![0f64; row_samples * rows];
    let row_bits = (row_samples as u64 * bps as u64).div_ceil(8) * 8;
    let (half, full) = (1u64 << (bps - 1), 2f64.powi(bps as i32));
    for y in 0..rows {
        if y as u64 * row_bits + row_samples as u64 * bps as u64 > b.len() as u64 * 8 { break; }
        for x in 0..row_samples {
            let v = read_bits(b, y as u64 * row_bits + x as u64 * bps as u64, bps);
            out[y * row_samples + x] = if sfmt == 2 && v >= half { v as f64 - full } else { v as f64 };
        }
    }
    out
}

// ---- YCbCr ----------------------------------------------------------------------------------------
/// yccConverter の係数。JS が Number() にして渡す (cond は rw !== rb、lg_t は lg が真か)
#[derive(Clone, Copy)]
struct Ycc { lr: f64, lg: f64, lb: f64, lg_t: bool, rb: [f64; 6], cond: [bool; 3] }
impl Ycc {
    fn from(p: &[f64]) -> Ycc { Ycc { lr: p[0], lg: p[1], lb: p[2], lg_t: p[3] != 0.0, rb: [p[4], p[5], p[6], p[7], p[8], p[9]], cond: [p[10] != 0.0, p[11] != 0.0, p[12] != 0.0] } }   // 引数の並びから YCbCr の変換の係数を作る
    #[inline]
    fn rgb(&self, yv: f64, cbv: f64, crv: f64) -> [u8; 3] {   // Y・Cb・Cr から RGB の 3 バイトにする
        let code = |c: f64, k: usize, cr: f64| if self.cond[k] { (c - self.rb[2 * k]) * cr / (self.rb[2 * k + 1] - self.rb[2 * k]) } else { 0.0 };
        let y = code(yv, 0, 255.0);
        let cb = code(cbv, 1, 127.0);
        let cr = code(crv, 2, 127.0);
        let r = y + cr * (2.0 - 2.0 * self.lr);
        let b = y + cb * (2.0 - 2.0 * self.lb);
        let g = if self.lg_t { (y - self.lb * b - self.lr * r) / self.lg } else { y };
        let cl = |v: f64| { let v = js_round(v); if v < 0.0 { 0.0 } else if v > 255.0 { 255.0 } else { v } };
        [to_u8(cl(r)), to_u8(cl(g)), to_u8(cl(b))]
    }
}

// ---- 1 ブロック -----------------------------------------------------------------------------------
// p (f64 の並び) の欄
const P_COMP: usize = 0; const P_FILL: usize = 1; const P_BW: usize = 2; const P_BH: usize = 3; const P_CPP: usize = 4; const P_BPS: usize = 5;
const P_SFMT: usize = 6; const P_LE: usize = 7; const P_PRED: usize = 8; const P_EXPECTED: usize = 9; const P_GUARD: usize = 10; const P_RED: usize = 11;
const P_WIDTH: usize = 12; const P_HEIGHT: usize = 13; const P_GX0: usize = 14; const P_GY0: usize = 15; const P_FLAGS: usize = 16; const P_PL: usize = 17;
const P_PLANAR: usize = 18; const P_T4: usize = 19; const P_YH: usize = 20; const P_YV: usize = 21; const P_ALIGN: usize = 22; const P_YCC: usize = 23;   // P_YCC から 13 個
const F_WIDE: u32 = 1; const F_RAW: u32 = 2; const F_PIDX: u32 = 4; const F_YCC: u32 = 8; const F_ODD: u32 = 16; const F_CHROMA: u32 = 32;
const F_COMPLEX: u32 = 64;   // 【追加 0.12651】複素数。P_T4 に「全体のビット数 × 10 + SampleFormat」

/// ブロックの受け持つ返す絵の長方形 (間引いた後の画素): (ox0, nx, oy0, ny)
fn rect(gx0: usize, gy0: usize, bw: usize, bh: usize, width: usize, height: usize, red: usize) -> (usize, usize, usize, usize) {
    let gx1 = width.min(gx0 + bw);
    let gy1 = height.min(gy0 + bh);
    let ox0 = gx0.div_ceil(red); let oy0 = gy0.div_ceil(red);
    let nx = if gx1 > gx0 { gx1.div_ceil(red).saturating_sub(ox0) } else { 0 };
    let ny = if gy1 > gy0 { gy1.div_ceil(red).saturating_sub(oy0) } else { 0 };
    (ox0, nx, oy0, ny)
}

/// 1 つのブロック (ストリップ・タイル) を展開し、受け持つ長方形の値を返す。
/// 結果: 値 (nx × ny × cpp 個。flags の 2 (浮動小数点をそのまま) なら f32、ほかは u8) の後に、flags の 4 (パレット) なら色の番号 (u16、nx × ny 個)。
/// CCITT は 1 欄 (cpp = 1) で、白 0・黒 255 (パレットの番号は 0・1)。flags の 32 (面順次の YCbCr の Cb・Cr) は展開したデータをそのまま返す。
/// w は広げる値の欄ごとの (下, 上, 下 < 上 か) の 3 つずつ。返すのは 0。【変更 0.12361】JBIG・JBIG2 が読めないときだけ 1 (結果は理由の文)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tiff_block(data: *const u8, len: usize, p: *const f64, w: *const f64, nw: usize) -> u32 { unsafe {
    let p = std::slice::from_raw_parts(p, P_YCC + 13);
    let wp = if nw > 0 { std::slice::from_raw_parts(w, nw) } else { &[] };
    let raw0 = bytes(data, len);
    let g = |k: usize| p[k];
    let (comp, bw, bh, cpp, bps, sfmt) = (g(P_COMP) as u32, g(P_BW) as usize, g(P_BH) as usize, g(P_CPP) as usize, g(P_BPS) as u32, g(P_SFMT) as u32);
    let le = g(P_LE) != 0.0;
    let pred = g(P_PRED) as u32;
    let expected = g(P_EXPECTED) as usize;
    let red = (g(P_RED) as usize).max(1);
    let (width, height, gx0, gy0) = (g(P_WIDTH) as usize, g(P_HEIGHT) as usize, g(P_GX0) as usize, g(P_GY0) as usize);
    let flags = g(P_FLAGS) as u32;
    let (pl, planar) = (g(P_PL) as usize, g(P_PLANAR) != 0.0);
    let rev: Vec<u8>;
    let raw: &[u8] = if g(P_FILL) != 0.0 { rev = raw0.iter().map(|&b| REV[b as usize]).collect(); &rev } else { raw0 };
    let (ox0, nx, oy0, ny) = rect(gx0, gy0, bw, bh, width, height, red);
    let pidx_on = flags & F_PIDX != 0;

    // --- CCITT: 行ごとの変化点から ---
    // 【追加 0.12651】32771 (CCITTRLEW) は 2 と同じ符号で、行の終わりを 16 ビットに揃える
    let (comp, rlew) = if comp == 32771 { (2, true) } else { (comp, false) };
    if comp == 2 || comp == 3 || comp == 4 {
        let (rows, n) = ccitt_rows(raw, bw as i32, bh as i32, comp as i32, g(P_T4) as i32, if rlew { 2 } else { g(P_ALIGN) as i32 });
        let mut vals = vec![0u8; nx * ny];
        let mut idx = vec![0u16; if pidx_on { nx * ny } else { 0 }];
        let cx_end = bw.min(width.saturating_sub(gx0));
        let mut row = vec![0u8; bw];
        let mut q = 0usize;
        for yy in 0..bh {
            let changes: Option<&[i32]> = if (yy as i32) < n { let c = rows[q] as usize; let s = &rows[q + 1..q + 1 + c]; q += 1 + c; Some(s) } else { None };
            let gy = gy0 + yy;
            if gy >= height || cx_end == 0 { continue; }
            if red > 1 && gy % red != 0 { continue; }
            let ly = gy / red - oy0;
            // 変化点が後戻りしない行 (ふつう) は、白黒の区間ごとに長方形の行へ直に書く (0.6930 の ccittToSamples の速い道と同じ)
            if changes.is_none_or(|ch| ch.windows(2).all(|w| w[1] >= w[0])) {
                let ch = changes.unwrap_or(&[]);
                let (mut color, mut pos, mut ci) = (0u8, 0usize, 0usize);
                loop {
                    let end = if ci < ch.len() { (ch[ci].max(0) as usize).min(cx_end) } else { cx_end };
                    if end > pos && color != 0 {
                        if red == 1 {
                            let b = ly * nx;
                            vals[b + pos..b + end].fill(255);
                            if pidx_on { idx[b + pos..b + end].fill(1); }
                        } else {
                            let mut xr = pos + (red - (gx0 + pos) % red) % red;
                            while xr < end { let li = ly * nx + ((gx0 + xr) / red - ox0); vals[li] = 255; if pidx_on { idx[li] = 1; } xr += red; }
                        }
                    }
                    pos = pos.max(end);
                    if pos >= cx_end || ci >= ch.len() { break; }
                    ci += 1; color ^= 1;
                }
                continue;
            }
            row.fill(0);
            if let Some(ch) = changes {   // fillRow (負の位置・幅の外は書かない)
                let (mut color, mut pos) = (0, 0i64);
                let wd = bw as i64;
                let mut i = 0;
                while i < ch.len() && pos < wd {
                    let end = (ch[i] as i64).min(wd);
                    if color != 0 { let mut x = pos.max(0); while x < end { row[x as usize] = 1; x += 1; } }
                    pos = end;
                    color ^= 1;
                    i += 1;
                }
                if color != 0 { let mut x = pos.max(0); while x < wd { row[x as usize] = 1; x += 1; } }
            }
            for xb in 0..cx_end {
                let gx = gx0 + xb;
                if red > 1 && gx % red != 0 { continue; }
                let li = ly * nx + (gx / red - ox0);
                vals[li] = if row[xb] != 0 { 255 } else { 0 };
                if pidx_on { idx[li] = row[xb] as u16; }
            }
        }
        if pidx_on { for v in idx { vals.extend_from_slice(&v.to_le_bytes()); } }
        set_result(vals);
        return 0;
    }

    // --- 展開 ---
    let mut d: Vec<u8> = match comp {
        5 => lzw_vec(raw, expected, if raw.len() > 1 && raw[0] == 0 && (raw[1] & 1) == 1 { 1 } else { 0 }, g(P_GUARD) as u32),
        32773 => packbits_vec(raw, expected),
        32809 => thunder(raw, bw, bh),
        32766 => next2(raw, bw, bh),
        c if is_jbig(c) => match jbig::block(c, raw, bw, bh, cpp * bps as usize) { Ok(v) => v, Err(e) => { set_result(e.as_bytes().to_vec()); return 1; } },   // 【追加 0.12361】
        // 【追加 0.12651】ZSTD・LZMA・PixarLog・SGILog・LERC。読めないブロックは理由の文を返す
        50000 | 34926 | 34925 | 32909 | 34676 | 34677 | 34887 => {
            // 複素数は元の形式の大きさで展開する
            let (bps0, sfmt0) = if flags & F_COMPLEX != 0 { (g(P_T4) as u32 / 10, g(P_T4) as u32 % 10) } else { (bps, sfmt) };
            let v = match comp {
                34925 => tiff_codec::lzma(raw, expected),
                32909 => tiff_codec::pixarlog(raw, bw, bh, cpp, bps, sfmt, le),
                34676 | 34677 => tiff_codec::sgilog(raw, bw, bh, comp, g(P_T4) as u32 == 32844),
                34887 => tiff_lerc::block(raw, g(P_T4) as u32, bw, bh, cpp, bps0, sfmt0),
                _ => tiff_codec::zstd(raw, expected),
            };
            match v { Ok(v) => v, Err(e) => { set_result(e.as_bytes().to_vec()); return 1; } }
        }
        _ => raw.to_vec(),   // 1 (無圧縮) と、JS が展開した Deflate
    };
    if flags & F_CHROMA != 0 { set_result(d); return 0; }

    // 【追加 0.12651】これらの展開の結果は、ファイルの並びによらずリトルエンディアン
    let le = le || matches!(comp, 32909 | 34676 | 34677 | 34887);
    // 【追加 0.12651】複素数は大きさ (float32) にしてから、浮動小数点の画素として扱う
    let le = if flags & F_COMPLEX != 0 {
        let c = g(P_T4) as u32;
        d = match tiff_codec::magnitude(&d, c / 10, c % 10, le) { Ok(v) => v, Err(e) => { set_result(e.as_bytes().to_vec()); return 1; } };
        true
    } else { le };

    // --- YCbCr (組ごと) ---
    if flags & F_YCC != 0 {
        let ycc = Ycc::from(&p[P_YCC..P_YCC + 13]);
        let (yh, yv) = (g(P_YH) as usize, g(P_YV) as usize);
        let unit = yh * yv + 2;
        let (ux_n, uy_n) = (bw.div_ceil(yh), bh.div_ceil(yv));
        let mut vals = vec![0u8; nx * ny * cpp];
        for uy in 0..uy_n {
            for ux in 0..ux_n {
                let up = (uy * ux_n + ux) * unit;
                if up + unit > d.len() { break; }
                let (cb, cr) = (d[up + yh * yv] as f64, d[up + yh * yv + 1] as f64);
                for iy in 0..yv { for ix in 0..yh {
                    let (gyy, gxx) = (gy0 + uy * yv + iy, gx0 + ux * yh + ix);
                    if uy * yv + iy >= bh || ux * yh + ix >= bw || gyy >= height || gxx >= width { continue; }
                    if red > 1 && (gxx % red != 0 || gyy % red != 0) { continue; }
                    let li = ((gyy / red - oy0) * nx + (gxx / red - ox0)) * cpp;
                    let c = ycc.rgb(d[up + iy * yh + ix] as f64, cb, cr);
                    vals[li] = c[0]; vals[li + 1] = c[1]; vals[li + 2] = c[2];
                } }
            }
        }
        set_result(vals);
        return 0;
    }

    // --- 差分 ---
    let mut data_le = le;
    if pred == 3 {
        let mut fp = float_predictor(&d, bw, cpp, bps, false);
        if bps == 32 || bps == 64 {
            let rp = float_roughness(&fp, bps, false);
            if rp > 0.5 { let fq = float_predictor(&d, bw, cpp, bps, true); if float_roughness(&fq, bps, true) < rp - 0.2 { fp = fq; } }
        }
        d = fp; data_le = false;
    } else if pred == 2 && !(bps == 8 || bps == 16 || bps == 32 || bps == 64) { predictor_odd(&mut d, bw, cpp, bps, le); }
    else if pred == 2 { predictor2_slice(&mut d, bw, cpp, bps, if le { 1 } else { 0 }); }

    // --- 値を読んで長方形に置く ---
    let odd = if flags & F_ODD != 0 { Some(unpack_odd(&d, bw * cpp, bh, bps, sfmt)) } else { None };
    let wide = flags & F_WIDE != 0;
    let raw_out = flags & F_RAW != 0;
    let row_bytes = (bw as u64 * cpp as u64 * bps as u64).div_ceil(8);
    let raw_at = |si: u64| -> f64 { match &odd { Some(o) => if (si as usize) < o.len() && si < usize::MAX as u64 { o[si as usize] } else { 0.0 }, None => num_at(&d, bps, sfmt, data_le, si) } };
    let wide_at = |si: u64, ch: usize| -> f64 {   // wideFrom
        let v = raw_at(si);
        if raw_out { return v; }
        let k = if 3 * ch + 2 < wp.len() { ch } else { 0 };
        let (a, b, gt) = (wp[3 * k], wp[3 * k + 1], wp[3 * k + 2] != 0.0);
        if v.is_nan() { return 0.0; }
        let t = if gt { (v - a) / (b - a) } else { 0.0 };
        if t <= 0.0 { 0.0 } else if t >= 1.0 { 255.0 } else { js_round(t * 255.0) }
    };
    let n_out = nx * ny * cpp;
    let mut v8: Vec<u8> = if raw_out { Vec::new() } else { vec![0u8; n_out] };
    let mut vf: Vec<f32> = if raw_out { vec![0f32; n_out] } else { Vec::new() };
    let mut idx = vec![0u16; if pidx_on { nx * ny } else { 0 }];
    let fast8 = odd.is_none() && !wide && bps == 8 && !raw_out && !pidx_on;
    // 【追加 0.12461】1・2・4 ビットは 1 バイト分の値の表で、16 ビットは上位のバイトの写しで、行ごとに置く (1 画素ずつ小数を通すより速い。結果は sample_at と同じ)
    let quick = odd.is_none() && !wide && !raw_out && !pidx_on && red == 1 && matches!(bps, 1 | 2 | 4 | 16);
    let per = if bps < 8 { 8 / bps as usize } else { 1 };
    let table: Vec<[u8; 8]> = if quick && bps < 8 { let m = (1u32 << bps) - 1; (0..256u32).map(|b| std::array::from_fn(|i| if i < per { ((b >> (8 - bps * (i as u32 + 1)) & m) * 255 / m) as u8 } else { 0 })).collect() } else { vec![] };
    for y2 in 0..bh {
        let gy = gy0 + y2;
        if gy >= height { break; }
        if red > 1 && gy % red != 0 { continue; }
        let row_start: u64 = if odd.is_some() { (y2 * bw * cpp) as u64 } else { (y2 as u64 * row_bytes * 8) / bps as u64 };
        let ly = gy / red - oy0;
        if fast8 && red == 1 {   // 8 ビットの値は写すだけ (足りない所は 0 のまま)
            let cnt = nx * cpp;
            let s = row_start as usize;
            let e = d.len().min(s + cnt);
            if s < e { v8[ly * cnt..ly * cnt + (e - s)].copy_from_slice(&d[s..e]); }
            continue;
        }
        if quick {
            let cnt = nx * cpp;
            let line = d.get(y2 * row_bytes as usize..).unwrap_or(&[]);
            let out = &mut v8[ly * cnt..(ly + 1) * cnt];
            if bps == 16 { for (o, b) in out.iter_mut().zip(line.iter().skip(le as usize).step_by(2)) { *o = *b; } }
            else { for (o, &b) in out.chunks_mut(per).zip(line) { let n = o.len(); o.copy_from_slice(&table[b as usize][..n]); } }
            continue;
        }
        if fast8 {   // 間引くとき: 残す画素の cpp バイトずつ
            let mut x2 = (red - gx0 % red) % red;
            while x2 < bw && gx0 + x2 < width {
                let lp = (ly * nx + ((gx0 + x2) / red - ox0)) * cpp;
                let s = row_start as usize + x2 * cpp;
                for c in 0..cpp { if s + c < d.len() { v8[lp + c] = d[s + c]; } }
                x2 += red;
            }
            continue;
        }
        for x2 in 0..bw {
            let gx = gx0 + x2;
            if gx >= width { break; }
            if red > 1 && gx % red != 0 { continue; }
            let lp = ly * nx + (gx / red - ox0);
            for c in 0..cpp {
                let si = row_start + (x2 * cpp + c) as u64;
                let dst = if planar { pl } else { c };
                if pidx_on && dst == 0 { idx[lp] = js_u16(raw_at(si)); }
                else if raw_out { vf[lp * cpp + c] = wide_at(si, dst) as f32; }
                else { v8[lp * cpp + c] = js_u8(if wide { wide_at(si, dst) } else { sample_at(&d, bps, le, si) }); }
            }
        }
    }
    let mut out = if raw_out { let mut o = Vec::with_capacity(n_out * 4 + idx.len() * 2); for f in vf { o.extend_from_slice(&f.to_le_bytes()); } o } else { v8 };
    for v in idx { out.extend_from_slice(&v.to_le_bytes()); }
    set_result(out);
    0
}}

// ---- ページの後の処理 (画素の範囲ごとに呼ばれる) ---------------------------------------------------
/// 浮動小数点の値の最小・最大 (NaN・無限大・NoData を除く)。結果は f64 の 2 つ (見つからなければ +∞, −∞)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tiff_float_range(data: *const f32, n: usize, nodata: f64) -> u32 { unsafe {
    let s = if n == 0 { &[][..] } else { std::slice::from_raw_parts(data, n) };
    let (mut lo, mut hi) = (f64::INFINITY, f64::NEG_INFINITY);
    for &f in s { let v = f as f64; if !v.is_nan() && v.is_finite() && v != nodata { if v < lo { lo = v; } if v > hi { hi = v; } } }
    let mut o = Vec::with_capacity(16);
    o.extend_from_slice(&lo.to_le_bytes()); o.extend_from_slice(&hi.to_le_bytes());
    set_result(o);
    0
}}
/// 浮動小数点の値を最小・最大で 0〜255 にする (floatToSamples の後半)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tiff_float_map(data: *const f32, n: usize, nodata: f64, fmin: f64, fspan: f64) -> u32 { unsafe {
    let s = if n == 0 { &[][..] } else { std::slice::from_raw_parts(data, n) };
    let out: Vec<u8> = s.iter().map(|&f| {
        let v = f as f64;
        if v.is_nan() || !v.is_finite() || v == nodata { return 0; }
        let t = (v - fmin) / fspan;
        if t <= 0.0 { 0 } else if t >= 1.0 { 255 } else { to_u8(js_round(t * 255.0)) }
    }).collect();
    set_result(out);
    0
}}
/// パレット: 色の番号 (u16) を色の表 pal (ColorMap。R・G・B の順に m ÷ 3 個ずつ、16 ビットの値) で引く。pa は透明度の欄 (無ければ負)。
/// 番号が表の外なら最後の色、表の長さが 3 の倍数でなく位置が整数にならないとき (前の JS では undefined) は 0
/// 【変更 0.11971】番号ごとの表 (R・G・B 各 65536 個) もここで作る (0.11951 までは JS の paletteToRgba)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tiff_palette(idx: *const u16, samples: *const u8, n: usize, spp: usize, pa: i32, pal: *const f64, m: usize) -> u32 { unsafe {
    let ix = if n == 0 { &[][..] } else { std::slice::from_raw_parts(idx, n) };
    let s = bytes(samples, n * spp);
    let pal = if m == 0 { &[][..] } else { std::slice::from_raw_parts(pal, m) };
    let entries = m as f64 / 3.0;
    let at = |i: f64| if i >= 0.0 && i.fract() == 0.0 { pal.get(i as usize).map_or(0, |&v| (to_i32(v) >> 8) as u8) } else { 0 };
    let mut l = vec![0u8; 3 * 65536];
    for i in 0..65536 {
        let q = if i as f64 >= entries { entries - 1.0 } else { i as f64 };
        l[i] = at(q); l[65536 + i] = at(entries + q); l[131072 + i] = at(2.0 * entries + q);
    }
    let mut out = vec![0u8; n * 4];
    for i in 0..n {
        let k = ix[i] as usize;
        out[i * 4] = l[k]; out[i * 4 + 1] = l[65536 + k]; out[i * 4 + 2] = l[131072 + k];
        out[i * 4 + 3] = if pa >= 0 { s[i * spp + pa as usize] } else { 255 };
    }
    set_result(out);
    0
}}
/// インク (CMYK など)。inks は版の数、ca は透明度の欄 (無ければ負)。dr (m 個) は DotRange (0% と 100% の網点に当たる値の組。無ければ 0 と 2^bps − 1)
/// 【変更 0.11971】欄ごとの標本 (0〜255) → インクの量の表もここで作る (0.11951 までは JS の inkToRgba)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tiff_ink(samples: *const u8, n: usize, spp: usize, inks: f64, ca: i32, dr: *const f64, m: usize, bps: i32) -> u32 { unsafe {
    let s = bytes(samples, n * spp);
    let dr = if m == 0 { &[][..] } else { std::slice::from_raw_parts(dr, m) };
    let full = 2f64.powi(bps) - 1.0;   // DotRange はファイルの値の幅。ここの標本は 0〜255 にそろえてあるので、同じ割合にする
    let mut t = [0f64; 4 * 256];
    for k in 0..4 {
        let dot = |q: usize, none: f64| (if m as f64 >= 2.0 * inks { dr.get(2 * k + q).copied().unwrap_or(f64::NAN) } else if m >= 2 { dr[q] } else { none }) * 255.0 / full;
        let (lo, hi) = (dot(0, 0.0), dot(1, full));
        for v in 0..256 {
            let x = v as f64;
            let y = if hi > lo { (x - lo) / (hi - lo) * 255.0 } else { x };
            t[k * 256 + v] = if y < 0.0 { 0.0 } else if y > 255.0 { 255.0 } else { y };
        }
    }
    let mut out = vec![0u8; n * 4];
    for i in 0..n {
        let p = i * spp;
        let a = if ca >= 0 { s[p + ca as usize] } else { 255 };
        let o = i * 4;
        if inks < 4.0 {
            let g = to_u8(js_round(255.0 - t[s[p] as usize]));
            out[o] = g; out[o + 1] = g; out[o + 2] = g; out[o + 3] = a;
            continue;
        }
        let (c, m, y, k) = (t[s[p] as usize], t[256 + s[p + 1] as usize], t[512 + s[p + 2] as usize], 255.0 - t[768 + s[p + 3] as usize]);
        out[o] = to_u8(js_round((255.0 - c) * k / 255.0));
        out[o + 1] = to_u8(js_round((255.0 - m) * k / 255.0));
        out[o + 2] = to_u8(js_round((255.0 - y) * k / 255.0));
        out[o + 3] = a;
    }
    set_result(out);
    0
}}
/// CIELab (icc = 0)・ICCLab (icc = 1) を sRGB にする。alpha = 1 なら 4 番目の標本を透明度に
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tiff_lab(samples: *const u8, n: usize, spp: usize, icc: u32, alpha: u32) -> u32 { unsafe {
    let s = bytes(samples, n * spp);
    let mut out = vec![0u8; n * 4];
    for i in 0..n {
        let p = i * spp;
        let lv = s[p] as f64 * 100.0 / 255.0;
        let (a8, b8) = if spp >= 3 { (s[p + 1], s[p + 2]) } else { (0, 0) };
        let av = if spp >= 3 { if icc != 0 { a8 as f64 - 128.0 } else { a8 as i8 as f64 } } else { 0.0 };
        let bv = if spp >= 3 { if icc != 0 { b8 as f64 - 128.0 } else { b8 as i8 as f64 } } else { 0.0 };
        let c = lab_to_rgb(lv, av, bv);
        let o = i * 4;
        out[o] = c[0]; out[o + 1] = c[1]; out[o + 2] = c[2];
        out[o + 3] = if alpha != 0 { s[p + 3] } else { 255 };
    }
    set_result(out);
    0
}}
fn lab_to_rgb(l: f64, a: f64, b: f64) -> [u8; 3] {   // CIE L*a*b* を sRGB の 3 バイトにする
    let fy = (l + 16.0) / 116.0;
    let fx = fy + a / 500.0;
    let fz = fy - b / 200.0;
    let e = 6.0 / 29.0;
    let f = |t: f64| if t > e { t * t * t } else { 3.0 * e * e * (t - 4.0 / 29.0) };
    let (x, y, z) = (0.96422 * f(fx), f(fy), 0.82521 * f(fz));
    let lin = [3.1338561 * x - 1.6168667 * y - 0.4906146 * z, -0.9787684 * x + 1.9161415 * y + 0.0334540 * z, 0.0719453 * x - 0.2289914 * y + 1.4052427 * z];
    let mut o = [0u8; 3];
    for k in 0..3 {
        let mut v = lin[k];
        v = if v <= 0.0031308 { 12.92 * v } else { 1.055 * v.powf(1.0 / 2.4) - 0.055 };
        v = js_round(v * 255.0);
        o[k] = to_u8(if v < 0.0 { 0.0 } else if v > 255.0 { 255.0 } else { v });
    }
    o
}
/// 面順次の YCbCr: 行 rows 本の標本 (Y が 1 欄目) に、間引いた Cb・Cr (この行に当たる面の行、cw 個ずつ) を合わせて RGB にする。
/// y0 は 1 行目の番号 (面の行を引くため)、c0 は cb・cr の 1 行目の面の行の番号。結果は書き換えた標本
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tiff_ycc_merge(samples: *const u8, w: usize, rows: usize, spp: usize, cb: *const u8, cr: *const u8, clen: usize, cw: usize, y0: usize, c0: usize, prm: *const f64) -> u32 { unsafe {
    let mut s = bytes(samples, w * rows * spp).to_vec();
    let (cbs, crs) = (bytes(cb, clen), bytes(cr, clen));
    let p = std::slice::from_raw_parts(prm, 15);
    let ycc = Ycc::from(&p[0..13]);
    let (yh, yv) = (p[13] as usize, p[14] as usize);
    for r in 0..rows {
        let yy = y0 + r;
        for xx in 0..w {
            let o = (r * w + xx) * spp;
            let ci = (yy / yv - c0) * cw + xx / yh;
            let c = ycc.rgb(s[o] as f64, cbs[ci] as f64, crs[ci] as f64);
            s[o] = c[0]; s[o + 1] = c[1]; s[o + 2] = c[2];
        }
    }
    set_result(s);
    0
}}
/// 向き (Orientation 2〜8): 元の絵の行 y0〜y0+rows (幅 w、高さ h の絵) を、行き先の長方形 (orient_rect) の並びにして返す
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tiff_orient(src: *const u32, w: usize, h: usize, y0: usize, rows: usize, o: u32) -> u32 { unsafe {
    let s = if w * rows == 0 { &[][..] } else { std::slice::from_raw_parts(src, w * rows) };
    let (x0r, rw, y0r, _rh) = orient_rect(w, h, y0, rows, o);
    let mut out = vec![0u32; w * rows];
    for r in 0..rows {
        let y = y0 + r;
        for x in 0..w {
            let (xx, yy) = match o {
                2 => (w - 1 - x, y), 3 => (w - 1 - x, h - 1 - y), 4 => (x, h - 1 - y), 5 => (y, x),
                6 => (h - 1 - y, x), 7 => (h - 1 - y, w - 1 - x), _ => (y, w - 1 - x),
            };
            out[(yy - y0r) * rw + (xx - x0r)] = s[r * w + x];
        }
    }
    let mut b = Vec::with_capacity(out.len() * 4);
    for v in out { b.extend_from_slice(&v.to_le_bytes()); }
    set_result(b);
    0
}}
/// 元の行 y0〜y0+rows が行き先で占める長方形 (左, 幅, 上, 高さ)
fn orient_rect(w: usize, h: usize, y0: usize, rows: usize, o: u32) -> (usize, usize, usize, usize) {
    match o {
        2 => (0, w, y0, rows), 3 | 4 => (0, w, h - y0 - rows, rows),
        5 | 8 => (y0, rows, 0, w), _ => (h - y0 - rows, rows, 0, w),   // 6・7
    }
}
/// ThunderScan (4 ビット) を展開する (試験の入口。ページの復号では tiff_block が呼ぶ)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tiff_thunder(data: *const u8, len: usize, w: usize, h: usize) -> u32 { unsafe { set_result(thunder(bytes(data, len), w, h)); 0 }}
/// NeXT (2 ビット) を展開する (試験の入口)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tiff_next(data: *const u8, len: usize, w: usize, h: usize) -> u32 { unsafe { set_result(next2(bytes(data, len), w, h)); 0 }}

/// 【追加 0.10974】JPEG 圧縮の YCbCr (圧縮 6 の色を変えずに読んだブロック) の RGBA を RGB にする (透明度は 255)。
/// 0.10973 までは tiff-decoder.ts の yccConverter (係数は yccParams の 13 個、prm)。結果は書き換えた RGBA
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tiff_ycc_rgba(data: *const u8, len: usize, prm: *const f64) -> u32 { unsafe {
    let mut s = bytes(data, len).to_vec();
    let ycc = Ycc::from(std::slice::from_raw_parts(prm, 13));
    for px in s.as_chunks_mut::<4>().0 {
        let c = ycc.rgb(px[0] as f64, px[1] as f64, px[2] as f64);
        px[0] = c[0]; px[1] = c[1]; px[2] = c[2]; px[3] = 255;
    }
    set_result(s);
    0
}}
/// 【追加 0.10974】面順次の JPEG 圧縮の YCbCr の 1 行: Y (w 個)・その行の Cb・Cr (cw 個)・透明度 (has_a なら w 個) から RGBA の行。
/// alen は透明度の行の長さ (面の外は 0)。small なら Cb・Cr は横 sub 個ごとに 1 つ (0.10973 までは tiff-decoder.ts の面を合わせる繰り返しの yccConverter)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tiff_ycc_row(y: *const u8, cb: *const u8, cr: *const u8, a: *const u8, alen: usize, w: usize, cw: usize, sub: f64, small: u32, has_a: u32, prm: *const f64) -> u32 { unsafe {
    let (ys, cbs, crs) = (bytes(y, w), bytes(cb, cw), bytes(cr, cw));
    let al = if has_a != 0 { bytes(a, alen) } else { &[] };   // 面の外 (透明度の面が間引いた大きさのとき) は undefined → 0
    let ycc = Ycc::from(std::slice::from_raw_parts(prm, 13));
    let mut o = vec![0u8; w * 4];
    for x in 0..w {
        // (x / sub) | 0 (JS の ToInt32)。面の外 (負・長さの外) は undefined と同じく NaN
        let ci = if small != 0 { let q = x as f64 / sub; if q.is_finite() { q.trunc().rem_euclid(4294967296.0) as u64 as u32 as i32 as i64 } else { 0 } } else { x as i64 };
        let at = |s: &[u8]| if ci >= 0 { s.get(ci as usize).map_or(f64::NAN, |&v| v as f64) } else { f64::NAN };
        let c = ycc.rgb(ys[x] as f64, at(cbs), at(crs));
        o[x * 4] = c[0]; o[x * 4 + 1] = c[1]; o[x * 4 + 2] = c[2];
        o[x * 4 + 3] = if has_a != 0 { al.get(x).copied().unwrap_or(0) } else { 255 };
    }
    set_result(o);
    0
}}

// ---- 【追加 0.11971】JPEG・WebP・JPEG XL のブロックを合わせる所と、面ごとに読んだ標本を合わせる所 (tiff-decoder.ts の decodeJpegBlocks・placeBlock、0.11951 まで) ----

/// ブロックの絵 (pw × ph 画素の RGBA) を返す絵の (x0, y0) に置くときの、返す絵 (w × h を red 画素ごとに 1 画素拾ったもの) に入る画素。
/// bytes = 4 なら RGBA、1 なら赤の値だけ。F64 = [返す絵での左, 上, 幅, 高さ]、result = その長方形の値
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tiff_pick(px: *const u8, pw: usize, ph: usize, x0: usize, y0: usize, w: usize, h: usize, red: usize, nb: usize) -> u32 { unsafe {
    let s = bytes(px, pw * ph * 4);
    let (ox, oy) = (x0.div_ceil(red), y0.div_ceil(red));
    let (nx, ny) = ((x0 + pw).min(w).div_ceil(red).saturating_sub(ox), (y0 + ph).min(h).div_ceil(red).saturating_sub(oy));
    let mut out = Vec::with_capacity(nx * ny * nb);
    for r in 0..ny {
        let row = &s[((oy + r) * red - y0) * pw * 4..][..pw * 4];
        for c in 0..nx { let i = ((ox + c) * red - x0) * 4; out.extend_from_slice(&row[i..i + nb]); }
    }
    crate::OUT_F64 = vec![ox as f64, oy as f64, nx as f64, ny as f64];
    set_result(out);
    0
}}
/// 面ごとの値 (n 個ずつ、1 個 size バイト) を画素ごとの並びにする。p は面の位置の並び (spp 個。0 の面は 0 で埋める)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tiff_interleave(p: *const u32, spp: usize, n: usize, size: usize) -> u32 { unsafe {
    let p = std::slice::from_raw_parts(p, spp);
    let mut out = vec![0u8; n * spp * size];
    for (c, &a) in p.iter().enumerate() {
        if a == 0 { continue; }
        let s = bytes(a as *const u8, n * size);
        if size == 1 { for (o, &v) in out[c..].iter_mut().step_by(spp).zip(s) { *o = v; } }
        else { for (o, v) in out.chunks_exact_mut(spp * size).zip(s.chunks_exact(size)) { o[c * size..(c + 1) * size].copy_from_slice(v); } }
    }
    set_result(out);
    0
}}
/// 面ごとの色 (灰色なら g・b に r と同じ位置) と透明度 (無ければ 0 = 255) を RGBA にする。n 画素
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tiff_planes_rgba(r: *const u8, g: *const u8, b: *const u8, a: *const u8, n: usize) -> u32 { unsafe {
    let (r, g, b) = (bytes(r, n), bytes(g, n), bytes(b, n));
    let a = if a.is_null() { None } else { Some(bytes(a, n)) };
    let mut out = Vec::with_capacity(n * 4);
    for i in 0..n { out.extend_from_slice(&[r[i], g[i], b[i], a.map_or(255, |a| a[i])]); }
    set_result(out);
    0
}}
/// RGBA (n 画素) の色を白黒反転する (WhiteIsZero)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tiff_invert(px: *const u8, n: usize) -> u32 { unsafe {
    let mut out = bytes(px, n * 4).to_vec();
    for q in out.as_chunks_mut::<4>().0 { q[0] = 255 - q[0]; q[1] = 255 - q[1]; q[2] = 255 - q[2]; }
    set_result(out);
    0
}}
