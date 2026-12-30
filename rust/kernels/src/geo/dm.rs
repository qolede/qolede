// 【追加 0.9741】数値地形図データ (DM・拡張 DM) を読む。0.9731 までの src/cad-engine/dm.ts の DmReader (read・parse)・dmRecords・
// dmIsHead・looksLikeDm・dmiZone・dmZoneFromSheet・dmCodeName を移したもの。作者の依頼「DM・SIMA の読みを Rust/WebAssembly に移す」
// (2026-12-18) と方針「なるべく Rust/WebAssembly で。直すときに TS と Rust の両方を触らずに済むように」による。
//   規格: 作業規程の準則 付録 7 公共測量標準図式「数値地形図データファイル仕様」。1 レコード 84 バイトの固定長 (書式は FORTRAN の
//   A・I・X)。見本 (作者の手元の国土基本図の DM 5 つ) は全行 84 バイト・改行 CRLF・Shift_JIS で、インデックスレコード (I) は無く
//   図郭レコード (M) から始まっていた。
//   レコード:
//     I  インデックス (a) 座標系・計画機関名・図郭数など、(b) 図郭識別番号、(c) 使用分類コード ↔ 標準の分類コード
//     M  図郭 (a) 図郭識別番号・名称・地図情報レベル・修正回数、(b) 図郭の四隅の座標 (m)・座標値の単位、(c) 隣接図郭、
//        (d) 作成年月・測地成果識別コード、(e) 作業機関名・図郭座標の端数、(f) 撮影コース。(d)(e)(f) は修正のたびに足される
//     H  レイヤー・要素グループのヘッダー (分類コード・要素数)
//     E1 面・E2 線・E3 円・E4 円弧・E5 点・E6 方向・E7 注記・E8 属性 (要素レコード。直後に実データのレコードが続く)
//     G  グリッド・T 不整三角網 (TIN) のヘッダー
//   図郭の (c)(d)(e)(f) の並びは見本によって違った (隣接図郭の行が無い、(d) の撮影コースのレコード数と (f) の数が合わない)。
//   そこで M の後ろは、次の H・E・G・T・M までを図郭の見出しとして中身で見分ける。
//   座標は図郭の左下からの値で、単位は図郭 (b) の「座標値の単位」(1 = mm、10 = cm、999 = m)。X は北、Y は東 (測量の向き)。
//   図 (CadDocument) の座標は x = Y (東)、y = X (北) の m (絶対の平面直角座標)。
//   注記: 縦横区分・文字列の方向 (度)・字大・字隔 (0.1 mm、図上)・線号・文字列 (64 バイトずつ、続きは次のレコード)。
//     字大は図上の大きさなので、地上の大きさは 字大 × 地図情報レベル / 10000 (m)。
//   座標系は I の座標系 (系番号)、無ければ国土基本図の図郭番号 (先頭 2 桁が系。続く 2 文字の区画と図郭の座標が合うときだけ) で決める。
//   図形の handle は要素の番号 (0 から)。本体 (src/app/formats/geo/dm-view.ts) が handle で要素の属性を引く。図郭の枠は '-1'。
//
// JS との受け渡し (呼ぶ所は src/cad-engine/geo/dm.ts。JS は並びどおりに図形を作るだけで、読み方・値の計算はここにだけある):
//   dm_read(data, len, mode, limit): mode 0 = read (図郭の枠を付けない)、1 = parse (looksLikeDm を見て、図郭の枠・図郭名・レイヤーも)。
//     RESULT に JSON { meta, layers: [[名前, ACI]…] (parse のとき), lnames: [レイヤーの名前…], strs: [字…], warns: [[どこ, 何]…], err: [種類, 文] }、
//     OUT_F64 に図形の並び。meta の数で有限でないもの (要素の代表点 rx・ry の NaN) は null。
//   図形の並び: [種類, 属性の組, handle, レイヤーの番号, …]。属性の組が同じ図形は JS で 1 つの EntityProperties を分け合う (前の TS と同じ)
//     0 折れ線: 閉じる (0/1)・点の数 n・x y × n    1 点: x y    2 線: x1 y1 x2 y2    3 円: cx cy r
//     4 円弧: cx cy r 始まりの角 終わりの角 (度)    5 注記: x y 字の高さ 角度 縦書き (0/1) 字隔 幅 字の番号
//     6 図郭名: x y 字の高さ 字の番号    7 方向 (E6): 中心の点と、中心から向きへの線 (点と線の始まりは同じ Point2D)。x1 y1 x2 y2
//   数の欄の読みは JS の Number と同じ (js_num)。atan2・hypot は JS の Math を import して値を前と同じにする。
//   dm_looks(data, len) → 1/0 (looksLikeDm)、dmi_zone(data, len) → 系 (無ければ 0)、dm_code_name(code) → RESULT に名前 (UTF-8)。
use crate::geo::dm_codes::DM_CODE_NAMES;
use crate::base::jsutil::{ja_int, js_num_str, js_trim, js_ws, latin1, sjis_decode, FxMap, Json};
use crate::{bytes, set_result, OUT_F64};

#[link(wasm_import_module = "env")]
unsafe extern "C" {
    fn js_atan2(y: f64, x: f64) -> f64;   // JS の Math.atan2 を呼ぶ (wasm の外の部品)
    fn js_hypot(x: f64, y: f64) -> f64;   // JS の Math.hypot を呼ぶ (wasm の外の部品)
}

const REC: usize = 84;

/// 数の欄の読み (JS の Number(文字.trim()) と同じ結果)。Null = 空か数でない・有限でない、Unsure = 字にしてから読む (SIMA の 0x80 以上)
pub(crate) enum Num { Null, Val(f64), Unsure }

/// JS の trim が除く字のうち、1 バイトの字 (latin1 のときは 0xA0 = U+00A0 も空白)
fn js_space(c: u8, latin1: bool) -> bool { matches!(c, 9..=13 | 32) || (latin1 && c == 0xA0) }

