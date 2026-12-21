// =================================================================================================
// 【追加 0.10971】SXF のフィーチャの形 (SFC と、P21 のフィーチャの形) の図面の組み立て (4 回目の洗い出しの 1 の第 1 段)。
//   0.10815 までの TypeScript (sxf-sfc.ts の SxfFeatureParser.convert・_sfcDefs・_sfcFeatures・_sfcCurves・_sfcBlocks・_sfcAssemble・
//   textOf・parseAnnotation・geometricOf・bezierSpline・symbolNameText・curvePoints・joinCurves・append*Vertices、
//   sxf-annot.ts の SxfAnnot.arrow・marker・clothoid・arcEndDir・dirAtEnd・nearEnd、sxf-hatch.ts の SxfHatchParser.parseHatchEntities・
//   tileSegments・resolvePredefHatchAngle・extractBoundaries、sxf-constants.ts の propsForEntity・resolveColor・lineTypeName・lineWidthMm・
//   rgbToHex・userFontPattern) を写した。0.10815 の TypeScript は tests/unit/ref/sxf-10971/ に凍結し、tests/unit/wasm-kernels-10971.test.ts で
//   同じ図面になることを確かめる。
//
//   切り分け (sxf_text.rs の mode 6 = SFC、7 = P21 のフィーチャの形) が見つけたフィーチャをここに蓄え (引数の文字の区間と、sxf_sfc.rs が読んだ
//   [I, D, L] の値)、sxf_feat_convert で図面にする。結果は OUT_F64 (点・輪・属性・図形・図面の表の並び) と RESULT (文字の表。UTF-16LE)。
//   JS (sxf-sfc.ts の sxfFeatDoc) は並びのとおりに Point2D・EntityProperties・図形・レイヤ・ブロックを作るだけにする。
//   同じ点・同じ属性・同じ輪の配列を、前の JS と同じ所で共有する (塗りの外形の点は外形の折れ線と同じ物、矢印の図形は 1 つの属性を共有するなど)。
//
//   JS の決まりに合わせる所:
//   ・図形の表 (entityMap) は JS の物の鍵の順 (配列の番号になる鍵は小さい順、ほかは入れた順) で回す。鍵は String(番号)
//   ・番号の Map・Set は SameValueZero (-0 と 0、NaN どうしは同じ)
//   ・Math.min・max は NaN を返す。三角関数と hypot は JS の Math を import して呼ぶ (値を前と同じにするため)
//   ・例外になった所 (引数の番号が外・線種の番号が 1〜15 の整数でない) はフィーチャごとに読み飛ばし、知らせの文を返す
// =================================================================================================
use crate::sxf_sfc::{parse_float, parse_int};
use crate::sxf_text::{self as tx, Id, P};
use crate::jsutil::js_num_str;
use std::collections::{HashMap, HashSet};

#[link(wasm_import_module = "env")]
extern "C" {
    fn js_atan2(y: f64, x: f64) -> f64;   // JS の Math.atan2 を呼ぶ (wasm の外の部品)
    fn js_sin(x: f64) -> f64;   // JS の Math.sin を呼ぶ (wasm の外の部品)
    fn js_cos(x: f64) -> f64;   // JS の Math.cos を呼ぶ (wasm の外の部品)
    fn js_hypot2(a: f64, b: f64) -> f64;   // JS の Math.hypot (2 引数) を呼ぶ (wasm の外の部品)
}
fn atan2(y: f64, x: f64) -> f64 { unsafe { js_atan2(y, x) } }   // JS の Math.atan2 (結果を JS と同じにするため JS 側を呼ぶ)
fn sin(x: f64) -> f64 { unsafe { js_sin(x) } }   // JS の Math.sin
fn cos(x: f64) -> f64 { unsafe { js_cos(x) } }   // JS の Math.cos
fn hypot(a: f64, b: f64) -> f64 { unsafe { js_hypot2(a, b) } }   // JS の Math.hypot (2 引数)
const PI: f64 = std::f64::consts::PI;
const SQRT1_2: f64 = std::f64::consts::FRAC_1_SQRT_2;

/// Math.min (NaN があれば NaN、-0 は 0 より小さい)
fn jmin(a: f64, b: f64) -> f64 { if a.is_nan() || b.is_nan() { f64::NAN } else if a == b { if a.is_sign_negative() { a } else { b } } else if a < b { a } else { b } }
/// Math.max (NaN があれば NaN、0 は -0 より大きい)
fn jmax(a: f64, b: f64) -> f64 { if a.is_nan() || b.is_nan() { f64::NAN } else if a == b { if a.is_sign_positive() { a } else { b } } else if a > b { a } else { b } }
/// Number.isFinite
fn fin(v: f64) -> bool { v.is_finite() }
/// SameValueZero の鍵
fn kb(v: f64) -> u64 { if v == 0.0 { 0 } else if v.is_nan() { 0x7ff8_0000_0000_0000 } else { v.to_bits() } }
/// String(v) が配列の番号 (0〜2^32-2 の整数) になるか (JS の物の鍵の順で先に小さい順に並ぶ)
fn is_index(v: f64) -> bool { v >= 0.0 && v <= 4294967294.0 && v.fract() == 0.0 }
/// x | 0 (ToInt32)
fn to_int32(v: f64) -> i32 {
    if !v.is_finite() { return 0; }
    let t = v.trunc();
    let m = t.rem_euclid(4294967296.0);
    (if m >= 2147483648.0 { m - 4294967296.0 } else { m }) as i32
}

// ---- 蓄え ----
struct Feat { id: f64, name: u32, p0: u32, np: u32, v0: u32, comment: bool }
pub(crate) struct Store { feats: Vec<Feat>, pars: Vec<(u32, u32)>, bytes: Vec<u8>, vals: Vec<f64>, names: Vec<Vec<u8>> }
static mut ST: Option<Store> = None;
fn st() -> &'static mut Store {   // SXF のフィーチャの蓄え (Store) を返す (無ければ空で作る)
    unsafe { (*std::ptr::addr_of_mut!(ST)).get_or_insert_with(|| Store { feats: Vec::new(), pars: Vec::new(), bytes: Vec::new(), vals: Vec::new(), names: Vec::new() }) }
}
/// 切り分けを始める前に空にする
pub(crate) fn clear() { unsafe { *std::ptr::addr_of_mut!(ST) = None; } }
/// 切り分け (mode 6・7) が見つけたフィーチャを蓄える。comment は P21 の注釈から拾ったもの
pub(crate) fn store(flags: u32, id: &Id, name: u32, ps: &[P], buf: &[u8], own: &[u8], str_bytes: &[u8]) {
    let s = st();
    let idv = match *id {
        Id::Num(v) => v,
        // 数にできなかった番号 (JS は parseInt(str.substring(a, b))。str はこの回の受け皿 STR を UTF-8 として読んだ文字、a・b は UTF-16 の位置)
        Id::Text(a, b) => {
            let u: Vec<u16> = String::from_utf8_lossy(str_bytes).encode_utf16().collect();
            let (a, b) = ((a as usize).min(u.len()), (b as usize).min(u.len()));
            parse_int(&String::from_utf16_lossy(&u[a..b.max(a)]))
        }
    };
    let p0 = s.pars.len() as u32;
    for p in ps {
        let b = match *p { P::Slice(x, y) => &buf[x..y], P::Owned(x, y) => &own[x..y] };
        let a = s.bytes.len() as u32;
        s.bytes.extend_from_slice(b);
        s.pars.push((a, s.bytes.len() as u32));
    }
    let v0 = s.vals.len() as u32;
    crate::sxf_sfc::args_vals(ps, buf, own, &mut s.vals);
    s.feats.push(Feat { id: idv, name, p0, np: ps.len() as u32, v0, comment: flags & 0x100 != 0 });
}

// ---- 文字 (UTF-16) ----
pub(crate) type U16s = Vec<u16>;
pub(crate) fn u16s(s: &str) -> U16s { s.encode_utf16().collect() }   // &str を UTF-16 の並びにする
fn is_ws16(c: u16) -> bool { matches!(c, 9..=13 | 32 | 0xa0 | 0x1680 | 0x2000..=0x200a | 0x2028 | 0x2029 | 0x202f | 0x205f | 0x3000 | 0xfeff) }   // JS の空白文字 (trim が除くもの) か
fn trim16(s: &[u16]) -> &[u16] {   // UTF-16 の列の前後の空白を除く (JS の trim)
    let (mut a, mut b) = (0, s.len());
    while a < b && is_ws16(s[a]) { a += 1; }
    while b > a && is_ws16(s[b - 1]) { b -= 1; }
    &s[a..b]
}
/// p21StripQuotes
fn strip_quotes16(s: &[u16]) -> &[u16] { let t = trim16(s); if t.len() >= 2 && t[0] == 39 && t[t.len() - 1] == 39 { &t[1..t.len() - 1] } else { t } }
fn starts16(s: &[u16], i: usize, p: &[u8]) -> bool { i <= s.len() && s.len() - i >= p.len() && s[i..i + p.len()].iter().zip(p).all(|(a, b)| *a == *b as u16) }   // s の位置 i から ASCII の p で始まるか
fn index16(s: &[u16], from: usize, p: &[u8]) -> Option<usize> { (from..s.len()).find(|&i| starts16(s, i, p)) }   // 位置 from 以降で p が最初に現れる位置
fn hex_of(s: &[u16]) -> Option<u32> { let mut v = 0u32; for &c in s { v = v * 16 + char::from_u32(c as u32)?.to_digit(16)?; } Some(v) }
/// p21DecodeStepString(s, false, bs)
pub(crate) fn decode16(s0: &[u16], bs: bool) -> U16s {
    if s0.is_empty() || (!s0.contains(&92) && !s0.windows(2).any(|w| w == [39, 39])) { return s0.to_vec(); }
    let mut s: U16s = s0.to_vec();
    let mut sb: U16s = Vec::with_capacity(s.len());
    let mut i = 0;
    while i < s.len() {
        if i == 0 && starts16(&s, 0, b"\\'") && s.len() >= 4 && s[s.len() - 2] == 92 && s[s.len() - 1] == 39 { s = s[2..s.len() - 2].to_vec(); continue; }
        if bs && starts16(&s, i, b"\\\\") { sb.push(92); i += 2; continue; }
        if starts16(&s, i, b"\\X2\\") {
            let end = match index16(&s, i + 4, b"\\X0\\") { None => { sb.extend_from_slice(&s[i..]); break; } Some(e) => e };
            let hex = &s[i + 4..end];
            let mut j = 0;
            while j + 3 < hex.len() {
                let hx = &hex[j..j + 4];
                match hex_of(hx) { Some(v) => sb.push(v as u16), None => sb.extend_from_slice(hx) }
                j += 4;
            }
            i = end + 4;
        } else if starts16(&s, i, b"\\X4\\") {
            let end = match index16(&s, i + 4, b"\\X0\\") { None => { sb.extend_from_slice(&s[i..]); break; } Some(e) => e };
            let hex = &s[i + 4..end];
            let mut j = 0;
            while j + 7 < hex.len() {
                let hx = &hex[j..j + 8];
                match hex_of(hx) {
                    Some(cp) if cp <= 0x10FFFF => {
                        if cp >= 0x10000 { let c = cp - 0x10000; sb.push(0xD800 + (c >> 10) as u16); sb.push(0xDC00 + (c & 0x3ff) as u16); } else { sb.push(cp as u16); }
                    }
                    _ => sb.extend_from_slice(hx),
                }
                j += 8;
            }
            i = end + 4;
        } else if starts16(&s, i, b"\\X\\") && i + 5 <= s.len() && hex_of(&s[i + 3..i + 5]).is_some() {
            sb.push(hex_of(&s[i + 3..i + 5]).unwrap() as u16);
            i += 5;
        } else if s[i] == 39 && i + 1 < s.len() && s[i + 1] == 39 {
            sb.push(39);
            i += 2;
        } else {
            sb.push(s[i]);
            i += 1;
        }
    }
    sb
}
/// SxfFeatureParser.unquote (p21Unquote(s, false, true))
fn unquote(s: &[u16]) -> U16s { decode16(strip_quotes16(s), true) }
/// sxf-hatch の q: p21Unquote(s.trim()).trim()
fn hq(s: &[u16]) -> U16s { trim16(&decode16(strip_quotes16(trim16(s)), false)).to_vec() }
fn to_string16(s: &[u16]) -> String { String::from_utf16_lossy(s) }
/// parseInt(s) (16 進も)
fn pint(s: &[u16]) -> f64 { if s.iter().all(|&c| c < 0x80) { parse_int(&s.iter().map(|&c| c as u8 as char).collect::<String>()) } else { parse_int(&to_string16(s)) } }
/// parseInt(s, 10)
fn pint10(s: &[u16]) -> f64 {
    let mut i = 0;
    while i < s.len() && is_ws16(s[i]) { i += 1; }
    let mut neg = false;
    if i < s.len() && (s[i] == 45 || s[i] == 43) { neg = s[i] == 45; i += 1; }
    let d0 = i;
    while i < s.len() && (48..=57).contains(&s[i]) { i += 1; }
    if i == d0 { return f64::NAN; }
    let t: String = s[d0..i].iter().map(|&c| c as u8 as char).collect();
    let v: f64 = t.parse().unwrap_or(f64::NAN);
    if neg { -v } else { v }
}
/// parseFloat(s)
fn pfloat(s: &[u16]) -> f64 { parse_float(&to_string16(s)) }

