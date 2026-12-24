// 【追加 0.1018】JPEG XL の復号 (jxl-oxide 0.12.6 + moxcms)。0.1017 までの @jsquash/jxl 1.3.0 (中身は 2022-01 の libjxl) の代わり。
// 接続は inflate・sha256 と同じく C 風の関数とバイト列の受け渡しだけで、wasm-bindgen は使わない (src/app/formats/image/jxl-jxr.ts)。
//   alloc(n) で入力の置き場を取り、JS が書き込んで decode(ptr, n, limit) を呼ぶ。入力は decode が手放す。
//   結果は sRGB・8 ビットの RGBA (向きは付けたもの)。out_ptr・out_len・out_width・out_height で読み、release() で手放す。
//   失敗したときは err_ptr・err_len に理由の英文が入る。
// 色: 画像の色空間 (ICC の CMYK・Display P3 など) から sRGB への変換は moxcms が行う。
// メモリー: limit (バイト) を AllocTracker に渡し、それを超える割り当ては失敗にする (壊れた・細工したファイルで食いつぶさない)。
// panic は abort (trap) になる。JS 側はそのとき部品を起こし直す。
use jxl_oxide::{AllocTracker, EnumColourEncoding, JxlImage, RenderingIntent};

const OK: i32 = 0;
const BROKEN: i32 = 1; // 壊れているか、対応していない作り (TS の FormatError)
const TOO_BIG: i32 = 2; // メモリーの上限を超えた (TS の UserError)

static mut OUT: Vec<u8> = Vec::new();   // 結果の置き場: OUT = RGBA の画素、ERR = 失敗の理由 (英文)、W・H = 幅・高さ
static mut ERR: Vec<u8> = Vec::new();
static mut W: u32 = 0;
static mut H: u32 = 0;

/// n バイトの置き場を返す (decode に渡すと手放される)。0 は取れなかったとき
#[no_mangle]
pub extern "C" fn alloc(n: usize) -> *mut u8 {
    let mut v: Vec<u8> = Vec::new();
    if v.try_reserve_exact(n).is_err() {
        return core::ptr::null_mut();
    }
    v.resize(n, 0);
    let mut b = v.into_boxed_slice();
    let p = b.as_mut_ptr();
    core::mem::forget(b);
    p
}

fn fail(code: i32, msg: String) -> i32 {   // 失敗の理由を ERR に置き (300 バイトまで)、状態の値を返す
    unsafe {
        let e = &mut *core::ptr::addr_of_mut!(ERR);
        *e = msg.into_bytes();
        e.truncate(300);
    }
    code
}

// 【変更 0.8521】srgb = false は色を変えずに描く (TIFF の JPEG XL 圧縮: 値はデータの値なので、libjxl を使う GDAL と同じく元の色空間のまま読む)
fn run(data: &[u8], limit: usize, srgb: bool) -> Result<(u32, u32, Vec<u8>), (i32, String)> {   // 復号の本体: 初めのコマを sRGB に描き、RGBA の 8 ビットにして返す。灰・灰 + 透明・RGB は RGBA に広げる
    let tracker = AllocTracker::with_limit(limit);
    let mut img = JxlImage::builder()
        .alloc_tracker(tracker)
        .read(data)
        .map_err(|e| (BROKEN, e.to_string()))?;
    if !img.is_loading_done() {   // 途中で終わっているファイルは壊れとする (部分の絵は出さない)
        return Err((BROKEN, "truncated".into()));
    }
    if srgb {
        img.set_cms(jxl_oxide::Moxcms);
        img.request_color_encoding(EnumColourEncoding::srgb(RenderingIntent::Relative));
    }
    let render = img.render_frame(0).map_err(|e| {   // メモリーの上限を超えた (jxl-oxide の割り当ての失敗) ときだけ「上限を超えた」、ほかは壊れ
        let s = e.to_string();
        (if s.contains("allocation") || s.contains("Out of memory") { TOO_BIG } else { BROKEN }, s)
    })?;
    let mut s = render.stream();
    let (w, h, ch) = (s.width(), s.height(), s.channels() as usize);
    let n = (w as usize) * (h as usize);
    let mut px: Vec<u8> = Vec::new();
    px.try_reserve_exact(n * ch).map_err(|_| (TOO_BIG, "out of memory".into()))?;
    px.resize(n * ch, 0);
    s.write_to_buffer(&mut px[..]);
    if ch == 4 {
        return Ok((w, h, px));
    }
    let mut out: Vec<u8> = Vec::new();
    out.try_reserve_exact(n * 4).map_err(|_| (TOO_BIG, "out of memory".into()))?;
    for i in 0..n {
        let p = &px[i * ch..i * ch + ch];
        match ch {
            1 => out.extend_from_slice(&[p[0], p[0], p[0], 255]),
            2 => out.extend_from_slice(&[p[0], p[0], p[0], p[1]]),
            3 => out.extend_from_slice(&[p[0], p[1], p[2], 255]),
            _ => return Err((BROKEN, format!("unsupported channel count {ch}"))),
        }
    }
    Ok((w, h, out))
}

/// 復号する。戻りは 0 (できた)・1 (壊れている)・2 (上限を超えた)
#[no_mangle]
pub unsafe extern "C" fn decode(ptr: *mut u8, n: usize, limit: usize) -> i32 {
    decode_with(ptr, n, limit, true)
}

/// 【追加 0.8521】色を変えずに復号する (TIFF の JPEG XL 圧縮のブロック)。戻りは decode と同じ
#[no_mangle]
pub unsafe extern "C" fn decode_raw(ptr: *mut u8, n: usize, limit: usize) -> i32 {
    decode_with(ptr, n, limit, false)
}

unsafe fn decode_with(ptr: *mut u8, n: usize, limit: usize, srgb: bool) -> i32 {   // 前の結果を放して復号し、状態の番号を返す
    release();
    let input = Box::from_raw(core::slice::from_raw_parts_mut(ptr, n));
    let r = run(&input, limit, srgb);
    drop(input);
    match r {
        Ok((w, h, px)) => {
            *core::ptr::addr_of_mut!(OUT) = px;
            W = w;
            H = h;
            OK
        }
        Err((code, msg)) => fail(code, msg),
    }
}

/// 結果を手放す
#[no_mangle]
pub extern "C" fn release() {
    unsafe {
        *core::ptr::addr_of_mut!(OUT) = Vec::new();
        *core::ptr::addr_of_mut!(ERR) = Vec::new();
        W = 0;
        H = 0;
    }
}

#[no_mangle]
pub extern "C" fn out_ptr() -> *const u8 { unsafe { (*core::ptr::addr_of!(OUT)).as_ptr() } }   // 結果の画素の位置
#[no_mangle]
pub extern "C" fn out_len() -> usize { unsafe { (*core::ptr::addr_of!(OUT)).len() } }   // 結果のバイト数
#[no_mangle]
pub extern "C" fn out_width() -> u32 { unsafe { W } }   // 幅
#[no_mangle]
pub extern "C" fn out_height() -> u32 { unsafe { H } }   // 高さ
#[no_mangle]
pub extern "C" fn err_ptr() -> *const u8 { unsafe { (*core::ptr::addr_of!(ERR)).as_ptr() } }   // 失敗の理由の位置
#[no_mangle]
pub extern "C" fn err_len() -> usize { unsafe { (*core::ptr::addr_of!(ERR)).len() } }   // 失敗の理由のバイト数
