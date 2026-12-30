// =================================================================================================
// 【追加 0.9891】一太郎の埋め込みの画像と図のバイトを読む所 (作者の方針 2026-12-18「WebAssembly で処理できない処理を除き、なるべく
//   Rust/WebAssembly で。直すときに TypeScript と Rust の両方を触らずに済むように」)。0.9861 までは src/office-core/jtd/entry.ts の
//   embeddedJpeg・embeddedImage・embeddedDib・snapshot32・gciSvg と linkAnchors のバイトを読む所 (TypeScript)。読み方・結果は前と同じ。
//   前の TypeScript は tests/unit/ref/jtd-ts.ts に凍結し、tests/unit/wasm-kernels-9891.test.ts が同じ結果かを比べる。呼ぶ所は
//   src/office-core/jtd-kernels.ts (jtdPic・jtdGci。【変更 0.10731】jtdLinks は jtd_read.rs の jtd_link_match に替えた)。
//   jtd_pic (kind 1 JPEG・2 画像 (JPEG・PNG・GIF・EMF の位置)・3 DIB を BMP に・4 JSSnapShot32 の画像と文字)、jtd_gci (JSSnapShot32 の線・
//   図形・文字を SVG に)、links (/EmbeddingInfo と /Frame から埋め込みと枠の組。【変更 0.10731】jtd_read.rs が使う)。返り値: 0 = 前の null、1 = 値あり、2 = 前の TypeScript で
//   例外 (DataView の範囲の外の読み) になった入力。
//   文字は UTF-16 の単位のまま扱い (JS の String.fromCharCode と同じ。片方だけのサロゲートも残す)、JSON の \uXXXX で JS に渡す。
//   数の文字は jsutil.rs の String(数)・toFixed。三角関数は JS の Math を呼ぶ
// =================================================================================================
use crate::base::jsutil::{js_num_push, js_to_fixed};

#[link(wasm_import_module = "env")]
unsafe extern "C" {
    fn js_atan2(y: f64, x: f64) -> f64;   // JS の Math.atan2 を呼ぶ (wasm の外の部品)
    fn js_sin(x: f64) -> f64;   // JS の Math.sin を呼ぶ (wasm の外の部品)
    fn js_cos(x: f64) -> f64;   // JS の Math.cos を呼ぶ (wasm の外の部品)
}

/// 前の TypeScript で例外 (DataView の範囲の外の読み) になった所
pub(crate) struct Throw;
pub(crate) type R<T> = Result<T, Throw>;   // 読みの結果 (だめなら誤り Throw)

fn le16(b: &[u8], p: usize) -> u32 { u16::from_le_bytes([b[p], b[p + 1]]) as u32 }   // 位置 p の 16 ビット (リトルエンディアン)
fn le32(b: &[u8], p: usize) -> u32 { u32::from_le_bytes([b[p], b[p + 1], b[p + 2], b[p + 3]]) }   // 位置 p の 32 ビット (リトルエンディアン)
fn be16(b: &[u8], p: usize) -> u32 { u16::from_be_bytes([b[p], b[p + 1]]) as u32 }   // 位置 p の 16 ビット (ビッグエンディアン)
fn be32(b: &[u8], p: usize) -> u32 { u32::from_be_bytes([b[p], b[p + 1], b[p + 2], b[p + 3]]) }   // 位置 p の 32 ビットの数 (上位が先)
/// DataView の読み (範囲の外は例外)
struct V<'a>(&'a [u8]);
impl V<'_> {
    fn ok(&self, p: u64, n: u64) -> R<usize> { if p + n > self.0.len() as u64 { Err(Throw) } else { Ok(p as usize) } }   // 位置 p から n バイト読めるか確かめる (範囲外は失敗)
    fn u16(&self, p: u64) -> R<u32> { let o = self.ok(p, 2)?; Ok(le16(self.0, o)) }   // 位置 p の符号なし 16 ビット
    fn u32(&self, p: u64) -> R<u32> { let o = self.ok(p, 4)?; Ok(le32(self.0, o)) }   // 位置 p の符号なし 32 ビット
    fn i32(&self, p: u64) -> R<i64> { Ok(self.u32(p)? as i32 as i64) }   // 位置 p の符号つき 32 ビット
}
fn matchs(b: &[u8], p: usize, s: &[u8]) -> bool { p + s.len() <= b.len() && &b[p..p + s.len()] == s }   // 位置 p に並び s があるか
/// JS の Math.max (どちらかが NaN なら NaN)
fn jmax(a: f64, b: f64) -> f64 { if a.is_nan() || b.is_nan() { f64::NAN } else { a.max(b) } }
/// JS の空白 (trim が落とす字。UTF-16 の単位で)
fn ws(c: u16) -> bool { matches!(c, 9..=13 | 0x20 | 0xa0 | 0x1680 | 0x2000..=0x200a | 0x2028 | 0x2029 | 0x202f | 0x205f | 0x3000 | 0xfeff) }
fn has_text(s: &[u16]) -> bool { s.iter().any(|&c| !ws(c)) }   // 空白でない字があるか
/// [...s].length (サロゲートの組は 1 字)
fn code_points(s: &[u16]) -> usize {
    let mut n = 0;
    let mut i = 0;
    while i < s.len() { if (0xd800..0xdc00).contains(&s[i]) && i + 1 < s.len() && (0xdc00..0xe000).contains(&s[i + 1]) { i += 2; } else { i += 1; } n += 1; }
    n
}

/// UTF-16 の単位の文字 (SVG・JSON を組む所)
#[derive(Default)]
struct U(Vec<u16>);
impl U {
    fn s(&mut self, t: &str) { self.0.extend(t.encode_utf16()); }   // 文字列を UTF-16 で足す
    fn n(&mut self, x: f64) { let mut t = String::new(); js_num_push(&mut t, x); self.s(&t); }   // 数を JS と同じ書き方で足す
    fn fx(&mut self, x: f64) { let t = js_to_fixed(x, 2); self.s(&t); }   // 数を小数 2 桁で足す
    /// 文書の文字を SVG の文字として (& < > " ' を書き換える)
    fn esc(&mut self, t: &[u16]) {
        for &c in t {
            match c { 0x26 => self.s("&amp;"), 0x3c => self.s("&lt;"), 0x3e => self.s("&gt;"), 0x22 => self.s("&quot;"), 0x27 => self.s("&#39;"), _ => self.0.push(c) }
        }
    }
}
/// JSON の文字列 (UTF-8。片方だけのサロゲートと制御文字は \uXXXX)
pub(crate) fn json_u16(o: &mut Vec<u8>, s: &[u16]) {
    o.push(b'"');
    let mut i = 0;
    while i < s.len() {
        let c = s[i];
        if (0xd800..0xdc00).contains(&c) && i + 1 < s.len() && (0xdc00..0xe000).contains(&s[i + 1]) {
            let ch = char::from_u32(0x10000 + (((c as u32) - 0xd800) << 10) + (s[i + 1] as u32 - 0xdc00)).unwrap();
            let mut t = [0u8; 4];
            o.extend_from_slice(ch.encode_utf8(&mut t).as_bytes());
            i += 2;
            continue;
        }
        match c {
            0x22 => o.extend_from_slice(b"\\\""),
            0x5c => o.extend_from_slice(b"\\\\"),
            0..=0x1f | 0xd800..=0xdfff => { let _ = std::io::Write::write_fmt(o, format_args!("\\u{c:04x}")); }
            _ => { let mut t = [0u8; 4]; o.extend_from_slice(char::from_u32(c as u32).unwrap().encode_utf8(&mut t).as_bytes()); }
        }
        i += 1;
    }
    o.push(b'"');
}
fn json_num(o: &mut Vec<u8>, x: f64) { let mut t = String::new(); js_num_push(&mut t, x); o.extend_from_slice(t.as_bytes()); }   // 数を JS と同じ書き方でバイト列に足す

