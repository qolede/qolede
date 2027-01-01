// =================================================================================================
// 【追加 0.9942】DOS 版 Jw_cad の JWC (jw_cad(c)data) と図形のファイル JWK (jw_cad(c)sym) を図形の並びにする。
//   0.9941 までの TypeScript (jwc.ts の readRecords・checkSkips・normalize・arcShape・jwcStyle・toDocument の図形の所、
//   jwk.ts の readHeader・readRecords・normalize) を写した。JWC のバイトの読みは jwc.rs (read_header・read_records) のまま使う。
//   結果は JWW と同じ形: RESULT (JSON)・OUT_F64 (cad/jww/tape.rs の OP_* の並び)・OUT_TEXT (文字列)。TypeScript (jwc.ts) は JwwReader.buildList で
//   図形を作り、画像の枠・レイヤ・用紙に並べるだけ。
//   0.9941 の TypeScript は tests/unit/ref/jwc-9902-ts.ts・jwk-9911-ts.ts、比べるのは tests/unit/wasm-kernels-9901.test.ts。
// =================================================================================================
use crate::bytes;
use crate::base::jsnum::js_number;
use crate::base::jsutil::{js_num_str, js_trim, latin1, sjis_decode, Json};
use crate::cad::jww::tape::JwcOut;
use std::f64::consts::PI;

struct Stroke { style: u32, color: u32, g: u32, l: u32 }   // 線の見え方 (線種・線色・グループ・レイヤ)
enum Rec {   // JWC・JWK の記録 1 つ (座標はファイルの値のまま)
    Temp,
    Line { x1: f64, y1: f64, x2: f64, y2: f64, st: Stroke },
    Arc { cx: f64, cy: f64, r: f64, fl: f64, start: f64, end: f64, tilt: f64, full: bool, st: Stroke },
    Text { x1: f64, y1: f64, x2: f64, y2: f64, g: u32, l: u32, preset: usize, content: Vec<u16>, bytes: usize, vert: bool },
    Point { x: f64, y: f64, g: u32, l: u32, color: u32 },
    Skip { at: f64, color: f64 },
}
/// 用紙の mm にした図形 (JwcShape。角度は度)
enum Shape {
    Line { g: u32, l: u32, color: u32, style: u32, x1: f64, y1: f64, x2: f64, y2: f64 },
    Arc { g: u32, l: u32, color: u32, style: u32, cx: f64, cy: f64, r: f64, fl: f64, start: f64, sweep: f64, tilt: f64, full: bool },
    Point { g: u32, l: u32, color: u32, x: f64, y: f64 },
    Temp,
    Text { g: u32, l: u32, color: u32, x1: f64, y1: f64, x2: f64, y2: f64, size_x: f64, size_y: f64, spacing: f64, angle: f64, content: Vec<u16>, vert: bool, center: bool },
}
impl Shape { fn group(&self) -> Option<u32> { match self { Shape::Line { g, .. } | Shape::Arc { g, .. } | Shape::Point { g, .. } | Shape::Text { g, .. } => Some(*g), Shape::Temp => None } } }

