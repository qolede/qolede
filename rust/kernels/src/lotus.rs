// 【追加 0.11921】Lotus 1-2-3 のワークシート (.wk1・.wj2・.wks・.wk3・.wj3・.wk4・.123) のセルの値・列の幅・表示形式を読む。
// 作者の依頼 (2026-12-24)「この順で始めてください」。
//   出どころ: libwps 0.4.14 (MPL 2.0 / LGPL v2.1 以降) の WKS4.cpp・WKS4Spreadsheet.cpp・Lotus.cpp・LotusSpreadsheet.cpp にある記録の並びの説明を
//   読んで書いた (コードは写していない)。日本語の文字 (Shift_JIS・LMBCS の 0x10 の組) は libwps に無いので、LMBCS の決まりから自前で書いた。
//   作った見本で試した。実物の日本語版のファイルではまだ確かめていない。
//
// ■ 記録の並び: [u16 種類][u16 長さ][中身]。先頭は種類 0 で、長さ 2 が 1-2-3 リリース 1A・2 (WKS・WK1・WJ2)、26 がリリース 3 以降 (WK3・WK4・123)
// ■ リリース 2 のセル: [u8 形式][u16 列][u16 行][値]。0x0d 整数、0x0e 倍精度、0x0f 文字、0x10 式 (前の結果の倍精度)、0x33 文字の式の結果
// ■ リリース 3 以降のセル: [u16 行][u8 シート][u8 列][値]。0x16 文字、0x17 80 ビットの実数、0x18 縮めた 16 ビットの数、0x19 80 ビットの実数と式、
//   0x1a 文字の式の結果、0x25 縮めた 32 ビットの数、0x27 倍精度、0x28 倍精度と式。0x07 列の幅、0x13 行ごとの表示形式、0x23・0x1b (0x36b0) シートの名前。
//   97 以降は 0x01・0x08 の区画でシート・列・行の範囲を順にたどり、0x0801 (長さ 4) が範囲の表示形式
// ■ 式は計算し直さず、保存されている結果を出す。グラフ・罫線・塗り・書体は読まない
use std::collections::HashMap;
use crate::jsutil::{sjis_decode, sjis_decode_opt, Json};
use crate::{bytes, set_result};

const RANGES: usize = 200_000;   // 範囲の表示形式の数の上限
const LEVELS: usize = 64;        // 入れ子の範囲の深さの上限

fn u16_at(b: &[u8], o: usize) -> usize { match b.get(o..o + 2) { Some(s) => u16::from_le_bytes([s[0], s[1]]) as usize, None => 0 } }   // 位置 o の 16 ビット (外なら 0)
fn u32_at(b: &[u8], o: usize) -> u32 { match b.get(o..o + 4) { Some(s) => u32::from_le_bytes([s[0], s[1], s[2], s[3]]), None => 0 } }   // 位置 o の 32 ビット (外なら 0)
fn f64_at(b: &[u8], o: usize) -> Option<f64> { b.get(o..o + 8).map(|s| f64::from_le_bytes(s.try_into().unwrap())) }   // 位置 o の倍精度

/// 80 ビットの実数 (仮数 64 ビット、指数 15 ビット、符号)。ERR・NA は NaN
fn f80_at(b: &[u8], o: usize) -> Option<f64> {
    let s = b.get(o..o + 10)?;
    let m = u64::from_le_bytes(s[..8].try_into().unwrap());
    let e = u16::from_le_bytes([s[8], s[9]]);
    let x = (e & 0x7FFF) as i32;
    if x == 0x7FFF { return Some(f64::NAN); }
    if m == 0 || x == 0 { return Some(0.0); }
    let v = m as f64 / 9_223_372_036_854_775_808.0 * 2f64.powi((x - 0x3FFF).clamp(-1100, 1100));
    Some(if e & 0x8000 != 0 { -v } else { v })
}
/// 縮めた 16 ビットの数。下の 1 ビットが 0 なら整数、1 なら次の 3 ビットが掛ける数
fn small16(v: u16) -> f64 {
    if v & 1 == 0 { return ((v as i16) >> 1) as f64; }
    let m = ((v as i16) >> 4) as f64;
    match (v >> 1) & 7 { 0 => m * 5000.0, 1 => m * 500.0, 2 => m / 20.0, 3 => m / 200.0, 4 => m / 2000.0, 5 => m / 20000.0, 6 => m / 16.0, _ => m / 64.0 }
}
/// 縮めた 32 ビットの数。下の 4 ビットが 10 の何乗か、ビット 4 が割るか、ビット 5 が負
fn small32(v: u32) -> f64 {
    let m = (v >> 6) as f64 * if v & 0x20 != 0 { -1.0 } else { 1.0 };
    let p = 10f64.powi((v & 15) as i32);
    if v & 0x10 != 0 { m / p } else { m * p }
}

