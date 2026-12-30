// 【追加 0.11281】DWG の R2004 形式 (R2004・R2010 以降) のページの表 (仕様書 4.4) と区画の表 (4.5) の読み、
//   ページを区画に並べるときの置き方の見分け (R2007 の区画の表とも共通)。0.11271 までの src/cad-engine/dwg-helpers.ts の
//   readPageMap・readR2004DataSections の表の読み・assemblePages の見分けを写した (写しは tests/unit/ref/dwg-maps-ts.ts)。
//   展開 (dwg_lz77) とページのつなぎ (バイトの写し) は JS が呼ぶ。

fn i32_at(u: &[u8], p: usize) -> i32 { i32::from_le_bytes(u[p..p + 4].try_into().unwrap()) }   // 位置 p の符号つき 32 ビット整数 (リトルエンディアン)
fn u64_at(u: &[u8], p: usize) -> f64 { u64::from_le_bytes(u[p..p + 8].try_into().unwrap()) as f64 }   // Number(BigInt) と同じく近い方に丸める

/// ページの表。(番号 RL・大きさ RL) を並べ、番号が 0 以下 (空き) なら 16 バイト続く。位置は 0x100 から大きさを足していく。
/// 大きさが 0 以下、または位置がファイルの終わり (file_len) に届いたところで打ち切る。OUT_F64 = (番号, 位置, 大きさ) × ページの数
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dwg_page_map(ptr: *const u8, n: usize, file_len: f64) { unsafe {
    let u = if n == 0 { &[][..] } else { std::slice::from_raw_parts(ptr, n) };
    let o = &mut *(&raw mut crate::OUT_F64);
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
}}

/// 区画の表。先頭の RL が区画の数、20 バイト目から区画ごとに 96 バイト (大きさ 8・ページの数 4・展開後の最大 4・…・圧縮 4・…・暗号 4・名前 64)
/// と、ページごとに 16 バイト (番号 RL・圧縮後の大きさ RL・始まりの位置 8)。
/// OUT_F64 = [状態, 区画の数 m, 区画ごとに (大きさ, ページの数 c, 展開後の最大, 圧縮, 暗号, 名前の字数, (番号, 大きさ, 始まり) × c)]。
/// 名前 (NUL まで、windows-1252) は RESULT に UTF-16 LE で続けて置く。
/// 状態 0 = 読めた、1 = m 個の後ろの区画のページの数が正しくない (FormatError)、2 = 表が 4 バイトに足りない (DataView の RangeError)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dwg_sec_map(ptr: *const u8, n: usize) { unsafe {
    let u = if n == 0 { &[][..] } else { std::slice::from_raw_parts(ptr, n) };
    let o = &mut *(&raw mut crate::OUT_F64);
    o.clear();
    let (st, secs) = sec_map(u);
    o.extend_from_slice(&[st as f64, secs.len() as f64]);
    let mut names: Vec<u16> = Vec::new();
    for s in &secs {
        o.extend_from_slice(&[s.size, s.pages.len() as f64, s.max_dec, s.comp, s.enc, s.name.len() as f64]);
        names.extend_from_slice(&s.name);
        for q in &s.pages { o.extend_from_slice(q); }
    }
    crate::set_result(names.iter().flat_map(|c| c.to_le_bytes()).collect());
}}
/// 区画の表の 1 区画 (大きさ・展開後の最大・圧縮・暗号・名前 (UTF-16)・(番号, 圧縮後の大きさ, 始まり) × ページ)
pub(crate) struct Sec { pub size: f64, pub max_dec: f64, pub comp: f64, pub enc: f64, pub name: Vec<u16>, pub pages: Vec<[f64; 3]> }
/// 【変更 0.11461】区画の表の読みの中身 (dwg_r2004.rs も使う)。状態は dwg_sec_map と同じ
pub(crate) fn sec_map(u: &[u8]) -> (i32, Vec<Sec>) {
    let mut out = Vec::new();
    if u.len() < 4 { return (2, out); }
    let num = i32_at(u, 0);
    let (mut pos, mut i, mut st) = (20usize, 0i32, 0);
    while i < num && pos + 96 <= u.len() {
        let sec_size = u64_at(u, pos);
        let count = i32_at(u, pos + 8);
        let (max_dec, comp, enc) = (i32_at(u, pos + 12), i32_at(u, pos + 20), i32_at(u, pos + 28));
        let nb = &u[pos + 32..pos + 96];
        let len = nb.iter().position(|&b| b == 0).unwrap_or(nb.len());
        let name = crate::base::textdec::decode16(encoding_rs::WINDOWS_1252, &nb[..len], false).unwrap_or_default();
        pos += 96;
        if count < 0 || pos as u64 + count as u64 * 16 > u.len() as u64 { st = 1; break; }
        let mut pages = Vec::with_capacity(count as usize);
        for _ in 0..count {
            pages.push([i32_at(u, pos) as f64, i32_at(u, pos + 4) as f64, u64_at(u, pos + 8)]);
            pos += 16;
        }
        out.push(Sec { size: sec_size, max_dec: max_dec as f64, comp: comp as f64, enc: enc as f64, name, pages });
        i += 1;
    }
    (st, out)
}

