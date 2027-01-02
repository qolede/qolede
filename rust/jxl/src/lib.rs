// 【追加 0.1018】JPEG XL の復号 (jxl-rs 0.8.0 + jxl_cms の MoxCms)。接続は C 風の関数とバイト列の受け渡しだけで、wasm-bindgen は使わない
// (src/app/formats/image/jxl-jxr.ts)。jxl-oxide 0.12.6 から jxl-rs に替えた (libjxl の作者たちの Rust の復号。乗算済みの透明と特色を
// libjxl と同じ色で描き、速く、使うメモリーが少ない)。
//   alloc(n) で入力の置き場を取り、JS が書き込んで decode(ptr, n, limit) を呼ぶ。入力は decode が手放す。
//   結果は sRGB・8 ビットの RGBA (向きは付けたもの、透明は乗算していない値)。out_ptr・out_len・out_width・out_height で読み、release() で手放す。
//   失敗したときは err_ptr・err_len に理由の英文が入る。
// 色: 画像の色空間 (ICC の CMYK・Display P3 など) が sRGB と違うときは、MoxCms で sRGB に変える。
// メモリー: jxl-rs には割り当ての上限の仕組みが無いので、画素の数の上限 (sample_limit = limit / 4) と profile level を渡し、
// こちらで取る面は limit を超えないか確かめて try_reserve で取る (壊れた・細工したファイルで食いつぶさない)。
// panic は abort (trap) になる。JS 側はそのとき部品を起こし直す。
use jxl::api::{
    AlphaMode, Event, ExtraChannel, JxlColorEncoding, JxlColorProfile, JxlColorType, JxlDataFormat, JxlDecoder, JxlDecoderOptions,
    JxlPixelFormat, ProfileLevel,
};
use jxl::image::JxlOutputBuffer;
use jxl_cms::{JxlCms, moxcms::MoxCms};

const OK: i32 = 0;
const BROKEN: i32 = 1; // 壊れているか、対応していない作り (TS の FormatError)
const TOO_BIG: i32 = 2; // メモリーの上限を超えた (TS の UserError)

static mut OUT: Vec<u8> = Vec::new();   // 結果の置き場: OUT = RGBA の画素、ERR = 失敗の理由 (英文)、W・H = 幅・高さ
static mut ERR: Vec<u8> = Vec::new();
static mut W: u32 = 0;
static mut H: u32 = 0;

/// n バイトの置き場を返す (decode に渡すと手放される)。0 は取れなかったとき
#[unsafe(no_mangle)]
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
        let e = &mut *(&raw mut ERR);
        *e = msg.into_bytes();
        e.truncate(300);
    }
    code
}

type Fail = (i32, String);

fn too_big() -> Fail {
    (TOO_BIG, "out of memory".into())
}

// jxl-rs の失敗を状態の番号にする。大きすぎる・取れないは「上限を超えた」、ほかは壊れ
fn jxl_fail(x: jxl::error::Error) -> Fail {
    let s = x.to_string();
    let big = s.contains("allocat") || s.contains("Out of memory") || s.contains("too large") || s.contains("limit");
    (if big { TOO_BIG } else { BROKEN }, s)
}

// 0 で埋めた n 個の置き場を取る (取れないときは「上限を超えた」)
fn zeroed<T: Clone + Default>(n: usize) -> Result<Vec<T>, Fail> {
    let mut v: Vec<T> = Vec::new();
    v.try_reserve_exact(n).map_err(|_| too_big())?;
    v.resize(n, T::default());
    Ok(v)
}

