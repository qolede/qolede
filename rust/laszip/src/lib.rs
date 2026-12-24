// 【追加 0.10011】LAZ (LASzip で圧縮した LAS) の点の記録を広げる所。laz 0.14 (laz-rs、Apache-2.0、LASzip を純 Rust に写したもの) を使う。
// 0.10010 までは laz-perf 0.0.7 (C++ を Emscripten で WASM にしたもの)。laz-perf は波形 (ウェーブフォーム) の欄を持つ点形式 4・5・9・10 を
// 広げられず、ファイル全体を WASM のメモリーに置くので約 1.5 GB までだった。ここでは塊 (chunk) ごとに広げるので、JS がファイルから
// 塊を 1 つずつ切り出して渡せばよい (塊の表が無い LAZ だけはファイル全体を置く)。
// 接続は C 風の関数とバイト列の受け渡しだけで、wasm-bindgen は使わない (呼ぶ所は src/common/laszip.ts)。
//   alloc(n) で入力の置き場を取り、JS が書き込んでから open・table・chunk・stream_open・stream_next を呼ぶ。
//   広げた記録は out_ptr() から out_len() バイト (LAS の点の記録の並びそのまま。読むのは rust/kernels の pts_records)。
//   状態の値: 0 = できた、1 = 壊れている・途中で切れている、2 = 対応していない作り、3 = メモリーが足りない。
// panic は abort (trap) になる。JS はそのとき「壊れている」とする。部品 (インスタンス) は LAZ を 1 つ読むごとに起こして捨てる。
use laz::laszip::{ChunkTable, LasZipDecompressor, LazVlr};
use laz::record::{LayeredPointRecordDecompressor, RecordDecompressor, SequentialPointRecordDecompressor};
use std::io::Cursor;

const OK: i32 = 0;
const BROKEN: i32 = 1;
const UNSUPPORTED: i32 = 2;
const NO_MEMORY: i32 = 3;

static mut IN: Vec<u8> = Vec::new();
static mut OUT: Vec<u8> = Vec::new();
static mut TABLE: Vec<f64> = Vec::new();
static mut VLR: Option<LazVlr> = None;
static mut COMP: u16 = 0;   // 圧縮の作り (VLR の頭の u16。laz の LazVlr はこの値を外に見せない)
static mut STREAM: Option<LasZipDecompressor<'static, NoSeek>> = None;

/// 塊の表の無い LAZ を読むための、位置を変えられない (seek が失敗する) 読み口。
/// laz-rs 0.14 は表の位置の欄が無効だとファイルの終わりへ移って最後の 8 バイトを見て、見つからないとそこに留まったまま
/// 「表の位置の欄を飛ばす」読みをして失敗する。seek ができない読み口なら、最初の位置の問い合わせで諦めて欄の 8 バイトを飛ばし、
/// 点の記録の始まりから順に読む (塊の大きさが決まっているもの・層ごとのものはそれで読める)。
struct NoSeek(Cursor<Vec<u8>>);
impl std::io::Read for NoSeek {
    fn read(&mut self, b: &mut [u8]) -> std::io::Result<usize> { self.0.read(b) }   // 中の読み手にそのまま頼む
}
impl std::io::Seek for NoSeek {
    fn seek(&mut self, _: std::io::SeekFrom) -> std::io::Result<u64> { Err(std::io::ErrorKind::Unsupported.into()) }   // 位置は動かせない (いつも誤りを返す)
}

#[allow(static_mut_refs)]
fn vlr() -> Option<&'static LazVlr> { unsafe { VLR.as_ref() } }   // 読んである laszip の VLR (無ければ None)
#[allow(static_mut_refs)]
fn input(n: usize) -> &'static [u8] { unsafe { &IN[..n.min(IN.len())] } }   // 入力の先頭 n バイト
#[allow(static_mut_refs)]
fn out() -> &'static mut Vec<u8> { unsafe { &mut OUT } }   // 結果の入れ物

/// n バイトの入力の置き場を返す (前の入力は放す)。0 は取れなかったとき
#[unsafe(no_mangle)]
pub extern "C" fn alloc(n: usize) -> *mut u8 {
    let v = unsafe { &mut *(&raw mut IN) };
    *v = Vec::new();
    if v.try_reserve_exact(n.max(1)).is_err() { return core::ptr::null_mut(); }
    v.resize(n, 0);
    v.as_mut_ptr()
}
#[unsafe(no_mangle)]
pub extern "C" fn out_ptr() -> *const u8 { unsafe { (*(&raw const OUT)).as_ptr() } }   // 結果の場所
#[unsafe(no_mangle)]
pub extern "C" fn out_len() -> usize { unsafe { (*(&raw const OUT)).len() } }   // 結果のバイト数
#[unsafe(no_mangle)]
pub extern "C" fn table_ptr() -> *const f64 { unsafe { (*(&raw const TABLE)).as_ptr() } }   // 塊の表の場所

