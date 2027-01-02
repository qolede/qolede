// 【追加 0.9431】dBASE の表 (.dbf。Shapefile の属性・単独の .dbf) の読み取り (0.947〜0.9430 は TypeScript の
// src/app/formats/geo/shapefile-view.ts の Dbf)。ヘッダー (項目の並び・行の中の場所・VFP の値なしの印・更新日)・文字コードの見本の切り出し・
// 行の値 (日付・論理・数・整数・実数・VFP の日時と通貨・メモの番号とメモのファイル .dbt・.fpt の中身) の読み方と、知らせの文はすべてここ。
// JS は文字コードで字にする所 (TextDecoder) と CSV の引用だけ (直すのはこのファイルだけで済むように。作者の方針 2026-12-18)。
//
// これまでの直し (TypeScript の版の注釈から):
//  0.969 文字の項目の 17 バイト目を長さの上位と読むのは、合計が 1 行の長さに合うときだけ。日付の「値なし」(00000000) は空。
//  0.1711 Visual FoxPro の型 (dbfread の field_parser と同じ): T 日時 (ユリウス日 + ミリ秒)、Y 通貨 (8 バイトの整数 ÷ 10000)、
//         B は VFP では 8 バイトの実数。メモの番号 (VFP は 4 バイトの整数、dBASE は 10 桁の数字) とメモのファイルの中身。
//  0.1714 VFP の _NullFlags (値なしの印・短い V・Q の印)。文字コードの見本から文字の項目でない所を除く。
//  0.5181 ASCII だけの文字の値は字にする手間を省く (ascii)。
use crate::{bytes, group3, set_result, text_clear, text_push, text_push_latin1, OUT_F64, OUT_I32};

/// 行の値の種類 (dbf_rows の結果の 1 つめ)。a・b は位置 (バイト、data の先頭から) か、文の置き場の位置と長さ
const K_EMPTY: i32 = 0;    // 空
const K_LATIN1: i32 = 1;   // data の a..b を 1 バイト 1 文字で
const K_DECODE: i32 = 2;   // data の a..b を文字コードで読み、後ろの NUL・空白を除く (文字の項目)
const K_DECODE_TRIM: i32 = 3;   // K_DECODE のあと前後の空白も除く (知らない型)
const K_TEXT: i32 = 4;     // ここで作った文 (OUT_TEXT の a から b 字)
const K_MEMO: i32 = 5;     // メモのファイルの a..b を文字コードで読み、後ろの NUL・0x1A を除く

/// JS の String.prototype.trim が除く字のうち 1 バイト (latin1) のもの
#[inline]
fn js_ws(c: u8) -> bool { matches!(c, 9..=13 | 32 | 0xA0) }
/// 前後の js_ws を除いた範囲
fn trim(b: &[u8]) -> (usize, usize) {
    let (mut x, mut y) = (0, b.len());
    while x < y && js_ws(b[x]) { x += 1; }
    while y > x && js_ws(b[y - 1]) { y -= 1; }
    (x, y)
}
/// 型の文字 (大文字の ASCII。ほかは 0 = どの型にも当たらない)
#[inline]
fn type_of(b: u8) -> u8 { if b < 0x80 { b.to_ascii_uppercase() } else { 0 } }
#[inline]
fn u32le(b: &[u8], o: usize) -> u32 { u32::from_le_bytes([b[o], b[o + 1], b[o + 2], b[o + 3]]) }   // 位置 o の 32 ビット整数 (リトルエンディアン)