// ---- JS の物 (鍵は String(番号)) ----
pub(crate) struct JsObj<V> { m: HashMap<u64, (f64, V, u64)>, seq: u64 }
impl<V: Clone> JsObj<V> {
    fn new() -> Self { JsObj { m: HashMap::new(), seq: 0 } }   // 空の JS オブジェクトを作る
    fn set(&mut self, k: f64, v: V) {   // 番号の鍵 k に値 v を入れる (既にあれば値だけ替え、順は変えない)
        let key = kb(k);
        if let Some(e) = self.m.get_mut(&key) { e.1 = v; return; }
        self.seq += 1;
        self.m.insert(key, (if k == 0.0 { 0.0 } else { k }, v, self.seq));
    }
    fn get(&self, k: f64) -> Option<&V> { self.m.get(&kb(k)).map(|e| &e.1) }   // 番号の鍵 k の値

    /// for (const k in obj) の順 (番号の鍵は小さい順、ほかは入れた順) の [番号, 値]
    fn entries(&self) -> Vec<(f64, V)> {
        let mut a: Vec<(f64, V, u64)> = self.m.values().map(|e| (e.0, e.1.clone(), e.2)).collect();
        a.sort_by(|x, y| {
            let (ix, iy) = (is_index(x.0), is_index(y.0));
            match (ix, iy) {
                (true, true) => x.0.partial_cmp(&y.0).unwrap(),
                (true, false) => std::cmp::Ordering::Less,
                (false, true) => std::cmp::Ordering::Greater,
                _ => x.2.cmp(&y.2),
            }
        });
        a.into_iter().map(|e| (e.0, e.1)).collect()
    }
}

// ---- 結果に出すもの ----
#[derive(Clone)]
pub(crate) enum Prop {
    Base { layer: u32, color: u32, code: f64, lt: u32, lw: Option<f64> },
    Fixed { base: u32, x: f64, y: f64 },
    /// 【追加 0.10972】AP202 の属性 EntityProperties.of(画層, 色, 線種, 太さ) (sxfColorCode なし)
    Plain { layer: u32, color: u32, lt: u32, lw: f64 },
    /// 【追加 0.10972】AP202 のレイヤの割り当て (replaceEntityProps): 元の属性の色 (同じ物)・線種・太さ・fixAt で、画層だけ替えた属性
    Relayer { from: u32, layer: u32 },
}
#[derive(Clone)]
pub(crate) enum Ent {
    Line { p: u32, a: u32, b: u32 },
    Poly { p: u32, closed: bool, v: Vec<u32> },
    PolyLoop { p: u32, closed: bool, l: u32 },
    Circle { p: u32, c: u32, r: f64 },
    Arc { p: u32, c: u32, r: f64, sa: f64, ea: f64, cw: bool },
    Ellipse { p: u32, c: u32, m: u32, ratio: f64, sp: f64, ep: f64 },
    Text { p: u32, pos: u32, h: f64, s: u32, rot: f64, ha: f64, va: f64, al: u32, vert: bool, fit_w: Option<f64>, fit_sp: Option<f64>, obl: Option<f64>, style: Option<u32> },
    Spline { p: u32, knots: Vec<f64>, c: Vec<u32> },
    /// 【追加 0.10972】制御点の並びを輪 (loops) の配列と同じ物にするスプライン (AP202 の同じ曲線を何度も描くとき)
    SplineLoop { p: u32, knots: Vec<f64>, l: u32 },
    Insert { p: u32, name: u32, pos: u32, sx: f64, sy: f64, rot: f64 },
    /// ty: 0 塗り・1 線の模様 (patLines)・2 既定義
    Hatch { p: u32, ty: u8, loops: Vec<u32>, pat: u32, ang: f64, scl: f64, line: Option<([f64; 5], Vec<f64>)>, share: bool },   // share: 前のハッチングと同じ輪の配列 (JS で同じ物)
    Wipeout { p: u32, v: Vec<u32> },
    Solid { p: u32, q: [u32; 4] },
    Point { p: u32, pos: u32 },
}
/// 例外 (JS の TypeError の文)
struct Thrown(String);
type R<T> = Result<T, Thrown>;

pub(crate) const SXF_FONTS: [(&str, &str); 15] = [
    ("continuous", "CONTINUOUS"), ("dashed", "DASHED"), ("dashed spaced", "SXF_DASHED_SPACED"), ("long dashed dotted", "SXF_LONG_DASHED_DOTTED"),
    ("long dashed double-dotted", "SXF_LONG_DASHED_DOUBLE_DOTTED"), ("long dashed triplicate-dotted", "SXF_LONG_DASHED_TRIPLICATE_DOTTED"), ("dotted", "DOT"),
    ("chain", "CENTER"), ("chain double dash", "PHANTOM"), ("dashed dotted", "SXF_DASHED_DOTTED"), ("double-dashed dotted", "SXF_DOUBLE_DASHED_DOTTED"),
    ("dashed double-dotted", "SXF_DASHED_DOUBLE_DOTTED"), ("double-dashed double-dotted", "SXF_DOUBLE_DASHED_DOUBLE_DOTTED"),
    ("dashed triplicate-dotted", "SXF_DASHED_TRIPLICATE_DOTTED"), ("double-dashed triplicate-dotted", "SXF_DOUBLE_DASHED_TRIPLICATE_DOTTED"),
];
/// 既定義の線種の形 (mm。正 = 線、負 = 空き)。実線は無し
pub(crate) fn font_pattern(i: usize) -> &'static [f64] {
    match i {
        1 => &[6.0, -1.5], 2 => &[6.0, -6.0], 3 => &[12.0, -1.5, 0.25, -1.5], 4 => &[12.0, -1.5, 0.25, -1.5, 0.25, -1.5],
        5 => &[12.0, -1.5, 0.25, -1.5, 0.25, -1.5, 0.25, -1.5], 6 => &[0.25, -1.5], 7 => &[12.0, -1.5, 3.5, -1.5], 8 => &[12.0, -1.5, 3.5, -1.5, 3.5, -1.5],
        9 => &[6.0, -1.5, 0.25, -1.5], 10 => &[6.0, -1.5, 6.0, -1.5, 0.25, -1.5], 11 => &[6.0, -1.5, 0.25, -1.5, 0.25, -1.5],
        12 => &[6.0, -1.5, 6.0, -1.5, 0.25, -1.5, 0.25, -1.5], 13 => &[6.0, -1.5, 0.25, -1.5, 0.25, -1.5, 0.25, -1.5],
        14 => &[6.0, -1.5, 6.0, -1.5, 0.25, -1.5, 0.25, -1.5, 0.25, -1.5],
        _ => &[],
    }
}
const LINE_WIDTHS: [f64; 9] = [0.13, 0.18, 0.25, 0.35, 0.50, 0.70, 1.00, 1.40, 2.00];
const COLORS: [&str; 16] = ["#000000", "#ff0000", "#00ff00", "#0000ff", "#ffff00", "#ff00ff", "#00ffff", "#ffffff", "#c00080", "#c08040", "#ff8000", "#80c080", "#0080ff", "#8040ff", "#c0c0c0", "#808080"];
const KNOWN: [&str; 35] = ["angular_dim_feature", "arc_feature", "balloon_feature", "circle_feature", "clothoid_feature", "composite_curve_org_feature",
    "curve_dim_feature", "diameter_dim_feature", "drawing_attribute_feature", "drawing_sheet_feature", "ellipse_arc_feature", "ellipse_feature",
    "externally_defined_hatch_feature", "externally_defined_symbol_feature", "fill_area_style_colour_feature", "fill_area_style_hatching_feature",
    "fill_area_style_tiles_feature", "label_feature", "layer_feature", "line_feature", "linear_dim_feature", "point_marker_feature", "polyline_feature",
    "radius_dim_feature", "sfig_locate_feature", "sfig_org_feature", "spline_feature", "text_font_feature", "text_string_feature",
    "user_defined_colour_feature", "user_defined_font_feature", "width_feature", "pre_defined_colour_feature", "pre_defined_font_feature", "pre_defined_colour"];
const ANNOTATIONS: [&str; 10] = ["linear_dim_feature", "angular_dim_feature", "curve_dim_feature", "radius_dim_feature", "diameter_dim_feature", "label_feature",
    "balloon_feature", "point_marker_feature", "clothoid_feature", "externally_defined_symbol_feature"];

/// 限り (common/limits.ts)
pub(crate) struct Lim { pub(crate) curve_members: f64, pub(crate) ellipse_max: f64, pub(crate) tile_max: f64, pub(crate) tile_segs: f64 }

/// 1 つのフィーチャの引数の読み方 (SxfFeat の I・D・DL・IL・S)
#[derive(Clone, Copy)]
struct F<'a> { s: &'a Store, i: usize }
impl<'a> F<'a> {
    fn f(&self) -> &'a Feat { &self.s.feats[self.i] }   // このフィーチャの記録 (Feat)
    fn n(&self) -> usize { self.f().np as usize }   // 引数の数
    fn id(&self) -> f64 { self.f().id }   // フィーチャの番号
    fn name(&self) -> &'a [u8] { &self.s.names[self.f().name as usize] }   // フィーチャの名前 (バイト列)
    fn v(&self, k: usize, q: usize) -> R<f64> {   // k 番目の引数の q 番目の値を取り出す (範囲外は例外)
        if k >= self.n() { return Err(Thrown(format!("SXF のフィーチャの {} 番目の引数がありません", k + 1))); }
        Ok(self.s.vals[self.f().v0 as usize + 3 * k + q])
    }
    fn i_(&self, k: usize) -> R<f64> { self.v(k, 0) }   // k 番目の引数の整数
    fn d(&self, k: usize) -> R<f64> { self.v(k, 1) }   // k 番目の引数の実数
    fn dl(&self, k: usize) -> R<Vec<f64>> {   // k 番目の引数を実数の並びで取り出す (単独の値も 1 つの並びになる)
        let l = self.v(k, 2)?;
        if l < 0.0 { let d = self.s.vals[self.f().v0 as usize + 3 * k + 1]; return Ok(if d.is_nan() { vec![] } else { vec![d] }); }
        let l = l as usize;
        let c = self.s.vals[l] as usize;
        Ok(self.s.vals[l + 1..l + 1 + c].to_vec())
    }
    fn il(&self, k: usize) -> R<Vec<f64>> {   // k 番目の引数を整数の並びで取り出す (単独の値も 1 つの並びになる)
        let l = self.v(k, 2)?;
        if l < 0.0 { return Ok(vec![self.s.vals[self.f().v0 as usize + 3 * k]]); }
        let l = l as usize;
        let at = l + 1 + self.s.vals[l] as usize;
        let c = self.s.vals[at] as usize;
        Ok(self.s.vals[at + 1..at + 1 + c].to_vec())
    }
    /// 引数の文字 (無い番号は None = undefined)
    fn s_(&self, k: isize) -> Option<U16s> {
        if k < 0 || k as usize >= self.n() { return None; }
        let (a, b) = self.s.pars[self.f().p0 as usize + k as usize];
        Some(String::from_utf8_lossy(&self.s.bytes[a as usize..b as usize]).encode_utf16().collect())
    }
    /// S(k) (番号は範囲内と分かっているとき)
    fn s(&self, k: usize) -> U16s { self.s_(k as isize).unwrap_or_default() }
}

pub(crate) struct Ctx<'a> {
    pub(crate) s: &'a Store,
    pub(crate) feats: Vec<usize>,
    pub(crate) lim: Lim,
    pub(crate) pts: Vec<(f64, f64)>,
    pub(crate) loops: Vec<Vec<u32>>,
    pub(crate) props: Vec<Prop>,
    pub(crate) ents: Vec<Ent>,
    pub(crate) strs: Vec<U16s>,
    pub(crate) smap: HashMap<U16s, u32>,
    pub(crate) layer_names: JsObj<U16s>,
    pub(crate) user_colors: HashMap<u64, U16s>,
    pub(crate) user_fonts: HashMap<u64, (U16s, Vec<f64>)>,
    pub(crate) user_font_list: Vec<(f64, Vec<f64>)>,
    pub(crate) user_widths: HashMap<u64, f64>,
    pub(crate) user_width_list: Vec<(f64, f64)>,
    pub(crate) font_names: Vec<U16s>,
    pub(crate) vert_horiz: f64,
    pub(crate) non_jis: f64,
    pub(crate) dims: Vec<(f64, u32)>,
    pub(crate) skips: Vec<String>,
}

impl<'a> Ctx<'a> {
    fn fe(&self, k: usize) -> F<'a> { F { s: self.s, i: self.feats[k] } }   // k 番目のフィーチャの読み手を作る
    pub(crate) fn pt(&mut self, x: f64, y: f64) -> u32 { self.pts.push((x, y)); (self.pts.len() - 1) as u32 }   // 点 (x, y) を足して番号を返す
    pub(crate) fn xy(&self, p: u32) -> (f64, f64) { self.pts[p as usize] }   // 点の番号 p の座標
    pub(crate) fn ent(&mut self, e: Ent) -> u32 { self.ents.push(e); (self.ents.len() - 1) as u32 }   // 図形 e を足して番号を返す
    pub(crate) fn sid(&mut self, s: &[u16]) -> u32 {   // 文字列を表に入れて番号を返す (同じ文字列は同じ番号)
        if let Some(&i) = self.smap.get(s) { return i; }
        let i = self.strs.len() as u32;
        self.strs.push(s.to_vec());
        self.smap.insert(s.to_vec(), i);
        i
    }
    pub(crate) fn sid_str(&mut self, s: &str) -> u32 { let u = u16s(s); self.sid(&u) }   // &str 版の sid
    fn skip(&mut self, e: Thrown) { self.skips.push(e.0); }   // 読めなかった理由を覚えて飛ばす

