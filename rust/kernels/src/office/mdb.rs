// 【追加 0.9824】Access のデータベース (.mdb・.accdb) のページを読む所。0.9823 までは mdb-reader (MIT、純 JavaScript) で読んでいた。
// ここは mdb-reader 3.2.2 (src/Database.ts・Table.ts・usage-map.ts・data/memo.ts・data/ole.ts) の読み方を写したもの
// (その元は mdbtools の HACKING と Jackcess)。ページの暗号 (Jet の RC4)・使用ページの地図・テーブルの定義のページをつなぐ所・
// 行の頭・可変長の列の位置・NULL の印・長い値 (メモ・OLE) をたどる所を Rust で行う。
// 【変更 0.9824】作者の方針 (直すときに Rust だけで済むように) で、列の定義・値 (数・日付・通貨・10 進・文字のデコード) もここで作る。
// JS (src/office-core/mdb/jet.ts) は、ここが並べた値から物を組むだけ (Jet 3 の 1 バイトの文字は TextDecoder、添付ファイルは表をたどる)。
// 1 つのデータベースに 1 つの部品 (openKernels) を使い、ファイルは部品のメモリーに 1 度だけ置く (mdb_open)。
// 途中で読めなくなったら、mdb-reader と同じ意味の知らせを RESULT に UTF-8 で置き、戻り値を負にする (JS が Error にする)。
// 位置の切り出しは Node の Buffer.slice と同じに丸める (負は後ろから数える・はみ出しは端で止める)。

use crate::codec::office_crypt::Rc4;
use crate::{bytes, set_result};
use std::borrow::Cow;

struct Db { file: &'static [u8], ver: u8, page_size: usize, key: Option<[u8; 4]>, page0: Vec<u8> }   // 開いている MDB (ファイル・版・ページの大きさ・暗号の鍵・先頭のページ)
static mut DB: Option<Db> = None;
struct Tbl { pages: Vec<u32>, cols: Vec<Col>, cols_err: Option<String>, var_count: usize, nums: [f64; 4], names16: Vec<u16>, names8: Vec<u8> }   // 表 1 つの定義 (ページ・列・可変長の列の数・名前)
static mut TABLES: Vec<(u32, Tbl)> = Vec::new();
static mut STRS: Vec<u16> = Vec::new();   // 文字の置き場 (UTF-16)。JS は mdb_strs_ptr・mdb_strs_len から読む
#[unsafe(no_mangle)] pub unsafe extern "C" fn mdb_strs_ptr() -> *const u16 { unsafe { (*(&raw const STRS)).as_ptr() }}
#[unsafe(no_mangle)] pub unsafe extern "C" fn mdb_strs_len() -> usize { unsafe { (*(&raw const STRS)).len() }}
fn strs() -> &'static mut Vec<u16> { unsafe { &mut *(&raw mut STRS) } }   // 静的な STRS を返す

type R<T> = Result<T, String>;   // 読みの結果 (だめなら誤り String)

fn db() -> &'static Db { unsafe { (*(&raw const DB)).as_ref().unwrap() } }   // 静的な DB を返す
fn jet3() -> bool { db().ver == 0 }   // Jet3 (Access 97) の版か
fn rco() -> usize { if jet3() { 8 } else { 12 } }   // レコード 1 件の見出しの大きさ (Jet3 は 8、それ以外は 12)

// Buffer.slice(s, e) の丸め
fn js_slice(len: usize, s: i64, e: i64) -> (usize, usize) {
    let l = len as i64;
    let f = |v: i64| -> i64 { if v < 0 { (v + l).max(0) } else { v.min(l) } };
    let (a, b) = (f(s), f(e));
    (a as usize, b.max(a) as usize)
}
fn oob() -> String { "Attempt to access memory outside buffer bounds".to_string() }   // 範囲外アクセスのエラーの文
fn rd(b: &[u8], off: i64, n: usize) -> R<u64> {   // 位置 off から n バイトを数として読む (範囲外はエラー)
    if off < 0 || off as u64 + n as u64 > b.len() as u64 { return Err(oob()); }
    let o = off as usize;
    let mut v = 0u64;
    for i in 0..n { v |= (b[o + i] as u64) << (8 * i); }
    Ok(v)
}
fn u8at(b: &[u8], off: i64) -> R<usize> { rd(b, off, 1).map(|v| v as usize) }   // 位置 off の 1 バイト
fn u16at(b: &[u8], off: i64) -> R<usize> { rd(b, off, 2).map(|v| v as usize) }   // 位置 off の 16 ビット
fn u32at(b: &[u8], off: i64) -> R<u32> { rd(b, off, 4).map(|v| v as u32) }   // 位置 off の 32 ビット
fn ptype(b: &[u8]) -> String { if b.is_empty() { "undefined".into() } else { b[0].to_string() } }   // ページの種類の文字 (空なら undefined)
fn assert_type(b: &[u8], t: u8) -> R<()> {   // ページの種類が t であることを確かめる (違えばエラー)
    if b.first() != Some(&t) { return Err(format!("Wrong page type. Expected {} but received {}.", t, ptype(b))); }
    Ok(())
}

// ページ (page は int32。Database.getPage と同じに、ファイルの外なら知らせ、暗号があれば解く)
fn page(p: i64) -> R<Cow<'static, [u8]>> {
    let d = db();
    if p == 0 { return Ok(Cow::Borrowed(&d.page0)); }
    let off = p * d.page_size as i64;
    if (d.file.len() as i64) < off { return Err(format!("Page {p} does not exist")); }
    let (a, b) = js_slice(d.file.len(), off, off + d.page_size as i64);
    let Some(k) = d.key else { return Ok(Cow::Borrowed(&d.file[a..b])) };
    let mut v = d.file[a..b].to_vec();
    {
        let pk = (p as i32 as u32).to_le_bytes();
        let key = [pk[0] ^ k[0], pk[1] ^ k[1], pk[2] ^ k[2], pk[3] ^ k[3]];
        let mut r = Rc4::new(&key);
        for x in v.iter_mut() { *x ^= r.next(); }
    }
    Ok(Cow::Owned(v))
}
// findPageRow: 下位 8 ビットが行、上が (符号つきで) ページ
fn page_row(pr: u32) -> R<Vec<u8>> {
    let p = ((pr as i32) >> 8) as i64;
    let row = (pr & 0xff) as i64;
    let b = page(p)?;
    let r = rco() as i64;
    let start = u16at(&b, r + 2 + row * 2)? as i64;
    let next = if row == 0 { db().page_size as i64 } else { u16at(&b, r + row * 2)? as i64 };
    let (a, e) = js_slice(b.len(), start, next);
    Ok(b[a..e].to_vec())
}

