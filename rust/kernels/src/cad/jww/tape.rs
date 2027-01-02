// 【変更 0.9901】Jw_cad の JWW・JWS の読み取り全部 (src/cad-engine/jww/reader.ts の JwwReader・JwwBinaryReader の読み)。
// 作者の依頼「1から6まで、実装してください」の 1 (2026-12-19)。方針「読み・計算は Rust の 1 か所、TS は物を作るだけ」による。
// 0.6961〜0.9940 はバイトをなめる所だけ (読んだ値の「テープ」) を Rust で読み、どこを何として読むかと値の意味は TypeScript も持っていた。
// ここは見出し (色の表・線色の線幅・線種の形・レイヤ名・描く順など)・レイヤの状態・図形の一覧の始まりと件数・MFC のクラスの印・
// 図形の値・部分図・同梱画像・文字列 (CP932 か UTF-8。図面ごとに見分ける) と、図形の属性 (レイヤの名前・色・線種・線幅) を決める。
// JWW の形 (MFC の CArchive の書き方、jwdatafmt.txt) と、これまで直してきた読み方の説明は、凍結した前の TypeScript
// (tests/unit/ref/jww-9851-ts.ts) の注釈にある。直すときはここだけを直す。
//
// 返すもの (jww_read):
//   ・結果の置き場 (RESULT) に JSON: 誤り・知らせ・見出しから決めたもの・レイヤ・図形の属性の表・画像の一覧
//   ・f64 の置き場 (OUT_F64) に図形の並び (下の OP_*)。先頭は文字の高さの直しの倍率 (【変更 0.10022】0.10021 までは保存時の表示)、JWS は続けて基準点と縮尺
//   ・文の置き場 (OUT_TEXT) に文字列 (UTF-16。並びには位置と長さ)
use crate::bytes;
use crate::base::jsutil::{js_num_str, js_trim, sjis_decode, FxMap, Json};
use std::collections::BTreeMap;
use std::f64::consts::PI;
use std::fmt::Write;

const KINDS: [&[u8]; 7] = [b"CDataSen", b"CDataMoji", b"CDataEnko", b"CDataTen", b"CDataBlock", b"CDataSolid", b"CDataSunpou"];
const TIME64_MARK: u32 = 0x8000_000A;   // 部分図の時刻が 64 ビットである印 (続けて 8 バイト。32 ビットの時刻としては 2038 年より後になる値)
const IMAGE_ENTRIES: u32 = 10000;   // limits.ts の JWW_IMAGE_ENTRIES
const PEN_WIDTH_MAX: f64 = 10000.0;   // limits.ts の JWW_PEN_WIDTH_MAX
const PEN_MM: [f64; 10] = [0.13, 0.13, 0.18, 0.25, 0.35, 0.50, 0.70, 1.00, 0.40, 0.13];   // JwwReader.JWW_PEN_MM
const PRINT_COLORS: [&str; 10] = ["#000000", "#000000", "#000000", "#000000", "#000000", "#000000", "#000000", "#000000", "#808080", "#c0c0c0"];
const SCREEN_COLORS: [&str; 10] = ["#ffffff", "#00c0c0", "#000000", "#00c000", "#c0c000", "#c000c0", "#0000ff", "#008080", "#ff0080", "#c0c0c0"];
const SXF_COLORS: [&str; 16] = ["#000000", "#ff0000", "#00ff00", "#0000ff", "#ffff00", "#ff00ff", "#00ffff", "#ffffff", "#c00080", "#c08040", "#ff8000", "#80c080", "#0080ff", "#8040ff", "#c0c0c0", "#808080"];   // SxfConstants.colorByIndex 1〜16
const MSG_EOF: &str = "JWW の記録がファイルの終わりを越えています (途中で切れています)";
const MSG_RANGE: &str = "ファイルの範囲の外を読もうとしました (途中で切れているか、壊れています)";   // ParseWarn.skip が範囲の外の RangeError に出す文
const MSG_CUT: &str = "ファイルが途中で切れている (読めた所までを表示)";

// 図形の並びの種類 (cad-engine/jww/reader.ts の JwwReader.build が読む)
pub(crate) const OP_LINE: f64 = 1.0;     // 属性, x1, y1, x2, y2
// 【変更 0.9902】文字は形を決めた値: 属性, sx, sy, 高さ, 角度, ex, ey, 幅 (絶対値), 字間, 始点から終点までの長さ, 裏返し (2 左右・4 上下),
//   斜体と太字 (1・2), 縦字 (0・1), 均等割付の字数 (UTF-16、-1 は無し), 均等割付の幅の係数, 印 (1 = 2.5D の文字、2 = 埋め込みの文字、4 = 部分図で大きさを変えない文字), 書体 (位置, 長さ), 文字 (位置, 長さ),
//   寸法の文字 (1 なら空の文字は足さない)
pub(crate) const OP_TEXT: f64 = 2.0;   // 【変更 0.9941】属性, sx, sy, 高さ, 角度, 印 (2.5D などの足した値), 書体 (位置, 長さ), 文字 (位置, 長さ), 寸法の文字, 代入の数, (欄の番号, 値 …) … (jww/text.rs)
pub(crate) const OP_CIRCLE: f64 = 3.0;   // 属性, cx, cy, r
pub(crate) const OP_INSERT: f64 = 4.0;   // 属性, x, y, 倍率 x, y, 角度 (度), 部分図の番号, ［文字も倍率］(0・1)
pub(crate) const OP_POINT: f64 = 5.0;    // 属性, x, y, 実点の半径 (mm、0 は無し)
pub(crate) const OP_SOLID: f64 = 6.0;    // 属性, CadSolid の 4 つの角 (x, y)
pub(crate) const OP_BLOCK: f64 = 7.0;    // 部分図の始まり: 名前 (位置, 長さ), 番号
pub(crate) const OP_BLOCK_END: f64 = 8.0;   // 部分図の終わり (ここまで読めた部分図だけを登録する)
pub(crate) const OP_MAIN_END: f64 = 9.0;    // 図形の一覧の終わり
pub(crate) const OP_ARC: f64 = 10.0;     // 属性, cx, cy, r, 始まり (度), 終わり (度)
pub(crate) const OP_ELLIPSE: f64 = 11.0; // 属性, cx, cy, 長軸 x, y, 扁平率, 始まり, 終わり (弧度)
pub(crate) const OP_MARK: f64 = 12.0;    // 属性, x, y, 点コード, cos, sin, 角度 (度), 表示倍率, 実点の半径 (矢印 1〜11 は cos・sin、点マーカー −1〜−7 は角度)
pub(crate) const OP_D25: f64 = 14.0;     // 属性, x, y, 文字 (位置, 長さ): 図形にしない 2.5D の文字 (除いた設定の文字)
pub(crate) const OP_HATCH: f64 = 13.0;   // 属性, 輪の数, (点の数, x, y …) … (円のソリッドの塗り)
// 【追加 0.10021】画像の枠 (jww/image.rs): 属性, 2.5D の文字, sx, sy, 文字 (位置, 長さ), 4 隅 (x, y) × 4, ラスタの番号, ファイルの場所 (位置, 長さ),
//   ファイルの名前 (位置, 長さ。位置 -1 は無し), 同梱 (0・1), 同梱画像の番号 (-1 は無し), .gz (0・1), トリミング (左, 下, 幅, 縦横比。NaN は無し)
pub(crate) const OP_IMAGE: f64 = 15.0;

/// 読みの誤り。Range は DataView の範囲の外 (JS の RangeError)、Fmt は FormatError、User は UserError
enum E { Range, Fmt(String), User(String) }
type R<V> = Result<V, E>;   // 読みの結果 (だめなら誤り E)

#[derive(Default, Clone, Copy)]
struct Ev { non_ascii: u32, utf8_valid: u32, seq: u32, anomalies: u32 }   // 文字コードを決める手掛かりの数 (ASCII でない文字列・UTF-8 として正しいもの・複数バイトの字・CP932 で読めない所)
impl Ev { fn add(&mut self, o: &Ev) { self.non_ascii += o.non_ascii; self.utf8_valid += o.utf8_valid; self.seq += o.seq; self.anomalies += o.anomalies; } }
/// prefersUtf8: すべての非 ASCII の文字列が UTF-8 として正しく、複数バイトの文字 3 つ以上か CP932 で読めない所がある
fn prefers_utf8(ev: &Ev) -> bool { ev.non_ascii > 0 && ev.utf8_valid == ev.non_ascii && (ev.seq >= 3 || ev.anomalies > 0) }

/// UTF-8 として正しい先頭の長さ (cad-engine/jww/reader.ts の utf8Prefix)。全体が正しければ全長、終わりの 1 文字だけが切れていればその前まで、ほかは -1
pub(crate) fn utf8_prefix(b: &[u8]) -> i64 {
    let mut i = 0usize;
    while i < b.len() {
        let c = b[i];
        if c < 0x80 { i += 1; continue; }
        let (n, mut lo, mut hi) = (0usize, 0x80u8, 0xBFu8);
        let n = if (0xC2..=0xDF).contains(&c) { 1 } else if (0xE0..=0xEF).contains(&c) {
            if c == 0xE0 { lo = 0xA0; } else if c == 0xED { hi = 0x9F; }
            2
        } else if (0xF0..=0xF4).contains(&c) {
            if c == 0xF0 { lo = 0x90; } else if c == 0xF4 { hi = 0x8F; }
            3
        } else { let _ = n; return -1; };
        for k in 1..=n {
            if i + k >= b.len() { return if i > 0 { i as i64 } else { -1 }; }
            let x = b[i + k];
            if if k == 1 { x < lo || x > hi } else { !(0x80..=0xBF).contains(&x) } { return -1; }
        }
        i += n + 1;
    }
    b.len() as i64
}

/// 全体が UTF-8 として正しく、かな・漢字・全角の字が 1 つ以上ある文字列なら、その字 (Shift-JIS の半角カナが偶然 UTF-8 の形になったものは外れる)
fn mixed_utf8(b: &[u8]) -> Option<&str> {
    if b.iter().all(|&x| x < 0x80) { return None; }
    let s = std::str::from_utf8(b).ok()?;
    s.chars().any(|c| matches!(c as u32, 0x3000..=0x30FF | 0x4E00..=0x9FFF | 0xFF00..=0xFF9F)).then_some(s)
}
/// 字を UTF-16 の単位にして trimNul (終わりの NUL を除く)
fn trim_nul(mut u: Vec<u16>) -> Vec<u16> { while u.last() == Some(&0) { u.pop(); } u }
/// TextDecoder('utf-8') (壊れた所は U+FFFD、頭の BOM は除く)
fn utf8_decode(b: &[u8]) -> Vec<u16> {
    let s = String::from_utf8_lossy(b);
    let s = s.strip_prefix('\u{FEFF}').unwrap_or(&s);
    s.encode_utf16().collect()
}
/// TextDecoder('utf-16le') (対の無いサロゲートは U+FFFD、頭の BOM は除く)
fn utf16_decode(b: &[u8]) -> Vec<u16> {
    let units = b.as_chunks::<2>().0.iter().map(|c| u16::from_le_bytes([c[0], c[1]]));
    let mut out: Vec<u16> = Vec::with_capacity(b.len() / 2);
    for r in char::decode_utf16(units) {
        let c = r.unwrap_or('\u{FFFD}');
        let mut buf = [0u16; 2];
        out.extend_from_slice(c.encode_utf16(&mut buf));
    }
    if out.first() == Some(&0xFEFF) { out.remove(0); }
    out
}