/// 失敗 (UserError か FormatError と知らせの文)
type Fail = (&'static str, String);
fn jwc_unsupported(at: f64, field: &str, why: &str) -> Fail { ("UserError", format!("対応していない作りの JWC です ({}、{} バイト目: {})", field, js_num_str(at), why)) }   // 対応していない作りの JWC の誤り (UserError と知らせの文)
fn jwk_bad(at: usize, why: &str) -> Fail { ("UserError", format!("対応していない作りの JWK です ({at} バイト目: {why})")) }   // 対応していない作りの JWK の誤り (UserError と知らせの文)

/// 記録の線種のバイトを描く線種の番号にする (jwcStyle: 1〜9・11〜19 はそのまま、ほかは下位 4 ビットで 0 は実線)
/// 【変更 0.12861】0 は目盛 (点線の SCALE_STYLE)、10 は補助線 (9 と同じ)
fn jwc_style(b: u32) -> u32 { if b == 0 { SCALE_STYLE } else if b == 10 { 9 } else if (1..=9).contains(&b) || (11..=19).contains(&b) { b } else if b & 0x0F != 0 { b & 0x0F } else { 1 } }
/// 【追加 0.12861】目盛の線の線種の番号 (JWW の番号と重ならない値。名前は JWC_SCALE)
pub(crate) const SCALE_STYLE: u32 = 1000;
fn m360(v: f64) -> f64 { ((v % 360.0) + 360.0) % 360.0 }   // 角度を 0 以上 360 未満に
/// arcShape: 扁平率が 1 を超えるなら 90° 回した枠で長い軸を半径に。円弧は傾きを始まりに足して傾き 0 に
fn arc_shape(cx: f64, cy: f64, r: f64, fl: f64, start: f64, end: f64, tilt: f64, full: bool, st: &Stroke, px: &dyn Fn(f64) -> f64, py: &dyn Fn(f64) -> f64, k: f64) -> Shape {
    let (mut rad, mut flatness, mut start, mut end, mut tilt) = (r, fl, start, end, tilt);
    if flatness > 1.0 { rad *= flatness; flatness = 1.0 / flatness; start = m360(start - 90.0); end = m360(end - 90.0); tilt = m360(tilt + 90.0); }
    let (mut s, mut t) = (start, tilt);
    if flatness == 1.0 { s = m360(start + tilt); t = 0.0; }
    Shape::Arc { g: st.g, l: st.l, color: st.color, style: jwc_style(st.style), cx: px(cx), cy: py(cy), r: rad * k, fl: flatness, start: s, sweep: if full { 360.0 } else { m360(end - start) }, tilt: t, full }
}

/// 用紙の大きさ (前の TS の JwwReader.paperSize: 0〜4 = A0〜A4、8〜11 = 2A〜5A。5〜7 は JWC だけ) と 12〜14 (10m・50m・100m、用紙に並べない)
fn paper_size(code: f64) -> Option<(f64, f64, &'static str)> {
    match code as i64 {
        0 => Some((1189.0, 841.0, "A0")), 1 => Some((841.0, 594.0, "A1")), 2 => Some((594.0, 420.0, "A2")), 3 => Some((420.0, 297.0, "A3")), 4 => Some((297.0, 210.0, "A4")),
        5 => Some((514.0, 364.0, "514×364")), 6 => Some((364.0, 257.0, "364×257")), 7 => Some((257.0, 182.0, "257×182")),   // 【追加 0.12861】
        8 => Some((1682.0, 1189.0, "2A")), 9 => Some((2378.0, 1682.0, "3A")), 10 => Some((3364.0, 2378.0, "4A")), 11 => Some((4756.0, 3364.0, "5A")),
        _ => None,
    }
}
fn paper_large(code: f64) -> Option<(f64, f64, &'static str)> {   // 大きな用紙の番号 (12〜14) の幅・高さ mm と名前
    match code as i64 { 12 => Some((10000.0, 7073.0, "10m")), 13 => Some((50000.0, 35366.0, "50m")), 14 => Some((100000.0, 70732.0, "100m")), _ => None }
}

/// 文字の切り分け (/\r\n|\r|\n/)
fn split_lines(t: &[u16]) -> Vec<&[u16]> {
    let mut out = Vec::new();
    let (mut a, mut i) = (0, 0);
    while i < t.len() {
        if t[i] == 13 { out.push(&t[a..i]); i += if i + 1 < t.len() && t[i + 1] == 10 { 2 } else { 1 }; a = i; }
        else if t[i] == 10 { out.push(&t[a..i]); i += 1; a = i; }
        else { i += 1; }
    }
    out.push(&t[a..]);
    out
}
fn u16s(s: &str) -> Vec<u16> { s.encode_utf16().collect() }   // 文字列を UTF-16 にする

/// 見出しの値 (JWC は jwc.rs の並びから。JWK は既定)
struct Head {
    profile: &'static str, paper: f64, extent: f64, write: (u32, u32),
    gstate: Vec<[bool; 2]>, lstate: Vec<[bool; 2]>,   // (編集できる, 見える): グループ 16・レイヤ 256
    scales: Vec<f64>, gnames: Vec<Vec<u16>>, lnames: Vec<Vec<u16>>, presets: Vec<[f64; 4]>,
    pen_mm: [f64; 6],   // 【追加】ペン番号 1〜6 の印刷の線の太さ (mm。JWC 仕様書 7.4)。JWK は 0 (無い)
}

struct Cur<'a> { v: &'a [f64], at: usize }   // 数の並びを先頭から読む読み手
impl<'a> Cur<'a> {
    fn next(&mut self) -> f64 { let x = self.v[self.at]; self.at += 1; x }   // 次の数を 1 つ取り出す
    fn stroke(&mut self) -> Stroke { let style = self.next() as u32; let color = self.next() as u32; let g = self.next() as u32; let l = self.next() as u32; self.next(); Stroke { style, color, g, l } }   // 線の属性 (線種・色・グループ・レイヤ) を取り出す (続く 1 つは読み捨てる)
}
/// JWC: jwc.rs の並び (readKernel と readRecords) を読む
fn jwc_records(u8: &[u8], pool_max: f64, records_max: f64, text_bytes: u32) -> Result<(Head, Vec<Rec>), Fail> {
    let mut v: Vec<f64> = Vec::new();
    let mut pen_mm = [0.0; 6];
    let r = crate::cad::jww::jwc::read_header(u8, pool_max as usize, records_max as usize, text_bytes as usize, &mut v)
        .and_then(|h| { pen_mm = h.pen_mm; crate::cad::jww::jwc::read_records(u8, &h, text_bytes as usize, &mut v) });
    if let Err((code, msg)) = r { return Err((if code == 1 { "UserError" } else { "FormatError" }, msg)); }
    let mut c = Cur { v: &v, at: 0 };
    let profile = if c.next() != 0.0 { "fixed2389_u16scale_v1" } else { "fixed2421_csv32_v1" };
    c.next();
    let temps = { let c: Vec<f64> = (0..5).map(|_| c.next()).collect(); c[4] as usize };
    let paper = c.next(); let extent = c.next(); let wg = c.next() as u32; let wl = c.next() as u32;
    for _ in 0..8 { c.next(); }
    let name = |a: f64, n: f64| -> Vec<u16> { u16s(&sjis_decode(&u8[a as usize..(a + n) as usize])) };
    let (mut gstate, mut lstate, mut scales, mut gnames, mut lnames) = (Vec::new(), Vec::new(), Vec::new(), Vec::new(), Vec::new());
    for _ in 0..16 {
        let e = c.next() != 0.0; let vis = c.next() != 0.0; c.next();
        gstate.push([e, vis]);
        scales.push(c.next()); c.next();
        let (a, n) = (c.next(), c.next()); gnames.push(name(a, n));
        for _ in 0..16 {
            let e = c.next() != 0.0; let vis = c.next() != 0.0; c.next();
            lstate.push([e, vis]);
            let (a, n) = (c.next(), c.next()); lnames.push(name(a, n));
        }
    }
    let presets: Vec<[f64; 4]> = (0..11).map(|_| [c.next(), c.next(), c.next(), c.next()]).collect();
    let mut recs: Vec<Rec> = Vec::new();
    for _ in 0..temps { c.next(); c.next(); c.next(); c.next(); c.next(); recs.push(Rec::Temp); }
    while c.at < v.len() {
        let kind = c.next();
        if kind == 1.0 {
            let (x1, y1, x2, y2) = (c.next(), c.next(), c.next(), c.next());
            let st = c.stroke();
            recs.push(Rec::Line { x1, y1, x2, y2, st });
        } else if kind == 2.0 {
            let (cx, cy, r, fl, start, end, tilt, full) = (c.next(), c.next(), c.next(), c.next(), c.next(), c.next(), c.next(), c.next() != 0.0);
            let st = c.stroke();
            recs.push(Rec::Arc { cx, cy, r, fl, start, end, tilt, full, st });
        } else if kind == 3.0 {
            let (x1, y1, x2, y2, g, l, preset, s_at, n) = (c.next(), c.next(), c.next(), c.next(), c.next() as u32, c.next() as u32, c.next() as usize, c.next() as usize, c.next() as usize);
            recs.push(Rec::Text { x1, y1, x2, y2, g, l, preset: preset & 255, content: u16s(&crate::base::textdec::jw_sjis(&u8[s_at..s_at + n])), bytes: n, vert: preset >= 256 });
        } else if kind == 5.0 {
            let (a, c) = (c.next(), c.next());
            recs.push(Rec::Skip { at: a, color: c });
        } else {
            let (x, y, g, l, color) = (c.next(), c.next(), c.next() as u32, c.next() as u32, c.next() as u32);
            c.next();
            recs.push(Rec::Point { x, y, g, l, color });
        }
    }
    // checkSkips: 線色が 1〜9 の外の記録が多ければ作りの違う JWC
    let bad: Vec<(f64, f64)> = recs.iter().filter_map(|r| if let Rec::Skip { at, color } = r { Some((*at, *color)) } else { None }).collect();
    if !bad.is_empty() && bad.len() as f64 > 8f64.max((recs.len() - bad.len()) as f64 / 100.0) {
        return Err(jwc_unsupported(bad[0].0, "entity.pen_color", &format!("知らない線色の番号 {}", js_num_str(bad[0].1))));
    }
    let head = Head { profile, paper, extent, write: (wg, wl), gstate, lstate, scales, gnames, lnames, presets: presets.clone(), pen_mm };
    Ok((head, recs))
}

