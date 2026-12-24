// 【追加 0.1713】MPEG-1 の動画 (.mpg・.mpeg。MPEG プログラムストリームに MPEG-1 の映像と MP2 の音) を 1 コマずつ・1 区切りずつ復号する。
// 復号は pl_mpeg (MIT、c/pl_mpeg.h) をそのまま使う (B コマ・並べ替え・MP2 の合成まで)。ここは JS との受け渡しだけ。
// JS との受け渡し: open() で始め、alloc(n) の受け皿にファイルの続きを置いて push(p, n)、終わりなら end()。
//   video() が 1 ならコマができた (frame_* で場所と大きさ)、0 ならデータが足りないか終わり (ended() で見分ける)。
//   audio() が 1 なら 1152 標本 (左右交互の f32) が samples_ptr() に。close() で放す。呼ぶ所は src/app/formats/media/mpeg1.ts。
use std::alloc::{alloc as raw_alloc, dealloc, realloc as raw_realloc, Layout};

#[repr(C)]
struct Plane { width: u32, height: u32, data: *mut u8 }   // pl_mpeg の plm_plane_t (1 つの面の幅・高さ・画素)
#[repr(C)]
struct Frame { time: f64, width: u32, height: u32, y: Plane, cr: Plane, cb: Plane }   // pl_mpeg の plm_frame_t (1 コマ: 時刻・大きさと Y・Cr・Cb の面)
#[repr(C)]
struct Samples { time: f64, count: u32, interleaved: [f32; 1152 * 2] }   // pl_mpeg の plm_samples_t (音の 1 区切り: 時刻・標本の数・左右交互の f32)

enum Plm {}   // pl_mpeg の plm_t・plm_buffer_t (中身は C の側だけが見る)
enum Buf {}
unsafe extern "C" {   // pl_mpeg の関数 (c/plm.c で組んだもの)
    fn plm_buffer_create_with_capacity(capacity: usize) -> *mut Buf;   // 入力の溜め場を作る
    fn plm_buffer_write(b: *mut Buf, bytes: *const u8, len: usize) -> usize;   // 入力を足す
    fn plm_buffer_signal_end(b: *mut Buf);   // 入力の終わりを知らせる
    fn plm_create_with_buffer(b: *mut Buf, destroy_when_done: i32) -> *mut Plm;   // 溜め場から読む復号の物を作る
    fn plm_destroy(p: *mut Plm);   // 復号の物を捨てる
    fn plm_has_headers(p: *mut Plm) -> i32;   // 見出しが読めたか
    fn plm_get_width(p: *mut Plm) -> i32;   // 画面の幅
    fn plm_get_height(p: *mut Plm) -> i32;   // 画面の高さ
    fn plm_get_framerate(p: *mut Plm) -> f64;   // 1 秒のコマ数
    fn plm_get_samplerate(p: *mut Plm) -> i32;   // 音の標本化の周波数
    fn plm_get_num_video_streams(p: *mut Plm) -> i32;   // 映像の流れの数
    fn plm_get_num_audio_streams(p: *mut Plm) -> i32;   // 音の流れの数
    fn plm_decode_video(p: *mut Plm) -> *mut Frame;   // 映像を 1 コマ復号する
    fn plm_decode_audio(p: *mut Plm) -> *mut Samples;   // 音を 1 区切り復号する
    fn plm_has_ended(p: *mut Plm) -> i32;   // 終わりまで来たか
}

// ---- pl_mpeg のメモリー (C の malloc・realloc・free の代わり)。大きさを頭の 8 バイトに持つ ----
const HEAD: usize = 8;
#[unsafe(no_mangle)]
pub unsafe extern "C" fn qd_malloc(n: usize) -> *mut u8 { unsafe {   // C の malloc の代わり (pl_mpeg が PLM_MALLOC で呼ぶ)。頭の 8 バイトに大きさを置き、その後を返す
    let l = match Layout::from_size_align(n + HEAD, 8) { Ok(l) => l, Err(_) => return std::ptr::null_mut() };
    let p = raw_alloc(l);
    if p.is_null() { return p; }
    *p.cast::<usize>() = n;
    p.add(HEAD)
}}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn qd_free(p: *mut u8) { unsafe {   // C の free の代わり。頭の大きさから割り当ての形を戻して放す
    if p.is_null() { return; }
    let b = p.sub(HEAD);
    let n = *(b as *const usize);
    dealloc(b, Layout::from_size_align_unchecked(n + HEAD, 8));
}}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn qd_realloc(p: *mut u8, n: usize) -> *mut u8 { unsafe {   // C の realloc の代わり。頭の大きさを新しい値に書き直す
    if p.is_null() { return qd_malloc(n); }
    let b = p.sub(HEAD);
    let old = *(b as *const usize);
    let q = raw_realloc(b, Layout::from_size_align_unchecked(old + HEAD, 8), n + HEAD);
    if q.is_null() { return q; }
    *q.cast::<usize>() = n;
    q.add(HEAD)
}}

// ---- JS との受け渡し ----
static mut PLM: *mut Plm = std::ptr::null_mut();   // 今の復号の状態 (1 本ずつ)。FRAME・SAMPLES は pl_mpeg の中を指し、次の復号までだけ有効
static mut BUF: *mut Buf = std::ptr::null_mut();
static mut FRAME: *mut Frame = std::ptr::null_mut();
static mut SAMPLES: *mut Samples = std::ptr::null_mut();

