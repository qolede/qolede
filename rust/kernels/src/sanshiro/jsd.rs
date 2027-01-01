// =================================================================================================
// 【追加 0.11991】三四郎 8 以降のブック (.jsd・.jst) を読む。作者の依頼 (2026-12-24)「花子、三四郎などのファイルを表示可能に」。
// 形式は公開されていないので、実物のバイト列を調べて決めた (並びの説明は docs/formats/sanshiro-jsd.md)。
//
// 複合文書 (OLE) の中の「Book」(書式・書体・シートの名前) と「WorkSheet1」… (シート 1 枚ずつ) を読む。どちらも
//   [種類 u16][長さ u16 (この 4 バイトを含む)][中身] の並びで、数はリトルエンディアン、文字は UTF-16LE。
// 値は、三四郎が最後に計算した結果をそのまま出す (計算し直さない)。
// 結果の形は Lotus 1-2-3 (lotus.rs) とそろえ、src/office-core/old/old-docs.ts が表の模型にする。
// =================================================================================================
use std::collections::{HashMap, HashSet};
use crate::base::jsutil::Json;
use crate::{bytes, set_result};

const COLS: usize = 16384;       // 列の数の上限 (これより右のセル・線は読まない)
const PT: f64 = 72.0 / 2540.0;   // 0.01 mm → pt
const SHAPES: usize = 100_000;   // 【追加 0.13301】1 枚のシートの結合・線の数の上限
const RULED: usize = 4_000_000;   // 罫線の記録をセルに広げる回数の合計の上限 (壊れたファイルで同じ広い範囲を何度も指すもの)

fn u16_at(b: &[u8], o: usize) -> usize { b.get(o..o + 2).map_or(0, |s| u16::from_le_bytes([s[0], s[1]]) as usize) }   // 位置 o の 16 ビット (外なら 0)
fn u32_at(b: &[u8], o: usize) -> u32 { b.get(o..o + 4).map_or(0, |s| u32::from_le_bytes([s[0], s[1], s[2], s[3]])) }   // 位置 o の 32 ビット (外なら 0)

/// UTF-16LE の文字 (0 で終わり。奇数の余りは捨てる)
fn utf16(b: &[u8]) -> String {
    let v: Vec<u16> = b.as_chunks::<2>().0.iter().map(|c| u16::from_le_bytes([c[0], c[1]])).take_while(|&c| c != 0).collect();
    String::from_utf16_lossy(&v)
}

