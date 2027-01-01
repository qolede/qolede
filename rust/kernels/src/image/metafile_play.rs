// 【追加 0.12401】単体の EMF・WMF のファイル (.emf・.wmf、gzip の .emz・.wmz を開いたもの) を SVG にする部品 (作者の依頼 2026-12-26)。
//   Windows の PlayEnhMetaFile・PlayMetaFile のように、装置の状態 (座標の換算・ペン・ブラシ・書体・切り抜き・経路) を持って命令を順に実行する。
//   一太郎・Office・Visio・DynaCAD に貼った図は metafile.rs のまま (試験で前と 1 文字も変えないと決めてある所。この部品は座標の換算から別)。
//   仕様は Microsoft の公開の仕様書 [MS-EMF]・[MS-WMF]・[MS-EMFPLUS]。EMF の注釈に入った EMF+ (GDI+) は metafile_plus.rs。
//   壊れた入力で止まらないように、範囲の外の読みは 0 にし、点・命令の数は記録の長さと上限で切る。
use crate::image::metafile_canvas::*;
use crate::{bytes, set_result};
use std::rc::Rc;

fn colorref(c: u32) -> String { format!("#{:02x}{:02x}{:02x}", c & 255, c >> 8 & 255, c >> 16 & 255) }   // COLORREF (BGR) を #rrggbb に
fn paint(c: u32) -> String { format!("=\"{}\"", colorref(c)) }   // COLORREF を塗りの値に

#[derive(Clone)]
pub(crate) enum Brush { Null, Solid(u32), Hatch(u32, u32), Tile(Rc<Img>) }   // 塗り方 (塗らない・単色・網掛け・模様の画像)
#[derive(Clone)]
struct Pen { style: u32, width: f64, brush: Brush, dash: Vec<f64> }   // ペン (型・太さ・塗り方・破線の並び)
#[derive(Clone)]
struct Font { h: f64, w: f64, esc: f64, weight: u32, italic: bool, under: bool, strike: bool, charset: u8, face: String }   // 書体 (高さ・幅・回転・太さ・斜体などと字体の名前)
#[derive(Clone)]
enum Obj { Pen(Pen), Brush(Brush), Font(Rc<Font>), Region(Rc<Path>), Other }

/// 装置の状態 (SaveDC・RestoreDC で控える分)
#[derive(Clone)]
struct Dc { world: Mat, mode: u32, wo: P, we: P, vo: P, ve: P, pen: Pen, brush: Brush, font: Rc<Font>, tc: u32, bc: u32, opaque: bool, align: u32, winding: bool,
    rop: u32, cur: P, miter: f64, clip: Option<usize>, cw: bool, extra: f64 }

pub(crate) struct Gdi { pub cv: Canvas, dc: Dc, saved: Vec<Dc>, objs: Vec<Option<Obj>>, rec: Option<Path>, path: Path,
    pub px_mm: P,   // 装置の 1 mm が何画素か
    pub skipped: Vec<u32>, pub glyphs: bool, wmf: bool }

fn stock(i: u32) -> Obj {   // はじめから有る道具 (GetStockObject)
    let pen = |c| Obj::Pen(Pen { style: 0, width: 0.0, brush: Brush::Solid(c), dash: vec![] });
    match i { 0 => Obj::Brush(Brush::Solid(0xffffff)), 1 => Obj::Brush(Brush::Solid(0xc0c0c0)), 2 => Obj::Brush(Brush::Solid(0x808080)), 3 => Obj::Brush(Brush::Solid(0x404040)),
        4 => Obj::Brush(Brush::Solid(0)), 5 => Obj::Brush(Brush::Null), 6 => pen(0xffffff), 7 => pen(0), 8 => Obj::Pen(Pen { style: 5, width: 0.0, brush: Brush::Null, dash: vec![] }),
        10..=17 => Obj::Font(Rc::new(Font { h: if matches!(i, 10 | 11 | 16) { -12.0 } else { -13.0 }, w: 0.0, esc: 0.0, weight: if i == 13 { 700 } else { 400 }, italic: false, under: false, strike: false, charset: 1,
            face: if matches!(i, 10 | 11 | 16) { "Courier New" } else { "Arial" }.into() })),
        18 => Obj::Brush(Brush::Solid(0xffffff)), 19 => pen(0), _ => Obj::Other }
}
fn blend_of(rop: u32) -> &'static str { match rop { 6 | 7 | 10 => "difference", 9 | 12 => "multiply", 15 | 14 => "screen", _ => "" } }   // 線・塗りの重ね方 (ROP2) を SVG の混ぜ方に

/// 記録の 1 つの文字の並び
struct Txt { at: P, opts: u32, rect: [f64; 4], text: String, dx: Option<Vec<f64>>, advanced: bool }

impl Gdi {
    pub fn new(cv: Canvas, px_mm: P) -> Gdi {   // はじめの状態
        let Obj::Font(font) = stock(13) else { unreachable!() };
        let dc = Dc { world: ID, mode: 1, wo: (0.0, 0.0), we: (1.0, 1.0), vo: (0.0, 0.0), ve: (1.0, 1.0), pen: Pen { style: 0, width: 0.0, brush: Brush::Solid(0), dash: vec![] },
            brush: Brush::Solid(0xffffff), font, tc: 0, bc: 0xffffff, opaque: true, align: 0, winding: false, rop: 13, cur: (0.0, 0.0), miter: 10.0, clip: None, cw: false, extra: 0.0 };
        Gdi { cv, dc, saved: vec![], objs: vec![], rec: None, path: vec![], px_mm, skipped: vec![], glyphs: false, wmf: false }
    }
    fn page(&self) -> Mat {   // 窓 (論理の座標) → 装置の座標
        let d = &self.dc;
        let (mut sx, mut sy) = (d.ve.0 / d.we.0, d.ve.1 / d.we.1);
        if d.mode == 7 { let m = sx.abs().min(sy.abs()); sx = m.copysign(sx); sy = m.copysign(sy); }
        if !sx.is_finite() || sx == 0.0 { sx = 1.0; } if !sy.is_finite() || sy == 0.0 { sy = 1.0; }
        Mat::new(sx, 0.0, 0.0, sy, d.vo.0 - d.wo.0 * sx, d.vo.1 - d.wo.1 * sy)
    }
    fn xf(&self) -> Mat { self.dc.world.then(self.page()) }   // 論理の座標 → 装置の座標
    fn map_mode(&mut self, m: u32) {   // SetMapMode
        let (x, y) = self.px_mm;
        let k = match m { 2 => 0.1, 3 => 0.01, 4 => 0.254, 5 => 0.0254, 6 => 25.4 / 1440.0, 7 => 0.1, _ => 0.0 };
        self.dc.mode = m;
        if m == 1 { self.dc.we = (1.0, 1.0); self.dc.ve = (1.0, 1.0); } else if k > 0.0 { self.dc.we = (1.0, 1.0); self.dc.ve = (x * k, -y * k); }
    }
    fn free_map(&self) -> bool { self.dc.mode >= 7 }   // 窓と表示域の大きさを変えられる方式か
    fn save(&mut self) { if self.saved.len() < 4096 { self.saved.push(self.dc.clone()); } }   // SaveDC
    fn restore(&mut self, n: i32) {   // RestoreDC (負 = いくつ前、正 = 何番目)
        let at = if n < 0 { self.saved.len() as i64 + n as i64 } else { n as i64 - 1 };
        if at >= 0 && (at as usize) < self.saved.len() { self.dc = self.saved[at as usize].clone(); self.saved.truncate(at as usize); }
    }
    fn set_obj(&mut self, i: usize, o: Obj) { if i < 65536 { while self.objs.len() <= i { self.objs.push(None); } self.objs[i] = Some(o); } }   // 道具の表に入れる
    fn add_obj(&mut self, o: Obj) { let i = self.objs.iter().position(|x| x.is_none()).unwrap_or(self.objs.len()); self.set_obj(i, o); }   // WMF: 空いている一番前に入れる
    fn get_obj(&self, i: u32) -> Option<Obj> { if i & 0x80000000 != 0 { Some(stock(i & 0x7fffffff)) } else { self.objs.get(i as usize)?.clone() } }   // 道具を取り出す
    fn select(&mut self, i: u32) { match self.get_obj(i) { Some(Obj::Pen(p)) => self.dc.pen = p, Some(Obj::Brush(b)) => self.dc.brush = b, Some(Obj::Font(f)) => self.dc.font = f,   // 番号 i の物 (ペン・ブラシ・書体など) を選ぶ
        Some(Obj::Region(r)) => { self.dc.clip = None; self.dc.clip = self.cv.clip_and(None, &r.clone(), false); } _ => {} } }   // SelectObject
    fn skip(&mut self, t: u32) { if self.skipped.len() < 1000 && !self.skipped.contains(&t) { self.skipped.push(t); } }   // 描かなかった命令を覚える

