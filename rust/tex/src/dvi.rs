// 【追加 0.12371】DVI (TeX の出力) を PDF に組み直す。できた PDF は、本体が PDF と同じ画面で見せる (拡大・印刷・検索がそのまま使える)。
//   ・DVI の命令 (字・罫線・移動) を順に読み、字は同梱の Type 1 字体・標準の書体・日本語の書体 (PDF を見せる部品の代わりの字体) で置く
//   ・DVI には字の幅が書かれていないので、同梱の字体の幅と、日本語の字体の決まった幅 (fonts.rs) で位置を進める
//   ・special は、色・紙の大きさ・回転と拡大・tpic の図形・dvipdfmx の図形の命令を読む。PostScript の図は描けないので枠と名前だけ出す
// 参考: DVI の形 (dvitype)、pTeX の 255 番 (dir、縦書き)、dvipdfmx の special の説明書
use crate::base14::BASE14;
use crate::fonts::{self, Enc, Face, Kanji, Latin, Pack};
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::fmt::Write;

const MAX_PAGES: usize = 20000;
const MAX_STACK: usize = 4096;

pub struct Image { pub w: u32, pub h: u32, pub comps: u8, pub jpeg: Vec<u8> }   // DVI に置く画像 (大きさ・色の数・JPEG の中身)
pub struct Output {
    pub pdf: Vec<u8>,
    pub pages: usize,
    pub images: Vec<String>,          // 文書が使う画像のファイル名
    pub replaced: Vec<String>,        // 代わりの字体で出した字体の名前
    pub flags: u32,                   // 1 途中で切れている、2 PostScript の図がある、4 出せない字がある、8 ページが多すぎて途中まで
}
#[derive(Debug, PartialEq)]
pub enum Error { NotDvi, Xdv, Empty }   // PDF にできない理由 (DVI ではない・XeTeX の出力・ページが無い)

struct Rd<'a> { d: &'a [u8], p: usize }   // DVI を前から読む位置
impl Rd<'_> {
    fn u(&mut self, n: usize) -> Option<u32> {   // n バイトの符号なしの数 (上の桁が先)
        let s = self.d.get(self.p..self.p + n)?;
        self.p += n;
        Some(s.iter().fold(0u32, |a, &b| a << 8 | b as u32))
    }
    fn s(&mut self, n: usize) -> Option<i64> {   // n バイトの符号つきの数
        let v = self.u(n)? as i64;
        let b = 8 * n as u32;
        Some(if v >> (b - 1) & 1 == 1 { v - (1i64 << b) } else { v })
    }
    fn bytes(&mut self, n: usize) -> Option<&[u8]> { let s = self.d.get(self.p..self.p.checked_add(n)?)?; self.p += n; Some(s) }   // n バイトの並び
}

enum Op<'a> {   // DVI の命令 1 つ
    Char(u32, bool), Rule(i64, i64, bool), Nop, Bop, Eop, Push, Pop, Right(i64), Down(i64), W(Option<i64>), X(Option<i64>), Y(Option<i64>), Z(Option<i64>),
    Font(u32), Special(&'a [u8]), FontDef(u32, i64, String), Dir(u8), Post, Bad,
}
fn next<'a>(r: &mut Rd<'a>) -> Option<Op<'a>> {   // 次の命令を読む (途中で切れていれば None)
    let o = r.u(1)?;
    Some(match o {
        0..=127 => Op::Char(o, true),
        128..=131 => Op::Char(r.u(o as usize - 127)?, true),
        132 => Op::Rule(r.s(4)?, r.s(4)?, true),
        133..=136 => Op::Char(r.u(o as usize - 132)?, false),
        137 => Op::Rule(r.s(4)?, r.s(4)?, false),
        138 => Op::Nop,
        139 => { r.bytes(44)?; Op::Bop }
        140 => Op::Eop,
        141 => Op::Push,
        142 => Op::Pop,
        143..=146 => Op::Right(r.s(o as usize - 142)?),
        147 => Op::W(None),
        148..=151 => Op::W(Some(r.s(o as usize - 147)?)),
        152 => Op::X(None),
        153..=156 => Op::X(Some(r.s(o as usize - 152)?)),
        157..=160 => Op::Down(r.s(o as usize - 156)?),
        161 => Op::Y(None),
        162..=165 => Op::Y(Some(r.s(o as usize - 161)?)),
        166 => Op::Z(None),
        167..=170 => Op::Z(Some(r.s(o as usize - 166)?)),
        171..=234 => Op::Font(o - 171),
        235..=238 => Op::Font(r.u(o as usize - 234)?),
        239..=242 => {
            let n = r.u(o as usize - 238)? as usize;
            let p = r.p;
            r.bytes(n)?;
            Op::Special(&r.d[p..p + n])
        }
        243..=246 => {
            let k = r.u(o as usize - 242)?;
            r.u(4)?;
            let s = r.s(4)?;
            r.u(4)?;
            let (a, l) = (r.u(1)? as usize, r.u(1)? as usize);
            let name = r.bytes(a + l)?;
            Op::FontDef(k, s, String::from_utf8_lossy(&name[a..]).into_owned())
        }
        248 => Op::Post,
        255 => Op::Dir(r.u(1)? as u8),
        _ => Op::Bad,
    })
}

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Debug)]
enum PdfFont { Type1(usize), Base(usize), Kanji { gothic: bool, vertical: bool, unicode: bool }, Cid { gothic: bool, vertical: bool } }   // PDF で使う書体 (同梱の Type 1・標準の書体・日本語の書体)

#[derive(Clone)]
struct Part { font: PdfFont, code: u32, dx: f64, dy: f64, w: f64, size: f64 }   // 1 字を作る部品 (書体・番号・ずらし・幅・大きさ)
#[derive(Clone)]
struct Glyph { parts: Vec<Part>, w: f64 }   // DVI の 1 字の描き方 (部品の並びと送りの幅)

enum Kind { Latin(Latin), Kanji(Kanji), Cid(bool, bool) }   // DVI の字体の種類 (欧文・和文・番号で引く和文)
struct Font { scale: f64, name: String, kind: Kind, glyphs: HashMap<u32, Glyph> }   // DVI で定義された字体 1 つ (大きさ・名前・字の控え)

#[derive(Clone, Copy, Default)]
struct Pos { h: i64, v: i64, w: i64, x: i64, y: i64, z: i64, dir: u8 }

type Color = Vec<f64>;   // 1 灰色・3 RGB・4 CMYK
struct Run { font: PdfFont, size: f64, dir: u8, slant: bool, x: f64, y: f64, cross: f64, pen: f64, items: String, open: bool, wide: bool }   // 続けて 1 つの命令で出せる字の並び

struct Page { w: f64, h: f64, body: String, fonts: BTreeSet<PdfFont>, images: BTreeSet<usize> }   // PDF の 1 ページ (大きさ・内容の命令・使う書体と画像)

pub struct Conv<'a> {   // DVI を PDF に組み直す間の状態
    pack: &'a Pack,
    pics: &'a HashMap<String, Image>,
    faces: Vec<Face>,
    face_at: HashMap<String, Option<usize>>,
    fonts: HashMap<u32, Font>,
    k: f64,                            // DVI の単位 → PDF の単位 (1/72 インチ)
    paper: (f64, f64),
    page: Page,
    run: Option<Run>,
    colors: Vec<Color>,
    painted: Option<Color>,
    depth: usize,
    images: Vec<String>,
    image_no: Vec<String>,
    replaced: BTreeSet<String>,
    flags: u32,
    tpic: Tpic,
}
#[derive(Default)]
struct Tpic { pen: f64, path: Vec<(f64, f64)>, shade: Option<f64> }