/// [種類][長さ][中身] の並びをたどる。壊れた長さに当たったら、そこで終わる (ok が false)
struct Recs<'a> { b: &'a [u8], at: usize, ok: bool }
impl<'a> Recs<'a> {
    fn new(b: &'a [u8]) -> Self { Recs { b, at: 0, ok: true } }   // b の頭からたどる
}
impl<'a> Iterator for Recs<'a> {
    type Item = (usize, &'a [u8]);   // 記録 1 つ (種類, 中身)
    fn next(&mut self) -> Option<Self::Item> {   // 次の記録 (種類、中身)
        if self.at >= self.b.len() { return None; }
        let (t, l) = (u16_at(self.b, self.at), u16_at(self.b, self.at + 2));
        if l < 4 || self.at + l > self.b.len() { self.ok = false; return None; }
        let r = (t, &self.b[self.at + 4..self.at + l]);
        self.at += l;
        Some(r)
    }
}

/// 書体 1 つ (名前、太字、斜体)
struct Face { name: String, bold: bool, italic: bool }
/// 【追加 0.12911】セルの飾り (Book の 0x13)。align: そろえ (1 左・2 右・3 中央・4 均等割付)、span: 右にまたぐ列の数、flags: 1 折り返し・2 列をまたいで中央、fill: 塗りの色 (NO_FILL は塗らない)
#[derive(Clone, Copy)]
struct Deco { align: u8, flags: u8, fill: u32, span: u8, space: [u16; 3] }
const NO_FILL: u32 = u32::MAX;
/// ブックの共通の部分。fmts: 表示形式、decos: セルの飾り、faces: 書体、looks: 字の見た目 (大きさ 0.01 mm、書体の番号、文字の色。0 は標準)、sheets: シート (番号、名前)
#[derive(Default)]
struct Book { fmts: HashMap<u32, String>, decos: HashMap<u32, Deco>, faces: HashMap<u32, Face>, looks: HashMap<u32, (usize, usize, u32, (u8, u8))>, sheets: Vec<(usize, String)> }

/// 位置 o の 3 バイトの色 (R, G, B の順。外なら黒)
fn rgb_at(d: &[u8], o: usize) -> u32 { d.get(o..o + 3).map_or(0, |s| (s[0] as u32) << 16 | (s[1] as u32) << 8 | s[2] as u32) }
/// 色 a の上に色 b を p % の濃さで混ぜる
fn mix(a: u32, b: u32, p: u32) -> u32 { [16u32, 8, 0].iter().fold(0, |v, &s| v | ((((a >> s) & 255) * (100 - p) + ((b >> s) & 255) * p) / 100) << s) }
/// 塗りの色: 地の色 (+39。000000 は塗らない) の上に、網の色 (+35) を濃さ (+30、%) の割合で混ぜる。100 を超える濃さは模様とみられ、薄く塗る
fn fill_of(d: &[u8]) -> u32 {
    if d.len() < 42 { return NO_FILL; }
    let (base, over, p) = (rgb_at(d, 39), rgb_at(d, 35), d[30] as u32);
    let under = if base == 0 { 0xFF_FFFF } else { base };
    match p { 0 => if base == 0 { NO_FILL } else { base }, 1..=100 => mix(under, over, p), _ => mix(under, over, 25) }
}
/// 8・9 バイトの罫線の記録の色の番号を色に (知らない番号は黒)
fn palette(n: u8) -> u32 {
    match n {
        1 => 0x0000FF, 2 => 0xFF0000, 3 => 0xFF00FF, 4 => 0x00FF00, 5 => 0x00FFFF, 6 => 0xFFFF00, 7 => 0xFFFFFF, 8 => 0x888888, 0xE9 => 0x111111,
        16..=231 => { let v = (n - 16) as u32; ((v % 6) * 0x33) << 16 | (((v / 6) % 6) * 0x33) << 8 | ((v / 36) * 0x33) }
        _ => 0,
    }
}
/// 罫線 1 本の値: 線の種類 (1 細・2 中・3 太・4 破線・7 二重・13 波線・15 斜線の帯。ほかは細) << 24 | 色
fn line_value(style: u8, color: u32) -> u32 { (if matches!(style, 1..=4 | 7 | 13 | 15) { style as u32 } else { 1 }) << 24 | color }
/// 罫線の記録 (0x30 横・0x31 縦) → (境目, 始め, 終わり, 線の値, 続く境目に引く本数)。横の 8 バイトと縦の 9 バイトの形は、色を番号で持つ
fn line_rec(d: &[u8], up: bool) -> Option<(usize, usize, usize, u32, usize)> {
    Some(match (up, d.len()) {
        (true, 8) => (u16_at(d, 2), d[0] as usize, d[1] as usize, line_value(d[6], palette(d[7])), u16_at(d, 4)),
        (false, 9) => (d[4] as usize, u16_at(d, 0), u16_at(d, 2), line_value(d[7], palette(d[8])), u16_at(d, 5)),
        (_, 6..) => (u16_at(d, 0), u16_at(d, 2), u16_at(d, 4), line_value(d.get(6).copied().unwrap_or(1), rgb_at(d, 8)), 0),
        _ => return None,
    })
}

/// 表示形式の文字を Excel の書き方にする。年 (和暦) は jj、元号つきは gjj と書いてあり、標準は [L;General]
fn code(f: &str) -> String {
    if f.contains("General") { return "General".into(); }
    // 【追加 0.12911】! は次の 1 字をそのまま出す印 (Excel の \ と同じ)。引用符の中の ! は字のまま
    let (mut out, mut quoted, mut escaped) = (String::new(), false, false);
    for ch in f.chars() {
        if escaped { out.push(ch); escaped = false; continue; }
        match ch {
            '"' => { quoted = !quoted; out.push(ch); }
            '!' | '\\' if !quoted => { out.push('\\'); escaped = true; }
            // 【追加 0.13491】j は和暦の年 (Excel の e)、www・wwww は英語の曜日 (ddd・dddd)。引用符の中は字のまま
            'j' if !quoted => out.push('e'),
            'w' if !quoted => out.push('\u{1}'),
            // 大文字の W は日本語の曜日 1 字 (Excel の aaa)
            'W' if !quoted => out.push_str("aaa"),
            // 【追加 0.13541】n・nn は分 (Excel では h の後ろの m が分)
            'n' | 'N' if !quoted => out.push('m'),
            _ => out.push(ch),
        }
    }
    let mut out = out.replace("\u{1}\u{1}\u{1}\u{1}", "dddd").replace("\u{1}\u{1}\u{1}", "ddd").replace('\u{1}', "w");
    // 【追加 0.18001】[S;p;"am";"pm"] は午前・午後の字の指定。h の前に am・pm を出す (表示形式の読み取りには専用の印 U+E000 で渡す)
    const AMPM: &str = "[S;p;\"am\";\"pm\"]";
    if out.contains(AMPM) {
        out = out.replace(AMPM, "");
        if let Some(i) = out.find(['h', 'H']) { out.insert_str(i, "\u{E000} "); }
    }
    out
}

/// 【追加 0.18001】[V;3] は万・億・兆の書き方で、上の桁が無い単位は出さない。units は値に桁のある単位の数 (万から順)。それより上の単位の字を外す
const UNITS: [(f64, &str); 5] = [(1e4, "\"万\""), (1e8, "\"億\""), (1e12, "\"兆\""), (1e16, "\"京\""), (1e20, "\"垓\"")];
const V3: &str = "[V;3]";
fn units_of(code: &str, units: usize) -> String {   // 表示形式の文字から、[V;3] と、使わない大きな単位 (units 個目より後) の字を除く
    UNITS[units.min(UNITS.len())..].iter().fold(code.replace(V3, ""), |s, u| s.replace(u.1, ""))
}

/// 「Book」を読む
fn book(b: &[u8]) -> Book {
    let mut k = Book::default();
    for (t, d) in Recs::new(b) {
        let id = u32_at(d, 0);
        match t {
            0x0A if d.len() > 8 => k.sheets.push((u16_at(d, 0) + 1, utf16(&d[8..]))),   // シート: [順 (流れの番号 - 1)][シートの番号][印 4 バイト][名前]
            0x11 if d.len() > 6 => { k.fmts.insert(id, code(&utf16(&d[6..]))); }
            0x12 if d.len() >= 34 => { k.faces.insert(id, Face { name: utf16(&d[32..d.len().min(96)]), bold: u32_at(d, 20) >= 600, italic: d[24] != 0 }); }   // Windows の LOGFONT
            0x13 if d.len() >= 6 => {   // 【変更 0.12911】塗り・列をまたいで中央 (+7)・折り返し (+8) も読む
                // 【追加 0.13351】+4 = 1 は縦書き (flags の 4)、+6 は縦の寄せ (1 上・2 中央・3 下・4 均等。flags の 8 倍の所)
                let flags = (d.get(8) == Some(&1)) as u8 | if d.get(7) == Some(&1) { 2 } else { 0 } | if d[4] == 1 { 4 } else { 0 } | match d.get(6) { Some(&v @ 1..=4) => v << 3, _ => 0 };
                // 【追加 0.14351】+5 = 4 は均等割付。列をまたぐ指定 (+7) のある時、+15 は右に続くまたぐ列の数
                let span = if flags & 2 != 0 { d.get(15).copied().unwrap_or(0) } else { 0 };
                // 【追加 0.14491】+9 = 1 は行間の指定 (+10 は字の大きさの %)、+17 = 2 は左の余白 (+18、0.01 mm)、+22 = 2 は上の余白 (+23)
                let value = |mark: usize, want: u8| if d.get(mark) == Some(&want) && d.len() >= mark + 3 { u16_at(d, mark + 1).min(5000) as u16 } else { 0 };
                k.decos.insert(id, Deco { align: match d[5] { 1 => 1, 2 => 3, 3 => 2, 4 => 4, _ => 0 }, flags, fill: fill_of(d), span, space: [value(9, 1), value(17, 2), value(22, 2)] });
            }
            0x14 if d.len() >= 8 => { // 【追加 0.18001】+14 横・+15 縦の倍率 (%。0 は 100)
                let pct = |o: usize| d.get(o).copied().filter(|&v| v > 0).unwrap_or(100);
                k.looks.insert(id, (u16_at(d, 4), u16_at(d, 6), rgb_at(d, 20), (pct(14), pct(15)))); }
            _ => {}
        }
    }
    k
}

/// セルの値
enum Val<'a> { Num(f64), Text(&'a [u8]), Err, Blank }
/// セル 1 つ。runs: 字の見た目の続き ([見た目の番号 u32][始めの字 u16][終わりの字 u16] の並び)
struct Cell<'a> { val: Val<'a>, fmt: u32, align: u8, flags: u8, fill: u32, span: u8, space: [u16; 3], runs: &'a [u8], line: [u32; 4] }
impl Cell<'_> { fn blank() -> Self { Cell { val: Val::Blank, fmt: 0, align: 0, flags: 0, fill: NO_FILL, span: 0, space: [0; 3], runs: &[], line: [0; 4] } } }   // 値の無いセル

