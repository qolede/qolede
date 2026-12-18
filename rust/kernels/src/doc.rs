// 【追加 0.9087】Word 97-2003 (.doc) と Word 6.0 / 95 の本文の並び (ピース表) と書式の表 (FKP) を読む。
// 0.9086 までは src/office-core/doc.ts の readDoc の中の TypeScript (tests/unit/ref/doc-layout-ts.ts に凍結) で、読み方は同じ。
// 本文の文字も作る: 1 バイトに縮めたピースは Windows-1252 (TextDecoder と同じ表)、そうでなければ UTF-16 (TextDecoder の utf-16le、
// BOM を落とさない。対にならないサロゲートと半端な 1 バイトは U+FFFD)。Word 6.0 / 95 はバイトをそのまま 16 ビットの数に
// (コードページで読むのは段落にしてから JS で)。日本語版などの Word 95 の 2 バイトの単位 (fExtChar) は単位をそのまま返し、JS が読む。
//
// 出力: OUT_F64 = [ピースの数, 文字の書式の数, 段落の書式の数]、続けてピース 4 個ずつ (cs, ce, fc, 縮めたか)、
//   文字の書式・段落の書式 5 個ずつ (f0, f1, s, e, istd)、mode に 16 があれば書式の指定の指図 (0.9092)。本文の文字は RESULT に UTF-16 (リトルエンディアン) で。
// 戻り値: 0 = 読めた、1 = ピースが無い、-1 = 表の外を読もうとした (TypeScript では DataView の RangeError)。
use crate::{bytes, set_result};

const W6: u32 = 1;     // Word 6.0 / 95
const EXT6: u32 = 2;   // Word 95 の 2 バイトの単位 (fExtChar)
const SIMPLE6: u32 = 4;   // Word 6.0 / 95 の「複雑な保存」でないもの (本文は fcMin〜fcMac)
const WITH_OPS: u32 = 16;   // 【追加 0.9092】書式の表の書式の指定も指図にして続けて返す (doc_sprm.rs)
const CJK95: u32 = 32;   // 【追加 0.9092】日本語・韓国語・中国語の Word 95 (書式の指定の番号が少し違う)

struct Oob;
type R<T> = Result<T, Oob>;
fn u16_at(b: &[u8], o: f64) -> R<u16> {
    if !(o >= 0.0) || o + 2.0 > b.len() as f64 { return Err(Oob); }
    let o = o as usize;
    Ok(u16::from_le_bytes([b[o], b[o + 1]]))
}
fn u32_at(b: &[u8], o: f64) -> R<u32> {
    if !(o >= 0.0) || o + 4.0 > b.len() as f64 { return Err(Oob); }
    let o = o as usize;
    Ok(u32::from_le_bytes([b[o], b[o + 1], b[o + 2], b[o + 3]]))
}
/// JS の subarray(begin, end) (小数は切り捨て、長さで抑える)
fn sub(b: &[u8], begin: f64, end: f64) -> &[u8] {
    let l = b.len() as f64;
    let s = begin.trunc().clamp(0.0, l) as usize;
    let e = end.trunc().clamp(0.0, l) as usize;
    if e <= s { &b[s..s] } else { &b[s..e] }
}

// Windows-1252 の 0x80〜0x9F (WHATWG の表。表に無い 5 つは同じ番号の制御文字)
const CP1252_HIGH: [u16; 32] = [
    0x20ac, 0x81, 0x201a, 0x192, 0x201e, 0x2026, 0x2020, 0x2021, 0x2c6, 0x2030, 0x160, 0x2039, 0x152, 0x8d, 0x17d, 0x8f,
    0x90, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x2dc, 0x2122, 0x161, 0x203a, 0x153, 0x9d, 0x17e, 0x178,
];
fn push_1252(out: &mut Vec<u16>, b: &[u8]) {
    for &c in b { out.push(if (0x80..0xA0).contains(&c) { CP1252_HIGH[(c - 0x80) as usize] } else { c as u16 }); }
}
pub(crate) fn push_utf16(out: &mut Vec<u16>, b: &[u8]) {   // 【変更 0.9088】xls_book.rs でも使う
    let n = b.len() / 2;
    let mut i = 0;
    while i < n {
        let u = u16::from_le_bytes([b[i * 2], b[i * 2 + 1]]);
        if (0xD800..0xDC00).contains(&u) {
            if i + 1 < n {
                let v = u16::from_le_bytes([b[i * 2 + 2], b[i * 2 + 3]]);
                if (0xDC00..0xE000).contains(&v) { out.push(u); out.push(v); i += 2; continue; }
            } else if b.len() & 1 == 1 {
                break;   // 終わりの上位サロゲートと半端な 1 バイトは、合わせて U+FFFD 1 つ (WHATWG の UTF-16 の読み方)
            }
            out.push(0xFFFD);
        } else if (0xDC00..0xE000).contains(&u) { out.push(0xFFFD); } else { out.push(u); }
        i += 1;
    }
    if b.len() & 1 == 1 { out.push(0xFFFD); }
}

