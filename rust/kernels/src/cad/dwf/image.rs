// 【追加 0.9967】DWF の W2D の画像の記録を、描ける形のバイト列 (PNG・JPEG・TIFF) にする所。0.9966 までの TypeScript
// (src/cad-engine/dwf/image.ts の dwfImageBytes・encodePng・g4Tiff・setPhotometric。tests/unit/ref/dwf-image-ts.ts に凍結) をそのまま写した。
// 形の名前 (文字) を整えて番号にするのと、誤りの文を作るのは JS。ここは番号・大きさ・色表・中身から、そのまま使うか・作ったバイト列か・
// どの誤りかを返す。
use crate::codec::crc32::crc32_update;
use crate::{bytes, set_result, OUT_F64};

const PNG_SIG: [u8; 8] = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/// JS の ToUint8 (Uint8Array への代入)
fn u8_of(v: f64) -> u8 { if v.is_finite() { v.trunc().rem_euclid(256.0) as u8 } else { 0 } }
/// JS の ToUint32 (DataView の setUint32)
fn u32_of(v: f64) -> u32 { if v.is_finite() { v.trunc().rem_euclid(4294967296.0) as u32 } else { 0 } }
fn lum(c: &[f64]) -> f64 { c[0] * 299.0 + c[1] * 587.0 + c[2] * 114.0 }   // RGB から輝度 (重み 299・587・114 の和、×1000 の値) を求める

pub(crate) enum Err { Big, Ifd, DataView }   // 読めなかった理由 (Big 大きすぎる・Ifd 見出しの誤り・DataView 範囲の外)

pub(crate) fn encode_png(w: u32, h: u32, depth: u8, color: u8, palette: Option<&[f64]>, raw: &[u8], stride: usize, limit: f64) -> Result<Vec<u8>, Err> {   // 画素を PNG にする (パレット付きも可、大きさが limit を超えたら Err::Big)
    let body = h as f64 * (stride as f64 + 1.0);
    let blocks = (body / 65535.0).ceil().max(1.0);
    let n = palette.map_or(0usize, |p| p.len() >> 2);
    let total = 8.0 + 25.0 + if palette.is_some() { 12.0 + (n * 3) as f64 + 12.0 + n as f64 } else { 0.0 } + 12.0 + 2.0 + body + blocks * 5.0 + 4.0 + 12.0;
    if total > limit { return Err(Err::Big); }
    let mut out: Vec<u8> = Vec::with_capacity(total as usize);
    out.extend_from_slice(&PNG_SIG);
    let chunk = |out: &mut Vec<u8>, ty: &[u8; 4], fill: &mut dyn FnMut(&mut Vec<u8>)| {
        let at = out.len();
        out.extend_from_slice(&[0, 0, 0, 0]);
        out.extend_from_slice(ty);
        fill(out);
        let len = out.len() - at - 8;
        out[at..at + 4].copy_from_slice(&(len as u32).to_be_bytes());
        let c = unsafe { crc32_update(0, out.as_ptr().add(at + 4), len + 4) };
        out.extend_from_slice(&c.to_be_bytes());
    };
    chunk(&mut out, b"IHDR", &mut |o| { o.extend_from_slice(&w.to_be_bytes()); o.extend_from_slice(&h.to_be_bytes()); o.extend_from_slice(&[depth, color, 0, 0, 0]); });
    if let Some(p) = palette {
        chunk(&mut out, b"PLTE", &mut |o| { for i in 0..n { o.extend_from_slice(&[u8_of(p[i * 4]), u8_of(p[i * 4 + 1]), u8_of(p[i * 4 + 2])]); } });
        chunk(&mut out, b"tRNS", &mut |o| { for i in 0..n { o.push(u8_of(p[i * 4 + 3])); } });
    }
    chunk(&mut out, b"IDAT", &mut |o| {
        o.extend_from_slice(&[0x78, 0x01]);
        // 0.14101: 1 バイトずつ足して毎回割っていたのを、行ごとのまとまりで写し、検査値の割り算は 5552 バイトごとにする (出る値は同じ)
        let (mut s1, mut s2) = (1u32, 0u32);
        let mut left = body as u64;   // まだ区切りに入れていないバイト数
        let mut room = 0usize;   // 今の区切りの残り
        let zeros = [0u8; 256];
        let mut put = |o: &mut Vec<u8>, mut part: &[u8]| {
            while !part.is_empty() {
                if room == 0 {
                    let n = left.min(65535);
                    if n == 0 { return; }
                    left -= n;
                    room = n as usize;
                    let n16 = n as u32;
                    o.extend_from_slice(&[if left > 0 { 0 } else { 1 }, (n16 & 255) as u8, (n16 >> 8) as u8, (!n16 & 255) as u8, ((!n16 >> 8) & 255) as u8]);
                }
                let (now, rest) = part.split_at(room.min(part.len()));
                part = rest;
                room -= now.len();
                o.extend_from_slice(now);
                for c in now.chunks(5552) {
                    for &v in c { s1 += v as u32; s2 += s1; }
                    s1 %= 65521;
                    s2 %= 65521;
                }
            }
        };
        let rows = (body as u64) / (stride as u64 + 1);
        for row in 0..rows as usize {
            put(o, &zeros[..1]);
            let at = (row * stride).min(raw.len());
            let line = &raw[at..raw.len().min(at + stride)];
            put(o, line);
            let mut short = stride - line.len();   // 画素の足りない所は 0
            while short > 0 { let n = short.min(zeros.len()); put(o, &zeros[..n]); short -= n; }
        }
        o.extend_from_slice(&((s2 << 16) | s1).to_be_bytes());
    });
    chunk(&mut out, b"IEND", &mut |_| {});
    Ok(out)
}