/// セルの記録 (0x1000): [種類][印][列][行] の後に値、その後に付属の記録。種類の下 4 ビットが値の形 (0x10 は式の結果の印)
fn cell<'a>(d: &'a [u8], k: &Book) -> Option<Cell<'a>> {
    let kind = u16_at(d, 0) & 15;
    let n = match kind { 1 | 5 => 0, 2 | 7 => 2, 3 => 4, 4 => 8, _ => return None };
    let v = d.get(8..8 + n)?;
    let val = match kind {
        2 => Val::Num(i16::from_le_bytes([v[0], v[1]]) as f64),
        3 => Val::Num(i32::from_le_bytes([v[0], v[1], v[2], v[3]]) as f64),
        4 => match f64::from_le_bytes(v.try_into().unwrap()) { x if x.is_finite() => Val::Num(x), _ => Val::Err },
        7 => Val::Err,
        _ => Val::Blank,
    };
    let mut c = Cell { val, ..Cell::blank() };
    for (t, s) in Recs::new(&d[8 + n..]) {
        match t {
            // 文字: 先頭の 1 字は、そろえの印 (' 左、^ 中央、" 右)
            1 if kind == 5 && s.len() >= 2 => {
                if c.align == 0 { c.align = match s[0] { b'^' => 3, b'"' => 2, _ => 1 }; }
                c.val = Val::Text(&s[2..]);
            }
            2 => c.fmt = u32_at(s, 0),
            6 => c.runs = s,
            8 => if let Some(x) = k.decos.get(&u32_at(s, 0)) {
                if x.align != 0 { c.align = x.align; }
                (c.flags, c.fill, c.span, c.space) = (x.flags, x.fill, x.span, x.space);
            },
            _ => {}
        }
    }
    Some(c)
}

