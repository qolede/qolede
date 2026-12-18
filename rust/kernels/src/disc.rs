// 【追加 0.9381】CD・DVD・BD のイメージ (ISO 9660・UDF) の目次を読む所のうち、バイトをなめる所。
// 0.9380 までの TypeScript (src/common/disc-image.ts の isoRecords・isoDate・rrInfo の 1 区域・tagOk・udfTime・フォルダの目次 (FID) の並び・
// readIcb の 1 ブロック・allocs の 1 区域。tests/unit/ref/disc-image-ts.ts に凍結) をそのまま写した。
// イメージを読むこと (Blob.slice)・フォルダをたどること・パーティションの対応 (スペアリング・VAT・メタデータ)・名前の文字 (TextDecoder) は JS に残す。
// 結果は f64 の置き場に決まった数ずつ。位置は 4 GB を超えるので f64 で返す (JS の数と同じ)。
use crate::{bytes, set_result, OUT_F64};


const SECTOR: f64 = 2048.0;

fn le16(b: &[u8], o: usize) -> u32 { b[o] as u32 | ((b[o + 1] as u32) << 8) }
fn le32(b: &[u8], o: usize) -> u32 { b[o] as u32 | ((b[o + 1] as u32) << 8) | ((b[o + 2] as u32) << 16) | ((b[o + 3] as u32) << 24) }

/// JS の Date.UTC と同じ値 (ミリ秒)。月 mo は 0 から。年が 0〜99 なら 1900 を足す (Date.UTC の決まり)。時・分・秒が範囲の外でもそのまま足す
fn date_utc(y: i64, mo: i64, d: i64, h: i64, mi: i64, s: i64, ms: i64) -> f64 {
    let y = if (0..=99).contains(&y) { 1900 + y } else { y };
    let ym = y + mo.div_euclid(12);
    let mn = mo.rem_euclid(12) + 1;
    // 年月日から 1970-01-01 からの日数 (proleptic グレゴリオ暦)
    let (yy, mm) = if mn <= 2 { (ym - 1, mn + 9) } else { (ym, mn - 3) };
    let era = yy.div_euclid(400);
    let yoe = yy - era * 400;
    let doy = (153 * mm + 2) / 5;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146097 + doe - 719468 + (d - 1);
    (days * 86_400_000 + h * 3_600_000 + mi * 60_000 + s * 1000 + ms) as f64
}

/// ディレクトリレコードの日時 (7 バイト)。読めなければ NaN
fn iso_date(b: &[u8], o: usize) -> f64 {
    let mo = b[o + 1] as i64;
    let d = b[o + 2] as i64;
    if mo == 0 || mo > 12 || d == 0 || d > 31 || b[o] == 0 { return f64::NAN; }
    let tz = b[o + 6] as i8 as i64;
    date_utc(1900 + b[o] as i64, mo - 1, d, b[o + 3] as i64, b[o + 4] as i64, b[o + 5] as i64, 0) - (tz * 15 * 60000) as f64
}

/// ISO 9660 のディレクトリの区画 dir からレコードを読む。1 つに f64 を 9 個ずつ:
/// lba・大きさ・フラグ・名前の位置・名前の長さ・システム使用域の位置・その長さ・日時 (NaN は無し)・中身の位置 (バイト)
#[no_mangle]
pub unsafe extern "C" fn iso_records(data: *const u8, len: usize, su_skip: usize) -> usize {
    let dir = bytes(data, len);
    let mut out = std::mem::take(&mut *std::ptr::addr_of_mut!(OUT_F64));
    out.clear();
    let mut p = 0usize;
    let mut n = 0usize;
    while p < dir.len() {
        let l = dir[p] as usize;
        if l == 0 { p = (p / 2048 + 1) * 2048; continue; }   // 区画の残りは 0
        if l < 34 || p + l > dir.len() { break; }
        let nlen = dir[p + 32] as usize;
        if 33 + nlen > l { break; }
        let lba = le32(dir, p + 2);
        let ext = dir[p + 1];
        let su_at = p + 33 + nlen + if nlen % 2 == 1 { 0 } else { 1 };
        let su_s = (su_at + su_skip).min(p + l);
        out.extend_from_slice(&[
            lba as f64, le32(dir, p + 10) as f64, dir[p + 25] as f64, (p + 33) as f64, nlen as f64,
            su_s as f64, (p + l - su_s) as f64, iso_date(dir, p + 18), (lba as f64 + ext as f64) * SECTOR,
        ]);
        n += 1;
        p += l;
    }
    OUT_F64 = out;
    n
}

