// 【追加 0.11945】SXF の図面確認 (SXF 表示機能及び確認機能要件書 (案) R7.12 の表 2 定型確認機能)。0.11944 までは src/cad-engine/sxf-check.ts。
//   決まりの説明は sxf-check.ts の頭と、下の各関数。知らせは OUT_I32 に [重さ (0 誤り・1 注意・2 参考), 項目の長さ, 文の長さ] の並び、OUT_TEXT に項目と文の字を続けて置く。
//   凍結した前の TypeScript は tests/unit/ref/sxf-10972/sxf-check.ts、比べる試験は tests/unit/wasm-kernels-11945.test.ts
use crate::cad::common::acis::{hypot2, js_max, js_min};
use crate::cad::common::measure::ja_fmt;
use crate::base::jsnum::js_round;
use crate::base::jsutil::{js_num_str, js_ws};
use crate::cad::sxf::p21_text::{decode16, starts16, units};
use crate::cad::sxf::feat::LINE_WIDTHS;
use std::collections::{HashMap, HashSet};
use unicode_normalization::UnicodeNormalization;

#[link(wasm_import_module = "env")]
unsafe extern "C" { fn js_pow(x: f64, y: f64) -> f64; }   // JS の Math.pow を呼ぶ

const ERROR: i32 = 0;
const WARN: i32 = 1;
const INFO: i32 = 2;
const JIS_A: [(&str, f64, f64, f64); 5] = [("A0", 841.0, 1189.0, 3.0), ("A1", 594.0, 841.0, 3.0), ("A2", 420.0, 594.0, 2.0), ("A3", 297.0, 420.0, 2.0), ("A4", 210.0, 297.0, 2.0)];   // 名前・短い辺・長い辺・許容差
/// 文を作る入れ物 (UTF-16。レイヤ名などは元の字のまま足す)
#[derive(Default)]
struct T(Vec<u16>);
impl T {
    fn s(mut self, s: &str) -> T { self.0.extend(s.encode_utf16()); self }   // 決まった字を足す
    fn u(mut self, u: &[u16]) -> T { self.0.extend_from_slice(u); self }   // 元の字を足す
    fn n(self, v: f64) -> T { let s = js_num_str(v); self.s(&s) }   // 数を足す (String(数))
    fn g(self, v: usize) -> T { let s = crate::group3(v as u64); self.s(&s) }   // 件数を足す (3 桁の区切り)
}
fn t(s: &str) -> T { T::default().s(s) }   // 字で始まる文を作り始める
/// 知らせを空にする
fn clear() { crate::text_clear(); unsafe { (*(&raw mut crate::OUT_I32)).clear(); } }
/// 知らせを 1 つ足す
fn note(level: i32, item: &str, text: T) {
    let a = crate::text_push(item).1 as i32;
    let b = crate::text_push_u16(&text.0).1 as i32;
    unsafe { (*(&raw mut crate::OUT_I32)).extend([level, a, b]); }
}
/// o の後に、並び v を sep で区切ってつなぐ
fn join(mut o: T, v: impl Iterator<Item = T>, sep: &str) -> T { for (i, x) in v.enumerate() { if i > 0 { o = o.s(sep); } o = o.u(&x.0); } o }
/// A 列の大きさか (許容差つき)
fn a_size(w: f64, h: f64) -> Option<&'static str> { JIS_A.iter().find(|j| (js_min(w, h) - j.1).abs() <= j.3 && (js_max(w, h) - j.2).abs() <= j.3).map(|j| j.0) }
/// 特別延長・例外延長の大きさ (要件書 R7.12 の表 10。短い辺, 長い辺)
const EXT: [(&str, f64, f64); 19] = [("A0×2", 1189.0, 1682.0), ("A0×3", 1189.0, 2523.0), ("A1×3", 841.0, 1783.0), ("A1×4", 841.0, 2378.0), ("A2×3", 594.0, 1261.0), ("A2×4", 594.0, 1682.0),
    ("A2×5", 594.0, 2102.0), ("A3×3", 420.0, 891.0), ("A3×4", 420.0, 1189.0), ("A3×5", 420.0, 1486.0), ("A3×6", 420.0, 1783.0), ("A3×7", 420.0, 2080.0), ("A4×3", 297.0, 630.0),
    ("A4×4", 297.0, 841.0), ("A4×5", 297.0, 1051.0), ("A4×6", 297.0, 1261.0), ("A4×7", 297.0, 1471.0), ("A4×8", 297.0, 1682.0), ("A4×9", 297.0, 1892.0)];
