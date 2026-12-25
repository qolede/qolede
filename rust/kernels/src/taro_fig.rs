// 【追加 0.12001】古い一太郎 (Ver.5・6 の .jaw・.jtw・.jbw・.juw) の文書に貼った花子の図を SVG にする。作者の依頼 (2026-12-24)「旧一太郎に貼った図」。
// 作り手から仕様は公開されておらず、読める OSS も見つからない。作者の持っている実物 (8 文書・30 図) を見て分かったこと:
// ■ 図の控え (描いた結果の命令の並び): 目録のどの項目からもたどれないブロックの列にある。並びは文書の図の番号の順。
//   +0 u16 4、+2 幅・+4 高さ (1/40 mm)、+18 u16 0x150、+20 u16 命令の数、+32 から [u32 長さ (2 バイトの語の数、見出し込み)][u16 種類][u16 図の番号][値]
//   種類: 13 色 [番号][RGB]、17 線種 [番号][幅] (番号 0xFFFF は [ビットの数][ビットの並び] が続く)、19 線の太さ、15・16 塗り方・模様、
//   1D 線分、1E 折れ線 [線の数][点…]、1F 長方形 (塗りだけ)、22 円弧 [中心][半径][始まり・終わり (1/64 度、時計回り)]、
//   5E 多角形の塗り [数][それぞれの点の数][点…]、71 黒丸 [中心][0][半径]、37 文字の大きさ、3C 3 なら縦組み、70 文字 [数]([中心][Shift_JIS の u32])、
//   5C 画像 (値の +2 から左・上・幅・高さ、+68 から画素の幅・高さ・1 行のバイト数・色のビット数、+112 から画素が上の行から)。色の 7 は「描く色」なので、白でも黒で描く
// ■ 図の置き場所: 目録の種類 21。u32 長さの後に 26 バイトずつ [行の番号][枠の番号][1 = 図][図の番号][0 左・1 右・2 中央][高さ][幅]…
//   行の番号は、種類 14 の表 (1 行ごとのバイト数) で本文の位置に直す: u32 長さ・u16 行数の後に [u16 バイト数][u16 印]。バイト数のビット 15 が
//   無い行 (段落の終わり) の後ろには 18 バイトの記録がある。見本 268 文書のすべてで、バイト数の合計が本文の長さと一致した
// ■ 【追加 0.12151】Ver.4 (.jsw) の図 (作者の依頼 2026-12-25「古い一太郎文書のファイル形式も、解析してください。」。実物は 1 文書・2 図だけ):
//   目録の +0 u16 が 2 の項目 (本文は 1) が図の区画。種類 4 が描く線で、本文と同じかき混ぜ (K は S ^ 0x004C、頭の 2 バイトは 01 00) がある。
//   戻すと u16 の並びで、[0 0x0701][点の数][点…] が線。前の語が [0xFF 6] なら塗りつぶしの多角形、[1 6] なら線だけ。
//   [0x010F 6 1 0x0700 5][用紙の枠の 5 点] が図 1 つの終わりで、枠の右下が図の大きさ (1/40 mm)。種類 7 は物の目次、種類 2 は文字らしいが読めていない。
//   置き場所は本文の 1E 00 の欄 (種類 3)。taro_old.rs の paragraphs_in
use std::collections::{HashMap, HashSet};
use std::fmt::Write;
use crate::jsutil::{js_to_fixed, sjis_decode};
use crate::taro_old::unmix;

const FIGURES: usize = 500;           // 1 つの文書から読む図の数の上限
const SVG_CHARS: usize = 20_000_000;  // 図の SVG の長さの合計の上限 (画像は base64 で入る)

fn u16_at(b: &[u8], o: usize) -> usize { match b.get(o..o + 2) { Some(s) => u16::from_le_bytes([s[0], s[1]]) as usize, None => 0 } }   // 位置 o の 16 ビット (外なら 0)
fn u32_at(b: &[u8], o: usize) -> usize { match b.get(o..o + 4) { Some(s) => u32::from_le_bytes([s[0], s[1], s[2], s[3]]) as usize, None => 0 } }   // 位置 o の 32 ビット (外なら 0)

