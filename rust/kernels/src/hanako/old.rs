// 花子 8 までの古い図面 (.jbh・.jah・.jsh) を、.jhd と同じ形の部品の JSON にする。並びの説明は docs/formats/hanako-old.md。
// 入れ物は古い一太郎と同じ (「DOC\0」。taro_old の sections で読む)。数はリトルエンディアン、座標は i16 (1/40 mm)。
// .jsh (版 1) は区画がかき混ぜてあり、記録の形も違う (下の「版 1」)。
use std::fmt::Write;
use crate::hanako::fill::{self, Ground};
use crate::jtd::fig::{hana_kind, json_str, lim_of, lims, Lim, Out};
use crate::base::jsutil::{js_to_fixed, sjis_decode_opt};
use crate::{bytes, set_result, jtd::taro_old};

const ORIGIN: i64 = -16384;   // 図の左上の座標
const HAIR: i64 = 6;          // 一番細い線 (1/40 mm)

fn u16_at(b: &[u8], o: usize) -> Option<i64> { b.get(o..o + 2).map(|s| u16::from_le_bytes([s[0], s[1]]) as i64) }   // 位置 o の u16 (範囲の外は None)
fn i16_at(b: &[u8], o: usize) -> Option<i64> { b.get(o..o + 2).map(|s| i16::from_le_bytes([s[0], s[1]]) as i64) }   // 位置 o の i16 (範囲の外は None)
fn u32_at(b: &[u8], o: usize) -> Option<i64> { b.get(o..o + 4).map(|s| u32::from_le_bytes([s[0], s[1], s[2], s[3]]) as i64) }   // 位置 o の u32 (範囲の外は None)
/// 位置 o の色 (赤・緑・青・00 の順)。読めなければ黒
fn color(b: &[u8], o: usize) -> String { b.get(o..o + 3).map_or_else(|| "#000000".to_string(), |s| format!("#{:02x}{:02x}{:02x}", s[0], s[1], s[2])) }