/// 低い段の読み手 (JwwBinaryReader)
struct Rd<'a> {
    b: &'a [u8],
    pos: i64,
    utf8: bool,          // ANSI の文字列を UTF-8 で読む (2 回目の読み)
    ev: Ev,              // CP932 で読む間に集める、UTF-8 らしさの証拠
    flag: u32,           // 直前に読んだ図形の属性のフラグ (lastFlag)
    reread: bool,        // 直前の cstring を、混じった UTF-8 として読み直した
}
impl<'a> Rd<'a> {
    fn len(&self) -> i64 { self.b.len() as i64 }   // バイト列の長さ
    fn remaining(&self) -> i64 { self.len() - self.pos }   // あと何バイト読めるか
    fn at(&self, p: i64, n: i64) -> R<usize> { if p < 0 || p + n > self.len() { Err(E::Range) } else { Ok(p as usize) } }   // 位置 p から n バイト読めるか確かめる (範囲外はエラー)
    fn u8(&mut self) -> R<u32> { let p = self.at(self.pos, 1)?; self.pos += 1; Ok(self.b[p] as u32) }   // 1 バイト読む
    fn peek_u16(&self, p: i64) -> R<u32> { let p = self.at(p, 2)?; Ok(u16::from_le_bytes([self.b[p], self.b[p + 1]]) as u32) }   // 位置 p の 16 ビットを読む (位置は進めない)
    fn peek_u32(&self, p: i64) -> R<u32> { let p = self.at(p, 4)?; Ok(u32::from_le_bytes([self.b[p], self.b[p + 1], self.b[p + 2], self.b[p + 3]])) }   // 位置 p の 32 ビットを読む (位置は進めない)
    fn peek_f64(&self, p: i64) -> R<f64> { let p = self.at(p, 8)?; let mut a = [0u8; 8]; a.copy_from_slice(&self.b[p..p + 8]); Ok(f64::from_le_bytes(a)) }   // 位置 p の 64 ビット浮動小数を読む (位置は進めない)
    fn u16(&mut self) -> R<u32> { let v = self.peek_u16(self.pos)?; self.pos += 2; Ok(v) }   // 16 ビットを読んで進む
    fn i32(&mut self) -> R<i32> { let v = self.peek_u32(self.pos)? as i32; self.pos += 4; Ok(v) }   // 32 ビット符号つき整数を読んで進む
    fn f64(&mut self) -> R<f64> { let v = self.peek_f64(self.pos)?; self.pos += 8; Ok(v) }   // 64 ビットの小数を読んで進む
    /// readBytes (長さが負か終わりを越えれば FormatError)
    fn bytes(&mut self, len: i64) -> R<&'a [u8]> {
        if len < 0 || self.pos + len > self.len() { return Err(E::Fmt(MSG_EOF.into())); }
        let p = self.pos as usize;
        self.pos += len;
        Ok(&self.b[p..p + len as usize])
    }
    /// readCount (WORD、0xFFFF なら DWORD)
    fn count(&mut self) -> R<u32> { let w = self.u16()?; if w == 0xFFFF { Ok(self.i32()? as u32) } else { Ok(w) } }
    /// readCString。長さは MFC の AfxReadStringLength の規則。system は Jw_cad が自分の表から写す文字列 (書体名など。証拠にしない)
    fn cstring(&mut self, system: bool) -> R<Vec<u16>> {
        self.reread = false;
        let mut unicode = false;
        let mut len = self.u8()? as u64;
        if len == 0xFF {
            let mut word: i64 = self.u16()? as i64;
            if word == 0xFFFE {
                unicode = true;
                len = self.u8()? as u64;
                word = if len == 0xFF { self.u16()? as i64 } else { -1 };
            }
            if word >= 0 { len = if word == 0xFFFF { self.i32()? as u32 as u64 } else { word as u64 }; }
        }
        if len == 0 { return Ok(Vec::new()); }
        let byte_len = if unicode { len * 2 } else { len };
        if byte_len as i64 > self.remaining() { return Err(E::Fmt(format!("JWW の文字列の長さがファイルの残りを超えています: {}", js_num_str(byte_len as f64)))); }
        if unicode { let b = self.bytes(byte_len as i64)?; return Ok(trim_nul(utf16_decode(b))); }
        let b = self.bytes(len as i64)?;
        if self.utf8 && (!system || utf8_prefix(b) == b.len() as i64) {
            let n = utf8_prefix(b);
            return Ok(trim_nul(utf8_decode(if n > 0 { &b[..n as usize] } else { b })));
        }
        let text = sjis_decode(b);
        if !system && b.iter().any(|&x| x >= 0x80) {   // observeText
            self.ev.non_ascii += 1;
            let n = utf8_prefix(b);
            if n >= 0 {
                self.ev.utf8_valid += 1;
                for &c in &b[..n as usize] { if (0xC2..=0xF4).contains(&c) { self.ev.seq += 1; } }
            }
            if text.chars().any(|c| matches!(c as u32, 0x80..=0x9F | 0xE000..=0xF8FF | 0xFFFD)) { self.ev.anomalies += 1; }
        }
        // 【追加 0.13681】図面全体は Shift-JIS でも、混じった UTF-8 の文字列は UTF-8 で読む (Jw_cad では化けて出る。作者の決定)。上の手掛かりの数えは変えない
        if !system && self.b.starts_with(b"JwwData.") && let Some(s) = mixed_utf8(b) {
            self.reread = true;
            return Ok(trim_nul(s.encode_utf16().collect()));
        }
        // 【追加 0.13271】返す字は Jw_cad の数え方 (textdec.rs の jw_sjis)。上の UTF-8 の見分けは前のとおりの字で数える
        Ok(trim_nul(crate::base::textdec::jw_sjis(b).encode_utf16().collect()))
    }
}

// ---- 見出し (JwwReader.readHeader) ----
#[derive(Clone, Copy)]
struct Pat { pattern: u32, unit: i32, screen_pitch: i32, printer_pitch: i32 }
/// 【追加 0.14351】SXF の定義済みの線種 31〜46 の表の元。
/// 【追加 0.14351】SXF の定義済みの線種 31〜46 (模様、1 単位のビット数、プリンタのピッチ)。仕様書 5.6
const SXF_PATTERNS: [(u32, i32, i32); 16] = [
    (0xFFFF_FFFF, 32, 10), (0xFE3F_FE3F, 16, 15), (0xF00F_F00F, 16, 24), (0xFFFB_BFFF, 32, 15), (0xFFEE_EFFF, 32, 17), (0xFFBB_BBFF, 32, 19),
    (0x1010_1010, 8, 7), (0xFFFD_BFFF, 32, 19), (0xFFF6_DFFF, 32, 24), (0xFFE0_83FF, 32, 9), (0xFC7F_F11F, 32, 17), (0xFF84_21FF, 32, 11),
    (0xF8FF_888F, 32, 19), (0xFE10_843F, 32, 13), (0xF9FF_249F, 32, 20), (0xFFFF_FFFF, 32, 10),
];
fn pattern_mm(x: &Pat) -> Vec<f64> { if x.printer_pitch > 0 { pattern_runs(x, x.printer_pitch as f64 / 32.0) } else { Vec::new() } }   // 線種のビットの形を用紙の mm の線と空きにする (一番長い線を先頭に)
/// 線種のビットの形を線と空き (空きは負) にする。bit は 1 ビットの長さ
fn pattern_runs(x: &Pat, size: f64) -> Vec<f64> {
    let unit = x.unit;
    if !((1..=32).contains(&unit)) { return Vec::new(); }
    let u = unit as u32;
    let bit = |i: u32| ((x.pattern >> ((i % u) & 31)) & 1) == 1;
    let mut start: i64 = -1;
    for i in 0..u { if bit(i) && !bit(i + u - 1) { start = i as i64; break; } }
    if start < 0 { return Vec::new(); }
    let mut runs: Vec<u32> = Vec::new();
    let (mut cur, mut len) = (true, 0u32);
    for k in 0..u {
        let v = bit(start as u32 + k);
        if v == cur { len += 1; } else { runs.push(len); cur = v; len = 1; }
    }
    runs.push(len);
    let mut longest = 0;
    let mut i = 0;
    while i < runs.len() { if runs[i] > runs[longest] { longest = i; } i += 2; }
    let mut rot: Vec<u32> = runs[longest..].to_vec();
    rot.extend_from_slice(&runs[..longest]);
    rot.iter().enumerate().map(|(i, &r)| (if i % 2 == 1 { -(r as f64) } else { r as f64 }) * size).collect()
}
/// 【追加 0.14061】画面の模様 (画素)。Jw_cad は形のビット 0 から描き始める (画面で画素を数えた) ので、ビット 0 から線・空きの順に並べる。
/// 先頭が空きなら長さ 0 の線を、奇数個なら長さ 0 の空きを足して、いつも線と空きの組にする
fn screen_runs(x: &Pat) -> Vec<f64> {
    if pattern_runs(x, 1.0).is_empty() { return Vec::new(); }
    let u = x.unit as u32;
    let (mut runs, mut cur, mut len): (Vec<u32>, bool, u32) = (Vec::new(), true, 0);
    for k in 0..u {
        let v = ((x.pattern >> k) & 1) == 1;
        if v == cur { len += 1; } else { runs.push(len); cur = v; len = 1; }
    }
    runs.push(len);
    if runs.len() % 2 == 1 { runs.push(0); }
    runs.iter().map(|&r| r as f64 * x.screen_pitch as f64).collect()
}
fn hex(c: u32) -> String { format!("#{:02x}{:02x}{:02x}", c & 255, (c >> 8) & 255, (c >> 16) & 255) }   // colorrefHex

#[derive(Default)]
struct Hdr {
    screen: Option<Vec<String>>,   // colors.screen (色の表が読めたとき)
    ext: Option<Vec<String>>,      // colors.ext
    ext_print: Option<Vec<String>>,   // 【追加 0.12991】SXF の色の印刷の表 (読めない色は "")
    width100: bool,
    width_div: f64,
    layer_names: Vec<Vec<u16>>,
    group_names: Vec<Vec<u16>>,
    end: i64,
    ev: Ev,
    pen_mm: Option<Vec<f64>>,
    pen_ext_mm: Option<Vec<f64>>,
    line_types: BTreeMap<u32, Vec<f64>>,
    order: Option<(i32, i32, bool)>,
    order_keys: (i32, i32),   // レイヤ順・線色順の印刷 (1 順・-1 逆順・0 無)。ソリッドの順 6 で使う
    text_bg: Option<(i32, f64)>,
    views: Option<Vec<(f64, f64, f64, Option<i32>)>>,
    random: Option<Vec<(u32, i32, i32, i32, i32)>>,   // 形・画面の振幅・ピッチ・プリンタの振幅・ピッチ
    dash_print: f64,
    screen_dash: Vec<(String, Vec<f64>)>,
    unit_mm: f64,   // 【追加 0.12991】プリンタの値 1 の用紙の mm (1/100 mm 単位は 1/32、ドット単位は 25.4/dpi。分からなければ 0)
    point_mm: Option<Vec<f64>>,
    point_ext_mm: Option<Vec<f64>>,
    point_on: (bool, bool),   // 実点を指定の半径で描く (画面, 印刷)
    print: Option<(bool, bool, bool, Vec<String>)>,   // カラー印刷・グレー出力・表示のみレイヤを出力しない・プリンタ出力色 (読めない色は "")
    d25mm: Option<bool>,
}

