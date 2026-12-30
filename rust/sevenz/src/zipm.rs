// 【追加 0.12102】ZIP の 1 件を、Deflate 以外の方式で展開する (呼ぶ所は src/common/archive/sevenz.ts の zipDecode)。
// 方式 12 = BZip2、14 = LZMA、93 (古い番号 20) = Zstandard、95 = XZ、98 = PPMd。展開器は 7z の部品がもう持っているもの。
// 入力は alloc で置いた DATA、結果は OUT。大きさと CRC の確かめは JS の側がする
use std::io::{Cursor, Read};

const DICT_MAX: u64 = 256 << 20;   // 辞書・作業域の上限

/// 0 = 終わりまで展開した、1 = 壊れている、2 = limit バイトを超えた (先頭の limit バイトが結果)、3 = メモリーが足りない
/// size = ZIP に書かれた展開後の大きさ (0 = 分からない)
#[unsafe(no_mangle)]
pub extern "C" fn zip_decode(method: u32, size: usize, limit: usize) -> i32 {
    let o = crate::out();
    *o = Vec::new();
    match decode(method, crate::data(), size, limit, o) {
        Ok(st) => st,
        Err(e) => { *o = Vec::new(); if e.kind() == std::io::ErrorKind::OutOfMemory { 3 } else { 1 } }
    }
}

fn decode(method: u32, d: &[u8], size: usize, limit: usize, o: &mut Vec<u8>) -> std::io::Result<i32> {   // 方式ごとに展開器を選んで展開する (返り値は zip_decode と同じ 0 か 2)
    use std::io::{Error, ErrorKind};
    let bad = || Error::from(ErrorKind::InvalidData);
    match method {
        12 => drain(bzip2::read::MultiBzDecoder::new(d), limit, o),   // 【修正 0.12181】流れが続けて並ぶもの (並列に圧縮する道具が作る) も終わりまで
        14 => {
            // 先頭は版 2 バイト、性質の大きさ 2 バイト (5)、性質 1 バイト、辞書の大きさ 4 バイト
            if d.len() < 9 || d[2] != 5 || d[3] != 0 { return Err(bad()); }
            let dict = u32::from_le_bytes([d[5], d[6], d[7], d[8]]);
            // 辞書は中身より大きくても使わない (大きな値で大きく取らない)
            let need = if size > 0 { size.max(4096) as u64 } else { DICT_MAX };
            let dict = (dict as u64).min(need).min(DICT_MAX) as u32;
            let left = if size > 0 { size as u64 } else { u64::MAX };
            drain(lzma_rust2::LzmaReader::new_with_props(&d[9..], left, d[4], dict, None).map_err(|_| bad())?, limit, o)
        }
        20 | 93 => zstd(d, limit, o),
        95 => drain(lzma_rust2::XzReader::new(Cursor::new(d), true), limit, o),
        98 => {
            // 先頭の 2 バイト = (次数 - 1) | (作業域の MB - 1) << 4 | 戻し方 << 12。中身は PPMd の版 I
            if d.len() < 2 { return Err(bad()); }
            let p = u16::from_le_bytes([d[0], d[1]]) as u32;
            let (order, mem, restore) = ((p & 15) + 1, ((p >> 4 & 255) + 1) << 20, p >> 12);
            if restore > 1 { return Err(bad()); }
            drain(ppmd_rust::Ppmd8Decoder::new(&d[2..], order, mem, restore.into()).map_err(|_| bad())?, limit, o)
        }
        _ => Err(bad()),
    }
}

/// 【追加 0.12181】Zstandard は区切り (frame) がいくつも並ぶことがあり、間に読み飛ばす区切り (0x184D2A50〜5F、長さ 4 バイト) も入る
/// (RFC 8878 の 3 章。並列に圧縮する道具が作る)。0.12151 までは最初の 1 つだけを読み、残りを「壊れている」にしていた
pub(crate) fn zstd(mut d: &[u8], limit: usize, o: &mut Vec<u8>) -> std::io::Result<i32> {
    let bad = || std::io::Error::from(std::io::ErrorKind::InvalidData);
    loop {
        if d.len() >= 8 && d[0] & 0xF0 == 0x50 && d[1..4] == [0x2A, 0x4D, 0x18] {
            let n = u32::from_le_bytes([d[4], d[5], d[6], d[7]]) as usize;
            d = d[8..].get(n..).ok_or_else(bad)?;
        } else {
            let st = drain(ruzstd::decoding::StreamingDecoder::new(&mut d).map_err(|_| bad())?, limit, o)?;
            if st != 0 { return Ok(st); }
        }
        if d.is_empty() { return Ok(0); }
    }
}

fn drain(mut r: impl Read, limit: usize, o: &mut Vec<u8>) -> std::io::Result<i32> {   // 読み手 r から limit バイトまで o に写す。0 = 終わりまで読んだ、2 = limit に届いた
    let mut buf = vec![0u8; limit.clamp(1, 1 << 16)];   // 先頭だけ要るときは、その分だけ読む (後ろが切れていても読める)
    loop {
        let n = r.read(&mut buf)?;
        if n == 0 { return Ok(0); }
        let take = n.min(limit - o.len());
        if o.try_reserve(take).is_err() { return Err(std::io::ErrorKind::OutOfMemory.into()); }
        o.extend_from_slice(&buf[..take]);
        if take < n || o.len() >= limit { return Ok(2); }
    }
}
