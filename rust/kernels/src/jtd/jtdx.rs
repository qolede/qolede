// =================================================================================================
// 【追加 0.9861】一太郎 2004 以降の書式付きの本文 (src/office-core/jtdx.ts の parseBlocks・pageSetup・headerTexts・frames・footnotes・
//   background・textBoxes・fonts) を Rust に移した所。段落・表・罫線の行・セルの縦の結合・文字の書式の見た目・用紙・柱・枠・文字枠・
//   脚注・背景・書体の表を読み、JS が JSON.parse で受け取れる JSON にして返す。JS (jtdx.ts) は JSON を物にし、表の行と段落の
//   つながり (rule・paragraphs) を作り直すだけ。読み方を直すのはこのファイルだけ。
//   移す前の TypeScript は tests/unit/ref/jtdx-ts.ts (0.9370 まで) に凍結し、tests/unit/wasm-kernels-9861.test.ts と
//   tests/unit/jtd-compare.ts が同じ結果か (段落と行のつながりまで) を比べる。
// 読み方の元: ezpzfile/ezpzfile-jtd (https://github.com/ezpzfile/ezpzfile-jtd) の engine/crates/ezpzjtd-core/src/{ssmg,text,style,doc,page,frames}.rs と
//   形式資料 docs/spec/JTD-FORMAT.md (jtdx.ts が 0.260 から移してきたもの)。Copyright (c) 2026 EZPZ File (https://ezpzfile.com) — MIT License
//   (同梱のオープンソースの表は起動画面の 02-start-screen.html)。
// 文字は UTF-16 の単位のまま扱い (JS の文字列と同じ。片方だけのサロゲートも残す)、JSON の \uXXXX で JS に渡す。
// 数の文字は jsutil.rs の String(数) と同じ書き方 (JSON.parse で同じ値に戻る)。NaN になりうるのは表の幅だけで、null で渡す
// =================================================================================================
use crate::base::jsutil::{js_num_push, js_ws};
use crate::jtd::scan::{be32 as be32u, pieces, spans_of, subs, tokens_of};

fn be16(b: &[u8], o: usize) -> Option<u32> { if o + 2 <= b.len() { Some((b[o] as u32) << 8 | b[o + 1] as u32) } else { None } }   // 位置 o の 16 ビット (ビッグエンディアン)。足りなければ None
fn be32(b: &[u8], o: usize) -> Option<u32> { be32u(b, o as u64).map(|v| v as u32) }   // 位置 o の 32 ビット (ビッグエンディアン)。足りなければ None
fn to_units(b: &[u8]) -> Vec<u16> { b.as_chunks::<2>().0.iter().map(|c| (c[0] as u16) << 8 | c[1] as u16).collect() }   // ビッグエンディアンの 16 ビットずつの並びにする (UTF-16 の列)
fn hex2(o: &mut String, v: u32) { const H: &[u8; 16] = b"0123456789abcdef"; o.push(H[(v >> 4 & 15) as usize] as char); o.push(H[(v & 15) as usize] as char); }   // 1 バイトを 16 進 2 桁で足す
/// colorrefHex (00 BB GG RR → #rrggbb)
fn rgb(c: u32) -> String { let mut s = String::with_capacity(7); s.push('#'); hex2(&mut s, c & 255); hex2(&mut s, (c >> 8) & 255); hex2(&mut s, (c >> 16) & 255); s }
/// Math.round
fn jsround(x: f64) -> f64 { if !x.is_finite() { return x; } let f = x.floor(); if x - f >= 0.5 { f + 1.0 } else { f } }

// ---- JSON を書く道具
pub(crate) struct J(pub(crate) Vec<u8>);   // JSON の文字を溜める所
impl J {
    pub(crate) fn s(&mut self, t: &str) { self.0.extend_from_slice(t.as_bytes()); }   // 文字列をそのまま足す
    pub(crate) fn num(&mut self, v: f64) { if v.is_nan() { self.s("null"); return; } let mut t = String::new(); js_num_push(&mut t, v); self.s(&t); }   // 数を JS の JSON と同じ書き方で足す (NaN は null)
    pub(crate) fn int(&mut self, v: i64) { self.s(&v.to_string()); }   // 整数を足す
    pub(crate) fn b(&mut self, v: bool) { self.s(if v { "true" } else { "false" }); }   // 真偽を足す
    /// UTF-16 の単位の並びを JSON の文字列に (サロゲートは \uXXXX のまま。JSON.parse が元の単位に戻す)
    pub(crate) fn u16s(&mut self, u: &[u16]) {
        self.0.push(b'"');
        for &c in u {
            match c {
                0x22 => self.s("\\\""),
                0x5c => self.s("\\\\"),
                0..=0x1f | 0xd800..=0xdfff => { self.s(&format!("\\u{c:04x}")); }
                0x20..=0x7f => self.0.push(c as u8),
                _ => { let ch = char::from_u32(c as u32).unwrap(); let mut buf = [0u8; 4]; self.0.extend_from_slice(ch.encode_utf8(&mut buf).as_bytes()); }
            }
        }
        self.0.push(b'"');
    }
    pub(crate) fn str(&mut self, t: &str) { let u: Vec<u16> = t.encode_utf16().collect(); self.u16s(&u); }   // 文字列を JSON の引用符つきで足す
    pub(crate) fn ostr(&mut self, t: &Option<String>) { match t { Some(x) => self.str(x), None => self.s("null") } }   // 文字列か null を足す
    pub(crate) fn oint(&mut self, v: Option<i64>) { match v { Some(x) => self.int(x), None => self.s("null") } }   // 整数か null を足す
}

// ---- 2. 文字の書式 (書式の同じ範囲と、字の位置からその字の書式を引く所)
struct Styles { spans: Vec<(u64, u64, u32)>, states: Vec<Vec<(u32, u32)>> }   // 文字の書式の表 (範囲ごとの書式の番号と、番号ごとの書式の値)
impl Styles {
    fn new() -> Self { Styles { spans: Vec::new(), states: Vec::new() } }   // 空の書式表を作る
    fn add(&mut self, b: &[u8], unit_count: u64, offset: u64) {   // 書式の範囲の表 (バイト列 b) を読んで足す (offset は字の位置のずれ)
        let (sp, st) = spans_of(b, unit_count, offset);
        let base = self.states.len() as u32;
        self.states.extend(st);
        self.spans.extend(sp.into_iter().map(|(s, l, k)| (s, l, k + base)));
    }
    fn of(b: &[u8], n: u64) -> Self { let mut s = Styles::new(); s.add(b, n, 0); s }   // 1 つの塊だけから書式の範囲の表を作る
    /// styleMap の at (範囲の並びを二分探索する)
    fn at(&self, unit: i64) -> Option<&Vec<(u32, u32)>> {
        let (mut lo, mut hi) = (0usize, self.spans.len());
        while lo < hi {
            let m = (lo + hi) >> 1;
            if (self.spans[m].0 + self.spans[m].1) as i64 <= unit { lo = m + 1; } else { hi = m; }
        }
        match self.spans.get(lo) { Some(s) if s.0 as i64 <= unit => Some(&self.states[s.2 as usize]), _ => None }
    }
}
fn get(m: Option<&Vec<(u32, u32)>>, id: u32) -> Option<u32> { m.and_then(|m| m.iter().find(|e| e.0 == id).map(|e| e.1)) }   // 書式 m の属性番号 id の値

/// 文字の書式の見た目 (charStyle)
#[derive(Clone, PartialEq, Default)]
struct Look { bold: bool, italic: bool, size_pt: Option<f64>, font: Option<u32>, underline: Option<u32>, color: Option<u32>, baseline: Option<i32>, emphasis: Option<bool>, sx: Option<u32>, sy: Option<u32>, cst: Option<u32>, spacing: Option<i32>, spacing_rel: Option<i32>, shift_pct: Option<i32>, shift_mm: Option<i32>, strike: Option<u32>, ul_color: Option<u32>, reverse: bool, boxed: Option<u32>, shade: Option<String> }   // 【追加 0.12491】cst: 文字スタイルの番号 (/TextLayoutStyle)   // 【追加 0.12681】spacing_rel: 字間 (字の大きさの 1/1024)、shift_pct・shift_mm: 上下の位置 (字の大きさの %・1/100 mm。正が下)
const ATTR_ON: u32 = 0x8000_0000;
fn flag_on(flags: u32, shift: u32) -> bool { flags & ATTR_ON != 0 && !((flags >> shift) & 3).is_multiple_of(3) }   // 属性の旗が立っていて、shift の位置の 2 ビットが 0・3 以外か
fn char_style(raw: Option<&Vec<(u32, u32)>>) -> Look {   // 文字の属性の表 (番号, 値) から Look (太字・斜体・大きさ pt・書体・下線・色・基準線・圏点・縦横の倍率) を作る。属性が有効の印 (ATTR_ON) が無ければ何も読まない
    let mut s = Look::default();
    let Some(raw) = raw else { return s; };
    let flags = get(Some(raw), 20).unwrap_or(0);
    let on = flags & ATTR_ON != 0;
    let g = |k: u32| if on { get(Some(raw), k) } else { None };
    if on && flags & 8 != 0 { s.reverse = true; }   // 【追加 0.18161】反転 (字の後ろを字の色で塗り、字を白で描く)
    // 【追加 0.18161】旗のビット 7 = 字の囲み線。id 13 のビット 12〜15 = 線の種類 (1 細線・2 太線・3 と 7 はほかの線)
    if on && flags & 0x80 != 0 { let k = g(13).filter(|&v| v != 0xffff).map_or(0, |v| (v >> 12) & 15); s.boxed = Some(k.max(1)); }
    if on { s.shade = cell_shade(Some(raw)); }   // 【追加 0.18161】字の網かけ (欄と同じ番号 12・16)
    if flag_on(flags, 26) { s.bold = true; }
    if flag_on(flags, 28) { s.italic = true; }
    if let Some(size) = g(2) && size > 0 { s.size_pt = Some(pt_of(size as f64)); }
    if let Some(f) = g(3) && f != 0xffff { s.font = Some(f); }
    if let Some(ul) = g(13) && ul & 0xff != 0 && ul != 0xffff && flags & 0x10 != 0 { s.underline = Some(ul); }   // 【変更 0.12691】下の 1 バイトが 0 の値 (0x100・0x700・0x1000) は線が無い
    // 【追加 0.12751】id 13 のビット 8〜11 = 取り消し線の種類 (1 実線・2 と 3 太線・7 二重線ほか)。旗の 0x40 が立つときだけ
    if let Some(v) = g(13) && v != 0xffff && flags & 0x40 != 0 && (v >> 8) & 15 != 0 { s.strike = Some((v >> 8) & 15); }
    // 【追加 0.12791】id 16 = 下線の色 (00BBGGRR)。0 と FFFFFFFF は指定なし (字の色で引く)。一太郎の PDF で、字の色と違う下線の色が合った
    if let Some(c) = g(16) && s.underline.is_some() && c != 0xffff_ffff && c != 0 { s.ul_color = Some(c); }
    // 【変更 0.18161】属性が有効で id 15 があれば字の指定が勝つ。0 は黒 (段落・文字のスタイルの色を打ち消す)。FFFFFFFF は指定なし
    if let Some(c) = g(15) && c != 0xffff_ffff { s.color = Some(c & 0xff_ffff); }   // 上の 1 バイトは色に出ないので落とす (同じ色の続きを 1 つにする)
    if let Some(bl) = g(19) && flags & 0x1000 != 0 { let v = if bl & 0x8000 != 0 { (bl & 0xffff) as i32 - 0x10000 } else { (bl & 0xffff) as i32 }; if v != 0 { s.baseline = Some(v); } }
    // 【追加 0.12681】id 19 = 上下の位置。単位は旗のビット 12〜13 (1 = 字の大きさの %、2 = 1/100 mm)。正の値が下。±200 まで
    if let Some(v) = g(19) && v != 0 && v < 0xffff { let v = s16(v as u16).clamp(-200, 200); match (flags >> 12) & 3 { 1 => s.shift_pct = Some(v), 2 => s.shift_mm = Some(v), _ => {} } }
    // 【追加 0.14351】旗のビット 10〜11 = 3 で倍率のある字は上付き。上下の位置の指定が無ければ、字の大きさの 45% 上げる (一太郎の PDF では約 0.4〜0.5 字)。下付き (値 1) は基準線のまま
    if on && (flags >> 10) & 3 == 3 && g(5) == Some(50) && s.shift_pct.is_none() && s.shift_mm.is_none() { s.shift_pct = Some(-45); }
    if flags & ATTR_ON != 0 && ((flags >> 24) & 3) >= 2 { s.emphasis = Some(true); }   // 【変更 0.12801】3 も字の上の点 (一太郎の PDF の 37 か所)。2 は見本に無い
    let (sx, sy) = (g(4), g(5));
    if let Some(v) = sx && v > 0 && v != 100 && v <= 400 { s.sx = Some(v); }
    if let Some(v) = sy && v > 0 && v != 100 && v <= 400 { s.sy = Some(v); }
    // 【追加 0.12631】id 18 = 字間 (符号付き 16 ビット)。0 と FFFF は指定なし
    // 【変更 0.12681】単位は旗のビット 8〜9: 2 = 1/100 mm (spacing)、1 = 字の大きさの 1/1024 (spacing_rel)、0 = 指定なし
    if let Some(v) = g(18) && v != 0 && v < 0xffff { let v = s16(v as u16); match (flags >> 8) & 3 { 2 if v.abs() <= 2000 => s.spacing = Some(v), 1 if v.abs() <= 2048 => s.spacing_rel = Some(v), _ => {} } }
    // 【追加 0.12491】id 1 = 文字スタイルの番号 (0xFFFF は無し)。属性が有効の印の無いときの id 1 は別の値なので読まない
    if let Some(c) = g(1) && c != 0xffff { s.cst = Some(c); }
    s
}
fn w_look(j: &mut J, s: &Look) {   // Look を JSON にする (既定の値は鍵ごと出さない)
    j.s("{");
    let mut first = true;
    let mut key = |j: &mut J, k: &str| { if !first { j.s(","); } first = false; j.s("\""); j.s(k); j.s("\":"); };
    if s.bold { key(j, "bold"); j.s("true"); }
    if s.italic { key(j, "italic"); j.s("true"); }
    if let Some(v) = s.size_pt { key(j, "sizePt"); j.num(v); }
    if let Some(v) = s.font { key(j, "font"); j.int(v as i64); }
    if let Some(v) = s.underline { key(j, "underline"); j.int(v as i64); }
    if let Some(v) = s.color { key(j, "color"); j.str(&rgb(v)); }
    if let Some(v) = s.baseline { key(j, "baseline"); j.int(v as i64); }
    if let Some(v) = s.emphasis { key(j, "emphasis"); j.s(if v { "\"over\"" } else { "\"under\"" }); }
    if let Some(v) = s.sx { key(j, "scaleX"); j.int(v as i64); }
    if let Some(v) = s.sy { key(j, "scaleY"); j.int(v as i64); }
    if let Some(v) = s.cst { key(j, "cst"); j.int(v as i64); }
    if let Some(v) = s.spacing { key(j, "spacing"); j.int(v as i64); }
    if let Some(v) = s.spacing_rel { key(j, "spacingRel"); j.int(v as i64); }
    if let Some(v) = s.shift_pct { key(j, "shiftPct"); j.int(v as i64); }
    if let Some(v) = s.shift_mm { key(j, "shiftMm"); j.int(v as i64); }
    if let Some(v) = s.strike { key(j, "strike"); j.int(v as i64); }
    if let Some(v) = s.ul_color { key(j, "ulColor"); j.str(&rgb(v)); }
    if s.reverse { key(j, "reverse"); j.s("true"); }
    if let Some(v) = s.boxed { key(j, "boxed"); j.int(v as i64); }
    if let Some(v) = &s.shade { key(j, "shade"); j.str(v); }
    j.s("}");
}
/// セルの網掛け (cellShade)
fn cell_shade(m: Option<&Vec<(u32, u32)>>) -> Option<String> {
    if m.is_none() || get(m, 20).unwrap_or(0) & 0x8000_0000 == 0 { return None; }
    // 【変更 0.18161】色 (16) が無いときは黒を薄める (PDF の塗りの色と合った)
    let (pct, c) = (get(m, 12)?, get(m, 16).unwrap_or(0));
    if pct == 0 || pct > 100 || c > 0xffffff { return None; }
    let mix = |v: u32| 255 - ((255 - v) * pct + 50) / 100;
    let mut s = String::from("#");
    for v in [c & 255, (c >> 8) & 255, (c >> 16) & 255] { hex2(&mut s, mix(v)); }
    Some(s)
}

