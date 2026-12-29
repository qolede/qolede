// 【追加 0.12371】TeX・LaTeX・DVI を見るための部品 (formats/tex/tex-wasm.ts が使う)。
//   ・DVI は PDF に組み直す (dvi.rs、字体は fonts.rs)。LaTeX の文書は HTML と MathML にする (latex.rs・math.rs)
// 接続は C 風の関数とバイト列の受け渡しだけで、wasm-bindgen は使わない。
//   alloc(n) で入力の置き場を取り、JS が書き込んで下の関数を呼ぶ。結果は out_ptr()・out_len()、
//   お知らせ (画像の名前・代わりの字体など) は info_ptr()・info_len() に「種類 タブ 値」の行で入る。
// panic は abort (trap) になる。JS はそのとき部品を起こし直す。
mod base14;
pub mod dvi;
pub mod fonts;
pub mod latex;
pub mod math;

use std::collections::HashMap;

#[derive(Default)]
struct State { input: Vec<u8>, out: Vec<u8>, info: Vec<u8>, pack: Option<fonts::Pack>, files: HashMap<String, String>, images: HashMap<String, dvi::Image> }   // 呼び出しの間で持つ状態 (入力・結果・知らせ・字体・読んだファイルと画像)
static mut STATE: Option<State> = None;
fn state() -> &'static mut State { unsafe { (*(&raw mut STATE)).get_or_insert_with(State::default) } }   // 状態を返す (初回に作る)
fn take(n: usize) -> Vec<u8> { let mut v = std::mem::take(&mut state().input); v.truncate(n); v }   // 入力の置き場の頭 n バイトを取り出す
fn info(l: &[(&str, Vec<String>)]) {   // 知らせを「種類 タブ 値」の行にする
    let mut s = String::new();
    for (k, v) in l { for v in v { s.push_str(k); s.push('\t'); s.push_str(&v.replace(['\n', '\r', '\t'], " ")); s.push('\n'); } }
    state().info = s.into_bytes();
}

#[unsafe(no_mangle)]
pub extern "C" fn alloc(n: usize) -> *mut u8 {   // n バイトの入力の置き場を返す (取れなければ null)
    let v = &mut state().input;
    *v = Vec::new();
    if v.try_reserve_exact(n).is_err() { return core::ptr::null_mut(); }
    v.resize(n, 0);
    v.as_mut_ptr()
}
#[unsafe(no_mangle)]
pub extern "C" fn set_fonts(n: usize) -> u32 { state().pack = fonts::Pack::new(take(n)); state().pack.is_some() as u32 }   // 字体の部品を渡す
#[unsafe(no_mangle)]
pub extern "C" fn clear() { let s = state(); s.files.clear(); s.images.clear(); s.out = Vec::new(); s.info = Vec::new(); }   // 前の文書のファイル・画像を忘れる
#[unsafe(no_mangle)]
pub extern "C" fn add_file(name: usize, n: usize) {   // \input で読むファイル (名前の後に中身、UTF-8)
    let v = take(n);
    let name = name.min(v.len());
    state().files.insert(String::from_utf8_lossy(&v[..name]).into_owned(), String::from_utf8_lossy(&v[name..]).into_owned());
}
#[unsafe(no_mangle)]
pub extern "C" fn add_image(name: usize, n: usize, w: u32, h: u32, comps: u32) {   // DVI の画像 (名前の後に JPEG)
    let v = take(n);
    let name = name.min(v.len());
    state().images.insert(String::from_utf8_lossy(&v[..name]).into_owned(), dvi::Image { w, h, comps: comps as u8, jpeg: v[name..].to_vec() });
}
#[unsafe(no_mangle)]
pub extern "C" fn dvi_to_pdf(n: usize) -> u32 {   // 0 できた、1 DVI ではない、2 XeTeX の出力 (XDV)、3 ページが無い、4 字体の部品が無い
    let d = take(n);
    let Some(pack) = &state().pack else { return 4 };
    match dvi::convert(&d, pack, &state().images) {
        Ok(o) => {
            info(&[("pages", vec![o.pages.to_string()]), ("flags", vec![o.flags.to_string()]), ("image", o.images), ("font", o.replaced)]);
            state().out = o.pdf;
            0
        }
        Err(dvi::Error::NotDvi) => 1,
        Err(dvi::Error::Xdv) => 2,
        Err(dvi::Error::Empty) => 3,
    }
}
#[unsafe(no_mangle)]
pub extern "C" fn latex_to_html(n: usize) {   // 置いた LaTeX の文書を HTML (本文だけ) にする
    let v = take(n);
    let d = latex::convert(&String::from_utf8_lossy(&v), &state().files);
    info(&[("flags", vec![d.flags.to_string()]), ("title", vec![d.title]), ("need", d.needs), ("image", d.images), ("unknown", d.unknown)]);
    state().out = d.html.into_bytes();
}
#[unsafe(no_mangle)]
pub extern "C" fn out_ptr() -> *const u8 { state().out.as_ptr() }   // 結果の先頭
#[unsafe(no_mangle)]
pub extern "C" fn out_len() -> usize { state().out.len() }   // 結果の長さ
#[unsafe(no_mangle)]
pub extern "C" fn info_ptr() -> *const u8 { state().info.as_ptr() }   // 知らせの先頭
#[unsafe(no_mangle)]
pub extern "C" fn info_len() -> usize { state().info.len() }   // 知らせの長さ