fn n(v: f64) -> String {   // PDF の数の書き方
    if !v.is_finite() { return "0".into(); }
    let s = format!("{:.3}", v.clamp(-1e7, 1e7));
    let s = s.trim_end_matches('0').trim_end_matches('.');
    if s == "-0" { "0".into() } else { s.into() }
}
// TeX の長さ (12.3pt・5true cm など) → 1/72 インチ
pub fn dimen(s: &str) -> Option<f64> {
    let s = s.trim();
    let at = s.find(|c: char| !(c.is_ascii_digit() || matches!(c, '.' | '-' | '+'))).unwrap_or(s.len());
    let v: f64 = s[..at].parse().ok()?;
    let u = s[at..].trim().trim_start_matches("true").trim();
    Some(v * match u.get(..2).unwrap_or("bp") { "in" => 72.0, "cm" => 72.0 / 2.54, "mm" => 72.0 / 25.4, "bp" | "px" => 1.0, "pt" => 72.0 / 72.27, "pc" => 12.0 * 72.0 / 72.27, "dd" => 1238.0 / 1157.0 * 72.0 / 72.27,
        "cc" => 12.0 * 1238.0 / 1157.0 * 72.0 / 72.27, "sp" => 72.0 / 72.27 / 65536.0, _ => return None })
}
fn nums(s: &str) -> Vec<f64> { s.split(|c: char| c.is_whitespace() || matches!(c, '[' | ']' | ',')).filter_map(|t| t.parse().ok()).filter(|v: &f64| v.is_finite()).collect() }   // 文字の中の数を拾う

impl<'a> Conv<'a> {
    fn face(&mut self, name: &str) -> Option<usize> {   // 同梱の書体を名前で取り出す (一度出した物は使い回す)
        if let Some(i) = self.face_at.get(name) { return *i; }
        let i = self.pack.face(name).map(|f| { self.faces.push(f); self.faces.len() - 1 });
        self.face_at.insert(name.to_string(), i);
        i
    }
    // 同梱の書体の字 1 つ (名前で)
    fn cm(&mut self, family: &str, size: u16, g: &str) -> Option<Part> {
        let i = self.face(&fonts::face_name(family, size))?;
        let c = *self.faces[i].code.get(g)?;
        Some(Part { font: PdfFont::Type1(i), code: c as u32, dx: 0.0, dy: 0.0, w: self.faces[i].width[c as usize] / 1000.0, size: 1.0 })
    }
    fn named(&mut self, l: &Latin, g: &str) -> Option<Vec<Part>> {   // 欧文の字を名前で引いて部品にする (同梱の書体、重ねた記号、記号の字体、標準の書体の順)
        if g.is_empty() { return None; }
        if let Some(b) = l.base && let Some((c, w)) = fonts::base_glyph(b, g) { return Some(vec![Part { font: PdfFont::Base(b), code: c as u32, dx: 0.0, dy: 0.0, w: w / 1000.0, size: 1.0 }]); }
        let (fam, size) = l.face.clone()?;
        if let Some(p) = self.cm(&fam, size, g) { return Some(vec![p]); }
        // 付ける記号を重ねて作る
        if let Some((b, a)) = fonts::compose(g) && let (Some(p), Some(mut q)) = (self.cm(&fam, size, b).or_else(|| self.cm(&fam, size, &g[..1])), self.cm(&fam, size, a)) {
            q.dx = (p.w - q.w) / 2.0;
            if b.as_bytes()[0].is_ascii_uppercase() && !matches!(a, "cedilla" | "ogonek") { q.dy = 0.2525; }
            return Some(vec![p, q]);
        }
        if let Some(c) = fonts::symbol_code(g) && let Some(i) = self.face("cmsy10") {
            return Some(vec![Part { font: PdfFont::Type1(i), code: c as u32, dx: 0.0, dy: 0.0, w: self.faces[i].width[c as usize] / 1000.0, size: 1.0 }]);
        }
        let same = match g { "quotedblbase" => ",,", "SS" => "SS", "ij" => "ij", "IJ" => "IJ", "quotesingle" => "'", _ => "" };
        if !same.is_empty() {
            let (mut v, mut x) = (Vec::new(), 0.0);
            for c in same.bytes() { let mut p = self.cm(&fam, size, fonts::t1_name(c))?; p.dx = x; x += p.w; v.push(p); }
            return Some(v);
        }
        let near = match fam.as_str() { "cmbx" | "cmcsc" => 1, "cmti" | "cmmi" | "cmsl" => 2, "cmbxti" => 3, "cmss" => 4, "cmssbx" => 5, "cmtt" => 8, _ => 0 };
        fonts::base_glyph(near, g).map(|(c, w)| vec![Part { font: PdfFont::Base(near), code: c as u32, dx: 0.0, dy: 0.0, w: w / 1000.0, size: 1.0 }])
    }
    fn latin_glyph(&mut self, l: &Latin, c: u32) -> Option<Glyph> {   // 欧文の字体の字 1 つを、符号の並び (Enc) に合わせて組む
        let c8 = u8::try_from(c).ok()?;
        let (fam, size) = l.face.clone()?;
        let parts = match l.enc {
            Enc::Own => {
                let i = self.face(&fonts::face_name(&fam, size))?;
                self.faces[i].enc[c8 as usize].as_ref()?;
                vec![Part { font: PdfFont::Type1(i), code: c, dx: 0.0, dy: 0.0, w: self.faces[i].width[c8 as usize] / 1000.0, size: 1.0 }]
            }
            Enc::Ot1 => { let i = self.face(if fam == "cmtt" { "cmtt10" } else if fam == "cmti" { "cmti10" } else { "cmr10" })?; let g = self.faces[i].enc[c8 as usize].clone()?; self.named(l, &g)? }
            Enc::T1 => self.named(l, fonts::t1_name(c8))?,
            Enc::Ts1 => self.named(l, fonts::ts1_name(c8))?,
        };
        let mut w = parts[0].w;
        for p in &parts[1..] { if p.dy == 0.0 && p.dx >= w - 1e-9 { w = p.dx + p.w; } }
        // EC 字体の中間の大きさ (10.95 pt など) は、前後の大きさの幅の間
        if l.base.is_none() && matches!(l.enc, Enc::T1 | Enc::Ts1) && let Some((a, b, t)) = fonts::face_pair(&fam, size)
            && let (Some(a), Some(b)) = (self.face(&a), self.face(&b)) && let PdfFont::Type1(i) = parts[0].font {
            let g = self.faces[i].enc[parts[0].code as usize].clone().unwrap_or_default();
            if let (Some(&x), Some(&y)) = (self.faces[a].code.get(&g), self.faces[b].code.get(&g)) && parts.iter().all(|p| p.dx < parts[0].w) {
                w = (self.faces[a].width[x as usize] * (1.0 - t) + self.faces[b].width[y as usize] * t) / 1000.0;
            }
        }
        Some(Glyph { parts, w })
    }
    fn glyph(&mut self, f: u32, c: u32, dvi: &[u8]) -> Option<Glyph> {   // 字体 f の字 c の描き方 (一度組んだ物は使い回す)
        let font = self.fonts.get(&f)?;
        if let Some(g) = font.glyphs.get(&c) { return Some(g.clone()); }
        if c > 255 && let Kind::Latin(_) = font.kind {   // 名前では分からなかった日本語の字体
            let k = fonts::kanji_unknown(!all_jis(dvi, f), font.name.ends_with('v'));
            self.replaced.insert(font.name.clone());
            self.fonts.get_mut(&f)?.kind = Kind::Kanji(k);
        }
        let g = match &self.fonts.get(&f)?.kind {
            Kind::Latin(l) => {
                let l = l.clone();
                if !l.exact { let nm = self.fonts[&f].name.clone(); self.replaced.insert(nm); }
                self.latin_glyph(&l, c)
            }
            Kind::Kanji(k) => {
                let (w, shift) = fonts::kanji_metric(k, c);
                let font = PdfFont::Kanji { gothic: k.gothic, vertical: k.vertical, unicode: k.unicode };
                Some(Glyph { parts: vec![Part { font, code: c, dx: -shift, dy: 0.0, w: 1.0, size: k.em }], w })
            }
            Kind::Cid(gothic, vertical) => Some(Glyph { parts: vec![Part { font: PdfFont::Cid { gothic: *gothic, vertical: *vertical }, code: c & 0xFFFF, dx: 0.0, dy: 0.0, w: 1.0, size: 1.0 }], w: 1.0 }),
        };
        let g = g.unwrap_or_else(|| { self.flags |= 4; Glyph { parts: Vec::new(), w: 0.5 } });
        self.fonts.get_mut(&f)?.glyphs.insert(c, g.clone());
        Some(g)
    }

