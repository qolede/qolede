// 【追加 0.1591】計算の芯を集めた WebAssembly (作者の基準「TypeScript と速さが同程度以上なら WebAssembly にする」、
// reports/WASM化の再検討2_1541.md)。crate は使わない (標準ライブラリだけ)。TypeScript の版をそのまま写し、出力・壊れの見分けを同じにした。
// JS との受け渡し: alloc(n) で受け皿をもらってデータを置き、計算の関数を呼ぶ。出力は result_ptr()・result_len() から写して
// result_clear() で放す。受け皿は free(p, n) で放す。状態の値: 0 = できた、1 = 壊れている、2 = 上限を超えた。
// 呼ぶ所は src/common/kernels.ts。
use std::vec::Vec;

mod inflate_raw;
mod inflate64;
mod lzh;
mod zip_crypto;
mod crc32;
mod e57;
mod compare;
mod textpts;
mod tiff;
mod jpeg;
mod jwc;
mod sha256;   // 【追加 0.1631】0.1630 までは別の部品 rust/sha256
mod dwg;   // 【追加 0.6341】DWG の区画のページの展開
mod adpcm;   // 【追加 0.6343】ADPCM の音
mod dcz;   // 【追加 0.6344】DynaCAD の図形の本体を戻す
mod dxf;   // 【追加 0.6346】テキストの DXF の行分け
mod tiff_page;   // 【追加 0.6931】TIFF の 1 ページの復号 (JPEG のほか全部)
mod dcz_doc;   // 【追加 0.6941】DynaCAD の読み取り (本体の直し・表・画像・縮小画像との見比べ)
mod sxf_text;   // 【追加 0.6951】SXF (P21・SFC) の文字をインスタンス・フィーチャに切り分ける
mod sxf_ap202;   // 【追加 0.6952】SXF (P21 AP202) のインスタンスを蓄えて表を作る (第 2 段)
mod jww;   // 【追加 0.6961】Jw_cad の JWW・JWS のバイトをなめる所 (読んだ値のテープ)
mod argon2;   // 【追加 0.7551】Argon2id (合言葉つきの OpenDocument の鍵)
mod cfb;   // 【追加 0.9081】OLE 複合文書 (CFB) のセクタの鎖をたどる
mod office_crypt;   // 【追加 0.9082】Office の暗号 (MD5・SHA-1・RC4・XOR 難読化・Blowfish CFB)
mod xls;    // 【追加 0.9083】Excel 97-2003 のシートのセルの値を並べる
mod vsd;    // 【追加 0.9084】Visio (.vsd) の縮めたストリームをほどく・チャンクに分ける
mod mdb;    // 【追加 0.9085】Access のデータベースのページ・行・長い値 (mdb-reader の読み方を写した)
mod mpp;    // 【追加 0.9086】MS Project の計画 (.mpp) の作業・リソース・割り当て・関係 (mppwriter の読み方を写した)
mod doc;    // 【追加 0.9087】Word 97-2003・6.0/95 の本文の並び (ピース表) と書式の表 (FKP)
mod xls_book;   // 【追加 0.9088】Excel 97-2003・5.0/95 のブックの全体部 (書体・書式・共有文字列・シートの一覧)
mod doc_sprm;   // 【追加 0.9089】Word の書式の指定 (sprm) を値を取り出した指図に
mod doc_tables;   // 【追加 0.9091】Word の書体・スタイル・箇条書きの表
mod doc_art;   // 【追加 0.9095】Word の図と浮動する図形 (OfficeArt・PICF・zlib・DIB)
mod doc_fmt;   // 【追加 0.9096】Word の書式を当てる所 (スタイルの継承・直接の書式・セクション)
mod doc_eq;   // 【追加 0.9098】Word の欄の命令 (EQ のルビ・囲い文字、PAGE)
mod rtf;   // 【追加 0.9099】RTF の読み
mod xml;   // 【追加 0.9100】XML の読み手 (UTF-16)
mod xmlss;   // 【追加 0.9100】Excel の XML スプレッドシート 2003
mod wordml;   // 【追加 0.9101】Word 2003 の XML 文書を docx の部品に
mod ods;   // 【追加 0.9102】OpenDocument の表計算 (ods・fods)