    // ---- SxfConstants ----
    /// lineTypeName (1〜15 の整数でない番号は JS が例外になる)
    fn line_type_name(&self, code: f64) -> R<U16s> {
        if code >= 1.0 && code <= 15.0 {
            if code.fract() != 0.0 { return Err(Thrown("Cannot read properties of undefined (reading '1')".into())); }
            return Ok(u16s(SXF_FONTS[code as usize - 1].1));
        }
        Ok(self.user_fonts.get(&kb(code)).map(|u| u.0.clone()).unwrap_or_default())
    }
    /// lineTypePattern
    fn line_type_pattern(&self, code: f64) -> R<Option<Vec<f64>>> {
        if code >= 1.0 && code <= 15.0 {
            if code.fract() != 0.0 { return Err(Thrown("Cannot read properties of undefined (reading '2')".into())); }
            let p = font_pattern(code as usize - 1);
            return Ok(if code == 1.0 { None } else { Some(p.to_vec()) });
        }
        Ok(self.user_fonts.get(&kb(code)).map(|u| u.1.clone()))
    }
    /// lineWidthMm (1〜9 の整数でない番号は undefined)
    fn line_width(&self, code: f64) -> Option<f64> {
        if code >= 1.0 && code <= 9.0 { return if code.fract() == 0.0 { Some(LINE_WIDTHS[code as usize - 1]) } else { None }; }
        let u = self.user_widths.get(&kb(code)).copied();
        Some(match u { Some(v) if v > 0.0 => v, _ => 0.25 })
    }
    fn resolve_color(&self, code: f64) -> U16s {   // 色の番号を #RRGGBB にする (1〜16 は既定の表、それ以外は利用者の定義、無ければ黒)
        if code >= 1.0 && code <= 16.0 { return u16s(if code.fract() == 0.0 { COLORS[code as usize - 1] } else { "#000000" }); }
        match self.user_colors.get(&kb(code)) { Some(v) if !v.is_empty() => v.clone(), _ => u16s("#000000") }
    }
    /// propsForEntity
    fn props(&mut self, layer: f64, color: f64, lt: f64, lw: f64) -> R<u32> {
        let ln = match self.layer_names.get(layer) { Some(v) if !v.is_empty() => v.clone(), _ => u16s(&js_num_str(layer)) };
        let col = self.resolve_color(color);
        let ltn = self.line_type_name(lt)?;
        let w = self.line_width(lw);
        let (l, c, t) = (self.sid(&ln), self.sid(&col), self.sid(&ltn));
        self.props.push(Prop::Base { layer: l, color: c, code: color, lt: t, lw: w });
        Ok((self.props.len() - 1) as u32)
    }
    /// sxfFixedProps
    pub(crate) fn fixed(&mut self, base: u32, x: f64, y: f64) -> u32 { self.props.push(Prop::Fixed { base, x, y }); (self.props.len() - 1) as u32 }
    /// resolveLayerCode
    fn resolve_layer_code(&self, s: &[u16]) -> f64 {
        let n = pint(s);
        if !n.is_nan() { return n; }
        for (code, name) in self.layer_names.entries() { if name == s { return pint(&u16s(&js_num_str(code))); } }
        0.0
    }

    // ---- 文字 (textOf) ----
    fn text_of(&mut self, a: F, i: usize, layer: f64, color: f64, font: f64) -> R<Option<u32>> {
        if a.n() < i + 7 { return Ok(None); }
        let str_ = unquote(&a.s(i));
        if str_.is_empty() { return Ok(None); }
        let x = a.d(i + 1)?;
        let y = a.d(i + 2)?;
        if !fin(x) || !fin(y) { return Ok(None); }
        let angle = if a.n() > i + 6 { let v = a.d(i + 6)?; if v == 0.0 || v.is_nan() { 0.0 } else { v } } else { 0.0 };
        let bpnt = if a.n() > i + 8 { a.i_(i + 8)? } else { 1.0 };
        let bidx = if bpnt >= 1.0 && bpnt <= 9.0 { bpnt } else { 1.0 };
        let ha = (bidx - 1.0) % 3.0;
        let va = [1.0, 2.0, 3.0][((bidx - 1.0) / 3.0).floor() as usize];
        let dpnt = if a.n() > i + 9 { a.i_(i + 9)? } else { 1.0 };
        let p6 = a.d(i + 3)?;
        let p7 = a.d(i + 4)?;
        let vert = dpnt == 2.0;
        let h = if vert { p7 } else { p6 };
        let fit_len = if vert { p6 } else { p7 };
        let pos = self.pt(x, y);
        let al = self.pt(x, y);
        let p = self.props(layer, color, 1.0, 1.0)?;
        let fit_w = if fin(fit_len) && fit_len > 0.0 { Some(fit_len) } else { None };
        let fit_sp = if a.n() > i + 5 { a.d(i + 5)? } else { 0.0 };
        let fit_sp = if fin(fit_sp) && fit_sp != 0.0 { Some(fit_sp) } else { None };
        let slant = if a.n() > i + 7 { a.d(i + 7)? } else { 0.0 };
        let obl = if fin(slant) && slant.abs() > 1e-9 && slant.abs() < 90.0 { Some(slant) } else { None };
        let fi = font - 1.0;
        let fname = if fi >= 0.0 && fi.fract() == 0.0 && (fi as usize) < self.font_names.len() { Some(self.font_names[fi as usize].clone()) } else { None };
        let fname = fname.filter(|v| !v.is_empty());
        let style = fname.as_ref().map(|v| self.sid(v));
        if let Some(f) = &fname { if f[0] == 64 && !vert { self.vert_horiz += 1.0; } }
        if non_jis(&str_) { self.non_jis += 1.0; }
        let s = self.sid(&str_);
        Ok(Some(self.ent(Ent::Text { p, pos, h, s, rot: angle, ha, va, al, vert, fit_w, fit_sp, obl, style })))
    }
    /// symbolNameText (用紙の上の 1 mm の文字)
    pub(crate) fn symbol_name_text(&mut self, name: &[u16], x: f64, y: f64, base: u32) -> u32 {
        let pos = self.pt(x, y);
        let al = self.pt(x, y);
        let p = self.fixed(base, x, y);
        let s = if name.is_empty() { self.sid_str("?") } else { self.sid(name) };
        self.ent(Ent::Text { p, pos, h: 1.0, s, rot: 0.0, ha: 1.0, va: 2.0, al, vert: false, fit_w: None, fit_sp: None, obl: None, style: None })
    }
    /// bezierSpline
    pub(crate) fn bezier_spline(&mut self, c: Vec<u32>, p: u32) -> u32 {
        let m = (c.len() as f64 - 1.0) / 3.0;
        let mut knots = Vec::new();
        if c.len() >= 4 && m.fract() == 0.0 {
            knots.extend_from_slice(&[0.0, 0.0, 0.0, 0.0]);
            let mut k = 1.0;
            while k < m { knots.extend_from_slice(&[k, k, k]); k += 1.0; }
            knots.extend_from_slice(&[m, m, m, m]);
        }
        self.ent(Ent::Spline { p, knots, c })
    }

    // ---- SxfAnnot ----
    /// SxfAnnot.arrow (props は呼ぶ側が先に作った属性)
    pub(crate) fn arrow(&mut self, out: &mut Vec<u32>, code: f64, x: f64, y: f64, ux: f64, uy: f64, r: f64, props: u32) {
        let k = if r > 0.0 && fin(r) { r } else { 1.0 };
        let len = hypot(ux, uy);
        if !(len > 0.0) || !fin(x) || !fin(y) { return; }
        let (ux, uy) = (ux / len, uy / len);
        let (nx, ny) = (-uy, ux);
        let fp = self.fixed(props, x, y);
        const L: f64 = 7.5;
        const H: f64 = 2.5 / 2.0;
        let p = |c: &mut Ctx, a: f64, b: f64| c.pt(x + (a * ux + b * nx) * k, y + (a * uy + b * ny) * k);
        if code == 1.0 { let v = vec![p(self, 0.0, 0.0), p(self, -L, H), p(self, -L, -H)]; out.push(self.ent(Ent::Wipeout { p: fp, v })); }
        else if code == 11.0 { let v = vec![p(self, 0.0, 0.0), p(self, -L, H), p(self, -L, -H)]; out.push(self.ent(Ent::Poly { p: fp, closed: true, v })); }
        else if code == 6.0 { let q = [p(self, 0.0, 0.0), p(self, -L, H), p(self, -L, -H), p(self, -L, -H)]; out.push(self.ent(Ent::Solid { p: fp, q })); }
        else if code == 9.0 { let v = vec![p(self, -L, H), p(self, 0.0, 0.0), p(self, -L, -H)]; out.push(self.ent(Ent::Poly { p: fp, closed: false, v })); }
        else if code == 2.0 { let v = vec![p(self, -H, -H), p(self, H, -H), p(self, H, H), p(self, -H, H)]; out.push(self.ent(Ent::Wipeout { p: fp, v })); }
        else if code == 5.0 { let q = [p(self, -H, -H), p(self, H, -H), p(self, -H, H), p(self, H, H)]; out.push(self.ent(Ent::Solid { p: fp, q })); }
        else if code == 3.0 || code == 4.0 {
            let mut v = Vec::with_capacity(32);
            for i in 0..32 { let a = 2.0 * PI * i as f64 / 32.0; v.push(self.pt(x + H * k * cos(a), y + H * k * sin(a))); }
            out.push(self.ent(Ent::Wipeout { p: fp, v }));
        } else if code == 7.0 { let e = self.disc(x, y, H * k, fp); out.push(e); }
        else if code == 10.0 { let c = H * SQRT1_2; let a = p(self, -c, -c); let b = p(self, c, c); out.push(self.ent(Ent::Line { p: fp, a, b })); }
        else if code == 8.0 {
            let mut v = Vec::with_capacity(17);
            let c = SQRT1_2;
            for i in 0..=16 {
                let t = -1.0 + 2.0 * i as f64 / 16.0;
                let s = t * H;
                let w = sin(PI * t) * H * 0.4;
                v.push(p(self, s * c - w * c, s * c + w * c));
            }
            out.push(self.ent(Ent::Poly { p: fp, closed: false, v }));
        }
    }
    /// 塗った丸 (24 角形の塗り)
    pub(crate) fn disc(&mut self, cx: f64, cy: f64, r: f64, p: u32) -> u32 {
        let mut v = Vec::with_capacity(24);
        for i in 0..24 { let a = 2.0 * PI * i as f64 / 24.0; v.push(self.pt(cx + r * cos(a), cy + r * sin(a))); }
        self.loops.push(v);
        let l = (self.loops.len() - 1) as u32;
        let pat = self.sid(&[]);
        self.ent(Ent::Hatch { p, ty: 0, loops: vec![l], pat, ang: 0.0, scl: 1.0, line: None, share: false })
    }
    /// SxfAnnot.marker (props はそのまま点に使うか、固定した属性の元)
    pub(crate) fn marker(&mut self, code: f64, x: f64, y: f64, rot_deg: f64, scale: f64, props: u32) -> Vec<u32> {
        let mut out = Vec::new();
        if !fin(x) || !fin(y) { return out; }
        if code == 3.0 || !(code >= 1.0 && code <= 7.0) { let pos = self.pt(x, y); out.push(self.ent(Ent::Point { p: props, pos })); return out; }
        let k = if scale > 0.0 && fin(scale) { scale } else { 1.0 };
        let a = (if fin(rot_deg) { rot_deg } else { 0.0 }) * PI / 180.0;
        let (ca, sa) = (cos(a), sin(a));
        let fp = self.fixed(props, x, y);
        const H: f64 = 1.25;
        let p = |c: &mut Ctx, u: f64, v: f64| c.pt(x + (u * ca - v * sa) * k, y + (u * sa + v * ca) * k);
        let seg = |c: &mut Ctx, u0: f64, v0: f64, u1: f64, v1: f64| { let a = p(c, u0, v0); let b = p(c, u1, v1); c.ent(Ent::Line { p: fp, a, b }) };
        if code == 1.0 {
            for d in [90.0, 30.0, -30.0] { let r = d * PI / 180.0; let e = seg(self, -H * cos(r), -H * sin(r), H * cos(r), H * sin(r)); out.push(e); }
        } else if code == 2.0 { let c = self.pt(x, y); out.push(self.ent(Ent::Circle { p: fp, c, r: H * k })); }
        else if code == 4.0 { let e = seg(self, -H, 0.0, H, 0.0); out.push(e); let e = seg(self, 0.0, -H, 0.0, H); out.push(e); }
        else if code == 5.0 { let v = vec![p(self, -H, -H), p(self, H, -H), p(self, H, H), p(self, -H, H)]; out.push(self.ent(Ent::Poly { p: fp, closed: true, v })); }
        else if code == 6.0 {
            let s = 2.5 / 3f64.sqrt();
            let v = vec![p(self, -s, -2.5 / 3.0), p(self, s, -2.5 / 3.0), p(self, 0.0, 2.5 * 2.0 / 3.0)];
            out.push(self.ent(Ent::Poly { p: fp, closed: true, v }));
        } else if code == 7.0 { let c = H * SQRT1_2; let e = seg(self, -c, -c, c, c); out.push(e); let e = seg(self, -c, c, c, -c); out.push(e); }
        out
    }
    /// SxfAnnot.clothoid
    pub(crate) fn clothoid(&mut self, bx: f64, by: f64, a: f64, dir: f64, ang_deg: f64, l0: f64, l1: f64, props: u32) -> Option<u32> {
        let pts = self.clothoid_pts(bx, by, a, dir, ang_deg, l0, l1)?;
        Some(self.ent(Ent::Poly { p: props, closed: false, v: pts }))
    }
    /// 【追加 0.10972】クロソイドの点 (AP202 の複合曲線の区間でも使う)
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn clothoid_pts(&mut self, bx: f64, by: f64, a: f64, dir: f64, ang_deg: f64, l0: f64, l1: f64) -> Option<Vec<u32>> {
        if !(a > 0.0) || !(a * a > 0.0) || !fin(a * a) || !fin(l0) || !fin(l1) || l0 == l1 { return None; }
        let (lo, hi) = (jmin(l0, l1), jmax(l0, l1));
        let n = jmax(8.0, jmin(512.0, ((hi - lo) / a * 64.0).ceil()));
        let t = (if fin(ang_deg) { ang_deg } else { 0.0 }) * PI / 180.0;
        let (ct, st_) = (cos(t), sin(t));
        let sg = if dir == 1.0 { -1.0 } else { 1.0 };
        let lim = 20.0 * a;
        let clamp = |l: f64| jmax(-lim, jmin(lim, l));
        let seg = |p: f64, q: f64| -> (f64, f64) {
            let rate = jmax(p.abs(), q.abs()) / (a * a);
            let step = jmin(a / 64.0, if rate > 0.0 { 0.1 / rate } else { f64::INFINITY });
            let m = jmin(65536.0, jmax(2.0, ((q - p).abs() / step / 2.0).ceil() * 2.0));
            let h = (q - p) / m;
            let (mut sx, mut sy) = (0.0, 0.0);
            let mut i = 0.0;
            while i <= m {
                let qq = p + i * h;
                let ph = qq * qq / (2.0 * a * a);
                let w = if i == 0.0 || i == m { 1.0 } else if i % 2.0 != 0.0 { 4.0 } else { 2.0 };
                sx += w * cos(ph);
                sy += w * sin(ph);
                i += 1.0;
            }
            (sx * h / 3.0, sy * h / 3.0)
        };
        let mut pts = Vec::new();
        let (mut prev, mut u, mut v0) = (0.0, 0.0, 0.0);
        let mut i = 0.0;
        while i <= n {
            let l = clamp(lo + (hi - lo) * i / n);
            let d = seg(prev, l);
            u += d.0;
            v0 += d.1;
            prev = l;
            let v = v0 * sg;
            pts.push(self.pt(bx + u * ct - v * st_, by + u * st_ + v * ct));
            i += 1.0;
        }
        if l1 < l0 { pts.reverse(); }
        Some(pts)
    }

