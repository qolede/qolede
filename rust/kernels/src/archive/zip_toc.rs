// 【追加 0.9962】ZIP 書庫の目次の読み (作者の依頼「残りの小さな処理を Rust/WASM に移す」の 2、2026-12-19)。0.9961 までは
// TypeScript (src/common/archive/zip.ts の前の ZipReader._findEocd・_findZip64Locator・listEntries・listEntriesOfBlob の終端の読み・_readCentral・
// _salvageLocal・_zip64Extra・_unicodePath・_mtime と common/archive/crypto.ts の aesInfoOf) で読んでいた。読み方 (壊れた・細工した書庫での
// 振る舞い、件数の上限・足りない件数の数え方も) はそのまま写した:
//   zip_list     : 全体が手元にある書庫の終端レコード (と ZIP64 の記録) から目次を読む (listEntries)
//   zip_tail     : 書庫の終わりの方 (tail) の終端レコードから目次の位置・大きさ・件数 (listEntriesOfBlob)。ZIP64 の記録が tail の外なら位置を返す
//   zip_z64      : ZIP64 の終端の記録 (56 バイト) から件数・目次の大きさ・位置
//   zip_cd_ok    : 目次の位置と大きさが書庫の中にあって上限以下か
//   zip_central  : 目次 (中央ディレクトリ) の 1 件ずつ
//   zip_salvage  : 終端レコードの無い (後ろが欠けた) 書庫を頭からローカルヘッダーの順にたどる
// 1 件は f64 の置き場に REC 個ずつ並べる (名前の文字コードを決めて文字にするのと、DOS の日時をその土地の時刻にするのは JS)。
// 前の TypeScript は tests/unit/ref/zip-toc-ts.ts に凍結し、tests/unit/wasm-kernels-9962.test.ts が壊した書庫で同じ結果かを比べる。
use std::vec::Vec;

/// 1 件の f64 の数: 方式・圧縮後・元・ローカルヘッダーの位置・旗 (1 暗号化、2 UTF-8 の印、4 切れた中身)・CRC・名前の位置・長さ・
/// Unicode Path の位置・長さ (無ければ -1)・日時の種類 (0 無し、1 拡張の時刻 (ミリ秒)、2 DOS の日時)・日時の値 6 つ・AES の版 (無ければ -1)・強さ・方式
#[allow(dead_code)]
pub const REC: usize = 20;

fn u16le(b: &[u8], p: usize) -> u32 { u16::from_le_bytes([b[p], b[p + 1]]) as u32 }   // 位置 p の 16 ビット (リトルエンディアン)
fn u32le(b: &[u8], p: usize) -> u32 { u32::from_le_bytes([b[p], b[p + 1], b[p + 2], b[p + 3]]) }   // 位置 p の 32 ビット
fn u64le(b: &[u8], p: usize) -> u64 { u64::from_le_bytes([b[p], b[p + 1], b[p + 2], b[p + 3], b[p + 4], b[p + 5], b[p + 6], b[p + 7]]) }   // 位置 p の 64 ビット
fn crc32(b: &[u8]) -> u32 { unsafe { crate::codec::crc32::crc32_update(0, b.as_ptr(), b.len()) } }   // CRC-32 を計算する

/// 終端レコードの位置。コメントの長さがちょうどファイルの終わりまでになる候補を採り、無ければ後ろから最初の候補。無ければ -1
fn find_eocd(u8: &[u8]) -> i64 {
    let len = u8.len() as i64;
    let min = (len - (0xFFFF + 22)).max(0);
    let mut first = -1i64;
    let mut i = len - 22;
    while i >= min {
        let k = i as usize;
        if u8[k] == 0x50 && u8[k + 1] == 0x4B && u8[k + 2] == 0x05 && u8[k + 3] == 0x06 {
            if i + 22 + (u8[k + 20] as i64 | (u8[k + 21] as i64) << 8) == len { return i; }
            if first < 0 { first = i; }
        }
        i -= 1;
    }
    first
}
fn find_zip64_locator(u8: &[u8], eocd: i64) -> i64 {   // ZIP64 の終端の目印の位置を探す (無ければ負)
    let mut i = eocd - 20;
    while i >= 0 && i > eocd - 4096 {
        let k = i as usize;
        if u8[k] == 0x50 && u8[k + 1] == 0x4B && u8[k + 2] == 0x06 && u8[k + 3] == 0x07 { return i; }
        i -= 1;
    }
    -1
}

