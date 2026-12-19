// 【追加 0.10754】スライドを SVG にする。
//   座標はマスター単位 (576 で 1 インチ) のまま viewBox に使い、文字の大きさは 1 pt = 8。
//   描く順: 背景 → マスターの図形 (スライドが「マスターの図形を使う」とき。場所取りは日付・番号・フッターだけ) → スライドの図形。
//   図形: 形 (geom.rs)・塗り (一色・グラデーション・図)・線 (色・太さ・点線・矢印)・回転と反転・グループ。
//   文字: foreignObject の中の XHTML (段落・文字の書式・箇条書き・字下げ・行間)。折り返しはブラウザに任せる。
//   書式は 文書の既定 (Environment) → マスターの本文の種類ごとの書式 (段ごと) → 段落・文字の書式 の順に重ねる ([MS-PPT] 2.9)。
//   図は href="qd-blip:番号" にしておき、JS (ppt-wasm.ts) が data: URL に差し替える (EMF・WMF は Qolédé の描き手で SVG にする)。
use crate::art::{self, Prop};
use crate::doc::{Doc, SlideRef};
use crate::geom::{self, f};
use crate::rec::*;
use crate::slide::{self, Node};
use crate::text::{self, Body, Cf, Color, Pf};
use std::fmt::Write as _;

const EMU: f64 = 914400.0 / 576.0;   // EMU → マスター単位

/// 文字の書式の組 (本文の種類ごとに段 5 つ)
type Lv = [(Pf, Cf); 5];
pub struct Ctx<'a> {
    d: &'a Doc,
    scheme: [u32; 8],
    fonts: Vec<String>,
    base_pf: Pf, base_cf: Cf,
    env: Vec<(u16, Lv)>,      // 文書の既定 (Environment の TxMasterStyleAtom)
    styles: Vec<(u16, Lv)>,   // マスターの書式
    hf: Option<Hf>,
    num: usize,
    today: &'a [String],
    mprops: Vec<(u32, Vec<Prop>)>,   // マスターの図形の性質 (図形の番号 → 性質。hspMaster で引く)
    o: String,
    ids: usize,
}
#[derive(Clone, Default)]
struct Hf { flags: u16, fmt: i16, date: String, header: String, footer: String }

fn hf_read(s: &[u8], r: &Rec) -> Hf {
    let mut h = Hf::default();
    for k in kids(s, r) {
        match k.typ {
            0x0FDA if k.len() >= 4 => { h.fmt = u16le(s, k.start) as i16; h.flags = u16le(s, k.start + 2) as u16; }
            0x0FBA => {
                let u: Vec<u16> = (0..k.len() / 2).map(|i| u16le(s, k.start + i * 2) as u16).collect();
                let t = String::from_utf16_lossy(&u);
                match k.inst { 0 => h.date = t, 1 => h.header = t, 2 => h.footer = t, _ => {} }
            }
            _ => {}
        }
    }
    h
}
fn merge_pf(b: &mut Pf, o: &Pf) {
    if let Some(v) = o.bullet_flags {
        let m = o.mask & 0xF;
        let old = b.bullet_flags.unwrap_or(0);
        b.bullet_flags = Some((old & !(m as u16)) | (v & m as u16));
    }
    macro_rules! take { ($($f:ident),*) => { $( if o.$f.is_some() { b.$f = o.$f.clone(); } )* } }
    take!(bullet_char, bullet_font, bullet_size, bullet_color, align, line_spacing, space_before, space_after, left_margin, indent, tab_size, font_align, wrap, dir);
    if !o.tabs.is_empty() { b.tabs = o.tabs.clone(); }
}
fn merge_cf(b: &mut Cf, o: &Cf) {
    if let Some(v) = o.style {
        let m = (o.mask & 0xFFFF) as u16;
        let old = b.style.unwrap_or(0);
        b.style = Some((old & !m) | (v & m));
    }
    macro_rules! take { ($($f:ident),*) => { $( if o.$f.is_some() { b.$f = o.$f.clone(); } )* } }
    take!(font, ea_font, ansi_font, sym_font, size, color, pos);
}
fn styles_of(s: &[u8], r: &Rec) -> Vec<(u16, Lv)> {
    let mut out = Vec::new();
    for t in kids(s, r).filter(|k| k.typ == text::RT_TX_MASTER_STYLE) {
        let lv = text::master_style(s, &t);
        let mut a: Lv = Default::default();
        for (i, x) in lv.into_iter().enumerate().take(5) { a[i] = x; }
        out.push((t.inst, a));
    }
    out
}
fn esc(o: &mut String, s: &str) {
    for c in s.chars() {
        match c { '&' => o.push_str("&amp;"), '<' => o.push_str("&lt;"), '>' => o.push_str("&gt;"), '"' => o.push_str("&quot;"),
            c if (c as u32) < 0x20 || c == '\u{FFFE}' || c == '\u{FFFF}' => {}, c => o.push(c) }
    }
}
fn hex(o: &mut String, rgb: u32) { let _ = write!(o, "#{:02x}{:02x}{:02x}", rgb & 0xFF, (rgb >> 8) & 0xFF, (rgb >> 16) & 0xFF); }

