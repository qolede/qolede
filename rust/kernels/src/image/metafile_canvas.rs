// 【追加 0.12401】単体の EMF・WMF・EMF+ を描く部品の、紙 (SVG) の側。metafile_play.rs (EMF・WMF の GDI の命令) と metafile_plus.rs (EMF+ の
//   GDI+ の命令) が、座標を装置の座標に直したうえで、ここに線・塗り・画像・文字・切り抜きを渡す。
//   貼った図 (一太郎・Office・Visio・DynaCAD) の描き方は metafile.rs のままで、ここは使わない。
//   SVG は <img> に渡す前提で、中のスクリプト・外への参照は作らない (画像は data: だけ)。
use crate::jtd::scan::encode_into;
use std::collections::HashMap;
use std::fmt::Write as _;

pub(crate) type P = (f64, f64);   // 点 (x, y)

/// 2 次元の変換。x' = a x + c y + e、y' = b x + d y + f (GDI の XFORM・GDI+ の Matrix と同じ並び)
#[derive(Clone, Copy, PartialEq, Debug)]
pub(crate) struct Mat { pub a: f64, pub b: f64, pub c: f64, pub d: f64, pub e: f64, pub f: f64 }
pub(crate) const ID: Mat = Mat { a: 1.0, b: 0.0, c: 0.0, d: 1.0, e: 0.0, f: 0.0 };
impl Mat {
    pub fn new(a: f64, b: f64, c: f64, d: f64, e: f64, f: f64) -> Mat { Mat { a, b, c, d, e, f } }   // 6 つの数から作る
    /// 先に self、後に o をかけた変換
    pub fn then(self, o: Mat) -> Mat {
        Mat { a: self.a * o.a + self.b * o.c, b: self.a * o.b + self.b * o.d, c: self.c * o.a + self.d * o.c, d: self.c * o.b + self.d * o.d,
            e: self.e * o.a + self.f * o.c + o.e, f: self.e * o.b + self.f * o.d + o.f }
    }
    pub fn pt(&self, p: P) -> P { (self.a * p.0 + self.c * p.1 + self.e, self.b * p.0 + self.d * p.1 + self.f) }   // 点を移す
    pub fn det(&self) -> f64 { self.a * self.d - self.b * self.c }   // 行列式 (負なら裏返し)
    pub fn scale(&self) -> f64 { self.det().abs().sqrt() }   // 平均の倍率
    pub fn sx(&self) -> f64 { self.a.hypot(self.b) }   // 横の倍率
    pub fn sy(&self) -> f64 { self.c.hypot(self.d) }   // 縦の倍率
    pub fn rot(rad: f64) -> Mat { let (s, c) = rad.sin_cos(); Mat::new(c, s, -s, c, 0.0, 0.0) }   // 回す (y が下向きの紙で時計回り)
    pub fn shift(x: f64, y: f64) -> Mat { Mat::new(1.0, 0.0, 0.0, 1.0, x, y) }   // ずらす
    pub fn finite(&self) -> bool { [self.a, self.b, self.c, self.d, self.e, self.f].iter().all(|v| v.is_finite()) }   // 数として使えるか
}

/// 線の部品。座標は渡す側が決める (紙に渡すときは装置の座標)
#[derive(Clone, Copy, PartialEq, Debug)]
pub(crate) enum Seg { M(P), L(P), C(P, P, P), Z }
pub(crate) type Path = Vec<Seg>;   // 線の部品の並び

pub(crate) fn map_path(p: &[Seg], m: &Mat) -> Path {   // 線の並びを変換する
    p.iter().map(|s| match *s { Seg::M(a) => Seg::M(m.pt(a)), Seg::L(a) => Seg::L(m.pt(a)), Seg::C(a, b, c) => Seg::C(m.pt(a), m.pt(b), m.pt(c)), Seg::Z => Seg::Z }).collect()
}
pub(crate) fn rect_path(l: f64, t: f64, r: f64, b: f64) -> Path { vec![Seg::M((l, t)), Seg::L((r, t)), Seg::L((r, b)), Seg::L((l, b)), Seg::Z] }   // 四角
pub(crate) fn poly_path(p: &[P], close: bool) -> Path {   // 折れ線・多角形
    let mut o: Path = p.iter().enumerate().map(|(i, &q)| if i == 0 { Seg::M(q) } else { Seg::L(q) }).collect();
    if close && !o.is_empty() { o.push(Seg::Z); }
    o
}
pub(crate) fn bezier_path(p: &[P]) -> Path {   // 3 次のベジェ (1 + 3n 点)
    let mut o = Vec::new();
    if let Some(&q) = p.first() { o.push(Seg::M(q)); for c in p[1..].as_chunks::<3>().0 { o.push(Seg::C(c[0], c[1], c[2])); } }
    o
}
/// 楕円の弧 (媒介変数の角 a0 から sweep ラジアン) をベジェにする。lead: 最初の点の前に置くもの (0 = M、1 = L、2 = 置かない)
pub(crate) fn arc_segs(o: &mut Path, cx: f64, cy: f64, rx: f64, ry: f64, a0: f64, sweep: f64, lead: u8) {
    let at = |a: f64| (cx + rx * a.cos(), cy + ry * a.sin());
    if lead == 0 { o.push(Seg::M(at(a0))); } else if lead == 1 { o.push(Seg::L(at(a0))); }
    let n = ((sweep.abs() / std::f64::consts::FRAC_PI_2) - 1e-9).ceil().clamp(1.0, 64.0) as usize;
    let st = sweep / n as f64; let k = 4.0 / 3.0 * (st / 4.0).tan();
    for i in 0..n {
        let (a, b) = (a0 + st * i as f64, a0 + st * (i + 1) as f64); let (p, q) = (at(a), at(b));
        o.push(Seg::C((p.0 - k * rx * a.sin(), p.1 + k * ry * a.cos()), (q.0 + k * rx * b.sin(), q.1 - k * ry * b.cos()), q));
    }
}
pub(crate) fn ellipse_path(l: f64, t: f64, r: f64, b: f64) -> Path {   // 楕円
    let mut o = Vec::new();
    arc_segs(&mut o, (l + r) / 2.0, (t + b) / 2.0, (r - l) / 2.0, (b - t) / 2.0, 0.0, std::f64::consts::TAU, 0);
    o.push(Seg::Z); o
}

