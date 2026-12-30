// 【追加 0.9371】複合文書 (CFB。一太郎・Word 97-2003・Excel 97-2003 などの器) のセクタの鎖をたどる所 (src/office-core/common/cfb.ts の chain)。
// 作者の方針「速さが同等なら Rust/WebAssembly にする」による (一太郎の処理の WASM 化)。
// 鎖の表 (FAT・ミニ FAT) は JS が複合文書ごとに起こした部品に 1 回だけ置き、流れを読むたびに cfb_chain を呼ぶ。
// 結果は、続いているセクタをまとめた (始まり, 数) の並び。バイトを写すのは JS (ファイルは部品に置かない)。

use crate::set_result;

/// table (u32 × n) の鎖を start からたどる (0xFFFFFFFA 以上・表の外・2 度目で終わる。cfb.ts の chain と同じ)。
/// outside_from が 0 でなければ、(s + 1) × sec_size が outside_from (ファイルの大きさ) 以上のセクタでそこまでにする (cfb.ts の readBig)。
/// 結果: 外へ出たか (0・1)、組の数 k、(始まり, 数) × k (どれも u32 LE)。返り値はセクタの総数
#[unsafe(no_mangle)]
pub unsafe extern "C" fn cfb_chain(table: *const u32, n: usize, start: u32, sec_size: f64, outside_from: f64) -> u32 { unsafe {
    let t: &[u32] = if n == 0 { &[] } else { std::slice::from_raw_parts(table, n) };
    let mut seen = vec![0u64; n.div_ceil(64).max(1)];
    let mut runs: Vec<(u32, u32)> = Vec::new();
    let mut total = 0u32;
    let mut outside = 0u32;
    let mut s = start;
    while s < 0xFFFF_FFFA && (s as usize) < n {
        let (w, b) = (s as usize >> 6, 1u64 << (s & 63));
        if seen[w] & b != 0 { break; }
        seen[w] |= b;
        if outside_from > 0.0 && (s as f64 + 1.0) * sec_size >= outside_from { outside = 1; break; }
        match runs.last_mut() { Some(r) if r.0 as u64 + r.1 as u64 == s as u64 => r.1 += 1, _ => runs.push((s, 1)) }
        total += 1;
        s = t[s as usize];
    }
    let mut out = Vec::with_capacity(8 + runs.len() * 8);
    out.extend_from_slice(&outside.to_le_bytes());
    out.extend_from_slice(&(runs.len() as u32).to_le_bytes());
    for (a, c) in runs { out.extend_from_slice(&a.to_le_bytes()); out.extend_from_slice(&c.to_le_bytes()); }
    set_result(out);
    total
}}