const CP850: &str = "ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜø£Ø×ƒáíóúñÑªº¿®¬½¼¡«»░▒▓│┤ÁÂÀ©╣║╗╝¢¥┐└┴┬├─┼ãÃ╚╔╩╦╠═╬¤ðÐÊËÈıÍÎÏ┘┌█▄¦Ì▀ÓßÔÒõÕµþÞÚÛÙýÝ¯´\u{AD}±‗¾¶§÷¸°¨·¹³²■\u{A0}";   // コードページ 850 の 0x80〜0xFF
fn cp850(c: u8) -> char { if c < 0x80 { c as char } else { CP850.chars().nth(c as usize - 0x80).unwrap_or('?') } }   // 1 バイトを文字にする

/// セルの文字。0x20 より小さいバイトは LMBCS の組の印 (0x10 日本語、0x14 Unicode、0x01 コードページ 850 …)。印の無い 0x80 以上は、
/// 日本語版のファイル (ja) なら Shift_JIS、ほかはコードページ 850
fn text(b: &[u8], ja: bool) -> String {
    let mut out = String::new();
    let mut run: Vec<u8> = Vec::new();   // 続いている Shift_JIS
    let mut i = 0;
    let at = |i: usize| b.get(i).copied().unwrap_or(0);
    macro_rules! flush { () => { if !run.is_empty() { out.push_str(&sjis_decode(&run)); run.clear(); } } }
    while i < b.len() {
        let c = b[i];
        match c {
            0 => break,
            0x09 | 0x0A | 0x0D => { flush!(); out.push(c as char); i += 1; }
            0x10 if at(i + 1) == 0x10 => { run.push(at(i + 2)); i += 3; }   // 印を 2 つ重ねると 1 バイトの字
            0x10 => { run.push(at(i + 1)); run.push(at(i + 2)); i += 3; }
            0x11..=0x13 => { flush!(); out.push('〓'); i += 3; }   // 韓国語・中国語
            0x14 => { flush!(); out.push(char::from_u32((at(i + 1) as u32) << 8 | at(i + 2) as u32).unwrap_or('〓')); i += 3; }
            0x01 => { flush!(); if at(i + 1) >= 0x80 { out.push(cp850(at(i + 1))); } i += 2; }
            0x02..=0x08 | 0x0B => { flush!(); if at(i + 1) >= 0x80 { out.push('〓'); } i += 2; }   // ギリシャ・ヘブライ・ロシアなど
            0x0F => i += 2,   // 制御文字
            0x01..=0x1F => i += 1,
            0x20..=0x7E => { flush!(); out.push(c as char); i += 1; }
            _ if !ja => { out.push(cp850(c)); i += 1; }
            0x81..=0x9F | 0xE0..=0xFC => { run.push(c); if i + 1 < b.len() { run.push(b[i + 1]); } i += 2; }
            _ => { run.push(c); i += 1; }
        }
    }
    flush!();
    out
}
/// 組の印を除いた 0x80 以上のバイトが Shift_JIS として読めるか (Some(読めるか)。0x80 以上が無ければ None)
fn looks_sjis(b: &[u8]) -> Option<bool> {
    let mut v = Vec::new();
    let mut i = 0;
    while i < b.len() { match b[i] { 0 => break, 0x10..=0x14 => i += 3, 1..=8 | 0x0B | 0x0F => i += 2, c => { v.push(c); i += 1; } } }
    if v.iter().all(|&c| c < 0x80) { return None; }
    Some(sjis_decode_opt(&v, true).is_some())
}

