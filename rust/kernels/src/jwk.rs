// 【追加 0.9811】DOS 版 Jw_cad の図形のファイル JWK の見出しと記録の読み取り。0.9810 までの TypeScript (src/cad-engine/jwk.ts の
// readHeader・readRecords。tests/unit/ref/jwk-ts.ts に凍結) をそのまま写した: 署名・見出しの区切り・CSV の数 (JS の Number・trim と同じ)・
// 上限・記録の並び (線・円弧・点・文字)・円弧の角度の丸め・文字の番地 (DOS の far ポインタ) と置き場の読み・断る理由と飛ばした記録の知らせ。
// 文字 (CP932) は JS の TextDecoder('shift_jis') を呼ぶ (mime.rs の td)。用紙の mm に直す所と図面にする所は JWC と共通の TypeScript (jwk.ts)。
use std::vec::Vec;
use crate::mime::{td, trim};
use crate::{text_clear, text_push, text_push_u16, OUT_F64};

const SIGNATURE: &[u8] = b"jw_cad(c)sym";
const HEADER: usize = 400;

fn bad(at: f64, why: &str) -> String { format!("対応していない作りの JWK です ({} バイト目: {})", at, why) }
fn sjis(b: &[u8]) -> Vec<u16> { td(b, &"shift_jis".encode_utf16().collect::<Vec<u16>>(), false).unwrap_or_default() }
/// バイト a〜b の 0 で終わる Shift_JIS の字 (trim)
fn cstr(u: &[u8], a: usize, b: usize) -> Vec<u16> {
    let s = &u[a.min(u.len())..b.min(u.len())];
    let z = s.iter().position(|&c| c == 0).unwrap_or(s.len());
    trim(&sjis(&s[..z])).to_vec()
}
/// JS の Number(文字列) (CSV の欄。字は - + 0-9 . e E 空白だけ)
fn js_number(t: &str) -> f64 {
    let t = t.trim_matches(|c: char| c == ' ');
    if t.is_empty() { return 0.0; }
    if t.bytes().any(|c| !(c.is_ascii_digit() || matches!(c, b'+' | b'-' | b'.' | b'e' | b'E'))) { return f64::NAN; }
    // Rust の parse は JS の StrDecimalLiteral と同じ形を受ける ("5."・".5"・"1e5"・"+.5e-3")。"inf"・"nan" は字が無いので来ない
    t.parse::<f64>().unwrap_or(f64::NAN)
}
fn latin1_space(c: u8) -> bool { matches!(c, 9..=13 | 0x20 | 0xa0) }

struct Head { lines: f64, arcs: f64, points: f64, texts: f64, pool: f64, scale: f64, lines_at: f64, arcs_at: f64, points_at: f64, texts_at: f64, pool_at: f64, end: f64 }

fn read_header(u: &[u8], records_max: f64, pool_max: f64) -> Result<(Head, Vec<u16>, Vec<u16>), String> {
    if u.len() < SIGNATURE.len() || &u[..SIGNATURE.len()] != SIGNATURE {
        return Err("DOS 版 Jw_cad の図形 (JWK) として見分けられませんでした (先頭が \"jw_cad(c)sym\" ではありません)。".into());
    }
    if u.len() < HEADER { return Err(bad(u.len() as f64, "見出し (400 バイト) の途中で終わっている")); }
    if u[199] != 0x0A || u[399] != 0x0A { return Err(bad(if u[199] != 0x0A { 199.0 } else { 399.0 }, "見出しの区切りの改行が無い")); }
    let csv_end = match u[200..].iter().position(|&c| c == 0) { Some(p) if 200 + p <= 399 => 200 + p, _ => 399 };
    let mut a = 200; let mut e = csv_end;
    while a < e && latin1_space(u[a]) { a += 1; }
    while e > a && latin1_space(u[e - 1]) { e -= 1; }
    let csv = &u[a..e];
    if !csv.iter().all(|&c| c.is_ascii_digit() || matches!(c, b'-' | b'+' | b'.' | b',' | b'e' | b'E' | b' ')) { return Err(bad(200.0, "図形の数の欄が数字でない")); }
    let csv = std::str::from_utf8(csv).unwrap_or("");
    let f: Vec<&str> = csv.split(',').map(|s| s.trim_matches(' ')).collect();
    if f.len() < 9 { return Err(bad(200.0, "図形の数の欄が 9 個に足りない")); }
    let int = |i: usize| -> Result<f64, String> {
        let v = js_number(f[i]);
        if !(v.is_finite() && v.fract() == 0.0) || v < 0.0 { return Err(bad(200.0, &format!("{} 番目の数が 0 以上の整数でない", i + 1))); }
        Ok(v)
    };
    let (lines, arcs, points, texts) = (int(0)?, int(1)?, int(2)?, int(3)?);
    let pool = int(7)?;
    if lines + arcs + points + texts > records_max { return Err(bad(200.0, "図形の数が多すぎる")); }
    if pool > pool_max { return Err(bad(200.0, "文字列の置き場が大きすぎる")); }
    let sc = js_number(f[8]);
    let scale = if sc > 0.0 && sc.is_finite() { sc } else { 1.0 };
    let lines_at = HEADER as f64; let arcs_at = lines_at + lines * 22.0; let points_at = arcs_at + arcs * 32.0;
    let texts_at = points_at + points * 12.0; let pool_at = texts_at + texts * 24.0; let end = pool_at + pool;
    if (u.len() as f64) < end { return Err(bad(u.len() as f64, "ファイルが図形の数より短い (途中で切れている)")); }
    Ok((Head { lines, arcs, points, texts, pool, scale, lines_at, arcs_at, points_at, texts_at, pool_at, end }, cstr(u, 40, 72), cstr(u, 72, 104)))
}