/// JWC: normalize (用紙の真ん中を原点にした mm)
fn jwc_normalize(h: &Head, recs: &[Rec], warns: &mut Vec<(String, String)>) -> Result<Vec<Shape>, Fail> {
    let extent = h.extent;
    if !(extent.is_finite() && extent > 0.0) { return Err(jwc_unsupported(200.0, "header.coordinate_extent", "用紙の幅の単位が正でない")); }
    let sheet = paper_size(h.paper).or_else(|| paper_large(h.paper)).unwrap_or((f64::NAN, f64::NAN, ""));
    let (w, hh) = (sheet.0, sheet.1);
    let k = w / extent;
    let px = |x: f64| x * k - w / 2.0;
    let py = |y: f64| y * k - hh / 2.0;
    let mut out = Vec::new();
    for r in recs {
        match r {
            Rec::Skip { at, color } => warns.push((format!("JWC {} バイト目", js_num_str(*at)), format!("線色の番号が {} の壊れた記録を描かない", js_num_str(*color)))),
            Rec::Line { x1, y1, x2, y2, st } => out.push(Shape::Line { g: st.g, l: st.l, color: st.color, style: jwc_style(st.style), x1: px(*x1), y1: py(*y1), x2: px(*x2), y2: py(*y2) }),
            Rec::Arc { cx, cy, r, fl, start, end, tilt, full, st } => out.push(arc_shape(*cx, *cy, *r, *fl, *start, *end, *tilt, *full, st, &px, &py, k)),
            Rec::Point { x, y, g, l, color } => out.push(Shape::Point { g: *g, l: *l, color: *color, x: px(*x), y: py(*y) }),
            Rec::Temp => out.push(Shape::Temp),
            Rec::Text { x1, y1, x2, y2, g, l, preset, content, bytes, vert } => {
                if *bytes == 0 { continue; }
                let p = h.presets[*preset];
                let (sx1, sy1, sx2, sy2) = (px(*x1), py(*y1), px(*x2), py(*y2));
                let (size_x, size_y, spacing);
                if *preset == 0 {
                    let wv = 2.0 * crate::cad::common::acis::hypot2(sx2 - sx1, sy2 - sy1) / *bytes as f64;
                    let wv = if wv == 0.0 || wv.is_nan() { 2.0 } else { wv };
                    size_x = wv; size_y = wv * (if p[1] != 0.0 && p[2] != 0.0 { p[2] / p[1] } else { 1.0 }); spacing = 0.0;
                } else {
                    let ok = p[1] != 0.0 && p[2] != 0.0;
                    size_x = (if ok { p[1] } else { 20.0 }) / 10.0; size_y = (if ok { p[2] } else { 20.0 }) / 10.0; spacing = p[3] / 10.0;
                }
                let angle = crate::cad::common::acis::atan2(*y2 - *y1, *x2 - *x1) * 180.0 / PI;
                out.push(Shape::Text { g: *g, l: *l, color: if (1.0..=6.0).contains(&p[0]) { p[0] as u32 } else { 9 }, x1: sx1, y1: sy1, x2: sx2, y2: sy2, size_x, size_y, spacing, angle, content: content.clone(), vert: *vert && (-135.0..-45.0).contains(&angle), center: true });   // 【追加 0.12871】下向きだけ
            }
        }
    }
    Ok(out)
}