#[derive(Clone, Copy)]
enum Val { Num(f64), Err, Text(usize, usize) }   // Text: 元のバイト列の位置と長さ
struct Cell { sheet: usize, row: usize, col: usize, fmt: u8, align: u8, val: Val }
#[derive(Default)]
struct Sheet { name: Option<(usize, usize)>, cols: Vec<(usize, usize)>, hidden: Vec<usize>, defw: usize }
/// 行の表示形式の 1 区切り (列の始まり・終わり・形式・揃え)
type Span = (usize, usize, u8, u8);

struct Book { cells: Vec<Cell>, map: HashMap<(usize, usize, usize), usize>, sheets: Vec<Sheet>, cap: usize, cut: bool }
impl Book {
    fn sheet(&mut self, i: usize) -> &mut Sheet { while self.sheets.len() <= i { self.sheets.push(Sheet::default()); } &mut self.sheets[i] }   // i 枚目のシート (無ければ足す。i は 255 まで)
    // セルを置く (同じ場所は後のもの)
    fn put(&mut self, sheet: usize, row: usize, col: usize, fmt: u8, align: u8, val: Val) {
        self.sheet(sheet);
        let key = (sheet, row, col);
        if let Some(&i) = self.map.get(&key) { let c = &mut self.cells[i]; c.val = val; c.align = align; if fmt != 0xFF { c.fmt = fmt; } return; }
        if self.cells.len() >= self.cap { self.cut = true; return; }
        self.map.insert(key, self.cells.len());
        self.cells.push(Cell { sheet, row, col, fmt, align, val });
    }
}
fn num(v: f64) -> Val { if v.is_finite() { Val::Num(v) } else { Val::Err } }   // ERR・NA は有限でない数で書いてある

/// 文字のセルの頭の印 (' 左、" 右、^ 中央、\ 繰り返し、| 左) を揃えにして、残りの位置と長さを返す。揃え: 1 左・2 右・3 中央・4 繰り返し
fn label(b: &[u8], at: usize, end: usize) -> (u8, Val) {
    let s = &b[at..end];
    let n = s.iter().position(|&c| c == 0).unwrap_or(s.len());
    let a = match s.first() { Some(b'\'') | Some(b'|') => 1, Some(b'"') => 2, Some(b'^') => 3, Some(b'\\') => 4, _ => 0 };
    let k = usize::from(a > 0 && n > 0);
    (if k > 0 { a } else { 0 }, Val::Text(at + k, n - k))
}

/// リリース 1A・2 (WKS・WK1・WJ2)。0 = 読めた、2 = 合言葉つき
fn read_r2(b: &[u8], bk: &mut Book) -> i32 {
    let mut i = 0;
    bk.sheet(0).defw = 9;
    while i + 4 <= b.len() {
        let (id, len) = (u16_at(b, i), u16_at(b, i + 2));
        let (p, end) = (i + 4, i + 4 + len);
        if id == 1 || end > b.len() { bk.cut |= id != 1; break; }
        let (fmt, col, row) = (b.get(p).copied().unwrap_or(0), u16_at(b, p + 1), u16_at(b, p + 3));
        let ok = len > 5 && col < 256;
        match id {
            0x4b if len == 2 => return 2,
            0x07 if len >= 8 => bk.sheet(0).defw = u16_at(b, p + 6),
            0x08 if len >= 3 && u16_at(b, p) < 256 => { let c = (u16_at(b, p), b[p + 2] as usize); bk.sheet(0).cols.push(c); }
            0x64 if len == 32 => for c in 0..256 { if b[p + c / 8] >> (c % 8) & 1 == 1 { bk.sheet(0).hidden.push(c); } },
            0x0d if ok && len >= 7 => bk.put(0, row, col, fmt, 0, Val::Num(u16_at(b, p + 5) as u16 as i16 as f64)),
            0x0e | 0x10 if ok && len >= 13 => if let Some(v) = f64_at(b, p + 5) { bk.put(0, row, col, fmt, 0, num(v)) },
            0x0f => if ok { let (a, v) = label(b, p + 5, end); bk.put(0, row, col, fmt, a, v) },
            0x33 if ok => { let n = b[p + 5..end].iter().position(|&c| c == 0).unwrap_or(len - 5); bk.put(0, row, col, 0xFF, 0, Val::Text(p + 5, n)) }
            _ => {}
        }
        i = end;
    }
    0
}

