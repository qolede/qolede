// 【追加 0.11259】ボーリング柱状図を SVG の文字列にする所 (src/app/formats/geotech/boring-draw.ts の buildSvg・wrap・defs)。
// 0.11258 までの TypeScript は tests/unit/ref/boring-svg-11259-ts.ts に凍結し、wasm-kernels-11259 が SVG の中身まで同じかを比べる。
// 入力は TypeScript が BoringModel を数の並び (nums) と文字の並び (strs、UTF-8 を NUL でつなぐ) に写したもの (並びは boring-draw.ts の packBoring)。
// 数の扱いは JS と同じ: Math.round は半分を大きい方へ、Math.max・Math.min は NaN を通す、文字の長さは UTF-16 の数、属性の数は String(数)・toFixed。
use crate::base::jsutil::{js_num_str, js_to_fixed};
use crate::set_result;

const FONT: f64 = 12.0;
const LH: f64 = 15.0;
const PAT_SAND: &str = "#f1e3a9";
const PAT_GRAVEL: &str = "#e6d487";
const PAT_SILT: &str = "#cfd8b8";
const PAT_CLAY: &str = "#aabfcf";
const PAT_ORG: &str = "#8a6d4b";
const PAT_FILL: &str = "#d9c7a3";
const PAT_ROCK: &str = "#bdbdbd";
const PAT_OTHER: &str = "#e3e3e3";

fn n(v: f64) -> String { js_num_str(v) }   // 数を JS と同じ文字にする
fn jround(x: f64) -> f64 { if !x.is_finite() { return x; } let r = x.floor(); if x - r >= 0.5 { r + 1.0 } else { r } }   // JS の Math.round
fn jmax(a: f64, b: f64) -> f64 { if a.is_nan() || b.is_nan() { f64::NAN } else if a >= b { a } else { b } }   // JS の Math.max (NaN は NaN)
fn jmin(a: f64, b: f64) -> f64 { if a.is_nan() || b.is_nan() { f64::NAN } else if a <= b { a } else { b } }   // JS の Math.min (NaN は NaN)
fn u16len(s: &str) -> f64 { s.encode_utf16().count() as f64 }   // UTF-16 での文字の長さ
fn esc(s: &str) -> String { s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;") }   // 属性値用に & < > " を逃がす
fn esct(s: &str) -> String { s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;") }   // 本文用に & < > を逃がす

/// 全角を 2、半角を 1 と数えて、幅 (半角の数) で折り返す
fn wrap(s: &str, cols: f64) -> Vec<String> {
    let mut out = Vec::new();
    for para in s.split('\n') {
        let (mut cur, mut w) = (String::new(), 0.0);
        for ch in para.chars() {
            let c = ch as u32;
            let cw = if c <= 0xFF || (0xFF61..=0xFF9F).contains(&c) { 1.0 } else { 2.0 };
            if w + cw > cols { out.push(std::mem::take(&mut cur)); w = 0.0; }
            cur.push(ch); w += cw;
        }
        out.push(cur);
    }
    out
}

fn defs() -> String {   // 柱状図の砂・粘土などの模様 (pattern) の定義を SVG で作る
    let dot = |x: &str, y: &str, r: &str| format!("<circle cx=\"{x}\" cy=\"{y}\" r=\"{r}\" fill=\"#555\"/>");
    let mk = |id: &str, fill: &str, body: String| format!("<pattern id=\"bd-{id}\" width=\"10\" height=\"10\" patternUnits=\"userSpaceOnUse\"><rect width=\"10\" height=\"10\" fill=\"{fill}\"/>{body}</pattern>");
    let mut s = String::from("<defs>");
    s += &mk("sand", PAT_SAND, [dot("2", "3", "0.9"), dot("7", "2", "0.9"), dot("5", "7", "0.9"), dot("9", "8", "0.9")].concat());
    s += &mk("gravel", PAT_GRAVEL, format!("<circle cx=\"4\" cy=\"4\" r=\"2.6\" fill=\"none\" stroke=\"#555\" stroke-width=\"0.8\"/>{}", dot("9", "9", "1")));
    s += &mk("silt", PAT_SILT, format!("<path d=\"M0 3H10M0 8H10\" stroke=\"#667\" stroke-width=\"0.7\"/>{}", dot("5", "5.5", "0.7")));
    s += &mk("clay", PAT_CLAY, "<path d=\"M0 2.5H10M0 5H10M0 7.5H10\" stroke=\"#456\" stroke-width=\"0.7\"/>".to_string());
    s += &mk("org", PAT_ORG, "<path d=\"M0 10L10 0\" stroke=\"#2e2418\" stroke-width=\"0.9\"/>".to_string());
    s += &mk("fill", PAT_FILL, "<path d=\"M0 0L10 10M10 0L0 10\" stroke=\"#7a6845\" stroke-width=\"0.6\"/>".to_string());
    s += &mk("rock", PAT_ROCK, "<path d=\"M0 10L5 0L10 10\" fill=\"none\" stroke=\"#555\" stroke-width=\"0.7\"/>".to_string());
    s += &mk("other", PAT_OTHER, String::new());
    s + "</defs>"
}

struct Rd<'a> { g: &'a [f64], i: usize, st: std::vec::IntoIter<String> }   // JS の渡した数と文字の並びを、先頭から順に読む読み手
impl Rd<'_> {
    fn f(&mut self) -> f64 { let v = self.g.get(self.i).copied().unwrap_or(0.0); self.i += 1; v }   // 次の数を 1 つ読む (足りなければ 0)
    fn s(&mut self) -> String { self.st.next().unwrap_or_default() }   // 次の文字列を 1 つ読む (無ければ空)
}
struct Band { top: f64, bottom: f64, text: String }   // 深さの範囲 1 つと、その中に書く文字