fn g4_tiff(w: f64, h: f64, g4: &[u8], photometric: u32, limit: f64) -> Result<Vec<u8>, Err> {   // CCITT G4 のデータを包む TIFF を作る
    if g4.len() as f64 + 256.0 > limit { return Err(Err::Big); }
    let tags: [(u16, u16, u32); 9] = [(256, 4, u32_of(w)), (257, 4, u32_of(h)), (258, 3, 1), (259, 3, 4), (262, 3, photometric), (273, 4, 0), (277, 3, 1), (278, 4, u32_of(h)), (279, 4, g4.len() as u32)];
    let ifd = 8usize;
    let data_at = ifd + 2 + tags.len() * 12 + 4;
    let mut out = vec![0u8; data_at + g4.len()];
    out[..4].copy_from_slice(&[0x49, 0x49, 0x2a, 0]);
    out[4..8].copy_from_slice(&(ifd as u32).to_le_bytes());
    out[ifd..ifd + 2].copy_from_slice(&(tags.len() as u16).to_le_bytes());
    for (i, &(tag, ty, v)) in tags.iter().enumerate() {
        let a = ifd + 2 + i * 12;
        let v = if tag == 273 { data_at as u32 } else { v };
        out[a..a + 2].copy_from_slice(&tag.to_le_bytes());
        out[a + 2..a + 4].copy_from_slice(&ty.to_le_bytes());
        out[a + 4..a + 8].copy_from_slice(&1u32.to_le_bytes());
        if ty == 3 { out[a + 8..a + 10].copy_from_slice(&(v as u16).to_le_bytes()); } else { out[a + 8..a + 12].copy_from_slice(&v.to_le_bytes()); }
    }
    out[data_at..].copy_from_slice(g4);
    Ok(out)
}

fn set_photometric(t: &[u8], photometric: u32, limit: f64) -> Result<Vec<u8>, Err> {   // TIFF の PhotometricInterpretation を書き換えた写しを作る
    if t.len() as f64 > limit { return Err(Err::Big); }
    let mut out = t.to_vec();
    let le = out[0] == 0x49;
    if out.len() < 8 { return Err(Err::DataView); }
    let r32 = |b: &[u8], a: usize| { let x = [b[a], b[a + 1], b[a + 2], b[a + 3]]; if le { u32::from_le_bytes(x) } else { u32::from_be_bytes(x) } };
    let r16 = |b: &[u8], a: usize| { let x = [b[a], b[a + 1]]; if le { u16::from_le_bytes(x) } else { u16::from_be_bytes(x) } };
    let ifd = r32(&out, 4) as u64;
    if ifd + 2 > out.len() as u64 { return Err(Err::Ifd); }
    let ifd = ifd as usize;
    let n = r16(&out, ifd) as usize;
    let mut i = 0usize;
    while i < n && ifd + 2 + i * 12 + 12 <= out.len() {
        let a = ifd + 2 + i * 12;
        if r16(&out, a) == 262 {
            if r16(&out, a + 2) == 3 {
                let b = if le { (photometric as u16).to_le_bytes() } else { (photometric as u16).to_be_bytes() };
                out[a + 8..a + 10].copy_from_slice(&b);
            } else {
                let b = if le { photometric.to_le_bytes() } else { photometric.to_be_bytes() };
                out[a + 8..a + 12].copy_from_slice(&b);
            }
        }
        i += 1;
    }
    Ok(out)
}

