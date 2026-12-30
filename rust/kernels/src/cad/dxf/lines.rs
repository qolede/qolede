// 【変更 0.10052】バイナリの DXF の群コードと値の組 (dxf_binary)。0.6346〜0.10051 のテキストの DXF の行分け (dxf_lines・dxf_sjis_units) は
// cad/dxf/doc.rs (読んだ文字の UTF-8 を部品の中で字句に分ける) に替えて消した。
use crate::{bytes, CONSUMED};

/// 【追加 0.6991】バイナリ DXF を群コードと値の組に分ける (src/cad-engine/dxf.ts の DxfReader.tokenizeBinary の、バイトを読む所)。
/// 文字列を作るのは JS (TextDecoder・String・16 進) で、ここは値の種類と、数か位置を返す。値の型の決め方・途中で切れたときに止める所は同じ。
/// 結果は f64 の置き場 (f64_ptr・f64_len) に置く。1 組は f64 が 4 つ: 群コード、種類 (0 = 文字 [位置, 長さ]、1 = 数 [値]、2 = 64 ビット整数 [位置]、3 = 値なし (長さつきのバイト列を飛ばした)、
/// 4 = 16 進にするバイト列 [位置, 長さ])、a、b。最後に f64 を 2 つ足す: 直前の群コード、代理図形の 310 が続いているか (続きを呼ぶときに渡す)。
/// max_pairs 組まで読んだら止める (止めた位置は CONSUMED)。戻り値は 1 = ファイルの終わりか途中で切れた所まで読んだ、0 = 続きがある
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dxf_binary(data: *const u8, len: usize, start: usize, one_byte: u32, max_pairs: usize, prev_code: i32, gfx_run: u32) -> u32 { unsafe {
    let s = bytes(data, len);
    let out = &mut *(&raw mut crate::OUT_F64);   // 器は続きの呼び出しで使い回す
    out.clear();
    out.reserve(max_pairs.min(1 << 20).min(len.saturating_sub(start) / 2 + 1) * 4 + 2);   // 1 組は少なくとも 2 バイト (1 バイトの群コードと空の文字の終わり)
    let (mut off, mut prev, mut gfx, mut pairs, mut done) = (start, prev_code, gfx_run != 0, 0usize, true);
    let u16at = |p: usize| u16::from_le_bytes([s[p], s[p + 1]]) as i32;
    while off < len {
        if pairs >= max_pairs { done = false; break; }
        let code: i32;
        if one_byte != 0 {
            let mut c = s[off] as i32;
            off += 1;
            if c == 255 {
                if off + 2 > len { break; }
                c = u16at(off);
                off += 2;
            }
            code = c;
        } else {
            if off + 2 > len { break; }
            code = u16at(off);
            off += 2;
        }
        let (kind, a, b): (u8, f64, f64);
        if (10..=59).contains(&code) || (110..=149).contains(&code) || (210..=239).contains(&code) || (460..=469).contains(&code) || (1010..=1059).contains(&code) {
            if off + 8 > len { break; }
            let mut x = [0u8; 8];
            x.copy_from_slice(&s[off..off + 8]);
            kind = 1; a = f64::from_le_bytes(x); b = 0.0;
            off += 8;
        } else if (60..=79).contains(&code) || (170..=179).contains(&code) || (270..=289).contains(&code) || (370..=389).contains(&code) || (400..=409).contains(&code) || (1060..=1070).contains(&code) {
            if off + 2 > len { break; }
            kind = 1; a = i16::from_le_bytes([s[off], s[off + 1]]) as f64; b = 0.0;
            off += 2;
        } else if (80..=99).contains(&code) || (420..=429).contains(&code) || (440..=459).contains(&code) || code == 1071 {
            if off + 4 > len { break; }
            kind = 1; a = i32::from_le_bytes([s[off], s[off + 1], s[off + 2], s[off + 3]]) as f64; b = 0.0;
            off += 4;
        } else if (160..=169).contains(&code) {
            if off + 8 > len { break; }
            kind = 2; a = off as f64; b = 0.0;
            off += 8;
        } else if (290..=299).contains(&code) {
            if off + 1 > len { break; }
            kind = 1; a = s[off] as i8 as f64; b = 0.0;
            off += 1;
        } else if (310..=319).contains(&code) || code == 1004 {
            if off + 1 > len { break; }
            let n = s[off] as usize;
            if code == 310 && (gfx || prev == 92 || prev == 94) && off + 1 + n <= len {
                kind = 4; a = (off + 1) as f64; b = n as f64;
                gfx = true;
            } else { kind = 3; a = 0.0; b = 0.0; }
            off += 1 + n;
        } else {
            let mut end = off;
            while end < len && s[end] != 0 { end += 1; }
            kind = 0; a = off as f64; b = (end - off) as f64;
            off = end + 1;
        }
        out.extend_from_slice(&[code as f64, kind as f64, a, b]);
        pairs += 1;
        if code != 310 { gfx = false; }
        prev = code;
    }
    out.extend_from_slice(&[prev as f64, if gfx { 1.0 } else { 0.0 }]);
    CONSUMED = off;
    if done { 1 } else { 0 }
}}
