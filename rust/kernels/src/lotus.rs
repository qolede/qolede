// 【追加 0.11921】Lotus 1-2-3 のワークシート (.wk1・.wj2・.wks・.wk3・.wj3・.wk4・.123) のセルの値・列の幅・表示形式を読む。
// 作者の依頼 (2026-12-24)「この順で始めてください」。
//   出どころ: libwps 0.4.14 (MPL 2.0 / LGPL v2.1 以降) の WKS4.cpp・WKS4Spreadsheet.cpp・Lotus.cpp・LotusSpreadsheet.cpp にある記録の並びの説明を
//   読んで書いた (コードは写していない)。日本語の文字 (Shift_JIS・LMBCS の 0x10 の組) は libwps に無いので、LMBCS の決まりから自前で書いた。
// 【変更 0.11961】作者が持っている日本語版の実物 (.wj2・.wj3・.wk4、58 個) で確かめて直した。0.11921 は日本語版の版の番号 (0x0600〜0x0602) を
//   知らず .wj2・.wj3 をどれも開けず、.wk4 は終わりの印の後ろの別の流れまで読んで空のシートを何十枚も出していた。罫線・書体・行の高さも読む。
//
// ■ 記録の並び: [u16 種類][u16 長さ][中身]。先頭は種類 0 で、長さ 2 が 1-2-3 リリース 1A・2 (WKS・WK1・WJ2)、26 がリリース 3 以降 (WK3・WK4・123)
// ■ リリース 2 のセル: [u8 形式][u16 列][u16 行][値]。0x0d 整数、0x0e 倍精度、0x0f 文字、0x10 式 (前の結果の倍精度)、0x33 文字の式の結果
// ■ リリース 3 以降のセル: [u16 行][u8 シート][u8 列][値]。0x16 文字、0x17 80 ビットの実数、0x18 縮めた 16 ビットの数、0x19 80 ビットの実数と式、
//   0x1a 文字の式の結果、0x25 縮めた 32 ビットの数、0x27 倍精度、0x28 倍精度と式。0x07 列の幅、0x13 行ごとの表示形式、0x23・0x1b (0x36b0) シートの名前。
//   0x13 の 4 バイトずつは [形式][u16 番号][揃え]。揃えのビット 6 があれば番号の上の 10 ビットがセルの書式の番号。セルの書式は 0x1b の 0x0fe6
//   (見出し u16 が 5 つ、5 つ目 × 256 を番号に足す。15 バイトずつ [番号][書体][下線など]…[u16 が 3 つ = 線の色と種類])、書体は 0x0ff0
//   ([番号 (ビット 3 太字、ビット 4 斜体)][u16 大きさ × 256]…+19 名前)、行の高さは 0x07d7 ([シート][0] の後 8 バイトずつ [行][u16 高さ × 32 pt])。
//   種類 1 が終わり (その後ろに別の流れが続くことがある)。97 以降は 0x01・0x08 の区画でシート・列・行の範囲を順にたどり、0x0801 (長さ 4) が範囲の表示形式
// ■ リリース 2 の日本語版の罫線: 0x14 [u16 列 1][u16 行 1][u16 列 2][u16 行 2][u8 ?][u8 上 横線・下 外枠][u8 下 縦線]。横線は行の下、縦線は列の左に引く。
//   0 は変えない、15 は消す、ほかは線種 (1・4 細い実線、2 点線、8 太線、7 太め)。後の記録が前の記録に重なる
// ■ 式は計算し直さず、保存されている結果を出す。グラフ・塗り・文字の色は読まない
use std::collections::{HashMap, HashSet};
use crate::jsutil::{sjis_decode, sjis_decode_opt, Json};
use crate::{bytes, set_result};