    // ── ページの中身を書く ──
    fn flush(&mut self) {
        if let Some(r) = self.run.take() {
            let s = &mut self.page.body;
            let z = n(r.size);
            let vert = matches!(r.font, PdfFont::Kanji { vertical: true, .. } | PdfFont::Cid { vertical: true, .. });
            let k = if r.slant { r.size * 0.21 } else { 0.0 };
            let m = match r.dir {
                1 if !vert => format!("0 -{z} {z} {} {} {}", n(-k), n(r.x), n(r.y)),
                3 => format!("0 {z} -{z} {} {} {}", n(k), n(r.x), n(r.y)),
                _ => format!("{z} 0 {} {z} {} {}", n(k), n(r.x), n(r.y)),
            };
            let _ = writeln!(s, "BT /{} 1 Tf {m} Tm [{}{}] TJ ET", font_key(r.font), r.items, if r.open { ">" } else { "" });
        }
    }
    fn paint(&mut self) {   // 今の色を出しておく
        let c = self.colors.last().cloned().unwrap_or_else(|| vec![0.0]);
        if self.painted.as_ref() == Some(&c) { return; }
        self.flush();
        let v: Vec<String> = c.iter().map(|v| n(v.clamp(0.0, 1.0))).collect();
        let (a, b) = match c.len() { 1 => ("g", "G"), 3 => ("rg", "RG"), _ => ("k", "K") };
        let v = v.join(" ");
        let _ = writeln!(self.page.body, "{v} {a} {v} {b}");
        self.painted = Some(c);
    }
    fn out(&mut self, s: &str) { self.flush(); self.page.body.push_str(s); self.page.body.push('\n'); }   // ためた字を出してから、内容に命令を 1 行足す
    fn xy(&self, p: &Pos) -> (f64, f64) { (72.0 + p.h as f64 * self.k, self.page.h - 72.0 - p.v as f64 * self.k) }   // DVI の位置を PDF の座標に

    fn put(&mut self, p: &Pos, scale: f64, slant: bool, q: &Part) {   // 部品 1 つを置く。同じ行の続きなら字の並びにまとめる
        self.paint();
        self.page.fonts.insert(q.font);
        let (mut x, mut y) = self.xy(p);
        let vert = matches!(q.font, PdfFont::Kanji { vertical: true, .. } | PdfFont::Cid { vertical: true, .. });
        let dir = if vert { 1 } else { p.dir };
        let (dx, dy) = (q.dx * scale, q.dy * scale);
        match dir { 1 => { y -= dx; x += dy; } 3 => { y += dx; x -= dy; } _ => { x += dx; y += dy; } }
        let size = q.size * scale;
        let (along, cross) = match dir { 1 => (-y, x), 3 => (y, x), _ => (x, y) };
        let wide = !matches!(q.font, PdfFont::Type1(_) | PdfFont::Base(_));
        let same = self.run.as_ref().is_some_and(|r| r.font == q.font && r.size == size && r.dir == dir && r.slant == slant && (r.cross - cross).abs() < 0.004 && (along - r.pen).abs() < size * 12.0);
        if !same {
            self.flush();
            self.run = Some(Run { font: q.font, size, dir, slant, x, y, cross, pen: along, items: String::new(), open: false, wide });
        }
        let Some(r) = self.run.as_mut() else { return };
        let gap = along - r.pen;
        if gap.abs() > 0.015 && size > 0.0 {
            if r.open { r.items.push('>'); r.open = false; }
            let a = gap / size * 1000.0;
            let a = if vert { a } else { -a };
            r.items.push_str(&format!("{a:.1} "));
            r.pen = along;
        }
        if !r.open { r.items.push('<'); r.open = true; }
        if !r.wide { let _ = write!(r.items, "{:02x}", q.code & 0xFF); }
        else if q.code > 0xFFFF && q.code <= 0x10FFFF { let c = q.code - 0x10000; let _ = write!(r.items, "{:04x}{:04x}", 0xD800 + (c >> 10), 0xDC00 + (c & 0x3FF)); }
        else { let _ = write!(r.items, "{:04x}", q.code & 0xFFFF); }
        r.pen += q.w * size;
    }
    fn rule(&mut self, p: &Pos, a: i64, b: i64) {   // 罫線 (高さ a・幅 b の塗りつぶした四角) を引く
        if a <= 0 || b <= 0 { return; }
        self.paint();
        let ((x, y), a, b) = (self.xy(p), a as f64 * self.k, b as f64 * self.k);
        let s = match p.dir { 1 => format!("{} {} {} {} re f", n(x), n(y - b), n(a), n(b)), 3 => format!("{} {} {} {} re f", n(x - a), n(y), n(a), n(b)), _ => format!("{} {} {} {} re f", n(x), n(y), n(b), n(a)) };
        self.out(&s);
    }
    // 点 p を中心に行列を掛ける
    fn concat(&mut self, p: &Pos, m: [f64; 6]) {
        let (x, y) = self.xy(p);
        let e = x + m[4] - (m[0] * x + m[2] * y);
        let f = y + m[5] - (m[1] * x + m[3] * y);
        if m.iter().any(|v| !v.is_finite() || v.abs() > 1e5) { return; }
        self.out(&format!("{:.6} {:.6} {:.6} {:.6} {} {} cm", m[0], m[1], m[2], m[3], n(e), n(f)));
    }
    fn save(&mut self) { if self.depth < MAX_STACK { self.out("q"); self.depth += 1; } }   // q (状態の保存) を書き、深さを数える
    fn restore(&mut self) { if self.depth > 0 { self.out("Q"); self.depth -= 1; self.painted = None; } }   // Q (状態を戻す) を書く (対の q が無ければ書かない)