fn fail(e: String) -> i32 { set_result(e.into_bytes()); -1 }   // エラーの文を結果に出して -1 を返す

/// ファイルを開く。戻り値 0 = 読める、1 = 暗号化されている (読めない)、-1 = 読めない (知らせは RESULT)。
/// 読めるときは、解いた頭のページを RESULT に置く (作成日などを JS が読む)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn mdb_open(data: *const u8, len: usize) -> i32 { unsafe {
    let f: &'static [u8] = bytes(data, len);
    DB = None;
    TABLES = Vec::new();
    if f.first() != Some(&0) { return fail(format!("Wrong page type. Expected 0 but received {}.", ptype(f))); }
    let ver = if f.len() > 0x14 { f[0x14] } else { return fail("Unsupported version 'undefined'".into()) };
    if ver > 6 { return fail(format!("Unsupported version '{ver}'")); }
    let page_size = if ver == 0 { 2048 } else { 4096 };
    let mut p0 = vec![0u8; page_size];
    let n = f.len().min(page_size);
    p0[..n].copy_from_slice(&f[..n]);
    let enc = if ver == 0 { 126 } else { 128 };
    let mut r = Rc4::new(&[0xc7, 0xda, 0x39, 0x6b]);
    for x in p0[0x18..0x18 + enc].iter_mut() { *x ^= r.next(); }
    let k = [p0[0x3e], p0[0x3f], p0[0x40], p0[0x41]];
    let msisam = ver == 1 && f.len() >= 19 && &f[4..19] == b"MSISAM Database";
    let mut key = None;
    if k != [0; 4] {
        if ver >= 2 { return 1; }            // Office の暗号 (パスワードが要る)
        if !msisam { key = Some(k); }        // Jet の RC4 (MSISAM は解かない。mdb-reader と同じ)
    }
    DB = Some(Db { file: f, ver, page_size, key, page0: p0.clone() });
    set_result(p0);
    0
}}

