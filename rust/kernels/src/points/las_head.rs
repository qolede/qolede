// 【追加 0.10975】点群の LAS・LAZ の見出しを Rust で読む。src/app/formats/points/point-read.ts の lasHeader・lasCs・lasEvlrCs の見出しの読み・
// lasNotes (LAS 1.5 の計測の日時)・colScaleOf と、laszip・COPC の VLR を探す所 (0.10974 まで。tests/unit/ref/points-10975/point-read.ts に凍結) を写した。
// ファイルを切り出して読むのは JS (File.slice) のまま。
//
// las_head(位置, 長さ, ファイルの大きさ) → 0 なら OUT_F64 に
//   [major, minor, 見出しの大きさ, 点の始め, VLR の数, 点形式, 1 点のバイト, 点の数, 倍率 ×3, 足す数 ×3, laszip か, 除外の印を見るか,
//    系の名前 (始め, 長さ), laszip の VLR の番号 (無ければ -1), COPC の VLR の番号 (-1), EVLR の位置, EVLR の数 (見なければ 0), VLR の数,
//    (名前 (始め, 長さ), id, 中身の位置, 長さ)…]、文字は RESULT (1 バイト = 1 字)。座標系 (GeoKey の EPSG か WKT) は las_cs で別に。
//   1 = LAS でない、2 = 対応していない点形式 (OUT_F64 = [点形式, 1 点のバイト])
use crate::{bytes, set_result};
use crate::base::jsutil::{js_num_str, Json};

fn u16le(b: &[u8], p: usize) -> u32 { u16::from_le_bytes([b[p], b[p + 1]]) as u32 }   // 位置 p の 16 ビット (リトルエンディアン)
fn u32le(b: &[u8], p: usize) -> u32 { u32::from_le_bytes([b[p], b[p + 1], b[p + 2], b[p + 3]]) }   // 位置 p の 32 ビット
fn u64le(b: &[u8], p: usize) -> u64 { let mut a = [0u8; 8]; a.copy_from_slice(&b[p..p + 8]); u64::from_le_bytes(a) }   // 位置 p の 64 ビット
fn f64le(b: &[u8], p: usize) -> f64 { f64::from_bits(u64le(b, p)) }   // 位置 p の 64 ビットの小数 (下位が先)
/// ascii (0 まで。範囲の外は JS の DataView と同じく読めない → None)
fn ascii(b: &[u8], at: usize, len: usize) -> Option<&[u8]> {
    for i in 0..len {
        let c = *b.get(at + i)?;
        if c == 0 { return Some(&b[at..at + i]); }
    }
    Some(&b[at..at + len])
}
fn point_len(pdrf: u32) -> Option<u32> { [20, 28, 26, 34, 57, 63, 30, 36, 38, 59, 67].get(pdrf as usize).copied() }   // LAS の点形式 pdrf の 1 点のバイト数
fn point_rgb_at(pdrf: u32) -> Option<usize> { match pdrf { 2 => Some(20), 3 | 5 => Some(28), 7 | 8 | 10 => Some(30), _ => None } }   // LAS の点形式 pdrf で RGB が始まる位置 (無ければ None)

