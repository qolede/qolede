// =================================================================================================
// 【追加 0.11992】古い三四郎のワークシート (.jac) を読む。作者の選択 (2026-12-24)「両方作る (花子から)」の 3 つ目。
// 形式は公開されていないので、実物のバイト列を調べて決めた (並びの説明は docs/formats/sanshiro-jac.md)。同じ拡張子に 2 つの形がある。
//   1. 先頭が「DOC\0」で、128 バイト目に「SNS.JEX」。入れ物は一太郎 Ver.4〜6 と同じ (taro_old.rs)、中身は .jsd の祖先の記録の並び。
//   2. 先頭が 0C EF 4D 50。DOS の表計算ソフト Multiplan の新しい版の形 (セルの 4 バイトの見出しは libwps の Multiplan.cpp の読み方と同じ)。
// どちらもシートは 1 枚。値は最後に計算した結果をそのまま出す (計算し直さない)。文字は Shift_JIS。
// 結果の形は Lotus 1-2-3 (lotus.rs) と同じで、src/office-core/old/old-docs.ts が表の模型にする。
// =================================================================================================
use std::collections::HashMap;
use crate::base::jsutil::{sjis_decode, Json};
use crate::{bytes, set_result};

const COLS: usize = 256;   // 列の数の上限 (列の幅の表が 1 列 1 バイトで 256 列ぶん)
const RULED: usize = 4_000_000;   // 罫線の記録をセルに広げる回数の合計の上限 (壊れたファイルで同じ広い範囲を何度も指すもの)

fn u16_at(b: &[u8], o: usize) -> usize { b.get(o..o + 2).map_or(0, |s| u16::from_le_bytes([s[0], s[1]]) as usize) }   // 位置 o の 16 ビット (外なら 0)
fn u32_at(b: &[u8], o: usize) -> usize { b.get(o..o + 4).map_or(0, |s| u32::from_le_bytes([s[0], s[1], s[2], s[3]]) as usize) }   // 位置 o の 32 ビット (外なら 0)

/// セルの値
enum Val<'a> { Num(f64), Text(&'a [u8]), Err, Blank }
/// セルの見た目: 表示形式、そろえ (0 なし・1 左・2 右・3 中央)、罫線 [左, 右, 上, 下] (1 細線・3 太線・4 点線)
type Look = (String, u8, [u8; 4]);
/// シート 1 枚。widths: 列の幅 (半角の字数。0 は標準)、defw: 標準の幅、cells: (行, 列) → 値と見た目、left: 読めるセルの残りの数、room: 罫線をセルに広げられる残りの回数、cut: 全部は読めなかった
struct Sheet<'a> { widths: &'a [u8], defw: usize, cells: HashMap<(usize, usize), (Val<'a>, Look)>, left: usize, room: usize, cut: bool }
impl<'a> Sheet<'a> {
    /// (行, 列) のセル。無ければ空のセルを作る。数の上限を超えたら None
    fn at(&mut self, key: (usize, usize)) -> Option<&mut (Val<'a>, Look)> {
        if !self.cells.contains_key(&key) {
            if self.left == 0 { self.cut = true; return None; }
            self.left -= 1;
        }
        Some(self.cells.entry(key).or_insert_with(|| (Val::Blank, ("General".into(), 0, [0; 4]))))
    }
    fn num(x: f64) -> Val<'a> { if x.is_finite() { Val::Num(x) } else { Val::Err } }   // 数でないものはエラーにする
}

/// 小数 n 桁の表示形式
fn fixed(n: usize) -> String { if n == 0 { "0".into() } else { format!("0.{}", "0".repeat(n)) } }

// ---- 1. 「DOC\0」の形 ----

/// 書式の記録 (8 バイト) の表示形式。5 バイト目の下の 4 ビットが小数の桁、6 バイト目が形 (0x40 固定小数、0xAA 月/日、ほかは標準として出す)
fn doc_code(s: &[u8]) -> String {
    match s.get(5) { Some(0x40) => fixed((s[4] & 15) as usize), Some(0xAA) => "mm/dd".into(), _ => "General".into() }
}

/// セルの記録: [0][列 u8][行 u16][印 u16][値] の後に、付属の記録 [種類][長さ][中身]。種類の下 4 ビットが値の形
fn doc_cell<'a>(kind: usize, d: &'a [u8], sh: &mut Sheet<'a>) {
    let n = match kind { 1 | 5 => 0, 2 | 7 => 2, 3 => 4, 4 => 8, _ => return };
    let Some(v) = d.get(6..6 + n) else { return };
    let mut val = match kind {
        2 => Val::Num(i16::from_le_bytes([v[0], v[1]]) as f64),
        3 => Val::Num(i32::from_le_bytes([v[0], v[1], v[2], v[3]]) as f64),
        4 => Sheet::num(f64::from_le_bytes(v.try_into().unwrap())),
        7 => Val::Err,
        _ => Val::Blank,
    };
    let (mut fmt, mut align, mut mark) = (String::from("General"), 0, 0);
    let mut at = 6 + n;
    while at + 4 <= d.len() {
        let l = u16_at(d, at + 2);
        let Some(s) = d.get(at + 4..at + l).filter(|_| l >= 4) else { sh.cut = true; break };
        match u16_at(d, at) {
            // 文字: 先頭の 1 バイトは、そろえの印 (' 左、^ 中央、" 右)
            1 if kind == 5 && !s.is_empty() => {
                mark = match s[0] { b'^' => 3, b'"' => 2, _ => 1 };
                val = Val::Text(&s[1..]);
            }
            3 if s.len() >= 8 => {
                fmt = doc_code(s);
                align = match s[7] & 0x19 { 0x10 => 2, 8 => 3, 1 => 1, _ => 0 };
            }
            _ => {}
        }
        at += l;
    }
    if matches!(val, Val::Blank) { return; }   // 見た目だけのセルは持たない (罫線は別の記録)
    let text = matches!(val, Val::Text(_));
    if let Some(c) = sh.at((u16_at(d, 2), d[1] as usize)) { c.0 = val; c.1.0 = fmt; c.1.1 = if text { mark } else { align }; }
}

