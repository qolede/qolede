// 【追加 0.9083】Excel 97-2003 (.xls、BIFF8) と 5.0/95 (BIFF5) のシート 1 枚のレコードをなめて、セルの値を並べる所
// (src/office-core/xls.ts の readXlsSheet の、数・空・共有文字列の番号・真偽・エラー・数式の値のセルを読む所を写した。
// 0.9082 までの TypeScript は tests/unit/ref/xls-ts.ts)。
// 文字を作るレコード (LABEL・STRING・NOTE・TXO・HLINK) と、行・列・結合・枠などのレコードは、位置だけ返して JS が読む (前と同じ関数で)。
// レコードの切り方 (CONTINUE を後ろに付ける)・入れ子のグラフの BOF … EOF を飛ばす所・頭が BOF でなければ何も読まない所は TypeScript と同じ。
// 短くて読めないセルのレコードは、TypeScript が例外で読み飛ばしていたのと同じに飛ばす。
// 結果は f64 の置き場 (f64_ptr・f64_len) に 5 つずつ: 種類、行、列、書式、値。種類は
//   0 = 数 (値)、1 = 空、2 = 共有文字列 (値 = 番号)、3 = 真偽 (値 = 0 か 1)、4 = エラー (値 = 番号)、
//   5 = 文字列を返す数式 (次の STRING に値がある)、6 = 値の分からない数式 (空の文字)、
//   9 = JS が読むレコード (行 = レコードの種類、列 = レコードの頭の位置)。

use crate::bytes;

#[no_mangle]
pub unsafe extern "C" fn xls_sheet(data: *const u8, len: usize, start: usize) -> u32 {
    let u = bytes(data, len);
    let out = &mut *std::ptr::addr_of_mut!(crate::OUT_F64);
    out.clear();
    let u16at = |p: usize| (u[p] as u32) | ((u[p + 1] as u32) << 8);
    let mut p = start;
    let (mut first, mut depth) = (true, 0u32);
    while p + 4 <= len {
        let typ = u16at(p);
        let rl = u16at(p + 2) as usize;
        let ds = p + 4;
        let de = len.min(ds + rl);
        let mut q = ds + rl;
        while q + 4 <= len && u16at(q) == 0x003C { q += 4 + u16at(q + 2) as usize; }
        let rec_at = p;
        p = q;
        let d = &u[ds..de];
        let n = d.len();
        if first { first = false; if typ != 0x0809 { break; } continue; }
        if typ == 0x0809 { depth += 1; continue; }
        if typ == 0x000A { if depth > 0 { depth -= 1; continue; } break; }
        if depth > 0 { continue; }
        let w = |o: usize| ((d[o] as u32) | ((d[o + 1] as u32) << 8)) as f64;
        let dw = |o: usize| u32::from_le_bytes([d[o], d[o + 1], d[o + 2], d[o + 3]]);
        let f8 = |o: usize| { let mut x = [0u8; 8]; x.copy_from_slice(&d[o..o + 8]); f64::from_le_bytes(x) };
        let mut cell = |k: f64, r: f64, c: f64, s: f64, v: f64| { out.push(k); out.push(r); out.push(c); out.push(s); out.push(v); };
        match typ {
            0x0208 | 0x007D | 0x0055 | 0x0099 | 0x0225 | 0x00E5 | 0x023E | 0x0041 | 0x0204 | 0x00D6 | 0x0207 | 0x01B8 | 0x005D | 0x01B6 | 0x001C => {
                cell(9.0, typ as f64, rec_at as f64, 0.0, 0.0);
            }
            0x00FD => if n >= 10 { cell(2.0, w(0), w(2), w(4), dw(6) as f64) },        // LABELSST
            0x0203 => if n >= 14 { cell(0.0, w(0), w(2), w(4), f8(6)) },               // NUMBER
            0x027E => if n >= 10 { cell(0.0, w(0), w(2), w(4), rk(dw(6))) },           // RK
            0x00BD => if n >= 4 {                                                         // MULRK
                let (r, c0) = (w(0), w(2));
                let m = if n >= 6 { (n - 6) / 6 } else { 0 };
                for i in 0..m { cell(0.0, r, c0 + i as f64, w(4 + i * 6), rk(dw(4 + i * 6 + 2))); }
            },
            0x0201 => if n >= 6 { cell(1.0, w(0), w(2), w(4), 0.0) },                  // BLANK
            0x00BE => if n >= 4 {                                                         // MULBLANK
                let (r, c0) = (w(0), w(2));
                let m = if n >= 6 { (n - 6) / 2 } else { 0 };
                for i in 0..m { cell(1.0, r, c0 + i as f64, w(4 + i * 2), 0.0); }
            },
            0x0205 => if n >= 6 {                                                         // BOOLERR (足りないバイトは JS の undefined と同じに 0)
                let v = if n > 6 { d[6] } else { 0 };
                let e = if n > 7 { d[7] } else { 0 };
                if e != 0 { cell(4.0, w(0), w(2), w(4), v as f64) } else { cell(3.0, w(0), w(2), w(4), if v != 0 { 1.0 } else { 0.0 }) }
            },
            0x0006 | 0x0406 => if n >= 14 {                                               // FORMULA (計算済みの値だけ)
                let (r, c, s) = (w(0), w(2), w(4));
                if w(12) == 65535.0 {
                    match d[6] {
                        0 => cell(5.0, r, c, s, 0.0),
                        1 => cell(3.0, r, c, s, if d[8] != 0 { 1.0 } else { 0.0 }),
                        2 => cell(4.0, r, c, s, d[8] as f64),
                        _ => cell(6.0, r, c, s, 0.0),
                    }
                } else { cell(0.0, r, c, s, f8(6)) }
            },
            _ => {}
        }
    }
    out.len() as u32
}

// RK の値 (詰めた数)。2 のビットで整数か浮動小数点か、1 のビットで 100 で割るか (xls.ts の decodeRk と同じ)
fn rk(v: u32) -> f64 {
    let x = if v & 2 != 0 { ((v as i32) >> 2) as f64 } else { f64::from_bits(((v & 0xFFFF_FFFC) as u64) << 32) };
    if v & 1 != 0 { x / 100.0 } else { x }
}