impl<'a> Ctx<'a> {
    fn p(&self, ps: &[Prop], id: u16) -> Option<u32> { art::prop(ps, id).map(|p| p.val) }
    fn pi(&self, ps: &[Prop], id: u16) -> Option<i32> { self.p(ps, id).map(|v| v as i32) }
    /// 真偽の組の性質 (下 16 ビットが値、上 16 ビットが使う印) の bit。無ければ dflt
    fn flag(&self, ps: &[Prop], id: u16, bit: u32, dflt: bool) -> bool {
        match self.p(ps, id) { Some(v) if v & (1 << (bit + 16)) != 0 => v & (1 << bit) != 0, _ => dflt }
    }
    /// OfficeArtCOLORREF → 0xBBGGRR (配色の番号・系の色 (塗り・線の色を指すもの) も解く)
    fn color(&self, v: u32, fill: u32, line: u32) -> u32 {
        let fl = v >> 24;
        if fl & 0x08 != 0 { return self.scheme[(v & 0xFF) as usize % 8] & 0xFFFFFF; }
        if fl & 0x10 != 0 {
            let idx = v & 0xFF;
            let base = match idx { 0xF0 | 0xF7 => fill, 0xF1 | 0xF2 | 0xF6 => line, 0xF5 => fill, _ => 0x808080 };
            let (op, amt) = ((v >> 8) & 0xFF, ((v >> 16) & 0xFF) as f64 / 255.0);
            let m = |c: u32| -> u32 {
                let c = c as f64;
                (match op & 0x0F { 1 => c * amt, 2 => 255.0 - (255.0 - c) * amt, 3 => c + 255.0 * amt, 4 => c - 255.0 * amt, 6 => 255.0 - c, _ => c }).clamp(0.0, 255.0) as u32
            };
            return m(base & 0xFF) | m((base >> 8) & 0xFF) << 8 | m((base >> 16) & 0xFF) << 16;
        }
        v & 0xFFFFFF
    }
    fn text_color(&self, c: &Color) -> u32 {
        if c.idx == 0xFE { c.r as u32 | (c.g as u32) << 8 | (c.b as u32) << 16 } else if c.idx < 8 { self.scheme[c.idx as usize] & 0xFFFFFF } else { c.r as u32 | (c.g as u32) << 8 | (c.b as u32) << 16 }
    }
    fn id(&mut self) -> usize { self.ids += 1; self.ids }

    /// 本文の種類 t・段 lv の書式 (既定 → マスター → 親の種類)
    fn level(&self, t: u32, lv: usize) -> (Pf, Cf) {
        let (mut pf, mut cf) = (self.base_pf.clone(), self.base_cf.clone());
        let parent: Option<u16> = match t { 5 | 7 | 8 => Some(1), 6 => Some(0), _ => None };
        let apply = |pf: &mut Pf, cf: &mut Cf, list: &[(u16, Lv)], inst: u16| {
            if let Some((_, l)) = list.iter().find(|x| x.0 == inst) { for k in 0..=lv.min(4) { merge_pf(pf, &l[k].0); merge_cf(cf, &l[k].1); } }
        };
        apply(&mut pf, &mut cf, &self.env, 4);
        if t == 4 { apply(&mut pf, &mut cf, &self.styles, 4); }
        if let Some(p) = parent { apply(&mut pf, &mut cf, &self.styles, p); }
        if t != 4 { apply(&mut pf, &mut cf, &self.styles, t as u16); }
        (pf, cf)
    }
}

/// 図形の箱 (マスター単位) と回転・反転
#[derive(Clone, Copy)]
struct Bx { x: f64, y: f64, w: f64, h: f64 }

/// 1 枚を SVG にする。kind 0 = スライド、1 = マスター。num はスライドの番号 (1 から)
pub fn svg(d: &Doc, sr: &SlideRef, kind: u8, num: usize, today: &[String]) -> String {
    let s = &d.s;
    let master = if kind == 0 { d.masters.iter().find(|m| m.id == sr.master) } else { None };
    // 書式の元になるマスター (タイトルのマスターはスライドの入れ物で、その上のマスターの書式を使う)
    let mut style_master = master.or(Some(sr));
    for _ in 0..4 {
        match style_master {
            Some(m) if m.rec.is_some_and(|r| r.typ == RT_SLIDE) && m.master != 0 => { style_master = d.masters.iter().find(|x| x.id == m.master).or(style_master); if style_master.is_some_and(|x| x.master == 0) { break; } }
            _ => break,
        }
    }
    let flags = sr.rec.and_then(|r| kid(s, &r, RT_SLIDE_ATOM)).filter(|a| a.len() >= 24).map_or(if kind == 0 { 7 } else { 0 }, |a| u16le(s, a.start + 20));
    let scheme_of = |r: Option<Rec>| -> Option<[u32; 8]> {
        let r = r?;
        let c = kids(s, &r).find(|k| k.typ == 0x07F0 && k.inst == 1 && k.len() >= 32)?;
        let mut a = [0u32; 8];
        for (k, v) in a.iter_mut().enumerate() { *v = u32le(s, c.start + k * 4); }
        Some(a)
    };
    let scheme = (if flags & 2 != 0 { None } else { scheme_of(sr.rec) })
        .or_else(|| master.and_then(|m| scheme_of(m.rec)))
        .or_else(|| style_master.and_then(|m| scheme_of(m.rec)))
        .or_else(|| scheme_of(sr.rec))
        .unwrap_or([0xFFFFFF, 0, 0x808080, 0, 0xCCCCCC, 0x996633, 0xFF0000, 0x808080]);
    let mut fonts = Vec::new();
    let (mut base_pf, mut base_cf, mut env) = (Pf::default(), Cf::default(), Vec::new());
    if let Some(dr) = d.doc {
        if let Some(e) = kid(s, &dr, slide::RT_ENVIRONMENT) {
            if let Some(fc) = kid(s, &e, slide::RT_FONT_COLLECTION) {
                for fe in kids(s, &fc).filter(|k| k.typ == text::RT_FONT_ENTITY && k.len() >= 64) {
                    let u: Vec<u16> = (0..32).map(|i| u16le(s, fe.start + i * 2) as u16).take_while(|&c| c != 0).collect();
                    let i = fe.inst as usize;
                    if fonts.len() <= i { fonts.resize(i + 1, String::new()); }
                    fonts[i] = String::from_utf16_lossy(&u);
                }
            }
            // 既定の段落と文字の書式 (TextPFExceptionAtom 0x0FA5・TextCFExceptionAtom 0x0FA4。頭に 2 バイトの予備がある)
            if let Some(a) = kid(s, &e, 0x0FA5) { let mut r = text::Rd { d: s, p: a.start + 2, end: a.end, bad: false }; base_pf = text::read_pf(&mut r); }
            if let Some(a) = kid(s, &e, 0x0FA4) { let mut r = text::Rd { d: s, p: a.start, end: a.end, bad: false }; base_cf = text::read_cf(&mut r); }
            env = styles_of(s, &e);
        }
    }
    let styles = style_master.and_then(|m| m.rec).map_or(vec![], |r| styles_of(s, &r));
    // ヘッダーとフッター: スライドのもの、無ければ文書のもの (instance 3)
    let hf = sr.rec.and_then(|r| kid(s, &r, slide::RT_HEADERS_FOOTERS)).or_else(|| d.doc.and_then(|dr| kids(s, &dr).find(|k| k.typ == slide::RT_HEADERS_FOOTERS && k.inst == 3))).map(|r| hf_read(s, &r));
    let mut mprops = Vec::new();
    fn walk_props(n: &Node, out: &mut Vec<(u32, Vec<Prop>)>) { if n.art.spid != 0 { out.push((n.art.spid, n.art.props.clone())); } for k in &n.kids { walk_props(k, out); } }
    for m in &d.masters { if let Some(t) = slide::tree(d, m).0 { walk_props(&t, &mut mprops); } }
    let mut c = Ctx { d, scheme, fonts, base_pf, base_cf, env, styles, hf, num, today, mprops, o: String::new(), ids: 0 };
    let (w, h) = (d.w as f64, d.h as f64);
    let _ = write!(c.o, "<svg xmlns=\"http://www.w3.org/2000/svg\" xmlns:xlink=\"http://www.w3.org/1999/xlink\" viewBox=\"0 0 {} {}\" width=\"{}\" height=\"{}\">", d.w, d.h, (w / 6.0).round(), (h / 6.0).round());
    let _ = write!(c.o, "<rect width=\"{}\" height=\"{}\" fill=\"#fff\"/>", d.w, d.h);
    // 背景
    let (tree, bg) = slide::tree(d, sr);
    let bg_node = if kind == 0 && flags & 4 != 0 { master.and_then(|m| slide::tree(d, m).1) } else { bg };
    if let Some(b) = bg_node.or_else(|| if kind == 0 { master.and_then(|m| slide::tree(d, m).1) } else { None }) {
        let full = Bx { x: 0.0, y: 0.0, w, h };
        let parts = geom::rect(w, h);
        let fill = fill_attr(&mut c, &b.art.props, full);
        if let Some(fl) = fill { let _ = write!(c.o, "<path d=\"{}\" {}/>", parts[0].d, fl); }
    }
    // マスターの図形
    if kind == 0 && flags & 1 != 0 {
        let own: Vec<u8> = tree.as_ref().map_or(vec![], |t| { let mut v = vec![]; collect_ph(t, &mut v); v });
        if let Some(mm) = master {
            // タイトルのマスター (スライドの入れ物) が「マスターの図形を使う」なら、先にその上のマスターの図形
            if mm.rec.is_some_and(|r| r.typ == RT_SLIDE) {
                let mflags = mm.rec.and_then(|r| kid(s, &r, RT_SLIDE_ATOM)).filter(|a| a.len() >= 24).map_or(0, |a| u16le(s, a.start + 20));
                if mflags & 1 != 0 {
                    if let Some(main) = d.masters.iter().find(|y| y.id == mm.master) {
                        if let Some(t) = slide::tree(d, main).0 { for k in &t.kids { draw(&mut c, k, None, true, &own); } }
                    }
                }
            }
            if let Some(t) = slide::tree(d, mm).0 { for k in &t.kids { draw(&mut c, k, None, true, &own); } }
        }
    }
    if let Some(t) = &tree { for k in &t.kids { draw(&mut c, k, None, kind == 1, &[]); } }
    c.o.push_str("</svg>");
    c.o
}
fn collect_ph(n: &Node, v: &mut Vec<u8>) { if let Some(p) = n.ph { v.push(p.1); } for k in &n.kids { collect_ph(k, v); } }