/// 【追加 0.18001】押しボタンの見出し: セルの記録の付属の記録 0x0D ([2 u16][見出しのバイト数 u16][UTF-16LE の見出し]…)。マクロは読まない
fn button(d: &[u8]) -> Option<String> {
    let n = match u16_at(d, 0) & 15 { 1 | 5 => 0, 2 | 7 => 2, 3 => 4, 4 => 8, _ => return None };
    let (_, s) = Recs::new(d.get(8 + n..)?).find(|(t, s)| *t == 0x0D && s.len() >= 8)?;
    Some(utf16(s.get(4..s.len().min(4 + u16_at(s, 2)))?))
}

/// 書体と書式の番号を配る所
#[derive(Default)]
struct Pool { fonts: Vec<FontKey>, fseen: HashMap<FontKey, usize>, xfs: Vec<XfKey>, xseen: HashMap<XfKey, usize> }
type FontKey = (usize, usize, u32, (u8, u8));   // 大きさ、書体の番号、色、(横, 縦) の倍率 %
type XfKey = (u32, u8, u8, u32, [u32; 4], usize, u8, [u16; 3]);   // 表示形式、そろえ、flags、塗り、罫線 (左右上下)、書体、またぐ列の数、行間と左・上の余白
impl Pool {
    fn font(&mut self, f: FontKey) -> usize {   // (大きさ、書体の番号、色) の番号
        let Pool { fonts, fseen, .. } = self;
        *fseen.entry(f).or_insert_with(|| { fonts.push(f); fonts.len() - 1 })
    }
    fn xf(&mut self, x: XfKey) -> usize {   // 書式の番号
        let Pool { xfs, xseen, .. } = self;
        *xseen.entry(x).or_insert_with(|| { xfs.push(x); xfs.len() - 1 })
    }
}