/// JWK の文字種 1〜10 の既定 (色, 幅, 高さ, 字間。0.1 mm)
const JWK_PRESETS: [[f64; 4]; 11] = [[0.0, 0.0, 0.0, 0.0], [1.0, 20.0, 20.0, 0.0], [1.0, 25.0, 25.0, 0.0], [2.0, 30.0, 30.0, 5.0], [2.0, 40.0, 40.0, 5.0], [3.0, 50.0, 50.0, 5.0],
    [3.0, 60.0, 60.0, 5.0], [4.0, 70.0, 70.0, 10.0], [4.0, 80.0, 80.0, 10.0], [5.0, 90.0, 90.0, 10.0], [5.0, 100.0, 100.0, 10.0]];
struct JwkInfo { name: Vec<u16>, note: Vec<u16>, scale: f64, trailing: usize, no_scale: bool }   // JWK の見出し (図形の名前・説明・尺度・後ろに余ったバイト数)



/// JWK: 見出しと記録 (readHeader・readRecords)。壊れた記録は飛ばして warns に
fn jwk_records(u8: &[u8], pool_max: f64, records_max: f64, text_bytes: u32, warns: &mut Vec<(String, String)>) -> Result<(JwkInfo, Vec<Rec>), Fail> {
    const SIG: &[u8] = b"jw_cad(c)sym";
    const HEADER: usize = 400;
    if u8.len() < SIG.len() || &u8[..SIG.len()] != SIG { return Err(("UserError", "DOS 版 Jw_cad の図形 (JWK) として見分けられませんでした (先頭が \"jw_cad(c)sym\" ではありません)。".into())); }
    if u8.len() < HEADER { return Err(jwk_bad(u8.len(), "見出し (400 バイト) の途中で終わっている")); }
    if u8[199] != 0x0A || u8[399] != 0x0A { return Err(jwk_bad(if u8[199] != 0x0A { 199 } else { 399 }, "見出しの区切りの改行が無い")); }
    let csv_end = match u8[200..].iter().position(|&c| c == 0) { Some(i) if 200 + i <= 399 => 200 + i, _ => 399 };
    let csv_s = latin1(&u8[200..csv_end]);
    let csv = js_trim(&csv_s);
    if !csv.chars().all(|c| matches!(c, '-' | '+' | '0'..='9' | '.' | ',' | 'e' | 'E' | ' ')) { return Err(jwk_bad(200, "図形の数の欄が数字でない")); }
    let f: Vec<&str> = csv.split(',').map(|s| s.trim_matches(' ')).collect();
    if f.len() < 7 { return Err(jwk_bad(200, "図形の数の欄が 7 個に足りない")); }
    let int = |i: usize| -> Result<f64, Fail> {
        let v = js_number(f[i].as_bytes());
        if !(v.is_finite() && v.fract() == 0.0) || v < 0.0 { return Err(jwk_bad(200, &format!("{} 番目の数が 0 以上の整数でない", i + 1))); }
        Ok(v)
    };
    let (lines, arcs, points, texts) = (int(0)?, int(1)?, int(2)?, int(3)?);
    let pool_len = if f.len() >= 8 { int(7)? } else { 0.0 };   // 【変更 0.12861】7 欄は置き場なし
    if lines + arcs + points + texts > records_max { return Err(jwk_bad(200, "図形の数が多すぎる")); }
    if pool_len > pool_max { return Err(jwk_bad(200, "文字列の置き場が大きすぎる")); }
    let no_scale = f.len() < 9;   // 【追加 0.12861】縮尺の欄が無ければ 1/1 (実寸) で描き、画面で知らせる
    let sc = if no_scale { 1.0 } else { js_number(f[8].as_bytes()) };
    let scale = if sc > 0.0 && sc.is_finite() { sc } else { 1.0 };
    let (lines, arcs, points, texts, pool_len) = (lines as usize, arcs as usize, points as usize, texts as usize, pool_len as usize);
    let lines_at = HEADER; let arcs_at = lines_at + lines * 22; let points_at = arcs_at + arcs * 32;
    let texts_at = points_at + points * 12; let pool_at = texts_at + texts * 24; let end = pool_at + pool_len;
    if u8.len() < end { return Err(jwk_bad(u8.len(), "ファイルが図形の数より短い (途中で切れている)")); }
    let cstr = |a: usize, b: usize| -> Vec<u16> { let s = &u8[a..b]; let z = s.iter().position(|&c| c == 0).unwrap_or(s.len()); let t = js_trim(&sjis_decode(&s[..z])).to_string(); u16s(if t.chars().all(|c| c == '.' || c == ' ') { "" } else { &t }) };   // 【変更 0.12861】'.' と空白だけの段は空
    let info = JwkInfo { name: cstr(40, 72), note: cstr(72, 104), scale, trailing: u8.len() - end, no_scale };
    // 記録
    let f32 = |at: usize| f32::from_le_bytes([u8[at], u8[at + 1], u8[at + 2], u8[at + 3]]) as f64;
    let u16at = |at: usize| u16::from_le_bytes([u8[at], u8[at + 1]]) as u32;
    // 【変更 0.13871】線と円弧のペン番号 0・7 以上は 9 (補助線色)。前は 90 以上を描かなかった (仕様書版 3)
    let stroke = |at: usize| Stroke { style: u8[at] as u32, color: if (1..=6).contains(&u8[at + 1]) { u8[at + 1] as u32 } else { 9 }, g: (u8[at + 2] >> 4) as u32, l: (u8[at + 2] & 15) as u32 };
    let fin = |v: &[f64]| v.iter().all(|x| x.is_finite());
    let mut out: Vec<Rec> = Vec::new();
    for i in 0..lines {
        let at = lines_at + i * 22;
        let (x1, y1, x2, y2) = (f32(at), f32(at + 4), f32(at + 8), f32(at + 12));
        if !fin(&[x1, y1, x2, y2]) { warns.push((format!("JWK の線 ({at} バイト目)"), "座標が数でない".into())); continue; }
        let st = stroke(at + 16);
        out.push(Rec::Line { x1, y1, x2, y2, st });
    }
    let angle = |at: usize| i32::from_le_bytes([u8[at], u8[at + 1], u8[at + 2], u8[at + 3]]) as f64 / 65536.0;
    let wrap = |v: f64| { let w = ((v % 360.0) + 360.0) % 360.0; if w >= 360.0 { 0.0 } else { w } };
    for i in 0..arcs {
        let at = arcs_at + i * 32;
        let (cx, cy, r, fl) = (f32(at), f32(at + 4), f32(at + 8), u16at(at + 12));
        if !fin(&[cx, cy, r]) || !(r > 0.0) || fl == 0 {
            let why = if !fin(&[cx, cy, r]) { "座標が数でない" } else if r > 0.0 { "扁平率が 0" } else { "半径が正でない" };
            warns.push((format!("JWK の円弧 ({at} バイト目)"), why.into()));
            continue;
        }
        let (s0, e0, t0) = (angle(at + 14), angle(at + 18), angle(at + 22));
        let closed = ((e0 - s0).abs() - 360.0).abs() <= 2.0 / 65536.0;
        let start = wrap(s0);
        let end = if closed { start } else { wrap(e0) };
        let st = stroke(at + 26);
        out.push(Rec::Arc { cx, cy, r, fl: fl as f64 / 10000.0, start, end, tilt: wrap(t0), full: start == end, st });
    }
    for i in 0..points {
        let at = points_at + i * 12;
        let (x, y) = (f32(at), f32(at + 4));
        if !fin(&[x, y]) { warns.push((format!("JWK の点 ({at} バイト目)"), "座標が数でない".into())); continue; }
        if u8[at + 9] >= 90 { continue; }   // 【追加 0.12861】
        out.push(Rec::Point { x, y, g: (u8[at + 8] >> 4) as u32, l: (u8[at + 8] & 15) as u32, color: u8[at + 9] as u32 });
    }
    // 【変更 0.13871】文字の番地は下位 (str_offset) をそのまま置き場の中の位置にする (上位は使わない。仕様書版 3)。
    //   置き場の外なら置き場の頭から NUL で区切って順に
    let mut seq: usize = 0;
    for i in 0..texts {
        let at = texts_at + i * 24;
        let (x1, y1, x2, y2) = (f32(at), f32(at + 4), f32(at + 8), f32(at + 12));
        let mut rel = u16at(texts_at + i * 24 + 16) as usize;
        if rel >= pool_len { rel = seq; }
        let s_at = pool_at + rel;
        let lim = (pool_at + pool_len).min(s_at + text_bytes as usize + 1);
        let n = if lim > s_at { match u8[s_at..lim].iter().position(|&c| c == 0) { Some(n) => n, None => lim - s_at } } else { 0 };
        seq = rel + n + 1;
        if !fin(&[x1, y1, x2, y2]) { warns.push((format!("JWK の文字 ({at} バイト目)"), "座標が数でない".into())); continue; }
        let lay = u8[at + 21];
        let content = if n > 0 { u16s(&crate::base::textdec::jw_sjis(&u8[s_at..s_at + n])) } else { Vec::new() };
        out.push(Rec::Text { x1, y1, x2, y2, g: (lay >> 4) as u32, l: (lay & 15) as u32, preset: u8[at + 20] as usize, content, bytes: n, vert: u8[at + 22] & 0x20 != 0 });   // 【追加 0.13871】0x20 = 縦字 (JWC と同じ)
    }
    Ok((info, out))
}