    fn brush_paint(&mut self, b: &Brush) -> Option<String> {   // ブラシの塗りの値 (空のブラシは None)
        Some(match b {
            Brush::Null => return None, Brush::Solid(c) => paint(*c),
            Brush::Hatch(k, c) => { let back = if self.dc.opaque { Some(colorref(self.dc.bc)) } else { None }; self.cv.paint_hatch(*k, &colorref(*c), back.as_deref()) }
            Brush::Tile(i) => { let u = self.cv.unit; self.cv.paint_image(i, &Mat::new(u, 0.0, 0.0, u, 0.0, 0.0), 0) }
        })
    }
    fn stroke(&mut self) -> Option<Stroke> {   // 今のペンの引き方
        let p = self.dc.pen.clone();
        let kind = p.style & 15;
        if kind == 5 { return None; }
        let paint = match self.dc.rop { 1 => paint(0), 16 | 6 => paint(0xffffff), _ => self.brush_paint(&p.brush)? };
        let geo = p.style & 0x10000 != 0; let u = self.cv.unit;
        let w = p.width.abs() * self.xf().scale();
        let thin = w <= u * 1.01 && (!geo || p.width == 0.0);
        let w = if thin { u } else { w.max(u * 0.25) };
        let d: &[f64] = match (kind, thin) {
            (1, true) => &[18.0, 6.0], (2, true) => &[3.0, 3.0], (3, true) => &[9.0, 6.0, 3.0, 6.0], (4, true) => &[9.0, 3.0, 3.0, 3.0, 3.0, 3.0],
            (1, _) => &[3.0, 1.0], (2, _) => &[1.0, 1.0], (3, _) => &[3.0, 1.0, 1.0, 1.0], (4, _) => &[3.0, 1.0, 1.0, 1.0, 1.0, 1.0], (8, _) => &[1.0, 1.0], _ => &[] };
        let mut dash: Vec<f64> = d.iter().map(|v| v * w).collect();
        if kind == 7 { let k = if geo { self.xf().scale() } else { u }; dash = p.dash.iter().map(|v| v.abs() * k).collect(); }
        if dash.iter().sum::<f64>() <= 0.0 { dash.clear(); }
        let cap = if !dash.is_empty() || thin { 0 } else { match p.style >> 8 & 15 { 0 => 1, 1 => 2, _ => 0 } };
        let join = if thin { 1 } else { match p.style >> 12 & 15 { 0 => 1, 1 => 2, _ => 0 } };
        Some(Stroke { paint, width: w, dash, dash_off: 0.0, cap, join, miter: self.dc.miter })
    }
    fn fill(&mut self) -> Option<String> {   // 今のブラシの塗り
        match self.dc.rop { 1 => Some(paint(0)), 16 | 6 => Some(paint(0xffffff)), _ => { let b = self.dc.brush.clone(); self.brush_paint(&b) } }
    }
    /// 論理の座標の形を描く (経路の記録中なら足す)
    fn shape(&mut self, p: &[Seg], filled: bool, lined: bool) {
        let q = map_path(p, &self.xf());
        if let Some(r) = &mut self.rec { r.extend_from_slice(&q); return; }
        self.draw(&q, filled, lined);
    }
    fn draw(&mut self, q: &[Seg], filled: bool, lined: bool) {   // 装置の座標の形を今の道具で描く
        if self.dc.rop == 11 { return; }
        let f = if filled { self.fill() } else { None }; let s = if lined { self.stroke() } else { None };
        self.cv.path(q, !self.dc.winding, f.as_deref(), s.as_ref(), self.dc.clip, blend_of(self.dc.rop));
    }
    fn move_to(&mut self, p: P) { self.dc.cur = p; let q = self.xf().pt(p); if let Some(r) = &mut self.rec { r.push(Seg::M(q)); } }   // MoveToEx
    /// 今の位置から続ける線
    fn go_on(&mut self, segs: &[Seg], end: P) {
        let m = self.xf(); let from = m.pt(self.dc.cur); let q = map_path(segs, &m);
        self.dc.cur = end;
        if let Some(r) = &mut self.rec { if matches!(r.last(), None | Some(Seg::Z)) { r.push(Seg::M(from)); } r.extend_from_slice(&q); return; }
        let mut all = vec![Seg::M(from)]; all.extend(q);
        self.draw(&all, false, true);
    }
    /// 弧。kind: 0 弧・1 弦・2 扇形・3 今の位置から (ArcTo)
    fn arc(&mut self, b: [f64; 4], s: P, e: P, kind: u8) {
        let (cx, cy, rx, ry) = ((b[0] + b[2]) / 2.0, (b[1] + b[3]) / 2.0, (b[2] - b[0]).abs() / 2.0, (b[3] - b[1]).abs() / 2.0);
        if rx == 0.0 || ry == 0.0 { return; }
        let ang = |p: P| ((p.1 - cy) / ry).atan2((p.0 - cx) / rx);
        let (a, z) = (ang(s), ang(e)); let tau = std::f64::consts::TAU;
        // 見た目で反時計回り (y が下向きの座標では角が減る向き)。裏返しの座標では逆
        let up = self.dc.cw != (self.xf().det() < 0.0);
        let mut sw = if up { (z - a).rem_euclid(tau) } else { -(a - z).rem_euclid(tau) };
        if sw.abs() < 1e-9 { sw = if up { tau } else { -tau }; }
        let mut p = Vec::new();
        if kind == 2 { p.push(Seg::M((cx, cy))); }
        arc_segs(&mut p, cx, cy, rx, ry, a, sw, if kind >= 2 { 1 } else { 0 });
        if kind == 3 { let end = (cx + rx * (a + sw).cos(), cy + ry * (a + sw).sin()); self.go_on(&p, end); return; }
        if kind > 0 { p.push(Seg::Z); }
        self.shape(&p, kind > 0, true);
    }
    fn angle_arc(&mut self, c: P, r: f64, start: f64, sweep: f64) {   // AngleArc (角は反時計回りの度)
        let up = if self.xf().det() < 0.0 { 1.0 } else { -1.0 };
        let (a, s) = (up * start.to_radians(), up * sweep.clamp(-3600.0, 3600.0).to_radians());
        let mut p = Vec::new(); arc_segs(&mut p, c.0, c.1, r, r, a, s, 1);
        self.go_on(&p, (c.0 + r * (a + s).cos(), c.1 + r * (a + s).sin()));
    }
    fn round_rect(&mut self, b: [f64; 4], w: f64, h: f64) {   // 角の丸い四角
        let (l, t, r, bt) = (b[0].min(b[2]), b[1].min(b[3]), b[0].max(b[2]), b[1].max(b[3]));
        let (x, y) = ((w.abs() / 2.0).min((r - l) / 2.0), (h.abs() / 2.0).min((bt - t) / 2.0)); let q = std::f64::consts::FRAC_PI_2;
        if x == 0.0 || y == 0.0 { self.shape(&rect_path(l, t, r, bt), true, true); return; }
        let mut p = Vec::new();
        arc_segs(&mut p, l + x, t + y, x, y, 2.0 * q, q, 0); arc_segs(&mut p, r - x, t + y, x, y, 3.0 * q, q, 1);
        arc_segs(&mut p, r - x, bt - y, x, y, 0.0, q, 1); arc_segs(&mut p, l + x, bt - y, x, y, q, q, 1);
        p.push(Seg::Z); self.shape(&p, true, true);
    }
    fn poly_draw(&mut self, p: &[P], ty: &[u8]) {   // PolyDraw (点の種類つき)
        let m = self.xf(); let mut o: Path = vec![Seg::M(m.pt(self.dc.cur))]; let mut start = self.dc.cur; let mut i = 0;
        while i < p.len().min(ty.len()) {
            match ty[i] & 6 { 6 => { start = p[i]; o.push(Seg::M(m.pt(p[i]))); } 2 => o.push(Seg::L(m.pt(p[i]))),
                4 if i + 2 < p.len().min(ty.len()) => { o.push(Seg::C(m.pt(p[i]), m.pt(p[i + 1]), m.pt(p[i + 2]))); i += 2; } _ => {} }
            self.dc.cur = p[i];
            if ty[i] & 1 != 0 { o.push(Seg::Z); self.dc.cur = start; }
            i += 1;
        }
        if let Some(r) = &mut self.rec { r.extend(o); } else { self.draw(&o, false, true); }
    }
    fn region_op(&mut self, mode: u32, p: &[Seg]) {   // 装置の座標の範囲で切り抜きを変える (1 重なり・2 合わせ・3 排他・4 除く・5 置き換え)
        let c = self.dc.clip;
        self.dc.clip = match mode { 1 => self.cv.clip_and(c, p, false), 2 => self.cv.clip_or(c, p, false), 4 => self.cv.clip_not(c, p), 3 => { self.skip(75); self.cv.clip_or(c, p, false) } _ => self.cv.clip_and(None, p, false) };
    }
    /// 四角い範囲 (論理) を、画像なしの ROP で塗る
    fn pat_blt(&mut self, x: f64, y: f64, w: f64, h: f64, rop: u32) {
        let q = map_path(&rect_path(x, y, x + w, y + h), &self.xf());
        let b = self.dc.brush.clone();
        let (f, blend) = match rop >> 16 & 255 { 0xf0 => (self.brush_paint(&b), ""), 0x42 | 0 => (Some(paint(0)), ""), 0xff => (Some(paint(0xffffff)), ""), 0x55 => (Some(paint(0xffffff)), "difference"),
            0x5a => (self.brush_paint(&b), "difference"), 0xa0 => (self.brush_paint(&b), "multiply"), 0xfa => (self.brush_paint(&b), "screen"), 0xaa => return, _ => (self.brush_paint(&b), "") };
        if let Some(f) = f { self.cv.path(&q, false, Some(&f), None, self.dc.clip, blend); }
    }
    /// 画像を平行四辺形 (装置の座標への変換 m: 切り出した所の画素 → 装置) に ROP で描く
    fn blt(&mut self, d: &Dib, src: [f64; 4], to: Mat, rop: u32) {
        if self.cv.full { return; }
        let max = self.cv.caps.pixels - self.cv.image_pixels;
        let code = rop >> 16 & 255;
        // 色の印だけの絵を、ブラシの色で塗るための決まった 2 つの ROP: 白い所 (E2) か黒い所 (B8) だけにブラシの色を置く
        let stencil = matches!(code, 0xe2 | 0xb8);
        let Some((w, h, px, up)) = dib_rgba(d.bmi, d.bits, d.pal, d.alpha, max) else { self.skip(81); return };
        self.cv.image_pixels += (w * h) as f64;
        let img = match px {
            Err(i) => i,
            Ok(mut px) => {
                if stencil { let c = if let Brush::Solid(c) = self.dc.brush { c } else { 0 }; for q in px.as_chunks_mut::<4>().0 { let on = (q[0] as u32 + q[1] as u32 + q[2] as u32 > 382) == (code == 0xe2); *q = [c as u8, (c >> 8) as u8, (c >> 16) as u8, if on { 255 } else { 0 }]; } }
                if matches!(code, 0x33 | 0x44 | 0xbb | 0x11) { for q in px.as_chunks_mut::<4>().0 { q[0] = !q[0]; q[1] = !q[1]; q[2] = !q[2]; } }
                if let Some(k) = d.key { for q in px.as_chunks_mut::<4>().0 { if q[0] == k as u8 && q[1] == (k >> 8) as u8 && q[2] == (k >> 16) as u8 { q[3] = 0; } } }
                if let Some(m) = &d.mask && m.0 == w && m.1 == h { for (q, a) in px.as_chunks_mut::<4>().0.iter_mut().zip(m.2.as_chunks::<4>().0) { if a[0] < 128 { q[3] = 0; } } }
                match png(w, h, &px) { Some(i) => i, None => return }
            }
        };
        // 下から上への DIB で切り出しの上下を数え直す (StretchDIBits は左下が原点)
        let mut s = src; if d.from_bottom && up { s[1] = h as f64 - s[1] - s[3]; }
        if img.w != w as f64 || img.h != h as f64 { let (kx, ky) = (img.w / w as f64, img.h / h as f64); s = [s[0] * kx, s[1] * ky, s[2] * kx, s[3] * ky]; }
        let full = Mat::new(src[2] / s[2], 0.0, 0.0, src[3] / s[3], 0.0, 0.0).then(to);
        // 画像の外を指す分を切る
        let (x0, y0) = (s[0].max(0.0), s[1].max(0.0)); let (x1, y1) = ((s[0] + s[2]).min(img.w), (s[1] + s[3]).min(img.h));
        if x1 <= x0 || y1 <= y0 { return; }
        let m = Mat::shift(x0 - s[0], y0 - s[1]).then(full);
        let blend = match code { 0x88 | 0x44 => "multiply", 0xee | 0xbb => "screen", 0x66 => "difference", _ => "" };
        let sharp = img.w * img.h <= 4096.0 && m.scale() > self.cv.unit * 2.0;
        self.cv.image(&img, [x0, y0, x1 - x0, y1 - y0], &m, d.opacity, sharp, self.dc.clip, blend);
    }
    /// 四角へ画像を置く。dst・src は [x, y, 幅, 高さ]。負の大きさは裏返し
    fn blt_rect(&mut self, d: &Dib, src: [f64; 4], dst: [f64; 4], rop: u32) {
        let mut s = src; let (mut fx, mut fy) = (dst[2], dst[3]); let (mut x, mut y) = (dst[0], dst[1]);
        if s[2] < 0.0 { s[0] += s[2]; s[2] = -s[2]; x += fx; fx = -fx; }
        if s[3] < 0.0 { s[1] += s[3]; s[3] = -s[3]; y += fy; fy = -fy; }
        if s[2] == 0.0 || s[3] == 0.0 { return; }
        let to = Mat::new(fx / s[2], 0.0, 0.0, fy / s[3], x, y).then(self.xf());
        self.blt(d, s, to, rop);
    }
    fn gradient(&mut self, v: &[(P, [u8; 3], f64)], idx: &[u32], mode: u32) {   // GradientFill
        let m = self.xf(); let hex = |c: [f64; 3]| format!("#{:02x}{:02x}{:02x}", c[0] as u8, c[1] as u8, c[2] as u8); let f3 = |c: [u8; 3]| [c[0] as f64, c[1] as f64, c[2] as f64];
        if mode < 2 {
            for q in idx.as_chunks::<2>().0 {
                let (Some(a), Some(b)) = (v.get(q[0] as usize), v.get(q[1] as usize)) else { continue };
                let (p, r) = (a.0, b.0); let to = if mode == 0 { (r.0, p.1) } else { (p.0, r.1) };
                let st = Canvas::stops(&[(0.0, hex(f3(a.1)), a.2), (1.0, hex(f3(b.1)), b.2)]);
                let f = self.cv.paint_linear(p, to, &m, "pad", &st);
                self.cv.path(&map_path(&rect_path(p.0, p.1, r.0, r.1), &m), false, Some(&f), None, self.dc.clip, "");
            }
            return;
        }
        // 三角形は SVG に無いので、細かい三角形に割って 1 色ずつ塗る
        let n = if idx.len() <= 60 { 12 } else if idx.len() <= 600 { 5 } else { 1 };
        for q in idx.as_chunks::<3>().0 {
            let (Some(a), Some(b), Some(c)) = (v.get(q[0] as usize), v.get(q[1] as usize), v.get(q[2] as usize)) else { continue };
            let (ca, cb, cc) = (f3(a.1), f3(b.1), f3(c.1)); let nn = n as f64;
            let at = |i: f64, j: f64| { let (u, w) = (i / nn, j / nn); let t = 1.0 - u - w; (a.0.0 * t + b.0.0 * u + c.0.0 * w, a.0.1 * t + b.0.1 * u + c.0.1 * w) };
            for i in 0..n { for j in 0..n - i { for k in 0..2 {
                if k == 1 && i + j + 2 > n { continue; }
                let (i, j) = (i as f64, j as f64);
                let t = if k == 0 { [(i, j), (i + 1.0, j), (i, j + 1.0)] } else { [(i + 1.0, j), (i + 1.0, j + 1.0), (i, j + 1.0)] };
                let (u, w) = ((t[0].0 + t[1].0 + t[2].0) / 3.0 / nn, (t[0].1 + t[1].1 + t[2].1) / 3.0 / nn); let r = 1.0 - u - w;
                let col = hex([0, 1, 2].map(|z| ca[z] * r + cb[z] * u + cc[z] * w));
                let p = map_path(&poly_path(&t.map(|z| at(z.0, z.1)), true), &m);
                let s = Stroke { paint: format!("=\"{col}\""), width: self.cv.unit * 0.3, dash: vec![], dash_off: 0.0, cap: 0, join: 1, miter: 4.0 };
                self.cv.path(&p, false, Some(&format!("=\"{col}\"")), Some(&s), self.dc.clip, "");
            } } }
        }
    }
    fn text(&mut self, t: Txt) {   // 文字を描く
        let f = self.dc.font.clone(); let m = self.xf(); let page = self.page();
        let at = if self.dc.align & 1 != 0 { self.dc.cur } else { t.at };
        let r = t.rect; let opts = if t.opts & 0x100 != 0 { 0 } else { t.opts };   // ETO_NO_RECT なら四角は使わない
        if opts & 2 != 0 && r[0] != r[2] && r[1] != r[3] { let c = paint(self.dc.bc); self.cv.path(&map_path(&rect_path(r[0], r[1], r[2], r[3]), &m), false, Some(&c), None, self.dc.clip, ""); }
        if t.text.is_empty() { return; }
        if self.rec.is_some() { self.skip(84); return; }
        let ja = ja_font(&f.face); let cell = if ja { 1.0 } else { 1.15 }; let asc = if ja { 0.86 } else { 0.905 };
        let em = if f.h < 0.0 { -f.h } else if f.h > 0.0 { f.h / cell } else { 12.0 / page.sy() };
        // 字の座標 (右へ進む・下が正、論理の長さ) → 装置の座標
        let esc = Mat::rot(-(f.esc / 10.0).to_radians());
        let adv = t.advanced || self.dc.world.b != 0.0 || self.dc.world.c != 0.0;
        let lin = if adv { esc.then(Mat::new(page.a.signum(), 0.0, 0.0, page.d.signum(), 0.0, 0.0)).then(Mat { e: 0.0, f: 0.0, ..m }) } else { Mat::new(m.sx(), 0.0, 0.0, m.sy(), 0.0, 0.0).then(esc) };
        let sy = lin.sy(); if !(sy > 0.0) { return; }
        let wx = if f.w != 0.0 { let k = f.w.abs() / (em * if ja { 0.5 } else { 0.42 }); if (0.88..1.14).contains(&k) { 1.0 } else { k.clamp(0.1, 10.0) } } else { 1.0 };
        // 進む幅 (論理) と字ごとの位置
        let n = t.text.chars().count(); let mut xs = Vec::with_capacity(n); let mut x = 0.0;
        for (i, c) in t.text.chars().enumerate() { xs.push(x); x += match &t.dx { Some(d) => d.get(i).copied().unwrap_or(0.0), None => est(c) * em * wx + self.dc.extra }; }
        let off = match self.dc.align & 6 { 2 => -x, 6 => -x / 2.0, _ => 0.0 };
        let down = match self.dc.align & 24 { 24 => 0.0, 8 => -(cell - asc) * em, _ => asc * em };
        let o = m.pt(at);
        let place = Mat { e: o.0, f: o.1, ..lin };
        let mut clip = self.dc.clip;
        if opts & 4 != 0 { clip = self.cv.clip_and(clip, &map_path(&rect_path(r[0], r[1], r[2], r[3]), &m), false); }
        if self.dc.opaque { let c = paint(self.dc.bc); let q = rect_path(off, down - asc * em, off + x, down + (cell - asc) * em); self.cv.path(&map_path(&q, &place), false, Some(&c), None, clip, ""); }
        // 文字の大きさは装置の座標で持ち、変換は向きと縦横の比だけにする
        let g = Mat::new(wx / sy, 0.0, 0.0, 1.0 / sy, off, down).then(place);
        let known = t.dx.is_some() || self.dc.extra != 0.0; let up = f.face.starts_with('@');
        let ar = t.text.chars().any(rtl);
        let (anchor, g) = if ar { (1, Mat::new(wx / sy, 0.0, 0.0, 1.0 / sy, off + x / 2.0, down).then(place)) } else if known || up { (0, g) } else { let a = self.dc.align & 6; (if a == 6 { 1 } else if a == 2 { 2 } else { 0 }, Mat::new(wx / sy, 0.0, 0.0, 1.0 / sy, 0.0, down).then(place)) };
        let xs: Option<Vec<f64>> = if (known || up) && !ar { Some(xs.iter().map(|v| v * sy / wx).collect()) } else { None };
        // 記号の書体は普通の字に直す
        let sym = f.charset == 2 || t.text.chars().any(|c| (0xf020..=0xf0ff).contains(&(c as u32)));
        let mut face = f.face.trim_start_matches('@').to_string(); let mut text = t.text;
        let low = face.to_lowercase();
        if sym && (low.contains("symbol") || low.contains("wingdings")) { let nm: Vec<u16> = face.encode_utf16().collect(); text = text.chars().map(|c| String::from_utf16_lossy(&crate::office::ooxml::docx::map_symbol(&nm, c as u32 as f64)).chars().next().unwrap_or(' ')).collect(); if low.contains("symbol") { face = "Times New Roman".into(); } }
        let color = paint(self.dc.tc);
        self.cv.text(&TextRun { m: g, size: em * sy, family: &face, weight: f.weight, italic: f.italic, underline: f.under, strike: f.strike, paint: color, text: &text, xs, upright: up && !ar, anchor, rtl: ar, fit: if ar && t.dx.is_some() { x * sy / wx } else { 0.0 } }, clip, "");
        if self.dc.align & 1 != 0 { let w = if self.dc.align & 6 == 2 { -x } else if self.dc.align & 6 == 6 { 0.0 } else { x }; self.dc.cur.0 += w; }
    }
}

