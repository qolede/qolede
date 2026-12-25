// =================================================================================================
// 【追加 0.11991】三四郎 8 以降のブック (.jsd・.jst) を読む。作者の依頼 (2026-12-24)「花子、三四郎などのファイルを表示可能に」。
// 形式は公開されていないので、実物のバイト列を調べて決めた (並びの説明は docs/formats/sanshiro-jsd.md)。
//
// 複合文書 (OLE) の中の「Book」(書式・書体・シートの名前) と「WorkSheet1」… (シート 1 枚ずつ) を読む。どちらも
//   [種類 u16][長さ u16 (この 4 バイトを含む)][中身] の並びで、数はリトルエンディアン、文字は UTF-16LE。
// 値は、三四郎が最後に計算した結果をそのまま出す (計算し直さない)。
// 結果の形は Lotus 1-2-3 (lotus.rs) とそろえ、src/office-core/old-docs.ts が表の模型にする。
// =================================================================================================
use std::collections::{HashMap, HashSet};
use crate::jsutil::Json;
use crate::{bytes, set_result};

const COLS: usize = 16384;       // 列の数の上限 (これより右のセル・線は読まない)
const PT: f64 = 72.0 / 2540.0;   // 0.01 mm → pt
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
/// ブックの共通の部分。fmts: 表示形式、align: そろえ (1 左・2 右・3 中央)、faces: 書体、looks: 字の見た目 (大きさ 0.01 mm、書体の番号。0 は標準)
#[derive(Default)]
struct Book { fmts: HashMap<u32, String>, align: HashMap<u32, u8>, faces: HashMap<u32, Face>, looks: HashMap<u32, (usize, usize)>, sheets: Vec<(usize, String)> }

/// 表示形式の文字を Excel の書き方にする。年 (和暦) は jj、元号つきは gjj と書いてあり、標準は [L;General]
fn code(f: &str) -> String {
    if f.contains("General") { return "General".into(); }
    f.replace("jj", "ee")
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
            0x13 if d.len() >= 6 => { k.align.insert(id, match d[5] { 1 => 1, 2 => 3, 3 => 2, _ => 0 }); }
            0x14 if d.len() >= 8 => { k.looks.insert(id, (u16_at(d, 4), u16_at(d, 6))); }
            _ => {}
        }
    }
    k
}

/// セルの値
enum Val<'a> { Num(f64), Text(&'a [u8]), Err, Blank }
/// セル 1 つ。runs: 字の見た目の続き ([見た目の番号 u32][始めの字 u16][終わりの字 u16] の並び)
struct Cell<'a> { val: Val<'a>, fmt: u32, align: u8, runs: &'a [u8], line: [u8; 4] }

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
    let mut c = Cell { val, fmt: 0, align: 0, runs: &[], line: [0; 4] };
    for (t, s) in Recs::new(&d[8 + n..]) {
        match t {
            // 文字: 先頭の 1 字は、そろえの印 (' 左、^ 中央、" 右)
            1 if kind == 5 && s.len() >= 2 => {
                if c.align == 0 { c.align = match s[0] { b'^' => 3, b'"' => 2, _ => 1 }; }
                c.val = Val::Text(&s[2..]);
            }
            2 => c.fmt = u32_at(s, 0),
            6 => c.runs = s,
            8 => if let Some(&a) = k.align.get(&u32_at(s, 0)) && a != 0 { c.align = a; },
            _ => {}
        }
    }
    Some(c)
}

/// 書体と書式の番号を配る所
#[derive(Default)]
struct Pool { fonts: Vec<(usize, usize)>, fseen: HashMap<(usize, usize), usize>, xfs: Vec<(u32, u8, [u8; 4], usize)>, xseen: HashMap<(u32, u8, [u8; 4], usize), usize> }
impl Pool {
    fn font(&mut self, f: (usize, usize)) -> usize {   // (大きさ、書体の番号) の番号
        let Pool { fonts, fseen, .. } = self;
        *fseen.entry(f).or_insert_with(|| { fonts.push(f); fonts.len() - 1 })
    }
    fn xf(&mut self, x: (u32, u8, [u8; 4], usize)) -> usize {   // 書式の番号
        let Pool { xfs, xseen, .. } = self;
        *xseen.entry(x).or_insert_with(|| { xfs.push(x); xfs.len() - 1 })
    }
}