/// JS の String(数) と同じ書き方 (最短で元に戻る桁。1e21 以上・1e-7 未満は指数)
pub(crate) fn js_num(v: f64) -> String {
    if v.is_nan() { return "NaN".into(); }
    if v.is_infinite() { return if v > 0.0 { "Infinity".into() } else { "-Infinity".into() }; }
    if v == 0.0 { return "0".into(); }
    // 最短の桁 d.ddde±x。同じ桁数で元に戻る数が 2 つあるときは近い方 (同じ近さなら偶数) を選ぶのが JS の決まりなので、その桁数で
    // 丸め直す (Rust の最短は真ん中で上に丸めることがある: 598798916776698.25 → …698.3、JS は …698.2)。元に戻らなければ最短のまま
    let short = format!("{v:e}");
    let k0 = short.split('e').next().unwrap_or("").chars().filter(|c| c.is_ascii_digit()).count();
    let exact = format!("{:.*e}", k0.saturating_sub(1), v);
    let e = if exact.parse::<f64>().ok() == Some(v) { exact } else { short };
    let (m, x) = e.split_once('e').unwrap_or((&e, "0"));
    let neg = m.starts_with('-');
    let digits: String = m.chars().filter(|c| c.is_ascii_digit()).collect();
    let k = digits.len() as i64;
    let n = x.parse::<i64>().unwrap_or(0) + 1;   // 小数点の位置
    let mut s = String::new();
    if neg { s.push('-'); }
    if k <= n && n <= 21 {
        s.push_str(&digits);
        for _ in 0..(n - k) { s.push('0'); }
    } else if 0 < n && n <= 21 {
        s.push_str(&digits[..n as usize]);
        s.push('.');
        s.push_str(&digits[n as usize..]);
    } else if -6 < n && n <= 0 {
        s.push_str("0.");
        for _ in 0..(-n) { s.push('0'); }
        s.push_str(&digits);
    } else {
        s.push_str(&digits[..1]);
        if k > 1 { s.push('.'); s.push_str(&digits[1..]); }
        s.push('e');
        s.push(if n - 1 < 0 { '-' } else { '+' });
        s.push_str(&(n - 1).abs().to_string());
    }
    s
}
/// VFP の日時 (T): ユリウス日と午前 0 時からのミリ秒 (JS の Date と同じ: ±8.64e15 ミリ秒の外は空)。日が 0 なら空
fn date_time(day: u32, ms: u32) -> String {
    if day == 0 { return String::new(); }
    let t = (day as i64 - 2440588) * 86_400_000 + ms as i64;   // 2440588 = 1970-01-01 のユリウス日
    if t.abs() > 8_640_000_000_000_000 { return String::new(); }
    let (days, tod) = (t.div_euclid(86_400_000), t.rem_euclid(86_400_000));
    // 日の数から年月日 (H. Hinnant の civil_from_days)
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + if m <= 2 { 1 } else { 0 };
    let ys = y.to_string();
    let mut s = String::new();
    for _ in ys.len()..4 { s.push('0'); }   // JS の String(年).padStart(4, '0') (負の年も同じ)
    s.push_str(&ys);
    s.push_str(&format!("-{m:02}-{d:02}"));
    if ms != 0 { s.push_str(&format!(" {:02}:{:02}:{:02}", tod / 3_600_000, tod / 60_000 % 60, tod / 1000 % 60)); }
    s
}
/// VFP の通貨 (Y): 8 バイトの整数を 10000 で割る (小数 4 桁。後ろの 0 は省く)
fn currency(v: i64) -> String {
    let a = (v as i128).unsigned_abs();
    let frac = format!("{:04}", a % 10000);
    let frac = frac.trim_end_matches('0');
    format!("{}{}{}{}", if v < 0 { "-" } else { "" }, a / 10000, if frac.is_empty() { "" } else { "." }, frac)
}