/// n バイトの受け皿 (JS がファイルの続きを置く)。free(p, n) で放す
#[unsafe(no_mangle)]
pub extern "C" fn alloc(n: usize) -> *mut u8 {
    let mut v: Vec<u8> = Vec::with_capacity(n.max(1));
    let p = v.as_mut_ptr();
    std::mem::forget(v);
    p
}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn free(p: *mut u8, n: usize) { unsafe { drop(Vec::from_raw_parts(p, 0, n.max(1))); }}   // alloc でもらった受け皿を放す

/// 始める (前のものは放す)。読んだ所は捨てていく受け皿 (cap バイトから、足りなければ広がる)。1 = できた
#[unsafe(no_mangle)]
pub unsafe extern "C" fn open(cap: usize) -> i32 { unsafe {
    close();
    BUF = plm_buffer_create_with_capacity(cap.max(64 * 1024));
    if BUF.is_null() { return 0; }
    PLM = plm_create_with_buffer(BUF, 1);
    if PLM.is_null() { BUF = std::ptr::null_mut(); return 0; }
    1
}}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn push(p: *const u8, n: usize) -> usize { unsafe { if BUF.is_null() { 0 } else { plm_buffer_write(BUF, p, n) } }}   // ファイルの続きを渡す (pl_mpeg の受け皿に写す)。写したバイト数を返す
#[unsafe(no_mangle)]
pub unsafe extern "C" fn end() { unsafe { if !BUF.is_null() { plm_buffer_signal_end(BUF); } }}   // ファイルの終わりを知らせる
#[unsafe(no_mangle)]
pub unsafe extern "C" fn close() { unsafe {   // 放す (open の前にも呼ぶ)
    if !PLM.is_null() { plm_destroy(PLM); }   // 受け皿も一緒に放す (destroy_when_done)
    PLM = std::ptr::null_mut(); BUF = std::ptr::null_mut(); FRAME = std::ptr::null_mut(); SAMPLES = std::ptr::null_mut();
}}
/// 見出し (映像の大きさ・音の標本の速さ) を読めたか
#[unsafe(no_mangle)]
pub unsafe extern "C" fn headers() -> i32 { unsafe { if PLM.is_null() { 0 } else { plm_has_headers(PLM) } }}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn width() -> i32 { unsafe { plm_get_width(PLM) }}   // 映像の幅
#[unsafe(no_mangle)]
pub unsafe extern "C" fn height() -> i32 { unsafe { plm_get_height(PLM) }}   // 映像の高さ
#[unsafe(no_mangle)]
pub unsafe extern "C" fn framerate() -> f64 { unsafe { plm_get_framerate(PLM) }}   // 1 秒のコマの数
#[unsafe(no_mangle)]
pub unsafe extern "C" fn samplerate() -> i32 { unsafe { plm_get_samplerate(PLM) }}   // 音の 1 秒の標本の数
#[unsafe(no_mangle)]
pub unsafe extern "C" fn video_streams() -> i32 { unsafe { plm_get_num_video_streams(PLM) }}   // 映像の流れの数
#[unsafe(no_mangle)]
pub unsafe extern "C" fn audio_streams() -> i32 { unsafe { plm_get_num_audio_streams(PLM) }}   // 音の流れの数
#[unsafe(no_mangle)]
pub unsafe extern "C" fn ended() -> i32 { unsafe { if PLM.is_null() { 1 } else { plm_has_ended(PLM) } }}   // 終わりまで読んだか (始めていなければ 1)

/// 1 コマ復号する。1 = できた (frame_* で読む)、0 = できない (データが足りないか終わり)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn video() -> i32 { unsafe {
    if PLM.is_null() { return 0; }
    FRAME = plm_decode_video(PLM);
    if FRAME.is_null() { 0 } else { 1 }
}}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn frame_time() -> f64 { unsafe { (*FRAME).time }}   // 今のコマの時刻 (秒)
/// 面 k (0 = 輝度 Y、1 = 青の色差 Cb、2 = 赤の色差 Cr) の場所・幅 (1 行のバイト数)・高さ
#[unsafe(no_mangle)]
pub unsafe extern "C" fn plane_ptr(k: i32) -> *const u8 { unsafe { let f = &*FRAME; match k { 0 => f.y.data, 1 => f.cb.data, _ => f.cr.data } }}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn plane_width(k: i32) -> u32 { unsafe { let f = &*FRAME; match k { 0 => f.y.width, 1 => f.cb.width, _ => f.cr.width } }}   // 面 k (0 明るさ・1 Cb・2 Cr) の幅
#[unsafe(no_mangle)]
pub unsafe extern "C" fn plane_height(k: i32) -> u32 { unsafe { let f = &*FRAME; match k { 0 => f.y.height, 1 => f.cb.height, _ => f.cr.height } }}   // 面 k (0 明るさ・1 Cb・2 Cr) の高さ

/// 音を 1 区切り (1152 標本) 復号する。1 = できた (samples_ptr に左右交互の f32 が 2304 個)、0 = できない
#[unsafe(no_mangle)]
pub unsafe extern "C" fn audio() -> i32 { unsafe {
    if PLM.is_null() { return 0; }
    SAMPLES = plm_decode_audio(PLM);
    if SAMPLES.is_null() { 0 } else { 1 }
}}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn samples_time() -> f64 { unsafe { (*SAMPLES).time }}   // 今の音の区切りの時刻 (秒)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn samples_ptr() -> *const f32 { unsafe { (*SAMPLES).interleaved.as_ptr() }}   // 復号した音の場所