/// 画像。中身はブラウザーがそのまま読める形 (PNG・JPEG・GIF・BMP・SVG)
#[derive(Default)]
pub(crate) struct Img { pub w: f64, pub h: f64, pub mime: &'static str, pub data: Vec<u8>, pub def: std::cell::Cell<Option<usize>> }   // def: 【追加 0.12461】作った定義の番号 (同じ物を何度も描くとき、base64 と指紋を作り直さない)

/// 線の引き方 (幅・破線は装置の座標)
#[derive(Clone, Debug)]
pub(crate) struct Stroke { pub paint: String, pub width: f64, pub dash: Vec<f64>, pub dash_off: f64, pub cap: u8, pub join: u8, pub miter: f64 }

/// 文字の描き方。m は「基線の始まりが原点・右へ進む・下が正」の座標から装置の座標へ
pub(crate) struct TextRun<'a> { pub m: Mat, pub size: f64, pub family: &'a str, pub weight: u32, pub italic: bool, pub underline: bool, pub strike: bool,
    pub paint: String, pub text: &'a str, pub xs: Option<Vec<f64>>, pub upright: bool, pub anchor: u8, pub rtl: bool, pub fit: f64 }   // fit: 全体の幅 (0 = 決めない。右から左へ書く字で使う)

struct ClipDef { rect: Option<[f64; 4]>, base: Option<usize> }   // 切り抜きの控え (四角だけのものは範囲と、その外側の切り抜き)

/// 上限 (src/common/limits.ts の台帳の値を JS から受け取る)
#[derive(Clone, Copy)]
pub(crate) struct Caps { pub records: f64, pub parts: f64, pub pixels: f64, pub bytes: f64 }

pub(crate) struct Canvas {
    body: Vec<u8>, defs: Vec<u8>, ids: HashMap<(u8, u64, usize), usize>, next: usize, clips: Vec<ClipDef>,
    open: Option<usize>, pend: Option<(String, String, P)>,
    pub unit: f64,   // 図の本来の大きさでの 1 画素 (1/96 インチ) が装置の座標でいくつか
    ten: f64, dec: usize,
    pub bounds: Option<[f64; 4]>, pub parts: usize, pub caps: Caps, pub full: bool, pub image_pixels: f64,
}

pub(crate) fn esc(s: &str) -> String {   // XML の文字にする (使えない制御文字は捨てる)
    let mut o = String::with_capacity(s.len());
    for c in s.chars() { match c {
        '&' => o.push_str("&amp;"), '<' => o.push_str("&lt;"), '>' => o.push_str("&gt;"), '"' => o.push_str("&quot;"), '\'' => o.push_str("&#39;"),
        '\t' | '\n' | '\r' => o.push(' '), c if (c as u32) < 32 || matches!(c as u32, 0xfffe | 0xffff) => {}, c => o.push(c) } }
    o
}
fn hash(b: &[u8]) -> u64 { b.iter().fold(0xcbf29ce484222325u64, |h, &c| (h ^ c as u64).wrapping_mul(0x100000001b3)) }   // 同じ定義を 1 つにまとめるための値 (FNV-1a)

const BIG: f64 = 1e6;   // 「全体」を表す四角の半分の大きさ (装置の座標、範囲の何倍も大きい)

impl Canvas {
    pub fn new(unit: f64, caps: Caps) -> Canvas {   // 新しい紙
        let unit = if unit.is_finite() && unit > 0.0 { unit } else { 1.0 };
        let dec = (2.0 - unit.log10()).ceil().clamp(0.0, 6.0) as usize;   // 1 画素の 1/100 より細かい桁
        Canvas { body: Vec::new(), defs: Vec::new(), ids: HashMap::new(), next: 0, clips: Vec::new(), open: None, pend: None, unit, ten: 10f64.powi(dec as i32), dec,
            bounds: None, parts: 0, caps, full: false, image_pixels: 0.0 }
    }
    /// 数の文字 (桁をそろえて丸め、後ろの 0 を消す)
    pub fn num(&self, o: &mut String, v: f64) {
        let v = if v.is_finite() { v.clamp(-1e9, 1e9) } else { 0.0 };
        let n = (v * self.ten).round() as i64;
        if n < 0 { o.push('-'); }
        let (n, t) = (n.unsigned_abs(), self.ten as u64);
        let _ = write!(o, "{}", n / t);
        let mut r = n % t;
        if r != 0 {
            let mut w = self.dec;
            while r % 10 == 0 { r /= 10; w -= 1; }
            let _ = write!(o, ".{r:0w$}");
        }
    }
    pub fn n(&self, v: f64) -> String { let mut s = String::new(); self.num(&mut s, v); s }   // 数 1 つの文字
    pub fn mat(m: &Mat) -> String { let f = |v: f64| if v.is_finite() { crate::base::jsutil::js_num_str((v * 1e7).round() / 1e7) } else { "0".into() };   // matrix(...) の文字
        format!("matrix({} {} {} {} {} {})", f(m.a), f(m.b), f(m.c), f(m.d), f(m.e), f(m.f)) }
    fn grow(&mut self, p: P) {   // 描いた範囲を広げる
        if !p.0.is_finite() || !p.1.is_finite() { return; }
        let b = self.bounds.get_or_insert([p.0, p.1, p.0, p.1]);
        b[0] = b[0].min(p.0); b[1] = b[1].min(p.1); b[2] = b[2].max(p.0); b[3] = b[3].max(p.1);
    }
    fn d_of(&self, o: &mut String, p: &[Seg]) {   // 線の並びを d の文字にする
        let q = |o: &mut String, p: P| { self.num(o, p.0); o.push(' '); self.num(o, p.1); };
        for s in p { match *s {
            Seg::M(a) => { o.push('M'); q(o, a); } Seg::L(a) => { o.push('L'); q(o, a); }
            Seg::C(a, b, c) => { o.push('C'); q(o, a); o.push(' '); q(o, b); o.push(' '); q(o, c); } Seg::Z => o.push('Z') } }
    }
    /// 定義 (<defs> の中身) を 1 つ足して番号を返す。同じ中身は前のものを使う。text の {id} を番号の名前に置き換える
    fn def(&mut self, kind: u8, head: &str, tail: &[u8]) -> usize {
        let key = (kind, hash(head.as_bytes()) ^ hash(tail).rotate_left(17), head.len() + tail.len());
        if let Some(&i) = self.ids.get(&key) { return i; }
        let i = self.next; self.next += 1;
        self.defs.extend_from_slice(head.replacen("{id}", &format!("q{i}"), 1).as_bytes()); self.defs.extend_from_slice(tail);
        self.ids.insert(key, i);
        self.check();
        i
    }
    fn check(&mut self) { if (self.body.len() + self.defs.len()) as f64 > self.caps.bytes || self.parts as f64 > self.caps.parts { self.full = true; } }   // 上限を超えたら以後は描かない

