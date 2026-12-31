// 【追加 0.6344】DynaCAD の図面 (.dcz) の図形の本体を戻す (0 の省略と行ごとの XOR)。src/cad-engine/dcz/reader.ts の DczReader.unpack
// (0.1342〜0.6343。tests/unit/ref/dcz-unpack-ts.ts に凍結) の内側をそのまま写した。
// 戻した本体は 2 GB 近くになることがあり、WebAssembly (32 ビット) のメモリーに丸ごとは置けないので、呼ぶ側が入力を区切って
// 何度も呼ぶ (1 回に rows 行まで)。前の行 (XOR の相手) は prev (32 バイト) に入れて受け渡す。
use crate::{bytes, set_result, CONSUMED};

const ROW: usize = 32;

/// data (len バイト) の頭から、印 (4 バイト) と印のビットの数だけのバイトの組を rows 組まで戻す。
/// len がファイルの終わりでないときは、呼ぶ側が rows 組を読み切れるだけ渡す (1 組は 36 バイトまで)。
/// 結果は戻した行 (32 × 組の数)、CONSUMED は読んだバイト数。prev はその場で書き換える
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dcz_rows(data: *const u8, len: usize, rows: usize, prev: *mut u8) -> u32 { unsafe {
    let s = bytes(data, len);
    let pv = std::slice::from_raw_parts_mut(prev, ROW);
    let mut row = [0u8; ROW];
    row.copy_from_slice(pv);
    let mut out: Vec<u8> = Vec::with_capacity(rows.min(len / 4 + 1) * ROW);
    let (mut pos, mut k) = (0usize, 0usize);
    while k < rows && pos + 4 <= len {
        let mut m = u32::from_le_bytes([s[pos], s[pos + 1], s[pos + 2], s[pos + 3]]);
        pos += 4;
        let mut cur = [0u8; ROW];
        if pos + 32 <= len {
            while m != 0 { cur[m.trailing_zeros() as usize] = s[pos]; pos += 1; m &= m - 1; }
        } else {
            // ファイルの終わりを越える組: 足りない所は 0 (読んだ位置も進めない。TS と同じ)
            while m != 0 { let b = m.trailing_zeros() as usize; if pos < len { cur[b] = s[pos]; pos += 1; } m &= m - 1; }
        }
        for i in 0..ROW { row[i] ^= cur[i]; }
        out.extend_from_slice(&row);
        k += 1;
    }
    pv.copy_from_slice(&row);
    CONSUMED = pos;
    set_result(out);
    0
}}
