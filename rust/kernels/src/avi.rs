// 【追加 0.9381】AVI (RIFF) の見出し (hdrl) と、映像・音のチャンクの位置の並び (idx1・movi) を読む所。
// 0.9380 までの TypeScript (src/app/formats/media/avi.ts の readHdrl・aviChunks。tests/unit/ref/avi-ts.ts に凍結) をそのまま写した。
// ファイルを読むのは JS (Blob.slice) で、ここは渡されたバイト列を読む。範囲の外のバイトは JS の undefined と同じく 0 と読む
// (見出しの大きさの欄が実際より大きい壊れたファイルで、前と同じ値になるように)。位置は 4 GB を超えるので u64 で数える。
use crate::{bytes, OUT_F64};

#[inline]
fn at(b: &[u8], i: u64) -> u32 { if i < b.len() as u64 { b[i as usize] as u32 } else { 0 } }   // 位置 i の 1 バイト (範囲外は 0)
fn u32le(b: &[u8], o: u64) -> u32 { at(b, o) | (at(b, o + 1) << 8) | (at(b, o + 2) << 16) | (at(b, o + 3) << 24) }   // 位置 o の 32 ビット整数 (リトルエンディアン)
fn u16le(b: &[u8], o: u64) -> u32 { at(b, o) | (at(b, o + 1) << 8) }   // 位置 o の 16 ビット整数 (リトルエンディアン)

#[derive(Default, Clone)]
struct Stream {   // 流れ 1 本の見出し (strh・strf) の値
    has_strh: bool,
    ty: u32, handler: u32, scale: u32, rate: u32,
    vid: bool, width: f64, height: f64, comp: u32,
    comp_from: u32,
    aud: bool, format_tag: u32, channels: u32, sample_rate: u32, block_align: u32, bits: u32, spb: Option<u32>,
}
const VIDS: u32 = u32::from_le_bytes(*b"vids");
const AUDS: u32 = u32::from_le_bytes(*b"auds");
const LIST: u32 = u32::from_le_bytes(*b"LIST");
const STRL: u32 = u32::from_le_bytes(*b"strl");
const STRH: u32 = u32::from_le_bytes(*b"strh");
const STRF: u32 = u32::from_le_bytes(*b"strf");

fn walk(b: &[u8], s: u64, e: u64, cur: Option<&mut Stream>, out: &mut Vec<Stream>) {   // s から e までのチャンクをたどり、流れ (strl) ごとの見出し (strh・strf) を out に集める。cur は今読んでいる流れ
    let mut cur = cur;
    let mut p = s;
    while p + 8 <= e {
        let id = u32le(b, p);
        let size = u32le(b, p + 4) as u64;
        let d = p + 8;
        if id == LIST && u32le(b, d) == STRL && cur.is_none() {
            let mut st = Stream { scale: 1, ..Default::default() };
            walk(b, d + 4, e.min(d + size), Some(&mut st), out);
            if st.has_strh { out.push(st); }
        } else if id == STRH && size >= 28 {
            if let Some(c) = cur.as_deref_mut() {
                c.has_strh = true;
                c.ty = u32le(b, d);
                c.handler = u32le(b, d + 4);
                c.scale = match u32le(b, d + 20) { 0 => 1, x => x };
                c.rate = u32le(b, d + 24);
            }
        } else if id == STRF
            && let Some(c) = cur.as_deref_mut() {
                if c.has_strh && c.ty == VIDS && size >= 20 {
                    c.vid = true;
                    c.width = (u32le(b, d + 4) as i32 as f64).abs();
                    c.height = (u32le(b, d + 8) as i32 as f64).abs();
                    c.comp = u32le(b, d + 16);
                    c.comp_from = 1;
                } else if c.has_strh && c.ty == AUDS && size >= 14 {
                    c.aud = true;
                    c.comp_from = 2;
                    c.format_tag = u16le(b, d);
                    c.channels = u16le(b, d + 2);
                    c.sample_rate = u32le(b, d + 4);
                    c.block_align = u16le(b, d + 12);
                    c.bits = if size >= 16 { u16le(b, d + 14) } else { 8 };
                    if c.format_tag == 0x11 && size >= 20 { c.spb = Some(u16le(b, d + 18)); }
                }
            }
        p = d + size + (size & 1);
    }
}