    // ── special ──
    fn special(&mut self, raw: &[u8], p: &Pos) {
        let t = String::from_utf8_lossy(raw);
        let s = t.trim_matches(|c: char| c.is_whitespace() || c == '\0');
        let low = s.to_ascii_lowercase();
        if let Some(r) = s.strip_prefix("color") && r.starts_with(char::is_whitespace) { return self.color(r.trim()); }
        if low.starts_with("papersize") || low.starts_with("landscape") || low.starts_with("header") || low.starts_with("src:") || low.starts_with("html:") || low.starts_with("dvitops") { return; }
        if let Some(r) = s.strip_prefix("pdf:") { return self.pdf(r.trim(), p); }
        if let Some(r) = s.strip_prefix("x:") {
            let v = nums(r);
            let k = r.split_whitespace().next().unwrap_or("");
            match k {
                "gsave" => self.save(),
                "grestore" => self.restore(),
                "scale" => { let a = v.first().copied().unwrap_or(1.0); self.concat(p, [a, 0.0, 0.0, v.get(1).copied().unwrap_or(a), 0.0, 0.0]) }
                "rotate" => { let (c, q) = cos_sin(v.first().copied().unwrap_or(0.0)); self.concat(p, [c, q, -q, c, 0.0, 0.0]) }
                _ => {}
            }
            return;
        }
        if low.starts_with("psfile") || low.starts_with("illustration") || low.starts_with("em:graph") || low.starts_with("postscriptbox") { return self.ps_file(s, p); }
        if let Some(r) = s.strip_prefix("ps:").or_else(|| s.strip_prefix('"')).or_else(|| s.strip_prefix('!')) { return self.ps(r.trim_start_matches(':').trim(), p); }
        self.tpic_op(s, p);
    }
    // PostScript の命令のうち、graphics パッケージの回転・拡大の決まった形だけ読む
    fn ps(&mut self, s: &str, p: &Pos) {
        let w: Vec<&str> = s.split_whitespace().collect();
        if w.starts_with(&["gsave", "currentpoint", "currentpoint", "translate"]) {
            self.save();
            let num = |i: usize| w.get(i).and_then(|t| t.parse::<f64>().ok());
            if let Some(i) = w.iter().position(|t| *t == "rotate") {
                let neg = i > 0 && w[i - 1] == "neg";
                if let Some(a) = num(i - 1 - neg as usize) { let (c, q) = cos_sin(if neg { a } else { -a }); self.concat(p, [c, q, -q, c, 0.0, 0.0]); }
            } else if let Some(i) = w.iter().position(|t| *t == "scale") && i >= 2 && let (Some(a), Some(b)) = (num(i - 2), num(i - 1)) { self.concat(p, [a, 0.0, 0.0, b, 0.0, 0.0]); }
            return;
        }
        if w == ["currentpoint", "grestore", "moveto"] { return self.restore(); }
        if w.iter().any(|t| matches!(*t, "lineto" | "curveto" | "rlineto" | "stroke" | "fill" | "show" | "arc" | "eofill" | "Stroke" | "Fill" | "tx@Dict") || t.starts_with("pgf")) { self.flags |= 2; }
    }
    fn color(&mut self, s: &str) {   // color の special (push・pop・色の指定)
        if s == "pop" { if self.colors.len() > 1 { self.colors.pop(); } return; }
        let (push, s) = match s.strip_prefix("push") { Some(r) => (true, r.trim()), None => (false, s) };
        let Some(c) = parse_color(s) else { if push { let c = self.colors.last().cloned().unwrap_or_else(|| vec![0.0]); self.colors.push(c); } return; };
        if push { if self.colors.len() < MAX_STACK { self.colors.push(c); } } else if let Some(l) = self.colors.last_mut() { *l = c; }
    }
    fn pdf(&mut self, s: &str, p: &Pos) {   // pdf: の special (回転と拡大・色・図形の命令)
        let (k, r) = s.split_once(|c: char| c.is_whitespace() || c == '[').unwrap_or((s, ""));
        match k {
            "btrans" | "bt" | "begintransform" | "begintrans" | "bgroup" => {
                self.save();
                let w: Vec<&str> = r.split_whitespace().collect();
                let (mut m, mut i) = ([1.0, 0.0, 0.0, 1.0, 0.0, 0.0], 0);
                let num = |i: usize| w.get(i).and_then(|t| t.parse::<f64>().ok());
                let mul = |a: [f64; 6], b: [f64; 4]| [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[4], a[5]];
                while i < w.len() {
                    match (w[i], num(i + 1)) {
                        ("rotate", Some(a)) => { let (c, q) = cos_sin(a); m = mul(m, [c, q, -q, c]); }
                        ("scale", Some(a)) => m = mul(m, [a, 0.0, 0.0, a]),
                        ("xscale", Some(a)) => m = mul(m, [a, 0.0, 0.0, 1.0]),
                        ("yscale", Some(a)) => m = mul(m, [1.0, 0.0, 0.0, a]),
                        ("matrix", Some(_)) => { for j in 0..6 { m[j] = num(i + 1 + j).unwrap_or(0.0); } i += 5; }
                        _ => { i += 1; continue; }
                    }
                    i += 2;
                }
                if m != [1.0, 0.0, 0.0, 1.0, 0.0, 0.0] { self.concat(p, m); }
            }
            "etrans" | "et" | "endtransform" | "endtrans" | "egroup" => self.restore(),
            "bcolor" | "bc" | "begincolor" | "scolor" | "sc" | "setcolor" => {
                let set = k.starts_with('s');
                let c = { let v = nums(r); if matches!(v.len(), 1 | 3 | 4) { Some(v) } else { parse_color(r.trim()) } };
                let c = c.unwrap_or_else(|| self.colors.last().cloned().unwrap_or_else(|| vec![0.0]));
                if set { if let Some(l) = self.colors.last_mut() { *l = c; } } else if self.colors.len() < MAX_STACK { self.colors.push(c); }
            }
            "ecolor" | "ec" | "endcolor" => { if self.colors.len() > 1 { self.colors.pop(); } }
            "content" => { let Some(c) = safe(r) else { return }; let (x, y) = self.xy(p); self.paint(); self.out(&format!("q 1 0 0 1 {} {} cm", n(x), n(y))); let d = self.depth; self.literal(&c); while self.depth > d { self.restore(); } self.out("Q"); self.painted = None; }
            "literal" | "code" => {
                let (direct, r) = match r.trim().split_once(char::is_whitespace) { Some(("direct" | "page" | "reverse", r)) => (true, r), _ => (k == "code", r) };
                let Some(c) = safe(r) else { return };
                let (x, y) = self.xy(p);
                self.paint();
                if direct { self.literal(&c); } else {
                    self.out(&format!("1 0 0 1 {} {} cm", n(x), n(y)));
                    let d = self.depth;
                    self.literal(&c);
                    if self.depth == d { self.out(&format!("1 0 0 1 {} {} cm", n(-x), n(-y))); }
                }
                self.painted = None;
            }
            "image" | "epdf" | "epsf" | "bimage" => {
                let Some(name) = paren(r) else { return };
                let w: Vec<&str> = r[..r.find('(').unwrap_or(0)].split_whitespace().collect();
                let get = |key: &str| w.iter().position(|t| *t == key).and_then(|i| w.get(i + 1)).and_then(|t| dimen(t));
                let bb = w.iter().position(|t| *t == "bbox").map(|i| w[i + 1..].iter().take(4).filter_map(|t| t.parse::<f64>().ok()).collect::<Vec<_>>()).filter(|v| v.len() == 4);
                self.picture(p, name, get("width"), get("height"), bb.map(|b| (b[2] - b[0], b[3] - b[1])), get("scale").or(get("xscale")).unwrap_or(1.0));
            }
            _ => {}
        }
    }
    fn literal(&mut self, c: &str) {   // 中の q・Q を数えながら書く
        self.flush();
        let mut line = String::new();
        for t in c.split_whitespace() {
            match t { "q" => { if self.depth >= MAX_STACK { continue; } self.depth += 1; } "Q" => { if self.depth == 0 { continue; } self.depth -= 1; } _ => {} }
            line.push_str(t);
            line.push(' ');
        }
        self.page.body.push_str(&line);
        self.page.body.push('\n');
        self.painted = None;
    }
    fn ps_file(&mut self, s: &str, p: &Pos) {   // PostScript の図を差し込む special (psfile・em:graph など) を図の置き場にする
        if let Some(r) = s.strip_prefix("postscriptbox") {   // {幅}{高さ}{名前}
            let v: Vec<&str> = r.split(['{', '}']).filter(|t| !t.trim().is_empty()).collect();
            if let [w, h, f] = v[..] { self.picture(p, f.to_string(), dimen(w), dimen(h), None, 1.0); }
            return;
        }
        let (mut name, mut at) = (String::new(), s);
        let key = |k: &str| { let l = s.to_ascii_lowercase(); let i = l.find(&format!("{k}="))? + k.len() + 1; let r = s.get(i..)?; r[..r.find(char::is_whitespace).unwrap_or(r.len())].parse::<f64>().ok() };
        if let Some(i) = at.find(['=', ' ']) { at = at[i + 1..].trim(); name = if let Some(q) = at.strip_prefix('"') { q.split('"').next().unwrap_or("").into() } else { at.split_whitespace().next().unwrap_or("").into() }; }
        if s.to_ascii_lowercase().starts_with("em:graph") { name = name.split(',').next().unwrap_or("").to_string(); }
        let nat = match (key("llx"), key("lly"), key("urx"), key("ury")) { (Some(a), Some(b), Some(c), Some(d)) => Some((c - a, d - b)), _ => None };
        self.picture(p, name, key("rwi").map(|v| v / 10.0).or(key("hsize")), key("rhi").map(|v| v / 10.0).or(key("vsize")), nat, key("hscale").map_or(1.0, |v| v / 100.0));
    }
    // 画像: 渡されていれば置き、無ければ枠と名前
    fn picture(&mut self, p: &Pos, name: String, w: Option<f64>, h: Option<f64>, nat: Option<(f64, f64)>, scale: f64) {
        if name.is_empty() { return; }
        if !self.images.contains(&name) { self.images.push(name.clone()); }
        let pics = self.pics;
        let img = pics.get(&name);
        let nat = nat.filter(|v| v.0 > 0.0 && v.1 > 0.0).or(img.map(|i| (i.w as f64 * 0.75, i.h as f64 * 0.75))).unwrap_or((100.0, 75.0));
        let (w, h) = match (w, h) { (Some(w), Some(h)) => (w, h), (Some(w), None) => (w, w * nat.1 / nat.0), (None, Some(h)) => (h * nat.0 / nat.1, h), _ => (nat.0 * scale, nat.1 * scale) };
        if !(w > 0.0 && h > 0.0) { return; }
        let (x, y) = self.xy(p);
        let m = match p.dir { 1 => format!("0 {} {} 0 {} {}", n(-w), n(h), n(x), n(y)), 3 => format!("0 {} {} 0 {} {}", n(w), n(-h), n(x), n(y)), _ => format!("{} 0 0 {} {} {}", n(w), n(h), n(x), n(y)) };
        if img.is_some() {
            let i = self.image_no.iter().position(|v| *v == name).unwrap_or_else(|| { self.image_no.push(name.clone()); self.image_no.len() - 1 });
            self.page.images.insert(i);
            return self.out(&format!("q {m} cm /I{i} Do Q"));
        }
        self.out(&format!("q {m} cm 0.95 g 0.6 G 0 0 1 1 re f Q q {m} cm 0 0 1 1 re Q 0.6 G 0.5 w"));
        if p.dir == 0 {
            self.out(&format!("{} {} {} {} re S", n(x), n(y), n(w), n(h)));
            let label = name.rsplit(['/', '\\']).next().unwrap_or(&name).to_string();
            let wide = |c: char| if c.is_ascii() { 0.5 } else { 1.0 };
            let len: f64 = label.chars().map(wide).sum();
            let size = (w * 0.9 / len.max(1.0)).min(9.0).min(h * 0.6);
            if size > 1.0 {
                let font = if label.is_ascii() { PdfFont::Base(4) } else { PdfFont::Kanji { gothic: true, vertical: false, unicode: true } };
                self.page.fonts.insert(font);
                let mut hex = String::new();
                if label.is_ascii() { for b in label.bytes() { if let Some((c, _)) = fonts::base_glyph(4, if b == b' ' { "space" } else if b == b'\'' { "quotesingle" } else if b == b'_' { "underscore" } else { fonts::t1_name(b) }) { let _ = write!(hex, "{c:02x}"); } } }
                else { for u in label.encode_utf16() { let _ = write!(hex, "{u:04x}"); } }
                self.out(&format!("0.35 g BT /{} {} Tf {} {} Td <{hex}> Tj ET", font_key(font), n(size), n(x + (w - len * size) / 2.0), n(y + h / 2.0 - size * 0.35)));
            }
        }
        self.painted = None;
    }
    // tpic (picture 環境の拡張) の図形。単位は 1/1000 インチ、下向き
    fn tpic_op(&mut self, s: &str, p: &Pos) {
        let (k, r) = s.split_once(char::is_whitespace).unwrap_or((s, ""));
        let v = nums(r);
        let u = 0.072;
        let (x0, y0) = self.xy(p);
        match k {
            "pn" => self.tpic.pen = v.first().copied().unwrap_or(5.0) * u,
            "pa" => if let [a, b, ..] = v[..] && self.tpic.path.len() < 1_000_000 { self.tpic.path.push((x0 + a * u, y0 - b * u)); },
            "sh" => self.tpic.shade = Some(1.0 - v.first().copied().unwrap_or(0.5)),
            "wh" => self.tpic.shade = Some(1.0),
            "bk" => self.tpic.shade = Some(0.0),
            "tx" => self.tpic.shade = Some(0.5),
            "fp" | "ip" | "da" | "dt" | "sp" => {
                let path = std::mem::take(&mut self.tpic.path);
                let sh = self.tpic.shade.take();
                if path.len() < 2 { return; }
                let mut d = format!("{} {} m", n(path[0].0), n(path[0].1));
                if k == "sp" && path.len() > 2 {
                    let mid = |a: (f64, f64), b: (f64, f64)| ((a.0 + b.0) / 2.0, (a.1 + b.1) / 2.0);
                    let mut c = mid(path[0], path[1]);
                    let _ = write!(d, " {} {} l", n(c.0), n(c.1));
                    for i in 1..path.len() - 1 {
                        let (q, e) = (path[i], mid(path[i], path[i + 1]));
                        let _ = write!(d, " {} {} {} {} {} {} c", n(c.0 + (q.0 - c.0) * 2.0 / 3.0), n(c.1 + (q.1 - c.1) * 2.0 / 3.0), n(e.0 + (q.0 - e.0) * 2.0 / 3.0), n(e.1 + (q.1 - e.1) * 2.0 / 3.0), n(e.0), n(e.1));
                        c = e;
                    }
                    let e = path[path.len() - 1];
                    let _ = write!(d, " {} {} l", n(e.0), n(e.1));
                } else { for q in &path[1..] { let _ = write!(d, " {} {} l", n(q.0), n(q.1)); } }
                let l = v.first().map_or(3.6, |a| (a.abs() * 72.0).max(0.2));
                let dash = match k { "da" => format!("[{}] 0 d ", n(l)), "dt" => format!("[0 {}] 0 d 1 J ", n(l)), _ => String::new() };
                self.stroke(&d, &dash, sh, k != "ip");
            }
            "ar" | "ia" if v.len() >= 6 => {
                let sh = self.tpic.shade.take();
                let (cx, cy, rx, ry) = (x0 + v[0] * u, y0 - v[1] * u, v[2] * u, v[3] * u);
                let (a, mut b) = (v[4], v[5]);
                while b < a { b += std::f64::consts::TAU; }
                b = b.min(a + std::f64::consts::TAU);
                let c = ((b - a) / std::f64::consts::FRAC_PI_2).ceil().clamp(1.0, 4.0) as usize;
                let t = (b - a) / c as f64;
                let q = 4.0 / 3.0 * (t / 4.0).tan();
                let at = |g: f64| (cx + rx * g.cos(), cy - ry * g.sin());
                let s = at(a);
                let mut d = format!("{} {} m", n(s.0), n(s.1));
                for i in 0..c {
                    let (g, e) = (a + t * i as f64, a + t * (i + 1) as f64);
                    let (s, z) = (at(g), at(e));
                    let _ = write!(d, " {} {} {} {} {} {} c", n(s.0 - rx * q * g.sin()), n(s.1 - ry * q * g.cos()), n(z.0 + rx * q * e.sin()), n(z.1 + ry * q * e.cos()), n(z.0), n(z.1));
                }
                self.stroke(&d, "", sh, k == "ar");
            }
            _ => {}
        }
    }
    fn stroke(&mut self, d: &str, dash: &str, shade: Option<f64>, line: bool) {   // tpic の道を、線や塗りで描く
        self.paint();
        let pen = if self.tpic.pen > 0.0 { self.tpic.pen } else { 0.36 };
        let g = shade.map_or_default(|g| format!("{} g ", n(g.clamp(0.0, 1.0))));
        let op = match (shade.is_some(), line) { (true, true) => "B", (true, false) => "f", (false, true) => "S", _ => return };
        self.out(&format!("q {g}{dash}{} w {d} {op} Q", n(pen)));
    }
}

