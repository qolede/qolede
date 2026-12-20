// 【追加 0.11281】DWG の R2004 形式 (R2004・R2010 以降) のページの表 (仕様書 4.4) と区画の表 (4.5) の読み、
//   ページを区画に並べるときの置き方の見分け (R2007 の区画の表とも共通)。0.11271 までの src/cad-engine/dwg-helpers.ts の
//   readPageMap・readR2004DataSections の表の読み・assemblePages の見分けを写した (写しは tests/unit/ref/dwg-maps-ts.ts)。
//   展開 (dwg_lz77) とページのつなぎ (バイトの写し) は JS が呼ぶ。

fn i32_at(u: &[u8], p: usize) -> i32 { i32::from_le_bytes(u[p..p + 4].try_into().unwrap()) }
fn u64_at(u: &[u8], p: usize) -> f64 { u64::from_le_bytes(u[p..p + 8].try_into().unwrap()) as f64 }   // Number(BigInt) と同じく近い方に丸める

/// ページの表。(番号 RL・大きさ RL) を並べ、番号が 0 以下 (空き) なら 16 バイト続く。位置は 0x100 から大きさを足していく。
/// 大きさが 0 以下、または位置がファイルの終わり (file_len) に届いたところで打ち切る。OUT_F64 = (番号, 位置, 大きさ) × ページの数
#[no_mangle]
pub unsafe extern "C" fn dwg_page_map(ptr: *const u8, n: usize, file_len: f64) {
    let u = if n == 0 { &[][..] } else { std::slice::from_raw_parts(ptr, n) };
    let o = &mut *std::ptr::addr_of_mut!(crate::OUT_F64);
    o.clear();
    let (mut addr, mut pos) = (256.0f64, 0usize);
    while pos + 8 <= u.len() {
        let (id, size) = (i32_at(u, pos), i32_at(u, pos + 4));
        pos += 8;
        if id <= 0 && pos + 16 <= u.len() { pos += 16; }
        if size <= 0 || addr >= file_len { break; }
        o.extend_from_slice(&[id as f64, addr, size as f64]);
        addr += size as f64;
    }
}

/// 区画の表。先頭の RL が区画の数、20 バイト目から区画ごとに 96 バイト (大きさ 8・ページの数 4・展開後の最大 4・…・圧縮 4・…・暗号 4・名前 64)
/// と、ページごとに 16 バイト (番号 RL・圧縮後の大きさ RL・始まりの位置 8)。
/// OUT_F64 = [状態, 区画の数 m, 区画ごとに (大きさ, ページの数 c, 展開後の最大, 圧縮, 暗号, 名前の字数, (番号, 大きさ, 始まり) × c)]。
/// 名前 (NUL まで、windows-1252) は RESULT に UTF-16 LE で続けて置く。
/// 状態 0 = 読めた、1 = m 個の後ろの区画のページの数が正しくない (FormatError)、2 = 表が 4 バイトに足りない (DataView の RangeError)
#[no_mangle]
pub unsafe extern "C" fn dwg_sec_map(ptr: *const u8, n: usize) {
    let u = if n == 0 { &[][..] } else { std::slice::from_raw_parts(ptr, n) };
    let o = &mut *std::ptr::addr_of_mut!(crate::OUT_F64);
    o.clear();
    o.extend_from_slice(&[0.0, 0.0]);
    let mut names: Vec<u16> = Vec::new();
    if u.len() < 4 { o[0] = 2.0; crate::set_result(Vec::new()); return; }
    let num = i32_at(u, 0);
    let (mut pos, mut i, mut m) = (20usize, 0i32, 0u32);
    while i < num && pos + 96 <= u.len() {
        let sec_size = u64_at(u, pos);
        let count = i32_at(u, pos + 8);
        let (max_dec, comp, enc) = (i32_at(u, pos + 12), i32_at(u, pos + 20), i32_at(u, pos + 28));
        let nb = &u[pos + 32..pos + 96];
        let len = nb.iter().position(|&b| b == 0).unwrap_or(nb.len());
        let name = crate::textdec::decode16(encoding_rs::WINDOWS_1252, &nb[..len], false).unwrap_or_default();
        pos += 96;
        if count < 0 || pos as u64 + count as u64 * 16 > u.len() as u64 { o[0] = 1.0; break; }
        o.extend_from_slice(&[sec_size, count as f64, max_dec as f64, comp as f64, enc as f64, name.len() as f64]);
        names.extend_from_slice(&name);
        for _ in 0..count {
            o.extend_from_slice(&[i32_at(u, pos) as f64, i32_at(u, pos + 4) as f64, u64_at(u, pos + 8)]);
            pos += 16;
        }
        m += 1;
        i += 1;
    }
    o[1] = m as f64;
    crate::set_result(names.iter().flat_map(|c| c.to_le_bytes()).collect());
}