    // ---- 切り抜き ----
    fn clip_def(&mut self, inner: String, parent: Option<usize>, rect: Option<[f64; 4]>) -> usize {   // clipPath を 1 つ作る
        let at = parent.map_or(String::new(), |c| format!(" clip-path=\"url(#q{c})\""));
        let before = self.next;
        let id = self.def(1, &format!("<clipPath id=\"{{id}}\"{at}>{inner}</clipPath>"), b"");
        if id >= before { while self.clips.len() <= id { self.clips.push(ClipDef { rect: None, base: None }); } self.clips[id] = ClipDef { rect, base: parent }; }
        id
    }
    fn clip_node(&self, p: &[Seg], evenodd: bool) -> String {   // 切り抜きの中の <path>
        let mut d = String::new(); self.d_of(&mut d, p);
        format!("<path d=\"{d}\"{}/>", if evenodd { " clip-rule=\"evenodd\"" } else { "" })
    }
    /// 今の切り抜きと p の重なり
    pub fn clip_and(&mut self, cur: Option<usize>, p: &[Seg], evenodd: bool) -> Option<usize> {
        let r = as_rect(p);
        if let (Some(r), Some(c)) = (r, cur) && let Some(q) = self.clips.get(c).and_then(|k| k.rect) {
            let base = self.clips[c].base;
            let (l, t) = (r[0].max(q[0]), r[1].max(q[1])); let n = [l, t, r[2].min(q[2]).max(l), r[3].min(q[3]).max(t)];
            let inner = self.clip_node(&rect_path(n[0], n[1], n[2], n[3]), false);
            return Some(self.clip_def(inner, base, Some(n)));
        }
        let inner = self.clip_node(p, evenodd);
        Some(self.clip_def(inner, cur, r))
    }
    /// 今の切り抜きから p を除く
    pub fn clip_not(&mut self, cur: Option<usize>, p: &[Seg]) -> Option<usize> {
        let mut q = rect_path(-BIG, -BIG, BIG, BIG); q.extend_from_slice(p);
        let inner = self.clip_node(&q, true);
        Some(self.clip_def(inner, cur, None))
    }
    /// 今の切り抜きに p を足す
    pub fn clip_or(&mut self, cur: Option<usize>, p: &[Seg], evenodd: bool) -> Option<usize> {
        let c = cur?;
        let inner = format!("<path d=\"M-{BIG} -{BIG}H{BIG}V{BIG}H-{BIG}Z\" clip-path=\"url(#q{c})\"/>{}", self.clip_node(p, evenodd));
        Some(self.clip_def(inner, None, None))
    }
    /// 2 つの切り抜きの重なり (領域の木を組むときに使う)
    pub fn clip_both(&mut self, a: Option<usize>, b: Option<usize>) -> Option<usize> {
        let (Some(x), Some(y)) = (a, b) else { return a.or(b) };
        Some(self.clip_def(format!("<path d=\"M-{BIG} -{BIG}H{BIG}V{BIG}H-{BIG}Z\" clip-path=\"url(#q{y})\"/>"), Some(x), None))
    }
    /// 2 つの切り抜きを合わせたもの
    pub fn clip_either(&mut self, a: Option<usize>, b: Option<usize>) -> Option<usize> {
        let (x, y) = (a?, b?);
        let one = |c: usize| format!("<path d=\"M-{BIG} -{BIG}H{BIG}V{BIG}H-{BIG}Z\" clip-path=\"url(#q{c})\"/>");
        Some(self.clip_def(one(x) + &one(y), None, None))
    }

    /// 切り抜きをずらす
    pub fn clip_move(&mut self, cur: Option<usize>, dx: f64, dy: f64) -> Option<usize> {
        let c = cur?;
        Some(self.clip_def(format!("<path d=\"M-{BIG} -{BIG}H{BIG}V{BIG}H-{BIG}Z\" clip-path=\"url(#q{c})\" transform=\"translate({} {})\"/>", self.n(dx), self.n(dy)), None, None))
    }

