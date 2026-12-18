// 【追加 0.9081】OLE 複合文書 (CFB。Office 97-2003 の .doc・.xls・.ppt、一太郎、Visio、MS Project の器) のセクタの鎖をたどる所
// (src/office-core/cfb.ts の chain と readBig の「ファイルの外を指す鎖は打ち切る」所を写した。0.9080 までの TypeScript は
// tests/unit/ref/cfb-ts.ts)。0.9080 までは鎖の 1 セクタごとに JS の Set に入れて輪を見張っていたので、80 MB の .doc
// (16 万セクタ) では鎖をたどるだけで 100 ms を超えた。ここは見た印をビットの並びで持つ。
// 鎖は、続いて並ぶセクタをまとめた「(初めのセクタ, 数)」の組 (u32 LE の 2 つずつ) で返す。JS は組ごとに 1 回で写す。
// 止まる所は TypeScript と同じ: 0xFFFFFFFA 以上 (鎖の終わりなどの印)、表の外の番号、2 度目に来たセクタ (輪)。
// file_secs は「ファイルの中に頭があるセクタの数」(セクタ s の頭は (s + 1) × 大きさ)。それ以上の番号が出たら、そこで打ち切り、
// 打ち切ったことを outside() で知らせる (TypeScript の bigOutside)。ミニストリームの鎖は打ち切らない (u32 の最大を渡す)。

use crate::{bytes, set_result};

static mut OUTSIDE: u32 = 0;   // 前の cfb_chain がファイルの外を指すセクタで打ち切ったか (1 = 打ち切った)
static mut COUNT: u32 = 0;     // 前の cfb_chain でたどったセクタの数 (打ち切った後の数)

/// 表 (FAT・ミニ FAT。u32 LE が n 個) の start から鎖をたどる。結果は (初めのセクタ, 数) の組の並び。戻り値は組の数
#[no_mangle]
pub unsafe extern "C" fn cfb_chain(table: *const u8, n: usize, start: u32, file_secs: u32) -> u32 {
    let t = bytes(table, n * 4);
    let at = |i: usize| u32::from_le_bytes([t[i * 4], t[i * 4 + 1], t[i * 4 + 2], t[i * 4 + 3]]);
    let mut seen = vec![0u64; n.div_ceil(64).max(1)];
    let mut runs: Vec<u32> = Vec::new();
    let (mut first, mut len) = (0u32, 0u32);
    let mut count = 0u32;
    let mut outside = 0u32;
    let mut s = start;
    while s < 0xFFFF_FFFA && (s as usize) < n {
        let i = s as usize;
        if seen[i >> 6] & (1u64 << (i & 63)) != 0 { break; }
        seen[i >> 6] |= 1u64 << (i & 63);
        // TypeScript は鎖を全部たどってから、ファイルの外を指す初めのセクタで切っていた。切った後ろは使わないので、ここで止めても同じ
        if s >= file_secs { outside = 1; break; }
        if len > 0 && first + len == s { len += 1; } else {
            if len > 0 { runs.push(first); runs.push(len); }
            first = s; len = 1;
        }
        count += 1;
        s = at(i);
    }
    if len > 0 { runs.push(first); runs.push(len); }
    OUTSIDE = outside;
    COUNT = count;
    let k = (runs.len() / 2) as u32;
    let mut out = Vec::with_capacity(runs.len() * 4);
    for v in runs { out.extend_from_slice(&v.to_le_bytes()); }
    set_result(out);
    k
}
/// 前の cfb_chain がファイルの外を指すセクタで打ち切ったか (1 / 0)
#[no_mangle]
pub unsafe extern "C" fn cfb_outside() -> u32 { OUTSIDE }
/// 前の cfb_chain でたどったセクタの数
#[no_mangle]
pub unsafe extern "C" fn cfb_count() -> u32 { COUNT }
