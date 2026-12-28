// 花子 8 までの古い図面 (.jbh・.jah) を、.jhd と同じ形の部品の JSON にする。並びの説明は docs/formats/hanako-old.md。
// 入れ物は古い一太郎と同じ (「DOC\0」。taro_old の sections で読む)。数はリトルエンディアン、座標は i16 (1/40 mm)。
use std::fmt::Write;
use crate::hana_fill::{self, Ground};
use crate::jtd_fig::{dash_of, json_str, lim_of, lims, Lim, Out};
use crate::jsutil::{js_to_fixed, sjis_decode_opt};
use crate::{bytes, set_result, taro_old};

const ORIGIN: i64 = -16384;   // 図の左上の座標
const HAIR: i64 = 6;          // 一番細い線 (1/40 mm)

fn u16_at(b: &[u8], o: usize) -> Option<i64> { b.get(o..o + 2).map(|s| u16::from_le_bytes([s[0], s[1]]) as i64) }
fn i16_at(b: &[u8], o: usize) -> Option<i64> { b.get(o..o + 2).map(|s| i16::from_le_bytes([s[0], s[1]]) as i64) }
fn u32_at(b: &[u8], o: usize) -> Option<i64> { b.get(o..o + 4).map(|s| u32::from_le_bytes([s[0], s[1], s[2], s[3]]) as i64) }
/// 位置 o の色 (赤・緑・青・00 の順)。読めなければ黒
fn color(b: &[u8], o: usize) -> String { b.get(o..o + 3).map_or_else(|| "#000000".to_string(), |s| format!("#{:02x}{:02x}{:02x}", s[0], s[1], s[2])) }

