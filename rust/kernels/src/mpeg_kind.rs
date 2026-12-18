// 【追加 0.9805】MPEG の映像の種類 (MPEG-1・MPEG-2) と MPEG-TS の区切りの長さ・番組の表 (PAT・PMT) の見分け、頭が切れた
// プログラムストリームの最初の包み探し。0.9804 までの TypeScript (src/app/formats/media/mpeg-kind.ts の mpegVideoKind・tsPacketSize・
// tsProbe・mpegPsStart。tests/unit/ref/mpeg-kind-ts.ts に凍結) をそのまま写した。PAT・PMT の読みは demux.rs と同じもの (ts_payload・
// ts_pmt_pid・ts_pmt_streams) を使う。呼ぶ所は src/app/formats/media/mpeg-kind.ts。
use crate::demux::{ts_payload, ts_pmt_pid, ts_pmt_streams};
use crate::{bytes, OUT_F64};

/// 系列の見出し (00 00 01 B3) の後ろの最初の開始符号で見分ける。0 = 分からない、1 = MPEG-1、2 = MPEG-2
fn video_kind(h: &[u8]) -> i32 {
    let n = h.len();
    let mut i = 0usize;
    while i + 12 < n {
        if h[i] != 0 || h[i + 1] != 0 || h[i + 2] != 1 || h[i + 3] != 0xB3 { i += 1; continue; }
        let lim = n.min(i + 12 + 160);
        let mut j = i + 12;
        while j + 4 < lim {
            if h[j] == 0 && h[j + 1] == 0 && h[j + 2] == 1 { return if h[j + 3] == 0xB5 && (h[j + 4] >> 4) == 1 { 2 } else { 1 }; }
            j += 1;
        }
        return if i + 12 + 160 <= n { 1 } else { 0 };
    }
    0
}

/// MPEG-TS の区切りの長さ (188 か 192)。頭から 3 つ続けて 0x47 が並ばなければ 0
pub(crate) fn ts_packet_size(h: &[u8]) -> usize {
    for (size, off) in [(188usize, 0usize), (192, 4)] {
        if h.len() >= off + size * 2 + 1 && h[off] == 0x47 && h[off + size] == 0x47 && h[off + size * 2] == 0x47 { return size; }
    }
    0
}

/// 頭の部分から MPEG-TS の映像と音を読む。(映像の PID, 映像の種類, 音の PID, 音の種類 (0 無し・1 mpa・2 ac3・4 aac))
fn ts_probe(h: &[u8]) -> Option<(i32, i32, i32, i32)> {
    let size = ts_packet_size(h);
    if size == 0 { return None; }
    let mut pmt = -1i32;
    let mut i = size - 188;
    while i + 188 <= h.len() {
        if h[i] == 0x47 && h[i + 1] & 0x40 != 0 {
            let pid = (((h[i + 1] & 0x1F) as i32) << 8) | h[i + 2] as i32;
            if let Some(k) = ts_payload(h, i) {
                if pid == 0 && pmt < 0 { pmt = ts_pmt_pid(h, k, i + 188); }
                else if pid == pmt && pmt > 0 {
                    if let Some((v, a, ak, vt)) = ts_pmt_streams(h, k, i + 188) { return Some((v, vt, a, ak)); }
                }
            }
        }
        i += size;
    }
    None
}

/// 頭が切れたプログラムストリームの最初の包みの位置 (頭から limit バイトの中)。無ければ -1
fn ps_start(h: &[u8], limit: f64) -> f64 {
    // JS の Math.min(h.length, limit)。NaN なら i + 24 < NaN が成り立たず、見つからない
    if limit.is_nan() { return -1.0; }
    let n = if limit < h.len() as f64 { limit } else { h.len() as f64 };
    let mut i = 0usize;
    while (i as f64) + 24.0 < n {
        if h[i] == 0 && h[i + 1] == 0 && h[i + 2] == 1 && h[i + 3] == 0xBA && (h[i + 4] >> 6) == 1 {
            let j = i + 14 + (h[i + 13] & 7) as usize;
            if j + 4 <= h.len() && h[j] == 0 && h[j + 1] == 0 && h[j + 2] == 1 && h[j + 3] >= 0xBA { return i as f64; }
        }
        i += 1;
    }
    -1.0
}

/// mode 0: 映像の種類 (0 分からない・1 MPEG-1・2 MPEG-2)。1: TS の区切りの長さ。2: TS の番組の表 (1 = 読めた、
/// f64 の置き場に [映像の PID, 映像の種類, 音の PID, 音の種類]。0 = TS でないか読めない)。3: 頭が切れたプログラムストリームの
/// 最初の包みの位置 (limit まで、無ければ -1)
#[no_mangle]
pub unsafe extern "C" fn mpeg_kind(data: *const u8, len: usize, mode: u32, limit: f64) -> f64 {
    let h = bytes(data, len);
    match mode {
        0 => video_kind(h) as f64,
        1 => ts_packet_size(h) as f64,
        2 => match ts_probe(h) {
            Some((v, vt, a, ak)) => { OUT_F64 = vec![v as f64, vt as f64, a as f64, ak as f64]; 1.0 }
            None => 0.0,
        },
        _ => ps_start(h, limit),
    }
}
