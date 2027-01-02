// 【追加 0.2662】DocuWorks の文書 (.xdw)・バインダー (.xbd) を読む部品 (ezpzfile-xdw の ezpzxdw-core、MIT)。
// 接続は sevenz と同じく C 風の関数とバイト列の受け渡しだけで、wasm-bindgen は使わない (src/app/formats/xdw/xdw-read.ts)。
//   alloc(n) で文書の置き場を取り、JS が書き込んで open(n) を呼ぶ。文書は close() まで持つ。
//   open は概要を JSON (out_ptr・out_len) で返す: {"pages":[[幅, 高さ], ...], "binder": バインダーなら {name, docs} か null,
//     "originals": 原本の [{name, size, time}], "signed": 署名があるか}。大きさは 1/100 mm。
//   render(page) はページの絵を JSON で返す (display_json。ezpzxdw-wasm の render と同じ形)。絵の画像は image(k) で、直前に描いた
//     ページの k 番の画像のバイト列 (JPEG か、RGBA の画素) を返す。text(page) はページの文字 (隠れた文字は除く)。
//   戻り値: 0 = できた、1 = 壊れている・DocuWorks でない、2 = 保護されている (合言葉・証明書)、3 = 大きすぎる、4 = 対応していない。
//   失敗したときは err_ptr・err_len に理由の英文が入る。
// panic は abort (trap) になる。JS 側はそのとき部品を起こし直す。
// display_json・path_json・n は ezpzxdw-wasm/src/lib.rs (MIT、同じコミット) から写した。
use ezpzxdw_core::doc::Document;
use ezpzxdw_core::error::Error;
use ezpzxdw_core::gfx::{Display, ImageData, Item, Path, Seg};
use std::fmt::Write as _;

static mut DATA: Vec<u8> = Vec::new();   // 文書のバイト列 (JS が alloc の置き場に書いたもの)、結果、失敗の理由 (英文)、開いた文書、直前に描いたページ (image で画像を返すため)
static mut OUT: Vec<u8> = Vec::new();
static mut ERR: Vec<u8> = Vec::new();
static mut DOC: Option<Document> = None;
static mut LAST: Option<Display> = None;

fn out() -> &'static mut Vec<u8> { unsafe { &mut *(&raw mut OUT) } }   // 置き場を読む・書くための近道 (呼ぶのは 1 つずつなので static で足りる)
fn doc() -> &'static mut Option<Document> { unsafe { &mut *(&raw mut DOC) } }   // 開いている文書
fn last() -> &'static mut Option<Display> { unsafe { &mut *(&raw mut LAST) } }   // 直前に読んだページの表示

#[unsafe(no_mangle)]
pub extern "C" fn alloc(n: usize) -> *mut u8 {   // n バイトの置き場を返す (前の文書のバイト列は放す)。0 は取れなかったとき
    let d = unsafe { &mut *(&raw mut DATA) };
    *d = Vec::new();
    if d.try_reserve_exact(n).is_err() { return core::ptr::null_mut(); }
    d.resize(n, 0);
    d.as_mut_ptr()
}

