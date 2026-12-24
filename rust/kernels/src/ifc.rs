// 【追加 0.9441】IFC (STEP の文字) の流し読みと、行の引数 (属性の値) の読み。0.8521 までは TypeScript (formats/ifc/ifc-read.ts の
// IfcScanner.feed・stmt と parseIfcArgs) で、中身をそのまま写した (文の切り方・番号・種類名・数え方・残す行・値の読み方は前と 1 つも違わない。
// 試験 wasm-kernels-9441 で、凍結した前の TypeScript tests/unit/ref/ifc-read-ts.ts と突き合わせる)。前の TypeScript は残していない (直すのはここだけ)。
//
// 受け渡し: JS は UTF-8 のバイトを ifc_buf に置いて ifc_feed を呼ぶ (UTF-8 のファイルはそのまま、ほかの符号は JS が TextDecoder で文字にしてから
//   UTF-8 にする)。UTF-8 の BOM は TextDecoder と同じく先頭の 1 つだけ外す (ifc_begin の bom)。番号の前後の空白 (parseInt)・種類名の trim() は
//   JS と同じ空白 (U+3000・NBSP・BOM なども。sxf_text の space_len)、種類名の大文字は Unicode の大文字 (toUpperCase と同じ。ß → SS など)。
//   正しくない UTF-8 は TextDecoder と同じく U+FFFD に直して見る。
//
// 記録 (OUT、u32): 番号は印の bit8 が立てば次の 1 語 (0 以上 2^31 未満の整数)、でなければ次の 2 語が f64 の下と上。
//   1 = 残す行 [1|印, 番号, 種類, a, b]。印の bit9 が立てば a・b は KEEP2 の位置 (1 つずつ文字に直す)、でなければ KEEP の位置 (ASCII だけ)。
//     印の bit11 が立てば (閉じ括弧の無い文で ASCII でない字がある)、KEEP2 の a・b は文の終わりまでで、JS が文字にしてから最後の 1 単位を落とす。
//     印の bit10 が立てば、種類が IFCREL で始まる行で、引数を読んだもの (parseIfcArgs と同じ値) が TAPE の [c, d) にある ([… a, b, c, d])。
//   2 = 形状の番号 (IfcProductDefinitionShape) [2|印, 番号]
//   3 = 新しい種類名 [3, a, b] (KEEP2 の位置)。種類の番号は出た順に 0 から
//   4 = 頭の文 (FILE_ で始まる。番号の無い文) [4, a, b] (KEEP2 の位置)
//   5 = 持てる行の数を超えた (over)。ifc_full の後の残す行の代わり [5]
// 種類ごとの数 (前の counts と同じ並び) は ifc_counts で CNT に [種類 (「ほかの種類」は 0xFFFFFFFF), 数の f64 の下, 上] を並べる。
// 値の並び (TAPE) は args_tape の説明。ifc_args は JS の文字 1 つ (UTF-8) の引数を読む (選んだ物の属性・STEP の行・頭の文)。
use std::collections::HashMap;
use std::hash::{BuildHasherDefault, Hasher};
use std::vec::Vec;

/// 種類名の表の鍵の散らし方 (FxHash と同じ掛け算。文ごとに引くので SipHash より軽いもの。鍵は ASCII の短い名前)
#[derive(Default)]
struct Fx(u64);
impl Hasher for Fx {
    #[inline]
    fn write(&mut self, b: &[u8]) {   // バイト列を 8 バイトずつ混ぜて値にする (FxHash 風)
        let mut h = self.0;
        let mut c = b.chunks_exact(8);
        for w in &mut c { h = (h.rotate_left(5) ^ u64::from_le_bytes(w.try_into().unwrap())).wrapping_mul(0x51_7c_c1_b7_27_22_0a_95); }
        for &x in c.remainder() { h = (h.rotate_left(5) ^ x as u64).wrapping_mul(0x51_7c_c1_b7_27_22_0a_95); }
        self.0 = h;
    }
    #[inline]
    fn write_usize(&mut self, n: usize) { self.0 = (self.0.rotate_left(5) ^ n as u64).wrapping_mul(0x51_7c_c1_b7_27_22_0a_95); }   // 整数を混ぜて値にする (FxHash 風)
    #[inline]
    fn finish(&self) -> u64 { self.0 }   // 混ぜた値を返す
}
type FxMap<V> = HashMap<Vec<u8>, V, BuildHasherDefault<Fx>>;   // ハッシュの速い表 (HashMap)

