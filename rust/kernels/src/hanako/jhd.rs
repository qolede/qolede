// 【追加 0.11981】花子の図面 (.jhd) を、用紙の上の図形 (SVG) と文字にする。作者の選択 (2026-12-24)「両方作る (花子から)」。
// 仕様書も読める OSS も見つからないので、作者の持っている実物で並びを調べて自前で書いた。説明は docs/formats/hanako-jhd.md。
// 図形の記録の形は一太郎の図形 (jtd/fig.rs) と同じなので、図形はそちらの figure_rec で SVG にする。
//   ■ 入れ物は OLE の複合文書。FDMVector 図形、FDMText 文字、FDMIndex 頁ごとの並び、DocumentInfo/PrintStyle 用紙と余白
//   ■ 座標は i32 (BE)、1/40 mm。(-16384, -16384) が、用紙の左上から余白ぶん内側の点
//   ■ PrintStyle: +0x76 横置き、+0x7C・+0x80 用紙の短辺・長辺 (u32 LE、1/100 mm)、+0x100 から余白 上・下・左・右 (u32 BE、1/100 mm)
//   ■ FDMIndex: +0x0C 部品の定義の数、+0x0E FDMVector の定義の終わり (定義の項目が先頭に並び、頁の項目はその後ろ)。
//     +0x12 から 8 枚の背景の頁、+0x42 から 99 頁ぶんの [u16 図形の数][u32 その頁の FDMVector の終わり] (BE)、+0x296 から図形ごとに 22 バイト
//     [u32 位置][u8 種類][u8][外形 i32 × 4 (左・右・上・下)]。種類 22 が文字で、位置は FDMText の中。ほかは FDMVector の順と同じ
//   ■ 記録の先頭のバイトが画層の番号 (1〜16)、0xFF は消した図形。DocumentInfo/Page の +4 から、背景 8 枚・99 頁の順に 20 バイトずつ
//     [u16 今の画層][u16 見せる画層のビット][u16 直せる画層のビット][u16 見せる背景の頁のビット]… (BE)。FigureWindow/Pane の +0x1C から、
//     最後に見ていた頁の同じ 4 つ ([今][見せる][直せる])、+0x22 から見ていた背景の 3 つ、+0x28 見せる背景のビット。+0x1A 見ていた背景の番号
//   ■ FDMText の記録: [u8 画層][u8][u16 種類 0x6016 LE][u32 長さ BE][外形 i32 × 4 (左・上・右・下)]…。+0x22 文字の数 n、+0x24 組み方の印、+0x26 回転 (度、時計回り)、
//     +0x62 から行の表 (24 バイトずつ: [i32 枠の幅][i16 行の上][u16][u16 左からの位置][u16][u16 半角の幅][u16 字の高さ][i16 行の上から字までの空き][u32 行の幅][u16 次の行の始まり])、
//     行の表の終わりから 46 バイト (使わない行の無いときは 22 バイト) 後ろから字の見た目 (22 バイトずつ: [u16 字数 BE][u8][u8 下線の線種][4 バイト][u16 大きさ LE][i16 字送り BE][u16][00 青 緑 赤][00 青 緑 赤]。字数の合計が n + 2)、
//     【追加 0.12171】続けて書体の続き (6 バイトずつ: [u16 字数][i16 書体の番号][u16 0])、
//     その後ろに文字 (UTF-16BE、改行で始まり改行 2 つで終わる)、書体の表 (170 バイトずつ: [u16 番号][LOGFONT]…)
//
//   jhd_doc: 結果は { w, h (mm), x, y (用紙の左上の座標), fonts, pages: [[部品…]…], area (【追加 0.12002】最初の、図形のある頁の外形。左・上・右・下。無ければ省く),
//     cut, hid (隠した画層の図形の数) } の JSON。部品は、文字列 = SVG の小片、
//     { t: 1, … } = 文字の枠、{ p: 番号, … } = 貼り付けた物 (EmbedItems/Embedding 番号) の枠
use std::collections::HashMap;
use std::fmt::Write;
use crate::jtd::fig::{figure_rec, json_str, lim_of, lims, Lim, Out, B};
use crate::base::jsutil::js_to_fixed;
use crate::{bytes, set_result};

const ORIGIN: i64 = -16384;   // 余白の内側の左上の座標
const BACKS: i64 = 8;         // 背景の頁の数 (頁の表の前にある)
const PAGES: i64 = 99;        // 頁の表の大きさ
const FACE: usize = 170;      // 文字の記録の終わりの書体の表の、1 つの大きさ
const FACES: usize = 64;      // その表から読む書体の数の上限 (実物は 3 つまで)
const RUNS: usize = 4096;     // 文字の枠 1 つの、行・見た目の続きの数の上限

fn le32(b: &[u8], o: usize) -> i64 { b.get(o..o + 4).map_or(0, |s| u32::from_le_bytes([s[0], s[1], s[2], s[3]]) as i64) }   // 位置 o の 32 ビット (リトルエンディアン。外なら 0)

/// 用紙。[幅, 高さ, 左の余白, 上の余白] (1/100 mm)。読めなければ A4 縦・余白 10 mm
fn paper(p: &[u8]) -> [i64; 4] {
    let b = B(p);
    let (mut w, mut h) = (le32(p, 0x7C), le32(p, 0x80));
    if !(1000..=500_000).contains(&w) || !(1000..=500_000).contains(&h) { (w, h) = (21000, 29700); }
    if p.get(0x76) == Some(&1) { (w, h) = (h, w); }
    let m = |o: i64, side: i64| b.bei(o).filter(|&v| (0..side).contains(&v)).unwrap_or(1000);
    [w, h, m(0x108, w), m(0x100, h)]
}

