// 【追加 0.9951】Deflate の展開を自前の 3 本 (inflate_raw.rs・inflate64.rs・zip_inflate.rs) から OSS の zlib-rs (Zlib) と deflate64 (MIT) に換えた。
// 作者の依頼「1から4までを実装してください」(2026-12-19、自前のコードで Rust の OSS に換えるべきものの 1 番)。
// zlib-rs は zlib を Rust に移したものなので、壊れの見分け・使った入力のバイト数は zlib と同じになる (0.1541 から目指していた決まり)。
// Deflate64 (ZIP の方式 9) は zlib に無いので、.NET の展開を写した deflate64 crate で行う。
// JS から呼ぶ形 (inflate_raw・inflate64・zip_inflate) と状態の値は前と同じ。前の TypeScript は tests/unit/ref の
// inflate-raw-ts.ts・inflate64-ts.ts・zip-inflate-ts.ts に凍結してある。
use crate::{bytes, set_result, CONSUMED};
use std::mem::MaybeUninit;
use zlib_rs::{Inflate, InflateFlush, Status};

/// 壊れの種類: Broken = データが壊れているか途中で終わる、TooBig = 出力が上限を超えた
pub(crate) enum E { Broken, TooBig }

/// 展開の結果の終わり方
#[derive(PartialEq, Clone, Copy)]
enum End { Done, Full, Short, Bad }

/// 生の Deflate を展開する芯。out に足していき、out.len() が cap に届いたら止める (Full)。
/// 返すのは (終わり方, 使った入力のバイト数)。Short = 入力が途中で終わった (そこまでの出力は out にある)
fn raw(input: &[u8], dict: &[u8], out: &mut Vec<u8>, cap: usize, hint: usize) -> (End, usize) {
    let mut z = Inflate::new(false, 15);
    if !dict.is_empty() && z.set_dictionary(dict).is_err() { return (End::Bad, 0); }
    let mut used = 0usize;
    let mut first = true;
    loop {
        let room = cap - out.len();
        if room == 0 { return (End::Full, used); }
        // 器の広げ方: 初めは hint (書かれた大きさ) か 64 KB、足りなければ今の大きさの分ずつ (全体で 2 倍ずつ)。
        // 広げすぎると部品のメモリーが膨らみ、使い終えたときに部品ごと捨てて起こし直すことになる (kernels.ts の KEEP_BYTES)
        let want = (if first { hint } else { out.len() }).max(1 << 16).min(room);
        first = false;
        out.reserve(want);
        let spare: &mut [MaybeUninit<u8>] = &mut out.spare_capacity_mut()[..want];
        let (in0, out0) = (z.total_in(), z.total_out());
        let r = z.decompress_uninit(&input[used..], spare, InflateFlush::NoFlush);
        let wrote = (z.total_out() - out0) as usize;
        // SAFETY: zlib-rs が書いたのは先頭の wrote バイト
        unsafe { out.set_len(out.len() + wrote); }
        used += (z.total_in() - in0) as usize;
        match r {
            Ok(Status::StreamEnd) => return (End::Done, used),
            Err(_) => return (End::Bad, used),
            Ok(_) => {
                if wrote == want { continue; }   // 器が埋まった: 広げて続ける
                if used >= input.len() { return (End::Short, used); }   // 入力を使い切ったのに終わらない
                if wrote == 0 && z.total_in() == in0 { return (End::Short, used); }   // 進まない (念のため)
            }
        }
    }
}

/// DEFLATE を start から展開し、辞書 prefix の後に出力を足す。返すのは (辞書を含めた出力, 使った入力のバイト数)。
/// limit は辞書を含めた出力の上限 (超えたら TooBig)。入力が途中で終わるのは壊れ (DWF・DGN・Word の図の決まり)
pub(crate) fn run(input: &[u8], start: usize, prefix: &[u8], limit: usize) -> Result<(Vec<u8>, usize), E> {
    let s0 = start.min(input.len());
    let mut buf: Vec<u8> = Vec::with_capacity(prefix.len() + 65536.min(limit.saturating_sub(prefix.len()) + 1));
    buf.extend_from_slice(prefix);
    let cap = limit.max(prefix.len()).saturating_add(1);   // 上限を 1 バイト越えたら TooBig と分かるように
    match raw(&input[s0..], prefix, &mut buf, cap, 0) {
        (End::Done, used) if buf.len() <= limit.max(prefix.len()) => Ok((buf, used)),
        (End::Done, _) | (End::Full, _) => Err(E::TooBig),
        _ => Err(E::Broken),
    }
}

/// 【追加 0.9963】Deflate を初めから展開し、cap バイトで止める (止めたときも Ok)。inflate64 の deflate64 = 0 と同じ。
/// メンバーが 2 つ以上の gzip (archive_toc.rs の gz_members) が使う。返すのは (出力, 使った入力のバイト数)
pub(crate) fn run_cap(src: &[u8], cap: usize) -> Result<(Vec<u8>, usize), E> {
    let mut out = Vec::new();
    match raw(src, &[], &mut out, cap, src.len().saturating_mul(4).min(cap)) {
        (End::Done, used) | (End::Full, used) => Ok((out, used)),
        _ => Err(E::Broken),
    }
}