// 【変更 0.8521】srgb = false は色を変えずに描く (TIFF の JPEG XL 圧縮: 値はデータの値なので、libjxl を使う GDAL と同じく元の色空間のまま読む)
// 復号の本体: 初めのコマを描き、RGBA の 8 ビットにして返す。灰・灰 + 透明・RGB は RGBA に広げる
fn run(data: &[u8], limit: usize, srgb: bool) -> Result<(u32, u32, Vec<u8>), Fail> {
    let mut opt = JxlDecoderOptions::default();
    opt.alpha_mode = AlphaMode::Unpremultiplied;   // 乗算済みの透明も、乗算していない値で受け取る (canvas の ImageData の決まり)
    opt.max_profile_level = ProfileLevel::Main10;
    opt.sample_limit = Some(limit / 4);
    let mut dec = JxlDecoder::new(opt);
    let mut input = data;
    loop {   // 画像の大きさと色の情報まで読む
        match dec.process(&mut input, None, None).map_err(jxl_fail)? {
            Event::BasicInfo => break,
            Event::NeedMoreInput { .. } if input.is_empty() => return Err((BROKEN, "truncated".into())),
            _ => {}
        }
    }
    let info = dec.basic_info().ok_or((BROKEN, "no image info".to_string()))?.clone();
    let (w, h) = info.size;
    let cur = dec.current_pixel_format().ok_or((BROKEN, "no pixel format".to_string()))?.clone();
    let src = dec.output_color_profile().ok_or((BROKEN, "no color profile".to_string()))?.clone();
    let gray = matches!(cur.color_type, JxlColorType::Grayscale | JxlColorType::GrayscaleAlpha);
    let has_alpha = info.extra_channels.iter().any(|c| c.ec_type == ExtraChannel::Alpha);
    let black = info.extra_channels.iter().position(|c| c.ec_type == ExtraChannel::Black);
    let target = JxlColorProfile::Simple(JxlColorEncoding::srgb(gray));
    // 色を変えるのは、sRGB と違う色空間のときだけ (CMYK は黒の面も読んで一緒に変える)
    let cms = srgb && (black.is_some() || src.is_cmyk() || !src.same_color_encoding(&target));
    let black = black.filter(|_| cms);
    let fmt = if cms { JxlDataFormat::f32() } else { JxlDataFormat::U8 { bit_depth: 8 } };
    let base = if gray { 1 } else { 3 };
    let spp = base + has_alpha as usize;
    let color_type = match (gray, has_alpha) {
        (true, false) => JxlColorType::Grayscale,
        (true, true) => JxlColorType::GrayscaleAlpha,
        (false, false) => JxlColorType::Rgb,
        (false, true) => JxlColorType::Rgba,
    };
    let extra_format = (0..info.extra_channels.len()).map(|i| (black == Some(i)).then_some(fmt)).collect();
    dec.set_pixel_format(JxlPixelFormat { color_type, color_data_format: Some(fmt), extra_channel_format: extra_format })
        .map_err(jxl_fail)?;
    let bps = fmt.bytes_per_sample();
    let n = w.checked_mul(h).ok_or_else(too_big)?;
    let len = n.checked_mul(spp * bps).ok_or_else(too_big)?;
    let rgba_len = n.checked_mul(4).ok_or_else(too_big)?;
    if len > limit || rgba_len > limit {
        return Err(too_big());
    }
    let mut px: Vec<u8> = zeroed(len)?;
    let mut kb: Vec<u8> = zeroed(if black.is_some() { n * bps } else { 0 })?;
    loop {   // 初めのコマを描く (アニメーションは 1 枚目だけ)
        let mut bufs = vec![JxlOutputBuffer::new(&mut px, h, w * spp * bps)];
        if black.is_some() {
            bufs.push(JxlOutputBuffer::new(&mut kb, h, w * bps));
        }
        match dec.process(&mut input, Some(&mut bufs), None).map_err(jxl_fail)? {
            Event::FrameComplete { .. } => break,
            Event::NeedMoreInput { .. } if input.is_empty() => return Err((BROKEN, "truncated".into())),
            Event::Complete => return Err((BROKEN, "no frame".into())),
            _ => {}
        }
    }
    let (ow, oh) = (w as u32, h as u32);
    if !cms && spp == 4 {
        return Ok((ow, oh, px));
    }
    let mut out: Vec<u8> = Vec::new();
    out.try_reserve_exact(rgba_len).map_err(|_| too_big())?;
    if !cms {
        for p in px.chunks_exact(spp) {
            match spp {
                1 => out.extend_from_slice(&[p[0], p[0], p[0], 255]),
                2 => out.extend_from_slice(&[p[0], p[0], p[0], p[1]]),
                _ => out.extend_from_slice(&[p[0], p[1], p[2], 255]),
            }
        }
        return Ok((ow, oh, out));
    }
    // 色の変換は 1 行ずつ (入力は色の面、CMYK はその後ろに黒の面。透明は変換に通さない)
    let inch = base + black.is_some() as usize;
    let (outch, mut transforms) = MoxCms
        .initialize_transforms(1, w, src, target, info.tone_mapping.intensity_target)
        .map_err(|x| (BROKEN, x.to_string()))?;
    let tr = transforms.first_mut().ok_or((BROKEN, "no color transform".to_string()))?;
    let f = |b: &[u8], i: usize| f32::from_ne_bytes([b[i * 4], b[i * 4 + 1], b[i * 4 + 2], b[i * 4 + 3]]);
    let u = |v: f32| (v * 255.0 + 0.5).clamp(0.0, 255.0) as u8;
    let mut ib: Vec<f32> = zeroed(w * inch)?;
    let mut ob: Vec<f32> = zeroed(w * outch)?;
    for y in 0..h {
        for x in 0..w {
            for c in 0..base {
                ib[x * inch + c] = f(&px, (y * w + x) * spp + c);
            }
            if black.is_some() {
                ib[x * inch + base] = f(&kb, y * w + x);
            }
        }
        tr.do_transform(&ib, &mut ob).map_err(|x| (BROKEN, x.to_string()))?;
        for x in 0..w {
            let a = if has_alpha { u(f(&px, (y * w + x) * spp + base)) } else { 255 };
            if outch == 1 {
                let g = u(ob[x]);
                out.extend_from_slice(&[g, g, g, a]);
            } else {
                out.extend_from_slice(&[u(ob[x * 3]), u(ob[x * 3 + 1]), u(ob[x * 3 + 2]), a]);
            }
        }
    }
    Ok((ow, oh, out))
}