fn read_header(b: &[u8], utf8: bool, warns: &mut Vec<(String, String, bool)>) -> Hdr {   // 見出しを読む (壊れていれば警告を warns に足す)
    let mut info = Hdr { end: -1, ..Default::default() };
    let mut r = Rd { b, pos: 0, utf8, ev: Ev::default(), flag: 0, reread: false };
    if let Err(e) = header_body(&mut r, &mut info) { warn(warns, "JwwReader.readHeader", &e, false); }
    info
}
/// 見出しのグループ 1 つぶんのバイト数 (プロテクトの欄は版 212 以上。仕様書 1B.2)
fn group_size(ver: i32) -> i64 { if ver >= 212 { 148 } else { 80 } }
fn header_body(r: &mut Rd, info: &mut Hdr) -> R<()> {   // 見出しの本体を読む (位置 8 から)
    r.pos = 8;
    let ver = r.i32()?;
    // 「版 N 以上だけの欄」は仕様書 1B のとおり。65 より古い版は見本が無い
    if ver >= 65 { r.cstring(true)?; }
    r.i32()?; r.i32()?;
    r.pos += 16 * group_size(ver);
    if ver >= 212 { for _ in 0..20 { r.i32()?; } }
    // 線描画の最大幅の欄は版 212 以上だけ (仕様書 1B.2)。無いときは単位の指定なしと同じ
    let max_draw = if ver >= 212 { r.i32()? } else { 0 };
    let width100 = max_draw < 0;
    let width_div = if max_draw < 0 { if max_draw >= -100 { -(max_draw as f64) } else { 100.0 } } else { 0.0 };
    if ver >= 60 { for _ in 0..2 { r.f64()?; } }
    if ver >= 202 { r.f64()?; r.i32()?; }
    if ver >= 62 { r.i32()?; for _ in 0..5 { r.f64()?; } }
    if ver < 64 { info.ev = r.ev; return Ok(()); }   // レイヤ名も無い
    let mut names: Vec<Vec<u16>> = Vec::with_capacity(272);
    for _ in 0..(16 * 16 + 16) { names.push(r.cstring(false)?); }
    // 版 2.00 より前は、この先の日影・画面の表示・線種などの欄が無いか並びが違うので、レイヤ名まで使う
    if ver < 200 {
        info.layer_names = names[..256].to_vec();
        info.group_names = names[256..].to_vec();
        info.ev = r.ev;
        return Ok(());
    }
    r.f64()?; r.f64()?; r.i32()?; r.f64()?;
    if ver >= 300 { r.f64()?; r.f64()?; }
    info.d25mm = Some(r.i32()? != 0);
    let mut views: Vec<(f64, f64, f64, Option<i32>)> = Vec::new();
    for _ in 0..2 { let s = r.f64()?; let x = r.f64()?; let y = r.f64()?; views.push((s, x, y, None)); }
    if ver >= 300 { for _ in 0..8 { let s = r.f64()?; let x = r.f64()?; let y = r.f64()?; let g = r.i32()?; views.push((s, x, y, Some(g))); } }
    else { for _ in 0..4 { let s = r.f64()?; let x = r.f64()?; let y = r.f64()?; views.push((s, x, y, None)); } }
    info.views = Some(views);
    let (mut moji_bg, mut moji_pad) = (0i32, 0f64);
    if ver >= 300 { r.f64()?; r.f64()?; r.f64()?; r.i32()?; r.f64()?; r.f64()?; moji_pad = r.f64()?; moji_bg = r.i32()?; }
    for _ in 0..11 { r.f64()?; }
    let ok = |c: i32| (c as u32) <= 0xFF_FFFF;
    let mut screen: Vec<String> = Vec::new();
    for _ in 0..=9 {
        let c = r.i32()?; r.i32()?;
        if !ok(c) { return Ok(()); }
        screen.push(hex(c as u32));
    }
    info.screen = Some(screen);
    info.width100 = width100;
    info.width_div = width_div;
    info.layer_names = names[..256].to_vec();
    info.group_names = names[256..].to_vec();
    info.ev = r.ev;
    let mut dpi = 0.0f64;
    let mut flags: Vec<i32> = Vec::new();
    let pattern = |r: &mut Rd| -> R<Pat> { let p = r.i32()? as u32; let unit = r.i32()?; let sp = r.i32()?; let pp = r.i32()?; Ok(Pat { pattern: p, unit, screen_pitch: sp, printer_pitch: pp }) };
    let mut ten_mm: Vec<f64> = Vec::new();
    let mut pens: Option<Vec<i32>> = Some(Vec::new());
    {
        let mut prt: Vec<String> = Vec::new();
        for _ in 0..=9 { let c = r.i32()?; pens.as_mut().unwrap().push(r.i32()?); ten_mm.push(r.f64()?); prt.push(if ok(c) { hex(c as u32) } else { String::new() }); }
        let mut std: Vec<Pat> = Vec::new();
        for _ in 0..8 { std.push(pattern(r)?); }
        let mut rand: Vec<(u32, i32, i32, i32, i32)> = Vec::new();
        for _ in 0..5 { let p = r.i32()? as u32; let wide = r.i32()?; let pitch = r.i32()?; let pw = r.i32()?; let pp = r.i32()?; rand.push((p, wide, pitch, pw, pp)); }
        let mut dbl: Vec<Pat> = Vec::new();
        for _ in 0..4 { dbl.push(pattern(r)?); }
        let plausible = std.iter().chain(dbl.iter()).all(|x| (1..=32).contains(&x.unit));
        if !plausible { pens = None; }
        if plausible {
            for (i, x) in std.iter().enumerate() { info.line_types.insert(2 + i as u32, pattern_mm(x)); }
            for (i, x) in dbl.iter().enumerate() { info.line_types.insert(16 + i as u32, pattern_mm(x)); }
            // 【追加 0.12991】Jw_cad の画面は、点線・鎖線の模様を画面の画素で描く (1 ビット = 画面のピッチの画素。拡大しても同じ長さ。画面で確かめた)
            const NAMES: [&str; 12] = ["JWW_DOT1", "JWW_DOT2", "JWW_DOT3", "JWW_CHAIN1", "JWW_CHAIN2", "JWW_CHAIN3", "JWW_CHAIN4", "JWW_AUX", "JWW_W6", "JWW_W7", "JWW_W8", "JWW_W9"];
            for (name, x) in NAMES.iter().zip(std.iter().chain(dbl.iter())) {
                if !(1..=100).contains(&x.screen_pitch) { continue; }
                let px = screen_runs(x);
                if !px.is_empty() { info.screen_dash.push((name.to_string(), px)); }
            }
            if rand.iter().all(|x| x.1 >= 0 && x.1 <= 50 && x.2 >= 1 && x.2 <= 200) { info.random = Some(rand); }
        }
        for _ in 0..11 { flags.push(r.i32()?); }
        if plausible { info.print = Some((flags[5] == 1, flags[9] == 1, (flags[10] as u32) % 10 == 1, prt)); }
        if plausible && (flags[2] as u32) < 100 && (moji_bg as u32) < 1000 {
            // 【変更】仕様書 8.5 (版17): 0 は指定なし。1 以上は v = (値 − 1) を 100 で割った余り。v ≧ 10 で文字を最後に描き、v の一の位が白抜き
            //   (1 = 字の輪郭、2 = 文字の範囲)。増寸法は −1〜10 mm の外なら 0。textBg の mode は今までの値 (2 = 輪郭、3 = 範囲)
            let v = if moji_bg > 0 { (moji_bg - 1) % 100 } else { 0 };
            info.order = Some((flags[2] % 10, flags[2] / 10, v >= 10));
            let key = |f: i32| if f == 1 || f == -1 { f } else { 0 };
            info.order_keys = (key(flags[6]), key(flags[7]));
            let way = v % 10;
            if way == 1 || way == 2 { info.text_bg = Some((way + 1, if (-1.0..=10.0).contains(&moji_pad) { moji_pad } else { 0.0 })); }
            // 【変更 0.13871】画面は 0 番、印刷は 1 番 (前は 1 番を画面にも使っていた。Jw_cad の画面で確かめた)
            if (flags[0] != 0 || flags[1] != 0) && ten_mm.iter().all(|v| v.is_finite() && *v >= 0.0 && *v <= 100.0) { info.point_mm = Some(ten_mm.clone()); info.point_on = (flags[0] != 0, flags[1] != 0); }
        }
    }
    let mut ext: Option<Vec<String>> = None;
    if ver >= 420 {
        dpi = if (10..=19).contains(&flags[10]) { 300.0 } else if (20..=29).contains(&flags[10]) { 600.0 } else { 0.0 };
        for _ in 0..5 { r.i32()?; }
        for _ in 0..9 { r.f64()?; }
        r.i32()?; r.i32()?;
        let mut e: Vec<String> = Vec::new();
        let mut good = true;
        for _ in 0..=256 {
            let c = r.i32()?; r.i32()?;
            if !ok(c) { good = false; break; }
            e.push(hex(c as u32));
        }
        ext = if good { Some(e) } else { None };
        info.ext = ext.clone();
    }
    // 【追加 0.12991】点線・鎖線の 1 ビットとランダム線の振幅・ピッチの長さ (仕様書 5.3)。1/100 mm 単位は値 ÷ 32 mm、ドット単位は値 × 25.4 ÷ dpi。
    //   dpi が分からないドット単位の図面は、点線は ÷ 32 のまま、ランダム線は画面の値を画素で使う (0.12941 までと同じ)
    info.unit_mm = if width100 { 1.0 / 32.0 } else if dpi > 0.0 { 25.4 / dpi } else { 0.0 };
    // 【変更 0.12991】画面の点線・鎖線の 1 ビットは、どの単位の図面も プリンタのピッチ ÷ 32 mm の長さのままにする (ドット単位の図面で粗い破線にならないように)。
    //   印刷だけ ピッチ × 25.4 ÷ dpi にする (dash_print は画面の長さに掛ける倍率。仕様書 5.3)
    info.dash_print = if !width100 && dpi > 0.0 { 25.4 * 32.0 / dpi } else { 1.0 };
    let to_mm = |w: i32| -> f64 {
        let w = w as f64;
        if w > 0.0 && w <= PEN_WIDTH_MAX { if width100 { w / width_div } else if dpi != 0.0 { w * 25.4 / dpi } else { 0.0 } } else { 0.0 }
    };
    // 【追加 0.13031】版 600 より古い図面は dpi の欄が無い。ドット単位の図面の基本の線色 1〜9 の幅は 300 dpi と見なす
    //   (推測。同じ図面から直接作った PDF 1 件で、太さの比が合い、600 dpi より近かった。点線・ランダム線の長さは変えない)
    let old_dots = ver < 600 && dpi == 0.0 && !width100;
    if let Some(p) = &pens {
        info.pen_mm = Some(p.iter().enumerate().map(|(n, &w)| if old_dots && (1..=9).contains(&n) && w > 0 && w as f64 <= PEN_WIDTH_MAX { w as f64 * 25.4 / 300.0 } else { to_mm(w) }).collect());
    }
    if ver >= 420 && ext.is_some() {
        let mut ext_w: Vec<i32> = Vec::new();
        let mut ext_ten: Vec<f64> = Vec::new();
        let mut ext_c: Vec<String> = Vec::new();
        for _ in 0..=256 { r.cstring(true)?; let c = r.i32()?; ext_c.push(if ok(c) { hex(c as u32) } else { String::new() }); ext_w.push(r.i32()?); ext_ten.push(r.f64()?); }
        info.ext_print = Some(ext_c);
        if info.point_mm.is_some() && ext_ten.iter().all(|v| v.is_finite() && *v >= 0.0 && *v <= 100.0) { info.point_ext_mm = Some(ext_ten); }
        let mut sxf_p: Vec<Pat> = Vec::new();
        for _ in 0..33 { sxf_p.push(pattern(r)?); }
        // 【変更 0.14351】SXF の線種の区間の長さ (mm) は、画面にも印刷にも使わない (仕様書 5.6)。ここは読み飛ばすだけ
        for _ in 0..33 {
            r.cstring(true)?;
            r.i32()?;
            for _ in 0..10 { r.f64()?; }
        }
        // 【変更 0.13031】拡張線色の幅の欄は、ドット単位の図面でも 値 ÷ 100 mm (既定の 18 はほぼ確か、ほかの値は推測)。dpi は基本の線色だけに当てる
        info.pen_ext_mm = Some(ext_w.iter().map(|&w| if width100 { to_mm(w) } else if w > 0 && w as f64 <= PEN_WIDTH_MAX { w as f64 / 100.0 } else { 0.0 }).collect());
        // 【変更 0.14351】SXF の線種 31〜46 はファイルの値を使わず決まった模様、47〜62 はファイルの模様 (仕様書 5.6)。
        //   印刷は 1 ビット = プリンタのピッチ ÷ 32 mm (線幅の単位によらない)。画面は、定義済みが 1 ビット = 1 画素、利用者定義は画面のピッチの画素
        for n in 1..33 {
            let p = match SXF_PATTERNS.get(n - 1) {
                Some(&(pattern, unit, printer_pitch)) => Pat { pattern, unit, screen_pitch: 1, printer_pitch },
                None => Pat { ..sxf_p[n] },
            };
            let mm = pattern_mm(&p);
            if mm.len() >= 2 { info.line_types.insert(30 + n as u32, mm); }
            if !(1..=100).contains(&p.screen_pitch) { continue; }
            let px = screen_runs(&p);
            if !px.is_empty() { info.screen_dash.push((format!("JWW_SXF{n}"), px)); }
        }
        {   // 【変更 0.12451】版 4.20 から同じ並び (0.12421 までは版 7.00 だけ)。図形の無い版 4.20・6.00 の図面も見出しの終わりから件数 0 を読める
            let n = (10 * 28 + 32 + 16 + 4 + 48) as i64;
            if n > r.remaining() { return Err(E::Fmt(MSG_EOF.into())); }
            r.pos += n;
            info.end = r.pos;
        }
    }
    Ok(())
}

/// ParseWarn.skip・cut に渡す知らせ (where, 文, 切れているか)
fn warn(warns: &mut Vec<(String, String, bool)>, where_: &str, e: &E, cut: bool) {
    let msg = match e { E::Range => MSG_RANGE.to_string(), E::Fmt(m) | E::User(m) => m.clone() };
    warns.push((where_.into(), msg, cut));
}

// ---- 図形 (前の TS の JwwReader.readBody・parseEntityInto・readCDataBase) ----
/// 【追加 0.13261】DOS 版の図面 (JWC・JWK) の「Jw_cad の画面の色」。補助線色 (9) は Windows 版の画面の淡い桃色 (画面で確かめた)。
/// 見出しに画面の色を持たない形式なので、Windows 版が開いたときの色にする
fn jwc_screen(k: u32) -> Option<String> { if k == 9 { Some("#ff80ff".into()) } else { SCREEN_COLORS.get(k as usize).map(|s| s.to_string()) } }
/// 図形の属性 (EntityProperties にするもの)
#[derive(Clone, PartialEq)]
struct Prop { layer: u32, color: String, lt: String, lw: f64, screen: Option<String>, pen_attr: u32, pen: u32, late: bool }   // late: 画面の色を線色の番号の後に持たせた (ソリッドの任意色。前の TS の欄の順)