/// 罫線の記録: 横線は [行の上の境目][始めの列][終わりの列][種類]、縦線は [列の左の境目][始めの行][終わりの行][種類]。
/// 境目の手前のセルの下 (右) の辺に付ける (0 番だけは後ろのセルの上 (左))。種類の下 4 ビット: 1 点線・2 細線・3 太線
fn doc_rule(d: &[u8], up: bool, sh: &mut Sheet) {
    let (at, a, z) = (u16_at(d, 0), u16_at(d, 2), u16_at(d, 4));
    let style = match u16_at(d, 6) & 15 { 1 => 4, 3 => 3, _ => 1 };
    let (pos, side) = match (at, up) { (0, true) => (0, 2), (0, false) => (0, 0), (_, true) => (at - 1, 3), (_, false) => (at - 1, 1) };
    for i in a..=z.max(a) {
        let key = if up { (pos, i) } else { (i, pos) };
        if key.1 >= COLS { break; }
        if sh.room == 0 { sh.cut = true; return; }
        sh.room -= 1;
        let Some(c) = sh.at(key) else { return };
        c.1.2[side] = style;
    }
}

/// 本体 (記録 [種類 u16][長さ u16 (この 4 バイトを含む)][中身] の並び) を読む
fn doc_sheet(b: &[u8], cap: usize) -> Sheet<'_> {
    let mut sh = Sheet { widths: &[], defw: 8, cells: HashMap::new(), left: cap, room: RULED, cut: false };
    let mut lines: Vec<(bool, &[u8])> = Vec::new();
    let mut at = 0;
    while at < b.len() {
        let (t, l) = (u16_at(b, at), u16_at(b, at + 2));
        let Some(d) = b.get(at + 4..at + l).filter(|_| l >= 4) else { sh.cut = true; break };
        match t {
            0x8019 if !d.is_empty() => sh.defw = d[0].max(1) as usize,
            0x8020 => sh.widths = d,
            0x8030 | 0x8031 if d.len() >= 8 => lines.push((t == 0x8030, d)),
            0..0x1000 if d.len() >= 6 => doc_cell(t & 15, d, &mut sh),
            _ => {}
        }
        at += l;
    }
    for (up, d) in lines { doc_rule(d, up, &mut sh); }
    sh
}

// ---- 2. Multiplan の形 ----