pub(crate) static mut RESULT: Vec<u8> = Vec::new();   // 計算の結果を JS に渡す置き場。result_ptr・result_len で読み、result_clear で放す (呼ぶのは 1 つずつなので 1 つで足りる)
pub(crate) static mut CONSUMED: usize = 0;   // 展開で使った入力のバイト数 (inflate_raw などが置き、consumed() で読む)

pub(crate) fn set_result(v: Vec<u8>) { unsafe { RESULT = v; } }   // 結果を置き場に入れる (前の結果は放す)
/// 【追加 0.6991】f64 の結果の置き場。JS は写さずに f64_ptr・f64_len から Float64Array で読む (RESULT は u8 で 8 バイトの区切りに並ばない)。
/// 続けて呼ぶ間は器を使い回し、終わったら f64_free で放す
pub(crate) static mut OUT_F64: Vec<f64> = Vec::new();
#[no_mangle]
pub unsafe extern "C" fn f64_ptr() -> *const f64 { (*std::ptr::addr_of!(OUT_F64)).as_ptr() }
#[no_mangle]
pub unsafe extern "C" fn f64_len() -> usize { (*std::ptr::addr_of!(OUT_F64)).len() }
#[no_mangle]
pub unsafe extern "C" fn f64_free() { OUT_F64 = Vec::new(); }

/// n バイトの受け皿 (JS が書き込む)
#[no_mangle]
pub extern "C" fn alloc(n: usize) -> *mut u8 {
    let mut v: Vec<u8> = Vec::with_capacity(n.max(1));
    let p = v.as_mut_ptr();
    std::mem::forget(v);
    p
}
/// 【追加 0.1596】8 バイト境界の受け皿 (f32・f64・u32 の並びを置く)。free8 で放す
#[no_mangle]
pub extern "C" fn alloc8(n: usize) -> *mut u8 {
    let mut v: Vec<u64> = Vec::with_capacity(n.div_ceil(8).max(1));
    let p = v.as_mut_ptr() as *mut u8;
    std::mem::forget(v);
    p
}
#[no_mangle]
pub unsafe extern "C" fn free8(p: *mut u8, n: usize) { drop(Vec::from_raw_parts(p as *mut u64, 0, n.div_ceil(8).max(1))); }   // alloc8 でもらった受け皿を放す (n は alloc8 に渡したのと同じバイト数)
/// alloc でもらった受け皿を放す
#[no_mangle]
pub unsafe extern "C" fn free(p: *mut u8, n: usize) { drop(Vec::from_raw_parts(p, 0, n.max(1))); }

#[no_mangle]
pub extern "C" fn result_ptr() -> *const u8 { unsafe { (*std::ptr::addr_of!(RESULT)).as_ptr() } }   // 結果の先頭の位置
#[no_mangle]
pub extern "C" fn result_len() -> usize { unsafe { (*std::ptr::addr_of!(RESULT)).len() } }   // 結果のバイト数
#[no_mangle]
pub extern "C" fn result_clear() { unsafe { RESULT = Vec::new(); } }   // 結果を放す (JS が写し終えたら呼ぶ)
#[no_mangle]
pub extern "C" fn consumed() -> usize { unsafe { CONSUMED } }   // 展開で使った入力のバイト数を返す

pub(crate) unsafe fn bytes<'a>(p: *const u8, n: usize) -> &'a [u8] { if n == 0 { &[] } else { std::slice::from_raw_parts(p, n) } }   // JS から渡された位置と長さを Rust の切れ端にする (長さ 0 は位置が何でも空)
