// 【追加 0.11946】ファイルの中身から形式を見分ける所 (0.11945 までは TypeScript。控えは tests/unit/ref/small-11946/)。
//   ・sniff_format  形式の判定 (src/app/delivery/format-id.ts の sniff・stepKind・zipFirst)
//   ・sniff_native  ブラウザに任せられるかを確かめる画像の形式 (src/app/formats/image/native-img.ts の sniffNativeFmt)
//   ・sniff_image   Office 文書の中の画像の種類 (src/office-core/common/prelude.ts の sniffImage)
// 名前・規格の文言と、拡張子の表は JS (format-id.ts の KINDS) に 1 つだけ置く
use crate::base::jsutil::{js_ws, latin1};
use crate::{bytes, set_result};

fn has(b: &[u8], at: usize, s: &[u8]) -> bool { b.get(at..at + s.len()) == Some(s) }   // 位置 at に並び s があるか
fn le16(b: &[u8], o: usize) -> usize { b[o] as usize | (b[o + 1] as usize) << 8 }   // 位置 o の 16 ビットの数 (下位が先)
fn le32(b: &[u8], o: usize) -> u32 { u32::from_le_bytes([b[o], b[o + 1], b[o + 2], b[o + 3]]) }   // 位置 o の 32 ビットの数 (下位が先)
fn clip(b: &[u8], from: usize, n: usize) -> &[u8] { let e = b.len().min(from.saturating_add(n)); if from >= e { &[] } else { &b[from..e] } }   // from から最大 n バイト (範囲の外は切る)

/// ZIP の最初の項目 (先頭のローカルヘッダー) の名前と、無圧縮ならその中身の先頭
fn zip_first(b: &[u8]) -> Option<(&[u8], &[u8])> {
    if b.len() < 30 || !has(b, 0, b"PK\x03\x04") { return None; }
    let n = le16(b, 26);
    Some((clip(b, 30, n), if le16(b, 8) == 0 { clip(b, 30 + n + le16(b, 28), le32(b, 18).min(128) as usize) } else { &[] }))
}
/// FILE_SCHEMA (( '…' の中の字 (大文字に)
fn step_schema(s: &[char]) -> String {
    let key: Vec<char> = "FILE_SCHEMA".chars().collect();
    let ws = |mut i: usize| { while i < s.len() && js_ws(s[i]) { i += 1; } i };
    for i in 0..s.len().saturating_sub(key.len()) {
        if !(0..key.len()).all(|k| s[i + k].eq_ignore_ascii_case(&key[k])) { continue; }
        let mut j = i + key.len();
        let mut ok = true;
        for c in ['(', '(', '\''] { j = ws(j); if s.get(j) == Some(&c) { j += 1; } else { ok = false; break; } }
        if !ok { continue; }
        j = ws(j);
        if let Some(e) = s[j..].iter().position(|&c| c == '\'') { return s[j..j + e].iter().collect::<String>().to_uppercase(); }
    }
    String::new()
}
/// ISO-10303-21 で始まるものを見出しで分ける。IFC は FILE_SCHEMA が IFC…、SXF は ASSOCIATIVE_DRAUGHTING で、FILE_DESCRIPTION の feature_mode が SFC・
/// AP202_mode が P21。拡張子が sfc・p21 ならその形式。見出しから分からないときは、sxf は SFC、ifc は IFC、ほかは STEP とする
fn step_kind(b: &[u8], ext: &str) -> &'static str {
    let h = latin1(clip(b, 0, 8192));
    let sc = step_schema(&h.chars().collect::<Vec<_>>());
    if sc.starts_with("IFC") { return "ifc"; }
    if sc.is_empty() || sc.starts_with("ASSOCIATIVE_DRAUGHTING") {
        if ext == "sfc" { return "sfc"; }
        if ext == "p21" { return "p21"; }
        let l = h.to_ascii_lowercase();
        if l.contains("feature_mode") { return "sfc"; }
        if l.contains("ap202_mode") { return "p21"; }
        if ext == "sxf" { return "sfc"; }
        if sc.is_empty() && ext == "ifc" { return "ifc"; }
        if !sc.is_empty() { return "p21"; }
    }
    "step"
}
fn pdf(b: &[u8], at: usize) -> String {   // PDF の見出しの版から判定キーと名前を作る (版が読めなければ pdf-old)
    let (ma, mi) = (b.get(at + 5).copied().unwrap_or(0), b.get(at + 7).copied().unwrap_or(0));
    if has(b, at, b"%PDF-") && ma.is_ascii_digit() && b.get(at + 6) == Some(&b'.') && mi.is_ascii_digit() {
        let key = if ma >= b'2' { "pdf-2.0" } else if mi >= b'7' { "pdf-1.7" } else { "pdf-old" };
        format!("{key}\nPDF {}.{}", ma as char, mi as char)
    } else { "pdf-old\nPDF".into() }
}