/// 要件書 5-1 (4) の許容差: 600 mm 以下は ±2 mm、超えれば ±3 mm
fn near_len(v: f64, want: f64) -> bool { (v - want).abs() <= if want > 600.0 { 3.0 } else { 2.0 } }
fn ext_size(w: f64, h: f64) -> Option<&'static str> { EXT.iter().find(|j| near_len(js_min(w, h), j.1) && near_len(js_max(w, h), j.2)).map(|j| j.0) }   // 用紙の大きさが延長した判型のどれかなら、その名前
/// 協議で決められる大きさ (要件書 5-2 (5)): 縦か横が A 列の長さで、もう一方が 2523 mm まで
fn negotiable(w: f64, h: f64) -> bool { let a = |v: f64| [210.0, 297.0, 420.0, 594.0, 841.0, 1189.0].iter().any(|&q| near_len(v, q)); (a(w) || a(h)) && w > 0.0 && h > 0.0 && js_max(w, h) <= 2526.0 }
/// ASCII の大小を区別せず同じか
fn eq_i(s: &[u16], p: &str) -> bool { s.len() == p.len() && s.iter().zip(p.bytes()).all(|(&c, q)| c < 0x80 && (c as u8).eq_ignore_ascii_case(&q)) }
/// 空か、- で始まって改行を含まない
fn dash_rest(s: &[u16]) -> bool { s.is_empty() || (s[0] == 45 && !s.iter().any(|c| matches!(c, 10 | 13 | 0x2028 | 0x2029))) }
/// 責任主体 (S・D・C・M) と - を外す
fn strip_owner(s: &[u16]) -> Option<&[u16]> { if s.len() >= 2 && s[1] == 45 && ["S", "D", "C", "M"].iter().any(|p| eq_i(&s[..1], p)) { Some(&s[2..]) } else { None } }
/// 判定の対象外のレイヤか: 図面オブジェクトが SUV (測量。要件書 5-1 (5))、C-ORD (発注用。用紙外図形などから外す)
fn excluded(s: &[u16]) -> bool {
    eq_i(s, "SUV") || strip_owner(s).is_some_and(|r| r.len() >= 3 && eq_i(&r[..3], "SUV") && dash_rest(&r[3..])) || (s.len() >= 5 && eq_i(&s[..5], "C-ORD") && dash_rest(&s[5..]))
}
/// 輪郭線を探すレイヤか: 図面オブジェクトが TTL (要件書 5-2 (7)(8))
fn is_ttl(s: &[u16]) -> bool { let f = |r: &[u16]| r.len() >= 3 && eq_i(&r[..3], "TTL") && dash_rest(&r[3..]); f(s) || strip_owner(s).is_some_and(f) }
/// 文字の番号 (符号位置) を順に
fn points(s: &[u16]) -> impl Iterator<Item = u32> + '_ { char::decode_utf16(s.iter().copied()).map(|r| r.map_or_else(|e| e.unpaired_surrogate() as u32, |c| c as u32)) }
fn half_kana(c: u32) -> bool { (0xFF61..=0xFF9F).contains(&c) }   // 半角カナか
/// 半角に換算した長さ (全角 1 字 = 半角 2 字。半角カナは 1)
fn half_len(s: &[u16]) -> usize { points(s).map(|c| if c < 0x80 || half_kana(c) { 1 } else { 2 }).sum() }
/// レイヤ名が命名の規則に合わない理由 (合えば None)。CAD 製図基準 R7.12 の 1-5-7・要件書 R7.12 の 5-2 (1):
///  責任主体 (S・D・C・M、半角英大文字 1 字) - 図面オブジェクト (半角英大文字 3 字。電気は 4 字も可) [- 作図要素 (電気・機械。半角英数大文字 4 字以下)] [- ユーザ定義領域]。
///  ユーザ定義領域は全角文字か半角英数大文字で、半角に換算して 250 字以下 (土木。電気・機械は 245)。全体は半角 256 字以下。作図要素とユーザ定義領域は省ける。
///  作図要素は半角英数大文字なので、ユーザ定義領域と同じ字の決まりの中に入る (どちらかは見分けない)。付属資料のレイヤ名一覧との照合はしない (要件書のとおり)
fn layer_problem(name: &[u16]) -> Option<T> {
    let mut parts = name.splitn(3, |&c| c == 45);
    let (own, Some(obj)) = (parts.next().unwrap(), parts.next()) else { return Some(t("責任主体と図面オブジェクトをハイフンでつないでいません")) };
    if own.len() != 1 || ![83, 68, 67, 77].contains(&own[0]) { return Some(t("責任主体が S・D・C・M でありません")); }
    if !(3..=4).contains(&obj.len()) || !obj.iter().all(|c| (65..=90).contains(c)) { return Some(t("図面オブジェクトが半角英大文字 3 字でありません")); }
    if let Some(rest) = parts.next() {
        if rest.is_empty() { return Some(t("ハイフンの後が空です")); }
        for c in points(rest) {
            if c < 0x20 || c == 0x7F { return Some(t("制御文字があります")); }
            let ok = if c < 0x80 { matches!(c, 65..=90 | 48..=57 | 45) } else { !half_kana(c) };
            if !ok { return Some(t("半角英数大文字・全角文字のほかの字 (").u(&[c as u16]).s(") があります")); }   // ここに来るのは BMP の字だけ
        }
        if half_len(rest) > 250 { return Some(t("ユーザ定義領域が長すぎます (半角に換算して 250 字まで)")); }
    }
    if half_len(name) > 256 { return Some(t("全体が長すぎます (半角に換算して 256 字まで)")); }
    None
}

