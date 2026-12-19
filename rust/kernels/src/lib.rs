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
mod sxf_sfc;   // 【追加 0.9691】SFC の第 2 段 (形の図形の引数の数を読む)
mod jww;   // 【追加 0.6961】Jw_cad の JWW・JWS のバイトをなめる所 (読んだ値のテープ)
mod argon2;   // 【追加 0.7551】Argon2id (合言葉つきの OpenDocument の鍵)
mod epub;   // 【追加 0.9031】EPUB の XML の読み (目録・目次の木と本文で探す文字)
mod jtd;   // 【追加 0.9371】一太郎の読み取りのうち、バイトをなめる所
mod cfb;   // 【追加 0.9371】複合文書のセクタの鎖
mod demux;   // 【追加 0.9381】MPEG のプログラムストリーム・MPEG-TS を映像と音に分ける (DVD の .vob など)、AC-3・ADTS の区切り、DVD の LPCM
mod avi;   // 【追加 0.9381】AVI の見出し (hdrl) とチャンクの位置の並び (idx1・movi)
mod disc;   // 【追加 0.9381】CD・DVD・BD のイメージ (ISO 9660・UDF) の目次のバイトをなめる所
mod landxml;   // 【追加 0.9391】大きな LandXML の面 (Pnts・Faces) の点・三角形を読む
mod zip_inflate;   // 【追加 0.9401】ZIP の Deflate の展開 (libdeflate と同じ作りの速い展開)
mod geo_photo;   // 【追加 0.9411】写真地図の重ねの GeoTIFF の座標のタグとワールドファイル
mod plane;   // 【追加 0.9411】平面直角座標と緯度経度の変換 (三角関数は JS の Math を import)
mod dgn;   // 【追加 0.9421】DGN V7・V8 の読み取りのうちバイトをなめる所 (手順の並びを返す)
mod shp;   // 【追加 0.9431】ESRI Shapefile の図形 (.shp)・索引 (.shx) の読み取り
mod dbf;   // 【追加 0.9431】dBASE の表 (.dbf) のヘッダー・行の値・メモ
mod ifc;   // 【追加 0.9441】IFC (STEP の文字) の流し読み (文に切り、番号・種類・残す行を JS に渡す)
mod w2d;   // 【追加 0.9451】DWF の W2D の読み取り (dwf-w2d.ts の decodeW2d)
mod pdf_facts;   // 【追加 0.9461】PDF の簡易な確かめの文字探し
mod exif;   // 【追加 0.9471】写真の Exif の読み (属性の欄・信憑性・簡易整合確認・JPEG の予備の向き)
mod acis;   // 【追加 0.9481】DWG・DXF の ACIS (3D のソリッドの形) の読みと上から見た辺
mod proxy_gfx;   // 【追加 0.9481】DWG・DXF の代理図形 (proxy entity graphics)
mod grid;   // 【追加 0.9701】グリッドデータの数の読み・段彩・3D の網
mod shp_view;   // 【追加 0.9721】Shapefile の本体の側の座標系の定義 (.prj)・文字コードの決め方・地物の選び方
mod dwg_r12;   // 【追加 0.9731】R12 以前の DWG (AutoCAD 1.x〜R11/R12) の読み取り
mod cad_thumb;   // 【追加 0.9801】DWG・DXF の埋め込み縮小画像の取り出しと一覧に置く RGBA
mod zip_toc;   // 【追加 0.9802】ZIP 書庫の目次 (終端レコード・ZIP64・中央ディレクトリ・頭からたどる)
mod archive_toc;   // 【追加 0.9803】LZH・tar・gz の目次 (LZH の頭・tar の見出し・pax の path・gzip の名前とメンバーの展開)
mod tiff_pdf;   // 【追加 0.9804】TIFF を圧縮したままのデータで PDF に包む所と RGBA を BMP にする所
mod mpeg_kind;   // 【追加 0.9805】MPEG の映像の種類・MPEG-TS の区切りと番組の表・頭が切れたプログラムストリームの見分け
mod dwf_image;   // 【追加 0.9807】DWF の W2D の画像の記録を PNG・TIFF にする所
mod jxl_jxr;   // 【追加 0.9808】JPEG XL・JPEG XR の先頭の欄と JPEG XR の画素を RGBA にする所
mod mime;   // 【追加 0.9809】MIME (メール・MHT) の読み取り (見出し・引数・multipart・base64・quoted-printable・format=flowed)
mod audio_tags;   // 【追加 0.9810】音声ファイルの方式と中の情報 (WAV・MP3・FLAC)
mod jwk;   // 【追加 0.9811】DOS 版 Jw_cad の図形 (JWK) の見出しと記録
mod csv;   // 【追加 0.9814】CSV・TSV を表にする所 (区切り・引用・セルの見分け・列の幅)
mod svgz;   // 【追加 0.9815】SVG・SVGZ の文字を見る所 (SVG らしいか・長い値を空にした下見の文字)
mod text_encoding;   // 【追加 0.9812】文字コードの見分け (BOM・XML と HTML の宣言・推し量り・短い文字列)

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
/// 【追加 0.9431】文の結果の置き場 (UTF-16)。知らせ・値の文字を Rust で作って JS に渡す (JS は text_ptr・text_len から kernelsText で読む)。
/// 呼ぶたびに空にするのは呼ぶ側 (text_clear)。text_push は足した所の (位置, 長さ) を返す
pub(crate) static mut OUT_TEXT: Vec<u16> = Vec::new();
pub(crate) fn text_clear() { unsafe { OUT_TEXT = Vec::new(); } }
pub(crate) fn text_push(s: &str) -> (f64, f64) {
    unsafe {
        let t = &mut *std::ptr::addr_of_mut!(OUT_TEXT);
        let at = t.len();
        t.extend(s.encode_utf16());
        (at as f64, (t.len() - at) as f64)
    }
}
/// 【追加 0.9721】UTF-16 の単位のまま足す (JS の文字列から切り出した所をそのまま返すとき)
pub(crate) fn text_push_u16(u: &[u16]) -> (f64, f64) {
    unsafe {
        let t = &mut *std::ptr::addr_of_mut!(OUT_TEXT);
        let at = t.len();
        t.extend_from_slice(u);
        (at as f64, (t.len() - at) as f64)
    }
}
/// 【追加 0.9431】1 バイト 1 文字 (JS の String.fromCharCode と同じ) で足す
pub(crate) fn text_push_latin1(b: &[u8]) -> (f64, f64) {
    unsafe {
        let t = &mut *std::ptr::addr_of_mut!(OUT_TEXT);
        let at = t.len();
        t.extend(b.iter().map(|&c| c as u16));
        (at as f64, (t.len() - at) as f64)
    }
}
#[no_mangle]
pub unsafe extern "C" fn text_ptr() -> *const u16 { (*std::ptr::addr_of!(OUT_TEXT)).as_ptr() }
#[no_mangle]
pub unsafe extern "C" fn text_len() -> usize { (*std::ptr::addr_of!(OUT_TEXT)).len() }
#[no_mangle]
pub unsafe extern "C" fn text_free() { OUT_TEXT = Vec::new(); }
/// 【追加 0.9431】整数を 3 桁ごとに「,」で区切る (JS の toLocaleString('ja-JP') と同じ)
pub(crate) fn group3(n: u64) -> String {
    let s = n.to_string();
    let mut out = String::new();
    for (i, c) in s.chars().enumerate() {
        if i > 0 && (s.len() - i) % 3 == 0 { out.push(','); }
        out.push(c);
    }
    out
}
/// 【追加 0.9431】i32 の結果の置き場 (dBASE の行の値の種類と位置)。JS は写さずに i32_ptr・i32_len から Int32Array で読む
pub(crate) static mut OUT_I32: Vec<i32> = Vec::new();
#[no_mangle]
pub unsafe extern "C" fn i32_ptr() -> *const i32 { (*std::ptr::addr_of!(OUT_I32)).as_ptr() }
#[no_mangle]
pub unsafe extern "C" fn i32_len() -> usize { (*std::ptr::addr_of!(OUT_I32)).len() }
#[no_mangle]
pub unsafe extern "C" fn i32_free() { OUT_I32 = Vec::new(); }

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