/// hdrl の中身 (LIST の頭の 12 バイトの後) を読む。流れ 1 つに f64 を 16 個ずつ置く:
/// type・handler・scale・rate (4 文字は u32 のまま)、映像か (0/1)・幅・高さ・biCompression、音か (0/1)・形式の番号・音の数・標本の速さ・
/// blockAlign・ビット数・1 塊の標本の数 (無ければ -1)、compression を最後に決めた strf (0 無し・1 映像・2 音)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn avi_hdrl(data: *const u8, len: usize) -> usize { unsafe {
    let b = bytes(data, len);
    let mut streams = Vec::new();
    walk(b, 0, b.len() as u64, None, &mut streams);
    let mut out = std::mem::take(&mut *(&raw mut OUT_F64));
    out.clear();
    for s in &streams {
        out.extend_from_slice(&[
            s.ty as f64, s.handler as f64, s.scale as f64, s.rate as f64,
            if s.vid { 1.0 } else { 0.0 }, s.width, s.height, s.comp as f64,
            if s.aud { 1.0 } else { 0.0 }, s.format_tag as f64, s.channels as f64, s.sample_rate as f64,
            s.block_align as f64, s.bits as f64, s.spb.map_or(-1.0, |x| x as f64), s.comp_from as f64,
        ]);
    }
    OUT_F64 = out;
    streams.len()
}}

/// チャンクの名前 (00dc・01wb など) の頭の 2 文字が流れの番号 n か
#[inline]
fn want(b: &[u8], p: u64, n: u32) -> bool {
    (at(b, p) as i32 - 48) == (n / 10) as i32 && (at(b, p + 1) as i32 - 48) == (n % 10) as i32
}

/// idx1 の中身 ix から流れ n のチャンクの (中身の位置, 大きさ) を f64 の置き場に 2 つずつ並べる。base は位置の起点 (JS が最初の項目で決めたもの)。
/// count は前から並んでいる数、max を超えたら 2 を返す (超えた所まで置く)。できたら 0
#[unsafe(no_mangle)]
pub unsafe extern "C" fn avi_idx1(data: *const u8, len: usize, n: u32, base: f64, count: f64, max: f64) -> u32 { unsafe {
    let ix = bytes(data, len);
    idx1_list(ix, n, base, count, max)
}}
/// 【追加 0.9966】idx1 の最初の項目の位置の欄 (movi からの相対か、ファイルの頭からかを JS が確かめるために読む所)。項目が無ければ -1
#[unsafe(no_mangle)]
pub unsafe extern "C" fn avi_idx1_first(data: *const u8, len: usize) -> f64 { unsafe {
    let ix = bytes(data, len);
    if ix.len() < 16 { -1.0 } else { u32le(ix, 8) as f64 }
}}
/// 【追加 0.9966】avi_idx1 の起点を部品で決める版。rel は「movi の位置 + 最初の項目の位置の欄」から読んだ 4 バイト。
/// それが最初の項目の名前と同じなら位置は movi からの相対 (起点 movi_pos)、違えばファイルの頭から (起点 0)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn avi_idx1_rel(data: *const u8, len: usize, n: u32, rel: *const u8, rel_len: usize, movi_pos: f64, count: f64, max: f64) -> u32 { unsafe {
    let ix = bytes(data, len);
    let r = bytes(rel, rel_len);
    let base = if r.len() == 4 && ix.len() >= 4 && r == &ix[..4] { movi_pos } else { 0.0 };
    idx1_list(ix, n, base, count, max)
}}
unsafe fn idx1_list(ix: &[u8], n: u32, base: f64, count: f64, max: f64) -> u32 { unsafe {   // 索引 idx1 から流れ n の (中身の位置, 大きさ) を並べる。戻り値は 0、数が max を超えたら 2
    let mut out = std::mem::take(&mut *(&raw mut OUT_F64));
    out.clear();
    let mut k = count;
    let mut st = 0;
    let mut p = 0u64;
    while p + 16 <= ix.len() as u64 {
        if want(ix, p, n) {
            out.push(base + u32le(ix, p + 8) as f64 + 8.0);
            out.push(u32le(ix, p + 12) as f64);
            k += 1.0;
        }
        if k > max { st = 2; break; }
        p += 16;
    }
    OUT_F64 = out;
    st
}}