struct Rec { at: i64, ty: u8, skip: bool }
/// FDMVector の記録を頭から並べる。絵 (0x600d) は長さの語が 0 で、次の語が長さ
fn chain(b: &B, len: i64, cap: usize) -> Vec<Rec> {
    let mut v = Vec::new();
    let mut o = 0;
    while o + 8 <= len && v.len() < cap {
        let (Some(ty), Some(mut ln)) = (b.le16(o + 2), b.be16(o + 4)) else { break };
        if ty == 0x600D && ln == 0 { ln = b.be16(o + 6).unwrap_or(0); }
        if ln < 8 || o + ln > len { break; }
        v.push(Rec { at: o, ty: (ty & 0xFF) as u8, skip: b.0[o as usize] == 0xFF });   // 印 0xFF は消した図形 (文書の頭に 1 つ残ることがある)
        o += ln;
    }
    v
}

/// 字の見た目: 大きさ、色 (赤・緑・青)、書体の番号 (記録の中の番号)、飾り (JSON の object。無ければ空)
#[derive(Clone, Default, PartialEq)]
struct Look { size: i64, color: [u8; 3], face: i64, deco: String }
/// 飾り: 見た目の 22 バイトの +2〜+7 と +18。u 下線の線種、bx 囲み線、uc 下線・囲み線の色、b 太字 (2 はさらに太い)、i 斜体の角度、rv 反転、r 字の回転 (度)、st 取消線、ms 網掛け、o 中抜き (2 は太い縁)、sx・sy 横と縦の倍率
fn deco(d: &[u8]) -> String {
    let mut o: Vec<String> = Vec::new();
    let (under, frame) = (d[2], d[3] & 0x0F);
    if under != 0 { o.push(format!("\"u\":{under}")); }
    if frame != 0 { o.push(format!("\"bx\":{frame}")); }
    if (under != 0 || frame != 0) && d[19..22] != [0, 0, 0] { o.push(format!("\"uc\":\"#{:02x}{:02x}{:02x}\"", d[21], d[20], d[19])); }
    if d[7] & 0xE0 != 0 { o.push(format!("\"b\":{}", if d[7] & 0xE0 == 0xE0 { 2 } else { 1 })); }
    if d[3] & 0x80 != 0 && d[3] >> 4 > 8 { o.push(format!("\"i\":{}", (d[3] >> 4) as i64 * 5 - 40)); }
    if d[5] & 0x80 != 0 { o.push("\"rv\":1".to_string()); }
    if d[5] & 0x7F != 0 { o.push(format!("\"r\":{}", (d[5] & 0x7F) as i64 * 5 % 360)); }
    if d[4] & 0x01 != 0 { o.push("\"st\":1".to_string()); }
    if d[4] & 0x10 != 0 { o.push("\"ms\":1".to_string()); }
    if d[6] & 0xE0 != 0 { o.push(format!("\"o\":{}", if d[6] & 0xE0 >= 0x80 { 2 } else { 1 })); }
    for (key, byte) in [("sx", d[6]), ("sy", d[7])] {
        let code = byte & 0x1F;
        if code != 0 && code != 11 { o.push(format!("\"{key}\":{}", (9 + code as i64) as f64 / 20.0)); }
    }
    if o.is_empty() { String::new() } else { format!("{{{}}}", o.join(",")) }
}
/// 文字の枠の 1 行: 始まりの位置・上からの位置・長さ (0 は分からない)・字の高さ・[文字, 見た目]
struct Line { x: i64, y: i64, w: i64, h: i64, mid: bool, runs: Vec<(String, Look)> }
/// 【追加 0.12171】続きの終わりの並び (ends) から、i 番めの字の入る続きの番号を二分探索で求める
fn run_at(ends: &[i64], i: i64) -> usize { ends.partition_point(|&e| e <= i) }
/// 【追加 0.12171】書体の名前の、図面の中の番号 (同じ名前は 1 つにまとめる。多すぎるときは終わりの番号)
fn font_no(name: String, fonts: &mut Vec<String>) -> usize {
    fonts.iter().position(|x| *x == name).unwrap_or_else(|| { if fonts.len() < 256 { fonts.push(name); } fonts.len() - 1 })
}
/// 行の表 (0x62 から 24 バイトずつ) の終わりの値。始まりが増えなくなるか n + 2 を超える手前、または n を超えた行まで
fn rows_end(b: &B, n: i64) -> i64 {
    let (mut q, mut last) = (0x62, 1);
    while let Some(to) = b.be16(q + 22) {
        if to <= last || to > n + 2 { break; }
        last = to;
        if to > n { break; }
        q += 24;
    }
    last
}
/// 書体の表 (1 つ 170 バイトで [u16 番号][LOGFONT (名前は +28 から 32 字)]…) の先頭から take 個。(記録の中の番号, fonts の番号, 太字 (太さ +18 が 700 以上))
fn face_table(tail: &[u8], take: usize, fonts: &mut Vec<String>) -> Vec<(i64, usize, bool)> {
    tail.chunks(FACE).take(take).map_while(|r| {
        let k = r.get(..2)?;
        let u: Vec<u16> = r.get(30..).unwrap_or(&[]).as_chunks::<2>().0.iter().take(32).map(|c| u16::from_be_bytes(*c)).take_while(|&c| c != 0).collect();
        let heavy = r.get(18..22).is_some_and(|w| u32::from_be_bytes([w[0], w[1], w[2], w[3]]) >= 700);
        Some((u16::from_be_bytes([k[0], k[1]]) as i64, font_no(String::from_utf16_lossy(&u), fonts), heavy))
    }).collect()
}
/// 行の表の無い短い文字の枠 (まとめた図形の中に多い)。+0x24 が 0x02 の横書き 1 行で、+0x48 に 0D・字 (n − 1 個)・0D・0D、字の大きさは +0x37 (0 なら枠の高さ)。
/// 字の色は +0x3e からの 00 青 緑 赤。字は枠の左から右まで、枠の下の端にそろえる
fn short_rec(d: &[u8], n: i64, fonts: &mut Vec<String>) -> Option<String> {
    let b = B(d);
    let at = |i: i64| b.be16(0x48 + 2 * i);
    let cr = |list: [i64; 3]| list.iter().all(|&i| at(i) == Some(13));
    // 字は 1 から end の手前まで。ふつうは 0D が 0・n・n + 1。0D が 0・n − 1・n の枠もある (字は n − 2 個)
    let end = if cr([0, n, n + 1]) { n } else if n >= 3 && cr([0, n - 1, n]) { n - 1 } else { return None };
    if d.get(0x24) != Some(&2) { return None; }
    let units: Vec<u16> = (1..end).map_while(at).map(|c| c as u16).collect();
    if units.contains(&13) { return None; }
    let text = String::from_utf16_lossy(&units.iter().copied().filter(|&c| c >= 0x20).collect::<Vec<_>>());
    if text.trim().is_empty() { return None; }
    let (x0, y0, x1, y1) = (b.bei(8)?, b.bei(12)?, b.bei(16)?, b.bei(20)?);
    let (w, h) = (x1 - x0, y1 - y0);
    let size = b.be16(0x37).filter(|&v| v > 0).unwrap_or(h);
    let c = d.get(0x3F..0x42).filter(|c| **c != [0, 0, 0]).map_or("0".to_string(), |c| format!("\"#{:02x}{:02x}{:02x}\"", c[2], c[1], c[0]));
    // 書体: 字の後ろ (+0x4C + 2n) の表の 2 つから。全角の字は番号が +0x28 の物、半角の字は +0x2C の物 (無ければ全角と同じ)。表の太さが 700 以上なら太字
    let tail = d.get((0x4C + 2 * n) as usize..).unwrap_or(&[]);
    let table = face_table(tail, 2, fonts);
    let full = table.iter().position(|t| Some(t.0) == b.be16(0x28)).or((!table.is_empty()).then_some(0));
    let half = table.iter().position(|t| Some(t.0) == b.be16(0x2C)).or(full);
    let mut o = String::new();
    let _ = write!(o, "{{\"t\":1,\"x\":{x0},\"y\":{y0},\"w\":{w},\"h\":{h},\"r\":{},\"v\":0,\"l\":[[0,0,{w},{h},[", b.be16(0x26)? % 360);
    // 半角と全角で書体か太さが違うときだけ、続きを分ける
    let style = |e: Option<usize>| e.map_or_else(|| (None, false), |i| (Some(table[i].1), table[i].2));
    let (of_full, of_half) = (style(full), style(half));
    let mut runs: Vec<(String, (Option<usize>, bool))> = Vec::new();
    for c in text.chars() {
        let st = if matches!(c, ' '..='~' | '\u{ff61}'..='\u{ff9f}') { of_half } else { of_full };
        match runs.last_mut() { Some(r) if r.1 == st => r.0.push(c), _ => runs.push((c.to_string(), st)) }
    }
    for (i, (t, (face, heavy))) in runs.iter().enumerate() {
        if i > 0 { o.push(','); }
        o.push('[');
        json_str(&mut o, t);
        let face = face.unwrap_or_else(|| font_no(String::new(), fonts));
        let _ = write!(o, ",{size},{c},{face}{}]", if *heavy { ",{\"b\":1}" } else { "" });
    }
    o.push_str("]]]}");
    Some(o)
}
/// FDMText の記録 1 つを JSON の部品にする。読めなければ None
fn text_rec(d: &[u8], fonts: &mut Vec<String>) -> Option<String> {
    let b = B(d);
    let n = b.be16(0x22)?;
    if n < 2 { return None; }   // 文字の無い枠
    // 文字: 0D で始まり、n 個めと n + 1 個めが 0D
    let find = |ok: &dyn Fn(&dyn Fn(i64) -> bool) -> bool| (0xC4..d.len() as i64 - 2 * n - 2).step_by(2).find(|&p| ok(&|i| b.be16(p + 2 * i) == Some(13)));
    // ふつうは位置 0・n・n + 1 が 0D。見つからなければ、行の表の終わりの値で形を選ぶ:
    // n + 2 なら位置 n も字 (0 と n + 1 が 0D)、n + 1 なら位置 0 が 0D でない (n と n + 1 が 0D)
    // ふつうの形で無ければ、先に行の表の無い短い枠 (+0x48) を見る
    let p = match find(&|cr| cr(0) && cr(n) && cr(n + 1)) {
        Some(p) => p,
        None => {
            if let Some(s) = short_rec(d, n, fonts) { return Some(s); }
            match rows_end(&b, n) - n {
                2 => find(&|cr| cr(0) && cr(n + 1)),
                1 => find(&|cr| cr(n) && cr(n + 1)),
                _ => None,
            }?
        }
    };
    let unit = |i: i64| b.be16(p + 2 * i).unwrap_or(0) as u16;
    let vertical = d.get(0x24).is_some_and(|&k| k & 3 == 0 || k & 4 != 0);
    // 行の表
    let mut recs: Vec<(i64, i64, i64, i64, i64, i64)> = Vec::new();   // (上, 始まり, 長さ, 行の高さ, 次の行の始まり, 中央そろえの基準の位置 (下端そろえは 0))。+8 は行の始まり、+18 は行の終わりの位置 (0 は分からない)
    let short = |o: i64| b.be16(o).map(|v| v as u16 as i16 as i64);
    let mut q = 0x62;
    let top = short(0x62 + 4)?;   // 1 行めの +4。行の位置は、枠の端 + (その行の +4 − この値)。縦組みは 1 行だけなので、列は枠の左上から
    while q + 24 <= p && recs.len() < RUNS {
        let to = b.be16(q + 22)?;
        if to <= recs.last().map_or(1, |r| r.4) || to > n + 2 { break; }
        let (from, end) = (b.be16(q + 8)?, b.bei(q + 18)?);
        // 横組みで +14 が +12 の 2 倍の行は、字の中心を +12 の位置にそろえる (ほかは +14 の位置に下端をそろえる)
        let (tall, anchor) = (b.be16(q + 14)?, b.be16(q + 12)?);
        let mid = if !vertical && anchor > 0 && (tall - 2 * anchor).abs() <= 1 { anchor } else { 0 };
        recs.push((short(q + 4)? - top, from, if end > 0 { (end - from).max(0) } else { 0 }, tall, to, mid));
        q += 24;
        if to > n { break; }
    }
    let base = b.be16(0x34).filter(|&v| v > 0).unwrap_or(140);
    let table = recs.last().is_some_and(|r| r.4 > n);
    if recs.last().is_none_or(|r| r.4 < n + 1) || recs.iter().any(|r| r.3 == 0) {   // 行の表が読めなければ、改行で分けて等間隔に置く
        recs.clear();
        for i in 1..=n { if unit(i) == 13 { recs.push((base * 3 / 2 * recs.len() as i64, 0, 0, base, i + 1, 0)); if recs.len() >= RUNS { break; } } }
    }
    // 字の見た目
    // 【変更 0.12171】色は +14 からの 00 青 緑 赤。0.12151 までは +10 の字送り (符号つき、1024 分の 1) を色と取り違えていた。+2〜+7 と +18 は飾り (deco)
    let mut looks: Vec<(i64, i64, [u8; 3], String)> = Vec::new();   // (字数, 大きさ, 色, 飾り)
    let mut after = 0;   // 見た目の表の終わり
    // 行の表の終わりから 46 バイト後ろか 22 バイト後ろ (使わない行が 1 つ付くかどうかの違い)。行の表が読めなかったときは、合う所を探す
    let starts: Vec<i64> = if table { vec![q + 46, q + 22] } else { (0xA8..p).step_by(24).collect() };
    for from in starts {
        let (mut q, mut sum) = (from, 0);
        looks.clear();
        while q + 22 <= p && sum < n + 2 && looks.len() < RUNS {
            let (c, sz) = (b.be16(q)?, b.le16(q + 8)?);
            if c == 0 || sz == 0 || sz > 9000 { break; }
            let k = q as usize;
            looks.push((c, sz, [d[k + 17], d[k + 16], d[k + 15]], deco(&d[k..k + 22])));
            sum += c;
            q += 22;
        }
        if sum == n + 2 { after = q; break; }
        looks.clear();
    }
    // 【追加 0.12171】書体の続き: 見た目の表のすぐ後ろに [u16 字数][i16 書体の番号][u16 0]。字数の合計は n + 2 で、文字の始まりにちょうど届く
    let mut faces: Vec<(i64, i64)> = Vec::new();   // (続きの終わり, 書体の番号)
    if after > 0 {
        let (mut q, mut sum) = (after, 0);
        while q + 6 <= p && sum < n + 2 && faces.len() < RUNS {
            let (c, f) = (b.be16(q)?, short(q + 2)?);
            if c == 0 { break; }
            sum += c;
            faces.push((sum, f));
            q += 6;
        }
        if sum != n + 2 { faces.clear(); }
    }
    // 字の番号 → 見た目。続きの終わり (字数の和) を先に足しておき、二分探索する (字ごとに頭から数え直すと、長い枠で遅い)
    let ends: Vec<i64> = looks.iter().scan(0, |s, l| { *s += l.0; Some(*s) }).collect();
    let turns: Vec<i64> = faces.iter().map(|f| f.0).collect();
    let main = b.be16(0x28).unwrap_or(0);   // 番号が負の続きは、枠の和文の書体。ただし -3 の半角の英数字は +0x2C の半角の書体
    let half = b.be16(0x2C).unwrap_or(main);
    let look = |i: i64| -> Look {
        let f = faces.get(run_at(&turns, i)).map_or(main, |f| match f.1 {
            -3 if matches!(unit(i), 0x20..=0x7E) => half,
            v if v < 0 => main,
            v => v,
        });
        looks.get(run_at(&ends, i)).map_or(Look { face: f, ..Look::default() }, |l| Look { size: l.1, color: l.2, face: f, deco: l.3.clone() })
    };
    let mut lines: Vec<Line> = Vec::new();
    let mut i = 1;
    let mut any = false;
    for &(y, x, w, h, to, mid) in &recs {
        let mut ln = Line { x, y, w, h: if mid > 0 { mid } else { h }, mid: mid > 0, runs: Vec::new() };
        let (mut cur, mut key): (Vec<u16>, Look) = (Vec::new(), Look::default());
        let flush = |cur: &mut Vec<u16>, key: &Look, ln: &mut Line| if !cur.is_empty() { let mut l = key.clone(); if l.size <= 0 { l.size = h; } ln.runs.push((String::from_utf16_lossy(cur), l)); cur.clear(); };
        while i < to.min(n + 1) {
            let c = unit(i);
            if c == 0x1E || c == 0x1C {   // 制御: 1E か 1C、[語数] … [語数]、同じ印
                let l = unit(i + 1) as i64;
                if l >= 4 && i + l <= n + 1 && unit(i + l - 1) == c && unit(i + l - 2) as i64 == l { i += l; continue; }
            }
            if c == 0x1D && i + 2 <= n && unit(i + 2) == 0x1D { i += 3; continue; }   // 1C で始めた範囲の終わり: 1D [番号] 1D
            if c >= 0x20 {
                let k = look(i);
                if k != key { flush(&mut cur, &key, &mut ln); key = k; }
                cur.push(c);
                any = true;
            }
            i += 1;
        }
        flush(&mut cur, &key, &mut ln);
        if !ln.runs.is_empty() { lines.push(ln); }
    }
    if !any { return None; }
    // 書体: 文字の後ろの表。【変更 0.12171】1 つ 170 バイトで [u16 番号][LOGFONT (名前は +28 から 32 字)]…。0.12151 までは 1 つめの書体だけを枠の全部に使っていた
    let tail = &d[(p + 2 * n + 4) as usize..];
    let table = face_table(tail, FACES, fonts);
    // 番号の合う書体。無ければ表の 1 つめ
    let mut face = |k: i64| match table.iter().find(|t| t.0 == k).or(table.first()) { Some(t) => (t.1, t.2), None => (font_no(String::new(), fonts), false) };
    let (x0, y0, x1, y1) = (b.bei(8)?, b.bei(12)?, b.bei(16)?, b.bei(20)?);
    let mut o = String::new();
    let _ = write!(o, "{{\"t\":1,\"x\":{x0},\"y\":{y0},\"w\":{},\"h\":{},\"r\":{},\"v\":{},\"l\":[", x1 - x0, y1 - y0, b.be16(0x26)? % 360, vertical as u8);
    for (i, l) in lines.iter().enumerate() {
        if i > 0 { o.push(','); }
        let _ = write!(o, "[{},{},{},{},[", l.x, l.y, l.w, l.h);
        for (k, (t, look)) in l.runs.iter().enumerate() {
            if k > 0 { o.push(','); }
            o.push('[');
            json_str(&mut o, t);
            let c = look.color;
            let (no, heavy) = face(look.face);
            // 書体の太さが 700 以上なら太字 (見た目の表に太字があれば、そちら)
            let mut deco = look.deco.clone();
            if heavy && !deco.contains("\"b\":") { deco = if deco.is_empty() { "{\"b\":1}".to_string() } else { format!("{},\"b\":1}}", &deco[..deco.len() - 1]) }; }
            let _ = write!(o, ",{},{},{no}{}{deco}]", look.size, if c == [0, 0, 0] { "0".to_string() } else { format!("\"#{:02x}{:02x}{:02x}\"", c[0], c[1], c[2]) }, if deco.is_empty() { "" } else { "," });
        }
        o.push_str(if l.mid { "],1]" } else { "]]" });
    }
    o.push_str("]}");
    Some(o)
}

