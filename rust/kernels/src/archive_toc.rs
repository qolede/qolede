// 【追加 0.9963】ZIP 以外の書庫 (LZH・tar・gz) の目次の読み (作者の依頼「残りの小さな処理を Rust/WASM に移す」の 2 の後半、2026-12-19)。
// 0.9962 までは TypeScript (src/common/archive.ts の lzhHead・lzhEntry・lzhEntries・lzhHeads の頭探し・tarNum・cstr・tarEntries の見出し・
// pax の path 探し・gzName・gunzipMembers) で読んでいた。読み方 (壊れた・細工した書庫での振る舞い、件数の上限の数え方も) はそのまま写した:
//   lzh_find     : 自己解凍の LZH (先頭が MZ) の最初の頭の位置
//   lzh_head     : LZH の中身 1 つの頭 (レベル 0〜3、拡張ヘッダー、名前・フォルダーの 0xFF を / に)
//   lzh_list     : 全体が手元にある LZH の目次 (lzhEntries の並び)
//   tar_head     : tar の 512 バイトの見出し (確かめの値・大きさ・種類・日時・名前と前半の長さ・次の位置)
//   tar_pax      : pax の拡張見出しの path の値の位置
//   gz_name      : gzip の頭の元の名前の位置
//   gz_members   : メンバーが 2 つ以上の gzip をメンバーごとに展開してつなぐ (inflate.rs の展開と crc32.rs を使う)
// 名前を文字にする所 (書庫ごとの文字コードの見分け)・DOS の日時を Date にする所・パスをつなぐ所は JS。
// 前の TypeScript は tests/unit/ref/archive-toc-ts.ts に凍結し、tests/unit/wasm-kernels-9963.test.ts が壊した書庫で同じ結果かを比べる。
use std::vec::Vec;

/// LZH の 1 件の f64 の数: 方式の 5 バイト・展開の種類 (-1 未対応、0 無圧縮、1 -lh1-、2 lh5 の形)・距離の符号の記号の数・ビット数・
/// 詰めた大きさ・元の大きさ・CRC-16 (無ければ -1)・日時の種類 (0 無し、1 DOS の日時 6 つ、2 ミリ秒)・日時の値 6 つ・中身の始まり・
/// 名前の位置・長さ (無ければ -1)・フォルダーの位置・長さ (無ければ -1)。名前とフォルダーのバイトは結果の置き場 (RESULT) に並べる
pub const LREC: usize = 23;

struct Bad;   // 範囲の外を読んだ・形が合わないときの誤り

fn u16le(a: &[u8], i: usize) -> Result<u32, Bad> { if i + 2 > a.len() { return Err(Bad); } Ok(u16::from_le_bytes([a[i], a[i + 1]]) as u32) }   // 位置 i の 16 ビット整数 (リトルエンディアン、範囲外は Bad)
fn u32le(a: &[u8], i: usize) -> Result<u32, Bad> { if i + 4 > a.len() { return Err(Bad); } Ok(u32::from_le_bytes([a[i], a[i + 1], a[i + 2], a[i + 3]])) }   // 位置 i の 32 ビット整数 (リトルエンディアン、範囲外は Bad)

fn head_at(a: &[u8], i: usize) -> bool {   // 位置 i が LZH の見出しの始まりとして正しいか
    i + 20 < a.len() && a[i + 2] == 0x2d && a[i + 3] == 0x6c && (a[i + 4] == 0x68 || a[i + 4] == 0x7a) && a[i + 6] == 0x2d && a[i + 20] <= 3
}
/// 自己解凍の書庫 (先頭が MZ) は先頭 1 MB の中から最初の頭を探す。MZ でなければ 0、見つからなければ -1
fn find_start(a: &[u8]) -> i64 {
    if a.len() > 22 && a[0] == 0x4d && a[1] == 0x5a && !head_at(a, 0) {
        let mut i = 2usize;
        while i + 22 < a.len() && i < 0x100000 { if head_at(a, i) { return i as i64; } i += 1; }
        return -1;
    }
    0
}

struct LzhHead { method: [u8; 5], packed: i64, size: u32, crc: i64, mt: (u8, [f64; 6]), data: usize, name: Option<(usize, usize)>, dir: Option<(usize, usize)> }   // LZH の見出し 1 つ (圧縮の方式・圧縮後と元の大きさ・CRC・日時・中身の位置・名前とフォルダ名の範囲)