/// 線の太さ (+8)・色 (+10)・線種 (+6 の下の 1 バイト) の属性。+6 の 0x8000 が立っていても線は引く。線種の並びは .jhd と同じ (jtd/fig.rs の hana_kind)。
/// 記録の太さが 0 のときは一番細い線
fn pen(r: &[u8]) -> String {
    let w = u16_at(r, 8).filter(|w| (1..=400).contains(w)).unwrap_or(HAIR).clamp(HAIR, 400);
    let dash = hana_kind(u16_at(r, 6).unwrap_or(0) & 0xFF, w);   // 太い線は、1 升が線の太さ
    format!(" stroke=\"{}\" stroke-width=\"{w}\" stroke-linejoin=\"round\" stroke-linecap=\"{}\"{dash}", color(r, 10), if dash.is_empty() { "round" } else { "butt" })
}
/// 点の数の語 (o) と、その後ろの点と曲線の向きから path の d を作る
fn path(r: &[u8], o: usize, curve: bool, out: &mut Out) -> Option<String> {
    let n = u16_at(r, o)? as usize;
    let at = o + 2;
    if n < 2 || at + 4 * n > r.len() { return None; }
    out.cmds += n as i64;
    if out.full() { return None; }
    let pt = |i: usize| (i16_at(r, at + 4 * i).unwrap_or(0), i16_at(r, at + 4 * i + 2).unwrap_or(0));
    let v0 = at + 4 * n;
    let bent = curve && v0 + 8 * (n - 1) <= r.len();
    let mut d = format!("M{} {}", pt(0).0, pt(0).1);
    for i in 0..n - 1 {
        let (p, q) = (pt(i), pt(i + 1));
        let v = |k: usize| i16_at(r, v0 + 2 * k).unwrap_or(0);
        let (ax, ay, cx, cy) = if bent { (v(4 * i), v(4 * i + 1), v(4 * i + 2), v(4 * i + 3)) } else { (0, 0, 0, 0) };
        let _ = if (ax, ay, cx, cy) != (0, 0, 0, 0) { write!(d, "C{} {} {} {} {} {}", p.0 + ax, p.1 + ay, q.0 + cx, q.1 + cy, q.0, q.1) } else { write!(d, "L{} {}", q.0, q.1) };
    }
    Some(d)
}
/// 円・楕円・円弧: +16 中心、+20 半径、+24 始まり、+26 終わり、+28 傾き (1/64 度。画面で時計回り)
fn arc(r: &[u8]) -> Option<String> {
    let (cx, cy, rx, ry) = (i16_at(r, 16)?, i16_at(r, 18)?, u16_at(r, 20)?, u16_at(r, 22)?);
    Some(arc_path((cx, cy), (rx, ry), [u16_at(r, 24)?, u16_at(r, 26)?, u16_at(r, 28)?]))
}
/// 中心・半径と [始まり, 終わり, 傾き] (1/64 度) から path の d を作る
fn arc_path((cx, cy): (i64, i64), (rx, ry): (i64, i64), angles: [i64; 3]) -> String {
    let [s, mut e, rot] = angles.map(|v| v as f64 / 64.0);
    if e <= s { e += 360.0; }
    let (rs, rc) = rot.to_radians().sin_cos();
    let pt = |a: f64| {
        let (y, x) = a.to_radians().sin_cos();
        let (x, y) = (x * rx as f64, y * ry as f64);
        format!("{} {}", js_to_fixed(cx as f64 + x * rc - y * rs, 1), js_to_fixed(cy as f64 + x * rs + y * rc, 1))
    };
    let full = e - s >= 359.99;
    let mid = pt((s + e) / 2.0);
    format!("M{}A{rx} {ry} {rot} 0 1 {mid}A{rx} {ry} {rot} 0 1 {}{}", pt(s), pt(if full { s } else { e }), if full { "Z" } else { "" })
}
/// 塗りの形 (下の 8 ビットが 0x0A)。ver 3 は模様と輪郭の記録、ver 2 は色と点の並びだけ
fn area(r: &[u8], ver: i64, out: &mut Out) -> Option<()> {
    if ver == 2 {
        let d = path(r, 38, false, out)?;
        let _ = write!(out.s, "<path d=\"{d}Z\" fill=\"{}\" stroke=\"none\"/>", color(r, 28));
        return Some(());
    }
    let count = (u16_at(r, 6)? & 0x7FFF) as usize;
    let first = u16_at(r, 36)? as usize;
    out.ids += 1;
    let (pat, c1, c2) = (u32_at(r, 12)?, color(r, 28), color(r, 32));
    let (mut defs, mut fill) = fill::fill(pat, out.ids, &c1, &c2, Ground::Old(u16_at(r, 16)? & 1 == 0));
    // 色の変わる塗りは、後ろの 20 バイトの設定 [1][20][u16 × 8] が無ければ塗らず、8 つが全部 0 なら 2 色め一色
    if pat == 256 {
        match (36..r.len().saturating_sub(19)).step_by(2).find(|&p| u16_at(r, p) == Some(1) && u16_at(r, p + 2) == Some(20)) {
            None => (defs, fill) = (String::new(), "none".to_string()),
            Some(p) if r[p + 4..p + 20].iter().all(|&v| v == 0) => (defs, fill) = (String::new(), c2),
            Some(_) => {}
        }
    }
    out.s.push_str(&defs);
    for k in 0..count.min(64) {
        let at = 36 + 2 * k;
        if at >= first { break; }
        let c = u16_at(r, at)? as usize;
        let Some(len) = u16_at(r, c + 4) else { continue };
        let Some(child) = r.get(c..c + len as usize) else { continue };
        let kind = u16_at(child, 2).unwrap_or(0) & 0xFF;
        if kind != 6 && kind != 9 { continue; }
        let Some(d) = path(child, 16, kind == 9, out) else { continue };
        let _ = write!(out.s, "<path d=\"{d}\" fill=\"{fill}\" fill-rule=\"evenodd\"{}/>", pen(child));
    }
    Some(())
}
/// 図形の記録 1 つを SVG にする。知らない種類は何も出さない
fn shape(r: &[u8], ver: i64, depth: i64, out: &mut Out) {
    if depth > out.lim.depth || out.full() { return; }
    out.cmds += 1;   // まとめた図形の子が同じ記録を何度も指しても止まるように、読んだ数を数える
    let Some(kind) = u16_at(r, 2) else { return };
    match kind & 0xFF {
        0x00 => if let (Some(x), Some(y)) = (i16_at(r, 16), i16_at(r, 18)) { let _ = write!(out.s, "<circle cx=\"{x}\" cy=\"{y}\" r=\"6\" fill=\"{}\"/>", color(r, 10)); },
        0x01 => if let (Some(x), Some(y), Some(x1), Some(y1)) = (i16_at(r, 16), i16_at(r, 18), i16_at(r, 20), i16_at(r, 22)) { let _ = write!(out.s, "<path d=\"M{x} {y}L{x1} {y1}\" fill=\"none\"{}/>", pen(r)); },
        0x04 => if let Some(d) = arc(r) { let _ = write!(out.s, "<path d=\"{d}\" fill=\"none\"{}/>", pen(r)); },
        k @ (0x06 | 0x09) => if let Some(d) = path(r, 16, k == 0x09, out) { let _ = write!(out.s, "<path d=\"{d}\" fill=\"none\"{}/>", pen(r)); },
        0x0A => { area(r, ver, out); }
        0x0B => {
            for k in 0..(u16_at(r, 6).unwrap_or(0) & 0x7FFF) as usize {
                if out.full() { break; }
                let Some(c) = u16_at(r, 36 + 2 * k) else { break };
                let c = c as usize;
                if let Some(len) = u16_at(r, c + 4) && len >= 8 && let Some(child) = r.get(c..c + len as usize) { shape(child, ver, depth + 1, out); }
            }
        }
        _ => {}
    }
}
/// 図形の区画の記録を順に描く。版の印は記録の種類の上の 1 バイト (0x40 は版 3、0x20 は版 2)
fn shapes(data: &[u8], ver: i64, out: &mut Out, cut: &mut bool) {
    let mut o = 0;
    let mut count = 0;
    while let Some(len) = u16_at(data, o + 4) {
        let len = len as usize;
        if len < 8 { break; }
        let Some(r) = data.get(o..o + len) else { *cut = true; break };
        if out.full() || count >= out.lim.figures { *cut = true; break; }
        shape(r, ver, 0, out);
        o += len;
        count += 1;
    }
}

