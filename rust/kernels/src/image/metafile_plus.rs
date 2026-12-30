// 【追加 0.12401】EMF の注釈に入った EMF+ (GDI+) の命令を描く所。metafile_play.rs が EMF の注釈 (EMR_COMMENT_EMFPLUS) を見つけるたびに play を呼ぶ。
//   仕様は Microsoft の公開の仕様書 [MS-EMFPLUS]。物 (ブラシ・ペン・経路・領域・画像・書体・文字の並べ方・線の端) の表と、座標の換算
//   (世界の変換 → 紙の単位 → 装置の座標) を持つ。GetDC の後の EMF の命令は、次の EMF+ の命令まで EMF の側が描く。
use crate::image::metafile_canvas::*;
use crate::image::metafile_play::{play, Gdi};
use std::rc::Rc;

fn argb(c: u32) -> (String, f64) { (format!("#{:06x}", c & 0xffffff), (c >> 24) as f64 / 255.0) }   // ARGB を色と濃さに
fn fill_of(c: u32) -> String { let (s, a) = argb(c); if a < 1.0 { format!("=\"{s}\" fill-opacity=\"{}\"", crate::base::jsutil::js_num_str((a * 1e3).round() / 1e3)) } else { format!("=\"{s}\"") } }   // 塗りの値

struct Grad { linear: bool, wrap: u32, rect: [f64; 4], center: P, stops: Vec<(f64, u32)>, around: Vec<u32>, edge: Path, smooth: bool, focus: P, m: Mat }
enum Brush { Solid(u32), Hatch(u32, u32, u32), Image(Rc<Img>, u32, Mat), Grad(Box<Grad>) }
struct Cap { fill: bool, d: Path, inset: f64, scale: f64 }   // 線の端の形 (線の幅を 1、線の向きを +y とした座標)
struct Pen { unit: u32, width: f64, m: Mat, start: u32, end: u32, join: u32, miter: f64, style: u32, dash_cap: u32, off: f64, dash: Vec<f64>, caps: [Option<Rc<Cap>>; 2], brush: Rc<Brush> }
struct Face { em: f64, unit: u32, style: u32, name: String }
struct Format { flags: u32, align: u32, line: u32, lead: f64, track: f64 }
enum Node { Op(u32, Box<Node>, Box<Node>), Rect([f64; 4]), Path(Path, bool), Empty, All }   // 領域の木
#[derive(Clone)]
enum Obj { Brush(Rc<Brush>), Pen(Rc<Pen>), Path(Rc<(Path, bool)>), Region(Rc<Node>), Image(Rc<Img>), Font(Rc<Face>), Format(Rc<Format>) }   // EMF+ のオブジェクトの表に入る物

#[derive(Clone)]
struct State { world: Mat, unit: u32, scale: f64, base: Mat, clip: Option<usize> }
pub(crate) struct Plus { objs: Vec<Option<Obj>>, st: State, saved: Vec<(u32, State)>, dpi: P, part: Vec<u8>, part_id: u32, depth: u32 }

/// 読む位置を持つ読み手 (範囲の外は 0)
struct Rd<'a> { b: &'a [u8], o: usize }
impl Rd<'_> {
    fn jump(&mut self, at: usize, n: usize) { self.o = at.saturating_add(n).min(self.b.len()); }   // at から n バイト先へ (終わりまで)
    fn u(&mut self) -> u32 { let v = u32at(self.b, self.o); self.o += 4; v }   // 32 ビット
    fn f(&mut self) -> f64 { let v = f32at(self.b, self.o); self.o += 4; v }   // 小数
    fn i16(&mut self) -> f64 { let v = i16at(self.b, self.o); self.o += 2; v }   // 符号つき 16 ビット
    fn left(&self) -> usize { self.b.len().saturating_sub(self.o) }   // 残り
    fn mat(&mut self) -> Mat { let v = [0; 6].map(|_: i32| self.f()); Mat::new(v[0], v[1], v[2], v[3], v[4], v[5]) }   // 変換
    fn rect(&mut self, short: bool) -> [f64; 4] { if short { [0; 4].map(|_: i32| self.i16()) } else { [0; 4].map(|_: i32| self.f()) } }   // 四角 [x, y, 幅, 高さ]
    fn count(&mut self, size: usize) -> usize { let n = self.u() as usize; n.min(self.left() / size) }   // 個数 (残りの長さで切る)
    /// 点の並び。flags: 0x4000 = 16 ビット、0x800 = 前の点からの差 (7・15 ビット)
    fn pts(&mut self, n: usize, flags: u32) -> Vec<P> {
        if flags & 0x800 != 0 {
            let mut o = vec![]; let (mut x, mut y) = (0.0, 0.0);
            for _ in 0..n.min(self.left()) { if self.left() == 0 { break; } x += self.var(); y += self.var(); o.push((x, y)); }
            return o;
        }
        let short = flags & 0x4000 != 0; let n = n.min(self.left() / if short { 4 } else { 8 });
        (0..n).map(|_| if short { (self.i16(), self.i16()) } else { (self.f(), self.f()) }).collect()
    }
    fn var(&mut self) -> f64 {   // 7 ビットか 15 ビットの符号つきの数
        let a = self.b.get(self.o).copied().unwrap_or(0) as i32; self.o += 1;
        if a & 0x80 == 0 { return (if a & 0x40 != 0 { a - 0x80 } else { a }) as f64; }
        let v = (a & 0x7f) << 8 | self.b.get(self.o).copied().unwrap_or(0) as i32; self.o += 1;
        (if v & 0x4000 != 0 { v - 0x8000 } else { v }) as f64
    }
    fn take(&mut self, n: usize) -> &[u8] { let e = self.o.saturating_add(n).min(self.b.len()); let s = &self.b[self.o.min(e)..e]; self.o = e; s }   // n バイト
}
fn text16(b: &[u8]) -> String { String::from_utf16_lossy(&b.as_chunks::<2>().0.iter().map(|c| u16::from_le_bytes(*c)).collect::<Vec<_>>()) }   // UTF-16LE の文字