/// 図 1 つ。長さは 1/40 mm
pub(crate) struct Figure { pub(crate) w: usize, pub(crate) h: usize, pub(crate) svg: String, pub(crate) text: String }
/// 図の置き場所。at は本文の区画の中の位置 (長さの u32 を除く)、fig は図の番号、side は 0 左・1 右・2 中央・3 左端から x (Ver.4)
pub(crate) struct Place { pub(crate) at: usize, pub(crate) fig: usize, pub(crate) side: usize, pub(crate) w: usize, pub(crate) h: usize, pub(crate) x: usize }   // 【変更 0.12151】x

/// 図の置き場所の表 (種類 21) と行の表 (種類 14) から、図ごとの本文の位置を出す。位置の順に並べる
pub(crate) fn places(frames: &[u8], lines: &[u8]) -> Vec<Place> {
    let (end, mut i, mut at) = (u32_at(lines, 0).min(lines.len()), 6, 0);
    let mut start = Vec::new();   // 行の番号 → 本文の位置
    while i + 4 <= end {
        let n = u16_at(lines, i);
        start.push(at);
        at += n & 0x7FFF;
        i += if n & 0x8000 == 0 { 22 } else { 4 };
    }
    let mut out = Vec::new();
    let room = u32_at(frames, 0).min(frames.len());
    for r in frames.get(4..room).unwrap_or(&[]).as_chunks::<26>().0.iter().take(FIGURES) {
        let v = |k: usize| u16_at(r, k * 2);
        if v(2) != 1 || v(5) == 0 || v(6) == 0 { continue; }   // 図でない枠 (罫線・文字の枠など)
        if let Some(&at) = start.get(v(0)) { out.push(Place { at, fig: v(3), side: v(4), w: v(6), h: v(5), x: 0 }); }
    }
    out.sort_by_key(|p| p.at);
    out
}

/// 目録からたどれないブロックの列から、図の控えを番号の順に読む。next は「次のブロックの番号」の表、heads は目録の項目の最初のブロック
pub(crate) fn figures(b: &[u8], base: usize, unit: usize, next: &HashMap<usize, usize>, heads: &[usize]) -> Vec<Figure> {
    let mut used: HashSet<usize> = HashSet::new();
    for &h in heads { let mut n = h; while let Some(&to) = next.get(&n) { if !used.insert(n) { break; } n = to; } }
    let pointed: HashSet<usize> = next.values().copied().collect();
    let mut first: Vec<usize> = next.keys().copied().filter(|n| !used.contains(n) && !pointed.contains(n)).collect();
    first.sort_unstable();
    let (mut out, mut room) = (Vec::new(), b.len());
    let mut chars = 0;
    for h in first {
        let block = |n: usize| { let at = n.checked_sub(1)?.checked_mul(unit)?.checked_add(base)?; b.get(at..at.checked_add(unit)?.min(b.len())) };   // n は表の次の番号で、どんな値も来る
        let Some(s) = block(h) else { continue };
        if u16_at(s, 0) != 4 || u16_at(s, 18) != 0x150 || u16_at(s, 2) == 0 || u16_at(s, 4) == 0 { continue; }
        let (mut data, mut n) = (Vec::new(), h);
        while let (Some(&to), Some(s)) = (next.get(&n), block(n)) {
            if s.len() > room || !used.insert(n) { break; }
            room -= s.len();
            data.extend_from_slice(s);
            n = to;
        }
        let f = draw(&data, SVG_CHARS.saturating_sub(chars));
        chars += f.svg.len();
        out.push(f);
        if out.len() >= FIGURES || chars >= SVG_CHARS { break; }
    }
    out
}