// ---- 埋め込みの画像 (office-core/jtd/entry.ts の pictureStart・embeddedJpeg・embeddedImage・embeddedDib) ----
/// 画像の中身の始まりの候補。合わなければ空
fn picture_starts(b: &[u8]) -> Vec<usize> {
    // 【変更 0.12471】先頭のバイトは 4〜10 (0.12421 までは 9 まで。10 で始まる GIF が見本に 1 個)
    if b.len() < 42 || b[0] < 4 || b[0] > 10 || b[1] != 0 || b[2] != 1 || b[3] != 0 { return Vec::new(); }
    let a = 17 + b[16] as usize;
    let n = if b.len() >= a + 6 { le32(b, a + 2) } else { 0 };
    // 【変更 0.12381】0.12301 までは a + 25 + 24n (n = a + 2 の値) だけを見ていて、n が 2 の JPEG・PNG・GIF (見本の 855 個) を読めなかった。
    // 長さの欄は a + 21・a + 25・a + 69 のどれかにあり、画像はその直後から始まる
    let mut out = if n <= 4 { vec![a + 25 + 24 * n as usize] } else { Vec::new() };
    for at in [a + 25, a + 29, a + 73] { if !out.contains(&at) { out.push(at); } }
    out.retain(|&at| at <= b.len());
    out
}
/// JPEG: (幅, 高さ, 始まり, 終わり)
fn embedded_jpeg(b: &[u8], pix: f64) -> Option<(u32, u32, usize, usize)> { picture_starts(b).into_iter().find_map(|at| jpeg_at(b, at, pix)) }
/// start から始まる JPEG。長さは直前の 4 バイト
fn jpeg_at(b: &[u8], start: usize, pix: f64) -> Option<(u32, u32, usize, usize)> {
    let length = le32(b, start - 4) as usize;
    let end = start.saturating_add(length);   // 【修正 0.11931】壊れた長さで 32 ビットの足し算があふれないように (下の n・size も同じ)
    if length < 4 || end > b.len() || b.get(start) != Some(&255) || b.get(start + 1) != Some(&216) { return None; }
    let (mut width, mut height, mut p, mut saw) = (0u32, 0u32, start + 2, false);
    while p + 2 < end {
        if b[p] != 255 { return None; }
        p += 1;
        while p < end && b[p] == 255 { p += 1; }
        let marker = b.get(p).copied();
        p += 1;
        if marker == Some(0xda) {
            if p + 2 > end { return None; }
            let size = b[p] as usize * 256 + b[p + 1] as usize;
            if size < 6 || p + size + 2 > end { return None; }
            saw = true;
            break;
        }
        if matches!(marker, Some(0) | Some(0xd8) | Some(0xd9)) { return None; }
        if matches!(marker, Some(1) | Some(0xd0..=0xd7)) { continue; }
        if p + 2 > end { return None; }
        let size = b[p] as usize * 256 + b[p + 1] as usize;
        if size < 2 || p + size > end { return None; }
        if matches!(marker, Some(0xc0) | Some(0xc1) | Some(0xc2)) {
            if size < 8 { return None; }
            height = b[p + 3] as u32 * 256 + b[p + 4] as u32;
            width = b[p + 5] as u32 * 256 + b[p + 6] as u32;
        }
        p += size;
    }
    if !saw || width == 0 || height == 0 || width as f64 * height as f64 > pix { return None; }
    Some((width, height, start, end))
}
/// 【追加 0.12381】画像のすぐ後ろの記録にある向き: 右回りの角度 (90・180・270) + 上下の裏返しなら 0x10000。
/// 記録が無い・短いときは 0。
/// 角度は画像の終わりから 9 バイト目 (u16)、裏返しは 29 バイト目。PNG は記録が 4 バイト短く、その分だけ前 (PNG は実物が無く推測)。
/// JPEG・GIF の 77 個のうち、PDF のある 70 個で照合した。JPEG の EXIF の向きは足さない (足すと 2 重に回る)
pub(crate) fn turn_of(b: &[u8], kind: u32, end: usize) -> u32 {
    let d = if kind == 2 { 4 } else { 0 };
    if end + 30 - d > b.len() { return 0; }
    let a = le16(b, end + 9 - d);
    if !matches!(a, 90 | 180 | 270) { return 0; }
    a | if b[end + 29 - d] == 1 { 0x10000 } else { 0 }
}
pub(crate) fn embedded_image(b: &[u8], pix: f64) -> Option<(u32, u32, u32, usize, usize)> { picture_starts(b).into_iter().find_map(|at| image_at(b, at, pix)) }   // 画像の種類 (1 JPEG・2 PNG・3 GIF・4 EMF (幅・高さは無く、始まりと長さ)・5 BMP 【追加 0.12381】)
/// start から始まる画像。長さは直前の 4 バイト (0 なら、続く 4 バイトが長さで、画像はその後ろ)
fn image_at(b: &[u8], mut start: usize, pix: f64) -> Option<(u32, u32, u32, usize, usize)> {
    if let Some((w, h, s, e)) = jpeg_at(b, start, pix) { return Some((1, w, h, s, e)); }
    let mut length = le32(b, start - 4) as usize;
    if length == 0 { if start + 4 > b.len() { return None; } length = le32(b, start) as usize; start += 4; }
    let end = start.saturating_add(length);   // 【修正 0.11931】壊れた長さで 32 ビットの足し算があふれないように (下の n・size も同じ)
    if length < 13 || end > b.len() { return None; }
    if length >= 108 && le32(b, start) == 1 && matchs(b, start + 40, b" EMF") { return Some((4, 0, 0, start, length)); }
    let (mut width, mut height): (u32, u32);
    
    let kind = if matchs(b, start, &[137, 80, 78, 71, 13, 10, 26, 10]) {
        width = 0; height = 0;
        let (mut p, mut head, mut pixels, mut ended) = (start + 8, false, false, false);
        while p + 12 <= end {
            let n = be32(b, p) as usize;
            if n > end - (p + 12) { return None; }
            let next = p + 12 + n;
            let crc = unsafe { crate::codec::crc32::crc32_update(0, b[p + 4..p + 8 + n].as_ptr(), 4 + n) };
            if crc != be32(b, p + 8 + n) { return None; }
            if !head {
                if !matchs(b, p + 4, b"IHDR") || n != 13 { return None; }
                width = be32(b, p + 8);
                height = be32(b, p + 12);
                head = true;
            } else if matchs(b, p + 4, b"IHDR") { return None; }
            if matchs(b, p + 4, b"IDAT") { pixels = true; }
            if matchs(b, p + 4, b"IEND") { if n != 0 || next != end { return None; } ended = true; break; }
            p = next;
        }
        if !ended || !pixels { return None; }
        2
    } else if matchs(b, start, b"GIF87a") || matchs(b, start, b"GIF89a") {
        width = le16(b, start + 6);
        height = le16(b, start + 8);
        let mut p = start + 13;
        let (mut frames, mut total, mut ended) = (0u32, 0f64, false);
        if b[start + 10] & 128 != 0 { p += 3 * (1usize << ((b[start + 10] & 7) + 1)); }
        // 拡張・画像の小さな塊の並びを 0 の長さまで飛ばす
        let skip = |p: &mut usize| -> bool { while *p < end { let n = b[*p] as usize; *p += 1; if n == 0 { return true; } if *p + n > end { return false; } *p += n; } false };
        while p < end {
            let tag = b[p];
            p += 1;
            if tag == 0x3b { ended = p == end; break; }
            if tag == 0x21 { if p >= end { return None; } p += 1; if !skip(&mut p) { return None; } }
            else if tag == 0x2c {
                if p + 9 > end { return None; }
                let (w, hh) = (le16(b, p + 4), le16(b, p + 6));
                if w == 0 || hh == 0 || le16(b, p) + w > width || le16(b, p + 2) + hh > height { return None; }
                total += w as f64 * hh as f64;
                if total > pix { return None; }
                let packed = b[p + 8];
                p += 9;
                if packed & 128 != 0 { p += 3 * (1usize << ((packed & 7) + 1)); }
                if p >= end || b[p] < 2 || b[p] > 8 { return None; }
                p += 1;
                if !skip(&mut p) { return None; }
                frames += 1;
            } else { return None; }
        }
        if !ended || frames == 0 { return None; }
        3
    } else if matchs(b, start, b"BM") && length > 54 && le32(b, start + 14) >= 40 && (le32(b, start + 10) as usize) < length {   // 【追加 0.12381】
        width = le32(b, start + 18); height = (le32(b, start + 22) as i32).unsigned_abs();
        if width > i32::MAX as u32 { return None; }
        let (bits, comp) = (le16(b, start + 28) as u64, le32(b, start + 30));
        if comp == 0 && (le32(b, start + 10) as u64).saturating_add((width as u64 * bits).div_ceil(32).saturating_mul(4).saturating_mul(height as u64)) > length as u64 { return None; }
        5
    } else { return None; };
    if width == 0 || height == 0 || width as f64 * height as f64 > pix { return None; }
    Some((kind, width, height, start, end))
}
/// 先頭が「DIB\0」の画像を BMP に: (幅, 高さ, BMP)
pub(crate) fn embedded_dib(b: &[u8], pix: f64) -> Option<(u32, u32, Vec<u8>)> {
    if b.len() < 72 || &b[0..4] != b"DIB\0" { return None; }
    let hs = le32(b, 32);
    let w = le32(b, 36) as i32 as i64;
    let hh = le32(b, 40) as i32 as i64;
    let (planes, bits, comp, used) = (le16(b, 44), le16(b, 46), le32(b, 48), le32(b, 64));
    let h = hh.abs();
    if hs != 40 || planes != 1 || w <= 0 || h == 0 || (w * h) as f64 > pix { return None; }
    if ![1, 4, 8, 16, 24, 32].contains(&bits) || !(comp == 0 || (comp == 3 && (bits == 16 || bits == 32))) { return None; }
    let colors: u64 = if bits <= 8 { if used != 0 && used as u64 <= 1u64 << bits { used as u64 } else { 1u64 << bits } } else { 0 };
    let start = 72 + if comp == 3 { 12 } else { 0 } + colors * 4;
    let end = start + (w as u64 * bits as u64).div_ceil(32) * 4 * h as u64;
    if end > b.len() as u64 { return None; }
    let end = end as usize;
    let mut data = Vec::with_capacity(14 + end - 32);
    data.extend_from_slice(b"BM");
    data.extend_from_slice(&((14 + end - 32) as u32).to_le_bytes());
    data.extend_from_slice(&[0, 0, 0, 0]);
    data.extend_from_slice(&((14 + start - 32) as u32).to_le_bytes());
    data.extend_from_slice(&b[32..end]);
    Some((w as u32, h as u32, data))
}