fn read_path(r: &mut Rd) -> (Path, bool) {   // 経路の物 (版・点の数・印・点・点の種類)
    r.u(); let n = r.u() as usize; let fl = r.u(); let p = r.pts(n, fl); let n = p.len();
    let mut ty: Vec<u8> = vec![];
    if fl & 0x1000 != 0 { while ty.len() < n && r.left() >= 2 { let c = r.take(2); let (k, t) = (c[0] & 0x3f, c[1]); if k == 0 { break; } for _ in 0..k { ty.push(t); } } } else { ty.extend_from_slice(r.take(n)); }
    r.o = r.o.min(r.b.len()).div_ceil(4) * 4;
    let mut o = vec![]; let mut i = 0; let mut shut = false;
    while i < n.min(ty.len()) {
        let mut last = ty[i];
        match last & 7 { 0 => o.push(Seg::M(p[i])), 3 if i + 2 < n.min(ty.len()) => { o.push(Seg::C(p[i], p[i + 1], p[i + 2])); i += 2; last = ty[i]; } _ => o.push(if shut { Seg::M(p[i]) } else { Seg::L(p[i]) }) }
        shut = last & 0x80 != 0; if shut { o.push(Seg::Z); }
        i += 1;
    }
    (o, fl & 0x2000 == 0)
}
fn mix(a: u32, b: u32, t: f64) -> u32 { let mut o = 0; for s in [0, 8, 16, 24] { let (x, y) = ((a >> s & 255) as f64, (b >> s & 255) as f64); o |= ((x + (y - x) * t).round().clamp(0.0, 255.0) as u32) << s; } o }   // 2 つの色の間
fn read_brush(r: &mut Rd, cv: &Caps, depth: u32) -> Option<Brush> {   // ブラシの物
    r.u();
    match r.u() {
        0 => Some(Brush::Solid(r.u())),
        1 => Some(Brush::Hatch(r.u(), r.u(), r.u())),
        2 => { let fl = r.u(); let wrap = r.u(); let m = if fl & 2 != 0 { r.mat() } else { ID }; Some(Brush::Image(Rc::new(read_image(r, cv, depth)?), wrap, m)) }
        k @ (3 | 4) => {
            let fl = r.u(); let wrap = r.u(); let linear = k == 4;
            let mut g = Grad { linear, wrap, rect: [0.0; 4], center: (0.0, 0.0), stops: vec![], around: vec![], edge: vec![], smooth: false, focus: (0.0, 0.0), m: ID };
            let (a, b);
            if linear { g.rect = r.rect(false); a = r.u(); b = r.u(); r.u(); r.u(); }
            else {
                b = r.u(); g.center = (r.f(), r.f()); let n = r.count(4); g.around = (0..n).map(|_| r.u()).collect(); a = g.around.first().copied().unwrap_or(b);
                if fl & 1 != 0 { let n = r.u() as usize; let at = r.o; g.edge = read_path(r).0; r.jump(at, n); } else { let n = r.count(8); g.edge = poly_path(&r.pts(n, 0), true); }
                g.smooth = g.edge.iter().any(|s| matches!(s, Seg::C(..))) && !g.edge.iter().any(|s| matches!(s, Seg::L(_)));
            }
            if fl & 2 != 0 { g.m = r.mat(); }
            if fl & 4 != 0 { let n = r.count(8); let p: Vec<f64> = (0..n).map(|_| r.f()).collect(); g.stops = p.into_iter().map(|p| (p, r.u())).collect(); }
            else if fl & 0x18 != 0 { let n = r.count(8); let p: Vec<f64> = (0..n).map(|_| r.f()).collect(); g.stops = p.into_iter().map(|p| { let t = r.f(); (p, mix(a, b, t)) }).collect(); }
            if g.stops.is_empty() { g.stops = vec![(0.0, a), (1.0, b)]; }
            if fl & 0x40 != 0 && !linear { r.u(); g.focus = (r.f(), r.f()); }
            Some(Brush::Grad(Box::new(g)))
        }
        _ => None,
    }
}
fn read_cap(r: &mut Rd) -> Option<Cap> {   // 線の端の物 (0 = 形つき、1 = 矢印)
    r.u();
    if r.u() == 1 {
        let (w, h, inset, fill) = (r.f(), r.f(), r.f(), r.u() != 0); for _ in 0..4 { r.u(); } let s = r.f();
        let d = if fill { vec![Seg::M((0.0, 0.0)), Seg::L((-w / 2.0, -h)), Seg::L((0.0, inset - h)), Seg::L((w / 2.0, -h)), Seg::Z] } else { vec![Seg::M((-w / 2.0, -h)), Seg::L((0.0, 0.0)), Seg::L((w / 2.0, -h))] };
        return Some(Cap { fill, d, inset: if fill { (h - inset).max(0.0) } else { 0.0 }, scale: if s > 0.0 { s } else { 1.0 } });
    }
    let fl = r.u(); r.u(); let inset = r.f(); for _ in 0..4 { r.u(); } let s = r.f(); for _ in 0..4 { r.u(); }
    if fl & 3 == 0 { return None; }
    r.u(); let (d, _) = read_path(r);
    Some(Cap { fill: fl & 1 != 0, d, inset: inset.clamp(0.0, 100.0), scale: if s > 0.0 { s } else { 1.0 } })
}
fn std_cap(k: u32) -> Option<Cap> {   // はじめから有る線の端 (三角・四角・丸・ひし形・矢印)
    let c = |d, inset| Some(Cap { fill: true, d, inset, scale: 1.0 });
    match k { 3 => c(vec![Seg::M((-0.5, 0.0)), Seg::L((0.0, 0.5)), Seg::L((0.5, 0.0)), Seg::Z], 0.0), 0x11 => c(rect_path(-0.72, -0.72, 0.72, 0.72), 0.0), 0x12 => c(ellipse_path(-1.0, -1.0, 1.0, 1.0), 0.0),
        0x13 => c(vec![Seg::M((0.0, 1.0)), Seg::L((-1.0, 0.0)), Seg::L((0.0, -1.0)), Seg::L((1.0, 0.0)), Seg::Z], 0.0), 0x14 => c(vec![Seg::M((0.0, 0.0)), Seg::L((-1.0, -1.73)), Seg::L((1.0, -1.73)), Seg::Z], 1.0), _ => None }
}
fn read_pen(r: &mut Rd, cv: &Caps, depth: u32) -> Option<Pen> {   // ペンの物
    r.u(); r.u(); let fl = r.u(); let unit = r.u(); let width = r.f();
    let mut p = Pen { unit, width, m: ID, start: 0, end: 0, join: 0, miter: 10.0, style: 0, dash_cap: 0, off: 0.0, dash: vec![], caps: [None, None], brush: Rc::new(Brush::Solid(0xff000000)) };
    if fl & 1 != 0 { p.m = r.mat(); } if fl & 2 != 0 { p.start = r.u(); } if fl & 4 != 0 { p.end = r.u(); } if fl & 8 != 0 { p.join = r.u(); } if fl & 0x10 != 0 { p.miter = r.f(); }
    if fl & 0x20 != 0 { p.style = r.u(); } if fl & 0x40 != 0 { p.dash_cap = r.u(); } if fl & 0x80 != 0 { p.off = r.f(); }
    if fl & 0x100 != 0 { let n = r.count(4); p.dash = (0..n).map(|_| r.f().abs()).collect(); } if fl & 0x200 != 0 { r.u(); } if fl & 0x400 != 0 { let n = r.count(4); r.o += n * 4; }
    for (i, bit) in [0x800, 0x1000].into_iter().enumerate() { if fl & bit != 0 { let n = r.u() as usize; let at = r.o; p.caps[i] = read_cap(r).map(Rc::new); r.jump(at, n); } }
    for (i, k) in [p.start, p.end].into_iter().enumerate() { if p.caps[i].is_none() { p.caps[i] = std_cap(k).map(Rc::new); } }
    if p.dash.is_empty() { p.dash = match p.style { 1 => vec![3.0, 1.0], 2 => vec![1.0, 1.0], 3 => vec![3.0, 1.0, 1.0, 1.0], 4 => vec![3.0, 1.0, 1.0, 1.0, 1.0, 1.0], _ => vec![] }; }
    p.brush = Rc::new(read_brush(r, cv, depth)?);
    Some(p)
}
fn read_image(r: &mut Rd, cv: &Caps, depth: u32) -> Option<Img> {   // 画像の物 (1 = 画素か PNG など、2 = 図)
    r.u();
    if r.u() == 2 {
        r.u(); let n = r.u() as usize; let b = r.take(n).to_vec();
        let d = play(&b, Caps { records: cv.records / 4.0, parts: cv.parts / 4.0, pixels: cv.pixels / 4.0, bytes: cv.bytes / 4.0 }, depth + 1)?;
        return Some(Img { w: d.w, h: d.h, mime: "image/svg+xml", data: d.svg, ..Img::default() });
    }
    let (w, h, stride, fmt, kind) = (r.u() as usize, r.u() as usize, r.u() as i32 as i64, r.u(), r.u());
    let left = r.left();
    if kind == 1 { let b = r.take(left); let (mime, w, h) = sniff(b)?; if !(w >= 1.0 && h >= 1.0) { return None; } return Some(Img { w, h, mime, data: b.to_vec(), ..Img::default() }); }
    if w == 0 || h == 0 || w > 65535 || h > 65535 || (w * h) as f64 > cv.pixels { return None; }
    let bpp = (fmt >> 8 & 255) as usize; let mut pal = vec![];
    if fmt & 0x10000 != 0 { r.u(); let n = r.count(4).min(256); pal = (0..n).map(|_| r.u()).collect(); }
    let b = r.take(left); let st = stride.unsigned_abs() as usize; let mut o = Vec::with_capacity(w * h * 4);
    for y in 0..h {
        let line = b.get(y * st..).unwrap_or(&[]); let at = |i: usize| line.get(i).copied().unwrap_or(0);
        for x in 0..w {
            let c = match bpp { 1 => pal.get((at(x / 8) >> (7 - x % 8) & 1) as usize).copied().unwrap_or(0), 4 => pal.get((at(x / 2) >> (if x & 1 == 0 { 4 } else { 0 }) & 15) as usize).copied().unwrap_or(0), 8 => pal.get(at(x) as usize).copied().unwrap_or(0),
                16 => { let v = at(x * 2) as u32 | (at(x * 2 + 1) as u32) << 8; let k = |v: u32, m: u32| v * 255 / m;
                    match fmt & 255 { 6 => 0xff000000 | k(v >> 11, 31) << 16 | k(v >> 5 & 63, 63) << 8 | k(v & 31, 31), 7 => (if v & 0x8000 != 0 { 0xff000000 } else { 0 }) | k(v >> 10 & 31, 31) << 16 | k(v >> 5 & 31, 31) << 8 | k(v & 31, 31), _ => 0xff000000 | k(v >> 10 & 31, 31) << 16 | k(v >> 5 & 31, 31) << 8 | k(v & 31, 31) } }
                24 => 0xff000000 | (at(x * 3 + 2) as u32) << 16 | (at(x * 3 + 1) as u32) << 8 | at(x * 3) as u32,
                32 => { let v = u32at(line, x * 4); if fmt & 0x40000 == 0 { v | 0xff000000 } else if fmt & 0x80000 != 0 { let a = v >> 24; if a == 0 { 0 } else { let u = |s: u32| ((v >> s & 255) * 255 / a).min(255) << s; a << 24 | u(16) | u(8) | u(0) } } else { v } }
                _ => return None };
            o.extend_from_slice(&[(c >> 16) as u8, (c >> 8) as u8, c as u8, (c >> 24) as u8]);
        }
    }
    png(w, h, &o)
}
fn read_node(r: &mut Rd, left: &mut u32) -> Node {   // 領域の木
    if *left == 0 || r.left() < 4 { return Node::Empty; }
    *left -= 1;
    match r.u() { k @ 1..=5 => { let a = read_node(r, left); let b = read_node(r, left); Node::Op(k, Box::new(a), Box::new(b)) }
        0x10000000 => Node::Rect(r.rect(false)), 0x10000001 => { let n = r.u() as usize; let at = r.o; let (p, eo) = read_path(r); r.jump(at, n); Node::Path(p, eo) } 0x10000002 => Node::Empty, _ => Node::All }
}
fn curve(p: &[P], tension: f64, closed: bool) -> Path {   // 基本スプラインをベジェに
    let n = p.len(); if n < 2 { return vec![]; }
    let at = |i: i64| if closed { p[i.rem_euclid(n as i64) as usize] } else { p[i.clamp(0, n as i64 - 1) as usize] };
    let k = tension / 3.0; let mut o = vec![Seg::M(p[0])];
    for i in 0..(if closed { n } else { n - 1 }) as i64 {
        let (a, b, c, d) = (at(i - 1), at(i), at(i + 1), at(i + 2));
        o.push(Seg::C((b.0 + (c.0 - a.0) * k, b.1 + (c.1 - a.1) * k), (c.0 - (d.0 - b.0) * k, c.1 - (d.1 - b.1) * k), c));
    }
    if closed { o.push(Seg::Z); }
    o
}
fn pie(q: [f64; 4], start: f64, sweep: f64, wedge: bool) -> Path {   // 弧・扇形 (角は度、時計回り)
    let (rx, ry, cx, cy) = (q[2] / 2.0, q[3] / 2.0, q[0] + q[2] / 2.0, q[1] + q[3] / 2.0);
    if sweep.abs() >= 360.0 && wedge { return ellipse_path(q[0], q[1], q[0] + q[2], q[1] + q[3]); }
    // GDI+ の角は見たままの角なので、楕円の媒介変数に直す
    let par = |d: f64| { let a = d.to_radians(); let t = (rx * a.sin()).atan2(ry * a.cos()); t + ((a - t) / std::f64::consts::TAU).round() * std::f64::consts::TAU };
    let (a, b) = (par(start), par(start + sweep.clamp(-360.0, 360.0))); let mut o = vec![];
    if wedge { o.push(Seg::M((cx, cy))); }
    arc_segs(&mut o, cx, cy, rx, ry, a, b - a, if wedge { 1 } else { 0 }); if wedge { o.push(Seg::Z); }
    o
}