/// JWK: normalize (縮尺の分母で割った mm。原点は基準点のまま)
fn jwk_normalize(scale: f64, recs: &[Rec]) -> Vec<Shape> {
    let k = 1.0 / scale;
    let px = |x: f64| x * k;
    let py = |y: f64| y * k;
    let mut out = Vec::new();
    for r in recs {
        match r {
            Rec::Line { x1, y1, x2, y2, st } => out.push(Shape::Line { g: st.g, l: st.l, color: st.color, style: jwc_style(st.style), x1: px(*x1), y1: py(*y1), x2: px(*x2), y2: py(*y2) }),
            Rec::Arc { cx, cy, r, fl, start, end, tilt, full, st } => out.push(arc_shape(*cx, *cy, *r, *fl, *start, *end, *tilt, *full, st, &px, &py, k)),
            Rec::Point { x, y, g, l, color } => out.push(Shape::Point { g: *g, l: *l, color: *color, x: px(*x), y: py(*y) }),
            Rec::Text { x1, y1, x2, y2, g, l, preset, content, bytes, vert } => {
                if *bytes == 0 { continue; }
                let (sx1, sy1, sx2, sy2) = (px(*x1), py(*y1), px(*x2), py(*y2));
                let p = JWK_PRESETS.get(*preset).copied().unwrap_or(JWK_PRESETS[0]);
                let (size_x, size_y, spacing);
                if p[1] > 0.0 && p[2] > 0.0 { size_x = p[1] / 10.0; size_y = p[2] / 10.0; spacing = p[3] / 10.0; }
                else {
                    let w = 2.0 * crate::cad::common::acis::hypot2(sx2 - sx1, sy2 - sy1) / *bytes as f64;
                    let w = if w == 0.0 || w.is_nan() { 2.0 } else { w };
                    size_x = w; size_y = w; spacing = 0.0;
                }
                // 図形を単体で表示するときは、横書きの字送りを始点と終点の距離に合わせる (間隔 0、高さは幅と同じ。JWK 仕様書 5.1)。
                //   距離が 0 か表の字の幅の 0.05 倍より短いもの、特殊文字や改行のある文字は、上の表の大きさのまま。
                //   縦書きは仕様書で未確認なので、表の間隔を使い、字の幅が 1.5〜30 mm に収まるときだけ終点に合わせる (外れれば表の大きさ)
                let len = crate::cad::common::acis::hypot2(sx2 - sx1, sy2 - sy1);
                let single = split_lines(content).len() == 1;
                let fit = if *vert { if single { crate::cad::jww::text::fitted_cell(content, len, spacing).filter(|w| (1.5..=30.0).contains(w)).map(|w| (w, w, spacing)) } else { None } }
                    else if single && len > 0.0 && len >= 0.05 * size_x { crate::cad::jww::text::fitted_cell(content, len, 0.0).filter(|w| *w > 0.0).map(|w| (w, w, 0.0)) } else { None };
                let (size_x, size_y, spacing) = fit.unwrap_or((size_x, size_y, spacing));
                let angle = crate::cad::common::acis::atan2(*y2 - *y1, *x2 - *x1) * 180.0 / PI;
                out.push(Shape::Text { g: *g, l: *l, color: if (1.0..=6.0).contains(&p[0]) { p[0] as u32 } else { 9 }, x1: sx1, y1: sy1, x2: sx2, y2: sy2, size_x, size_y, spacing, angle, content: content.clone(), vert: *vert && (-135.0..-45.0).contains(&angle), center: false });
            }
            _ => {}
        }
    }
    out
}