/// 【追加 0.12151】Ver.4 の図の線の区画 (かき混ぜたまま) から、図を出てきた順に読む。形が違えば空
pub(crate) fn figures_v4(b: &[u8]) -> Vec<Figure> {
    if b.len() < 16 { return Vec::new(); }
    let start = u16::from_be_bytes([b[0] ^ 1, b[1]]);   // 元の頭の 2 バイトは 01 00 なので、それを外したものが鍵の列の最初の値
    let d = unmix(b, start, start ^ 0x004C);
    let (n, v) = (d.len() / 2, |i: usize| u16_at(&d, i * 2) as i64);
    let (mut out, mut body, mut chars, mut i) = (Vec::new(), String::new(), 0, 3);
    while i + 2 < n && out.len() < FIGURES && chars + body.len() < SVG_CHARS {
        let (kind, count) = (v(i), v(i + 1) as usize);
        let end = i + 2 + count * 2;
        if !matches!(kind, 0x0700 | 0x0701) || v(i - 2) != 6 || count < 2 || end > n { i += 1; continue; }
        if kind == 0x0701 {
            let solid = v(i - 3) == 0xFF;
            body.push_str("<path d=\"");
            outline(&mut body, &v, i + 2, count, solid);
            body.push_str(if solid { "\" fill=\"#000000\"/>" } else { "\" stroke=\"#000000\" stroke-width=\"4\"/>" });
        } else if v(i - 3) == 0x010F && count == 5 {
            let (w, h) = ((0..5).map(|k| v(i + 2 + k * 2)).max().unwrap_or(0) as usize, (0..5).map(|k| v(i + 3 + k * 2)).max().unwrap_or(0) as usize);
            if w > 0 && h > 0 {
                let svg = format!("<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"{}\" height=\"{}\" viewBox=\"0 0 {w} {h}\" fill=\"none\">{body}</svg>", mm(w), mm(h));
                chars += svg.len();
                out.push(Figure { w, h, svg, text: String::new() });
            }
            body.clear();
        }
        i = end;
    }
    out
}

/// 色の番号 (デジタル 8 色) を SVG の色に。7 と 0 は黒 (7 は「描く色」。紙の上では黒)。RGB の値を持つ色はその値
fn color(a: &[u8]) -> String {
    let n = u16_at(a, 0);
    if n % 8 == 7 || n == 0 { return "#000000".to_string(); }
    let (r, g, b) = (a.get(2).copied().unwrap_or(0), a.get(3).copied().unwrap_or(0), a.get(4).copied().unwrap_or(0));
    if r as usize == n && g == 0 && b == 0 { return ["#000000", "#0000ff", "#ff0000", "#ff00ff", "#00ff00", "#00ffff", "#ffff00"][n % 8].to_string(); }   // 値が番号のまま
    format!("#{r:02x}{g:02x}{b:02x}")
}
/// 線種を stroke-dasharray に。番号は花子の図面 (.jhd) と同じ 0 実線・1 破線・2 点線・3 一点鎖線・4 二点鎖線 (推測)
fn dash(a: &[u8]) -> String {
    let seq: Vec<usize> = match u16_at(a, 0) {
        1 => vec![72, 36], 2 => vec![20, 20], 3 => vec![120, 28, 20, 28], 4 => vec![120, 24, 20, 24, 20, 24],
        0xFFFF => {
            let n = u16_at(a, 4).min(((a.len().max(6) - 6) / 2) * 16).min(64);
            let mut v: Vec<(bool, usize)> = Vec::new();
            for i in 0..n {
                // 残りが 16 ビットに満たない語は、下のバイトに詰まっている
                let (word, left) = (u16_at(a, 6 + i / 16 * 2), n - i / 16 * 16);
                let on = word >> (left.clamp(8, 16) - 1 - i % 16) & 1 != 0;
                match v.last_mut() { Some(l) if l.0 == on => l.1 += 12, _ => v.push((on, 12)) }
            }
            if v.len() < 2 { return String::new(); }
            if !v[0].0 { v.rotate_left(1); }
            if !v.len().is_multiple_of(2) { v.push((false, 0)); }
            v.iter().map(|x| x.1).collect()
        }
        _ => return String::new()
    };
    format!(" stroke-dasharray=\"{}\"", seq.iter().map(|x| x.to_string()).collect::<Vec<_>>().join(" "))
}