/// 罫線を 1 本、セルの辺に付ける。横線 (up) は「行の上の境目・始めの列・終わりの列」、縦線は「列の左の境目・始めの行・終わりの行」。
/// 境目の手前のセルの下 (右) の辺に付ける (手前が無い 0 番だけは、後ろのセルの上 (左))。セルの残りの数 left か、広げる回数の残り room が尽きたら false
fn rule<'a>(d: &[u8], up: bool, cells: &mut HashMap<(usize, usize), Cell<'a>>, left: &mut usize, room: &mut usize) -> bool {
    let (at, a, z) = (u16_at(d, 0), u16_at(d, 2), u16_at(d, 4));
    let (pos, side) = match (at, up) { (0, true) => (0, 2), (0, false) => (0, 0), (_, true) => (at - 1, 3), (_, false) => (at - 1, 1) };
    for i in a..=z.max(a) {
        let key = if up { (pos, i) } else { (i, pos) };
        if key.1 >= COLS { break; }
        if *room == 0 { return false; }
        *room -= 1;
        if !cells.contains_key(&key) {
            if *left == 0 { return false; }
            *left -= 1;
        }
        cells.entry(key).or_insert(Cell { val: Val::Blank, fmt: 0, align: 0, runs: &[], line: [0; 4] }).line[side] = 1;
    }
    true
}