/// 中身の先頭 b と拡張子 (小文字) から、「判定キー」か「判定キー\n名前」を返す。決められなければ空。
/// names: ZIP の目次の項目の名前 (\0 区切り。無ければ最初の項目だけで決める)。exts: 拡張子がその形式の表にあるか (1 docx・2 xlsx・4 pptx・8 vsdx・16 旧形式の Office)。
/// 拡張子が xml のとき、stage 0 は Office のフラット XML を見る所で "?" を返す (JS が見て、違えば stage 1 で続きを呼ぶ)
fn format_of(b: &[u8], ext: &str, names: Option<&[&str]>, exts: u32, stage: i32) -> String {
    let at = |i: usize| b.get(i).copied().unwrap_or(0);
    let k = |s: &str| s.to_string();
    let n = b.len();
    if stage == 0 {
        if has(b, 0, b"%PDF-") { return pdf(b, 0); }
        if n >= 4 && b[0] == 0x60 && (b[2] == 0x82 || (b[1] == 0x81 && b[3] == 0x82)) { return format!("xdw\n{}", if ext == "xbd" { "DocuWorks バインダー" } else { "DocuWorks 文書" }); }
        if has(b, 0, &[0xFF, 0xD8, 0xFF]) { return k("jpeg"); }
        if has(b, 0, b"AT&TFORM") && (has(b, 12, b"DJVU") || has(b, 12, b"DJVM") || has(b, 12, b"PM44") || has(b, 12, b"BM44")) { return k("djvu"); }   // 【追加 0.12341】
        if has(b, 0, b"\x89PNG\r\n\x1a\n") { return k("png"); }
        if has(b, 0, b"GIF87a") || has(b, 0, b"GIF89a") { return k("gif"); }
        if has(b, 0, &crate::image::jbig2::FILE_ID) { return k("jbig2"); }   // 【追加 0.12361】
        if matches!(ext, "jbg" | "jbig" | "bie") && crate::image::jbig1::bih(b).is_some() { return k("jbig"); }   // 【追加 0.12361】JBIG は先頭に印が無いので、拡張子も見る
        if has(b, 0, b"II*\0") || has(b, 0, b"MM\0*") { return k("tiff"); }
        if has(b, 4, b"jP  \r\n\x87\n") || has(b, 0, &[0xFF, 0x4F, 0xFF, 0x51]) { return k("jp2"); }
        if has(b, 0, b"RIFF") && has(b, 8, b"WEBP") { return k("webp"); }
        if has(b, 0, b"RIFF") && has(b, 8, b"WAVE") { return k("wav"); }
        // BMP は「BM」の 2 字だけでなく、予約の 4 バイトが 0 で、情報ヘッダーの長さが決まりの値のときだけ
        if has(b, 0, b"BM") && n >= 18 && le32(b, 6) == 0 && matches!(le32(b, 14), 12 | 16 | 40 | 52 | 56 | 64 | 108 | 124) { return k("bmp"); }
        // 【追加 0.12401】EMF (1 つ目の記録が見出しで、40 バイト目に「 EMF」)・WMF (置ける頭の印、または頭の 3 つの欄が決まりの値)
        if has(b, 0, &[1, 0, 0, 0]) && has(b, 40, b" EMF") { return k("emf"); }
        if has(b, 0, &[0xD7, 0xCD, 0xC6, 0x9A]) || (has(b, 0, &[1, 0, 9, 0, 0, 3]) && has(b, 16, &[0, 0])) { return k("wmf"); }
        // ID3 は版 (2〜4)・改訂 (FF でない)・長さの 4 バイト (どれも 0x80 未満) まで見る
        let id3 = has(b, 0, b"ID3") && n >= 10 && (2..=4).contains(&b[3]) && b[4] != 0xFF && b[6..10].iter().all(|&c| c < 0x80);
        if id3 || (at(0) == 0xFF && at(1) & 0xE0 == 0xE0 && ext == "mp3") { return k("mp3"); }
        if has(b, 4, b"ftyp") {
            let brand = latin1(clip(b, 8, 4));
            if ["heic", "heix", "hevc", "mif1", "msf1", "avif", "avis"].contains(&&brand[..]) { return String::new(); }   // HEIF・AVIF は一覧の区分に無い
            return format!("mp4\nMPEG-4 系 ({})", crate::base::jsutil::js_trim(&brand));
        }
        let mpeg = || if unsafe { crate::media::demux::mpeg_video_kind(b.as_ptr(), n) } == 1 { "MPEG-1" } else { "MPEG-2" };
        if has(b, 0, &[0, 0, 1, 0xBA]) { return format!("mpeg2\n{} (プログラムストリーム)", mpeg()); }
        if n >= 12 && has(b, 0, &[0, 0, 1, 0xB3]) { return format!("mpeg2\n{} (映像だけ)", mpeg()); }
        if n > 752 && [0, 188, 376, 564, 752].iter().all(|&o| b[o] == 0x47) { return k("mpeg2\nMPEG-2 (トランスポートストリーム)"); }
        if ext == "xml" { return k("?"); }
    }
    if has(b, 0, &[0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1]) { return k(if matches!(ext, "jtd" | "jtt" | "jfw" | "jvw") { "jtd" } else if matches!(ext, "jhd" | "jhdc" | "jhtc") { "jhd" } else if matches!(ext, "jsd" | "jst") { "jsd" } else if exts & 16 != 0 { "ole-office" } else { "ole" }); }
    if has(b, 0, b"DOC\0") && has(b, 128, b"JXW.JEX") { return k("taro-old"); }   // 一太郎 Ver.4〜6
    if has(b, 0, b"DOC\0") && has(b, 128, b"HANA.JEX") { return k("hanako-old"); }   // 花子 8 までの図面
    if crate::sanshiro::jac::kind(b) != 0 { return k("jac"); }   // 【追加 0.11992】古い三四郎
    if crate::office::excel::lotus::release(b) != 0 { return k("lotus"); }
    if has(b, 0, b"ISO-10303-21") { return k(step_kind(b, ext)); }
    if n >= 100 && has(b, 0, &[0, 0, 0x27, 0x0A]) && le32(b, 28) == 1000 { return k(if ext == "shx" { "shp\nESRI Shapefile (索引 .shx)" } else { "shp" }); }
    if n >= 20 && le32(b, 0) == 0x100 && (has(b, 4, b"Standard Jet DB") || has(b, 4, b"Standard ACE DB")) { return k("mdb"); }
    if has(b, 60, b"BOOKMOBI") || has(b, 60, b"TEXtREAd") { return k("mobi"); }   // 【追加 0.12391】Mobipocket・Kindle の本
    if has(b, 0, b"DynaCAD") && at(7).is_ascii_digit() { return k("dcz"); }
    if has(b, 0, b"PK\x03\x04") {
        let first = zip_first(b);
        if let Some((b"mimetype", body)) = first {
            for (m, key) in [("application/vnd.oasis.opendocument.text", "odt"), ("application/vnd.oasis.opendocument.spreadsheet", "ods"), ("application/vnd.oasis.opendocument.presentation", "odp"), ("application/epub+zip", "epub")] {
                if body.starts_with(m.as_bytes()) { return k(key); }
            }
        }
        // 項目の名前そのもので見る (名前が word/・xl/・ppt/・visio/ で始まる項目があるか)
        let one = first.map(|f| latin1(f.0));
        let one: Vec<&str> = one.iter().map(|s| &s[..]).collect();
        let all = match names { Some(v) if !v.is_empty() => v, _ => &one[..] };
        if all.contains(&"[Content_Types].xml") {
            let found: Vec<(u32, &str)> = [(1, "docx", "word/"), (2, "xlsx", "xl/"), (4, "pptx", "ppt/"), (8, "vsdx", "visio/")].iter().filter(|x| all.iter().any(|n| n.starts_with(x.2))).map(|x| (x.0, x.1)).collect();
            // 2 つ以上あるとき (ふつうは無い) は、拡張子に合う方
            if let Some(x) = found.iter().find(|x| exts & x.0 != 0).or(found.first()) { return k(x.1); }
        }
        return k("zip");
    }
    // 前に余分なバイトのある PDF (先頭 1024 バイトの中に %PDF-) は、拡張子が pdf のときだけ PDF とする
    if ext == "pdf" && let Some(p) = clip(b, 0, 1024).windows(5).position(|w| w == b"%PDF-") && p > 0 { return pdf(b, p); }
    String::new()
}
/// ext・names は UTF-8 (names の長さが -1 なら目次なし)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sniff_format(p: *const u8, n: usize, ep: *const u8, en: usize, np: *const u8, nn: i32, exts: u32, stage: i32) { unsafe {
    let ext = String::from_utf8_lossy(bytes(ep, en));
    let all = if nn >= 0 { String::from_utf8_lossy(bytes(np, nn as usize)) } else { "".into() };
    let v: Vec<&str> = all.split('\0').collect();
    set_result(format_of(bytes(p, n), &ext, if nn >= 0 { Some(&v) } else { None }, exts, stage).into_bytes());
}}