/// 頁の並び ([頁の番号][種類][使った大きさ u16][中身]) をたどる: 番号 → 頁の頭の位置
fn mp_pages(b: &[u8], mut at: usize, end: usize, kind: u8, cut: &mut bool) -> HashMap<u8, usize> {
    let mut m = HashMap::new();
    while at < end {
        match b.get(at..at + 4) { Some(h) if h[1] == kind => { m.entry(h[0]).or_insert(at); } _ => { *cut = true; break; } }
        at += 4 + u16_at(b, at + 2);
    }
    m
}

/// 【追加 0.12171】自作の表示形式 (番号 32 から) の、小数の桁の数。at・end: セルの頁の後ろの頁 (名前など) の範囲。種類 0x1C の頁に
/// [始めの番号 u16][定義の位置 u16 × 32 (頁の頭からの位置 + 4。0 は無し)] があり、定義は [1][長さ][…]。その中の 0B 整数の桁・0A 小数点・0B 小数の桁 を読む
fn mp_formats(b: &[u8], mut at: usize, end: usize) -> HashMap<usize, usize> {
    let mut m = HashMap::new();
    while at < end.min(b.len()) {
        let used = u16_at(b, at + 2);
        if used == 0 { break; }
        if b.get(at + 1) == Some(&0x1C) {
            for i in 0..32 {
                let Some(o) = u16_at(b, at + 6 + 2 * i).checked_sub(4) else { continue };
                let Some(d) = b.get(at + o..).and_then(|d| d.get(..*d.get(1)? as usize)) else { continue };
                if let Some(w) = d.windows(5).find(|w| w[0] == 0x0B && w[2] == 0x0A && w[3] == 0x0B) { m.insert(u16_at(b, at + 4) + i, (w[4] & 15) as usize); }
            }
        }
        at += 4 + used;
    }
    m
}

/// セル 1 つの値と見た目: [式の大きさ][表示形式の番号 × 4 と印][値の大きさ][形] の後に、式があれば 4 バイト、その後に値。
/// 形の上の 2 ビットが値の種類 (0 数、1 文字、2 エラー、3 無し)、その下の 3 ビットがそろえ (1 中央・3 左・4 右。libwps と同じ)
fn mp_cell<'a>(b: &'a [u8], at: usize, own: &HashMap<usize, usize>) -> Option<(Val<'a>, String, u8)> {
    let h = b.get(at..at + 4)?;
    let v = at + if h[0] != 0 { 8 } else { 4 };
    let v = b.get(v..v + h[2] as usize)?;
    let val = match h[3] >> 6 { 0 if v.len() == 8 => Sheet::num(f64::from_le_bytes(v.try_into().unwrap())), 1 => Val::Text(v), 2 => Val::Err, _ => Val::Blank };
    // 番号 3 は小数 2 桁 (「DOC」の形の同じ表と合う)。【変更 0.12171】32 からの自作の形は定義の小数の桁で出す (0.12151 までは保存された値のまま)
    let no = (h[1] >> 2) as usize;
    let fmt = match own.get(&no) { Some(&n) => fixed(n), None if no == 3 => fixed(2), None => "General".into() };
    Some((val, fmt, match h[3] >> 3 & 7 { 1 => 3, 3 => 1, 4 => 2, _ => 0 }))
}

/// Multiplan の形のシートを読む。0x286 から u32 の位置が並ぶ (行の索引・行の頁・セルの頁・その続き)
fn mp_sheet(b: &[u8], cap: usize) -> Sheet<'_> {
    let mut sh = Sheet { widths: b.get(0x15C..0x15C + COLS).unwrap_or(&[]), defw: 8, cells: HashMap::new(), left: cap, room: RULED, cut: false };
    let (rows, cells, end) = (u32_at(b, 0x28A), u32_at(b, 0x28E), u32_at(b, 0x292));
    let (rows, cells) = (mp_pages(b, rows, cells, 4, &mut sh.cut), mp_pages(b, cells, end, 8, &mut sh.cut));
    let own = mp_formats(b, end, b.len());
    let mut heads: Vec<usize> = rows.into_values().collect();
    heads.sort_unstable();
    for p in heads {
        // 行: [列の数][行の番号][高さ] の後に、列ごとの 5 バイト [セルの頁の中の位置 + 4 u16 (0 は無し)][セルの頁の番号][下・上の罫線][右・左の罫線]
        let (mut at, end) = (p + 6, (p + u16_at(b, p + 2)).min(b.len()));
        while at + 6 <= end {
            let (n, r) = (u16_at(b, at), u16_at(b, at + 2));
            for (c, e) in b[at + 6..end].as_chunks::<5>().0.iter().take(n.min(COLS)).enumerate() {
                let cell = if u16_at(e, 0) == 0 { None } else { cells.get(&e[2]).and_then(|q| mp_cell(b, (q + u16_at(e, 0)).checked_sub(4)?, &own)) };
                let line = [e[4] & 15, e[4] >> 4, e[3] & 15, e[3] >> 4].map(|v| match v { 0 => 0, 1 => 1, _ => 3 });
                let blank = matches!(cell, None | Some((Val::Blank, ..)));
                if blank && line == [0; 4] { continue; }
                let Some(to) = sh.at((r, c)) else { return sh };
                if let Some((val, fmt, align)) = cell { *to = (val, (fmt, align, line)); } else { to.1.2 = line; }
            }
            at += 6 + n * 5;
        }
    }
    sh
}

