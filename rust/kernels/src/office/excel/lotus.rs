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
use std::rc::Rc;
use crate::base::jsutil::{sjis_decode, sjis_decode_opt, Json};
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
            // 2 バイト文字の 1 バイト目だけで終わる文字列がある (文字の式の結果)。半端なバイトは出さない
            0x81..=0x9F | 0xE0..=0xFC => { if at(i + 1) != 0 { run.push(c); run.push(at(i + 1)); } i += 2; }
            _ => { run.push(c); i += 1; }
        }
    }
    flush!();
    out
}
/// 図形の文字。中の改行は 01 0D 01 0A (0x01 の組に入った CR と LF)。セルの文字の読み (text) は変えない
fn shape_text(b: &[u8]) -> String {
    let (mut out, mut from, mut i) = (String::new(), 0, 0);
    while i + 4 <= b.len() {
        if b[i..i + 4] == [1, 13, 1, 10] { out.push_str(&text(&b[from..i], true)); out.push('\n'); i += 4; from = i; } else { i += 1; }
    }
    out.push_str(&text(&b[from..], true));
    // 末尾の改行は表示に使わない (残すと小さい枠で字が枠の外へ出る)
    out.truncate(out.trim_end_matches('\n').len());
    out
}
/// 組の印を除いた 0x80 以上のバイトが Shift_JIS として読めるか (Some(読めるか)。0x80 以上が無ければ None)
fn looks_sjis(b: &[u8]) -> Option<bool> {
    let mut v = Vec::new();
    let mut i = 0;
    while i < b.len() { match b[i] { 0 => break, 0x10..=0x14 => i += 3, 1..=8 | 0x0B | 0x0F => i += 2, c => { v.push(c); i += 1; } } }
    if v.iter().all(|&c| c < 0x80) { return None; }
    // 末尾の半端な 1 バイト目は外して判定する。前に 0x80 以上が無いときは、コードページ 850 の字 (é など) かもしれないので残す
    let mut k = 0;
    while k < v.len() {
        if !matches!(v[k], 0x81..=0x9F | 0xE0..=0xFC) { k += 1; continue; }
        if k + 1 == v.len() { if v[..k].iter().any(|&c| c >= 0x80) { v.pop(); } break; }
        k += 2;
    }
    Some(sjis_decode_opt(&v, true).is_some())
}

#[derive(Clone, Copy)]
enum Val { Num(f64), Err, Na, Blank, Text(usize, usize) }   // Text: 元のバイト列の位置と長さ
struct Cell { sheet: usize, row: usize, col: usize, fmt: u8, align: u8, val: Val, look: usize }   // look: 書式 (Book.looks) の番号
/// 【追加 0.11961】セルの罫線 (左・右・上・下。0 なし、1 細線、2 二重線、3 太線、4〜 点線・破線) と、書体の番号 (0xFF なし)、下線
#[derive(Clone, Copy, PartialEq, Eq, Hash)]
struct Look { line: [u8; 4], font: u8, under: bool, bold: bool, big: u8, st: Style, ink: [u8; 4], across: bool, neg: u8 }   // 【追加 0.12641】bold・big は日本語版の文字飾り (big: 1 縦か横の倍角、2 縦横の倍角)。ink: 【追加 0.12931】罫線の色の番号 (左・右・上・下)
const PLAIN: Look = Look { line: [0; 4], font: 0xFF, under: false, bold: false, big: 0, st: NO_STYLE, ink: [239; 4], across: false, neg: 0 };
/// 【追加 0.12931】.123 のセルの書式 (0x001B の 0x0fd2)。fill・color は色の番号 (0xFFFF 指定なし)、size は pt (0 指定なし)、
/// h は横 (1 左・2 右・3 中央・6 両端)、v は縦 (1 上・2 中央・3 下)
#[derive(Clone, Copy, PartialEq, Eq, Hash)]
struct Style { fill: u16, color: u16, size: u16, bold: bool, under: bool, h: u8, v: u8, wrap: bool }
const NO_STYLE: Style = Style { fill: 0xFFFF, color: 0xFFFF, size: 0, bold: false, under: false, h: 0, v: 0, wrap: false };
/// 色の番号 0〜239 の RGB。Gnumeric の plugins/lotus-123/lotus.c の lotus_color_table (GPL 2 または 3)。168 番は画面で確かめた青にした。240 以上は画面の部品の色
const COLORS: [u32; 240] = [
    0xFFFFFF, 0xFFEFCE, 0xFFFFC2, 0xFFFFD0, 0xE0FFBF, 0xE0FFDF, 0xE0FFFF, 0xC2EFFF,
    0xE0F1FF, 0xE0E0FF, 0xE8E0FF, 0xF1E0FF, 0xFFE0FF, 0xFFE0F5, 0xFFE0E6, 0xFFFFFF,
    0xFFE1DC, 0xFFE1B0, 0xFFFF80, 0xF1F1B4, 0xC2FF91, 0xC1FFD5, 0xC1FFFF, 0xA1E2FF,
    0xC0E1FF, 0xBFBFFF, 0xD2BFFF, 0xE1BFFF, 0xFFC1FD, 0xFFC0E4, 0xFFC0CE, 0xF7F7F7,
    0xFFC0B6, 0xFFC281, 0xFFFF35, 0xF1F180, 0x80FF80, 0x82FFCA, 0x80FFFF, 0x82E0FF,
    0x82C0FF, 0x9F9FFF, 0xC29FFF, 0xE29FFF, 0xFF9FFF, 0xFF9FCF, 0xFF9FA9, 0xEFEFEF,
    0xFF9F9F, 0xFF9F71, 0xFFFF00, 0xE0E074, 0x41FF32, 0x42FFC7, 0x42FFFF, 0x00BFFF,
    0x5291EF, 0x8080FF, 0xC082FF, 0xE081FF, 0xFF7FFF, 0xFF82C2, 0xFF82A0, 0xE1E1E1,
    0xFF8080, 0xFF8141, 0xFFE118, 0xE1E140, 0x00FF00, 0x00FFB2, 0x00FFFF, 0x00A1E0,
    0x2181FF, 0x6181FF, 0xA160FF, 0xC062FF, 0xFF5FFF, 0xFF60AF, 0xFF6088, 0xD2D2D2,
    0xFF4040, 0xFF421E, 0xFFBF18, 0xE1E100, 0x00E100, 0x00E1AD, 0x00E0E0, 0x0082BF,
    0x0080FF, 0x4181FF, 0x8242FF, 0xC140FF, 0xFF42F9, 0xFF40A0, 0xFF4070, 0xC0C0C0,
    0xFF1F35, 0xFF1F10, 0xFF8100, 0xBFBF00, 0x00C200, 0x00C196, 0x00C1C2, 0x4181C0,
    0x0062E1, 0x4141FF, 0x4200FF, 0xC200FF, 0xFF22FF, 0xF52B97, 0xFF2259, 0xB2B2B2,
    0xE01F25, 0xE12000, 0xE26200, 0xA1A100, 0x00A000, 0x009F82, 0x008080, 0x0060A0,
    0x0041C2, 0x0021BF, 0x4100C2, 0x8100FF, 0xFF00FF, 0xFF0080, 0xFF0041, 0xA2A2A2,
    0xC20000, 0xFF0000, 0xBF4100, 0x808000, 0x008000, 0x008250, 0x006062, 0x004080,
    0x001FE2, 0x4040C2, 0x4000A2, 0x6000A1, 0xE000E0, 0xDF007F, 0xC20041, 0x8F8F8F,
    0xA00000, 0xE10000, 0xA13F00, 0x626200, 0x006000, 0x00603C, 0x004041, 0x002F80,
    0x0000FF, 0x2020A0, 0x2200A1, 0x400080, 0xA1009F, 0xC0007F, 0x9F000F, 0x808080,
    0x600000, 0xC21212, 0x824200, 0x424200, 0x004200, 0x004023, 0x00323F, 0x002060,
    0x0000FF, 0x2222C0, 0x000080, 0x1F007F, 0x800080, 0x820040, 0x800000, 0x5F5F5F,
    0x400000, 0xA11F12, 0x604200, 0x212100, 0x002100, 0x00201F, 0x002041, 0x00204F,
    0x0000E0, 0x0000A1, 0x000061, 0x1F0062, 0x40005F, 0x620042, 0x620012, 0x4F4F4F,
    0x200000, 0x622100, 0x412000, 0x101000, 0x001000, 0x00120C, 0x00121F, 0x001040,
    0x0000C2, 0x0000AF, 0x00004F, 0x000040, 0x200042, 0x400040, 0x410012, 0x404040,
    0xD0B1A1, 0xE0A175, 0xD2B06A, 0xC0C27C, 0x82C168, 0x81C097, 0x7FC2BC, 0x71B2CF,
    0xB1B1D2, 0x9F9FE0, 0xC0A1E0, 0xE29FDE, 0xEF91EB, 0xE29FC8, 0xF18FBC, 0x2F2F2F,
    0x7F604F, 0xA16252, 0x806210, 0x82823F, 0x3F621F, 0x3C613E, 0x37605E, 0x104160,
    0x424282, 0x6260A1, 0x624181, 0x603181, 0x602162, 0x622152, 0x813F62, 0x000000,
];
fn style_of(s: &[u8]) -> Style {   // 0x0fd2 の 33 バイトから
    let size = u16_at(s, 8);
    let h = s[18] & 7;
    Style {
        fill: if s[26] == 255 || s[26] == 2 { u16_at(s, 24) as u16 } else { 0xFFFF },
        color: u16_at(s, 10) as u16,
        size: if size == 0xFFFF { 0 } else { ((size * 3 + 40) / 80).min(400) as u16 },
        bold: s[14] & 1 != 0, under: s[14] & 4 != 0,
        h: if matches!(h, 1..=3 | 6) { h } else { 0 }, v: s[19] & 3, wrap: s[19] & 0x80 == 0,
    }
}
/// 書体 (名前の位置と長さ、大きさ pt × 256、太字、斜体)
struct Face { name: (usize, usize), size: usize, bold: bool, italic: bool, color: u8 }   // color: 【追加 0.12931】字の色の番号
#[derive(Default)]
struct Sheet { name: Option<(usize, usize)>, cols: Vec<(usize, usize)>, hidden: Vec<usize>, defw: usize, heights: Vec<(usize, usize)>, wide: Vec<(usize, usize)>, defh: u32, shapes: Vec<Shape>, lines: Vec<[f64; 4]> }   // lines: .123 の直線の両端 (pt、A1 の左上から)。defh: 指定の無い行の高さ (pt × 256、0 は指定なし)。wide: 【追加 0.12931】.123 の列の幅 (列、pt × 256)   // heights: (行、高さ × 32 pt)
/// 図形 1 つ (.wk4・.wt4)。at は [行 1, 列 1, x 1, y 1, 行 2, 列 2, x 2, y 2] (x は 1/100 文字、y は pt)。kind は形の番号、text はボタン・文字の箱の字 (元のバイト列の位置と長さ)
struct Shape { at: [usize; 8], kind: u8, ink: u8, style: u8, width: u8, face: u8, back: u8, pattern: u8, text: Option<(usize, usize)>, ends: i32, pts: Option<(usize, usize)>, pic: Option<[usize; 4]> }   // pts: 折れ線の点の位置と数。pic: 図の絵の位置と長さ、図の幅と高さ (pt)
const SHAPES: usize = 4000;      // 図形の数の上限
/// 行の表示形式の 1 区切り (列の始まり・終わり・形式・揃え・セルの書式の番号)
type Span = (usize, usize, u8, u8, Option<usize>);

