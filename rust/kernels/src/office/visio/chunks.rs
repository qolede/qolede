// 【追加 0.9823】Visio 2000〜2010 (.vsd) の「VisioDocument」ストリームの、縮めた中身をほどく所とチャンクの並びに分ける所
// (src/office-core/visio/vsd-stream.ts の vsdInflate・vsdChunks を写した。0.9822 までの TypeScript は tests/unit/ref/vsd-stream-ts.ts)。
// ほどいた大きさの上限・途中で切れたときに止める所・チャンクの添え物 (trailer) の長さの決め方は TypeScript と同じ。

use crate::{bytes, set_result};

/// 縮めたストリームをほどく (4096 バイトの輪の窓、1 バイトの印で 8 つの「そのまま / 写し」)。結果は RESULT。
/// 戻り値は 0 = できた、1 = ほどいた大きさが上限を超えた (TypeScript は RangeError。上限は limit と 64 の大きい方)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn vsd_inflate(data: *const u8, len: usize, limit: usize) -> u32 { unsafe {
    match inflate(bytes(data, len), limit) { Some(v) => { set_result(v); 0 } None => { set_result(Vec::new()); 1 } }
}}
/// 【変更 0.10985】ほどく本体 (visio/doc.rs も使う)。上限を超えたら None
pub(crate) fn inflate(src: &[u8], limit: usize) -> Option<Vec<u8>> {
    // 【変更 0.10985】4096 バイトの窓 (最初は 0) を別に持たず、書いた結果を窓にする。窓の位置 p からの写しは、
    // 書く位置との差 d = (書く位置 − p) mod 4096 (0 なら 4096) だけ前の結果の写しで、それより前 (始まりの前) は 0 (前と同じ結果)
    let len = src.len();
    let max = limit.max(64);
    let mut out: Vec<u8> = Vec::with_capacity(len.saturating_mul(4).min(max).max(64));
    let mut o = 0usize;
    while o < len {
        let flag = src[o];
        o += 1;
        if o + 1 > len { break; }
        let mut bit = 0;
        while bit < 8 && o < len {
            if flag & (1 << bit) != 0 {
                if out.len() >= max { return None; }
                out.push(src[o]);
                o += 1;
            } else {
                if o + 2 > len { o = len; break; }
                let (a1, a2) = (src[o] as usize, src[o + 1] as usize);
                o += 2;
                let n = (a2 & 15) + 3;
                let mut p = ((a2 & 0xf0) << 4) | a1;
                p = if p > 4078 { p - 4078 } else { p + 18 };
                let pos = out.len();
                let d = match pos.wrapping_sub(p) & 4095 { 0 => 4096, d => d };
                let room = max.saturating_sub(pos);
                let m = n.min(room);
                if pos >= d && d >= m { out.extend_from_within(pos - d..pos - d + m); }
                else {
                    out.reserve(m);
                    for j in 0..m {
                        let q = pos + j;
                        let b = if q >= d { out[q - d] } else { 0 };
                        out.push(b);
                    }
                }
                if m < n { return None; }
            }
            bit += 1;
        }
    }
    Some(out)
}

const TRAILER8_11: [u32; 8] = [0x71, 0x70, 0x6b, 0x6a, 0x69, 0x66, 0x65, 0x2c];
const TRAILER4_11: [u32; 14] = [0x64, 0x65, 0x66, 0x69, 0x6a, 0x6b, 0x6f, 0x71, 0x92, 0xa9, 0xb4, 0xb6, 0xb9, 0xc7];
const NO_TRAILER_11: [u32; 4] = [0x1f, 0xc9, 0x2d, 0xd1];
const TRAILER8_6: [u32; 19] = [0x76, 0x73, 0x72, 0x71, 0x70, 0x6f, 0x6e, 0x6d, 0x6c, 0x6b, 0x6a, 0x69, 0x68, 0x67, 0x66, 0x65, 0x64, 0x2c, 0xd];

/// チャンクの並びを分ける (版 6・11)。結果は f64 の置き場に 7 つずつ: 種類、番号、リスト、段、添え物の長さ、中身の頭、中身の終わり
/// (中身は添え物も含む)。戻り値はチャンクの数
#[unsafe(no_mangle)]
pub unsafe extern "C" fn vsd_chunks(data: *const u8, len: usize, version: u32, max_chunks: usize) -> u32 { unsafe {
    let v = chunks(bytes(data, len), version, max_chunks);
    let out = &mut *(&raw mut crate::OUT_F64);
    out.clear();
    for c in &v { out.extend_from_slice(c); }
    v.len() as u32
}}
/// 【変更 0.10985】分ける本体 (visio/doc.rs も使う)。7 つずつ: 種類、番号、リスト、段、添え物の長さ、中身の頭、中身の終わり
pub(crate) fn chunks(u: &[u8], version: u32, max_chunks: usize) -> Vec<[f64; 7]> {
    let len = u.len();
    let mut out: Vec<[f64; 7]> = Vec::new();
    let u32at = |p: usize| u32::from_le_bytes([u[p], u[p + 1], u[p + 2], u[p + 3]]);
    let mut pos = 0usize;
    let mut count = 0usize;
    while pos < len && count < max_chunks {
        while pos < len && u[pos] == 0 { pos += 1; }
        if len - pos < 19 { break; }
        let (typ, id, list, clen) = (u32at(pos), u32at(pos + 4), u32at(pos + 8), u32at(pos + 12));
        let level = (u[pos + 16] as u32) | ((u[pos + 17] as u32) << 8);
        let unk = u[pos + 18] as u32;
        pos += 19;
        let mut trailer = 0u32;
        if version >= 11 {
            if list != 0 || TRAILER8_11.contains(&typ) { trailer += 8; }
            if list != 0 || (level == 2 && unk == 0x55) || (level == 2 && unk == 0x54 && typ == 0xaa) || (level == 3 && unk != 0x50 && unk != 0x54) { trailer += 4; }
            if TRAILER4_11.contains(&typ) && trailer != 12 && trailer != 4 { trailer += 4; }
            if NO_TRAILER_11.contains(&typ) { trailer = 0; }
        } else {
            if list != 0 || TRAILER8_6.contains(&typ) { trailer += 8; }
            if typ == 0x1f || typ == 0xc9 { trailer = 0; }
        }
        let start = pos as u64;
        let end = (len as u64).min(start + clen as u64);
        let dend = (len as u64).min(end + trailer as u64);
        out.push([typ as f64, id as f64, list as f64, level as f64, trailer as f64, start as f64, dend as f64]);
        count += 1;
        if clen as u64 > len as u64 - start { break; }
        pos = (len as u64).min(start + clen as u64 + trailer as u64) as usize;
    }
    out
}
