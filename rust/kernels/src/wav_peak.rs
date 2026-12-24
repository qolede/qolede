// 【追加 0.11253】WAV の縮小画像の波形 (src/app/shell/thumb-extra.ts の wavPeaks・adpcmPeaks の、見出しの読みと列ごとの高低を拾う所)。
// 0.11252 までの TypeScript は tests/unit/ref/wav-peaks-11253-ts.ts に凍結し、wasm-kernels-11253 が同じ結果かを比べる。
// ファイルを区切って読むのは JS (非同期)。ここは読んだ区切りの中身だけを見る。
use crate::{bytes, OUT_F64};

#[inline]
fn u16le(b: &[u8], o: usize) -> Option<f64> { if o + 2 <= b.len() { Some(u16::from_le_bytes([b[o], b[o + 1]]) as f64) } else { None } }   // 位置 o の 16 ビット整数 (リトルエンディアン、範囲外は None)
#[inline]
fn u32le(b: &[u8], o: usize) -> Option<f64> { if o + 4 <= b.len() { Some(u32::from_le_bytes([b[o], b[o + 1], b[o + 2], b[o + 3]]) as f64) } else { None } }   // 位置 o の 32 ビット整数 (リトルエンディアン、範囲外は None)

/// 見出し (ファイルの頭 64 KB) から PCM・浮動小数の WAV の形を読む。0 = 読めた (F64 = [fmt, 声の数, 標本の速さ, 1 つ分の幅 align, ビット, 1 標本のバイト数,
/// データの始まり, 長さ, 1 列で読む組の数 per, 組の数 frames])、1 = 読めない形 (JS は null)。fsize はファイルの大きさ。cols は列の数
#[no_mangle]
pub unsafe extern "C" fn wav_info(head: *const u8, n: usize, fsize: f64, cols: f64) -> i32 {
    let h = bytes(head, n);
    if h.len() < 12 || &h[0..4] != b"RIFF" || &h[8..12] != b"WAVE" { return 1; }
    let (mut fmt, mut ch, mut rate, mut bits, mut align, mut data_at, mut data_len) = (0f64, 0f64, 0f64, 0f64, 0f64, -1f64, 0f64);
    let mut p = 12usize;
    while p + 8 <= h.len() {
        let id = &h[p..p + 4];
        let len = u32le(h, p + 4).unwrap_or(0.0);
        if id == b"fmt " && p + 24 <= h.len() {
            fmt = u16le(h, p + 8).unwrap_or(0.0); ch = u16le(h, p + 10).unwrap_or(0.0); rate = u32le(h, p + 12).unwrap_or(0.0);
            align = u16le(h, p + 20).unwrap_or(0.0); bits = u16le(h, p + 22).unwrap_or(0.0);
            if fmt == 65534.0 && p + 34 <= h.len() { fmt = u16le(h, p + 32).unwrap_or(0.0); }   // WAVE_FORMAT_EXTENSIBLE: 中の形
        } else if id == b"data" { data_at = (p + 8) as f64; data_len = len.min(fsize - data_at); break; }
        let adv = 8.0 + len + (len as u64 & 1) as f64;
        if p as f64 + adv > h.len() as f64 { break; }
        p += adv as usize;
    }
    let by = (((bits as u32) + 7) >> 3) as f64;   // 入れ物のバイト数 (12 ビットは 2 バイト、20 ビットは 3 バイトに左詰め)
    if data_at < 0.0 || ch == 0.0 || rate == 0.0 || align == 0.0 || !((fmt == 1.0 && by >= 1.0 && by <= 4.0) || (fmt == 3.0 && by == 4.0)) || align < ch * by { return 1; }
    let frames = (data_len / align).floor();
    if !(frames > 0.0) { return 1; }
    let per = (1f64).max(((frames / cols).floor()).min(2048.0));
    OUT_F64 = vec![fmt, ch, rate, align, bits, by, data_at, data_len, per, frames];
    0
}

/// 区切り 1 つ (組ごとに align バイト、先頭の標本から by バイトを見る) の最小・最大。F64 = [最小, 最大] (0 から始める)
#[no_mangle]
pub unsafe extern "C" fn wav_peak(d: *const u8, n: usize, align: usize, by: usize, fmt: i32) {
    let d = bytes(d, n);
    let (mut mn, mut mx) = (0f64, 0f64);
    let mut o = 0usize;
    while o + by <= d.len() {
        let v = if fmt == 3 { f32::from_le_bytes([d[o], d[o + 1], d[o + 2], d[o + 3]]) as f64 }
            else if by == 1 { (d[o] as f64 - 128.0) / 128.0 }
            else if by == 2 { i16::from_le_bytes([d[o], d[o + 1]]) as f64 / 32768.0 }
            else if by == 3 { ((d[o] as i32 | ((d[o + 1] as i32) << 8) | ((d[o + 2] as i8 as i32) << 16)) as f64) / 8388608.0 }
            else { i32::from_le_bytes([d[o], d[o + 1], d[o + 2], d[o + 3]]) as f64 / 2147483648.0 };
        if v < mn { mn = v; } if v > mx { mx = v; }
        if align == 0 { break; }
        o += align;
    }
    OUT_F64 = vec![mn, mx];
}

/// ADPCM を展開した 16 ビットの標本 (s、n 個) の最小・最大 (channels おきに見る)。F64 = [最小, 最大]
#[no_mangle]
pub unsafe extern "C" fn wav_peak_i16(s: *const i16, n: usize, channels: usize) {
    let s: &[i16] = if n == 0 { &[] } else { std::slice::from_raw_parts(s, n) };
    let (mut mn, mut mx) = (0f64, 0f64);
    let mut i = 0usize;
    while i < s.len() { let v = s[i] as f64 / 32768.0; if v < mn { mn = v; } if v > mx { mx = v; } if channels == 0 { break; } i += channels; }
    OUT_F64 = vec![mn, mx];
}