    // ---- 表記要素 (parseAnnotation)。None = 表記要素でない (null) ----
    fn annotation(&mut self, n: &str, f: F) -> R<Option<Vec<u32>>> {
        if !ANNOTATIONS.contains(&n) { return Ok(None); }
        let i_ = |k: usize| f.i_(k);
        let d = |k: usize| f.d(k);
        macro_rules! props { () => { self.props(i_(0)?, i_(1)?, i_(2)?, i_(3)?)? } }
        let ok = |p: (f64, f64)| fin(p.0) && fin(p.1);
        let nn = f.n();
        if n == "linear_dim_feature" && nn >= 32 {
            let (a, b) = (self.pt(d(4)?, d(5)?), self.pt(d(6)?, d(7)?));
            let (pa, pb) = (self.xy(a), self.xy(b));
            if !ok(pa) || !ok(pb) { return Ok(None); }
            let p = props!();
            let mut out = vec![self.ent(Ent::Line { p, a, b })];
            self.ext_line(&mut out, f, 8)?;
            self.ext_line(&mut out, f, 15)?;
            self.arrow_line(&mut out, f, 22, pa, pb, Some(27))?;
            self.arrow_line(&mut out, f, 27, pa, pb, Some(22))?;
            let nt = out.len();
            self.tail(&mut out, f, 32)?;
            if nt < out.len() {
                if let Ent::Text { s, .. } = self.ents[out[nt] as usize] {
                    let l = hypot(pb.0 - pa.0, pb.1 - pa.1);
                    let ext = i_(8)? != 0.0 && i_(15)? != 0.0;
                    let arw = i_(22)? > 0.0 && i_(27)? > 0.0;
                    let p1 = if ext { Some((d(9)?, d(10)?)) } else if arw { Some((d(24)?, d(25)?)) } else { None };
                    let p2 = if ext { Some((d(16)?, d(17)?)) } else if arw { Some((d(29)?, d(30)?)) } else { None };
                    let len = match (p1, p2) {
                        (Some(p1), Some(p2)) if l > 0.0 && ok(p1) && ok(p2) => (((p2.0 - p1.0) * (pb.0 - pa.0) + (p2.1 - p1.1) * (pb.1 - pa.1)) / l).abs(),
                        _ => l,
                    };
                    self.dims.push((len, s));
                }
            }
            return Ok(Some(out));
        }
        if (n == "angular_dim_feature" || n == "curve_dim_feature") && nn >= 33 {
            let (cx, cy, r, a0, a1) = (d(4)?, d(5)?, d(6)?, d(7)?, d(8)?);
            if ![cx, cy, r, a0, a1].iter().all(|v| fin(*v)) || !(r > 0.0) { return Ok(None); }
            let c = self.pt(cx, cy);
            let p = props!();
            let mut out = vec![self.ent(Ent::Arc { p, c, r, sa: a0, ea: a1, cw: false })];
            self.ext_line(&mut out, f, 9)?;
            self.ext_line(&mut out, f, 16)?;
            self.arrow_arc(&mut out, f, 23, cx, cy, r, a0, a1, Some(28))?;
            self.arrow_arc(&mut out, f, 28, cx, cy, r, a0, a1, Some(23))?;
            self.tail(&mut out, f, 33)?;
            return Ok(Some(out));
        }
        if n == "radius_dim_feature" && nn >= 13 {
            let (a, b) = (self.pt(d(4)?, d(5)?), self.pt(d(6)?, d(7)?));
            let (pa, pb) = (self.xy(a), self.xy(b));
            if !ok(pa) || !ok(pb) { return Ok(None); }
            let p = props!();
            let mut out = vec![self.ent(Ent::Line { p, a, b })];
            self.arrow_line(&mut out, f, 8, pa, pb, None)?;
            self.tail(&mut out, f, 13)?;
            return Ok(Some(out));
        }
        if n == "diameter_dim_feature" && nn >= 18 {
            let (a, b) = (self.pt(d(4)?, d(5)?), self.pt(d(6)?, d(7)?));
            let (pa, pb) = (self.xy(a), self.xy(b));
            if !ok(pa) || !ok(pb) { return Ok(None); }
            let p = props!();
            let mut out = vec![self.ent(Ent::Line { p, a, b })];
            self.arrow_line(&mut out, f, 8, pa, pb, Some(13))?;
            self.arrow_line(&mut out, f, 13, pa, pb, Some(8))?;
            self.tail(&mut out, f, 18)?;
            return Ok(Some(out));
        }
        if (n == "label_feature" || n == "balloon_feature") && nn >= 9 {
            let (vx, vy) = (f.dl(5)?, f.dl(6)?);
            let mut v = Vec::new();
            for i in 0..vx.len().min(vy.len()) { v.push(self.pt(vx[i], vy[i])); }
            let balloon = n == "balloon_feature";
            let ka = if balloon { 10 } else { 7 };
            let mut out = Vec::new();
            if v.len() >= 2 { let p = props!(); out.push(self.ent(Ent::Poly { p, closed: false, v: v.clone() })); }
            if balloon && nn >= 10 {
                let c = self.pt(d(7)?, d(8)?);
                let r = d(9)?;
                if ok(self.xy(c)) && r > 0.0 { let p = props!(); out.push(self.ent(Ent::Circle { p, c, r })); }
            }
            let code = i_(ka)?;
            if v.len() >= 2 && code > 0.0 {
                let (v0, v1) = (self.xy(v[0]), self.xy(v[1]));
                let r = d(ka + 1)?;
                let p = props!();
                self.arrow(&mut out, code, v0.0, v0.1, v0.0 - v1.0, v0.1 - v1.1, r, p);
            }
            self.tail(&mut out, f, if balloon { 12 } else { 9 })?;
            return Ok(if out.is_empty() { None } else { Some(out) });
        }
        if n == "point_marker_feature" && nn >= 4 {
            let pr = self.props(i_(0)?, i_(1)?, 1.0, 1.0)?;
            let code = if nn > 4 { i_(4)? } else { 3.0 };
            let (x, y) = (d(2)?, d(3)?);
            let rot = if nn > 5 { d(5)? } else { 0.0 };
            let sc = if nn > 6 { d(6)? } else { 1.0 };
            let out = self.marker(code, x, y, rot, sc, pr);
            return Ok(if out.is_empty() { None } else { Some(out) });
        }
        if n == "clothoid_feature" && nn >= 11 {
            let (bx, by, a, dir, ang, l0, l1) = (d(4)?, d(5)?, d(6)?, i_(7)?, d(8)?, d(9)?, d(10)?);
            let p = props!();
            return Ok(self.clothoid(bx, by, a, dir, ang, l0, l1, p).map(|e| vec![e]));
        }
        if n == "externally_defined_symbol_feature" && nn >= 8 {
            let (x, y) = (d(4)?, d(5)?);
            if !fin(x) || !fin(y) { return Ok(None); }
            let color = if i_(1)? == 1.0 { i_(2)? } else { 1.0 };
            let name = unquote(&f.s(3));
            let pr = self.props(i_(0)?, color, 1.0, 1.0)?;
            return Ok(Some(vec![self.symbol_name_text(&name, x, y, pr)]));
        }
        Ok(None)
    }
    /// 寸法の文字 (後ろの 11 個)
    fn tail(&mut self, out: &mut Vec<u32>, f: F, kf: usize) -> R<()> {
        if f.n() < kf + 12 || f.i_(kf)? == 0.0 { return Ok(()); }
        if let Some(t) = self.text_of(f, kf + 2, f.i_(0)?, f.i_(1)?, f.i_(kf + 1)?)? { out.push(t); }
        Ok(())
    }
    /// arrowAt: (種類, 内外, 点)
    fn arrow_at(&mut self, f: F, k: usize) -> R<Option<(f64, f64, (f64, f64))>> {
        let (code, io) = (f.i_(k)?, f.i_(k + 1)?);
        if !(code > 0.0) || !(io == 1.0 || io == 2.0) { return Ok(None); }
        let at = (f.d(k + 2)?, f.d(k + 3)?);
        self.pt(at.0, at.1);
        Ok(if fin(at.0) && fin(at.1) { Some((code, io, at)) } else { None })
    }
    fn arrow_line(&mut self, out: &mut Vec<u32>, f: F, k: usize, a: (f64, f64), b: (f64, f64), other: Option<usize>) -> R<()> {   // 直線の端の矢印を足す。寸法線の両端のうち k 番目の矢印の位置と向きを、もう一方の矢印 other があればその位置の向きから、無ければ線の近い端から決める (io 2 は向きが逆)
        let Some((code, io, at)) = self.arrow_at(f, k)? else { return Ok(()) };
        let o = match other { Some(q) => self.arrow_at(f, q)?, None => None };
        let (ux, uy);
        match o {
            Some((_, _, oat)) if hypot(oat.0 - at.0, oat.1 - at.1) > 1e-9 => {
                let (mut dx, mut dy) = (b.0 - a.0, b.1 - a.1);
                if (oat.0 - at.0) * dx + (oat.1 - at.1) * dy > 0.0 { dx = -dx; dy = -dy; }
                if io == 2.0 { ux = -dx; uy = -dy; } else { ux = dx; uy = dy; }
            }
            _ => {
                let (e, g) = if hypot(at.0 - a.0, at.1 - a.1) <= hypot(at.0 - b.0, at.1 - b.1) { (a, b) } else { (b, a) };
                let s = if io == 2.0 { -1.0 } else { 1.0 };
                ux = (e.0 - g.0) * s;
                uy = (e.1 - g.1) * s;
            }
        }
        let r = f.d(k + 4)?;
        let p = self.props(f.i_(0)?, f.i_(1)?, f.i_(2)?, f.i_(3)?)?;
        self.arrow(out, code, at.0, at.1, ux, uy, r, p);
        Ok(())
    }
    fn arrow_arc(&mut self, out: &mut Vec<u32>, f: F, k: usize, cx: f64, cy: f64, r: f64, a0: f64, a1: f64, other: Option<usize>) -> R<()> {   // 円弧の端の矢印を足す。矢印の位置が弧の始点・終点のどちらかを決め、その点の接線の向きにする (io 2 は逆向き)
        let Some((code, io, at)) = self.arrow_at(f, k)? else { return Ok(()) };
        let o = match other { Some(q) => self.arrow_at(f, q)?, None => None };
        let (ang, is_start);
        match o {
            Some((_, _, oat)) if hypot(oat.0 - at.0, oat.1 - at.1) > 1e-9 => {
                let t = |q: (f64, f64)| { let v = (((atan2(q.1 - cy, q.0 - cx) * 180.0 / PI - a0) % 360.0) + 360.0) % 360.0; if v > 360.0 - 1e-6 { 0.0 } else { v } };
                is_start = t(at) <= t(oat);
                ang = atan2(at.1 - cy, at.0 - cx) * 180.0 / PI;
            }
            _ => {
                let p0 = (cx + r * cos(a0 * PI / 180.0), cy + r * sin(a0 * PI / 180.0));
                let p1 = (cx + r * cos(a1 * PI / 180.0), cy + r * sin(a1 * PI / 180.0));
                self.pt(p0.0, p0.1);
                self.pt(p1.0, p1.1);
                is_start = hypot(at.0 - p0.0, at.1 - p0.1) <= hypot(at.0 - p1.0, at.1 - p1.1);
                ang = if is_start { a0 } else { a1 };
            }
        }
        let aa = ang * PI / 180.0;
        let (mut ux, mut uy) = (if is_start { sin(aa) } else { -sin(aa) }, if is_start { -cos(aa) } else { cos(aa) });
        if io == 2.0 { ux = -ux; uy = -uy; }
        let rr = f.d(k + 4)?;
        let p = self.props(f.i_(0)?, f.i_(1)?, f.i_(2)?, f.i_(3)?)?;
        self.arrow(out, code, at.0, at.1, ux, uy, rr, p);
        Ok(())
    }
    /// 補助線 (始点から終点まで)
    fn ext_line(&mut self, out: &mut Vec<u32>, f: F, k: usize) -> R<()> {
        if f.i_(k)? == 0.0 { return Ok(()); }
        let s = self.pt(f.d(k + 3)?, f.d(k + 4)?);
        let e = self.pt(f.d(k + 5)?, f.d(k + 6)?);
        let (ps, pe) = (self.xy(s), self.xy(e));
        if fin(ps.0) && fin(ps.1) && fin(pe.0) && fin(pe.1) && (ps.0 != pe.0 || ps.1 != pe.1) {
            let p = self.props(f.i_(0)?, f.i_(1)?, f.i_(2)?, f.i_(3)?)?;
            out.push(self.ent(Ent::Line { p, a: s, b: e }));
        }
        Ok(())
    }