const RANGES: usize = 200_000;   // 範囲の表示形式の数の上限
const LEVELS: usize = 64;        // 入れ子の範囲の深さの上限
const RULED: usize = 2_000_000;  // 罫線の記録をセルに広げる数の上限 (壊れたファイルで広い範囲を何度も指すもの)
const VISITS: usize = 50_000_000; // 範囲の表示形式をセルに付けるときに見るセルの数の合計の上限 (広い範囲を何万も持つ壊れたファイル)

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
enum Val { Num(f64), Err, Blank, Text(usize, usize) }   // Text: 元のバイト列の位置と長さ
struct Cell { sheet: usize, row: usize, col: usize, fmt: u8, align: u8, val: Val, look: usize }   // look: 書式 (Book.looks) の番号
/// 【追加 0.11961】セルの罫線 (左・右・上・下。0 なし、1 細線、2 二重線、3 太線、4〜 点線・破線) と、書体の番号 (0xFF なし)、下線
#[derive(Clone, Copy, PartialEq, Eq, Hash)]
struct Look { line: [u8; 4], font: u8, under: bool, bold: bool, big: u8 }   // 【追加 0.12641】bold・big は日本語版の文字飾り (big: 1 縦か横の倍角、2 縦横の倍角)
const PLAIN: Look = Look { line: [0; 4], font: 0xFF, under: false, bold: false, big: 0 };
/// 書体 (名前の位置と長さ、大きさ pt × 256、太字、斜体)
struct Face { name: (usize, usize), size: usize, bold: bool, italic: bool }
#[derive(Default)]
struct Sheet { name: Option<(usize, usize)>, cols: Vec<(usize, usize)>, hidden: Vec<usize>, defw: usize, heights: Vec<(usize, usize)> }   // heights: (行、高さ × 32 pt)
/// 行の表示形式の 1 区切り (列の始まり・終わり・形式・揃え・セルの書式の番号)
type Span = (usize, usize, u8, u8, Option<usize>);