/// 読み取りで分かる確認 (表 2 の 1・5・6・9・11・12・14・15・16)。d は [用紙があるか, 幅, 高さ, ユーザ定義色の数, JIS に無い文字の数, 縦書きの横書きの数,
/// レイヤの数, 線種の数, 線幅の数, 版の字の長さ, レイヤ名の長さ…, 線種名の長さ…, 線幅…]、p は字 (レイヤ名・線種名・版) を続けたもの
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sxf_at_parse(p: *const u16, pn: usize, d: *const f64, dn: usize) { unsafe {
    clear();
    let (mut txt, d) = (units(p, pn), std::slice::from_raw_parts(d, dn));
    let (w, h) = (d[1], d[2]);
    let (nl, nf, nw) = (d[6] as usize, d[7] as usize, d[8] as usize);
    let mut take = |n: usize| { let (a, b) = txt.split_at(n); txt = b; a };
    let layers: Vec<&[u16]> = d[10..10 + nl].iter().map(|&n| take(n as usize)).collect();
    for &n in &d[10 + nl..10 + nl + nf] { take(n as usize); }   // 線種の名前は読み飛ばす
    let version = take(d[9] as usize);
    let used = &d[10 + nl + nf..10 + nl + nf + nw];
    if d[0] == 0.0 { note(ERROR, "用紙", t("用紙フィーチャがありません (SFC 編 1-4-2: 用紙が無い図面は、図形が無いのと同じ扱い。図形はそのまま表示しています)")); }
    else {
        // 【変更 0.14381】要件書 5-2 (5) の表 10: 特別延長・例外延長の大きさも合っているとする。片方の辺だけが A 列の長さのものは協議による大きさ
        let a = a_size(w, h).or_else(|| ext_size(w, h));
        let head = match a { Some(a) => t(a).s(" "), None => T::default() };
        let why = if a.is_some() { "" } else if negotiable(w, h) { " (A 列・特別延長・例外延長の大きさではありません。協議による大きさか確かめてください)" } else { " (CAD 製図基準の図面の大きさではありません)" };
        note(if a.is_some() { INFO } else { WARN }, "図面の大きさ", head.n(js_round(w)).s(" × ").n(js_round(h)).s(" mm").s(why));
        // 【変更 0.1096】R7.12 の 1-4-2: 横長が正位。高い構造物などは関係者の協議で縦長にできる (要件書 5-2 (6) は目視確認)
        if w < h { note(WARN, "図面の正位", t("用紙が縦長です (横長が正位。高い構造物などで協議して縦長にした図面なら問題ありません)")); }
    }
    let bad: Vec<(&[u16], T)> = layers.iter().filter(|n| !excluded(n)).filter_map(|n| layer_problem(n).map(|p| (*n, p))).collect();
    if !bad.is_empty() {
        let o = t("命名の規則 (責任主体-図面オブジェクト-ユーザ定義領域。CAD 製図基準 R7.12 の 1-5-7) に合わない名前 ").n(bad.len() as f64).s(" 個: ");
        note(WARN, "レイヤ名", join(o, bad.iter().take(8).map(|(n, p)| T::default().u(n).s(" (").u(&p.0).s(")")), "、").s(if bad.len() > 8 { " ほか" } else { "" }));
    }
    let some = |v: f64| v != 0.0 && !v.is_nan();
    // 【変更 0.14381】色 (5-2 (9)) と線種 (5-2 (11)) は定義の数でなく、使っている図形で確かめる (sxf_sheet_end)
    let of = |w: f64| LINE_WIDTHS.iter().copied().find(|v| (v - w).abs() <= v * 0.1);   // 基準の 9 種類 (±10 %) のどれか
    let mm = |w: f64| T::default().n(w).s(" mm");
    let odd: Vec<f64> = used.iter().copied().filter(|&w| of(w).is_none()).collect();
    if !odd.is_empty() { note(WARN, "線幅", join(t("0.13〜2 mm の 9 種類以外の線幅: "), odd.iter().take(8).map(|&w| mm(w)), "、")); }
    // 【変更 0.14381】太さの比率は計算でなく、要件書 表 11 の組合せのどれかに収まるかで決める。0.13 mm (寸法線・引出線) と 1.4 mm (輪郭線) は
    //   比率の外なので、それを除いて収まれば合っているとする
    let std: Vec<f64> = LINE_WIDTHS.iter().copied().filter(|v| used.iter().any(|&w| of(w) == Some(*v))).collect();
    const ROWS: [[f64; 3]; 5] = [[0.13, 0.25, 0.5], [0.18, 0.35, 0.7], [0.25, 0.5, 1.0], [0.35, 0.7, 1.4], [0.5, 1.0, 2.0]];
    let fits = |skip: &[f64]| ROWS.iter().any(|r| std.iter().all(|v| skip.contains(v) || r.contains(v)));
    if ![&[][..], &[0.13], &[1.4], &[0.13, 1.4]].iter().any(|k| fits(k)) {
        note(INFO, "線幅の比率", join(t("太さの組合せ "), std.iter().map(|&w| mm(w)), "、").s(" は、1:2:4 の組合せ (要件書 表 11) に収まりません (寸法線・引出線・輪郭線の太さを除いて見てください)"));
    }
    if some(d[4]) { note(WARN, "文字コード", t("JIS X 0208 に無い文字を含む文字列が ").n(d[4]).s(" 個あります")); }
    if some(d[5]) { note(WARN, "文字配置", t("縦書きフォント (@ で始まる名前) で横書きの文字が ").n(d[5]).s(" 個あります")); }
    if !version.is_empty() { note(if eq_i(version, "3.0") || eq_i(version, "3.1") { INFO } else { WARN }, "SXF の版", t("Ver.").u(version)); }
}}