impl Plus {
    pub fn new(depth: u32) -> Plus { Plus { objs: vec![None; 64], st: State { world: ID, unit: 2, scale: 1.0, base: ID, clip: None }, saved: vec![], dpi: (96.0, 96.0), part: vec![], part_id: 0, depth } }   // はじめの状態
    fn per(&self, unit: u32) -> P {   // その単位の 1 が装置の何画素か
        let (x, y) = self.dpi;         match unit { 3 => (x / 72.0, y / 72.0), 4 => (x, y), 5 => (x / 300.0, y / 300.0), 6 => (x / 25.4, y / 25.4), _ => (1.0, 1.0) }
    }
    fn page(&self) -> Mat { let (x, y) = self.per(self.st.unit); Mat::new(x * self.st.scale, 0.0, 0.0, y * self.st.scale, 0.0, 0.0).then(self.st.base) }   // 紙の座標 → 装置の座標
    fn xf(&self) -> Mat { self.st.world.then(self.page()) }   // 世界の座標 → 装置の座標
    fn obj(&self, i: u32) -> Option<Obj> { self.objs.get((i & 255) as usize)?.clone() }   // 物を取り出す

    fn paint(&self, b: &Brush, cv: &mut Canvas) -> String {   // ブラシの塗りの値
        let m = self.xf();
        match b {
            Brush::Solid(c) => fill_of(*c),
            Brush::Hatch(k, f, g) => {
                // 53 種のうち、線の向きの近い 6 つにまとめる。点の割合 (6〜17) は 2 色を混ぜた色
                if (6..=17).contains(k) { let t = [0.05, 0.1, 0.2, 0.25, 0.3, 0.4, 0.5, 0.6, 0.7, 0.75, 0.8, 0.9][*k as usize - 6]; return fill_of(mix(*g, *f, t)); }
                let kind = match k { 0 | 24 | 26 | 28 | 31 | 37 | 38 => 0, 1 | 25 | 27 | 29 | 30 => 1, 2 | 18 | 20 | 22 | 32 => 2, 3 | 19 | 21 | 23 | 33 => 3, 5 | 43 | 45 | 51 | 52 => 5, _ => 4 };
                let ((a, x), (c, y)) = (argb(*f), argb(*g)); if x < 0.01 { return fill_of(*g); }
                cv.paint_hatch(kind, &a, if y > 0.0 { Some(&c) } else { None })
            }
            Brush::Image(i, wrap, t) => cv.paint_image(i, &t.then(m), *wrap),
            Brush::Grad(g) if g.linear => {
                let r = g.rect; let spread = match g.wrap { 0 | 2 => "repeat", 4 => "pad", _ => "reflect" };
                let v: Vec<_> = g.stops.iter().map(|s| { let c = argb(s.1); (s.0, c.0, c.1) }).collect();
                cv.paint_linear((r[0], r[1]), (r[0] + r[2], r[1]), &g.m.then(m), spread, &Canvas::stops(&v))
            }
            Brush::Grad(g) => self.path_grad(g, &g.m.then(m), cv),
        }
    }
    /// 経路の色の移り変わり: 縁から中心へ。楕円は円の移り変わり、ほかは縁の辺ごとの三角形に割って直線の移り変わりで塗る
    fn path_grad(&self, g: &Grad, m: &Mat, cv: &mut Canvas) -> String {
        let mut e: Vec<P> = vec![]; let mut at = (0.0, 0.0);
        for s in &g.edge { match *s { Seg::M(a) | Seg::L(a) => { e.push(a); at = a; } Seg::C(a, b, c) => { for i in 1..=8 { let t = i as f64 / 8.0; let u = 1.0 - t; let f = |p: f64, q: f64, r: f64, s: f64| u * u * u * p + 3.0 * u * u * t * q + 3.0 * u * t * t * r + t * t * t * s; e.push((f(at.0, a.0, b.0, c.0), f(at.1, a.1, b.1, c.1))); } at = c; } Seg::Z => {} } }
        e.dedup(); if e.len() > 1 && e.first() == e.last() { e.pop(); }
        let last = g.stops.last().map_or(0xff000000, |s| s.1);
        if e.len() < 3 { return fill_of(last); }
        let r = e.iter().fold([f64::MAX, f64::MAX, f64::MIN, f64::MIN], |r, p| [r[0].min(p.0), r[1].min(p.1), r[2].max(p.0), r[3].max(p.1)]);
        let (rx, ry) = ((r[2] - r[0]) / 2.0, (r[3] - r[1]) / 2.0); if rx <= 0.0 || ry <= 0.0 { return fill_of(last); }
        let k = 1.0 - g.focus.0.min(g.focus.1).clamp(0.0, 0.99); let one = g.around.windows(2).all(|w| w[0] == w[1]);
        if (g.smooth || e.len() > 200) && one {
            let v: Vec<_> = g.stops.iter().rev().map(|s| { let c = argb(s.1); (1.0 - s.0 * k, c.0, c.1) }).collect(); let (cx, cy) = (r[0] + rx, r[1] + ry);
            let f = ((g.center.0 - cx) / rx, (g.center.1 - cy) / ry); let q = f.0.hypot(f.1); let f = if q > 0.98 { (f.0 / q * 0.98, f.1 / q * 0.98) } else { f };
            return cv.paint_radial(&Mat::new(rx, 0.0, 0.0, ry, cx, cy).then(*m), f, &Canvas::stops(&v));
        }
        let c = g.center; let n = e.len(); let mut tiles = vec![]; let first = g.stops[0].1;
        for i in 0..n {
            let (a, b) = (e[i], e[(i + 1) % n]); let (dx, dy) = (b.0 - a.0, b.1 - a.1); let q = dx * dx + dy * dy; if q == 0.0 { continue; }
            let t = ((c.0 - a.0) * dx + (c.1 - a.1) * dy) / q; let foot = (a.0 + dx * t, a.1 + dy * t); if (foot.0 - c.0).hypot(foot.1 - c.1) < 1e-9 { continue; }
            let col = |j: usize| g.around.get(j).or(g.around.last()).copied().unwrap_or(first); let side = if one { first } else { mix(col(i), col((i + 1) % n), 0.5) };
            let v: Vec<_> = g.stops.iter().map(|s| { let x = argb(if s.0 == 0.0 { side } else { s.1 }); (s.0 * k, x.0, x.1) }).collect();
            let id = cv.linear_def(foot, c, &ID, "pad", &Canvas::stops(&v)); tiles.push((id, vec![Seg::M(a), Seg::L(b), Seg::L(c), Seg::Z]));
        }
        cv.paint_tiles(r, m, &tiles, rx.min(ry) / 200.0)
    }
    fn fill(&self, p: &[Seg], eo: bool, brush: u32, solid: bool, cv: &mut Canvas) {   // 世界の座標の形を塗る
        let f = if solid { fill_of(brush) } else { match self.obj(brush) { Some(Obj::Brush(b)) => self.paint(&b, cv), _ => return } };
        cv.path(&map_path(p, &self.xf()), eo, Some(&f), None, self.st.clip, "");
    }
    fn line(&self, p: &[Seg], pen: u32, cv: &mut Canvas) {   // 世界の座標の形に線を引く
        let Some(Obj::Pen(n)) = self.obj(pen) else { return };
        let m = self.xf(); let k = if n.unit == 0 { m.scale() } else { let q = self.per(n.unit); (q.0 * q.1).abs().sqrt() * if n.unit == 2 { 1.0 } else { self.st.scale } } * if n.m == ID { 1.0 } else { n.m.scale() };
        let w = (n.width * k).max(cv.unit * if n.width == 0.0 { 1.0 } else { 0.5 });
        let f = self.paint(&n.brush, cv); let paint = f.replace("fill-opacity", "stroke-opacity");
        let dash: Vec<f64> = n.dash.iter().map(|v| v * w).collect(); let dashed = dash.iter().sum::<f64>() > 0.0;
        let cap = if dashed { if n.dash_cap == 2 { 1 } else { 0 } } else { match n.end { 2 => 1, 1 => 2, _ => 0 } };
        let s = Stroke { paint: paint.clone(), width: w, dash: if dashed { dash } else { vec![] }, dash_off: n.off * w, cap, join: match n.join { 1 => 2, 2 => 1, _ => 0 }, miter: n.miter };
        let mut q = map_path(p, &m); let mut ends = vec![];
        if n.caps.iter().any(|c| c.is_some()) { ends = trim(&mut q, &n.caps, w); }
        cv.path(&q, false, None, Some(&s), self.st.clip, "");
        for (at, dir, i) in ends {
            let Some(c) = &n.caps[i] else { continue }; let z = w * c.scale;
            let t = Mat::new(dir.1 * z, -dir.0 * z, dir.0 * z, dir.1 * z, at.0, at.1); let d = map_path(&c.d, &t);
            if c.fill { cv.path(&d, false, Some(&f), None, self.st.clip, ""); } else { cv.path(&d, false, None, Some(&Stroke { dash: vec![], cap: 0, join: 0, ..s.clone() }), self.st.clip, ""); }
        }
    }
    fn node_clip(&self, n: &Node, m: &Mat, cv: &mut Canvas) -> Option<usize> {   // 領域の木を切り抜きに
        match n {
            Node::All => None, Node::Empty => cv.clip_and(None, &[], false), Node::Rect(r) => cv.clip_and(None, &map_path(&rect_path(r[0], r[1], r[0] + r[2], r[1] + r[3]), m), false),
            Node::Path(p, eo) => cv.clip_and(None, &map_path(p, m), *eo),
            Node::Op(k, a, b) => {
                let shape = |n: &Node| match n { Node::Rect(r) => Some(map_path(&rect_path(r[0], r[1], r[0] + r[2], r[1] + r[3]), m)), Node::Path(p, _) => Some(map_path(p, m)), _ => None };
                match k { 1 => { let (x, y) = (self.node_clip(a, m, cv), self.node_clip(b, m, cv)); cv.clip_both(x, y) }
                    2 => { let (x, y) = (self.node_clip(a, m, cv), self.node_clip(b, m, cv)); cv.clip_either(x, y) }
                    3 => match (shape(a), shape(b)) { (Some(mut p), Some(q)) => { p.extend(q); cv.clip_and(None, &p, true) } _ => { let (x, y) = (self.node_clip(a, m, cv), self.node_clip(b, m, cv)); cv.clip_either(x, y) } },
                    _ => { let (a, b) = if *k == 4 { (a, b) } else { (b, a) }; let x = self.node_clip(a, m, cv); match shape(b) { Some(q) => cv.clip_not(x, &q), None => x } } }
            }
        }
    }
    fn set_clip(&mut self, mode: u32, new: Option<usize>, p: Option<&[Seg]>, cv: &mut Canvas) {   // 切り抜きを変える (0 置き換え・1 重なり・2 合わせ・3 排他・4 除く・5 逆に除く)
        let c = self.st.clip;
        self.st.clip = match mode { 0 => new, 1 => cv.clip_both(c, new), 2 => cv.clip_either(c, new), 4 => match p { Some(p) => cv.clip_not(c, p), None => c }, _ => new };
    }
    fn draw_text(&self, text: &str, at: [f64; 4], f: &Face, form: Option<&Format>, paint: String, cv: &mut Canvas) {   // DrawString (四角の中に並べる)
        let m = self.xf(); let per = self.per(f.unit).1; let page = self.per(self.st.unit).1;   // 紙の倍率は文字にもかかる (Office の書き出しと EMF の側の文字の大きさで確かめた)
        let em = if f.unit <= 1 { f.em } else { f.em * if f.unit == 2 { 1.0 } else { per } / page }; if !(em > 0.0) { return; }
        let ja = ja_font(&f.name); let (asc, lh) = if ja { (0.86, 1.0) } else { (0.905, 1.15) }; let lead = form.map_or(1.0 / 6.0, |f| f.lead) * em; let fl = form.map_or(0, |f| f.flags);
        let vert = fl & 2 != 0; let (w, h) = if vert { (at[3], at[2]) } else { (at[2], at[3]) };
        let track = form.map_or(1.03, |f| f.track); let width = |s: &str| s.chars().map(est).sum::<f64>() * em;
        let mut lines: Vec<String> = vec![];
        for l in text.replace("\r\n", "\n").split(['\n', '\r']) {
            if fl & 0x1000 != 0 || w <= 0.0 || h < em * lh * 1.8 || width(l) <= w * 1.1 { lines.push(l.into()); continue; }
            let mut cur = String::new();   // 幅に入る所で折る (空白か、全角の字の後)
            for word in l.split_inclusive(|c: char| c == ' ' || wide(c)) { if !cur.is_empty() && width(&cur) + width(word.trim_end()) > w - lead * 2.0 { lines.push(std::mem::take(&mut cur)); } cur.push_str(word); }
            lines.push(cur);
        }
        let mut al = form.map_or(0, |f| f.align); if fl & 1 != 0 { al = 2 - al.min(2); }
        let total = lines.len() as f64 * em * lh; let y0 = match form.map_or(0, |f| f.line) { 1 => (h - total) / 2.0, 2 => h - total, _ => 0.0 };
        let x = match al { 1 => w / 2.0, 2 => w - lead, _ => lead };
        let org = if vert { Mat::new(0.0, 1.0, -1.0, 0.0, at[0] + at[2], at[1]) } else { Mat::shift(at[0], at[1]) }.then(m); let k = org.sy(); if !(k > 0.0) { return; }
        for (i, l) in lines.iter().enumerate() {
            let xs = if (track - 1.03).abs() > 0.01 && al == 0 { let mut p = 0.0; Some(l.chars().map(|c| { let q = p; p += est(c) * em * (track - 0.03) * k; q }).collect()) } else { None };
            cv.text(&TextRun { m: Mat::new(1.0 / k, 0.0, 0.0, 1.0 / k, x, y0 + (i as f64 * lh + asc) * em).then(org), size: em * k, family: &f.name, weight: if f.style & 1 != 0 { 700 } else { 400 }, italic: f.style & 2 != 0,
                underline: f.style & 4 != 0, strike: f.style & 8 != 0, paint: paint.clone(), text: l.trim_end(), xs, upright: false, anchor: if l.chars().any(rtl) && al != 1 { 2 - al.min(2) as u8 } else { al.min(2) as u8 }, rtl: l.chars().any(rtl), fit: 0.0 }, self.st.clip, "");
        }
    }
    fn text_paint(&self, b: u32, solid: bool, cv: &mut Canvas) -> Option<String> { if solid { return Some(fill_of(b)); } match self.obj(b) { Some(Obj::Brush(b)) => Some(self.paint(&b, cv)), _ => None } }   // 文字の塗り

