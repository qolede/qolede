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
pub struct Ctx<'a> {   // スライドを SVG にする作業の状態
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
struct Hf { flags: u16, fmt: i16, date: String, header: String, footer: String }   // ヘッダー・フッターの設定 (印・日付の形・文字)

fn hf_read(s: &[u8], r: &Rec) -> Hf {   // ヘッダー・フッターの設定を読む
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
fn merge_pf(b: &mut Pf, o: &Pf) {   // 段落の書式を重ねる (o にある値が勝つ)
    if let Some(v) = o.bullet_flags {
        let m = o.mask & 0xF;
        let old = b.bullet_flags.unwrap_or(0);
        b.bullet_flags = Some((old & !(m as u16)) | (v & m as u16));
    }
    macro_rules! take { ($($f:ident),*) => { $( if o.$f.is_some() { b.$f = o.$f.clone(); } )* } }
    take!(bullet_char, bullet_font, bullet_size, bullet_color, align, line_spacing, space_before, space_after, left_margin, indent, tab_size, font_align, wrap, dir);
    if !o.tabs.is_empty() { b.tabs = o.tabs.clone(); }
}
fn merge_cf(b: &mut Cf, o: &Cf) {   // 文字の書式を重ねる (o にある値が勝つ)
    if let Some(v) = o.style {
        let m = (o.mask & 0xFFFF) as u16;
        let old = b.style.unwrap_or(0);
        b.style = Some((old & !m) | (v & m));
    }
    macro_rules! take { ($($f:ident),*) => { $( if o.$f.is_some() { b.$f = o.$f.clone(); } )* } }
    take!(font, ea_font, ansi_font, sym_font, size, color, pos);
}
fn styles_of(s: &[u8], r: &Rec) -> Vec<(u16, Lv)> {   // マスターの文字のスタイルを種類ごとに集める
    let mut out = Vec::new();
    for t in kids(s, r).filter(|k| k.typ == text::RT_TX_MASTER_STYLE) {
        let lv = text::master_style(s, &t);
        let mut a: Lv = Default::default();
        for (i, x) in lv.into_iter().enumerate().take(5) { a[i] = x; }
        out.push((t.inst, a));
    }
    out
}
fn esc(o: &mut String, s: &str) {   // XML の特別な字を置き換え、使えない字を除いて足す
    for c in s.chars() {
        match c { '&' => o.push_str("&amp;"), '<' => o.push_str("&lt;"), '>' => o.push_str("&gt;"), '"' => o.push_str("&quot;"),
            c if (c as u32) < 0x20 || c == '\u{FFFE}' || c == '\u{FFFF}' => {}, c => o.push(c) }
    }
}
fn hex(o: &mut String, rgb: u32) { let _ = write!(o, "#{:02x}{:02x}{:02x}", rgb & 0xFF, (rgb >> 8) & 0xFF, (rgb >> 16) & 0xFF); }   // 色 (下の桁が赤) を #rrggbb で足す

impl<'a> Ctx<'a> {
    fn p(&self, ps: &[Prop], id: u16) -> Option<u32> { art::prop(ps, id).map(|p| p.val) }   // 番号の性質の値
    fn pi(&self, ps: &[Prop], id: u16) -> Option<i32> { self.p(ps, id).map(|v| v as i32) }   // 番号の性質の値 (符号つき)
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
    fn text_color(&self, c: &Color) -> u32 {   // 文字の色の指定を RGB に (配色の番号なら引く)
        if c.idx == 0xFE { c.r as u32 | (c.g as u32) << 8 | (c.b as u32) << 16 } else if c.idx < 8 { self.scheme[c.idx as usize] & 0xFFFFFF } else { c.r as u32 | (c.g as u32) << 8 | (c.b as u32) << 16 }
    }
    fn id(&mut self) -> usize { self.ids += 1; self.ids }   // 新しい id の番号
    /// 文字の性質 (UTF-16、NUL まで)
    fn str_prop(&self, ps: &[Prop], id: u16) -> Option<String> {
        let (a, e) = art::prop(ps, id)?.data?;
        let d = self.d.s.get(a..e)?;
        let u: Vec<u16> = d.as_chunks::<2>().0.iter().map(|c| c[0] as u16 | (c[1] as u16) << 8).take_while(|&c| c != 0).collect();
        Some(String::from_utf16_lossy(&u))
    }

    /// 本文の種類 t・段 lv の書式 (既定 → マスター → 親の種類)
    fn level(&self, t: u32, lv: usize) -> (Pf, Cf) {
        let (mut pf, mut cf) = (self.base_pf.clone(), self.base_cf.clone());
        let parent: Option<u16> = match t { 5 | 7 | 8 => Some(1), 6 => Some(0), _ => None };
        let apply = |pf: &mut Pf, cf: &mut Cf, list: &[(u16, Lv)], inst: u16| {
            if let Some((_, l)) = list.iter().find(|x| x.0 == inst) { for k in 0..=lv.min(4) { merge_pf(pf, &l[k].0); merge_cf(cf, &l[k].1); } }
        };
        // 「その他の文字」(種類 4) は、文書の書式をマスターの種類 4 より優先する
        if t == 4 { apply(&mut pf, &mut cf, &self.styles, 4); }
        apply(&mut pf, &mut cf, &self.env, 4);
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
    if let Some(dr) = d.doc
        && let Some(e) = kid(s, &dr, slide::RT_ENVIRONMENT) {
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
    let styles = style_master.and_then(|m| m.rec).map_or(vec![], |r| styles_of(s, &r));
    // ヘッダーとフッター: スライドのもの、無ければ文書のもの (instance 3)
    let hf = sr.rec.and_then(|r| kid(s, &r, slide::RT_HEADERS_FOOTERS)).or_else(|| d.doc.and_then(|dr| kids(s, &dr).find(|k| k.typ == slide::RT_HEADERS_FOOTERS && k.inst == 3))).map(|r| hf_read(s, &r));
    let mut mprops = Vec::new();
    fn walk_props(n: &Node, out: &mut Vec<(u32, Vec<Prop>)>) { if n.art.spid != 0 { out.push((n.art.spid, n.art.props.clone())); } for k in &n.kids { walk_props(k, out); } }   // 図形の番号と性質を、木をたどって集める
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
                if mflags & 1 != 0
                    && let Some(main) = d.masters.iter().find(|y| y.id == mm.master)
                        && let Some(t) = slide::tree(d, main).0 { for k in &t.kids { draw(&mut c, k, None, true, &own); } }
            }
            if let Some(t) = slide::tree(d, mm).0 { for k in &t.kids { draw(&mut c, k, None, true, &own); } }
        }
    }
    if let Some(t) = &tree { for k in &t.kids { draw(&mut c, k, None, kind == 1, &[]); } }
    c.o.push_str("</svg>");
    c.o
}
fn collect_ph(n: &Node, v: &mut Vec<u8>) { if let Some(p) = n.ph { v.push(p.1); } for k in &n.kids { collect_ph(k, v); } }   // 置き場所 (プレースホルダー) の種類を集める

