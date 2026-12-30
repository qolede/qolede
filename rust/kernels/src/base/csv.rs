// 【追加 0.9973】CSV・TSV を表にする所 (src/office-core/office-open.ts の parseDelimited・guessDelimiter と textTable のセルの見分け)。
// 0.9972 までの TypeScript (tests/unit/ref/csv-ts.ts に凍結) をそのまま写した: RFC 4180 の引用 (「""」・閉じない引用・閉じた後ろに残った字)、
// 区切り・改行 (\r\n・\n・\r)、セルの数の上限 (上限を超える行は入れずに止める)、区切りの当て方 (先頭 30 行のタブ・カンマ・セミコロン)、
// 数に見える欄 (正規表現 NUM の決まりを写した)・欄の中の改行と行の高さ・列の幅 (先頭 2,000 行)。
// 文字は JS が TextEncoder.encodeInto で UTF-8 にして置き、位置は JS の文字列の UTF-16 の単位で返す (JS はその位置で切り出すだけ)。
use std::vec::Vec;
use crate::{bytes, OUT_F64, OUT_I32};

/// UTF-8 のバイト c が字の頭なら、その字の UTF-16 の単位の数 (続きのバイトは 0)
#[inline] fn units(c: u8) -> usize { ((c as i8) >= -64) as usize + (c >= 0xF0) as usize }
#[inline] fn splat(c: u8) -> u64 { 0x0101_0101_0101_0101u64 * c as u64 }
/// 0 のバイトがあれば 0 でない
#[inline] fn has_zero(w: u64) -> u64 { w.wrapping_sub(0x0101_0101_0101_0101) & !w & 0x8080_8080_8080_8080 }
/// 8 バイトの中の UTF-16 の単位の数 (続きのバイト 10xxxxxx を引き、4 バイトの字の頭 11110xxx を足す)
#[inline] fn units8(w: u64) -> usize {
    const H: u64 = 0x8080_8080_8080_8080;
    let cont = w & !(w << 1) & H;
    let four = w & (w << 1) & (w << 2) & (w << 3) & H;
    8 - cont.count_ones() as usize + four.count_ones() as usize
}
/// 位置 i の字 (UTF-16 の単位の並び。頭の 1 つ目だけ使う所もある) とバイトの長さ
fn decode_at(b: &[u8], i: usize) -> (u32, usize) {
    let x = b[i] as u32;
    if x < 0x80 { (x, 1) }
    else if x < 0xE0 { (((x & 0x1F) << 6) | (b[i + 1] as u32 & 0x3F), 2) }
    else if x < 0xF0 { (((x & 0xF) << 12) | ((b[i + 1] as u32 & 0x3F) << 6) | (b[i + 2] as u32 & 0x3F), 3) }
    else { (((x & 7) << 18) | ((b[i + 1] as u32 & 0x3F) << 12) | ((b[i + 2] as u32 & 0x3F) << 6) | (b[i + 3] as u32 & 0x3F), 4) }
}
/// バイトの範囲を UTF-16 の単位にして out に足す (pairs なら「""」を「"」に)
fn push_units(b: &[u8], mut i: usize, e: usize, pairs: bool, out: &mut Vec<u16>) {
    while i < e {
        if pairs && b[i] == b'"' { out.push(34); i += 2; continue; }
        let (c, l) = decode_at(b, i);
        if c >= 0x10000 { let v = c - 0x10000; out.push(0xD800 + (v >> 10) as u16); out.push(0xDC00 + (v & 0x3FF) as u16); } else { out.push(c as u16); }
        i += l;
    }
}
/// JS の \s
fn js_space(c: u16) -> bool { matches!(c, 9..=13 | 0x20 | 0xA0 | 0x1680 | 0x2000..=0x200A | 0x2028 | 0x2029 | 0x202F | 0x205F | 0x3000 | 0xFEFF) }
/// textTable の maybeNum (数の正規表現を試す字か)
fn maybe_num(c: u16) -> bool {
    (48..=57).contains(&c) || c == 43 || c == 45 || c <= 32 || c == 0xA0 || c == 0x1680 || (0x2000..=0x200A).contains(&c) ||
        c == 0x2028 || c == 0x2029 || c == 0x202F || c == 0x205F || c == 0x3000 || c == 0xFEFF
}
/// /^\s*[-+]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?:[eE][-+]?\d+)?%?\s*$/
fn is_num(v: &[u16]) -> bool {
    let d = |i: usize| v.get(i).is_some_and(|&c| (48..=57).contains(&c));
    let mut i = 0;
    while i < v.len() && js_space(v[i]) { i += 1; }
    if i < v.len() && (v[i] == 43 || v[i] == 45) { i += 1; }
    // 整数の部分の終わりの候補 (1 つ目の選択肢 → 2 つ目の選択肢の順)
    let rest = |mut j: usize| -> bool {
        if v.get(j) == Some(&46) && d(j + 1) { j += 1; while d(j) { j += 1; } }
        if matches!(v.get(j), Some(&69) | Some(&101)) {
            let mut k = j + 1;
            if matches!(v.get(k), Some(&43) | Some(&45)) { k += 1; }
            if d(k) { j = k; while d(j) { j += 1; } }
        }
        if v.get(j) == Some(&37) { j += 1; }
        while j < v.len() && js_space(v[j]) { j += 1; }
        j == v.len()
    };
    // \d{1,3}(?:,\d{3})+
    let mut l = 0;
    while d(i + l) { l += 1; }
    if (1..=3).contains(&l) && v.get(i + l) == Some(&44) {
        let mut j = i + l;
        let mut ends = Vec::new();
        while v.get(j) == Some(&44) && d(j + 1) && d(j + 2) && d(j + 3) { j += 4; ends.push(j); }
        for &e in ends.iter().rev() { if rest(e) { return true; } }
    }
    // \d+ (短くしても後ろは数字で始まれないので、いちばん長い所だけ)
    l > 0 && rest(i + l)
}