    fn load(&mut self, id: u32, d: &[u8], g: &mut Gdi) {   // 物の記録
        let caps = g.cv.caps; let mut r = Rd { b: d, o: 0 }; let kind = id >> 8 & 0x7f;
        let o = match kind {
            1 => read_brush(&mut r, &caps, self.depth).map(|b| Obj::Brush(Rc::new(b))), 2 => read_pen(&mut r, &caps, self.depth).map(|b| Obj::Pen(Rc::new(b))), 3 => Some(Obj::Path(Rc::new(read_path(&mut r)))),
            4 => { r.u(); let mut n = r.u().saturating_add(1).min(1000); Some(Obj::Region(Rc::new(read_node(&mut r, &mut n)))) }
            5 => read_image(&mut r, &caps, self.depth).map(|b| Obj::Image(Rc::new(b))),
            6 => { r.u(); let (em, unit, style) = (r.f(), r.u(), r.u()); r.u(); let n = r.u() as usize; Some(Obj::Font(Rc::new(Face { em, unit, style, name: text16(r.take(n.saturating_mul(2))) }))) }
            7 => { r.u(); let flags = r.u(); r.u(); let (align, line) = (r.u(), r.u()); for _ in 0..4 { r.u(); } let lead = r.f(); r.f(); let track = r.f(); Some(Obj::Format(Rc::new(Format { flags, align, line, lead: lead.clamp(0.0, 10.0), track: if track > 0.0 { track } else { 1.03 } }))) }
            _ => None,   // 画像の色の直し (8) と線の端 (9。ペンの中に写しが入っている) は使わない
        };
        if o.is_none() && kind < 8 { self.miss(0x4008, g); }
        if let Some(s) = self.objs.get_mut((id & 255) as usize) { *s = o; }
    }
    fn miss(&self, t: u32, g: &mut Gdi) { if g.skipped.len() < 1000 && !g.skipped.contains(&t) { g.skipped.push(t); } }   // 描かなかった命令を覚える