fn safe_int(v: f64) -> bool { v.is_finite() && v.trunc() == v && v.abs() <= 9007199254740991.0 }

/// ページを区画に並べるときの置き方。p = (始まりの位置, 展開後の長さ) × n、size = 区画の大きさ、max = DWG_SECTION_BYTES。
/// 位置が後ろへ進み (重ならず)、全体が max 以下で、書かれていない (0 の) 所が中身の 15 倍と 1 MiB の大きい方を越えなければ、位置に置いて
/// size (正の整数のとき) か終わりまでで切る。返すのは置いたときの長さ、並んだ順につなぐときは -1
#[no_mangle]
pub unsafe extern "C" fn dwg_assemble_len(p: *const f64, n: usize, size: f64, max: f64) -> f64 {
    let a = if n == 0 { &[][..] } else { std::slice::from_raw_parts(p, n * 2) };
    let (mut ok, mut end, mut prev, mut tot) = (n > 0, 0.0f64, 0.0f64, 0.0f64);
    for k in 0..n {
        let (st, ln) = (a[2 * k], a[2 * k + 1]);
        if !(safe_int(st) && st >= prev) { ok = false; break; }
        prev = st + ln;
        end = end.max(prev);
    }
    if ok && end > max { ok = false; }
    for k in 0..n { tot += a[2 * k + 1]; }
    if ok && end - tot > (tot * 15.0).max(1048576.0) { ok = false; }
    if !ok { return -1.0; }
    if safe_int(size) && size > 0.0 { size.min(end) } else { end }
}

fn i64_at(u: &[u8], p: usize) -> Option<f64> { if p + 8 > u.len() { None } else { Some(i64::from_le_bytes(u[p..p + 8].try_into().unwrap()) as f64) } }   // getBigInt64 → Number

/// 【追加 0.11332】R2007 のファイルの頭 (展開した 272 バイト) の値 (0.11331 までの Dwg2007Parser.readFileHeader の前半)。OUT_F64 = [状態 (0 読めた・
/// 1 足りない = DataView の RangeError), ページの表の位置・圧縮後・展開後・繰り返し, 区画の表のページの番号・圧縮後・展開後・繰り返し]
#[no_mangle]
pub unsafe extern "C" fn dwg_r2007_fh(ptr: *const u8, n: usize) {
    let u = if n == 0 { &[][..] } else { std::slice::from_raw_parts(ptr, n) };
    let o = &mut *std::ptr::addr_of_mut!(crate::OUT_F64);
    o.clear();
    let v: Option<Vec<f64>> = [56usize, 80, 88, 24, 192, 176, 200, 216].iter().map(|&p| i64_at(u, p)).collect();
    match v { Some(v) => { o.push(0.0); o.extend_from_slice(&v); } None => o.push(1.0) }
}