/// 区切りを当てる (guessDelimiter): 先頭 20,000 単位の先頭 30 行のタブ・カンマ・セミコロンの数
fn guess(b: &[u8]) -> u16 {
    let (mut u, mut i, mut line) = (0usize, 0usize, 0usize);
    let (mut t, mut c, mut s) = (0usize, 0usize, 0usize);
    while i < b.len() && u < 20000 && line < 30 {
        let x = b[i];
        match x {
            b'\t' => t += 1, b',' => c += 1, b';' => s += 1,
            b'\r' => { line += 1; if b.get(i + 1) == Some(&b'\n') && u + 1 < 20000 { i += 1; u += 1; } }
            b'\n' => line += 1,
            _ => {}
        }
        u += units(x);
        i += 1;
    }
    if t > c && t >= s { 9 } else if s > c * 2 { 59 } else { 44 }
}

/// csv_parse: p から n バイト (UTF-8)。skip は頭の U+FEFF を外すか (textTable)、delim は区切りの字 (UTF-16 の単位。-1 は区切らない、-2 は当てる)、
/// info は textTable のセルの見分けを作るか。返り値は区切りの字。
/// OUT_I32 = セルごとに [頭, 引用の中の終わり (引用でなければ -1), 終わり, 見分け]。見分けは 1 数・2 欄の中の改行・4 「""」がある、8 ビットから上は行の数。
/// OUT_F64 = [行の数, cut, unclosed, 列の幅の数, 幅…, 行ごとのセルの数…]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn csv_parse(p: *const u8, n: usize, skip: u32, delim: i32, max_cells: f64, info: u32) -> i32 { unsafe {
    let b = bytes(p, n);
    let dc: i32 = if delim == -2 { guess(b) as i32 } else { delim };
    let mut i = 0usize; let mut u = 0usize;   // バイトと UTF-16 の位置
    if skip == 1 && b.len() >= 3 && b[0] == 0xEF && b[1] == 0xBB && b[2] == 0xBF { i = 3; u = 1; }
    let dch: Option<(u32, usize)> = if dc < 0 { None } else { Some((dc as u32, 0)) };
    let _ = &dch;
    let is_delim = |i: usize| -> Option<usize> {
        let (d, _) = dch?;
        if b[i] >= 0x80 && b[i] < 0xC0 { return None; }   // 字の途中
        if d < 0x80 { if b[i] as u32 == d { Some(1) } else { None } }
        else { let (c, l) = decode_at(b, i); if c == d { Some(l) } else { None } }
    };
    let mut cells: Vec<i32> = Vec::with_capacity((b.len() / 4).min(max_cells as usize * 4 + 4));
    let mut rows: Vec<f64> = Vec::new();
    let mut widths: Vec<f64> = Vec::new();
    let (mut row_len, mut total) = (0usize, 0usize);
    let mut unclosed = 0usize;
    let mut cut = false;
    let mut buf: Vec<u16> = Vec::new();
    let mut row_w: Vec<(usize, usize)> = Vec::new();
    let commit = |row_w: &mut Vec<(usize, usize)>, widths: &mut Vec<f64>| {
        for &(ci, w) in row_w.iter() {
            if widths.len() <= ci { widths.resize(ci + 1, f64::NAN); }
            if !(widths[ci] >= w as f64) { widths[ci] = w as f64; }
        }
        row_w.clear();
    };
    // fieldEnd: 区切り・改行の手前まで (バイトと単位)。区切りが ASCII なら 8 バイトずつ見る
    let ad: u8 = if (0..0x80).contains(&dc) { dc as u8 } else { 10 };
    let field_end = |mut i: usize, mut u: usize| -> (usize, usize) {
        if dc < 0x80 {
            let (m1, m2, m3) = (splat(ad), splat(10), splat(13));
            while i + 8 <= b.len() {
                let w = u64::from_le_bytes(b[i..i + 8].try_into().unwrap());
                if has_zero(w ^ m1) | has_zero(w ^ m2) | has_zero(w ^ m3) != 0 { break; }
                u += units8(w); i += 8;
            }
            while i < b.len() { let x = b[i]; if x == ad || x == 10 || x == 13 { break; } u += units(x); i += 1; }
            return (i, u);
        }
        while i < b.len() { let x = b[i]; if x == b'\n' || x == b'\r' || is_delim(i).is_some() { break; } u += units(x); i += 1; }
        (i, u)
    };
    // 次の「"」まで
    let quote_end = |mut k: usize, mut ku: usize| -> (usize, usize) {
        let m = splat(b'"');
        while k + 8 <= b.len() {
            let w = u64::from_le_bytes(b[k..k + 8].try_into().unwrap());
            if has_zero(w ^ m) != 0 { break; }
            ku += units8(w); k += 8;
        }
        while k < b.len() && b[k] != b'"' { ku += units(b[k]); k += 1; }
        (k, ku)
    };
    'outer: while i < b.len() {
        let (a_b, a_u) = (i, u);
        let (mut inner_b, mut inner_u, mut pairs, mut quoted) = (0usize, -1i64, false, false);
        if b[i] == b'"' {
            quoted = true;
            let mut j = i + 1; let mut ju = u + 1;
            loop {
                // 次の " (単位も数える)
                let (k, ku) = quote_end(j, ju);
                if k >= b.len() { j = k; ju = ku; inner_b = k; inner_u = ku as i64; unclosed = rows.len() + 1; break; }
                if b.get(k + 1) == Some(&b'"') { pairs = true; j = k + 2; ju = ku + 2; continue; }
                inner_b = k; inner_u = ku as i64;
                j = k + 1; ju = ku + 1;
                break;
            }
            let (e, eu) = field_end(j, ju);
            i = e; u = eu;
        } else {
            let (e, eu) = field_end(i, u);
            i = e; u = eu;
        }
        // add
        if total + row_len >= max_cells as usize { cut = true; break 'outer; }
        let mut kind = 0i32;
        if info != 0 {
            // 値 (引用の中の「""」を「"」に、閉じた後ろの字を足したもの)
            let empty = if quoted { inner_b == a_b + 1 && i == inner_b + if inner_b < b.len() { 1 } else { 0 } } else { i == a_b };
            if !empty {
                let first: u16 = if quoted { if inner_b > a_b + 1 { if b[a_b + 1] == b'"' { 34 } else { first_unit(b, a_b + 1) } } else if inner_b + 1 < i { first_unit(b, inner_b + 1) } else { 0 } } else { first_unit(b, a_b) };
                let has_nl = quoted && b[a_b + 1..inner_b].iter().any(|&x| x == b'\n' || x == b'\r');
                let need = maybe_num(first) || has_nl || rows.len() < 2000;
                if need {
                    buf.clear();
                    if quoted { push_units(b, a_b + 1, inner_b, pairs, &mut buf); if inner_b < i { push_units(b, inner_b + 1, i, false, &mut buf); } }
                    else { push_units(b, a_b, i, false, &mut buf); }
                    if maybe_num(first) && is_num(&buf) { kind |= 1; }
                    if has_nl {
                        // \r\n? を \n に
                        let mut v2: Vec<u16> = Vec::with_capacity(buf.len());
                        let mut k = 0;
                        while k < buf.len() { if buf[k] == 13 { v2.push(10); if buf.get(k + 1) == Some(&10) { k += 1; } } else { v2.push(buf[k]); } k += 1; }
                        buf = v2;
                        let lines = (buf.iter().filter(|&&c| c == 10).count() + 1).min(200);
                        kind = 2 | ((lines as i32) << 8);
                    }
                    if rows.len() < 2000 {
                        let mut w = 0usize;
                        for &c in buf.iter() { if w >= 80 { break; } w += if c > 0xFF { 2 } else { 1 }; }
                        row_w.push((row_len, w));   // 行が表に入ったときに列の幅へ (上限で止めた行は入れない)
                    }
                }
            }
        }
        if pairs { kind |= 4; }
        cells.push(a_u as i32); cells.push(if quoted { inner_u as i32 } else { -1 }); cells.push(u as i32); cells.push(kind);
        row_len += 1;
        if i >= b.len() { break; }
        if let Some(l) = is_delim(i) {
            i += l; u += if l == 4 { 2 } else { 1 };
            if i >= b.len() {
                if total + row_len >= max_cells as usize { cut = true; break 'outer; }
                cells.push(u as i32); cells.push(-1); cells.push(u as i32); cells.push(0);
                row_len += 1;
            }
            continue;
        }
        if b[i] == b'\r' && b.get(i + 1) == Some(&b'\n') { i += 1; u += 1; }
        i += 1; u += 1;
        rows.push(row_len as f64);
        commit(&mut row_w, &mut widths);
        total += row_len;
        row_len = 0;
    }
    if cut {
        // 今の行は入れない
        cells.truncate(total * 4);
    } else if row_len > 0 { rows.push(row_len as f64); commit(&mut row_w, &mut widths); }
    let mut f = vec![rows.len() as f64, cut as u32 as f64, unclosed as f64, widths.len() as f64];
    f.extend(widths.iter().map(|w| if w.is_nan() { 0.0 } else { *w }));
    f.extend(rows);
    OUT_F64 = f;
    OUT_I32 = cells;
    dc
}}
fn first_unit(b: &[u8], i: usize) -> u16 {   // 位置 i の字の、UTF-16 での最初の単位
    let (c, _) = decode_at(b, i);
    if c >= 0x10000 { 0xD800 + ((c - 0x10000) >> 10) as u16 } else { c as u16 }
}