struct Book { cells: Vec<Cell>, map: HashMap<(usize, usize, usize), usize>, sheets: Vec<Sheet>, cap: usize, cut: bool, looks: Vec<Look>, seen: HashMap<Look, usize>, faces: HashMap<u8, Face> }   // 読んだブック (セル・シート・上限・見え方と書体の表)
impl Book {
    fn sheet(&mut self, i: usize) -> &mut Sheet { while self.sheets.len() <= i { self.sheets.push(Sheet::default()); } &mut self.sheets[i] }   // i 枚目のシート (無ければ足す。i は 255 まで)
    // セルを置く (同じ場所は後のもの)
    fn put(&mut self, sheet: usize, row: usize, col: usize, fmt: u8, align: u8, val: Val) {
        self.sheet(sheet);
        let key = (sheet, row, col);
        if let Some(&i) = self.map.get(&key) { let c = &mut self.cells[i]; c.val = val; c.align = align; if fmt != 0xFF { c.fmt = fmt; } return; }
        if self.cells.len() >= self.cap { self.cut = true; return; }
        self.map.insert(key, self.cells.len());
        self.cells.push(Cell { sheet, row, col, fmt, align, val, look: 0 });
    }
}
impl Book {
    fn look(&mut self, l: Look) -> usize { let looks = &mut self.looks; *self.seen.entry(l).or_insert_with(|| { looks.push(l); looks.len() - 1 }) }   // 書式の番号 (初めてのものは足す)
    // 書式を付ける。セルが無ければ、線のある書式のときだけ値の無いセルを作る
    fn dress(&mut self, key: (usize, usize, usize), l: Look) {
        if !self.map.contains_key(&key) { if l.line == [0; 4] { return; } self.put(key.0, key.1, key.2, 0xFF, 0, Val::Blank); }
        if let Some(&i) = self.map.get(&key) { let n = self.look(l); self.cells[i].look = n; }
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
    let mut lines: HashMap<(usize, usize), [u8; 4]> = HashMap::new();   // (行, 列) → 罫線 (左・右・上・下)
    let mut room = RULED;
    let ver = u16_at(b, 4);
    let mut decos: HashMap<(usize, usize), u8> = HashMap::new();   // 【追加 0.12641】(行, 列) → 文字飾りの番号 (日本語版だけ)
    bk.sheet(0).defw = 9;
    while i + 4 <= b.len() {
        let (id, len) = (u16_at(b, i), u16_at(b, i + 2));
        let (p, end) = (i + 4, i + 4 + len);
        if id == 1 || end > b.len() { bk.cut |= id != 1; break; }
        let (fmt, col, row) = (b.get(p).copied().unwrap_or(0), u16_at(b, p + 1), u16_at(b, p + 3));
        let ok = len > 5 && col < 256;
        // 【追加 0.12641】日本語版 (.wj2・.wj3) のセルの記録は、値の後ろの 1 バイトの上の 4 ビットが文字飾り (下線・太字・倍角)
        if (0x0600..=0x0602).contains(&ver) && ok {
            let at = match id { 0x0d => Some(p + 7), 0x0e | 0x10 => Some(p + 13), 0x0f | 0x33 => b[p + 5..end].iter().position(|&c| c == 0).map(|n| p + 6 + n), _ => None };
            if let Some(at) = at.filter(|&at| at < end) { decos.insert((row, col), b[at] >> 4); }
        }
        match id {
            0x4b if len == 2 => return 2,
            0x07 if len >= 8 => bk.sheet(0).defw = u16_at(b, p + 6),
            0x08 if len >= 3 && u16_at(b, p) < 256 => { let c = (u16_at(b, p), b[p + 2] as usize); bk.sheet(0).cols.push(c); }
            0x64 if len == 32 => for c in 0..256 { if b[p + c / 8] >> (c % 8) & 1 == 1 { bk.sheet(0).hidden.push(c); } },
            0x0d if ok && len >= 7 => bk.put(0, row, col, fmt, 0, Val::Num(u16_at(b, p + 5) as u16 as i16 as f64)),
            0x0e | 0x10 if ok && len >= 13 => if let Some(v) = f64_at(b, p + 5) { bk.put(0, row, col, fmt, 0, num(v)) },
            0x0f => if ok { let (a, v) = label(b, p + 5, end); bk.put(0, row, col, fmt, a, v) },
            0x14 if len == 11 => {
                let (c1, r1, c2, r2) = (col_at(b, p), u16_at(b, p + 2), col_at(b, p + 4), u16_at(b, p + 6));
                let (across, frame, down) = (b[p + 9] >> 4, b[p + 9] & 15, b[p + 10] & 15);
                let n = (c2 + 1).saturating_sub(c1) * (r2 + 1).saturating_sub(r1);
                if n > room { bk.cut = true; } else {
                    room -= n;
                    for r in r1..=r2 { for c in c1..=c2 {
                        let l = lines.entry((r, c)).or_default();
                        // 【変更 0.12641】線種の番号: 1 細線、2 点線、3・4 長い破線、5・6 鎖線 (破線で引く)、7・8 太線、15 消す、ほかは細線 (番号を並べた試験用のシートを別の閲覧ソフトで表示して確かめた)。
                        // 3・4 の長い破線はセルごとに始まるので、縦線と幅 2 字以下の列の横線は実線に見える。そのとおりに引く (0.12631 までは 3〜6 も細線)
                        let narrow = bk.sheets.first().is_some_and(|s| s.cols.iter().rev().find(|x| x.0 == c).map_or(s.defw, |x| x.1) < 3);
                        let mut set = |on: bool, side: usize, v: u8| if on && v != 0 { l[side] = match v { 15 => 0, 2 => 4, 3 | 4 if side >= 2 && !narrow => 6, 5 | 6 => 6, 7 | 8 => 3, _ => 1 }; };
                        set(true, 3, across);
                        set(true, 0, down);
                        set(c == c1, 0, frame);
                        set(c == c2, 1, frame);
                        set(r == r1, 2, frame);
                        set(r == r2, 3, frame);
                    } }
                }
            }
            0x33 if ok => { let n = b[p + 5..end].iter().position(|&c| c == 0).unwrap_or(len - 5); bk.put(0, row, col, 0xFF, 0, Val::Text(p + 5, n)) }
            _ => {}
        }
        i = end;
    }
    let mut looks: HashMap<(usize, usize), Look> = lines.into_iter().map(|(k, line)| (k, Look { line, ..PLAIN })).collect();
    for (k, v) in decos {
        // 1 太字、2 下線、3 太字+下線、4 縦倍角、5 横倍角、6 太字+横、7 下線+横、8 太字+下線+横、9 縦横、10 太字+縦横、11 下線+縦横、12 太字+下線+縦横。ほかは無し
        if !(1..=12).contains(&v) { continue; }
        let l = looks.entry(k).or_insert(PLAIN);
        l.bold = matches!(v, 1 | 3 | 6 | 8 | 10 | 12);
        l.under = matches!(v, 2 | 3 | 7 | 8 | 11 | 12);
        l.big = match v { 4..=8 => 1, 9..=12 => 2, _ => 0 };
    }
    // 倍角の字が欠けないように、その行を高くする (縦横は 29 pt、片方は 22 pt。高さは × 32)
    let mut tall: HashMap<usize, u8> = HashMap::new();
    for (k, l) in &looks { if l.big > 0 && bk.map.contains_key(&(0, k.0, k.1)) { let h = tall.entry(k.0).or_default(); *h = l.big.max(*h); } }
    let mut tall: Vec<_> = tall.into_iter().collect();
    tall.sort_unstable();
    bk.sheet(0).heights.extend(tall.into_iter().map(|(r, big)| (r, if big == 2 { 29 * 32 } else { 22 * 32 })));
    let mut looks: Vec<_> = looks.into_iter().filter(|l| l.1 != PLAIN).collect();
    looks.sort_unstable_by_key(|l| l.0);
    for ((r, c), l) in looks { bk.dress((0, r, c), l); }
    0
}
fn col_at(b: &[u8], o: usize) -> usize { u16_at(b, o).min(255) }   // 列の番号 (255 まで)

/// 【追加 0.11961】セルの書式 1 つ (15 バイト) を読む
fn look_of(s: &[u8]) -> Look {
    let (b2, b3) = (u16_at(s, 9), u16_at(s, 11));
    Look { line: [b3 >> 8 & 15, b3 >> 4 & 15, b3 & 15, b2 >> 10 & 15].map(|v| v as u8), font: if s[1] == 0 { 0xFF } else { s[1] }, under: s[2] & 0x60 != 0, ..PLAIN }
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
    let mut styles: HashMap<usize, Look> = HashMap::new();   // セルの書式の番号 → 書式
    let mut centered: HashSet<usize> = HashSet::new();   // 【追加 0.12811】横の位置が中央の書式の番号 (+6 のビット 2〜4 が 3)
    while i + 4 <= b.len() {
        let (id, len) = (u16_at(b, i), u16_at(b, i + 2));
        let (p, end) = (i + 4, i + 4 + len);
        if end > b.len() { bk.cut = true; break; }
        let (row, sheet, col) = (u16_at(b, p), b.get(p + 2).copied().unwrap_or(0) as usize, b.get(p + 3).copied().unwrap_or(0) as usize);
        let d = p + 4;
        match id {
            0x01 if len == 0 && u16_at(b, 4) < 0x1003 => break,   // 終わり。リリース 4・5 は後ろに書式の別の流れが続く (97 以降は後ろの流れに範囲の表示形式がある)
            0x1b if len >= 12 && u16_at(b, p) == 0x0fe6 => {
                let add = u16_at(b, p + 10) * 256;
                for s in b[p + 12..end].as_chunks::<15>().0 { if styles.len() < RANGES { let id = add + s[0] as usize; styles.insert(id, look_of(s)); if s[6] >> 2 & 7 == 3 { centered.insert(id); } } }
            }
            0x1b if len >= 22 && u16_at(b, p) == 0x0ff0 => {
                let n = b[p + 21..end].iter().position(|&c| c == 0).unwrap_or(len - 21);
                bk.faces.insert(b[p + 2], Face { name: (p + 21, n), size: u16_at(b, p + 3), bold: b[p + 2] & 8 != 0, italic: b[p + 2] & 16 != 0 });
            }
            0x1b if len >= 4 && u16_at(b, p) == 0x07d7 => {
                let s = bk.sheet(b[p + 2] as usize);
                for c in b[p + 4..end].as_chunks::<8>().0 { let h = u16_at(c, 2); if (32..=13_000).contains(&h) { s.heights.push((u16_at(c, 0), h)); } }   // FFFF は自動
            }
            0x02 if len == 16 => return 2,
            // 【追加 0.12771】リリース 3 以降のシートの標準の列の幅: [シート u8][? 3 バイト][幅 u8] (日本語版の .wk4 は 10)
            0x06 if len == 5 && b[p + 4] > 0 => bk.sheet(b[p] as usize).defw = b[p + 4] as usize,
            0x07 if len >= 4 => {
                let s = bk.sheet(b[p] as usize);
                for c in b[d..end].as_chunks::<2>().0 { s.cols.push((c[0] as usize, c[1] as usize)); }
            }
            // 【追加 0.12641】隠した列: [シート u8][? 3 バイト] の後に列の番号の並び
            0x08 if len >= 5 => { let s = bk.sheet(b[p] as usize); s.hidden.extend(b[p + 4..end].iter().map(|&c| c as usize)); }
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
                        let (f, a, at) = (b[q], b[q + 3], q);
                        q += 4;
                        let mut n = 1;
                        if a & 0x80 != 0 { if q >= end { break; } n += b[q] as usize; q += 1; }
                        v.push((c, c + n - 1, f, a & 3, (a & 0x40 != 0).then(|| u16_at(b, at + 1) >> 6)));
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
    // 【変更 0.11961】「前の行と同じ形式」は何行でも続く (1 つ前を指す記録が並ぶ)。形式を持っている行までたどり、通った行に答えを覚える。0.11921 は 8 行までだった
    let mut keys: Vec<(usize, usize)> = rows.keys().chain(same.keys()).copied().collect();
    keys.sort_unstable();
    keys.dedup();
    let mut root: HashMap<(usize, usize), Option<(usize, usize)>> = HashMap::new();
    for &k in &keys {
        let (mut path, mut at) = (Vec::new(), Some(k));
        let to = loop {
            let Some(q) = at else { break None };
            if let Some(&t) = root.get(&q) { break t; }
            if rows.contains_key(&q) { break Some(q); }
            root.insert(q, None);   // 輪になっていたらここで止まる
            path.push(q);
            at = same.get(&q).copied();
        };
        for q in path { root.insert(q, to); }
        root.insert(k, to);
    }
    // 【追加 0.11961】セルの書式 (罫線・書体)。値の無いセルも罫線があれば作る
    if !styles.is_empty() {
        for (sh, r) in keys {
            for &(a, z, _, _, id) in root.get(&(sh, r)).copied().flatten().and_then(|k| rows.get(&k)).into_iter().flatten() {
                if let Some(&l) = id.and_then(|i| styles.get(&i)) && l != PLAIN { for c in a..=z.min(255) { bk.dress((sh, r, c), l); } }
            }
        }
    }
    // 表示形式をセルに付ける
    for c in &mut bk.cells {
        if let Some(s) = root.get(&(c.sheet, c.row)).copied().flatten().and_then(|k| rows.get(&k)).and_then(|v| v.iter().find(|s| s.0 <= c.col && c.col <= s.1)) { c.fmt = s.2; if c.align == 0 { c.align = s.3; }
            if c.align == 0 && s.4.is_some_and(|i| centered.contains(&i)) { c.align = 3; } }   // 【追加 0.12811】寄せの指定の無いセル (数など) は書式の中央寄せに従う
    }
    if !ranges.is_empty() {
        ranges.sort_by_key(|r| r.0[0].0);   // 安定した並べ替え (同じシートの中は後のものが勝つ)
        let mut order: Vec<usize> = (0..bk.cells.len()).collect();
        order.sort_by_key(|&i| (bk.cells[i].sheet, bk.cells[i].row));
        let mut room = VISITS;
        'apply: for (r, f) in &ranges {
            for sh in r[0].0.max(0)..=r[0].1.min(255) {
                let from = order.partition_point(|&i| ((bk.cells[i].sheet as i64), (bk.cells[i].row as i64)) < (sh, r[2].0));
                for &i in &order[from..] {
                    let c = &mut bk.cells[i];
                    if (c.sheet as i64, c.row as i64) > (sh, r[2].1) { break; }
                    if room == 0 { bk.cut = true; break 'apply; }
                    room -= 1;
                    if (r[1].0..=r[1].1).contains(&(c.col as i64)) { c.fmt = *f; }
                }
            }
        }
    }
    0
}

/// 表示形式の番号を Excel の書き方にする (ビット 4〜6 が種類、下の 4 ビットが小数の桁数。種類 7 は下の 4 ビットが日付・時刻などの番号)
fn code(f: u8, ja: bool, r2: bool) -> String {
    let dec = |s: &str| { let n = (f & 15) as usize; if n > 0 { format!("{s}.{}", "0".repeat(n)) } else { s.to_string() } };
    match f >> 4 & 7 {
        0 => dec("0"),
        1 => dec("0") + "E+00",
        2 => (if ja { "\"¥\"" } else { "\"$\"" }).to_string() + &dec("#,##0"),
        3 => dec("0") + "%",
        4 => dec("#,##0"),
        // 【変更 0.12641】日本語版のリリース 2 は、2 が 年/月/日、3 が 年/月、9 が和暦 (同じ試験用のシートで確かめた)。リリース 3 以降は確かめていないので変えない
        7 => match f & 15 {
            2 if ja && r2 => "yy/mm/dd", 3 if ja && r2 => "yy/mm", 9 if ja && r2 => "ge.m.d",
            2 => "d-mmm-yy", 3 => "d-mmm", 4 => if ja { "m/d" } else { "mmm-yy" },   // 【変更 0.12591】日本語版の 4 は「月/日」(値が 1〜366 の列で、別の閲覧ソフトは 1/1 と出す。0.12581 までは Jan-00)
             6 => ";;;", 7 => "h:mm:ss AM/PM", 8 => "h:mm AM/PM",
            9 => if ja { "yy/mm/dd" } else { "mm/dd/yy" }, 10 => "mm/dd", 11 => if ja { "h:mm:ss" } else { "hh:mm:ss" }, 12 => if ja { "h:mm" } else { "hh:mm" }, _ => "General",   // 【変更 0.12641】日本語版の 11・12 は時の頭に 0 を付けない
        }.to_string(),
        _ => "General".to_string(),
    }
}

/// 先頭の記録の長さと版だけを見る。2 = Release 2 まで、3 = Release 3 から、0 = この形ではない
pub(crate) fn release(b: &[u8]) -> u8 {
    if b.len() < 8 || u16_at(b, 0) != 0 { return 0; }
    match (u16_at(b, 2), u16_at(b, 4)) { (2, 0x0404..=0x0407 | 0x0600..=0x0602) => 2, (26, 0x1000..=0x1005) => 3, _ => 0 }
}
/// 【追加 0.11946】Lotus 1-2-3 のファイルか (1 = はい)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn lotus_is(p: *const u8, n: usize) -> i32 { unsafe { (release(bytes(p, n)) != 0) as i32 }}

/// Lotus 1-2-3 のワークシートを読む (cap: セルの数の上限)。
/// 結果 (JSON): { ja, cut, xfs: [[表示形式, 揃え, [左, 右, 上, 下] の線 か 0, 書体の番号 か -1, 下線 0/1, 太字 0/1, 倍角 0/1/2]], fonts: [[名前, 大きさ pt, 太字 0/1, 斜体 0/1]],
///   sheets: [{ name, defw, cols: [[列, 幅]], hidden: [列], heights: [[行, 高さ pt]], cells: [[行, 列, 書式, 値]] }] }。
/// 番号は 0 から。値は 数・文字、null は ERR、false は値の無いセル (罫線だけ)。0 = 読めた、1 = この形ではない、2 = 合言葉つき
#[unsafe(no_mangle)]
pub unsafe extern "C" fn lotus_book(p: *const u8, n: usize, cap: usize) -> i32 { unsafe {
    let b = bytes(p, n);
    let mut bk = Book { cells: Vec::new(), map: HashMap::new(), sheets: Vec::new(), cap, cut: false, looks: vec![PLAIN], seen: HashMap::from([(PLAIN, 0)]), faces: HashMap::new() };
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
    // 【追加 0.11961】何も入っていない名前だけのシート・空のシートが並ぶときは、後ろの空のシートを出さない (実物は使っていないシートも書いてある)
    bk.sheet(0);
    let used = bk.cells.last().map_or(1, |c| c.sheet + 1);
    while bk.sheets.len() > used && bk.sheets.last().is_some_and(|s| s.name.is_none()) { bk.sheets.pop(); }
    let mut faces: Vec<(u8, Face)> = std::mem::take(&mut bk.faces).into_iter().collect();
    faces.sort_by_key(|f| f.0);
    let mut xfs: Vec<(String, u8, usize)> = vec![("General".into(), 0, 0)];
    let mut seen: HashMap<(u8, u8, usize), usize> = HashMap::new();
    let mut j = Json::new();
    j.raw("{").k("ja").raw(if ja { "true" } else { "false" }).k("cut").raw(if bk.cut { "true" } else { "false" }).k("sheets").raw("[");
    let mut at = 0;
    for (si, s) in bk.sheets.iter().enumerate() {
        let name = s.name.map(|(a, l)| text(&b[a..a + l], ja)).filter(|t| !t.trim().is_empty());
        j.sep().raw("{").k("name").str(&name.unwrap_or_default()).k("defw").num(s.defw as f64).k("cols").raw("[");
        for &(c, w) in &s.cols { j.sep().raw("[").num(c as f64).sep().num(w as f64).raw("]"); }
        j.raw("]").k("hidden").raw("[");
        for &c in &s.hidden { j.sep().num(c as f64); }
        j.raw("]").k("heights").raw("[");
        for &(r, h) in &s.heights { j.sep().raw("[").num(r as f64).sep().num(h as f64 / 32.0).raw("]"); }
        j.raw("]").k("cells").raw("[");
        while at < bk.cells.len() && bk.cells[at].sheet == si {
            let c = &bk.cells[at];
            at += 1;
            let x = *seen.entry((c.fmt, c.align, c.look)).or_insert_with(|| {
                let v = (if c.fmt == 0xFF { "General".into() } else { code(c.fmt, ja, release(b) == 2) }, c.align, c.look);
                xfs.iter().position(|o| *o == v).unwrap_or_else(|| { xfs.push(v); xfs.len() - 1 })
            });
            j.sep().raw("[").num(c.row as f64).sep().num(c.col as f64).sep().num(x as f64).sep();
            match c.val {
                Val::Num(v) => j.num(v),
                Val::Err => j.raw("null"),
                Val::Blank => j.raw("false"),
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
    for (f, a, l) in &xfs {
        let l = &bk.looks[*l];
        j.sep().raw("[").str(f).sep().num(*a as f64).sep();
        if l.line == [0; 4] { j.raw("0"); } else { j.raw("["); for v in l.line { j.sep().num(v as f64); } j.raw("]"); }
        j.sep().num(faces.iter().position(|f| f.0 == l.font).map_or(-1.0, |i| i as f64)).sep().num(l.under as u8 as f64).sep().num(l.bold as u8 as f64).sep().num(l.big as f64).raw("]");
    }
    j.raw("]").k("fonts").raw("[");
    for (_, f) in &faces {
        j.sep().raw("[").str(&text(&b[f.name.0..f.name.0 + f.name.1], ja)).sep().num(f.size as f64 / 256.0).sep().num(f.bold as u8 as f64).sep().num(f.italic as u8 as f64).raw("]");
    }
    j.raw("]}");
    set_result(j.s.into_bytes());
    0
}}