struct Doc<'a> {   // JWW を図形の並びにする作業の状態
    r: Rd<'a>,
    hdr: Option<Hdr>,
    layer_keys: Vec<Vec<u16>>,       // 見出しのレイヤ名から作ったレイヤの名前 (256 個。JWS は空)
    keys: Vec<Vec<u16>>,             // 図形が使うレイヤの名前 (番号で引く)
    key_at: FxMap<Vec<u16>, u32>,
    lg: Vec<(u32, u32)>,             // layerGroupOf (名前の番号 → グループ、最初に出た順)
    lg_seen: Vec<bool>,
    layer_id: [Option<u32>; 256],   // layerKey を引いた組の番号
    props: Vec<Prop>,
    prop_at: FxMap<(u32, String, String, u64, Option<String>, u32, u32, bool), u32>,
    ops: Vec<f64>,
    warns: Vec<(String, String, bool)>,
    mfc_count: u32,
    mfc_at: FxMap<u32, Vec<u8>>,     // クラスの番号 → 名前 (MfcClassTracker)
    in_block: bool,                  // 部分図の中の図形を読んでいる (設定の文字を除くのは図形の一覧だけ)
    keep_flag: bool,                 // 線種の 0x40 の位を除かない (部分図を置くレコード)
    wide_bit: bool,                  // 【追加】部分図を置くレコードの線幅の欄の 0x8000 ([文字も倍率]。仕様書 3・8A.1)
}
fn hex_up(n: u32) -> String { format!("{n:X}") }   // 大文字の 16 進にする
fn push_str_u16(out: &mut Vec<u16>, s: &str) { out.extend(s.encode_utf16()); }   // 文字列を UTF-16 にして足す

/// evenSpread: 末尾を「・」で埋めた文字なら「・」を除いた字数 (UTF-16)。残りが空・空白 (半角・全角) だけなら None
fn even_spread(t: &[u16]) -> Option<usize> {
    let mut n = t.len();
    while n > 0 && t[n - 1] == 0x30FB { n -= 1; }
    if n == t.len() && n > 0 && t[n - 1] == 0xFF65 { n -= 1; }   // 【追加 0.12991】末尾の半角の中点 1 つ (仕様書 8.4)
    if n == t.len() || n == 0 || t[..n].iter().all(|&c| c == 0x20 || c == 0x3000) { return None; }
    Some(n)
}
/// JS の正規表現の \s
pub(crate) fn js_space(c: u16) -> bool { matches!(c, 0x09..=0x0D | 0x20 | 0xA0 | 0x1680 | 0x2000..=0x200A | 0x2028 | 0x2029 | 0x202F | 0x205F | 0x3000 | 0xFEFF) }
/// jw_cad の設定の文字か (/^[A-Za-z][A-Za-z0-9_]*\s*=\s*-?[\d.]+$/)
fn is_setting(t: &[u16]) -> bool {
    let alpha = |c: u16| (0x41..=0x5A).contains(&c) || (0x61..=0x7A).contains(&c);
    let mut i = 0;
    if t.is_empty() || !alpha(t[0]) { return false; }
    i += 1;
    while i < t.len() && (alpha(t[i]) || (t[i] >= 0x30 && t[i] <= 0x39) || t[i] == 0x5F) { i += 1; }
    while i < t.len() && js_space(t[i]) { i += 1; }
    if i >= t.len() || t[i] != 0x3D { return false; }
    i += 1;
    while i < t.len() && js_space(t[i]) { i += 1; }
    if i < t.len() && t[i] == 0x2D { i += 1; }
    let st = i;
    while i < t.len() && ((t[i] >= 0x30 && t[i] <= 0x39) || t[i] == 0x2E) { i += 1; }
    i > st && i == t.len()
}