// ---- テーブル ----
fn table_pages(first: i64) -> R<(Vec<u8>, Vec<f64>)> {   // 表の定義のページをつないだバイトと、データのページの番号の並びを返す
    let mut next = first;
    let mut buf: Vec<u8> = Vec::new();
    let mut seen: Vec<i64> = Vec::new();
    let mut started = false;
    while next > 0 {
        if seen.contains(&next) { return Err(format!("Cyclic table definition for table \"{{T}}\": repeated page {next}")); }
        seen.push(next);
        let cur = page(next)?;
        assert_type(&cur, 2)?;
        if !started { buf = cur.to_vec(); started = true; } else { let (a, b) = js_slice(cur.len(), 8, cur.len() as i64); buf.extend_from_slice(&cur[a..b]); }
        next = u32at(&cur, 4)? as i64;
    }
    if !started { return Err("Could not find table definition page".into()); }
    let um = if jet3() { 35 } else { 55 };
    // 行・列・索引の数を読めるか (Table の constructor と同じ所で止める)
    let (rc, cc, vc, ri) = if jet3() { (12, 25, 23, 31) } else { (16, 45, 43, 51) };
    u32at(&buf, rc)?; u16at(&buf, cc)?; u16at(&buf, vc)?; u32at(&buf, ri)?;
    let map = page_row(u32at(&buf, um)?)?;
    let mut pages: Vec<f64> = Vec::new();
    let from_bitmap = |bm: &[u8], start: f64, out: &mut Vec<f64>| {
        for (i, &x) in bm.iter().enumerate() { if x != 0 { for b in 0..8 { if x & (1 << b) != 0 { out.push(start + (i * 8 + b) as f64); } } } }
    };
    match map.first() {
        Some(0) => { let ps = u32at(&map, 1)? as f64; let (a, b) = js_slice(map.len(), 5, map.len() as i64); from_bitmap(&map[a..b], ps, &mut pages); }
        Some(1) => {
            let bits = ((db().page_size - 4) * 8) as f64;
            let n = (map.len() - 1) / 4;
            for i in 0..n {
                let p = u32at(&map, 1 + i as i64 * 4)?;
                if p == 0 { continue; }
                let pb = page(p as i64)?;
                assert_type(&pb, 5)?;
                let (a, b) = js_slice(pb.len(), 4, pb.len() as i64);
                from_bitmap(&pb[a..b], i as f64 * bits, &mut pages);
            }
        }
        _ => return Err("Unknown usage map type".into()),
    }
    Ok((buf, pages))
}


// ---- 文字 ----
// Jet 4 以降の文字: 先頭が FF FE なら 0 で切り替える「1 バイト / 2 バイト」の詰め方、ほかは UTF-16LE (端の 1 バイトは捨てる。Buffer の 'ucs-2' と同じ)
fn ucs2(b: &[u8], out: &mut Vec<u16>) { for i in 0..b.len() / 2 { out.push(b[i * 2] as u16 | (b[i * 2 + 1] as u16) << 8); } }
fn uncompress(b: &[u8], out: &mut Vec<u16>) {   // Jet4 の圧縮 Unicode の文字 (先頭が FF FE) を UTF-16 にする。FF FE でなければそのまま UCS-2
    if b.len() <= 2 || b[0] != 0xff || b[1] != 0xfe { ucs2(b, out); return; }
    let (mut comp, mut p) = (true, 2usize);
    let mut tmp: Vec<u8> = Vec::with_capacity((b.len() - 2) * 2);
    while p < b.len() {
        if b[p] == 0 { comp = !comp; p += 1; }
        else if comp { tmp.push(b[p]); tmp.push(0); p += 1; }
        else if b.len() - p >= 2 { tmp.push(b[p]); tmp.push(b[p + 1]); p += 2; }
        else { break; }
    }
    ucs2(&tmp, out);
}
fn push_ascii(s: &str) -> (f64, f64) { let o = strs().len(); for c in s.bytes() { strs().push(c as u16); } (o as f64, (strs().len() - o) as f64) }   // ASCII の文字を文字の置き場に足し、位置と長さを返す
/// 文字の値: Jet 4 以降は文字の置き場に (種類 4)、Jet 3 は 1 バイトの文字コードのまま (種類 9、JS が TextDecoder で読む)
fn text(b: &[u8], blob: &mut Vec<u8>) -> (f64, f64, f64) {
    if jet3() { let o = blob.len(); blob.extend_from_slice(b); return (9.0, o as f64, b.len() as f64); }
    let o = strs().len();
    uncompress(b, strs());
    (4.0, o as f64, (strs().len() - o) as f64)
}

// ---- 列の定義 ----
#[derive(Clone, Copy)]
struct Col { ty: u8, index: usize, var_index: usize, fixed: bool, fixed_index: usize, size: usize, flags: u8, precision: u8, scale: u8, complex: i32, name: (f64, f64, f64) }   // 列 1 つの定義 (型・番号・固定長か可変長か・位置と大きさ・精度)
const KNOWN: [u8; 17] = [0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08, 0x09, 0x0a, 0x0b, 0x0c, 0x0f, 0x10, 0x12, 0x13, 0x14];