/// 寸法の数字: 前に R・φ・□ が付いてもよい数 (3 桁の区切りの , を許す)。返すのは値と小数の桁数
fn dim_num(s: &str) -> Option<(f64, usize)> {
    let s = s.strip_prefix(['R', 'r', 'φ', '∅', 'Ø', 'Φ', '□']).unwrap_or(s);
    let (ip, fp) = match s.split_once('.') { Some((a, b)) => (a, Some(b)), None => (s, None) };
    let digits = |t: &str| !t.is_empty() && t.bytes().all(|c| c.is_ascii_digit());
    if fp.is_some_and(|f| !digits(f)) { return None; }
    let mut g = ip.split(',');
    let first = g.next()?;
    if !digits(first) || (ip.contains(',') && (first.len() > 3 || !g.all(|q| q.len() == 3 && digits(q)))) { return None; }
    let v = format!("{}.{}", ip.replace(',', ""), fp.unwrap_or("0")).parse().ok()?;
    Some((v, fp.map_or(0, str::len)))
}
/// 【追加 0.7902】長さ寸法の数字と、図形の上で測った長さが合うか。合うとみなすのは、数字 × (1・1000・10・0.001) と測った長さの差が、数字の最後の桁の
/// 1 つ分 (× 倍率) までのもの。数字で読めない寸法は比べない。d は [測った長さ, 字の長さ] × n、p は字を続けたもの
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sxf_dim_note(p: *const u16, pn: usize, d: *const f64, n: usize) { unsafe {
    clear();
    let (mut txt, d) = (units(p, pn), if n == 0 { &[] } else { std::slice::from_raw_parts(d, n * 2) });
    let (mut checked, mut n_bad) = (0usize, 0usize);
    let mut bad: Vec<T> = Vec::new();
    for q in d.as_chunks::<2>().0 {
        let (len, (s, rest)) = (q[0], txt.split_at(q[1] as usize));
        txt = rest;
        let norm: String = String::from_utf16_lossy(s).nfkc().filter(|&c| !js_ws(c)).collect();
        let Some((v, dec)) = dim_num(&norm) else { continue };
        if !len.is_finite() || !(v > 0.0) { continue; }
        checked += 1;
        let unit = if dec > 0 { js_pow(10.0, -(dec as f64)) } else { 1.0 };
        // 数字に掛けて図形の長さに合わせる倍率 (mm で描いた図に m・cm で書いた数字、m で描いた図に mm で書いた数字)
        if [1.0, 1000.0, 10.0, 0.001].iter().any(|k| (v * k - len).abs() <= unit * k + 1e-6 * js_max(1.0, len)) { continue; }
        n_bad += 1;
        if bad.len() < 6 { bad.push(t("「").u(s).s("」は ").s(&ja_fmt(js_round(len * 1000.0) / 1000.0, 0, 3))); }
    }
    if n_bad == 0 { return; }
    let more = n_bad > bad.len();
    let o = t("長さ寸法 ").g(checked).s(" 個のうち ").g(n_bad).s(" 個は、数字と図形の上の長さ (補助線の間) が合いません。例: ");
    note(INFO, "寸法の値", join(o, bad.into_iter(), "、").s(if more { " ほか" } else { "" }).s("。縮尺どおりに描いていない図 (ノンスケール) では合わないことがあります"));
}}