/// 0x・0o・0b の整数 (JS の NonDecimalIntegerLiteral)。桁が多いときも JS と同じに丸める (53 ビットの仮数へ最も近い値。真ん中は偶数へ)
fn radix_int(t: &[u8], radix: u32) -> Option<f64> {
    if t.is_empty() { return None; }
    let per = match radix { 16 => 4, 8 => 3, _ => 1 };
    let mut big: Vec<u8> = Vec::new();   // 2 進の桁 (上から)
    for &c in t {
        let d = (c as char).to_digit(radix)?;
        for k in (0..per).rev() { big.push(((d >> k) & 1) as u8); }
    }
    let Some(f) = big.iter().position(|&b| b == 1) else { return Some(0.0) };
    let bits = &big[f..];
    if bits.len() > 1100 { return Some(f64::INFINITY); }
    let take = bits.len().min(53);
    let mut m: u64 = 0;
    for &b in &bits[..take] { m = m * 2 + b as u64; }
    let mut exp = (bits.len() - take) as i32;
    if bits.len() > 53 {
        let half = bits[53] == 1;
        let sticky = bits[54..].contains(&1);
        if half && (sticky || m & 1 == 1) { m += 1; if m == 1u64 << 53 { m >>= 1; exp += 1; } }
    }
    Some((m as f64) * 2f64.powi(exp))
}

/// バイトの並びを JS の Number(s.trim()) と同じに読む。latin1 = バイトを Latin-1 の字として見る (DM の asc)。
/// latin1 でないとき (SIMA) は 0x80 以上のバイトがあれば Unsure
pub(crate) fn js_num(s: &[u8], latin1: bool) -> Num {
    let (mut a, mut z) = (0, s.len());
    while a < z && js_space(s[a], latin1) { a += 1; }
    while z > a && js_space(s[z - 1], latin1) { z -= 1; }
    let t = &s[a..z];
    if t.is_empty() { return Num::Null; }
    if t.iter().any(|&c| c >= 0x80) { return if latin1 { Num::Null } else { Num::Unsure }; }   // Latin-1 の字 (空白でない) は数にならない
    if t.len() >= 2 && t[0] == b'0' && matches!(t[1], b'x' | b'X' | b'o' | b'O' | b'b' | b'B') {
        let r = match t[1] { b'x' | b'X' => 16, b'o' | b'O' => 8, _ => 2 };
        return match radix_int(&t[2..], r) { Some(v) if v.is_finite() => Num::Val(v), _ => Num::Null };
    }
    let mut i = 0;
    if t[i] == b'+' || t[i] == b'-' { i += 1; }
    if &t[i..] == b"Infinity" { return Num::Null; }   // 有限でない
    let d0 = i; while i < t.len() && t[i].is_ascii_digit() { i += 1; }
    let int_digits = i - d0;
    let mut frac_digits = 0;
    if i < t.len() && t[i] == b'.' { i += 1; let f0 = i; while i < t.len() && t[i].is_ascii_digit() { i += 1; } frac_digits = i - f0; }
    if int_digits + frac_digits == 0 { return Num::Null; }
    if i < t.len() && (t[i] == b'e' || t[i] == b'E') {
        i += 1;
        if i < t.len() && (t[i] == b'+' || t[i] == b'-') { i += 1; }
        let e0 = i; while i < t.len() && t[i].is_ascii_digit() { i += 1; }
        if i == e0 { return Num::Null; }
    }
    if i != t.len() { return Num::Null; }
    // 形は JS の StrDecimalLiteral。15 桁までの仮数と小さな指数は textpts の速い道 (正しく丸まる)、ほかは Rust の正しく丸める読み
    let f = crate::points::textpts::fast_decimal(t, 0, t.len());
    if !f.is_nan() { return Num::Val(f); }
    match std::str::from_utf8(t).ok().and_then(|x| x.parse::<f64>().ok()) {
        Some(v) if v.is_finite() => Num::Val(v),
        _ => Num::Null,
    }
}

// ---- レコードの欄 (r は 84 バイト以上) ----
fn asc(r: &[u8], a: usize, b: usize) -> String { latin1(&r[a.min(r.len())..b.min(r.len())]) }   // a〜b のバイトを文字に (Latin-1。範囲の外は切る)
/// Shift_JIS の字にして、後ろの空白 (全角も) と前の空白を除く
fn sj(r: &[u8], a: usize, b: usize) -> String {
    let s = sjis_decode(&r[a.min(r.len())..b.min(r.len())]);
    s.trim_end_matches(js_ws).trim_start_matches(js_ws).to_string()
}
/// 数の欄 (空白は None)
fn nf(r: &[u8], a: usize, b: usize) -> Option<f64> { match js_num(&r[a..b], true) { Num::Val(v) => Some(v), _ => None } }
/// 数の欄。空白なら d
fn ni(r: &[u8], a: usize, b: usize, d: f64) -> f64 { nf(r, a, b).unwrap_or(d) }

/// /^ *-?\d*$/
fn num_or_blank(r: &[u8], a: usize, b: usize) -> bool {
    let s = &r[a..b];
    let mut i = 0;
    while i < s.len() && s[i] == b' ' { i += 1; }
    if i < s.len() && s[i] == b'-' { i += 1; }
    while i < s.len() && s[i].is_ascii_digit() { i += 1; }
    i == s.len()
}
/// /^ *\d+$/
fn spaces_digits(r: &[u8], a: usize, b: usize) -> bool {
    let s = &r[a..b];
    let mut i = 0;
    while i < s.len() && s[i] == b' ' { i += 1; }
    let d = i;
    while i < s.len() && s[i].is_ascii_digit() { i += 1; }
    i == s.len() && i > d
}
/// データの始まりのレコード (H・E1〜E9・G・T・M・I) か。図郭の見出しの行と取り違えないよう、決まった桁が数かも見る。
/// 0 = 違う、1〜9 = E1〜E9、10 = H、11 = G、12 = T、13 = M、14 = I
fn head(r: &[u8]) -> u8 {
    let (c0, c1) = (r[0], r[1]);
    if c0 == b'E' && (b'1'..=b'9').contains(&c1) {
        return if num_or_blank(r, 2, 6) && num_or_blank(r, 27, 31) && num_or_blank(r, 31, 35) && spaces_digits(r, 31, 35) { c1 - b'0' } else { 0 };
    }
    if c1 != b' ' { return 0; }
    match c0 {
        b'H' => if num_or_blank(r, 2, 6) && num_or_blank(r, 18, 23) { 10 } else { 0 },
        b'G' | b'T' => if num_or_blank(r, 2, 6) && num_or_blank(r, 18, 26) { if c0 == b'G' { 11 } else { 12 } } else { 0 },
        b'M' => if num_or_blank(r, 30, 35) { 13 } else { 0 },
        b'I' => if num_or_blank(r, 2, 4) { 14 } else { 0 },
        _ => 0,
    }
}
const HEAD_NAMES: [&str; 15] = ["", "E1", "E2", "E3", "E4", "E5", "E6", "E7", "E8", "E9", "H", "G", "T", "M", "I"];