/// 入力の先頭 n バイトを laszip の VLR (user "laszip encoded"・id 22204 の中身) として読む
#[unsafe(no_mangle)]
pub extern "C" fn open(n: usize) -> i32 {
    unsafe { STREAM = None; VLR = None; COMP = 0; }
    let v = match LazVlr::from_buffer(input(n)) { Ok(v) => v, Err(_) => return BROKEN };
    if v.items().is_empty() || v.items().iter().any(|it| !(1..=4).contains(&it.version())) { return UNSUPPORTED; }
    let b = input(n);
    let comp = u16::from_le_bytes([b[0], b[1]]);   // from_buffer が読めたので 2 バイトはある
    if !(1..=3).contains(&comp) { return UNSUPPORTED; }
    unsafe { VLR = Some(v); COMP = comp; }
    OK
}
/// 点の記録 1 つのバイト数 (VLR の項目の大きさの和。0 は open の前)
#[unsafe(no_mangle)]
pub extern "C" fn rec_len() -> u32 { vlr().map_or(0, |v| v.items_size() as u32) }
/// 圧縮の作り: 1 = 点ごと (塊なし)、2 = 点ごとで塊に分ける、3 = 層ごと (LAS 1.4 の点形式 6〜10)
#[unsafe(no_mangle)]
pub extern "C" fn compressor() -> i32 {
    if vlr().is_some() { unsafe { COMP as i32 } } else { 0 }
}
/// 塊の点の数が塊ごとに違う (塊の表に点の数がある) なら 1
#[unsafe(no_mangle)]
pub extern "C" fn variable() -> i32 { vlr().map_or(0, |v| v.uses_variable_size_chunks() as i32) }
/// 決まった塊の点の数 (variable のときは意味がない)
#[unsafe(no_mangle)]
pub extern "C" fn chunk_size() -> u32 { vlr().map_or(0, |v| v.chunk_size()) }

/// 入力の先頭 n バイトを塊の表 (表の位置から始まる) として読む。塊の数を返し (負は状態の値)、table_ptr() に塊ごとの [点の数, バイト数] を
/// f64 で並べる (決まった大きさの塊なら点の数は chunk_size)
#[unsafe(no_mangle)]
pub extern "C" fn table(n: usize) -> i32 {
    unsafe { TABLE = Vec::new(); }
    let Some(v) = vlr() else { return -UNSUPPORTED };
    let t = match ChunkTable::read(&mut Cursor::new(input(n)), v.uses_variable_size_chunks()) { Ok(t) => t, Err(_) => return -BROKEN };
    let fixed = if v.uses_variable_size_chunks() { None } else { Some(v.chunk_size() as f64) };
    let mut out = Vec::new();
    if out.try_reserve_exact(t.len() * 2).is_err() { return -NO_MEMORY; }
    for e in t.as_ref() { out.push(fixed.unwrap_or(e.point_count as f64)); out.push(e.byte_count as f64); }
    unsafe { TABLE = out; }
    t.len().min(i32::MAX as usize) as i32
}

/// 記録を npts 個入れる置き場を out に用意する
fn prepare_out(npts: usize, rl: usize) -> Result<&'static mut Vec<u8>, i32> {
    let o = out();
    *o = Vec::new();
    let Some(bytes) = npts.checked_mul(rl) else { return Err(NO_MEMORY) };
    if o.try_reserve_exact(bytes).is_err() { return Err(NO_MEMORY); }
    o.resize(bytes, 0);
    Ok(o)
}

/// 入力の先頭 n バイトを 1 つの塊 (塊の表の 1 件、または COPC の節) として、npts 個の記録に広げて out に置く
#[unsafe(no_mangle)]
pub extern "C" fn chunk(n: usize, npts: usize) -> i32 {
    let Some(v) = vlr() else { return UNSUPPORTED };
    let rl = v.items_size() as usize;
    if rl == 0 { return UNSUPPORTED; }
    let o = match prepare_out(npts, rl) { Ok(o) => o, Err(e) => return e };
    let src = Cursor::new(input(n));
    let mut dec: Box<dyn RecordDecompressor<Cursor<&[u8]>>> = match v.items()[0].version() {
        1 | 2 => Box::new(SequentialPointRecordDecompressor::new(src)),
        _ => Box::new(LayeredPointRecordDecompressor::new(src)),
    };
    if dec.set_fields_from(v.items()).is_err() { return UNSUPPORTED; }
    for rec in o.chunks_exact_mut(rl) {
        if dec.decompress_next(rec).is_err() { *o = Vec::new(); return BROKEN; }
    }
    OK
}

/// 塊の表の無い LAZ: 入力の先頭 n バイトをファイル全体として置き、点の記録の始まり data_off から順に広げる用意をする
#[unsafe(no_mangle)]
pub extern "C" fn stream_open(n: usize, data_off: f64) -> i32 {
    unsafe { STREAM = None; }
    let Some(v) = vlr() else { return UNSUPPORTED };
    let whole = unsafe { std::mem::take(&mut *(&raw mut IN)) };
    let mut whole = whole;
    whole.truncate(n);
    let mut cur = Cursor::new(whole);
    cur.set_position(data_off as u64);   // JS の数 (2^53 未満) で受ける
    match LasZipDecompressor::new(NoSeek(cur), v.clone()) {
        Ok(d) => { unsafe { STREAM = Some(d); } OK }
        Err(laz::LasZipError::UnsupportedCompressorType(_)) | Err(laz::LasZipError::UnsupportedLazItemVersion(..)) => UNSUPPORTED,
        Err(_) => BROKEN,
    }
}
/// stream_open の続きから npts 個の記録を広げて out に置く
#[unsafe(no_mangle)]
pub extern "C" fn stream_next(npts: usize) -> i32 {
    let Some(v) = vlr() else { return UNSUPPORTED };
    let rl = v.items_size() as usize;
    let o = match prepare_out(npts, rl) { Ok(o) => o, Err(e) => return e };
    let Some(d) = (unsafe { (*(&raw mut STREAM)).as_mut() }) else { return UNSUPPORTED };
    if d.decompress_many(o).is_err() { *o = Vec::new(); return BROKEN; }
    OK
}