fn columns(def: &[u8], col_count: usize, real_idx: i64, blob: &mut Vec<u8>) -> R<Vec<Col>> {   // 表の定義 def から列の並び (名前・型・大きさ・位置) を読む (Jet3 と Jet4 で見出しの大きさが違う)
    let j3 = jet3();
    let (entry, nlen) = if j3 { (18i64, 1usize) } else { (25i64, 2usize) };
    let mut pos = (if j3 { 43 } else { 63 }) + real_idx * if j3 { 8 } else { 12 };
    let mut names = pos + col_count as i64 * entry;
    let mut out = Vec::new();
    for _ in 0..col_count {
        let ty = u8at(def, pos)? as u8;
        if !KNOWN.contains(&ty) { return Err("Unsupported column type".into()); }
        let n = rd(def, names, nlen)? as i64;
        names += nlen as i64;
        let (a, e) = js_slice(def.len(), names, names + n);
        let name = text(&def[a..e], blob);
        names += n;
        let (ca, ce) = js_slice(def.len(), pos, pos + entry);
        let cb = &def[ca..ce];
        let flags = u8at(cb, if j3 { 13 } else { 15 })? as u8;
        let mut c = Col {
            ty, index: u8at(cb, if j3 { 1 } else { 5 })?, var_index: u8at(cb, if j3 { 3 } else { 7 })?,
            size: if ty == 0x01 { 0 } else { u16at(cb, if j3 { 16 } else { 23 })? }, fixed_index: u16at(cb, if j3 { 14 } else { 21 })?,
            fixed: flags & 1 != 0, flags, precision: 0, scale: 0, complex: 0, name,
        };
        if ty == 0x10 { c.precision = u8at(cb, 11)? as u8; c.scale = u8at(cb, 12)? as u8; }
        if ty == 0x12 { if j3 { return Err("Complex columns are not supported".into()); } c.complex = u32at(cb, 9)? as i32; }
        out.push(c);
        pos += entry;
    }
    Ok(out)
}

fn tbl(first: u32) -> R<&'static Tbl> {   // 最初のページ first の表の定義とページ列を読み、列とページの表にして覚える (同じ表は覚えたものを返す)
    let ts = unsafe { &mut *(&raw mut TABLES) };
    if let Some(i) = ts.iter().position(|t| t.0 == first) { return Ok(&ts[i].1); }
    let (def, pages) = table_pages(first as i64)?;
    let j3 = jet3();
    let row_count = u32at(&def, if j3 { 12 } else { 16 })?;
    let col_count = u16at(&def, if j3 { 25 } else { 45 })?;
    let var_count = u16at(&def, if j3 { 23 } else { 43 })?;
    let real_idx = u32at(&def, if j3 { 31 } else { 51 })? as i32 as i64;
    // 列の名前は表ごとの置き場に作る (文字の置き場を一時に借りる)
    let save = std::mem::take(strs());
    let mut names8: Vec<u8> = Vec::new();
    let r = columns(&def, col_count, real_idx, &mut names8);
    let names16 = std::mem::replace(strs(), save);
    let (cols, cols_err) = match r { Ok(c) => (c, None), Err(e) => (Vec::new(), Some(e)) };
    let nums = [row_count as f64, col_count as f64, var_count as f64, real_idx as f64];
    ts.push((first, Tbl { pages: pages.iter().map(|&p| p as u32).collect(), cols, cols_err, var_count, nums, names16, names8 }));
    Ok(&ts.last().unwrap().1)
}

/// テーブルを開く (定義のページをつなぎ、使用ページの地図を読む)。f64 の置き場に 行の数・列の数・可変長の列の数・索引の数。戻り値 0 か -1
#[unsafe(no_mangle)]
pub unsafe extern "C" fn mdb_table(first: u32) -> i32 { unsafe {
    match tbl(first) { Ok(t) => { *(&raw mut crate::OUT_F64) = t.nums.to_vec(); 0 } Err(e) => fail(e) }
}}
/// 列の定義 (定義の順)。f64 の置き場に 12 ずつ: 型の番号、index、variableIndex、fixedIndex、size、flags、precision、scale、
/// 添付の型の番号、名前 (種類 4 = 文字の置き場・9 = RESULT のバイト、位置、長さ)。戻り値は列の数か -1 (読めない列がある)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn mdb_columns(first: u32) -> i32 { unsafe {
    let t = match tbl(first) { Ok(t) => t, Err(e) => return fail(e) };
    if let Some(e) = &t.cols_err { return fail(e.clone()); }
    *strs() = t.names16.clone();
    set_result(t.names8.clone());
    let out = &mut *(&raw mut crate::OUT_F64);
    out.clear();
    for c in &t.cols {
        out.extend_from_slice(&[c.ty as f64, c.index as f64, c.var_index as f64, c.fixed_index as f64, c.size as f64, c.flags as f64,
            c.precision as f64, c.scale as f64, c.complex as f64, c.name.0, c.name.1, c.name.2]);
    }
    t.cols.len() as i32
}}
/// 作成日 (Jet 4 以降、頭のページの 0x72 の日付)。ミリ秒 (1970 年から)。Jet 3 は NaN
#[unsafe(no_mangle)]
pub unsafe extern "C" fn mdb_created() -> f64 {
    if jet3() { return f64::NAN; }
    let p = &db().page0;
    date_ms(f64::from_le_bytes(p[0x72..0x7a].try_into().unwrap()))
}
// Access の日付 (1899-12-30 からの日数) をミリ秒に (new Date(Math.round(...)) と同じ。JS の Math.round は .5 を上へ)
fn date_ms(td: f64) -> f64 { let v = (td - 25569.0) * 86400.0 * 1000.0; let r = v.floor(); if v - r >= 0.5 { r + 1.0 } else { r } }