/// バイト列を 84 バイトのレコードに分ける (改行があれば行で。行の末尾の空白が削られていても 84 バイトまで空白で埋める。長い行はそのまま)
fn records(u: &[u8]) -> Vec<Vec<u8>> {
    let mut out = Vec::new();
    let pad = |s: &[u8]| -> Vec<u8> { let mut v = s.to_vec(); if v.len() < REC { v.resize(REC, 0x20); } v };
    if u.iter().position(|&c| c == 0x0A).is_some_and(|f| f <= REC + 2) {
        let mut a = 0;
        while a < u.len() {
            let e = match u[a..].iter().position(|&c| c == 0x0A) { Some(p) => a + p, None => u.len() };
            let mut z = e;
            if z > a && u[z - 1] == 0x0D { z -= 1; }
            let line = &u[a..z];
            if !(line.is_empty() || (line.len() == 1 && line[0] == 0x1A)) { out.push(pad(line)); }
            a = e + 1;
        }
    } else {
        let mut a = 0;
        while a + 1 < u.len() {
            let s = &u[a..u.len().min(a + REC)];
            if s.len() == 1 && s[0] == 0x1A { break; }
            out.push(pad(s));
            a += REC;
        }
    }
    out
}

/// 先頭が DM らしいか (最初の空でないレコードが I か M で、M なら次のレコードが図郭座標 /^[ -]*\d+ +-?\d+ +-?\d+ +-?\d+/)
fn looks_like(u: &[u8]) -> bool {
    let rs = records(&u[..u.len().min(REC * 8 + 16)]);
    if rs.is_empty() { return false; }
    let t = head(&rs[0]);
    if t == 14 { return true; }
    if t != 13 || rs.len() < 2 { return false; }
    let s = &rs[1][..28];
    let mut i = 0;
    while i < s.len() && (s[i] == b' ' || s[i] == b'-') { i += 1; }
    let digits = |i: &mut usize| -> bool { let d = *i; while *i < s.len() && s[*i].is_ascii_digit() { *i += 1; } *i > d };
    if !digits(&mut i) { return false; }
    for _ in 0..3 {
        let sp = i;
        while i < s.len() && s[i] == b' ' { i += 1; }
        if i == sp { return false; }
        if i < s.len() && s[i] == b'-' { i += 1; }
        if !digits(&mut i) { return false; }
    }
    true
}

/// String(code).padStart(4, '0')
fn code_key(code: f64) -> String {
    let s = js_num_str(code);
    let n = s.chars().count();
    if n < 4 { "0".repeat(4 - n) + &s } else { s }
}
/// 分類コードの名前 (表に無ければ空)
fn code_name(code: f64) -> &'static str {
    let k = code_key(code);
    match DM_CODE_NAMES.binary_search_by(|(x, _)| (*x).cmp(k.as_str())) { Ok(i) => DM_CODE_NAMES[i].1, Err(_) => "" }
}

/// 国土基本図の図郭番号 (例 08XY123) の先頭 2 桁を系として、続く 2 文字の区画 (南北 A〜T は 30 km、東西 A〜H は 40 km) が
/// 図郭の座標 (中心) と合えばその系を返す
fn zone_from_sheet(id: &str, ll: [f64; 2], ur: [f64; 2]) -> Option<f64> {
    let t: Vec<char> = js_trim(id).chars().collect();
    if t.len() < 4 || !t[0].is_ascii_digit() || !t[1].is_ascii_digit() { return None; }
    let (k, j) = (t[2].to_ascii_uppercase(), t[3].to_ascii_uppercase());
    if !('A'..='T').contains(&k) || !('A'..='H').contains(&j) { return None; }
    let z = (t[0] as u32 - 48) as f64 * 10.0 + (t[1] as u32 - 48) as f64;
    if !(1.0..=19.0).contains(&z) { return None; }
    let (k, j) = ((k as u32 - 65) as f64, (j as u32 - 65) as f64);
    let cx = (ll[0] + ur[0]) / 2.0;
    let cy = (ll[1] + ur[1]) / 2.0;
    let x1 = 300000.0 - 30000.0 * k;
    let x0 = x1 - 30000.0;
    let y0 = -160000.0 + 40000.0 * j;
    let y1 = y0 + 40000.0;
    if cx >= x0 && cx <= x1 && cy >= y0 && cy <= y1 { Some(z) } else { None }
}

// レイヤー (分類コードの上 2 桁) ごとの色 (ACI)。地形図の慣わしに寄せる (水部は青、植生は緑、等高線・変形地は茶、基準点は赤)
fn group_aci(code: f64) -> f64 {
    let g: String = code_key(code).chars().take(2).collect();
    match g.as_str() {
        "11" => 6.0, "21" => 7.0, "22" => 8.0, "23" => 7.0, "24" => 8.0, "25" => 2.0, "30" => 7.0, "34" => 8.0, "35" => 8.0, "41" => 8.0, "42" => 8.0,
        "51" => 5.0, "52" => 5.0, "61" => 8.0, "62" => 8.0, "63" => 3.0, "65" => 6.0, "71" => 32.0, "72" => 32.0, "73" => 1.0, "75" => 9.0, "76" => 9.0,
        "77" => 9.0, "78" => 9.0, "79" => 8.0, "81" => 7.0, "82" => 7.0,
        _ => 7.0,
    }
}