/// 古い三四郎のワークシートの形か: 1 = 「DOC\0」の形、2 = Multiplan の形、0 = どちらでもない
pub(crate) fn kind(b: &[u8]) -> i32 {
    if b.starts_with(b"DOC\0") && b.get(128..135) == Some(b"SNS.JEX") { 1 } else if b.starts_with(&[0x0C, 0xEF, 0x4D, 0x50]) { 2 } else { 0 }
}
/// kind を JS から呼ぶ口 (先頭の 135 バイトがあれば足りる)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn jac_kind(p: *const u8, n: usize) -> i32 { unsafe { kind(bytes(p, n)) }}

/// 古い三四郎のワークシートを読む。cap: セルの数の上限。結果 (JSON) は lotus_book と同じ形。0 = 読めた、1 = この形ではない
#[unsafe(no_mangle)]
pub unsafe extern "C" fn jac_book(p: *const u8, n: usize, cap: usize) -> i32 { unsafe {
    let b = bytes(p, n);
    let body;
    let sh = match kind(b) {
        1 => {
            body = crate::jtd::taro_old::sections(b, 2).into_iter().find(|s| s.kind == 2).map(|s| s.data);   // 種類 2 が本体
            let Some(d) = &body else { return 1 };
            doc_sheet(d, cap)
        }
        2 if n >= 0x296 => mp_sheet(b, cap),
        _ => return 1,
    };
    let (mut xfs, mut seen): (Vec<Look>, HashMap<Look, usize>) = Default::default();
    let mut j = Json::new();
    j.raw("{").k("ja").raw("true").k("cut").raw(if sh.cut { "true" } else { "false" });
    j.k("sheets").raw("[{").k("name").str("").k("defw").num(sh.defw as f64).k("cols").raw("[");
    for (c, &w) in sh.widths.iter().enumerate().filter(|x| *x.1 != 0 && *x.1 != 0xFF) { j.sep().raw("[").num(c as f64).sep().num(w as f64).raw("]"); }
    j.raw("]").k("hidden").raw("[]").k("heights").raw("[]").k("cells").raw("[");
    let mut order: Vec<_> = sh.cells.into_iter().collect();
    order.sort_unstable_by_key(|c| c.0);
    for ((r, c), (val, look)) in order {
        let x = *seen.entry(look).or_insert_with_key(|k| { xfs.push(k.clone()); xfs.len() - 1 });
        j.sep().raw("[").num(r as f64).sep().num(c as f64).sep().num(x as f64).sep();
        match val { Val::Num(v) => { j.num(v); } Val::Err => { j.raw("null"); } Val::Blank => { j.raw("false"); } Val::Text(t) => { j.str(sjis_decode(t).trim_end_matches('\0')); } }
        j.raw("]");
    }
    j.raw("]}]").k("xfs").raw("[");
    for (f, a, l) in &xfs {
        j.sep().raw("[").str(f).sep().num(*a as f64).sep();
        if *l == [0; 4] { j.raw("0"); } else { j.raw("["); for v in l { j.sep().num(*v as f64); } j.raw("]"); }
        j.sep().raw("-1").sep().raw("0]");
    }
    j.raw("]").k("fonts").raw("[]}");
    set_result(j.s.into_bytes());
    0
}}