/// ヘッダーを読む。OUT_F64 の並び (文は OUT_TEXT の位置と長さ):
///  [0] 読めたか (0 読めた・1 読めない)、[1]・[2] 読めない理由、[3] 版、[4] 行数、[5] ヘッダーの長さ、[6] 1 行の長さ、[7] 言語ドライバ ID、
///  [8] VFP、[9] 隠しの項目の数、[10] メモがあるか、[11] 値なしの印の場所 (無ければ -1)、[12] その長さ、[13] 項目の数、[14]・[15] 更新日、
///  [16] から項目ごとに 10: [名前の始め, 名前の終わり, 型の文字 (位置, 長さ), 長さ, 小数の桁, 行の中の場所, 値なしのビット (-1), 長さのビット (-1),
///  型の番号 (dbf_rows・dbf_text_bytes に渡す。大文字の ASCII、ほかは 0)]
pub const HEAD: usize = 16;
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dbf_head(data: *const u8, len: usize) -> u32 { unsafe {   // ヘッダーを読む (結果の並びは上の説明)
    let h = bytes(data, len);
    text_clear();
    let fail = |why: &str| { let (a, b) = text_push(why); OUT_F64 = vec![1.0, a, b]; 0 };
    if h.len() < 32 { return fail(".dbf のヘッダーが短すぎます"); }
    let version = h[0];
    let records = u32le(h, 4);
    let header_len = u16::from_le_bytes([h[8], h[9]]) as usize;
    let record_len = u16::from_le_bytes([h[10], h[11]]) as usize;
    if header_len < 33 || record_len < 1 { return fail(".dbf のヘッダーの値が不正です"); }
    let vfp = (0x30..=0x32).contains(&version);
    // (名前の始め, 終わり, 型, 長さ, 小数, 隠しか, 印, 型のバイト)
    let mut desc: Vec<(usize, usize, u8, usize, usize, bool, u8, u8)> = Vec::new();
    let lim = h.len().min(header_len);
    let mut p = 32;
    while p + 32 <= lim && h[p] != 0x0D {
        let mut e = p;
        while e < p + 11 && h[e] != 0 { e += 1; }
        let raw_t = h[p + 11];
        // VFP の項目の印 (18 バイト目) の 0x01 は隠しの項目 (_NullFlags。型 0)。行の中の場所は取るが列には出さない (dbfread と同じ)
        desc.push((p, e, type_of(raw_t), h[p + 16] as usize, h[p + 17] as usize, raw_t == 0x30 || (vfp && (h[p + 18] & 1) == 1), h[p + 18], raw_t));
        p += 32;
    }
    // 文字の項目は 17 バイト目も長さの上位 (Clipper・FoxPro の長い文字の項目)。dBASE の規格では文字の項目の小数の桁は 0。
    // 上位として読んだ長さの合計が 1 行の長さに合わないときは、規格どおり 16 バイト目だけを長さにする
    let sum_with = |ext: bool| desc.iter().fold(1usize, |n, d| n + if ext && d.2 == b'C' { d.3 + d.4 * 256 } else { d.3 });
    let ext = if desc.iter().any(|d| d.2 == b'C' && d.4 != 0) { sum_with(true) == record_len || sum_with(false) != record_len } else { false };
    let mut off = 1usize;   // 先頭の 1 バイトは削除の印
    let mut hidden = 0usize;
    // VFP の _NullFlags のビットの割り当て (Microsoft の Table File Structure): 項目の並びの順に、Varchar・Varbinary (V・Q) は
    // 「長さが短い」のビットを 1 つ、値なしにできる項目 (印の 0x02) は「値なし」のビットを 1 つ (V・Q では長さのビットの次)
    let mut bit = 0i64;
    let mut nulls: Option<(usize, usize)> = None;
    let mut out: Vec<f64> = vec![0.0; HEAD];
    let mut nf = 0usize;
    let mut memo = false;
    for d in &desc {
        let flen = if ext && d.2 == b'C' { d.3 + d.4 * 256 } else { d.3 };
        if d.5 {
            hidden += 1;
            if vfp && d.2 == b'0' && nulls.is_none() { nulls = Some((off, flen)); }
        } else {
            let var_bit = if vfp && (d.2 == b'V' || d.2 == b'Q') { bit += 1; bit - 1 } else { -1 };
            let null_bit = if vfp && (d.6 & 2) != 0 { bit += 1; bit - 1 } else { -1 };
            if d.2 == b'M' || d.2 == b'G' || d.2 == b'P' || (d.2 == b'B' && !vfp) { memo = true; }
            // 型の文字は 1 バイトを 1 文字にして大文字に (JS の toUpperCase と同じ。ß は SS)
            let tt: String = char::from(d.7).to_uppercase().collect();
            let (ta, tb) = text_push(&tt);
            out.extend_from_slice(&[d.0 as f64, d.1 as f64, ta, tb, flen as f64, if d.2 == b'C' { 0.0 } else { d.4 as f64 }, off as f64,
                null_bit as f64, var_bit as f64, d.2 as f64]);
            nf += 1;
        }
        off += flen;
    }
    if nf == 0 { return fail(".dbf に項目がありません"); }
    let nulls = if bit > 0 { nulls } else { None };
    let updated = if h[1] != 0 || h[2] != 0 { format!("{}-{:02}-{:02}", 1900 + h[1] as u32, h[2], h[3]) } else { String::new() };
    let (ua, ub) = text_push(&updated);
    out[..HEAD].copy_from_slice(&[0.0, 0.0, 0.0, version as f64, records as f64, header_len as f64, record_len as f64, h[29] as f64, vfp as u8 as f64,
        hidden as f64, memo as u8 as f64, nulls.map_or(-1.0, |n| n.0 as f64), nulls.map_or(0.0, |n| n.1 as f64), nf as f64, ua, ub]);
    OUT_F64 = out;
    0
}}