/// 拡張フィールドの ZIP64 (0x0001) の 8 バイト値
fn zip64_extra(b: &[u8], off: usize, len: usize) -> Option<Vec<u64>> {
    let mut p = off;
    let end = off + len;
    while p + 4 <= end {
        let id = u16le(b, p);
        let size = u16le(b, p + 2) as usize;
        if id == 0x0001 {
            let mut vals = Vec::new();
            let mut q = p + 4;
            while q + 8 <= p + 4 + size && q + 8 <= end { vals.push(u64le(b, q)); q += 8; }
            return Some(vals);
        }
        p += 4 + size;
    }
    None
}
/// Info-ZIP の Unicode Path (0x7075)。版 1 で元の名前の CRC-32 が合う最初の欄の UTF-8 の範囲 (文字にするのは JS)
fn unicode_path(b: &[u8], off: usize, len: usize, raw: &[u8]) -> Option<(usize, usize)> {
    let mut q = off;
    let mut crc: Option<u32> = None;
    while q + 4 <= off + len {
        let id = u16le(b, q);
        let size = u16le(b, q + 2) as usize;
        if id == 0x7075 && size >= 5 && q + 4 + size <= off + len && b[q + 4] == 1 && u32le(b, q + 5) == *crc.get_or_insert_with(|| crc32(raw)) {
            return Some((q + 9, size - 5));
        }
        q += 4 + size;
    }
    None
}
/// 更新日時: 拡張の時刻 (0x5455 の更新時刻、UTC) があれば (1, ミリ秒)、無ければ DOS の日時が正しい形なら (2, 年・月・日・時・分・秒)
fn mtime(b: &[u8], time: u32, date: u32, off: usize, len: usize) -> (f64, [f64; 6]) {
    let mut q = off;
    while q + 4 <= off + len {
        let id = u16le(b, q);
        let size = u16le(b, q + 2) as usize;
        if id == 0x5455 && size >= 5 && q + 4 + size <= off + len && (b[q + 4] & 1) != 0 { return (1.0, [u32le(b, q + 5) as f64 * 1000.0, 0.0, 0.0, 0.0, 0.0, 0.0]); }
        q += 4 + size;
    }
    let (y, mo, d, h, mi, sec) = (1980 + (date >> 9), (date >> 5) & 15, date & 31, time >> 11, (time >> 5) & 63, (time & 31) * 2);
    if date == 0 || !(1..=12).contains(&mo) || d < 1 || h > 23 || mi > 59 || sec > 59 { return (0.0, [0.0; 6]); }
    (2.0, [y as f64, mo as f64, d as f64, h as f64, mi as f64, sec as f64])
}
/// WinZip の AES の拡張フィールド 0x9901 (版・強さ・方式)。無い・'AE' でなければ None
fn aes_info(extra: &[u8]) -> Option<(u32, u32, u32)> {
    let mut p = 0;
    while p + 4 <= extra.len() {
        let id = u16le(extra, p);
        let len = u16le(extra, p + 2) as usize;
        if id == 0x9901 && len >= 7 && p + 4 + 7 <= extra.len() {
            let q = p + 4;
            if extra[q + 2] != 0x41 || extra[q + 3] != 0x45 { return None; }
            return Some((u16le(extra, q), extra[q + 4] as u32, u16le(extra, q + 5)));
        }
        p += 4 + len;
    }
    None
}