struct Piece { cs: f64, ce: f64, fc: f64, comp: bool }
struct Run { f0: f64, f1: f64, s: f64, e: f64, istd: f64 }

fn pieces(wd: &[u8], tbl: &[u8], clx_fc: u32, clx_lcb: u32, mode: u32, fc_min: u32, fc_mac: u32) -> R<Vec<Piece>> {
    let w6 = mode & W6 != 0;
    let ext6 = mode & EXT6 != 0;
    let mut out = Vec::new();
    let mut p = clx_fc as f64;
    let clx_end = clx_fc as f64 + clx_lcb as f64;
    if mode & SIMPLE6 != 0 {
        if fc_mac > fc_min && fc_mac as usize <= wd.len() {
            out.push(Piece { cs: 0.0, ce: if ext6 { ((fc_mac - fc_min) >> 1) as f64 } else { (fc_mac - fc_min) as f64 }, fc: fc_min as f64, comp: !ext6 });
        }
        p = clx_end;
    }
    while p < clx_end {
        let t = if p < tbl.len() as f64 { tbl[p as usize] } else { 0 };
        if t == 1 { p += 3.0 + u16_at(tbl, p + 1.0)? as f64; continue; }
        if t != 2 { break; }
        let lcb = u32_at(tbl, p + 1.0)? as f64;
        p += 5.0;
        let n = ((lcb - 4.0) / 12.0).floor();
        let mut i = 0.0;
        while i < n {
            let cs = u32_at(tbl, p + i * 4.0)? as f64;
            let ce = u32_at(tbl, p + (i + 1.0) * 4.0)? as f64;
            let raw = u32_at(tbl, p + (n + 1.0) * 4.0 + i * 8.0 + 2.0)?;
            let comp = if w6 { !ext6 } else { raw & 0x4000_0000 != 0 };
            out.push(Piece { cs, ce, fc: if w6 { raw as f64 } else if comp { (raw & 0x3FFF_FFFF) as f64 / 2.0 } else { raw as f64 }, comp });
            i += 1.0;
        }
        break;
    }
    Ok(out)
}

/// 書式の表 (BTE の並びと、そこから指す 512 バイトの FKP のページ)
fn fkp(wd: &[u8], tbl: &[u8], fc: u32, lcb: u32, w6: bool, is_pap: bool) -> R<Vec<Run>> {
    let mut runs = Vec::new();
    if lcb == 0 { return Ok(runs); }
    let n = ((lcb as f64 - 4.0) / if w6 { 6.0 } else { 8.0 }).floor();
    let byte = |i: f64| -> f64 { if i >= 0.0 && i < wd.len() as f64 { wd[i as usize] as f64 } else { f64::NAN } };
    let mut i = 0.0;
    while i < n {
        let pn = if w6 { u16_at(tbl, fc as f64 + (n + 1.0) * 4.0 + i * 2.0)? as f64 } else { (u32_at(tbl, fc as f64 + (n + 1.0) * 4.0 + i * 4.0)? & 0x3F_FFFF) as f64 };
        i += 1.0;
        let base = pn * 512.0;
        if base + 512.0 > wd.len() as f64 { continue; }
        let crun = wd[(base + 511.0) as usize] as f64;
        let mut k = 0.0;
        while k < crun {
            let f0 = u32_at(wd, base + k * 4.0)? as f64;
            let f1 = u32_at(wd, base + (k + 1.0) * 4.0)? as f64;
            let (mut s, mut e, mut istd) = (0.0, 0.0, 0.0);
            if is_pap {
                let b = byte(base + (crun + 1.0) * 4.0 + k * if w6 { 7.0 } else { 13.0 }) * 2.0;
                if b != 0.0 && !b.is_nan() {
                    if w6 {
                        let cb = byte(base + b) * 2.0;
                        let q = base + b + 1.0;
                        istd = u16_at(wd, q)? as f64;
                        s = q + 2.0;
                        e = (base + 511.0).min(q + cb);
                    } else {
                        let mut cb = byte(base + b);
                        let mut q = base + b + 1.0;
                        if cb == 0.0 { cb = byte(q) * 2.0; q += 1.0; } else { cb = cb * 2.0 - 1.0; }
                        istd = u16_at(wd, q)? as f64;
                        s = q + 2.0;
                        e = q + cb;
                    }
                }
            } else {
                let b = byte(base + (crun + 1.0) * 4.0 + k) * 2.0;
                if b != 0.0 && !b.is_nan() { let cb = byte(base + b); s = base + b + 1.0; e = s + cb; }
            }
            runs.push(Run { f0, f1, s, e, istd });
            k += 1.0;
        }
    }
    runs.sort_by(|a, b| a.f0.partial_cmp(&b.f0).unwrap_or(std::cmp::Ordering::Equal));
    Ok(runs)
}