struct Out { s: String }   // SVG の文字を溜める所
impl Out {
    fn line(&mut self, xa: f64, ya: f64, xb: f64, yb: f64, stroke: &str, sw: f64) {   // 線を SVG で足す
        self.s += &format!("<line x1=\"{}\" y1=\"{}\" x2=\"{}\" y2=\"{}\" stroke=\"{}\" stroke-width=\"{}\"/>", n(xa), n(ya), n(xb), n(yb), stroke, n(sw));
    }
    fn text(&mut self, t: &str, x: f64, y: f64, anchor: &str, size: f64, bold: bool, fill: &str) {   // 文字を SVG で足す (anchor・大きさ・太字・色を指定)
        self.s += &format!("<text x=\"{}\" y=\"{}\" fill=\"{}\"", n(x), n(y), fill);
        if !anchor.is_empty() { self.s += &format!(" text-anchor=\"{anchor}\""); }
        if size > 0.0 { self.s += &format!(" font-size=\"{}\"", n(size)); }
        if bold { self.s += " font-weight=\"bold\""; }
        self.s += &format!(">{}</text>", esct(t));
    }
    fn rect(&mut self, a: &[(&str, f64)], tail: &str) {   // 四角を SVG で足す (属性を並びで渡す)
        self.s += "<rect";
        for (k, v) in a { self.s += &format!(" {}=\"{}\"", k, n(*v)); }
        self.s += tail; self.s += "/>";
    }
}