// ---- JSSnapShot32 (office-core/jtd/entry.ts の snapshot32) ----
/// 書体名 (UTF-16LE、32 字まで、0 で終わる)。/^[^\x00-\x1f<>"]{1,32}$/ に合わなければ None
fn name_at(b: &[u8], at: usize, end: usize) -> Option<Vec<u16>> {
    let mut s = Vec::new();
    for i in 0..32 { if at + i * 2 + 2 > end { break; } let c = le16(b, at + i * 2) as u16; if c == 0 { break; } s.push(c); }
    if !s.is_empty() && s.iter().all(|&c| c >= 0x20 && c != 0x3c && c != 0x3e && c != 0x22) { Some(s) } else { None }
}
pub(crate) struct Snap { pub(crate) images: Vec<(u32, u32, Vec<u8>)>, pub(crate) texts: Vec<(Vec<u16>, Option<Vec<u16>>)> }
pub(crate) fn snapshot32(b: &[u8], pix: f64, max_records: f64) -> Option<Snap> {   // 一太郎の JSSnapShot32 (見出し 128 バイトと GCI の記録の並び) を読んで画像と文字の一覧 Snap にする。見出しの大きさが合わなければ None
    if b.len() < 136 || &b[0..12] != b"JSSnapShot32" || &b[44..48] != b"GCI\0" { return None; }
    let u = |p: usize| le32(b, p) as usize;
    if u(36) != b.len() - 32 || u(60) != b.len() - 128 { return None; }
    let mut images = Vec::new();
    let mut texts: Vec<(Vec<u16>, i64, i64, Option<Vec<u16>>)> = Vec::new();
    let (mut p, mut count) = (128usize, 0f64);
    let mut font: Option<Vec<u16>> = None;
    while p + 8 <= b.len() {
        let size = u(p);
        let ty = u(p + 4);
        count += 1.0;
        if size < 8 || size % 4 != 0 || size > b.len() - p || count > max_records { return None; }
        if ty == 155 && size >= 12 + 28 + 2 { if let Some(n) = name_at(b, p + 40, p + size) { font = Some(n); } }
        else if ty == 148 && size >= 32 && u(p + 28) != 0 {
            let at = p as u64 + 16 + u(p + 28) as u64 + 28;
            if at + 2 <= (p + size) as u64 && let Some(n) = name_at(b, at as usize, p + size) { font = Some(n); }
        }
        if ty == 199 && size >= 92 {
            let q = p + 28;
            let data = u(p + 24) as u64;
            let w = le32(b, q + 16) as i32 as i64;
            let h = le32(b, q + 20) as i32 as i64;
            let (stride, bits, po, px) = (u(q + 24) as u64, u(q + 32) as u64, u(q + 44) as u64, u(q + 48) as u64);
            if w > 0 && h > 0 && (w * h) as f64 <= pix && (bits == 8 || bits == 24 || bits == 32) && 28 + data == size as u64 && px + stride * h as u64 == data
                && stride as f64 >= ((w as u64 * bits) as f64 / 8.0).ceil() && (bits != 8 || po + 1024 <= px) {
                // BMP にする (高さを負にして「上から下」、1 行は 4 バイトの倍数にそろえる)
                let (w, h) = (w as usize, h as usize);
                let row = (w * bits as usize).div_ceil(32) * 4;
                let pal = if bits == 8 { 1024 } else { 0 };
                let total = 54 + pal + row * h;
                let mut out = vec![0u8; total];
                out[0] = 0x42; out[1] = 0x4d;
                out[2..6].copy_from_slice(&(total as u32).to_le_bytes());
                out[10..14].copy_from_slice(&((54 + pal) as u32).to_le_bytes());
                out[14..18].copy_from_slice(&40u32.to_le_bytes());
                out[18..22].copy_from_slice(&(w as i32).to_le_bytes());
                out[22..26].copy_from_slice(&(-(h as i32)).to_le_bytes());
                out[26..28].copy_from_slice(&1u16.to_le_bytes());
                out[28..30].copy_from_slice(&(bits as u16).to_le_bytes());
                out[34..38].copy_from_slice(&((row * h) as u32).to_le_bytes());
                if pal != 0 {
                    out[46..50].copy_from_slice(&256u32.to_le_bytes());
                    let s = (q as u64 + po) as usize;
                    out[54..54 + 1024].copy_from_slice(&b[s..s + 1024]);
                    for i in 0..256 { out[54 + i * 4 + 3] = 0; }
                }
                let n = row.min(stride as usize);
                for y in 0..h {
                    let s = q + px as usize + y * stride as usize;
                    out[54 + pal + y * row..54 + pal + y * row + n].copy_from_slice(&b[s..s + n]);
                }
                images.push((w as u32, h as u32, out));
            }
        } else if ty == 200 && size >= 44 {
            let (bytes, n, adv) = (u(p + 24) as u64, u(p + 28) as u64, u(p + 32) as u64);
            if n > 0 && bytes >= n * 2 && 44 + bytes + adv == size as u64 {
                let s: Vec<u16> = (0..n as usize).map(|i| le16(b, p + 44 + i * 2) as u16).filter(|&c| c >= 0x20).collect();
                if !s.is_empty() { texts.push((s, le32(b, p + 8) as i32 as i64, le32(b, p + 12) as i32 as i64, font.clone())); }
            }
        }
        p += size;
    }
    if p != b.len() || count != u(56) as f64 { return None; }
    // 同じ Y のものを X の順につないで 1 行にする。行の順は最初に出てきた順
    let mut ys: std::collections::HashMap<i64, usize> = Default::default();   // 【変更 0.14101】高さ → 行の番号 (行が多いときに探し直さない)
    let mut lines: Vec<Vec<usize>> = Vec::new();
    for (k, t) in texts.iter().enumerate() {
        match ys.get(&t.2) { Some(&i) => lines[i].push(k), None => { ys.insert(t.2, lines.len()); lines.push(vec![k]); } }
    }
    let mut joined = Vec::new();
    for mut l in lines {
        l.sort_by_key(|&k| texts[k].1);
        let s: Vec<u16> = l.iter().flat_map(|&k| texts[k].0.iter().copied()).collect();
        if has_text(&s) { joined.push((s, texts[l[0]].3.clone())); }
    }
    Some(Snap { images, texts: joined })
}