/// 記録の中の画像 (DIB の見出しと画素)
struct Dib<'a> { bmi: &'a [u8], bits: &'a [u8], pal: bool, alpha: Alpha, opacity: f64, key: Option<u32>, from_bottom: bool, mask: Option<(usize, usize, Vec<u8>)> }
fn plain<'a>(bmi: &'a [u8], bits: &'a [u8], pal: bool) -> Dib<'a> { Dib { bmi, bits, pal, alpha: Alpha::Opaque, opacity: 1.0, key: None, from_bottom: false, mask: None } }   // 普通の画像

fn part(r: &[u8], o: u32, n: u32) -> &[u8] { r.get(o as usize..(o as usize).saturating_add(n as usize).min(r.len())).unwrap_or(&[]) }   // 記録の o から n バイト (足りなければある所まで)
fn pts32(r: &[u8], o: usize, n: usize) -> Vec<P> { let n = n.min(r.len().saturating_sub(o) / 8); (0..n).map(|i| (i32at(r, o + i * 8), i32at(r, o + i * 8 + 4))).collect() }   // 32 ビットの点の並び
fn pts16(r: &[u8], o: usize, n: usize) -> Vec<P> { let n = n.min(r.len().saturating_sub(o) / 4); (0..n).map(|i| (i16at(r, o + i * 4), i16at(r, o + i * 4 + 2))).collect() }   // 16 ビットの点の並び
fn box32(r: &[u8], o: usize) -> [f64; 4] { [i32at(r, o), i32at(r, o + 4), i32at(r, o + 8), i32at(r, o + 12)] }   // 32 ビットの四角 [左, 上, 右, 下]
fn wtext(b: &[u8]) -> String { String::from_utf16_lossy(&b.as_chunks::<2>().0.iter().map(|c| u16::from_le_bytes(*c)).collect::<Vec<_>>()) }   // UTF-16LE の文字
fn zcut(s: String) -> String { match s.find('\0') { Some(i) => s[..i].to_string(), None => s } }   // 最初の 0 まで
fn xform(r: &[u8], o: usize) -> Mat { Mat::new(f32at(r, o), f32at(r, o + 4), f32at(r, o + 8), f32at(r, o + 12), f32at(r, o + 16), f32at(r, o + 20)) }   // XFORM
fn region(r: &[u8]) -> Path {   // RGNDATA の四角の並び
    let h = u32at(r, 0) as usize; let n = (u32at(r, 8) as usize).min(r.len().saturating_sub(h) / 16);
    (0..n).flat_map(|i| { let b = box32(r, h + i * 16); rect_path(b[0], b[1], b[2], b[3]) }).collect()
}