/// 形の番号 kind: 0 = 知らない形、1 = png、2 = jpeg・jpg、3 = rgb、4 = rgba、5 = indexed・mapped、6 = bitonal・bitonal_mapped、
/// 7 = group4・group4x・group4x_mapped。返す値:
///   0 = 中身をそのまま使う、1 = 作ったバイト列 (RESULT)、2 = 作ったバイト列と点を描く色 (f64 の置き場に r, g, b)
///   -1 PNG の頭が無い、-2 JPEG の頭が無い、-3 画素が無い、-4 画素の数と中身が合わない ([要るバイト数, 中身のバイト数])、
///   -5 色表が無い、-6 色表の外の色 ([値])、-7 大きすぎる、-8 TIFF の IFD が無い、-9 TIFF が短すぎる (DataView の外)、-10 描けない形
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dwf_image(kind: u32, cols: f64, rows: f64, map: *const f64, map_len: usize, data: *const u8, len: usize, limit: f64) -> i32 { unsafe {
    let d = bytes(data, len);
    let map: &[f64] = if map_len == 0 { &[] } else { std::slice::from_raw_parts(map, map_len) };
    if d.len() >= 8 && d[..8] == PNG_SIG { return 0; }
    if kind == 1 { return -1; }
    if kind == 2 { return if d.len() >= 2 && d[0] == 0xff && d[1] == 0xd8 { 0 } else { -2 }; }
    if !(cols > 0.0 && rows > 0.0) { return -3; }
    let px = cols * rows;
    let need = |n: f64| -> bool { if d.len() as f64 != n { OUT_F64 = vec![n, d.len() as f64]; false } else { true } };
    // 整数でない幅・高さは描かない (W2D の読みは整数を渡す。0.9966 までは小数のまま並べた)
    let int_ok = cols == cols.trunc() && rows == rows.trunc() && cols <= 4294967295.0 && rows <= 4294967295.0;
    let two = || -> [[f64; 4]; 2] {
        if map.len() >= 8 { [[map[0], map[1], map[2], map[3]], [map[4], map[5], map[6], map[7]]] } else { [[255.0, 255.0, 255.0, 255.0], [0.0, 0.0, 0.0, 255.0]] }
    };
    let res = match kind {
        3 => { if !need(px * 3.0) { return -4; } if !int_ok { return -3; } encode_png(cols as u32, rows as u32, 8, 2, None, d, cols as usize * 3, limit) }
        4 => { if !need(px * 4.0) { return -4; } if !int_ok { return -3; } encode_png(cols as u32, rows as u32, 8, 6, None, d, cols as usize * 4, limit) }
        5 => {
            if !need(px) { return -4; }
            if !int_ok { return -3; }
            let n = map.len() >> 2;
            if !(1..=256).contains(&n) { return -5; }
            if let Some(&v) = d.iter().find(|&&v| v as usize >= n) { OUT_F64 = vec![v as f64]; return -6; }
            encode_png(cols as u32, rows as u32, 8, 3, Some(&map[..n * 4]), d, cols as usize, limit)
        }
        6 => {
            let stride = ((cols as i64 as i32).wrapping_add(7) >> 3) as f64;
            if !need(stride * rows) { return -4; }
            if !int_ok { return -3; }
            let t = two();
            let pal = [t[0][0], t[0][1], t[0][2], t[0][3], t[1][0], t[1][1], t[1][2], t[1][3]];
            encode_png(cols as u32, rows as u32, 1, 3, Some(&pal), d, stride as usize, limit)
        }
        7 => {
            let [c0, c1] = two();
            let ink_is1 = lum(&c1) <= lum(&c0);
            let ph = if ink_is1 { 0 } else { 1 };
            let ink = if ink_is1 { c1 } else { c0 };
            let is_tiff = d.len() >= 4 && ((d[0] == 0x49 && d[1] == 0x49 && d[2] == 0x2a && d[3] == 0) || (d[0] == 0x4d && d[1] == 0x4d && d[2] == 0 && d[3] == 0x2a));
            let r = if is_tiff { set_photometric(d, ph, limit) } else { g4_tiff(cols, rows, d, ph, limit) };
            match r {
                Ok(v) => { set_result(v); OUT_F64 = vec![ink[0], ink[1], ink[2]]; return 2; }
                Err(e) => return err_code(e),
            }
        }
        _ => return -10,
    };
    match res { Ok(v) => { set_result(v); 1 } Err(e) => err_code(e) }
}}
fn err_code(e: Err) -> i32 { match e { Err::Big => -7, Err::Ifd => -8, Err::DataView => -9 } }   // 誤りの種類を JS へ返す番号にする
