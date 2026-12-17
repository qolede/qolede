// 【追加 0.6346】テキストの DXF を群コードと値の行の組に分ける所 (src/cad-engine/dxf.ts の DxfReader.tokenizeText。0.598〜0.6345 は
// TypeScript だけ) の、行を探して空白を落とし群コードを数にする部分。文字列 (値) を作るのは JS の側 (text.slice) で、ここは
// 位置 (JS の文字列の UTF-16 の位置) だけを返す。ファイルのバイトを区切って何度も呼ぶ (1 回に max_pairs 組まで)。
//
// 文字コード (mode): 0 = 1 バイト 1 文字 (windows-1252 など)、1 = UTF-8 (正しい並びのときだけ)、2 = Shift_JIS (WHATWG の読み方で
// 1 文字 1 単位になるとき。食い違えば全体の長さが合わず、呼ぶ側が TypeScript の版に戻る)。
// 空白を落とすのは ASCII の空白 (タブ・VT・FF・CR・空白) だけ。端が ASCII でない文字なら「分からない」として JS が trim() する。
// 群コードは数字だけ (と前の -) の 1〜9 桁のときだけ数にし、ほか (16 進の 0x・後ろに文字・-0 など) は JS が parseInt() する。
//
// 1 組の記録は i32 が 8 つ: 群コード、印 (1 = 群コードを数にした、2 = 値の空白を落とした位置が分かる、4 = 値の行がある)、
// 群コードの行の始めと終わり、値の行の始めと終わり (行末の CR を 1 つ除く)、値の空白を落とした始めと終わり。
// 群コードの行が ASCII の空白だけの組は JS と同じく飛ばすので記録しない。最後に i32 を 2 つ足す: 読んだ UTF-16 の単位の数、組の数。
use crate::{bytes, set_result, CONSUMED};

#[inline]
fn ascii_ws(b: u8) -> bool { b == 9 || b == 11 || b == 12 || b == 13 || b == 32 }

/// 1 行 (行末の LF の手前まで) を見た結果: 行の単位の数 (CR 込み)、CR を除いた終わりの単位、空白を落とした始めと終わりの単位、
/// 端が ASCII で分かるか、ASCII の空白だけか、空白を落とした所のバイトの位置
struct Line { total_u: u32, end_u: u32, ts: u32, te: u32, known: bool, empty: bool, ascii_lo: usize, ascii_hi: usize }

/// 文字 1 つのバイト数と UTF-16 の単位の数
#[inline]
fn char_len(s: &[u8], i: usize, end: usize, mode: u32) -> (usize, u32) {
    let b = s[i];
    if b < 0x80 || mode == 0 { return (1, 1); }
    if mode == 1 {
        return if b >= 0xF0 { (4.min(end - i), 2) } else if b >= 0xE0 { (3.min(end - i), 1) } else { (2.min(end - i), 1) };
    }
    // Shift_JIS: 先のバイト 0x81〜0x9F・0xE0〜0xFC の後に 0x40〜0x7E・0x80〜0xFC が来れば 2 バイトで 1 文字
    if ((0x81..=0x9F).contains(&b) || (0xE0..=0xFC).contains(&b)) && i + 1 < end {
        let t = s[i + 1];
        if (0x40..=0x7E).contains(&t) || (0x80..=0xFC).contains(&t) { return (2, 1); }
    }
    (1, 1)
}

/// s[from..to] を 1 行として見る (to は LF の位置か終わり)。u は行の始めの単位。ASCII だけの行 (ほとんどの行) は両端から空白を落とすだけ
fn scan_line(s: &[u8], from: usize, to: usize, u: u32, mode: u32, ascii: bool) -> Line {
    if !ascii { return scan_line_slow(s, from, to, u, mode); }
    let n = (to - from) as u32;
    let end_u = if to > from && s[to - 1] == 13 { u + n - 1 } else { u + n };
    let (mut a, mut b) = (from, to);
    while a < b && ascii_ws(s[a]) { a += 1; }
    while b > a && ascii_ws(s[b - 1]) { b -= 1; }
    if a == b { return Line { total_u: n, end_u, ts: u, te: u, known: true, empty: true, ascii_lo: from, ascii_hi: from }; }
    Line { total_u: n, end_u, ts: u + (a - from) as u32, te: u + (b - from) as u32, known: true, empty: false, ascii_lo: a, ascii_hi: b }
}
/// 行の終わり (LF の位置) を探し、行が ASCII だけかも返す。見つからなければ None
#[inline]
fn find_lf(s: &[u8], from: usize) -> Option<(usize, bool)> {
    let mut hi = 0u8;
    for (k, &c) in s[from..].iter().enumerate() {
        if c == 10 { return Some((from + k, hi < 0x80)); }
        hi |= c;
    }
    None
}
fn ascii_only(s: &[u8]) -> bool { s.iter().fold(0u8, |a, &c| a | c) < 0x80 }