impl<'a> Doc<'a> {
    fn key_id(&mut self, k: Vec<u16>) -> u32 {   // キー k の番号を返す (無ければ表に足す)
        if let Some(&i) = self.key_at.get(&k) { return i; }
        let i = self.keys.len() as u32;
        self.key_at.insert(k.clone(), i);
        self.keys.push(k);
        i
    }
    /// layerKey: 図形のレイヤの名前 (見出しの名前が無ければ 16 進の番号)。layerGroupOf に覚える
    fn layer_key(&mut self, g: u32, l: u32) -> u32 {
        let slot = if g < 16 && l < 16 { Some((g * 16 + l) as usize) } else { None };
        if let Some(id) = slot.and_then(|s| self.layer_id[s]) { return id; }   // 一度引いた組は名前を写さない
        let k = if g < 16 && l < 16 && !self.layer_keys.get((g * 16 + l) as usize).is_none_or(|x| x.is_empty()) {
            self.layer_keys[(g * 16 + l) as usize].clone()
        } else {
            let mut v = Vec::new();
            push_str_u16(&mut v, &format!("{}-{}", hex_up(g), hex_up(l)));
            v
        };
        let id = self.key_id(k);
        if self.lg_seen.len() <= id as usize { self.lg_seen.resize(id as usize + 1, false); }
        if !self.lg_seen[id as usize] { self.lg_seen[id as usize] = true; self.lg.push((id, g)); }
        if let Some(s) = slot { self.layer_id[s] = Some(id); }
        id
    }
    fn text(&self, u: &[u16]) -> (f64, f64) { crate::text_push_u16(u) }   // UTF-16 の文字を文字の置き場へ入れて (位置, 長さ) を返す
    fn class_name(&self, k: &[u8]) -> String { k.iter().map(|&c| c as char).collect() }   // String.fromCharCode(...bytes)
    /// readMfcClassTag。Some(名前) か None (空のオブジェクト)
    fn class_tag(&mut self) -> R<Option<Vec<u8>>> {
        let tag = self.r.u16()?;
        if tag == 0xFFFF {
            self.r.u16()?;
            let n = self.r.u16()? as i64;
            let name = self.r.bytes(n)?.to_vec();
            self.mfc_at.insert(self.mfc_count, name.clone());
            self.mfc_count += 2;
            return Ok(if name.is_empty() { None } else { Some(name) });   // 名前の空のクラスは空のオブジェクトと同じに飛ばす (前の TS の !className)
        }
        let big: u32 = if tag == 0x7FFF { self.r.i32()? as u32 } else { ((tag & 0x8000) << 16) | (tag & 0x7FFF) };
        if big & 0x8000_0000 != 0 {
            let pid = big & 0x7FFF_FFFF;
            if pid == 0 { return Ok(None); }
            let name = match self.mfc_at.get(&pid) { Some(n) if !n.is_empty() => n.clone(), _ => return Err(E::Fmt(format!("JWW: 覚えていないクラスの番号 {pid}"))) };
            self.mfc_count += 1;
            return Ok(Some(name));
        }
        if big == 0 { return Ok(None); }
        Err(E::Fmt(format!("JWW: 既に読んだオブジェクトへの参照 {big} (Jw_cad は書かない)")))
    }
    /// readCDataBase。属性の表の番号と (線種の BYTE, 線色の番号)
    fn base(&mut self, version: i32, is_text: bool) -> R<(u32, u32, u32)> {
        if version >= 20 { self.r.i32()?; }
        let line_style = self.r.u8()?;
        let color_num = self.r.u16()?;
        let mut width = if version >= 351 { self.r.u16()? } else { 0 };
        if self.keep_flag { self.wide_bit = width & 0x8000 != 0; width &= 0x7FFF; }   // 【追加】0x8000 は線幅でない
        let layer_num = self.r.u16()?;
        let group_num = self.r.u16()?;
        self.r.flag = if version >= 20 { self.r.u16()? } else { 0 };
        let pen = if color_num >= 100 { color_num - 100 } else { color_num };
        let mut lw = PEN_MM.get(pen as usize).copied().unwrap_or(0.18);
        if let Some(h) = &self.hdr {
            let hp = if color_num >= 100 { h.pen_ext_mm.as_ref().and_then(|v| v.get((color_num - 100) as usize)).copied() } else { h.pen_mm.as_ref().and_then(|v| v.get(color_num as usize)).copied() };
            if let Some(hp) = hp && hp > 0.0 { lw = hp; }
            // 【追加 0.13031】円周ソリッド (111) の任意色 (色番号 10) の線幅は線色 1 の幅 (仕様書では推測)
            if line_style == 111 && color_num == 10 && let Some(w) = h.pen_mm.as_ref().and_then(|v| v.get(1)).copied() && w > 0.0 { lw = w; }
            if !is_text && width > 0 && h.screen.is_some() && h.width100 { lw = width as f64 / if h.width_div != 0.0 { h.width_div } else { 100.0 }; }
        }
        // 【追加 0.12991】線種の 0x40 の位は線の種類でなく属性の旗 (仕様書 2)。部分図を置くレコードだけは旗ごと持つ (レイヤの扱いに使う)。
        //   100 (点コードの点)・101 以上 (円のソリッド) は線種の番号なので除かない
        let lt_no = if !self.keep_flag && (0x41..=0x63).contains(&line_style) { line_style & !0x40 } else { line_style };
        let lt = self.line_type_name(lt_no);
        let mut screen: Option<String> = None;
        // 【変更 0.12991】線色 101〜116 は SXF の決まった色 (ファイルの表は使わない)。117 からは表の色: 印刷は印刷の表、画面は画面の表 (仕様書 6A)
        let color: String = if color_num >= 100 && (1..=16).contains(&pen) {
            SXF_COLORS[pen as usize - 1].to_string()
        } else if color_num >= 100 && pen >= 17 {
            let hdr = self.hdr.as_ref().filter(|h| h.screen.is_some());
            let at = |t: Option<&Vec<String>>| t.and_then(|e| e.get(pen as usize)).filter(|c| !c.is_empty()).cloned();
            let (sc, pc) = (at(hdr.and_then(|h| h.ext.as_ref())), at(hdr.and_then(|h| h.ext_print.as_ref())));
            screen = sc.clone();
            pc.or(sc).unwrap_or_else(|| "#000000".to_string())
        } else if color_num >= 100 {   // 100 ちょうど (線色 0 の扱い) は今までどおり
            self.hdr.as_ref().filter(|h| h.screen.is_some()).and_then(|h| h.ext.as_ref()).and_then(|e| e.first()).filter(|c| !c.is_empty()).cloned().unwrap_or_else(|| "#000000".to_string())
        } else {
            let mut c = PRINT_COLORS.get(pen as usize).map_or_else(|| "#000000".into(), |s| s.to_string());
            if let Some((true, _, _, pc)) = self.hdr.as_ref().and_then(|h| h.print.as_ref()) && (1..=8).contains(&pen) && !pc[pen as usize].is_empty() { c = pc[pen as usize].clone(); }
            let sc = self.hdr.as_ref().and_then(|h| h.screen.as_ref());
            screen = match sc { Some(s) => s.get(pen as usize).cloned(), None => SCREEN_COLORS.get(pen as usize).map(|s| s.to_string()) };
            c
        };
        let layer = self.layer_key(group_num, layer_num);
        let screen = match screen { Some(s) if s != color => Some(s), _ => None };
        let lt = if is_text { String::new() } else { lt };
        let key = (layer, color.clone(), lt.clone(), lw.to_bits(), screen.clone(), lt_no, color_num, false);
        let id = match self.prop_at.get(&key) {
            Some(&i) => i,
            None => {
                let i = self.props.len() as u32;
                self.props.push(Prop { layer, color, lt, lw, screen, pen_attr: lt_no, pen: color_num, late: false });
                self.prop_at.insert(key, i);
                i
            }
        };
        Ok((id, line_style, color_num))
    }
    /// lineTypeName: 線種の番号から名前 (SXF 対応線種 30〜62 は見出しに形があるものだけ)
    fn line_type_name(&self, n: u32) -> String {
        let base = match n { 2 => "JWW_DOT1", 3 => "JWW_DOT2", 4 => "JWW_DOT3", 5 => "JWW_CHAIN1", 6 => "JWW_CHAIN2", 7 => "JWW_CHAIN3", 8 => "JWW_CHAIN4", 9 => "JWW_AUX", 16 => "JWW_W6", 17 => "JWW_W7", 18 => "JWW_W8", 19 => "JWW_W9", crate::cad::jww::jwc_doc::SCALE_STYLE => "JWC_SCALE", _ => "" };
        if !base.is_empty() { return base.into(); }
        if (30..=62).contains(&n) && let Some(h) = &self.hdr && h.line_types.contains_key(&n) { return format!("JWW_SXF{}", n - 30); }
        String::new()
    }
    fn sen(&mut self, v: i32) -> R<[f64; 5]> {   // 共通の部分 (番号 p) と 4 つの数を読んで [p, a, b, c, d] にする
        let (p, _, _) = self.base(v, false)?;
        let a = self.r.f64()?; let b = self.r.f64()?; let c = self.r.f64()?; let d = self.r.f64()?;
        Ok([p as f64, a, b, c, d])
    }
    /// parseCDataMoji と buildText の形の決め方 (【変更 0.9902】大きさ・裏返し・斜体・縦字・均等割付・終点までの長さは部品が決める)
    fn moji(&mut self, v: i32, sunpou: bool) -> R<()> {
        let (p, _, _) = self.base(v, true)?;
        let flag = self.r.flag;
        let mut nums = [0f64; 9];
        for i in 0..4 { nums[i] = self.r.f64()?; }
        if v >= 20 { nums[4] = self.r.i32()? as f64; }
        for i in 5..7 { nums[i] = self.r.f64()?; }
        if v >= 20 { nums[7] = self.r.f64()?; }
        nums[8] = self.r.f64()?;
        let mut font = if v >= 40 { self.r.cstring(true)? } else { Vec::new() };
        let text = self.r.cstring(false)?;
        // 【追加 0.13681】読み直した文字は、記録の終点 (化けた字の長さに合っている) まで広げず、字の自然な長さで描く
        let reread = self.r.reread;
        let [mut sx, mut sy, mut ex, mut ey, kind, size_x, size_y, spacing, rot] = nums;
        // 縦字 (属性のフラグの 0x20。書体名の頭の「@」も縦字として扱い、書体名からは外す)
        let vert = flag & 0x20 != 0 || font.first() == Some(&0x40);
        let by_flag = flag & 0x20 != 0 && font.first() != Some(&0x40);   // 【追加 0.12871】書体名の「@」の縦字は今までどおり
        if font.first() == Some(&0x40) { font.remove(0); }
        // 大きさは絶対値、マイナスは裏返し (2 左右・4 上下)。高さが無ければ幅、それも無ければ 2.5
        let mirror = (if size_x < 0.0 { 2.0 } else { 0.0 }) + (if size_y < 0.0 { 4.0 } else { 0.0 });
        let ax = size_x.abs();
        let mut h = size_y.abs();
        if !(h > 0.0) { h = ax; }
        if !(h > 0.0) { h = 2.5; }
        // 版 20 より古い図面は始点と終点が字の上の線。字の高さだけ下へ移して基準線にする (仕様書 1B.5)
        if v < 20 {
            let a = rot * PI / 180.0;
            let (dx, dy) = (crate::cad::common::acis::sin(a) * h, -crate::cad::common::acis::cos(a) * h);
            sx += dx; ex += dx; sy += dy; ey += dy;
        }
        // 斜体 +10000・太字 +20000
        let st = ((kind as i32 as u32) / 10000) as f64;
        let style = if (1.0..=3.0).contains(&st) { st } else { 0.0 };
        // 均等割付 (末尾を「・」で埋めた文字。縦字では使わない)。始点と終点が同じなら使わない
        let fit = if vert || reread { None } else { even_spread(&text) };
        let fit = if fit.is_some() && (ex != sx || ey != sy) { fit } else { None };
        let wf = if ax > 0.0 && ax / h > 0.1 && ax / h < 10.0 { ax / h } else { 1.0 };
        // jw_cad が y=-1000 に置く設定の文字 (「Printer_Orientation = 0」など) は図形の一覧から除く (描かない・範囲に入れない)
        if !self.in_block && sy == -1000.0 && is_setting(match fit { Some(n) => &text[..n], None => &text }) {
            // 2.5D の文字の印があれば、その文字だけは前と同じく 2.5D の文字に数える
            if flag & 0x8000 != 0 { let (tp, tl) = self.text(&text); self.ops.extend_from_slice(&[OP_D25, p as f64, sx, sy, tp, tl]); }
            return Ok(());
        }
        // 【変更 0.12991】JWW・JWS の文字は始点から、大きさと間隔どおりの長さで描く (終点まで広げたり詰めたりしない。Jw_cad の画面で確かめた)
        let dist = crate::cad::common::acis::hypot2(ex - sx, ey - sy);
        let end = 0.0;
        let (fp, fl) = self.text(&font);
        let (tp, tl) = self.text(&text);
        // 【変更 0.9941】文字の形は代入の欄の並びで返す (前の TS と同じ順。jww_text.rs)
        use crate::cad::jww::text::*;
        let mut sets: Vec<f64> = Vec::new();
        let mut n = 0u32;
        if mirror != 0.0 { sets.extend_from_slice(&[SET_MIRROR, mirror]); n += 1; }
        if style as u32 & 1 != 0 { sets.extend_from_slice(&[SET_OBLIQUE, 15.0]); n += 1; }
        if style as u32 & 2 != 0 { sets.push(SET_BOLD); n += 1; }
        if let Some(k) = fit {
            let (fp2, fl2) = self.text(&text[..k]);
            sets.extend_from_slice(&[SET_TXT, fp2, fl2, SET_HA, 5.0, SET_ALIGN, ex, ey, SET_WF, wf]);
            n += 4;
        } else {
            let mut push = |u: &[u16]| crate::text_push_u16(u);
            n += shape(&mut sets, &text, ax, h, spacing, end, rot, vert, true, &|p| Some(self.print_color(p as usize)).filter(|c| !c.is_empty()).unwrap_or("#000000").to_string(),
                &|p| self.screen_color(p as usize).map(String::from), &mut push);
        }
        if by_flag { sets.push(SET_UPRIGHT); n += 1; }
        if fit.is_none() && dist > 0.0 && !reread { sets.extend_from_slice(&[SET_END, dist]); n += 1; }
        // 【変更 0.10021】印: 1 = 2.5D の文字、2 = 埋め込み文字 (jww/image.rs の has_embed)
        let marks = (if flag & 0x8000 != 0 { 1.0 } else { 0.0 }) + if crate::cad::jww::image::has_embed(&text) { 2.0 } else { 0.0 }
            + if flag & 0x80C0 != 0 { 4.0 } else { 0.0 };   // 【追加】部分図の中で大きさを変えない文字 (仕様書 8A.1)
        self.ops.extend_from_slice(&[OP_TEXT, p as f64, sx, sy, h, rot, marks, fp, fl, tp, tl, if sunpou { 1.0 } else { 0.0 }, n as f64]);
        self.ops.extend_from_slice(&sets);
        Ok(())
    }
    /// parseCDataTen。描く点なら並びに足す (仮点は足さない)。印つきでない点を足さないなら only_marker
    fn ten(&mut self, v: i32, only_marker: bool) -> R<()> {
        let (p, style, pen) = self.base(v, false)?;
        let x = self.r.f64()?; let y = self.r.f64()?;
        let kariten = if v >= 22 { self.r.i32()? } else { 0 };
        let mut pmm = 0.0;
        if let Some(h) = &self.hdr && let Some(pm) = &h.point_mm {
            let mm = if pen >= 100 { h.point_ext_mm.as_ref().and_then(|v| v.get((pen - 100) as usize)).copied() } else { pm.get(pen as usize).copied() };
            if let Some(mm) = mm && mm > 0.0 { pmm = mm; }
        }
        // 点コードの欄は、版 252 ではすべての点に、版 300 以上では線種 100 の点にだけある (仕様書 1B.5)
        let extra = if v == 252 || (v >= 300 && style == 100) { Some((self.r.i32()?, self.r.f64()?, self.r.f64()?)) } else { None };
        if style == 100 && let Some((code, rad, scale)) = extra {
            if kariten != 0 { return Ok(()); }
            // 点コードの付いた点 (tenMarker): 矢印 1〜11 は向きの cos・sin、点マーカー −1〜−7 は角度 (度)。ほかは点
            let a = if rad.is_finite() { rad } else { 0.0 };
            if (1..=11).contains(&code) { self.ops.extend_from_slice(&[OP_MARK, p as f64, x, y, code as f64, crate::cad::common::acis::cos(a), crate::cad::common::acis::sin(a), 0.0, scale, pmm]); }
            else if (-7..=-1).contains(&code) { self.ops.extend_from_slice(&[OP_MARK, p as f64, x, y, code as f64, 0.0, 0.0, a * 180.0 / PI, scale, pmm]); }
            else { self.ops.extend_from_slice(&[OP_POINT, p as f64, x, y, pmm]); }
            return Ok(());
        }
        if kariten == 0 && !only_marker { self.ops.extend_from_slice(&[OP_POINT, p as f64, x, y, pmm]); }
        Ok(())
    }
    /// parseEntityInto
    fn entity(&mut self, name: &[u8], v: i32) -> R<()> {
        match name {
            b"CDataSunpou" => {
                self.base(v, false)?;
                if v < 22 { return Ok(()); }   // 版 22 より古い寸法は共通の先頭だけ
                let l = self.sen(v)?;
                self.ops.push(OP_LINE); self.ops.extend_from_slice(&l);
                self.moji(v, true)?;
                if v >= 420 {
                    self.r.u16()?;
                    for _ in 0..2 {
                        let l = self.sen(v)?;
                        if l[1] != l[3] || l[2] != l[4] { self.ops.push(OP_LINE); self.ops.extend_from_slice(&l); }
                    }
                    for i in 0..4 { if i < 2 { self.ten(v, true)?; } else { let n = self.ops.len(); self.ten(v, true)?; self.ops.truncate(n); } }
                }
                Ok(())
            }
            b"CDataSen" => { let l = self.sen(v)?; self.ops.push(OP_LINE); self.ops.extend_from_slice(&l); Ok(()) }
            b"CDataMoji" => self.moji(v, false),
            b"CDataEnko" => {
                let (p, _, _) = self.base(v, false)?;
                let mut a = [0f64; 7];
                for x in a.iter_mut() { *x = self.r.f64()?; }
                let full = self.r.i32()?;
                self.enko(p, a[0], a[1], a[2], a[3], a[4], a[5], a[6], full != 0);
                Ok(())
            }
            b"CDataBlock" => {
                self.keep_flag = true;
                let head = self.base(v, false);
                self.keep_flag = false;
                let (p, _, _) = head?;
                let mut a = [0f64; 5];
                for x in a.iter_mut() { *x = self.r.f64()?; }
                let idx = self.r.i32()?;
                self.ops.extend_from_slice(&[OP_INSERT, p as f64, a[0], a[1], a[2], a[3], a[4] * 180.0 / PI, idx as f64, if self.wide_bit { 1.0 } else { 0.0 }]);
                Ok(())
            }
            b"CDataTen" => self.ten(v, false),
            b"CDataSolid" => {
                let (mut p, style, pen) = self.base(v, false)?;
                let mut a = [0f64; 8];
                for x in a.iter_mut() { *x = self.r.f64()?; }
                // 線色 10 (任意色) の RGB (COLORREF)。jw_cad の画面の色にしたときに使う
                if pen == 10 { let c = self.r.i32()? as u32; if c <= 0xFF_FFFF { p = self.prop_screen(p, format!("#{:02x}{:02x}{:02x}", c & 255, (c >> 8) & 255, (c >> 16) & 255)); } }
                self.solid(p, if v < 226 { 1 } else { style }, &a);   // 版 226 より古いソリッドは線種 1 として扱う
                Ok(())
            }
            _ => Err(E::Fmt(format!("JWW の知らない図形の種類です: {}", self.class_name(name)))),
        }
    }
    /// penPalette: 線色 0〜9 の印刷向けの色 (カラー印刷ならプリンタ出力色) と画面の色 (見出しの画面の色)
    /// 印刷の色の i 番目 (見出しの 1〜8 の色を優先。無ければ空)。文字ごとに色の表を作らない
    fn print_color(&self, i: usize) -> &str {
        if (1..=8).contains(&i) {
            if let Some((true, _, _, pc)) = self.hdr.as_ref().and_then(|h| h.print.as_ref()) { if let Some(c) = pc.get(i).filter(|c| !c.is_empty()) { return c; } }
        }
        PRINT_COLORS.get(i).map_or("", |c| c)
    }
    /// 画面の色の i 番目
    fn screen_color(&self, i: usize) -> Option<&str> {
        match self.hdr.as_ref().and_then(|h| h.screen.as_ref()) { Some(s) => s.get(i).map(|c| c.as_str()), None => SCREEN_COLORS.get(i).copied() }
    }
    /// 属性に jw_cad の画面の色を持たせた属性 (ソリッドの任意色)
    fn prop_screen(&mut self, id: u32, hex: String) -> u32 {
        let mut q = self.props[id as usize].clone();
        if q.screen.is_none() { q.late = true; }
        q.screen = Some(hex);
        let key = (q.layer, q.color.clone(), q.lt.clone(), q.lw.to_bits(), q.screen.clone(), q.pen_attr, q.pen, q.late);
        if let Some(&i) = self.prop_at.get(&key) { return i; }
        let i = self.props.len() as u32;
        self.props.push(q);
        self.prop_at.insert(key, i);
        i
    }
    /// enkoOutline: 円・円弧・楕円の外形 (角度は弧度)
    fn enko(&mut self, p: u32, cx: f64, cy: f64, r: f64, sa: f64, arc: f64, rot: f64, ecc: f64, full: bool) {
        let circle = (ecc - 1.0).abs() < 1e-6;
        if full {
            if circle { self.ops.extend_from_slice(&[OP_CIRCLE, p as f64, cx, cy, r]); }
            else { self.ops.extend_from_slice(&[OP_ELLIPSE, p as f64, cx, cy, r * crate::cad::common::acis::cos(rot), r * crate::cad::common::acis::sin(rot), ecc, 0.0, 2.0 * PI]); }
        } else if circle {
            // 負の開き (時計回り) は始まりと終わりを入れ替える
            let norm = |d: f64| ((d % 360.0) + 360.0) % 360.0;
            let mut s = norm((sa + rot) * 180.0 / PI);
            let mut e = norm((sa + arc + rot) * 180.0 / PI);
            if arc < 0.0 { std::mem::swap(&mut s, &mut e); }
            self.ops.extend_from_slice(&[OP_ARC, p as f64, cx, cy, r, s, e]);
        } else {
            self.ops.extend_from_slice(&[OP_ELLIPSE, p as f64, cx, cy, r * crate::cad::common::acis::cos(rot), r * crate::cad::common::acis::sin(rot), ecc, if arc < 0.0 { sa + arc } else { sa }, if arc < 0.0 { sa } else { sa + arc }]);
        }
    }
    /// buildSolid: 角はファイルの順 (p1, p2, p4, p3)。線種 101 以上は円のソリッド。角が 2 点に重なったものは線
    fn solid(&mut self, p: u32, style: u32, a: &[f64; 8]) {
        if style >= 101 { return self.circle_solid(p, style, a[0], a[1], a[2], a[3], a[4], a[5], a[6], a[7]); }
        let q = [(a[0], a[1]), (a[2], a[3]), (a[4], a[5]), (a[6], a[7])];
        let mut v: Vec<(f64, f64)> = Vec::new();
        for c in q { if v.is_empty() || c.0 != v[v.len() - 1].0 || c.1 != v[v.len() - 1].1 { v.push(c); } }
        if v.len() > 1 && v[0].0 == v[v.len() - 1].0 && v[0].1 == v[v.len() - 1].1 { v.pop(); }
        if v.len() == 2 { self.ops.extend_from_slice(&[OP_LINE, p as f64, v[0].0, v[0].1, v[1].0, v[1].1]); return; }
        self.ops.extend_from_slice(&[OP_SOLID, p as f64, a[0], a[1], a[2], a[3], a[6], a[7], a[4], a[5]]);
    }
    /// circleSolid: 円のソリッドを塗りの多角形にする (線種 101 全円・扇形・弓形・外側円弧、105・106 円環)。ほかは外形の線
    fn circle_solid(&mut self, p: u32, style: u32, cx: f64, cy: f64, r: f64, ecc: f64, rot: f64, sa: f64, arc: f64, kind: f64) {
        // 【変更 0.12991】形の指定は幅で見る (仕様書 4: 10 以上は全円、4 より大きく 6 未満は弓形)
        let full = (style == 101 && kind >= 10.0) || arc.abs() >= 2.0 * PI - 1e-9;
        if !(r > 0.0) || !(ecc > 0.0) || (style != 101 && style != 105 && style != 106) {
            return self.enko(p, cx, cy, r, sa, arc, rot, ecc, if style >= 110 { kind >= 10.0 || full } else { full });
        }
        let (cs, sn) = (crate::cad::common::acis::cos(rot), crate::cad::common::acis::sin(rot));
        let at = |rx: f64, ry: f64, t: f64, k: f64| {
            let x = rx * k * crate::cad::common::acis::cos(t);
            let y = ry * k * crate::cad::common::acis::sin(t);
            (cx + x * cs - y * sn, cy + x * sn + y * cs)
        };
        let sweep = if full { 2.0 * PI } else { arc };
        let nn = (sweep.abs() / (2.0 * PI) * 128.0).ceil();
        let n = if nn.is_nan() { f64::NAN } else { nn.max(8.0) };   // Math.max (NaN は NaN)
        let curve = |rx: f64, ry: f64| {
            let mut pts = Vec::new();
            let mut i = 0.0;
            while i <= n { if !(full && i == n) { pts.push(at(rx, ry, sa + sweep * i / n, 1.0)); } i += 1.0; }
            pts
        };
        let outer = curve(r, r * ecc);
        let loops: Vec<Vec<(f64, f64)>> = if style == 105 || style == 106 {
            let ri = kind;
            let riy = if style == 106 { r * ecc - (r - ri) } else { ri * ecc };
            let inner = if ri > 0.0 && riy > 0.0 { curve(ri, riy) } else { Vec::new() };
            if full { if !inner.is_empty() { vec![outer, inner] } else { vec![outer] } }
            else {
                let mut o = outer;
                if !inner.is_empty() { o.extend(inner.into_iter().rev()); } else { o.push((cx, cy)); }
                vec![o]
            }
        } else if full || (kind > 4.0 && kind < 6.0) {
            vec![outer]
        } else if kind == -1.0 && crate::cad::common::acis::cos(sweep / 2.0) > 1e-6 {
            let mut o = outer;
            o.push(at(r, r * ecc, sa + sweep / 2.0, 1.0 / crate::cad::common::acis::cos(sweep / 2.0)));
            vec![o]
        } else {
            let mut o = vec![(cx, cy)];   // 扇形 (仕様に無い種類もここ)
            o.extend(outer);
            vec![o]
        };
        self.ops.extend_from_slice(&[OP_HATCH, p as f64, loops.len() as f64]);
        for l in &loops {
            self.ops.push(l.len() as f64);
            for &(x, y) in l { self.ops.push(x); self.ops.push(y); }
        }
    }
    /// jwwSkip: ファイルの終わりを越えて読もうとした (切れた JWW) ときは「途中で切れている」
    fn skip(&mut self, where_: &str, e: &E) {
        let cut = matches!(e, E::Range) && self.r.pos + 8 >= self.r.len();
        if cut { self.warns.push((where_.into(), MSG_CUT.into(), true)); } else { warn(&mut self.warns, where_, e, false); }
    }
    /// readBody の読み (図形の一覧・部分図・画像)。画像は (名前, 位置, 長さ)
    fn body(&mut self, version: i32, count: u32, with_images: bool) -> Vec<(Vec<u16>, usize, usize)> {
        let mut list_done = true;
        for _ in 0..count {
            let name = match self.class_tag() { Ok(n) => n, Err(e) => { self.skip("JwwReader.readMfcClassTag", &e); list_done = false; break; } };
            let Some(name) = name else { continue; };
            if let Err(e) = self.entity(&name, version) { self.skip("JwwReader.parseEntityInto", &e); list_done = false; break; }
        }
        self.ops.push(OP_MAIN_END);
        let blocks_done = self.blocks(version);
        let mut images = Vec::new();
        if version >= 630 && list_done && blocks_done && with_images
            && let Err(e) = self.images(&mut images) { warn(&mut self.warns, "JwwReader.readImageList", &e, false); }
        images
    }
    fn blocks(&mut self, version: i32) -> bool {   // ブロックの表を読む (読めたか)
        if version < 20 { return true; }   // 部分図の一覧は版 20 以上
        if self.r.remaining() < 2 { return false; }
        match self.blocks_body(version) { Ok(d) => d, Err(e) => { self.skip("JwwReader.parseBlockDefinitions", &e); false } }
    }
    fn blocks_body(&mut self, version: i32) -> R<bool> {   // ブロックの表の本体を読む
        let b_cnt = self.r.count()?;
        if b_cnt > 0 && b_cnt < 0xFFFF && self.r.remaining() >= 4 && self.r.peek_u32(self.r.pos)? == 0xFFFF_0000 { self.r.pos += 2; }
        for _ in 0..b_cnt {
            let Some(cls) = self.class_tag()? else { continue; };
            if cls != b"CDataList" { return Ok(false); }
            self.base(version, false)?;
            let b_num = self.r.i32()?;
            self.r.i32()?;
            // 作った時刻 (CTime)。【修正 0.12451】64 ビットの時刻で書く図面は DWORD 0x8000000A の印に続けて 8 バイト。0.12421 までは印だけを時刻と読み、
            //   続く 8 バイトの分ずれて部分図を全部落としていた
            if self.r.i32()? as u32 == TIME64_MARK { self.r.bytes(8)?; }
            let name = if version >= 61 { self.r.cstring(false)? } else { Vec::new() };
            let n_cnt = self.r.count()?;
            let (np, nl) = self.text(&name);
            let mark = self.ops.len();
            self.ops.extend_from_slice(&[OP_BLOCK, np, nl, b_num as f64]);
            let mut done = true;
            self.in_block = true;
            for _ in 0..n_cnt {
                let c = match self.class_tag() { Ok(c) => c, Err(e) => { self.ops.truncate(mark); self.in_block = false; return Err(e); } };
                let Some(c) = c else { continue; };
                if let Err(e) = self.entity(&c, version) { self.skip("JwwReader.blockEntity", &e); done = false; break; }
            }
            self.in_block = false;
            self.ops.push(OP_BLOCK_END);
            if !done { return Ok(false); }
        }
        Ok(true)
    }
    fn images(&mut self, out: &mut Vec<(Vec<u16>, usize, usize)>) -> R<()> {   // 画像の並びを読んで out に足す
        if self.r.remaining() < 4 { return Ok(()); }
        let n = self.r.i32()? as u32;
        if n > IMAGE_ENTRIES { return Err(E::Fmt(format!("JWW: 同梱画像の個数がありえません: {n}"))); }
        for _ in 0..n {
            let name = self.r.cstring(false)?;
            let size = self.r.i32()? as u32 as i64;
            let at = self.r.pos as usize;
            self.r.bytes(size)?;
            out.push((name, at, size as usize));
        }
        Ok(())
    }
}