struct Ent { method: u32, c: f64, u: f64, lho: f64, flags: u32, crc: u32, name: (usize, usize), uni: Option<(usize, usize)>, mt: (f64, [f64; 6]), aes: Option<(u32, u32, u32)> }
fn push(out: &mut Vec<f64>, e: &Ent) {   // 項目 e を出力の数の並びに足す
    let (uo, ul) = e.uni.map_or((-1.0, -1.0), |(o, l)| (o as f64, l as f64));
    let (av, as_, am) = e.aes.map_or((-1.0, 0.0, 0.0), |(a, b, c)| (a as f64, b as f64, c as f64));
    out.extend_from_slice(&[e.method as f64, e.c, e.u, e.lho, e.flags as f64, e.crc as f64, e.name.0 as f64, e.name.1 as f64, uo, ul, e.mt.0]);
    out.extend_from_slice(&e.mt.1);
    out.extend_from_slice(&[av, as_, am]);
}
fn entry_extra(u8: &[u8], name_at: usize, name_len: usize, extra_at: usize, extra_len: usize, flags: u32, method: u32, time: u32, date: u32) -> (Option<(usize, usize)>, (f64, [f64; 6]), Option<(u32, u32, u32)>, (usize, usize)) {   // 項目の追加情報 (Unicode 名など) を読む
    let ne = (name_at + name_len).min(u8.len());
    let ns = name_at.min(ne);
    let raw = &u8[ns..ne];
    let uni = unicode_path(u8, extra_at, extra_len, raw);
    let mt = mtime(u8, time, date, extra_at, extra_len);
    let encrypted = flags & 1 != 0;
    let xe = (extra_at + extra_len).min(u8.len());
    let aes = if encrypted && method == 99 { aes_info(&u8[extra_at.min(xe)..xe]) } else { None };
    (uni, mt, aes, (ns, ne - ns))
}

/// 目次の 1 件ずつ (中身は 0.9961 までの _readCentral のまま)。置き場の頭 4 つは 件数・読まなかった件数・足りない件数・頭からたどったか
fn read_central(u8: &[u8], cd_off: f64, count: f64, max: usize) -> Vec<f64> {
    let mut out: Vec<f64> = vec![0.0; 4];
    let mut n = 0usize;
    let len = u8.len() as f64;
    let mut p = cd_off;   // JS と同じく数で持つ (書庫の外の大きな位置でも)
    let mut i = 0;
    while i < max && p + 46.0 <= len {
        let q = p as usize;
        if u32le(u8, q) != 0x02014b50 { break; }
        let flags = u16le(u8, q + 8);
        let method = u16le(u8, q + 10);
        let mut c = u32le(u8, q + 20) as f64;
        let mut u = u32le(u8, q + 24) as f64;
        let name_len = u16le(u8, q + 28) as usize;
        let extra_len = u16le(u8, q + 30) as usize;
        let cmt_len = u16le(u8, q + 32) as usize;
        let crc = u32le(u8, q + 16);
        let mut lho = u32le(u8, q + 42) as f64;
        let extra_at = q + 46 + name_len;
        let extra_clamped = (extra_len as i64).min(u8.len() as i64 - extra_at as i64).max(0) as usize;
        let (uni, mt, aes, name) = entry_extra(u8, q + 46, name_len, extra_at, extra_clamped, flags, method, u16le(u8, q + 12), u16le(u8, q + 14));
        if (c == 4294967295.0 || u == 4294967295.0 || lho == 4294967295.0)
            && let Some(mut ex) = zip64_extra(u8, extra_at, extra_clamped) {
                if u == 4294967295.0 && !ex.is_empty() { u = ex.remove(0) as f64; }
                if c == 4294967295.0 && !ex.is_empty() { c = ex.remove(0) as f64; }
                if lho == 4294967295.0 && !ex.is_empty() { lho = ex.remove(0) as f64; }
            }
        let f = (flags & 1) | if flags & 0x800 != 0 { 2 } else { 0 };
        push(&mut out, &Ent { method, c, u, lho, flags: f, crc, name, uni, mt, aes });
        n += 1;
        p += (46 + name_len + extra_len + cmt_len) as f64;
        i += 1;
        if n as f64 >= count && count > 0.0 { break; }
    }
    out[0] = n as f64;
    let nf = n as f64;
    if n >= max && p + 4.0 <= len && u32le(u8, p as usize) == 0x02014b50 { out[1] = if count > nf { count - nf } else { 1.0 }; }
    else if count > nf && n < max { out[2] = count - nf; }
    out
}