/// 0 = できた (result に辞書を除いた出力、consumed に使った入力のバイト数)、1 = 壊れている、2 = 上限を超えた
#[unsafe(no_mangle)]
pub unsafe extern "C" fn inflate_raw(input: *const u8, input_len: usize, start: usize, prefix: *const u8, prefix_len: usize, limit: usize) -> i32 { unsafe {
    let pre = bytes(prefix, prefix_len);
    match run(bytes(input, input_len), start, pre, limit) {
        Ok((mut buf, consumed)) => { buf.drain(..pre.len()); set_result(buf); CONSUMED = consumed; 0 }
        Err(E::Broken) => 1,
        Err(E::TooBig) => 2,
    }
}}

/// Deflate64 (deflate64 = 1) か Deflate を初めから展開し、cap バイトで止める (止めたときも 0)。
/// 0 = できた (result に出力、consumed に使った入力のバイト数)、1 = 壊れているか途中で終わる
#[unsafe(no_mangle)]
pub unsafe extern "C" fn inflate64(src: *const u8, len: usize, cap: usize, deflate64: i32) -> i32 { unsafe {
    let src = bytes(src, len);
    if deflate64 == 0 {
        let mut out = Vec::new();
        return match raw(src, &[], &mut out, cap, src.len().saturating_mul(4).min(cap)) {
            (End::Done, used) => { set_result(out); CONSUMED = used; 0 }
            (End::Full, used) => { set_result(out); CONSUMED = used; 0 }
            _ => 1,
        };
    }
    let mut d = deflate64::InflaterManaged::new();
    let mut out: Vec<u8> = Vec::new();
    let mut used = 0usize;
    loop {
        let room = cap - out.len();
        let want = room.min(1 << 20);
        let at = out.len();
        out.resize(at + want, 0);
        let r = d.inflate(&src[used..], &mut out[at..]);
        out.truncate(at + r.bytes_written);
        used += r.bytes_consumed;
        if r.data_error { return 1; }
        if d.finished() || out.len() == cap { set_result(out); CONSUMED = used; return 0; }
        if r.bytes_written == 0 && r.bytes_consumed == 0 { return 1; }   // 入力が途中で終わった
    }
}}

/// ZIP の Deflate を展開する。hint = 書庫に書かれた大きさ (0 = 不明)、limit = 出力の上限 (これに届いたら止める)。
/// 0 = できた (RESULT に出力、consumed に使った入力のバイト数)、1 = 壊れている、
/// 2 = 出力が limit に届いた (RESULT に先頭の limit バイト)、3 = 入力が途中で終わった (RESULT にそこまでの出力)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn zip_inflate(input: *const u8, input_len: usize, hint: usize, limit: usize) -> i32 { unsafe {
    let input = bytes(input, input_len);
    let mut out = Vec::new();
    let first = if hint > 0 { hint } else { input.len().saturating_mul(4) };
    let (end, used) = raw(input, &[], &mut out, limit, first.min(limit));
    match end {
        End::Bad => { set_result(Vec::new()); 1 }
        _ if out.len() == limit => { set_result(out); CONSUMED = used; 2 }
        End::Done => { set_result(out); CONSUMED = used; 0 }
        End::Full => { set_result(out); CONSUMED = used; 2 }
        End::Short => { set_result(out); CONSUMED = used; 3 }
    }
}}

/// 【追加 0.10980】DecompressionStream('deflate') (zlib の頭つき) を need バイト読むまで読むのと同じ結果 (FBX の圧縮した配列。src/mesh/fbx.ts の 0.10979 までの inflate)。
/// 出力は 16 KB ずつ届く (Node・ブラウザーの zlib の塊の大きさ)。壊れていれば、その塊の前までしか届かず、need に届かなければ None。
/// 入力が途中で終わるのも None (終わりで壊れと分かる)。need に届いたらそこで止める (細工した塊が膨らんでも読まない)。返すのは先頭の need バイトまで
pub(crate) fn zlib_stream(src: &[u8], need: usize) -> Option<Vec<u8>> {
    let mut out: Vec<u8> = Vec::new();
    if need == 0 { return Some(out); }
    let mut z = Inflate::new(true, 15);
    let mut used = 0usize;
    loop {
        let at = out.len();
        out.resize(at + 16384, 0);
        let (i0, o0) = (z.total_in(), z.total_out());
        let r = z.decompress(&src[used..], &mut out[at..], InflateFlush::NoFlush);
        let wrote = (z.total_out() - o0) as usize;
        used += (z.total_in() - i0) as usize;
        out.truncate(at + wrote);
        match r {
            Err(_) => return None,
            Ok(Status::StreamEnd) => { out.truncate(need); return Some(out); }
            Ok(_) => {
                if out.len() >= need { out.truncate(need); return Some(out); }
                if wrote < 16384 { return None; }
            }
        }
    }
}
