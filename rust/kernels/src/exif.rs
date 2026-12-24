// 【追加 0.9471】写真の Exif の読み (作者の依頼「EXIF に関係する処理を Rust/WebAssembly に移す」2026-12-18)。
// 0.9462 までは TypeScript の 4 か所がそれぞれ読んでいた。読み方 (壊れた・切れた写真での振る舞いも) はそれぞれのまま写した:
//   exif_read  : 属性の欄・状態の帯・写真台帳・地図の Exif (formats/image/exif.ts の Exif.fromJpeg・fromTiff。JPEG の印をたどって
//                APP1 の Exif を探し、IFD0・Exif・GPS の IFD の決まった項目を読む)
//   exif_raw   : 信憑性の確かめとファイルの順序の撮影日時 (delivery/photo-auth.ts の PhotoAuth.exifRaw。書かれたままのバイト列)
//   exif_date  : 写真の簡易整合確認の撮影日 (common/photo-check.ts の exifDateOf)
//   exif_orient: ブラウザが描けない JPEG の予備の向き (formats/image/jpeg-fallback.ts の exifOrientation)
// 【第 2 段】項目の名前・表示の文字 (度・秒・mm の丸め)・GPS の計算もここ。JS に残したのは、ファイルから先頭を読む所と、
// 型 2・129 の文字の復号 (UTF-8・Shift_JIS の見分け。ブラウザの TextDecoder を使う、common/text-encoding の decodeShortText) だけ。
// Exif の読み方・出し方を直すときはこのファイルだけを直せばよい。
// 前の TypeScript は tests/unit/ref/exif-ts.ts に凍結し、wasm-kernels-9471.test.ts が壊した写真で同じ結果かを比べる。
use std::vec::Vec;

/// TIFF の並び (II は小さい方から、MM は大きい方から) で数を読む。外は None
#[derive(Clone, Copy)]
struct Tiff<'a> { b: &'a [u8], le: bool }
impl<'a> Tiff<'a> {
    fn u16(&self, o: u64) -> Option<u32> {   // 位置 o の 16 ビット (ファイルのバイト順。範囲外は None)
        if o.checked_add(2)? > self.b.len() as u64 { return None; }
        let o = o as usize;
        let (a, c) = (self.b[o] as u32, self.b[o + 1] as u32);
        Some(if self.le { a | (c << 8) } else { (a << 8) | c })
    }
    fn u32(&self, o: u64) -> Option<u32> {   // 位置 o の 32 ビット (範囲外は None)
        if o.checked_add(4)? > self.b.len() as u64 { return None; }
        let o = o as usize;
        let s = [self.b[o], self.b[o + 1], self.b[o + 2], self.b[o + 3]];
        Some(if self.le { u32::from_le_bytes(s) } else { u32::from_be_bytes(s) })
    }
    fn i32(&self, o: u64) -> Option<i32> { self.u32(o).map(|v| v as i32) }   // 位置 o の符号つき 32 ビット
}

// ---- exif_read・exif_finish (属性の欄などの Exif) ------------------------------------------------
// 【変更 0.9471 第 2 段】項目の名前・表示の文字 (F 値・mm・露出時間・向き・GPS の度と高さ) もここで作る。JS が受け持つのは
// 文字の復号だけ (Shift_JIS の見分けは JS の TextDecoder を使うため): exif_read が復号の要る文字を渡し、JS が復号して
// exif_finish に返すと、結果の JSON (名前 → 値。前の Exif._readTiff と同じ形・同じ順) を作る。
// 表示の文字は前の JS (_pretty・_exposure・_formatGps) と 1 文字も違わないよう、JS の数の文字 (js_num)・丸め (js_round)・
// 文字から数 (js_to_number)・型の混じった比べ (値が文字や配列のときも) を写した。

