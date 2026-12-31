// 【追加 0.11254】グラフを SVG の文字列にする所 (src/office-core/odf/chart.ts の chartSvg・niceScale・fmtNum・labelText)。
// 0.11253 までの TypeScript は tests/unit/ref/odf-chart-11254-ts.ts に凍結し、wasm-kernels-11254 が文字列まで同じかを比べる。
// 入力は TypeScript が OdfChart を数の並び (nums) と文字の並び (strs、UTF-8 を NUL でつなぐ) に写したもの。並びは office-core/odf/chart.ts の packChart と同じ。
// 数の扱いは JS と同じ: Math.round は半分を大きい方へ、Math.max・Math.min は NaN を通す、空の Math.max(...[]) は -Infinity、
// 文字の長さは UTF-16 の数、toLocaleString('en-US')・('ja-JP') は 3 桁ごとの , 。
use crate::base::jsutil::{ja_int, js_num_str};
use crate::office::common::numfmt::to_precision;
use crate::set_result;

const PALETTE: [&str; 12] = ["#004586", "#FF420E", "#FFD320", "#579D1C", "#7E0021", "#83CAFF", "#314004", "#AECF00", "#4B1F6F", "#FF950E", "#C5000B", "#0084D1"];
const FONT: &str = "font-family=\"Meiryo, 'Yu Gothic', 'MS PGothic', sans-serif\"";
const CHART_DRAW_POINTS: f64 = 20000.0;