/// 罫線を 1 本、セルの辺に付ける。横線 (up) は「行の上の境目・始めの列・終わりの列」、縦線は「列の左の境目・始めの行・終わりの行」。
/// 【追加 0.13871】repeat: 同じ線を、続く境目にもあと何本引くか (8・9 バイトの形だけ)。
/// 境目の手前のセルの下 (右) の辺に付ける (手前が無い 0 番だけは、後ろのセルの上 (左))。セルの残りの数 left か、広げる回数の残り room が尽きたら false
fn rule<'a>((at, a, z, value, repeat): (usize, usize, usize, u32, usize), up: bool, cells: &mut HashMap<(usize, usize), Cell<'a>>, left: &mut usize, room: &mut usize) -> bool {
    if up && a >= COLS { return true; }
    for at in at..=(at + repeat).min(u16::MAX as usize) {
    let (pos, side) = match (at, up) { (0, true) => (0, 2), (0, false) => (0, 0), (_, true) => (at - 1, 3), (_, false) => (at - 1, 1) };
    if !up && pos >= COLS { break; }
    for i in a..=z.max(a) {
        let key = if up { (pos, i) } else { (i, pos) };
        if key.1 >= COLS { break; }
        if *room == 0 { return false; }
        *room -= 1;
        if !cells.contains_key(&key) {
            if *left == 0 { return false; }
            *left -= 1;
        }
        cells.entry(key).or_insert_with(Cell::blank).line[side] = value;
    }
    }
    true
}

