// 【追加 0.9771】EMF・WMF の図を SVG の文字にする所 (作者の方針 2026-12-18「WebAssembly で処理できない処理を除き、なるべく Rust/WebAssembly で。
//   直すときに TypeScript と Rust の両方を触らずに済むように」)。0.9371 までは src/office-core/jtd/entry.ts の emfSvg・wmfSvg・parseEmbeddedPress と
//   src/common/wmfc.ts の splitWmfc (TypeScript) で、一太郎の図形・RTF・Word・Excel・PowerPoint・.doc・DynaCAD の貼った表・SXF の図が使う。
//   読み方・SVG の文字は前の TypeScript と 1 文字も変えていない (数の文字は JS の Number の toString と同じ形にし、三角関数は JS の Math を呼ぶ)。
//   呼ぶ所は src/common/wasm/metafile-wasm.ts。前の TypeScript は tests/unit/ref/jtd-ts.ts・wmfc-ts.ts に凍結した。
//   上限 (図の大きさ・命令の数など) は src/common/limits.ts の台帳の値を JS から meta_limits で受け取る (台帳は 1 か所のまま)。
//
//   meta_emf (EMF そのもの)・meta_wmf ("METAFILE" の包装の WMF)・meta_press (一太郎の \x03EmbeddedPress)・wmfc_split (WMF から EMF の注釈を外す)。
//   返り値: 0 = 描けない (前の null)、1 = 描けた、2 = 前の TypeScript では例外になった入力。
//   結果の置き場: [SVG の文字 (UTF-8)][JSON (SVG 以外の値)][JSON の長さ u32]

use crate::{bytes, set_result};
use crate::jtd::scan::encode_into;
use std::collections::{BinaryHeap, HashMap};
use std::cmp::Reverse;
use std::fmt::Write as _;

#[link(wasm_import_module = "env")]
unsafe extern "C" {
    fn js_atan2(y: f64, x: f64) -> f64;   // JS の Math.atan2 を呼ぶ (wasm の外の部品)
    fn js_sin(x: f64) -> f64;   // JS の Math.sin を呼ぶ (wasm の外の部品)
    fn js_cos(x: f64) -> f64;   // JS の Math.cos を呼ぶ (wasm の外の部品)
}
fn atan2(y: f64, x: f64) -> f64 { unsafe { js_atan2(y, x) } }   // JS の Math.atan2 (結果を JS と同じにするため JS 側を呼ぶ)
fn sin(x: f64) -> f64 { unsafe { js_sin(x) } }   // JS の Math.sin
fn cos(x: f64) -> f64 { unsafe { js_cos(x) } }   // JS の Math.cos

// ---------------------------------------------------------------------------------------------
// 上限 (src/common/limits.ts の台帳の値。meta_limits で受け取る)
// ---------------------------------------------------------------------------------------------
#[derive(Clone, Copy)]
struct Limits { font_height: f64, poly_items: f64, poly_points: f64, draw_side: f64, image_pixels: f64, emf_wrap: f64, wmf_wrap: f64, dib_bytes: f64, wmf_extent: f64, wmf_records: f64, svg_parts: f64, emf_records_jtd: f64, play_records: f64, play_parts: f64, play_pixels: f64, play_bytes: f64 }   // 読み方の上限の値 (JS の limits.ts から受け取る)
static mut LIMITS: Limits = Limits { font_height: 0.0, poly_items: 0.0, poly_points: 0.0, draw_side: 0.0, image_pixels: 0.0, emf_wrap: 0.0, wmf_wrap: 0.0, dib_bytes: 0.0, wmf_extent: 0.0, wmf_records: 0.0, svg_parts: 0.0, emf_records_jtd: 0.0, play_records: 0.0, play_parts: 0.0, play_pixels: 0.0, play_bytes: 0.0 };
fn lim() -> Limits { unsafe { *(&raw const LIMITS) } }   // 今の上限
/// 【追加 0.10731】一太郎の図の EMF の命令の数の上限 (jtd_read.rs が埋め込みの EMF の絵に使う)
pub(crate) fn emf_records_jtd() -> f64 { lim().emf_records_jtd }

/// 上限を受け取る (EMF_FONT_HEIGHT, EMF_POLY_ITEMS, EMF_POLY_POINTS, JTD_DRAW_SIDE, JTD_IMAGE_PIXELS, METAFILE_EMF_WRAP_BYTES,
/// METAFILE_WMF_WRAP_BYTES, WMF_DIB_BYTES, WMF_EXTENT, WMF_RECORDS, WMF_SVG_PARTS, EMF_RECORDS_JTD の順、
/// 【追加 0.12471】METAFILE_PLAY_RECORDS, METAFILE_PLAY_PARTS, METAFILE_PLAY_PIXELS, JTD_PLAY_SVG_BYTES の順)
#[unsafe(no_mangle)]
#[allow(clippy::too_many_arguments)]
pub unsafe extern "C" fn meta_limits(a: f64, b: f64, c: f64, d: f64, e: f64, f: f64, g: f64, h: f64, i: f64, j: f64, k: f64, l: f64, m: f64, n: f64, o: f64, p: f64) { unsafe {
    LIMITS = Limits { font_height: a, poly_items: b, poly_points: c, draw_side: d, image_pixels: e, emf_wrap: f, wmf_wrap: g, dib_bytes: h, wmf_extent: i, wmf_records: j, svg_parts: k, emf_records_jtd: l, play_records: m, play_parts: n, play_pixels: o, play_bytes: p };
}}

/// 前の TypeScript で例外 (DataView の範囲の外の読み) になった所
pub(crate) struct Throw;
pub(crate) type R<T> = Result<T, Throw>;   // 読みの結果 (だめなら誤り Throw)

// ---------------------------------------------------------------------------------------------
// 数の文字 (JS の Number.prototype.toString と同じ形) と Math.round
// ---------------------------------------------------------------------------------------------
/// 【変更 0.9771】数の文字は jsutil.rs の js_num_str (DM・SIMA と同じ 1 か所)
fn jsnum(x: f64) -> String { crate::base::jsutil::js_num_str(x) }
fn jsround(x: f64) -> f64 {   // JS の Math.round
    if !x.is_finite() { return x; }
    let f = x.floor();
    if x - f >= 0.5 { f + 1.0 } else { f }
}
/// (Math.round(n * 100) / 100).toString()
fn f2(n: f64) -> String { jsnum(jsround(n * 100.0) / 100.0) }

// ---------------------------------------------------------------------------------------------
// 文字 (TextDecoder の shift_jis・windows-1252・utf-16le と同じ。WHATWG Encoding)
// ---------------------------------------------------------------------------------------------
const W1252: [u16; 32] = [0x20ac, 0x0081, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0160, 0x2039, 0x0152, 0x008d, 0x017d, 0x008f,
    0x0090, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, 0x009d, 0x017e, 0x0178];
fn latin(a: &[u8]) -> String {   // Windows-1252 のバイト列を文字列にする
    a.iter().map(|&c| if (0x80..0xa0).contains(&c) { char::from_u32(W1252[(c - 0x80) as usize] as u32).unwrap() } else { c as char }).collect()
}
/// Shift_JIS を読む。fatal なら誤りのとき None (【変更 0.9771】読み方と表は jsutil.rs の 1 か所)
fn sjis(a: &[u8], fatal: bool) -> Option<String> { crate::base::jsutil::sjis_decode_opt(a, fatal) }
fn utf16le(a: &[u8]) -> String {   // UTF-16LE のバイト列を文字列にする
    let u: Vec<u16> = a.chunks(2).map(|c| if c.len() == 2 { u16::from_le_bytes([c[0], c[1]]) } else { 0xfffd }).collect();
    String::from_utf16_lossy(&u)
}
fn is_ctrl(c: char) -> bool { matches!(c as u32, 0..=8 | 0x0b | 0x0c | 0x0e..=0x1f | 0x7f) }   // SVG に書けない制御文字か
fn no_ctrl(s: &str) -> String { s.chars().filter(|c| !is_ctrl(*c)).collect() }   // 制御文字を除く
fn js_space(c: char) -> bool { matches!(c as u32, 9..=13 | 0x20 | 0xa0 | 0x1680 | 0x2000..=0x200a | 0x2028 | 0x2029 | 0x202f | 0x205f | 0x3000 | 0xfeff) }   // JS の空白文字か
fn esc(s: &str) -> String {   // XML の特殊文字を逃がす
    let mut o = String::with_capacity(s.len());
    for c in s.chars() { match c { '&' => o.push_str("&amp;"), '<' => o.push_str("&lt;"), '>' => o.push_str("&gt;"), '"' => o.push_str("&quot;"), '\'' => o.push_str("&#39;"), _ => o.push(c) } }
    o
}
fn json_str(o: &mut String, s: &str) {   // JSON の引用符つきの文字列にして足す
    o.push('"');
    for c in s.chars() {
        match c { '"' => o.push_str("\\\""), '\\' => o.push_str("\\\\"), c if (c as u32) < 0x20 => { let _ = write!(o, "\\u{:04x}", c as u32); } _ => o.push(c) }
    }
    o.push('"');
}
fn hex2(v: u32) -> String { format!("{:02x}", v & 255) }   // 下位 8 ビットを 16 進 2 桁にする

// ---------------------------------------------------------------------------------------------
// 読み (範囲の外は前の TypeScript の DataView と同じく例外)
// ---------------------------------------------------------------------------------------------
struct V<'a> { b: &'a [u8], base: usize, len: usize }   // 範囲を決めて読む読み手 (範囲の外は例外)
impl V<'_> {
    fn at(&self, p: i64, n: usize) -> R<usize> { if p < 0 || p as usize + n > self.len { Err(Throw) } else { Ok(self.base + p as usize) } }   // 位置 p から n バイト読めるか確かめて実際の位置を返す (範囲外は失敗)
    fn u16(&self, p: i64) -> R<u32> { let o = self.at(p, 2)?; Ok(u16::from_le_bytes([self.b[o], self.b[o + 1]]) as u32) }   // 位置 p の符号なし 16 ビット (リトルエンディアン)
    fn i16(&self, p: i64) -> R<i64> { let o = self.at(p, 2)?; Ok(i16::from_le_bytes([self.b[o], self.b[o + 1]]) as i64) }   // 位置 p の符号つき 16 ビット
    fn u32(&self, p: i64) -> R<u32> { let o = self.at(p, 4)?; Ok(u32::from_le_bytes(self.b[o..o + 4].try_into().unwrap())) }   // 位置 p の符号なし 32 ビット
    fn i32(&self, p: i64) -> R<i64> { let o = self.at(p, 4)?; Ok(i32::from_le_bytes(self.b[o..o + 4].try_into().unwrap()) as i64) }   // 位置 p の符号つき 32 ビット
    fn f32(&self, p: i64) -> R<f64> { let o = self.at(p, 4)?; Ok(f32::from_le_bytes(self.b[o..o + 4].try_into().unwrap()) as f64) }   // 位置 p の 32 ビット浮動小数
}
fn matchs(b: &[u8], p: usize, s: &[u8]) -> bool { p + s.len() <= b.len() && &b[p..p + s.len()] == s }   // b の位置 p が s と一致するか

