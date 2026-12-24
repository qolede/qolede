// 【追加 0.12071】大きな JPEG 2000 を縮めた解像度で復号する所。rusty_jpx (Apache-2.0、純 Rust) を使う。
// 0.14600 までは OpenJPEG (C) を Emscripten で WASM にした @cornerstonejs/codec-openjpeg。呼ぶ所は src/app/formats/image/jpx-reduce.ts。
// 接続は C 風の関数とバイト列の受け渡しだけ (wasm-bindgen は使わない)。
//   alloc(n) でコードストリームの置き場を取り、JS が書き込んでから decode(n, level, max_samples) を呼ぶ。
//   結果は out_ptr() から out_len() バイトで、画素ごとに成分を並べた形 (8 ビット以下は 1 バイト、それより上は 2 バイトのリトルエンディアン。
//   符号付きは 2 の補数)。これは 0.14600 までの部品の getDecodedBuffer と同じ並びで、RGBA にするのは rust/kernels の jpx_rgba。
//   大きさと成分の数は width()・height()・components()。
//   状態の値: 0 = できた、1 = 壊れている・途中で切れている、2 = 対応していない作り、3 = 大きすぎる・メモリーが足りない。
// 途中で切れたデータ・壊れたデータは、読めた所まで (足りない係数は 0) の絵にする (OpenJPEG の既定と同じ)。
// panic は abort (trap) になる。JS はそのとき「壊れている」とする。部品 (インスタンス) は 1 枚ごとに起こして捨てる。
use rusty_jpx::{decode_jpx_with, DecodeOptions, JpxError, Limits};

const OK: i32 = 0;
const BROKEN: i32 = 1;
const UNSUPPORTED: i32 = 2;
const TOO_BIG: i32 = 3;

static mut IN: Vec<u8> = Vec::new();
static mut OUT: Vec<u8> = Vec::new();
static mut SIZE: [u32; 3] = [0; 3];

/// n バイトの入力の置き場を返す (前の入力と結果は放す)。0 は取れなかったとき
#[no_mangle]
pub extern "C" fn alloc(n: usize) -> *mut u8 {
    unsafe { *core::ptr::addr_of_mut!(OUT) = Vec::new(); *core::ptr::addr_of_mut!(SIZE) = [0; 3]; }
    let v = unsafe { &mut *core::ptr::addr_of_mut!(IN) };
    *v = Vec::new();
    if v.try_reserve_exact(n.max(1)).is_err() { return core::ptr::null_mut(); }
    v.resize(n, 0);
    v.as_mut_ptr()
}
#[no_mangle]
pub extern "C" fn out_ptr() -> *const u8 { unsafe { (*core::ptr::addr_of!(OUT)).as_ptr() } }   // 画素の場所
#[no_mangle]
pub extern "C" fn out_len() -> usize { unsafe { (*core::ptr::addr_of!(OUT)).len() } }   // 画素のバイト数
#[no_mangle]
pub extern "C" fn width() -> u32 { unsafe { SIZE[0] } }   // 復号した幅
#[no_mangle]
pub extern "C" fn height() -> u32 { unsafe { SIZE[1] } }   // 復号した高さ
#[no_mangle]
pub extern "C" fn components() -> u32 { unsafe { SIZE[2] } }   // 成分の数

/// 入力の先頭 n バイト (コードストリーム) を段 level (1/2^level) で復号する。標本の数 (全成分の合計) が max_samples を超えるものは TOO_BIG
#[no_mangle]
pub extern "C" fn decode(n: usize, level: u32, max_samples: f64) -> i32 {
    let inp: &Vec<u8> = unsafe { &*core::ptr::addr_of!(IN) };
    let mut limits = Limits::default();
    limits.max_samples = max_samples as u64;
    limits.max_components = 4;
    let options = DecodeOptions::new().with_reduce(level.min(255) as u8).with_allow_truncated(true).with_limits(limits);
    let image = match decode_jpx_with(&inp[..n.min(inp.len())], &options) {
        Ok(i) => i,
        Err(JpxError::Unsupported(_)) => return UNSUPPORTED,
        Err(JpxError::Limit(_)) => return TOO_BIG,
        Err(_) => return BROKEN,
    };
    let comps = image.components.len();
    let px = image.width as usize * image.height as usize;
    // 間引いた成分 (幅か高さが画像と違う) は呼ぶ側が先に外している。違えば壊れているとする
    if comps == 0 || image.components.iter().any(|c| c.data.len() != px) { return BROKEN; }
    let wide = image.components.iter().any(|c| c.bits > 8);
    let step = if wide { 2 } else { 1 };
    let Some(len) = px.checked_mul(comps).and_then(|v| v.checked_mul(step)) else { return TOO_BIG };
    let (w, h) = (image.width, image.height);
    let mut out = Vec::new();
    if out.try_reserve_exact(len).is_err() { return TOO_BIG; }
    out.resize(len, 0);
    for (k, c) in image.components.into_iter().enumerate() {   // 写し終えた成分から放す
        if wide {
            for (j, v) in c.data.iter().enumerate() { let at = (j * comps + k) * 2; out[at..at + 2].copy_from_slice(&(*v as u16).to_le_bytes()); }
        } else {
            for (j, v) in c.data.iter().enumerate() { out[j * comps + k] = *v as u8; }
        }
    }
    unsafe { *core::ptr::addr_of_mut!(OUT) = out; *core::ptr::addr_of_mut!(SIZE) = [w, h, comps as u32]; }
    OK
}
