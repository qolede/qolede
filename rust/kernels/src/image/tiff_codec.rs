// 【追加 0.12651】TIFF の圧縮の展開: ZSTD (50000・34926)・LZMA (34925)・PixarLog (32909)・SGILog (34676・34677) と、
// 複素数の値 (SampleFormat 5・6) の大きさへの直し。LERC (34887) は tiff_lerc.rs。
// PixarLog・SGILog の決まりは libtiff (tif_pixarlog.c・tif_luv.c・uvcode.h。BSD 風の許諾。ATTRIBUTION.md) から写した。
// どれも返すのはリトルエンディアンのバイト列で、長さの上限は呼ぶ側の大きさ
use std::io::Read;

type R = Result<Vec<u8>, &'static str>;

/// ZSTD の 1 フレームを max バイトまで展開する
pub(crate) fn zstd(raw: &[u8], max: usize) -> R {
    let dec = ruzstd::decoding::StreamingDecoder::new(raw).map_err(|_| "ZSTD 圧縮のデータが壊れています")?;
    let mut out = Vec::new();
    // 途中で切れていても、展開できた所までは使う
    if dec.take(max as u64).read_to_end(&mut out).is_err() && out.is_empty() { return Err("ZSTD 圧縮のデータが壊れています"); }
    Ok(out)
}

/// LZMA (xz の器。libtiff の形) を max バイトまで展開する
pub(crate) fn lzma(raw: &[u8], max: usize) -> R {
    let dec = lzma_rust2::XzReader::new(std::io::Cursor::new(raw), false);
    let mut out = Vec::new();
    if dec.take(max as u64).read_to_end(&mut out).is_err() && out.is_empty() { return Err("LZMA 圧縮のデータが壊れています"); }
    Ok(out)
}

/// PixarLog: zlib で展開した 16 ビットの語 (下位 11 ビット) を行ごとに足し合わせ、表で 8・16 ビットの整数か float にする
pub(crate) fn pixarlog(raw: &[u8], bw: usize, bh: usize, cpp: usize, bps: u32, sfmt: u32, le: bool) -> R {
    const ERR: &str = "PixarLog 圧縮のデータが壊れています";
    if !matches!((bps, sfmt), (8, 1) | (16, 1) | (32, 3)) { return Err("この PixarLog の TIFF のビット深度には対応していません"); }
    let row = bw * cpp;
    let n = row * bh;
    let d = crate::codec::inflate::zlib_stream(raw, n * 2).ok_or(ERR)?;
    const ONE: i32 = 1250;
    let c0 = 1.004f64.ln();
    let nlin = (1.0 / c0) as usize;
    let c = 1.0 / nlin as f64;
    let b = (-c * ONE as f64).exp();
    let linstep = b * c * std::f64::consts::E;
    let lin: Vec<f32> = (0..2048).map(|i| if i < nlin { (i as f64 * linstep) as f32 } else { (b * (c * i as f64).exp()) as f32 }).collect();
    let nb = (bps / 8) as usize;
    let mut out = vec![0u8; n * nb];
    let words = (d.len() / 2).min(n);
    let mut acc = vec![0u16; cpp.max(1)];
    for i in 0..words {
        let x = i % row;
        let w = if le { u16::from_le_bytes([d[i * 2], d[i * 2 + 1]]) } else { u16::from_be_bytes([d[i * 2], d[i * 2 + 1]]) };
        let s = x % cpp;
        acc[s] = if x < cpp { w } else { acc[s].wrapping_add(w) } & 0x7ff;
        let v = lin[acc[s] as usize];
        match bps {
            8 => out[i] = (v * 255.0 + 0.5).min(255.0) as u8,
            16 => out[i * 2..i * 2 + 2].copy_from_slice(&((v * 65535.0 + 0.5).min(65535.0) as u16).to_le_bytes()),
            _ => out[i * 4..i * 4 + 4].copy_from_slice(&v.to_le_bytes()),
        }
    }
    Ok(out)
}