    // ---- 描く ----
    fn flush(&mut self) {   // ためた線を書き出す
        if let Some((style, d, _)) = self.pend.take() { self.body.extend_from_slice(format!("<path d=\"{d}\"{style}/>").as_bytes()); }
    }
    fn enter(&mut self, clip: Option<usize>) {   // 切り抜きの組を開く (同じなら続ける)
        if self.open == clip { return; }
        self.flush();
        if self.open.is_some() { self.body.extend_from_slice(b"</g>"); }
        if let Some(c) = clip { self.body.extend_from_slice(format!("<g clip-path=\"url(#q{c})\">").as_bytes()); }
        self.open = clip;
    }
    /// 部品を 1 つ書く。blend が空でなければ、下の絵と混ぜる組に 1 つだけ入れる (切り抜きの組の中では下の絵と混ざらないため)
    fn put(&mut self, clip: Option<usize>, blend: &str, f: impl FnOnce(&mut Vec<u8>)) {
        if self.full { return; }
        self.parts += 1; self.check();
        if blend.is_empty() { self.enter(clip); self.flush(); f(&mut self.body); return; }
        self.enter(None); self.flush();
        let c = clip.map_or(String::new(), |c| format!(" clip-path=\"url(#q{c})\""));
        self.body.extend_from_slice(format!("<g{c} style=\"mix-blend-mode:{blend}\">").as_bytes()); f(&mut self.body); self.body.extend_from_slice(b"</g>");
    }
    fn stroke_attrs(&self, s: &Stroke) -> String {   // 線の属性の文字
        let mut o = format!(" stroke{}", s.paint);
        let _ = write!(o, " stroke-width=\"{}\"", self.n(s.width));
        if !s.dash.is_empty() {
            let d: Vec<String> = s.dash.iter().map(|&v| self.n(v)).collect();
            let _ = write!(o, " stroke-dasharray=\"{}\"", d.join(" "));
            if s.dash_off != 0.0 { let _ = write!(o, " stroke-dashoffset=\"{}\"", self.n(s.dash_off)); }
        }
        if s.cap > 0 { o.push_str(if s.cap == 1 { " stroke-linecap=\"round\"" } else { " stroke-linecap=\"square\"" }); }
        if s.join > 0 { o.push_str(if s.join == 1 { " stroke-linejoin=\"round\"" } else { " stroke-linejoin=\"bevel\"" }); }
        else if s.miter != 4.0 { let _ = write!(o, " stroke-miterlimit=\"{}\"", crate::base::jsutil::js_num_str((s.miter.max(1.0) * 100.0).round() / 100.0)); }
        o
    }
    /// 線の並び (装置の座標) を塗る・線を引く。fill は塗りの値の文字 (paint_* が作る「="…"」の形)
    pub fn path(&mut self, p: &[Seg], evenodd: bool, fill: Option<&str>, stroke: Option<&Stroke>, clip: Option<usize>, blend: &str) {
        if self.full || p.is_empty() || (fill.is_none() && stroke.is_none()) { return; }
        for s in p { match *s { Seg::M(a) | Seg::L(a) => self.grow(a), Seg::C(a, b, c) => { self.grow(a); self.grow(b); self.grow(c); } Seg::Z => {} } }
        let mut style = match fill { Some(f) => format!(" fill{f}{}", if evenodd { " fill-rule=\"evenodd\"" } else { "" }), None => " fill=\"none\"".into() };
        if let Some(s) = stroke { style += &self.stroke_attrs(s); }
        // 同じ引き方の線だけの部品は 1 つの <path> につなぐ (LineTo の続きは折れ線になり、角と破線がつながる)
        if fill.is_none() && blend.is_empty() && !style.contains("opacity") {
            let first = match p[0] { Seg::M(a) => a, _ => (0.0, 0.0) };
            let last = p.iter().rev().find_map(|s| match *s { Seg::M(a) | Seg::L(a) | Seg::C(_, _, a) => Some(a), Seg::Z => None }).unwrap_or(first);
            let last = if p.last() == Some(&Seg::Z) { (f64::NAN, 0.0) } else { last };
            self.enter(clip);
            if let Some((st, mut d, at)) = self.pend.take_if(|x| x.0 == style && x.1.len() < 1 << 20) {
                let skip = if at == first { 1 } else { 0 };
                self.d_of(&mut d, &p[skip..]);
                self.pend = Some((st, d, last));
                return;
            }
            self.flush();
            self.parts += 1; self.check();
            let mut d = String::new(); self.d_of(&mut d, p);
            self.pend = Some((style, d, last));
            return;
        }
        let mut d = String::new(); self.d_of(&mut d, p);
        self.put(clip, blend, |b| b.extend_from_slice(format!("<path d=\"{d}\"{style}/>").as_bytes()));
    }
    /// 画像の定義を作って番号を返す (同じ画像は 1 度だけ)
    pub fn image_def(&mut self, img: &Img) -> usize {
        if let Some(i) = img.def.get() { return i; }
        let mut t = Vec::with_capacity(img.data.len() * 4 / 3 + 8);
        encode_into(&mut t, &img.data, b"");
        t.extend_from_slice(b"\"/>");
        let i = self.def(2, &format!("<image id=\"{{id}}\" width=\"{}\" height=\"{}\" preserveAspectRatio=\"none\" href=\"data:{};base64,", img.w, img.h, img.mime), &t);
        img.def.set(Some(i));
        i
    }
    /// 画像の [sx, sy, sw, sh] の所を、変換 m (画像の画素 [切り出した所の左上が原点] → 装置の座標) で描く
    #[allow(clippy::too_many_arguments)]
    pub fn image(&mut self, img: &Img, src: [f64; 4], m: &Mat, opacity: f64, sharp: bool, clip: Option<usize>, blend: &str) {
        if self.full || !m.finite() || src[2] <= 0.0 || src[3] <= 0.0 { return; }
        for p in [(0.0, 0.0), (src[2], 0.0), (0.0, src[3]), (src[2], src[3])] { let q = m.pt(p); self.grow(q); }
        let id = self.image_def(img);
        let f = |v: f64| crate::base::jsutil::js_num_str((v * 1e4).round() / 1e4);
        let mut a = if opacity < 1.0 { format!(" opacity=\"{}\"", f(opacity)) } else { String::new() };
        if sharp { a.push_str(" style=\"image-rendering:pixelated\""); }
        let whole = src[0] == 0.0 && src[1] == 0.0 && src[2] == img.w && src[3] == img.h;
        let s = if whole { format!("<use href=\"#q{id}\" transform=\"{}\"{a}/>", Canvas::mat(m)) } else {
            format!("<g transform=\"{}\"{a}><svg width=\"{}\" height=\"{}\" viewBox=\"{} {} {} {}\" preserveAspectRatio=\"none\"><use href=\"#q{id}\"/></svg></g>",
                Canvas::mat(m), f(src[2]), f(src[3]), f(src[0]), f(src[1]), f(src[2]), f(src[3])) };
        self.put(clip, blend, |b| b.extend_from_slice(s.as_bytes()));
    }
    /// 文字
    pub fn text(&mut self, t: &TextRun, clip: Option<usize>, blend: &str) {
        if self.full || t.text.is_empty() || !t.m.finite() || !(t.size > 0.0) { return; }
        let q = t.m.pt((0.0, 0.0)); self.grow(q); let q = t.m.pt((t.xs.as_ref().and_then(|x| x.last().copied()).unwrap_or(0.0) + t.size * 0.6, -t.size * 0.8)); self.grow(q);
        let mut s = format!("<text xml:space=\"preserve\" transform=\"{}\" font-size=\"{}\" font-family=\"{}\" fill{}", Canvas::mat(&t.m), self.n(t.size), family(t.family), t.paint);
        if t.weight >= 550 { let _ = write!(s, " font-weight=\"{}\"", if t.weight >= 800 { 900 } else { 700 }); }
        if t.italic { s.push_str(" font-style=\"italic\""); }
        if t.underline || t.strike { let _ = write!(s, " text-decoration=\"{}\"", match (t.underline, t.strike) { (true, true) => "underline line-through", (true, false) => "underline", _ => "line-through" }); }
        if t.anchor > 0 { s.push_str(if t.anchor == 1 { " text-anchor=\"middle\"" } else { " text-anchor=\"end\"" }); }
        if t.rtl { s.push_str(" direction=\"rtl\""); }
        if t.fit > 0.0 { let _ = write!(s, " textLength=\"{}\" lengthAdjust=\"spacingAndGlyphs\"", self.n(t.fit)); }
        if let Some(x) = &t.xs {
            if t.upright {   // 縦書きの書体 (@ の付いた名前): 全角の字を左へ 90 度倒す
                let mut run = String::new();
                for (c, &p) in t.text.chars().zip(x) {
                    if wide(c) { let _ = write!(run, "<tspan x=\"{}\" y=\"{}\" rotate=\"-90\">{}</tspan>", self.n(p + t.size * 0.86), self.n(t.size * 0.14), esc(&c.to_string())); }
                    else { let _ = write!(run, "<tspan x=\"{}\" y=\"0\">{}</tspan>", self.n(p), esc(&c.to_string())); }
                }
                let _ = write!(s, " style=\"font-feature-settings:&quot;vert&quot;\">{run}</text>");
                self.put(clip, blend, |b| b.extend_from_slice(s.as_bytes()));
                return;
            }
            let v: Vec<String> = x.iter().map(|&v| self.n(v)).collect();
            let _ = write!(s, " x=\"{}\"", v.join(" "));
        }
        let _ = write!(s, ">{}</text>", esc(t.text));
        self.put(clip, blend, |b| b.extend_from_slice(s.as_bytes()));
    }