fn safe_int(v: f64) -> bool { v.is_finite() && v.trunc() == v && v.abs() <= 9007199254740991.0 }   // JS で正確に表せる整数か

/// ページを区画に並べるときの置き方。p = (始まりの位置, 展開後の長さ) × n、size = 区画の大きさ、max = DWG_SECTION_BYTES。
/// 位置が後ろへ進み (重ならず)、全体が max 以下で、書かれていない (0 の) 所が中身の 15 倍と 1 MiB の大きい方を越えなければ、位置に置いて
/// size (正の整数のとき) か終わりまでで切る。返すのは置いたときの長さ、並んだ順につなぐときは -1
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dwg_assemble_len(p: *const f64, n: usize, size: f64, max: f64) -> f64 { unsafe {
    let a = if n == 0 { &[][..] } else { std::slice::from_raw_parts(p, n * 2) };
    assemble_len(a, size, max)
}}
/// 【変更 0.11411】置き方の見分けの中身 (a = (始まり, 長さ) × ページ。dwg_r2007.rs も使う)
pub(crate) fn assemble_len(a: &[f64], size: f64, max: f64) -> f64 {
    let n = a.len() / 2;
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
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dwg_r2007_fh(ptr: *const u8, n: usize) { unsafe {
    let u = if n == 0 { &[][..] } else { std::slice::from_raw_parts(ptr, n) };
    let o = &mut *(&raw mut crate::OUT_F64);
    o.clear();
    match r2007_fh_vals(u) { Some(v) => { o.push(0.0); o.extend_from_slice(&v); } None => o.push(1.0) }
}}
/// 【変更 0.11411】ファイルの頭の値 (dwg_r2007.rs も使う)
pub(crate) fn r2007_fh_vals(u: &[u8]) -> Option<Vec<f64>> { [56usize, 80, 88, 24, 192, 176, 200, 216].iter().map(|&p| i64_at(u, p)).collect() }

/// 【追加 0.11332】R2007 のページの表 (大きさ RLL・番号 RLL の組)。位置は 0x480 から大きさを足していく。大きさが 0 以下、または位置がファイルの
/// 終わり (file_len) に届いたところで打ち切る。番号が正のページだけを返す。OUT_F64 = [状態 (0 読めた・1 組が途中で切れた = RangeError), (番号, 位置, 大きさ) × ページ]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dwg_r2007_pages(ptr: *const u8, n: usize, file_len: f64) { unsafe {
    let u = if n == 0 { &[][..] } else { std::slice::from_raw_parts(ptr, n) };
    let o = &mut *(&raw mut crate::OUT_F64);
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
}}

/// 【追加 0.11332】R2007 の区画の表。区画ごとに 64 バイト (大きさ・…・暗号・…・名前の長さ・…・符号の形・ページの数、どれも RLL)、名前 (UTF-16LE、
/// NUL を除く)、ページごとに 56 バイト (区画の中の位置・…・番号・展開後・圧縮後)。名前の長さが 0〜1024 の外なら打ち切る。
/// n は表の長さ、nb はその後ろに続くバイトも入れた長さ (前の TS は名前を表の外でも置き場の中なら読んだ)。
/// OUT_F64 = [状態 (0 読めた・1 途中で切れた = DataView の RangeError・2 名前が置き場の外 = 型つき配列の RangeError、長さを最後に足す), 区画の数 m, 区画ごとに (大きさ, 暗号が 1 か, 符号の形, 名前の字数, ページの数 c, (位置, 番号, 展開後, 圧縮後) × c)]。
/// 名前は RESULT に UTF-16 LE で続けて置く
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dwg_r2007_secs(ptr: *const u8, n: usize, nb: usize) { unsafe {
    let all = if nb == 0 { &[][..] } else { std::slice::from_raw_parts(ptr, nb) };
    let u = &all[..n.min(nb)];
    let o = &mut *(&raw mut crate::OUT_F64);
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
        let name: Vec<u16> = crate::base::textdec::decode16(encoding_rs::UTF_16LE, &all[p..p + nl], false).unwrap_or_default().into_iter().filter(|&c| c != 0).collect();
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
}}