/// 復号する。戻りは 0 (できた)・1 (壊れている)・2 (上限を超えた)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn decode(ptr: *mut u8, n: usize, limit: usize) -> i32 { unsafe {
    decode_with(ptr, n, limit, true)
}}

/// 【追加 0.8521】色を変えずに復号する (TIFF の JPEG XL 圧縮のブロック)。戻りは decode と同じ
#[unsafe(no_mangle)]
pub unsafe extern "C" fn decode_raw(ptr: *mut u8, n: usize, limit: usize) -> i32 { unsafe {
    decode_with(ptr, n, limit, false)
}}

unsafe fn decode_with(ptr: *mut u8, n: usize, limit: usize, srgb: bool) -> i32 { unsafe {   // 前の結果を放して復号し、状態の番号を返す
    release();
    let input = Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr, n));
    let r = run(&input, limit, srgb);
    drop(input);
    match r {
        Ok((w, h, px)) => {
            OUT = px;
            W = w;
            H = h;
            OK
        }
        Err((code, msg)) => fail(code, msg),
    }
}}

/// 結果を手放す
#[unsafe(no_mangle)]
pub extern "C" fn release() {
    unsafe {
        OUT = Vec::new();
        ERR = Vec::new();
        W = 0;
        H = 0;
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn out_ptr() -> *const u8 { unsafe { (*(&raw const OUT)).as_ptr() } }   // 結果の画素の位置
#[unsafe(no_mangle)]
pub extern "C" fn out_len() -> usize { unsafe { (*(&raw const OUT)).len() } }   // 結果のバイト数
#[unsafe(no_mangle)]
pub extern "C" fn out_width() -> u32 { unsafe { W } }   // 幅
#[unsafe(no_mangle)]
pub extern "C" fn out_height() -> u32 { unsafe { H } }   // 高さ
#[unsafe(no_mangle)]
pub extern "C" fn err_ptr() -> *const u8 { unsafe { (*(&raw const ERR)).as_ptr() } }   // 失敗の理由の位置
#[unsafe(no_mangle)]
pub extern "C" fn err_len() -> usize { unsafe { (*(&raw const ERR)).len() } }   // 失敗の理由のバイト数