    // ---- 形の図形 (geometricOf) ----
    fn geometric(&mut self, n: &str, a: F) -> R<Option<u32>> {
        macro_rules! props { () => { self.props(a.i_(0)?, a.i_(1)?, a.i_(2)?, a.i_(3)?)? } }
        let nn = a.n();
        if n == "line_feature" && nn >= 8 {
            let (x0, y0, x1, y1) = (a.d(4)?, a.d(5)?, a.d(6)?, a.d(7)?);
            let (pa, pb) = (self.pt(x0, y0), self.pt(x1, y1));
            let p = props!();
            return Ok(Some(self.ent(Ent::Line { p, a: pa, b: pb })));
        }
        if n == "polyline_feature" && nn >= 7 {
            let (vx, vy) = (a.dl(5)?, a.dl(6)?);
            let mut v = Vec::new();
            for i in 0..vx.len().min(vy.len()) { v.push(self.pt(vx[i], vy[i])); }
            if !v.is_empty() { let p = props!(); return Ok(Some(self.ent(Ent::Poly { p, closed: false, v }))); }
        }
        if n == "circle_feature" && nn >= 7 {
            let (cx, cy, r) = (a.d(4)?, a.d(5)?, a.d(6)?);
            let c = self.pt(cx, cy);
            let p = props!();
            return Ok(Some(self.ent(Ent::Circle { p, c, r })));
        }
        if n == "arc_feature" && nn >= 10 {
            let (cx, cy, r) = (a.d(4)?, a.d(5)?, a.d(6)?);
            let dir = a.i_(7)?;
            let (sa, ea) = (a.d(8)?, a.d(9)?);
            let c = self.pt(cx, cy);
            let p = props!();
            return Ok(Some(self.ent(Ent::Arc { p, c, r, sa, ea, cw: dir == 1.0 })));
        }
        if n == "text_string_feature" && nn >= 10 {
            return self.text_of(a, 3, a.i_(0)?, a.i_(1)?, a.i_(2)?);
        }
        if n == "spline_feature" && nn >= 8 {
            let (vx, vy) = (a.dl(6)?, a.dl(7)?);
            let mut c = Vec::new();
            for i in 0..vx.len().min(vy.len()) { c.push(self.pt(vx[i], vy[i])); }
            if !c.is_empty() { let p = props!(); return Ok(Some(self.bezier_spline(c, p))); }
        }
        if n == "ellipse_feature" && nn >= 9 {
            let (cx, cy, rx, ry) = (a.d(4)?, a.d(5)?, a.d(6)?, a.d(7)?);
            let rot = a.d(8)? * PI / 180.0;
            let c = self.pt(cx, cy);
            let m = self.pt(rx * cos(rot), rx * sin(rot));
            let p = props!();
            return Ok(Some(self.ent(Ent::Ellipse { p, c, m, ratio: if rx > 0.0 { ry / rx } else { 1.0 }, sp: 0.0, ep: 2.0 * PI })));
        }
        if n == "ellipse_arc_feature" && nn >= 12 {
            let (cx, cy, rx, ry) = (a.d(4)?, a.d(5)?, a.d(6)?, a.d(7)?);
            let rot = a.d(9)? * PI / 180.0;
            let mut sp = a.d(10)? * PI / 180.0;
            let mut ep = a.d(11)? * PI / 180.0;
            if a.i_(8)? == 1.0 { std::mem::swap(&mut sp, &mut ep); }
            let c = self.pt(cx, cy);
            let m = self.pt(rx * cos(rot), rx * sin(rot));
            let p = props!();
            return Ok(Some(self.ent(Ent::Ellipse { p, c, m, ratio: if rx > 0.0 { ry / rx } else { 1.0 }, sp, ep })));
        }
        Ok(None)
    }

    // ---- 複合曲線 ----
    fn append_vertex(&mut self, all: &mut Vec<u32>, x: f64, y: f64) {
        if let Some(&l) = all.last() {
            let (lx, ly) = self.xy(l);
            if (x - lx).abs() > 0.001 || (y - ly).abs() > 0.001 { all.push(self.pt(x, y)); }
        } else { all.push(self.pt(x, y)); }
    }
    /// curvePoints (曲線でなければ None)
    fn curve_points(&mut self, e: Option<u32>) -> Option<Vec<u32>> {
        let e = self.ents[e? as usize].clone();
        let mut vs = Vec::new();
        match e {
            Ent::Poly { v, .. } => return Some(v),
            Ent::PolyLoop { l, .. } => return Some(self.loops[l as usize].clone()),
            Ent::Line { a, b, .. } => return Some(vec![a, b]),
            Ent::Arc { c, r, sa, ea, cw, .. } => {
                let (cx, cy) = self.xy(c);
                let sa0 = sa * PI / 180.0;
                let mut ea = ea * PI / 180.0;
                if cw { if ea >= sa0 { ea -= 2.0 * PI; } } else if ea <= sa0 { ea += 2.0 * PI; }
                let step = (ea - sa0) / 32.0;
                for j in 0..=32 { let a = sa0 + step * j as f64; self.append_vertex(&mut vs, cx + r * cos(a), cy + r * sin(a)); }
            }
            Ent::Circle { c, r, .. } => {
                let (cx, cy) = self.xy(c);
                let step = 2.0 * PI / 32.0;
                for j in 0..=32 { let a = step * j as f64; self.append_vertex(&mut vs, cx + r * cos(a), cy + r * sin(a)); }
            }
            Ent::Ellipse { c, m, ratio, sp, ep, .. } => {
                let (sa0, ea0) = ellipse_params(sp, ep, self.lim.ellipse_max);
                let (mut sa, mut ea) = (sa0, ea0);
                if ea <= sa { ea += 2.0 * PI; }
                let _ = &mut sa;
                let step = (ea - sa) / 32.0;
                let (cx, cy) = self.xy(c);
                let me = self.xy(m);
                let rx = (me.0 * me.0 + me.1 * me.1).sqrt();
                let ry = rx * ratio;
                let rot = atan2(me.1, me.0);
                let (cr, sr) = (cos(rot), sin(rot));
                for j in 0..=32 {
                    let a = sa + step * j as f64;
                    let (ex, ey) = (rx * cos(a), ry * sin(a));
                    self.append_vertex(&mut vs, cx + ex * cr - ey * sr, cy + ex * sr + ey * cr);
                }
            }
            Ent::Spline { c, .. } => return if c.len() >= 2 { Some(c) } else { None },
            _ => return None,
        }
        Some(vs)
    }
    fn same_pt(&self, a: u32, b: u32) -> bool {   // 2 点が (相対的な小さな誤差の中で) 同じ位置か
        let (a, b) = (self.xy(a), self.xy(b));
        let eps = jmax(1e-6, 1e-9 * jmax(jmax(a.0.abs(), a.1.abs()), jmax(b.0.abs(), b.1.abs())));
        (a.0 - b.0).abs() <= eps && (a.1 - b.1).abs() <= eps
    }
    /// joinCurves
    fn join_curves(&self, list: &[Vec<u32>]) -> Vec<u32> {
        let mut out: Vec<u32> = Vec::new();
        for (k, pts) in list.iter().enumerate() {
            let mut p: Vec<u32> = pts.clone();
            if let Some(&last) = out.last() {
                if !self.same_pt(p[0], last) && self.same_pt(p[p.len() - 1], last) { p.reverse(); }
                else if k == 1 && !self.same_pt(p[0], last) && (self.same_pt(p[0], out[0]) || self.same_pt(p[p.len() - 1], out[0])) {
                    out.reverse();
                    if !self.same_pt(p[0], *out.last().unwrap()) { p.reverse(); }
                }
            }
            for i in 0..p.len() {
                if i == 0 && !out.is_empty() && self.same_pt(p[0], *out.last().unwrap()) { continue; }
                out.push(p[i]);
            }
        }
        out
    }