static mut IN: Vec<u8> = Vec::new();
static mut OUT: Vec<u32> = Vec::new();
static mut KEEP: Vec<u8> = Vec::new();
static mut KEEP2: Vec<u8> = Vec::new();
static mut CNT: Vec<u32> = Vec::new();
static mut TAPE: Vec<u32> = Vec::new();   // 【追加 0.9441】関係の行の引数を読んだもの
static mut ST: Option<State> = None;

const OTHER: u32 = u32::MAX;

struct State {   // IFC の文字を少しずつ読む作業の状態 (持ち越したバイト・文字や注釈の中か・種類の数の上限など)
    carry: Vec<u8>,
    prev: u8,
    in_str: bool,
    in_note: bool,
    bom: bool,          // UTF-8 の BOM をまだ見ていない (先頭の 3 バイトを pre に貯める)
    pre: Vec<u8>,
    full: bool,         // 持てる行の数に達した (JS が ifc_full で知らせる)
    total: f64,
    type_limit: usize,
    word_of: FxMap<u32>,   // 文に書かれたままの種類名 → 種類の番号 (TS の typeOf と同じく数に上限。速さのためだけ)
    name_of: FxMap<u32>,   // 大文字にした種類名 → 種類の番号
    flags: Vec<u8>,                   // 種類ごとの印 (1 = 捨てる行、2 = IfcProductDefinitionShape)
    slot: Vec<u32>,                   // 種類 → counts の並びの位置 + 1 (0 = まだ無い)
    order: Vec<u32>,                  // counts の並び (種類か OTHER)
    count: Vec<f64>,
    other_slot: u32,                  // 「ほかの種類」の位置 + 1
}

#[inline]
fn st() -> &'static mut State { unsafe { (*std::ptr::addr_of_mut!(ST)).as_mut().unwrap() } }   // IFC の読み取り状態 (State) を返す
#[inline]
fn out() -> &'static mut Vec<u32> { unsafe { &mut *std::ptr::addr_of_mut!(OUT) } }   // JS へ返す数の列 (OUT) を返す
#[inline]
fn keep() -> &'static mut Vec<u8> { unsafe { &mut *std::ptr::addr_of_mut!(KEEP) } }   // JS へ渡す文字の置き場その 1 (KEEP) を返す
#[inline]
fn keep2() -> &'static mut Vec<u8> { unsafe { &mut *std::ptr::addr_of_mut!(KEEP2) } }   // JS へ渡す文字の置き場その 2 (KEEP2) を返す
#[inline]
fn tape() -> &'static mut Vec<u32> { unsafe { &mut *std::ptr::addr_of_mut!(TAPE) } }   // 字句の記録 (TAPE) を返す