/// Rock Ridge (SUSP) の 1 区域を読む。NM の名前の切れ端はつないで RESULT に。f64 の置き場に 5 個:
/// 印 (1 = RE、2 = SL、4 = ZF、8 = CL あり、16 = 名前 (NM) あり。長さ 0 の名前もある)、CL の位置、最後の使える CE の区画・位置・長さ (無ければ長さ 0)。max_ce は CE の長さの上限
#[no_mangle]
pub unsafe extern "C" fn rr_area(data: *const u8, len: usize, max_ce: u32) {
    let a = bytes(data, len);
    let mut name: Vec<u8> = Vec::new();
    let (mut flags, mut child, mut ce) = (0u32, 0u32, [0u32; 3]);
    let mut p = 0usize;
    while p + 4 <= a.len() {
        let sig = [a[p], a[p + 1]];
        let l = a[p + 2] as usize;
        if l < 4 || p + l > a.len() { break; }
        match &sig {
            b"NM" if l >= 5 => { if a[p + 4] & 6 == 0 { flags |= 16; name.extend_from_slice(&a[p + 5..p + l]); } }
            b"CE" if l >= 28 => {
                let n = le32(a, p + 20);
                if n > 0 && n <= max_ce { ce = [le32(a, p + 4), le32(a, p + 12), n]; }
            }
            b"RE" => flags |= 1,
            b"CL" if l >= 12 => { flags |= 8; child = le32(a, p + 4); }
            b"SL" => flags |= 2,
            b"ZF" => flags |= 4,
            b"ST" => break,
            _ => {}
        }
        p += l;
    }
    let mut out = std::mem::take(&mut *std::ptr::addr_of_mut!(OUT_F64));
    out.clear();
    out.extend_from_slice(&[flags as f64, child as f64, ce[0] as f64, ce[1] as f64, ce[2] as f64]);
    OUT_F64 = out;
    set_result(name);
}

/// 記述子の札 (16 バイト) の検査: 識別子・札の検査和。だめなら None
fn tag_ok(b: &[u8], o: usize) -> Option<u32> {
    if b.len() < o + 16 { return None; }
    let mut s = 0u32;
    for i in 0..16 { if i != 4 { s += b[o + i] as u32; } }
    if (s & 0xff) as u8 != b[o + 4] { return None; }
    Some(le16(b, o))
}

#[no_mangle]


/// UDF の時刻 (12 バイト)。読めなければ NaN
fn udf_time(b: &[u8], o: usize) -> f64 {
    let tt = le16(b, o);
    let y = le16(b, o + 2) as i64;
    let mo = b[o + 4] as i64;
    let d = b[o + 5] as i64;
    if y == 0 || mo == 0 || mo > 12 || d == 0 || d > 31 { return f64::NAN; }
    let mut tz = (tt & 0xfff) as i64;
    if tz & 0x800 != 0 { tz -= 0x1000; }
    if tz == -2047 || (tt >> 12) != 1 { tz = 0; }
    date_utc(y, mo - 1, d, b[o + 6] as i64, b[o + 7] as i64, b[o + 8] as i64, b[o + 9] as i64 * 10) - (tz * 60000) as f64
}