/// 拡張ヘッダー (レベル 1・2・3): [種類 1][中身][次の大きさ w]。大きさは種類と次の大きさを含む。返すのは全体の大きさ
fn exts(a: &[u8], mut at: usize, first: u32, limit: usize, w: usize, name: &mut Option<(usize, usize)>, dir: &mut Option<(usize, usize)>) -> Result<i64, Bad> {
    let mut total = 0i64;
    let mut size = first as usize;
    while size != 0 {
        if size < w + 1 || at as u64 + size as u64 > limit as u64 { return Err(Bad); }
        let ty = a[at];
        let body = (at + 1, size - w - 1);
        if ty == 0x01 { *name = Some(body); } else if ty == 0x02 { *dir = Some(body); }
        total += size as i64;
        at += size;
        size = if w == 4 { u32le(a, at - 4)? as usize } else { u16le(a, at - 2)? as usize };
    }
    Ok(total)
}

/// DOS の日時 (LZH のレベル 0・1) の欄。月・日が無効なら無し
fn dos_fields(v: u32) -> (u8, [f64; 6]) {
    let t = v & 0xffff;
    let d = v >> 16;
    let (y, mo, da) = (1980 + (d >> 9), (d >> 5) & 15, d & 31);
    if mo == 0 || mo > 12 || da == 0 { return (0, [0.0; 6]); }
    (1, [y as f64, mo as f64, da as f64, (t >> 11) as f64, ((t >> 5) & 63) as f64, ((t & 31) * 2) as f64])
}

fn lzh_head_at(a: &[u8], p: usize, l3: f64) -> Result<LzhHead, Bad> {   // 位置 p の LZH の見出し 1 つを読む (壊れていれば Bad)
    if p + 22 > a.len() { return Err(Bad); }
    let level = a[p + 20];
    let method = [a[p + 2], a[p + 3], a[p + 4], a[p + 5], a[p + 6]];
    let okc = |c: u8| c.is_ascii_digit() || c.is_ascii_lowercase();
    if !(method[0] == b'-' && method[1] == b'l' && (method[2] == b'h' || method[2] == b'z') && okc(method[3]) && method[4] == b'-') { return Err(Bad); }
    let mut packed = u32le(a, p + 7)? as i64;
    let size = u32le(a, p + 11)?;
    let crc: i64;
    let mt;
    let data;
    let mut name: Option<(usize, usize)> = None;
    let mut dir: Option<(usize, usize)> = None;
    if level == 0 || level == 1 {
        let hsize = a[p] as usize;
        let nl = a[p + 21] as usize;
        if p + 2 + hsize > a.len() || 22 + nl + 2 > 2 + hsize { return Err(Bad); }
        let mut sum = 0u8;
        for &c in &a[p + 2..p + 2 + hsize] { sum = sum.wrapping_add(c); }
        if sum != a[p + 1] { return Err(Bad); }
        name = Some((p + 22, nl));
        crc = u16le(a, p + 22 + nl)? as i64;
        mt = dos_fields(u32le(a, p + 15)?);
        let mut h_end = p + 2 + hsize;
        if level == 1 {
            let ext_total = exts(a, h_end, u16le(a, h_end - 2)?, a.len(), 2, &mut name, &mut dir)?;
            h_end += ext_total as usize;
            packed -= ext_total;   // レベル 1 の圧縮の大きさは拡張ヘッダーを含む
        }
        data = h_end;
    } else if level == 2 {
        let total = u16le(a, p)? as usize;
        if total < 26 || p + total > a.len() { return Err(Bad); }
        crc = u16le(a, p + 21)? as i64;
        let t = u32le(a, p + 15)?;
        mt = if t != 0 { (2, [t as f64 * 1000.0, 0.0, 0.0, 0.0, 0.0, 0.0]) } else { (0, [0.0; 6]) };
        exts(a, p + 26, u16le(a, p + 24)?, p + total, 2, &mut name, &mut dir)?;
        data = p + total;
    } else if level == 3 {
        if u16le(a, p)? != 4 || p + 32 > a.len() { return Err(Bad); }
        let total = u32le(a, p + 24)? as usize;
        if total < 32 || total as f64 > l3 || p as u64 + total as u64 > a.len() as u64 { return Err(Bad); }
        crc = u16le(a, p + 21)? as i64;
        let t = u32le(a, p + 15)?;
        mt = if t != 0 { (2, [t as f64 * 1000.0, 0.0, 0.0, 0.0, 0.0, 0.0]) } else { (0, [0.0; 6]) };
        exts(a, p + 32, u32le(a, p + 28)?, p + total, 4, &mut name, &mut dir)?;
        data = p + total;
    } else { return Err(Bad); }
    Ok(LzhHead { method, packed, size, crc, mt, data, name, dir })
}