fn cos_sin(deg: f64) -> (f64, f64) { let r = (deg % 360.0).to_radians(); (r.cos(), r.sin()) }   // 角度 (度) の cos と sin
fn paren(s: &str) -> Option<String> { let a = s.find('(')? + 1; let b = s.rfind(')')?; (b > a).then(|| s[a..b].replace('\\', "")) }   // ( ) の中の文字 (\ は除く)
// dvipdfmx の図形の命令: 数と、線・面・色・行列の命令だけのときに通す
fn safe(s: &str) -> Option<String> {
    let s = s.replace('[', " [ ").replace(']', " ] ");
    let ok = |t: &str| t.parse::<f64>().is_ok_and(|v| v.is_finite()) || ["q", "Q", "cm", "w", "J", "j", "M", "d", "m", "l", "c", "v", "y", "h", "S", "s", "f", "F", "f*", "B", "B*", "b", "b*", "n", "W", "W*", "g", "G", "rg", "RG", "k", "K", "re", "i", "[", "]"].contains(&t);
    s.split_whitespace().all(ok).then_some(s)
}
fn parse_color(s: &str) -> Option<Color> {   // color の special の色の指定 (rgb・cmyk・gray・hsb・名前)
    let (k, r) = s.split_once(char::is_whitespace).unwrap_or((s, ""));
    let v = nums(r);
    match (k, v.len()) {
        ("rgb", 3) | ("cmyk", 4) | ("gray", 1) => Some(v),
        ("hsb", 3) => {
            let (h, s, b) = (v[0] * 6.0, v[1], v[2]);
            let f = |k: f64| { let k = (k + h).rem_euclid(6.0); b - b * s * k.min(4.0 - k).clamp(0.0, 1.0) };
            Some(vec![f(5.0), f(3.0), f(1.0)])
        }
        _ => NAMED.iter().find(|c| c.0.eq_ignore_ascii_case(k)).map(|c| c.1.iter().map(|&v| v as f64 / 100.0).collect()),
    }
}