// 長い値 (メモ・OLE)
fn memo(b: &[u8]) -> R<Vec<u8>> {
    let n = rd(b, 0, 3)? as usize;
    let t = u8at(b, 3)?;
    match t {
        0x80 => { let (a, e) = js_slice(b.len(), 12, 12 + n as i64); Ok(b[a..e].to_vec()) }
        0x40 => { let r = page_row(u32at(b, 4)?)?; let (a, e) = js_slice(r.len(), 0, n as i64); Ok(r[a..e].to_vec()) }
        0x00 => {
            let mut pr = u32at(b, 4)?;
            let mut seen: Vec<u32> = Vec::new();
            let mut out: Vec<u8> = Vec::new();
            while out.len() < n {
                if seen.contains(&pr) { return Err(format!("Cyclic Memo long-value chain at page-row {pr}")); }
                seen.push(pr);
                let r = page_row(pr)?;
                if r.len() <= 4 { return Err("Invalid Memo long-value row: no payload".into()); }
                if out.len() + r.len() - 4 > n { break; }
                out.extend_from_slice(&r[4..]);
                pr = u32at(&r, 0)?;
                if pr == 0 { break; }
            }
            out.truncate(n);
            Ok(out)
        }
        _ => Err(format!("Unknown memo type {t}")),
    }
}
fn ole(b: &[u8]) -> R<Vec<u8>> {   // OLE 型・長文の値の入れ物 (最初の 4 バイトの印で、そのまま・別のページ・ページの鎖) から中身のバイト列を取り出す
    let n = rd(b, 0, 3)? as usize;
    let t = u8at(b, 3)?;
    match t {
        0x80 => { let (a, e) = js_slice(b.len(), 12, 12 + n as i64); Ok(b[a..e].to_vec()) }
        0x40 => { let r = page_row(u32at(b, 4)?)?; let (a, e) = js_slice(r.len(), 0, n as i64); Ok(r[a..e].to_vec()) }
        0x00 => {
            let mut pr = u32at(b, 4)?;
            let mut seen: Vec<u32> = Vec::new();
            let mut out = vec![0u8; n];
            let mut off = 0usize;
            while off < n {
                if seen.contains(&pr) { return Err(format!("Cyclic OLE long-value chain at page-row {pr}")); }
                seen.push(pr);
                let r = page_row(pr)?;
                if r.len() <= 4 { return Err("Invalid OLE long-value row: no payload".into()); }
                pr = u32at(&r, 0)?;
                let c = &r[4..];
                let k = c.len().min(n - off);
                out[off..off + k].copy_from_slice(&c[..k]);
                off += c.len();
                if pr == 0 { break; }
            }
            Ok(out)
        }
        _ => Err(format!("Unknown OLE type {t}")),
    }
}