/// 子の座標をスライドの座標に直す写し (グループの座標の範囲 → グループの箱)
type Map = Option<([f64; 4], Bx)>;
fn map_rect(m: &Map, r: [i32; 4]) -> Bx {
    let (l, t, rr, b) = (r[0] as f64, r[1] as f64, r[2] as f64, r[3] as f64);
    match m {
        Some((g, o)) => {
            let (gw, gh) = (g[2] - g[0], g[3] - g[1]);
            let sx = if gw != 0.0 { o.w / gw } else { 1.0 };
            let sy = if gh != 0.0 { o.h / gh } else { 1.0 };
            Bx { x: o.x + (l - g[0]) * sx, y: o.y + (t - g[1]) * sy, w: (rr - l) * sx, h: (b - t) * sy }
        }
        None => Bx { x: l, y: t, w: rr - l, h: b - t },
    }
}

/// 図形 1 つ (グループなら中も) を描く。from_master: マスターから描く (場所取りは日付・番号・フッター・ヘッダーだけ。own にある種類は除く)
fn draw(c: &mut Ctx, n0: &Node, m: Option<([f64; 4], Bx)>, from_master: bool, own: &[u8]) {
    // マスターの図形 (hspMaster 0x301) があれば、無い性質はそこから (真偽の組は使う印の無いビットだけ)
    let merged;
    let n = if let Some(hm) = art::prop(&n0.art.props, 0x301).map(|p| p.val).filter(|&v| v != 0) {
        match c.mprops.iter().find(|x| x.0 == hm) {
            Some((_, mp)) => {
                let mut nn = n0.clone();
                for p in mp {
                    match nn.art.props.iter_mut().find(|x| x.id == p.id) {
                        Some(own) if p.id & 0x3F == 0x3F => {
                            // 真偽の組: 自分の使う印 (上 16 ビット) が立っていないビットはマスターから
                            let use_own = own.val >> 16;
                            let take = !use_own & (p.val >> 16);
                            own.val = (own.val & !(take | take << 16)) | (p.val & (take | take << 16));
                        }
                        Some(_) => {}
                        None => nn.art.props.push(p.clone()),
                    }
                }
                merged = nn;
                &merged
            }
            None => n0,
        }
    } else { n0 };
    let a = &n.art;
    if a.flags & 0x400 != 0 { return; }   // 背景の図形
    if from_master {
        if let Some(p) = n.ph {
            // 日付 7・番号 8・フッター 9・ヘッダー 10 (マスター側の種類)。スライドに同じものがあればそちら
            let want = match p.1 { 7 => 0x1, 8 => 0x8, 9 => 0x20, 10 => 0x10, _ => 0 };
            if want == 0 { return; }
            let slide_ph = match p.1 { 7 => 7, 8 => 8, 9 => 9, 10 => 10, _ => 0 };
            if own.contains(&slide_ph) { return; }
            let on = c.hf.as_ref().map_or(false, |h| h.flags & want != 0);
            if !on { return; }
        }
    }
    // 隠れた図形 (Group Shape の性質 0x3BF の fHidden = bit 1)
    if c.flag(&a.props, 0x3BF, 1, false) { return; }
    let r = a.child.filter(|_| m.is_some()).or(a.anchor);
    let Some(r) = r else {
        // 位置の無いもの: 文字だけのスライドの本文は上から順に置く
        if n.body.is_some() && m.is_none() { /* 位置が無ければ描かない */ }
        return;
    };
    let mut bx = map_rect(&m, r);
    let rot = c.pi(&a.props, 0x0004).map_or(0.0, |v| v as f64 / 65536.0);
    let nr = rot.rem_euclid(360.0);
    if (45.0..135.0).contains(&nr) || (225.0..315.0).contains(&nr) {
        // 回転が 45〜135 度・225〜315 度のものは、回したあとの外の四角が記録されている
        let (cx, cy) = (bx.x + bx.w / 2.0, bx.y + bx.h / 2.0);
        bx = Bx { x: cx - bx.h / 2.0, y: cy - bx.w / 2.0, w: bx.h, h: bx.w };
    }
    let (fh, fv) = (a.flags & 0x40 != 0, a.flags & 0x80 != 0);
    let (cx, cy) = (bx.x + bx.w / 2.0, bx.y + bx.h / 2.0);
    let mut tr = String::new();
    if rot != 0.0 { tr.push_str("rotate("); f(&mut tr, rot); tr.push(' '); f(&mut tr, cx); tr.push(' '); f(&mut tr, cy); tr.push(')'); }
    if a.flags & 0x1 != 0 && !n.kids.is_empty() {
        // グループ
        if fh || fv {
            let _ = write!(tr, " translate({} {}) scale({} {}) translate({} {})", cx, cy, if fh { -1 } else { 1 }, if fv { -1 } else { 1 }, -cx, -cy);
        }
        let g = a.group.map(|g| [g[0] as f64, g[1] as f64, g[2] as f64, g[3] as f64]).unwrap_or([0.0, 0.0, bx.w, bx.h]);
        if tr.is_empty() { c.o.push_str("<g>"); } else { let _ = write!(c.o, "<g transform=\"{}\">", tr.trim()); }
        for k in &n.kids { draw(c, k, Some((g, bx)), from_master, own); }
        c.o.push_str("</g>");
        return;
    }
    let _ = write!(c.o, "<g transform=\"translate(");
    f(&mut c.o, bx.x); c.o.push(' '); f(&mut c.o, bx.y);
    c.o.push(')');
    c.o.push('"');
    c.o.push('>');
    if rot != 0.0 {
        // 回転は箱の中心で (translate の後の座標)
        c.o.push_str("<g transform=\"rotate(");
        f(&mut c.o, rot); c.o.push(' '); f(&mut c.o, bx.w / 2.0); c.o.push(' '); f(&mut c.o, bx.h / 2.0);
        c.o.push_str(")\">");
    }
    let flip = if fh || fv {
        let mut t = String::new();
        let _ = write!(t, " transform=\"translate({} {}) scale({} {})\"", if fh { bx.w } else { 0.0 }, if fv { bx.h } else { 0.0 }, if fh { -1 } else { 1 }, if fv { -1 } else { 1 });
        t
    } else { String::new() };
    shape_body(c, n, bx, &flip);
    if let Some(b) = &n.body { text_box(c, n, b, bx); }
    if rot != 0.0 { c.o.push_str("</g>"); }
    c.o.push_str("</g>");
}