// ---- JSSnapShot32 の線・図形・文字を SVG に (office-core/jtd/entry.ts の gciSvg) ----
#[derive(Clone)]
struct FontObj { font: Option<Vec<u16>>, size: Option<i64>, angle: f64, align: Option<i64> }
fn hex(c: u32) -> String { format!("#{:02x}{:02x}{:02x}", c & 255, (c >> 8) & 255, (c >> 16) & 255) }   // 色 (0x00BBGGRR) を #rrggbb にする
fn pen_hex(c: u32) -> String { if c & 0xffffff == 0xffffff { "#000000".to_string() } else { hex(c) } }   // ペンの色を #rrggbb にする (白は黒にする)
fn ok(n: f64) -> bool { n.is_finite() && n.abs() < 1e6 }   // 座標として使える数か (有限で 100 万未満)
/// +(x).toFixed(2)
fn r2(x: f64) -> f64 { js_to_fixed(x, 2).parse::<f64>().unwrap_or(f64::NAN) }
/// 【追加 0.12301】番号で選ぶ物: ペン (112) の [色, 太さ]、塗り (130) の色、線 202 の太さ (178)
#[derive(Clone)]
enum Tool { Pen(String, i64), Brush(String), Bar(i64) }
/// 【追加 0.12301】線種 (117)。2 破線・3 一点鎖線・4 二点鎖線の線と間の長さは、一太郎の PDF で測った目盛りの数 (unit が 1 目盛り)。1 は見本が無く、0.12251 までの破線のまま。-1 は PDF で切れ目の無い線
fn dash_of(style: i64, unit: f64) -> Option<String> {
    let of: &[f64] = match style { 1 => return Some("3 2".to_string()), 2 => &[2.0, 2.0], 3 => &[17.0, 1.0, 1.0, 1.0], 4 => &[15.0, 1.0, 1.0, 1.0, 1.0, 1.0], _ => return None };
    if !(unit > 0.0 && ok(unit)) { return None; }
    Some(of.iter().map(|x| js_to_fixed(x * unit, 2)).collect::<Vec<_>>().join(" "))
}
/// 【追加 0.12301】白黒 (1 ビット) の画像の記録 199 を BMP にする。q は見出し (大きさ・1 行のバイト数・色の表と画素の位置) の始まり、end は記録の終わり
fn bmp1(b: &[u8], q: usize, end: usize) -> Option<(usize, usize, Vec<u8>)> {
    if q + 52 > end || end > b.len() || le32(b, q + 32) != 1 { return None; }
    let (w, h, stride, po, px) = (le32(b, q + 16) as usize, le32(b, q + 20) as usize, le32(b, q + 24) as usize, le32(b, q + 44) as usize, le32(b, q + 48) as usize);
    if w == 0 || h == 0 || w > 65535 || h > 65535 || stride < w.div_ceil(8) || px > end - q || po > px || po + 8 > px || (q + px) as u64 + stride as u64 * h as u64 > end as u64 { return None; }
    let row = w.div_ceil(32) * 4;
    let mut out = Vec::with_capacity(62 + row * h);
    out.extend_from_slice(b"BM");
    for x in [(62 + row * h) as u32, 0, 62, 40, w as u32, (h as u32).wrapping_neg(), 1 | 1 << 16, 0, (row * h) as u32, 0, 0, 2, 0] { out.extend_from_slice(&x.to_le_bytes()); }
    for k in 0..2 { let c = q + po + k * 4; out.extend_from_slice(&[b[c], b[c + 1], b[c + 2], 0]); }
    for y in 0..h {
        let s = q + px + y * stride;
        out.extend_from_slice(&b[s..s + row.min(stride)]);
        out.resize(62 + row * (y + 1), 0);
    }
    Some((w, h, out))
}
struct Gci { w: f64, h: u32, svg: U, texts: Vec<Vec<u16>> }
/// stretch: 【追加 0.12381】枠に合わせて横だけ伸ばす割合 (1 ならそのまま)。字と線の太さは伸ばさない (一太郎の PDF で確認)
fn gci(b: &[u8], side: f64, stretch: f64) -> R<Option<Gci>> {   // GCI の描画命令の列を読み、ペン・ブラシ・書体・変換の状態を保ちながら図形・文字の並びにする (大きさが 0 か side を超えれば None)
    let v = V(b);
    let (w, h) = (v.u32(72)?, v.u32(76)?);
    if !(w > 0 && h > 0 && w as f64 <= side && h as f64 <= side) { return Ok(None); }
    let (mut ox, mut oy, mut sx, mut sy) = (0f64, 0f64, stretch, 1f64);
    let (mut pen_c, mut pen_w, mut dash, mut brush, mut text_c) = ("#000000".to_string(), 1f64, None::<String>, "#ffffff".to_string(), "#000000".to_string());
    let (mut font, mut size, mut angle, mut in_path, mut mark_r): (Option<Vec<u16>>, Option<i64>, f64, bool, i64) = (None, None, 0.0, false, 18);
    let mut objs: Vec<FontObj> = Vec::new();
    let mut fmap: crate::base::jsutil::FxMap<u32, usize> = Default::default();
    let mut fsel: Option<usize> = None;
    let mut align: Option<i64> = None;   // 【追加 0.12381】文字揃え。0 は 200 の座標が字の左上 (数式)、224 は字の中央 (花子)
    // 【追加 0.12301】tools: 番号ごとのペン・塗り、bar: 線 202 の太さ、clip: 切り抜きの範囲を作っている間 (104〜105)、path: 今の点から続く線 (208・212・215)
    let mut tools: crate::base::jsutil::FxMap<u32, Tool> = Default::default();
    let (mut bar, mut clip, mut path) = (0i64, false, U::default());
    // 【追加 0.12301】raw_w: ペンに書いてある太さ、line_w: 115 の太さ (ペンの太さが 0 のとき使う)、keep: 23 で控えた座標の変換、
    // area・areas・cut: 作っている切り抜きの範囲・番号ごとの範囲・選んだ範囲 (左・上・右・下。画像だけに使う)
    let (mut raw_w, mut line_w, mut keep_xf) = (0i64, 0i64, Vec::<(f64, f64, f64, f64)>::new());
    let (mut area, mut cut): (Option<[f64; 4]>, Option<[f64; 4]>) = (None, None);
    let (mut dots, mut dotted) = (false, false);   // 【追加 0.12381】点の格子で塗るか・使ったか
    let mut areas: crate::base::jsutil::FxMap<u32, [f64; 4]> = Default::default();
    let wide = |raw: i64, line: i64, sx: f64| jmax(0.6, if raw > 0 { raw } else { line } as f64 * sx);
    let name16 = |q: u64, end: u64| -> R<Option<Vec<u16>>> {
        let mut t = Vec::new();
        for i in 0..32u64 { if q + 28 + i * 2 + 2 > end { break; } let c = v.u16(q + 28 + i * 2)? as u16; if c == 0 { break; } t.push(c); }
        Ok(if !t.is_empty() && t.iter().all(|&c| c >= 0x20) { Some(t) } else { None })
    };
    let mut parts = 0usize;
    let mut svg = U::default();
    let mut texts: Vec<Vec<u16>> = Vec::new();
    let mut p: u64 = 128;
    while p + 8 <= b.len() as u64 {
        let n = v.u32(p)? as u64;
        let t = v.u32(p + 4)?;
        if n == 0 { return Err(Throw); }   // 前の TypeScript は止まらない (JSSnapShot32 として正しいもの (snapshot32 が通ったもの) には無い)
        let st = |s: &mut U, pen_c: &str, pen_w: f64, dash: &Option<String>| { s.s(" stroke=\""); s.s(pen_c); s.s("\" stroke-width=\""); s.fx(pen_w); s.s("\""); if let Some(d) = dash { s.s(" stroke-dasharray=\""); s.s(d); s.s("\""); } };
        let xf = |x: f64| r2((x - ox) * sx);
        let yf = |y: f64| r2((y - oy) * sy);
        // 【追加 0.12301】23〜24 の間 (貼った画像) の倍率と原点は、外の座標に重ねる
        if t == 23 { keep_xf.push((ox, oy, sx, sy)); }
        else if t == 24 { if let Some(k) = keep_xf.pop() { (ox, oy, sx, sy) = k; } }
        else if t == 36 && n >= 16 && !keep_xf.is_empty() { ox += v.i32(p + 8)? as f64; oy += v.i32(p + 12)? as f64; }
        else if t == 40 && n >= 24 && !keep_xf.is_empty() {
            let d = [v.i32(p + 8)? as f64, v.i32(p + 12)? as f64, v.i32(p + 16)? as f64, v.i32(p + 20)? as f64];
            if d.iter().all(|&x| x != 0.0) { sx *= d[0] / d[1]; ox /= d[0] / d[1]; sy *= d[2] / d[3]; oy /= d[2] / d[3]; }
        }
        else if t == 36 && n >= 16 { ox = v.i32(p + 8)? as f64; oy = v.i32(p + 12)? as f64; }
        else if t == 40 && n >= 24 && v.i32(p + 12)? != 0 && v.i32(p + 20)? != 0 { sx *= v.i32(p + 8)? as f64 / v.i32(p + 12)? as f64; sy *= v.i32(p + 16)? as f64 / v.i32(p + 20)? as f64; }
        else if t == 163 && n >= 24 { pen_c = pen_hex(v.u32(p + 16)?); raw_w = v.i32(p + 20)?; pen_w = wide(raw_w, line_w, sx / stretch); }
        else if t == 115 && n >= 12 { line_w = v.i32(p + 8)?; pen_w = wide(raw_w, line_w, sx / stretch); }   // 【追加 0.12301】線の太さ
        else if t == 165 && n >= 20 { let c = v.u32(p + 16)?; brush = match c { 0 => "#ffffff".to_string(), 0xffffff => "#000000".to_string(), _ => hex(c) }; }   // 【変更 0.12381】花子は 0 が白、FFFFFF が黒 (PDF で確認)。前は逆で、矢印の頭が白抜きになった
        else if t == 113 && n >= 12 { text_c = pen_hex(v.u32(p + 8)?); }
        else if t == 117 && n >= 16 {   // 【変更 0.12301】0.12191 までは破線だけで、点線・鎖線を実線にしていた
            let unit = if n >= 20 { v.i32(p + 16)? as f64 } else { 0.0 };   // 模様の 1 目盛り。線種 -1 は PDF で切れ目の無い線
            dash = dash_of(v.i32(p + 12)?, unit * (sx.abs() / stretch + sy.abs()) / 2.0);
        }
        else if t == 136 && n >= 12 { dots = v.i32(p + 8)? == 43; }   // 【追加 0.12381】塗りの模様。43 は点の格子、16 はべた
        else if t == 76 { in_path = true; path = U::default(); }
        else if t == 77 {   // 【変更 0.12301】76〜77 の間の線で囲んだ所を塗る (数式の根号・かっこ)
            if in_path && !path.0.is_empty() { svg.s("<path d=\""); svg.0.append(&mut path.0); svg.s("\" fill=\""); svg.s(&brush); svg.s("\"/>"); parts += 1; }
            in_path = false;
        }
        // 【追加 0.12301】104〜105 は切り抜きの範囲で、描く線ではない。0.12191 までは図のまわりに枠の線が出ていた
        else if t == 104 { clip = true; area = None; }
        else if t == 105 { clip = false; if n >= 12 && let Some(a) = area.take() { areas.insert(v.u32(p + 8)?, a); } }
        else if t == 48 && n >= 12 { cut = areas.get(&v.u32(p + 8)?).copied(); }
        else if clip && t == 195 {
            let cnt = if n >= 20 { v.u32(p + 8)? as u64 } else { 0 };
            for i in 0..cnt {
                if 28 + i * 8 > n { break; }
                let (x, y) = (xf(v.i32(p + 20 + i * 8)? as f64), yf(v.i32(p + 24 + i * 8)? as f64));
                area = Some(match area { None => [x, y, x, y], Some(a) => [a[0].min(x), a[1].min(y), a[2].max(x), a[3].max(y)] });
            }
        }
        else if t == 199 && n >= 92 && v.u32(p + 60)? == 1 {   // 白黒の画像。選んだ範囲の外は切る。ほかの画像は snapshot32 が取り出す
            let r = [xf(v.i32(p + 8)? as f64), yf(v.i32(p + 12)? as f64), xf(v.i32(p + 16)? as f64), yf(v.i32(p + 20)? as f64)];
            let c = cut.map_or(r, |c| [r[0].max(c[0]), r[1].max(c[1]), r[2].min(c[2]), r[3].min(c[3])]);
            if r.iter().chain(&c).all(|&x| ok(x)) && r[2] > r[0] && r[3] > r[1] && c[2] > c[0] && c[3] > c[1]
                && let Some((_, _, bmp)) = bmp1(b, p as usize + 28, (p + n) as usize) {
                svg.s("<svg x=\""); svg.n(c[0]); svg.s("\" y=\""); svg.n(c[1]); svg.s("\" width=\""); svg.fx(c[2] - c[0]); svg.s("\" height=\""); svg.fx(c[3] - c[1]);
                svg.s("\" viewBox=\""); svg.n(c[0]); svg.s(" "); svg.n(c[1]); svg.s(" "); svg.fx(c[2] - c[0]); svg.s(" "); svg.fx(c[3] - c[1]);
                svg.s("\" overflow=\"hidden\"><image x=\""); svg.n(r[0]); svg.s("\" y=\""); svg.n(r[1]); svg.s("\" width=\""); svg.fx(r[2] - r[0]); svg.s("\" height=\""); svg.fx(r[3] - r[1]);
                svg.s("\" preserveAspectRatio=\"none\" href=\"data:image/bmp;base64,"); { let mut t = Vec::new(); crate::jtd::scan::encode_into(&mut t, &bmp, &[]); svg.0.extend(t.iter().map(|&c| c as u16)); } svg.s("\"/></svg>"); parts += 1;
            }
        }
        else if t == 112 && n >= 24 { tools.insert(v.u32(p + 12)?, Tool::Pen(pen_hex(v.u32(p + 16)?), v.i32(p + 20)?)); }
        else if t == 130 && n >= 24 { if v.i32(p + 20)? != -1 { tools.insert(v.u32(p + 12)?, Tool::Brush(hex(v.u32(p + 16)?))); } }
        else if t == 178 && n >= 28 { let w = if n >= 44 && v.i32(p + 24)? == 20 { v.i32(p + 40)? } else { 0 }; tools.insert(v.u32(p + 12)?, Tool::Bar(w)); }
        else if (t == 208 || t == 212) && n >= 16 {
            let (x, y) = (xf(v.i32(p + 8)? as f64), yf(v.i32(p + 12)? as f64));
            if ok(x) && ok(y) && (t == 208 || !path.0.is_empty()) { path.s(if t == 208 { "M" } else { "L" }); path.n(x); path.s(" "); path.n(y); }
        }
        else if (t == 215 && n >= 16) || (t == 198 && n >= 20) {   // ベジェ曲線。215 は今の点から、198 は始めの点も持つ 1 本の線
            let (cnt, at, head) = (v.u32(p + 8)? as u64, if t == 215 { p + 16 } else { p + 20 }, (t == 198) as u64);
            if cnt >= 3 + head && (cnt - head).is_multiple_of(3) && at - p + cnt * 8 <= n && (t == 198 || !path.0.is_empty()) {
                let mut d = U::default();
                let mut good = true;
                for i in 0..cnt {
                    let (x, y) = (xf(v.i32(at + i * 8)? as f64), yf(v.i32(at + 4 + i * 8)? as f64));
                    good &= ok(x) && ok(y);
                    d.s(if i == 0 && head == 1 { "M" } else if (i - head).is_multiple_of(3) { "C" } else { " " }); d.n(x); d.s(" "); d.n(y);
                }
                if good && t == 215 { path.0.append(&mut d.0); }
                else if good { svg.s("<path d=\""); svg.0.append(&mut d.0); svg.s("\" fill=\"none\""); st(&mut svg, &pen_c, pen_w, &dash); svg.s("/>"); parts += 1; }
            }
        }
        else if t == 209 && n >= 12 {   // 線の終わり。1 なら閉じる。76〜77 の外ではここで線を描く
            let close = v.u32(p + 8)? == 1;
            if close && !path.0.is_empty() { path.s("Z"); }
            if !in_path && !path.0.is_empty() {
                svg.s("<path d=\""); svg.0.append(&mut path.0); svg.s("\" fill=\""); svg.s("none"); svg.s("\"");
                st(&mut svg, &pen_c, pen_w, &dash); svg.s("/>"); parts += 1;
            }
        }
        else if t == 202 && n >= 24 {   // 数式の分数の横線。太さは 178
            let c = [xf(v.i32(p + 8)? as f64), yf(v.i32(p + 12)? as f64), xf(v.i32(p + 16)? as f64), yf(v.i32(p + 20)? as f64)];
            if c.iter().all(|&x| ok(x)) {
                svg.s("<line x1=\""); svg.n(c[0]); svg.s("\" y1=\""); svg.n(c[1]); svg.s("\" x2=\""); svg.n(c[2]); svg.s("\" y2=\""); svg.n(c[3]); svg.s("\"");
                st(&mut svg, "#000000", jmax(0.6, bar as f64 * sx / stretch), &None); svg.s("/>"); parts += 1;
            }
        }
        else if t == 79 && n >= 16 { mark_r = v.i32(p + 12)?; }
        else if t == 193 && n >= 24 {
            let cnt = v.u32(p + 8)? as u64;
            let r = jmax(0.8, mark_r as f64 * sx / stretch);
            let mut i = 0u64;
            while i < cnt && 24 + i * 8 <= n {
                let x = xf(v.i32(p + 16 + i * 8)? as f64);
                let y = yf(v.i32(p + 20 + i * 8)? as f64);
                if ok(x) && ok(y) { svg.s("<circle cx=\""); svg.n(x); svg.s("\" cy=\""); svg.n(y); svg.s("\" r=\""); svg.fx(r); svg.s("\" fill=\""); svg.s(&pen_c); svg.s("\"/>"); parts += 1; }
                i += 1;
            }
        }
        else if t == 148 && n >= 40 {
            let mut o = FontObj { font: None, size: None, angle: 0.0, align: None };
            let (fp, ap, mp) = (v.u32(p + 28)? as u64, v.u32(p + 32)? as u64, v.u32(p + 36)? as u64);
            if ap >= 24 && p + 16 + ap + 24 <= p + n { o.align = Some(v.i32(p + 16 + ap + 20)?); }   // 【追加 0.12381】文字揃え (157 の +32 と同じ)
            if fp >= 24 && p + 16 + fp + 92 <= p + n { o.font = name16(p + 16 + fp, p + n)?; }
            if mp >= 24 && p + 16 + mp + 56 <= p + n { o.size = Some(v.i32(p + 16 + mp + 8)?); o.angle = v.i32(p + 16 + mp + 28)? as f64 / 10.0; }
            let key = v.u32(p + 12)?;
            objs.push(o);
            fmap.insert(key, objs.len() - 1);
        }
        else if t == 96 && n >= 12 {
            match tools.get(&v.u32(p + 8)?) {   // 【追加 0.12301】
                Some(Tool::Pen(c, w)) => { pen_c = c.clone(); raw_w = *w; pen_w = wide(raw_w, line_w, sx / stretch); }
                Some(Tool::Brush(c)) => brush = c.clone(),
                Some(Tool::Bar(w)) => bar = *w,
                None => {}
            }
            if let Some(&k) = fmap.get(&v.u32(p + 8)?) {
                fsel = Some(k);
                let o = &objs[k];
                if let Some(f) = &o.font { font = Some(f.clone()); }
                if let Some(s) = o.size { size = Some(s); angle = o.angle; }
                if o.align.is_some() { align = o.align; }
            }
        }
        else if t == 101 && n >= 12 { let key = v.u32(p + 8)?; tools.remove(&key); let o = fmap.remove(&key); if o.is_some() && o == fsel { fsel = None; } }
        else if t == 155 && n >= 44 {
            let mut s = Vec::new();
            for i in 0..32u64 { if p + 40 + i * 2 + 2 > p + n { break; } let c = v.u16(p + 40 + i * 2)? as u16; if c == 0 { break; } s.push(c); }
            if !s.is_empty() && s.iter().all(|&c| c >= 0x20) { font = Some(s.clone()); if let Some(k) = fsel { objs[k].font = Some(s); } }
        }
        else if t == 157 && n >= 36 { align = Some(v.i32(p + 32)?); if let Some(k) = fsel { objs[k].align = align; } }   // 【追加 0.12381】
        else if t == 159 && n >= 44 { size = Some(v.i32(p + 20)?); angle = v.i32(p + 40)? as f64 / 10.0; if let Some(k) = fsel { objs[k].size = size; objs[k].angle = angle; } }
        else if t == 194 && n >= 24 {
            let c = [xf(v.i32(p + 8)? as f64), yf(v.i32(p + 12)? as f64), xf(v.i32(p + 16)? as f64), yf(v.i32(p + 20)? as f64)];
            if c.iter().all(|&x| ok(x)) {
                svg.s("<line x1=\""); svg.n(c[0]); svg.s("\" y1=\""); svg.n(c[1]); svg.s("\" x2=\""); svg.n(c[2]); svg.s("\" y2=\""); svg.n(c[3]); svg.s("\"");
                st(&mut svg, &pen_c, pen_w, &dash); svg.s("/>"); parts += 1;
            }
        } else if t == 195 && n >= 20 {
            let cnt = v.u32(p + 8)? as u64;
            if cnt >= 2 && 20 + cnt * 8 <= n {
                let mut pts = Vec::with_capacity(cnt.min(b.len() as u64 / 8) as usize);
                for i in 0..cnt { pts.push((xf(v.i32(p + 20 + i * 8)? as f64), yf(v.i32(p + 24 + i * 8)? as f64))); }
                if pts.iter().all(|q| ok(q.0) && ok(q.1)) {
                    svg.s("<polyline points=\"");
                    for (k, q) in pts.iter().enumerate() { if k > 0 { svg.s(" "); } svg.n(q.0); svg.s(","); svg.n(q.1); }
                    svg.s("\" fill=\""); svg.s(if in_path { if dots { dotted = true; "url(#dot)" } else { &brush } } else { "none" }); svg.s("\"");
                    if in_path { svg.s(" stroke=\"none\""); } else { st(&mut svg, &pen_c, pen_w, &dash); }
                    svg.s("/>"); parts += 1;
                }
            }
        } else if t == 197 && n >= 48 {
            let (x0, y0, y1, x1) = (xf(v.i32(p + 8)? as f64), yf(v.i32(p + 12)? as f64), yf(v.i32(p + 20)? as f64), xf(v.i32(p + 24)? as f64));
            let (cx, cy, rx, ry) = ((x0 + x1) / 2.0, (y0 + y1) / 2.0, (x1 - x0).abs() / 2.0, (y1 - y0).abs() / 2.0);
            let (a1, b1, a2, b2) = (v.i32(p + 32)?, v.i32(p + 36)?, v.i32(p + 40)?, v.i32(p + 44)?);
            if [cx, cy, rx, ry].iter().all(|&x| ok(x)) && rx > 0.0 && ry > 0.0 {
                if a1 == 0 && b1 == 0 && a2 == 0 && b2 == 0 {
                    svg.s("<ellipse cx=\""); svg.fx(cx); svg.s("\" cy=\""); svg.fx(cy); svg.s("\" rx=\""); svg.fx(rx); svg.s("\" ry=\""); svg.fx(ry); svg.s("\" fill=\""); svg.s(if in_path { if dots { dotted = true; "url(#dot)" } else { &brush } } else { "none" }); svg.s("\"");
                    if in_path { svg.s(" stroke=\"none\""); } else { st(&mut svg, &pen_c, pen_w, &dash); } svg.s("/>");
                } else {
                    // 【変更 0.12381】始点・終点は中心からの座標なので、縦横の半径で割って角にする。前は縦長の弧の端がずれた
                    let (ru, rv) = ((v.i32(p + 24)? as f64 - v.i32(p + 8)? as f64).abs(), (v.i32(p + 20)? as f64 - v.i32(p + 12)? as f64).abs());
                    let s0 = unsafe { js_atan2(b1 as f64 / rv, a1 as f64 / ru) };
                    let e0 = unsafe { js_atan2(b2 as f64 / rv, a2 as f64 / ru) };
                    let mut d = e0 - s0;
                    while d <= 0.0 { d += 2.0 * std::f64::consts::PI; }
                    let pt = |s: &mut U, a: f64| { s.fx(cx + rx * unsafe { js_cos(a) }); s.s(","); s.fx(cy + ry * unsafe { js_sin(a) }); };
                    svg.s("<path d=\"M"); pt(&mut svg, s0); svg.s(" A"); svg.fx(rx); svg.s(","); svg.fx(ry); svg.s(if d > std::f64::consts::PI { " 0 1 1 " } else { " 0 0 1 " }); pt(&mut svg, e0);
                    svg.s("\" fill=\"none\""); st(&mut svg, &pen_c, pen_w, &dash); svg.s("/>");
                }
                parts += 1;
            }
        } else if t == 200 && n >= 44 {
            let cnt = v.u32(p + 28)? as u64;
            if cnt > 0 && 44 + cnt * 2 <= n {
                let (tb, db) = (v.u32(p + 24)? as u64, v.u32(p + 32)? as u64);
                let has_adv = tb == (cnt * 2).div_ceil(4) * 4 && db == cnt * 4 && 44 + tb + db <= n;
                let mut adv: Vec<f64> = Vec::new();
                if has_adv { for i in 0..cnt { adv.push(v.i32(p + 44 + tb + i * 4)? as f64); } }
                let mut s: Vec<u16> = Vec::new();
                let mut keep: Vec<usize> = Vec::new();
                for i in 0..cnt { let c = v.u16(p + 44 + i * 2)? as u16; if c >= 0x20 { s.push(c); keep.push(i as usize); } }
                let x = xf(v.i32(p + 8)? as f64);
                let y = yf(v.i32(p + 12)? as f64);
                let fs = match size { Some(z) if z > 0 => z as f64 * sx / stretch, _ => 10.0 };
                if has_text(&s) && ok(x) && ok(y) && ok(fs) {
                    texts.push(s.clone());
                    let cps = code_points(&s);
                    let one = cps == 1;
                    let mut xs: Option<Vec<f64>> = None;
                    if !one && has_adv && s.len() == cps {
                        let rx = v.i32(p + 8)? as f64;
                        let mut left = if matches!(align, Some(0 | 24)) { rx } else { rx - adv[0] / 2.0 };
                        let mut cxs = Vec::with_capacity(cnt.min(b.len() as u64 / 8) as usize);
                        for a in &adv { cxs.push(xf(if matches!(align, Some(0 | 24)) { left } else { left + a / 2.0 })); left += a; }
                        let l: Vec<f64> = keep.iter().map(|&i| cxs[i]).collect();
                        if l.iter().all(|&q| ok(q)) { xs = Some(l); }
                    }
                    // 【追加 0.12381】文字揃え 0 (数式): 座標は字の左上。基準線は、和文の書体は上から 0.854、欧文 (Times New Roman) は 0.751 (一太郎の PDF の実測)
                    let corner = matches!(align, Some(0 | 24));   // 24 は、左端と基準線 (PDF で確認)
                    let latin = font.as_ref().is_some_and(|f| f.starts_with(&"Times".encode_utf16().collect::<Vec<u16>>()));
                    let y = if align == Some(0) { r2(y + fs * if latin { 0.751 } else { 0.854 }) } else { y };
                    svg.s("<text x=\"");
                    if corner && (one || xs.is_none()) { svg.n(x); }
                    else if one { svg.n(x); }
                    else if let Some(l) = &xs { for (k, q) in l.iter().enumerate() { if k > 0 { svg.s(" "); } svg.n(*q); } }
                    else { let narrow = matches!(s[0], 0x20..=0x7e | 0xff61..=0xff9f); svg.fx(x - if narrow { fs / 4.0 } else { fs / 2.0 }); }
                    svg.s("\" y=\""); svg.n(y); svg.s("\" font-size=\""); svg.fx(fs); svg.s("\"");
                    if let Some(f) = &font { svg.s(" font-family=\""); svg.esc(f); svg.s("\""); }
                    svg.s(" fill=\""); svg.s(&text_c); svg.s("\" text-anchor=\""); svg.s(if !corner && (one || xs.is_some()) { "middle" } else { "start" }); svg.s(if corner { "\"" } else { "\" dominant-baseline=\"central\"" });
                    if angle != 0.0 && !angle.is_nan() { svg.s(" transform=\"rotate("); svg.n(angle); svg.s(" "); svg.n(x); svg.s(" "); svg.n(y); svg.s(")\""); }
                    svg.s(">"); svg.esc(&s); svg.s("</text>");
                    parts += 1;
                }
            }
        }
        p += n;
    }
    if parts == 0 { return Ok(None); }
    if dotted {   // 点は 0.17 mm 角、間隔は 0.68 mm (一太郎の PDF の実測。図の 1 = 約 0.24 mm として)
        let mut d = U::default();
        d.s("<defs><pattern id=\"dot\" patternUnits=\"userSpaceOnUse\" width=\"2.8\" height=\"2.8\"><rect width=\"0.7\" height=\"0.7\" fill=\"#000000\"/></pattern></defs>");
        d.0.append(&mut svg.0); svg = d;
    }
    Ok(Some(Gci { w: r2(w as f64 * stretch), h, svg, texts }))
}