fn build(g: &[f64], sb: &[u8]) -> String {   // 数の並び g と文字 sb から SVG を組み立てる
    let all = String::from_utf8_lossy(sb).into_owned();
    let st: Vec<String> = all.split('\0').map(|s| s.to_string()).collect();
    let mut r = Rd { g, i: 0, st: st.into_iter() };
    let ppm = r.f();
    let total = r.f();
    let has_elev = r.f() != 0.0;
    let elev = r.f();
    let cos_a = r.f();
    // 地層
    let nl = r.f() as usize;
    let mut layers = Vec::new();
    for _ in 0..nl { let (top, bottom) = (r.f(), r.f()); let (sym, kind, text) = (r.s(), r.s(), r.s()); layers.push((top, bottom, sym, kind, text)); }
    let bands = |r: &mut Rd| -> Vec<Band> { let c = r.f() as usize; (0..c).map(|_| { let (top, bottom) = (r.f(), r.f()); Band { top, bottom, text: r.s() } }).collect() };
    let colors = bands(&mut r);
    let notes = bands(&mut r);
    let dens = bands(&mut r);
    let ns = r.f() as usize;
    let mut spt = Vec::new();
    for _ in 0..ns { let (depth, plot) = (r.f(), r.f()); spt.push((depth, plot, r.s())); }
    let nsm = r.f() as usize;
    let mut samples = Vec::new();
    for _ in 0..nsm { let (top, bottom) = (r.f(), r.f()); samples.push((top, bottom, r.s())); }
    let nw = r.f() as usize;
    let mut water: Vec<(Option<f64>, String)> = Vec::new();
    for _ in 0..nw { let has = r.f() != 0.0; let d = r.f(); water.push((if has { Some(d) } else { None }, r.s())); }
    let nr = r.f() as usize;
    let mut rock: Vec<(String, bool, Vec<Band>)> = Vec::new();
    for _ in 0..nr { let bar = r.f() != 0.0; let label = r.s(); let b = bands(&mut r); rock.push((label, bar, b)); }

    let mut cols: Vec<(String, String, f64)> = [("elev", "標高 (m)", 56.0), ("depth", "深度 (m)", 52.0), ("sym", "地層", 64.0), ("name", "土質名", 150.0), ("color", "色調", 64.0), ("dens", "相対密度・稠度", 96.0),
        ("spt", "N値 (標準貫入試験)", 190.0), ("note", "観察記事", 250.0), ("samp", "試料", 56.0)].iter().map(|(a, b, c)| (a.to_string(), b.to_string(), *c)).collect();
    for (label, bar, _) in &rock { cols.push((format!("rock:{label}"), label.clone(), if *bar { 80.0 } else { 46.0 })); }
    let mut x0: Vec<(String, f64)> = Vec::new();
    let mut x = 0.0;
    for c in &cols { x0.push((c.0.clone(), x)); x += c.2; }
    let x0f = |k: &str| -> f64 { x0.iter().rev().find(|c| c.0 == k).map_or(f64::NAN, |c| c.1) };
    let cwf = |k: &str| -> f64 { cols.iter().find(|c| c.0 == k).map_or(f64::NAN, |c| c.2) };
    let mut above = 0.0;
    for w in &water { if let Some(d) = w.0 { above = jmax(above, if d < 0.0 { -d } else { 0.0 }); } }
    let wd = x;
    let head = 36.0;
    let top = head + if above > 0.0 { above * ppm + 16.0 } else { 0.0 };
    let notes_end;
    {
        let mut fl = 0.0;
        let cols0 = ((250.0f64 - 8.0) / 6.5).floor();
        for nn in &notes { let y1 = jmax(top + nn.top * ppm, fl); fl = y1 + wrap(&nn.text, cols0).len() as f64 * LH + 2.0; }
        notes_end = fl;
    }
    let h = jmax(top + total * ppm + 8.0, notes_end + 8.0);
    let yd = |d: f64| top + d * ppm;
    let mut o = Out { s: String::new() };
    o.s += &format!("<svg width=\"{}\" height=\"{}\" viewBox=\"0 0 {} {}\" xmlns=\"http://www.w3.org/2000/svg\" role=\"img\" aria-label=\"ボーリング柱状図\" font-size=\"{}\" font-family=\"sans-serif\">", n(wd), n(h), n(wd), n(h), n(FONT));
    o.s += &defs();
    // 見出しと縦の罫線
    o.rect(&[("x", 0.0), ("y", 0.0), ("width", wd), ("height", head)], " fill=\"#eef1f5\"");
    for c in &cols {
        let xs = x0f(&c.0);
        let lines = wrap(&c.1, jmax(4.0, (c.2 / 6.5).floor()));
        for (i, s) in lines.iter().take(2).enumerate() { o.text(s, xs + c.2 / 2.0, 14.0 + i as f64 * 13.0, "middle", 11.0, true, "#222"); }
        o.line(xs, 0.0, xs, h, "#888", 0.8);
    }
    o.line(wd, 0.0, wd, h, "#888", 0.8);
    if above > 0.0 { o.line(0.0, head, wd, head, "#555", 1.0); }
    o.line(0.0, top, wd, top, "#555", 1.0);
    o.line(0.0, h - 8.0, wd, h - 8.0, "#555", 1.0);
    // 深度の目盛り
    let step = if ppm >= 120.0 { 0.1 } else if ppm >= 60.0 { 0.5 } else if ppm >= 12.0 { 1.0 } else { 5.0 };
    let dec = if step < 1.0 { 1 } else { 0 };
    let (xd, wdp, xe, we, xsym) = (x0f("depth"), cwf("depth"), x0f("elev"), cwf("elev"), x0f("sym"));
    let (mut d, mut i) = (0.0f64, 0.0f64);
    while d <= total + 1e-9 {
        let y = yd(d);
        o.line(xd + wdp - 6.0, y, xd + wdp, y, "#555", 0.8);
        o.text(&js_to_fixed(d, dec), xd + wdp - 8.0, y + 4.0, "end", 11.0, false, "#222");
        if has_elev { o.text(&js_to_fixed(elev - d * cos_a, 2), xe + we - 4.0, y + 4.0, "end", 11.0, false, "#222"); }
        if d > 0.0 { o.line(xsym, y, wd, y, "#ddd", 0.4); }
        i += 1.0;
        d = jround(i * step * 10.0) / 10.0;
    }
    // 地層と土質名
    let (xn, wn, ws) = (x0f("name"), cwf("name"), cwf("sym"));
    for (lt, lb, sym, kind, text) in &layers {
        let (y1, y2) = (yd(*lt), yd(*lb));
        o.s += &format!("<rect x=\"{}\" y=\"{}\" width=\"{}\" height=\"{}\" fill=\"url(#bd-{})\" stroke=\"#333\" stroke-width=\"0.8\"/>", n(xsym), n(y1), n(ws), n(jmax(0.5, y2 - y1)), esc(kind));
        if y2 - y1 >= 13.0 && !sym.is_empty() {
            let w = u16len(sym) * 7.0 + 6.0;
            let (cx, cy) = (xsym + ws / 2.0, (y1 + y2) / 2.0);
            o.s += &format!("<rect x=\"{}\" y=\"{}\" width=\"{}\" height=\"15\" fill=\"#fff\" opacity=\"0.85\" rx=\"2\"/>", n(cx - w / 2.0), n(cy - 8.0), n(w));
            o.text(sym, cx, cy + 4.0, "middle", 11.0, true, "#222");
        }
        o.line(xn, y2, xn + wn, y2, "#555", 0.8);
        let ls = wrap(text, ((wn - 8.0) / 6.5).floor());
        let room = jmax(1.0, ((y2 - y1 - 4.0) / LH).floor());
        for (k, s) in ls.iter().enumerate() { if (k as f64) < room { o.text(s, xn + 4.0, y1 + 13.0 + k as f64 * LH, "", 0.0, false, "#222"); } }
        if ls.len() as f64 > room { o.text("…", xn + wn - 12.0, y1 + 13.0 + (room - 1.0) * LH, "", 0.0, false, "#222"); }
        o.text(&js_to_fixed(*lb, 2), xn - 3.0, y2 - 2.0, "end", 9.0, false, "#555");
    }
    // 帯の欄
    let band_col = |o: &mut Out, key: &str, bs: &[Band], bar: bool| {
        let (wdc, xx) = (cwf(key), x0f(key));
        for b in bs {
            let (y1, y2) = (yd(b.top), yd(b.bottom));
            let hh = y2 - y1;
            if bar {
                let v = jmax(0.0, jmin(100.0, { let p = crate::cad::sxf::sfc::parse_float(&b.text); if p.is_nan() || p == 0.0 { 0.0 } else { p } }));
                o.s += &format!("<rect x=\"{}\" y=\"{}\" width=\"{}\" height=\"{}\" fill=\"#9bb8d8\" stroke=\"#456\" stroke-width=\"0.5\"/>", n(xx + 2.0), n(y1 + 1.0), n(jmax(0.0, (wdc - 4.0) * v / 100.0)), n(jmax(0.5, hh - 2.0)));
                if hh >= 12.0 { o.text(&b.text, xx + wdc / 2.0, (y1 + y2) / 2.0 + 4.0, "middle", 10.0, false, "#222"); }
            } else {
                o.line(xx, y2, xx + wdc, y2, "#999", 0.6);
                let ls = wrap(&b.text, jmax(2.0, ((wdc - 6.0) / 6.5).floor()));
                let room = jmax(1.0, ((hh - 2.0) / LH).floor());
                for (k, s) in ls.iter().enumerate() { if (k as f64) < room { o.text(s, xx + 3.0, y1 + 12.0 + k as f64 * LH, "", 11.0, false, "#222"); } }
            }
        }
    };
    band_col(&mut o, "color", &colors, false);
    band_col(&mut o, "dens", &dens, false);
    for (label, bar, bs) in &rock { band_col(&mut o, &format!("rock:{label}"), bs, *bar); }
    // N値
    let (xs, wsp) = (x0f("spt"), cwf("spt"));
    let nx = |v: f64| xs + 14.0 + jmin(50.0, v) / 50.0 * (wsp - 54.0);
    for v in [0.0, 10.0, 20.0, 30.0, 40.0, 50.0] {
        o.line(nx(v), top, nx(v), h - 8.0, "#e4e4e4", 0.5);
        o.text(&n(v), nx(v), top - 2.0, "middle", 9.0, false, "#555");
    }
    let mut pts: Vec<String> = Vec::new();
    for (depth, plot, label) in &spt {
        let (y, x) = (yd(depth + 0.15), nx(*plot));
        o.s += &format!("<circle cx=\"{}\" cy=\"{}\" r=\"3\" fill=\"#1f5fa8\"/>", n(x), n(y));
        o.text(label, x + 6.0, y + 4.0, "", 10.0, false, "#222");
        pts.push(format!("{},{}", n(x), n(y)));
    }
    if pts.len() > 1 { o.s += &format!("<polyline points=\"{}\" fill=\"none\" stroke=\"#1f5fa8\" stroke-width=\"1\"/>", pts.join(" ")); }
    // 観察記事
    let (xnote, wnote) = (x0f("note"), cwf("note"));
    let mut floor = 0.0;
    for nn in &notes {
        let y1 = jmax(yd(nn.top), floor);
        let ls = wrap(&nn.text, ((wnote - 8.0) / 6.5).floor());
        for (k, s) in ls.iter().enumerate() { o.text(s, xnote + 4.0, y1 + 12.0 + k as f64 * LH, "", 11.0, false, "#222"); }
        floor = y1 + ls.len() as f64 * LH + 2.0;
        o.line(xnote, yd(nn.bottom), xnote + wnote, yd(nn.bottom), "#bbb", 0.5);
    }
    // 試料
    let xsamp = x0f("samp");
    for (t, b, no) in &samples {
        let (y1, y2) = (yd(*t), yd(*b));
        o.s += &format!("<rect x=\"{}\" y=\"{}\" width=\"12\" height=\"{}\" fill=\"#e8a54b\" stroke=\"#8a5a12\" stroke-width=\"0.6\"/>", n(xsamp + 6.0), n(y1), n(jmax(2.0, y2 - y1)));
        o.text(no, xsamp + 22.0, (y1 + y2) / 2.0 + 4.0, "", 10.0, false, "#222");
    }
    // 孔内水位
    let mut wl: Vec<(f64, String)> = Vec::new();
    for w in &water {
        let Some(dp) = w.0 else { continue };
        if let Some(same) = wl.iter_mut().find(|x| x.0 == dp) { if !w.1.is_empty() { same.1 = if same.1.is_empty() { w.1.clone() } else { format!("{}、{}", same.1, w.1) }; } }
        else { wl.push((dp, w.1.clone())); }
    }
    let xdens = x0f("dens");
    let nwl = wl.len();
    for (i, (dp, date)) in wl.iter().enumerate() {
        let y = yd(*dp);
        let last = i + 1 == nwl;
        o.line(xsym, y, xs, y, "#1c7ed6", if last { 1.4 } else { 0.8 });
        o.s += &format!("<path d=\"M{} {}l8 0l-4 8z\" fill=\"#1c7ed6\"/>", n(xsym + 3.0), n(y - 9.0));
        let gl = if *dp < 0.0 { format!("GL+{} m", js_to_fixed(-*dp, 2)) } else { format!("{} m", js_to_fixed(*dp, 2)) };
        let label = if date.is_empty() { gl } else { format!("{gl} ({date})") };
        o.s += &format!("<rect x=\"{}\" y=\"{}\" width=\"{}\" height=\"12\" fill=\"#fff\" opacity=\"0.85\"/>", n(xdens + 1.0), n(y - 14.0), n(u16len(&label) * 5.6 + 4.0));
        o.text(&label, xdens + 3.0, y - 4.0, "", 10.0, false, "#1c7ed6");
    }
    o.s += "</svg>";
    o.s
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn boring_svg(nums: *const f64, nn: usize, strs: *const u8, ns: usize) { unsafe {   // ボーリング柱状図の SVG を作って結果に出す
    let nums: &[f64] = if nn == 0 { &[] } else { std::slice::from_raw_parts(nums, nn) };
    let strs: &[u8] = if ns == 0 { &[] } else { std::slice::from_raw_parts(strs, ns) };
    set_result(build(nums, strs).into_bytes());
}}