/// toDocument の図形の所: 線・点・円弧 (enkoOutline)・文字 (行ごと、形は cad/jww/text.rs)。仮点は描かない
fn emit(o: &mut JwcOut, shapes: &[Shape]) {
    for s in shapes {
        match s {
            Shape::Line { g, l, color, style, x1, y1, x2, y2 } => { let p = o.prop(*g, *l, *color, *style, true); o.line(p, *x1, *y1, *x2, *y2); }
            Shape::Point { g, l, color, x, y } => { let p = o.prop(*g, *l, *color, 1, false); o.point(p, *x, *y); }
            Shape::Arc { g, l, color, style, cx, cy, r, fl, start, sweep, tilt, full } => {
                let d = PI / 180.0;
                let p = o.prop(*g, *l, *color, *style, true);
                o.enko(p, *cx, *cy, *r, start * d, sweep * d, tilt * d, *fl, *full);
            }
            Shape::Text { g, l, color, x1, y1, x2, y2, size_x, size_y, spacing, angle, content, vert, center } => {
                let lines = split_lines(content);
                let rad = angle * PI / 180.0;
                let pitch = size_y * 1.5;
                let single = lines.len() == 1;
                for (i, line) in lines.iter().enumerate() {
                    if line.is_empty() { continue; }
                    let p = o.prop(*g, *l, *color, 1, false);
                    let fi = i as f64;
                    let mut x = x1 + crate::cad::common::acis::sin(rad) * pitch * fi;
                    let mut y = y1 - crate::cad::common::acis::cos(rad) * pitch * fi;
                    let mut end = if single { crate::cad::common::acis::hypot2(x2 - x1, y2 - y1) } else { 0.0 };
                    // 【追加 0.12871】縦字は字を立てて上から下へ。送りは横書きと同じ (全角 1・半角 0.5) なので終点には合わせない
                    let vert = *vert && single;
                    // 【追加 0.12991】DOS 版の図面 (JWC) の文字は、本来の大きさのまま、その長さの中央を始点と終点の中央に合わせる (Jw_cad の画面で確かめた)
                    // 【変更 0.13871】図形 (JWK) は始点をそのまま使い、始点→終点は向きだけ (長さは文字の数と大きさから。仕様書版 3)
                    if let Some(len) = crate::cad::jww::text::drawn_length(line, *size_x, *size_y, *spacing, vert, single) && len > 0.0 {
                        let shift = if *center { (crate::cad::common::acis::hypot2(x2 - x1, y2 - y1) - len) / 2.0 } else { 0.0 };
                        x += crate::cad::common::acis::cos(rad) * shift;
                        y += crate::cad::common::acis::sin(rad) * shift;
                        end = len;
                    }
                    o.text(p, x, y, *size_y, *angle, line, *size_x, *spacing, if vert { 0.0 } else { end }, single, vert);
                }
            }
            Shape::Temp => {}
        }
    }
}