/// 97 以降の範囲の表示形式 (シート・列・行の始まりと終わり、形式)
type Range = ([(i64, i64); 3], u8);

/// リリース 3 以降 (WK3・WK4・123)。0 = 読めた、2 = 合言葉つき
fn read_r3(b: &[u8], bk: &mut Book) -> i32 {
    let mut i = 0;
    let mut rows: HashMap<(usize, usize), Vec<Span>> = HashMap::new();   // (シート, 行) → 表示形式
    let mut same: HashMap<(usize, usize), (usize, usize)> = HashMap::new();   // 前の行と同じ形式の行
    let mut levels: Vec<(i64, i64)> = Vec::new();   // 97 以降の入れ子の範囲 (0 区画・1 シート・2 列・3 行)
    let mut ranges: Vec<Range> = Vec::new();
    while i + 4 <= b.len() {
        let (id, len) = (u16_at(b, i), u16_at(b, i + 2));
        let (p, end) = (i + 4, i + 4 + len);
        if end > b.len() { bk.cut = true; break; }
        let (row, sheet, col) = (u16_at(b, p), b.get(p + 2).copied().unwrap_or(0) as usize, b.get(p + 3).copied().unwrap_or(0) as usize);
        let d = p + 4;
        match id {
            0x02 if len == 16 => return 2,
            0x07 if len >= 4 => {
                let s = bk.sheet(b[p] as usize);
                for c in b[d..end].chunks_exact(2) { s.cols.push((c[0] as usize, c[1] as usize)); }
            }
            0x16 | 0x1a if len >= 5 => { let (a, v) = label(b, d, end); bk.put(sheet, row, col, 0xFF, a, v) }
            0x17 | 0x19 if len >= 14 => if let Some(v) = f80_at(b, d) { bk.put(sheet, row, col, 0xFF, 0, num(v)) },
            0x18 if len >= 6 => bk.put(sheet, row, col, 0xFF, 0, Val::Num(small16(u16_at(b, d) as u16))),
            0x25 if len >= 8 => bk.put(sheet, row, col, 0xFF, 0, Val::Num(small32(u32_at(b, d)))),
            0x27 | 0x28 if len >= 12 => if let Some(v) = f64_at(b, d) { bk.put(sheet, row, col, 0xFF, 0, num(v)) },
            0x13 if len >= 8 => {
                let key = (b[p] as usize, u16_at(b, p + 2));
                if b[p + 1] == 2 { same.insert(key, (b[p + 4] as usize, u16_at(b, p + 6))); }
                if b[p + 1] == 0 {
                    let (mut q, mut c, mut v) = (d, 0usize, Vec::new());
                    while q + 4 <= end && c < 256 {
                        let (f, a) = (b[q], b[q + 3]);
                        q += 4;
                        let mut n = 1;
                        if a & 0x80 != 0 { if q >= end { break; } n += b[q] as usize; q += 1; }
                        v.push((c, c + n - 1, f, a & 3));
                        c += n;
                    }
                    rows.insert(key, v);
                }
            }
            0x23 if len >= 5 => bk.sheet(b[p + 2] as usize).name = Some((d, len - 4)),
            0x1b if len > 4 && u16_at(b, p) == 0x36b0 && u16_at(b, p + 2) < 256 => bk.sheet(u16_at(b, p + 2)).name = Some((d, len - 4)),
            0x0106 => if levels.len() < LEVELS { levels.push((0, 0)); },
            0x0107 => { levels.pop(); }
            0x0800 if len == 2 || len == 4 => if let Some(l) = levels.last_mut() {
                let n = if len == 4 { u32_at(b, p) as i32 as i64 } else { row as i64 };
                *l = (l.1, (l.1 + n).max(0));
            },
            0x0801 if len == 4 && levels.len() >= 4 && ranges.len() < RANGES => {
                let f = if b[p + 3] & 0x80 != 0 && b[p] >> 4 & 7 == 0 { match b[p + 2] { 0x7a.. => 0x7b, 0x63.. => 0x79, _ => 0x20 | b[p] & 15 } } else { b[p] & 0x7F };
                if f != 0x7F { ranges.push(([levels[1], levels[2], levels[3]].map(|(a, z)| (a, z - 1)), f)); }
            }
            _ => {}
        }
        i = end;
    }
    // 表示形式をセルに付ける
    for c in &mut bk.cells {
        let mut key = (c.sheet, c.row);
        for _ in 0..8 { if rows.contains_key(&key) { break; } match same.get(&key) { Some(&k) => key = k, None => break } }
        if let Some(s) = rows.get(&key).and_then(|v| v.iter().find(|s| s.0 <= c.col && c.col <= s.1)) { c.fmt = s.2; if c.align == 0 { c.align = s.3; } }
    }
    if !ranges.is_empty() {
        ranges.sort_by_key(|r| r.0[0].0);   // 安定した並べ替え (同じシートの中は後のものが勝つ)
        let mut order: Vec<usize> = (0..bk.cells.len()).collect();
        order.sort_by_key(|&i| (bk.cells[i].sheet, bk.cells[i].row));
        for (r, f) in &ranges {
            for sh in r[0].0.max(0)..=r[0].1.min(255) {
                let from = order.partition_point(|&i| ((bk.cells[i].sheet as i64), (bk.cells[i].row as i64)) < (sh, r[2].0));
                for &i in &order[from..] {
                    let c = &mut bk.cells[i];
                    if (c.sheet as i64, c.row as i64) > (sh, r[2].1) { break; }
                    if (r[1].0..=r[1].1).contains(&(c.col as i64)) { c.fmt = *f; }
                }
            }
        }
    }
    0
}