/// lasHeader
/// # Safety
/// data は len バイト
#[unsafe(no_mangle)]
pub unsafe extern "C" fn las_head(data: *const u8, len: usize, file_size: f64) -> u32 { unsafe {
    let b = bytes(data, len);
    if b.len() < 227 || ascii(b, 0, 4) != Some(b"LASF") { crate::OUT_F64 = Vec::new(); return 1; }
    let (major, minor) = (b[24] as u32, b[25] as u32);
    let hdr = u16le(b, 94) as usize;
    let data_off = u32le(b, 96) as f64;
    let n_vlr = u32le(b, 100);
    let pdrf = (b[104] & 0x3f) as u32;
    let rec_len = u16le(b, 105);
    let mut count = u32le(b, 107) as f64;
    let v14 = major == 1 && minor >= 4 && hdr >= 375 && b.len() >= 375;
    if v14 {
        let big = u64le(b, 247);
        if count == 0.0 || big > count as u64 { count = big as f64; }
    }
    let sc = [f64le(b, 131), f64le(b, 139), f64le(b, 147)];
    let off = [f64le(b, 155), f64le(b, 163), f64le(b, 171)];
    let mut pool: Vec<u8> = Vec::new();
    let mut vl: Vec<f64> = Vec::new();
    let (mut at, mut laszip, mut lz, mut copc) = (hdr, false, -1.0, -1.0);
    let mut i = 0u32;
    let mut nv = 0usize;
    while i < n_vlr && at + 54 <= b.len() {
        let user = ascii(b, at + 2, 16).unwrap_or(&[]);
        let (id, l) = (u16le(b, at + 18), u16le(b, at + 20));
        if user == b"laszip encoded" && id == 22204 { laszip = true; if lz < 0.0 { lz = nv as f64; } }
        if user == b"copc" && id == 1 && l >= 56 && copc < 0.0 { copc = nv as f64; }
        vl.extend_from_slice(&[pool.len() as f64, user.len() as f64, id as f64, (at + 54) as f64, l as f64]);
        pool.extend_from_slice(user);
        at += 54 + l as usize;
        i += 1;
        nv += 1;
    }
    if point_len(pdrf).is_none_or(|p| rec_len < p) { crate::OUT_F64 = vec![pdrf as f64, rec_len as f64]; return 2; }
    let mut data_end = file_size;
    if v14 {
        let ev = u64le(b, 235) as f64;
        if u32le(b, 243) > 0 && ev >= data_off && ev < data_end { data_end = ev; }
    }
    if !laszip { let avail = (0f64.max(data_end - data_off) / rec_len as f64).floor(); if count == 0.0 || count > avail { count = avail; } }
    let sys = ascii(b, 26, 32).unwrap_or(&[]);
    let sys_at = pool.len();
    pool.extend_from_slice(sys);
    // lasEvlrCs の頭 (見出し 375 バイト以上・1.4 以上のときだけ)
    let (ev_at, ev_n) = if b.len() >= 375 && major == 1 && minor >= 4 { (u64le(b, 235) as f64, u32le(b, 243) as f64) } else { (0.0, 0.0) };
    let mut o = vec![major as f64, minor as f64, hdr as f64, data_off, n_vlr as f64, pdrf as f64, rec_len as f64, count,
        sc[0], sc[1], sc[2], off[0], off[1], off[2], if laszip { 1.0 } else { 0.0 }, if major > 1 || minor >= 1 { 1.0 } else { 0.0 },
        sys_at as f64, sys.len() as f64, lz, copc, ev_at, ev_n, nv as f64];
    o.extend_from_slice(&vl);
    crate::OUT_F64 = o;
    set_result(pool);
    0
}}