const HEIC: [&[u8; 4]; 13] = [b"heic", b"heix", b"hevc", b"hevx", b"heim", b"heis", b"hevm", b"hevs", b"mif1", b"msf1", b"mif2", b"avci", b"avcs"];
/// 0 = 対象外、1 JPEG XL・2 HEIC・3 AVIF・4 TIFF・5 JPEG XR・6 JPEG 2000 (native-img.ts の NATIVE_FMTS の順 + 1)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sniff_native(p: *const u8, n: usize) -> i32 { unsafe {
    let b = bytes(p, n);
    if n < 4 { return 0; }
    if has(b, 0, &[0xFF, 0x0A]) { return 1; }
    if n >= 12 && has(b, 0, &[0, 0, 0, 0x0C]) { if has(b, 4, b"JXL ") { return 1; } if has(b, 4, b"jP  ") { return 6; } }
    if has(b, 0, &[0xFF, 0x4F, 0xFF, 0x51]) { return 6; }
    if has(b, 0, &[0x49, 0x49, 0xBC]) && b[3] <= 1 { return 5; }
    if (has(b, 0, b"II") && matches!(b[2], 0x2A | 0x2B) && b[3] == 0) || (has(b, 0, b"MM\0") && matches!(b[3], 0x2A | 0x2B)) { return 4; }
    if n >= 12 && has(b, 4, b"ftyp") {
        // 主の銘柄と、続く互換の銘柄を見る (mif1 は AVIF のこともあるので、avif・avis があれば AVIF)
        let size = u32::from_be_bytes([b[0], b[1], b[2], b[3]]) as usize;
        let end = n.min(size.max(16));
        let mut v: Vec<&[u8]> = vec![&b[8..12]];
        let mut q = 16;
        while q + 4 <= end { v.push(&b[q..q + 4]); q += 4; }
        if v.iter().any(|x| *x == b"avif" || *x == b"avis") { return 3; }
        if v.iter().any(|x| HEIC.iter().any(|h| *x == &h[..])) { return 2; }
    }
    0
}}
/// 0 = 分からない、1 png・2 jpeg・3 gif・4 bmp・5 webp・6 tiff・7 emf・8 wmf・9 svg
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sniff_image(p: *const u8, n: usize) -> i32 { unsafe {
    let b = bytes(p, n);
    if n < 8 { return 0; }
    if has(b, 0, b"\x89PNG") { return 1; }
    if has(b, 0, &[0xFF, 0xD8]) { return 2; }
    if has(b, 0, b"GIF") { return 3; }
    if has(b, 0, b"BM") { return 4; }
    if has(b, 0, b"RIFF") && n > 12 && has(b, 8, b"WEBP") { return 5; }
    if has(b, 0, b"II*") || (has(b, 0, b"MM") && b[3] == 0x2A) { return 6; }
    if has(b, 0, &[1, 0, 0, 0]) && n > 44 && has(b, 40, b" EMF") { return 7; }
    if has(b, 0, &[0xD7, 0xCD, 0xC6, 0x9A]) || (matches!(b[0], 1 | 2) && has(b, 1, &[0, 9, 0])) { return 8; }
    let h: Vec<char> = String::from_utf8_lossy(clip(b, 0, 512)).chars().collect();
    if h.windows(5).any(|w| w[0] == '<' && w[1].eq_ignore_ascii_case(&'s') && w[2].eq_ignore_ascii_case(&'v') && w[3].eq_ignore_ascii_case(&'g') && (w[4] == '>' || js_ws(w[4]))) { return 9; }
    0
}}