    // ---- 塗り・ハッチング (SxfHatchParser) ----
    /// extractBoundaries (輪の番号の並び)
    fn boundaries(&self, ps: &[U16s], curves: &HashMap<u64, u32>) -> Vec<u32> {
        let mut out = Vec::new();
        if ps.len() < 3 { return out; }
        let outer = curves.get(&kb(pint10(&hq(&ps[ps.len() - 3]))));
        let Some(&outer) = outer else { return out };
        if self.loops[outer as usize].len() < 3 { return out; }
        out.push(outer);
        for r in ref_list16(&hq(&ps[ps.len() - 1])) {
            if let Some(&l) = curves.get(&kb(r)) { if self.loops[l as usize].len() >= 3 { out.push(l); } }
        }
        out
    }
    /// parseHatchEntities (None = 塗りでない、Some(空) = 描かない)
    fn hatch(&mut self, f: F, curves: &HashMap<u64, u32>) -> R<Option<Vec<u32>>> {
        let n = f.name().to_ascii_lowercase();
        let n = std::str::from_utf8(&n).unwrap_or("");
        if n != "fill_area_style_colour_feature" && n != "externally_defined_hatch_feature" && n != "fill_area_style_hatching_feature" && n != "fill_area_style_tiles_feature" { return Ok(None); }
        let ps: Vec<U16s> = (0..f.n()).map(|k| f.s(k)).collect();
        let q = |i: usize| hq(&ps[i]);
        let int = |i: usize| pint10(&q(i));
        let num = |i: usize| pfloat(&q(i));
        if n == "fill_area_style_colour_feature" && ps.len() >= 5 {
            let b = self.boundaries(&ps, curves);
            if !b.is_empty() {
                let p = self.props(int(0), int(1), 1.0, 1.0)?;
                let pat = self.sid(&[]);
                return Ok(Some(vec![self.ent(Ent::Hatch { p, ty: 0, loops: b, pat, ang: 0.0, scl: 1.0, line: None, share: false })]));
            }
        } else if n == "externally_defined_hatch_feature" && ps.len() >= 5 {
            let pattern = q(1);
            if to_string16(&pattern).to_lowercase() == "area_control" { return Ok(Some(vec![])); }
            let b = self.boundaries(&ps, curves);
            if !b.is_empty() {
                let ang = predef_hatch_angle(&to_string16(&pattern).to_lowercase());
                let p = self.props(int(0), 1.0, 1.0, 1.0)?;
                let pat = self.sid(&pattern);
                return Ok(Some(vec![self.ent(Ent::Hatch { p, ty: 2, loops: b, pat, ang, scl: 5.0, line: None, share: false })]));
            }
        } else if n == "fill_area_style_hatching_feature" && ps.len() >= 6 {
            let b = self.boundaries(&ps, curves);
            if b.is_empty() { return Ok(None); }
            let count = int(1);
            let mut out = Vec::new();
            let mut k = 0usize;
            while (k as f64) < count && 2 + k < ps.len() - 3 {
                let mut s = q(2 + k);
                if s.first() == Some(&40) { s.remove(0); }
                if s.last() == Some(&41) { s.pop(); }
                let v: Vec<f64> = s.split(|&c| c == 44).map(|t| pfloat(trim16(t))).collect();
                k += 1;
                if v.len() < 7 { continue; }
                let (col, lt, lw, sx, sy, gap, ang) = (v[0], v[1], v[2], v[3], v[4], v[5], v[6]);
                if !(gap > 0.0) || ![sx, sy, ang].iter().all(|x| fin(*x)) { continue; }
                let r = ang * PI / 180.0;
                let p = self.props(int(0), col, lt, lw)?;
                let dash = self.line_type_pattern(lt)?.unwrap_or_default();
                let pat = self.sid(&[]);
                let share = !out.is_empty();   // ユーザ定義ハッチングの線の組ごとのハッチングは、同じ輪の配列を持つ (前の JS の extractBoundaries の結果 1 つ)
                out.push(self.ent(Ent::Hatch { p, ty: 1, loops: b.clone(), pat, ang, scl: gap, line: Some(([ang, sx, sy, -sin(r) * gap, cos(r) * gap], dash)), share }));
            }
            return Ok(if out.is_empty() { None } else { Some(out) });
        } else if n == "fill_area_style_tiles_feature" && ps.len() >= 15 {
            let b = self.boundaries(&ps, curves);
            if b.is_empty() { return Ok(None); }
            let p = self.props(int(0), int(2), 1.0, 1.0)?;
            let name = to_string16(&q(1)).to_lowercase();
            let segs = self.tile_segments(&name, num(3), num(4), num(5), num(6), num(7), num(8), num(9), num(10), num(11), &b);
            let Some(segs) = segs else {
                return Ok(Some(b.iter().map(|&l| self.ent(Ent::PolyLoop { p, closed: true, l })).collect()));
            };
            let mut out = Vec::new();
            for (a, c) in segs { let a = self.pt(a.0, a.1); let c = self.pt(c.0, c.1); out.push(self.ent(Ent::Line { p, a, b: c })); }
            return Ok(if out.is_empty() { None } else { Some(out) });
        }
        Ok(None)
    }
    /// tileSegments (知らないシンボルは None、多すぎれば空)
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn tile_segments(&self, name: &str, ox: f64, oy: f64, v1: f64, a1: f64, v2: f64, a2: f64, sx: f64, sy: f64, ang: f64, loops: &[u32]) -> Option<Vec<((f64, f64), (f64, f64))>> {
        let sym: Vec<[f64; 4]> = match name {
            "sxf_hatch_style_7_symbol" => vec![[0.0, 0.0, 200.0, 0.0], [0.0, 100.0, 200.0, 100.0], [200.0, 0.0, 200.0, 100.0], [100.0, 100.0, 100.0, 200.0]],
            "sxf_hatch_style_8_symbol" => {
                let c = SQRT1_2;
                let p = |u: f64, v: f64| ((u - v) * c, (u + v) * c);
                let l = |u0: f64, v0: f64, u1: f64, v1: f64| { let (a, b) = p(u0, v0); let (d, e) = p(u1, v1); [a, b, d, e] };
                vec![l(0.0, 0.0, 200.0, 0.0), l(0.0, 100.0, 200.0, 100.0), l(0.0, 0.0, 0.0, 100.0), l(200.0, 0.0, 200.0, 100.0), l(100.0, 100.0, 100.0, 300.0), l(200.0, 100.0, 200.0, 300.0)]
            }
            _ => return None,
        };
        let mut out = Vec::new();
        if ![ox, oy, v1, a1, v2, a2].iter().all(|v| fin(*v)) || !(v1 > 0.0) || !(v2 > 0.0) { return Some(out); }
        let kx = if sx > 0.0 { sx } else { 1.0 };
        let ky = if sy > 0.0 { sy } else { kx };
        let t = (if fin(ang) { ang } else { 0.0 }) * PI / 180.0;
        let (ct, st_) = (cos(t), sin(t));
        let (v1x, v1y, v2x, v2y) = (v1 * cos(a1 * PI / 180.0), v1 * sin(a1 * PI / 180.0), v2 * cos(a2 * PI / 180.0), v2 * sin(a2 * PI / 180.0));
        let det = v1x * v2y - v1y * v2x;
        if det.abs() < 1e-12 { return Some(out); }
        let (mut min_x, mut min_y, mut max_x, mut max_y) = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
        for &l in loops { for &q in &self.loops[l as usize] { let (x, y) = self.xy(q); min_x = jmin(min_x, x); min_y = jmin(min_y, y); max_x = jmax(max_x, x); max_y = jmax(max_y, y); } }
        let mut ext = 0.0;
        for s in &sym { ext = jmax(jmax(ext, hypot(s[0] * kx, s[1] * ky)), hypot(s[2] * kx, s[3] * ky)); }
        let corners = [(min_x - ext, min_y - ext), (max_x + ext, min_y - ext), (min_x - ext, max_y + ext), (max_x + ext, max_y + ext)];
        let (mut i0, mut i1, mut j0, mut j1) = (f64::INFINITY, f64::NEG_INFINITY, f64::INFINITY, f64::NEG_INFINITY);
        for (x, y) in corners {
            let (dx, dy) = (x - ox, y - oy);
            let i = (dx * v2y - dy * v2x) / det;
            let j = (v1x * dy - v1y * dx) / det;
            i0 = jmin(i0, i); i1 = jmax(i1, i); j0 = jmin(j0, j); j1 = jmax(j1, j);
        }
        let (i0, i1, j0, j1) = (i0.floor(), i1.ceil(), j0.floor(), j1.ceil());
        // 【修正 0.10971】格子の範囲が数でない (外形に無限大の点があり、一方の向きが NaN) ときは並べない。0.10815 までの TS は
        //   (i1 - i0 + 1) * NaN が上限を超えないので、終わらない i の繰り返しに入って止まった (乱数の図面の試験で見つけた)
        if ![i0, i1, j0, j1].iter().all(|v| fin(*v)) { return Some(out); }
        if (i1 - i0 + 1.0) * (j1 - j0 + 1.0) > self.lim.tile_max { return Some(out); }
        let mut edges: Vec<((f64, f64), (f64, f64))> = Vec::new();
        for &l in loops {
            let lp = &self.loops[l as usize];
            for k in 0..lp.len() { let a = self.xy(lp[k]); let b = self.xy(lp[(k + 1) % lp.len()]); if a.0 != b.0 || a.1 != b.1 { edges.push((a, b)); } }
        }
        let nb = jmax(1.0, jmin(1024.0, edges.len() as f64));
        let hy = { let v = (max_y - min_y) / nb; if v == 0.0 || v.is_nan() { 1.0 } else { v } };
        let band = |y: f64| jmax(0.0, jmin(nb - 1.0, ((y - min_y) / hy).floor()));
        let mut bands: Vec<Vec<usize>> = vec![Vec::new(); nb as usize];
        for (k, (a, b)) in edges.iter().enumerate() {
            let mut r = band(jmin(a.1, b.1));
            let hi = band(jmax(a.1, b.1));
            while r <= hi { bands[r as usize].push(k); r += 1.0; }
        }
        let mut seen: Vec<i64> = vec![-1; edges.len()];
        let mut stamp: i64 = 0;
        let mut near = |y0: f64, y1: f64, seen: &mut Vec<i64>, out: &mut Vec<usize>| {
            stamp += 1;
            out.clear();
            if y1 < min_y || y0 > max_y { return; }
            let mut r = band(y0);
            let hi = band(y1);
            while r <= hi { for &k in &bands[r as usize] { if seen[k] != stamp { seen[k] = stamp; out.push(k); } } r += 1.0; }
        };
        let mut ks: Vec<usize> = Vec::new();
        let mut i = i0;
        while i <= i1 {
            let mut j = j0;
            while j <= j1 {
                let bx = ox + i * v1x + j * v2x;
                let by = oy + i * v1y + j * v2y;
                for s in &sym {
                    let p = |u: f64, v: f64| (bx + (u * kx) * ct - (v * ky) * st_, by + (u * kx) * st_ + (v * ky) * ct);
                    let (a, b) = (p(s[0], s[1]), p(s[2], s[3]));
                    if jmax(a.0, b.0) < min_x || jmin(a.0, b.0) > max_x || jmax(a.1, b.1) < min_y || jmin(a.1, b.1) > max_y { continue; }
                    let mut ts = vec![0.0, 1.0];
                    let (dx, dy) = (b.0 - a.0, b.1 - a.1);
                    near(jmin(a.1, b.1), jmax(a.1, b.1), &mut seen, &mut ks);
                    for &k in &ks {
                        let (pp, rr) = edges[k];
                        let (ex, ey) = (rr.0 - pp.0, rr.1 - pp.1);
                        let den = dx * ey - dy * ex;
                        if den.abs() < 1e-15 { continue; }
                        let u = ((pp.0 - a.0) * ey - (pp.1 - a.1) * ex) / den;
                        let w = ((pp.0 - a.0) * dy - (pp.1 - a.1) * dx) / den;
                        if u > 0.0 && u < 1.0 && w >= 0.0 && w <= 1.0 { ts.push(u); }
                    }
                    ts.sort_by(|m, n| m.partial_cmp(n).unwrap_or(std::cmp::Ordering::Equal));
                    for k in 0..ts.len() - 1 {
                        let m = (ts[k] + ts[k + 1]) / 2.0;
                        if ts[k + 1] - ts[k] > 1e-9 {
                            let (x, y) = (a.0 + dx * m, a.1 + dy * m);
                            near(y, y, &mut seen, &mut ks);
                            let mut c = false;
                            for &e in &ks { let (p0, p1) = edges[e]; if (p0.1 > y) != (p1.1 > y) && x < (p1.0 - p0.0) * (y - p0.1) / (p1.1 - p0.1) + p0.0 { c = !c; } }
                            if c { out.push(((a.0 + dx * ts[k], a.1 + dy * ts[k]), (a.0 + dx * ts[k + 1], a.1 + dy * ts[k + 1]))); }
                        }
                    }
                    if out.len() as f64 > self.lim.tile_segs { return Some(out); }
                }
                j += 1.0;
            }
            i += 1.0;
        }
        Some(out)
    }
}

/// CadEllipse の作りが直す媒介変数 (壊れた値・広すぎる幅)
fn ellipse_params(mut sp: f64, mut ep: f64, max: f64) -> (f64, f64) {
    let tau = PI * 2.0;
    if !fin(sp) || !fin(ep) { sp = 0.0; ep = tau; }
    else if sp.abs() > max || ep.abs() > max || (ep - sp).abs() > 2.0 * tau {
        let span = ep - sp;
        sp %= tau;
        ep = sp + if span.abs() > tau { tau } else { span };
    }
    (sp, ep)
}
/// resolvePredefHatchAngle
pub(crate) fn predef_hatch_angle(n: &str) -> f64 {
    match n { "sxf_hatch_style_1" => 45.0, "sxf_hatch_style_2" => 135.0, "sxf_hatch_style_3" => 0.0, "sxf_hatch_style_4" => 90.0, "sxf_hatch_style_5" => 45.0,
        "sxf_hatch_style_6" => 0.0, "sxf_hatch_style_7" => 30.0, "sxf_hatch_style_8" => 60.0, _ => 45.0 }
}
/// p21RefList (s.trim()、頭が ( なら slice(1, -1)、, で分けて trim・頭の # を外して parseInt、NaN は除く)
fn ref_list16(s: &[u16]) -> Vec<f64> {
    let mut t = trim16(s);
    if t.first() == Some(&40) { t = if t.len() >= 2 { &t[1..t.len() - 1] } else { &[] }; }
    let mut out = Vec::new();
    for p in t.split(|&c| c == 44) {
        let mut p = trim16(p);
        if p.first() == Some(&35) { p = &p[1..]; }
        let v = pint(p);
        if !v.is_nan() { out.push(v); }
    }
    out
}
/// parseIntList (stripQuotes(s.trim())、( ) を外し、, で分けて trim、空は除き、頭の # を外して parseInt (NaN も残す))
fn int_list16(s: &[u16]) -> Vec<f64> {
    let t = strip_quotes16(trim16(s));
    let mut t: &[u16] = t;
    if t.first() == Some(&40) { t = &t[1..]; }
    if t.last() == Some(&41) { t = &t[..t.len() - 1]; }
    let mut out = Vec::new();
    for p in t.split(|&c| c == 44) {
        let mut p = trim16(p);
        if p.is_empty() { continue; }
        if p.first() == Some(&35) { p = &p[1..]; }
        out.push(pint(p));
    }
    out
}
/// SxfCheck.nonJis
pub(crate) fn non_jis(s: &[u16]) -> bool {
    for c in char::decode_utf16(s.iter().copied()) {
        let c = match c { Ok(c) => c as u32, Err(e) => e.unpaired_surrogate() as u32 };
        if c < 0x80 || (0xFF61..=0xFF9F).contains(&c) { continue; }
        if c > 0xFFFF || (0x2460..=0x24FF).contains(&c) || (0x2160..=0x217F).contains(&c) || (0x3300..=0x33FF).contains(&c) || (0x3200..=0x32FF).contains(&c) { return true; }
    }
    false
}
/// sheetSize
fn sheet_size(ty: f64, orient: f64, w: f64, h: f64) -> (f64, f64) {
    let jis: Option<(f64, f64)> = if ty.fract() == 0.0 { match ty as i64 { 0 => Some((841.0, 1189.0)), 1 => Some((594.0, 841.0)), 2 => Some((420.0, 594.0)), 3 => Some((297.0, 420.0)), 4 => Some((210.0, 297.0)), _ => None } } else { None };
    if let Some(a) = jis { return if orient == 0.0 { (a.0, a.1) } else { (a.1, a.0) }; }
    (if w > 0.0 && fin(w) { w } else { 0.0 }, if h > 0.0 && fin(h) { h } else { 0.0 })
}
/// rgbToHex
pub(crate) fn rgb_hex(r: f64, g: f64, b: f64) -> U16s {
    let c = |v: f64| { let x = to_int32(v).clamp(0, 255); format!("{:02x}", x) };
    u16s(&format!("#{}{}{}", c(r), c(g), c(b)))
}
/// userFontPattern
pub(crate) fn user_font_pattern(p: &[f64]) -> Option<Vec<f64>> {
    if p.len() < 2 || p.len() > 8 || p.len() % 2 != 0 || p.iter().any(|v| !(*v > 0.0) || !fin(*v)) { return None; }
    Some(p.iter().enumerate().map(|(i, v)| if i % 2 == 0 { *v } else { -*v }).collect())
}