/// 形・塗り・線・図
fn shape_body(c: &mut Ctx, n: &Node, bx: Bx, flip: &str) {
    let a = &n.art;
    let ps = &a.props;
    let (w, h) = (bx.w.max(0.0), bx.h.max(0.0));
    let local = Bx { x: 0.0, y: 0.0, w, h };
    // 図 (形 75 の絵の枠、または pib のあるもの)
    if let Some(pib) = art::prop(ps, 0x0104).filter(|p| p.val > 0).map(|p| p.val) {
        let crop = |id: u16| c.pi(ps, id).map_or(0.0, |v| v as f64 / 65536.0);
        let (ct, cb, cl, cr) = (crop(0x100), crop(0x101), crop(0x102), crop(0x103));
        let (vw, vh) = ((1.0 - cl - cr).max(0.001), (1.0 - ct - cb).max(0.001));
        let _ = write!(c.o, "<svg x=\"0\" y=\"0\" width=\"");
        f(&mut c.o, w); c.o.push_str("\" height=\""); f(&mut c.o, h);
        c.o.push_str("\" viewBox=\"");
        f(&mut c.o, cl * 1000.0); c.o.push(' '); f(&mut c.o, ct * 1000.0); c.o.push(' '); f(&mut c.o, vw * 1000.0); c.o.push(' '); f(&mut c.o, vh * 1000.0);
        let _ = write!(c.o, "\" preserveAspectRatio=\"none\"{}><image width=\"1000\" height=\"1000\" preserveAspectRatio=\"none\" href=\"qd-blip:{}\"/></svg>", flip, pib);
    }
    let t = a.typ;
    if t == 75 && art::prop(ps, 0x0104).is_some() && art::prop(ps, 0x01C0).is_none() { return; }
    let parts = if t == 0 {
        let verts = array_pts(c, ps, 0x0145);
        let segs: Vec<u16> = array_vals(c, ps, 0x0146).into_iter().map(|v| v as u16).collect();
        let geo = [c.pi(ps, 0x140).unwrap_or(0) as f64, c.pi(ps, 0x141).unwrap_or(0) as f64, c.pi(ps, 0x142).unwrap_or(21600) as f64, c.pi(ps, 0x143).unwrap_or(21600) as f64];
        if verts.is_empty() { geom::rect(w, h) } else { geom::custom(&verts, &segs, geo, w, h) }
    } else if t == 1 || t == 202 || t == 75 {
        geom::rect(w, h)
    } else {
        let mut adj = [None; 8];
        for (i, v) in adj.iter_mut().enumerate() { *v = c.pi(ps, 0x147 + i as u16); }
        geom::preset(t, w, h, &adj)
    };
    let line_shape = matches!(t, 20 | 32..=40);
    let filled = !line_shape && c.flag(ps, 0x1BF, 4, t != 202 && !(t == 0 && false));
    let fill = if filled { fill_attr(c, ps, local) } else { None };
    let line = if c.flag(ps, 0x1FF, 3, t != 202) { line_attr(c, ps) } else { None };
    if fill.is_none() && line.is_none() { return; }
    for p in parts {
        c.o.push_str("<path d=\"");
        c.o.push_str(p.d.trim());
        c.o.push('"');
        match (&fill, p.fill) { (Some(fl), true) => { c.o.push(' '); c.o.push_str(fl); } _ => c.o.push_str(" fill=\"none\"") }
        match (&line, p.stroke) { (Some(l), true) => { c.o.push(' '); c.o.push_str(&l.0); } _ => {} }
        c.o.push_str(flip);
        c.o.push_str("/>");
    }
    // 矢印 (線の形の終わり)
    if let Some((_, col, wd)) = &line {
        if line_shape {
            let (x0, y0, x1, y1) = { let (sx, sy) = (if a.flags & 0x40 != 0 { w } else { 0.0 }, if a.flags & 0x80 != 0 { h } else { 0.0 }); (sx, sy, w - sx, h - sy) };
            for (id, (px, py, qx, qy)) in [(0x1D0u16, (x1, y1, x0, y0)), (0x1D1, (x0, y0, x1, y1))] {
                let k = c.p(ps, id).unwrap_or(0);
                if k == 0 { continue; }
                let len = (qx - px).hypot(qy - py);
                if len <= 0.0 { continue; }
                let (ux, uy) = ((qx - px) / len, (qy - py) / len);
                let s = wd.max(4.0) * 3.0;
                let (bx0, by0) = (qx - ux * s, qy - uy * s);
                let (nx, ny) = (-uy * s / 2.0, ux * s / 2.0);
                c.o.push_str("<path d=\"M");
                f(&mut c.o, qx); c.o.push(','); f(&mut c.o, qy); c.o.push_str(" L"); f(&mut c.o, bx0 + nx); c.o.push(','); f(&mut c.o, by0 + ny);
                c.o.push_str(" L"); f(&mut c.o, bx0 - nx); c.o.push(','); f(&mut c.o, by0 - ny); c.o.push_str(" Z\" fill=\""); hex(&mut c.o, *col);
                c.o.push_str("\"/>");
            }
        }
    }
}
fn array_vals(c: &Ctx, ps: &[Prop], id: u16) -> Vec<i32> {
    let s = &c.d.s;
    let Some(p) = art::prop(ps, id) else { return vec![] };
    let Some((a, e)) = p.data else { return vec![] };
    let d = &s[a..e];
    if d.len() < 6 { return vec![]; }
    let ne = u16le(d, 0) as usize;
    let cb = u16le(d, 4) as u16;
    let mut out = Vec::new();
    let mut q = 6;
    for _ in 0..ne.min(200_000) {
        match cb {
            0xFFF0 => { if q + 4 > d.len() { break; } out.push(u16le(d, q) as u16 as i16 as i32); out.push(u16le(d, q + 2) as u16 as i16 as i32); q += 4; }
            2 => { if q + 2 > d.len() { break; } out.push(u16le(d, q) as i32); q += 2; }
            4 => { if q + 4 > d.len() { break; } out.push(i32le(d, q)); q += 4; }
            8 => { if q + 8 > d.len() { break; } out.push(i32le(d, q)); out.push(i32le(d, q + 4)); q += 8; }
            _ => break,
        }
    }
    out
}
fn array_pts(c: &Ctx, ps: &[Prop], id: u16) -> Vec<(f64, f64)> {
    array_vals(c, ps, id).chunks_exact(2).map(|p| (p[0] as f64, p[1] as f64)).collect()
}
/// 塗りの属性 (fill="…" と透明)。塗らないなら None
fn fill_attr(c: &mut Ctx, ps: &[Prop], bx: Bx) -> Option<String> {
    if !c.flag(ps, 0x1BF, 4, true) { return None; }
    let ft = c.p(ps, 0x180).unwrap_or(0);
    let col = c.color(c.p(ps, 0x181).unwrap_or(0xFFFFFF), 0xFFFFFF, 0);
    let back = c.color(c.p(ps, 0x183).unwrap_or(0xFFFFFF), col, 0);
    let op = c.p(ps, 0x182).map_or(1.0, |v| v as f64 / 65536.0).clamp(0.0, 1.0);
    let mut o = String::new();
    match ft {
        2 | 3 => {
            // 図の塗り (並べる 2・伸ばす 3)
            if let Some(pib) = c.p(ps, 0x186).filter(|&v| v > 0) {
                let id = c.id();
                let _ = write!(c.o, "<defs><pattern id=\"qf{}\" patternUnits=\"userSpaceOnUse\" x=\"0\" y=\"0\" width=\"", id);
                f(&mut c.o, bx.w.max(1.0)); c.o.push_str("\" height=\""); f(&mut c.o, bx.h.max(1.0));
                let _ = write!(c.o, "\"><image width=\"");
                f(&mut c.o, bx.w.max(1.0)); c.o.push_str("\" height=\""); f(&mut c.o, bx.h.max(1.0));
                let _ = write!(c.o, "\" preserveAspectRatio=\"none\" href=\"qd-blip:{}\"/></pattern></defs>", pib);
                let _ = write!(o, "fill=\"url(#qf{})\"", id);
                return Some(o);
            }
            o.push_str("fill=\""); hex(&mut o, col); o.push('"');
        }
        4..=8 => {
            // グラデーション (角度・焦点。色の並びがあればそれを使う)
            let id = c.id();
            let ang = c.pi(ps, 0x18B).map_or(0.0, |v| v as f64 / 65536.0);
            let focus = c.pi(ps, 0x18C).unwrap_or(0);
            let mut stops: Vec<(f64, u32)> = array_vals(c, ps, 0x197).chunks_exact(2).map(|p| (p[1] as f64 / 65536.0, c.color(p[0] as u32, col, 0))).collect();
            if stops.len() < 2 {
                stops = match focus { 100 => vec![(0.0, back), (1.0, col)], 50 => vec![(0.0, col), (0.5, back), (1.0, col)], -50 => vec![(0.0, back), (0.5, col), (1.0, back)], _ => vec![(0.0, col), (1.0, back)] };
                if focus == 100 || focus == -100 { stops = vec![(0.0, back), (1.0, col)]; }
                if focus == 0 { stops = vec![(0.0, col), (1.0, back)]; }
            }
            if ft == 4 || ft == 7 {
                // 角度は時計回り (0 = 上から下へ…ではなく左から右)
                let t = (ang - 90.0).to_radians();
                let (dx, dy) = (t.cos() * 0.5, t.sin() * 0.5);
                let _ = write!(c.o, "<defs><linearGradient id=\"qf{}\" x1=\"{:.4}\" y1=\"{:.4}\" x2=\"{:.4}\" y2=\"{:.4}\">", id, 0.5 - dy, 0.5 + dx, 0.5 + dy, 0.5 - dx);
                let _ = id;
            } else {
                let _ = write!(c.o, "<defs><radialGradient id=\"qf{}\" cx=\"0.5\" cy=\"0.5\" r=\"0.71\">", id);
                stops.reverse();
                for s in stops.iter_mut() { s.0 = 1.0 - s.0; }
            }
            for (pos, cc) in &stops { let _ = write!(c.o, "<stop offset=\"{:.4}\" stop-color=\"", pos.clamp(0.0, 1.0)); hex(&mut c.o, *cc); c.o.push_str("\"/>"); }
            c.o.push_str(if ft == 4 || ft == 7 { "</linearGradient></defs>" } else { "</radialGradient></defs>" });
            let _ = write!(o, "fill=\"url(#qf{})\"", id);
        }
        9 => { o.push_str("fill=\""); hex(&mut o, c.scheme[0] & 0xFFFFFF); o.push('"'); }
        1 => {
            // 模様: 前と後ろの色を混ぜて近くする
            let mix = |a: u32, b: u32| ((a & 0xFF) + (b & 0xFF)) / 2 | ((((a >> 8) & 0xFF) + ((b >> 8) & 0xFF)) / 2) << 8 | ((((a >> 16) & 0xFF) + ((b >> 16) & 0xFF)) / 2) << 16;
            o.push_str("fill=\""); hex(&mut o, mix(col, back)); o.push('"');
        }
        _ => { o.push_str("fill=\""); hex(&mut o, col); o.push('"'); }
    }
    if op < 1.0 { let _ = write!(o, " fill-opacity=\"{:.3}\"", op); }
    Some(o)
}
/// 線の属性 (stroke…)・色・太さ。引かないなら None
fn line_attr(c: &Ctx, ps: &[Prop]) -> Option<(String, u32, f64)> {
    let fillc = c.color(c.p(ps, 0x181).unwrap_or(0xFFFFFF), 0xFFFFFF, 0);
    let col = c.color(c.p(ps, 0x1C0).unwrap_or(0), fillc, 0);
    let wd = c.p(ps, 0x1CB).unwrap_or(9525) as f64 / EMU;
    let mut o = String::from("stroke=\"");
    hex(&mut o, col);
    o.push_str("\" stroke-width=\"");
    f(&mut o, wd.max(0.75));
    o.push('"');
    let op = c.p(ps, 0x1C1).map_or(1.0, |v| v as f64 / 65536.0);
    if op < 1.0 { let _ = write!(o, " stroke-opacity=\"{:.3}\"", op.max(0.0)); }
    let dash = c.p(ps, 0x1CE).unwrap_or(0);
    let u = wd.max(1.0);
    let pat: &[f64] = match dash { 1 => &[8.0, 6.0], 2 => &[1.0, 3.0], 3 => &[8.0, 3.0, 1.0, 3.0], 4 => &[8.0, 3.0, 1.0, 3.0, 1.0, 3.0], 5 => &[1.0, 1.0], 6 => &[3.0, 1.0], 7 => &[3.0, 1.0, 1.0, 1.0], 8 => &[3.0, 1.0, 1.0, 1.0, 1.0, 1.0], 9 => &[4.0, 3.0], 10 => &[8.0, 3.0], _ => &[] };
    if !pat.is_empty() {
        o.push_str(" stroke-dasharray=\"");
        for (i, x) in pat.iter().enumerate() { if i > 0 { o.push(' '); } f(&mut o, x * u); }
        o.push('"');
    }
    match c.p(ps, 0x1D6).unwrap_or(2) { 0 => o.push_str(" stroke-linejoin=\"bevel\""), 1 => o.push_str(" stroke-linejoin=\"miter\""), _ => o.push_str(" stroke-linejoin=\"round\"") }
    Some((o, col, wd))
}