/// 終端レコードの値 (件数・目次の大きさ・位置) と、ZIP64 の合図があれば locator の位置
fn eocd_values(u8: &[u8], eocd: usize) -> (f64, f64, f64, bool) {
    let count = u16le(u8, eocd + 10);
    let cd_off = u32le(u8, eocd + 16);
    let cd_size = u32le(u8, eocd + 12);
    (count as f64, cd_size as f64, cd_off as f64, cd_off == 0xFFFFFFFF || cd_size == 0xFFFFFFFF || count == 0xFFFF)
}

/// listEntries: 0 = 読めた (置き場に目次)、1 = 終端レコードが無い、2 = ZIP64 の書庫が読めない
#[unsafe(no_mangle)]
pub unsafe extern "C" fn zip_list(data: *const u8, len: usize, max: usize) -> u32 { unsafe {
    let u8 = crate::bytes(data, len);
    let eocd = find_eocd(u8);
    if eocd < 0 { return 1; }
    let (mut count, _size, mut cd_off, z) = eocd_values(u8, eocd as usize);
    if z {
        let loc = find_zip64_locator(u8, eocd);
        if loc < 0 { return 2; }
        let z64 = u64le(u8, loc as usize + 8) as f64;
        if !(z64 >= 0.0 && z64 + 56.0 <= u8.len() as f64) || u32le(u8, z64 as usize) != 0x06064b50 { return 2; }
        count = u64le(u8, z64 as usize + 32) as f64;
        cd_off = u64le(u8, z64 as usize + 48) as f64;
    }
    crate::OUT_F64 = read_central(u8, cd_off, count, max);
    0
}}

/// listEntriesOfBlob の終わりの方 (tail、書庫の tail_start から): 0 = 置き場に [件数, 目次の大きさ, 位置]、1 = 終端レコードが無い、
/// 2 = ZIP64 の書庫が読めない、3 = ZIP64 の記録を読む (置き場に [記録の位置]。tail の中なら [件数, 大きさ, 位置] まで読んで 0)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn zip_tail(data: *const u8, len: usize, tail_start: f64, size: f64) -> u32 { unsafe {
    let t = crate::bytes(data, len);
    let eocd = find_eocd(t);
    if eocd < 0 { return 1; }
    let (count, cd_size, cd_off, z) = eocd_values(t, eocd as usize);
    if !z { crate::OUT_F64 = vec![count, cd_size, cd_off]; return 0; }
    let loc = find_zip64_locator(t, eocd);
    if loc < 0 { return 2; }
    let z64 = u64le(t, loc as usize + 8) as f64;
    if !((0.0..=9007199254740991.0).contains(&z64) && z64 + 56.0 <= size) { return 2; }
    if z64 >= tail_start { return z64_values(&t[(z64 - tail_start) as usize..][..56]); }
    crate::OUT_F64 = vec![z64];
    3
}}
fn z64_values(rec: &[u8]) -> u32 {   // ZIP64 の終端の記録 (署名 0x06064b50) の 3 つの数を出力に出す (不正なら 2、正しければ 0)
    if rec.len() < 56 || u32le(rec, 0) != 0x06064b50 { return 2; }
    unsafe { crate::OUT_F64 = vec![u64le(rec, 32) as f64, u64le(rec, 40) as f64, u64le(rec, 48) as f64]; }
    0
}
/// ZIP64 の終端の記録 (56 バイト) から [件数, 目次の大きさ, 位置]。0 = 読めた、2 = 印が違う
#[unsafe(no_mangle)]
pub unsafe extern "C" fn zip_z64(data: *const u8, len: usize) -> u32 { unsafe { z64_values(crate::bytes(data, len)) }}