/// 文字コードを推し量る見本から、文字の項目 (C・V) の所だけを抜き出す (整数・実数・日時などの 2 進の値で UTF-8 を Shift_JIS と
/// 推し量らないように)。fields は項目ごとに i32 が 5 つ (dbf_rows と同じ)、hidden は隠しの項目の数。
/// 1 = 抜き出すまでもない (文字の項目が無い・全部が文字の項目)。0 = 抜き出した (RESULT)。項目の後ろに空白を 1 つ置く
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dbf_text_bytes(rows: *const u8, len: usize, record_len: usize, fields: *const i32, nf: usize, hidden: usize) -> u32 { unsafe {
    let r = bytes(rows, len);
    let fs: &[i32] = if nf == 0 { &[] } else { std::slice::from_raw_parts(fields, 5 * nf) };
    let tf: Vec<(usize, usize)> = (0..nf).filter(|&k| fs[5 * k] == b'C' as i32 || fs[5 * k] == b'V' as i32).map(|k| (fs[5 * k + 1] as usize, fs[5 * k + 2] as usize)).collect();
    if tf.is_empty() || (tf.len() == nf && hidden == 0) { return 1; }
    // 行の中にある所だけを取り出す (行の外から始まる欄の区切りまで書くと、壊れた表で行数×欄数の大きな確保になる)
    let tf: Vec<(usize, usize)> = tf.iter().filter(|t| t.0 < record_len).map(|&(fo, fl)| (fo, fl.min(record_len - fo))).filter(|t| t.1 > 0).collect();
    let per: usize = tf.iter().map(|t| t.1 + 1).sum();
    let nr = r.len().checked_div(record_len).unwrap_or(0);
    let mut out = vec![0u8; nr * per];
    let mut p = 0;
    for i in 0..nr {
        let at = i * record_len;
        for &(fo, fl) in &tf {
            let s = (at + fo).min(at + record_len);
            let e = (at + record_len).min(at + fo + fl).max(s);
            out[p..p + (e - s)].copy_from_slice(&r[s..e]);
            p += fl;
            out[p] = 0x20;
            p += 1;
        }
    }
    out.truncate(p);
    set_result(out);
    0
}}

/// メモのファイル (.dbt・.fpt) の i 番目の中身 (位置の範囲)。無い・読めない番号は None (dbfread の memo.py と同じ決まり)。
/// .fpt (kind 1): 見出しの 6〜7 バイト目が区画の大きさ (大きい方が先)、区画ごとに 種類 4 バイト・長さ 4 バイト (大きい方が先) と中身。
/// .dbt (kind 2): dBASE III (先頭 0x83 の表) は 512 バイトの区画で 0x1A まで。dBASE IV は区画の先頭が FF FF 08 00 と長さ (小さい方が先、
///   見出しの 8 バイトを含む) で 0x1F まで。区画の大きさは dBASE IV では見出しの 20〜21 バイト目 (0 なら 512)
fn memo_at(m: &[u8], kind: u32, version: u8, i: u128) -> Option<(usize, usize)> {
    let ml = m.len() as u128;
    if kind == 1 {
        let bs = if m.len() >= 8 { u16::from_be_bytes([m[6], m[7]]) as u128 } else { 0 };
        let at = i * if bs == 0 { 512 } else { bs };
        if at + 8 > ml { return None; }
        let at = at as usize;
        let l = u32::from_be_bytes([m[at + 4], m[at + 5], m[at + 6], m[at + 7]]) as u64;
        return if at as u64 + 8 + l <= m.len() as u64 { Some((at + 8, at + 8 + l as usize)) } else { None };
    }
    let db4 = if m.len() >= 22 { u16::from_le_bytes([m[20], m[21]]) as u128 } else { 0 };
    let bs = if version == 0x83 || db4 == 0 { 512 } else { db4 };
    let at = i * bs;
    if at >= ml { return None; }
    let at = at as usize;
    if version != 0x83 && at + 8 <= m.len() && u32le(m, at) == 0x0008FFFF {
        let l = u32le(m, at + 4) as u64;
        let end = (m.len() as u64).min(at as u64 + l.max(8)) as usize;
        let e = m[at + 8..end].iter().position(|&c| c == 0x1F).map_or(end, |q| at + 8 + q);
        return Some((at + 8, e));
    }
    let e = m[at..].iter().position(|&c| c == 0x1A).map_or(m.len(), |q| at + q);
    Some((at, e))
}
/// メモの番号 (VFP は 4 バイトの整数、dBASE は数字。NUL を除いて前後の空白を除いた数字だけのとき)。番号として使えない大きさは u128::MAX
fn memo_index(b: &[u8]) -> u128 {
    if b.len() == 4 { return u32le(b, 0) as u128; }
    let t: Vec<u8> = b.iter().copied().filter(|&c| c != 0).collect();
    let (x, y) = trim(&t);
    let t = &t[x..y];
    if t.is_empty() || !t.iter().all(|c| c.is_ascii_digit()) { return 0; }
    let z = t.iter().position(|&c| c != b'0').unwrap_or(t.len());
    let d = &t[z..];
    if d.len() > 30 { return 1u128 << 100; }   // どの区画の大きさを掛けてもファイルの外 (溢れない大きさ)
    d.iter().fold(0u128, |n, &c| n * 10 + (c - b'0') as u128)
}