/// 【追加 0.11332】R2007 のページの表 (大きさ RLL・番号 RLL の組)。位置は 0x480 から大きさを足していく。大きさが 0 以下、または位置がファイルの
/// 終わり (file_len) に届いたところで打ち切る。番号が正のページだけを返す。OUT_F64 = [状態 (0 読めた・1 組が途中で切れた = RangeError), (番号, 位置, 大きさ) × ページ]
#[no_mangle]
pub unsafe extern "C" fn dwg_r2007_pages(ptr: *const u8, n: usize, file_len: f64) {
    let u = if n == 0 { &[][..] } else { std::slice::from_raw_parts(ptr, n) };
    let o = &mut *std::ptr::addr_of_mut!(crate::OUT_F64);
    o.clear();
    o.push(0.0);
    let (mut off, mut i) = (1152.0f64, 0usize);
    while i < u.len() {
        let (Some(s), Some(id)) = (i64_at(u, i), i64_at(u, i + 8)) else { o[0] = 1.0; return };
        if s <= 0.0 || off >= file_len { break; }
        if id > 0.0 { o.extend_from_slice(&[id, off, s]); }
        off += s;
        i += 16;
    }
}

/// 【追加 0.11332】R2007 の区画の表。区画ごとに 64 バイト (大きさ・…・暗号・…・名前の長さ・…・符号の形・ページの数、どれも RLL)、名前 (UTF-16LE、
/// NUL を除く)、ページごとに 56 バイト (区画の中の位置・…・番号・展開後・圧縮後)。名前の長さが 0〜1024 の外なら打ち切る。
/// n は表の長さ、nb はその後ろに続くバイトも入れた長さ (前の TS は名前を表の外でも置き場の中なら読んだ)。
/// OUT_F64 = [状態 (0 読めた・1 途中で切れた = DataView の RangeError・2 名前が置き場の外 = 型つき配列の RangeError、長さを最後に足す), 区画の数 m, 区画ごとに (大きさ, 暗号が 1 か, 符号の形, 名前の字数, ページの数 c, (位置, 番号, 展開後, 圧縮後) × c)]。
/// 名前は RESULT に UTF-16 LE で続けて置く
#[no_mangle]
pub unsafe extern "C" fn dwg_r2007_secs(ptr: *const u8, n: usize, nb: usize) {
    let all = if nb == 0 { &[][..] } else { std::slice::from_raw_parts(ptr, nb) };
    let u = &all[..n.min(nb)];
    let o = &mut *std::ptr::addr_of_mut!(crate::OUT_F64);
    o.clear();
    o.extend_from_slice(&[0.0, 0.0]);
    let mut names: Vec<u16> = Vec::new();
    let (mut p, mut m, mut bad) = (0usize, 0u32, -1.0f64);
    'outer: while p + 64 <= u.len() {
        let g = |q: usize| i64_at(u, q).unwrap();
        let (nlen, pcnt, size, enc, coded) = (i64::from_le_bytes(u[p + 32..p + 40].try_into().unwrap()), g(p + 56), g(p), g(p + 16), g(p + 48));
        p += 64;
        if !(0..=1024).contains(&nlen) { break; }
        let nl = nlen as usize;
        if p + nl > all.len() { o[0] = 2.0; bad = nl as f64; break; }
        let name: Vec<u16> = crate::textdec::decode16(encoding_rs::UTF_16LE, &all[p..p + nl], false).unwrap_or_default().into_iter().filter(|&c| c != 0).collect();
        p += nl;
        let mut pages: Vec<f64> = Vec::new();
        let mut k = 0.0f64;
        while k < pcnt {
            let (Some(a), Some(b), Some(c), Some(d)) = (i64_at(u, p), i64_at(u, p + 16), i64_at(u, p + 24), i64_at(u, p + 32)) else { o[0] = 1.0; break 'outer };
            pages.extend_from_slice(&[a, b, c, d]);
            p += 56;
            k += 1.0;
        }
        o.extend_from_slice(&[size, if enc == 1.0 { 1.0 } else { 0.0 }, coded, name.len() as f64, pages.len() as f64 / 4.0]);
        o.extend_from_slice(&pages);
        names.extend_from_slice(&name);
        m += 1;
    }
    o[1] = m as f64;
    if bad >= 0.0 { o.push(bad); }
    crate::set_result(names.iter().flat_map(|c| c.to_le_bytes()).collect());
}