/// movi の LIST をたどる (JS の積み (位置, 終わり) を受け取って続ける)。win はファイルの win_start からの窓、eof は窓がファイルの終わりまで届くか。
/// 窓の中で読めるだけ読み、流れ n のチャンクの (中身の位置, 大きさ) を f64 の置き場に 2 つずつ置く。残った積みは RESULT に f64 の並び。
/// 返す値: 0 = たどり終えた、1 = 窓の先が要る (積みの先頭の位置から読み直す)、2 = count (前からの数) と合わせて max を超えた
#[unsafe(no_mangle)]
pub unsafe extern "C" fn avi_movi(data: *const u8, len: usize, win_start: f64, eof: u32, stack: *const f64, nstack: usize, n: u32, count: f64, max: f64) -> u32 { unsafe {
    let w = bytes(data, len);
    let ws = win_start as u64;
    let we = ws + w.len() as u64;
    let mut stk: Vec<(u64, u64)> = (0..nstack).map(|i| (*stack.add(2 * i) as u64, *stack.add(2 * i + 1) as u64)).collect();
    let mut out = std::mem::take(&mut *(&raw mut OUT_F64));
    out.clear();
    let mut k = count;
    let mut st = 0u32;
    loop {
        let Some(&(tp, te)) = stk.last() else { break };
        if tp + 8 > te { stk.pop(); continue; }
        // JS は 12 バイトを読み、8 バイトに満たなければ (ファイルの終わり) 積みを下ろした
        if tp < ws || (tp + 12 > we && eof == 0) { st = 1; break; }
        let avail = we.saturating_sub(tp).min(12);
        if avail < 8 { stk.pop(); continue; }
        let o = tp - ws;
        let id = u32le(w, o);
        let size = u32le(w, o + 4) as u64;
        let top = stk.last_mut().unwrap();
        top.0 = tp + 8 + size + (size & 1);
        if id == LIST { stk.push((tp + 12, te.min(tp + 8 + size))); continue; }
        if want(w, o, n) { out.push((tp + 8) as f64); out.push(size as f64); k += 1.0; }
        if k > max { st = 2; break; }
    }
    OUT_F64 = out;
    let mut r: Vec<u8> = Vec::with_capacity(stk.len() * 16);
    for (p, e) in &stk { r.extend_from_slice(&(*p as f64).to_le_bytes()); r.extend_from_slice(&(*e as f64).to_le_bytes()); }
    crate::set_result(r);
    st
}}

// ---- 【追加 0.9751】一番上のたどり・Motion JPEG のハフマン表・PCM の音 (0.9741 までの avi.ts の parseAvi・withHuffman・audioToS16 を写した。
// 前の版は tests/unit/ref/avi-ts.ts) ----

const RIFF: u32 = u32::from_le_bytes(*b"RIFF");
const AVI_: u32 = u32::from_le_bytes(*b"AVI ");
const HDRL: u32 = u32::from_le_bytes(*b"hdrl");
const MOVI: u32 = u32::from_le_bytes(*b"movi");
const IDX1: u32 = u32::from_le_bytes(*b"idx1");
// 状態 (JS の Float64Array 10 個。呼ぶたびに渡して書き戻す)
const T_PHASE: usize = 0;   // 0 = RIFF の見出し、1 = RIFF の中の並び
const T_RIFF: usize = 1;
const T_RIFF_END: usize = 2;
const T_P: usize = 3;
const T_N: usize = 4;       // 読んだ RIFF の数 (64 まで)
const T_K: usize = 5;       // RIFF の中の項目の数 (4096 まで)
const T_HAVE: usize = 6;    // 流れが読めた (JS が hdrl を読んで書く)
const T_A: usize = 7;       // 窓を読む位置か、hdrl の中身の位置
const T_B: usize = 8;       // hdrl の中身の長さ (負もある。JS の slice は空)
const T_IDX1: usize = 9;    // idx1 を見つけた