/// layerKeys: 見出しのレイヤ名・グループ名からレイヤの名前 (「0-1 外形線 (平面)」)
fn layer_keys(layer_names: &[Vec<u16>], group_names: &[Vec<u16>]) -> Vec<Vec<u16>> {
    let mut out: Vec<Vec<u16>> = Vec::with_capacity(256);
    let mut seen: FxMap<Vec<u16>, ()> = FxMap::default();
    let trim = |u: Option<&Vec<u16>>| -> String { u.map_or_default(|x| js_trim(&String::from_utf16_lossy(x)).to_string()) };
    for g in 0..16u32 {
        for l in 0..16u32 {
            let ln = trim(layer_names.get((g * 16 + l) as usize));
            let gn = trim(group_names.get(g as usize));
            let mut k = format!("{}-{}", hex_up(g), hex_up(l));
            if !ln.is_empty() { k.push(' '); k.push_str(&ln); }
            if !gn.is_empty() { let _ = write!(k, " ({gn})"); }
            let mut u: Vec<u16> = k.encode_utf16().collect();
            if seen.contains_key(&u) { push_str_u16(&mut u, &format!(" #{}", g * 16 + l)); }
            seen.insert(u.clone(), ());
            out.push(u);
        }
    }
    out
}

/// 1 回の読み (parseAs・parseJwsAs) の結果
struct Pass<'a> { d: Doc<'a>, ev: Ev, meta: Json, err: Option<(&'static str, String)> }

fn new_doc(b: &[u8], utf8: bool) -> Doc<'_> {   // バイト列 b から空の Doc を作る
    Doc { r: Rd { b, pos: 0, utf8, ev: Ev::default(), flag: 0, reread: false }, hdr: None, layer_keys: Vec::new(), keys: Vec::new(), key_at: FxMap::default(), lg: Vec::new(), lg_seen: Vec::new(), layer_id: [None; 256], props: Vec::new(), prop_at: FxMap::default(), ops: Vec::new(), warns: Vec::new(), mfc_count: 1, mfc_at: FxMap::default(), in_block: false, keep_flag: false, wide_bit: false }
}
fn err_of(e: E) -> (&'static str, String) {   // エラーを (JS の種類名, メッセージ) にする
    match e { E::Range => ("RangeError", "Offset is outside the bounds of the DataView".into()), E::Fmt(m) => ("FormatError", m), E::User(m) => ("UserError", m) }
}
fn json_strs(j: &mut Json, v: &[Vec<u16>]) { j.raw("["); for s in v { j.sep(); j.str(&String::from_utf16_lossy(s)); } j.raw("]"); }   // 文字の並びを JSON の配列で書く
fn json_keys(j: &mut Json, d: &Doc, ids: &[u32]) { j.raw("["); for &i in ids { j.sep(); j.str(&String::from_utf16_lossy(&d.keys[i as usize])); } j.raw("]"); }   // キーの番号の並びを JSON の配列 (キーの文字) で書く