/// 図面にする。kind: 0 = SFC (別の名前を本文の名前に直す)、1 = P21 のフィーチャの形 (素のインスタンスは先の番号、注釈は後の番号で上書き)。
/// 返す値: 0 = 出来た (OUT_F64 と RESULT)
#[no_mangle]
pub extern "C" fn sxf_feat_convert(kind: u32, curve_members: f64, ellipse_max: f64, tile_max: f64, tile_segs: f64) -> u32 {
    let s = st();
    s.names = tx::names().clone();
    // SFC 編の別の名前
    if kind == 0 {
        for nm in s.names.iter_mut() {
            match nm.as_slice() {
                b"composite_curve_feature" => *nm = b"composite_curve_org_feature".to_vec(),
                b"symbol_externally_defined_feature" => *nm = b"externally_defined_symbol_feature".to_vec(),
                b"fill_area_style_tiles_hatching_feature" => *nm = b"fill_area_style_tiles_feature".to_vec(),
                _ => {}
            }
        }
    }
    let s: &Store = s;
    let feats: Vec<usize> = if kind == 0 { (0..s.feats.len()).collect() } else {
        // instances = 素 (先の番号を残す) のあとに注釈 (後のもので上書き) を Map に入れた並び
        let mut order: Vec<u64> = Vec::new();
        let mut val: HashMap<u64, usize> = HashMap::new();
        let mut plain: Vec<(u64, usize)> = Vec::new();
        let mut seen_plain: HashSet<u64> = HashSet::new();
        let mut com_order: Vec<u64> = Vec::new();
        let mut com: HashMap<u64, usize> = HashMap::new();
        for (i, f) in s.feats.iter().enumerate() {
            let k = kb(f.id);
            if f.comment { if !com.contains_key(&k) { com_order.push(k); } com.insert(k, i); }
            else if seen_plain.insert(k) { plain.push((k, i)); }
        }
        for (k, i) in plain { if !val.contains_key(&k) { order.push(k); } val.insert(k, i); }
        for k in com_order { if !val.contains_key(&k) { order.push(k); } val.insert(k, com[&k]); }
        order.iter().map(|k| val[k]).collect()
    };
    let mut c = Ctx {
        s, feats, lim: Lim { curve_members, ellipse_max, tile_max, tile_segs }, pts: Vec::new(), loops: Vec::new(), props: Vec::new(), ents: Vec::new(),
        strs: Vec::new(), smap: HashMap::new(), layer_names: JsObj::new(), user_colors: HashMap::new(), user_fonts: HashMap::new(), user_font_list: Vec::new(),
        user_widths: HashMap::new(), user_width_list: Vec::new(), font_names: Vec::new(), vert_horiz: 0.0, non_jis: 0.0, dims: Vec::new(), skips: Vec::new(),
    };
    let nf = c.feats.len();
    // ---- 定義の表 (_sfcDefs) ----
    let mut layers: Vec<(U16s, bool)> = Vec::new();
    let mut layer_list: Vec<U16s> = Vec::new();
    let mut title: Vec<(&str, U16s)> = Vec::new();
    let (mut sheet_w, mut sheet_h, mut sheet_seen) = (0.0, 0.0, false);
    let mut user_font_names: Vec<U16s> = Vec::new();
    let mut used_widths: Vec<f64> = Vec::new();
    let (mut sheet_type, mut sheet_orient) = (-1.0, -1.0);
    let (mut ucolor_no, mut ufont_no, mut uwidth_no) = (16.0, 16.0, 10.0);
    for k in 0..nf {
        let f = c.fe(k);
        let r: R<()> = (|| {
            match f.name() {
                b"user_defined_colour_feature" => if f.n() >= 3 { ucolor_no += 1.0; let h = rgb_hex(f.i_(0)?, f.i_(1)?, f.i_(2)?); c.user_colors.insert(kb(ucolor_no), h); },
                b"user_defined_font_feature" => {
                    ufont_no += 1.0;
                    let code = ufont_no;
                    let pat = if f.n() >= 3 { user_font_pattern(&f.dl(2)?) } else { None };
                    user_font_names.push(if f.n() > 0 { unquote(&f.s(0)) } else { Vec::new() });
                    if let Some(p) = pat {
                        c.user_fonts.insert(kb(code), (u16s(&format!("SXF_USER_{}", code)), p.clone()));
                        c.user_font_list.push((code, p));
                    }
                }
                b"width_feature" => if f.n() >= 1 {
                    let w = f.d(0)?;
                    if w > 0.0 && fin(w) { used_widths.push(w); }
                    if w > 0.0 && fin(w) && !LINE_WIDTHS.iter().any(|v| (v - w).abs() < 1e-6) { uwidth_no += 1.0; c.user_widths.insert(kb(uwidth_no), w); c.user_width_list.push((uwidth_no, w)); }
                },
                b"drawing_sheet_feature" => if f.n() >= 5 {
                    let sz = sheet_size(f.i_(1)?, f.i_(2)?, f.d(3)?, f.d(4)?);
                    sheet_w = sz.0; sheet_h = sz.1; sheet_seen = true;
                    sheet_type = f.i_(1)?; sheet_orient = f.i_(2)?;
                },
                b"drawing_attribute_feature" => if f.n() >= 12 {
                    let q = |i: usize| trim16(strip_quotes16(&f.s(i))).to_vec();
                    let n = |i: usize| { let v = pint10(&q(i)); if v.is_nan() || v == 0.0 { 0.0 } else { v } };
                    let q4 = q(4);
                    let dd: Vec<&[u16]> = split_dd(&q4);
                    let num = dd[0].to_vec();
                    let total: U16s = if dd.len() > 1 { dd[1].to_vec() } else { Vec::new() };
                    let mut no = num.clone();
                    if !total.is_empty() { no.extend(u16s(" / ")); no.extend(total.iter()); }
                    let date = if n(7) != 0.0 { u16s(&format!("{}年{}月{}日", js_num_str(n(7)), js_num_str(n(8)), js_num_str(n(9)))) } else { Vec::new() };
                    title.extend([("事業名", q(0)), ("工事名", q(1)), ("契約区分", q(2)), ("図面名", q(3)), ("図面番号", no), ("図面種別", q(5)), ("尺度", q(6)),
                        ("年月日", date), ("会社名", q(10)), ("事務所名", q(11))]);
                },
                b"text_font_feature" => c.font_names.push(if f.n() > 0 { unquote(&f.s(0)) } else { Vec::new() }),
                b"layer_feature" => if f.n() >= 2 {
                    let p0 = strip_quotes16(&f.s(0)).to_vec();
                    let p1 = strip_quotes16(&f.s(1)).to_vec();
                    let parsed = pint10(&p0);
                    let (name, idx, shown);
                    if !parsed.is_nan() && u16s(&js_num_str(parsed)) == trim16(&p0) { idx = parsed; name = p1; shown = true; }
                    else { name = p0; idx = layer_list.len() as f64 + 1.0; shown = trim16(&p1) != [48]; }
                    c.layer_names.set(idx, name.clone());
                    layer_list.push(name.clone());
                    layers.push((name, shown));
                },
                b"pre_defined_colour" => if f.n() >= 4 { let code = f.i_(0)?; let h = rgb_hex(f.i_(1)?, f.i_(2)?, f.i_(3)?); c.user_colors.insert(kb(code), h); },
                _ => {}
            }
            Ok(())
        })();
        if let Err(e) = r { c.skip(e); }
    }
    let mut geo_names: Vec<U16s> = Vec::new();
    // ---- 図形の表 (_sfcFeatures) ----
    let mut emap: JsObj<u32> = JsObj::new();
    let mut attached: HashMap<u64, Vec<u32>> = HashMap::new();
    let (mut orgs, mut locates, mut curve_orgs): (Vec<usize>, Vec<usize>, Vec<usize>) = (Vec::new(), Vec::new(), Vec::new());
    let mut first_idx: HashMap<u64, usize> = HashMap::new();
    for k in 0..nf { first_idx.entry(kb(c.fe(k).id())).or_insert(k); }
    let idx_of = |id: f64| -> Option<usize> { first_idx.get(&kb(id)).copied() };
    for k in 0..nf {
        let f = c.fe(k);
        let r: R<()> = (|| {
            let nm = f.name();
            if nm == b"sfig_org_feature" { orgs.push(k); }
            else if nm == b"sfig_locate_feature" {
                locates.push(k);
                if f.n() >= 7 {
                    let lc = c.resolve_layer_code(strip_quotes16(&f.s(0)));
                    let p = c.props(lc, 1.0, 1.0, 1.0)?;
                    let name = unquote(&f.s(1));
                    let (x, y, sx, sy, rot) = (f.d(2)?, f.d(3)?, f.d(5)?, f.d(6)?, f.d(4)?);
                    let pos = c.pt(x, y);
                    let ns = c.sid(&name);
                    let e = c.ent(Ent::Insert { p, name: ns, pos, sx, sy, rot });
                    emap.set(f.id(), e);
                }
            } else if nm == b"composite_curve_org_feature" { curve_orgs.push(k); }
            else {
                let low = nm.to_ascii_lowercase();
                let low = std::str::from_utf8(&low).unwrap_or("");
                let list = c.annotation(low, f)?;
                let ent = match &list { Some(l) => Some(l[0]), None => c.geometric(low, f)? };
                if let Some(e) = ent {
                    emap.set(f.id(), e);
                    if let Some(l) = list { if l.len() > 1 { attached.insert(kb(f.id()), l[1..].to_vec()); } }
                }
            }
            Ok(())
        })();
        if let Err(e) = r { c.skip(e); }
    }
    // ---- 複合曲線と塗り (_sfcCurves) ----
    let mut curve_members: HashSet<u64> = HashSet::new();
    let mut curve_loops: HashMap<u64, u32> = HashMap::new();
    let mut outline: HashMap<u64, u32> = HashMap::new();
    let mut curve_no = 0.0;
    for &org in &curve_orgs {
        curve_no += 1.0;
        let f = c.fe(org);
        let r: R<()> = (|| {
            if f.n() < 4 { return Ok(()); }
            let (color, lt, lw) = (f.i_(0)?, f.i_(1)?, f.i_(2)?);
            let shown = f.i_(3)? != 0.0;
            let Some(oi) = idx_of(f.id()) else { return Ok(()) };
            let mut members: Vec<(f64, Vec<u32>)> = Vec::new();
            let mut i = oi as isize - 1;
            while i >= 0 && (members.len() as f64) < c.lim.curve_members {
                let g = c.fe(i as usize);
                let nm = g.name();
                if nm == b"composite_curve_org_feature" || nm == b"sfig_org_feature" || nm == b"drawing_sheet_feature" { break; }
                let mid = g.id();
                let e = emap.get(mid).copied();
                let pts = c.curve_points(e);
                match pts { Some(p) if p.len() >= 2 => members.insert(0, (mid, p)), _ => break }
                i -= 1;
            }
            if members.is_empty() { return Ok(()); }
            let lists: Vec<Vec<u32>> = members.iter().map(|m| m.1.clone()).collect();
            let lp = c.join_curves(&lists);
            if lp.len() < 2 { return Ok(()); }
            c.loops.push(lp);
            let l = (c.loops.len() - 1) as u32;
            curve_loops.insert(kb(curve_no), l);
            for m in &members { curve_members.insert(kb(m.0)); }
            if shown {
                let first = c.fe(idx_of(members[0].0).unwrap_or(0));
                let s0 = first.s_(0).filter(|v| !v.is_empty()).unwrap_or_else(|| vec![48]);
                let layer = c.resolve_layer_code(strip_quotes16(&s0));
                let p = c.props(layer, color, lt, lw)?;
                let e = c.ent(Ent::PolyLoop { p, closed: false, l });
                outline.insert(kb(curve_no), e);
            }
            Ok(())
        })();
        if let Err(e) = r { c.skip(e); }
    }
    for k in curve_members.iter() { emap.m.remove(k); }
    for k in 0..nf {
        let f = c.fe(k);
        let r: R<()> = (|| {
            let hs = c.hatch(f, &curve_loops)?;
            if let Some(hs) = hs { if !hs.is_empty() {
                emap.set(f.id(), hs[0]);
                let key = kb(f.id());
                if hs.len() > 1 { attached.insert(key, hs[1..].to_vec()); }
                let q = |i: isize| strip_quotes16(&f.s_(i).unwrap_or_default()).to_vec();
                let mut nos = vec![pint10(&q(f.n() as isize - 3))];
                nos.extend(int_list16(&q(f.n() as isize - 1)));
                for no in nos {
                    if let Some(o) = outline.remove(&kb(no)) { attached.entry(key).or_default().push(o); }
                }
            } }
            Ok(())
        })();
        if let Err(e) = r { c.skip(e); }
    }
    { let mut no = 0.0; for &org in &curve_orgs { no += 1.0; if let Some(&o) = outline.get(&kb(no)) { emap.set(c.fe(org).id(), o); } } }
    // ---- 複合図形 (_sfcBlocks) ----
    let mut blocks: Vec<(U16s, (f64, f64), Vec<u32>)> = Vec::new();
    let mut block_len: HashMap<U16s, usize> = HashMap::new();
    let mut block_members: HashSet<u64> = HashSet::new();
    let mut prev: isize = -1;
    let mut orgs_sorted = orgs.clone();
    orgs_sorted.sort_by_key(|&k| idx_of(c.fe(k).id()).map(|v| v as isize).unwrap_or(-1));
    for &org in &orgs_sorted {
        let f = c.fe(org);
        let r: R<()> = (|| {
            if f.n() < 2 { return Ok(()); }
            let name = unquote(&f.s(0));
            let mut list: Vec<u32> = Vec::new();
            if f.n() >= 6 && trim16(&f.s(5)).first() == Some(&40) {
                let (bx, by) = (f.d(2)?, f.d(3)?);
                for r in f.il(5)? {
                    if let Some(&e) = emap.get(r) {
                        list.push(e);
                        if let Some(x) = attached.get(&kb(r)) { list.extend(x.iter()); }
                        block_members.insert(kb(r));
                    }
                }
                block_len.insert(name.clone(), list.len());
                blocks.push((name, (bx, by), list));
            } else if let Some(oi) = idx_of(f.id()) {
                for i in (prev + 1) as usize..oi {
                    let mid = c.fe(i).id();
                    if let Some(&e) = emap.get(mid) { if !block_members.contains(&kb(mid)) {
                        list.push(e);
                        if let Some(x) = attached.get(&kb(mid)) { list.extend(x.iter()); }
                        block_members.insert(kb(mid));
                    } }
                }
                prev = oi as isize;
                let geo = f.i_(1)? == 2.0 && !list.is_empty() && !geo_names.contains(&name);
                block_len.insert(name.clone(), list.len());
                blocks.push((name.clone(), (0.0, 0.0), list));
                if geo { geo_names.push(name); }
            }
            Ok(())
        })();
        if let Err(e) = r { c.skip(e); }
    }
    // ---- 図面の直下 (_sfcAssemble) ----
    let mut top: Vec<u32> = Vec::new();
    for (id, e) in emap.entries() {
        let pid = pint(&u16s(&js_num_str(id)));
        if block_members.contains(&kb(pid)) || curve_members.contains(&kb(pid)) { continue; }
        if let Ent::Insert { name, .. } = &c.ents[e as usize] {
            match block_len.get(&c.strs[*name as usize]) { Some(&n) if n > 0 => {}, _ => continue }
        }
        top.push(e);
        if let Some(x) = attached.get(&kb(pid)) { top.extend(x.iter()); }
    }
    let mut located: Vec<U16s> = Vec::new();
    for &l in &locates { let f = c.fe(l); if f.n() >= 7 { located.push(unquote(&f.s(1))); } }
    // 読まなかったフィーチャ
    let mut unread: Vec<(U16s, f64)> = Vec::new();
    for k in 0..nf {
        let nm = c.fe(k).name();
        let nms = std::str::from_utf8(nm).unwrap_or("");
        if KNOWN.contains(&nms) { continue; }
        let u = u16s(&String::from_utf8_lossy(nm));
        match unread.iter_mut().find(|x| x.0 == u) { Some(x) => x.1 += 1.0, None => unread.push((u, 1.0)) }
    }
    // ---- 書き出す ----
    let mut o: Vec<f64> = Vec::with_capacity(c.pts.len() * 2 + c.ents.len() * 12 + 64);
    c.put_ents(&mut o);
    let b = |v: bool| if v { 1.0 } else { 0.0 };
    // 図面の表
    let put_s = |c: &mut Ctx, o: &mut Vec<f64>, s: &[u16]| { let i = c.sid(s); o.push(i as f64); };
    o.push(layers.len() as f64);
    for (n, sh) in &layers { put_s(&mut c, &mut o, n); o.push(b(*sh)); }
    o.push(blocks.len() as f64);
    for (n, (bx, by), l) in &blocks { put_s(&mut c, &mut o, n); o.push(*bx); o.push(*by); o.push(l.len() as f64); o.extend(l.iter().map(|&x| x as f64)); }
    o.push(top.len() as f64);
    o.extend(top.iter().map(|&x| x as f64));
    o.push(located.len() as f64);
    for n in &located { put_s(&mut c, &mut o, n); }
    o.extend_from_slice(&[sheet_w, sheet_h, b(sheet_seen), sheet_type, sheet_orient]);
    o.push(title.len() as f64);
    for (k, v) in &title { let ku = u16s(k); put_s(&mut c, &mut o, &ku); put_s(&mut c, &mut o, v); }
    o.push(layer_list.len() as f64);
    for n in &layer_list { put_s(&mut c, &mut o, n); }
    o.push(ucolor_no - 16.0);
    o.push(user_font_names.len() as f64);
    for n in &user_font_names { put_s(&mut c, &mut o, n); }
    o.push(used_widths.len() as f64);
    o.extend_from_slice(&used_widths);
    let ufl = c.user_font_list.clone();
    o.push(ufl.len() as f64);
    for (code, pat) in &ufl { o.push(*code); o.push(pat.len() as f64); o.extend_from_slice(pat); }
    o.push(c.user_width_list.len() as f64);
    for (code, w) in &c.user_width_list { o.push(*code); o.push(*w); }
    o.extend_from_slice(&[c.vert_horiz, c.non_jis]);
    o.push(c.dims.len() as f64);
    for (len, s) in &c.dims { o.push(*len); o.push(*s as f64); }
    o.push(unread.len() as f64);
    for (n, k) in &unread { put_s(&mut c, &mut o, n); o.push(*k); }
    o.push(geo_names.len() as f64);
    for n in &geo_names { put_s(&mut c, &mut o, n); }
    let skips = std::mem::take(&mut c.skips);
    o.push(skips.len() as f64);
    for m in &skips { let u = u16s(m); put_s(&mut c, &mut o, &u); }
    c.finish(o);
    clear();
    0
}
/// 【追加 0.10972】空の蓄え (AP202 の図形を作るとき)
pub(crate) fn empty_store() -> Store { Store { feats: Vec::new(), pars: Vec::new(), bytes: Vec::new(), vals: Vec::new(), names: Vec::new() } }
impl<'a> Ctx<'a> {
    /// 【追加 0.10972】AP202 の図形を作るための空の入れ物 (フィーチャは無い)
    pub(crate) fn empty(s: &'a Store, lim: Lim) -> Self {
        Ctx {
            s, feats: Vec::new(), lim, pts: Vec::new(), loops: Vec::new(), props: Vec::new(), ents: Vec::new(),
            strs: Vec::new(), smap: HashMap::new(), layer_names: JsObj::new(), user_colors: HashMap::new(), user_fonts: HashMap::new(), user_font_list: Vec::new(),
            user_widths: HashMap::new(), user_width_list: Vec::new(), font_names: Vec::new(), vert_horiz: 0.0, non_jis: 0.0, dims: Vec::new(), skips: Vec::new(),
        }
    }
    /// 点・輪・属性・図形を書く (並べ方は src/cad-engine/sxf-sfc.ts の sxfFeatOut)
    pub(crate) fn put_ents(&self, o: &mut Vec<f64>) {
    let c = self;
    o.push(c.pts.len() as f64);
    for &(x, y) in &c.pts { o.push(x); o.push(y); }
    o.push(c.loops.len() as f64);
    for l in &c.loops { o.push(l.len() as f64); o.extend(l.iter().map(|&v| v as f64)); }
    o.push(c.props.len() as f64);
    for p in &c.props {
        match *p {
            Prop::Base { layer, color, code, lt, lw } => { o.extend_from_slice(&[0.0, layer as f64, color as f64, code, lt as f64]); match lw { Some(w) => { o.push(1.0); o.push(w); } None => { o.push(0.0); o.push(0.0); } } }
            Prop::Fixed { base, x, y } => o.extend_from_slice(&[1.0, base as f64, x, y]),
            Prop::Plain { layer, color, lt, lw } => o.extend_from_slice(&[2.0, layer as f64, color as f64, lt as f64, lw]),
            Prop::Relayer { from, layer } => o.extend_from_slice(&[3.0, from as f64, layer as f64]),
        }
    }
    o.push(c.ents.len() as f64);
    let b = |v: bool| if v { 1.0 } else { 0.0 };
    for e in &c.ents {
        match e {
            Ent::Line { p, a, b: q } => o.extend_from_slice(&[1.0, *p as f64, *a as f64, *q as f64]),
            Ent::Poly { p, closed, v } => { o.extend_from_slice(&[2.0, *p as f64, b(*closed), v.len() as f64]); o.extend(v.iter().map(|&x| x as f64)); }
            Ent::PolyLoop { p, closed, l } => o.extend_from_slice(&[3.0, *p as f64, b(*closed), *l as f64]),
            Ent::Circle { p, c: cc, r } => o.extend_from_slice(&[4.0, *p as f64, *cc as f64, *r]),
            Ent::Arc { p, c: cc, r, sa, ea, cw } => o.extend_from_slice(&[5.0, *p as f64, *cc as f64, *r, *sa, *ea, b(*cw)]),
            Ent::Ellipse { p, c: cc, m, ratio, sp, ep } => o.extend_from_slice(&[6.0, *p as f64, *cc as f64, *m as f64, *ratio, *sp, *ep]),
            Ent::Text { p, pos, h, s, rot, ha, va, al, vert, fit_w, fit_sp, obl, style } => {
                let fl = b(fit_w.is_some()) + 2.0 * b(fit_sp.is_some()) + 4.0 * b(obl.is_some()) + 8.0 * b(style.is_some());
                o.extend_from_slice(&[7.0, *p as f64, *pos as f64, *h, *s as f64, *rot, *ha, *va, *al as f64, b(*vert), fl,
                    fit_w.unwrap_or(0.0), fit_sp.unwrap_or(0.0), obl.unwrap_or(0.0), style.map(|v| v as f64).unwrap_or(0.0)]);
            }
            Ent::Spline { p, knots, c: cc } => { o.extend_from_slice(&[8.0, *p as f64, knots.len() as f64]); o.extend_from_slice(knots); o.push(cc.len() as f64); o.extend(cc.iter().map(|&x| x as f64)); }
            Ent::SplineLoop { p, knots, l } => { o.extend_from_slice(&[14.0, *p as f64, knots.len() as f64]); o.extend_from_slice(knots); o.push(*l as f64); }
            Ent::Insert { p, name, pos, sx, sy, rot } => o.extend_from_slice(&[9.0, *p as f64, *name as f64, *pos as f64, *sx, *sy, *rot]),
            Ent::Hatch { p, ty, loops, pat, ang, scl, line, share } => {
                if *share { o.extend_from_slice(&[10.0, *p as f64, *ty as f64, -1.0]); } else {
                    o.extend_from_slice(&[10.0, *p as f64, *ty as f64, loops.len() as f64]);
                    o.extend(loops.iter().map(|&x| x as f64));
                }
                o.extend_from_slice(&[*pat as f64, *ang, *scl]);
                if let Some((v, dash)) = line { o.extend_from_slice(v); o.push(dash.len() as f64); o.extend_from_slice(dash); }
            }
            Ent::Wipeout { p, v } => { o.extend_from_slice(&[11.0, *p as f64, v.len() as f64]); o.extend(v.iter().map(|&x| x as f64)); }
            Ent::Solid { p, q } => o.extend_from_slice(&[12.0, *p as f64, q[0] as f64, q[1] as f64, q[2] as f64, q[3] as f64]),
            Ent::Point { p, pos } => o.extend_from_slice(&[13.0, *p as f64, *pos as f64]),
        }
    }
    }
    /// 文字の表を頭に付けて結果にする (OUT_F64・RESULT)
    pub(crate) fn finish(&mut self, o: Vec<f64>) {
    let c = self;
    // 文字の表 (終わりの位置の並び。並びの頭に置く) と中身 (UTF-16LE)
    let mut head: Vec<f64> = Vec::with_capacity(c.strs.len() + 1 + o.len());
    head.push(c.strs.len() as f64);
    let mut bytes: Vec<u8> = Vec::new();
    let mut at = 0usize;
    for s in &c.strs { at += s.len(); head.push(at as f64); for &u in s { bytes.extend_from_slice(&u.to_le_bytes()); } }
    head.extend_from_slice(&o);
    head.push(-1.0);   // 終わりの印 (JS が読み終えた位置を確かめる)
    unsafe { *std::ptr::addr_of_mut!(crate::OUT_F64) = head; }
    crate::set_result(bytes);
    }
}
/// split('$$') の最初の 2 つ (残りは使わない)
fn split_dd(s: &[u16]) -> Vec<&[u16]> {
    let mut out = Vec::new();
    let mut a = 0;
    let mut i = 0;
    while i + 1 < s.len() { if s[i] == 36 && s[i + 1] == 36 { out.push(&s[a..i]); i += 2; a = i; } else { i += 1; } }
    out.push(&s[a..]);
    out
}
/// 蓄えを放す (読み取りを途中でやめたとき)
#[no_mangle]
pub extern "C" fn sxf_feat_free() { clear(); }