/// lasCs: VLR の並び (desc = [数, (LASF_Projection か, id, 中身の位置, 長さ)…]) から GeoKey の EPSG か WKT。結果は RESULT の文字 (無ければ空)
/// wkt_first: 見出しの WKT の印 (LAS 1.4 の Global Encoding の bit 4) があるとき。座標系は WKT と決まっているので、GeoKey があっても WKT を先に使う
fn cs_scan(b: &[u8], v: &[(bool, u32, usize, usize)], wkt_first: bool) -> Vec<u8> {
    let mut epsg: Option<Vec<u8>> = None;
    let mut wkt: Option<Vec<u8>> = None;
    for &(proj, id, at, l) in v {
        if at + l > b.len() { continue; }
        if proj && id == 34735 && l >= 8 {
            let n = u16le(b, at + 6) as usize;
            let mut i = 0;
            while i < n && 8 + i * 8 + 8 <= l {
                let o = at + 8 + i * 8;
                if u16le(b, o) == 3072 && u16le(b, o + 2) == 0 { let val = u16le(b, o + 6); if val > 0 && val < 32767 { if !wkt_first { return format!("EPSG:{val}").into_bytes(); } epsg.get_or_insert_with(|| format!("EPSG:{val}").into_bytes()); } }
                i += 1;
            }
        }
        if proj && id == 2112 && wkt.as_ref().is_none_or(|w| w.is_empty()) { wkt = Some(ascii(b, at, l.min(4000)).unwrap_or(&[]).to_vec()); }
    }
    match wkt { Some(w) if !w.is_empty() => w, _ => epsg.unwrap_or_default() }
}
/// 見出しの VLR の座標系 (las_head と同じ並びを読み直す)
/// # Safety
/// data は len バイト
#[unsafe(no_mangle)]
pub unsafe extern "C" fn las_cs(data: *const u8, len: usize) -> u32 { unsafe {
    let b = bytes(data, len);
    if b.len() < 227 { set_result(Vec::new()); return 0; }
    let hdr = u16le(b, 94) as usize;
    let n_vlr = u32le(b, 100);
    let mut v = Vec::new();
    let (mut at, mut i) = (hdr, 0u32);
    while i < n_vlr && at + 54 <= b.len() {
        let user = ascii(b, at + 2, 16).unwrap_or(&[]);
        let (id, l) = (u16le(b, at + 18), u16le(b, at + 20) as usize);
        v.push((user == b"LASF_Projection", id, at + 54, l));
        at += 54 + l;
        i += 1;
    }
    set_result(cs_scan(b, &v, u16le(b, 6) & 0x10 != 0 && b[24] == 1 && b[25] >= 4));
    0
}}
/// lasEvlrCs の 1 つの EVLR の見出し (60 バイト): [0 飛ばす・1 座標系を読む・-1 やめる, 中身の長さ]。rest = ファイルの残り (見出しの後ろ)
/// # Safety
/// data は len バイト
#[unsafe(no_mangle)]
pub unsafe extern "C" fn las_evlr(data: *const u8, len: usize, rest: f64, cs_max: f64) -> u32 { unsafe {
    let b = bytes(data, len);
    if b.len() < 60 { crate::OUT_F64 = vec![-1.0, 0.0]; return 0; }
    let user = ascii(b, 2, 16).unwrap_or(&[]);
    let id = u16le(b, 18);
    let l = u64le(b, 20);
    if (l as u128) > rest as u128 { crate::OUT_F64 = vec![-1.0, 0.0]; return 0; }
    let lf = l as f64;
    let want = user == b"LASF_Projection" && (id == 2112 || id == 34735) && lf <= cs_max;
    crate::OUT_F64 = vec![if want { 1.0 } else { 0.0 }, lf, id as f64];
    0
}}
/// EVLR の中身 1 つ (id) の座標系
/// # Safety
/// data は len バイト
#[unsafe(no_mangle)]
pub unsafe extern "C" fn las_evlr_cs(data: *const u8, len: usize, id: u32) -> u32 { unsafe {
    let b = bytes(data, len);
    set_result(cs_scan(b, &[(true, id, 0, b.len())], false));
    0
}}

/// colScaleOf (色の枠: 0 = 8 ビット、8 = 16 ビット、色の無い点形式は 1)
/// # Safety
/// data は len バイト
#[unsafe(no_mangle)]
pub unsafe extern "C" fn las_col_scale(data: *const u8, len: usize, pdrf: u32, rec_len: usize, probe: usize) -> f64 { unsafe {
    let b = bytes(data, len);
    let Some(rgb) = point_rgb_at(pdrf) else { return 1.0 };
    if rec_len == 0 { return 0.0; }
    let n = (b.len() / rec_len).min(probe);
    let mut m = 0;
    for i in 0..n {
        let o = i * rec_len + rgb;
        m = m.max(u16le(b, o)).max(u16le(b, o + 2)).max(u16le(b, o + 4));
    }
    if m > 255 { 8.0 } else { 0.0 }
}}