// ---- 値 (mdb-reader の data/*.ts と同じ値。その元は mdbtools の money.c・data.c) ----
// mdbtools の money.c の buildValue: 下から並んだ桁 (None は NaN の桁) を、上の 0 を小数の桁 + 1 まで詰めて書く
fn build_value(digits: &[Option<u8>], scale: usize, neg: bool) -> String {
    let mut v = String::new();
    if neg { v.push('-'); }
    let mut top = digits.len();
    while top > 0 && top - 1 > scale && digits[top - 1].is_none_or(|d| d == 0) { top -= 1; }
    if top == 0 { v.push('0'); return v; }
    for i in (1..=top).rev() {
        if i == scale { v.push('.'); }
        match digits[i - 1] { Some(d) => v.push((b'0' + d) as char), None => v.push_str("NaN") }
    }
    v
}
fn digits_of(mut v: u128, n: usize) -> Vec<Option<u8>> { (0..n).map(|_| { let d = (v % 10) as u8; v /= 10; Some(d) }).collect() }   // 整数 v の下位 n 桁を 1 桁ずつの並びにする
fn currency(b0: &[u8]) -> String {   // 通貨の型の値を文字に
    // 8 バイトの 2 の補数 (短ければあるだけ)。20 桁で数え、小数 4 桁
    let b = &b0[..b0.len().min(8)];
    let mut v: u128 = 0;
    for &x in b.iter().rev() { v = (v << 8) | x as u128; }
    let neg = b.len() == 8 && b[7] & 0x80 != 0;
    if neg { v = (1u128 << 64) - v; }
    build_value(&digits_of(v, 20), 4, neg)
}
// 10 進型: 符号 1 バイトと、上の語から並んだ 32 ビットの 4 語。mdb-reader 3.2.2 (配っていた版) と同じに、1〜16 バイト目を
// 語の順を逆にして読み、40 桁で数える。中身が 16 バイトに足りずに読む位置が外れると、全部の桁が NaN になる (JS と同じ)
fn numeric(b: &[u8], scale: usize) -> String {
    let bytes = &b[1.min(b.len())..17.min(b.len())];
    let mut v: u128 = 0;
    let mut nan = false;
    for i in 0..bytes.len() {
        let idx = 12 - 4 * (i / 4) + i % 4;
        match bytes.get(idx) { Some(&x) => v |= (x as u128) << (8 * i), None => nan = true }
    }
    let neg = b.first().is_some_and(|&x| x & 0x80 != 0);
    let d = if nan { vec![None; 40] } else { digits_of(v, 40) };
    build_value(&d, scale, neg)
}
fn hex(b: &[u8]) -> String { b.iter().map(|x| format!("{x:02x}")).collect() }   // バイト列を 16 進の文字にする
fn repid(b: &[u8]) -> R<String> {   // GUID を {…} の文字に
    // 頭の 3 つは語ごとに逆順 (Buffer の swap32・swap16。長さが合わなければ RangeError)
    let sw = |s: usize, e: usize, w: usize| -> R<String> {
        let (a, z) = (s.min(b.len()), e.min(b.len()));
        let mut x = b[a..z].to_vec();
        if !x.len().is_multiple_of(w) { return Err(format!("Buffer size must be a multiple of {}-bits", w * 8)); }
        for c in x.chunks_mut(w) { c.reverse(); }
        Ok(hex(&x))
    };
    let sl = |s: usize, e: usize| hex(&b[s.min(b.len())..e.min(b.len())]);
    Ok(format!("{}-{}-{}-{}-{}", sw(0, 4, 4)?, sw(4, 6, 2)?, sw(6, 8, 2)?, sl(8, 10), sl(10, 16)))
}
// JS の BigInt(文字) (前後の空白を除く、空は 0、0x・0o・0b、10 進は符号つき)。値は f64 (Number(...)) と、そのままの整数
fn js_bigint(s: &str) -> R<(f64, i128)> {
    let t = s.trim_matches(|c: char| matches!(c, '\t' | '\n' | '\x0b' | '\x0c' | '\r' | ' '));
    let bad = || format!("Cannot convert {s} to a BigInt");
    if t.is_empty() { return Ok((0.0, 0)); }
    let tb = t.as_bytes();
    if tb.len() > 2 && tb[0] == b'0' && matches!(tb[1], b'x' | b'X' | b'o' | b'O' | b'b' | b'B') {
        let r = match tb[1] { b'x' | b'X' => 16, b'o' | b'O' => 8, _ => 2 };
        let mut v: f64 = 0.0;
        let mut iv: i128 = 0;
        for &c in &tb[2..] { let d = (c as char).to_digit(r).ok_or_else(bad)?; v = v * r as f64 + d as f64; iv = iv.wrapping_mul(r as i128).wrapping_add(d as i128); }
        return Ok((v, iv));
    }
    let (neg, digits) = match tb[0] { b'-' => (true, &t[1..]), b'+' => (false, &t[1..]), _ => (false, t) };
    if digits.is_empty() || !digits.bytes().all(|c| c.is_ascii_digit()) { return Err(bad()); }
    let v: f64 = digits.parse().map_err(|_| bad())?;
    let iv: i128 = digits.bytes().fold(0i128, |a, c| a.wrapping_mul(10).wrapping_add((c - b'0') as i128));
    Ok((if neg { -v } else { v }, if neg { -iv } else { iv }))
}
// 1970 年からの日数を年・月・日に (先発グレゴリオ暦)
fn civil(days: i64) -> (i64, i64, i64) {
    let z = days + 719468;
    let era = z.div_euclid(146097);
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (yoe + era * 400 + if m <= 2 { 1 } else { 0 }, m, d)
}
fn datetime_ext(b: &[u8]) -> R<String> {   // 拡張の日時型 (日・秒・小数の文字) を文字にする
    let asc = |s: usize, n: usize| -> String { b[s.min(b.len())..(s + n).min(b.len())].iter().map(|&x| (x & 0x7f) as char).collect() };
    let (days, _) = js_bigint(&asc(0, 19))?;
    let (secs, _) = js_bigint(&asc(20, 12))?;
    let (_, nanos) = js_bigint(&asc(32, 7))?;
    let nanos = nanos.wrapping_mul(100);
    // new Date(0) に setUTCFullYear(1) → 0001-01-01、日を足し、秒を足す (はみ出せば無効な日付)
    let clip = |t: f64| if t.is_finite() && t.abs() <= 8.64e15 { t } else { f64::NAN };
    let mut t = clip(-62135596800000.0 + days * 86400000.0);
    if !t.is_nan() { t = clip(t + secs * 1000.0); }
    let nano = if nanos < 0 { format!("-{:0>8}", -nanos) } else { format!("{nanos:09}") };
    if t.is_nan() { return Ok(format!("0NaN.NaN.NaN NaN:NaN:NaN.{nano}")); }
    let ms = t as i64;
    let (y, m, d) = civil(ms.div_euclid(86400000));
    let sod = ms.rem_euclid(86400000) / 1000;
    let ys = if y < 0 { format!("-{:0>3}", -y) } else { format!("{y:04}") };
    Ok(format!("{}.{:02}.{:02} {:02}:{:02}:{:02}.{}", ys, m, d, sod / 3600, sod / 60 % 60, sod % 60, nano))
}