// ---- 読んだもの ----
struct Hist { made: String, survey: String, device: String, approval: String, geodetic: f64, frame_code: f64, method: f64, org: String }   // 図葉の作成・修正の履歴 1 つ
struct Sheet { id: String, name: String, level: f64, title: String, mods: f64, unit: f64, ll: [f64; 2], ur: [f64; 2], elements: f64, records: f64, history: Vec<Hist>, neighbors: Vec<String> }   // 図葉 1 枚の見出し (番号・名前・レベル・左下と右上の座標・要素の数・履歴・隣の図葉)
struct Index { zone: f64, planner: String, sheets: f64, year: f64, rule: String, version: f64, codes: Vec<(f64, f64, String)> }   // ファイルの見出し (座標系・計画機関・図葉の数・作成年・規程の版・分類コードの表)
struct Elem { t: &'static str, c: f64, id: f64, fig: f64, data: f64, acc: String, n: f64, av: Option<f64>, ak: f64, got: String, text: String, sheet: f64, line: f64, rx: f64, ry: f64 }   // 要素 1 つの記録 (種類・分類コード・番号・図形と精度の区分・点の数・属性・文字・元の行)

#[derive(Clone, Copy)]
struct P { x: f64, y: f64 }   // 点 (x・y)

/// 図形の並び・字・知らせ
#[derive(Default)]
struct Out {
    ops: Vec<f64>,
    ents: usize,
    pg: f64,
    strs: Vec<String>,
    warns: Vec<(String, String)>,
    lnames: Vec<String>,
    lidx: FxMap<String, usize>,
}
impl Out {
    fn layer(&mut self, name: &str) -> f64 {   // レイヤ名の番号を返す (無ければ表に足す)
        if let Some(&i) = self.lidx.get(name) { return i as f64; }
        self.lnames.push(name.to_string());
        self.lidx.insert(name.to_string(), self.lnames.len() - 1);
        (self.lnames.len() - 1) as f64
    }
    fn new_pg(&mut self) -> f64 { self.pg += 1.0; self.pg }   // 新しい図形のまとまりの番号を作る
    fn warn(&mut self, at: String, m: String) { self.warns.push((at, m)); }   // 警告 (場所と文) を足す
    fn op(&mut self, op: f64, pg: f64, h: f64, layer: f64, v: &[f64]) { self.ops.extend_from_slice(&[op, pg, h, layer]); self.ops.extend_from_slice(v); self.ents += 1; }   // 描画の命令 (種類・属性の組・handle・レイヤ・値) を出力に足す
    fn poly(&mut self, pg: f64, h: f64, layer: f64, pts: &[P], closed: bool) {   // 折れ線の命令を足す
        self.op(0.0, pg, h, layer, &[if closed { 1.0 } else { 0.0 }, pts.len() as f64]);
        for p in pts { self.ops.push(p.x); self.ops.push(p.y); }
    }
    fn str(&mut self, s: String) -> f64 { self.strs.push(s); (self.strs.len() - 1) as f64 }   // 文字を表に入れて番号を返す
}

/// 3 点を通る円の中心と半径 (一直線なら None)
fn circle3(a: P, b: P, c: P) -> Option<(f64, f64, f64)> {
    let d = 2.0 * (a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y));
    if d.abs() < 1e-12 { return None; }
    let a2 = a.x * a.x + a.y * a.y;
    let b2 = b.x * b.x + b.y * b.y;
    let c2 = c.x * c.x + c.y * c.y;
    let cx = (a2 * (b.y - c.y) + b2 * (c.y - a.y) + c2 * (a.y - b.y)) / d;
    let cy = (a2 * (c.x - b.x) + b2 * (a.x - c.x) + c2 * (b.x - a.x)) / d;
    Some((cx, cy, unsafe { js_hypot(a.x - cx, a.y - cy) }))
}

/// 全角の字か (/^[\x20-\x7e｡-ﾟ]$/ でない)
fn is_full(c: char) -> bool { !(('\u{20}'..='\u{7e}').contains(&c) || ('\u{FF61}'..='\u{FF9F}').contains(&c)) }

/// asc(...).match(/.{8}/g) (. は改行以外。Latin-1 の字なので \n・\r だけを避ける)
fn slots8(s: &[u8]) -> Vec<String> {
    let mut out = Vec::new();
    let mut i = 0;
    while i + 8 <= s.len() {
        if let Some(p) = s[i..i + 8].iter().position(|&c| c == 0x0A || c == 0x0D) { i += p + 1; continue; }
        out.push(latin1(&s[i..i + 8]));
        i += 8;
    }
    out
}
/// /^[0-9A-Za-z]+ *$|^ {8}$/
fn neighbor_slot(x: &str) -> bool {
    let b = x.as_bytes();
    let mut i = 0;
    while i < b.len() && b[i].is_ascii_alphanumeric() { i += 1; }
    (i > 0 && b[i..].iter().all(|&c| c == b' ')) || x == "        "
}

/// 図郭の枠と名前に使う所
struct ForParse { sheets: Vec<([f64; 2], [f64; 2], String, String)>, layers: Vec<(String, f64)>, layer_of: Vec<(f64, String)> }