// 字体 f の 2 バイトの字が、どれも JIS の番号の範囲か (そうでなければ Unicode)
fn all_jis(d: &[u8], f: u32) -> bool {
    let (mut r, mut cur) = (Rd { d, p: 0 }, 0);
    let Some(k) = d.get(14) else { return true };
    r.p = 15 + *k as usize;
    while let Some(o) = next(&mut r) {
        match o {
            Op::Font(k) => cur = k,
            Op::Char(c, _) if cur == f && !((0x21..=0x7E).contains(&(c >> 8)) && (0x21..=0x7E).contains(&(c & 255))) => return false,
            Op::Post | Op::Bad => break,
            _ => {}
        }
    }
    true
}
// ページの中の紙の大きさの special。戻り値は (幅, 高さ, 横向き)
fn page_size(d: &[u8], p: usize) -> (Option<(f64, f64)>, bool) {
    let (mut r, mut got, mut land) = (Rd { d, p }, None, false);
    while let Some(o) = next(&mut r) {
        match o {
            Op::Special(s) if s.len() < 400 => {
                let t = String::from_utf8_lossy(s).trim().to_ascii_lowercase();
                if t == "landscape" { land = true; }
                let v = if let Some(r) = t.strip_prefix("papersize") {
                    let v: Vec<f64> = r.trim_start_matches(['=', ' ']).split(',').filter_map(dimen).collect();
                    (v.len() == 2).then(|| (v[0], v[1]))
                } else if let Some(r) = t.strip_prefix("pdf:").map(str::trim).and_then(|r| r.strip_prefix("pagesize")) {
                    let w: Vec<&str> = r.split_whitespace().collect();
                    let g = |k: &str| w.iter().position(|t| *t == k).and_then(|i| w.get(i + 1)).and_then(|t| dimen(t));
                    g("width").zip(g("height"))
                } else { None };
                if let Some(v) = v && (10.0..=14400.0).contains(&v.0) && (10.0..=14400.0).contains(&v.1) { got = Some(v); }
            }
            Op::Eop | Op::Post | Op::Bad | Op::Bop => break,   /* 【追加】次の頁の始めでも打ち切る (EOP の無い BOP が並ぶと 2 乗だった) */
            _ => {}
        }
    }
    (got, land)
}

fn font_key(f: PdfFont) -> String {   // PDF の中の書体の名前
    match f {
        PdfFont::Type1(i) => format!("C{i}"),
        PdfFont::Base(i) => format!("B{i}"),
        PdfFont::Kanji { gothic, vertical, unicode } => format!("J{}{}{}", gothic as u8, vertical as u8, unicode as u8),
        PdfFont::Cid { gothic, vertical } => format!("D{}{}", gothic as u8, vertical as u8),
    }
}