/// 1 か所の $$ATRU$$番号$$名前$$色$$R_G_B を読む (名前と 3 つの色)
fn atru(s: &[u16]) -> Option<(&[u16], [f64; 3])> {
    // 【追加 0.12242】$$ATRU$$ で始まらない切れ端は読まない。呼ぶ側は \0 でつないで渡すので、ファイルの中に \0 があると 8 字に満たない
    //   切れ端ができ、下の &s[8..] で部品が止まった (壊れた P21・SFC が「ビューワの不具合かもしれません」になった)
    if !starts16(s, 0, b"$$ATRU$$") { return None; }
    let mut i = 8;   // $$ATRU$$ の後
    let digits = |i: &mut usize, max: usize| { let a = *i; while *i < s.len() && *i - a < max && (48..=57).contains(&s[*i]) { *i += 1; } &s[a..*i] };
    let field = |i: &mut usize, min: usize, max: usize| { let a = *i; while *i < s.len() && !matches!(s[*i], 36 | 39 | 10) { *i += 1; } let q = &s[a..*i]; if q.len() >= min && q.len() <= max && starts16(s, *i, b"$$") { *i += 2; Some(q) } else { None } };
    if digits(&mut i, usize::MAX).is_empty() || !starts16(s, i, b"$$") { return None; }
    i += 2;
    let name = field(&mut i, 1, 80)?;
    field(&mut i, 0, 40)?;
    let mut rgb = [0.0; 3];
    for k in 0..3 {
        if k > 0 { if s.get(i) != Some(&95) { return None; } i += 1; }
        let q = digits(&mut i, 3);
        if q.is_empty() { return None; }
        rgb[k] = q.iter().fold(0.0, |a, &c| a * 10.0 + (c - 48) as f64);
    }
    Some((name, rgb))
}
/// 【追加 0.2544】属性付加機構の背景色を知らせる。p は $$ATRU$$ で始まる所を \0 でつないだもの、seen はここまでに形の合った数 (64 まで)。
/// 返すのは合った数。背景色があれば知らせを置き、-(色 0xRRGGBB + 1) を返す (各成分は 255 まで)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sxf_background(p: *const u16, pn: usize, seen: i32) -> i32 { unsafe {
    clear();
    let mut n = seen;
    for s in units(p, pn).split(|&c| c == 0) {
        if n >= 64 { break; }
        let Some((name, c)) = atru(s) else { continue };
        n += 1;
        if String::from_utf16_lossy(&decode16(name, false, false)) != "背景色" { continue; }
        let nm = if c == [0.0; 3] { "黒" } else if c == [255.0; 3] { "白" } else { "RGB" };
        note(INFO, "背景色", t("作図した CAD の画面の背景色は ").s(nm).s(" (").n(c[0]).s(", ").n(c[1]).s(", ").n(c[2]).s(") です (属性付加機構の「背景色」)。画面ではこの色を地にして表示し、印刷は白い紙にします"));
        let v = c.map(|x| x.min(255.0) as i32);
        return -((v[0] << 16 | v[1] << 8 | v[2]) + 1);
    }
    n
}}

