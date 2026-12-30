// 【追加 0.11411】DWG R2007 (AC1021) の入れ物の読み: ファイルの頭 (0x80 からの RS(255,239) とその展開)、システムのページ (RS(255,239))、
//   データの区画 (RS(255,251) のページを開いて展開し、区画の中の位置に置く)。0.11401 までの src/cad-engine/dwg/r2007.ts の
//   readFileHeader の前半・readSystemPage・readDataSection と decodeRs・decompressR2007 の確かめ、dwg-helpers.ts の assemblePages を写した
//   (写しは tests/unit/ref/dwg-2007-pages-ts.ts)。並べ替え (rs_decode) と展開 (r2007) は cad/dwg/pages.rs、置き方の見分け (assemble_len)
//   は cad/dwg/maps.rs のもの。ファイルは JS が部品 1 つに 1 回だけ置き、どの関数もその (ptr, n) を受け取る。
//   JS の数の決まり (x & ~7 の 32 ビットへの切り詰め・subarray の負の位置・NaN の比べ) も写した。
//   返すのは状態 (0 読めた、1〜5 は E の順の FormatError)。中身は RESULT。

use crate::cad::dwg::pages::{r2007, rs_decode};
use crate::cad::dwg::maps::{assemble_len, r2007_fh_vals};

/// 誤り (JS は FormatError にする。文は dwg-2007.ts)
#[derive(Clone, Copy)]
enum E { RsSize = 1, DecSize = 2, SysOff = 3, SecBig = 4, PageOff = 5 }

/// JS の ToInt32
fn to_i32(x: f64) -> i32 {
    if !x.is_finite() { return 0; }
    let m = x.trunc() % 4294967296.0;
    let m = if m < 0.0 { m + 4294967296.0 } else { m };
    (m as u64 as u32) as i32
}
/// JS の (x + 7) & ~7
fn align8(x: f64) -> f64 { (to_i32(x + 7.0) & !7) as f64 }
/// JS の ToIntegerOrInfinity
fn to_int(x: f64) -> f64 { if x.is_nan() { 0.0 } else { x.trunc() } }
/// JS の a.subarray(b, e) の (始まり, 終わり)。e = None は終わりまで
pub(crate) fn sub(len: usize, b: f64, e: Option<f64>) -> (usize, usize) {
    let l = len as f64;
    let rel = |v: f64| { let v = to_int(v); if v < 0.0 { (l + v).max(0.0) } else { v.min(l) } };
    let s = rel(b);
    let t = match e { Some(e) => rel(e), None => l };
    (s as usize, if t > s { t as usize } else { s as usize })
}
/// 前の TS の Dwg2007Parser.decodeRs (大きさの確かめと並べ替え)
fn decode_rs(src: &[u8], blocks: f64, size: f64, max: f64) -> Result<Vec<u8>, E> {
    if !(blocks >= 0.0 && size > 0.0 && blocks * size <= max) { return Err(E::RsSize); }
    Ok(rs_decode(src, to_i32(blocks) as u32 as usize, to_i32(size) as u32 as usize))
}
/// 前の TS の Dwg2007Parser.decompressR2007 (大きさの確かめと展開)
fn decompress(src: &[u8], dst: f64, max: f64) -> Result<Vec<u8>, E> {
    if !(dst >= 0.0) || dst > max || dst > src.len() as f64 * 1024.0 + 65536.0 { return Err(E::DecSize); }
    Ok(r2007(src, to_i32(dst) as u32 as usize))
}
/// c < u なら pe の頭 c バイトを u バイトに展開し、そうでなければ pe の頭 u バイト
fn unpack(pe: &[u8], c: f64, u: f64, max: f64) -> Result<Vec<u8>, E> {
    if c < u { let (s, t) = sub(pe.len(), 0.0, Some(c)); decompress(&pe[s..t], u, max) } else { let (s, t) = sub(pe.len(), 0.0, Some(u)); Ok(pe[s..t].to_vec()) }
}
unsafe fn file<'a>(p: *const u8, n: usize) -> &'a [u8] { unsafe { if n == 0 { &[] } else { std::slice::from_raw_parts(p, n) } }}   // ポインタ p から n バイト (0 なら空)
fn done(r: Result<Vec<u8>, E>) -> i32 { match r { Ok(v) => { crate::set_result(v); 0 } Err(e) => e as i32 } }   // 答えを RESULT に置いて 0、失敗なら誤りの番号

/// ファイルの頭 (0x80 から 0x3D8 バイトを RS(3, 239) で戻し、圧縮後の長さが正なら 272 バイトに展開) の値。
/// OUT_F64 = dwg_r2007_fh と同じ ([状態 (0 読めた・1 足りない = DataView の RangeError), 値 × 8])。返すのは 0 か E
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dwg_r2007_head(p: *const u8, n: usize, max: f64) -> i32 { unsafe {
    let u = file(p, n);
    let o = &mut *(&raw mut crate::OUT_F64);
    o.clear();
    let (s, t) = sub(u.len(), 128.0, Some(128.0 + 984.0));
    let rs = match decode_rs(&u[s..t], 3.0, 239.0, max) { Ok(v) => v, Err(e) => return e as i32 };
    let comp_l = i32::from_le_bytes(rs[24..28].try_into().unwrap()) as f64;
    let fh = if comp_l > 0.0 {
        let (s, t) = sub(rs.len(), 32.0, Some(32.0 + comp_l));
        match decompress(&rs[s..t], 272.0, max) { Ok(v) => v, Err(e) => return e as i32 }
    } else { let (s, t) = sub(rs.len(), 32.0, Some(304.0)); rs[s..t].to_vec() };
    match r2007_fh_vals(&fh) { Some(v) => { o.push(0.0); o.extend_from_slice(&v); } None => o.push(1.0) }
    0
}}