/// 図の値 (SVG 以外の JSON) と SVG
pub(crate) struct Vector { json: String, pub(crate) svg: String, pub(crate) w: f64, pub(crate) h: f64 }   // 【変更 0.10731】w・h: 幅・高さ (jtd_read.rs が EMF の絵の大きさに使う)
/// 結果の置き場: [SVG (UTF-8)][JSON][JSON の長さ u32]。SVG は写さずにそのまま置く (大きな画像の入った図で写しを減らすため)
fn put_result(v: Vector) { set_result(vector_bytes(v)); }
/// 【追加 0.10731】put_result の置き場の形のバイト列 (jtd_read.rs も使う)
pub(crate) fn vector_bytes(v: Vector) -> Vec<u8> {
    let mut out = v.svg.into_bytes();
    out.reserve_exact(v.json.len() + 4);
    out.extend_from_slice(v.json.as_bytes());
    out.extend_from_slice(&(v.json.len() as u32).to_le_bytes());
    out
}
fn finish(r: R<Option<Vector>>) -> u32 {   // 結果を JS に返す (失敗 2・図なし 0・図あり 1)
    match r { Err(_) => 2, Ok(None) => 0, Ok(Some(v)) => { put_result(v); 1 } }
}
/// SVG の部品を書く所 (部品の数も数える)
struct Out { s: String, n: usize }
impl Out {
    fn add(&mut self, x: String) { self.s.push_str(&x); self.n += 1; }   // SVG の部品を足して数を 1 増やす
}