/// 字の 1 語 (u16 の Shift_JIS)。字でなければ None
fn glyph(u: u16) -> Option<String> {
    let [hi, lo] = u.to_be_bytes();
    let s = if hi == 0 { if u < 0x20 { return None; } sjis_decode_opt(&[lo], true) } else { sjis_decode_opt(&[hi, lo], true) };
    s.filter(|s| s.chars().all(|c| !c.is_control()))
}
/// 版 3 の字の見た目の表。+160 から 21 バイトずつ [字数 u8]…+13 に色、続けて書体の区切りが 5 バイトずつ [字数 u8]…、その後ろが文字。
/// 字数の合計はどちらも n + 1。読めれば ([(続きの終わり, 色)], 文字の始まり)
fn looks(r: &[u8], n: usize) -> Option<(Vec<(usize, [u8; 3])>, usize)> {
    let (mut at, mut sum, mut v) = (160, 0, Vec::new());
    while sum <= n {
        let e = r.get(at..at + 21)?;
        if e[0] == 0 { return None; }
        sum += e[0] as usize;
        v.push((sum, [e[13], e[14], e[15]]));
        at += 21;
    }
    if sum != n + 1 { return None; }
    let mut sum = 0;
    while sum <= n {
        let c = *r.get(at)? as usize;
        if c == 0 || at + 5 > r.len() { return None; }
        sum += c;
        at += 5;
    }
    (sum == n + 1).then_some((v, at))
}
type Ink = ([u8; 3], i64);   // 字の色と大きさ
type Line = Vec<(String, Ink)>;   // 1 行: 色と大きさの同じ字の続き
/// 文字を行に分ける。units は始まりの 000D の次から、終わりの 000D 000D の前まで。wrap は 2 行めの始まりの字の番号 (1 から。無ければ 0)。
/// ink は、始まりの 000D を 0 とした字の番号から [色, 大きさ (0 は枠の大きさ)]。同じ語で始まって終わる塊 (下の 1 バイトが語数) は制御なので飛ばす
fn lines_of(units: &[u16], wrap: usize, ink: impl Fn(usize) -> Ink) -> Vec<Line> {
    let mut lines: Vec<Line> = vec![Vec::new()];
    let mut i = 0;
    while i < units.len() {
        let (u, len) = (units[i], (units[i] & 0xFF) as usize);
        if wrap > 1 && i + 1 == wrap && !lines.last().is_some_and(Vec::is_empty) { lines.push(Vec::new()); }
        if (0x0100..0x8000).contains(&u) && len >= 2 && units.get(i + len - 1) == Some(&u) { i += len; continue; }
        if u == 13 { lines.push(Vec::new()); }
        else if let Some(s) = glyph(u) && let Some(l) = lines.last_mut() {
            let c = ink(i + 1);
            match l.last_mut() { Some(run) if run.1 == c => run.0.push_str(&s), _ => l.push((s, c)) }
        }
        i += 1;
    }
    lines.retain(|l| !l.is_empty());
    lines
}
fn words(b: &[u8]) -> Vec<u16> { b.as_chunks::<2>().0.iter().map(|c| u16::from_le_bytes(*c)).collect() }   // 2 バイトずつの語
/// 版 2 の字の見た目の表。34 バイトごとに [u16 語数] … +11 に [u16 字の大きさ]。表の始まりは分かっていないので、
/// 語数の合計が本文の語数 (words。000D は数えない) と合う所を、from〜to (本文の手前) で探す。返すのは (続きの終わり, 大きさ)
fn sizes(r: &[u8], from: usize, to: usize, words: usize) -> Vec<(usize, i64)> {
    for at in from..to.min(from + 4096) {
        let (mut q, mut sum, mut v) = (at, 0, Vec::new());
        while sum < words && q + 13 <= to {
            let (Some(n), Some(size)) = (u16_at(r, q), u16_at(r, q + 11)) else { break };
            if n == 0 || !(40..=2000).contains(&size) { break; }
            sum += n as usize;
            v.push((sum, size));
            q += 34;
        }
        if sum == words && words > 0 { return v; }
    }
    Vec::new()
}
/// 字の枠の記録 1 つ (版 3 は欄が分かっている。版 2 は外形と文字と字の大きさ) を JSON にする
fn text(r: &[u8], ver: i64) -> Option<String> {
    let bbox = if ver == 3 { 8 } else { 6 };
    let (x0, y0, x1, y1) = (i16_at(r, bbox)?, i16_at(r, bbox + 2)?, i16_at(r, bbox + 4)?, i16_at(r, bbox + 6)?);
    // 文字は 000D で始まり、000D 000D で終わる。版 3 は字数 + 1 (+26) が分かるので、その長さで探す
    let n = if ver == 3 { u16_at(r, 26)? as usize } else { 0 };
    let ends = |u: &[u16], e: usize| u.get(e) == Some(&13) && u.get(e + 1) == Some(&13);
    let table = if n >= 2 { looks(r, n) } else { None };
    let found = table.and_then(|(ink, at)| { let u = words(r.get(at..)?); (u.first() == Some(&13) && ends(&u, n)).then_some((u, 0, n, ink)) });
    let (units, p, end, ink) = match found {
        Some(f) => f,
        None => {   // 見た目の表が読めなければ、文字を探して黒で出す
            let u = words(r.get(bbox + 8..)?);
            // 【変更 0.14101】字数が分からないときは、初めの 000D の後だけを探す。そこに 000D 000D が無ければ後の 000D の後にも無いので、
            //   000D の数だけ探し直すと、壊れた長い記録で終わらなかった
            let mut starts = u.iter().enumerate().filter(|&(_, &c)| c == 13).map(|(p, _)| p);
            let (p, end) = if n >= 2 {
                starts.find_map(|p| Some(p + n).filter(|&e| ends(&u, e)).map(|e| (p, e)))?
            } else {
                let p = starts.next()?;
                (p, p + 1 + u[p + 1..].windows(2).position(|w| w == [13, 13])?)
            };
            (u, p, end, Vec::new())
        }
    };
    // 版 2 の大きさの表は、000D を除いた語を数える。ordinal[i] は、始まりの 000D を 0 とした番号 i より前の、000D でない語の数
    let ordinal: Vec<usize> = units.get(p..end).unwrap_or(&[]).iter().scan(0, |n, &u| { let at = *n; *n += (u != 13) as usize; Some(at) }).collect();
    let words_n = units.get(p..end).map_or(0, |u| u.iter().filter(|&&c| c != 13).count());
    let tall = if ver == 2 { sizes(r, bbox + 8, bbox + 8 + 2 * p, words_n) } else { Vec::new() };
    let color_of = |i: usize| (ink.get(ink.partition_point(|l| l.0 <= i)).map_or([0; 3], |l| l.1), ordinal.get(i).and_then(|&n| tall.get(tall.partition_point(|l| l.0 <= n))).map_or(0, |l| l.1));
    let lines = lines_of(units.get(p + 1..end)?, if ver == 3 { u16_at(r, 112).unwrap_or(0) as usize } else { 0 }, color_of);
    if lines.is_empty() { return None; }
    let vertical = ver == 3 && u16_at(r, 28).is_some_and(|f| f & 4 != 0);
    let (w, h) = (x1 - x0, y1 - y0);
    // 2 行めから後の行の表は分かっていないので、外形の高さを行の数で分けて置く
    let pitch = (if vertical { w } else { h }) / lines.len() as i64;
    let size = if ver == 3 { u16_at(r, 44).filter(|&v| v > 0).unwrap_or(pitch) } else { pitch }.max(1);
    // 版 2 で大きさの違う行があるときは、行を枠の幅に広げない
    let width = if ver == 3 { u32_at(r, 92).unwrap_or(0) } else if !tall.is_empty() && lines.len() > 1 { 0 } else { w };
    let turn = if ver == 3 { u16_at(r, 30).unwrap_or(0) % 360 } else { 0 };
    Some(text_json([x0, y0, w, h], turn, vertical, &lines, pitch, width, size))
}
/// 字の枠の部品の JSON。at は [x, y, 幅, 高さ]、pitch は行の送り、width は 1 行めの幅
fn text_json([x0, y0, w, h]: [i64; 4], turn: i64, vertical: bool, lines: &[Line], pitch: i64, width: i64, size: i64) -> String {
    let mut o = String::new();
    let _ = write!(o, "{{\"t\":1,\"x\":{x0},\"y\":{y0},\"w\":{w},\"h\":{h},\"r\":{turn},\"v\":{},\"l\":[", vertical as u8);
    // 字の大きさが分かる行があるときは、行の高さを字の大きさにし、残りを行の間に等しく分ける
    let talls: Vec<i64> = lines.iter().map(|l| l.iter().map(|(_, ink)| ink.1).max().unwrap_or(0)).collect();
    let known = !vertical && talls.iter().any(|&t| t > 0);
    let gap = if known { (h - talls.iter().map(|&t| if t > 0 { t } else { size }).sum::<i64>()).max(0) / (lines.len() as i64 + 1) } else { 0 };
    let mut top = gap;
    for (i, l) in lines.iter().enumerate() {
        if i > 0 { o.push(','); }
        let tall = if talls[i] > 0 { talls[i] } else { size };
        let y = if known { top } else { i as i64 * pitch };
        top += tall + gap;
        let along = if i == 0 { width.clamp(0, 65535) } else { 0 };
        let _ = write!(o, "[0,{},{along},{tall},[", y);
        for (k, (t, (c, own))) in l.iter().enumerate() {
            if k > 0 { o.push(','); }
            o.push('[');
            json_str(&mut o, t);
            let _ = write!(o, ",{},{},0]", if *own > 0 { *own } else { size }, if *c == [0, 0, 0] { "0".to_string() } else { format!("\"#{:02x}{:02x}{:02x}\"", c[0], c[1], c[2]) });
        }
        o.push_str("]]");
    }
    o.push_str("]}");
    o
}