/// システムのページ (ページの表・区画の表)。c・u = 圧縮後・展開後の大きさ、rep = 繰り返し、off = ファイルの中の位置。
/// RESULT = 展開したなら展開した中身、展開しないなら RS で戻した塊の全体。OUT_F64 = [中身の長さ] (JS はその長さで切って見る。
/// 区画の表の名前は表の外でも塊の中なら読む (dwg-2007.ts)。0.11401 までの subarray と同じ)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dwg_r2007_sys(p: *const u8, n: usize, c: f64, u: f64, rep: f64, off: f64, max: f64) -> i32 { unsafe {
    let f = file(p, n);
    let o = &mut *(&raw mut crate::OUT_F64);
    o.clear();
    let r = (|| {
        let pe_size = align8(c) * rep;
        let bc = ((pe_size + 238.0) / 239.0).floor();
        let rs_size = (to_i32(bc * 255.0 + 7.0) & !7) as f64;
        if !(off >= 1152.0 && off < f.len() as f64) { return Err(E::SysOff); }
        let (s, t) = sub(f.len(), off, Some(off + rs_size));
        let pe = decode_rs(&f[s..t], bc, 239.0, max)?;
        if c < u { let (s, t) = sub(pe.len(), 0.0, Some(c)); let d = decompress(&pe[s..t], u, max)?; Ok((d.len(), d)) } else { let (_, t) = sub(pe.len(), 0.0, Some(u)); Ok((t, pe)) }
    })();
    match r { Ok((len, v)) => { o.push(len as f64); crate::set_result(v); 0 } Err(e) => e as i32 }
}}

/// SameValueZero (JS の Map・Set の鍵の比べ)
fn same(a: f64, b: f64) -> bool { a == b || (a.is_nan() && b.is_nan()) }

/// データの区画。pages = (ページの番号, 圧縮後, 展開後, 区画の中の位置 (無ければ NaN)) × np、phys = (ページの番号, ファイルの中の位置) × nph
/// (ページの表。番号は重ならない)、sec = 区画の大きさ、raw = 1 なら RS で並べ替えずに読む (符号の形 1)。表に無いページ・2 度目のページは飛ばす。
/// 中身 (置いた区画) は RESULT
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dwg_r2007_data(p: *const u8, n: usize, pg: *const f64, np: usize, ph: *const f64, nph: usize, sec: f64, raw: i32, max: f64) -> i32 { unsafe {
    let f = file(p, n);
    let pages = if np == 0 { &[][..] } else { std::slice::from_raw_parts(pg, np * 4) };
    let phys = if nph == 0 { &[][..] } else { std::slice::from_raw_parts(ph, nph * 2) };
    done((|| {
        let mut bufs: Vec<(Vec<u8>, f64)> = Vec::new();
        let mut used: Vec<f64> = Vec::new();
        let mut tot = 0.0f64;
        for q in pages.as_chunks::<4>().0 {
            let (id, c, u, start) = (q[0], q[1], q[2], q[3]);
            let Some(off) = phys.as_chunks::<2>().0.iter().find(|e| same(e[0], id)).map(|e| e[1]) else { continue };
            if used.iter().any(|&x| same(x, id)) { continue; }
            used.push(id);
            if !(u >= 0.0 && c >= 0.0) || tot + u > max { return Err(E::SecBig); }
            let pe_size = align8(c);
            let bc = ((pe_size + 250.0) / 251.0).floor();
            let rs_size = (to_i32(bc * 255.0 + 7.0) & !7) as f64;
            if !(off >= 1152.0) || off + pe_size > f.len() as f64 { return Err(E::PageOff); }
            let pe = if raw != 0 { let (s, t) = sub(f.len(), off, Some(off + pe_size)); f[s..t].to_vec() } else { let (s, t) = sub(f.len(), off, Some(off + rs_size)); decode_rs(&f[s..t], bc, 251.0, max)? };
            let d = unpack(&pe, c, u, max)?;
            tot += d.len() as f64;
            bufs.push((d, start));
        }
        // 前の TS の DwgHelpers.assemblePages
        let a: Vec<f64> = bufs.iter().flat_map(|(d, st)| [*st, d.len() as f64]).collect();
        let len = assemble_len(&a, sec, max);
        if len < 0.0 { return Ok(bufs.into_iter().flat_map(|(d, _)| d).collect()); }
        let mut out = vec![0u8; len as usize];
        for (d, st) in &bufs {
            if *st < len { let (s, t) = sub(d.len(), 0.0, Some(len - st)); out[*st as usize..*st as usize + (t - s)].copy_from_slice(&d[s..t]); }
        }
        Ok(out)
    })())
}}