// ---- 用紙に並べた後で分かる確認 ----
#[derive(Clone, Copy)]
struct Side { horiz: bool, at: f64, lt: usize, w: f64 }   // 用紙の縁に沿う長い辺 (線種は字の番号)
#[derive(Default)]
struct Sheet { defs: bool, bg: [f64; 3], pats: HashMap<usize, Vec<f64>>, odd_color: usize, same_bg: usize, odd_lt: Vec<usize>, stubs: Vec<[(u64, u64); 2]>, w: f64, h: f64, words: Vec<(Vec<u16>, bool, bool)>, outside: usize, small: usize, big: usize, dup: usize, seen: HashSet<Vec<u64>>, ttl: bool, sides: Vec<Side> }   // words = (字, 対象外のレイヤか, TTL か)
static mut SHEET: Option<Sheet> = None;
fn sheet() -> &'static mut Sheet { unsafe { (*(&raw mut SHEET)).as_mut().unwrap() } }   // 今の確認 (sxf_sheet_begin の後)
fn key(v: f64) -> u64 { let r = v + 0.0; if r.is_nan() { u64::MAX } else { r.to_bits() } }   // 比べるための数 (-0 は 0、NaN は 1 つに)
fn r6(v: f64) -> u64 { key(js_round(v * 1e4) / 1e4) }   // 座標を小数 4 桁で丸める (同じ形の見比べ用)
impl Sheet {
    fn side(&mut self, a: &[f64], b: &[f64], lt: usize, w: f64) {   // 用紙の辺の半分以上の横線・縦線を控える
        let tol = 0.01;
        if (a[1] - b[1]).abs() <= tol && (b[0] - a[0]).abs() >= self.w / 2.0 { self.sides.push(Side { horiz: true, at: (a[1] + b[1]) / 2.0, lt, w }); }
        else if (a[0] - b[0]).abs() <= tol && (b[1] - a[1]).abs() >= self.h / 2.0 { self.sides.push(Side { horiz: false, at: (a[0] + b[0]) / 2.0, lt, w }); }
    }
    /// 輪郭線と余白 (要件書 R7.12 の 5-2 (7)(8)、CAD 製図基準 R7.12 の 1-4-3 表 1-2)。輪郭線は TTL レイヤの線分か折線で作った長方形。
    ///  用紙の縁に沿う長い辺 (用紙の辺の半分以上) のうち一番外側の上下左右を輪郭線とみる。線種は実線。太さ (1.4 mm) と余白 (20 mm 以上) を判定するのは A1 のときだけ。
    ///  余白は線幅を考えずに中心線と用紙の端の離れで測り、許容差は ±0.01 mm (要件書 5-1 (1) 表 5)
    fn outline(&self) {
        if !(self.w > 0.0 && self.h > 0.0) { return; }
        let pick = |horiz: bool, low: bool| {
            let mut best: Option<(usize, Side)> = None;
            for (i, g) in self.sides.iter().enumerate() { if g.horiz == horiz && best.is_none_or(|(_, b)| if low { g.at < b.at } else { g.at > b.at }) { best = Some((i, *g)); } }
            best
        };
        let all = (pick(true, true), pick(true, false), pick(false, true), pick(false, false));
        let (b, tp, l, r) = match all {
            (Some(b), Some(t), Some(l), Some(r)) if b.0 != t.0 && l.0 != r.0 => (b.1, t.1, l.1, r.1),
            _ => return note(WARN, "輪郭線", t(if self.ttl { "TTL レイヤに、用紙に沿った長方形の輪郭線が見つかりません" } else { "輪郭線を置く TTL レイヤがありません (輪郭線は TTL レイヤの線分か折線の長方形)" })),
        };
        let sides = [b, tp, l, r];
        let a = a_size(self.w, self.h);
        let mut text = t("線分か折線の長方形 (").n(js_round(r.at - l.at)).s(" × ").n(js_round(tp.at - b.at)).s(" mm)");
        let mut level = INFO;
        let lt = |g: &Side| &self.words[g.lt].0[..];
        if let Some(g) = sides.iter().find(|g| !lt(g).is_empty() && !eq_i(lt(g), "continuous")) { level = WARN; text = text.s("。実線でない辺があります (").u(lt(g)).s(")"); }
        if a == Some("A1") {
            let mut thin: Vec<f64> = Vec::new();
            for g in sides.iter().filter(|g| (g.w - 1.4).abs() > 1.4 * 0.1) { if !thin.contains(&g.w) { thin.push(g.w); } }
            if !thin.is_empty() { level = WARN; text = join(text.s("。A1 の輪郭線の太さは 1.4 mm (この図面は "), thin.iter().map(|&w| T::default().n(w).s(" mm")), "・").s(")"); }
        }
        note(level, "輪郭線", text);
        let m = [l.at, b.at, self.w - r.at, self.h - tp.at];   // 左・下・右・上
        // 許容差が 0.01 mm なので 0.01 mm まで出す (19.96 mm を 20.0 と出すと、なぜ警告なのか分からない)
        let f = |v: f64| js_round(v * 100.0) / 100.0;
        let mt = t("左 ").n(f(m[0])).s("・下 ").n(f(m[1])).s("・右 ").n(f(m[2])).s("・上 ").n(f(m[3])).s(" mm");
        match a {
            Some("A1") => if m.iter().any(|&v| v < 20.0 - 0.01) { note(WARN, "余白", mt.s(" (A1 の余白は 20 mm 以上)")); } else { note(INFO, "余白", mt); },
            Some(a) => note(INFO, "余白", mt.s(" (").s(a).s(" の余白は判定の対象外。CAD 製図基準 表 1-2 の標準は A0 28・A2 14・A3 10 mm 以上)")),
            None => note(INFO, "余白", mt),
        }
    }
}
/// 既定義の 16 色 (要件書 R7.12 の表 8)
const STD_COLORS: [[f64; 3]; 16] = [[0.0, 0.0, 0.0], [255.0, 0.0, 0.0], [0.0, 255.0, 0.0], [0.0, 0.0, 255.0], [255.0, 255.0, 0.0], [255.0, 0.0, 255.0], [0.0, 255.0, 255.0], [255.0, 255.0, 255.0],
    [192.0, 0.0, 128.0], [192.0, 128.0, 64.0], [255.0, 128.0, 0.0], [128.0, 192.0, 128.0], [0.0, 128.0, 255.0], [128.0, 64.0, 255.0], [192.0, 192.0, 192.0], [128.0, 128.0, 128.0]];