/// 行の値を読む。data の start から 1 行 record_len バイトの行を count 行 (最後の行は data の終わりで切れてよい)。
/// fields は項目ごとに i32 が 5 つ: [型の番号 (dbf_head の並びの最後), 行の中の場所, 長さ, 値なしのビット (-1), 長さのビット (-1)]。
/// nulls_off < 0 なら VFP の値なしの印は無い。memo_kind はメモのファイル (0 なし・1 .fpt・2 .dbt)、version は表の版 (.dbt の読み方)。
/// ascii は文字コードが ASCII と同じ字になるか (ASCII だけの文字の値は字にする手間を省く)。
/// OUT_I32: 行ごとに [削除の印] と、項目ごとに [種類 (K_*), a, b]。作った文は OUT_TEXT (呼ぶたびに空にする)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dbf_rows(data: *const u8, len: usize, start: usize, record_len: usize, count: usize, fields: *const i32, nf: usize,
                                  nulls_off: i32, nulls_len: i32, vfp: u32, memo: *const u8, memo_len: usize, memo_kind: u32, version: u32, ascii: u32) -> u32 { unsafe {
    let d = bytes(data, len);
    let m = bytes(memo, memo_len);
    let fs: &[i32] = if nf == 0 { &[] } else { std::slice::from_raw_parts(fields, 5 * nf) };
    let (vfp, has_memo, ascii, version) = (vfp != 0, memo_kind != 0, ascii != 0, version as u8);
    text_clear();
    // よく出る文は 1 度だけ置く
    let (ta, tb) = text_push("真");
    let (fa, fb) = text_push("偽");
    let (t_true, t_false) = ([K_TEXT, ta as i32, tb as i32], [K_TEXT, fa as i32, fb as i32]);
    let text = |s: &str| -> [i32; 3] { if s.is_empty() { return [K_EMPTY, 0, 0]; } let (a, b) = text_push(s); [K_TEXT, a as i32, b as i32] };
    let mut out: Vec<i32> = Vec::with_capacity(count * (1 + 3 * nf));
    let mut buf: Vec<u8> = Vec::new();
    for i in 0..count {
        let rs = (start + i * record_len).min(d.len());
        let re = (rs + record_len).min(d.len());
        let rec = &d[rs..re];
        out.push((rec.first() == Some(&0x2A)) as i32);
        let flag = |k: i32| -> bool {
            if nulls_off < 0 || k < 0 { return false; }
            let byte = (k >> 3) as i64;
            if byte >= nulls_len as i64 { return false; }
            let at = nulls_off as i64 + byte;
            let v = if at >= 0 && (at as usize) < rec.len() { rec[at as usize] } else { 0 };
            (v >> (k & 7)) & 1 == 1
        };
        for k in 0..nf {
            let (t, fo, fl, nb, vb) = (fs[5 * k] as u8, fs[5 * k + 1] as usize, fs[5 * k + 2] as usize, fs[5 * k + 3], fs[5 * k + 4]);
            // VFP の値なし (NULL) は空。短い V・Q は最後のバイトが値の長さ
            if flag(nb) { out.extend_from_slice(&[K_EMPTY, 0, 0]); continue; }
            let s = fo.min(rec.len());
            let mut e = (fo + fl).min(rec.len()).max(s);
            if flag(vb) && e > s { e = s + (e - s - 1).min(rec[e - 1] as usize); }
            let b = &rec[s..e];
            let a0 = (rs + s) as i32;
            let n = b.len();
            // NUL を除き前後の空白を除いた文 (範囲で済めば範囲)。数・日付・メモの番号
            let clean = |buf: &mut Vec<u8>| -> Option<(usize, usize)> {
                if b.contains(&0) { buf.clear(); buf.extend(b.iter().copied().filter(|&c| c != 0)); let (x, y) = trim(buf); buf.drain(..x); buf.truncate(y - x); None }
                else { Some(trim(b)) }
            };
            // ASCII だけなら後ろの NUL・空白を除いた範囲 (文字コードで読むまでもない)
            let ascii_end = || -> Option<usize> {
                if !ascii { return None; }
                let mut te = n;
                while te > 0 && (b[te - 1] == 0 || b[te - 1] == 0x20) { te -= 1; }
                if b[..te].iter().all(|&c| c < 0x80 && c != 0x1B) { Some(te) } else { None }
            };
            let r: [i32; 3] = match t {
                b'T' if n == 8 => text(&date_time(u32le(b, 0), u32le(b, 4))),
                b'Y' if n == 8 => text(&currency(i64::from_le_bytes(b.try_into().unwrap()))),
                b'B' if vfp && n == 8 => text(&js_num(f64::from_le_bytes(b.try_into().unwrap()))),
                b'M' | b'G' | b'P' | b'B' if has_memo => {
                    let ix = memo_index(b);
                    match if ix > 0 { memo_at(m, memo_kind, version, ix) } else { None } {
                        None => [K_EMPTY, 0, 0],
                        Some((ma, mb)) if t == b'M' => [K_MEMO, ma as i32, mb as i32],
                        Some((ma, mb)) => text(&format!("({} {} バイト)", if t == b'P' { "画像" } else if t == b'G' { "OLE の物" } else { "2 進" }, group3((mb - ma) as u64))),
                    }
                }
                b'C' | b'V' => match ascii_end() {
                    Some(0) => [K_EMPTY, 0, 0],
                    Some(te) => [K_LATIN1, a0, a0 + te as i32],
                    None => [K_DECODE, a0, a0 + n as i32],
                },
                // 日付の「値なし」(00000000) は空
                b'D' | b'N' | b'F' => {
                    let cl = clean(&mut buf);
                    let w: &[u8] = match cl { Some((x, y)) => &b[x..y], None => &buf[..] };
                    if w.is_empty() || (t == b'D' && w.len() == 8 && w.iter().all(|&c| c == b'0')) || (t != b'D' && w.iter().all(|&c| c == b'*')) { [K_EMPTY, 0, 0] }
                    else if t == b'D' && w.len() == 8 && w.iter().all(|c| c.is_ascii_digit()) {
                        let ds = std::str::from_utf8(w).unwrap_or("00000000");
                        text(&format!("{}-{}-{}", &ds[..4], &ds[4..6], &ds[6..]))
                    } else {
                        match cl { Some((x, y)) => [K_LATIN1, a0 + x as i32, a0 + y as i32], None => { let (a, b) = text_push_latin1(w); [K_TEXT, a as i32, b as i32] } }
                    }
                }
                b'L' => {
                    let (x, y) = trim(b);
                    if y - x == 1 && matches!(b[x], b'T' | b't' | b'Y' | b'y') { t_true }
                    else if y - x == 1 && matches!(b[x], b'F' | b'f' | b'N' | b'n') { t_false }
                    else { [K_EMPTY, 0, 0] }
                }
                b'I' if n == 4 => text(&i32::from_le_bytes(b.try_into().unwrap()).to_string()),
                b'O' if n == 8 => text(&js_num(f64::from_le_bytes(b.try_into().unwrap()))),
                // VFP のメモの番号は 4 バイトの整数。メモのファイルが無ければ番号を出す
                b'M' | b'G' | b'B' | b'P' => {
                    let s = if n == 4 { u32le(b, 0).to_string() } else {
                        match clean(&mut buf) { Some((x, y)) => b[x..y].iter().map(|&c| c as char).collect(), None => buf.iter().map(|&c| c as char).collect() }
                    };
                    if s.is_empty() || s == "0" { [K_EMPTY, 0, 0] } else { text(&format!("(メモ {s})")) }
                }
                _ => match ascii_end() {
                    Some(te) => { let (x, y) = trim(&b[..te]); if x == y { [K_EMPTY, 0, 0] } else { [K_LATIN1, a0 + x as i32, a0 + y as i32] } }
                    None => [K_DECODE_TRIM, a0, a0 + n as i32],
                },
            };
            out.extend_from_slice(&r);
        }
    }
    OUT_I32 = out;
    0
}}