/// シート 1 枚を JSON にする。left: 読めるセルの残りの数、cut: 全部は読めなかった
fn sheet(no: usize, name: &str, b: &[u8], k: &Book, pool: &mut Pool, left: &mut usize, cut: &mut bool, j: &mut Json) {
    let mut cells: HashMap<(usize, usize), Cell> = HashMap::new();
    let (mut size, mut face, mut defw, mut defh) = (370usize, 0usize, 1120usize, 140usize);
    let (mut cols, mut heights, mut lines): (Vec<(usize, usize, usize)>, Vec<(usize, usize, u32)>, Vec<(bool, (usize, usize, usize, u32, usize))>) = Default::default();
    let (mut merges, mut strokes): (Vec<[usize; 4]>, Vec<[u32; 10]>) = Default::default();   // 【追加 0.13301】結合と線
    let mut notes: Vec<(usize, usize, String)> = Vec::new();   // 【追加 0.13301】コメント
    let mut objs: Vec<[i64; 12]> = Vec::new();   // 【追加 0.13541】貼り付けた物
    let mut buttons: Vec<(usize, usize, String)> = Vec::new();   // 【追加 0.18001】押しボタン
    let mut paper: Option<[u32; 7]> = None;   // 【追加 0.14351】印刷の設定 (0x10): 幅、高さ、向き、余白の上・下・左・右
    let span = |d: &[u8]| (u16_at(d, 0), u16_at(d, 2).max(u16_at(d, 0)));
    let mut it = Recs::new(b);
    for (t, d) in it.by_ref() {
        match t {
            0x10 if d.len() >= 280 => {
                let v = [u32_at(d, 124), u32_at(d, 128), u16_at(d, 118) as u32, u32_at(d, 264), u32_at(d, 268), u32_at(d, 272), u32_at(d, 276)];
                if (1000..=200_000).contains(&v[0]) && (1000..=200_000).contains(&v[1]) && v[2] <= 1 && v[3..].iter().all(|&m| m <= 50_000) { paper = Some(v); }
            }
            0x08 => defw = u32_at(d, 0) as usize,
            0x09 => defh = u32_at(d, 0) as usize,
            0x0F => { size = (u32_at(d, 0) as usize).clamp(1, 65535); face = u16_at(d, 4); }
            0x20 => for e in d.as_chunks::<8>().0 { let (a, z) = span(e); if a < COLS { cols.push((a, z.min(COLS - 1), u32_at(e, 4) as usize)); } },
            0x28 => for e in d.as_chunks::<8>().0 { let (a, z) = span(e); heights.push((a, z, u32_at(e, 4))); },
            // 0x2F は行を隠す指定ではない (【変更 0.12911】読み飛ばす)
            // 【追加 0.13301】結合 (0x4E): [始めの列][始めの行][終わりの列][終わりの行]。どれも含む
            0x4E if d.len() >= 8 && merges.len() < SHAPES => {
                let (c1, r1, c2, r2) = (u16_at(d, 0), u16_at(d, 2), u16_at(d, 4), u16_at(d, 6));
                if c1 <= c2 && r1 <= r2 && c1 < COLS && (c1, r1) != (c2, r2) { merges.push([r1, c1, r2, c2.min(COLS - 1)]); }
            }
            // 【追加 0.13301】線 (0x33): 2 点 (列の左の境目・行の上の境目の番号) を結ぶ直線。色 (+8)、種類 (+12)、半分の印 (+14〜17)
            0x33 if d.len() >= 18 && strokes.len() < SHAPES => {
                let (c1, r1, c2, r2) = (u16_at(d, 0), u16_at(d, 2), u16_at(d, 4), u16_at(d, 6));
                if c1 <= COLS && c2 <= COLS {
                    let h = |i: usize| (d[i] == 1) as u32;
                    strokes.push([c1 as u32, r1 as u32, c2 as u32, r2 as u32, h(14), h(15), h(16), h(17), line_value(d[12], 0) >> 24, rgb_at(d, 8)]);
                }
            }
            // 【追加 0.13301】セルのコメント (0x38): [列][行][0][文字のバイト数][UTF-16LE の文字]
            0x38 if d.len() > 8 && notes.len() < SHAPES => {
                let c = u16_at(d, 0);
                let text = utf16(&d[8..d.len().min(8 + u16_at(d, 6))]).replace('\r', "");
                if c < COLS && !text.is_empty() { notes.push((u16_at(d, 2), c, text)); }
            }
            // 【追加 0.13541】貼り付けた物 (0x40): +0 番号、+90 始めの列・行、終わりの列・行、+98 セル内の位置 x・y (始め、終わり。0.01 mm)
            0x40 if d.len() >= 114 && objs.len() < 4096 => {
                let p = |o: usize| u16_at(d, o) as i64;
                let q = |o: usize| (u32_at(d, o) as i32).clamp(0, 1_000_000) as i64;
                if (p(90) as usize) < COLS && (p(94) as usize) < COLS { objs.push([p(0), p(90), p(92), p(94), p(96), q(98), q(102), q(106), q(110), if d.len() >= 116 { p(114) } else { 0 }, q(80), q(84)]); }   // 【変更 0.14351】終わりに幅と高さ (+80・+84)
            }
            0x30 | 0x31 => if let Some(l) = line_rec(d, t == 0x30) { lines.push((t == 0x30, l)); },
            0x1000 if d.len() >= 8 => {
                let (c, r) = (u16_at(d, 4), u16_at(d, 6));
                if c >= COLS { continue; }
                if buttons.len() < SHAPES && let Some(label) = button(d) { buttons.push((r, c, label)); }
                let Some(v) = cell(d, k) else { continue };
                if matches!(v.val, Val::Blank) && v.fill == NO_FILL && v.flags & 2 == 0 { continue; }   // 見た目だけのセルは、塗りか「列をまたいで中央」がある時だけ持つ
                if *left == 0 { *cut = true; break; }
                *left -= 1;
                cells.insert((r, c), v);
            }
            _ => {}
        }
    }
    if !it.ok { *cut = true; }
    let mut room = RULED;
    for (up, l) in lines { if !rule(l, up, &mut cells, left, &mut room) { *cut = true; break; } }
    let base = size as f64 * PT;   // 標準の字の大きさ (pt)
    let font = |id: u32, pool: &mut Pool| {   // 字の見た目の番号 → 書体の番号 (大きさ・書体が 0 のものはシートの標準)
        let (s, f, color, scale) = k.looks.get(&id).copied().unwrap_or((0, 0, 0, (100, 100)));
        pool.font((if s == 0 { size } else { s }, if f == 0 { face } else { f }, color, scale))
    };
    let plain = pool.font((size, face, 0, (100, 100)));
    // 幅は半角の字数 × 100、標準の高さは字の大きさに対する %、行ごとの高さは、最上位のビットがあれば自動で決まった 0.01 mm、無ければ %
    j.sep().raw("{").k("no").num(no as f64).k("name").str(name).k("pt").num(base).k("defw").num(defw as f64 / 100.0).k("defh").num(defh as f64 / 100.0 * base).k("cols").raw("[");
    for (a, z, w) in cols { j.sep().raw("[").num(a as f64).sep().num(z as f64).sep().num(w as f64 / 100.0).raw("]"); }
    j.raw("]").k("heights").raw("[");
    for (a, z, h) in heights {
        let pt = if h >> 31 != 0 { (h & 0x7FFF_FFFF) as f64 * PT } else { h as f64 / 100.0 * base };
        j.sep().raw("[").num(a as f64).sep().num(z as f64).sep().num(pt).raw("]");
    }
    j.raw("]").k("cells").raw("[");
    let mut order: Vec<(&(usize, usize), &Cell)> = cells.iter().collect();
    order.sort_unstable_by_key(|c| *c.0);
    for (&(r, c), v) in order {
        let runs: Vec<(u32, usize, usize)> = v.runs.as_chunks::<8>().0.iter().map(|e| (u32_at(e, 0), u16_at(e, 4), u16_at(e, 6))).collect();
        // 【追加 0.18001】位置は、出さないそろえの印 (' ^ ") を 0 番目に数えてある。出す文字の位置は 1 つ前 (終わりの 0xFFFF はそのまま)。印だけに掛かる続きは捨てる
        let runs: Vec<(u32, usize, usize)> = if matches!(v.val, Val::Text(_)) {
            runs.into_iter().filter(|r| r.2 > 0).map(|(id, a, z)| (id, a.saturating_sub(1), if z == 0xFFFF { z } else { z - 1 })).collect()
        } else { runs };
        let f = if runs.len() == 1 && runs[0].1 == 0 { font(runs[0].0, pool) } else { plain };   // セルの全部にかかる見た目
        // 【追加 0.18001】[V;3] の書式は、値の桁ごとに別の書式にする (上の 8 ビットに 1 + 単位の数)
        let units = if k.fmts.get(&v.fmt).is_some_and(|s| s.contains(V3)) {
            let n = match v.val { Val::Num(n) => n.abs(), _ => 0.0 };
            1 + UNITS.iter().take_while(|u| n >= u.0).count() as u32
        } else { 0 };
        let x = pool.xf((v.fmt | units << 24, v.align, v.flags, v.fill, v.line, f, v.span, v.space));
        j.sep().raw("[").num(r as f64).sep().num(c as f64).sep().num(x as f64).sep();
        match v.val {
            Val::Num(n) => { j.num(n); }
            Val::Err => { j.raw("null"); }
            Val::Blank => { j.raw("false"); }
            Val::Text(t) => {
                let s = utf16(t);
                j.str(&s);
                if runs.len() > 1 {   // 途中で見た目の変わる文字: [[文字, 書体の番号]]。どの続きにも入らない字は標準で出す
                    let u: Vec<u16> = s.encode_utf16().collect();
                    let mut at = 0;
                    j.sep().raw("[");
                    let put = |a: usize, z: usize, f: usize, j: &mut Json| if a < z { j.sep().raw("[").str(&String::from_utf16_lossy(&u[a..z])).sep().num(f as f64).raw("]"); };
                    for (id, a, z) in runs {
                        let (a, z) = (a.clamp(at, u.len()), (z + 1).min(u.len()));
                        put(at, a, plain, j);
                        put(a, z, font(id, pool), j);
                        at = at.max(a).max(z);
                    }
                    put(at, u.len(), plain, j);
                    j.raw("]");
                }
            }
        }
        j.raw("]");
    }
    j.raw("]").k("merges").raw("[");
    for m in merges { j.sep().raw("["); for v in m { j.sep().num(v as f64); } j.raw("]"); }
    j.raw("]").k("lines").raw("[");
    for l in strokes { j.sep().raw("["); for v in l { j.sep().num(v as f64); } j.raw("]"); }
    j.raw("]").k("notes").raw("[");
    for (r, c, t) in notes { j.sep().raw("[").num(r as f64).sep().num(c as f64).sep().str(&t).raw("]"); }
    j.raw("]").k("buttons").raw("[");
    for (r, c, label) in &buttons { j.sep().raw("[").num(*r as f64).sep().num(*c as f64).sep().str(label).raw("]"); }
    j.raw("]").k("objs").raw("[");
    for o in objs { j.sep().raw("["); for v in o { j.sep().num(v as f64); } j.raw("]"); }
    j.raw("]").k("paper").raw("[");
    for v in paper.into_iter().flatten() { j.sep().num(v as f64); }
    j.raw("]}");
}