fn scan_line_slow(s: &[u8], from: usize, to: usize, u: u32, mode: u32) -> Line {
    // 行末の CR を 1 つ除くのは終わりの単位だけ (JS: 行が空でなく、最後が CR なら)。CR は 1 バイト 1 単位で、空白として落とす
    let mut i = from;
    let mut cu = u;
    let (mut first_u, mut first_b, mut first_ascii) = (u32::MAX, 0usize, true);
    let (mut last_end_u, mut last_end_b, mut last_ascii) = (u, from, true);
    while i < to {
        let (nb, nu) = char_len(s, i, to, mode);
        let b = s[i];
        if !(nb == 1 && b < 0x80 && ascii_ws(b)) {
            let is_ascii = nb == 1 && b < 0x80;
            if first_u == u32::MAX { first_u = cu; first_b = i; first_ascii = is_ascii; }
            last_end_u = cu + nu; last_end_b = i + nb; last_ascii = is_ascii;
        }
        i += nb; cu += nu;
    }
    let total_u = cu - u;
    let end_u = if to > from && s[to - 1] == 13 { cu - 1 } else { cu };
    if first_u == u32::MAX { return Line { total_u, end_u, ts: u, te: u, known: true, empty: true, ascii_lo: from, ascii_hi: from }; }
    Line { total_u, end_u, ts: first_u, te: last_end_u, known: first_ascii && last_ascii, empty: false, ascii_lo: first_b, ascii_hi: last_end_b }
}

/// 群コードを数に (数字だけ 1〜9 桁、前に - があってもよいが -0 は除く)
fn simple_code(s: &[u8], lo: usize, hi: usize) -> Option<i32> {
    let (neg, a) = if lo < hi && s[lo] == b'-' { (true, lo + 1) } else { (false, lo) };
    let n = hi - a;
    if n == 0 || n > 9 { return None; }
    let mut v: i32 = 0;
    for &c in &s[a..hi] { if !c.is_ascii_digit() { return None; } v = v * 10 + (c - b'0') as i32; }
    if neg { if v == 0 { None } else { Some(-v) } } else { Some(v) }
}

/// data (len バイト) から組を max_pairs 組まで。last = 1 ならファイルの終わりまで (最後の行は LF が無くても 1 行)。
/// skip_bom = 1 なら先頭の UTF-8 の BOM を単位に数えない (JS の TextDecoder が落とすので)
#[no_mangle]
pub unsafe extern "C" fn dxf_lines(data: *const u8, len: usize, last: u32, mode: u32, max_pairs: usize, skip_bom: u32) -> u32 {
    let s = bytes(data, len);
    let mut out: Vec<u8> = Vec::with_capacity((max_pairs.min(len / 4 + 1) * 8 + 2) * 4);
    let mut pos = 0usize;
    let mut u: u32 = 0;
    if skip_bom == 1 && len >= 3 && s[0] == 0xEF && s[1] == 0xBB && s[2] == 0xBF { pos = 3; }
    let mut pairs = 0usize;
    // 行の終わり: (LF の位置, LF があるか, ASCII だけか)。終わりの区切りでは len (LF の無い最後の行)。区切りの途中で LF が無ければ None (次の区切りへ)
    let line_end = |from: usize| -> Option<(usize, bool, bool)> {
        match find_lf(s, from) { Some((k, a)) => Some((k, true, a)), None => if last == 1 { Some((len, false, ascii_only(&s[from.min(len)..]))) } else { None } }
    };
    while pairs < max_pairs {
        if pos > len || (pos == len && last == 0) { break; }
        let Some((ce, c_lf, c_ascii)) = line_end(pos) else { break; };
        // 値の行: 群コードの行の後に続きがあれば (JS: at <= text.length)
        let has_val = c_lf;
        let ve_opt = if has_val { match line_end(ce + 1) { Some(x) => Some(x), None => break } } else { None };
        let cl = scan_line(s, pos, ce, u, mode, c_ascii);
        // 単位の位置を進める: 群コードの行の全体 (CR 込み) と LF
        let mut next_u = u + cl.total_u + if c_lf { 1 } else { 0 };
        let mut next_pos = if c_lf { ce + 1 } else { len + 1 };
        let mut rec = [0i32; 8];
        rec[2] = u as i32; rec[3] = cl.end_u as i32;
        if let Some((ve, v_lf, v_ascii)) = ve_opt {
            let vl = scan_line(s, next_pos, ve, next_u, mode, v_ascii);
            rec[4] = next_u as i32; rec[5] = vl.end_u as i32;
            rec[6] = vl.ts as i32; rec[7] = vl.te as i32;
            rec[1] |= 4;
            if vl.known { rec[1] |= 2; }
            next_u += vl.total_u + if v_lf { 1 } else { 0 };
            next_pos = if v_lf { ve + 1 } else { len + 1 };
        }
        if !(cl.empty) {
            if cl.known { if let Some(c) = simple_code(s, cl.ascii_lo, cl.ascii_hi) { rec[0] = c; rec[1] |= 1; } }
            for x in rec { out.extend_from_slice(&x.to_le_bytes()); }
        }
        pairs += 1;
        pos = next_pos; u = next_u;
    }
    out.extend_from_slice(&(u as i32).to_le_bytes());
    out.extend_from_slice(&(pairs as i32).to_le_bytes());
    CONSUMED = pos.min(len);
    set_result(out);
    0
}

/// Shift_JIS のバイトを、dxf_lines と同じ数え方で UTF-16 の単位に数える (呼ぶ側が TextDecoder の文字列の長さと比べ、
/// 合わなければ dxf_lines を使わない)。last = 0 なら、終わりの 2 バイト文字の先のバイトは次の区切りに回す (CONSUMED が読んだバイト数)
#[no_mangle]
pub unsafe extern "C" fn dxf_sjis_units(data: *const u8, len: usize, last: u32) -> f64 {
    let s = bytes(data, len);
    let (mut i, mut u) = (0usize, 0f64);
    while i < len {
        if last == 0 && i + 1 == len && s[i] >= 0x80 { break; }
        let (nb, nu) = char_len(s, i, len, 2);
        i += nb; u += nu as f64;
    }
    CONSUMED = i;
    u
}