/// Exif.TAGS (IFD0・Exif の IFD の項目の名前)
const TAG_NAMES: &[(u16, &str)] = &[
    (0x010F, "メーカー"), (0x0110, "機種"), (0x0112, "向き(Orientation)"),
    (0x011A, "X解像度"), (0x011B, "Y解像度"), (0x0128, "解像度単位"),
    (0x0131, "ソフトウェア"), (0x0132, "更新日時"), (0x013B, "作成者"),
    (0x8298, "著作権"), (0x0100, "画像幅"), (0x0101, "画像高さ"),
    (0x9003, "撮影日時"), (0x9004, "デジタル化日時"),
    (0x829A, "露出時間"), (0x829D, "F値"), (0x8827, "ISO感度"),
    (0x9204, "露出補正"), (0x920A, "焦点距離"), (0xA002, "画素数(幅)"), (0xA003, "画素数(高さ)"),
    (0x9207, "測光モード"), (0x9209, "フラッシュ"), (0xA405, "35mm換算焦点距離"),
    (0xA434, "レンズ"),
    // 【追加 0.1108】画像の説明 (IFD0)、撮影時刻の時差 (Exif 2.31、OffsetTime*)、Exif 3.0 (CIPA DC-008-2023・JEITA CP-3451G) で足されたタグ
    (0x010E, "画像の説明"),
    (0x9010, "更新日時の時差"), (0x9011, "撮影日時の時差"), (0x9012, "デジタル化日時の時差"),
    (0xA436, "表題"), (0xA437, "撮影者"), (0xA438, "編集者"), (0xA439, "カメラのファームウェア"),
    (0xA43A, "RAW 現像ソフト"), (0xA43B, "画像編集ソフト"), (0xA43C, "メタデータ編集ソフト"),
];
/// Exif.GPS_TAGS (GPS の IFD。値は数のまま持ち、最後に度・m の文字にする)
const GPS_NAMES: &[(u16, &str)] = &[
    (0x0001, "GPS緯度(N/S)"), (0x0002, "GPS緯度"), (0x0003, "GPS経度(E/W)"),
    (0x0004, "GPS経度"), (0x0005, "GPS高度基準"), (0x0006, "GPS高度"),
    (0x0012, "GPS測地系"), (0x001D, "GPS日付"),
];
/// 【変更 0.3891】向きの名前 (鏡に映した向き 2・4・5・7 も)
const ORIENT_NAMES: [&str; 8] = ["通常", "左右反転", "180°回転", "上下反転", "左右反転・反時計回り90°", "時計回り90°", "左右反転・時計回り90°", "反時計回り90°"];

fn name_of(group: u8, tag: u32) -> Option<&'static str> {   // タグ番号 tag の名前 (group 1 は GPS)
    let t = if group == 1 { GPS_NAMES } else { TAG_NAMES };
    t.iter().find(|x| x.0 as u32 == tag).map(|x| x.1)
}

/// JS の値のうち、ここに出てくるもの (数・数の配列・文字)
#[derive(Clone, Debug)]
enum JV { Num(f64), Arr(Vec<f64>), Str(String) }