/// 控えの命令の並びを SVG にする
fn draw(b: &[u8], room: usize) -> Figure {
    let (w, h) = (u16_at(b, 2), u16_at(b, 4));
    let mut o = format!("<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"{0}\" height=\"{1}\" viewBox=\"0 0 {w} {h}\" fill=\"none\" stroke-linejoin=\"round\" font-family=\"'ＭＳ 明朝','MS Mincho','Hiragino Mincho ProN','Noto Serif CJK JP',serif\"><defs>\
<pattern id=\"a\" width=\"40\" height=\"40\" patternUnits=\"userSpaceOnUse\" patternTransform=\"rotate(45)\"><path d=\"M0 0V40\" stroke=\"#000\" stroke-width=\"8\"/></pattern>\
<pattern id=\"b\" width=\"40\" height=\"40\" patternUnits=\"userSpaceOnUse\" patternTransform=\"rotate(-45)\"><path d=\"M0 0V40\" stroke=\"#000\" stroke-width=\"8\"/></pattern></defs>", mm(w), mm(h));
    let mut words = String::new();
    let (mut ink, mut line, mut thick, mut how, mut tone, mut size, mut tate) = ("#000000".to_string(), String::new(), 8usize, 0usize, 16usize, 100usize, false);
    let mut i = 32;
    for _ in 0..u16_at(b, 20) {
        let n = u32_at(b, i).saturating_mul(2);
        if n < 8 || o.len() > room { break; }
        let Some(a) = i.checked_add(n).and_then(|e| b.get(i + 8..e)) else { break };
        let v = |k: usize| u16_at(a, k * 2) as i16 as i64;
        let count = a.len() / 2;
        let pen = || format!(" stroke=\"{ink}\" stroke-width=\"{}\" stroke-linecap=\"{}\"{line}/>", thick.clamp(4, 400), if line.is_empty() { "round" } else { "butt" });
        match u16_at(b, i + 4) {
            0x13 => ink = color(a),
            0x15 => how = u16_at(a, 0),
            0x16 => tone = u16_at(a, 0),
            0x17 => line = dash(a),
            0x19 => thick = u16_at(a, 0),
            0x37 => size = u16_at(a, 0),
            0x3C => tate = v(0) == 3,
            0x1D if count >= 4 => { let _ = write!(o, "<path d=\"M{} {}L{} {}\"{}", v(0), v(1), v(2), v(3), pen()); }
            0x1E if count >= 5 => { o.push_str("<path d=\""); outline(&mut o, &v, 1, (count - 1) / 2, false); let _ = write!(o, "\"{}", pen()); }
            0x1F if count >= 4 => {
                let (x, y, x1, y1) = (v(0).min(v(2)), v(1).min(v(3)), v(0).max(v(2)), v(1).max(v(3)));
                let _ = write!(o, "<path d=\"M{x} {y}H{x1}V{y1}H{x}Z\" fill=\"{}\"/>", paint(how, tone, &ink));
            }
            0x5E if count >= 2 => {
                let k = u16_at(a, 0).min(count - 1);
                let mut p = 1 + k;
                o.push_str("<path d=\"");
                for j in 1..=k { let m = u16_at(a, j * 2); if m < 2 || p + 2 * m > count { break; } outline(&mut o, &v, p, m, true); p += 2 * m; }
                let _ = write!(o, "\" fill=\"{}\" fill-rule=\"evenodd\"/>", paint(how, tone, &ink));
            }
            0x22 if count >= 6 => arc(&mut o, [v(0), v(1), v(2), v(3)], u16_at(a, 8), u16_at(a, 10), &pen()),
            0x71 if count >= 4 => { let _ = write!(o, "<circle cx=\"{}\" cy=\"{}\" r=\"{}\" fill=\"{ink}\"/>", v(0), v(1), v(3).clamp(4, 400)); }
            0x70 if count >= 5 => {
                let (mut x, mut y, mut t) = (String::new(), String::new(), String::new());
                for q in a[2..].as_chunks::<8>().0.iter().take(u16_at(a, 0)) {
                    let c = u32_at(q, 4);
                    let Some(ch) = sjis_decode(if c > 255 { vec![(c >> 8) as u8, c as u8] } else { vec![c as u8] }.as_slice()).chars().next() else { continue };
                    let ch = if ch < ' ' || ch == '\u{FFFD}' || (0xE000..0xF900).contains(&(ch as u32)) { '〓' } else { ch };   // 外字の形は文書に無い
                    let _ = write!(x, "{} ", u16_at(q, 0) as i16);
                    let _ = write!(y, "{} ", u16_at(q, 2) as i16);
                    match ch { '&' => t.push_str("&amp;"), '<' => t.push_str("&lt;"), '>' => t.push_str("&gt;"), ' ' => t.push('\u{A0}'), c => t.push(c) }
                    if words.len() < 4000 { words.push(ch); }
                }
                words.push(' ');
                let _ = write!(o, "<text x=\"{}\" y=\"{}\" font-size=\"{}\" fill=\"{ink}\" text-anchor=\"middle\" dominant-baseline=\"central\"{}>{t}</text>", x.trim_end(), y.trim_end(), size.clamp(1, 4000), if tate { " style=\"font-feature-settings:'vert'\"" } else { "" });
            }
            0x5C => image(&mut o, a, room),
            _ => {}   // クリップや文字の置き方など、絵に出ないもの
        }
        i += n;
    }
    o.push_str("</svg>");
    Figure { w, h, svg: o, text: words.split_whitespace().collect::<Vec<_>>().join(" ") }
}
fn mm(x: usize) -> String { js_to_fixed(x as f64 / 40.0, 2) + "mm" }   // 1/40 mm を SVG の長さに
/// 点の並び (from 語目から n 点) を path の d に足す
fn outline(o: &mut String, v: &dyn Fn(usize) -> i64, from: usize, n: usize, close: bool) {
    for k in 0..n { let _ = write!(o, "{}{} {}", if k == 0 { 'M' } else { 'L' }, v(from + 2 * k), v(from + 2 * k + 1)); }
    if close { o.push('Z'); }
}
/// 塗り。how の 0x20 は「地の色で消す」。tone は 16 べた、17 白、24・25 斜線、ほかの模様は形が分からないので灰色 (推測)
fn paint(how: usize, tone: usize, ink: &str) -> String {
    if how & 0x20 != 0 { return "#ffffff".to_string(); }
    match tone { 16 => ink.to_string(), 17 => "#ffffff".to_string(), 24 => "url(#a)".to_string(), 25 => "url(#b)".to_string(), _ => "#c8c8c8".to_string() }
}
/// 円・楕円・円弧 [中心 x, y, 半径 x, y]。角度は 1/64 度で、画面で時計回り
fn arc(o: &mut String, [x, y, rx, ry]: [i64; 4], from: usize, to: usize, pen: &str) {
    if rx <= 0 || ry <= 0 { return; }
    let sweep = (to as i64 - from as i64).rem_euclid(23040);
    if sweep == 0 { let _ = write!(o, "<ellipse cx=\"{x}\" cy=\"{y}\" rx=\"{rx}\" ry=\"{ry}\"{pen}"); return; }
    let at = |d: usize| { let r = (d as f64 / 64.0).to_radians(); format!("{} {}", js_to_fixed(x as f64 + rx as f64 * r.cos(), 1), js_to_fixed(y as f64 + ry as f64 * r.sin(), 1)) };
    let _ = write!(o, "<path d=\"M{}A{rx} {ry} 0 {} 1 {}\"{pen}", at(from), (sweep > 11520) as u8, at(to));
}
/// 画像 (24 ビット。上の行から並ぶ) を BMP にして埋め込む
fn image(o: &mut String, a: &[u8], room: usize) {
    let (w, h, row, bits) = (u16_at(a, 68), u16_at(a, 70), u16_at(a, 72), u16_at(a, 74));
    let (x, y, x1, y1) = (u16_at(a, 2), u16_at(a, 4), u16_at(a, 6), u16_at(a, 8));
    if bits != 24 || w == 0 || h == 0 || row < w * 3 || a.len() < 112 + row * h || x1 == 0 || y1 == 0 { return; }
    let line = (w * 3).div_ceil(4) * 4;
    if o.len() + line * h / 3 * 4 > room { return; }
    let mut bmp = Vec::with_capacity(54 + line * h);
    bmp.extend_from_slice(b"BM");
    for v in [54 + line * h, 0, 54, 40, w, h, 1 | 24 << 16, 0, line * h, 0, 0, 0, 0] { bmp.extend_from_slice(&(v as u32).to_le_bytes()); }
    for r in (0..h).rev() { bmp.extend_from_slice(&a[112 + r * row..112 + r * row + w * 3]); bmp.resize(bmp.len() + line - w * 3, 0); }
    let mut b64 = Vec::new();
    crate::jtd::encode_into(&mut b64, &bmp, &[]);
    let _ = write!(o, "<image x=\"{x}\" y=\"{y}\" width=\"{x1}\" height=\"{y1}\" preserveAspectRatio=\"none\" href=\"data:image/bmp;base64,{}\"/>", std::str::from_utf8(&b64).unwrap_or(""));
}