/// RIFF の AVI の一番上 (RIFF・AVIX の並び、その中の hdrl・movi・idx1) をたどる。win はファイルの win_start からの窓。
/// movi は [1, 始め, 終わり]、idx1 は [2, 中身の位置, 大きさ] を f64 の置き場に置く。返す値: 0 = たどり終えた、1 = 状態の T_A から窓を読んで呼び直す、
/// 2 = hdrl を読む (位置 T_A・長さ T_B。読んで流れがあれば T_HAVE を 1 にして呼び直す)、3 = hdrl が header_max より大きい、4 = AVI でない
#[unsafe(no_mangle)]
pub unsafe extern "C" fn avi_top(data: *const u8, len: usize, win_start: f64, file_size: f64, header_max: f64, state: *mut f64) -> u32 { unsafe {
    let w = bytes(data, len);
    let st = std::slice::from_raw_parts_mut(state, 10);
    let ws = win_start as u64;
    let we = ws + w.len() as u64;
    let size = file_size as u64;
    let out = &mut *(&raw mut OUT_F64);
    out.clear();
    if size < 12 { return 4; }
    loop {
        // 見出しを読む位置と長さ (ファイルの終わりで切れる)
        let q = if st[T_PHASE] == 0.0 { st[T_RIFF] as u64 } else { st[T_P] as u64 };
        if st[T_PHASE] == 0.0 {
            if !(q + 12 <= size && st[T_N] < 64.0) { return 0; }
        } else if !(q + 8 <= st[T_RIFF_END] as u64 && st[T_K] < 4096.0) {
            let (riff, end) = (st[T_RIFF] as u64, st[T_RIFF_END] as u64);
            st[T_RIFF] = (end + ((end - riff) & 1)) as f64;
            st[T_N] += 1.0;
            st[T_PHASE] = 0.0;
            continue;
        }
        let need = 12.min(size - q);
        if q < ws || q + need > we { st[T_A] = q as f64; return 1; }
        let c = &w[(q - ws) as usize..(q - ws + need) as usize];
        if st[T_PHASE] == 0.0 {
            if st[T_N] == 0.0 && !(u32le(c, 0) == RIFF && u32le(c, 8) == AVI_) { return 4; }
            if u32le(c, 0) != RIFF { return 0; }
            st[T_RIFF_END] = (size.min(q + 8 + u32le(c, 4) as u64)) as f64;
            st[T_P] = (q + 12) as f64;
            st[T_K] = 0.0;
            st[T_PHASE] = 1.0;
            continue;
        }
        let id = u32le(c, 0);
        let sz = u32le(c, 4) as u64;
        let riff_end = st[T_RIFF_END] as u64;
        st[T_K] += 1.0;
        st[T_P] = (q + 8 + sz + (sz & 1)) as f64;
        if id == LIST && u32le(c, 8) == HDRL && st[T_HAVE] == 0.0 {
            if sz as f64 > header_max { return 3; }
            st[T_A] = (q + 12) as f64;
            st[T_B] = sz as f64 - 4.0;
            return 2;
        } else if id == LIST && u32le(c, 8) == MOVI {
            out.extend_from_slice(&[1.0, (q + 12) as f64, riff_end.min(q + 8 + sz) as f64]);
        } else if id == IDX1 && st[T_IDX1] == 0.0 {
            st[T_IDX1] = 1.0;
            out.extend_from_slice(&[2.0, (q + 8) as f64, sz.min(riff_end - q - 8) as f64]);
        }
    }
}}