/// 子の座標をスライドの座標に直す写し (グループの座標の範囲 → グループの箱)
type Map = Option<([f64; 4], Bx)>;
fn map_rect(m: &Map, r: [i32; 4]) -> Bx {   // 四角をスライドの座標に写す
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
    if from_master
        && let Some(p) = n.ph {
            // 日付 7・番号 8・フッター 9・ヘッダー 10 (マスター側の種類)。スライドに同じものがあればそちら
            let want = match p.1 { 7 => 0x1, 8 => 0x8, 9 => 0x20, 10 => 0x10, _ => 0 };
            if want == 0 { return; }
            let slide_ph = match p.1 { 7 => 7, 8 => 8, 9 => 9, 10 => 10, _ => 0 };
            if own.contains(&slide_ph) { return; }
            let on = c.hf.as_ref().is_some_and(|h| h.flags & want != 0);
            if !on { return; }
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
    // 線とコネクタは、回してから見た目の向きで反転する。反転が片方だけなら、反転して描いたものを逆向きに回すのと同じ
    let rot = if (fh != fv) && matches!(a.typ, 20 | 32..=40) { -rot } else { rot };
    let (cx, cy) = (bx.x + bx.w / 2.0, bx.y + bx.h / 2.0);
    let mut tr = String::new();
    if rot != 0.0 { tr.push_str("rotate("); f(&mut tr, rot); tr.push(' '); f(&mut tr, cx); tr.push(' '); f(&mut tr, cy); tr.push(')'); }
    if a.flags & 0x1 != 0 && !n.kids.is_empty() {
        // グループ
        if fh || fv {
            let _ = write!(tr, " translate({} {}) scale({} {}) translate({} {})", cx, cy, if fh { -1 } else { 1 }, if fv { -1 } else { 1 }, -cx, -cy);
        }
        let g = a.group.map_or([0.0, 0.0, bx.w, bx.h], |g| [g[0] as f64, g[1] as f64, g[2] as f64, g[3] as f64]);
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
    // 【変更 0.10755】絵は塗りの上、線の下に置く (先に作っておき、塗りの後に書く)
    let save = std::mem::take(&mut c.o);
    let has_img = art::prop(ps, 0x0104).is_some_and(|p| p.val > 0);
    if let Some(pib) = art::prop(ps, 0x0104).filter(|p| p.val > 0).map(|p| p.val) {
        let crop = |id: u16| c.pi(ps, id).map_or(0.0, |v| v as f64 / 65536.0);
        let (ct, cb, cl, cr) = (crop(0x100), crop(0x101), crop(0x102), crop(0x103));
        let (vw, vh) = ((1.0 - cl - cr).max(0.001), (1.0 - ct - cb).max(0.001));
        let _ = write!(c.o, "<svg x=\"0\" y=\"0\" width=\"");
        f(&mut c.o, w); c.o.push_str("\" height=\""); f(&mut c.o, h);
        c.o.push_str("\" viewBox=\"");
        f(&mut c.o, cl * 1000.0); c.o.push(' '); f(&mut c.o, ct * 1000.0); c.o.push(' '); f(&mut c.o, vw * 1000.0); c.o.push(' '); f(&mut c.o, vh * 1000.0);
        let _ = write!(c.o, "\" preserveAspectRatio=\"none\"{flip}><image width=\"1000\" height=\"1000\" preserveAspectRatio=\"none\" href=\"qd-blip:{pib}\"/></svg>");
    }
    let img = std::mem::replace(&mut c.o, save);
    let t = a.typ;
    if t == 75 && has_img && art::prop(ps, 0x01C0).is_none() { c.o.push_str(&img); return; }
    // 【追加 0.10755】ワードアート (形 136〜175 の文字の形、gtextUNICODE): 文字を枠いっぱいに伸ばして塗りと線で描く (曲げは付けない)
    if (136..=175).contains(&t) || (t != 0 && c.str_prop(ps, 0x00C0).is_some() && c.flag(ps, 0xFF, 14, false)) {
        c.o.push_str(&img);
        word_art(c, ps, local, flip);
        return;
    }
    let parts = if t == 0 || (t == 100 && art::prop(ps, 0x0145).is_some()) {   // 種類 100 も、輪郭を持つものは自由な形
        let mut verts = array_pts(c, ps, 0x0145);
        guide_refs(c, ps, &mut verts);
        let segs: Vec<u16> = array_vals(c, ps, 0x0146).into_iter().map(|v| v as u16).collect();
        let geo = [c.pi(ps, 0x140).unwrap_or(0) as f64, c.pi(ps, 0x141).unwrap_or(0) as f64, c.pi(ps, 0x142).unwrap_or(21600) as f64, c.pi(ps, 0x143).unwrap_or(21600) as f64];
        if verts.is_empty() { geom::rect(w, h) } else { geom::custom(&verts, &segs, geo, w, h) }
    } else if t == 19 {
        geom::arc_fit(c.pi(ps, 0x147), c.pi(ps, 0x148), w, h)
    } else if t == 1 || t == 202 || t == 75 {
        geom::rect(w, h)
    } else {
        let mut adj = [None; 8];
        for (i, v) in adj.iter_mut().enumerate() { *v = c.pi(ps, 0x147 + i as u16); }
        if t == 8 {   // 【追加 0.13271】台形は上の辺が長い
            let a = adj[0].unwrap_or(5400).clamp(0, 10800) as f64;
            geom::custom(&[(0.0, 0.0), (21600.0, 0.0), (21600.0 - a, 21600.0), (a, 21600.0)], &[0x4000, 0x0003, 0x6001, 0x8000], [0.0, 0.0, 21600.0, 21600.0], w, h)
        } else {
            if (102..=105).contains(&t) { adj = geom::curved_adj(t, w, h, &adj); }
            geom::preset(t, w, h, &adj)
        }
    };
    let line_shape = matches!(t, 20 | 32..=40);
    let filled = !line_shape && c.flag(ps, 0x1BF, 4, t != 202 && !(t == 0 && false));
    let fill = if filled { fill_attr(c, ps, local) } else { None };
    let line = if c.flag(ps, 0x1FF, 3, t != 202) { line_attr(c, ps) } else { None };
    if fill.is_none() && line.is_none() { c.o.push_str(&img); return; }
    // 【追加 0.13371】図形の影 (fShadow): 影の色で、右下へずらして先に描く
    if c.flag(ps, 0x23F, 1, false) {
        let col = c.color(c.p(ps, 0x201).unwrap_or(0x808080), 0xFFFFFF, 0);
        let (dx, dy) = (c.pi(ps, 0x205).unwrap_or(25400) as f64 / EMU, c.pi(ps, 0x206).unwrap_or(25400) as f64 / EMU);
        let op = c.p(ps, 0x204).map_or(1.0, |v| (v as f64 / 65536.0).clamp(0.0, 1.0));
        let _ = write!(c.o, "<g transform=\"translate({dx:.2} {dy:.2})\" opacity=\"{op:.3}\">");
        for p in &parts {
            let (sf, sl) = (fill.is_some() && p.fill, line.is_some() && p.stroke);
            if !sf && !sl { continue; }
            c.o.push_str("<path d=\"");
            c.o.push_str(p.d.trim());
            c.o.push_str("\" fill=\"");
            if sf { hex(&mut c.o, col); } else { c.o.push_str("none"); }
            c.o.push('"');
            if let (true, Some((_, _, wd))) = (sl, &line) { c.o.push_str(" stroke=\""); hex(&mut c.o, col); let _ = write!(c.o, "\" stroke-width=\"{:.2}\"", wd.max(0.75)); }
            c.o.push_str(flip);
            c.o.push_str("/>");
        }
        c.o.push_str("</g>");
    }
    // 絵のあるときは塗り → 絵 → 線の順に重ねる
    let passes: &[(bool, bool)] = if has_img { &[(true, false), (false, true)] } else { &[(true, true)] };
    for (k, &(pf, pl)) in passes.iter().enumerate() {
        if k == 1 { c.o.push_str(&img); }
        for p in &parts {
            let fl = if pf && p.fill { fill.as_ref() } else { None };
            let ln = if pl && p.stroke { line.as_ref() } else { None };
            if fl.is_none() && ln.is_none() { continue; }
            c.o.push_str("<path d=\"");
            c.o.push_str(p.d.trim());
            c.o.push('"');
            match fl { Some(fl) => { c.o.push(' '); c.o.push_str(fl); } None => c.o.push_str(" fill=\"none\"") }
            if let Some(l) = ln { c.o.push(' '); c.o.push_str(&l.0); }
            c.o.push_str(flip);
            c.o.push_str("/>");
            if fl.is_some() && p.shade && (102..=105).contains(&t) {   // 曲がった矢印の奥の面は少し暗く
                c.o.push_str("<path d=\"");
                c.o.push_str(p.d.trim());
                c.o.push_str("\" fill=\"#000\" fill-opacity=\"0.2\"");
                c.o.push_str(flip);
                c.o.push_str("/>");
            }
        }
    }
    // 矢印 (線の形の終わり)
    if let Some((_, col, wd)) = &line
        && line_shape {
            // 矢じりの向きは経路の端の線分 (曲がるコネクタは対角線の向きと違う)。反転を当てた後の座標にする
            let mut pts: Vec<(f64, f64)> = parts.first().map_or(vec![], |p| p.d.split_whitespace().filter_map(|t| {
                let (x, y) = t.trim_start_matches(|c: char| c.is_ascii_alphabetic()).split_once(',')?;
                Some((x.parse().ok()?, y.parse().ok()?))
            }).collect());
            if pts.len() < 2 { pts = vec![(0.0, 0.0), (w, h)]; }
            for p in &mut pts { if a.flags & 0x40 != 0 { p.0 = w - p.0; } if a.flags & 0x80 != 0 { p.1 = h - p.1; } }
            let apart = |a: &(f64, f64), b: &(f64, f64)| (a.0 - b.0).hypot(a.1 - b.1) > 0.01;
            let (first, last) = (pts[0], pts[pts.len() - 1]);
            let after_first = pts.iter().find(|p| apart(p, &first)).copied().unwrap_or(last);
            let before_last = pts.iter().rev().find(|p| apart(p, &last)).copied().unwrap_or(first);
            for (id, (px, py, qx, qy)) in [(0x1D0u16, (after_first.0, after_first.1, first.0, first.1)), (0x1D1, (before_last.0, before_last.1, last.0, last.1))] {
                let k = c.p(ps, id).unwrap_or(0);
                if k == 0 { continue; }
                let len = (qx - px).hypot(qy - py);
                if len <= 0.0 { continue; }
                let (ux, uy) = ((qx - px) / len, (qy - py) / len);
                let s = wd.max(4.0) * 3.0;
                let (bx0, by0) = (qx - ux * s, qy - uy * s);
                let (nx, ny) = (-uy * s / 2.0, ux * s / 2.0);
                // 【追加 0.13371】矢印の形 (MSOLINEEND): 1 三角、2 鋭い三角、3 ひし形、4 丸、5 開いた矢印
                if k == 4 {
                    let _ = write!(c.o, "<circle cx=\"{qx:.2}\" cy=\"{qy:.2}\" r=\"{:.2}\" fill=\"", s / 2.0);
                    hex(&mut c.o, *col);
                    c.o.push_str("\"/>");
                    continue;
                }
                let pts: Vec<(f64, f64)> = match k {
                    2 => vec![(qx, qy), (bx0 + nx, by0 + ny), (qx - ux * s * 0.6, qy - uy * s * 0.6), (bx0 - nx, by0 - ny)],
                    3 => vec![(qx + ux * s / 2.0, qy + uy * s / 2.0), (qx + nx, qy + ny), (qx - ux * s / 2.0, qy - uy * s / 2.0), (qx - nx, qy - ny)],
                    5 => vec![(bx0 + nx, by0 + ny), (qx, qy), (bx0 - nx, by0 - ny)],
                    _ => vec![(qx, qy), (bx0 + nx, by0 + ny), (bx0 - nx, by0 - ny)],
                };
                c.o.push_str("<path d=\"");
                for (i, p) in pts.iter().enumerate() { c.o.push(if i == 0 { 'M' } else { 'L' }); f(&mut c.o, p.0); c.o.push(','); f(&mut c.o, p.1); c.o.push(' '); }
                if k == 5 { c.o.push_str("\" fill=\"none\" stroke=\""); hex(&mut c.o, *col); let _ = write!(c.o, "\" stroke-width=\"{:.2}\"/>", wd.max(0.75)); }
                else { c.o.push_str("Z\" fill=\""); hex(&mut c.o, *col); c.o.push_str("\"/>"); }
            }
        }
}
/// ワードアートの文字 (行ごとに枠の高さを分け、各行を枠の幅に伸ばす)
fn word_art(c: &mut Ctx, ps: &[Prop], bx: Bx, flip: &str) {
    let Some(txt) = c.str_prop(ps, 0x00C0) else { return };
    let lines: Vec<&str> = txt.split(['\r', '\n']).filter(|l| !l.trim().is_empty()).collect();
    if lines.is_empty() || bx.w <= 0.0 || bx.h <= 0.0 { return; }
    let font = c.str_prop(ps, 0x00C5).unwrap_or_default();
    // GeometryTextBooleanProperties: 下位 16 ビットが値、上位が「使う」印 (5 太字、4 斜体、3 下線、13 縦書き)
    let bits = c.p(ps, 0xFF).unwrap_or(0);
    let on = |b: u32| bits & (1 << (b + 16)) != 0 && bits & (1 << b) != 0;
    let fill = if c.flag(ps, 0x1BF, 4, true) { fill_attr(c, ps, bx) } else { None };
    let line = if c.flag(ps, 0x1FF, 3, true) { line_attr(c, ps) } else { None };
    let lh = bx.h / lines.len() as f64;
    for (i, l) in lines.iter().enumerate() {
        c.o.push_str("<text x=\"");
        f(&mut c.o, bx.w / 2.0);
        c.o.push_str("\" y=\"");
        f(&mut c.o, lh * (i as f64 + 0.82));
        c.o.push_str("\" text-anchor=\"middle\" font-size=\"");
        f(&mut c.o, lh);
        c.o.push_str("\" textLength=\"");
        f(&mut c.o, bx.w);
        c.o.push_str("\" lengthAdjust=\"spacingAndGlyphs\" font-family=\"");
        if !font.is_empty() { c.o.push('\''); esc(&mut c.o, &font.replace(['\'', '"'], "")); c.o.push_str("',"); }
        c.o.push_str("sans-serif\"");
        if on(5) { c.o.push_str(" font-weight=\"bold\""); }
        if on(4) { c.o.push_str(" font-style=\"italic\""); }
        match &fill { Some(fl) => { c.o.push(' '); c.o.push_str(fl); } None => c.o.push_str(" fill=\"none\"") }
        if let Some(ln) = &line { c.o.push(' '); c.o.push_str(&ln.0); }
        c.o.push_str(flip);
        c.o.push_str(" xml:space=\"preserve\">");
        esc(&mut c.o, l);
        c.o.push_str("</text>");
    }
}
fn array_vals(c: &Ctx, ps: &[Prop], id: u16) -> Vec<i32> {   // 並びの性質の値を取り出す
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
fn array_pts(c: &Ctx, ps: &[Prop], id: u16) -> Vec<(f64, f64)> {   // 並びの性質を点の並びに
    array_vals(c, ps, id).as_chunks::<2>().0.iter().map(|p| (p[0] as f64, p[1] as f64)).collect()
}
/// 頂点の値 0x80000000 + n は「式 n の値」(pGuides 0x156、[MS-ODRAW] の SG: 旗 2 バイトと a・b・c)。式を順に計算して置き換える
fn guide_refs(c: &Ctx, ps: &[Prop], verts: &mut [(f64, f64)]) {
    let is_ref = |v: f64| v >= i32::MIN as f64 && v < i32::MIN as f64 + 128.0;
    if !verts.iter().any(|p| is_ref(p.0) || is_ref(p.1)) { return; }
    let Some((a, e)) = art::prop(ps, 0x0156).and_then(|p| p.data) else { return };
    let d = &c.d.s[a..e];
    let mut vals: Vec<f64> = Vec::new();
    for g in d.get(6..).unwrap_or(&[]).as_chunks::<8>().0.iter().take(128) {
        let fl = u16le(g, 0) as u16;
        let arg = |k: usize| -> f64 {   // 旗が立つ引数は参照: 座標の範囲・調整値・前の式
            let v = u16le(g, 2 + 2 * k) as u16;
            if fl & (0x2000 << k) == 0 { return v as i16 as f64; }
            match v {
                0x140..=0x143 => c.pi(ps, v).unwrap_or(if v >= 0x142 { 21600 } else { 0 }) as f64,
                0x147..=0x14E => c.pi(ps, v).unwrap_or(0) as f64,
                0x400..=0x47F => vals.get((v - 0x400) as usize).copied().unwrap_or(0.0),
                _ => 0.0,
            }
        };
        let (x, y, z) = (arg(0), arg(1), arg(2));
        let deg = |v: f64| (v / 65536.0).to_radians();
        let r = match fl & 0x1FFF {
            0 => x + y - z,
            1 => if z == 0.0 { 0.0 } else { x * y / z },
            2 => (x + y) / 2.0,
            3 => x.abs(),
            4 => x.min(y),
            5 => x.max(y),
            6 => if x > 0.0 { y } else { z },
            7 => (x * x + y * y + z * z).sqrt(),
            8 => y.atan2(x).to_degrees() * 65536.0,
            9 => x * deg(y).sin(),
            10 => x * deg(y).cos(),
            11 => x * z.atan2(y).cos(),
            12 => x * z.atan2(y).sin(),
            13 => x.max(0.0).sqrt(),
            14 => x + y * 65536.0 - z * 65536.0,
            15 => if y == 0.0 { 0.0 } else { z * (1.0 - (x / y) * (x / y)).max(0.0).sqrt() },
            16 => x * deg(y).tan(),
            _ => 0.0,
        };
        vals.push(if r.is_finite() { r } else { 0.0 });
    }
    let get = |v: f64| if is_ref(v) { vals.get((v - i32::MIN as f64) as usize).copied().unwrap_or(0.0) } else { v };
    for p in verts.iter_mut() { *p = (get(p.0), get(p.1)); }
}
/// 塗りの属性 (fill="…" と透明)。塗らないなら None
fn fill_attr(c: &mut Ctx, ps: &[Prop], bx: Bx) -> Option<String> {
    if !c.flag(ps, 0x1BF, 4, true) { return None; }
    let ft = c.p(ps, 0x180).unwrap_or(0);
    let col = c.color(c.p(ps, 0x181).unwrap_or(0xFFFFFF), 0xFFFFFF, 0);
    let back = c.color(c.p(ps, 0x183).unwrap_or(0xFFFFFF), col, 0);
    let op = c.p(ps, 0x182).map_or(1.0, |v| v as f64 / 65536.0).clamp(0.0, 1.0);
    let mut o = String::new();
    let pat = if ft == 1 { pattern_def(c, ps, col, back) } else { None };
    match ft {
        2 | 3 => {
            // 図の塗り (並べる 2・伸ばす 3)
            if let Some(pib) = c.p(ps, 0x186).filter(|&v| v > 0) {
                let id = c.id();
                let _ = write!(c.o, "<defs><pattern id=\"qf{id}\" patternUnits=\"userSpaceOnUse\" x=\"0\" y=\"0\" width=\"");
                f(&mut c.o, bx.w.max(1.0)); c.o.push_str("\" height=\""); f(&mut c.o, bx.h.max(1.0));
                let _ = write!(c.o, "\"><image width=\"");
                f(&mut c.o, bx.w.max(1.0)); c.o.push_str("\" height=\""); f(&mut c.o, bx.h.max(1.0));
                let _ = write!(c.o, "\" preserveAspectRatio=\"none\" href=\"qd-blip:{pib}\"/></pattern></defs>");
                let _ = write!(o, "fill=\"url(#qf{id})\"");
                return Some(o);
            }
            o.push_str("fill=\""); hex(&mut o, col); o.push('"');
        }
        4..=8 => {
            // グラデーション (角度・焦点。色の並びがあればそれを使う)
            let id = c.id();
            let ang = c.pi(ps, 0x18B).map_or(0.0, |v| v as f64 / 65536.0);
            let focus = c.pi(ps, 0x18C).unwrap_or(0);
            let mut stops: Vec<(f64, u32)> = array_vals(c, ps, 0x197).as_chunks::<2>().0.iter().map(|p| (p[1] as f64 / 65536.0, c.color(p[0] as u32, col, 0))).collect();
            if stops.len() < 2 {
                // 【追加 0.13521】角度が負なら、前の色と後ろの色を入れ替える (線の形のグラデーション)
                let (col, back) = if (ft == 4 || ft == 7) && ang < 0.0 { (back, col) } else { (col, back) };
                stops = match focus { 100 => vec![(0.0, back), (1.0, col)], 50 => vec![(0.0, col), (0.5, back), (1.0, col)], -50 => vec![(0.0, back), (0.5, col), (1.0, back)], _ => vec![(0.0, col), (1.0, back)] };
                if focus == 100 || focus == -100 { stops = vec![(0.0, back), (1.0, col)]; }
                if focus == 0 { stops = vec![(0.0, col), (1.0, back)]; }
            }
            if ft == 4 || ft == 7 {
                // 【変更 0.13521】前の色の側は画面の (−sin θ, −cos θ) の向き (θ = 0 は上、90 度は左)
                let t = ang.to_radians();
                let (dx, dy) = (t.sin() * 0.5, t.cos() * 0.5);
                let _ = write!(c.o, "<defs><linearGradient id=\"qf{}\" x1=\"{:.4}\" y1=\"{:.4}\" x2=\"{:.4}\" y2=\"{:.4}\">", id, 0.5 + dx, 0.5 + dy, 0.5 - dx, 0.5 - dy);
                let _ = id;
            } else {
                let _ = write!(c.o, "<defs><radialGradient id=\"qf{id}\" cx=\"0.5\" cy=\"0.5\" r=\"0.71\">");
                stops.reverse();
                for s in stops.iter_mut() { s.0 = 1.0 - s.0; }
            }
            for (pos, cc) in &stops { let _ = write!(c.o, "<stop offset=\"{:.4}\" stop-color=\"", pos.clamp(0.0, 1.0)); hex(&mut c.o, *cc); c.o.push_str("\"/>"); }
            c.o.push_str(if ft == 4 || ft == 7 { "</linearGradient></defs>" } else { "</radialGradient></defs>" });
            let _ = write!(o, "fill=\"url(#qf{id})\"");
        }
        9 => { o.push_str("fill=\""); hex(&mut o, c.scheme[0] & 0xFFFFFF); o.push('"'); }
        1 if pat.is_some() => {
            // 【追加 0.10755】模様: 図 (8×8 の白黒の絵) の明るい点を前の色、暗い点を後ろの色で並べる (LibreOffice と同じ見え方) (1 点 = 画面の 1 px = 6)
            let id = pat.unwrap_or(0);
            let _ = write!(o, "fill=\"url(#qf{id})\"");
        }
        1 => {
            // 模様の図が読めなければ前と後ろの色を混ぜて近くする
            let mix = |a: u32, b: u32| (((a & 0xFF) + (b & 0xFF)) / 2) | (((((a >> 8) & 0xFF) + ((b >> 8) & 0xFF)) / 2) << 8) | ((((a >> 16) & 0xFF) + ((b >> 16) & 0xFF)) / 2) << 16;
            o.push_str("fill=\""); hex(&mut o, mix(col, back)); o.push('"');
        }
        _ => { o.push_str("fill=\""); hex(&mut o, col); o.push('"'); }
    }
    if op < 1.0 { let _ = write!(o, " fill-opacity=\"{op:.3}\""); }
    Some(o)
}
/// 模様の図 (pib 0x186) を SVG の pattern にして defs に書き、番号を返す
fn pattern_def(c: &mut Ctx, ps: &[Prop], col: u32, back: u32) -> Option<usize> {
    let pib = c.p(ps, 0x186).filter(|&v| v > 0)? as usize;
    let store = art::blip_store(&c.d.s, c.d.doc);
    let b = store.get(pib - 1).filter(|b| b.off != usize::MAX)?;
    let (k, v) = if b.embedded { art::blip_bytes(&c.d.s, b.off, 1 << 16) } else { art::blip_bytes(&c.d.pics, b.off, 1 << 16) };
    let bits = match k { 3 => bmp_mono(&v)?, _ => return None };
    let (w, h, px) = bits;
    let id = c.id();
    let _ = write!(c.o, "<defs><pattern id=\"qf{}\" patternUnits=\"userSpaceOnUse\" width=\"{}\" height=\"{}\"><rect width=\"{}\" height=\"{}\" fill=\"", id, w * 6, h * 6, w * 6, h * 6);
    hex(&mut c.o, back);
    c.o.push_str("\"/><path fill=\"");
    hex(&mut c.o, col);
    c.o.push_str("\" d=\"");
    for y in 0..h { for x in 0..w { if px[y * w + x] { let _ = write!(c.o, "M{} {}h6v6h-6z", x * 6, y * 6); } } }
    c.o.push_str("\"/></pattern></defs>");
    Some(id)
}
/// 小さな BMP (1・4・8・24 ビット、最大 64×64) を「明るい点か」の並びに (明るい点に前の色を置く)
fn bmp_mono(b: &[u8]) -> Option<(usize, usize, Vec<bool>)> {
    if b.len() < 54 || &b[..2] != b"BM" { return None; }
    let rd32 = |p: usize| -> Option<i32> { Some(i32::from_le_bytes(b.get(p..p + 4)?.try_into().ok()?)) };
    let off = rd32(10)? as usize;
    let hs = rd32(14)? as usize;
    let w = rd32(18)?;
    let h0 = rd32(22)?;
    let bpp = u16::from_le_bytes([b[28], b[29]]) as usize;
    if w <= 0 || w > 64 || h0 == 0 || h0.abs() > 64 || !matches!(bpp, 1 | 4 | 8 | 24) { return None; }
    let (w, h) = (w as usize, h0.unsigned_abs() as usize);
    let pal_at = 14 + hs;
    let lum = |r: u8, g: u8, bb: u8| (r as u32 * 3 + g as u32 * 6 + bb as u32) / 10;
    let pal = |i: usize| -> Option<u32> { let q = pal_at + i * 4; let e = b.get(q..q + 3)?; Some(lum(e[2], e[1], e[0])) };
    let stride = (w * bpp).div_ceil(32) * 4;
    let mut out = vec![false; w * h];
    for y in 0..h {
        let row = off + (if h0 > 0 { h - 1 - y } else { y }) * stride;
        for x in 0..w {
            let l = match bpp {
                24 => { let q = row + x * 3; let e = b.get(q..q + 3)?; lum(e[2], e[1], e[0]) }
                _ => { let bit = x * bpp; let v = (*b.get(row + bit / 8)? >> (8 - bpp - bit % 8)) as usize & ((1 << bpp) - 1); pal(v)? }
            };
            out[y * w + x] = l >= 128;
        }
    }
    Some((w, h, out))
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
    // 【追加 0.10755】タブの幅: 定規の既定のタブ (無ければ 1 インチ = 576)。決まったタブ位置は最初の位置で近く
    let tab = b.ruler.as_ref().and_then(|r| r.tabs.first().map(|t| t.0).filter(|&v| v > 0).or(r.tab).filter(|&v| v > 0)).unwrap_or(576);
    let _ = write!(c.o, "tab-size:{tab}px;");
    if vert { c.o.push_str("writing-mode:vertical-rl;"); }
    c.o.push_str("\">");
    // 段落ごと
    let t = &b.text;
    let typ = b.typ;   // 継ぐ書式は置き場所の有無ではなく字の種類で選ぶ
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
    let mut counters: [Option<(u16, u32)>; 10] = [None; 10];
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
        // 行の送りは字の大きさ × 1.2 × 行間の指定。段落の書体の支柱 (strut) が字の書体と基線の位置が違うと行が高くなるので、
        // 字のある段落は段落の字の大きさを 0 にして、字の並びの大きさだけで行の高さを決める
        let _ = write!(c.o, "font-size:");
        f(&mut c.o, if pe > ps0 && ls >= 0.0 { 0.0 } else { sz });
        c.o.push_str("px\">");
        // 箇条書き
        let bf = pf.bullet_flags.unwrap_or(0);
        // 【追加 0.10755】自動の番号 (段落の拡張 PF9。頭の字の書式の pp9rt (fontStyle の 10〜13 ビット) で引く)。同じ段の続く番号の段落で数え、上の段に出たら下の段を数え直す
        let p9 = at(&run_at, ps0).and_then(|k| b.runs.get(k)).map(|r| if r.1.mask & 0x3C00 != 0 { ((r.1.style.unwrap_or(0) >> 10) & 0xF) as usize } else { 0 }).and_then(|id| b.pf9.get(id));
        let auto = p9.and_then(|x| if x.auto == Some(true) { Some(x.scheme.unwrap_or((3, 1))) } else { None });
        for l in lvl + 1..counters.len() { counters[l] = None; }
        let num_txt = match auto {
            Some((sch, start)) if bf & 1 != 0 && pe > ps0 => {
                let n = match counters[lvl.min(9)] { Some((s0, n)) if s0 == sch => n + 1, _ => start.max(1) as u32 };
                counters[lvl.min(9)] = Some((sch, n));
                Some(auto_number(sch, n))
            }
            _ => { if pe > ps0 { counters[lvl.min(9)] = None; } None }
        };
        if let (Some(nt), true) = (&num_txt, bf & 1 != 0 && pe > ps0) {
            let bcol = if bf & 4 != 0 { pf.bullet_color.map(|cc| c.text_color(&cc)) } else { None }.or_else(|| first_cf.color.map(|cc| c.text_color(&cc))).unwrap_or(0);
            c.o.push_str("<span style=\"display:inline-block;text-indent:0;min-width:");
            f(&mut c.o, (lm - ind).max(0.0));
            c.o.push_str("px;font-size:"); f(&mut c.o, sz);
            c.o.push_str("px;color:"); hex(&mut c.o, bcol);
            c.o.push_str("\">");
            esc(&mut c.o, nt);
            c.o.push_str("</span>");
        } else if bf & 1 != 0 && pe > ps0 {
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
        }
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
/// 【追加 0.10755】自動の番号の形 ([MS-PPT] の番号の形 0〜0x1D) で n を書く
fn auto_number(sch: u16, n: u32) -> String {
    fn alpha(n: u32, up: bool) -> String {   // 番号を a・b…z・aa の形に
        let mut v = Vec::new();
        let mut k = n.max(1);
        while k > 0 { k -= 1; v.push((if up { b'A' } else { b'a' } + (k % 26) as u8) as char); k /= 26; }
        v.iter().rev().collect()
    }
    fn roman(mut n: u32, up: bool) -> String {   // 番号をローマ数字に
        if n == 0 || n > 3999 { return n.to_string(); }
        let t = [(1000, "m"), (900, "cm"), (500, "d"), (400, "cd"), (100, "c"), (90, "xc"), (50, "l"), (40, "xl"), (10, "x"), (9, "ix"), (5, "v"), (4, "iv"), (1, "i")];
        let mut o = String::new();
        for (v, sy) in t { while n >= v { o.push_str(sy); n -= v; } }
        if up { o.to_uppercase() } else { o }
    }
    let wide = |s: String| s.chars().map(|c| if c.is_ascii_digit() { char::from_u32(c as u32 - 0x30 + 0xFF10).unwrap_or(c) } else { c }).collect::<String>();
    let a = n.to_string();
    match sch {
        0 => alpha(n, false) + ".", 1 => alpha(n, true) + ".", 2 => a + ")", 3 => a + ".",
        4 => format!("({})", roman(n, false)), 5 => roman(n, false) + ")", 6 => roman(n, false) + ".", 7 => roman(n, true) + ".",
        8 => format!("({})", alpha(n, false)), 9 => alpha(n, false) + ")", 10 => format!("({})", alpha(n, true)), 11 => alpha(n, true) + ")",
        12 => format!("({a})"), 13 => a, 14 => format!("({})", roman(n, true)), 15 => roman(n, true) + ")",
        0x12 | 0x13 if (1..=20).contains(&n) => char::from_u32(0x2460 + n - 1).map(String::from).unwrap_or(a),
        0x14 if (1..=10).contains(&n) => char::from_u32(0x2776 + n - 1).map(String::from).unwrap_or(a),
        0x14 if (11..=20).contains(&n) => char::from_u32(0x24EB + n - 11).map(String::from).unwrap_or(a),
        0x17 => format!("{a}-"), 0x18 => format!("- {a} -"),
        0x1A | 0x1C => wide(a), 0x1B | 0x1D => wide(a) + "．",
        _ => a + ".",
    }
}
// ---- 記号の書体の字 ----
/// Symbol 書体の字の番号 (0x20〜0xFE) → Unicode (Adobe の Symbol の符号の表)
fn sym_uni(v: u32) -> u32 {
    const T: [u16; 95] = [
        0x0020, 0x0021, 0x2200, 0x0023, 0x2203, 0x0025, 0x0026, 0x220B, 0x0028, 0x0029, 0x2217, 0x002B, 0x002C, 0x2212, 0x002E, 0x002F,
        0x0030, 0x0031, 0x0032, 0x0033, 0x0034, 0x0035, 0x0036, 0x0037, 0x0038, 0x0039, 0x003A, 0x003B, 0x003C, 0x003D, 0x003E, 0x003F,
        0x2245, 0x0391, 0x0392, 0x03A7, 0x0394, 0x0395, 0x03A6, 0x0393, 0x0397, 0x0399, 0x03D1, 0x039A, 0x039B, 0x039C, 0x039D, 0x039F,
        0x03A0, 0x0398, 0x03A1, 0x03A3, 0x03A4, 0x03A5, 0x03C2, 0x03A9, 0x039E, 0x03A8, 0x0396, 0x005B, 0x2234, 0x005D, 0x22A5, 0x005F,
        0x203E, 0x03B1, 0x03B2, 0x03C7, 0x03B4, 0x03B5, 0x03C6, 0x03B3, 0x03B7, 0x03B9, 0x03D5, 0x03BA, 0x03BB, 0x03BC, 0x03BD, 0x03BF,
        0x03C0, 0x03B8, 0x03C1, 0x03C3, 0x03C4, 0x03C5, 0x03D6, 0x03C9, 0x03BE, 0x03C8, 0x03B6, 0x007B, 0x007C, 0x007D, 0x223C,
    ];
    const H: [u16; 95] = [
        0x20AC, 0x03D2, 0x2032, 0x2264, 0x2044, 0x221E, 0x0192, 0x2663, 0x2666, 0x2665, 0x2660, 0x2194, 0x2190, 0x2191, 0x2192, 0x2193,
        0x00B0, 0x00B1, 0x2033, 0x2265, 0x00D7, 0x221D, 0x2202, 0x2022, 0x00F7, 0x2260, 0x2261, 0x2248, 0x2026, 0x23D0, 0x23AF, 0x21B5,
        0x2135, 0x2111, 0x211C, 0x2118, 0x2297, 0x2295, 0x2205, 0x2229, 0x222A, 0x2283, 0x2287, 0x2284, 0x2282, 0x2286, 0x2208, 0x2209,
        0x2220, 0x2207, 0x00AE, 0x00A9, 0x2122, 0x220F, 0x221A, 0x22C5, 0x00AC, 0x2227, 0x2228, 0x21D4, 0x21D0, 0x21D1, 0x21D2, 0x21D3,
        0x25CA, 0x2329, 0x00AE, 0x00A9, 0x2122, 0x2211, 0x239B, 0x239C, 0x239D, 0x23A1, 0x23A2, 0x23A3, 0x23A7, 0x23A8, 0x23A9, 0x23AA,
        0x0020, 0x232A, 0x222B, 0x2320, 0x23AE, 0x2321, 0x239E, 0x239F, 0x23A0, 0x23A4, 0x23A5, 0x23A6, 0x23AB, 0x23AC, 0x23AD,
    ];
    match v { 0x20..=0x7E => T[(v - 0x20) as usize] as u32, 0xA0..=0xFE => H[(v - 0xA0) as usize] as u32, _ => v }
}
/// 記号の書体 (Symbol・Wingdings・Monotype Sorts など) か
fn symbol_font(font: &str) -> bool {
    let lf = font.to_ascii_lowercase();
    lf == "symbol" || lf.starts_with("wingdings") || lf.starts_with("monotype sorts") || lf.starts_with("zapf")
}
fn map_symbol(s: &str, font: &str) -> String {   // Symbol・Wingdings・Zapf の字 (箇条書きの印に使う所だけ) を同じ見た目の Unicode の字に。私用の領域 (F0xx) も同じに読む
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
            sym_uni(v)
        } else {
            match v { 0x6C => 0x25CF, 0x6D => 0x274D, 0x6E => 0x25A0, 0x6F => 0x25A1, 0x70 => 0x25FB, 0x71 => 0x2751, 0x72 => 0x2752, 0x73 => 0x2B27,
                0x74 => 0x29EB, 0x75 => 0x25C6, 0x76 => 0x2756, 0x77 => 0x2B25, 0x78 => 0x2327, 0x9E | 0x9F => 0x00B7, 0xA1 => 0x25CB, 0xA7 => 0x25AA,
                0xA8 => 0x25FB, 0xD8 => 0x27A2, 0xE0 | 0xE8 => 0x2794, 0xF0 => 0x21E8, 0xFB => 0x2718, 0xFC => 0x2714, 0xFE => 0x2611, _ => if wing { 0x2022 } else { v } }
        };
        char::from_u32(m).unwrap_or('\u{2022}')
    }).collect()
}
fn span(c: &mut Ctx, cf: &Cf, t: &[u16], at: usize, b: &Body) {   // 同じ書式の文字のまとまりを書く
    let st = cf.style.unwrap_or(0);
    let sz = cf.size.unwrap_or(18).max(1) as f64 * 8.0;
    let col = cf.color.map_or(c.scheme[1] & 0xFFFFFF, |cc| c.text_color(&cc));
    c.o.push_str("<span style=\"font-size:");
    f(&mut c.o, sz);
    c.o.push_str("px;color:");
    hex(&mut c.o, col);
    let mut fam: Vec<String> = vec![];
    for i in [cf.font, cf.ea_font].into_iter().flatten() { if let Some(n) = c.fonts.get(i as usize) && !n.is_empty() && !fam.contains(n) { fam.push(n.clone()); } }
    // 【追加 0.10755】記号の書体の字は Unicode の字にして書体の名前は外す (その書体の無い環境でも同じ字に)
    //   U+F000〜U+F0FF の字は記号の書体 (sym_font) の字
    //   書体が Symbol の字は全部 (表がそろっている)。Wingdings などの ASCII の字は書体の名前のまま (表に無い字が多い)
    let sym = cf.font.and_then(|i| c.fonts.get(i as usize)).filter(|n| n.eq_ignore_ascii_case("symbol")).cloned();
    if let Some(n) = &sym { fam.retain(|x| x != n); }
    let pua = cf.sym_font.and_then(|i| c.fonts.get(i as usize)).cloned().or_else(|| cf.font.and_then(|i| c.fonts.get(i as usize)).filter(|n| symbol_font(n)).cloned()).unwrap_or_else(|| "Symbol".into());
    if !fam.is_empty() {
        c.o.push_str(";font-family:");
        for (k, n) in fam.iter().enumerate() { if k > 0 { c.o.push(','); } c.o.push('\''); esc(&mut c.o, &n.replace(['\'', '"'], "")); c.o.push('\''); }
        c.o.push_str(",sans-serif");
    }
    if st & 1 != 0 { c.o.push_str(";font-weight:bold"); }
    if st & 2 != 0 { c.o.push_str(";font-style:italic"); }
    if st & 4 != 0 { c.o.push_str(";text-decoration:underline"); }
    if st & 0x10 != 0 { c.o.push_str(";text-shadow:0.05em 0.05em 0 rgba(0,0,0,0.4)"); }
    if let Some(p) = cf.pos.filter(|&p| p != 0) { let _ = write!(c.o, ";vertical-align:{p}%;font-size:"); f(&mut c.o, sz * 0.7); c.o.push_str("px"); }
    c.o.push_str("\">");
    // 欄 (位置の * を置き換える)・行の区切り \v
    let mut s = String::new();
    for (k, ch) in char::decode_utf16(t.iter().copied()).map(|r| r.unwrap_or('\u{FFFD}')).enumerate() {
        let pos = (at + k) as u32;
        if ch == '*'
            && let Some(fl) = b.fields.iter().find(|x| x.pos == pos) {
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
        if ch == '\u{000B}' { s.push_str("<br/>"); continue; }
        if ch == '\t' { s.push('\t'); continue; }
        let mut one = String::new();
        one.push(ch);
        if let Some(n) = &sym { one = map_symbol(&one, n); } else if (0xF000..0xF100).contains(&(ch as u32)) { one = map_symbol(&one, &pua); }
        esc(&mut s, &one);
    }
    c.o.push_str(&s);
    c.o.push_str("</span>");
}