/// 1 件を f64 の置き場と名前の置き場に足す (0xFF は / に。名前は、フォルダーがあればそのまま)
fn push_head(a: &[u8], h: &LzhHead, out: &mut Vec<f64>, names: &mut Vec<u8>) {
    for &c in &h.method { out.push(c as f64); }
    let (kind, np, pbit) = match &h.method {
        b"-lh4-" => (2.0, 13.0, 4.0),
        b"-lh5-" => (2.0, 14.0, 4.0),
        b"-lh6-" => (2.0, 16.0, 5.0),
        b"-lh7-" => (2.0, 17.0, 5.0),
        b"-lh1-" => (1.0, 0.0, 0.0),
        b"-lh0-" | b"-lz4-" => (0.0, 0.0, 0.0),
        _ => (-1.0, 0.0, 0.0),
    };
    out.extend_from_slice(&[kind, np, pbit, h.packed as f64, h.size as f64, h.crc as f64, h.mt.0 as f64]);
    out.extend_from_slice(&h.mt.1);
    out.push(h.data as f64);
    let mut put = |r: Option<(usize, usize)>, map: bool, out: &mut Vec<f64>| match r {
        Some((o, l)) => {
            out.push(names.len() as f64);
            out.push(l as f64);
            for &c in &a[o..o + l] { names.push(if map && c == 0xff { 0x2f } else { c }); }
        }
        None => { out.push(0.0); out.push(-1.0); }
    };
    put(h.name, h.dir.is_none(), out);
    put(h.dir, true, out);
}

/// 自己解凍の LZH の最初の頭の位置 (MZ でなければ 0、見つからなければ -1)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn lzh_find(data: *const u8, len: usize) -> f64 { unsafe { find_start(crate::bytes(data, len)) as f64 }}

/// LZH の中身 1 つの頭 (p から。l3 は頭のレベル 3 の長さの上限 (limits.ts の LZH_L3_HEADER_BYTES))。0 = 読めた (f64 の置き場に 1 件、名前は結果の置き場)、1 = 壊れている
#[unsafe(no_mangle)]
pub unsafe extern "C" fn lzh_head(data: *const u8, len: usize, p: usize, l3: f64) -> i32 { unsafe {
    let a = crate::bytes(data, len);
    match lzh_head_at(a, p, l3) {
        Ok(h) => {
            let mut out = Vec::with_capacity(LREC);
            let mut names = Vec::new();
            push_head(a, &h, &mut out, &mut names);
            crate::OUT_F64 = out;
            crate::set_result(names);
            0
        }
        Err(Bad) => 1,
    }
}}

/// 全体が手元にある LZH の目次。0 = 読めた (f64 の置き場は [件数, 壊れた数, 省いた数] の後に 1 件 LREC 個ずつ)、1 = 自己解凍の頭が見つからない
#[unsafe(no_mangle)]
pub unsafe extern "C" fn lzh_list(data: *const u8, len: usize, max: usize, l3: f64) -> i32 { unsafe {
    let a = crate::bytes(data, len);
    let start = find_start(a);
    if start < 0 { return 1; }
    let mut p = start as usize;
    let mut out = vec![0.0f64; 3];
    let mut names = Vec::new();
    let (mut n, mut broken, mut omitted) = (0usize, 0, 0);
    while p < a.len() && a[p] != 0 {
        if n >= max { omitted += 1; break; }
        let h = match lzh_head_at(a, p, l3) { Ok(h) => h, Err(Bad) => { broken += 1; break; } };
        if h.packed < 0 || h.data as i64 + h.packed > a.len() as i64 { broken += 1; break; }
        push_head(a, &h, &mut out, &mut names);
        n += 1;
        p = h.data + h.packed as usize;
    }
    out[0] = n as f64;
    out[1] = broken as f64;
    out[2] = omitted as f64;
    crate::OUT_F64 = out;
    crate::set_result(names);
    0
}}