/// JPEG の付録 K.3 の標準のハフマン表 (DHT の区切り 1 つ。輝度・色の DC と AC)
fn std_dht() -> Vec<u8> {
    const DC_BITS_L: [u8; 16] = [0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0];
    const DC_BITS_C: [u8; 16] = [0, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0];
    const AC_BITS_L: [u8; 16] = [0, 2, 1, 3, 3, 2, 4, 3, 5, 5, 4, 4, 0, 0, 1, 0x7d];
    const AC_BITS_C: [u8; 16] = [0, 2, 1, 2, 4, 4, 3, 4, 7, 5, 4, 4, 0, 1, 2, 0x77];
    const DC_VALS: [u8; 12] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    const AC_VALS_L: [u8; 162] = [
        0x01, 0x02, 0x03, 0x00, 0x04, 0x11, 0x05, 0x12, 0x21, 0x31, 0x41, 0x06, 0x13, 0x51, 0x61, 0x07, 0x22, 0x71, 0x14, 0x32, 0x81, 0x91, 0xa1, 0x08,
        0x23, 0x42, 0xb1, 0xc1, 0x15, 0x52, 0xd1, 0xf0, 0x24, 0x33, 0x62, 0x72, 0x82, 0x09, 0x0a, 0x16, 0x17, 0x18, 0x19, 0x1a, 0x25, 0x26, 0x27, 0x28,
        0x29, 0x2a, 0x34, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48, 0x49, 0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59,
        0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69, 0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88, 0x89,
        0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7, 0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6,
        0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3, 0xc4, 0xc5, 0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda, 0xe1, 0xe2,
        0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf1, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8, 0xf9, 0xfa];
    const AC_VALS_C: [u8; 162] = [
        0x00, 0x01, 0x02, 0x03, 0x11, 0x04, 0x05, 0x21, 0x31, 0x06, 0x12, 0x41, 0x51, 0x07, 0x61, 0x71, 0x13, 0x22, 0x32, 0x81, 0x08, 0x14, 0x42, 0x91,
        0xa1, 0xb1, 0xc1, 0x09, 0x23, 0x33, 0x52, 0xf0, 0x15, 0x62, 0x72, 0xd1, 0x0a, 0x16, 0x24, 0x34, 0xe1, 0x25, 0xf1, 0x17, 0x18, 0x19, 0x1a, 0x26,
        0x27, 0x28, 0x29, 0x2a, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48, 0x49, 0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58,
        0x59, 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69, 0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x82, 0x83, 0x84, 0x85, 0x86, 0x87,
        0x88, 0x89, 0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7, 0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4,
        0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3, 0xc4, 0xc5, 0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda,
        0xe2, 0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8, 0xf9, 0xfa];
    let mut body: Vec<u8> = Vec::with_capacity(420);
    for (cls, bits, vals) in [(0x00u8, &DC_BITS_L[..], &DC_VALS[..]), (0x10, &AC_BITS_L[..], &AC_VALS_L[..]), (0x01, &DC_BITS_C[..], &DC_VALS[..]), (0x11, &AC_BITS_C[..], &AC_VALS_C[..])] {
        body.push(cls);
        body.extend_from_slice(bits);
        body.extend_from_slice(vals);
    }
    let n = body.len() + 2;
    let mut out = vec![0xFF, 0xC4, (n >> 8) as u8, (n & 0xff) as u8];
    out.extend_from_slice(&body);
    out
}
/// 標準のハフマン表 (試験が中身を確かめる) を RESULT に置く
#[unsafe(no_mangle)]
pub extern "C" fn jpeg_std_dht() { crate::set_result(std_dht()); }

/// ハフマン表 (DHT) の無い JPEG に標準の表を足す。足したら 1 で、足した JPEG を RESULT に置く。表がある・JPEG でない・走査の頭が無ければ 0
#[unsafe(no_mangle)]
pub unsafe extern "C" fn mjpeg_huffman(data: *const u8, len: usize) -> u32 { unsafe {
    let j = bytes(data, len);
    if j.len() < 4 || j[0] != 0xFF || j[1] != 0xD8 { return 0; }
    let mut p = 2usize;
    while p + 4 <= j.len() && j[p] == 0xFF {
        let m = j[p + 1];
        if m == 0xFF { p += 1; continue; }   // 埋め草の FF
        if m == 0xC4 { return 0; }
        if m == 0xDA {
            let t = std_dht();
            let mut out = Vec::with_capacity(j.len() + t.len());
            out.extend_from_slice(&j[..p]);
            out.extend_from_slice(&t);
            out.extend_from_slice(&j[p..]);
            crate::set_result(out);
            return 1;
        }
        if m == 0xD8 || (0xD0..=0xD7).contains(&m) || m == 0x01 { p += 2; continue; }
        p += 2 + (((j[p + 2] as usize) << 8) | j[p + 3] as usize);
    }
    0
}}