/// 本文を foreignObject の XHTML にする
fn text_box(c: &mut Ctx, n: &Node, b: &Body, bx: Bx) {
    if b.text.is_empty() { return; }
    let a = &n.art;
    let ps = &a.props;
    let m = |id: u16, d: u32| c.p(ps, id).unwrap_or(d) as i32 as f64 / EMU;
    let (ml, mt, mr, mb) = (m(0x81, 91440), m(0x82, 45720), m(0x83, 91440), m(0x84, 45720));
    let anchor = c.p(ps, 0x87).unwrap_or(0);
    let nowrap = c.p(ps, 0x85) == Some(2);
    let vert = matches!(c.p(ps, 0x88).unwrap_or(0), 1 | 3 | 5);
    let just = match anchor { 1 | 4 | 7 | 9 => "center", 2 | 5 | 8 => "flex-end", _ => "flex-start" };
    let (w, h) = (bx.w.max(1.0), bx.h.max(1.0));
    c.o.push_str("<foreignObject x=\"0\" y=\"0\" width=\"");
    f(&mut c.o, if nowrap { w.max(w * 4.0) } else { w }); c.o.push_str("\" height=\""); f(&mut c.o, h);
    c.o.push_str("\" overflow=\"visible\"><div xmlns=\"http://www.w3.org/1999/xhtml\" style=\"box-sizing:border-box;width:");
    f(&mut c.o, w); c.o.push_str("px;height:"); f(&mut c.o, h);
    c.o.push_str("px;display:flex;flex-direction:column;justify-content:");
    c.o.push_str(just);
    c.o.push_str(";padding:"); f(&mut c.o, mt); c.o.push_str("px "); f(&mut c.o, mr); c.o.push_str("px "); f(&mut c.o, mb); c.o.push_str("px "); f(&mut c.o, ml);
    c.o.push_str("px;overflow:visible;font-family:sans-serif;line-height:1.2;");
    if nowrap { c.o.push_str("white-space:pre;"); } else { c.o.push_str("white-space:pre-wrap;overflow-wrap:break-word;"); }
    if vert { c.o.push_str("writing-mode:vertical-rl;"); }
    c.o.push_str("\">");
    // 段落ごと
    let t = &b.text;
    let typ = b.typ;
    // 字ごとの段落の書式・文字の書式の番号 (続きの数を広げる。足りなければ最後のもの)
    let expand = |counts: &mut dyn Iterator<Item = u32>| -> Vec<usize> {
        let mut v = Vec::with_capacity(t.len() + 1);
        for (k, n) in counts.enumerate() { for _ in 0..n { if v.len() > t.len() { break; } v.push(k); } if v.len() > t.len() { break; } }
        v
    };
    let para_at = expand(&mut b.paras.iter().map(|p| p.0));
    let run_at = expand(&mut b.runs.iter().map(|r| r.0));
    let at = |v: &[usize], i: usize| -> Option<usize> { v.get(i).or(v.last()).copied() };
    let mut paras: Vec<(usize, usize)> = vec![];
    let mut st = 0;
    for (i, &ch) in t.iter().enumerate() { if ch == 0x0D { paras.push((st, i)); st = i + 1; } }
    paras.push((st, t.len()));
    let mut auto_no = 0u32;
    for (ps0, pe) in paras {
        // 段落の書式 (この段落の頭の字の PF)
        let (lvl, ppf) = at(&para_at, ps0).and_then(|k| b.paras.get(k)).map_or((0, Pf::default()), |p| (p.1 as usize, p.2.clone()));
        let (mut pf, base_cf) = c.level(typ, lvl);
        merge_pf(&mut pf, &ppf);
        // 定規 (TextRulerAtom) は段ごとの左の余白と 1 行目
        let (mut lm, mut ind) = (pf.left_margin.unwrap_or(0) as f64, pf.indent.unwrap_or(0) as f64);
        if let Some(r) = &b.ruler { if let Some(v) = r.lm.get(lvl.min(4)).copied().flatten() { lm = v as f64; } if let Some(v) = r.ind.get(lvl.min(4)).copied().flatten() { ind = v as f64; } }
        let al = match pf.align.unwrap_or(0) { 1 => "center", 2 => "right", 3 | 4 | 6 => "justify", _ => "left" };
        // 頭の字の CF (箇条書きの大きさ・色の元)
        let mut first_cf = base_cf.clone();
        if let Some(r) = at(&run_at, ps0).and_then(|k| b.runs.get(k)) { merge_cf(&mut first_cf, &r.1); }
        let sz = first_cf.size.unwrap_or(18).max(1) as f64 * 8.0;
        c.o.push_str("<p style=\"margin:0;text-align:");
        c.o.push_str(al);
        c.o.push_str(";padding-left:"); f(&mut c.o, lm.max(0.0)); c.o.push_str("px;text-indent:"); f(&mut c.o, ind - lm); c.o.push_str("px;");
        let ls = pf.line_spacing.unwrap_or(100) as f64;
        if ls >= 0.0 { let _ = write!(c.o, "line-height:{:.3};", (ls / 100.0 * 1.2).max(0.1)); } else { c.o.push_str("line-height:"); f(&mut c.o, -ls / 8.0 * 8.0); c.o.push_str("px;"); }
        let sp = |v: Option<i16>| -> f64 { match v { Some(x) if x >= 0 => x as f64 / 100.0 * sz * 1.2, Some(x) => -x as f64, None => 0.0 } };
        let (sb, sa) = (sp(pf.space_before), sp(pf.space_after));
        if sb != 0.0 { c.o.push_str("padding-top:"); f(&mut c.o, sb); c.o.push_str("px;"); }
        if sa != 0.0 { c.o.push_str("padding-bottom:"); f(&mut c.o, sa); c.o.push_str("px;"); }
        let _ = write!(c.o, "font-size:");
        f(&mut c.o, sz);
        c.o.push_str("px\">");
        // 箇条書き
        let bf = pf.bullet_flags.unwrap_or(0);
        if bf & 1 != 0 && pe > ps0 {
            let ch = pf.bullet_char.unwrap_or(0x2022);
            let ch = if ch == 0 { 0x2022 } else { ch };
            let mut bs = String::new();
            let bsz = match pf.bullet_size { Some(v) if bf & 8 != 0 && v > 0 => sz * v as f64 / 100.0, Some(v) if bf & 8 != 0 && v < 0 => -v as f64 * 8.0, _ => sz };
            let bcol = if bf & 4 != 0 { pf.bullet_color.map(|cc| c.text_color(&cc)) } else { None }.or_else(|| first_cf.color.map(|cc| c.text_color(&cc))).unwrap_or(0);
            let bfont = if bf & 2 != 0 { pf.bullet_font.and_then(|i| c.fonts.get(i as usize).cloned()) } else { None }.or_else(|| first_cf.font.and_then(|i| c.fonts.get(i as usize).cloned()));
            let symf = bfont.clone().unwrap_or_default();
            let bfont = bfont.filter(|n| { let l = n.to_ascii_lowercase(); !l.starts_with("wingdings") && l != "symbol" && !l.starts_with("monotype sorts") && !l.starts_with("zapf") });
            bs.push_str("<span style=\"display:inline-block;text-indent:0;min-width:");
            f(&mut bs, (lm - ind).max(0.0));
            bs.push_str("px;font-size:"); f(&mut bs, bsz); bs.push_str("px;color:"); hex(&mut bs, bcol);
            if let Some(fnm) = bfont { bs.push_str(";font-family:'"); esc(&mut bs, &fnm.replace('\'', "")); bs.push('\''); }
            bs.push_str("\">");
            let chs: String = char::decode_utf16([ch]).map(|r| r.unwrap_or('\u{2022}')).collect();
            esc(&mut bs, &map_symbol(&chs, &symf));
            bs.push_str("</span>");
            c.o.push_str(&bs);
            auto_no += 1;
        }
        let _ = auto_no;
        // 文字の続き
        let mut i = ps0;
        if pe == ps0 { c.o.push_str("<br/>"); }
        while i < pe {
            // 同じ文字の書式が続く所まで
            let k = at(&run_at, i);
            let mut e = i + 1;
            while e < pe && at(&run_at, e) == k { e += 1; }
            let mut cf = base_cf.clone();
            if let Some(r) = k.and_then(|k| b.runs.get(k)) { merge_cf(&mut cf, &r.1); }
            span(c, &cf, &t[i..e], i, b);
            i = e;
        }
        c.o.push_str("</p>");
    }
    c.o.push_str("</div></foreignObject>");
}
/// Symbol・Wingdings の字 (箇条書きの印に使う所だけ) を Unicode の近い字に。私用の領域 (F0xx) も同じに読む
fn map_symbol(s: &str, font: &str) -> String {
    let lf = font.to_ascii_lowercase();
    let wing = lf.starts_with("wingdings");
    let sym = lf == "symbol";
    let zapf = lf.starts_with("monotype sorts") || lf.starts_with("zapf") || lf.starts_with("zapfdingbats");
    s.chars().map(|ch| {
        let u = ch as u32;
        let v = if (0xF000..0xF100).contains(&u) { u - 0xF000 } else if wing || sym || zapf { u } else { return ch };
        let m = if zapf {
            // Zapf Dingbats (Monotype Sorts): Unicode の Dingbats の区画はこの並びから作られた (0x21 → U+2701)。形の字だけ別
            match v { 0x48 => 0x2605, 0x6C => 0x25CF, 0x6E => 0x25A0, 0x6F => 0x274F, 0x70 => 0x2750, 0x71 => 0x2751, 0x72 => 0x2752, 0x73 => 0x25B2,
                0x74 => 0x25BC, 0x75 => 0x25C6, 0x76 => 0x2756, 0x77 => 0x25D7, 0x21..=0x7E => 0x2700 + v - 0x20, _ => 0x2022 }
        } else if sym {
            match v { 0xB7 => 0x2022, 0xA7 => 0x2663, 0xA8 => 0x2666, 0xA9 => 0x2665, 0xAA => 0x2660, 0xDE => 0x21D2, 0xAE => 0x2192, 0xD7 => 0x22C5, 0xE0 => 0x25CA, 0x2D => 0x2212, _ => v }
        } else {
            match v { 0x6C => 0x25CF, 0x6D => 0x274D, 0x6E => 0x25A0, 0x6F => 0x25A1, 0x70 => 0x25FB, 0x71 => 0x2751, 0x72 => 0x2752, 0x73 => 0x2B27,
                0x74 => 0x29EB, 0x75 => 0x25C6, 0x76 => 0x2756, 0x77 => 0x2B25, 0x78 => 0x2327, 0x9E | 0x9F => 0x00B7, 0xA1 => 0x25CB, 0xA7 => 0x25AA,
                0xA8 => 0x25FB, 0xD8 => 0x27A2, 0xE0 | 0xE8 => 0x2794, 0xF0 => 0x21E8, 0xFB => 0x2718, 0xFC => 0x2714, 0xFE => 0x2611, _ => if wing { 0x2022 } else { v } }
        };
        char::from_u32(m).unwrap_or('\u{2022}')
    }).collect()
}
fn span(c: &mut Ctx, cf: &Cf, t: &[u16], at: usize, b: &Body) {
    let st = cf.style.unwrap_or(0);
    let sz = cf.size.unwrap_or(18).max(1) as f64 * 8.0;
    let col = cf.color.map(|cc| c.text_color(&cc)).unwrap_or(c.scheme[1] & 0xFFFFFF);
    c.o.push_str("<span style=\"font-size:");
    f(&mut c.o, sz);
    c.o.push_str("px;color:");
    hex(&mut c.o, col);
    let mut fam: Vec<String> = vec![];
    for i in [cf.font, cf.ea_font].into_iter().flatten() { if let Some(n) = c.fonts.get(i as usize) { if !n.is_empty() && !fam.contains(n) { fam.push(n.clone()); } } }
    if !fam.is_empty() {
        c.o.push_str(";font-family:");
        for (k, n) in fam.iter().enumerate() { if k > 0 { c.o.push(','); } c.o.push('\''); esc(&mut c.o, &n.replace(['\'', '"'], "")); c.o.push('\''); }
        c.o.push_str(",sans-serif");
    }
    if st & 1 != 0 { c.o.push_str(";font-weight:bold"); }
    if st & 2 != 0 { c.o.push_str(";font-style:italic"); }
    if st & 4 != 0 { c.o.push_str(";text-decoration:underline"); }
    if st & 0x10 != 0 { c.o.push_str(";text-shadow:0.05em 0.05em 0 rgba(0,0,0,0.4)"); }
    if let Some(p) = cf.pos.filter(|&p| p != 0) { let _ = write!(c.o, ";vertical-align:{}%;font-size:", p); f(&mut c.o, sz * 0.7); c.o.push_str("px"); }
    c.o.push_str("\">");
    // 欄 (位置の * を置き換える)・行の区切り \v
    let mut s = String::new();
    for (k, ch) in char::decode_utf16(t.iter().copied()).map(|r| r.unwrap_or('\u{FFFD}')).enumerate() {
        let pos = (at + k) as u32;
        if ch == '*' {
            if let Some(fl) = b.fields.iter().find(|x| x.pos == pos) {
                let h = c.hf.clone().unwrap_or_default();
                let v = match fl.kind {
                    1 => c.num.to_string(),
                    4 => h.header.clone(),
                    5 => h.footer.clone(),
                    2 | 3 | 6 => if h.flags & 0x4 != 0 { h.date.clone() } else { c.today.get(if fl.kind == 2 { fl.fmt as usize } else { h.fmt.max(0) as usize }).cloned().unwrap_or_default() },
                    _ => "*".into(),
                };
                esc(&mut s, &v);
                continue;
            }
        }
        if ch == '\u{000B}' { s.push_str("<br/>"); continue; }
        if ch == '\t' { s.push('\t'); continue; }
        let mut one = String::new();
        one.push(ch);
        esc(&mut s, &one);
    }
    c.o.push_str(&s);
    c.o.push_str("</span>");
}