// ---- /EmbeddingInfo と /Frame の組 (office-core/jtd/entry.ts の linkAnchors のバイトを読む所) ----
/// 【追加 0.12191】cut: 枠の幅は絵と同じで、高さが絵より小さい枠の、絵の高さに対する割合。寸法の合う枠は None。
/// 一太郎は絵の上端を枠にそろえ、縮めずに置く (PDF と見比べて確認)。使うのは貼った図の古い控えだけ (jtd/read.rs)
pub(crate) struct Link { pub(crate) index: u32, pub(crate) frame_ref: u32, pub(crate) x: i64, pub(crate) y: i64, pub(crate) width: u32, pub(crate) height: u32, pub(crate) vector: Option<bool>, pub(crate) cut: Option<f64>,
    // 【追加 0.12381】crop: 切り抜いた写真の、切る前の全体の幅・高さと、左・上で切った量 (0.01 mm。名前の後ろの +4・+8・+52・+56。11 個を PDF と照合)
    pub(crate) crop: Option<[u32; 4]> }
pub(crate) fn links(info: &[u8], frame: &[u8], max_frames: f64) -> Option<Vec<Link>> {   // 枠の情報 (info) と枠の記録 (frame、1 件 60 バイト) から、枠どうしのつながり Link の一覧を作る (数が合わなければ None)
    if info.len() < 16 || frame.len() < 16 { return None; }
    let count = le32(info, 0) as u64;
    let frames = be16(frame, 14) as usize;
    if count as f64 > max_frames || frame.len() != 16 + frames * 60 { return None; }
    let mut recs: Vec<(usize, u32)> = Vec::with_capacity(frames);
    for i in 0..frames {
        let r = 16 + i * 60;
        if be16(frame, r) != 0x102 || be16(frame, r + 2) != 56 { return None; }
        recs.push((r, be16(frame, r + 6)));
    }
    let near = |a: f64, b: f64| (a - b).abs() <= 10f64.max(a.max(b) * 0.15);
    let mut out = Vec::new();
    let mut p = 16usize;
    for _ in 0..count {
        if p + 46 > info.len() { return None; }
        let n = le32(info, p + 42) as usize;
        if n > info.len() { return None; }
        let tail = p + 46 + n;
        let end = tail + 80;
        if !n.is_multiple_of(2) || end > info.len() { return None; }
        // 名前 (TextDecoder('utf-16le') は先頭の BOM を落とす。終わりの 0 は外す)
        let mut name: Vec<u16> = info[p + 46..tail].as_chunks::<2>().0.iter().map(|c| u16::from_le_bytes([c[0], c[1]])).collect();
        if name.first() == Some(&0xfeff) { name.remove(0); }
        while name.last() == Some(&0) { name.pop(); }
        let index = le32(info, p + 8);
        let rf = le32(info, tail);
        let cands: Vec<&(usize, u32)> = recs.iter().filter(|f| f.1 == rf).collect();
        let pre: Vec<u16> = "HANAKO.Document".encode_utf16().collect();
        let hanako = name.len() >= pre.len() && name[..pre.len()] == pre[..];
        let pic = name == "JS.PictureCtrl.1".encode_utf16().collect::<Vec<u16>>();
        if cands.len() == 1 {
            let r = cands[0].0;
            let (width, height) = (be32(frame, r + 34), be32(frame, r + 38));
            let (full, same) = (le32(info, tail + 8) as f64, near(width as f64, le32(info, tail + 4) as f64));   // 絵の高さ、幅が合うか
            let fits = near(height as f64, full);
            // 切り抜いた写真: 枠が、切る前の全体から左・上を除いた中に収まる
            let (fw, cl, ct) = (le32(info, tail + 4), le32(info, tail + 52), le32(info, tail + 56));
            let inside = |a: u32, c: u32, all: f64| a as f64 + c as f64 <= all * 1.01 + 10.0;
            let crop = pic && width > 0 && height > 0 && !(same && fits) && inside(width, cl, fw as f64) && inside(height, ct, full);
            if crop { out.push(Link { index, frame_ref: rf, x: be32(frame, r + 26) as i32 as i64, y: be32(frame, r + 30) as i32 as i64, width, height, vector: Some(false), cut: None, crop: Some([fw, full as u32, cl, ct]) }); }
            else if width > 0 && height > 0 && same && (fits || (height as f64) < full) {
                out.push(Link { index, frame_ref: rf, x: be32(frame, r + 26) as i32 as i64, y: be32(frame, r + 30) as i32 as i64, width, height,
                    vector: if pic { Some(false) } else if n == 0 || hanako { Some(true) } else { None }, cut: if fits { None } else { Some(height as f64 / full) }, crop: None });
            }
        }
        p = end;
    }
    if p != info.len() { return None; }
    Some(out)
}

