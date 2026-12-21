// 【追加 0.6952】SXF の P21 (AP202 の形) の番号の解決 (処理全般の WASM 化 5 の第 2 段)。0.6951 までは TypeScript (sxf-p21.ts の
// P21Ap202Parser.referencedFirst・_ap202Basics・_ap202StylesAndCurves・_ap202Placed・tileOf など) で、中身をそのまま写した。
//
// 切り分け (sxf_text の mode 3) が読んだインスタンスをここに蓄え (JS の Map と同じく、同じ番号は後のもので上書きし並びは最初の所)、
// 指される側が先に来る順に並べ直し (referencedFirst)、点・置き方・色・線種・線の様式・線・円・楕円・折れ線・複合曲線・切った曲線・記号・
// 文字の置き場などの表を作る。JS には、図形を作るのに要る表と、JS が回す種類のインスタンス (STYLED_ITEM・レイヤ・表題など) だけを渡す。
// ほかのインスタンスは JS が番号で引いたときにだけ作る (sxf_inst_find・sxf_inst_emit)。
//
// 文字の値 (色の名前・線種の名前・文字など) は作らず、そのインスタンスの番号 (handle) を渡して JS が前と同じ式で作る。
// 値で分かれる所 (線種の名前が空か、文字が空か、クロソイドの向きの名前など) だけ、ここで文字を戻して (p21DecodeStepString の写し) 見る。
// 三角関数 (Math.atan2・cos・sin) は JS のものを import して呼ぶ (値を前と同じにするため)。
// 読みきれない形 (16 進の長い番号、引数の無い様式で JS が例外になる所など) は fail() で印を付け、JS が前の道 (第 1 段) で読み直す。
use std::collections::HashMap;
use std::hash::{BuildHasherDefault, Hasher};
use std::vec::Vec;
use crate::sxf_text::{self as tx, P, Id};

#[link(wasm_import_module = "env")]
extern "C" {
    fn js_atan2(y: f64, x: f64) -> f64;   // JS の Math.atan2 を呼ぶ (wasm の外の部品)
    fn js_sin(x: f64) -> f64;   // JS の Math.sin を呼ぶ (wasm の外の部品)
    fn js_cos(x: f64) -> f64;   // JS の Math.cos を呼ぶ (wasm の外の部品)
}
fn atan2(y: f64, x: f64) -> f64 { unsafe { js_atan2(y, x) } }   // JS の Math.atan2 (結果を JS と同じにするため JS 側を呼ぶ)
fn sin(x: f64) -> f64 { unsafe { js_sin(x) } }   // JS の Math.sin
fn cos(x: f64) -> f64 { unsafe { js_cos(x) } }   // JS の Math.cos
const PI: f64 = std::f64::consts::PI;

#[derive(Default)]
struct Fx(u64);
impl Hasher for Fx {
    /// 番号の f64 は下のビットが 0 ばかりなので、混ぜてから返す (splitmix64 の仕上げ。混ぜないと同じ置き場に集まり遅くなる)
    fn finish(&self) -> u64 { let mut x = self.0; x = (x ^ (x >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9); x = (x ^ (x >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb); x ^ (x >> 31) }
    fn write(&mut self, b: &[u8]) { for &x in b { self.0 = (self.0.rotate_left(5) ^ x as u64).wrapping_mul(0x51_7c_c1_b7_27_22_0a_95); } }   // バイト列を混ぜて値にする (FxHash 風)
    fn write_u64(&mut self, v: u64) { self.0 = (self.0.rotate_left(5) ^ v).wrapping_mul(0x51_7c_c1_b7_27_22_0a_95); }   // 64 ビット整数を混ぜて値にする (FxHash 風)
}
type FxMap<V> = HashMap<u64, V, BuildHasherDefault<Fx>>;
/// Map の鍵 (SameValueZero: -0 と 0、NaN どうしは同じ)
#[inline]
fn key(v: f64) -> u64 { if v == 0.0 { 0 } else if v.is_nan() { 0x7ff8_0000_0000_0000 } else { v.to_bits() } }

#[derive(Clone, Copy)]
struct Inst { id: f64, name: u32, p0: u32, np: u32 }
/// 引数 1 つ: a・b はバイトの位置 (a の bit31 = OWN の中)、ua は JS の文字列 (元の文字か OWN の文字) の UTF-16 の位置
#[derive(Clone, Copy)]
struct Par { a: u32, b: u32, ua: u32 }

/// 名前の種類 (よく見るもの)
#[derive(Clone, Copy, PartialEq, Eq)]
enum K {
    Other, CartesianPoint, Axis2, PreColour, ColourRgb, PreCurveFont, FontPattern, Invisibility, LengthMeasure, PlanarBox, CurveStyleFont,
    SymbolColour, SymbolStyle, CurveStyle, FillColour, FillHatching, ExtHatch, FillTiles, FillStyle, Psa, Line, Circle, Ellipse, Polyline,
    Bezier, Clothoid, CompSeg, CompCurve, SymbolTarget, SymbolRepMap, Subfig, PreTerminator, ExtSymbol, PreMarker, PlanarExtent,
    TextStyleFont, AnnFillArea, TrimmedCurve, DefinedSymbol, TextLiteral, Direction, Vector, TwoDirRepeat, TileSymbol,
}
fn kind_of(n: &[u8]) -> K {   // STEP の実体の名前 (CARTESIAN_POINT・COLOUR_RGB など) を種類 K に引く。知らない名前は不明の種類
    match n {
        b"CARTESIAN_POINT" => K::CartesianPoint, b"AXIS2_PLACEMENT_2D" => K::Axis2, b"DRAUGHTING_PRE_DEFINED_COLOUR" => K::PreColour,
        b"COLOUR_RGB" => K::ColourRgb, b"DRAUGHTING_PRE_DEFINED_CURVE_FONT" => K::PreCurveFont, b"CURVE_STYLE_FONT_PATTERN" => K::FontPattern,
        b"INVISIBILITY" => K::Invisibility, b"LENGTH_MEASURE_WITH_UNIT" => K::LengthMeasure, b"PLANAR_BOX" => K::PlanarBox,
        b"CURVE_STYLE_FONT" => K::CurveStyleFont, b"SYMBOL_COLOUR" => K::SymbolColour, b"SYMBOL_STYLE" => K::SymbolStyle,
        b"CURVE_STYLE" => K::CurveStyle, b"FILL_AREA_STYLE_COLOUR" => K::FillColour, b"FILL_AREA_STYLE_HATCHING" => K::FillHatching,
        b"EXTERNALLY_DEFINED_HATCH_STYLE" => K::ExtHatch, b"FILL_AREA_STYLE_TILES" => K::FillTiles, b"FILL_AREA_STYLE" => K::FillStyle,
        b"PRESENTATION_STYLE_ASSIGNMENT" => K::Psa, b"LINE" => K::Line, b"CIRCLE" => K::Circle, b"ELLIPSE" => K::Ellipse,
        b"POLYLINE" => K::Polyline, b"BEZIER_CURVE" | b"B_SPLINE_CURVE" => K::Bezier, b"CLOTHOID" => K::Clothoid,
        b"COMPOSITE_CURVE_SEGMENT" => K::CompSeg, b"COMPOSITE_CURVE" => K::CompCurve, b"SYMBOL_TARGET" => K::SymbolTarget,
        b"SYMBOL_REPRESENTATION_MAP" => K::SymbolRepMap, b"DRAUGHTING_SUBFIGURE_REPRESENTATION" => K::Subfig,
        b"PRE_DEFINED_TERMINATOR_SYMBOL" => K::PreTerminator, b"EXTERNALLY_DEFINED_SYMBOL" => K::ExtSymbol,
        b"PRE_DEFINED_POINT_MARKER_SYMBOL" => K::PreMarker, b"PLANAR_EXTENT" => K::PlanarExtent, b"TEXT_STYLE_FOR_DEFINED_FONT" => K::TextStyleFont,
        b"ANNOTATION_FILL_AREA" => K::AnnFillArea, b"TRIMMED_CURVE" => K::TrimmedCurve, b"DEFINED_SYMBOL" => K::DefinedSymbol,
        b"TEXT_LITERAL_WITH_EXTENT" => K::TextLiteral, b"DIRECTION" => K::Direction, b"VECTOR" => K::Vector,
        b"TWO_DIRECTION_REPEAT_FACTOR" => K::TwoDirRepeat, b"FILL_AREA_STYLE_TILE_SYMBOL_WITH_STYLE" => K::TileSymbol,
        _ => K::Other,
    }
}
/// JS が rawInstances.values() で回す種類 (JS の Map に入れる)。ほかは JS が番号で引いたときにだけ作る
fn js_keeps(n: &[u8]) -> bool {
    n.windows(11).any(|w| w == b"STYLED_ITEM") || matches!(n, b"PRESENTATION_LAYER_ASSIGNMENT" | b"COLOUR_RGB" | b"CURVE_STYLE_FONT" | b"DRAUGHTING_TITLE"
        | b"CONTRACT" | b"CONTRACT_TYPE" | b"DRAUGHTING_DRAWING_REVISION" | b"CALENDAR_DATE" | b"DRAUGHTING_ORGANIZATION_ASSIGNMENT")
}

struct Store {
    insts: Vec<Inst>,
    pars: Vec<Par>,
    own: Vec<u8>,
    own_u: u32,
    map: FxMap<u32>,     // 番号 → order の位置
    order: Vec<u32>,     // JS の Map の並び (insts の番号)
    failed: bool,
    kinds: Vec<K>,       // 名前の番号 → 種類
}
static mut S: Option<Store> = None;
fn s() -> &'static mut Store {   // 読み込んだ AP202 の蓄え (Store) を返す (無ければ作る)
    unsafe {
        (*std::ptr::addr_of_mut!(S)).get_or_insert_with(|| {
            // 置き場は文字の長さから見積もって先に取る (広げ直しの写しと表の作り直しを減らす。P21 は 1 インスタンス 70 バイト・1 引数 18 バイトほど)
            let n = tx::t().len();
            let mut map = FxMap::default();
            map.reserve(n / 80);
            Store { insts: Vec::with_capacity(n / 80), pars: Vec::with_capacity(n / 20), own: Vec::new(), own_u: 0, map, order: Vec::with_capacity(n / 80), failed: false, kinds: Vec::new() }
        })
    }
}
/// 読みきれない形があった (JS が前の道で読み直す)
pub(crate) fn fail() { s().failed = true; }

/// 切り分けが見つけたインスタンスを蓄える (instances.set(id, …) と同じ)
pub(crate) fn store(id: &Id, name: u32, ps: &[P], own: &[u8]) {
    let st = s();
    let idv = match *id { Id::Num(v) => v, Id::Text(..) => { st.failed = true; f64::NAN } };
    let p0 = st.pars.len() as u32;
    for p in ps {
        match *p {
            P::Slice(x, y) => { let ua = tx::conv(x); st.pars.push(Par { a: x as u32, b: y as u32, ua }); }
            P::Owned(x, y) => {
                let b = &own[x..y];
                let a = st.own.len() as u32;
                st.own.extend_from_slice(b);
                let ua = st.own_u;
                st.own_u += tx::units(b);
                st.pars.push(Par { a: a | 0x8000_0000, b: st.own.len() as u32, ua });
            }
        }
    }
    let ix = st.insts.len() as u32;
    st.insts.push(Inst { id: idv, name, p0, np: ps.len() as u32 });
    let k = key(idv);
    match st.map.get(&k) { Some(&slot) => st.order[slot as usize] = ix, None => { st.map.insert(k, st.order.len() as u32); st.order.push(ix); } }
}

/// 【追加 0.10972】複合インスタンスの中身の印 (JS の complexMeta。型の名前の番号・吹き出しの参照・写像・文字の様式・字間・斜体・端末記号)
struct Meta { types: Vec<u32>, callouts: Vec<f64>, mapped: Option<(f64, f64)>, text_style: f64, spacing: f64, slant: f64, term: f64 }
/// 番号 → 位置 (並びは最初に入れた所、中身は後のもので上書き。JS の Map と同じ)
static mut M: Option<(FxMap<u32>, Vec<(f64, Meta)>)> = None;
fn metas() -> &'static mut (FxMap<u32>, Vec<(f64, Meta)>) { unsafe { (*std::ptr::addr_of_mut!(M)).get_or_insert_with(|| (FxMap::default(), Vec::new())) } }   // 図形の付随情報 (Meta) の表を返す (無ければ作る)
#[allow(clippy::too_many_arguments)]
pub(crate) fn meta(id: &Id, types: &[u32], callouts: &[f64], mapped: Option<(f64, f64)>, text_style: f64, spacing: f64, slant: f64, term: f64) {   // 図形 id の付随情報を登録する (同じ番号なら上書き)
    let idv = match *id { Id::Num(v) => v, Id::Text(..) => f64::NAN };
    let m = Meta { types: types.to_vec(), callouts: callouts.to_vec(), mapped, text_style, spacing, slant, term };
    let (map, v) = metas();
    match map.get(&key(idv)) { Some(&k) => v[k as usize].1 = m, None => { map.insert(key(idv), v.len() as u32); v.push((idv, m)); } }
}
fn meta_of(id: f64) -> Option<&'static Meta> { let (map, v) = metas(); map.get(&key(id)).map(|&k| &v[k as usize].1) }   // 図形 id の付随情報

mod doc;

/// 蓄えを空にする (切り分けの始めと終わり)
#[no_mangle]
pub extern "C" fn sxf_store_clear() { unsafe { *std::ptr::addr_of_mut!(S) = None; } unsafe { *std::ptr::addr_of_mut!(T) = None; } unsafe { *std::ptr::addr_of_mut!(M) = None; } }
/// 読みきれない形があったか
#[no_mangle]
pub extern "C" fn sxf_store_failed() -> u32 { s().failed as u32 }

// ---- インスタンスを読む小物 ----
fn pb(p: Par) -> &'static [u8] {
    let st = s();
    if p.a & 0x8000_0000 != 0 { &st.own[(p.a & 0x7fff_ffff) as usize..p.b as usize] } else { &tx::t()[p.a as usize..p.b as usize] }
}
fn pars(i: &Inst) -> &'static [Par] { &s().pars[i.p0 as usize..(i.p0 + i.np) as usize] }   // インスタンス i の引数の並び
fn kind(i: &Inst) -> K { s().kinds[i.name as usize] }
/// rawInstances.get(番号)
fn get(id: f64) -> Option<Inst> { let st = s(); st.map.get(&key(id)).map(|&sl| st.insts[st.order[sl as usize] as usize]) }