/// 三四郎のブックを読む。nums: [流れの番号, 長さ] (u32) の並びで、始めが Book (番号 0)、続きが WorkSheetN。data はその順につないだもの。cap: セルの数の上限。
/// 結果 (JSON): { cut, sheets: [{ name, pt: 標準の字の大きさ, defw: 標準の幅 (半角の字数), defh: 標準の高さ pt, cols: [[始め, 終わり, 幅]], heights: [[始め, 終わり, pt]],
///   cells: [[行, 列, 書式, 値, 文字の続き?]], merges: [[行, 列, 行, 列]] (0.13301), lines: [[列, 行, 列, 行, 半分 x1, y1, x2, y2, 線の種類, 色]] (0.13301), notes: [[行, 列, 文字]] (0.13301), buttons: [[行, 列, 見出し]] (0.18001), objs: [[番号, 始めの列, 始めの行, 終わりの列, 終わりの行, x1, y1, x2, y2 (0.01 mm), 1 = セルの後ろ (0.13541), 幅, 高さ (0.14351)]] (0.13541), paper: [幅, 高さ, 向き (1 = 横), 余白 上, 下, 左, 右] (0.01 mm。無ければ空。0.14351) }], xfs: [[表示形式, そろえ, [左, 右, 上, 下] か 0, 書体, 塗りの色か -1, 1 折り返し + 2 列をまたいで中央 + 4 縦書き + 8 × 縦の寄せ, またぐ列の数, 行間 %, 左の余白, 上の余白 (0.01 mm) (0.14351)]], fonts: [[名前, 大きさ pt, 太字, 斜体, 色, 横 ÷ 縦の倍率]] }。
/// 番号は 0 から。値は 数・文字、null はエラー、false は値の無いセル (罫線だけ)。0 = 読めた、1 = この形ではない
#[unsafe(no_mangle)]
pub unsafe extern "C" fn jsd_book(nums: *const u8, n: usize, data: *const u8, len: usize, cap: usize) -> i32 { unsafe {
    let (nums, data) = (bytes(nums, n * 8), bytes(data, len));
    let mut parts: Vec<(usize, &[u8])> = Vec::new();
    let mut at = 0usize;
    for e in nums.as_chunks::<8>().0 {
        let end = at.saturating_add(u32_at(e, 4) as usize).min(len);
        parts.push((u32_at(e, 0) as usize, &data[at..end]));
        at = end;
    }
    let Some(&(_, head)) = parts.first() else { return 1 };
    let k = book(head);
    if k.sheets.is_empty() { return 1; }
    let (mut left, mut cut, mut pool, mut j) = (cap, false, Pool::default(), Json::new());
    pool.font((370, 0, 0, (100, 100)));
    pool.xf((0, 0, 0, NO_FILL, [0; 4], 0, 0, [0; 3]));
    j.raw("{").k("sheets").raw("[");
    let mut done: HashSet<usize> = HashSet::new();   // 同じ流れを 2 度指すブックは、始めの 1 度だけ読む
    for (no, name) in &k.sheets {
        if !done.insert(*no) { continue; }
        match parts[1..].iter().find(|p| p.0 == *no) {
            Some(p) => sheet(*no, name, p.1, &k, &mut pool, &mut left, &mut cut, &mut j),
            None => cut = true,
        }
    }
    j.raw("]").k("cut").raw(if cut { "true" } else { "false" }).k("xfs").raw("[");
    for (f, a, flags, fill, l, font, span, space) in &pool.xfs {
        let (id, units) = (f & 0xFF_FFFF, (f >> 24) as usize);
        let code = k.fmts.get(&id).map_or("General", |s| s);
        j.sep().raw("[");
        if units > 0 { j.str(&units_of(code, units - 1)); } else { j.str(code); }
        j.sep().num(*a as f64).sep();
        if *l == [0; 4] { j.raw("0"); } else { j.raw("["); for v in l { j.sep().num(*v as f64); } j.raw("]"); }
        j.sep().num(*font as f64).sep().num(if *fill == NO_FILL { -1.0 } else { *fill as f64 }).sep().num(*flags as f64).sep().num(*span as f64);
        for &v in space { j.sep().num(v as f64); }
        j.raw("]");
    }
    j.raw("]").k("fonts").raw("[");
    for (s, f, color, (sx, sy)) in &pool.fonts {
        let face = k.faces.get(&(*f as u32));
        j.sep().raw("[").str(face.map_or("", |f| &f.name)).sep().num(*s as f64 * PT * *sy as f64 / 100.0).sep().num(face.is_some_and(|f| f.bold) as u8 as f64).sep().num(face.is_some_and(|f| f.italic) as u8 as f64).sep().num(*color as f64).sep().num(*sx as f64 / *sy as f64).raw("]");
    }
    j.raw("]}");
    set_result(j.s.into_bytes());
    0
}}