// ---- 入口 ----
/// kind 1 JPEG: [幅, 高さ, 始まり, 終わり] (u32)。2 画像: [種類, 幅, 高さ, 始まり, 終わり (EMF は長さ)]。3 DIB: [幅, 高さ, BMP…]。
/// 4 JSSnapShot32: [JSON {"i":[[幅,高さ,位置,長さ]…],"t":[[文字,書体|null]…]}][BMP…][JSON の長さ u32]。pix は画素の数の上限、recs はレコードの数の上限
#[unsafe(no_mangle)]
pub unsafe extern "C" fn jtd_pic(kind: u32, data: *const u8, len: usize, pix: f64, recs: f64) -> u32 { unsafe {
    let b = crate::bytes(data, len);
    let words = |w: &[u32]| { let mut o = Vec::with_capacity(w.len() * 4); for x in w { o.extend_from_slice(&x.to_le_bytes()); } o };
    match kind {
        1 => match embedded_jpeg(b, pix) { Some((w, h, s, e)) => { crate::set_result(words(&[w, h, s as u32, e as u32])); 1 } None => 0 },
        2 => match embedded_image(b, pix) { Some((k, w, h, s, e)) => { crate::set_result(words(&[k, w, h, s as u32, e as u32])); 1 } None => 0 },
        3 => match embedded_dib(b, pix) { Some((w, h, d)) => { let mut o = words(&[w, h]); o.extend_from_slice(&d); crate::set_result(o); 1 } None => 0 },
        4 => match snapshot32(b, pix, recs) { Some(s) => { crate::set_result(snap_bytes(&s)); 1 }
            None => 0,
        },
        _ => 0,
    }
}}
/// 【追加 0.10731】JSSnapShot32 の結果の置き場 (jtd_pic の kind 4。jtd_read.rs も使う)
pub(crate) fn snap_bytes(s: &Snap) -> Vec<u8> {
    let mut j: Vec<u8> = b"{\"i\":[".to_vec();
    let mut at = 0usize;
    for (k, im) in s.images.iter().enumerate() {
        if k > 0 { j.push(b','); }
        j.push(b'['); json_num(&mut j, im.0 as f64); j.push(b','); json_num(&mut j, im.1 as f64); j.push(b','); json_num(&mut j, at as f64); j.push(b','); json_num(&mut j, im.2.len() as f64); j.push(b']');
        at += im.2.len();
    }
    j.extend_from_slice(b"],\"t\":[");
    for (k, t) in s.texts.iter().enumerate() {
        if k > 0 { j.push(b','); }
        j.push(b'['); json_u16(&mut j, &t.0); j.push(b',');
        match &t.1 { Some(f) => json_u16(&mut j, f), None => j.extend_from_slice(b"null") }
        j.push(b']');
    }
    j.extend_from_slice(b"]}");
    let jl = j.len() as u32;
    for im in &s.images { j.extend_from_slice(&im.2); }
    j.extend_from_slice(&jl.to_le_bytes());
    j
}
/// gciSvg: JSON {"format":"gci","width","height","texts","unsupportedRecords":[],"approximate":true,"svg"} (前の TypeScript と同じ鍵の順)。side は幅・高さの上限
#[unsafe(no_mangle)]
pub unsafe extern "C" fn jtd_gci(data: *const u8, len: usize, side: f64) -> u32 { unsafe {
    let b = crate::bytes(data, len);
    match gci_json(b, side, None) { Err(_) => 2, Ok(None) => 0, Ok(Some(j)) => { crate::set_result(j); 1 } }
}}
/// 【追加 0.10731】jtd_gci の JSON (jtd_read.rs も使う)
pub(crate) fn gci_json(b: &[u8], side: f64, frame: Option<(u32, u32)>) -> R<Option<Vec<u8>>> {
    // 【追加 0.12381】表示の大きさ (枠) と縦横の比が違う図は、横を枠の比に合わせる
    let stretch = match frame {
        Some((fw, fh)) if b.len() >= 80 && fw > 0 && fh > 0 && le32(b, 72) > 0 && le32(b, 76) > 0 => (fw as f64 / fh as f64) / (le32(b, 72) as f64 / le32(b, 76) as f64),
        _ => 1.0,
    };
    let stretch = if (0.2..=5.0).contains(&stretch) && (stretch - 1.0).abs() > 0.005 { stretch } else { 1.0 };
    match gci(b, side, stretch) {
        Err(e) => Err(e),
        Ok(None) => Ok(None),
        Ok(Some(g)) => {
            let mut j: Vec<u8> = Vec::with_capacity(g.svg.0.len() + 256);
            j.extend_from_slice(b"{\"format\":\"gci\",\"width\":"); json_num(&mut j, g.w);
            j.extend_from_slice(b",\"height\":"); json_num(&mut j, g.h as f64);
            j.extend_from_slice(b",\"texts\":[");
            for (k, t) in g.texts.iter().enumerate() { if k > 0 { j.push(b','); } json_u16(&mut j, t); }
            j.extend_from_slice(b"],\"unsupportedRecords\":[],\"approximate\":true,\"svg\":");
            let mut head = U::default();
            head.s("<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 "); head.n(g.w); head.s(" "); head.n(g.h as f64);
            head.s("\" width=\""); head.n(g.w); head.s("\" height=\""); head.n(g.h as f64); head.s("\">");
            head.0.extend_from_slice(&g.svg.0);
            head.s("</svg>");
            json_u16(&mut j, &head.0);
            j.push(b'}');
            Ok(Some(j))
        }
    }
}