// 形状と見た目の行。数えるだけで持たない (ifc-read.ts の DROP と同じ)
const DROP: &str = "IFCCARTESIANPOINT IFCDIRECTION IFCVECTOR IFCAXIS1PLACEMENT IFCAXIS2PLACEMENT2D IFCAXIS2PLACEMENT3D IFCLOCALPLACEMENT IFCGRIDPLACEMENT \
IFCPOLYLOOP IFCFACE IFCFACEBOUND IFCFACEOUTERBOUND IFCCONNECTEDFACESET IFCCLOSEDSHELL IFCOPENSHELL IFCFACETEDBREP IFCFACEBASEDSURFACEMODEL IFCSHELLBASEDSURFACEMODEL \
IFCADVANCEDFACE IFCADVANCEDBREP IFCORIENTEDEDGE IFCEDGECURVE IFCEDGELOOP IFCVERTEXPOINT \
IFCPOLYLINE IFCLINE IFCCIRCLE IFCELLIPSE IFCTRIMMEDCURVE IFCCOMPOSITECURVE IFCCOMPOSITECURVESEGMENT IFCINDEXEDPOLYCURVE IFCBSPLINECURVEWITHKNOTS IFCBSPLINESURFACEWITHKNOTS \
IFCCARTESIANPOINTLIST2D IFCCARTESIANPOINTLIST3D IFCTRIANGULATEDFACESET IFCPOLYGONALFACESET IFCINDEXEDPOLYGONALFACE IFCINDEXEDPOLYGONALFACEWITHVOIDS \
IFCEXTRUDEDAREASOLID IFCREVOLVEDAREASOLID IFCSWEPTDISKSOLID IFCFIXEDREFERENCESWEPTAREASOLID IFCBOOLEANRESULT IFCBOOLEANCLIPPINGRESULT IFCPOLYGONALBOUNDEDHALFSPACE IFCHALFSPACESOLID IFCPLANE \
IFCCURVEBOUNDEDPLANE IFCBOUNDINGBOX IFCGEOMETRICSET IFCGEOMETRICCURVESET IFCMAPPEDITEM IFCREPRESENTATIONMAP IFCCARTESIANTRANSFORMATIONOPERATOR3D IFCCARTESIANTRANSFORMATIONOPERATOR2D \
IFCSHAPEREPRESENTATION IFCTOPOLOGYREPRESENTATION IFCPRODUCTDEFINITIONSHAPE IFCPRODUCTREPRESENTATION IFCSTYLEDREPRESENTATION IFCMATERIALDEFINITIONREPRESENTATION \
IFCARBITRARYCLOSEDPROFILEDEF IFCARBITRARYPROFILEDEFWITHVOIDS IFCRECTANGLEPROFILEDEF IFCRECTANGLEHOLLOWPROFILEDEF IFCCIRCLEPROFILEDEF IFCCIRCLEHOLLOWPROFILEDEF IFCISHAPEPROFILEDEF IFCLSHAPEPROFILEDEF IFCTSHAPEPROFILEDEF IFCUSHAPEPROFILEDEF IFCCSHAPEPROFILEDEF IFCDERIVEDPROFILEDEF IFCCOMPOSITEPROFILEDEF \
IFCSTYLEDITEM IFCPRESENTATIONSTYLEASSIGNMENT IFCSURFACESTYLE IFCSURFACESTYLERENDERING IFCSURFACESTYLESHADING IFCCOLOURRGB IFCCOLOURRGBLIST IFCINDEXEDCOLOURMAP IFCCURVESTYLE IFCCURVESTYLEFONT IFCCURVESTYLEFONTANDSCALING IFCCURVESTYLEFONTPATTERN IFCDRAUGHTINGPREDEFINEDCOLOUR IFCDRAUGHTINGPREDEFINEDCURVEFONT IFCFILLAREASTYLE IFCFILLAREASTYLEHATCHING IFCTEXTSTYLE IFCTEXTSTYLEFONTMODEL IFCTEXTSTYLEFORDEFINEDFONT IFCTEXTLITERALWITHEXTENT \
IFCPRESENTATIONLAYERASSIGNMENT IFCPRESENTATIONLAYERWITHSTYLE IFCGEOMETRICREPRESENTATIONCONTEXT IFCGEOMETRICREPRESENTATIONSUBCONTEXT \
IFCRELSPACEBOUNDARY IFCRELSPACEBOUNDARY1STLEVEL IFCRELSPACEBOUNDARY2NDLEVEL IFCRELCONNECTSELEMENTS IFCRELCONNECTSPATHELEMENTS IFCRELCONNECTSPORTS IFCRELCONNECTSPORTTOELEMENT IFCCONNECTIONSURFACEGEOMETRY IFCCONNECTIONCURVEGEOMETRY";