// ---- tar ----
fn js_ws(c: u8) -> bool { matches!(c, 0x09..=0x0d | 0x20 | 0xa0) }   // JS の trim が外す文字 (1 バイトの文字の中で)

/// tarNum: base-256 (先頭の 0x80) か、8 進の文字 (後ろの 0 と空白を外し、trim して parseInt(s, 8)。空なら 0、数が無ければ NaN)
fn tar_num(h: &[u8], at: usize, len: usize) -> f64 {
    if h[at] & 0x80 != 0 {
        let mut v = 0.0f64;
        for &c in &h[at + 1..at + len] { v = v * 256.0 + c as f64; }
        return v;
    }
    let mut s = &h[at..at + len];
    while let [rest @ .., last] = s { if *last == 0 || *last == 0x20 { s = rest; } else { break; } }
    while let [first, rest @ ..] = s { if js_ws(*first) { s = rest; } else { break; } }
    while let [rest @ .., last] = s { if js_ws(*last) { s = rest; } else { break; } }
    if s.is_empty() { return 0.0; }
    let mut neg = false;
    if s[0] == b'+' || s[0] == b'-' { neg = s[0] == b'-'; s = &s[1..]; }
    let mut v = 0.0f64;
    let mut any = false;
    for &c in s { if (b'0'..=b'7').contains(&c) { v = v * 8.0 + (c - b'0') as f64; any = true; } else { break; } }
    if !any { return f64::NAN; }
    if neg { -v } else { v }
}
fn cstr_len(h: &[u8], at: usize, len: usize) -> usize { h[at..at + len].iter().position(|&c| c == 0).unwrap_or(len) }   // at から len までの間で、終端 0 の手前までの長さ

/// tar の見出し 1 つ (h は 512 バイト、p はその位置、total は書庫の大きさ)。0 = 終わり (0 の区画)、1 = 壊れている、
/// 2 = 読めた (f64 の置き場は [大きさ, 種類のバイト, 日時があるか, 日時 (ミリ秒), 名前の長さ, 前半の長さ (無ければ -1), 次の位置, 中身の位置])
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tar_head(data: *const u8, len: usize, p: f64, total: f64) -> i32 { unsafe {
    let h = crate::bytes(data, len);
    if h.len() < 512 { return if h.iter().all(|&c| c == 0) { 0 } else { 1 }; }
    let h = &h[..512];
    if h.iter().all(|&c| c == 0) { return 0; }
    let mut sum = 0.0f64;
    for (i, &c) in h.iter().enumerate() { sum += if (148..156).contains(&i) { 32.0 } else { c as f64 }; }
    if sum != tar_num(h, 148, 8) { return 1; }
    let size = tar_num(h, 124, 12);
    let ty = if h[156] == 0 { 48 } else { h[156] };
    let data_at = p + 512.0;
    if !size.is_finite() || size < 0.0 || data_at + size > total { return 1; }
    let next = data_at + (size / 512.0).ceil() * 512.0;
    let mt = tar_num(h, 136, 12);
    let has = mt != 0.0 && !mt.is_nan();
    let prefix = if h[257] == 0x75 && h[262] == 0 && h[345] != 0 { cstr_len(h, 345, 155) as f64 } else { -1.0 };
    crate::OUT_F64 = vec![size, ty as f64, if has { 1.0 } else { 0.0 }, if has { mt * 1000.0 } else { 0.0 }, cstr_len(h, 0, 100) as f64, prefix, next, data_at];
    2
}}