/// 表示形式の番号を Excel の書き方にする (上の 4 ビットが種類、下が小数の桁数)
fn code(f: u8, ja: bool) -> String {
    let dec = |s: &str| { let n = (f & 15) as usize; if n > 0 { format!("{s}.{}", "0".repeat(n)) } else { s.to_string() } };
    match f >> 4 & 7 {
        0 => dec("0"),
        1 => dec("0") + "E+00",
        2 => (if ja { "\"¥\"" } else { "\"$\"" }).to_string() + &dec("#,##0"),
        3 => dec("0") + "%",
        4 => dec("#,##0"),
        7 => match f & 15 {
            2 => "d-mmm-yy", 3 => "d-mmm", 4 => "mmm-yy", 6 => ";;;", 7 => "h:mm:ss AM/PM", 8 => "h:mm AM/PM",
            9 => if ja { "yy/mm/dd" } else { "mm/dd/yy" }, 10 => "mm/dd", 11 => "hh:mm:ss", 12 => "hh:mm", _ => "General",
        }.to_string(),
        _ => "General".to_string(),
    }
}

/// 先頭の記録の長さと版だけを見る。2 = Release 2 まで、3 = Release 3 から、0 = この形ではない
pub(crate) fn release(b: &[u8]) -> u8 {
    if b.len() < 8 || u16_at(b, 0) != 0 { return 0; }
    match (u16_at(b, 2), u16_at(b, 4)) { (2, 0x0404..=0x0407) => 2, (26, 0x1000..=0x1005) => 3, _ => 0 }
}
/// 【追加 0.11946】Lotus 1-2-3 のファイルか (1 = はい)
#[no_mangle]
pub unsafe extern "C" fn lotus_is(p: *const u8, n: usize) -> i32 { (release(bytes(p, n)) != 0) as i32 }