// ---------------------------------------------------------------------------------------------
// EMF (office-core/jtd/entry.ts の emfSvg)
// ---------------------------------------------------------------------------------------------
#[derive(Clone)]
struct EFont { name: String, height: i64, weight: i64, italic: bool }   // EMF の書体 (名前・高さ・太さ・斜体)
#[derive(Clone)]
enum EObj { Brush(String), Pen(String, i64), Font(EFont) }   // EMF の描く道具 (Brush 塗り・Pen 線と太さ・Font 書体)
#[derive(Clone)]
struct EState { matrix: [f64; 6], brush: String, pen: String, pen_width: i64, font: Option<EFont>, text_color: String, align: u32, fill_rule: &'static str, arc_cw: bool }   // EMF の描く状態 (変換・塗り・線・書体・文字の色と揃え・塗り方・弧の向き)

fn emf_color(n: u32) -> String { format!("#{}{}{}", hex2(n), hex2(n >> 8), hex2(n >> 16)) }   // EMF の色 (0x00BBGGRR) を #rrggbb にする

pub(crate) fn emf(b: &[u8], start: i64, length: i64, max_records: f64, more: bool) -> R<Option<Vector>> {   // EMF (start から length バイト) を SVG の図 (Vector) にする。見出し・境界・記録の数を確かめ、記録を順に読んで線・面・文字・画像・変換の状態を描く。合わなければ None
    let l = lim();
    let end = start + length;
    if length < 108 || start < 0 || end > b.len() as i64 { return Ok(None); }
    let ev = V { b, base: start as usize, len: length as usize };
    let (i_, u_) = (|p: i64| ev.i32(p), |p: i64| ev.u32(p));
    if u_(0)? != 1 || !matchs(b, start as usize + 40, b" EMF") || u_(48)? as i64 != length { return Ok(None); }
    let header_size = u_(4)? as i64; let record_count = u_(52)? as f64;
    if header_size < 88 || header_size > length || record_count < 2.0 || record_count > max_records { return Ok(None); }
    let bounds = [i_(8)?, i_(12)?, i_(16)?, i_(20)?];
    let width = bounds[2] - bounds[0] + 1; let height = bounds[3] - bounds[1] + 1;
    if width <= 0 || height <= 0 || width as f64 > l.draw_side || height as f64 > l.draw_side { return Ok(None); }
    let frame = [i_(24)?, i_(28)?, i_(32)?, i_(36)?];
    let mut objects: HashMap<u32, EObj> = HashMap::new();
    let mut stack: Vec<EState> = Vec::new();
    let mut parts = String::with_capacity(4096);
    let _ = write!(parts, "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"{} {} {} {}\" width=\"{}\" height=\"{}\">", bounds[0], bounds[1], width, height, width, height);
    let mut texts: Vec<String> = Vec::new();
    let mut unsupported: Vec<u32> = Vec::new();
    let add = |u: &mut Vec<u32>, t: u32| if !u.contains(&t) { u.push(t) };
    let identity = [1.0, 0.0, 0.0, 1.0, 0.0, 0.0];
    let mul = |a: &[f64; 6], c: &[f64; 6]| [a[0] * c[0] + a[2] * c[1], a[1] * c[0] + a[3] * c[1], a[0] * c[2] + a[2] * c[3], a[1] * c[2] + a[3] * c[3], a[0] * c[4] + a[2] * c[5] + a[4], a[1] * c[4] + a[3] * c[5] + a[5]];
    let mut st = EState { matrix: identity, brush: "#ffffff".into(), pen: "#000000".into(), pen_width: 1, font: None, text_color: "#000000".into(), align: 0, fill_rule: "evenodd", arc_cw: false };
    let mut p: i64 = 0; let mut count: f64 = 0.0; let mut eof = false;
    let mut pos: [i64; 2] = [0, 0];
    let transform = |st: &EState| format!("transform=\"matrix({})\"", st.matrix.iter().map(|v| jsnum(*v)).collect::<Vec<_>>().join(" "));
    let sw = |st: &EState| if st.pen_width > 0 { format!("stroke-width=\"{}\"", st.pen_width) } else { "stroke-width=\"1\" vector-effect=\"non-scaling-stroke\"".to_string() };
    while p + 8 <= length {
        let typ = u_(p)?; let size = u_(p + 4)? as i64;
        count += 1.0;
        if size < 8 || size % 4 != 0 || p + size > length || count > record_count { return Ok(None); }
        let need = |n: i64| size >= n;
        let more_list: &[u32] = &[28, 58, 70, 98, 59, 60, 61, 62, 65, 75, 48, 30, 67, 68];
        let less_list: &[u32] = &[28, 58, 70, 98];
        if typ == 1 { if p != 0 || size != header_size { return Ok(None); } }
        else if typ == 14 { if size < 20 || p + size != length { return Ok(None); } eof = true; }
        else if typ == 33 { if stack.len() >= 64 { return Ok(None); } stack.push(st.clone()); }
        else if typ == 34 { if !need(12) || i_(p + 8)? != -1 || stack.is_empty() { return Ok(None); } st = stack.pop().unwrap(); }
        else if typ == 35 || typ == 36 {
            if !need(if typ == 35 { 32 } else { 36 }) { return Ok(None); }
            let mut m = [0.0; 6];
            for (k, v) in m.iter_mut().enumerate() { *v = ev.f32(p + 8 + k as i64 * 4)?; }
            if m.iter().any(|n| !n.is_finite() || n.abs() > 1e7) { return Ok(None); }
            let mode = if typ == 35 { 4 } else { u_(p + 32)? };
            if mode == 1 { st.matrix = identity; } else if mode == 2 { st.matrix = mul(&st.matrix, &m); } else if mode == 3 { st.matrix = mul(&m, &st.matrix); } else if mode == 4 { st.matrix = m; } else { return Ok(None); }
            if st.matrix.iter().any(|n| !n.is_finite() || n.abs() > 1e8) { return Ok(None); }
        } else if typ == 39 {
            if !need(24) { return Ok(None); }
            if u_(p + 12)? != 0 && u_(p + 12)? != 1 { add(&mut unsupported, typ); }
            let c = if u_(p + 12)? == 1 { "none".to_string() } else { emf_color(u_(p + 16)?) };
            objects.insert(u_(p + 8)?, EObj::Brush(c));
        } else if typ == 95 {
            if !need(52) { return Ok(None); }
            if (u_(p + 28)? & 15) != 0 || u_(p + 36)? != 0 { add(&mut unsupported, typ); }
            objects.insert(u_(p + 8)?, EObj::Pen(emf_color(u_(p + 40)?), u_(p + 32)? as i64));
        } else if typ == 93 || typ == 94 {
            if !need(12) { return Ok(None); }
            add(&mut unsupported, typ);
            objects.insert(u_(p + 8)?, EObj::Brush("#999999".into()));
        } else if typ == 82 {
            if !need(104) { return Ok(None); }
            let o = start as usize + p as usize;
            let full = utf16le(&b[o + 40..o + 104]);
            let name = full.split('\0').next().unwrap_or("").to_string();
            if i_(p + 20)? != 0 || i_(p + 24)? != 0 { add(&mut unsupported, typ); }
            objects.insert(u_(p + 8)?, EObj::Font(EFont { name, height: i_(p + 12)?.abs(), weight: i_(p + 28)?, italic: b[o + 32] != 0 }));
        } else if typ == 37 {
            if !need(12) { return Ok(None); }
            let id = u_(p + 8)?;
            if id >= 0x8000_0000 {
                match id - 0x8000_0000 {
                    0 => st.brush = "#ffffff".into(), 4 => st.brush = "#000000".into(), 5 => st.brush = "none".into(),
                    6 => { st.pen = "#ffffff".into(); st.pen_width = 1; } 7 => { st.pen = "#000000".into(); st.pen_width = 1; } 8 => st.pen = "none".into(),
                    14 => st.font = None, _ => add(&mut unsupported, 37),
                }
            } else {
                match objects.get(&id) { None => return Ok(None), Some(EObj::Brush(c)) => st.brush = c.clone(), Some(EObj::Pen(c, w)) => { st.pen = c.clone(); st.pen_width = *w; } Some(EObj::Font(f)) => st.font = Some(f.clone()) }
            }
        } else if typ == 40 { if !need(12) { return Ok(None); } objects.remove(&u_(p + 8)?); }
        else if typ == 19 { if !need(12) { return Ok(None); } st.fill_rule = if u_(p + 8)? == 1 { "evenodd" } else { "nonzero" }; }
        else if typ == 22 { if !need(12) { return Ok(None); } st.align = u_(p + 8)?; }
        else if typ == 24 { if !need(12) { return Ok(None); } st.text_color = emf_color(u_(p + 8)?); }
        else if typ == 86 {
            if !need(28) { return Ok(None); }
            let n = u_(p + 24)? as i64;
            if n < 2 || n as f64 > l.poly_items || 28 + n * 4 > size { return Ok(None); }
            let mut pts = Vec::with_capacity(n as usize);
            for i in 0..n { pts.push(format!("{},{}", ev.i16(p + 28 + i * 4)?, ev.i16(p + 30 + i * 4)?)); }
            let _ = write!(parts, "<polygon points=\"{}\" {} fill=\"{}\" fill-rule=\"{}\" stroke=\"{}\" stroke-width=\"{}\" stroke-linejoin=\"round\"/>", pts.join(" "), transform(&st), st.brush, st.fill_rule, st.pen, st.pen_width);
        } else if more && typ == 84 && need(76) && (u_(p + 52)? & 16) == 0 && st.font.is_some() && u_(p + 44)? > 0 && u_(p + 44)? as f64 <= l.poly_items && u_(p + 48)? >= 76 && u_(p + 48)? as i64 + u_(p + 44)? as i64 * 2 <= size {
            let n = u_(p + 44)? as usize; let offset = u_(p + 48)? as usize;
            let o = start as usize + p as usize + offset;
            let text = utf16le(&b[o..o + n * 2]);
            texts.push(text.clone());
            let font = st.font.clone().unwrap(); let al = st.align;
            let anchor = if (al & 6) == 6 { "middle" } else if (al & 6) == 2 { "end" } else { "start" };
            let base = if (al & 24) == 24 { "alphabetic" } else if (al & 8) != 0 { "text-after-edge" } else { "text-before-edge" };
            let fh = if font.height > 0 && font.height as f64 <= l.font_height { font.height } else { 12 };
            let fw = { let w = if font.weight != 0 { font.weight } else { 400 }; w.clamp(100, 900) };
            let _ = write!(parts, "<text {} x=\"{}\" y=\"{}\" text-anchor=\"{}\" dominant-baseline=\"{}\" font-family=\"{}, sans-serif\" font-size=\"{}\" font-weight=\"{}\" font-style=\"{}\" fill=\"{}\" xml:space=\"preserve\">{}</text>",
                transform(&st), i_(p + 36)?, i_(p + 40)?, anchor, base, esc(&font.name), fh, fw, if font.italic { "italic" } else { "normal" }, st.text_color, esc(&text));
        } else if more && [85, 87, 88, 89, 91, 90].contains(&typ) && need(28) {
            let poly = typ == 91 || typ == 90;
            let np = if poly { u_(p + 24)? as i64 } else { 1 };
            let n = u_(p + if poly { 28 } else { 24 })? as i64;
            let q0 = p + if poly { 32 + np * 4 } else { 28 };
            if n > 0 && n as f64 <= l.poly_points && np > 0 && np as f64 <= l.poly_items && q0 - p + n * 4 <= size {
                let pt = |i: i64| -> R<String> { Ok(format!("{},{}", ev.i16(q0 + i * 4)?, ev.i16(q0 + i * 4 + 2)?)) };
                let mut d = String::new();
                if typ == 85 || typ == 88 {
                    d = if typ == 88 { format!("M{},{} C", pos[0], pos[1]) } else { format!("M{} C", pt(0)?) };
                    for i in (if typ == 88 { 0 } else { 1 })..n { d.push(' '); d.push_str(&pt(i)?); }
                    if typ == 88 && n >= 1 { pos = [ev.i16(q0 + (n - 1) * 4)?, ev.i16(q0 + (n - 1) * 4 + 2)?]; }
                } else if typ == 87 || typ == 89 {
                    d = if typ == 89 { format!("M{},{} L", pos[0], pos[1]) } else { "M".into() };
                    let mut a = Vec::with_capacity(n as usize); for i in 0..n { a.push(pt(i)?); }
                    d.push_str(&a.join(" L"));
                    if typ == 89 { pos = [ev.i16(q0 + (n - 1) * 4)?, ev.i16(q0 + (n - 1) * 4 + 2)?]; }
                } else {
                    let mut k = 0;
                    for j in 0..np {
                        let c = u_(p + 32 + j * 4)? as i64;
                        if c < 1 || k + c > n { break; }
                        let mut a = Vec::with_capacity(c as usize); for i in 0..c { a.push(pt(k + i)?); }
                        d.push('M'); d.push_str(&a.join(" L")); if typ == 91 { d.push_str(" Z"); }
                        k += c;
                    }
                }
                let fill = if typ == 91 { st.brush.clone() } else { "none".into() };
                let _ = write!(parts, "<path d=\"{}\" {} fill=\"{}\" fill-rule=\"{}\" stroke=\"{}\" {} stroke-linejoin=\"round\"/>", d, transform(&st), fill, st.fill_rule, st.pen, sw(&st));
            } else { add(&mut unsupported, typ); }
        } else if more && (typ == 42 || typ == 43) && need(24) {
            let (x0, y0, x1, y1) = (i_(p + 8)?, i_(p + 12)?, i_(p + 16)?, i_(p + 20)?);
            if typ == 42 {
                let _ = write!(parts, "<ellipse cx=\"{}\" cy=\"{}\" rx=\"{}\" ry=\"{}\" {} fill=\"{}\" stroke=\"{}\" {}/>", jsnum((x0 + x1) as f64 / 2.0), jsnum((y0 + y1) as f64 / 2.0), jsnum((x1 - x0).abs() as f64 / 2.0), jsnum((y1 - y0).abs() as f64 / 2.0), transform(&st), st.brush, st.pen, sw(&st));
            } else {
                let _ = write!(parts, "<rect x=\"{}\" y=\"{}\" width=\"{}\" height=\"{}\" {} fill=\"{}\" stroke=\"{}\" {}/>", x0.min(x1), y0.min(y1), (x1 - x0).abs(), (y1 - y0).abs(), transform(&st), st.brush, st.pen, sw(&st));
            }
        } else if more && (typ == 45 || typ == 46 || typ == 47) && need(40) {
            let (le, to, ri, bo) = (i_(p + 8)? as f64, i_(p + 12)? as f64, i_(p + 16)? as f64, i_(p + 20)? as f64);
            let (cx, cy, rx, ry) = ((le + ri) / 2.0, (to + bo) / 2.0, (ri - le).abs() / 2.0, (bo - to).abs() / 2.0);
            if rx > 0.0 && ry > 0.0 {
                let pp = |a: f64| format!("{},{}", f2(cx + rx * cos(a)), f2(cy + ry * sin(a)));
                let a0 = atan2((i_(p + 28)? as f64 - cy) / ry, (i_(p + 24)? as f64 - cx) / rx);
                let a1 = atan2((i_(p + 36)? as f64 - cy) / ry, (i_(p + 32)? as f64 - cx) / rx);
                let mut d = if st.arc_cw { a1 - a0 } else { a0 - a1 };
                while d <= 0.0 { d += 2.0 * std::f64::consts::PI; }
                let sweep = if st.arc_cw { 1 } else { 0 };
                let half = if st.arc_cw { a0 + std::f64::consts::PI } else { a0 - std::f64::consts::PI };
                let rr = format!("{},{}", f2(rx), f2(ry));
                let mut path = if pp(a0) == pp(a1) { format!("M{} A{} 0 0 {} {} A{} 0 0 {} {}", pp(a0), rr, sweep, pp(half), rr, sweep, pp(a0)) }
                    else { format!("M{} A{} 0 {} {} {}", pp(a0), rr, if d > std::f64::consts::PI { 1 } else { 0 }, sweep, pp(a1)) };
                if typ == 47 { let _ = write!(path, " L{},{} Z", f2(cx), f2(cy)); } else if typ == 46 { path.push_str(" Z"); }
                let _ = write!(parts, "<path d=\"{}\" {} fill=\"{}\" stroke=\"{}\" {}/>", path, transform(&st), if typ == 45 { "none".to_string() } else { st.brush.clone() }, st.pen, sw(&st));
            }
        } else if more && typ == 57 && need(12) { st.arc_cw = u_(p + 8)? == 2; }
        else if more && typ == 27 && need(16) { pos = [i_(p + 8)?, i_(p + 12)?]; }
        else if more && typ == 54 && need(16) {
            let (x, y) = (i_(p + 8)?, i_(p + 12)?);
            let _ = write!(parts, "<line x1=\"{}\" y1=\"{}\" x2=\"{}\" y2=\"{}\" {} stroke=\"{}\" {}/>", pos[0], pos[1], x, y, transform(&st), st.pen, sw(&st));
            pos = [x, y];
        } else if more && typ == 38 && need(28) {
            let c = if (u_(p + 12)? & 15) == 5 { "none".to_string() } else { emf_color(u_(p + 24)?) };
            objects.insert(u_(p + 8)?, EObj::Pen(c, i_(p + 16)?));
        } else if typ == 84 {
            if !need(76) { return Ok(None); }
            let (n, offset, flags, dx) = (u_(p + 44)? as i64, u_(p + 48)? as i64, u_(p + 52)?, u_(p + 72)? as i64);
            if n as f64 > l.poly_items || offset < 76 || offset + n * 2 > size || (dx != 0 && (dx < 76 || dx + n * 4 > size)) { return Ok(None); }
            if flags & 16 != 0 { add(&mut unsupported, typ); p += size; continue; }
            let o = start as usize + (p + offset) as usize;
            let text = utf16le(&b[o..o + n as usize * 2]);
            texts.push(text.clone());
            if flags != 0 || st.align != 24 || st.font.is_none() || u_(p + 24)? != 2 { add(&mut unsupported, typ); p += size; continue; }
            let mut x = i_(p + 36)?; let mut xs: Vec<String> = Vec::new();
            for i in 0..n { xs.push(x.to_string()); if dx != 0 { x += i_(p + dx + i * 4)?; } }
            let font = st.font.clone().unwrap();
            if font.height <= 0 || font.height as f64 > l.font_height { return Ok(None); }
            let xattr = if dx != 0 { xs.join(" ") } else { i_(p + 36)?.to_string() };
            let _ = write!(parts, "<text {} x=\"{}\" y=\"{}\" font-family=\"{}, sans-serif\" font-size=\"{}\" font-weight=\"{}\" font-style=\"{}\" fill=\"{}\" xml:space=\"preserve\">{}</text>",
                transform(&st), xattr, i_(p + 40)?, esc(&font.name), font.height, font.weight.clamp(100, 900), if font.italic { "italic" } else { "normal" }, st.text_color, esc(&text));
        } else if typ == 76 {
            if !need(100) { return Ok(None); }
            if u_(p + 40)? != 0x00aa_0029 { add(&mut unsupported, typ); }
        } else if typ == 10 || typ == 12 { if !need(16) { return Ok(None); } if i_(p + 8)? != 0 || i_(p + 12)? != 0 { add(&mut unsupported, typ); } }
        else if typ == 18 { if !need(12) { return Ok(None); } if u_(p + 8)? != 1 { add(&mut unsupported, typ); } }
        else if !(if more { more_list } else { less_list }).contains(&typ) { add(&mut unsupported, typ); }
        p += size;
    }
    if !eof || p != length || count != record_count || !stack.is_empty() { return Ok(None); }
    parts.push_str("</svg>");
    let svg = parts;
    let mut j = String::new();
    let _ = write!(j, "{{\"format\":\"emf\",\"byteStart\":{},\"byteEnd\":{},\"width\":{},\"height\":{},\"frame\":[{},{},{},{}],\"texts\":[", start, end, width, height, frame[0], frame[1], frame[2], frame[3]);
    for (k, t) in texts.iter().enumerate() { if k > 0 { j.push(','); } json_str(&mut j, t); }
    j.push_str("],\"unsupportedRecords\":[");
    j.push_str(&unsupported.iter().map(|v| v.to_string()).collect::<Vec<_>>().join(","));
    j.push_str("],\"approximate\":true}");
    Ok(Some(Vector { json: j, svg, w: width as f64, h: height as f64 }))
}

// ---------------------------------------------------------------------------------------------
// WMF (office-core/jtd/entry.ts の wmfSvg)
// ---------------------------------------------------------------------------------------------
#[derive(Clone)]
struct WPen { c: String, w: i64, s: u32 }   // WMF の線 (色・太さ・形)
#[derive(Clone)]
struct WBrush { c: String, s: u32 }   // WMF の塗り (色・形)
#[derive(Clone)]
struct WFont { h: i64, esc: i64, w: i64, it: bool, cs: u8, name: String }   // WMF の書体 (高さ・傾き・太さ・斜体・文字コード・名前)
#[derive(Clone)]
enum WObj { Pen(WPen), Brush(WBrush), Font(WFont), Other }   // WMF の描く道具
#[derive(Clone)]
struct WState { org: [i64; 2], ext: Option<[i64; 2]>, vorg: [i64; 2], vext: Option<[i64; 2]>, pen: WPen, brush: WBrush, font: Option<WFont>, align: u32, text: String, fill: &'static str, pos: [i64; 2], rop: u32, clip: Option<[f64; 4]> }   // rop: 塗りの重ね方 (SetROP2。【追加 0.12531】)。clip: 切り抜きの矩形 (SVG の座標で x・y・幅・高さ。【追加 0.12581】)
struct Img { at: usize, len: usize, hdr: [u8; 14], w: i64, h: i64, up: bool }   // at・len: DIB の範囲 (BMP の頭 hdr を付けて base64 にする)

pub(crate) fn wmf(b: &[u8]) -> R<Option<Vector>> {   // 一太郎などが包んだ WMF (METAFILE の包み) を SVG の図にする。大きさの上限と WMFC の分割を確かめ、命令を順に描く (描けない命令は番号を集めて知らせる)
    let l = lim();
    if b.len() < 72 || b.len() as f64 > l.wmf_wrap || !matchs(b, 0, b"METAFILE") { return Ok(None); }
    let v = V { b, base: 0, len: b.len() };
    if v.u16(48)? != 1 || v.u16(50)? != 9 { return Ok(None); }
    if v.u16(70)? == 0x626 && matchs(b, 76, b"WMFC") { return Ok(None); }
    let ext_w = v.u32(36)? as f64; let ext_h = v.u32(40)? as f64;
    if !(ext_w > 0.0 && ext_h > 0.0 && ext_w <= l.wmf_extent && ext_h <= l.wmf_extent) { return Ok(None); }
    let end = (b.len() as i64).min(48 + v.u32(54)? as i64 * 2);
    let w_px = ext_w / 100.0 * 96.0 / 25.4; let h_px = ext_h / 100.0 * 96.0 / 25.4;
    let mut parts = Out { s: String::with_capacity(b.len() / 3 * 4 + 4096), n: 0 };   // 画像の base64 が入っても足りる大きさ
    let _ = write!(parts.s, "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 {} {}\" width=\"{}\" height=\"{}\" preserveAspectRatio=\"none\" overflow=\"hidden\">", jsnum(ext_w), jsnum(ext_h), f2(w_px), f2(h_px));
    let mut texts: Vec<String> = Vec::new();
    let mut unsupported: Vec<u32> = Vec::new();
    let add = |u: &mut Vec<u32>, t: u32| if !u.contains(&t) { u.push(t) };
    let mut objs: Vec<Option<WObj>> = Vec::new();
    let mut free: BinaryHeap<Reverse<usize>> = BinaryHeap::new();
    let mut full = false;
    let color = |p: i64| -> String { let p = p as usize; format!("#{}{}{}", hex2(b[p] as u32), hex2(b[p + 1] as u32), hex2(b[p + 2] as u32)) };
    let mut st = WState { org: [0, 0], ext: None, vorg: [0, 0], vext: None, pen: WPen { c: "#000000".into(), w: 0, s: 0 }, brush: WBrush { c: "#ffffff".into(), s: 0 }, font: None, align: 0, text: "#000000".into(), fill: "evenodd", pos: [0, 0], rop: 13, clip: None };
    let mut stack: Vec<WState> = Vec::new();
    let mut vref: Option<[i64; 2]> = None;
    // 座標の換算 (前の X・Y・kx・ky と同じ式・同じ順の計算)
    fn ee(st: &WState) -> [f64; 2] { match st.ext { Some(e) => [e[0] as f64, e[1] as f64], None => [1.0, 1.0] } }
    fn vr(vref: &Option<[i64; 2]>) -> [f64; 2] { match vref { Some(e) => [e[0] as f64, e[1] as f64], None => [1.0, 1.0] } }   // 表示範囲の参照値 (無ければ 1,1) を数にする
    let kx = |st: &WState, vref: &Option<[i64; 2]>| match st.vext { Some(ve) => ve[0] as f64 / ee(st)[0] * ext_w / vr(vref)[0], None => ext_w / ee(st)[0] };
    let ky = |st: &WState, vref: &Option<[i64; 2]>| match st.vext { Some(ve) => ve[1] as f64 / ee(st)[1] * ext_h / vr(vref)[1], None => ext_h / ee(st)[1] };
    let xx = |st: &WState, vref: &Option<[i64; 2]>, x: i64| match st.vext { Some(ve) => ((x - st.org[0]) as f64 * ve[0] as f64 / ee(st)[0] + st.vorg[0] as f64) * ext_w / vr(vref)[0], None => (x - st.org[0] + st.vorg[0]) as f64 * ext_w / ee(st)[0] };
    let yy = |st: &WState, vref: &Option<[i64; 2]>, y: i64| match st.vext { Some(ve) => ((y - st.org[1]) as f64 * ve[1] as f64 / ee(st)[1] + st.vorg[1] as f64) * ext_h / vr(vref)[1], None => (y - st.org[1] + st.vorg[1]) as f64 * ext_h / ee(st)[1] };
    let stroke_attr = |st: &WState, vref: &Option<[i64; 2]>| -> String {
        let pn = &st.pen;
        if pn.s == 5 { return " stroke=\"none\"".into(); }
        let w = (pn.w as f64 * kx(st, vref).abs()).max(15.0);
        let dash: Option<&[f64]> = match pn.s { 1 => Some(&[6.0, 3.0]), 2 => Some(&[1.5, 3.0]), 3 => Some(&[6.0, 3.0, 1.5, 3.0]), 4 => Some(&[6.0, 3.0, 1.5, 3.0, 1.5, 3.0]), _ => None };
        let ds = match dash { Some(d) => format!(" stroke-dasharray=\"{}\"", d.iter().map(|x| f2(x * w)).collect::<Vec<_>>().join(" ")), None => String::new() };
        format!(" stroke=\"{}\" stroke-width=\"{}\"{} stroke-linejoin=\"round\" stroke-linecap=\"round\"", pn.c, f2(w), ds)
    };
    let fill_attr = |st: &WState| -> String {
        let br = &st.brush;
        match br.s { 1 => " fill=\"none\"".into(), 2 => format!(" fill=\"{}\" fill-opacity=\"0.35\"", br.c), 3 => " fill=\"#999999\" fill-opacity=\"0.3\"".into(), 4 if st.rop == 9 => " fill=\"none\"".into(), _ => format!(" fill=\"{}\"", br.c) }
    };
    let dib_url = |o: i64, lim_: i64| -> R<Option<Img>> {
        if o + 40 > lim_ { return Ok(None); }
        let hs = v.u32(o)? as i64; let w = v.i32(o + 4)?; let hh = v.i32(o + 8)?; let bits = v.u16(o + 14)? as i64; let comp = v.u32(o + 16)? as i64; let size_image = v.u32(o + 20)? as i64; let used = v.u32(o + 32)? as i64;
        let h = hh.abs();
        if !(40..=124).contains(&hs) || w <= 0 || h == 0 || (w as f64) * (h as f64) > l.image_pixels || ![1, 4, 8, 16, 24, 32].contains(&bits) || comp > 3 { return Ok(None); }
        let colors = if bits <= 8 { if used != 0 && used <= 1 << bits { used } else { 1 << bits } } else { 0 };
        let head = hs + if comp == 3 && hs == 40 { 12 } else { 0 } + colors * 4;
        let len = if comp == 1 || comp == 2 { size_image } else { ((w as f64 * bits as f64) / 32.0).ceil() as i64 * 4 * h };
        if len == 0 || o + head + len > lim_ || (head + len) as f64 > l.dib_bytes { return Ok(None); }
        let mut hdr = [0u8; 14];
        let total = (14 + head + len) as u32;
        hdr[0] = 0x42; hdr[1] = 0x4d; hdr[2..6].copy_from_slice(&total.to_le_bytes()); hdr[10..14].copy_from_slice(&((14 + head) as u32).to_le_bytes());
        Ok(Some(Img { at: o as usize, len: (head + len) as usize, hdr, w, h, up: hh > 0 }))
    };
    let is_sjis = |st: &WState, a: &[u8]| -> bool {
        let cs = match &st.font { Some(f) => f.cs, None => 1 };
        if cs == 128 || cs == 1 { return true; }
        if cs != 0 || !a.iter().any(|&x| x >= 0x80) { return false; }
        // 【追加 0.13271】高いバイトがどれも 0xC0 以上 (欧文のアクセント付きの字) なら欧文。日本語は 0x80〜0xBF のバイトをまず含む
        if !a.iter().any(|&x| (0x80..0xC0).contains(&x)) { return false; }
        sjis(a, true).is_some()
    };
    let decode = |st: &WState, a: &[u8]| -> String { if is_sjis(st, a) { sjis(a, false).unwrap() } else { latin(a) } };
    let mut p: i64 = 66; let mut count: f64 = 0.0; let mut eof = false; let mut truncated = false; let mut open: Option<[f64; 4]> = None;
    while p + 6 <= end {
        let size = v.u32(p)? as i64 * 2; let fn_ = v.u16(p + 4)?;
        count += 1.0;
        if size < 6 || p + size > end || count > l.wmf_records { return Ok(None); }
        if parts.n as f64 >= l.svg_parts { truncated = true; break; }
        let q = p + 6;
        let need = |n: i64| size >= 6 + n;
        if fn_ == 0 { eof = true; break; }
        let drawable = st.ext.is_some();
        // 【追加 0.12581】切り抜き (IntersectClipRect・SelectClipRegion) が変わっていたら、描く記録の前で、切り抜きの入れ物 (はみ出しを隠す入れ子の svg) を開け直す。
        // 0.12531 までは切り抜きを読まず、切り抜きの外の絵もそのまま出していた (見本の WMF の図 2,011 個のうち 1,009 個に切り抜きがあり、絵が変わるのは 39 個)
        if st.clip != open && matches!(fn_, 0x0213 | 0x0324 | 0x0325 | 0x0538 | 0x041b | 0x0418 | 0x061c | 0x0817 | 0x081a | 0x0830 | 0x041f | 0x0521 | 0x0a32 | 0x0b41 | 0x0f43 | 0x0940 | 0x061d) {
            if open.is_some() { parts.s.push_str("</svg>"); }
            if let Some(c) = st.clip { let _ = write!(parts.s, "<svg x=\"{0}\" y=\"{1}\" width=\"{2}\" height=\"{3}\" viewBox=\"{0} {1} {2} {3}\" overflow=\"hidden\">", f2(c[0]), f2(c[1]), f2(c[2]), f2(c[3])); }
            open = st.clip;
        }
        macro_rules! put { ($o:expr) => {{ let k = match free.pop() { Some(Reverse(k)) => k, None => objs.len() }; if k >= 65535 { full = true; } else { if k == objs.len() { objs.push(Some($o)); } else { objs[k] = Some($o); } } }} }
        let i16 = |o: i64| v.i16(o); let u16 = |o: i64| v.u16(o);
        match fn_ {
            0x020b => if need(4) { st.org = [i16(q + 2)?, i16(q)?]; },
            0x020c => if need(4) && i16(q)? != 0 && i16(q + 2)? != 0 { st.ext = Some([i16(q + 2)?, i16(q)?]); },
            0x020d => if need(4) { st.vorg = [i16(q + 2)?, i16(q)?]; },
            0x020e => if need(4) && i16(q)? != 0 && i16(q + 2)? != 0 { let ve = [i16(q + 2)?, i16(q)?]; st.vext = Some(ve); if vref.is_none() { vref = Some([ve[0].abs(), ve[1].abs()]); } },
            0x0104 => if need(2) { st.rop = u16(q)?; },   // 【追加 0.12531】SetROP2
            // 【追加 0.12581】IntersectClipRect (下・右・上・左): 今の切り抜きと重なる所だけを残す。幅か高さが 0 なら何も出ない
            0x0416 => if need(8) && drawable {
                let (y0, x0, y1, x1) = (yy(&st, &vref, i16(q + 4)?), xx(&st, &vref, i16(q + 6)?), yy(&st, &vref, i16(q)?), xx(&st, &vref, i16(q + 2)?));
                let mut r = [x0.min(x1), y0.min(y1), x0.max(x1), y0.max(y1)];
                if let Some(c) = st.clip { r = [r[0].max(c[0]), r[1].max(c[1]), r[2].min(c[0] + c[2]), r[3].min(c[1] + c[3])]; }
                st.clip = Some([r[0], r[1], (r[2] - r[0]).max(0.0), (r[3] - r[1]).max(0.0)]);
            } else { add(&mut unsupported, fn_); },
            // 【追加 0.12581】SelectClipRegion: 物の番号 0 は「切り抜きなし」に戻す (見本の 21,413 個すべてが 0)。領域を指す物は読まない
            0x012c => if need(2) && u16(q)? == 0 { st.clip = None; } else { add(&mut unsupported, fn_); },
            // 【追加 0.12581】PatBlt (重ね方 u32・高さ・幅・y・x): 今の塗りで四角を塗る (PATCOPY)。黒 (BLACKNESS)・白 (WHITENESS) で塗る形も。ほかの重ね方は読まない
            0x061d => if need(12) && drawable && matches!(v.u32(q)?, 0x00F00021 | 0x00000042 | 0x00FF0062) {
                let rop = v.u32(q)?;
                let (y, x) = (i16(q + 8)?, i16(q + 10)?);
                let (x0, y0, x1, y1) = (xx(&st, &vref, x), yy(&st, &vref, y), xx(&st, &vref, x + i16(q + 6)?), yy(&st, &vref, y + i16(q + 4)?));
                let fill = match rop { 0x42 => " fill=\"#000000\"".to_string(), 0x00FF0062 => " fill=\"#ffffff\"".to_string(), _ => fill_attr(&st) };
                if fill != " fill=\"none\"" { parts.add(format!("<rect x=\"{}\" y=\"{}\" width=\"{}\" height=\"{}\"{}/>", f2(x0.min(x1)), f2(y0.min(y1)), f2((x1 - x0).abs()), f2((y1 - y0).abs()), fill)); }
            } else { add(&mut unsupported, fn_); },
            0x0103 | 0x0107 | 0x0201 | 0x0102 | 0x0234 | 0x0035 | 0x0626 => {}
            0x00f7 => put!(WObj::Other),
            0x0106 => if need(2) { st.fill = if u16(q)? == 2 { "nonzero" } else { "evenodd" }; },
            0x012e => if need(2) { st.align = u16(q)?; },
            0x0209 => if need(4) { st.text = color(q); },
            0x001e => if stack.len() < 1000 { stack.push(st.clone()); },
            0x0127 => if need(2) {
                let mut k = i16(q)?;
                if k < 0 { while k < 0 && !stack.is_empty() { k += 1; st = stack.pop().unwrap(); } }
                else if k > 0 && k as usize <= stack.len() { st = stack[k as usize - 1].clone(); stack.truncate(k as usize - 1); }
            },
            0x02fa => if need(10) { put!(WObj::Pen(WPen { s: u16(q)? & 15, w: i16(q + 2)?.abs(), c: color(q + 6) })); },
            0x02fc => if need(8) { put!(WObj::Brush(WBrush { s: u16(q)?, c: color(q + 2) })); },
            // 【追加 0.12531】8×8・2 色の模様の塗り (DibCreatePatternBrush。見本の 677 個すべてがこの形) は、2 色を点の数の割合で混ぜた色で塗る
            // (0.12491 までは、どの模様も薄い灰色の半透明にして、読めない記録と数えていた)。ほかの形は前のまま
            0x0142 if need(84) && u16(q + 2)? == 0 && v.u32(q + 4)? == 40 && v.i32(q + 8)? == 8 && v.i32(q + 12)?.abs() == 8 && u16(q + 18)? == 1 && v.u32(q + 20)? == 0 => {
                let at = (q + 44) as usize;
                let on: u32 = (0..8).map(|r| b[at + 8 + r * 4].count_ones()).sum();
                let mix = |k: usize| (b[at + k] as u32 * (64 - on) + b[at + 4 + k] as u32 * on + 32) / 64;
                // 色 0 が黒・色 1 が白の模様を、重ね方 9 (R2_MASKPEN) で塗るのは、後から色を重ねるための型抜き。塗ると下の字や線が隠れるので塗らない (s = 4。PDF との見比べ)
                let bw = b[at..at + 3] == [0, 0, 0] && b[at + 4..at + 7] == [255, 255, 255];
                put!(WObj::Brush(WBrush { s: if bw { 4 } else { 0 }, c: format!("#{}{}{}", hex2(mix(2)), hex2(mix(1)), hex2(mix(0))) }));
            }
            0x0142 | 0x01f9 => { put!(WObj::Brush(WBrush { s: 3, c: "#999999".into() })); add(&mut unsupported, fn_); }
            0x02fb => if need(18) {
                let mut n = 0; while n < 32 && q + 18 + n < p + size && b[(q + 18 + n) as usize] != 0 { n += 1; }
                let raw = &b[(q + 18) as usize..(q + 18 + n) as usize];
                let cs = b[(q + 13) as usize];
                let name = no_ctrl(&if cs == 128 || cs == 1 { sjis(raw, false).unwrap() } else { latin(raw) });
                put!(WObj::Font(WFont { h: i16(q)?, esc: i16(q + 4)?, w: i16(q + 8)?, it: b[(q + 10) as usize] != 0, cs, name }));
            },
            0x06ff | 0x00f8 => put!(WObj::Other),
            0x012d => if need(2)
                && let Some(Some(o)) = objs.get(u16(q)? as usize) { match o { WObj::Pen(x) => st.pen = x.clone(), WObj::Brush(x) => st.brush = x.clone(), WObj::Font(x) => st.font = Some(x.clone()), WObj::Other => {} } },
            0x01f0 => if need(2) { let k = u16(q)? as usize; if let Some(Some(_)) = objs.get(k) { objs[k] = None; free.push(Reverse(k)); } },
            0x0214 => if need(4) { st.pos = [i16(q + 2)?, i16(q)?]; },
            0x0213 => if need(4) && drawable {
                let (x, y) = (i16(q + 2)?, i16(q)?);
                parts.add(format!("<line x1=\"{}\" y1=\"{}\" x2=\"{}\" y2=\"{}\"{}/>", f2(xx(&st, &vref, st.pos[0])), f2(yy(&st, &vref, st.pos[1])), f2(xx(&st, &vref, x)), f2(yy(&st, &vref, y)), stroke_attr(&st, &vref)));
                st.pos = [x, y];
            },
            0x0324 | 0x0325 => if need(2) && drawable {
                let n = i16(q)?;
                if n >= 2 && need(2 + n * 4) {
                    let pts = wpts(&v, &st, &vref, q + 2, n, &xx, &yy)?;
                    parts.add(if fn_ == 0x0324 { format!("<polygon points=\"{}\"{} fill-rule=\"{}\"{}/>", pts, fill_attr(&st), st.fill, stroke_attr(&st, &vref)) } else { format!("<polyline points=\"{}\" fill=\"none\"{}/>", pts, stroke_attr(&st, &vref)) });
                }
            },
            0x0538 => if need(2) && drawable {
                let k = u16(q)? as i64;
                if need(2 + k * 2) {
                    let mut o = q + 2 + k * 2; let mut d = String::new();
                    for i in 0..k {
                        let n = i16(q + 2 + i * 2)?;
                        if n < 2 || !need(o - q + n * 4) { d.clear(); break; }
                        d.push('M'); d.push_str(&wpts(&v, &st, &vref, o, n, &xx, &yy)?.replace(' ', " L")); d.push('Z'); o += n * 4;
                    }
                    if !d.is_empty() { parts.add(format!("<path d=\"{}\"{} fill-rule=\"{}\"{}/>", d, fill_attr(&st), st.fill, stroke_attr(&st, &vref))); }
                }
            },
            0x041b | 0x0418 | 0x061c => if need(if fn_ == 0x061c { 12 } else { 8 }) && drawable {
                let o = if fn_ == 0x061c { 4 } else { 0 };
                let bo = yy(&st, &vref, i16(q + o)?); let ri = xx(&st, &vref, i16(q + o + 2)?); let to = yy(&st, &vref, i16(q + o + 4)?); let le = xx(&st, &vref, i16(q + o + 6)?);
                let (x, y, w, h) = (le.min(ri), to.min(bo), (ri - le).abs(), (bo - to).abs());
                if fn_ == 0x0418 { parts.add(format!("<ellipse cx=\"{}\" cy=\"{}\" rx=\"{}\" ry=\"{}\"{}{}/>", f2(x + w / 2.0), f2(y + h / 2.0), f2(w / 2.0), f2(h / 2.0), fill_attr(&st), stroke_attr(&st, &vref))); }
                else {
                    let rr = if fn_ == 0x061c { format!(" rx=\"{}\" ry=\"{}\"", f2((i16(q + 2)? as f64 * kx(&st, &vref).abs()).abs() / 2.0), f2((i16(q)? as f64 * ky(&st, &vref).abs()).abs() / 2.0)) } else { String::new() };
                    parts.add(format!("<rect x=\"{}\" y=\"{}\" width=\"{}\" height=\"{}\"{}{}{}/>", f2(x), f2(y), f2(w), f2(h), rr, fill_attr(&st), stroke_attr(&st, &vref)));
                }
            },
            0x0817 | 0x081a | 0x0830 => if need(16) && drawable {
                let pp = q - 6;
                let (ye, xe, ys, xs, bo, ri, to, le) = (i16(pp + 6)?, i16(pp + 8)?, i16(pp + 10)?, i16(pp + 12)?, i16(pp + 14)?, i16(pp + 16)?, i16(pp + 18)?, i16(pp + 20)?);
                let (xl, xr) = (xx(&st, &vref, le), xx(&st, &vref, ri)); let (yt, yb) = (yy(&st, &vref, to), yy(&st, &vref, bo));
                let (cx, cy, rx, ry) = ((xl + xr) / 2.0, (yt + yb) / 2.0, (xr - xl).abs() / 2.0, (yb - yt).abs() / 2.0);
                if rx > 0.0 && ry > 0.0 {
                    let a0 = atan2((yy(&st, &vref, ys) - cy) / ry, (xx(&st, &vref, xs) - cx) / rx);
                    let a1 = atan2((yy(&st, &vref, ye) - cy) / ry, (xx(&st, &vref, xe) - cx) / rx);
                    let flip = kx(&st, &vref) * ky(&st, &vref) < 0.0;
                    let mut d = if flip { a1 - a0 } else { a0 - a1 };
                    while d <= 0.0 { d += 2.0 * std::f64::consts::PI; }
                    let pt = |a: f64| format!("{},{}", f2(cx + rx * cos(a)), f2(cy + ry * sin(a)));
                    let sweep = if flip { 1 } else { 0 };
                    let half = if flip { a0 + std::f64::consts::PI } else { a0 - std::f64::consts::PI };
                    let mut path = if pt(a0) == pt(a1) { format!("M{} A{},{} 0 0 {} {} A{},{} 0 0 {} {}", pt(a0), f2(rx), f2(ry), sweep, pt(half), f2(rx), f2(ry), sweep, pt(a0)) }
                        else { format!("M{} A{},{} 0 {} {} {}", pt(a0), f2(rx), f2(ry), if d > std::f64::consts::PI { 1 } else { 0 }, sweep, pt(a1)) };
                    if fn_ == 0x081a { let _ = write!(path, " L{},{} Z", f2(cx), f2(cy)); } else if fn_ == 0x0830 { path.push_str(" Z"); }
                    parts.add(format!("<path d=\"{}\"{}{}/>", path, if fn_ == 0x0817 { " fill=\"none\"".to_string() } else { fill_attr(&st) }, stroke_attr(&st, &vref)));
                }
            },
            0x041f => if need(8) && drawable {
                let (y, x) = (i16(q + 4)?, i16(q + 6)?);
                parts.add(format!("<rect x=\"{}\" y=\"{}\" width=\"{}\" height=\"{}\" fill=\"{}\"/>", f2(xx(&st, &vref, x).min(xx(&st, &vref, x + 1))), f2(yy(&st, &vref, y).min(yy(&st, &vref, y + 1))), f2(kx(&st, &vref).abs()), f2(ky(&st, &vref).abs()), color(q)));
            },
            0x0521 => if need(2) && drawable {
                let n = i16(q)?; let o = q + 2 + ((n + 1) & !1);
                if n > 0 && need(2 + ((n + 1) & !1) + 4) {
                    let (y, x) = (i16(o)?, i16(o + 2)?);
                    draw_text(&mut parts, &mut texts, &st, &vref, x, y, &b[(q + 2) as usize..(q + 2 + n) as usize], None, &xx, &yy, &ky, &decode, &is_sjis);
                }
            },
            0x0a32 => if need(8) && drawable {
                let (y, x, n, opt) = (i16(q)?, i16(q + 2)?, i16(q + 4)?, u16(q + 6)?);
                let mut o = q + 8 + if opt & 6 != 0 { 8 } else { 0 };
                if !(n <= 0 || o + n > p + size) {
                    let raw = &b[o as usize..(o + n) as usize];
                    o += (n + 1) & !1;
                    let mut dx: Option<Vec<i64>> = None;
                    if o + n * 2 <= p + size { let mut a = Vec::with_capacity(n as usize); for i in 0..n { a.push(i16(o + i * 2)?); } dx = Some(a); }
                    draw_text(&mut parts, &mut texts, &st, &vref, x, y, raw, dx.as_deref(), &xx, &yy, &ky, &decode, &is_sjis);
                }
            },
            0x0b41 => if drawable && size > 26 + 40 {
                let im = dib_url(q + 20, p + size)?;
                blit(&mut parts, b, &st, &vref, im, i16(q + 18)?, i16(q + 16)?, i16(q + 14)?, i16(q + 12)?, [i16(q + 10)?, i16(q + 8)?, i16(q + 6)?, i16(q + 4)?], false, &xx, &yy);
            },
            0x0f43 => if drawable && size > 28 + 40 {
                let im = dib_url(q + 22, p + size)?;
                blit(&mut parts, b, &st, &vref, im, i16(q + 20)?, i16(q + 18)?, i16(q + 16)?, i16(q + 14)?, [i16(q + 12)?, i16(q + 10)?, i16(q + 8)?, i16(q + 6)?], true, &xx, &yy);
            },
            0x0940 => if drawable && size > 22 + 40 {
                let im = dib_url(q + 16, p + size)?;
                blit(&mut parts, b, &st, &vref, im, i16(q + 14)?, i16(q + 12)?, i16(q + 10)?, i16(q + 8)?, [i16(q + 6)?, i16(q + 4)?, i16(q + 10)?, i16(q + 8)?], false, &xx, &yy);
            },
            _ => add(&mut unsupported, fn_),
        }
        p += size;
    }
    if (!eof && !truncated) || parts.n == 0 { return Ok(None); }
    let mut svg = parts.s;
    if open.is_some() { svg.push_str("</svg>"); }
    svg.push_str("</svg>");
    let mut j = String::new();
    let _ = write!(j, "{{\"format\":\"wmf\",\"width\":{},\"height\":{},\"texts\":[", jsnum(w_px), jsnum(h_px));
    for (k, t) in texts.iter().enumerate() { if k > 0 { j.push(','); } json_str(&mut j, t); }
    j.push_str("],\"unsupportedRecords\":[");
    j.push_str(&unsupported.iter().map(|v| format!("\"0x{v:x}\"")).collect::<Vec<_>>().join(","));
    let _ = write!(j, "],\"approximate\":true,\"truncated\":{}}}", truncated || full);
    Ok(Some(Vector { json: j, svg, w: w_px, h: h_px }))
}

#[allow(clippy::type_complexity)]
fn wpts(v: &V, st: &WState, vref: &Option<[i64; 2]>, p: i64, n: i64, xx: &dyn Fn(&WState, &Option<[i64; 2]>, i64) -> f64, yy: &dyn Fn(&WState, &Option<[i64; 2]>, i64) -> f64) -> R<String> {   // WMF の点 n 個を、座標の変換 xx・yy をかけた文字にする
    let mut a = Vec::with_capacity(n as usize);
    for i in 0..n { a.push(format!("{},{}", f2(xx(st, vref, v.i16(p + i * 4)?)), f2(yy(st, vref, v.i16(p + i * 4 + 2)?)))); }
    Ok(a.join(" "))
}

#[allow(clippy::too_many_arguments, clippy::type_complexity)]
fn blit(parts: &mut Out, b: &[u8], st: &WState, vref: &Option<[i64; 2]>, im: Option<Img>, x: i64, y: i64, w: i64, h: i64, src: [i64; 4], bottom: bool,   // DIB の画像を転送の命令どおりに SVG の <image> にする。元の切り出し src があれば切り出し、BMP の data: URL で埋め込む
        xx: &dyn Fn(&WState, &Option<[i64; 2]>, i64) -> f64, yy: &dyn Fn(&WState, &Option<[i64; 2]>, i64) -> f64) {
    let Some(im) = im else { return; };
    if st.ext.is_none() { return; }
    let (x0, y0, x1, y1) = (xx(st, vref, x), yy(st, vref, y), xx(st, vref, x + w), yy(st, vref, y + h));
    let bx = format!("x=\"{}\" y=\"{}\" width=\"{}\" height=\"{}\" preserveAspectRatio=\"none\"", f2(x0.min(x1)), f2(y0.min(y1)), f2((x1 - x0).abs()), f2((y1 - y0).abs()));
    let [sx, sy, sw, sh] = src;
    let mut cut: Option<[i64; 4]> = None;
    if sw > 0 && sh > 0 && sx >= 0 && sy >= 0 && sx + sw <= im.w && sy + sh <= im.h && (sx != 0 || sy != 0 || sw != im.w || sh != im.h) {
        cut = Some([sx, if bottom && im.up { im.h - sy - sh } else { sy }, sw, sh]);
    }
    // data: URL の base64 は SVG の文字に直に書く (写しを作らない)
    let url = |s: &mut String| {
        s.push_str("data:image/bmp;base64,");
        unsafe { encode_into(s.as_mut_vec(), &im.hdr, &b[im.at..im.at + im.len]); }   // base64 は ASCII だけ
    };
    match cut {
        None => { let _ = write!(parts.s, "<image {bx} href=\""); url(&mut parts.s); parts.s.push_str("\"/>"); }
        Some(c) => { let _ = write!(parts.s, "<svg {} viewBox=\"{} {} {} {}\" overflow=\"hidden\"><image width=\"{}\" height=\"{}\" preserveAspectRatio=\"none\" href=\"", bx, c[0], c[1], c[2], c[3], im.w, im.h); url(&mut parts.s); parts.s.push_str("\"/></svg>"); }
    }
    parts.n += 1;
}

#[allow(clippy::too_many_arguments, clippy::type_complexity)]
fn draw_text(parts: &mut Out, texts: &mut Vec<String>, st: &WState, vref: &Option<[i64; 2]>, x: i64, y: i64, raw: &[u8], dx: Option<&[i64]>,   // 文字の命令 (位置 x・y、バイト列 raw、字ごとの送り dx) を SVG の <text> にする。文字の大きさ・水平垂直の揃え・基準線は現在の状態から決める
             xx: &dyn Fn(&WState, &Option<[i64; 2]>, i64) -> f64, yy: &dyn Fn(&WState, &Option<[i64; 2]>, i64) -> f64, ky: &dyn Fn(&WState, &Option<[i64; 2]>) -> f64,
             decode: &dyn Fn(&WState, &[u8]) -> String, is_sjis: &dyn Fn(&WState, &[u8]) -> bool) {
    if st.ext.is_none() || raw.is_empty() { return; }
    let lead_sjis = is_sjis(st, raw);
    let lead = |c: u8| lead_sjis && ((0x81..=0x9f).contains(&c) || (0xe0..=0xfc).contains(&c));
    let mut s = no_ctrl(&decode(st, raw));
    if s.chars().all(js_space) { return; }
    let fnt = st.font.clone().unwrap_or(WFont { h: 12, esc: 0, w: 400, it: false, cs: 1, name: String::new() });
    let fs = (fnt.h.abs() as f64 * ky(st, vref).abs() * if fnt.h > 0 { 0.85 } else { 1.0 }).max(1.0);
    let (ha, va) = (st.align & 6, st.align & 24);
    let anchor = if ha == 6 { "middle" } else if ha == 2 { "end" } else { "start" };
    let base = if va == 24 { "" } else if va == 8 { " dominant-baseline=\"text-after-edge\"" } else { " dominant-baseline=\"text-before-edge\"" };
    let mut xs = f2(xx(st, vref, x));
    if let (Some(dx), "start") = (dx, anchor) {
        let mut pos: Vec<String> = Vec::new(); let mut chs: Vec<String> = Vec::new(); let mut cx = x;
        let mut i = 0;
        while i < raw.len() {
            let two = lead(raw[i]) && i + 1 < raw.len();
            let ch = decode(st, &raw[i..i + if two { 2 } else { 1 }]);
            if !no_ctrl(&ch).is_empty() { pos.push(f2(xx(st, vref, cx))); chs.push(ch); }
            cx += dx[i] + if two { dx[i + 1] } else { 0 };
            if two { i += 1; }
            i += 1;
        }
        let joined: String = chs.concat();
        if pos.len() == joined.chars().count() { xs = pos.join(" "); s = joined; }
    }
    texts.push(s.clone());
    let rot = if fnt.esc != 0 { format!(" transform=\"rotate({} {} {})\"", f2(-(fnt.esc as f64) / 10.0), f2(xx(st, vref, x)), f2(yy(st, vref, y))) } else { String::new() };
    let family = if fnt.name.is_empty() { String::new() } else { format!(" font-family=\"{}, serif\"", esc(&fnt.name)) };
    parts.add(format!("<text x=\"{}\" y=\"{}\" font-size=\"{}\"{} font-weight=\"{}\"{} fill=\"{}\" text-anchor=\"{}\"{}{} xml:space=\"preserve\">{}</text>",
        xs, f2(yy(st, vref, y)), f2(fs), family, if fnt.w >= 600 { "bold" } else { "normal" }, if fnt.it { " font-style=\"italic\"" } else { "" }, st.text, anchor, base, rot, esc(&s)));
}

// ---------------------------------------------------------------------------------------------
// WMFC (common/wmfc.ts の splitWmfc) と一太郎の \x03EmbeddedPress (office-core/jtd/entry.ts の parseEmbeddedPress)
// ---------------------------------------------------------------------------------------------
/// (emf, wmf)。wmf が None なら元のまま
pub(crate) fn split_wmfc(b: &[u8]) -> (Option<Vec<u8>>, Option<Vec<u8>>) {
    if b.len() < 18 { return (None, None); }
    let rd32 = |p: usize| u32::from_le_bytes(b[p..p + 4].try_into().unwrap()) as usize;
    let rd16 = |p: usize| u16::from_le_bytes([b[p], b[p + 1]]) as usize;
    let mut chunks: Vec<&[u8]> = Vec::new(); let mut keep: Vec<&[u8]> = vec![&b[..18]];
    let (mut total, mut emf_size, mut p, mut dropped) = (0usize, 0usize, 18usize, false);
    while p + 6 <= b.len() {
        // 【修正 0.11931】残りの長さと比べてから 2 倍にする (壊れた長さの 2 倍・足し算が 32 ビットであふれて部品が止まった)
        let words = rd32(p); let f = rd16(p + 4);
        if words < 3 || words > (b.len() - p) / 2 { keep.push(&b[p..]); break; }
        let size = words * 2;
        let is_wmfc = f == 0x626 && size >= 44 && rd16(p + 6) == 0x0f && &b[p + 10..p + 14] == b"WMFC" && rd32(p + 14) == 1;
        if is_wmfc {
            let cur = rd32(p + 32);
            emf_size = rd32(p + 40);
            if cur <= size - 44 { chunks.push(&b[p + 44..p + 44 + cur]); total += cur; }
            dropped = true;
        } else { keep.push(&b[p..p + size]); }
        p += size;
    }
    let emf = if !chunks.is_empty() && total == emf_size && total > 0 { Some(chunks.concat()) } else { None };
    if !dropped { return (emf, None); }
    let mut wmf = keep.concat();
    let words = (wmf.len() / 2) as u32;
    wmf[6..10].copy_from_slice(&words.to_le_bytes());
    (emf, Some(wmf))
}

/// 【追加 0.12191】古い控え (JSSnapShot) の図 v を、上から cut (0〜1) の高さで切る。ほかの図は変えずに false。
/// SVG の頭の height と viewBox を縮めるだけ (はみ出す所は描かれない)
pub(crate) fn cut_snapshot(b: &[u8], v: &mut Vector, cut: f64) -> bool {
    if !b.starts_with(b"JSSnapShot") || b.get(10..12) == Some(b"32") { return false; }
    let Some(f) = crate::jtd::taro_fig::cut(&v.svg, cut) else { return false };
    let h = v.h * cut;
    v.json = v.json.replacen(&format!("\"height\":{}", v.h), &format!("\"height\":{h}"), 1);
    (v.svg, v.h) = (f, h);
    true
}
/// 【追加 0.12471】図の入れ物 (ENHMETA か、WMFC に包んだ METAFILE) の中の EMF。合わなければ None
fn wrapped_emf(b: &[u8]) -> Option<std::borrow::Cow<'_, [u8]>> {
    use std::borrow::Cow;
    let u = |p: usize| crate::image::metafile_canvas::u32at(b, p) as usize; let w = |p: usize| crate::image::metafile_canvas::u16at(b, p);
    if b.len() >= 140 && matchs(b, 0, b"ENHMETA\0") && matchs(b, 72, b" EMF") { return Some(Cow::Borrowed(&b[32..])); }
    if b.len() < 218 || !matchs(b, 0, b"METAFILE") || w(48) != 1 || w(50) != 9 || w(70) != 0x626 || w(72) != 15 || !matchs(b, 76, b"WMFC") || u(80) != 1 || u(84) != 0x10000 { return None; }
    if u(94) != 1 || u(102) != 0 {
        if u(94) < 2 { return None; }
        return split_wmfc(&b[48..]).0.filter(|e| e.len() == u(106)).map(Cow::Owned);
    }
    b.get(110..110usize.checked_add(u(106))?).map(Cow::Borrowed)
}
/// 【追加 0.12471】前からの読み (emf) の結果が、白紙か、画像の記録 (BitBlt・StretchBlt・MaskBlt・PlgBlt・SetDIBitsToDevice・StretchDIBits・
/// AlphaBlend・TransparentBlt) を描けずに残したか
fn poor(v: &Vector) -> bool {
    if v.svg.ends_with("\"></svg>") { return true; }
    let Some(at) = v.json.find("\"unsupportedRecords\":[") else { return false };
    let t = &v.json[at + 22..]; let t = &t[..t.find(']').unwrap_or(0)];
    t.split(',').filter_map(|x| x.parse::<u32>().ok()).any(|x| matches!(x, 76..=81 | 114 | 116))
}
/// 【追加 0.12531】前からの読みでは正しく描けない EMF か: 経路 (BeginPath) を使う、または、見出しの frame (図の大きさ 1/100 mm) を
/// 画素に直した範囲が bounds (描いた範囲) と縦か横で 5% を超えて違う。前からの読みは、経路の塗り・線を描かず (分割された入れ物では
/// 描き残しにも数えない)、bounds の範囲で描くので、枠に合わない。見本では経路の図 81 個、範囲の違う図 109 個 (すべて frame が枠の比に合う)
fn odd_emf(e: &[u8]) -> bool {
    let u = |p: usize| crate::image::metafile_canvas::u32at(e, p) as f64; let i = |p: usize| crate::image::metafile_canvas::u32at(e, p) as i32 as f64;
    if e.len() < 88 { return false; }
    let (dx, dy, mx, my) = (u(72), u(76), u(80), u(84));
    if dx > 0.0 && dy > 0.0 && mx > 0.0 && my > 0.0 {
        let (bw, bh) = (i(16) - i(8) + 1.0, i(20) - i(12) + 1.0);
        let (fw, fh) = ((i(32) - i(24)) / 100.0 * dx / mx, (i(36) - i(28)) / 100.0 * dy / my);
        if bw > 0.0 && bh > 0.0 && fw > 0.0 && fh > 0.0 && ((fw / bw - 1.0).abs() > 0.05 || (fh / bh - 1.0).abs() > 0.05) { return true; }
    }
    let mut p = 0usize;
    while p + 8 <= e.len() {
        let size = crate::image::metafile_canvas::u32at(e, p + 4) as usize;
        if size < 8 || !size.is_multiple_of(4) || size > e.len() - p { break; }
        match crate::image::metafile_canvas::u32at(e, p) { 59 => return true, 14 => break, _ => {} }
        p += size;
    }
    false
}
/// 【変更 0.12471】一太郎・花子に貼った図の控え。前からの読み (press_old) で描けない・白紙になる・画像が欠ける EMF は、
/// 単体の EMF の読み (metafile_play.rs。0.12401) で描く。0.12421 までは、画像 (StretchDIBits) だけの控え 108 個が、知らせも無く白紙で出ていた
/// (見本 19,459 文書の調べ)。前からの読みで形が描けた図は変えない
pub(crate) fn press(b: &[u8]) -> R<Option<Vector>> {
    let r = press_old(b);
    if b.starts_with(b"JSSnapShot") { return r; }
    let l = lim();
    if b.len() as f64 > l.emf_wrap { return r; }
    let Some(e) = wrapped_emf(b) else { return r };
    if matches!(&r, Ok(Some(v)) if !poor(v)) && !odd_emf(&e) { return r; }   // 【変更 0.12531】経路を使う図・範囲の違う図も、単体の EMF の読みで描く
    let caps = crate::image::metafile_canvas::Caps { records: l.play_records, parts: l.play_parts, pixels: l.play_pixels, bytes: l.play_bytes };
    let Some(d) = crate::image::metafile_play::play_emf(&e, caps, 0) else { return r };
    if d.parts == 0 || !(d.w > 0.0 && d.h > 0.0) { return r; }
    let Ok(mut svg) = String::from_utf8(d.svg) else { return r };
    // 単体の EMF の読みは、絵の下に白い地を敷く。貼った図は下の絵や字が透けて見えるので、地を外す (白い地があると、重なった下の写真が白く抜ける)
    if let Some(i) = svg.find('>') && svg[i + 1..].starts_with("<rect x=") && let Some(n) = svg[i + 1..].find("fill=\"#fff\"/>") { svg.replace_range(i + 1..i + 1 + n + 13, ""); }
    // 【追加 0.12531】図の中の字 (検索に使う) は、前からの読みが拾った物を引き継ぐ (0.12471 は空にしていた)
    let texts = match &r { Ok(Some(v)) => v.json.find("\"texts\":[").and_then(|a| v.json[a..].find("],\"unsupportedRecords\"").map(|n| &v.json[a + 9..a + n])).unwrap_or(""), _ => "" };
    let mut j = format!("{{\"format\":\"emf\",\"width\":{},\"height\":{},\"texts\":[{}],\"unsupportedRecords\":[", jsnum(d.w), jsnum(d.h), texts);
    j.push_str(&d.skipped.iter().map(|v| v.to_string()).collect::<Vec<_>>().join(","));
    j.push_str(if d.cut { "],\"approximate\":true,\"truncated\":true}" } else { "],\"approximate\":true}" });
    Ok(Some(Vector { json: j, svg, w: d.w, h: d.h }))
}
fn press_old(b: &[u8]) -> R<Option<Vector>> {   // 一太郎の貼った図の入れ物 (ENHMETA か WMFC に包んだ METAFILE) を EMF・WMF の図にして返す (分割された WMFC はつなぐ)
    let l = lim();
    if b.starts_with(b"JSSnapShot") {   // 【追加 0.12171】古い控え。0.12151 までは描けない図と数えていた
        if b.len() as f64 > l.emf_wrap { return Ok(None); }
        let Some(f) = crate::jtd::taro_fig::snapshot(b) else { return Ok(None) };
        let (w, h) = (f.w as f64 * 96.0 / 25.4 / 40.0, f.h as f64 * 96.0 / 25.4 / 40.0);   // 1/40 mm から px に
        let mut j = format!("{{\"format\":\"snapshot\",\"width\":{w},\"height\":{h},\"texts\":[");
        if !f.text.is_empty() { json_str(&mut j, &f.text); }
        j.push_str("],\"unsupportedRecords\":[],\"approximate\":true}");
        return Ok(Some(Vector { json: j, svg: f.svg, w, h }));
    }
    if b.len() >= 140 && b.len() as f64 <= l.emf_wrap && matchs(b, 0, b"ENHMETA\0") && matchs(b, 72, b" EMF") { return emf(b, 32, b.len() as i64 - 32, l.emf_records_jtd, true); }
    if b.len() < 218 || b.len() as f64 > l.emf_wrap || !matchs(b, 0, b"METAFILE") { return Ok(None); }
    let v = V { b, base: 0, len: b.len() };
    let u = |p: i64| v.u32(p);
    if v.u16(48)? != 1 || v.u16(50)? != 9 || v.u16(70)? != 0x626 || v.u16(72)? != 15 || !matchs(b, 76, b"WMFC") || u(80)? != 1 || u(84)? != 0x10000 { return Ok(None); }
    if u(94)? != 1 || u(102)? != 0 {
        if u(94)? < 2 { return Ok(None); }
        let (e, _) = split_wmfc(&b[48..]);
        return match e { Some(e) if e.len() as u64 == u(106)? as u64 => emf(&e, 0, e.len() as i64, l.emf_records_jtd, true), _ => Ok(None) };
    }
    let start = 110i64; let length = u(106)? as i64; let end = start + length;
    if length < 108 || end > b.len() as i64 || u(98)? as i64 != length || 66 + u(66)? as i64 * 2 != end { return Ok(None); }
    emf(b, start, length, l.emf_records_jtd, false)
}

/// 読む見込みがあるか (中身を部品に写す前に、先頭 head と全体の長さ total だけで見る)。kind: 1 = meta_wmf、2 = meta_press。
/// 0.9371 までの TypeScript は、合わない大きな流れ (一太郎の図の入れ物は数十 MB のこともある) をすぐ null にしていたので、
/// 写す手間をかけない
#[unsafe(no_mangle)]
pub unsafe extern "C" fn meta_wants(kind: u32, head: *const u8, head_len: usize, total: f64) -> u32 { unsafe {
    let h = bytes(head, head_len); let l = lim();
    let ok = match kind {
        1 => total >= 72.0 && total <= l.wmf_wrap && matchs(h, 0, b"METAFILE"),
        2 => total >= 140.0 && total <= l.emf_wrap && (matchs(h, 0, b"ENHMETA\0") || (h.starts_with(b"JSSnapShot") && h.get(10..12) != Some(b"32")) || (total >= 218.0 && matchs(h, 0, b"METAFILE"))),
        _ => true,
    };
    ok as u32
}}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn meta_emf(data: *const u8, len: usize, start: f64, length: f64, max_records: f64, more: u32) -> u32 { unsafe {   // EMF (start から length バイト) を読んで SVG の図にする。結果は 1=図あり・0=図なし・2=失敗
    finish(emf(bytes(data, len), start as i64, length as i64, max_records, more != 0))
}}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn meta_wmf(data: *const u8, len: usize) -> u32 { unsafe { finish(wmf(bytes(data, len))) }}   // WMF を読んで SVG にする
#[unsafe(no_mangle)]
pub unsafe extern "C" fn meta_press(data: *const u8, len: usize) -> u32 { unsafe { finish(press(bytes(data, len))) }}   // 一太郎の貼った図の入れ物を読んで SVG にする
/// 結果: [emf の長さ u32 (0xFFFFFFFF = 無し)][emf][wmf (外したとき)]。返り値 1 = wmf を作り直した、0 = 元のまま
#[unsafe(no_mangle)]
pub unsafe extern "C" fn wmfc_split(data: *const u8, len: usize) -> u32 { unsafe {
    let (e, w) = split_wmfc(bytes(data, len));
    let mut out = Vec::new();
    match &e { Some(e) => { out.extend_from_slice(&(e.len() as u32).to_le_bytes()); out.extend_from_slice(e); } None => out.extend_from_slice(&u32::MAX.to_le_bytes()) }
    let r = if let Some(w) = &w { out.extend_from_slice(w); 1 } else { 0 };
    set_result(out);
    r
}}