/// JS の Number の文字 (Number.prototype.toString)。最短で元に戻る桁 (Rust の {:e} と同じ桁) を JS の書き方に並べる
fn js_num(x: f64) -> String {
    if x.is_nan() { return "NaN".into(); }
    if x == 0.0 { return "0".into(); }
    if x.is_infinite() { return if x > 0.0 { "Infinity".into() } else { "-Infinity".into() }; }
    let e = format!("{:e}", x.abs());
    let (m, ex) = e.split_once('e').unwrap();
    let mut digits: String = m.chars().filter(|c| *c != '.').collect();
    let k = digits.len() as i32;
    let n = ex.parse::<i32>().unwrap() + 1;
    // 同じ桁数で元に戻る候補が 2 つあり、本当の値がちょうど真ん中のときは、JS は末尾が偶数の方を選ぶ (ECMA-262 Number::toString)。
    // Rust は大きい方を出すことがある (例 0.127552032470703125 → JS 0.12755203247070312)。本当の値を全部の桁で書いて確かめる
    // (真ん中になるのは本当の値が k + 1 桁で書けるときで、2 つの候補がどちらも元に戻るのは k が 16 以上のときだけ)
    if k >= 16 && digits.as_bytes()[k as usize - 1] % 2 == 1 {
        let full = format!("{:.800e}", x.abs());
        let (fm, fe) = full.split_once('e').unwrap();
        if fe.parse::<i32>().unwrap() + 1 == n {
            let fd: Vec<u8> = fm.bytes().filter(|c| *c != b'.').collect();
            let rest = &fd[k as usize..];
            if rest.first() == Some(&b'5') && rest[1..].iter().all(|&c| c == b'0') {
                let lower = &fd[..k as usize];
                if lower[k as usize - 1].is_multiple_of(2) && lower != digits.as_bytes() { digits = String::from_utf8(lower.to_vec()).unwrap(); }
            }
        }
    }
    let mut s = String::new();
    if x < 0.0 { s.push('-'); }
    if k <= n && n <= 21 {
        s.push_str(&digits);
        for _ in 0..(n - k) { s.push('0'); }
    } else if 0 < n && n <= 21 {
        s.push_str(&digits[..n as usize]); s.push('.'); s.push_str(&digits[n as usize..]);
    } else if -6 < n && n <= 0 {
        s.push_str("0.");
        for _ in 0..(-n) { s.push('0'); }
        s.push_str(&digits);
    } else {
        s.push_str(&digits[..1]);
        if k > 1 { s.push('.'); s.push_str(&digits[1..]); }
        s.push('e');
        s.push(if n > 0 { '+' } else { '-' });
        s.push_str(&(n - 1).abs().to_string());
    }
    s
}
/// JS の Math.round (半分は大きい方へ)
fn js_round(x: f64) -> f64 {
    if !x.is_finite() { return x; }
    let f = x.floor();
    let r = if x - f >= 0.5 { f + 1.0 } else { f };
    if r == 0.0 && (x < 0.0 || (x == 0.0 && x.is_sign_negative())) { -0.0 } else { r }
}
/// JS の文字から数 (StringToNumber)。前後の空白は呼ぶ側の文字で除いてある (JS の trim の後の文字しか来ない) が、念のため JS の空白も除く
fn js_str_to_number(s: &str) -> f64 {
    let t = s.trim_matches(|c: char| js_space(c));
    if t.is_empty() { return 0.0; }
    match t { "Infinity" | "+Infinity" => return f64::INFINITY, "-Infinity" => return f64::NEG_INFINITY, _ => {} }
    let b = t.as_bytes();
    if b.len() > 2 && b[0] == b'0' {
        let radix = match b[1] { b'x' | b'X' => 16, b'o' | b'O' => 8, b'b' | b'B' => 2, _ => 0 };
        if radix != 0 {
            let mut v = 0f64;
            let mut big: u128 = 0;
            let mut exact = true;
            for &c in &b[2..] {
                let d = match (c as char).to_digit(radix) { Some(d) => d, None => return f64::NAN };
                if exact { match big.checked_mul(radix as u128).and_then(|x| x.checked_add(d as u128)) { Some(x) => big = x, None => { exact = false; v = big as f64; } } }
                if !exact { v = v * radix as f64 + d as f64; }
            }
            return if exact { big as f64 } else { v };
        }
    }
    // 10 進の数の書き方 (符号・整数部・小数部・指数) だけを受ける (Rust の parse が受ける inf・nan などを除く)
    let mut i = 0;
    if i < b.len() && (b[i] == b'+' || b[i] == b'-') { i += 1; }
    let d0 = i;
    while i < b.len() && b[i].is_ascii_digit() { i += 1; }
    let mut nd = i - d0;
    if i < b.len() && b[i] == b'.' { i += 1; let f0 = i; while i < b.len() && b[i].is_ascii_digit() { i += 1; } nd += i - f0; }
    if nd == 0 { return f64::NAN; }
    if i < b.len() && (b[i] == b'e' || b[i] == b'E') {
        i += 1;
        if i < b.len() && (b[i] == b'+' || b[i] == b'-') { i += 1; }
        let e0 = i;
        while i < b.len() && b[i].is_ascii_digit() { i += 1; }
        if i == e0 { return f64::NAN; }
    }
    if i != b.len() { return f64::NAN; }
    t.parse::<f64>().unwrap_or(f64::NAN)
}
/// JS の trim が除く空白 (WhiteSpace と LineTerminator)
fn js_space(c: char) -> bool {
    matches!(c, '\u{9}' | '\u{a}' | '\u{b}' | '\u{c}' | '\u{d}' | ' ' | '\u{a0}' | '\u{1680}' | '\u{2000}'..='\u{200a}'
        | '\u{2028}' | '\u{2029}' | '\u{202f}' | '\u{205f}' | '\u{3000}' | '\u{feff}')
}
fn js_join(a: &[f64], sep: &str) -> String { a.iter().map(|x| js_num(*x)).collect::<Vec<_>>().join(sep) }   // 数の並びを JS の join と同じにつなぐ
impl JV {
    /// JS の String(v) (配列は「,」でつなぐ)
    fn to_str(&self) -> String { match self { JV::Num(x) => js_num(*x), JV::Arr(a) => js_join(a, ","), JV::Str(s) => s.clone() } }
    /// JS の Number(v) (掛け算・比べで数にするとき)
    fn to_num(&self) -> f64 { match self { JV::Num(x) => *x, _ => js_str_to_number(&self.to_str()) } }
    /// JS の真偽 (if (v)・v || …)
    fn truthy(&self) -> bool { match self { JV::Num(x) => *x != 0.0 && !x.is_nan(), JV::Arr(_) => true, JV::Str(s) => !s.is_empty() } }
}