// ---- LAS 1.5 の知らせ (lasNotes) ----
fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {   // 年月日 (月は 1 始まり) を 1970-01-01 からの日数に
    let y = if m <= 2 { y - 1 } else { y };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146097 + doe - 719468
}
fn utc(y: i64, mo: i64, d: i64, h: i64, mi: i64, s: i64) -> f64 { ((days_from_civil(y, mo + 1, d) * 86400 + h * 3600 + mi * 60 + s) * 1000) as f64 }   // 年月日時分秒から UTC のミリ秒にする (月は 0 始まり)
fn civil(days: i64) -> (i64, i64, i64) {   // 1970-01-01 からの日数を (年, 月, 日) にする
    let z = days + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (if m <= 2 { y + 1 } else { y }, m, d)
}
/// gpsLeapSeconds
fn leap(g: f64) -> f64 {
    const T: [(i64, [i64; 3]); 18] = [(18, [2017, 0, 1]), (17, [2015, 6, 1]), (16, [2012, 6, 1]), (15, [2009, 0, 1]), (14, [2006, 0, 1]), (13, [1999, 0, 1]),
        (12, [1997, 6, 1]), (11, [1996, 0, 1]), (10, [1994, 6, 1]), (9, [1993, 6, 1]), (8, [1992, 6, 1]), (7, [1991, 0, 1]),
        (6, [1990, 0, 1]), (5, [1988, 0, 1]), (4, [1985, 6, 1]), (3, [1983, 6, 1]), (2, [1982, 6, 1]), (1, [1981, 6, 1])];
    for (s, d) in T { if g >= utc(d[0], d[1], d[2], 0, 0, s) { return s as f64; } }
    0.0
}
/// new Date(v) の時刻 (TimeClip)。NaN なら None
fn time_clip(v: f64) -> Option<i64> { if !v.is_finite() || v.abs() > 8.64e15 { None } else { Some(v.trunc() as i64) } }
fn iso19(ms: i64) -> (i64, String) {   // ミリ秒から (年, "YYYY-MM-DD hh:mm:ss" の文字) を作る
    let days = ms.div_euclid(86_400_000);
    let r = ms.rem_euclid(86_400_000) / 1000;
    let (y, m, d) = civil(days);
    (y, format!("{:04}-{:02}-{:02} {:02}:{:02}:{:02}", y, m, d, r / 3600, (r / 60) % 60, r % 60))
}
/// lasNotes → RESULT (JSON の文字の並び)
/// # Safety
/// data は len バイト
#[unsafe(no_mangle)]
pub unsafe extern "C" fn las_notes(data: *const u8, len: usize) -> u32 { unsafe {
    let b = bytes(data, len);
    let mut out: Vec<String> = Vec::new();
    (|| {
        if b.len() < 227 { return; }
        let (major, minor, hdr, pdrf) = (b[24], b[25], u16le(b, 94), (b[104] & 0x3f) as u32);
        if major != 1 || minor < 5 { return; }
        let ge = u16le(b, 6);
        if pdrf < 6 { out.push(format!("LAS 1.5 では点形式 {pdrf} は無効です (1.5 は点形式 6〜10)。読めるので表示しています")); }
        if ge & 0x10 == 0 { out.push("LAS 1.5 では座標系を WKT で書く決まりですが、見出しの WKT の印 (Global Encoding の bit 4) がありません".into()); }
        if hdr < 393 || b.len() < 393 { return; }
        let (t_max, t_min, off) = (f64le(b, 375), f64le(b, 383), u16le(b, 391));
        if ge & 1 == 0 || !t_min.is_finite() || !t_max.is_finite() || t_max < t_min || (t_min == 0.0 && t_max == 0.0) { return; }
        let base = if ge & 0x40 != 0 { off as f64 * 1e6 } else { 1e9 };
        let epoch = utc(1980, 0, 6, 0, 0, 0);
        let at = |t: f64| { let g = epoch + (t + base) * 1000.0; time_clip(g - leap(g) * 1000.0) };
        let (Some(a), Some(c)) = (at(t_min), at(t_max)) else { return };
        let ((ya, sa), (yc, sc)) = (iso19(a), iso19(c));
        if ya < 1980 || yc > 2200 { return; }
        out.push(format!("計測の日時 (GPS 時刻の範囲、UTC): {} 〜 {}{}", sa, sc, if ge & 0x40 != 0 { format!(" (時刻の基準 Time Offset {})", js_num_str(off as f64)) } else { String::new() }));
    })();
    let mut j = Json::new();
    j.raw("[");
    for s in &out { j.sep(); j.str(s); }
    j.raw("]");
    set_result(j.s.into_bytes());
    0
}}