/// parseFloat と同じ (前の空白を飛ばし、Infinity か 10 進の頭を読む)
pub(crate) fn pf(t: &[u8]) -> f64 {
    let n = t.len();
    let mut i = tx::skip_space(t, 0);
    let mut neg = false;
    if i < n && (t[i] == b'+' || t[i] == b'-') { neg = t[i] == b'-'; i += 1; }
    if tx::starts(t, i, b"Infinity") { return if neg { f64::NEG_INFINITY } else { f64::INFINITY }; }
    let is = i;
    while i < n && t[i].is_ascii_digit() { i += 1; }
    let ie = i;
    let (mut fs, mut fe) = (i, i);
    if i < n && t[i] == b'.' { i += 1; fs = i; while i < n && t[i].is_ascii_digit() { i += 1; } fe = i; }
    if ie == is && fe == fs { return f64::NAN; }
    let mut num = String::with_capacity(i - is + 16);
    if neg { num.push('-'); }
    num.push_str(if ie > is { std::str::from_utf8(&t[is..ie]).unwrap() } else { "0" });
    num.push('.');
    num.push_str(if fe > fs { std::str::from_utf8(&t[fs..fe]).unwrap() } else { "0" });
    if i < n && (t[i] | 0x20) == b'e' {
        let mut j = i + 1;
        let es0 = j;
        if j < n && (t[j] == b'+' || t[j] == b'-') { j += 1; }
        let ds = j;
        while j < n && t[j].is_ascii_digit() { j += 1; }
        if j > ds { num.push('e'); num.push_str(std::str::from_utf8(&t[es0..j]).unwrap()); }
    }
    num.parse::<f64>().unwrap_or(f64::NAN)
}
/// Number(文字) と同じ (前後の空白、空なら 0、Infinity、符号の無い 0x・0o・0b、ほかは全体が 10 進の数でなければ NaN)
fn js_number(t: &[u8]) -> f64 {
    let (a, b) = tx::trim(t, 0, t.len());
    let t = &t[a..b];
    if t.is_empty() { return 0.0; }
    if t.len() > 2 && t[0] == b'0' {
        let r = match t[1] | 0x20 { b'x' => 16, b'o' => 8, b'b' => 2, _ => 0 };
        if r > 0 {
            let mut v = 0f64;
            for &c in &t[2..] { match (c as char).to_digit(r) { Some(d) => v = v * r as f64 + d as f64, None => return f64::NAN } }
            return v;   // 長い 16 進は丸めが JS と違いうるが、方向の値には出てこない
        }
    }
    let mut i = 0;
    let neg = t[0] == b'-';
    if t[0] == b'+' || t[0] == b'-' { i = 1; }
    if &t[i..] == b"Infinity" { return if neg { f64::NEG_INFINITY } else { f64::INFINITY }; }
    let n = t.len();
    let is = i;
    while i < n && t[i].is_ascii_digit() { i += 1; }
    let mut digits = i > is;
    if i < n && t[i] == b'.' { i += 1; let f = i; while i < n && t[i].is_ascii_digit() { i += 1; } digits |= i > f; }
    if !digits { return f64::NAN; }
    if i < n && (t[i] | 0x20) == b'e' {
        let mut j = i + 1;
        if j < n && (t[j] == b'+' || t[j] == b'-') { j += 1; }
        let d = j;
        while j < n && t[j].is_ascii_digit() { j += 1; }
        if j == d { return f64::NAN; }
        i = j;
    }
    if i != n { return f64::NAN; }
    pf(t)
}
/// parseRef (読めなければ印を付けて NaN)
fn pref(b: &[u8]) -> f64 { match tx::parse_ref(b) { Some(v) => v, None => { fail(); f64::NAN } } }
/// parseRefList
fn prefs(b: &[u8]) -> Vec<f64> { match tx::ref_list(b) { Some(v) => v, None => { fail(); Vec::new() } } }
/// String(引数).trim().toUpperCase() === 大文字の名前 (ASCII のほかの文字は大文字にしても名前の字にならない)
fn upper_is(b: &[u8], name: &[u8]) -> bool { let (x, y) = tx::trim(b, 0, b.len()); b[x..y].eq_ignore_ascii_case(name) }
fn trim_is(b: &[u8], name: &[u8]) -> bool { let (x, y) = tx::trim(b, 0, b.len()); &b[x..y] == name }
/// s.includes(name) (ASCII の大小を区別しない)
fn icontains(b: &[u8], name: &[u8]) -> bool { b.len() >= name.len() && b.windows(name.len()).any(|w| w.eq_ignore_ascii_case(name)) }