fn f32at(u: &[u8], at: usize) -> f64 { f32::from_le_bytes([u[at], u[at + 1], u[at + 2], u[at + 3]]) as f64 }
fn u16at(u: &[u8], at: usize) -> f64 { u16::from_le_bytes([u[at], u[at + 1]]) as f64 }
fn wrap(v: f64) -> f64 { let w = ((v % 360.0) + 360.0) % 360.0; if w >= 360.0 { 0.0 } else { w } }

/// 先頭が "jw_cad(c)sym" か
#[no_mangle]
pub unsafe extern "C" fn jwk_is(p: *const u8, n: usize) -> i32 { let u = crate::bytes(p, n); (u.len() >= SIGNATURE.len() && &u[..SIGNATURE.len()] == SIGNATURE) as i32 }

/// 見出しと記録を読む。0 = できた、1 = 対応していない作り (UserError。文は OUT_F64 = [位置, 長さ] の OUT_TEXT)。
/// できたとき OUT_F64 = [線・円弧・点・文字の数, 置き場の長さ, 縮尺, linesAt, arcsAt, pointsAt, textsAt, poolAt, end, trailing,
///   名前 (位置, 長さ), 添え書き (位置, 長さ), 記録…]。記録は 0 線 [x1, y1, x2, y2, 線種, 色, グループ, レイヤ, フラグ]、
///   1 円弧 [cx, cy, r, 扁平率, 始まり, 終わり, 傾き, 全周, 線種, 色, グループ, レイヤ, フラグ]、2 点 [x, y, グループ, レイヤ, 色, フラグ]、
///   3 文字 [x1, y1, x2, y2, グループ, レイヤ, 文字種, 字 (位置, 長さ), バイト数]、9 飛ばした記録の知らせ [どこ (位置, 長さ), 理由 (位置, 長さ)]
#[no_mangle]
pub unsafe extern "C" fn jwk_read(p: *const u8, n: usize, records_max: f64, pool_max: f64, text_bytes: f64) -> i32 {
    let u = crate::bytes(p, n);
    let o = &mut *std::ptr::addr_of_mut!(OUT_F64);
    o.clear();
    text_clear();
    let (h, name, note) = match read_header(u, records_max, pool_max) {
        Ok(x) => x,
        Err(m) => { let (a, b) = text_push(&m); o.push(a); o.push(b); return 1; }
    };
    o.extend_from_slice(&[h.lines, h.arcs, h.points, h.texts, h.pool, h.scale, h.lines_at, h.arcs_at, h.points_at, h.texts_at, h.pool_at, h.end, n as f64 - h.end]);
    let (a, b) = text_push_u16(&name); o.push(a); o.push(b);
    let (a, b) = text_push_u16(&note); o.push(a); o.push(b);
    let skip = |o: &mut Vec<f64>, what: &str, at: usize, why: &str| {
        o.push(9.0);
        let (a, b) = text_push(&format!("JWK の{} ({} バイト目)", what, at)); o.push(a); o.push(b);
        let (a, b) = text_push(why); o.push(a); o.push(b);
    };
    let stroke = |o: &mut Vec<f64>, at: usize| { o.extend_from_slice(&[u[at] as f64, u[at + 1] as f64, (u[at + 2] >> 4) as f64, (u[at + 2] & 15) as f64, u16at(u, at + 4)]); };
    for i in 0..h.lines as usize {
        let at = h.lines_at as usize + i * 22;
        let (x1, y1, x2, y2) = (f32at(u, at), f32at(u, at + 4), f32at(u, at + 8), f32at(u, at + 12));
        if !(x1.is_finite() && y1.is_finite() && x2.is_finite() && y2.is_finite()) { skip(o, "線", at, "座標が数でない"); continue; }
        o.extend_from_slice(&[0.0, x1, y1, x2, y2]); stroke(o, at + 16);
    }
    let angle = |at: usize| i32::from_le_bytes([u[at], u[at + 1], u[at + 2], u[at + 3]]) as f64 / 65536.0;
    for i in 0..h.arcs as usize {
        let at = h.arcs_at as usize + i * 32;
        let (cx, cy, r, fl) = (f32at(u, at), f32at(u, at + 4), f32at(u, at + 8), u16at(u, at + 12));
        let fin = cx.is_finite() && cy.is_finite() && r.is_finite();
        if !fin || !(r > 0.0) || fl == 0.0 { skip(o, "円弧", at, if !fin { "座標が数でない" } else if r > 0.0 { "扁平率が 0" } else { "半径が正でない" }); continue; }
        let (s0, e0, t0) = (angle(at + 14), angle(at + 18), angle(at + 22));
        let closed = (((e0 - s0).abs()) - 360.0).abs() <= 2.0 / 65536.0;
        let start = wrap(s0); let end = if closed { start } else { wrap(e0) };
        o.extend_from_slice(&[1.0, cx, cy, r, fl / 10000.0, start, end, wrap(t0), (start == end) as u8 as f64]); stroke(o, at + 26);
    }
    for i in 0..h.points as usize {
        let at = h.points_at as usize + i * 12;
        let (x, y) = (f32at(u, at), f32at(u, at + 4));
        if !(x.is_finite() && y.is_finite()) { skip(o, "点", at, "座標が数でない"); continue; }
        o.extend_from_slice(&[2.0, x, y, (u[at + 8] >> 4) as f64, (u[at + 8] & 15) as f64, u[at + 9] as f64, u16at(u, at + 10)]);
    }
    // 文字の番地は DOS の far ポインタ。1 つ目の番地を引いた値が置き場の中の位置。合わなければ置き場の頭から NUL で区切って順に
    let tn = h.texts as usize;
    let ref_of = |i: usize| { let a = h.texts_at as usize + i * 24 + 16; u32::from_le_bytes([u[a], u[a + 1], u[a + 2], u[a + 3]]) };
    let base = if tn > 0 { ref_of(0) } else { 0 };
    let mut seq = 0.0f64;
    let pool_end = h.pool_at + h.pool;
    for i in 0..tn {
        let at = h.texts_at as usize + i * 24;
        let (x1, y1, x2, y2) = (f32at(u, at), f32at(u, at + 4), f32at(u, at + 8), f32at(u, at + 12));
        let mut rel = ref_of(i).wrapping_sub(base) as f64;
        if rel >= h.pool { rel = seq; }
        let s_at = h.pool_at + rel; let lim = pool_end.min(s_at + text_bytes + 1.0);
        let len = u.len() as f64;
        let (sa, sl) = (s_at.min(len) as usize, lim.min(len) as usize);
        let nn = if sl > sa { u[sa..sl].iter().position(|&c| c == 0).map(|x| x as f64) } else { None };
        let nb = match nn { Some(x) => x, None => (lim - s_at).max(0.0) };
        seq = rel + nb + 1.0;
        if !(x1.is_finite() && y1.is_finite() && x2.is_finite() && y2.is_finite()) { skip(o, "文字", at, "座標が数でない"); continue; }
        let lay = u[at + 21];
        let content = sjis(&u[sa..(s_at + nb).min(len).max(sa as f64) as usize]);
        let (a, b) = text_push_u16(&content);
        o.extend_from_slice(&[3.0, x1, y1, x2, y2, (lay >> 4) as f64, (lay & 15) as f64, u[at + 20] as f64, a, b, nb]);
    }
    0
}