// ---- 3. 本文の分解の物 (jtdx.ts の型と同じ)
#[derive(Clone)]
struct Run { text: Vec<u16>, style: Look, ruby: Option<Vec<u16>>, inline: bool, anchor: Option<u32>, line_break: bool, hard: bool, fit: Option<u32>, note: bool, tcy: bool, leader: Option<u32>, page: u32 }   // 書式の同じ文字の並び 1 つ (ふりがな・図の目印・改行・均等割り付け・注・縦中横・タブの点線も)
impl Run {
    fn plain(text: Vec<u16>, style: Look, inline: bool) -> Self { Run { text, style, ruby: None, inline, anchor: None, line_break: false, hard: false, fit: None, note: false, tcy: false, leader: None, page: 0 } }   // 書式 style の字の並び text だけの Run を作る (ほかの指定は無し)
}
#[derive(Clone)]
struct Indent { mm: bool, l: i32, r: i32, fl: i32, fr: i32 }   // 段落の字下げ (mm か字の数か・左右・1 行目の左右)
#[derive(Clone)]
struct Feed { kind: u32, value: u32, raw: Option<Vec<u16>>, wrap: Option<Option<(u32, u32)>> }   // 行送りの指定 (種類・値・元の並び)
#[derive(Clone)]
struct Para { at: i64, align: &'static str, indent: Option<Indent>, feed: Option<Feed>, pbb: bool, runs: Vec<Run>, free: bool, boxed: Option<bool>, rule: Option<Option<usize>>, page_breaks: Option<u32>, pst: Option<u32>, wrap: bool, page: u32, br_pt: Option<f64>, sp: (u32, u32), grid: (u32, u32), tabs: Vec<u32> }   // 段落 1 つ (tabs は行の書式 0x2A のタブ位置 (1/100 mm、左の余白から)、sp は段落の前と後のあき (1/100 mm)、br_pt は段落の終わりの改行の印の字の大きさ (字のある段落で指定が無ければ 0)、pst は段落スタイルの番号、wrap は次の行へ続くセルの行)
fn new_para() -> Para { Para { at: 0, align: "left", indent: None, feed: None, pbb: false, runs: Vec::new(), free: false, boxed: None, rule: None, page_breaks: None, pst: None, wrap: false, page: 0, br_pt: None, sp: (0, 0), grid: (0, 0), tabs: Vec::new() } }   // 既定の段落 (左そろえ・字下げなし) を作る
struct Rule { style: u32, a: u32, b: u32, dist: u32 }   // 罫線 1 本 (線の形・始まりと終わりの位置・行からの距離)
#[derive(Clone, Copy, Default)]
struct Kind { up: u32, down: u32, mid: u32, below: u32, next_mid: u32, next_below: u32, b_up: u32, b_down: u32 }   // 表の字 1 つの、上・下・中・下側などの罫線の種類の番号
#[derive(Clone, Default)]
struct KindC { up: Option<String>, down: Option<String>, mid: Option<String>, below: Option<String>, next_mid: Option<String>, next_below: Option<String>, b_up: Option<String>, b_down: Option<String> }   // Kind と同じ所の罫線の色 (None は黒)
struct Lines { verticals: Vec<(i64, bool, bool, u32, u32, Option<String>, Option<String>)>, below: Vec<(i64, i64, u32, Option<String>)>, middle: Vec<(i64, i64, u32, Option<String>)> }   // 表の罫線を線でまとめたもの (縦・下・中)
struct Cell { left: u32, right: u32, paragraphs: Vec<usize>, shade: Option<String>, align: Option<&'static str>, up: bool, rows: Option<u32> }   // 表のセル 1 つ (左右の位置・段落・塗り・揃え・上のセルの続きか・またぐ行の数)
struct Row { at: i64, cells: Vec<Cell>, x0: u32, rules: Vec<Rule>, width: Option<u32>, feed: Option<Feed>, ruled: bool, lines: Option<Lines>, pst: Option<u32>, page: u32, br_pt: Option<f64>, grid: u32 }   // 表の行 1 つ (grid は行の書式 0x02 の 1 行の字数。無ければ 0。br_pt は行の終わりの印の字の大きさ、セル・左端・罫線・幅・行送り)
struct Table { width: f64, rows: Vec<usize>, pbb: bool, page_breaks: Option<u32> }   // 表 1 つ (幅・行・前で改ページするか)
#[derive(Clone, Copy)]
enum Blk { P(usize), T(usize) }   // 本文の並びの 1 つ (P 段落の番号・T 表の番号)

/// 字の書式を引く所 (footnotes は本文の途中から組み立てるので、位置をずらして引く)
struct At<'a> { st: &'a Styles, off: i64 }
impl<'a> At<'a> { fn at(&self, u: i64) -> Option<&'a Vec<(u32, u32)>> { self.st.at(u + self.off) } }

struct LineMark { starts: Vec<i64>, end: i64, pages: Vec<i64>, part: bool }   // 行の始まりの位置と、本文の終わり。【追加 0.12201】pages: 2 枚目からの用紙の、最初の行の始まり (/PageMark)

/// buildBlocks の結果
struct Graph { paras: Vec<Para>, rows: Vec<Row>, tables: Vec<Table>, blocks: Vec<Blk>, tab_mm: Option<f64>, line_mark: bool, page_mark: Option<i64>, page_styles: Vec<u8>, late_styles: Vec<u8>, page_segs: Vec<u8>, pitches: Vec<(u32, u32, u32, u8)>, cols: Option<u32>, sec_cols: Vec<(usize, u32)>, tail: u8 }

const ALIGNS: [&str; 4] = ["left", "center", "right", "distribute"];
/// 【変更 0.12111】1/100 mm の字の大きさ → pt。0.5 pt 刻みの値の近く (0.06 pt 以内。10.5 pt は 370〜372) はその値、ほかは 0.01 pt まで
/// (380 = 10.77 pt を 11 pt にすると、1 行 40 字で 4 mm 長くなる)
fn pt_of(v: f64) -> f64 {
    let (pt, half) = (v / 35.2778, jsround(v / 35.2778 * 2.0) / 2.0);
    if (pt - half).abs() <= 0.06 { half } else { jsround(pt * 100.0) / 100.0 }
}
fn s16(v: u16) -> i32 { if v & 0x8000 != 0 { v as i32 - 0x10000 } else { v as i32 } }   // 16 ビットを符号つきにする
fn indent_from(v: &[u16]) -> Option<Indent> {   // 字下げの数の並びから Indent を作る。【変更 0.12431】全部 0 でも返す (段落スタイルの字下げを打ち消す。0.12421 までは None)
    if v.len() < 5 { return None; }
    let i = Indent { mm: v[0] == 1, l: s16(v[1]), r: s16(v[2]), fl: s16(v[3]), fr: s16(v[4]) };
    Some(i)
}
fn feed_from(v: &[u16]) -> Option<Feed> {   // 送りの数の並びから Feed を作る (読めなければ None)
    let pair = |k: u16, x: u16| if (1..=9).contains(&k) { Some((k as u32, x as u32)) } else { None };
    let raw = || v[..v.len().min(4)].to_vec();
    if v.len() >= 4 {
        let first = pair(v[0], v[1]);
        if v[2] == 0 || v[2] == 255 { return first.map(|f| Feed { kind: 0, value: 0, raw: Some(raw()), wrap: Some(Some(f)) }); }
        if (1..=9).contains(&v[2]) { return Some(Feed { kind: v[2] as u32, value: v[3] as u32, raw: Some(raw()), wrap: Some(first) }); }
    }
    if !v.is_empty() && (1..=9).contains(&v[0]) { Some(Feed { kind: v[0] as u32, value: v.get(1).copied().unwrap_or(0) as u32, raw: Some(raw()), wrap: None }) } else { None }
}
fn parse_rules(v: &[u16]) -> (u32, Vec<Rule>) {   // 罫線の数の並びから (x0, 罫線 Rule の並び) を読む
    let x0 = v.get(2).copied().unwrap_or(0) as u32;
    let mut rules = Vec::new();
    let mut i = 3;
    while i + 1 < v.len() {
        if i + 3 < v.len() { rules.push(Rule { style: v[i] as u32, a: v[i + 1] as u32, b: v[i + 2] as u32, dist: v[i + 3] as u32 }); i += 4; }
        else { rules.push(Rule { style: v[i] as u32, a: 0, b: 0, dist: v[i + 1] as u32 }); i += 2; }
    }
    (x0, rules)
}
fn rule_kinds(at: &At, v0: i64, n: usize) -> Vec<(Kind, KindC)> {   // 罫線の属性 v0 から n 個ぶんを読み、各区間の線の種類 (2〜16) と色の組を並べて返す (次の区間まで読める時だけ次の値も読む)
    let gk = |u: i64, id: u32| match get(at.at(u), id) { Some(k) if (2..=16).contains(&k) => k, _ => 0 };
    let col = |u: i64, id: u32| match get(at.at(u), id) { Some(v) if v <= 0xffffff => Some(rgb(v)), _ => None };
    // 【追加 0.12921】下の横罫は字の書式の id 7 が 1 なら線なし。縦罫は id 4 が 1 なら線なし (id 4・5 がともに 1 の形を含む)
    let gv = |u: i64, id: u32| if get(at.at(u), 4) == Some(1) { 255 } else { gk(u, id) };
    let gb = |u: i64| if get(at.at(u), 7) == Some(1) || get(at.at(u), 8) == Some(0) { 255 } else { gk(u, 8) };   // 【追加 0.12881】下の横罫の線種 (id 8) が 0 なら線なし (255。描かない)
    let mut out = Vec::new();
    let mut i = 3usize;
    while i + 1 < n {
        let full = i + 3 < n;
        let u = v0 + i as i64;
        let k = Kind { up: gv(u, 1), down: gv(u, 2), mid: gk(u, 3), below: gb(u),
            next_mid: if full { gk(u + 2, 3) } else { 0 }, next_below: if full { gb(u + 2) } else { 0 }, b_up: if full { gv(u + 2, 1) } else { 0 }, b_down: if full { gv(u + 2, 2) } else { 0 } };
        let c = KindC { up: col(u, 15), down: col(u, 16), mid: col(u, 17), below: col(u, 20),
            next_mid: if full { col(u + 2, 17) } else { None }, next_below: if full { col(u + 2, 20) } else { None }, b_up: if full { col(u + 2, 15) } else { None }, b_down: if full { col(u + 2, 16) } else { None } };
        out.push((k, c));
        i += if full { 4 } else { 2 };
    }
    out
}
/// 【追加 0.14351】一太郎 7 の行の書式 0x90: 格子の 1 目盛りに 1 語。下の 4 ビットが 1 上半分の縦線・2 下半分の縦線・4 右の目盛りへの横線・8 行の下の横線。
/// 続く横線は 1 本にする。線が 1 つも無ければ None
fn grid_lines(v: &[u16], at: &At, v0: i64) -> Option<Lines> {
    let mut out = Lines { verticals: Vec::new(), below: Vec::new(), middle: Vec::new() };
    let push = |list: &mut Vec<(i64, i64, u32, Option<String>)>, x: i64, k: u32| match list.last_mut() { Some(p) if p.1 == x && p.2 == k => p.1 = x + 1, _ => list.push((x, x + 1, k, None)) };
    for (i, &w) in v.iter().enumerate() {
        let x = i as i64;
        // 【追加 0.14461】線の種類は 8F と同じく、その位置の字の書式の番号 1 (縦の上半分)・2 (下半分)・3 (中央の横線)・8 (下の横線)。2〜16 のほかは細線
        let kind = |id: u32| match get(at.at(v0 + i as i64), id) { Some(k) if (2..=16).contains(&k) => k, _ => 0 };
        if w & 3 != 0 { out.verticals.push((x, w & 1 != 0, w & 2 != 0, kind(1), kind(2), None, None)); }
        if w & 4 != 0 { push(&mut out.middle, x, kind(3)); }
        if w & 8 != 0 { push(&mut out.below, x, kind(8)); }
    }
    (!out.verticals.is_empty() || !out.middle.is_empty() || !out.below.is_empty()).then_some(out)
}
fn row_lines(x0: u32, rules: &[Rule], kinds: Option<&Vec<(Kind, KindC)>>) -> Option<Lines> {   // 行の罫線 (rules) を x0 から並べ、縦線・下線・中線の一覧 (Lines) にする (線が何も無ければ None)
    let mut out = Lines { verticals: Vec::new(), below: Vec::new(), middle: Vec::new() };
    let none = (Kind::default(), KindC::default());
    let mut c = x0 as i64 + 1;
    for (i, r) in rules.iter().enumerate() {
        let (k, kc) = kinds.and_then(|v| v.get(i)).unwrap_or(&none);
        let next = c + r.a as i64 + r.dist as i64 + 2;
        let v = if r.style >= 0x10 { r.style & 3 } else { 0 };
        if v != 0 { out.verticals.push((c, v & 1 != 0, v & 2 != 0, k.up, k.down, kc.up.clone(), kc.down.clone())); }
        if r.b >= 0x10 && r.b & 3 != 0 { out.verticals.push((c + r.a as i64 + 1, r.b & 1 != 0, r.b & 2 != 0, k.b_up, k.b_down, kc.b_up.clone(), kc.b_down.clone())); }
        let own = r.style & 12;
        let to_next = r.b & 12;
        let mut push = |bits: u32, x1: i64, x2: i64, km: u32, kb: u32, cm: &Option<String>, cb: &Option<String>| {
            if x2 <= x1 { return; }
            if bits & 8 != 0 { out.below.push((x1, x2, kb, cb.clone())); }
            if bits & 4 != 0 { out.middle.push((x1, x2, km, cm.clone())); }
        };
        if own != 0 && r.a > 0 { push(own, c, c + r.a as i64 + 1, k.mid, k.below, &kc.mid, &kc.below); }
        // 【変更 0.18171】長さ a がある項目の 2 つ目の横罫は、a の分の後ろ (c + a + 1) から引く (項目の位置から引くと、空くはずの字の所にも線が出る)
        if to_next != 0 { push(to_next, if r.a > 0 { c + r.a as i64 + 1 } else { c }, next, k.next_mid, k.next_below, &kc.next_mid, &kc.next_below); }
        else if own != 0 && r.a == 0 { push(own, c, next, k.mid, k.below, &kc.mid, &kc.below); }
        c = next;
    }
    if !out.verticals.is_empty() || !out.below.is_empty() || !out.middle.is_empty() { Some(out) } else { None }
}

/// 行の始まりの位置の表 (lineStarts)。形が合わなければ None
fn line_starts(b: &[u8], body_units: i64) -> Option<LineMark> {
    if b.len() < 2 { return None; }
    let tag = be16(b, 0)?;
    let head: usize = match tag { 0x0802 => 10, 0x0900..=0x0903 => 14, 0x0905 | 0x0906 | 0x0908 | 0x0909 | 0x090b | 0x090d | 0x090e | 0x0912 | 0x0913 => 18, _ => return None };
    if b.len() < head || !(b.len() - head).is_multiple_of(4) { return None; }
    let a = if head >= 14 { be32(b, head - 12).map(|v| v as i64) } else { None };
    // 【追加 0.12201】頭 18 バイトの形の u32 (14) = 一太郎が組み終えた最後の行。保存のとき途中までしか組んでいない文書では、その後ろの行は古いまま残り、
    // 本文と合わない (増分が 0 以下になる)。そのときは、組み終えた次の行の始まりまでを使い、残りは Qolédé が折り返す
    let done = if head == 18 { be32(b, 14).map(|v| (v as usize).saturating_add(2)) } else { None };
    let part = |mut starts: Vec<i64>, unit: i64| -> Option<LineMark> {
        starts.push(unit - 16);
        if let Some(n) = done && n >= 2 && n < starts.len() { starts.truncate(n); } else if a.is_none_or(|a| starts.len() as i64 - 1 > a) { return None; }
        if starts.len() < 2 { return None; }
        let end = *starts.last()?;
        Some(LineMark { starts, end, pages: Vec::new(), part: true })
    };
    let limit = body_units + 17;
    let mut starts = Vec::new();
    let mut unit: i64 = 16;
    let mut at = head;
    while at + 4 <= b.len() && unit < limit {
        let mut d = be16(b, at).unwrap_or(0) as i64;
        if d & 0x8000 != 0 { d -= 0x10000; }
        if unit + d > limit || d <= 0 { return part(starts, unit); }
        starts.push(unit - 16);
        unit += d;
        at += 4;
    }
    if unit == limit && !starts.is_empty() { Some(LineMark { starts, end: unit - 16, pages: Vec::new(), part: false }) } else { None }
}

/// 【追加 0.12201】/PageMark → 用紙ごとの (最初の行, 最後の行)。行の番号は /LineMark の行の順 (0 から)。
/// 頭の 12 バイトの後、用紙ごとの記録: u32 用紙の番号、u16 1 か 5、u16、u32 最初の行、u32 最後の行、… (後ろの長さは決まっていない)。
/// 次の記録は、番号が 1 つ大きく、最初の行が前の最後の行の次になる所
/// 【追加 0.12251】段組の文書は、段ごとに 1 つの記録になる。2 段目からは番号が前と同じで、u16 が 3 (7)
fn page_lines(b: &[u8]) -> Vec<(i64, i64, usize)> {   // 3 つ目は記録の始まり (バイト)
    let mut out: Vec<(i64, i64, usize)> = Vec::new();
    let mut at = 12usize;
    let mut sheet = -1i64;   // 今の用紙の番号
    while at + 16 <= b.len() {
        let w = |k: usize| be32(b, at + k).unwrap_or(0) as i64;
        let first = out.last().map_or(0, |p| p.1 + 1);
        let next = match be16(b, at + 4) { Some(1 | 5) => sheet + 1, Some(3 | 7) if sheet >= 0 => sheet, _ => -1 };
        if w(0) == next && w(8) == first && w(12) >= first - 1 { out.push((w(8), w(12), at)); sheet = next; at += 16; }
        else if out.is_empty() { break; }
        else { at += 2; }
    }
    out
}

/// 【追加 0.12201】/PageMark の行の記録 (用紙の最初と最後の行) から、標準の改行幅の行の (字の高さ, 行送り, 数) を数の多い順に返す (1/100 mm)。
/// 並びは u16 で … 行間 (6)、… 字の高さ (11)、00FF (12。標準の改行幅)、行送り (13) = 字の高さ + 行間。本文の行のある用紙だけを見る
fn page_pitches(b: &[u8], pages: &[(i64, i64, usize)], lines: i64) -> Vec<(u32, u32, u32, u8)> {   // 【変更 0.12211】4 つ目は用紙のスタイルの番号
    let mut out: Vec<(u32, u32, u32, u8)> = Vec::new();
    for (i, p) in pages.iter().enumerate().take_while(|(_, p)| p.0 < lines) {
        let end = pages.get(i + 1).map_or(b.len(), |n| n.2).min(p.2 + 84);
        let sty = b.get(p.2 + 6).copied().unwrap_or(0);
        let mut at = p.2 + 16;
        while at + 28 <= end {
            let w = |k: usize| be16(b, at + k * 2).unwrap_or(0);
            if w(12) == 0xff && w(11) > 0 && w(13) == w(11) + w(6) {
                match out.iter_mut().find(|x| x.0 == w(11) && x.1 == w(13) && x.3 == sty) { Some(x) => x.2 += 1, None => out.push((w(11), w(13), 1, sty)) }
                at += 28;
            } else { at += 2; }
        }
    }
    out.sort_by_key(|x| std::cmp::Reverse(x.2));
    out
}

/// buildBlocks を写したもの (状態は 1 つの構造体に持つ)
struct B<'a> {
    at: At<'a>, g: Graph, para: Para,
    align: &'static str, indent: Option<Indent>, feed: Option<Feed>, para_align: Option<&'static str>, para_fmt: Option<(Option<Indent>, Option<Feed>)>,
    table: Option<usize>, row: Option<usize>, page_break: u32,
    breaks: Option<&'a LineMark>, bi: usize, pi: usize, turn: u32, sect: bool, line_start: i64, break_pending: bool, last_unit: i64, pst: Option<u32>, para_pst: Option<Option<u32>>, sp: (u32, u32), para_sp: Option<(u32, u32)>, grid: (u32, u32), para_grid: Option<(u32, u32)>, tabs: Vec<u32>, para_tabs: Option<Vec<u32>>,   // 【追加 0.12501】grid: 行の字の大きさ (TLV 01、1/100 mm) と 1 行の字数 (TLV 02、半角)
   