// ---- 版 1 (.jsh)。区画はかき混ぜてあり、数は 2 バイトの語。原点は紙の左上
const GROUP_HEAD: usize = 32;   // 塗りの形とまとめた図形の、子の前の長さ (バイト)

/// 版 1 の区画を元に戻す。鍵の列は古い一太郎 (Ver.4) と同じで、初めの値は区画の頭 (平文は 01 00)、もう 1 つの鍵は区画の種類で決まる
fn unscramble(d: &[u8], xor: u16) -> Vec<u8> {
    let &[a, b, ..] = d else { return Vec::new() };
    let start = u16::from_be_bytes([a ^ 0x01, b]);
    taro_old::unmix(d, start, start ^ xor)
}
/// 見えた範囲の右と下の端 (用紙の大きさを決める)
#[derive(Default)]
struct Extent { x: i64, y: i64 }
impl Extent { fn add(&mut self, x: i64, y: i64) { self.x = self.x.max(x); self.y = self.y.max(y); } }
/// 図形 1 つの path: (始点, d, 終点)。塗りの形は、終点と次の始点が同じなら 1 つの輪郭につなぐ
struct Piece { from: (i64, i64), d: String, to: (i64, i64) }
/// 線の属性。色の欄は、記録の 4 語め (attr) の上の 1 バイトが色の番号とみて、2 は赤、ほか (7 は前景の色) は黒
fn line_v1(attr: i64) -> String {
    let color = if attr >> 8 == 2 { "#ff0000" } else { "#000000" };
    format!("fill=\"none\" stroke=\"{color}\" stroke-width=\"{HAIR}\" stroke-linejoin=\"round\" stroke-linecap=\"round\"")
}