/// 値を 1 つ作る。f64 が 3 つ: 種類 (3 = 数、4 = 文字の置き場の文字、5 = バイト、6 = 日付のミリ秒、7 = 大きい整数 (10 進の文字)、
/// 8 = 添付ファイルの外部キー、9 = Jet 3 の文字のバイト)、a、b
fn value(c: &Col, raw: &[u8], blob: &mut Vec<u8>) -> R<(f64, f64, f64)> {
    let num = |v: f64| (3.0, v, 0.0);
    let bytes_out = |v: &[u8], blob: &mut Vec<u8>| { let o = blob.len(); blob.extend_from_slice(v); (5.0, o as f64, v.len() as f64) };
    let s = |x: String| { let (a, b) = push_ascii(&x); (4.0, a, b) };
    Ok(match c.ty {
        0x02 => num(u8at(raw, 0)? as f64),
        0x03 => num(u16at(raw, 0)? as u16 as i16 as f64),
        0x04 => num(u32at(raw, 0)? as i32 as f64),
        0x05 => s(currency(raw)),
        0x06 => num(f32::from_bits(u32at(raw, 0)?) as f64),
        0x07 => num(f64::from_bits(rd(raw, 0, 8)?)),
        0x08 => (6.0, date_ms(f64::from_bits(rd(raw, 0, 8)?)), 0.0),
        0x09 => bytes_out(raw, blob),
        0x0a => text(raw, blob),
        0x0b => { let v = ole(raw)?; bytes_out(&v, blob) }
        0x0c => { let v = memo(raw)?; text(&v, blob) }
        0x0f => s(repid(raw)?),
        0x10 => s(numeric(raw, c.scale as usize)),
        0x12 => (8.0, u32at(raw, 0)? as i32 as f64, 0.0),
        0x13 => s((rd(raw, 0, 8)? as i64).to_string()),
        0x14 => s(datetime_ext(raw)?),
        _ => return Err("Unsupported column type".into()),
    })
}