pub fn convert(d: &[u8], pack: &Pack, pics: &HashMap<String, Image>) -> Result<Output, Error> {   // DVI を PDF にする
    let mut r = Rd { d, p: 0 };
    if r.u(1) != Some(247) { return Err(Error::NotDvi); }
    let id = r.u(1).ok_or(Error::NotDvi)?;
    if (5..=7).contains(&id) { return Err(Error::Xdv); }
    if !(2..=4).contains(&id) { return Err(Error::NotDvi); }
    let (num, den, mag, l) = (|| Some((r.u(4)?, r.u(4)?, r.u(4)?, r.u(1)?)))().ok_or(Error::NotDvi)?;
    r.bytes(l as usize).ok_or(Error::NotDvi)?;
    let k = num as f64 / den.max(1) as f64 * mag as f64 / 1000.0 / 254000.0 * 72.0;
    if !(k > 0.0 && k.is_finite()) { return Err(Error::NotDvi); }
    let blank = |w, h| Page { w, h, body: String::new(), fonts: BTreeSet::new(), images: BTreeSet::new() };
    let mut c = Conv { pack, pics, faces: Vec::new(), face_at: HashMap::new(), fonts: HashMap::new(), k, paper: (595.276, 841.89), page: blank(0.0, 0.0), run: None, colors: vec![vec![0.0]],
        painted: None, depth: 0, images: Vec::new(), image_no: Vec::new(), replaced: BTreeSet::new(), flags: 1, tpic: Tpic::default() };
    let mut pages: Vec<Page> = Vec::new();
    let (mut pos, mut stack, mut cur, mut inside) = (Pos::default(), Vec::<Pos>::new(), 0u32, false);
    loop {
        let Some(op) = next(&mut r) else { break };
        match op {
            Op::Bop => {
                if pages.len() >= MAX_PAGES { c.flags = c.flags & !1 | 8; break; }
                let (sz, land) = page_size(d, r.p);
                if let Some(s) = sz { c.paper = s; } else if land && c.paper.0 < c.paper.1 { c.paper = (c.paper.1, c.paper.0); }
                c.page = blank(c.paper.0, c.paper.1);
                c.painted = None;
                (pos, cur, inside) = (Pos::default(), 0, true);
                stack.clear();
            }
            Op::Eop => {
                if inside { c.end_page(&mut pages); }
                inside = false;
            }
            Op::Post => { c.flags &= !1; break; }
            Op::Bad => break,
            Op::FontDef(k, s, name) => {
                let kind = if let Some((g, v)) = fonts::cid_font(&name) { Kind::Cid(g, v) } else if let Some(j) = fonts::kanji(&name) { Kind::Kanji(j) } else { Kind::Latin(fonts::latin(&name)) };
                c.fonts.entry(k).or_insert(Font { scale: s as f64 * c.k, name, kind, glyphs: HashMap::new() });
            }
            _ if !inside => {}
            Op::Font(k) => cur = k,
            Op::Char(ch, adv) => {
                let Some(g) = c.glyph(cur, ch, d) else { c.flags |= 4; continue };
                let f = &c.fonts[&cur];
                let (scale, slant) = (f.scale, matches!(&f.kind, Kind::Latin(l) if l.slant));
                for q in &g.parts { c.put(&pos, scale, slant, q); }
                if adv { step(&mut pos, (g.w * scale / k).round() as i64); }
            }
            Op::Rule(a, b, adv) => { c.rule(&pos, a, b); if adv { step(&mut pos, b); } }
            Op::Push => if stack.len() < MAX_STACK { stack.push(pos); },
            Op::Pop => if let Some(q) = stack.pop() { pos = q; },
            Op::Right(v) => step(&mut pos, v),
            Op::W(v) => { if let Some(v) = v { pos.w = v; } let v = pos.w; step(&mut pos, v); }
            Op::X(v) => { if let Some(v) = v { pos.x = v; } let v = pos.x; step(&mut pos, v); }
            Op::Down(v) => down(&mut pos, v),
            Op::Y(v) => { if let Some(v) = v { pos.y = v; } let v = pos.y; down(&mut pos, v); }
            Op::Z(v) => { if let Some(v) = v { pos.z = v; } let v = pos.z; down(&mut pos, v); }
            Op::Dir(v) => pos.dir = if matches!(v, 1 | 3) { v } else { 0 },
            Op::Special(s) => c.special(s, &pos),
            Op::Nop => {}
        }
    }
    if inside { c.end_page(&mut pages); }
    if pages.is_empty() { return Err(Error::Empty); }
    Ok(c.finish(pages))
}
fn step(p: &mut Pos, v: i64) { match p.dir { 1 => p.v = p.v.saturating_add(v), 3 => p.v = p.v.saturating_sub(v), _ => p.h = p.h.saturating_add(v) } }   // 字や罫線の後に、書く向きに v だけ進む
fn down(p: &mut Pos, v: i64) { match p.dir { 1 => p.h = p.h.saturating_sub(v), 3 => p.h = p.h.saturating_add(v), _ => p.v = p.v.saturating_add(v) } }   // 行の向き (書く向きと直角) に v だけ進む

impl Conv<'_> {
    fn end_page(&mut self, pages: &mut Vec<Page>) {   // 今のページを閉じて控える
        self.flush();
        while self.depth > 0 { self.restore(); }
        self.tpic = Tpic::default();
        let p = std::mem::replace(&mut self.page, Page { w: 0.0, h: 0.0, body: String::new(), fonts: BTreeSet::new(), images: BTreeSet::new() });
        pages.push(p);
    }
    fn finish(self, pages: Vec<Page>) -> Output {   // ページの並びから PDF を組み立てる (書体・画像・ページ)
        let mut o = Pdf { b: b"%PDF-1.5\n%\xE2\xE3\xCF\xD3\n".to_vec(), at: vec![0; 2] };   // 1 目録、2 ページの木
        let used: BTreeSet<PdfFont> = pages.iter().flat_map(|p| p.fonts.iter().copied()).collect();
        let mut enc = 0;
        let mut ids: BTreeMap<PdfFont, usize> = BTreeMap::new();
        for f in used {
            let id = match f {
                PdfFont::Type1(i) => {
                    let f = &self.faces[i];
                    let file = o.stream(&format!("/Length1 {} /Length2 {} /Length3 0", f.clear.len(), f.bin.len()), &[&f.clear, &f.bin]);
                    let desc = o.obj(&format!("<< /Type /FontDescriptor /FontName /{} /Flags 4 /FontBBox [{}] /ItalicAngle 0 /Ascent 750 /Descent -250 /CapHeight 683 /StemV 69 /FontFile {file} 0 R >>", f.ps_name, f.bbox));
                    let w: Vec<String> = f.width.iter().map(|v| n(*v)).collect();
                    let uni = o.stream("", &[to_unicode(f).as_bytes()]);
                    o.obj(&format!("<< /Type /Font /Subtype /Type1 /BaseFont /{} /FirstChar 0 /LastChar 255 /Widths [{}] /FontDescriptor {desc} 0 R /ToUnicode {uni} 0 R >>", f.ps_name, w.join(" ")))
                }
                PdfFont::Base(i) => {
                    if enc == 0 {
                        let g: Vec<String> = BASE14.iter().map(|b| format!("/{}", b.0)).collect();
                        enc = o.obj(&format!("<< /Type /Encoding /Differences [1 {}] >>", g.join(" ")));
                    }
                    let w: Vec<String> = BASE14.iter().map(|b| fonts::base_glyph(i, b.0).map_or(0.0, |g| g.1).to_string()).collect();
                    o.obj(&format!("<< /Type /Font /Subtype /Type1 /BaseFont /{} /Encoding {enc} 0 R /FirstChar 1 /LastChar {} /Widths [{}] >>", fonts::BASE_FONTS[i], BASE14.len(), w.join(" ")))
                }
                PdfFont::Kanji { gothic, vertical, .. } | PdfFont::Cid { gothic, vertical } => {
                    let base = if gothic { "GothicBBB-Medium" } else { "Ryumin-Light" };
                    let v = vertical;
                    let cmap = match f { PdfFont::Kanji { unicode: true, .. } => if v { "UniJIS-UTF16-V" } else { "UniJIS-UTF16-H" }, PdfFont::Kanji { .. } => if v { "V" } else { "H" }, _ => if v { "Identity-V" } else { "Identity-H" } };
                    let desc = o.obj(&format!("<< /Type /FontDescriptor /FontName /{base} /Flags {} /FontBBox [0 -120 1000 880] /ItalicAngle 0 /Ascent 880 /Descent -120 /CapHeight 709 /StemV {} >>", if gothic { 4 } else { 6 }, if gothic { 99 } else { 69 }));
                    let kid = o.obj(&format!("<< /Type /Font /Subtype /CIDFontType0 /BaseFont /{base} /CIDSystemInfo << /Registry (Adobe) /Ordering (Japan1) /Supplement 6 >> /DW 1000 /DW2 [880 -1000] /FontDescriptor {desc} 0 R >>"));
                    o.obj(&format!("<< /Type /Font /Subtype /Type0 /BaseFont /{base}-{cmap} /Encoding /{cmap} /DescendantFonts [{kid} 0 R] >>"))
                }
            };
            ids.insert(f, id);
        }
        let pics: Vec<usize> = self.image_no.iter().map(|nm| {
            let i = &self.pics[nm];
            let cs = match i.comps { 1 => "DeviceGray", 4 => "DeviceCMYK", _ => "DeviceRGB" };
            o.stream(&format!("/Type /XObject /Subtype /Image /Width {} /Height {} /ColorSpace /{cs} /BitsPerComponent 8 /Filter /DCTDecode{}", i.w, i.h, if i.comps == 4 { " /Decode [1 0 1 0 1 0 1 0]" } else { "" }), &[&i.jpeg])
        }).collect();
        let mut kids = String::new();
        let count = pages.len();
        for p in pages {
            let body = o.stream("", &[p.body.as_bytes()]);
            let f: String = p.fonts.iter().map(|f| format!("/{} {} 0 R ", font_key(*f), ids[f])).collect();
            let x: String = p.images.iter().map(|i| format!("/I{i} {} 0 R ", pics[*i])).collect();
            let id = o.obj(&format!("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {} {}] /Resources << /Font << {f}>> /XObject << {x}>> >> /Contents {body} 0 R >>", n(p.w), n(p.h)));
            let _ = write!(kids, "{id} 0 R ");
        }
        o.set(1, "<< /Type /Catalog /Pages 2 0 R >>");
        o.set(2, &format!("<< /Type /Pages /Count {count} /Kids [{kids}] >>"));
        Output { pdf: o.end(), pages: count, images: self.images, replaced: self.replaced.into_iter().collect(), flags: self.flags }
    }
}
// 合字などを、検索できる字の並びにする
fn to_unicode(f: &Face) -> String {
    let m: Vec<String> = f.enc.iter().enumerate().filter_map(|(c, g)| {
        let t = match g.as_deref()? { "ff" => "ff", "fi" => "fi", "fl" => "fl", "ffi" => "ffi", "ffl" => "ffl", "visiblespace" => "\u{2423}", "dotlessj" => "\u{237}", "epsilon1" => "ε", "suppress" => "\u{338}", "square" => "□", "circlecopyrt" => "○", _ => return None };
        Some(format!("<{c:02x}> <{}>", t.encode_utf16().map(|u| format!("{u:04x}")).collect::<String>()))
    }).collect();
    format!("/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /Q def /CMapType 2 def\n1 begincodespacerange <00> <ff> endcodespacerange\n{} beginbfchar\n{}\nendbfchar endcmap CMapName currentdict /CMap defineresource pop end end", m.len(), m.join("\n"))
}