fn fail(e: &Error) -> i32 {   // 失敗の理由を ERR に置き (300 バイトまで)、戻り値の番号にする
    let msg = unsafe { &mut *(&raw mut ERR) };
    *msg = e.to_string().into_bytes();
    msg.truncate(300);
    match e {
        Error::Protected => 2,
        Error::TooLarge(_) => 3,
        Error::Unsupported(_) => 4,
        _ => 1,
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn open(n: usize) -> i32 {   // 文書を開いて概要を JSON にする。バイト列は文書に渡す (DATA は空になる)
    close();
    let d = unsafe { &mut *(&raw mut DATA) };
    let n = n.min(d.len());
    d.truncate(n);
    let bytes = core::mem::take(d);
    let dc = match Document::open(bytes) {
        Ok(x) => x,
        Err(e) => return fail(&e),
    };
    let pages: Vec<serde_json::Value> = dc.pages.iter().map(|p| serde_json::json!([p.w, p.h])).collect();
    let binder = match dc.binder_name() {
        Some(name) => serde_json::json!({"name": name, "docs": dc.binder_docs()}),
        None => serde_json::Value::Null,
    };
    let originals = serde_json::to_value(dc.originals()).unwrap_or(serde_json::Value::Null);
    let signed = dc.is_signed();
    *out() = serde_json::json!({"pages": pages, "binder": binder, "originals": originals, "signed": signed}).to_string().into_bytes();
    *doc() = Some(dc);
    0
}

#[unsafe(no_mangle)]
pub extern "C" fn render(page: usize) -> i32 {   // ページ page (0 から) を描き、絵を JSON にする。描いた結果は image のために残す
    *last() = None;
    let Some(dc) = doc().as_ref() else { return 1 };
    match dc.render(page) {
        Ok(d) => {
            *out() = display_json(&d).into_bytes();
            *last() = Some(d);
            0
        }
        Err(e) => fail(&e),
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn image(k: usize) -> i32 {   // 直前に描いたページの k 番の画像のバイト列
    let Some(d) = last().as_ref() else { return 1 };
    let Some(im) = d.images.get(k) else { return 1 };
    *out() = match &im.data { ImageData::Jpeg(b) | ImageData::Rgba(b) => b.clone() };
    0
}

#[unsafe(no_mangle)]
pub extern "C" fn text(page: usize) -> i32 {   // ページ page の文字 (描いてから取り出す)
    let Some(dc) = doc().as_ref() else { return 1 };
    match dc.render(page) {
        Ok(d) => { *out() = d.text().into_bytes(); 0 }
        Err(e) => fail(&e),
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn out_ptr() -> *const u8 { out().as_ptr() }   // 結果のバイト列の位置
#[unsafe(no_mangle)]
pub extern "C" fn out_len() -> usize { out().len() }   // 結果のバイト数
#[unsafe(no_mangle)]
pub extern "C" fn err_ptr() -> *const u8 { unsafe { (*(&raw const ERR)).as_ptr() } }   // 失敗の理由の位置
#[unsafe(no_mangle)]
pub extern "C" fn err_len() -> usize { unsafe { (*(&raw const ERR)).len() } }   // 失敗の理由のバイト数

#[unsafe(no_mangle)]
pub extern "C" fn close() {   // 文書と結果を放す (open の前にも呼ぶ)
    *doc() = None;
    *last() = None;
    *out() = Vec::new();
}

fn n(v: f32) -> String {   // 数を JSON の短い形にする (小数 1 桁、.0 は除く。有限でなければ 0)
    if v.is_finite() {
        let s = format!("{v:.1}");
        s.strip_suffix(".0").map(|x| x.to_string()).unwrap_or(s)
    } else {
        "0".into()
    }
}

/// A path as numbers: 0 x y = move, 1 x y = line, 2 x1 y1 x2 y2 x y = curve, 3 = close.
fn path_json(p: &Path, out: &mut String) {
    out.push('[');
    let mut first = true;
    let mut put = |out: &mut String, v: String| {
        if !first {
            out.push(',');
        }
        first = false;
        out.push_str(&v);
    };
    for s in &p.0 {
        match *s {
            Seg::M(x, y) => {
                put(out, "0".into());
                put(out, n(x));
                put(out, n(y));
            }
            Seg::L(x, y) => {
                put(out, "1".into());
                put(out, n(x));
                put(out, n(y));
            }
            Seg::C(a, b, c, d, e, f) => {
                put(out, "2".into());
                for v in [a, b, c, d, e, f] {
                    put(out, n(v));
                }
            }
            Seg::Z => put(out, "3".into()),
        }
    }
    out.push(']');
}

fn display_json(d: &Display) -> String {   // 描いた絵を JSON にする: 大きさ・隠れた文字の数・切り抜き・画像の一覧と、塗り (f)・線 (s)・文字 (t)・画像 (i) の並び
    let mut o = String::with_capacity(d.items.len() * 64);
    let _ = write!(o, "{{\"w\":{},\"h\":{},\"hidden\":{},\"clips\":[", n(d.w), n(d.h), d.hidden_chars);
    for (k, c) in d.clips.iter().enumerate() {
        if k > 0 {
            o.push(',');
        }
        o.push('[');
        for (j, p) in c.0.iter().enumerate() {
            if j > 0 {
                o.push(',');
            }
            path_json(p, &mut o);
        }
        o.push(']');
    }
    o.push_str("],\"images\":[");
    for (k, im) in d.images.iter().enumerate() {
        if k > 0 {
            o.push(',');
        }
        let kind = match im.data {
            ImageData::Jpeg(_) => "jpeg",
            ImageData::Rgba(_) => "rgba",
        };
        let _ = write!(o, "{{\"w\":{},\"h\":{},\"k\":\"{kind}\"}}", im.w, im.h);
    }
    o.push_str("],\"items\":[");
    for (k, it) in d.items.iter().enumerate() {
        if k > 0 {
            o.push(',');
        }
        match it {
            Item::Fill { path, color, evenodd, clip, mul } => {
                o.push_str("[\"f\",");
                path_json(path, &mut o);
                let _ = write!(o, ",{color},{},{clip},{}]", *evenodd as u8, *mul as u8);
            }
            Item::Stroke { path, color, width, dash, cap, join, clip } => {
                o.push_str("[\"s\",");
                path_json(path, &mut o);
                let dash: Vec<String> = dash.iter().map(|v| n(*v)).collect();
                let _ = write!(o, ",{color},{},[{}],{cap},{join},{clip}]", n(*width), dash.join(","));
            }
            Item::Text { x, y, angle, size, sx, face, weight, italic, underline, strike, vertical, color, text, xs, clip } => {
                let xs: Vec<String> = xs.iter().map(|v| n(*v)).collect();
                let _ = write!(
                    o,
                    "[\"t\",{},{},{},{},{},{},{weight},{},{},{},{},{color},{},[{}],{clip}]",
                    n(*x),
                    n(*y),
                    n(*angle),
                    n(*size),
                    if sx.is_finite() { *sx } else { 1.0 },
                    serde_json::to_string(face).unwrap_or_default(),
                    *italic as u8,
                    *underline as u8,
                    *strike as u8,
                    *vertical as u8,
                    serde_json::to_string(text).unwrap_or_default(),
                    xs.join(",")
                );
            }
            Item::Image { image, m, clip, alpha, mul } => {
                let m: Vec<String> = m.iter().map(|v| if v.is_finite() { format!("{v:.2}") } else { "0".into() }).collect();
                let _ = write!(o, "[\"i\",{image},[{}],{clip},{alpha},{}]", m.join(","), *mul as u8);
            }
        }
    }
    o.push_str("]}");
    o
}