/// 同じ色か (要件書 5-1 (3): RGB のそれぞれ ±5)
fn same_color(a: &[f64], b: &[f64; 3]) -> bool { (0..3).all(|k| (a[k] - b[k]).abs() <= 5.0) }
/// ユーザ定義線種 [線, 空き, …] (空きは負でもよい) が CAD 製図基準の線種に当てはまるか (要件書 5-1 (2) の表 7)。tol は ±0.1d
fn pattern_ok(p: &[f64], tol: f64) -> bool {
    let eq = |a: f64, b: f64| (a - b).abs() <= tol + 1e-9;
    let line: Vec<f64> = p.iter().step_by(2).map(|v| v.abs()).collect();
    let gap: Vec<f64> = p.iter().skip(1).step_by(2).map(|v| v.abs()).collect();
    let all = |v: &[f64]| v.iter().all(|&x| eq(x, v[0]));
    match p.len() {
        2 | 4 => true,
        6 => (0..3).any(|k| { let (a, b) = (line[(k + 1) % 3], line[(k + 2) % 3]); eq(a, b) && !eq(line[k], a) }) || (all(&line) && all(&gap)),
        8 => (0..4).any(|k| { let o: Vec<f64> = (1..4).map(|j| line[(k + j) % 4]).collect(); all(&o) && line[k] > o[0] + tol })
            || (0..2).any(|k| eq(line[k], line[k + 1]) && eq(line[k + 2], line[(k + 3) % 4])) || (all(&line) && all(&gap)),
        _ => false,
    }
}
/// 始める (用紙の幅と高さ (mm)、背景色 0xRRGGBB)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sxf_sheet_begin(w: f64, h: f64, bg: u32) { unsafe { SHEET = Some(Sheet { w, h, bg: [(bg >> 16 & 255) as f64, (bg >> 8 & 255) as f64, (bg & 255) as f64], ..Default::default() }); }}
/// 【追加 0.14401】定義 (用紙・部分図・作図グループ・作図部品) の 1 つを始める。重複図形は定義ごとに判定する (要件書 5-2 (3))。
/// 呼んだ後の図形の記録は重複だけを数え、それまでに数えた重複は捨てる
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sxf_sheet_group() { let g = sheet(); if !g.defs { g.defs = true; g.dup = 0; } g.seen.clear(); }
/// 線種の番号 i (sxf_sheet_word の順) の模様 (ユーザ定義線種だけ)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sxf_sheet_pattern(i: usize, p: *const f64, n: usize) { unsafe { sheet().pats.insert(i, if n == 0 { Vec::new() } else { std::slice::from_raw_parts(p, n).to_vec() }); }}
/// レイヤ・線種の名前を足す (番号は足した順に 0 から)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sxf_sheet_word(p: *const u16, n: usize) { unsafe { let s = units(p, n); sheet().words.push((s.to_vec(), excluded(s), is_ttl(s))); }}
/// 図形の記録を足す: [種類, レイヤ, 印 (1 = 色がある・2 = 線幅がある), r, g, b, 線種, 線幅, 範囲 4 つ (無ければ NaN)] の後に、
/// 0 そのほか []・1 文字 [大きさを確かめる高さ (縦書きは NaN), 高さ, x, y, 回転, 中身の字の番号]・2 線 [x, y, x, y]・3 円弧 [中心, 半径, 始め, 終わり, 時計回り]・4 円 [中心, 半径]・5 折れ線 [閉じ, n, x, y…]・
/// 6 配置 [名前の字の番号, x, y, x の倍率, y の倍率, 回転]・7 そのほかの形 [中身の字の番号] (6・7 は sxf_sheet_group の後だけ)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sxf_sheet_add(p: *const f64, len: usize) { unsafe {
    let d = if len == 0 { &[] } else { std::slice::from_raw_parts(p, len) };
    let g = sheet();
    let mut i = 0;
    while i < len {
        let q = &d[i..];
        let v = &q[12..];
        let op = q[0] as u32;
        i += 12 + match op { 0 => 0, 1 => 6, 2 => 4, 3 => 6, 4 => 3, 6 => 6, 7 => 1, _ => 2 + v[1] as usize * 2 };
        let (layer, lt) = (q[1] as usize, q[6] as usize);
        let (ex, ttl) = (g.words[layer].1, g.words[layer].2);
        if ttl && !g.defs {
            g.ttl = true;
            let w = if q[7].is_nan() { 0.0 } else { q[7] };
            if op == 2 { g.side(&v[..2], &v[2..4], lt, w); }
            else if op == 5 {
                let n = v[1] as usize;
                let c = &v[2..2 + n * 2];
                for k in 1..n { g.side(&c[k * 2 - 2..], &c[k * 2..], lt, w); }
                if v[0] != 0.0 && n > 2 { g.side(&c[n * 2 - 2..], c, lt, w); }
            }
        }
        if ex { continue; }
        // 色 (5-2 (9))・背景同色 (5-2 (10))・線種 (5-2 (11))
        if !g.defs && q[2] as u32 & 1 != 0 {
            if !STD_COLORS.iter().any(|c| same_color(&q[3..6], c)) { g.odd_color += 1; }
            if same_color(&q[3..6], &g.bg) { g.same_bg += 1; }
        }
        if let Some(p) = g.pats.get(&lt).filter(|_| !g.defs) {
            let d = if q[7] > 0.0 { q[7] } else { 0.13 };
            if !pattern_ok(p, d * 0.1) && !g.odd_lt.contains(&lt) { g.odd_lt.push(lt); }
        }
        // 用紙外図形: 用紙の外にはみ出す図形
        if !g.defs && g.w > 0.0 && g.h > 0.0 && q[8].is_finite() && (q[8] < -0.5 || q[9] < -0.5 || q[10] > g.w + 0.5 || q[11] > g.h + 0.5) { g.outside += 1; }
        // 重複図形: 同じ形・同じ属性 / ショートベクトル: 長さ 0.01 mm 未満の線分 / 文字の大きさ: 0.6〜20 mm
        let mut k: Vec<u64> = vec![op as u64];
        match op {
            1 => {
                if !g.defs { if v[0] < 0.6 - 0.01 { g.small += 1; } else if v[0] > 20.0 + 0.01 { g.big += 1; } }
                k.extend([r6(v[1]), r6(v[2]), r6(v[3]), r6(v[4]), v[5].to_bits()]);
            }
            2 => {
                if !g.defs && hypot2(v[2] - v[0], v[3] - v[1]) < 0.01 { g.stubs.push([(r6(v[0]), r6(v[1])), (r6(v[2]), r6(v[3]))]); }
                let dx = v[2] - v[0];
                let swap = (if dx != 0.0 && !dx.is_nan() { dx } else { v[3] - v[1] }) < 0.0;   // 線の端は x、同じなら y の小さい方から
                let (s, t) = if swap { (&v[2..4], &v[..2]) } else { (&v[..2], &v[2..4]) };
                k.extend([r6(s[0]), r6(s[1]), r6(t[0]), r6(t[1])]);
            }
            3 => { k.extend(v[..5].iter().map(|&x| r6(x))); k.push(v[5] as u64); }
            4 => k.extend(v[..3].iter().map(|&x| r6(x))),
            5 => {
                let n = v[1] as usize;
                if n < 2 { continue; }
                let c = &v[2..2 + n * 2];
                if !g.defs && n == 2 && hypot2(c[2] - c[0], c[3] - c[1]) < 0.01 { g.stubs.push([(r6(c[0]), r6(c[1])), (r6(c[2]), r6(c[3]))]); }
                if n > 64 { continue; }
                k.extend(c.iter().map(|&x| r6(x)));
            }
            6 => { k.push(v[0].to_bits()); k.extend(v[1..6].iter().map(|&x| r6(x))); }
            7 => k.push(v[0].to_bits()),
            _ => continue,
        }
        k.extend([q[1].to_bits(), q[2].to_bits(), key(q[3]), key(q[4]), key(q[5]), q[6].to_bits(), key(q[7])]);
        if !g.seen.insert(k) { g.dup += 1; }
    }
}}
/// 終わり (表 2 の 2・3・4・13 と 7・8)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sxf_sheet_end() { unsafe {
    clear();
    let Some(g) = (*(&raw mut SHEET)).take() else { return };
    if g.outside > 0 { note(WARN, "用紙外図形", t("用紙の外にはみ出す図形が ").g(g.outside).s(" 個あります")); }
    if g.dup > 0 { note(WARN, "重複図形", t("同じ位置・同じ属性の図形が ").g(g.dup).s(" 個あります")); }
    // 【変更 0.14381】ショートベクトルは「2 つ以上連続している」0.01 mm 未満の線分・2 点の折線 (要件書 5-2 (4))
    let mut ends: HashMap<(u64, u64), usize> = HashMap::new();
    for s in &g.stubs { *ends.entry(s[0]).or_default() += 1; if s[1] != s[0] { *ends.entry(s[1]).or_default() += 1; } }
    let short = g.stubs.iter().filter(|s| ends[&s[0]] > 1 || ends[&s[1]] > 1).count();
    if short > 0 { note(INFO, "ショートベクトル", t("長さ 0.01 mm 未満の線分が 2 つ以上続いている所があります (").g(short).s(" 個)")); }
    if g.odd_color > 0 { note(WARN, "色", t("既定義の 16 色以外の色の図形が ").g(g.odd_color).s(" 個あります")); }
    if g.same_bg > 0 { note(WARN, "背景同色", t("背景色と同じ色の図形が ").g(g.same_bg).s(" 個あります")); }
    if !g.odd_lt.is_empty() { note(WARN, "線種", join(t("CAD 製図基準の線種に当てはまらないユーザ定義線種: "), g.odd_lt.iter().take(8).map(|&i| T::default().u(&g.words[i].0)), "、")); }
    if g.small + g.big > 0 { note(WARN, "文字の大きさ", t("0.6〜20 mm の範囲外の文字が ").g(g.small + g.big).s(" 個あります (小さい ").n(g.small as f64).s("・大きい ").n(g.big as f64).s(")")); }
    g.outline();
}}