fn read(u: &[u8], limit: f64, o: &mut Out, j: &mut Json) -> ForParse {   // DM のバイト列 u を読んで out と j に出す
    let rs = records(u);
    let n_rs = rs.len();
    let heads: Vec<u8> = rs.iter().map(|r| head(r)).collect();
    let mut index: Option<Index> = None;
    let mut sheets: Vec<Sheet> = Vec::new();
    let mut elems: Vec<Elem> = Vec::new();
    let mut counts: Vec<(&'static str, f64)> = Vec::new();
    let mut per_code: Vec<(f64, f64)> = Vec::new();      // 分類コード → 要素の数 (最初に出た順)
    let mut layer_of: Vec<(f64, String)> = Vec::new();   // 分類コード → レイヤーの名前 (最初に出た順)
    let mut std_of: Vec<(f64, f64)> = Vec::new();        // 使用分類コード → 標準の分類コード (インデックス (c))
    let (mut grids, mut tins, mut attrs) = (0.0, 0.0, 0.0);
    let mut erased = 0.0;
    let (mut ox, mut oy, mut uu, mut level) = (0.0f64, 0.0f64, 0.01f64, 2500.0f64);   // 図郭の左下 (m)・座標の単位 (m)・地図情報レベル
    let mut budget = limit;
    let bump = |v: &mut Vec<(f64, f64)>, k: f64| match v.iter().position(|e| e.0 == k) { Some(p) => v[p].1 += 1.0, None => v.push((k, 1.0)) };
    let mut i = 0;
    while i < n_rs {
        let r = &rs[i];
        let t = heads[i];
        if t == 0 {
            let s: String = asc(r, 0, 2).chars().map(|c| if (' '..='~').contains(&c) { c } else { '?' }).collect();
            o.warn(format!("{} 行目", i + 1), format!("レコードの種類が読めない ({s})"));
            i += 1;
            continue;
        }
        if t == 14 {
            let nb = ni(r, 37, 39, 0.0);
            let nc = ni(r, 39, 43, 0.0);
            let mut ix = Index { zone: ni(r, 2, 4, 0.0), planner: sj(r, 4, 34), sheets: ni(r, 34, 37, 0.0), year: ni(r, 45, 49, 0.0), rule: sj(r, 49, 79), version: ni(r, 79, 80, 0.0), codes: vec![] };
            let mut k = i + 1;
            let mut q = 0.0;
            while q < nb && k < n_rs && heads[k] == 0 { k += 1; q += 1.0; }
            let mut q = 0.0;
            while q < nc && k < n_rs && heads[k] == 0 {
                let c = (ni(&rs[k], 0, 4, 0.0), ni(&rs[k], 4, 8, 0.0), sj(&rs[k], 19, 84));
                match std_of.iter().position(|e| e.0 == c.0) { Some(p) => std_of[p].1 = c.1, None => std_of.push((c.0, c.1)) }
                ix.codes.push(c);
                q += 1.0;
                k += 1;
            }
            index = Some(ix);
            i = k;
            continue;
        }
        if t == 13 {
            if i + 1 >= n_rs { o.warn(format!("{} 行目", i + 1), "図郭の座標のレコードがない".into()); break; }
            let b = &rs[i + 1];
            level = ni(r, 30, 35, 2500.0);
            if level == 0.0 { level = 2500.0; }
            let unit = ni(b, 44, 47, 0.0);
            // 書かれていなければ地図情報レベルから (仕様の表)
            uu = if unit == 1.0 { 0.001 } else if unit == 10.0 { 0.01 } else if unit == 999.0 { 1.0 } else if level <= 1000.0 { 0.001 } else if level > 5000.0 { 1.0 } else { 0.01 };
            let mut sh = Sheet {
                id: js_trim(&asc(r, 2, 10)).to_string(), name: sj(r, 10, 30), level, title: sj(r, 35, 65), mods: ni(r, 65, 67, 0.0), unit,
                ll: [ni(b, 0, 7, 0.0), ni(b, 7, 14, 0.0)], ur: [ni(b, 14, 21, 0.0), ni(b, 21, 28, 0.0)], elements: ni(b, 31, 37, 0.0), records: ni(b, 37, 44, 0.0),
                history: vec![], neighbors: vec![],
            };
            // 図郭の見出し (c)(d)(e)(f): 次のデータのレコードまで
            let mut k = i + 2;
            let mut frac_done = false;
            while k < n_rs && heads[k] == 0 {
                let h = &rs[k];
                let pure_ascii = h.iter().all(|&x| x < 0x80);
                let slots = slots8(&h[..64]);
                if pure_ascii && h[64..84].iter().all(|&c| matches!(c, 9..=13 | 32)) && slots.iter().all(|x| neighbor_slot(x)) && slots.iter().any(|x| !js_trim(x).is_empty())
                    && !h[..8].iter().all(|c| c.is_ascii_digit()) {
                    sh.neighbors = slots.iter().map(|x| js_trim(x).to_string()).collect();   // (c) 隣接図郭
                } else if h[..10].iter().all(|&c| c.is_ascii_digit() || c == b' ') && h[70].is_ascii_digit() {
                    // (d) 作成年月・現地調査年月・撮影コース数・レコード数・入力機器名・承認番号・測地成果識別コード・図郭識別コード・変換手法
                    sh.history.push(Hist { made: asc(h, 0, 4), survey: asc(h, 4, 8), device: sj(h, 10, 40), approval: sj(h, 40, 70), geodetic: ni(h, 70, 71, -1.0), frame_code: ni(h, 71, 72, 0.0), method: ni(h, 72, 73, 0.0), org: String::new() });
                } else if sh.history.last().is_some_and(|x| x.org.is_empty()) && h[40..72].iter().all(|&c| c == b' ' || c == b'-' || c.is_ascii_digit()) {
                    // (e) 作業機関名・図郭座標の端数 (最初の (e) の端数だけ使う。500・1000 は mm、ほかは cm)
                    let org = sj(h, 0, 40);
                    sh.history.last_mut().unwrap().org = if org.is_empty() { " ".into() } else { org };
                    if !frac_done {
                        frac_done = true;
                        let fu = if level <= 1000.0 { 0.001 } else { 0.01 };
                        sh.ll = [sh.ll[0] + ni(h, 40, 44, 0.0) * fu, sh.ll[1] + ni(h, 44, 48, 0.0) * fu];
                        sh.ur = [sh.ur[0] + ni(h, 48, 52, 0.0) * fu, sh.ur[1] + ni(h, 52, 56, 0.0) * fu];
                    }
                }
                k += 1;
            }
            ox = sh.ll[0];
            oy = sh.ll[1];
            sheets.push(sh);
            i = k;
            continue;
        }
        if t == 10 { i += 1; continue; }
        if t == 11 {
            let n = ni(r, 26, 30, 0.0) + f64::max(0.0, ni(r, 83, 84, 1.0) - 1.0) * 10000.0;
            grids += 1.0;
            let mut k = i + 1;
            let mut q = 0.0;
            while q < n && k < n_rs && heads[k] == 0 { k += 1; q += 1.0; }
            i = k;
            continue;
        }
        // 要素 (E1〜E9) と TIN (T): 続く実データのレコードを集める
        let nrec = if t == 12 { ni(r, 26, 32, 0.0) } else { ni(r, 31, 35, 0.0) };
        let mut data: Vec<usize> = Vec::new();
        let mut k = i + 1;
        let mut q = 0.0;
        while q < nrec && k < n_rs {
            let c0 = rs[k][0];
            if heads[k] != 0 && c0 != 0x20 && (c0 == 0x45 || c0 == 0x48 || c0 == 0x4D) {
                o.warn(format!("{} 行目の要素", i + 1), format!("実データのレコードが書かれた数 ({}) より少ない", js_num_str(nrec)));
                break;
            }
            data.push(k);
            q += 1.0;
            k += 1;
        }
        let line = i + 1;
        i = k;
        if sheets.is_empty() { o.warn(format!("{line} 行目"), "図郭 (M) の前にある要素".into()); continue; }
        // 消去年月 (要素レコードは 74 バイト目、TIN は 41 バイト目から 4 桁。未入力は "0000") のある要素は、追加形式の更新で
        // 「存在しなくなったことが確認された」ものなので描かない
        let del = if t == 12 { 40 } else { 73 };
        if r[del..del + 4].iter().all(u8::is_ascii_digit) && r[del..del + 4] != *b"0000" { erased += 1.0; continue; }
        budget -= 1.0;
        if budget < 0.0 { o.warn(format!("{line} 行目から後ろ"), format!("要素の数が上限 ({}) を超えたので読むのをやめた", ja_int(limit as u64))); break; }
        let code = ni(r, 2, 6, 0.0);
        let layer_name = match layer_of.iter().find(|e| e.0 == code) {
            Some(e) => e.1.clone(),
            None => {
                let std = std_of.iter().find(|e| e.0 == code).map(|e| e.1);
                let mut nm = code_name(code);
                if nm.is_empty() && let Some(s) = std && s != code { nm = code_name(s); }
                let s = format!("{} {}", code_key(code), if nm.is_empty() { "(分類コード表にない)" } else { nm });
                layer_of.push((code, s.clone()));
                s
            }
        };
        let layer = o.layer(&layer_name);
        let pt = |x: f64, y: f64| P { x: oy + y * uu, y: ox + x * uu };   // 図: x = 東 (Y)、y = 北 (X)
        // 座標のレコードから点を n 個読む (dim 2 = X Y を 6 組、3 = X Y Z を 4 組)
        let coords = |o: &mut Out, n: f64, dim: usize| -> Vec<P> {
            let (per, w) = if dim == 3 { (4, 21) } else { (6, 14) };
            let mut pts: Vec<P> = Vec::new();
            for &dq in &data {
                if (pts.len() as f64) >= n { break; }
                for kk in 0..per {
                    if (pts.len() as f64) >= n { break; }
                    let x = nf(&rs[dq], kk * w, kk * w + 7);
                    let y = nf(&rs[dq], kk * w + 7, kk * w + 14);
                    match (x, y) { (Some(x), Some(y)) => pts.push(pt(x, y)), _ => o.warn("座標".into(), "数でない座標".into()) }
                }
            }
            if (pts.len() as f64) < n { o.warn("座標".into(), format!("座標の数がデータ数 ({}) より少ない ({})", js_num_str(n), pts.len())); }
            pts
        };
        if t == 12 {
            tins += 1.0;
            let tri = ni(r, 20, 26, 0.0);
            let pts = coords(o, tri * 3.0, 3);
            let h = elems.len() as f64;
            elems.push(Elem { t: "T", c: code, id: ni(r, 12, 16, 0.0), fig: ni(r, 18, 20, 0.0), data: 3.0, acc: js_trim(&asc(r, 44, 46)).to_string(), n: tri, av: None, ak: 0.0,
                got: js_trim(&asc(r, 32, 36)).to_string(), text: String::new(), sheet: (sheets.len() - 1) as f64, line: line as f64, rx: f64::NAN, ry: f64::NAN });
            let mut q = 0;
            while q + 2 < pts.len() { let pg = o.new_pg(); o.poly(pg, h, layer, &pts[q..q + 3], true); q += 3; }
            bump(&mut per_code, code);
            continue;
        }
        let tn = HEAD_NAMES[t as usize];
        let dk = ni(r, 20, 21, 0.0);
        let n = ni(r, 27, 31, 0.0);
        let rep = match (nf(r, 35, 42), nf(r, 42, 49)) { (Some(x), Some(y)) if !(x == 0.0 && y == 0.0 && t != 5 && t != 7) => Some(pt(x, y)), _ => None };
        let mut el = Elem {
            t: tn, c: code, id: ni(r, 12, 16, 0.0) + f64::max(0.0, ni(r, 83, 84, 1.0) - 1.0) * 10000.0, fig: ni(r, 18, 20, 0.0), data: dk, acc: js_trim(&asc(r, 21, 23)).to_string(), n,
            av: nf(r, 49, 56), ak: ni(r, 56, 58, 0.0), got: js_trim(&asc(r, 65, 69)).to_string(), text: String::new(), sheet: (sheets.len() - 1) as f64, line: line as f64,
            rx: rep.map_or(f64::NAN, |p| p.x), ry: rep.map_or(f64::NAN, |p| p.y),
        };
        let h = elems.len() as f64;
        match counts.iter().position(|e| e.0 == tn) { Some(p) => counts[p].1 += 1.0, None => counts.push((tn, 1.0)) }
        bump(&mut per_code, code);
        let pg = o.new_pg();
        let res: Result<(), String> = (|| {
            if t == 7 {
                // 注記: 縦横区分 (I1)・文字列の方向 (I7、度)・字大 (I5)・字隔 (I5)・線号 (I2)・文字 (A64、21 バイト目から)。
                // 見本で確かめた: 標高の注記「6.4」はデータ数 3 で、20 バイト目の「4」は線号。字隔は字と字の間の空き (地名は字大より大きい)。
                // 文字が 64 バイトを超えるときは次のレコードに続く (仕様の図に続きの形は無いので、同じ形として 21〜84 バイト目をつなぐ)
                if data.is_empty() { return Err("注記のレコードがない".into()); }
                let d0 = &rs[data[0]];
                let vert = ni(d0, 0, 1, 0.0) == 1.0;
                let (ang, size, gap) = (ni(d0, 1, 8, 0.0), ni(d0, 8, 13, 0.0), ni(d0, 13, 18, 0.0));
                let mut parts: Vec<u8> = Vec::new();
                for &dq in &data { parts.extend_from_slice(&rs[dq][20..REC]); }
                let mut s: String = sjis_decode(&parts).trim_end_matches(js_ws).to_string();
                if ni(r, 23, 24, 0.0) == 2.0 && n > 0.0 && (s.chars().count() as f64) > n { s = s.chars().take(n as usize).collect(); }
                el.text = s.clone();
                if s.is_empty() { return Err("注記の文字が空".into()); }
                let Some(pos) = rep else { return Err("注記の位置がない".into()) };
                let hm = f64::max(size, 1.0) * level / 10000.0;
                let gm = f64::max(gap, 0.0) * level / 10000.0;
                let chars: Vec<char> = s.chars().collect();
                let cl = chars.len() as f64;
                // 字隔は全角が基準 (仕様)。横書きの半角の文字のあとは半分の字隔にする (JWW と同じ halfSp。数字の標高などが間延びしない)
                let fit_w = if vert { cl * hm + gm * f64::max(0.0, cl - 1.0) } else {
                    let mut a = 0.0;
                    for (q, &ch) in chars.iter().enumerate() {
                        a = a + (if is_full(ch) { hm } else { hm / 2.0 }) + (if q == chars.len() - 1 { 0.0 } else if is_full(ch) { gm } else { gm / 2.0 });
                    }
                    a
                };
                let si = o.str(s);
                o.op(5.0, pg, h, layer, &[pos.x, pos.y, hm, ang, if vert { 1.0 } else { 0.0 }, gm, fit_w, si]);
            } else if t == 8 {
                attrs += 1.0;
                el.text = data.iter().map(|&d| sj(&rs[d], 0, REC)).collect::<Vec<_>>().join("\n");
            } else if dk == 2.0 || dk == 3.0 || dk == 6.0 {
                let mut pts = coords(o, n, if dk == 2.0 { 2 } else { 3 });
                if t == 1 || t == 2 {
                    if pts.len() >= 2 {
                        let mut closed = t == 1;
                        let (f, l) = (pts[0], pts[pts.len() - 1]);
                        if pts.len() > 2 && f.x == l.x && f.y == l.y { pts.pop(); if t == 2 { closed = true; } }
                        let c = closed && pts.len() > 2;
                        o.poly(pg, h, layer, &pts, c);
                    } else if pts.len() == 1 { o.op(1.0, pg, h, layer, &[pts[0].x, pts[0].y]); }
                } else if t == 3 || t == 4 {
                    let c = if pts.len() >= 3 { circle3(pts[0], pts[1], pts[2]) } else { None };
                    let Some((cx, cy, rr)) = c else {
                        if pts.len() >= 2 { o.poly(pg, h, layer, &pts, false); }
                        return Err(format!("{}の 3 点が一直線", if t == 3 { "円" } else { "円弧" }));
                    };
                    if t == 3 { o.op(3.0, pg, h, layer, &[cx, cy, rr]); } else {
                        let ag = |p: P| unsafe { js_atan2(p.y - cy, p.x - cx) } * 180.0 / std::f64::consts::PI;
                        let (a, m, b) = (pts[0], pts[1], pts[2]);
                        // 始点 → 中間 → 終点が反時計回りなのは、外積 (m - a) × (b - a) が正のとき (0.964)
                        let ccw = (m.x - a.x) * (b.y - a.y) - (m.y - a.y) * (b.x - a.x) > 0.0;
                        let (s0, s1) = if ccw { (ag(a), ag(b)) } else { (ag(b), ag(a)) };
                        o.op(4.0, pg, h, layer, &[cx, cy, rr, s0, s1]);
                    }
                } else if t == 6 {
                    // 方向: 2 点の組 (中心・向き)。中心に点を置き、向きへ線を引く
                    let mut q = 0;
                    while q + 1 < pts.len() {
                        o.op(7.0, pg, h, layer, &[pts[q].x, pts[q].y, pts[q + 1].x, pts[q + 1].y]);
                        o.ents += 1;   // 点と線の 2 つ
                        q += 2;
                    }
                } else {
                    for p in &pts { o.op(1.0, pg, h, layer, &[p.x, p.y]); }
                }
            } else if let Some(p) = rep
                && (t == 5 || t == 6 || n == 0.0) { o.op(1.0, pg, h, layer, &[p.x, p.y]); }   // 実データの無い点 (記号・標高点) は代表点
            Ok(())
        })();
        if let Err(m) = res { o.warn(format!("{} 行目 ({} {})", line, tn, code_key(code)), m); }
        elems.push(el);
    }
    if erased > 0.0 { o.warn("消去された要素".into(), format!("消去年月のある要素 {} 個は描いていません", ja_int(erased as u64))); }
    // 系・測地系
    let (mut zone, mut zone_why) = (None::<f64>, String::new());
    if let Some(ix) = index.as_ref().filter(|ix| ix.zone >= 1.0 && ix.zone <= 19.0) { zone = Some(ix.zone); zone_why = "インデックスレコードの座標系".into(); }
    else if !sheets.is_empty() {
        let mut zs: Vec<Option<f64>> = Vec::new();
        for s in &sheets { let z = zone_from_sheet(&s.id, s.ll, s.ur); if !zs.contains(&z) { zs.push(z); } }
        if let [Some(z)] = zs[..] && z != 0.0 { zone = Some(z); zone_why = format!("図郭番号 ({}) の先頭 2 桁", sheets[0].id); }
    }
    let mut geodetic = -1.0;
    for s in &sheets { for h in &s.history { if h.geodetic >= 0.0 && h.geodetic <= 2.0 { geodetic = h.geodetic; } } }   // いちばん新しい修正の値 (見本には仕様に無い 3 もあった)
    let bbox = if sheets.is_empty() { None } else {
        let (mut a, mut b, mut c, mut d) = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
        for s in &sheets { a = a.min(s.ll[0]).min(s.ur[0]); b = b.min(s.ll[1]).min(s.ur[1]); c = c.max(s.ll[0]).max(s.ur[0]); d = d.max(s.ll[1]).max(s.ur[1]); }
        Some([a, b, c, d])
    };
    let by_code = |x: &f64, y: &f64| x.partial_cmp(y).unwrap_or(std::cmp::Ordering::Equal);
    let mut layers = per_code.clone();
    layers.sort_by(|x, y| by_code(&x.0, &y.0));

    // ---- meta (JSON。キーの順は 0.9731 までの TS の DmMeta と同じ) ----
    j.k("meta").raw("{").k("index");
    match &index {
        None => { j.raw("null"); }
        Some(ix) => {
            j.raw("{").k("zone").num(ix.zone).k("planner").str(&ix.planner).k("sheets").num(ix.sheets).k("year").num(ix.year).k("rule").str(&ix.rule).k("version").num(ix.version).k("codes").raw("[");
            for (u_, s_, note) in &ix.codes { j.sep().raw("{").k("use").num(*u_).k("std").num(*s_).k("note").str(note).raw("}"); }
            j.raw("]}");
        }
    }
    j.k("sheets").raw("[");
    for s in &sheets {
        j.sep().raw("{").k("id").str(&s.id).k("name").str(&s.name).k("level").num(s.level).k("title").str(&s.title).k("mods").num(s.mods).k("unit").num(s.unit);
        j.k("ll").raw("[").num(s.ll[0]).raw(",").num(s.ll[1]).raw("]").k("ur").raw("[").num(s.ur[0]).raw(",").num(s.ur[1]).raw("]");
        j.k("elements").num(s.elements).k("records").num(s.records).k("history").raw("[");
        for h in &s.history {
            j.sep().raw("{").k("made").str(&h.made).k("survey").str(&h.survey).k("device").str(&h.device).k("approval").str(&h.approval)
                .k("geodetic").num(h.geodetic).k("frameCode").num(h.frame_code).k("method").num(h.method).k("org").str(&h.org).raw("}");
        }
        j.raw("]").k("neighbors").raw("[");
        for x in &s.neighbors { j.sep().str(x); }
        j.raw("]}");
    }
    j.raw("]").k("zone").opt(zone).k("zoneWhy").str(&zone_why).k("geodetic").num(geodetic).k("elems").raw("[");
    for e in &elems {
        j.sep().raw("{").k("t").str(e.t).k("c").num(e.c).k("id").num(e.id).k("fig").num(e.fig).k("data").num(e.data).k("acc").str(&e.acc).k("n").num(e.n)
            .k("av").opt(e.av).k("ak").num(e.ak).k("got").str(&e.got).k("text").str(&e.text).k("sheet").num(e.sheet).k("line").num(e.line)
            .k("rx").num(e.rx).k("ry").num(e.ry).raw("}");
    }
    j.raw("]").k("counts").raw("{");
    for (k, v) in &counts { j.key(k).num(*v); }
    j.raw("}").k("layers").raw("[");
    for (c, nn) in &layers { j.sep().raw("{").k("code").num(*c).k("name").str(code_name(*c)).k("n").num(*nn).raw("}"); }
    j.raw("]").k("grids").num(grids).k("tins").num(tins).k("attrs").num(attrs).k("bbox");
    match bbox { None => { j.raw("null"); } Some(b) => { j.raw("[").num(b[0]).raw(",").num(b[1]).raw(",").num(b[2]).raw(",").num(b[3]).raw("]"); } }
    j.k("lines").num(n_rs as f64).k("encoding").str("shift_jis").raw("}");
    let mut lo = layer_of.clone();
    lo.sort_by(|x, y| by_code(&x.0, &y.0));
    ForParse {
        layer_of,
        sheets: sheets.into_iter().map(|s| (s.ll, s.ur, s.id, s.name)).collect(),
        layers: lo.into_iter().map(|(code, name)| (name, group_aci(code))).collect(),
    }
}

/// DM を読む (mode 0 = read、1 = parse)。limit は要素の数の上限 (CAD_EXPAND_DOC_ENTITIES)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dm_read(data: *const u8, len: usize, mode: u32, limit: f64) -> u32 { unsafe {
    let u = bytes(data, len);
    let mut o = Out::default();
    let mut j = Json::new();
    j.raw("{");
    let mut err: Option<(&str, &str)> = None;
    if mode == 1 && !looks_like(u) {
        err = Some(("format", "数値地形図データ (DM) のインデックス (I) か図郭 (M) のレコードで始まっていません"));
    } else {
        let fp = read(u, limit, &mut o, &mut j);
        j.k("layerOf").raw("[");   // 分類コード → レイヤーの名前 (最初に出た順)
        for (c, nm) in &fp.layer_of { j.sep().raw("[").num(*c).raw(",").str(nm).raw("]"); }
        j.raw("]");
        if mode == 1 {
            // 図郭の枠と図郭名。前の TS は枠を 1 つずつ先頭に入れた (後の図郭が前) ので同じ順に。名前は後ろに
            let mut layers: Vec<(String, f64)> = Vec::new();
            let mut front = Out::default();
            let mut tail = Out::default();
            if !fp.sheets.is_empty() {
                layers.push(("図郭".into(), 8.0));
                let fl = o.layer("図郭");
                let pg = o.new_pg();
                for (ll, ur, id, name) in fp.sheets.iter().rev() {
                    let (x0, y0, x1, y1) = (ll[0], ll[1], ur[0], ur[1]);
                    front.poly(pg, -1.0, fl, &[P { x: y0, y: x0 }, P { x: y1, y: x0 }, P { x: y1, y: x1 }, P { x: y0, y: x1 }], true);
                    let _ = (id, name);
                }
                for (ll, ur, id, name) in fp.sheets.iter() {
                    let (x1, y0, y1) = (ur[0], ll[1], ur[1]);
                    let th = (y1 - y0).abs() / 60.0;
                    let label = [id.as_str(), if !name.is_empty() && name != id { name.as_str() } else { "" }].iter().filter(|s| !s.is_empty()).copied().collect::<Vec<_>>().join(" ");
                    if !label.is_empty() {
                        let si = o.str(label);
                        tail.op(6.0, pg, -1.0, fl, &[y0, x1 + th * 0.5, th, si]);
                    }
                }
            }
            for l in fp.layers { if !layers.iter().any(|x| x.0 == l.0) { layers.push(l); } }
            let n_ents = front.ents + o.ents + tail.ents;
            front.ops.extend_from_slice(&o.ops);
            front.ops.extend_from_slice(&tail.ops);
            o.ops = front.ops;
            j.k("layers").raw("[");
            for (nm, aci) in &layers { j.sep().raw("[").str(nm).raw(",").num(*aci).raw("]"); }
            j.raw("]");
            if n_ents == 0 { err = Some(("user", if fp.sheets.is_empty() { "DM のファイルに図郭 (M) のレコードがありません。" } else { "DM のファイルに描ける要素がありません。" })); }
        }
    }
    j.k("lnames").raw("[");
    for x in &o.lnames { j.sep().str(x); }
    j.raw("]").k("strs").raw("[");
    for x in &o.strs { j.sep().str(x); }
    j.raw("]").k("warns").raw("[");
    for (a, b) in &o.warns { j.sep().raw("[").str(a).raw(",").str(b).raw("]"); }
    j.raw("]");
    if let Some((k, m)) = err { j.k("err").raw("[").str(k).raw(",").str(m).raw("]"); }
    j.raw("}");
    set_result(j.s.into_bytes());
    OUT_F64 = o.ops;
    0
}}

/// looksLikeDm
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dm_looks(data: *const u8, len: usize) -> u32 { unsafe { looks_like(bytes(data, len)) as u32 }}

/// インデックスファイル (.dmi) の最初のインデックスレコード (I) の座標系 (2〜3 桁目、1〜19)。無ければ 0。
/// I レコードを持たない DM でも、同じフォルダの .dmi に系が書いてある (dmconverter (GPL-2.0) の read_dmi_coordinate_system を
/// 情報として参考にした。コードは写していない。0.1425)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dmi_zone(data: *const u8, len: usize) -> u32 { unsafe {
    let u = bytes(data, len);
    for r in records(&u[..u.len().min(REC * 4 + 8)]) {
        if head(&r) != 14 { continue; }
        let z = ni(&r, 2, 4, 0.0);
        return if z.fract() == 0.0 && (1.0..=19.0).contains(&z) { z as u32 } else { 0 };
    }
    0
}}

/// 分類コードの名前 (RESULT に UTF-8。表に無ければ空)
#[unsafe(no_mangle)]
pub extern "C" fn dm_code_name(code: f64) { set_result(code_name(code).as_bytes().to_vec()); }