/// Lotus 1-2-3 のワークシートを読む (cap: セルの数の上限)。
/// 結果 (JSON): { ja, cut, xfs: [[表示形式, 揃え]], sheets: [{ name, defw, cols: [[列, 幅]], hidden: [列], cells: [[行, 列, 書式, 値]] }] }。
/// 番号は 0 から。値は 数・文字、null は ERR。0 = 読めた、1 = この形ではない、2 = 合言葉つき
#[no_mangle]
pub unsafe extern "C" fn lotus_book(p: *const u8, n: usize, cap: usize) -> i32 {
    let b = bytes(p, n);
    let mut bk = Book { cells: Vec::new(), map: HashMap::new(), sheets: Vec::new(), cap, cut: false };
    let r = match release(b) {
        2 => read_r2(b, &mut bk),
        3 => read_r3(b, &mut bk),
        _ => return 1,
    };
    if r != 0 { return r; }
    bk.map = HashMap::new();
    // 日本語版か: 0x80 以上のバイトのある文字のうち、Shift_JIS として読めるものが 9 割以上
    let (mut yes, mut no) = (0usize, 0usize);
    let names = bk.sheets.iter().filter_map(|s| s.name);
    for (at, len) in bk.cells.iter().filter_map(|c| match c.val { Val::Text(a, l) => Some((a, l)), _ => None }).chain(names) {
        match looks_sjis(&b[at..at + len]) { Some(true) => yes += 1, Some(false) => no += 1, None => {} }
    }
    let ja = yes > 0 && no * 9 <= yes || yes == 0 && no == 0;
    bk.cells.sort_by_key(|c| (c.sheet, c.row, c.col));
    let mut xfs: Vec<(String, u8)> = vec![("General".into(), 0)];
    let mut seen: HashMap<(u8, u8), usize> = HashMap::new();
    let mut j = Json::new();
    j.raw("{").k("ja").raw(if ja { "true" } else { "false" }).k("cut").raw(if bk.cut { "true" } else { "false" }).k("sheets").raw("[");
    let mut at = 0;
    for (si, s) in bk.sheets.iter().enumerate() {
        let name = s.name.map(|(a, l)| text(&b[a..a + l], ja)).filter(|t| !t.trim().is_empty());
        j.sep().raw("{").k("name").str(&name.unwrap_or_default()).k("defw").num(s.defw as f64).k("cols").raw("[");
        for &(c, w) in &s.cols { j.sep().raw("[").num(c as f64).sep().num(w as f64).raw("]"); }
        j.raw("]").k("hidden").raw("[");
        for &c in &s.hidden { j.sep().num(c as f64); }
        j.raw("]").k("cells").raw("[");
        while at < bk.cells.len() && bk.cells[at].sheet == si {
            let c = &bk.cells[at];
            at += 1;
            let x = *seen.entry((c.fmt, c.align)).or_insert_with(|| {
                let v = (if c.fmt == 0xFF { "General".into() } else { code(c.fmt, ja) }, c.align);
                xfs.iter().position(|o| *o == v).unwrap_or_else(|| { xfs.push(v); xfs.len() - 1 })
            });
            j.sep().raw("[").num(c.row as f64).sep().num(c.col as f64).sep().num(x as f64).sep();
            match c.val {
                Val::Num(v) => j.num(v),
                Val::Err => j.raw("null"),
                Val::Text(a, l) => {
                    let t = text(&b[a..a + l], ja);
                    if c.align == 4 && !t.is_empty() {   // \ で始まる文字は、列の幅いっぱいに繰り返す
                        let w = s.cols.iter().rev().find(|x| x.0 == c.col).map_or(if s.defw > 0 { s.defw } else { 9 }, |x| x.1).min(255);
                        let one: usize = t.chars().map(|c| if (c as u32) < 0x100 || (0xFF61..=0xFF9F).contains(&(c as u32)) { 1 } else { 2 }).sum();
                        j.str(&t.repeat((w / one).max(1)))
                    } else { j.str(&t) }
                }
            };
            j.raw("]");
        }
        j.raw("]}");
    }
    j.raw("]").k("xfs").raw("[");
    for (f, a) in &xfs { j.sep().raw("[").str(f).sep().num(*a as f64).raw("]"); }
    j.raw("]}");
    set_result(j.s.into_bytes());
    0
}