    // ---- 塗り (返すのは「="#rrggbb"」のように fill・stroke の名前に続ける文字) ----
    /// ハッチ。k: 0 横・1 縦・2 右下がり・3 右上がり・4 格子・5 斜め格子。1 目盛は図の本来の大きさで 8 画素
    pub fn paint_hatch(&mut self, k: u32, fore: &str, back: Option<&str>) -> String {
        let u = 8.0 * self.unit;
        let d = match k { 0 => "M0 4H8", 1 => "M4 0V8", 2 => "M-1 -1L9 9M-1 7L1 9M7 -1L9 1", 3 => "M-1 9L9 -1M-1 1L1 -1M7 9L9 7", 4 => "M0 4H8M4 0V8", _ => "M-1 -1L9 9M-1 9L9 -1" };
        let bg = back.map_or(String::new(), |b| format!("<path d=\"M0 0H8V8H0Z\" fill=\"{b}\"/>"));
        let id = self.def(3, &format!("<pattern id=\"{{id}}\" width=\"8\" height=\"8\" patternUnits=\"userSpaceOnUse\" patternTransform=\"scale({})\">{bg}<path d=\"{d}\" stroke=\"{fore}\"/></pattern>",
            crate::base::jsutil::js_num_str((u / 8.0 * 1e6).round() / 1e6)), b"");
        format!("=\"url(#q{id})\"")
    }
    /// 画像の敷き詰め。m は画像の画素 → 装置の座標。wrap: 0 そのまま・1 左右交互・2 上下交互・3 両方交互・4 1 枚だけ
    pub fn paint_image(&mut self, img: &Img, m: &Mat, wrap: u32) -> String {
        let i = self.image_def(img);
        let (w, h) = (img.w, img.h); let (fx, fy) = (wrap == 1 || wrap == 3, wrap == 2 || wrap == 3);
        let mut inner = format!("<use href=\"#q{i}\"/>");
        if fx { let _ = write!(inner, "<use href=\"#q{i}\" transform=\"matrix(-1 0 0 1 {} 0)\"/>", w * 2.0); }
        if fy { let _ = write!(inner, "<use href=\"#q{i}\" transform=\"matrix(1 0 0 -1 0 {})\"/>", h * 2.0); }
        if fx && fy { let _ = write!(inner, "<use href=\"#q{i}\" transform=\"matrix(-1 0 0 -1 {} {})\"/>", w * 2.0, h * 2.0); }
        let (pw, ph) = if wrap == 4 { (w * 1e4, h * 1e4) } else { (if fx { w * 2.0 } else { w }, if fy { h * 2.0 } else { h }) };
        let id = self.def(3, &format!("<pattern id=\"{{id}}\" width=\"{pw}\" height=\"{ph}\" patternUnits=\"userSpaceOnUse\" patternTransform=\"{}\">{inner}</pattern>", Canvas::mat(m)), b"");
        format!("=\"url(#q{id})\"")
    }
    /// 色の並び (位置 0〜1、色、濃さ) を <stop> にする
    pub fn stops(v: &[(f64, String, f64)]) -> String {
        let mut s = String::new();
        for (p, c, a) in v {
            let _ = write!(s, "<stop offset=\"{}\" stop-color=\"{c}\"", crate::base::jsutil::js_num_str((p.clamp(0.0, 1.0) * 1e4).round() / 1e4));
            if *a < 1.0 { let _ = write!(s, " stop-opacity=\"{}\"", crate::base::jsutil::js_num_str((a * 1e3).round() / 1e3)); }
            s.push_str("/>");
        }
        s
    }
    /// 直線の色の移り変わり。from → to は gradientTransform (m) の前の座標
    pub fn paint_linear(&mut self, from: P, to: P, m: &Mat, spread: &str, stops: &str) -> String { let i = self.linear_def(from, to, m, spread, stops); format!("=\"url(#q{i})\"") }
    pub fn linear_def(&mut self, from: P, to: P, m: &Mat, spread: &str, stops: &str) -> usize {   // 直線の色の移り変わりの定義
        let f = |v: f64| crate::base::jsutil::js_num_str((v * 1e6).round() / 1e6);
        self.def(4, &format!("<linearGradient id=\"{{id}}\" gradientUnits=\"userSpaceOnUse\" x1=\"{}\" y1=\"{}\" x2=\"{}\" y2=\"{}\" gradientTransform=\"{}\" spreadMethod=\"{spread}\">{stops}</linearGradient>",
            f(from.0), f(from.1), f(to.0), f(to.1), Canvas::mat(m)), b"")
    }
    /// 円の色の移り変わり (m は半径 1 の円 → 装置の座標)
    pub fn paint_radial(&mut self, m: &Mat, focus: P, stops: &str) -> String {
        let f = |v: f64| crate::base::jsutil::js_num_str((v * 1e4).round() / 1e4);
        let i = self.def(4, &format!("<radialGradient id=\"{{id}}\" gradientUnits=\"userSpaceOnUse\" cx=\"0\" cy=\"0\" r=\"1\" fx=\"{}\" fy=\"{}\" gradientTransform=\"{}\">{stops}</radialGradient>",
            f(focus.0), f(focus.1), Canvas::mat(m)), b"");
        format!("=\"url(#q{i})\"")
    }
    /// 部品 (塗り方の番号と線の並び) を並べた 1 枚を敷き詰める塗り。範囲 r と線の並びは m の前の座標
    pub fn paint_tiles(&mut self, r: [f64; 4], m: &Mat, tiles: &[(usize, Path)], line: f64) -> String {
        let f = |v: f64| crate::base::jsutil::js_num_str((v * 1e4).round() / 1e4);
        let mut s = String::new();
        for (g, p) in tiles {
            let _ = write!(s, "<path d=\"");
            for q in p { match q { Seg::M(a) => { let _ = write!(s, "M{} {}", f(a.0), f(a.1)); } Seg::L(a) => { let _ = write!(s, "L{} {}", f(a.0), f(a.1)); } _ => s.push('Z') } }
            let _ = write!(s, "\" fill=\"url(#q{g})\" stroke=\"url(#q{g})\" stroke-width=\"{}\"/>", f(line));
        }
        let i = self.def(3, &format!("<pattern id=\"{{id}}\" x=\"{0}\" y=\"{1}\" width=\"{2}\" height=\"{3}\" viewBox=\"{0} {1} {2} {3}\" patternUnits=\"userSpaceOnUse\" patternTransform=\"{4}\">{s}</pattern>",
            f(r[0]), f(r[1]), f(r[2] - r[0]), f(r[3] - r[1]), Canvas::mat(m)), b"");
        format!("=\"url(#q{i})\"")
    }