struct Pdf { b: Vec<u8>, at: Vec<usize> }   // 組み立て中の PDF (中身と、番号ごとの物の位置)
impl Pdf {
    fn put(&mut self, id: usize, s: &str) { self.at[id - 1] = self.b.len(); self.b.extend_from_slice(format!("{id} 0 obj\n{s}\nendobj\n").as_bytes()); }   // 番号 id の物を書く
    fn set(&mut self, id: usize, s: &str) { self.put(id, s); }   // 先に番号を取っておいた物を書く
    fn obj(&mut self, s: &str) -> usize { self.at.push(0); let id = self.at.len(); self.put(id, s); id }   // 新しい番号で物を書き、番号を返す
    fn stream(&mut self, dict: &str, parts: &[&[u8]]) -> usize {   // 新しい番号で流れ (stream) の物を書き、番号を返す
        self.at.push(self.b.len());
        let id = self.at.len();
        self.b.extend_from_slice(format!("{id} 0 obj\n<< {dict} /Length {} >>\nstream\n", parts.iter().map(|p| p.len()).sum::<usize>()).as_bytes());
        for p in parts { self.b.extend_from_slice(p); }
        self.b.extend_from_slice(b"\nendstream\nendobj\n");
        id
    }
    fn end(mut self) -> Vec<u8> {   // 相互参照の表と末尾を付けて、PDF の中身を返す
        let x = self.b.len();
        let mut s = format!("xref\n0 {}\n0000000000 65535 f \n", self.at.len() + 1);
        for a in &self.at { let _ = writeln!(s, "{a:010} 00000 n "); }
        let _ = write!(s, "trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{x}\n%%EOF\n", self.at.len() + 1);
        self.b.extend_from_slice(s.as_bytes());
        self.b
    }
}
// dvips の色の名前 (dvipsnam.def) と CMYK (1/100)
const NAMED: [(&str, [u8; 4]); 68] = [
    ("GreenYellow", [15, 0, 69, 0]), ("Yellow", [0, 0, 100, 0]), ("Goldenrod", [0, 10, 84, 0]), ("Dandelion", [0, 29, 84, 0]), ("Apricot", [0, 32, 52, 0]),
    ("Peach", [0, 50, 70, 0]), ("Melon", [0, 46, 50, 0]), ("YellowOrange", [0, 42, 100, 0]), ("Orange", [0, 61, 87, 0]), ("BurntOrange", [0, 51, 100, 0]),
    ("Bittersweet", [0, 75, 100, 24]), ("RedOrange", [0, 77, 87, 0]), ("Mahogany", [0, 85, 87, 35]), ("Maroon", [0, 87, 68, 32]), ("BrickRed", [0, 89, 94, 28]),
    ("Red", [0, 100, 100, 0]), ("OrangeRed", [0, 100, 50, 0]), ("RubineRed", [0, 100, 13, 0]), ("WildStrawberry", [0, 96, 39, 0]), ("Salmon", [0, 53, 38, 0]),
    ("CarnationPink", [0, 63, 0, 0]), ("Magenta", [0, 100, 0, 0]), ("VioletRed", [0, 81, 0, 0]), ("Rhodamine", [0, 82, 0, 0]), ("Mulberry", [34, 90, 0, 2]),
    ("RedViolet", [7, 90, 0, 34]), ("Fuchsia", [47, 91, 0, 8]), ("Lavender", [0, 48, 0, 0]), ("Thistle", [12, 59, 0, 0]), ("Orchid", [32, 64, 0, 0]),
    ("DarkOrchid", [40, 80, 20, 0]), ("Purple", [45, 86, 0, 0]), ("Plum", [50, 100, 0, 0]), ("Violet", [79, 88, 0, 0]), ("RoyalPurple", [75, 90, 0, 0]),
    ("BlueViolet", [86, 91, 0, 4]), ("Periwinkle", [57, 55, 0, 0]), ("CadetBlue", [62, 57, 23, 0]), ("CornflowerBlue", [65, 13, 0, 0]), ("MidnightBlue", [98, 13, 0, 43]),
    ("NavyBlue", [94, 54, 0, 0]), ("RoyalBlue", [100, 50, 0, 0]), ("Blue", [100, 100, 0, 0]), ("Cerulean", [94, 11, 0, 0]), ("Cyan", [100, 0, 0, 0]),
    ("ProcessBlue", [96, 0, 0, 0]), ("SkyBlue", [62, 0, 12, 0]), ("Turquoise", [85, 0, 20, 0]), ("TealBlue", [86, 0, 34, 2]), ("Aquamarine", [82, 0, 30, 0]),
    ("BlueGreen", [85, 0, 33, 0]), ("Emerald", [100, 0, 50, 0]), ("JungleGreen", [99, 0, 52, 0]), ("SeaGreen", [69, 0, 50, 0]), ("Green", [100, 0, 100, 0]),
    ("ForestGreen", [91, 0, 88, 12]), ("PineGreen", [92, 0, 59, 25]), ("LimeGreen", [50, 0, 100, 0]), ("YellowGreen", [44, 0, 74, 0]), ("SpringGreen", [26, 0, 76, 0]),
    ("OliveGreen", [64, 0, 95, 40]), ("RawSienna", [0, 72, 100, 45]), ("Sepia", [0, 83, 100, 70]), ("Brown", [0, 81, 100, 60]), ("Tan", [14, 42, 56, 0]),
    ("Gray", [0, 0, 0, 50]), ("Black", [0, 0, 0, 100]), ("White", [0, 0, 0, 0]),
];