/// JWC (kind 0) か JWK (kind 1) を読んで図形の並びにする。結果は RESULT (JSON)・OUT_F64 (図形の並び)・OUT_TEXT (文字列)。
/// JSON: err?・warns・profile・paper・sheet (用紙に並べる大きさ)・paperName・groups (使うグループの [番号, 名前, 縮尺])・
///   keys・props・lay (keys ごとの [見せる, 表示のみ])・jwk? (名前・添え書き・縮尺・余り)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn jwc_doc(data: *const u8, len: usize, kind: u32, pool_max: f64, records_max: f64, text_bytes: u32) { unsafe {
    let u8 = bytes(data, len);
    crate::text_clear();
    let mut warns: Vec<(String, String)> = Vec::new();
    let mut jwk: Option<JwkInfo> = None;
    let r: Result<(Head, Vec<Shape>), Fail> = if kind == 1 {
        jwk_records(u8, pool_max, records_max, text_bytes, &mut warns).map(|(info, recs)| {
            let shapes = jwk_normalize(info.scale, &recs);
            let vis = [true, true];
            let head = Head { pen_mm: [0.0; 6], profile: "jwk_sym_v1", paper: -1.0, extent: 0.0, write: (0, 0), gstate: vec![vis; 16], lstate: vec![vis; 256], scales: vec![info.scale; 16],
                gnames: vec![Vec::new(); 16], lnames: vec![Vec::new(); 256], presets: Vec::new() };
            jwk = Some(info);
            (head, shapes)
        })
    } else {
        jwc_records(u8, pool_max, records_max, text_bytes).and_then(|(h, recs)| { let s = jwc_normalize(&h, &recs, &mut warns)?; Ok((h, s)) })
    };
    let mut j = Json::new();
    j.raw("{");
    j.k("warns").raw("[");
    for (w, m) in &warns { j.sep().raw("[").str(w).raw(",").str(m).raw("]"); }
    j.raw("]");
    let ops = match r {
        Err((c, m)) => { j.k("err").raw("[").str(c).raw(",").str(&m).raw("]"); Vec::new() }
        Ok((h, shapes)) => {
            let mut o = JwcOut::new(&h.lnames, &h.gnames);
            o.pens(h.pen_mm);
            emit(&mut o, &shapes);
            j.k("profile").str(h.profile).k("paper").num(h.paper);
            match paper_size(h.paper) { Some((w, hh, _)) => { j.k("sheet").raw("[").num(w).raw(",").num(hh).raw("]"); } None => { j.k("sheet").raw("null"); } }
            j.k("paperName").str(paper_size(h.paper).or_else(|| paper_large(h.paper)).map_or("", |p| p.2));
            // 使うグループ (仮点を除く図形のあるもの、番号の順)
            let mut used = [false; 16];
            for s in &shapes { if let Some(g) = s.group() && (g as usize) < 16 { used[g as usize] = true; } }
            j.k("groups").raw("[");
            for g in 0..16 { if used[g] { j.sep().raw("[").num(g as f64).raw(",").str(js_trim(&String::from_utf16_lossy(&h.gnames[g]))).raw(",").num(h.scales[g]).raw("]"); } }
            j.raw("]");
            // レイヤ: グループかレイヤが見えなければ隠す。書込みレイヤは隠さない。見せて編集できないものは表示のみ
            j.k("lay").raw("[");
            for id in 0..o.key_count() {
                let (g, l) = o.layer_of(id);
                let (gs, ls) = (h.gstate[g as usize], h.lstate[(g * 16 + l) as usize]);
                let is_write = (g, l) == h.write;
                let shown = is_write || (gs[1] && ls[1]);
                let disp = shown && !is_write && !(gs[0] && ls[0]);
                j.sep().raw(if shown { "[1," } else { "[0," }).raw(if disp { "1]" } else { "0]" });
            }
            j.raw("]");
            if let Some(info) = &jwk {
                j.k("jwk").raw("[").str(&String::from_utf16_lossy(&info.name)).raw(",").str(&String::from_utf16_lossy(&info.note)).raw(",").num(info.scale).raw(",").num(info.trailing as f64).raw(",").num(if info.no_scale { 1.0 } else { 0.0 }).raw("]");
            }
            o.finish(&mut j)
        }
    };
    j.raw("}");
    crate::set_result(j.s.into_bytes());
    crate::OUT_F64 = ops;
}}