/// 【追加 0.10973】Jw_cad の点コードの付いた点 (矢印 1〜11・点マーカー −1〜−7) を SXF と同じ形にする (0.10972 までは TS の SxfAnnot.arrow・marker)。
///   (x, y) が置き場所、(ux, uy) が矢印の先の向き、deg が点マーカーの回転、scale が大きさの倍率。属性 0 は JS の点の属性 (結果では仮の物) で、
///   形は属性 0 を実線にして置き場所を付けた属性 (Prop::Fixed) を使う。返り値は図形の数 (0 なら JS は点として描く)。並びは sxfFeatOut と同じ
#[no_mangle]
pub extern "C" fn sxf_mark(code: f64, x: f64, y: f64, ux: f64, uy: f64, deg: f64, scale: f64) -> u32 {
    let s = empty_store();
    let mut c = Ctx::empty(&s, Lim { curve_members: 0.0, ellipse_max: 0.0, tile_max: 0.0, tile_segs: 0.0 });
    let e = c.sid(&[]);
    c.props.push(Prop::Plain { layer: e, color: e, lt: e, lw: 0.0 });
    let n = if (1.0..=11.0).contains(&code) { let mut v = Vec::new(); c.arrow(&mut v, code, x, y, ux, uy, scale, 0); v.len() }
        else if (-7.0..=-1.0).contains(&code) { c.marker(-code, x, y, deg, scale, 0).len() } else { 0 };
    let mut o = Vec::new();
    c.put_ents(&mut o);
    c.finish(o);
    n as u32
}