/// pax の拡張見出しの「数 path=値\n」の値の位置 (最初のもの)。無ければ -1。f64 の置き場に [長さ]。
/// JS の /(?:^|\n)\d+ path=([^\n]*)\n/ を UTF-8 にした文字に当てるのと同じ (先頭の BOM は文字にするとき消えるので ^ は BOM の後)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tar_pax(data: *const u8, len: usize) -> f64 { unsafe {
    let t = crate::bytes(data, len);
    let bom = if t.len() >= 3 && t[0] == 0xef && t[1] == 0xbb && t[2] == 0xbf { 3 } else { 0 };
    let try_at = |mut i: usize| -> Option<(usize, usize)> {
        let s = i;
        while i < t.len() && t[i].is_ascii_digit() { i += 1; }
        if i == s { return None; }
        let key = b" path=";
        if i + key.len() > t.len() || &t[i..i + key.len()] != key { return None; }
        let v = i + key.len();
        let e = t[v..].iter().position(|&c| c == b'\n')?;
        Some((v, e))
    };
    let mut starts = Vec::new();
    starts.push(bom);
    for (i, &c) in t.iter().enumerate() { if c == b'\n' { starts.push(i + 1); } }
    // 左から最初に合う所。^ (bom) と \n の後を位置の順に試す (bom の位置は 0 か 3 で、\n の後より前か同じ)
    starts.sort_unstable();
    starts.dedup();
    for s in starts {
        if let Some((v, l)) = try_at(s) { crate::OUT_F64 = vec![l as f64]; return v as f64; }
    }
    -1.0
}}

// ---- gz ----
/// gzip の頭の元の名前の位置 (無ければ -1)。f64 の置き場に [長さ]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn gz_name(data: *const u8, len: usize) -> f64 { unsafe {
    let h = crate::bytes(data, len);
    if h.len() < 10 || h[0] != 0x1f || h[1] != 0x8b { return -1.0; }
    let flg = h[3];
    let mut p = 10usize;
    if flg & 4 != 0 { if p + 2 > h.len() { return -1.0; } p += 2 + (h[p] as usize | (h[p + 1] as usize) << 8); }
    if flg & 8 == 0 { return -1.0; }
    if p >= h.len() { return -1.0; }
    match h[p..].iter().position(|&c| c == 0) {
        Some(z) => { crate::OUT_F64 = vec![z as f64]; p as f64 }
        None => -1.0,
    }
}}

/// メンバーが 2 つ以上の gzip を順に展開してつなぐ (RFC 1952)。後ろの 0 の詰め物は読み飛ばす。
/// 0 = できた (結果の置き場)、1 = どこかが壊れている (呼ぶ側が元の失敗を出す)、2 = 展開した大きさが limit を超えた
#[unsafe(no_mangle)]
pub unsafe extern "C" fn gz_members(data: *const u8, len: usize, limit: f64) -> i32 { unsafe {
    let a = crate::bytes(data, len);
    let mut parts: Vec<Vec<u8>> = Vec::new();
    let mut p = 0usize;
    let mut total = 0.0f64;
    while p < a.len() {
        if a[p] == 0 && a[p..].iter().all(|&x| x == 0) { break; }
        if p + 18 > a.len() || a[p] != 0x1f || a[p + 1] != 0x8b || a[p + 2] != 8 { return 1; }
        let flg = a[p + 3];
        let mut q = p + 10;
        if flg & 4 != 0 { if q + 2 > a.len() { return 1; } q += 2 + (a[q] as usize | (a[q + 1] as usize) << 8); }
        if flg & 8 != 0 { while q < a.len() && a[q] != 0 { q += 1; } q += 1; }
        if flg & 16 != 0 { while q < a.len() && a[q] != 0 { q += 1; } q += 1; }
        if flg & 2 != 0 { q += 2; }
        if q >= a.len() { return 1; }
        let cap = (limit - total + 1.0).floor().clamp(0.0, 4294967295.0);
        let (body, consumed) = match crate::inflate::run_cap(&a[q..], cap as usize) { Ok(r) => r, Err(_) => return 1 };
        total += body.len() as f64;
        if total > limit { return 2; }
        let t = q + consumed;
        if t + 8 > a.len() { return 1; }
        let crc = u32::from_le_bytes([a[t], a[t + 1], a[t + 2], a[t + 3]]);
        let isize = u32::from_le_bytes([a[t + 4], a[t + 5], a[t + 6], a[t + 7]]);
        if crc != crate::crc32::crc32_update(0, body.as_ptr(), body.len()) || isize != body.len() as u32 { return 1; }
        parts.push(body);
        p = t + 8;
    }
    if parts.is_empty() { return 1; }
    let mut out = Vec::with_capacity(total as usize);
    for x in parts { out.extend_from_slice(&x); }
    crate::set_result(out);
    0
}}