/// 読み始める。bom = UTF-8 (先頭の BOM を外す)、type_limit = 種類の数の上限 (IFC_TYPE_COUNTS)
#[no_mangle]
pub extern "C" fn ifc_begin(bom: u32, type_limit: usize) {
    unsafe {
        *std::ptr::addr_of_mut!(ST) = Some(State {
            carry: Vec::new(), prev: 0, in_str: false, in_note: false, bom: bom != 0, pre: Vec::new(), full: false, total: 0.0, type_limit,
            word_of: FxMap::default(), name_of: FxMap::default(), flags: Vec::new(), slot: Vec::new(), order: Vec::new(), count: Vec::new(), other_slot: 0,
        });
    }
    *out() = Vec::new();
    *keep() = Vec::new();
    *keep2() = Vec::new();
    *tape() = Vec::new();
}
/// len バイトの受け皿 (JS がファイルの片を書く)。前の中身は残さない
#[no_mangle]
pub extern "C" fn ifc_buf(len: usize) -> *mut u8 {
    unsafe {
        let v = &mut *std::ptr::addr_of_mut!(IN);
        v.clear();
        v.reserve(len.max(1));
        v.set_len(len);
        v.as_mut_ptr()
    }
}
/// 受け皿の len バイトを読む
#[no_mangle]
pub extern "C" fn ifc_feed(len: usize) {
    out().clear();
    keep().clear();
    keep2().clear();
    tape().clear();
    let s = st();
    let input = unsafe { &(&*std::ptr::addr_of!(IN))[..len] };
    if s.bom {
        // 先頭の 3 バイトがそろうまで貯める
        s.pre.extend_from_slice(input);
        if s.pre.len() < 3 { return; }
        let pre = std::mem::take(&mut s.pre);
        s.bom = false;
        let from = if pre.starts_with(&[0xEF, 0xBB, 0xBF]) { 3 } else { 0 };
        feed(s, &pre[from..]);
    } else {
        feed(s, input);
    }
}
/// 読み終える (3 バイトに満たないファイルの残りを読む)
#[no_mangle]
pub extern "C" fn ifc_finish() {
    out().clear();
    keep().clear();
    keep2().clear();
    tape().clear();
    let s = st();
    if s.bom {
        let pre = std::mem::take(&mut s.pre);
        s.bom = false;
        let from = if pre.starts_with(&[0xEF, 0xBB, 0xBF]) { 3 } else { 0 };
        feed(s, &pre[from..]);
    }
}
/// 持てる行の数に達した (この後の残す行は 5 の記録だけにする)
#[no_mangle]
pub extern "C" fn ifc_full() { st().full = true; }
#[no_mangle]
pub extern "C" fn ifc_total() -> f64 { st().total }   // 読んだ実体の数
/// 種類ごとの数を CNT に並べ、語の数を返す
#[no_mangle]
pub extern "C" fn ifc_counts() -> usize {
    let s = st();
    let c = unsafe { &mut *std::ptr::addr_of_mut!(CNT) };
    c.clear();
    for (i, &k) in s.order.iter().enumerate() {
        let b = s.count[i].to_bits();
        c.push(k);
        c.push(b as u32);
        c.push((b >> 32) as u32);
    }
    c.len()
}
#[no_mangle]
pub extern "C" fn ifc_counts_ptr() -> *const u32 { unsafe { (*std::ptr::addr_of!(CNT)).as_ptr() } }   // 個数の表の先頭の位置
#[no_mangle]
pub extern "C" fn ifc_out_ptr() -> *const u32 { out().as_ptr() }   // 出力の数の列の先頭の位置
#[no_mangle]
pub extern "C" fn ifc_out_len() -> usize { out().len() }   // 出力の数の列の長さ
#[no_mangle]
pub extern "C" fn ifc_keep_ptr() -> *const u8 { keep().as_ptr() }   // 文字の置き場その 1 の先頭の位置
#[no_mangle]
pub extern "C" fn ifc_keep_len() -> usize { keep().len() }   // 文字の置き場その 1 の長さ
#[no_mangle]
pub extern "C" fn ifc_keep2_ptr() -> *const u8 { keep2().as_ptr() }   // 文字の置き場その 2 の先頭の位置
#[no_mangle]
pub extern "C" fn ifc_keep2_len() -> usize { keep2().len() }   // 文字の置き場その 2 の長さ
#[no_mangle]
pub extern "C" fn ifc_tape_ptr() -> *const u32 { tape().as_ptr() }   // 字句の記録の先頭の位置
#[no_mangle]
pub extern "C" fn ifc_tape_len() -> usize { tape().len() }   // 字句の並びの長さ
/// 受け皿と表を放す
#[no_mangle]
pub extern "C" fn ifc_free() {
    unsafe {
        *std::ptr::addr_of_mut!(ST) = None;
        *std::ptr::addr_of_mut!(IN) = Vec::new();
        *std::ptr::addr_of_mut!(CNT) = Vec::new();
        *std::ptr::addr_of_mut!(TAPE) = Vec::new();
    }
    *out() = Vec::new();
    *keep() = Vec::new();
    *keep2() = Vec::new();
}

#[inline]
fn find(s: &[u8], from: usize, c: u8) -> Option<usize> { crate::sxf_text::find(s, from, c) }   // 位置 from から後で最初の c
/// 注釈・文字列の外で意味のある字 (; ' /) を探す (TS の FEED_RE)
#[inline]
fn find_feed(s: &[u8], from: usize) -> Option<usize> {
    let n = s.len();
    let mut i = from;
    const P1: u64 = 0x0101010101010101 * b';' as u64;
    const P2: u64 = 0x0101010101010101 * b'\'' as u64;
    const P3: u64 = 0x0101010101010101 * b'/' as u64;
    const LO: u64 = 0x0101010101010101;
    const HI: u64 = 0x8080808080808080;
    while i + 8 <= n {
        let w = u64::from_le_bytes(s[i..i + 8].try_into().unwrap());
        let (x1, x2, x3) = (w ^ P1, w ^ P2, w ^ P3);
        let z = (x1.wrapping_sub(LO) & !x1 | x2.wrapping_sub(LO) & !x2 | x3.wrapping_sub(LO) & !x3) & HI;
        if z != 0 {
            // 最初に立ったビットの前に誤検出は無い (下から見て最初の一致までは借りが伝わらない)
            return Some(i + (z.trailing_zeros() / 8) as usize);
        }
        i += 8;
    }
    while i < n { let c = s[i]; if c == b';' || c == b'\'' || c == b'/' { return Some(i); } i += 1; }
    None
}
#[inline]
fn find2(s: &[u8], from: usize, a: u8, b: u8) -> Option<usize> {   // 位置 from 以降で a か b が最初に現れる位置を探す
    let mut i = from;
    loop {
        let p = find(s, i, a)?;
        if p + 1 < s.len() && s[p + 1] == b { return Some(p); }
        i = p + 1;
    }
}