/// parseJwsAs
fn pass_jws(b: &[u8], utf8: bool) -> Pass<'_> {
    let mut d = new_doc(b, utf8);
    let mut meta = Json::new();
    let mut head = vec![0.0; 1];   // 【変更 0.10022】文字の高さの直しの倍率 (0.10021 までは保存時の表示の数 0)
    let r: R<()> = (|| {
        if b.len() < 452 { return Err(E::Fmt("JWS: 見出し (452 バイト) の途中で終わっています".into())); }
        d.r.pos = 200;
        let hv = d.r.i32()?;
        if hv < 200 { return Err(E::User(format!("この版の JWS (図形登録のファイル) は読めません: {hv}"))); }   // Jw_cad は版の範囲を調べず、この値の版の規則で本体を読む (JWS 仕様書)。200 より小さい値は読まない
        let ox = d.r.f64()?; let oy = d.r.f64()?;
        let mut scales = [0f64; 16];
        for s in scales.iter_mut() { *s = d.r.f64()?; }
        let mut version = hv;
        let mut at: i64 = 452;
        if d.r.peek_u16(at)? == 0xFFFF { at += 4; }
        at += 2;
        if at + 6 <= d.r.len() && d.r.peek_u16(at)? == 0xFFFF {
            let sch = d.r.peek_u16(at + 2)? as i32;
            if [230, 351, 420, 600, 700].contains(&sch) { version = sch; }
        }
        d.r.pos = 452;
        let count = d.r.count()?;
        head.push(ox); head.push(oy);
        head.extend_from_slice(&scales);
        meta.k("jws").num(hv as f64).k("version").num(version as f64);
        let before = d.warns.len();
        let images = d.body(version, count, false);
        let _ = images;
        // 【追加 0.12901】版 230 は本体が版 230 の JWW と同じ並びのときだけ開く (読み残しや読めない記録があれば断る)
        if hv == 230 && d.warns.len() > before { return Err(E::User(format!("この版の JWS (図形登録のファイル) は読めません: {hv}"))); }
        d.ops = crate::cad::jww::image::place_images(std::mem::take(&mut d.ops), &[]);   // 【追加 0.10021】
        head[0] = crate::cad::jww::image::text_scale(&d.ops);   // 【追加 0.10022】文字の高さの直しの倍率 (0 は直さない)
        Ok(())
    })();
    let err = r.err().map(err_of);
    let mut ops = head;
    ops.append(&mut d.ops);
    d.ops = ops;
    let ev = d.r.ev;
    Pass { d, ev, meta, err }
}

/// parseAs
fn pass_jww(b: &[u8], utf8: bool) -> Pass<'_> {
    let mut d = new_doc(b, utf8);
    let mut meta = Json::new();
    let mut head: Vec<f64> = vec![0.0];
    let r: R<()> = (|| {
        let hdr = read_header(b, utf8, &mut d.warns);
        d.r.ev.add(&hdr.ev);
        d.layer_keys = layer_keys(&hdr.layer_names, &hdr.group_names);
        // 見出しから決めたもの (描く側・属性の欄が使う)
        meta.k("hdr").raw("{");
        meta.k("groupNames"); json_strs(&mut meta, &hdr.group_names);
        meta.k("screen");
        match &hdr.screen { Some(s) => { meta.raw("["); for c in s { meta.sep().str(c); } meta.raw("]"); } None => { meta.raw("null"); } }
        if let Some((color, gray, nod, pc)) = &hdr.print {
            meta.k("print").raw("{").k("color").raw(if *color { "true" } else { "false" }).k("gray").raw(if *gray { "true" } else { "false" }).k("noDispOnly").raw(if *nod { "true" } else { "false" }).k("printColors").raw("[");
            for c in pc { meta.sep().str(c); }
            meta.raw("]}");
        }
        if let Some((f, s, t)) = hdr.order { meta.k("order").raw("{").k("first").num(f as f64).k("solidOrder").num(s as f64).k("textLast").raw(if t { "true" } else { "false" });
            if s == 6 { meta.k("byLayer").num(hdr.order_keys.0 as f64).k("byColor").num(hdr.order_keys.1 as f64); }
            meta.raw("}"); }
        if let Some((m, p)) = hdr.text_bg { meta.k("textBg").raw("{").k("mode").num(m as f64).k("pad").num(p).raw("}"); }
        if let Some(rl) = &hdr.random {
            meta.k("randomLines").raw("[");
            for (p, w, pi, pw, pp) in rl {
                meta.sep().raw("{").k("pattern").num(*p as f64).k("wide").num(*w as f64).k("pitch").num(*pi as f64);
                if hdr.unit_mm > 0.0 && (1..=1000).contains(pw) && (1..=10000).contains(pp) { meta.k("ampMm").num(*pw as f64 * hdr.unit_mm).k("stepMm").num(*pp as f64 * hdr.unit_mm); }
                meta.raw("}");
            }
            meta.raw("]");
        }
        if hdr.dash_print > 0.0 && hdr.dash_print != 1.0 { meta.k("dashPrint").num(hdr.dash_print); }
        if let Some(x) = hdr.d25mm { meta.k("d25mm").raw(if x { "true" } else { "false" }); }
        if hdr.point_on.0 { meta.k("pointScreen").raw("true"); }   // 【追加 0.13871】画面・印刷で実点を指定の半径で描く図面
        if hdr.point_on.1 { meta.k("pointPrint").raw("true"); }
        if !hdr.screen_dash.is_empty() {
            meta.k("screenDash").raw("{");
            for (n, v) in &hdr.screen_dash { meta.key(n).raw("["); for x in v { meta.sep().num(x.abs()); } meta.raw("]"); }
            meta.raw("}");
        }
        meta.k("lineTypes").raw("{");
        for (n, v) in &hdr.line_types { meta.key(&n.to_string()).raw("["); for x in v { meta.sep().num(*x); } meta.raw("]"); }
        meta.raw("}");
        meta.raw("}");
        // 【変更 0.10022】保存時の表示などは並びの頭に置かず、用紙の範囲にして JSON の marks で返す (jww/image.rs の view_marks)
        let views: Option<Vec<(f64, f64, f64)>> = hdr.views.as_ref().map(|v| v.iter().map(|&(s, x, y, _)| (s, x, y)).collect());
        let hdr_end = hdr.end;
        d.hdr = Some(hdr);
        let magic = d.r.bytes(8)?;
        if magic != b"JwwData." { return Err(E::Fmt("JWW ファイルではありません (頭が JwwData. ではない)".into())); }
        let version = d.r.i32()?;
        if version < 1 { return Err(E::Fmt("JWW の版の番号が正しくありません".into())); }
        let memo = if version >= 65 { d.r.cstring(false)? } else { Vec::new() };
        let paper = d.r.i32()?;
        let write_group = d.r.i32()?;
        meta.k("version").num(version as f64).k("paper").num(paper as f64).k("memo").str(&String::from_utf16_lossy(&memo));
        if let (Some(v), Some((w, h))) = (&views, crate::cad::jww::image::paper_size(paper)) { meta.k("marks"); crate::cad::jww::image::view_marks(&mut meta, v, w, h); }
        // 【追加 0.11258】用紙の大きさと名前 (0.11257 までは jww.ts の paperSize の表)。用紙の無い版 (5〜7・12 以上) は出さない
        if let Some((w, h)) = crate::cad::jww::image::paper_size(paper) { meta.k("pw").num(w).k("ph").num(h).k("pn").str(crate::cad::jww::image::paper_name(paper)); }
        let base = d.r.pos;
        let mut scales = [1.0f64; 16];
        let mut hidden: Vec<u32> = Vec::new();
        let mut disp_only: Vec<u32> = Vec::new();
        for g in 0..16u32 {
            let gp = base + g as i64 * group_size(version);
            let (lay_at, lay_step) = if version >= 212 { (20, 8) } else { (16, 4) };
            if let Ok(s) = d.r.peek_f64(gp + 8) { scales[g as usize] = if s > 0.0 && s < 1_000_000.0 && !s.is_nan() { s } else { 1.0 }; }
            let st: R<()> = (|| {
                let g_state = d.r.peek_u32(gp)?;
                let write_lay = d.r.peek_u32(gp + 4)?;
                for l in 0..16u32 {
                    let l_state = d.r.peek_u32(gp + lay_at + l as i64 * lay_step)?;
                    let is_write = g as i32 == write_group && l == write_lay;
                    if (g_state == 0 && g as i32 != write_group) || (l_state == 0 && !is_write) { let k = d.layer_key(g, l); if !hidden.contains(&k) { hidden.push(k); } }
                    else if !is_write && ((g_state == 1 && g as i32 != write_group) || l_state == 1) { let k = d.layer_key(g, l); disp_only.push(k); }
                }
                Ok(())
            })();
            if let Err(e) = st { warn(&mut d.warns, "JwwReader.layerState", &e, false); }
        }
        meta.k("scales").raw("["); for s in &scales { meta.sep().num(*s); } meta.raw("]");
        meta.k("hidden"); json_keys(&mut meta, &d, &hidden);
        meta.k("dispOnly"); json_keys(&mut meta, &d, &disp_only);
        d.r.pos = base + 16 * group_size(version);
        let entity_start = jww_first_class_of(b);
        let mut entity_count: i64 = -1;
        let len = d.r.len();
        if hdr_end > 0 && hdr_end + 2 <= len && (entity_start < 0 || entity_start >= hdr_end + 2) {
            d.r.pos = hdr_end;
            let n = d.r.count()?;
            let class_next = |r: &Rd| r.remaining() >= 2 && r.peek_u16(r.pos).is_ok_and(|w| w == 0xFFFF);
            if n > 0 && class_next(&d.r) { entity_count = n as i64; }
            else if n == 0 && d.r.remaining() >= 2 {
                let at = d.r.pos;
                let m = d.r.count()?;
                if m == 0 || class_next(&d.r) { entity_count = 0; }
                d.r.pos = at;
            }
        }
        // 【追加 0.12991】版 4.20 より前の図形 0 個の図面: 図形の記録が 1 つも無く、終わりが FF FF と 0 の 6 バイト (件数 0・部分図 0 個。Jw_cad は空の図面として開く)
        if entity_count < 0 && entity_start < 0 && version < 420 && b.ends_with(&[0xFF, 0xFF, 0, 0, 0, 0, 0, 0]) {
            entity_count = 0;
            d.r.pos = len - 4;
        }
        if entity_count < 0 {
            if entity_start < 0 { return Err(E::Fmt("JWW の図形の記録の始まりが見つかりません".into())); }
            entity_count = read_mfc_count(&mut d.r, entity_start)? as i64;
        }
        let images = d.body(version, entity_count as u32, true);
        // 【追加 0.10021】画像を置く文字を画像の枠に (同梱画像の名前で中身を引く)
        let names: Vec<Vec<u16>> = images.iter().map(|x| x.0.clone()).collect();
        d.ops = crate::cad::jww::image::place_images(std::mem::take(&mut d.ops), &names);
        head[0] = crate::cad::jww::image::text_scale(&d.ops);   // 【追加 0.10022】文字の高さの直しの倍率 (0 は直さない)
        meta.k("images").raw("[");
        for (name, at, n) in &images { let (p, l) = d.text(name); meta.sep().raw("[").num(p).raw(",").num(l).raw(",").num(*at as f64).raw(",").num(*n as f64).raw("]"); }
        meta.raw("]");
        Ok(())
    })();
    let err = r.err().map(err_of);
    let mut ops = head;
    ops.append(&mut d.ops);
    d.ops = ops;
    let ev = d.r.ev;
    Pass { d, ev, meta, err }
}

/// readMfcCount: クラスの印の前の件数 (WORD か、FF FF に続く DWORD)
fn read_mfc_count(r: &mut Rd, tag_pos: i64) -> R<u32> {
    if tag_pos >= 6 {
        r.pos = tag_pos;
        let rest = r.remaining() as f64;
        r.pos = tag_pos - 6;
        let escape = r.u16()?;
        let wide = r.i32()? as u32;
        if escape == 0xFFFF && wide >= 0xFFFF && wide as f64 <= rest / 16.0 { return Ok(wide); }
        if escape == 0xFFFF && wide > 0 && wide < 0xFFFF && wide as f64 <= rest / 16.0 && (wide >> 16) == 0 {
            r.pos = tag_pos - 2;
            if r.u16()? == 0 { return Ok(wide); }
        }
    }
    r.pos = tag_pos - 2;
    r.u16()
}