// ---- SGILog ----------------------------------------------------------------------------------------
fn log16_y(p: i32) -> f64 {
    let le = p & 0x7fff;
    if le == 0 { return 0.0; }
    let y = (std::f64::consts::LN_2 / 256.0 * (le as f64 + 0.5) - std::f64::consts::LN_2 * 64.0).exp();
    if p & 0x8000 != 0 { -y } else { y }
}
fn log10_y(p: u32) -> f64 {   // LogLuv の 15 ビットの明るさを数にする
    if p == 0 { 0.0 } else { (std::f64::consts::LN_2 / 64.0 * (p as f64 + 0.5) - std::f64::consts::LN_2 * 12.0).exp() }
}
/// 明るさを 8 ビットに (libtiff の表示用の直し: ガンマ 2)
fn gamma8(v: f64) -> u8 { if v <= 0.0 { 0 } else if v >= 1.0 { 255 } else { (256.0 * v.sqrt()) as u8 } }
fn rgb_of(l: f64, u: f64, v: f64) -> [u8; 3] {   // 明るさ l と色度 u・v を sRGB の 3 バイトにする
    if l <= 0.0 { return [0; 3]; }
    let s = 1.0 / (6.0 * u - 16.0 * v + 12.0);
    let (x, y) = (9.0 * u * s, 4.0 * v * s);
    // libtiff と同じく、XYZ は float に丸めてから直す
    let (xx, yy, zz) = ((x / y * l) as f32 as f64, l as f32 as f64, ((1.0 - x - y) / y * l) as f32 as f64);
    [gamma8(2.690 * xx - 1.276 * yy - 0.414 * zz), gamma8(-1.022 * xx + 1.978 * yy + 0.044 * zz), gamma8(0.061 * xx - 0.224 * yy + 1.163 * zz)]
}
fn uv_of(c: u32) -> (f64, f64) {   // 色度の番号を u・v にする
    if c >= 16289 { return (0.210526316, 0.473684211); }
    let vi = UV_ROW.partition_point(|r| r.1 <= c) - 1;
    let (ustart, ncum) = UV_ROW[vi];
    (ustart + ((c - ncum) as f64 + 0.5) * 0.0035, 0.016940 + (vi as f64 + 0.5) * 0.0035)
}
/// 1 行の「バイトの位ごとの」連長圧縮を戻す (上の位から)
fn sgi_row(raw: &[u8], at: &mut usize, px: &mut [u32], planes: u32) -> bool {
    px.fill(0);
    for shift in (0..planes).rev().map(|k| k * 8) {
        let mut i = 0;
        while i < px.len() {
            let Some(&c) = raw.get(*at) else { return false };
            *at += 1;
            if c >= 128 {
                let Some(&v) = raw.get(*at) else { return false };
                *at += 1;
                for _ in 0..c as usize - 126 { if i >= px.len() { break; } px[i] |= (v as u32) << shift; i += 1; }
            } else {
                for _ in 0..c {
                    if i >= px.len() { break; }
                    let Some(&v) = raw.get(*at) else { return false };
                    *at += 1;
                    px[i] |= (v as u32) << shift; i += 1;
                }
            }
        }
    }
    true
}

/// SGILog の LogL (灰色) は 1 画素 1 バイト、LogLuv は RGB の 3 バイトにする。gray は PhotometricInterpretation が 32844
pub(crate) fn sgilog(raw: &[u8], bw: usize, bh: usize, comp: u32, gray: bool) -> R {
    const ERR: &str = "SGILog 圧縮のデータが壊れています";
    if comp == 34677 && gray { return Err("この SGILog の TIFF の形式には対応していません"); }
    let cpp = if gray { 1 } else { 3 };
    let mut out = vec![0u8; bw * bh * cpp];
    let mut px = vec![0u32; bw];
    let mut at = 0;
    for y in 0..bh {
        let ok = if comp == 34677 {
            let n = bw * 3;
            match raw.get(at..at + n) {
                Some(s) => { for (p, b) in px.iter_mut().zip(s.as_chunks::<3>().0) { *p = (b[0] as u32) << 16 | (b[1] as u32) << 8 | b[2] as u32; } at += n; true }
                None => false,
            }
        } else { sgi_row(raw, &mut at, &mut px, if gray { 2 } else { 4 }) };
        if !ok { if y == 0 { return Err(ERR); } break; }
        for (x, &p) in px.iter().enumerate() {
            let o = (y * bw + x) * cpp;
            if gray { out[o] = gamma8(log16_y(p as i32)); continue; }
            let c = if comp == 34677 {
                let (u, v) = uv_of(p & 0x3fff);
                rgb_of(log10_y(p >> 14 & 0x3ff), u, v)
            } else {
                rgb_of(log16_y((p >> 16) as i32), ((p >> 8 & 0xff) as f64 + 0.5) / 410.0, ((p & 0xff) as f64 + 0.5) / 410.0)
            };
            out[o..o + 3].copy_from_slice(&c);
        }
    }
    Ok(out)
}

// ---- 複素数 ----------------------------------------------------------------------------------------
/// 複素数 (実部・虚部が半分ずつのビット) を大きさ (float32) にする。sfmt 5 は整数、6 は浮動小数点
pub(crate) fn magnitude(d: &[u8], bits: u32, sfmt: u32, le: bool) -> R {
    let half = (bits / 16) as usize;   // 片方のバイト数
    if !(matches!((bits, sfmt), (32 | 64, 5) | (64 | 128, 6))) { return Err("この TIFF の複素数の形式には対応していません"); }
    let read = |b: &[u8]| -> f64 {
        let mut a = [0u8; 8];
        a[..half].copy_from_slice(b);
        if !le { a[..half].reverse(); }
        match (half, sfmt) {
            (2, _) => i16::from_le_bytes([a[0], a[1]]) as f64,
            (4, 5) => i32::from_le_bytes([a[0], a[1], a[2], a[3]]) as f64,
            (4, _) => f32::from_le_bytes([a[0], a[1], a[2], a[3]]) as f64,
            _ => f64::from_le_bytes(a),
        }
    };
    Ok(d.chunks_exact(half * 2).flat_map(|p| (read(&p[..half]).hypot(read(&p[half..])) as f32).to_le_bytes()).collect())
}