// 文字の片を受け、文 (; で終わる) に切って stmt に渡す。文字列と注釈の中の ; は区切りにしない (TS の feed と同じ)
fn feed(s: &mut State, chunk: &[u8]) {
    let n = chunk.len();
    let (mut start, mut i) = (0usize, 0usize);
    let (mut prev, mut in_note, mut in_str) = (s.prev, s.in_note, s.in_str);
    while i < n {
        if in_note {
            if prev == 0x2A && chunk[i] == 0x2F { in_note = false; prev = 0; i += 1; continue; }
            match find2(chunk, i, b'*', b'/') {
                None => { prev = chunk[n - 1]; break; }
                Some(q) => { in_note = false; prev = 0; i = q + 2; continue; }
            }
        }
        if in_str {
            match find(chunk, i, b'\'') {
                None => break,
                Some(q) => { in_str = false; i = q + 1; continue; }
            }
        }
        if prev == 0x2F && chunk[i] == 0x2A { in_note = true; prev = 0; i += 1; continue; }
        let j = match find_feed(chunk, i) { None => { prev = chunk[n - 1]; break; } Some(j) => j };
        let c = chunk[j];
        i = j + 1;
        if c == 0x27 { in_str = true; prev = 0; }
        else if c == 0x2F { prev = 0x2F; }
        else {
            prev = 0x3B;
            if !s.carry.is_empty() {
                let mut t = std::mem::take(&mut s.carry);
                t.extend_from_slice(&chunk[start..j]);
                let b = t.len();
                stmt(s, &t, 0, b);
                t.clear();
                s.carry = t;   // 器は使い回す
            } else {
                stmt(s, chunk, start, j);
            }
            start = j + 1;
        }
    }
    s.in_note = in_note; s.in_str = in_str; s.prev = prev;
    if start < n { s.carry.extend_from_slice(&chunk[start..]); }
}

use crate::sxf_text::{space_len, trim};

/// 番号の文字 (#の後から = の前まで) の値。前の idOf (数字だけで 15 桁以下はそのまま、ほかは parseInt(…, 10)) と同じ。
/// parseInt: 前の空白 (JS の空白) を飛ばし、符号を 1 つ、続く ASCII の数字だけ。数字が無ければ NaN
fn id_of(w: &[u8]) -> f64 {
    let mut i = 0;
    while i < w.len() { let k = space_len(w, i); if k == 0 { break; } i += k; }
    let mut neg = false;
    if i < w.len() && (w[i] == b'+' || w[i] == b'-') { neg = w[i] == b'-'; i += 1; }
    let d0 = i;
    while i < w.len() && w[i].is_ascii_digit() { i += 1; }
    if i == d0 { return f64::NAN; }
    let v = digits_value(&w[d0..i]);
    if neg { -v } else { v }
}
/// ASCII の数字の並びの値 (15 桁以下はそのまま、桁の多いものは最も近い f64。parseInt と同じ丸め)
fn digits_value(d: &[u8]) -> f64 {
    if d.len() <= 15 {
        let mut x = 0u64;
        for &c in d { x = x * 10 + (c - b'0') as u64; }
        x as f64
    } else {
        unsafe { std::str::from_utf8_unchecked(d) }.parse::<f64>().unwrap_or(f64::NAN)
    }
}

fn push_id(o: &mut Vec<u32>, tag: u32, id: f64) {   // 番号 id を出力に足す (0 以上の 31 ビット整数なら tag|0x100 と 1 語、それ以外は tag と 64 ビットの 2 語)
    if id >= 0.0 && id < 2147483648.0 && id.fract() == 0.0 && !(id == 0.0 && id.is_sign_negative()) {
        o.push(tag | 0x100);
        o.push(id as u32);
    } else {
        let b = id.to_bits();
        o.push(tag);
        o.push(b as u32);
        o.push((b >> 32) as u32);
    }
}