/// 図形のクラスの印 (FF FF・スキーマ・名前) の一番前 (0 より後ろ) の位置 (findMfcClassTag を 7 つの名前で)。無ければ -1
fn jww_first_class_of(b: &[u8]) -> i64 {
    let n = b.len();
    let mut best: i64 = -1;
    for name in KINDS.iter() {
        let limit = n as i64 - 6 - name.len() as i64;
        let mut found: i64 = -1;
        let mut i: i64 = 0;
        while i < limit {
            let u = i as usize;
            if b[u] == 0xFF && b[u + 1] == 0xFF && u16::from_le_bytes([b[u + 4], b[u + 5]]) as usize == name.len() && &b[u + 6..u + 6 + name.len()] == *name { found = i; break; }
            i += 1;
        }
        if found > 0 && (best == -1 || found < best) { best = found; }
    }
    best
}

/// JWW・JWS を読む (JwwReader.parse)。まず CP932 で読み、文字列がどれも UTF-8 らしければ UTF-8 で読み直す。
/// 結果は RESULT (JSON)・OUT_F64 (図形の並び)・OUT_TEXT (文字列)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn jww_read(p: *const u8, n: usize) { unsafe {
    let b = bytes(p, n);
    let is_jws = b.len() >= 8 && &b[..8] == b"JwsData.";
    let run = |utf8: bool| { crate::text_clear(); if is_jws { pass_jws(b, utf8) } else { pass_jww(b, utf8) } };
    let mut pass = run(false);
    let mut utf8 = false;
    if pass.err.is_none() && prefers_utf8(&pass.ev) {
        let again = run(true);
        if again.err.is_none() { pass = again; utf8 = true; }
    }
    let d = &pass.d;
    let mut j = Json::new();
    j.raw("{");
    if let Some((c, m)) = &pass.err { j.k("err").raw("[").str(c).raw(",").str(m).raw("]"); }
    j.k("utf8").raw(if utf8 { "true" } else { "false" });
    j.k("warns").raw("[");
    for (w, m, c) in &d.warns { j.sep().raw("[").str(w).raw(",").str(m).raw(",").raw(if *c { "true" } else { "false" }).raw("]"); }
    j.raw("]");
    j.raw(&pass.meta.s);   // meta は「,"名前":値」の並び
    j.k("keys"); json_strs(&mut j, &d.keys);
    j.k("lg").raw("["); for (k, g) in &d.lg { j.sep().raw("[").num(*k as f64).raw(",").num(*g as f64).raw("]"); } j.raw("]");
    j.k("props").raw("[");
    for p in &d.props {
        j.sep().raw("[").num(p.layer as f64).raw(",").str(&p.color).raw(",").str(&p.lt).raw(",").num(p.lw).raw(",");
        match &p.screen { Some(s) => { j.str(s); } None => { j.raw("null"); } }
        j.raw(",").num(p.pen_attr as f64).raw(",").num(p.pen as f64);
            if p.late { j.raw(",1"); }
            j.raw("]");
    }
    j.raw("]}");
    crate::set_result(j.s.into_bytes());
    crate::OUT_F64 = std::mem::take(&mut pass.d.ops);
}}

// =================================================================================================
// 【追加 0.9942】DOS 版 Jw_cad (JWC・JWK、jwc_doc.rs) の図形を JWW と同じ図形の並び (OP_*)・属性の表・レイヤの名前にする道具。
//   0.9941 までの jwc.ts の toDocument (props・enkoOutline・文字の組み方) を写した。色・線幅・線種の名前は JWW の既定の表
// =================================================================================================
pub(crate) struct JwcOut { d: Doc<'static>, gl: Vec<(u32, u32)>, pen_mm: [f64; 6] }   // DOS 版の図形を JWW と同じ並びで受け取る所 (gl は図形ごとのグループとレイヤ)
impl JwcOut {
    /// layer_names はレイヤ名 256 個 (16 × グループ + レイヤ)、group_names はグループ名 16 個 (前後の空白は layerKeys が除く)
    pub(crate) fn new(layer_names: &[Vec<u16>], group_names: &[Vec<u16>]) -> Self {
        let mut d = new_doc(&[], false);
        d.layer_keys = layer_keys(layer_names, group_names);
        JwcOut { d, gl: Vec::new(), pen_mm: [0.0; 6] }
    }
    /// 【追加】JWC のペン番号 1〜6 の印刷の線の太さ (mm。0 は使わない)
    pub(crate) fn pens(&mut self, mm: [f64; 6]) { self.pen_mm = mm; }
    /// jwc.ts の props (見出しの無い JWW と同じ色・線幅。線種は with_type のときだけ)
    pub(crate) fn prop(&mut self, g: u32, l: u32, color: u32, style: u32, with_type: bool) -> u32 {
        let layer = self.d.layer_key(g, l);
        if self.gl.len() <= layer as usize { self.gl.resize(layer as usize + 1, (0, 0)); }
        self.gl[layer as usize] = (g, l);
        let print = PRINT_COLORS.get(color as usize).map_or_else(|| "#000000".into(), |s| s.to_string());
        let lt = if with_type { self.d.line_type_name(style) } else { String::new() };
        let mut lw = PEN_MM.get(color as usize).copied().unwrap_or(0.18);
        if let Some(&w) = (color as usize).checked_sub(1).and_then(|n| self.pen_mm.get(n)) && w > 0.0 { lw = w; }
        let screen = jwc_screen(color).filter(|s| *s != print);
        let key = (layer, print.clone(), lt.clone(), lw.to_bits(), screen.clone(), style, color, false);
        if let Some(&i) = self.d.prop_at.get(&key) { return i; }
        let i = self.d.props.len() as u32;
        self.d.props.push(Prop { layer, color: print, lt, lw, screen, pen_attr: style, pen: color, late: false });
        self.d.prop_at.insert(key, i);
        i
    }
    pub(crate) fn line(&mut self, p: u32, x1: f64, y1: f64, x2: f64, y2: f64) { self.d.ops.extend_from_slice(&[OP_LINE, p as f64, x1, y1, x2, y2]); }   // 線の命令を出力に足す
    pub(crate) fn point(&mut self, p: u32, x: f64, y: f64) { self.d.ops.extend_from_slice(&[OP_POINT, p as f64, x, y, 0.0]); }   // 点の命令を出力に足す
    /// enkoOutline (角度は弧度)
    pub(crate) fn enko(&mut self, p: u32, cx: f64, cy: f64, r: f64, sa: f64, arc: f64, rot: f64, ecc: f64, full: bool) { self.d.enko(p, cx, cy, r, sa, arc, rot, ecc, full); }
    /// 1 行の文字 (高さ h・角度 rot の度・書体なし)。形は cad/jww/text.rs の shape (色は既定の表)
    pub(crate) fn text(&mut self, p: u32, x: f64, y: f64, h: f64, rot: f64, line: &[u16], size_x: f64, spacing: f64, end: f64, special: bool, vert: bool) {
        let (tp, tl) = crate::text_push_u16(line);
        let mut sets: Vec<f64> = Vec::new();
        let print = |k: u32| PRINT_COLORS.get(k as usize).map_or_else(|| "#000000".into(), |s| s.to_string());
        let screen = jwc_screen;
        let mut push = |u: &[u16]| crate::text_push_u16(u);
        let mut n = crate::cad::jww::text::shape(&mut sets, line, size_x, h, spacing, end, rot, vert, special, &print, &screen, &mut push);
        if vert { sets.push(crate::cad::jww::text::SET_UPRIGHT); n += 1; }   // 【追加 0.12871】
        self.d.ops.extend_from_slice(&[OP_TEXT, p as f64, x, y, h, rot, 0.0, 0.0, 0.0, tp, tl, 0.0, n as f64]);
        self.d.ops.extend_from_slice(&sets);
    }
    /// レイヤの名前の番号ごとの (グループ, レイヤ)
    pub(crate) fn layer_of(&self, id: usize) -> (u32, u32) { self.gl[id] }
    pub(crate) fn key_count(&self) -> usize { self.d.keys.len() }   // 出した図形の鍵の数
    /// JSON に keys・props を足し (「,"keys":…,"props":…」)、図形の並びを返す
    pub(crate) fn finish(self, j: &mut Json) -> Vec<f64> {
        j.k("keys"); json_strs(j, &self.d.keys);
        j.k("props").raw("[");
        for p in &self.d.props {
            j.sep().raw("[").num(p.layer as f64).raw(",").str(&p.color).raw(",").str(&p.lt).raw(",").num(p.lw).raw(",");
            match &p.screen { Some(s) => { j.str(s); } None => { j.raw("null"); } }
            j.raw(",").num(p.pen_attr as f64).raw(",").num(p.pen as f64).raw("]");
        }
        j.raw("]");
        crate::cad::jww::image::place_images(self.d.ops, &[])   // 【追加 0.10021】画像を置く文字は枠に (JWC は画像の中身を持たない)
    }
}

// =================================================================================================
// 【追加 0.11258】線種の表 (0.11257 までの jww.ts の JwwReader.jwwLineTypes・lineTypeName の名前の表)。用紙の mm (正 = 線、負 = 空き)。
// 入力は見出しの線種 [個数, 種類ごとに (番号, 長さ, 値…)]。結果は RESULT の JSON {"JWW_DOT1":[…], …}
// =================================================================================================
fn lt_base(n: u32) -> &'static str {   // 線種の番号を線種の名前に (実線など、名前の無いものは空)
    match n { 2 => "JWW_DOT1", 3 => "JWW_DOT2", 4 => "JWW_DOT3", 5 => "JWW_CHAIN1", 6 => "JWW_CHAIN2", 7 => "JWW_CHAIN3", 8 => "JWW_CHAIN4", 9 => "JWW_AUX",
        16 => "JWW_W6", 17 => "JWW_W7", 18 => "JWW_W8", 19 => "JWW_W9", crate::cad::jww::jwc_doc::SCALE_STYLE => "JWC_SCALE", _ => "" }
}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn jww_line_types(p: *const f64, n: usize) { unsafe {   // JS から受け取った数の並びで線種の表 (JWW_DOT1 など既定つき) を作る
    let g: &[f64] = if n == 0 { &[] } else { std::slice::from_raw_parts(p, n) };
    let mut t: Vec<(String, Vec<f64>)> = vec![
        ("JWW_DOT1".into(), vec![1.0, -0.7]), ("JWW_DOT2".into(), vec![2.0, -1.0]), ("JWW_DOT3".into(), vec![4.0, -1.5]),
        ("JWW_CHAIN1".into(), vec![6.0, -1.0, 0.5, -1.0]), ("JWW_CHAIN2".into(), vec![10.0, -1.5, 1.0, -1.5]),
        ("JWW_CHAIN3".into(), vec![6.0, -1.0, 0.5, -1.0, 0.5, -1.0]), ("JWW_CHAIN4".into(), vec![10.0, -1.5, 1.0, -1.5, 1.0, -1.5]), ("JWW_AUX".into(), vec![0.5, -1.0]),
    ];
    // 倍長線種 6〜9 は一点鎖2・二点鎖1・二点鎖2・補助線種の 2 倍の長さ
    for (w, src) in [("JWW_W6", "JWW_CHAIN2"), ("JWW_W7", "JWW_CHAIN3"), ("JWW_W8", "JWW_CHAIN4"), ("JWW_W9", "JWW_AUX")] {
        let v: Vec<f64> = t.iter().find(|(k, _)| k == src).unwrap().1.iter().map(|x| x * 2.0).collect();
        t.push((w.into(), v));
    }
    let mut hdr: Vec<(u32, Vec<f64>)> = Vec::new();
    if !g.is_empty() {
        let mut i = 1;
        for _ in 0..g[0] as usize { let (k, l) = (g[i] as u32, g[i + 1] as usize); hdr.push((k, g[i + 2..i + 2 + l].to_vec())); i += 2 + l; }
    }
    // 見出しに線種の設定があれば置き換える (名前のある番号で、2 つ以上の値があるもの。SXF 対応線種 30〜62 は見出しに形があるものだけ)
    for (k, v) in &hdr {
        let name = if !lt_base(*k).is_empty() { lt_base(*k).to_string() } else if (30..=62).contains(k) { format!("JWW_SXF{}", k - 30) } else { String::new() };
        if name.is_empty() || v.len() < 2 { continue; }
        if let Some(e) = t.iter_mut().find(|(n, _)| *n == name) { e.1 = v.clone(); } else { t.push((name, v.clone())); }
    }
    let mut j = crate::base::jsutil::Json::new();
    j.raw("{");
    for (name, v) in &t { j.key(name).raw("["); for x in v { j.sep().num(*x); } j.raw("]"); }
    j.raw("}");
    crate::set_result(j.s.into_bytes());
}}