    /// 注釈 1 つに入った EMF+ の命令を順に実行する。返り値: この後の EMF の命令を描くか (GetDC で終わったとき)
    pub fn play(&mut self, b: &[u8], g: &mut Gdi) -> bool {
        let mut p = 0usize; let mut dc = false;
        while p + 12 <= b.len() && !g.cv.full {
            let (t, fl, size, n) = (u16at(b, p), u16at(b, p + 2), u32at(b, p + 4) as usize, u32at(b, p + 8) as usize);
            if size < 12 || size > b.len() - p { break; }
            let d = &b[p + 12..(p + 12).saturating_add(n).min(p + size)]; p += size;
            dc = t == 0x4004;
            if t == 0x4008 && fl & 0x8000 != 0 {   // いくつかの記録に分けた大きな物 (はじめの 4 バイトは全体の長さ)
                if self.part_id != fl { self.part.clear(); self.part_id = fl; }
                self.part.extend_from_slice(d.get(4..).unwrap_or(&[]));
                if self.part.len() >= u32at(d, 0) as usize { let v = std::mem::take(&mut self.part); self.part_id = 0; self.load(fl & 0x7fff, &v, g); }
                continue;
            }
            self.rec(t, fl, d, g);
        }
        dc
    }
    fn rec(&mut self, t: u32, fl: u32, d: &[u8], g: &mut Gdi) {   // EMF+ の命令 1 つ
        let mut r = Rd { b: d, o: 0 }; let short = fl & 0x4000 != 0; let solid = fl & 0x8000 != 0; let post = fl & 0x2000 != 0; let cv = &mut g.cv; let id = fl & 255;
        let rp = |q: [f64; 4]| rect_path(q[0], q[1], q[0] + q[2], q[1] + q[3]); let el = |q: [f64; 4]| ellipse_path(q[0], q[1], q[0] + q[2], q[1] + q[3]);
        match t {
            0x4001 => { r.u(); r.u(); let (x, y) = (r.u() as f64, r.u() as f64); if x > 0.0 && y > 0.0 { self.dpi = (x, y); } }
            0x4002..=0x4007 | 0x401d..=0x4024 => {}
            0x4008 => self.load(fl, d, g),
            0x4009 => { let c = r.u(); if c >> 24 != 0 { cv.path(&rect_path(-1e5, -1e5, 1e5, 1e5), false, Some(&fill_of(c)), None, self.st.clip, ""); if self.st.clip.is_none() { cv.bounds = None; } } }
            0x400a => { let b = r.u(); let n = r.count(if short { 8 } else { 16 }); for _ in 0..n { let q = r.rect(short); self.fill(&rp(q), false, b, solid, cv); } }
            0x400b => { let n = r.count(if short { 8 } else { 16 }); for _ in 0..n { let q = r.rect(short); self.line(&rp(q), id, cv); } }
            0x400c => { let b = r.u(); let n = r.u() as usize; let q = r.pts(n, fl); self.fill(&poly_path(&q, true), true, b, solid, cv); }
            0x400d => { let n = r.u() as usize; let q = r.pts(n, fl); self.line(&poly_path(&q, post), id, cv); }
            0x400e => { let b = r.u(); let q = r.rect(short); self.fill(&el(q), false, b, solid, cv); } 0x400f => { let q = r.rect(short); self.line(&el(q), id, cv); }
            0x4010 => { let b = r.u(); let (a, s) = (r.f(), r.f()); let q = r.rect(short); self.fill(&pie(q, a, s, true), false, b, solid, cv); }
            0x4011 | 0x4012 => { let (a, s) = (r.f(), r.f()); let q = r.rect(short); self.line(&pie(q, a, s, t == 0x4011), id, cv); }
            0x4013 => { let b = r.u(); let Some(Obj::Region(n)) = self.obj(id) else { return }; let m = self.xf(); let c = self.node_clip(&n, &m, cv);
                let clip = cv.clip_both(self.st.clip, c); let Some(f) = self.text_paint(b, solid, cv) else { return; }; let keep = cv.bounds; cv.path(&rect_path(-1e5, -1e5, 1e5, 1e5), false, Some(&f), None, clip, ""); cv.bounds = keep; }
            0x4014 => { let b = r.u(); if let Some(Obj::Path(q)) = self.obj(id) { self.fill(&q.0, q.1, b, solid, cv); } } 0x4015 => { let b = r.u(); if let Some(Obj::Path(q)) = self.obj(id) { self.line(&q.0, b, cv); } }
            0x4016 => { let b = r.u(); let k = r.f(); let n = r.u() as usize; let q = r.pts(n, fl); self.fill(&curve(&q, k, true), !post, b, solid, cv); }
            0x4017 => { let k = r.f(); let n = r.u() as usize; let q = r.pts(n, fl); self.line(&curve(&q, k, true), id, cv); }
            0x4018 => { let k = r.f(); let (o, s, n) = (r.u() as usize, r.u() as usize, r.u() as usize); let q = r.pts(n, fl); let c = curve(&q, k, false); if q.is_empty() || o >= c.len() { return; }
                let e = o.saturating_add(s).min(c.len() - 1).max(o); let mut v = vec![Seg::M(q[o.min(q.len() - 1)])]; v.extend_from_slice(&c[o + 1..e + 1]); self.line(&v, id, cv); }
            0x4019 => { let n = r.u() as usize; let q = r.pts(n, fl); self.line(&bezier_path(&q), id, cv); }
            0x401a | 0x401b => {
                r.u(); r.u(); let s = r.rect(false); let Some(Obj::Image(i)) = self.obj(id) else { return self.miss(t, g) };
                let (a, b, c) = if t == 0x401a { let q = r.rect(short); ((q[0], q[1]), (q[0] + q[2], q[1]), (q[0], q[1] + q[3])) } else { let n = r.u() as usize; let q = r.pts(n, fl); if q.len() < 3 { return; } (q[0], q[1], q[2]) };
                let mut s = s; if i.mime == "image/svg+xml" || s[2] == 0.0 || s[3] == 0.0 { s = [0.0, 0.0, i.w, i.h]; }
                let (mut a, mut b, mut c) = (a, b, c);
                if s[2] < 0.0 { s[0] += s[2]; s[2] = -s[2]; let v = (b.0 - a.0, b.1 - a.1); c = (c.0 + v.0, c.1 + v.1); std::mem::swap(&mut a, &mut b); }
                if s[3] < 0.0 { s[1] += s[3]; s[3] = -s[3]; let v = (c.0 - a.0, c.1 - a.1); b = (b.0 + v.0, b.1 + v.1); std::mem::swap(&mut a, &mut c); }
                let m = Mat::new((b.0 - a.0) / s[2], (b.1 - a.1) / s[2], (c.0 - a.0) / s[3], (c.1 - a.1) / s[3], a.0, a.1).then(self.xf());
                cv.image(&i, s, &m, 1.0, false, self.st.clip, "");
            }
            0x401c => {
                let b = r.u(); let form = r.u(); let n = r.u() as usize; let q = r.rect(false); let s = text16(r.take(n.saturating_mul(2)));
                let Some(Obj::Font(f)) = self.obj(id) else { return self.miss(t, g) }; let Some(p) = self.text_paint(b, solid, cv) else { return };
                let form = match self.obj(form) { Some(Obj::Format(f)) if form < 64 => Some(f), _ => None }; self.draw_text(&s, q, &f, form.as_deref(), p, cv);
            }
            0x4036 => {
                let b = r.u(); let (o, has, n) = (r.u(), r.u(), r.u() as usize); if o & 1 == 0 { g.glyphs = true; return self.miss(t, g); }
                let s = text16(r.take(n.saturating_mul(2))); let c = s.chars().count(); let q = r.pts(if o & 4 != 0 { 1 } else { c }, 0); let m = if has != 0 { r.mat() } else { ID };
                let Some(Obj::Font(f)) = self.obj(id) else { return self.miss(t, g) }; let Some(p) = self.text_paint(b, solid, cv) else { return }; if q.is_empty() { return; }
                let per = if f.unit <= 1 { 1.0 } else { self.per(f.unit).1 / self.per(self.st.unit).1 }; let em = f.em * per; let x = self.xf(); let k = x.sy(); if !(em > 0.0 && k > 0.0) { return; }
                let row = q.len() == c && q.iter().all(|v| v.1 == q[0].1) && m == ID; let one = |cv: &mut Canvas, at: P, s: &str, xs: Option<Vec<f64>>| cv.text(&TextRun { m: Mat::new(1.0 / k, 0.0, 0.0, 1.0 / k, 0.0, 0.0).then(m).then(Mat::shift(at.0, at.1)).then(x), size: em * k, family: &f.name,
                    weight: if f.style & 1 != 0 { 700 } else { 400 }, italic: f.style & 2 != 0, underline: f.style & 4 != 0, strike: f.style & 8 != 0, paint: p.clone(), text: s, xs, upright: false, anchor: 0, rtl: false, fit: 0.0 }, self.st.clip, "");
                if row { let xs = q.iter().map(|v| (v.0 - q[0].0) * k).collect(); one(cv, q[0], &s, Some(xs)); } else if q.len() == c { for (ch, at) in s.chars().zip(&q) { one(cv, *at, &ch.to_string(), None); } } else { one(cv, q[0], &s, None); }
            }
            0x4025 => { let k = r.u(); if self.saved.len() < 4096 { self.saved.push((k, self.st.clone())); } }
            0x4026 | 0x4029 => { let k = r.u(); if let Some(i) = self.saved.iter().rposition(|s| s.0 == k) { self.st = self.saved[i].1.clone(); self.saved.truncate(i); } }
            0x4027 | 0x4028 => {
                let (q, s) = if t == 0x4027 { (r.rect(false), r.rect(false)) } else { ([0.0, 0.0, 1.0, 1.0], [0.0, 0.0, 1.0, 1.0]) }; let k = r.u(); if self.saved.len() < 4096 { self.saved.push((k, self.st.clone())); }
                let mut m = self.xf(); if t == 0x4027 && s[2] != 0.0 && s[3] != 0.0 { let u = self.per(fl & 255); let (a, b) = (q[2] / s[2] / u.0, q[3] / s[3] / u.1); m = Mat::new(a, 0.0, 0.0, b, q[0] - s[0] * a, q[1] - s[1] * b).then(m); }
                self.st = State { world: ID, unit: 2, scale: 1.0, base: m, clip: self.st.clip };
            }
            0x402a => { let m = r.mat(); if m.finite() { self.st.world = m; } } 0x402b => self.st.world = ID,
            0x402c..=0x402f => { let m = match t { 0x402c => r.mat(), 0x402d => { let x = r.f(); Mat::shift(x, r.f()) } 0x402e => { let x = r.f(); Mat::new(x, 0.0, 0.0, r.f(), 0.0, 0.0) } _ => Mat::rot(r.f().to_radians()) };
                self.st.world = if post { self.st.world.then(m) } else { m.then(self.st.world) }; }
            0x4030 => { self.st.unit = fl & 255; let s = r.f(); self.st.scale = if s > 0.0 { s } else { 1.0 }; }
            0x4031 => self.st.clip = None,
            0x4032..=0x4034 => {
                let mode = fl >> 8 & 15; let m = self.xf();
                let (new, p) = match t { 0x4032 => { let p = map_path(&rp(r.rect(false)), &m); (cv.clip_and(None, &p, false), Some(p)) }
                    0x4033 => match self.obj(id) { Some(Obj::Path(q)) => { let p = map_path(&q.0, &m); (cv.clip_and(None, &p, q.1), Some(p)) } _ => return },
                    _ => match self.obj(id) { Some(Obj::Region(n)) => { let p = match &*n { Node::Rect(q) => Some(map_path(&rp(*q), &m)), Node::Path(q, _) => Some(map_path(q, &m)), _ => None }; (self.node_clip(&n, &m, cv), p) } _ => return } };
                self.set_clip(mode, new, p.as_deref(), cv);
            }
            0x4035 => { let q = (r.f(), r.f()); let m = self.xf(); self.st.clip = cv.clip_move(self.st.clip, m.a * q.0 + m.c * q.1, m.b * q.0 + m.d * q.1); }
            0x4038..=0x403a => {}
            _ => self.miss(t, g),
        }
    }
}
/// 開いた線の両端の位置と外向きの向きを調べ、端の形の分だけ線を短くする。返り値: (位置, 向き, 0 = 始め・1 = 終わり)
fn trim(p: &mut Path, caps: &[Option<Rc<Cap>>; 2], w: f64) -> Vec<(P, P, usize)> {
    let mut o = vec![]; let mut i = 0;
    let end = |s: &Seg| match *s { Seg::M(a) | Seg::L(a) | Seg::C(_, _, a) => a, Seg::Z => (0.0, 0.0) };
    while i < p.len() {
        let mut j = i + 1; while j < p.len() && !matches!(p[j], Seg::M(_)) { j += 1; }
        if j - i >= 2 && !p[i..j].contains(&Seg::Z) {
            let a = end(&p[i]); let b = match p[i + 1] { Seg::C(c, ..) if c != a => c, s => end(&s) }; let z = end(&p[j - 1]); let y = match p[j - 1] { Seg::C(_, c, _) if c != z => c, _ => end(&p[j - 2]) };
            let dir = |f: P, t: P| { let (x, y) = (t.0 - f.0, t.1 - f.1); let l = x.hypot(y); if l > 0.0 { Some(((x / l, y / l), l)) } else { None } };
            let one = j - i == 2;
            if let (Some(_), Some((d, l))) = (&caps[0], dir(b, a)) { o.push((a, d, 0)); let k = caps[0].as_ref().map_or(0.0, |c| c.inset * c.scale * w).min(l * if one { 0.45 } else { 0.9 }); p[i] = Seg::M((a.0 - d.0 * k, a.1 - d.1 * k)); }
            if let (Some(_), Some((d, l))) = (&caps[1], dir(y, z)) { o.push((z, d, 1)); let k = caps[1].as_ref().map_or(0.0, |c| c.inset * c.scale * w).min(l * if one { 0.45 } else { 0.9 }); let q = (z.0 - d.0 * k, z.1 - d.1 * k);
                p[j - 1] = match p[j - 1] { Seg::C(a, b, _) => Seg::C(a, b, q), _ => Seg::L(q) }; }
        }
        i = j;
    }
    o
}