fn rows(first: u32, want: &[usize], limit: f64, out: &mut Vec<f64>, blob: &mut Vec<u8>) -> R<usize> {   // 表 first の行を読み、want の列だけの値を out に、文字や長い値の中身を blob に並べて、読んだ行の数を返す (limit まで)
    let d = db();
    let t = tbl(first)?;
    if let Some(e) = &t.cols_err { return Err(e.clone()); }
    let cols: Vec<Col> = want.iter().map(|&i| t.cols[i]).collect();
    let (rco, ccs) = (rco() as i64, if jet3() { 1usize } else { 2 });
    let mut nrows = 0usize;
    let mut to_read = limit;
    let last = cols.iter().map(|c| c.index).max().unwrap_or(0);
    let mut order: Vec<usize> = (0..cols.len()).collect();
    order.sort_by_key(|&i| cols[i].index);   // 安定な並べ替え (toSorted と同じ)
    for &dp in &t.pages {
        if to_read <= 0.0 { break; }
        let pb = page(dp as i64)?;
        assert_type(&pb, 1)?;
        if u32at(&pb, 4)? != first { return Err(format!("Data page {dp} does not belong to table {{T}}")); }
        // 行の位置 (消した行は飛ばす)
        let count = u16at(&pb, rco)?;
        let mut recs: Vec<(i64, i64)> = Vec::new();
        for r in 0..count as i64 {
            let mut st = u16at(&pb, rco + 2 + r * 2)? as i64;
            if st & 0x4000 != 0 { continue; }
            st &= 0x1fff;
            let nx = if r == 0 { d.page_size as i64 } else { (u16at(&pb, rco + r * 2)? as i64) & 0x1fff };
            recs.push((st, nx - 1));
        }
        let take = if to_read >= recs.len() as f64 { recs.len() } else { to_read as usize };
        for &(rs, re) in &recs[..take] {
            let rcc = rd(&pb, rs, ccs)? as i64;
            let bm = (rcc + 7) / 8;
            let mut rvc: i64 = 0;
            let mut voff: Vec<i64> = Vec::new();
            if t.var_count > 0 {
                if jet3() {
                    rvc = u8at(&pb, re - bm)? as i64;
                    let rl = re - rs + 1;
                    let mut jumps = ((rl - 1) as f64 / 256.0).floor() as i64;
                    let cp = re - bm - jumps - 1;
                    if ((cp - rs - rvc) as f64) / 256.0 < jumps as f64 { jumps -= 1; }
                    let mut used = 0i64;
                    for i in 0..rvc + 1 {
                        while used < jumps && i as usize == u8at(&pb, re - bm - used - 1)? { used += 1; }
                        voff.push(u8at(&pb, cp - i)? as i64 + used * 256);
                    }
                } else {
                    rvc = u16at(&pb, re - bm - 1)? as i64;
                    for i in 0..rvc + 1 { voff.push(u16at(&pb, re - bm - 3 - i * 2)? as i64); }
                }
            }
            let rfc = rcc - rvc;
            let (na, nb) = js_slice(pb.len(), re - bm + 1, re - bm + 1 + ((last as i64 + 1 + 7) / 8));
            let nm = &pb[na..nb];
            let mut fixed_found = 0i64;
            let mut vals = vec![(0f64, 0f64, 0f64); cols.len()];
            for &ci in &order {
                let c = &cols[ci];
                let mut null = !nm.get(c.index / 8).is_some_and(|&x| x & (1 << (c.index % 8)) != 0);
                let (start, size): (i64, i64);
                if c.fixed && fixed_found < rfc {
                    start = rs + c.fixed_index as i64 + ccs as i64;
                    size = c.size as i64;
                    fixed_found += 1;
                } else if !c.fixed && (c.var_index as i64) < rvc {
                    let cs = voff[c.var_index];
                    start = rs + cs;
                    size = voff[c.var_index + 1] - cs;
                } else { start = 0; size = 0; null = true; }
                if c.ty == 0x01 { vals[ci] = (if null { 2.0 } else { 1.0 }, 0.0, 0.0); continue; }
                if null { continue; }
                let (a, e) = js_slice(pb.len(), start, start + size);
                vals[ci] = value(c, &pb[a..e], blob)?;
            }
            for (k, a, b) in vals { out.push(k); out.push(a); out.push(b); }
            nrows += 1;
        }
        to_read -= take as f64;
    }
    Ok(nrows)
}

/// テーブルの行を読む。want は読む列 (定義の順の番号、u32)。limit 行まで。
/// 結果は f64 の置き場に、行ごと・列ごとに 3 つ (種類 0 = NULL、1 = はい、2 = いいえ、ほかは value の種類)。
/// 文字は文字の置き場 (mdb_strs_ptr)、バイトは RESULT。戻り値は読んだ行の数か -1
#[unsafe(no_mangle)]
pub unsafe extern "C" fn mdb_rows(first: u32, want: *const u32, nw: usize, limit: f64) -> i32 { unsafe {
    let w: Vec<usize> = (0..nw).map(|i| *want.add(i) as usize).collect();
    let mut out: Vec<f64> = Vec::new();
    let mut blob: Vec<u8> = Vec::new();
    strs().clear();
    match rows(first, &w, limit, &mut out, &mut blob) {
        Ok(n) => { *(&raw mut crate::OUT_F64) = out; set_result(blob); n as i32 }
        Err(e) => fail(e),
    }
}}