/// 線の太さ (+8)・色 (+10)・線種 (+6 の下の 1 バイト) の属性。+6 の 0x8000 は線なしとみなす。線種 5 以上は間隔が分かっていないので実線。
/// other は、記録の太さが 0 のときの太さ (塗りの形の +16)
fn pen(r: &[u8], other: i64) -> String {
    if u16_at(r, 6).unwrap_or(0) & 0x8000 != 0 { return " stroke=\"none\"".to_string(); }
    let w = u16_at(r, 8).filter(|w| (1..=400).contains(w)).unwrap_or(other).clamp(HAIR, 400);
    let dash = dash_of(u16_at(r, 6).unwrap_or(0) & 0xFF, 0);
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
    let deg = |o: usize| u16_at(r, o).map(|v| v as f64 / 64.0);
    let (s, mut e, rot) = (deg(24)?, deg(26)?, deg(28)?);
    if e <= s { e += 360.0; }
    let (rs, rc) = rot.to_radians().sin_cos();
    let pt = |a: f64| {
        let (y, x) = a.to_radians().sin_cos();
        let (x, y) = (x * rx as f64, y * ry as f64);
        format!("{} {}", js_to_fixed(cx as f64 + x * rc - y * rs, 1), js_to_fixed(cy as f64 + x * rs + y * rc, 1))
    };
    let full = e - s >= 359.99;
    let mid = pt((s + e) / 2.0);
    Some(format!("M{}A{rx} {ry} {rot} 0 1 {mid}A{rx} {ry} {rot} 0 1 {}{}", pt(s), pt(if full { s } else { e }), if full { "Z" } else { "" }))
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
    let (mut defs, mut fill) = hana_fill::fill(pat, out.ids, &c1, &c2, Ground::Old);
    // 色の変わる塗りは、後ろの 20 バイトの設定 [1][20][u16 × 8] が無ければ塗らず、8 つが全部 0 なら 2 色め一色
    if pat == 256 {
        match (36..r.len().saturating_sub(19)).step_by(2).find(|&p| u16_at(r, p) == Some(1) && u16_at(r, p + 2) == Some(20)) {
            None => (defs, fill) = (String::new(), "none".to_string()),
            Some(p) if r[p + 4..p + 20].iter().all(|&v| v == 0) => (defs, fill) = (String::new(), c2),
            Some(_) => {}
        }
    }
    out.s.push_str(&defs);
    let width = u16_at(r, 16).unwrap_or(0);
    for k in 0..count.min(64) {
        let at = 36 + 2 * k;
        if at >= first { break; }
        let c = u16_at(r, at)? as usize;
        let Some(len) = u16_at(r, c + 4) else { continue };
        let Some(child) = r.get(c..c + len as usize) else { continue };
        let kind = u16_at(child, 2).unwrap_or(0) & 0xFF;
        if kind != 6 && kind != 9 { continue; }
        let Some(d) = path(child, 16, kind == 9, out) else { continue };
        let _ = write!(out.s, "<path d=\"{d}\" fill=\"{fill}\" fill-rule=\"evenodd\"{}/>", pen(child, width));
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
        0x01 => if let (Some(x), Some(y), Some(x1), Some(y1)) = (i16_at(r, 16), i16_at(r, 18), i16_at(r, 20), i16_at(r, 22)) { let _ = write!(out.s, "<path d=\"M{x} {y}L{x1} {y1}\" fill=\"none\"{}/>", pen(r, 0)); },
        0x04 => if let Some(d) = arc(r) { let _ = write!(out.s, "<path d=\"{d}\" fill=\"none\"{}/>", pen(r, 0)); },
        k @ (0x06 | 0x09) => if let Some(d) = path(r, 16, k == 0x09, out) { let _ = write!(out.s, "<path d=\"{d}\" fill=\"none\"{}/>", pen(r, 0)); },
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
type Line = Vec<(String, [u8; 3])>;   // 1 行: 色の同じ字の続き
/// 文字を行に分ける。units は始まりの 000D の次から、終わりの 000D 000D の前まで。wrap は 2 行めの始まりの字の番号 (1 から。無ければ 0)。
/// ink は、始まりの 000D を 0 とした字の番号から色。同じ語で始まって終わる塊 (下の 1 バイトが語数) は制御なので飛ばす
fn lines_of(units: &[u16], wrap: usize, ink: impl Fn(usize) -> [u8; 3]) -> Vec<Line> {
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
/// 字の枠の記録 1 つ (版 3 は欄が分かっている。版 2 は外形と文字だけ) を JSON にする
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
            let (p, end) = u.iter().enumerate().filter(|&(_, &c)| c == 13).find_map(|(p, _)| {
                let end = if n >= 2 { Some(p + n).filter(|&e| ends(&u, e)) } else { u[p + 1..].windows(2).position(|w| w == [13, 13]).map(|k| p + 1 + k) };
                end.map(|e| (p, e))
            })?;
            (u, p, end, Vec::new())
        }
    };
    let color_of = |i: usize| ink.get(ink.partition_point(|l| l.0 <= i)).map_or([0; 3], |l| l.1);
    let lines = lines_of(units.get(p + 1..end)?, if ver == 3 { u16_at(r, 112).unwrap_or(0) as usize } else { 0 }, color_of);
    if lines.is_empty() { return None; }
    let vertical = ver == 3 && u16_at(r, 28).is_some_and(|f| f & 4 != 0);
    let (w, h) = (x1 - x0, y1 - y0);
    // 2 行めから後の行の表は分かっていないので、外形の高さを行の数で分けて置く
    let pitch = (if vertical { w } else { h }) / lines.len() as i64;
    let size = if ver == 3 { u16_at(r, 44).filter(|&v| v > 0).unwrap_or(pitch) } else { pitch }.max(1);
    let width = if ver == 3 { u32_at(r, 92).unwrap_or(0) } else { w };
    let turn = if ver == 3 { u16_at(r, 30).unwrap_or(0) % 360 } else { 0 };
    let mut o = String::new();
    let _ = write!(o, "{{\"t\":1,\"x\":{x0},\"y\":{y0},\"w\":{w},\"h\":{h},\"r\":{turn},\"v\":{},\"l\":[", vertical as u8);
    for (i, l) in lines.iter().enumerate() {
        if i > 0 { o.push(','); }
        let along = if i == 0 { width.clamp(0, 65535) } else { 0 };
        let _ = write!(o, "[0,{},{along},{size},[", i as i64 * pitch);
        for (k, (t, c)) in l.iter().enumerate() {
            if k > 0 { o.push(','); }
            o.push('[');
            json_str(&mut o, t);
            let _ = write!(o, ",{size},{},0]", if *c == [0, 0, 0] { "0".to_string() } else { format!("\"#{:02x}{:02x}{:02x}\"", c[0], c[1], c[2]) });
        }
        o.push_str("]]");
    }
    o.push_str("]}");
    Some(o)
}

/// 図面全体。版の印が 2・3 でなければ None
fn doc(b: &[u8], lim: Lim) -> Option<String> {
    let ver = u16_at(b, 0x12)?;
    if !b.starts_with(b"DOC\0") || !(2..=3).contains(&ver) { return None; }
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

/// 【hanako_old】nums は図形の上限 (jtd_figures の lim と同じ 6 つ)、data はファイル全体。読めれば 0、版 2・3 の図面でなければ 1
#[unsafe(no_mangle)]
pub unsafe extern "C" fn hanako_old(nums: *const u8, data: *const u8, len: usize) -> u32 { unsafe {
    let l: [u32; 6] = lims(nums);
    match doc(bytes(data, len), lim_of(&l)) {
        Some(j) => { set_result(j.into_bytes()); 0 }
        None => 1,
    }
}}