/// 表示の値 (前の Exif._pretty)
fn pretty(tag: u32, v: JV) -> JV {
    if tag == 0x0112 {
        let k = v.to_str();
        for (i, n) in ORIENT_NAMES.iter().enumerate() { if k == (i + 1).to_string() { return JV::Str((*n).into()); } }
        return v;
    }
    if tag == 0x829A {
        let x = v.to_num();
        return JV::Str(if x < 1.0 && x > 0.0 { format!("1/{} 秒", js_num(js_round(1.0 / x))) } else { format!("{} 秒", v.to_str()) });
    }
    if tag == 0x829D { return JV::Str(format!("F{}", js_num(js_round(v.to_num() * 10.0) / 10.0))); }
    if tag == 0x920A || tag == 0xA405 { return JV::Str(format!("{} mm", js_num(js_round(v.to_num() * 10.0) / 10.0))); }
    match v {
        JV::Arr(a) => JV::Str(js_join(&a, ", ")),
        JV::Num(x) => JV::Num(js_round(x * 10000.0) / 10000.0),
        s => s,
    }
}
/// 【追加 0.696】露出時間の文字。1 秒未満は約分した分数 (分子が 1 になれば 1/n)、1 秒以上は秒 (b は 0 でない)
fn exposure(a: u32, b: u32) -> String {
    if a >= b { return format!("{} 秒", js_num(js_round(a as f64 / b as f64 * 100.0) / 100.0)); }
    if a == 0 { return "0 秒".into(); }
    fn g(x: u32, y: u32) -> u32 { if y != 0 { g(y, x % y) } else { x } }   // 最大公約数
    let d = g(a, b);
    format!("{}/{} 秒", a / d, b / d)
}