/// 単独の図形 (線 1・円弧 4・折れ線 6) を読む。[印][種類][2 語] の後ろに中身。長さ (バイト) と path を返す
fn simple(r: &[u8], out: &mut Out, ext: &mut Extent) -> Option<(usize, Piece)> {
    let at = |i: usize| i16_at(r, 2 * i);
    let xy = |i: usize| Some((at(i)?, at(i + 1)?));
    out.cmds += 1;
    match u16_at(r, 2)? {
        1 => {
            let (from, to) = (xy(4)?, xy(6)?);
            ext.add(from.0, from.1);
            ext.add(to.0, to.1);
            Some((16, Piece { from, d: format!("L{} {}", to.0, to.1), to }))
        }
        4 => {
            let (c, radius) = (xy(4)?, (u16_at(r, 12)?, u16_at(r, 14)?));
            // 版 1 の角度は 1/16 度 (5760 で全周)。版 2・3 の 1/64 度にそろえる
            let angles = [u16_at(r, 16)? * 4, u16_at(r, 18)? * 4, u16_at(r, 20)? * 4];
            ext.add(c.0 + radius.0, c.1 + radius.1);
            let d = arc_path(c, radius, angles);
            // 円弧は始点を d が持つので、つなぐ相手の無い値にする
            Some((22, Piece { from: (i64::MIN, 0), d, to: (i64::MIN, 0) }))
        }
        6 => {
            let n = u16_at(r, 8)? as usize;
            let end = 10 + 4 * n;
            if n < 2 || end > r.len() { return None; }
            out.cmds += n as i64;
            if out.full() { return None; }
            let from = xy(5)?;
            ext.add(from.0, from.1);
            let (mut d, mut to) = (String::new(), from);
            for i in 1..n {
                to = xy(5 + 2 * i)?;
                ext.add(to.0, to.1);
                let _ = write!(d, "L{} {}", to.0, to.1);
            }
            Some((end, Piece { from, d, to }))
        }
        _ => None,
    }
}
/// path を足す。前の終点から始まるものは続け、そうでなければ始点へ移る (円弧の d は M から始まる)
fn join(d: &mut String, last: &mut Option<(i64, i64)>, p: &Piece) {
    if p.from.0 != i64::MIN && *last != Some(p.from) { let _ = write!(d, "M{} {}", p.from.0, p.from.1); }
    d.push_str(&p.d);
    *last = (p.to.0 != i64::MIN).then_some(p.to);
}
/// 版 1 の記録 1 つを SVG にする。child は組の中か (印が 1 でなく 0x00FF)。返すのは (長さ, 単独の図形の path)。読めなければ None
fn prim(r: &[u8], child: bool, depth: i64, out: &mut Out, ext: &mut Extent) -> Option<(usize, Option<Piece>)> {
    if depth > out.lim.depth || out.full() || u16_at(r, 0)? != if child { 0x00FF } else { 1 } { return None; }
    let kind = u16_at(r, 2)?;
    if kind != 10 && kind != 11 {
        let (len, p) = simple(r, out, ext)?;
        let mut d = String::new();
        join(&mut d, &mut None, &p);
        let _ = write!(out.s, "<path d=\"{d}\" {}/>", line_v1(u16_at(r, 6)?));
        return Some((len, Some(p)));
    }
    // 塗りの形 (10) とまとめた図形 (11): [1][種類][長さ (語)][子の数][0x10][塗り 5 語][外形 4 語][2 語] の後ろに子
    let len = u16_at(r, 4)? as usize * 2;
    if len < GROUP_HEAD { return None; }
    let r = r.get(..len)?;
    out.cmds += 1;
    let mark = out.s.len();
    let (mut at, mut d, mut last) = (GROUP_HEAD, String::new(), None);
    for _ in 0..u16_at(r, 6)? {
        let Some((n, piece)) = r.get(at..).and_then(|c| prim(c, true, depth + 1, out, ext)) else { break };
        if let Some(p) = piece { join(&mut d, &mut last, &p); }
        at += n;
    }
    // 塗りの形は、子の後ろの 8 バイトが 8 × 8 の 1 ビットの模様。色の欄は分かっていないので、白い地に黒の点を、線の下に敷く
    if kind == 10 && !d.is_empty() && let Some(Ok(bits)) = r.get(at..at + 8).map(<[u8; 8]>::try_from) {
        out.ids += 1;
        let name = format!("p{}", out.ids);
        let fill = format!("{}<path d=\"{d}Z\" fill=\"url(#{name})\" fill-rule=\"evenodd\" stroke=\"none\"/>", fill::dots(&name, u64::from_be_bytes(bits), "#000000", Some("#ffffff")));
        out.s.insert_str(mark, &fill);
    }
    Some((len, None))
}
/// 版 1 の字の区画の記録 1 つ。[1][0x14][0] の後ろに、+6 枠、+14 長さ、+0x60 字の大きさ。本文は最後の「08 00 0D 00」の後ろ
fn text_v1(r: &[u8], ext: &mut Extent) -> Option<String> {
    let (x0, y0, x1, y1) = (i16_at(r, 6)?, i16_at(r, 8)?, i16_at(r, 10)?, i16_at(r, 12)?);
    let from = r.windows(4).rposition(|w| w == [8, 0, 13, 0])? + 4;
    let mut units = words(r.get(from..)?);
    while units.last().is_some_and(|&u| u == 13 || u == 0) { units.pop(); }
    let mut lines = lines_of(&units, 0, |_| ([0; 3], 0));
    // 画面では 1 行。同じ行が繰り返し入っている枠は、1 回だけ出る
    if lines.windows(2).all(|w| w[0] == w[1]) { lines.truncate(1); }
    if lines.is_empty() { return None; }
    let (w, h) = (x1 - x0, y1 - y0);
    let pitch = h / lines.len() as i64;
    let size = u16_at(r, 0x60).filter(|&v| v > 0).unwrap_or(pitch).max(1);
    ext.add(x1, y1);
    // 改行の無いまま同じ語が 2 回入っていて、枠に入りきらないときも、1 回にする
    if let [line] = lines.as_mut_slice() && let [(t, _)] = line.as_mut_slice() {
        let n = t.chars().count();
        let half: String = t.chars().take(n / 2).collect();
        if n % 2 == 0 && n >= 4 && *t == half.repeat(2) && n as i64 * size > w * 3 / 2 { *t = half; }
    }
    Some(text_json([x0, y0, w, h], 0, false, &lines, pitch, w.clamp(0, 65535), size))
}
/// 版 1 の図面全体。図形も字も読めなければ None
fn doc_v1(b: &[u8], lim: Lim) -> Option<String> {
    let secs = taro_old::sections(b, 1);
    let mut out = Out::hanako(&[], lim);
    let (mut cut, mut ext, mut count) = (false, Extent::default(), 0);
    for s in secs.iter().filter(|s| s.kind == 4) {
        let data = unscramble(&s.data, 0x004C);
        let mut o = 0;
        while o + 8 <= data.len() {
            if count >= lim.figures || out.full() { cut = true; break; }
            let Some((len, _)) = prim(&data[o..], false, 0, &mut out, &mut ext) else { cut = true; break };   // 知らない種類は長さが分からないので、そこで止める
            o += len;
            count += 1;
        }
    }
    let mut parts = String::new();
    if !out.s.is_empty() { json_str(&mut parts, &out.s); }
    for s in secs.iter().filter(|s| s.kind == 2) {
        let data = unscramble(&s.data, 0x0F2F);
        let mut o = 0;
        while u16_at(&data, o) == Some(1) && u16_at(&data, o + 2) == Some(0x14) {
            let Some(len) = u16_at(&data, o + 14).map(|v| v as usize).filter(|&v| v >= 0x62) else { cut = true; break };
            let Some(r) = data.get(o..o + len) else { cut = true; break };
            count += 1;
            if count > lim.figures || parts.len() > 8 * lim.chars { cut = true; break; }
            if let Some(t) = text_v1(r, &mut ext) { if !parts.is_empty() { parts.push(','); } parts.push_str(&t); }
            o += len;
        }
    }
    if parts.is_empty() { return None; }
    // 用紙の欄は分かっていないので、A4 の縦か横で、収まらなければ中身の大きさにする
    let (w, h) = if ext.x <= 8400 && ext.y <= 11880 { (8400, 11880) } else if ext.x <= 11880 && ext.y <= 8400 { (11880, 8400) } else { (ext.x.max(8400), ext.y.max(11880)) };
    Some(format!("{{\"w\":{},\"h\":{},\"x\":0,\"y\":0,\"fonts\":[\"\"],\"pages\":[[{parts}]],\"cut\":{},\"hid\":0}}", w as f64 / 40.0, h as f64 / 40.0, cut || out.full()))
}