// ---- 文字を戻す (p21StripQuotes + p21DecodeStepString の iso の写し。UTF-16 の単位で) ----
fn to_u16(b: &[u8]) -> Vec<u16> { String::from_utf8_lossy(b).encode_utf16().collect() }
fn is_ws16(c: u16) -> bool { matches!(c, 9..=13 | 32 | 0xa0 | 0x1680 | 0x2000..=0x200a | 0x2028 | 0x2029 | 0x202f | 0x205f | 0x3000 | 0xfeff) }   // JS の空白文字か
fn trim16(s: &[u16]) -> &[u16] {   // UTF-16 の列の前後の空白を除く (JS の trim)
    let mut a = 0;
    let mut b = s.len();
    while a < b && is_ws16(s[a]) { a += 1; }
    while b > a && is_ws16(s[b - 1]) { b -= 1; }
    &s[a..b]
}
fn starts16(s: &[u16], i: usize, p: &str) -> bool { let p: Vec<u16> = p.encode_utf16().collect(); i <= s.len() && s.len() - i >= p.len() && s[i..i + p.len()] == p[..] }   // s の位置 i から p で始まるか
fn index16(s: &[u16], from: usize, p: &str) -> Option<usize> { (from..s.len()).find(|&i| starts16(s, i, p)) }   // 位置 from 以降で p が最初に現れる位置
fn hex_of(s: &[u16]) -> Option<u32> { let mut v = 0u32; for &c in s { v = v * 16 + char::from_u32(c as u32)?.to_digit(16)?; } Some(v) }
/// P21Reader.unquote (p21Unquote(s, true))
fn unquote(b: &[u8]) -> Vec<u16> {
    let u = to_u16(b);
    let mut s: Vec<u16> = trim16(&u).to_vec();
    if s.len() >= 2 && s[0] == 39 && s[s.len() - 1] == 39 { s = s[1..s.len() - 1].to_vec(); }
    if !s.contains(&92) && !s.windows(2).any(|w| w == [39, 39]) { return s; }
    let mut sb: Vec<u16> = Vec::new();
    let mut i = 0;
    while i < s.len() {
        if i == 0 && starts16(&s, 0, "\\'") && s.len() >= 4 && s[s.len() - 2] == 92 && s[s.len() - 1] == 39 { s = s[2..s.len() - 2].to_vec(); continue; }
        if starts16(&s, i, "\\\\") { sb.push(92); i += 2; continue; }
        if starts16(&s, i, "\\S\\") && i + 3 < s.len() { sb.push((s[i + 3] & 0x7f) + 0x80); i += 4; continue; }
        if i + 4 <= s.len() && s[i] == 92 && s[i + 1] == 80 && (65..=73).contains(&s[i + 2]) && s[i + 3] == 92 { i += 4; continue; }
        if starts16(&s, i, "\\X2\\") {
            let end = match index16(&s, i + 4, "\\X0\\") { None => { sb.extend_from_slice(&s[i..]); break; } Some(e) => e };
            let hex = &s[i + 4..end];
            let mut j = 0;
            while j + 3 < hex.len() {
                let hx = &hex[j..j + 4];
                match hex_of(hx) { Some(v) => sb.push(v as u16), None => sb.extend_from_slice(hx) }
                j += 4;
            }
            i = end + 4;
        } else if starts16(&s, i, "\\X4\\") {
            let end = match index16(&s, i + 4, "\\X0\\") { None => { sb.extend_from_slice(&s[i..]); break; } Some(e) => e };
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
        } else if starts16(&s, i, "\\X\\") && i + 5 <= s.len() && hex_of(&s[i + 3..i + 5]).is_some() {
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
/// /^\s*([-+0-9.eE]+)\s*,\s*([-+0-9.eE]+)\s*$/ (UTF-16)
fn two_nums(s: &[u16]) -> Option<(f64, f64)> {
    let num = |c: u16| (48..=57).contains(&c) || c == 45 || c == 43 || c == 46 || c == 101 || c == 69;
    let n = s.len();
    let mut i = 0;
    while i < n && is_ws16(s[i]) { i += 1; }
    let a = i;
    while i < n && num(s[i]) { i += 1; }
    if i == a { return None; }
    let ae = i;
    while i < n && is_ws16(s[i]) { i += 1; }
    if i >= n || s[i] != 44 { return None; }
    i += 1;
    while i < n && is_ws16(s[i]) { i += 1; }
    let b = i;
    while i < n && num(s[i]) { i += 1; }
    if i == b { return None; }
    let be = i;
    while i < n && is_ws16(s[i]) { i += 1; }
    if i != n { return None; }
    let f = |x: &[u16]| pf(&x.iter().map(|&c| c as u8).collect::<Vec<u8>>());
    Some((f(&s[a..ae]), f(&s[b..be])))
}

/// resolveCartesianPoint
fn cart(ps: &[Par]) -> Option<(f64, f64)> {
    if ps.len() < 2 { return None; }
    let s = pb(ps[1]);
    let n = s.len();
    if n >= 1 && s[0] == b'(' && s[n - 1] == b')' && tx::find(s, 1, b'(').is_none() && tx::find(s, 0, b')') == Some(n - 1) {
        let c1 = tx::find(s, 0, b',')?;
        let c2 = tx::find(s, c1 + 1, b',');
        return Some((pf(&s[1..c1]), pf(&s[c1 + 1..c2.unwrap_or(n - 1)])));
    }
    let t: Vec<u8> = s.iter().copied().filter(|&c| c != b'(' && c != b')').collect();
    let mut it = t.split(|&c| c == b',');
    let x = it.next()?;
    let y = it.next()?;
    Some((pf(x), pf(y)))
}
/// extractRefFromTrim
fn trim_ref(b: &[u8]) -> f64 {
    let t: Vec<u8> = b.iter().copied().filter(|&c| c != b'(' && c != b')').collect();
    let (x, y) = tx::trim(&t, 0, t.len());
    if y > x && t[x] == b'#' { match tx::js_int(&t[x + 1..y]) { Some(v) => v, None => { fail(); f64::NAN } } } else { -1.0 }
}
/// extractParamValue: /PARAMETER_VALUE\s*\(([^)]+)\)/i
fn param_value(b: &[u8]) -> f64 {
    let n = b.len();
    let name = b"PARAMETER_VALUE";
    let mut i = 0;
    while i + name.len() <= n {
        if b[i..i + name.len()].eq_ignore_ascii_case(name) {
            let j = tx::skip_space(b, i + name.len());
            if j < n && b[j] == b'(' {
                if let Some(c) = tx::find(b, j + 1, b')') { if c > j + 1 { return pf(&b[j + 1..c]); } }
            }
        }
        i += 1;
    }
    f64::NAN
}

// ---- 表 ----
/// 点の表の値 (Point2D 1 つ。JS は同じ番号の点に同じ物を使う)
#[derive(Clone, Copy)]
struct Pt { id: f64, x: f64, y: f64 }
/// 点: 表の点 (同じ物) か、新しく作る点
#[derive(Clone, Copy)]
enum PtRef { Shared(u32), New(f64, f64) }
struct Ell { c: u32, deg: f64, a: f64, b: f64, rev: bool, cx: f64, cy: f64, mx: f64, my: f64, ratio: f64, sp: f64, ep: f64 }
enum Tc { Seg(PtRef, PtRef), Ell(u32), Spl(Vec<u32>), Clo([f64; 7]), Circ([f64; 5], bool) }
#[derive(Clone, Copy)]
struct Cs { color: f64, font: f64, width: f64 }   // 色・線種は handle (NaN = 既定)
struct HLine { cs: i64, x: f64, y: f64, gap: f64, ang: f64 }
struct Tile { name: f64, ox: f64, oy: f64, v1: f64, a1: f64, v2: f64, a2: f64, sx: f64, sy: f64, ang: f64, color: f64, occ: f64 }
enum Fo { Predef(f64), Tile(Option<u32>) }
enum Sa { Cs(u32), Fill(f64), Hatch(u32), Other(u32), Sym(f64) }

/// 番号 → 値の表 (JS の Map と同じく、並びは最初に入れた所)
struct Tab<V> { map: FxMap<u32>, ids: Vec<f64>, vals: Vec<V> }
impl<V> Tab<V> {
    fn new() -> Self { Tab { map: FxMap::default(), ids: Vec::new(), vals: Vec::new() } }   // 空の表を作る
    fn set(&mut self, id: f64, v: V) { let k = key(id); match self.map.get(&k) { Some(&i) => self.vals[i as usize] = v, None => { self.map.insert(k, self.vals.len() as u32); self.ids.push(id); self.vals.push(v); } } }   // 番号 id に値 v を入れる (既にあれば値だけ替える)
    fn get(&self, id: f64) -> Option<&V> { self.map.get(&key(id)).map(|&i| &self.vals[i as usize]) }   // 番号 id の値
    fn has(&self, id: f64) -> bool { self.map.contains_key(&key(id)) }   // 番号 id の値があるか
}

struct Tables {
    pts: Vec<Pt>,
    points: Tab<u32>,
    axes: Tab<u32>,
    axis_details: Tab<(u32, f64)>,
    colors: Tab<f64>,
    curve_fonts: Tab<(f64, bool)>,   // handle, 値が空でない
    widths: Tab<f64>,
    font_patterns: Tab<(f64, f64)>,
    invisible: Tab<()>,
    user_fonts: Vec<(f64, u32, Vec<f64>)>,   // CURVE_STYLE_FONT の番号, 番号 (17〜), 線と空きの長さ
    sheet: (f64, f64),
    css: Vec<Cs>,
    curve_styles: Tab<u32>,
    symbol_colours: Tab<f64>,
    fill_colours: Tab<f64>,
    hlines: Vec<HLine>,
    fhs: Vec<Vec<u32>>,
    fill_hatches: Tab<u32>,
    fos: Vec<Fo>,
    tiles: Vec<Tile>,
    fill_other: Tab<u32>,
    tile_occs: Tab<()>,
    style_assign: Tab<Sa>,
    line_geoms: Tab<(u32, f64, f64, f64)>,
    circle_geoms: Tab<(u32, f64, f64)>,
    ells: Vec<Ell>,
    ellipse_geoms: Tab<u32>,
    polyline_geoms: Tab<Vec<u32>>,
    tcs: Tab<Tc>,
    clothoids: Tab<(f64, f64, i32)>,
    comp_segs: Tab<(f64, bool)>,
    comp_curves: Tab<Vec<f64>>,
    sym_targets: Tab<f64>,
    sym_scales: Tab<(f64, f64)>,
    sym_rep_maps: Tab<(f64, f64)>,
    subfig_reps: Tab<Vec<f64>>,
    sym_types: Tab<(u32, f64)>,   // 0 terminator・1 external・2 marker、名前の handle
    planar_extents: Tab<(f64, f64)>,
    text_style_colors: Tab<f64>,
    fill_area_bounds: Tab<Vec<f64>>,
    arrows: Tab<(u32, f64, f64, f64, f64, u32, f64)>,   // 先の点, 向き, 尺度, 種類 (3 = 既定の marker), 名前の handle
    texts: Tab<(u32, f64)>,   // 置き場の点, 角度
}
static mut T: Option<Tables> = None;
fn tb() -> &'static mut Tables { unsafe { (*std::ptr::addr_of_mut!(T)).as_mut().unwrap() } }   // 読み込んだ表の組 (Tables) を返す

impl Tables {
    fn new() -> Self {   // 空の表の組を作る
        Tables {
            pts: Vec::new(), points: Tab::new(), axes: Tab::new(), axis_details: Tab::new(), colors: Tab::new(), curve_fonts: Tab::new(), widths: Tab::new(),
            font_patterns: Tab::new(), invisible: Tab::new(), user_fonts: Vec::new(), sheet: (0.0, 0.0), css: Vec::new(), curve_styles: Tab::new(),
            symbol_colours: Tab::new(), fill_colours: Tab::new(), hlines: Vec::new(), fhs: Vec::new(), fill_hatches: Tab::new(), fos: Vec::new(), tiles: Vec::new(),
            fill_other: Tab::new(), tile_occs: Tab::new(), style_assign: Tab::new(), line_geoms: Tab::new(), circle_geoms: Tab::new(), ells: Vec::new(),
            ellipse_geoms: Tab::new(), polyline_geoms: Tab::new(), tcs: Tab::new(), clothoids: Tab::new(), comp_segs: Tab::new(), comp_curves: Tab::new(),
            sym_targets: Tab::new(), sym_scales: Tab::new(), sym_rep_maps: Tab::new(), subfig_reps: Tab::new(), sym_types: Tab::new(), planar_extents: Tab::new(),
            text_style_colors: Tab::new(), fill_area_bounds: Tab::new(), arrows: Tab::new(), texts: Tab::new(),
        }
    }
    fn pt(&self, id: f64) -> Option<u32> { self.points.get(id).copied() }   // 点の表から番号 id を引く
    fn ax(&self, id: f64) -> Option<u32> { self.axes.get(id).copied() }   // 軸の表から番号 id を引く
    fn ad(&self, id: f64) -> Option<(u32, f64)> { self.axis_details.get(id).copied() }
    /// axisDetails.get(id)?.angleDeg || 0
    fn ang0(&self, id: f64) -> f64 { match self.ad(id) { Some((_, a)) if a != 0.0 && !a.is_nan() => a, _ => 0.0 } }
}

// ---- 指される側が先に来る順に並べ直す (P21Ap202Parser.referencedFirst) ----
/// 引数の中の #数字 (文字の値 '…' の中は除く)
fn refs_of(i: &Inst, out: &mut Vec<f64>) {
    for &p in pars(i) {
        let b = pb(p);
        if tx::find(b, 0, b'#').is_none() { continue; }
        if tx::find(b, 0, b'\'').is_none() { hash_refs(b, out); continue; }
        // /'(?:[^']|'')*'/g を消してから #数字 を拾う
        let mut t: Vec<u8> = Vec::with_capacity(b.len());
        let n = b.len();
        let mut k = 0;
        while k < n {
            if b[k] == b'\'' {
                // 欲張りに読み、閉じが無ければ最後の '' の 1 つ目で閉じる (正規表現の戻り)
                let mut j = k + 1;
                let mut last_pair: Option<usize> = None;
                let mut end: Option<usize> = None;
                while j < n {
                    if b[j] != b'\'' { j += 1; continue; }
                    if j + 1 < n && b[j + 1] == b'\'' { last_pair = Some(j); j += 2; continue; }
                    end = Some(j);
                    break;
                }
                let e = end.or(last_pair);
                if let Some(e) = e { k = e + 1; continue; }
            }
            t.push(b[k]);
            k += 1;
        }
        hash_refs(&t, out);
    }
}
fn hash_refs(p: &[u8], out: &mut Vec<f64>) {   // 文字列 p の中の #数 の参照を拾って out に足す
    let n = p.len();
    let mut i = 0;
    while let Some(h) = tx::find(p, i, b'#') {
        let mut j = h + 1;
        let mut v = 0f64;
        while j < n && p[j].is_ascii_digit() { v = v * 10.0 + (p[j] - b'0') as f64; j += 1; }
        if j > h + 1 { out.push(if j - h - 1 > 15 { std::str::from_utf8(&p[h + 1..j]).unwrap().parse::<f64>().unwrap() } else { v }); }
        i = j;
    }
}
fn referenced_first() {   // 実体が、自分より後ろの番号を指していないか (前方参照) を調べる。番号が昇順なら参照先を見るだけ、そうでなければ並びを確かめる
    let st = s();
    let order = &st.order;
    let mut up = true;
    let mut last = f64::NEG_INFINITY;
    for &ix in order { let id = st.insts[ix as usize].id; if !(id > last) { up = false; break; } last = id; }
    let mut forward = false;
    let mut refs: Vec<f64> = Vec::new();
    if up {
        'a: for &ix in order {
            let i = st.insts[ix as usize];
            refs.clear();
            refs_of(&i, &mut refs);
            for &r in &refs { if r > i.id && st.map.contains_key(&key(r)) { forward = true; break 'a; } }
        }
    } else {
        let mut seen: FxMap<()> = FxMap::default();
        'b: for &ix in order {
            let i = st.insts[ix as usize];
            refs.clear();
            refs_of(&i, &mut refs);
            for &r in &refs { if r != i.id && !seen.contains_key(&key(r)) && st.map.contains_key(&key(r)) { forward = true; break 'b; } }
            seen.insert(key(i.id), ());
        }
    }
    if !forward { return; }
    let mut out: Vec<u32> = Vec::with_capacity(order.len());
    let mut state: FxMap<u8> = FxMap::default();
    let ord = order.clone();
    for &root in &ord {
        let ri = st.insts[root as usize];
        if state.contains_key(&key(ri.id)) { continue; }
        let mut r0 = Vec::new();
        refs_of(&ri, &mut r0);
        let mut stack: Vec<(u32, Vec<f64>, usize)> = vec![(root, r0, 0)];
        state.insert(key(ri.id), 1);
        while let Some(top) = stack.last_mut() {
            if top.2 < top.1.len() {
                let id = top.1[top.2];
                top.2 += 1;
                if let Some(&sl) = st.map.get(&key(id)) {
                    if !state.contains_key(&key(id)) {
                        state.insert(key(id), 1);
                        let nx = st.order[sl as usize];
                        let mut rr = Vec::new();
                        refs_of(&st.insts[nx as usize], &mut rr);
                        stack.push((nx, rr, 0));
                    }
                }
            } else {
                let (ix, _, _) = stack.pop().unwrap();
                state.insert(key(st.insts[ix as usize].id), 2);
                out.push(ix);
            }
        }
    }
    // map.clear() して並べた順に set (同じ番号は 1 つずつなのでそのまま)
    st.map.clear();
    st.order.clear();
    for ix in out {
        let k = key(st.insts[ix as usize].id);
        match st.map.get(&k) { Some(&sl) => st.order[sl as usize] = ix, None => { st.map.insert(k, st.order.len() as u32); st.order.push(ix); } }
    }
}

// ---- 1 回目の読み (_ap202Basics) ----
fn basics() {
    let t = tb();
    let st = s();
    for &ix in &st.order {
        let i = st.insts[ix as usize];
        let ps = pars(&i);
        match kind(&i) {
            K::CartesianPoint => {
                if let Some((x, y)) = cart(ps) { let n = t.pts.len() as u32; t.pts.push(Pt { id: i.id, x, y }); t.points.set(i.id, n); }
            }
            K::Axis2 => {
                if ps.len() >= 2 {
                    if let Some(pt) = t.pt(pref(pb(ps[1]))) {
                        t.axes.set(i.id, pt);
                        let mut angle = 0.0;
                        if ps.len() >= 3 {
                            if let Some(d) = get(pref(pb(ps[2]))) {
                                if kind(&d) == K::Direction { if let Some((x, y)) = cart(pars(&d)) { angle = atan2(y, x) * 180.0 / PI; } }
                            }
                        }
                        t.axis_details.set(i.id, (pt, angle));
                    }
                }
            }
            K::PreColour => { if !ps.is_empty() { t.colors.set(i.id, i.id); } }
            K::ColourRgb => { if ps.len() >= 4 { t.colors.set(i.id, i.id); } }
            K::PreCurveFont => { if !ps.is_empty() { t.curve_fonts.set(i.id, (i.id, !unquote(pb(ps[0])).is_empty())); } }
            K::FontPattern => { if ps.len() >= 2 { t.font_patterns.set(i.id, (pf(pb(ps[0])), pf(pb(ps[1])))); } }
            K::Invisibility => { if !ps.is_empty() { for r in prefs(pb(ps[0])) { t.invisible.set(r, ()); } } }
            K::LengthMeasure => {
                if !ps.is_empty() {
                    let b = pb(ps[0]);
                    let (x, y) = tx::trim(b, 0, b.len());
                    let v = &b[x..y];
                    if let (Some(a), Some(e)) = (v.iter().position(|&c| c == b'('), v.iter().rposition(|&c| c == b')')) {
                        if e > a { t.widths.set(i.id, pf(&v[a + 1..e])); }
                    }
                }
            }
            K::PlanarBox => {
                if ps.len() >= 3 { let (w, h) = (pf(pb(ps[1])), pf(pb(ps[2]))); if w > t.sheet.0 { t.sheet = (w, h); } }
            }
            _ => {}
        }
    }
    // ユーザ定義線種 (CURVE_STYLE_FONT)
    let mut no = 16u32;
    for &ix in &st.order {
        let i = st.insts[ix as usize];
        let ps = pars(&i);
        if kind(&i) != K::CurveStyleFont || ps.len() < 2 { continue; }
        no += 1;
        let mut pitches: Vec<f64> = Vec::new();
        for r in prefs(pb(ps[1])) { match t.font_patterns.get(r) { Some(&(a, b)) => { pitches.push(a); pitches.push(b); } None => pitches.push(f64::NAN) } }
        // SxfConstants.userFontPattern
        let ok = !(pitches.len() < 2 || pitches.len() > 8 || pitches.len() % 2 != 0 || pitches.iter().any(|&v| !(v > 0.0) || !v.is_finite()));
        if ok { t.user_fonts.push((i.id, no, pitches)); t.curve_fonts.set(i.id, (i.id, true)); }
    }
}

/// tileOf
fn tile_of(i: &Inst) -> Option<Tile> {
    let t = tb();
    let g = |r: f64, k: K| get(r).filter(|x| kind(x) == k);
    let dir_deg = |r: f64| -> f64 {
        match g(r, K::Direction) {
            Some(d) if pars(&d).len() >= 2 => {
                let b: Vec<u8> = pb(pars(&d)[1]).iter().copied().filter(|&c| c != b'(' && c != b')').collect();
                let v: Vec<f64> = b.split(|&c| c == b',').map(js_number).collect();
                if v.len() >= 2 && v.iter().all(|x| x.is_finite()) { atan2(v[1], v[0]) * 180.0 / PI } else { 0.0 }
            }
            _ => 0.0,
        }
    };
    let vec = |r: f64| -> Option<(f64, f64)> { let v = g(r, K::Vector)?; let p = pars(&v); if p.len() >= 3 { Some((pf(pb(p[2])), dir_deg(pref(pb(p[1]))))) } else { None } };
    let ps = pars(i);
    if ps.len() < 3 { return None; }
    let rep = g(pref(pb(ps[1])), K::TwoDirRepeat);
    let (v1, v2) = match rep { Some(r) if pars(&r).len() >= 3 => (vec(pref(pb(pars(&r)[1]))), vec(pref(pb(pars(&r)[2])))), _ => (None, None) };
    let sw = prefs(pb(ps[2])).into_iter().filter_map(|r| g(r, K::TileSymbol)).next();
    let occ = match sw { Some(w) if pars(&w).len() >= 2 => pref(pb(pars(&w)[1])), _ => -1.0 };
    let si = get(occ);
    let (v1, v2) = (v1?, v2?);
    let si = si?;
    let sn = &tx::names()[si.name as usize];
    if !sn.windows(11).any(|w| w == b"STYLED_ITEM") || pars(&si).len() < 2 { return None; }
    let sp = pars(&si);
    let ds = g(pref(pb(sp[sp.len() - 1])), K::DefinedSymbol);
    let (ext, tg) = match ds { Some(d) if pars(&d).len() >= 3 => (g(pref(pb(pars(&d)[1])), K::ExtSymbol), g(pref(pb(pars(&d)[2])), K::SymbolTarget)), _ => (None, None) };
    let ext = ext?;
    let tg = tg?;
    let tp = pars(&tg);
    if tp.len() < 4 { return None; }
    let axis_ref = pref(pb(tp[1]));
    let at = t.ax(axis_ref).or_else(|| t.pt(axis_ref))?;
    let mut color = f64::NAN;
    for pr in prefs(pb(sp[sp.len() - 2])) {
        if let Some(psa) = g(pr, K::Psa) {
            let pp = pars(&psa);
            if pp.is_empty() { fail(); continue; }   // JS は parseRefList(undefined) で例外
            for sr in prefs(pb(pp[0])) {
                let ss = g(sr, K::SymbolStyle);
                let sc = match ss { Some(x) if pars(&x).len() >= 2 => g(pref(pb(pars(&x)[1])), K::SymbolColour), _ => None };
                if let Some(sc) = sc {
                    if pars(&sc).is_empty() { fail(); continue; }
                    if let Some(&c) = t.colors.get(pref(pb(pars(&sc)[0]))) { color = c; }
                }
            }
        }
    }
    let p = t.pts[at as usize];
    Some(Tile { name: ext.id, ox: p.x, oy: p.y, v1: v1.0, a1: v1.1, v2: v2.0, a2: v2.1, sx: pf(pb(tp[2])), sy: pf(pb(tp[3])), ang: t.ang0(axis_ref), color, occ })
}

/// ellipseArc
fn ellipse_arc(t: &mut Tables, c: u32, deg: f64, a: f64, b: f64, sa: f64, ea: f64, rev: bool) -> Option<u32> {
    if !(a > 0.0 && b > 0.0) || !sa.is_finite() || !ea.is_finite() { return None; }
    let r = deg * PI / 180.0;
    let (ux, uy) = (cos(r), sin(r));
    let swap = b > a;
    let shift = if swap { -PI / 2.0 } else { 0.0 };
    let major = if swap { b } else { a };
    let p = t.pts[c as usize];
    let e = Ell { c, deg, a, b, rev, cx: p.x, cy: p.y, mx: if swap { -uy * major } else { ux * major }, my: if swap { ux * major } else { uy * major },
        ratio: if swap { a / b } else { b / a }, sp: sa + shift, ep: ea + shift };
    t.ells.push(e);
    Some(t.ells.len() as u32 - 1)
}

// ---- 2 回目の読み (_ap202StylesAndCurves) ----
fn styles_and_curves() {
    let t = tb();
    let st = s();
    for &ix in &st.order {
        let i = st.insts[ix as usize];
        let ps = pars(&i);
        let p = |k: usize| pb(ps[k]);
        match kind(&i) {
            K::SymbolColour if !ps.is_empty() => { if let Some(&c) = t.colors.get(pref(p(0))) { t.symbol_colours.set(i.id, c); } }
            K::SymbolStyle if ps.len() >= 2 => {
                let r = pref(p(1));
                if let Some(&c) = t.symbol_colours.get(r).or_else(|| t.colors.get(r)) { t.symbol_colours.set(i.id, c); }
            }
            K::CurveStyle if ps.len() >= 4 => {
                let color = t.colors.get(pref(p(3))).copied().unwrap_or(f64::NAN);
                let font = match t.curve_fonts.get(pref(p(1))) { Some(&(h, true)) => h, _ => f64::NAN };
                let w = t.widths.get(pref(p(2))).copied().unwrap_or(0.0);
                let width = if w == 0.0 || w.is_nan() { 0.25 } else { w };
                t.css.push(Cs { color, font, width });
                t.curve_styles.set(i.id, t.css.len() as u32 - 1);
            }
            K::FillColour if ps.len() >= 2 => { if let Some(&c) = t.colors.get(pref(p(1))) { t.fill_colours.set(i.id, c); } }
            K::FillHatching if ps.len() >= 6 => {
                let cs = t.curve_styles.get(pref(p(1))).copied();
                let rf = get(pref(p(2)));
                let vec = match rf { Some(r) if pars(&r).len() >= 2 => get(pref(pb(pars(&r)[1]))), _ => None };
                let gap = match vec { Some(v) if kind(&v) == K::Vector && pars(&v).len() >= 3 => pf(pb(pars(&v)[2])).abs(), _ => f64::NAN };
                let at = t.pt(pref(p(3)));
                let ang = pf(p(5)) * 180.0 / PI;
                if gap > 0.0 && ang.is_finite() {
                    if let Some(at) = at {
                        let q = t.pts[at as usize];
                        t.hlines.push(HLine { cs: cs.map(|c| c as i64).unwrap_or(-1), x: q.x, y: q.y, gap, ang });
                        t.fhs.push(vec![t.hlines.len() as u32 - 1]);
                        t.fill_hatches.set(i.id, t.fhs.len() as u32 - 1);
                    }
                }
            }
            K::ExtHatch if !ps.is_empty() => {
                if icontains(p(0), b"area_control") { t.fhs.push(Vec::new()); t.fill_hatches.set(i.id, t.fhs.len() as u32 - 1); }
                else { t.fos.push(Fo::Predef(i.id)); t.fill_other.set(i.id, t.fos.len() as u32 - 1); }
            }
            K::FillTiles => {
                let tile = tile_of(&i);
                let ti = tile.map(|x| { t.tiles.push(x); t.tiles.len() as u32 - 1 });
                if let Some(k) = ti { t.tile_occs.set(t.tiles[k as usize].occ, ()); }
                t.fos.push(Fo::Tile(ti));
                t.fill_other.set(i.id, t.fos.len() as u32 - 1);
            }
            K::FillStyle if ps.len() >= 2 => {
                let refs = prefs(p(1));
                for &r in &refs { if let Some(&c) = t.fill_colours.get(r) { t.fill_colours.set(i.id, c); break; } }
                let hs: Vec<f64> = refs.iter().copied().filter(|&r| t.fill_hatches.has(r)).collect();
                if !hs.is_empty() && !t.fill_colours.has(i.id) {
                    let mut all: Vec<u32> = Vec::new();
                    for r in hs { let k = *t.fill_hatches.get(r).unwrap(); all.extend_from_slice(&t.fhs[k as usize]); }
                    t.fhs.push(all);
                    t.fill_hatches.set(i.id, t.fhs.len() as u32 - 1);
                } else if !t.fill_colours.has(i.id) {
                    if let Some(&o) = refs.iter().find(|&&r| t.fill_other.has(r)) { let k = *t.fill_other.get(o).unwrap(); t.fill_other.set(i.id, k); }
                }
            }
            K::Psa if !ps.is_empty() => {
                for r in prefs(p(0)) {
                    if let Some(&c) = t.curve_styles.get(r) { t.style_assign.set(i.id, Sa::Cs(c)); break; }
                    if let Some(&c) = t.fill_colours.get(r) { t.style_assign.set(i.id, Sa::Fill(c)); break; }
                    if let Some(&h) = t.fill_hatches.get(r) { t.style_assign.set(i.id, Sa::Hatch(h)); break; }
                    if let Some(&o) = t.fill_other.get(r) { t.style_assign.set(i.id, Sa::Other(o)); break; }
                    if let Some(&c) = t.symbol_colours.get(r) { t.style_assign.set(i.id, Sa::Sym(c)); break; }
                }
            }
            K::Line if ps.len() >= 3 => {
                let start = t.pt(pref(p(1)));
                let v = get(pref(p(2)));
                if let (Some(start), Some(v)) = (start, v) {
                    let vp = pars(&v);
                    if kind(&v) == K::Vector && vp.len() >= 3 {
                        let d = get(pref(pb(vp[1])));
                        let mag = pf(pb(vp[2]));
                        if let Some(d) = d {
                            if kind(&d) == K::Direction {
                                if let Some((x, y)) = cart(pars(&d)) {
                                    let len = (x * x + y * y).sqrt();
                                    if len > 0.0 { t.line_geoms.set(i.id, (start, x / len, y / len, mag)); }
                                }
                            }
                        }
                    }
                }
            }
            K::Circle if ps.len() >= 3 => {
                let ar = pref(p(1));
                if let Some(c) = t.ax(ar) { t.circle_geoms.set(i.id, (c, pf(p(2)), t.ang0(ar))); }
            }
            K::Ellipse if ps.len() >= 4 => {
                let ar = pref(p(1));
                if let Some(c) = t.ax(ar) {
                    let deg = t.ang0(ar);
                    if let Some(e) = ellipse_arc(t, c, deg, pf(p(2)), pf(p(3)), 0.0, 2.0 * PI, false) { t.ellipse_geoms.set(i.id, e); t.tcs.set(i.id, Tc::Ell(e)); }
                }
            }
            K::Polyline if ps.len() >= 2 => {
                let v: Vec<u32> = prefs(p(1)).into_iter().filter_map(|r| t.pt(r)).collect();
                if v.len() >= 2 { t.polyline_geoms.set(i.id, v); }
            }
            K::Bezier if ps.len() >= 3 => {
                let v: Vec<u32> = prefs(p(2)).into_iter().filter_map(|r| t.pt(r)).collect();
                if v.len() >= 2 { t.tcs.set(i.id, Tc::Spl(v)); }
            }
            K::Clothoid if ps.len() >= 3 => {
                let nm = unquote(p(0));
                let nm = trim16(&nm);
                let dir = if nm == [49] { 1 } else if nm == [48] { 0 } else { -1 };
                t.clothoids.set(i.id, (pref(p(1)), pf(p(2)), dir));
            }
            K::CompSeg if ps.len() >= 3 => { t.comp_segs.set(i.id, (pref(p(2)), !upper_is(p(1), b".F."))); }
            K::CompCurve if ps.len() >= 2 => { t.comp_curves.set(i.id, prefs(p(1))); }
            K::SymbolTarget if ps.len() >= 4 => { t.sym_targets.set(i.id, pref(p(1))); t.sym_scales.set(i.id, (pf(p(2)), pf(p(3)))); }
            K::SymbolRepMap if ps.len() >= 2 => { t.sym_rep_maps.set(i.id, (pref(p(0)), pref(p(1)))); }
            K::Subfig if ps.len() >= 2 => { t.subfig_reps.set(i.id, prefs(p(1))); }
            K::PreTerminator if !ps.is_empty() => { t.sym_types.set(i.id, (0, i.id)); }
            K::ExtSymbol if !ps.is_empty() => { t.sym_types.set(i.id, (1, i.id)); }
            K::PreMarker if !ps.is_empty() => { t.sym_types.set(i.id, (2, i.id)); }
            K::PlanarExtent if ps.len() >= 3 => { t.planar_extents.set(i.id, (pf(p(1)), pf(p(2)))); }
            K::TextStyleFont if !ps.is_empty() => { if let Some(&c) = t.colors.get(pref(p(0))) { t.text_style_colors.set(i.id, c); } }
            K::AnnFillArea if !ps.is_empty() => {
                let r = prefs(p(if ps.len() > 1 { 1 } else { 0 }));
                if !r.is_empty() { t.fill_area_bounds.set(i.id, r); }
            }
            _ => {}
        }
    }
}

// ---- 3 回目の読み (_ap202Placed) ----
fn placed() {
    let t = tb();
    let st = s();
    for &ix in &st.order {
        let i = st.insts[ix as usize];
        let ps = pars(&i);
        let p = |k: usize| pb(ps[k]);
        match kind(&i) {
            K::TrimmedCurve if ps.len() >= 6 => {
                let basis = pref(p(1));
                let master = p(5);
                if let Some(&(st0, dx, dy, len)) = t.line_geoms.get(basis) {
                    if master.windows(9).any(|w| w == b"CARTESIAN") {
                        let s0 = t.pt(trim_ref(p(2))).map(PtRef::Shared).unwrap_or(PtRef::Shared(st0));
                        let sp = t.pts[st0 as usize];
                        let e0 = t.pt(trim_ref(p(3))).map(PtRef::Shared).unwrap_or(PtRef::New(sp.x + dx * len, sp.y + dy * len));
                        t.tcs.set(i.id, Tc::Seg(s0, e0));
                    } else {
                        let mut p1 = param_value(p(2));
                        let mut p2 = param_value(p(3));
                        if p1.is_nan() { p1 = 0.0; }
                        if p2.is_nan() { p2 = len; }
                        let sp = t.pts[st0 as usize];
                        t.tcs.set(i.id, Tc::Seg(PtRef::New(sp.x + dx * p1, sp.y + dy * p1), PtRef::New(sp.x + dx * p2, sp.y + dy * p2)));
                    }
                } else if let Some(&e) = t.ellipse_geoms.get(basis) {
                    let at = |k: usize| -> f64 {
                        let v = param_value(pb(ps[k]));
                        if !v.is_nan() { return v; }
                        match t.pt(trim_ref(pb(ps[k]))) {
                            Some(q) => {
                                let eg = &t.ells[e as usize];
                                let c = t.pts[eg.c as usize];
                                let q = t.pts[q as usize];
                                let r = eg.deg * PI / 180.0;
                                let (dx, dy) = (q.x - c.x, q.y - c.y);
                                atan2((-sin(r) * dx + cos(r) * dy) / eg.b, (cos(r) * dx + sin(r) * dy) / eg.a)
                            }
                            None => f64::NAN,
                        }
                    };
                    let sa = at(2);
                    let ea = at(3);
                    let rev = if ps.len() > 4 { trim_is(p(4), b".F.") } else { false };
                    if !sa.is_nan() && !ea.is_nan() {
                        let (c, deg, a, b) = { let eg = &t.ells[e as usize]; (eg.c, eg.deg, eg.a, eg.b) };
                        if let Some(arc) = ellipse_arc(t, c, deg, a, b, if rev { ea } else { sa }, if rev { sa } else { ea }, rev) { t.tcs.set(i.id, Tc::Ell(arc)); }
                    }
                } else if let Some(&(axis, a_, cdir)) = t.clothoids.get(basis) {
                    let at = t.ax(axis).or_else(|| t.pt(axis));
                    let nm = two_nums(&unquote(p(0)));
                    let l0 = match nm { Some((x, _)) => x, None => param_value(p(2)) };
                    let l1 = match nm { Some((_, y)) => y, None => param_value(p(3)) };
                    let dir = if cdir >= 0 { cdir } else if ps.len() > 4 && trim_is(p(4), b".F.") { 1 } else { 0 };
                    if let Some(at) = at {
                        if l0.is_finite() && l1.is_finite() {
                            let q = t.pts[at as usize];
                            t.tcs.set(i.id, Tc::Clo([q.x, q.y, a_, dir as f64, t.ang0(axis), l0, l1]));
                        }
                    }
                } else if let Some(&(c, r, adeg)) = t.circle_geoms.get(basis) {
                    let sa = param_value(p(2));
                    let ea = param_value(p(3));
                    let f = if ps.len() > 4 { trim_is(p(4), b".F.") } else { false };
                    if !sa.is_nan() && !ea.is_nan() {
                        let rot = if adeg.is_finite() { adeg } else { 0.0 };
                        let mut s0 = sa * 180.0 / PI + rot;
                        let mut e0 = ea * 180.0 / PI + rot;
                        if f { std::mem::swap(&mut s0, &mut e0); }
                        let q = t.pts[c as usize];
                        t.tcs.set(i.id, Tc::Circ([q.x, q.y, r, s0, e0], f));
                    }
                }
            }
            K::DefinedSymbol if ps.len() >= 3 => {
                let sym = pref(p(1));
                let tgt = pref(p(2));
                if let (Some(&ar), Some(&(sx, sy))) = (t.sym_targets.get(tgt), t.sym_scales.get(tgt)) {
                    let tip = t.ax(ar).or_else(|| t.pt(ar));
                    let ap = t.ad(ar);
                    if let Some(tip) = tip {
                        let angle = match ap { Some((_, a)) => a * PI / 180.0, None => 0.0 };
                        let (kd, nm) = match t.sym_types.get(sym) { Some(&(k, h)) => (k, h), None => (3, f64::NAN) };
                        t.arrows.set(i.id, (tip, cos(angle), sin(angle), sx, sy, kd, nm));
                    }
                }
            }
            K::TextLiteral if ps.len() >= 3 => {
                let txt = !unquote(p(1)).is_empty();
                let pr = pref(p(2));
                let at = t.pt(pr).or_else(|| t.ax(pr));
                let rot = match t.ad(pr) { Some((_, a)) => a, None => 0.0 };
                if let Some(at) = at { if txt { t.texts.set(i.id, (at, rot)); } }
            }
            _ => {}
        }
    }
}

// ---- JS に渡す ----
static mut OUTF: Vec<f64> = Vec::new();
fn of() -> &'static mut Vec<f64> { unsafe { &mut *std::ptr::addr_of_mut!(OUTF) } }   // 出力の数の並び (OUTF) を返す
fn put_pt(r: PtRef) { match r { PtRef::Shared(k) => of().extend_from_slice(&[0.0, k as f64, 0.0]), PtRef::New(x, y) => of().extend_from_slice(&[1.0, x, y]) } }   // 点の参照を出力に足す (共有は [0,番号,0]、新しい点は [1,x,y])
fn put_list(v: &[f64]) { of().push(v.len() as f64); of().extend_from_slice(v); }   // 数の並びを個数つきで出力に足す

/// 蓄えたインスタンスを並べ直して表を作る。0 = できた、1 = 読みきれない (JS が前の道で読む)
#[no_mangle]
pub extern "C" fn sxf_ap202_finish() -> u32 {
    if s().failed { return 1; }
    {
        let st = s();
        st.kinds = tx::names().iter().map(|n| kind_of(n)).collect();
    }
    referenced_first();
    unsafe { *std::ptr::addr_of_mut!(T) = Some(Tables::new()); }
    basics();
    styles_and_curves();
    placed();
    if s().failed { return 1; }
    // 表を f64 の並びにする (並べ方は src/cad-engine/sxf-p21.ts の _ap202FromKernels)
    let t = tb();
    let o = of();
    o.clear();
    o.push(t.sheet.0);
    o.push(t.sheet.1);
    o.push(t.pts.len() as f64);
    for p in &t.pts { o.extend_from_slice(&[p.id, p.x, p.y]); }
    o.push(t.user_fonts.len() as f64);
    for (id, no, pit) in &t.user_fonts { o.push(*id); o.push(*no as f64); put_list(pit); }
    let o = of();
    o.push(t.css.len() as f64);
    for c in &t.css { o.extend_from_slice(&[c.color, c.font, c.width]); }
    o.push(t.curve_styles.ids.len() as f64);
    for (k, id) in t.curve_styles.ids.iter().enumerate() { o.extend_from_slice(&[*id, t.curve_styles.vals[k] as f64]); }
    o.push(t.hlines.len() as f64);
    for h in &t.hlines { o.extend_from_slice(&[h.cs as f64, h.x, h.y, h.gap, h.ang]); }
    o.push(t.fhs.len() as f64);
    for f in &t.fhs { o.push(f.len() as f64); for &x in f { o.push(x as f64); } }
    o.push(t.tiles.len() as f64);
    for x in &t.tiles { o.extend_from_slice(&[x.name, x.ox, x.oy, x.v1, x.a1, x.v2, x.a2, x.sx, x.sy, x.ang, x.color, x.occ]); }
    o.push(t.fos.len() as f64);
    for f in &t.fos { match *f { Fo::Predef(h) => o.extend_from_slice(&[0.0, h]), Fo::Tile(k) => o.extend_from_slice(&[1.0, k.map(|x| x as f64).unwrap_or(-1.0)]) } }
    o.push(t.tile_occs.ids.len() as f64);
    o.extend_from_slice(&t.tile_occs.ids);
    o.push(t.style_assign.ids.len() as f64);
    for (k, id) in t.style_assign.ids.iter().enumerate() {
        o.push(*id);
        match t.style_assign.vals[k] { Sa::Cs(c) => o.extend_from_slice(&[0.0, c as f64]), Sa::Fill(h) => o.extend_from_slice(&[1.0, h]), Sa::Hatch(h) => o.extend_from_slice(&[2.0, h as f64]),
            Sa::Other(f) => o.extend_from_slice(&[3.0, f as f64]), Sa::Sym(h) => o.extend_from_slice(&[4.0, h]) }
    }
    o.push(t.circle_geoms.ids.len() as f64);
    for (k, id) in t.circle_geoms.ids.iter().enumerate() { let (c, r, a) = t.circle_geoms.vals[k]; o.extend_from_slice(&[*id, c as f64, r, a]); }
    o.push(t.polyline_geoms.ids.len() as f64);
    for (k, id) in t.polyline_geoms.ids.iter().enumerate() { o.push(*id); let v = &t.polyline_geoms.vals[k]; o.push(v.len() as f64); for &x in v { o.push(x as f64); } }
    o.push(t.ells.len() as f64);
    for e in &t.ells { o.extend_from_slice(&[e.c as f64, e.deg, e.a, e.b, e.rev as u32 as f64, e.cx, e.cy, e.mx, e.my, e.ratio, e.sp, e.ep]); }
    o.push(t.tcs.ids.len() as f64);
    for k in 0..t.tcs.ids.len() {
        of().push(t.tcs.ids[k]);
        match &t.tcs.vals[k] {
            Tc::Seg(a, b) => { of().push(0.0); put_pt(*a); put_pt(*b); }
            Tc::Ell(e) => of().extend_from_slice(&[1.0, *e as f64]),
            Tc::Spl(v) => { of().push(2.0); of().push(v.len() as f64); for &x in v { of().push(x as f64); } }
            Tc::Clo(c) => { of().push(3.0); of().extend_from_slice(c); }
            Tc::Circ(c, r) => { of().push(4.0); of().extend_from_slice(c); of().push(*r as u32 as f64); }
        }
    }
    let o = of();
    o.push(t.comp_segs.ids.len() as f64);
    for (k, id) in t.comp_segs.ids.iter().enumerate() { let (r, sm) = t.comp_segs.vals[k]; o.extend_from_slice(&[*id, r, sm as u32 as f64]); }
    o.push(t.comp_curves.ids.len() as f64);
    for k in 0..t.comp_curves.ids.len() { of().push(t.comp_curves.ids[k]); put_list(&t.comp_curves.vals[k]); }
    let o = of();
    o.push(t.sym_targets.ids.len() as f64);
    for (k, id) in t.sym_targets.ids.iter().enumerate() { o.extend_from_slice(&[*id, t.sym_targets.vals[k]]); }
    o.push(t.sym_scales.ids.len() as f64);
    for (k, id) in t.sym_scales.ids.iter().enumerate() { let (a, b) = t.sym_scales.vals[k]; o.extend_from_slice(&[*id, a, b]); }
    o.push(t.sym_rep_maps.ids.len() as f64);
    for (k, id) in t.sym_rep_maps.ids.iter().enumerate() { let (a, b) = t.sym_rep_maps.vals[k]; o.extend_from_slice(&[*id, a, b]); }
    o.push(t.subfig_reps.ids.len() as f64);
    for k in 0..t.subfig_reps.ids.len() { of().push(t.subfig_reps.ids[k]); put_list(&t.subfig_reps.vals[k]); }
    let o = of();
    o.push(t.planar_extents.ids.len() as f64);
    for (k, id) in t.planar_extents.ids.iter().enumerate() { let (a, b) = t.planar_extents.vals[k]; o.extend_from_slice(&[*id, a, b]); }
    o.push(t.text_style_colors.ids.len() as f64);
    for (k, id) in t.text_style_colors.ids.iter().enumerate() { o.extend_from_slice(&[*id, t.text_style_colors.vals[k]]); }
    o.push(t.fill_area_bounds.ids.len() as f64);
    for k in 0..t.fill_area_bounds.ids.len() { of().push(t.fill_area_bounds.ids[k]); put_list(&t.fill_area_bounds.vals[k]); }
    let o = of();
    o.push(t.invisible.ids.len() as f64);
    o.extend_from_slice(&t.invisible.ids);
    o.push(t.arrows.ids.len() as f64);
    for (k, id) in t.arrows.ids.iter().enumerate() { let (tip, dx, dy, sx, sy, kd, nm) = t.arrows.vals[k]; o.extend_from_slice(&[*id, tip as f64, dx, dy, sx, sy, kd as f64, nm]); }
    o.push(t.texts.ids.len() as f64);
    for (k, id) in t.texts.ids.iter().enumerate() { let (at, rot) = t.texts.vals[k]; o.extend_from_slice(&[*id, at as f64, rot]); }
    0
}
#[no_mangle]
pub extern "C" fn sxf_tab_ptr() -> *const f64 { of().as_ptr() }   // 出力の数の並びの先頭の位置
#[no_mangle]
pub extern "C" fn sxf_tab_len() -> usize { of().len() }   // 出力の数の並びの長さ

// ---- JS の rawInstances ----
static mut REC: Vec<u32> = Vec::new();
fn rec() -> &'static mut Vec<u32> { unsafe { &mut *std::ptr::addr_of_mut!(REC) } }   // インスタンスの記録の並び (REC) を返す
fn put_inst(ix: u32) {   // インスタンス ix を記録 (番号 2 語・名前・引数の数・各引数の範囲) に書き出す
    let st = s();
    let i = st.insts[ix as usize];
    let r = rec();
    let w = i.id.to_bits();
    r.extend_from_slice(&[w as u32, (w >> 32) as u32, i.name, i.np]);
    for &p in pars(&i) {
        let ub = p.ua + tx::units(pb(p));
        r.extend_from_slice(&[p.ua | (p.a & 0x8000_0000), ub]);
    }
}
/// JS が回す種類のインスタンス (並べ直した後の順) を記録にする: [番号の f64 × 2, 名前の番号, 引数の数, (始め, 終わり)…]。始めの bit31 = OWN の文字
#[no_mangle]
pub extern "C" fn sxf_kept() -> usize {
    rec().clear();
    let st = s();
    let names = tx::names();
    for &ix in &st.order { if js_keeps(&names[st.insts[ix as usize].name as usize]) { put_inst(ix); } }
    rec().len()
}
/// 番号のインスタンス (rawInstances.get) を記録にする。無ければ 0
#[no_mangle]
pub extern "C" fn sxf_inst_get(id: f64) -> usize {
    rec().clear();
    let st = s();
    match st.map.get(&key(id)) { Some(&sl) => { put_inst(st.order[sl as usize]); rec().len() } None => 0 }
}
#[no_mangle]
pub extern "C" fn sxf_rec_ptr() -> *const u32 { rec().as_ptr() }
/// OWN の文字 (UTF-8)
#[no_mangle]
pub extern "C" fn sxf_own_ptr() -> *const u8 { s().own.as_ptr() }
#[no_mangle]
pub extern "C" fn sxf_own_len() -> usize { s().own.len() }
/// points.get(番号) の点の表の位置 (無ければ -1)
#[no_mangle]
pub extern "C" fn sxf_point_of(id: f64) -> i32 { tb().points.get(id).map(|&k| k as i32).unwrap_or(-1) }
/// axisDetails.get(番号): 点の表の位置 (無ければ -1) と角度 (sxf_axis_angle)
static mut AXA: f64 = 0.0;
#[no_mangle]
pub extern "C" fn sxf_axis_of(id: f64) -> i32 { match tb().ad(id) { Some((k, a)) => { unsafe { AXA = a; } k as i32 } None => -1 } }   // 軸の詳細 id の軸の番号を返す (無ければ -1、角度は sxf_axis_angle で取る)
#[no_mangle]
pub extern "C" fn sxf_axis_angle() -> f64 { unsafe { AXA } }   // 直前の sxf_axis_of の角度