    /// SVG の文字にする。view は装置の座標の範囲 [左, 上, 幅, 高さ]、w・h は本来の大きさ (画素)
    pub fn finish(mut self, view: [f64; 4], w: f64, h: f64) -> Vec<u8> {
        self.flush();
        if self.open.is_some() { self.body.extend_from_slice(b"</g>"); }
        let f = |v: f64| crate::base::jsutil::js_num_str((v * 1e4).round() / 1e4);
        let [x, y, vw, vh] = view.map(f);
        let mut o = format!("<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"{}\" height=\"{}\" viewBox=\"{x} {y} {vw} {vh}\" preserveAspectRatio=\"none\"><rect x=\"{x}\" y=\"{y}\" width=\"{vw}\" height=\"{vh}\" fill=\"#fff\"/>", f(w), f(h)).into_bytes();
        if !self.defs.is_empty() { o.extend_from_slice(b"<defs>"); o.append(&mut self.defs); o.extend_from_slice(b"</defs>"); }
        o.append(&mut self.body);
        o.extend_from_slice(b"</svg>");
        o
    }
}

fn as_rect(p: &[Seg]) -> Option<[f64; 4]> {   // 辺が紙に平行な四角なら範囲を返す
    let [Seg::M(a), Seg::L(b), Seg::L(c), Seg::L(d), Seg::Z] = *p else { return None };
    let ok = (a.1 == b.1 && b.0 == c.0 && c.1 == d.1 && d.0 == a.0) || (a.0 == b.0 && b.1 == c.1 && c.0 == d.0 && d.1 == a.1);
    if ok { Some([a.0.min(c.0), a.1.min(c.1), a.0.max(c.0), a.1.max(c.1)]) } else { None }
}
/// 全角の字か (幅の見積もりと縦書きの向き)
pub(crate) fn wide(c: char) -> bool { matches!(c as u32, 0x1100..=0x115f | 0x2e80..=0xa4cf | 0xac00..=0xd7a3 | 0xf900..=0xfaff | 0xfe30..=0xfe4f | 0xff00..=0xff60 | 0xffe0..=0xffe6 | 0x20000..=0x3fffd) }
/// 右から左へ書く字か (字ごとの位置を書くと、つながる形と並びが崩れる)
pub(crate) fn rtl(c: char) -> bool { matches!(c as u32, 0x590..=0x8ff | 0xfb1d..=0xfdff | 0xfe70..=0xfefc) }
/// 字の幅の見積もり (文字の大きさを 1 とする。送りが書かれていない図だけで使う)
pub(crate) fn est(c: char) -> f64 { if wide(c) { 1.0 } else { match c { ' ' | 'i' | 'j' | 'l' | 't' | 'f' | 'r' | '.' | ',' | ':' | ';' | '\'' | '|' | '!' | '(' | ')' | '[' | ']' | '/' | 'I' => 0.3, 'm' | 'w' | 'M' | 'W' | '@' | '%' => 0.85, 'A'..='Z' => 0.68, _ => 0.53 } } }
/// 日本語の書体の名前か (字の上端・枠の高さの割合が欧文の書体と違う)
pub(crate) fn ja_font(n: &str) -> bool { n.chars().any(|c| wide(c) || matches!(c as u32, 0xff61..=0xff9f)) || ["MS Gothic", "MS PGothic", "MS UI Gothic", "MS Mincho", "MS PMincho", "Osaka"].iter().any(|k| n.eq_ignore_ascii_case(k)) }
fn family(n: &str) -> String {   // font-family の値 (その書体が無いときの代わりを付ける)
    let l = n.to_lowercase();
    let has = |k: &[&str]| k.iter().any(|x| l.contains(x));
    let g = if has(&["明朝", "mincho", "times", "serif", "roman", "georgia", "garamond", "century", "cambria", "宋", "明體", "symbol"]) && !has(&["sans"]) { "serif" }
        else if has(&["courier", "consol", "mono", "fixed", "terminal"]) || n == "ＭＳ ゴシック" || l == "ms gothic" { "monospace" } else { "sans-serif" };
    let clean: String = n.chars().filter(|c| !matches!(c, '\'' | '"' | '\\' | ';')).collect();
    if clean.trim().is_empty() { g.into() } else { format!("&#39;{}&#39;,{g}", esc(clean.trim())) }
}

// ---------------------------------------------------------------------------------------------
// 画像 (DIB・画素の並び) を PNG に、PNG・JPEG・GIF・BMP の大きさを読む
// ---------------------------------------------------------------------------------------------
pub(crate) fn u16at(b: &[u8], o: usize) -> u32 { match b.get(o..o.saturating_add(2)) { Some(x) => u16::from_le_bytes([x[0], x[1]]) as u32, None => 0 } }   // 16 ビット (範囲の外は 0)
pub(crate) fn i16at(b: &[u8], o: usize) -> f64 { u16at(b, o) as u16 as i16 as f64 }   // 符号つき 16 ビット
pub(crate) fn u32at(b: &[u8], o: usize) -> u32 { match b.get(o..o.saturating_add(4)) { Some(x) => u32::from_le_bytes([x[0], x[1], x[2], x[3]]), None => 0 } }   // 32 ビット (範囲の外は 0)
pub(crate) fn i32at(b: &[u8], o: usize) -> f64 { u32at(b, o) as i32 as f64 }   // 符号つき 32 ビット
pub(crate) fn f32at(b: &[u8], o: usize) -> f64 { let v = f32::from_bits(u32at(b, o)) as f64; if v.is_finite() { v } else { 0.0 } }   // 32 ビットの小数 (数でなければ 0)

/// RGBA の画素を PNG の画像にする
pub(crate) fn png(w: usize, h: usize, rgba: &[u8]) -> Option<Img> {
    let data = crate::cad::dwf::image::encode_png(w as u32, h as u32, 8, 6, None, rgba, w * 4, 2e9).ok()?;
    Some(Img { w: w as f64, h: h as f64, mime: "image/png", data, ..Img::default() })
}
/// 圧縮した画像のバイトから種類と大きさ
pub(crate) fn sniff(b: &[u8]) -> Option<(&'static str, f64, f64)> {
    let be = |o: usize, n: usize| b.get(o..o + n).map(|x| x.iter().fold(0u32, |a, &c| a << 8 | c as u32) as f64);
    if b.starts_with(b"\x89PNG") { return Some(("image/png", be(16, 4)?, be(20, 4)?)); }
    if b.starts_with(b"GIF8") { return Some(("image/gif", u16at(b, 6) as f64, u16at(b, 8) as f64)); }
    if b.starts_with(b"BM") { return Some(("image/bmp", i32at(b, 18).abs(), i32at(b, 22).abs())); }
    if b.starts_with(&[0xff, 0xd8]) {
        let mut p = 2;
        while p + 9 < b.len() {
            if b[p] != 0xff { p += 1; continue; }
            let m = b[p + 1];
            if m == 0xff || m == 0 || (0xd0..=0xd9).contains(&m) || m == 1 { p += if m == 0xff { 1 } else { 2 }; continue; }
            if (0xc0..=0xcf).contains(&m) && !matches!(m, 0xc4 | 0xc8 | 0xcc) { return Some(("image/jpeg", be(p + 7, 2)?, be(p + 5, 2)?)); }
            p += 2 + be(p + 2, 2)? as usize;
        }
    }
    None
}
fn mask8(v: u32, m: u32) -> u8 {   // 色の印 m の所を 0〜255 に
    if m == 0 { return 0; }
    let s = m.trailing_zeros(); let top = m >> s;
    (((v & m) >> s) as u64 * 255 / top as u64) as u8
}
/// 画素の持ち方: Opaque = 4 つ目のバイトを見ない、Alpha = 濃さつき (掛け済み)
#[derive(Clone, Copy, PartialEq)]
pub(crate) enum Alpha { Opaque, Premul }
/// DIB (BITMAPINFO と画素) を画像にする。[画像, 下から上への並びか]。pal: DIB_PAL_COLORS (色表が番号) なら灰色の並びで代える
pub(crate) fn dib(bmi: &[u8], bits: &[u8], pal: bool, alpha: Alpha, max: f64) -> Option<(Img, bool)> { let (w, h, px, up) = dib_rgba(bmi, bits, pal, alpha, max)?; match px { Ok(px) => Some((png(w, h, &px)?, up)), Err(i) => Some((i, up)) } }
/// DIB を RGBA に開く。JPEG・PNG が入ったものは Err に画像のまま
#[allow(clippy::type_complexity)]
pub(crate) fn dib_rgba(bmi: &[u8], bits: &[u8], pal: bool, alpha: Alpha, max: f64) -> Option<(usize, usize, Result<Vec<u8>, Img>, bool)> {
    let hs = u32at(bmi, 0) as usize;
    let core = hs == 12;
    if !core && !(40..=1 << 16).contains(&hs) { return None; }
    let (w, h, bpp, comp, used) = if core { (u16at(bmi, 4) as f64, i16at(bmi, 6), u16at(bmi, 10), 0, 0) }
        else { (i32at(bmi, 4), i32at(bmi, 8), u16at(bmi, 14), u32at(bmi, 16), u32at(bmi, 32) as usize) };
    let up = h > 0.0; let h = h.abs();
    if !(w >= 1.0 && h >= 1.0 && w * h <= max && w <= 65535.0 && h <= 65535.0) { return None; }
    let (w, h) = (w as usize, h as usize);
    if comp == 4 || comp == 5 { let (mime, iw, ih) = sniff(bits)?; return Some((w, h, Err(Img { w: iw, h: ih, mime, data: bits.to_vec(), ..Img::default() }), false)); }
    let mut mk = if bpp == 16 { [0x7c00, 0x3e0, 0x1f, 0] } else { [0xff0000, 0xff00, 0xff, 0] };
    let mut tab = hs;
    if (comp == 3 || comp == 6) && !core { mk = [u32at(bmi, 40), u32at(bmi, 44), u32at(bmi, 48), if hs >= 56 { u32at(bmi, 52) } else { 0 }]; if hs == 40 { tab += if comp == 6 { 16 } else { 12 }; } }
    let mut table: Vec<[u8; 3]> = Vec::new();
    if bpp <= 8 {
        let n = if used > 0 { used.min(1 << bpp) } else { 1 << bpp };
        for i in 0..n { table.push(if pal { let g = (i * 255 / (n - 1).max(1)) as u8; [g, g, g] } else { let o = tab + i * if core { 3 } else { 4 }; match bmi.get(o..o + 3) { Some(c) => [c[2], c[1], c[0]], None => [0; 3] } }); }
    }
    let mut px = vec![0u8; w * h * 4];
    let set = |px: &mut [u8], x: usize, row: usize, c: [u8; 4]| { let y = if up { h - 1 - row } else { row }; let o = (y * w + x) * 4; px[o..o + 4].copy_from_slice(&c); };
    let idx = |i: usize| { let c = table.get(i).copied().unwrap_or([0; 3]); [c[0], c[1], c[2], 255] };
    if comp == 1 || comp == 2 {   // RLE8・RLE4
        let four = comp == 2; let (mut x, mut y, mut p) = (0usize, 0usize, 0usize);
        for q in px.as_chunks_mut::<4>().0 { *q = [0, 0, 0, 0]; }
        while p + 1 < bits.len() && y < h {
            let (n, v) = (bits[p] as usize, bits[p + 1]); p += 2;
            if n > 0 { for i in 0..n { if x < w { let c = if four { if i & 1 == 0 { v >> 4 } else { v & 15 } } else { v }; set(&mut px, x, y, idx(c as usize)); } x += 1; } continue; }
            match v { 0 => { x = 0; y += 1; } 1 => break, 2 => { x += *bits.get(p).unwrap_or(&0) as usize; y += *bits.get(p + 1).unwrap_or(&0) as usize; p += 2; }
                k => { let k = k as usize;
                    for i in 0..k { let c = if four { let b = *bits.get(p + i / 2).unwrap_or(&0); if i & 1 == 0 { b >> 4 } else { b & 15 } } else { *bits.get(p + i).unwrap_or(&0) }; if x < w { set(&mut px, x, y, idx(c as usize)); } x += 1; }
                    let b = if four { k.div_ceil(2) } else { k }; p += b + (b & 1); } }
        }
        return Some((w, h, Ok(px), up));
    }
    if !matches!(bpp, 1 | 4 | 8 | 16 | 24 | 32) { return None; }
    let stride = (w * bpp as usize).div_ceil(32) * 4;
    if bits.is_empty() { return None; }
    for row in 0..h {
        let Some(line) = bits.get(row * stride..) else { break };
        for x in 0..w {
            let c = match bpp {
                1 => idx((*line.get(x / 8).unwrap_or(&0) >> (7 - x % 8) & 1) as usize), 4 => idx((*line.get(x / 2).unwrap_or(&0) >> (if x & 1 == 0 { 4 } else { 0 }) & 15) as usize),
                8 => idx(*line.get(x).unwrap_or(&0) as usize),
                24 => match line.get(x * 3..x * 3 + 3) { Some(b) => [b[2], b[1], b[0], 255], None => [0; 4] },
                _ => { let v = if bpp == 16 { u16at(line, x * 2) } else { u32at(line, x * 4) };
                    let a = if alpha == Alpha::Premul && bpp == 32 { (v >> 24) as u8 } else if mk[3] != 0 { mask8(v, mk[3]) } else { 255 };
                    let c = [mask8(v, mk[0]), mask8(v, mk[1]), mask8(v, mk[2])];
                    if alpha == Alpha::Premul && a > 0 { let u = |q: u8| (q as u32 * 255 / a as u32).min(255) as u8; [u(c[0]), u(c[1]), u(c[2]), a] } else { [c[0], c[1], c[2], a] } }
            };
            set(&mut px, x, row, c);
        }
    }
    Some((w, h, Ok(px), up))
}