#[inline]
fn jmax(a: f64, b: f64) -> f64 { if a.is_nan() || b.is_nan() { f64::NAN } else if a >= b { a } else { b } }   // JS の Math.max (NaN は NaN)
#[inline]
fn jmin(a: f64, b: f64) -> f64 { if a.is_nan() || b.is_nan() { f64::NAN } else if a <= b { a } else { b } }   // JS の Math.min (NaN は NaN)
fn jround(x: f64) -> f64 { if !x.is_finite() { return x; } let r = x.floor(); if x - r >= 0.5 { r + 1.0 } else { r } }   // JS の Math.round
fn f(n: f64) -> String { js_num_str(jround(n * 100.0) / 100.0) }   // 数を小数第 2 位で丸めて JS と同じ文字にする
fn u16len(s: &str) -> f64 { s.encode_utf16().count() as f64 }   // UTF-16 での文字の長さ
fn esc(s: &str) -> String { s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;") }   // SVG に書く文字の & < > " を逃がす
/// Math.max(...a) (空は -Infinity)
fn max_of(a: impl Iterator<Item = f64>) -> f64 { let mut m = f64::NEG_INFINITY; for v in a { m = jmax(m, v); } m }
fn group3(s: &str) -> String {   // 3 桁ごとに , で区切る
    let mut out = String::new();
    for (i, c) in s.chars().enumerate() { if i > 0 && (s.len() - i).is_multiple_of(3) { out.push(','); } out.push(c); }
    out
}

fn fmt_num(v: f64, pct: bool) -> String {   // 数を表示の文字にする (pct なら % つき)
    let r: f64 = to_precision(v, 12).parse().unwrap_or(f64::NAN);
    let s = if r.abs() >= 1000.0 {
        if r.is_infinite() { (if r < 0.0 { "-∞" } else { "∞" }).to_string() }
        else if r.abs() >= 1e21 { js_num_str(r) }
        else {
            // ICU は最短の 10 進の桁 (String(数) と同じ) を小数 2 桁に、半分は大きい方へ (halfExpand) 丸める。toFixed の「正確な 2 進の値で丸める」とは違う
            let t = js_num_str(r.abs());
            let (i, fr) = t.split_once('.').unwrap_or((&t, ""));
            let mut digits: Vec<u8> = i.bytes().chain(fr.bytes().take(2)).collect();
            let ilen = i.len();
            let frd: Vec<u8> = fr.bytes().collect();
            if frd.len() > 2 && frd[2] >= b'5' {
                let mut k = digits.len();
                loop {
                    if k == 0 { digits.insert(0, b'1'); break; }
                    k -= 1;
                    if digits[k] == b'9' { digits[k] = b'0'; } else { digits[k] += 1; break; }
                }
            }
            let ilen = if digits.len() > ilen + frd.len().min(2) { ilen + 1 } else { ilen };
            let ip = String::from_utf8(digits[..ilen].to_vec()).unwrap();
            let fp = String::from_utf8(digits[ilen..].to_vec()).unwrap();
            let fp = fp.trim_end_matches('0');
            format!("{}{}{}{}", if r < 0.0 { "-" } else { "" }, group3(&ip), if fp.is_empty() { "" } else { "." }, fp)
        }
    } else { js_num_str(r) };
    if pct { s + "%" } else { s }
}

struct Scale { lo: f64, hi: f64, ticks: Vec<f64> }
fn nice_scale(mut min: f64, mut max: f64) -> Scale {   // 最小〜最大を、切りのよい目盛り (約 5 本) にする
    let ticks = 5.0;
    if !min.is_finite() || !max.is_finite() { min = 0.0; max = 1.0; }
    if min == max { if min == 0.0 { max = 1.0; } else if min > 0.0 { min = 0.0; } else { max = 0.0; } }
    let span = max - min;
    let raw = span / jmax(1.0, ticks);
    let p = 10f64.powf(raw.log10().floor());
    let mut step = 10.0 * p;
    for m in [1.0, 2.0, 5.0, 10.0] { if m * p >= raw { step = m * p; break; } }
    let lo = (min / step).floor() * step;
    let hi = (max / step).ceil() * step;
    let mut out = Vec::new();
    let mut v = lo;
    while v <= hi + step / 2.0 && out.len() < 50 { out.push(jround(v / step) * step); v += step; }
    Scale { lo, hi, ticks: out }
}

/// 点が四角 [左, 右, 上, 下] の中か (丸めの分の余裕を持たせる)
fn in_box(p: (f64, f64), b: [f64; 4]) -> bool { p.0 >= b[0] - 0.01 && p.0 <= b[1] + 0.01 && p.1 >= b[2] - 0.01 && p.1 <= b[3] + 0.01 }

/// 折れ線を四角で切る。中に残る部分を、2 点以上の折れ線の並びで返す
fn clip_run(pts: &[(f64, f64)], b: [f64; 4]) -> Vec<Vec<(f64, f64)>> {
    let mut out: Vec<Vec<(f64, f64)>> = Vec::new();
    let mut open = false;   // 前の線分の終わりが中にあり、続けて足せる
    for w in pts.windows(2) {
        let (p, q) = (w[0], w[1]);
        let (mut t0, mut t1) = (0.0f64, 1.0f64);
        let mut seen = [p.0, p.1, q.0, q.1].iter().all(|v| v.is_finite());
        if seen && !(in_box(p, b) && in_box(q, b)) {
            let (dx, dy) = (q.0 - p.0, q.1 - p.1);
            for (d, room) in [(-dx, p.0 - b[0]), (dx, b[1] - p.0), (-dy, p.1 - b[2]), (dy, b[3] - p.1)] {
                if d == 0.0 { if room < -0.01 { seen = false; } }
                else if d < 0.0 { t0 = t0.max(room / d); }
                else { t1 = t1.min(room / d); }
            }
            if t0 >= t1 { seen = false; }
        }
        if !seen { open = false; continue; }
        let at = |t: f64| if t == 0.0 { p } else if t == 1.0 { q } else { (p.0 + (q.0 - p.0) * t, p.1 + (q.1 - p.1) * t) };
        if open && t0 == 0.0 && let Some(last) = out.last_mut() { last.push(at(t1)); }
        else { out.push(vec![at(t0), at(t1)]); }
        open = t1 == 1.0;
    }
    out
}

/// 【追加 0.14551】線の指定 3 = 点線、5 = 一点鎖線 (ほかは実線)
fn dash_of(line: u8) -> &'static str { match line { 3 => " stroke-dasharray=\"2 3\"", 5 => " stroke-dasharray=\"8 3 2 3\"", _ => "" } }
struct Ser { vals: Vec<f64>, xs: Option<Vec<f64>>, marks: u8, line: u8, stack: u8, axis2: bool, labels: i32, name: String, color: String, kind: String, sizes: Vec<f64> }   // 系列 1 つ (値・横の値・印と線と積み上げの指定・第 2 軸か・値の札・名前・色・種類)
impl Ser {
    fn v(&self, i: usize) -> Option<f64> { match self.vals.get(i) { Some(x) if !x.is_nan() => Some(*x), _ => None } }   // i 番目の値 (無い・NaN は None)
}

struct Svg { parts: String }   // SVG の文字を溜める所
impl Svg {
    fn text(&mut self, x: f64, y: f64, s: &str, size: i32, anchor: &str, extra: &str) {   // 文字の要素を足す
        self.parts.push_str(&format!("<text x=\"{}\" y=\"{}\" font-size=\"{}\" text-anchor=\"{}\" {}>{}</text>", f(x), f(y), size, anchor, extra, esc(s)));
    }
}

fn scatter_kind(k: &str) -> bool { k == "scatter" || k == "bubble" }   // 散布図かバブルの種類か

fn label_text(lb: i32, v: Option<f64>, pct: Option<f64>, cat: &str, ser: &str) -> String {   // ラベルの指定 lb に従って値・割合・分類・系列を並べた文字にする
    let mut out: Vec<String> = Vec::new();
    if lb & 8 != 0 && !ser.is_empty() { out.push(ser.to_string()); }
    if lb & 4 != 0 && !cat.is_empty() { out.push(cat.to_string()); }
    if lb & 1 != 0 && let Some(v) = v { out.push(fmt_num(v, false)); }
    if lb & 2 != 0 && let Some(p) = pct && p.is_finite() { out.push(format!("{}%", js_num_str(jround(p)))); }
    out.join(", ")
}

/// レーダー (19.15.1): 12 時から反時計回りに項目を並べ、値を半径にする。filled なら囲んだ中を塗る
#[allow(clippy::too_many_arguments)]
fn radar(s: &mut Svg, sers: &[Ser], cats: &[String], area: [f64; 4], filled: bool, stacked: bool, symbols: bool, color_of: &dyn Fn(usize, &Ser) -> String) {
    let [left, right, top, bottom] = area;
    let n = sers.iter().fold(cats.len(), |a, x| a.max(x.vals.len()));
    if n == 0 { return; }
    let mut acc = vec![0.0f64; n];
    let rings: Vec<Vec<Option<f64>>> = sers.iter().map(|x| (0..n).map(|i| x.v(i).map(|v| if stacked { acc[i] += v; acc[i] } else { v })).collect()).collect();
    let (mut lo, mut hi) = (0.0f64, f64::NEG_INFINITY);
    for r in &rings { for v in r.iter().flatten() { lo = jmin(lo, *v); hi = jmax(hi, *v); } }
    let sc = nice_scale(lo, hi);
    let (cx, cy) = ((left + right) / 2.0, (top + bottom) / 2.0);
    let label_w = jmin((right - left) * 0.2, max_of(cats.iter().map(|x| u16len(x))) * 11.0);
    let r = jmax(10.0, jmin((right - left) / 2.0 - jmax(0.0, label_w), (bottom - top) / 2.0 - 16.0));
    let at = |i: usize, rr: f64| -> (f64, f64) { let a = -std::f64::consts::FRAC_PI_2 - std::f64::consts::TAU * i as f64 / n as f64; (cx + rr * a.cos(), cy + rr * a.sin()) };
    let rad = |v: f64| -> f64 { if sc.hi > sc.lo { jmax(0.0, jmin(1.0, (v - sc.lo) / (sc.hi - sc.lo))) * r } else { 0.0 } };
    let poly = |pts: &[(f64, f64)]| -> String { pts.iter().map(|p| format!("{},{}", f(p.0), f(p.1))).collect::<Vec<_>>().join(" ") };
    let grid = |s: &mut Svg, pts: &[(f64, f64)]| s.parts.push_str(&format!("<polygon points=\"{}\" fill=\"none\" stroke=\"#b3b3b3\" stroke-width=\"0.6\"/>", poly(pts)));
    for &t in &sc.ticks { let pts: Vec<(f64, f64)> = (0..n).map(|i| at(i, rad(t))).collect(); grid(s, &pts); }
    for i in 0..n {
        let p = at(i, r);
        s.parts.push_str(&format!("<line x1=\"{}\" y1=\"{}\" x2=\"{}\" y2=\"{}\" stroke=\"#b3b3b3\" stroke-width=\"0.6\"/>", f(cx), f(cy), f(p.0), f(p.1)));
    }
    for (k, (x, ring)) in sers.iter().zip(&rings).enumerate() {
        let col = color_of(k, x);
        let pts: Vec<(f64, f64)> = ring.iter().enumerate().filter_map(|(i, v)| v.map(|v| at(i, rad(v)))).collect();
        if pts.is_empty() { continue; }
        let fill = if filled { format!("fill=\"{col}\" fill-opacity=\"0.7\"") } else { "fill=\"none\"".to_string() };
        s.parts.push_str(&format!("<polygon points=\"{}\" {} stroke=\"{}\" stroke-width=\"2\"/>", poly(&pts), fill, col));
        if !filled && symbols && x.marks != 2 { for p in &pts { s.parts.push_str(&format!("<rect x=\"{}\" y=\"{}\" width=\"6\" height=\"6\" fill=\"{}\"/>", f(p.0 - 3.0), f(p.1 - 3.0), col)); } }
    }
    for &t in &sc.ticks { s.text(cx + 4.0, cy - rad(t) + 3.5, &fmt_num(t, false), 10, "start", ""); }
    for (i, name) in cats.iter().enumerate().take(n) {
        let p = at(i, r + 10.0);
        let anchor = if (p.0 - cx).abs() < 1.0 { "middle" } else if p.0 > cx { "start" } else { "end" };
        s.text(p.0, p.1 + 4.0, name, 10, anchor, "");
    }
}

/// nums・strs はファイル先頭の説明どおり。結果の SVG (UTF-8) は RESULT に置く
#[unsafe(no_mangle)]
pub unsafe extern "C" fn chart_svg(nums: *const f64, nn: usize, strs: *const u8, ns: usize) { unsafe {
    let nums: &[f64] = if nn == 0 { &[] } else { std::slice::from_raw_parts(nums, nn) };
    let strs: &[u8] = if ns == 0 { &[] } else { std::slice::from_raw_parts(strs, ns) };
    let svg = build(nums, strs);
    set_result(svg.into_bytes());
}}

fn build(g: &[f64], sb: &[u8]) -> String {   // 数の並び g と文字 sb からグラフの SVG を組み立てる
    let all = String::from_utf8_lossy(sb).into_owned();
    let mut st = all.split('\0').map(|s| s.to_string());
    let mut next = || st.next().unwrap_or_default();
    // 数の見出し
    let (w0, h0, cw, ch) = (g[0], g[1], g[2], g[3]);
    let truthy = |x: f64| x != 0.0 && !x.is_nan();
    let horizontal = g[4] != 0.0; let stacked = g[5] != 0.0; let percent = g[6] != 0.0; let lines = g[7] != 0.0; let symbols = g[8] != 0.0;
    let series_all = g[9]; let y_min = g[10]; let y_max = g[11]; let legend = g[12] as i32; let blanks = g[13] as i32;
    let ncat = g[14] as usize; let nser = g[15] as usize; let npc = g[16] as i64;
    // 文字
    let ckind = next(); let title = next(); let subtitle = next(); let x_title = next(); let y_title = next(); let y2_title = next();
    let cats: Vec<String> = (0..ncat).map(|_| next()).collect();
    let mut sers: Vec<Ser> = Vec::new();
    let mut at = 17;
    for _ in 0..nser {
        let (nv, has_xs, nx) = (g[at] as usize, g[at + 1] != 0.0, g[at + 2] as usize);
        let (marks, line, stack, axis2, labels) = (g[at + 3] as u8, g[at + 4] as u8, g[at + 5] as u8, g[at + 6] != 0.0, g[at + 7] as i32);
        at += 8;
        let vals = g[at..at + nv].to_vec(); at += nv;
        let xs = if has_xs { let v = g[at..at + nx].to_vec(); at += nx; Some(v) } else { None };
        let (name, color, mut kind) = (next(), next(), next());
        if kind.is_empty() { kind = ckind.clone(); }
        sers.push(Ser { vals, xs, marks, line, stack, axis2, labels, name, color, kind, sizes: Vec::new() });
    }
    let tail = at;
    // 【追加 0.13811】軸の反転の印 (数の並びの末尾の 5 番目): 1 値の軸・2 散布図の横軸・4 項目の軸
    // 【追加 0.13831】8 第 2 軸の反転・16 項目 (横) の軸の文字を値の最大の側に・32 値の軸の文字を項目の最大の側に・64 項目の軸が値の最大で交わる・128 最小で交わる
    // 【追加 0.13841】256 項目 (横) の軸・512 値の軸が、相手の軸の最大で交わる (軸の題の側)
    let flags = g.get(tail + 4).copied().filter(|v| v.is_finite()).unwrap_or(0.0) as u16;
    let (y_rev, x_rev, cat_rev) = (flags & 1 != 0, flags & 2 != 0, flags & 4 != 0);
    let (y2_rev, x_far, y_far) = (flags & 8 != 0, flags & 16 != 0, flags & 32 != 0);
    let (x_end, y_end) = (flags & 256 != 0, flags & 512 != 0);
    let pcs: Vec<String> = (0..npc.max(0)).map(|_| next()).collect();
    // 株価・バブルだけの指定 (反転の印の後ろ): 箱の有無、上がった日・下がった日の色、系列ごとのバブルの大きさ
    let (mut candle, mut up, mut down) = (false, String::new(), String::new());
    // 【追加 0.14581】ODF の円・ドーナツの並べ方 (バブルの大きさの後ろ): 始まりの角度 (3 時から反時計回りの度)、時計回りの印、ドーナツの最初の系列を外側にする印。無ければ 12 時から時計回り
    let mut pie_turn: Option<(f64, bool, bool)> = None;
    if let Some(&c) = g.get(tail + 5) {
        candle = c != 0.0;
        up = next(); down = next();
        let mut at = tail + 6;
        for x in &mut sers {
            let k = g.get(at).copied().unwrap_or(0.0) as usize;
            x.sizes = g.get(at + 1..at + 1 + k).map(|v| v.to_vec()).unwrap_or_default();
            at += 1 + k;
        }
        if let Some(&[angle, cw, outer]) = g.get(at..at + 3) { pie_turn = Some((angle, cw != 0.0, outer != 0.0)); }
    }

    let mut w = jmax(80.0, if truthy(w0) { w0 } else if truthy(cw) { cw } else { 480.0 });
    let mut h = jmax(60.0, if truthy(h0) { h0 } else if truthy(ch) { ch } else { 320.0 });
    if w.is_nan() { w = f64::NAN; } if h.is_nan() { h = f64::NAN; }
    let mut s = Svg { parts: String::new() };
    let (mut top, mut bottom, mut left, mut right) = (8.0, h - 8.0, 8.0, w - 8.0);
    if !title.is_empty() { s.text(w / 2.0, top + 16.0, &title, 15, "middle", "font-weight=\"bold\""); top += 24.0; }
    if !subtitle.is_empty() { s.text(w / 2.0, top + 12.0, &subtitle, 11, "middle", ""); top += 18.0; }
    let color_of = |i: usize, x: &Ser| -> String { if x.color.is_empty() { PALETTE[i % 12].to_string() } else { x.color.clone() } };
    let longest = sers.iter().fold(0.0f64, |a, x| jmax(a, x.vals.len() as f64));
    let step = jmax(1.0, (longest * sers.len() as f64 / CHART_DRAW_POINTS).ceil());
    let stepu = if step.is_finite() { step as usize } else { 1 };
    let mut notes: Vec<String> = Vec::new();
    if truthy(series_all) { notes.push(format!("系列が多いため、{} 個のうち先頭の {} 個だけを描いています", ja_int(series_all as u64), ja_int(sers.len() as u64))); }
    let pie = ckind == "circle" || ckind == "ring";
    if step > 1.0 && !pie { notes.push(format!("点が多いため、{} 個に 1 個だけを描いています", js_num_str(step))); }
    if !notes.is_empty() { bottom -= 14.0; s.text(left, h - 6.0, &notes.join("。"), 10, "start", "fill=\"#666\""); }
    // 凡例
    let mut items: Vec<(String, String)> = if pie {
        cats.iter().enumerate().map(|(i, name)| {
            let pc = if i < pcs.len() && !pcs[i].is_empty() && !sers.is_empty() { pcs[i].clone() } else { PALETTE[i % 12].to_string() };
            (name.clone(), pc)
        }).collect()
    } else { sers.iter().enumerate().map(|(i, x)| (x.name.clone(), color_of(i, x))).collect() };
    // 【追加 0.13811】凡例の順を Excel に合わせる: 横棒 (並べる。項目を反転していない) と、縦に並ぶ積み上げは下の系列から上へ
    if !pie && !scatter_kind(&ckind) && ((horizontal && !stacked && !cat_rev && sers.iter().all(|x| x.kind == "bar")) || (!horizontal && stacked && (legend == 3 || legend == 4))) { items.reverse(); }
    if legend != 0 && !items.is_empty() {
        let lw = jmin(w * 0.35, 24.0 + max_of(items.iter().map(|it| u16len(&it.0))) * 11.0);
        if legend == 1 || legend == 2 {
            let y = if legend == 1 { bottom - 6.0 } else { top + 10.0 };
            let total_w: f64 = items.iter().fold(0.0, |a, it| a + 22.0 + u16len(&it.0) * 11.0 + 10.0);
            let mut x = jmax(left, (w - total_w) / 2.0);
            for it in &items {
                s.parts.push_str(&format!("<rect x=\"{}\" y=\"{}\" width=\"10\" height=\"10\" fill=\"{}\"/>", f(x), f(y - 9.0), it.1));
                s.text(x + 14.0, y, &it.0, 11, "start", "");
                x += 22.0 + u16len(&it.0) * 11.0 + 10.0;
            }
            if legend == 1 { bottom -= 22.0; } else { top += 22.0; }
        } else {
            let x0 = if legend == 3 { left } else { right - lw };
            let mut y = (top + bottom) / 2.0 - items.len() as f64 * 9.0;
            for it in &items {
                s.parts.push_str(&format!("<rect x=\"{}\" y=\"{}\" width=\"10\" height=\"10\" fill=\"{}\"/>", f(x0), f(y - 9.0), it.1));
                s.text(x0 + 14.0, y, &it.0, 11, "start", "");
                y += 18.0;
            }
            if legend == 3 { left += lw + 8.0; } else { right -= lw + 8.0; }
        }
    }
    let wrap = |parts: &str| -> String {
        format!("<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"{}\" height=\"{}\" viewBox=\"0 0 {} {}\" {} fill=\"#000\"><rect width=\"100%\" height=\"100%\" fill=\"#ffffff\"/>{}</svg>", f(w), f(h), f(w), f(h), FONT, parts)
    };
    if pie {
        let (cx, cy) = ((left + right) / 2.0, (top + bottom) / 2.0);
        let r = jmax(10.0, jmin(right - left, bottom - top) / 2.0 - 4.0);
        let r0 = if ckind == "ring" { r * 0.5 } else { 0.0 };
        let (first, ccw) = match pie_turn { Some((deg, cw, _)) => (-deg.to_radians(), !cw), None => (-std::f64::consts::PI / 2.0, false) };
        let pi2 = std::f64::consts::PI * 2.0;
        // 【追加 0.14581】ODF のドーナツは系列ごとに 1 つの輪 (19.15.1 chart:ring。既定は最初の系列が内側)。ほかは最初の系列だけを描く
        let rings = if ckind == "ring" && pie_turn.is_some() { sers.len().max(1) } else { 1 };
        let outer_first = pie_turn.is_some_and(|p| p.2);
        let band = (r - r0) / rings as f64;
        // 外の輪から順に (外側の半径, 内側の半径, 系列)
        let layers: Vec<(f64, f64, Option<&Ser>)> = (0..rings).map(|p| {
            let ro = r - p as f64 * band;
            let ri = if rings == 1 { r0 } else { ro - band };
            (ro, ri, sers.get(if rings == 1 || outer_first { p } else { rings - 1 - p }))
        }).collect();
        let values = |x: Option<&Ser>| -> (Vec<f64>, f64) {
            let v: Vec<f64> = x.map_or_else(Vec::new, |x| x.vals.iter().map(|&v| if v.is_nan() { 0.0 } else { jmax(0.0, v) }).collect());
            let sum = v.iter().fold(0.0, |a, b| a + b);
            (v, if sum == 0.0 || sum.is_nan() { 1.0 } else { sum })
        };
        for &(ro, ri, ser) in &layers {
            let (vals, sum) = values(ser);
            let mut a = first;
            for (i, &v) in vals.iter().enumerate() {
                let mut da = v / sum * pi2;
                if da <= 0.0 || da.is_nan() { continue; }
                if ccw { a -= da; }
                let color = if i < items.len() { items[i].1.clone() } else { PALETTE[i % 12].to_string() };
                if da >= pi2 - 1e-9 {
                    if rings == 1 {
                        s.parts.push_str(&format!("<circle cx=\"{}\" cy=\"{}\" r=\"{}\" fill=\"{}\" stroke=\"#fff\"/>", f(cx), f(cy), f(ro), color));
                        if !ccw { a += da; }
                        continue;
                    }
                    da = pi2 - 1e-3;   // 輪が全部 1 色のとき (中の輪を隠さないように弧で描く)
                }
                let p = |ang: f64, rr: f64| format!("{} {}", f(cx + rr * ang.cos()), f(cy + rr * ang.sin()));
                let large = if da > std::f64::consts::PI { 1 } else { 0 };
                let d = if ri != 0.0 {
                    format!("M{} A{} {} 0 {} 1 {} L{} A{} {} 0 {} 0 {} Z", p(a, ro), f(ro), f(ro), large, p(a + da, ro), p(a + da, ri), f(ri), f(ri), large, p(a, ri))
                } else {
                    format!("M{} {} L{} A{} {} 0 {} 1 {} Z", f(cx), f(cy), p(a, ro), f(ro), f(ro), large, p(a + da, ro))
                };
                s.parts.push_str(&format!("<path d=\"{d}\" fill=\"{color}\" stroke=\"#fff\" stroke-width=\"1\"/>"));
                if !ccw { a += da; }
            }
        }
        for &(ro, ri, ser) in &layers {
            let Some(s0) = ser.filter(|x| x.labels >= 0) else { continue };
            let (vals, sum) = values(ser);
            let mut a2 = first;
            for (i, &v) in vals.iter().enumerate() {
                let da = v / sum * pi2;
                let cat = cats.get(i).map_or("", |x| x.as_str());
                let t = label_text(s0.labels, Some(v), Some(v / sum * 100.0), cat, &s0.name);
                if ccw && da > 0.0 { a2 -= da; }
                let m = a2 + da / 2.0;
                let rr = if ri != 0.0 { (ro + ri) / 2.0 } else { ro * 0.7 };
                if !t.is_empty() && da > 0.0 {
                    s.text(cx + rr * m.cos(), cy + rr * m.sin() + 4.0, &t, 10, "middle", "fill=\"#000\" stroke=\"#fff\" stroke-width=\"2.5\" paint-order=\"stroke\"");
                }
                if !ccw { a2 += da; }
            }
        }
        return wrap(&s.parts);
    }
    if ckind == "radar" || ckind == "filled-radar" {
        radar(&mut s, &sers, &cats, [left, right, top, bottom], ckind == "filled-radar", stacked, symbols, &color_of);
        return wrap(&s.parts);
    }
    // 軸のある形
    let scatter = ckind == "scatter" || ckind == "bubble";
    let n_f = if scatter { 0.0 } else { sers.iter().fold(cats.len() as f64, |a, x| jmax(a, x.vals.len() as f64)) };
    let n = n_f as usize;
    let (mut vmin, mut vmax) = (f64::INFINITY, f64::NEG_INFINITY);
    let stk = |x: &Ser| stacked && x.stack != 2;
    let is_bar = |x: &Ser| x.kind == "bar";
    let val0 = |x: &Ser, i: usize| -> f64 { x.v(i).unwrap_or(0.0) };
    let stack_tot = |i: usize, bar: bool| -> f64 { sers.iter().fold(0.0, |a, t| a + if stk(t) && is_bar(t) == bar { val0(t, i).abs() } else { 0.0 }) };
    if stacked && !scatter {
        for bar in [true, false] {
            for i in 0..n {
                let (mut pos, mut neg, mut tot, mut any) = (0.0, 0.0, 0.0, false);
                for x in &sers {
                    if !stk(x) || is_bar(x) != bar { continue; }
                    any = true;
                    let v = val0(x, i);
                    if v >= 0.0 { pos += v; } else { neg += v; }
                    tot += v.abs();
                }
                if !any { continue; }
                if percent {
                    vmin = jmin(vmin, if tot != 0.0 { neg / tot * 100.0 } else { 0.0 });
                    vmax = jmax(vmax, if tot != 0.0 { pos / tot * 100.0 } else { 0.0 });
                } else { vmin = jmin(vmin, neg); vmax = jmax(vmax, pos); }
            }
        }
        for x in &sers { if !stk(x) { for i in 0..x.vals.len() { if let Some(v) = x.v(i) { vmin = jmin(vmin, v); vmax = jmax(vmax, v); } } } }
    } else {
        for x in &sers { if !x.axis2 { for i in 0..x.vals.len() { if let Some(v) = x.v(i) { vmin = jmin(vmin, v); vmax = jmax(vmax, v); } } } }
    }
    if ckind == "bar" || ckind == "area" || stacked { vmin = jmin(vmin, 0.0); vmax = jmax(vmax, 0.0); }
    if blanks == 2 { vmin = jmin(vmin, 0.0); vmax = jmax(vmax, 0.0); }
    let sec: Vec<&Ser> = if !scatter { sers.iter().filter(|x| x.axis2).collect() } else { vec![] };
    let mut y2: Option<Scale> = None;
    if !sec.is_empty() {
        let (mut a, mut b) = (f64::INFINITY, f64::NEG_INFINITY);
        for x in &sec { for i in 0..x.vals.len() { if let Some(v) = x.v(i) { a = jmin(a, v); b = jmax(b, v); } } }
        if sec.iter().any(|x| { x.kind == "bar" || x.kind == "area" }) || blanks == 2 { a = jmin(a, 0.0); b = jmax(b, 0.0); }
        // 【追加 0.13321】第 2 軸の最小・最大の指定 (数の並びの末尾の 2 つ)
        let fix = |i: usize| g.get(tail + i).copied().filter(|v| v.is_finite());
        let (lo, hi) = (fix(0).unwrap_or(a), fix(1).unwrap_or(b));
        let mut s = nice_scale(lo, hi);
        if hi > lo && (fix(0).is_some() || fix(1).is_some()) {
            if fix(0).is_some() { s.lo = lo; }
            if fix(1).is_some() { s.hi = hi; }
            let (l, h) = (s.lo, s.hi); s.ticks.retain(|&t| t >= l - 1e-9 && t <= h + 1e-9);
        }
        y2 = Some(s);
    }
    if !vmin.is_finite() && let Some(y) = &y2 { vmin = y.lo; vmax = y.hi; }
    let bubble_max = max_of(sers.iter().flat_map(|x| x.sizes.iter().copied()).filter(|v| v.is_finite()));
    let bubbles = scatter && bubble_max > 0.0;
    // 泡が枠の端で切れないように、値の幅の 2 割を両側に足す (0 より上の値は 0 を超えて下げない)
    let widen = |a: f64, b: f64| -> (f64, f64) { let m = if b > a { (b - a) * 0.2 } else { 1.0 }; (if a >= 0.0 { jmax(0.0, a - m) } else { a - m }, b + m) };
    if bubbles && vmin.is_finite() { (vmin, vmax) = widen(vmin, vmax); }
    let fix_lo = if y_min.is_finite() { Some(y_min) } else { None };
    let fix_hi = if y_max.is_finite() { Some(y_max) } else { None };
    let mut ys = nice_scale(fix_lo.unwrap_or(vmin), fix_hi.unwrap_or(vmax));
    if let (Some(lo), Some(hi)) = (fix_lo, fix_hi) {
        if hi > lo { ys.lo = lo; ys.hi = hi; }
        else if lo < ys.hi { ys.lo = lo; }
        else if hi > ys.lo { ys.hi = hi; }
    } else if let Some(lo) = fix_lo { if lo < ys.hi { ys.lo = lo; } }
    else if let Some(hi) = fix_hi && hi > ys.lo { ys.hi = hi; }
    { let (lo, hi) = (ys.lo, ys.hi); ys.ticks.retain(|&t| t >= lo - 1e-9 && t <= hi + 1e-9); }
    // 【追加 0.13831】項目の軸が値の端で交わる図は、端の値の棒が見えるように目盛りを 1 つ広げる (Excel も端に余りを取る)
    if ys.ticks.len() > 1 {
        let step = ys.ticks[1] - ys.ticks[0];
        if flags & 128 != 0 && fix_lo.is_none() && vmin < 0.0 && ys.lo >= vmin { ys.lo -= step; let lo = ys.lo; ys.ticks.insert(0, lo); }
        if flags & 64 != 0 && fix_hi.is_none() && vmax > 0.0 && ys.hi <= vmax { ys.hi += step; let hi = ys.hi; ys.ticks.push(hi); }
    }
    let mut xs = Scale { lo: 0.0, hi: 1.0, ticks: vec![0.0, 1.0] };
    if scatter {
        let (mut xmin, mut xmax) = (f64::INFINITY, f64::NEG_INFINITY);
        for x in &sers {
            let k = match &x.xs { Some(v) => v.len(), None => x.vals.len() };
            for i in 0..k {
                let xv = match &x.xs { Some(v) => v[i], None => (i + 1) as f64 };
                if !xv.is_nan() { xmin = jmin(xmin, xv); xmax = jmax(xmax, xv); }
            }
        }
        if bubbles && xmin.is_finite() { (xmin, xmax) = widen(xmin, xmax); }
        // 【追加 0.13721】横軸の最小・最大の指定 (数の並びの末尾の、第 2 軸の 2 つの後ろ)
        let fix = |i: usize| g.get(tail + i).copied().filter(|v| v.is_finite());
        let (lo, hi) = (fix(2), fix(3));
        xs = nice_scale(lo.unwrap_or(xmin), hi.unwrap_or(xmax));
        if let Some(l) = lo && l < hi.unwrap_or(xs.hi) { xs.lo = l; }
        if let Some(h) = hi && h > xs.lo { xs.hi = h; }
        let (l, h) = (xs.lo, xs.hi); xs.ticks.retain(|&t| t >= l - 1e-9 && t <= h + 1e-9);
    }
    let val_labels: Vec<String> = ys.ticks.iter().map(|&v| fmt_num(v, percent)).collect();
    let val_w = max_of(val_labels.iter().map(|x| u16len(x))) * 7.0 + 8.0;
    // 【追加 0.13811】軸を反転した図は、Excel と同じく相手の軸の文字の側が替わる: 横に並ぶ文字 (縦棒は項目名、横棒は値の目盛り) を上に、
    // 縦に並ぶ文字 (縦棒は値の目盛り、横棒は項目名) を右に書く。縦の図で第 2 軸があるときは右に移さない
    // 【追加 0.13831】目盛りの札の位置と軸の交わる位置が最大のときも側を替える。軸の題も同じ側に置く
    let top_x = if horizontal { cat_rev != y_far } else { y_rev != x_far };
    let right_v = if horizontal { y_rev != x_far } else { ((cat_rev || x_rev) != y_far) && y2.is_none() };
    // 【変更 0.13841】軸の題は札の位置ではなく軸の位置に合わせる (Excel と同じ)
    let title_top = if horizontal { cat_rev != y_end } else { y_rev != x_end };
    let title_right = if horizontal { y_rev != x_end } else { ((cat_rev || x_rev) != y_end) && y2.is_none() };
    let (side_title, across_title) = if horizontal { (&x_title, &y_title) } else { (&y_title, &x_title) };
    if !side_title.is_empty() {
        let x = if title_right { right - 8.0 } else { left + 8.0 };
        s.text(x, (top + bottom) / 2.0, side_title, 11, "middle", &format!("transform=\"rotate(-90 {} {})\"", f(x), f((top + bottom) / 2.0)));
        if title_right { right -= 18.0; } else { left += 18.0; }
    }
    let mut across_y = 0.0;
    if !across_title.is_empty() {
        if title_top { across_y = top + 12.0; top += 18.0; }
        else { bottom -= 18.0; across_y = bottom + 14.0; }
    }
    let cat_w = if horizontal { jmin(w * 0.3, jmax(0.0, max_of(cats.iter().map(|x| u16len(x)))) * 11.0 + 8.0) } else { 0.0 };
    let val2_labels: Vec<String> = match &y2 { Some(y) => y.ticks.iter().map(|&v| fmt_num(v, false)).collect(), None => vec![] };
    let val2_w = if y2.is_some() && !horizontal { max_of(val2_labels.iter().map(|x| u16len(x))) * 7.0 + 8.0 + if !y2_title.is_empty() { 18.0 } else { 0.0 } } else { 0.0 };
    if y2.is_some() && horizontal { top += 16.0; }
    let v_w = if horizontal { cat_w } else { val_w };
    // 【追加 0.13831】値の札がある図は、反転で軸の根元が下・右になるので、札が切れないように空ける
    let labelled = sers.iter().any(|x| x.labels >= 0);
    let pad_l = if horizontal && y_rev && labelled { 30.0 } else { 0.0 };
    let px0 = left + pad_l + if right_v { 4.0 } else { v_w };
    let px1 = right - 4.0 - val2_w - if right_v { v_w } else { 0.0 };
    let py0 = top + if top_x { 22.0 } else { 4.0 };
    let py1 = bottom - if top_x && !(horizontal && y2.is_some()) { if !horizontal && y_rev && labelled { 14.0 } else { 0.0 } } else { 18.0 };
    let under = if top_x { py0 - 6.0 } else { py1 + 13.0 };
    let (side_x, side_anchor) = if right_v { (px1 + 4.0, "start") } else { (px0 - 4.0, "end") };
    if !across_title.is_empty() { s.text((px0 + px1) / 2.0, across_y, across_title, 11, "middle", ""); }
    let ww = jmax(10.0, px1 - px0);
    let hh = jmax(10.0, py1 - py0);
    let (ylo, yhi) = (ys.lo, ys.hi);
    let vy = |v: f64| -> f64 { let d = (v - ylo) / (yhi - ylo); if horizontal { if y_rev { px0 + ww - d * ww } else { px0 + d * ww } } else if y_rev { py1 - hh + d * hh } else { py1 - d * hh } };
    for (i, &v) in ys.ticks.iter().enumerate() {
        let p = vy(v);
        if horizontal {
            s.parts.push_str(&format!("<line x1=\"{}\" y1=\"{}\" x2=\"{}\" y2=\"{}\" stroke=\"#b3b3b3\" stroke-width=\"0.6\"/>", f(p), f(py0), f(p), f(py1)));
            s.text(p, under, &val_labels[i], 10, "middle", "");
        } else {
            s.parts.push_str(&format!("<line x1=\"{}\" y1=\"{}\" x2=\"{}\" y2=\"{}\" stroke=\"#b3b3b3\" stroke-width=\"0.6\"/>", f(px0), f(p), f(px1), f(p)));
            s.text(side_x, p + 3.5, &val_labels[i], 10, side_anchor, "");
        }
    }
    s.parts.push_str(&format!("<rect x=\"{}\" y=\"{}\" width=\"{}\" height=\"{}\" fill=\"none\" stroke=\"#b3b3b3\" stroke-width=\"0.6\"/>", f(px0), f(py0), f(ww), f(hh)));
    let (y2lo, y2hi) = match &y2 { Some(y) => (y.lo, y.hi), None => (0.0, 0.0) };
    let has_y2 = y2.is_some();
    let vy2 = |v: f64| -> f64 { if !has_y2 { vy(v) } else if horizontal { if y2_rev { px0 + ww - (v - y2lo) / (y2hi - y2lo) * ww } else { px0 + (v - y2lo) / (y2hi - y2lo) * ww } } else if y2_rev { py1 - hh + (v - y2lo) / (y2hi - y2lo) * hh } else { py1 - (v - y2lo) / (y2hi - y2lo) * hh } };
    let vy_of = |x: &Ser, v: f64| -> f64 { if x.axis2 && has_y2 { vy2(v) } else { vy(v) } };
    // 【追加 0.13331】軸の最小・最大を指定すると値が軸の外になることがあるので、棒と面は枠の中に切り詰める
    // 【追加 0.13601】点と折れ線は描画域で切る (手で決めた最小・最大をはみ出す値がある)
    let area_box = [px0, px0 + ww, py1 - hh, py1];
    let inside = |p: f64| -> f64 { if horizontal { p.clamp(px0, px0 + ww) } else { p.clamp(py1 - hh, py1) } };
    if let Some(y) = &y2 {
        for (i, &v) in y.ticks.iter().enumerate() {
            let p = vy2(v);
            if horizontal { s.text(p, if top_x { py1 + 13.0 } else { py0 - 4.0 }, &val2_labels[i], 10, "middle", ""); } else { s.text(px1 + 4.0, p + 3.5, &val2_labels[i], 10, "start", ""); }
        }
        if !y2_title.is_empty() && !horizontal {
            let x = px1 + val2_w - 6.0;
            s.text(x, (py0 + py1) / 2.0, &y2_title, 11, "middle", &format!("transform=\"rotate(90 {} {})\"", f(x), f((py0 + py1) / 2.0)));
        }
    }
    if scatter {
        let sx = |x: f64| -> f64 { let d = (x - xs.lo) / (xs.hi - xs.lo) * ww; if x_rev { px0 + ww - d } else { px0 + d } };
        for &x in &xs.ticks {
            let p = sx(x);
            s.parts.push_str(&format!("<line x1=\"{}\" y1=\"{}\" x2=\"{}\" y2=\"{}\" stroke=\"#e0e0e0\" stroke-width=\"0.6\"/>", f(p), f(py0), f(p), f(py1)));
            s.text(p, under, &fmt_num(x, false), 10, "middle", "");
        }
        for (si, x) in sers.iter().enumerate() {
            let col = color_of(si, x);
            if bubbles {
                // 面積が大きさに比例する円 (いちばん大きい泡の直径は枠の短い辺の 4 分の 1)
                for i in (0..x.vals.len()).step_by(stepu) {
                    let xv = match &x.xs { Some(v) => v.get(i).copied().unwrap_or(f64::NAN), None => (i + 1) as f64 };
                    let size = x.sizes.get(i).copied().unwrap_or(f64::NAN);
                    let Some(v) = x.v(i) else { continue; };
                    if xv.is_nan() || size.is_nan() || size <= 0.0 || !in_box((sx(xv), vy(v)), area_box) { continue; }
                    s.parts.push_str(&format!("<circle cx=\"{}\" cy=\"{}\" r=\"{}\" fill=\"{}\"/>", f(sx(xv)), f(vy(v)), f(jmin(ww, hh) / 8.0 * (size / bubble_max).sqrt()), col));
                }
                continue;
            }
            let mut pts: Vec<(f64, f64)> = Vec::new();
            for i in 0..x.vals.len() {
                if i % stepu != 0 { continue; }
                let xv = match &x.xs { Some(v) => v.get(i).copied().unwrap_or(f64::NAN), None => (i + 1) as f64 };
                let Some(v) = x.v(i) else { continue; };
                if xv.is_nan() { continue; }
                let (bx, by) = (sx(xv), vy(v));
                pts.push((bx, by));
                if x.marks != 2 && in_box((bx, by), area_box) { s.parts.push_str(&format!("<rect x=\"{}\" y=\"{}\" width=\"6\" height=\"6\" fill=\"{}\"/>", f(bx - 3.0), f(by - 3.0), col)); }
            }
            let show = if x.line == 0 { lines } else { x.line != 2 };
            if show { for r in clip_run(&pts, area_box) { s.parts.push_str(&format!("<polyline points=\"{}\" fill=\"none\" stroke=\"{}\" stroke-width=\"2\"{}/>", r.iter().map(|p| format!("{},{}", f(p.0), f(p.1))).collect::<Vec<_>>().join(" "), col, dash_of(x.line))); } }
        }
        return wrap(&s.parts);
    }
    let slot = (if horizontal { hh } else { ww }) / jmax(1.0, n as f64);
    let cpos = |i: usize| -> f64 { if horizontal { py1 - slot * (i as f64 + 0.5) } else { px0 + slot * (i as f64 + 0.5) } };
    for (i, name) in cats.iter().take(n).enumerate() {
        if horizontal { s.text(side_x, cpos(i) + 3.5, name, 10, side_anchor, ""); }
        else if n <= 40 || (i as f64) % (n as f64 / 40.0).ceil() == 0.0 { s.text(cpos(i), under, name, 10, "middle", ""); }
    }
    let bar_idx: Vec<usize> = (0..sers.len()).filter(|&i| sers[i].kind == "bar").collect();
    // 【追加 0.13831】項目の軸が値の最大・最小で交わる図は、棒と面をそこから描く (積み上げと第 2 軸の系列は 0 からのまま)
    let cross = if flags & 64 != 0 { ys.hi } else if flags & 128 != 0 { ys.lo } else { jmax(ys.lo, jmin(ys.hi, 0.0)) };
    let base = vy(cross);
    let mut label_parts = String::new();
    let mut label = |x: f64, y: f64, t: &str, anchor: &str| {
        if !t.is_empty() { label_parts.push_str(&format!("<text x=\"{}\" y=\"{}\" font-size=\"10\" text-anchor=\"{}\" stroke=\"#fff\" stroke-width=\"2.5\" paint-order=\"stroke\">{}</text>", f(x), f(y), anchor, esc(t))); }
    };
    let pct_of = |x: &Ser, i: usize, v: f64| -> Option<f64> { let tot = stack_tot(i, is_bar(x)); if tot != 0.0 { Some(v.abs() / tot * 100.0) } else { None } };
    if !bar_idx.is_empty() {
        let mut pos_acc = vec![0.0f64; n];
        let mut neg_acc = vec![0.0f64; n];
        for (si, x) in sers.iter().enumerate() {
            if x.kind != "bar" { continue; }
            let g: Vec<usize> = bar_idx.iter().copied().filter(|&j| sers[j].axis2 == x.axis2).collect();
            let bi = g.iter().position(|&j| j == si).unwrap_or(0) as f64;
            let nb = if stacked && !x.axis2 { 1.0 } else { g.len() as f64 };
            let bw = slot * 0.7 / nb * step;
            let col = color_of(si, x);
            let mut i = 0usize;
            while i < n {
                let mut v = x.v(i);
                if v.is_none() && blanks == 2 { v = Some(0.0); }
                if let Some(raw) = v {
                    let mut v = raw;
                    if percent && stk(x) { let tot = stack_tot(i, is_bar(x)); v = if tot != 0.0 { v / tot * 100.0 } else { 0.0 }; }
                    let mut a0 = 0.0;
                    let from = if flags & 192 != 0 && !stk(x) && !x.axis2 { cross } else { 0.0 };
                    if stk(x) && !x.axis2 {
                        if v >= 0.0 { a0 = pos_acc[i]; pos_acc[i] = a0 + v; } else { a0 = neg_acc[i]; neg_acc[i] = a0 + v; }
                    }
                    let (p0, p1) = (inside(vy_of(x, a0 + from)), inside(vy_of(x, if from != 0.0 { v } else { a0 + v })));
                    // 項目の軸を反転した図は、項目の中の系列の並びも逆 (Excel と同じ)
                    let at = if cat_rev { nb - 1.0 - bi } else { bi };
                    let off = if stacked && !x.axis2 { -bw / 2.0 } else if horizontal { slot * 0.35 - (at + 1.0) * bw } else { -slot * 0.35 + at * bw };
                    if x.labels >= 0 {
                        let t = label_text(x.labels, Some(raw), pct_of(x, i, raw), cats.get(i).map_or("", |c| c.as_str()), &x.name);
                        if horizontal { if y_rev { label(jmin(p0, p1) - 3.0, cpos(i) + off + bw / 2.0 + 3.5, &t, "end"); } else { label(jmax(p0, p1) + 3.0, cpos(i) + off + bw / 2.0 + 3.5, &t, "start"); } }
                        else { label(cpos(i) + off + bw / 2.0, if y_rev { jmax(p0, p1) + 11.0 } else { jmin(p0, p1) - 3.0 }, &t, "middle"); }
                    }
                    if horizontal {
                        s.parts.push_str(&format!("<rect x=\"{}\" y=\"{}\" width=\"{}\" height=\"{}\" fill=\"{}\"/>", f(jmin(p0, p1)), f(cpos(i) + off), f((p1 - p0).abs()), f(bw), col));
                    } else {
                        s.parts.push_str(&format!("<rect x=\"{}\" y=\"{}\" width=\"{}\" height=\"{}\" fill=\"{}\"/>", f(cpos(i) + off), f(jmin(p0, p1)), f(bw), f((p1 - p0).abs()), col));
                    }
                }
                i += stepu;
            }
        }
    }
    // 株価 (19.15.1): 系列は 始値・安値・高値・終値 (3 つなら 安値・高値・終値)。ガント: 開始・終了の 2 系列で 1 本の棒
    let parts: Vec<usize> = (0..sers.len()).filter(|&i| sers[i].kind == ckind).collect();
    let stock = ckind == "stock" && parts.len() >= 3;
    let gantt = ckind == "gantt" && parts.len() >= 2;
    if stock || gantt {
        for i in (0..n).step_by(stepu) {
            let c = cpos(i);
            let half = slot * 0.3;
            let line = |out: &mut String, a: f64, b: f64, c0: f64, c1: f64| {   // 値の向き a→b、項目の向き c0→c1 の線
                let (x1, y1, x2, y2) = if horizontal { (a, c0, b, c1) } else { (c0, a, c1, b) };
                out.push_str(&format!("<line x1=\"{}\" y1=\"{}\" x2=\"{}\" y2=\"{}\" stroke=\"#000000\" stroke-width=\"1.2\"/>", f(x1), f(y1), f(x2), f(y2)));
            };
            let bar = |out: &mut String, a: f64, b: f64, fill: &str| {
                let (x, y, w, h) = if horizontal { (jmin(a, b), c - half, (b - a).abs(), half * 2.0) } else { (c - half, jmin(a, b), half * 2.0, (b - a).abs()) };
                out.push_str(&format!("<rect x=\"{}\" y=\"{}\" width=\"{}\" height=\"{}\" fill=\"{}\" stroke=\"#000000\" stroke-width=\"0.8\"/>", f(x), f(y), f(w), f(h), fill));
            };
            let at = |k: usize| -> Option<f64> { let x = &sers[parts[k]]; x.v(i).map(|v| inside(vy_of(x, v))) };
            if gantt {
                if let (Some(a), Some(b), Some(va), Some(vb)) = (at(0), at(1), sers[parts[0]].v(i), sers[parts[1]].v(i)) {
                    let k = if vb >= va { parts[0] } else { parts[1] };
                    bar(&mut s.parts, a, b, &color_of(k, &sers[k]));
                }
                continue;
            }
            let o = if parts.len() >= 4 { 1 } else { 0 };   // 始値があるか
            let (lo, hi, close) = (at(o), at(o + 1), at(o + 2));
            let open = if o == 1 { at(0) } else { None };
            if let (Some(l), Some(h)) = (lo, hi) { line(&mut s.parts, l, h, c, c); }
            match (open, close) {
                (Some(a), Some(b)) if candle => {
                    let rise = sers[parts[o + 2]].v(i) >= sers[parts[0]].v(i);
                    let fill = if rise { if up.is_empty() { "#FFFFFF" } else { up.as_str() } } else if down.is_empty() { "#000000" } else { down.as_str() };
                    bar(&mut s.parts, a, b, fill);
                }
                _ => {   // 始値は左の印、終値は右の印
                    if let Some(a) = open { line(&mut s.parts, a, a, c - half, c); }
                    if let Some(b) = close { line(&mut s.parts, b, b, c, c + half); }
                }
            }
        }
    }
    let mut acc = vec![0.0f64; n];
    for (si, x) in sers.iter().enumerate() {
        let k = x.kind.clone();
        if k == "bar" || (stock && k == "stock") || (gantt && k == "gantt") { continue; }
        let col = color_of(si, x);
        let mut pts: Vec<(f64, f64)> = Vec::new();
        let prev = acc.clone();
        let mut pt_at: Vec<usize> = Vec::new();   // 【追加 0.14371】点ごとの項目の番号 (空の項目を飛ばすと点の順番とずれる)
        let st = stk(x) && !x.axis2;
        let mut runs: Vec<Vec<(f64, f64)>> = vec![vec![]];
        let mut i = 0usize;
        while i < n {
            let mut v = x.v(i);
            if v.is_none() && blanks == 2 { v = Some(0.0); }
            let Some(raw) = v else { if blanks == 1 && !runs.last().unwrap().is_empty() { runs.push(vec![]); } i += stepu; continue; };
            let mut v = raw;
            if percent && stk(x) { let tot = stack_tot(i, is_bar(x)); v = if tot != 0.0 { v / tot * 100.0 } else { 0.0 }; }
            let val = if st { acc[i] + v } else { v };
            if st { acc[i] = val; }
            let vv = vy_of(x, val);
            let pt = if horizontal { (vv, cpos(i)) } else { (cpos(i), vv) };
            pts.push(pt);
            runs.last_mut().unwrap().push(pt);
            pt_at.push(i);
            // 【追加 0.13701】折れ線で値が枠の外の点の札は出さない (Excel と同じ。面は変えない)
            if x.labels >= 0 && (k == "area" || in_box(pt, area_box)) { label(pt.0, pt.1 - 6.0, &label_text(x.labels, Some(raw), pct_of(x, i, raw), cats.get(i).map_or("", |c| c.as_str()), &x.name), "middle"); }
            i += stepu;
        }
        if pts.is_empty() { continue; }
        let pl = |a: &[(f64, f64)]| a.iter().map(|p| format!("{},{}", f(p.0), f(p.1))).collect::<Vec<_>>().join(" ");
        if k == "area" {
            let back: Vec<(f64, f64)> = if stk(x) {
                let mut b: Vec<(f64, f64)> = pts.iter().enumerate().map(|(j, p)| {
                    let b = prev.get(pt_at[j]).copied().unwrap_or(0.0);   // 【変更 0.14371】下の線は同じ項目の値から
                    if horizontal { (inside(vy(b)), p.1) } else { (p.0, inside(vy(b))) }
                }).collect();
                b.reverse(); b
            } else {
                let last = pts[pts.len() - 1]; let first = pts[0];
                let base = inside(base);
                vec![if horizontal { (base, last.1) } else { (last.0, base) }, if horizontal { (base, first.1) } else { (first.0, base) }]
            };
            s.parts.push_str(&format!("<polygon points=\"{} {}\" fill=\"{}\" fill-opacity=\"0.85\"/>", pl(&pts), pl(&back), col));
        } else {
            let show_line = if x.line == 0 { lines } else { x.line != 2 };
            if show_line { for r in runs.iter().flat_map(|r| clip_run(r, area_box)) { s.parts.push_str(&format!("<polyline points=\"{}\" fill=\"none\" stroke=\"{}\" stroke-width=\"2\"{}/>", pl(&r), col, dash_of(x.line))); } }
            let marks = if x.marks == 0 { symbols || !show_line } else { x.marks == 1 };
            if marks { for p in pts.iter().filter(|&&p| in_box(p, area_box)) { s.parts.push_str(&format!("<rect x=\"{}\" y=\"{}\" width=\"6\" height=\"6\" fill=\"{}\"/>", f(p.0 - 3.0), f(p.1 - 3.0), col)); } }
        }
    }
    if ys.lo < 0.0 && ys.hi > 0.0 {
        if horizontal { s.parts.push_str(&format!("<line x1=\"{}\" y1=\"{}\" x2=\"{}\" y2=\"{}\" stroke=\"#666\" stroke-width=\"0.8\"/>", f(base), f(py0), f(base), f(py1))); }
        else { s.parts.push_str(&format!("<line x1=\"{}\" y1=\"{}\" x2=\"{}\" y2=\"{}\" stroke=\"#666\" stroke-width=\"0.8\"/>", f(px0), f(base), f(px1), f(base))); }
    }
    s.parts.push_str(&label_parts);
    wrap(&s.parts)
}