/// UDF のフォルダの目次 (File Identifier Descriptor の並び) を読む。消したもの・親は飛ばす。1 つに f64 を 5 個ずつ:
/// 印 (file characteristics)・子のパーティション・子のブロック・名前の位置・名前の長さ。札が 257 でない所で止めたら 1 を足して返す (件数 × 2 + 止めたか)
#[no_mangle]
pub unsafe extern "C" fn udf_fids(data: *const u8, len: usize) -> usize {
    let b = bytes(data, len);
    let mut out = std::mem::take(&mut *std::ptr::addr_of_mut!(OUT_F64));
    out.clear();
    let (mut p, mut n, mut broken) = (0usize, 0usize, 0usize);
    while p + 38 <= b.len() {
        if tag_ok(b, p) != Some(257) { broken = 1; break; }
        let ch = b[p + 18];
        let lfi = b[p + 19] as usize;
        let liu = le16(b, p + 36) as usize;
        let cpart = le16(b, p + 28);
        let clbn = le32(b, p + 24);
        let ns = (p + 38 + liu).min(b.len());
        let ne = (p + 38 + liu + lfi).min(b.len());
        p += (38 + liu + lfi + 3) & !3;
        if ch & 0x0C != 0 { continue; }
        out.extend_from_slice(&[ch as f64, cpart as f64, clbn as f64, ns as f64, (ne - ns.min(ne)) as f64]);
        n += 1;
    }
    OUT_F64 = out;
    n * 2 + broken
}

/// File Entry (261)・Extended File Entry (266)・間接 (259) の 1 ブロックを読む。f64 の置き場に 7 個:
/// 札、(259 なら) 先のパーティション・先のブロック、(261・266 なら) ファイルの種類・大きさ・時刻 (NaN は無し)・割り付けの種類・割り付けの区域の位置・長さ。
/// 返す値: 0 = 読めた、1 = 札が違う、2 = 区域がブロックの外 (壊れている)
#[no_mangle]
pub unsafe extern "C" fn udf_icb(data: *const u8, len: usize) -> u32 {
    let b = bytes(data, len);
    let mut out = std::mem::take(&mut *std::ptr::addr_of_mut!(OUT_F64));
    out.clear();
    let t = tag_ok(b, 0);
    let st = match t {
        Some(259) if b.len() >= 46 => { out.extend_from_slice(&[259.0, le16(b, 44) as f64, le32(b, 40) as f64]); 0 }
        Some(t @ (261 | 266)) if b.len() >= if t == 266 { 216 } else { 176 } => {
            let ext = t == 266;
            let file_type = b[27];
            let ad_type = le16(b, 34) & 7;
            let lea = le32(b, if ext { 208 } else { 168 }) as u64;
            let lad = le32(b, if ext { 212 } else { 172 }) as u64;
            let at = (if ext { 216 } else { 176 }) as u64 + lea;
            if at + lad > b.len() as u64 { 2 } else {
                let size = le32(b, 56) as f64 + le32(b, 60) as f64 * 4294967296.0;
                out.extend_from_slice(&[t as f64, file_type as f64, size, udf_time(b, if ext { 92 } else { 84 }), ad_type as f64, at as f64, lad as f64]);
                0
            }
        }
        // 札は合うがブロックが短い (JS は範囲の外を 0 や NaN と読んだ)。ブロックは 2048 バイトなので起きない。壊れとする
        Some(259 | 261 | 266) => 2,
        Some(t) => { out.push(t as f64); 1 }
        None => { out.push(-1.0); 1 }
    };
    OUT_F64 = out;
    st
}

/// 割り付け記述子 (short_ad 8 バイト・long_ad 16 バイト) の 1 区域を読む。1 つに f64 を 4 個ずつ (パーティション・ブロック・長さ・種類)。
/// 続き (種類 3) があれば最後の 4 個がそれで、返す値に 1 を足す (件数 × 2 + 続きがあるか)。ad_type が 0・1 でなければ usize::MAX
#[no_mangle]
pub unsafe extern "C" fn udf_ads(data: *const u8, len: usize, ad_type: u32, part: u32) -> usize {
    let a = bytes(data, len);
    let sz = match ad_type { 0 => 8, 1 => 16, _ => return usize::MAX };
    let mut out = std::mem::take(&mut *std::ptr::addr_of_mut!(OUT_F64));
    out.clear();
    let (mut n, mut next) = (0usize, 0usize);
    let mut p = 0usize;
    while p + sz <= a.len() {
        let raw = le32(a, p);
        let l = raw & 0x3FFFFFFF;
        let ty = raw >> 30;
        if l == 0 { break; }
        let pt = if ad_type == 0 { part } else { le16(a, p + 8) };
        out.extend_from_slice(&[pt as f64, le32(a, p + 4) as f64, l as f64, ty as f64]);
        if ty == 3 { next = 1; break; }
        n += 1;
        p += sz;
    }
    OUT_F64 = out;
    n * 2 + next
}