/// 名前つきの値を、入れた順を保って持つ (同じ名前は前の場所で値だけ替える。JS の物と同じ)
#[derive(Default)]
struct Obj(Vec<(&'static str, JV)>);
impl Obj {
    fn set(&mut self, k: &'static str, v: JV) { match self.0.iter_mut().find(|x| x.0 == k) { Some(x) => x.1 = v, None => self.0.push((k, v)) } }   // キー k に値を入れる (あれば替える)
    fn get(&self, k: &str) -> Option<&JV> { self.0.iter().find(|x| x.0 == k).map(|x| &x.1) }   // キー k の値を引く
}

/// GPS の緯度・経度・高度・方角を、度と向き (N/S・E/W) の読める文字にする (前の Exif._formatGps)
fn format_gps(g: &Obj, out: &mut Obj) {
    // 度分秒の配列なら度に (足りない所は undefined で NaN)。配列でなければそのまま
    let dms = |a: &JV| -> f64 { match a { JV::Arr(v) => { let at = |i: usize| v.get(i).copied().unwrap_or(f64::NAN); at(0) + at(1) / 60.0 + at(2) / 3600.0 } x => x.to_num() } };
    for (key, refk, dflt) in [("GPS緯度", "GPS緯度(N/S)", "N"), ("GPS経度", "GPS経度(E/W)", "E")] {
        if let Some(a) = g.get(key) {
            let v = dms(a);
            let r = match g.get(refk) { Some(r) if r.truthy() => r.to_str(), _ => dflt.into() };
            let name = if key == "GPS緯度" { "GPS緯度" } else { "GPS経度" };
            out.set(name, JV::Str(format!("{} {}°", r, js_num(js_round(v * 1000000.0) / 1000000.0))));
        }
    }
    // 【変更 0.696】高度基準 1 は海面下。【変更 0.1108】Exif 3.0 の基準 2 (楕円体より上の楕円体高)・3 (楕円体より下)
    if let Some(JV::Num(alt)) = g.get("GPS高度") {
        let rf = match g.get("GPS高度基準") { Some(JV::Num(x)) => *x, _ => f64::NAN };
        let below = rf == 1.0 || rf == 3.0;
        let h = js_round(alt * 100.0) / 100.0;
        let hz = h != 0.0 && !h.is_nan();
        out.set("GPS高度", JV::Str(format!("{}{} m{}", if below && hz { "-" } else { "" }, js_num(h),
            if rf == 2.0 || rf == 3.0 { " (楕円体高)" } else if below { " (海面下)" } else { "" })));
    }
    if let Some(d) = g.get("GPS日付") { out.set("GPS日付", d.clone()); }
    // 【追加 0.953】測地系 (WGS-84・TOKYO など) も出す
    if let Some(JV::Str(s)) = g.get("GPS測地系") {
        let t = s.trim_matches(|c: char| js_space(c));
        if !t.is_empty() { out.set("GPS測地系", JV::Str(t.into())); }
    }
}

fn json_str(o: &mut String, s: &str) {   // 文字を JSON の引用符つきで足す
    o.push('"');
    for c in s.chars() {
        match c {
            '"' => o.push_str("\\\""), '\\' => o.push_str("\\\\"),
            c if (c as u32) < 0x20 => o.push_str(&format!("\\u{:04x}", c as u32)),
            c => o.push(c),
        }
    }
    o.push('"');
}
fn json_num(o: &mut String, x: f64) {   // 数を JSON に足す (有限でなければ null)
    if !x.is_finite() { o.push_str("null"); return; }   // ここには来ない (値はどれも有限)
    if x == 0.0 && x.is_sign_negative() { o.push_str("-0"); return; }
    o.push_str(&js_num(x));
}

/// 読んだ項目 (文字は復号待ちの番号)
enum Pend { Nums(Vec<f64>), Text(usize), Ready(String), Exposure(u32, u32) }
struct Item { group: u8, tag: u32, val: Pend }
static mut PENDING: Vec<Item> = Vec::new();   // exif_read から exif_finish までの間だけ持つ
static mut PENDING_TEXTS: usize = 0;

/// 1 項目の値 (前の Exif._value と同じ)。読めない (知らない型・外) なら None
enum Val<'a> { Ascii(&'a [u8], bool), Utf8(&'a [u8]), Nums(Vec<f64>) }
fn value<'a>(t: &Tiff<'a>, base: u64, entry: u64, typ: u32, num: u32) -> Option<Val<'a>> {   // IFD の項目 (型 typ・個数 num) の値を読む
    let sz: u64 = match typ { 1 | 2 | 7 | 129 => 1, 3 => 2, 4 | 9 => 4, 5 | 10 => 8, _ => return None };
    let total = sz * num as u64;
    let len = t.b.len() as u64;
    let mut p = entry + 8;
    if total > 4 {
        p = base + t.u32(entry + 8)? as u64;
        if p + total > len { return None; }
    }
    if typ == 129 || typ == 2 {
        // 型 2 は 1 バイトずつ NUL の前まで、129 は num バイトのうち最初の NUL の前まで (どちらも同じ所で切れる)
        let all = &t.b[p as usize..(p + num as u64) as usize];
        let end = all.iter().position(|&c| c == 0).unwrap_or(all.len());
        let s = &all[..end];
        return Some(if typ == 129 { Val::Utf8(s) } else { Val::Ascii(s, s.iter().any(|&c| c >= 0x80)) });
    }
    let mut vals = Vec::new();
    for i in 0..(num.min(8) as u64) {
        let q = p + i * sz;
        if q + sz > len { break; }
        let v = match typ {
            1 | 7 => t.b[q as usize] as f64,
            3 => t.u16(q)? as f64,
            4 => t.u32(q)? as f64,
            9 => t.i32(q)? as f64,
            5 => { let (a, b) = (t.u32(q)?, t.u32(q + 4)?); if b != 0 { a as f64 / b as f64 } else { 0.0 } }
            _ => { let (a, b) = (t.i32(q)?, t.i32(q + 4)?); if b != 0 { a as f64 / b as f64 } else { 0.0 } }   // 10
        };
        vals.push(v);
    }
    Some(Val::Nums(vals))
}

/// 復号を JS に頼む文字の並び (種類 u8: 1 = ASCII の外のバイトのある型 2、2 = UTF-8 の型 129・u32 長さ・バイト列。ASCII だけの文字はここで作る)
struct Texts { v: Vec<u8>, n: usize }

/// IFD の項目を読む (前の Exif._readIfd と同じ)。戻り値は Exif・GPS の IFD への位置 (どちらも最後に書かれたもの。無ければ 0)
fn read_ifd(t: &Tiff, base: u64, off: u64, group: u8, items: &mut Vec<Item>, texts: &mut Texts) -> (u32, u32) {
    let (mut exif, mut gps) = (0u32, 0u32);
    let len = t.b.len() as u64;
    let Some(count) = t.u16(off) else { return (0, 0) };
    for i in 0..count as u64 {
        let e = off + 2 + i * 12;
        if e + 12 > len { break; }
        let (tag, typ, num) = (t.u16(e).unwrap(), t.u16(e + 2).unwrap(), t.u32(e + 4).unwrap());
        if tag == 0x8769 { exif = t.u32(e + 8).unwrap(); continue; }
        if tag == 0x8825 { gps = t.u32(e + 8).unwrap(); continue; }
        if name_of(group, tag).is_none() { continue; }
        // 【追加 0.696】露出時間 (RATIONAL 1 個) は分子・分母のまま見る (2/5 秒を 1/3 秒と出さない)。分母 0 は下の数 (0) の道
        if group == 0 && tag == 0x829A && typ == 5 && num == 1 {
            let p0 = base + t.u32(e + 8).unwrap() as u64;
            if p0 + 8 <= len {
                let (a, b) = (t.u32(p0).unwrap(), t.u32(p0 + 4).unwrap());
                if b != 0 { items.push(Item { group, tag, val: Pend::Exposure(a, b) }); continue; }
            }
        }
        let val = match value(t, base, e, typ, num) {
            None => continue,
            Some(Val::Nums(v)) => Pend::Nums(v),
            // ASCII だけの文字はここで前後の空白 (JS の trim と同じ: タブ・改行・VT・FF・CR・空白) を除く (JS に頼まない)
            Some(Val::Ascii(s, false)) => Pend::Ready(s.iter().map(|&c| c as char).collect::<String>().trim_matches(js_space).to_string()),
            Some(Val::Ascii(s, high)) => { texts.v.push(high as u8); texts.v.extend_from_slice(&(s.len() as u32).to_le_bytes()); texts.v.extend_from_slice(s); texts.n += 1; Pend::Text(texts.n - 1) }
            Some(Val::Utf8(s)) => { texts.v.push(2); texts.v.extend_from_slice(&(s.len() as u32).to_le_bytes()); texts.v.extend_from_slice(s); texts.n += 1; Pend::Text(texts.n - 1) }
        };
        items.push(Item { group, tag, val });
    }
    (exif, gps)
}

/// TIFF の形 (前の Exif._readTiff と同じ)。読めない印なら None
fn read_tiff(b: &[u8], base: u64) -> Option<(Vec<Item>, Texts)> {
    let len = b.len() as u64;
    if base + 8 > len { return None; }
    let (b0, b1) = (b[base as usize], b[base as usize + 1]);
    let le = if b0 == 0x49 && b1 == 0x49 { true } else if b0 == 0x4D && b1 == 0x4D { false } else { return None };
    let t = Tiff { b, le };
    if t.u16(base + 2)? != 42 { return None; }
    let ifd0 = t.u32(base + 4)? as u64;
    let (mut items, mut texts) = (Vec::new(), Texts { v: Vec::new(), n: 0 });
    let (exif, gps) = read_ifd(&t, base, base + ifd0, 0, &mut items, &mut texts);
    if exif != 0 { read_ifd(&t, base, base + exif as u64, 0, &mut items, &mut texts); }
    if gps != 0 { read_ifd(&t, base, base + gps as u64, 1, &mut items, &mut texts); }
    Some((items, texts))
}

/// JPEG の印をたどって APP1 の Exif を探す (前の Exif.fromJpeg と同じ)。Exif の TIFF の頭の位置か None
fn jpeg_exif_base(b: &[u8]) -> Option<u64> {
    let len = b.len();
    if len < 4 || b[0] != 0xFF || b[1] != 0xD8 { return None; }   // 【修正 0.2661】2 バイトに満たない切れ端
    let mut off = 2usize;
    while off + 4 < len {
        if b[off] != 0xFF { break; }
        while off + 2 < len && b[off + 1] == 0xFF { off += 1; }   // 【追加 0.696】印の前の詰め物の FF (T.81 B.1.1.2)
        if off + 4 > len { break; }   // 【修正 0.2661】詰め物の後の長さがファイルの外
        let marker = b[off + 1];
        if marker == 0x01 || (0xD0..=0xD7).contains(&marker) { off += 2; continue; }   // 長さを持たない印 (TEM・RST0〜7)
        let size = ((b[off + 2] as usize) << 8) | b[off + 3] as usize;
        if marker == 0xE1 && off + 10 <= len && &b[off + 4..off + 8] == b"Exif" { return Some(off as u64 + 10); }
        if marker == 0xDA { break; }   // 画像データ開始
        off += 2 + size;
    }
    None
}

/// 写真の Exif を読む (第 1 段)。kind 0 = JPEG、1 = TIFF (先頭が TIFF の頭)。
/// 戻り値: 復号の要る文字の数 (RESULT に Texts の並び。JS は復号して exif_finish に渡す)、Exif が無い・読めなければ u32::MAX
#[unsafe(no_mangle)]
pub unsafe extern "C" fn exif_read(data: *const u8, len: usize, kind: u32) -> u32 { unsafe {
    let b = crate::bytes(data, len);
    PENDING = Vec::new();
    let base = if kind == 0 { match jpeg_exif_base(b) { Some(x) => x, None => return u32::MAX } } else { 0 };
    match read_tiff(b, base) {
        Some((items, texts)) => { PENDING = items; PENDING_TEXTS = texts.n; crate::set_result(texts.v); texts.n as u32 }
        None => u32::MAX,
    }
}}

/// 写真の Exif を読む (第 2 段)。data は JS が復号した文字 (前後の空白を除いたもの) を、exif_read の順に u32 の長さ・UTF-8 で並べたもの。
/// 結果は RESULT に JSON (名前 → 値。前の Exif.fromJpeg・fromTiff と同じ形・同じ順)。戻り値 0 = できた、1 = 渡された文字が合わない
#[unsafe(no_mangle)]
pub unsafe extern "C" fn exif_finish(data: *const u8, len: usize) -> u32 { unsafe {
    let b = crate::bytes(data, len);
    let items = std::mem::take(&mut *(&raw mut PENDING));
    let mut texts: Vec<String> = Vec::with_capacity(PENDING_TEXTS);
    let mut o = 0usize;
    while o + 4 <= b.len() {
        let n = u32::from_le_bytes([b[o], b[o + 1], b[o + 2], b[o + 3]]) as usize;
        o += 4;
        if o + n > b.len() { return 1; }
        match std::str::from_utf8(&b[o..o + n]) { Ok(s) => texts.push(s.into()), Err(_) => return 1 }
        o += n;
    }
    if texts.len() != PENDING_TEXTS { return 1; }
    let (mut out, mut g) = (Obj::default(), Obj::default());
    for it in items {
        let name = name_of(it.group, it.tag).unwrap();
        let v = match it.val {
            Pend::Exposure(a, b) => { out.set(name, JV::Str(exposure(a, b))); continue; }
            Pend::Nums(v) => if v.len() == 1 { JV::Num(v[0]) } else { JV::Arr(v) },
            Pend::Text(i) => { if texts[i].is_empty() { continue; } JV::Str(std::mem::take(&mut texts[i])) }
            Pend::Ready(t) => { if t.is_empty() { continue; } JV::Str(t) }
        };
        if it.group == 1 { g.set(name, v); } else { out.set(name, pretty(it.tag, v)); }
    }
    format_gps(&g, &mut out);
    let mut s = String::from("{");
    for (i, (k, v)) in out.0.iter().enumerate() {
        if i > 0 { s.push(','); }
        json_str(&mut s, k);
        s.push(':');
        match v {
            JV::Num(x) => json_num(&mut s, *x),
            JV::Str(t) => json_str(&mut s, t),
            JV::Arr(a) => { s.push('['); for (j, x) in a.iter().enumerate() { if j > 0 { s.push(','); } json_num(&mut s, *x); } s.push(']'); }
        }
    }
    s.push('}');
    crate::set_result(s.into_bytes());
    0
}}

// ---- exif_raw (PhotoAuth.exifRaw) ---------------------------------------------------------------
/// APP1 の区画 1 つ (「Exif\0\0」から) の撮影日時・その秒の端を書かれたままのバイト列で、ソフトウェアを文字 (UTF-8) で、向きを数で。
/// 戻り値: 0 = 読めた (RESULT に 3 つのバイト列 (i32 の長さ、無ければ -1・バイト列) と向き (u16))、1 = Exif の区画でない (JS は次の区画へ)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn exif_raw(data: *const u8, len: usize) -> u32 { unsafe {
    let seg = crate::bytes(data, len);
    if seg.len() < 14 || &seg[..4] != b"Exif" { return 1; }
    let tb = &seg[6..];
    let t = Tiff { b: tb, le: tb[0] == 0x49 };
    let tl = tb.len() as u64;
    // 同じ番号が 2 度あれば後の方 (JS の Map と同じ)。項目は (型, 数, 値の位置)
    let read_ifd = |o: u64| -> Vec<(u32, u32, u32, u64)> {
        let mut tags: Vec<(u32, u32, u32, u64)> = Vec::new();
        if o < 8 || o + 2 > tl { return tags; }
        let cnt = t.u16(o).unwrap() as u64;
        for i in 0..cnt {
            let e = o + 2 + i * 12;
            if e + 12 > tl { break; }
            let tag = t.u16(e).unwrap();
            let item = (tag, t.u16(e + 2).unwrap(), t.u32(e + 4).unwrap(), e + 8);
            match tags.iter_mut().find(|x| x.0 == tag) { Some(x) => *x = item, None => tags.push(item) }
        }
        tags
    };
    let get = |tags: &[(u32, u32, u32, u64)], tag: u32| tags.iter().find(|x| x.0 == tag).copied();
    let bytes_of = |tg: Option<(u32, u32, u32, u64)>| -> Option<&[u8]> {
        let (_, typ, count, at) = tg?;
        if typ != 2 { return None; }
        let p = if count <= 4 { at } else { t.u32(at).unwrap() as u64 };
        if p + count as u64 > tl { return None; }
        Some(&tb[p as usize..(p + count as u64) as usize])
    };
    let ifd0 = read_ifd(t.u32(4).unwrap() as u64);
    let exif = match get(&ifd0, 0x8769) { Some(x) => read_ifd(t.u32(x.3).unwrap() as u64), None => Vec::new() };
    // 【変更 0.9471 第 2 段】ソフトウェアは文字にして渡す (前の JS の new TextDecoder().decode(sw).replace(/\0+$/, '') と同じ:
    // 頭の BOM を除き、壊れた並びは U+FFFD に (Rust の from_utf8_lossy も同じ「最大の部分」ごとの置き換え)、終わりの NUL を除く)
    let sw = bytes_of(get(&ifd0, 0x0131)).map(|b| {
        let b = b.strip_prefix(&[0xEF, 0xBB, 0xBF][..]).unwrap_or(b);
        String::from_utf8_lossy(b).trim_end_matches('\0').to_string().into_bytes()
    });
    let mut out = Vec::new();
    for b in [bytes_of(get(&exif, 0x9003)), bytes_of(get(&exif, 0x9291)), sw.as_deref()] {
        match b {
            Some(s) => { out.extend_from_slice(&(s.len() as i32).to_le_bytes()); out.extend_from_slice(s); }
            None => out.extend_from_slice(&(-1i32).to_le_bytes()),
        }
    }
    let orient = match get(&ifd0, 0x0112) { Some((_, 3, 1, at)) => t.u16(at).unwrap(), _ => 0 };
    out.extend_from_slice(&(orient as u16).to_le_bytes());
    crate::set_result(out);
    0
}}