/// シート 1 枚を JSON にする。left: 読めるセルの残りの数、cut: 全部は読めなかった
fn sheet(name: &str, b: &[u8], k: &Book, pool: &mut Pool, left: &mut usize, cut: &mut bool, j: &mut Json) {
    let mut cells: HashMap<(usize, usize), Cell> = HashMap::new();
    let (mut size, mut face, mut defw, mut defh) = (370usize, 0usize, 1120usize, 140usize);
    let (mut cols, mut heights, mut hidden, mut lines): (Vec<(usize, usize, usize)>, Vec<(usize, usize, u32)>, Vec<(usize, usize)>, Vec<(bool, &[u8])>) = Default::default();
    let span = |d: &[u8]| (u16_at(d, 0), u16_at(d, 2).max(u16_at(d, 0)));
    let mut it = Recs::new(b);
    for (t, d) in it.by_ref() {
        match t {
            0x08 => defw = u32_at(d, 0) as usize,
            0x09 => defh = u32_at(d, 0) as usize,
            0x0F => { size = (u32_at(d, 0) as usize).clamp(1, 65535); face = u16_at(d, 4); }
            0x20 => for e in d.as_chunks::<8>().0 { let (a, z) = span(e); if a < COLS { cols.push((a, z.min(COLS - 1), u32_at(e, 4) as usize)); } },
            0x28 => for e in d.as_chunks::<8>().0 { let (a, z) = span(e); heights.push((a, z, u32_at(e, 4))); },
            0x2F if d.len() >= 4 => hidden.push(span(d)),
            0x30 | 0x31 if d.len() >= 6 => lines.push((t == 0x30, d)),
            0x1000 if d.len() >= 8 => {
                let (c, r) = (u16_at(d, 4), u16_at(d, 6));
                if c >= COLS { continue; }
                let Some(v) = cell(d, k) else { continue };
                if matches!(v.val, Val::Blank) { continue; }   // 見た目だけのセルは持たない (罫線は別の記録)
                if *left == 0 { *cut = true; break; }
                *left -= 1;
                cells.insert((r, c), v);
            }
            _ => {}
        }
    }
    if !it.ok { *cut = true; }
    let mut room = RULED;
    for (up, d) in lines { if !rule(d, up, &mut cells, left, &mut room) { *cut = true; break; } }
    let base = size as f64 * PT;   // 標準の字の大きさ (pt)
    let font = |id: u32, pool: &mut Pool| {   // 字の見た目の番号 → 書体の番号 (大きさ・書体が 0 のものはシートの標準)
        let (s, f) = k.looks.get(&id).copied().unwrap_or((0, 0));
        pool.font((if s == 0 { size } else { s }, if f == 0 { face } else { f }))
    };
    let plain = pool.font((size, face));
    // 幅は半角の字数 × 100、標準の高さは字の大きさに対する %、行ごとの高さは、最上位のビットがあれば自動で決まった 0.01 mm、無ければ %
    j.sep().raw("{").k("name").str(name).k("pt").num(base).k("defw").num(defw as f64 / 100.0).k("defh").num(defh as f64 / 100.0 * base).k("cols").raw("[");
    for (a, z, w) in cols { j.sep().raw("[").num(a as f64).sep().num(z as f64).sep().num(w as f64 / 100.0).raw("]"); }
    j.raw("]").k("heights").raw("[");
    for (a, z, h) in heights {
        let pt = if h >> 31 != 0 { (h & 0x7FFF_FFFF) as f64 * PT } else { h as f64 / 100.0 * base };
        j.sep().raw("[").num(a as f64).sep().num(z as f64).sep().num(pt).raw("]");
    }
    j.raw("]").k("hidden").raw("[");
    for (a, z) in hidden { j.sep().raw("[").num(a as f64).sep().num(z as f64).raw("]"); }
    j.raw("]").k("cells").raw("[");
    let mut order: Vec<(&(usize, usize), &Cell)> = cells.iter().collect();
    order.sort_unstable_by_key(|c| *c.0);
    for (&(r, c), v) in order {
        let runs: Vec<(u32, usize, usize)> = v.runs.as_chunks::<8>().0.iter().map(|e| (u32_at(e, 0), u16_at(e, 4), u16_at(e, 6))).collect();
        let f = if runs.len() == 1 && runs[0].1 == 0 { font(runs[0].0, pool) } else { plain };   // セルの全部にかかる見た目
        let x = pool.xf((v.fmt, v.align, v.line, f));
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
    j.raw("]}");
}

/// 三四郎のブックを読む。nums: [流れの番号, 長さ] (u32) の並びで、始めが Book (番号 0)、続きが WorkSheetN。data はその順につないだもの。cap: セルの数の上限。
/// 結果 (JSON): { cut, sheets: [{ name, pt: 標準の字の大きさ, defw: 標準の幅 (半角の字数), defh: 標準の高さ pt, cols: [[始め, 終わり, 幅]], heights: [[始め, 終わり, pt]],
///   hidden: [[始め, 終わり]] (隠した行), cells: [[行, 列, 書式, 値, 文字の続き?]] }], xfs: [[表示形式, そろえ, [左, 右, 上, 下] か 0, 書体]], fonts: [[名前, 大きさ pt, 太字, 斜体]] }。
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
    pool.font((370, 0));
    pool.xf((0, 0, [0; 4], 0));
    j.raw("{").k("sheets").raw("[");
    let mut done: HashSet<usize> = HashSet::new();   // 同じ流れを 2 度指すブックは、始めの 1 度だけ読む
    for (no, name) in &k.sheets {
        if !done.insert(*no) { continue; }
        match parts[1..].iter().find(|p| p.0 == *no) {
            Some(p) => sheet(name, p.1, &k, &mut pool, &mut left, &mut cut, &mut j),
            None => cut = true,
        }
    }
    j.raw("]").k("cut").raw(if cut { "true" } else { "false" }).k("xfs").raw("[");
    for (f, a, l, font) in &pool.xfs {
        j.sep().raw("[").str(k.fmts.get(f).map_or("General", |s| s)).sep().num(*a as f64).sep();
        if *l == [0; 4] { j.raw("0"); } else { j.raw("["); for v in l { j.sep().num(*v as f64); } j.raw("]"); }
        j.sep().num(*font as f64).raw("]");
    }
    j.raw("]").k("fonts").raw("[");
    for (s, f) in &pool.fonts {
        let face = k.faces.get(&(*f as u32));
        j.sep().raw("[").str(face.map_or("", |f| &f.name)).sep().num(*s as f64 * PT).sep().num(face.is_some_and(|f| f.bold) as u8 as f64).sep().num(face.is_some_and(|f| f.italic) as u8 as f64).raw("]");
    }
    j.raw("]}");
    set_result(j.s.into_bytes());
    0
}}