/// 頁 k (0〜7 は背景、8 から頁) の、見せる画層のビットと見せる背景のビット。最後に見ていた頁 (1 頁め) は窓の記録 (pane) のほうが新しい
fn shown(page: &B, pane: &B, k: i64) -> (i64, i64) {
    let o = 4 + 20 * k;
    let (vis, backs) = (page.be16(o + 2).unwrap_or(0xFFFF), page.be16(o + 6).unwrap_or(0xFF));
    if k == BACKS && let (Some(v), Some(m)) = (pane.be16(0x1E), pane.be16(0x28)) { return (v, m); }
    if k < BACKS && pane.be16(0x16) == Some(2) && pane.be16(0x1A) == Some(k) { return (pane.be16(0x24).unwrap_or(vis), backs); }
    (vis, backs)
}

/// 流れの束: FDMIndex・FDMVector・FDMText・PrintStyle・Page・Pane
struct Parts<'a> { ix: &'a [u8], vec: &'a [u8], tx: &'a [u8], style: &'a [u8], page: &'a [u8], pane: &'a [u8] }
/// 図面を頁ごとの部品の JSON にする
fn doc(s: &Parts, lim: Lim) -> String {
    let (ix, vec, tx) = (s.ix, s.vec, s.tx);
    let (bi, bv, bt, page, pane) = (B(ix), B(vec), B(tx), B(s.page), B(s.pane));
    let recs = chain(&bv, vec.len() as i64, lim.figures);
    let mut fonts: Vec<String> = Vec::new();
    // 文字の記録を読む量の合計の上限。ふつうの図面は 1 つの記録を 1 度だけ読む (索引と組が同じ記録を何度も指す壊れたファイルで、固まらず、メモリーを使い切らないように)
    let mut room = 4 * (tx.len() + vec.len()) as i64 + (1 << 20);
    let mut out = Out::hanako(&[], lim);
    let mut sheets: Vec<String> = Vec::new();   // 背景 8 枚と頁ごとの、部品の JSON をコンマでつないだもの
    let (mut ri, mut e, mut start, mut cut, mut parts, mut hid, mut size) = (0usize, 0x296i64, 0i64, false, 0usize, 0usize, 0usize);
    let mut area: Option<[i64; 4]> = None;   // 【追加 0.12002】最初の、図形のある頁の外形 (左・上・右・下)
    let known = ix.len() >= 0x296;
    // 索引の先頭は部品の定義 (+0x0C がその数、+0x0E が FDMVector の定義の終わり)。頁の図形の項目と記録は、その後ろから
    let parts_n = if known { bi.be16(0x0C).unwrap_or(0).min((ix.len() as i64 - 0x296) / 22) } else { 0 };
    let defs: Vec<i64> = (0..parts_n).map(|i| bi.bei(0x296 + 22 * i).unwrap_or(-1)).collect();
    let head_end = if known { bi.bei(0x0E).filter(|&v| v <= vec.len() as i64).unwrap_or(0) } else { 0 };
    let images = pictures(&bv, &recs, lim.figures);
    // 頁の終わりの値は FDMVector の頭から数える。定義の終わりから数えた値なら (最大の値がちょうど定義の後ろの長さ)、定義の終わりを足す
    let last_end = if known { (0..BACKS + PAGES).filter_map(|k| bi.bei(0x14 + 6 * k)).max().unwrap_or(0) } else { 0 };
    let base = if head_end > 0 && last_end == vec.len() as i64 - head_end { head_end } else { 0 };
    e += 22 * parts_n;
    while recs.get(ri).is_some_and(|r| r.at < head_end) { ri += 1; }
    let last = if known { (BACKS..BACKS + PAGES).rev().find(|&k| bi.be16(0x12 + 6 * k).unwrap_or(0) > 0).unwrap_or(BACKS) } else { BACKS };
    for k in 0..=last {
        let count = if known { bi.be16(0x12 + 6 * k).unwrap_or(0) } else { 0 };
        let stop = if k == last { i64::MAX } else if known { bi.bei(0x14 + 6 * k).map_or(start, |v| v + base).max(start) } else { start };   // この頁の図形の終わり
        let vis = shown(&page, &pane, k).0;
        let see = |layer: u8| !(1..=16).contains(&layer) || vis >> (layer - 1) & 1 == 1;
        let mut pages = String::new();
        let first = k >= BACKS && area.is_none();
        let mut n = 0usize;
        let mut put = |s: &str, pages: &mut String| { if n > 0 { pages.push(','); } pages.push_str(s); n += 1; };
        // 図形 1 つ (続く図形は 1 つの小片にまとめる)
        let shape = |r: &Rec, out: &mut Out, fonts: &mut Vec<String>, pages: &mut String, hid: &mut usize, room: &mut i64, put: &mut dyn FnMut(&str, &mut String)| {
            if r.skip { return; }
            if !see(vec[r.at as usize]) { *hid += 1; return; }
            piece(&bv, r.at, 0, out, fonts, pages, put, room, &mut Parts11 { defs: &defs, open: Vec::new(), pictures: &images });
        };
        let mut same = true;   // FDMIndex の種類の並びが FDMVector と合っている間は、その順に描く
        let mut texts: Vec<i64> = Vec::new();
        for i in 0..count {
            let o = e + 22 * i;
            let (Some(at), Some(t)) = (bi.bei(o), ix.get(o as usize + 4)) else { cut = true; break };
            if first && (*t != 22 || usize::try_from(at).ok().and_then(|a| tx.get(a)).is_some_and(|&l| l != 0xFF && see(l)))
                && let (Some(l), Some(r), Some(t), Some(b)) = (bi.bei(o + 6), bi.bei(o + 10), bi.bei(o + 14), bi.bei(o + 18)) {
                    let a = area.unwrap_or([l, t, r, b]);
                    area = Some([a[0].min(l), a[1].min(t), a[2].max(r), a[3].max(b)]);
                }
            if *t != 22 {
                match recs.get(ri) { Some(r) if same && r.ty == *t && r.at < stop => { shape(r, &mut out, &mut fonts, &mut pages, &mut hid, &mut room, &mut put); ri += 1; } _ => same = false }
                continue;
            }
            if usize::try_from(at).ok().and_then(|a| tx.get(a)).is_some_and(|&l| l != 0xFF && !see(l)) { hid += 1; continue; }
            if pages.len() > 8 * lim.chars { cut = true; break; }
            if same { flush(&mut out, &mut pages, &mut put); if let Some(s) = text_at(&bt, at, &mut fonts, &mut room) { put(&s, &mut pages); } } else { texts.push(at); }
            parts += 1;
            if parts > lim.figures { cut = true; break; }
        }
        e += 22 * count;
        while let Some(r) = recs.get(ri) { if r.at >= stop { break; } shape(r, &mut out, &mut fonts, &mut pages, &mut hid, &mut room, &mut put); ri += 1; }
        flush(&mut out, &mut pages, &mut put);
        for at in texts { if pages.len() > 8 * lim.chars { cut = true; break; } if let Some(s) = text_at(&bt, at, &mut fonts, &mut room) { put(&s, &mut pages); } }
        start = stop;
        size += pages.len();
        sheets.push(pages);
        if size > 8 * lim.chars { cut = true; break; }
    }
    let p = paper(s.style);
    let mut o = String::new();
    let _ = write!(o, "{{\"w\":{},\"h\":{},\"x\":{},\"y\":{},\"fonts\":[", p[0] as f64 / 100.0, p[1] as f64 / 100.0, ORIGIN - p[2] * 40 / 100, ORIGIN - p[3] * 40 / 100);
    for (i, f) in fonts.iter().enumerate() { if i > 0 { o.push(','); } json_str(&mut o, f); }
    o.push_str("],\"pages\":[");
    for k in BACKS..=last {
        if k > BACKS { o.push(','); }
        o.push('[');
        let backs = shown(&page, &pane, k).1;
        let own = sheets.get(k as usize).map_or("", |s| s.as_str());
        let mut n = 0;
        // 背景の頁を下に敷く
        for s in (0..BACKS).filter(|i| backs >> i & 1 == 1).filter_map(|i| sheets.get(i as usize)).map(|s| s.as_str()).chain([own]).filter(|s| !s.is_empty()) {
            if o.len() > 16 * lim.chars { cut = true; break; }
            if n > 0 { o.push(','); }
            o.push_str(s);
            n += 1;
        }
        o.push(']');
    }
    if let Some([l, t, r, b]) = area { let _ = write!(o, "],\"area\":[{l},{t},{r},{b}"); }
    let _ = write!(o, "],\"cut\":{},\"hid\":{hid}}}", cut || out.full() || recs.len() >= lim.figures || room < 0);
    o
}
/// 部品の中の SVG の、線の太さ・点線の間隔・模様の間隔を、部品の倍率 k で割る (倍率で変わるのは形と位置だけ)
fn keep_size(s: &str, k: f64) -> String {
    let over = |v: &str| v.split(' ').map(|n| n.parse::<f64>().map_or_else(|_| n.to_string(), |x| js_to_fixed(x / k, 2))).collect::<Vec<_>>().join(" ");
    // 模様の中身は模様の座標なので、模様の外の属性だけを直す
    let lines = |part: &str| {
        let mut part = part.to_string();
        for key in [" stroke-width=\"", " stroke-dasharray=\""] {
            let mut pieces = part.split(key);
            let mut o = pieces.next().unwrap_or("").to_string();
            for p in pieces {
                let (v, rest) = p.split_at(p.find('"').unwrap_or(p.len()));
                o.push_str(key);
                o.push_str(&over(v));
                o.push_str(rest);
            }
            part = o;
        }
        part
    };
    let inverse = format!("patternTransform=\"scale({}) ", js_to_fixed(1.0 / k, 4));
    let mut o = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(i) = rest.find("<pattern") {
        o.push_str(&lines(&rest[..i]));
        let end = rest[i..].find("</pattern>").map_or(rest.len(), |e| i + e);
        o.push_str(&rest[i..end].replacen("patternTransform=\"", &inverse, 1));
        rest = &rest[end..];
    }
    o.push_str(&lines(rest));
    o
}
/// ためた図形の SVG を小片として出す
fn flush(out: &mut Out, pages: &mut String, put: &mut dyn FnMut(&str, &mut String)) {
    if out.s.is_empty() { return; }
    if out.scale != 1.0 { out.s = keep_size(&out.s, out.scale); }
    let mut j = String::with_capacity(out.s.len() + 64);
    json_str(&mut j, &out.s);
    out.s.clear();
    put(&j, pages);
}
/// 部品の定義の並びと、いま描いている部品の番号 (輪になった参照で止まらないように)
struct Parts11<'a> { defs: &'a [i64], open: Vec<usize>, pictures: &'a HashMap<i64, (i64, i64)> }
/// 絵の記録 (0x600f) の位置から、FDMBitmap の中の (始まり, 長さ)。絵は記録の並びの順にすき間なく入っている (組の中の記録も並びに数える)
fn pictures(b: &B, recs: &[Rec], cap: usize) -> HashMap<i64, (i64, i64)> {
    fn walk(b: &B, o: i64, depth: i64, next: &mut i64, seen: &mut usize, cap: usize, map: &mut HashMap<i64, (i64, i64)>) {
        *seen += 1;
        if depth > 16 || *seen > cap { return; }
        match b.le16(o + 2) {
            Some(0x600F) => if let Some(len) = b.bei(o + 30).filter(|&v| v >= 0) { map.insert(o, (*next, len)); *next += len; },
            Some(0x600B) => {
                let (Some(ln), Some(n)) = (b.be16(o + 4), b.be16(o + 6)) else { return };
                for k in 0..n & 0x7FFF {
                    let Some(c) = b.be16(o + 52 + 2 * k) else { break };
                    if c > 0 && c + 8 <= ln { walk(b, o + c, depth + 1, next, seen, cap, map); }
                }
            }
            _ => {}
        }
    }
    let (mut map, mut next, mut seen) = (HashMap::new(), 0, 0);
    for r in recs { walk(b, r.at, 0, &mut next, &mut seen, cap, &mut map); }
    map
}
/// 部品を置く記録の倍率 (横と縦が違うときは、その間)。0 に近い値は 1 とみなす
fn part_scale(b: &B, o: i64) -> f64 {
    let k = ((b.be16(o + 18).unwrap_or(1024) as f64 * b.be16(o + 20).unwrap_or(1024) as f64).sqrt()) / 1024.0;
    if k > 0.01 { k } else { 1.0 }
}
/// 部品を置く記録 (0x600c、長さ 42) を SVG の transform にする: (部品の番号, transform)。座標の原点 (-16384, -16384) の周りに倍率と回転をかけ、ずらす
fn placement(b: &B, o: i64) -> Option<(usize, String)> {
    if b.be16(o + 4)? != 42 { return None; }
    let (part, dx, dy) = (b.be16(o + 8)?, b.bei(o + 10)?, b.bei(o + 14)?);
    let (sx, sy, turn) = (b.be16(o + 18)?, b.be16(o + 20)?, b.be16(o + 22)?);
    Some((usize::try_from(part).ok()?, format!("translate({} {}) rotate({}) scale({} {}) translate({} {})",
        ORIGIN + dx, ORIGIN + dy, turn as f64 / 64.0, sx as f64 / 1024.0, sy as f64 / 1024.0, -ORIGIN, -ORIGIN)))
}
/// FDMVector の位置 o の記録 1 つを、部品にして足す。まとめた図形 (0x600b) は中の記録を順に見る。中の文字は FDMText でなく、
/// 組の中に FDMText と同じ形で入っている (先頭の印 0xFF は、組の中では消した印ではない)
#[allow(clippy::too_many_arguments)]
fn piece(b: &B, o: i64, depth: i64, out: &mut Out, fonts: &mut Vec<String>, pages: &mut String, put: &mut dyn FnMut(&str, &mut String), room: &mut i64, parts: &mut Parts11) {
    if depth > out.lim.depth || out.full() || pages.len() > 8 * out.lim.chars { return; }
    match b.le16(o + 2) {
        Some(0x600B) => {
            out.cmds += 1;   // 組も数に数える (組の子が同じ記録を何度も指すと固まるため)
            let (Some(ln), Some(n)) = (b.be16(o + 4), b.be16(o + 6)) else { return };
            for k in 0..n & 0x7FFF {
                let Some(c) = b.be16(o + 52 + 2 * k) else { break };
                // 【追加 0.14751】子の先頭が 0xFF で +1 の 0x10 が立つ点 (0x6000)・円弧 (0x6004)・折れ線 (0x6005) は、寸法などが内側に持つ
                // 基準の図形で、花子ビューアは描かない (塗りの輪郭には当てない。唯一の輪郭が消える)
                let guide = usize::try_from(o + c).ok().and_then(|a| b.0.get(a..a + 2)).is_some_and(|h| h[0] == 0xFF && h[1] & 0x10 != 0)
                    && matches!(b.le16(o + c + 2), Some(0x6000 | 0x6004 | 0x6005));
                if c > 0 && c + 8 <= ln && !guide { piece(b, o + c, depth + 1, out, fonts, pages, put, room, parts); }
            }
        }
        // 部品を置く記録: 指す定義 (まとめた図形) を、ずらし・倍率・回転をかけて描く
        Some(0x600C) => {
            out.cmds += 1;
            let Some((n, turn)) = placement(b, o) else { return };
            let Some(&at) = parts.defs.get(n) else { return };
            if parts.open.contains(&n) || b.le16(at + 2) != Some(0x600B) { return; }
            flush(out, pages, put);
            let mut head = String::from("{\"g\":");
            json_str(&mut head, &turn);
            head.push('}');
            put(&head, pages);
            parts.open.push(n);
            let outer = out.scale;
            out.scale *= part_scale(b, o);
            piece(b, at, depth + 1, out, fonts, pages, put, room, parts);
            parts.open.pop();
            flush(out, pages, put);
            out.scale = outer;
            put("{\"e\":1}", pages);
        }
        // 四角いっぱいに引き伸ばして置く絵。中身は FDMBitmap にあり、画面の側で絵にする
        Some(0x600F) => {
            out.cmds += 1;
            flush(out, pages, put);
            if let (Some(x), Some(y), Some(x1), Some(y1), Some(&(at, len))) = (b.bei(o + 6), b.bei(o + 10), b.bei(o + 14), b.bei(o + 18), parts.pictures.get(&o)) {
                put(&format!("{{\"b\":{at},\"n\":{len},\"x\":{x},\"y\":{y},\"w\":{},\"h\":{}}}", x1 - x, y1 - y), pages);
            }
        }
        Some(0x6016) => {
            out.cmds += 1;
            flush(out, pages, put);
            if let Some(s) = text_at(b, o, fonts, room) { put(&s, pages); }
        }
        Some(0x600D) => {
            flush(out, pages, put);
            if let (Some(x), Some(y), Some(x1), Some(y1), Some(k)) = (b.bei(o + 14), b.bei(o + 18), b.bei(o + 22), b.bei(o + 26), b.be16(o + 86)) {
                put(&format!("{{\"p\":{k},\"x\":{x},\"y\":{y},\"w\":{},\"h\":{}}}", x1 - x, y1 - y), pages);
            }
        }
        _ => figure_rec(b, o, depth, out),
    }
}
/// 文字の記録 (FDMText か、FDMVector の組の中) を読む
fn text_at(b: &B, at: i64, fonts: &mut Vec<String>, room: &mut i64) -> Option<String> {
    if at < 0 || *room < 0 || b.le16(at + 2)? != 0x6016 { return None; }
    let ln = b.bei(at + 4)?;
    let rec = b.0.get(at as usize..(at + ln).max(at) as usize)?;
    *room -= rec.len() as i64;
    if *room < 0 { return None; }
    text_rec(rec, fonts)
}

/// 【jhd_doc】nums は u32 LE × 12: FDMIndex・FDMVector・FDMText・PrintStyle・Page・Pane の長さと、図形の上限 (jtd_figures の lim と同じ 6 つ)。data は 6 つの流れを続けたもの
#[unsafe(no_mangle)]
pub unsafe extern "C" fn jhd_doc(nums: *const u8, data: *const u8, len: usize) -> u32 { unsafe {
    let (nb, d) = (bytes(nums, 48), bytes(data, len));
    let mut at = 0usize;
    let mut part = |i: usize| -> &[u8] { let l = le32(nb, i * 4) as usize; let s = d.get(at..at + l).unwrap_or(&[]); at += l; s };
    let p = Parts { ix: part(0), vec: part(1), tx: part(2), style: part(3), page: part(4), pane: part(5) };
    let l: [u32; 6] = lims(nb[24..].as_ptr());
    set_result(doc(&p, lim_of(&l)).into_bytes());
    1
}}