/// 目次の位置と大きさが書庫の中にあり、上限 (max) 以下なら 1
#[unsafe(no_mangle)]
pub extern "C" fn zip_cd_ok(cd_off: f64, cd_size: f64, size: f64, max: f64) -> u32 {
    let safe = |v: f64| v.fract() == 0.0 && v.abs() <= 9007199254740991.0;
    (safe(cd_off) && safe(cd_size) && cd_off >= 0.0 && cd_size >= 0.0 && cd_off + cd_size <= size && cd_size <= max) as u32
}

/// 目次 (中央ディレクトリ) を cd_off から count 件 (上限 max) 読む。置き場に目次
#[unsafe(no_mangle)]
pub unsafe extern "C" fn zip_central(data: *const u8, len: usize, cd_off: f64, count: f64, max: usize) -> u32 { unsafe {
    crate::OUT_F64 = read_central(crate::bytes(data, len), cd_off, count, max);
    0
}}

/// 終端レコードの無い書庫を頭からたどった目次 (中身は 0.9961 までの _salvageLocal のまま)。終端レコードがあれば空。
/// with_partial のときは書庫の終わりで切れた最後の 1 件も入れる (旗 4)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn zip_salvage(data: *const u8, len: usize, with_partial: u32, max: usize) -> u32 { unsafe {
    let u8 = crate::bytes(data, len);
    let mut out: Vec<f64> = vec![0.0; 4];
    if find_eocd(u8) >= 0 { crate::OUT_F64 = out; return 0; }
    let mut n = 0usize;
    let mut p = 0usize;
    while n < max && p + 30 <= u8.len() && u32le(u8, p) == 0x04034b50 {
        let flags = u16le(u8, p + 6);
        let method = u16le(u8, p + 8);
        let mut crc = u32le(u8, p + 14);
        let mut c = u32le(u8, p + 18) as f64;
        let mut u = u32le(u8, p + 22) as f64;
        let name_len = u16le(u8, p + 26) as usize;
        let extra_len = u16le(u8, p + 28) as usize;
        let data = p + 30 + name_len + extra_len;
        if data > u8.len() { break; }
        let next: usize;
        let mut partial = false;
        if flags & 0x8 != 0 {
            let mut q = data;
            let mut hit: Option<usize> = None;
            while q + 16 <= u8.len() {
                match u8[q..].iter().position(|&x| x == 0x50) { Some(k) => q += k, None => break }
                if q + 16 > u8.len() { break; }
                if u8[q + 1] == 0x4B && u8[q + 2] == 0x07 && u8[q + 3] == 0x08 && u32le(u8, q + 8) as i64 == q as i64 - data as i64 { hit = Some(q); break; }
                q += 1;
            }
            match hit {
                None => {
                    if with_partial == 0 { break; }
                    partial = true; c = (u8.len() - data) as f64; u = 0.0; next = u8.len();
                }
                Some(h) => { c = (h - data) as f64; crc = u32le(u8, h + 4); u = u32le(u8, h + 12) as f64; next = h + 16; }
            }
        } else {
            if c == 4294967295.0 || u == 4294967295.0 { break; }
            let nx = data as u64 + c as u64;   // wasm32 の usize では 4 GB 近くで回るので u64
            if nx > u8.len() as u64 {
                if with_partial == 0 { break; }
                partial = true; c = (u8.len() - data) as f64; next = u8.len();
            } else { next = nx as usize; }
        }
        let (uni, mt, aes, name) = entry_extra(u8, p + 30, name_len, p + 30 + name_len, extra_len, flags, method, u16le(u8, p + 10), u16le(u8, p + 12));
        let f = (flags & 1) | if flags & 0x800 != 0 { 2 } else { 0 } | if partial { 4 } else { 0 };
        push(&mut out, &Ent { method, c, u, lho: p as f64, flags: f, crc, name, uni, mt, aes });
        n += 1;
        p = next;
        if partial { break; }
    }
    out[0] = n as f64;
    if n > 0 { out[3] = 1.0; }
    crate::OUT_F64 = out;
    0
}}