/// 【追加 0.11361】R13〜R2000 のファイルの頭 (0.11332 までの Dwg2000Parser.readFileHeader の前半)。0x13 の文字コード RS、0x15 の数 RL、0x19 から
/// 9 バイトずつ (番号 RC・位置 RL・大きさ RL) を 16 個まで (同じ番号は後ろが勝つ)。区画 0 (図面の変数)・1 (クラス)・2 (オブジェクトの表) の範囲を
/// ファイルの終わり (file_len。u は先頭の 0xA9 バイトだけでよい) で切って返す。OUT_F64 = [状態 (0 読めた・1 0x40 バイトに足りない), 文字コード, (始まり, 終わり) × 3 (無ければ -1, -1)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dwg_r2000_locs(ptr: *const u8, n: usize, file_len: f64) { unsafe {
    let u = if n == 0 { &[][..] } else { std::slice::from_raw_parts(ptr, n) };
    let o = &mut *(&raw mut crate::OUT_F64);
    o.clear();
    if u.len() < 0x40 { o.push(1.0); return; }
    let cp = i16::from_le_bytes([u[0x13], u[0x14]]) as f64;
    let cnt = i32_at(u, 0x15);
    let rl = |p: usize| u32::from_le_bytes(u[p..p + 4].try_into().unwrap()) as f64;
    let mut sec: [Option<(f64, f64)>; 256] = [None; 256];
    let mut i = 0i32;
    while i < cnt && i < 16 {
        let p = 0x19 + i as usize * 9;
        if p + 9 > u.len() { break; }
        sec[u[p] as usize] = Some((rl(p + 1), rl(p + 5)));
        i += 1;
    }
    o.extend_from_slice(&[0.0, cp]);
    for no in 0..3 {
        match sec[no] {
            Some((s, l)) if s < (s + l).min(file_len) => o.extend_from_slice(&[s, (s + l).min(file_len)]),
            _ => o.extend_from_slice(&[-1.0, -1.0]),
        }
    }
}}

/// 【追加 0.11361】R2004 形式 (R2004・R2010 以降) のファイルの頭 (0.11332 までの Dwg2004Parser.readFileHeader の文字コードと
/// DwgR2004Container.readContainerMaps の前半)。u はファイルの先頭の 0xEC バイト (短ければそこまで)。0x80 からの 0x6C バイトは
/// 乱数の並び (種 1、×0x343FD + 0x269EC3 の上の 16 ビットの下の 8 ビット) と XOR して隠してある (ファイルの外は 0 と見る)。
/// OUT_F64 = [文字コード (0x15 バイトに足りなければ NaN), 暗号の印 (0x18 の RL の 1、0x1C バイトに足りなければ 0), ページの表の位置 (0x54 の RLL), 区画の表のページの番号 (0x5C の RL)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dwg_r2004_head(ptr: *const u8, n: usize) { unsafe {
    let u = if n == 0 { &[][..] } else { std::slice::from_raw_parts(ptr, n) };
    let o = &mut *(&raw mut crate::OUT_F64);
    o.clear();
    o.push(if u.len() >= 0x15 { i16::from_le_bytes([u[0x13], u[0x14]]) as f64 } else { f64::NAN });
    o.push(if u.len() >= 0x1C && u32::from_le_bytes(u[0x18..0x1C].try_into().unwrap()) & 1 != 0 { 1.0 } else { 0.0 });
    let mut h = [0u8; 0x6C];
    let mut seed: i32 = 1;
    for (i, b) in h.iter_mut().enumerate() {
        seed = seed.wrapping_mul(0x343FD).wrapping_add(0x269EC3);
        *b = u.get(0x80 + i).copied().unwrap_or(0) ^ (((seed as u32) >> 16) & 0xFF) as u8;
    }
    o.push(i64::from_le_bytes(h[0x54..0x5C].try_into().unwrap()) as f64);
    o.push(i32::from_le_bytes(h[0x5C..0x60].try_into().unwrap()) as f64);
}}

/// 【追加 0.11361】R2004 形式のシステムの区画の頭 (0.11332 までの DwgR2004Container.readSystemSection)。u は区画の位置からの 12 バイト (ファイルの外なら
/// 短い)。種類 RL が expected と違えば誤り。OUT_F64 = [状態 (0 読めた・1 ファイルの外 = DataView の RangeError・2 種類が違う), 展開後の大きさ, 圧縮後の大きさ]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dwg_r2004_sys(ptr: *const u8, n: usize, expected: i32) { unsafe {
    let u = if n == 0 { &[][..] } else { std::slice::from_raw_parts(ptr, n) };
    let o = &mut *(&raw mut crate::OUT_F64);
    o.clear();
    if u.len() < 4 { o.push(1.0); return; }
    if i32_at(u, 0) != expected { o.push(2.0); return; }
    if u.len() < 12 { o.push(1.0); return; }
    o.extend_from_slice(&[0.0, i32_at(u, 4) as f64, i32_at(u, 8) as f64]);
}}
