// 【追加 0.9381】AVI (RIFF) の見出し (hdrl) と、映像・音のチャンクの位置の並び (idx1・movi) を読む所。
// 0.9380 までの TypeScript (src/app/formats/media/avi.ts の readHdrl・aviChunks。tests/unit/ref/avi-ts.ts に凍結) をそのまま写した。
// ファイルを読むのは JS (Blob.slice) で、ここは渡されたバイト列を読む。範囲の外のバイトは JS の undefined と同じく 0 と読む
// (見出しの大きさの欄が実際より大きい壊れたファイルで、前と同じ値になるように)。位置は 4 GB を超えるので u64 で数える。
use crate::{bytes, OUT_F64};

#[inline]
fn at(b: &[u8], i: u64) -> u32 { if i < b.len() as u64 { b[i as usize] as u32 } else { 0 } }
fn u32le(b: &[u8], o: u64) -> u32 { at(b, o) | (at(b, o + 1) << 8) | (at(b, o + 2) << 16) | (at(b, o + 3) << 24) }
fn u16le(b: &[u8], o: u64) -> u32 { at(b, o) | (at(b, o + 1) << 8) }

#[derive(Default, Clone)]
struct Stream {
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

fn walk(b: &[u8], s: u64, e: u64, cur: Option<&mut Stream>, out: &mut Vec<Stream>) {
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
        } else if id == STRF {
            if let Some(c) = cur.as_deref_mut() {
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
        }
        p = d + size + (size & 1);
    }
}

/// hdrl の中身 (LIST の頭の 12 バイトの後) を読む。流れ 1 つに f64 を 16 個ずつ置く:
/// type・handler・scale・rate (4 文字は u32 のまま)、映像か (0/1)・幅・高さ・biCompression、音か (0/1)・形式の番号・音の数・標本の速さ・
/// blockAlign・ビット数・1 塊の標本の数 (無ければ -1)、compression を最後に決めた strf (0 無し・1 映像・2 音)
#[no_mangle]
pub unsafe extern "C" fn avi_hdrl(data: *const u8, len: usize) -> usize {
    let b = bytes(data, len);
    let mut streams = Vec::new();
    walk(b, 0, b.len() as u64, None, &mut streams);
    let mut out = std::mem::take(&mut *std::ptr::addr_of_mut!(OUT_F64));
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
}

/// チャンクの名前 (00dc・01wb など) の頭の 2 文字が流れの番号 n か
#[inline]
fn want(b: &[u8], p: u64, n: u32) -> bool {
    (at(b, p) as i32 - 48) == (n / 10) as i32 && (at(b, p + 1) as i32 - 48) == (n % 10) as i32
}

/// idx1 の中身 ix から流れ n のチャンクの (中身の位置, 大きさ) を f64 の置き場に 2 つずつ並べる。base は位置の起点 (JS が最初の項目で決めたもの)。
/// count は前から並んでいる数、max を超えたら 2 を返す (超えた所まで置く)。できたら 0
#[no_mangle]
pub unsafe extern "C" fn avi_idx1(data: *const u8, len: usize, n: u32, base: f64, count: f64, max: f64) -> u32 {
    let ix = bytes(data, len);
    let mut out = std::mem::take(&mut *std::ptr::addr_of_mut!(OUT_F64));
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
}

/// movi の LIST をたどる (JS の積み (位置, 終わり) を受け取って続ける)。win はファイルの win_start からの窓、eof は窓がファイルの終わりまで届くか。
/// 窓の中で読めるだけ読み、流れ n のチャンクの (中身の位置, 大きさ) を f64 の置き場に 2 つずつ置く。残った積みは RESULT に f64 の並び。
/// 返す値: 0 = たどり終えた、1 = 窓の先が要る (積みの先頭の位置から読み直す)、2 = count (前からの数) と合わせて max を超えた
#[no_mangle]
pub unsafe extern "C" fn avi_movi(data: *const u8, len: usize, win_start: f64, eof: u32, stack: *const f64, nstack: usize, n: u32, count: f64, max: f64) -> u32 {
    let w = bytes(data, len);
    let ws = win_start as u64;
    let we = ws + w.len() as u64;
    let mut stk: Vec<(u64, u64)> = (0..nstack).map(|i| (*stack.add(2 * i) as u64, *stack.add(2 * i + 1) as u64)).collect();
    let mut out = std::mem::take(&mut *std::ptr::addr_of_mut!(OUT_F64));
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
}