/// EMF の見出し
struct Head { frame: [f64; 4], bounds: [f64; 4], px_mm: P, desc: String }
fn emf_head(b: &[u8]) -> Option<Head> {   // 見出しの記録を読む (EMF でなければ None)
    if b.len() < 88 || u32at(b, 0) != 1 || &b[40..44] != b" EMF" { return None; }
    let (dx, dy, mx, my) = (i32at(b, 72), i32at(b, 76), i32at(b, 80), i32at(b, 84));
    let k = |d: f64, m: f64| if d > 0.0 && m > 0.0 { d / m } else { 96.0 / 25.4 };
    let (nd, od) = (u32at(b, 60), u32at(b, 64));
    let desc = if nd > 0 && nd < 4096 && od >= 88 && od.saturating_add(nd * 2) <= u32at(b, 4) { wtext(part(b, od, nd * 2)).split('\0').filter(|s| !s.trim().is_empty()).collect::<Vec<_>>().join(" / ") } else { String::new() };
    Some(Head { bounds: box32(b, 8), frame: box32(b, 24), px_mm: (k(dx, mx), k(dy, my)), desc })
}

/// 描いた結果 (SVG と、属性の欄に出す値)
pub(crate) struct Drawn { pub svg: Vec<u8>, pub kind: &'static str, pub w: f64, pub h: f64, pub desc: String, pub records: usize, pub skipped: Vec<u32>, pub glyphs: bool, pub cut: bool, pub parts: usize }

/// EMF を SVG に。depth: 図の中の図の深さ
pub(crate) fn play_emf(b: &[u8], caps: Caps, depth: u32) -> Option<Drawn> {
    let h = emf_head(b)?;
    let plus = plus_mode(b);
    // EMF+ と EMF の両方が入った図は、EMF+ に読めない命令があれば EMF の方で描く
    let mut d = emf_run(b, &h, caps, depth, plus > 0)?;
    if plus == 2 && d.skipped.iter().any(|&t| t >= 0x4000) && let Some(e) = emf_run(b, &h, caps, depth, false) && e.parts > 0 { d = e; }
    d.kind = match plus { 0 => "EMF", 1 => "EMF+", _ => "EMF+ Dual" };
    Some(d)
}
fn plus_mode(b: &[u8]) -> u8 {   // EMF+ の入り方 (0 = 無し、1 = EMF+ だけ、2 = 両方)
    let mut p = 0usize;
    for _ in 0..64 {
        let (t, n) = (u32at(b, p), u32at(b, p + 4) as usize);
        if n < 8 || n > b.len() - p { return 0; }
        if t == 70 && b.get(p + 12..p + 16) == Some(b"EMF+") { return if u16at(b, p + 16) == 0x4001 { if u16at(b, p + 18) & 1 != 0 { 2 } else { 1 } } else { 0 }; }
        if t == 14 { return 0; }
        p += n;
    }
    0
}
fn emf_run(b: &[u8], h: &Head, caps: Caps, depth: u32, plus: bool) -> Option<Drawn> {   // 1 回通して描く
    let (kx, ky) = h.px_mm;
    let fr = h.frame; let fw = (fr[2] - fr[0]) / 100.0; let fh = (fr[3] - fr[1]) / 100.0;   // mm
    let mut view = [fr[0] / 100.0 * kx, fr[1] / 100.0 * ky, fw * kx, fh * ky];
    if !(fw > 0.0 && fh > 0.0) { let q = h.bounds; view = [q[0], q[1], q[2] - q[0] + 1.0, q[3] - q[1] + 1.0]; }
    let known = view[2] > 0.0 && view[3] > 0.0 && view[2] < 1e7 && view[3] < 1e7;
    let unit = kx * 25.4 / 96.0;
    let mut g = Gdi::new(Canvas::new(unit, caps), h.px_mm);
    let mut plus_state = if plus { Some(crate::image::metafile_plus::Plus::new(depth)) } else { None };
    let mut n = 0usize; let mut p = 0usize; let mut cut = true; let mut gdi_on = !plus;
    while p + 8 <= b.len() {
        let (t, len) = (u32at(b, p), u32at(b, p + 4) as usize);
        if len < 8 || len > b.len() - p { break; }
        n += 1; if n as f64 > caps.records || g.cv.full { break; }
        let r = &b[p..p + len]; p += len;
        if t == 14 { cut = false; break; }
        if t == 70 {
            if r.get(12..16) == Some(b"EMF+") && let Some(s) = &mut plus_state { gdi_on = s.play(&r[16..(u32at(r, 8) as usize).saturating_add(12).clamp(16, r.len())], &mut g); }
            continue;
        }
        g.emf(t, r, gdi_on);
    }
    if !known { let q = g.cv.bounds?; view = [q[0], q[1], (q[2] - q[0]).max(unit), (q[3] - q[1]).max(unit)]; }
    let (w, hh) = (view[2] / kx * 96.0 / 25.4, view[3] / ky * 96.0 / 25.4);
    Some(finish(g, view, w, hh, Drawn { svg: vec![], kind: "EMF", w: 0.0, h: 0.0, desc: h.desc.clone(), records: n, skipped: vec![], glyphs: false, cut, parts: 0 }))
}
fn finish(g: Gdi, view: [f64; 4], w: f64, h: f64, mut d: Drawn) -> Drawn {   // 紙をまとめる
    d.w = w.clamp(0.01, 1e6); d.h = h.clamp(0.01, 1e6);
    d.skipped = g.skipped; d.glyphs = g.glyphs; d.cut |= g.cv.full; d.parts = g.cv.parts;
    d.svg = g.cv.finish(view, d.w, d.h); d
}

impl Gdi {
    /// EMF の命令 1 つ (r は種類と長さの 8 バイトから)。on = 描くか (EMF+ の図では、道具と状態だけ追う)
    fn emf(&mut self, t: u32, r: &[u8], on: bool) {
        let (i, p32) = (|o: usize| i32at(r, o), |o: usize| (i32at(r, o), i32at(r, o + 4)));
        let state = matches!(t, 9..=13 | 16..=40 | 48..=52 | 57..=58 | 82 | 93..=95 | 98..=101 | 115 | 122);
        if !on && !state { return; }
        match t {
            1 | 13 | 16 | 21 | 23 | 48..=52 | 98..=101 | 115 | 119..=122 => {}
            9 => if self.free_map() { self.dc.we = p32(8); }, 10 => self.dc.wo = p32(8), 11 => if self.free_map() { self.dc.ve = p32(8); }, 12 => self.dc.vo = p32(8),
            15 => { let m = self.xf(); let q = m.pt(p32(8)); let u = self.cv.unit; let f = paint(u32at(r, 16)); self.cv.path(&rect_path(q.0, q.1, q.0 + u, q.1 + u), false, Some(&f), None, self.dc.clip, ""); }
            17 => self.map_mode(u32at(r, 8)), 18 => self.dc.opaque = u32at(r, 8) == 2, 19 => self.dc.winding = u32at(r, 8) == 2, 20 => self.dc.rop = u32at(r, 8), 22 => self.dc.align = u32at(r, 8),
            24 => self.dc.tc = u32at(r, 8), 25 => self.dc.bc = u32at(r, 8),
            26 => { let q = p32(8); let m = self.xf(); self.dc.clip = self.cv.clip_move(self.dc.clip, m.a * q.0, m.d * q.1); }
            27 => self.move_to(p32(8)), 28 => {}
            29 | 30 => { let q = box32(r, 8); let p = map_path(&rect_path(q[0], q[1], q[2], q[3]), &self.xf()); self.region_op(if t == 29 { 4 } else { 1 }, &p); }
            31 | 32 => if self.free_map() { let k = |a: f64, b: f64| if b != 0.0 { a / b } else { 1.0 }; let (x, y) = (k(i(8), i(12)), k(i(16), i(20))); let e = if t == 31 { &mut self.dc.ve } else { &mut self.dc.we }; e.0 *= x; e.1 *= y; },
            33 => self.save(), 34 => self.restore(i(8) as i32),
            35 => { let m = xform(r, 8); if m.finite() { self.dc.world = m; } }
            36 => { let m = xform(r, 8); self.dc.world = match u32at(r, 32) { 1 => ID, 2 => m.then(self.dc.world), 3 => self.dc.world.then(m), 4 => m, _ => self.dc.world }; }
            37 => self.select(u32at(r, 8)), 40 => if let Some(o) = self.objs.get_mut(u32at(r, 8) as usize) { *o = None; },
            38 => self.set_obj(u32at(r, 8) as usize, Obj::Pen(Pen { style: u32at(r, 12), width: i(16), brush: Brush::Solid(u32at(r, 24)), dash: vec![] })),
            39 => { let b = match u32at(r, 12) { 0 => Brush::Solid(u32at(r, 16)), 2 => Brush::Hatch(u32at(r, 20), u32at(r, 16)), _ => Brush::Null }; self.set_obj(u32at(r, 8) as usize, Obj::Brush(b)); }
            93 | 94 => {
                let (bmi, bits) = (part(r, u32at(r, 16), u32at(r, 20)), part(r, u32at(r, 24), u32at(r, 28)));
                let b = match dib(bmi, bits, u32at(r, 12) != 0, Alpha::Opaque, self.cv.caps.pixels) { Some((i, _)) => Brush::Tile(Rc::new(i)), None => Brush::Solid(0x808080) };
                self.set_obj(u32at(r, 8) as usize, Obj::Brush(b));
            }
            95 => {
                let n = (u32at(r, 48) as usize).min(16); let style = u32at(r, 28);
                let b = match u32at(r, 36) { 0 => Brush::Solid(u32at(r, 40)), 2 => Brush::Hatch(u32at(r, 44), u32at(r, 40)), 1 => Brush::Null,
                    _ => match dib(part(r, u32at(r, 12), u32at(r, 16)), part(r, u32at(r, 20), u32at(r, 24)), false, Alpha::Opaque, self.cv.caps.pixels) { Some((i, _)) => Brush::Tile(Rc::new(i)), None => Brush::Solid(u32at(r, 40)) } };
                self.set_obj(u32at(r, 8) as usize, Obj::Pen(Pen { style, width: if style & 0x10000 != 0 { u32at(r, 32) as f64 } else { 0.0 }, brush: b, dash: (0..n).map(|k| u32at(r, 52 + k * 4) as f64).collect() }));
            }
            82 => { let f = Font { h: i(12), w: i(16), esc: i(20), weight: u32at(r, 28), italic: r.get(32).is_some_and(|&v| v != 0), under: r.get(33).is_some_and(|&v| v != 0), strike: r.get(34).is_some_and(|&v| v != 0),
                charset: r.get(35).copied().unwrap_or(1), face: zcut(wtext(part(r, 40, 64))) }; self.set_obj(u32at(r, 8) as usize, Obj::Font(Rc::new(f))); }
            2..=6 | 85..=89 => {
                let k = if t < 85 { t } else { t - 83 }; let n = u32at(r, 24) as usize; let p = if t < 85 { pts32(r, 28, n) } else { pts16(r, 28, n) };
                let Some(&last) = p.last() else { return };
                match k { 2 => self.shape(&bezier_path(&p), false, true), 3 => self.shape(&poly_path(&p, true), true, true), 4 => self.shape(&poly_path(&p, false), false, true),
                    5 => { let s: Path = p.as_chunks::<3>().0.iter().map(|c| Seg::C(c[0], c[1], c[2])).collect(); self.go_on(&s, last); }
                    _ => { let s: Path = p.iter().map(|&q| Seg::L(q)).collect(); self.go_on(&s, last); } }
            }
            7 | 8 | 90 | 91 => {
                let n = (u32at(r, 24) as usize).min(r.len().saturating_sub(32) / 4); let fill = t == 8 || t == 91; let total = u32at(r, 28) as usize;
                let all = if t < 85 { pts32(r, 32 + n * 4, total) } else { pts16(r, 32 + n * 4, total) };
                let mut at = 0usize; let mut q = Vec::new();
                for k in 0..n { let c = u32at(r, 32 + k * 4) as usize; let e = at.saturating_add(c).min(all.len()); q.extend(poly_path(&all[at..e], fill)); at = e; }
                self.shape(&q, fill, true);
            }
            56 | 92 => { let n = u32at(r, 24) as usize; let (p, o) = if t == 56 { (pts32(r, 28, n), 28 + n.min(r.len()) * 8) } else { (pts16(r, 28, n), 28 + n.min(r.len()) * 4) }; self.poly_draw(&p, r.get(o..).unwrap_or(&[])); }
            41 => self.angle_arc(p32(8), u32at(r, 16) as f64, f32at(r, 20), f32at(r, 24)),
            42 => { let q = box32(r, 8); self.shape(&ellipse_path(q[0], q[1], q[2], q[3]), true, true); }
            43 => { let q = box32(r, 8); self.shape(&rect_path(q[0], q[1], q[2], q[3]), true, true); }
            44 => self.round_rect(box32(r, 8), i(24), i(28)),
            45..=47 => self.arc(box32(r, 8), p32(24), p32(32), (t - 45) as u8), 55 => self.arc(box32(r, 8), p32(24), p32(32), 3),
            54 => { let q = p32(8); self.go_on(&[Seg::L(q)], q); }
            57 => self.dc.cw = u32at(r, 8) == 2, 58 => { let v = f32at(r, 8); self.dc.miter = if v >= 1.0 { v } else { u32at(r, 8).clamp(1, 1000) as f64 }; }
            59 => { self.rec = Some(vec![]); self.path.clear(); } 60 => if let Some(p) = self.rec.take() { self.path = p; },
            61 => if let Some(p) = &mut self.rec { p.push(Seg::Z); }, 65 | 66 => {}
            62..=64 => { let mut p = std::mem::take(&mut self.path); if t != 64 { p = closed(&p); } self.draw(&p, t != 64, t != 62); }
            67 => { let p = std::mem::take(&mut self.path); let (c, eo, mode) = (self.dc.clip, !self.dc.winding, u32at(r, 8));
                self.dc.clip = match mode { 1 => self.cv.clip_and(c, &p, eo), 2 | 3 => self.cv.clip_or(c, &p, eo), 4 => self.cv.clip_not(c, &p), _ => self.cv.clip_and(None, &p, eo) }; }
            68 => { self.rec = None; self.path.clear(); }
            71..=74 => {   // 領域を塗る・枠を引く・反転する
                let (at, br) = match t { 71 => (32, Some(u32at(r, 28))), 72 => (40, Some(u32at(r, 28))), _ => (28, None) };
                let q = map_path(&region(r.get(at..).unwrap_or(&[])), &self.xf());
                let b = match br { Some(k) => match self.get_obj(k) { Some(Obj::Brush(b)) => b, _ => return }, None => self.dc.brush.clone() };
                let f = if t == 73 { Some(paint(0xffffff)) } else { self.brush_paint(&b) }; let Some(f) = f else { return };
                if t == 72 { let w = i(32).abs().max(1.0) * self.xf().scale(); let c = self.cv.clip_and(self.dc.clip, &q, false); let s = Stroke { paint: f, width: w * 2.0, dash: vec![], dash_off: 0.0, cap: 0, join: 0, miter: 4.0 }; self.cv.path(&q, false, None, Some(&s), c, ""); }
                else { self.cv.path(&q, false, Some(&f), None, self.dc.clip, if t == 73 { "difference" } else { "" }); }
            }
            75 => { let mode = u32at(r, 12); if u32at(r, 8) == 0 && mode == 5 { self.dc.clip = None; } else { let q = region(r.get(16..).unwrap_or(&[])); self.region_op(mode, &q); } }
            76..=78 | 114 | 116 => {
                let (dst, rop) = ([i(24), i(28), i(32), i(36)], u32at(r, 40));
                let cb = u32at(r, 88); if cb == 0 { if t < 80 { self.pat_blt(dst[0], dst[1], dst[2], dst[3], rop); } return; }
                let sx = xform(r, 52); let (sx, sm) = if sx.det() == 0.0 { (ID, 1.0) } else { (sx, sx.scale()) };
                let o = sx.pt((i(44), i(48))); let sz = if t == 77 || t >= 114 { (i(100), i(104)) } else { (dst[2] * sm, dst[3] * sm) };
                let mut d = plain(part(r, u32at(r, 84), cb), part(r, u32at(r, 92), u32at(r, 96)), u32at(r, 80) != 0); let mut rop = rop;
                if t == 114 { d.opacity = (rop >> 16 & 255) as f64 / 255.0; if rop >> 24 & 1 != 0 { d.alpha = Alpha::Premul; } rop = 0xcc0020; }
                if t == 116 { d.key = Some(rop); rop = 0xcc0020; }
                if t == 78 { if let Some((w, h, Ok(px), _)) = dib_rgba(part(r, u32at(r, 112), u32at(r, 116)), part(r, u32at(r, 120), u32at(r, 124)), false, Alpha::Opaque, self.cv.caps.pixels) { d.mask = Some((w, h, px)); } rop = 0xcc0020; }
                self.blt_rect(&d, [o.0, o.1, sz.0, sz.1], dst, rop);
            }
            79 => {
                let m = self.xf(); let (a, b, c) = (m.pt(p32(24)), m.pt(p32(32)), m.pt(p32(40))); let s = [i(48), i(52), i(56), i(60)];
                if s[2] <= 0.0 || s[3] <= 0.0 { return; }
                let d = plain(part(r, u32at(r, 96), u32at(r, 100)), part(r, u32at(r, 104), u32at(r, 108)), u32at(r, 92) != 0);
                self.blt(&d, s, Mat::new((b.0 - a.0) / s[2], (b.1 - a.1) / s[2], (c.0 - a.0) / s[3], (c.1 - a.1) / s[3], a.0, a.1), 0xcc0020);
            }
            80 | 81 => {
                let cb = u32at(r, 52); let rop = if t == 80 { 0xcc0020 } else { u32at(r, 68) };
                let src = [i(32), i(36), i(40), i(44)]; let dst = if t == 80 { let m = self.xf(); [i(24), i(28), src[2] / m.sx(), src[3] / m.sy()] } else { [i(24), i(28), i(72), i(76)] };
                if cb == 0 { if t == 81 { self.pat_blt(dst[0], dst[1], dst[2], dst[3], rop); } return; }
                let mut d = plain(part(r, u32at(r, 48), cb), part(r, u32at(r, 56), u32at(r, 60)), u32at(r, 64) != 0); d.from_bottom = true;
                self.blt_rect(&d, src, dst, rop);
            }
            83 | 84 => self.emr_text(r, 36, t == 83, u32at(r, 24) == 2), 96 | 97 => { let n = (u32at(r, 36) as usize).min(r.len() / 40); for k in 0..n { self.emr_text(r, 40 + k * 40, t == 96, u32at(r, 24) == 2); } }
            108 => {
                let (n, o) = (u32at(r, 16) as usize, u32at(r, 20)); let mut at = 36; let mut rect = [0.0; 4];
                if o & 0x100 == 0 { rect = box32(r, 36); at = 52; }
                let text = if o & 0x200 != 0 { part(r, at, n as u32).iter().map(|&c| c as char).collect() } else { wtext(part(r, at, (n as u32).saturating_mul(2))) };
                self.text(Txt { at: p32(8), opts: o, rect, text, dx: None, advanced: u32at(r, 24) == 2 });
            }
            118 => {
                let (nv, nt, mode) = (u32at(r, 24) as usize, u32at(r, 28) as usize, u32at(r, 32)); let nv = nv.min(r.len().saturating_sub(36) / 16);
                let v: Vec<_> = (0..nv).map(|k| { let o = 36 + k * 16; (p32(o), [r[o + 9], r[o + 11], r[o + 13]], 1.0) }).collect();
                let o = 36 + nv * 16; let c = nt.saturating_mul(if mode == 2 { 3 } else { 2 }).min(r.len().saturating_sub(o) / 4);
                let idx: Vec<u32> = (0..c).map(|k| u32at(r, o + k * 4)).collect(); self.gradient(&v, &idx, mode);
            }
            _ => self.skip(t),
        }
    }
    fn emr_text(&mut self, r: &[u8], o: usize, ansi: bool, advanced: bool) {   // EMRTEXT (文字の位置・範囲・送り)
        let n = u32at(r, o + 8) as usize; let opts = u32at(r, o + 16); let n = n.min(r.len());
        let b = part(r, u32at(r, o + 12), (n * if ansi { 1 } else { 2 }) as u32);
        let od = u32at(r, o + 36) as usize; let two = opts & 0x2000 != 0; let step = if two { 8 } else { 4 };
        let units: Vec<f64> = if od > 0 && od < r.len() { (0..n.min((r.len() - od) / step)).map(|k| i32at(r, od + k * step)).collect() } else { vec![] };
        let (text, dx) = if ansi { byte_text(b, &units, self.dc.font.charset, &self.dc.font.face) } else {
            let mut u: Vec<u16> = b.as_chunks::<2>().0.iter().map(|c| u16::from_le_bytes(*c)).collect();
            if opts & 0x10 != 0 {   // 字の番号 (その書体の中の並び) で書いた文字。欧文の TrueType の並び (番号 + 29 = ASCII) に当てはまるときだけ描く
                if u.iter().any(|&g| !(3..=97).contains(&g)) || ja_font(&self.dc.font.face) { self.glyphs = true; u.clear(); } else { for g in &mut u { *g += 29; } }
            }
            let mut s = String::new(); let mut d: Vec<f64> = vec![]; let mut k = 0;
            for c in char::decode_utf16(u.iter().copied()) { let c = c.unwrap_or('\u{fffd}'); let w: f64 = units.iter().skip(k).take(c.len_utf16()).sum(); k += c.len_utf16(); s.push(c); d.push(w); }
            (s, d)
        };
        let some = !units.is_empty() && dx.iter().any(|&v| v != 0.0);
        self.text(Txt { at: (i32at(r, o), i32at(r, o + 4)), opts, rect: box32(r, o + 20), text, dx: if some { Some(dx) } else { None }, advanced });
    }
}
fn closed(p: &[Seg]) -> Path {   // 塗る経路の開いた所を閉じる
    let mut o: Path = Vec::with_capacity(p.len() + 4);
    for &s in p { if matches!(s, Seg::M(_)) && !matches!(o.last(), None | Some(Seg::Z | Seg::M(_))) { o.push(Seg::Z); } o.push(s); }
    if !matches!(o.last(), None | Some(Seg::Z)) { o.push(Seg::Z); }
    o
}
/// 1 バイトずつの文字 (書体の文字の種類で読む) と、字ごとの送り (2 バイトの字は 2 つ分を足す)
fn byte_text(b: &[u8], units: &[f64], charset: u8, face: &str) -> (String, Vec<f64>) {
    if charset == 2 { return (b.iter().map(|&c| char::from_u32(0xf000 + c as u32).unwrap_or(' ')).collect(), (0..b.len()).map(|i| units.get(i).copied().unwrap_or(0.0)).collect()); }
    let label = match charset { 128 => "shift_jis", 129 | 130 => "euc-kr", 134 => "gbk", 136 => "big5", 161 => "windows-1253", 162 => "windows-1254", 163 => "windows-1258", 177 => "windows-1255", 178 => "windows-1256",
        186 => "windows-1257", 204 => "windows-1251", 222 => "windows-874", 238 => "windows-1250",
        _ => if ja_font(face) || (charset == 1 && b.iter().any(|&c| c >= 0x80) && crate::base::textdec::sjis(b, true).is_some()) { "shift_jis" } else { "windows-1252" } };
    let dbcs = matches!(label, "shift_jis" | "euc-kr" | "gbk" | "big5"); let l: Vec<u16> = label.encode_utf16().collect();
    let (mut s, mut d, mut i) = (String::new(), vec![], 0);
    while i < b.len() {
        let c = b[i]; let two = dbcs && c >= 0x81 && !(label == "shift_jis" && (0xa0..=0xdf).contains(&c)) && i + 1 < b.len(); let n = if two { 2 } else { 1 };
        let t = crate::base::textdec::td8(&b[i..i + n], &l).unwrap_or_default(); let w = units.iter().skip(i).take(n).sum::<f64>();
        for (k, ch) in t.chars().filter(|&c| c != '\0').enumerate() { s.push(ch); d.push(if k == 0 { w } else { 0.0 }); }
        i += n;
    }
    (s, d)
}

// ---------------------------------------------------------------------------------------------
// WMF
// ---------------------------------------------------------------------------------------------
/// WMF を SVG に (置ける頭 D7 CD C6 9A があってもなくてもよい)。注釈に EMF が入っていれば EMF の方を描く
pub(crate) fn play_wmf(b: &[u8], caps: Caps, depth: u32) -> Option<Drawn> {
    let placed = u32at(b, 0) == 0x9ac6cdd7; let at = if placed { 22 } else { 0 };
    let b0 = b; let b = b.get(at..)?;
    if b.len() < 18 || !matches!(u16at(b, 0), 1 | 2) || u16at(b, 2) != 9 { return None; }
    if let (Some(e), _) = crate::image::metafile::split_wmfc(b) && let Some(mut d) = play_emf(&e, caps, depth) { d.kind = "WMF (EMF)"; return Some(d); }
    // 置ける頭の範囲と 1 インチの目盛
    let bx = [i16at(b0, 6), i16at(b0, 8), i16at(b0, 10), i16at(b0, 12)]; let inch = if placed && u16at(b0, 14) > 0 { u16at(b0, 14) as f64 } else { 0.0 };
    let has = placed && bx[2] != bx[0] && bx[3] != bx[1];
    // 窓の位置と大きさ: 最初の SetWindowOrg・SetWindowExt、無ければ置ける頭の範囲、それも無ければ描いてみた範囲
    let (mut org, mut ext, mut mode, mut p) = (None, None, 0, 18usize);
    while p + 6 <= b.len() { let n = u32at(b, p) as usize; let f = u16at(b, p + 4); if n < 3 || n > (b.len() - p) / 2 || f == 0 { break; }
        match f { 0x20b if org.is_none() => org = Some((i16at(b, p + 8), i16at(b, p + 6))), 0x20c if ext.is_none() => ext = Some((i16at(b, p + 8), i16at(b, p + 6))), 0x103 if mode == 0 => mode = u16at(b, p + 6), _ => {} }
        if ext.is_some() && org.is_some() { break; } p += n * 2; }
    let fixed = (2..=6).contains(&mode);
    let ext = ext.filter(|e| e.0 != 0.0 && e.1 != 0.0 && !fixed);
    let (o, e) = match ext { Some(e) => (org.unwrap_or(if has { (bx[0], bx[1]) } else { (0.0, 0.0) }), e), None if has => ((bx[0], bx[1]), (bx[2] - bx[0], bx[3] - bx[1])),
        None => { let g = wmf_run(b, (0.0, 0.0), (1.0, if fixed { -1.0 } else { 1.0 }), (1.0, 1.0), 1.0, caps); let q = g.0.cv.bounds?; let s = if fixed { -1.0 } else { 1.0 }; ((q[0], if fixed { -q[1] } else { q[1] }), ((q[2] - q[0]).max(1.0), s * (q[3] - q[1]).max(1.0))) } };
    // 本来の大きさ (画素)。1 インチの目盛が無い図は、長い辺が 800 画素を超えないように決める
    let (mut w, mut h) = if has && inch > 0.0 { ((bx[2] - bx[0]).abs() / inch * 96.0, (bx[3] - bx[1]).abs() / inch * 96.0) } else {
        let k = match mode { 2 => 96.0 / 254.0, 3 => 96.0 / 2540.0, 4 => 0.96, 5 => 0.096, 6 => 96.0 / 1440.0, _ => 1.0 }; let (x, y) = (e.0.abs() * k, e.1.abs() * k);
        let m = x.max(y); let k = if m > 800.0 { 800.0 / m } else if m < 64.0 { 64.0 / m } else { 1.0 }; (x * k, y * k) };
    if w < 1.0 || h < 1.0 { let k = 1.0 / w.min(h).max(1e-3); w *= k; h *= k; }
    // 装置の座標は論理の座標と同じ細かさ (縦横の比だけ本来の大きさに合わせる)
    let unit = (e.0.abs() / w).max(e.1.abs() / h); let (vw, vh) = (w * unit, h * unit);
    let (g, n, cut) = wmf_run(b, o, e, (vw, vh), unit, caps);
    Some(finish(g, [0.0, 0.0, vw, vh], w, h, Drawn { svg: vec![], kind: "WMF", w: 0.0, h: 0.0, desc: String::new(), records: n, skipped: vec![], glyphs: false, cut, parts: 0 }))
}
fn wmf_run(b: &[u8], org: P, ext: P, view: P, unit: f64, caps: Caps) -> (Gdi, usize, bool) {   // 1 回通して描く (view は表示域の大きさ)
    let k = 96.0 / 25.4 * unit;
    let mut g = Gdi::new(Canvas::new(unit, caps), (k, k)); g.wmf = true;
    g.dc.mode = 8; g.dc.wo = org; g.dc.we = ext; g.dc.ve = view; g.dc.miter = 10.0;
    let (mut p, mut n, mut cut) = (18usize, 0usize, true);
    while p + 6 <= b.len() {
        let len = u32at(b, p) as usize; let f = u16at(b, p + 4);
        if f == 0 { cut = false; break; }
        if len < 3 || len > (b.len() - p) / 2 { break; }
        n += 1; if n as f64 > caps.records || g.cv.full { break; }
        g.wmf_rec(f, &b[p + 6..p + len * 2]); p += len * 2;
    }
    (g, n, cut)
}
/// WMF の画像 (見出しと色表の後に画素が続く) を分ける
fn packed(b: &[u8]) -> Option<(&[u8], &[u8])> {
    let h = u32at(b, 0) as usize; if h < 12 || h > b.len() { return None; }
    let (bpp, used, cl) = if h == 12 { (u16at(b, 10), 0, 3) } else { (u16at(b, 14), u32at(b, 32) as usize, 4) };
    let n = if bpp <= 8 { if used > 0 { used.min(256) } else { 1usize << bpp } } else { used.min(256) };
    let at = h + n * cl + if h == 40 && u32at(b, 16) == 3 { 12 } else { 0 };
    Some((b, b.get(at..)?))
}
impl Gdi {
    /// WMF の命令 1 つ (r は引数だけ)
    fn wmf_rec(&mut self, f: u32, r: &[u8]) {
        let i = |k: usize| i16at(r, k * 2); let u = |k: usize| u16at(r, k * 2); let bx = |k: usize| [i16at(r, k * 2 + 6), i16at(r, k * 2 + 4), i16at(r, k * 2 + 2), i16at(r, k * 2)];   // 引数は [下, 右, 上, 左] の順
        match f {
            0x103 => { let m = u(0); if m == 1 || m >= 7 { self.dc.mode = if m == 7 { 7 } else { 8 }; } }   // 窓は図の全体に合わせるので、方式は縦横比だけ見る
            0x102 => self.dc.opaque = u(0) == 2, 0x104 => self.dc.rop = u(0), 0x106 => self.dc.winding = u(0) == 2, 0x12e => self.dc.align = u(0), 0x108 => self.dc.extra = i(0),
            0x209 => self.dc.tc = u32at(r, 0), 0x201 => self.dc.bc = u32at(r, 0), 0x20b => self.dc.wo = (i(1), i(0)), 0x20c => if i(0) != 0.0 && i(1) != 0.0 { self.dc.we = (i(1), i(0)); }
            0x20f => { self.dc.wo.0 += i(1); self.dc.wo.1 += i(0); } 0x410 => if i(0) != 0.0 && i(2) != 0.0 { self.dc.we.1 *= i(1) / i(0); self.dc.we.0 *= i(3) / i(2); },
            0x20d | 0x20e | 0x211 | 0x412 | 0x107 | 0x231 | 0x149 | 0x20a | 0x35 | 0x37 | 0x139 | 0x436 | 0x626 => {}   // 表示域は図の全体に決まっているので変えない。ほかは絵に関わらない
            0x234 => {}
            0x213 => { let q = (i(1), i(0)); self.go_on(&[Seg::L(q)], q); } 0x214 => self.move_to((i(1), i(0))),
            0x415 | 0x416 => { let q = bx(0); let p = map_path(&rect_path(q[0], q[1], q[2], q[3]), &self.xf()); self.region_op(if f == 0x415 { 4 } else { 1 }, &p); }
            0x817 | 0x81a | 0x830 => self.arc(bx(4), (i(3), i(2)), (i(1), i(0)), match f { 0x817 => 0, 0x830 => 1, _ => 2 }),
            0x418 => { let q = bx(0); self.shape(&ellipse_path(q[0], q[1], q[2], q[3]), true, true); } 0x41b => { let q = bx(0); self.shape(&rect_path(q[0], q[1], q[2], q[3]), true, true); }
            0x61c => self.round_rect(bx(2), i(1), i(0)), 0x61d => self.pat_blt(i(5), i(4), i(3), i(2), u32at(r, 0)),
            0x1e => self.save(), 0x127 => self.restore(i(0) as i32),
            0x41f => { let q = self.xf().pt((i(3), i(2))); let k = self.cv.unit; let c = paint(u32at(r, 0)); self.cv.path(&rect_path(q.0, q.1, q.0 + k, q.1 + k), false, Some(&c), None, self.dc.clip, ""); }
            0x324 | 0x325 => { let p = pts16(r, 2, u(0) as usize); self.shape(&poly_path(&p, f == 0x324), f == 0x324, true); }
            0x538 => { let n = u(0) as usize; let mut o = 2 + n * 2; let mut q = vec![]; for k in 0..n { let c = u(1 + k) as usize; let p = pts16(r, o, c); q.extend(poly_path(&p, true)); o += c * 4; } self.shape(&q, true, true); }
            0x521 => { let n = u(0) as usize; let o = 2 + n.div_ceil(2) * 2; let (t, _) = byte_text(part(r, 2, n as u32), &[], self.dc.font.charset, &self.dc.font.face); self.text(Txt { at: (i16at(r, o + 2), i16at(r, o)), opts: 0, rect: [0.0; 4], text: t, dx: None, advanced: false }); }
            0xa32 => {
                let (n, opts) = (u(2) as usize, u(3)); let mut o = 8; let mut rect = [0.0; 4];
                if opts & 6 != 0 { rect = [i(4), i(5), i(6), i(7)]; o = 16; }
                let od = o + n.div_ceil(2) * 2; let c = r.len().saturating_sub(od) / 2; let units: Vec<f64> = (0..n.min(c)).map(|k| i16at(r, od + k * 2)).collect();
                let (t, d) = byte_text(part(r, o as u32, n as u32), &units, self.dc.font.charset, &self.dc.font.face); let some = d.iter().any(|&v| v != 0.0);
                self.text(Txt { at: (i(1), i(0)), opts: opts & 6, rect, text: t, dx: if some { Some(d) } else { None }, advanced: false });
            }
            0x2fa => { let s = u(0); self.add_obj(Obj::Pen(Pen { style: s, width: i(1).abs(), brush: Brush::Solid(u32at(r, 6)), dash: vec![] })); }
            0x2fb => { let g = |k: usize| r.get(k).copied().unwrap_or(0); let cs = g(13); let nm = r.get(18..).unwrap_or(&[]); let nm = &nm[..nm.iter().position(|&c| c == 0).unwrap_or(nm.len()).min(32)];
                let face = if nm.is_ascii() { nm.iter().map(|&c| c as char).collect() } else { crate::base::textdec::sjis(nm, false).unwrap_or_default() };
                self.add_obj(Obj::Font(Rc::new(Font { h: i(0), w: i(1), esc: i(2), weight: u(4), italic: g(10) != 0, under: g(11) != 0, strike: g(12) != 0, charset: cs, face }))); }
            0x2fc => self.add_obj(Obj::Brush(match u(0) { 0 => Brush::Solid(u32at(r, 2)), 2 => Brush::Hatch(u(3), u32at(r, 2)), _ => Brush::Null })),
            0x142 => { let b = if u(0) == 5 || u32at(r, 4) >= 12 { packed(r.get(4..).unwrap_or(&[])).and_then(|(a, c)| dib(a, c, u(1) != 0, Alpha::Opaque, self.cv.caps.pixels)) } else { None }; self.add_obj(Obj::Brush(match b { Some((i, _)) => Brush::Tile(Rc::new(i)), None => Brush::Solid(0x808080) })); }
            0x1f9 => { let b = bitmap16(r, r.get(32..).unwrap_or(&[]), self.dc.tc, self.dc.bc); self.add_obj(Obj::Brush(match b { Some((w, h, p)) => png(w, h, &p).map_or(Brush::Null, |i| Brush::Tile(Rc::new(i))), None => Brush::Solid(0x808080) })); }
            0xf7 | 0x2f8 | 0x2fd | 0x6fe => self.add_obj(Obj::Other),
            0x6ff => {   // 領域 (横の帯ごとの区間)
                let n = i(5).max(0.0) as usize; let mut o = 22; let mut q = vec![];
                for _ in 0..n { let c = u16at(r, o) as usize; let (t, b) = (i16at(r, o + 2), i16at(r, o + 4)); if o + 6 + c * 2 > r.len() { break; } for k in 0..c / 2 { q.extend(rect_path(i16at(r, o + 6 + k * 4), t, i16at(r, o + 8 + k * 4), b)); } o += 8 + c * 2; }
                self.add_obj(Obj::Region(Rc::new(map_path(&q, &self.xf()))));
            }
            0x12c => match self.get_obj(u(0)) { Some(Obj::Region(q)) => self.dc.clip = self.cv.clip_and(None, &q, false), _ => self.dc.clip = None },
            0x228 | 0x12a | 0x12b | 0x429 => { if let Some(Obj::Region(q)) = self.get_obj(u(0)) { let b = if f == 0x228 || f == 0x429 { match self.get_obj(u(1)) { Some(Obj::Brush(b)) => b, _ => return } } else { self.dc.brush.clone() };
                if f == 0x429 { self.skip(f); return; } let c = if f == 0x12a { Some(paint(0xffffff)) } else { self.brush_paint(&b) }; if let Some(c) = c { self.cv.path(&q, false, Some(&c), None, self.dc.clip, if f == 0x12a { "difference" } else { "" }); } } }
            0x12d => self.select(u(0)), 0x1f0 => if let Some(o) = self.objs.get_mut(u(0) as usize) { *o = None; },
            0x940 | 0xb41 | 0xf43 | 0xd33 | 0x922 | 0xb23 => {
                let rop = if f == 0xd33 { 0xcc0020 } else { u32at(r, 0) };
                // [元の位置, 元の大きさ, 置く位置, 置く大きさ] の並びは命令ごとに違う (どれも縦・横の順)
                let bare = matches!(f, 0x940 | 0xb41 | 0x922 | 0xb23) && r.len() <= if f == 0x940 || f == 0x922 { 18 } else { 22 };
                if bare { let k = if f == 0x940 || f == 0x922 { 5 } else { 7 }; self.pat_blt(i(k + 3), i(k + 2), i(k + 1), i(k), rop); return; }
                let (src, dst, at) = match f { 0x940 | 0x922 => ([i(3), i(2), i(5), i(4)], [i(7), i(6), i(5), i(4)], 16), 0xb41 | 0xb23 => ([i(5), i(4), i(3), i(2)], [i(9), i(8), i(7), i(6)], 20),
                    0xf43 => ([i(6), i(5), i(4), i(3)], [i(10), i(9), i(8), i(7)], 22), _ => ([i(4), i(3), i(6), i(5)], [i(8), i(7), i(6), i(5)], 18) };
                let d = r.get(at..).unwrap_or(&[]);
                if f == 0x922 || f == 0xb23 {
                    let Some((w, h, p)) = bitmap16(d, d.get(10..).unwrap_or(&[]), self.dc.tc, self.dc.bc) else { self.skip(f); return };
                    let Some(im) = png(w, h, &p) else { return }; let hd = head40(w, h); let mut x = plain(&hd, &im.data, false); x.pal = false; self.blt_rect(&x, src, dst, rop); return;
                }
                let Some((a, c)) = packed(d) else { self.skip(f); return };
                let mut x = plain(a, c, matches!(f, 0xf43 if u(2) != 0)); x.from_bottom = f == 0xf43 || f == 0xd33; self.blt_rect(&x, src, dst, rop);
            }
            0x220 => { let m = self.xf(); self.dc.clip = self.cv.clip_move(self.dc.clip, m.a * i(1), m.d * i(0)); }
            _ => self.skip(f),
        }
    }
}
fn head40(w: usize, h: usize) -> Vec<u8> {   // PNG をそのまま持つ DIB の見出し (BI_PNG)
    let mut b = vec![0u8; 40]; b[0] = 40; b[4..8].copy_from_slice(&(w as u32).to_le_bytes()); b[8..12].copy_from_slice(&(h as u32).to_le_bytes()); b[12] = 1; b[16] = 5; b
}
fn bitmap16(h: &[u8], bits: &[u8], fore: u32, back: u32) -> Option<(usize, usize, Vec<u8>)> {   // 装置依存の 16 ビットのビットマップ (白黒だけ。0 = 文字の色、1 = 背景の色)
    let (w, ht, sb, pl, bpp) = (i16at(h, 2), i16at(h, 4), u16at(h, 6) as usize, *h.get(8)?, *h.get(9)?);
    if w < 1.0 || ht < 1.0 || pl != 1 || bpp != 1 || w * ht > 4e6 { return None; }
    let (w, ht) = (w as usize, ht as usize); let mut o = Vec::with_capacity(w * ht * 4);
    for y in 0..ht { for x in 0..w { let c = if bits.get(y * sb + x / 8).copied().unwrap_or(0) >> (7 - x % 8) & 1 != 0 { back } else { fore }; o.extend_from_slice(&[c as u8, (c >> 8) as u8, (c >> 16) as u8, 255]); } }
    Some((w, ht, o))
}

/// EMF か WMF のバイトを SVG に
pub(crate) fn play(b: &[u8], caps: Caps, depth: u32) -> Option<Drawn> { if depth > 3 { return None; } if u32at(b, 0) == 1 && b.get(40..44) == Some(b" EMF") { play_emf(b, caps, depth) } else { play_wmf(b, caps, depth) } }

/// 単体の EMF・WMF を SVG に。返り値 0 = EMF・WMF でない・描く物が無い、1 = できた。結果は [SVG][JSON][JSON の長さ u32] (metafile.rs と同じ形)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn meta_play(p: *const u8, n: usize, records: f64, parts: f64, pixels: f64, out: f64) -> u32 { unsafe {
    // 【追加 0.12463】中の画像の画素数の上限は、ファイルの大きさからも決める (1 バイトにつき 256 画素、少なくとも 400 万画素)。見出しだけ大きい
    // 壊れた画像の入った 2 KB の EMF が、上限いっぱいの絵になり、PNG と SVG に直す間にメモリーを 1.3 GB 使った。
    // 白黒の画像でも 1 バイトに 8 画素なので、正しいファイルの絵は変わらない
    let pixels = pixels.min((n as f64 * 256.0).max(4e6));
    let Some(d) = play(bytes(p, n), Caps { records, parts, pixels, bytes: out }, 0) else { return 0 };
    let mut j = crate::base::jsutil::Json::new();
    j.raw("{").k("kind").str(d.kind).k("width").num(d.w).k("height").num(d.h).k("desc").str(&d.desc).k("records").num(d.records as f64).k("parts").num(d.parts as f64)
        .k("cut").raw(if d.cut { "true" } else { "false" }).k("glyphs").raw(if d.glyphs { "true" } else { "false" }).k("skipped").raw("[");
    for s in &d.skipped { j.sep().num(*s as f64); }
    j.raw("]}");
    let mut o = d.svg; let s = j.s.into_bytes(); o.extend_from_slice(&s); o.extend_from_slice(&(s.len() as u32).to_le_bytes());
    set_result(o); 1
}}