/// 図面全体。版の印が 1・2・3 でなければ None
fn doc(b: &[u8], lim: Lim) -> Option<String> {
    let ver = u16_at(b, 0x12)?;
    if !b.starts_with(b"DOC\0") || !(1..=3).contains(&ver) { return None; }
    if ver == 1 { return doc_v1(b, lim); }
    let secs = taro_old::sections(b, ver as usize);
    if !secs.iter().any(|s| s.kind == 4 || s.kind == 2) { return None; }
    // 用紙 (種類 0 の +12 幅・+14 高さ)。読めなければ A4 縦
    let paper = secs.iter().find(|s| s.kind == 0).and_then(|s| Some((u16_at(&s.data, 12)?, u16_at(&s.data, 14)?)))
        .filter(|&(w, h)| (400..=60_000).contains(&w) && (400..=60_000).contains(&h)).unwrap_or((8400, 11880));
    let mut out = Out::hanako(&[], lim);
    let mut cut = false;
    for s in secs.iter().filter(|s| s.kind == 4) { shapes(&s.data, ver, &mut out, &mut cut); }
    let mut parts = String::new();
    if !out.s.is_empty() { json_str(&mut parts, &out.s); }
    let mut count = 0;
    for s in secs.iter().filter(|s| s.kind == 2) {
        let mut o = 0;
        // 記録の長さは、版 3 は +4、版 2 は +14
        while let Some(len) = u16_at(&s.data, o + if ver == 3 { 4 } else { 14 }) {
            let len = len as usize;
            if len < 16 { break; }
            let Some(r) = s.data.get(o..o + len) else { cut = true; break };
            count += 1;
            if count > lim.figures || parts.len() > 8 * lim.chars { cut = true; break; }
            if let Some(t) = text(r, ver) { if !parts.is_empty() { parts.push(','); } parts.push_str(&t); }
            o += len;
        }
    }
    Some(format!("{{\"w\":{},\"h\":{},\"x\":{ORIGIN},\"y\":{ORIGIN},\"fonts\":[\"\"],\"pages\":[[{parts}]],\"cut\":{},\"hid\":0}}", paper.0 as f64 / 40.0, paper.1 as f64 / 40.0, cut || out.full()))
}

/// 【hanako_old】nums は図形の上限 (jtd_figures の lim と同じ 6 つ)、data はファイル全体。読めれば 0、版 1〜3 の図面として読めなければ 1
#[unsafe(no_mangle)]
pub unsafe extern "C" fn hanako_old(nums: *const u8, data: *const u8, len: usize) -> u32 { unsafe {
    let l: [u32; 6] = lims(nums);
    match doc(bytes(data, len), lim_of(&l)) {
        Some(j) => { set_result(j.into_bytes()); 0 }
        None => 1,
    }
}}