/// libtiff の uvcode.h の表 (行ごとの u の始まりと、そこまでの升の数)
#[rustfmt::skip]
static UV_ROW: [(f64, u32); 163] = [
    (0.247663, 0), (0.243779, 4), (0.241684, 10), (0.237874, 17), (0.235906, 26), (0.232153, 36), (0.228352, 48), (0.226259, 62), (0.222371, 77),
    (0.220410, 94), (0.214710, 112), (0.212714, 133), (0.210721, 155), (0.204976, 178), (0.202986, 204), (0.199245, 231), (0.195525, 260),
    (0.193560, 291), (0.189878, 323), (0.186216, 357), (0.186216, 393), (0.182592, 429), (0.179003, 467), (0.175466, 507), (0.172001, 549),
    (0.172001, 593), (0.168612, 637), (0.168612, 683), (0.163575, 729), (0.158642, 778), (0.158642, 830), (0.158642, 882), (0.153815, 934),
    (0.153815, 989), (0.149097, 1044), (0.149097, 1102), (0.142746, 1160), (0.142746, 1222), (0.142746, 1284), (0.138270, 1346), (0.138270, 1411),
    (0.138270, 1476), (0.132166, 1541), (0.132166, 1610), (0.126204, 1679), (0.126204, 1752), (0.126204, 1825), (0.120381, 1898), (0.120381, 1975),
    (0.120381, 2052), (0.120381, 2129), (0.112962, 2206), (0.112962, 2288), (0.112962, 2370), (0.107450, 2452), (0.107450, 2538), (0.107450, 2624),
    (0.107450, 2710), (0.100343, 2796), (0.100343, 2887), (0.100343, 2978), (0.095126, 3069), (0.095126, 3164), (0.095126, 3259), (0.095126, 3354),
    (0.088276, 3449), (0.088276, 3549), (0.088276, 3649), (0.088276, 3749), (0.081523, 3849), (0.081523, 3954), (0.081523, 4059), (0.081523, 4164),
    (0.074861, 4269), (0.074861, 4379), (0.074861, 4489), (0.074861, 4599), (0.068290, 4709), (0.068290, 4824), (0.068290, 4939), (0.068290, 5054),
    (0.063573, 5169), (0.063573, 5288), (0.063573, 5407), (0.063573, 5526), (0.057219, 5645), (0.057219, 5769), (0.057219, 5893), (0.057219, 6017),
    (0.050985, 6141), (0.050985, 6270), (0.050985, 6399), (0.050985, 6528), (0.050985, 6657), (0.044859, 6786), (0.044859, 6920), (0.044859, 7054),
    (0.044859, 7188), (0.040571, 7322), (0.040571, 7460), (0.040571, 7598), (0.040571, 7736), (0.036339, 7874), (0.036339, 8016), (0.036339, 8158),
    (0.036339, 8300), (0.032139, 8442), (0.032139, 8588), (0.032139, 8734), (0.032139, 8880), (0.027947, 9026), (0.027947, 9176), (0.027947, 9326),
    (0.023739, 9476), (0.023739, 9630), (0.023739, 9784), (0.023739, 9938), (0.019504, 10092), (0.019504, 10250), (0.019504, 10408),
    (0.016976, 10566), (0.016976, 10727), (0.016976, 10888), (0.016976, 11049), (0.012639, 11210), (0.012639, 11375), (0.012639, 11540),
    (0.009991, 11705), (0.009991, 11873), (0.009991, 12041), (0.009016, 12209), (0.009016, 12379), (0.009016, 12549), (0.006217, 12719),
    (0.006217, 12892), (0.005097, 13065), (0.005097, 13240), (0.005097, 13415), (0.003909, 13590), (0.003909, 13767), (0.002340, 13944),
    (0.002389, 14121), (0.001068, 14291), (0.001653, 14455), (0.000717, 14612), (0.001614, 14762), (0.000270, 14905), (0.000484, 15041),
    (0.001103, 15170), (0.001242, 15293), (0.001188, 15408), (0.001011, 15517), (0.000709, 15620), (0.000301, 15717), (0.002416, 15806),
    (0.003251, 15888), (0.003246, 15964), (0.004141, 16033), (0.005963, 16095), (0.008839, 16150), (0.010490, 16197), (0.016994, 16237),
    (0.023659, 16268),
];