    look_of: Option<(*const Vec<(u32, u32)>, Look)>,   // 直前に見た書式とその見た目 (同じ書式の字が続くので、引き直さない)
}
impl<'a> B<'a> {
    fn pass_breaks(&mut self, u: i64) {   // 字の位置 u までの改行の印を通り過ぎ、あれば改行待ちにする
        if let Some(lm) = self.breaks { while self.bi < lm.starts.len() && lm.starts[self.bi] <= u {
            // 【追加 0.12201】ここから次の用紙か (turn は、まだ段落・表の行に付けていない用紙の替わり目の数)
            while self.pi < lm.pages.len() && lm.pages[self.pi] <= lm.starts[self.bi] { self.turn += 1; self.pi += 1; }
            self.break_pending = true; self.bi += 1;
        } }
    }
    fn style_at(&mut self, i: i64) -> Look {   // 字の位置 i の書式を見た目 (Look) にする (直前と同じ書式なら引き直さない)
        let raw = self.at.at(i);
        let Some(m) = raw else { return Look::default(); };
        let key = std::ptr::from_ref::<Vec<(u32, u32)>>(m);
        if let Some((k, l)) = &self.look_of && *k == key { return l.clone(); }
        let l = char_style(raw);
        self.look_of = Some((key, l.clone()));
        l
    }
    fn break_line(&mut self) {   // 改行待ちなら、段落の途中に行の区切りを入れる。用紙の替わり目は区切りか段落の頭に付ける
        if self.para.runs.is_empty() { self.break_pending = false; self.para.page += std::mem::take(&mut self.turn); return; }   // 行の頭の書式の記録で改行待ちが済んでいても、替わり目は付ける
        if !self.break_pending { return; }
        self.break_pending = false;
        let turn = std::mem::take(&mut self.turn);
        // 【追加 0.12921】段落の中の改行 (0x0010) のすぐ後ろの LineMark の行の始まりは、同じ改行なので重ねない
        if let Some(last) = self.para.runs.last_mut() && last.hard { last.page += turn; return; }
        let mut r = Run::plain(Vec::new(), Look::default(), false);
        r.line_break = true; r.page = turn;
        self.para.runs.push(r);
    }
    fn push_text(&mut self, start: i64, s: &[u16]) {   // 文字列 s (UTF-16、元の位置 start) を段落に足す。代理対は 1 まとまりとして扱い、待たせた改行・区切りの印を先に処理する
        let mut k = 0usize;
        while k < s.len() {
            let n = if (0xd800..=0xdbff).contains(&s[k]) && k + 1 < s.len() && (0xdc00..=0xdfff).contains(&s[k + 1]) { 2 } else { 1 };
            let u = start + k as i64;
            self.pass_breaks(u);
            self.last_unit = u;
            self.break_line();
            let st = self.style_at(u);
            let ch = &s[k..k + n];
            match self.para.runs.last_mut() {
                Some(last) if !last.inline && last.ruby.is_none() && !last.line_break && last.style == st => last.text.extend_from_slice(ch),
                _ => self.para.runs.push(Run::plain(ch.to_vec(), st, false)),
            }
            k += n;
        }
    }
    fn reset_line_state(&mut self) { self.align = "left"; self.indent = None; self.feed = None; self.pst = None; self.sp = (0, 0); self.grid = (0, 0); }   // 行の揃え・字下げ・送り・段落スタイルを既定に戻す
    fn new_table(&mut self) -> usize {   // 新しい表を作って番号を返す (溜めた改ページを引き継ぐ)
        let t = Table { width: 0.0, rows: Vec::new(), pbb: self.page_break > 0, page_breaks: if self.page_break > 1 { Some(self.page_break) } else { None } };
        self.page_break = 0;
        self.g.tables.push(t);
        self.g.tables.len() - 1
    }
    fn table_or_new(&mut self) -> usize { match self.table { Some(t) => t, None => { let t = self.new_table(); self.table = Some(t); t } } }   // いまの表の番号 (無ければ新しく作る)
    fn add_para(&mut self, p: Para) -> usize { self.g.paras.push(p); self.g.paras.len() - 1 }   // 段落を足して番号を返す
    fn push_table(&mut self, t: usize) {   // いまの表 t を blocks に出す。行が空なら改ページだけ足し、全行が 1 セル以下なら段落の並びに直し、そうでなければ表のまま出す
        if self.g.tables[t].rows.is_empty() { if self.g.tables[t].pbb { self.page_break += self.g.tables[t].page_breaks.unwrap_or(1); } return; }
        // 【追加 0.18171】次の用紙へ続く枠: 左端が 0 でない 1 つの欄の行に、字が無く縦罫だけの行があれば、表のまま出す (段落に直すと、字の無い行の罫線が出ない)
        let framed = self.g.tables[t].rows.len() > 1 && self.g.tables[t].rows.iter().any(|&r| {
            let row = &self.g.rows[r];
            row.lines.as_ref().is_some_and(|l| !l.verticals.is_empty()) && row.cells.len() == 1 && row.cells[0].left > 0
                && row.cells[0].paragraphs.iter().all(|&p| self.g.paras[p].runs.iter().all(|x| x.text.is_empty() && x.anchor.is_none()))
        });
        if !framed && self.g.tables[t].rows.iter().all(|&r| self.g.rows[r].cells.len() <= 1) {
            let from = self.g.blocks.len();
            let rows = self.g.tables[t].rows.clone();
            for r in rows {
                let (ruled, rfeed) = (self.g.rows[r].ruled, self.g.rows[r].feed.clone());
                let mut turn = self.g.rows[r].page;   // 行に付いた用紙の替わり目は、初めの段落へ
                for ci in 0..self.g.rows[r].cells.len() {
                    let ps = self.g.rows[r].cells[ci].paragraphs.clone();
                    if ps.is_empty() {
                        let mut p = new_para();
                        p.boxed = Some(ruled); p.feed = rfeed.clone(); p.rule = Some(Some(r)); p.page = std::mem::take(&mut turn);
                        let id = self.add_para(p);
                        self.g.blocks.push(Blk::P(id));
                    }
                    for (k, &pid) in ps.iter().enumerate() {
                        let p = &mut self.g.paras[pid];
                        p.boxed = Some(ruled); p.page += std::mem::take(&mut turn);
                        if p.feed.is_none() { p.feed = rfeed.clone(); }
                        p.rule = Some(if k > 0 { None } else { Some(r) });
                        self.g.blocks.push(Blk::P(pid));
                    }
                }
            }
            let (pbb, pbs) = (self.g.tables[t].pbb, self.g.tables[t].page_breaks);
            if pbb {
                if self.g.blocks.len() > from {
                    if let Blk::P(pid) = self.g.blocks[from] { let p = &mut self.g.paras[pid]; p.pbb = true; if let Some(n) = pbs { p.page_breaks = Some(n); } }
                } else { self.page_break += pbs.unwrap_or(1); }
            }
            return;
        }
        self.merge_cells(t);
        self.g.blocks.push(Blk::T(t));
    }
    /// mergeCells (セルの縦の結合)
    fn merge_cells(&mut self, t: usize) {
        let mut lines: Option<usize> = None;   // 罫線を持つ行の番号
        let mut prev: Option<usize> = None;
        let mut head: Vec<((usize, usize), (usize, usize))> = Vec::new();
        let rows = self.g.tables[t].rows.clone();
        for r in rows {
            let above = lines;
            if let (Some(pv), Some(ab)) = (prev, above) {
                for ci in 0..self.g.rows[r].cells.len() {
                    let (l, rt) = (self.g.rows[r].cells[ci].left, self.g.rows[r].cells[ci].right);
                    if (rt as i64) - (l as i64) <= 2 { continue; }
                    let Some(qi) = self.g.rows[pv].cells.iter().position(|x| x.left == l && x.right == rt) else { continue; };
                    let x = l as i64 + 1;
                    if self.g.rows[ab].lines.as_ref().unwrap().below.iter().any(|s| s.0 <= x && x < s.1) { continue; }
                    let h = head.iter().find(|e| e.0 == (pv, qi)).map_or((pv, qi), |e| e.1);
                    self.g.rows[r].cells[ci].up = true;
                    let hc = &mut self.g.rows[h.0].cells[h.1];
                    hc.rows = Some(hc.rows.unwrap_or(1) + 1);
                    head.push(((r, ci), h));
                }
            }
            if self.g.rows[r].lines.is_some() { lines = Some(r); }
            prev = Some(r);
        }
    }
    fn close_table(&mut self) {   // いまの行と表を閉じて出す
        if let Some(r) = self.row.take()
            && !self.g.rows[r].cells.is_empty() { let t = self.table_or_new(); self.g.tables[t].rows.push(r); }
        if let Some(t) = self.table.take() { self.push_table(t); }
    }
    fn flush_para(&mut self, force: bool) {   // 作りかけの段落を確定して足す (force でなければ空は捨てる)。行・表の中なら配置や字下げを外してセルの段落にする
        self.break_pending = false;
        if !force && self.para.runs.is_empty() { return; }
        let mut p = std::mem::replace(&mut self.para, new_para());
        p.at = self.line_start;
        if p.runs.is_empty() { p.page += std::mem::take(&mut self.turn); }   // 空の行
        if let Some(lm) = self.breaks && self.last_unit >= lm.end { p.free = true; }
        p.align = self.para_align.take().unwrap_or(self.align);
        let (i, f) = self.para_fmt.take().unwrap_or((self.indent.clone(), self.feed.clone()));
        p.indent = i; p.feed = f;
        p.pst = self.para_pst.take().unwrap_or(self.pst);
        p.sp = self.para_sp.take().unwrap_or(self.sp);
        p.grid = self.para_grid.take().unwrap_or(self.grid);
        p.tabs = self.para_tabs.take().unwrap_or_else(|| self.tabs.clone());
        if let Some(r) = self.row {
            p.indent = None; p.feed = None; p.sp = (0, 0);
            if !self.g.rows[r].cells.is_empty() {
                p.wrap = !force;   // 【追加 0.12141】改行 (000A) の無いまま終わったセルの行は、次の行へ続く (一太郎が折り返した行)
                let id = self.add_para(p);
                self.g.rows[r].cells.last_mut().unwrap().paragraphs.push(id);
                return;
            }
        }
        if self.table.is_some() { self.close_table(); }
        p.pbb = self.page_break > 0;
        if self.page_break > 1 { p.page_breaks = Some(self.page_break); }
        self.page_break = 0;
        let id = self.add_para(p);
        self.g.blocks.push(Blk::P(id));
    }
    fn close_row(&mut self) {   // いまの段落を出し、行を表に足して閉じる
        self.flush_para(false);
        if let Some(r) = self.row.take()
            && !self.g.rows[r].cells.is_empty() { let t = self.table_or_new(); self.g.tables[t].rows.push(r); }
    }
}

fn build(units: &[u16], at: At, lm: Option<&LineMark>) -> Graph {   // 一太郎の本文の字句 (7 つ組) を順に読み、段落・表・行・罫線・改ページなどの Graph を組み立てる
    let tokens = tokens_of(units);
    let mut b = B { at, g: Graph { paras: Vec::new(), rows: Vec::new(), tables: Vec::new(), blocks: Vec::new(), tab_mm: None, line_mark: false, page_mark: None, page_styles: Vec::new(), late_styles: Vec::new(), page_segs: Vec::new(), pitches: Vec::new(), cols: None, sec_cols: Vec::new(), tail: 0 }, para: new_para(),
        align: "left", indent: None, feed: None, para_align: None, para_fmt: None, table: None, row: None, page_break: 0,
        breaks: lm, bi: 0, pi: 0, turn: 0, sect: false, break_pending: false, last_unit: -1, pst: None, para_pst: None, sp: (0, 0), para_sp: None, grid: (0, 0), para_grid: None, tabs: Vec::new(), para_tabs: None, look_of: None, line_start: 0 };
    let mut anchors = 0u32;
    let mut tab_mm: Option<f64> = None;
    let mut fit: Option<u32> = None;
    let mut prev_ctx = false;
    let mut tcy_pending = false;
    let mut hidden = false;   // 【追加 0.12621】行ヘッダの TLV 2D = 1 の段落 (非表示)。次の改行まで字も行も出さない
    for t in tokens.as_chunks::<7>().0 {
        let (kind, start) = (t[0], t[1] as i64);
        let is_rec = kind == 2;
        let cls = if is_rec { t[3] } else { u32::MAX };
        let payload: &[u16] = if is_rec { &units[t[4] as usize..t[5] as usize] } else { &[] };
        let after_ctx = prev_ctx;
        prev_ctx = is_rec && cls == 0;
        if kind != 0 { b.pass_breaks(start); }
        if is_rec && cls == 0x0010 {
            let mut a: &'static str = "left";
            let mut ind: Option<Indent> = None;
            let mut fd: Option<Feed> = None;
            let mut grid = (0u32, 0u32);   // 【追加 0.12501】行の字の大きさ (TLV 01) と 1 行の字数 (TLV 02 の 2 語目)
            let mut sp = (0u32, 0u32);   // 【追加 0.12201】段落の前 (0022) と後 (0023) のあき (値は 8000・1/100 mm)
            let mut pst: Option<u32> = None;   // 段落スタイルの番号 (TLV の 0 番。0 は標準)
            let mut hide = false;
            let mut row_spec: Option<Option<u32>> = None;   // None = null、Some(None) = undefined (値の無い 8F)
            let mut rr: Option<(u32, Vec<Rule>)> = None;
            let mut kinds: Option<Vec<(Kind, KindC)>> = None;
            let mut grid_rule: Option<(u32, Lines)> = None;   // 【追加 0.14351】行の書式 0x90 (幅の目盛りの数・罫線)
            let mut tabs: Vec<u32> = Vec::new();   // 【追加 0.14351】この行のタブ位置
            let p = payload;
            let mut j = 1usize;
            while j + 1 < p.len() {
                let tag = p[j];
                if tag == 0xffff { break; }
                let n = p[j + 1] as usize;
                let va = j + 2;
                let values = &p[(j + 2).min(p.len())..(j + 2 + n).min(p.len())];
                if tag == 0x2d { hide = values == [1]; }
                if tag == 0x00 { if values.len() == 1 && let Some(&v) = values.first() && v > 0 { pst = Some(v as u32); } }
                // 【追加 0.12431】0x50 = [段階 1〜7, スタイルの番号 (65534 − 段階)]。名前が FFFF・段階 のスタイルを指す。0 番が無いときだけ使う
                else if tag == 1 && values.len() == 1 && (100..=3600).contains(&values[0]) { grid.0 = values[0] as u32; }
                else if tag == 2 && values.len() == 3 && values[0] == 0 && (10..=1000).contains(&values[1]) { grid.1 = values[1] as u32; }
                else if tag == 0x50 { if pst.is_none() && values.len() == 2 && values[1] >= 0xff00 { pst = Some(values[1] as u32); } }
                else if (tag == 0x22 || tag == 0x23) && values.first() == Some(&0x8000) && let Some(&v) = values.get(1) && v < 10000 { if tag == 0x22 { sp.0 = v as u32; } else { sp.1 = v as u32; } }
                else if tag == 0x20 { fd = feed_from(values); }
                else if tag == 0x26 { ind = indent_from(values); }
                else if tag == 0x24 { a = ALIGNS.get(values.first().copied().unwrap_or(0) as usize).copied().unwrap_or("other"); }
                else if tag == 0x8f { row_spec = Some(values.first().map(|&v| v as u32)); rr = Some(parse_rules(values)); kinds = Some(rule_kinds(&b.at, start + 3 + va as i64, values.len())); }
                else if tag == 0x90 { grid_rule = grid_lines(values, &b.at, start + 3 + va as i64).map(|l| (values.len() as u32, l)); }
                else if tag == 0x2a && values.first() == Some(&1) && let Some(&n) = values.get(1) {
                    tabs = (0..n as usize).map_while(|k| values.get(3 + 2 * k).map(|&v| v as u32)).filter(|&v| v > 0).collect();
                    if tab_mm.is_none() && n > 0 && let Some(&v) = values.get(3) && v > 0 { tab_mm = Some(v as f64 / 100.0); }
                }
                else if tag == 0x2a && tab_mm.is_none() && values.first() == Some(&1) && values.get(1).is_some_and(|&v| v > 0) && values.get(3).is_some_and(|&v| v > 0) { tab_mm = Some(values[3] as f64 / 100.0); }
                j += 2 + n;
            }
            if row_spec.is_some() { grid_rule = None; }   // 8F のある行は 8F を使う
            else if let Some((n, _)) = &grid_rule { row_spec = Some(Some(*n)); rr = Some((0, Vec::new())); }
            if b.g.tail == 2 { b.g.tail = 3; }
            hidden = hide && row_spec.is_none() && b.row.is_none() && b.para.runs.is_empty();
            if row_spec.is_none() && b.row.is_none() && !b.para.runs.is_empty() {
                if b.para_align.is_none() { b.para_align = Some(b.align); }
                if b.para_fmt.is_none() { b.para_fmt = Some((b.indent.clone(), b.feed.clone())); }
                if b.para_pst.is_none() { b.para_pst = Some(b.pst); }
                if b.para_sp.is_none() { b.para_sp = Some(b.sp); }
                if b.para_grid.is_none() { b.para_grid = Some(b.grid); }
                if b.para_tabs.is_none() { b.para_tabs = Some(std::mem::take(&mut b.tabs)); }
                b.align = a; b.indent = ind; b.feed = fd; b.pst = pst; b.sp = sp; b.grid = grid; b.tabs = tabs;
                continue;
            }
            b.flush_para(false);
            if let (Some(spec), Some((x0, rules))) = (row_spec, rr) {
                b.close_row();
                let tt = b.table_or_new();
                let wv = &mut b.g.tables[tt].width;
                *wv = match spec { Some(v) if !wv.is_nan() => wv.max(v as f64), _ => f64::NAN };
                let ruled = grid_rule.as_ref().map_or_else(|| rules.iter().any(|r| r.style >= 0x10 && r.style & 3 != 0), |(_, l)| !l.verticals.is_empty());
                let lines = match grid_rule { Some((_, l)) => Some(l), None => row_lines(x0, &rules, kinds.as_ref()) };
                b.g.rows.push(Row { at: b.line_start, cells: Vec::new(), x0, rules, width: spec, feed: fd.clone(), ruled, lines, pst, page: std::mem::take(&mut b.turn), br_pt: None, grid: grid.1 });
                b.row = Some(b.g.rows.len() - 1);
            } else if b.row.is_none() && b.table.is_some() { b.close_table(); }
            b.align = a; b.indent = ind; b.feed = fd; b.pst = pst; b.sp = sp; b.grid = grid; b.tabs = tabs;
        } else if is_rec && cls == 0x0030 {
            b.flush_para(false);
            let r = match b.row { Some(r) => r, None => { let page = std::mem::take(&mut b.turn); b.g.rows.push(Row { at: b.line_start, cells: Vec::new(), x0: 0, rules: Vec::new(), width: None, feed: None, ruled: false, lines: None, pst: None, page, br_pt: None, grid: 0 }); let r = b.g.rows.len() - 1; b.row = Some(r); r } };
            let ca = payload.get(3).copied();
            let shade = cell_shade(b.at.at(start));
            b.g.rows[r].cells.push(Cell { left: payload.get(1).copied().unwrap_or(0) as u32, right: payload.get(2).copied().unwrap_or(0) as u32, paragraphs: Vec::new(), shade,
                align: match ca { Some(v) if v <= 3 => Some(ALIGNS[v as usize]), _ => None }, up: false, rows: None });
        } else if is_rec && cls == 0x0000 {
            let q = payload;
            fit = if q.len() >= 4 && q[1] == 7 && q[2] > 0 { Some(q[2] as u32) } else { None };
            if q.len() == 5 && q[1] == 0x47 { tcy_pending = true; }
            if q.len() == 11 && q[1] == 0x15 { let mut r = Run::plain(Vec::new(), Look::default(), true); // 【追加 0.18161】本文の中の区切り線の記録 (0017 0090 …) は線の種類に 200 を足し、目次のリーダーと分ける (0 は線なし)
                r.leader = Some(if q[3] == 0x17 && q[4] == 0x90 && q[6] == 1 { 200 + q[5] as u32 } else { q[5] as u32 }); b.para.runs.push(r); }
        } else if is_rec && cls == 0x0020 {
            // 【追加 0.13211】最後の切り替えの後ろに、行を閉じる改行と、もう 1 つ段落の記録があるか (tail: 1 切り替え、2 改行、3 段落の記録)
            if payload.len() > 2 && payload[1] == 0x10 { b.g.tail = 1; }
            b.close_row();
            b.close_table();
            b.sect = b.para.runs.is_empty();
            let q = payload;
            // 【追加 0.13061】/LineMark が途中までの文書は、組み終えた所より後ろでは、種類 0x10 の記録 (値はスタイルの番号) の所で用紙を改めてスタイルを切り替える
            if q.len() > 2 && q[1] == 0x10 && b.breaks.is_some_and(|l| l.part && l.starts.last().is_some_and(|&s| start > s)) {
                b.turn += 1;
                b.g.late_styles.push(q[2].min(255) as u8);
            }
            if b.g.blocks.len() < 8 && q.len() > 2 && q[1] == 0 { b.g.cols = Some((q[2] as u32).min(9) + 1); }
            // 【追加 0.12851】段組の区間。種類 0 = 始まり (値は段の数 − 1。2 段・3 段だけ)、1 = 終わり。ここから後ろのブロックに効く
            if q.len() > 2 && q[1] == 0 && (1..=2).contains(&q[2]) { b.g.sec_cols.push((b.g.blocks.len(), q[2] as u32 + 1)); }
            else if q.len() > 2 && q[1] == 1 && b.g.sec_cols.last().is_some_and(|s| s.1 > 1) { b.g.sec_cols.push((b.g.blocks.len(), 1)); }
        } else if hidden && kind == 1 {
            anchors += units[t[2] as usize..t[5] as usize].iter().filter(|&&c| c == 2).count() as u32;   // 枠の目印の順番は崩さない
        } else if hidden && kind == 0 {
        } else if hidden && kind == 3 && t[2] == 0x0a {
            hidden = false;
            b.reset_line_state();
        } else if kind == 0 {
            tcy_pending = false;
            let end = t[2] as usize;
            b.push_text(start, &units[start as usize..end]);
        } else if kind == 1 {
            let (ts, a, bb, te) = (t[2] as usize, t[3], t[4], t[5] as usize);
            let text = &units[ts..te];
            if bb == 0x82 {
                if let Some(last) = b.para.runs.last_mut() && last.anchor.is_none() && !last.line_break { last.ruby = if text.is_empty() { None } else { Some(text.to_vec()) }; }
            } else if !(a == 1 && bb == 0) {
                // 【追加 0.11042】行の頭にある物 (段落番号の「１」など) の前で行が始まるときは、その物の前で行を区切る (段落の頭なら区切らない)。
                // 0.11041 までは区切りを次の文字まで持ち越したので、物と後ろの文字の間で改行していた (公告の「１」と「業務概要」が別の行)
                b.break_line();
                for (jx, part) in text.split(|&c| c == 2).enumerate() {
                    if jx > 0 { let mut r = Run::plain(Vec::new(), Look::default(), true); r.anchor = Some(anchors); anchors += 1; b.para.runs.push(r); }
                    let clean: Vec<u16> = part.iter().copied().filter(|&c| !(c <= 8 || (0x0a..=0x1f).contains(&c))).collect();
                    let note = after_ctx && jx == 0 && a == 0 && bb == 1;
                    let tcy = tcy_pending && a == 1 && bb == 0x101 && jx == 0;
                    if tcy { tcy_pending = false; }
                    if !clean.is_empty() {
                        let mut r = Run::plain(clean, b.style_at(ts as i64), true);
                        r.fit = fit; r.note = note; r.tcy = tcy;
                        b.para.runs.push(r);
                        fit = None;
                    }
                }
            }
        } else if kind == 3 {
            let code = t[2];
            let after = t[1] as i64 + 1;
            if code == 0x0a {   // 【変更 0.12201】改ページのすぐ後ろの改行も 1 行と数える (0.12191 までは捨てていた。/LineMark でも PDF でも 1 行を取る)
                // 【追加 0.12201】段組の印 (0x0020) だけの段落は、行の高さを取らない (/LineMark の旗 8 の行。PDF で確かめた)
                let mark = std::mem::take(&mut b.sect) && b.row.is_none() && b.para.runs.is_empty();
                let has_cell = !mark && match b.row { Some(r) => !b.g.rows[r].cells.is_empty(), None => true };
                let next_has_header = b.para_align.is_some() || b.para_fmt.is_some();
                // 【追加 0.12201】改行の印の字の大きさ (字のある段落で、大きさの指定が無ければ 0 = 標準)。行の高さは、改行の印も入れたいちばん大きい字で決まる
                let pt = b.style_at(t[1] as i64).size_pt;
                b.para.br_pt = if b.para.runs.is_empty() { pt } else { Some(pt.unwrap_or(0.0)) };
                b.flush_para(has_cell);
                if !has_cell { b.para.br_pt = None; }   // 捨てた段落の値を次の段落に残さない
                if mark { b.para_align = None; b.para_fmt = None; b.para_pst = None; b.para_sp = None; b.para_grid = None; b.para_tabs = None; }
                if b.row.is_none() && !next_has_header { b.reset_line_state(); }
            } else if code == 0x10 {
                // 【追加 0.12921】本文や枠の字の並びに単独で出る 0x0010 は、段落を変えずに行を改める
                let mut r = Run::plain(Vec::new(), Look::default(), false);
                r.line_break = true; r.hard = true;
                b.para.runs.push(r);
            } else if code == 0x0e {
                if let Some(r) = b.row { let pt = b.style_at(t[1] as i64).size_pt; b.g.rows[r].br_pt = pt; }   // 【追加 0.12201】
                b.close_row();
                b.reset_line_state();
            } else if code == 0x0c {
                // 【変更 0.12421】表の行のセルの中の改ページは、行の終わり (000E) の代わりで、表もそこで終わる。これまでは改ページを捨てて行を閉じず、
                // 後ろの本文が次の表まで、最後のセルの中に入っていた (一太郎の PDF では、後ろの本文は次の用紙の頭から始まる)
                if b.row.is_some_and(|r| !b.g.rows[r].cells.is_empty()) { b.close_row(); b.reset_line_state(); } else { b.flush_para(false); }
                if b.row.is_none() { b.close_table(); b.page_break += 1; }
            } else if code == 0 {
                b.close_row();
                b.close_table();
            }
            if matches!(code, 0x0a | 0x0c | 0x0e) { b.line_start = after; if b.g.tail == 1 { b.g.tail = 2; } }
        }
    }
    b.flush_para(false);
    b.close_row();
    b.close_table();
    let is_empty = |p: &Para| p.runs.iter().all(|r| r.text.is_empty() && r.anchor.is_none());
    while b.g.blocks.len() > 1 {
        match *b.g.blocks.last().unwrap() { Blk::P(p) if is_empty(&b.g.paras[p]) && b.g.paras[p].page == 0 => { b.g.blocks.pop(); } _ => break }
    }
    // 【追加 0.12201】最後の用紙に改行や空白しか無い文書は、一太郎と同じに白い用紙を出す
    let rest = b.turn + lm.map_or(0, |l| l.pages.len() - b.pi) as u32;
    if rest > 0 && !b.g.blocks.is_empty() { let id = b.add_para(new_para()); b.g.paras[id].page = rest; b.g.blocks.push(Blk::P(id)); }
    if b.g.blocks.is_empty() { let id = b.add_para(new_para()); b.g.blocks.push(Blk::P(id)); }
    b.g.tab_mm = tab_mm;
    b.g.line_mark = lm.is_some();
    b.g
}

// ---- JSON に書く
fn w_feed(j: &mut J, f: &Option<Feed>) {   // 送り (行送り・字送りなど) の指定を JSON に (無ければ null)
    let Some(f) = f else { j.s("null"); return; };
    j.s("{\"kind\":"); j.int(f.kind as i64); j.s(",\"value\":"); j.int(f.value as i64);
    if let Some(raw) = &f.raw { j.s(",\"raw\":["); for (i, v) in raw.iter().enumerate() { if i > 0 { j.s(","); } j.int(*v as i64); } j.s("]"); }
    if let Some(w) = &f.wrap { j.s(",\"wrap\":"); match w { Some((k, v)) => { j.s("{\"kind\":"); j.int(*k as i64); j.s(",\"value\":"); j.int(*v as i64); j.s("}"); } None => j.s("null") } }
    j.s("}");
}
fn w_indent(j: &mut J, i: &Option<Indent>) {   // 字下げを JSON で書く (無ければ null)
    let Some(i) = i else { j.s("null"); return; };
    j.s("{\"mm\":"); j.b(i.mm); j.s(",\"left\":"); j.int(i.l as i64); j.s(",\"right\":"); j.int(i.r as i64); j.s(",\"firstLeft\":"); j.int(i.fl as i64); j.s(",\"firstRight\":"); j.int(i.fr as i64); j.s("}");
}
fn w_run(j: &mut J, r: &Run) {   // Run (字の並びとその書式) を JSON で書く
    j.s("{\"text\":"); j.u16s(&r.text); j.s(",\"style\":"); w_look(j, &r.style); j.s(",\"ruby\":");
    match &r.ruby { Some(x) => j.u16s(x), None => j.s("null") }
    j.s(",\"inline\":"); j.b(r.inline);
    if let Some(a) = r.anchor { j.s(",\"anchor\":"); j.int(a as i64); }
    if r.line_break { j.s(",\"lineBreak\":true"); }
    if r.hard { j.s(",\"hard\":true"); }
    if let Some(f) = r.fit { j.s(",\"fit\":"); j.int(f as i64); }
    if r.note { j.s(",\"note\":true"); }
    if r.tcy { j.s(",\"tcy\":true"); }
    if let Some(l) = r.leader { j.s(",\"leader\":"); j.int(l as i64); }
    if r.page > 0 { j.s(",\"page\":"); j.int(r.page as i64); }
    j.s("}");
}
fn w_graph(j: &mut J, g: &Graph) {   // Graph (段落 p・行 r・表・ブロック) を JSON にする。鍵の順は前の TypeScript と同じ
    j.s("{\"p\":[");
    for (i, p) in g.paras.iter().enumerate() {
        if i > 0 { j.s(","); }
        j.s("{\"type\":\"paragraph\",\"align\":\""); j.s(p.align); j.s("\",\"indent\":"); w_indent(j, &p.indent); j.s(",\"feed\":"); w_feed(j, &p.feed);
        j.s(",\"pageBreakBefore\":"); j.b(p.pbb); j.s(",\"runs\":[");
        for (k, r) in p.runs.iter().enumerate() { if k > 0 { j.s(","); } w_run(j, r); }
        j.s("]");
        if p.free { j.s(",\"free\":true"); }
        if let Some(n) = p.pst { j.s(",\"pst\":"); j.int(n as i64); }
        if p.wrap { j.s(",\"wrap\":true"); }
        if p.page > 0 { j.s(",\"page\":"); j.int(p.page as i64); }
        if p.sp != (0, 0) { j.s(",\"sp\":["); j.int(p.sp.0 as i64); j.s(","); j.int(p.sp.1 as i64); j.s("]"); }
        if p.grid != (0, 0) { j.s(",\"grid\":["); if p.grid.0 > 0 { j.num(pt_of(p.grid.0 as f64)); } else { j.s("0"); } j.s(","); j.int(p.grid.1 as i64); j.s("]"); }   // 【追加 0.12501】[字の大きさ pt (無ければ 0), 1 行の字数 (半角。無ければ 0)]
        if !p.tabs.is_empty() { j.s(",\"tabs\":["); for (i, &v) in p.tabs.iter().enumerate() { if i > 0 { j.s(","); } j.int(v as i64); } j.s("]"); }
        if let Some(v) = p.br_pt { j.s(",\"brPt\":"); j.num(v); }
        if let Some(bx) = p.boxed { j.s(",\"boxed\":"); j.b(bx); }
        if let Some(r) = p.rule { j.s(",\"rule\":"); j.oint(r.map(|v| v as i64)); }
        // pageBreaks は前の TS で最後に足す鍵 (表から戻した段落では boxed・rule の後)
        if let Some(n) = p.page_breaks { j.s(",\"pageBreaks\":"); j.int(n as i64); }
        j.s("}");
    }
    j.s("],\"r\":[");
    for (i, r) in g.rows.iter().enumerate() {
        if i > 0 { j.s(","); }
        j.s("{\"cells\":[");
        for (k, c) in r.cells.iter().enumerate() {
            if k > 0 { j.s(","); }
            j.s("{\"left\":"); j.int(c.left as i64); j.s(",\"right\":"); j.int(c.right as i64); j.s(",\"paragraphs\":[");
            for (x, p) in c.paragraphs.iter().enumerate() { if x > 0 { j.s(","); } j.int(*p as i64); }
            j.s("],\"shade\":"); j.ostr(&c.shade); j.s(",\"align\":");
            match c.align { Some(a) => { j.s("\""); j.s(a); j.s("\""); } None => j.s("null") }
            if c.up { j.s(",\"up\":true"); }
            if let Some(n) = c.rows { j.s(",\"rows\":"); j.int(n as i64); }
            j.s("}");
        }
        j.s("]");
        if r.grid > 0 { j.s(",\"grid\":"); j.int(r.grid as i64); }   // 【追加 0.13151】
        j.s(",\"x0\":"); j.int(r.x0 as i64); j.s(",\"rules\":[");
        for (k, x) in r.rules.iter().enumerate() {
            if k > 0 { j.s(","); }
            j.s("{\"style\":"); j.int(x.style as i64); j.s(",\"a\":"); j.int(x.a as i64); j.s(",\"b\":"); j.int(x.b as i64); j.s(",\"dist\":"); j.int(x.dist as i64); j.s("}");
        }
        j.s("]");
        // 鍵の順は前の TS の 2 通りの作り方のとおり (罫線の行ヘッダから作った行は width・feed・ruled、行ヘッダの無い行は ruled・feed)
        if let Some(wd) = r.width { j.s(",\"width\":"); j.int(wd as i64); j.s(",\"feed\":"); w_feed(j, &r.feed); j.s(",\"ruled\":"); j.b(r.ruled); }
        else { j.s(",\"ruled\":"); j.b(r.ruled); j.s(",\"feed\":"); w_feed(j, &r.feed); }
        j.s(",\"lines\":");
        match &r.lines {
            None => j.s("null"),
            Some(l) => {
                j.s("{\"verticals\":[");
                for (k, v) in l.verticals.iter().enumerate() {
                    if k > 0 { j.s(","); }
                    j.s("["); j.int(v.0); j.s(","); j.b(v.1); j.s(","); j.b(v.2); j.s(","); j.int(v.3 as i64); j.s(","); j.int(v.4 as i64); j.s(","); j.ostr(&v.5); j.s(","); j.ostr(&v.6); j.s("]");
                }
                for (name, list) in [("below", &l.below), ("middle", &l.middle)] {
                    j.s("],\""); j.s(name); j.s("\":[");
                    for (k, v) in list.iter().enumerate() {
                        if k > 0 { j.s(","); }
                        j.s("["); j.int(v.0); j.s(","); j.int(v.1); j.s(","); j.int(v.2 as i64); j.s(","); j.ostr(&v.3); j.s("]");
                    }
                }
                j.s("]}");
            }
        }
        if let Some(n) = r.pst { j.s(",\"pst\":"); j.int(n as i64); }
        if r.page > 0 { j.s(",\"page\":"); j.int(r.page as i64); }
        if let Some(v) = r.br_pt { j.s(",\"brPt\":"); j.num(v); }
        j.s("}");
    }
    j.s("],\"t\":[");
    for (i, t) in g.tables.iter().enumerate() {
        if i > 0 { j.s(","); }
        j.s("{\"type\":\"table\",\"width\":"); j.num(t.width); j.s(",\"rows\":[");
        for (k, r) in t.rows.iter().enumerate() { if k > 0 { j.s(","); } j.int(*r as i64); }
        j.s("],\"pageBreakBefore\":"); j.b(t.pbb);
        if let Some(n) = t.page_breaks { j.s(",\"pageBreaks\":"); j.int(n as i64); }
        j.s("}");
    }
    j.s("],\"b\":[");
    for (i, bl) in g.blocks.iter().enumerate() {
        if i > 0 { j.s(","); }
        match bl { Blk::P(p) => j.int(*p as i64 * 2), Blk::T(t) => j.int(*t as i64 * 2 + 1) }
    }
    j.s("],\"tab\":"); match g.tab_mm { Some(v) => j.num(v), None => j.s("null") }
    if g.line_mark { j.s(",\"lm\":true"); }
    if let Some(n) = g.page_mark { j.s(",\"pm\":"); j.int(n); }
    if g.tail == 3 { j.s(",\"tk\":1"); }   // 【追加 0.13211】末尾の白い用紙を残す
    if !g.page_styles.is_empty() { j.s(",\"pgs\":["); for (i, n) in g.page_styles.iter().enumerate() { if i > 0 { j.s(","); } j.int(*n as i64); } j.s("]"); }   // 【追加 0.12211】
    if !g.page_segs.is_empty() { j.s(",\"sgs\":["); for (i, n) in g.page_segs.iter().enumerate() { if i > 0 { j.s(","); } j.int(*n as i64); } j.s("]"); }   // 【追加 0.12251】
    if !g.pitches.is_empty() {
        j.s(",\"pit\":[");
        for (i, x) in g.pitches.iter().take(32).enumerate() { if i > 0 { j.s(","); } j.s("["); j.int(x.0 as i64); j.s(","); j.int(x.1 as i64); if x.3 != 0 { j.s(","); j.int(x.3 as i64); } j.s("]"); }
        j.s("]");
    }
    if let Some(c) = g.cols { j.s(",\"cols\":"); j.int(c as i64); }
    if !g.sec_cols.is_empty() { j.s(",\"sc\":["); for (i, s) in g.sec_cols.iter().enumerate() { if i > 0 { j.s(","); } j.s("["); j.int(s.0 as i64); j.s(","); j.int(s.1 as i64); j.s("]"); } j.s("]"); }   // 【追加 0.12851】
    j.s("}");
}

/// TextV.01 のサブ (u32 字数・本文・書式列) の (字の並び, 書式)。形が合わなければ None
fn text_sub(data: &[u8]) -> Option<(Vec<u16>, Styles)> {
    if data.len() < 12 || &data[0..8] != b"TextV.01" { return None; }
    let n = (be32(data, 8).unwrap_or(0) as usize).min((data.len() - 12) >> 1);
    let units = to_units(&data[12..12 + n * 2]);
    let st = Styles::of(&data[12 + n * 2..], n as u64);
    Some((units, st))
}

/// 【追加 0.12801】/DocumentTextPositionTables の、2 点を結ぶ線 (表の斜線など)。TCntV.01 の後ろに u16 有無・u32 件数・u16、続けて記録。
/// 記録 = 始点と終点の本文中の位置 (u32 × 2)、高さ (u8 × 2。1 行の中央、2 行の上端)、横の位置 (u16 × 2。罫線の格子の単位)、型 (u8。1・2)、
/// 型 1 は 7 バイト・型 2 は 8 バイト (1 バイト目 = 向き。【追加 0.18121】2 バイト目 = 形 0 角の丸いかぎ・1 中かっこ・2 中かっこで突き出し位置を指定、5〜8 バイト目 = 突き出し位置)、線の種類 (u16。0 は線なし)、色 (u32)、1 バイト
type PosLine = (i64, i64, u8, u8, u32, u32, u8, u32, u32, Option<(i64, u32)>);
fn position_lines(d: &[u8]) -> Vec<PosLine> {
    let mut out = Vec::new();
    let Some(i) = d.windows(8).position(|w| w == b"TCntV.01") else { return out; };
    let mut p = i + 8;
    if be16(d, p).unwrap_or(0) == 0 { return out; }
    let n = be32(d, p + 2).unwrap_or(0).min(4000);
    p += 8;
    for _ in 0..n {
        let (Some(a), Some(b), Some(c1), Some(c2), Some(&[h1, h2]), Some(&t)) = (be32(d, p), be32(d, p + 4), be16(d, p + 10), be16(d, p + 12), d.get(p + 8..p + 10), d.get(p + 14)) else { break; };
        if a >> 16 == 0xffff || !(t == 1 || t == 2) { break; }
        let q = p + 15 + if t == 1 { 7 } else { 8 };
        let (Some(&dir), Some(kind), Some(color)) = (d.get(p + 15), be16(d, q), be32(d, q + 2)) else { break; };
        // 【追加 0.18171】型 1 の 2・3 バイト目が 1 なら、1 つ目・2 つ目の端に矢印 (形 -1 と、端の旗 1・2)
        let shape = if t == 2 { d.get(p + 16).copied().zip(be32(d, p + 19)).map(|(f, at)| (f as i64, at)) } else {
            let heads = u32::from(d.get(p + 16) == Some(&1)) | (u32::from(d.get(p + 17) == Some(&1)) << 1);
            (heads != 0).then_some((-1, heads))
        };
        if kind != 0 { out.push((a as i64, b as i64, h1, h2, c1, c2, dir, kind, color, shape)); }
        p = q + 7;
    }
    out
}
/// 【追加 0.12801】2 点を結ぶ線の一覧を JSON にする。両端は [本文のブロックの番号, 表の行の番号 (段落は -1)]
pub(crate) fn diagonal_lines(dt: &[u8], tables: &[u8], j: &mut J) -> bool {
    let lines = position_lines(tables);
    j.s("[");
    if !lines.is_empty() {
        let Some(ps) = pieces(dt) else { return false; };
        let mut st = Styles::new();
        let mut units: Vec<u16> = Vec::new();
        let mut off = 0u64;
        for (u, s) in &ps { st.add(s, u.len() as u64, off); off += u.len() as u64; units.extend_from_slice(u); }
        let g = build(&units, At { st: &st, off: 0 }, None);
        let mut at: Vec<(i64, usize, i64)> = Vec::new();
        for (bi, blk) in g.blocks.iter().enumerate() {
            match *blk {
                Blk::P(p) => at.push((g.paras[p].at, bi, -1)),
                Blk::T(t) => for (ri, &r) in g.tables[t].rows.iter().enumerate() { at.push((g.rows[r].at, bi, ri as i64)); },
            }
        }
        at.sort_by_key(|x| x.0);
        let find = |u: i64| { let i = at.partition_point(|x| x.0 <= u); if i == 0 || u >= units.len() as i64 { None } else { Some((at[i - 1].1, at[i - 1].2)) } };
        let mut first = true;
        for (a, b, h1, h2, c1, c2, dir, kind, color, shape) in lines {
            let (Some(from), Some(to)) = (find(a), find(b)) else { continue; };
            if !first { j.s(","); }
            first = false;
            j.s("["); j.int(from.0 as i64);
            for v in [from.1, to.0 as i64, to.1, h1 as i64, h2 as i64, c1 as i64, c2 as i64, dir as i64, kind as i64] { j.s(","); j.int(v); }
            j.s(",");
            if color > 0 && color <= 0xffffff { j.str(&rgb(color)); } else { j.s("null"); }
            if let Some((form, at)) = shape { j.s(","); j.int(form); j.s(","); j.int(at.min(100_000) as i64); }
            j.s("]");
        }
    }
    j.s("]");
    true
}

/// parseBlocks。読めなければ None
pub(crate) fn parse_blocks(dt: &[u8], line_mark: &[u8], page_mark: &[u8], j: &mut J) -> bool {
    let Some(ps) = pieces(dt) else { return false; };
    let mut st = Styles::new();
    let mut units: Vec<u16> = Vec::new();
    let mut off = 0u64;
    for (u, s) in &ps { st.add(s, u.len() as u64, off); off += u.len() as u64; units.extend_from_slice(u); }
    let mut lm = line_starts(line_mark, units.len() as i64);
    let mut pages = page_lines(page_mark);
    // 【追加 0.12251】最後の記録が 2 段目の 1 行だけで、/LineMark の行がその後も続くものは、一太郎がそこまでしか組んでいない。その替わり目は使わない
    // (改段の無い所で段が替わっていた。用紙の替わり目のほうは、1 行だけでも一太郎の PDF と合っていた)
    if pages.len() > 1 && let Some(l) = &lm && let Some(p) = pages.last() && p.0 == p.1 && p.1 + 1 < l.starts.len() as i64 && page_mark.get(p.2 + 5).is_some_and(|v| v & 2 != 0) { pages.pop(); }
    // 本文の終わり (最後の改行の後ろ) から始まる用紙は数えない (何も無いので、一太郎は出さない)
    if let Some(l) = &mut lm { l.pages = pages.iter().skip(1).filter_map(|p| l.starts.get(p.0 as usize).copied()).filter(|&s| s < units.len() as i64).collect(); }
    let mut g = build(&units, At { st: &st, off: 0 }, lm.as_ref());
    if let Some(l) = &lm {
        g.pitches = page_pitches(page_mark, &pages, l.starts.len() as i64);
        // 【追加 0.12211】用紙ごとのスタイルの番号 (どれも 0 なら付けない)
        let sty: Vec<u8> = pages.iter().enumerate().filter(|(i, p)| *i == 0 || l.starts.get(p.0 as usize).is_some_and(|&s| s < units.len() as i64)).filter_map(|(_, p)| page_mark.get(p.2 + 6).copied()).collect();
        if sty.iter().any(|&n| n != 0) { g.page_styles = sty; }
        // 【追加 0.13061】組み終えた所より後ろの切り替えは、分かっている用紙の番号の後ろに足す
        if !g.late_styles.is_empty() {
            let base = l.pages.len() + 1;
            let fill = g.page_styles.last().copied().unwrap_or(0);
            g.page_styles.resize(base, fill);
            g.page_styles.extend_from_slice(&g.late_styles);
        }
        // 【追加 0.12251】同じ用紙の次の段か (1)、次の用紙か (0)。どれも 0 なら付けない
        let segs: Vec<u8> = pages.iter().enumerate().filter(|(i, p)| *i == 0 || l.starts.get(p.0 as usize).is_some_and(|&s| s < units.len() as i64)).filter_map(|(_, p)| page_mark.get(p.2 + 5).map(|v| v >> 1 & 1)).collect();
        if segs.contains(&1) { g.page_segs = segs; }
        // 最後の行までの割りがあれば -1、途中までなら、分かっている用紙の替わり目の数
        if !pages.is_empty() { g.page_mark = Some(if !l.part && pages.iter().any(|p| p.1 + 1 >= l.starts.len() as i64) { -1 } else { l.pages.len() as i64 }); }
    }
    w_graph(j, &g);
    true
}

/// pageSetup
/// 【変更 0.10731】hdr: /Header の中身。Some なら柱 (headers) のうち /Header に place − 1 番の中身のあるものだけを残し、中身を blocks に書く (readJtd の柱。jtd_read.rs)
pub(crate) fn page_setup(b: &[u8], j: &mut J, hdr: Option<&[u8]>) -> bool {
    let recs = view_recs(b);
    if recs.is_empty() { return false; }
    setup_of(&recs, j, hdr, 0)
}

/// 【追加 0.12211】/PageLayoutStyle の用紙のスタイル → [[スタイルの番号, pageSetup と同じ形], …]。view は /DocumentViewStyles (スタイルに無い値の元)、hdr は /PageLayoutStyleHeader。
/// サブ 1 (名前 → 区画の番号) とサブ 2 (名前 → スタイルの番号) を名前で結び、区画 (サブの番号 = 区画の番号) の記録を、文書の記録の後ろに足して読む
fn page_styles(view: &[u8], b: &[u8], hdr: &[u8], j: &mut J) {
    j.s("[");
    let list = subs(b).unwrap_or_default();
    let sub = |id: u32| list.iter().find(|x| x.0 == id).map(|x| &x.1[..]);
    let names = |id: u32, wide: usize| -> Vec<(Vec<u8>, u32)> {   // u16 個数、(u16 字数、名前、番号) × 個数
        let mut out = Vec::new();
        let Some(d) = sub(id) else { return out; };
        let mut o = 2usize;
        for _ in 0..be16(d, 0).unwrap_or(0).min(256) {
            let n = be16(d, o).unwrap_or(0) as usize * 2;
            let (Some(name), Some(v)) = (d.get(o + 2..o + 2 + n), if wide == 4 { be32(d, o + 2 + n) } else { be16(d, o + 2 + n) }) else { break; };
            out.push((name.to_vec(), v));
            o += 2 + n + wide;
        }
        out
    };
    let regions = names(1, 4);
    let base = view_recs(view);
    let mut first = true;
    for (name, no) in names(2, 2) {
        let Some(region) = regions.iter().find(|x| x.0 == name).map(|x| x.1) else { continue; };
        let Some(d) = sub(region).filter(|d| be16(d, 0) == Some(0x4444)) else { continue; };
        let mut recs = base.clone();
        recs.push((0x4000, &[]));   // ここから後ろがスタイルの記録
        let mut o = 6 + be16(d, 4).unwrap_or(0) as usize * 2;
        while let (Some(tag), Some(len)) = (be16(d, o), be16(d, o + 2)) {
            if tag == 0xffff { break; }
            recs.push((tag, d.get(o + 4..o + 4 + len as usize).unwrap_or(&[])));
            o += 4 + len as usize;
        }
        let at = j.0.len();
        if !first { j.s(","); }
        j.s("["); j.int(no as i64); j.s(",");
        if setup_of(&recs, j, Some(hdr), region as i64 * 9) { j.s("]"); first = false; } else { j.0.truncate(at); }
    }
    j.s("]");
}

/// /DocumentViewStyles の記録の並び (読めなければ空)
fn view_recs(b: &[u8]) -> Vec<(u32, &[u8])> {
    let mut recs: Vec<(u32, &[u8])> = Vec::new();
    if b.len() < 10 || b[0] != 0 || b[1] != 1 || b[2] != 0 || b[3] != 2 || b[4] != 0x10 || b[5] != 0 { return recs; }
    let end = (10u64 + be32(b, 6).unwrap_or(0) as u64).min(b.len() as u64) as usize;
    let mut i = 10usize;
    while i + 4 <= end {
        let tag = be16(b, i).unwrap_or(0);
        let len = be16(b, i + 2).unwrap_or(0) as usize;
        recs.push((tag, &b[(i + 4).min(end)..(i + 4 + len).min(end)]));
        i += 4 + len;
    }
    recs
}

/// 【追加 0.12601】禁則文字の一覧 (1008 行頭・1009 行末)。「マスク 1 バイト + 立っているビットの数の u16」のくり返しで、0 が終わり。
/// 立っていないビットの位置は標準の一覧 std のその位置の字。標準と同じ字の集まりなら None (読めないときも None)
fn kinsoku(p: &[u8], std: &[u16]) -> Option<Vec<u16>> {
    let (mut out, mut i, mut at): (Vec<u16>, usize, usize) = (Vec::new(), 0, 0);
    'all: loop {
        let m = *p.get(i)?;
        i += 1;
        for bit in 0..8 {
            if m & (1 << bit) != 0 {
                let v = be16(p, i)? as u16;
                i += 2;
                if v == 0 { break 'all; }
                out.push(v);
            } else if let Some(&v) = std.get(at) { out.push(v); }
            at += 1;
            if at > 512 { return None; }
        }
    }
    if out.len() == std.len() && std.iter().all(|c| out.contains(c)) { None } else { Some(out) }
}
/// 標準の禁則文字 (行頭 27 字・行末 13 字。並びの順は推し量り)
const NO_HEAD_STD: &str = "、。，．？！）〕］｝〉》」』】,.?!)]}｡｣､ﾞﾟ";
const NO_TAIL_STD: &str = "（〔［｛〈《「『【([{｢";

/// 用紙の記録の並び → pageSetup の JSON。hdr は柱の中身、hdr_at は場所 1 の柱のサブの番号 (文書は 0、スタイルは 区画の番号 × 9)
fn setup_of(recs: &[(u32, &[u8])], j: &mut J, hdr: Option<&[u8]>, hdr_at: i64) -> bool {
    // マスク 1 バイト + 立っているビットの値
    let group = |p: &[u8], at: usize, sizes: [u8; 8]| -> Option<([Option<u32>; 8], usize)> {
        if at >= p.len() { return None; }
        let mask = p[at];
        let mut i = at + 1;
        let mut f = [None; 8];
        for bit in 0..8 {
            if mask & (1 << bit) == 0 { continue; }
            let sz = sizes[bit];
            f[bit] = Some(match sz { 1 => *p.get(i)? as u32, 2 => be16(p, i).unwrap_or(0), 4 => be32(p, i).unwrap_or(0), _ => return None });
            i += sz as usize;
        }
        Some((f, i))
    };
    let mut paper = [21000u32, 29700];
    let mut margins = [3200u32, 3000, 3000, 2500];   // 【変更 0.12201】上の余白が省かれた文書は 32 mm (30 mm としていた。PDF の字の位置と、(297 − 32 − 下) ÷ 行数 = /PageMark の行送り の両方が合う)   // 【変更 0.12141】右の余白が省かれた文書は 25 mm (30 mm としていた。PDF の折り返した行の右端が、省かれた文書のどれでも用紙の右から 25 mm だった)
    let (mut half_chars, mut lines, mut font, mut vertical) = (80u32, 40u32, 370u32, false);
    let (mut west_font, mut digit_font): (Option<u32>, Option<u32>) = (None, None);   // 【追加 0.12221】英字と数字の書体
    let (mut default_font, mut col_gap, mut col_gap3, mut page_start, mut columns): (Option<u32>, Option<u32>, Option<u32>, Option<i32>, Option<u32>) = (None, None, None, None, None);
    let (mut pitch, mut by_count, mut step): (Option<i32>, bool, bool) = (None, false, false);   // 標準の字間 (1/1024 字) と、字送りを 1 行の字数から決める印
    let mut grid = false;   // 【追加 0.12311】行取り
    let mut yk_off = false;   // 【追加 0.12921】続いた約物を半角に詰めない文書
    let mut mirror = false;   // 【追加 0.13211】偶数ページで左右の余白を入れ替える (1002 の 3 つ目の組のビット 2 の値 1)
    let mut line_gap: Option<u32> = None;   // 【追加 0.12251】行間 (1/100 mm)
    let mut font_alt: Option<u32> = None;   // 【追加 0.12881】先頭の印が 03 00 の形の 4006 の字の大きさ (/PageMark の字の大きさと同じ時だけ使う)
    let mut justify = 2u8;   // 折り返した行の右端をそろえるか (2 本文とセル、1 本文だけ、0 そろえない)
    let (mut no_head, mut no_tail): (Option<Vec<u16>>, Option<Vec<u16>>) = (None, None);   // 【追加 0.12601】標準と違う禁則文字
    let mut headers: Vec<(u32, u32, f64, Option<f64>)> = Vec::new();
    let mut header_align: Vec<(u32, u32)> = Vec::new();
    for &(tag, p) in recs {
        if tag == 0x1001 {
            if let Some((f, _)) = group(p, 0, [2, 4, 4, 1, 0, 1, 1, 0]) { if let Some(v) = f[1] { paper[0] = v; } if let Some(v) = f[2] { paper[1] = v; } }   // 【変更 0.14351】ビット 0 は 2 バイト (横向きなどの文書で立つ。数えないと記録ごと捨てて A4 縦になる)
        } else if tag == 0x1002 {
            let g1 = group(p, 0, [0, 0, 0, 0, 2, 0, 0, 2]);
            let g2 = g1.and_then(|(_, n)| group(p, n, [1, 0, 2, 2, 2, 2, 2, 2]));
            if let Some((f, next)) = g2 {
                for k in 0..4 { if let Some(v) = f[3 + k] { margins[k] = v; } }
                if let Some(v) = f[7] { col_gap = Some(v); }
                if let Some(&m) = p.get(next)
                    && m & 0x08 == 0 {
                        let mut i = next + 1;
                        if m & 1 != 0 { if let Some(v) = be32(p, i) { page_start = Some(v as i32); } i += 4; }
                        if m & 2 != 0 { if let Some(&v) = p.get(i) && (1..=3).contains(&v) { columns = Some(v as u32 + 1); } i += 1; }
                        if m & 4 != 0 { mirror = p.get(i) == Some(&1); i += 1; }
                        if m & 0x10 != 0 { vertical = p.get(i) == Some(&1); i += 1; }
                        if m & 0x40 != 0 && m & 0x20 == 0 && let Some(v) = be16(p, i) { col_gap3 = Some(v); }
                    }
            }
        } else if tag == 0x4000 {   // 【追加 0.12211】ここから用紙のスタイル。柱と段組は文書のものを引き継がない
            headers.clear(); header_align.clear(); columns = None; vertical = false; font_alt = None; mirror = false;
        } else if tag == 0x4001 {   // 用紙の大きさ (1001 の後ろのマスクと同じ並び。ビット 0 が 2 バイト。横向きの用紙は幅 297・高さ 210 と入っている)
            if let Some((f, _)) = group(p, 0, [2, 4, 4, 1, 1, 1, 1, 1]) { if let Some(v) = f[1] { paper[0] = v; } if let Some(v) = f[2] { paper[1] = v; } }
        } else if tag == 0x4002 {   // 余白・段の間 (1002 の 2 つ目のマスクと同じ並びだが、ビット 2 は 1 バイト)
            // 【変更 0.13041】ビット 0 の値は 2 バイト (1 バイトで読むと、後ろの余白が 1 バイトずつずれる)
            if let Some((f, _)) = group(p, 0, [2, 1, 1, 2, 2, 2, 2, 2]) {
                for k in 0..4 { if let Some(v) = f[3 + k] { margins[k] = v; } }
                if let Some(v) = f[7] { col_gap = Some(v); }
            }
        } else if tag == 0x4006 {   // 字の大きさ・書体・字間。頭の 2 バイトの後ろは 1006 と同じ大きさ・書体、次の 3F の組の 2 つ目が字間
            if p.len() >= 7 && p[0] == 3 && p[1] == 0 && p[2] & 1 != 0 { font_alt = be32(p, 3).filter(|&v| v > 0 && v < 10000); }
            if let Some((f, k)) = group(p, 2, [4, 2, 2, 2, 2, 1, 1, 2]) {
                if let Some(v) = f[0] && v > 0 { font = v; }
                if let Some(v) = f[1] { default_font = Some(v); }
                if let Some(v) = f[3] { west_font = Some(v); }
                if let Some(v) = f[4] { digit_font = Some(v); }
                if p.get(k) == Some(&0x3f) { pitch = be16(p, k + 2).map(|v| s16(v as u16)).filter(|v| v.abs() <= 1024); }
            }
        } else if tag == 0x1007 {
            // 【追加 0.12311】2 つ目の印のビット 1 の値のビット 0 = 行取り
            if let Some((_, n)) = group(p, 0, [0, 0, 1, 0, 0, 0, 0, 2]) && let Some((f, _)) = group(p, n, [1, 1, 1, 0, 0, 0, 0, 1]) { grid = f[1].is_some_and(|v| v & 1 != 0); }
            // 【追加 0.12921】1 つ目の印のビット 2 の値のビット 1 が 0 の文書は、続いた約物を詰めない
            if let Some((f, _)) = group(p, 0, [0, 0, 1, 0, 0, 0, 0, 2]) && let Some(v) = f[2] { yk_off = v & 2 == 0; }
        } else if tag == 0x100b || tag == 0x400a {
            by_count = p.first().is_some_and(|m| m & 1 != 0) && p.get(1) == Some(&1);   // 【変更 0.12211】印は初めの値の 1 だけ (字数が既定の 40 字で省かれた文書にも付く)
            if let Some((f, next)) = group(p, 0, [1, 2, 1, 2, 1, 2, 1, 2]) {   // 【変更 0.13591】印のビット 3・5 にも 2 バイトの値がある (0.13541 までは 0 とみなして記録を読み捨てた)
                if let Some(v) = f[7] && v > 0 { half_chars = v; }
                step = f[6] == Some(1);
                line_gap = if by_count { f[1] } else { None };   // 【追加 0.12251】初めの値が 1 なら、次の値は行間
                // 【追加 0.12141】次の印の 40 の値が 0 の文書は、折り返した行の右端をそろえない (一太郎の PDF で、折り返した行に半角 1 つ以上の余りのある
                // 45 文書のうち、これの立つ 14 文書はどの行も広がらず、立たない文書は広がった)。初めの印の 40 の値が 1 の文書は、セルの行だけ広がらない
                justify = match p.get(next) { Some(&m) if m & 0x7f == 0x40 && p.get(next + 1) == Some(&0) => 0, _ => if f[6] == Some(1) { 1 } else { 2 } };
            }
        } else if tag == 0x1008 {
            no_head = kinsoku(p, &NO_HEAD_STD.encode_utf16().collect::<Vec<u16>>());
        } else if tag == 0x1009 {
            no_tail = kinsoku(p, &NO_TAIL_STD.encode_utf16().collect::<Vec<u16>>());
        } else if tag == 0x100d || tag == 0x4008 {
            if !p.is_empty() && p[0] & 2 != 0 && let Some(v) = be16(p, if p[0] & 1 != 0 { 2 } else { 1 }) && v > 0 { lines = v; }
        } else if tag == 0x1006 && !p.is_empty() {
            // 【変更 0.12111】大きさの無い 1006 の標準の字は 10 pt (353)。字数 × 字送りが本文の幅と合い、PDF の字も 10 pt だった (370 としていた)
            if p[0] & 1 == 0 { font = 353; } else if let Some(v) = be32(p, 1) && v > 0 { font = v; }
            if p[0] & 2 != 0 && let Some(v) = be16(p, if p[0] & 1 != 0 { 5 } else { 1 }) { default_font = Some(v); }
            // 【追加 0.12221】印 8 が英字、印 10 が数字の書体の番号 (fffe = 漢字の書体と同じ、fffd = 英字の書体と同じ)
            let at = |bits: usize| 1 + [4usize, 2, 2, 2].iter().take(bits).enumerate().map(|(i, n)| if p[0] & (1 << i) != 0 { *n } else { 0 }).sum::<usize>();
            if p[0] & 8 != 0 && let Some(v) = be16(p, at(3)) { west_font = Some(v); }
            if p[0] & 16 != 0 && let Some(v) = be16(p, at(4)) { digit_font = Some(v); }
            // 【追加 0.12111】標準の字間: 大きさ・書体 (印 1) の後ろに 2 バイト、印 2 (1 が 1 バイト、2 が字間 BE16 符号つき 1/1024 字)。
            // 一太郎の PDF の字送り (334 件) と 0.04 mm 以内で合うのは 314 件 (本文の幅 ÷ 1 行の字数では 245 件)
            // 【変更 0.12141】印 1 の 20・40・80 は、それぞれ 1 バイトを足す
            let k = 3 + (p[0] >> 5).count_ones() as usize + [4usize, 2, 2, 2, 2].iter().enumerate().map(|(i, n)| if p[0] & (1 << i) != 0 { *n } else { 0 }).sum::<usize>();
            pitch = match p.get(k) { Some(&m) if m & 2 != 0 => be16(p, k + 1 + (m & 1) as usize).map(|v| s16(v as u16)).filter(|v| v.abs() <= 1024), _ => None };
        } else if (tag & 0xf0ff) == 0x3006 && (1..=9).contains(&(tag >> 8 & 15)) && p.len() >= 3 && p[0] == 3 {
            let k = tag >> 8 & 15;
            let m = p[2];
            let mut jx = 3usize;
            let (mut on, mut dist) = (false, 0u32);
            // 【変更 0.12741】出し方 (なければ 0): 反対のページ用の 3306・3706 は 3 のとき、3206・3606 は 0 以外で出す (2 は別の形)。ほかは 1
            if m & 1 != 0 { let mode = p.get(jx).copied().unwrap_or(0); on = match k { 2 | 6 => mode != 0, 3 | 7 => mode == 3, _ => mode == 1 }; jx += 1; }
            if m & 2 != 0 { jx += 1; }
            let mut below = None;   // 【追加 0.12741】下の柱: 紙の端からの距離が 0 のときは、次の値が本文の下端から柱の上端までの距離
            if m & 4 == 0 && m & 8 != 0 { dist = be16(p, jx).unwrap_or(0); if dist == 0 && m & 0x10 != 0 && k >= 4 { below = be16(p, jx + 2).filter(|&v| v > 0 && v < 10000).map(|v| v as f64 / 100.0); } }
            headers.retain(|h| h.0 != k);   // 【変更 0.12741】同じ場所の記録は、後のものを使う
            if on && m & 4 == 0 {
                let al = header_align.iter().find(|e| e.0 == k).map_or(0, |e| e.1);
                headers.push((k, al, dist as f64 / 100.0, below));
            }
        } else if (tag & 0xf0ff) == 0x3007 && (1..=9).contains(&(tag >> 8 & 15)) && p.len() >= 4 && p[1] & 0x20 != 0 {
            let k = tag >> 8 & 15;
            let a = (p[p.len() - 2] as u32).min(2);
            if let Some(e) = header_align.iter_mut().find(|e| e.0 == k) { e.1 = a; } else { header_align.push((k, a)); }
            for h in headers.iter_mut() { if h.0 == k { h.1 = a; } }
        }
    }
    let mm = |v: u32| v as f64 / 100.0;
    let (mut w, mut h) = (mm(paper[0]), mm(paper[1]));
    if !((50.0..=1500.0).contains(&w) && (50.0..=1500.0).contains(&h)) { w = 210.0; h = 297.0; }
    let (mut t, mut bo, mut l, mut r) = (mm(margins[0]), mm(margins[1]), mm(margins[2]), mm(margins[3]));
    let ok = |a: f64, z: f64, total: f64| a >= 0.0 && z >= 0.0 && a + z < total * 0.9;
    if !ok(t, bo, h) { t = 30.0; bo = 30.0; }
    if !ok(l, r, w) { l = 30.0; r = 30.0; }
    let pt = pt_of(font as f64);
    let font_pt = if (4.0..=100.0).contains(&pt) { pt } else { 10.5 };
    let mut cols = columns.unwrap_or(1);
    let mut gap = match col_gap { Some(v) => v as f64 / 100.0, None => font_pt * 25.4 / 72.0 * 2.0 };
    if cols > 1 && (w - l - r - gap * (cols as f64 - 1.0)) / (cols as f64) < 20.0 { cols = 1; }
    if cols == 1 { gap = 0.0; }
    let ps = match page_start { Some(v) if (v as i64).abs() < 100000 => v as i64, _ => 1 };
    headers.sort_by_key(|h| h.0);
    j.s("{\"paperMm\":["); j.num(w); j.s(","); j.num(h); j.s("],\"marginsMm\":[");
    for (k, v) in [t, bo, l, r].iter().enumerate() { if k > 0 { j.s(","); } j.num(*v); }
    j.s("],\"charsPerLine\":"); j.num((half_chars as f64 / 2.0).max(4.0).min(400.0));
    j.s(",\"linesPerPage\":"); j.num((lines as f64).max(2.0).min(400.0));
    j.s(",\"fontPt\":"); j.num(font_pt);
    if let Some(v) = font_alt { j.s(",\"fontAlt\":"); j.int(v as i64); }
    j.s(",\"columns\":"); j.int(cols as i64); j.s(",\"colGapMm\":"); j.num(gap);
    j.s(",\"colGapRawMm\":"); j.num(match col_gap3 { Some(v) => v.min(10000) as f64 / 100.0, None => 0.0 });
    j.s(",\"vertical\":"); j.b(vertical);
    j.s(",\"headers\":[");
    let texts = match hdr { Some(hb) if !headers.is_empty() => Some(header_graphs(hb)), _ => None };
    let mut k = 0usize;
    for hd in headers.iter() {
        let g = match &texts { Some(t) => match t.iter().find(|x| x.0 as i64 == hdr_at + hd.0 as i64 - 1) { Some(x) => Some(&x.1), None if hd.0 == 3 || hd.0 == 7 => None, None => continue }, None => None };   // 【変更 0.12741】反対のページ用は、中身が無くても残す (そのページに主の柱を出さないため)
        if k > 0 { j.s(","); }
        k += 1;
        j.s("{\"place\":"); j.int(hd.0 as i64); j.s(",\"align\":"); j.int(hd.1 as i64); j.s(",\"distMm\":"); j.num(hd.2);
        if let Some(v) = hd.3 { j.s(",\"belowMm\":"); j.num(v); }
        if let Some(g) = g { j.s(",\"blocks\":"); w_graph(j, g); }
        j.s("}");
    }
    j.s("],\"pageStart\":"); j.int(ps);
    if let Some(v) = default_font { j.s(",\"defaultFont\":"); j.int(v as i64); }
    // 【追加 0.12221】数字の書体が無いか fffd なら英字の書体。漢字の書体と同じものは出さない
    for (key, v) in [(",\"westFont\":", west_font), (",\"digitFont\":", if digit_font.is_none_or(|v| v == 0xfffd) { west_font } else { digit_font })] {
        if let Some(v) = v && v < 0xff00 && Some(v) != default_font { j.s(key); j.int(v as i64); }
    }
    // 【追加 0.12211】字数で決める字送りは、40 の値が 1 の文書では字間を 5% 刻みに切り捨てる (0.98% → 0%、5.4% → 5%、15.2% → 15%。一太郎の PDF と区別できる 51 件のうち 50 件で合った)
    let size = font_pt * 25.4 / 72.0;
    let line = if vertical { h - t - bo } else { (w - l - r - gap * (cols as f64 - 1.0)) / cols as f64 };
    let over = line / (half_chars as f64 / 2.0).max(4.0) / size - 1.0;
    let ls = if !by_count { pitch.map(|v| v as f64 / 1024.0) } else if step && over >= 0.0 { Some((over * 20.0 + 1e-6).floor() / 20.0) } else { None };
    if let Some(v) = ls { j.s(",\"charPitch\":"); j.num(v); }
    if let Some(v) = line_gap && v < 10000 { j.s(",\"lineStep\":"); j.int(font as i64 + v as i64); }
    if grid && by_count && step { j.s(",\"lineGrid\":true"); }
    if by_count { j.s(",\"byCount\":true"); }   // 【追加 0.13151】字送りを 1 行の字数で決める
    if justify < 2 { j.s(",\"justify\":"); j.int(justify as i64); }
    if yk_off { j.s(",\"noYk\":true"); }
    if mirror { j.s(",\"mirror\":true"); }
    if let Some(v) = &no_head { j.s(",\"noHead\":"); j.u16s(v); }
    if let Some(v) = &no_tail { j.s(",\"noTail\":"); j.u16s(v); }
    j.s("}");
    true
}

/// headerTexts: [[番号, 組み立て], …]
fn header_texts(b: &[u8], j: &mut J) {
    j.s("[");
    for (k, (id, g)) in header_graphs(b).iter().enumerate() {
        if k > 0 { j.s(","); }
        j.s("["); j.int(*id as i64); j.s(","); w_graph(j, g); j.s("]");
    }
    j.s("]");
}
// 【追加 0.12741】柱のページ番号の欄。
// 欄は「前に計算した結果の区間 (例「48」)」と「欄コード %P の区間」の組で、結果の区間の字を
// ページ番号の印 U+FDD0 に替える (後ろの詰め物の 0 は読み飛ばされる。文字の書式の位置は変えない)
fn page_fields(u: &mut [u16]) {
    for i in 11..u.len().saturating_sub(3) {
        if u[i..i + 4] != [0x1d, 0x25, 0x50, 0x1e] { continue; }
        let e = i - 11;   // 結果の区間を閉じる 1E
        if u[e] != 0x1e || u[e + 4] != 0x1f || u[e + 5] != 0x1c { continue; }
        let Some(s) = (e.saturating_sub(16)..e).rev().find(|&s| u[s] == 0x1d) else { continue; };
        if s + 1 == e { continue; }
        u[s + 1] = 0xfdd0;
        u[s + 2..e].fill(0);
    }
}

fn header_graphs(b: &[u8]) -> Vec<(u32, Graph)> {   // 番号ごとの部分の並びから、中身 (文字か図) のある部分だけを段落の組にする 【変更 0.10731】headerTexts の中身 (サブの番号と組み立て)。page_setup の柱にも使う
    let mut out: Vec<(u32, Graph)> = Vec::new();
    if let Some(list) = subs(b) {
        for (id, data) in list.iter().take(256) {
            if out.iter().any(|x| x.0 == *id) { continue; }
            let Some((mut units, st)) = text_sub(data) else { continue; };
            page_fields(&mut units);
            let g = build(&units, At { st: &st, off: 0 }, None);
            let keep = g.blocks.iter().any(|bl| match bl { Blk::T(_) => true, Blk::P(p) => g.paras[*p].runs.iter().any(|r| r.text.iter().any(|&c| !js_ws(char::from_u32(c as u32).unwrap_or('x')))) });
            if !keep { continue; }
            out.push((*id, g));
        }
    }
    out
}

/// frames
pub(crate) struct Frame { pub(crate) id: u32, pub(crate) kind: u32, pub(crate) item: u32, pub(crate) x: i32, pub(crate) y: i32, pub(crate) w: u32, pub(crate) h: u32, pub(crate) fixed: bool, pub(crate) on_text: bool, pub(crate) wrap: u32, pub(crate) h_align: u32,
    pub(crate) inline: bool, pub(crate) from_body: bool, pub(crate) over: bool , pub(crate) behind: bool, pub(crate) lap: bool }   // 【追加 0.12551】lap: 文字と重ねて置く (語 21 = 4。文字はよけない)   // 【追加 0.12421】inline: 字のように行に並ぶ (語 6 = 0)、from_body: 用紙に固定した枠を本文の左上から測る (語 7 = 0)、over: 文字がよけない (語 21 = 1)
pub(crate) fn frames_of(b: &[u8]) -> Vec<Frame> {   // 枠の記録 (0x0102) の並びを読んで Frame の一覧にする (4096 まで)。先頭が文書全体の枠で、ほかがすべてその中に収まるなら、全体の枠を外して座標を差し引く
    let mut out: Vec<Frame> = Vec::new();
    let mut o = 8usize;
    while o + 4 <= b.len() && out.len() < 4096 {
        let t = be16(b, o).unwrap_or(0);
        let l = be16(b, o + 2).unwrap_or(0) as usize;
        if l == 0 { break; }
        if t == 0x0102 && l >= 38 && o + 42 <= b.len() {
            let w = |i: usize| be16(b, o + 4 + i * 2).unwrap_or(0);
            out.push(Frame { id: w(1), kind: w(2), item: w(4), x: be32(b, o + 26).unwrap_or(0) as i32, y: be32(b, o + 30).unwrap_or(0) as i32, w: be32(b, o + 34).unwrap_or(0), h: be32(b, o + 38).unwrap_or(0),
                fixed: w(6) == 2, on_text: w(5) == 1, wrap: if o + 4 + 52 <= b.len() { w(25) } else { 0 }, h_align: w(9),
                inline: w(6) == 0, from_body: w(6) == 2 && w(7) == 0, over: o + 4 + 44 <= b.len() && w(21) == 1, behind: w(5) == 1, lap: o + 4 + 44 <= b.len() && w(21) == 4 });
        }
        o += 4 + l;
    }
    if out.len() > 1 && out[0].id == 0 && out[0].kind == 2 && out[0].w > 0 && out[0].h > 0 {
        let (fx, fy, fw, fh, ff, fo) = (out[0].x as i64, out[0].y as i64, out[0].w as i64, out[0].h as i64, out[0].fixed, out[0].on_text);
        if out[1..].iter().all(|f| f.x >= 0 && f.y >= 0 && f.x as i64 + f.w as i64 <= fw && f.y as i64 + f.h as i64 <= fh) {
            for f in out[1..].iter_mut() { f.x = (f.x as i64 + fx) as i32; f.y = (f.y as i64 + fy) as i32; f.fixed = ff; f.on_text = fo; f.inline = false; f.from_body = false; if f.h_align == 1 { f.h_align = 0; } }
        }
    }
    out
}
fn w_frame(j: &mut J, f: &Frame) {   // 枠 (Frame) を JSON で書く
    j.s("{\"id\":"); j.int(f.id as i64); j.s(",\"kind\":"); j.int(f.kind as i64); j.s(",\"item\":"); j.int(f.item as i64);
    j.s(",\"x\":"); j.int(f.x as i64); j.s(",\"y\":"); j.int(f.y as i64); j.s(",\"w\":"); j.int(f.w as i64); j.s(",\"h\":"); j.int(f.h as i64);
    j.s(",\"fixed\":"); j.b(f.fixed); j.s(",\"onText\":"); j.b(f.on_text); j.s(",\"wrap\":"); j.int(f.wrap as i64); j.s(",\"hAlign\":"); j.int(f.h_align as i64); j.s("}");
}

/// footnotes: [[番号, 組み立て], …]
pub(crate) fn footnotes(b: &[u8], j: &mut J) {
    j.s("[");
    let mut count = 0usize;
    if let Some(list) = subs(b) {
        for (_, data) in list.iter().take(16) {
            let Some((units, st)) = text_sub(data) else { continue; };
            let mut s0 = 0usize;
            for t in tokens_of(&units).as_chunks::<7>().0 {
                if t[0] != 3 || t[2] != 0x0d || count >= 4096 { continue; }
                let e = t[1] as usize;
                let mut g = build(&units[s0.min(e)..e], At { st: &st, off: s0 as i64 }, None);
                s0 = e + 1;
                let mut marker: Vec<u16> = Vec::new();
                let first = g.blocks.iter().find_map(|bl| if let Blk::P(p) = bl { Some(*p) } else { None });
                if let Some(p) = first {
                    let para = &mut g.paras[p];
                    if !para.runs.is_empty() && para.runs[0].note { marker = para.runs.remove(0).text; }
                }
                if count > 0 { j.s(","); }
                count += 1;
                j.s("["); j.u16s(&marker); j.s(","); w_graph(j, &g); j.s("]");
            }
        }
    }
    j.s("]");
}

/// background: {"color", "pic": {"mime", "at", "len"}} か null
pub(crate) fn background(b: &[u8], j: &mut J) {
    let none = |j: &mut J| j.s("null");
    if b.len() < 14 { return none(j); }
    let mut o = 8usize;
    let Some(t0) = be16(b, o) else { return none(j); };
    if t0 == 0xffff { o += 6; } else { o += 6 + 2 * (be32(b, o + 2).unwrap_or(0) as usize).min(4096); if be16(b, o) == Some(0xffff) { o += 6; } }
    let (mut kind, mut color, mut pic): (u32, Option<String>, Option<(&str, usize, usize)>) = (0, None, None);
    for _ in 0..64 {
        let (Some(t), Some(l)) = (be16(b, o), be32(b, o + 2)) else { break; };
        if t == 0xfffe { break; }
        let d0 = o + 6;
        let l = l as usize;
        if l > b.len() - d0 { break; }   // 【修正 0.12461】d0 + l は 32 ビットであふれ、壊れた長さで文書が開けなかった
        let d = &b[d0..d0 + l];
        if t == 0x0c { kind = be32(b, d0).unwrap_or(0); }
        else if t == 0x0d {
            let sig = |s: &[u8]| s.iter().enumerate().all(|(i, &c)| d.get(i) == Some(&c));
            let mime = if sig(&[0x89, 0x50, 0x4e, 0x47]) { Some("image/png") } else if sig(&[0x47, 0x49, 0x46, 0x38]) { Some("image/gif") } else if sig(&[0xff, 0xd8, 0xff]) { Some("image/jpeg") } else if sig(&[0x42, 0x4d]) { Some("image/bmp") } else { None };
            pic = mime.map(|m| (m, d0, l));
        } else if t == 0x10 && l >= 4 {
            let mut s = String::from("#"); hex2(&mut s, d[3] as u32); hex2(&mut s, d[2] as u32); hex2(&mut s, d[1] as u32); color = Some(s);
        }
        o = d0 + l;
    }
    match (kind, pic, color) {
        (3, Some((m, at, l)), _) => { j.s("{\"color\":null,\"pic\":{\"mime\":\""); j.s(m); j.s("\",\"at\":"); j.int(at as i64); j.s(",\"len\":"); j.int(l as i64); j.s("}}"); }
        (1, _, Some(c)) => { j.s("{\"color\":"); j.str(&c); j.s(",\"pic\":null}"); }
        _ => none(j),
    }
}

/// /LayoutBox の枠のスタイル (boxStyles)
struct BoxStyle { pad: [u32; 4], pad_bits: [Option<u32>; 4], vertical: bool, size: Option<u32>, line: Option<u32>, gap: Option<u32>, half_chars: Option<u32>, text_color: Option<String>,
    end6009: Option<u32>, line_u8: bool, kind: u32, shape: Option<(u32, u32, String, u32, u32, String)>, tail: Option<Vec<u8>>, fill_type: u32, fill_color: String, stops: Vec<(f64, String)>, angle: u32, grad_kind: u32, next: Option<u32> }
fn box_styles(b: &[u8]) -> Vec<BoxStyle> {   // 囲みの様式の記録 (0x0201 と中の 0x6668 の下位記録) を読んで BoxStyle の一覧にする (余白・縦書き・大きさ・線・塗り・影など)
    let mut out: Vec<BoxStyle> = Vec::new();
    let mut o = 8usize;
    let b32 = |o: usize| be32(b, o).unwrap_or(0);
    while o + 4 <= b.len() && out.len() < 4096 {
        let tag = be16(b, o).unwrap_or(0);
        let len = be16(b, o + 2).unwrap_or(0) as usize;
        if tag == 0x0201 {
            out.push(BoxStyle { pad: [0; 4], pad_bits: [None; 4], vertical: false, size: None, line: None, gap: None, half_chars: None, text_color: None, end6009: None,
                line_u8: false, kind: 0, shape: None, tail: None, fill_type: 0, fill_color: "#000000".into(), stops: Vec::new(), angle: 0, grad_kind: 0, next: None });
            // 【追加 0.18231】8 バイトの中身は 前の枠の番号・次の枠の番号 (無ければ FFFFFFFF)
            if len == 8 && let (Some(st), Some(n)) = (out.last_mut(), be32(b, o + 8)) { st.next = (n != 0xffff_ffff && n != 0).then_some(n); }
            o += 4 + len;
        } else if tag == 0x6668 && o + 6 <= b.len() {
            let end = (o + 6 + be16(b, o + 4).unwrap_or(0) as usize).min(b.len());
            let mut q = o + 6;
            while q + 4 <= end {
                let t = be16(b, q).unwrap_or(0);
                let l = be16(b, q + 2).unwrap_or(0) as usize;
                if let Some(st) = out.last_mut()
                    && q + 4 + l <= end {
                        if t == 0x6006 && l >= 1 {
                            let f = b[q + 4];
                            let mut p = q + 5;
                            if f & 1 != 0 { st.vertical = b.get(p) == Some(&1); p += 1; }
                            if f & 2 == 0 { for k in 0..4 { if f & (4 << k) != 0 && p + 2 <= q + 4 + l { st.pad_bits[k] = Some(be16(b, p).unwrap_or(0).min(3000)); p += 2; } } }
                        }
                        if t == 0x6004 && l >= 7 && b[q + 4] == 3 {
                            let v = b32(q + 7);
                            st.size = if (100..=10000).contains(&v) { Some(v) } else { None };
                            // 【変更 0.18161】字の色の 00 BB GG RR は中身の終わりから 27 バイト前 (長さ 75 なら 48。71・73 の記録は固定の位置では隣の値を読んで緑になる)
                            let c = if l >= 60 { q + 4 + l - 27 } else { 0 };
                            if c > 0 && c + 4 <= b.len() && b[c] == 0 && (b[c + 1] != 0 || b[c + 2] != 0 || b[c + 3] != 0) {
                                let mut s = String::from("#"); hex2(&mut s, b[c + 3] as u32); hex2(&mut s, b[c + 2] as u32); hex2(&mut s, b[c + 1] as u32); st.text_color = Some(s);
                            }
                        }
                        let tail = if l >= 4 { be32(b, q + l) } else { None };
                        if t == 0x6009 {
                            st.end6009 = tail;
                            // 【変更 0.12421】最後の u32 が 8 の枠も、行間は使う (PDF の行の送り 3.70 mm = 字 3.18 + 行間 0.52)。1 行の字数は使わない (PDF の字の位置と合わない)。これまでは両方とも捨てていた
                            if l >= 13 && b[q + 4] == 0xff && b[q + 5] == 1 {
                                let g = be16(b, q + 6).unwrap_or(0);
                                st.gap = if g <= 3000 { Some(g) } else { None };
                                if b[q + 14] == 1 && tail != Some(8) { let hc = be16(b, q + 15).unwrap_or(0); st.half_chars = if (2..=1000).contains(&hc) { Some(hc) } else { None }; }
                            }
                        }
                        if t == 0x6007 && l >= 3 {
                            let f = b[q + 4];
                            let at = q + 5 + (f & 1) as usize;
                            st.line_u8 = f & 1 != 0;
                            if f & 2 != 0 && at + 2 <= q + 4 + l { st.line = be16(b, at); }
                        }
                    }
                q += 4 + l;
            }
            if let Some(st) = out.last_mut() {
                let order = if st.end6009 == Some(8) { [0, 1, 2, 3] } else { [2, 3, 0, 1] };
                for k in 0..4 { if let Some(v) = st.pad_bits[k] { st.pad[order[k]] = v; } }
            }
            o = end;
        } else {
            if let Some(st) = out.last_mut() {
                if tag == 0x0401 && len >= 28 && o + 32 <= b.len() {
                    st.shape = Some((b32(o + 12), b32(o + 8), rgb(b32(o + 24)), b32(o + 16), b32(o + 20), rgb(b32(o + 28))));
                    st.kind = b32(o + 4);
                    if len >= 84 && o + 88 <= b.len() { st.tail = Some(b[o + 48..o + 88].to_vec()); }
                }
                if tag == 0x0403 && len >= 8 && o + 12 <= b.len() { st.fill_type = b32(o + 4); st.fill_color = rgb(b32(o + 8)); }
                if tag == 0x0404 && len >= 20 && o + 24 <= b.len() {
                    st.angle = b32(o + 8);
                    st.grad_kind = b32(o + 4);   // 【追加 0.18161】グラデーションの形 (1 = 直線、4 = 中心から広がる四角)
                    let n = b32(o + 20).min(16) as usize;
                    for k in 0..n {
                        if let (Some(p), Some(c)) = (be32(b, o + 24 + 8 * k), be32(b, o + 28 + 8 * k)) { st.stops.push(((p as f64 / 100.0).min(1.0).max(0.0), rgb(c))); }
                    }
                }
            }
            o += 4 + len;
        }
    }
    out
}
fn clamp(v: f64, a: f64, z: f64) -> f64 { a.max(z.min(v)) }   // v を a〜z の範囲に収める (JS の Math.max(a, Math.min(z, v)) と同じ)
fn w_border(j: &mut J, s: &BoxStyle) {   // BoxStyle を囲みの罫線の JSON (色・太さ mm・角の丸み・点線・二重線・塗り・影) にする。線も塗りも無ければ null
    let fill: Vec<(f64, String)> = if s.fill_type == 1 { vec![(0.0, s.fill_color.clone())] } else if s.fill_type == 2 && !s.stops.is_empty() { s.stops.clone() } else { Vec::new() };
    let Some((r, w, color, sx, sy, sc)) = &s.shape else { j.s("null"); return; };
    let (r, w, sx, sy) = (*r as f64, *w as f64, *sx as f64, *sy as f64);
    let out = |j: &mut J, width: f64, radius: f64, dotted: bool, double: bool, line: bool, shadow: Option<(f64, f64)>| {
        j.s("{\"color\":"); j.str(color); j.s(",\"widthMm\":"); j.num(width); j.s(",\"radiusMm\":"); j.num(radius);
        j.s(",\"dotted\":"); j.b(dotted); j.s(",\"double\":"); j.b(double); j.s(",\"line\":"); j.b(line); j.s(",\"fill\":[");
        for (k, (p, c)) in fill.iter().enumerate() { if k > 0 { j.s(","); } j.s("["); j.num(*p); j.s(","); j.str(c); j.s("]"); }
        j.s("],\"angle\":"); j.int(s.angle as i64); if s.grad_kind == 4 && fill.len() > 1 { j.s(",\"square\":true"); } j.s(",\"shadow\":");
        match shadow { Some((a, b)) => { j.s("["); j.num(a); j.s(","); j.num(b); j.s(","); j.str(sc); j.s("]"); } None => j.s("null") }
        j.s("}");
    };
    if let Some(t) = s.tail.as_ref().filter(|t| t.len() >= 40) {
        let line = t[35] != 0 && t[25] != 0;
        if !line && fill.is_empty() { j.s("null"); return; }
        out(j, clamp(w / 100.0, 0.1, 2.0), if t[24] != 0 { clamp(r / 100.0, 0.0, 30.0) } else { 0.0 }, line && t[23] != 0, line && t[29] == 3, line,
            if t[31] != 0 { Some((clamp(sx / 100.0, 0.0, 5.0), clamp(sy / 100.0, 0.0, 5.0))) } else { None });
        return;
    }
    let mut line = s.line.filter(|v| [1, 2, 3, 4, 5, 8, 18, 20].contains(v));
    if line.is_some() && !(!fill.is_empty() || (!s.line_u8 && s.kind != 1500)) { line = None; }
    if line.is_none() && fill.is_empty() { j.s("null"); return; }
    let dotted = match line { Some(v) => if s.line_u8 { v == 2 } else { v <= 4 || v == 18 || v == 20 }, None => false };
    out(j, clamp(w / 100.0, 0.1, 1.0), if s.kind == 150 { clamp(r / 100.0, 0.0, 20.0) } else { 0.0 }, dotted, false, line.is_some(),
        if matches!(line, Some(4) | Some(5) | Some(8)) { Some((clamp(sx / 100.0, 0.0, 5.0), clamp(sy / 100.0, 0.0, 5.0))) } else { None });
}

/// textBoxes。【変更 0.10731】shown: 用紙に置く文字枠だけ (位置と大きさが読めて、線か文字のあるもの。readJtd の formatted.textBoxes。jtd_read.rs)
pub(crate) fn text_boxes(text: &[u8], style: &[u8], frame: &[u8], j: &mut J, shown: bool) {
    j.s("[");
    let Some(list) = subs(text) else { j.s("]"); return; };
    let styles = box_styles(style);
    let fr: Vec<Frame> = frames_of(frame).into_iter().filter(|f| f.kind == 2).collect();
    let out = j;
    let mut first = true;
    let list = &list[..list.len().min(2048)];
    // 【追加 0.18231】文章は番号が同じ枠に入れる。番号の合わない文章がある時は、これまでどおり並び順で当てる
    let by_id = list.iter().all(|(id, _)| fr.iter().any(|f| f.id == *id));
    let at_of = |i: usize, id: u32| if by_id { fr.iter().position(|f| f.id == id).unwrap_or(i) } else { i };
    // 【追加 0.18231】つながった枠の 2 つ目から後は文章を持たないので、空の枠として足す (枠の番号, 様式と枠の順)
    let mut entries: Vec<(u32, Option<&[u8]>, usize)> = list.iter().enumerate().map(|(i, (id, data))| (*id, Some(&data[..]), at_of(i, *id))).collect();
    let mut linked: Vec<u32> = Vec::new();
    if by_id {
        for i in 0..entries.len() {
            let mut k = entries[i].2;
            while let Some(n) = styles.get(k).and_then(|s| s.next) {
                let Some(at) = fr.iter().position(|f| f.id == n) else { break; };
                if linked.contains(&n) || entries.len() >= 4096 { break; }
                linked.push(n);
                if !entries.iter().any(|e| e.0 == n) { entries.push((n, None, at)); }
                k = at;
            }
        }
    }
    for (id, data, k) in entries {
        let j = &mut J(Vec::new());
        let mut nblocks = 0usize;
        j.s("{\"layout\":"); j.int(id as i64); j.s(",\"blocks\":");
        let mut anchors: Vec<u16> = Vec::new();
        match data.and_then(text_sub) {
            Some((units, st)) => {
                let g = build(&units, At { st: &st, off: 0 }, None);
                nblocks = g.blocks.len();
                w_graph(j, &g);
                let mut q = 0usize;
                while q + 8 < units.len() { if units[q] == 28 && units[q + 4] == 0x30 && units[q + 6] == 0x507 { anchors.push(units[q + 8]); } q += 1; }
            }
            None => j.s("null"),
        }
        let s = styles.get(k);
        j.s(",\"pad\":[");
        let pad = s.map_or([200, 200, 100, 100], |s| s.pad);
        for (k, v) in pad.iter().enumerate() { if k > 0 { j.s(","); } j.int(*v as i64); }
        j.s("],\"vertical\":"); j.b(s.is_some_and(|s| s.vertical));
        j.s(",\"sizePt\":"); match s.and_then(|s| s.size) { Some(v) => j.num(pt_of(v as f64)), None => j.s("null") }
        j.s(",\"lineGap\":"); j.oint(s.and_then(|s| s.gap).map(|v| v as i64));
        j.s(",\"halfChars\":"); j.oint(s.and_then(|s| s.half_chars).map(|v| v as i64));
        j.s(",\"textColor\":"); j.ostr(&s.and_then(|s| s.text_color.clone()));
        j.s(",\"border\":");
        let at = j.0.len();
        match s { Some(s) => w_border(j, s), None => j.s("null") }
        let border = &j.0[at..] != b"null";
        j.s(",\"frame\":"); match fr.get(k) { Some(f) => w_frame(j, f), None => j.s("null") }
        let placed = fr.get(k).is_some_and(|f| f.w > 0 && f.h > 0);
        j.s(",\"anchors\":[");
        for (k, a) in anchors.iter().enumerate() { if k > 0 { j.s(","); } j.int(*a as i64); }
        j.s("]");
        if by_id && let Some(n) = s.and_then(|s| s.next) { j.s(",\"next\":"); j.int(n as i64); }
        j.s("}");
        if shown && !(placed && (border || nblocks > 0 || linked.contains(&id))) { continue; }
        if !first { out.s(","); }
        first = false;
        out.0.extend_from_slice(&j.0);
    }
    out.s("]");
}
/// 【追加 0.10731】文字枠ごとの [番号, 文字の中の目印の枠の番号] (text_boxes の anchors と同じ。目印の無い文字枠は除く。readJtd の図形。jtd_read.rs)
pub(crate) fn box_anchors(text: &[u8]) -> Vec<(u32, Vec<u16>)> {
    let mut out = Vec::new();
    let Some(list) = subs(text) else { return out; };
    for (id, data) in list.iter().take(2048) {
        let Some((units, _)) = text_sub(data) else { continue; };
        let mut anchors: Vec<u16> = Vec::new();
        let mut k = 0usize;
        while k + 8 < units.len() { if units[k] == 28 && units[k + 4] == 0x30 && units[k + 6] == 0x507 { anchors.push(units[k + 8]); } k += 1; }
        if !anchors.is_empty() { out.push((*id, anchors)); }
    }
    out
}

/// fonts: [[番号, 名前], …]
pub(crate) fn fonts(b: &[u8], j: &mut J) {
    j.s("[");
    if b.len() >= 10 && &b[0..8] == b"FontV.01" {
        let count = be16(b, 8).unwrap_or(0);
        let mut o = 10usize;
        let mut seen: Vec<u32> = Vec::new();
        let read_z = |o: &mut usize| -> Vec<u16> {
            let mut s = Vec::new();
            while *o + 1 < b.len() { let w = be16(b, *o).unwrap_or(0); *o += 2; if w == 0 { break; } s.push(w as u16); }
            s
        };
        let mut k = 0u32;
        while k < count.min(256) && o + 30 <= b.len() {
            let idx = be16(b, o).unwrap_or(0);
            o += 30;
            let name = read_z(&mut o);
            o += 12;
            read_z(&mut o);
            if !name.is_empty() && !seen.contains(&idx) {
                if !seen.is_empty() { j.s(","); }
                seen.push(idx);
                j.s("["); j.int(idx as i64); j.s(","); j.u16s(&name[..name.len().min(64)]); j.s("]");
            }
            k += 1;
        }
    }
    j.s("]");
}

/// 【追加 0.12111】/TextLayoutStyle の段落スタイル → [{"n": 番号, "sizePt", "font", "pitch", "align", "feed", "indent" (0.12431), "hAlign", "sp" (0.12441)}, …] (無い値は鍵ごと出さない)。
/// 頭の 20 バイトの後に 256 バイトずつの区画が並び、最初の区画は空、次からスタイル 1 つずつ (目印 5555、BE16 長さ、BE16 名前の字数 (終わりの 0 も数える)、
/// 名前、記録の並び)。記録は 50・種類・BE16 長さ・中身。区画の後に、名前と番号の表 (BE16 個数、(BE16 字数、名前、BE16 番号) × 個数) がある。
/// 本文の行ヘッダの TLV 0 番の値はこの番号。見本の 2,856 個のスタイルで、記録の終わりが長さとちょうど合った。
/// 字の記録 (種類 4): 太字などの 2 バイト、印 1 (1 大きさ BE32 1/100 mm、2・4・8・10 書体 BE16 × 4 = 漢字・かな・英字・数字)、80 00、
/// 印 2 (1 が 1 バイト、2 字間 BE16 符号つき 1/1024 字、4・8 横と縦の倍率 BE16)。印 1 の 20・80 が立つものは後ろの並びが分からないので字間を読まない。
/// 段落の記録 (種類 6): 2 バイト、印 (1 揃え 1 バイト、2 折返しの行送り、4 段落の行送り = 種類 1 バイトと BE16)
fn layout_styles(b: &[u8], j: &mut J) {
    j.s("[");
    let w = |i: usize| be16(b, i).unwrap_or(0) as usize;
    let mut recs: Vec<(usize, &[u8])> = Vec::new();   // 区画の頭と名前
    let mut o = 276usize;
    while o + 256 <= b.len() && w(o) == 0x5555 {
        let name = b.get(o + 6..o + 6 + w(o + 4) * 2).unwrap_or(&[]);
        recs.push((o, name));
        o += 256;
    }
    let count = w(o);
    let mut q = o + 2;
    let mut first = true;
    for _ in 0..count.min(4096) {
        let nl = w(q) * 2;
        let Some(name) = b.get(q + 2..q + 2 + nl) else { break; };
        let Some(no) = be16(b, q + 2 + nl) else { break; };
        q += nl + 4;
        let Some(&(at, _)) = recs.iter().find(|r| r.1 == name) else { continue; };
        if no == 0 { continue; }
        if !first { j.s(","); }
        first = false;
        j.s("{\"n\":"); j.int(no as i64);
        let end = (at + w(at + 2)).min(at + 256);
        let mut p = at + 6 + nl;
        while p + 4 <= end && b[p] == 0x50 {
            let (tag, len) = (b[p + 1], w(p + 2));
            let Some(d) = b.get(p + 4..(p + 4 + len).min(end)) else { break; };
            let h = |i: usize| be16(d, i).map(|v| v as u16);
            if tag == 4 && d.len() > 2 {
                let m = d[2];
                let mut k = 3usize;
                if m & 1 != 0 { if let (Some(hi), Some(lo)) = (h(k), h(k + 2)) { let v = ((hi as u32) << 16) | lo as u32; if (35..=35278).contains(&v) { j.s(",\"sizePt\":"); j.num(pt_of(v as f64)); } } k += 4; }
                for bit in [2u8, 4, 8, 16] { if m & bit != 0 { if bit == 2 && let Some(f) = h(k) && f < 0xff00 { j.s(",\"font\":"); j.int(f as i64); } k += 2; } }
                // 【追加 0.18161】字の色: 80 00、印 2 とその値、80 00 80 00、印 3。印 3 の 0x10 が立てば、印 3 の 3 バイト後から 00 BB GG RR
                if m & 0xa0 == 0 && h(k) == Some(0x8000) && let Some(&m2) = d.get(k + 2) {
                    let k3 = k + 3 + (m2 & 1) as usize + 2 * (m2 & 0x0e).count_ones() as usize;
                    if h(k3) == Some(0x8000) && h(k3 + 2) == Some(0x8000) && let Some(&m3) = d.get(k3 + 4) && m3 & 0x10 != 0 && let (Some(hi), Some(lo)) = (h(k3 + 7), h(k3 + 9)) {
                        let v = ((hi as u32) << 16) | lo as u32;
                        if v != 0 && v <= 0xff_ffff { j.s(",\"color\":"); j.str(&rgb(v)); }
                    }
                }
                if m & 0xe0 == 0x40 && h(k) == Some(0x8000) && let Some(&m2) = d.get(k + 2) {
                    let k2 = k + 3 + (m2 & 1) as usize;
                    if m2 & 2 != 0 && let Some(v) = h(k2) { let v = s16(v); if v.abs() <= 2048 { j.s(",\"pitch\":"); j.num(v as f64 / 1024.0); } }
                }
            } else if tag == 11 {
                // 【追加 0.18161】背景の色: 「u16 番号、u16 語数、値」の並び (ここだけ下の桁が先)。番号 0x0C の 4 バイトが R・G・B・0
                let le = |i: usize| d.get(i..i + 2).map(|v| v[0] as usize | (v[1] as usize) << 8);
                let mut k = 0usize;
                while let (Some(no), Some(n)) = (le(k), le(k + 2)) {
                    if no == 0x0c && n == 2 && let Some(c) = d.get(k + 4..k + 8) { j.s(",\"bg\":"); j.str(&rgb(c[0] as u32 | (c[1] as u32) << 8 | (c[2] as u32) << 16)); break; }
                    k += 4 + 2 * n;
                }
            } else if tag == 6 && d.len() > 2 {
                let m = d[2];
                let mut k = 3usize;
                if m & 1 != 0 { if let Some(a) = d.get(k).and_then(|&a| ALIGNS.get(a as usize)) { j.s(",\"align\":\""); j.s(a); j.s("\""); } k += 1; }
                let mut v = [0u16; 4];
                if m & 2 != 0 { if let (Some(&t), Some(x)) = (d.get(k), h(k + 1)) { v[0] = t as u16; v[1] = x; } k += 3; }
                if m & 4 != 0 && let (Some(&t), Some(x)) = (d.get(k), h(k + 1)) { v[2] = t as u16; v[3] = x; }
                if m & 6 != 0 { let f = feed_from(&v); if f.is_some() { j.s(",\"feed\":"); w_feed(j, &f); } }
            } else if tag == 9 && !d.is_empty() && d[0] & 0x83 == 0 {
                // 【追加 0.12431】字下げ。頭の印 (04・10・40 が 1 バイト、08・20 が BE16) を飛ばし、次の印の 01 が単位 (0 半角の数、1 が 1/100 mm)、
                // 02 が 1 行目の左、04・10 が右 (並びは推測)、08 が 2 行目からの左 (どれも BE32)。01 の無いものは、値が 60 を超えれば 1/100 mm と見る
                let f = d[0];
                let mut k = 1usize;
                // 【追加 0.12441】頭の印の 04・08 = 段落の前の空きの単位と値、10・20 = 後ろの空きの単位と値 (単位 0 = 1/1024 字、1 = 1/100 mm)
                let mut sp = [0u16; 4];
                for (i, (bit, n)) in [(4u8, 1usize), (8, 2), (0x10, 1), (0x20, 2), (0x40, 1)].into_iter().enumerate() {
                    if f & bit == 0 { continue; }
                    if i < 4 { sp[i] = if n == 1 { d.get(k).copied().unwrap_or(0) as u16 } else { h(k).unwrap_or(0) }; }
                    k += n;
                }
                // 単位の印 (04・10) の無い値は使わない (PDF では空きが付いていない)
                if f & 4 == 0 { sp[1] = 0; }
                if f & 0x10 == 0 { sp[3] = 0; }
                if (sp[1] != 0 || sp[3] != 0) && sp[0] <= 1 && sp[2] <= 1 { j.s(",\"sp\":["); for (i, v) in sp.iter().enumerate() { if i > 0 { j.s(","); } j.int(*v as i64); } j.s("]"); }
                if let Some(&m) = d.get(k) {
                    k += 1;
                    let unit = if m & 1 != 0 { let u = d.get(k).copied(); k += 1; u } else { None };
                    let mut v = [0i32; 4];
                    let mut ok = true;
                    for (i, x) in v.iter_mut().enumerate() {
                        if m & (2 << i) == 0 { continue; }
                        match (h(k), h(k + 2)) { (Some(hi), Some(lo)) => { *x = (((hi as u32) << 16) | lo as u32) as i32; } _ => { ok = false; } }
                        k += 4;
                    }
                    // 印の 20 = 揃え (0 左・1 中央・2 右。「記」「以上」「日付」のスタイルで PDF と照合)
                    if m & 0x20 != 0 && let Some(a) = d.get(k).and_then(|&a| ALIGNS.get(a as usize)) && *a != "left" { j.s(",\"hAlign\":\""); j.s(a); j.s("\""); }
                    let big = v.iter().any(|x| x.abs() > 60);
                    let _ = big;
                    // 【変更 0.12441】単位の無い字下げは使わない (PDF では字下げが付いていない。0.12431 は値が 60 を超えれば 1/100 mm と見ていた)
                    let mm = match unit { Some(1) => true, Some(0) => false, _ => { ok = false; false } };
                    let lim = if mm { 30000 } else { 400 };
                    if ok && v.iter().all(|x| x.abs() <= lim) && v.iter().any(|&x| x != 0) {
                        j.s(",\"indent\":"); w_indent(j, &Some(Indent { mm, l: v[2], r: v[3], fl: v[0], fr: v[1] }));
                    }
                }
            }
            p += 4 + len;
        }
        j.s("}");
    }
    j.s("]");
}

/// 【jtdx_json】kind: 1 parseBlocks (a = DocumentText、b = LineMark、c = PageMark)、2 pageSetup、3 headerTexts、4 frames、5 footnotes、6 background、
/// 7 textBoxes (a = LayoutBoxText、b = LayoutBox、c = Frame)、8 fonts、9 layout_styles (a = TextLayoutStyle)、10 page_styles (a = DocumentViewStyles、b = PageLayoutStyle、c = PageLayoutStyleHeader)、11 diagonal_lines (a = DocumentText、b = DocumentTextPositionTables)。結果は JSON (UTF-8)。返り値 0 = null (読めない)、1 = できた
#[unsafe(no_mangle)]
pub unsafe extern "C" fn jtdx_json(kind: u32, a: *const u8, al: usize, b: *const u8, bl: usize, c: *const u8, cl: usize) -> u32 { unsafe {
    let (a, b, c) = (crate::bytes(a, al), crate::bytes(b, bl), crate::bytes(c, cl));
    // 部品のメモリーを先に伸ばしておく (段落・字の並びと JSON は入力のおよそ 10 倍まで。少しずつの memory.grow は V8 では遅い。lib.rs の reserve_heap)
    crate::reserve_heap((al + bl + cl).saturating_mul(12) + (1 << 16));
    let mut j = J(Vec::with_capacity((al + bl + cl).saturating_mul(4) + 256));
    let ok = match kind {
        1 => parse_blocks(a, b, c, &mut j),
        2 => page_setup(a, &mut j, None),
        3 => { header_texts(a, &mut j); true }
        4 => { let f = frames_of(a); j.s("["); for (k, x) in f.iter().enumerate() { if k > 0 { j.s(","); } w_frame(&mut j, x); } j.s("]"); true }
        5 => { footnotes(a, &mut j); true }
        6 => { background(a, &mut j); true }
        7 => { text_boxes(a, b, c, &mut j, false); true }
        8 => { fonts(a, &mut j); true }
        9 => { layout_styles(a, &mut j); true }
        10 => { page_styles(a, b, c, &mut j); true }
        11 => diagonal_lines(a, b, &mut j),
        _ => false,
    };
    if !ok { return 0; }
    crate::set_result(j.0);
    1
}}