// ---- exif_date (photo-check の exifDateOf) ------------------------------------------------------
/// APP1 の区画 1 つの撮影日時 (DateTimeOriginal) の日を「CCYY-MM-DD」の 10 バイトにして RESULT に置く。戻り値 0 = 読めた、1 = 無い
#[unsafe(no_mangle)]
pub unsafe extern "C" fn exif_date(data: *const u8, len: usize) -> u32 { unsafe {
    match date_of(crate::bytes(data, len)) { Some(o) => { crate::set_result(o); 0 } None => 1 }
}}
/// APP1 の区画 1 つの撮影日 (【変更 0.11946】写真の確かめ (photo_check.rs) も使う)
pub(crate) fn date_of(seg: &[u8]) -> Option<Vec<u8>> {
    if seg.len() < 14 || &seg[..4] != b"Exif" { return None; }
    let tb = &seg[6..];
    let t = Tiff { b: tb, le: tb[0] == 0x49 };
    let tl = tb.len() as u64;
    // 最初に見つかった番号の項目の位置
    let find = |o: u64, tag: u32| -> Option<u64> {
        if o < 8 || o + 2 > tl { return None; }
        let cnt = t.u16(o)? as u64;
        for i in 0..cnt {
            let e = o + 2 + i * 12;
            if e + 12 > tl { break; }
            if t.u16(e)? == tag { return Some(e); }
        }
        None
    };
    (|| -> Option<Vec<u8>> {
        let ex = find(t.u32(4)? as u64, 0x8769)?;
        let e = find(t.u32(ex + 8)? as u64, 0x9003)?;
        let typ = t.u16(e + 2)?;
        if typ != 2 && typ != 129 { return None; }
        let cnt = t.u32(e + 4)? as u64;
        let p = if cnt <= 4 { e + 8 } else { t.u32(e + 8)? as u64 };
        if cnt < 10 || p + 10 > tl { return None; }
        let s = &tb[p as usize..p as usize + 10];
        let d = |r: std::ops::Range<usize>| s[r].iter().all(|c| c.is_ascii_digit());
        let sep = |c: u8| c == b':' || c == b'-' || c == b'/';
        if !(d(0..4) && sep(s[4]) && d(5..7) && sep(s[7]) && d(8..10)) || &s[..4] == b"0000" { return None; }
        let mut o = Vec::with_capacity(10);
        o.extend_from_slice(&s[..4]); o.push(b'-'); o.extend_from_slice(&s[5..7]); o.push(b'-'); o.extend_from_slice(&s[8..10]);
        Some(o)
    })()
}

// ---- exif_orient (jpeg-fallback の exifOrientation) ---------------------------------------------
/// Exif の TIFF の頭 (「Exif\0\0」の後) から IFD0 の向き (0x0112) の値。無ければ 0 (外を読むと 0)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn exif_orient(data: *const u8, len: usize) -> u32 { unsafe {
    let b = crate::bytes(data, len);
    if b.len() < 8 { return 0; }
    let t = Tiff { b, le: b[0] == 0x49 };
    let ifd = t.u32(4).unwrap_or(0) as u64;
    let n = t.u16(ifd).unwrap_or(0) as u64;
    for i in 0..n {
        let e = ifd + 2 + i * 12;
        if e + 2 > b.len() as u64 { break; }   // ここから先はどれも外 (0 と読んで 0x0112 にならない)
        if t.u16(e) == Some(0x0112) { return t.u16(e + 8).unwrap_or(0); }
    }
    0
}}