/// 【追加 0.13311】.wk4 のグラフ。定義 (0x11)・文字 (0x12)・データの範囲 (0x0A の名前 [0x19][番号]G[末尾]) の記録を集める
#[derive(Default)]
struct Charts { fixed: HashMap<u8, [[f64; 2]; 2]>, defs: Vec<(u8, (usize, usize), u8, [u8; 6], [u8; 6])>, texts: HashMap<(u8, u8), (usize, usize)>, ranges: HashMap<(u8, u8), [(usize, usize, usize); 2]> }   // 定義: (番号, 名前, 種類, 系列の縦軸, 系列の描き方 (0.13601))。範囲: (行, シート, 列) の始点と終点
const CHARTS: usize = 256;       // グラフの数の上限
const POINTS: usize = 4000;      // 系列 1 つの値の数の上限
impl Charts {
    fn record(&mut self, b: &[u8], id: usize, p: usize, len: usize) {   // グラフに要る記録 (定義・文字・データの範囲) を控える (p: 中身の位置、len: 長さ)
        let at = |o: usize| b[p + o];
        match id {
            0x11 if len >= 66 && self.defs.len() < CHARTS => {
                let name = b[p + 1..p + 17].iter().position(|&c| c == 0).unwrap_or(16);
                let draw = if len >= 72 { [at(66), at(67), at(68), at(69), at(70), at(71)] } else { [0; 6] };
                self.defs.push((at(0), (p + 1, name), at(44), [at(60), at(61), at(62), at(63), at(64), at(65)], draw));
                if len >= 178 {   // 【追加 0.13321】縦軸・第 2 軸の目盛りの手指定 (45〜47 が 0xFF。最小は 118〜、最大は 148〜 の 80 ビット実数)
                    let f = |i: usize, o: usize| if at(45 + i) == 0xFF { f80_at(b, p + o + i * 10).filter(|v| v.is_finite()).unwrap_or(f64::NAN) } else { f64::NAN };
                    self.fixed.insert(at(0), [[f(1, 118), f(1, 148)], [f(2, 118), f(2, 148)]]);
                }
            }
            0x12 if len >= 3 && self.texts.len() < CHARTS * 16 => {
                let n = b[p + 2..p + len].iter().position(|&c| c == 0).unwrap_or(len - 2);
                self.texts.insert((at(0), at(1)), (p + 2, n));
            }
            0x0A if len >= 26 && u16_at(b, p) == 0 && at(2) == 0x19 && at(4) == b'G' && self.ranges.len() < CHARTS * 16 => {
                let end = |o: usize| (u16_at(b, p + o), at(o + 2) as usize, at(o + 3) as usize);
                // 【追加 0.13601】凡例のセル (末尾 0x46〜0x4B) は 1 字で終わる名前だけ (0x47 で始まる 2 字の名前は系列 7 以降で、別のもの)
                if (0x46..=0x4B).contains(&at(5)) && at(6) != 0 { return; }
                self.ranges.insert((at(3), at(5)), [end(18), end(22)]);
            }
            _ => {}
        }
    }
    // 範囲のセルを、行の順にたどった (シート, 行, 列)
    fn cells(&self, no: u8, suffix: u8) -> Vec<(usize, usize, usize)> {
        let Some(&[a, z]) = self.ranges.get(&(no, suffix)) else { return Vec::new() };
        let mut v = Vec::new();
        for s in a.1..=z.1.max(a.1) { for r in a.0..=z.0.max(a.0) { for c in a.2..=z.2.max(a.2) {
            if v.len() >= POINTS { return v; }
            v.push((s, r, c));
        } } }
        v
    }
}
struct Book { charts: Charts, cells: Vec<Cell>, map: HashMap<(usize, usize, usize), usize>, sheets: Vec<Sheet>, cap: usize, cut: bool, looks: Vec<Look>, seen: HashMap<Look, usize>, faces: HashMap<u8, Face>, shapes_at: Option<usize> }   // 読んだブック (セル・シート・上限・見え方と書体の表)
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
        if !self.map.contains_key(&key) { if l.line == [0; 4] && painted(l.st.fill).is_none() && !l.across { return; } if self.cells.len() >= self.cap { return; }   /* 書式だけのセルは、上限に当たっても「一部しか表示していません」にしない */ self.put(key.0, key.1, key.2, 0xFF, 0, Val::Blank); }
        if let Some(&i) = self.map.get(&key) { let n = self.look(l); self.cells[i].look = n; }
    }
}
fn painted(c: u16) -> Option<u32> { COLORS.get(c as usize).copied() }   // 塗る色 (240 以上と指定なしは塗らない)
/// 図形の面の色: 模様 0 は塗らない、2 は位置 9 の色、27 は 2 色の市松 (平均の色で塗る)、ほかは位置 8 の色
fn fill_of(sh: &Shape) -> Option<u32> {
    let (a, b) = (painted(sh.face as u16), painted(sh.back as u16));
    match sh.pattern {
        0 => None,
        2 => b,
        27 => match (a, b) { (Some(a), Some(b)) => Some((a & 0xFEFEFE).wrapping_add(b & 0xFEFEFE) >> 1), _ => a.or(b) },
        _ => a,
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
    let mut widths: [Option<usize>; 256] = [None; 256];   // 【追加 0.14101】列ごとの最後の幅 (罫線のたびに一覧を探し直さない)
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
            0x08 if len >= 3 && u16_at(b, p) < 256 => { let c = (u16_at(b, p), b[p + 2] as usize); widths[c.0] = Some(c.1); bk.sheet(0).cols.push(c); }
            0x64 if len == 32 => for c in 0..256 { if b[p + c / 8] >> (c % 8) & 1 == 1 { bk.sheet(0).hidden.push(c); } },
            0x0d if ok && len >= 7 => bk.put(0, row, col, fmt, 0, Val::Num(u16_at(b, p + 5) as u16 as i16 as f64)),
            0x0e | 0x10 if ok && len >= 13 => if let Some(v) = f64_at(b, p + 5) { bk.put(0, row, col, fmt, 0, num(v)) },
            0x0f => if ok { let (a, v) = label(b, p + 5, end); bk.put(0, row, col, fmt, a, v) },
            0x14 if len == 11 => {
                let (c1, r1, c2, r2) = (col_at(b, p), u16_at(b, p + 2), col_at(b, p + 4), u16_at(b, p + 6));
                let (across, frame, down) = (b[p + 9] >> 4, b[p + 9] & 15, b[p + 10] & 15);
                let n = (c2 + 1).saturating_sub(c1) * (r2 + 1).saturating_sub(r1);
                if n == 0 {} else if n > room { bk.cut = true; } else {   // 【変更 0.14101】空の範囲は行を回らない
                    room -= n;
                    for r in r1..=r2 { for c in c1..=c2 {
                        let l = lines.entry((r, c)).or_default();
                        // 【変更 0.12641】線種の番号: 1 細線、2 点線、3・4 長い破線、5・6 鎖線 (破線で引く)、7・8 太線、15 消す、ほかは細線 (番号を並べた試験用のシートを別の閲覧ソフトで表示して確かめた)。
                        // 3・4 の長い破線はセルごとに始まるので、縦線と幅 2 字以下の列の横線は実線に見える。そのとおりに引く (0.12631 までは 3〜6 も細線)
                        let narrow = widths.get(c).copied().flatten().unwrap_or_else(|| bk.sheets.first().map_or(9, |s| s.defw)) < 3;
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
    // 【追加 0.12931】+5 が模様 (1 と 3 は +4 の色でベタ、6 と 7 は +3 の色。ほかは塗らない)
    let fill = match s[5] { 1 | 3 => s[4] as u16, 6 | 7 => s[3] as u16, _ => 0xFFFF };
    // 白の塗りは出さない (目盛線が消えるため)。出すと分かったら NO_FILL を空にする
    const NO_FILL: [u16; 2] = [0, 15];
    let st = Style { fill: if NO_FILL.contains(&fill) { 0xFFFF } else { fill }, ..NO_STYLE };
    Look { line: [b3 >> 8 & 15, b3 >> 4 & 15, b3 & 15, b2 >> 10 & 15].map(|v| v as u8), font: if s[1] == 0 { 0xFF } else { s[1] }, under: s[2] & 0x60 != 0, st, across: s[7] & 8 != 0, ..PLAIN }
}

/// 97 以降の範囲の表示形式 (シート・列・行の始まりと終わり、形式)
type Range = ([(i64, i64); 3], u8);

// ---- 【追加 0.12931】.123 (版 0x1003〜) の範囲の木。区画 (0x0804) ごとに シート → 列 → 行 の段があり、
// 段の中は 0x0800 (個数) と項目の組。0x0802 で番号を付けた段は 0x0803 でもう一度使える ----
#[derive(Clone, Copy, PartialEq, Eq)]
enum Sect { Default, ColW, RowH, Cells, Lines, Other }
enum Item<'a> { Leaf(&'a [u8]), Sub(Rc<Node<'a>>) }
const NEST: u32 = 64;   // 【追加】使い回しで入れ子を深くできるので、段の高さの上限 (捨てるときの再帰でスタックがあふれないように。普通は 3 段まで)
type Node<'a> = Vec<((i64, i64), Item<'a>)>;   // ((始め, 終わりの次), 項目)
struct Frame<'a> { span: (i64, i64), items: Node<'a>, def: Option<u16>, height: u32 }
/// 区画の項目 1 つ: シート・列・行の範囲 (終わりを含む) と中身
struct Entry<'a> { sect: Sect, at: [(i64, i64); 3], data: &'a [u8] }
const FULL: [i64; 3] = [255, 255, 8191];   // シート・列・行の終わり
fn expand<'a>(sect: Sect, node: &Node<'a>, depth: usize, at: &mut [(i64, i64); 3], out: &mut Vec<Entry<'a>>, room: &mut usize) {   // 範囲の木をたどって項目を out に並べる (room はたどる数の残り)
    // 段の意味: Default はシート、ColW はシート → 列、RowH はシート → 行、Cells・Lines はシート → 列 → 行
    let (dim, depths) = match sect { Sect::Default => (depth, 1), Sect::ColW => (depth, 2), Sect::RowH => (if depth == 0 { 0 } else { 2 }, 2), _ => (depth, 3) };
    for (span, item) in node {
        if *room == 0 { return; }
        *room -= 1;
        if span.1 <= span.0 { continue; }
        let saved = at[dim];
        at[dim] = (span.0, span.1 - 1);
        match item {
            Item::Leaf(data) => if out.len() < RANGES {
                let mut r = *at;
                for d in depth + 1..depths { let k = if sect == Sect::RowH { 2 } else { d }; r[k] = (0, FULL[k]); }
                out.push(Entry { sect, at: r, data });
            },
            Item::Sub(n) => if depth + 1 < depths { expand(sect, n, depth + 1, at, out, room); },
        }
        at[dim] = saved;
    }
}

/// .123 の範囲の項目をセル・列の幅・行の高さに付ける
fn apply_entries(bk: &mut Book, entries: &[Entry], styles: &HashMap<u8, Style>) {
    if entries.is_empty() { return; }
    // シートごとの使っている広さ: 値のあるセルと、端まで届かない範囲
    let mut used: HashMap<usize, (i64, i64)> = HashMap::new();   // (最後の行, 最後の列)
    for c in &bk.cells { let u = used.entry(c.sheet).or_default(); u.0 = u.0.max(c.row as i64); u.1 = u.1.max(c.col as i64); }
    for e in entries {
        if !matches!(e.sect, Sect::Cells | Sect::Lines) || e.at[0].1 >= FULL[0] && e.at[0].0 == 0 { continue; }
        if e.sect == Sect::Cells && !(e.data.len() == 2 && styles.get(&e.data[0]).is_some_and(|s| painted(s.fill).is_some())) { continue; }
        for sh in e.at[0].0.max(0)..=e.at[0].1.min(255) {
            let u = used.entry(sh as usize).or_default();
            // 罫線は「上」と「左」の線なので、値のあるセルの 1 つ外の線は広げない
            let less = (e.sect == Sect::Lines) as i64;
            if e.at[2].1 < FULL[2] - 1 { u.0 = u.0.max(e.at[2].1 - less); }
            if e.at[1].1 < FULL[1] - 1 { u.1 = u.1.max(e.at[1].1 - less); }
        }
    }
    let mut room = RULED;
    // 列の幅・行の高さ
    for e in entries.iter().filter(|e| matches!(e.sect, Sect::ColW | Sect::RowH) && e.data.len() == 12 && e.data[2] & 1 != 0) {
        let v = u16_at(e.data, 4);
        if v == 0 { continue; }
        for sh in e.at[0].0.max(0)..=e.at[0].1.min(255) {
            if !used.contains_key(&(sh as usize)) { continue; }
            let u = used[&(sh as usize)];
            let (d, last) = if e.sect == Sect::ColW { (1, u.1) } else { (2, u.0) };
            for k in e.at[d].0.max(0)..=e.at[d].1.min(last) {
                if room == 0 { bk.cut = true; return; }
                room -= 1;
                let s = bk.sheet(sh as usize);
                if d == 1 { s.wide.push((k as usize, v)); } else { s.heights.push((k as usize, v / 8)); }
            }
        }
    }
    // 指定の無い行の高さ (シートの既定の +10。pt × 256)
    for e in entries.iter().filter(|e| e.sect == Sect::Default && e.data.len() == 30) {
        let h = u32_at(e.data, 10);
        if !(256..=409 * 256).contains(&h) { continue; }
        for sh in e.at[0].0.max(0)..=e.at[0].1.min(255) { if used.contains_key(&(sh as usize)) { bk.sheet(sh as usize).defh = h; } }
    }
    // セルの書式: シートの既定、次にセルの書式の番号 (あれば既定を丸ごと置き換える)
    let mut base: HashMap<usize, Style> = HashMap::new();
    for e in entries.iter().filter(|e| e.sect == Sect::Default && e.data.len() == 30 && e.data[5] == 0x50) {
        if let Some(&s) = styles.get(&e.data[4]) { for sh in e.at[0].0.max(0)..=e.at[0].1.min(255) { base.insert(sh as usize, s); } }
    }
    let mut chosen: HashMap<(usize, usize, usize), Style> = HashMap::new();
    let mut lines: HashMap<(usize, usize, usize), ([u8; 4], [u8; 4])> = HashMap::new();   // (線の種類、色)。左・右・上・下
    for e in entries.iter().filter(|e| e.sect == Sect::Cells && e.data.len() == 2 || e.sect == Sect::Lines && e.data.len() == 8) {
        for sh in e.at[0].0.max(0)..=e.at[0].1.min(255) {
            let Some(&u) = used.get(&(sh as usize)) else { continue; };
            let over = (e.sect == Sect::Lines) as i64;   // 端の線は 1 つ外の番号にある
            if e.at[1].0.max(0) > e.at[1].1.min((u.1 + over).min(256)) { continue; }   // 【追加 0.14101】列が空なら行も回らない
            for r in e.at[2].0.max(0)..=e.at[2].1.min(u.0 + over) {
                for c in e.at[1].0.max(0)..=e.at[1].1.min((u.1 + over).min(256)) {
                    if room == 0 { bk.cut = true; return; }
                    room -= 1;
                    let (sh, r, c) = (sh as usize, r as usize, c as usize);
                    if e.sect == Sect::Cells {
                        if c <= 255 && let Some(&s) = styles.get(&e.data[0]) { chosen.insert((sh, r, c), s); }
                        continue;
                    }
                    let d = e.data;
                    // 上の線と左の線。端の外の番号の線は、内側のセルの下・右に引く
                    for (color, kind, side, other) in [(d[0], d[1] & 15, 2, 3), (d[2], d[3] & 15, 0, 1)] {
                        if kind == 0 || kind == 15 { continue; }
                        let kind = if kind == 5 { 6 } else { kind };   // .123 の 5 は破線 (後の段の 5 は点線なので、破線の番号にする。.wk4 の 0x0FE6 の 5 は点線のまま)
                        let (mut key, mut at) = ((sh, r, c), side);
                        if side == 2 && r as i64 > u.0 { if r == 0 { continue; } key.1 = r - 1; at = other; }
                        if side == 0 && c as i64 > u.1 { if c == 0 { continue; } key.2 = c - 1; at = other; }
                        if side == 2 && c as i64 > u.1 || side == 0 && r as i64 > u.0 || key.2 > 255 { continue; }
                        let l = lines.entry(key).or_insert(([0; 4], [239; 4]));
                        l.0[at] = kind; l.1[at] = color;
                    }
                }
            }
        }
    }
    // 表示形式 (長さ 4) の 2 バイト目の飾り: ビット 0 負の値を赤、ビット 1 負の値をかっこ、ビット 4 右の空のセルにまたがって寄せる。後の項目が勝つ
    let mut deco: HashMap<(usize, usize, usize), u8> = HashMap::new();
    let formats = || entries.iter().filter(|e| e.sect == Sect::Cells && e.data.len() == 4);
    if formats().any(|e| e.data[1] & 0x13 != 0) {
        for e in formats() {
            for sh in e.at[0].0.max(0)..=e.at[0].1.min(255) {
                let Some(&u) = used.get(&(sh as usize)) else { continue; };
                if e.at[1].0.max(0) > e.at[1].1.min(u.1.min(255)) { continue; }
                for r in e.at[2].0.max(0)..=e.at[2].1.min(u.0) {
                    for c in e.at[1].0.max(0)..=e.at[1].1.min(u.1.min(255)) {
                        if room == 0 { bk.cut = true; return; }
                        room -= 1;
                        deco.insert((sh as usize, r as usize, c as usize), e.data[1] & 0x13);
                    }
                }
            }
        }
        deco.retain(|_, d| *d != 0);
    }
    let mut keys: Vec<(usize, usize, usize)> = bk.cells.iter().map(|c| (c.sheet, c.row, c.col)).chain(chosen.keys().copied()).chain(lines.keys().copied()).chain(deco.keys().copied()).collect();
    keys.sort_unstable();
    keys.dedup();
    for k in keys {
        let st = chosen.get(&k).or_else(|| base.get(&k.0)).copied();
        let line = lines.get(&k);
        let d = deco.get(&k);
        if st.is_none() && line.is_none() && d.is_none() { continue; }
        let old = bk.map.get(&k).map_or(PLAIN, |&i| bk.looks[bk.cells[i].look]);
        let mut l = old;
        if let Some(s) = st { l.st = s; }
        if let Some(&(kind, ink)) = line { l.line = kind; l.ink = ink; }
        if let Some(&d) = d { l.across = d & 0x10 != 0; l.neg = d & 3; }
        bk.dress(k, l);
    }
}

/// リリース 3 以降 (WK3・WK4・123)。0 = 読めた、2 = 合言葉つき
fn read_r3(b: &[u8], bk: &mut Book) -> i32 {
    let mut i = 0;
    let mut ended = false;   // 【追加 0.12931】終わりの印 (0x01) を読んだ
    let mut rows: HashMap<(usize, usize), Vec<Span>> = HashMap::new();   // (シート, 行) → 表示形式
    let mut same: HashMap<(usize, usize), (usize, usize)> = HashMap::new();   // 前の行と同じ形式の行
    let mut stack: Vec<Frame> = Vec::new();   // 97 以降の入れ子の範囲の段
    let (mut sect, mut base) = (Sect::Cells, 1usize);   // いまの区画と、その区画の外側の段の数
    let mut defs: HashMap<u16, (Rc<Node>, u32)> = HashMap::new();
    let mut pending: Option<u16> = None;
    let mut entries: Vec<Entry> = Vec::new();
    let mut styles2: HashMap<u8, Style> = HashMap::new();   // 【追加 0.12931】.123 のセルの書式の番号 → 書式
    let mut walk_room = VISITS;
    // .123 の図形の直線: まとまり (0x0381) はシートの順 (推測)。0x0387・0x0388 の倍率とずらす量を、続く 0x010D の両端に掛ける
    let (mut groups, mut shape, mut drawn) = (0usize, None::<[f64; 6]>, Vec::new());
    let mut ranges: Vec<Range> = Vec::new();
    let mut styles: HashMap<usize, Look> = HashMap::new();   // セルの書式の番号 → 書式
    let mut centered: HashSet<usize> = HashSet::new();   // 【追加 0.12811】横の位置が中央の書式の番号 (+6 のビット 2〜4 が 3)
    while i + 4 <= b.len() {
        let (id, len) = (u16_at(b, i), u16_at(b, i + 2));
        let (p, end) = (i + 4, i + 4 + len);
        if end > b.len() { if !ended { bk.cut = true; } break; }   // 【変更 0.12931】.123 は終わりの印の後ろに別のデータが続く
        if id == 0x01 && len == 0 { ended = true; }
        let (row, sheet, col) = (u16_at(b, p), b.get(p + 2).copied().unwrap_or(0) as usize, b.get(p + 3).copied().unwrap_or(0) as usize);
        let d = p + 4;
        if u16_at(b, 4) == 0x1002 && !ended { bk.charts.record(b, id, p, len); }   // 【追加 0.13311】グラフは .wk4 だけ
        match id {
            0x0381 if len == 6 && u16_at(b, 4) >= 0x1003 => { groups += 1; shape = None; }
            // 直線 (0x0388) と折れ線 (0x0387)。折れ線も見つかった物は両端だけの 2 点の線
            0x0387 | 0x0388 if len >= 16 && groups > 0 => {
                let n = u16_at(b, p + 14);
                shape = (len >= 60 + n).then(|| {
                    let f = |o: usize| f64_at(b, p + 16 + n + o).unwrap_or(f64::NAN);
                    let i = |o: usize| u32_at(b, p + 44 + n + o) as i32 as f64;
                    [f(0), f(8), i(0), i(4), i(8), i(12)]   // 横と縦の倍率、x、y、dx、dy
                });
            }
            0x010D if len == 16 => if let Some([sx, sy, x, y, dx, dy]) = shape.take() && drawn.len() < SHAPES {
                let v = |o: usize| u32_at(b, p + o) as i32 as f64;
                let at = |px: f64, o: f64, d: f64, s: f64| (o + d + s * (px - o)) / 256.0;
                let l = [at(v(0), x, dx, sx), at(v(4), y, dy, sy), at(v(8), x, dx, sx), at(v(12), y, dy, sy)];
                if l.iter().all(|v| v.is_finite() && (-1.0..=1e6).contains(v)) { drawn.push((groups - 1, l)); }
            },
            0x01 if len == 0 && u16_at(b, 4) < 0x1003 => break,   // 終わり。リリース 4・5 は後ろに書式の別の流れが続く (97 以降は後ろの流れに範囲の表示形式がある)
            0x1b if len >= 12 && u16_at(b, p) == 0x0fe6 => {
                let add = u16_at(b, p + 10) * 256;
                for s in b[p + 12..end].as_chunks::<15>().0 { if styles.len() < RANGES { let id = add + s[0] as usize; styles.insert(id, look_of(s)); if s[6] >> 2 & 7 == 3 { centered.insert(id); } } }
            }
            0x1b if len >= 22 && u16_at(b, p) == 0x0ff0 => {
                let n = b[p + 21..end].iter().position(|&c| c == 0).unwrap_or(len - 21);
                bk.faces.insert(b[p + 2], Face { color: b[p + 20], name: (p + 21, n), size: u16_at(b, p + 3), bold: b[p + 2] & 8 != 0, italic: b[p + 2] & 16 != 0 });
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
            0x17 | 0x19 if len >= 14 => if let Some(v) = f80_at(b, d) {
                // 【追加 0.12931】指数が全部 1 の値は数でない: 仮数の上の 1 バイトが D0 は NA、E0 は文字の結果 (後ろの 0x1a が中身)、ほかは ERR
                let top = if u16_at(b, d + 8) & 0x7FFF == 0x7FFF { b[d + 7] } else { 0 };
                match top { 0xD0 => bk.put(sheet, row, col, 0xFF, 0, Val::Na), 0xE0 => {} _ => bk.put(sheet, row, col, 0xFF, 0, num(v)) }
            },
            0x14 if len == 4 => bk.put(sheet, row, col, 0xFF, 0, Val::Err),   // 【追加 0.12931】ERR のセル
            0x15 if len == 4 => bk.put(sheet, row, col, 0xFF, 0, Val::Na),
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
            0x1b if len >= 35 && u16_at(b, p) == 0x0fd2 => { styles2.insert(b[p + 2], style_of(&b[p + 2..p + 35])); }
            0x0804 if len >= 4 => {
                base = stack.len();
                sect = match b[p + 2] {
                    1 => Sect::Default,
                    2 if len >= 6 => if b[p + 5] == 0x20 { Sect::RowH } else { Sect::ColW },
                    3 if len >= 5 => if b[p + 4] == 1 { Sect::Lines } else { Sect::Cells },
                    _ => Sect::Other,
                };
            }
            0x0802 if len >= 2 => pending = Some(row as u16),
            0x0803 if len >= 2 => if let (Some(f), Some(n)) = (stack.last_mut(), defs.get(&(row as u16))) && f.items.len() < RANGES && n.1 < NEST { let span = f.span; f.height = f.height.max(n.1 + 1); f.items.push((span, Item::Sub(n.0.clone()))); },
            0x0106 => if stack.len() < LEVELS { stack.push(Frame { span: (0, 0), items: Vec::new(), def: pending.take(), height: 1 }); },
            0x0107 => if let Some(f) = stack.pop() {
                let node = Rc::new(f.items);
                let height = f.height;
                if let Some(id) = f.def { defs.insert(id, (node.clone(), height)); }
                if stack.len() == base { if sect != Sect::Other { expand(sect, &node, 0, &mut [(0, 0); 3], &mut entries, &mut walk_room); } }
                else if stack.len() > base && let Some(up) = stack.last_mut() && up.items.len() < RANGES && height < NEST { let span = up.span; up.height = up.height.max(height + 1); up.items.push((span, Item::Sub(node))); }
            },
            0x0800 if len == 2 || len == 4 => if let Some(f) = stack.last_mut() {
                let n = if len == 4 { u32_at(b, p) as i32 as i64 } else { row as i64 };
                f.span = (f.span.1, (f.span.1 + n).clamp(0, 1 << 20));
            },
            0x0801 => if let Some(f) = stack.last_mut() && f.items.len() < RANGES { let span = f.span; f.items.push((span, Item::Leaf(&b[p..end]))); },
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
    apply_entries(bk, &entries, &styles2);   // 値の無いセルもできるので、表示形式より先に
    // 【追加 0.12931】範囲の項目のうち表示形式 (長さ 4) は、下の ranges にまとめて付ける
    for e in entries.iter().filter(|e| e.sect == Sect::Cells && e.data.len() == 4) {
        let d = e.data;
        let f = if d[3] & 0x80 != 0 && d[0] >> 4 & 7 == 0 { match d[2] { 0x7a.. => 0x7b, 0x63.. => 0x79, _ => 0x20 | d[0] & 15 } } else { d[0] & 0x7F };
        if f != 0x7F && ranges.len() < RANGES { ranges.push((e.at, f)); }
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
    for (sh, l) in drawn { if let Some(s) = bk.sheets.get_mut(sh) { s.lines.push(l); } }
    if ended && u16_at(b, 4) == 0x1002 { bk.shapes_at = Some(i + 4 + u16_at(b, i + 2)); }
    0
}

/// 直線の両端と矢印。位置 45 の旗 (ビット 0 始点、1 終点の矢印)、47 から x0, y0, x1, y1 (値の小さいほう・大きいほうが四角の端)。
/// 結果: 矢印の旗 | 始点が右 4 | 始点が下 8 | 終点が右 16 | 終点が下 32。2 点が同じなら -1
fn line_ends(b: &[u8], p: usize) -> i32 {
    let w = |o: usize| u16_at(b, p + o);
    let (x0, y0, x1, y1) = (w(47), w(49), w(51), w(53));
    if x0 == x1 && y0 == y1 { return -1; }
    (w(45) & 3) as i32 | ((x0 > x1) as i32) << 2 | ((y0 > y1) as i32) << 3 | ((x1 > x0) as i32) << 4 | ((y1 > y0) as i32) << 5
}

/// .wk4 の入れ物 (Bento): 末尾 24 バイトが見出し (印 8 バイト、8 バイト、目次の位置と長さ)。値は何か所かに分かれることがある。
/// at を含む値が分かれていれば、at からの残りと続きの断片をつないで返す。分かれていない・目次が無い・壊れているときは None
fn bento_joined(b: &[u8], at: usize) -> Option<Vec<u8>> {
    let head = b.len().checked_sub(24)?;
    if b[head..head + 8] != [0xA4, 0x43, 0x4D, 0xA5, 0x48, 0x64, 0x72, 0xD7] { return None; }
    let (from, len) = (u32_at(b, head + 16) as usize, u32_at(b, head + 20) as usize);
    let toc = b.get(from..from.checked_add(len)?)?;
    // 値 (物, 性質) ごとの断片 (位置, 長さ) を目次の順に集める
    let (mut i, mut object, mut property) = (0, 0, 0);
    let mut values: HashMap<(u32, u32), Vec<(usize, usize)>> = HashMap::new();
    while i < toc.len() {
        let code = toc[i];
        i += 1;
        let size = match code { 1 => 12, 2 | 5 | 6 => 8, 3 | 4 | 0x0A..=0x0D => 4, 0x18 => 0, _ => break };
        if i + size > toc.len() { break; }
        match code {
            1 => { object = u32_at(toc, i); property = u32_at(toc, i + 4); }
            2 => property = u32_at(toc, i),
            5 | 6 => {
                let (p, n) = (u32_at(toc, i) as usize, u32_at(toc, i + 4) as usize);
                if p.checked_add(n).is_some_and(|e| e <= b.len()) { values.entry((object, property)).or_default().push((p, n)); }
            }
            _ => {}
        }
        i += size;
    }
    let parts = values.values().filter(|v| v.len() > 1).find(|v| v[0].0 <= at && at < v[0].0 + v[0].1)?;
    let mut out = b[at..parts[0].0 + parts[0].1].to_vec();
    for &(p, n) in &parts[1..] {
        if out.len() + n > b.len() { break; }   // 同じ所を何度も指す目次で大きくしない
        out.extend_from_slice(&b[p..p + n]);
    }
    Some(out)
}

/// 地図の物 (OLE 1.0 の埋め込み。MS-OLEDS 2.2) の後ろに付く表示用の絵 (METAFILEPICT の中の WMF) の位置と長さを、ファイルの順に返す
fn map_pictures(b: &[u8]) -> Vec<(usize, usize)> {
    let u = |i: usize| b.get(i..i + 4).map(|v| u32::from_le_bytes(v.try_into().unwrap()) as usize);
    let text = |i: usize| u(i).and_then(|n| (i + 4).checked_add(n));   // [長さ u32][文字]。次の位置を返す
    let one = |i: usize| -> Option<(usize, usize)> {
        // i は物の名前の始まり。名前、項目の名前、本体 (どれも長さ付き) の後ろが絵
        let p = text(text(text(i)?)?)?;
        if u(p + 4)? != 5 || b.get(p + 8..p + 25)? != b"\x0D\0\0\0METAFILEPICT\0" { return None; }
        let (at, size) = (p + 37, u(p + 33)?);   // 幅、高さ、大きさ。中身の先頭 8 バイトは WMF の外
        (size > 8 && at.checked_add(size)? <= b.len()).then_some((at + 8, size - 8))
    };
    const CLASS: &[u8] = b"\x02\0\0\0\x0F\0\0\0TvMap.Document\0";
    b.windows(CLASS.len()).enumerate().filter(|(_, w)| *w == CLASS).filter_map(|(i, _)| one(i + CLASS.len())).take(SHAPES).collect()
}

/// .wk4・.wt4 の図形: 終わりの記録の後ろの、版 0x8007 の記録の流れ (0x00C9 シート、図形ごとに 0x00CA 形・0x00D1 文字・0x00CC 場所の順。場所は直前の形のもの)。崩れた所で止める
fn read_shapes(b: &[u8], mut i: usize, bk: &mut Book) {
    let (mut inside, mut sheet, mut count) = (false, 0usize, 0usize);
    let mut pending: Option<Shape> = None;   // 場所 (0x00CC) を待っている形
    let (mut pictures, mut maps) = (None::<Vec<(usize, usize)>>, 0);
    while i + 4 <= b.len() {
        let (id, len) = (u16_at(b, i), u16_at(b, i + 2));
        let (p, end) = (i + 4, i + 4 + len);
        if end > b.len() { break; }
        if id == 0 && len == 26 { inside = u16_at(b, p) == 0x8007; }
        else if inside {
            match id {
                0x01 => break,
                0xC9 if len >= 1 => { sheet = b[p] as usize; pending = None; }
                0xCA if len >= 43 => {
                    pending = Some(Shape { at: [0; 8], kind: b[p + 1], ink: b[p + 5], style: b[p + 6], width: b[p + 7], face: b[p + 8], back: b[p + 9], pattern: b[p + 10], text: None, ends: -1, pts: None, pic: None });
                    let s = pending.as_mut().unwrap();
                    if s.kind == 1 && len >= 55 { s.ends = line_ends(b, p); }
                    // 図 (形 17): 51 に MAP があるものは、埋め込みの地図の物の絵を順に置く
                    if s.kind == 17 && len >= 54 && b[p + 51..p + 54] == *b"MAP" {
                        if let Some(&(at, n)) = pictures.get_or_insert_with(|| map_pictures(b)).get(maps) { s.pic = Some([at, n, u16_at(b, p + 47), u16_at(b, p + 49)]); }
                        maps += 1;
                    }
                    // 折れ線 (形 2): 43 に点の数、45 に矢印の旗、47 から x, y
                    if s.kind == 2 && len >= 47 {
                        let n = u16_at(b, p + 43);
                        if (2..=2000).contains(&n) && 47 + 4 * n <= len { s.pts = Some((p + 47, n)); s.ends = (u16_at(b, p + 45) & 3) as i32; }
                    }
                }
                // グラフ (形 9) の名前: 直後の記録の先頭の NUL 終わりの文字。グラフの定義 (0x0011) の名前と同じ
                0xB7 if len >= 1 => if let Some(s) = pending.as_mut() && s.kind == 9 {
                    let t = &b[p..end];
                    s.text = Some((p, t.iter().position(|&c| c == 0).unwrap_or(t.len())));
                },
                0xCC if len >= 19 => if let Some(mut s) = pending.take() && count < SHAPES {
                    count += 1;
                    let w = |o: usize| u16_at(b, p + o);
                    s.at = [w(0), b[p + 2] as usize, w(3), w(5), w(7), b[p + 9] as usize, w(10), w(12)];
                    bk.sheet(sheet).shapes.push(s);
                },
                // 文字は [長さ u16 n][n-1 バイト][区切り] の並び。1 つ目が表面の文字 (ボタンの 2 つ目はマクロなので読まない)
                0xD1 if len >= 3 => if let Some(s) = pending.as_mut() {
                    let n = u16_at(b, p);
                    if n >= 1 && 2 + n <= len && s.text.is_none() {
                        let t = &b[p + 2..p + 1 + n];
                        s.text = Some((p + 2, t.iter().position(|&c| c == 0).unwrap_or(t.len())));
                    }
                },
                _ => {}
            }
        }
        i = end;
    }
}

/// .FM3 (.wk3 と同じ名前の書式のファイル)。fm は本体の後ろにつないだバイト列の中の .FM3 の始まり。形が崩れていれば何も付けない
struct Fm3 { faces: [Option<(usize, usize)>; 8], sizes: [u16; 8], rows: Vec<(usize, usize, usize, usize)> }   // rows: (シート, 行, 中身の位置, 長さ)
fn parse_fm3(b: &[u8], fm: usize) -> Option<Fm3> {   // .FM3 の書体・字の大きさ・行の書式を読む (形が崩れていれば None)
    if u16_at(b, fm) != 0 || u16_at(b, fm + 2) != 26 || u16_at(b, fm + 4) != 0x8007 { return None; }
    let mut out = Fm3 { faces: [None; 8], sizes: [0; 8], rows: Vec::new() };
    let (mut i, mut sheet) = (fm, 0usize);
    while i < b.len() {
        if i + 4 > b.len() { return None; }
        let (id, len) = (u16_at(b, i), u16_at(b, i + 2));
        let (p, end) = (i + 4, i + 4 + len);
        if end > b.len() { return None; }
        match id {
            0x01 => break,
            0xAE if len >= 2 && (b[p] as usize) < 8 => {
                let n = b[p + 1..end].iter().position(|&c| c == 0).unwrap_or(len - 1);
                out.faces[b[p] as usize] = Some((p + 1, n));
            }
            0xAF if len == 16 => for (k, s) in out.sizes.iter_mut().enumerate() { *s = u16_at(b, p + k * 2) as u16; },
            0xC3 if len >= 2 => sheet = u16_at(b, p),
            0xC5 => {
                if len < 4 || (len - 4) % 5 != 0 || b[p + 4..end].as_chunks::<5>().0.iter().map(|c| c[4] as usize + 1).sum::<usize>() > 256 { return None; }
                if sheet < 256 && out.rows.len() < RANGES { out.rows.push((sheet, u16_at(b, p), p, len)); }
            }
            _ => {}
        }
        i = end;
    }
    Some(out)
}

/// .FM3 の書体・大きさ・太字・斜体・下線・罫線・行の高さをセルに付ける (色は確かめていないので付けない)
fn apply_fm3(b: &[u8], fm: Fm3, bk: &mut Book) {
    // シートごとの使っている広さ (値のあるセル)。行の高さと、線の無い書式はここまで
    let mut used: HashMap<usize, usize> = HashMap::new();
    for c in &bk.cells { let u = used.entry(c.sheet).or_default(); *u = (*u).max(c.row); }
    let mut room = RULED;
    for &(sh, row, p, len) in &fm.rows {
        if sh >= bk.sheets.len() { continue; }
        let height = b[p + 2] as usize;
        if height > 0 && used.get(&sh).is_some_and(|&u| row <= u) { bk.sheets[sh].heights.push((row, height * 32)); }
        let mut col = 0usize;
        for item in b[p + 4..p + len].as_chunks::<5>().0 {
            let n = item[4] as usize + 1;
            let font = item[0] & 7;
            let key = font | (item[0] & 0x18);   // 書体の表の鍵。ビット 3 太字、ビット 4 斜体
            // 線: 左・右・上・下の 2 ビットずつ。0 なし、1 細線、2 幅 2 の線 (太線にする)、3 二重線
            let line = [0, 2, 4, 6].map(|s| [0u8, 1, 3, 2][(item[3] >> s & 3) as usize]);
            let under = item[0] & 0x20 != 0;
            let face = fm.faces[font as usize].map(|name| Face { name, size: fm.sizes[font as usize] as usize * 256, bold: item[0] & 8 != 0, italic: item[0] & 16 != 0, color: 255 });   // 色の欄の 0 は「指定なし」(255 は色を付けない)
            let has = face.is_some();
            if let Some(f) = face { bk.faces.insert(key, f); }
            let l = Look { line, font: if has { key } else { 0xFF }, under, ..PLAIN };
            if l != PLAIN {
                for c in col..(col + n).min(256) {
                    // 書体だけの書式は、今あるセルに付けるだけ。値の無いセルを作る分だけを数え、超えても「一部しか表示していません」にしない
                    if !bk.map.contains_key(&(sh, row, c)) {
                        if l.line == [0; 4] || room == 0 { continue; }
                        room -= 1;
                    }
                    bk.dress((sh, row, c), l);
                }
            }
            col += n;
        }
    }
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
            9 => if ja { "yy/mm/dd" } else { "mm/dd/yy" }, 10 => if ja { "mm.dd" } else { "mm/dd" }, 11 => if ja { "h:mm:ss" } else { "hh:mm:ss" }, 12 => if ja { "h:mm" } else { "hh:mm" }, _ => "General",   // 【変更 0.12641】日本語版の 11・12 は時の頭に 0 を付けない
        }.to_string(),
        _ => "General".to_string(),
    }
}

/// 負の値の飾り (neg: 1 赤、2 かっこ) を数の表示形式 (種類 0〜4) の 2 つ目の区切りにする
fn negative(code: String, f: u8, neg: u8) -> String {
    if neg == 0 || f >> 4 & 7 > 4 { return code; }
    let red = if neg & 1 != 0 { "[Red]" } else { "" };
    if neg & 2 != 0 { format!("{code};{red}({code})") } else { format!("{code};{red}-{code}") }
}

/// 先頭の記録の長さと版だけを見る。2 = Release 2 まで、3 = Release 3 から、0 = この形ではない
pub(crate) fn release(b: &[u8]) -> u8 {
    if b.len() < 8 || u16_at(b, 0) != 0 { return 0; }
    match (u16_at(b, 2), u16_at(b, 4)) { (2, 0x0404..=0x0407 | 0x0600..=0x0602) => 2, (26, 0x1000..=0x1005) => 3, _ => 0 }
}
/// 【追加 0.11946】Lotus 1-2-3 のファイルか (1 = はい)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn lotus_is(p: *const u8, n: usize) -> i32 { unsafe { (release(bytes(p, n)) != 0) as i32 }}

/// 【追加 0.13311】グラフ: { name, type: 定義の種類, title, subtitle, x, y, y2, categories: [文字], series: [{ name, values: [数か null], axis2 }] }。値の範囲が無いグラフは出さない
fn charts_json(b: &[u8], bk: &Book, ja: bool, j: &mut Json) {
    let find = |k: (usize, usize, usize)| bk.cells.binary_search_by_key(&k, |c| (c.sheet, c.row, c.col)).ok().map(|i| bk.cells[i].val);
    let word = |a: usize, l: usize| text(&b[a..a + l], ja);
    let label = |v: Option<Val>| match v { Some(Val::Text(a, l)) => word(a, l), Some(Val::Num(n)) => format!("{n}"), _ => String::new() };
    let ch = &bk.charts;
    let mut room = RULED;
    for &(no, name, kind, axis, draw) in &ch.defs {
        let series: Vec<(usize, Vec<(usize, usize, usize)>)> = (0..6).map(|i| (i, ch.cells(no, 0x39 + i as u8))).filter(|s| !s.1.is_empty()).collect();
        let cats = ch.cells(no, 0x3F);
        let size = cats.len() + series.iter().map(|s| s.1.len()).sum::<usize>();
        if series.is_empty() || size > room { continue; }
        room -= size;
        let title = |item: u8, suffix: u8| ch.texts.get(&(no, item)).map_or_else(|| ch.cells(no, suffix).first().map_or_else(String::new, |&k| label(find(k))), |&(a, l)| word(a, l));
        // 【変更 0.13601】軸の見出しは項目 9〜11 (無ければセル)。項目 6〜8 は単位の添え書きで、後ろに付ける (0.13591 までは 6〜8 を見出しにした)
        // 見出しのセル (0x4F〜0x51) は、文字のセル 1 つを指すときだけ使う (範囲や数は別のもの)
        let axis_title = |item: u8, unit: u8, suffix: u8| {
            let cell = || match ch.cells(no, suffix)[..] { [k] => match find(k) { Some(Val::Text(a, l)) => word(a, l), _ => String::new() }, _ => String::new() };
            let a = ch.texts.get(&(no, item)).map_or_else(cell, |&(a, l)| word(a, l));
            let u = ch.texts.get(&(no, unit)).map_or_else(String::new, |&(a, l)| word(a, l));
            if a.is_empty() { u } else if u.is_empty() { a } else { format!("{a} {u}") }
        };
        j.sep().raw("{").k("name").str(&word(name.0, name.1)).k("type").num(kind as f64).k("title").str(&title(12, 0x52)).k("subtitle").str(&title(13, 0x53))
            .k("x").str(&axis_title(9, 6, 0x4F)).k("y").str(&axis_title(10, 7, 0x50)).k("y2").str(&axis_title(11, 8, 0x51));
        for (key, v) in ["yMin", "yMax", "y2Min", "y2Max"].iter().zip(ch.fixed.get(&no).map_or([f64::NAN; 4], |f| [f[0][0], f[0][1], f[1][0], f[1][1]])) { if v.is_finite() { j.k(key).num(v); } }
        j.k("categories").raw("[");
        for &k in &cats { j.sep().str(&label(find(k))); }
        j.raw("]").k("series").raw("[");
        for (i, cells) in series {
            // 【変更 0.13601】凡例の文字 (0x12) が無ければ、凡例のセル (0x0A の末尾 0x46〜0x4B)
            j.sep().raw("{").k("name").str(&title(i as u8, 0x46 + i as u8)).k("draw").num(draw[i] as f64).k("axis2").raw(if axis[i] == 2 { "true" } else { "false" }).k("values").raw("[");
            for k in cells { j.sep(); match find(k) { Some(Val::Num(n)) => { j.num(n); } _ => { j.raw("null"); } } }
            j.raw("]}");
        }
        j.raw("]}");
    }
}

/// シートの名前が無いか、初めの名前 (Sheet + 番号) のままか
fn initial_name(name: &str) -> bool {
    let t = name.trim_end_matches('\0').trim();
    t.is_empty() || t.strip_prefix("Sheet").is_some_and(|n| !n.is_empty() && n.bytes().all(|c| c.is_ascii_digit()))
}

/// Lotus 1-2-3 のワークシートを読む (cap: セルの数の上限)。
/// 結果 (JSON): { ja, cut, xfs: [[表示形式, 揃え, [左, 右, 上, 下] の線 か 0, 書体の番号 か -1, 下線 0/1, 太字 0/1, 倍角 0/1/2]], fonts: [[名前, 大きさ pt, 太字 0/1, 斜体 0/1]],
///   sheets: [{ name, defw, cols: [[列, 幅]], hidden: [列], heights: [[行, 高さ pt]], cells: [[行, 列, 書式, 値]] }], charts: (0.13311。charts_json) }。
/// 番号は 0 から。値は 数・文字、null は ERR、false は値の無いセル (罫線だけ)。0 = 読めた、1 = この形ではない、2 = 合言葉つき
/// q・m: .wk3 と同じ名前の .FM3 (無ければ長さ 0)。揃えの番号の 8 は「右の空のセルにまたがって寄せる」
#[unsafe(no_mangle)]
pub unsafe extern "C" fn lotus_book(p: *const u8, n: usize, q: *const u8, m: usize, cap: usize) -> i32 { unsafe {
    let b = bytes(p, n);
    let side = if m > 0 { bytes(q, m) } else { &[] };
    let mut bk = Book { charts: Charts::default(), cells: Vec::new(), map: HashMap::new(), sheets: Vec::new(), cap, cut: false, looks: vec![PLAIN], seen: HashMap::from([(PLAIN, 0)]), faces: HashMap::new(), shapes_at: None };
    let r = match release(b) {
        2 => read_r2(b, &mut bk),
        3 => read_r3(b, &mut bk),
        _ => return 1,
    };
    if r != 0 { return r; }
    // .FM3 は、書体の名前を本体と同じ位置の数え方で指せるように、本体の後ろにつなぐ (版 0x1000 のファイルだけ)
    let (joined, shapes);
    let mut all: &[u8] = b;
    if !side.is_empty() && release(b) == 3 && u16_at(b, 4) == 0x1000 {
        joined = [b, side].concat();
        all = &joined;
        if let Some(fm) = parse_fm3(all, n) { apply_fm3(all, fm, &mut bk); }
    }
    // .wk4 の図形の流れは、入れ物の中で分かれていることがある。分かれていればつないだものを本体の後ろに置いて読む
    if let Some(at) = bk.shapes_at {
        match bento_joined(b, at) {
            Some(rest) => { shapes = [b, &rest].concat(); all = &shapes; read_shapes(all, b.len(), &mut bk); }
            None => read_shapes(b, at, &mut bk),
        }
    }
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
    // 【追加 0.13871】初めの名前 (Sheet + 番号) のままの空のシートも、後ろにあるものは出さない
    let unnamed = |s: &Sheet| s.name.is_none_or(|(a, l)| initial_name(&text(&b[a..a + l], ja)));
    while bk.sheets.len() > used && bk.sheets.last().is_some_and(|s| unnamed(s) && s.shapes.is_empty() && s.lines.is_empty()) { bk.sheets.pop(); }
    let mut faces: Vec<(u8, Face)> = std::mem::take(&mut bk.faces).into_iter().collect();
    faces.sort_by_key(|f| f.0);
    let mut xfs: Vec<(String, u8, usize)> = vec![("General".into(), 0, 0)];
    let mut seen: HashMap<(u8, u8, usize), usize> = HashMap::new();
    let mut j = Json::new();
    j.raw("{").k("ja").raw(if ja { "true" } else { "false" }).k("cut").raw(if bk.cut { "true" } else { "false" }).k("sheets").raw("[");
    let mut at = 0;
    for (si, s) in bk.sheets.iter().enumerate() {
        let name = s.name.map(|(a, l)| text(&b[a..a + l], ja)).filter(|t| !t.trim().is_empty());
        j.sep().raw("{").k("name").str(&name.unwrap_or_default()).k("defpt").num(if release(b) == 3 && u16_at(b, 4) >= 0x1003 && s.defw == 0 { 60.0 } else { 0.0 }).k("defw").num(s.defw as f64).k("cols").raw("[");
        for &(c, w) in &s.cols { j.sep().raw("[").num(c as f64).sep().num(w as f64).raw("]"); }
        j.raw("]").k("hidden").raw("[");
        for &c in &s.hidden { j.sep().num(c as f64); }
        j.raw("]").k("heights").raw("[");
        for &(r, h) in &s.heights { j.sep().raw("[").num(r as f64).sep().num(h as f64 / 32.0).raw("]"); }
        j.raw("]").k("wide").raw("[");
        for &(c, w) in &s.wide { j.sep().raw("[").num(c as f64).sep().num(w as f64 / 256.0).raw("]"); }
        j.raw("]").k("defh").num(s.defh as f64 / 256.0).k("shapes").raw("[");
        for sh in &s.shapes {
            j.sep().raw("[").num(sh.kind as f64);
            for v in sh.at { j.sep().num(v as f64); }
            // 色の番号は画面で確かめていない (セルと同じ 256 色の表とみる)。線の色が 240 以上なら黒、面は塗らない
            j.sep().num(painted(sh.ink as u16).map_or(0.0, |v| v as f64)).sep().num(sh.style as f64).sep().num(sh.width as f64 + 1.0).sep()
                .num(fill_of(sh).map_or(-1.0, |v| v as f64)).sep().str(&sh.text.map_or_else(String::new, |(a, l)| shape_text(&all[a..a + l]))).sep().num(sh.ends as f64).sep().raw("[");
            // 折れ線の点は、x・y の最大値が四角の右端・下端になる割合
            if let Some((at, n)) = sh.pts {
                let xy = |k: usize| (u16_at(all, at + 4 * k), u16_at(all, at + 4 * k + 2));
                let (mx, my) = (0..n).map(xy).fold((1, 1), |m, v| (m.0.max(v.0), m.1.max(v.1)));
                for (x, y) in (0..n).map(xy) { j.sep().num(x as f64 / mx as f64).sep().num(y as f64 / my as f64); }
            }
            if let Some(v) = sh.pic { for x in v { j.sep().num(x as f64); } }
            j.raw("]]");
        }
        j.raw("]").k("lines").raw("[");
        for l in &s.lines { j.sep().raw("["); for &v in l { j.sep().num(v); } j.raw("]"); }
        j.raw("]").k("cells").raw("[");
        while at < bk.cells.len() && bk.cells[at].sheet == si {
            let c = &bk.cells[at];
            at += 1;
            let st = bk.looks[c.look].st;
            let side = if matches!(st.h, 1..=3) { st.h } else { c.align };   // 【追加 0.12931】書式の横の位置があればそれ
            let align = if c.align == 4 { 4 } else { side };
            let align = if bk.looks[c.look].across && align != 4 { align | 8 } else { align };
            let x = *seen.entry((c.fmt, align, c.look)).or_insert_with(|| {
                let v = (if c.fmt == 0xFF { "General".into() } else { negative(code(c.fmt, ja, release(b) == 2), c.fmt, bk.looks[c.look].neg) }, align, c.look);
                xfs.iter().position(|o| *o == v).unwrap_or_else(|| { xfs.push(v); xfs.len() - 1 })
            });
            j.sep().raw("[").num(c.row as f64).sep().num(c.col as f64).sep().num(x as f64).sep();
            match c.val {
                Val::Num(v) => j.num(v),
                Val::Err => j.raw("null"),
                Val::Na => j.raw("true"),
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
        j.sep().num(faces.iter().position(|f| f.0 == l.font).map_or(-1.0, |i| i as f64)).sep().num((l.under || l.st.under) as u8 as f64).sep().num((l.bold || l.st.bold) as u8 as f64).sep().num(l.big as f64);
        // 【追加 0.12931】8 番目: [地の色 (RGB か -1), 字の色, 大きさ pt, 縦の位置, 折り返し, 両端, 罫線の色 (左・右・上・下)]
        let face = faces.iter().find(|f| f.0 == l.font).and_then(|f| painted(f.1.color as u16)).filter(|&v| v != 0);
        if l.st != NO_STYLE || l.ink != [239; 4] || face.is_some() {
            let text = if l.st.color == 0xFFFF { face.map_or(-1.0, |v| v as f64) } else { painted(l.st.color).map_or(0.0, |v| v as f64) };
            j.sep().raw("[").num(painted(l.st.fill).map_or(-1.0, |v| v as f64)).sep().num(text).sep().num(l.st.size as f64).sep().num(l.st.v as f64).sep().num(l.st.wrap as u8 as f64).sep().num((l.st.h == 6) as u8 as f64).sep().raw("[");
            for &c in &l.ink { j.sep().num(painted(c as u16).map_or(0.0, |v| v as f64)); }
            j.raw("]]");
        }
        j.raw("]");
    }
    j.raw("]").k("fonts").raw("[");
    for (_, f) in &faces {
        j.sep().raw("[").str(&text(&all[f.name.0..f.name.0 + f.name.1], ja)).sep().num(f.size as f64 / 256.0).sep().num(f.bold as u8 as f64).sep().num(f.italic as u8 as f64).raw("]");
    }
    j.raw("]").k("charts").raw("[");
    charts_json(b, &bk, ja, &mut j);
    j.raw("]}");
    set_result(j.s.into_bytes());
    0
}}