// 種類名 (文に書かれたまま) から種類の番号 (前の word.trim().toUpperCase() || 'COMPLEX')
fn type_of(s: &mut State, word: &[u8]) -> u32 {
    if let Some(&k) = s.word_of.get(word) { return k; }
    let (a, b) = trim(word, 0, word.len());
    let w = &word[a..b];
    let mut name: Vec<u8> = if w.is_ascii() { w.to_ascii_uppercase() } else { String::from_utf8_lossy(w).to_uppercase().into_bytes() };
    if name.is_empty() { name = b"COMPLEX".to_vec(); }
    let k = match s.name_of.get(&name) {
        Some(&k) => k,
        None => {
            let k = s.flags.len() as u32;
            let mut f = 0u8;
            if DROP.split(' ').any(|d| d.as_bytes() == name.as_slice()) { f |= 1; }
            if name == b"IFCPRODUCTDEFINITIONSHAPE" { f |= 2; }
            if name == b"COMPLEX" { f |= 1; }
            if name.starts_with(b"IFCREL") { f |= 4; }   // 関係の行は引数も読む (IfcModel が組み立てで全部読むため)
            s.flags.push(f);
            s.slot.push(0);
            let kb = keep2();
            let a = kb.len() as u32;
            kb.extend_from_slice(&name);
            let o = out();
            o.push(3); o.push(a); o.push(kb.len() as u32);
            s.name_of.insert(name, k);
            k
        }
    };
    if s.word_of.len() < s.type_limit { s.word_of.insert(word.to_vec(), k); }
    k
}

// 文 1 つ (#番号 = 種類(引数…)) を読む。文は s の [a0, b)
fn stmt(st: &mut State, s: &[u8], a0: usize, b: usize) {
    let mut a = a0;
    loop {   // 文の前の空白と注釈を飛ばす
        while a < b && s[a] <= 0x20 { a += 1; }
        if !(a + 1 < b && s[a] == 0x2F && s[a + 1] == 0x2A) { break; }
        match find2(&s[..b], a + 2, b'*', b'/') { None => return, Some(q) => a = q + 2 }
    }
    if a >= b || s[a] != 0x23 {   // #
        // 頭の文 (FILE_DESCRIPTION・FILE_NAME・FILE_SCHEMA) だけ JS に渡す。読むのは JS (前と同じ headStmt)
        if b - a >= 5 && s[a..a + 5].eq_ignore_ascii_case(b"FILE_") {
            let k2 = keep2();
            let p = k2.len() as u32;
            k2.extend_from_slice(&s[a..b]);
            let o = out();
            o.push(4); o.push(p); o.push(k2.len() as u32);
        }
        return;
    }
    let eq = match find(&s[..b], a, b'=') { None => return, Some(e) => e };
    let id = id_of(&s[a + 1..eq]);
    let mut t = eq + 1;
    while t < b && s[t] <= 0x20 { t += 1; }
    let par = match find(&s[..b], t, b'(') { None => return, Some(p) => p };
    if !id.is_finite() { return; }
    let ty = type_of(st, &s[t..par]);
    st.total += 1.0;
    // 種類の数は上限まで。それより後に出た新しい種類は「ほかの種類」にまとめて数える
    let ts = ty as usize;
    if st.slot[ts] != 0 { st.count[st.slot[ts] as usize - 1] += 1.0; }
    else if st.order.len() < st.type_limit { st.order.push(ty); st.count.push(1.0); st.slot[ts] = st.order.len() as u32; }
    else if st.other_slot != 0 { st.count[st.other_slot as usize - 1] += 1.0; }
    else { st.order.push(OTHER); st.count.push(1.0); st.other_slot = st.order.len() as u32; }
    let f = st.flags[ts];
    if f & 2 != 0 { push_id(out(), 2, id); }
    if f & 1 != 0 { return; }
    if st.full { out().push(5); return; }
    // 閉じ括弧が文に無いときは、文の最後の 1 字の前まで
    let mut r = b - 1;
    let mut q = b;
    let mut close = false;
    while q > a0 { q -= 1; if s[q] == b')' { r = q; close = true; break; } }
    let o = out();
    if !close && par + 1 < b && s[par + 1..b].iter().any(|&c| c >= 0x80) {
        // 最後の 1 字が何バイトか (TS では UTF-16 の 1 単位) はここでは決められないので、文の終わりまでを渡し、JS が文字にしてから最後の 1 単位を落とす
        let k2 = keep2();
        let p = k2.len() as u32;
        k2.extend_from_slice(&s[par + 1..b]);
        push_id(o, 1 | 0x200 | 0x800, id);
        o.push(ty); o.push(p); o.push(k2.len() as u32);
        return;
    }
    let raw = if par + 1 <= r { &s[par + 1..r] } else { &s[0..0] };
    if raw.iter().all(|&c| c < 0x80) {
        let kb = keep();
        let p = kb.len() as u32;
        kb.extend_from_slice(raw);
        if f & 4 != 0 {
            let tp = tape();
            let c = tp.len() as u32;
            args_tape(raw, tp);
            push_id(o, 1 | 0x400, id);
            o.push(ty); o.push(p); o.push(kb.len() as u32); o.push(c); o.push(tp.len() as u32);
        } else {
            push_id(o, 1, id);
            o.push(ty); o.push(p); o.push(kb.len() as u32);
        }
    } else {
        let k2 = keep2();
        let p = k2.len() as u32;
        k2.extend_from_slice(raw);
        // 正しい UTF-8 なら関係の行の引数も読む (位置は文字にしたときの UTF-16 の位置)。正しくないもの (まれ) は選んだときに ifc_args で
        if f & 4 != 0 && std::str::from_utf8(raw).is_ok() {
            let tp = tape();
            let c = tp.len() as u32;
            args_tape(raw, tp);
            push_id(o, 1 | 0x200 | 0x400, id);
            o.push(ty); o.push(p); o.push(k2.len() as u32); o.push(c); o.push(tp.len() as u32);
        } else {
            push_id(o, 1 | 0x200, id);
            o.push(ty); o.push(p); o.push(k2.len() as u32);
        }
    }
}