/// 本文の並びと書式の表を読む (引数の位置と長さはファイルの FIB の値。tbl_len が 0 なら表は WordDocument の中 = Word 6.0 / 95)
#[no_mangle]
pub unsafe extern "C" fn doc_layout(wd_ptr: *const u8, wd_len: usize, tbl_ptr: *const u8, tbl_len: usize, mode: u32, clx_fc: u32, clx_lcb: u32,
    fc_min: u32, fc_mac: u32, chp_fc: u32, chp_lcb: u32, pap_fc: u32, pap_lcb: u32) -> i32 {
    let wd = bytes(wd_ptr, wd_len);
    let tbl = if mode & W6 != 0 { wd } else { bytes(tbl_ptr, tbl_len) };
    let w6 = mode & W6 != 0;
    let ext6 = mode & EXT6 != 0;
    let r = (|| -> R<(Vec<Piece>, Vec<Run>, Vec<Run>)> {
        let ps = pieces(wd, tbl, clx_fc, clx_lcb, mode, fc_min, fc_mac)?;
        if ps.is_empty() { return Ok((ps, vec![], vec![])); }
        let chp = fkp(wd, tbl, chp_fc, chp_lcb, w6, false)?;
        let pap = fkp(wd, tbl, pap_fc, pap_lcb, w6, true)?;
        Ok((ps, chp, pap))
    })();
    let Ok((ps, chp, pap)) = r else { return -1 };
    if ps.is_empty() { return 1; }
    // 本文 (文字数の合計は WordDocument の大きさで抑える)
    let mut text: Vec<u16> = Vec::new();
    let mut total = 0.0f64;
    for pc in &ps {
        let n = (pc.ce - pc.cs).min(wd.len() as f64 - total).max(0.0);
        total += n;
        if ext6 { let b = sub(wd, pc.fc, pc.fc + n * 2.0); for i in 0..b.len() / 2 { text.push(u16::from_le_bytes([b[i * 2], b[i * 2 + 1]])); } }
        else if w6 { for &c in sub(wd, pc.fc, pc.fc + n) { text.push(c as u16); } }
        else if pc.comp { push_1252(&mut text, sub(wd, pc.fc, pc.fc + n)); }
        else { push_utf16(&mut text, sub(wd, pc.fc, pc.fc + n * 2.0)); }
    }
    let mut out = Vec::with_capacity(3 + ps.len() * 4 + (chp.len() + pap.len()) * 5);
    out.extend_from_slice(&[ps.len() as f64, chp.len() as f64, pap.len() as f64]);
    for p in &ps { out.extend_from_slice(&[p.cs, p.ce, p.fc, p.comp as u8 as f64]); }
    for r in chp.iter().chain(pap.iter()) { out.extend_from_slice(&[r.f0, r.f1, r.s, r.e, r.istd]); }
    // 【追加 0.9092】続けて、書式の表 (文字・段落の順) の書式の指定 (s < e のもの。同じ s・e は始めの 1 度だけ) を指図にしたもの ([数, 指図 × 4 …] を順に)。
    // JS が 1 つずつ doc_sprm_ops を呼ぶのと同じ結果 (位置はファイルの長さで抑える)
    if mode & WITH_OPS != 0 {
        let sm = (if w6 { 1 } else { 0 }) | (if mode & CJK95 != 0 { 2 } else { 0 });
        let mut seen = std::collections::HashSet::new();   // 同じ所 (s, e) は始めの 1 度だけ (JS も同じ順で見分ける)
        for r in chp.iter().chain(pap.iter()) {
            if r.e > r.s && seen.insert((r.s.to_bits(), r.e.to_bits())) {
                let l = wd.len() as f64;
                let lo = r.s.clamp(0.0, l).floor() as usize;
                let hi = (r.e.clamp(0.0, l).floor() as usize).max(lo);
                crate::doc_sprm::ops_into(wd, lo, hi, sm, 0.0, &mut out);
            }
        }
    }
    *std::ptr::addr_of_mut!(crate::OUT_F64) = out;
    set_result(text.iter().flat_map(|c| c.to_le_bytes()).collect());
    0
}