/// PCM の音のチャンク (8 ビットは 128 が 0 の符号なし、16 ビットは符号つきのリトルエンディアン) を 16 ビットの標本 (リトルエンディアン) にして RESULT に置く。
/// 16 ビットの終わりの半端な 1 バイトは捨てる。bits が 8・16 でなければ 0
#[unsafe(no_mangle)]
pub unsafe extern "C" fn pcm_s16(data: *const u8, len: usize, bits: u32) -> u32 { unsafe {
    let d = bytes(data, len);
    match bits {
        16 => { crate::set_result(d[..d.len() & !1].to_vec()); 1 }
        8 => {
            let mut out = Vec::with_capacity(d.len() * 2);
            for &b in d { out.extend_from_slice(&(((b as i32 - 128) << 8) as i16).to_le_bytes()); }
            crate::set_result(out);
            1
        }
        _ => 0,
    }
}}

// ---- 【追加 0.9966】前の 2 つの音・MP4 の箱 (0.9965 までの avi.ts の downmix・mp4SampleCodes を写した) ----
/// 3 つ以上の音の 16 ビットの標本 (n 個、ch ずつ) から前の 2 つだけを取る。RESULT に置く
#[unsafe(no_mangle)]
pub unsafe extern "C" fn pcm_downmix(data: *const u8, len: usize, ch: u32) { unsafe {
    let s = bytes(data, len);
    let ch = ch as usize;
    let count = len / 2;
    let n = if ch == 0 { 0 } else { count / ch };
    let mut o = Vec::with_capacity(n * 4);
    for i in 0..n {
        o.extend_from_slice(&s[i * ch * 2..i * ch * 2 + 2]);
        o.extend_from_slice(&s[(i * ch + 1) * 2..(i * ch + 1) * 2 + 2]);
    }
    crate::set_result(o);
}}

/// MP4・3GP の一番上の箱の頭 (位置 p から読んだ 16 バイトまで) を読む。返す値と f64 の置き場:
/// -1 = 読めない (null)、0 = ほかの箱 [次の位置]、1 = ftyp [次の位置, brand の 4 バイト]、2 = moov [中身の位置, 長さ]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn mp4_box(data: *const u8, len: usize, p: f64, fsize: f64) -> i32 { unsafe {
    let h = bytes(data, len);
    let at = |i: usize| -> u32 { if i < h.len() { h[i] as u32 } else { 0 } };
    let be = |i: usize| (at(i) << 24) | (at(i + 1) << 16) | (at(i + 2) << 8) | at(i + 3);
    let mut size = be(0) as f64;
    let mut hl = 8.0;
    let t = [at(4), at(5), at(6), at(7)];
    if size == 1.0 && h.len() >= 16 { size = (be(8) as i32 as f64) * 4294967296.0 + be(12) as f64; hl = 16.0; }
    else if size == 0.0 { size = fsize - p; }
    if size < hl { return -1; }
    if t == [0x66, 0x74, 0x79, 0x70] { OUT_F64 = vec![p + size, at(8) as f64, at(9) as f64, at(10) as f64, at(11) as f64]; return 1; }
    if t == [0x6d, 0x6f, 0x6f, 0x76] {
        if size > 64.0 * 1048576.0 { return -1; }
        OUT_F64 = vec![p + hl, size - hl];
        return 2;
    }
    OUT_F64 = vec![p + size];
    0
}}

/// moov の中身から、標本の記述 (stsd) ごとに最初の記述の 4 文字 (表示できない字は _) を RESULT に並べる。数を返す
#[unsafe(no_mangle)]
pub unsafe extern "C" fn mp4_stsd(data: *const u8, len: usize) -> u32 { unsafe {
    let m = bytes(data, len);
    let mut out = Vec::new();
    let mut n = 0;
    let mut i = 0usize;
    while i + 20 <= m.len() {
        if &m[i..i + 4] == b"stsd" {
            for &c in &m[i + 16..i + 20] { out.push(if (0x21..=0x7e).contains(&c) { c } else { b'_' }); }
            n += 1;
        }
        i += 1;
    }
    crate::set_result(out);
    n
}}