// 行の引数 (括弧の中、正しい UTF-8) を値の並びにする。前の parseIfcArgs をそのまま写した
// (空白の飛ばし方・入れ子 64 段まで・閉じない引用符や括弧の扱いまで同じ)。値の並び (u32、位置は引数を JS の文字にしたときの UTF-16 の位置):
//   0 = null ($・*・.U.・中身の無い字)、1 = true (.T.)、2 = false (.F.)
//   3 = 参照 #n。印の bit8 が立てば次の 1 語が番号、でなければ次の 2 語が f64 (数字が無ければ NaN。parseInt と同じ)
//   4 = 列挙 .X. [4, a, b]、5 = 文字列 '…' [5, a, b] (引用符の中。'' や \X2\ を直すのは JS の p21DecodeStepString)
//   6 = 並び [6, 数] の後に値を数だけ、7 = 型つきの値 IFCLABEL(…) [7, a, b, 数] の後に値を数だけ (名前を大文字にするのと、1 つなら中身にするのは JS)
//   8 = そのほかの字 [8, a, b] (Number() で数にするのは JS。数でなければ字のまま)
pub(crate) fn args_tape(raw: &[u8], tp: &mut Vec<u32>) {
    // ASCII でなければ、バイトの位置 → UTF-16 の位置の表
    let u = if raw.is_ascii() { None } else {
        let mut v = Vec::with_capacity(raw.len() + 1);
        let mut n = 0u32;
        for &b in raw { v.push(n); if b & 0xC0 != 0x80 { n += 1 + (b >= 0xF0) as u32; } }
        v.push(n);
        Some(v)
    };
    let mut p = Args { r: raw, i: 0, depth: 0, u };
    tp.push(6); tp.push(0);
    let at = tp.len() - 1;
    p.list(0, tp, at);
}
struct Args<'a> { r: &'a [u8], i: usize, depth: u32, u: Option<Vec<u32>> }   // 記録の引数を順に読む読み手 (u は文字を戻す作業用の置き場)
impl Args<'_> {
    #[inline]
    fn pos(&self, b: usize) -> u32 { match &self.u { None => b as u32, Some(u) => u[b.min(self.r.len())] } }   // バイトの位置 b を文字の位置にする (変換表が無ければそのまま)
    #[inline]
    fn ws(&mut self) {   // 空白を読み飛ばす
        let (r, n) = (self.r, self.r.len());
        loop {
            while self.i < n && r[self.i] <= 0x20 { self.i += 1; }
            if !(self.i + 1 < n && r[self.i] == b'/' && r[self.i + 1] == b'*') { return; }
            self.i = match find2(r, self.i + 2, b'*', b'/') { None => n, Some(q) => q + 2 };
        }
    }
    // 並び 1 つ。end は閉じる字 (いちばん外は 0)。値の数は tp[at] に書く (呼ぶ側が [6, 0] か [7, a, b, 0] を置いておく)
    fn list(&mut self, end: u8, tp: &mut Vec<u32>, at: usize) {
        if self.depth >= 64 { self.i = self.r.len(); return; }
        self.depth += 1;
        let mut cnt = 0u32;
        let n = self.r.len();
        loop {
            self.ws();
            if self.i >= n { break; }
            let c = self.r[self.i];
            if c == end { self.i += 1; break; }
            if c == b',' { self.i += 1; continue; }
            self.value(tp);
            cnt += 1;
        }
        self.depth -= 1;
        tp[at] = cnt;
    }
    fn value(&mut self, tp: &mut Vec<u32>) {   // 値を 1 つ読んで記録 tp に足す
        self.ws();
        let (r, n) = (self.r, self.r.len());
        let c = r[self.i];
        if c == b'\'' {
            self.i += 1;
            let a = self.i;
            loop {
                match find(r, self.i, b'\'') {
                    None => { self.i = n; break; }
                    Some(q) => {
                        if q + 1 < n && r[q + 1] == b'\'' { self.i = q + 2; continue; }
                        self.i = q;
                        break;
                    }
                }
            }
            tp.push(5); tp.push(self.pos(a)); tp.push(self.pos(self.i));
            self.i += 1;
            return;
        }
        if c == b'(' { self.i += 1; tp.push(6); tp.push(0); let at = tp.len() - 1; self.list(b')', tp, at); return; }
        if c == b'#' {
            self.i += 1;
            let a = self.i;
            while self.i < n && r[self.i].is_ascii_digit() { self.i += 1; }
            let d = &r[a..self.i];
            let v = if d.is_empty() { f64::NAN } else { digits_value(d) };
            if v < 2147483648.0 { tp.push(3 | 0x100); tp.push(v as u32); }   // NaN はここに来ない (比べると偽)
            else { let b = v.to_bits(); tp.push(3); tp.push(b as u32); tp.push((b >> 32) as u32); }
            return;
        }
        if c == b'$' || c == b'*' { self.i += 1; tp.push(0); return; }
        if c == b'.' {
            let q = find(r, self.i + 1, b'.');
            let (a, b) = (self.i + 1, q.unwrap_or(n));
            self.i = match q { None => n, Some(q) => q + 1 };
            let w = &r[a..b];
            if w == b"T" { tp.push(1); } else if w == b"F" { tp.push(2); } else if w == b"U" { tp.push(0); }
            else { tp.push(4); tp.push(self.pos(a)); tp.push(self.pos(b)); }
            return;
        }
        let a = self.i;
        // 字の終わりは , ( ) と空白 (正規表現の \s。U+3000 なども)
        while self.i < n && !matches!(r[self.i], b',' | b'(' | b')') && space_len(r, self.i) == 0 { self.i += 1; }
        let b = self.i;
        if self.i < n && r[self.i] == b'(' && b > a && r[a].is_ascii_alphabetic() {   // IFCLABEL('x') のような型つきの値
            self.i += 1;
            tp.push(7); tp.push(self.pos(a)); tp.push(self.pos(b)); tp.push(0);
            let at = tp.len() - 1;
            self.list(b')', tp, at);
            return;
        }
        // 中身の無い字 (いちばん外の ) や Unicode の空白の上) は 1 字だけ進む (前の i++ と同じ。ここに来る字は BMP なので UTF-16 の 1 単位)
        if a == b { self.i += space_len(r, self.i).max(1); tp.push(0); return; }
        tp.push(8); tp.push(self.pos(a)); tp.push(self.pos(b));
    }
}

static mut ARGS_IN: Vec<u8> = Vec::new();
/// JS の文字 1 つ (UTF-8) を置く受け皿 (ifc_args の入力)
#[no_mangle]
pub extern "C" fn ifc_args_buf(len: usize) -> *mut u8 {
    unsafe {
        let v = &mut *std::ptr::addr_of_mut!(ARGS_IN);
        v.clear();
        v.reserve(len.max(1));
        v.set_len(len);
        v.as_mut_ptr()
    }
}
/// 受け皿の len バイトを引数として読み、値の並びを TAPE に置く (ifc_tape_ptr・ifc_tape_len で読む)
#[no_mangle]
pub extern "C" fn ifc_args(len: usize) {
    let raw = unsafe { &(&*std::ptr::addr_of!(ARGS_IN))[..len] };
    let tp = tape();
    tp.clear();
    args_tape(raw, tp);
}
